/**
 * M3-Spike Isolated Whisper Web Worker
 * Runs @huggingface/transformers v4 (onnx-community/whisper-tiny.en_timestamped, q8)
 * with WebGPU primary and WASM SIMD CPU fallback inside extension origin.
 */

import { AutoModelForCTC, AutoProcessor, AutoTokenizer, env, pipeline } from '@huggingface/transformers';
import { validateAndNormalizeWords } from './captionSegmenter';
import { ctcViterbiAlignWords } from './ctcForcedAligner';

const MODEL_ID = 'onnx-community/whisper-tiny.en_timestamped';
const CTC_MODEL_ID = 'onnx-community/wav2vec2-base-960h-ONNX';

export interface SpikeWorkerRequest {
  type: 'TRANSCRIBE';
  pcm: Float32Array;
  preferredDevice?: 'auto' | 'webgpu' | 'wasm';
  ortBaseUrl?: string;
  skipCtcAlignment?: boolean;
}

export interface DownloadedAssetInfo {
  file: string;
  loadedBytes: number;
  totalBytes: number;
}

// Reuse loaded pipeline across warm runs within the same worker lifecycle
let cachedTranscriber: any = null;
let cachedDevice: 'webgpu' | 'wasm' | null = null;
let cachedCtcProcessor: any = null;
let cachedCtcTokenizer: any = null;
let cachedCtcModel: any = null;

let webGpuAdapterPatched = false;

/**
 * Strips the ignored `powerPreference` option on Windows Chromium so ONNX Runtime Web
 * does not spam `chrome://extensions` Errors with:
 * "The powerPreference option is currently ignored when calling requestAdapter() on Windows."
 */
function stripIgnoredWindowsPowerPreference(): void {
  if (webGpuAdapterPatched) return;
  webGpuAdapterPatched = true;
  try {
    const ua = (self as any).navigator?.userAgent || '';
    const gpu = (self as any).navigator?.gpu;
    if (!ua.includes('Windows') || !gpu || typeof gpu.requestAdapter !== 'function') {
      return;
    }
    const origRequestAdapter = gpu.requestAdapter.bind(gpu);
    gpu.requestAdapter = (options?: any) => {
      if (options && typeof options === 'object' && 'powerPreference' in options) {
        const { powerPreference: _ignored, ...rest } = options;
        return Object.keys(rest).length > 0 ? origRequestAdapter(rest) : origRequestAdapter();
      }
      return origRequestAdapter(options);
    };
  } catch {}
}

