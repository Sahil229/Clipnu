"use client";

import * as React from "react";
import Link from "next/link";
import { sendEmailVerification } from "firebase/auth";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";
import { PlanCheckoutButton } from "@/components/checkout/plan-checkout-button";
import { InstallClipkiButton } from "@/components/install-clipki-button";
import {
  cancelMonthlySubscription,
  createExtensionConnectCode,
  getApiBaseUrl,
  isApiConfigured,
  revokeAllExtensionSessions,
} from "@/lib/api";
import {
  connectClipkiExtension,
  disconnectClipkiExtension,
  pingClipkiExtension,
} from "@/lib/extension-bridge";

export default function AccountPage() {
  const {
    user,
    entitlement,
    loading,
    entitlementLoading,
    error,
    refreshEntitlement,
    signOut,
  } = useAuth();
  const [verificationNotice, setVerificationNotice] = React.useState<
    string | null
  >(null);
  const [bridgeBusy, setBridgeBusy] = React.useState(false);
  const [bridgeCode, setBridgeCode] = React.useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = React.useState<string | null>(null);
  const [bridgeError, setBridgeError] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [extInstalled, setExtInstalled] = React.useState<boolean | null>(null);
  const [confirmCancelSub, setConfirmCancelSub] = React.useState(false);
  const [cancelBusy, setCancelBusy] = React.useState(false);
  const [cancelNotice, setCancelNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    pingClipkiExtension()
      .then((res) => setExtInstalled(res.installed))
      .catch(() => setExtInstalled(false));
  }, []);

  const handleCancelSubscription = async () => {
    if (!user) return;
    setCancelBusy(true);
    setCancelNotice(null);
    try {
      const token = await user.getIdToken();
      await cancelMonthlySubscription(token);
      await refreshEntitlement(true);
      setConfirmCancelSub(false);
      setCancelNotice(
        "Subscription cancelled. You will retain Pro access until the end of your current billing period."
      );
    } catch (err) {
      setCancelNotice(
        err instanceof Error
          ? err.message
          : "Could not cancel subscription right now."
      );
    } finally {
      setCancelBusy(false);
    }
  };

  const handleConnectExtension = async () => {
    if (!user) return;
    setBridgeBusy(true);
    setBridgeError(null);
    setBridgeStatus(null);
    setCopiedCode(false);
    try {
      const token = await user.getIdToken();
      const { code } = await createExtensionConnectCode(token);
      const bridgeResult = await connectClipkiExtension(code, getApiBaseUrl());

      if (bridgeResult.delivered && bridgeResult.ok) {
        setBridgeCode(null);
        setBridgeStatus(
          "Chrome extension connected to your Clipki account."
        );
      } else {
        setBridgeCode(code);
        setBridgeStatus(
          bridgeResult.error ||
            "One-time connection code generated (valid for 5 minutes). Paste it in the Clipki extension under Settings → Account."
        );
      }
    } catch (err) {
      setBridgeError(
        err instanceof Error
          ? err.message
          : "Could not start extension connection."
      );
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleDisconnectExtensions = async () => {
    if (!user) return;
    setBridgeBusy(true);
    setBridgeError(null);
    setBridgeStatus(null);
    setBridgeCode(null);
    try {
      const token = await user.getIdToken();
      await revokeAllExtensionSessions(token);
      await disconnectClipkiExtension();
      setBridgeStatus("All connected Chrome extension sessions have been disconnected.");
    } catch (err) {
      setBridgeError(
        err instanceof Error
          ? err.message
          : "Could not disconnect extension sessions."
      );
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleCopyBridgeCode = async () => {
    if (!bridgeCode || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(bridgeCode);
      setCopiedCode(true);
    } catch {
      setCopiedCode(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    try {
      await sendEmailVerification(user);
      setVerificationNotice("Verification email sent.");
    } catch (err) {
      setVerificationNotice(
        err instanceof Error ? err.message : "Could not send verification email."
      );
    }
  };

  return (
    <>
      <Navbar />
      <main
        id="main-content"
        className="flex flex-1 items-start justify-center px-4 pt-28 pb-20 sm:pt-36 sm:pb-24"
      >
        <div className="w-full max-w-2xl rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-8 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Account &amp; Plan
          </p>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Your Clipki Account
          </h1>

          {loading ? (
            <p className="mt-6 text-sm text-muted">Checking session...</p>
          ) : !user ? (
            <div className="mt-6 space-y-4">
              <p className="text-sm text-muted">
                You are not signed in. Sign in to view your synced Clipki
                account and plan status.
              </p>
              <Button asChild size="md">
                <Link href="/login">Sign In</Link>
              </Button>
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              <div className="rounded-lg border border-line bg-ink/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.1em] text-muted">
                      Signed in as
                    </p>
                    <p className="mt-1 text-base font-medium text-white">
                      {user.email || user.uid}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 font-mono text-xs ${
                      user.emailVerified
                        ? "bg-lime/15 text-lime"
                        : "bg-amber-500/15 text-amber-200"
                    }`}
                  >
                    {user.emailVerified ? "Email Verified" : "Unverified"}
                  </span>
                </div>

                {!user.emailVerified && (
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted">
                    <button
                      type="button"
                      className="underline hover:text-white"
                      onClick={handleResendVerification}
                    >
                      Resend verification email
                    </button>
                    {verificationNotice && <span>{verificationNotice}</span>}
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-line bg-ink/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.1em] text-muted">
                      Authoritative Plan
                    </p>
                    <p className="mt-1 text-lg font-semibold text-white">
                      {entitlementLoading
                        ? "Verifying..."
                        : entitlement
                          ? `${entitlement.plan.toUpperCase()} (${entitlement.status})`
                          : "Unavailable"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={entitlementLoading}
                    onClick={() => refreshEntitlement(true)}
                  >
                    Refresh
                  </Button>
                </div>

                {entitlement && (
                  <dl className="mt-4 grid grid-cols-1 gap-2 border-t border-line pt-3 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-muted">Licence Type</dt>
                      <dd className="font-mono text-white">
                        {entitlement.licenceType}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Library Limit</dt>
                      <dd className="font-mono text-white">
                        {entitlement.limits.savedClipsMax} clips
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Monthly Exports</dt>
                      <dd className="font-mono text-white">
                        {entitlement.limits.monthlyExportsMax === null
                          ? "Unlimited"
                          : `${entitlement.usage?.exportsUsed ?? 0} / ${entitlement.limits.monthlyExportsMax} used (${entitlement.usage?.periodKey ?? "UTC"})`}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">2K QHD &amp; Advanced De-Blur</dt>
                      <dd className="font-mono text-white">
                        {entitlement.features.remaster2k ? "Enabled" : "Free tier"}
                      </dd>
                    </div>
                    {entitlement.licenceType === "monthly" && entitlement.expiresAt && (
                      <div className="sm:col-span-2">
                        <dt className="text-muted">
                          {entitlement.cancelAtCycleEnd || entitlement.status === "cancelled"
                            ? "Pro Access Paid Through"
                            : "Next Billing / Renewal Date"}
                        </dt>
                        <dd className="font-mono text-white">
                          {new Date(entitlement.expiresAt).toLocaleDateString(undefined, {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          })}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}

                {entitlement?.plan === "pro" && entitlement.licenceType === "monthly" && (
                  <div className="mt-4 border-t border-line pt-3">
                    {entitlement.cancelAtCycleEnd || entitlement.status === "cancelled" ? (
                      <p className="text-xs text-amber-200">
                        Your monthly subscription is set to cancel at the end of the current cycle.
                      </p>
                    ) : confirmCancelSub ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted">
                          Cancel Pro Monthly at cycle end?
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          disabled={cancelBusy}
                          onClick={handleCancelSubscription}
                        >
                          {cancelBusy ? "Cancelling..." : "Confirm Cancel"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={cancelBusy}
                          onClick={() => setConfirmCancelSub(false)}
                        >
                          Keep Subscription
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmCancelSub(true)}
                      >
                        Cancel Monthly Subscription
                      </Button>
                    )}
                    {cancelNotice && (
                      <p className="mt-2 text-xs text-lime">{cancelNotice}</p>
                    )}
                  </div>
                )}

                {entitlement?.plan === "pro" && entitlement.licenceType === "lifetime" && (
                  <p className="mt-3 border-t border-line pt-3 text-xs text-lime">
                    Lifetime Pro active — one-time purchase, no recurring billing.
                  </p>
                )}

                {error && (
                  <p className="mt-3 text-xs text-red-300">
                    Entitlement sync error: {error}
                  </p>
                )}
              </div>

              <div className="rounded-lg border border-line bg-ink/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.1em] text-muted">
                      Chrome Extension
                    </p>
                    <p className="mt-1 text-sm text-muted">
                      {extInstalled === true
                        ? "Clipki extension detected in this browser."
                        : extInstalled === false
                          ? "Clipki extension not detected in this browser."
                          : "Checking extension availability..."}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  {extInstalled === false && (
                    <InstallClipkiButton label="Add Clipki to Chrome" size="sm" />
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={bridgeBusy || !isApiConfigured()}
                    onClick={handleConnectExtension}
                  >
                    {bridgeBusy ? "Connecting..." : "Connect Extension"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={bridgeBusy || !isApiConfigured()}
                    onClick={handleDisconnectExtensions}
                  >
                    Disconnect Extensions
                  </Button>
                </div>

                {bridgeStatus && (
                  <p className="mt-3 text-xs text-lime">{bridgeStatus}</p>
                )}

                {bridgeError && (
                  <p className="mt-3 text-xs text-red-300">{bridgeError}</p>
                )}

                {bridgeCode && (
                  <div className="mt-3 rounded-md border border-line bg-surface/80 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="break-all font-mono text-xs text-white">
                        {bridgeCode}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleCopyBridgeCode}
                      >
                        {copiedCode ? "Copied" : "Copy Code"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-4">
                {entitlement && entitlement.plan === "free" && (
                  <div className="rounded-lg border border-lime/40 bg-ink/60 p-4">
                    <p className="font-mono text-xs uppercase tracking-[0.1em] text-lime">
                      Upgrade to Clipki Pro
                    </p>
                    <p className="mt-1 text-sm text-muted">
                      Unlock unlimited exports, 50 saved clips, 2K QHD remaster,
                      and Maximum de-blur.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <PlanCheckoutButton planType="lifetime" />
                      <span className="text-xs text-muted">
                        Monthly &amp; Yearly subscriptions coming later.
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    onClick={() => signOut()}
                  >
                    Sign Out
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
