/**
 * Clipki AI Creative Engine — Visual Understanding Engine (Milestone A2)
 *
 * Performs adaptive frame sampling, deterministic scene-cut detection,
 * conservative spatial face association, and background/negative-space
 * analysis within the selected clip trim range.
 */

import { AspectRatioOption } from '../shared/types';
import {
  BackgroundFrameObservation,
  ConservativeFaceTrack,
  FrameSamplerFn,
  QuadrantVisualMetrics,
  SampledVideoFrame,
  SceneCutObservation,
  TimestampedFaceObservation,
  TrimRange,
  VisualAnalysisResult,
  VisualSceneSegment,
} from '../shared/clipAnalysis';
import { getRelativeLuminance } from '../overlay/colorIntelligence';
import {
  FaceRegionBox,
  SubjectAnalysisData,
  detectFacesInVideoFrame,
  scoreCandidateRegions,
} from './subjectAwareness';
import { CapabilityReport } from './capabilityDetector';
import { AnalysisJobToken } from './jobCancellation';

const ANALYSIS_SAMPLE_WIDTH = 64;
const ANALYSIS_SAMPLE_HEIGHT = 36;

export interface AdaptiveSamplingPlan {
  timestamps: number[];
  baseIntervalSec: number;
  maxFramesBudget: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Builds a bounded, duration- and hardware-aware timestamp schedule within [trim.start, trim.end].
 */
export function computeAdaptiveSamplingPlan(
  trim: TrimRange,
  capabilities?: CapabilityReport
): AdaptiveSamplingPlan {
  const duration = Math.max(0.05, trim.duration);
  const cores = capabilities?.hardware?.hardwareConcurrency;
  const isConstrainedCpu = typeof cores === 'number' && cores <= 2;

  const maxFramesBudget = isConstrainedCpu ? 18 : 28;
  let baseIntervalSec = 1.0;
  if (duration <= 10) {
    baseIntervalSec = 0.75;
  } else if (duration <= 30) {
    baseIntervalSec = 1.25;
  } else if (duration <= 90) {
    baseIntervalSec = 2.0;
  } else {
    baseIntervalSec = 3.0;
  }

  // Ensure initial pass leaves ~25% of budget for potential cut-midpoint refinement
  const initialMax = Math.max(2, Math.floor(maxFramesBudget * 0.75));
  const estimatedCount = Math.floor(duration / baseIntervalSec) + 1;
  if (estimatedCount > initialMax) {
    baseIntervalSec = duration / Math.max(1, initialMax - 1);
  }

  const timestamps: number[] = [];
  if (duration <= 0.2) {
    timestamps.push(Number(trim.start.toFixed(3)));
  } else {
    for (let t = trim.start; t < trim.end - 0.05; t += baseIntervalSec) {
      timestamps.push(Number(t.toFixed(3)));
    }
    const lastSample = Number(Math.max(trim.start, trim.end - 0.04).toFixed(3));
    if (timestamps.length === 0 || lastSample - timestamps[timestamps.length - 1] > 0.15) {
      timestamps.push(lastSample);
    }
  }

  return {
    timestamps,
    baseIntervalSec: Number(baseIntervalSec.toFixed(3)),
    maxFramesBudget,
  };
}

/**
 * Creates a browser-native frame sampler using HTMLVideoElement + Canvas 2D.
 * Always cleans up temporary canvas memory in `finally`.
 */
export function createVideoFrameSampler(video: HTMLVideoElement): FrameSamplerFn {
  return async (timestamps, signal, onFrameSampled) => {
    if (signal.aborted || timestamps.length === 0) return [];

    const canvas = document.createElement('canvas');
    canvas.width = ANALYSIS_SAMPLE_WIDTH;
    canvas.height = ANALYSIS_SAMPLE_HEIGHT;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];

    const originalTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const wasPaused = video.paused;
    const frames: SampledVideoFrame[] = [];

    const seekTo = (timeSec: number): Promise<boolean> =>
      new Promise((resolve) => {
        if (signal.aborted) {
          resolve(false);
          return;
        }
        const target = clamp(
          timeSec,
          0,
          Number.isFinite(video.duration) && video.duration > 0
            ? Math.max(0, video.duration - 0.02)
            : timeSec
        );
        if (Math.abs(video.currentTime - target) < 0.02 && video.readyState >= 2) {
          resolve(true);
          return;
        }
        let settled = false;
        const timer = setTimeout(() => finish(false), 1500);
        const onSeeked = () => finish(true);
        const onAbort = () => finish(false);
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          signal.removeEventListener('abort', onAbort);
          resolve(ok);
        };
        video.addEventListener('seeked', onSeeked, { once: true });
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          video.currentTime = target;
        } catch {
          finish(false);
        }
      });

    try {
      if (!wasPaused) {
        video.pause();
      }

      for (let i = 0; i < timestamps.length; i++) {
        if (signal.aborted) break;
        const ts = timestamps[i];
        const ok = await seekTo(ts);
        if (!ok || signal.aborted || video.readyState < 2) continue;

        const actualTimestamp = Number.isFinite(video.currentTime)
          ? Number(video.currentTime.toFixed(3))
          : ts;

        ctx.drawImage(video, 0, 0, ANALYSIS_SAMPLE_WIDTH, ANALYSIS_SAMPLE_HEIGHT);
        const img = ctx.getImageData(0, 0, ANALYSIS_SAMPLE_WIDTH, ANALYSIS_SAMPLE_HEIGHT);
        const faceData = await detectFacesInVideoFrame(video);

        frames.push({
          timestamp: actualTimestamp,
          width: ANALYSIS_SAMPLE_WIDTH,
          height: ANALYSIS_SAMPLE_HEIGHT,
          rgba: new Uint8ClampedArray(img.data),
          faceBoxes: faceData.faceBoxes,
          faceDetectionAvailable: faceData.capabilities.faceDetectionAvailable,
        });

        onFrameSampled?.(i + 1, timestamps.length);
      }
    } finally {
      // Restore video position & playback state, and explicitly release canvas backing store
      try {
        if (Number.isFinite(originalTime)) {
          video.currentTime = originalTime;
        }
        if (!wasPaused && typeof video.play === 'function') {
          const playResult = video.play();
          if (playResult && typeof playResult.catch === 'function') {
            playResult.catch(() => {});
          }
        }
      } catch {}
      canvas.width = 0;
      canvas.height = 0;
    }

    return frames;
  };
}

