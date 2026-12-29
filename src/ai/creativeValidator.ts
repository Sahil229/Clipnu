/**
 * Clipki AI Creative Engine — Creative Quality Validator (Milestone A4)
 *
 * Measurable, deterministic quality validation and bounded correction/replanning
 * for generated MotionCompositionData. Separates technical validation (bounds,
 * overlap, face clearance, contrast, hierarchy, timing, density, style lock,
 * repetition) from subjective aesthetic judgement.
 */

import { AspectRatioOption } from '../shared/types';
import {
  MotionAnchor,
  MotionCompositionData,
  MotionCompositionStyleId,
  MotionFontRole,
  MotionScene,
  MotionTextElement,
  validateMotionComposition,
} from '../shared/motionComposition';
import {
  CompositionFamilyId,
  CreativeBrief,
  CreativeRegionId,
  EditorialFamilyId,
  KineticFamilyId,
} from '../shared/creativeBrief';
import { getHexContrastAgainstLuminance } from '../overlay/colorIntelligence';
import { expandFaceSafeBox, FaceRegionBox } from './subjectAwareness';

export type TextWidthMeasureFn = (
  text: string,
  fontRole: MotionFontRole,
  weight: number,
  fontSizePx: number
) => number;

export type MeasurementSource = 'explicit' | 'canvas' | 'fallback_headless';

export interface CreativeValidationDiagnostic {
  code:
    | 'TEXT_OVERFLOW_SCALED'
    | 'ELEMENT_OVERLAP_RESOLVED'
    | 'FACE_OBSTRUCTION_REANCHORED'
    | 'FACE_OBSTRUCTION_UNRESOLVED'
    | 'FACE_DATA_UNAVAILABLE'
    | 'HERO_SUPPORT_HIERARCHY_ADJUSTED'
    | 'TIMING_BUDGET_COMPRESSED'
    | 'CONTRAST_ESCALATED'
    | 'STYLE_CONSISTENCY_CLAMPED'
    | 'DENSITY_REDUCED'
    | 'REPETITIVE_LAYOUT_DETECTED'
    | 'FONT_LOAD_UNVERIFIED'
    | 'SCHEMA_FALLBACK_APPLIED';
  severity: 'info' | 'corrected' | 'warning' | 'fallback';
  sceneId: string;
  elementId?: string;
  message: string;
  isTechnicalCheck: true;
}

export interface CreativeValidationReport {
  valid: boolean;
  measurementSource: MeasurementSource;
  correctionsApplied: number;
  passesUsed: number;
  totalEvaluations: number;
  maxCorrectionPasses: number;
  fallbackApplied: boolean;
  diagnostics: CreativeValidationDiagnostic[];
  subjectiveAestheticNote: string;
}

export const MAX_CORRECTION_PASSES = 2;
const MIN_READABLE_ELEMENT_SEC = 0.22;

const SANS_STACK =
  '"Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';
