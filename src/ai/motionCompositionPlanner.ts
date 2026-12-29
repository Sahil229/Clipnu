/**
 * Clipki Automatic Motion Text Engine — Composition Planner (G1-B)
 *
 * Converts deterministic G1-A SpeechAnalysisResult into expressive,
 * non-repetitive, multi-element MotionCompositionData for Editorial and Kinetic.
 * Pure, local-first, and independent of Canvas rendering.
 */

import {
  AiCaptionsData,
  AspectRatioOption,
} from '../shared/types';
import {
  MotionAnchor,
  MotionCompositionData,
  MotionCompositionStyleId,
  MotionScene,
  MotionTextElement,
  validateMotionComposition,
} from '../shared/motionComposition';
import {
  AnalyzedWord,
  SpeechAnalysisResult,
  SpeechCompositionUnit,
  analyzeSpeechForMotion,
} from './speechIntelligence';
import {
  CandidateRegionId,
  CandidateRegionScore,
  SubjectAnalysisData,
  scoreCandidateRegions,
} from './subjectAwareness';

export interface PlanMotionCompositionOptions {
  aspectRatio?: AspectRatioOption;
  isSplitLayout?: boolean;
  generatedAt?: number;
  subjectAnalysis?: SubjectAnalysisData;
}

interface TemplateCandidate {
  id: string;
  score: (unit: SpeechCompositionUnit, opts: NormalizedPlanOptions) => number;
  build: (
    unit: SpeechCompositionUnit,
    sceneIndex: number,
    opts: NormalizedPlanOptions
  ) => MotionTextElement[];
}

interface NormalizedPlanOptions {
  aspectRatio: AspectRatioOption;
  isSplitLayout: boolean;
  maxBottomY: number;
  minTopY: number;
  verticalSpanScale: number;
  regionScores: CandidateRegionScore[];
  preferredRegion: CandidateRegionScore;
}

const MIN_READABLE_ELEMENT_SEC = 0.22;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeOptions(options?: PlanMotionCompositionOptions): NormalizedPlanOptions {
  const aspectRatio = options?.aspectRatio || '9:16';
  const isSplitLayout = Boolean(options?.isSplitLayout);
  const maxBottomY = aspectRatio === '16:9' ? 0.86 : aspectRatio === '1:1' ? 0.84 : 0.82;
  const minTopY = aspectRatio === '16:9' ? 0.16 : 0.18;
  const verticalSpanScale = aspectRatio === '16:9' ? 0.85 : 1.0;
  const regionScores = scoreCandidateRegions(options?.subjectAnalysis, aspectRatio, isSplitLayout);

  return {
    aspectRatio,
    isSplitLayout,
    maxBottomY,
    minTopY,
    verticalSpanScale,
    regionScores,
    preferredRegion: regionScores[0],
  };
}

function getRegionAdjustment(regionId: CandidateRegionId, opts: NormalizedPlanOptions): number {
  const match = opts.regionScores.find((r) => r.regionId === regionId);
  if (!match) return 0;
  // Penalize regions that overlap detected faces; reward clear regions
  return match.faceOverlapRatio > 0 ? -match.faceOverlapRatio * 120 : (match.score - 60) * 0.25;
}

/**
 * Adaptive starting scale for hero words based on emphasis, word length,
 * element density, and aspect ratio. Actual Canvas measurement in the
 * renderer refines this starting point against available space.
 */
function computeAdaptiveHeroScale(
  word: AnalyzedWord,
  styleId: MotionCompositionStyleId,
  baseScale: number,
  elementCount: number,
  opts: NormalizedPlanOptions
): number {
  const emphasisBoost = (word.emphasisScore - 0.5) * (styleId === 'editorial' ? 0.42 : 0.48);
  const lengthPenalty = clamp((word.cleanWord.length - 6) * 0.065, 0, 0.55);
  const densityPenalty = Math.max(0, elementCount - 2) * 0.09;
  const aspectFactor = opts.aspectRatio === '16:9' ? 0.90 : opts.aspectRatio === '1:1' ? 0.95 : 1.0;
  return Number(
    clamp((baseScale + emphasisBoost - lengthPenalty - densityPenalty) * aspectFactor, 1.35, 2.65).toFixed(2)
  );
}

/**
 * Enforces readability-aware timing for every planned element:
 * `MIN_READABLE_ELEMENT_SEC` (220ms) is only the technical floor; multi-word phrases
 * receive additional hold budget scaled to word count, and entrance/exit durations
 * are compressed if needed so effective legible hold time is never sacrificed.
 */
