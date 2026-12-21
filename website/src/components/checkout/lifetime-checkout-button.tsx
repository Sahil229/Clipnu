"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";
import { createLifetimeOrder, verifyLifetimePayment } from "@/lib/api";

type CheckoutStatus =
  | "idle"
  | "creating_order"
  | "checkout_open"
  | "verifying"
  | "success"
  | "cancelled"
  | "failed";

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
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

export function LifetimeCheckoutButton({
  className,
  label = "Get Pro Lifetime — $49",
}: {
  className?: string;
  label?: string;
}) {
  const { user, entitlement, loading, refreshEntitlement } = useAuth();
  const [status, setStatus] = React.useState<CheckoutStatus>("idle");
  const [message, setMessage] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const isAlreadyLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";

  const isBusy =
    status === "creating_order" ||
    status === "checkout_open" ||
    status === "verifying";

  const handleCheckout = async () => {
    if (!user || inFlightRef.current || isBusy || isAlreadyLifetime) return;
    inFlightRef.current = true;
    setStatus("creating_order");
    setMessage(null);

    let completedInModal = false;

    try {
      await loadRazorpayScript();
      const idToken = await user.getIdToken();
      const order = await createLifetimeOrder(idToken);

      if (!window.Razorpay) {
        throw new Error("Razorpay Checkout failed to initialize");
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: "Clipki",
        description: "Clipki Pro Lifetime Licence ($49 USD one-time)",
        order_id: order.orderId,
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
                orderId: response.razorpay_order_id,
                paymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              }
            );
            await refreshEntitlement(false);
            if (
              verifiedEntitlement.plan === "pro" &&
              verifiedEntitlement.licenceType === "lifetime"
            ) {
              setStatus("success");
              setMessage(
                "Payment verified! Your account now has Clipki Pro Lifetime."
              );
            } else {
              setStatus("failed");
              setMessage(
                "Payment received, but Pro activation is still pending webhook confirmation. Please refresh shortly."
              );
            }
          } catch (err) {
            setStatus("failed");
            setMessage(
              err instanceof Error
                ? err.message
                : "Server payment verification failed. Please contact support if charged."
            );
          } finally {
            inFlightRef.current = false;
          }
        },
      });

      rzp.on("payment.failed", (resp) => {
        completedInModal = true;
        inFlightRef.current = false;
        setStatus("failed");
        setMessage(
          resp?.error?.description ||
            "Payment failed or was declined. Your plan remains unchanged."
        );
      });

      setStatus("checkout_open");
      rzp.open();
    } catch (err) {
      inFlightRef.current = false;
      setStatus("failed");
      setMessage(
        err instanceof Error ? err.message : "Unable to start checkout."
      );
    }
  };

  if (loading) {
    return (
      <Button type="button" size="md" className={className} disabled>
        Checking account...
      </Button>
    );
  }

  if (!user) {
    return (
      <div className="space-y-2">
        <Button asChild size="md" className={className}>
          <Link href="/login">Sign In to Get Pro Lifetime — $49</Link>
        </Button>
        <p className="text-xs text-muted">
          An account is required to attach your Lifetime licence.
        </p>
      </div>
    );
  }

  if (isAlreadyLifetime) {
    return (
      <div className="rounded-lg border border-lime/40 bg-lime/10 px-4 py-3 text-xs font-medium text-lime">
        Pro Lifetime Active on your account
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Button
        type="button"
        size="md"
        className={className}
        disabled={isBusy}
        onClick={handleCheckout}
      >
        {status === "creating_order"
          ? "Creating secure order..."
          : status === "checkout_open"
            ? "Complete payment in Razorpay..."
            : status === "verifying"
              ? "Verifying payment..."
              : label}
      </Button>

      {message && (
        <div
          role={status === "failed" ? "alert" : "status"}
          className={`rounded-lg border p-3 text-xs ${
            status === "success"
              ? "border-lime/40 bg-lime/10 text-lime"
              : status === "failed"
                ? "border-red-500/40 bg-red-500/10 text-red-200"
                : status === "verifying"
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : "border-line bg-ink/60 text-muted"
          }`}
        >
          {message}
        </div>
      )}
    </div>
  );
}
