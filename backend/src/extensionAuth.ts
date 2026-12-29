import { AuthError } from './auth.js';
import { resolveUserEntitlement } from './entitlements.js';
import {
  ExtensionAuthCodeRow,
  ExtensionSessionRow,
  ProDeviceBindingRow,
  UserRow,
  VerifiedFirebaseUser,
} from './types.js';

const AUTH_CODE_TTL_MS = 5 * 60_000; // 5 minutes
const EXTENSION_SESSION_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days
const TRANSFER_COOLDOWN_MS = 60_000; // 60 seconds between device releases
const RELEASED_DEVICE_SENTINEL = '__released__';
const DEVICE_ID_REGEX = /^dev_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

export function validateDeviceId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  if (typeof raw !== 'string') {
    throw new AuthError('INVALID_DEVICE_ID', 'Invalid device identifier', 400);
  }
  const trimmed = raw.trim();
  if (!DEVICE_ID_REGEX.test(trimmed)) {
    throw new AuthError('INVALID_DEVICE_ID', 'Invalid device identifier format', 400);
  }
  return trimmed.toLowerCase();
}

export function sanitizeDeviceLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64);
  return cleaned || null;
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
  nowMs = Date.now(),
  deviceInfo?: { deviceId?: string | null; deviceLabel?: string | null }
): Promise<{
  sessionToken: string;
  expiresAt: string;
  verifiedUser: VerifiedFirebaseUser;
}> {
  const trimmed = code.trim();
  if (!trimmed || !trimmed.startsWith(EXTENSION_CODE_PREFIX)) {
    throw new AuthError('INVALID_EXTENSION_CODE', 'Invalid extension connection code');
  }

  const deviceId = validateDeviceId(deviceInfo?.deviceId);
  const deviceLabel = sanitizeDeviceLabel(deviceInfo?.deviceLabel);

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
  const consumeRes = await db
    .prepare('UPDATE extension_auth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL')
    .bind(nowIso, codeHash)
    .run();

  const consumedChanges = (consumeRes as { meta?: { changes?: number } })?.meta?.changes ?? 1;
  if (consumedChanges !== 1) {
    throw new AuthError('EXTENSION_CODE_USED', 'Connection code has already been used');
  }

  const user = await db
    .prepare('SELECT id, auth_provider_uid, email, created_at FROM users WHERE id = ?')
    .bind(row.user_id)
    .first<UserRow>();

  if (!user) {
    throw new AuthError('USER_NOT_FOUND', 'User account no longer exists');
  }

  const verifiedUser: VerifiedFirebaseUser = {
    uid: user.auth_provider_uid,
    email: user.email,
    emailVerified: true,
  };

  const entitlement = await resolveUserEntitlement(db, verifiedUser, nowMs);
  const sessionToken = generateOpaqueToken(EXTENSION_TOKEN_PREFIX, 32);
  const tokenHash = await sha256Hex(sessionToken);
  const sessionId = `extsess_${crypto.randomUUID()}`;
  const expiresAt = new Date(nowMs + EXTENSION_SESSION_TTL_MS).toISOString();

  if (entitlement.plan === 'pro') {
    if (!deviceId) {
      throw new AuthError(
        'DEVICE_ID_REQUIRED',
        'A valid installation identifier is required for Pro accounts.',
        400
      );
    }

    const existingBinding = await db
      .prepare(
        `SELECT user_id, device_id, device_label, active_session_id, transfer_count, last_transferred_at, created_at, updated_at
         FROM pro_device_bindings WHERE user_id = ?`
      )
      .bind(user.id)
      .first<ProDeviceBindingRow>();

    if (!existingBinding) {
      const insertBindRes = await db
        .prepare(
          `INSERT OR IGNORE INTO pro_device_bindings
           (user_id, device_id, device_label, active_session_id, transfer_count, last_transferred_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`
        )
        .bind(user.id, deviceId, deviceLabel, sessionId, nowIso, nowIso)
        .run();

      const inserted = (insertBindRes as { meta?: { changes?: number } })?.meta?.changes ?? 1;
      if (inserted !== 1) {
        const winner = await db
          .prepare('SELECT device_label, updated_at FROM pro_device_bindings WHERE user_id = ?')
          .bind(user.id)
          .first<{ device_label: string | null; updated_at: string }>();
        throw new AuthError(
          'DEVICE_LIMIT_REACHED',
          'Your Pro account is already active on another Chrome installation. Release the previous device on your Clipki Account page to transfer Pro here.',
          409,
          {
            activeDeviceLabel: winner?.device_label || 'Another Chrome installation',
            lastActiveAt: winner?.updated_at || nowIso,
          }
        );
      }
    } else if (existingBinding.device_id === RELEASED_DEVICE_SENTINEL) {
      const claimRes = await db
        .prepare(
          `UPDATE pro_device_bindings
           SET device_id = ?, device_label = ?, active_session_id = ?, updated_at = ?
           WHERE user_id = ? AND device_id = ?`
        )
        .bind(deviceId, deviceLabel, sessionId, nowIso, user.id, RELEASED_DEVICE_SENTINEL)
        .run();
      const claimed = (claimRes as { meta?: { changes?: number } })?.meta?.changes ?? 1;
      if (claimed !== 1) {
        throw new AuthError(
          'DEVICE_LIMIT_REACHED',
          'Your Pro account was just claimed by another Chrome installation.',
          409
        );
      }
    } else if (existingBinding.device_id === deviceId) {
      // Same-device reconnection (even after session expiry or disconnect)
      await db
        .prepare(
          `UPDATE extension_sessions SET revoked_at = ?
           WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL`
        )
        .bind(nowIso, user.id, deviceId)
        .run();

      await db
        .prepare(
          `UPDATE pro_device_bindings
           SET active_session_id = ?, device_label = COALESCE(?, device_label), updated_at = ?
           WHERE user_id = ? AND device_id = ?`
        )
        .bind(sessionId, deviceLabel, nowIso, user.id, deviceId)
        .run();
    } else {
      throw new AuthError(
        'DEVICE_LIMIT_REACHED',
        'Your Pro account is already active on another Chrome installation. Release the previous device on your Clipki Account page to transfer Pro here.',
        409,
        {
          activeDeviceLabel: existingBinding.device_label || 'Another Chrome installation',
          lastActiveAt: existingBinding.updated_at,
        }
      );
    }
  }

  await db
    .prepare(
      `INSERT INTO extension_sessions
       (id, user_id, token_hash, extension_id, device_id, device_label, expires_at, revoked_at, last_used_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .bind(sessionId, user.id, tokenHash, extensionId, deviceId, deviceLabel, expiresAt, nowIso, nowIso)
    .run();

  return {
    sessionToken,
    expiresAt,
    verifiedUser,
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
      'SELECT id, user_id, token_hash, extension_id, device_id, device_label, expires_at, revoked_at, last_used_at, created_at FROM extension_sessions WHERE token_hash = ?'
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

  const verifiedUser: VerifiedFirebaseUser = {
    uid: user.auth_provider_uid,
    email: user.email,
    emailVerified: true,
  };

  const entitlement = await resolveUserEntitlement(db, verifiedUser, nowMs);
  const nowIso = new Date(nowMs).toISOString();

  if (entitlement.plan === 'pro') {
    const binding = await db
      .prepare(
        `SELECT user_id, device_id, device_label, active_session_id, transfer_count, last_transferred_at, created_at, updated_at
         FROM pro_device_bindings WHERE user_id = ?`
      )
      .bind(user.id)
      .first<ProDeviceBindingRow>();

    if (binding) {
      if (
        !session.device_id ||
        binding.device_id === RELEASED_DEVICE_SENTINEL ||
        binding.device_id !== session.device_id ||
        binding.active_session_id !== session.id
      ) {
        throw new AuthError(
          'SESSION_REVOKED',
          'This Pro session is no longer active because Pro was transferred or released on another device.'
        );
      }
      await db
        .prepare('UPDATE pro_device_bindings SET updated_at = ? WHERE user_id = ? AND device_id = ?')
        .bind(nowIso, user.id, session.device_id)
        .run();
    } else if (session.device_id) {
      // Free-to-Pro upgrade reconciliation: first active device session claims the single Pro slot
      const claimRes = await db
        .prepare(
          `INSERT OR IGNORE INTO pro_device_bindings
           (user_id, device_id, device_label, active_session_id, transfer_count, last_transferred_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, NULL, ?, ?)`
        )
        .bind(user.id, session.device_id, session.device_label ?? null, session.id, nowIso, nowIso)
        .run();

      const claimed = (claimRes as { meta?: { changes?: number } })?.meta?.changes ?? 1;
      if (claimed !== 1) {
        throw new AuthError(
          'SESSION_REVOKED',
          'Another device has already claimed this Pro account.'
        );
      }
    }
    // Note: if !binding && !session.device_id (legacy pre-0006 Pro session), preserve without silently revoking.
  }

  await db
    .prepare('UPDATE extension_sessions SET last_used_at = ? WHERE id = ?')
    .bind(nowIso, session.id)
    .run();

  return verifiedUser;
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

export async function getProDeviceStatus(
  db: D1Database,
  userId: string
): Promise<{
  bound: boolean;
  deviceLabel: string | null;
  lastActiveAt: string | null;
  boundAt: string | null;
  transferCount: number;
}> {
  const binding = await db
    .prepare(
      `SELECT user_id, device_id, device_label, active_session_id, transfer_count, last_transferred_at, created_at, updated_at
       FROM pro_device_bindings WHERE user_id = ?`
    )
    .bind(userId)
    .first<ProDeviceBindingRow>();

  if (!binding || binding.device_id === RELEASED_DEVICE_SENTINEL) {
    return {
      bound: false,
      deviceLabel: null,
      lastActiveAt: null,
      boundAt: null,
      transferCount: binding?.transfer_count ?? 0,
    };
  }

  return {
    bound: true,
    deviceLabel: binding.device_label || 'Chrome Extension',
    lastActiveAt: binding.updated_at,
    boundAt: binding.created_at,
    transferCount: binding.transfer_count ?? 0,
  };
}

export async function releaseProDeviceBinding(
  db: D1Database,
  userId: string,
  nowMs = Date.now()
): Promise<{ released: boolean; transferCount: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const binding = await db
    .prepare(
      `SELECT user_id, device_id, transfer_count, last_transferred_at
       FROM pro_device_bindings WHERE user_id = ?`
    )
    .bind(userId)
    .first<Pick<ProDeviceBindingRow, 'user_id' | 'device_id' | 'transfer_count' | 'last_transferred_at'>>();

  if (binding && binding.last_transferred_at) {
    const lastMs = Date.parse(binding.last_transferred_at);
    if (Number.isFinite(lastMs) && nowMs - lastMs < TRANSFER_COOLDOWN_MS) {
      throw new AuthError(
        'TRANSFER_COOLDOWN',
        'Please wait at least 60 seconds before transferring or releasing your Pro device again.',
        429
      );
    }
  }

  await revokeAllUserExtensionSessions(db, userId, nowMs);

  if (binding && binding.device_id !== RELEASED_DEVICE_SENTINEL) {
    await db
      .prepare(
        `UPDATE pro_device_bindings
         SET device_id = ?, device_label = NULL, active_session_id = ?,
             transfer_count = transfer_count + 1, last_transferred_at = ?, updated_at = ?
         WHERE user_id = ?`
      )
      .bind(RELEASED_DEVICE_SENTINEL, RELEASED_DEVICE_SENTINEL, nowIso, nowIso, userId)
      .run();
    return { released: true, transferCount: (binding.transfer_count ?? 0) + 1 };
  }

  return { released: false, transferCount: binding?.transfer_count ?? 0 };
}
