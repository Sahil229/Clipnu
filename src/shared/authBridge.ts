import { ExtensionAuthState, ExtensionUsageSummary } from './types';

export const STORAGE_KEY_AUTH_SESSION = 'clipki_auth_session';
export const STORAGE_KEY_ANON_TOKEN = 'clipki_anon_install_token';
export const STORAGE_KEY_DEVICE_ID = 'clipki_device_id';
export const STORAGE_KEY_TRUSTED_API_BASE_URL = 'clipki_trusted_api_base_url';

export const DEFAULT_WEBSITE_BASE_URL =
  import.meta.env.VITE_CLIPKI_WEBSITE_URL ||
  (import.meta.env.DEV ? 'http://localhost:3000' : 'https://clipki-staging.pages.dev');

export const DEFAULT_API_BASE_URL =
  import.meta.env.VITE_CLIPKI_API_BASE_URL ||
  (import.meta.env.DEV
    ? 'http://localhost:8787'
    : 'https://clipki-api-staging.sahilbhatia2209.workers.dev');

export const ALLOWED_BRIDGE_ORIGINS = new Set<string>([
  'https://clipki.sahiluxd.com',
  'https://clipki-staging.pages.dev',
  'http://localhost:3000',
]);

export interface StoredExtensionAuthSession {
  sessionToken: string;
  expiresAt: string;
  apiBaseUrl: string;
  userId: string;
  email: string | null;
  plan: 'free' | 'pro';
  licenceType: 'none' | 'monthly' | 'yearly' | 'lifetime';
  entitlementStatus: 'active' | 'paused' | 'past_due' | 'cancelled' | 'expired';
  usage?: ExtensionUsageSummary;
  lastVerifiedAt: number;
}

export const DISCONNECTED_AUTH_STATE: ExtensionAuthState = {
  status: 'disconnected',
  userId: null,
  email: null,
  plan: 'free',
  licenceType: 'none',
  entitlementStatus: null,
  expiresAt: null,
  lastVerifiedAt: null,
  errorMessage: null,
};

export function isAllowedBridgeOrigin(origin: string | undefined | null): boolean {
  if (!origin) return false;
  return ALLOWED_BRIDGE_ORIGINS.has(origin);
}

export function sanitizeApiBaseUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return DEFAULT_API_BASE_URL;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const isLocalDev =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    const isTrustedHttps =
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.workers.dev') ||
        parsed.hostname === 'clipki.sahiluxd.com' ||
        parsed.hostname.endsWith('.clipki.sahiluxd.com'));
    if (isLocalDev || isTrustedHttps) {
      return parsed.origin;
    }
  } catch {
    // Fallback to configured default
  }
  return DEFAULT_API_BASE_URL;
}

export function isSessionExpired(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return true;
  const expiryMs = Date.parse(expiresAt);
  return !Number.isFinite(expiryMs) || expiryMs <= nowMs;
}

export function toPublicAuthState(session: StoredExtensionAuthSession | null): ExtensionAuthState {
  if (!session) {
    return { ...DISCONNECTED_AUTH_STATE };
  }
  return {
    status: 'connected',
    userId: session.userId,
    email: session.email,
    plan: session.plan,
    licenceType: session.licenceType,
    entitlementStatus: session.entitlementStatus,
    expiresAt: session.expiresAt,
    usage: session.usage,
    lastVerifiedAt: session.lastVerifiedAt,
    errorMessage: null,
  };
}

export function shouldRevokePreviousSessionOnSwitch(
  previous: StoredExtensionAuthSession | null,
  nextUserId: string,
  nextSessionToken: string
): boolean {
  if (!previous || !previous.sessionToken) return false;
  if (previous.sessionToken === nextSessionToken) return false;
  return Boolean(previous.userId && previous.userId !== nextUserId);
}

export function mapAuthErrorMessage(code: string | undefined, fallback?: string): string {
  switch (code) {
    case 'DEVICE_LIMIT_REACHED':
      return 'Your Pro account is already active on another Chrome installation. Release that device on your Clipki Account page to transfer Pro here.';
    case 'DEVICE_ID_REQUIRED':
      return 'Unable to verify this Chrome installation ID. Please reload the extension and try again.';
    case 'TRANSFER_COOLDOWN':
      return 'Please wait a moment before transferring your Pro device again.';
    case 'EXPORT_QUOTA_EXCEEDED':
      return 'Free monthly export limit (6/month) reached. Upgrade to Pro for unlimited exports.';
    case 'INVALID_EXTENSION_CODE':
      return 'Invalid connection code. Generate a new code on your Clipki account page.';
    case 'EXTENSION_CODE_USED':
      return 'This connection code has already been used. Generate a new one on the website.';
    case 'EXTENSION_CODE_EXPIRED':
      return 'This connection code has expired. Generate a new one on the website.';
    case 'SESSION_EXPIRED':
    case 'SESSION_REVOKED':
    case 'INVALID_SESSION':
      return 'Your Clipki session has expired or was disconnected. Please reconnect your account.';
    case 'CORS_FORBIDDEN':
      return 'This extension build is not authorized by the backend API.';
    case 'RATE_LIMITED':
      return 'Too many authentication attempts. Please wait a moment and try again.';
    default:
      return fallback || 'Unable to verify your Clipki account right now.';
  }
}
