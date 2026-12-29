/**
 * Clipki AI Creative Engine — Audio & Speech Understanding (Milestone A2)
 *
 * Reuses existing Whisper transcription (AiCaptionsData), 16 kHz PCM extraction,
 * and deterministic speechIntelligence.ts to produce trim-scoped transcript,
 * phrase importance, pause/rhythm metrics, and measured audio energy curves.
 */

import { AiCaptionsData, TimedCaptionSegment, TimedWord } from '../shared/types';
import {
  AudioEnergyWindow,
  AudioSpeechAnalysisResult,
  ObservationProvenance,
  SpeechPauseObservation,
  SpeechPhraseInsight,
  TrimRange,
} from '../shared/clipAnalysis';
import { WHISPER_SAMPLE_RATE, extractAudioPcm16k } from './audioExtractor';
import { analyzeSpeechForMotion } from './speechIntelligence';
import { AnalysisJobToken } from './jobCancellation';

const ENERGY_WINDOW_SEC = 0.5;
const PAUSE_MIN_SEC = 0.28;
const LONG_PAUSE_SEC = 0.65;

const CONTRAST_CUE_RE = /\b(but|however|instead|actually|never|stop|don't|cant|can't|won't|without|truth|mistake)\b/i;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Filters AiCaptionsData strictly to words/segments overlapping [trim.start, trim.end].
 */
export function sliceCaptionsToTrimRange(
  aiCaptions: AiCaptionsData | null | undefined,
  trim: TrimRange
): AiCaptionsData | null {
  if (!aiCaptions || !Array.isArray(aiCaptions.segments) || aiCaptions.segments.length === 0) {
    return null;
  }

  const slicedSegments: TimedCaptionSegment[] = [];
  for (const seg of aiCaptions.segments) {
    if (!seg || seg.end < trim.start || seg.start > trim.end) continue;

    if (Array.isArray(seg.words) && seg.words.length > 0) {
      const words: TimedWord[] = [];
      for (const w of seg.words) {
        if (!w || w.end < trim.start || w.start > trim.end) continue;
        words.push({
          word: w.word,
          start: Math.max(trim.start, w.start),
          end: Math.min(trim.end, Math.max(w.start, w.end)),
        });
      }
      if (words.length > 0) {
        slicedSegments.push({
          text: words.map((w) => w.word).join(' '),
          start: words[0].start,
          end: words[words.length - 1].end,
          words,
        });
      }
    } else if (seg.text && seg.text.trim()) {
      slicedSegments.push({
        text: seg.text,
        start: Math.max(trim.start, seg.start),
        end: Math.min(trim.end, Math.max(seg.start, seg.end)),
        words: [],
      });
    }
  }

  if (slicedSegments.length === 0) {
    return null;
  }

  return {
    ...aiCaptions,
    segments: slicedSegments,
  };
}

/**
 * Translates trim-relative Whisper captions (0..trimDuration) into source-clip coordinates
 * by adding `offsetSec`. Never mutates the input object.
 */
export function offsetCaptionsToSourceCoordinates(
  aiCaptions: AiCaptionsData | null | undefined,
  offsetSec: number
): AiCaptionsData | null {
  if (!aiCaptions || !Array.isArray(aiCaptions.segments) || offsetSec <= 0) {
    return aiCaptions ?? null;
  }
  return {
    ...aiCaptions,
    segments: aiCaptions.segments.map((seg) => ({
      ...seg,
      start: Number((seg.start + offsetSec).toFixed(3)),
      end: Number((seg.end + offsetSec).toFixed(3)),
      words: Array.isArray(seg.words)
        ? seg.words.map((w) => ({
            ...w,
            start: Number((w.start + offsetSec).toFixed(3)),
            end: Number((w.end + offsetSec).toFixed(3)),
          }))
        : [],
    })),
  };
}

/**
 * Computes a measured RMS & peak audio energy curve across [trim.start, trim.end].
 * Supports both full-source PCM ('source', default) and already-trimmed PCM ('trim_relative').
 */
export function computeAudioEnergyCurve(
  pcm16k: Float32Array | null | undefined,
  trim: TrimRange,
  pcmCoordinateSpace: 'source' | 'trim_relative' = 'source'
): { windows: AudioEnergyWindow[]; dynamicRange: number; provenance: ObservationProvenance } {
  if (!pcm16k || pcm16k.length === 0) {
    return { windows: [], dynamicRange: 0, provenance: 'unavailable' };
  }

  const isTrimRelative = pcmCoordinateSpace === 'trim_relative';
  const startSample = isTrimRelative
    ? 0
    : Math.max(0, Math.floor(trim.start * WHISPER_SAMPLE_RATE));
  const endSample = isTrimRelative
    ? Math.min(pcm16k.length, Math.ceil(trim.duration * WHISPER_SAMPLE_RATE))
    : Math.min(pcm16k.length, Math.ceil(trim.end * WHISPER_SAMPLE_RATE));
  const timeBaseOffset = isTrimRelative ? trim.start : 0;

  if (endSample <= startSample) {
    return { windows: [], dynamicRange: 0, provenance: 'unavailable' };
  }

  const samplesPerWindow = Math.max(1, Math.round(ENERGY_WINDOW_SEC * WHISPER_SAMPLE_RATE));
  const rawWindows: Array<{ start: number; end: number; rms: number; peak: number }> = [];
  let maxRms = 0;
  let minRms = Infinity;

  for (let offset = startSample; offset < endSample; offset += samplesPerWindow) {
    const winEnd = Math.min(endSample, offset + samplesPerWindow);
    const count = winEnd - offset;
    if (count <= 0) break;

    let sumSq = 0;
    let peak = 0;
    for (let i = offset; i < winEnd; i++) {
      const s = pcm16k[i];
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / count);
    if (rms > maxRms) maxRms = rms;
    if (rms < minRms) minRms = rms;

    rawWindows.push({
      start: Number((timeBaseOffset + offset / WHISPER_SAMPLE_RATE).toFixed(3)),
      end: Number((timeBaseOffset + winEnd / WHISPER_SAMPLE_RATE).toFixed(3)),
      rms: Number(rms.toFixed(5)),
      peak: Number(peak.toFixed(5)),
    });
  }

  const normDenom = Math.max(1e-4, maxRms);
  const windows: AudioEnergyWindow[] = rawWindows.map((w) => ({
    ...w,
    normalizedEnergy: Number(clamp(w.rms / normDenom, 0, 1).toFixed(4)),
    provenance: 'measured',
  }));

  const dynamicRange =
    rawWindows.length > 0 && Number.isFinite(minRms)
      ? Number(clamp(maxRms - minRms, 0, 1).toFixed(4))
      : 0;

  return { windows, dynamicRange, provenance: 'measured' };
}

function getPhraseEnergyStats(
  start: number,
  end: number,
  windows: AudioEnergyWindow[]
): { meanEnergy: number; peakEnergy: number } {
  if (windows.length === 0) return { meanEnergy: 0.5, peakEnergy: 0.5 };
  const overlapping = windows.filter((w) => w.end >= start && w.start <= end);
  if (overlapping.length === 0) return { meanEnergy: 0.5, peakEnergy: 0.5 };

  const meanEnergy =
    overlapping.reduce((s, w) => s + w.normalizedEnergy, 0) / overlapping.length;
  const peakEnergy = overlapping.reduce((m, w) => Math.max(m, w.normalizedEnergy), 0);
  return {
    meanEnergy: Number(meanEnergy.toFixed(3)),
    peakEnergy: Number(peakEnergy.toFixed(3)),
  };
}

export async function analyzeAudioAndSpeech(options: {
  trimRange: TrimRange;
  mediaBlob?: Blob | null;
  pcm16k?: Float32Array | null;
  pcmCoordinateSpace?: 'source' | 'trim_relative';
  aiCaptions?: AiCaptionsData | null;
  transcribeFn?: (pcm: Float32Array, signal: AbortSignal) => Promise<AiCaptionsData | null>;
  transcribeTimestampsSpace?: 'trim_relative' | 'source';
  token: AnalysisJobToken;
  warnings: string[];
}): Promise<AudioSpeechAnalysisResult> {
  const {
    trimRange,
    mediaBlob,
    transcribeFn,
    transcribeTimestampsSpace = 'trim_relative',
    token,
    warnings,
  } = options;

  let pcm = options.pcm16k ?? null;
  let effectivePcmSpace: 'source' | 'trim_relative' = options.pcmCoordinateSpace ?? 'source';

  if (!pcm && mediaBlob && mediaBlob.size > 0 && typeof AudioContext !== 'undefined') {
    try {
      const extracted = await extractAudioPcm16k(mediaBlob);
      token.throwIfCancelled();
      pcm = extracted.pcm;
      effectivePcmSpace = 'source';
    } catch (err: unknown) {
      if (token.isCancelled()) throw err;
      warnings.push('Audio PCM extraction failed; audio energy curve unavailable.');
    }
  }

  token.throwIfCancelled();
  const energyResult = computeAudioEnergyCurve(pcm, trimRange, effectivePcmSpace);

  // Pre-supplied aiCaptions are always in source-clip coordinates (never double-offset)
  let captions = options.aiCaptions ?? null;
  if (!captions && pcm && pcm.length > 0 && transcribeFn) {
    try {
      const slicedPcm =
        effectivePcmSpace === 'trim_relative'
          ? pcm.subarray(0, Math.min(pcm.length, Math.ceil(trimRange.duration * WHISPER_SAMPLE_RATE)))
          : pcm.subarray(
              Math.max(0, Math.floor(trimRange.start * WHISPER_SAMPLE_RATE)),
              Math.min(pcm.length, Math.ceil(trimRange.end * WHISPER_SAMPLE_RATE))
            );
      if (slicedPcm.length > 0) {
        const rawTranscript = await transcribeFn(slicedPcm, token.signal);
        token.throwIfCancelled();
        captions =
          rawTranscript && transcribeTimestampsSpace === 'trim_relative' && trimRange.start > 0
            ? offsetCaptionsToSourceCoordinates(rawTranscript, trimRange.start)
            : rawTranscript;
      }
    } catch (err: unknown) {
      if (token.isCancelled()) throw err;
      warnings.push('Whisper transcription unavailable for this clip; continuing without transcript.');
    }
  }

  const trimmedCaptions = sliceCaptionsToTrimRange(captions, trimRange);
  const speech = analyzeSpeechForMotion(trimmedCaptions);

  if (speech.words.length === 0) {
    return {
      hasSpeech: false,
      transcriptText: '',
      sourceLanguage: trimmedCaptions?.language ?? captions?.language ?? null,
      words: [],
      phrases: [],
      compositionUnits: [],
      pauses: [],
      energyCurve: energyResult.windows,
      rhythm: {
        medianWordDuration: 0,
        totalSpeechDuration: 0,
        wordsPerSecond: 0,
        energyDynamicRange: energyResult.dynamicRange,
      },
      provenance: energyResult.provenance === 'measured' ? 'measured' : 'unavailable',
    };
  }

  // Extract explicit pause observations between words
  const pauses: SpeechPauseObservation[] = [];
  for (let i = 0; i < speech.words.length - 1; i++) {
    const curr = speech.words[i];
    const next = speech.words[i + 1];
    const gap = Math.max(0, next.start - curr.end);
    if (gap >= PAUSE_MIN_SEC) {
      pauses.push({
        start: Number(curr.end.toFixed(3)),
        end: Number(next.start.toFixed(3)),
        duration: Number(gap.toFixed(3)),
        isLongPause: gap >= LONG_PAUSE_SEC,
      });
    }
  }

  const totalPhrases = speech.phrases.length;
  const phrases: SpeechPhraseInsight[] = speech.phrases.map((phrase, idx) => {
    const dur = Math.max(0.08, phrase.end - phrase.start);
    const speechRateWps = Number((phrase.words.length / dur).toFixed(2));
    const prevPhrase = idx > 0 ? speech.phrases[idx - 1] : null;
    const pauseBefore = prevPhrase ? Math.max(0, phrase.start - prevPhrase.end) : 0;
    const { meanEnergy, peakEnergy } = getPhraseEnergyStats(
      phrase.start,
      phrase.end,
      energyResult.windows
    );

    const maxWordEmphasis = phrase.words.reduce((m, w) => Math.max(m, w.emphasisScore), 0);
    const hasContrastCue =
      CONTRAST_CUE_RE.test(phrase.text) || phrase.words.some((w) => w.isNegationOrContrast);
    const hasNumericProofCue = phrase.words.some((w) => w.isNumericOrMetric);
    const hasQuestionOrHookCue = /\?$/.test(phrase.text.trim()) || idx === 0;

    let importance = maxWordEmphasis * 0.6 + meanEnergy * 0.2;
    if (hasContrastCue) importance += 0.12;
    if (hasNumericProofCue) importance += 0.12;
    if (pauseBefore >= LONG_PAUSE_SEC) importance += 0.08;
    const importanceScore = Number(clamp(importance, 0, 1).toFixed(3));

    const narrativePosition: SpeechPhraseInsight['narrativePosition'] =
      idx === 0 ? 'opening' : idx === totalPhrases - 1 ? 'closing' : 'middle';

    return {
      phrase,
      importanceScore,
      roleHint: importanceScore >= 0.52 ? 'important' : 'supporting',
      pauseBefore: Number(pauseBefore.toFixed(3)),
      pauseAfter: Number(phrase.pauseAfter.toFixed(3)),
      meanEnergy,
      peakEnergy,
      speechRateWps,
      narrativePosition,
      heuristicSignals: {
        hasContrastCue,
        hasNumericProofCue,
        hasQuestionOrHookCue,
        confidence: hasContrastCue || hasNumericProofCue ? 0.68 : 0.52,
        provenance: 'heuristic',
      },
    };
  });

  const transcriptText = speech.words.map((w) => w.word).join(' ');
  const wordsPerSecond =
    speech.totalSpeechDuration > 0
      ? Number((speech.words.length / speech.totalSpeechDuration).toFixed(2))
      : 0;

  return {
    hasSpeech: true,
    transcriptText,
    sourceLanguage: trimmedCaptions?.language ?? captions?.language ?? null,
    words: speech.words,
    phrases,
    compositionUnits: speech.compositionUnits,
    pauses,
    energyCurve: energyResult.windows,
    rhythm: {
      medianWordDuration: speech.medianWordDuration,
      totalSpeechDuration: speech.totalSpeechDuration,
      wordsPerSecond,
      energyDynamicRange: energyResult.dynamicRange,
    },
    provenance: 'model_inferred',
  };
}
