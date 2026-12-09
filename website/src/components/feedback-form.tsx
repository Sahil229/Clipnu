"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, AlertCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FORMSPREE_ENDPOINT, SUPPORT_EMAIL } from "@/lib/site-config";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  "Bug Report",
  "Feature Request",
  "General Feedback",
  "Other",
] as const;

type FeedbackCategory = (typeof CATEGORIES)[number];

interface FeedbackFormProps {
  tone?: "light" | "dark";
  idPrefix?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function FeedbackForm({
  tone = "light",
  idPrefix = "feedback",
}: FeedbackFormProps) {
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [category, setCategory] =
    React.useState<FeedbackCategory>("General Feedback");
  const [message, setMessage] = React.useState("");
  const [honeypot, setHoneypot] = React.useState("");

  const [status, setStatus] = React.useState<
    "idle" | "submitting" | "success" | "error"
  >("idle");
  const [statusMessage, setStatusMessage] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<{
    email?: string;
    message?: string;
  }>({});

  const isDev = process.env.NODE_ENV === "development";
  const endpointConfigured = Boolean(FORMSPREE_ENDPOINT);

  const labelClass =
    tone === "light"
      ? "block text-xs font-mono uppercase tracking-[0.1em] text-forest font-semibold mb-1.5"
      : "block text-xs font-mono uppercase tracking-[0.1em] text-muted font-semibold mb-1.5";

  const controlLightClass =
    "bg-ink text-white border border-ink/25 placeholder:text-muted focus-visible:outline-ink";
  const controlDarkClass =
    "bg-surface text-white border border-line placeholder:text-muted focus-visible:border-lime";

  const validate = (): boolean => {
    const errors: { email?: string; message?: string } = {};
    const trimmedEmail = email.trim();
    const trimmedMessage = message.trim();

    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      errors.email = "Please enter a valid email address or leave it blank.";
    }

    if (!trimmedMessage) {
      errors.message = "Please enter your feedback message.";
    } else if (trimmedMessage.length < 5) {
      errors.message = "Please write at least 5 characters.";
    } else if (trimmedMessage.length > 4000) {
      errors.message = "Message must be 4,000 characters or fewer.";
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setStatus("idle");
    setStatusMessage("");

    // Honeypot check: bots that fill the hidden field are rejected without calling Formspree.
    if (honeypot.trim().length > 0) {
      setStatus("error");
      setStatusMessage("Submission could not be verified. Please try again.");
      return;
    }

    if (!validate()) {
      return;
    }

    if (!endpointConfigured) {
      setStatus("error");
      setStatusMessage(
        isDev
          ? "Feedback endpoint is not configured. Set NEXT_PUBLIC_FORMSPREE_ENDPOINT in website/.env.local to test submissions."
          : `The feedback form is not connected yet. Please email ${SUPPORT_EMAIL} directly.`
      );
      return;
    }

    setStatus("submitting");

    try {
      const response = await fetch(FORMSPREE_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          name: name.trim() || undefined,
          email: email.trim() || undefined,
          category,
          message: message.trim(),
          _subject: `[Clipki Feedback] ${category}`,
          source: "clipki-website",
        }),
      });

      if (!response.ok) {
        let errorDetail =
          "Could not send your feedback right now. Please try again or email us directly.";
        try {
          const data = (await response.json()) as {
            errors?: Array<{ message?: string }>;
            error?: string;
          };
          if (data?.errors?.[0]?.message) {
            errorDetail = data.errors[0].message;
          } else if (data?.error) {
            errorDetail = data.error;
          }
        } catch {
          // Keep safe fallback message
        }
        setStatus("error");
        setStatusMessage(errorDetail);
        return;
      }

