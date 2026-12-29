import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AiCaptionsData,
  AspectRatioOption,
  CaptionStyleId,
  CompositionRatio,
  FrameRegionSelection,
} from '../shared/types';
import { ensureArchivoFontLoaded } from '../shared/archivoFont';
import { formatTimestamp } from '../shared/utils';
import { planMotionComposition } from '../ai/motionCompositionPlanner';
import { SubjectAnalysisData, detectFacesInVideoFrame } from '../ai/subjectAwareness';
import { MotionCompositionData } from '../shared/motionComposition';
import { renderStyledAiCaptionFrame } from './aiCaptionRenderer';
import { SceneColorTracker } from './colorIntelligence';
import {
  clearMotionSceneLayoutCache,
  renderCompositionSceneFrame,
} from './motionCompositionRenderer';
import { CAPTION_STYLE_IDS, CAPTION_STYLE_PRESETS, getSegmentsForStyle } from './captionStyles';
import { calculateCropRect, getExportDimensions, getSplitLayoutRects } from './renderMath';

export const AVAILABLE_PREVIEW_STYLE_IDS: readonly CaptionStyleId[] = [
  'minimal',
  'dynamic_highlight',
  'editorial',
  'kinetic',
];

export function isCaptionStylePreviewAvailable(styleId: CaptionStyleId): boolean {
  return (AVAILABLE_PREVIEW_STYLE_IDS as readonly string[]).includes(styleId);
}

export interface CaptionStyleModalProps {
  isOpen: boolean;
  videoUrl: string | null;
  aiCaptions: AiCaptionsData;
  initialStyle: CaptionStyleId;
  aspectRatio: AspectRatioOption;
  compositionRatio: CompositionRatio;
  splitPercent?: number;
  swapOrder?: boolean;
  frame1?: FrameRegionSelection | null;
  frame2?: FrameRegionSelection | null;
  isDirectElement?: boolean;
  initialDuration?: number;
  trimStart?: number;
  trimEnd?: number;
  onApply: (styleId: CaptionStyleId) => void;
  onCancel: () => void;
}

