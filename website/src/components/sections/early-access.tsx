"use client";

import * as React from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MagneticWrapper } from "@/components/motion/magnetic-button";

type FormStatus = "idle" | "loading" | "success" | "error";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Early Access Section:
 * Soft-gradient lime band (#ACFF73 -> #8CEB4C at 135deg) with Ink (#101310) text.
 */
export function EarlyAccessSection() {
  const [email, setEmail] = React.useState("");
  const [status, setStatus] = React.useState<FormStatus>("idle");
  const [message, setMessage] = React.useState("");

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const trimmed = email.trim();
    if (!EMAIL_RE.test(trimmed)) {
      setStatus("error");
      setMessage("Enter a valid email address.");
      return;
    }

    setStatus("loading");
    setMessage("");

    try {
      const res = await fetch("/api/early-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };

      if (!res.ok) {
        setStatus("error");
        setMessage(data.error || "Something went wrong. Please try again.");
        return;
      }

      setStatus("success");
      setMessage(
        data.message || "You are on the list. We will send install steps soon."
      );
      setEmail("");
    } catch {
      setStatus("error");
      setMessage("Network error. Please try again.");
    }
  };

  return (
    <section id="early-access" className="py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="bg-soft-gradient rounded-[var(--ck-radius-lg)] px-6 py-12 sm:px-12 sm:py-16 text-ink">
          <div className="max-w-2xl">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-forest">
              Early access
            </span>
            <h2 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-6xl font-extrabold leading-[0.98] tracking-[-0.035em] text-ink">
              Get early access
            </h2>
            <p className="mt-4 text-base sm:text-lg leading-relaxed text-forest">
              Clipki is in early access. Leave your email and we will send the
              download and install steps.
            </p>

            <form
              onSubmit={handleSubmit}
              noValidate
              className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center"
            >
              <label htmlFor="early-access-email" className="sr-only">
                Email address
              </label>
              <Input
                id="early-access-email"
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@channel.com"
                tone="light"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (status !== "idle") {
                    setStatus("idle");
                    setMessage("");
                  }
                }}
                disabled={status === "loading" || status === "success"}
                className="sm:max-w-sm"
                aria-invalid={status === "error"}
                aria-describedby={
                  message ? "early-access-feedback" : undefined
                }
              />

              <MagneticWrapper strength={0.18}>
                <Button
                  type="submit"
                  variant="ink"
                  size="md"
                  disabled={status === "loading" || status === "success"}
                  className="w-full sm:w-auto"
                >
                  {status === "loading" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Sending...</span>
                    </>
                  ) : status === "success" ? (
                    <>
                      <Check className="h-4 w-4 text-lime" />
                      <span>Joined</span>
                    </>
                  ) : (
                    <span>Notify me</span>
                  )}
                </Button>
              </MagneticWrapper>
            </form>

            {message && (
              <p
                id="early-access-feedback"
                role={status === "error" ? "alert" : "status"}
                className={
                  status === "error"
                    ? "mt-3 inline-block rounded-[10px] bg-ink px-3.5 py-2 font-mono text-xs text-record"
                    : "mt-3 inline-block rounded-[10px] bg-ink px-3.5 py-2 font-mono text-xs text-green"
                }
              >
                {message}
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
