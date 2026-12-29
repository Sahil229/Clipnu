"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
} from "firebase/auth";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/components/auth/auth-provider";
import { createGoogleProvider, getFirebaseAuth } from "@/lib/firebase";

type AuthMode = "signin" | "signup" | "reset";

function mapFirebaseError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: string }).code)
      : "";

  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password.";
    case "auth/email-already-in-use":
      return "An account with this email already exists.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/popup-closed-by-user":
      return "Google sign-in popup was closed before completion.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    default:
      return err instanceof Error ? err.message : "Authentication failed.";
  }
}

export default function LoginPage() {
  const router = useRouter();
  const { user, configured } = useAuth();
  const [mode, setMode] = React.useState<AuthMode>("signin");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [selectedPlan] = React.useState<"monthly" | "yearly" | "lifetime" | null>(() => {
    if (typeof window === "undefined") return null;
    const plan = new URLSearchParams(window.location.search).get("plan");
    return plan === "monthly" || plan === "yearly" || plan === "lifetime"
      ? plan
      : null;
  });

  const postAuthDestination = selectedPlan
    ? `/pricing?plan=${selectedPlan}`
    : "/account";

  React.useEffect(() => {
    if (user) {
      router.replace(postAuthDestination);
    }
  }, [user, router, postAuthDestination]);

  const handleGoogleSignIn = async () => {
    const auth = getFirebaseAuth();
    if (!auth) {
      setError("Firebase Authentication is not configured in this environment.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithPopup(auth, createGoogleProvider());
      router.replace(postAuthDestination);
    } catch (err) {
      setError(mapFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const auth = getFirebaseAuth();
    if (!auth) {
      setError("Firebase Authentication is not configured in this environment.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);

    try {
      if (mode === "reset") {
        await sendPasswordResetEmail(auth, email.trim());
        setNotice("Password reset email sent. Check your inbox.");
        setMode("signin");
      } else if (mode === "signup") {
        const cred = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        await sendEmailVerification(cred.user).catch(() => {});
        router.replace(postAuthDestination);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        router.replace(postAuthDestination);
      }
    } catch (err) {
      setError(mapFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Navbar />
      <main
        id="main-content"
        className="flex flex-1 items-center justify-center px-4 pt-28 pb-20 sm:pt-36 sm:pb-24"
      >
        <div className="w-full max-w-md rounded-[var(--ck-radius)] border border-line bg-surface p-6 sm:p-8 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Clipki Account
          </p>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-2xl sm:text-3xl font-bold tracking-tight text-white">
            {mode === "signin"
              ? "Sign in to Clipki"
              : mode === "signup"
                ? "Create your account"
                : "Reset your password"}
          </h1>
          <p className="mt-2 text-sm text-muted">
            Optional for Free users — you can clip on YouTube without signing
            in. Sign in to connect Clipki Pro.
          </p>

          {!configured && (
            <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              Firebase Authentication environment variables are not configured in
              this staging build yet.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200"
            >
              {error}
            </div>
          )}

          {notice && (
            <div className="mt-4 rounded-lg border border-lime/40 bg-lime/10 p-3 text-xs text-lime">
              {notice}
            </div>
          )}

          {mode !== "reset" && (
            <div className="mt-6">
              <Button
                type="button"
                variant="outline"
                size="md"
                className="w-full"
                disabled={submitting || !configured}
                onClick={handleGoogleSignIn}
              >
                Continue with Google
              </Button>
              <div className="my-5 flex items-center gap-3 text-xs text-muted">
                <div className="h-px flex-1 bg-line" />
                <span>or with email</span>
                <div className="h-px flex-1 bg-line" />
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block font-mono text-xs uppercase tracking-[0.1em] text-muted"
              >
                Email
              </label>
              <Input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </div>

            {mode !== "reset" && (
              <div>
                <label
                  htmlFor="auth-password"
                  className="mb-1.5 block font-mono text-xs uppercase tracking-[0.1em] text-muted"
                >
                  Password
                </label>
                <Input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete={
                    mode === "signup" ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
            )}

            <Button
              type="submit"
              size="md"
              className="w-full"
              disabled={submitting || !configured}
            >
              {submitting
                ? "Please wait..."
                : mode === "signin"
                  ? "Sign In"
                  : mode === "signup"
                    ? "Create Account"
                    : "Send Reset Link"}
            </Button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            {mode === "signin" ? (
              <>
                <button
                  type="button"
                  className="underline hover:text-white"
                  onClick={() => {
                    setMode("signup");
                    setError(null);
                  }}
                >
                  Create an account
                </button>
                <button
                  type="button"
                  className="underline hover:text-white"
                  onClick={() => {
                    setMode("reset");
                    setError(null);
                  }}
                >
                  Forgot password?
                </button>
              </>
            ) : (
              <button
                type="button"
                className="underline hover:text-white"
                onClick={() => {
                  setMode("signin");
                  setError(null);
                }}
              >
                Back to sign in
              </button>
            )}
            <Link href="/" className="underline hover:text-white">
              Home
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
