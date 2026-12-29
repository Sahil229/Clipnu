/**
 * Clipki AI Creative Engine — Hybrid Creative Director (Milestone A3)
 *
 * Bridges A2 multimodal clip understanding (ClipAnalysisResult) and the
 * deterministic G1 Canvas renderer via ContentInterpreter -> CreativeBrief ->
 * DesignDecisionEngine -> CreativeValidator.
 */

import { AspectRatioOption } from '../shared/types';
import { ClipAnalysisInput, ClipAnalysisResult } from '../shared/clipAnalysis';
import {
  CompositionFamilyId,
  CreativeBrief,
  CreativeRegionId,
  CreativeSceneBrief,
  EditorialFamilyId,
  KineticFamilyId,
  InterpretedSceneUnit,
  validateCreativeBrief,
} from '../shared/creativeBrief';
import {
  MotionAnchor,
  MotionCompositionData,
  MotionCompositionStyleId,
  MotionEnterType,
  MotionExitType,
} from '../shared/motionComposition';
import { AnalysisJobCoordinator, GuardedJobOutcome } from './jobCancellation';
import { ClipAnalyzer } from './clipAnalyzer';
import { ContentInterpretation, interpretClipContent } from './contentInterpreter';
import {
  CreativeValidationReport,
  TextWidthMeasureFn,
  validateAndReplanWithCap,
} from './creativeValidator';
import { buildRawCompositionFromBrief } from './designDecisionEngine';

export interface CreativeDirectionOptions {
  styleId: MotionCompositionStyleId;
  aspectRatio?: AspectRatioOption;
  isSplitLayout?: boolean;
  /** Incidental wall-clock metadata; does not affect creative decisions. */
  generatedAt?: number;
  measureTextWidth?: TextWidthMeasureFn;
  /** Optional shared Canvas 2D context for browser text measurement. */
  canvasContext?: CanvasRenderingContext2D | null;
  contextKey?: string;
}

export interface CreativeDirectorResult {
  brief: CreativeBrief;
  composition: MotionCompositionData;
  validation: CreativeValidationReport;
}

const EDITORIAL_FAMILIES: readonly EditorialFamilyId[] = [
  'editorial_eyebrow_hero',
  'editorial_hero_subline',
  'editorial_asymmetric_column',
  'editorial_upper_headline',
  'editorial_solo_statement',
  'editorial_split_callout',
];

const KINETIC_FAMILIES: readonly KineticFamilyId[] = [
  'kinetic_solo_punch',
  'kinetic_word_escalation',
  'kinetic_hero_with_pill',
  'kinetic_diagonal_cascade',
  'kinetic_upper_hook',
  'kinetic_contrast_flip',
];

