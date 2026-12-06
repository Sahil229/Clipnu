"use client";

import * as React from "react";
import { useReducedMotion } from "motion/react";

function subscribePointer(callback: () => void) {
  const media = window.matchMedia("(hover: hover) and (pointer: fine)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getPointerSnapshot() {
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function getPointerServerSnapshot() {
  return false;
}

/**
 * Desktop-only lime dot cursor that grows over interactive targets and the video frame.
 * Automatically disabled on touch devices and when prefers-reduced-motion is enabled.
 */
export function CustomCursor() {
  const shouldReduceMotion = useReducedMotion();
  const dotRef = React.useRef<HTMLDivElement>(null);
  const isPointerFine = React.useSyncExternalStore(
    subscribePointer,
    getPointerSnapshot,
    getPointerServerSnapshot
  );
  const enabled = !shouldReduceMotion && isPointerFine;

  React.useEffect(() => {
    if (enabled) {
      document.body.classList.add("has-custom-cursor");
    } else {
      document.body.classList.remove("has-custom-cursor");
    }
    return () => {
      document.body.classList.remove("has-custom-cursor");
    };
  }, [enabled]);

  React.useEffect(() => {
    if (!enabled) return;
    const dot = dotRef.current;
    if (!dot) return;

    let mouseX = -100;
    let mouseY = -100;
    let curX = -100;
    let curY = -100;
    let scale = 1;
    let targetScale = 1;
    let visible = false;
    let rafId = 0;

    const tick = () => {
      curX += (mouseX - curX) * 0.24;
      curY += (mouseY - curY) * 0.24;
      scale += (targetScale - scale) * 0.2;

      dot.style.transform = `translate3d(${curX}px, ${curY}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      dot.style.opacity = visible ? "1" : "0";
      rafId = window.requestAnimationFrame(tick);
    };

    const onMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;
      visible = true;

      const target = e.target as HTMLElement | null;
      const interactive = target?.closest(
        'a, button, [role="button"], input, [data-cursor="expand"]'
      );
      targetScale = interactive ? 2.35 : 1;
    };

    const onLeave = () => {
      visible = false;
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseleave", onLeave);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      ref={dotRef}
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 z-[100] h-3 w-3 rounded-full bg-lime mix-blend-difference opacity-0"
      style={{ willChange: "transform, opacity" }}
    />
  );
}
