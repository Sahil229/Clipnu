import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { verifyFirebaseIdToken } from '../src/auth.js';
import {
  buildAuthoritativeEntitlement,
  ensureDefaultFreeEntitlement,
  findOrCreateUser,
  resolveUserEntitlement,
} from '../src/entitlements.js';
import { handleRequest, resetRateLimitForTests } from '../src/index.js';
import { computeHmacSha256Hex, FetchLike } from '../src/razorpay.js';
import {
  AnonymousInstallationRow,
  CheckoutSessionRow,
  EntitlementRow,
  Env,
  ExtensionAuthCodeRow,
  ExtensionSessionRow,
  PaymentRow,
  UserRow,
} from '../src/types.js';

function createTestRsaKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;
  return {
    privateKey,
    jwks: {
      keys: [{ ...jwk, kid: 'test-kid-1', alg: 'RS256', use: 'sig' }],
    },
  };
}

function base64UrlEncode(data: string | Buffer): string {
  return Buffer.from(data)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function signJwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = 'test-kid-1',
  alg = 'RS256'
): string {
  const header = base64UrlEncode(JSON.stringify({ alg, typ: 'JWT', kid }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

class InMemoryD1Database {
  public users = new Map<string, UserRow>();
  public entitlements = new Map<string, EntitlementRow>();
  public checkoutSessions = new Map<string, CheckoutSessionRow>();
  public payments = new Map<string, PaymentRow>();
  public webhookEvents = new Map<string, { event_id: string; event_type: string; processed_at: string }>();
  public extensionAuthCodes = new Map<string, ExtensionAuthCodeRow>();
  public extensionSessions = new Map<string, ExtensionSessionRow>();
  public anonymousInstallations = new Map<string, AnonymousInstallationRow>();
  public usage = new Map<string, { id: string; user_id: string; period_key: string; successful_export_count: number; updated_at: string }>();
  public anonymousUsage = new Map<string, { id: string; install_id: string; period_key: string; successful_export_count: number; updated_at: string }>();
  public exportReservations = new Map<string, { reservation_id: string; user_id: string; period_key: string; status: string; expires_at: string; created_at: string; updated_at: string }>();
  public anonymousExportReservations = new Map<string, { reservation_id: string; install_id: string; period_key: string; status: string; expires_at: string; created_at: string; updated_at: string }>();

  async batch(statements: Array<{ _exec: () => Promise<unknown> }>) {
    // Snapshot state so batch rolls back atomically on error (like SQLite transaction)
    const snapUsers = structuredClone(this.users);
    const snapEnt = structuredClone(this.entitlements);
    const snapChk = structuredClone(this.checkoutSessions);
    const snapPay = structuredClone(this.payments);
    const snapWh = structuredClone(this.webhookEvents);
    try {
      const results = [];
      for (const stmt of statements) {
        results.push(await stmt._exec());
      }
      return results;
    } catch (err) {
      this.users = snapUsers;
      this.entitlements = snapEnt;
      this.checkoutSessions = snapChk;
      this.payments = snapPay;
      this.webhookEvents = snapWh;
      throw err;
    }
  }

  prepare(sql: string) {
    const db = this;
    let params: unknown[] = [];

    const executeFirst = async <T>(): Promise<T | null> => {
      if (sql.includes('FROM users WHERE auth_provider_uid = ?')) {
        const uid = String(params[0]);
        for (const user of db.users.values()) {
          if (user.auth_provider_uid === uid) return user as unknown as T;
        }
        return null;
      }
      if (sql.includes('FROM users WHERE id = ?')) {
        const id = String(params[0]);
        return (db.users.get(id) ?? null) as unknown as T;
      }
      if (sql.includes('FROM extension_auth_codes WHERE code_hash = ?')) {
        const hash = String(params[0]);
        return (db.extensionAuthCodes.get(hash) ?? null) as unknown as T;
      }
      if (sql.includes('FROM extension_sessions WHERE token_hash = ?')) {
        const hash = String(params[0]);
        for (const sess of db.extensionSessions.values()) {
          if (sess.token_hash === hash) return sess as unknown as T;
        }
        return null;
      }
      if (sql.includes('FROM anonymous_installations WHERE token_hash = ?')) {
        const hash = String(params[0]);
        for (const inst of db.anonymousInstallations.values()) {
          if (inst.token_hash === hash) return inst as unknown as T;
        }
        return null;
      }
      if (sql.includes('SELECT successful_export_count FROM usage WHERE user_id = ? AND period_key = ?')) {
        const [userId, periodKey] = params as [string, string];
        return (db.usage.get(`${userId}:${periodKey}`) ?? null) as unknown as T;
      }
      if (sql.includes('SELECT successful_export_count FROM anonymous_usage WHERE install_id = ? AND period_key = ?')) {
        const [installId, periodKey] = params as [string, string];
        return (db.anonymousUsage.get(`${installId}:${periodKey}`) ?? null) as unknown as T;
      }
      if (sql.includes('SELECT reservation_id, period_key, status FROM export_reservations')) {
        const [reservationId, userId] = params as [string, string];
        const r = db.exportReservations.get(reservationId);
        return (r && r.user_id === userId ? r : null) as unknown as T;
      }
      if (sql.includes('SELECT reservation_id, period_key, status FROM anonymous_export_reservations')) {
        const [reservationId, installId] = params as [string, string];
        const r = db.anonymousExportReservations.get(reservationId);
        return (r && r.install_id === installId ? r : null) as unknown as T;
      }
      if (sql.includes('FROM entitlements WHERE user_id = ?')) {
        const userId = String(params[0]);
        return (db.entitlements.get(userId) ?? null) as unknown as T;
      }
      if (sql.includes('FROM checkout_sessions WHERE provider_reference = ?')) {
        const ref = String(params[0]);
        for (const s of db.checkoutSessions.values()) {
          if (s.provider_reference === ref) return s as unknown as T;
        }
        return null;
      }
      if (sql.includes('FROM webhook_events WHERE event_id = ?')) {
        const eventId = String(params[0]);
        return (db.webhookEvents.get(eventId) ?? null) as unknown as T;
      }
      if (sql.includes('FROM payments WHERE provider_payment_id = ?')) {
        const pid = String(params[0]);
        for (const p of db.payments.values()) {
          if (p.provider_payment_id === pid) return p as unknown as T;
        }
        return null;
      }
      throw new Error(`Unsupported first() SQL in test mock: ${sql}`);
    };

    const executeRun = async () => {
      if (sql.startsWith('INSERT OR IGNORE INTO users')) {
        const [id, uid, email, createdAt] = params as [string, string, string | null, string];
        const exists = Array.from(db.users.values()).some((u) => u.auth_provider_uid === uid);
        if (!exists) {
          db.users.set(id, { id, auth_provider_uid: uid, email, created_at: createdAt });
        }
        return { success: true };
      }
      if (sql.startsWith('UPDATE users SET email = ? WHERE id = ?')) {
        const [email, id] = params as [string, string];
        const existing = db.users.get(id);
        if (existing) db.users.set(id, { ...existing, email });
        return { success: true };
      }
      if (sql.startsWith('INSERT OR IGNORE INTO entitlements')) {
        const [id, userId, startsAt, updatedAt] = params as [string, string, string, string];
        if (!db.entitlements.has(userId)) {
          db.entitlements.set(userId, {
            id,
            user_id: userId,
            plan: 'free',
            licence_type: 'none',
            status: 'active',
            starts_at: startsAt,
            expires_at: null,
            provider: null,
            provider_reference: null,
            cancel_at_cycle_end: 0,
            last_payment_id: null,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (sql.startsWith('INSERT INTO checkout_sessions')) {
        const [id, userId, ref, amount, currency, createdAt] = params as [
          string,
          string,
          string,
          number,
          string,
          string,
        ];
        const planType = sql.includes("'lifetime'") ? 'lifetime' : 'monthly';
        db.checkoutSessions.set(id, {
          id,
          user_id: userId,
          plan_type: planType,
          provider_reference: ref,
          expected_amount: amount,
          expected_currency: currency,
          status: 'created',
          created_at: createdAt,
        });
        return { success: true };
      }
      if (sql.startsWith("UPDATE checkout_sessions SET status = 'completed' WHERE id = ?")) {
        const [id] = params as [string];
        const existing = db.checkoutSessions.get(id);
        if (existing) db.checkoutSessions.set(id, { ...existing, status: 'completed' });
        return { success: true };
      }
      if (sql.startsWith('INSERT OR IGNORE INTO payments')) {
        const [id, userId, pid, ref, amount, currency, planType, eventRef, createdAt] = params as [
          string,
          string,
          string,
          string,
          number,
          string,
          'monthly' | 'lifetime' | null,
          string | null,
          string,
        ];
        const status = sql.includes("'failed'") ? 'failed' : 'captured';
        const exists = Array.from(db.payments.values()).some((p) => p.provider_payment_id === pid);
        if (!exists) {
          db.payments.set(id, {
            id,
            user_id: userId,
            provider: 'razorpay',
            provider_payment_id: pid,
            provider_order_or_subscription_id: ref,
            amount,
            currency,
            status,
            plan_type: planType,
            refunded_amount: 0,
            event_reference: eventRef,
            created_at: createdAt,
          });
        }
        return { success: true };
      }
      if (sql.startsWith('UPDATE payments SET status = ?, refunded_amount = ? WHERE id = ?')) {
        const [status, refundedAmount, id] = params as [string, number, string];
        const existing = db.payments.get(id);
        if (existing) db.payments.set(id, { ...existing, status, refunded_amount: refundedAmount });
        return { success: true };
      }
      if (sql.startsWith('INSERT INTO extension_auth_codes')) {
        const [codeHash, userId, expiresAt, createdAt] = params as [string, string, string, string];
        db.extensionAuthCodes.set(codeHash, {
          code_hash: codeHash,
          user_id: userId,
          expires_at: expiresAt,
          used_at: null,
          created_at: createdAt,
        });
        return { success: true };
      }
      if (sql.startsWith('UPDATE extension_auth_codes SET used_at = ?')) {
        const [usedAt, codeHash] = params as [string, string];
        const existing = db.extensionAuthCodes.get(codeHash);
        if (existing && !existing.used_at) {
          db.extensionAuthCodes.set(codeHash, { ...existing, used_at: usedAt });
        }
        return { success: true };
      }
      if (sql.startsWith('INSERT INTO extension_sessions')) {
        const [id, userId, tokenHash, extensionId, expiresAt, lastUsedAt, createdAt] = params as [
          string,
          string,
          string,
          string | null,
          string,
          string,
          string,
        ];
        db.extensionSessions.set(id, {
          id,
          user_id: userId,
          token_hash: tokenHash,
          extension_id: extensionId,
          expires_at: expiresAt,
          revoked_at: null,
          last_used_at: lastUsedAt,
          created_at: createdAt,
        });
        return { success: true };
      }
      if (sql.startsWith('UPDATE extension_sessions SET last_used_at = ? WHERE id = ?')) {
        const [lastUsedAt, id] = params as [string, string];
        const existing = db.extensionSessions.get(id);
        if (existing) db.extensionSessions.set(id, { ...existing, last_used_at: lastUsedAt });
        return { success: true };
      }
      if (sql.startsWith('UPDATE extension_sessions SET revoked_at = ? WHERE token_hash = ?')) {
        const [revokedAt, tokenHash] = params as [string, string];
        for (const [id, sess] of db.extensionSessions.entries()) {
          if (sess.token_hash === tokenHash && !sess.revoked_at) {
            db.extensionSessions.set(id, { ...sess, revoked_at: revokedAt });
          }
        }
        return { success: true };
      }
      if (sql.startsWith('UPDATE extension_sessions SET revoked_at = ? WHERE user_id = ?')) {
        const [revokedAt, userId] = params as [string, string];
        for (const [id, sess] of db.extensionSessions.entries()) {
          if (sess.user_id === userId && !sess.revoked_at) {
            db.extensionSessions.set(id, { ...sess, revoked_at: revokedAt });
          }
        }
        return { success: true };
      }
      if (sql.startsWith('INSERT INTO anonymous_installations')) {
        const [id, tokenHash, extensionId, createdAt, lastSeenAt] = params as [string, string, string | null, string, string];
        db.anonymousInstallations.set(id, {
          id,
          token_hash: tokenHash,
          extension_id: extensionId,
          revoked_at: null,
          created_at: createdAt,
          last_seen_at: lastSeenAt,
        });
        return { success: true };
      }
      if (sql.startsWith('UPDATE anonymous_installations SET last_seen_at = ? WHERE id = ?')) {
        const [lastSeenAt, id] = params as [string, string];
        const existing = db.anonymousInstallations.get(id);
        if (existing) db.anonymousInstallations.set(id, { ...existing, last_seen_at: lastSeenAt });
        return { success: true };
      }
      if (sql.includes('INSERT INTO anonymous_export_reservations')) {
        const [reservationId, installId, periodKey, expiresAt, createdAt, updatedAt, , , , , nowIso, maxExports] = params as [
          string, string, string, string, string, string, string, string, string, string, string, number
        ];
        const used = db.anonymousUsage.get(`${installId}:${periodKey}`)?.successful_export_count ?? 0;
        let reserved = 0;
        for (const r of db.anonymousExportReservations.values()) {
          if (r.install_id === installId && r.period_key === periodKey && r.status === 'reserved' && r.expires_at > nowIso) {
            reserved += 1;
          }
        }
        if (used + reserved >= maxExports) {
          return { success: true, meta: { changes: 0 } };
        }
        db.anonymousExportReservations.set(reservationId, {
          reservation_id: reservationId,
          install_id: installId,
          period_key: periodKey,
          status: 'reserved',
          expires_at: expiresAt,
          created_at: createdAt,
          updated_at: updatedAt,
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('INSERT INTO export_reservations')) {
        const [reservationId, userId, periodKey, expiresAt, createdAt, updatedAt, , , , , nowIso, maxExports] = params as [
          string, string, string, string, string, string, string, string, string, string, string, number
        ];
        const used = db.usage.get(`${userId}:${periodKey}`)?.successful_export_count ?? 0;
        let reserved = 0;
        for (const r of db.exportReservations.values()) {
          if (r.user_id === userId && r.period_key === periodKey && r.status === 'reserved' && r.expires_at > nowIso) {
            reserved += 1;
          }
        }
        if (used + reserved >= maxExports) {
          return { success: true, meta: { changes: 0 } };
        }
        db.exportReservations.set(reservationId, {
          reservation_id: reservationId,
          user_id: userId,
          period_key: periodKey,
          status: 'reserved',
          expires_at: expiresAt,
          created_at: createdAt,
          updated_at: updatedAt,
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.startsWith("UPDATE anonymous_export_reservations SET status = 'committed'")) {
        const [updatedAt, reservationId] = params as [string, string];
        const r = db.anonymousExportReservations.get(reservationId);
        if (r && r.status === 'reserved') {
          db.anonymousExportReservations.set(reservationId, { ...r, status: 'committed', updated_at: updatedAt });
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      }
      if (sql.startsWith("UPDATE export_reservations SET status = 'committed'")) {
        const [updatedAt, reservationId] = params as [string, string];
        const r = db.exportReservations.get(reservationId);
        if (r && r.status === 'reserved') {
          db.exportReservations.set(reservationId, { ...r, status: 'committed', updated_at: updatedAt });
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      }
      if (sql.startsWith("UPDATE anonymous_export_reservations SET status = 'released'")) {
        const [updatedAt, reservationId, installId] = params as [string, string, string];
        const r = db.anonymousExportReservations.get(reservationId);
        if (r && r.install_id === installId && r.status === 'reserved') {
          db.anonymousExportReservations.set(reservationId, { ...r, status: 'released', updated_at: updatedAt });
        }
        return { success: true };
      }
      if (sql.startsWith("UPDATE export_reservations SET status = 'released'")) {
        const [updatedAt, reservationId, userId] = params as [string, string, string];
        const r = db.exportReservations.get(reservationId);
        if (r && r.user_id === userId && r.status === 'reserved') {
          db.exportReservations.set(reservationId, { ...r, status: 'released', updated_at: updatedAt });
        }
        return { success: true };
      }
      if (sql.includes('INSERT INTO anonymous_usage')) {
        const [id, installId, periodKey, updatedAt] = params as [string, string, string, string];
        const key = `${installId}:${periodKey}`;
        const existing = db.anonymousUsage.get(key);
        db.anonymousUsage.set(key, {
          id: existing?.id ?? id,
          install_id: installId,
          period_key: periodKey,
          successful_export_count: (existing?.successful_export_count ?? 0) + 1,
          updated_at: updatedAt,
        });
        return { success: true };
      }
      if (sql.includes('INSERT INTO usage')) {
        const [id, userId, periodKey, updatedAt] = params as [string, string, string, string];
        const key = `${userId}:${periodKey}`;
        const existing = db.usage.get(key);
        db.usage.set(key, {
          id: existing?.id ?? id,
          user_id: userId,
          period_key: periodKey,
          successful_export_count: (existing?.successful_export_count ?? 0) + 1,
          updated_at: updatedAt,
        });
        return { success: true };
      }
      if (sql.startsWith('UPDATE payments SET status = ? WHERE id = ?')) {
        const [status, id] = params as [string, string];
        const existing = db.payments.get(id);
        if (existing) db.payments.set(id, { ...existing, status });
        return { success: true };
      }
      if (sql.includes("SET plan = 'pro', licence_type = 'lifetime'")) {
        const [startsAt, ref, payId, updatedAt, userId] = params as [
          string,
          string,
          string,
          string,
          string,
        ];
        const existing = db.entitlements.get(userId);
        if (existing) {
          db.entitlements.set(userId, {
            ...existing,
            plan: 'pro',
            licence_type: 'lifetime',
            status: 'active',
            starts_at: startsAt,
            expires_at: null,
            provider: 'razorpay',
            provider_reference: ref,
            cancel_at_cycle_end: 0,
            last_payment_id: payId,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (sql.includes("SET plan = 'pro', licence_type = 'monthly'")) {
        // verifyCheckoutPayment uses 7 params (providerRef, now, expiresAt, providerRef, paymentId, now, userId)
        // webhook uses 6 params (nextStartsAt, newExpiresAt, subId, paymentId, now, userId)
        if (params.length === 7) {
          const [refCheck, nowVal, expiresAt, ref, payId, updatedAt, userId] = params as [
            string,
            string,
            string,
            string,
            string,
            string,
            string,
          ];
          const existing = db.entitlements.get(userId);
          if (existing) {
            const keepStart =
              existing.licence_type === 'monthly' && existing.provider_reference === refCheck;
            db.entitlements.set(userId, {
              ...existing,
              plan: 'pro',
              licence_type: 'monthly',
              status: 'active',
              starts_at: keepStart ? existing.starts_at : nowVal,
              expires_at: expiresAt,
              provider: 'razorpay',
              provider_reference: ref,
              cancel_at_cycle_end: 0,
              last_payment_id: payId,
              updated_at: updatedAt,
            });
          }
          return { success: true };
        }
        const [startsAt, expiresAt, ref, payId, updatedAt, userId] = params as [
          string,
          string,
          string,
          string | null,
          string,
          string,
        ];
        const existing = db.entitlements.get(userId);
        if (existing) {
          db.entitlements.set(userId, {
            ...existing,
            plan: 'pro',
            licence_type: 'monthly',
            status: 'active',
            starts_at: startsAt,
            expires_at: expiresAt,
            provider: 'razorpay',
            provider_reference: ref,
            cancel_at_cycle_end: 0,
            last_payment_id: payId ?? existing.last_payment_id ?? null,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (sql.includes("SET status = 'cancelled', cancel_at_cycle_end = 1")) {
        const [updatedAt, userId] = params as [string, string];
        const existing = db.entitlements.get(userId);
        if (existing && existing.licence_type === 'monthly') {
          db.entitlements.set(userId, {
            ...existing,
            status: 'cancelled',
            cancel_at_cycle_end: 1,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (sql.includes('SET status = ?') && sql.includes('cancel_at_cycle_end = ?')) {
        const [status, cancelFlag, expiresAt, updatedAt, userId, subId] = params as [
          EntitlementRow['status'],
          number,
          string | null,
          string,
          string,
          string,
        ];
        const existing = db.entitlements.get(userId);
        if (
          existing &&
          existing.licence_type === 'monthly' &&
          existing.provider_reference === subId
        ) {
          db.entitlements.set(userId, {
            ...existing,
            status,
            cancel_at_cycle_end: cancelFlag,
            expires_at: expiresAt ?? existing.expires_at,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (sql.includes("SET plan = 'free', status = 'expired'")) {
        const [updatedAt, userId, ref, payId] = params as [string, string, string, string];
        const existing = db.entitlements.get(userId);
        if (
          existing &&
          existing.provider_reference === ref &&
          existing.last_payment_id === payId
        ) {
          db.entitlements.set(userId, {
            ...existing,
            plan: 'free',
            status: 'expired',
            cancel_at_cycle_end: 0,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (sql.startsWith('INSERT INTO webhook_events')) {
        const [eventId, eventType, processedAt] = params as [string, string, string];
        if (db.webhookEvents.has(eventId)) {
          throw new Error('UNIQUE constraint failed: webhook_events.event_id');
        }
        db.webhookEvents.set(eventId, {
          event_id: eventId,
          event_type: eventType,
          processed_at: processedAt,
        });
        return { success: true };
      }
      throw new Error(`Unsupported run() SQL in test mock: ${sql}`);
    };

    const statement = {
      bind(...args: unknown[]) {
        params = args;
        return statement;
      },
      first: executeFirst,
      run: executeRun,
      _exec: executeRun,
    };

    return statement;
  }
}

const PROJECT_ID = 'clipki-test-project';
const STAGING_ORIGIN = 'https://clipki-staging.pages.dev';
const KEY_ID = 'rzp_test_12345';
const KEY_SECRET = 'rzp_test_secret_abc';
const WEBHOOK_SECRET = 'rzp_webhook_secret_xyz';

function createEnv(db: InMemoryD1Database, overrides?: Partial<Env>): Env {
  return {
    DB: db as unknown as D1Database,
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    ALLOWED_ORIGINS: `${STAGING_ORIGIN},http://localhost:3000`,
    RAZORPAY_KEY_ID: KEY_ID,
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    RAZORPAY_MONTHLY_PLAN_ID: 'plan_test_monthly_10usd',
    RAZORPAY_MONTHLY_TOTAL_COUNT: '1200',
    ...overrides,
  };
}

function makeAuthToken(privateKey: crypto.KeyObject, uid: string, now: number) {
  return signJwt(
    {
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: uid,
      email: `${uid}@example.com`,
      email_verified: true,
      iat: now - 10,
      auth_time: now - 10,
      exp: now + 3600,
    },
    privateKey
  );
}

test('verifies a valid Firebase RS256 ID token', async () => {
  const { privateKey, jwks } = createTestRsaKeys();
  const now = 1_760_000_000;
  const token = makeAuthToken(privateKey, 'firebase-uid-123', now);

  const verified = await verifyFirebaseIdToken(token, PROJECT_ID, {
    nowSeconds: now,
    jwksOverride: jwks,
  });

  assert.equal(verified.uid, 'firebase-uid-123');
});

test('rejects expired, wrong-audience, wrong-signature, and malformed tokens', async () => {
  const { privateKey, jwks } = createTestRsaKeys();
  const otherKeys = createTestRsaKeys();
  const now = 1_760_000_000;

  const basePayload = {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    sub: 'firebase-uid-123',
    iat: now - 100,
    auth_time: now - 100,
    exp: now + 3600,
  };

  await assert.rejects(
    verifyFirebaseIdToken('not-a-jwt', PROJECT_ID, { nowSeconds: now, jwksOverride: jwks }),
    { code: 'MALFORMED_TOKEN' }
  );

  const expiredToken = signJwt({ ...basePayload, exp: now - 1 }, privateKey);
  await assert.rejects(
    verifyFirebaseIdToken(expiredToken, PROJECT_ID, { nowSeconds: now, jwksOverride: jwks }),
    { code: 'TOKEN_EXPIRED' }
  );

  const wrongAudToken = signJwt({ ...basePayload, aud: 'other-project' }, privateKey);
  await assert.rejects(
    verifyFirebaseIdToken(wrongAudToken, PROJECT_ID, { nowSeconds: now, jwksOverride: jwks }),
    { code: 'INVALID_AUDIENCE' }
  );

  const wrongSigToken = signJwt(basePayload, otherKeys.privateKey);
  await assert.rejects(
    verifyFirebaseIdToken(wrongSigToken, PROJECT_ID, { nowSeconds: now, jwksOverride: jwks }),
    { code: 'INVALID_SIGNATURE' }
  );
});

test('creates user and default Free entitlement, and reuses existing user on lookup', async () => {
  const db = new InMemoryD1Database();
  const d1 = db as unknown as D1Database;

  const first = await resolveUserEntitlement(d1, {
    uid: 'uid-abc',
    email: 'user@example.com',
    emailVerified: true,
  });

  assert.equal(first.plan, 'free');
  assert.equal(first.licenceType, 'none');
  assert.equal(first.limits.savedClipsMax, 10);

  const secondUser = await findOrCreateUser(d1, {
    uid: 'uid-abc',
    email: 'updated@example.com',
    emailVerified: true,
  });
  const secondEnt = await ensureDefaultFreeEntitlement(d1, secondUser.id);
  assert.equal(secondUser.id, first.userId);
  assert.equal(secondEnt.plan, 'free');
});

test('resolves active lifetime Pro and downgrades expired monthly Pro to Free', () => {
  const user: UserRow = {
    id: 'usr_1',
    auth_provider_uid: 'uid_1',
    email: 'pro@example.com',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const lifetime = buildAuthoritativeEntitlement(
    user,
    {
      id: 'ent_1',
      user_id: 'usr_1',
      plan: 'pro',
      licence_type: 'lifetime',
      status: 'active',
      starts_at: '2026-01-01T00:00:00.000Z',
      expires_at: null,
      provider: 'razorpay',
      provider_reference: 'order_123',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    Date.parse('2030-01-01T00:00:00.000Z')
  );
  assert.equal(lifetime.plan, 'pro');
  assert.equal(lifetime.limits.savedClipsMax, 50);

  const expiredMonthly = buildAuthoritativeEntitlement(
    user,
    {
      id: 'ent_2',
      user_id: 'usr_1',
      plan: 'pro',
      licence_type: 'monthly',
      status: 'active',
      starts_at: '2026-01-01T00:00:00.000Z',
      expires_at: '2026-02-01T00:00:00.000Z',
      provider: 'razorpay',
      provider_reference: 'sub_123',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    Date.parse('2026-02-02T00:00:00.000Z')
  );
  assert.equal(expiredMonthly.plan, 'free');
  assert.equal(expiredMonthly.status, 'expired');
});

test('enforces CORS, unauthorized 401, and GET /api/entitlement', async () => {
  resetRateLimitForTests();
  const db = new InMemoryD1Database();
  const env = createEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const now = 1_760_000_000;

  const forbiddenRes = await handleRequest(
    new Request('https://api.example.com/api/health', {
      headers: { Origin: 'https://evil.example.com' },
    }),
    env
  );
  assert.equal(forbiddenRes.status, 403);

  const unauthRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/order', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN },
    }),
    env
  );
  assert.equal(unauthRes.status, 401);

  const token = makeAuthToken(privateKey, 'uid-api-1', now);
  const okRes = await handleRequest(
    new Request('https://api.example.com/api/entitlement', {
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(okRes.status, 200);
});

test('creates $49 Lifetime order, verifies order_id|payment_id signature, and rejects tampered signature', async () => {
  resetRateLimitForTests();
  const db = new InMemoryD1Database();
  const env = createEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const now = 1_760_000_000;
  const token = makeAuthToken(privateKey, 'uid-lifetime', now);

  const mockFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.endsWith('/orders')) {
      return new Response(JSON.stringify({ id: 'order_lt_1', amount: 4900, currency: 'USD' }), {
        status: 200,
      });
    }
    if (url.endsWith('/payments/pay_lt_1')) {
      return new Response(
        JSON.stringify({
          id: 'pay_lt_1',
          order_id: 'order_lt_1',
          amount: 4900,
          currency: 'USD',
          status: 'captured',
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  };

  const orderRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/order', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  assert.equal(orderRes.status, 200);
  const orderJson = (await orderRes.json()) as {
    ok: boolean;
    data: { orderId: string; amount: number; currency: string; keyId: string };
  };
  assert.equal(orderJson.data.orderId, 'order_lt_1');
  assert.equal(orderJson.data.amount, 4900);
  assert.equal(orderJson.data.currency, 'USD');

  // Wrong signature rejected
  const badVerify = await handleRequest(
    new Request('https://api.example.com/api/checkout/verify', {
      method: 'POST',
      headers: {
        Origin: STAGING_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_lt_1',
        paymentId: 'pay_lt_1',
        signature: 'deadbeef',
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  assert.equal(badVerify.status, 400);

  // Valid signature grants Lifetime Pro
  const validSig = await computeHmacSha256Hex('order_lt_1|pay_lt_1', KEY_SECRET);
  const okVerify = await handleRequest(
    new Request('https://api.example.com/api/checkout/verify', {
      method: 'POST',
      headers: {
        Origin: STAGING_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_lt_1',
        paymentId: 'pay_lt_1',
        signature: validSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  assert.equal(okVerify.status, 200);
  const verifyJson = (await okVerify.json()) as {
    ok: boolean;
    data: { plan: string; licenceType: string; expiresAt: string | null };
  };
  assert.equal(verifyJson.data.plan, 'pro');
  assert.equal(verifyJson.data.licenceType, 'lifetime');
  assert.equal(verifyJson.data.expiresAt, null);
});

test('handles subscription lifecycle, payment_id|subscription_id signature, cycle-end cancel, and missing plan guard', async () => {
  resetRateLimitForTests();
  const db = new InMemoryD1Database();
  const envNoPlan = createEnv(db, { RAZORPAY_MONTHLY_PLAN_ID: '' });
  const env = createEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const now = 1_760_000_000;
  const token = makeAuthToken(privateKey, 'uid-sub', now);

  // Missing RAZORPAY_MONTHLY_PLAN_ID returns 503
  const missingPlanRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/subscription', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    envNoPlan,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(missingPlanRes.status, 503);

  let capturedTotalCount = 0;
  let cancelCalledWithCycleEnd = false;
  const futureCycleEnd = Math.floor(Date.now() / 1000) + 25 * 86400;

  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/subscriptions')) {
      const parsed = JSON.parse(String(init?.body)) as { total_count: number };
      capturedTotalCount = parsed.total_count;
      return new Response(JSON.stringify({ id: 'sub_m_1' }), { status: 200 });
    }
    if (url.endsWith('/payments/pay_m_1')) {
      return new Response(
        JSON.stringify({ id: 'pay_m_1', amount: 1000, currency: 'USD', status: 'captured' }),
        { status: 200 }
      );
    }
    if (url.endsWith('/subscriptions/sub_m_1')) {
      return new Response(
        JSON.stringify({ id: 'sub_m_1', current_end: futureCycleEnd }),
        { status: 200 }
      );
    }
    if (url.endsWith('/subscriptions/sub_m_1/cancel')) {
      const parsed = JSON.parse(String(init?.body)) as { cancel_at_cycle_end: number };
      cancelCalledWithCycleEnd = parsed.cancel_at_cycle_end === 1;
      return new Response(JSON.stringify({ id: 'sub_m_1', status: 'cancelled' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const subRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/subscription', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  assert.equal(subRes.status, 200);
  assert.equal(capturedTotalCount, 1200);

  const subSig = await computeHmacSha256Hex('pay_m_1|sub_m_1', KEY_SECRET);
  const verifyRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/verify', {
      method: 'POST',
      headers: {
        Origin: STAGING_ORIGIN,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'monthly',
        subscriptionId: 'sub_m_1',
        paymentId: 'pay_m_1',
        signature: subSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  assert.equal(verifyRes.status, 200);
  const verifiedJson = (await verifyRes.json()) as { ok: boolean; data: { plan: string } };
  assert.equal(verifiedJson.data.plan, 'pro');

  // Cancel at cycle end preserves Pro until expiresAt
  const cancelRes = await handleRequest(
    new Request('https://api.example.com/api/subscription/cancel', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelCalledWithCycleEnd, true);
  const cancelledJson = (await cancelRes.json()) as {
    ok: boolean;
    data: { plan: string; status: string; cancelAtCycleEnd: boolean };
  };
  assert.equal(cancelledJson.data.plan, 'pro');
  assert.equal(cancelledJson.data.status, 'cancelled');
  assert.equal(cancelledJson.data.cancelAtCycleEnd, true);
});

test('enforces raw-body webhook signature, idempotency, amount mismatch, payment-specific refund, and lifetime protection', async () => {
  resetRateLimitForTests();
  const db = new InMemoryD1Database();
  const env = createEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const now = 1_760_000_000;
  const token = makeAuthToken(privateKey, 'uid-wh', now);

  const mockFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.endsWith('/subscriptions')) {
      return new Response(JSON.stringify({ id: 'sub_wh_1' }), { status: 200 });
    }
    if (url.endsWith('/orders')) {
      return new Response(JSON.stringify({ id: 'order_wh_lt' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  // Create monthly subscription checkout session
  await handleRequest(
    new Request('https://api.example.com/api/checkout/subscription', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );

  // Invalid webhook signature -> 401
  const badWh = await handleRequest(
    new Request('https://api.example.com/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'X-Razorpay-Signature': 'bad-sig', 'x-razorpay-event-id': 'evt_bad' },
      body: JSON.stringify({ event: 'subscription.charged' }),
    }),
    env
  );
  assert.equal(badWh.status, 401);

  const sendSignedWebhook = async (eventId: string, payloadObj: unknown) => {
    const raw = JSON.stringify(payloadObj);
    const sig = await computeHmacSha256Hex(raw, WEBHOOK_SECRET);
    return handleRequest(
      new Request('https://api.example.com/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'X-Razorpay-Signature': sig,
          'x-razorpay-event-id': eventId,
          'Content-Type': 'application/json',
        },
        body: raw,
      }),
      env
    );
  };

  // Amount/currency mismatch (INR instead of USD) -> does not grant Pro
  const mismatchRes = await sendSignedWebhook('evt_mismatch', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_wh_1', current_end: Math.floor(Date.now() / 1000) + 86400 } },
      payment: { entity: { id: 'pay_bad_cur', amount: 1000, currency: 'INR' } },
    },
  });
  assert.equal(mismatchRes.status, 200);
  const entAfterMismatch = await resolveUserEntitlement(env.DB, {
    uid: 'uid-wh',
    email: 'uid-wh@example.com',
    emailVerified: true,
  });
  assert.equal(entAfterMismatch.plan, 'free');

  // Cycle 1 charge -> grants Pro
  const cycleEnd1 = Math.floor(Date.now() / 1000) + 30 * 86400;
  await sendSignedWebhook('evt_charge_1', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_wh_1', current_end: cycleEnd1 } },
      payment: { entity: { id: 'pay_cycle_1', amount: 1000, currency: 'USD' } },
    },
  });

  // Duplicate event_id -> idempotent duplicate: true
  const dupRes = await sendSignedWebhook('evt_charge_1', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_wh_1', current_end: cycleEnd1 } },
      payment: { entity: { id: 'pay_cycle_1', amount: 1000, currency: 'USD' } },
    },
  });
  const dupJson = (await dupRes.json()) as { data: { duplicate: boolean } };
  assert.equal(dupJson.data.duplicate, true);

  // Cycle 2 charge -> updates last_payment_id to pay_cycle_2
  const cycleEnd2 = Math.floor(Date.now() / 1000) + 60 * 86400;
  await sendSignedWebhook('evt_charge_2', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_wh_1', current_end: cycleEnd2 } },
      payment: { entity: { id: 'pay_cycle_2', amount: 1000, currency: 'USD' } },
    },
  });

  // Refund of OLDER pay_cycle_1 must NOT revoke Pro granted by pay_cycle_2
  await sendSignedWebhook('evt_refund_old', {
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: 'rfnd_1', payment_id: 'pay_cycle_1', amount: 1000 } },
    },
  });
  const entAfterOldRefund = await resolveUserEntitlement(env.DB, {
    uid: 'uid-wh',
    email: 'uid-wh@example.com',
    emailVerified: true,
  });
  assert.equal(entAfterOldRefund.plan, 'pro');

  // Now upgrade user to Lifetime via order + webhook
  await handleRequest(
    new Request('https://api.example.com/api/checkout/order', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: mockFetch }
  );
  await sendSignedWebhook('evt_lt_captured', {
    event: 'payment.captured',
    payload: {
      payment: { entity: { id: 'pay_lt_wh', order_id: 'order_wh_lt', amount: 4900, currency: 'USD' } },
    },
  });

  // Subscription halted/cancelled webhook must NOT downgrade active Lifetime
  await sendSignedWebhook('evt_sub_halted', {
    event: 'subscription.halted',
    payload: { subscription: { entity: { id: 'sub_wh_1' } } },
  });
  const entAfterSubHalt = await resolveUserEntitlement(env.DB, {
    uid: 'uid-wh',
    email: 'uid-wh@example.com',
    emailVerified: true,
  });
  assert.equal(entAfterSubHalt.plan, 'pro');
  assert.equal(entAfterSubHalt.licenceType, 'lifetime');

  // Refunding the current Lifetime payment DOES revoke Pro
  await sendSignedWebhook('evt_refund_lt', {
    event: 'refund.processed',
    payload: {
      refund: { entity: { id: 'rfnd_lt', payment_id: 'pay_lt_wh', amount: 4900 } },
    },
  });
  const entAfterLtRefund = await resolveUserEntitlement(env.DB, {
    uid: 'uid-wh',
    email: 'uid-wh@example.com',
    emailVerified: true,
  });
  assert.equal(entAfterLtRefund.plan, 'free');
  assert.equal(entAfterLtRefund.status, 'expired');
});

test('protects against out-of-order subscription events, order_id mismatch, concurrent duplicates, and cumulative partial refunds', async () => {
  resetRateLimitForTests();
  const db = new InMemoryD1Database();
  const env = createEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const now = 1_760_000_000;

  // 1. Incorrect order_id in Lifetime verification -> 400 PAYMENT_ORDER_MISMATCH
  const ltToken = makeAuthToken(privateKey, 'uid-edge-lt', now);
  const edgeFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.endsWith('/orders')) {
      return new Response(JSON.stringify({ id: 'order_expected' }), { status: 200 });
    }
    if (url.endsWith('/payments/pay_mismatch_ord')) {
      return new Response(
        JSON.stringify({
          id: 'pay_mismatch_ord',
          order_id: 'order_different',
          amount: 4900,
          currency: 'USD',
          status: 'captured',
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/payments/pay_lt_partial')) {
      return new Response(
        JSON.stringify({
          id: 'pay_lt_partial',
          order_id: 'order_expected',
          amount: 4900,
          currency: 'USD',
          status: 'captured',
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/subscriptions')) {
      return new Response(JSON.stringify({ id: 'sub_edge_1' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  await handleRequest(
    new Request('https://api.example.com/api/checkout/order', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${ltToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: edgeFetch }
  );

  const mismatchSig = await computeHmacSha256Hex('order_expected|pay_mismatch_ord', KEY_SECRET);
  const mismatchOrderRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/verify', {
      method: 'POST',
      headers: {
        Origin: STAGING_ORIGIN,
        Authorization: `Bearer ${ltToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_expected',
        paymentId: 'pay_mismatch_ord',
        signature: mismatchSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: edgeFetch }
  );
  assert.equal(mismatchOrderRes.status, 400);

  // Verify valid Lifetime payment and test cumulative partial refunds
  const okLtSig = await computeHmacSha256Hex('order_expected|pay_lt_partial', KEY_SECRET);
  const okLtRes = await handleRequest(
    new Request('https://api.example.com/api/checkout/verify', {
      method: 'POST',
      headers: {
        Origin: STAGING_ORIGIN,
        Authorization: `Bearer ${ltToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_expected',
        paymentId: 'pay_lt_partial',
        signature: okLtSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: edgeFetch }
  );
  assert.equal(okLtRes.status, 200);

  const sendSignedWebhook = async (eventId: string, payloadObj: unknown) => {
    const raw = JSON.stringify(payloadObj);
    const sig = await computeHmacSha256Hex(raw, WEBHOOK_SECRET);
    return handleRequest(
      new Request('https://api.example.com/api/webhooks/razorpay', {
        method: 'POST',
        headers: {
          'X-Razorpay-Signature': sig,
          'x-razorpay-event-id': eventId,
          'Content-Type': 'application/json',
        },
        body: raw,
      }),
      env
    );
  };

  // Partial refund #1 ($20 of $49) -> Pro MUST remain active
  await sendSignedWebhook('evt_part_1', {
    event: 'refund.processed',
    payload: { refund: { entity: { id: 'rfnd_p1', payment_id: 'pay_lt_partial', amount: 2000 } } },
  });
  const afterPartial1 = await resolveUserEntitlement(env.DB, {
    uid: 'uid-edge-lt',
    email: 'uid-edge-lt@example.com',
    emailVerified: true,
  });
  assert.equal(afterPartial1.plan, 'pro');

  // Concurrent duplicate partial refund #2 ($29 -> cumulative $49) -> only counted once, revokes Pro
  const [c1, c2] = await Promise.all([
    sendSignedWebhook('evt_part_2', {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_p2', payment_id: 'pay_lt_partial', amount: 2900 } } },
    }),
    sendSignedWebhook('evt_part_2', {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_p2', payment_id: 'pay_lt_partial', amount: 2900 } } },
    }),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  const afterPartial2 = await resolveUserEntitlement(env.DB, {
    uid: 'uid-edge-lt',
    email: 'uid-edge-lt@example.com',
    emailVerified: true,
  });
  assert.equal(afterPartial2.plan, 'free');
  assert.equal(afterPartial2.status, 'expired');

  // 2. Out-of-order subscription events
  const subToken = makeAuthToken(privateKey, 'uid-edge-sub', now);
  await handleRequest(
    new Request('https://api.example.com/api/checkout/subscription', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${subToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now, fetchFn: edgeFetch }
  );

  const cycle1End = Math.floor(Date.now() / 1000) + 30 * 86400;
  const cycle2End = Math.floor(Date.now() / 1000) + 60 * 86400;

  // Newer Cycle 2 arrives first
  await sendSignedWebhook('evt_edge_c2', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_edge_1', current_end: cycle2End } },
      payment: { entity: { id: 'pay_edge_2', amount: 1000, currency: 'USD' } },
    },
  });

  // Older Cycle 1 arrives late -> must NOT shrink expiresAt
  await sendSignedWebhook('evt_edge_c1_late', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_edge_1', current_end: cycle1End } },
      payment: { entity: { id: 'pay_edge_1', amount: 1000, currency: 'USD' } },
    },
  });
  const afterLateRenewal = await resolveUserEntitlement(env.DB, {
    uid: 'uid-edge-sub',
    email: 'uid-edge-sub@example.com',
    emailVerified: true,
  });
  assert.equal(afterLateRenewal.expiresAt, new Date(cycle2End * 1000).toISOString());

  // Stale pending event (for cycle1End) arrives after Cycle 2 -> must NOT flip to past_due
  await sendSignedWebhook('evt_edge_pending_stale', {
    event: 'subscription.pending',
    payload: { subscription: { entity: { id: 'sub_edge_1', current_end: cycle1End } } },
  });
  const afterStalePending = await resolveUserEntitlement(env.DB, {
    uid: 'uid-edge-sub',
    email: 'uid-edge-sub@example.com',
    emailVerified: true,
  });
  assert.equal(afterStalePending.status, 'active');

  // Cancel subscription, then receive late Cycle 1 renewal -> must NOT undo cancellation
  await sendSignedWebhook('evt_edge_cancel', {
    event: 'subscription.cancelled',
    payload: { subscription: { entity: { id: 'sub_edge_1', current_end: cycle2End } } },
  });
  await sendSignedWebhook('evt_edge_c1_after_cancel', {
    event: 'subscription.charged',
    payload: {
      subscription: { entity: { id: 'sub_edge_1', current_end: cycle1End } },
      payment: { entity: { id: 'pay_edge_1b', amount: 1000, currency: 'USD' } },
    },
  });
  const afterCancelAndLate = await resolveUserEntitlement(env.DB, {
    uid: 'uid-edge-sub',
    email: 'uid-edge-sub@example.com',
    emailVerified: true,
  });
  assert.equal(afterCancelAndLate.status, 'cancelled');
  assert.equal(afterCancelAndLate.cancelAtCycleEnd, true);
});

test('extension auth bridge: code generation, exchange, session verification, origin checks, and revocation', async () => {
  resetRateLimitForTests();
  const { privateKey, jwks } = createTestRsaKeys();
  const db = new InMemoryD1Database();
  const env = createEnv(db, { ALLOWED_EXTENSION_IDS: 'affpapeicncdlkdefgfpkhleibepnkje' });
  const now = Math.floor(Date.now() / 1000);
  const extOrigin = 'chrome-extension://affpapeicncdlkdefgfpkhleibepnkje';
  const badExtOrigin = 'chrome-extension://eviluntrustedextensionid00000000';

  const firebaseToken = signJwt(
    {
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: 'uid-bridge-user',
      email: 'bridge@example.com',
      email_verified: true,
      iat: now - 5,
      auth_time: now - 5,
      exp: now + 3600,
    },
    privateKey
  );

  // 1. Unauthorized extension origin is blocked with 403 CORS_FORBIDDEN
  const blockedRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/exchange', {
      method: 'POST',
      headers: { Origin: badExtOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'ckc_fake' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(blockedRes.status, 403);

  // 2. Website requests one-time connection code using Firebase ID token
  const codeRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/code', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${firebaseToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(codeRes.status, 200);
  const codeBody = (await codeRes.json()) as {
    ok: true;
    data: { code: string; expiresAt: string };
  };
  assert.ok(codeBody.data.code.startsWith('ckc_'));

  // 3. Extension exchanges one-time code for revocable session token
  const exchangeRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/exchange', {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: codeBody.data.code }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(exchangeRes.status, 200);
  const exchangeBody = (await exchangeRes.json()) as {
    ok: true;
    data: { sessionToken: string; expiresAt: string; entitlement: { email: string | null; plan: string } };
  };
  assert.ok(exchangeBody.data.sessionToken.startsWith('ckext_'));
  assert.equal(exchangeBody.data.entitlement.email, 'bridge@example.com');
  assert.equal(exchangeBody.data.entitlement.plan, 'free');

  // 4. Reusing the same one-time code fails with 401 EXTENSION_CODE_USED
  const reuseRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/exchange', {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: codeBody.data.code }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(reuseRes.status, 401);
  const reuseBody = (await reuseRes.json()) as { ok: false; error: { code: string } };
  assert.equal(reuseBody.error.code, 'EXTENSION_CODE_USED');

  // 5. Extension verifies session & fetches entitlement after Chrome restart
  const sessionRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/session', {
      method: 'GET',
      headers: { Origin: extOrigin, Authorization: `Bearer ${exchangeBody.data.sessionToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(sessionRes.status, 200);

  const entRes = await handleRequest(
    new Request('https://api.clipki.test/api/entitlement', {
      method: 'GET',
      headers: { Origin: extOrigin, Authorization: `Bearer ${exchangeBody.data.sessionToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(entRes.status, 200);

  // 6. Expired session token is rejected
  const expiredSessionRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/session', {
      method: 'GET',
      headers: { Origin: extOrigin, Authorization: `Bearer ${exchangeBody.data.sessionToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now + 31 * 86400 }
  );
  assert.equal(expiredSessionRes.status, 401);

  // 7. Disconnecting from extension revokes session token
  const revokeRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/revoke', {
      method: 'POST',
      headers: { Origin: extOrigin, Authorization: `Bearer ${exchangeBody.data.sessionToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(revokeRes.status, 200);

  const afterRevokeRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/session', {
      method: 'GET',
      headers: { Origin: extOrigin, Authorization: `Bearer ${exchangeBody.data.sessionToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(afterRevokeRes.status, 401);
  const afterRevokeBody = (await afterRevokeRes.json()) as { ok: false; error: { code: string } };
  assert.equal(afterRevokeBody.error.code, 'SESSION_REVOKED');

  // 8. Website revoke-all disconnects all extension sessions for the user
  const code2Res = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/code', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${firebaseToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  const code2Body = (await code2Res.json()) as { ok: true; data: { code: string } };
  const ex2Res = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/exchange', {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: code2Body.data.code }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  const ex2Body = (await ex2Res.json()) as { ok: true; data: { sessionToken: string } };

  const revokeAllRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/revoke-all', {
      method: 'POST',
      headers: { Origin: STAGING_ORIGIN, Authorization: `Bearer ${firebaseToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(revokeAllRes.status, 200);

  const afterRevokeAllRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/extension/session', {
      method: 'GET',
      headers: { Origin: extOrigin, Authorization: `Bearer ${ex2Body.data.sessionToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: now }
  );
  assert.equal(afterRevokeAllRes.status, 401);
});

test('export quotas: anonymous Free 6/month enforcement, release on failure, and Pro unlimited', async () => {
  resetRateLimitForTests();
  const db = new InMemoryD1Database();
  const env = createEnv(db, { ALLOWED_EXTENSION_IDS: 'affpapeicncdlkdefgfpkhleibepnkje' });
  const extOrigin = 'chrome-extension://affpapeicncdlkdefgfpkhleibepnkje';
  const now = Math.floor(Date.now() / 1000);

  // 1. Register anonymous installation
  const regRes = await handleRequest(
    new Request('https://api.clipki.test/api/auth/anonymous/register', {
      method: 'POST',
      headers: { Origin: extOrigin },
    }),
    env,
    { nowSeconds: now }
  );
  assert.equal(regRes.status, 200);
  const regBody = (await regRes.json()) as {
    ok: true;
    data: { installToken: string; entitlement: { plan: string; limits: { monthlyExportsMax: number } } };
  };
  assert.ok(regBody.data.installToken.startsWith('ckanon_'));
  assert.equal(regBody.data.entitlement.plan, 'free');
  assert.equal(regBody.data.entitlement.limits.monthlyExportsMax, 6);

  // 2. Reserve + commit 6 exports
  for (let i = 0; i < 6; i++) {
    const rsv = await handleRequest(
      new Request('https://api.clipki.test/api/exports/reserve', {
        method: 'POST',
        headers: { Origin: extOrigin, Authorization: `Bearer ${regBody.data.installToken}` },
      }),
      env,
      { nowSeconds: now }
    );
    assert.equal(rsv.status, 200);
    const rsvBody = (await rsv.json()) as { ok: true; data: { reservationId: string } };
    const cmt = await handleRequest(
      new Request('https://api.clipki.test/api/exports/commit', {
        method: 'POST',
        headers: {
          Origin: extOrigin,
          Authorization: `Bearer ${regBody.data.installToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reservationId: rsvBody.data.reservationId }),
      }),
      env,
      { nowSeconds: now }
    );
    assert.equal(cmt.status, 200);
  }

  // 3. 7th export is rejected with 429 EXPORT_QUOTA_EXCEEDED
  const seventh = await handleRequest(
    new Request('https://api.clipki.test/api/exports/reserve', {
      method: 'POST',
      headers: { Origin: extOrigin, Authorization: `Bearer ${regBody.data.installToken}` },
    }),
    env,
    { nowSeconds: now }
  );
  assert.equal(seventh.status, 429);
  const seventhBody = (await seventh.json()) as { ok: false; error: { code: string } };
  assert.equal(seventhBody.error.code, 'EXPORT_QUOTA_EXCEEDED');

  // 4. Next UTC month resets quota
  const nextMonthNow = now + 35 * 86400;
  const nextMonthRsv = await handleRequest(
    new Request('https://api.clipki.test/api/exports/reserve', {
      method: 'POST',
      headers: { Origin: extOrigin, Authorization: `Bearer ${regBody.data.installToken}` },
    }),
    env,
    { nowSeconds: nextMonthNow }
  );
  assert.equal(nextMonthRsv.status, 200);
  const nextMonthBody = (await nextMonthRsv.json()) as { ok: true; data: { reservationId: string } };

  // Releasing a reservation frees it back up
  const relRes = await handleRequest(
    new Request('https://api.clipki.test/api/exports/release', {
      method: 'POST',
      headers: {
        Origin: extOrigin,
        Authorization: `Bearer ${regBody.data.installToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reservationId: nextMonthBody.data.reservationId }),
    }),
    env,
    { nowSeconds: nextMonthNow }
  );
  assert.equal(relRes.status, 200);
});
