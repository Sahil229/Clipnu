"use client";

import * as React from "react";
import {
  onIdTokenChanged,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "@/lib/firebase";
import {
  fetchAuthoritativeEntitlement,
  isApiConfigured,
  revokeAllExtensionSessions,
  type AuthoritativeEntitlement,
} from "@/lib/api";
import { disconnectClipkiExtension } from "@/lib/extension-bridge";

interface AuthContextValue {
  user: User | null;
  entitlement: AuthoritativeEntitlement | null;
  loading: boolean;
  entitlementLoading: boolean;
  error: string | null;
  configured: boolean;
  refreshEntitlement: (forceTokenRefresh?: boolean) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const configured = isFirebaseConfigured();
  const [user, setUser] = React.useState<User | null>(null);
  const [entitlement, setEntitlement] =
    React.useState<AuthoritativeEntitlement | null>(null);
  const [loading, setLoading] = React.useState(configured);
  const [entitlementLoading, setEntitlementLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadEntitlement = React.useCallback(
    async (activeUser: User | null, forceRefresh = false) => {
      if (!activeUser) {
        setEntitlement(null);
        return;
      }

      if (!isApiConfigured()) {
        setEntitlement(null);
        setError("Backend API URL is not configured.");
        return;
      }

      setEntitlementLoading(true);
      setError(null);
      try {
        const token = await activeUser.getIdToken(forceRefresh);
        const result = await fetchAuthoritativeEntitlement(token);
        setEntitlement(result);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to verify account plan right now."
        );
      } finally {
        setEntitlementLoading(false);
      }
    },
    []
  );

  React.useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) {
      return;
    }

    const unsubscribe = onIdTokenChanged(auth, (nextUser) => {
      setUser(nextUser);
      setLoading(false);
      if (nextUser) {
        void loadEntitlement(nextUser, false);
      } else {
        setEntitlement(null);
        setError(null);
      }
    });

    return () => unsubscribe();
  }, [loadEntitlement]);

  const refreshEntitlement = React.useCallback(
    async (forceTokenRefresh = true) => {
      await loadEntitlement(user, forceTokenRefresh);
    },
    [loadEntitlement, user]
  );

  const signOut = React.useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) return;
    if (auth.currentUser && isApiConfigured()) {
      try {
        const token = await auth.currentUser.getIdToken();
        await revokeAllExtensionSessions(token);
      } catch {
        // Best-effort revocation; proceed with local Firebase sign-out
      }
    }
    await disconnectClipkiExtension().catch(() => false);
    await firebaseSignOut(auth);
    setEntitlement(null);
    setError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        entitlement,
        loading,
        entitlementLoading,
        error,
        configured,
        refreshEntitlement,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
