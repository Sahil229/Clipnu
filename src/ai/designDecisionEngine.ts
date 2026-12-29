/**
 * Clipki AI Creative Engine — Design Decision Engine & Validator (Milestone A3)
 *
 * Converts a structured CreativeBrief into executable MotionCompositionData
 * compatible with the existing G1 Canvas renderer (motionCompositionRenderer.ts),
 * using measured text bounds, subject-aware placement, WCAG contrast checks,
 * anti-repetition, and deterministic validation/correction.
 */

import { AspectRatioOption } from '../shared/types';
import {
  MotionAnchor,
  MotionCompositionData,
  MotionCompositionStyleId,
  MotionEnterType,
  MotionExitType,
  MotionFontRole,
  MotionScene,
  MotionTextElement,
} from '../shared/motionComposition';
import {
  CreativeBrief,
  CreativeSceneBrief,
  InterpretedSceneUnit,
} from '../shared/creativeBrief';
import { getHexContrastAgainstLuminance } from '../overlay/colorIntelligence';
import {
  CreativeValidationDiagnostic,
  CreativeValidationReport,
  MeasurementSource,
  TextWidthMeasureFn,
  createCanvasTextMeasurer,
  getRegionAnchor,
  validateAndCorrectComposition,
  validateAndReplanWithCap,
} from './creativeValidator';

export type {
  CreativeValidationDiagnostic,
  CreativeValidationReport,
  MeasurementSource,
  TextWidthMeasureFn,
};
export { createCanvasTextMeasurer, validateAndCorrectComposition };

const MIN_READABLE_ELEMENT_SEC = 0.22;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function resolveScenePalette(
  unit: InterpretedSceneUnit,
  brief: CreativeBrief,
  useAccentForHero: boolean
): {
  heroColor: string;
  supportColor: string;
  pillBg?: string;
  pillText?: string;
  strokeColor?: string;
} {
  const isDark = unit.visualSnapshot.polarity === 'dark';
  const worstBgLum = isDark ? unit.visualSnapshot.p90Luminance : unit.visualSnapshot.p10Luminance;

  if (brief.styleId === 'editorial') {
    let heroColor = isDark ? '#F4F1EA' : '#18181B';
    const supportColor = isDark ? '#D6D1C4' : '#3F3F46';
    if (useAccentForHero) {
      const accent = isDark ? '#E7C873' : '#854D0E';
      if (getHexContrastAgainstLuminance(accent, worstBgLum) >= 3.2) {
        heroColor = accent;
      }
    }
    return { heroColor, supportColor };
  }

  // Kinetic
  const heroColor = useAccentForHero
    ? isDark
      ? brief.colourDirection.accentColor
      : '#09090B'
    : isDark
    ? '#FFFFFF'
    : '#09090B';
  const supportColor = isDark ? '#E2E8F0' : '#27272A';
  const pillBg = isDark ? brief.colourDirection.accentColor : '#09090B';
  const pillText = isDark ? '#09090B' : '#FFFFFF';
  const strokeColor = isDark ? '#09090B' : '#FFFFFF';

  return { heroColor, supportColor, pillBg, pillText, strokeColor };
}

function computeScaleForHero(
  unit: InterpretedSceneUnit,
  sceneBrief: CreativeSceneBrief,
  styleId: MotionCompositionStyleId,
  aspectRatio: AspectRatioOption
): number {
  const base =
    sceneBrief.scaleIntent === 'explosive'
      ? 2.35
      : sceneBrief.scaleIntent === 'commanding'
      ? 2.05
      : sceneBrief.scaleIntent === 'balanced'
      ? 1.82
      : 1.58;
  const chars = unit.heroCandidate.text.length;
  const lengthPenalty = clamp((chars - 8) * 0.055, 0, 0.52);
  const aspectFactor = aspectRatio === '16:9' ? 0.9 : aspectRatio === '1:1' ? 0.94 : 1.0;
  const styleCap = styleId === 'editorial' ? 2.45 : 2.65;
  return Number(clamp((base - lengthPenalty) * aspectFactor, 1.35, styleCap).toFixed(2));
}

