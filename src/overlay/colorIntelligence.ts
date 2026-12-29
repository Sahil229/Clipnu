/**
 * Clipki Automatic Motion Text Engine — Background-Aware Color Intelligence
 *
 * Local-first Canvas 2D pixel analysis for Editorial and Kinetic motion typography.
 * Evaluates region luminance, WCAG 2.1 contrast, and local visual complexity
 * using `ctx.getImageData()` with temporal smoothing, hysteresis, and per-scene
 * region caching to prevent frame-to-frame color flicker.
 */

import {
  MotionCompositionStyleId,
  MotionElementRole,
} from '../shared/motionComposition';

export interface ColorRegionBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface RegionColorStats {
  meanLuminance: number;
  p10Luminance: number;
  p90Luminance: number;
  luminanceStdDev: number;
  valid: boolean;
}

export interface AdaptiveElementColorDecision {
  color: string;
  pillColor?: string;
  strokeColor?: string;
  needsShadow: boolean;
  isDarkBackground: boolean;
  smoothedLuminance: number;
}

interface CachedRegionState {
  sceneId: string;
  regionKey: string;
  centerX: number;
  centerY: number;
  smoothedLuminance: number;
  isDarkBackground: boolean;
  stats: RegionColorStats;
  decisionsByRole: Map<string, AdaptiveElementColorDecision>;
}

const DARK_TO_LIGHT_THRESHOLD = 0.50;
const LIGHT_TO_DARK_THRESHOLD = 0.65;
const REGION_SHIFT_THRESHOLD = 0.22;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function srgbChannelToLinear(c: number): number {
  const n = clamp(c, 0, 255) / 255;
  return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG 2.1 relative luminance (0.0 = black, 1.0 = white).
 */
export function getRelativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return null;
}

/**
 * Computes WCAG 2.1 contrast ratio (1.0 to 21.0).
 */
export function getContrastRatio(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getHexContrastAgainstLuminance(hex: string, bgLuminance: number): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 1;
  const lum = getRelativeLuminance(rgb[0], rgb[1], rgb[2]);
  return getContrastRatio(lum, bgLuminance);
}

/**
 * Samples pixels in a Canvas 2D region to compute luminance distribution and complexity.
 * Gracefully returns `{ valid: false }` if `getImageData` is unavailable or fails.
 */
export function analyzeCanvasRegion(
  ctx: CanvasRenderingContext2D,
  box: ColorRegionBox,
  canvasWidth: number,
  canvasHeight: number
): RegionColorStats {
  const fallback: RegionColorStats = {
    meanLuminance: 0.25,
    p10Luminance: 0.15,
    p90Luminance: 0.35,
    luminanceStdDev: 0.1,
    valid: false,
  };

  if (typeof ctx.getImageData !== 'function') {
    return fallback;
  }

  const x = Math.max(0, Math.floor(box.left));
  const y = Math.max(0, Math.floor(box.top));
  const right = Math.min(canvasWidth, Math.ceil(box.left + box.width));
  const bottom = Math.min(canvasHeight, Math.ceil(box.top + box.height));
  const w = right - x;
  const h = bottom - y;

  if (w < 4 || h < 4) {
    return fallback;
  }

  try {
    const img = ctx.getImageData(x, y, w, h);
    const data = img.data;
    if (!data || data.length < 4) return fallback;

    const totalPixels = w * h;
    // Subsample at most ~256 pixels for <0.2ms analysis overhead
    const step = Math.max(1, Math.floor(totalPixels / 256));
    const samples: number[] = [];

    for (let p = 0; p < totalPixels; p += step) {
      const idx = p * 4;
      samples.push(getRelativeLuminance(data[idx], data[idx + 1], data[idx + 2]));
    }

    if (samples.length === 0) return fallback;

    samples.sort((a, b) => a - b);
    const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
    let variance = 0;
    for (const v of samples) {
      const d = v - mean;
      variance += d * d;
    }
    const stdDev = Math.sqrt(variance / samples.length);
    const p10 = samples[Math.floor(samples.length * 0.1)];
    const p90 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.9))];

    return {
      meanLuminance: mean,
      p10Luminance: p10,
      p90Luminance: p90,
      luminanceStdDev: stdDev,
      valid: true,
    };
  } catch {
    return fallback;
  }
}

