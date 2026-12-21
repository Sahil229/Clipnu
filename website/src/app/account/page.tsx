"use client";

import * as React from "react";
import Link from "next/link";
import { sendEmailVerification } from "firebase/auth";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/auth-provider";
import { LifetimeCheckoutButton } from "@/components/checkout/lifetime-checkout-button";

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
                      <dt className="text-muted">Monthly Export Limit</dt>
                      <dd className="font-mono text-white">
                        {entitlement.limits.monthlyExportsMax ?? "Unlimited"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">2K QHD &amp; Advanced De-Blur</dt>
                      <dd className="font-mono text-white">
                        {entitlement.features.remaster2k ? "Enabled" : "Free tier"}
                      </dd>
                    </div>
                  </dl>
                )}

                {error && (
                  <p className="mt-3 text-xs text-red-300">
                    Entitlement sync error: {error}
                  </p>
                )}
              </div>

              <div className="space-y-4">
                {entitlement && entitlement.plan === "free" && (
                  <div className="rounded-lg border border-lime/40 bg-ink/60 p-4">
                    <p className="font-mono text-xs uppercase tracking-[0.1em] text-lime">
                      Upgrade to Pro Lifetime
                    </p>
                    <p className="mt-1 text-sm text-muted">
                      Unlock unlimited exports, 50 saved clips, 2K QHD remaster,
                      and Maximum de-blur with a one-time $49 USD payment.
                    </p>
                    <div className="mt-4">
                      <LifetimeCheckoutButton />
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
