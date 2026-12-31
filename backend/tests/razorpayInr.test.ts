import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  BillingCustomerRow,
  SubscriptionRecordRow,
} from '../src/billing/types.js';
import { handleRequest, resetRateLimitForTests } from '../src/index.js';
import { computeHmacSha256Hex, FetchLike } from '../src/razorpay.js';
import {
  CheckoutSessionRow,
  EntitlementRow,
  Env,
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
      keys: [{ ...jwk, kid: 'test-kid-rzp3', alg: 'RS256', use: 'sig' }],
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
  privateKey: crypto.KeyObject
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-kid-rzp3' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey);
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

function makeAuthToken(privateKey: crypto.KeyObject, uid: string, email: string, nowSec: number): string {
  return signJwt(
    {
      iss: 'https://securetoken.google.com/clipki-test',
      aud: 'clipki-test',
      sub: uid,
      email,
      email_verified: true,
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
    },
    privateKey
  );
}

class Phase3TestDb {
  public users = new Map<string, UserRow>();
  public entitlements = new Map<string, EntitlementRow>();
  public billingCustomers = new Map<string, BillingCustomerRow>();
  public subscriptions = new Map<string, SubscriptionRecordRow>();
  public checkoutSessions = new Map<
    string,
    CheckoutSessionRow & {
      provider?: string;
      market?: string;
      provider_price_id?: string | null;
      billing_country?: string | null;
      ip_country?: string | null;
      country_mismatch?: number;
      idempotency_key?: string | null;
    }
  >();
  public payments = new Map<string, PaymentRow>();
  public webhookEvents = new Map<string, { event_id: string; event_type: string; processed_at: string }>();

  prepare(query: string) {
    const self = this;
    let boundArgs: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) {
        boundArgs = args;
        return stmt;
      },
      _sql: query,
      _args: () => boundArgs,
      async first<T>() {
        const q = query.replace(/\s+/g, ' ').trim();
        if (q.startsWith('SELECT 1 AS ok')) return { ok: 1 } as T;
        if (q.includes('FROM users WHERE auth_provider_uid = ?')) {
          const uid = String(boundArgs[0]);
          for (const u of self.users.values()) {
            if (u.auth_provider_uid === uid) return u as T;
          }
          return null;
        }
        if (q.includes('FROM entitlements WHERE user_id = ?')) {
          return (self.entitlements.get(String(boundArgs[0])) ?? null) as T | null;
        }
        if (q.includes('FROM entitlements WHERE provider_reference = ?')) {
          const ref = String(boundArgs[0]);
          for (const e of self.entitlements.values()) {
            if (e.provider_reference === ref) return e as T;
          }
          return null;
        }
        if (q.includes('FROM billing_customers WHERE user_id = ?')) {
          return (self.billingCustomers.get(String(boundArgs[0])) ?? null) as T | null;
        }
        if (q.includes('FROM checkout_sessions WHERE idempotency_key = ?')) {
          const key = String(boundArgs[0]);
          for (const cs of self.checkoutSessions.values()) {
            if (cs.idempotency_key === key) return cs as T;
          }
          return null;
        }
        if (q.includes('FROM checkout_sessions WHERE provider_reference = ?')) {
          const ref = String(boundArgs[0]);
          for (const cs of self.checkoutSessions.values()) {
            if (cs.provider_reference === ref) return cs as T;
          }
          return null;
        }
        if (q.includes('FROM subscriptions WHERE user_id = ?')) {
          const uid = String(boundArgs[0]);
          const rows = [...self.subscriptions.values()]
            .filter((s) => s.user_id === uid)
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
          return (rows[0] ?? null) as T | null;
        }
        if (q.includes('FROM payments WHERE provider_payment_id = ?')) {
          const pid = String(boundArgs[0]);
          for (const p of self.payments.values()) {
            if (p.provider_payment_id === pid) return p as T;
          }
          return null;
        }
        if (q.includes('FROM webhook_events WHERE event_id = ?')) {
          return (self.webhookEvents.get(String(boundArgs[0])) ?? null) as T | null;
        }
        if (q.includes('FROM usage WHERE user_id = ?')) return null;
        return null;
      },
      async run() {
        self.execSql(query, boundArgs);
        return { meta: { changes: 1 } };
      },
    };
    return stmt;
  }

  async batch(stmts: Array<{ _sql: string; _args: () => unknown[] }>) {
    for (const s of stmts) {
      this.execSql(s._sql, s._args());
    }
    return [];
  }

  private execSql(query: string, args: unknown[]) {
    const q = query.replace(/\s+/g, ' ').trim();
    if (q.startsWith('INSERT OR IGNORE INTO users')) {
      const [id, auth_provider_uid, email, created_at] = args as string[];
      if (![...this.users.values()].some((u) => u.auth_provider_uid === auth_provider_uid)) {
        this.users.set(id, { id, auth_provider_uid, email: email ?? null, created_at });
      }
    } else if (q.startsWith('INSERT OR IGNORE INTO entitlements')) {
      const [id, user_id, starts_at, updated_at] = args as string[];
      if (!this.entitlements.has(user_id)) {
        this.entitlements.set(user_id, {
          id,
          user_id,
          plan: 'free',
          licence_type: 'none',
          status: 'active',
          starts_at,
          expires_at: null,
          provider: null,
          provider_reference: null,
          cancel_at_cycle_end: 0,
          last_payment_id: null,
          updated_at,
        });
      }
    } else if (q.startsWith('INSERT INTO billing_customers')) {
      const [user_id, declared_country, mismatch, updated_at] = args as [
        string,
        string,
        number,
        string,
      ];
      const prev = this.billingCustomers.get(user_id);
      this.billingCustomers.set(user_id, {
        user_id,
        declared_country,
        verified_country: prev?.verified_country ?? null,
        razorpay_customer_id: prev?.razorpay_customer_id ?? null,
        dodo_customer_id: prev?.dodo_customer_id ?? null,
        country_mismatch_flag: mismatch === 1 ? 1 : prev?.country_mismatch_flag ?? 0,
        updated_at,
      });
    } else if (q.startsWith('UPDATE billing_customers SET verified_country')) {
      const [updated_at, user_id] = args as [string, string];
      const prev = this.billingCustomers.get(user_id);
      if (prev) {
        prev.verified_country = 'IN';
        prev.updated_at = updated_at;
      }
    } else if (q.startsWith('INSERT INTO checkout_sessions')) {
      const [
        id,
        user_id,
        plan_type,
        provider_reference,
        provider_price_id,
        expected_amount,
        ip_country,
        idempotency_key,
        expires_at,
        created_at,
      ] = args as [
        string,
        string,
        'monthly' | 'yearly' | 'lifetime',
        string,
        string | null,
        number,
        string | null,
        string | null,
        string,
        string,
      ];
      if (q.includes("'razorpay', 'IN'")) {
        this.checkoutSessions.set(id, {
          id,
          user_id,
          plan_type,
          provider: 'razorpay',
          market: 'IN',
          provider_reference,
          provider_price_id,
          expected_amount,
          expected_currency: 'INR',
          billing_country: 'IN',
          ip_country,
          country_mismatch: 0,
          idempotency_key,
          status: 'created',
          expires_at,
          created_at,
        });
      } else {
        const [sid, uid, ptype, prov, mkt, pref, eamt, ecur, bcntry, ip, mm, ikey, exp, cat] = args;
        this.checkoutSessions.set(String(sid), {
          id: String(sid),
          user_id: String(uid),
          plan_type: ptype as 'monthly' | 'yearly' | 'lifetime',
          provider: String(prov),
          market: String(mkt),
          provider_reference: String(pref),
          expected_amount: Number(eamt),
          expected_currency: String(ecur),
          billing_country: bcntry ? String(bcntry) : null,
          ip_country: ip ? String(ip) : null,
          country_mismatch: Number(mm),
          idempotency_key: ikey ? String(ikey) : null,
          status: 'created',
          expires_at: exp ? String(exp) : null,
          created_at: String(cat),
        });
      }
    } else if (q.startsWith("UPDATE checkout_sessions SET status = 'completed'")) {
      const id = String(args[0]);
      const cs = this.checkoutSessions.get(id);
      if (cs) cs.status = 'completed';
    } else if (q.startsWith('INSERT OR IGNORE INTO payments')) {
      const [id, user_id, provider_payment_id, provider_order_or_subscription_id, amount] = args;
      const exists = [...this.payments.values()].some(
        (p) => p.provider_payment_id === String(provider_payment_id)
      );
      if (!exists) {
        if (q.includes("'v2.checkout.verify'")) {
          const plan_type = args[5] as 'monthly' | 'yearly' | 'lifetime';
          const created_at = String(args[6]);
          this.payments.set(String(id), {
            id: String(id),
            user_id: String(user_id),
            provider: 'razorpay',
            provider_payment_id: String(provider_payment_id),
            provider_order_or_subscription_id: String(provider_order_or_subscription_id),
            amount: Number(amount),
            currency: 'INR',
            status: 'captured',
            plan_type,
            refunded_amount: 0,
            event_reference: 'v2.checkout.verify',
            created_at,
          });
        } else {
          // webhook insert
          const [, uid, pid, ref, amt, cur, plan_type, event_ref, created_at] = args;
          this.payments.set(String(id), {
            id: String(id),
            user_id: String(uid),
            provider: 'razorpay',
            provider_payment_id: String(pid),
            provider_order_or_subscription_id: String(ref),
            amount: Number(amt),
            currency: String(cur),
            status: q.includes("'failed'") ? 'failed' : 'captured',
            plan_type: plan_type as 'monthly' | 'yearly' | 'lifetime',
            refunded_amount: 0,
            event_reference: String(event_ref),
            created_at: String(created_at),
          });
        }
      }
    } else if (q.startsWith('INSERT INTO subscriptions')) {
      const [
        id,
        user_id,
        provider_subscription_id,
        plan_type,
        amount_minor,
        current_period_start,
        current_period_end,
        last_payment_id,
        created_at,
        updated_at,
      ] = args as [
        string,
        string,
        string,
        'monthly' | 'yearly',
        number,
        string,
        string,
        string,
        string,
        string,
      ];
      this.subscriptions.set(provider_subscription_id, {
        id,
        user_id,
        provider: 'razorpay',
        provider_subscription_id,
        plan_type,
        market: 'IN',
        currency: 'INR',
        amount_minor,
        status: 'active',
        cancel_at_cycle_end: 0,
        current_period_start,
        current_period_end,
        last_payment_id,
        created_at,
        updated_at,
      });
    } else if (q.startsWith("UPDATE subscriptions SET status = 'cancelled'")) {
      const [updated_at, user_id, subId] = args as [string, string, string];
      const sub = this.subscriptions.get(subId);
      if (sub && sub.user_id === user_id) {
        sub.status = 'cancelled';
        sub.cancel_at_cycle_end = 1;
        sub.updated_at = updated_at;
      }
    } else if (q.includes("SET plan = 'pro', licence_type = 'lifetime'")) {
      const [starts_at, provider_reference, last_payment_id, updated_at, user_id] = args as string[];
      const ent = this.entitlements.get(user_id);
      if (ent) {
        ent.plan = 'pro';
        ent.licence_type = 'lifetime';
        ent.status = 'active';
        ent.starts_at = starts_at;
        ent.expires_at = null;
        ent.provider = 'razorpay';
        ent.provider_reference = provider_reference;
        ent.cancel_at_cycle_end = 0;
        ent.last_payment_id = last_payment_id;
        ent.updated_at = updated_at;
      }
    } else if (q.includes("SET plan = 'pro', licence_type = ?, status = 'active'")) {
      const [lt1, , , startsFallback, expires_at, provider_reference, last_payment_id, updated_at, user_id] =
        args as string[];
      const ent = this.entitlements.get(user_id);
      if (ent) {
        ent.plan = 'pro';
        ent.licence_type = lt1 as 'monthly' | 'yearly';
        ent.status = 'active';
        ent.starts_at = ent.starts_at || startsFallback;
        ent.expires_at = expires_at;
        ent.provider = 'razorpay';
        ent.provider_reference = provider_reference;
        ent.cancel_at_cycle_end = 0;
        ent.last_payment_id = last_payment_id;
        ent.updated_at = updated_at;
      }
    } else if (q.startsWith("UPDATE entitlements SET status = 'cancelled'")) {
      const [updated_at, user_id] = args as [string, string];
      const ent = this.entitlements.get(user_id);
      if (ent && (ent.licence_type === 'monthly' || ent.licence_type === 'yearly')) {
        ent.status = 'cancelled';
        ent.cancel_at_cycle_end = 1;
        ent.updated_at = updated_at;
      }
    } else if (q.startsWith("UPDATE entitlements SET plan = 'free', status = 'expired'")) {
      const [updated_at, user_id, prov_ref, last_pay_id] = args as string[];
      const ent = this.entitlements.get(user_id);
      if (ent && ent.provider_reference === prov_ref && ent.last_payment_id === last_pay_id) {
        ent.plan = 'free';
        ent.status = 'expired';
        ent.cancel_at_cycle_end = 0;
        ent.updated_at = updated_at;
      }
    } else if (q.startsWith('UPDATE payments SET status = ?, refunded_amount = ?')) {
      const [status, refunded_amount, id] = args as [string, number, string];
      const pay = this.payments.get(id);
      if (pay) {
        pay.status = status;
        pay.refunded_amount = refunded_amount;
      }
    } else if (q.startsWith('INSERT INTO webhook_events')) {
      const [event_id, event_type, processed_at] = args as string[];
      if (this.webhookEvents.has(event_id)) {
        throw new Error('UNIQUE constraint failed: webhook_events.event_id');
      }
      this.webhookEvents.set(event_id, { event_id, event_type, processed_at });
    }
  }
}