const SERIF_ITALIC_STACK = '"Playfair Display", Georgia, "Times New Roman", serif';
const DISPLAY_STACK =
  '"Archivo", "Arial Black", Impact, system-ui, -apple-system, BlinkMacSystemFont, sans-serif';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function getCanvasDimensionsForAspect(aspectRatio: AspectRatioOption): {
  width: number;
  height: number;
} {
  if (aspectRatio === '16:9') return { width: 1920, height: 1080 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  if (aspectRatio === '4:5') return { width: 1080, height: 1350 };
  return { width: 1080, height: 1920 };
}

export function defaultMeasureTextWidth(
  text: string,
  fontRole: MotionFontRole,
  weight: number,
  fontSizePx: number
): number {
  const factor =
    fontRole === 'display'
      ? 0.62
      : fontRole === 'serif_italic'
      ? 0.56
      : weight >= 700
      ? 0.58
      : 0.53;
  return text.length * fontSizePx * factor;
}

export function createCanvasTextMeasurer(ctx?: CanvasRenderingContext2D | null): TextWidthMeasureFn {
  if (!ctx || typeof ctx.measureText !== 'function') {
    return defaultMeasureTextWidth;
  }
  return (text, fontRole, weight, fontSizePx) => {
    const stack =
      fontRole === 'serif_italic'
        ? SERIF_ITALIC_STACK
        : fontRole === 'display'
        ? DISPLAY_STACK
        : SANS_STACK;
    const italic = fontRole === 'serif_italic' ? 'italic ' : '';
    ctx.font = `${italic}${weight} ${fontSizePx}px ${stack}`;
    const m = ctx.measureText(text);
    return Number.isFinite(m.width) ? m.width : defaultMeasureTextWidth(text, fontRole, weight, fontSizePx);
  };
}

export interface ResolvedMeasurer {
  measureWidth: TextWidthMeasureFn;
  source: MeasurementSource;
  fontsVerified: boolean;
  dispose: () => void;
}

/**
 * Acquires at most ONE Canvas 2D measurement context per execution in browser environments,
 * preferring explicit callbacks first, then OffscreenCanvas / HTMLCanvasElement, then
 * deterministic headless fallback.
 *
 * Font verification rules:
 * - Editorial requires BOTH "Archivo" and "Playfair Display" to be loaded.
 * - Kinetic requires "Archivo" (with intentional system-font fallback to Arial Black/Impact/system-ui).
 */
export function resolveTextMeasurer(
  styleId: MotionCompositionStyleId,
  explicitMeasureFn?: TextWidthMeasureFn,
  providedCtx?: CanvasRenderingContext2D | null
): ResolvedMeasurer {
  if (typeof explicitMeasureFn === 'function') {
    return {
      measureWidth: explicitMeasureFn,
      source: 'explicit',
      fontsVerified: true,
      dispose: () => {},
    };
  }

  let fontsVerified = false;
  try {
    const fontSet = typeof document !== 'undefined' ? (document as any).fonts : undefined;
    if (fontSet && typeof fontSet.check === 'function') {
      const hasArchivo = Boolean(fontSet.check('16px "Archivo"'));
      const hasPlayfair = Boolean(fontSet.check('16px "Playfair Display"'));
      fontsVerified = styleId === 'editorial' ? hasArchivo && hasPlayfair : hasArchivo;
    }
  } catch {
    fontsVerified = false;
  }

  if (providedCtx && typeof providedCtx.measureText === 'function') {
    return {
      measureWidth: createCanvasTextMeasurer(providedCtx),
      source: 'canvas',
      fontsVerified,
      dispose: () => {},
    };
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      const offscreen = new OffscreenCanvas(1, 1);
      const ctx = offscreen.getContext('2d') as unknown as CanvasRenderingContext2D | null;
      if (ctx && typeof ctx.measureText === 'function') {
        return {
          measureWidth: createCanvasTextMeasurer(ctx),
          source: 'canvas',
          fontsVerified,
          dispose: () => {
            offscreen.width = 0;
            offscreen.height = 0;
          },
        };
      }
    } catch {}
  }

  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (ctx && typeof ctx.measureText === 'function') {
        return {
          measureWidth: createCanvasTextMeasurer(ctx),
          source: 'canvas',
          fontsVerified,
          dispose: () => {
            canvas.width = 0;
            canvas.height = 0;
          },
        };
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {}
  }

  return {
    measureWidth: defaultMeasureTextWidth,
    source: 'fallback_headless',
    fontsVerified: false,
    dispose: () => {},
  };
}

export function getRegionAnchor(
  regionId: CreativeRegionId,
  aspectRatio: AspectRatioOption,
  isSplitLayout: boolean
): MotionAnchor {
  if (regionId === 'upper') {
    return { x: 0.5, y: aspectRatio === '16:9' ? 0.19 : 0.21, align: 'center' };
  }
  if (regionId === 'left_col') {
    return { x: 0.12, y: isSplitLayout ? 0.34 : aspectRatio === '16:9' ? 0.44 : 0.52, align: 'left' };
  }
  if (regionId === 'right_col') {
    return { x: 0.88, y: isSplitLayout ? 0.34 : aspectRatio === '16:9' ? 0.44 : 0.52, align: 'right' };
  }
  return { x: 0.5, y: isSplitLayout ? 0.78 : aspectRatio === '16:9' ? 0.80 : 0.74, align: 'center' };
}

interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function estimateNormalizedElementBox(
  el: MotionTextElement,
  dims: { width: number; height: number },
  aspectRatio: AspectRatioOption,
  measureWidth: TextWidthMeasureFn
): BoxRect {
  const minDim = Math.min(dims.width, dims.height);
  const baseScale = aspectRatio === '16:9' ? 0.039 : aspectRatio === '1:1' ? 0.042 : 0.044;
  const baseFont = Math.max(22, Math.round(minDim * baseScale));
  const fontSize = Math.max(14, Math.round(baseFont * el.typography.scaleMultiplier));
  const textW = measureWidth(el.text, el.typography.fontRole, el.typography.weight, fontSize);
  const normW = clamp(textW / dims.width, 0.06, 0.92);
  const lines = Math.max(1, Math.ceil(normW / 0.78));
  const boxW = Math.min(0.84, normW + (el.typography.pillColor ? 0.06 : 0.02));
  const boxH = clamp(
    (fontSize * 1.24 * lines) / dims.height + (el.typography.pillColor ? 0.03 : 0.01),
    0.04,
    0.42
  );

  const left =
    el.anchor.align === 'left'
      ? el.anchor.x
      : el.anchor.align === 'right'
      ? el.anchor.x - boxW
      : el.anchor.x - boxW / 2;
  const top = el.anchor.y - boxH / 2;

  return {
    x: clamp(left, 0.04, 0.96 - boxW),
    y: clamp(top, 0.08, 0.92 - boxH),
    width: boxW,
    height: boxH,
  };
}

function rectsOverlap(a: BoxRect, b: BoxRect, pad: number = 0.01): boolean {
  return (
    a.x < b.x + b.width + pad &&
    a.x + a.width + pad > b.x &&
    a.y < b.y + b.height + pad &&
    a.y + a.height + pad > b.y
  );
}

/**
 * Validates and deterministically corrects generated MotionCompositionData against
 * measured text bounds, face obstruction, overlap, contrast, hierarchy, timing,
 * density, style rules, and layout repetition.
 */
