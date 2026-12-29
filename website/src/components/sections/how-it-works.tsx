"use client";

import * as React from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { ClipkiWordmark } from "@/components/brand/clipki-logo";
import { SplitHeading } from "@/components/motion/split-heading";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    number: "01",
    title: "Capture the moment",
    body: "Capture interesting moments in real time while watching YouTube (Free), or Twitch and Kick (Pro). Frame a single shot or a split-screen layout right in Chrome.",
    tag: "CAPTURE",
  },
  {
    number: "02",
    title: "Make it yours",
    body: "Add a title banner, or unlock Pro to surface highlights with Moment Finder, trim clips, choose extra video shapes, and generate AI subtitles with caption styles.",
    tag: "CREATE",
  },
  {
    number: "03",
    title: "Export and share",
    body: "Preview your clip, choose your export quality (1080p Enhanced Export on Free; up to 2K QHD, 60 FPS, Maximum Clarity, and Batch ZIP Export on Pro), and download ready-to-share videos.",
    tag: "SHARE",
  },
] as const;

/**
 * Authentic Clipki Extension Sidebar shell matching Brand Kit page 5.
 */
function ExtensionSidebarStage({ activeStep }: { activeStep: number }) {
  return (
    <div className="mx-auto w-full max-w-[360px]">
      <div className="ck-bezel relative overflow-hidden rounded-[var(--ck-radius-lg)] border border-line bg-ink-deep p-5">
        {/* Sidebar Header */}
        <div className="flex items-center justify-between gap-3 border-b border-line pb-4">
          <ClipkiWordmark variant="white" height={32} />
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium tracking-[0.06em] transition-colors duration-300",
              activeStep === 0 && "border-lime/55 text-lime bg-lime/10",
              activeStep === 1 && "border-record/55 text-record bg-record/10",
              activeStep === 2 && "border-green/55 text-green bg-green/10"
            )}
          >
            {activeStep === 1 && (
              <span className="h-1.5 w-1.5 rounded-full bg-record" />
            )}
            {STEPS[activeStep]?.tag}
          </span>
        </div>

        {/* Morphing Sidebar Body */}
        <div className="relative mt-5 min-h-[300px]">
          {/* State 0: READY */}
          <div
            className={cn(
              "flex flex-col justify-between min-h-[300px] transition-[opacity,transform] duration-400 ease-out",
              activeStep === 0
                ? "opacity-100 translate-y-0"
                : "pointer-events-none absolute inset-0 opacity-0 translate-y-2"
            )}
          >
            <div className="space-y-4">
              <div>
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                  Frames
                </p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between rounded-[var(--ck-radius)] border border-line bg-surface px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="h-4 w-5 rounded-[4px] border-2 border-lime" />
                      <span className="text-sm font-medium text-white">
                        Speaker / Cam
                      </span>
                    </div>
                    <span className="font-mono text-xs text-muted">Top</span>
                  </div>
                  <div className="flex items-center justify-between rounded-[var(--ck-radius)] border border-line bg-surface px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="h-4 w-5 rounded-[4px] border-2 border-green" />
                      <span className="text-sm font-medium text-white">
                        Main Video
                      </span>
                    </div>
                    <span className="font-mono text-xs text-muted">Bottom</span>
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                  Caption
                </p>
                <div className="rounded-[var(--ck-radius)] border border-line bg-surface px-3.5 py-2.5 text-sm text-white">
                  Wait for it...
                </div>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-center gap-2 rounded-[var(--ck-radius)] bg-lime py-3 text-sm font-semibold text-ink">
              <span className="h-2.5 w-2.5 rounded-full bg-ink" />
              <span>Start recording</span>
            </div>
          </div>

          {/* State 1: RECORDING */}
          <div
            className={cn(
              "flex flex-col justify-between min-h-[300px] transition-[opacity,transform] duration-400 ease-out",
              activeStep === 1
                ? "opacity-100 translate-y-0"
                : "pointer-events-none absolute inset-0 opacity-0 translate-y-2"
            )}
          >
            <div className="flex flex-1 flex-col items-center justify-center rounded-[var(--ck-radius)] border border-line bg-surface/80 p-6 text-center">
              <p className="font-mono text-5xl font-medium tracking-tight text-white">
                0:12
              </p>
              <p className="mt-3 max-w-[210px] text-sm leading-relaxed text-muted">
                Play the video. Both frames are being captured.
              </p>
            </div>

            <div className="mt-6 flex items-center justify-center gap-2 rounded-[var(--ck-radius)] bg-record py-3 text-sm font-semibold text-ink">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-ink" />
              <span>Stop and make clip</span>
            </div>
          </div>

          {/* State 2: CLIP SAVED */}
          <div
            className={cn(
              "flex flex-col justify-between min-h-[300px] transition-[opacity,transform] duration-400 ease-out",
              activeStep === 2
                ? "opacity-100 translate-y-0"
                : "pointer-events-none absolute inset-0 opacity-0 translate-y-2"
            )}
          >
            <div className="space-y-4">
              <p className="text-lg font-bold tracking-[-0.015em] text-green">
                Clip ready. Save it.
              </p>

              <div className="flex items-center gap-4 rounded-[var(--ck-radius)] border border-line bg-surface p-3.5">
                <div className="h-16 w-10 shrink-0 rounded-[2px] border border-line bg-gradient-to-b from-surface to-forest/80" />
                <div>
                  <p className="text-sm font-semibold text-white">Your clip</p>
                  <p className="mt-0.5 font-mono text-xs text-muted">
                    Vertical 9:16 · 0:42
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 space-y-2.5">
              <div className="flex items-center justify-center rounded-[var(--ck-radius)] bg-lime py-3 text-sm font-semibold text-ink">
                Save clip
              </div>
              <div className="flex items-center justify-center rounded-[var(--ck-radius)] border border-line bg-surface py-2.5 text-sm font-medium text-white">
                Make another
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * How It Works:
 * - Pinned 3-step scroll sequence on desktop (>= 768px) when motion is enabled
 * - Simple stacked cards with entry animation on phones (< 768px) and under reduced motion
 */
