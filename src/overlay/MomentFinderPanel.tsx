import React from 'react';
import {
  extractTranscriptForCurrentMedia,
  TranscriptExtractionResult,
} from '../content/transcriptExtractor';
import {
  findTopMoments,
  MomentCandidate,
  MomentFinderResult,
} from '../ai/momentFinder';
import {
  AnalysisJobToken,
  isJobCancelledError,
} from '../ai/jobCancellation';
import { formatTimestamp } from '../shared/utils';
import { safePlayVideo } from '../shared/playbackDiagnostics';
import {
  transcribeMediaFallback,
  TranscribeMediaFallbackOptions,
  LocalMediaTranscriptionResult,
} from '../ai/localMediaTranscriber';

export type MomentFinderStatus =
  | 'idle'
  | 'extracting'
  | 'transcribing'
  | 'scoring'
  | 'results'
  | 'empty'
  | 'no_transcript'
  | 'audio_unavailable'
  | 'unsupported_livestream'
  | 'unsupported_platform'
  | 'cancelled'
  | 'error';

export type MomentTranscriptSource = 'existing' | 'whisper_local';

export interface MomentBoundsOverride {
  start: number;
  end: number;
}

export type MomentPreviewStatus = 'idle' | 'playing' | 'paused';

export interface SelectedMomentPayload {
  start: number;
  end: number;
  title: string;
}

export interface MomentFinderUiState {
  status: MomentFinderStatus;
  progressText: string;
  moments: MomentCandidate[];
  candidateCount: number;
  message: string | null;
  transcriptSource?: MomentTranscriptSource;
}

export const INITIAL_MOMENT_FINDER_STATE: MomentFinderUiState = {
  status: 'idle',
  progressText: '',
  moments: [],
  candidateCount: 0,
  message: null,
};

/**
 * Clamps candidate [start, end] boundaries to [0, videoDuration] while enforcing
 * start < end with a minimum clip duration (default 1s).
 */
export function clampMomentBounds(
  nextStart: number,
  nextEnd: number,
  videoDuration?: number | null,
  minDuration = 1
): MomentBoundsOverride {
  const safeMin = Math.max(0.5, minDuration);
  const hasKnownDuration =
    typeof videoDuration === 'number' && Number.isFinite(videoDuration) && videoDuration > safeMin;
  const maxDur = hasKnownDuration ? videoDuration : Infinity;

  let start = Number.isFinite(nextStart) ? Math.max(0, nextStart) : 0;
  let end = Number.isFinite(nextEnd) ? Math.max(safeMin, nextEnd) : start + safeMin;

  if (hasKnownDuration) {
    start = Math.min(start, maxDur - safeMin);
    end = Math.min(end, maxDur);
  }

  if (end - start < safeMin) {
    if (nextEnd !== end || start + safeMin > maxDur) {
      start = Math.max(0, end - safeMin);
    } else {
      end = Math.min(maxDur, start + safeMin);
    }
  }

  return {
    start: Number(start.toFixed(2)),
    end: Number(end.toFixed(2)),
  };
}

/**
 * Resolves the effective { start, end, title } payload for future M2.3 Create Clip handoff.
 */
export function getSelectedMomentPayload(
  moments: MomentCandidate[],
  selectedIndex: number | null,
  editedBoundsByIndex: Record<number, MomentBoundsOverride>
): SelectedMomentPayload | null {
  if (selectedIndex === null || selectedIndex < 0 || selectedIndex >= moments.length) {
    return null;
  }
  const moment = moments[selectedIndex];
  const bounds = editedBoundsByIndex[selectedIndex];
  return {
    start: bounds ? bounds.start : moment.start,
    end: bounds ? bounds.end : moment.end,
    title: moment.title,
  };
}

export function isYouTubeAdPlaying(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  if (!doc) return false;
  try {
    return Boolean(doc.querySelector('#movie_player.ad-showing'));
  } catch {
    return false;
  }
}