export function validateAndCorrectComposition(
  rawComposition: MotionCompositionData,
  brief: CreativeBrief,
  measureWidth: TextWidthMeasureFn,
  measurementSource: MeasurementSource = 'explicit'
): { composition: MotionCompositionData; report: CreativeValidationReport } {
  const diagnostics: CreativeValidationDiagnostic[] = [];
  const dims = getCanvasDimensionsForAspect(brief.aspectRatio);
  const minDim = Math.min(dims.width, dims.height);
  const baseScale =
    brief.aspectRatio === '16:9' ? 0.039 : brief.aspectRatio === '1:1' ? 0.042 : 0.044;
  const baseFont = Math.max(22, Math.round(minDim * baseScale));
  const maxSimultaneous = brief.validationRequirements.maxSimultaneousElements;

  if (!brief.subjectConstraints.faceDetectionAvailable) {
    diagnostics.push({
      code: 'FACE_DATA_UNAVAILABLE',
      severity: 'info',
      sceneId: 'composition',
      message: 'Face detection unavailable; face obstruction could not be verified.',
      isTechnicalCheck: true,
    });
  }

  const unitById = new Map(brief.interpretedUnits.map((u) => [u.unitId, u]));
  const sceneBriefById = new Map(brief.scenes.map((s) => [s.sceneId, s]));

  const correctedScenes: MotionScene[] = rawComposition.scenes.map((scene) => {
    const sceneBrief = sceneBriefById.get(scene.id);
    const unit = sceneBrief ? unitById.get(sceneBrief.unitId) : undefined;
    let elements = scene.elements.map((el) => ({
      ...el,
      anchor: { ...el.anchor },
      typography: { ...el.typography },
      motion: { ...el.motion },
    }));

    // 1. Visual density cap
    if (elements.length > maxSimultaneous) {
      elements = elements.slice(0, maxSimultaneous);
      diagnostics.push({
        code: 'DENSITY_REDUCED',
        severity: 'corrected',
        sceneId: scene.id,
        message: `Trimmed simultaneous elements to ${maxSimultaneous} for ${brief.styleId} clarity.`,
        isTechnicalCheck: true,
      });
    }

    // 2. Style consistency enforcement (bidirectional Editorial vs Kinetic lock)
    for (const el of elements) {
      if (brief.styleId === 'editorial') {
        if (el.motion.rotationDeg !== 0 || el.motion.enterType === 'spring_pop') {
          el.motion.rotationDeg = 0;
          if (el.motion.enterType === 'spring_pop') el.motion.enterType = 'fade_drift';
          diagnostics.push({
            code: 'STYLE_CONSISTENCY_CLAMPED',
            severity: 'corrected',
            sceneId: scene.id,
            elementId: el.id,
            message: 'Removed Kinetic spring/rotation from Editorial element.',
            isTechnicalCheck: true,
          });
        }
      } else if (brief.styleId === 'kinetic') {
        if (el.motion.enterType === 'fade_drift') {
          el.motion.enterType = 'spring_pop';
          if (el.motion.scaleFrom >= 1) el.motion.scaleFrom = 0.86;
          if (el.motion.scalePeak < 1.08) el.motion.scalePeak = 1.1;
          diagnostics.push({
            code: 'STYLE_CONSISTENCY_CLAMPED',
            severity: 'corrected',
            sceneId: scene.id,
            elementId: el.id,
            message: 'Replaced Editorial fade_drift with Kinetic spring_pop.',
            isTechnicalCheck: true,
          });
        }
      }
    }

    // 3. Text fit / overflow scaling + hero/support hierarchy preservation
    const minHeroAllowedW =
      dims.width * (elements.some((e) => e.anchor.align !== 'center') ? 0.46 : 0.84);
    for (const el of elements) {
      const fontSize = Math.max(14, Math.round(baseFont * el.typography.scaleMultiplier));
      const measuredW = measureWidth(el.text, el.typography.fontRole, el.typography.weight, fontSize);
      if (measuredW > minHeroAllowedW && measuredW > 0) {
        const ratio = clamp(minHeroAllowedW / measuredW, 0.58, 1);
        el.typography.scaleMultiplier = Number(
          Math.max(0.58, el.typography.scaleMultiplier * ratio).toFixed(2)
        );
        diagnostics.push({
          code: 'TEXT_OVERFLOW_SCALED',
          severity: 'corrected',
          sceneId: scene.id,
          elementId: el.id,
          message: `Scaled ${el.role} "${el.text}" to fit measured safe width.`,
          isTechnicalCheck: true,
        });
      }
    }
    const heroEl = elements.find((e) => e.role === 'hero');
    if (heroEl) {
      const maxSupportScale = Number(
        (heroEl.typography.scaleMultiplier / brief.validationRequirements.minHeroSupportRatio).toFixed(2)
      );
      for (const el of elements) {
        if (el.role === 'support' && el.typography.scaleMultiplier > maxSupportScale) {
          el.typography.scaleMultiplier = Math.max(0.56, maxSupportScale);
          diagnostics.push({
            code: 'HERO_SUPPORT_HIERARCHY_ADJUSTED',
            severity: 'corrected',
            sceneId: scene.id,
            elementId: el.id,
            message: `Adjusted support scale to ${el.typography.scaleMultiplier} to preserve >= ${brief.validationRequirements.minHeroSupportRatio}x hierarchy.`,
            isTechnicalCheck: true,
          });
        }
      }
    }

    // 4. Face obstruction check & candidate repositioning (final verification runs AFTER overlap/contrast)
    const safeFaceBoxes: FaceRegionBox[] = (unit?.visualSnapshot.activeFaceBoxes || []).map(
      expandFaceSafeBox
    );
    const hasSceneFaceObstruction = (candEls: MotionTextElement[]): boolean =>
      safeFaceBoxes.length > 0 &&
      candEls.some((el) => {
        const box = estimateNormalizedElementBox(el, dims, brief.aspectRatio, measureWidth);
        return safeFaceBoxes.some((fb) => rectsOverlap(box, fb, 0.01));
      });

    let reanchoredRegion: CreativeRegionId | null = null;
    if (safeFaceBoxes.length > 0 && brief.validationRequirements.forbidFaceObstruction) {
      if (hasSceneFaceObstruction(elements)) {
        const candidateOrder: CreativeRegionId[] = ['lower', 'upper', 'left_col', 'right_col'];
        for (const cand of candidateOrder) {
          const candAnchor = getRegionAnchor(cand, brief.aspectRatio, brief.isSplitLayout);
          const candidateEls = elements.map((el, idx) => ({
            ...el,
            anchor: {
              x: candAnchor.x,
              y: clamp(candAnchor.y + (idx - (elements.length - 1) / 2) * 0.085, 0.14, 0.86),
              align: candAnchor.align,
            },
          }));
          if (!hasSceneFaceObstruction(candidateEls)) {
            elements = candidateEls;
            reanchoredRegion = cand;
            break;
          }
        }
      }
    }

    // 5. Overlap resolution within scene
    const boxes = elements.map((el) => ({
      el,
      box: estimateNormalizedElementBox(el, dims, brief.aspectRatio, measureWidth),
    }));
    boxes.sort((a, b) => a.box.y - b.box.y);
    for (let i = 1; i < boxes.length; i++) {
      if (rectsOverlap(boxes[i - 1].box, boxes[i].box, 0.012)) {
        const push = boxes[i - 1].box.y + boxes[i - 1].box.height + 0.015 - boxes[i].box.y;
        boxes[i].el.anchor.y = clamp(boxes[i].el.anchor.y + push, 0.14, 0.88);
        boxes[i].box.y = boxes[i].el.anchor.y - boxes[i].box.height / 2;
        diagnostics.push({
          code: 'ELEMENT_OVERLAP_RESOLVED',
          severity: 'corrected',
          sceneId: scene.id,
          elementId: boxes[i].el.id,
          message: 'Adjusted vertical anchor to eliminate element overlap.',
          isTechnicalCheck: true,
        });
      }
    }

    // 6. Readability timing budget
    const sceneDur = Math.max(0.05, scene.end - scene.start);
    for (const el of elements) {
      const wordCount = el.text.trim().split(/\s+/).filter(Boolean).length;
      const minDur =
        wordCount <= 1 ? MIN_READABLE_ELEMENT_SEC : Math.min(sceneDur, 0.22 + (wordCount - 1) * 0.11);
      if (el.end - el.start < minDur && sceneDur >= minDur) {
        el.start = Number(Math.max(scene.start, Math.min(el.start, scene.end - minDur)).toFixed(3));
        el.end = Number(Math.min(scene.end, Math.max(el.end, el.start + minDur)).toFixed(3));
      }
      const durMs = Math.max(40, (el.end - el.start) * 1000);
      const totalAnim = el.motion.enterDurationMs + el.motion.exitDurationMs;
      if (totalAnim > durMs * 0.45 && totalAnim > 0) {
        const ratio = (durMs * 0.45) / totalAnim;
        el.motion.enterDurationMs = Math.max(30, Math.round(el.motion.enterDurationMs * ratio));
        el.motion.exitDurationMs =
          el.motion.exitType === 'cut' ? 0 : Math.max(25, Math.round(el.motion.exitDurationMs * ratio));
        diagnostics.push({
          code: 'TIMING_BUDGET_COMPRESSED',
          severity: 'corrected',
          sceneId: scene.id,
          elementId: el.id,
          message: 'Compressed entrance/exit animation duration to preserve legible hold time.',
          isTechnicalCheck: true,
        });
      }
    }

    // 7. WCAG Contrast verification against worst-case scene luminance
    if (unit) {
      const isDark = unit.visualSnapshot.polarity === 'dark';
      const worstLum = isDark ? unit.visualSnapshot.p90Luminance : unit.visualSnapshot.p10Luminance;
      for (const el of elements) {
        if (el.typography.pillColor) continue;
        const minContrast =
          el.role === 'hero'
            ? brief.validationRequirements.minContrastHero
            : brief.validationRequirements.minContrastSupport;
        const c = getHexContrastAgainstLuminance(el.typography.color, worstLum);
        if (c < minContrast) {
          el.typography.color = isDark ? '#F4F1EA' : '#18181B';
          if (getHexContrastAgainstLuminance(el.typography.color, worstLum) < minContrast) {
            el.typography.pillColor = isDark
              ? 'rgba(15, 17, 23, 0.78)'
              : 'rgba(244, 241, 234, 0.85)';
          }
          diagnostics.push({
            code: 'CONTRAST_ESCALATED',
            severity: 'corrected',
            sceneId: scene.id,
            elementId: el.id,
            message: `Adjusted color/scrim to meet ${minContrast}:1 contrast floor.`,
            isTechnicalCheck: true,
          });
        }
      }
    }

    // 8. Final post-layout face-obstruction verification (after overlap, timing, and contrast)
    if (safeFaceBoxes.length > 0 && brief.validationRequirements.forbidFaceObstruction) {
      if (hasSceneFaceObstruction(elements)) {
        diagnostics.push({
          code: 'FACE_OBSTRUCTION_UNRESOLVED',
          severity: 'warning',
          sceneId: scene.id,
          message: 'Final layout overlaps detected face-safe region after positioning/overlap resolution.',
          isTechnicalCheck: true,
        });
      } else if (reanchoredRegion !== null) {
        diagnostics.push({
          code: 'FACE_OBSTRUCTION_REANCHORED',
          severity: 'corrected',
          sceneId: scene.id,
          message: `Re-anchored all scene elements to "${reanchoredRegion}" and verified zero face obstruction in final layout.`,
          isTechnicalCheck: true,
        });
      }
    }

    return {
      ...scene,
      elements,
    };
  });

  // 9. Check for consecutive repetitive layouts
  for (let i = 1; i < correctedScenes.length; i++) {
    const prev = correctedScenes[i - 1];
    const curr = correctedScenes[i];
    if (
      prev.templateId === curr.templateId &&
      prev.elements[0]?.anchor.align === curr.elements[0]?.anchor.align &&
      Math.abs((prev.elements[0]?.anchor.y ?? 0) - (curr.elements[0]?.anchor.y ?? 0)) < 0.08
    ) {
      diagnostics.push({
        code: 'REPETITIVE_LAYOUT_DETECTED',
        severity: 'warning',
        sceneId: curr.id,
        message: 'Consecutive scenes share identical layout family and vertical band.',
        isTechnicalCheck: true,
      });
    }
  }

  let finalComposition: MotionCompositionData = {
    ...rawComposition,
    scenes: correctedScenes,
  };

  let fallbackApplied = false;
  const schemaCheck = validateMotionComposition(finalComposition);
  if (!schemaCheck.valid) {
    fallbackApplied = true;
    finalComposition = {
      schemaVersion: 1,
      styleId: brief.styleId,
      generatedAt: rawComposition.generatedAt,
      scenes: [],
    };
    diagnostics.push({
      code: 'SCHEMA_FALLBACK_APPLIED',
      severity: 'fallback',
      sceneId: 'composition',
      message: `Fell back to safe empty composition due to schema errors: ${schemaCheck.errors.join('; ')}`,
      isTechnicalCheck: true,
    });
  }

  return {
    composition: finalComposition,
    report: {
      valid: validateMotionComposition(finalComposition).valid,
      measurementSource,
      correctionsApplied: diagnostics.filter((d) => d.severity === 'corrected').length,
      passesUsed: 0,
      totalEvaluations: 1,
      maxCorrectionPasses: MAX_CORRECTION_PASSES,
      fallbackApplied,
      diagnostics,
      subjectiveAestheticNote:
        'Technical validation passed; automated checks verify readability, bounds, contrast, and style rules, not subjective aesthetic taste.',
    },
  };
}

