/**
 * Clipki AI Creative Engine — Clip Analysis Orchestrator (Milestone A2)
 *
 * Coordinates local-first visual, audio, and speech analysis for a selected clip
 * and trim range, integrates A1 capability detection, model registry metadata,
 * and generation-based cancellation, and produces a unified MultimodalTimeline
 * for future A3 Creative Director consumption.
 */

import {
  AudioSpeechAnalysisResult,
  ClipAnalysisInput,
  ClipAnalysisResult,
  MultimodalTimelineEvent,
  TrimRange,
  VisualAnalysisResult,
} from '../shared/clipAnalysis';
import { WHISPER_SAMPLE_RATE } from './audioExtractor';
import { CapabilityProbeEnvironment, detectCapabilities } from './capabilityDetector';
import {
  AnalysisJobCoordinator,
  AnalysisJobToken,
  GuardedJobOutcome,
  JobCancelledError,
  isJobCancelledError,
} from './jobCancellation';
import { LocalModelRegistry } from './modelRegistry';
import { analyzeVisualContent } from './visualAnalyzer';
import { analyzeAudioAndSpeech } from './audioSpeechAnalyzer';

const MAX_CACHE_ENTRIES = 12;

function getKnownSourceDuration(input: ClipAnalysisInput): number | null {
  if (input.videoElement && Number.isFinite(input.videoElement.duration) && input.videoElement.duration > 0) {
    return input.videoElement.duration;
  }
  if (typeof input.durationSeconds === 'number' && Number.isFinite(input.durationSeconds) && input.durationSeconds > 0) {
    return input.durationSeconds;
  }
  if (input.pcm16k && input.pcm16k.length > 0 && input.pcmCoordinateSpace !== 'trim_relative') {
    return input.pcm16k.length / WHISPER_SAMPLE_RATE;
  }
  return null;
}

function resolveTrimRange(input: ClipAnalysisInput, warnings: string[]): TrimRange {
  const knownDuration = getKnownSourceDuration(input);
  const rawStart =
    typeof input.trimStart === 'number' && Number.isFinite(input.trimStart) && input.trimStart >= 0
      ? input.trimStart
      : 0;

  const start =
    knownDuration !== null && rawStart >= knownDuration
      ? Math.max(0, knownDuration - 0.05)
      : rawStart;

  let inferredEnd =
    typeof input.trimEnd === 'number' && Number.isFinite(input.trimEnd) && input.trimEnd > start
      ? input.trimEnd
      : 0;

  if (knownDuration !== null && inferredEnd > knownDuration) {
    warnings.push(
      `Requested trimEnd (${inferredEnd.toFixed(2)}s) exceeded source duration (${knownDuration.toFixed(2)}s); clamped to source duration.`
    );
    inferredEnd = knownDuration;
  }

  if (inferredEnd <= start && knownDuration !== null && knownDuration > start) {
    inferredEnd = knownDuration;
  }
  if (inferredEnd <= start && input.pcm16k && input.pcm16k.length > 0) {
    const pcmDur = input.pcm16k.length / WHISPER_SAMPLE_RATE;
    inferredEnd = input.pcmCoordinateSpace === 'trim_relative' ? start + pcmDur : pcmDur;
  }
  if (inferredEnd <= start && input.aiCaptions?.segments?.length) {
    const lastSeg = input.aiCaptions.segments[input.aiCaptions.segments.length - 1];
    if (lastSeg && Number.isFinite(lastSeg.end) && lastSeg.end > start) {
      inferredEnd = lastSeg.end;
    }
  }
  if (inferredEnd <= start) {
    inferredEnd = start + 1.0;
  }

  return {
    start: Number(start.toFixed(3)),
    end: Number(inferredEnd.toFixed(3)),
    duration: Number(Math.max(0.05, inferredEnd - start).toFixed(3)),
  };
}

function hashCaptionContent(aiCaptions: ClipAnalysisInput['aiCaptions']): string {
  if (!aiCaptions) return 'nocap';
  let h = 0x811c9dc5;
  const mixStr = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  };
  mixStr(`${aiCaptions.language || ''}|${aiCaptions.modelId || ''}|${aiCaptions.backendUsed || ''}|${aiCaptions.generatedAt}|${aiCaptions.segments.length}`);
  for (const seg of aiCaptions.segments) {
    mixStr(`|${seg.start}:${seg.end}:${seg.text}`);
    if (Array.isArray(seg.words)) {
      for (const w of seg.words) {
        mixStr(`,${w.start}:${w.end}:${w.word}`);
      }
    }
  }
  return `cap_${(h >>> 0).toString(16)}`;
}

