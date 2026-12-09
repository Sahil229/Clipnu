"use client";

import * as React from "react";
import { Volume2, VolumeX } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * ============================================================================
 * PRODUCT DEMO VIDEO CONFIGURATION
 * ============================================================================
 * Pass `src` (e.g. "/demo/clipki-promo.mp4") to <ProductVideo /> in
 * `src/components/sections/product-video-section.tsx`.
 * ============================================================================
 */
export interface ProductVideoProps {
  src?: string;
  poster?: string;
  className?: string;
}

/**
 * Seamless Product Demo Video:
 * - Zero border, zero corner radius (blends directly into #101310 Ink)
 * - Autoplays muted when scrolled into view, pauses when off-screen
 * - Only a minimal mute/unmute button (no pause button, no progress bar)
 */
export function ProductVideo({ src, poster, className }: ProductVideoProps) {
  const shouldReduceMotion = useReducedMotion();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = React.useState(true);

  React.useEffect(() => {
    const el = containerRef.current;
    const video = videoRef.current;
    if (!el || !video || !src) return;

    if (shouldReduceMotion) {
      video.pause();
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          video.play().catch(() => {
            // Browser autoplay policy fallback (muted videos are normally allowed)
          });
        } else {
          video.pause();
        }
      },
      { threshold: 0.2 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [src, shouldReduceMotion]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    if (!video.muted && video.paused) {
      video.play().catch(() => {});
    }
  };

  if (!src) {
    return null;
  }

  return (
    <div
      ref={containerRef}
      data-cursor="expand"
      className={cn(
        "relative aspect-video w-full overflow-hidden bg-ink",
        className
      )}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        muted={isMuted}
        loop
        playsInline
        preload="metadata"
        className="h-full w-full object-cover"
      />

      {/* Minimal mute/unmute toggle only */}
      <button
        type="button"
        onClick={toggleMute}
        aria-label={isMuted ? "Unmute product demo audio" : "Mute product demo audio"}
        className="absolute right-4 bottom-4 z-10 inline-flex h-10 items-center gap-2 rounded-[var(--ck-radius)] border border-line/80 bg-ink/80 px-3 text-white backdrop-blur-sm transition-[border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-lime hover:text-lime active:scale-[0.97]"
      >
        {isMuted ? (
          <>
            <VolumeX className="h-4 w-4" />
            <span className="font-mono text-[11px] uppercase tracking-[0.08em]">
              Sound off
            </span>
          </>
        ) : (
          <>
            <Volume2 className="h-4 w-4 text-lime" />
            <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-lime">
              Sound on
            </span>
          </>
        )}
      </button>
    </div>
  );
}
