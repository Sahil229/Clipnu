"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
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

function formatPlanHeading(entitlement: {
  plan: "free" | "pro";
  licenceType: "none" | "monthly" | "yearly" | "lifetime";
}): string {
  if (entitlement.plan === "free") {
    return "Free";
  }
  switch (entitlement.licenceType) {
    case "lifetime":
      return "Pro Lifetime";
    case "yearly":
      return "Pro Yearly";
    case "monthly":
      return "Pro Monthly";
    default:
      return "Pro";
  }
}

function formatPlanStatusBadge(entitlement: {
  plan: "free" | "pro";
  status: "active" | "paused" | "past_due" | "cancelled" | "expired";
}): { label: string; tone: "lime" | "warn" | "muted" } {
  if (entitlement.plan === "free") {
    return { label: "Active", tone: "muted" };
  }
  switch (entitlement.status) {
    case "active":
      return { label: "Active", tone: "lime" };
    case "cancelled":
      return { label: "Cancels at end of period", tone: "warn" };
    case "past_due":
      return { label: "Payment past due", tone: "warn" };
    case "paused":
      return { label: "Paused", tone: "warn" };
    case "expired":
      return { label: "Expired", tone: "muted" };
    default:
      return { label: entitlement.status, tone: "muted" };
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
      return "Lifetime";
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
  const [deviceDetailsOpen, setDeviceDetailsOpen] = React.useState(false);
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

  const planBadge = entitlement ? formatPlanStatusBadge(entitlement) : null;

  return (
    <>
      <Navbar />
      <main
        id="main-content"
        className="flex flex-1 items-start justify-center px-4 pt-28 pb-20 sm:pt-36 sm:pb-24"
      >
        <div className="w-full max-w-2xl rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-10 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
          <header className="pb-6 border-b border-line">
            <p className="ck-eyebrow">Account</p>
            <h1 className="mt-2 ck-page-title text-2xl sm:text-4xl">
              Your Clipki Account
            </h1>

            {!loading && user && (
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <span className="text-sm sm:text-base font-medium text-white break-all">
                  {user.email || user.uid}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                    user.emailVerified
                      ? "bg-lime/15 text-lime"
                      : "bg-amber-500/15 text-amber-200"
                  }`}
                >
                  {user.emailVerified ? "Verified" : "Unverified"}
                </span>
                {!user.emailVerified && (
                  <button
                    type="button"
                    className="text-xs text-muted underline hover:text-white"
                    onClick={handleResendVerification}
                  >
                    Resend verification
                  </button>
                )}
                {verificationNotice && (
                  <span className="text-xs text-lime">{verificationNotice}</span>
                )}
              </div>
            )}
          </header>

          {loading ? (
            <p className="pt-6 text-sm text-muted">Checking session...</p>
          ) : !user ? (
            <div className="pt-6 space-y-4">
              <p className="ck-supporting">
                You are not signed in. Sign in to view your synced Clipki
                account and plan status.
              </p>
              <Button asChild size="md">
                <Link href="/login">Sign In</Link>
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-line">
              {/* 1. Current Plan (Primary Focus) */}
              <section aria-labelledby="account-plan-heading" className="py-7">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="ck-eyebrow text-muted">Current Plan</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
                      <h2
                        id="account-plan-heading"
                        className="font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-white"
                      >
                        {entitlementLoading
                          ? "Verifying..."
                          : entitlement
                            ? formatPlanHeading(entitlement)
                            : "Unavailable"}
                      </h2>
                      {planBadge && !entitlementLoading && (
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                            planBadge.tone === "lime"
                              ? "bg-lime/15 text-lime"
                              : planBadge.tone === "warn"
                                ? "bg-amber-500/15 text-amber-200"
                                : "bg-white/10 text-muted"
                          }`}
                        >
                          {planBadge.label}
                        </span>
                      )}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={entitlementLoading}
                    onClick={() => refreshEntitlement(true)}
                  >
                    Refresh
                  </Button>
                </div>

                {entitlement && (
                  <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted">Plan type</dt>
                      <dd className="mt-1 font-medium text-white">
                        {formatBillingTypeLabel(entitlement.licenceType)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Exports</dt>
                      <dd className="mt-1 font-medium text-white">
                        {entitlement.limits.monthlyExportsMax === null
                          ? "Unlimited"
                          : `${entitlement.usage?.exportsUsed ?? 0} of ${entitlement.limits.monthlyExportsMax} this month`}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Saved clips</dt>
                      <dd className="mt-1 font-medium text-white">
                        {entitlement.limits.savedClipsMax}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Pro features</dt>
                      <dd className="mt-1 font-medium text-white">
                        {entitlement.features.remaster2k ? "Included" : "Pro only"}
                      </dd>
                    </div>
                  </dl>
                )}

                {entitlement?.plan === "pro" &&
                  entitlement.licenceType === "lifetime" && (
                    <p className="mt-4 text-xs text-muted">
                      One-time purchase. No recurring billing.
                    </p>
                  )}

                {entitlement &&
                  (entitlement.licenceType === "monthly" ||
                    entitlement.licenceType === "yearly") &&
                  entitlement.expiresAt && (
                    <p className="mt-4 text-xs text-muted">
                      {entitlement.cancelAtCycleEnd ||
                      entitlement.status === "cancelled"
                        ? "Pro access paid through "
                        : "Next renewal date: "}
                      <span className="font-medium text-white">
                        {new Date(entitlement.expiresAt).toLocaleDateString(
                          undefined,
                          {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          }
                        )}
                      </span>
                    </p>
                  )}

                {entitlement?.plan === "pro" &&
                  (entitlement.licenceType === "monthly" ||
                    entitlement.licenceType === "yearly") && (
                    <div className="mt-4">
                      {entitlement.cancelAtCycleEnd ||
                      entitlement.status === "cancelled" ? (
                        <p className="text-xs text-amber-200">
                          Your{" "}
                          {entitlement.licenceType === "yearly"
                            ? "yearly"
                            : "monthly"}{" "}
                          subscription is set to cancel at the end of the
                          current billing period.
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

                {entitlement && entitlement.plan === "free" && (
                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <PlanCheckoutButton
                      planType="lifetime"
                      label="Get Lifetime"
                    />
                    <Button asChild variant="outline" size="md">
                      <Link href="/pricing#comparison">Compare Free vs Pro</Link>
                    </Button>
                  </div>
                )}

                {error && (
                  <p className="mt-3 text-xs text-red-300">
                    Account sync error: {error}
                  </p>
                )}
              </section>

              {/* 2. Chrome Extension Connection */}
              <section
                aria-labelledby="account-extension-heading"
                className="py-7"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2
                        id="account-extension-heading"
                        className="ck-card-heading"
                      >
                        Chrome Extension
                      </h2>
                      {extInstalled === true && (
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                            extConnected
                              ? "bg-lime/15 text-lime"
                              : "bg-white/10 text-muted"
                          }`}
                        >
                          {extConnected ? "Connected" : "Not Connected"}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-muted">
                      {extInstalled === true
                        ? extConnected
                          ? extConnectedEmail &&
                            extConnectedEmail !== user.email
                            ? `Connected as ${extConnectedEmail}`
                            : "Ready to use with your Clipki account."
                          : "Detected in this browser. Connect to sync your plan."
                        : extInstalled === false
                          ? "Clipki extension not detected in this browser."
                          : "Checking extension availability..."}
                    </p>
                  </div>

                  {extConnected && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={bridgeBusy}
                      onClick={() => void refreshExtensionStatus()}
                    >
                      Refresh Status
                    </Button>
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
                      disabled={bridgeBusy || !isApiConfigured()}
                      onClick={handleDisconnectExtensions}
                    >
                      Disconnect Extension
                    </Button>
                  )}
                </div>

                {bridgeConnectedSuccess && (
                  <div className="mt-4 rounded-[var(--ck-radius)] border border-lime/35 bg-lime/10 p-3.5">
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
                  <div className="mt-4 rounded-[var(--ck-radius)] border border-line bg-ink/50 p-4 space-y-2.5">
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
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-surface px-3 py-2">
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
              </section>

              {/* 3. Collapsible Pro Device Details */}
              {(entitlement?.plan === "pro" || deviceStatus?.bound) && (
                <section aria-label="Pro device details" className="py-5">
                  <button
                    type="button"
                    aria-expanded={deviceDetailsOpen}
                    aria-controls="pro-device-details"
                    onClick={() => setDeviceDetailsOpen((prev) => !prev)}
                    className="flex w-full items-center justify-between gap-3 py-1 text-left text-sm font-medium text-white hover:text-lime transition-colors"
                  >
                    <span>Device details</span>
                    <span className="inline-flex items-center gap-2 text-xs text-muted">
                      <span>
                        {deviceStatus?.bound ? "1 active" : "None active"}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 transition-transform duration-200 ${
                          deviceDetailsOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </span>
                  </button>

                  {deviceDetailsOpen && (
                    <div
                      id="pro-device-details"
                      className="mt-4 space-y-4 text-sm"
                    >
                      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <dt className="text-xs text-muted">Active devices</dt>
                          <dd className="mt-1 font-medium text-white">
                            {deviceStatus?.bound ? "1 of 1" : "0 of 1"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted">
                            Browser &amp; OS
                          </dt>
                          <dd className="mt-1 font-medium text-white">
                            {deviceStatus?.bound
                              ? deviceStatus.deviceLabel || "Chrome Extension"
                              : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted">Last active</dt>
                          <dd className="mt-1 font-medium text-white">
                            {deviceStatus?.bound && deviceStatus.lastActiveAt
                              ? new Date(
                                  deviceStatus.lastActiveAt
                                ).toLocaleDateString(undefined, {
                                  year: "numeric",
                                  month: "short",
                                  day: "numeric",
                                })
                              : "—"}
                          </dd>
                        </div>
                      </dl>

                      <p className="text-xs leading-relaxed text-muted">
                        Pro access can be active on one device at a time.
                        Release your current device before moving Pro to another
                        device.
                      </p>

                      {deviceStatus?.bound &&
                        (confirmReleaseDevice ? (
                          <div className="rounded-[var(--ck-radius)] border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5">
                            <p className="text-xs text-amber-100">
                              Releasing this device will immediately disconnect
                              Pro on{" "}
                              <strong>
                                {deviceStatus.deviceLabel ||
                                  "the active Chrome installation"}
                              </strong>{" "}
                              so you can activate Pro on a new or reinstalled
                              Chrome. Continue?
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                disabled={releaseBusy}
                                onClick={handleReleaseDevice}
                              >
                                {releaseBusy
                                  ? "Releasing..."
                                  : "Confirm Release Device"}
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
                        ))}
                    </div>
                  )}
                </section>
              )}

              {/* 4. Sign Out (Secondary Footer Action) */}
              <div className="pt-6 flex items-center justify-between gap-4">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => signOut()}
                  className="text-muted hover:text-white"
                >
                  Sign Out
                </Button>
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
