import { ArrowUpRight } from "lucide-react";

export const PRODUCT_HUNT_URL =
  "https://www.producthunt.com/products/clipki?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-clipki";

const PRODUCT_HUNT_BADGE_SRC =
  "https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1365321&theme=light&t=1797501993648";

/**
 * Official Product Hunt Featured Badge (250x54).
 */
export function ProductHuntBadge({ className }: { className?: string }) {
  return (
    <a
      href={PRODUCT_HUNT_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={
        className ??
        "inline-block rounded-[var(--ck-radius)] transition-transform duration-200 hover:scale-[1.02] focus-visible:outline-offset-4"
      }
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={PRODUCT_HUNT_BADGE_SRC}
        alt="Clipki - Real-time video clipping for YouTube, Twitch, and Kick | Product Hunt"
        width={250}
        height={54}
        className="h-[48px] w-auto sm:h-[54px]"
      />
    </a>
  );
}

/**
 * Dedicated Product Hunt launch banner displayed at the top of every page.
 */
export function ProductHuntBanner() {
  return (
    <div
      role="region"
      aria-label="Product Hunt launch announcement"
      className="relative z-[60] h-10 w-full border-b border-white/15 bg-gradient-to-r from-[#CC3B24] via-[#E54E35] to-[#FF6154] text-white"
    >
      <a
        href={PRODUCT_HUNT_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mx-auto flex h-full max-w-6xl items-center justify-center gap-2.5 px-3 text-xs font-medium sm:gap-3 sm:px-6 sm:text-sm"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-extrabold text-[#DA552F]"
        >
          P
        </span>
        <span className="truncate font-semibold tracking-[-0.01em]">
          Clipki is live on Product Hunt today
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-2.5 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-ink-deep sm:px-3 sm:text-xs">
          <span>Check it out</span>
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
        </span>
      </a>
    </div>
  );
}
