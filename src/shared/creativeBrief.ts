/**
 * Clipki AI Creative Engine — CreativeBrief Schema (Milestone A3)
 *
 * Structured, machine-readable creative direction contract produced by the
 * Content Interpreter & Creative Director before executable MotionCompositionData
 * generation. Preserves source word/phrase traceability and honest provenance.
 */

import { AspectRatioOption } from './types';
import { ObservationProvenance, TrimRange } from './clipAnalysis';
import {
  MotionAnchor,
  MotionCompositionStyleId,
  MotionEnterType,
  MotionExitType,
  MotionFontRole,
} from './motionComposition';

export type CreativeNarrativeRole =
  | 'context'
  | 'supporting'
  | 'contrast'
  | 'proof_metric'
  | 'main_message'
  | 'closing';

export type EditorialFamilyId =
  | 'editorial_eyebrow_hero'
  | 'editorial_hero_subline'
  | 'editorial_asymmetric_column'
  | 'editorial_upper_headline'
  | 'editorial_solo_statement'
  | 'editorial_split_callout';

export type KineticFamilyId =
  | 'kinetic_solo_punch'
  | 'kinetic_word_escalation'
  | 'kinetic_hero_with_pill'
  | 'kinetic_diagonal_cascade'
  | 'kinetic_upper_hook'
  | 'kinetic_contrast_flip';

export type CompositionFamilyId = EditorialFamilyId | KineticFamilyId;

export type CreativeRegionId = 'lower' | 'upper' | 'left_col' | 'right_col';

export interface InterpretedHeroCandidate {
  text: string;
  sourceWordIndices: number[];
  emphasisScore: number;
  reason: string;
}

export interface InterpretedSupportCandidate {
  beforeHeroText: string;
  beforeWordIndices: number[];
  afterHeroText: string;
  afterWordIndices: number[];
  eyebrowLabel?: string;
}

export interface InterpretedSceneUnit {
  unitId: string;
  index: number;
  start: number;
  end: number;
  rawText: string;
  sourcePhraseIds: string[];
  sourceWordIndices: number[];
  narrativeRole: CreativeNarrativeRole;
  importanceScore: number; // 0.0 to 1.0
  confidence: number; // 0.0 to 1.0
  provenance: ObservationProvenance;
  heroCandidate: InterpretedHeroCandidate;
  supportCandidate: InterpretedSupportCandidate;
  audioIntensity: {
    meanEnergy: number;
    peakEnergy: number;
    speechRateWps: number;
    pauseBefore: number;
    pauseAfter: number;
  };
  visualSnapshot: {
    meanLuminance: number;
    p10Luminance: number;
    p90Luminance: number;
    polarity: 'dark' | 'light';
    complexityScore: number;
    negativeSpaceScore: number;
    hasSceneCutAtStart: boolean;
    activeFaceBoxes: Array<{ x: number; y: number; width: number; height: number }>;
    preferredRegion: CreativeRegionId;
  };
}

export interface CreativeSceneBrief {
  sceneId: string;
  unitId: string;
  index: number;
  start: number;
  end: number;
  narrativeRole: CreativeNarrativeRole;
  targetFamily: CompositionFamilyId;
  targetRegion: CreativeRegionId;
  targetAlign: MotionAnchor['align'];
  scaleIntent: 'restrained' | 'balanced' | 'commanding' | 'explosive';
  motionIntent: {
    enterType: MotionEnterType;
    exitType: MotionExitType;
    pacing: 'deliberate' | 'snappy' | 'beat_cut';
    allowAccentPill: boolean;
    allowMicroRotation: boolean;
  };
  rationale: string;
  confidence: number;
  provenance: ObservationProvenance;
}

