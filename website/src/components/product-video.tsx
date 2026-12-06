"use client";

import * as React from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * ============================================================================
 * PRODUCT DEMO VIDEO CONFIGURATION
 * ============================================================================
 * To activate the product demo video, pass `src` (e.g. "/demo/clipki-demo.mp4"
 * or a hosted MP4 URL) and optionally `poster` (e.g. "/demo/clipki-poster.jpg")
 * to <ProductVideo /> in `src/components/sections/product-video-section.tsx`.
 * ============================================================================
 */
export interface ProductVideoProps {
  /** Local path under /public or remote video URL. Leave undefined to show placeholder. */
  src?: string;
  /** Poster image URL for first paint before playback starts. */
  poster?: string;
  className?: string;
}

export function ProductVideo({ src, poster, className }: ProductVideoProps) {
  const shouldReduceMotion = useReducedMotion();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);

  const [isPlaying, setIsPlaying] = React.useState(false);
  const [isMuted, setIsMuted] = React.useState(true);
  const [progress, setProgress] = React.useState(0);
  const [inView, setInView] = React.useState(true);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.1 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play();
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || !video.duration) return;
    setProgress((video.currentTime / video.duration) * 100);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video || !video.duration) return;
    const pct = Number(e.target.value);
    video.currentTime = (pct / 100) * video.duration;
    setProgress(pct);
  };

  if (!src) {
    return (
      <div
        ref={containerRef}
        data-cursor="expand"
        className={cn(
          "ck-bezel relative aspect-video w-full overflow-hidden rounded-[var(--ck-radius-lg)] border border-line/80 bg-ink-deep",
          className
        )}
      >
        {/* Top specular beam */}
        <div
          aria-hidden="true"
          className="ck-top-beam pointer-events-none absolute top-0 left-0 h-[1px] w-48 bg-gradient-to-r from-transparent via-lime/75 to-transparent"
        />

        {/* Subtle ambient studio gradient */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 60% 55% at 50% 50%, rgba(27, 33, 28, 0.75) 0%, rgba(14, 15, 12, 0.96) 100%)",
          }}
        />

        {/* Viewfinder corner reticles */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-4 left-4 h-3.5 w-3.5 sm:top-6 sm:left-6 sm:h-5 sm:w-5 border-t-2 border-l-2 border-lime/80 rounded-tl-sm"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-4 right-4 h-3.5 w-3.5 sm:top-6 sm:right-6 sm:h-5 sm:w-5 border-t-2 border-r-2 border-lime/80 rounded-tr-sm"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 left-4 h-3.5 w-3.5 sm:bottom-6 sm:left-6 sm:h-5 sm:w-5 border-b-2 border-l-2 border-lime/80 rounded-bl-sm"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-4 right-4 h-3.5 w-3.5 sm:bottom-6 sm:right-6 sm:h-5 sm:w-5 border-b-2 border-r-2 border-lime/80 rounded-br-sm"
        />

        {/* Subtle scanlines */}
        {!shouldReduceMotion && inView && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                "repeating-linear-gradient(0deg, rgba(182,255,0,0.05) 0px, rgba(182,255,0,0.05) 1px, transparent 1px, transparent 4px)",
            }}
          />
        )}

        <div className="relative z-10 flex h-full w-full flex-col items-center justify-center gap-3 sm:gap-4 px-6 text-center">
          <div
            aria-hidden="true"
            className="flex h-12 w-12 sm:h-20 sm:w-20 items-center justify-center rounded-full bg-lime text-ink shadow-[0_14px_40px_rgba(0,0,0,0.5)]"
          >
            <Play className="h-5 w-5 sm:h-7 sm:w-7 fill-current translate-x-0.5" />
          </div>

          <div className="space-y-1 sm:space-y-1.5">
            <p className="font-[family-name:var(--font-display)] text-base sm:text-xl font-bold tracking-[-0.02em] text-white">
              Product demo coming soon
            </p>
            <p className="font-mono text-[10px] sm:text-xs uppercase tracking-[0.14em] text-muted">
              1080×1920 Export · 60 FPS
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-cursor="expand"
      className={cn(
        "ck-bezel group relative aspect-video w-full overflow-hidden rounded-[var(--ck-radius-lg)] border border-line bg-ink-deep",
        className
      )}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        muted={isMuted}
        playsInline
        preload="metadata"
        onTimeUpdate={handleTimeUpdate}
        onEnded={() => setIsPlaying(false)}
        onClick={togglePlay}
        className="h-full w-full cursor-pointer object-cover"
      />

      {!isPlaying && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="Play product demo video"
          className="absolute inset-0 flex items-center justify-center bg-ink/35 transition-colors hover:bg-ink/20"
        >
          <span className="flex h-16 w-16 sm:h-20 sm:w-20 items-center justify-center rounded-full bg-lime text-ink transition-transform duration-150 hover:scale-105 active:scale-95">
            <Play className="h-7 w-7 fill-current translate-x-0.5" />
          </span>
        </button>
      )}

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-ink/90 via-ink/60 to-transparent px-4 py-3">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPlaying ? "Pause video" : "Play video"}
          className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-surface text-white border border-line hover:border-lime hover:text-lime transition-colors"
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>

        <input
          type="range"
          min={0}
          max={100}
          value={progress}
          onChange={handleSeek}
          aria-label="Seek video"
          className="h-1.5 flex-1 cursor-pointer accent-lime"
        />

        <button
          type="button"
          onClick={toggleMute}
          aria-label={isMuted ? "Unmute video" : "Mute video"}
          className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-surface text-white border border-line hover:border-lime hover:text-lime transition-colors"
        >
          {isMuted ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
        </button>
      </div>
    </div>
  );
}