function scoreFamilyForUnit(
  family: CompositionFamilyId,
  unit: InterpretedSceneUnit,
  aspectRatio: AspectRatioOption,
  recentFamilies: CompositionFamilyId[],
  recentRegions: CreativeRegionId[]
): { score: number; region: CreativeRegionId; align: MotionAnchor['align']; rationale: string } {
  let score = 50;
  let region: CreativeRegionId = unit.visualSnapshot.preferredRegion;
  let align: MotionAnchor['align'] =
    region === 'left_col' ? 'left' : region === 'right_col' ? 'right' : 'center';
  const reasons: string[] = [];

  const wordCount = unit.sourceWordIndices.length;
  const hasBefore = unit.supportCandidate.beforeHeroText.length > 0;
  const hasAfter = unit.supportCandidate.afterHeroText.length > 0;

  if (family === 'editorial_eyebrow_hero') {
    if (hasBefore) score += 24;
    if (unit.narrativeRole === 'context' || unit.narrativeRole === 'supporting') score += 12;
    reasons.push('eyebrow+hero hierarchy for setup/context');
  } else if (family === 'editorial_hero_subline') {
    if (hasAfter) score += 22;
    if (unit.narrativeRole === 'main_message') score += 14;
    reasons.push('commanding serif hero with supporting subline');
  } else if (family === 'editorial_asymmetric_column') {
    const col: CreativeRegionId =
      recentRegions[recentRegions.length - 1] === 'left_col' ? 'right_col' : 'left_col';
    region = col;
    align = col === 'left_col' ? 'left' : 'right';
    score += aspectRatio === '16:9' ? 26 : 18;
    if (unit.visualSnapshot.activeFaceBoxes.length > 0) score += 10;
    reasons.push(`asymmetric ${col} Swiss column`);
  } else if (family === 'editorial_upper_headline') {
    region = 'upper';
    align = 'center';
    if (unit.visualSnapshot.hasSceneCutAtStart) score += 22;
    if (unit.narrativeRole === 'context') score += 14;
    reasons.push('upper negative-space placement on beat transition');
  } else if (family === 'editorial_solo_statement') {
    if (wordCount <= 3 || unit.narrativeRole === 'closing') score += 26;
    else score -= 12;
    reasons.push('minimalist solo statement');
  } else if (family === 'editorial_split_callout') {
    if (unit.narrativeRole === 'contrast' || unit.narrativeRole === 'proof_metric') score += 28;
    reasons.push('high-contrast editorial callout for turn/proof');
  } else if (family === 'kinetic_solo_punch') {
    if (wordCount <= 3 || unit.audioIntensity.peakEnergy >= 0.78) score += 26;
    else score -= 10;
    reasons.push('high-impact solo display punch');
  } else if (family === 'kinetic_word_escalation') {
    if (wordCount >= 3 && unit.audioIntensity.speechRateWps >= 2.2) score += 24;
    reasons.push('rhythmic word-reveal escalation');
  } else if (family === 'kinetic_hero_with_pill') {
    if (unit.narrativeRole === 'proof_metric' || hasBefore) score += 26;
    reasons.push('accent pill + oversized display hero');
  } else if (family === 'kinetic_diagonal_cascade') {
    if (wordCount >= 4) score += 22;
    if (unit.visualSnapshot.activeFaceBoxes.length === 0) score += 10;
    reasons.push('staggered diagonal multi-element cascade');
  } else if (family === 'kinetic_upper_hook') {
    region = 'upper';
    align = 'center';
    if (unit.index === 0 || unit.visualSnapshot.hasSceneCutAtStart) score += 25;
    reasons.push('upper-frame hook punch');
  } else if (family === 'kinetic_contrast_flip') {
    if (unit.narrativeRole === 'contrast') score += 32;
    const prevReg = recentRegions[recentRegions.length - 1];
    region = prevReg === 'left_col' ? 'right_col' : prevReg === 'upper' ? 'lower' : 'left_col';
    align = region === 'left_col' ? 'left' : region === 'right_col' ? 'right' : 'center';
    reasons.push('contrast beat spatial flip');
  }

  // Anti-repetition penalties
  if (recentFamilies[recentFamilies.length - 1] === family) {
    score -= 95;
  } else if (recentFamilies[recentFamilies.length - 2] === family) {
    score -= 35;
  }
  if (recentRegions[recentRegions.length - 1] === region) {
    score -= 18;
  }

  return {
    score,
    region,
    align,
    rationale: reasons[0] || 'balanced layout choice',
  };
}

/**
 * Deterministically builds a CreativeBrief from A2 analysis and ContentInterpretation.
 * Determinism guarantee: all creative decisions (coreMessage, narrativeStructure,
 * interpretedUnits, scenes) depend solely on input analysis, style, aspectRatio,
 * and configuration—never on wall-clock time (`generatedAt` is metadata only).
 */
