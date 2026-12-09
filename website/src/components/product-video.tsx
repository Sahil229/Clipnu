"use client";

import * as React from "react";
import { Volume2, VolumeX } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

export interface ProductVideoProps {
  youtubeId?: string;
  src?: string;
  poster?: string;
  title?: string;
  className?: string;
}

/**
 * Product Demo Video:
 * - Renders a privacy-enhanced YouTube embed (`youtube-nocookie.com`) when `youtubeId` is provided
 * - Falls back to a local HTML5 `<video>` when `src` is provided
 */
export function ProductVideo({
  youtubeId,
  src,
  poster,
  title = "Clipki product demo video",
  className,
}: ProductVideoProps) {
  const shouldReduceMotion = useReducedMotion();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = React.useState(true);

  React.useEffect(() => {
    if (youtubeId) return;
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
            // Browser autoplay policy fallback
          });
        } else {
          video.pause();
        }
      },
      { threshold: 0.2 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [youtubeId, src, shouldReduceMotion]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    if (!video.muted && video.paused) {
      video.play().catch(() => {});
    }
  };

  if (youtubeId) {
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(
      youtubeId
    )}?rel=0&modestbranding=1`;

    return (
      <div
        className={cn(
          "relative aspect-video w-full overflow-hidden rounded-[var(--ck-radius)] border border-line/80 bg-ink",
          className
        )}
      >
        <iframe
          src={embedUrl}
          title={title}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="h-full w-full border-0"
        />
      </div>
    );
  }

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
