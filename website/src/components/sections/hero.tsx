"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { MagneticWrapper } from "@/components/motion/magnetic-button";
import { SplitHeading } from "@/components/motion/split-heading";
import { HeroCaptureAnimation } from "@/components/sections/hero-capture-animation";

/**
 * Full-bleed Editorial Hero:
 * Oversized Bricolage Grotesque display typography, crisp CTA pair,
 * platform strip, and widescreen Clipki Studio Stage.
 */
export function HeroSection() {
  const shouldReduceMotion = useReducedMotion();

  return (
    <section className="relative overflow-hidden pt-28 pb-20 sm:pt-40 sm:pb-28">
      {/* Masked studio dot-matrix backdrop */}
      <div
        aria-hidden="true"
        className="ck-dot-grid pointer-events-none absolute inset-x-0 top-0 h-[720px]"
      />

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-4xl text-center">
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }}
            className="mb-7 inline-flex items-center gap-2.5 rounded-full border border-line bg-surface/80 px-4 py-1.5"
          >
            <span className="h-2 w-2 rounded-full bg-lime" />
            <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
              Chrome Extension · Early Access
            </span>
          </motion.div>

          <SplitHeading
            as="h1"
            text="Catch it. Clip it. Create."
            highlight="Clip it."
            immediate
            delay={0.04}
            className="font-[family-name:var(--font-display)] text-[clamp(3.25rem,8.8vw,7rem)] font-extrabold leading-[0.94] tracking-[-0.045em] text-white"
          />

          <motion.p
            initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.4,
              delay: 0.22,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="mx-auto mt-7 max-w-xl text-base sm:text-lg leading-relaxed text-muted"
          >
            Something wild just happened on stream? Draw a frame on the streamer
            and one on the gameplay, press record, and get a vertical clip ready
            to post.
          </motion.p>

          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.4,
              delay: 0.3,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="mt-9 flex flex-wrap items-center justify-center gap-3.5"
          >
            <MagneticWrapper>
              <Button asChild size="lg">
                <Link href="#early-access">Get early access</Link>
              </Button>
            </MagneticWrapper>

            <MagneticWrapper>
              <Button asChild variant="outline" size="lg">
                <Link href="#how-it-works">See how it works</Link>
              </Button>
            </MagneticWrapper>
          </motion.div>

          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4, delay: 0.4 }}
            className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 font-mono text-xs text-muted"
          >
            <span className="inline-flex items-center gap-2 text-white">
              <span className="h-1.5 w-1.5 rounded-full bg-green" />
              Works on YouTube today
            </span>
            <span>Twitch and Kick are next</span>
          </motion.div>
        </div>

        {/* Widescreen Studio Stage */}
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: 0.5,
            delay: 0.35,
            ease: [0.23, 1, 0.32, 1],
          }}
          className="mt-14 sm:mt-16"
        >
          <HeroCaptureAnimation />
        </motion.div>
      </div>
    </section>
  );
}
