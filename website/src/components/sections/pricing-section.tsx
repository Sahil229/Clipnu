"use client";

import * as React from "react";
import { Check, Minus } from "lucide-react";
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
  "10 saved clips in library",
  "6 exports per month",
  "1080p resolution",
  "30 FPS",
  "9:16 vertical aspect ratio",
  "No watermark",
  "Basic clipping and trimming",
  "Local video processing",
  "No sign-in required",
];

const PRO_CORE_FEATURES = [
  "50 saved clips in library",
  "Unlimited exports",
  "2K resolution",
  "Up to 60 FPS",
  "YouTube, Twitch and Kick support",
  "All aspect ratios: 9:16, 1:1, 4:5 and 16:9",
  "Enhanced Export",
  "Moment Finder",
  "AI Subtitles",
  "Advanced editing and trimming",
  "Batch ZIP export",
];

const COMPARISON_ROWS: Array<{
  label: string;
  free: string;
  monthly: string;
  yearly: string;
  lifetime: string;
}> = [
  {
    label: "Billing",
    free: "$0 forever",
    monthly: "$8/mo (renews monthly)",
    yearly: "$49/yr (renews yearly)",
    lifetime: "One-time payment",
  },
  {
    label: "Saved clips in library",
    free: "10 clips",
    monthly: "50 clips",
    yearly: "50 clips",
    lifetime: "50 clips",
  },
  {
    label: "Monthly exports",
    free: "6 / month",
    monthly: "Unlimited",
    yearly: "Unlimited",
    lifetime: "Unlimited",
  },
  {
    label: "Resolution & frame rate",
    free: "1080p · 30 FPS",
    monthly: "Up to 2K · 60 FPS",
    yearly: "Up to 2K · 60 FPS",
    lifetime: "Up to 2K · 60 FPS",
  },
  {
    label: "Supported platforms",
    free: "YouTube",
    monthly: "YouTube, Twitch & Kick",
    yearly: "YouTube, Twitch & Kick",
    lifetime: "YouTube, Twitch & Kick",
  },
  {
    label: "Aspect ratios",
    free: "9:16 only",
    monthly: "9:16, 1:1, 4:5 & 16:9",
    yearly: "9:16, 1:1, 4:5 & 16:9",
    lifetime: "9:16, 1:1, 4:5 & 16:9",
  },
  {
    label: "Enhanced Export",
    free: "—",
    monthly: "Included",
    yearly: "Included",
    lifetime: "Included",
  },
  {
    label: "Moment Finder",
    free: "—",
    monthly: "Included",
    yearly: "Included",
    lifetime: "Included",
  },
  {
    label: "AI Subtitles",
    free: "—",
    monthly: "Included",
    yearly: "Included",
    lifetime: "Included",
  },
  {
    label: "Advanced editing & trimming",
    free: "Basic clipping & trimming",
    monthly: "Included",
    yearly: "Included",
    lifetime: "Included",
  },
  {
    label: "Batch ZIP export",
    free: "—",
    monthly: "Included",
    yearly: "Included",
    lifetime: "Included",
  },
  {
    label: "Future Pro features",
    free: "—",
    monthly: "While subscribed",
    yearly: "While subscribed",
    lifetime: "Included at no extra charge",
  },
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
  const [comingSoonPlan, setComingSoonPlan] = React.useState<
    "Pro Monthly" | "Pro Yearly" | null
  >(null);

  React.useEffect(() => {
    if (!isApiConfigured()) {
      return;
    }
    let active = true;
    fetchPublicPricing()
      .then((data) => {
        if (active) {
          setPricing(data);
          setPricingLoaded(true);
        }
      })
      .catch(() => {
        if (active) setPricingLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const isProSub =
    entitlement?.plan === "pro" &&
    (entitlement?.licenceType === "monthly" ||
      entitlement?.licenceType === "yearly");
  const isProLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  const lifetimeCents = pricing?.lifetime.amountCents ?? null;
  const lifetimeStandardCents = pricing?.lifetime.standardAmountCents ?? 9000;
  const lifetimeIntroActive = pricing?.lifetime.introActive ?? false;

  const monthlyCents = pricing?.monthly.amountCents ?? 800;
  const monthlyRefCents = pricing?.monthly.referenceAmountCents ?? 1000;

  const yearlyCents = pricing?.yearly.amountCents ?? 4900;
  const yearlyRefCents = pricing?.yearly.referenceAmountCents ?? 6000;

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

        {user && isProSub && !isProLifetime && (
          <div className="mt-6 rounded-lg border border-lime/40 bg-surface p-4 text-sm text-white">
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

        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {/* Free Tier */}
          <div className="flex flex-col justify-between rounded-[var(--ck-radius)] border border-line bg-surface p-6">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Free
                </h3>
                <div className="text-right">
                  <span className="font-mono text-2xl font-bold text-white">
                    $0
                  </span>
                  <span className="ml-1 font-mono text-xs text-muted">
                    forever
                  </span>
                </div>
              </div>
              <p className="mt-2 text-sm text-muted">
                Start clipping immediately with no account or card required.
              </p>
              <ul className="mt-6 space-y-2.5 text-sm text-white/90">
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
                label="Get Started / Install Free"
                className="w-full"
              />
            </div>
          </div>

          {/* Pro Monthly Tier */}
          <div
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-6 ${
              highlightedPlan === "monthly"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-line"
            }`}
          >
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Pro Monthly
                </h3>
                <div className="text-right">
                  <span className="mr-1.5 font-mono text-xs text-muted line-through">
                    {formatUsd(monthlyRefCents)}
                  </span>
                  <span className="font-mono text-2xl font-bold text-white">
                    {formatUsd(monthlyCents)}
                  </span>
                  <span className="font-mono text-xs text-muted">/mo</span>
                </div>
              </div>
              <p className="mt-2 text-sm text-muted">
                Flexible monthly billing. Automatically renews until cancelled.
              </p>
              <ul className="mt-6 space-y-2.5 text-sm text-white/90">
                <li className="flex items-start gap-2.5 font-medium text-white">
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>Everything in Free</span>
                </li>
                {PRO_CORE_FEATURES.map((item) => (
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
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-6 ${
              highlightedPlan === "yearly"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-line"
            }`}
          >
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                  Pro Yearly
                </h3>
                <div className="text-right">
                  <span className="mr-1.5 font-mono text-xs text-muted line-through">
                    {formatUsd(yearlyRefCents)}
                  </span>
                  <span className="font-mono text-2xl font-bold text-white">
                    {formatUsd(yearlyCents)}
                  </span>
                  <span className="font-mono text-xs text-muted">/yr</span>
                </div>
              </div>
              <p className="mt-2 text-sm text-muted">
                Annual billing. Automatically renews yearly until cancelled.
              </p>
              <ul className="mt-6 space-y-2.5 text-sm text-white/90">
                <li className="flex items-start gap-2.5 font-medium text-white">
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>Everything in Pro Monthly</span>
                </li>
                {PRO_CORE_FEATURES.map((item) => (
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
            className={`flex flex-col justify-between rounded-[var(--ck-radius)] border bg-surface p-6 shadow-[0_20px_60px_rgba(182,255,0,0.06)] ${
              highlightedPlan === "lifetime"
                ? "border-lime shadow-[0_20px_60px_rgba(182,255,0,0.16)]"
                : "border-lime/50"
            }`}
          >
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-[family-name:var(--font-display)] text-xl font-bold text-white">
                    Pro Lifetime
                  </h3>
                  <span className="rounded-full bg-lime/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-lime">
                    One-Time
                  </span>
                </div>
                <div className="text-right">
                  {lifetimeCents !== null ? (
                    <>
                      {lifetimeIntroActive && (
                        <span className="mr-1.5 font-mono text-xs text-muted line-through">
                          {formatUsd(lifetimeStandardCents)}
                        </span>
                      )}
                      <span className="font-mono text-2xl font-bold text-lime">
                        {formatUsd(lifetimeCents)}
                      </span>
                    </>
                  ) : (
                    <span className="font-mono text-lg font-bold text-lime">
                      {pricingLoaded ? "USD" : "..."}
                    </span>
                  )}
                </div>
              </div>
              <p className="mt-2 text-sm text-muted">
                One-time USD purchase — no recurring subscription.
              </p>
              <ul className="mt-6 space-y-2.5 text-sm text-white/90">
                <li className="flex items-start gap-2.5 font-medium text-white">
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>Everything in Pro</span>
                </li>
                {PRO_CORE_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
                <li className="flex items-start gap-2.5 text-lime">
                  <Check
                    className="mt-0.5 h-4 w-4 shrink-0 text-lime"
                    aria-hidden="true"
                  />
                  <span>
                    Future features included in Clipki Pro at no additional
                    charge
                  </span>
                </li>
              </ul>
            </div>

            <div className="mt-8">
              <PlanCheckoutButton
                planType="lifetime"
                label="Get Lifetime Access"
                className="w-full"
              />
            </div>
          </div>
        </div>

        {/* Plan Comparison Table */}
        <div className="mt-12 rounded-[var(--ck-radius)] border border-line bg-surface overflow-hidden">
          <div className="border-b border-line px-6 py-4">
            <h3 className="font-[family-name:var(--font-display)] text-lg font-bold text-white">
              Compare Plans
            </h3>
            <p className="mt-1 text-xs sm:text-sm text-muted">
              Pro Monthly, Pro Yearly, and Pro Lifetime include identical Pro
              features. Only billing cadence and price differ.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-line bg-ink/40 font-mono text-[11px] uppercase tracking-[0.1em] text-muted">
                  <th className="px-6 py-3.5 font-medium">Feature</th>
                  <th className="px-4 py-3.5 font-medium text-white">Free</th>
                  <th className="px-4 py-3.5 font-medium text-white">
                    Pro Monthly
                  </th>
                  <th className="px-4 py-3.5 font-medium text-white">
                    Pro Yearly
                  </th>
                  <th className="px-6 py-3.5 font-medium text-lime">
                    Pro Lifetime
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.label} className="hover:bg-white/[0.02]">
                    <td className="px-6 py-3 font-medium text-white">
                      {row.label}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {row.free === "—" ? (
                        <Minus className="h-4 w-4 text-muted/60" aria-label="Not included" />
                      ) : (
                        row.free
                      )}
                    </td>
                    <td className="px-4 py-3 text-white/90">{row.monthly}</td>
                    <td className="px-4 py-3 text-white/90">{row.yearly}</td>
                    <td className="px-6 py-3 text-white/90">{row.lifetime}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-6 rounded-[var(--ck-radius)] border border-line/70 bg-surface/60 px-5 py-4 text-xs sm:text-sm text-muted">
          <span className="font-mono uppercase tracking-[0.1em] text-white/80">
            Currency &amp; Billing:
          </span>{" "}
          All prices are in USD. Lifetime customers retain all future Clipki Pro
          features at no additional charge.
        </div>
      </div>

      <ComingSoonModal
        open={comingSoonPlan !== null}
        planName={comingSoonPlan}
        onClose={() => setComingSoonPlan(null)}
      />
    </section>
  );
}