/**
 * Builds a cache key ONLY when an explicit `sourceRevision` is supplied and no
 * un-keyable variable transcription callback (`transcribeFn`) is active.
 * Without reliable identity for variable inputs, caching is bypassed to avoid stale hits.
 */
function buildCacheKey(input: ClipAnalysisInput, trim: TrimRange): string | null {
  if (typeof input.sourceRevision !== 'string' || input.sourceRevision.trim().length === 0) {
    return null;
  }
  if (typeof input.transcribeFn === 'function') {
    // Variable transcription callbacks/configs cannot be reliably keyed by sourceRevision alone
    return null;
  }
  const aspect = input.aspectRatio || '9:16';
  const split = input.isSplitLayout ? '1' : '0';
  const capKey = hashCaptionContent(input.aiCaptions);
  const hasVisual = input.frameSampler || input.videoElement ? 'vis' : 'novis';
  const audKey = input.pcm16k
    ? `pcm:${input.pcmCoordinateSpace || 'source'}:${input.pcm16k.length}`
    : input.mediaBlob
    ? `blob:${input.mediaBlob.size}`
    : 'noaud';
  return `${input.clipId}|rev=${input.sourceRevision}|${trim.start}-${trim.end}|${aspect}|${split}|${capKey}|${hasVisual}|${audKey}|tr=none`;
}

export function buildMultimodalTimeline(
  visual: VisualAnalysisResult,
  audioSpeech: AudioSpeechAnalysisResult
): MultimodalTimelineEvent[] {
  const events: MultimodalTimelineEvent[] = [];

  for (let i = 0; i < audioSpeech.phrases.length; i++) {
    const p = audioSpeech.phrases[i];
    events.push({
      id: `evt_phrase_${i}`,
      type: 'speech_phrase',
      start: p.phrase.start,
      end: p.phrase.end,
      summary: p.phrase.text,
      confidence: p.heuristicSignals.confidence,
      provenance: 'model_inferred',
      metadata: {
        roleHint: p.roleHint,
        importanceScore: p.importanceScore,
        hasContrastCue: p.heuristicSignals.hasContrastCue,
        hasNumericProofCue: p.heuristicSignals.hasNumericProofCue,
      },
    });
  }

  for (let i = 0; i < audioSpeech.pauses.length; i++) {
    const pause = audioSpeech.pauses[i];
    if (!pause.isLongPause) continue;
    events.push({
      id: `evt_pause_${i}`,
      type: 'speech_pause',
      start: pause.start,
      end: pause.end,
      summary: `Long speech pause (${pause.duration.toFixed(2)}s)`,
      confidence: 0.9,
      provenance: 'model_inferred',
      metadata: { duration: pause.duration },
    });
  }

  for (let i = 0; i < visual.sceneCuts.length; i++) {
    const cut = visual.sceneCuts[i];
    events.push({
      id: `evt_cut_${i}`,
      type: 'scene_cut',
      start: cut.timestamp,
      end: cut.timestamp,
      summary: `Potential visual scene cut (delta ${cut.histogramDelta.toFixed(2)})`,
      confidence: cut.confidence,
      provenance: 'heuristic',
      metadata: {
        histogramDelta: cut.histogramDelta,
        lumaDelta: cut.lumaDelta,
      },
    });
  }

  // Detect dark <-> light background polarity shifts across sampled frames
  let prevPolarity: 'dark' | 'light' | null = null;
  for (let i = 0; i < visual.backgroundFrames.length; i++) {
    const frame = visual.backgroundFrames[i];
    if (prevPolarity !== null && frame.polarity !== prevPolarity) {
      events.push({
        id: `evt_bg_${i}`,
        type: 'background_shift',
        start: frame.timestamp,
        end: frame.timestamp,
        summary: `Background shifted from ${prevPolarity} to ${frame.polarity}`,
        confidence: 0.78,
        provenance: 'heuristic',
        metadata: {
          fromPolarity: prevPolarity,
          toPolarity: frame.polarity,
          meanLuminance: frame.meanLuminance,
        },
      });
    }
    prevPolarity = frame.polarity;
  }

  for (let i = 0; i < visual.subjects.faceTracks.length; i++) {
    const tr = visual.subjects.faceTracks[i];
    events.push({
      id: `evt_subj_${i}`,
      type: 'subject_presence',
      start: tr.start,
      end: tr.end,
      summary: `Face region active (${tr.sampleCount} samples)`,
      confidence: tr.confidence,
      provenance: 'heuristic',
      metadata: {
        trackId: tr.trackId,
        sampleCount: tr.sampleCount,
      },
    });
  }

  for (let i = 0; i < audioSpeech.energyCurve.length; i++) {
    const win = audioSpeech.energyCurve[i];
    if (win.normalizedEnergy >= 0.8) {
      events.push({
        id: `evt_energy_${i}`,
        type: 'energy_peak',
        start: win.start,
        end: win.end,
        summary: `High vocal/audio intensity (${Math.round(win.normalizedEnergy * 100)}%)`,
        confidence: 0.85,
        provenance: 'heuristic',
        metadata: { normalizedEnergy: win.normalizedEnergy },
      });
    }
  }

  events.sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  return events;
}

