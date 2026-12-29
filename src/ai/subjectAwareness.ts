/**
 * Clipki Automatic Motion Text Engine — Subject-Aware Positioning
 *
 * Clear capability boundaries:
 * - Face detection protects ONLY the detected face region (plus modest hair/chin padding).
 * - Person detection (future extension) provides broader torso/shoulder/gesture bounds.
 * - Foreground segmentation (future Gen 2) provides a pixel-level alpha mask required
 *   for true `behind_subject` text-behind-person compositing.
 */

import { AspectRatioOption } from '../shared/types';
import { MotionAnchor } from '../shared/motionComposition';

/** Normalized bounding box (0.0 to 1.0) covering the detected face region only. */
export interface FaceRegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence?: number;
}

/** Normalized bounding box (0.0 to 1.0) covering upper-body/torso (future extension). */
export interface PersonRegionBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence?: number;
}

export interface SubjectSegmentationCapabilities {
  faceDetectionAvailable: boolean;
  personDetectionAvailable: boolean;
  foregroundSegmentationAvailable: boolean;
}

export interface SubjectAnalysisData {
  faceBoxes: FaceRegionBox[];
  /** Optional future extension: torso/gesture bounds when person detection is available. */
  personBoxes?: PersonRegionBox[];
  capabilities: SubjectSegmentationCapabilities;
}

export type CandidateRegionId = 'lower' | 'upper' | 'left_col' | 'right_col';

export interface CandidateRegionScore {
  regionId: CandidateRegionId;
  anchor: MotionAnchor;
  score: number;
  faceOverlapRatio: number;
}

interface NativeFaceDetectorResult {
  boundingBox?: { x: number; y: number; width: number; height: number };
}

interface NativeFaceDetector {
  detect(input: CanvasImageSource): Promise<NativeFaceDetectorResult[]>;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rectIntersectionArea(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return xOverlap * yOverlap;
}

/**
 * Expands a raw face box slightly for hair/chin safety.
 * Note: This still only protects the face/head region—not the torso or gesturing hands.
 */
export function expandFaceSafeBox(face: FaceRegionBox): FaceRegionBox {
  const padX = face.width * 0.14;
  const padTop = face.height * 0.18;
  const padBottom = face.height * 0.22;
  const x = clamp(face.x - padX, 0, 1);
  const y = clamp(face.y - padTop, 0, 1);
  const right = clamp(face.x + face.width + padX, 0, 1);
  const bottom = clamp(face.y + face.height + padBottom, 0, 1);
  return {
    x,
    y,
    width: Math.max(0.01, right - x),
    height: Math.max(0.01, bottom - y),
    confidence: face.confidence,
  };
}

/**
 * Detects face regions in a browser video/canvas frame using the native Shape Detection
 * `FaceDetector` API when available. Gracefully returns empty analysis if unsupported.
 */
export async function detectFacesInVideoFrame(
  source: HTMLVideoElement | HTMLCanvasElement | null | undefined
): Promise<SubjectAnalysisData> {
  const empty: SubjectAnalysisData = {
    faceBoxes: [],
    capabilities: {
      faceDetectionAvailable: false,
      personDetectionAvailable: false,
      foregroundSegmentationAvailable: false,
    },
  };

  if (!source || typeof window === 'undefined') {
    return empty;
  }

  const FaceDetectorCtor = (window as unknown as {
    FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetector;
  }).FaceDetector;

  if (typeof FaceDetectorCtor !== 'function') {
    return empty;
  }

  const width =
    source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height =
    source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) {
    return empty;
  }

  try {
    const detector = new FaceDetectorCtor({ fastMode: true, maxDetectedFaces: 4 });
    const results = await detector.detect(source);
    const faceBoxes: FaceRegionBox[] = [];

    for (const r of results || []) {
      const b = r?.boundingBox;
      if (!b || b.width <= 0 || b.height <= 0) continue;
      faceBoxes.push({
        x: clamp(b.x / width, 0, 1),
        y: clamp(b.y / height, 0, 1),
        width: clamp(b.width / width, 0.02, 1),
        height: clamp(b.height / height, 0.02, 1),
      });
    }

    return {
      faceBoxes,
      capabilities: {
        faceDetectionAvailable: true,
        personDetectionAvailable: false,
        foregroundSegmentationAvailable: false,
      },
    };
  } catch {
    return empty;
  }
}

/**
 * Scores candidate text regions against detected face boxes (and optional future person boxes)
 * to choose face-safe, balanced placement across aspect ratios and split layouts.
 */
export function scoreCandidateRegions(
  subjectData: SubjectAnalysisData | undefined,
  aspectRatio: AspectRatioOption,
  isSplitLayout: boolean
): CandidateRegionScore[] {
  const candidates: Array<{ id: CandidateRegionId; anchor: MotionAnchor; box: { x: number; y: number; width: number; height: number }; baseScore: number }> = [
    {
      id: 'lower',
      anchor: { x: 0.5, y: aspectRatio === '16:9' ? 0.80 : 0.74, align: 'center' },
      box: { x: 0.14, y: aspectRatio === '16:9' ? 0.70 : 0.64, width: 0.72, height: 0.18 },
      baseScore: 70,
    },
    {
      id: 'upper',
      anchor: { x: 0.5, y: aspectRatio === '16:9' ? 0.18 : 0.21, align: 'center' },
      box: { x: 0.14, y: 0.12, width: 0.72, height: 0.18 },
      baseScore: isSplitLayout ? 40 : 62,
    },
    {
      id: 'left_col',
      anchor: { x: 0.14, y: aspectRatio === '16:9' ? 0.44 : 0.54, align: 'left' },
      box: { x: 0.10, y: 0.34, width: 0.36, height: 0.30 },
      baseScore: aspectRatio === '16:9' ? 68 : 58,
    },
    {
      id: 'right_col',
      anchor: { x: 0.86, y: aspectRatio === '16:9' ? 0.44 : 0.54, align: 'right' },
      box: { x: 0.54, y: 0.34, width: 0.36, height: 0.30 },
      baseScore: aspectRatio === '16:9' ? 68 : 58,
    },
  ];

  const exclusionBoxes: FaceRegionBox[] = [
    ...(subjectData?.faceBoxes || []).map(expandFaceSafeBox),
    ...(subjectData?.personBoxes || []),
  ];

  const scored: CandidateRegionScore[] = candidates.map((c) => {
    const area = c.box.width * c.box.height;
    let overlap = 0;

    for (const ex of exclusionBoxes) {
      overlap += rectIntersectionArea(c.box, ex);
    }

    const overlapRatio = area > 0 ? clamp(overlap / area, 0, 1) : 0;
    // Heavy penalty for overlapping any detected face or person region
    const score = c.baseScore - overlapRatio * 140;

    return {
      regionId: c.id,
      anchor: c.anchor,
      score,
      faceOverlapRatio: Number(overlapRatio.toFixed(3)),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored;
}
