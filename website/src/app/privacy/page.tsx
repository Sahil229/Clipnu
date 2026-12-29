import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Clipki handles local video processing, browser storage, installation identifiers, accounts, and payments.",
  alternates: {
    canonical: "/privacy",
  },
  openGraph: {
    title: "Privacy Policy · Clipki",
    description:
      "How Clipki handles local video processing, browser storage, accounts, and payments.",
    url: "/privacy",
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy Policy · Clipki",
    description:
      "How Clipki handles local video processing, browser storage, accounts, and payments.",
  },
};

const PERMISSIONS = [
  {
    name: "tabCapture",
    purpose:
      "Used as a fallback method to record audio and video from the active supported tab (YouTube, Twitch, or Kick) when direct video capture is unavailable.",
  },
  {
    name: "offscreen",
    purpose:
      "Creates a temporary background browser document to process fallback tab capture and local AI features such as subtitles.",
  },
  {
    name: "storage",
    purpose:
      "Saves your local extension preferences, installation identifier, and sign-in session inside your browser.",
  },
  {
    name: "activeTab",
    purpose:
      "Allows Clipki to open the Studio sidebar on the supported tab you are currently viewing when you click the extension icon.",
  },
  {
    name: "scripting",
    purpose:
      "Allows Clipki to open the Studio interface on a supported tab that was already open before you installed or updated the extension.",
  },
  {
    name: "downloads",
    purpose:
      "Saves your finished clip to your browser's Downloads folder when you export. Clipki never downloads entire source videos.",
  },
  {
    name: "youtube.com, twitch.tv, kick.com",
    purpose:
      "Allows Clipki to display the Studio sidebar and crop-region overlay on supported video pages.",
  },
] as const;

