import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { FeedbackForm } from "@/components/feedback-form";
import { ContactPageContent } from "@/components/contact-page-client";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Contact & Feedback",
  description:
    "Send feedback, report a bug, request a feature, or contact the Clipki team.",
  alternates: {
    canonical: "/contact",
  },
  openGraph: {
    title: "Contact & Feedback · Clipki",
    description:
      "Have an idea, found a bug, or want to suggest an improvement for Clipki? Send us a message.",
    url: "/contact",
  },
  twitter: {
    card: "summary_large_image",
    title: "Contact & Feedback · Clipki",
    description:
      "Have an idea, found a bug, or want to suggest an improvement for Clipki? Send us a message.",
  },
};

export default function ContactPage() {
  return (
    <>
      <Navbar />
      <main id="main-content" className="flex-1 pt-28 pb-20 sm:pt-36 sm:pb-28">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <Suspense
            fallback={
              <>
                <header className="border-b border-line pb-8">
                  <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
                    Contact
                  </span>
                  <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
                    Help us make Clipki better.
                  </h1>
                  <p className="mt-3 text-base leading-relaxed text-muted">
                    Clipki is evolving. Have an idea, found a bug or want to
                    suggest an improvement? We&apos;d love to hear from you.
                  </p>
                </header>

                <div className="mt-10 rounded-[var(--ck-radius-lg)] border border-line bg-ink-deep p-6 sm:p-8">
                  <FeedbackForm tone="dark" idPrefix="contact-feedback" />
                </div>
              </>
            }
          >
            <ContactPageContent />
          </Suspense>

          <section
            aria-label="Direct contact"
            className="mt-8 space-y-4 border-t border-line pt-6 text-sm text-muted"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p>
                Prefer email? Reach us at{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>
              </p>
              <Link
                href="/help"
                className="font-mono text-xs uppercase tracking-[0.12em] text-lime ck-link-underline"
              >
                Visit Help &amp; FAQ →
              </Link>
            </div>
            <p className="text-xs leading-relaxed text-muted/90">
              Clipki is developed and operated by Layout Studio, an independent
              digital product studio building useful digital products.
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
