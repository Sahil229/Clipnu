"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ComingSoonModal } from "@/components/checkout/coming-soon-modal";
import { DodoTestCheckoutButton } from "@/components/checkout/dodo-test-checkout-button";
import { IndiaRazorpayTestCheckoutButton } from "@/components/checkout/india-razorpay-test-button";
import { useAuth } from "@/components/auth/auth-provider";
import {
  fetchPublicRegionalPricingV2,
  isApiConfigured,
  type BillingCurrency,
  type BillingPlanId,
  type PublicRegionalPricingV2Response,
  type RegionalPlanPrice,
} from "@/lib/api";

const SESSION_CURRENCY_KEY = "clipki_pricing_currency";

type ComparisonValue = boolean | string;

const COMPARISON_ROWS: Array<{
  feature: string;
  description?: string;
  free: ComparisonValue;
  pro: ComparisonValue;
}> = [
  { feature: "Saved clips", free: "10", pro: "50" },
  { feature: "Monthly exports", free: "6", pro: "Unlimited" },
  { feature: "Resolution", free: "1080p", pro: "Up to 2K QHD" },
  { feature: "Frame rate", free: "30 FPS", pro: "Up to 60 FPS" },
  { feature: "Quality presets", free: "Standard", pro: "Standard, High, Studio" },
  {
    feature: "Enhanced Export",
    free: "1080p (Balanced Clarity)",
    pro: "2K QHD & Maximum Clarity",
  },
  { feature: "YouTube clipping", free: true, pro: true },
  { feature: "Twitch support", free: false, pro: true },
  { feature: "Kick support", free: false, pro: true },
  { feature: "Video shapes", free: "9:16", pro: "9:16, 1:1, 4:5, 16:9" },
  { feature: "Moment Finder", free: false, pro: true },
  { feature: "AI Subtitles & caption styles", free: false, pro: true },
  { feature: "Advanced trimming", free: false, pro: true },
  { feature: "Batch ZIP export", free: false, pro: true },
];

function buildFallbackPricing(
  currency: BillingCurrency
): PublicRegionalPricingV2Response {
  const isInr = currency === "INR";
  const market = isInr ? "IN" : "INTL";
  const provider = isInr ? "razorpay" : "dodo";
  const plans: RegionalPlanPrice[] = [
    {
      id: "free",
      name: "Free",
      interval: "none",
      amountMinor: 0,
      currency,
      displayPrice: isInr ? "₹0" : "$0",
      intervalLabel: null,
      offerLabel: "Launch Offer",
      provider: null,
      available: true,
      availabilityReason: null,
      features: ["10 saved clips", "6 exports / month", "YouTube, 1080p, 30 FPS"],
    },
    {
      id: "monthly",
      name: "Pro Monthly",
      interval: "month",
      amountMinor: isInr ? 29900 : 900,
      currency,
      displayPrice: isInr ? "₹299" : "$9",
      intervalLabel: "/month",
      offerLabel: "Launch Offer",
      provider,
      available: false,
      availabilityReason: null,
      features: [
        "All Pro creator tools",
        "Unlimited exports",
        "Flexible monthly billing",
      ],
    },
    {
      id: "yearly",
      name: "Pro Yearly",
      interval: "year",
      amountMinor: isInr ? 199900 : 5900,
      currency,
      displayPrice: isInr ? "₹1,999" : "$59",
      intervalLabel: "/year",
      offerLabel: "Launch Offer",
      provider,
      available: false,
      availabilityReason: null,
      features: ["All Pro creator tools", "Unlimited exports", "Annual billing"],
    },
    {
      id: "lifetime",
      name: "Pro Lifetime",
      interval: "one_time",
      amountMinor: isInr ? 399900 : 11900,
      currency,
      displayPrice: isInr ? "₹3,999" : "$119",
      intervalLabel: "one-time",
      offerLabel: "Launch Offer",
      provider,
      available: false,
      availabilityReason: null,
      features: [
        "50 saved clips",
        "Unlimited exports",
        "YouTube, Twitch & Kick",
        "2K QHD, 60 FPS & AI Subtitles",
      ],
    },
  ];
  const plansById = plans.reduce(
    (acc, plan) => {
      acc[plan.id] = plan;
      return acc;
    },
    {} as Record<BillingPlanId, RegionalPlanPrice>
  );
  return {
    version: 2,
    offerLabel: "Launch Offer",
    market,
    provider,
    currency,
    eligibility: {
      market,
      currency,
      provider,
      ipCountry: null,
      declaredCountry: null,
      verifiedCountry: null,
      requiresBillingCountryConfirmation: false,
      countryMismatch: false,
      manualReviewRecommended: false,
      eligibilityStatus: isInr ? "eligible_pending_confirmation" : "international",
      reason: "",
    },
    plans,
    plansById,
    fetchedAt: "",
  };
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

function LaunchOfferBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-lime/40 bg-lime/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-lime">
      {label}
    </span>
  );
}

