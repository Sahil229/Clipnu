"use client";

import * as React from "react";
import { Grainient } from "@/components/motion/grainient";
import { FeedbackForm } from "@/components/feedback-form";

const CLIPKI_GRAINIENT_COLORS = [
  "#B6FF00",
  "#4DEB4F",
  "#39E75F",
  "#8CEB4C",
  "#ACFF73",
];

/**
 * Feedback Section:
 * Replaces the Early Access band while preserving the WebGL2 Grainient shader
 * and Clipki's lime/green editorial aesthetic.
 */
export function FeedbackSection() {
  return (
    <section id="feedback" className="py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="bg-soft-gradient relative overflow-hidden rounded-[var(--ck-radius-lg)] px-6 py-12 sm:px-12 sm:py-16 text-ink">
          {/* Interactive WebGL2 fluid gradient + animated film grain */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          >
            <Grainient
              colors={CLIPKI_GRAINIENT_COLORS}
              angle={105}
              flow={0.8}
              silk={0.35}
              grainAmount={0.025}
              type="linear"
              bands={1}
              softness={1}
              scale={1}
              speed={1}
              grainSize={1}
              grainAnimated
              contrast={1}
              saturation={1}
              variation={0}
              interactive
              stir={1}
              clickSwirl
              intro
              lightMode={false}
            />
          </div>

          <div className="relative z-10 grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-forest">
                Feedback
              </span>
              <h2 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-extrabold leading-[0.98] tracking-[-0.035em] text-ink">
                Help us make Clipki better.
              </h2>
              <p className="mt-4 text-base sm:text-lg leading-relaxed text-forest">
                Clipki is evolving. Have an idea, found a bug or want to suggest
                an improvement? We&apos;d love to hear from you.
              </p>
            </div>

            <div className="lg:col-span-7">
              <FeedbackForm tone="light" idPrefix="home-feedback" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