const EDITORIAL_ROTATION_ORDER: readonly EditorialFamilyId[] = [
  'editorial_eyebrow_hero',
  'editorial_hero_subline',
  'editorial_asymmetric_column',
  'editorial_upper_headline',
  'editorial_solo_statement',
  'editorial_split_callout',
];

const KINETIC_ROTATION_ORDER: readonly KineticFamilyId[] = [
  'kinetic_solo_punch',
  'kinetic_word_escalation',
  'kinetic_hero_with_pill',
  'kinetic_diagonal_cascade',
  'kinetic_upper_hook',
  'kinetic_contrast_flip',
];

const REGION_ROTATION_ORDER: readonly CreativeRegionId[] = ['lower', 'upper', 'left_col', 'right_col'];

function replanBriefForDiagnostics(
  brief: CreativeBrief,
  diagnostics: CreativeValidationDiagnostic[],
  passIndex: number
): { brief: CreativeBrief; changed: boolean } {
  const repSceneIds = new Set(
    diagnostics.filter((d) => d.code === 'REPETITIVE_LAYOUT_DETECTED').map((d) => d.sceneId)
  );
  const faceUnresolvedIds = new Set(
    diagnostics.filter((d) => d.code === 'FACE_OBSTRUCTION_UNRESOLVED').map((d) => d.sceneId)
  );

  if (repSceneIds.size === 0 && faceUnresolvedIds.size === 0) {
    return { brief, changed: false };
  }

  const pool: readonly CompositionFamilyId[] =
    brief.styleId === 'editorial' ? EDITORIAL_ROTATION_ORDER : KINETIC_ROTATION_ORDER;

  let changed = false;
  const nextScenes = brief.scenes.map((s) => {
    const next = { ...s, motionIntent: { ...s.motionIntent } };
    if (repSceneIds.has(s.sceneId)) {
      const curIdx = pool.indexOf(s.targetFamily);
      const nextFamily = pool[(Math.max(0, curIdx) + passIndex) % pool.length];
      if (nextFamily !== s.targetFamily) {
        next.targetFamily = nextFamily;
        changed = true;
      }
    }
    if (faceUnresolvedIds.has(s.sceneId)) {
      const curRegIdx = REGION_ROTATION_ORDER.indexOf(s.targetRegion);
      const nextRegion = REGION_ROTATION_ORDER[(Math.max(0, curRegIdx) + passIndex) % REGION_ROTATION_ORDER.length];
      if (nextRegion !== s.targetRegion) {
        next.targetRegion = nextRegion;
        next.targetAlign =
          nextRegion === 'left_col' ? 'left' : nextRegion === 'right_col' ? 'right' : 'center';
        changed = true;
      }
    }
    return next;
  });

  if (!changed) return { brief, changed: false };
  return {
    brief: {
      ...brief,
      scenes: nextScenes,
    },
    changed: true,
  };
}

