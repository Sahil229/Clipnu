import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export const metadata: Metadata = {
  title: "Help & Support",
  description:
    "Plain-language answers and troubleshooting for Clipki: getting started, Free plan limits, Pro features, accounts, billing, and exporting.",
  alternates: {
    canonical: "/help",
  },
  openGraph: {
    title: "Help & Support · Clipki",
    description:
      "Answers and troubleshooting for Clipki: getting started, Free vs Pro, accounts, devices, and exporting.",
    url: "/help",
  },
  twitter: {
    card: "summary_large_image",
    title: "Help & Support · Clipki",
    description:
      "Answers and troubleshooting for Clipki: getting started, Free vs Pro, accounts, devices, and exporting.",
  },
};

const FAQ_SECTIONS = [
  {
    category: "Getting started",
    items: [
      {
        q: "What does Clipki do, and how do I install it?",
        a: "Clipki is a real-time clipping tool for Google Chrome. Instead of downloading long videos and searching through timelines afterwards, you capture moments while you watch. Click Add to Chrome on this site to install the extension, then pin Clipki to your Chrome toolbar for quick access.",
      },
      {
        q: "How do I capture and export my first clip?",
        a: "Open a supported video, click the Clipki icon in your Chrome toolbar, and draw one frame (or two frames to combine a speaker and main video). Click Start recording while the video plays, stop when the moment ends, preview your clip, and export it straight to your Downloads folder.",
      },
    ],
  },
  {
    category: "Free plan",
    items: [
      {
        q: "What is included in the Free plan?",
        a: "The Free plan works on YouTube with no sign-in required. It includes up to 6 exports per calendar month, up to 10 saved clips in your Library, 1080p resolution at 30 FPS, the Standard quality preset, 1080p Enhanced Export (Balanced Clarity), and vertical (9:16) clips with no Clipki watermark.",
      },
      {
        q: "What happens when I reach the 6-export monthly limit, and when does it reset?",
        a: "Once you reach 6 exports in a calendar month, new exports on the Free plan pause until your monthly quota resets on the 1st of the next month (UTC), or until you upgrade to Pro for unlimited exports.",
      },
    ],
  },
  {
    category: "Supported platforms",
    items: [
      {
        q: "Which browsers and websites does Clipki support?",
        a: "Clipki runs in Google Chrome. YouTube is supported on both Free and Pro. Twitch and Kick (including live streams, VODs, and clips) require a Pro plan. Other browsers and video sites are not officially supported.",
      },
    ],
  },
  {
    category: "Pro features",
    items: [
      {
        q: "What extra features do I get with Clipki Pro?",
        a: "Pro unlocks Twitch and Kick support, unlimited exports, up to 50 saved clips in your Library, up to 2K QHD resolution and 60 FPS, Standard, High, and Studio quality presets, 2K QHD Enhanced Export with Maximum Clarity deblur, and additional video shapes (9:16, 1:1, 4:5, and 16:9).",
      },
      {
        q: "How do Moment Finder, AI Subtitles, Trimming, and Batch ZIP Export work?",
        a: "Moment Finder scans a video locally when you click Find moments to surface candidate timestamps so you can jump straight to standout moments (it helps you discover highlights faster, without guaranteeing perfect detection). AI Subtitles transcribes your clip locally when you click Generate AI Subtitles and lets you apply caption styles. Pro also includes filmstrip trimming and Batch ZIP Export in Library to download multiple saved clips together.",
      },
    ],
  },
  {
    category: "Saving and exporting",
    items: [
      {
        q: "What is the difference between saved clips and exported clips?",
        a: "Saved clips stay inside your Clipki Library in your browser so you can preview, edit, or re-export them later (up to 10 on Free, or 50 on Pro). Exported clips are finished MP4 videos (or WebM if your browser requires it) saved directly to your computer's Downloads folder. Pro users can also select multiple saved clips and download them together as a ZIP file.",
      },
      {
        q: "What happens if my saved clip library is full?",
        a: "When you reach your library limit (10 on Free, 50 on Pro), saving new clips is paused until you delete an existing clip from your Library or upgrade to Pro. You can delete clips individually inside Clipki, or clear site data for YouTube, Twitch, or Kick in Chrome settings.",
      },
    ],
  },
  {
    category: "Accounts and devices",
    items: [
      {
        q: "Do I need an account to use Clipki?",
        a: "No account is needed to use Clipki on YouTube with the Free plan. You only need to sign in and connect your account if you purchase Clipki Pro or want to manage your plan.",
      },
      {
        q: "How do I connect my account, and how many devices can use Pro?",
        a: "Sign in on this website, open your Account page, and click Connect Extension—your browser connects automatically. If automatic connection cannot complete in your browser, a backup code appears; open Clipki → Settings → Account → Having trouble connecting? and enter the code. Each Pro account can be active on one Chrome installation at a time. To move Pro to another device, open your Account page, click Release / Transfer Device, and connect on the new device.",
      },
    ],
  },
  {
    category: "Billing and subscriptions",
    items: [
      {
        q: "Which Pro plans are currently available?",
        a: "Pro Lifetime (a one-time USD payment) is available now on the Pricing page. Pro Monthly and Pro Yearly subscriptions are currently marked Coming Soon and cannot be purchased yet. If your account already has an active Monthly or Yearly subscription, you can cancel it at the end of your current billing period from your Account page.",
      },
    ],
  },
  {
    category: "Troubleshooting",
    items: [
      {
        q: "Why doesn't Clipki open or detect the video?",
        a: "Make sure you are on a supported video, stream, or VOD page (YouTube on Free; YouTube, Twitch, or Kick on Pro) and that the video player has loaded. If the tab was already open before you installed or updated Clipki, refresh the page and click the Clipki toolbar icon again.",
      },
      {
        q: "What should I do if a recorded clip has no audio?",
        a: "Make sure the video player is unmuted and playing while you record, and check that the browser tab itself is not muted in Chrome. If audio is still missing, reload the tab and try recording again.",
      },
      {
        q: "What if recording or exporting feels slow or drops frames?",
        a: "Clipki processes your video directly on your device. Keeping clips concise, closing heavy background tabs, and switching the source video to a clear playback quality before recording can help keep exports smooth.",
      },
      {
        q: "How do I report a bug or suggest an improvement?",
        a: "Send a message on the Contact page (choose Bug Report) or email us directly. Including your Chrome version, operating system, and what happened right before the issue helps us fix it faster.",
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
              Plain-language answers to common questions about clipping, Free vs
              Pro, accounts, and troubleshooting.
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
