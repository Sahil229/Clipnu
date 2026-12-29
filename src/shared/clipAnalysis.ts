/**
 * Clipki AI Creative Engine — Multimodal Clip Analysis Contracts (Milestone A2)
 *
 * Defines deterministic, serializable data structures produced by A2
 * (Multimodal Clip Understanding) for future consumption by A3 (Creative Director).
 * Explicitly separates measured observations, heuristic estimates, and unavailable
 * capabilities. Contains zero CreativeBrief or typography/animation decisions.
 */

import { AiCaptionsData, AspectRatioOption } from './types';
import { CapabilityReport } from '../ai/capabilityDetector';
import { AnalyzedWord, SpeechCompositionUnit, SpeechPhrase } from '../ai/speechIntelligence';
import { CandidateRegionScore, FaceRegionBox } from '../ai/subjectAwareness';

/**
 * Observation provenance categories (pre-A3 A2 schema refinement, schemaVersion: 1):
 * - 'measured': Direct pixel or audio signal computation (luminance, RMS energy, pixel delta).
 * - 'model_inferred': Output from a local ML/browser model (Whisper transcription, FaceDetector).
 * - 'heuristic': Rule-based or thresholded estimate (scene cuts, negative space, phrase importance, tracks).
 * - 'unavailable': Required signal or browser capability was absent.
 */
export type ObservationProvenance = 'measured' | 'model_inferred' | 'heuristic' | 'unavailable';

export interface TrimRange {
  start: number;
  end: number;
  duration: number;
}

export interface ClipAnalysisProgress {
  phase: 'capabilities' | 'sampling_visual' | 'analyzing_audio' | 'integrating' | 'complete';
  percent: number; // 0 to 100
  message: string;
}

export interface SampledVideoFrame {
  timestamp: number;
  width: number;
  height: number;
  /** Downsampled RGBA pixel buffer (e.g. 64x36 or 96x54) for deterministic visual analysis. */
  rgba: Uint8ClampedArray;
  /** Optional native/local face detections for this sampled frame. */
  faceBoxes?: FaceRegionBox[];
  faceDetectionAvailable?: boolean;
}

export type FrameSamplerFn = (
  timestamps: number[],
  signal: AbortSignal,
  onFrameSampled?: (index: number, total: number) => void
) => Promise<SampledVideoFrame[]>;

export interface ClipAnalysisInput {
  clipId: string;
  /**
   * Explicit source content revision/identity token (e.g. clip record updatedAt or hash).
   * Caching is bypassed when sourceRevision is omitted to prevent stale analysis on changed media.
   */
  sourceRevision?: string;
  trimStart?: number;
  trimEnd?: number;
  durationSeconds?: number;
  aspectRatio?: AspectRatioOption;
  isSplitLayout?: boolean;
  /** Optional media blob for local audio extraction when pcm16k is not pre-supplied. */
  mediaBlob?: Blob | null;
  /** Optional browser video element for adaptive frame sampling. */
  videoElement?: HTMLVideoElement | null;
  /** Optional pre-computed Whisper captions (always in source-clip coordinates). */
  aiCaptions?: AiCaptionsData | null;
  /** Optional pre-extracted 16 kHz mono PCM buffer. */
  pcm16k?: Float32Array | null;
  /**
   * Coordinate space of pre-supplied `pcm16k`. Defaults to 'source' (sample 0 = source t=0).
   * Set to 'trim_relative' if the caller already sliced `pcm16k` to `[trimStart, trimEnd]`.
   */
  pcmCoordinateSpace?: 'source' | 'trim_relative';
  /** Optional custom frame sampler (for testing or worker-backed decoding). */
  frameSampler?: FrameSamplerFn;
  /**
   * Optional Whisper transcription callback invoked with trim-sliced PCM `[trimStart, trimEnd]`.
   * Returned timestamps are treated as 'trim_relative' (starting at 0) by default and translated
   * to source-clip coordinates, unless `transcribeTimestampsSpace` is 'source'.
   */
  transcribeFn?: (pcm: Float32Array, signal: AbortSignal) => Promise<AiCaptionsData | null>;
  transcribeTimestampsSpace?: 'trim_relative' | 'source';
  /** Optional progress callback. */
  onProgress?: (progress: ClipAnalysisProgress) => void;
  /** Optional context key for job cancellation isolation. */
  contextKey?: string;
  /** Bypass in-memory analysis cache. */
  bypassCache?: boolean;
}

export interface SceneCutObservation {
  timestamp: number;
  confidence: number; // 0.0 to 1.0
  histogramDelta: number;
  lumaDelta: number;
  provenance: 'heuristic';
}

export interface VisualSceneSegment {
  id: string;
  index: number;
  start: number;
  end: number;
  confidence: number;
  startBoundaryReason: 'clip_start' | 'visual_cut';
  endBoundaryReason: 'visual_cut' | 'clip_end';
  meanLuminance: number;
  polarity: 'dark' | 'light';
  complexityScore: number; // 0.0 to 1.0
  motionScore: number; // 0.0 to 1.0 (computed from frame pairs within this scene)
  provenance: ObservationProvenance;
}

