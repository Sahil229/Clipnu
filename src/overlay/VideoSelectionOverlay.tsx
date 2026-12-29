import React, { useState, useEffect, useRef, useCallback } from 'react';
import { FrameRegionSelection, NormalizedRect, VideoContentBounds, CompositionRatio } from '../shared/types';
import { getVideoContentBounds } from '../content/videoBounds';

type ResizeHandleType = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export function getSliceAspectRatio(frameId: 'frame1' | 'frame2', ratio: CompositionRatio): number {
  let topHeight = 960;
  if (ratio === '30/70') topHeight = Math.round(1920 * 0.3);
  else if (ratio === '70/30') topHeight = Math.round(1920 * 0.7);
  const bottomHeight = 1920 - topHeight;
  return frameId === 'frame1' ? 1080 / topHeight : 1080 / bottomHeight;
}

interface VideoSelectionOverlayProps {
  activeFrame: 'frame1' | 'frame2' | null;
  onSetActiveFrame: (frame: 'frame1' | 'frame2' | null) => void;
  frame1: FrameRegionSelection | null;
  frame2: FrameRegionSelection | null;
  onUpdateFrame1: (sel: FrameRegionSelection | null) => void;
  onUpdateFrame2: (sel: FrameRegionSelection | null) => void;
  isOverlayOpen: boolean;
  ratio: CompositionRatio;
  workflowState: 'ready' | 'recording' | 'review';
}

