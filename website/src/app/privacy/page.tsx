import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Clipki handles browser permissions, local clip storage, and early access emails.",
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
      "Creates a temporary offscreen document solely to host the fallback tabCapture MediaRecorder stream when needed.",
  },
  {
    name: "storage",
    purpose:
      "Persists local extension preferences (such as onboarding dismissal state) in chrome.storage.local.",
  },
  {
    name: "activeTab",
    purpose:
      "Allows Clipki to toggle the Studio sidebar on the currently active YouTube tab when you click the extension toolbar icon.",
  },
  {
    name: "downloads",
    purpose:
      "Saves your exported 1080×1920 vertical clip directly to your browser Downloads folder when you click Download.",
  },
  {
    name: "https://www.youtube.com/*",
    purpose:
      "Content script access to inject the Clipki Studio sidebar and crop-region overlay only on YouTube watch pages.",
  },
] as const;

export default function PrivacyPage() {
  return (
    <>
      <Navbar />
      <main className="flex-1 pt-28 pb-20 sm:pt-36 sm:pb-28">
        <article className="mx-auto max-w-[760px] px-4 sm:px-6">
          {/* CONFIRM BEFORE PUBLISHING note */}
          <div className="mb-8 rounded-[var(--ck-radius)] border border-warn/50 bg-surface px-4 py-3">
            <p className="font-mono text-xs font-semibold uppercase tracking-[0.1em] text-warn">
              CONFIRM BEFORE PUBLISHING
            </p>
            <p className="mt-1 text-sm text-muted">
              Review this policy and replace <code className="font-mono text-white">[DATE]</code> and{" "}
              <code className="font-mono text-white">[YOUR EMAIL]</code> before publishing to the Chrome Web Store.
            </p>
          </div>

          <header className="border-b border-line pb-8">
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
              Legal &amp; Permissions
            </span>
            <h1 className="mt-3 text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
              Privacy Policy
            </h1>
            <p className="mt-3 font-mono text-xs text-muted">
              Last updated: [DATE]
            </p>
          </header>

          <div className="mt-10 space-y-10 text-[15px] sm:text-base leading-relaxed text-muted">
            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                1. Local-first by design
              </h2>
              <p>
                Clipki processes video recording, cropping, captioning, and
                exporting 100% locally inside your browser. Clipki does not
                upload your video clips, browsing history, or personal data to
                any external server, and does not run third-party analytics inside
                the extension.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                2. Local storage on your device
              </h2>
              <p>
                Extension preferences are saved locally in{" "}
                <code className="font-mono text-sm text-white">
                  chrome.storage.local
                </code>
                . Clips saved to your Library are stored locally in your
                browser&apos;s{" "}
                <code className="font-mono text-sm text-white">
                  IndexedDB (ClipkiDB)
                </code>
                . You can remove them at any time by clearing extension storage
                or uninstalling Clipki.
              </p>
            </section>

            <section className="space-y-4">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                3. Chrome extension permissions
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
                4. Early access website form
              </h2>
              <p>
                If you submit your email on the Clipki website to join early
                access, your email address is used solely to send download and
                install instructions for Clipki.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
                5. Contact
              </h2>
              <p>
                For questions about this privacy policy or your data, contact{" "}
                <span className="font-mono text-sm text-white">
                  [YOUR EMAIL]
                </span>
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
