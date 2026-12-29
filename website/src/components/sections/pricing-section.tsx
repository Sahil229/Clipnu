"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ComingSoonModal } from "@/components/checkout/coming-soon-modal";
import { PlanCheckoutButton } from "@/components/checkout/plan-checkout-button";
import { useAuth } from "@/components/auth/auth-provider";
import {
  fetchPublicPricing,
  isApiConfigured,
  type PublicPricingResponse,
} from "@/lib/api";

type ComparisonValue = boolean | string;

const COMPARISON_ROWS: Array<{
  feature: string;
  description?: string;
  free: ComparisonValue;
  pro: ComparisonValue;
}> = [
  { feature: "Saved clips", free: "10", pro: "50" },
  { feature: "Monthly exports", free: "6", pro: "Unlimited" },
  { feature: "Resolution", free: "1080p", pro: "2K" },
  { feature: "Frame rate", free: "30 FPS", pro: "Up to 60 FPS" },
  { feature: "YouTube clipping", free: true, pro: true },
  { feature: "Twitch support", free: false, pro: true },
  { feature: "Kick support", free: false, pro: true },
  { feature: "Video shapes", free: "9:16", pro: "9:16, 1:1, 4:5, 16:9" },
  { feature: "Enhanced Export", free: false, pro: true },
  { feature: "Moment Finder", free: false, pro: true },
  { feature: "AI Subtitles", free: false, pro: true },
  { feature: "Advanced trimming", free: false, pro: true },
  { feature: "Batch ZIP export", free: false, pro: true },
  {
    feature: "Creator Presets",
    description: "Save up to 20 reusable clip layouts and export settings.",
    free: false,
    pro: true,
  },
  {
    feature: "Custom Branding",
    description:
      "Add your @handle to your clips with an adjustable text overlay.",
    free: false,
    pro: true,
  },
];

function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

function ComparisonCell({
  value,
  isPro = false,
}: {
  value: ComparisonValue;
  isPro?: boolean;
}) {
  if (value === true) {
    return (
      <span className="inline-flex items-center justify-center">
        <Check
          className={`h-4 w-4 ${isPro ? "text-lime" : "text-white/80"}`}
          aria-hidden="true"
        />
        <span className="sr-only">Yes</span>
      </span>
    );
  }
  if (value === false) {
    return (
      <span className="inline-flex items-center justify-center">
        <Minus className="h-4 w-4 text-muted/60" aria-hidden="true" />
        <span className="sr-only">No</span>
      </span>
    );
  }
  return (
    <span className={isPro ? "font-medium text-white" : "text-muted"}>
      {value}
    </span>
  );
}

