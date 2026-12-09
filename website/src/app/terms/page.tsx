import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Terms of Use",
  description:
    "Draft Terms of Use for the Clipki website and Chrome extension, covering acceptable use, user responsibility, copyright, and disclaimers.",
  alternates: {
    canonical: "/terms",
  },
  openGraph: {
    title: "Terms of Use · Clipki",
    description:
      "Draft Terms of Use for the Clipki website and Chrome extension.",
    url: "/terms",
  },
  twitter: {
    card: "summary_large_image",
    title: "Terms of Use · Clipki",
    description:
      "Draft Terms of Use for the Clipki website and Chrome extension.",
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
              Legal Draft
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
              Terms of Use
            </h1>
            <p className="mt-3 font-mono text-xs text-muted">
              Draft · Last updated: December 9, 2026
            </p>
          </header>

          <div
            role="note"
            className="mt-8 rounded-[var(--ck-radius)] border border-warn/40 bg-warn/10 p-4 text-sm leading-relaxed text-warn"
          >
            <strong>Draft notice:</strong> This Terms of Use page is a plain-language
            draft prepared for initial product readiness and has not been
            reviewed by legal counsel. Governing law, dispute venue, and formal
            entity details should be finalized with legal review before
            commercial scale.
          </div>

          <div className="mt-10 space-y-10 text-[15px] sm:text-base leading-relaxed text-muted">
            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                1. Acceptance and scope
              </h2>
              <p>
                By accessing the Clipki website or using the Clipki Chrome
                extension, you agree to these Terms of Use. If you do not agree
                with these terms, do not use the website or extension.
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
                affiliated with, endorsed by, or sponsored by YouTube or Google.
                Changes to third-party websites or browser APIs may affect how
                Clipki works.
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
                7. Warranty disclaimer
              </h2>
              <p>
                To the extent permitted by applicable law, Clipki is provided
                &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; without
                warranties of any kind, whether express, implied, or statutory,
                including implied warranties of merchantability, fitness for a
                particular purpose, and non-infringement.{" "}
                <span className="font-mono text-xs text-warn">
                  [Legal review recommended]
                </span>
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                8. Limitation of liability
              </h2>
              <p>
                To the extent permitted by applicable law, the creator(s) of
                Clipki shall not be liable for any indirect, incidental,
                special, consequential, or punitive damages, or any loss of data,
                clips, or profits arising out of or related to your use of
                Clipki.{" "}
                <span className="font-mono text-xs text-warn">
                  [Legal review recommended for jurisdiction-specific caps and
                  governing law]
                </span>
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                9. Changes to these terms
              </h2>
              <p>
                We may update these Terms of Use from time to time. Updated
                terms will be posted on this page with a revised &ldquo;Last
                updated&rdquo; date.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                10. Contact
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
