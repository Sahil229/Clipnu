"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { Button } from "@/components/ui/button";

export default function CheckoutFailurePage() {
  const [planParam] = React.useState<"monthly" | "yearly" | "lifetime">(() => {
    if (typeof window === "undefined") return "lifetime";
    const p = new URLSearchParams(window.location.search).get("plan");
    return p === "monthly" || p === "yearly" || p === "lifetime"
      ? p
      : "lifetime";
  });
  const [reason] = React.useState<string>(() => {
    if (typeof window === "undefined") {
      return "We could not complete your payment. No Pro charge was activated.";
    }
    const r = new URLSearchParams(window.location.search).get("reason");
    return r && r.trim().length > 0 && r.trim().length <= 240
      ? r.trim()
      : "We could not complete your payment. No Pro charge was activated.";
  });

  return (
    <>
      <Navbar />
      <main
        id="main-content"
        className="flex flex-1 items-start justify-center px-4 pt-28 pb-20 sm:pt-36 sm:pb-24"
      >
        <div className="w-full max-w-xl rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-8 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
          <div className="inline-flex items-center gap-2 rounded-full bg-red-500/15 px-3 py-1 font-mono text-xs uppercase tracking-[0.1em] text-red-200">
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Payment Incomplete</span>
          </div>

          <h1 className="mt-3 font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold text-white">
            Checkout was not completed
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">{reason}</p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild size="md">
              <Link href={`/pricing?plan=${planParam}`}>Retry Checkout</Link>
            </Button>
            <Button asChild variant="outline" size="md">
              <Link href="/pricing">Return to Pricing</Link>
            </Button>
            <Button asChild variant="outline" size="md">
              <Link href="/contact">Contact Support</Link>
            </Button>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
