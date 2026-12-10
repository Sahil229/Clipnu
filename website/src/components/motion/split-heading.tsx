"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

interface SplitHeadingProps {
  text: string;
  highlight?: string;
  as?: "h1" | "h2" | "h3";
  className?: string;
  immediate?: boolean;
  delay?: number;
}

/**
 * Word-by-word split-text reveal for headings (transform + opacity only).
 * Renders static end state immediately when prefers-reduced-motion is enabled.
 */
export function SplitHeading({
  text,
  highlight,
  as: Tag = "h2",
  className,
  immediate = false,
  delay = 0,
}: SplitHeadingProps) {
  const shouldReduceMotion = useReducedMotion();
  const words = text.split(" ");

  if (shouldReduceMotion || immediate) {
    return (
      <Tag className={className}>
        {words.map((word, idx) => {
          const cleanWord = word.replace(/[.,!?]/g, "").toLowerCase();
          const highlightTokens = highlight
            ? highlight
                .toLowerCase()
                .split(" ")
                .map((w) => w.replace(/[.,!?]/g, ""))
            : [];
          const isHighlighted =
            highlight &&
            highlightTokens.includes(cleanWord) &&
            text.toLowerCase().includes(highlight.toLowerCase()) &&
            highlight.toLowerCase().includes(word.toLowerCase());
          return (
            <span
              key={`${word}-${idx}`}
              className={cn(isHighlighted && "text-lime")}
            >
              {word}
              {idx < words.length - 1 ? " " : ""}
            </span>
          );
        })}
      </Tag>
    );
  }

  return (
    <Tag className={className} aria-label={text}>
      {words.map((word, idx) => {
        const cleanWord = word.replace(/[.,!?]/g, "").toLowerCase();
        const highlightTokens = highlight
          ? highlight
              .toLowerCase()
              .split(" ")
              .map((w) => w.replace(/[.,!?]/g, ""))
          : [];
        const isHighlighted =
          highlight && highlightTokens.includes(cleanWord) &&
          // If highlight is "Clip it.", match "clip" and "it."
          text.toLowerCase().includes(highlight.toLowerCase()) &&
          highlight.toLowerCase().includes(word.toLowerCase());

        return (
          <span
            key={`${word}-${idx}`}
            className="inline-block overflow-hidden align-bottom pb-[0.06em] -mb-[0.06em]"
          >
            <motion.span
              className={cn("inline-block", isHighlighted && "text-lime")}
              initial={{ y: "105%", opacity: 0 }}
              {...(immediate
                ? { animate: { y: "0%", opacity: 1 } }
                : {
                    whileInView: { y: "0%", opacity: 1 },
                    viewport: { once: true, amount: "some" },
                  })}
              transition={{
                duration: 0.55,
                delay: delay + idx * 0.045,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              {word}
            </motion.span>
            {idx < words.length - 1 ? "\u00A0" : ""}
          </span>
        );
      })}
    </Tag>
  );
}
