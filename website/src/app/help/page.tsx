import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Help & Support",
  description:
    "Frequently asked questions and troubleshooting for Clipki: installation, supported browsers, video detection, audio, local storage, exporting, and bug reports.",
  alternates: {
    canonical: "/help",
  },
  openGraph: {
    title: "Help & Support · Clipki",
    description:
      "Answers and troubleshooting for Clipki installation, video capture, audio, local clip storage, and exporting.",
    url: "/help",
  },
  twitter: {
    card: "summary_large_image",
    title: "Help & Support · Clipki",
    description:
      "Answers and troubleshooting for Clipki installation, video capture, audio, local clip storage, and exporting.",
  },
};

const FAQ_SECTIONS = [
  {
    category: "Installation",
    items: [
      {
        q: "How do I install Clipki?",
        a: "Clipki is distributed as a Google Chrome extension. Once the Chrome Web Store listing is live, click Install Clipki on this site to open the listing and add it to Chrome. After installing, pin Clipki to your Chrome toolbar for quick access.",
      },
    ],
  },
  {
    category: "Supported browser and platforms",
    items: [
      {
        q: "Which browser and websites does Clipki support?",
        a: "Clipki is built as a Manifest V3 Chrome extension for Google Chrome and currently runs on YouTube watch pages (youtube.com). Other Chromium-based browsers or additional video platforms are not officially verified yet.",
      },
    ],
  },
  {
    category: "Video detection",
    items: [
      {
        q: "Why doesn't Clipki open or detect the video?",
        a: "Make sure you are on a YouTube watch page (youtube.com/watch...) and that the main video player has loaded. If you opened or updated the extension while the tab was already open, refresh the YouTube tab and click the Clipki toolbar icon again.",
      },
    ],
  },
  {
    category: "Recording and playback quality",
    items: [
      {
        q: "What determines the quality of my exported clip?",
        a: "Clipki captures the video as it plays in your browser. Exported quality depends on the original video's playback resolution, buffering/network stability, your device's CPU/GPU performance, and your recording settings. Switching the YouTube player to a higher quality before recording can improve source detail.",
      },
    ],
  },
  {
    category: "Audio issues",
    items: [
      {
        q: "What should I do if a recorded clip has no audio or audio cuts out?",
        a: "Ensure the YouTube video player is unmuted and playing during capture. Clipki attempts direct video element capture first and uses Chrome tab capture as a fallback when needed. If audio is missing, reload the YouTube tab, verify the tab itself is not muted in Chrome, and try recording again. (Exact audio behavior across all Chrome versions and stream types is still being verified across devices.)",
      },
    ],
  },
  {
    category: "Saved clips and storage",
    items: [
      {
        q: "Where are my saved clips stored, and how many can I keep?",
        a: "Saved clips in your Clipki Library are stored locally in your browser's IndexedDB (ClipkiDB) under the youtube.com site origin, up to a limit of 10 saved clips (older clips are pruned when new ones exceed the limit). Extension settings are stored in chrome.storage.local and YouTube page localStorage.",
      },
      {
        q: "How do I delete saved clips, and what happens if I uninstall Clipki?",
        a: "You can delete individual clips inside Clipki's Library, or remove all stored clips by clearing browser site data/storage for youtube.com in Chrome. Because clips live in IndexedDB under the youtube.com origin, uninstalling the Clipki extension alone may not delete clips already saved in youtube.com site storage.",
      },
    ],
  },
  {
    category: "Exporting clips",
    items: [
      {
        q: "What format does Clipki export, and where do files go?",
        a: "Clipki composes and encodes clips locally (targeting MP4 via WebCodecs when supported by your browser, with WebM fallback via MediaRecorder) and saves the exported file to your browser's default Downloads folder using Chrome's downloads API.",
      },
    ],
  },
  {
    category: "Device performance",
    items: [
      {
        q: "What if recording or exporting feels slow or drops frames?",
        a: "Real-time video capture and local encoding use CPU/GPU resources. Closing heavy background tabs, keeping recording durations concise, or avoiding multiple simultaneous video streams can help reduce frame drops on lower-powered devices.",
      },
    ],
  },
  {
    category: "Reporting bugs",
    items: [
      {
        q: "How do I report a bug or suggest an improvement?",
        a: "Use the feedback form on the Contact page (select Bug Report) or email us directly. Including your Chrome version, operating system, and what happened right before the issue helps us reproduce and fix it faster.",
      },
    ],
  },
] as const;

export default function HelpPage() {
  return (
    <>
      <Navbar />
      <main id="main-content" className="flex-1 pt-28 pb-20 sm:pt-36 sm:pb-28">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <header className="border-b border-line pb-8">
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
              Support
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
              Help &amp; Support
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted">
              Answers to common questions and troubleshooting steps for Clipki.
            </p>
          </header>

          <div className="mt-10 space-y-10">
            {FAQ_SECTIONS.map((section) => (
              <section
                key={section.category}
                aria-labelledby={`faq-${section.category
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, "-")}`}
                className="space-y-4"
              >
                <h2
                  id={`faq-${section.category
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, "-")}`}
                  className="font-mono text-xs uppercase tracking-[0.14em] text-lime"
                >
                  {section.category}
                </h2>
                <div className="space-y-4">
                  {section.items.map((item) => (
                    <div
                      key={item.q}
                      className="rounded-[var(--ck-radius)] border border-line bg-surface/70 p-5 sm:p-6"
                    >
                      <h3 className="text-base sm:text-lg font-bold tracking-[-0.015em] text-white">
                        {item.q}
                      </h3>
                      <p className="mt-2 text-sm sm:text-[15px] leading-relaxed text-muted">
                        {item.a}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>

          <section
            aria-label="Contact support"
            className="mt-14 rounded-[var(--ck-radius-lg)] border border-line bg-ink-deep p-6 sm:p-8"
          >
            <h2 className="text-xl font-bold tracking-[-0.015em] text-white">
              Still need help?
            </h2>
            <p className="mt-2 text-sm sm:text-base leading-relaxed text-muted">
              Send us a message through the{" "}
              <Link
                href="/contact"
                className="text-lime underline underline-offset-4 hover:opacity-85"
              >
                Contact &amp; Feedback page
              </Link>{" "}
              or email{" "}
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
      </main>
      <Footer />
    </>
  );
}
