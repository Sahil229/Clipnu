/**
 * Clipki Moment Finder — Hybrid Transcript + Audio Discovery & Ranking Engine (M1)
 *
 * Pure TypeScript engine that analyses timestamped transcript segments (1–2h+)
 * and optional real audio energy windows to surface up to 10 diverse, explainable
 * clip-worthy moments. Never invents audio signals from text.
 */

import { TranscriptSegment } from '../content/transcriptExtractor';
import { AudioEnergyWindow } from '../shared/clipAnalysis';
import { AiCaptionsData, TimedCaptionSegment, TimedWord } from '../shared/types';
import { computeAudioEnergyCurve } from './audioSpeechAnalyzer';
import { AnalysisJobToken } from './jobCancellation';
import { AnalyzedWord, analyzeSpeechForMotion } from './speechIntelligence';

export type MomentQualityTier = 'strong' | 'possible' | 'best_available';

export interface MomentCandidate {
  start: number;
  end: number;
  title: string;
  reason: string;
  score: number;
  signalTags: string[];
  qualityTier?: MomentQualityTier;
}

export interface MomentFinderOptions {
  maxMoments?: number; // Hard maximum (default: 10, never a target)
  minScore?: number; // Minimum quality score threshold (default: 0.48)
  minWindowSec?: number; // Default: 20
  maxWindowSec?: number; // Default: 45
  stepSec?: number; // Default: 12
  minGapSec?: number; // Auto-scaled if omitted
  audioEnergyWindows?: AudioEnergyWindow[];
  pcm16k?: Float32Array;
  jobToken?: AnalysisJobToken;
}

export interface MomentFinderResult {
  moments: MomentCandidate[];
  candidateCount: number;
  usedAudioSignals: boolean;
  totalDurationSec: number;
}

