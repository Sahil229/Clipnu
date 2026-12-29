/**
 * Clipki AI Creative Engine — Content Interpreter (Milestone A3)
 *
 * Consumes A2 ClipAnalysisResult to interpret narrative progression, contrast/pivot
 * beats, proof metrics, main message vs. supporting context, and hero concepts
 * while preserving source timestamps and honest heuristic provenance/confidence.
 */

import { AspectRatioOption } from '../shared/types';
import {
  BackgroundFrameObservation,
  ClipAnalysisResult,
  ObservationProvenance,
  SpeechPhraseInsight,
} from '../shared/clipAnalysis';
import {
  CreativeNarrativeRole,
  CreativeRegionId,
  InterpretedHeroCandidate,
  InterpretedSceneUnit,
  InterpretedSupportCandidate,
} from '../shared/creativeBrief';
import { AnalyzedWord, SpeechCompositionUnit } from './speechIntelligence';
import { FaceRegionBox, scoreCandidateRegions } from './subjectAwareness';

export interface ContentInterpretation {
  interpretedUnits: InterpretedSceneUnit[];
  coreMessage: {
    summary: string;
    heroConcept: string;
    sourceWordIndices: number[];
    confidence: number;
    provenance: ObservationProvenance;
  };
  arcPattern: 'setup_contrast_payoff' | 'hook_proof_close' | 'sequential_build' | 'single_beat';
  limitations: string[];
}

const CONTRAST_LEAD_RE = /^(but|however|yet|instead|actually|except|still|though|meanwhile)\b/i;
const CONTRAST_PHRASE_RE = /\b(but|however|instead|actually|nobody tells you|truth is|real reason|never|stop|don't|can't|won't|without|mistake|problem is)\b/i;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getVisualSnapshotForWindow(
  analysis: ClipAnalysisResult,
  start: number,
  end: number,
  aspectRatio: AspectRatioOption,
  isSplitLayout: boolean
): InterpretedSceneUnit['visualSnapshot'] {
  const frames: BackgroundFrameObservation[] = analysis.visual.backgroundFrames.filter(
    (f) => f.timestamp >= start - 0.5 && f.timestamp <= end + 0.5
  );
  const refFrames = frames.length > 0 ? frames : analysis.visual.backgroundFrames;

  const meanLuminance =
    refFrames.length > 0
      ? refFrames.reduce((s, f) => s + f.meanLuminance, 0) / refFrames.length
      : 0.25;
  const p10Luminance =
    refFrames.length > 0
      ? refFrames.reduce((s, f) => s + f.p10Luminance, 0) / refFrames.length
      : 0.15;
  const p90Luminance =
    refFrames.length > 0
      ? refFrames.reduce((s, f) => s + f.p90Luminance, 0) / refFrames.length
      : 0.35;
  const complexityScore =
    refFrames.length > 0
      ? refFrames.reduce((s, f) => s + f.edgeComplexity, 0) / refFrames.length
      : 0.3;
  const negativeSpaceScore =
    refFrames.length > 0
      ? refFrames.reduce((s, f) => s + f.negativeSpaceScore, 0) / refFrames.length
      : 0.6;

  const hasSceneCutAtStart = analysis.visual.sceneCuts.some(
    (c) => Math.abs(c.timestamp - start) <= 0.65
  );

  const activeFaceBoxes: FaceRegionBox[] = analysis.visual.subjects.faceTracks
    .filter((tr) => tr.end >= start - 0.25 && tr.start <= end + 0.25)
    .map((tr) => tr.unionBox);

  const regionScores = scoreCandidateRegions(
    {
      faceBoxes: activeFaceBoxes,
      capabilities: {
        faceDetectionAvailable: analysis.visual.subjects.capabilities.faceDetection === 'available',
        personDetectionAvailable: false,
        foregroundSegmentationAvailable: false,
      },
    },
    aspectRatio,
    isSplitLayout
  );

  // Boost score by quadrant negative space if background frames exist
  let preferredRegion: CreativeRegionId = regionScores[0]?.regionId ?? 'lower';
  if (refFrames.length > 0 && regionScores.length > 0) {
    let bestCombined = -Infinity;
    for (const rs of regionScores) {
      const qScores = refFrames
        .map((f) => f.quadrants.find((q) => q.regionId === rs.regionId)?.negativeSpaceScore ?? 0.5);
      const avgNeg = qScores.reduce((s, v) => s + v, 0) / Math.max(1, qScores.length);
      const combined = rs.score + avgNeg * 14;
      if (combined > bestCombined) {
        bestCombined = combined;
        preferredRegion = rs.regionId;
      }
    }
  }

  return {
    meanLuminance: Number(meanLuminance.toFixed(4)),
    p10Luminance: Number(p10Luminance.toFixed(4)),
    p90Luminance: Number(p90Luminance.toFixed(4)),
    polarity: meanLuminance < 0.56 ? 'dark' : 'light',
    complexityScore: Number(complexityScore.toFixed(4)),
    negativeSpaceScore: Number(negativeSpaceScore.toFixed(4)),
    hasSceneCutAtStart,
    activeFaceBoxes,
    preferredRegion,
  };
}

