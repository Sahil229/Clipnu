import React, { useEffect, useRef, useState } from 'react';

export interface FilmstripTrimTimelineProps {
  videoUrl: string | null;
  duration: number;
  trimStart: number;
  trimEnd: number;
  minDuration?: number;
  locked?: boolean;
  onLockedClick?: () => void;
  onTrimStart?: () => void;
  onTrimEnd?: () => void;
  onChange: (nextStart: number, nextEnd: number) => void;
}

const THUMB_COUNT = 8;

export function clampTrimRange(
  nextStart: number,
  nextEnd: number,
  duration: number,
  minDuration = 0.5
): { start: number; end: number } {
  const safeDur = Number.isFinite(duration) && duration > 0 ? duration : minDuration;
  const safeMin = Math.min(minDuration, safeDur);
  let start = Number.isFinite(nextStart) ? Math.max(0, nextStart) : 0;
  let end = Number.isFinite(nextEnd) ? Math.min(safeDur, nextEnd) : safeDur;

  if (end - start < safeMin) {
    if (start + safeMin <= safeDur) {
      end = start + safeMin;
    } else {
      start = Math.max(0, safeDur - safeMin);
      end = safeDur;
    }
  }

  return {
    start: Math.round(start * 10) / 10,
    end: Math.round(end * 10) / 10,
  };
}

