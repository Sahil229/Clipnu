/**
 * M3-Spike Offscreen AI Host
 * Loaded alongside offscreen.ts in src/offscreen/index.html without modifying offscreen.ts.
 * Spawns aiWhisperWorker.ts on demand and terminates it cleanly after completion, error, or cancel.
 */

import AiWhisperWorker from '../ai/aiWhisperWorker?worker';
import { decodeFloat32Base64 } from '../ai/localMediaTranscriber';

let activeWorker: Worker | null = null;
let isBusy = false;
let activeCancelResolve: ((payload: any) => void) | null = null;

function terminateActiveWorker() {
  if (activeWorker) {
    try {
      activeWorker.terminate();
    } catch {}
    activeWorker = null;
  }
  isBusy = false;
  activeCancelResolve = null;
}

async function getModelCacheStatus(): Promise<{ cachedFiles: { url: string; bytes: number }[]; totalBytes: number }> {
  try {
    if (typeof caches === 'undefined') {
      return { cachedFiles: [], totalBytes: 0 };
    }
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    const cachedFiles: { url: string; bytes: number }[] = [];
    let totalBytes = 0;

    for (const req of keys) {
      const resp = await cache.match(req);
      if (resp) {
        const buf = await resp.clone().arrayBuffer();
        cachedFiles.push({ url: req.url, bytes: buf.byteLength });
        totalBytes += buf.byteLength;
      }
    }
    return { cachedFiles, totalBytes };
  } catch {
    return { cachedFiles: [], totalBytes: 0 };
  }
}

async function clearModelCache(): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    return await caches.delete('transformers-cache');
  } catch {
    return false;
  }
}

async function runSpikeTranscription(
  pcmData: number[] | Float32Array,
  preferredDevice: 'auto' | 'webgpu' | 'wasm' = 'auto',
  skipCtcAlignment = false
): Promise<any> {
  // Never silently cancel an active download/transcription if a duplicate request arrives
  if (isBusy || activeCancelResolve) {
    return {
      ok: false,
      cancelled: false,
      error: 'A transcription is already in progress.',
    };
  }

  let pcm: Float32Array;
  try {
    pcm = pcmData instanceof Float32Array ? new Float32Array(pcmData) : new Float32Array(pcmData);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Invalid PCM audio buffer' };
  }

  isBusy = true;

  return new Promise((resolve) => {
    let settled = false;

    const finish = (payload: any, keepWorkerAlive = false) => {
      if (settled) return;
      settled = true;
      isBusy = false;
      activeCancelResolve = null;
      if (!keepWorkerAlive) {
        terminateActiveWorker();
      }
      resolve(payload);
    };

    try {
      const worker = activeWorker || new AiWhisperWorker();
      activeWorker = worker;

      activeCancelResolve = (cancelPayload) => {
        finish(cancelPayload, false);
      };

      worker.onmessage = (event: MessageEvent<any>) => {
        const data = event.data;
        if (!data) return;

        if (data.type === 'PROGRESS') {
          chrome.runtime
            .sendMessage({
              type: 'AI_SPIKE_PROGRESS',
              payload: data,
            })
            .catch(() => {});
          return;
        }

        if (data.type === 'RESULT') {
          // Keep warm worker alive on success for fast repeat runs; terminate on failure
          finish(data, Boolean(data.ok));
        }
      };

      worker.onerror = (err) => {
        finish({
          ok: false,
          error: err?.message || 'AI Worker execution error',
        }, false);
      };

      worker.onmessageerror = () => {
        finish({
          ok: false,
          error: 'AI Worker message deserialization error',
        }, false);
      };

      const ortBaseUrl =
        typeof chrome !== 'undefined' && chrome.runtime?.getURL
          ? chrome.runtime.getURL('assets/ort/')
          : `${(globalThis as any).location?.origin || ''}/assets/ort/`;

      worker.postMessage(
        {
          type: 'TRANSCRIBE',
          pcm,
          preferredDevice,
          ortBaseUrl,
          skipCtcAlignment,
        },
        [pcm.buffer]
      );
    } catch (err: any) {
      finish({
        ok: false,
        error: err?.message || 'Failed to start AI Whisper worker',
      }, false);
    }
  });
}

function createSingleSendResponse(sendResponse: (response?: any) => void) {
  let called = false;
  return (payload: any) => {
    if (called) return;
    called = true;
    try {
      sendResponse(payload);
    } catch {}
  };
}

chrome.runtime.onMessage.addListener((message: any, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message.type !== 'string') {
    return false;
  }

  // Ignore messages originating directly from content scripts (tabs);
  // background/index.ts is the single router for UI-originated AI_SPIKE_* requests.
  if (sender.tab) {
    return false;
  }

  if (message.type === 'AI_SPIKE_PING') {
    sendResponse({ ok: true, ready: true });
    return false;
  }

  if (message.type === 'AI_SPIKE_TRANSCRIBE') {
    const respondOnce = createSingleSendResponse(sendResponse);
    let pcm = message.payload?.pcm;
    if ((!pcm || !pcm.length) && typeof message.payload?.pcmBase64 === 'string') {
      try {
        pcm = decodeFloat32Base64(message.payload.pcmBase64);
      } catch {
        respondOnce({ ok: false, error: 'Invalid base64 PCM payload' });
        return false;
      }
    }
    const preferredDevice = message.payload?.preferredDevice || 'auto';
    const skipCtcAlignment = Boolean(message.payload?.skipCtcAlignment);
    if (!pcm || !pcm.length) {
      respondOnce({ ok: false, error: 'Empty PCM buffer' });
      return false;
    }
    runSpikeTranscription(pcm, preferredDevice, skipCtcAlignment)
      .then((result) => respondOnce(result || { ok: false, error: 'Empty AI worker result' }))
      .catch((err) => respondOnce({ ok: false, error: err?.message || 'AI transcription failed' }));
    return true;
  }

  if (message.type === 'AI_SPIKE_CANCEL') {
    const respondOnce = createSingleSendResponse(sendResponse);
    if (activeCancelResolve) {
      activeCancelResolve({
        ok: false,
        cancelled: true,
        cancelReason: 'user',
        error: 'Transcription cancelled by user',
      });
    } else {
      terminateActiveWorker();
    }
    respondOnce({ ok: true, cancelled: true });
    return false;
  }

  if (message.type === 'AI_SPIKE_CACHE_STATUS') {
    const respondOnce = createSingleSendResponse(sendResponse);
    getModelCacheStatus()
      .then((status) => respondOnce({ ok: true, ...status }))
      .catch((err) => respondOnce({ ok: false, error: err?.message || 'Cache status lookup failed' }));
    return true;
  }

  if (message.type === 'AI_SPIKE_CLEAR_CACHE') {
    const respondOnce = createSingleSendResponse(sendResponse);
    clearModelCache()
      .then((cleared) => respondOnce({ ok: true, cleared }))
      .catch((err) => respondOnce({ ok: false, error: err?.message || 'Cache clear failed' }));
    return true;
  }

  return false;
});