/**
 * Selects a hero concept (1–2 contiguous high-salience words) strictly from the unit's words.
 */
function extractHeroAndSupport(
  unit: SpeechCompositionUnit,
  role: CreativeNarrativeRole
): { heroCandidate: InterpretedHeroCandidate; supportCandidate: InterpretedSupportCandidate } {
  const words = unit.words;
  if (words.length === 0) {
    return {
      heroCandidate: { text: '', sourceWordIndices: [], emphasisScore: 0, reason: 'empty_unit' },
      supportCandidate: {
        beforeHeroText: '',
        beforeWordIndices: [],
        afterHeroText: '',
        afterWordIndices: [],
      },
    };
  }

  // Prefer numeric/metric or highest-emphasis non-stopword
  const nonStop = words.filter((w) => !w.isStopword || w.isNegationOrContrast || w.isNumericOrMetric);
  const pool = nonStop.length > 0 ? nonStop : words;
  const sorted = [...pool].sort((a, b) => {
    const aScore = a.emphasisScore + (a.isNumericOrMetric ? 0.12 : 0) + (a.index === words[words.length - 1].index ? 0.05 : 0);
    const bScore = b.emphasisScore + (b.isNumericOrMetric ? 0.12 : 0) + (b.index === words[words.length - 1].index ? 0.05 : 0);
    return bScore - aScore || b.index - a.index;
  });

  const anchorWord = sorted[0];
  const anchorPos = words.findIndex((w) => w.index === anchorWord.index);
  let selectedWords: AnalyzedWord[] = [anchorWord];
  let reason = anchorWord.isNumericOrMetric
    ? 'numeric_proof_token'
    : anchorWord.isNegationOrContrast
    ? 'contrast_or_negation_token'
    : 'peak_emphasis_token';

  // Form a tight 2-word hero concept if an adjacent non-stopword reinforces the anchor (e.g. "first customer")
  if (anchorPos > 0) {
    const prev = words[anchorPos - 1];
    if (
      !prev.isStopword &&
      (prev.emphasisScore >= 0.42 || prev.isNumericOrMetric || prev.isNegationOrContrast) &&
      prev.cleanWord.length + anchorWord.cleanWord.length <= 16 &&
      words.length >= 4
    ) {
      selectedWords = [prev, anchorWord];
      reason = 'collocated_two_word_concept';
    }
  } else if (anchorPos >= 0 && anchorPos + 1 < words.length) {
    const next = words[anchorPos + 1];
    if (
      !next.isStopword &&
      (next.emphasisScore >= 0.45 || next.isNumericOrMetric) &&
      anchorWord.cleanWord.length + next.cleanWord.length <= 16 &&
      words.length >= 4
    ) {
      selectedWords = [anchorWord, next];
      reason = 'collocated_two_word_concept';
    }
  }

  const firstHeroPos = words.findIndex((w) => w.index === selectedWords[0].index);
  const lastHeroPos = words.findIndex((w) => w.index === selectedWords[selectedWords.length - 1].index);
  const before = words.slice(0, Math.max(0, firstHeroPos));
  const after = words.slice(lastHeroPos + 1);

  const heroText = selectedWords.map((w) => w.word).join(' ');
  const avgEmphasis =
    selectedWords.reduce((s, w) => s + w.emphasisScore, 0) / selectedWords.length;

  let eyebrowLabel: string | undefined;
  if (role === 'contrast' && before.length > 0 && before.length <= 4) {
    eyebrowLabel = before.map((w) => w.word).join(' ');
  } else if (role === 'proof_metric' && words.length >= 3) {
    eyebrowLabel = before.length > 0 ? before.map((w) => w.word).join(' ') : undefined;
  }

  return {
    heroCandidate: {
      text: heroText,
      sourceWordIndices: selectedWords.map((w) => w.index),
      emphasisScore: Number(avgEmphasis.toFixed(3)),
      reason,
    },
    supportCandidate: {
      beforeHeroText: before.map((w) => w.word).join(' '),
      beforeWordIndices: before.map((w) => w.index),
      afterHeroText: after.map((w) => w.word).join(' '),
      afterWordIndices: after.map((w) => w.index),
      eyebrowLabel,
    },
  };
}

