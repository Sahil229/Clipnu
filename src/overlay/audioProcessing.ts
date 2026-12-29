/**
 * Clipki M5 Audio Processing
 * Pure RMS/peak loudness analysis, controlled gain calculation (-14 dBFS target),
 * and smooth soft-clipping peak limiter (-1.0 dBFS ceiling).
 */

export const TARGET_RMS_DBFS = -14;
export const BALANCED_TOLERANCE_DB = 1.5;
export const SILENT_PEAK_THRESHOLD = 1e-4;
export const PEAK_CEILING_LINEAR = 0.8912509381337456; // 10^(-1 / 20) = -1.0 dBFS
export const MAX_GAIN_DB = 18;

export interface LoudnessAnalysis {
  rmsLinear: number;
  rmsDbfs: number;
  peakLinear: number;
  isSilent: boolean;
  isBalanced: boolean;
  sampleCount: number;
}

export interface NormalizationPlan {
  shouldApply: boolean;
  gainDb: number;
  gainLinear: number;
  reason: 'silent' | 'already_balanced' | 'normalize';
}

export interface SampleRange {
  startSample: number;
  endSample: number;
}

export function linearToDbfs(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 0) return -Infinity;
  return 20 * Math.log10(linear);
}

export function dbfsToLinear(dbfs: number): number {
  if (!Number.isFinite(dbfs)) return 0;
  return Math.pow(10, dbfs / 20);
}

/**
 * Analyzes integrated RMS loudness and sample peak across one or more sample ranges.
 */
export function analyzeAudioLoudness(
  channels: Float32Array[],
  ranges?: SampleRange[]
): LoudnessAnalysis {
  if (!channels || channels.length === 0 || channels[0].length === 0) {
    return {
      rmsLinear: 0,
      rmsDbfs: -Infinity,
      peakLinear: 0,
      isSilent: true,
      isBalanced: false,
      sampleCount: 0,
    };
  }

  const totalLen = channels[0].length;
  const activeRanges: SampleRange[] =
    ranges && ranges.length > 0 ? ranges : [{ startSample: 0, endSample: totalLen }];

  let sumSq = 0;
  let count = 0;
  let peak = 0;

  for (const r of activeRanges) {
    const s0 = Math.max(0, Math.min(totalLen, Math.floor(r.startSample)));
    const s1 = Math.max(s0, Math.min(totalLen, Math.floor(r.endSample)));
    for (let i = s0; i < s1; i++) {
      for (let c = 0; c < channels.length; c++) {
        const sample = channels[c][i] || 0;
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
        sumSq += sample * sample;
        count++;
      }
    }
  }

  if (count === 0 || peak < SILENT_PEAK_THRESHOLD) {
    return {
      rmsLinear: 0,
      rmsDbfs: -Infinity,
      peakLinear: peak,
      isSilent: true,
      isBalanced: false,
      sampleCount: count,
    };
  }

  const rmsLinear = Math.sqrt(sumSq / count);
  const rmsDbfs = linearToDbfs(rmsLinear);
  const isBalanced = Math.abs(rmsDbfs - TARGET_RMS_DBFS) <= BALANCED_TOLERANCE_DB;

  return {
    rmsLinear,
    rmsDbfs,
    peakLinear: peak,
    isSilent: false,
    isBalanced,
    sampleCount: count,
  };
}

/**
 * Computes controlled gain adjustment toward targetRmsDbfs, skipping silent or already-balanced audio.
 */
export function computeNormalizationGain(
  analysis: LoudnessAnalysis,
  targetRmsDbfs: number = TARGET_RMS_DBFS
): NormalizationPlan {
  if (analysis.isSilent || !Number.isFinite(analysis.rmsDbfs)) {
    return { shouldApply: false, gainDb: 0, gainLinear: 1, reason: 'silent' };
  }

  const deltaDb = targetRmsDbfs - analysis.rmsDbfs;
  if (Math.abs(deltaDb) <= BALANCED_TOLERANCE_DB) {
    return { shouldApply: false, gainDb: 0, gainLinear: 1, reason: 'already_balanced' };
  }

  const clampedDb = Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, deltaDb));
  return {
    shouldApply: true,
    gainDb: clampedDb,
    gainLinear: dbfsToLinear(clampedDb),
    reason: 'normalize',
  };
}

/**
 * Soft-clipping peak limiter that smoothly compresses samples above kneeStart up to ceiling.
 */
export function softLimitSample(sample: number, ceiling: number = PEAK_CEILING_LINEAR): number {
  const abs = Math.abs(sample);
  const kneeStart = ceiling * 0.85;
  if (abs <= kneeStart) return sample;
  const headroom = Math.max(1e-6, ceiling - kneeStart);
  const excess = (abs - kneeStart) / headroom;
  const limited = kneeStart + headroom * Math.tanh(excess);
  return sample >= 0 ? Math.min(ceiling, limited) : -Math.min(ceiling, limited);
}

/**
 * Applies gain and smooth peak limiting to a stereo Float32Array pair in place.
 */
export function applyNormalizationWithLimiter(
  left: Float32Array,
  right: Float32Array,
  gainLinear: number,
  ceiling: number = PEAK_CEILING_LINEAR
): void {
  const len = Math.min(left.length, right.length);
  for (let i = 0; i < len; i++) {
    left[i] = softLimitSample(left[i] * gainLinear, ceiling);
    right[i] = softLimitSample(right[i] * gainLinear, ceiling);
  }
}