function makeTestEnv(db: Phase3TestDb, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: 'clipki-test',
    ALLOWED_ORIGINS: 'https://clipki.sahiluxd.com',
    RAZORPAY_KEY_ID: 'rzp_test_mockkey123',
    RAZORPAY_KEY_SECRET: 'test_secret_abc',
    RAZORPAY_WEBHOOK_SECRET: 'whsec_test_xyz',
    RAZORPAY_INR_MONTHLY_PLAN_ID: 'plan_inr_monthly_299',
    RAZORPAY_INR_YEARLY_PLAN_ID: 'plan_inr_yearly_1999',
    DODO_ENABLED: 'false',
    ...overrides,
  };
}

test('Phase 3 safety guards: rejects live keys, production env, and missing INR plan IDs', async () => {
  resetRateLimitForTests();
  const db = new Phase3TestDb();
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);
  const token = makeAuthToken(privateKey, 'uid_guard', 'guard@clipki.test', nowSec);

  // Live key MUST fail safely
  const liveRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'IN' }),
    }),
    makeTestEnv(db, { RAZORPAY_KEY_ID: 'rzp_live_forbidden' }),
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(liveRes.status, 503);
  const liveBody = (await liveRes.json()) as { error: { code: string } };
  assert.equal(liveBody.error.code, 'RAZORPAY_LIVE_MODE_FORBIDDEN');

  // Production env MUST fail safely
  const prodRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'IN' }),
    }),
    makeTestEnv(db, { ENVIRONMENT: 'production' }),
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(prodRes.status, 503);
  const prodBody = (await prodRes.json()) as { error: { code: string } };
  assert.equal(prodBody.error.code, 'PRODUCTION_CHECKOUT_DISABLED');

  // Missing INR monthly plan ID -> 503 PLAN_NOT_CONFIGURED
  const noPlanRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'monthly', declaredCountry: 'IN' }),
    }),
    makeTestEnv(db, { RAZORPAY_INR_MONTHLY_PLAN_ID: '' }),
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(noPlanRes.status, 503);
  const noPlanBody = (await noPlanRes.json()) as { error: { code: string } };
  assert.equal(noPlanBody.error.code, 'PLAN_NOT_CONFIGURED');
});