const CONCLUSION_RE =
  /\b(that's why|the truth is|bottom line|in conclusion|to summarize|the secret|the key|lesson|remember this|most important)\b/i;
const STORY_TELLING_RE =
  /\b(remember when|one time|back in|turns out|suddenly|i realized|that's when|story time|believe it or not|lesson learned)\b/i;
const TEACHING_STEP_RE =
  /\b(step \d+|for example|here's how|make sure|pro tip|avoid this|rule of thumb|framework)\b/i;
const HINDI_DISCOURSE_RE =
  /(?:क्योंकि|लेकिन|इसलिए|मतलब|सबसे जरूरी|ध्यान देने|सीक्रेट|तरीका|रिजल्ट|गलती|फायदा|नुकसान|असल में|कहानी)/u;
const CONTRAST_SURPRISE_RE =
  /\b(but|however|actually|instead|never|nobody|everyone thinks|surprising|unexpected|mistake|wrong|plot twist|crazy|insane)\b/i;
const REACTION_TAG_RE =
  /(?:\[|\()(?:laughter|laughing|laughs|applause|cheering|cheers|cheer|gasp|crowd laughing|audience laughing|हंसी|हँसी|ठहाके|प्रशंसा|तालियाँ|तालियां|हौसला बढ़ाने की आवाज़|risas|risa|aplausos|ovación|vítores|웃음|박수|환호|笑|笑い|拍手|歓声|rires|applaudissements|lachen|applaus|risos|palmas)(?:\]|\))/iu;
const LAUGH_TEXT_RE = /(?:\b(?:haha+|hehe+|lmao|lol|jaja+|jajaja+|kkk+)\b|ㅋㅋ+|ㅎㅎ+|笑笑)/iu;
const SENTENCE_END_CHAR_RE = /[.!?।॥。！？]["'”’)\]]*$/u;
const INTRO_OUTRO_RE =
  /\b(welcome to|thanks for watching|thank you for watching|thanks for joining|thank you so much|an honor to be here|see you next time|before we wrap up|wrap this up|like and subscribe|hit the bell|in this video we|today we're going to)\b/i;
const PROMO_SPONSOR_RE =
  /\b(sponsored by|this episode is brought to you|promo code|discount code|check out the link|use code|subscribe to [a-z\s]+ by clicking|clicking the link above|link in the description|patreon)\b/i;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Converts TranscriptSegment[] to AiCaptionsData so we can reuse speechIntelligence.ts
 * without duplicating stopword/numeric/negation/emphasis logic.
 */
function transcriptToAiCaptions(segments: TranscriptSegment[]): AiCaptionsData {
  const timedSegments: TimedCaptionSegment[] = [];

  for (const seg of segments) {
    const clean = (seg.text || '').replace(/\s+/g, ' ').trim();
    if (!clean || !Number.isFinite(seg.start) || !Number.isFinite(seg.end) || seg.end <= seg.start) {
      continue;
    }
    const rawTokens = clean.split(' ').filter(Boolean);
    const dur = Math.max(0.1, seg.end - seg.start);
    const perTok = dur / Math.max(1, rawTokens.length);

    const words: TimedWord[] = rawTokens.map((tok, idx) => ({
      word: tok,
      start: Number((seg.start + idx * perTok).toFixed(3)),
      end: Number((seg.start + (idx + 1) * perTok).toFixed(3)),
    }));

    timedSegments.push({
      text: clean,
      start: seg.start,
      end: seg.end,
      words,
    });
  }

  return {
    segments: timedSegments,
    language: 'en',
    modelId: 'transcript',
    backendUsed: 'wasm',
    generatedAt: 0,
  };
}

function buildTitleFromSegments(segs: TranscriptSegment[]): string {
  // Prefer starting the title from a segment that begins cleanly (capitalized, not a trailing fragment)
  let startIdx = 0;
  for (let i = 0; i < Math.min(segs.length - 1, 2); i++) {
    const t = segs[i].text.replace(/\[[^\]]+\]/g, '').trim();
    const startsLowerOrConj = /^[a-z]/.test(t) || /^(and|but|so|or|because)\b/i.test(t);
    const nextT = segs[i + 1].text.replace(/\[[^\]]+\]/g, '').trim();
    if (startsLowerOrConj && /^[A-Z"']/.test(nextT) && nextT.split(/\s+/).length >= 4) {
      startIdx = i + 1;
      break;
    }
  }
  let joined = segs
    .slice(startIdx)
    .map((s) => s.text.trim())
    .join(' ')
    .replace(/\[[^\]]+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!joined) return 'Interesting moment';

  // If the joined text still opens mid-clause and has a clear sentence boundary early on,
  // advance to the start of the first complete sentence when enough words remain.
  const sentenceBreak = joined.slice(0, 80).match(/^[^.!?।॥。！？]*?[.!?।॥。！？]\s+([^\s].*)$/u);
  if (sentenceBreak) {
    const breakOffset = joined.indexOf(sentenceBreak[1]);
    if (breakOffset > 0) {
      const remainder = joined.slice(breakOffset).trim();
      if (remainder.split(/\s+/).length >= 5) {
        joined = remainder;
      }
    }
  }

  const words = joined.split(' ').slice(0, 8);
  const snippet = words.join(' ').replace(/[,;:\-]+$/, '');
  return words.length >= 8 ? `${snippet}…` : snippet;
}

/**
 * Builds an explainable human-readable reason string from the top detected signal tags.
 */
function formatReason(tags: string[]): string {
  if (tags.length === 0) return 'Strong spoken segment with clear delivery.';
  return tags.slice(0, 3).join(' · ');
}

/**
 * Discovers and ranks up to `maxMoments` (default 10) interesting, diverse moments
 * from timestamped transcript segments and optional real audio energy windows.
 */
export function findTopMoments(
  segments: TranscriptSegment[],
  options: MomentFinderOptions = {}
): MomentFinderResult {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { moments: [], candidateCount: 0, usedAudioSignals: false, totalDurationSec: 0 };
  }

  const validSegs = segments
    .filter((s) => s && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start && s.text.trim())
    .sort((a, b) => a.start - b.start);

  if (validSegs.length === 0) {
    return { moments: [], candidateCount: 0, usedAudioSignals: false, totalDurationSec: 0 };
  }

  const totalDurationSec = validSegs[validSegs.length - 1].end;
  const maxMoments = Math.max(1, Math.min(25, options.maxMoments ?? 10));
  const minWindowSec = options.minWindowSec ?? 20;
  const maxWindowSec = options.maxWindowSec ?? 45;
  const stepSec = options.stepSec ?? 12;
  const token = options.jobToken;

  token?.throwIfCancelled();

  // Reuse speechIntelligence.ts for lexical emphasis, stopwords, metrics, negations
  const aiCaptions = transcriptToAiCaptions(validSegs);
  const speech = analyzeSpeechForMotion(aiCaptions, {
    maxWordsPerUnit: 24,
    maxPhrasesPerUnit: 6,
    maxUnitDurationSec: maxWindowSec,
  });

  // Optional real audio energy curve (only when actual audio samples/windows are supplied)
  let audioWindows: AudioEnergyWindow[] = options.audioEnergyWindows ?? [];
  if (audioWindows.length === 0 && options.pcm16k && options.pcm16k.length > 0) {
    const curve = computeAudioEnergyCurve(
      options.pcm16k,
      { start: 0, end: totalDurationSec, duration: totalDurationSec },
      'source'
    );
    audioWindows = curve.windows;
  }
  const usedAudioSignals = audioWindows.length > 0;

  // Active-speech baseline WPM (excludes silence/gaps/outros from distorting globalWpm)
  const totalWords = speech.words.length;
  const activeSpeechSec = validSegs.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
  const globalWpm = activeSpeechSec > 1 ? (totalWords / activeSpeechSec) * 60 : 140;

  // Pre-index words by segment boundaries for O(N) sliding window evaluation
  const words = speech.words;
  const candidates: MomentCandidate[] = [];

  let segCursor = 0;
  let wordCursor = 0;
  let audioCursor = 0;
  const targetWindowSec = (minWindowSec + maxWindowSec) / 2;

  for (let winStart = validSegs[0].start; winStart < totalDurationSec - 4; winStart += stepSec) {
    token?.throwIfCancelled();

    // Advance cursors to winStart
    while (segCursor < validSegs.length && validSegs[segCursor].end <= winStart) segCursor++;
    while (wordCursor < words.length && words[wordCursor].end <= winStart) wordCursor++;
    while (audioCursor < audioWindows.length && audioWindows[audioCursor].end <= winStart) audioCursor++;

    if (segCursor >= validSegs.length) break;

    const alignedStart = validSegs[segCursor].start;
    const winEndLimit = alignedStart + maxWindowSec;

    const winSegs: TranscriptSegment[] = [];
    for (let s = segCursor; s < validSegs.length && validSegs[s].start < winEndLimit; s++) {
      winSegs.push(validSegs[s]);
      if (
        validSegs[s].end - alignedStart >= targetWindowSec &&
        SENTENCE_END_CHAR_RE.test(validSegs[s].text.trim())
      ) {
        break;
      }
    }

    if (winSegs.length === 0) continue;
    const winEnd = winSegs[winSegs.length - 1].end;
    const winDur = winEnd - alignedStart;
    if (winDur < Math.min(8, minWindowSec * 0.4)) continue;

    const winWords: AnalyzedWord[] = [];
    for (let w = wordCursor; w < words.length && words[w].start < winEnd; w++) {
      winWords.push(words[w]);
    }
    if (winWords.length < 4) continue;

    const fullText = winSegs.map((s) => s.text).join(' ');

    // --- A. Content-Interest Signals (Weighted Higher: 0.62) ---
    let contentWords = 0;
    let metricCount = 0;
    let contrastCount = 0;
    let emphasisSum = 0;
    for (const w of winWords) {
      if (!w.isStopword) contentWords++;
      if (w.isNumericOrMetric) metricCount++;
      if (w.isNegationOrContrast) contrastCount++;
      emphasisSum += w.emphasisScore;
    }

    const contentRatio = contentWords / winWords.length;
    const avgEmphasis = emphasisSum / winWords.length;
    const semanticScore = clamp01(contentRatio * 0.45 + avgEmphasis * 0.45 + Math.min(1, metricCount * 0.25) * 0.25);

    const hasQuestion = /[?？¿]/u.test(fullText);
    const hasAnswerAfterQuestion =
      hasQuestion &&
      winSegs.some(
        (s, idx) =>
          idx > 0 &&
          !/[?？]$/.test(s.text.trim()) &&
          (s.text.trim().split(/\s+/).length >= 4 || s.text.trim().length >= 16)
      );
    const qaScore = hasAnswerAfterQuestion ? 1.0 : hasQuestion ? 0.55 : 0;

    const hasConclusion = CONCLUSION_RE.test(fullText);
    const hasContrastSurprise = CONTRAST_SURPRISE_RE.test(fullText) || contrastCount >= 2;
    const hasGenreInsight =
      STORY_TELLING_RE.test(fullText) ||
      TEACHING_STEP_RE.test(fullText) ||
      HINDI_DISCOURSE_RE.test(fullText);
    let insightScore = clamp01(
      (hasConclusion ? 0.6 : 0) +
        (hasContrastSurprise ? 0.55 : 0) +
        (hasGenreInsight ? 0.35 : 0)
    );

    // Topic novelty vs preceding 60s words
    const prevStart = Math.max(0, alignedStart - 60);
    const prevVocab = new Set<string>();
    for (let w = Math.max(0, wordCursor - 180); w < wordCursor; w++) {
      if (words[w].start >= prevStart && !words[w].isStopword) {
        prevVocab.add(words[w].cleanWord);
      }
    }
    let novelTokens = 0;
    let totalContent = 0;
    for (const w of winWords) {
      if (!w.isStopword && w.cleanWord.length > 2) {
        totalContent++;
        if (!prevVocab.has(w.cleanWord)) novelTokens++;
      }
    }
    const noveltyScore = prevVocab.size > 5 && totalContent > 0 ? clamp01(novelTokens / totalContent) : 0.4;

    if (insightScore === 0 && hasAnswerAfterQuestion && (metricCount >= 2 || noveltyScore >= 0.7)) {
      // Language-independent structural insight for data-rich Q&A / educational segments
      insightScore = 0.35;
    }

    const contentInterest =
      semanticScore * 0.36 + qaScore * 0.26 + insightScore * 0.24 + noveltyScore * 0.14;

    // --- B. Engagement-Interest Signals (Weighted 0.38) ---
    const hasReactionTag = REACTION_TAG_RE.test(fullText) || LAUGH_TEXT_RE.test(fullText);
    const exclamations = (fullText.match(/[!！¡]/g) || []).length;
    const reactionScore = clamp01((hasReactionTag ? 0.85 : 0) + Math.min(0.45, exclamations * 0.22));

    const winSpeechSec = winSegs.reduce((sum, s) => sum + Math.max(0, s.end - s.start), 0);
    const winWpm = (winWords.length / Math.max(1, winSpeechSec)) * 60;
    const paceDeltaRatio = globalWpm > 0 ? Math.abs(winWpm - globalWpm) / globalWpm : 0;
    const paceScore = clamp01(paceDeltaRatio * 1.15);

    // Context turn-taking / segment density
    const segDensity = winSegs.length / Math.max(1, winDur / 5);
    const deliveryScore = clamp01(segDensity * 0.35 + (hasQuestion && exclamations > 0 ? 0.35 : 0));

    let audioEnergyScore = 0;
    if (usedAudioSignals) {
      let maxRms = 0;
      let minRms = Infinity;
      let count = 0;
      for (let a = audioCursor; a < audioWindows.length && audioWindows[a].start < winEnd; a++) {
        maxRms = Math.max(maxRms, audioWindows[a].rms);
        minRms = Math.min(minRms, audioWindows[a].rms);
        count++;
      }
      if (count > 0 && Number.isFinite(minRms)) {
        audioEnergyScore = clamp01((maxRms - minRms) * 2.5 + maxRms * 0.5);
      }
    }

    const engagementInterest = usedAudioSignals
      ? reactionScore * 0.42 + paceScore * 0.16 + deliveryScore * 0.20 + audioEnergyScore * 0.22
      : reactionScore * 0.54 + paceScore * 0.20 + deliveryScore * 0.26;

    // Penalize intro/outro chatter, sponsor/promo reads, and un-answered interviewer setups
    let falsePositivePenalty = 0;
    if (PROMO_SPONSOR_RE.test(fullText)) {
      falsePositivePenalty += 0.28;
    }
    const isNearEdge = alignedStart < 45 || winEnd > totalDurationSec - 45;
    if (INTRO_OUTRO_RE.test(fullText)) {
      falsePositivePenalty += isNearEdge ? 0.24 : 0.14;
    }
    if (hasQuestion && !hasAnswerAfterQuestion && !hasConclusion && !hasContrastSurprise) {
      falsePositivePenalty += 0.10;
    }

    // Content-interest (0.62) prioritized over Engagement-interest (0.38)
    const rawScore = contentInterest * 0.62 + engagementInterest * 0.38 - falsePositivePenalty;
    const score = Number(clamp01(rawScore).toFixed(3));

    // Build explainable signal tags
    const signalTags: string[] = [];
    if (hasAnswerAfterQuestion) signalTags.push('Question & answer');
    else if (hasQuestion) signalTags.push('Engaging question');
    if (hasConclusion) signalTags.push('Strong conclusion');
    if (hasContrastSurprise) signalTags.push('Surprising contrast');
    if (metricCount > 0) signalTags.push('Key fact / metric');
    if (hasReactionTag) signalTags.push('Laughter / reaction');
    if (paceScore >= 0.55) signalTags.push('Delivery pace shift');
    if (noveltyScore >= 0.72) signalTags.push('Topic shift');
    if (usedAudioSignals && audioEnergyScore >= 0.55) signalTags.push('Vocal energy peak');
    if (signalTags.length === 0 && semanticScore >= 0.45) signalTags.push('High information density');

    // Require meaningful content or engagement signals beyond delivery pace alone
    const hasSubstantiveSignal = signalTags.some((t) => t !== 'Delivery pace shift');
    if (!hasSubstantiveSignal) continue;

    candidates.push({
      start: Number(alignedStart.toFixed(2)),
      end: Number(winEnd.toFixed(2)),
      title: buildTitleFromSegments(winSegs),
      reason: formatReason(signalTags),
      score,
      signalTags,
    });
  }

  // --- Quality-Tiered Selection (Strong >= minScore, Possible >= 0.36, Best Available >= 0.28) ---
  const minScore = options.minScore ?? 0.48;
  const possibleFloor = Math.min(minScore, 0.36);
  const bestAvailableFloor = Math.min(possibleFloor, 0.28);

  const sortedAll = [...candidates].sort((a, b) => b.score - a.score);
  const strongPool = sortedAll
    .filter((c) => c.score >= minScore)
    .map((c) => ({ ...c, qualityTier: 'strong' as MomentQualityTier }));
  const possiblePool = sortedAll
    .filter((c) => c.score < minScore && c.score >= possibleFloor)
    .map((c) => ({ ...c, qualityTier: 'possible' as MomentQualityTier }));
  const bestAvailablePool = sortedAll
    .filter((c) => c.score < possibleFloor && c.score >= bestAvailableFloor)
    .map((c) => ({ ...c, qualityTier: 'best_available' as MomentQualityTier }));

  const autoMinGap = Math.min(75, Math.max(18, totalDurationSec * 0.035));
  const minGapSec = options.minGapSec ?? autoMinGap;
  const quartileDur = Math.max(1, totalDurationSec / 4);
  const quartileCounts = [0, 0, 0, 0];
  const maxPerQuartile = Math.max(3, Math.ceil(maxMoments * 0.4));

  const selected: MomentCandidate[] = [];

  const overlapsOrTooClose = (cand: MomentCandidate, gap: number) =>
    selected.some(
      (s) =>
        !(cand.end + gap <= s.start || cand.start >= s.end + gap)
    );

  // Pass 1: Strong moments with minGapSec and quartile spread
  for (const cand of strongPool) {
    if (selected.length >= maxMoments) break;
    const q = Math.min(3, Math.max(0, Math.floor(cand.start / quartileDur)));
    if (quartileCounts[q] >= maxPerQuartile) continue;
    if (overlapsOrTooClose(cand, minGapSec)) continue;
    selected.push(cand);
    quartileCounts[q]++;
  }

  // Pass 2: Relax quartile cap among Strong moments only
  if (selected.length < maxMoments) {
    for (const cand of strongPool) {
      if (selected.length >= maxMoments) break;
      if (selected.some((s) => s.start === cand.start && s.end === cand.end)) continue;
      if (overlapsOrTooClose(cand, 6)) continue;
      selected.push(cand);
    }
  }

  // Pass 3 (Quality-tiered fallback): If fewer than 3 Strong moments exist, include up to 5 total with Possible moments
  if (selected.length < Math.min(3, maxMoments) && possiblePool.length > 0) {
    const softCap = Math.min(5, maxMoments);
    for (const cand of possiblePool) {
      if (selected.length >= softCap) break;
      if (overlapsOrTooClose(cand, Math.max(6, minGapSec * 0.5))) continue;
      selected.push(cand);
    }
  }

  // Pass 4: If zero Strong and zero Possible moments exist, return up to 3 Best Available meaningful moments
  if (selected.length === 0 && bestAvailablePool.length > 0) {
    const fallbackCap = Math.min(3, maxMoments);
    for (const cand of bestAvailablePool) {
      if (selected.length >= fallbackCap) break;
      if (overlapsOrTooClose(cand, 6)) continue;
      selected.push(cand);
    }
  }

  return {
    moments: selected,
    candidateCount: candidates.length,
    usedAudioSignals,
    totalDurationSec: Number(totalDurationSec.toFixed(2)),
  };
}
