"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";
import {
  createCheckoutSessionV2,
  verifyCheckoutPaymentV2,
} from "@/lib/api";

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

let razorpayV2ScriptPromise: Promise<void> | null = null;

function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Browser environment required"));
  }
  if (window.Razorpay) return Promise.resolve();
  if (!razorpayV2ScriptPromise) {
    razorpayV2ScriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        razorpayV2ScriptPromise = null;
        reject(new Error("Failed to load Razorpay Checkout"));
      };
      document.body.appendChild(script);
    });
  }
  return razorpayV2ScriptPromise;
}

export function IndiaRazorpayTestCheckoutButton({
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
  const router = useRouter();
  const { user, entitlement, loading, refreshEntitlement } = useAuth();
  const [status, setStatus] = React.useState<
    "idle" | "creating" | "open" | "verifying" | "cancelled" | "failed"
  >("idle");
  const [message, setMessage] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const isAlreadyLifetime =
    entitlement?.plan === "pro" && entitlement?.licenceType === "lifetime";
  const isBusy =
    status === "creating" || status === "open" || status === "verifying";

  const handleClick = async () => {
    if (!user || inFlightRef.current || isBusy || isAlreadyLifetime) return;
    inFlightRef.current = true;
    setStatus("creating");
    setMessage(null);
    let completedInModal = false;

    try {
      const idToken = await user.getIdToken();
      const idempotencyKey = `web_${planType}_${user.uid.slice(0, 8)}_${Date.now()}`;
      const session = await createCheckoutSessionV2(idToken, {
        planType,
        declaredCountry,
        idempotencyKey,
      });

      if (
        !session.checkoutEnabled ||
        session.provider !== "razorpay" ||
        session.providerMode !== "test_mode" ||
        !session.keyId
      ) {
        inFlightRef.current = false;
        setStatus("failed");
        setMessage(
          session.message || "Razorpay test checkout is not enabled for this request."
        );
        return;
      }

      await loadRazorpayCheckoutScript();
      if (!window.Razorpay) {
        throw new Error("Razorpay Checkout failed to initialize");
      }

      const options: Record<string, unknown> = {
        key: session.keyId,
        name: "Clipki (Test Mode)",
        description: `Clipki ${planName} — ${session.displayPrice} (${session.offerLabel})`,
        prefill: {
          email: user.email || undefined,
        },
        theme: { color: "#B6FF00" },
        modal: {
          ondismiss: () => {
            if (!completedInModal) {
              inFlightRef.current = false;
              setStatus("cancelled");
              setMessage("Checkout cancelled. No payment was completed.");
            }
          },
        },
        handler: async (resp: RazorpaySuccessResponse) => {
          completedInModal = true;
          setStatus("verifying");
          setMessage("Verifying payment with Clipki server...");
          try {
            const freshToken = await user.getIdToken();
            const verified = await verifyCheckoutPaymentV2(freshToken, {
              planType,
              paymentId: resp.razorpay_payment_id,
              orderId: resp.razorpay_order_id,
              subscriptionId: resp.razorpay_subscription_id,
              signature: resp.razorpay_signature,
            });
            await refreshEntitlement(false);
            const verifyState = verified.plan === "pro" ? "verified" : "pending";
            router.push(
              `/checkout/success?plan=${planType}&status=${verifyState}&ref=${encodeURIComponent(
                resp.razorpay_payment_id
              )}`
            );
          } catch (err) {
            const reason =
              err instanceof Error ? err.message : "Payment verification failed";
            router.push(
              `/checkout/failure?plan=${planType}&reason=${encodeURIComponent(reason)}`
            );
          } finally {
            inFlightRef.current = false;
          }
        },
      };

      if (planType === "lifetime") {
        options.order_id = session.orderId;
        options.amount = session.amountMinor;
        options.currency = session.currency;
      } else {
        options.subscription_id = session.subscriptionId;
      }

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (resp) => {
        completedInModal = true;
        inFlightRef.current = false;
        const reason =
          resp?.error?.description ||
          "Payment failed. Please try again with a test payment method.";
        router.push(
          `/checkout/failure?plan=${planType}&reason=${encodeURIComponent(reason)}`
        );
      });

      setStatus("open");
      rzp.open();
    } catch (err) {
      inFlightRef.current = false;
      setStatus("failed");
      setMessage(
        err instanceof Error ? err.message : "Could not start test checkout."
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
        disabled={isBusy || isAlreadyLifetime}
        onClick={handleClick}
      >
        {status === "creating"
          ? "Preparing test checkout..."
          : status === "verifying"
            ? "Verifying payment..."
            : `Test ${planName}`}
      </Button>
      {message && (
        <p
          role={status === "failed" ? "alert" : "status"}
          className={`text-[11px] ${
            status === "failed" ? "text-red-300" : "text-muted"
          }`}
        >
          {message}
        </p>
      )}
    </div>
  );
}
