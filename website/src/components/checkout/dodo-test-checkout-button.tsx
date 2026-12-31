"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";
import { createCheckoutSessionV2 } from "@/lib/api";

export function DodoTestCheckoutButton({
  planType,
  planName,
  declaredCountry,
  variant = "primary",
  className,
}: {
  planType: "monthly" | "yearly" | "lifetime";
  planName: string;
  declaredCountry: string;
  variant?: "primary" | "outline";
  className?: string;
}) {
  const { user, entitlement, loading } = useAuth();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const isAlreadyLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  const handleCheckout = async () => {
    if (!user || inFlightRef.current || busy || isAlreadyLifetime) return;
    inFlightRef.current = true;
    setBusy(true);
    setError(null);

    try {
      const idToken = await user.getIdToken();
      const country = declaredCountry.trim().toUpperCase() || "US";
      const idempotencyKey = `web_dodo_${planType}_${user.uid.slice(0, 8)}_${Date.now()}`;
      const session = await createCheckoutSessionV2(idToken, {
        planType,
        declaredCountry: country,
        idempotencyKey,
      });

      if (
        !session.checkoutEnabled ||
        session.provider !== "dodo" ||
        session.providerMode !== "test_mode" ||
        !session.checkoutUrl
      ) {
        setError(
          session.message || "Dodo test checkout is not enabled right now."
        );
        inFlightRef.current = false;
        setBusy(false);
        return;
      }

      // Redirect user to Dodo's official hosted test checkout page.
      // Entitlement is NEVER granted by redirect or URL params — only by verified webhook.
      window.location.href = session.checkoutUrl;
    } catch (err) {
      inFlightRef.current = false;
      setBusy(false);
      setError(
        err instanceof Error ? err.message : "Could not start Dodo checkout."
      );
    }
  };

  if (loading) {
    return (
      <Button disabled size="md" variant={variant} className={className}>
        Checking account...
      </Button>
    );
  }

  if (!user) {
    return (
      <Button asChild size="md" variant={variant} className={className}>
        <Link href={`/login?plan=${planType}`}>Sign in to test {planName}</Link>
      </Button>
    );
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="md"
        variant={variant}
        className={className}
        disabled={busy || isAlreadyLifetime}
        onClick={handleCheckout}
      >
        {busy ? "Redirecting to Dodo..." : `Test ${planName}`}
      </Button>
      {error && (
        <p role="alert" className="text-[11px] text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
