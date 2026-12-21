import type { Metadata } from "next";
import { Navbar } from "@/components/sections/navbar";
import { HeroSection } from "@/components/sections/hero";
import { ProductVideoSection } from "@/components/sections/product-video-section";
import { HowItWorksSection } from "@/components/sections/how-it-works";
import { HeroCaptureAnimation } from "@/components/sections/hero-capture-animation";
import { WhyClipkiSection } from "@/components/sections/why-clipki";
import { PricingSection } from "@/components/sections/pricing-section";
import { FeedbackSection } from "@/components/sections/feedback-section";
import { Footer } from "@/components/sections/footer";
import {
  getSoftwareApplicationJsonLd,
  serializeJsonLd,
} from "@/lib/site-config";

export const metadata: Metadata = {
  title: {
    absolute: "Clipki – Real-Time Video Clipping Chrome Extension",
  },
  description:
    "Clipki is a real-time video clipping Chrome extension for YouTube. Capture moments while you watch, combine regions into 9:16 vertical clips, and export locally.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Clipki – Real-Time Video Clipping Chrome Extension",
    description:
      "Capture YouTube video moments in real time, combine regions into a vertical 9:16 composition, and export clips locally in your browser.",
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: "Clipki – Real-Time Video Clipping Chrome Extension",
    description:
      "Capture YouTube video moments in real time, combine regions into a vertical 9:16 composition, and export clips locally in your browser.",
  },
};

export default function HomePage() {
  const softwareJsonLd = getSoftwareApplicationJsonLd();

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(softwareJsonLd) }}
      />
      <Navbar />
      <main id="main-content" className="flex-1">
        <HeroSection />
        <ProductVideoSection />
        <HowItWorksSection />

        {/* Interactive Studio Stage placed after How It Works */}
        <section
          aria-label="Interactive capture preview"
          className="py-16 sm:py-24 border-t border-line/60"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <HeroCaptureAnimation />
          </div>
        </section>

        <WhyClipkiSection />
        <PricingSection />
        <FeedbackSection />
      </main>
      <Footer />
    </>
  );
}