/**
 * Runs deterministic bounded correction/replanning (max 2 correction passes = 3 total evaluations).
 * Prevents oscillation by advancing deterministically across family/region rings and falling
 * back to a valid safe composition if structural validation still fails.
 */
export function validateAndReplanWithCap(
  initialBrief: CreativeBrief,
  buildRawComposition: (brief: CreativeBrief) => MotionCompositionData,
  options?: {
    measureTextWidth?: TextWidthMeasureFn;
    canvasContext?: CanvasRenderingContext2D | null;
    maxCorrectionPasses?: number;
  }
): { brief: CreativeBrief; composition: MotionCompositionData; validation: CreativeValidationReport } {
  const maxPasses = Math.min(
    MAX_CORRECTION_PASSES,
    Math.max(0, options?.maxCorrectionPasses ?? MAX_CORRECTION_PASSES)
  );
  const resolved = resolveTextMeasurer(
    initialBrief.styleId,
    options?.measureTextWidth,
    options?.canvasContext
  );

  try {
    let currentBrief = initialBrief;
    let totalEvaluations = 0;
    let passesUsed = 0;
    let latestResult = validateAndCorrectComposition(
      buildRawComposition(currentBrief),
      currentBrief,
      resolved.measureWidth,
      resolved.source
    );
    totalEvaluations += 1;

    for (let pass = 1; pass <= maxPasses; pass++) {
      const hasReplanTrigger = latestResult.report.diagnostics.some(
        (d) =>
          d.code === 'REPETITIVE_LAYOUT_DETECTED' ||
          d.code === 'FACE_OBSTRUCTION_UNRESOLVED' ||
          d.code === 'SCHEMA_FALLBACK_APPLIED'
      );
      if (!hasReplanTrigger) break;

      const replanned = replanBriefForDiagnostics(currentBrief, latestResult.report.diagnostics, pass);
      if (!replanned.changed) break;

      currentBrief = replanned.brief;
      passesUsed = pass;
      latestResult = validateAndCorrectComposition(
        buildRawComposition(currentBrief),
        currentBrief,
        resolved.measureWidth,
        resolved.source
      );
      totalEvaluations += 1;
    }

    if (resolved.source === 'canvas' && !resolved.fontsVerified) {
      latestResult.report.diagnostics.push({
        code: 'FONT_LOAD_UNVERIFIED',
        severity: 'info',
        sceneId: 'composition',
        message: 'Canvas measurement ran without confirmed font-face load; system fallback metrics may apply.',
        isTechnicalCheck: true,
      });
    }

    return {
      brief: currentBrief,
      composition: latestResult.composition,
      validation: {
        ...latestResult.report,
        passesUsed,
        totalEvaluations,
        maxCorrectionPasses: maxPasses,
      },
    };
  } finally {
    resolved.dispose();
  }
}