function applyReadabilityBudgetToElements(
  elements: MotionTextElement[],
  sceneStart: number,
  sceneEnd: number
): MotionTextElement[] {
  const sceneDur = Math.max(0.01, sceneEnd - sceneStart);
  return elements.map((el) => {
    const wordCount = el.text.trim().split(/\s+/).filter(Boolean).length;
    const desiredMinDur =
      wordCount <= 1
        ? MIN_READABLE_ELEMENT_SEC
        : Math.min(sceneDur, 0.22 + (wordCount - 1) * 0.12);

    let start = clamp(el.start, sceneStart, sceneEnd);
    let end = clamp(el.end, start, sceneEnd);
    if (end - start < desiredMinDur && sceneDur >= desiredMinDur) {
      start = Math.max(sceneStart, Math.min(start, sceneEnd - desiredMinDur));
      end = Math.min(sceneEnd, Math.max(end, start + desiredMinDur));
    }

    const durMs = Math.max(40, (end - start) * 1000);
    // Ensure combined enter + exit overhead leaves at least 55% of duration at full legibility
    const maxAnimBudgetMs = durMs * 0.45;
    const totalAnimMs = el.motion.enterDurationMs + el.motion.exitDurationMs;
    let enterDurationMs = el.motion.enterDurationMs;
    let exitDurationMs = el.motion.exitDurationMs;

    if (totalAnimMs > maxAnimBudgetMs && totalAnimMs > 0) {
      const ratio = maxAnimBudgetMs / totalAnimMs;
      enterDurationMs = Math.max(30, Math.round(enterDurationMs * ratio));
      exitDurationMs = el.motion.exitType === 'cut' ? 0 : Math.max(25, Math.round(exitDurationMs * ratio));
    }

    return {
      ...el,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      motion: {
        ...el.motion,
        enterDurationMs,
        exitDurationMs,
      },
    };
  });
}

function joinWords(words: AnalyzedWord[]): string {
  return words.map((w) => w.word).join(' ');
}

function pickPrimaryHero(unit: SpeechCompositionUnit): AnalyzedWord {
  if (unit.heroWords.length > 0) {
    return unit.heroWords[0];
  }
  const nonStop = unit.words.filter((w) => !w.isStopword);
  if (nonStop.length > 0) {
    return [...nonStop].sort((a, b) => b.emphasisScore - a.emphasisScore || a.index - b.index)[0];
  }
  return unit.words[unit.words.length - 1];
}

function safeAnchor(x: number, y: number, align: MotionAnchor['align'], opts: NormalizedPlanOptions): MotionAnchor {
  return {
    x: Number(clamp(x, 0.12, 0.88).toFixed(3)),
    y: Number(clamp(y, opts.minTopY, opts.maxBottomY).toFixed(3)),
    align,
  };
}

function safeElementTimes(start: number, end: number, sceneStart: number, sceneEnd: number): { start: number; end: number } {
  const s = clamp(start, sceneStart, sceneEnd);
  let e = clamp(end, s, sceneEnd);
  if (e - s < MIN_READABLE_ELEMENT_SEC && sceneEnd - sceneStart >= MIN_READABLE_ELEMENT_SEC) {
    const adjustedStart = Math.min(s, sceneEnd - MIN_READABLE_ELEMENT_SEC);
    return {
      start: Number(Math.max(sceneStart, adjustedStart).toFixed(3)),
      end: Number(sceneEnd.toFixed(3)),
    };
  }
  return { start: Number(s.toFixed(3)), end: Number(e.toFixed(3)) };
}

function splitSupportAroundHero(unit: SpeechCompositionUnit, hero: AnalyzedWord): {
  before: AnalyzedWord[];
  after: AnalyzedWord[];
} {
  const heroPos = unit.words.findIndex((w) => w.index === hero.index);
  if (heroPos < 0) return { before: unit.words, after: [] };
  return {
    before: unit.words.slice(0, heroPos),
    after: unit.words.slice(heroPos + 1),
  };
}

// ---------------------------------------------------------------------------
// Editorial Template Library (5 Distinct Cinematic Templates)
// ---------------------------------------------------------------------------

