import { Navbar } from "@/components/sections/navbar";
import { HeroSection } from "@/components/sections/hero";
import { ProductVideoSection } from "@/components/sections/product-video-section";
import { HowItWorksSection } from "@/components/sections/how-it-works";
import { WhyClipkiSection } from "@/components/sections/why-clipki";
import { EarlyAccessSection } from "@/components/sections/early-access";
import { Footer } from "@/components/sections/footer";

export default function HomePage() {
  return (
    <>
      <Navbar />
      <main className="flex-1">
        <HeroSection />
        <ProductVideoSection />
        <HowItWorksSection />
        <WhyClipkiSection />
        <EarlyAccessSection />
      </main>
      <Footer />
    </>
  );
}