function classifyUnitRole(
  unit: SpeechCompositionUnit,
  idx: number,
  total: number,
  matchingInsights: SpeechPhraseInsight[],
  seenContrast: boolean,
  maxImportanceIdx: number
): CreativeNarrativeRole {
  const unitText = unit.words.map((w) => w.word).join(' ');
  const hasContrast =
    CONTRAST_LEAD_RE.test(unitText.trim()) ||
    CONTRAST_PHRASE_RE.test(unitText) ||
    matchingInsights.some((p) => p.heuristicSignals.hasContrastCue);
  const hasNumeric =
    unit.words.some((w) => w.isNumericOrMetric) ||
    matchingInsights.some((p) => p.heuristicSignals.hasNumericProofCue);

  if (total === 1) {
    return hasNumeric ? 'proof_metric' : hasContrast ? 'contrast' : 'main_message';
  }
  if (hasNumeric && !CONTRAST_LEAD_RE.test(unitText.trim())) {
    return 'proof_metric';
  }
  if (hasContrast && idx > 0 && !seenContrast) {
    return 'contrast';
  }
  if (idx === maxImportanceIdx || (seenContrast && idx === total - 1 && unit.energyScore >= 0.4)) {
    return 'main_message';
  }
  if (idx === 0) {
    return 'context';
  }
  if (idx === total - 1) {
    return 'closing';
  }
  if (hasContrast) {
    return 'contrast';
  }
  return 'supporting';
}