function makeAnimationSpec(
  enterType: MotionEnterType,
  exitType: MotionExitType,
  styleId: MotionCompositionStyleId,
  rotationDeg: number,
  isHero: boolean
) {
  if (styleId === 'editorial') {
    return {
      enterType: enterType === 'spring_pop' ? 'fade_drift' : enterType,
      enterDurationMs: isHero ? 260 : 210,
      exitType: exitType === 'cut' ? 'fade' : exitType,
      exitDurationMs: 170,
      scaleFrom: isHero ? 0.96 : 0.98,
      scalePeak: 1.0,
      scaleTo: 1.0,
      translateXRatio: 0,
      translateYRatio: isHero ? 0.12 : 0.08,
      rotationDeg: 0,
      opacityFrom: 0,
      opacityTo: 1,
    };
  }

  return {
    enterType,
    enterDurationMs: enterType === 'spring_pop' ? 170 : 130,
    exitType,
    exitDurationMs: exitType === 'cut' ? 0 : 100,
    scaleFrom: enterType === 'spring_pop' ? 0.78 : 0.92,
    scalePeak: enterType === 'spring_pop' ? 1.12 : 1.02,
    scaleTo: 1.0,
    translateXRatio: 0,
    translateYRatio: enterType === 'slide_up' ? 0.15 : 0.06,
    rotationDeg: clamp(rotationDeg, -3.5, 3.5),
    opacityFrom: 0,
    opacityTo: 1,
  };
}