const EDITORIAL_TEMPLATES: TemplateCandidate[] = [
  {
    id: 'editorial_eyebrow_hero',
    score: (unit, opts) => {
      if (unit.words.length < 3) return -10;
      const hero = pickPrimaryHero(unit);
      const { before } = splitSupportAroundHero(unit, hero);
      const base = before.length >= 1 ? 70 + unit.energyScore * 20 : 20;
      return base + getRegionAdjustment('lower', opts);
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const { before, after } = splitSupportAroundHero(unit, hero);
      const eyebrowWords = before.length > 0 ? before : after;
      const baseY = opts.isSplitLayout ? 0.50 : 0.72;
      const dy = 0.085 * opts.verticalSpanScale;
      const els: MotionTextElement[] = [];

      if (eyebrowWords.length > 0) {
        const t = safeElementTimes(eyebrowWords[0].start, unit.end, unit.start, unit.end);
        els.push({
          id: `ed_${sceneIdx}_eyebrow`,
          text: joinWords(eyebrowWords),
          role: 'support',
          start: t.start,
          end: t.end,
          anchor: safeAnchor(0.5, baseY - dy, 'center', opts),
          typography: {
            fontRole: 'sans',
            weight: 500,
            scaleMultiplier: 0.72,
            transform: 'lowercase',
            color: '#FAF7F2',
            letterSpacingRatio: 0.03,
          },
          motion: {
            enterType: 'fade_drift',
            enterDurationMs: 150,
            exitType: 'fade',
            exitDurationMs: 110,
            scaleFrom: 0.99,
            scalePeak: 1.0,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.1,
            rotationDeg: 0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: eyebrowWords.map((w) => w.index),
        });
      }

      const heroWords = after.length > 0 && before.length > 0 ? [hero, ...after] : [hero];
      const ht = safeElementTimes(hero.start, unit.end, unit.start, unit.end);
      els.push({
        id: `ed_${sceneIdx}_hero`,
        text: joinWords(heroWords),
        role: 'hero',
        start: ht.start,
        end: ht.end,
        anchor: safeAnchor(0.5, baseY, 'center', opts),
        typography: {
          fontRole: hero.isNumericOrMetric ? 'sans' : 'serif_italic',
          weight: hero.isNumericOrMetric ? 700 : 600,
          scaleMultiplier: computeAdaptiveHeroScale(hero, 'editorial', 1.78, 2, opts),
          transform: 'lowercase',
          color: '#FFD600',
        },
        motion: {
          enterType: 'fade_drift',
          enterDurationMs: 160,
          exitType: 'fade',
          exitDurationMs: 120,
          scaleFrom: 0.97,
          scalePeak: 1.0,
          scaleTo: 1.0,
          translateXRatio: 0,
          translateYRatio: 0.12,
          rotationDeg: 0,
          opacityFrom: 0,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: heroWords.map((w) => w.index),
      });

      return els;
    },
  },

  {
    id: 'editorial_hero_subline',
    score: (unit) => {
      if (unit.words.length < 2) return -10;
      const hero = pickPrimaryHero(unit);
      const { before, after } = splitSupportAroundHero(unit, hero);
      return before.length === 0 && after.length >= 1 ? 82 : 55;
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const { before, after } = splitSupportAroundHero(unit, hero);
      const supportWords = after.length > 0 ? after : before;
      const heroY = opts.isSplitLayout ? 0.48 : 0.70;
      const dy = 0.09 * opts.verticalSpanScale;
      const els: MotionTextElement[] = [];

      const ht = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
      els.push({
        id: `ed_${sceneIdx}_hero`,
        text: hero.word,
        role: 'hero',
        start: ht.start,
        end: ht.end,
        anchor: safeAnchor(0.5, heroY, 'center', opts),
        typography: {
          fontRole: 'serif_italic',
          weight: 600,
          scaleMultiplier: 1.85,
          transform: 'lowercase',
          color: '#FAF7F2',
        },
        motion: {
          enterType: 'fade_drift',
          enterDurationMs: 160,
          exitType: 'fade',
          exitDurationMs: 110,
          scaleFrom: 0.98,
          scalePeak: 1.0,
          scaleTo: 1.0,
          translateXRatio: 0,
          translateYRatio: 0.12,
          rotationDeg: 0,
          opacityFrom: 0,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: [hero.index],
      });

      if (supportWords.length > 0) {
        const st = safeElementTimes(supportWords[0].start, unit.end, unit.start, unit.end);
        els.push({
          id: `ed_${sceneIdx}_sub`,
          text: joinWords(supportWords),
          role: 'support',
          start: st.start,
          end: st.end,
          anchor: safeAnchor(0.5, heroY + dy, 'center', opts),
          typography: {
            fontRole: 'sans',
            weight: 500,
            scaleMultiplier: 0.74,
            transform: 'lowercase',
            color: 'rgba(250, 247, 242, 0.85)',
            letterSpacingRatio: 0.02,
          },
          motion: {
            enterType: 'fade_drift',
            enterDurationMs: 150,
            exitType: 'fade',
            exitDurationMs: 110,
            scaleFrom: 0.99,
            scalePeak: 1.0,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.08,
            rotationDeg: 0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: supportWords.map((w) => w.index),
        });
      }

      return els;
    },
  },

  {
    id: 'editorial_left_asymmetric',
    score: (unit, opts) => {
      if (unit.words.length < 3 || opts.isSplitLayout) return -10;
      const leftAdj = getRegionAdjustment('left_col', opts);
      const rightAdj = getRegionAdjustment('right_col', opts);
      return 64 + (unit.words.length >= 5 ? 16 : 0) + Math.max(leftAdj, rightAdj);
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const { before, after } = splitSupportAroundHero(unit, hero);
      const supportWords = before.length >= after.length ? before : after;
      const dy = 0.085 * opts.verticalSpanScale;
      const leftScore = opts.regionScores.find((r) => r.regionId === 'left_col')?.score ?? 60;
      const rightScore = opts.regionScores.find((r) => r.regionId === 'right_col')?.score ?? 55;
      const useRightSide = rightScore > leftScore + 4;
      const anchorX = useRightSide ? 0.86 : 0.14;
      const align: MotionAnchor['align'] = useRightSide ? 'right' : 'left';
      const baseY = opts.aspectRatio === '16:9' ? 0.44 : 0.68;
      const els: MotionTextElement[] = [];

      if (supportWords.length > 0) {
        const st = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
        els.push({
          id: `ed_${sceneIdx}_left_sup`,
          text: joinWords(supportWords),
          role: 'support',
          start: st.start,
          end: st.end,
          anchor: safeAnchor(anchorX, baseY, align, opts),
          typography: {
            fontRole: 'sans',
            weight: 500,
            scaleMultiplier: 0.72,
            transform: 'lowercase',
            color: 'rgba(250, 247, 242, 0.82)',
          },
          motion: {
            enterType: 'fade_drift',
            enterDurationMs: 150,
            exitType: 'fade',
            exitDurationMs: 110,
            scaleFrom: 0.99,
            scalePeak: 1.0,
            scaleTo: 1.0,
            translateXRatio: -0.04,
            translateYRatio: 0.06,
            rotationDeg: 0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: supportWords.map((w) => w.index),
        });
      }

      const ht = safeElementTimes(hero.start, unit.end, unit.start, unit.end);
      els.push({
        id: `ed_${sceneIdx}_left_hero`,
        text: hero.word,
        role: 'hero',
        start: ht.start,
        end: ht.end,
          anchor: safeAnchor(anchorX, baseY + dy, align, opts),
          typography: {
            fontRole: hero.isNumericOrMetric ? 'sans' : 'serif_italic',
            weight: hero.isNumericOrMetric ? 700 : 600,
            scaleMultiplier: computeAdaptiveHeroScale(hero, 'editorial', 1.68, 2, opts),
            transform: 'lowercase',
            color: '#FFD600',
          },
        motion: {
          enterType: 'fade_drift',
          enterDurationMs: 165,
          exitType: 'fade',
          exitDurationMs: 120,
          scaleFrom: 0.97,
          scalePeak: 1.0,
          scaleTo: 1.0,
          translateXRatio: 0,
          translateYRatio: 0.1,
          rotationDeg: 0,
          opacityFrom: 0,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: [hero.index],
      });

      return els;
    },
  },

  {
    id: 'editorial_upper_negative_space',
    score: (unit, opts) => {
      if (opts.isSplitLayout || unit.words.length > 5) return -15;
      const base = unit.transitionReason === 'long_pause' || unit.transitionReason === 'initial' ? 76 : 48;
      return base + getRegionAdjustment('upper', opts);
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const supportWords = unit.words.filter((w) => w.index !== hero.index);
      const topY = opts.minTopY + 0.04;
      const dy = 0.075 * opts.verticalSpanScale;
      const els: MotionTextElement[] = [];

      if (supportWords.length > 0) {
        const st = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
        els.push({
          id: `ed_${sceneIdx}_top_sup`,
          text: joinWords(supportWords),
          role: 'support',
          start: st.start,
          end: st.end,
          anchor: safeAnchor(0.5, topY, 'center', opts),
          typography: {
            fontRole: 'sans',
            weight: 500,
            scaleMultiplier: 0.70,
            transform: 'lowercase',
            color: 'rgba(250, 247, 242, 0.85)',
          },
          motion: {
            enterType: 'fade_drift',
            enterDurationMs: 150,
            exitType: 'fade',
            exitDurationMs: 110,
            scaleFrom: 0.99,
            scalePeak: 1.0,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.08,
            rotationDeg: 0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: supportWords.map((w) => w.index),
        });
      }

      const ht = safeElementTimes(hero.start, unit.end, unit.start, unit.end);
      els.push({
        id: `ed_${sceneIdx}_top_hero`,
        text: hero.word,
        role: 'hero',
        start: ht.start,
        end: ht.end,
        anchor: safeAnchor(0.5, supportWords.length > 0 ? topY + dy : topY + 0.03, 'center', opts),
        typography: {
          fontRole: 'serif_italic',
          weight: 600,
          scaleMultiplier: 1.72,
          transform: 'lowercase',
          color: '#FAF7F2',
        },
        motion: {
          enterType: 'fade_drift',
          enterDurationMs: 160,
          exitType: 'fade',
          exitDurationMs: 120,
          scaleFrom: 0.97,
          scalePeak: 1.0,
          scaleTo: 1.0,
          translateXRatio: 0,
          translateYRatio: 0.1,
          rotationDeg: 0,
          opacityFrom: 0,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: [hero.index],
      });

      return els;
    },
  },

  {
    id: 'editorial_solo_hero',
    score: (unit) => {
      if (unit.words.length <= 2) return 88;
      return unit.energyScore >= 0.65 ? 60 : 25;
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const t = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
      const y = unit.transitionReason === 'long_pause' ? 0.50 : opts.isSplitLayout ? 0.50 : 0.74;
      return [
        {
          id: `ed_${sceneIdx}_solo`,
          text: unit.words.length <= 2 ? joinWords(unit.words) : hero.word,
          role: 'hero',
          start: t.start,
          end: t.end,
          anchor: safeAnchor(0.5, y, 'center', opts),
          typography: {
            fontRole: 'serif_italic',
            weight: 600,
            scaleMultiplier: 2.0,
            transform: 'lowercase',
            color: sceneIdx % 2 === 0 ? '#FAF7F2' : '#FFD600',
          },
          motion: {
            enterType: 'fade_drift',
            enterDurationMs: 170,
            exitType: 'fade',
            exitDurationMs: 120,
            scaleFrom: 0.96,
            scalePeak: 1.0,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.12,
            rotationDeg: 0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: (unit.words.length <= 2 ? unit.words : [hero]).map((w) => w.index),
        },
      ];
    },
  },
];

// ---------------------------------------------------------------------------
// Kinetic Template Library (5 Distinct High-Energy Templates)
// ---------------------------------------------------------------------------

const KINETIC_TEMPLATES: TemplateCandidate[] = [
  {
    id: 'kinetic_solo_punch',
    score: (unit, opts) => {
      const base =
        unit.words.length === 1
          ? 105
          : unit.words.length === 2
          ? 90
          : unit.energyScore >= 0.65
          ? 74
          : 25;
      return base + getRegionAdjustment('lower', opts);
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const words = unit.words.length <= 2 ? unit.words : [hero];
      const t = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
      const rot = sceneIdx % 2 === 0 ? -2.2 : 2.2;
      const bestAnchor = opts.isSplitLayout
        ? safeAnchor(0.5, 0.5, 'center', opts)
        : safeAnchor(opts.preferredRegion.anchor.x, opts.preferredRegion.anchor.y, opts.preferredRegion.anchor.align, opts);
      return [
        {
          id: `kin_${sceneIdx}_punch`,
          text: joinWords(words),
          role: 'hero',
          start: t.start,
          end: t.end,
          anchor: bestAnchor,
          typography: {
            fontRole: 'display',
            weight: 900,
            scaleMultiplier: computeAdaptiveHeroScale(hero, 'kinetic', 2.2, 1, opts),
            transform: 'uppercase',
            color: sceneIdx % 3 === 1 ? '#FF2E2E' : '#FFD600',
            strokeColor: '#000000',
          },
          motion: {
            enterType: 'spring_pop',
            enterDurationMs: 120,
            exitType: 'cut',
            exitDurationMs: 0,
            scaleFrom: 0.68,
            scalePeak: 1.14,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.16,
            rotationDeg: rot,
            opacityFrom: 1,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: words.map((w) => w.index),
        },
      ];
    },
  },

  {
    id: 'kinetic_word_escalation',
    score: (unit) => {
      if (unit.words.length >= 2 && unit.words.length <= 4) return 80 + unit.energyScore * 15;
      return unit.words.length >= 5 ? 60 : -10;
    },
    build: (unit, sceneIdx, opts) => {
      // Group into up to 3 escalating vertical beats so text stays readable and non-overlapping
      const src = unit.words;
      const chunks: AnalyzedWord[][] =
        src.length <= 3
          ? src.map((w) => [w])
          : [
              src.slice(0, Math.ceil(src.length / 3)),
              src.slice(Math.ceil(src.length / 3), Math.ceil((src.length * 2) / 3)),
              src.slice(Math.ceil((src.length * 2) / 3)),
            ].filter((c) => c.length > 0);

      const baseY = opts.isSplitLayout ? 0.44 : 0.60;
      const stepY = 0.095 * opts.verticalSpanScale;
      const scales = [1.1, 1.35, 1.75];
      const colors = ['#FFFFFF', '#FFFFFF', '#FFD600'];

      return chunks.map((chunk, cIdx) => {
        const t = safeElementTimes(chunk[0].start, unit.end, unit.start, unit.end);
        const isLast = cIdx === chunks.length - 1;
        return {
          id: `kin_${sceneIdx}_esc_${cIdx}`,
          text: joinWords(chunk),
          role: isLast ? 'hero' : 'word',
          start: t.start,
          end: t.end,
          anchor: safeAnchor(0.5, baseY + cIdx * stepY, 'center', opts),
          typography: {
            fontRole: 'display',
            weight: 900,
            scaleMultiplier: scales[Math.min(cIdx, scales.length - 1)],
            transform: 'uppercase',
            color: colors[Math.min(cIdx, colors.length - 1)],
            strokeColor: '#000000',
          },
          motion: {
            enterType: 'spring_pop',
            enterDurationMs: 110,
            exitType: 'cut',
            exitDurationMs: 0,
            scaleFrom: 0.72,
            scalePeak: 1.12,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.14,
            rotationDeg: isLast ? (sceneIdx % 2 === 0 ? 1.8 : -1.8) : 0,
            opacityFrom: 1,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: chunk.map((w) => w.index),
        };
      });
    },
  },

  {
    id: 'kinetic_hero_with_pill',
    score: (unit) => {
      if (unit.words.length < 2) return -10;
      return unit.words.length <= 6 ? 76 + unit.energyScore * 12 : 66;
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const { before, after } = splitSupportAroundHero(unit, hero);
      const pillWords = (after.length > 0 && after.length <= 3 ? after : before).slice(0, 3);
      const heroY = opts.isSplitLayout ? 0.48 : 0.70;
      const dy = 0.095 * opts.verticalSpanScale;
      const els: MotionTextElement[] = [];

      const ht = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
      els.push({
        id: `kin_${sceneIdx}_hero`,
        text: hero.word,
        role: 'hero',
        start: ht.start,
        end: ht.end,
        anchor: safeAnchor(0.5, heroY, 'center', opts),
        typography: {
          fontRole: 'display',
          weight: 900,
          scaleMultiplier: 1.9,
          transform: 'uppercase',
          color: '#FFFFFF',
          strokeColor: '#000000',
        },
        motion: {
          enterType: 'spring_pop',
          enterDurationMs: 120,
          exitType: 'cut',
          exitDurationMs: 0,
          scaleFrom: 0.72,
          scalePeak: 1.12,
          scaleTo: 1.0,
          translateXRatio: 0,
          translateYRatio: 0.16,
          rotationDeg: 0,
          opacityFrom: 1,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: [hero.index],
      });

      if (pillWords.length > 0) {
        const pt = safeElementTimes(pillWords[0].start, unit.end, unit.start, unit.end);
        els.push({
          id: `kin_${sceneIdx}_pill`,
          text: joinWords(pillWords),
          role: 'accent_pill',
          start: pt.start,
          end: pt.end,
          anchor: safeAnchor(0.5, heroY + dy, 'center', opts),
          typography: {
            fontRole: 'sans',
            weight: 800,
            scaleMultiplier: 0.78,
            transform: 'uppercase',
            color: '#0B0F14',
            pillColor: sceneIdx % 2 === 0 ? '#FFD600' : '#FF2E2E',
          },
          motion: {
            enterType: 'slide_up',
            enterDurationMs: 110,
            exitType: 'fade',
            exitDurationMs: 80,
            scaleFrom: 0.88,
            scalePeak: 1.04,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.15,
            rotationDeg: sceneIdx % 2 === 0 ? -2.0 : 2.0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: pillWords.map((w) => w.index),
        });
      }

      return els;
    },
  },

  {
    id: 'kinetic_offset_stagger',
    score: (unit, opts) => {
      if (unit.words.length < 3 || opts.isSplitLayout) return -10;
      return 72;
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const { before, after } = splitSupportAroundHero(unit, hero);
      const lead = before.length > 0 ? before.slice(0, 3) : after.slice(0, 3);
      const dy = 0.095 * opts.verticalSpanScale;
      const els: MotionTextElement[] = [];

      if (lead.length > 0) {
        const lt = safeElementTimes(lead[0].start, unit.end, unit.start, unit.end);
        els.push({
          id: `kin_${sceneIdx}_off_lead`,
          text: joinWords(lead),
          role: 'support',
          start: lt.start,
          end: lt.end,
          anchor: safeAnchor(0.18, 0.68, 'left', opts),
          typography: {
            fontRole: 'display',
            weight: 800,
            scaleMultiplier: 1.15,
            transform: 'uppercase',
            color: '#FFFFFF',
            strokeColor: '#000000',
          },
          motion: {
            enterType: 'slide_up',
            enterDurationMs: 100,
            exitType: 'cut',
            exitDurationMs: 0,
            scaleFrom: 0.85,
            scalePeak: 1.05,
            scaleTo: 1.0,
            translateXRatio: -0.06,
            translateYRatio: 0.1,
            rotationDeg: -1.5,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: lead.map((w) => w.index),
        });
      }

      const ht = safeElementTimes(hero.start, unit.end, unit.start, unit.end);
      els.push({
        id: `kin_${sceneIdx}_off_hero`,
        text: hero.word,
        role: 'hero',
        start: ht.start,
        end: ht.end,
        anchor: safeAnchor(0.82, 0.68 + dy, 'right', opts),
        typography: {
          fontRole: 'display',
          weight: 900,
          scaleMultiplier: 1.8,
          transform: 'uppercase',
          color: '#FFD600',
          strokeColor: '#000000',
        },
        motion: {
          enterType: 'spring_pop',
          enterDurationMs: 120,
          exitType: 'cut',
          exitDurationMs: 0,
          scaleFrom: 0.72,
          scalePeak: 1.12,
          scaleTo: 1.0,
          translateXRatio: 0.06,
          translateYRatio: 0.12,
          rotationDeg: 2.0,
          opacityFrom: 1,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: [hero.index],
      });

      return els;
    },
  },

  {
    id: 'kinetic_upper_hook',
    score: (unit, opts) => {
      if (opts.isSplitLayout || unit.words.length > 5) return -15;
      const base = unit.transitionReason === 'initial' || unit.transitionReason === 'long_pause' ? 84 : 45;
      return base + getRegionAdjustment('upper', opts);
    },
    build: (unit, sceneIdx, opts) => {
      const hero = pickPrimaryHero(unit);
      const support = unit.words.filter((w) => w.index !== hero.index).slice(0, 3);
      const topY = opts.minTopY + 0.05;
      const dy = 0.085 * opts.verticalSpanScale;
      const els: MotionTextElement[] = [];

      const ht = safeElementTimes(unit.start, unit.end, unit.start, unit.end);
      els.push({
        id: `kin_${sceneIdx}_top_hero`,
        text: hero.word,
        role: 'hero',
        start: ht.start,
        end: ht.end,
        anchor: safeAnchor(0.5, topY, 'center', opts),
        typography: {
          fontRole: 'display',
          weight: 900,
          scaleMultiplier: 1.95,
          transform: 'uppercase',
          color: '#FFD600',
          strokeColor: '#000000',
        },
        motion: {
          enterType: 'spring_pop',
          enterDurationMs: 120,
          exitType: 'cut',
          exitDurationMs: 0,
          scaleFrom: 0.72,
          scalePeak: 1.12,
          scaleTo: 1.0,
          translateXRatio: 0,
          translateYRatio: 0.14,
          rotationDeg: -1.5,
          opacityFrom: 1,
          opacityTo: 1,
        },
        layer: 'front',
        sourceWordIndices: [hero.index],
      });

      if (support.length > 0) {
        const st = safeElementTimes(support[0].start, unit.end, unit.start, unit.end);
        els.push({
          id: `kin_${sceneIdx}_top_sup`,
          text: joinWords(support),
          role: 'support',
          start: st.start,
          end: st.end,
          anchor: safeAnchor(0.5, topY + dy, 'center', opts),
          typography: {
            fontRole: 'sans',
            weight: 800,
            scaleMultiplier: 0.82,
            transform: 'uppercase',
            color: '#FFFFFF',
            strokeColor: '#000000',
          },
          motion: {
            enterType: 'fade_drift',
            enterDurationMs: 100,
            exitType: 'fade',
            exitDurationMs: 80,
            scaleFrom: 0.95,
            scalePeak: 1.0,
            scaleTo: 1.0,
            translateXRatio: 0,
            translateYRatio: 0.08,
            rotationDeg: 0,
            opacityFrom: 0,
            opacityTo: 1,
          },
          layer: 'front',
          sourceWordIndices: support.map((w) => w.index),
        });
      }

      return els;
    },
  },
];

function getTemplateRegionTag(templateId: string): { side: 'left' | 'center' | 'right'; band: 'upper' | 'lower' } {
  if (templateId.includes('left_asymmetric')) return { side: 'left', band: 'lower' };
  if (templateId.includes('upper')) return { side: 'center', band: 'upper' };
  return { side: 'center', band: 'lower' };
}

function selectTemplate(
  candidates: TemplateCandidate[],
  unit: SpeechCompositionUnit,
  recentTemplates: string[],
  recentRegions: Array<{ side: string; band: string }>,
  opts: NormalizedPlanOptions
): TemplateCandidate {
  let best = candidates[0];
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    let s = candidate.score(unit, opts);
    if (recentTemplates[recentTemplates.length - 1] === candidate.id) {
      s -= 100; // Strong anti-repetition penalty for consecutive scenes
    } else if (recentTemplates[recentTemplates.length - 2] === candidate.id) {
      s -= 40;
    }
    const tag = getTemplateRegionTag(candidate.id);
    const prevTag = recentRegions[recentRegions.length - 1];
    if (prevTag && prevTag.side === tag.side && prevTag.band === tag.band) {
      s -= 18; // Encourage spatial variety across consecutive scenes
    }
    if (s > bestScore) {
      bestScore = s;
      best = candidate;
    }
  }

  return best;
}

/**
 * Deterministic automatic motion-text composition planner.
 * Transforms Whisper word timestamps (via G1-A speech intelligence) into
 * multi-element Editorial or Kinetic MotionCompositionData.
 */
export function planMotionComposition(
  aiCaptions: AiCaptionsData | null | undefined,
  styleId: MotionCompositionStyleId,
  options?: PlanMotionCompositionOptions
): MotionCompositionData {
  const normOpts = normalizeOptions(options);
  const generatedAt = typeof options?.generatedAt === 'number' ? options.generatedAt : Date.now();
  const analysis: SpeechAnalysisResult = analyzeSpeechForMotion(aiCaptions);

  if (analysis.compositionUnits.length === 0) {
    return {
      schemaVersion: 1,
      styleId,
      generatedAt,
      sourceLanguage: aiCaptions?.language,
      scenes: [],
    };
  }

  const library = styleId === 'editorial' ? EDITORIAL_TEMPLATES : KINETIC_TEMPLATES;
  const recentTemplates: string[] = [];
  const recentRegions: Array<{ side: string; band: string }> = [];
  const scenes: MotionScene[] = [];

  for (let i = 0; i < analysis.compositionUnits.length; i++) {
    const unit = analysis.compositionUnits[i];
    const template = selectTemplate(library, unit, recentTemplates, recentRegions, normOpts);
    recentTemplates.push(template.id);
    if (recentTemplates.length > 3) {
      recentTemplates.shift();
    }
    recentRegions.push(getTemplateRegionTag(template.id));
    if (recentRegions.length > 3) {
      recentRegions.shift();
    }

    const rawElements = template.build(unit, i, normOpts);
    const elements = applyReadabilityBudgetToElements(rawElements, unit.start, unit.end);
    scenes.push({
      id: `scene_${i}`,
      templateId: template.id,
      start: Number(unit.start.toFixed(3)),
      end: Number(unit.end.toFixed(3)),
      elements,
    });
  }

  const result: MotionCompositionData = {
    schemaVersion: 1,
    styleId,
    generatedAt,
    sourceLanguage: aiCaptions?.language,
    scenes,
  };

  const validation = validateMotionComposition(result);
  if (!validation.valid) {
    throw new Error(`Motion composition planner produced invalid data: ${validation.errors.join('; ')}`);
  }

  return result;
}
