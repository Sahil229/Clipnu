/**
 * Automatic Word-to-Caption Segmenter & Lookup
 * Converts Whisper word-level timestamp chunks into readable 2-4 word bottom captions
 * without requiring manual transcript or timing edits.
 */

import { TimedCaptionSegment, TimedWord } from '../shared/types';

export interface RawWhisperChunk {
  text?: string;
  timestamp?: [number | null, number | null] | number[];
}

export interface ActiveAiCaptionMatch {
  segmentIndex: number;
  segment: TimedCaptionSegment;
  activeWordIndex: number;
}

const DEFAULT_MAX_WORDS = 4;
const DEFAULT_MAX_CHARS = 24;
const PAUSE_BREAK_SECONDS = 0.35;
const STRONG_PUNCT_RE = /[.!?]$/;
const CLAUSE_PUNCT_RE = /[,;:]$/;

/**
 * Normalizes raw Whisper chunks into ordered, whole-word TimedWord[] items.
 * Sub-word tokens (no leading whitespace) are merged into the preceding word so
 * words are never split across captions.
 */
export function validateAndNormalizeWords(
  rawChunks: RawWhisperChunk[],
  maxDurationSeconds?: number
): TimedWord[] {
  if (!Array.isArray(rawChunks) || rawChunks.length === 0) return [];

  const durationCap =
    typeof maxDurationSeconds === 'number' && Number.isFinite(maxDurationSeconds) && maxDurationSeconds > 0
      ? maxDurationSeconds
      : null;

  const words: TimedWord[] = [];

  for (const chunk of rawChunks) {
    const rawText = typeof chunk?.text === 'string' ? chunk.text : '';
    const trimmed = rawText.trim();
    if (!trimmed) continue;

    const ts = Array.isArray(chunk?.timestamp) ? chunk.timestamp : [];
    const rawStart = typeof ts[0] === 'number' && Number.isFinite(ts[0]) ? Math.max(0, ts[0]) : null;
    const rawEnd = typeof ts[1] === 'number' && Number.isFinite(ts[1]) ? Math.max(0, ts[1]) : null;

    if (rawStart === null && rawEnd === null) continue;

    const prevEnd = words.length > 0 ? words[words.length - 1].end : 0;
    let start = rawStart !== null ? rawStart : prevEnd;
    let end = rawEnd !== null ? rawEnd : start + 0.25;

    if (start < prevEnd && words.length > 0 && rawText.startsWith(' ')) {
      start = prevEnd;
    }
    if (durationCap !== null) {
      start = Math.min(start, durationCap);
      end = Math.min(end, durationCap);
    }
    if (end < start) {
      end = start + 0.05;
      if (durationCap !== null) end = Math.min(end, durationCap);
    }

    const isSubwordContinuation =
      words.length > 0 &&
      !rawText.startsWith(' ') &&
      !/^[-–—"'(\[]/.test(trimmed);

    if (isSubwordContinuation) {
      const prev = words[words.length - 1];
      prev.word = `${prev.word}${trimmed}`;
      prev.end = Math.max(prev.end, end);
    } else {
      words.push({ word: trimmed, start, end });
    }
  }

  // Ensure monotonic non-overlapping bounds across final words
  for (let i = 1; i < words.length; i++) {
    if (words[i].start < words[i - 1].end) {
      words[i].start = words[i - 1].end;
    }
    if (words[i].end < words[i].start) {
      words[i].end = words[i].start;
    }
  }

  return words;
}

/**
 * Aligns Whisper word timestamps to the actual 16 kHz PCM acoustic speech-energy
 * envelope via bounded cross-correlation ([-1.20s, +0.30s], 20ms step).
 * Eliminates systematic model timestamp lag without an arbitrary fixed offset;
 * already-aligned transcripts evaluate to ~0s shift.
 */
export function alignWordsToAcousticEnvelope(
  words: TimedWord[],
  pcm: Float32Array,
  sampleRate = 16000,
  maxDurationSeconds?: number
): { words: TimedWord[]; measuredShiftSec: number } {
  if (!Array.isArray(words) || words.length === 0 || !pcm || pcm.length < sampleRate * 0.2) {
    return { words, measuredShiftSec: 0 };
  }

  const stepSec = 0.02;
  const win = Math.max(1, Math.round(sampleRate * stepSec));
  const env: number[] = [];
  for (let i = 0; i + win <= pcm.length; i += win) {
    let sumSq = 0;
    for (let j = 0; j < win; j++) {
      const v = pcm[i + j];
      sumSq += v * v;
    }
    env.push(Math.sqrt(sumSq / win));
  }
  if (env.length < 10) {
    return { words, measuredShiftSec: 0 };
  }

  const sorted = [...env].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.2)] || 0;
  const thresh = Math.max(0.012, floor * 2.5);
  const hasSpeech = env.some((r) => r > thresh);
  if (!hasSpeech) {
    return { words, measuredShiftSec: 0 };
  }

  const onsetScore = env.map((e, k) => {
    const prev = k >= 4 ? Math.max(env[k - 4], env[k - 3], env[k - 2], env[k - 1]) : 0;
    return e > thresh && e > prev * 1.35 ? e - prev : 0;
  });

  // Step 1: Coarse clip-level shift in [-0.96s, +0.20s]
  let bestShift = 0;
  let bestScore = -Infinity;

  for (let step = -48; step <= 10; step++) {
    const shift = step * stepSec;
    let score = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const sIdx = Math.max(0, Math.floor((w.start + shift) / stepSec));
      const eIdx = Math.min(env.length - 1, Math.ceil((w.end + shift) / stepSec));
      for (let k = sIdx; k <= eIdx; k++) {
        score += env[k] > thresh ? (env[k] - floor) : -0.02;
      }
    }
    if (score > bestScore || (score === bestScore && Math.abs(shift) < Math.abs(bestShift))) {
      bestScore = score;
      bestShift = shift;
    }
  }

  const durationCap =
    typeof maxDurationSeconds === 'number' && Number.isFinite(maxDurationSeconds) && maxDurationSeconds > 0
      ? maxDurationSeconds
      : pcm.length / sampleRate;

  // Step 2: Per-word local onset refinement within [-0.36s, +0.16s] around coarse shift
  const shifted: TimedWord[] = [];
  let prevEnd = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const dur = Math.max(0.12, w.end - w.start);
    const baseStart = Math.max(prevEnd, w.start + bestShift);
    let localBest = baseStart;
    let localScore = -Infinity;

    for (let d = -18; d <= 8; d++) {
      const cand = baseStart + d * stepSec;
      if (cand < prevEnd) continue;
      const sIdx = Math.max(0, Math.floor(cand / stepSec));
      const eIdx = Math.min(env.length - 1, Math.ceil((cand + dur) / stepSec));
      let sc = 0;
      for (let k = sIdx; k <= eIdx; k++) {
        sc += env[k] > thresh ? (env[k] - floor) : -0.03;
      }
      sc += (onsetScore[sIdx] || 0) * 1.5;
      sc -= Math.abs(d * stepSec) * 0.08;
      if (sc > localScore) {
        localScore = sc;
        localBest = cand;
      }
    }

    const start = Math.max(prevEnd, Math.min(durationCap, Number(localBest.toFixed(3))));
    const end = Math.max(start + 0.05, Math.min(durationCap, Number((start + dur * 0.9).toFixed(3))));
    shifted.push({ word: w.word, start, end });
    prevEnd = start + 0.06;
  }

  for (let i = 1; i < shifted.length; i++) {
    if (shifted[i].start < shifted[i - 1].end) {
      shifted[i - 1].end = shifted[i].start;
    }
  }

  const avgShift =
    shifted.reduce((sum, w, idx) => sum + (w.start - words[idx].start), 0) / shifted.length;
  return { words: shifted, measuredShiftSec: Number(avgShift.toFixed(3)) };
}

