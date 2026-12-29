import Link from "next/link";
import { ClipkiWordmark } from "@/components/brand/clipki-logo";
import { ProductHuntBadge } from "@/components/product-hunt-badge";
import { SUPPORT_EMAIL } from "@/lib/site-config";

export function Footer() {
  return (
    <footer className="mt-auto border-t border-line py-12 sm:py-14">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-4 max-w-md">
            <Link
              href="/"
              aria-label="Clipki home"
              className="inline-flex items-center rounded-[var(--ck-radius)]"
            >
              <ClipkiWordmark variant="white" height={32} />
            </Link>

            <p className="text-sm leading-relaxed text-muted">
              Clipki is an independent browser extension and is not affiliated
              with YouTube, Twitch, Kick, or Google. Only record and export
              content you have the right to use.
            </p>

            <ProductHuntBadge />
          </div>

          <div className="flex flex-col items-start gap-3 sm:items-end text-sm text-muted">
            <nav
              aria-label="Footer navigation"
              className="flex flex-wrap items-center gap-x-6 gap-y-2"
            >
              <Link
                href="/how-it-works"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                How It Works
              </Link>
              <Link
                href="/pricing"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                Pricing
              </Link>
              <Link
                href="/help"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                Help
              </Link>
              <Link
                href="/privacy"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                Privacy
              </Link>
              <Link
                href="/terms"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                Terms
              </Link>
              <Link
                href="/refund-policy"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                Refund Policy
              </Link>
              <Link
                href="/contact"
                className="inline-flex min-h-[44px] items-center hover:text-white transition-colors ck-link-underline"
              >
                Contact
              </Link>
            </nav>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-xs text-muted">
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="hover:text-white transition-colors ck-link-underline"
              >
                {SUPPORT_EMAIL}
              </a>
              <span>© 2026 Clipki</span>
              <span>A product by Layout Studio</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