export function buildCreativeBrief(
  analysis: ClipAnalysisResult,
  interpretation: ContentInterpretation,
  options: CreativeDirectionOptions
): CreativeBrief {
  const styleId = options.styleId;
  const aspectRatio = options.aspectRatio || '9:16';
  const isSplitLayout = Boolean(options.isSplitLayout);
  const generatedAt = typeof options.generatedAt === 'number' ? options.generatedAt : Date.now();

  const familyPool: readonly CompositionFamilyId[] =
    styleId === 'editorial' ? EDITORIAL_FAMILIES : KINETIC_FAMILIES;
  const recentFamilies: CompositionFamilyId[] = [];
  const recentRegions: CreativeRegionId[] = [];

  const scenes: CreativeSceneBrief[] = interpretation.interpretedUnits.map((unit, idx) => {
    let bestFamily = familyPool[0];
    let bestScore = -Infinity;
    let bestRegion: CreativeRegionId = unit.visualSnapshot.preferredRegion;
    let bestAlign: MotionAnchor['align'] = 'center';
    let bestRationale = 'default';

    for (const fam of familyPool) {
      const candidate = scoreFamilyForUnit(
        fam,
        unit,
        aspectRatio,
        recentFamilies,
        recentRegions
      );
      if (candidate.score > bestScore) {
        bestScore = candidate.score;
        bestFamily = fam;
        bestRegion = candidate.region;
        bestAlign = candidate.align;
        bestRationale = candidate.rationale;
      }
    }

    recentFamilies.push(bestFamily);
    if (recentFamilies.length > 3) recentFamilies.shift();
    recentRegions.push(bestRegion);
    if (recentRegions.length > 3) recentRegions.shift();

    const scaleIntent: CreativeSceneBrief['scaleIntent'] =
      unit.narrativeRole === 'main_message' || unit.narrativeRole === 'proof_metric'
        ? styleId === 'kinetic'
          ? 'explosive'
          : 'commanding'
        : unit.narrativeRole === 'contrast'
        ? 'commanding'
        : unit.narrativeRole === 'context'
        ? 'balanced'
        : 'restrained';

    const enterType: MotionEnterType =
      styleId === 'editorial'
        ? unit.narrativeRole === 'main_message' || unit.visualSnapshot.hasSceneCutAtStart
          ? 'slide_up'
          : 'fade_drift'
        : unit.narrativeRole === 'contrast' || unit.narrativeRole === 'proof_metric' || unit.audioIntensity.peakEnergy >= 0.72
        ? 'spring_pop'
        : 'word_reveal';

    const exitType: MotionExitType =
      styleId === 'editorial'
        ? 'fade'
        : unit.audioIntensity.peakEnergy >= 0.72
        ? 'cut'
        : 'slide_down';

    return {
      sceneId: `a3_scene_${idx}`,
      unitId: unit.unitId,
      index: idx,
      start: unit.start,
      end: unit.end,
      narrativeRole: unit.narrativeRole,
      targetFamily: bestFamily,
      targetRegion: bestRegion,
      targetAlign: bestAlign,
      scaleIntent,
      motionIntent: {
        enterType,
        exitType,
        pacing:
          styleId === 'editorial'
            ? 'deliberate'
            : unit.audioIntensity.peakEnergy >= 0.72
            ? 'beat_cut'
            : 'snappy',
        allowAccentPill: styleId === 'kinetic' && (unit.narrativeRole === 'contrast' || unit.narrativeRole === 'proof_metric'),
        allowMicroRotation: styleId === 'kinetic' && unit.narrativeRole !== 'supporting',
      },
      rationale: `${unit.narrativeRole}: ${bestRationale} (region=${bestRegion}, align=${bestAlign})`,
      confidence: unit.confidence,
      provenance: unit.provenance,
    };
  });

  const avgLum =
    analysis.visual.backgroundFrames.length > 0
      ? analysis.visual.backgroundFrames.reduce((s, f) => s + f.meanLuminance, 0) /
        analysis.visual.backgroundFrames.length
      : 0.25;
  const isDark = avgLum < 0.56;

  return {
    schemaVersion: 1,
    creativeEngineVersion: 'a3.v1',
    generatedAt,
    clipId: analysis.clipId,
    trimRange: analysis.trimRange,
    styleId,
    aspectRatio,
    isSplitLayout,
    coreMessage: interpretation.coreMessage,
    narrativeStructure: {
      arcPattern: interpretation.arcPattern,
      sceneCount: scenes.length,
      dominantPacing: styleId === 'editorial' ? 'deliberate' : 'energetic',
    },
    typographyDirection:
      styleId === 'editorial'
        ? {
            primaryFontRole: 'serif_italic',
            secondaryFontRole: 'sans',
            targetHeroSupportRatio: 2.1,
            caseStrategy: 'lowercase serif_italic hero + tracked uppercase/lowercase sans support',
          }
        : {
            primaryFontRole: 'display',
            secondaryFontRole: 'sans',
            targetHeroSupportRatio: 1.9,
            caseStrategy: 'uppercase display punches + sentence-case sans connectors',
          },
    colourDirection:
      styleId === 'editorial'
        ? {
            mood: isDark ? 'warm_dark' : 'bright_daylight',
            baseTextColor: isDark ? '#F4F1EA' : '#18181B',
            supportTextColor: isDark ? '#D6D1C4' : '#3F3F46',
            accentColor: isDark ? '#E7C873' : '#854D0E',
          }
        : {
            mood: 'high_contrast',
            baseTextColor: isDark ? '#FFFFFF' : '#09090B',
            supportTextColor: isDark ? '#E2E8F0' : '#27272A',
            accentColor: '#FACC15',
            pillBgColor: '#FACC15',
            pillTextColor: '#09090B',
          },
    motionDirection:
      styleId === 'editorial'
        ? {
            styleIdentity: 'editorial',
            primaryEnterTypes: ['fade_drift', 'slide_up'],
            primaryExitTypes: ['fade'],
            allowRotation: false,
            allowSpringOvershoot: false,
          }
        : {
            styleIdentity: 'kinetic',
            primaryEnterTypes: ['spring_pop', 'word_reveal', 'slide_up'],
            primaryExitTypes: ['cut', 'slide_down'],
            allowRotation: true,
            allowSpringOvershoot: true,
          },
    subjectConstraints: {
      faceDetectionAvailable: analysis.visual.subjects.capabilities.faceDetection === 'available',
      personDetectionAvailable: false,
      foregroundSegmentationAvailable: false,
      excludedRegions: [],
    },
    validationRequirements: {
      minHeroSupportRatio: 1.45,
      minContrastHero: 3.0,
      minContrastSupport: 4.5,
      maxSimultaneousElements: styleId === 'editorial' ? 3 : 4,
      forbidFaceObstruction: true,
    },
    interpretedUnits: interpretation.interpretedUnits,
    scenes,
    limitations: interpretation.limitations,
  };
}

