import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { AiCaptionsData, AspectRatioOption, BrandingConfig, CompositionRatio, FrameRegionSelection } from '../shared/types';
import { findActiveAiCaption } from '../ai/captionSegmenter';
import { getActiveVideoElement } from '../content/videoBounds';
import { formatTimestamp } from '../shared/utils';
import { reportPlaybackDiagnostic } from '../shared/playbackDiagnostics';
import { breakCaptionLines, computeBubbleLayout } from '../shared/captionBubble';
import { ensureArchivoFontLoaded } from '../shared/archivoFont';
import { computeResponsiveBrandingFit, formatBrandingHandle, getBrandingPreviewPositionStyle } from './brandingOverlay';
import { calculateCropRect } from './renderMath';

export interface AlignedSliceGeometryParams {
  vW: number;
  vH: number;
  frame: FrameRegionSelection;
  outW: number;
  outH: number;
  outX: number;
  outY: number;
  isDirectElement: boolean;
}

export function calculateAlignedSliceGeometry({
  vW,
  vH,
  frame,
  outW,
  outH,
  outX,
  outY,
  isDirectElement,
}: AlignedSliceGeometryParams) {
  let sx = frame.normalized.x * vW;
  let sy = frame.normalized.y * vH;
  let sw = frame.normalized.width * vW;
  let sh = frame.normalized.height * vH;

  if (!isDirectElement && frame.contentBounds && frame.viewport && frame.viewport.width > 0) {
    const scaleX = vW / frame.viewport.width;
    const scaleY = vH / frame.viewport.height;
    const videoX = frame.contentBounds.left * scaleX;
    const videoY = frame.contentBounds.top * scaleY;
    const videoW = frame.contentBounds.width * scaleX;
    const videoH = frame.contentBounds.height * scaleY;
    sx = Math.max(0, videoX + frame.normalized.x * videoW);
    sy = Math.max(0, videoY + frame.normalized.y * videoH);
    sw = Math.min(vW - sx, frame.normalized.width * videoW);
    sh = Math.min(vH - sy, frame.normalized.height * videoH);
  }
  if (sw <= 0 || sh <= 0 || outW <= 0 || outH <= 0) return null;

  const userScale =
    typeof frame.scale === 'number' && Number.isFinite(frame.scale)
      ? Math.max(0.4, Math.min(3.0, frame.scale))
      : 1.0;
  const panX = frame.panOffset?.x || 0;
  const panY = frame.panOffset?.y || 0;

  const coverScale = Math.max(outW / sw, outH / sh);
  const fullW = sw * coverScale * userScale;
  const fullH = sh * coverScale * userScale;
  const sliceCenterX = outX + outW / 2;
  const sliceCenterY = outY + outH / 2;
  const fullX = sliceCenterX - fullW / 2 - panX * outW * userScale;
  const fullY = sliceCenterY - fullH / 2 - panY * outH * userScale;

  return { sx, sy, sw, sh, fullX, fullY, fullW, fullH, outX, outY };
}

export interface PhonePreviewProps {
  mode: 'live' | 'review' | 'idle';
  ratio: CompositionRatio;
  splitPercent?: number;
  onSplitPercentChange?: (percent: number) => void;
  captionText: string;
  captionColor: 'white' | 'black';
  captionY: number;
  onCaptionYChange: (y: number) => void;
  thumbnailUrl: string | null;
  frame1?: FrameRegionSelection | null;
  frame2?: FrameRegionSelection | null;
  onUpdateFrame1?: (updater: (prev: FrameRegionSelection | null) => FrameRegionSelection | null) => void;
  onUpdateFrame2?: (updater: (prev: FrameRegionSelection | null) => FrameRegionSelection | null) => void;
  reviewBlobUrl?: string | null;
  composedBlobUrl?: string | null;
  initialDuration?: number;
  trimStart?: number;
  trimEnd?: number;
  trimmingActive?: boolean;
  onDurationLoaded?: (dur: number) => void;
  isLoading?: boolean;
  loadingText?: string;
  isDirectElement?: boolean;
  branding?: BrandingConfig;
  aspectRatio?: AspectRatioOption;
  aiCaptions?: AiCaptionsData | null;
}

// Helper to draw video content with proportional cover-fitting and interactive scale/pan
function drawCoverCropped(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dW: number,
  dH: number,
  scale: number = 1.0,
  panX: number = 0,
  panY: number = 0
) {
  if (sw <= 0 || sh <= 0 || dW <= 0 || dH <= 0) return;

  const vW = video.videoWidth || 1920;
  const vH = video.videoHeight || 1080;

  // Apply interactive user zoom (scale >= 1.0) and pan offset
  const userScale = Math.max(1.0, scale);
  const scaledSw = sw / userScale;
  const scaledSh = sh / userScale;
  const centerX = sx + sw / 2 + panX * sw;
  const centerY = sy + sh / 2 + panY * sh;

  sx = Math.max(0, Math.min(vW - scaledSw, centerX - scaledSw / 2));
  sy = Math.max(0, Math.min(vH - scaledSh, centerY - scaledSh / 2));
  sw = scaledSw;
  sh = scaledSh;

  sx = Math.max(0, Math.min(vW - 10, sx));
  sy = Math.max(0, Math.min(vH - 10, sy));
  sw = Math.max(10, Math.min(vW - sx, sw));
  sh = Math.max(10, Math.min(vH - sy, sh));

  const sourceAspect = sw / sh;
  const destAspect = dW / dH;
  let cropSx = sx;
  let cropSy = sy;
  let cropSw = sw;
  let cropSh = sh;

  if (sourceAspect > destAspect) {
    cropSw = sh * destAspect;
    cropSx = sx + (sw - cropSw) / 2;
  } else if (sourceAspect < destAspect) {
    cropSh = sw / destAspect;
    cropSy = sy + (sh - cropSh) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, cropSx, cropSy, cropSw, cropSh, 0, 0, dW, dH);
}

