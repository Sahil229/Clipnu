/**
 * Clipki Automatic Motion Text Engine — Deterministic Speech Intelligence (G1-A)
 *
 * Analyses existing Whisper word-level timestamps locally (zero LLM, zero APIs)
 * to extract emphasis scores, prosodic phrase boundaries, and coherent
 * composition units that group related phrases without chaotic transitions.
 */

import { AiCaptionsData, TimedWord } from '../shared/types';

export type PunctuationStrength = 'none' | 'clause' | 'strong';
export type CompositionTransitionReason =
  | 'initial'
  | 'long_pause'
  | 'sentence_boundary'
  | 'continuity_budget';

export interface AnalyzedWord {
  index: number;
  word: string;
  cleanWord: string;
  start: number;
  end: number;
  duration: number;
  gapBefore: number;
  gapAfter: number;
  punctuation: PunctuationStrength;
  isStopword: boolean;
  isNumericOrMetric: boolean;
  isNegationOrContrast: boolean;
  cadenceRatio: number;
  emphasisScore: number; // 0.0 to 1.0
  suggestedRole: 'hero' | 'support';
}

export interface SpeechPhrase {
  id: string;
  index: number;
  text: string;
  start: number;
  end: number;
  words: AnalyzedWord[];
  endsWithPunctuation: PunctuationStrength;
  pauseAfter: number;
}

export interface SpeechCompositionUnit {
  id: string;
  index: number;
  start: number;
  end: number;
  phrases: SpeechPhrase[];
  words: AnalyzedWord[];
  heroWords: AnalyzedWord[];
  supportingWords: AnalyzedWord[];
  transitionReason: CompositionTransitionReason;
  energyScore: number; // 0.0 to 1.0
}

export interface SpeechAnalysisResult {
  words: AnalyzedWord[];
  phrases: SpeechPhrase[];
  compositionUnits: SpeechCompositionUnit[];
  medianWordDuration: number;
  totalSpeechDuration: number;
}

export interface SpeechAnalysisOptions {
  phrasePauseThresholdSec?: number;
  longPauseTransitionSec?: number;
  sentenceBreakPauseSec?: number;
  maxWordsPerUnit?: number;
  maxPhrasesPerUnit?: number;
  maxUnitDurationSec?: number;
  heroThreshold?: number;
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'as', 'at', 'by',
  'for', 'from', 'in', 'into', 'of', 'on', 'to', 'with', 'is', 'are', 'was',
  'were', 'be', 'been', 'being', 'am', 'do', 'does', 'did', 'have', 'has',
  'had', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her',
  'us', 'them', 'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that',
  'these', 'those', 'what', 'which', 'who', 'whom', 'how', 'when', 'where',
  'just', 'really', 'very', 'like', 'um', 'uh',
]);

const NEGATION_OR_CONTRAST_WORDS = new Set([
  'no', 'not', 'never', 'nothing', 'none', 'stop', 'dont', "don't", 'cant',
  "can't", 'wont', "won't", 'without', 'instead', 'actually', 'only', 'every',
  'always', 'secret', 'mistake', 'worst', 'best', 'first', 'most', 'truth',
]);

