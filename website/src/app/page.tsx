import type { Metadata } from "next";
import { Navbar } from "@/components/sections/navbar";
import { HeroSection } from "@/components/sections/hero";
import { ProductVideoSection } from "@/components/sections/product-video-section";
import { HowItWorksSection } from "@/components/sections/how-it-works";
import { HeroCaptureAnimation } from "@/components/sections/hero-capture-animation";
import { WhyClipkiSection } from "@/components/sections/why-clipki";
import { FeedbackSection } from "@/components/sections/feedback-section";
import { Footer } from "@/components/sections/footer";

export const metadata: Metadata = {
  alternates: {
    canonical: "/",
  },
};

export default function HomePage() {
  return (
    <>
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
        <FeedbackSection />
      </main>
      <Footer />
    </>
  );
}
