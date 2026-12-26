"use client";

import { useSearchParams } from "next/navigation";
import { FeedbackForm } from "@/components/feedback-form";

export function ContactPageContent({
  forceDefault = false,
}: {
  forceDefault?: boolean;
}) {
  const searchParams = useSearchParams();
  const isUninstallFlow =
    !forceDefault && searchParams.get("source") === "extension-uninstall";

  return (
    <>
      <header className="border-b border-line pb-8">
        <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
          {isUninstallFlow ? "Uninstall Feedback" : "Contact"}
        </span>
        <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-5xl font-extrabold tracking-[-0.03em] text-white">
          {isUninstallFlow
            ? "Thanks for giving Clipki a try! ❤️"
            : "Help us make Clipki better."}
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted">
          {isUninstallFlow
            ? "We're sorry to see you go. We'd really appreciate knowing why you're leaving. Your feedback helps us make Clipki better."
            : "Clipki is evolving. Have an idea, found a bug or want to suggest an improvement? We'd love to hear from you."}
        </p>
      </header>

      <div className="mt-10 rounded-[var(--ck-radius-lg)] border border-line bg-ink-deep p-6 sm:p-8">
        <FeedbackForm
          tone="dark"
          idPrefix="contact-feedback"
          mode={isUninstallFlow ? "extension-uninstall" : "default"}
        />
      </div>
    </>
  );
}
