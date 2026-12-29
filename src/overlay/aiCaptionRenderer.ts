/**
 * Automatic AI Caption Layout & Canvas Burn-In Renderer
 * Adapts bottom-positioned caption pill typography and safe zones across
 * 9:16, 1:1, 4:5, and 16:9 at 1080p and 2K resolutions.
 */

import { findActiveAiCaption } from '../ai/captionSegmenter';
import {
  AspectRatioOption,
  AiCaptionsData,
  CaptionStyleId,
  TimedCaptionSegment,
} from '../shared/types';
import {
  CaptionEasingType,
  CaptionStylePreset,
  getCaptionStylePreset,
  getSegmentsForStyle,
} from './captionStyles';

export interface AiCaptionLayoutMetrics {
  fontSize: number;
  lineHeight: number;
  padX: number;
  padY: number;
  borderRadius: number;
  maxBoxWidth: number;
  bottomCenterY: number; // baseline center Y in pixels
  fontString: string;
}

/**
 * Computes responsive bottom-safe typography & pill dimensions for any aspect ratio and resolution.
 */
export function computeAiCaptionLayout(
  width: number,
  height: number,
  aspectRatio: AspectRatioOption = '9:16'
): AiCaptionLayoutMetrics {
  const minDim = Math.min(width, height);
  const scaleFactor = aspectRatio === '16:9' ? 0.044 : aspectRatio === '1:1' ? 0.046 : 0.048;
  const fontSize = Math.max(24, Math.round(minDim * scaleFactor));
  const lineHeight = Math.round(fontSize * 1.28);
  const padX = Math.round(fontSize * 0.55);
  const padY = Math.round(fontSize * 0.32);
  const borderRadius = Math.round(fontSize * 0.36);
  const maxBoxWidth = Math.round(width * (aspectRatio === '16:9' ? 0.72 : 0.86));

  // Bottom safe zone: keeps captions clear of TikTok/Reels/Shorts bottom UI & player controls
  const bottomRatio = aspectRatio === '16:9' ? 0.87 : aspectRatio === '1:1' ? 0.86 : 0.83;
  const bottomCenterY = Math.round(height * bottomRatio);

  const fontString = `700 ${fontSize}px "Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`;

  return {
    fontSize,
    lineHeight,
    padX,
    padY,
    borderRadius,
    maxBoxWidth,
    bottomCenterY,
    fontString,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Renders an active TimedCaptionSegment with a dark translucent pill and restrained
 * active-word highlight onto a dedicated offscreen canvas for compositing.
 */
export function renderAiCaptionCanvas(
  segment: TimedCaptionSegment,
  activeWordIndex: number,
  width: number,
  height: number,
  aspectRatio: AspectRatioOption = '9:16'
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const layout = computeAiCaptionLayout(width, height, aspectRatio);
  const maxInnerWidth = Math.max(120, layout.maxBoxWidth - layout.padX * 2);
  const wordsRaw = segment.words.length > 0
    ? segment.words.map((w, idx) => ({ text: w.word, idx }))
    : [{ text: segment.text, idx: 0 }];

  // Scale down font size proportionally if any unbreakable word (e.g. a domain) exceeds maxInnerWidth
  let activeFontSize = layout.fontSize;
  const minCaptionFont = Math.max(18, Math.round(layout.fontSize * 0.56));
  const buildFont = (fs: number) =>
    `700 ${fs}px "Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`;

  ctx.font = buildFont(activeFontSize);
  let widestWord = wordsRaw.reduce((m, w) => Math.max(m, ctx.measureText(w.text).width), 0);
  if (widestWord > maxInnerWidth && widestWord > 0) {
    activeFontSize = Math.max(minCaptionFont, Math.floor(activeFontSize * (maxInnerWidth / widestWord)));
    ctx.font = buildFont(activeFontSize);
    widestWord = wordsRaw.reduce((m, w) => Math.max(m, ctx.measureText(w.text).width), 0);
    while (widestWord > maxInnerWidth && activeFontSize > minCaptionFont) {
      activeFontSize -= 1;
      ctx.font = buildFont(activeFontSize);
      widestWord = wordsRaw.reduce((m, w) => Math.max(m, ctx.measureText(w.text).width), 0);
    }
  }
  const activeLineHeight = Math.round(activeFontSize * 1.28);
  ctx.textBaseline = 'middle';

  // Wrap words into 1-2 lines if needed to fit maxBoxWidth
  const spaceWidth = ctx.measureText(' ').width;
  const words = wordsRaw;

  const lines: { words: { text: string; idx: number; width: number }[]; totalWidth: number }[] = [];
  let currentLine: { text: string; idx: number; width: number }[] = [];
  let currentWidth = 0;

  for (const w of words) {
    const wWidth = ctx.measureText(w.text).width;
    const added = currentLine.length > 0 ? spaceWidth + wWidth : wWidth;
    if (currentLine.length > 0 && currentWidth + added > maxInnerWidth) {
      lines.push({ words: currentLine, totalWidth: currentWidth });
      currentLine = [{ text: w.text, idx: w.idx, width: wWidth }];
      currentWidth = wWidth;
    } else {
      currentLine.push({ text: w.text, idx: w.idx, width: wWidth });
      currentWidth += added;
    }
  }
  if (currentLine.length > 0) {
    lines.push({ words: currentLine, totalWidth: currentWidth });
  }

  const maxLineWidth = lines.reduce((m, l) => Math.max(m, l.totalWidth), 0);
  const pillWidth = Math.min(layout.maxBoxWidth, Math.ceil(maxLineWidth + layout.padX * 2));
  const pillHeight = Math.ceil(lines.length * activeLineHeight + layout.padY * 2);
  const pillX = Math.round((width - pillWidth) / 2);
  const pillY = Math.round(layout.bottomCenterY - pillHeight / 2);

  ctx.save();
  drawRoundedRectPath(ctx, pillX, pillY, pillWidth, pillHeight, layout.borderRadius);
  ctx.fillStyle = 'rgba(12, 14, 18, 0.78)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, Math.round(activeFontSize * 0.04));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = Math.max(2, Math.round(activeFontSize * 0.12));
  ctx.shadowOffsetY = 1;

  for (let l = 0; l < lines.length; l++) {
    const line = lines[l];
    let cursorX = Math.round((width - line.totalWidth) / 2);
    const centerY = pillY + layout.padY + (l + 0.5) * activeLineHeight;

    for (let j = 0; j < line.words.length; j++) {
      const item = line.words[j];
      const isActive = item.idx === activeWordIndex;
      ctx.fillStyle = isActive ? '#B6FF00' : '#FFFFFF';
      ctx.fillText(item.text, cursorX, centerY, maxInnerWidth);
      cursorX += item.width + spaceWidth;
    }
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// Milestone 2: Shared Styled Caption Renderer (Minimal & Dynamic Highlight)
// ---------------------------------------------------------------------------

export interface StyledRenderOptions {
  precomputedSegments?: TimedCaptionSegment[];
}

export interface StyledAnimationProgress {
  raw: number;
  eased: number;
}

export interface CachedWordLayout {
  text: string;
  idx: number;
  width: number;
  centerX: number;
  fontString: string;
  isEmphasis: boolean;
}

export interface CachedLineLayout {
  words: CachedWordLayout[];
  totalWidth: number;
  centerY: number;
}

export interface CachedSegmentLayout {
  fontSize: number;
  lineHeight: number;
  fontString: string;
  spaceWidth: number;
  padX: number;
  padY: number;
  borderRadius: number;
  maxInnerWidth: number;
  lines: CachedLineLayout[];
}

const MAX_SEGMENT_LAYOUT_CACHE = 120;
const segmentLayoutCache = new Map<string, CachedSegmentLayout>();

export function clearStyledCaptionLayoutCache(): void {
  segmentLayoutCache.clear();
}

export function computeStyleAnimationProgress(
  elapsedSeconds: number,
  durationMs: number,
  easing: CaptionEasingType = 'ease-out'
): StyledAnimationProgress {
  const safeElapsed = Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;
  const durationSec = Math.max(0.01, durationMs / 1000);
  const raw = Math.min(1, safeElapsed / durationSec);

  let eased = raw;
  if (easing === 'ease-out') {
    eased = 1 - Math.pow(1 - raw, 2);
  } else if (easing === 'cubic-bezier(0.22,1,0.36,1)') {
    eased = 1 - Math.pow(1 - raw, 3);
  } else if (easing === 'spring-overshoot') {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    eased = 1 + c3 * Math.pow(raw - 1, 3) + c1 * Math.pow(raw - 1, 2);
  }

  return { raw, eased };
}

export function computeStyledLayoutMetrics(
  width: number,
  height: number,
  aspectRatio: AspectRatioOption,
  preset: CaptionStylePreset
): AiCaptionLayoutMetrics {
  const minDim = Math.min(width, height);
  const scaleFactor = preset.typography.fontScaleByAspect[aspectRatio] ?? 0.044;
  const fontSize = Math.max(24, Math.round(minDim * scaleFactor));
  const lineHeight = Math.round(fontSize * preset.typography.lineHeightRatio);
  const padX = Math.round(fontSize * preset.background.padXRatio);
  const padY = Math.round(fontSize * preset.background.padYRatio);
  const borderRadius = Math.round(fontSize * preset.background.borderRadiusRatio);
  const maxBoxWidthRatio = preset.positioning.maxBoxWidthRatioByAspect[aspectRatio] ?? 0.84;
  const maxBoxWidth = Math.round(width * maxBoxWidthRatio);
  const bottomRatio = preset.positioning.bottomRatioByAspect[aspectRatio] ?? 0.82;
  const bottomCenterY = Math.round(height * bottomRatio);
  const fontString = `${preset.typography.fontWeight} ${fontSize}px ${preset.typography.fontFamily}`;

  return {
    fontSize,
    lineHeight,
    padX,
    padY,
    borderRadius,
    maxBoxWidth,
    bottomCenterY,
    fontString,
  };
}

function applyTextTransform(text: string, transform: CaptionStylePreset['typography']['textTransform']): string {
  if (transform === 'lowercase') return text.toLowerCase();
  if (transform === 'uppercase') return text.toUpperCase();
  return text;
}

function isEditorialEmphasisWord(rawWord: string, idx: number, totalWords: number): boolean {
  const clean = rawWord.replace(/[^a-zA-Z0-9]/g, '');
  if (totalWords <= 1) return false;
  if (/[!?]$/.test(rawWord)) return true;
  if (clean.length >= 6) return true;
  if (idx === totalWords - 1 && totalWords >= 2 && clean.length >= 4) return true;
  return false;
}

function getOrComputeSegmentLayout(
  ctx: CanvasRenderingContext2D,
  segment: TimedCaptionSegment,
  segmentIndex: number,
  width: number,
  height: number,
  aspectRatio: AspectRatioOption,
  preset: CaptionStylePreset
): CachedSegmentLayout {
  const cacheKey = `${preset.id}:${width}x${height}:${aspectRatio}:${segmentIndex}:${segment.text}`;
  const cached = segmentLayoutCache.get(cacheKey);
  if (cached) return cached;

  const baseLayout = computeStyledLayoutMetrics(width, height, aspectRatio, preset);
  const rawMaxInnerWidth = Math.max(120, baseLayout.maxBoxWidth - baseLayout.padX * 2);
  // Reserve margin for Kinetic overshoot scale (1.12x) + rotation (±2.5 deg) to prevent edge clipping
  const maxInnerWidth =
    preset.id === 'kinetic' ? Math.max(110, Math.round(rawMaxInnerWidth / 1.16)) : rawMaxInnerWidth;

  const rawWords =
    segment.words.length > 0
      ? segment.words.map((w, idx) => ({
          text: applyTextTransform(w.word, preset.typography.textTransform),
          idx,
          isEmphasis:
            preset.id === 'editorial'
              ? isEditorialEmphasisWord(w.word, idx, segment.words.length)
              : false,
        }))
      : [
          {
            text: applyTextTransform(segment.text, preset.typography.textTransform),
            idx: 0,
            isEmphasis: false,
          },
        ];

  let activeFontSize = baseLayout.fontSize;
  const minCaptionFont = Math.max(18, Math.round(baseLayout.fontSize * 0.54));
  const buildWordFont = (fs: number, isEmphasis: boolean) => {
    if (isEmphasis && preset.typography.accentFontFamily) {
      const accentSize = Math.round(fs * preset.typography.accentScaleMultiplier);
      const accentStyle = preset.typography.accentFontStyle || 'italic';
      const accentWeight = preset.typography.accentFontWeight || preset.typography.fontWeight;
      return `${accentStyle} ${accentWeight} ${accentSize}px ${preset.typography.accentFontFamily}`;
    }
    return `${preset.typography.fontWeight} ${fs}px ${preset.typography.fontFamily}`;
  };

  const measureWidestWord = (fs: number) =>
    rawWords.reduce((m, w) => {
      ctx.font = buildWordFont(fs, w.isEmphasis);
      return Math.max(m, ctx.measureText(w.text).width);
    }, 0);

  let widestWord = measureWidestWord(activeFontSize);
  if (widestWord > maxInnerWidth && widestWord > 0) {
    activeFontSize = Math.max(minCaptionFont, Math.floor(activeFontSize * (maxInnerWidth / widestWord)));
    widestWord = measureWidestWord(activeFontSize);
    while (widestWord > maxInnerWidth && activeFontSize > minCaptionFont) {
      activeFontSize -= 1;
      widestWord = measureWidestWord(activeFontSize);
    }
  }

  const activeLineHeight = Math.round(activeFontSize * preset.typography.lineHeightRatio);
  ctx.font = buildWordFont(activeFontSize, false);
  const spaceWidth = ctx.measureText(' ').width;

  const wrappedLines: {
    words: { text: string; idx: number; width: number; fontString: string; isEmphasis: boolean }[];
    totalWidth: number;
  }[] = [];
  let currentLine: {
    text: string;
    idx: number;
    width: number;
    fontString: string;
    isEmphasis: boolean;
  }[] = [];
  let currentWidth = 0;

  for (const w of rawWords) {
    const wordFont = buildWordFont(activeFontSize, w.isEmphasis);
    ctx.font = wordFont;
    const wWidth = ctx.measureText(w.text).width;
    const added = currentLine.length > 0 ? spaceWidth + wWidth : wWidth;
    if (currentLine.length > 0 && currentWidth + added > maxInnerWidth) {
      wrappedLines.push({ words: currentLine, totalWidth: currentWidth });
      currentLine = [{ text: w.text, idx: w.idx, width: wWidth, fontString: wordFont, isEmphasis: w.isEmphasis }];
      currentWidth = wWidth;
    } else {
      currentLine.push({ text: w.text, idx: w.idx, width: wWidth, fontString: wordFont, isEmphasis: w.isEmphasis });
      currentWidth += added;
    }
  }
  if (currentLine.length > 0) {
    wrappedLines.push({ words: currentLine, totalWidth: currentWidth });
  }

  const padX = Math.round(activeFontSize * preset.background.padXRatio);
  const padY = Math.round(activeFontSize * preset.background.padYRatio);
  const borderRadius = Math.round(activeFontSize * preset.background.borderRadiusRatio);
  const totalBlockHeight = wrappedLines.length * activeLineHeight;
  const topY = Math.round(baseLayout.bottomCenterY - totalBlockHeight / 2);

  const lines: CachedLineLayout[] = wrappedLines.map((line, lIdx) => {
    let cursorX = Math.round((width - line.totalWidth) / 2);
    const centerY = topY + (lIdx + 0.5) * activeLineHeight;
    const positionedWords: CachedWordLayout[] = line.words.map((w) => {
      const centerX = cursorX + w.width / 2;
      cursorX += w.width + spaceWidth;
      return {
        text: w.text,
        idx: w.idx,
        width: w.width,
        centerX,
        fontString: w.fontString,
        isEmphasis: w.isEmphasis,
      };
    });
    return {
      words: positionedWords,
      totalWidth: line.totalWidth,
      centerY,
    };
  });

  const result: CachedSegmentLayout = {
    fontSize: activeFontSize,
    lineHeight: activeLineHeight,
    fontString: buildWordFont(activeFontSize, false),
    spaceWidth,
    padX,
    padY,
    borderRadius,
    maxInnerWidth,
    lines,
  };

  if (segmentLayoutCache.size >= MAX_SEGMENT_LAYOUT_CACHE) {
    const oldestKey = segmentLayoutCache.keys().next().value;
    if (oldestKey !== undefined) {
      segmentLayoutCache.delete(oldestKey);
    }
  }
  segmentLayoutCache.set(cacheKey, result);
  return result;
}

/**
 * Shared styled caption frame renderer (Milestone 2: Minimal & Dynamic Highlight).
 * Draws directly onto the target 2D canvas context with deterministic video-time animation.
 * Returns true if an active caption was rendered, false otherwise.
 */
export function renderStyledAiCaptionFrame(
  ctx: CanvasRenderingContext2D,
  aiCaptions: AiCaptionsData | null | undefined,
  currentTimeSeconds: number,
  width: number,
  height: number,
  aspectRatio: AspectRatioOption = '9:16',
  styleId: CaptionStyleId = 'dynamic_highlight',
  options?: StyledRenderOptions
): boolean {
  const preset = getCaptionStylePreset(styleId);
  if (!preset) return false;

  const segments = options?.precomputedSegments ?? getSegmentsForStyle(aiCaptions, styleId);
  const match = findActiveAiCaption(segments, currentTimeSeconds);
  if (!match) return false;

  const { segment, segmentIndex, activeWordIndex } = match;
  const layout = getOrComputeSegmentLayout(ctx, segment, segmentIndex, width, height, aspectRatio, preset);

  ctx.save();
  ctx.font = layout.fontString;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (styleId === 'minimal') {
    const segElapsed = Math.max(0, currentTimeSeconds - segment.start);
    const { eased } = computeStyleAnimationProgress(
      segElapsed,
      preset.animation.durationMs,
      preset.animation.easing
    );
    const scale =
      preset.animation.scaleFrom + (preset.animation.scaleTo - preset.animation.scaleFrom) * eased;

    ctx.globalAlpha = eased;
    const anchorX = width / 2;
    const anchorY = layout.lines.length > 0
      ? (layout.lines[0].centerY + layout.lines[layout.lines.length - 1].centerY) / 2
      : height * 0.8;

    ctx.translate(anchorX, anchorY);
    ctx.scale(scale, scale);
    ctx.translate(-anchorX, -anchorY);

    ctx.shadowColor = preset.outlineAndShadow.shadowColor;
    ctx.shadowBlur = Math.max(2, Math.round(layout.fontSize * preset.outlineAndShadow.shadowBlurRatio));
    ctx.shadowOffsetX = preset.outlineAndShadow.shadowOffsetX;
    ctx.shadowOffsetY = preset.outlineAndShadow.shadowOffsetY;

    for (const line of layout.lines) {
      for (const word of line.words) {
        const isSpokenOrActive = word.idx <= activeWordIndex;
        ctx.fillStyle = isSpokenOrActive ? preset.colors.activeColor : preset.colors.inactiveColor;
        ctx.fillText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);
      }
    }

    ctx.restore();
    return true;
  }

  if (styleId === 'editorial') {
    const segElapsed = Math.max(0, currentTimeSeconds - segment.start);
    const { eased } = computeStyleAnimationProgress(
      segElapsed,
      preset.animation.durationMs,
      preset.animation.easing
    );
    const scale =
      preset.animation.scaleFrom + (preset.animation.scaleTo - preset.animation.scaleFrom) * eased;
    const driftY = (1 - eased) * Math.round(layout.fontSize * preset.animation.translateYOffsetRatio);

    ctx.globalAlpha = eased;
    const anchorX = width / 2;
    const anchorY = layout.lines.length > 0
      ? (layout.lines[0].centerY + layout.lines[layout.lines.length - 1].centerY) / 2
      : height * 0.78;

    ctx.translate(anchorX, anchorY + driftY);
    ctx.scale(scale, scale);
    ctx.translate(-anchorX, -anchorY);

    ctx.shadowColor = preset.outlineAndShadow.shadowColor;
    ctx.shadowBlur = Math.max(2, Math.round(layout.fontSize * preset.outlineAndShadow.shadowBlurRatio));
    ctx.shadowOffsetX = preset.outlineAndShadow.shadowOffsetX;
    ctx.shadowOffsetY = preset.outlineAndShadow.shadowOffsetY;

    for (const line of layout.lines) {
      for (const word of line.words) {
        ctx.font = word.fontString;
        const isSpokenOrActive = word.idx <= activeWordIndex;
        if (word.isEmphasis) {
          ctx.fillStyle = isSpokenOrActive ? preset.colors.accentColor : preset.colors.inactiveColor;
        } else {
          ctx.fillStyle = isSpokenOrActive ? preset.colors.activeColor : preset.colors.inactiveColor;
        }
        ctx.fillText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);
      }
    }

    ctx.restore();
    return true;
  }

  if (styleId === 'kinetic') {
    const segElapsed = Math.max(0, currentTimeSeconds - segment.start);
    const { raw } = computeStyleAnimationProgress(
      segElapsed,
      preset.animation.durationMs,
      preset.animation.easing
    );

    // Deterministic spring overshoot: 0.72 -> 1.12 (at 65%) -> 1.0 (at 100%)
    let segScale = preset.animation.scaleTo;
    if (raw < 0.65) {
      const t = raw / 0.65;
      const easeOut = 1 - Math.pow(1 - t, 3);
      segScale = preset.animation.scaleFrom + (preset.animation.scalePeak - preset.animation.scaleFrom) * easeOut;
    } else if (raw < 1) {
      const t = (raw - 0.65) / 0.35;
      const easeInOut = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      segScale = preset.animation.scalePeak + (preset.animation.scaleTo - preset.animation.scalePeak) * easeInOut;
    }

    const popProgress = Math.min(1, raw / 0.65);
    const driftY = (1 - popProgress) * Math.round(layout.fontSize * preset.animation.translateYOffsetRatio);
    const rotSign = segmentIndex % 2 === 0 ? 1 : -1;
    const rotDeg = rotSign * preset.animation.maxRotationDeg * (1 - 0.35 * raw);
    const rotRad = (rotDeg * Math.PI) / 180;

    const anchorX = width / 2;
    const anchorY = layout.lines.length > 0
      ? (layout.lines[0].centerY + layout.lines[layout.lines.length - 1].centerY) / 2
      : height * 0.76;

    ctx.translate(anchorX, anchorY + driftY);
    ctx.rotate(rotRad);
    ctx.scale(segScale, segScale);
    ctx.translate(-anchorX, -anchorY);

    const strokeWidth = Math.max(3, Math.round(layout.fontSize * preset.outlineAndShadow.strokeWidthRatio));
    const shadowBlur = Math.max(2, Math.round(layout.fontSize * preset.outlineAndShadow.shadowBlurRatio));

    for (const line of layout.lines) {
      for (const word of line.words) {
        const isActive = word.idx === activeWordIndex;
        ctx.save();

        if (isActive) {
          ctx.translate(word.centerX, line.centerY);
          ctx.scale(1.06, 1.06);
          ctx.translate(-word.centerX, -line.centerY);
        }

        ctx.shadowColor = preset.outlineAndShadow.shadowColor;
        ctx.shadowBlur = shadowBlur;
        ctx.shadowOffsetX = preset.outlineAndShadow.shadowOffsetX;
        ctx.shadowOffsetY = preset.outlineAndShadow.shadowOffsetY;

        ctx.lineJoin = 'round';
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = preset.outlineAndShadow.strokeColor;
        ctx.strokeText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);

        if (isActive) {
          ctx.fillStyle =
            (segmentIndex + word.idx) % 3 === 1
              ? preset.colors.accentColor
              : preset.colors.activeColor;
        } else {
          ctx.fillStyle = preset.colors.baseColor;
        }
        ctx.fillText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);

        ctx.restore();
      }
    }

    ctx.restore();
    return true;
  }

  // Dynamic Highlight
  const activeWord = segment.words[activeWordIndex];
  const wordElapsed = activeWord ? Math.max(0, currentTimeSeconds - activeWord.start) : 0;
  const { eased: wordEased } = computeStyleAnimationProgress(
    wordElapsed,
    preset.animation.durationMs,
    preset.animation.easing
  );

  // Smooth micro-pop: scaleFrom -> scalePeak -> settle slightly above 1.0
  const activeScale =
    wordEased < 0.5
      ? preset.animation.scaleFrom + (preset.animation.scalePeak - preset.animation.scaleFrom) * (wordEased * 2)
      : preset.animation.scalePeak + (1.03 - preset.animation.scalePeak) * ((wordEased - 0.5) * 2);

  const strokeWidth = Math.max(2, Math.round(layout.fontSize * preset.outlineAndShadow.strokeWidthRatio));
  const shadowBlur = Math.max(2, Math.round(layout.fontSize * preset.outlineAndShadow.shadowBlurRatio));

  for (const line of layout.lines) {
    for (const word of line.words) {
      const isActive = word.idx === activeWordIndex;
      ctx.save();

      if (isActive) {
        ctx.translate(word.centerX, line.centerY);
        ctx.scale(activeScale, activeScale);
        ctx.translate(-word.centerX, -line.centerY);

        if (preset.background.type === 'active_word_pill' && preset.colors.activePillColor) {
          const pillW = word.width + layout.padX * 1.1;
          const pillH = layout.fontSize * 1.18 + layout.padY * 0.9;
          const pillX = word.centerX - pillW / 2;
          const pillY = line.centerY - pillH / 2;

          ctx.save();
          ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
          ctx.shadowBlur = Math.max(2, Math.round(layout.fontSize * 0.1));
          ctx.shadowOffsetY = 2;
          drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, layout.borderRadius);
          ctx.fillStyle = preset.colors.activePillColor;
          ctx.fill();
          ctx.restore();
        }

        ctx.fillStyle = preset.colors.activePillTextColor || preset.colors.activeColor;
        ctx.fillText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);
      } else {
        ctx.shadowColor = preset.outlineAndShadow.shadowColor;
        ctx.shadowBlur = shadowBlur;
        ctx.shadowOffsetX = preset.outlineAndShadow.shadowOffsetX;
        ctx.shadowOffsetY = preset.outlineAndShadow.shadowOffsetY;

        ctx.lineJoin = 'round';
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = preset.outlineAndShadow.strokeColor;
        ctx.strokeText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);

        ctx.fillStyle = preset.colors.inactiveColor;
        ctx.fillText(word.text, word.centerX, line.centerY, layout.maxInnerWidth);
      }

      ctx.restore();
    }
  }

  ctx.restore();
  return true;
}
