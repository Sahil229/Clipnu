import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { ProductVideo } from "@/components/product-video";
import { Button } from "@/components/ui/button";
import {
  getSoftwareApplicationJsonLd,
  serializeJsonLd,
} from "@/lib/site-config";

export const metadata: Metadata = {
  title: "How It Works",
  description:
    "Learn how Clipki captures video moments in real time on YouTube, combines regions into a vertical composition, and exports clips locally in your browser.",
  alternates: {
    canonical: "/how-it-works",
  },
  openGraph: {
    title: "How It Works · Clipki",
    description:
      "Open a YouTube video, launch Clipki, select your regions, preview the vertical composition, and export locally.",
    url: "/how-it-works",
  },
  twitter: {
    card: "summary_large_image",
    title: "How It Works · Clipki",
    description:
      "Open a YouTube video, launch Clipki, select your regions, preview the vertical composition, and export locally.",
  },
};

const WORKFLOW_STEPS = [
  {
    number: "01",
    title: "Open a supported video",
    detail:
      "Navigate to a YouTube watch page in Google Chrome. Clipki activates only when you open it on a supported YouTube video tab.",
  },
  {
    number: "02",
    title: "Launch Clipki",
    detail:
      "Click the Clipki icon in your Chrome toolbar to open the Studio sidebar directly alongside the video player.",
  },
  {
    number: "03",
    title: "Select and capture video regions",
    detail:
      "Draw one or two crop frames directly over the video—for example, one on a streamer camera and one on gameplay, or a single vertical frame—and start recording while the video plays.",
  },
  {
    number: "04",
    title: "Preview the composition",
    detail:
      "Stop recording to inspect your vertical 9:16 composition, adjust framing or split layout, trim the start and end points, and add an optional caption bubble.",
  },
  {
    number: "05",
    title: "Export the clip locally",
    detail:
      "Save the finished clip directly to your device through your browser. Processing happens locally; output quality depends on the original video quality, playback conditions, device performance, and recording settings.",
  },
] as const;

export default function HowItWorksPage() {
  const softwareJsonLd = getSoftwareApplicationJsonLd();

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(softwareJsonLd) }}
      />
      <Navbar />
      <main id="main-content" className="flex-1 pt-28 pb-20 sm:pt-36 sm:pb-28">
        <div className="mx-auto max-w-5xl px-4 sm:px-6">
          <header className="max-w-3xl border-b border-line pb-10">
            <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
              Workflow
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-6xl font-extrabold leading-[0.98] tracking-[-0.035em] text-white">
              How Clipki works.
            </h1>
            <p className="mt-4 text-base sm:text-lg leading-relaxed text-muted">
              Clipki runs inside your Chrome browser to capture video moments in
              real time and compose vertical clips from the active YouTube watch
              page—without uploading footage to external servers.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3.5">
              <InstallClipkiButton size="md" />
              <Button asChild variant="outline" size="md">
                <Link href="/help">Read Help &amp; FAQ</Link>
              </Button>
            </div>
          </header>

          <section aria-label="Product demo video" className="py-12 border-b border-line">
            <ProductVideo
              src="/demo/clipki-promo.mp4"
              poster="/demo/clipki-promo-poster.webp"
            />
          </section>

          <section aria-label="Step-by-step workflow" className="py-12 sm:py-16">
            <h2 className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-extrabold tracking-[-0.025em] text-white">
              Five steps from watch page to vertical clip
            </h2>

            <ol className="mt-8 divide-y divide-line border-y border-line">
              {WORKFLOW_STEPS.map((step) => (
                <li
                  key={step.number}
                  className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-[96px_1fr] sm:items-start"
                >
                  <span className="font-mono text-sm font-semibold text-lime pt-1">
                    STEP {step.number}
                  </span>
                  <div>
                    <h3 className="text-xl font-bold tracking-[-0.015em] text-white">
                      {step.title}
                    </h3>
                    <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
                      {step.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section
            aria-label="Important notes on quality and usage"
            className="rounded-[var(--ck-radius-lg)] border border-line bg-surface/60 p-6 sm:p-8"
          >
            <h2 className="text-lg font-bold tracking-[-0.015em] text-white">
              Good to know
            </h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted list-disc pl-5">
              <li>
                Exported clip resolution, frame rate, and smoothness depend on
                the source video&apos;s playback quality, network buffering,
                device hardware performance, and your recording settings.
              </li>
              <li>
                Clipki does not download entire source videos or bypass platform
                restrictions; it captures only the moment you record in real
                time.
              </li>
              <li>
                Only record and export content that you own or have permission
                to use.
              </li>
            </ul>
          </section>
        </div>
      </main>
      <Footer />
    </>
  );
}