export const FilmstripTrimTimeline: React.FC<FilmstripTrimTimelineProps> = ({
  videoUrl,
  duration,
  trimStart,
  trimEnd,
  minDuration = 0.5,
  locked = false,
  onLockedClick,
  onTrimStart,
  onTrimEnd,
  onChange,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [thumbnails, setThumbnails] = useState<string[]>([]);
  const [draggingHandle, setDraggingHandle] = useState<'start' | 'end' | null>(null);

  const safeDur = duration > 0 ? duration : 1;
  const startPct = Math.max(0, Math.min(100, (trimStart / safeDur) * 100));
  const endPct = Math.max(startPct, Math.min(100, (trimEnd / safeDur) * 100));
  const selectedDuration = Math.max(minDuration, trimEnd - trimStart);

  useEffect(() => {
    if (!videoUrl || duration <= 0 || typeof document === 'undefined') {
      setThumbnails([]);
      return;
    }
    let cancelled = false;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = videoUrl;

    const extract = async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          const onLoaded = () => {
            cleanup();
            resolve();
          };
          const onErr = () => {
            cleanup();
            reject(new Error('Video load failed'));
          };
          const cleanup = () => {
            video.removeEventListener('loadeddata', onLoaded);
            video.removeEventListener('error', onErr);
          };
          video.addEventListener('loadeddata', onLoaded);
          video.addEventListener('error', onErr);
        });

        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');
        if (!ctx || cancelled) return;

        const frames: string[] = [];
        const safeMaxSeek = Math.max(0, duration - 0.25);
        for (let i = 0; i < THUMB_COUNT; i++) {
          if (cancelled) return;
          const t = Math.min(safeMaxSeek, Math.max(0, ((i + 0.5) / THUMB_COUNT) * duration));
          await new Promise<void>((res) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              video.removeEventListener('seeked', finish);
              res();
            };
            video.addEventListener('seeked', finish, { once: true });
            try {
              video.currentTime = t;
            } catch {
              finish();
            }
            setTimeout(finish, 300);
          });
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.6));
        }
        if (!cancelled) setThumbnails(frames);
      } catch {
        if (!cancelled) setThumbnails([]);
      }
    };

    void extract();
    return () => {
      cancelled = true;
      video.removeAttribute('src');
      video.load();
    };
  }, [videoUrl, duration]);

  const handlePointerDown = (handle: 'start' | 'end') => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (locked) {
      onLockedClick?.();
      return;
    }
    setDraggingHandle(handle);
    onTrimStart?.();

    const onMove = (moveEvent: MouseEvent) => {
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (moveEvent.clientX - rect.left) / Math.max(1, rect.width)));
      const rawTime = ratio * safeDur;

      if (handle === 'start') {
        const clamped = clampTrimRange(Math.min(rawTime, trimEnd - minDuration), trimEnd, safeDur, minDuration);
        onChange(clamped.start, clamped.end);
      } else {
        const clamped = clampTrimRange(trimStart, Math.max(rawTime, trimStart + minDuration), safeDur, minDuration);
        onChange(clamped.start, clamped.end);
      }
    };

    const onUp = () => {
      setDraggingHandle(null);
      onTrimEnd?.();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      className={`clipnu-trim-card ${locked ? 'locked' : ''}`}
      onClick={locked ? () => onLockedClick?.() : undefined}
      role={locked ? 'button' : undefined}
      tabIndex={locked ? 0 : undefined}
      onKeyDown={
        locked
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onLockedClick?.();
              }
            }
          : undefined
      }
      aria-label={locked ? 'Video Trimming (Pro feature — upgrade to unlock)' : undefined}
    >
      <div className="clipnu-trim-header">
        <span className="clipnu-control-label" style={{ marginBottom: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          Trim Clip
          {locked && <span className="clipnu-pro-pill">Pro</span>}
        </span>
        <span className="clipnu-trim-summary">
          {trimStart.toFixed(1)}s – {trimEnd.toFixed(1)}s ({selectedDuration.toFixed(1)}s)
        </span>
      </div>

      {/* Filmstrip Interactive Timeline */}
      <div className="clipnu-filmstrip-wrap" ref={trackRef}>
        <div className="clipnu-filmstrip-frames" aria-hidden="true">
          {Array.from({ length: THUMB_COUNT }).map((_, i) =>
            thumbnails[i] ? (
              <img key={i} src={thumbnails[i]} alt="" className="clipnu-filmstrip-thumb" draggable={false} />
            ) : (
              <div key={i} className="clipnu-filmstrip-thumb placeholder" />
            )
          )}
        </div>

        {/* Dimmed regions outside trim selection */}
        <div className="clipnu-filmstrip-mask left" style={{ width: `${startPct}%` }} />
        <div className="clipnu-filmstrip-mask right" style={{ width: `${Math.max(0, 100 - endPct)}%` }} />

        {/* Selected active trim window */}
        <div
          className="clipnu-filmstrip-selection"
          style={{ left: `${startPct}%`, width: `${Math.max(2, endPct - startPct)}%` }}
        >
          <button
            type="button"
            className={`clipnu-filmstrip-handle left ${draggingHandle === 'start' ? 'active' : ''}`}
            disabled={locked}
            tabIndex={locked ? -1 : 0}
            onMouseDown={handlePointerDown('start')}
            aria-label="Adjust trim start"
            title={locked ? 'Pro feature — Video Trimming' : 'Drag to adjust start time'}
          >
            <span className="clipnu-handle-grip" />
          </button>
          <button
            type="button"
            className={`clipnu-filmstrip-handle right ${draggingHandle === 'end' ? 'active' : ''}`}
            disabled={locked}
            tabIndex={locked ? -1 : 0}
            onMouseDown={handlePointerDown('end')}
            aria-label="Adjust trim end"
            title={locked ? 'Pro feature — Video Trimming' : 'Drag to adjust end time'}
          >
            <span className="clipnu-handle-grip" />
          </button>
        </div>
      </div>

      {/* Clean Start / Duration / End metadata bar */}
      <div className="clipnu-trim-fine-controls">
        <span className="clipnu-trim-end-label">Start {trimStart.toFixed(1)}s</span>
        <span className="clipnu-trim-end-label">Selected {selectedDuration.toFixed(1)}s</span>
        <span className="clipnu-trim-end-label">End {trimEnd.toFixed(1)}s</span>
      </div>
    </div>
  );
};