export const PhonePreview: React.FC<PhonePreviewProps> = ({
  mode,
  ratio,
  splitPercent = 50,
  onSplitPercentChange,
  captionText,
  captionColor,
  captionY,
  onCaptionYChange,
  thumbnailUrl,
  frame1,
  frame2,
  onUpdateFrame1,
  onUpdateFrame2,
  reviewBlobUrl,
  composedBlobUrl,
  initialDuration,
  trimStart,
  trimEnd,
  trimmingActive = false,
  onDurationLoaded,
  isLoading = false,
  loadingText,
  isDirectElement = false,
  branding,
  aspectRatio = '9:16',
  aiCaptions,
}) => {
  const isHorizontalLayout = aspectRatio === '16:9' || aspectRatio === '1:1';
  const aspectCssClass = `aspect-${aspectRatio.replace(':', '-')}`;
  const screenRef = useRef<HTMLDivElement>(null);
  const isDraggingCaptionRef = useRef(false);

  // Active Zoom & Scale Mode ('top' | 'bottom' | null)
  const [zoomSlice, setZoomSlice] = useState<'top' | 'bottom' | null>(null);
  const zoomOverlayRef = useRef<HTMLDivElement | null>(null);

  const getMinZoomScale = useCallback((_frame?: FrameRegionSelection | null) => {
    return 0.4;
  }, []);

  // Canvas refs for drawing the cropped regions
  const canvas1Ref = useRef<HTMLCanvasElement>(null);
  const canvas2Ref = useRef<HTMLCanvasElement>(null);
  const bgContextCanvasRef = useRef<HTMLCanvasElement>(null);

  // Video elements for review playback
  const reviewVideoRef = useRef<HTMLVideoElement>(null);
  const lastReviewUrlRef = useRef<string | null>(null);
  const composedVideoRef = useRef<HTMLVideoElement>(null);
  const lastComposedUrlRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const prevTrimStartRef = useRef<number | undefined>(trimStart);
  const trimOriginPendingRef = useRef<boolean>(false);
  const pendingSeekRef = useRef<{ video: HTMLVideoElement; target: number } | null>(null);

  // Serialize seeks and defer until HAVE_CURRENT_DATA so WebM MediaRecorder streams never receive concurrent seeks
  const safeSeekVideo = useCallback((vid: HTMLVideoElement, targetTime: number, onAfterSeek?: () => void) => {
    if (!vid || !Number.isFinite(targetTime) || targetTime < 0) return;

    const executeSeek = () => {
      if (vid.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        const onReady = () => {
          vid.removeEventListener('loadeddata', onReady);
          safeSeekVideo(vid, targetTime, onAfterSeek);
        };
        vid.addEventListener('loadeddata', onReady, { once: true });
        return;
      }
      if (vid.seeking) {
        pendingSeekRef.current = { video: vid, target: targetTime };
        return;
      }
      try {
        vid.currentTime = targetTime;
        const onSeeked = () => {
          vid.removeEventListener('seeked', onSeeked);
          const next = pendingSeekRef.current;
          if (next && next.video === vid) {
            const nextTarget = next.target;
            pendingSeekRef.current = null;
            if (Math.abs(nextTarget - vid.currentTime) > 0.03) {
              safeSeekVideo(vid, nextTarget, onAfterSeek);
              return;
            }
          }
          onAfterSeek?.();
        };
        vid.addEventListener('seeked', onSeeked, { once: true });
      } catch {}
    };

    executeSeek();
  }, []);

  const effectiveDuration =
    isFinite(duration) && duration > 0
      ? duration
      : typeof initialDuration === 'number' && isFinite(initialDuration) && initialDuration > 0
      ? initialDuration
      : 0;

  // Fluid split heights (100% single-frame when only one frame is selected, or clamped 20%-80% dual split)
  const hasFrame1 = Boolean(frame1);
  const hasFrame2 = Boolean(frame2);
  const isSingleFrame1 = hasFrame1 && !hasFrame2;
  const isSingleFrame2 = !hasFrame1 && hasFrame2;
  const isDualFrame = hasFrame1 && hasFrame2;

  const effectiveSplit = typeof splitPercent === 'number' && splitPercent >= 20 && splitPercent <= 80 ? splitPercent : 50;
  const topPercent = isSingleFrame1 ? 100 : isSingleFrame2 ? 0 : effectiveSplit;
  const bottomPercent = isSingleFrame2 ? 100 : isSingleFrame1 ? 0 : 100 - effectiveSplit;

  useEffect(() => {
    ensureArchivoFontLoaded().catch(() => {});
  }, []);

  const activeAiMatch = useMemo(() => {
    if (!aiCaptions?.segments?.length) return null;
    const lookupTime =
      currentTime > 0
        ? currentTime
        : typeof trimStart === 'number' && trimStart > 0
        ? trimStart
        : aiCaptions.segments[0]?.start ?? 0;
    return findActiveAiCaption(aiCaptions.segments, lookupTime);
  }, [aiCaptions, currentTime, trimStart]);

  const activeAiFontSize = useMemo(() => {
    if (!activeAiMatch?.segment?.words?.length) return 13;
    const previewWidth = screenRef.current?.clientWidth || (aspectRatio === '16:9' ? 320 : 212);
    const maxInner = Math.max(100, previewWidth * 0.9 - 24);
    const longestWordChars = activeAiMatch.segment.words.reduce((m, w) => Math.max(m, w.word.length), 0);
    const estWidth = longestWordChars * 13 * 0.62;
    if (estWidth <= maxInner) return 13;
    return Math.max(8.5, Math.floor((13 * (maxInner / estWidth)) * 10) / 10);
  }, [activeAiMatch, aspectRatio]);

  const brandingFontSize = useMemo(() => {
    if (!branding?.enabled) return 10;
    const handle = formatBrandingHandle(branding.handle);
    if (!handle) return 10;
    const previewWidth = screenRef.current?.clientWidth || (aspectRatio === '16:9' ? 320 : 212);
    return computeResponsiveBrandingFit(handle, previewWidth, 10, 7, 8, 12).fontSize;
  }, [branding?.enabled, branding?.handle, aspectRatio]);

  // Authentic Instagram Reels Caption Bubble Layout for Phone Preview
  const previewLayout = useMemo(() => {
    if (!captionText || !captionText.trim()) return null;
    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    if (!mCtx) return null;
    // Archivo Medium font, 13.5px preview scale (corresponds to 56px Full HD master)
    const fontSize = 13.5;
    const captionFont = `500 ${fontSize}px "Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`;
    mCtx.font = captionFont;
    const maxTextWidth = 158;
    const lines = breakCaptionLines(captionText, (s) => mCtx.measureText(s).width, maxTextWidth);
    return computeBubbleLayout(lines, (s) => mCtx.measureText(s).width, fontSize, 0.24);
  }, [captionText]);

  // Ensure composed video is ready at first frame upon URL assignment
  useEffect(() => {
    if (composedBlobUrl && composedBlobUrl !== lastComposedUrlRef.current && composedVideoRef.current) {
      lastComposedUrlRef.current = composedBlobUrl;
      const vid = composedVideoRef.current;
      vid.pause();
      setIsPlaying(false);
    } else if (!composedBlobUrl) {
      lastComposedUrlRef.current = null;
      lastReviewUrlRef.current = null;
      setZoomSlice(null);
      setIsPlaying(false);
    }
  }, [composedBlobUrl]);

  // Cached preview canvas dimensions (prevents layout thrashing during review & live rendering)
  const reviewD1WRef = useRef(300);
  const reviewD1HRef = useRef(200);
  const reviewD2WRef = useRef(300);
  const reviewD2HRef = useRef(200);

  useEffect(() => {
    if (canvas1Ref.current) {
      const w = canvas1Ref.current.clientWidth || 300;
      const h = canvas1Ref.current.clientHeight || 200;
      if (canvas1Ref.current.width !== w || canvas1Ref.current.height !== h) {
        canvas1Ref.current.width = w;
        canvas1Ref.current.height = h;
      }
      reviewD1WRef.current = w;
      reviewD1HRef.current = h;
    }
    if (canvas2Ref.current) {
      const w = canvas2Ref.current.clientWidth || 300;
      const h = canvas2Ref.current.clientHeight || 200;
      if (canvas2Ref.current.width !== w || canvas2Ref.current.height !== h) {
        canvas2Ref.current.width = w;
        canvas2Ref.current.height = h;
      }
      reviewD2WRef.current = w;
      reviewD2HRef.current = h;
    }
  }, [mode, ratio, effectiveSplit, aspectRatio, composedBlobUrl]);

  // =========================================================================
  // 1. LIVE PREVIEW RENDER LOOP (RECORDING / READY MODE)
  // Throttled to ~20 FPS to eliminate GPU texture readback contention
  // =========================================================================
  useEffect(() => {
    if (mode !== 'live') return;

    let animId: number;
    let isRunning = true;
    let lastDrawTime = 0;
    let drewPausedFrame = false;

    const renderLive = (now: number) => {
      if (!isRunning) return;

      // Throttle live canvas updates to ~20 FPS (50ms interval) and skip redundant draws while paused
      if (now - lastDrawTime >= 50) {
        lastDrawTime = now;
        const video = getActiveVideoElement();
        if (video && video.readyState >= 2 && (!video.paused || !drewPausedFrame)) {
          drewPausedFrame = video.paused;
          const vW = video.videoWidth || 1920;
          const vH = video.videoHeight || 1080;

          // Render Frame 1 Live Slice
          if (frame1 && canvas1Ref.current) {
            const c1 = canvas1Ref.current;
            const ctx1 = c1.getContext('2d');
            if (ctx1) {
              let sx = Math.max(0, frame1.normalized.x * vW);
              let sy = Math.max(0, frame1.normalized.y * vH);
              let sw = Math.min(vW - sx, frame1.normalized.width * vW);
              let sh = Math.min(vH - sy, frame1.normalized.height * vH);

              if (sw > 0 && sh > 0) {
                const dW = reviewD1WRef.current;
                const dH = reviewD1HRef.current;
                drawCoverCropped(
                  ctx1,
                  video,
                  sx,
                  sy,
                  sw,
                  sh,
                  dW,
                  dH,
                  frame1.scale || 1.0,
                  frame1.panOffset?.x || 0,
                  frame1.panOffset?.y || 0
                );
              }
            }
          }

          // Render Frame 2 Live Slice
          if (frame2 && canvas2Ref.current) {
            const c2 = canvas2Ref.current;
            const ctx2 = c2.getContext('2d');
            if (ctx2) {
              let sx = Math.max(0, frame2.normalized.x * vW);
              let sy = Math.max(0, frame2.normalized.y * vH);
              let sw = Math.min(vW - sx, frame2.normalized.width * vW);
              let sh = Math.min(vH - sy, frame2.normalized.height * vH);

              if (sw > 0 && sh > 0) {
                const dW = reviewD2WRef.current;
                const dH = reviewD2HRef.current;
                drawCoverCropped(
                  ctx2,
                  video,
                  sx,
                  sy,
                  sw,
                  sh,
                  dW,
                  dH,
                  frame2.scale || 1.0,
                  frame2.panOffset?.x || 0,
                  frame2.panOffset?.y || 0
                );
              }
            }
          }
        }
      }

      animId = requestAnimationFrame(renderLive);
    };

    animId = requestAnimationFrame(renderLive);

    return () => {
      isRunning = false;
      if (animId) cancelAnimationFrame(animId);
    };
  }, [mode, frame1, frame2]);

  // Unified pixel-aligned preview-only 2D transform:
  // Maps the complete original selected capture area [sx, sy, sw, sh] into the workspace
  // so the output frame (canvas1/canvas2) and dimmed context canvas (bgContextCanvasRef)
  // align to the exact subpixel. Export pipeline in composerV2.ts is untouched.
  const computeAlignedGeometry = useCallback(
    (
      video: HTMLVideoElement,
      frame: FrameRegionSelection,
      outW: number,
      outH: number,
      outX: number,
      outY: number
    ) => {
      return calculateAlignedSliceGeometry({
        vW: video.videoWidth || 1920,
        vH: video.videoHeight || 1080,
        frame,
        outW,
        outH,
        outX,
        outY,
        isDirectElement,
      });
    },
    [isDirectElement]
  );

  const drawFrameWithParity = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      video: HTMLVideoElement,
      frame: FrameRegionSelection,
      dW: number,
      dH: number
    ) => {
      const geo = computeAlignedGeometry(video, frame, dW, dH, 0, 0);
      if (!geo) return;

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, dW, dH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        video,
        geo.sx,
        geo.sy,
        geo.sw,
        geo.sh,
        geo.fullX - geo.outX,
        geo.fullY - geo.outY,
        geo.fullW,
        geo.fullH
      );
    },
    [computeAlignedGeometry]
  );

  // Render full original selected capture area in workspace background during zoom/reposition mode
  const renderZoomContextBackground = useCallback(
    (video: HTMLVideoElement) => {
      const bgCanvas = bgContextCanvasRef.current;
      if (!bgCanvas || !zoomSlice || mode !== 'review' || composedBlobUrl) return;
      const activeFrame = zoomSlice === 'top' ? frame1 : frame2;
      if (!activeFrame) return;

      const bgW = bgCanvas.clientWidth || 440;
      const bgH = bgCanvas.clientHeight || 340;
      if (bgCanvas.width !== bgW || bgCanvas.height !== bgH) {
        bgCanvas.width = bgW;
        bgCanvas.height = bgH;
      }
      const bgCtx = bgCanvas.getContext('2d');
      if (!bgCtx) return;

      const sliceEl = zoomSlice === 'top' ? canvas1Ref.current : canvas2Ref.current;
      const sliceRect = sliceEl?.getBoundingClientRect();
      const bgRect = bgCanvas.getBoundingClientRect();

      const outW =
        sliceEl?.clientWidth ||
        (sliceRect && sliceRect.width > 0 ? sliceRect.width : 0) ||
        screenRef.current?.clientWidth ||
        175;
      const outH =
        sliceEl?.clientHeight ||
        (sliceRect && sliceRect.height > 0 ? sliceRect.height : 0) ||
        screenRef.current?.clientHeight ||
        312;

      const outX =
        sliceRect && bgRect.width > 0 ? sliceRect.left - bgRect.left : (bgW - outW) / 2;
      const outY =
        sliceRect && bgRect.height > 0 ? sliceRect.top - bgRect.top : (bgH - outH) / 2;

      const geo = computeAlignedGeometry(video, activeFrame, outW, outH, outX, outY);
      if (!geo) return;

      bgCtx.fillStyle = '#000000';
      bgCtx.fillRect(0, 0, bgW, bgH);
      bgCtx.imageSmoothingEnabled = true;
      bgCtx.imageSmoothingQuality = 'high';
      bgCtx.drawImage(video, geo.sx, geo.sy, geo.sw, geo.sh, geo.fullX, geo.fullY, geo.fullW, geo.fullH);
    },
    [zoomSlice, mode, composedBlobUrl, frame1, frame2, computeAlignedGeometry]
  );

  // =========================================================================
  // 2. REVIEW PREVIEW RENDERER (REVIEW MODE)
  // =========================================================================
  const renderReviewFrame = useCallback(() => {
    const video = reviewVideoRef.current;
    if (!video || video.readyState < 1) return;

    renderZoomContextBackground(video);

    const vW = video.videoWidth || 1920;
    const vH = video.videoHeight || 1080;

    // Render Frame 1 Top Slice
    if (frame1 && canvas1Ref.current) {
      const c1 = canvas1Ref.current;
      if (c1.clientWidth > 0 && c1.clientHeight > 0 && (c1.width !== c1.clientWidth || c1.height !== c1.clientHeight)) {
        c1.width = c1.clientWidth;
        c1.height = c1.clientHeight;
      }
      reviewD1WRef.current = c1.clientWidth || reviewD1WRef.current;
      reviewD1HRef.current = c1.clientHeight || reviewD1HRef.current;
      const ctx1 = c1.getContext('2d');
      if (ctx1) {
        let sx = Math.max(0, frame1.normalized.x * vW);
        let sy = Math.max(0, frame1.normalized.y * vH);
        let sw = Math.min(vW - sx, frame1.normalized.width * vW);
        let sh = Math.min(vH - sy, frame1.normalized.height * vH);

        // Map tab-capture coordinates to video region (only if not directly capturing video element)
        if (!isDirectElement && frame1.contentBounds && frame1.viewport && frame1.viewport.width > 0) {
          const scaleX = vW / frame1.viewport.width;
          const scaleY = vH / frame1.viewport.height;
          const videoX = frame1.contentBounds.left * scaleX;
          const videoY = frame1.contentBounds.top * scaleY;
          const videoW = frame1.contentBounds.width * scaleX;
          const videoH = frame1.contentBounds.height * scaleY;

          sx = Math.max(0, videoX + frame1.normalized.x * videoW);
          sy = Math.max(0, videoY + frame1.normalized.y * videoH);
          sw = Math.min(vW - sx, frame1.normalized.width * videoW);
          sh = Math.min(vH - sy, frame1.normalized.height * videoH);
        }

        if (sw > 0 && sh > 0) {
          const dW = reviewD1WRef.current;
          const dH = reviewD1HRef.current;
          drawFrameWithParity(ctx1, video, frame1, dW, dH);
        }
      }
    }

    // Render Frame 2 Bottom Slice
    if (frame2 && canvas2Ref.current) {
      const c2 = canvas2Ref.current;
      if (c2.clientWidth > 0 && c2.clientHeight > 0 && (c2.width !== c2.clientWidth || c2.height !== c2.clientHeight)) {
        c2.width = c2.clientWidth;
        c2.height = c2.clientHeight;
      }
      reviewD2WRef.current = c2.clientWidth || reviewD2WRef.current;
      reviewD2HRef.current = c2.clientHeight || reviewD2HRef.current;
      const ctx2 = c2.getContext('2d');
      if (ctx2) {
        let sx = Math.max(0, frame2.normalized.x * vW);
        let sy = Math.max(0, frame2.normalized.y * vH);
        let sw = Math.min(vW - sx, frame2.normalized.width * vW);
        let sh = Math.min(vH - sy, frame2.normalized.height * vH);

        // Map tab-capture coordinates to video region (only if not directly capturing video element)
        if (!isDirectElement && frame2.contentBounds && frame2.viewport && frame2.viewport.width > 0) {
          const scaleX = vW / frame2.viewport.width;
          const scaleY = vH / frame2.viewport.height;
          const videoX = frame2.contentBounds.left * scaleX;
          const videoY = frame2.contentBounds.top * scaleY;
          const videoW = frame2.contentBounds.width * scaleX;
          const videoH = frame2.contentBounds.height * scaleY;

          sx = Math.max(0, videoX + frame2.normalized.x * videoW);
          sy = Math.max(0, videoY + frame2.normalized.y * videoH);
          sw = Math.min(vW - sx, frame2.normalized.width * videoW);
          sh = Math.min(vH - sy, frame2.normalized.height * videoH);
        }

        if (sw > 0 && sh > 0) {
          const dW = reviewD2WRef.current;
          const dH = reviewD2HRef.current;
          drawFrameWithParity(ctx2, video, frame2, dW, dH);
        }
      }
    }
  }, [frame1, frame2, aspectRatio, isDirectElement, drawFrameWithParity, renderZoomContextBackground]);

  // Ensure raw review video paints first frame onto canvases immediately upon reviewBlobUrl assignment
  useEffect(() => {
    if (reviewBlobUrl && reviewBlobUrl !== lastReviewUrlRef.current && reviewVideoRef.current) {
      lastReviewUrlRef.current = reviewBlobUrl;
      setPlaybackError(null);
      const vid = reviewVideoRef.current;
      vid.pause();
      setIsPlaying(false);

      const triggerDraw = () => {
        if (vid.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
        // Skip past the initial 100ms keyframe/border artifact only for fallback tab capture
        if (!isDirectElement && vid.currentTime < 0.12 && isFinite(vid.duration) && vid.duration > 0.5) {
          safeSeekVideo(vid, 0.12, () => renderReviewFrame());
        } else {
          renderReviewFrame();
        }
      };

      if (vid.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        triggerDraw();
      } else {
        vid.addEventListener('loadeddata', triggerDraw, { once: true });
      }
    }
  }, [reviewBlobUrl, renderReviewFrame]);

  // Review mode playback animation loop (hardware-synchronized via requestVideoFrameCallback)
  useEffect(() => {
    if (mode !== 'review' || !isPlaying || composedBlobUrl) return;

    // Pause raw review video when composed video is active to avoid dual decoding
    if (composedBlobUrl && reviewVideoRef.current && !reviewVideoRef.current.paused) {
      reviewVideoRef.current.pause();
    }

    let animId: number;
    let rfcId: number | null = null;
    let isRunning = true;
    let lastSyncedTime = -1;
    const syncInterval = aiCaptions?.segments?.length ? 0.08 : 0.15;
    const vid = reviewVideoRef.current;

    const onFrame = (_now?: number, metadata?: { mediaTime?: number }) => {
      if (!isRunning) return;
      if (vid) {
        const frameTime =
          typeof metadata?.mediaTime === 'number' && Number.isFinite(metadata.mediaTime)
            ? metadata.mediaTime
            : vid.currentTime || 0;
        if (typeof trimEnd === 'number' && trimEnd > 0 && frameTime >= trimEnd - 0.03) {
          vid.pause();
          setIsPlaying(false);
          const safeStart = typeof trimStart === 'number' && trimStart > 0 ? trimStart : 0;
          trimOriginPendingRef.current = true;
          setCurrentTime(safeStart);
          safeSeekVideo(vid, safeStart, () => renderReviewFrame());
          return;
        }
        if (Math.abs(frameTime - lastSyncedTime) >= syncInterval) {
          lastSyncedTime = frameTime;
          setCurrentTime(frameTime);
        }
      }
      renderReviewFrame();
      if (vid && typeof (vid as any).requestVideoFrameCallback === 'function') {
        rfcId = (vid as any).requestVideoFrameCallback(onFrame);
      } else {
        animId = requestAnimationFrame(() => onFrame());
      }
    };

    if (vid && typeof (vid as any).requestVideoFrameCallback === 'function') {
      rfcId = (vid as any).requestVideoFrameCallback(onFrame);
    } else {
      animId = requestAnimationFrame(() => onFrame());
    }

    return () => {
      isRunning = false;
      if (animId) cancelAnimationFrame(animId);
      if (rfcId !== null && vid && typeof (vid as any).cancelVideoFrameCallback === 'function') {
        try { (vid as any).cancelVideoFrameCallback(rfcId); } catch {}
      }
    };
  }, [mode, isPlaying, composedBlobUrl, renderReviewFrame, trimStart, trimEnd, aiCaptions?.segments?.length]);

  // Redraw when video pauses or seeks or ratio/split/aspectRatio changes
  useEffect(() => {
    if (mode !== 'review') return;
    renderReviewFrame();
    const rafId = requestAnimationFrame(() => renderReviewFrame());
    return () => cancelAnimationFrame(rafId);
  }, [mode, ratio, effectiveSplit, aspectRatio, zoomSlice, renderReviewFrame]);

  // Close zoom mode on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && zoomSlice) {
        setZoomSlice(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [zoomSlice]);

  // Video element event listeners
  const getActiveVideo = useCallback(() => {
    return composedBlobUrl ? composedVideoRef.current : reviewVideoRef.current;
  }, [composedBlobUrl]);

  const handleLoadedMetadata = () => {
    const video = getActiveVideo();
    if (video) {
      const resolvedDur =
        isFinite(video.duration) && video.duration > 0
          ? video.duration
          : typeof initialDuration === 'number' && isFinite(initialDuration) && initialDuration > 0
          ? initialDuration
          : 0;
      if (resolvedDur > 0) {
        setDuration(resolvedDur);
        onDurationLoaded?.(resolvedDur);
      }
      if (!composedBlobUrl) {
        renderReviewFrame();
      }
    }
  };

  const handleTimeUpdate = () => {
    const video = getActiveVideo();
    if (!video) return;
    // During active playback, requestVideoFrameCallback (onFrame) handles time sync and trimEnd
    // without redundant mid-playback React state updates.
    if (video.paused) {
      if (video.currentTime > 0) {
        setCurrentTime(video.currentTime || 0);
      }
      if (!composedBlobUrl) {
        renderReviewFrame();
      }
    }
  };

  const handleVideoEnded = () => {
    setIsPlaying(false);
    const video = getActiveVideo();
    const trimFloor = !composedBlobUrl && typeof trimStart === 'number' && trimStart > 0 ? trimStart : 0;
    const safeStart = video ? ((composedBlobUrl || isDirectElement) ? trimFloor : Math.max(trimFloor, Math.min(0.12, (video.duration || 1) * 0.05))) : trimFloor;
    setCurrentTime(safeStart);
    if (video) {
      safeSeekVideo(video, safeStart, () => {
        if (!composedBlobUrl) {
          renderReviewFrame();
        }
      });
    } else if (!composedBlobUrl) {
      renderReviewFrame();
    }
  };

  // Automatically pause preview when user begins trimming
  useEffect(() => {
    if (!trimmingActive || mode !== 'review') return;
    const vid = getActiveVideo();
    if (vid && !vid.paused) {
      vid.pause();
      setIsPlaying(false);
    }
  }, [trimmingActive, mode, getActiveVideo]);

  // Clamp playhead inside [trimStart, trimEnd] while paused and record trimStart as new playback origin
  useEffect(() => {
    if (mode !== 'review' || composedBlobUrl) return;
    const vid = reviewVideoRef.current;
    if (!vid) return;

    const startChanged = prevTrimStartRef.current !== trimStart;
    prevTrimStartRef.current = trimStart;
    if (startChanged) {
      trimOriginPendingRef.current = true;
    }

    // Never seek mid-playback when only renderReviewFrame/duration dependencies update
    if (!vid.paused) return;

    const minBound = typeof trimStart === 'number' && trimStart >= 0 ? trimStart : 0;
    const rawDur = isFinite(vid.duration) && vid.duration > 0 ? vid.duration : effectiveDuration;
    const maxBound =
      typeof trimEnd === 'number' && trimEnd > minBound
        ? trimEnd
        : rawDur > 0
        ? rawDur
        : minBound;

    const cur = vid.currentTime || 0;
    let targetTime = cur;
    if (startChanged) {
      targetTime = minBound;
    } else if (cur < minBound) {
      targetTime = minBound;
    } else if (maxBound > minBound && cur > maxBound) {
      targetTime = maxBound;
    }

    if (vid.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Math.abs(targetTime - cur) > 0.03) {
      setCurrentTime(targetTime);
      safeSeekVideo(vid, targetTime, () => renderReviewFrame());
    } else if (startChanged) {
      setCurrentTime(minBound);
    }
  }, [trimStart, trimEnd, effectiveDuration, mode, composedBlobUrl, safeSeekVideo]);

  // Dedicated Play / Pause toggle (respects trimStart playback origin without async seek races)
  const togglePlayPause = async (e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    const video = getActiveVideo();
    if (!video) return;

    if (video.paused) {
      const trimFloor = !composedBlobUrl && typeof trimStart === 'number' && trimStart >= 0 ? trimStart : 0;
      const safeStart = (composedBlobUrl || isDirectElement) ? trimFloor : Math.max(trimFloor, 0.12);
      const rawDur = isFinite(video.duration) && video.duration > 0 ? video.duration : effectiveDuration;
      const effectiveEnd = typeof trimEnd === 'number' && trimEnd > safeStart ? trimEnd : rawDur;
      const needsOriginSeek =
        trimOriginPendingRef.current ||
        video.currentTime < safeStart - 0.05 ||
        (isFinite(effectiveEnd) && effectiveEnd > 0 && video.currentTime >= effectiveEnd - 0.05);

      trimOriginPendingRef.current = false;

      if (needsOriginSeek && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        setCurrentTime(safeStart);
        await new Promise<void>((resolve) => {
          safeSeekVideo(video, safeStart, () => resolve());
        });
      }

      setIsPlaying(true);
      if (!composedBlobUrl) {
        renderReviewFrame();
      }
      try {
        await video.play();
      } catch (err: any) {
        if (err?.name === 'NotAllowedError') {
          video.muted = true;
          setIsMuted(true);
          try {
            await video.play();
            setIsPlaying(true);
          } catch {
            setIsPlaying(false);
          }
        } else if (err?.name !== 'AbortError') {
          setIsPlaying(false);
          reportPlaybackDiagnostic('PhonePreview:togglePlayPause', video, err);
        } else {
          setIsPlaying(false);
        }
      }
    } else {
      video.pause();
      setIsPlaying(false);
      if (!composedBlobUrl) {
        renderReviewFrame();
      }
    }
  };

  // Caption drag listener
  const handleCaptionMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      isDraggingCaptionRef.current = true;

      const screenEl = screenRef.current;
      if (!screenEl) return;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!isDraggingCaptionRef.current) return;
        const rect = screenEl.getBoundingClientRect();
        const relativeY = moveEvent.clientY - rect.top;
        const percent = Math.min(Math.max((relativeY / rect.height) * 100, 10), 90);
        onCaptionYChange(Math.round(percent));
      };

      const handleMouseUp = () => {
        isDraggingCaptionRef.current = false;
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [onCaptionYChange]
  );

  // Draggable Split Divider listener
  const handleDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const screenEl = screenRef.current;
    if (!screenEl) return;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const rect = screenEl.getBoundingClientRect();
      if (isHorizontalLayout) {
        const relativeX = moveEvent.clientX - rect.left;
        const percent = Math.min(Math.max(Math.round((relativeX / rect.width) * 100), 20), 80);
        onSplitPercentChange?.(percent);
      } else {
        const relativeY = moveEvent.clientY - rect.top;
        const percent = Math.min(Math.max(Math.round((relativeY / rect.height) * 100), 20), 80);
        onSplitPercentChange?.(percent);
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Double-Click to enter Zoom Mode
  const handleSliceDoubleClick = (slice: 'top' | 'bottom') => {
    if (composedBlobUrl) {
      onSplitPercentChange?.(splitPercent);
    }
    setZoomSlice(slice);
  };

  // Zoom Mode Pan Drag
  const handleZoomPanMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const targetFrame = zoomSlice === 'top' ? frame1 : frame2;
    const updater = zoomSlice === 'top' ? onUpdateFrame1 : onUpdateFrame2;
    if (!targetFrame || !updater) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const initialPanX = targetFrame.panOffset?.x || 0;
    const initialPanY = targetFrame.panOffset?.y || 0;
    const currentScale = targetFrame.scale || 1.0;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;

      const sliceEl = zoomSlice === 'top' ? canvas1Ref.current : canvas2Ref.current;
      const sliceW = sliceEl?.clientWidth || 260;
      const sliceH = sliceEl?.clientHeight || 200;

      const panDeltaX = -(deltaX / (sliceW * currentScale));
      const panDeltaY = -(deltaY / (sliceH * currentScale));

      const newPanX = Math.max(-0.85, Math.min(0.85, initialPanX + panDeltaX));
      const newPanY = Math.max(-0.85, Math.min(0.85, initialPanY + panDeltaY));

      updater((prev) => (prev ? { ...prev, panOffset: { x: newPanX, y: newPanY } } : null));
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Zoom Mode Corner Scaling Drag
  const handleCornerScaleMouseDown = (e: React.MouseEvent, corner: 'nw' | 'ne' | 'sw' | 'se') => {
    e.preventDefault();
    e.stopPropagation();
    const targetFrame = zoomSlice === 'top' ? frame1 : frame2;
    const updater = zoomSlice === 'top' ? onUpdateFrame1 : onUpdateFrame2;
    if (!targetFrame || !updater) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const initialScale = targetFrame.scale || 1.0;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;

      // Dragging outward from frame center increases scale; dragging inward decreases scale
      let dist = 0;
      if (corner === 'se') {
        dist = (deltaX + deltaY) / 2;
      } else if (corner === 'ne') {
        dist = (deltaX - deltaY) / 2;
      } else if (corner === 'sw') {
        dist = (-deltaX + deltaY) / 2;
      } else if (corner === 'nw') {
        dist = (-deltaX - deltaY) / 2;
      }

      const minScale = getMinZoomScale(targetFrame);
      const nextScale = Math.max(minScale, Math.min(3.0, Math.round((initialScale + dist * 0.01) * 100) / 100));
      updater((prev) => (prev ? { ...prev, scale: nextScale } : null));
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Non-passive wheel listener for Zoom Mode (prevents "Unable to preventDefault inside passive event listener invocation")
  useEffect(() => {
    const el = zoomOverlayRef.current;
    if (!el || !zoomSlice) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const targetFrame = zoomSlice === 'top' ? frame1 : frame2;
      const updater = zoomSlice === 'top' ? onUpdateFrame1 : onUpdateFrame2;
      if (!targetFrame || !updater) return;

      const minScale = getMinZoomScale(targetFrame);
      const currentScale = targetFrame.scale || 1.0;
      const step = e.deltaY < 0 ? 0.1 : -0.1;
      const nextScale = Math.max(minScale, Math.min(3.0, Math.round((currentScale + step) * 100) / 100));
      updater((prev) => (prev ? { ...prev, scale: nextScale } : null));
    };

    el.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleNativeWheel);
  }, [zoomSlice, frame1, frame2, onUpdateFrame1, onUpdateFrame2, getMinZoomScale]);

  return (
    <div className="clipnu-phone-preview-col">
      {/* Full-width dark workspace with dimmed original capture area visible during zoom/pan */}
      <div className={mode === 'review' ? 'clipnu-preview-fullwidth-workspace' : 'clipnu-preview-live-workspace'}>
      {mode === 'review' && !composedBlobUrl && zoomSlice !== null && (
        <canvas ref={bgContextCanvasRef} className="clipnu-preview-context-canvas" aria-hidden="true" />
      )}
      {/* Smartphone frame in live mode, clean sharp rectangle in review mode */}
      <div className={`clipnu-phone-frame ${mode === 'review' ? 'review-mode-viewport' : ''} ${aspectCssClass}`}>
        {/* Screen container */}
        <div
          className={`clipnu-phone-screen ${mode === 'review' ? 'review-mode-viewport' : ''} ${aspectCssClass} ${isHorizontalLayout ? 'horizontal-split' : ''}`}
          ref={screenRef}
          onClick={() => {
            if (zoomSlice) setZoomSlice(null);
          }}
        >
          {/* HTML5 video element for Review playback */}
          {mode === 'review' && !composedBlobUrl && reviewBlobUrl && (
            <video
              ref={reviewVideoRef}
              src={reviewBlobUrl}
              playsInline
              preload="auto"
              muted={isMuted}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                pointerEvents: 'none',
                zIndex: 0,
              }}
              onLoadedMetadata={handleLoadedMetadata}
              onLoadedData={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
              onEnded={handleVideoEnded}
              onPlay={() => {
                setPlaybackError(null);
                setIsPlaying(true);
                renderReviewFrame();
              }}
              onPlaying={() => {
                setPlaybackError(null);
                setIsPlaying(true);
                renderReviewFrame();
              }}
              onPause={() => setIsPlaying(false)}
              onWaiting={() => setIsPlaying(false)}
              onError={(e) => {
                const err = e.currentTarget.error;
                if (err && err.code !== 1) {
                  reportPlaybackDiagnostic('PhonePreview:reviewVideo:onError', e.currentTarget, err);
                  setIsPlaying(false);
                  setPlaybackError('Preview decoder error. Click Retry to reload clip.');
                }
              }}
            />
          )}

          {playbackError && mode === 'review' && !composedBlobUrl && (
            <div className="clipnu-preview-decode-error" role="alert">
              <span>{playbackError}</span>
              <button
                type="button"
                className="clipnu-ai-mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setPlaybackError(null);
                  lastReviewUrlRef.current = null;
                  const vid = reviewVideoRef.current;
                  if (vid) {
                    vid.load();
                  }
                }}
              >
                Retry
              </button>
            </div>
          )}

          {mode === 'review' && composedBlobUrl ? (
            /* Rendered 1080×1920 Composed Output View (Full-Frame 9:16, Clean) */
            <div
              className="clipnu-composed-screen-wrap"
              onDoubleClick={() => handleSliceDoubleClick('top')}
              title="Double-click to re-edit frames"
            >
              <video
                ref={composedVideoRef}
                src={composedBlobUrl}
                playsInline
                preload="auto"
                muted={isMuted}
                loop
                className="clipnu-composed-screen-video"
                onLoadedMetadata={handleLoadedMetadata}
                onLoadedData={handleLoadedMetadata}
                onCanPlay={handleLoadedMetadata}
                onSeeked={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onEnded={handleVideoEnded}
                onPlay={() => setIsPlaying(true)}
                onPlaying={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onWaiting={() => setIsPlaying(false)}
                onError={(e) => {
                  const err = e.currentTarget.error;
                  if (err && err.code !== 1 && composedBlobUrl) {
                    reportPlaybackDiagnostic('PhonePreview:composedVideo:onError', e.currentTarget, err);
                  }
                }}
              />
            </div>
          ) : (
            <>
              {/* TOP SLICE (Double-click to enter Zoom & Scale Mode) */}
              {!isSingleFrame2 && (
              <div
                className={`clipnu-phone-slice frame-top ${!frame1 ? 'unselected' : 'has-selection'} ${mode === 'review' ? 'sharp-corners' : ''}`}
                style={isHorizontalLayout ? { width: `${topPercent}%`, height: '100%' } : { height: `${topPercent}%` }}
                onDoubleClick={() => handleSliceDoubleClick('top')}
                title="Double-click to zoom & scale frame"
              >
                {frame1 ? (
                  <>
                    <canvas ref={canvas1Ref} className="clipnu-slice-canvas" />

                    {/* Active Zoom & Scale Overlay for Top Frame */}
                    {zoomSlice === 'top' && (
                      <div
                        ref={zoomOverlayRef}
                        className="clipnu-zoom-active-overlay"
                        onMouseDown={handleZoomPanMouseDown}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag inside to center video • Drag corners to scale"
                      >
                        <div className="clipnu-zoom-crop-border" />
                        <div className="clipnu-zoom-thirds-grid" aria-hidden="true">
                          <span /><span /><span /><span />
                        </div>

                        {/* 4 Corner Handles */}
                        <div
                          className="clipnu-crop-handle handle-nw"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'nw')}
                          title="Drag corner to scale"
                        />
                        <div
                          className="clipnu-crop-handle handle-ne"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'ne')}
                          title="Drag corner to scale"
                        />
                        <div
                          className="clipnu-crop-handle handle-sw"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'sw')}
                          title="Drag corner to scale"
                        />
                        <div
                          className="clipnu-crop-handle handle-se"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'se')}
                          title="Drag corner to scale"
                        />

                        {/* Reset Icon + Blue Check Circle Button (Top-Right inside workspace) */}
                        <div className="clipnu-zoom-top-actions" onMouseDown={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="clipnu-zoom-reset-icon-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateFrame1?.((prev) => (prev ? { ...prev, scale: 1.0, panOffset: { x: 0, y: 0 } } : null));
                            }}
                            title="Reset zoom and pan"
                            aria-label="Reset zoom and pan"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                              <path d="M3 3v5h5" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="clipnu-zoom-check-circle-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setZoomSlice(null);
                            }}
                            title="Apply Zoom"
                            aria-label="Apply Zoom"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="clipnu-slice-unselected">
                    <span className="clipnu-slice-title">Frame 1</span>
                    <span className="clipnu-slice-sub">Not selected</span>
                  </div>
                )}
              </div>
              )}

              {/* SLEEK MINIMAL HAIRLINE DRAGGABLE DIVIDER BAR (Dual-frame only) */}
              {!composedBlobUrl && isDualFrame && (
                <div
                  className={`clipnu-preview-divider-bar ${isHorizontalLayout ? 'vertical-divider' : ''}`}
                  style={isHorizontalLayout ? { left: `${topPercent}%` } : { top: `${topPercent}%` }}
                  onMouseDown={handleDividerMouseDown}
                  role="slider"
                  tabIndex={0}
                  aria-label="Split screen divider"
                  aria-orientation={isHorizontalLayout ? 'horizontal' : 'vertical'}
                  aria-valuemin={20}
                  aria-valuemax={80}
                  aria-valuenow={effectiveSplit}
                  onKeyDown={(e) => {
                    if (!onSplitPercentChange) return;
                    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      onSplitPercentChange(Math.max(20, effectiveSplit - 2));
                    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      onSplitPercentChange(Math.min(80, effectiveSplit + 2));
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      onSplitPercentChange(20);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      onSplitPercentChange(80);
                    }
                  }}
                  title={
                    isHorizontalLayout
                      ? 'Drag left or right (or use Arrow keys) to adjust split ratio'
                      : 'Drag up or down (or use Arrow keys) to adjust split ratio'
                  }
                >
                  <div className="clipnu-divider-line" />
                  <div className="clipnu-divider-grab-handle" />
                </div>
              )}

              {/* BOTTOM SLICE (Double-click to enter Zoom & Scale Mode) */}
              {!isSingleFrame1 && (
              <div
                className={`clipnu-phone-slice frame-bottom ${!frame2 ? 'unselected' : 'has-selection'} ${mode === 'review' ? 'sharp-corners' : ''}`}
                style={isHorizontalLayout ? { width: `${bottomPercent}%`, height: '100%' } : { height: `${bottomPercent}%` }}
                onDoubleClick={() => handleSliceDoubleClick('bottom')}
                title="Double-click to zoom & scale frame"
              >
                {frame2 ? (
                  <>
                    <canvas ref={canvas2Ref} className="clipnu-slice-canvas" />

                    {/* Active Zoom & Scale Overlay for Bottom Frame */}
                    {zoomSlice === 'bottom' && (
                      <div
                        ref={zoomOverlayRef}
                        className="clipnu-zoom-active-overlay"
                        onMouseDown={handleZoomPanMouseDown}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag inside to center video • Drag corners to scale"
                      >
                        <div className="clipnu-zoom-crop-border" />
                        <div className="clipnu-zoom-thirds-grid" aria-hidden="true">
                          <span /><span /><span /><span />
                        </div>

                        {/* 4 Corner Handles */}
                        <div
                          className="clipnu-crop-handle handle-nw"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'nw')}
                          title="Drag corner to scale"
                        />
                        <div
                          className="clipnu-crop-handle handle-ne"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'ne')}
                          title="Drag corner to scale"
                        />
                        <div
                          className="clipnu-crop-handle handle-sw"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'sw')}
                          title="Drag corner to scale"
                        />
                        <div
                          className="clipnu-crop-handle handle-se"
                          onMouseDown={(e) => handleCornerScaleMouseDown(e, 'se')}
                          title="Drag corner to scale"
                        />

                        {/* Reset Icon + Blue Check Circle Button (Top-Right inside workspace) */}
                        <div className="clipnu-zoom-top-actions" onMouseDown={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="clipnu-zoom-reset-icon-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateFrame2?.((prev) => (prev ? { ...prev, scale: 1.0, panOffset: { x: 0, y: 0 } } : null));
                            }}
                            title="Reset zoom and pan"
                            aria-label="Reset zoom and pan"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                              <path d="M3 3v5h5" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="clipnu-zoom-check-circle-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setZoomSlice(null);
                            }}
                            title="Apply Zoom"
                            aria-label="Apply Zoom"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="clipnu-slice-unselected">
                    <span className="clipnu-slice-title">Frame 2</span>
                    <span className="clipnu-slice-sub">Not selected</span>
                  </div>
                )}
              </div>
              )}

              {/* Dynamic Notched Hugging Caption Bubble (TikTok / Reels Style - Default & Only) */}
              {previewLayout && (
                <div
                  className={`clipnu-phone-caption-box ${captionColor}`}
                  style={{
                    top: `${captionY}%`,
                    width: `${previewLayout.maxBoxWidth}px`,
                    height: `${previewLayout.totalHeight}px`,
                  }}
                  onMouseDown={handleCaptionMouseDown}
                  onClick={(e) => e.stopPropagation()}
                  role="slider"
                  tabIndex={0}
                  aria-label="Caption vertical position"
                  aria-valuemin={10}
                  aria-valuemax={90}
                  aria-valuenow={captionY}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      e.stopPropagation();
                      onCaptionYChange(Math.max(10, captionY - 2));
                    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      e.stopPropagation();
                      onCaptionYChange(Math.min(90, captionY + 2));
                    }
                  }}
                  title="Click and drag vertically (or use Arrow keys) to adjust position"
                >
                  <svg
                    className="clipnu-caption-bubble-svg"
                    width={previewLayout.maxBoxWidth}
                    height={previewLayout.totalHeight}
                    viewBox={`0 0 ${previewLayout.maxBoxWidth} ${previewLayout.totalHeight}`}
                  >
                    <path
                      d={previewLayout.svgPath}
                      fill={captionColor === 'white' ? '#FFFFFF' : '#000000'}
                    />
                  </svg>
                  <div className="clipnu-caption-text-layer">
                    {previewLayout.lines.map((lineItem, idx) => (
                      <div
                        key={idx}
                        className="clipnu-caption-line"
                        style={{
                          height: `${previewLayout.lineHeight}px`,
                        }}
                      >
                        {lineItem.text}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* AI Auto-Captions Preview Overlay (Bottom Safe Zone) */}
          {activeAiMatch && (
            <div
              className={`clipnu-ai-caption-preview aspect-${aspectRatio.replace(':', '-')}`}
              aria-live="off"
            >
              <div
                className="clipnu-ai-caption-pill"
                style={{ fontSize: `${activeAiFontSize}px` }}
              >
                {activeAiMatch.segment.words.map((w, idx) => (
                  <span
                    key={`${activeAiMatch.segmentIndex}-${idx}`}
                    className={`clipnu-ai-caption-word ${
                      idx === activeAiMatch.activeWordIndex ? 'active' : ''
                    }`}
                  >
                    {w.word}
                    {idx < activeAiMatch.segment.words.length - 1 ? ' ' : ''}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Creator Branding Preview Badge */}
          {branding?.enabled && formatBrandingHandle(branding.handle) && (
            <div
              className="clipnu-phone-branding-badge"
              style={{
                ...getBrandingPreviewPositionStyle(branding.position),
                opacity: branding.opacity,
                fontSize: `${brandingFontSize}px`,
              }}
              title="Creator handle preview"
            >
              {formatBrandingHandle(branding.handle)}
            </div>
          )}

          {/* BOTTOM CONTROL BAR: Dedicated Play/Pause Button on Left, Timecode on Right */}
          {mode === 'review' && (
            <div className="clipnu-phone-bottom-bar" onClick={(e) => e.stopPropagation()}>
              {/* Dedicated Glass Play/Pause Button (Bottom Left) */}
              <button
                type="button"
                className="clipnu-phone-play-btn"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
                onClick={togglePlayPause}
                title={isPlaying ? 'Pause video' : 'Play video'}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="#ffffff">
                    <rect x="5" y="4" width="4.5" height="16" rx="1.5" />
                    <rect x="14.5" y="4" width="4.5" height="16" rx="1.5" />
                  </svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="#ffffff" style={{ marginLeft: '2px' }}>
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                )}
              </button>

              {/* Clean timestamp badge (Bottom Right) */}
              {effectiveDuration > 0 && (
                <div className="clipnu-phone-time-badge">
                  <span>
                    {formatTimestamp(Math.floor(currentTime))} / {formatTimestamp(Math.floor(effectiveDuration))}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {mode === 'live' && (
        <div className="clipnu-live-preview-label">
          <span className="clipnu-live-indicator-dot" />
          <span>Live Preview</span>
        </div>
      )}
      </div>
    </div>
  );
};

export default PhonePreview;
