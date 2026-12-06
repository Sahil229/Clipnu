import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { CompositionRatio, FrameRegionSelection } from '../shared/types';
import { getActiveVideoElement } from '../content/videoBounds';
import { formatTimestamp } from '../shared/utils';
import { reportPlaybackDiagnostic } from '../shared/playbackDiagnostics';
import { breakCaptionLines, computeBubbleLayout } from '../shared/captionBubble';
import { ensureArchivoFontLoaded } from '../shared/archivoFont';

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
  onDurationLoaded?: (dur: number) => void;
  isLoading?: boolean;
  loadingText?: string;
  isDirectElement?: boolean;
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
  ctx.filter = 'contrast(1.04) saturate(1.06)';
  ctx.drawImage(video, cropSx, cropSy, cropSw, cropSh, 0, 0, dW, dH);
  ctx.filter = 'none';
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
  onDurationLoaded,
  isLoading = false,
  loadingText,
  isDirectElement = false,
}) => {
  const screenRef = useRef<HTMLDivElement>(null);
  const isDraggingCaptionRef = useRef(false);

  // Active Zoom & Scale Mode ('top' | 'bottom' | null)
  const [zoomSlice, setZoomSlice] = useState<'top' | 'bottom' | null>(null);

  // Canvas refs for drawing the cropped regions
  const canvas1Ref = useRef<HTMLCanvasElement>(null);
  const canvas2Ref = useRef<HTMLCanvasElement>(null);

  // Video elements for review playback
  const reviewVideoRef = useRef<HTMLVideoElement>(null);
  const lastReviewUrlRef = useRef<string | null>(null);
  const composedVideoRef = useRef<HTMLVideoElement>(null);
  const lastComposedUrlRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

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
  }, [mode, ratio, effectiveSplit]);

  // =========================================================================
  // 1. LIVE PREVIEW RENDER LOOP (RECORDING / READY MODE)
  // Throttled to ~20 FPS to eliminate GPU texture readback contention
  // =========================================================================
  useEffect(() => {
    if (mode !== 'live') return;

    let animId: number;
    let isRunning = true;
    let lastDrawTime = 0;

    const renderLive = (now: number) => {
      if (!isRunning) return;

      // Throttle live canvas updates to ~20 FPS (50ms interval) for 0% compositor lag
      if (now - lastDrawTime >= 50) {
        lastDrawTime = now;
        const video = getActiveVideoElement();
        if (video && video.readyState >= 2) {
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

  // =========================================================================
  // 2. REVIEW PREVIEW RENDERER (REVIEW MODE)
  // =========================================================================
  const renderReviewFrame = useCallback(() => {
    const video = reviewVideoRef.current;
    if (!video || video.readyState < 1) return;

    const vW = video.videoWidth || 1920;
    const vH = video.videoHeight || 1080;

    // Render Frame 1 Top Slice
    if (frame1 && canvas1Ref.current) {
      const c1 = canvas1Ref.current;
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

    // Render Frame 2 Bottom Slice
    if (frame2 && canvas2Ref.current) {
      const c2 = canvas2Ref.current;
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
  }, [frame1, frame2]);

  // Ensure raw review video paints first frame onto canvases immediately upon reviewBlobUrl assignment
  useEffect(() => {
    if (reviewBlobUrl && reviewBlobUrl !== lastReviewUrlRef.current && reviewVideoRef.current) {
      lastReviewUrlRef.current = reviewBlobUrl;
      const vid = reviewVideoRef.current;
      vid.pause();
      setIsPlaying(false);

      const triggerDraw = () => {
        // Skip past the initial 100ms keyframe/border artifact only for fallback tab capture
        if (!isDirectElement && vid.currentTime < 0.12 && isFinite(vid.duration) && vid.duration > 0.5) {
          vid.currentTime = 0.12;
          const onSeek = () => {
            vid.removeEventListener('seeked', onSeek);
            renderReviewFrame();
          };
          vid.addEventListener('seeked', onSeek, { once: true });
        } else {
          renderReviewFrame();
        }
      };

      if (vid.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        triggerDraw();
      } else {
        vid.addEventListener('loadeddata', triggerDraw, { once: true });
        vid.addEventListener('canplay', triggerDraw, { once: true });
      }
    }
  }, [reviewBlobUrl, renderReviewFrame]);

  // Review mode playback animation loop (hardware-synchronized via requestVideoFrameCallback)
  useEffect(() => {
    if (mode !== 'review' || !isPlaying) return;

    let animId: number;
    let rfcId: number | null = null;
    let isRunning = true;
    const vid = reviewVideoRef.current;

    const onFrame = () => {
      if (!isRunning) return;
      renderReviewFrame();
      if (vid && typeof (vid as any).requestVideoFrameCallback === 'function') {
        rfcId = (vid as any).requestVideoFrameCallback(onFrame);
      } else {
        animId = requestAnimationFrame(onFrame);
      }
    };

    if (vid && typeof (vid as any).requestVideoFrameCallback === 'function') {
      rfcId = (vid as any).requestVideoFrameCallback(onFrame);
    } else {
      animId = requestAnimationFrame(onFrame);
    }

    return () => {
      isRunning = false;
      if (animId) cancelAnimationFrame(animId);
      if (rfcId !== null && vid && typeof (vid as any).cancelVideoFrameCallback === 'function') {
        try { (vid as any).cancelVideoFrameCallback(rfcId); } catch {}
      }
    };
  }, [mode, isPlaying, renderReviewFrame]);

  // Redraw when video pauses or seeks or ratio/split changes
  useEffect(() => {
    if (mode === 'review') {
      renderReviewFrame();
    }
  }, [mode, ratio, effectiveSplit, zoomSlice, renderReviewFrame]);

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
      if (isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
        onDurationLoaded?.(video.duration);
      }
      if (!composedBlobUrl) {
        renderReviewFrame();
      }
    }
  };

  const handleTimeUpdate = () => {
    const video = getActiveVideo();
    if (video) {
      if (!video.paused || video.currentTime > 0) {
        setCurrentTime(video.currentTime || 0);
      }
      if (!composedBlobUrl && typeof trimEnd === 'number' && trimEnd > 0 && video.currentTime >= trimEnd) {
        video.pause();
        handleVideoEnded();
        return;
      }
      if (!composedBlobUrl && video.paused) {
        renderReviewFrame();
      }
    }
  };

  const handleVideoEnded = () => {
    setIsPlaying(false);
    const video = getActiveVideo();
    const trimFloor = typeof trimStart === 'number' && trimStart > 0 ? trimStart : 0;
    const safeStart = video ? ((composedBlobUrl || isDirectElement) ? trimFloor : Math.max(trimFloor, Math.min(0.12, (video.duration || 1) * 0.05))) : trimFloor;
    setCurrentTime(safeStart);
    if (video) {
      try {
        video.currentTime = safeStart;
      } catch {}
    }
    if (!composedBlobUrl) {
      renderReviewFrame();
    }
  };

  // Seek preview to trimStart when user adjusts start handle while paused
  useEffect(() => {
    if (mode !== 'review' || composedBlobUrl || typeof trimStart !== 'number') return;
    const vid = reviewVideoRef.current;
    if (vid && vid.paused && isFinite(vid.duration) && vid.duration > 0) {
      const clamped = Math.max(0, Math.min(trimStart, vid.duration - 0.1));
      if (Math.abs(vid.currentTime - clamped) > 0.05) {
        try {
          vid.currentTime = clamped;
          setCurrentTime(clamped);
          renderReviewFrame();
        } catch {}
      }
    }
  }, [trimStart, mode, composedBlobUrl, renderReviewFrame]);

  // Dedicated Play / Pause toggle
  const togglePlayPause = async (e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    const video = getActiveVideo();
    if (!video) return;

    if (video.paused) {
      const trimFloor = typeof trimStart === 'number' && trimStart > 0 ? trimStart : 0;
      const safeStart = (composedBlobUrl || isDirectElement) ? trimFloor : Math.max(trimFloor, 0.12);
      const effectiveEnd = typeof trimEnd === 'number' && trimEnd > safeStart ? trimEnd : video.duration;
      if (isFinite(effectiveEnd) && effectiveEnd > 0 && (video.currentTime >= effectiveEnd - 0.05 || video.currentTime < safeStart)) {
        video.currentTime = safeStart;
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
      const relativeY = moveEvent.clientY - rect.top;
      const percent = Math.min(Math.max(Math.round((relativeY / rect.height) * 100), 20), 80);
      onSplitPercentChange?.(percent);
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

      const panDeltaX = -(deltaX / sliceW) / currentScale;
      const panDeltaY = -(deltaY / sliceH) / currentScale;

      const newPanX = Math.max(-0.6, Math.min(0.6, initialPanX + panDeltaX));
      const newPanY = Math.max(-0.6, Math.min(0.6, initialPanY + panDeltaY));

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

      const nextScale = Math.max(1.0, Math.min(2.5, Math.round((initialScale + dist * 0.01) * 100) / 100));
      updater((prev) => (prev ? { ...prev, scale: nextScale } : null));
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Zoom Mode Mouse Wheel Zoom
  const handleZoomWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const targetFrame = zoomSlice === 'top' ? frame1 : frame2;
    const updater = zoomSlice === 'top' ? onUpdateFrame1 : onUpdateFrame2;
    if (!targetFrame || !updater) return;

    const currentScale = targetFrame.scale || 1.0;
    const step = e.deltaY < 0 ? 0.08 : -0.08;
    const nextScale = Math.max(1.0, Math.min(2.5, Math.round((currentScale + step) * 100) / 100));
    updater((prev) => (prev ? { ...prev, scale: nextScale } : null));
  };

  return (
    <div className="clipnu-phone-preview-col">
      {/* Smartphone frame in live mode, clean sharp 9:16 rectangle in review mode */}
      <div className={`clipnu-phone-frame ${mode === 'review' ? 'review-mode-viewport' : ''}`}>
        {/* Screen container */}
        <div
          className={`clipnu-phone-screen ${mode === 'review' ? 'review-mode-viewport' : ''}`}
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
              onCanPlay={handleLoadedMetadata}
              onSeeked={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
              onEnded={handleVideoEnded}
              onPlay={() => {
                setIsPlaying(true);
                renderReviewFrame();
              }}
              onPlaying={() => {
                setIsPlaying(true);
                renderReviewFrame();
              }}
              onPause={() => setIsPlaying(false)}
              onWaiting={() => setIsPlaying(false)}
              onError={(e) => {
                const err = e.currentTarget.error;
                if (err && err.code !== 1) {
                  reportPlaybackDiagnostic('PhonePreview:reviewVideo:onError', e.currentTarget, err);
                }
              }}
            />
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
                style={{ height: `${topPercent}%` }}
                onDoubleClick={() => handleSliceDoubleClick('top')}
                title="Double-click to zoom & scale frame"
              >
                {frame1 ? (
                  <>
                    <canvas ref={canvas1Ref} className="clipnu-slice-canvas" />

                    {/* Active Zoom & Scale Overlay for Top Frame */}
                    {zoomSlice === 'top' && (
                      <div
                        className="clipnu-zoom-active-overlay"
                        onMouseDown={handleZoomPanMouseDown}
                        onWheel={handleZoomWheel}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag inside to center video • Drag corners to scale"
                      >
                        <div className="clipnu-zoom-crop-border" />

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

                        {/* Zoom Scale Readout + Reset + Apply */}
                        <div className="clipnu-zoom-toolbar" onMouseDown={(e) => e.stopPropagation()}>
                          <span className="clipnu-zoom-scale-pill">
                            {(frame1.scale || 1.0).toFixed(1)}×
                          </span>
                          {((frame1.scale && frame1.scale > 1.01) || (frame1.panOffset && (frame1.panOffset.x !== 0 || frame1.panOffset.y !== 0))) && (
                            <button
                              type="button"
                              className="clipnu-zoom-reset-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateFrame1?.((prev) => (prev ? { ...prev, scale: 1.0, panOffset: { x: 0, y: 0 } } : null));
                              }}
                              title="Reset zoom and pan"
                              aria-label="Reset zoom and pan"
                            >
                              ↺ Reset
                            </button>
                          )}
                        </div>

                        {/* Small Blue Check Circle Button (Top-Right) */}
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
                  className="clipnu-preview-divider-bar"
                  style={{ top: `${topPercent}%` }}
                  onMouseDown={handleDividerMouseDown}
                  title="Drag up or down to adjust split ratio"
                >
                  <div className="clipnu-divider-line" />
                  <div className="clipnu-divider-grab-handle" />
                </div>
              )}

              {/* BOTTOM SLICE (Double-click to enter Zoom & Scale Mode) */}
              {!isSingleFrame1 && (
              <div
                className={`clipnu-phone-slice frame-bottom ${!frame2 ? 'unselected' : 'has-selection'} ${mode === 'review' ? 'sharp-corners' : ''}`}
                style={{ height: `${bottomPercent}%` }}
                onDoubleClick={() => handleSliceDoubleClick('bottom')}
                title="Double-click to zoom & scale frame"
              >
                {frame2 ? (
                  <>
                    <canvas ref={canvas2Ref} className="clipnu-slice-canvas" />

                    {/* Active Zoom & Scale Overlay for Bottom Frame */}
                    {zoomSlice === 'bottom' && (
                      <div
                        className="clipnu-zoom-active-overlay"
                        onMouseDown={handleZoomPanMouseDown}
                        onWheel={handleZoomWheel}
                        onClick={(e) => e.stopPropagation()}
                        title="Drag inside to center video • Drag corners to scale"
                      >
                        <div className="clipnu-zoom-crop-border" />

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

                        {/* Zoom Scale Readout + Reset + Apply */}
                        <div className="clipnu-zoom-toolbar" onMouseDown={(e) => e.stopPropagation()}>
                          <span className="clipnu-zoom-scale-pill">
                            {(frame2.scale || 1.0).toFixed(1)}×
                          </span>
                          {((frame2.scale && frame2.scale > 1.01) || (frame2.panOffset && (frame2.panOffset.x !== 0 || frame2.panOffset.y !== 0))) && (
                            <button
                              type="button"
                              className="clipnu-zoom-reset-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateFrame2?.((prev) => (prev ? { ...prev, scale: 1.0, panOffset: { x: 0, y: 0 } } : null));
                              }}
                              title="Reset zoom and pan"
                              aria-label="Reset zoom and pan"
                            >
                              ↺ Reset
                            </button>
                          )}
                        </div>

                        {/* Small Blue Check Circle Button (Top-Right) */}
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
                  title="Click and drag vertically to adjust position"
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

      <div className="clipnu-live-preview-label">
        {mode === 'live' && <span className="clipnu-live-indicator-dot" />}
        <span>{mode === 'live' ? 'Live Preview' : 'Clip Preview (9:16)'}</span>
      </div>
    </div>
  );
};

export default PhonePreview;
