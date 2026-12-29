import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Terms of Use",
  description:
    "Terms of Use for the Clipki website and Chrome extension, covering acceptable use, user responsibility, copyright, and disclaimers.",
  alternates: {
    canonical: "/terms",
  },
  openGraph: {
    title: "Terms of Use · Clipki",
    description:
      "Terms of Use for the Clipki website and Chrome extension.",
    url: "/terms",
  },
  twitter: {
    card: "summary_large_image",
    title: "Terms of Use · Clipki",
    description:
      "Terms of Use for the Clipki website and Chrome extension.",
  },
};

export default function TermsPage() {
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
              Terms of Use
            </h1>
            <p className="mt-3 font-mono text-xs text-muted">
              Last updated: December 29, 2026
            </p>
          </header>

          <div className="mt-10 space-y-10 text-[15px] sm:text-base leading-relaxed text-muted">
            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                1. Acceptance and scope
              </h2>
              <p>
                By accessing the Clipki website or using the Clipki Chrome
                extension, you agree to these Terms of Use. If you do not agree
                with these terms, do not use the website or extension. Clipki is
                developed and operated by Layout Studio, an independent digital
                product studio building useful digital products.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                2. Acceptable use
              </h2>
              <p>
                You agree to use Clipki only for lawful purposes and in
                accordance with applicable laws and the terms of any third-party
                platforms you visit. You must not use Clipki to infringe
                intellectual property rights, harass others, or distribute
                unlawful content.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                3. User responsibility for recorded and exported content
              </h2>
              <p>
                All recording, framing, editing, and exporting happens locally in
                your browser. You are solely responsible for the clips you
                create, save, and share, including ensuring you have the
                necessary rights, licenses, or permissions to record and
                republish any video, audio, or likeness.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                4. Copyright and third-party content
              </h2>
              <p>
                Clipki is a local browser tool and does not grant you any
                license or right to third-party copyrighted material. Respect
                creators&apos; rights, fair-use/fair-dealing boundaries in your
                jurisdiction, and platform content policies.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                5. Third-party platform independence
              </h2>
              <p>
                Clipki is an independent browser extension and is not
                affiliated with, endorsed by, or sponsored by YouTube, Twitch,
                Kick, or Google. Changes to third-party websites or browser APIs
                may affect how Clipki works.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                6. Product availability and limitations
              </h2>
              <p>
                Clipki is provided as-is and may be updated, modified, or
                discontinued at any time. Output quality, resolution, frame
                rate, and audio behavior depend on source video playback,
                browser capabilities, device performance, and recording settings.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                7. Billing, subscriptions, and payments
              </h2>
              <p>
                Clipki offers a Free tier and paid Clipki Pro plans (Pro
                Monthly, Pro Yearly, and Pro Lifetime) priced in USD. Payments
                are processed securely by Razorpay. By starting a paid checkout,
                you authorize Razorpay to charge your selected payment method for
                the applicable plan amount and any applicable taxes or currency
                conversion fees applied by your card issuer.
              </p>
              <p>
                <strong className="text-white">Automatic renewals:</strong> Pro
                Monthly and Pro Yearly subscriptions automatically renew at the
                end of each billing cycle until cancelled.
              </p>
              <p>
                <strong className="text-white">
                  Subscription cancellation:
                </strong>{" "}
                You may cancel your Pro Monthly or Pro Yearly subscription at
                any time from your Clipki Account page. Cancellation takes
                effect at the end of your current paid billing cycle, and you
                retain Pro access through the end of that period.
              </p>
              <p>
                <strong className="text-white">
                  Pro account &amp; device limits:
                </strong>{" "}
                All Clipki Pro plans (Monthly, Yearly, and Lifetime) are
                licensed for one active Chrome browser installation at a time.
                You can release and transfer your active Pro device at any time
                from your Clipki Account page.
              </p>
              <p>
                <strong className="text-white">
                  Lifetime purchase scope:
                </strong>{" "}
                A Pro Lifetime purchase is a one-time payment that grants
                ongoing access to Clipki Pro features—including future features
                added to Clipki Pro—for the lifetime of the Clipki Pro service,
                without recurring charges, subject to these Terms of Use and
                your account remaining in good standing.
              </p>
              <p>
                <strong className="text-white">Refund policy:</strong> You may
                request a refund within 14 days of your purchase date (for a
                one-time Pro Lifetime purchase or an initial/renewal
                subscription charge). To submit a refund request, email{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-sm text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>{" "}
                with your account email address and your Razorpay payment or
                order reference. Approved refunds are processed back to your
                original payment method through Razorpay; actual settlement
                timing depends on Razorpay and your card issuer or bank. Nothing
                in this policy limits any mandatory statutory consumer rights
                that apply in your jurisdiction.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                8. Warranty disclaimer
              </h2>
              <p>
                To the extent permitted by applicable law, Clipki is provided
                &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; without
                warranties of any kind, whether express, implied, or statutory,
                including implied warranties of merchantability, fitness for a
                particular purpose, and non-infringement.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                9. Limitation of liability
              </h2>
              <p>
                To the extent permitted by applicable law, the creator(s) of
                Clipki shall not be liable for any indirect, incidental,
                special, consequential, or punitive damages, or any loss of data,
                clips, or profits arising out of or related to your use of
                Clipki.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                10. Changes to these terms
              </h2>
              <p>
                We may update these Terms of Use from time to time. Updated
                terms will be posted on this page with a revised &ldquo;Last
                updated&rdquo; date.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                11. Contact
              </h2>
              <p>
                Questions about these terms can be sent to{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-sm text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>{" "}
                or via the{" "}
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