test('Phase 3 INR Lifetime checkout: order creation, idempotency, bad signature, wrong amount, valid verify, and refund', async () => {
  resetRateLimitForTests();
  const db = new Phase3TestDb();
  const env = makeTestEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);
  const token = makeAuthToken(privateKey, 'uid_in_lt', 'india_lt@clipki.test', nowSec);

  let orderCalls = 0;
  let paymentMock: Record<string, unknown> = {
    id: 'pay_in_lt_1',
    order_id: 'order_in_lt_1',
    amount: 399900,
    currency: 'INR',
    status: 'captured',
  };

  const mockFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.endsWith('/orders')) {
      orderCalls += 1;
      return new Response(
        JSON.stringify({ id: 'order_in_lt_1', amount: 399900, currency: 'INR' }),
        { status: 200 }
      );
    }
    if (url.includes('/payments/pay_in_lt_1')) {
      return new Response(JSON.stringify(paymentMock), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { description: 'unexpected' } }), { status: 404 });
  };

  // 1. Create INR Lifetime checkout with idempotency key
  const createRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        declaredCountry: 'IN',
        idempotencyKey: 'idem_lt_001',
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(createRes.status, 200);
  const created = (await createRes.json()) as {
    ok: true;
    data: {
      checkoutEnabled: boolean;
      providerMode: string;
      orderId: string;
      amountMinor: number;
      currency: string;
      offerLabel: string;
    };
  };
  assert.equal(created.data.checkoutEnabled, true);
  assert.equal(created.data.providerMode, 'test_mode');
  assert.equal(created.data.orderId, 'order_in_lt_1');
  assert.equal(created.data.amountMinor, 399900);
  assert.equal(created.data.currency, 'INR');
  assert.equal(created.data.offerLabel, 'Launch Offer');
  assert.equal(orderCalls, 1);

  // 2. Duplicate retry with same idempotencyKey reuses session without creating new order
  const retryRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        declaredCountry: 'IN',
        idempotencyKey: 'idem_lt_001',
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(retryRes.status, 200);
  assert.equal(orderCalls, 1);

  // 3. Invalid signature rejected
  const badSigRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_in_lt_1',
        paymentId: 'pay_in_lt_1',
        signature: 'deadbeef',
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(badSigRes.status, 400);

  // 4. Wrong currency/amount rejected even with valid signature
  const validSig = await computeHmacSha256Hex('order_in_lt_1|pay_in_lt_1', env.RAZORPAY_KEY_SECRET!);
  paymentMock = {
    id: 'pay_in_lt_1',
    order_id: 'order_in_lt_1',
    amount: 100,
    currency: 'USD',
    status: 'captured',
  };
  const badAmtRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_in_lt_1',
        paymentId: 'pay_in_lt_1',
        signature: validSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(badAmtRes.status, 400);

  // 5. Valid capture activates Lifetime Pro and marks billing_customers.verified_country = 'IN'
  paymentMock = {
    id: 'pay_in_lt_1',
    order_id: 'order_in_lt_1',
    amount: 399900,
    currency: 'INR',
    status: 'captured',
  };
  const okRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'lifetime',
        orderId: 'order_in_lt_1',
        paymentId: 'pay_in_lt_1',
        signature: validSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as {
    ok: true;
    data: { plan: string; licenceType: string; status: string; expiresAt: string | null };
  };
  assert.equal(okBody.data.plan, 'pro');
  assert.equal(okBody.data.licenceType, 'lifetime');
  assert.equal(okBody.data.status, 'active');
  assert.equal(okBody.data.expiresAt, null);

  // 6. Lifetime user cannot accidentally buy recurring subscription -> 409
  const dupSubRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'monthly', declaredCountry: 'IN' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(dupSubRes.status, 409);

  // 7. Full refund webhook revokes matching Lifetime entitlement
  const refundPayload = JSON.stringify({
    event: 'refund.processed',
    payload: {
      refund: {
        entity: {
          id: 'rfnd_in_1',
          payment_id: 'pay_in_lt_1',
          amount: 399900,
        },
      },
    },
  });
  const refundSig = await computeHmacSha256Hex(refundPayload, env.RAZORPAY_WEBHOOK_SECRET!);
  const refundRes = await handleRequest(
    new Request('https://api.example.com/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': refundSig,
        'x-razorpay-event-id': 'evt_rfnd_in_1',
      },
      body: refundPayload,
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(refundRes.status, 200);

  // Duplicate webhook is safely ignored
  const dupWhRes = await handleRequest(
    new Request('https://api.example.com/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': refundSig,
        'x-razorpay-event-id': 'evt_rfnd_in_1',
      },
      body: refundPayload,
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  const dupWhBody = (await dupWhRes.json()) as { data: { duplicate: boolean } };
  assert.equal(dupWhBody.data.duplicate, true);
});

