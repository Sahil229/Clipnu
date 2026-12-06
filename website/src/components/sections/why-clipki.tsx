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
        <div className="mb-12">
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Why Clipki
          </span>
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
              Works directly on the stream tab. No pasting links into web
              converters, no waiting for full VODs to download.
            </p>
            <div className="flex items-center justify-between gap-3 rounded-full border border-line bg-surface/60 px-4 py-2.5 lg:col-span-3">
              <span className="truncate font-mono text-xs text-muted">
                youtube.com/watch
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-semibold text-lime">
                <ClipkiIcon variant="dark" size={16} />
                LIVE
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
              Split-screen built in.
            </h3>
            <p className="text-base leading-relaxed text-muted lg:col-span-4">
              Stack cam and gameplay, or crop a single full-screen vertical
              frame with a caption bubble.
            </p>
            <div className="flex items-center justify-between gap-3 lg:col-span-3">
              <div className="flex items-center gap-1 rounded-full border border-line bg-surface/60 p-1">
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
                        "relative rounded-full px-3 py-1.5 font-mono text-[11px] transition-colors duration-150 active:scale-[0.97]",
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
                          className="absolute inset-0 rounded-full bg-lime"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex h-11 w-6 shrink-0 flex-col overflow-hidden rounded-[5px] border border-line bg-surface p-0.5">
                {splitMode === "split" ? (
                  <>
                    <div className="flex-1 rounded-t-[3px] bg-lime/85" />
                    <div className="mt-0.5 flex-[1.2] rounded-b-[3px] bg-green/75" />
                  </>
                ) : (
                  <div className="h-full w-full rounded-[3px] bg-lime/85" />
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
              Fast from moment to post.
            </h3>
            <p className="text-base leading-relaxed text-muted lg:col-span-4">
              Record, trim, and export a 1080×1920 vertical MP4 right inside
              your browser—nothing leaves your device.
            </p>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] lg:col-span-3 lg:justify-end">
              <span className="rounded-full border border-line px-3 py-1.5 text-muted">
                0 uploads
              </span>
              <span className="rounded-full border border-green/50 bg-green/10 px-3 py-1.5 text-green">
                1080×1920 MP4
              </span>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
