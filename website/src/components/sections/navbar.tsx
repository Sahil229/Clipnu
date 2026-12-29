"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { ClipkiWordmark } from "@/components/brand/clipki-logo";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { MagneticWrapper } from "@/components/motion/magnetic-button";
import { useAuth } from "@/components/auth/auth-provider";
import { cn } from "@/lib/utils";

/**
 * Top navigation bar:
 * - Wordmark left, links (How It Works, Pricing, Help, Sign In/Account), lime "Add to Chrome" CTA
 * - Responsive mobile hamburger menu below md (768px)
 * - Becomes a compact blurred bar after scrolling
 * - Hides on scroll down, shows on scroll up (unless mobile menu is open)
 */
export function Navbar() {
  const shouldReduceMotion = useReducedMotion();
  const pathname = usePathname();
  const { user } = useAuth();
  const [scrolled, setScrolled] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);
  const [openForPathname, setOpenForPathname] = React.useState<string | null>(null);
  const mobileMenuOpen = openForPathname === pathname;
  const lastScrollY = React.useRef(0);
  const headerRef = React.useRef<HTMLElement>(null);
  const menuButtonRef = React.useRef<HTMLButtonElement>(null);

  const setMobileMenuOpen = React.useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setOpenForPathname((prev) => {
        const isOpen = prev === pathname;
        const resolved = typeof next === "function" ? next(isOpen) : next;
        return resolved ? pathname : null;
      });
    },
    [pathname]
  );

  React.useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 32);

      if (mobileMenuOpen || shouldReduceMotion || y < 80) {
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
  }, [shouldReduceMotion, mobileMenuOpen]);

  React.useEffect(() => {
    if (!mobileMenuOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (
        headerRef.current &&
        e.target instanceof Node &&
        !headerRef.current.contains(e.target)
      ) {
        setMobileMenuOpen(false);
      }
    };

    const onResize = () => {
      if (window.innerWidth >= 768) {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onResize);
    };
  }, [mobileMenuOpen, setMobileMenuOpen]);

  const navItems = [
    { href: "/how-it-works", label: "How It Works" },
    { href: "/pricing", label: "Pricing" },
    { href: "/help", label: "Help" },
    { href: user ? "/account" : "/login", label: user ? "Account" : "Sign In" },
  ];

  return (
    <header
      ref={headerRef}
      className={cn(
        "fixed left-0 right-0 z-50 transition-[top,transform] duration-300 ease-out",
        scrolled ? "top-0" : "top-10",
        hidden && !mobileMenuOpen ? "-translate-y-full" : "translate-y-0"
      )}
    >
      <div
        className={cn(
          "mx-auto flex items-center justify-between gap-3 transition-[max-width,padding,background-color,border-color,margin,border-radius] duration-300",
          scrolled
            ? "mt-3 max-w-5xl rounded-[var(--ck-radius)] border border-line/80 bg-ink/85 px-4 py-2 backdrop-blur-md shadow-[0_12px_36px_rgba(0,0,0,0.45)] mx-3 md:mx-auto"
            : "max-w-6xl px-4 sm:px-6 py-4 sm:py-5 bg-transparent border-b border-transparent"
        )}
      >
        <Link
          href="/"
          aria-label="Clipki home"
          className="inline-flex shrink-0 items-center rounded-[var(--ck-radius)] focus-visible:outline-offset-4"
        >
          <ClipkiWordmark variant="white" height={32} />
        </Link>

        {/* Desktop navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 lg:gap-7"
        >
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex min-h-[44px] items-center text-sm font-medium text-muted hover:text-white transition-colors ck-link-underline whitespace-nowrap"
            >
              {item.label}
            </Link>
          ))}

          <MagneticWrapper strength={0.18}>
            <InstallClipkiButton
              size="sm"
              className="h-10 px-4 text-sm"
            />
          </MagneticWrapper>
        </nav>

        {/* Mobile menu toggle */}
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-navigation-menu"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--ck-radius)] border border-line/80 bg-ink/85 text-white backdrop-blur-md transition-colors hover:border-lime/50 hover:text-lime md:hidden"
        >
          {mobileMenuOpen ? (
            <X className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Menu className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Mobile navigation drawer */}
      {mobileMenuOpen && (
        <div
          id="mobile-navigation-menu"
          className="mx-3 mt-2 rounded-[var(--ck-radius)] border border-line/90 bg-ink/95 p-4 backdrop-blur-md shadow-[0_18px_48px_rgba(0,0,0,0.65)] md:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {navItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex min-h-[44px] items-center rounded-[var(--ck-radius)] px-3 py-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-surface text-lime"
                      : "text-muted hover:bg-surface/70 hover:text-white"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}

            <div className="mt-3 border-t border-line pt-3">
              <InstallClipkiButton
                size="md"
                className="w-full justify-center"
              />
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
