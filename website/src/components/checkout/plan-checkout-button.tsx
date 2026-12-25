"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";
import {
  createLifetimeOrder,
  verifyLifetimePayment,
} from "@/lib/api";

export type CheckoutPlanType = "monthly" | "lifetime";

type CheckoutStatus =
  | "idle"
  | "creating"
  | "checkout_open"
  | "verifying"
  | "cancelled"
  | "failed";

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (
    event: string,
    handler: (response: { error?: { description?: string } }) => void
  ) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

let razorpayScriptPromise: Promise<void> | null = null;

function loadRazorpayScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Browser environment required"));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        razorpayScriptPromise = null;
        reject(new Error("Failed to load Razorpay Checkout"));
      };
      document.body.appendChild(script);
    });
  }
  return razorpayScriptPromise;
}

export function PlanCheckoutButton({
  planType,
  className,
  label,
  variant = "primary",
}: {
  planType: CheckoutPlanType;
  className?: string;
  label?: string;
  variant?: "primary" | "outline";
}) {
  const router = useRouter();
  const { user, entitlement, loading, refreshEntitlement } = useAuth();
  const [status, setStatus] = React.useState<CheckoutStatus>("idle");
  const [message, setMessage] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const isAlreadyLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  const isBusy =
    status === "creating" ||
    status === "checkout_open" ||
    status === "verifying";

  const defaultLabel = "Get Pro Lifetime — $49";

  const handleCheckout = async () => {
    if (planType === "monthly") return;
    if (!user || inFlightRef.current || isBusy || isAlreadyLifetime) return;

    inFlightRef.current = true;
    setStatus("creating");
    setMessage(null);

    let completedInModal = false;

    try {
      await loadRazorpayScript();
      const idToken = await user.getIdToken();

      if (!window.Razorpay) {
        throw new Error("Razorpay Checkout failed to initialize");
      }

      const rzpOptions: Record<string, unknown> = {
        name: "Clipki",
        prefill: {
          email: user.email || undefined,
        },
        theme: {
          color: "#B6FF00",
        },
        modal: {
          ondismiss: () => {
            if (!completedInModal) {
              inFlightRef.current = false;
              setStatus("cancelled");
              setMessage(
                "Checkout was cancelled. No payment was completed and your plan was not changed."
              );
            }
          },
        },
        handler: async (response: RazorpaySuccessResponse) => {
          completedInModal = true;
          setStatus("verifying");
          setMessage("Verifying payment with Clipki server...");
          try {
            const freshToken = await user.getIdToken();
            const verifiedEntitlement = await verifyLifetimePayment(
              freshToken,
              {
                orderId: response.razorpay_order_id || "",
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              }
            );

            await refreshEntitlement(false);

            const verifyState =
              verifiedEntitlement.plan === "pro" ? "verified" : "pending";
            router.push(
              `/checkout/success?plan=${planType}&status=${verifyState}&ref=${encodeURIComponent(
                response.razorpay_payment_id
              )}`
            );
          } catch (err) {
            const reason =
              err instanceof Error
                ? err.message
                : "Payment verification failed";
            router.push(
              `/checkout/failure?plan=${planType}&reason=${encodeURIComponent(
                reason
              )}`
            );
          } finally {
            inFlightRef.current = false;
          }
        },
      };

      const order = await createLifetimeOrder(idToken);
      rzpOptions.key = order.keyId;
      rzpOptions.amount = order.amount;
      rzpOptions.currency = order.currency;
      rzpOptions.order_id = order.orderId;
      rzpOptions.description = "Clipki Pro Lifetime Licence ($49 USD one-time)";

      const rzp = new window.Razorpay(rzpOptions);
      rzp.on("payment.failed", (resp) => {
        completedInModal = true;
        inFlightRef.current = false;
        const reason =
          resp?.error?.description ||
          "Payment failed. Please try again or use a different method.";
        router.push(
          `/checkout/failure?plan=${planType}&reason=${encodeURIComponent(
            reason
          )}`
        );
      });

      setStatus("checkout_open");
      rzp.open();
    } catch (err) {
      inFlightRef.current = false;
      setStatus("failed");
      setMessage(
        err instanceof Error ? err.message : "Could not start checkout."
      );
    }
  };

  if (planType === "monthly") {
    return (
      <Button disabled size="md" variant="outline" className={className}>
        Pro Monthly — Coming Soon
      </Button>
    );
  }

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
        <Link href={`/login?plan=${planType}`}>{label || defaultLabel}</Link>
      </Button>
    );
  }

  if (isAlreadyLifetime) {
    return (
      <Button disabled size="md" variant="outline" className={className}>
        Pro Lifetime Active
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
        disabled={isBusy}
        onClick={handleCheckout}
      >
        {status === "creating"
          ? "Preparing checkout..."
          : status === "verifying"
            ? "Verifying payment..."
            : label || defaultLabel}
      </Button>
      {message && (
        <p
          role={status === "failed" ? "alert" : "status"}
          className={`text-xs ${
            status === "failed" ? "text-red-300" : "text-muted"
          }`}
        >
          {message}
        </p>
      )}
    </div>
  );
}
