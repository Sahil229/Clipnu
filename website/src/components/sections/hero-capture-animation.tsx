"use client";

import * as React from "react";
import { RotateCcw } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

const CAPTION_PRESETS = ["Wait for it...", "No way.", "Watch this"] as const;

/**
 * Widescreen Studio Stage:
 * - Atmospheric dark broadcast viewport (no cartoon wireframe SVGs)
 * - Animated Lime (Streamer Cam) + Green (Gameplay) crop reticles + REC 0:04 pulse
 * - Dedicated 9:16 vertical clip output column (zero occlusion with controls)
 */
export function HeroCaptureAnimation() {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const timelineRef = React.useRef<gsap.core.Timeline | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const [phaseLabel, setPhaseLabel] = React.useState("READY TO CLIP");
  const [captionIndex, setCaptionIndex] = React.useState(0);

  const displayLabel = shouldReduceMotion ? "CLIP SAVED · 9:16" : phaseLabel;
  const activeCaption = CAPTION_PRESETS[captionIndex];

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || shouldReduceMotion) return;

    let cancelled = false;
    let observer: IntersectionObserver | null = null;
    let ctx: gsap.Context | undefined;

    async function setup() {
      const { default: gsap } = await import("gsap");
      if (cancelled || !el) return;

      ctx = gsap.context(() => {
        const frameCam = el.querySelector("[data-anim='frame-cam']");
        const frameGame = el.querySelector("[data-anim='frame-game']");
        const recPill = el.querySelector("[data-anim='rec-pill']");
        const recDot = el.querySelector("[data-anim='rec-dot']");
        const phoneCard = el.querySelector("[data-anim='phone-card']");
        const phoneTop = el.querySelector("[data-anim='phone-top']");
        const phoneBottom = el.querySelector("[data-anim='phone-bottom']");
        const caption = el.querySelector("[data-anim='caption']");

        gsap.set([frameCam, frameGame], { opacity: 0, scale: 0.94 });
        gsap.set(recPill, { opacity: 0, y: -6 });
        gsap.set(phoneCard, { opacity: 0, y: 14, scale: 0.96 });
        gsap.set([phoneTop, phoneBottom], { opacity: 0, y: 8 });
        gsap.set(caption, { opacity: 0, scale: 0.92, y: 5 });

        const tl = gsap.timeline({
          repeat: -1,
          repeatDelay: 2.6,
          defaults: { ease: "power3.out" },
        });

        tl.call(() => setPhaseLabel("DRAWING FRAMES"))
          .to(frameCam, { opacity: 1, scale: 1, duration: 0.45 })
          .to(frameGame, { opacity: 1, scale: 1, duration: 0.45 }, "-=0.2")
          .call(() => setPhaseLabel("RECORDING · 0:04"))
          .to(recPill, { opacity: 1, y: 0, duration: 0.28 })
          .to(
            recDot,
            {
              scale: 1.35,
              opacity: 0.5,
              duration: 0.35,
              repeat: 3,
              yoyo: true,
              ease: "sine.inOut",
            },
            "<"
          )
          .call(() => setPhaseLabel("STACKING 9:16"))
          .to(phoneCard, { opacity: 1, y: 0, scale: 1, duration: 0.45 }, "-=0.2")
          .to(phoneTop, { opacity: 1, y: 0, duration: 0.35 }, "-=0.2")
          .to(phoneBottom, { opacity: 1, y: 0, duration: 0.35 }, "-=0.22")
          .to(
            caption,
            {
              opacity: 1,
              scale: 1,
              y: 0,
              duration: 0.38,
              ease: "back.out(1.7)",
            },
            "-=0.1"
          )
          .call(() => setPhaseLabel("CLIP SAVED · 9:16"))
          .to({}, { duration: 2.2 })
          .to(
            [
              frameCam,
              frameGame,
              recPill,
              phoneCard,
              phoneTop,
              phoneBottom,
              caption,
            ],
            { opacity: 0, duration: 0.38, ease: "power2.in" }
          );

        timelineRef.current = tl;
      }, el);

      observer = new IntersectionObserver(
        ([entry]) => {
          if (!timelineRef.current) return;
          if (entry.isIntersecting) {
            timelineRef.current.play();
          } else {
            timelineRef.current.pause();
          }
        },
        { threshold: 0.15 }
      );
      observer.observe(el);
    }

    setup();

    return () => {
      cancelled = true;
      observer?.disconnect();
      ctx?.revert();
      timelineRef.current = null;
    };
  }, [shouldReduceMotion]);

  const handleReplay = () => {
    if (shouldReduceMotion) return;
    timelineRef.current?.restart();
  };

  return (
    <div
      ref={containerRef}
      data-cursor="expand"
      className="ck-bezel relative overflow-hidden rounded-[var(--ck-radius-lg)] border border-line/80 bg-ink-deep/95 p-4 sm:p-6"
    >
      {/* Top specular light sweep */}
      <div
        aria-hidden="true"
        className="ck-top-beam pointer-events-none absolute top-0 left-0 h-[1px] w-48 bg-gradient-to-r from-transparent via-lime/80 to-transparent"
      />

      {/* Studio Top Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-line/70 pb-3.5">
        <div className="flex items-center gap-3">
          <span className="h-2 w-2 rounded-full bg-lime" />
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-lime">
            {displayLabel}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Interactive Caption Bubble Presets */}
          <div className="hidden sm:flex items-center gap-1 rounded-full border border-line bg-surface/60 p-1">
            {CAPTION_PRESETS.map((preset, idx) => {
              const active = captionIndex === idx;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCaptionIndex(idx)}
                  className={cn(
                    "relative rounded-full px-2.5 py-1 text-[11px] transition-[color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97]",
                    active
                      ? "font-semibold text-ink"
                      : "font-medium text-muted hover:text-white"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="hero-caption-pill"
                      transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
                      className="absolute inset-0 rounded-full bg-lime"
                    />
                  )}
                  <span className="relative z-10">{preset}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleReplay}
            aria-label="Replay capture preview"
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 font-mono text-[10px] text-muted transition-[border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-lime/60 hover:text-white active:scale-[0.97]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Replay</span>
          </button>
        </div>
      </div>

      {/* 2-Column Stage: 16:9 Stream + 9:16 Vertical Export */}
      <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1fr_220px]">
        {/* 16:9 Atmospheric Broadcast Viewport */}
        <div className="relative aspect-video w-full overflow-hidden rounded-[var(--ck-radius)] border border-line/80 bg-[#0B0D0B]">
          {/* Deep studio lighting backdrop */}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                "radial-gradient(ellipse 65% 60% at 64% 52%, rgba(57, 231, 95, 0.14) 0%, rgba(22, 51, 0, 0.22) 45%, rgba(14, 15, 12, 0.96) 100%)",
            }}
          />

          {/* Subtle horizon & viewfinder grid */}
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-25"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(42,50,43,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(42,50,43,0.45) 1px, transparent 1px)",
              backgroundSize: "64px 64px",
            }}
          />

          {/* Streamer Cam Picture-in-Picture Area (Atmospheric, no cartoon SVG) */}
          <div
            aria-hidden="true"
            className="absolute left-[4%] top-[8%] h-[33%] w-[26%] overflow-hidden rounded-[10px] border border-line/80 bg-gradient-to-br from-[#232C24] via-[#151A16] to-[#0E0F0C]"
          >
            <div
              className="absolute inset-0 opacity-50"
              style={{
                background:
                  "radial-gradient(circle at 50% 35%, rgba(182, 255, 0, 0.14), transparent 68%)",
              }}
            />
            <div className="absolute bottom-2 left-2.5 flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-green" />
              <span className="font-mono text-[8px] tracking-[0.1em] text-muted">
                CAM_01
              </span>
            </div>
          </div>

          {/* Gameplay HUD Focal */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-[10%] top-[24%] flex items-center gap-2 font-mono text-[9px] text-muted/70"
          >
            <span>LIVE</span>
            <span className="h-1 w-1 rounded-full bg-muted/50" />
            <span>1080p60</span>
          </div>

          {/* REC Badge */}
          <div
            data-anim="rec-pill"
            className="absolute top-3 right-3 flex items-center gap-2 rounded-full border border-record/50 bg-ink/90 px-3 py-1"
          >
            <span
              data-anim="rec-dot"
              className="h-2 w-2 rounded-full bg-record"
            />
            <span className="font-mono text-[10px] font-semibold text-record">
              REC 0:04
            </span>
          </div>

          {/* Crop Frame 1: Streamer Cam */}
          <div
            data-anim="frame-cam"
            className="absolute left-[3.5%] top-[7%] h-[35%] w-[27%] rounded-[10px] border-2 border-lime bg-lime/10"
          >
            <span className="absolute top-1.5 left-1.5 rounded bg-lime px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink">
              1 · CAM
            </span>
            <span className="absolute -top-1 -left-1 h-2 w-2 rounded-xs bg-lime" />
            <span className="absolute -top-1 -right-1 h-2 w-2 rounded-xs bg-lime" />
            <span className="absolute -bottom-1 -left-1 h-2 w-2 rounded-xs bg-lime" />
            <span className="absolute -bottom-1 -right-1 h-2 w-2 rounded-xs bg-lime" />
          </div>

          {/* Crop Frame 2: Gameplay */}
          <div
            data-anim="frame-game"
            className="absolute left-[34%] top-[24%] h-[54%] w-[45%] rounded-[10px] border-2 border-green bg-green/10"
          >
            <span className="absolute top-1.5 left-1.5 rounded bg-green px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink">
              2 · GAMEPLAY
            </span>
            <span className="absolute -top-1 -left-1 h-2 w-2 rounded-xs bg-green" />
            <span className="absolute -top-1 -right-1 h-2 w-2 rounded-xs bg-green" />
            <span className="absolute -bottom-1 -left-1 h-2 w-2 rounded-xs bg-green" />
            <span className="absolute -bottom-1 -right-1 h-2 w-2 rounded-xs bg-green" />
          </div>

          {/* Bottom Video Scrub Bar */}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/95 to-transparent px-4 pt-6 pb-2.5">
            <div className="mb-1.5 h-1 w-full overflow-hidden rounded-full bg-line">
              <div className="h-full w-[64%] rounded-full bg-lime" />
            </div>
            <div className="flex items-center justify-between font-mono text-[10px] text-muted">
              <span>youtube.com/watch</span>
              <span>00:14:22 / 01:48:10</span>
            </div>
          </div>
        </div>

        {/* Dedicated 9:16 Vertical Export Column */}
        <div className="flex flex-col items-center">
          <div
            data-anim="phone-card"
            className="relative aspect-[9/16] w-[196px] lg:w-full overflow-hidden rounded-[22px] border border-line bg-surface p-1.5 shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
          >
            <div className="flex h-full w-full flex-col overflow-hidden rounded-[16px] bg-ink">
              <div
                data-anim="phone-top"
                className="relative flex-1 border-b border-line bg-gradient-to-br from-[#232C24] via-[#151A16] to-[#0E0F0C] p-3 flex flex-col justify-between"
              >
                <span className="font-mono text-[8px] tracking-[0.12em] text-muted">
                  STREAMER CAM
                </span>
                <div
                  className="h-12 w-full rounded-md opacity-45"
                  style={{
                    background:
                      "radial-gradient(circle at 50% 45%, rgba(182, 255, 0, 0.22), transparent 70%)",
                  }}
                />
              </div>

              <div
                data-anim="phone-bottom"
                className="relative flex-[1.25] p-3 flex flex-col justify-end"
                style={{
                  background:
                    "linear-gradient(180deg, rgba(22, 51, 0, 0.65) 0%, rgba(14, 15, 12, 0.98) 100%)",
                }}
              >
                <span className="font-mono text-[8px] tracking-[0.12em] text-muted">
                  GAMEPLAY
                </span>
              </div>
            </div>

            {/* Live Caption Pill */}
            <div
              data-anim="caption"
              className="absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold tracking-[-0.01em] text-ink shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
            >
              {activeCaption}
            </div>
          </div>

          {/* Mobile Caption Presets */}
          <div className="mt-4 flex sm:hidden flex-wrap items-center justify-center gap-1.5">
            {CAPTION_PRESETS.map((preset, idx) => (
              <button
                key={preset}
                type="button"
                onClick={() => setCaptionIndex(idx)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px] transition-colors active:scale-[0.97]",
                  captionIndex === idx
                    ? "bg-lime text-ink font-semibold"
                    : "border border-line bg-surface text-muted"
                )}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