/**
 * Groups ordered TimedWord[] into natural 2-4 word caption segments (~24 chars max),
 * breaking on punctuation and speech pauses >= 350 ms.
 */
export function segmentWordsIntoCaptions(
  words: TimedWord[],
  options?: { maxWords?: number; maxChars?: number; pauseSeconds?: number }
): TimedCaptionSegment[] {
  if (!Array.isArray(words) || words.length === 0) return [];

  const maxWords = options?.maxWords ?? DEFAULT_MAX_WORDS;
  const maxChars = options?.maxChars ?? DEFAULT_MAX_CHARS;
  const pauseSeconds = options?.pauseSeconds ?? PAUSE_BREAK_SECONDS;

  const segments: TimedCaptionSegment[] = [];
  let bucket: TimedWord[] = [];
  let bucketChars = 0;

  const flushBucket = () => {
    if (bucket.length === 0) return;
    segments.push({
      text: bucket.map((w) => w.word).join(' '),
      start: bucket[0].start,
      end: Math.max(bucket[bucket.length - 1].end, bucket[0].start + 0.08),
      words: bucket,
    });
    bucket = [];
    bucketChars = 0;
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = bucket.length > 0 ? bucket[bucket.length - 1] : null;
    const gap = prev ? w.start - prev.end : 0;
    const nextChars = bucketChars + (bucket.length > 0 ? 1 : 0) + w.word.length;

    if (
      bucket.length > 0 &&
      (gap >= pauseSeconds ||
        bucket.length >= maxWords ||
        (nextChars > maxChars && bucket.length >= 2))
    ) {
      flushBucket();
    }

    bucket.push(w);
    bucketChars = bucket.reduce((sum, item, idx) => sum + item.word.length + (idx > 0 ? 1 : 0), 0);

    if (STRONG_PUNCT_RE.test(w.word) || (CLAUSE_PUNCT_RE.test(w.word) && bucket.length >= 2)) {
      flushBucket();
    }
  }

  flushBucket();
  return segments;
}

/**
 * Finds the active caption segment and active word index for a raw video timestamp.
 * Returns null outside segment intervals so captions never linger when no speech is active.
 */
export function findActiveAiCaption(
  segments: TimedCaptionSegment[] | undefined,
  rawTimeSeconds: number
): ActiveAiCaptionMatch | null {
  if (!Array.isArray(segments) || segments.length === 0 || !Number.isFinite(rawTimeSeconds)) {
    return null;
  }

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (rawTimeSeconds >= seg.start && rawTimeSeconds <= seg.end) {
      let activeWordIndex = 0;
      for (let w = 0; w < seg.words.length; w++) {
        if (rawTimeSeconds >= seg.words[w].start) {
          activeWordIndex = w;
        }
      }
      return {
        segmentIndex: i,
        segment: seg,
        activeWordIndex,
      };
    }
  }

  return null;
}