interface FrameStatsInternal {
  observation: BackgroundFrameObservation;
  lumaHistogram: Float32Array; // 16 bins normalized
  lumaGrid: Float32Array;
}

function rgbToHueBin(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (max <= 0 || d / max < 0.22 || d < 0.08) return -1;
  let h = 0;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  const deg = (h * 60 + 360) % 360;
  return Math.min(11, Math.floor(deg / 30));
}

function computeBoxStats(
  lumaGrid: Float32Array,
  w: number,
  h: number,
  nx: number,
  ny: number,
  nw: number,
  nh: number
): { mean: number; stdDev: number; edgeComplexity: number; negativeSpaceScore: number } {
  const x0 = Math.max(0, Math.floor(nx * w));
  const y0 = Math.max(0, Math.floor(ny * h));
  const x1 = Math.min(w, Math.ceil((nx + nw) * w));
  const y1 = Math.min(h, Math.ceil((ny + nh) * h));

  let sum = 0;
  let count = 0;
  let edgeSum = 0;
  let edgeCount = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = y * w + x;
      const lum = lumaGrid[idx];
      sum += lum;
      count++;
      if (x + 1 < x1 && y + 1 < y1) {
        const gx = Math.abs(lumaGrid[idx + 1] - lum);
        const gy = Math.abs(lumaGrid[idx + w] - lum);
        edgeSum += Math.min(1, gx + gy);
        edgeCount++;
      }
    }
  }

  if (count === 0) {
    return { mean: 0.25, stdDev: 0, edgeComplexity: 0, negativeSpaceScore: 0.5 };
  }

  const mean = sum / count;
  let varSum = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const d = lumaGrid[y * w + x] - mean;
      varSum += d * d;
    }
  }
  const stdDev = Math.sqrt(varSum / count);
  const edgeComplexity = edgeCount > 0 ? clamp((edgeSum / edgeCount) * 3.5, 0, 1) : 0;
  const negativeSpaceScore = clamp(1 - (stdDev * 1.8 + edgeComplexity * 0.65), 0, 1);

  return {
    mean: Number(mean.toFixed(4)),
    stdDev: Number(stdDev.toFixed(4)),
    edgeComplexity: Number(edgeComplexity.toFixed(4)),
    negativeSpaceScore: Number(negativeSpaceScore.toFixed(4)),
  };
}

