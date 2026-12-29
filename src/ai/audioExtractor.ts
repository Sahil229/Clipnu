/**
 * M3-Spike Audio Extractor
 * Decodes a recorded video/audio Blob locally and resamples to 16 kHz mono Float32Array PCM
 * for local Whisper inference. Zero network calls.
 */

export const WHISPER_SAMPLE_RATE = 16000;

/**
 * Pure mono mixdown + linear resampler to 16 kHz (testable in Node without WebAudio).
 */
export function resampleTo16kMono(
  channels: Float32Array[],
  sourceSampleRate: number
): Float32Array {
  if (!channels || channels.length === 0 || channels[0].length === 0) {
    return new Float32Array(0);
  }
  if (!Number.isFinite(sourceSampleRate) || sourceSampleRate <= 0) {
    throw new RangeError(`Invalid sourceSampleRate: ${sourceSampleRate}`);
  }

  const numChannels = channels.length;
  const srcLen = channels[0].length;

  // 1. Mix down to mono
  const mono = new Float32Array(srcLen);
  if (numChannels === 1) {
    mono.set(channels[0]);
  } else {
    for (let i = 0; i < srcLen; i++) {
      let sum = 0;
      for (let c = 0; c < numChannels; c++) {
        sum += channels[c][i] || 0;
      }
      mono[i] = sum / numChannels;
    }
  }

  if (sourceSampleRate === WHISPER_SAMPLE_RATE) {
    return mono;
  }

  // 2. Linear resample to 16,000 Hz
  const ratio = sourceSampleRate / WHISPER_SAMPLE_RATE;
  const targetLen = Math.max(1, Math.round(srcLen / ratio));
  const out = new Float32Array(targetLen);

  for (let i = 0; i < targetLen; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(srcLen - 1, idx0 + 1);
    const frac = srcPos - idx0;
    out[i] = mono[idx0] * (1 - frac) + mono[idx1] * frac;
  }

  return out;
}

export async function extractAudioPcm16k(
  mediaBlob: Blob
): Promise<{ pcm: Float32Array; durationSeconds: number }> {
  const arrayBuffer = await mediaBlob.arrayBuffer();
  const audioCtx = new AudioContext();
  try {
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const channels: Float32Array[] = [];
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      channels.push(audioBuffer.getChannelData(c));
    }
    const pcm = resampleTo16kMono(channels, audioBuffer.sampleRate);
    return {
      pcm,
      durationSeconds: audioBuffer.duration || pcm.length / WHISPER_SAMPLE_RATE,
    };
  } finally {
    try {
      await audioCtx.close();
    } catch {}
  }
}
