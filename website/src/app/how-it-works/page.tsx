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
    "See how Clipki works in four stages—Capture, Discover, Create, and Export—turning live or recorded moments into shareable clips in Chrome.",
  alternates: {
    canonical: "/how-it-works",
  },
  openGraph: {
    title: "How It Works · Clipki",
    description:
      "Capture while you watch, discover standout moments with Moment Finder, customize with captions and trimming, and export locally.",
    url: "/how-it-works",
  },
  twitter: {
    card: "summary_large_image",
    title: "How It Works · Clipki",
    description:
      "Capture while you watch, discover standout moments with Moment Finder, customize with captions and trimming, and export locally.",
  },
};

const WORKFLOW_STAGES = [
  {
    number: "01",
    label: "CAPTURE",
    badge: "YouTube (Free) · Twitch & Kick (Pro)",
    title: "Capture moments in real time while you watch",
    detail:
      "Open a supported video, stream, or VOD in Google Chrome and launch Clipki from your toolbar. Draw one frame for a single shot—or two frames for a split-screen layout—and record the moment as it plays without downloading the entire video.",
    highlights: [
      "YouTube supported on Free and Pro",
      "Twitch and Kick live streams, VODs, and clips on Pro",
      "1-frame or 2-frame split-screen capture directly in Chrome",
    ],
  },
  {
    number: "02",
    label: "DISCOVER",
    badge: "Pro",
    title: "Find standout moments faster with Moment Finder",
    detail:
      "Instead of scrubbing through long timelines manually, click Find moments in Moment Finder to scan the video locally and surface potentially interesting timestamps. Jump straight to candidate moments and record only what matters.",
    highlights: [
      "Scans locally inside Chrome on your device",
      "Surfaces candidate timestamps so you can review and clip faster",
      "Available on Clipki Pro",
    ],
  },
  {
    number: "03",
    label: "CREATE",
    badge: "Title Banners (Free) · Editing & AI Subtitles (Pro)",
    title: "Shape, trim, and caption your clip",
    detail:
      "Preview your captured clip in split-screen or single-frame view and add a title banner (Free & Pro). With Pro, trim your start and end points on the timeline, switch between 9:16, 1:1, 4:5, and 16:9 video shapes, and click Generate AI Subtitles to add styled captions.",
    highlights: [
      "9:16 vertical video shape and title banners on Free",
      "9:16, 1:1, 4:5, and 16:9 video shapes on Pro",
      "Advanced trimming, local AI Subtitles, and caption styles on Pro",
    ],
  },
  {
    number: "04",
    label: "EXPORT",
    badge: "1080p Enhanced (Free) · 2K QHD & Batch ZIP (Pro)",
    title: "Preview, pick your quality, and download locally",
    detail:
      "Preview your finished clip and export directly to your Downloads folder with no Clipki watermark. Free includes 1080p at 30 FPS with Standard quality and 1080p Enhanced Export (Balanced Clarity). Pro unlocks High and Studio quality presets, 2K QHD Enhanced Export, Maximum Clarity, up to 60 FPS, and Batch ZIP Export.",
    highlights: [
      "Free: 6 exports/month, 10 saved clips, 1080p 30 FPS, Standard preset & 1080p Enhanced Export (Balanced Clarity)",
      "Pro: Unlimited exports, 50 saved clips, up to 2K QHD & 60 FPS, Standard/High/Studio presets, and Maximum Clarity",
      "Batch ZIP Export to download multiple saved clips together (Pro)",
    ],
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
              Capture → Create → Share
            </span>
            <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-6xl font-extrabold leading-[0.98] tracking-[-0.035em] text-white">
              How Clipki works.
            </h1>
            <p className="mt-4 text-base sm:text-lg leading-relaxed text-muted">
              Clipki is a real-time video clipping tool—not another heavy video
              editor. Capture moments while watching live or recorded content,
              shape them for short-form, and export ready-to-share clips locally
              from Chrome.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3.5">
              <InstallClipkiButton size="md" />
              <Button asChild variant="outline" size="md">
                <Link href="/pricing#comparison">Compare Free vs Pro</Link>
              </Button>
              <Button asChild variant="outline" size="md">
                <Link href="/help">Read Help &amp; FAQ</Link>
              </Button>
            </div>
          </header>

          <section
            aria-label="Product demo video"
            className="py-12 border-b border-line"
          >
            <ProductVideo
              src="/demo/clipki-promo.mp4"
              poster="/demo/clipki-promo-poster.webp"
            />
          </section>

          <section aria-label="Four-stage workflow" className="py-12 sm:py-16">
            <h2 className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-extrabold tracking-[-0.025em] text-white">
              Four stages from live moment to shareable clip
            </h2>

            <ol className="mt-8 divide-y divide-line border-y border-line">
              {WORKFLOW_STAGES.map((stage) => (
                <li
                  key={stage.number}
                  className="grid grid-cols-1 gap-4 py-8 sm:grid-cols-[140px_1fr] sm:items-start"
                >
                  <div className="pt-1">
                    <span className="font-mono text-sm font-semibold text-lime">
                      {stage.number} — {stage.label}
                    </span>
                  </div>
                  <div>
                    <span className="inline-block rounded-full border border-lime/30 bg-lime/10 px-2.5 py-0.5 font-mono text-[11px] text-lime">
                      {stage.badge}
                    </span>
                    <h3 className="mt-2.5 text-xl font-bold tracking-[-0.015em] text-white">
                      {stage.title}
                    </h3>
                    <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
                      {stage.detail}
                    </p>
                    <ul className="mt-3 space-y-1.5 text-sm text-white/85 list-disc pl-5">
                      {stage.highlights.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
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
                Clipki processes your video locally in Chrome; your video clips
                are not uploaded to Clipki servers.
              </li>
              <li>
                Clipki does not download entire source videos—it captures only
                the moment you record in real time.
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