/**
 * Maintains temporal smoothing, hysteresis, and per-scene region stability
 * across frames so color decisions never flicker mid-scene.
 */
export class SceneColorTracker {
  private lastRegionState: CachedRegionState | null = null;
  private sceneCache = new Map<string, CachedRegionState>();

  public clear(): void {
    this.lastRegionState = null;
    this.sceneCache.clear();
  }

  public resolveElementColor(
    ctx: CanvasRenderingContext2D,
    sceneId: string,
    styleId: MotionCompositionStyleId,
    role: MotionElementRole,
    baseColor: string,
    basePillColor: string | undefined,
    baseStrokeColor: string | undefined,
    box: ColorRegionBox,
    canvasWidth: number,
    canvasHeight: number
  ): AdaptiveElementColorDecision {
    const centerX = clamp((box.left + box.width / 2) / Math.max(1, canvasWidth), 0, 1);
    const centerY = clamp((box.top + box.height / 2) / Math.max(1, canvasHeight), 0, 1);
    // Bucket region into a coarse 4x4 grid so minor animation jitter stays in the same region
    const gridX = Math.min(3, Math.floor(centerX * 4));
    const gridY = Math.min(3, Math.floor(centerY * 4));
    const regionKey = `${sceneId}:${gridX},${gridY}`;

    let regionState = this.sceneCache.get(regionKey);

    if (!regionState) {
      const stats = analyzeCanvasRegion(ctx, box, canvasWidth, canvasHeight);
      const prev = this.lastRegionState;
      const movedSubstantially =
        !prev ||
        Math.hypot(centerX - prev.centerX, centerY - prev.centerY) > REGION_SHIFT_THRESHOLD;

      let smoothedLuminance = stats.meanLuminance;
      let isDarkBackground: boolean;

      if (stats.valid && prev && !movedSubstantially) {
        smoothedLuminance = 0.7 * prev.smoothedLuminance + 0.3 * stats.meanLuminance;
        // Hysteresis prevents rapid polarity flipping near mid-luminance
        if (prev.isDarkBackground) {
          isDarkBackground = smoothedLuminance <= LIGHT_TO_DARK_THRESHOLD;
        } else {
          isDarkBackground = smoothedLuminance < DARK_TO_LIGHT_THRESHOLD;
        }
      } else {
        isDarkBackground = smoothedLuminance < 0.56;
      }

      regionState = {
        sceneId,
        regionKey,
        centerX,
        centerY,
        smoothedLuminance,
        isDarkBackground,
        stats,
        decisionsByRole: new Map(),
      };

      this.sceneCache.set(regionKey, regionState);
      if (this.sceneCache.size > 60) {
        const firstKey = this.sceneCache.keys().next().value;
        if (firstKey !== undefined) this.sceneCache.delete(firstKey);
      }
      this.lastRegionState = regionState;
    }

    const decisionKey = `${styleId}:${role}:${baseColor}:${basePillColor || ''}`;
    const cached = regionState.decisionsByRole.get(decisionKey);
    if (cached) return cached;

    const decision = computeStyleColorDecision(
      styleId,
      role,
      baseColor,
      basePillColor,
      baseStrokeColor,
      regionState.stats,
      regionState.isDarkBackground,
      regionState.smoothedLuminance
    );

    regionState.decisionsByRole.set(decisionKey, decision);
    return decision;
  }
}