export class ClipAnalyzer {
  private coordinator: AnalysisJobCoordinator;
  private registry: LocalModelRegistry;
  private cache = new Map<string, ClipAnalysisResult>();
  private capabilityEnv?: CapabilityProbeEnvironment;

  constructor(options?: {
    coordinator?: AnalysisJobCoordinator;
    registry?: LocalModelRegistry;
    capabilityEnv?: CapabilityProbeEnvironment;
  }) {
    this.coordinator = options?.coordinator ?? new AnalysisJobCoordinator();
    this.registry = options?.registry ?? new LocalModelRegistry();
    this.capabilityEnv = options?.capabilityEnv;

    this.registry.register({
      id: 'onnx-community/whisper-tiny.en_timestamped',
      name: 'Whisper Tiny EN (Timestamped)',
      version: 'q8',
      task: 'speech_transcription',
      license: 'MIT',
      approxSizeBytes: 55_000_000,
      preferredBackend: 'webgpu',
      fallbackBackends: ['wasm'],
      declaredAssets: [],
    });
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public cancel(contextKey: string = 'clip_analysis', reason?: string): boolean {
    return this.coordinator.cancelContext(contextKey, reason);
  }

  public async analyzeClip(input: ClipAnalysisInput): Promise<GuardedJobOutcome<ClipAnalysisResult>> {
    const contextKey = input.contextKey || 'clip_analysis';
    const trimWarnings: string[] = [];
    const trimRange = resolveTrimRange(input, trimWarnings);
    const token = this.coordinator.startJob(contextKey, `${input.clipId}:${trimRange.start}-${trimRange.end}`);

    return token.runGuarded(async (activeToken) => {
      const totalStart = performance.now();
      const cacheKey = buildCacheKey(input, trimRange);

      if (!input.bypassCache && cacheKey !== null) {
        const cached = this.cache.get(cacheKey);
        if (cached) {
          // Refresh LRU recency on hit
          this.cache.delete(cacheKey);
          this.cache.set(cacheKey, cached);
          return {
            ...cached,
            diagnostics: {
              ...cached.diagnostics,
              totalMs: Math.max(0, Math.round(performance.now() - totalStart)),
              cacheHit: true,
              jobId: activeToken.jobId,
              generation: activeToken.generation,
            },
          };
        }
      }

      input.onProgress?.({
        phase: 'capabilities',
        percent: 10,
        message: 'Checking local browser capabilities...',
      });

      const capabilities = await detectCapabilities(this.capabilityEnv);
      activeToken.throwIfCancelled();

      const warnings: string[] = [...trimWarnings];
      const errors: string[] = [];

      const visualStart = performance.now();
      const audioStart = performance.now();

      input.onProgress?.({
        phase: 'sampling_visual',
        percent: 30,
        message: 'Analyzing visual scenes and audio...',
      });

      // Scoped child cancellation so failure in either concurrent branch aborts the sibling
      // and both branches settle before analyzeClip exits.
      const branchController = new AbortController();
      const onParentAbort = () => {
        if (!branchController.signal.aborted) {
          branchController.abort(activeToken.signal.reason);
        }
      };
      if (activeToken.signal.aborted) {
        branchController.abort(activeToken.signal.reason);
      } else {
        activeToken.signal.addEventListener('abort', onParentAbort, { once: true });
      }

      const branchToken: AnalysisJobToken = {
        jobId: activeToken.jobId,
        contextKey: activeToken.contextKey,
        targetKey: activeToken.targetKey,
        generation: activeToken.generation,
        signal: branchController.signal,
        isCurrent: () => activeToken.isCurrent() && !branchController.signal.aborted,
        isCancelled: () => !activeToken.isCurrent() || branchController.signal.aborted,
        throwIfCancelled: () => {
          activeToken.throwIfCancelled();
          if (branchController.signal.aborted) {
            throw new JobCancelledError(
              activeToken.jobId,
              activeToken.contextKey,
              'Sibling analysis branch failed.'
            );
          }
        },
        runGuarded: activeToken.runGuarded,
      };

      const visualWork = analyzeVisualContent({
        trimRange,
        aspectRatio: input.aspectRatio || '9:16',
        isSplitLayout: Boolean(input.isSplitLayout),
        capabilities,
        frameSampler: input.frameSampler,
        videoElement: input.videoElement,
        token: branchToken,
      }).catch((err) => {
        if (!branchController.signal.aborted) {
          branchController.abort(err);
        }
        throw err;
      });

      const audioWork = analyzeAudioAndSpeech({
        trimRange,
        mediaBlob: input.mediaBlob,
        pcm16k: input.pcm16k,
        pcmCoordinateSpace: input.pcmCoordinateSpace,
        aiCaptions: input.aiCaptions,
        transcribeFn: input.transcribeFn,
        transcribeTimestampsSpace: input.transcribeTimestampsSpace,
        token: branchToken,
        warnings,
      }).catch((err) => {
        if (!branchController.signal.aborted) {
          branchController.abort(err);
        }
        throw err;
      });

      let settled: [PromiseSettledResult<VisualAnalysisResult>, PromiseSettledResult<AudioSpeechAnalysisResult>];
      try {
        settled = await Promise.allSettled([visualWork, audioWork]);
      } finally {
        activeToken.signal.removeEventListener('abort', onParentAbort);
      }

      const visualMs = Math.round(performance.now() - visualStart);
      const audioMs = Math.round(performance.now() - audioStart);
      activeToken.throwIfCancelled();

      const [visSettled, audSettled] = settled;
      if (visSettled.status === 'rejected') {
        if (!isJobCancelledError(visSettled.reason)) {
          throw visSettled.reason;
        }
        if (audSettled.status === 'rejected' && !isJobCancelledError(audSettled.reason)) {
          throw audSettled.reason;
        }
        throw visSettled.reason;
      }
      if (audSettled.status === 'rejected') {
        throw audSettled.reason;
      }

      const visual = visSettled.value;
      const audioSpeech = audSettled.value;

      input.onProgress?.({
        phase: 'integrating',
        percent: 85,
        message: 'Building multimodal timeline...',
      });

      const timeline = buildMultimodalTimeline(visual, audioSpeech);
      const limitations = [
        ...capabilities.limitations,
        'Person detection, full-body tracking, and foreground segmentation are unavailable in A2.',
      ];
      if (visual.subjects.capabilities.faceDetection === 'unavailable') {
        limitations.push('Browser-native FaceDetector unavailable; subject exclusion boxes unavailable.');
      }
      if (!audioSpeech.hasSpeech) {
        warnings.push('No spoken words detected in the selected clip trim range.');
      }

      const result: ClipAnalysisResult = {
        schemaVersion: 1,
        clipId: input.clipId,
        analyzedAt: Date.now(),
        trimRange,
        capabilities,
        visual,
        audioSpeech,
        timeline,
        limitations,
        warnings,
        errors,
        diagnostics: {
          totalMs: Math.round(performance.now() - totalStart),
          visualMs,
          audioMs,
          cacheHit: false,
          jobId: activeToken.jobId,
          generation: activeToken.generation,
        },
      };

      if (!input.bypassCache && cacheKey !== null) {
        if (this.cache.size >= MAX_CACHE_ENTRIES) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }
        this.cache.set(cacheKey, result);
      }

      input.onProgress?.({
        phase: 'complete',
        percent: 100,
        message: 'Clip analysis complete.',
      });

      return result;
    });
  }
}
