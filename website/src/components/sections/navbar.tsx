"use client";

import * as React from "react";
import Link from "next/link";
import { useReducedMotion } from "motion/react";
import { ClipkiWordmark } from "@/components/brand/clipki-logo";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { MagneticWrapper } from "@/components/motion/magnetic-button";
import { useAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils";

/**
 * Top navigation bar:
 * - Wordmark left, links (How It Works, Help), lime "Add to Chrome" CTA
 * - Becomes a compact blurred bar after scrolling
 * - Hides on scroll down, shows on scroll up
 */
export function Navbar() {
  const shouldReduceMotion = useReducedMotion();
  const { user } = useAuth();
  const [scrolled, setScrolled] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);
  const lastScrollY = React.useRef(0);

  React.useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 32);

      if (shouldReduceMotion || y < 80) {
        setHidden(false);
      } else if (y > lastScrollY.current + 8) {
        setHidden(true);
      } else if (y < lastScrollY.current - 8) {
        setHidden(false);
      }

      lastScrollY.current = y;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [shouldReduceMotion]);

  return (
    <header
      className={cn(
        "fixed left-0 right-0 z-50 transition-[top,transform] duration-300 ease-out",
        scrolled ? "top-0" : "top-10",
        hidden ? "-translate-y-full" : "translate-y-0"
      )}
    >
      <div
        className={cn(
          "mx-auto flex items-center justify-between gap-3 transition-[max-width,padding,background-color,border-color,margin,border-radius] duration-300",
          scrolled
            ? "mt-3 max-w-5xl rounded-[var(--ck-radius)] border border-line/80 bg-ink/85 px-4 py-2 backdrop-blur-md shadow-[0_12px_36px_rgba(0,0,0,0.45)] mx-3 sm:mx-auto"
            : "max-w-6xl px-4 sm:px-6 py-5 bg-transparent border-b border-transparent"
        )}
      >
        <Link
          href="/"
          aria-label="Clipki home"
          className="inline-flex items-center rounded-[var(--ck-radius)] focus-visible:outline-offset-4"
        >
          <ClipkiWordmark variant="white" height={32} />
        </Link>

        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-3 sm:gap-7"
        >
          <Link
            href="/how-it-works"
            className="inline-flex min-h-[44px] items-center text-xs sm:text-sm font-medium text-muted hover:text-white transition-colors ck-link-underline whitespace-nowrap"
          >
            How It Works
          </Link>
          <Link
            href="/pricing"
            className="inline-flex min-h-[44px] items-center text-xs sm:text-sm font-medium text-muted hover:text-white transition-colors ck-link-underline whitespace-nowrap"
          >
            Pricing
          </Link>
          <Link
            href="/help"
            className="inline-flex min-h-[44px] items-center text-xs sm:text-sm font-medium text-muted hover:text-white transition-colors ck-link-underline whitespace-nowrap"
          >
            Help
          </Link>
          <Link
            href={user ? "/account" : "/login"}
            className="inline-flex min-h-[44px] items-center text-xs sm:text-sm font-medium text-muted hover:text-white transition-colors ck-link-underline whitespace-nowrap"
          >
            {user ? "Account" : "Sign In"}
          </Link>

          <MagneticWrapper strength={0.18}>
            <InstallClipkiButton
              size="sm"
              className="h-9 sm:h-10 px-3 sm:px-4 text-xs sm:text-sm"
            />
          </MagneticWrapper>
        </nav>
      </div>
    </header>
  );
}
