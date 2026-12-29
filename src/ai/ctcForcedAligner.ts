/**
 * Pure TypeScript CTC Viterbi Forced Aligner
 * Aligns Whisper word transcripts against frame-level CTC logits (e.g. Wav2Vec2-base-960h)
 * to produce accurate word-level timestamps without modifying transcript text.
 */

import { TimedWord } from '../shared/types';

export interface CtcAlignmentOptions {
  blankId?: number;
  wordSepId?: number;
  maxLeadingCharSec?: number;
}

/**
 * Normalizes a word token into uppercase Wav2Vec2-960h vocabulary characters.
 */
function normalizeWordForCtc(word: string): string {
  return word.toUpperCase().replace(/[^A-Z']/g, '');
}

/**
 * Runs CTC Viterbi forced alignment over `logitsData` ([T, V] row-major) for `words`.
 * Falls back to returning `words` unchanged if inputs are invalid or sequence length exceeds frames.
 */
export function ctcViterbiAlignWords(
  words: TimedWord[],
  logitsData: Float32Array,
  numFrames: number,
  vocabSize: number,
  frameDurationSec: number,
  vocab: Record<string, number>,
  options: CtcAlignmentOptions = {}
): TimedWord[] {
  if (
    !Array.isArray(words) ||
    words.length === 0 ||
    !logitsData ||
    numFrames <= 0 ||
    vocabSize <= 0 ||
    !Number.isFinite(frameDurationSec) ||
    frameDurationSec <= 0 ||
    !vocab
  ) {
    return words;
  }

  const blankId = options.blankId ?? 0;
  const wordSepId = options.wordSepId ?? vocab['|'] ?? vocab[' '] ?? 4;
  const maxLeadingCharFrames = Math.max(
    1,
    Math.round((options.maxLeadingCharSec ?? 0.28) / frameDurationSec)
  );

  // Build CTC target token sequence and track each word's character span
  const tokens: number[] = [];
  const wordSpans: { wordIndex: number; charStart: number; charEnd: number }[] = [];

  for (let wi = 0; wi < words.length; wi++) {
    const clean = normalizeWordForCtc(words[wi].word);
    const charIds: number[] = [];
    for (const ch of clean) {
      const id = vocab[ch];
      if (typeof id === 'number' && id >= 0 && id < vocabSize) {
        charIds.push(id);
      }
    }
    if (charIds.length === 0) {
      wordSpans.push({ wordIndex: wi, charStart: -1, charEnd: -1 });
      continue;
    }
    if (tokens.length > 0) {
      tokens.push(wordSepId);
    }
    const charStart = tokens.length;
    for (const id of charIds) tokens.push(id);
    const charEnd = tokens.length - 1;
    wordSpans.push({ wordIndex: wi, charStart, charEnd });
  }

  if (tokens.length === 0) {
    return words;
  }

  // Extended CTC state sequence S = [blank, tok0, blank, tok1, ..., blank]
  const L = tokens.length * 2 + 1;
  if (L > numFrames) {
    // Insufficient audio frames to align every character
    return words;
  }

  // Compute per-frame log-softmax
  const logProbs = new Float32Array(numFrames * vocabSize);
  for (let t = 0; t < numFrames; t++) {
    const off = t * vocabSize;
    let maxV = -Infinity;
    for (let v = 0; v < vocabSize; v++) {
      if (logitsData[off + v] > maxV) maxV = logitsData[off + v];
    }
    let sumExp = 0;
    for (let v = 0; v < vocabSize; v++) {
      sumExp += Math.exp(logitsData[off + v] - maxV);
    }
    const lse = maxV + Math.log(sumExp);
    for (let v = 0; v < vocabSize; v++) {
      logProbs[off + v] = logitsData[off + v] - lse;
    }
  }

  const S = new Int32Array(L);
  for (let i = 0; i < L; i++) {
    S[i] = i % 2 === 0 ? blankId : tokens[(i - 1) >> 1];
  }

  // Viterbi forward pass
  const back = new Uint8Array(numFrames * L);
  let prev = new Float32Array(L).fill(-Infinity);
  let curr = new Float32Array(L).fill(-Infinity);
  prev[0] = logProbs[S[0]];
  if (L > 1) prev[1] = logProbs[S[1]];

  for (let t = 1; t < numFrames; t++) {
    curr.fill(-Infinity);
    const lpOff = t * vocabSize;
    const bOff = t * L;
    for (let s = 0; s < L; s++) {
      let best = prev[s];
      let src = 0;
      if (s >= 1 && prev[s - 1] > best) {
        best = prev[s - 1];
        src = 1;
      }
      if (s >= 2 && S[s] !== blankId && S[s] !== S[s - 2] && prev[s - 2] > best) {
        best = prev[s - 2];
        src = 2;
      }
      curr[s] = best + logProbs[lpOff + S[s]];
      back[bOff + s] = src;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  // Backtrack best final state
  let bestFinal = L - 1;
  if (L >= 2 && prev[L - 2] > prev[L - 1]) {
    bestFinal = L - 2;
  }
  if (!Number.isFinite(prev[bestFinal])) {
    return words;
  }

  const stateFirstFrame = new Int32Array(L).fill(-1);
  const stateLastFrame = new Int32Array(L).fill(-1);
  let s = bestFinal;
  for (let t = numFrames - 1; t >= 0; t--) {
    if (stateLastFrame[s] === -1) stateLastFrame[s] = t;
    stateFirstFrame[s] = t;
    if (t > 0) s -= back[t * L + s];
  }

  const maxDuration = numFrames * frameDurationSec;
  const aligned: TimedWord[] = [];

  for (let i = 0; i < wordSpans.length; i++) {
    const sp = wordSpans[i];
    const orig = words[sp.wordIndex];
    if (sp.charStart < 0 || sp.charEnd < sp.charStart) {
      const prevEnd = aligned.length > 0 ? aligned[aligned.length - 1].end : orig.start;
      const start = Math.max(prevEnd, orig.start);
      const end = Math.max(start + 0.05, Math.min(maxDuration, orig.end));
      aligned.push({ word: orig.word, start, end });
      continue;
    }

    const sFirst = sp.charStart * 2 + 1;
    const sLast = sp.charEnd * 2 + 1;
    let tStart = stateFirstFrame[sFirst];
    const tEnd = stateLastFrame[sLast];

    if (tStart < 0 || tEnd < tStart) {
      aligned.push({ ...orig });
      continue;
    }

    // Prevent single-character leading-silence stretch before 2nd character
    if (sp.charEnd > sp.charStart) {
      const sSecond = (sp.charStart + 1) * 2 + 1;
      const tSecond = stateFirstFrame[sSecond];
      if (tSecond > tStart + maxLeadingCharFrames) {
        tStart = tSecond - maxLeadingCharFrames;
      }
    }

    const start = Number(Math.max(0, tStart * frameDurationSec).toFixed(3));
    const end = Number(Math.min(maxDuration, Math.max(start + 0.05, (tEnd + 1) * frameDurationSec)).toFixed(3));
    aligned.push({ word: orig.word, start, end });
  }

  // Enforce monotonic non-overlapping bounds
  for (let i = 1; i < aligned.length; i++) {
    if (aligned[i].start < aligned[i - 1].end) {
      aligned[i].start = aligned[i - 1].end;
    }
    if (aligned[i].end < aligned[i].start) {
      aligned[i].end = aligned[i].start + 0.04;
    }
  }

  return aligned;
}
