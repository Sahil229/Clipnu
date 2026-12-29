"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowUpRight, X } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import {
  CHROME_WEB_STORE_URL,
  hasChromeWebStoreUrl,
} from "@/lib/site-config";

interface InstallClipkiButtonProps
  extends Omit<ButtonProps, "asChild" | "onClick"> {
  label?: string;
}

function ChromeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="4" />
      <line x1="21.17" y1="8" x2="12" y2="8" />
      <line x1="3.95" y1="6.06" x2="8.54" y2="14" />
      <line x1="10.88" y1="21.94" x2="15.46" y2="14" />
    </svg>
  );
}

/**
 * Primary Chrome Web Store installation CTA.
 * - Links directly to the Chrome Web Store listing when configured.
 * - Falls back to an accessible dialog if the URL is explicitly cleared.
 */
export function InstallClipkiButton({
  label = "Add to Chrome",
  ...buttonProps
}: InstallClipkiButtonProps) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  const storeAvailable = hasChromeWebStoreUrl();

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (storeAvailable) {
    return (
      <Button asChild {...buttonProps}>
        <a
          href={CHROME_WEB_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ChromeIcon className="h-4 w-4 shrink-0" />
          <span>{label}</span>
          <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
        </a>
      </Button>
    );
  }

  return (
    <>
      <Button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        {...buttonProps}
      >
        <ChromeIcon className="h-4 w-4 shrink-0" />
        <span>{label}</span>
      </Button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/80 p-4 backdrop-blur-sm"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setOpen(false);
                triggerRef.current?.focus();
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="install-dialog-title"
              aria-describedby="install-dialog-desc"
              className="ck-bezel relative w-full max-w-md rounded-[var(--ck-radius-lg)] border border-line bg-ink-deep p-6 sm:p-7 text-white shadow-2xl"
            >
              <button
                ref={closeButtonRef}
                type="button"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                aria-label="Close installation dialog"
                className="absolute top-4 right-4 inline-flex h-10 w-10 items-center justify-center rounded-[var(--ck-radius)] border border-line bg-surface text-muted transition-colors hover:border-lime/60 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>

              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-lime">
                Chrome Web Store
              </span>
              <h2
                id="install-dialog-title"
                className="mt-2 font-[family-name:var(--font-display)] text-2xl font-extrabold tracking-[-0.025em] text-white pr-8"
              >
                Listing link pending
              </h2>
              <p
                id="install-dialog-desc"
                className="mt-3 text-sm leading-relaxed text-muted"
              >
                Clipki is a Chrome extension for capturing moments in real time
                on YouTube, Twitch, and Kick and exporting short-form clips
                locally. The public Chrome Web Store listing URL is not
                connected yet—once published, this button will take you straight
                to the store page.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Button asChild size="sm" variant="primary">
                  <Link href="/how-it-works" onClick={() => setOpen(false)}>
                    See How It Works
                  </Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/contact" onClick={() => setOpen(false)}>
                    Send Feedback
                  </Link>
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