async function hasWebGpuAdapter(): Promise<boolean> {
  try {
    stripIgnoredWindowsPowerPreference();
    const gpu = (self as any).navigator?.gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') return false;
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function getPeakMemoryBytes(): number | null {
  try {
    const mem = (performance as any).memory;
    if (mem && typeof mem.usedJSHeapSize === 'number') {
      return mem.usedJSHeapSize;
    }
  } catch {}
  return null;
}

function configureOrtEnvironment(ortBaseUrl?: string): { ortBase: string; mjsUrl: string; wasmUrl: string } {
  if (!ortBaseUrl || !ortBaseUrl.startsWith('chrome-extension://')) {
    throw new Error(
      `Invalid ortBaseUrl "${ortBaseUrl || ''}" in AI worker (worker location: ${self.location.href}). Expected chrome-extension:// URL.`
    );
  }
  const ortBase = ortBaseUrl.endsWith('/') ? ortBaseUrl : `${ortBaseUrl}/`;
  const mjsUrl = `${ortBase}ort-wasm-simd-threaded.asyncify.mjs`;
  const wasmUrl = `${ortBase}ort-wasm-simd-threaded.asyncify.wasm`;

  env.allowLocalModels = false;
  env.useBrowserCache = true;
  // Disable transformers.js blob:-URL WASM factory caching (blocked by MV3 extension_pages CSP)
  env.useWasmCache = false;

  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.wasmPaths = {
      mjs: mjsUrl,
      wasm: wasmUrl,
    };
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.proxy = false;
  }

  return { ortBase, mjsUrl, wasmUrl };
}

async function verifyLocalOrtAssets(mjsUrl: string, wasmUrl: string): Promise<void> {
  const mjsRes = await fetch(mjsUrl, { credentials: 'same-origin' });
  const mjsType = mjsRes.headers.get('content-type') || '';
  if (!mjsRes.ok) {
    throw new Error(
      `ORT MJS fetch failed (${mjsRes.status}) at ${mjsUrl} from worker ${self.location.href}`
    );
  }
  if (mjsType.includes('text/html')) {
    throw new Error(
      `ORT MJS returned HTML instead of JS (${mjsType}) at ${mjsUrl} from worker ${self.location.href}`
    );
  }

  const wasmRes = await fetch(wasmUrl, { method: 'HEAD', credentials: 'same-origin' });
  if (!wasmRes.ok) {
    throw new Error(
      `ORT WASM fetch failed (${wasmRes.status}) at ${wasmUrl} from worker ${self.location.href}`
    );
  }
}

self.onmessage = async (event: MessageEvent<SpikeWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== 'TRANSCRIBE') return;

  const totalStart = performance.now();
  const assetMap = new Map<string, DownloadedAssetInfo>();
  let downloadStartMs: number | null = null;
  let downloadEndMs: number | null = null;
  let lastProgressEmitMs = 0;

  const emitProgress = (payload: Record<string, any>) => {
    self.postMessage({ type: 'PROGRESS', ...payload });
  };

  try {
    const { ortBase, mjsUrl, wasmUrl } = configureOrtEnvironment(msg.ortBaseUrl);
    emitProgress({
      phase: 'initializing_runtime',
      status: `Initializing ONNX Runtime (${mjsUrl})...`,
      ortBase,
      mjsUrl,
      wasmUrl,
      workerHref: self.location.href,
    });
    await verifyLocalOrtAssets(mjsUrl, wasmUrl);

    const pref = msg.preferredDevice || 'auto';
    const webgpuAvailable = pref === 'wasm' ? false : await hasWebGpuAdapter();
    let activeDevice: 'webgpu' | 'wasm' =
      pref === 'wasm' ? 'wasm' : webgpuAvailable ? 'webgpu' : 'wasm';
    let fallbackNote: string | undefined;

    if (pref === 'webgpu' && !webgpuAvailable) {
      fallbackNote = 'WebGPU adapter unavailable; falling back to WASM.';
      activeDevice = 'wasm';
    }

    const computeByteProgress = () => {
      let sumLoaded = 0;
      let sumTotal = 0;
      for (const a of assetMap.values()) {
        sumLoaded += a.loadedBytes;
        sumTotal += a.totalBytes > 0 ? a.totalBytes : a.loadedBytes;
      }
      const overallBytesPercent =
        sumTotal > 0 ? Math.min(100, Math.round((sumLoaded / sumTotal) * 100)) : 0;
      const elapsedSec =
        downloadStartMs !== null ? Math.max(0.05, ((downloadEndMs ?? performance.now()) - downloadStartMs) / 1000) : 0;
      const throughputMBps = elapsedSec > 0 ? sumLoaded / (1024 * 1024) / elapsedSec : 0;
      return { sumLoaded, sumTotal, overallBytesPercent, throughputMBps };
    };

    const progressCallback = (info: any) => {
      const now = performance.now();
      if (info?.status === 'download' || info?.status === 'progress' || info?.status === 'done') {
        if (downloadStartMs === null) downloadStartMs = now;
        downloadEndMs = now;
      }

      if (info?.file) {
        const prev = assetMap.get(String(info.file));
        const loaded = typeof info.loaded === 'number' ? info.loaded : prev?.loadedBytes ?? 0;
        const total = typeof info.total === 'number' ? info.total : prev?.totalBytes ?? 0;
        assetMap.set(String(info.file), {
          file: String(info.file),
          loadedBytes: info.status === 'done' && total > 0 ? total : loaded,
          totalBytes: total,
        });
      }

      if (now - lastProgressEmitMs >= 120 || info?.status === 'done' || info?.status === 'ready') {
        lastProgressEmitMs = now;
        const bp = computeByteProgress();
        emitProgress({
          phase: info?.status === 'ready' ? 'loading_model' : 'downloading',
          status: info?.status || 'downloading',
          file: info?.file,
          progress: typeof info?.progress === 'number' ? Math.round(info.progress) : undefined,
          overallBytesPercent: bp.overallBytesPercent,
          loadedBytes: bp.sumLoaded,
          totalBytes: bp.sumTotal,
          throughputMBps: Number(bp.throughputMBps.toFixed(2)),
        });
      }
    };

    const loadStart = performance.now();
    let isWarmStart = false;

    if (cachedTranscriber && cachedDevice === activeDevice) {
      isWarmStart = true;
      emitProgress({ phase: 'loading_model', status: 'Reusing warm model in memory...' });
    } else {
      if (cachedTranscriber) {
        try {
          await cachedTranscriber.dispose?.();
        } catch {}
        cachedTranscriber = null;
        cachedDevice = null;
      }

      emitProgress({ phase: 'loading_model', status: `Loading Whisper (${activeDevice})...` });
      try {
        cachedTranscriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
          device: activeDevice,
          dtype: 'q8',
          progress_callback: progressCallback,
        });
        cachedDevice = activeDevice;
      } catch (primaryErr: any) {
        if (activeDevice === 'webgpu') {
          fallbackNote = `WebGPU init failed (${primaryErr?.message || 'unknown'}); fell back to WASM.`;
          activeDevice = 'wasm';
          cachedTranscriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
            device: 'wasm',
            dtype: 'q8',
            progress_callback: progressCallback,
          });
          cachedDevice = 'wasm';
        } else {
          throw primaryErr;
        }
      }
    }

    const modelLoadMs = Math.round(performance.now() - loadStart);
    emitProgress({ phase: 'transcribing', status: `Transcribing audio (${activeDevice})...` });

    const inferStart = performance.now();
    const skipCtc = Boolean(msg.skipCtcAlignment);
    const output = await cachedTranscriber(msg.pcm, {
      return_timestamps: skipCtc ? true : 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
    });

    const rawChunks = Array.isArray(output?.chunks) ? output.chunks : [];
    const durationSec = msg.pcm.length / 16000;
    const normalizedWords = skipCtc ? [] : validateAndNormalizeWords(rawChunks, durationSec);

    let alignedWords = normalizedWords;
    let ctcAligned = false;
    let ctcError: string | null = null;

    if (!skipCtc && normalizedWords.length > 0 && durationSec >= 0.2) {
      try {
        emitProgress({ phase: 'transcribing', status: 'Aligning word timestamps (CTC)...' });
        if (!cachedCtcProcessor || !cachedCtcTokenizer || !cachedCtcModel) {
          cachedCtcProcessor = await AutoProcessor.from_pretrained(CTC_MODEL_ID);
          cachedCtcTokenizer = await AutoTokenizer.from_pretrained(CTC_MODEL_ID);
          try {
            cachedCtcModel = await AutoModelForCTC.from_pretrained(CTC_MODEL_ID, {
              device: activeDevice,
              dtype: 'q8',
            });
          } catch {
            cachedCtcModel = await AutoModelForCTC.from_pretrained(CTC_MODEL_ID, {
              device: 'wasm',
              dtype: 'q8',
            });
          }
        }

        const ctcInputs = await cachedCtcProcessor(msg.pcm);
        const { logits } = await cachedCtcModel(ctcInputs);
        const [, numFrames, vocabSize] = logits.dims || [];
        const vocab = cachedCtcTokenizer?._tokenizerJSON?.model?.vocab;
        if (numFrames > 0 && vocabSize > 0 && vocab && logits.data) {
          const frameDur = durationSec / numFrames;
          alignedWords = ctcViterbiAlignWords(
            normalizedWords,
            logits.data as Float32Array,
            numFrames,
            vocabSize,
            frameDur,
            vocab,
            { blankId: cachedCtcTokenizer.pad_token_id ?? 0 }
          );
          ctcAligned = alignedWords.length === normalizedWords.length;
        }
      } catch (ctcErr: any) {
        ctcError = ctcErr?.message || String(ctcErr);
        console.warn('Clipki CTC forced alignment fallback to Whisper timestamps:', ctcError);
        ctcAligned = false;
      }
    }

    const inferenceMs = Math.round(performance.now() - inferStart);
    const totalMs = Math.round(performance.now() - totalStart);
    const finalBp = computeByteProgress();

    self.postMessage({
      type: 'RESULT',
      ok: true,
      modelId: MODEL_ID,
      backendUsed: activeDevice,
      isWarmStart,
      fallbackNote,
      modelLoadMs,
      inferenceMs,
      totalMs,
      throughputMBps: finalBp.throughputMBps > 0 ? Number(finalBp.throughputMBps.toFixed(2)) : 0,
      peakMemoryBytes: getPeakMemoryBytes(),
      downloadedAssets: Array.from(assetMap.values()),
      text: output?.text || '',
      chunks: rawChunks,
      alignedWords,
      ctcAligned,
      ctcError,
    });
  } catch (err: any) {
    self.postMessage({
      type: 'RESULT',
      ok: false,
      error: err?.message || 'Whisper worker transcription failed',
      peakMemoryBytes: getPeakMemoryBytes(),
      downloadedAssets: Array.from(assetMap.values()),
    });
  }
};
