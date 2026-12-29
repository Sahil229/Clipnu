/**
 * Clipki Moment Finder — Background-Safe Local Media Audio Acquisition & Incremental Whisper Fallback
 *
 * Strictly preserves the visible source <video> element's playback state (never seeks, plays,
 * mutes, or changes playbackRate on the user's video).
 *
 * Supported background acquisition:
 * - Direct progressive media URLs (non-blob, non-MSE) fetched and decoded offline via AudioContext.
 * - Rejects MSE blob: URLs (YouTube/Twitch/Kick without transcripts) with an honest
 *   `audio_unavailable` status instead of hijacking visible playback or scraping private APIs.
 */

import { TranscriptSegment } from '../content/transcriptExtractor';
import { AnalysisJobToken, isJobCancelledError } from './jobCancellation';
import { resampleTo16kMono, WHISPER_SAMPLE_RATE } from './audioExtractor';

export interface LiveDvrRange {
  hasDvrHistory: boolean;
  earliestSec: number;
  latestSec: number;
  availableHistorySec: number;
  currentTimeSec: number;
}

export interface PlaybackSnapshot {
  currentTime: number;
  paused: boolean;
  playbackRate: number;
  muted: boolean;
  volume: number;
}

export interface LocalTranscriptionProgress {
  completedChunks: number;
  totalChunks: number;
  percentComplete: number;
  estimatedRemainingMs: number | null;
  currentSourceSec: number;
  windowStartSec: number;
  windowEndSec: number;
  message: string;
}

export type LocalMediaTranscriptionStatus =
  | 'ok'
  | 'audio_unavailable'
  | 'no_speech'
  | 'cancelled'
  | 'error';

export interface LocalMediaTranscriptionTimings {
  captureMs: number;
  transcribeMs: number;
  totalMs: number;
  backendUsed?: string;
  warmChunks: number;
}

export interface LocalMediaTranscriptionResult {
  status: LocalMediaTranscriptionStatus;
  segments: TranscriptSegment[];
  analyzedStartSec: number;
  analyzedEndSec: number;
  chunksProcessed: number;
  reason?: string;
  timings?: LocalMediaTranscriptionTimings;
}

export interface WhisperChunkInput {
  pcmBase64: string;
  chunkStartSec: number;
  chunkDurationSec: number;
}

export interface WhisperChunkResponse {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  backendUsed?: string;
  isWarmStart?: boolean;
  inferenceMs?: number;
  modelLoadMs?: number;
  chunks?: Array<{ text: string; timestamp: [number, number | null] }>;
}

export interface TranscribeMediaFallbackOptions {
  videoElement: HTMLVideoElement | null;
  startSec: number;
  endSec: number;
  chunkDurationSec?: number; // Default 30s per chunk (bounded memory)
  maxAnalysisWindowSec?: number | null; // Optional cap; null analyzes full prerecorded duration
  jobToken?: AnalysisJobToken;
  signal?: AbortSignal;
  onProgress?: (progress: LocalTranscriptionProgress) => void;
  transcribeChunk?: (input: WhisperChunkInput) => Promise<WhisperChunkResponse>;
  /**
   * Optional background audio source provider returning 16 kHz mono PCM for a given range
   * without altering the visible video element. Defaults to progressive non-MSE URL decoding.
   */
  acquireBackgroundAudio?: (
    video: HTMLVideoElement,
    startSec: number,
    endSec: number,
    signal?: AbortSignal
  ) => Promise<Float32Array>;
}

/**
 * Inspects HTMLMediaElement.seekable to determine accessible Live DVR history.
 * Preserved as a shared utility; live discovery is currently paused.
 */
