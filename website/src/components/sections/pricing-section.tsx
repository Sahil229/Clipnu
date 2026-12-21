import { Check } from "lucide-react";
import { LifetimeCheckoutButton } from "@/components/checkout/lifetime-checkout-button";

const FREE_FEATURES = [
  "YouTube real-time 9:16 clipping",
  "6 successful exports per month",
  "Up to 10 saved clips in local library",
  "Basic captions & 1080p Quick Download",
  "No watermark & no mandatory sign-in",
];

const LIFETIME_FEATURES = [
  "Unlimited exports (fair-use policy)",
  "Up to 50 saved clips in local library",
  "2K QHD (1440×2560) & Maximum de-blur remaster",
  "Batch export, ZIP downloads & Pro presets (upcoming)",
  "One-time payment — no recurring subscription",
];

export function PricingSection() {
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
            Start free. Upgrade once for Pro Lifetime.
          </h2>
          <p className="mt-3 text-base text-muted">
            Your clips always render and stay on your own device — zero cloud
            video uploads, zero watermarks.
          </p>
        </div>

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
                Everything you need to capture and export vertical YouTube clips.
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
            <p className="mt-8 font-mono text-xs text-muted">
              Included automatically when you install Clipki.
            </p>
          </div>

          {/* Pro Lifetime Tier */}
          <div className="flex flex-col justify-between rounded-[var(--ck-radius)] border border-lime/50 bg-surface p-6 sm:p-8 shadow-[0_20px_60px_rgba(182,255,0,0.06)]">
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
              <LifetimeCheckoutButton className="w-full" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