function readSessionCurrency(): BillingCurrency | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.sessionStorage.getItem(SESSION_CURRENCY_KEY);
    if (val === "INR" || val === "USD") return val;
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function saveSessionCurrency(currency: BillingCurrency): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_CURRENCY_KEY, currency);
  } catch {
    // Ignore storage access errors
  }
}

const subscribeNoop = () => () => {};
const getServerSessionCurrency = (): BillingCurrency | null => null;

export function PricingSection({
  highlightedPlan,
  showComparison = false,
}: {
  highlightedPlan?: "monthly" | "yearly" | "lifetime" | null;
  showComparison?: boolean;
}) {
  const { user, entitlement } = useAuth();
  const savedCurrency = React.useSyncExternalStore(
    subscribeNoop,
    readSessionCurrency,
    getServerSessionCurrency
  );
  const [selectedCurrency, setSelectedCurrency] =
    React.useState<BillingCurrency | null>(null);
  const [pricing, setPricing] =
    React.useState<PublicRegionalPricingV2Response | null>(null);
  const [pricingLoaded, setPricingLoaded] = React.useState(
    () => !isApiConfigured()
  );
  const [isStaleFallback, setIsStaleFallback] = React.useState(
    () => !isApiConfigured()
  );
  const [comingSoonPlan, setComingSoonPlan] = React.useState<
    "Pro Monthly" | "Pro Yearly" | null
  >(null);

  const runPricingFetch = React.useCallback(
    (currency: BillingCurrency | null, isActive: () => boolean) => {
      if (!isApiConfigured()) {
        return;
      }

      fetchPublicRegionalPricingV2({
        currency,
      })
        .then((data) => {
          if (!isActive()) return;
          setPricing(data);
          setSelectedCurrency((prev) => prev ?? data.currency);
          setPricingLoaded(true);
          setIsStaleFallback(false);
        })
        .catch(() => {
          if (!isActive()) return;
          setPricing(buildFallbackPricing(currency ?? "USD"));
          setPricingLoaded(true);
          setIsStaleFallback(true);
        });
    },
    []
  );

  React.useEffect(() => {
    let active = true;
    const saved = readSessionCurrency();
    runPricingFetch(saved, () => active);
    return () => {
      active = false;
    };
  }, [runPricingFetch]);

  const handleSelectCurrency = React.useCallback(
    (next: BillingCurrency) => {
      setSelectedCurrency(next);
      saveSessionCurrency(next);
      setPricing((prev) =>
        prev && prev.currency === next ? prev : buildFallbackPricing(next)
      );
      if (isApiConfigured()) {
        runPricingFetch(next, () => true);
      }
    },
    [runPricingFetch]
  );

  const handleRetryPricing = React.useCallback(() => {
    if (!isApiConfigured()) return;
    setPricingLoaded(false);
    setIsStaleFallback(false);
    runPricingFetch(selectedCurrency ?? savedCurrency, () => true);
  }, [selectedCurrency, savedCurrency, runPricingFetch]);

  const activeCurrency: BillingCurrency =
    selectedCurrency ?? savedCurrency ?? pricing?.currency ?? "USD";
  const activePricing =
    pricing && pricing.currency === activeCurrency
      ? pricing
      : buildFallbackPricing(activeCurrency);
  const offerLabel = activePricing.offerLabel || "Launch Offer";

  const isProSub =
    entitlement?.plan === "pro" &&
    (entitlement?.licenceType === "monthly" ||
      entitlement?.licenceType === "yearly");
  const isProLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  const cards = activePricing.plans;

  return (
    <section
      id="pricing"
      aria-labelledby="pricing-heading"
      className="border-t border-line/60 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="ck-eyebrow">Simple Pricing</p>
            <h2 id="pricing-heading" className="mt-3 ck-section-heading">
              Start free. Upgrade when you need more.
            </h2>
            <p className="mt-3 ck-body">
              {showComparison
                ? "Choose a Clipki Pro billing option below, or compare Free vs Pro capabilities."
                : "Every Clipki Pro plan unlocks identical features — only the billing cadence differs."}
            </p>
          </div>

          {/* Compact two-option currency switcher */}
          <div
            role="group"
            aria-label="Currency"
            className="inline-flex w-fit items-center rounded-lg border border-line bg-surface p-1"
          >
            <button
              type="button"
              aria-pressed={activeCurrency === "INR"}
              onClick={() => handleSelectCurrency("INR")}
              className={`rounded-md px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime ${
                activeCurrency === "INR"
                  ? "bg-lime text-ink"
                  : "text-muted hover:text-white"
              }`}
            >
              INR ₹
            </button>
            <button
              type="button"
              aria-pressed={activeCurrency === "USD"}
              onClick={() => handleSelectCurrency("USD")}
              className={`rounded-md px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime ${
                activeCurrency === "USD"
                  ? "bg-lime text-ink"
                  : "text-muted hover:text-white"
              }`}
            >
              USD $
            </button>
          </div>
        </div>

        {isStaleFallback && pricingLoaded && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-surface p-3.5 text-xs text-amber-200">
            <span>
              Live pricing could not be reached. Displayed prices are cached
              estimates and will be verified at checkout.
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

        {user && isProSub && !isProLifetime && (
          <div className="mt-6 rounded-lg border border-lime/40 bg-surface p-4 text-sm text-white">
            You currently have an{" "}
            <strong className="text-lime">
              active Pro{" "}
              {entitlement?.licenceType === "yearly" ? "Yearly" : "Monthly"} (
              {entitlement?.status})
            </strong>{" "}
            subscription. Manage it in your Account page.
          </div>
        )}

        {/* Four Pricing Cards: Free, Pro Monthly, Pro Yearly, Pro Lifetime */}
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {cards.map((plan) => {
            const isHighlighted =
              highlightedPlan === plan.id ||
              (!highlightedPlan && plan.id === "lifetime");
            const isCurrentFree =
              plan.id === "free" && (!entitlement || entitlement.plan === "free");
            const isCurrentPro =
              entitlement?.plan === "pro" &&
              entitlement.licenceType === plan.id;

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-[var(--ck-radius)] border p-6 sm:p-7 ${
                  isHighlighted
                    ? "border-lime/65 bg-surface shadow-[0_20px_60px_rgba(182,255,0,0.08)]"
                    : "border-line bg-surface/80"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-[family-name:var(--font-display)] text-lg font-bold text-white">
                      {plan.name}
                    </h3>
                    <LaunchOfferBadge label={plan.offerLabel || offerLabel} />
                  </div>

                  <div className="mt-5 flex flex-wrap items-baseline gap-2">
                    {!pricingLoaded ? (
                      <span
                        className="inline-block h-10 w-24 animate-pulse rounded bg-lime/15 align-middle"
                        aria-label={`Loading ${plan.name} price`}
                      />
                    ) : (
                      <>
                        <span
                          className={`font-[family-name:var(--font-display)] text-4xl font-extrabold tracking-tight ${
                            plan.id === "lifetime" ? "text-lime" : "text-white"
                          }`}
                        >
                          {plan.displayPrice}
                        </span>
                        {plan.intervalLabel && (
                          <span className="text-sm text-muted">
                            {plan.intervalLabel}
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <ul className="mt-5 space-y-2 text-xs text-muted">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-lime"
                          aria-hidden="true"
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-7">
                  {plan.id === "free" ? (
                    <Button
                      asChild
                      variant="outline"
                      size="md"
                      className="w-full"
                    >
                      <Link href={isCurrentFree ? "/account" : "/login"}>
                        {isCurrentFree ? "Current Plan" : "Start Free"}
                      </Link>
                    </Button>
                  ) : isCurrentPro ? (
                    <Button
                      disabled
                      variant="outline"
                      size="md"
                      className="w-full"
                    >
                      Active Plan
                    </Button>
                  ) : activePricing.currency === "INR" &&
                    plan.provider === "razorpay" &&
                    plan.available ? (
                    <IndiaRazorpayTestCheckoutButton
                      planType={plan.id}
                      planName={plan.name}
                      declaredCountry="IN"
                      variant={plan.id === "lifetime" ? "primary" : "outline"}
                      className="w-full"
                    />
                  ) : activePricing.currency === "USD" &&
                    plan.provider === "dodo" &&
                    plan.available ? (
                    <DodoTestCheckoutButton
                      planType={plan.id}
                      planName={plan.name}
                      declaredCountry="US"
                      variant={plan.id === "lifetime" ? "primary" : "outline"}
                      className="w-full"
                    />
                  ) : (
                    <Button
                      type="button"
                      variant={plan.id === "lifetime" ? "primary" : "outline"}
                      size="md"
                      className="w-full"
                      onClick={() =>
                        setComingSoonPlan(
                          plan.id === "monthly" ? "Pro Monthly" : "Pro Yearly"
                        )
                      }
                    >
                      Launching Soon
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Homepage Comparison Link (hidden on dedicated Pricing page) */}
        {!showComparison && (
          <p className="mt-6 text-center text-xs sm:text-sm text-muted">
            {activePricing.currency} pricing via{" "}
            {activePricing.provider === "razorpay"
              ? "Razorpay"
              : "Dodo Payments"}
            .{" "}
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
                      className="py-4 pr-4 text-xs font-semibold uppercase tracking-[0.08em] text-muted"
                    >
                      Features
                    </th>
                    <th
                      scope="col"
                      className="w-36 px-4 py-4 text-center text-xs font-semibold uppercase tracking-[0.08em] text-white"
                    >
                      Free
                    </th>
                    <th
                      scope="col"
                      className="w-48 bg-lime/[0.04] px-4 py-4 text-center text-xs font-semibold uppercase tracking-[0.08em] text-lime"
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