export interface MomentPreviewControllerDeps {
  getVideo: () => HTMLVideoElement | null;
  playVideo?: (video: HTMLVideoElement) => Promise<{ success: boolean }>;
  isAdPlaying?: () => boolean;
  onStatusChange: (status: MomentPreviewStatus) => void;
  onBlocked?: (reason: string) => void;
}

/**
 * Manages source-video preview playback for a selected Moment Finder range.
 * Always cleans up listeners and polling intervals on stop, switch, navigation, or unmount.
 */
export class MomentPreviewController {
  private readonly deps: MomentPreviewControllerDeps;
  private status: MomentPreviewStatus = 'idle';
  private activeVideo: HTMLVideoElement | null = null;
  private activeBounds: MomentBoundsOverride | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private runId = 0;

  private readonly onTimeUpdate = () => {
    this.checkEndBoundary();
  };

  private readonly onNativePause = () => {
    if (this.status === 'playing' && this.activeVideo?.paused) {
      this.setStatus('paused');
    }
  };

  private readonly onEndedOrEmptied = () => {
    this.stop({ pauseVideo: false });
  };

  constructor(deps: MomentPreviewControllerDeps) {
    this.deps = deps;
  }

  public getStatus(): MomentPreviewStatus {
    return this.status;
  }

  private setStatus(next: MomentPreviewStatus): void {
    if (this.status !== next) {
      this.status = next;
      this.deps.onStatusChange(next);
    }
  }

  private detachListeners(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.activeVideo) {
      this.activeVideo.removeEventListener('timeupdate', this.onTimeUpdate);
      this.activeVideo.removeEventListener('pause', this.onNativePause);
      this.activeVideo.removeEventListener('ended', this.onEndedOrEmptied);
      this.activeVideo.removeEventListener('emptied', this.onEndedOrEmptied);
      this.activeVideo = null;
    }
  }

  private checkEndBoundary(): void {
    if (this.status !== 'playing' || !this.activeVideo || !this.activeBounds) return;
    if (this.activeVideo.currentTime >= this.activeBounds.end - 0.05) {
      this.stop({ pauseVideo: true });
    }
  }

  public async start(bounds: MomentBoundsOverride): Promise<boolean> {
    if (this.deps.isAdPlaying?.()) {
      this.deps.onBlocked?.('Cannot preview moment while an advertisement is playing.');
      return false;
    }

    const video = this.deps.getVideo();
    if (!video) {
      this.deps.onBlocked?.('No active video player found for preview.');
      return false;
    }

    this.detachListeners();
    const myRunId = ++this.runId;
    this.activeVideo = video;
    this.activeBounds = { ...bounds };

    try {
      video.currentTime = bounds.start;
    } catch {
      // Ignore transient seek errors if metadata is still loading
    }

    video.addEventListener('timeupdate', this.onTimeUpdate);
    video.addEventListener('pause', this.onNativePause);
    video.addEventListener('ended', this.onEndedOrEmptied);
    video.addEventListener('emptied', this.onEndedOrEmptied);
    this.pollTimer = setInterval(() => this.checkEndBoundary(), 100);

    this.setStatus('playing');

    const playFn =
      this.deps.playVideo ??
      ((v: HTMLVideoElement) => safePlayVideo(v, { context: 'moment-finder-preview' }));
    const playRes = await playFn(video);

    if (myRunId !== this.runId || this.activeVideo !== video) {
      return false;
    }
    if (!playRes.success) {
      this.stop({ pauseVideo: false });
      return false;
    }
    return true;
  }

  public pause(): void {
    if (this.status !== 'playing' || !this.activeVideo) return;
    this.setStatus('paused');
    try {
      if (!this.activeVideo.paused) {
        this.activeVideo.pause();
      }
    } catch {}
  }

  public async resume(): Promise<boolean> {
    if (this.status !== 'paused' || !this.activeVideo || !this.activeBounds) {
      return false;
    }
    if (this.deps.isAdPlaying?.()) {
      this.deps.onBlocked?.('Cannot resume preview while an advertisement is playing.');
      return false;
    }
    const video = this.activeVideo;
    const myRunId = ++this.runId;

    if (
      video.currentTime < this.activeBounds.start ||
      video.currentTime >= this.activeBounds.end - 0.05
    ) {
      try {
        video.currentTime = this.activeBounds.start;
      } catch {}
    }

    this.setStatus('playing');
    const playFn =
      this.deps.playVideo ??
      ((v: HTMLVideoElement) => safePlayVideo(v, { context: 'moment-finder-preview' }));
    const playRes = await playFn(video);
    if (myRunId !== this.runId || this.activeVideo !== video) {
      return false;
    }
    if (!playRes.success) {
      this.stop({ pauseVideo: false });
      return false;
    }
    return true;
  }

  public updateBounds(nextBounds: MomentBoundsOverride): void {
    this.activeBounds = { ...nextBounds };
    if (!this.activeVideo || this.status === 'idle') return;
    if (this.activeVideo.currentTime < nextBounds.start) {
      try {
        this.activeVideo.currentTime = nextBounds.start;
      } catch {}
    } else if (
      this.status === 'playing' &&
      this.activeVideo.currentTime >= nextBounds.end - 0.05
    ) {
      this.stop({ pauseVideo: true });
    }
  }

  public stop(options: { pauseVideo?: boolean } = {}): void {
    this.runId++;
    const video = this.activeVideo;
    this.detachListeners();
    this.activeBounds = null;
    this.setStatus('idle');
    if (options.pauseVideo && video && !video.paused) {
      try {
        video.pause();
      } catch {}
    }
  }
}

