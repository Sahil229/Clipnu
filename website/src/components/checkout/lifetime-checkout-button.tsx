"use client";

import { PlanCheckoutButton } from "@/components/checkout/plan-checkout-button";

export function LifetimeCheckoutButton({
  className,
  label = "Get Pro Lifetime",
}: {
  className?: string;
  label?: string;
}) {
  return (
    <PlanCheckoutButton
      planType="lifetime"
      className={className}
      label={label}
    />
  );
}