export interface CreativeBrief {
  schemaVersion: 1;
  creativeEngineVersion: 'a3.v1';
  generatedAt: number;
  clipId: string;
  trimRange: TrimRange;
  styleId: MotionCompositionStyleId;
  aspectRatio: AspectRatioOption;
  isSplitLayout: boolean;
  coreMessage: {
    summary: string;
    heroConcept: string;
    sourceWordIndices: number[];
    confidence: number;
    provenance: ObservationProvenance;
  };
  narrativeStructure: {
    arcPattern: 'setup_contrast_payoff' | 'hook_proof_close' | 'sequential_build' | 'single_beat';
    sceneCount: number;
    dominantPacing: 'deliberate' | 'balanced' | 'energetic';
  };
  typographyDirection: {
    primaryFontRole: MotionFontRole;
    secondaryFontRole: MotionFontRole;
    targetHeroSupportRatio: number;
    caseStrategy: string;
  };
  colourDirection: {
    mood: 'warm_dark' | 'cool_dark' | 'bright_daylight' | 'high_contrast';
    baseTextColor: string;
    supportTextColor: string;
    accentColor: string;
    pillBgColor?: string;
    pillTextColor?: string;
  };
  motionDirection: {
    styleIdentity: MotionCompositionStyleId;
    primaryEnterTypes: MotionEnterType[];
    primaryExitTypes: MotionExitType[];
    allowRotation: boolean;
    allowSpringOvershoot: boolean;
  };
  subjectConstraints: {
    faceDetectionAvailable: boolean;
    personDetectionAvailable: false;
    foregroundSegmentationAvailable: false;
    excludedRegions: CreativeRegionId[];
  };
  validationRequirements: {
    minHeroSupportRatio: number;
    minContrastHero: number;
    minContrastSupport: number;
    maxSimultaneousElements: number;
    forbidFaceObstruction: boolean;
  };
  interpretedUnits: InterpretedSceneUnit[];
  scenes: CreativeSceneBrief[];
  limitations: string[];
}

export interface CreativeBriefValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_ASPECT_RATIOS: readonly AspectRatioOption[] = ['9:16', '1:1', '4:5', '16:9'];
const VALID_ARC_PATTERNS = ['setup_contrast_payoff', 'hook_proof_close', 'sequential_build', 'single_beat'] as const;
const VALID_NARRATIVE_ROLES: readonly CreativeNarrativeRole[] = [
  'context',
  'supporting',
  'contrast',
  'proof_metric',
  'main_message',
  'closing',
];
const VALID_EDITORIAL_FAMILIES: readonly EditorialFamilyId[] = [
  'editorial_eyebrow_hero',
  'editorial_hero_subline',
  'editorial_asymmetric_column',
  'editorial_upper_headline',
  'editorial_solo_statement',
  'editorial_split_callout',
];
const VALID_KINETIC_FAMILIES: readonly KineticFamilyId[] = [
  'kinetic_solo_punch',
  'kinetic_word_escalation',
  'kinetic_hero_with_pill',
  'kinetic_diagonal_cascade',
  'kinetic_upper_hook',
  'kinetic_contrast_flip',
];
const VALID_REGIONS: readonly CreativeRegionId[] = ['lower', 'upper', 'left_col', 'right_col'];
const VALID_ALIGNS: readonly MotionAnchor['align'][] = ['left', 'center', 'right'];
const VALID_SCALE_INTENTS = ['restrained', 'balanced', 'commanding', 'explosive'] as const;
const VALID_FONT_ROLES: readonly MotionFontRole[] = ['sans', 'serif_italic', 'display'];
const VALID_ENTER_TYPES: readonly MotionEnterType[] = ['fade_drift', 'spring_pop', 'slide_up', 'word_reveal'];
const VALID_EXIT_TYPES: readonly MotionExitType[] = ['fade', 'cut', 'slide_down'];
const VALID_PACINGS = ['deliberate', 'snappy', 'beat_cut'] as const;
const VALID_PROVENANCES: readonly ObservationProvenance[] = [
  'measured',
  'model_inferred',
  'heuristic',
  'unavailable',
];

function isFiniteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

const VALID_DOMINANT_PACINGS = ['deliberate', 'balanced', 'energetic'] as const;
const VALID_COLOUR_MOODS = ['warm_dark', 'cool_dark', 'bright_daylight', 'high_contrast'] as const;
const VALID_POLARITIES = ['dark', 'light'] as const;

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB_ONLY_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
const RGBA_ONLY_RE = /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*\)$/;
const FACE_BOX_BOUNDS_EPS = 1e-4;

