"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { PlanCheckoutButton } from "@/components/checkout/plan-checkout-button";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { useAuth } from "@/components/auth/auth-provider";

const FREE_FEATURES = [
  "Real-time clipping on YouTube, Twitch & Kick",
  "6 successful exports per month",
  "Up to 10 saved clips in local library",
  "1080p Quick Download & custom captions",
  "No watermark & no mandatory sign-in",
];

const LIFETIME_FEATURES = [
  "Everything in Pro Monthly",
  "Unlimited exports & 50-clip local library",
  "2K QHD remaster & Maximum de-blur",
  "One-time USD payment — no recurring subscription",
  "Lifetime access to Pro features",
];

export function PricingSection({
  highlightedPlan,
}: {
  highlightedPlan?: "monthly" | "lifetime" | null;
}) {
  const { user, entitlement } = useAuth();
  const isProMonthly =
    entitlement?.plan === "pro" && entitlement?.licenceType === "monthly";
  const isProLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  return (
    <section
      id="pricing"
      aria-labelledby="pricing-heading"
      className="border-t border-line/60 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Simple Pricing
          </p>
          <h2
            id="pricing-heading"
            className="mt-3 font-[family-name:var(--font-display)] text-3xl sm:text-4xl font-bold tracking-tight text-white"
          >
            Start free. Upgrade when you need unlimited exports.
          </h2>
          <p className="mt-3 text-base text-muted">
            Your clips always render and stay on your own device — zero cloud
            video uploads, zero watermarks.
          </p>
        </div>

        {user && isProMonthly && !isProLifetime && (
          <div className="mt-6 rounded-lg border border-lime/40 bg-surface p-4 text-sm text-white">
            You currently have an{" "}
            <strong className="text-lime">
              active Pro Monthly ({entitlement?.status})
            </strong>{" "}
            subscription. You can manage or cancel it in your Account page, or
            switch to Pro Lifetime below.
          </div>
        )}

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Free Tier */}
          <div className="flex flex-col justify-between rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-8">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Free
                </h3>
                <span className="font-mono text-2xl font-bold text-white">
                  $0
                </span>
              </div>
              <p className="mt-2 text-sm text-muted">
                Explore Clipki immediately with no account or card required.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-white/90">
                {FREE_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-8">
              <InstallClipkiButton
                variant="outline"
                label="Continue with Free"
                className="w-full"
              />
            </div>
          </div>

          {/* Pro Lifetime Tier */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-6 sm:p-8 shadow-[0_20px_60px_rgba(182,255,0,0.06)] ${
              highlightedPlan === "lifetime"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-lime/50"
            }`}
          >
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                    Pro Lifetime
                  </h3>
                  <span className="rounded-full bg-lime/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-lime">
                    One-Time
                  </span>
                </div>
                <span className="font-mono text-2xl font-bold text-lime">
                  $49
                </span>
              </div>
              <p className="mt-2 text-sm text-muted">
                One-time USD purchase for creators who want full export freedom.
              </p>
              <ul className="mt-6 space-y-3 text-sm text-white/90">
                {LIFETIME_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8">
              <PlanCheckoutButton planType="lifetime" className="w-full" />
            </div>
          </div>
        </div>

        <div className="mt-6 rounded-[var(--ck-radius)] border border-line/70 bg-surface/60 px-5 py-4 text-xs sm:text-sm text-muted">
          <span className="font-mono uppercase tracking-[0.1em] text-white/80">
            Subscriptions:
          </span>{" "}
          Pro Monthly and Pro Yearly plans are coming later. Pro Lifetime ($49
          one-time) is available now.
        </div>
      </div>
    </section>
  );
}