test('Phase 3 INR Monthly & Yearly subscriptions: plan check, auth-only webhook ignored, verify, cancel-at-cycle-end retains access', async () => {
  resetRateLimitForTests();
  const db = new Phase3TestDb();
  const env = makeTestEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);
  const token = makeAuthToken(privateKey, 'uid_in_sub', 'india_sub@clipki.test', nowSec);

  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    if (url.includes('/plans/plan_inr_monthly_299')) {
      return new Response(
        JSON.stringify({ id: 'plan_inr_monthly_299', period: 'monthly', item: { amount: 29900, currency: 'INR' } }),
        { status: 200 }
      );
    }
    if (url.includes('/plans/plan_inr_yearly_1999')) {
      return new Response(
        JSON.stringify({ id: 'plan_inr_yearly_1999', period: 'yearly', item: { amount: 199900, currency: 'INR' } }),
        { status: 200 }
      );
    }
    if (url.endsWith('/subscriptions')) {
      const body = JSON.parse(String(init?.body || '{}')) as { plan_id?: string };
      return new Response(
        JSON.stringify({ id: body.plan_id === 'plan_inr_yearly_1999' ? 'sub_in_yr_1' : 'sub_in_mo_1' }),
        { status: 200 }
      );
    }
    if (url.includes('/payments/pay_in_mo_1')) {
      return new Response(
        JSON.stringify({ id: 'pay_in_mo_1', amount: 29900, currency: 'INR', status: 'captured' }),
        { status: 200 }
      );
    }
    if (url.includes('/subscriptions/sub_in_mo_1/cancel')) {
      return new Response(JSON.stringify({ id: 'sub_in_mo_1', status: 'cancelled' }), { status: 200 });
    }
    if (url.includes('/subscriptions/sub_in_mo_1')) {
      return new Response(
        JSON.stringify({
          id: 'sub_in_mo_1',
          status: 'active',
          current_start: nowSec,
          current_end: nowSec + 30 * 86400,
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: { description: 'unexpected' } }), { status: 404 });
  };

  // 1. Create Monthly INR subscription
  const moRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'monthly', declaredCountry: 'IN' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(moRes.status, 200);
  const moBody = (await moRes.json()) as {
    data: { subscriptionId: string; amountMinor: number; currency: string };
  };
  assert.equal(moBody.data.subscriptionId, 'sub_in_mo_1');
  assert.equal(moBody.data.amountMinor, 29900);
  assert.equal(moBody.data.currency, 'INR');

  // 2. subscription.authenticated webhook alone must NOT grant Pro access
  const authWhPayload = JSON.stringify({
    event: 'subscription.authenticated',
    payload: { subscription: { entity: { id: 'sub_in_mo_1' } } },
  });
  const authWhSig = await computeHmacSha256Hex(authWhPayload, env.RAZORPAY_WEBHOOK_SECRET!);
  const authWhRes = await handleRequest(
    new Request('https://api.example.com/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Razorpay-Signature': authWhSig,
        'x-razorpay-event-id': 'evt_auth_mo_1',
      },
      body: authWhPayload,
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(authWhRes.status, 200);

  const entBeforeVerify = await handleRequest(
    new Request('https://api.example.com/api/entitlement', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  const entBeforeBody = (await entBeforeVerify.json()) as { data: { plan: string } };
  assert.equal(entBeforeBody.data.plan, 'free');

  // 3. Verify monthly payment activates Pro Monthly and writes subscriptions row
  const moSig = await computeHmacSha256Hex('pay_in_mo_1|sub_in_mo_1', env.RAZORPAY_KEY_SECRET!);
  const verifyRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/verify', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        planType: 'monthly',
        subscriptionId: 'sub_in_mo_1',
        paymentId: 'pay_in_mo_1',
        signature: moSig,
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(verifyRes.status, 200);
  const verifyBody = (await verifyRes.json()) as {
    data: { plan: string; licenceType: string; status: string };
  };
  assert.equal(verifyBody.data.plan, 'pro');
  assert.equal(verifyBody.data.licenceType, 'monthly');
  assert.equal(verifyBody.data.status, 'active');
  assert.equal(db.subscriptions.get('sub_in_mo_1')?.currency, 'INR');

  // 4. Cancel at cycle end RETAINS Pro access through paid period
  const cancelRes = await handleRequest(
    new Request('https://api.example.com/api/v2/subscription/cancel', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(cancelRes.status, 200);
  const cancelBody = (await cancelRes.json()) as {
    data: { plan: string; status: string; cancelAtCycleEnd: boolean };
  };
  assert.equal(cancelBody.data.plan, 'pro');
  assert.equal(cancelBody.data.status, 'cancelled');
  assert.equal(cancelBody.data.cancelAtCycleEnd, true);

  // 5. Yearly INR checkout works for a separate user
  const yrToken = makeAuthToken(privateKey, 'uid_in_yr', 'india_yr@clipki.test', nowSec);
  const yrRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${yrToken}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'yearly', declaredCountry: 'IN' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(yrRes.status, 200);
  const yrBody = (await yrRes.json()) as {
    data: { subscriptionId: string; amountMinor: number; currency: string };
  };
  assert.equal(yrBody.data.subscriptionId, 'sub_in_yr_1');
  assert.equal(yrBody.data.amountMinor, 199900);
  assert.equal(yrBody.data.currency, 'INR');
});
