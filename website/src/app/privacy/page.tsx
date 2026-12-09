import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Clipki handles browser permissions, local IndexedDB clip storage on youtube.com, website feedback submissions, and hosting.",
  alternates: {
    canonical: "/privacy",
  },
  openGraph: {
    title: "Privacy Policy · Clipki",
    description:
      "How Clipki handles browser permissions, local clip storage, and website feedback.",
    url: "/privacy",
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy Policy · Clipki",
    description:
      "How Clipki handles browser permissions, local clip storage, and website feedback.",
  },
};

const PERMISSIONS = [
  {
    name: "tabCapture",
    purpose:
      "Used as a fallback capture method to record audio and video from the active YouTube tab when direct video element capture is unavailable.",
  },
  {
    name: "offscreen",
    purpose:
      "Creates a temporary offscreen document solely to host the fallback tabCapture stream when needed.",
  },
  {
    name: "storage",
    purpose:
      "Persists local extension preferences (such as onboarding dismissal state and user settings) in chrome.storage.local.",
  },
  {
    name: "activeTab",
    purpose:
      "Allows Clipki to toggle the Studio sidebar on the currently active YouTube tab when you click the extension toolbar icon.",
  },
  {
    name: "downloads",
    purpose:
      "Used solely to save your locally recorded and composed vertical clip to your browser's default Downloads folder when you export/save. Clipki never downloads entire source videos.",
  },
  {
    name: "https://www.youtube.com/*",
    purpose:
      "Content script access to inject the Clipki Studio sidebar and crop-region overlay only on YouTube pages.",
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
              Legal &amp; Permissions
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
              Privacy Policy
            </h1>
            <p className="mt-3 font-mono text-xs text-muted">
              Last updated: December 9, 2026
            </p>
          </header>

          <div className="mt-10 space-y-10 text-[15px] sm:text-base leading-relaxed text-muted">
            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                1. Local-first extension processing
              </h2>
              <p>
                Clipki processes video recording, region cropping, vertical
                composition, captioning, and exporting locally inside your
                browser. The Chrome extension does not upload your video clips,
                audio, or YouTube browsing history to any external server, and
                does not include third-party analytics inside the extension.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                2. What is stored and where it lives
              </h2>
              <p>Clipki stores data locally in two places in your browser:</p>
              <ul className="list-disc space-y-2 pl-5">
                <li>
                  <strong className="text-white">Extension storage:</strong>{" "}
                  Onboarding state and extension settings (
                  <code className="font-mono text-sm text-white">
                    clipki_onboarded
                  </code>{" "}
                  and{" "}
                  <code className="font-mono text-sm text-white">
                    clipki_settings
                  </code>
                  ) are stored in{" "}
                  <code className="font-mono text-sm text-white">
                    chrome.storage.local
                  </code>
                  , and mirror preferences may be written to{" "}
                  <code className="font-mono text-sm text-white">
                    localStorage
                  </code>{" "}
                  on the{" "}
                  <code className="font-mono text-sm text-white">
                    youtube.com
                  </code>{" "}
                  origin.
                </li>
                <li>
                  <strong className="text-white">
                    Saved clips in IndexedDB (youtube.com origin):
                  </strong>{" "}
                  Clips saved to your Clipki Library—including recorded/composed
                  video blobs, preview blobs, thumbnails, and clip metadata—are
                  stored locally in your browser&apos;s{" "}
                  <code className="font-mono text-sm text-white">
                    IndexedDB (ClipkiDB)
                  </code>{" "}
                  under the{" "}
                  <code className="font-mono text-sm text-white">
                    https://www.youtube.com
                  </code>{" "}
                  site origin (up to 10 saved clips; older clips are pruned when
                  new clips exceed that limit).
                </li>
              </ul>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                3. Deleting stored clips &amp; site-data behavior
              </h2>
              <p>
                You can delete individual clips directly inside Clipki&apos;s
                Library view. You can also remove all saved clips by clearing
                browser site data and storage for{" "}
                <code className="font-mono text-sm text-white">
                  youtube.com
                </code>{" "}
                in Chrome&apos;s privacy settings.
              </p>
              <p>
                <strong className="text-white">Important:</strong> Because{" "}
                <code className="font-mono text-sm text-white">ClipkiDB</code>{" "}
                is associated with the{" "}
                <code className="font-mono text-sm text-white">
                  youtube.com
                </code>{" "}
                origin rather than extension-only storage, uninstalling the
                Clipki extension removes{" "}
                <code className="font-mono text-sm text-white">
                  chrome.storage.local
                </code>{" "}
                data but does not automatically delete clips already stored in{" "}
                <code className="font-mono text-sm text-white">
                  youtube.com
                </code>{" "}
                IndexedDB or{" "}
                <code className="font-mono text-sm text-white">
                  localStorage
                </code>
                . Clearing site data for{" "}
                <code className="font-mono text-sm text-white">
                  youtube.com
                </code>{" "}
                will permanently delete those locally saved clips.
              </p>
            </section>

            <section className="space-y-4">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                4. Chrome extension permissions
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
                5. Website feedback form &amp; third-party services
              </h2>
              <p>
                When you submit feedback on the Clipki website (on the homepage
                or the Contact page), the category, message, and any optional
                name or email address you choose to provide are sent to{" "}
                <strong className="text-white">Formspree</strong>, our
                third-party form delivery provider, so we can review your
                feedback and reply if you included contact details. Do not
                submit sensitive personal or confidential information in the
                feedback form.
              </p>
              <p>
                This website is hosted on{" "}
                <strong className="text-white">Vercel</strong>, which may
                process standard HTTP request metadata (such as IP address, user
                agent, and request timestamps) in operational server logs for
                reliability and security. Product demo videos embedded on the
                website are served via YouTube&apos;s privacy-enhanced mode (
                <code className="font-mono text-sm text-white">
                  youtube-nocookie.com
                </code>
                ).
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                6. Contact
              </h2>
              <p>
                For questions about this privacy policy or your data, contact{" "}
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