function analyzeSingleFrame(frame: SampledVideoFrame): FrameStatsInternal {
  const { width: w, height: h, rgba, timestamp } = frame;
  const total = w * h;
  const lumaGrid = new Float32Array(total);
  const lumaSamples = new Float32Array(total);
  const hist = new Float32Array(16);
  const hueBins = new Uint32Array(12);

  let sum = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const lum = getRelativeLuminance(r, g, b);
    lumaGrid[i] = lum;
    lumaSamples[i] = lum;
    sum += lum;
    const bin = Math.min(15, Math.floor(lum * 16));
    hist[bin] += 1;
    const hue = rgbToHueBin(r, g, b);
    if (hue >= 0) hueBins[hue] += 1;
  }

  if (total > 0) {
    for (let b = 0; b < 16; b++) hist[b] /= total;
  }

  const sorted = Array.from(lumaSamples).sort((a, b) => a - b);
  const mean = total > 0 ? sum / total : 0.25;
  const p10 = sorted.length > 0 ? sorted[Math.floor(sorted.length * 0.1)] : 0.15;
  const p90 =
    sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] : 0.35;

  const full = computeBoxStats(lumaGrid, w, h, 0, 0, 1, 1);

  let dominantHueBin = -1;
  let maxHueCount = Math.max(3, Math.floor(total * 0.04));
  for (let b = 0; b < 12; b++) {
    if (hueBins[b] > maxHueCount) {
      maxHueCount = hueBins[b];
      dominantHueBin = b;
    }
  }

  const quadrantDefs: Array<{ id: QuadrantVisualMetrics['regionId']; box: [number, number, number, number] }> = [
    { id: 'upper', box: [0.14, 0.12, 0.72, 0.18] },
    { id: 'lower', box: [0.14, 0.64, 0.72, 0.18] },
    { id: 'left_col', box: [0.10, 0.34, 0.36, 0.30] },
    { id: 'right_col', box: [0.54, 0.34, 0.36, 0.30] },
  ];

  const quadrants: QuadrantVisualMetrics[] = quadrantDefs.map((q) => {
    const qs = computeBoxStats(lumaGrid, w, h, q.box[0], q.box[1], q.box[2], q.box[3]);
    return {
      regionId: q.id,
      meanLuminance: qs.mean,
      luminanceStdDev: qs.stdDev,
      edgeComplexity: qs.edgeComplexity,
      negativeSpaceScore: qs.negativeSpaceScore,
    };
  });

  return {
    lumaHistogram: hist,
    lumaGrid,
    observation: {
      timestamp,
      meanLuminance: Number(mean.toFixed(4)),
      p10Luminance: Number(p10.toFixed(4)),
      p90Luminance: Number(p90.toFixed(4)),
      luminanceStdDev: full.stdDev,
      edgeComplexity: full.edgeComplexity,
      dominantHueBin,
      polarity: mean < 0.56 ? 'dark' : 'light',
      negativeSpaceScore: full.negativeSpaceScore,
      negativeSpaceProvenance: 'heuristic',
      quadrants,
      provenance: 'measured',
    },
  };
}

