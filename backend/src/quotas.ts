import { AuthError } from './auth.js';
import { sha256Hex } from './extensionAuth.js';
import { AnonymousInstallationRow, AuthoritativeEntitlement, UsageSummary } from './types.js';

export const ANONYMOUS_TOKEN_PREFIX = 'ckanon_';
export const FREE_MONTHLY_EXPORTS_MAX = 6;
export const FREE_SAVED_CLIPS_MAX = 10;
const RESERVATION_TTL_MS = 10 * 60_000; // 10 minutes

export function getUtcPeriodKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function generateOpaqueAnonToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${ANONYMOUS_TOKEN_PREFIX}${b64}`;
}

export async function registerAnonymousInstallation(
  db: D1Database,
  extensionId: string | null,
  nowMs = Date.now()
): Promise<{ installToken: string; installId: string; entitlement: AuthoritativeEntitlement }> {
  const installId = `inst_${crypto.randomUUID()}`;
  const installToken = generateOpaqueAnonToken();
  const tokenHash = await sha256Hex(installToken);
  const nowIso = new Date(nowMs).toISOString();

  await db
    .prepare(
      `INSERT INTO anonymous_installations (id, token_hash, extension_id, revoked_at, created_at, last_seen_at)
       VALUES (?, ?, ?, NULL, ?, ?)`
    )
    .bind(installId, tokenHash, extensionId, nowIso, nowIso)
    .run();

  const usage = await getAnonymousUsageSummary(db, installId, nowMs);
  return {
    installToken,
    installId,
    entitlement: buildAnonymousEntitlement(installId, usage, nowIso),
  };
}

export async function verifyAnonymousToken(
  db: D1Database,
  token: string,
  nowMs = Date.now()
): Promise<AnonymousInstallationRow> {
  if (!token.startsWith(ANONYMOUS_TOKEN_PREFIX)) {
    throw new AuthError('INVALID_ANON_TOKEN', 'Invalid anonymous installation token');
  }
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      'SELECT id, token_hash, extension_id, revoked_at, created_at, last_seen_at FROM anonymous_installations WHERE token_hash = ?'
    )
    .bind(tokenHash)
    .first<AnonymousInstallationRow>();

  if (!row || row.revoked_at) {
    throw new AuthError('INVALID_ANON_TOKEN', 'Anonymous installation token is invalid or revoked');
  }

  await db
    .prepare('UPDATE anonymous_installations SET last_seen_at = ? WHERE id = ?')
    .bind(new Date(nowMs).toISOString(), row.id)
    .run();

  return row;
}

export function buildAnonymousEntitlement(
  installId: string,
  usage: UsageSummary,
  updatedAt: string
): AuthoritativeEntitlement {
  return {
    userId: installId,
    email: null,
    plan: 'free',
    licenceType: 'none',
    status: 'active',
    startsAt: updatedAt,
    expiresAt: null,
    cancelAtCycleEnd: false,
    limits: {
      savedClipsMax: FREE_SAVED_CLIPS_MAX,
      monthlyExportsMax: FREE_MONTHLY_EXPORTS_MAX,
    },
    features: {
      remaster2k: false,
      advancedDeblur: false,
    },
    usage,
    updatedAt,
  };
}

export async function getUserUsageSummary(
  db: D1Database,
  userId: string,
  monthlyExportsMax: number | null,
  nowMs = Date.now()
): Promise<UsageSummary> {
  const periodKey = getUtcPeriodKey(nowMs);
  const row = await db
    .prepare('SELECT successful_export_count FROM usage WHERE user_id = ? AND period_key = ?')
    .bind(userId, periodKey)
    .first<{ successful_export_count: number }>();

  const exportsUsed = row?.successful_export_count ?? 0;
  return {
    periodKey,
    exportsUsed,
    exportsRemaining: monthlyExportsMax === null ? null : Math.max(0, monthlyExportsMax - exportsUsed),
  };
}

export async function getAnonymousUsageSummary(
  db: D1Database,
  installId: string,
  nowMs = Date.now()
): Promise<UsageSummary> {
  const periodKey = getUtcPeriodKey(nowMs);
  const row = await db
    .prepare('SELECT successful_export_count FROM anonymous_usage WHERE install_id = ? AND period_key = ?')
    .bind(installId, periodKey)
    .first<{ successful_export_count: number }>();

  const exportsUsed = row?.successful_export_count ?? 0;
  return {
    periodKey,
    exportsUsed,
    exportsRemaining: Math.max(0, FREE_MONTHLY_EXPORTS_MAX - exportsUsed),
  };
}

export class QuotaError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status = 429) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function reserveExportQuota(
  db: D1Database,
  subject: { kind: 'user'; userId: string; isPro: boolean } | { kind: 'anon'; installId: string },
  nowMs = Date.now()
): Promise<{
  allowed: boolean;
  unlimited: boolean;
  reservationId: string | null;
  usage: UsageSummary;
}> {
  if (subject.kind === 'user' && subject.isPro) {
    const usage = await getUserUsageSummary(db, subject.userId, null, nowMs);
    return { allowed: true, unlimited: true, reservationId: null, usage };
  }

  const periodKey = getUtcPeriodKey(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + RESERVATION_TTL_MS).toISOString();
  const reservationId = `rsv_${crypto.randomUUID()}`;

  const tableUsage = subject.kind === 'user' ? 'usage' : 'anonymous_usage';
  const tableRes = subject.kind === 'user' ? 'export_reservations' : 'anonymous_export_reservations';
  const idCol = subject.kind === 'user' ? 'user_id' : 'install_id';
  const subjectId = subject.kind === 'user' ? subject.userId : subject.installId;

  // Atomic check-and-insert so concurrent requests cannot exceed FREE_MONTHLY_EXPORTS_MAX
  const result = await db
    .prepare(
      `INSERT INTO ${tableRes} (reservation_id, ${idCol}, period_key, status, expires_at, created_at, updated_at)
       SELECT ?, ?, ?, 'reserved', ?, ?, ?
       WHERE (
         COALESCE((SELECT successful_export_count FROM ${tableUsage} WHERE ${idCol} = ? AND period_key = ?), 0)
         +
         (SELECT COUNT(*) FROM ${tableRes} WHERE ${idCol} = ? AND period_key = ? AND status = 'reserved' AND expires_at > ?)
       ) < ?`
    )
    .bind(
      reservationId,
      subjectId,
      periodKey,
      expiresAt,
      nowIso,
      nowIso,
      subjectId,
      periodKey,
      subjectId,
      periodKey,
      nowIso,
      FREE_MONTHLY_EXPORTS_MAX
    )
    .run();

  const changes = (result as { meta?: { changes?: number } })?.meta?.changes ?? 0;
  const usage =
    subject.kind === 'user'
      ? await getUserUsageSummary(db, subjectId, FREE_MONTHLY_EXPORTS_MAX, nowMs)
      : await getAnonymousUsageSummary(db, subjectId, nowMs);

  if (changes === 0) {
    throw new QuotaError(
      'EXPORT_QUOTA_EXCEEDED',
      `Free monthly export limit (${FREE_MONTHLY_EXPORTS_MAX}/month) reached. Upgrade to Pro for unlimited exports.`,
      429
    );
  }

  return {
    allowed: true,
    unlimited: false,
    reservationId,
    usage,
  };
}

export async function commitExportQuota(
  db: D1Database,
  subject: { kind: 'user'; userId: string } | { kind: 'anon'; installId: string },
  reservationId: string,
  nowMs = Date.now()
): Promise<UsageSummary> {
  const tableUsage = subject.kind === 'user' ? 'usage' : 'anonymous_usage';
  const tableRes = subject.kind === 'user' ? 'export_reservations' : 'anonymous_export_reservations';
  const idCol = subject.kind === 'user' ? 'user_id' : 'install_id';
  const subjectId = subject.kind === 'user' ? subject.userId : subject.installId;
  const nowIso = new Date(nowMs).toISOString();

  const existing = await db
    .prepare(
      `SELECT reservation_id, period_key, status FROM ${tableRes} WHERE reservation_id = ? AND ${idCol} = ?`
    )
    .bind(reservationId, subjectId)
    .first<{ reservation_id: string; period_key: string; status: string }>();

  if (!existing) {
    throw new QuotaError('RESERVATION_NOT_FOUND', 'Export reservation not found', 404);
  }

  if (existing.status === 'reserved') {
    const updateRes = await db
      .prepare(
        `UPDATE ${tableRes} SET status = 'committed', updated_at = ? WHERE reservation_id = ? AND status = 'reserved'`
      )
      .bind(nowIso, reservationId)
      .run();

    const changed = (updateRes as { meta?: { changes?: number } })?.meta?.changes ?? 0;
    if (changed > 0) {
      const usageId = `usg_${crypto.randomUUID()}`;
      await db
        .prepare(
          `INSERT INTO ${tableUsage} (id, ${idCol}, period_key, successful_export_count, updated_at)
           VALUES (?, ?, ?, 1, ?)
           ON CONFLICT(${idCol}, period_key) DO UPDATE SET
             successful_export_count = successful_export_count + 1,
             updated_at = excluded.updated_at`
        )
        .bind(usageId, subjectId, existing.period_key, nowIso)
        .run();
    }
  }

  return subject.kind === 'user'
    ? getUserUsageSummary(db, subjectId, FREE_MONTHLY_EXPORTS_MAX, nowMs)
    : getAnonymousUsageSummary(db, subjectId, nowMs);
}

export async function releaseExportQuota(
  db: D1Database,
  subject: { kind: 'user'; userId: string } | { kind: 'anon'; installId: string },
  reservationId: string,
  nowMs = Date.now()
): Promise<UsageSummary> {
  const tableRes = subject.kind === 'user' ? 'export_reservations' : 'anonymous_export_reservations';
  const idCol = subject.kind === 'user' ? 'user_id' : 'install_id';
  const subjectId = subject.kind === 'user' ? subject.userId : subject.installId;
  const nowIso = new Date(nowMs).toISOString();

  await db
    .prepare(
      `UPDATE ${tableRes} SET status = 'released', updated_at = ?
       WHERE reservation_id = ? AND ${idCol} = ? AND status = 'reserved'`
    )
    .bind(nowIso, reservationId, subjectId)
    .run();

  return subject.kind === 'user'
    ? getUserUsageSummary(db, subjectId, FREE_MONTHLY_EXPORTS_MAX, nowMs)
    : getAnonymousUsageSummary(db, subjectId, nowMs);
}
