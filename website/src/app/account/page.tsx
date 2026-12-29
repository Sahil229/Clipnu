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
  fetchProDeviceStatus,
  getApiBaseUrl,
  isApiConfigured,
  releaseProDevice,
  revokeAllExtensionSessions,
  type ProDeviceStatus,
} from "@/lib/api";
import {
  connectClipkiExtension,
  disconnectClipkiExtension,
  getClipkiExtensionStatus,
} from "@/lib/extension-bridge";

function formatPlanStatusLabel(entitlement: {
  plan: "free" | "pro";
  licenceType: "none" | "monthly" | "yearly" | "lifetime";
  status: "active" | "paused" | "past_due" | "cancelled" | "expired";
}): string {
  if (entitlement.plan === "free") {
    return "Free";
  }

  const planName =
    entitlement.licenceType === "lifetime"
      ? "Pro Lifetime"
      : entitlement.licenceType === "yearly"
        ? "Pro Yearly"
        : entitlement.licenceType === "monthly"
          ? "Pro Monthly"
          : "Pro";

  switch (entitlement.status) {
    case "active":
      return `${planName} — Active`;
    case "cancelled":
      return `${planName} — Active (Cancels at end of period)`;
    case "past_due":
      return `${planName} — Payment Past Due (Active through period)`;
    case "paused":
      return `${planName} — Paused (Active through period)`;
    case "expired":
      return `${planName} — Expired`;
    default:
      return planName;
  }
}

