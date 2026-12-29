"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Puzzle, Sparkles, Video, Subtitles } from "lucide-react";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { PricingSection } from "@/components/sections/pricing-section";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";

const CAPABILITIES = [
  {
    icon: Video,
    title: "Capture while you watch",
    description:
      "Clip moments in real time on YouTube with Free—no downloading whole videos. Unlock Twitch and Kick with Pro.",
  },
  {
    icon: Sparkles,
    title: "Discover & customize",
    description:
      "Frame single or split-screen 9:16 clips with a title banner on Free. Pro unlocks Moment Finder, trimming, AI subtitles with caption styles, and 1:1, 4:5, and 16:9 shapes.",
  },
  {
    icon: Subtitles,
    title: "Export on your device",
    description:
      "Save 1080p clips with Standard quality and 1080p Enhanced Export (Balanced Clarity) on Free. Pro unlocks High/Studio presets, 2K Enhanced Export, Maximum Clarity, 60 FPS, and Batch ZIP Export.",
  },
];

export default function WelcomePage() {
  const { user, entitlement } = useAuth();
  const [showToolbarGuide, setShowToolbarGuide] = React.useState(false);

  return (
    <>
      <Navbar />
      <main id="main-content" className="flex-1 pt-28 sm:pt-36">
        {/* Welcome Hero */}
        <section className="mx-auto max-w-5xl px-4 pb-16 sm:px-6">
          <div className="rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-10 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
            <div className="inline-flex items-center gap-2 rounded-full border border-lime/30 bg-lime/10 px-3 py-1 font-mono text-xs uppercase tracking-[0.12em] text-lime">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Extension Installed</span>
            </div>

            <h1 className="mt-4 font-[family-name:var(--font-display)] text-3xl sm:text-5xl font-bold tracking-tight text-white">
              Welcome to Clipki!
            </h1>
            <p className="mt-3 text-lg sm:text-xl text-white/90">
              Capture standout moments while you watch and turn them into
              shareable clips.
            </p>
            <p className="mt-3 max-w-2xl text-sm sm:text-base text-muted">
              Your Free plan is ready to use right away—no account or payment
              required. Free includes{" "}
              <strong className="text-white">
                6 YouTube exports per month
              </strong>
              ,{" "}
              <strong className="text-white">10 saved clips</strong>, and{" "}
              <strong className="text-white">
                1080p Enhanced Export (Balanced Clarity)
              </strong>
              . Want Twitch &amp; Kick, unlimited exports, Moment Finder, AI
              subtitles, or 2K QHD? You can upgrade to Pro anytime.
            </p>

            {/* Get Started CTA */}
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button asChild size="md">
                <a
                  href="https://www.youtube.com"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open YouTube &amp; Start Clipping
                </a>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => setShowToolbarGuide((prev) => !prev)}
              >
                <Puzzle className="h-4 w-4" aria-hidden="true" />
                <span>How to open Clipki</span>
              </Button>
              {user ? (
                <Button asChild variant="outline" size="md">
                  <Link href="/account">
                    {entitlement?.plan === "pro"
                      ? "Connect Pro Account"
                      : "View Account"}
                  </Link>
                </Button>
              ) : (
                <Button asChild variant="outline" size="md">
                  <Link href="/login">Already have Pro? Sign in</Link>
                </Button>
              )}
            </div>

            {showToolbarGuide && (
              <div className="mt-6 rounded-lg border border-lime/30 bg-ink/70 p-4 text-sm text-white">
                <p className="font-mono text-xs uppercase tracking-[0.1em] text-lime">
                  3 quick steps to start
                </p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-white/90">
                  <li>
                    Click the <strong>Extensions</strong> puzzle icon in the
                    top-right Chrome toolbar and pin <strong>Clipki</strong>.
                  </li>
                  <li>
                    Open any YouTube video (or Twitch and Kick with Pro).
                  </li>
                  <li>
                    Click the <strong>Clipki</strong> icon in your toolbar,
                    draw your frame, and hit record while watching.
                  </li>
                </ol>
              </div>
            )}

            {/* Product Introduction */}
            <div className="mt-10 grid grid-cols-1 gap-4 border-t border-line pt-8 md:grid-cols-3">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.title}
                    className="rounded-lg border border-line bg-ink/50 p-4"
                  >
                    <Icon
                      className="h-5 w-5 text-lime"
                      aria-hidden="true"
                    />
                    <h2 className="mt-3 font-[family-name:var(--font-display)] text-base font-semibold text-white">
                      {cap.title}
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">
                      {cap.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Pro Plans */}
        <PricingSection />
      </main>
      <Footer />
    </>
  );
}