export function interpretClipContent(
  analysis: ClipAnalysisResult,
  options?: { aspectRatio?: AspectRatioOption; isSplitLayout?: boolean }
): ContentInterpretation {
  const aspectRatio = options?.aspectRatio || '9:16';
  const isSplitLayout = Boolean(options?.isSplitLayout);
  const units = analysis.audioSpeech.compositionUnits;

  if (!analysis.audioSpeech.hasSpeech || units.length === 0) {
    return {
      interpretedUnits: [],
      coreMessage: {
        summary: '',
        heroConcept: '',
        sourceWordIndices: [],
        confidence: 0,
        provenance: 'unavailable',
      },
      arcPattern: 'single_beat',
      limitations: [...analysis.limitations, 'No spoken transcript units available for content interpretation.'],
    };
  }

  // Compute per-unit importance first so we can identify the primary main_message
  const unitMetrics = units.map((unit, idx) => {
    const matchingInsights = analysis.audioSpeech.phrases.filter(
      (pi) => pi.phrase.end >= unit.start - 0.05 && pi.phrase.start <= unit.end + 0.05
    );
    const meanEnergy =
      matchingInsights.length > 0
        ? matchingInsights.reduce((s, p) => s + p.meanEnergy, 0) / matchingInsights.length
        : 0.5;
    const peakEnergy =
      matchingInsights.length > 0
        ? matchingInsights.reduce((m, p) => Math.max(m, p.peakEnergy), 0)
        : 0.5;
    const maxPhraseImp =
      matchingInsights.length > 0
        ? matchingInsights.reduce((m, p) => Math.max(m, p.importanceScore), 0)
        : unit.energyScore;
    const unitDur = Math.max(0.1, unit.end - unit.start);
    const speechRateWps = Number((unit.words.length / unitDur).toFixed(2));
    const prevUnit = idx > 0 ? units[idx - 1] : null;
    const nextUnit = idx < units.length - 1 ? units[idx + 1] : null;
    const pauseBefore = prevUnit ? Math.max(0, unit.start - prevUnit.end) : 0;
    const pauseAfter = nextUnit ? Math.max(0, nextUnit.start - unit.end) : 0;

    // Slight boost for post-opening / payoff positions
    const positionBoost = idx > 0 && idx === units.length - 1 ? 0.08 : 0;
    const importanceScore = Number(
      clamp(maxPhraseImp * 0.65 + unit.energyScore * 0.25 + positionBoost, 0, 1).toFixed(3)
    );

    return {
      unit,
      matchingInsights,
      meanEnergy: Number(meanEnergy.toFixed(3)),
      peakEnergy: Number(peakEnergy.toFixed(3)),
      speechRateWps,
      pauseBefore: Number(pauseBefore.toFixed(3)),
      pauseAfter: Number(pauseAfter.toFixed(3)),
      importanceScore,
    };
  });

  let maxImportanceIdx = 0;
  for (let i = 1; i < unitMetrics.length; i++) {
    if (unitMetrics[i].importanceScore > unitMetrics[maxImportanceIdx].importanceScore) {
      maxImportanceIdx = i;
    }
  }

  let seenContrast = false;
  const interpretedUnits: InterpretedSceneUnit[] = unitMetrics.map((m, idx) => {
    const role = classifyUnitRole(
      m.unit,
      idx,
      unitMetrics.length,
      m.matchingInsights,
      seenContrast,
      maxImportanceIdx
    );
    if (role === 'contrast') seenContrast = true;

    const { heroCandidate, supportCandidate } = extractHeroAndSupport(m.unit, role);
    const visualSnapshot = getVisualSnapshotForWindow(
      analysis,
      m.unit.start,
      m.unit.end,
      aspectRatio,
      isSplitLayout
    );

    const confidence = Number(
      clamp(0.5 + m.importanceScore * 0.25 + (role === 'contrast' || role === 'proof_metric' ? 0.1 : 0), 0.45, 0.85).toFixed(3)
    );

    return {
      unitId: m.unit.id,
      index: idx,
      start: m.unit.start,
      end: m.unit.end,
      rawText: m.unit.words.map((w) => w.word).join(' '),
      sourcePhraseIds: m.unit.phrases.map((p) => p.id),
      sourceWordIndices: m.unit.words.map((w) => w.index),
      narrativeRole: role,
      importanceScore: m.importanceScore,
      confidence,
      provenance: 'heuristic',
      heroCandidate,
      supportCandidate,
      audioIntensity: {
        meanEnergy: m.meanEnergy,
        peakEnergy: m.peakEnergy,
        speechRateWps: m.speechRateWps,
        pauseBefore: m.pauseBefore,
        pauseAfter: m.pauseAfter,
      },
      visualSnapshot,
    };
  });

  const primaryUnit =
    interpretedUnits.find((u) => u.narrativeRole === 'main_message') ??
    interpretedUnits[maxImportanceIdx];

  const hasContrast = interpretedUnits.some((u) => u.narrativeRole === 'contrast');
  const hasProof = interpretedUnits.some((u) => u.narrativeRole === 'proof_metric');
  const arcPattern: ContentInterpretation['arcPattern'] =
    interpretedUnits.length === 1
      ? 'single_beat'
      : hasContrast
      ? 'setup_contrast_payoff'
      : hasProof
      ? 'hook_proof_close'
      : 'sequential_build';

  return {
    interpretedUnits,
    coreMessage: {
      summary: primaryUnit.rawText,
      heroConcept: primaryUnit.heroCandidate.text,
      sourceWordIndices: primaryUnit.heroCandidate.sourceWordIndices,
      confidence: primaryUnit.confidence,
      provenance: 'heuristic',
    },
    arcPattern,
    limitations: [
      ...analysis.limitations,
      'Narrative roles and hero concepts are derived from deterministic lexical/prosodic heuristics, not a semantic LLM.',
    ],
  };
}