export const CaptionStyleModal: React.FC<CaptionStyleModalProps> = ({
  isOpen,
  videoUrl,
  aiCaptions,
  initialStyle,
  aspectRatio,
  compositionRatio,
  splitPercent,
  swapOrder = false,
  frame1 = null,
  frame2 = null,
  isDirectElement = true,
  initialDuration = 0,
  trimStart = 0,
  trimEnd = 0,
  onApply,
  onCancel,
}) => {
  const safeInitial: CaptionStyleId = isCaptionStylePreviewAvailable(initialStyle)
    ? initialStyle
    : 'dynamic_highlight';
  const [draftStyle, setDraftStyle] = useState<CaptionStyleId>(safeInitial);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draftStyleRef = useRef<CaptionStyleId>(draftStyle);
  draftStyleRef.current = draftStyle;

  useEffect(() => {
    if (isOpen) {
      setDraftStyle(isCaptionStylePreviewAvailable(initialStyle) ? initialStyle : 'dynamic_highlight');
    }
  }, [isOpen, initialStyle]);

  useEffect(() => {
    ensureArchivoFontLoaded().catch(() => {});
  }, []);

  const { width: canvasWidth, height: canvasHeight } = useMemo(
    () => getExportDimensions(aspectRatio, '1080p'),
    [aspectRatio]
  );

  const precomputedSegments = useMemo(
    () =>
      draftStyle === 'minimal' || draftStyle === 'dynamic_highlight'
        ? getSegmentsForStyle(aiCaptions, draftStyle)
        : [],
    [aiCaptions, draftStyle]
  );
  const precomputedSegmentsRef = useRef(precomputedSegments);
  precomputedSegmentsRef.current = precomputedSegments;

  const isSplitLayout = Boolean(frame1 && frame2);
  const [subjectAnalysis, setSubjectAnalysis] = useState<SubjectAnalysisData | undefined>(undefined);
  const colorTrackerRef = useRef<SceneColorTracker>(new SceneColorTracker());

  useEffect(() => {
    const video = videoRef.current;
    if (!isOpen || !video || (draftStyle !== 'editorial' && draftStyle !== 'kinetic')) {
      return;
    }
    let cancelled = false;
    const runFaceCheck = async () => {
      if (video.readyState < 2) return;
      const result = await detectFacesInVideoFrame(video);
      if (!cancelled && result.faceBoxes.length > 0) {
        setSubjectAnalysis(result);
      }
    };
    if (video.readyState >= 2) {
      void runFaceCheck();
    } else {
      video.addEventListener('loadeddata', runFaceCheck, { once: true });
    }
    return () => {
      cancelled = true;
      video.removeEventListener('loadeddata', runFaceCheck);
    };
  }, [isOpen, videoUrl, draftStyle]);

  const motionComposition = useMemo<MotionCompositionData | null>(() => {
    if (draftStyle !== 'editorial' && draftStyle !== 'kinetic') {
      return null;
    }
    return planMotionComposition(aiCaptions, draftStyle, {
      aspectRatio,
      isSplitLayout,
      subjectAnalysis,
    });
  }, [aiCaptions, draftStyle, aspectRatio, isSplitLayout, subjectAnalysis]);
  const motionCompositionRef = useRef<MotionCompositionData | null>(motionComposition);
  motionCompositionRef.current = motionComposition;

  // Invalidate cached scene layouts whenever composition, dimensions, or modal state changes
  useEffect(() => {
    clearMotionSceneLayoutCache();
    colorTrackerRef.current.clear();
  }, [motionComposition, canvasWidth, canvasHeight, aspectRatio, isOpen]);

  const topFrame = swapOrder ? frame2 : frame1;
  const bottomFrame = swapOrder ? frame1 : frame2;
  const { rect1, rect2 } = useMemo(
    () =>
      getSplitLayoutRects(
        aspectRatio,
        canvasWidth,
        canvasHeight,
        splitPercent,
        compositionRatio,
        Boolean(topFrame),
        Boolean(bottomFrame)
      ),
    [aspectRatio, canvasWidth, canvasHeight, splitPercent, compositionRatio, topFrame, bottomFrame]
  );

  const drawCurrentFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || video.readyState < 2) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const vW = video.videoWidth || 1920;
    const vH = video.videoHeight || 1080;
    const crop1 = rect1
      ? calculateCropRect(topFrame, rect1.dw, rect1.dh, vW, vH, isDirectElement)
      : null;
    const crop2 = rect2
      ? calculateCropRect(bottomFrame, rect2.dw, rect2.dh, vW, vH, isDirectElement)
      : null;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    if (crop1 && rect1) {
      ctx.drawImage(video, crop1.sx, crop1.sy, crop1.sw, crop1.sh, rect1.dx, rect1.dy, rect1.dw, rect1.dh);
    } else if (!crop2) {
      // Fallback full-frame cover if no crop rects exist
      const srcAspect = vW / vH;
      const dstAspect = canvasWidth / canvasHeight;
      let sx = 0;
      let sy = 0;
      let sw = vW;
      let sh = vH;
      if (srcAspect > dstAspect) {
        sw = vH * dstAspect;
        sx = (vW - sw) / 2;
      } else {
        sh = vW / dstAspect;
        sy = (vH - sh) / 2;
      }
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvasWidth, canvasHeight);
    }
    if (crop2 && rect2) {
      ctx.drawImage(video, crop2.sx, crop2.sy, crop2.sw, crop2.sh, rect2.dx, rect2.dy, rect2.dw, rect2.dh);
    }

    const activeStyle = draftStyleRef.current;
    const activeMotionComp = motionCompositionRef.current;
    const minAnchor = trimStart > 0 ? trimStart : 0;

    if ((activeStyle === 'editorial' || activeStyle === 'kinetic') && activeMotionComp) {
      const firstScene = activeMotionComp.scenes[0];
      const settledFirstStart = firstScene
        ? Math.min(firstScene.end, firstScene.start + 0.18)
        : 0;
      const motionLookupTime =
        video.paused &&
        video.currentTime <= minAnchor + 0.05 &&
        firstScene &&
        video.currentTime < settledFirstStart
          ? settledFirstStart
          : video.currentTime;

      renderCompositionSceneFrame(
        ctx,
        activeMotionComp,
        motionLookupTime,
        { width: canvasWidth, height: canvasHeight, aspectRatio },
        { skipValidation: true, colorTracker: colorTrackerRef.current }
      );
      return;
    }

    const activeSegments = precomputedSegmentsRef.current;
    const captionLookupTime =
      video.paused &&
      video.currentTime <= minAnchor + 0.05 &&
      activeSegments.length > 0 &&
      video.currentTime < activeSegments[0].start
        ? activeSegments[0].start
        : video.currentTime;

    renderStyledAiCaptionFrame(
      ctx,
      aiCaptions,
      captionLookupTime,
      canvasWidth,
      canvasHeight,
      aspectRatio,
      activeStyle,
      { precomputedSegments: activeSegments }
    );
  }, [aiCaptions, aspectRatio, bottomFrame, canvasHeight, canvasWidth, isDirectElement, rect1, rect2, topFrame, trimStart]);

  // Redraw immediately whenever draft style or layout changes while paused
  useEffect(() => {
    if (isOpen) {
      drawCurrentFrame();
    }
  }, [isOpen, draftStyle, drawCurrentFrame]);

  // Video playback & animation loop
  useEffect(() => {
    if (!isOpen || !videoUrl) return;
    const video = videoRef.current;
    if (!video) return;

    let rafId: number | null = null;
    let rfcId: number | null = null;
    let active = true;

    const minTime = trimStart > 0 ? trimStart : 0;
    const maxTime = trimEnd > minTime + 0.2 ? trimEnd : 0;

    const syncDuration = () => {
      if (!active) return;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      }
    };

    const handleLoadedMetadata = () => {
      if (!active) return;
      syncDuration();
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      const startAt = minTime > 0 && (dur === 0 || minTime < dur) ? minTime : 0;
      if (startAt > 0 && Math.abs(video.currentTime - startAt) > 0.05) {
        video.currentTime = startAt;
      }
      setCurrentTime(video.currentTime || startAt);
      if (video.readyState >= 2) {
        drawCurrentFrame();
      }
    };

    const handleLoadedData = () => {
      if (!active) return;
      syncDuration();
      drawCurrentFrame();
    };

    const handleSeeked = () => {
      if (!active) return;
      syncDuration();
      setCurrentTime(video.currentTime);
      drawCurrentFrame();
    };

    const handleEnded = () => {
      if (!active) return;
      setIsPlaying(false);
    };

    const handleError = () => {
      if (!active) return;
      setIsPlaying(false);
    };

    const tick = () => {
      if (!active) return;
      if (maxTime > 0 && video.currentTime >= maxTime) {
        video.pause();
        video.currentTime = minTime;
        setIsPlaying(false);
      }
      setCurrentTime(video.currentTime);
      drawCurrentFrame();

      if (!video.paused && !video.ended) {
        if (typeof (video as any).requestVideoFrameCallback === 'function') {
          rfcId = (video as any).requestVideoFrameCallback(tick);
        } else {
          rafId = requestAnimationFrame(tick);
        }
      }
    };

    const handlePlay = () => {
      setIsPlaying(true);
      tick();
    };
    const handlePause = () => {
      setIsPlaying(false);
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (rfcId !== null && typeof (video as any).cancelVideoFrameCallback === 'function') {
        (video as any).cancelVideoFrameCallback(rfcId);
      }
      drawCurrentFrame();
    };

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('durationchange', syncDuration);
    video.addEventListener('canplay', handleLoadedData);
    video.addEventListener('loadeddata', handleLoadedData);
    video.addEventListener('seeked', handleSeeked);
    video.addEventListener('play', handlePlay);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);

    if (video.readyState >= 1) {
      handleLoadedMetadata();
    }

    return () => {
      active = false;
      video.pause();
      setIsPlaying(false);
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (rfcId !== null && typeof (video as any).cancelVideoFrameCallback === 'function') {
        (video as any).cancelVideoFrameCallback(rfcId);
      }
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('durationchange', syncDuration);
      video.removeEventListener('canplay', handleLoadedData);
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('play', handlePlay);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
    };
  }, [isOpen, videoUrl, trimStart, trimEnd, drawCurrentFrame]);

  // Escape key handler
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onCancel]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (trimEnd > trimStart + 0.2 && video.currentTime >= trimEnd - 0.05) {
        video.currentTime = trimStart;
      }
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [trimStart, trimEnd]);

  const handleScrub = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const nextTime = Number(e.target.value);
    if (Number.isFinite(nextTime)) {
      video.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  }, []);

  if (!isOpen || !videoUrl) return null;

  const resolvedDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : typeof initialDuration === 'number' && Number.isFinite(initialDuration) && initialDuration > 0
      ? initialDuration
      : 0;
  const effectiveMin = trimStart > 0 ? trimStart : 0;
  const effectiveMax =
    trimEnd > effectiveMin + 0.2 ? trimEnd : Math.max(resolvedDuration, 0.2);

  return (
    <div
      className="clipnu-style-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Caption Style Preview"
      onClick={onCancel}
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
    >
      <div className="clipnu-style-modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="clipnu-style-modal-header">
          <div>
            <h3 className="clipnu-style-modal-title">Caption Style Preview</h3>
            <span className="clipnu-style-modal-subtitle">
              Compare styles on your clip before applying
            </span>
          </div>
          <button
            type="button"
            className="clipnu-style-modal-close"
            onClick={onCancel}
            aria-label="Close caption style preview"
          >
            ✕
          </button>
        </div>

        {/* Hidden source video element kept mounted across style switches */}
        <video
          ref={videoRef}
          src={videoUrl}
          playsInline
          preload="auto"
          className="clipnu-style-modal-hidden-video"
        />

        {/* Real-time shared Canvas preview */}
        <div className="clipnu-style-modal-stage">
          <div
            className={`clipnu-style-modal-canvas-frame aspect-${aspectRatio.replace(':', '-')}`}
            onClick={togglePlayPause}
          >
            <canvas
              ref={canvasRef}
              width={canvasWidth}
              height={canvasHeight}
              className="clipnu-style-modal-canvas"
            />
          </div>
        </div>

        {/* Playback & Scrubber Controls */}
        <div className="clipnu-style-modal-controls">
          <button
            type="button"
            className="clipnu-style-modal-play-btn"
            onClick={togglePlayPause}
            aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <polygon points="6,4 20,12 6,20" />
              </svg>
            )}
          </button>
          <input
            type="range"
            min={effectiveMin}
            max={effectiveMax}
            step={0.02}
            value={Math.min(effectiveMax, Math.max(effectiveMin, currentTime))}
            onChange={handleScrub}
            className="clipnu-style-modal-scrubber"
            aria-label="Seek caption preview"
          />
          <span className="clipnu-style-modal-timecode">
            {formatTimestamp(currentTime)} / {formatTimestamp(resolvedDuration > 0 ? effectiveMax : 0)}
          </span>
        </div>

        {/* Live Style Switcher Pills */}
        <div className="clipnu-style-modal-switcher" role="tablist" aria-label="Caption styles">
          {CAPTION_STYLE_IDS.map((id) => {
            const preset = CAPTION_STYLE_PRESETS[id];
            const available = isCaptionStylePreviewAvailable(id);
            const isSelected = draftStyle === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                disabled={!available}
                className={`clipnu-style-modal-pill ${isSelected ? 'active' : ''} ${
                  !available ? 'upcoming' : ''
                }`}
                onClick={() => available && setDraftStyle(id)}
                title={available ? preset.description : `${preset.name} — Coming soon`}
              >
                <span>{preset.name}</span>
                {!available && <span className="clipnu-style-soon-tag">Soon</span>}
              </button>
            );
          })}
        </div>

        {/* Actions */}
        <div className="clipnu-style-modal-actions">
          <button type="button" className="clipnu-style-btn-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="clipnu-style-btn-apply"
            onClick={() => onApply(draftStyle)}
          >
            Apply Style
          </button>
        </div>
      </div>
    </div>
  );
};

export default CaptionStyleModal;
