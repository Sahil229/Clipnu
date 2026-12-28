"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ComingSoonModal } from "@/components/checkout/coming-soon-modal";
import { PlanCheckoutButton } from "@/components/checkout/plan-checkout-button";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { useAuth } from "@/components/auth/auth-provider";
import {
  fetchPublicPricing,
  isApiConfigured,
  type PublicPricingResponse,
} from "@/lib/api";

const FREE_FEATURES = [
  "Real-time YouTube clipping",
  "10 saved clips",
  "6 exports per month",
  "1080p resolution",
  "30 FPS",
  "9:16 vertical aspect ratio",
  "No watermark",
  "Basic clipping and trimming",
  "Local video processing",
  "No mandatory sign-in",
];

const PRO_FEATURES = [
  "50 saved clips",
  "Unlimited exports",
  "2K resolution",
  "Up to 60 FPS",
  "YouTube, Twitch and Kick",
  "All aspect ratios: 9:16, 1:1, 4:5 and 16:9",
  "Enhanced Export",
  "Moment Finder",
  "AI Subtitles",
  "Advanced editing and trimming",
  "Batch ZIP export",
];

function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export function PricingSection({
  highlightedPlan,
}: {
  highlightedPlan?: "monthly" | "yearly" | "lifetime" | null;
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
      <div className="mx-auto max-w-[1380px] px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Simple Pricing
          </p>
          <h2
            id="pricing-heading"
            className="mt-3 font-[family-name:var(--font-display)] text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-white leading-[1.12]"
          >
            Start free. Upgrade when you need unlimited exports.
          </h2>
          <p className="mt-4 text-base sm:text-lg text-muted leading-relaxed">
            Your clips always render and stay on your own device — zero cloud
            video uploads, zero watermarks.
          </p>
        </div>

        {user && isProSub && !isProLifetime && (
          <div className="mt-8 rounded-lg border border-lime/40 bg-surface p-4 text-sm text-white">
            You currently have an{" "}
            <strong className="text-lime">
              active Pro{" "}
              {entitlement?.licenceType === "yearly" ? "Yearly" : "Monthly"} (
              {entitlement?.status})
            </strong>{" "}
            subscription. You can manage or cancel it in your Account page, or
            upgrade to Pro Lifetime below.
          </div>
        )}

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4 lg:gap-7">
          {/* Free Tier */}
          <div className="flex flex-col justify-between rounded-[var(--ck-radius)] border border-line bg-surface/80 p-7 sm:p-8">
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Free
                </h3>
              </div>

              <div className="mt-4 flex items-baseline gap-2">
                <span className="font-mono text-4xl font-bold tracking-tight text-white">
                  $0
                </span>
                <span className="font-mono text-xs uppercase tracking-[0.08em] text-muted">
                  forever
                </span>
              </div>

              <p className="mt-3 min-h-[44px] text-sm leading-relaxed text-muted">
                Start clipping immediately with no account or card required.
              </p>

              <div className="my-6 border-t border-line/70" />

              <ul className="space-y-3 text-[14.5px] leading-relaxed text-white/90">
                {FREE_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <Check
                      className="mt-1 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8 pt-2">
              <InstallClipkiButton
                variant="outline"
                label="Get Started / Install Free"
                className="w-full"
              />
            </div>
          </div>

          {/* Pro Monthly Tier */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-7 sm:p-8 ${
              highlightedPlan === "monthly"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-line"
            }`}
          >
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Pro Monthly
                </h3>
              </div>

              <div className="mt-4 flex items-baseline gap-2">
                <span className="font-mono text-4xl font-bold tracking-tight text-white">
                  {formatUsd(monthlyCents)}
                </span>
                <span className="font-mono text-sm text-muted">/month</span>
                <span className="ml-1 font-mono text-sm text-muted line-through">
                  {formatUsd(monthlyRefCents)}/mo
                </span>
              </div>

              <p className="mt-3 min-h-[44px] text-sm leading-relaxed text-muted">
                Flexible monthly billing. Automatically renews until cancelled.
              </p>

              <div className="my-6 border-t border-line/70" />

              <ul className="space-y-3 text-[14.5px] leading-relaxed text-white/90">
                <li className="flex items-start gap-3 font-medium text-white">
                  <Check
                    className="mt-1 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>Everything in Free</span>
                </li>
                {PRO_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <Check
                      className="mt-1 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8 pt-2">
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

          {/* Pro Yearly Tier */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-7 sm:p-8 ${
              highlightedPlan === "yearly"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-line"
            }`}
          >
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Pro Yearly
                </h3>
              </div>

              <div className="mt-4 flex items-baseline gap-2">
                <span className="font-mono text-4xl font-bold tracking-tight text-white">
                  {formatUsd(yearlyCents)}
                </span>
                <span className="font-mono text-sm text-muted">/year</span>
                <span className="ml-1 font-mono text-sm text-muted line-through">
                  {formatUsd(yearlyRefCents)}/yr
                </span>
              </div>

              <p className="mt-3 min-h-[44px] text-sm leading-relaxed text-muted">
                Annual billing. Automatically renews yearly until cancelled.
              </p>

              <div className="my-6 border-t border-line/70" />

              <ul className="space-y-3 text-[14.5px] leading-relaxed text-white/90">
                <li className="flex items-start gap-3 font-medium text-white">
                  <Check
                    className="mt-1 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>Everything in Pro Monthly</span>
                </li>
                {PRO_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <Check
                      className="mt-1 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8 pt-2">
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

          {/* Pro Lifetime Tier */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-7 sm:p-8 shadow-[0_20px_70px_rgba(182,255,0,0.08)] ${
              highlightedPlan === "lifetime"
                ? "border-lime shadow-[0_20px_70px_rgba(182,255,0,0.18)]"
                : "border-lime/60"
            }`}
          >
            <div className="flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Pro Lifetime
                </h3>
                <span className="rounded-full bg-lime/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-lime">
                  One-Time
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-baseline gap-2">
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
                      one-time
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

              <p className="mt-3 min-h-[44px] text-sm leading-relaxed text-muted">
                Pay once in USD — no recurring subscription.
              </p>

              <div className="my-6 border-t border-line/70" />

              <ul className="space-y-3 text-[14.5px] leading-relaxed text-white/90">
                <li className="flex items-start gap-3 font-medium text-white">
                  <Check
                    className="mt-1 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>Everything in Pro</span>
                </li>
                {PRO_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-3">
                    <Check
                      className="mt-1 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
                <li className="flex items-start gap-3 text-lime">
                  <Check
                    className="mt-1 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>
                    Future Clipki Pro features at no additional charge
                  </span>
                </li>
              </ul>
            </div>

            <div className="mt-8 pt-2">
              <PlanCheckoutButton
                planType="lifetime"
                label="Get Lifetime Access"
                className="w-full"
              />
            </div>
          </div>
        </div>

        <p className="mt-8 text-xs sm:text-sm text-muted">
          All prices are in USD. Pro Monthly, Pro Yearly, and Pro Lifetime
          include identical Pro features.
        </p>
      </div>

      <ComingSoonModal
        open={comingSoonPlan !== null}
        planName={comingSoonPlan}
        onClose={() => setComingSoonPlan(null)}
      />
    </section>
  );
}
