"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Clock, ExternalLink, Sparkles } from "lucide-react";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { Button } from "@/components/ui/button";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import { useAuth } from "@/components/auth/auth-provider";
import { createExtensionConnectCode, getApiBaseUrl, isApiConfigured } from "@/lib/api";
import { connectClipkiExtension, pingClipkiExtension } from "@/lib/extension-bridge";

export default function CheckoutSuccessPage() {
  const { user, entitlement, loading, entitlementLoading, refreshEntitlement } =
    useAuth();
  const [planParam] = React.useState<"monthly" | "yearly" | "lifetime">(() => {
    if (typeof window === "undefined") return "lifetime";
    const p = new URLSearchParams(window.location.search).get("plan");
    return p === "monthly" || p === "yearly" || p === "lifetime"
      ? p
      : "lifetime";
  });
  const [txRef] = React.useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("ref");
  });
  const [extInstalled, setExtInstalled] = React.useState<boolean | null>(null);
  const [extConnected, setExtConnected] = React.useState(false);
  const [extConnecting, setExtConnecting] = React.useState(false);
  const [fallbackCode, setFallbackCode] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [extNotice, setExtNotice] = React.useState<string | null>(null);
  const [openReminderVisible, setOpenReminderVisible] = React.useState(false);
  const autoConnectAttemptedRef = React.useRef(false);

  // Safely poll entitlement if backend verification is still pending
  React.useEffect(() => {
    if (!user || entitlement?.plan === "pro") return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (!cancelled) {
        void refreshEntitlement(false);
      }
    }, 3500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user, entitlement?.plan, refreshEntitlement]);

  const isVerifiedPro = entitlement?.plan === "pro";

  // Automatically detect extension and connect once Pro is verified
  React.useEffect(() => {
    if (!user || !isVerifiedPro || autoConnectAttemptedRef.current) return;
    autoConnectAttemptedRef.current = true;

    (async () => {
      setExtConnecting(true);
      try {
        const ping = await pingClipkiExtension();
        setExtInstalled(ping.installed);

        if (!ping.installed) {
          setExtNotice(
            "Clipki extension was not detected in this browser. Install Clipki from the Chrome Web Store, then connect your account."
          );
          return;
        }

        if (!isApiConfigured()) return;
        const token = await user.getIdToken();
        const { code } = await createExtensionConnectCode(token);
        const result = await connectClipkiExtension(code, getApiBaseUrl());

        if (result.delivered && result.ok) {
          setExtConnected(true);
          setFallbackCode(null);
          setExtNotice(
            "Your account is now connected to the Clipki extension. You're ready to start clipping."
          );
        } else {
          setFallbackCode(code);
          setExtNotice(
            result.error ||
              "Try connecting manually using the backup code below."
          );
        }
      } catch {
        setExtNotice(
          "You can connect your extension anytime from your Account page."
        );
      } finally {
        setExtConnecting(false);
      }
    })();
  }, [user, isVerifiedPro]);

  // 10-second reminder to open Clipki from the Chrome toolbar after activation
  React.useEffect(() => {
    if (!extConnected) return;
    const timer = window.setTimeout(() => {
      setOpenReminderVisible(true);
    }, 10_000);
    return () => window.clearTimeout(timer);
  }, [extConnected]);

  const resolvedLicence =
    entitlement?.licenceType === "monthly" ||
    entitlement?.licenceType === "yearly" ||
    entitlement?.licenceType === "lifetime"
      ? entitlement.licenceType
      : planParam;

  const verifiedPlanName =
    resolvedLicence === "monthly"
      ? "Clipki Pro Monthly ($8/mo)"
      : resolvedLicence === "yearly"
        ? "Clipki Pro Yearly ($49/yr)"
        : "Clipki Pro Lifetime (One-time)";

  return (
    <>
      <Navbar />
      <main
        id="main-content"
        className="flex flex-1 items-start justify-center px-4 pt-28 pb-20 sm:pt-36 sm:pb-24"
      >
        <div className="w-full max-w-2xl rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-8 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
          {loading ? (
            <p className="text-sm text-muted">Verifying account session...</p>
          ) : !user ? (
            <div className="space-y-4">
              <h1 className="font-[family-name:var(--font-display)] text-2xl font-bold text-white">
                Sign in to view payment confirmation
              </h1>
              <Button asChild size="md">
                <Link href="/login">Sign In</Link>
              </Button>
            </div>
          ) : !isVerifiedPro ? (
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1 font-mono text-xs text-amber-200">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Verifying Payment</span>
              </div>
              <h1 className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold text-white">
                Confirming your Pro activation...
              </h1>
              <p className="text-sm text-muted">
                Your payment is being confirmed with our backend. This page
                updates automatically as soon as payment confirmation completes.
              </p>
              {txRef && (
                <p className="font-mono text-xs text-muted">
                  Reference: {txRef}
                </p>
              )}
              <div className="flex flex-wrap gap-3 pt-2">
                <Button
                  type="button"
                  size="md"
                  disabled={entitlementLoading}
                  onClick={() => refreshEntitlement(true)}
                >
                  {entitlementLoading ? "Checking..." : "Check Verification Status"}
                </Button>
                <Button asChild variant="outline" size="md">
                  <Link href="/account">Go to Account</Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full bg-lime/15 px-3 py-1 font-mono text-xs uppercase tracking-[0.1em] text-lime">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Payment Verified</span>
                </div>
                <h1 className="mt-3 font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold text-white">
                  You&apos;re officially Pro!
                </h1>
                <p className="mt-2 text-sm text-muted">
                  Active plan:{" "}
                  <strong className="text-white">{verifiedPlanName}</strong>
                </p>
                {txRef && (
                  <p className="mt-1 font-mono text-xs text-muted">
                    Payment reference: {txRef}
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-line bg-ink/60 p-4">
                <p className="font-mono text-xs uppercase tracking-[0.1em] text-lime">
                  Unlocked Pro Benefits
                </p>
                <ul className="mt-2.5 space-y-1.5 text-sm text-white/90">
                  <li className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-lime" aria-hidden="true" />
                    <span>YouTube, Twitch &amp; Kick clipping + 50 saved clips</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-lime" aria-hidden="true" />
                    <span>Unlimited exports, 2K Enhanced Export &amp; Moment Finder</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-lime" aria-hidden="true" />
                    <span>AI Subtitles, clip trimming &amp; Batch ZIP export</span>
                  </li>
                </ul>
              </div>

              {/* Extension Activation Status */}
              <div className="rounded-lg border border-lime/30 bg-ink/60 p-4 space-y-3">
                <p className="font-mono text-xs uppercase tracking-[0.1em] text-muted">
                  {extConnected ? "Clipki Extension Connected" : "Extension Connection"}
                </p>
                <p className="text-sm text-white">
                  {extConnecting
                    ? "Connecting..."
                    : extNotice || "Ready to connect your extension."}
                </p>

                {fallbackCode && (
                  <div className="rounded-md border border-line bg-surface p-3.5 space-y-2.5">
                    <div>
                      <p className="text-xs font-semibold text-white">
                        Can&apos;t connect automatically?
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        Try connecting manually using the backup code below. Open
                        Clipki in Chrome → Settings → Account → Having trouble
                        connecting? → Enter connection code.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-ink/70 px-3 py-2">
                      <code className="break-all font-mono text-xs text-lime">
                        {fallbackCode}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          if (!navigator.clipboard) return;
                          await navigator.clipboard.writeText(fallbackCode).catch(() => {});
                          setCopiedCode(true);
                        }}
                      >
                        {copiedCode ? "Copied" : "Copy Code"}
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted">
                      This code expires after 5 minutes.
                    </p>
                  </div>
                )}

                {openReminderVisible && extConnected && (
                  <p className="text-xs text-lime">
                    Tip: Click the Clipki icon in your Chrome toolbar on any
                    YouTube, Twitch, or Kick tab to start clipping with Pro.
                  </p>
                )}

                <div className="flex flex-wrap gap-3 pt-1">
                  {extInstalled === false ? (
                    <InstallClipkiButton label="Add Clipki to Chrome" size="md" />
                  ) : (
                    <Button asChild size="md">
                      <a
                        href="https://www.youtube.com"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        <span>Open YouTube &amp; Launch Clipki</span>
                      </a>
                    </Button>
                  )}
                  <Button asChild variant="outline" size="md">
                    <Link href="/account">Manage Account</Link>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