export class HybridCreativeDirector {
  private coordinator: AnalysisJobCoordinator;
  private clipAnalyzer: ClipAnalyzer;

  constructor(options?: { coordinator?: AnalysisJobCoordinator; clipAnalyzer?: ClipAnalyzer }) {
    this.coordinator = options?.coordinator ?? new AnalysisJobCoordinator();
    this.clipAnalyzer = options?.clipAnalyzer ?? new ClipAnalyzer({ coordinator: this.coordinator });
  }

  public cancel(contextKey: string = 'creative_direction', reason?: string): boolean {
    return this.coordinator.cancelContext(contextKey, reason);
  }

  public async directFromAnalysis(
    analysis: ClipAnalysisResult,
    options: CreativeDirectionOptions
  ): Promise<GuardedJobOutcome<CreativeDirectorResult>> {
    const contextKey = options.contextKey || 'creative_direction';
    const token = this.coordinator.startJob(
      contextKey,
      `${analysis.clipId}:${options.styleId}:${options.aspectRatio || '9:16'}`
    );

    return token.runGuarded((activeToken) => {
      activeToken.throwIfCancelled();
      const interpretation = interpretClipContent(analysis, {
        aspectRatio: options.aspectRatio,
        isSplitLayout: options.isSplitLayout,
      });
      activeToken.throwIfCancelled();

      const brief = buildCreativeBrief(analysis, interpretation, options);
      const briefCheck = validateCreativeBrief(brief);
      if (!briefCheck.valid) {
        throw new Error(`Invalid CreativeBrief: ${briefCheck.errors.join('; ')}`);
      }
      activeToken.throwIfCancelled();

      const genAt = typeof options.generatedAt === 'number' ? options.generatedAt : brief.generatedAt;
      const { brief: finalBrief, composition, validation } = validateAndReplanWithCap(
        brief,
        (b) => buildRawCompositionFromBrief(b, genAt),
        {
          measureTextWidth: options.measureTextWidth,
          canvasContext: options.canvasContext,
        }
      );

      return { brief: finalBrief, composition, validation };
    });
  }

  public async directClip(
    clipInput: ClipAnalysisInput,
    options: CreativeDirectionOptions
  ): Promise<GuardedJobOutcome<CreativeDirectorResult>> {
    const analysisOutcome = await this.clipAnalyzer.analyzeClip({
      ...clipInput,
      aspectRatio: options.aspectRatio ?? clipInput.aspectRatio,
      isSplitLayout: options.isSplitLayout ?? clipInput.isSplitLayout,
      contextKey: options.contextKey ? `${options.contextKey}:analysis` : 'creative_direction:analysis',
    });

    if (analysisOutcome.status === 'cancelled') {
      return {
        status: 'cancelled',
        jobId: analysisOutcome.jobId,
        generation: analysisOutcome.generation,
        reason: analysisOutcome.reason,
      };
    }
    if (analysisOutcome.status === 'failed') {
      return {
        status: 'failed',
        jobId: analysisOutcome.jobId,
        generation: analysisOutcome.generation,
        error: analysisOutcome.error,
      };
    }

    return this.directFromAnalysis(analysisOutcome.value, options);
  }
}
