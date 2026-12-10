import { ProductVideo } from "@/components/product-video";

const PRODUCT_VIDEO_SRC: string | undefined = "/demo/clipki-promo.mp4";
const PRODUCT_VIDEO_POSTER: string | undefined = "/demo/clipki-promo-poster.webp";

export function ProductVideoSection() {
  return (
    <section
      aria-label="Product demo"
      className="py-12 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <ProductVideo
          src={PRODUCT_VIDEO_SRC}
          poster={PRODUCT_VIDEO_POSTER}
        />
      </div>
    </section>
  );
}
