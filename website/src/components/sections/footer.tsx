import Link from "next/link";
import { ClipkiWordmark } from "@/components/brand/clipki-logo";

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
              Clipki is not affiliated with YouTube, Twitch or Kick. Only record
              content you have the right to use.
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end text-sm text-muted">
            <div className="flex items-center gap-6">
              <Link
                href="/privacy"
                className="hover:text-white transition-colors ck-link-underline"
              >
                Privacy policy
              </Link>
              <a
                href="mailto:sahilbhatia2209@gmail.com"
                className="font-mono text-xs text-muted hover:text-white transition-colors ck-link-underline"
              >
                sahilbhatia2209@gmail.com
              </a>
            </div>
            <p className="font-mono text-xs text-muted">(c) 2026 Clipki</p>
          </div>
        </div>
      </div>
    </footer>
  );
}