export function PricingSection({
  highlightedPlan,
  showComparison = false,
}: {
  highlightedPlan?: "monthly" | "yearly" | "lifetime" | null;
  showComparison?: boolean;
}) {
  const { user, entitlement } = useAuth();
  const [pricing, setPricing] = React.useState<PublicPricingResponse | null>(
    null
  );
  const [pricingLoaded, setPricingLoaded] = React.useState(
    () => !isApiConfigured()
  );
  const [pricingError, setPricingError] = React.useState(
    () => !isApiConfigured()
  );
  const [comingSoonPlan, setComingSoonPlan] = React.useState<
    "Pro Monthly" | "Pro Yearly" | null
  >(null);

  const runPricingFetch = React.useCallback((isActive: () => boolean) => {
    if (!isApiConfigured()) {
      return;
    }

    fetchPublicPricing()
      .then((data) => {
        if (!isActive()) return;
        setPricing(data);
        setPricingLoaded(true);
        setPricingError(false);
      })
      .catch(() => {
        if (!isActive()) return;
        setPricing(null);
        setPricingLoaded(true);
        setPricingError(true);
      });
  }, []);

  React.useEffect(() => {
    let active = true;
    runPricingFetch(() => active);
    return () => {
      active = false;
    };
  }, [runPricingFetch]);

  const handleRetryPricing = React.useCallback(() => {
    if (!isApiConfigured()) return;
    setPricingLoaded(false);
    setPricingError(false);
    runPricingFetch(() => true);
  }, [runPricingFetch]);

  const isProSub =
    entitlement?.plan === "pro" &&
    (entitlement?.licenceType === "monthly" ||
      entitlement?.licenceType === "yearly");
  const isProLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  const lifetimeCents =
    typeof pricing?.lifetime?.amountCents === "number" &&
    pricing.lifetime.amountCents > 0
      ? pricing.lifetime.amountCents
      : null;
  const lifetimeStandardCents =
    typeof pricing?.lifetime?.standardAmountCents === "number" &&
    pricing.lifetime.standardAmountCents > 0
      ? pricing.lifetime.standardAmountCents
      : 9000;
  const lifetimeIntroActive = pricing?.lifetime?.introActive ?? false;

  const monthlyCents = pricing?.monthly?.amountCents ?? 800;
  const monthlyRefCents = pricing?.monthly?.referenceAmountCents ?? 1000;

  const yearlyCents = pricing?.yearly?.amountCents ?? 4900;
  const yearlyRefCents = pricing?.yearly?.referenceAmountCents ?? 6000;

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
            Start free. Upgrade when you need more.
          </h2>
          <p className="mt-3 text-base text-muted">
            {showComparison
              ? "Choose a Clipki Pro billing option below, or compare Free vs Pro capabilities."
              : "Every Clipki Pro plan unlocks identical features — only the billing cadence differs."}
          </p>
        </div>

        {user && isProSub && !isProLifetime && (
          <div className="mt-6 rounded-lg border border-lime/40 bg-surface p-4 text-sm text-white">
            You currently have an{" "}
            <strong className="text-lime">
              active Pro{" "}
              {entitlement?.licenceType === "yearly" ? "Yearly" : "Monthly"} (
              {entitlement?.status})
            </strong>{" "}
            subscription. Manage it in your Account page or upgrade to Pro
            Lifetime below.
          </div>
        )}

        {/* Three Equally Sized Pro Plan Cards */}
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          {/* Card 1: Pro Monthly */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface/80 p-7 sm:p-8 ${
              highlightedPlan === "monthly"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.14)]"
                : "border-line"
            }`}
          >
            <div>
              <h3 className="font-[family-name:var(--font-display)] text-lg font-bold text-white">
                Pro Monthly
              </h3>

              <div className="mt-5 flex items-baseline gap-2">
                <span className="font-mono text-4xl font-bold tracking-tight text-white">
                  {formatUsd(monthlyCents)}
                </span>
                <span className="font-mono text-sm text-muted">/month</span>
                <span className="ml-1 font-mono text-sm text-muted line-through">
                  {formatUsd(monthlyRefCents)}
                </span>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-muted">
                Flexible monthly billing.
              </p>
            </div>

            <div className="mt-8">
              <Button
                type="button"
                variant="outline"
                size="md"
                className="w-full"
                onClick={() => setComingSoonPlan("Pro Monthly")}
              >
                Coming Soon
              </Button>
            </div>
          </div>

          {/* Card 2: Pro Yearly */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface/80 p-7 sm:p-8 ${
              highlightedPlan === "yearly"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.14)]"
                : "border-line"
            }`}
          >
            <div>
              <h3 className="font-[family-name:var(--font-display)] text-lg font-bold text-white">
                Pro Yearly
              </h3>

              <div className="mt-5 flex items-baseline gap-2">
                <span className="font-mono text-4xl font-bold tracking-tight text-white">
                  {formatUsd(yearlyCents)}
                </span>
                <span className="font-mono text-sm text-muted">/year</span>
                <span className="ml-1 font-mono text-sm text-muted line-through">
                  {formatUsd(yearlyRefCents)}
                </span>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-muted">
                Better value with annual billing.
              </p>
            </div>

            <div className="mt-8">
              <Button
                type="button"
                variant="outline"
                size="md"
                className="w-full"
                onClick={() => setComingSoonPlan("Pro Yearly")}
              >
                Coming Soon
              </Button>
            </div>
          </div>

          {/* Card 3: Pro Lifetime (Subtly Highlighted) */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-7 sm:p-8 shadow-[0_20px_60px_rgba(182,255,0,0.06)] ${
              highlightedPlan === "lifetime"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-lime/55"
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-lg font-bold text-white">
                  Pro Lifetime
                </h3>
                <span className="rounded-full bg-lime/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-lime">
                  One-Time
                </span>
              </div>

              <div className="mt-5 flex flex-wrap items-baseline gap-2">
                {!pricingLoaded ? (
                  <span
                    className="inline-block h-10 w-24 animate-pulse rounded bg-lime/15 align-middle"
                    aria-label="Loading Lifetime price"
                  />
                ) : lifetimeCents !== null ? (
                  <>
                    <span className="font-mono text-4xl font-bold tracking-tight text-lime">
                      {formatUsd(lifetimeCents)}
                    </span>
                    <span className="font-mono text-sm text-muted">
                      One-time payment
                    </span>
                    {lifetimeIntroActive && (
                      <span className="ml-1 font-mono text-sm text-muted line-through">
                        {formatUsd(lifetimeStandardCents)}
                      </span>
                    )}
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-semibold text-amber-200">
                      {pricingError ? "Price unavailable" : "Loading..."}
                    </span>
                    {isApiConfigured() && (
                      <button
                        type="button"
                        onClick={handleRetryPricing}
                        className="font-mono text-xs text-lime underline hover:opacity-85"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                )}
              </div>

              <p className="mt-4 text-sm leading-relaxed text-muted">
                Pay once. Keep Pro forever.
              </p>
            </div>

            <div className="mt-8">
              <PlanCheckoutButton
                planType="lifetime"
                label="Get Lifetime"
                className="w-full"
              />
            </div>
          </div>
        </div>

        {/* Homepage Comparison Link (hidden on dedicated Pricing page) */}
        {!showComparison && (
          <p className="mt-6 text-center text-xs sm:text-sm text-muted">
            Free includes 6 YouTube exports/month and 10 saved clips.{" "}
            <Link
              href="/pricing#comparison"
              className="text-lime hover:opacity-85 transition-opacity ck-link-underline"
            >
              Compare Free vs Pro →
            </Link>
          </p>
        )}

        {/* Dedicated Pricing Page: Free vs Pro Feature Comparison */}
        {showComparison && (
          <div id="comparison" className="mt-16 sm:mt-20">
            <div className="max-w-2xl">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
                Feature Comparison
              </p>
              <h3 className="mt-2 font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Free vs Pro
              </h3>
              <p className="mt-2 text-sm text-muted">
                Pro Monthly, Pro Yearly, and Pro Lifetime include all Pro
                features listed below.
              </p>
            </div>

            <div className="mt-8 overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line">
                    <th
                      scope="col"
                      className="py-4 pr-4 font-mono text-xs font-medium uppercase tracking-[0.1em] text-muted"
                    >
                      Features
                    </th>
                    <th
                      scope="col"
                      className="w-36 px-4 py-4 text-center font-mono text-xs font-medium uppercase tracking-[0.1em] text-white"
                    >
                      Free
                    </th>
                    <th
                      scope="col"
                      className="w-48 bg-lime/[0.04] px-4 py-4 text-center font-mono text-xs font-semibold uppercase tracking-[0.1em] text-lime"
                    >
                      Pro
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.feature} className="hover:bg-white/[0.015]">
                      <td className="py-3.5 pr-4 text-white/90">
                        <span>{row.feature}</span>
                        {row.description && (
                          <span className="mt-0.5 block text-xs text-muted">
                            {row.description}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <ComparisonCell value={row.free} />
                      </td>
                      <td className="bg-lime/[0.04] px-4 py-3.5 text-center">
                        <ComparisonCell value={row.pro} isPro />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <ComingSoonModal
        open={comingSoonPlan !== null}
        planName={comingSoonPlan}
        onClose={() => setComingSoonPlan(null)}
      />
    </section>
  );
}