function isValidRendererColor(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  if (HEX_COLOR_RE.test(trimmed)) return true;

  const rgbMatch = RGB_ONLY_RE.exec(trimmed);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    return r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255;
  }

  const rgbaMatch = RGBA_ONLY_RE.exec(trimmed);
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = Number(rgbaMatch[4]);
    return (
      r >= 0 &&
      r <= 255 &&
      g >= 0 &&
      g <= 255 &&
      b >= 0 &&
      b <= 255 &&
      Number.isFinite(a) &&
      a >= 0 &&
      a <= 1
    );
  }

  return false;
}

function isNonNegativeIntArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((i) => typeof i === 'number' && Number.isInteger(i) && i >= 0);
}

export function validateCreativeBrief(
  brief: CreativeBrief | null | undefined
): CreativeBriefValidationResult {
  const errors: string[] = [];
  if (!brief || typeof brief !== 'object') {
    return { valid: false, errors: ['CreativeBrief is missing or not an object.'] };
  }

  // 1. Top-level contract
  if (brief.schemaVersion !== 1) {
    errors.push(`Unsupported CreativeBrief schemaVersion: ${String((brief as any).schemaVersion)}`);
  }
  if (brief.creativeEngineVersion !== 'a3.v1') {
    errors.push(`Unsupported creativeEngineVersion: ${String((brief as any).creativeEngineVersion)}`);
  }
  if (!isNonEmptyString(brief.clipId)) {
    errors.push('CreativeBrief missing valid non-empty clipId.');
  }
  if (brief.styleId !== 'editorial' && brief.styleId !== 'kinetic') {
    errors.push(`Invalid CreativeBrief styleId: ${String((brief as any).styleId)}`);
  }
  if (!VALID_ASPECT_RATIOS.includes(brief.aspectRatio)) {
    errors.push(`Unsupported aspectRatio: ${String((brief as any).aspectRatio)}`);
  }
  if (typeof brief.isSplitLayout !== 'boolean') {
    errors.push('CreativeBrief.isSplitLayout must be a boolean.');
  }
  if (!Number.isFinite(brief.generatedAt) || brief.generatedAt < 0) {
    errors.push(`Invalid generatedAt timestamp: ${String((brief as any).generatedAt)}`);
  }
  if (
    !brief.trimRange ||
    typeof brief.trimRange !== 'object' ||
    !Number.isFinite(brief.trimRange.start) ||
    !Number.isFinite(brief.trimRange.end) ||
    !Number.isFinite(brief.trimRange.duration) ||
    brief.trimRange.start < 0 ||
    brief.trimRange.end < brief.trimRange.start ||
    brief.trimRange.duration < 0
  ) {
    errors.push('CreativeBrief has invalid trimRange.');
  }

  // 2. Narrative & coreMessage
  if (!brief.coreMessage || typeof brief.coreMessage !== 'object') {
    errors.push('CreativeBrief.coreMessage is missing.');
  } else {
    if (typeof brief.coreMessage.summary !== 'string') {
      errors.push('coreMessage.summary must be a string.');
    }
    if (typeof brief.coreMessage.heroConcept !== 'string') {
      errors.push('coreMessage.heroConcept must be a string.');
    }
    if (!isFiniteInRange(brief.coreMessage.confidence, 0, 1)) {
      errors.push('coreMessage.confidence must be finite in [0, 1].');
    }
    if (!VALID_PROVENANCES.includes(brief.coreMessage.provenance)) {
      errors.push(`coreMessage.provenance is invalid: ${String(brief.coreMessage.provenance)}`);
    }
    if (!isNonNegativeIntArray(brief.coreMessage.sourceWordIndices)) {
      errors.push('coreMessage.sourceWordIndices must be an array of non-negative integers.');
    }
  }

  if (!brief.narrativeStructure || typeof brief.narrativeStructure !== 'object') {
    errors.push('CreativeBrief.narrativeStructure is missing.');
  } else {
    if (!VALID_ARC_PATTERNS.includes(brief.narrativeStructure.arcPattern as any)) {
      errors.push(`Invalid narrativeStructure.arcPattern: ${String(brief.narrativeStructure.arcPattern)}`);
    }
    if (!Number.isInteger(brief.narrativeStructure.sceneCount) || brief.narrativeStructure.sceneCount < 0) {
      errors.push('narrativeStructure.sceneCount must be a non-negative integer.');
    }
    if (!VALID_DOMINANT_PACINGS.includes(brief.narrativeStructure.dominantPacing as any)) {
      errors.push(`Invalid narrativeStructure.dominantPacing: ${String(brief.narrativeStructure.dominantPacing)}`);
    }
  }

  // 3. Typography, colour & motion direction
  if (!brief.typographyDirection || typeof brief.typographyDirection !== 'object') {
    errors.push('CreativeBrief.typographyDirection is missing.');
  } else {
    if (!VALID_FONT_ROLES.includes(brief.typographyDirection.primaryFontRole)) {
      errors.push(`Invalid typographyDirection.primaryFontRole: ${String(brief.typographyDirection.primaryFontRole)}`);
    }
    if (!VALID_FONT_ROLES.includes(brief.typographyDirection.secondaryFontRole)) {
      errors.push(`Invalid typographyDirection.secondaryFontRole: ${String(brief.typographyDirection.secondaryFontRole)}`);
    }
    if (!isFiniteInRange(brief.typographyDirection.targetHeroSupportRatio, 1, 6)) {
      errors.push('typographyDirection.targetHeroSupportRatio must be finite in [1, 6].');
    }
    if (!isNonEmptyString(brief.typographyDirection.caseStrategy)) {
      errors.push('typographyDirection.caseStrategy must be a non-empty string.');
    }
  }

  if (!brief.colourDirection || typeof brief.colourDirection !== 'object') {
    errors.push('CreativeBrief.colourDirection is missing.');
  } else {
    if (!VALID_COLOUR_MOODS.includes(brief.colourDirection.mood as any)) {
      errors.push(`Invalid colourDirection.mood: ${String(brief.colourDirection.mood)}`);
    }
    if (!isValidRendererColor(brief.colourDirection.baseTextColor)) {
      errors.push('colourDirection.baseTextColor must be a valid hex or rgb/rgba colour.');
    }
    if (!isValidRendererColor(brief.colourDirection.supportTextColor)) {
      errors.push('colourDirection.supportTextColor must be a valid hex or rgb/rgba colour.');
    }
    if (!isValidRendererColor(brief.colourDirection.accentColor)) {
      errors.push('colourDirection.accentColor must be a valid hex or rgb/rgba colour.');
    }
    if (brief.colourDirection.pillBgColor !== undefined && !isValidRendererColor(brief.colourDirection.pillBgColor)) {
      errors.push('colourDirection.pillBgColor must be a valid hex or rgb/rgba colour when provided.');
    }
    if (brief.colourDirection.pillTextColor !== undefined && !isValidRendererColor(brief.colourDirection.pillTextColor)) {
      errors.push('colourDirection.pillTextColor must be a valid hex or rgb/rgba colour when provided.');
    }
  }

  if (!brief.motionDirection || typeof brief.motionDirection !== 'object') {
    errors.push('CreativeBrief.motionDirection is missing.');
  } else {
    if (brief.motionDirection.styleIdentity !== brief.styleId) {
      errors.push('motionDirection.styleIdentity must match CreativeBrief.styleId.');
    }
    if (
      !Array.isArray(brief.motionDirection.primaryEnterTypes) ||
      brief.motionDirection.primaryEnterTypes.length === 0 ||
      brief.motionDirection.primaryEnterTypes.some((t) => !VALID_ENTER_TYPES.includes(t))
    ) {
      errors.push('motionDirection.primaryEnterTypes must be a non-empty array of valid enterType.');
    }
    if (
      !Array.isArray(brief.motionDirection.primaryExitTypes) ||
      brief.motionDirection.primaryExitTypes.length === 0 ||
      brief.motionDirection.primaryExitTypes.some((t) => !VALID_EXIT_TYPES.includes(t))
    ) {
      errors.push('motionDirection.primaryExitTypes must be a non-empty array of valid exitType.');
    }
    if (
      typeof brief.motionDirection.allowRotation !== 'boolean' ||
      typeof brief.motionDirection.allowSpringOvershoot !== 'boolean'
    ) {
      errors.push('motionDirection boolean flags must be booleans.');
    }
  }

  // 4. Subject & validation constraints
  if (!brief.subjectConstraints || typeof brief.subjectConstraints !== 'object') {
    errors.push('CreativeBrief.subjectConstraints is missing.');
  } else {
    if (
      typeof brief.subjectConstraints.faceDetectionAvailable !== 'boolean' ||
      typeof brief.subjectConstraints.personDetectionAvailable !== 'boolean' ||
      typeof brief.subjectConstraints.foregroundSegmentationAvailable !== 'boolean'
    ) {
      errors.push('subjectConstraints capability flags must be booleans.');
    }
    if (
      !Array.isArray(brief.subjectConstraints.excludedRegions) ||
      brief.subjectConstraints.excludedRegions.some((r) => !VALID_REGIONS.includes(r))
    ) {
      errors.push('subjectConstraints.excludedRegions contains invalid region.');
    }
  }

  if (!brief.validationRequirements || typeof brief.validationRequirements !== 'object') {
    errors.push('CreativeBrief.validationRequirements is missing.');
  } else {
    const vr = brief.validationRequirements;
    if (!isFiniteInRange(vr.minHeroSupportRatio, 1, 5)) {
      errors.push('validationRequirements.minHeroSupportRatio must be finite in [1, 5].');
    }
    if (!isFiniteInRange(vr.minContrastHero, 1, 21) || !isFiniteInRange(vr.minContrastSupport, 1, 21)) {
      errors.push('validationRequirements contrast thresholds must be finite in [1, 21].');
    }
    if (!Number.isInteger(vr.maxSimultaneousElements) || vr.maxSimultaneousElements < 1 || vr.maxSimultaneousElements > 10) {
      errors.push('validationRequirements.maxSimultaneousElements must be an integer in [1, 10].');
    }
    if (typeof vr.forbidFaceObstruction !== 'boolean') {
      errors.push('validationRequirements.forbidFaceObstruction must be a boolean.');
    }
  }

  // 5. Interpreted units & scenes cross-reference integrity
  if (!Array.isArray(brief.scenes) || !Array.isArray(brief.interpretedUnits)) {
    errors.push('CreativeBrief scenes and interpretedUnits must be arrays.');
    return { valid: false, errors };
  }

  const unitMap = new Map<string, InterpretedSceneUnit>();
  for (let i = 0; i < brief.interpretedUnits.length; i++) {
    const u = brief.interpretedUnits[i];
    if (!u || typeof u !== 'object' || !isNonEmptyString(u.unitId)) {
      errors.push(`interpretedUnits[${i}] missing valid unitId.`);
      continue;
    }
    if (unitMap.has(u.unitId)) {
      errors.push(`Duplicate interpretedUnit unitId: ${u.unitId}.`);
    }
    unitMap.set(u.unitId, u);

    if (!Number.isInteger(u.index) || u.index < 0) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) index must be a non-negative integer.`);
    }
    if (!Number.isFinite(u.start) || !Number.isFinite(u.end) || u.start < 0 || u.end < u.start) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) has invalid timestamps.`);
    }
    if (typeof u.rawText !== 'string') {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) rawText must be a string.`);
    }
    if (!Array.isArray(u.sourcePhraseIds) || u.sourcePhraseIds.some((id) => typeof id !== 'string')) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) sourcePhraseIds must be a string array.`);
    }
    if (!VALID_NARRATIVE_ROLES.includes(u.narrativeRole)) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) has invalid narrativeRole: ${String(u.narrativeRole)}`);
    }
    if (!isFiniteInRange(u.importanceScore, 0, 1) || !isFiniteInRange(u.confidence, 0, 1)) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) importanceScore and confidence must be in [0, 1].`);
    }
    if (!VALID_PROVENANCES.includes(u.provenance)) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) has invalid provenance.`);
    }

    // Validate heroCandidate & supportCandidate
    if (!u.heroCandidate || typeof u.heroCandidate !== 'object') {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) heroCandidate is missing.`);
    } else {
      if (typeof u.heroCandidate.text !== 'string' || typeof u.heroCandidate.reason !== 'string') {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) heroCandidate text/reason must be strings.`);
      }
      if (!isFiniteInRange(u.heroCandidate.emphasisScore, 0, 1)) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) heroCandidate.emphasisScore must be in [0, 1].`);
      }
      if (!isNonNegativeIntArray(u.heroCandidate.sourceWordIndices)) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) heroCandidate.sourceWordIndices is invalid.`);
      }
    }

    if (!u.supportCandidate || typeof u.supportCandidate !== 'object') {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) supportCandidate is missing.`);
    } else {
      if (
        typeof u.supportCandidate.beforeHeroText !== 'string' ||
        typeof u.supportCandidate.afterHeroText !== 'string'
      ) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) supportCandidate texts must be strings.`);
      }
      if (
        u.supportCandidate.eyebrowLabel !== undefined &&
        typeof u.supportCandidate.eyebrowLabel !== 'string'
      ) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) supportCandidate.eyebrowLabel must be a string.`);
      }
      if (
        !isNonNegativeIntArray(u.supportCandidate.beforeWordIndices) ||
        !isNonNegativeIntArray(u.supportCandidate.afterWordIndices)
      ) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) supportCandidate word indices are invalid.`);
      }
    }

    // Validate audioIntensity
    if (!u.audioIntensity || typeof u.audioIntensity !== 'object') {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) audioIntensity is missing.`);
    } else {
      const ai = u.audioIntensity;
      if (!isFiniteInRange(ai.meanEnergy, 0, 1) || !isFiniteInRange(ai.peakEnergy, 0, 1)) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) audioIntensity energies must be in [0, 1].`);
      }
      if (
        !Number.isFinite(ai.speechRateWps) ||
        ai.speechRateWps < 0 ||
        !Number.isFinite(ai.pauseBefore) ||
        ai.pauseBefore < 0 ||
        !Number.isFinite(ai.pauseAfter) ||
        ai.pauseAfter < 0
      ) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) audioIntensity rate/pauses must be >= 0.`);
      }
    }

    // Validate visualSnapshot & activeFaceBoxes
    if (!u.visualSnapshot || typeof u.visualSnapshot !== 'object') {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) visualSnapshot is missing.`);
    } else {
      const vs = u.visualSnapshot;
      if (
        !isFiniteInRange(vs.meanLuminance, 0, 1) ||
        !isFiniteInRange(vs.p10Luminance, 0, 1) ||
        !isFiniteInRange(vs.p90Luminance, 0, 1) ||
        !isFiniteInRange(vs.complexityScore, 0, 1) ||
        !isFiniteInRange(vs.negativeSpaceScore, 0, 1)
      ) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) visualSnapshot metrics must be in [0, 1].`);
      }
      if (!VALID_POLARITIES.includes(vs.polarity as any)) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) visualSnapshot.polarity is invalid.`);
      }
      if (typeof vs.hasSceneCutAtStart !== 'boolean') {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) visualSnapshot.hasSceneCutAtStart must be boolean.`);
      }
      if (!VALID_REGIONS.includes(vs.preferredRegion)) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) visualSnapshot.preferredRegion is invalid.`);
      }
      if (!Array.isArray(vs.activeFaceBoxes)) {
        errors.push(`interpretedUnits[${i}] (${u.unitId}) visualSnapshot.activeFaceBoxes must be an array.`);
      } else {
        for (let bIdx = 0; bIdx < vs.activeFaceBoxes.length; bIdx++) {
          const fb = vs.activeFaceBoxes[bIdx];
          if (
            !fb ||
            typeof fb !== 'object' ||
            !isFiniteInRange(fb.x, 0, 1) ||
            !isFiniteInRange(fb.y, 0, 1) ||
            !Number.isFinite(fb.width) ||
            fb.width <= 0 ||
            fb.width > 1 ||
            !Number.isFinite(fb.height) ||
            fb.height <= 0 ||
            fb.height > 1 ||
            fb.x + fb.width > 1 + FACE_BOX_BOUNDS_EPS ||
            fb.y + fb.height > 1 + FACE_BOX_BOUNDS_EPS
          ) {
            errors.push(`interpretedUnits[${i}].visualSnapshot.activeFaceBoxes[${bIdx}] has invalid or out-of-frame box geometry.`);
          }
        }
      }
    }

    if (!isNonNegativeIntArray(u.sourceWordIndices)) {
      errors.push(`interpretedUnits[${i}] (${u.unitId}) sourceWordIndices must be an array of non-negative integers.`);
    } else {
      const unitWordSet = new Set(u.sourceWordIndices);
      for (const idx of Array.isArray(u.heroCandidate?.sourceWordIndices) ? u.heroCandidate.sourceWordIndices : []) {
        if (!unitWordSet.has(idx)) {
          errors.push(`interpretedUnits[${i}] heroCandidate word index ${idx} not in unit sourceWordIndices.`);
        }
      }
      for (const idx of Array.isArray(u.supportCandidate?.beforeWordIndices) ? u.supportCandidate.beforeWordIndices : []) {
        if (!unitWordSet.has(idx)) {
          errors.push(`interpretedUnits[${i}] supportCandidate.beforeWordIndices ${idx} not in unit sourceWordIndices.`);
        }
      }
      for (const idx of Array.isArray(u.supportCandidate?.afterWordIndices) ? u.supportCandidate.afterWordIndices : []) {
        if (!unitWordSet.has(idx)) {
          errors.push(`interpretedUnits[${i}] supportCandidate.afterWordIndices ${idx} not in unit sourceWordIndices.`);
        }
      }
    }
  }

  const seenSceneIds = new Set<string>();
  const validFamiliesForStyle: readonly string[] =
    brief.styleId === 'editorial' ? VALID_EDITORIAL_FAMILIES : VALID_KINETIC_FAMILIES;

  for (let i = 0; i < brief.scenes.length; i++) {
    const s = brief.scenes[i];
    if (!s || typeof s !== 'object' || !isNonEmptyString(s.sceneId) || !isNonEmptyString(s.unitId)) {
      errors.push(`CreativeSceneBrief[${i}] missing sceneId or unitId.`);
      continue;
    }
    if (seenSceneIds.has(s.sceneId)) {
      errors.push(`Duplicate sceneId: ${s.sceneId}.`);
    }
    seenSceneIds.add(s.sceneId);

    if (!Number.isInteger(s.index) || s.index < 0) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) index must be a non-negative integer.`);
    }
    if (typeof s.rationale !== 'string') {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) rationale must be a string.`);
    }
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end < s.start) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid timestamps.`);
    } else if (
      brief.trimRange &&
      Number.isFinite(brief.trimRange.start) &&
      Number.isFinite(brief.trimRange.end) &&
      (s.start < brief.trimRange.start - 1e-3 || s.end > brief.trimRange.end + 1e-3)
    ) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) exceeds brief trimRange.`);
    }

    if (!VALID_NARRATIVE_ROLES.includes(s.narrativeRole)) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid narrativeRole.`);
    }
    if (!validFamiliesForStyle.includes(s.targetFamily)) {
      errors.push(
        `CreativeSceneBrief[${i}] (${s.sceneId}) targetFamily "${s.targetFamily}" is invalid for style "${brief.styleId}".`
      );
    }
    if (!VALID_REGIONS.includes(s.targetRegion)) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid targetRegion.`);
    }
    if (!VALID_ALIGNS.includes(s.targetAlign)) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid targetAlign.`);
    }
    if (!VALID_SCALE_INTENTS.includes(s.scaleIntent as any)) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid scaleIntent.`);
    }
    if (
      !s.motionIntent ||
      typeof s.motionIntent !== 'object' ||
      !VALID_ENTER_TYPES.includes(s.motionIntent.enterType) ||
      !VALID_EXIT_TYPES.includes(s.motionIntent.exitType) ||
      !VALID_PACINGS.includes(s.motionIntent.pacing as any) ||
      typeof s.motionIntent.allowAccentPill !== 'boolean' ||
      typeof s.motionIntent.allowMicroRotation !== 'boolean'
    ) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid motionIntent.`);
    }
    if (!isFiniteInRange(s.confidence, 0, 1)) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) confidence must be finite in [0, 1].`);
    }
    if (!VALID_PROVENANCES.includes(s.provenance)) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) has invalid provenance.`);
    }

    const refUnit = unitMap.get(s.unitId);
    if (!refUnit) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) references unknown unitId "${s.unitId}".`);
    } else if (
      Number.isFinite(s.start) &&
      Number.isFinite(s.end) &&
      Number.isFinite(refUnit.start) &&
      Number.isFinite(refUnit.end) &&
      (s.start < refUnit.start - 1e-3 || s.end > refUnit.end + 1e-3)
    ) {
      errors.push(`CreativeSceneBrief[${i}] (${s.sceneId}) timing [${s.start}, ${s.end}] exceeds referenced unit "${s.unitId}" [${refUnit.start}, ${refUnit.end}].`);
    }
  }

  return { valid: errors.length === 0, errors };
}