export function detectLiveDvrRange(
  videoEl: HTMLMediaElement | null | undefined,
  minHistorySec = 15
): LiveDvrRange {
  if (!videoEl || !videoEl.seekable || videoEl.seekable.length === 0) {
    return {
      hasDvrHistory: false,
      earliestSec: 0,
      latestSec: 0,
      availableHistorySec: 0,
      currentTimeSec: videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0,
    };
  }

  let earliestSec = Infinity;
  let latestSec = -Infinity;
  for (let i = 0; i < videoEl.seekable.length; i++) {
    const s = videoEl.seekable.start(i);
    const e = videoEl.seekable.end(i);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
      earliestSec = Math.min(earliestSec, s);
      latestSec = Math.max(latestSec, e);
    }
  }

  if (!Number.isFinite(earliestSec) || !Number.isFinite(latestSec) || latestSec <= earliestSec) {
    return {
      hasDvrHistory: false,
      earliestSec: 0,
      latestSec: 0,
      availableHistorySec: 0,
      currentTimeSec: Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0,
    };
  }

  const availableHistorySec = Number((latestSec - earliestSec).toFixed(2));
  return {
    hasDvrHistory: availableHistorySec >= minHistorySec,
    earliestSec: Number(earliestSec.toFixed(2)),
    latestSec: Number(latestSec.toFixed(2)),
    availableHistorySec,
    currentTimeSec: Number.isFinite(videoEl.currentTime) ? Number(videoEl.currentTime.toFixed(2)) : latestSec,
  };
}

export function capturePlaybackSnapshot(videoEl: HTMLVideoElement): PlaybackSnapshot {
  return {
    currentTime: Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0,
    paused: Boolean(videoEl.paused),
    playbackRate:
      Number.isFinite(videoEl.playbackRate) && videoEl.playbackRate > 0 ? videoEl.playbackRate : 1,
    muted: Boolean(videoEl.muted),
    volume: Number.isFinite(videoEl.volume) ? videoEl.volume : 1,
  };
}

/**
 * Encodes a Float32Array PCM chunk to Base64 without Array.from() conversion.
 */
export function encodeFloat32Base64(pcm: Float32Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

/**
 * Decodes a Base64-encoded Float32Array PCM buffer without Array.from().
 */
export function decodeFloat32Base64(base64: string): Float32Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Float32Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 4));
}

/**
 * Background-only audio acquisition from a progressive (non-MSE, non-blob) media URL.
 * Never seeks, plays, mutes, or modifies the visible HTMLVideoElement.
 */
export async function defaultAcquireBackgroundAudio(
  video: HTMLVideoElement,
  _startSec: number,
  _endSec: number,
  signal?: AbortSignal
): Promise<Float32Array> {
  const src = (video.currentSrc || video.src || '').trim();
  if (!src) {
    throw new Error(
      'AUDIO_UNAVAILABLE: No transcript is available and no background-accessible audio source URL was exposed.'
    );
  }
  if (src.startsWith('blob:') || src.startsWith('data:')) {
    throw new Error(
      'AUDIO_UNAVAILABLE: This video uses an MSE stream (blob:) with no accessible transcript. Background audio cannot be extracted without playing the video.'
    );
  }
  if (!/^https?:/i.test(src)) {
    throw new Error(
      'AUDIO_UNAVAILABLE: Background audio acquisition requires a progressive HTTP(S) media source.'
    );
  }

  let res: Response;
  try {
    res = await fetch(src, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error(
      'AUDIO_UNAVAILABLE: Unable to fetch background audio from this media source (CORS or network restriction).'
    );
  }

  if (!res.ok) {
    throw new Error(
      `AUDIO_UNAVAILABLE: Background audio fetch returned HTTP ${res.status}.`
    );
  }

  if (typeof AudioContext === 'undefined') {
    throw new Error('AUDIO_UNAVAILABLE: Web AudioContext is unavailable in this environment.');
  }

  const arrayBuffer = await res.arrayBuffer();
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const audioCtx = new AudioContext();
  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const channels: Float32Array[] = [];
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      channels.push(audioBuffer.getChannelData(c));
    }
    return resampleTo16kMono(channels, audioBuffer.sampleRate);
  } finally {
    try {
      await audioCtx.close();
    } catch {}
  }
}

async function defaultTranscribeChunk(input: WhisperChunkInput): Promise<WhisperChunkResponse> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    throw new Error('Extension Whisper runtime is unavailable in this context.');
  }
  return chrome.runtime.sendMessage({
    type: 'AI_SPIKE_TRANSCRIBE',
    payload: {
      pcmBase64: input.pcmBase64,
      preferredDevice: 'auto',
      skipCtcAlignment: true,
    },
  });
}

