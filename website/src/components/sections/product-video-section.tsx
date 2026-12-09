import { ProductVideo } from "@/components/product-video";
import { DEMO_YOUTUBE_ID } from "@/lib/site-config";

export function ProductVideoSection() {
  return (
    <section
      aria-label="Product demo"
      className="py-12 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <ProductVideo youtubeId={DEMO_YOUTUBE_ID} />
      </div>
    </section>
  );
}