const STRONG_PUNCT_RE = /(?:[.!?।॥。！？])+["'”’)\]]*$/u;
const CLAUSE_PUNCT_RE = /(?:[,;:—–\-、，；：])+["'”’)\]]*$/u;

function classifyPunctuation(word: string): PunctuationStrength {
  if (STRONG_PUNCT_RE.test(word)) return 'strong';
  if (CLAUSE_PUNCT_RE.test(word)) return 'clause';
  return 'none';
}

function cleanToken(word: string): string {
  // Preserve Unicode letters, combining marks (e.g. Devanagari matras), and numbers
  return word
    .toLowerCase()
    .replace(/^[^\p{L}\p{M}\p{N}']+|[^\p{L}\p{M}\p{N}']+$/gu, '')
    .replace(/^'+|'+$/g, '');
}

function extractNormalizedWords(aiCaptions: AiCaptionsData | null | undefined): TimedWord[] {
  if (!aiCaptions || !Array.isArray(aiCaptions.segments) || aiCaptions.segments.length === 0) {
    return [];
  }

  const raw: TimedWord[] = [];
  for (const seg of aiCaptions.segments) {
    if (!seg) continue;
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      for (const w of seg.words) {
        if (!w || typeof w.word !== 'string') continue;
        const trimmed = w.word.trim();
        if (!trimmed) continue;
        if (!Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
        const start = Math.max(0, w.start);
        const end = Math.max(start, w.end);
        raw.push({ word: trimmed, start, end });
      }
    } else if (
      typeof seg.text === 'string' &&
      seg.text.trim() &&
      Number.isFinite(seg.start) &&
      Number.isFinite(seg.end)
    ) {
      const start = Math.max(0, seg.start);
      const end = Math.max(start, seg.end);
      raw.push({ word: seg.text.trim(), start, end });
    }
  }

  // Enforce monotonic ordering without mutating source objects
  for (let i = 1; i < raw.length; i++) {
    if (raw[i].start < raw[i - 1].end) {
      raw[i].start = raw[i - 1].end;
    }
    if (raw[i].end < raw[i].start) {
      raw[i].end = raw[i].start;
    }
  }

  return raw;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0.25;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  return Math.max(0.08, med);
}

/**
 * Analyses Whisper word timestamps into emphasis-scored words, prosodic phrases,
 * and grouped composition units. Pure and deterministic; never mutates input.
 */
export function analyzeSpeechForMotion(
  aiCaptions: AiCaptionsData | null | undefined,
  options?: SpeechAnalysisOptions
): SpeechAnalysisResult {
  const phrasePauseThresholdSec = options?.phrasePauseThresholdSec ?? 0.28;
  const longPauseTransitionSec = options?.longPauseTransitionSec ?? 0.65;
  const sentenceBreakPauseSec = options?.sentenceBreakPauseSec ?? 0.35;
  const maxWordsPerUnit = options?.maxWordsPerUnit ?? 9;
  const maxPhrasesPerUnit = options?.maxPhrasesPerUnit ?? 3;
  const maxUnitDurationSec = options?.maxUnitDurationSec ?? 4.0;
  const heroThreshold = options?.heroThreshold ?? 0.48;

  const normalizedWords = extractNormalizedWords(aiCaptions);
  if (normalizedWords.length === 0) {
    return {
      words: [],
      phrases: [],
      compositionUnits: [],
      medianWordDuration: 0,
      totalSpeechDuration: 0,
    };
  }

  const durations = normalizedWords.map((w) => Math.max(0.04, w.end - w.start));
  const medianWordDuration = computeMedian(durations);

  // 1. Score every word deterministically
  const analyzedWords: AnalyzedWord[] = normalizedWords.map((w, idx) => {
    const prev = idx > 0 ? normalizedWords[idx - 1] : null;
    const next = idx < normalizedWords.length - 1 ? normalizedWords[idx + 1] : null;
    const duration = Math.max(0.04, w.end - w.start);
    const gapBefore = prev ? Math.max(0, w.start - prev.end) : 0;
    const gapAfter = next ? Math.max(0, next.start - w.end) : 0;
    const punctuation = classifyPunctuation(w.word);
    const clean = cleanToken(w.word);
    const isStopword = STOPWORDS.has(clean);
    const isNumericOrMetric = /\p{N}/u.test(clean);
    const isNegationOrContrast = NEGATION_OR_CONTRAST_WORDS.has(clean);
    const cadenceRatio = duration / medianWordDuration;

    let score = 0.22;
    // Prosodic stretch & isolation
    score += Math.min(0.28, Math.max(0, (cadenceRatio - 0.9) * 0.22));
    if (gapBefore >= 0.22) score += Math.min(0.14, gapBefore * 0.25);
    if (gapAfter >= 0.22) score += Math.min(0.12, gapAfter * 0.2);

    // Lexical & structural signals
    if (clean.length >= 6) score += 0.14;
    else if (clean.length >= 4) score += 0.06;
    if (isNumericOrMetric) score += 0.22;
    if (isNegationOrContrast) score += 0.20;
    if (punctuation === 'strong') score += 0.12;
    if (isStopword && !isNegationOrContrast && !isNumericOrMetric) {
      score -= 0.26;
    }

    const emphasisScore = Math.max(0, Math.min(1, Number(score.toFixed(3))));
    const suggestedRole: 'hero' | 'support' =
      emphasisScore >= heroThreshold && !isStopword ? 'hero' : 'support';

    return {
      index: idx,
      word: w.word,
      cleanWord: clean,
      start: w.start,
      end: w.end,
      duration,
      gapBefore,
      gapAfter,
      punctuation,
      isStopword,
      isNumericOrMetric,
      isNegationOrContrast,
      cadenceRatio: Number(cadenceRatio.toFixed(3)),
      emphasisScore,
      suggestedRole,
    };
  });

  // 2. Group words into prosodic phrases
  const phrases: SpeechPhrase[] = [];
  let phraseBucket: AnalyzedWord[] = [];

  const flushPhrase = () => {
    if (phraseBucket.length === 0) return;
    const last = phraseBucket[phraseBucket.length - 1];
    phrases.push({
      id: `phrase_${phrases.length}`,
      index: phrases.length,
      text: phraseBucket.map((w) => w.word).join(' '),
      start: phraseBucket[0].start,
      end: last.end,
      words: phraseBucket,
      endsWithPunctuation: last.punctuation,
      pauseAfter: last.gapAfter,
    });
    phraseBucket = [];
  };

  for (let i = 0; i < analyzedWords.length; i++) {
    const w = analyzedWords[i];
    if (
      phraseBucket.length > 0 &&
      (w.gapBefore >= phrasePauseThresholdSec || phraseBucket.length >= 5)
    ) {
      flushPhrase();
    }
    phraseBucket.push(w);
    if (w.punctuation === 'strong' || (w.punctuation === 'clause' && phraseBucket.length >= 2)) {
      flushPhrase();
    }
  }
  flushPhrase();

  // 3. Group related phrases into coherent composition units (avoiding chaotic cuts)
  const compositionUnits: SpeechCompositionUnit[] = [];
  let unitPhrases: SpeechPhrase[] = [];
  let currentReason: CompositionTransitionReason = 'initial';

  const flushUnit = () => {
    if (unitPhrases.length === 0) return;
    const unitWords = unitPhrases.flatMap((p) => p.words);
    const candidates = unitWords
      .filter((w) => !w.isStopword && w.emphasisScore >= heroThreshold)
      .sort((a, b) => b.emphasisScore - a.emphasisScore || a.index - b.index);

    const maxHeroes = unitWords.length >= 6 ? 2 : 1;
    const heroSet = new Set(candidates.slice(0, maxHeroes).map((w) => w.index));
    const heroWords = unitWords.filter((w) => heroSet.has(w.index));
    const supportingWords = unitWords.filter((w) => !heroSet.has(w.index));

    const avgEmphasis =
      unitWords.reduce((sum, w) => sum + w.emphasisScore, 0) / Math.max(1, unitWords.length);
    const peakEmphasis = unitWords.reduce((m, w) => Math.max(m, w.emphasisScore), 0);
    const energyScore = Number(Math.min(1, avgEmphasis * 0.55 + peakEmphasis * 0.45).toFixed(3));

    compositionUnits.push({
      id: `unit_${compositionUnits.length}`,
      index: compositionUnits.length,
      start: unitPhrases[0].start,
      end: unitPhrases[unitPhrases.length - 1].end,
      phrases: unitPhrases,
      words: unitWords,
      heroWords,
      supportingWords,
      transitionReason: currentReason,
      energyScore,
    });
    unitPhrases = [];
  };

  for (let pIdx = 0; pIdx < phrases.length; pIdx++) {
    const phrase = phrases[pIdx];
    if (unitPhrases.length === 0) {
      unitPhrases.push(phrase);
      continue;
    }

    const prevPhrase = unitPhrases[unitPhrases.length - 1];
    const gapBetweenPhrases = Math.max(0, phrase.start - prevPhrase.end);
    const currentUnitWords = unitPhrases.reduce((s, p) => s + p.words.length, 0);
    const projectedWords = currentUnitWords + phrase.words.length;
    const projectedDuration = phrase.end - unitPhrases[0].start;

    let nextReason: CompositionTransitionReason | null = null;
    if (gapBetweenPhrases >= longPauseTransitionSec) {
      nextReason = 'long_pause';
    } else if (
      prevPhrase.endsWithPunctuation === 'strong' &&
      (gapBetweenPhrases >= sentenceBreakPauseSec || unitPhrases.length >= 2 || currentUnitWords >= 5)
    ) {
      nextReason = 'sentence_boundary';
    } else if (
      unitPhrases.length >= maxPhrasesPerUnit ||
      projectedWords > maxWordsPerUnit ||
      projectedDuration > maxUnitDurationSec
    ) {
      nextReason = 'continuity_budget';
    }

    if (nextReason) {
      flushUnit();
      currentReason = nextReason;
    }
    unitPhrases.push(phrase);
  }
  flushUnit();

  const totalSpeechDuration =
    analyzedWords[analyzedWords.length - 1].end - analyzedWords[0].start;

  return {
    words: analyzedWords,
    phrases,
    compositionUnits,
    medianWordDuration: Number(medianWordDuration.toFixed(3)),
    totalSpeechDuration: Number(Math.max(0, totalSpeechDuration).toFixed(3)),
  };
}
