"use client";

import * as React from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { MagneticWrapper } from "@/components/motion/magnetic-button";
import { SplitHeading } from "@/components/motion/split-heading";
import { ProductHuntBadge } from "@/components/product-hunt-badge";

/**
 * Full-bleed Editorial Hero:
 * Oversized Bricolage Grotesque display typography, crisp CTA pair,
 * platform strip, and cursor-reactive drifting dot-matrix backdrop.
 */
export function HeroSection() {
  const shouldReduceMotion = useReducedMotion();
  const sectionRef = React.useRef<HTMLElement>(null);
  const glowRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (shouldReduceMotion) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

    const section = sectionRef.current;
    const glow = glowRef.current;
    if (!section || !glow) return;

    const onMove = (e: MouseEvent) => {
      const rect = section.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      glow.style.background = `radial-gradient(420px circle at ${x}px ${y}px, rgba(182, 255, 0, 0.08), transparent 70%)`;
      glow.style.opacity = "1";
    };

    const onLeave = () => {
      glow.style.opacity = "0";
    };

    section.addEventListener("mousemove", onMove, { passive: true });
    section.addEventListener("mouseleave", onLeave);
    return () => {
      section.removeEventListener("mousemove", onMove);
      section.removeEventListener("mouseleave", onLeave);
    };
  }, [shouldReduceMotion]);

  return (
    <section
      ref={sectionRef}
      className="relative overflow-hidden pt-32 pb-20 sm:pt-44 sm:pb-24"
    >
      {/* Slowly drifting masked studio dot-matrix backdrop */}
      <div
        aria-hidden="true"
        className="ck-dot-grid pointer-events-none absolute inset-x-0 top-0 h-[680px]"
      />

      {/* Subtle desktop cursor-reactive lime spotlight */}
      <div
        ref={glowRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300"
      />

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-4xl text-center">
          <SplitHeading
            as="h1"
            text="Turn live moments into short-form clips. In real time."
            highlight="In real time."
            immediate
            className="font-[family-name:var(--font-display)] text-[clamp(2.85rem,7.6vw,6.25rem)] font-extrabold leading-[0.94] tracking-[-0.045em] text-white"
          />

          <motion.p
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.4,
              delay: 0.12,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="mx-auto mt-7 max-w-xl text-base sm:text-lg leading-relaxed text-muted"
          >
            Don&apos;t wait until the video ends to find your best moments.
            Capture standout moments while you watch, frame them for short-form,
            and export ready-to-share clips straight from Chrome.
          </motion.p>

          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.4,
              delay: 0.18,
              ease: [0.23, 1, 0.32, 1],
            }}
            className="mt-9 flex flex-wrap items-center justify-center gap-3.5"
          >
            <MagneticWrapper>
              <InstallClipkiButton size="lg" />
            </MagneticWrapper>

            <MagneticWrapper>
              <Button asChild variant="outline" size="lg">
                <Link href="#how-it-works">See How It Works</Link>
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
              Free on YouTube · Twitch &amp; Kick with Pro · Your videos stay on your device
            </span>
          </motion.div>

          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.45 }}
            className="mt-7 flex justify-center"
          >
            <ProductHuntBadge />
          </motion.div>
        </div>
      </div>
    </section>
  );
}