function compareFrames(a: FrameStatsInternal, b: FrameStatsInternal): {
  histogramDelta: number;
  lumaDelta: number;
  motionScore: number;
} {
  let histDiff = 0;
  for (let i = 0; i < 16; i++) {
    histDiff += Math.abs(a.lumaHistogram[i] - b.lumaHistogram[i]);
  }
  const histogramDelta = clamp(histDiff / 2, 0, 1);
  const lumaDelta = Math.abs(a.observation.meanLuminance - b.observation.meanLuminance);

  const len = Math.min(a.lumaGrid.length, b.lumaGrid.length);
  let sad = 0;
  for (let i = 0; i < len; i++) {
    sad += Math.abs(a.lumaGrid[i] - b.lumaGrid[i]);
  }
  const motionScore = len > 0 ? clamp((sad / len) * 2.5, 0, 1) : 0;

  return {
    histogramDelta: Number(histogramDelta.toFixed(4)),
    lumaDelta: Number(lumaDelta.toFixed(4)),
    motionScore: Number(motionScore.toFixed(4)),
  };
}

function boxIoU(a: FaceRegionBox, b: FaceRegionBox): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = xOverlap * yOverlap;
  if (inter <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function unionBoxes(a: FaceRegionBox, b: FaceRegionBox): FaceRegionBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(Math.max(0.01, right - x).toFixed(4)),
    height: Number(Math.max(0.01, bottom - y).toFixed(4)),
    confidence: Math.max(a.confidence ?? 0.6, b.confidence ?? 0.6),
  };
}

function buildConservativeFaceTracks(
  detections: TimestampedFaceObservation[]
): ConservativeFaceTrack[] {
  const tracks: Array<{
    trackId: string;
    start: number;
    end: number;
    sampleCount: number;
    lastBox: FaceRegionBox;
    unionBox: FaceRegionBox;
  }> = [];

  for (const det of detections) {
    for (const box of det.boxes) {
      let bestIdx = -1;
      let bestIoU = 0.3; // Conservative spatial overlap threshold
      for (let t = 0; t < tracks.length; t++) {
        if (det.timestamp - tracks[t].end > 2.5) continue;
        const iou = boxIoU(tracks[t].lastBox, box);
        if (iou >= bestIoU) {
          bestIoU = iou;
          bestIdx = t;
        }
      }

      if (bestIdx >= 0) {
        const tr = tracks[bestIdx];
        tr.end = det.timestamp;
        tr.sampleCount += 1;
        tr.lastBox = box;
        tr.unionBox = unionBoxes(tr.unionBox, box);
      } else {
        tracks.push({
          trackId: `face_track_${tracks.length}`,
          start: det.timestamp,
          end: det.timestamp,
          sampleCount: 1,
          lastBox: box,
          unionBox: { ...box },
        });
      }
    }
  }

  return tracks.map((tr) => ({
    trackId: tr.trackId,
    start: tr.start,
    end: tr.end,
    sampleCount: tr.sampleCount,
    unionBox: tr.unionBox,
    confidence: Number(Math.min(0.92, 0.5 + tr.sampleCount * 0.08).toFixed(3)),
    provenance: 'heuristic',
    trackingMethod: 'spatial_iou_conservative',
  }));
}

