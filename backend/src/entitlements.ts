import {
  AuthoritativeEntitlement,
  EntitlementRow,
  EntitlementStatus,
  LicenceType,
  PlanType,
  UsageSummary,
  UserRow,
  VerifiedFirebaseUser,
} from './types.js';
import { getUserUsageSummary } from './quotas.js';

const FREE_SAVED_CLIPS_MAX = 10;
const PRO_SAVED_CLIPS_MAX = 50;
const FREE_MONTHLY_EXPORTS_MAX = 6;

export async function findOrCreateUser(
  db: D1Database,
  verifiedUser: VerifiedFirebaseUser
): Promise<UserRow> {
  const existing = await db
    .prepare('SELECT id, auth_provider_uid, email, created_at FROM users WHERE auth_provider_uid = ?')
    .bind(verifiedUser.uid)
    .first<UserRow>();

  if (existing) {
    if (verifiedUser.email && existing.email !== verifiedUser.email) {
      await db
        .prepare('UPDATE users SET email = ? WHERE id = ?')
        .bind(verifiedUser.email, existing.id)
        .run();
      return { ...existing, email: verifiedUser.email };
    }
    return existing;
  }

  const now = new Date().toISOString();
  const userId = `usr_${crypto.randomUUID()}`;

  await db
    .prepare(
      'INSERT OR IGNORE INTO users (id, auth_provider_uid, email, created_at) VALUES (?, ?, ?, ?)'
    )
    .bind(userId, verifiedUser.uid, verifiedUser.email, now)
    .run();

  const created = await db
    .prepare('SELECT id, auth_provider_uid, email, created_at FROM users WHERE auth_provider_uid = ?')
    .bind(verifiedUser.uid)
    .first<UserRow>();

  if (!created) {
    throw new Error('Failed to persist user record');
  }

  return created;
}

export async function ensureDefaultFreeEntitlement(
  db: D1Database,
  userId: string
): Promise<EntitlementRow> {
  const existing = await db
    .prepare(
      'SELECT id, user_id, plan, licence_type, status, starts_at, expires_at, provider, provider_reference, cancel_at_cycle_end, last_payment_id, updated_at FROM entitlements WHERE user_id = ?'
    )
    .bind(userId)
    .first<EntitlementRow>();

  if (existing) {
    return existing;
  }

  const now = new Date().toISOString();
  const entitlementId = `ent_${crypto.randomUUID()}`;

  await db
    .prepare(
      `INSERT OR IGNORE INTO entitlements
       (id, user_id, plan, licence_type, status, starts_at, expires_at, provider, provider_reference, updated_at)
       VALUES (?, ?, 'free', 'none', 'active', ?, NULL, NULL, NULL, ?)`
    )
    .bind(entitlementId, userId, now, now)
    .run();

  const created = await db
    .prepare(
      'SELECT id, user_id, plan, licence_type, status, starts_at, expires_at, provider, provider_reference, cancel_at_cycle_end, last_payment_id, updated_at FROM entitlements WHERE user_id = ?'
    )
    .bind(userId)
    .first<EntitlementRow>();

  if (!created) {
    throw new Error('Failed to persist default entitlement record');
  }

  return created;
}

function isEffectivePro(row: EntitlementRow, nowMs: number): boolean {
  if (row.plan !== 'pro') return false;

  if (row.licence_type === 'lifetime') {
    return row.status === 'active';
  }

  if (row.licence_type === 'monthly' || row.licence_type === 'yearly') {
    const allowedStatuses: EntitlementStatus[] = ['active', 'cancelled', 'past_due', 'paused'];
    if (!allowedStatuses.includes(row.status)) {
      return false;
    }
    if (!row.expires_at) return false;
    const expiryMs = Date.parse(row.expires_at);
    return Number.isFinite(expiryMs) && expiryMs > nowMs;
  }

  return false;
}

export function buildAuthoritativeEntitlement(
  user: UserRow,
  row: EntitlementRow,
  nowMs = Date.now(),
  usage?: UsageSummary
): AuthoritativeEntitlement {
  const proActive = isEffectivePro(row, nowMs);
  const effectivePlan: PlanType = proActive ? 'pro' : 'free';
  const effectiveLicence: LicenceType = proActive ? row.licence_type : row.licence_type;
  const effectiveStatus: EntitlementStatus =
    row.plan === 'pro' && !proActive ? 'expired' : row.status;

  return {
    userId: user.id,
    email: user.email,
    plan: effectivePlan,
    licenceType: effectiveLicence,
    status: effectiveStatus,
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    cancelAtCycleEnd: Boolean(row.cancel_at_cycle_end),
    limits: {
      savedClipsMax: proActive ? PRO_SAVED_CLIPS_MAX : FREE_SAVED_CLIPS_MAX,
      monthlyExportsMax: proActive ? null : FREE_MONTHLY_EXPORTS_MAX,
    },
    features: {
      remaster2k: proActive,
      advancedDeblur: proActive,
    },
    ...(usage ? { usage } : {}),
    updatedAt: row.updated_at,
  };
}

export async function resolveUserEntitlement(
  db: D1Database,
  verifiedUser: VerifiedFirebaseUser,
  nowMs = Date.now()
): Promise<AuthoritativeEntitlement> {
  const user = await findOrCreateUser(db, verifiedUser);
  const entitlement = await ensureDefaultFreeEntitlement(db, user.id);
  const base = buildAuthoritativeEntitlement(user, entitlement, nowMs);
  const usage = await getUserUsageSummary(db, user.id, base.limits.monthlyExportsMax, nowMs);
  return { ...base, usage };
}
