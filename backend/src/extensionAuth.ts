import { AuthError } from './auth.js';
import {
  ExtensionAuthCodeRow,
  ExtensionSessionRow,
  UserRow,
  VerifiedFirebaseUser,
} from './types.js';

const AUTH_CODE_TTL_MS = 5 * 60_000; // 5 minutes
const EXTENSION_SESSION_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days
export const EXTENSION_TOKEN_PREFIX = 'ckext_';
export const EXTENSION_CODE_PREFIX = 'ckc_';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateOpaqueToken(prefix: string, byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return `${prefix}${toBase64Url(bytes)}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function createExtensionAuthCode(
  db: D1Database,
  userId: string,
  nowMs = Date.now()
): Promise<{ code: string; expiresAt: string }> {
  const code = generateOpaqueToken(EXTENSION_CODE_PREFIX, 24);
  const codeHash = await sha256Hex(code);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + AUTH_CODE_TTL_MS).toISOString();

  await db
    .prepare(
      `INSERT INTO extension_auth_codes (code_hash, user_id, expires_at, used_at, created_at)
       VALUES (?, ?, ?, NULL, ?)`
    )
    .bind(codeHash, userId, expiresAt, createdAt)
    .run();

  return { code, expiresAt };
}

export async function exchangeExtensionAuthCode(
  db: D1Database,
  code: string,
  extensionId: string | null,
  nowMs = Date.now()
): Promise<{
  sessionToken: string;
  expiresAt: string;
  verifiedUser: VerifiedFirebaseUser;
}> {
  const trimmed = code.trim();
  if (!trimmed || !trimmed.startsWith(EXTENSION_CODE_PREFIX)) {
    throw new AuthError('INVALID_EXTENSION_CODE', 'Invalid extension connection code');
  }

  const codeHash = await sha256Hex(trimmed);
  const row = await db
    .prepare(
      'SELECT code_hash, user_id, expires_at, used_at, created_at FROM extension_auth_codes WHERE code_hash = ?'
    )
    .bind(codeHash)
    .first<ExtensionAuthCodeRow>();

  if (!row) {
    throw new AuthError('INVALID_EXTENSION_CODE', 'Connection code is invalid or unknown');
  }
  if (row.used_at) {
    throw new AuthError('EXTENSION_CODE_USED', 'Connection code has already been used');
  }
  const codeExpiryMs = Date.parse(row.expires_at);
  if (!Number.isFinite(codeExpiryMs) || codeExpiryMs <= nowMs) {
    throw new AuthError('EXTENSION_CODE_EXPIRED', 'Connection code has expired. Generate a new one on the website.');
  }

  const nowIso = new Date(nowMs).toISOString();
  await db
    .prepare('UPDATE extension_auth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL')
    .bind(nowIso, codeHash)
    .run();

  const user = await db
    .prepare('SELECT id, auth_provider_uid, email, created_at FROM users WHERE id = ?')
    .bind(row.user_id)
    .first<UserRow>();

  if (!user) {
    throw new AuthError('USER_NOT_FOUND', 'User account no longer exists');
  }

  const sessionToken = generateOpaqueToken(EXTENSION_TOKEN_PREFIX, 32);
  const tokenHash = await sha256Hex(sessionToken);
  const sessionId = `extsess_${crypto.randomUUID()}`;
  const expiresAt = new Date(nowMs + EXTENSION_SESSION_TTL_MS).toISOString();

  await db
    .prepare(
      `INSERT INTO extension_sessions
       (id, user_id, token_hash, extension_id, expires_at, revoked_at, last_used_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .bind(sessionId, user.id, tokenHash, extensionId, expiresAt, nowIso, nowIso)
    .run();

  return {
    sessionToken,
    expiresAt,
    verifiedUser: {
      uid: user.auth_provider_uid,
      email: user.email,
      emailVerified: true,
    },
  };
}

export async function verifyExtensionSessionToken(
  db: D1Database,
  token: string,
  nowMs = Date.now()
): Promise<VerifiedFirebaseUser> {
  if (!token.startsWith(EXTENSION_TOKEN_PREFIX)) {
    throw new AuthError('INVALID_SESSION', 'Invalid extension session token');
  }

  const tokenHash = await sha256Hex(token);
  const session = await db
    .prepare(
      'SELECT id, user_id, token_hash, extension_id, expires_at, revoked_at, last_used_at, created_at FROM extension_sessions WHERE token_hash = ?'
    )
    .bind(tokenHash)
    .first<ExtensionSessionRow>();

  if (!session) {
    throw new AuthError('INVALID_SESSION', 'Extension session was not found. Please reconnect your account.');
  }
  if (session.revoked_at) {
    throw new AuthError('SESSION_REVOKED', 'Extension session has been disconnected. Please reconnect your account.');
  }
  const expiryMs = Date.parse(session.expires_at);
  if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) {
    throw new AuthError('SESSION_EXPIRED', 'Extension session has expired. Please reconnect your account.');
  }

  const user = await db
    .prepare('SELECT id, auth_provider_uid, email, created_at FROM users WHERE id = ?')
    .bind(session.user_id)
    .first<UserRow>();

  if (!user) {
    throw new AuthError('USER_NOT_FOUND', 'User account no longer exists');
  }

  await db
    .prepare('UPDATE extension_sessions SET last_used_at = ? WHERE id = ?')
    .bind(new Date(nowMs).toISOString(), session.id)
    .run();

  return {
    uid: user.auth_provider_uid,
    email: user.email,
    emailVerified: true,
  };
}

export async function revokeExtensionSession(
  db: D1Database,
  token: string,
  nowMs = Date.now()
): Promise<void> {
  if (!token.startsWith(EXTENSION_TOKEN_PREFIX)) {
    return;
  }
  const tokenHash = await sha256Hex(token);
  await db
    .prepare('UPDATE extension_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
    .bind(new Date(nowMs).toISOString(), tokenHash)
    .run();
}

export async function revokeAllUserExtensionSessions(
  db: D1Database,
  userId: string,
  nowMs = Date.now()
): Promise<void> {
  await db
    .prepare('UPDATE extension_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .bind(new Date(nowMs).toISOString(), userId)
    .run();
}