/**
 * Incrementally transcribes background-acquired audio in bounded 30s chunks using Clipki's
 * local Whisper worker, preserving exact source-video timestamps and never altering visible playback.
 */
export async function transcribeMediaFallback(
  options: TranscribeMediaFallbackOptions
): Promise<LocalMediaTranscriptionResult> {
  const {
    videoElement,
    startSec,
    endSec,
    chunkDurationSec = 30,
    maxAnalysisWindowSec = null,
    jobToken,
    signal,
    onProgress,
    transcribeChunk = defaultTranscribeChunk,
    acquireBackgroundAudio = defaultAcquireBackgroundAudio,
  } = options;

  if (!videoElement) {
    return {
      status: 'audio_unavailable',
      segments: [],
      analyzedStartSec: 0,
      analyzedEndSec: 0,
      chunksProcessed: 0,
      reason: 'No active video element is available for background audio analysis.',
    };
  }

  if ((videoElement as unknown as { mediaKeys?: unknown }).mediaKeys) {
    return {
      status: 'audio_unavailable',
      segments: [],
      analyzedStartSec: 0,
      analyzedEndSec: 0,
      chunksProcessed: 0,
      reason: 'DRM-protected video audio cannot be accessed locally.',
    };
  }

  const safeEnd = Math.max(startSec, endSec);
  const rawSpan = Math.max(0, safeEnd - startSec);
  const windowSpan =
    typeof maxAnalysisWindowSec === 'number' && maxAnalysisWindowSec > 0
      ? Math.min(maxAnalysisWindowSec, rawSpan)
      : rawSpan;
  if (windowSpan < 4) {
    return {
      status: 'audio_unavailable',
      segments: [],
      analyzedStartSec: startSec,
      analyzedEndSec: safeEnd,
      chunksProcessed: 0,
      reason: 'Accessible video window is too short to analyze.',
    };
  }

  const analyzedStartSec = Number(startSec.toFixed(2));
  const analyzedEndSec = Number((startSec + windowSpan).toFixed(2));
  const totalChunks = Math.max(1, Math.ceil((analyzedEndSec - analyzedStartSec) / chunkDurationSec));

  const allSegments: TranscriptSegment[] = [];
  let chunksProcessed = 0;
  let captureMs = 0;
  let transcribeMs = 0;
  let warmChunks = 0;
  let backendUsed: string | undefined;
  const totalStartMs = performance.now();

  try {
    const capStart = performance.now();
    const fullPcm = await acquireBackgroundAudio(
      videoElement,
      analyzedStartSec,
      analyzedEndSec,
      signal
    );
    captureMs = Math.round(performance.now() - capStart);

    jobToken?.throwIfCancelled();
    if (signal?.aborted) {
      return {
        status: 'cancelled',
        segments: [],
        analyzedStartSec,
        analyzedEndSec,
        chunksProcessed,
      };
    }

    for (let i = 0; i < totalChunks; i++) {
      jobToken?.throwIfCancelled();
      if (signal?.aborted) {
        return {
          status: 'cancelled',
          segments: [],
          analyzedStartSec,
          analyzedEndSec,
          chunksProcessed,
        };
      }

      const chunkStart = Number((analyzedStartSec + i * chunkDurationSec).toFixed(2));
      const chunkEnd = Number(Math.min(analyzedEndSec, chunkStart + chunkDurationSec).toFixed(2));
      const curDur = Math.max(1, chunkEnd - chunkStart);

      const elapsedSoFar = performance.now() - totalStartMs;
      const avgPerChunkMs = i > 0 ? elapsedSoFar / i : null;
      const estimatedRemainingMs =
        avgPerChunkMs !== null ? Math.round(avgPerChunkMs * (totalChunks - i)) : null;
      const percentComplete = Math.min(99, Math.round((i / totalChunks) * 100));
      const etaLabel =
        estimatedRemainingMs !== null && estimatedRemainingMs >= 2000
          ? ` · ~${Math.ceil(estimatedRemainingMs / 60000)}m left`
          : '';

      onProgress?.({
        completedChunks: i,
        totalChunks,
        percentComplete,
        estimatedRemainingMs,
        currentSourceSec: chunkStart,
        windowStartSec: analyzedStartSec,
        windowEndSec: analyzedEndSec,
        message: `Background Whisper chunk ${i + 1}/${totalChunks} (${percentComplete}%${etaLabel})…`,
      });

      const sampleStart = Math.max(0, Math.floor((chunkStart - analyzedStartSec) * WHISPER_SAMPLE_RATE));
      const sampleEnd = Math.min(
        fullPcm.length,
        Math.floor((chunkEnd - analyzedStartSec) * WHISPER_SAMPLE_RATE)
      );
      const chunkPcm = fullPcm.subarray(sampleStart, sampleEnd);

      chunksProcessed++;
      if (!chunkPcm || chunkPcm.length < WHISPER_SAMPLE_RATE * 0.4) {
        continue;
      }

      const pcmBase64 = encodeFloat32Base64(chunkPcm);
      const txStart = performance.now();
      const resp = await transcribeChunk({
        pcmBase64,
        chunkStartSec: chunkStart,
        chunkDurationSec: curDur,
      });
      transcribeMs += Math.round(performance.now() - txStart);
      if (resp?.backendUsed) backendUsed = resp.backendUsed;
      if (resp?.isWarmStart) warmChunks++;

      jobToken?.throwIfCancelled();
      if (signal?.aborted || resp?.cancelled) {
        return {
          status: 'cancelled',
          segments: [],
          analyzedStartSec,
          analyzedEndSec,
          chunksProcessed,
        };
      }
      if (!resp?.ok) {
        throw new Error(resp?.error || 'Local Whisper chunk transcription failed.');
      }

      for (const ch of resp.chunks ?? []) {
        const text = (ch.text || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const localStart = Array.isArray(ch.timestamp) && typeof ch.timestamp[0] === 'number'
          ? Math.max(0, ch.timestamp[0])
          : 0;
        const localEnd = Array.isArray(ch.timestamp) && typeof ch.timestamp[1] === 'number'
          ? Math.max(localStart + 0.4, ch.timestamp[1])
          : Math.min(curDur, localStart + 3.0);

        const absStart = Number((chunkStart + localStart).toFixed(2));
        const absEnd = Number(Math.min(chunkEnd, chunkStart + localEnd).toFixed(2));
        if (absEnd > absStart) {
          allSegments.push({ start: absStart, end: absEnd, text });
        }
      }
    }

    const timings: LocalMediaTranscriptionTimings = {
      captureMs,
      transcribeMs,
      totalMs: Math.round(performance.now() - totalStartMs),
      backendUsed,
      warmChunks,
    };

    if (allSegments.length === 0) {
      return {
        status: 'no_speech',
        segments: [],
        analyzedStartSec,
        analyzedEndSec,
        chunksProcessed,
        reason: 'No audible speech was detected in the analyzed audio.',
        timings,
      };
    }

    return {
      status: 'ok',
      segments: allSegments,
      analyzedStartSec,
      analyzedEndSec,
      chunksProcessed,
      timings,
    };
  } catch (err) {
    if (
      isJobCancelledError(err) ||
      signal?.aborted ||
      (err instanceof DOMException && err.name === 'AbortError')
    ) {
      return {
        status: 'cancelled',
        segments: [],
        analyzedStartSec,
        analyzedEndSec,
        chunksProcessed,
      };
    }
    const msg = err instanceof Error ? err.message : 'Local transcription error.';
    if (msg.startsWith('AUDIO_UNAVAILABLE:')) {
      return {
        status: 'audio_unavailable',
        segments: [],
        analyzedStartSec,
        analyzedEndSec,
        chunksProcessed,
        reason: msg.replace('AUDIO_UNAVAILABLE:', '').trim(),
      };
    }
    return {
      status: 'error',
      segments: [],
      analyzedStartSec,
      analyzedEndSec,
      chunksProcessed,
      reason: msg,
    };
  }
}