      setStatus("success");
      setStatusMessage(
        "Thanks for sharing your feedback. Your message has been sent."
      );
      setName("");
      setEmail("");
      setCategory("General Feedback");
      setMessage("");
      setFieldErrors({});
    } catch {
      setStatus("error");
      setStatusMessage(
        `Network error while sending feedback. Please try again or email ${SUPPORT_EMAIL}.`
      );
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {isDev && !endpointConfigured && (
        <div
          role="note"
          className={cn(
            "rounded-[var(--ck-radius)] border px-4 py-3 text-xs leading-relaxed",
            tone === "light"
              ? "border-ink/30 bg-ink/10 text-ink"
              : "border-warn/40 bg-warn/10 text-warn"
          )}
        >
          <strong>Development notice:</strong>{" "}
          <code className="font-mono">NEXT_PUBLIC_FORMSPREE_ENDPOINT</code> is
          not set. Add it to <code className="font-mono">website/.env.local</code>{" "}
          to enable live Formspree submissions.
        </div>
      )}

      {/* Honeypot field for spam protection */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor={`${idPrefix}-gotcha`}>Leave this field empty</label>
        <input
          id={`${idPrefix}-gotcha`}
          name="_gotcha"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-name`} className={labelClass}>
            Name <span className="opacity-70">(optional)</span>
          </label>
          <Input
            id={`${idPrefix}-name`}
            name="name"
            type="text"
            autoComplete="name"
            placeholder="Your name"
            tone={tone}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div>
          <label htmlFor={`${idPrefix}-email`} className={labelClass}>
            Email <span className="opacity-70">(optional)</span>
          </label>
          <Input
            id={`${idPrefix}-email`}
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            tone={tone}
            maxLength={200}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) {
                setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={
              fieldErrors.email ? `${idPrefix}-email-error` : undefined
            }
          />
          {fieldErrors.email && (
            <p
              id={`${idPrefix}-email-error`}
              role="alert"
              className={cn(
                "mt-1.5 text-xs font-medium",
                tone === "light" ? "text-[#7a0916]" : "text-record"
              )}
            >
              {fieldErrors.email}
            </p>
          )}
        </div>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-category`} className={labelClass}>
          Feedback category
        </label>
        <select
          id={`${idPrefix}-category`}
          name="category"
          value={category}
          onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
          className={cn(
            "flex h-12 w-full rounded-[var(--ck-radius)] px-4 text-[15px] font-medium transition-colors",
            tone === "light" ? controlLightClass : controlDarkClass
          )}
        >
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-message`} className={labelClass}>
          Message <span aria-hidden="true">*</span>
          <span className="sr-only">(required)</span>
        </label>
        <textarea
          id={`${idPrefix}-message`}
          name="message"
          rows={4}
          required
          maxLength={4000}
          placeholder="Tell us what happened, what you expected, or what would make Clipki better..."
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            if (fieldErrors.message) {
              setFieldErrors((prev) => ({ ...prev, message: undefined }));
            }
          }}
          aria-invalid={Boolean(fieldErrors.message)}
          aria-describedby={
            fieldErrors.message ? `${idPrefix}-message-error` : undefined
          }
          className={cn(
            "flex min-h-[120px] w-full rounded-[var(--ck-radius)] px-4 py-3 text-[15px] font-medium transition-colors resize-y",
            tone === "light" ? controlLightClass : controlDarkClass
          )}
        />
        {fieldErrors.message && (
          <p
            id={`${idPrefix}-message-error`}
            role="alert"
            className={cn(
              "mt-1.5 text-xs font-medium",
              tone === "light" ? "text-[#7a0916]" : "text-record"
            )}
          >
            {fieldErrors.message}
          </p>
        )}
      </div>

      <p
        className={cn(
          "text-xs leading-relaxed",
          tone === "light" ? "text-forest" : "text-muted"
        )}
      >
        Submitted feedback is sent to Formspree (our feedback delivery service)
        and may include any name or email address you choose to provide. See
        our{" "}
        <Link
          href="/privacy"
          className={cn(
            "underline underline-offset-2 font-medium",
            tone === "light"
              ? "text-ink hover:opacity-80"
              : "text-white hover:text-lime"
          )}
        >
          Privacy Policy
        </Link>
        .
      </p>

      <div className="flex flex-wrap items-center gap-4 pt-1">
        <Button
          type="submit"
          variant={tone === "light" ? "ink" : "primary"}
          size="md"
          disabled={status === "submitting"}
          className="w-full sm:w-auto"
        >
          {status === "submitting" ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Sending...</span>
            </>
          ) : (
            <span>Send feedback</span>
          )}
        </Button>
      </div>

      {status === "success" && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "flex items-start gap-2.5 rounded-[var(--ck-radius)] border px-4 py-3 text-sm font-medium",
            tone === "light"
              ? "border-ink/30 bg-ink text-lime"
              : "border-green/50 bg-green/10 text-green"
          )}
        >
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0"
            aria-hidden="true"
          />
          <span>{statusMessage}</span>
        </div>
      )}

      {status === "error" && (
        <div
          role="alert"
          aria-live="assertive"
          className={cn(
            "flex items-start gap-2.5 rounded-[var(--ck-radius)] border px-4 py-3 text-sm font-medium",
            tone === "light"
              ? "border-[#7a0916]/40 bg-ink text-white"
              : "border-record/50 bg-record/10 text-record"
          )}
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-record"
            aria-hidden="true"
          />
          <span>{statusMessage}</span>
        </div>
      )}
    </form>
  );
}
