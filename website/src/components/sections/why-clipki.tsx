"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { ClipkiIcon } from "@/components/brand/clipki-logo";
import { cn } from "@/lib/utils";

/**
 * Why Clipki:
 * Editorial manifest rows separated by 1px hairlines (zero card boxes).
 * Bold display statements left, concise proof + tactile micro-details right.
 */
export function WhyClipkiSection() {
  const shouldReduceMotion = useReducedMotion();
  const [splitMode, setSplitMode] = React.useState<"split" | "full">("split");

  return (
    <section
      aria-label="Why Clipki"
      className="py-24 sm:py-32 border-t border-line/70"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-12 max-w-2xl">
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Why Clipki
          </span>
          <h2 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-extrabold leading-[0.98] tracking-[-0.035em] text-white">
            Real-time clipping. Made for creators.
          </h2>
        </div>

        <div className="divide-y divide-line/80 border-y border-line/80">
          {/* Row 1: Clip what you are watching */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: "some" }}
            transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}
            className="grid grid-cols-1 items-center gap-6 py-10 sm:py-12 lg:grid-cols-12 lg:gap-10"
          >
            <h3 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] text-white lg:col-span-5">
              Clip what you are watching.
            </h3>
            <p className="text-base leading-relaxed text-muted lg:col-span-4">
              Works directly on YouTube (Free) and Twitch &amp; Kick (Pro) in
              Chrome. Capture the moment as it happens. No need to download
              entire videos or search through long timelines afterwards.
            </p>
            <div className="flex items-center justify-between gap-3 rounded-[2px] border border-line bg-surface/60 px-4 py-2.5 lg:col-span-3">
              <span className="truncate font-mono text-xs text-muted">
                YouTube · Twitch · Kick
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-semibold text-lime">
                <ClipkiIcon variant="dark" size={16} />
                ACTIVE TAB
              </span>
            </div>
          </motion.div>

          {/* Row 2: Split-screen built in */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: "some" }}
            transition={{
              duration: 0.45,
              delay: 0.06,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="grid grid-cols-1 items-center gap-6 py-10 sm:py-12 lg:grid-cols-12 lg:gap-10"
          >
            <h3 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] text-white lg:col-span-5">
              Combine regions &amp; shape your clip.
            </h3>
            <p className="text-base leading-relaxed text-muted lg:col-span-4">
              Stack two regions—like a speaker and gameplay—or frame a single
              shot with a title banner. Pro unlocks Moment Finder, AI subtitles
              with caption styles, advanced trimming, and 9:16, 1:1, 4:5, or
              16:9 video shapes.
            </p>
            <div className="flex items-center justify-between gap-3 lg:col-span-3">
              <div className="flex items-center gap-1 rounded-[2px] border border-line bg-surface/60 p-1">
                {(
                  [
                    { id: "split", label: "2-Frame" },
                    { id: "full", label: "1-Frame" },
                  ] as const
                ).map((opt) => {
                  const active = splitMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSplitMode(opt.id)}
                      className={cn(
                        "relative rounded-[2px] px-3 py-1.5 font-mono text-[11px] transition-colors duration-150 active:scale-[0.97]",
                        active
                          ? "font-semibold text-ink"
                          : "font-medium text-muted hover:text-white"
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="why-split-pill"
                          transition={{
                            duration: 0.24,
                            ease: [0.23, 1, 0.32, 1],
                          }}
                          className="absolute inset-0 rounded-[2px] bg-lime"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex h-11 w-6 shrink-0 flex-col overflow-hidden rounded-[2px] border border-line bg-surface p-0.5">
                {splitMode === "split" ? (
                  <>
                    <div className="flex-1 bg-lime/85" />
                    <div className="mt-0.5 flex-[1.2] bg-green/75" />
                  </>
                ) : (
                  <div className="h-full w-full bg-lime/85" />
                )}
              </div>
            </div>
          </motion.div>

          {/* Row 3: Fast from moment to post */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: "some" }}
            transition={{
              duration: 0.45,
              delay: 0.12,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="grid grid-cols-1 items-center gap-6 py-10 sm:py-12 lg:grid-cols-12 lg:gap-10"
          >
            <h3 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] text-white lg:col-span-5">
              Preview and export locally.
            </h3>
            <p className="text-base leading-relaxed text-muted lg:col-span-4">
              Preview and export clips directly on your device with 1080p
              Enhanced Export on Free—or 2K QHD, 60 FPS, Maximum Clarity, and
              Batch ZIP Export on Pro. Your video stays on your device while
              you create your clip.
            </p>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] lg:col-span-3 lg:justify-end">
              <span className="rounded-[2px] border border-line px-3 py-1.5 text-muted">
                Local export
              </span>
              <span className="rounded-[2px] border border-green/50 bg-green/10 px-3 py-1.5 text-green">
                9:16 Vertical
              </span>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
