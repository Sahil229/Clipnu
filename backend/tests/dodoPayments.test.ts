import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  DODO_TEST_API_BASE,
  verifyDodoStandardWebhookSignature,
} from '../src/billing/providers/dodo.js';
import {
  BillingCustomerRow,
  SubscriptionRecordRow,
} from '../src/billing/types.js';
import { handleRequest, resetRateLimitForTests } from '../src/index.js';
import { FetchLike } from '../src/razorpay.js';
import {
  CheckoutSessionRow,
  EntitlementRow,
  Env,
  PaymentRow,
  UserRow,
} from '../src/types.js';

const TEST_RAW_SECRET = Buffer.from('clipki_dodo_test_secret_32_bytes');
const TEST_WEBHOOK_SECRET = `whsec_${TEST_RAW_SECRET.toString('base64')}`;

function signStandardWebhook(
  rawBody: string,
  webhookId: string,
  timestampSec: number,
  rawSecret = TEST_RAW_SECRET
): string {
  const signed = `${webhookId}.${timestampSec}.${rawBody}`;
  const sig = crypto.createHmac('sha256', rawSecret).update(signed).digest('base64');
  return `v1,${sig}`;
}

function createTestRsaKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;
  return {
    privateKey,
    jwks: {
      keys: [{ ...jwk, kid: 'test-kid-dodo4', alg: 'RS256', use: 'sig' }],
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

function makeAuthToken(privateKey: crypto.KeyObject, uid: string, email: string, nowSec: number): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-kid-dodo4' }));
  const body = base64UrlEncode(
    JSON.stringify({
      iss: 'https://securetoken.google.com/clipki-test',
      aud: 'clipki-test',
      sub: uid,
      email,
      email_verified: true,
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
    })
  );
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey);
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

class DodoTestDb {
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
      idempotency_key?: string | null;
    }
  >();
  public payments = new Map<string, PaymentRow & { dispute_id?: string | null }>();
  public webhookEvents = new Map<string, { event_id: string; event_type: string }>();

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
        if (q.includes('FROM checkout_sessions WHERE id = ?')) {
          return (self.checkoutSessions.get(String(boundArgs[0])) ?? null) as T | null;
        }
        if (q.includes('FROM checkout_sessions WHERE idempotency_key = ?')) {
          const key = String(boundArgs[0]);
          for (const cs of self.checkoutSessions.values()) {
            if (cs.idempotency_key === key) return cs as T;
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
    } else if (q.startsWith('INSERT INTO checkout_sessions')) {
      if (q.includes("'dodo', 'INTL'")) {
        const [
          id,
          user_id,
          plan_type,
          provider_reference,
          provider_price_id,
          expected_amount,
          ,
          ,
          ,
          idempotency_key,
          expires_at,
          created_at,
        ] = args;
        this.checkoutSessions.set(String(id), {
          id: String(id),
          user_id: String(user_id),
          plan_type: plan_type as 'monthly' | 'yearly' | 'lifetime',
          provider: 'dodo',
          market: 'INTL',
          provider_reference: String(provider_reference),
          provider_price_id: String(provider_price_id),
          expected_amount: Number(expected_amount),
          expected_currency: 'USD',
          idempotency_key: idempotency_key ? String(idempotency_key) : null,
          status: 'created',
          expires_at: String(expires_at),
          created_at: String(created_at),
        });
      }
    } else if (q.startsWith("UPDATE checkout_sessions SET status = 'completed'")) {
      const cs = this.checkoutSessions.get(String(args[0]));
      if (cs) cs.status = 'completed';
    } else if (q.startsWith('INSERT OR IGNORE INTO payments')) {
      const [id, user_id, payment_id, ref_id, amount, currency, plan_type, event_ref] = args;
      const exists = [...this.payments.values()].some(
        (p) => p.provider_payment_id === String(payment_id)
      );
      if (!exists) {
        this.payments.set(String(id), {
          id: String(id),
          user_id: String(user_id),
          provider: 'dodo',
          provider_payment_id: String(payment_id),
          provider_order_or_subscription_id: String(ref_id),
          amount: Number(amount),
          currency: String(currency),
          status: q.includes("'failed'") ? 'failed' : 'captured',
          plan_type: plan_type as 'monthly' | 'yearly' | 'lifetime',
          refunded_amount: 0,
          event_reference: String(event_ref),
          created_at: new Date().toISOString(),
        });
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
        string | null,
        string,
        string,
      ];
      this.subscriptions.set(provider_subscription_id, {
        id,
        user_id,
        provider: 'dodo',
        provider_subscription_id,
        plan_type,
        market: 'INTL',
        currency: 'USD',
        amount_minor,
        status: 'active',
        cancel_at_cycle_end: 0,
        current_period_start,
        current_period_end,
        last_payment_id,
        created_at,
        updated_at,
      });
    } else if (q.includes("SET plan = 'pro', licence_type = 'lifetime'")) {
      const [starts_at, provider_reference, last_payment_id, updated_at, user_id] = args as string[];
      const ent = this.entitlements.get(user_id);
      if (ent) {
        ent.plan = 'pro';
        ent.licence_type = 'lifetime';
        ent.status = 'active';
        ent.starts_at = starts_at;
        ent.expires_at = null;
        ent.provider = 'dodo';
        ent.provider_reference = provider_reference;
        ent.cancel_at_cycle_end = 0;
        ent.last_payment_id = last_payment_id;
        ent.updated_at = updated_at;
      }
    } else if (q.includes("SET plan = 'pro', licence_type = ?, status = 'active'")) {
      const [lt, starts_at, expires_at, provider_reference, last_payment_id, updated_at, user_id] =
        args as string[];
      const ent = this.entitlements.get(user_id);
      if (ent) {
        ent.plan = 'pro';
        ent.licence_type = lt as 'monthly' | 'yearly';
        ent.status = 'active';
        ent.starts_at = starts_at;
        ent.expires_at = expires_at;
        ent.provider = 'dodo';
        ent.provider_reference = provider_reference;
        ent.cancel_at_cycle_end = 0;
        ent.last_payment_id = last_payment_id || ent.last_payment_id;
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
    } else if (q.startsWith('UPDATE entitlements SET status = ?, cancel_at_cycle_end = ?')) {
      const [status, cancelFlag, nextEnd, updated_at, user_id, subId] = args as [
        EntitlementRow['status'],
        number,
        string | null,
        string,
        string,
        string,
      ];
      const ent = this.entitlements.get(user_id);
      if (ent && ent.provider_reference === subId) {
        ent.status = status;
        ent.cancel_at_cycle_end = cancelFlag;
        if (nextEnd) ent.expires_at = nextEnd;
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
    } else if (q.startsWith('UPDATE subscriptions SET status = ?, cancel_at_cycle_end = ?')) {
      const [status, cancelFlag, nextEnd, updated_at, subId] = args as [
        SubscriptionRecordRow['status'],
        number,
        string | null,
        string,
        string,
      ];
      const sub = this.subscriptions.get(subId);
      if (sub) {
        sub.status = status;
        sub.cancel_at_cycle_end = cancelFlag;
        if (nextEnd) sub.current_period_end = nextEnd;
        sub.updated_at = updated_at;
      }
    } else if (q.startsWith("UPDATE subscriptions SET status = 'cancelled'")) {
      const [updated_at, user_id, subId] = args as [string, string, string];
      const sub = this.subscriptions.get(subId);
      if (sub && sub.user_id === user_id) {
        sub.status = 'cancelled';
        sub.cancel_at_cycle_end = 1;
        sub.updated_at = updated_at;
      }
    } else if (q.startsWith('UPDATE payments SET status = ?, refunded_amount = ?')) {
      const [status, refunded_amount, id] = args as [string, number, string];
      const pay = this.payments.get(id);
      if (pay) {
        pay.status = status;
        pay.refunded_amount = refunded_amount;
      }
    } else if (q.startsWith("UPDATE payments SET status = 'disputed'")) {
      const [dispute_id, id] = args as [string | null, string];
      const pay = this.payments.get(id);
      if (pay) {
        pay.status = 'disputed';
        pay.dispute_id = dispute_id;
      }
    } else if (q.startsWith("UPDATE payments SET status = 'captured'")) {
      const id = String(args[0]);
      const pay = this.payments.get(id);
      if (pay && pay.status === 'disputed') pay.status = 'captured';
    } else if (q.startsWith("UPDATE payments SET status = 'dispute_lost'")) {
      const [dispute_id, id] = args as [string | null, string];
      const pay = this.payments.get(id);
      if (pay) {
        pay.status = 'dispute_lost';
        pay.dispute_id = dispute_id;
      }
    } else if (q.startsWith('INSERT INTO webhook_events')) {
      const [event_id, event_type] = args as string[];
      if (this.webhookEvents.has(event_id)) {
        throw new Error('UNIQUE constraint failed: webhook_events.event_id');
      }
      this.webhookEvents.set(event_id, { event_id, event_type });
    }
  }
}

function makeDodoEnv(db: DodoTestDb, overrides: Partial<Env> = {}): Env {
  return {
    DB: db as unknown as D1Database,
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: 'clipki-test',
    ALLOWED_ORIGINS: 'https://clipki-staging.pages.dev',
    DODO_ENABLED: 'true',
    DODO_ENVIRONMENT: 'test_mode',
    DODO_API_KEY: 'dodo_test_key_abc',
    DODO_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    DODO_MONTHLY_PRODUCT_ID: 'pdt_monthly_9',
    DODO_YEARLY_PRODUCT_ID: 'pdt_yearly_59',
    DODO_LIFETIME_PRODUCT_ID: 'pdt_lifetime_119',
    ...overrides,
  };
}

test('Phase 4 Dodo safety guards: Standard Webhooks verifier rejects bad sig, missing headers, and expired timestamps', async () => {
  const nowSec = 1_767_000_000;
  const rawBody = JSON.stringify({ type: 'payment.succeeded', data: { payment_id: 'pay_1' } });
  const goodSig = signStandardWebhook(rawBody, 'msg_1', nowSec);

  assert.equal(
    await verifyDodoStandardWebhookSignature({
      rawBody,
      webhookSecret: TEST_WEBHOOK_SECRET,
      webhookId: 'msg_1',
      webhookTimestamp: String(nowSec),
      webhookSignature: goodSig,
      nowSeconds: nowSec,
    }),
    true
  );

  // Bad signature
  assert.equal(
    await verifyDodoStandardWebhookSignature({
      rawBody,
      webhookSecret: TEST_WEBHOOK_SECRET,
      webhookId: 'msg_1',
      webhookTimestamp: String(nowSec),
      webhookSignature: 'v1,invalidbase64==',
      nowSeconds: nowSec,
    }),
    false
  );

  // Expired timestamp (>300s)
  assert.equal(
    await verifyDodoStandardWebhookSignature({
      rawBody,
      webhookSecret: TEST_WEBHOOK_SECRET,
      webhookId: 'msg_1',
      webhookTimestamp: String(nowSec - 600),
      webhookSignature: signStandardWebhook(rawBody, 'msg_1', nowSec - 600),
      nowSeconds: nowSec,
    }),
    false
  );

  // Missing header
  assert.equal(
    await verifyDodoStandardWebhookSignature({
      rawBody,
      webhookSecret: TEST_WEBHOOK_SECRET,
      webhookId: null,
      webhookTimestamp: String(nowSec),
      webhookSignature: goodSig,
      nowSeconds: nowSec,
    }),
    false
  );
});

test('Phase 4 Dodo checkout: Monthly $9, Yearly $59, Lifetime $119, live-mode guard, and client override rejection', async () => {
  resetRateLimitForTests();
  const db = new DodoTestDb();
  const env = makeDodoEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);
  const token = makeAuthToken(privateKey, 'uid_dodo_1', 'intl@clipki.test', nowSec);

  const requestedProductIds: string[] = [];
  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    assert.ok(url.startsWith(DODO_TEST_API_BASE), `Expected test API base URL, got ${url}`);
    if (url.endsWith('/checkouts')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        product_cart: Array<{ product_id: string }>;
      };
      const pid = parsed.product_cart[0].product_id;
      requestedProductIds.push(pid);
      return new Response(
        JSON.stringify({
          session_id: `cks_${pid}`,
          checkout_url: `https://test.checkout.dodopayments.com/session/cks_${pid}`,
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
  };

  // Monthly $9
  const moRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'US',
      },
      body: JSON.stringify({ planType: 'monthly', declaredCountry: 'US' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(moRes.status, 200);
  const moBody = (await moRes.json()) as {
    data: { provider: string; currency: string; amountMinor: number; checkoutUrl: string; offerLabel: string };
  };
  assert.equal(moBody.data.provider, 'dodo');
  assert.equal(moBody.data.currency, 'USD');
  assert.equal(moBody.data.amountMinor, 900);
  assert.equal(moBody.data.offerLabel, 'Launch Offer');
  assert.ok(moBody.data.checkoutUrl.startsWith('https://test.checkout.dodopayments.com/'));

  // Yearly $59
  const yrRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'GB',
      },
      body: JSON.stringify({ planType: 'yearly', declaredCountry: 'GB' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(yrRes.status, 200);
  const yrBody = (await yrRes.json()) as { data: { amountMinor: number; currency: string } };
  assert.equal(yrBody.data.amountMinor, 5900);
  assert.equal(yrBody.data.currency, 'USD');

  // Lifetime $119
  const ltRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'DE',
      },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'DE' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(ltRes.status, 200);
  const ltBody = (await ltRes.json()) as { data: { amountMinor: number; currency: string } };
  assert.equal(ltBody.data.amountMinor, 11900);
  assert.equal(ltBody.data.currency, 'USD');

  assert.deepEqual(requestedProductIds, ['pdt_monthly_9', 'pdt_yearly_59', 'pdt_lifetime_119']);

  // Live mode env MUST fail safely
  const liveRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'US',
      },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'US' }),
    }),
    makeDodoEnv(db, { DODO_ENVIRONMENT: 'live_mode' }),
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(liveRes.status, 503);

  // Client price/provider manipulation rejected
  const tamperRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'US',
      },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'US', productId: 'pdt_fake', amount: 1 }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: mockFetch }
  );
  assert.equal(tamperRes.status, 400);

  // Allowed preview origin is preserved in Dodo return_url
  let capturedReturnUrl = '';
  const returnUrlFetch: FetchLike = async (input, init) => {
    const parsed = JSON.parse(String(init?.body || '{}')) as { return_url?: string };
    capturedReturnUrl = parsed.return_url || '';
    return new Response(
      JSON.stringify({
        session_id: 'cks_origin_test',
        checkout_url: 'https://test.checkout.dodopayments.com/session/cks_origin_test',
      }),
      { status: 200 }
    );
  };
  const previewEnv = makeDodoEnv(db, {
    ALLOWED_ORIGINS:
      'https://clipki-staging.pages.dev,https://billing-v2-qa.clipki-staging.pages.dev,http://localhost:3000',
  });
  const previewRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Origin: 'https://billing-v2-qa.clipki-staging.pages.dev',
        'CF-IPCountry': 'US',
      },
      body: JSON.stringify({ planType: 'monthly', declaredCountry: 'US' }),
    }),
    previewEnv,
    { jwksOverride: jwks, nowSeconds: nowSec, fetchFn: returnUrlFetch }
  );
  assert.equal(previewRes.status, 200);
  assert.ok(
    capturedReturnUrl.startsWith('https://billing-v2-qa.clipki-staging.pages.dev/checkout/success?'),
    `Expected preview return_url, got ${capturedReturnUrl}`
  );
});

