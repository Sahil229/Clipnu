"use client";

import * as React from "react";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { PricingSection } from "@/components/sections/pricing-section";
import { useAuth } from "@/components/auth/auth-provider";

export default function PricingPage() {
  const { user } = useAuth();
  const [selectedPlan] = React.useState<"monthly" | "yearly" | "lifetime" | null>(() => {
    if (typeof window === "undefined") return null;
    const plan = new URLSearchParams(window.location.search).get("plan");
    return plan === "monthly" || plan === "yearly" || plan === "lifetime"
      ? plan
      : null;
  });

  return (
    <>
      <Navbar />
      <main id="main-content" className="flex-1 pt-20 sm:pt-24">
        {user && selectedPlan && (
          <div className="mx-auto max-w-6xl px-4 pt-8 sm:px-6">
            <div className="rounded-lg border border-lime/40 bg-surface p-4 text-sm text-white">
              Signed in as <strong className="text-lime">{user.email}</strong>.
              Click the{" "}
              <strong>
                {selectedPlan === "monthly"
                  ? "Pro Monthly"
                  : selectedPlan === "yearly"
                    ? "Pro Yearly"
                    : "Pro Lifetime"}
              </strong>{" "}
              button below to complete your checkout.
            </div>
          </div>
        )}
        <PricingSection highlightedPlan={selectedPlan} showComparison />
      </main>
      <Footer />
    </>
  );
}