export default function PrivacyPage() {
  return (
    <>
      <Navbar />
      <main id="main-content" className="flex-1 pt-28 pb-20 sm:pt-36 sm:pb-28">
        <article className="mx-auto max-w-[760px] px-4 sm:px-6">
          <header className="border-b border-line pb-8">
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
              Legal &amp; Privacy
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
              Privacy Policy
            </h1>
            <p className="mt-3 font-mono text-xs text-muted">
              Last updated: December 29, 2026
            </p>
          </header>

          <div className="mt-10 space-y-10 text-[15px] sm:text-base leading-relaxed text-muted">
            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                1. Local video processing
              </h2>
              <p>
                Clipki records, crops, frames, captions, and exports your video
                clips locally inside your browser. Your video clips, audio, and
                video browsing history are not uploaded to Clipki servers, and
                the extension does not include third-party advertising or
                analytics trackers.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                2. What is stored in your browser
              </h2>
              <p>Clipki stores data locally in your browser in two ways:</p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  <strong className="text-white">
                    Extension preferences &amp; session data:
                  </strong>{" "}
                  Your onboarding status, settings, installation identifier, and
                  account session token are stored in Chrome&apos;s local
                  extension storage (
                  <code className="font-mono text-sm text-white">
                    chrome.storage.local
                  </code>
                  ).
                </li>
                <li>
                  <strong className="text-white">
                    Saved clips in your Library:
                  </strong>{" "}
                  Clips you save to your Library—including video files,
                  thumbnails, and clip titles—are stored locally in your
                  browser&apos;s site storage (
                  <code className="font-mono text-sm text-white">
                    IndexedDB (ClipkiDB)
                  </code>
                  ) under the supported website you clipped from (up to 10 saved
                  clips on Free, or 50 on Pro).
                </li>
              </ul>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                3. Installation identifier for Free export limits
              </h2>
              <p>
                Even if you use Clipki without creating an account, the
                extension generates a unique installation identifier (prefixed{" "}
                <code className="font-mono text-sm text-white">ckanon_</code>)
                and registers it with our backend service (hosted on Cloudflare
                Workers and D1). This identifier is used to count your monthly
                Free exports (up to 6 exports per UTC month) and prevent
                duplicate or automated quota bypasses.
              </p>
              <p>
                We store a hashed version of this token, the extension build ID,
                creation/last-seen timestamps, and your monthly export count. If
                you later sign in to a Clipki account, your account uses its own
                user and device session records; the backend does not merge your
                prior{" "}
                <code className="font-mono text-sm text-white">ckanon_</code>{" "}
                records into your user profile, though the local token remains
                in your browser&apos;s extension storage until extension data is
                cleared or uninstalled.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                4. Accounts, device binding, and payments
              </h2>
              <p>
                When you sign in, connect your extension, or purchase Clipki Pro,
                the following service providers process account and payment
                information:
              </p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  <strong className="text-white">
                    Firebase Authentication (Google):
                  </strong>{" "}
                  Handles sign-in (Google or email/password) and issues
                  authentication tokens containing your user ID and email
                  address.
                </li>
                <li>
                  <strong className="text-white">
                    Cloudflare Workers and D1:
                  </strong>{" "}
                  Runs Clipki&apos;s API and stores your user ID, email address,
                  plan status, monthly export counts, extension session tokens,
                  single-device Pro registration details (device ID and browser
                  platform label such as &ldquo;Chrome on Windows&rdquo;), and
                  payment/webhook reference records.
                </li>
                <li>
                  <strong className="text-white">Razorpay:</strong> Processes
                  Clipki Pro payments. Clipki does not receive or store your
                  full card number or CVV; Razorpay provides payment, order,
                  subscription, refund, and dispute identifiers so we can verify
                  and maintain your Pro status.
                </li>
              </ul>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                5. Deleting your clips, data retention, and privacy requests
              </h2>
              <p>
                <strong className="text-white">Local clips:</strong> You can
                delete individual clips inside Clipki&apos;s Library view, or
                remove all saved clips by clearing Chrome site data for{" "}
                <code className="font-mono text-sm text-white">
                  youtube.com
                </code>
                ,{" "}
                <code className="font-mono text-sm text-white">
                  twitch.tv
                </code>
                , or{" "}
                <code className="font-mono text-sm text-white">
                  kick.com
                </code>
                . Uninstalling the extension removes extension storage, but does
                not automatically clear clips stored under those website origins.
              </p>
              <p>
                <strong className="text-white">
                  Account &amp; backend records:
                </strong>{" "}
                Account, entitlement, usage, and payment reference records are
                kept in our database while your account or entitlement is active
                and as needed for security, fraud prevention, or legal and
                accounting obligations. Self-service account deletion is not yet
                automated in the dashboard; you can request access, correction,
                or deletion of your account data by emailing{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-sm text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>
                .
              </p>
            </section>

            <section className="space-y-4">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                6. Chrome extension permissions
              </h2>
              <p>
                Clipki requests only the permissions required to capture and
                export clips on the active tab:
              </p>
              <ul className="space-y-3">
                {PERMISSIONS.map((perm) => (
                  <li
                    key={perm.name}
                    className="rounded-[var(--ck-radius)] border border-line bg-surface/70 p-4"
                  >
                    <p className="font-mono text-xs font-semibold text-lime">
                      {perm.name}
                    </p>
                    <p className="mt-1.5 text-sm text-muted">{perm.purpose}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                7. Website feedback form &amp; hosting
              </h2>
              <p>
                When you submit feedback on the Clipki website (on the homepage
                or the Contact page), the category, message, and any optional
                name or email address you choose to provide are sent to{" "}
                <strong className="text-white">Formspree</strong> so we can
                review your feedback and reply if you included contact details.
                Do not submit sensitive personal or payment information in the
                feedback form.
              </p>
              <p>
                This website is hosted on{" "}
                <strong className="text-white">Cloudflare Pages / Vercel</strong>
                , which may process standard HTTP request metadata (such as IP
                address, user agent, and request timestamps) in operational
                server logs for reliability and security.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                8. Contact
              </h2>
              <p>
                Clipki is developed and operated by Layout Studio, an
                independent digital product studio building useful digital
                products. For questions about this privacy policy or your data,
                contact{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="font-mono text-sm text-white hover:text-lime transition-colors ck-link-underline"
                >
                  {SUPPORT_EMAIL}
                </a>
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
