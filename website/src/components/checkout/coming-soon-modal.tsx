"use client";

import * as React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ComingSoonModal({
  open,
  planName,
  onClose,
}: {
  open: boolean;
  planName?: "Pro Monthly" | "Pro Yearly" | null;
  onClose: () => void;
}) {
  const closeBtnRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    closeBtnRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="coming-soon-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-md rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 rounded-md p-1.5 text-muted transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>

        {/* Payment / Billing Illustration */}
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-2xl border border-lime/25 bg-lime/10">
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className="h-12 w-12"
            aria-hidden="true"
          >
            <rect
              x="8"
              y="16"
              width="48"
              height="32"
              rx="6"
              stroke="#B6FF00"
              strokeWidth="2.5"
              fill="#0A0A0B"
            />
            <path d="M8 26H56" stroke="#B6FF00" strokeWidth="2.5" />
            <rect x="14" y="34" width="14" height="5" rx="2" fill="#B6FF00" fillOpacity="0.35" />
            <circle cx="48" cy="44" r="11" fill="#141416" stroke="#B6FF00" strokeWidth="2.5" />
            <path
              d="M48 38.5V49.5M45 41.5C45 40.3 46.3 39.5 48 39.5C49.7 39.5 51 40.3 51 41.5C51 42.7 49.7 43.3 48 43.8C46.3 44.3 45 44.9 45 46.2C45 47.4 46.3 48.2 48 48.2C49.7 48.2 51 47.4 51 46.2"
              stroke="#B6FF00"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <div className="mt-5 text-center">
          {planName && (
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-lime">
              {planName}
            </p>
          )}
          <h3
            id="coming-soon-modal-title"
            className="mt-1.5 font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-white"
          >
            Coming Soon
          </h3>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            We&apos;re working on bringing Clipki Pro subscriptions to you.
            Monthly and yearly plans will be available soon.
          </p>
        </div>

        <div className="mt-6 flex justify-center">
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={onClose}
            className="w-full sm:w-auto sm:min-w-[160px]"
          >
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
