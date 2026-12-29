/**
 * Clipki Automatic Motion Text Engine — Multi-Element Canvas Renderer (G1-C)
 *
 * Pure, UI-independent Canvas 2D renderer for MotionCompositionData (G1-A/G1-B).
 * Supports multiple simultaneous elements, mixed font roles, independent
 * entrance/exit animations, measured text wrapping, safe-zone clamping,
 * and deterministic collision resolution across 9:16, 1:1, 4:5, and 16:9.
 */

import { AspectRatioOption } from '../shared/types';
import {
  MotionCompositionData,
  MotionCompositionStyleId,
  MotionFontRole,
  MotionScene,
  MotionTextElement,
  validateMotionComposition,
} from '../shared/motionComposition';
import {
  AdaptiveElementColorDecision,
  SceneColorTracker,
} from './colorIntelligence';

export interface MotionRenderDimensions {
  width: number;
  height: number;
  aspectRatio?: AspectRatioOption;
}

export interface MotionRenderOptions {
  skipValidation?: boolean;
  colorTracker?: SceneColorTracker;
}

export interface MotionRenderResult {
  rendered: boolean;
  sceneId: string | null;
  renderedElementIds: string[];
  collisionAdjustments: number;
}

export interface ElementAnimationState {
  opacity: number;
  scale: number;
  translateX: number;
  translateY: number;
  rotationRad: number;
  clipRevealRatio: number;
}

interface BoundingBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface LaidOutElement {
  element: MotionTextElement;
  fontSize: number;
  lineHeight: number;
  fontString: string;
  lines: string[];
  box: BoundingBox;
  anchorX: number;
  anchorY: number;
  padX: number;
  padY: number;
  borderRadius: number;
}

interface CachedSceneLayout {
  elementsById: Map<string, LaidOutElement>;
  orderedElements: LaidOutElement[];
  collisionAdjustments: number;
}

const SANS_STACK =
  '"Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';
const SERIF_ITALIC_STACK = '"Playfair Display", Georgia, "Times New Roman", serif';
const DISPLAY_STACK =
  '"Archivo", "Arial Black", Impact, system-ui, -apple-system, BlinkMacSystemFont, sans-serif';

const MAX_SCENE_LAYOUT_CACHE = 80;
const sceneLayoutCache = new Map<string, CachedSceneLayout>();
const defaultColorTracker = new SceneColorTracker();

export function clearMotionSceneLayoutCache(): void {
  sceneLayoutCache.clear();
  defaultColorTracker.clear();
}

interface MeasuredTextBox {
  width: number;
  actualHeight: number;
}

