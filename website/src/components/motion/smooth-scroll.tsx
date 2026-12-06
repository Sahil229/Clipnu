"use client";

import * as React from "react";
import { useReducedMotion } from "motion/react";

/**
 * Smooth inertial scrolling with Lenis, synced with GSAP ScrollTrigger.
 * Disabled automatically when prefers-reduced-motion is enabled.
 * Also ensures anchor links scroll smoothly via Lenis.
 */
export function SmoothScroll({ children }: { children: React.ReactNode }) {
  const shouldReduceMotion = useReducedMotion();

  React.useEffect(() => {
    if (shouldReduceMotion) return;

    let lenisInstance: import("lenis").default | null = null;
    let rafTicker: ((time: number) => void) | null = null;
    let gsapRef: typeof import("gsap").default | null = null;
    let cancelled = false;

    async function init() {
      const [{ default: Lenis }, { default: gsap }, { ScrollTrigger }] =
        await Promise.all([
          import("lenis"),
          import("gsap"),
          import("gsap/ScrollTrigger"),
        ]);

      if (cancelled) return;

      gsap.registerPlugin(ScrollTrigger);
      gsapRef = gsap;

      const lenis = new Lenis({
        duration: 1.05,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        smoothWheel: true,
        touchMultiplier: 1.2,
      });

      lenisInstance = lenis;
      lenis.on("scroll", ScrollTrigger.update);

      rafTicker = (time: number) => {
        lenis.raf(time * 1000);
      };

      gsap.ticker.add(rafTicker);
      gsap.ticker.lagSmoothing(0);
    }

    init();

    const handleAnchorClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a[href^="#"]') as HTMLAnchorElement | null;
      if (!anchor || !lenisInstance) return;

      const id = anchor.getAttribute("href");
      if (!id || id === "#") return;

      const dest = document.querySelector(id);
      if (dest) {
        e.preventDefault();
        lenisInstance.scrollTo(dest as HTMLElement, { offset: -24 });
      }
    };

    document.addEventListener("click", handleAnchorClick);

    return () => {
      cancelled = true;
      document.removeEventListener("click", handleAnchorClick);
      if (gsapRef && rafTicker) {
        gsapRef.ticker.remove(rafTicker);
      }
      if (lenisInstance) {
        lenisInstance.destroy();
      }
    };
  }, [shouldReduceMotion]);

  return <>{children}</>;
}