export interface MomentFinderJobDeps {
  url: string;
  videoElement: HTMLVideoElement | null;
  jobToken: AnalysisJobToken;
  signal: AbortSignal;
  onStateUpdate: (next: MomentFinderUiState) => void;
  extractTranscript?: typeof extractTranscriptForCurrentMedia;
  transcribeFallback?: (opts: TranscribeMediaFallbackOptions) => Promise<LocalMediaTranscriptionResult>;
  scoreMoments?: typeof findTopMoments;
}

/**
 * Runs unified Moment Finder extraction + local Whisper fallback + scoring under a guarded job token.
 * Never retains raw TranscriptSegment[] in UI state and discards stale updates.
 */
export async function executeMomentFinderJob(deps: MomentFinderJobDeps): Promise<void> {
  const {
    url,
    videoElement,
    jobToken,
    signal,
    onStateUpdate,
    extractTranscript = extractTranscriptForCurrentMedia,
    transcribeFallback = transcribeMediaFallback,
    scoreMoments = findTopMoments,
  } = deps;

  const commitIfCurrent = (next: MomentFinderUiState): boolean => {
    if (!jobToken.isCurrent() || signal.aborted) return false;
    onStateUpdate(next);
    return true;
  };

  const isDevDiag = Boolean(import.meta.env?.DEV);
  const diagLog = (stage: string, data: Record<string, unknown>) => {
    if (!isDevDiag) return;
    console.debug(`[Clipki MomentFinder][${stage}]`, data);
  };

  if (!commitIfCurrent({
    status: 'extracting',
    progressText: 'Checking platform & existing transcript…',
    moments: [],
    candidateCount: 0,
    message: null,
  })) {
    return;
  }

  try {
    const extraction: TranscriptExtractionResult = await extractTranscript({
      url,
      videoElement,
      restorePanelState: true,
      signal,
    });

    diagLog('extraction', {
      status: extraction.status,
      source: extraction.source,
      platform: extraction.classification.platform,
      kind: extraction.classification.kind,
      language: extraction.language,
      segmentCount: extraction.segments.length,
    });

    if (!jobToken.isCurrent() || signal.aborted || extraction.status === 'cancelled') {
      return;
    }

    if (extraction.status === 'unsupported_livestream') {
      commitIfCurrent({
        status: 'unsupported_livestream',
        progressText: '',
        moments: [],
        candidateCount: 0,
        message:
          extraction.limitation ||
          'Moment Finder is unavailable for active livestreams without DVR history. Use manual clipping (R) instead.',
      });
      return;
    }

    if (extraction.status === 'unsupported_platform') {
      commitIfCurrent({
        status: 'unsupported_platform',
        progressText: '',
        moments: [],
        candidateCount: 0,
        message:
          extraction.limitation ||
          'Moment Finder supports YouTube, Twitch, and Kick prerecorded videos, completed VODs, and Live DVR.',
      });
      return;
    }

    let activeSegments = extraction.segments;
    let transcriptSource: MomentTranscriptSource = 'existing';

    // Step 3: Local Whisper fallback for prerecorded videos & completed VODs without transcripts
    if (extraction.status === 'no_transcript_available' || activeSegments.length === 0) {
      const startSec = 0;
      const endSec =
        videoElement && Number.isFinite(videoElement.duration) && videoElement.duration > 0
          ? videoElement.duration
          : 0;

      if (endSec <= startSec) {
        commitIfCurrent({
          status: 'no_transcript',
          progressText: '',
          moments: [],
          candidateCount: 0,
          message:
            extraction.limitation ||
            'No accessible transcript or playable media duration was found for this video.',
        });
        return;
      }

      transcriptSource = 'whisper_local';

      if (!commitIfCurrent({
        status: 'transcribing',
        progressText: 'No transcript found — checking background audio availability…',
        moments: [],
        candidateCount: 0,
        message: null,
        transcriptSource,
      })) {
        return;
      }

      const fallbackRes = await transcribeFallback({
        videoElement,
        startSec,
        endSec,
        jobToken,
        signal,
        onProgress: (prog) => {
          commitIfCurrent({
            status: 'transcribing',
            progressText: prog.message,
            moments: [],
            candidateCount: 0,
            message: null,
            transcriptSource,
          });
        },
      });

      if (!jobToken.isCurrent() || signal.aborted || fallbackRes.status === 'cancelled') {
        return;
      }

      if (fallbackRes.status === 'audio_unavailable') {
        commitIfCurrent({
          status: 'audio_unavailable',
          progressText: '',
          moments: [],
          candidateCount: 0,
          message:
            fallbackRes.reason ||
            extraction.limitation ||
            'No transcript is available and browser audio capture is unavailable for this stream.',
        });
        return;
      }

      if (fallbackRes.status === 'no_speech') {
        commitIfCurrent({
          status: 'empty',
          progressText: '',
          moments: [],
          candidateCount: 0,
          message: fallbackRes.reason || 'No audible speech was detected in the analyzed footage.',
          transcriptSource,
        });
        return;
      }

      if (fallbackRes.status === 'error' || fallbackRes.segments.length === 0) {
        commitIfCurrent({
          status: 'error',
          progressText: '',
          moments: [],
          candidateCount: 0,
          message: fallbackRes.reason || 'Local Whisper transcription failed.',
          transcriptSource,
        });
        return;
      }

      activeSegments = fallbackRes.segments;
      diagLog('whisper_fallback', {
        status: fallbackRes.status,
        chunksProcessed: fallbackRes.chunksProcessed,
        segmentsGenerated: activeSegments.length,
        analyzedWindowSec: [fallbackRes.analyzedStartSec, fallbackRes.analyzedEndSec],
        timings: fallbackRes.timings,
      });
    }

    if (!commitIfCurrent({
      status: 'scoring',
      progressText: `Analyzing ${activeSegments.length} transcript segments…`,
      moments: [],
      candidateCount: 0,
      message: null,
      transcriptSource,
    })) {
      return;
    }

    const scored: MomentFinderResult = scoreMoments(activeSegments, {
      maxMoments: 10,
      jobToken,
    });

    diagLog('scoring', {
      transcriptSource,
      inputSegments: activeSegments.length,
      candidateCount: scored.candidateCount,
      returnedCount: scored.moments.length,
      topScores: scored.moments.slice(0, 5).map((m) => ({
        start: m.start,
        end: m.end,
        score: m.score,
        tags: m.signalTags,
      })),
    });

    if (!jobToken.isCurrent() || signal.aborted) {
      return;
    }

    if (scored.moments.length === 0) {
      commitIfCurrent({
        status: 'empty',
        progressText: '',
        moments: [],
        candidateCount: scored.candidateCount,
        message: 'No strong clip-worthy moments met the quality threshold in this video.',
        transcriptSource,
      });
      return;
    }

    commitIfCurrent({
      status: 'results',
      progressText: '',
      moments: scored.moments.slice(0, 10),
      candidateCount: scored.candidateCount,
      message: null,
      transcriptSource,
    });
  } catch (err) {
    if (isJobCancelledError(err) || !jobToken.isCurrent() || signal.aborted) {
      return;
    }
    const errMsg = err instanceof Error ? err.message : 'Unexpected error while analyzing moments.';
    commitIfCurrent({
      status: 'error',
      progressText: '',
      moments: [],
      candidateCount: 0,
      message: errMsg,
    });
  }
}