export const VideoSelectionOverlay: React.FC<VideoSelectionOverlayProps> = ({
  activeFrame,
  onSetActiveFrame,
  frame1,
  frame2,
  onUpdateFrame1,
  onUpdateFrame2,
  isOverlayOpen,
  ratio,
  workflowState,
}) => {
  const isRecording = workflowState === 'recording';
  const [contentBounds, setContentBounds] = useState<VideoContentBounds | null>(null);

  // In-progress drawing state
  const [drawingRect, setDrawingRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const isDrawingRef = useRef(false);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);

  // In-progress moving / resizing state
  const activeInteractionRef = useRef<{
    type: 'move' | ResizeHandleType;
    frameId: 'frame1' | 'frame2';
    startMouseX: number;
    startMouseY: number;
    initialRect: { x: number; y: number; width: number; height: number };
  } | null>(null);

  // Update visible video content bounds on scroll, resize, fullscreen, or timer
  const updateBounds = useCallback(() => {
    const bounds = getVideoContentBounds();
    setContentBounds(bounds);
  }, []);

  useEffect(() => {
    updateBounds();
    window.addEventListener('resize', updateBounds);
    window.addEventListener('scroll', updateBounds, true);
    document.addEventListener('fullscreenchange', updateBounds);

    const interval = window.setInterval(updateBounds, 1000);

    return () => {
      window.removeEventListener('resize', updateBounds);
      window.removeEventListener('scroll', updateBounds, true);
      document.removeEventListener('fullscreenchange', updateBounds);
      clearInterval(interval);
    };
  }, [updateBounds]);

  // Handle Escape key to cancel selection mode or active draw
  useEffect(() => {
    if (!activeFrame) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDrawingRect(null);
        isDrawingRef.current = false;
        onSetActiveFrame(null);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onSetActiveFrame(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [activeFrame, onSetActiveFrame]);

  // Helper to convert normalized rect into current pixel rect
  const toPixels = (norm: NormalizedRect, bounds: VideoContentBounds) => {
    return {
      x: norm.x * bounds.width,
      y: norm.y * bounds.height,
      width: norm.width * bounds.width,
      height: norm.height * bounds.height,
    };
  };

  // Helper to convert pixel rect to normalized rect
  const toNormalized = (
    pixelRect: { x: number; y: number; width: number; height: number },
    bounds: VideoContentBounds
  ): NormalizedRect => {
    return {
      x: Math.min(Math.max(pixelRect.x / bounds.width, 0), 1),
      y: Math.min(Math.max(pixelRect.y / bounds.height, 0), 1),
      width: Math.min(Math.max(pixelRect.width / bounds.width, 0.05), 1),
      height: Math.min(Math.max(pixelRect.height / bounds.height, 0.05), 1),
    };
  };

  // Save selection
  const saveSelection = (
    frameId: 'frame1' | 'frame2',
    pixelRect: { x: number; y: number; width: number; height: number }
  ) => {
    if (!contentBounds) return;
    const norm = toNormalized(pixelRect, contentBounds);

    const selection: FrameRegionSelection = {
      id: frameId,
      normalized: norm,
      contentBounds,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      timestamp: Date.now(),
      isComplete: true,
    };

    if (frameId === 'frame1') {
      onUpdateFrame1(selection);
    } else {
      onUpdateFrame2(selection);
    }
  };

  // Mouse Down on backdrop: starts drawing a new rectangle
  const handleBackdropMouseDown = (e: React.MouseEvent) => {
    if (!activeFrame || !contentBounds) return;
    if (activeInteractionRef.current) return;

    // Relative to video content box
    const relX = Math.min(Math.max(e.clientX - contentBounds.left, 0), contentBounds.width);
    const relY = Math.min(Math.max(e.clientY - contentBounds.top, 0), contentBounds.height);

    isDrawingRef.current = true;
    drawStartRef.current = { x: relX, y: relY };
    setDrawingRect({ x: relX, y: relY, width: 0, height: 0 });
    e.preventDefault();
  };

  // Global Mouse Move
  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!contentBounds) return;

      // 1. Drawing a new rectangle freely in any direction
      if (isDrawingRef.current && drawStartRef.current && activeFrame) {
        const relX = Math.min(Math.max(e.clientX - contentBounds.left, 0), contentBounds.width);
        const relY = Math.min(Math.max(e.clientY - contentBounds.top, 0), contentBounds.height);

        const x = Math.min(drawStartRef.current.x, relX);
        const y = Math.min(drawStartRef.current.y, relY);
        const width = Math.abs(relX - drawStartRef.current.x);
        const height = Math.abs(relY - drawStartRef.current.y);

        setDrawingRect({ x, y, width, height });
        return;
      }

      // 2. Moving or Resizing an existing rectangle
      const interaction = activeInteractionRef.current;
      if (!interaction) return;

      const deltaX = e.clientX - interaction.startMouseX;
      const deltaY = e.clientY - interaction.startMouseY;
      const { initialRect } = interaction;

      let nextX = initialRect.x;
      let nextY = initialRect.y;
      let nextW = initialRect.width;
      let nextH = initialRect.height;

      const MIN_SIZE = 24;

      if (interaction.type === 'move') {
        nextX = Math.min(Math.max(initialRect.x + deltaX, 0), contentBounds.width - initialRect.width);
        nextY = Math.min(Math.max(initialRect.y + deltaY, 0), contentBounds.height - initialRect.height);
      } else {
        const { type } = interaction;
        const initLeft = initialRect.x;
        const initRight = initialRect.x + initialRect.width;
        const initTop = initialRect.y;
        const initBottom = initialRect.y + initialRect.height;

        // East / West horizontal resizing
        if (type.includes('e')) {
          const newRight = Math.min(contentBounds.width, Math.max(initLeft + MIN_SIZE, initRight + deltaX));
          nextW = newRight - initLeft;
        } else if (type.includes('w')) {
          const newLeft = Math.max(0, Math.min(initRight - MIN_SIZE, initLeft + deltaX));
          nextX = newLeft;
          nextW = initRight - newLeft;
        }

        // South / North vertical resizing
        if (type.includes('s')) {
          const newBottom = Math.min(contentBounds.height, Math.max(initTop + MIN_SIZE, initBottom + deltaY));
          nextH = newBottom - initTop;
        } else if (type.includes('n')) {
          const newTop = Math.max(0, Math.min(initBottom - MIN_SIZE, initTop + deltaY));
          nextY = newTop;
          nextH = initBottom - newTop;
        }
      }

      saveSelection(interaction.frameId, { x: nextX, y: nextY, width: nextW, height: nextH });
    },
    [contentBounds, activeFrame]
  );

  // Global Mouse Up
  const handleMouseUp = useCallback(() => {
    // Finish drawing
    if (isDrawingRef.current && activeFrame && drawingRect) {
      isDrawingRef.current = false;
      drawStartRef.current = null;

      if (drawingRect.width >= 20 && drawingRect.height >= 20) {
        saveSelection(activeFrame, drawingRect);
        // Automatically confirm and close selection mode on pointer release
        onSetActiveFrame(null);
      }
      setDrawingRect(null);
    }

    // Finish moving/resizing
    activeInteractionRef.current = null;
  }, [activeFrame, drawingRect, onSetActiveFrame]);

  useEffect(() => {
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [handleMouseMove, handleMouseUp]);

  // Handle initiation of Move or Resize
  const startInteraction = (
    e: React.MouseEvent,
    type: 'move' | ResizeHandleType,
    frameId: 'frame1' | 'frame2',
    currentPixelRect: { x: number; y: number; width: number; height: number }
  ) => {
    e.stopPropagation();
    e.preventDefault();

    activeInteractionRef.current = {
      type,
      frameId,
      startMouseX: e.clientX,
      startMouseY: e.clientY,
      initialRect: { ...currentPixelRect },
    };
  };

  // If overlay is closed, video not located, or not in ready mode, do not render on YouTube video
  if (!isOverlayOpen || !contentBounds || workflowState !== 'ready') {
    return null;
  }

  // Pixel coordinates for current Frame 1 and Frame 2
  const f1Pixels = frame1 ? toPixels(frame1.normalized, contentBounds) : null;
  const f2Pixels = frame2 ? toPixels(frame2.normalized, contentBounds) : null;

  return (
    <div
      className={`clipnu-selection-layer ${activeFrame ? 'selecting-active' : ''} ${isRecording ? 'recording-mode' : ''}`}
      style={{
        left: `${contentBounds.left}px`,
        top: `${contentBounds.top}px`,
        width: `${contentBounds.width}px`,
        height: `${contentBounds.height}px`,
        pointerEvents: !isRecording && activeFrame ? 'auto' : 'none',
      }}
      onMouseDown={!isRecording && activeFrame ? handleBackdropMouseDown : undefined}
    >
      {/* Frame 1 Display Box */}
      {f1Pixels && (
        <div
          className={`clipnu-region-box frame1 ${activeFrame === 'frame1' ? 'active' : ''} ${isRecording ? 'recording' : ''}`}
          style={{
            left: `${f1Pixels.x}px`,
            top: `${f1Pixels.y}px`,
            width: `${f1Pixels.width}px`,
            height: `${f1Pixels.height}px`,
            pointerEvents: isRecording ? 'none' : 'auto',
          }}
          onMouseDown={!isRecording ? (e) => startInteraction(e, 'move', 'frame1', f1Pixels) : undefined}
        >
          {/* Top-Left Frame Tag (hidden during recording) */}
          {!isRecording && (
            <div className="clipnu-region-tag frame1">
              <span className="clipnu-tag-dot" />
              <span>Frame 1</span>
            </div>
          )}

          {/* Top-Right Remove Cross Icon (hidden during recording) */}
          {!isRecording && (
            <button
              type="button"
              className="clipnu-region-close-btn frame1"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onUpdateFrame1(null);
                if (activeFrame === 'frame1') onSetActiveFrame(null);
              }}
              title="Remove Frame 1"
              aria-label="Remove Frame 1"
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M1 1l10 10M11 1L1 11" />
              </svg>
            </button>
          )}

          {/* 8 Resize Handles (hidden during recording) */}
          {!isRecording && (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as ResizeHandleType[]).map((handle) => (
            <div
              key={handle}
              className={`clipnu-resize-handle ${handle}`}
              onMouseDown={(e) => startInteraction(e, handle, 'frame1', f1Pixels)}
            />
          ))}
        </div>
      )}

      {/* Frame 2 Display Box */}
      {f2Pixels && (
        <div
          className={`clipnu-region-box frame2 ${activeFrame === 'frame2' ? 'active' : ''} ${isRecording ? 'recording' : ''}`}
          style={{
            left: `${f2Pixels.x}px`,
            top: `${f2Pixels.y}px`,
            width: `${f2Pixels.width}px`,
            height: `${f2Pixels.height}px`,
            pointerEvents: isRecording ? 'none' : 'auto',
          }}
          onMouseDown={!isRecording ? (e) => startInteraction(e, 'move', 'frame2', f2Pixels) : undefined}
        >
          {/* Top-Left Frame Tag (hidden during recording) */}
          {!isRecording && (
            <div className="clipnu-region-tag frame2">
              <span className="clipnu-tag-dot" />
              <span>Frame 2</span>
            </div>
          )}

          {/* Top-Right Remove Cross Icon (hidden during recording) */}
          {!isRecording && (
            <button
              type="button"
              className="clipnu-region-close-btn frame2"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onUpdateFrame2(null);
                if (activeFrame === 'frame2') onSetActiveFrame(null);
              }}
              title="Remove Frame 2"
              aria-label="Remove Frame 2"
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <path d="M1 1l10 10M11 1L1 11" />
              </svg>
            </button>
          )}

          {/* 8 Resize Handles (hidden during recording) */}
          {!isRecording && (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as ResizeHandleType[]).map((handle) => (
            <div
              key={handle}
              className={`clipnu-resize-handle ${handle}`}
              onMouseDown={(e) => startInteraction(e, handle, 'frame2', f2Pixels)}
            />
          ))}
        </div>
      )}

      {/* Live In-Progress Drawing Box */}
      {!isRecording && drawingRect && (
        <div
          className={`clipnu-drawing-box ${activeFrame || ''}`}
          style={{
            left: `${drawingRect.x}px`,
            top: `${drawingRect.y}px`,
            width: `${drawingRect.width}px`,
            height: `${drawingRect.height}px`,
          }}
        />
      )}
    </div>
  );
};

export default VideoSelectionOverlay;