export interface SubjectCapabilitySummary {
  faceDetection: 'available' | 'unavailable';
  personDetection: 'unavailable';
  fullBodyTracking: 'unavailable';
  foregroundSegmentation: 'unavailable';
}

export interface TimestampedFaceObservation {
  timestamp: number;
  boxes: FaceRegionBox[];
  confidence: number;
  provenance: ObservationProvenance;
}

export interface ConservativeFaceTrack {
  trackId: string;
  start: number;
  end: number;
  sampleCount: number;
  unionBox: FaceRegionBox;
  confidence: number;
  provenance: 'heuristic';
  /** Explicitly documents that tracks are spatial IoU associations, not identity recognition. */
  trackingMethod: 'spatial_iou_conservative';
}

export interface QuadrantVisualMetrics {
  regionId: 'upper' | 'lower' | 'left_col' | 'right_col';
  meanLuminance: number;
  luminanceStdDev: number;
  edgeComplexity: number;
  negativeSpaceScore: number; // 0.0 to 1.0 (higher = cleaner/emptier)
}

export interface BackgroundFrameObservation {
  timestamp: number;
  meanLuminance: number;
  p10Luminance: number;
  p90Luminance: number;
  luminanceStdDev: number;
  edgeComplexity: number;
  dominantHueBin: number; // 0..11, or -1 if low saturation/achromatic
  polarity: 'dark' | 'light';
  negativeSpaceScore: number;
  negativeSpaceProvenance: 'heuristic';
  quadrants: QuadrantVisualMetrics[];
  provenance: ObservationProvenance;
}

export interface VisualAnalysisResult {
  sampledFrameCount: number;
  samplingStrategy: {
    baseIntervalSec: number;
    refinedNearCuts: boolean;
    maxFramesBudget: number;
  };
  scenes: VisualSceneSegment[];
  sceneCuts: SceneCutObservation[];
  subjects: {
    capabilities: SubjectCapabilitySummary;
    faceDetections: TimestampedFaceObservation[];
    faceTracks: ConservativeFaceTrack[];
    preferredSafeRegions: CandidateRegionScore[];
  };
  backgroundFrames: BackgroundFrameObservation[];
  provenance: ObservationProvenance;
}

export interface AudioEnergyWindow {
  start: number;
  end: number;
  rms: number;
  peak: number;
  normalizedEnergy: number; // 0.0 to 1.0
  provenance: ObservationProvenance;
}

export interface SpeechPauseObservation {
  start: number;
  end: number;
  duration: number;
  isLongPause: boolean;
}

export interface SpeechPhraseInsight {
  phrase: SpeechPhrase;
  importanceScore: number; // 0.0 to 1.0
  roleHint: 'important' | 'supporting';
  pauseBefore: number;
  pauseAfter: number;
  meanEnergy: number;
  peakEnergy: number;
  speechRateWps: number;
  narrativePosition: 'opening' | 'middle' | 'closing';
  heuristicSignals: {
    hasContrastCue: boolean;
    hasNumericProofCue: boolean;
    hasQuestionOrHookCue: boolean;
    confidence: number;
    provenance: 'heuristic';
  };
}

export interface AudioSpeechAnalysisResult {
  hasSpeech: boolean;
  transcriptText: string;
  sourceLanguage: string | null;
  words: AnalyzedWord[];
  phrases: SpeechPhraseInsight[];
  compositionUnits: SpeechCompositionUnit[];
  pauses: SpeechPauseObservation[];
  energyCurve: AudioEnergyWindow[];
  rhythm: {
    medianWordDuration: number;
    totalSpeechDuration: number;
    wordsPerSecond: number;
    energyDynamicRange: number;
  };
  provenance: ObservationProvenance;
}

export type MultimodalEventType =
  | 'speech_phrase'
  | 'speech_pause'
  | 'scene_cut'
  | 'background_shift'
  | 'subject_presence'
  | 'energy_peak';

export interface MultimodalTimelineEvent {
  id: string;
  type: MultimodalEventType;
  start: number;
  end: number;
  summary: string;
  confidence: number;
  provenance: ObservationProvenance;
  metadata?: Record<string, string | number | boolean>;
}

export interface ClipAnalysisResult {
  schemaVersion: 1;
  clipId: string;
  analyzedAt: number;
  trimRange: TrimRange;
  capabilities: CapabilityReport;
  visual: VisualAnalysisResult;
  audioSpeech: AudioSpeechAnalysisResult;
  timeline: MultimodalTimelineEvent[];
  limitations: string[];
  warnings: string[];
  errors: string[];
  diagnostics: {
    totalMs: number;
    visualMs: number;
    audioMs: number;
    cacheHit: boolean;
    jobId: string;
    generation: number;
  };
}
