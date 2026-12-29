import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy",
  description:
    "Refund and subscription cancellation policy for Clipki Pro plans, including the 14-day refund window and Razorpay processing details.",
  alternates: {
    canonical: "/refund-policy",
  },
  openGraph: {
    title: "Refund & Cancellation Policy · Clipki",
    description:
      "Refund and subscription cancellation policy for Clipki Pro plans.",
    url: "/refund-policy",
  },
  twitter: {
    card: "summary_large_image",
    title: "Refund & Cancellation Policy · Clipki",
    description:
      "Refund and subscription cancellation policy for Clipki Pro plans.",
  },
};

export default function RefundPolicyPage() {
  return (
    <>
      <Navbar />
      <main id="main-content" className="flex-1 pt-28 pb-20 sm:pt-36 sm:pb-28">
        <article className="mx-auto max-w-[760px] px-4 sm:px-6">
          <header className="border-b border-line pb-8">
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
              Legal
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
              Refund &amp; Cancellation Policy
            </h1>
            <p className="mt-3 font-mono text-xs text-muted">
              Last updated: December 29, 2026
            </p>
          </header>

          <div className="mt-10 space-y-10 text-[15px] sm:text-base leading-relaxed text-muted">
            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                1. 14-day refund policy
              </h2>
              <p>
                You may request a refund within 14 days of your purchase date
                (for a one-time Pro Lifetime purchase or an initial/renewal
                subscription charge).
              </p>
              <p>
                To submit a refund request, email{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-sm text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>{" "}
                with your account email address and your Razorpay payment or
                order reference.
              </p>
              <p>
                Approved refunds are processed back to your original payment
                method through Razorpay; actual settlement timing depends on
                Razorpay and your card issuer or bank. Nothing in this policy
                limits any mandatory statutory consumer rights that apply in
                your jurisdiction.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                2. Subscription cancellation
              </h2>
              <p>
                Pro Monthly and Pro Yearly subscriptions automatically renew at
                the end of each billing cycle until cancelled. You may cancel
                your Pro Monthly or Pro Yearly subscription at any time from
                your{" "}
                <Link
                  href="/account"
                  className="text-lime underline underline-offset-4 hover:opacity-85"
                >
                  Clipki Account page
                </Link>
                .
              </p>
              <p>
                Cancellation takes effect at the end of your current paid
                billing cycle, and you retain Pro access through the end of that
                period.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                3. Related billing terms &amp; support
              </h2>
              <p>
                Full billing, device limit, and lifetime purchase terms are
                available in our{" "}
                <Link
                  href="/terms"
                  className="text-lime underline underline-offset-4 hover:opacity-85"
                >
                  Terms of Use
                </Link>
                . For billing questions or refund requests, email{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-sm text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>{" "}
                or reach out via the{" "}
                <Link
                  href="/contact"
                  className="text-lime underline underline-offset-4 hover:opacity-85"
                >
                  Contact page
                </Link>
                .
              </p>
            </section>
          </div>

          <div className="mt-12 border-t border-line pt-8">
            <Link
              href="/"
              className="font-mono text-xs uppercase tracking-[0.12em] text-lime ck-link-underline"
            >
              ← Back to Clipki
            </Link>
          </div>
        </article>
      </main>
      <Footer />
    </>
  );
}