function measureTextWithMetrics(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number
): MeasuredTextBox {
  const m = ctx.measureText(text) as TextMetrics & {
    actualBoundingBoxAscent?: number;
    actualBoundingBoxDescent?: number;
  };
  const width = Number.isFinite(m.width) ? m.width : text.length * fontSize * 0.56;
  const hasAscentDescent =
    typeof m.actualBoundingBoxAscent === 'number' &&
    typeof m.actualBoundingBoxDescent === 'number' &&
    m.actualBoundingBoxAscent + m.actualBoundingBoxDescent > 0;
  const actualHeight = hasAscentDescent
    ? m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
    : fontSize;
  return { width, actualHeight };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutQuad(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function buildFontString(fontRole: MotionFontRole, weight: number, fontSize: number): string {
  if (fontRole === 'serif_italic') {
    return `italic ${weight} ${fontSize}px ${SERIF_ITALIC_STACK}`;
  }
  if (fontRole === 'display') {
    return `${weight} ${fontSize}px ${DISPLAY_STACK}`;
  }
  return `${weight} ${fontSize}px ${SANS_STACK}`;
}

function applyTransform(text: string, transform: MotionTextElement['typography']['transform']): string {
  if (transform === 'lowercase') return text.toLowerCase();
  if (transform === 'uppercase') return text.toUpperCase();
  return text;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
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
 * Binary-searches for the active scene at `currentTimeSeconds`.
 */
export function findActiveMotionScene(
  scenes: MotionScene[] | undefined,
  currentTimeSeconds: number
): MotionScene | null {
  if (!Array.isArray(scenes) || scenes.length === 0 || !Number.isFinite(currentTimeSeconds)) {
    return null;
  }

  let lo = 0;
  let hi = scenes.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = scenes[mid];
    if (currentTimeSeconds < s.start) {
      hi = mid - 1;
    } else if (currentTimeSeconds > s.end) {
      lo = mid + 1;
    } else {
      return s;
    }
  }
  return null;
}

/**
 * Computes deterministic entrance + exit animation state for an element at `currentTimeSeconds`.
 * Entrance and exit timings remain independent of total element duration so short (0.22s)
 * elements stay crisp and readable.
 */
export function computeElementAnimationState(
  el: MotionTextElement,
  currentTimeSeconds: number,
  fontSize: number
): ElementAnimationState {
  const mot = el.motion;
  const elapsed = Math.max(0, currentTimeSeconds - el.start);
  const remaining = Math.max(0, el.end - currentTimeSeconds);
  const totalDur = Math.max(0.01, el.end - el.start);

  const enterSec = Math.max(0.001, mot.enterDurationMs / 1000);
  const enterRaw = mot.enterDurationMs <= 0 ? 1 : clamp(elapsed / enterSec, 0, 1);

  let enterOpacity = mot.opacityTo;
  let enterScale = mot.scaleTo;
  let translateX = 0;
  let translateY = 0;
  let clipRevealRatio = 1;

  if (mot.enterType === 'spring_pop') {
    if (enterRaw < 0.65) {
      const t = easeOutCubic(enterRaw / 0.65);
      enterScale = lerp(mot.scaleFrom, mot.scalePeak, t);
    } else {
      const t = easeInOutQuad((enterRaw - 0.65) / 0.35);
      enterScale = lerp(mot.scalePeak, mot.scaleTo, t);
    }
    const popEase = easeOutCubic(Math.min(1, enterRaw / 0.65));
    enterOpacity = lerp(mot.opacityFrom, mot.opacityTo, popEase);
    translateX = (1 - popEase) * fontSize * mot.translateXRatio;
    translateY = (1 - popEase) * fontSize * mot.translateYRatio;
  } else if (mot.enterType === 'slide_up') {
    const ease = easeOutCubic(enterRaw);
    clipRevealRatio = ease;
    enterOpacity = lerp(mot.opacityFrom, mot.opacityTo, ease);
    enterScale = lerp(mot.scaleFrom, mot.scaleTo, ease);
    translateX = (1 - ease) * fontSize * mot.translateXRatio;
    translateY = (1 - ease) * fontSize * mot.translateYRatio;
  } else {
    const ease = easeOutCubic(enterRaw);
    enterOpacity = lerp(mot.opacityFrom, mot.opacityTo, ease);
    enterScale = lerp(mot.scaleFrom, mot.scaleTo, ease);
    // Subtle Editorial hold drift after entrance settles when rotation is 0
    if (mot.enterType === 'fade_drift' && mot.rotationDeg === 0 && enterRaw >= 1 && totalDur > enterSec) {
      const holdProgress = clamp((elapsed - enterSec) / Math.max(0.05, totalDur - enterSec), 0, 1);
      enterScale *= 1 + 0.018 * holdProgress;
    }
    translateX = (1 - ease) * fontSize * mot.translateXRatio;
    translateY = (1 - ease) * fontSize * mot.translateYRatio;
  }

  // Independent exit animation; for very short elements (<= 0.25s), keep exit concise so text stays readable
  let exitOpacity = 1;
  let exitTranslateY = 0;
  if (mot.exitType !== 'cut' && mot.exitDurationMs > 0) {
    const maxExitForShort = totalDur <= 0.25 ? Math.min(0.06, totalDur * 0.28) : totalDur * 0.45;
    const exitSec = Math.min(mot.exitDurationMs / 1000, maxExitForShort);
    if (exitSec > 0.005 && remaining < exitSec) {
      const exitProgress = clamp(1 - remaining / exitSec, 0, 1);
      exitOpacity = 1 - easeInOutQuad(exitProgress);
      if (mot.exitType === 'slide_down') {
        exitTranslateY = easeInOutQuad(exitProgress) * fontSize * 0.14;
      }
    }
  }

  return {
    opacity: clamp(enterOpacity * exitOpacity, 0, 1),
    scale: Math.max(0.05, enterScale),
    translateX,
    translateY: translateY + exitTranslateY,
    rotationRad: (mot.rotationDeg * Math.PI) / 180,
    clipRevealRatio: clamp(clipRevealRatio, 0, 1),
  };
}

function measureWrappedElement(
  ctx: CanvasRenderingContext2D,
  el: MotionTextElement,
  baseFontSize: number,
  width: number,
  height: number,
  marginX: number,
  marginTop: number,
  marginBottom: number,
  scaleOverride: number = 1.0
): LaidOutElement {
  const displayText = applyTransform(el.text, el.typography.transform);
  let fontSize = Math.max(14, Math.round(baseFontSize * el.typography.scaleMultiplier * scaleOverride));

  let anchorX = Math.round(el.anchor.x * width);
  let anchorY = Math.round(el.anchor.y * height);
  anchorX = clamp(anchorX, marginX, width - marginX);
  anchorY = clamp(anchorY, marginTop, height - marginBottom);

  const rawMaxW =
    el.anchor.align === 'left'
      ? Math.max(100, width - anchorX - marginX)
      : el.anchor.align === 'right'
      ? Math.max(100, anchorX - marginX)
      : Math.max(120, width - marginX * 2);

  // Reserve room for peak scale + rotation so animated frames stay inside safe zones
  const peakFactor = Math.max(1.0, el.motion.scalePeak, el.motion.scaleTo);
  const rotFactor = Math.abs(el.motion.rotationDeg) > 0.1 ? 1.06 : 1.0;
  const effectiveMaxW = Math.max(90, Math.floor(rawMaxW / (peakFactor * rotFactor)));

  const words = displayText.split(/\s+/).filter(Boolean);
  const safeWords = words.length > 0 ? words : [displayText];

  const minReadableFont = 14;
  let fontString = buildFontString(el.typography.fontRole, el.typography.weight, fontSize);
  ctx.font = fontString;

  let widestWord = safeWords.reduce((m, w) => Math.max(m, ctx.measureText(w).width), 0);
  if (widestWord > effectiveMaxW && widestWord > 0) {
    fontSize = Math.max(minReadableFont, Math.floor(fontSize * (effectiveMaxW / widestWord)));
    fontString = buildFontString(el.typography.fontRole, el.typography.weight, fontSize);
    ctx.font = fontString;
    widestWord = safeWords.reduce((m, w) => Math.max(m, ctx.measureText(w).width), 0);
    while (widestWord > effectiveMaxW && fontSize > minReadableFont) {
      fontSize -= 1;
      fontString = buildFontString(el.typography.fontRole, el.typography.weight, fontSize);
      ctx.font = fontString;
      widestWord = safeWords.reduce((m, w) => Math.max(m, ctx.measureText(w).width), 0);
    }
  }

  const lines: string[] = [];
  let currentLine = '';
  for (const w of safeWords) {
    const candidate = currentLine ? `${currentLine} ${w}` : w;
    if (currentLine && ctx.measureText(candidate).width > effectiveMaxW) {
      lines.push(currentLine);
      currentLine = w;
    } else {
      currentLine = candidate;
    }
  }
  if (currentLine) lines.push(currentLine);

  let maxActualHeight = fontSize;
  for (const l of lines) {
    const m = measureTextWithMetrics(ctx, l, fontSize);
    if (m.actualHeight > maxActualHeight) maxActualHeight = m.actualHeight;
  }
  const lineHeight = Math.max(Math.round(fontSize * 1.15), Math.ceil(maxActualHeight * 1.24));
  const maxLineW = lines.reduce((m, l) => Math.max(m, measureTextWithMetrics(ctx, l, fontSize).width), 0);
  const hasPill = Boolean(el.typography.pillColor);
  const padX = hasPill ? Math.round(fontSize * 0.48) : 0;
  const padY = hasPill ? Math.round(fontSize * 0.24) : 0;
  const borderRadius = hasPill ? Math.round(fontSize * 0.3) : 0;

  const boxW = Math.ceil(maxLineW + padX * 2);
  const boxH = Math.ceil(lines.length * lineHeight + padY * 2);

  let left =
    el.anchor.align === 'left'
      ? anchorX - padX
      : el.anchor.align === 'right'
      ? anchorX - boxW + padX
      : Math.round(anchorX - boxW / 2);
  let top = Math.round(anchorY - boxH / 2);

  // Clamp box strictly inside safe zones
  if (left < marginX) {
    const shift = marginX - left;
    left += shift;
    anchorX += shift;
  }
  if (left + boxW > width - marginX) {
    const shift = left + boxW - (width - marginX);
    left -= shift;
    anchorX -= shift;
  }
  if (top < marginTop) {
    const shift = marginTop - top;
    top += shift;
    anchorY += shift;
  }
  if (top + boxH > height - marginBottom) {
    const shift = top + boxH - (height - marginBottom);
    top -= shift;
    anchorY -= shift;
  }

  return {
    element: el,
    fontSize,
    lineHeight,
    fontString,
    lines,
    padX,
    padY,
    borderRadius,
    anchorX,
    anchorY,
    box: {
      left,
      top,
      right: left + boxW,
      bottom: top + boxH,
      width: boxW,
      height: boxH,
    },
  };
}

function boxesOverlap(a: BoundingBox, b: BoundingBox, minGap: number): boolean {
  const horizOverlap = a.left < b.right + minGap && a.right + minGap > b.left;
  const vertOverlap = a.top < b.bottom + minGap && a.bottom + minGap > b.top;
  return horizOverlap && vertOverlap;
}

function shiftElementY(item: LaidOutElement, dy: number): void {
  item.anchorY += dy;
  item.box.top += dy;
  item.box.bottom += dy;
}

function getOrComputeSceneLayout(
  ctx: CanvasRenderingContext2D,
  scene: MotionScene,
  styleId: MotionCompositionStyleId,
  width: number,
  height: number,
  aspectRatio: AspectRatioOption
): CachedSceneLayout {
  const cacheKey = `${styleId}:${scene.id}:${width}x${height}:${aspectRatio}`;
  const cached = sceneLayoutCache.get(cacheKey);
  if (cached) return cached;

  const minDim = Math.min(width, height);
  const baseScale =
    aspectRatio === '16:9' ? 0.039 : aspectRatio === '1:1' ? 0.042 : 0.044;
  const baseFontSize = Math.max(22, Math.round(minDim * baseScale));

  const marginX = Math.round(width * 0.06);
  const marginTop = Math.round(height * (aspectRatio === '16:9' ? 0.08 : 0.10));
  const marginBottom = Math.round(height * (aspectRatio === '16:9' ? 0.08 : 0.11));
  const minGap = Math.max(8, Math.round(height * 0.01));

  let laidOut = scene.elements.map((el) =>
    measureWrappedElement(ctx, el, baseFontSize, width, height, marginX, marginTop, marginBottom)
  );

  // Sort top-to-bottom for deterministic collision resolution
  laidOut.sort((a, b) => a.box.top - b.box.top || a.element.start - b.element.start);

  // Hierarchy preservation pass: if a hero element was downscaled to fit available width,
  // ensure paired support elements remain proportionally smaller so hierarchy never collapses.
  const heroes = laidOut.filter((item) => item.element.role === 'hero');
  if (heroes.length > 0) {
    const minHeroFont = heroes.reduce((m, h) => Math.min(m, h.fontSize), Infinity);
    const maxSupportRatio = styleId === 'editorial' ? 0.68 : 0.74;
    const maxAllowedSupportFont = Math.max(14, Math.floor(minHeroFont * maxSupportRatio));
    for (let i = 0; i < laidOut.length; i++) {
      const item = laidOut[i];
      if (item.element.role === 'support' && item.fontSize > maxAllowedSupportFont) {
        const downRatio = maxAllowedSupportFont / Math.max(1, item.fontSize);
        laidOut[i] = measureWrappedElement(
          ctx,
          item.element,
          baseFontSize,
          width,
          height,
          marginX,
          marginTop,
          marginBottom,
          downRatio
        );
      }
    }
  }

  let collisionAdjustments = 0;

  for (let i = 1; i < laidOut.length; i++) {
    const prev = laidOut[i - 1];
    const curr = laidOut[i];

    if (boxesOverlap(prev.box, curr.box, minGap)) {
      const neededPush = prev.box.bottom + minGap - curr.box.top;
      const roomBelow = height - marginBottom - curr.box.bottom;

      if (neededPush <= roomBelow) {
        shiftElementY(curr, neededPush);
        collisionAdjustments += 1;
      } else {
        // Try pushing previous element up if room exists
        const roomAbove = prev.box.top - marginTop;
        const pushUp = Math.min(roomAbove, neededPush - roomBelow);
        if (pushUp > 0) {
          shiftElementY(prev, -pushUp);
        }
        const remainingPush = prev.box.bottom + minGap - curr.box.top;
        const newRoomBelow = height - marginBottom - curr.box.bottom;
        if (remainingPush > 0 && remainingPush <= newRoomBelow) {
          shiftElementY(curr, remainingPush);
          collisionAdjustments += 1;
        } else {
          // Deterministic scale-down fallback if vertical space is exhausted
          const scaledCurr = measureWrappedElement(
            ctx,
            curr.element,
            baseFontSize,
            width,
            height,
            marginX,
            marginTop,
            marginBottom,
            0.78
          );
          laidOut[i] = scaledCurr;
          const postPush = prev.box.bottom + minGap - scaledCurr.box.top;
          const postRoom = height - marginBottom - scaledCurr.box.bottom;
          if (postPush > 0 && postRoom > 0) {
            shiftElementY(scaledCurr, Math.min(postPush, postRoom));
          }
          collisionAdjustments += 1;
        }
      }
    }
  }

  const elementsById = new Map<string, LaidOutElement>();
  for (const item of laidOut) {
    elementsById.set(item.element.id, item);
  }

  const layout: CachedSceneLayout = {
    elementsById,
    orderedElements: laidOut,
    collisionAdjustments,
  };

  if (sceneLayoutCache.size >= MAX_SCENE_LAYOUT_CACHE) {
    const oldest = sceneLayoutCache.keys().next().value;
    if (oldest !== undefined) sceneLayoutCache.delete(oldest);
  }
  sceneLayoutCache.set(cacheKey, layout);
  return layout;
}

/**
 * Renders all active MotionTextElements for the given `MotionCompositionData` and timestamp.
 * Pure, React-independent, and deterministic.
 */
export function renderCompositionSceneFrame(
  ctx: CanvasRenderingContext2D,
  compositionData: MotionCompositionData | null | undefined,
  currentTimeSeconds: number,
  dimensions: MotionRenderDimensions,
  options?: MotionRenderOptions
): MotionRenderResult {
  const emptyResult: MotionRenderResult = {
    rendered: false,
    sceneId: null,
    renderedElementIds: [],
    collisionAdjustments: 0,
  };

  if (!ctx || !compositionData || !Number.isFinite(currentTimeSeconds)) {
    return emptyResult;
  }

  if (!options?.skipValidation) {
    const validation = validateMotionComposition(compositionData);
    if (!validation.valid) {
      return emptyResult;
    }
  }

  const { width, height, aspectRatio = '9:16' } = dimensions;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return emptyResult;
  }

  const activeScene = findActiveMotionScene(compositionData.scenes, currentTimeSeconds);
  if (!activeScene || activeScene.elements.length === 0) {
    return emptyResult;
  }

  const sceneLayout = getOrComputeSceneLayout(
    ctx,
    activeScene,
    compositionData.styleId,
    width,
    height,
    aspectRatio
  );

  const renderedElementIds: string[] = [];
  const isKinetic = compositionData.styleId === 'kinetic';
  const colorTracker = options?.colorTracker || defaultColorTracker;

  // Resolve background-aware colors BEFORE drawing any text elements so
  // getImageData() samples clean underlying video pixels rather than sibling text.
  const colorDecisions = new Map<string, AdaptiveElementColorDecision>();
  for (const laidOut of sceneLayout.orderedElements) {
    const el = laidOut.element;
    if (currentTimeSeconds < el.start || currentTimeSeconds > el.end) continue;
    colorDecisions.set(
      el.id,
      colorTracker.resolveElementColor(
        ctx,
        activeScene.id,
        compositionData.styleId,
        el.role,
        el.typography.color,
        el.typography.pillColor,
        el.typography.strokeColor,
        laidOut.box,
        width,
        height
      )
    );
  }

  for (const laidOut of sceneLayout.orderedElements) {
    const el = laidOut.element;
    if (currentTimeSeconds < el.start || currentTimeSeconds > el.end) {
      continue;
    }

    const anim = computeElementAnimationState(el, currentTimeSeconds, laidOut.fontSize);
    if (anim.opacity <= 0.01) {
      continue;
    }

    const colorDecision = colorDecisions.get(el.id) || {
      color: el.typography.color,
      pillColor: el.typography.pillColor,
      strokeColor: el.typography.strokeColor,
      needsShadow: true,
      isDarkBackground: true,
      smoothedLuminance: 0.25,
    };

    const boxCenterX = (laidOut.box.left + laidOut.box.right) / 2;
    const boxCenterY = (laidOut.box.top + laidOut.box.bottom) / 2;

    ctx.save();
    // Isolate per-element & per-scene Canvas state to prevent leakage across scene transitions
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    if (typeof (ctx as unknown as { letterSpacing?: string }).letterSpacing === 'string') {
      (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px';
    }

    if (
      anim.clipRevealRatio < 0.999 &&
      typeof ctx.beginPath === 'function' &&
      typeof ctx.rect === 'function' &&
      typeof ctx.clip === 'function'
    ) {
      const pad = 4;
      const revealH = Math.max(1, (laidOut.box.height + pad * 2) * anim.clipRevealRatio);
      const revealTop = laidOut.box.bottom + pad - revealH;
      ctx.beginPath();
      ctx.rect(laidOut.box.left - pad, revealTop, laidOut.box.width + pad * 2, revealH);
      ctx.clip();
    }

    ctx.globalAlpha = anim.opacity;
    ctx.translate(boxCenterX + anim.translateX, boxCenterY + anim.translateY);
    if (Math.abs(anim.rotationRad) > 0.0001) {
      ctx.rotate(anim.rotationRad);
    }
    if (Math.abs(anim.scale - 1) > 0.0001) {
      ctx.scale(anim.scale, anim.scale);
    }
    ctx.translate(-boxCenterX, -boxCenterY);

    ctx.font = laidOut.fontString;
    if (
      typeof (ctx as unknown as { letterSpacing?: string }).letterSpacing === 'string' &&
      typeof el.typography.letterSpacingRatio === 'number' &&
      el.typography.letterSpacingRatio !== 0
    ) {
      (ctx as unknown as { letterSpacing: string }).letterSpacing = `${(
        el.typography.letterSpacingRatio * laidOut.fontSize
      ).toFixed(2)}px`;
    }
    ctx.textAlign = el.anchor.align;
    ctx.textBaseline = 'middle';

    // Background pill (e.g. Kinetic accent_pill or contrast-adaptive scrim)
    if (colorDecision.pillColor) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
      ctx.shadowBlur = Math.max(3, Math.round(laidOut.fontSize * 0.12));
      ctx.shadowOffsetY = 3;
      drawRoundedRectPath(
        ctx,
        laidOut.box.left,
        laidOut.box.top,
        laidOut.box.width,
        laidOut.box.height,
        laidOut.borderRadius
      );
      ctx.fillStyle = colorDecision.pillColor;
      ctx.fill();
      ctx.restore();
    }

    // Style-specific shadow & stroke identity
    if (isKinetic && !colorDecision.pillColor && colorDecision.needsShadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = Math.max(2, Math.round(laidOut.fontSize * 0.08));
      ctx.shadowOffsetX = 3;
      ctx.shadowOffsetY = 4;
    } else if (!colorDecision.pillColor && colorDecision.needsShadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = Math.max(2, Math.round(laidOut.fontSize * 0.14));
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2;
    }

    const totalLines = laidOut.lines.length;
    const textStartY = boxCenterY - ((totalLines - 1) * laidOut.lineHeight) / 2;
    const textDrawX =
      el.anchor.align === 'left'
        ? laidOut.box.left + laidOut.padX
        : el.anchor.align === 'right'
        ? laidOut.box.right - laidOut.padX
        : boxCenterX;

    for (let lIdx = 0; lIdx < totalLines; lIdx++) {
      const lineText = laidOut.lines[lIdx];
      const lineY = textStartY + lIdx * laidOut.lineHeight;

      if (colorDecision.strokeColor) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(3, Math.round(laidOut.fontSize * 0.11));
        ctx.strokeStyle = colorDecision.strokeColor;
        ctx.strokeText(lineText, textDrawX, lineY);
      }

      ctx.fillStyle = colorDecision.color;
      ctx.fillText(lineText, textDrawX, lineY);
    }

    ctx.restore();
    renderedElementIds.push(el.id);
  }

  return {
    rendered: renderedElementIds.length > 0,
    sceneId: activeScene.id,
    renderedElementIds,
    collisionAdjustments: sceneLayout.collisionAdjustments,
  };
}
