"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Grainient } from "@/components/motion/grainient";

const CLIPKI_GRAINIENT_COLORS = [
  "#ACFF73",
  "#B6FF00",
  "#8CEB4C",
  "#39E75F",
  "#A5FB0C",
];

/**
 * Early Access Section:
 * Interactive WebGL2 Grainient shader with Clipki's lime/green tokens
 * (plus bg-soft-gradient CSS fallback) and disabled Coming Soon email input.
 */
export function EarlyAccessSection() {
  return (
    <section id="early-access" className="py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="bg-soft-gradient relative overflow-hidden rounded-[var(--ck-radius-lg)] px-6 py-12 sm:px-12 sm:py-16 text-ink">
          {/* Interactive WebGL2 fluid gradient + animated film grain */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
          >
            <Grainient
              colors={CLIPKI_GRAINIENT_COLORS}
              angle={55}
              flow={0.8}
              silk={0.35}
              grainAmount={0.08}
              type="linear"
              bands={1}
              softness={1}
              scale={1}
              speed={1}
              grainSize={1.2}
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

          <div className="relative z-10 max-w-2xl">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-forest">
              Early access
            </span>
            <h2 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-6xl font-extrabold leading-[0.98] tracking-[-0.035em] text-ink">
              Get early access
            </h2>
            <p className="mt-4 text-base sm:text-lg leading-relaxed text-forest">
              Clipki is in early access. Public signups and install steps are
              opening soon.
            </p>

            <form
              onSubmit={(e) => e.preventDefault()}
              className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center"
            >
              <label htmlFor="early-access-email" className="sr-only">
                Email address (coming soon)
              </label>
              <Input
                id="early-access-email"
                type="email"
                name="email"
                placeholder="Coming soon..."
                tone="light"
                disabled
                aria-disabled="true"
                className="sm:max-w-sm disabled:cursor-not-allowed disabled:opacity-75"
              />

              <Button
                type="submit"
                variant="ink"
                size="md"
                disabled
                aria-disabled="true"
                className="w-full sm:w-auto disabled:cursor-not-allowed disabled:opacity-75"
              >
                <span>Coming soon</span>
              </Button>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