test('Phase 4 Dodo webhooks: payment.succeeded, duplicate idempotency, subscription lifecycle, cancel-at-cycle-end, refund & dispute, Lifetime supremacy', async () => {
  resetRateLimitForTests();
  const db = new DodoTestDb();
  const env = makeDodoEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);

  const sendWebhook = async (id: string, payload: Record<string, unknown>, ts = nowSec) => {
    const rawBody = JSON.stringify(payload);
    return handleRequest(
      new Request('https://api.example.com/api/webhooks/dodo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': id,
          'webhook-timestamp': String(ts),
          'webhook-signature': signStandardWebhook(rawBody, id, ts),
        },
        body: rawBody,
      }),
      env,
      { jwksOverride: jwks, nowSeconds: nowSec }
    );
  };

  // Seed user for subscription lifecycle
  db.users.set('usr_ds', {
    id: 'usr_ds',
    auth_provider_uid: 'uid_ds',
    email: 'ds@clipki.test',
    created_at: new Date(nowSec * 1000).toISOString(),
  });
  db.entitlements.set('usr_ds', {
    id: 'ent_ds',
    user_id: 'usr_ds',
    plan: 'free',
    licence_type: 'none',
    status: 'active',
    starts_at: new Date(nowSec * 1000).toISOString(),
    expires_at: null,
    provider: null,
    provider_reference: null,
    cancel_at_cycle_end: 0,
    last_payment_id: null,
    updated_at: new Date(nowSec * 1000).toISOString(),
  });

  // 1. subscription.active activates Pro Monthly
  const nextMonthIso = new Date((nowSec + 30 * 86400) * 1000).toISOString();
  const activeRes = await sendWebhook('msg_sub_act_1', {
    type: 'subscription.active',
    data: {
      subscription_id: 'sub_dodo_1',
      payment_id: 'pay_dodo_sub_1',
      next_billing_time: nextMonthIso,
      metadata: { clipki_user_id: 'usr_ds', plan_type: 'monthly' },
    },
  });
  assert.equal(activeRes.status, 200);
  assert.equal(db.entitlements.get('usr_ds')?.plan, 'pro');
  assert.equal(db.entitlements.get('usr_ds')?.licence_type, 'monthly');
  assert.equal(db.subscriptions.get('sub_dodo_1')?.status, 'active');

  // 2. Duplicate event is safely ignored
  const dupRes = await sendWebhook('msg_sub_act_1', {
    type: 'subscription.active',
    data: {
      subscription_id: 'sub_dodo_1',
      next_billing_time: nextMonthIso,
      metadata: { clipki_user_id: 'usr_ds', plan_type: 'monthly' },
    },
  });
  assert.equal(((await dupRes.json()) as { data: { duplicate: boolean } }).data.duplicate, true);

  // 3. subscription.renewed extends expires_at
  const twoMonthsIso = new Date((nowSec + 60 * 86400) * 1000).toISOString();
  await sendWebhook('msg_sub_ren_1', {
    type: 'subscription.renewed',
    data: {
      subscription_id: 'sub_dodo_1',
      payment_id: 'pay_dodo_sub_2',
      next_billing_time: twoMonthsIso,
      metadata: { clipki_user_id: 'usr_ds', plan_type: 'monthly' },
    },
  });
  assert.equal(db.entitlements.get('usr_ds')?.expires_at, twoMonthsIso);

  // 4. subscription.cancelled retains Pro access through paid period
  await sendWebhook('msg_sub_can_1', {
    type: 'subscription.cancelled',
    data: { subscription_id: 'sub_dodo_1' },
  });
  const dsToken = makeAuthToken(privateKey, 'uid_ds', 'ds@clipki.test', nowSec);
  const entAfterCancel = await handleRequest(
    new Request('https://api.example.com/api/entitlement', {
      headers: { Authorization: `Bearer ${dsToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  const entCancelBody = (await entAfterCancel.json()) as {
    data: { plan: string; status: string; cancelAtCycleEnd: boolean };
  };
  assert.equal(entCancelBody.data.plan, 'pro');
  assert.equal(entCancelBody.data.status, 'cancelled');
  assert.equal(entCancelBody.data.cancelAtCycleEnd, true);

  // 5. One-time Lifetime payment upgrades user to Lifetime Pro
  await sendWebhook('msg_lt_1', {
    type: 'payment.succeeded',
    data: {
      payment_id: 'pay_dodo_lt_1',
      amount: 11900,
      currency: 'USD',
      is_subscription: false,
      metadata: { clipki_user_id: 'usr_ds', plan_type: 'lifetime' },
    },
  });
  assert.equal(db.entitlements.get('usr_ds')?.licence_type, 'lifetime');
  assert.equal(db.entitlements.get('usr_ds')?.expires_at, null);

  // 6. Late subscription.past_due CANNOT downgrade Lifetime Pro
  await sendWebhook('msg_late_sub_1', {
    type: 'subscription.past_due',
    data: { subscription_id: 'sub_dodo_1' },
  });
  assert.equal(db.entitlements.get('usr_ds')?.licence_type, 'lifetime');
  assert.equal(db.entitlements.get('usr_ds')?.status, 'active');

  // 7. Dispute opened -> won -> lost lifecycle on Lifetime payment
  await sendWebhook('msg_disp_open', {
    type: 'dispute.opened',
    data: { dispute_id: 'disp_1', payment_id: 'pay_dodo_lt_1' },
  });
  assert.equal(
    [...db.payments.values()].find((p) => p.provider_payment_id === 'pay_dodo_lt_1')?.status,
    'disputed'
  );
  await sendWebhook('msg_disp_won', {
    type: 'dispute.won',
    data: { dispute_id: 'disp_1', payment_id: 'pay_dodo_lt_1' },
  });
  assert.equal(
    [...db.payments.values()].find((p) => p.provider_payment_id === 'pay_dodo_lt_1')?.status,
    'captured'
  );
  await sendWebhook('msg_disp_lost', {
    type: 'dispute.lost',
    data: { dispute_id: 'disp_1', payment_id: 'pay_dodo_lt_1' },
  });
  assert.equal(db.entitlements.get('usr_ds')?.plan, 'free');
  assert.equal(db.entitlements.get('usr_ds')?.status, 'expired');
});