export interface MomentFinderPanelProps {
  state: MomentFinderUiState;
  selectedMomentIndex: number | null;
  editedBoundsByIndex: Record<number, MomentBoundsOverride>;
  previewStatus: MomentPreviewStatus;
  onFindMoments: () => void;
  onCancel: () => void;
  onDismiss?: () => void;
  onSelectMoment: (index: number) => void;
  onPreviewMoment: (index: number) => void;
  onPausePreview: () => void;
  onResumePreview: () => void;
  onStopPreview: () => void;
  onAdjustBounds: (index: number, deltaStart: number, deltaEnd: number) => void;
  onResetBounds: (index: number) => void;
}

export const MomentFinderPanel: React.FC<MomentFinderPanelProps> = ({
  state,
  selectedMomentIndex,
  editedBoundsByIndex,
  previewStatus,
  onFindMoments,
  onCancel,
  onDismiss,
  onSelectMoment,
  onPreviewMoment,
  onPausePreview,
  onResumePreview,
  onStopPreview,
  onAdjustBounds,
  onResetBounds,
}) => {
  const isRunning =
    state.status === 'extracting' ||
    state.status === 'transcribing' ||
    state.status === 'scoring';

  const hasDismissableState =
    state.status === 'results' ||
    state.status === 'empty' ||
    state.status === 'error' ||
    state.status === 'no_transcript' ||
    state.status === 'audio_unavailable' ||
    state.status === 'unsupported_livestream' ||
    state.status === 'unsupported_platform' ||
    state.status === 'cancelled';

  return (
    <section className="clipnu-moment-finder-card" aria-label="Moment Finder">
      <div className="clipnu-moment-finder-header">
        <div className="clipnu-moment-finder-title-wrap">
          <span className="clipnu-moment-finder-title">Moment Finder</span>
        </div>

        <div className="clipnu-moment-finder-header-actions">
          {isRunning ? (
            <button
              type="button"
              className="clipnu-moment-finder-btn secondary"
              onClick={onCancel}
            >
              Cancel
            </button>
          ) : (
            <>
              <button
                type="button"
                className="clipnu-moment-finder-btn primary"
                onClick={onFindMoments}
              >
                {hasDismissableState ? 'Re-scan' : 'Find moments'}
              </button>
              {hasDismissableState && onDismiss && (
                <button
                  type="button"
                  className="clipnu-moment-dismiss-btn"
                  onClick={onDismiss}
                  aria-label="Close Moment Finder results"
                  title="Dismiss"
                >
                  ✕
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {isRunning && (
        <div className="clipnu-moment-finder-status" role="status" aria-live="polite">
          <span className="clipnu-moment-finder-spinner" aria-hidden="true" />
          <span>{state.progressText || 'Analyzing video…'}</span>
        </div>
      )}

      {(state.status === 'no_transcript' ||
        state.status === 'audio_unavailable' ||
        state.status === 'unsupported_livestream' ||
        state.status === 'unsupported_platform' ||
        state.status === 'empty' ||
        state.status === 'cancelled' ||
        state.status === 'error') && (
        <div
          className={`clipnu-moment-finder-notice ${
            state.status === 'error' ||
            state.status === 'unsupported_livestream' ||
            state.status === 'audio_unavailable'
              ? 'warn'
              : ''
          }`}
          role={state.status === 'error' ? 'alert' : 'status'}
        >
          {state.message ||
            (state.status === 'cancelled' ? 'Moment analysis cancelled.' : 'No moments available.')}
        </div>
      )}

      {state.status === 'results' && state.moments.length > 0 && (
        <div className="clipnu-moment-finder-results">
          <div className="clipnu-moment-finder-meta">
            <span>
              {state.moments.length} {state.moments.length === 1 ? 'moment' : 'moments'} found
            </span>
          </div>

          <ul className="clipnu-moment-finder-list">
            {state.moments.map((moment, idx) => {
              const isSelected = selectedMomentIndex === idx;
              const bounds = editedBoundsByIndex[idx] ?? {
                start: moment.start,
                end: moment.end,
              };
              const isModified =
                Math.abs(bounds.start - moment.start) > 0.01 ||
                Math.abs(bounds.end - moment.end) > 0.01;
              const durationSec = Math.max(1, bounds.end - bounds.start);

              return (
                <li
                  key={`${moment.start}-${moment.end}-${idx}`}
                  className={`clipnu-moment-finder-item ${isSelected ? 'selected' : ''}`}
                >
                  <button
                    type="button"
                    className="clipnu-moment-item-select-btn"
                    aria-pressed={isSelected}
                    onClick={() => onSelectMoment(idx)}
                  >
                    <div className="clipnu-moment-item-top">
                      <span className="clipnu-moment-time-chip">
                        {formatTimestamp(bounds.start)} – {formatTimestamp(bounds.end)}
                      </span>
                      <span className="clipnu-moment-score-badge" title={moment.reason}>
                        {Math.round(moment.score * 100)}% Match
                      </span>
                    </div>
                    <div className="clipnu-moment-item-title">{moment.title}</div>
                  </button>

                  {isSelected && (
                    <div className="clipnu-moment-controls">
                      <div className="clipnu-moment-preview-bar">
                        {previewStatus === 'playing' ? (
                          <>
                            <button
                              type="button"
                              className="clipnu-moment-finder-btn secondary"
                              onClick={onPausePreview}
                            >
                              Pause
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-finder-btn secondary"
                              onClick={onStopPreview}
                            >
                              Stop
                            </button>
                          </>
                        ) : previewStatus === 'paused' ? (
                          <>
                            <button
                              type="button"
                              className="clipnu-moment-finder-btn primary"
                              onClick={onResumePreview}
                            >
                              Resume
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-finder-btn secondary"
                              onClick={onStopPreview}
                            >
                              Stop
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="clipnu-moment-finder-btn primary"
                            onClick={() => onPreviewMoment(idx)}
                          >
                            Preview
                          </button>
                        )}
                        <span className="clipnu-moment-duration-label">
                          {formatTimestamp(durationSec)}
                        </span>
                      </div>

                      <div className="clipnu-moment-bounds-grid">
                        <div className="clipnu-moment-bound-row">
                          <span className="clipnu-moment-bound-label">
                            Start ({formatTimestamp(bounds.start)})
                          </span>
                          <div className="clipnu-moment-steppers">
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, -5, 0)}
                            >
                              -5s
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, -1, 0)}
                            >
                              -1s
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, 1, 0)}
                            >
                              +1s
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, 5, 0)}
                            >
                              +5s
                            </button>
                          </div>
                        </div>

                        <div className="clipnu-moment-bound-row">
                          <span className="clipnu-moment-bound-label">
                            End ({formatTimestamp(bounds.end)})
                          </span>
                          <div className="clipnu-moment-steppers">
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, 0, -5)}
                            >
                              -5s
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, 0, -1)}
                            >
                              -1s
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, 0, 1)}
                            >
                              +1s
                            </button>
                            <button
                              type="button"
                              className="clipnu-moment-step-btn"
                              onClick={() => onAdjustBounds(idx, 0, 5)}
                            >
                              +5s
                            </button>
                          </div>
                        </div>
                      </div>

                      {isModified && (
                        <button
                          type="button"
                          className="clipnu-moment-reset-btn"
                          onClick={() => onResetBounds(idx)}
                        >
                          Reset to Original
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
};

export default MomentFinderPanel;