export function HowItWorksSection() {
  const shouldReduceMotion = useReducedMotion();
  const triggerRef = React.useRef<HTMLDivElement>(null);
  const [activeStep, setActiveStep] = React.useState(0);
  const [isDesktop, setIsDesktop] = React.useState(false);

  React.useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  React.useEffect(() => {
    if (shouldReduceMotion || !isDesktop) return;

    const trigger = triggerRef.current;
    if (!trigger) return;

    let cancelled = false;
    let stCleanup: (() => void) | undefined;

    async function initPin() {
      const [{ default: gsap }, { ScrollTrigger }] = await Promise.all([
        import("gsap"),
        import("gsap/ScrollTrigger"),
      ]);

      if (cancelled || !trigger) return;
      gsap.registerPlugin(ScrollTrigger);

      const st = ScrollTrigger.create({
        trigger,
        start: "top top+=110",
        end: "+=820",
        pin: true,
        scrub: 0.4,
        onUpdate: (self) => {
          const p = self.progress;
          if (p < 0.34) setActiveStep(0);
          else if (p < 0.68) setActiveStep(1);
          else setActiveStep(2);
        },
      });

      ScrollTrigger.refresh();
      stCleanup = () => st.kill();
    }

    initPin();

    return () => {
      cancelled = true;
      stCleanup?.();
    };
  }, [shouldReduceMotion, isDesktop]);

  return (
    <section
      id="how-it-works"
      className="py-20 sm:py-28 border-t border-line/60"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mb-12 max-w-xl">
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            How it works
          </span>
          <SplitHeading
            as="h2"
            text="Three steps from stream to short."
            className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-6xl font-extrabold leading-[0.98] tracking-[-0.035em] text-white"
          />
          <Link
            href="/how-it-works"
            className="mt-4 inline-block font-mono text-xs uppercase tracking-[0.12em] text-lime ck-link-underline"
          >
            View full workflow guide →
          </Link>
        </div>

        {isDesktop && !shouldReduceMotion ? (
          <div
            ref={triggerRef}
            className="grid grid-cols-1 items-center gap-10 md:grid-cols-[1.15fr_0.85fr] lg:gap-16"
          >
            <div className="divide-y divide-line/80 border-y border-line/80">
              {STEPS.map((step, index) => {
                const isActive = activeStep === index;
                return (
                  <button
                    key={step.number}
                    type="button"
                    onClick={() => setActiveStep(index)}
                    className={cn(
                      "w-full text-left py-7 px-3 transition-opacity duration-300 flex items-start gap-5",
                      isActive ? "opacity-100" : "opacity-40 hover:opacity-75"
                    )}
                  >
                    <span
                      className={cn(
                        "font-mono text-sm font-semibold pt-1 transition-colors",
                        isActive ? "text-lime" : "text-muted"
                      )}
                    >
                      {step.number}
                    </span>
                    <div>
                      <h3 className="text-2xl font-bold tracking-[-0.02em] text-white">
                        {step.title}
                      </h3>
                      <p className="mt-2 max-w-md text-[15px] leading-relaxed text-muted">
                        {step.body}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <ExtensionSidebarStage activeStep={activeStep} />
          </div>
        ) : (
          <div className="space-y-5">
            {STEPS.map((step, index) => (
              <motion.div
                key={step.number}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{
                  duration: 0.45,
                  delay: index * 0.08,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="ck-bezel rounded-[var(--ck-radius-lg)] border border-line bg-surface p-6"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="font-mono text-sm font-semibold text-lime">
                    {step.number}
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted">
                    {step.tag}
                  </span>
                </div>
                <h3 className="mt-3 text-xl font-bold tracking-[-0.015em] text-white">
                  {step.title}
                </h3>
                <p className="mt-2 text-[15px] leading-relaxed text-muted">
                  {step.body}
                </p>
              </motion.div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