function formatBillingTypeLabel(
  licenceType: "none" | "monthly" | "yearly" | "lifetime"
): string {
  switch (licenceType) {
    case "monthly":
      return "Monthly";
    case "yearly":
      return "Yearly";
    case "lifetime":
      return "Lifetime (One-time payment)";
    case "none":
    default:
      return "Free";
  }
}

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
  const [bridgeConnectedSuccess, setBridgeConnectedSuccess] =
    React.useState(false);
  const [bridgeError, setBridgeError] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [extInstalled, setExtInstalled] = React.useState<boolean | null>(null);
  const [extConnectedEmail, setExtConnectedEmail] = React.useState<
    string | null
  >(null);
  const [extConnected, setExtConnected] = React.useState(false);
  const [confirmCancelSub, setConfirmCancelSub] = React.useState(false);
  const [cancelBusy, setCancelBusy] = React.useState(false);
  const [cancelNotice, setCancelNotice] = React.useState<string | null>(null);
  const [deviceStatus, setDeviceStatus] =
    React.useState<ProDeviceStatus | null>(null);
  const [confirmReleaseDevice, setConfirmReleaseDevice] = React.useState(false);
  const [releaseBusy, setReleaseBusy] = React.useState(false);

  const loadDeviceStatus = React.useCallback(async () => {
    if (!user || !isApiConfigured()) return;
    try {
      const token = await user.getIdToken();
      const status = await fetchProDeviceStatus(token);
      setDeviceStatus(status);
    } catch {
      // Non-fatal
    }
  }, [user]);

  React.useEffect(() => {
    if (!user || !isApiConfigured()) return;
    let active = true;
    user
      .getIdToken()
      .then((token) => fetchProDeviceStatus(token))
      .then((status) => {
        if (active) setDeviceStatus(status);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const handleReleaseDevice = async () => {
    if (!user) return;
    setReleaseBusy(true);
    setBridgeError(null);
    setBridgeConnectedSuccess(false);
    setBridgeCode(null);
    try {
      const token = await user.getIdToken(true);
      await releaseProDevice(token);
      await disconnectClipkiExtension();
      await refreshExtensionStatus();
      await loadDeviceStatus();
      setConfirmReleaseDevice(false);
      setBridgeError(null);
    } catch (err) {
      setBridgeError(
        err instanceof Error
          ? err.message
          : "Could not release registered device."
      );
    } finally {
      setReleaseBusy(false);
    }
  };

  const refreshExtensionStatus = React.useCallback(async () => {
    try {
      const status = await getClipkiExtensionStatus();
      setExtInstalled(status.installed);
      setExtConnected(status.connected);
      setExtConnectedEmail(status.email);
    } catch {
      setExtInstalled(false);
      setExtConnected(false);
      setExtConnectedEmail(null);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    getClipkiExtensionStatus()
      .then((status) => {
        if (!active) return;
        setExtInstalled(status.installed);
        setExtConnected(status.connected);
        setExtConnectedEmail(status.email);
      })
      .catch(() => {
        if (!active) return;
        setExtInstalled(false);
        setExtConnected(false);
        setExtConnectedEmail(null);
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (!user || typeof window === "undefined") return;
    let lastFocusRefresh = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefresh < 3000) return;
      lastFocusRefresh = now;
      void refreshExtensionStatus();
      void loadDeviceStatus();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [user, refreshExtensionStatus, loadDeviceStatus]);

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
    setBridgeConnectedSuccess(false);
    setBridgeCode(null);
    setCopiedCode(false);
    try {
      const token = await user.getIdToken();
      const { code } = await createExtensionConnectCode(token);
      const bridgeResult = await connectClipkiExtension(code, getApiBaseUrl());

      if (bridgeResult.delivered && bridgeResult.ok) {
        setBridgeCode(null);
        setBridgeConnectedSuccess(true);
        await refreshExtensionStatus();
        await loadDeviceStatus();
      } else {
        setBridgeConnectedSuccess(false);
        setBridgeCode(code);
        if (bridgeResult.error) {
          setBridgeError(bridgeResult.error);
        }
      }
    } catch (err) {
      setBridgeConnectedSuccess(false);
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
    setBridgeConnectedSuccess(false);
    setBridgeCode(null);
    try {
      const token = await user.getIdToken();
      await revokeAllExtensionSessions(token);
      await disconnectClipkiExtension();
      await refreshExtensionStatus();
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
                      Current Plan
                    </p>
                    <p className="mt-1 text-lg font-semibold text-white">
                      {entitlementLoading
                        ? "Verifying..."
                        : entitlement
                          ? formatPlanStatusLabel(entitlement)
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
                      <dt className="text-muted">Billing Type</dt>
                      <dd className="font-mono text-white">
                        {formatBillingTypeLabel(entitlement.licenceType)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Saved Clips</dt>
                      <dd className="font-mono text-white">
                        {entitlement.limits.savedClipsMax} clips
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">Monthly Exports</dt>
                      <dd className="font-mono text-white">
                        {entitlement.limits.monthlyExportsMax === null
                          ? "Unlimited exports"
                          : `${entitlement.usage?.exportsUsed ?? 0} of ${entitlement.limits.monthlyExportsMax} exports used this month${
                              typeof entitlement.usage?.exportsRemaining === "number"
                                ? ` (${entitlement.usage.exportsRemaining} remaining)`
                                : ""
                            }`}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">2K QHD &amp; Maximum Clarity</dt>
                      <dd className="font-mono text-white">
                        {entitlement.features.remaster2k ? "Included" : "Pro only"}
                      </dd>
                    </div>
                    {(entitlement.licenceType === "monthly" ||
                      entitlement.licenceType === "yearly") &&
                      entitlement.expiresAt && (
                        <div className="sm:col-span-2">
                          <dt className="text-muted">
                            {entitlement.cancelAtCycleEnd ||
                            entitlement.status === "cancelled"
                              ? "Pro Access Paid Through"
                              : "Next Billing / Renewal Date"}
                          </dt>
                          <dd className="font-mono text-white">
                            {new Date(entitlement.expiresAt).toLocaleDateString(
                              undefined,
                              {
                                year: "numeric",
                                month: "short",
                                day: "numeric",
                              }
                            )}
                          </dd>
                        </div>
                      )}
                  </dl>
                )}

                {entitlement?.plan === "pro" &&
                  (entitlement.licenceType === "monthly" ||
                    entitlement.licenceType === "yearly") && (
                    <div className="mt-4 border-t border-line pt-3">
                      {entitlement.cancelAtCycleEnd ||
                      entitlement.status === "cancelled" ? (
                        <p className="text-xs text-amber-200">
                          Your{" "}
                          {entitlement.licenceType === "yearly"
                            ? "yearly"
                            : "monthly"}{" "}
                          subscription is set to cancel at the end of the
                          current cycle.
                        </p>
                      ) : confirmCancelSub ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-muted">
                            Cancel Pro{" "}
                            {entitlement.licenceType === "yearly"
                              ? "Yearly"
                              : "Monthly"}{" "}
                            at cycle end?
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
                          Cancel{" "}
                          {entitlement.licenceType === "yearly"
                            ? "Yearly"
                            : "Monthly"}{" "}
                          Subscription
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
                        ? extConnected
                          ? `Connected as ${extConnectedEmail || user.email || "your Clipki account"}.`
                          : "Clipki extension detected in this browser (not connected yet)."
                        : extInstalled === false
                          ? "Clipki extension not detected in this browser."
                          : "Checking extension availability..."}
                    </p>
                  </div>
                  {extInstalled === true && (
                    <span
                      className={`rounded-full px-2.5 py-1 font-mono text-xs ${
                        extConnected
                          ? "bg-lime/15 text-lime"
                          : "bg-white/10 text-muted"
                      }`}
                    >
                      {extConnected ? "Connected" : "Not Connected"}
                    </span>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  {extInstalled === false && (
                    <InstallClipkiButton label="Add Clipki to Chrome" size="sm" />
                  )}
                  {!extConnected && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={bridgeBusy || !isApiConfigured()}
                      onClick={handleConnectExtension}
                    >
                      {bridgeBusy
                        ? "Connecting..."
                        : bridgeCode || bridgeError
                          ? "Try Again"
                          : "Connect Extension"}
                    </Button>
                  )}
                  {extConnected && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={bridgeBusy}
                      onClick={() => void refreshExtensionStatus()}
                    >
                      Refresh Status
                    </Button>
                  )}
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

                {(entitlement?.plan === "pro" || deviceStatus?.bound) && (
                  <div className="mt-4 border-t border-line pt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs uppercase tracking-[0.1em] text-muted">
                          Registered Pro Device (1 Active Device)
                        </p>
                        <p className="mt-1 text-xs text-muted">
                          Pro access can be active on one device at a time.
                          Release your current device before moving Pro to
                          another device.
                        </p>
                        <p className="mt-1.5 text-xs text-white">
                          {deviceStatus?.bound
                            ? `${deviceStatus.deviceLabel || "Chrome Extension"} • Last active ${
                                deviceStatus.lastActiveAt
                                  ? new Date(deviceStatus.lastActiveAt).toLocaleDateString(undefined, {
                                      year: "numeric",
                                      month: "short",
                                      day: "numeric",
                                    })
                                  : "recently"
                              }`
                            : "No active Pro device registered yet."}
                        </p>
                      </div>
                    </div>

                    {deviceStatus?.bound && (
                      confirmReleaseDevice ? (
                        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                          <p className="text-xs text-amber-100">
                            Releasing this device will immediately disconnect Pro on{" "}
                            <strong>{deviceStatus.deviceLabel || "the active Chrome installation"}</strong>{" "}
                            so you can activate Pro on a new or reinstalled Chrome. Continue?
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={releaseBusy}
                              onClick={handleReleaseDevice}
                            >
                              {releaseBusy ? "Releasing..." : "Confirm Release Device"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={releaseBusy}
                              onClick={() => setConfirmReleaseDevice(false)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={releaseBusy || !isApiConfigured()}
                          onClick={() => setConfirmReleaseDevice(true)}
                        >
                          Release / Transfer Device
                        </Button>
                      )
                    )}
                  </div>
                )}

                {bridgeConnectedSuccess && (
                  <div className="mt-3 rounded-md border border-lime/35 bg-lime/10 p-3">
                    <p className="text-xs font-semibold text-lime">
                      Clipki Extension Connected
                    </p>
                    <p className="mt-1 text-xs text-white/90">
                      Your account is now connected to the Clipki extension.
                      You&apos;re ready to start clipping.
                    </p>
                  </div>
                )}

                {bridgeError && (
                  <p className="mt-3 text-xs text-red-300">{bridgeError}</p>
                )}

                {bridgeCode && (
                  <div className="mt-3 rounded-md border border-line bg-surface/80 p-3.5 space-y-2.5">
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
                    <p className="text-[11px] text-muted">
                      This code expires after 5 minutes.
                    </p>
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
                      Unlock YouTube, Twitch &amp; Kick clipping, 50 saved
                      clips, unlimited exports, 2K QHD &amp; Maximum Clarity,
                      Moment Finder, AI Subtitles, trimming, and Batch ZIP
                      export.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <PlanCheckoutButton planType="lifetime" label="Get Lifetime" />
                      <Button asChild variant="outline" size="md">
                        <Link href="/pricing">Compare All Plans</Link>
                      </Button>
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
