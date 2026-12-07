import { ProductVideo } from "@/components/product-video";

/**
 * Product Video Section:
 * Drop your MP4 path into `PRODUCT_VIDEO_SRC` (or pass it to <ProductVideo />)
 * when the demo recording is ready.
 */
const PRODUCT_VIDEO_SRC: string | undefined = "/demo/clipki-demo.mp4";
const PRODUCT_VIDEO_POSTER: string | undefined = undefined;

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