function buildSceneElementsFromBrief(
  unit: InterpretedSceneUnit,
  sceneBrief: CreativeSceneBrief,
  brief: CreativeBrief
): MotionTextElement[] {
  const { styleId, aspectRatio, isSplitLayout } = brief;
  const anchorBase = getRegionAnchor(sceneBrief.targetRegion, aspectRatio, isSplitLayout);
  const align = sceneBrief.targetAlign;
  const useAccent =
    sceneBrief.narrativeRole === 'contrast' ||
    sceneBrief.narrativeRole === 'proof_metric' ||
    sceneBrief.narrativeRole === 'main_message';
  const palette = resolveScenePalette(unit, brief, useAccent);
  const heroScale = computeScaleForHero(unit, sceneBrief, styleId, aspectRatio);
  const hasNumeric = /\d/.test(unit.heroCandidate.text);
  const heroFontRole: MotionFontRole =
    styleId === 'editorial' ? (hasNumeric ? 'sans' : 'serif_italic') : 'display';
  const heroWeight = styleId === 'editorial' ? (hasNumeric ? 700 : 600) : 900;

  const els: MotionTextElement[] = [];
  const family = sceneBrief.targetFamily;
  const dy = aspectRatio === '16:9' ? 0.075 : 0.09;

  // --- Editorial 6 Distinct Families ---

  if (family === 'editorial_solo_statement') {
    els.push({
      id: `${sceneBrief.sceneId}_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: unit.start,
      end: unit.end,
      anchor: { ...anchorBase, align },
      typography: {
        fontRole: heroFontRole,
        weight: heroWeight,
        scaleMultiplier: Number(Math.min(2.45, heroScale + 0.18).toFixed(2)),
        transform: 'lowercase',
        color: palette.heroColor,
        letterSpacingRatio: -0.015,
      },
      motion: makeAnimationSpec('slide_up', 'fade', 'editorial', 0, true),
      layer: 'front',
      sourceWordIndices:
        unit.heroCandidate.sourceWordIndices.length > 0
          ? unit.heroCandidate.sourceWordIndices
          : unit.sourceWordIndices,
    });
    return els;
  }

  if (family === 'editorial_split_callout') {
    // Top-to-bottom spatial split: tracked uppercase eyebrow in upper band, serif hero in lower band
    const eyebrowText =
      unit.supportCandidate.eyebrowLabel ||
      unit.supportCandidate.beforeHeroText ||
      unit.supportCandidate.afterHeroText;
    const eyebrowIndices =
      unit.supportCandidate.beforeWordIndices.length > 0
        ? unit.supportCandidate.beforeWordIndices
        : unit.supportCandidate.afterWordIndices;
    if (eyebrowText) {
      els.push({
        id: `${sceneBrief.sceneId}_split_top`,
        text: eyebrowText,
        role: 'support',
        start: unit.start,
        end: unit.end,
        anchor: { x: 0.5, y: aspectRatio === '16:9' ? 0.18 : 0.21, align: 'center' },
        typography: {
          fontRole: 'sans',
          weight: 600,
          scaleMultiplier: 0.62,
          transform: 'uppercase',
          color: palette.supportColor,
          letterSpacingRatio: 0.14,
        },
        motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, false),
        layer: 'front',
        sourceWordIndices: eyebrowIndices,
      });
    }
    els.push({
      id: `${sceneBrief.sceneId}_split_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + (eyebrowText ? 0.14 : 0)),
      end: unit.end,
      anchor: { x: 0.5, y: isSplitLayout ? 0.78 : aspectRatio === '16:9' ? 0.8 : 0.74, align: 'center' },
      typography: {
        fontRole: heroFontRole,
        weight: heroWeight,
        scaleMultiplier: heroScale,
        transform: 'lowercase',
        color: palette.heroColor,
        letterSpacingRatio: -0.01,
      },
      motion: makeAnimationSpec('slide_up', 'fade', 'editorial', 0, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    return els;
  }

  if (family === 'editorial_hero_subline') {
    // Dominant hero enters FIRST at top of stack, followed by a quiet lowercase subline below
    const subText = unit.supportCandidate.afterHeroText || unit.supportCandidate.beforeHeroText;
    const subIndices =
      unit.supportCandidate.afterWordIndices.length > 0
        ? unit.supportCandidate.afterWordIndices
        : unit.supportCandidate.beforeWordIndices;
    els.push({
      id: `${sceneBrief.sceneId}_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: unit.start,
      end: unit.end,
      anchor: { x: anchorBase.x, y: clamp(anchorBase.y - (subText ? dy * 0.35 : 0), 0.18, 0.82), align },
      typography: {
        fontRole: heroFontRole,
        weight: heroWeight,
        scaleMultiplier: Number(Math.min(2.4, heroScale + 0.08).toFixed(2)),
        transform: 'lowercase',
        color: palette.heroColor,
        letterSpacingRatio: -0.01,
      },
      motion: makeAnimationSpec('slide_up', 'fade', 'editorial', 0, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    if (subText) {
      els.push({
        id: `${sceneBrief.sceneId}_sub`,
        text: subText,
        role: 'support',
        start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.14),
        end: unit.end,
        anchor: { x: anchorBase.x, y: clamp(anchorBase.y + dy * 0.75, 0.22, 0.86), align },
        typography: {
          fontRole: 'sans',
          weight: 500,
          scaleMultiplier: 0.68,
          transform: 'lowercase',
          color: palette.supportColor,
          letterSpacingRatio: 0.02,
        },
        motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, false),
        layer: 'front',
        sourceWordIndices: subIndices,
      });
    }
    return els;
  }

  if (family === 'editorial_asymmetric_column') {
    // Strictly lateral Swiss column (left or right aligned, mid-band)
    const colAlign: MotionAnchor['align'] = align === 'right' ? 'right' : 'left';
    const colX = colAlign === 'left' ? 0.12 : 0.88;
    const colY = isSplitLayout ? 0.34 : aspectRatio === '16:9' ? 0.44 : 0.52;
    const leadText = unit.supportCandidate.beforeHeroText || unit.supportCandidate.afterHeroText;
    const leadIndices =
      unit.supportCandidate.beforeWordIndices.length > 0
        ? unit.supportCandidate.beforeWordIndices
        : unit.supportCandidate.afterWordIndices;

    if (leadText) {
      els.push({
        id: `${sceneBrief.sceneId}_col_sup`,
        text: leadText,
        role: 'support',
        start: unit.start,
        end: unit.end,
        anchor: { x: colX, y: clamp(colY - dy * 0.85, 0.18, 0.8), align: colAlign },
        typography: {
          fontRole: 'sans',
          weight: 500,
          scaleMultiplier: 0.64,
          transform: 'lowercase',
          color: palette.supportColor,
          letterSpacingRatio: 0.03,
        },
        motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, false),
        layer: 'front',
        sourceWordIndices: leadIndices,
      });
    }
    els.push({
      id: `${sceneBrief.sceneId}_col_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + (leadText ? 0.1 : 0)),
      end: unit.end,
      anchor: { x: colX, y: colY, align: colAlign },
      typography: {
        fontRole: heroFontRole,
        weight: heroWeight,
        scaleMultiplier: Number(Math.min(2.15, heroScale * 0.92).toFixed(2)),
        transform: 'lowercase',
        color: palette.heroColor,
        letterSpacingRatio: -0.01,
      },
      motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    return els;
  }

  if (family === 'editorial_upper_headline') {
    // Anchored in upper headroom band (y: 0.19-0.28)
    const upperY = aspectRatio === '16:9' ? 0.18 : 0.20;
    els.push({
      id: `${sceneBrief.sceneId}_up_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: unit.start,
      end: unit.end,
      anchor: { x: 0.5, y: upperY, align: 'center' },
      typography: {
        fontRole: heroFontRole,
        weight: heroWeight,
        scaleMultiplier: heroScale,
        transform: 'none',
        color: palette.heroColor,
        letterSpacingRatio: -0.01,
      },
      motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    const sup = unit.supportCandidate.beforeHeroText || unit.supportCandidate.afterHeroText;
    if (sup) {
      els.push({
        id: `${sceneBrief.sceneId}_up_sup`,
        text: sup,
        role: 'support',
        start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.1),
        end: unit.end,
        anchor: { x: 0.5, y: upperY + dy * 0.85, align: 'center' },
        typography: {
          fontRole: 'sans',
          weight: 500,
          scaleMultiplier: 0.64,
          transform: 'lowercase',
          color: palette.supportColor,
          letterSpacingRatio: 0.04,
        },
        motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, false),
        layer: 'front',
        sourceWordIndices:
          unit.supportCandidate.beforeWordIndices.length > 0
            ? unit.supportCandidate.beforeWordIndices
            : unit.supportCandidate.afterWordIndices,
      });
    }
    return els;
  }

  if (family === 'editorial_eyebrow_hero') {
    const eyebrow = unit.supportCandidate.eyebrowLabel || unit.supportCandidate.beforeHeroText;
    if (eyebrow) {
      els.push({
        id: `${sceneBrief.sceneId}_eyebrow`,
        text: eyebrow,
        role: 'support',
        start: unit.start,
        end: unit.end,
        anchor: { x: anchorBase.x, y: clamp(anchorBase.y - dy, 0.16, 0.84), align },
        typography: {
          fontRole: 'sans',
          weight: 600,
          scaleMultiplier: 0.6,
          transform: 'uppercase',
          color: palette.supportColor,
          letterSpacingRatio: 0.12,
        },
        motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, false),
        layer: 'front',
        sourceWordIndices: unit.supportCandidate.beforeWordIndices,
      });
    }
    els.push({
      id: `${sceneBrief.sceneId}_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + (eyebrow ? 0.08 : 0)),
      end: unit.end,
      anchor: { x: anchorBase.x, y: clamp(anchorBase.y, 0.18, 0.86), align },
      typography: {
        fontRole: heroFontRole,
        weight: heroWeight,
        scaleMultiplier: heroScale,
        transform: 'lowercase',
        color: palette.heroColor,
        letterSpacingRatio: -0.01,
      },
      motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    if (unit.supportCandidate.afterHeroText) {
      els.push({
        id: `${sceneBrief.sceneId}_after`,
        text: unit.supportCandidate.afterHeroText,
        role: 'support',
        start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.18),
        end: unit.end,
        anchor: { x: anchorBase.x, y: clamp(anchorBase.y + dy, 0.2, 0.86), align },
        typography: {
          fontRole: 'sans',
          weight: 500,
          scaleMultiplier: 0.64,
          transform: 'lowercase',
          color: palette.supportColor,
          letterSpacingRatio: 0.02,
        },
        motion: makeAnimationSpec('fade_drift', 'fade', 'editorial', 0, false),
        layer: 'front',
        sourceWordIndices: unit.supportCandidate.afterWordIndices,
      });
    }
    return els;
  }

  // --- Kinetic 6 Distinct Families ---

  if (family === 'kinetic_solo_punch') {
    const rot = sceneBrief.motionIntent.allowMicroRotation
      ? sceneBrief.index % 2 === 0
        ? -2.5
        : 2.5
      : 0;
    els.push({
      id: `${sceneBrief.sceneId}_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: unit.start,
      end: unit.end,
      anchor: { ...anchorBase, align },
      typography: {
        fontRole: 'display',
        weight: 900,
        scaleMultiplier: Number(Math.min(2.65, heroScale + 0.15).toFixed(2)),
        transform: 'uppercase',
        color: palette.heroColor,
        strokeColor: palette.strokeColor,
      },
      motion: makeAnimationSpec('spring_pop', 'cut', 'kinetic', rot, true),
      layer: 'front',
      sourceWordIndices:
        unit.heroCandidate.sourceWordIndices.length > 0
          ? unit.heroCandidate.sourceWordIndices
          : unit.sourceWordIndices,
    });
    return els;
  }

  if (family === 'kinetic_word_escalation') {
    // Sequential 'word'-role elements stepping up in scale & staggered over unit duration
    const tokens = unit.rawText.trim().split(/\s+/).filter(Boolean).slice(0, 4);
    const count = Math.max(1, tokens.length);
    const unitDur = Math.max(MIN_READABLE_ELEMENT_SEC, unit.end - unit.start);
    const stepDur = unitDur / count;
    const startY = clamp(anchorBase.y - ((count - 1) * 0.06) / 2, 0.22, 0.72);
    tokens.forEach((tok, wIdx) => {
      const wStart = Number((unit.start + wIdx * stepDur * 0.65).toFixed(3));
      const isFinal = wIdx === count - 1;
      const scale = Number((1.22 + wIdx * 0.24).toFixed(2));
      els.push({
        id: `${sceneBrief.sceneId}_w${wIdx}`,
        text: tok,
        role: 'word',
        start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, wStart),
        end: unit.end,
        anchor: {
          x: clamp(0.28 + wIdx * 0.14, 0.2, 0.8),
          y: clamp(startY + wIdx * 0.065, 0.18, 0.86),
          align: 'center',
        },
        typography: {
          fontRole: 'display',
          weight: isFinal ? 900 : 800,
          scaleMultiplier: scale,
          transform: 'uppercase',
          color: isFinal ? brief.colourDirection.accentColor : palette.supportColor,
          strokeColor: palette.strokeColor,
        },
        motion: makeAnimationSpec('word_reveal', sceneBrief.motionIntent.exitType, 'kinetic', 0, isFinal),
        layer: 'front',
        sourceWordIndices:
          unit.sourceWordIndices[wIdx] !== undefined ? [unit.sourceWordIndices[wIdx]] : unit.sourceWordIndices,
      });
    });
    return els;
  }

  if (family === 'kinetic_hero_with_pill') {
    const pillText =
      unit.supportCandidate.eyebrowLabel ||
      unit.supportCandidate.beforeHeroText ||
      unit.supportCandidate.afterHeroText ||
      unit.heroCandidate.text;
    const pillIndices =
      unit.supportCandidate.beforeWordIndices.length > 0
        ? unit.supportCandidate.beforeWordIndices
        : unit.sourceWordIndices;
    els.push({
      id: `${sceneBrief.sceneId}_pill`,
      text: pillText,
      role: 'accent_pill',
      start: unit.start,
      end: unit.end,
      anchor: { x: anchorBase.x, y: clamp(anchorBase.y - dy, 0.16, 0.82), align },
      typography: {
        fontRole: 'sans',
        weight: 800,
        scaleMultiplier: 0.78,
        transform: 'uppercase',
        color: palette.pillText || '#09090B',
        pillColor: palette.pillBg || '#FACC15',
        letterSpacingRatio: 0.04,
      },
      motion: makeAnimationSpec('spring_pop', sceneBrief.motionIntent.exitType, 'kinetic', -2.0, false),
      layer: 'front',
      sourceWordIndices: pillIndices,
    });
    els.push({
      id: `${sceneBrief.sceneId}_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.09),
      end: unit.end,
      anchor: { x: anchorBase.x, y: clamp(anchorBase.y + dy * 0.2, 0.2, 0.86), align },
      typography: {
        fontRole: 'display',
        weight: 900,
        scaleMultiplier: heroScale,
        transform: 'uppercase',
        color: palette.heroColor,
        strokeColor: palette.strokeColor,
      },
      motion: makeAnimationSpec('spring_pop', sceneBrief.motionIntent.exitType, 'kinetic', 2.0, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    return els;
  }

  if (family === 'kinetic_upper_hook') {
    const upperY = aspectRatio === '16:9' ? 0.19 : 0.21;
    els.push({
      id: `${sceneBrief.sceneId}_hook_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: unit.start,
      end: unit.end,
      anchor: { x: 0.5, y: upperY, align: 'center' },
      typography: {
        fontRole: 'display',
        weight: 900,
        scaleMultiplier: heroScale,
        transform: 'uppercase',
        color: palette.heroColor,
        strokeColor: palette.strokeColor,
      },
      motion: makeAnimationSpec('spring_pop', 'cut', 'kinetic', -1.5, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    const sub = unit.supportCandidate.beforeHeroText || unit.supportCandidate.afterHeroText;
    if (sub) {
      els.push({
        id: `${sceneBrief.sceneId}_hook_sub`,
        text: sub,
        role: 'support',
        start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.1),
        end: unit.end,
        anchor: { x: 0.5, y: upperY + dy * 0.95, align: 'center' },
        typography: {
          fontRole: 'sans',
          weight: 700,
          scaleMultiplier: 0.76,
          transform: 'none',
          color: palette.supportColor,
          strokeColor: palette.strokeColor,
        },
        motion: makeAnimationSpec('slide_up', 'slide_down', 'kinetic', 0, false),
        layer: 'front',
        sourceWordIndices:
          unit.supportCandidate.beforeWordIndices.length > 0
            ? unit.supportCandidate.beforeWordIndices
            : unit.supportCandidate.afterWordIndices,
      });
    }
    return els;
  }

  if (family === 'kinetic_contrast_flip') {
    // Lateral opposing flip: accent_pill on left (0.16), oversized display hero on right (0.84)
    const pillText =
      unit.supportCandidate.eyebrowLabel ||
      unit.supportCandidate.beforeHeroText ||
      'VS';
    els.push({
      id: `${sceneBrief.sceneId}_flip_pill`,
      text: pillText,
      role: 'accent_pill',
      start: unit.start,
      end: unit.end,
      anchor: { x: 0.16, y: clamp(anchorBase.y - dy * 0.7, 0.2, 0.76), align: 'left' },
      typography: {
        fontRole: 'sans',
        weight: 800,
        scaleMultiplier: 0.76,
        transform: 'uppercase',
        color: palette.pillText || '#09090B',
        pillColor: palette.pillBg || '#FACC15',
        letterSpacingRatio: 0.05,
      },
      motion: makeAnimationSpec('spring_pop', 'cut', 'kinetic', -2.5, false),
      layer: 'front',
      sourceWordIndices:
        unit.supportCandidate.beforeWordIndices.length > 0
          ? unit.supportCandidate.beforeWordIndices
          : unit.sourceWordIndices,
    });
    els.push({
      id: `${sceneBrief.sceneId}_flip_hero`,
      text: unit.heroCandidate.text || unit.rawText,
      role: 'hero',
      start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.1),
      end: unit.end,
      anchor: { x: 0.84, y: clamp(anchorBase.y + dy * 0.3, 0.24, 0.84), align: 'right' },
      typography: {
        fontRole: 'display',
        weight: 900,
        scaleMultiplier: heroScale,
        transform: 'uppercase',
        color: palette.heroColor,
        strokeColor: palette.strokeColor,
      },
      motion: makeAnimationSpec('spring_pop', 'cut', 'kinetic', 2.5, true),
      layer: 'front',
      sourceWordIndices: unit.heroCandidate.sourceWordIndices,
    });
    return els;
  }

  // kinetic_diagonal_cascade (left -> center -> right stepped cascade)
  const before = unit.supportCandidate.beforeHeroText;
  const after = unit.supportCandidate.afterHeroText;
  if (before) {
    els.push({
      id: `${sceneBrief.sceneId}_cas_1`,
      text: before,
      role: 'support',
      start: unit.start,
      end: unit.end,
      anchor: { x: 0.18, y: clamp(anchorBase.y - dy, 0.18, 0.82), align: 'left' },
      typography: {
        fontRole: 'sans',
        weight: 700,
        scaleMultiplier: 0.76,
        transform: 'none',
        color: palette.supportColor,
        strokeColor: palette.strokeColor,
      },
      motion: makeAnimationSpec('word_reveal', 'slide_down', 'kinetic', 0, false),
      layer: 'front',
      sourceWordIndices: unit.supportCandidate.beforeWordIndices,
    });
  }
  els.push({
    id: `${sceneBrief.sceneId}_cas_2`,
    text: unit.heroCandidate.text || unit.rawText,
    role: 'hero',
    start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + (before ? 0.12 : 0)),
    end: unit.end,
    anchor: { x: 0.5, y: clamp(anchorBase.y, 0.2, 0.84), align: 'center' },
    typography: {
      fontRole: 'display',
      weight: 900,
      scaleMultiplier: heroScale,
      transform: 'uppercase',
      color: palette.heroColor,
      strokeColor: palette.strokeColor,
    },
    motion: makeAnimationSpec('spring_pop', 'cut', 'kinetic', -2.0, true),
    layer: 'front',
    sourceWordIndices: unit.heroCandidate.sourceWordIndices,
  });
  if (after) {
    els.push({
      id: `${sceneBrief.sceneId}_cas_3`,
      text: after,
      role: 'support',
      start: Math.min(unit.end - MIN_READABLE_ELEMENT_SEC, unit.start + 0.22),
      end: unit.end,
      anchor: { x: 0.82, y: clamp(anchorBase.y + dy, 0.22, 0.86), align: 'right' },
      typography: {
        fontRole: 'sans',
        weight: 700,
        scaleMultiplier: 0.74,
        transform: 'none',
        color: palette.supportColor,
        strokeColor: palette.strokeColor,
      },
      motion: makeAnimationSpec('fade_drift', 'slide_down', 'kinetic', 0, false),
      layer: 'front',
      sourceWordIndices: unit.supportCandidate.afterWordIndices,
    });
  }
  return els;
}

export function buildRawCompositionFromBrief(
  brief: CreativeBrief,
  generatedAt: number = brief.generatedAt
): MotionCompositionData {
  const unitById = new Map(brief.interpretedUnits.map((u) => [u.unitId, u]));
  const scenes: MotionScene[] = [];
  for (const sceneBrief of brief.scenes) {
    const unit = unitById.get(sceneBrief.unitId);
    if (!unit) continue;
    const elements = buildSceneElementsFromBrief(unit, sceneBrief, brief);
    scenes.push({
      id: sceneBrief.sceneId,
      templateId: sceneBrief.targetFamily,
      start: sceneBrief.start,
      end: sceneBrief.end,
      elements,
    });
  }

  return {
    schemaVersion: 1,
    styleId: brief.styleId,
    generatedAt,
    scenes,
  };
}

export function executeDesignDecisions(
  brief: CreativeBrief,
  options?: {
    measureTextWidth?: TextWidthMeasureFn;
    canvasContext?: CanvasRenderingContext2D | null;
    generatedAt?: number;
    maxCorrectionPasses?: number;
  }
): { composition: MotionCompositionData; validation: CreativeValidationReport } {
  const generatedAt = typeof options?.generatedAt === 'number' ? options.generatedAt : brief.generatedAt;
  const result = validateAndReplanWithCap(
    brief,
    (b) => buildRawCompositionFromBrief(b, generatedAt),
    {
      measureTextWidth: options?.measureTextWidth,
      canvasContext: options?.canvasContext,
      maxCorrectionPasses: options?.maxCorrectionPasses,
    }
  );
  return { composition: result.composition, validation: result.validation };
}