export async function analyzeVisualContent(options: {
  trimRange: TrimRange;
  aspectRatio: AspectRatioOption;
  isSplitLayout: boolean;
  capabilities: CapabilityReport;
  frameSampler?: FrameSamplerFn;
  videoElement?: HTMLVideoElement | null;
  token: AnalysisJobToken;
  onSampleProgress?: (sampled: number, total: number) => void;
}): Promise<VisualAnalysisResult> {
  const {
    trimRange,
    aspectRatio,
    isSplitLayout,
    capabilities,
    frameSampler,
    videoElement,
    token,
    onSampleProgress,
  } = options;

  const plan = computeAdaptiveSamplingPlan(trimRange, capabilities);
  const sampler: FrameSamplerFn | null =
    frameSampler ?? (videoElement ? createVideoFrameSampler(videoElement) : null);

  if (!sampler) {
    const fallbackRegions = scoreCandidateRegions(undefined, aspectRatio, isSplitLayout);
    return {
      sampledFrameCount: 0,
      samplingStrategy: {
        baseIntervalSec: plan.baseIntervalSec,
        refinedNearCuts: false,
        maxFramesBudget: plan.maxFramesBudget,
      },
      scenes: [
        {
          id: 'vscene_0',
          index: 0,
          start: trimRange.start,
          end: trimRange.end,
          confidence: 0,
          startBoundaryReason: 'clip_start',
          endBoundaryReason: 'clip_end',
          meanLuminance: 0.25,
          polarity: 'dark',
          complexityScore: 0.3,
          motionScore: 0,
          provenance: 'unavailable',
        },
      ],
      sceneCuts: [],
      subjects: {
        capabilities: {
          faceDetection:
            capabilities.nativeFaceDetector === 'supported' ? 'available' : 'unavailable',
          personDetection: 'unavailable',
          fullBodyTracking: 'unavailable',
          foregroundSegmentation: 'unavailable',
        },
        faceDetections: [],
        faceTracks: [],
        preferredSafeRegions: fallbackRegions,
      },
      backgroundFrames: [],
      provenance: 'unavailable',
    };
  }

  token.throwIfCancelled();
  let frames = await sampler(plan.timestamps, token.signal, onSampleProgress);
  token.throwIfCancelled();

  frames = frames
    .filter((f) => f.timestamp >= trimRange.start - 0.05 && f.timestamp <= trimRange.end + 0.05)
    .map((f) => ({
      ...f,
      timestamp: Number(clamp(f.timestamp, trimRange.start, trimRange.end).toFixed(3)),
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
  let stats = frames.map(analyzeSingleFrame);

  // Adaptive refinement: sample midpoints near potential visual cuts within remaining budget
  const remainingBudget = Math.max(0, plan.maxFramesBudget - frames.length);
  const refinementTimestamps: number[] = [];
  if (remainingBudget > 0 && stats.length >= 2) {
    for (let i = 1; i < stats.length && refinementTimestamps.length < remainingBudget; i++) {
      const diff = compareFrames(stats[i - 1], stats[i]);
      const gap = frames[i].timestamp - frames[i - 1].timestamp;
      if (gap > 0.35 && diff.histogramDelta >= 0.24) {
        refinementTimestamps.push(Number(((frames[i - 1].timestamp + frames[i].timestamp) / 2).toFixed(3)));
      }
    }
  }

  let refinedNearCuts = false;
  if (refinementTimestamps.length > 0) {
    const extraFrames = await sampler(refinementTimestamps, token.signal);
    token.throwIfCancelled();
    if (extraFrames.length > 0) {
      refinedNearCuts = true;
      frames = [...frames, ...extraFrames]
        .filter((f) => f.timestamp >= trimRange.start - 0.05 && f.timestamp <= trimRange.end + 0.05)
        .map((f) => ({
          ...f,
          timestamp: Number(clamp(f.timestamp, trimRange.start, trimRange.end).toFixed(3)),
        }))
        .sort((a, b) => a.timestamp - b.timestamp);
      stats = frames.map(analyzeSingleFrame);
    }
  }

  // Scene cut detection (requires both histogram shift and pixel/luma change to avoid false cuts on small shakes)
  const sceneCuts: SceneCutObservation[] = [];
  for (let i = 1; i < stats.length; i++) {
    const diff = compareFrames(stats[i - 1], stats[i]);
    if (diff.histogramDelta >= 0.28 && (diff.lumaDelta >= 0.14 || diff.motionScore >= 0.22)) {
      const confidence = clamp(diff.histogramDelta * 0.65 + diff.motionScore * 0.35, 0.35, 0.96);
      sceneCuts.push({
        timestamp: frames[i].timestamp,
        confidence: Number(confidence.toFixed(3)),
        histogramDelta: diff.histogramDelta,
        lumaDelta: diff.lumaDelta,
        provenance: 'heuristic',
      });
    }
  }

  // Build visual scene segments strictly inside [trimRange.start, trimRange.end]
  const rawCutPoints = [trimRange.start];
  for (const cut of sceneCuts) {
    if (cut.timestamp > rawCutPoints[rawCutPoints.length - 1] + 0.02 && cut.timestamp < trimRange.end - 0.02) {
      rawCutPoints.push(cut.timestamp);
    }
  }
  rawCutPoints.push(trimRange.end);

  const scenes: VisualSceneSegment[] = [];
  const totalSegs = rawCutPoints.length - 1;
  for (let s = 0; s < totalSegs; s++) {
    const start = rawCutPoints[s];
    const end = rawCutPoints[s + 1];
    const isFirst = s === 0;
    const isLast = s === totalSegs - 1;

    const inSeg = stats.filter(
      (st) =>
        st.observation.timestamp >= start - 0.001 &&
        (isLast ? st.observation.timestamp <= end + 0.001 : st.observation.timestamp < end - 0.001)
    );
    const sampleSet = inSeg.length > 0 ? inSeg : [];
    const avgLum =
      sampleSet.length > 0
        ? sampleSet.reduce((acc, st) => acc + st.observation.meanLuminance, 0) / sampleSet.length
        : 0.25;
    const avgComp =
      sampleSet.length > 0
        ? sampleSet.reduce((acc, st) => acc + st.observation.edgeComplexity, 0) / sampleSet.length
        : 0.3;

    // Compute motionScore strictly from consecutive frame pairs inside THIS scene
    const sceneMotions: number[] = [];
    for (let k = 1; k < sampleSet.length; k++) {
      sceneMotions.push(compareFrames(sampleSet[k - 1], sampleSet[k]).motionScore);
    }
    const avgMot =
      sceneMotions.length > 0
        ? sceneMotions.reduce((acc, m) => acc + m, 0) / sceneMotions.length
        : 0;

    const matchingCut = !isFirst ? sceneCuts[s - 1] : null;
    scenes.push({
      id: `vscene_${scenes.length}`,
      index: scenes.length,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      confidence: matchingCut ? matchingCut.confidence : sampleSet.length > 0 ? 0.8 : 0,
      startBoundaryReason: isFirst ? 'clip_start' : 'visual_cut',
      endBoundaryReason: isLast ? 'clip_end' : 'visual_cut',
      meanLuminance: Number(avgLum.toFixed(4)),
      polarity: avgLum < 0.56 ? 'dark' : 'light',
      complexityScore: Number(avgComp.toFixed(4)),
      motionScore: Number(avgMot.toFixed(4)),
      provenance: sampleSet.length > 0 ? 'measured' : 'unavailable',
    });
  }

  // Subject awareness
  const anyFaceApiAvailable = frames.some((f) => Boolean(f.faceDetectionAvailable));
  const faceDetections: TimestampedFaceObservation[] = frames.map((f) => ({
    timestamp: f.timestamp,
    boxes: f.faceBoxes || [],
    confidence: f.faceDetectionAvailable ? 0.8 : 0,
    provenance: f.faceDetectionAvailable ? 'model_inferred' : 'unavailable',
  }));
  const faceTracks = buildConservativeFaceTracks(faceDetections);
  const allFaceBoxes = faceTracks.map((tr) => tr.unionBox);

  const subjectData: SubjectAnalysisData = {
    faceBoxes: allFaceBoxes,
    capabilities: {
      faceDetectionAvailable: anyFaceApiAvailable,
      personDetectionAvailable: false,
      foregroundSegmentationAvailable: false,
    },
  };
  const preferredSafeRegions = scoreCandidateRegions(subjectData, aspectRatio, isSplitLayout);

  return {
    sampledFrameCount: frames.length,
    samplingStrategy: {
      baseIntervalSec: plan.baseIntervalSec,
      refinedNearCuts,
      maxFramesBudget: plan.maxFramesBudget,
    },
    scenes,
    sceneCuts,
    subjects: {
      capabilities: {
        faceDetection: anyFaceApiAvailable ? 'available' : 'unavailable',
        personDetection: 'unavailable',
        fullBodyTracking: 'unavailable',
        foregroundSegmentation: 'unavailable',
      },
      faceDetections,
      faceTracks,
      preferredSafeRegions,
    },
    backgroundFrames: stats.map((s) => s.observation),
    provenance: frames.length > 0 ? 'measured' : 'unavailable',
  };
}