function computeStyleColorDecision(
  styleId: MotionCompositionStyleId,
  role: MotionElementRole,
  baseColor: string,
  basePillColor: string | undefined,
  baseStrokeColor: string | undefined,
  stats: RegionColorStats,
  isDarkBackground: boolean,
  smoothedLuminance: number
): AdaptiveElementColorDecision {
  // If pixel sampling is unavailable (e.g. headless mock or tainted canvas), preserve planner palette
  if (!stats.valid) {
    return {
      color: baseColor,
      pillColor: basePillColor,
      strokeColor: baseStrokeColor,
      needsShadow: true,
      isDarkBackground: true,
      smoothedLuminance,
    };
  }

  // Accent pills control their own background contrast
  if (role === 'accent_pill' || basePillColor) {
    return {
      color: baseColor,
      pillColor: basePillColor,
      strokeColor: undefined,
      needsShadow: false,
      isDarkBackground,
      smoothedLuminance,
    };
  }

  const minTargetContrast = role === 'hero' ? 3.2 : 4.5;
  const highComplexity = stats.luminanceStdDev > 0.22;
  const worstBgLum = isDarkBackground ? stats.p90Luminance : stats.p10Luminance;

  if (styleId === 'editorial') {
    // Editorial: restrained paper tones on dark, deep charcoal ink on bright
    let candidateColor = isDarkBackground
      ? role === 'hero'
        ? '#F4F1EA'
        : '#D8D3C8'
      : role === 'hero'
      ? '#18181B'
      : '#3F3F46';

    // Preserve muted gold/warm accent if it already meets contrast
    if (
      baseColor !== '#F4F1EA' &&
      baseColor !== '#FFFFFF' &&
      getHexContrastAgainstLuminance(baseColor, worstBgLum) >= minTargetContrast
    ) {
      candidateColor = baseColor;
    }

    const worstContrast = getHexContrastAgainstLuminance(candidateColor, worstBgLum);
    const needsScrim = worstContrast < minTargetContrast && highComplexity;

    return {
      color: needsScrim ? (isDarkBackground ? '#F4F1EA' : '#18181B') : candidateColor,
      pillColor: needsScrim
        ? isDarkBackground
          ? 'rgba(18, 20, 26, 0.72)'
          : 'rgba(244, 241, 234, 0.82)'
        : undefined,
      strokeColor: undefined, // Editorial avoids heavy outlines
      needsShadow: !needsScrim,
      isDarkBackground,
      smoothedLuminance,
    };
  }

  // Kinetic: crisp high-contrast base with selective electric accents
  const kineticLightCandidates = ['#FFFFFF', '#FACC15', '#22D3EE', '#A3E635'];
  const kineticDarkCandidates = ['#09090B', '#1E1B4B', '#9A3412'];

  let candidateColor = baseColor;
  const baseContrast = getHexContrastAgainstLuminance(baseColor, worstBgLum);

  if (baseContrast < minTargetContrast) {
    const pool = isDarkBackground ? kineticLightCandidates : kineticDarkCandidates;
    let best = pool[0];
    let bestRatio = getHexContrastAgainstLuminance(best, worstBgLum);
    for (const c of pool) {
      const r = getHexContrastAgainstLuminance(c, worstBgLum);
      if (r > bestRatio) {
        bestRatio = r;
        best = c;
      }
    }
    candidateColor = best;
  }

  const finalContrast = getHexContrastAgainstLuminance(candidateColor, worstBgLum);
  const needsProtection = finalContrast < minTargetContrast || highComplexity;

  return {
    color: candidateColor,
    pillColor:
      finalContrast < 2.6 && highComplexity
        ? isDarkBackground
          ? 'rgba(9, 9, 11, 0.78)'
          : 'rgba(255, 255, 255, 0.86)'
        : undefined,
    strokeColor: needsProtection
      ? isDarkBackground
        ? 'rgba(9, 9, 11, 0.85)'
        : 'rgba(255, 255, 255, 0.85)'
      : baseStrokeColor,
    needsShadow: true,
    isDarkBackground,
    smoothedLuminance,
  };
}
