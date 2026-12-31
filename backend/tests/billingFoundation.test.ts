import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BILLING_PLAN_CATALOG,
  formatMinorPrice,
  LAUNCH_OFFER_LABEL,
  resolvePlanCatalogForMarket,
} from '../src/billing/catalog.js';
import { resolveMarketEligibility } from '../src/billing/market.js';
import { handleRequest, resetRateLimitForTests } from '../src/index.js';
import {
  BillingCustomerRow,
  SubscriptionRecordRow,
} from '../src/billing/types.js';
import { EntitlementRow, Env, UserRow } from '../src/types.js';

function createTestRsaKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;
  return {
    privateKey,
    jwks: {
      keys: [{ ...jwk, kid: 'test-kid-v2', alg: 'RS256', use: 'sig' }],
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
  kid = 'test-kid-v2'
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey);
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

class BillingTestDb {
  public users = new Map<string, UserRow>();
  public entitlements = new Map<string, EntitlementRow>();
  public billingCustomers = new Map<string, BillingCustomerRow>();
  public subscriptions = new Map<string, SubscriptionRecordRow>();
  public checkoutSessions = new Map<string, Record<string, unknown>>();

  prepare(query: string) {
    const self = this;
    let boundArgs: unknown[] = [];
    const stmt = {
      bind(...args: unknown[]) {
        boundArgs = args;
        return stmt;
      },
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
        if (q.includes('FROM billing_customers WHERE user_id = ?')) {
          return (self.billingCustomers.get(String(boundArgs[0])) ?? null) as T | null;
        }
        if (q.includes('FROM subscriptions WHERE user_id = ?')) {
          const uid = String(boundArgs[0]);
          const rows = [...self.subscriptions.values()]
            .filter((s) => s.user_id === uid)
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
          return (rows[0] ?? null) as T | null;
        }
        if (q.includes('FROM usage WHERE user_id = ?')) {
          return null;
        }
        return null;
      },
      async run() {
        const q = query.replace(/\s+/g, ' ').trim();
        if (q.startsWith('INSERT OR IGNORE INTO users')) {
          const [id, auth_provider_uid, email, created_at] = boundArgs as string[];
          const exists = [...self.users.values()].some(
            (u) => u.auth_provider_uid === auth_provider_uid
          );
          if (!exists) {
            self.users.set(id, { id, auth_provider_uid, email: email ?? null, created_at });
          }
        } else if (q.startsWith('INSERT OR IGNORE INTO entitlements')) {
          const [id, user_id, starts_at, updated_at] = boundArgs as string[];
          if (!self.entitlements.has(user_id)) {
            self.entitlements.set(user_id, {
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
          const [user_id, declared_country, mismatch, updated_at] = boundArgs as [
            string,
            string,
            number,
            string,
          ];
          const prev = self.billingCustomers.get(user_id);
          self.billingCustomers.set(user_id, {
            user_id,
            declared_country,
            verified_country: prev?.verified_country ?? null,
            razorpay_customer_id: prev?.razorpay_customer_id ?? null,
            dodo_customer_id: prev?.dodo_customer_id ?? null,
            country_mismatch_flag: mismatch === 1 ? 1 : prev?.country_mismatch_flag ?? 0,
            updated_at,
          });
        } else if (q.startsWith('INSERT INTO checkout_sessions')) {
          const [
            id,
            user_id,
            plan_type,
            provider,
            market,
            provider_reference,
            expected_amount,
            expected_currency,
            billing_country,
            ip_country,
            country_mismatch,
            idempotency_key,
            expires_at,
            created_at,
          ] = boundArgs;
          self.checkoutSessions.set(String(id), {
            id,
            user_id,
            plan_type,
            provider,
            market,
            provider_reference,
            expected_amount,
            expected_currency,
            billing_country,
            ip_country,
            country_mismatch,
            idempotency_key,
            status: 'created',
            expires_at,
            created_at,
          });
        }
        return { meta: { changes: 1 } };
      },
    };
    return stmt;
  }
}

function makeEnv(db: BillingTestDb): Env {
  return {
    DB: db as unknown as D1Database,
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: 'clipki-test',
    ALLOWED_ORIGINS: 'https://clipki.sahiluxd.com',
    DODO_ENABLED: 'false',
    RAZORPAY_INR_MONTHLY_PLAN_ID: '',
    RAZORPAY_INR_YEARLY_PLAN_ID: '',
  };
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

test('Phase 2 catalogue: finalised India INR and International USD launch-offer prices & Launch Offer label on every plan including Free', () => {
  const db = new BillingTestDb();
  const env = makeEnv(db);

  assert.equal(LAUNCH_OFFER_LABEL, 'Launch Offer');

  const inPlans = resolvePlanCatalogForMarket('IN', env);
  assert.equal(inPlans.length, 4);
  assert.deepEqual(
    inPlans.map((p) => ({ id: p.id, amountMinor: p.amountMinor, currency: p.currency, displayPrice: p.displayPrice, offerLabel: p.offerLabel })),
    [
      { id: 'free', amountMinor: 0, currency: 'INR', displayPrice: '₹0', offerLabel: 'Launch Offer' },
      { id: 'monthly', amountMinor: 29900, currency: 'INR', displayPrice: '₹299', offerLabel: 'Launch Offer' },
      { id: 'yearly', amountMinor: 199900, currency: 'INR', displayPrice: '₹1,999', offerLabel: 'Launch Offer' },
      { id: 'lifetime', amountMinor: 399900, currency: 'INR', displayPrice: '₹3,999', offerLabel: 'Launch Offer' },
    ]
  );

  const intlPlans = resolvePlanCatalogForMarket('INTL', env);
  assert.deepEqual(
    intlPlans.map((p) => ({ id: p.id, amountMinor: p.amountMinor, currency: p.currency, displayPrice: p.displayPrice, offerLabel: p.offerLabel })),
    [
      { id: 'free', amountMinor: 0, currency: 'USD', displayPrice: '$0', offerLabel: 'Launch Offer' },
      { id: 'monthly', amountMinor: 900, currency: 'USD', displayPrice: '$9', offerLabel: 'Launch Offer' },
      { id: 'yearly', amountMinor: 5900, currency: 'USD', displayPrice: '$59', offerLabel: 'Launch Offer' },
      { id: 'lifetime', amountMinor: 11900, currency: 'USD', displayPrice: '$119', offerLabel: 'Launch Offer' },
    ]
  );

  // Confirm no fabricated original/reference prices exist on catalogue entries
  for (const plan of Object.values(BILLING_PLAN_CATALOG)) {
    assert.equal('referenceAmount' in plan, false);
    assert.equal('expiresAt' in plan, false);
  }
  assert.equal(formatMinorPrice(199900, 'INR'), '₹1,999');
  assert.equal(formatMinorPrice(11900, 'USD'), '$119');
});

test('Phase 2 conservative country eligibility: IP alone never grants India pricing in checkout; preview defaults cleanly; mismatch falls back to INTL', () => {
  // Checkout mode: IP = IN alone, no declared country -> must NOT grant India pricing
  const ipOnlyCheckout = resolveMarketEligibility({
    mode: 'checkout',
    ipCountry: 'IN',
    declaredCountry: null,
  });
  assert.equal(ipOnlyCheckout.market, 'INTL');
  assert.equal(ipOnlyCheckout.currency, 'USD');
  assert.equal(ipOnlyCheckout.provider, 'dodo');
  assert.equal(ipOnlyCheckout.requiresBillingCountryConfirmation, true);
  assert.equal(ipOnlyCheckout.eligibilityStatus, 'confirmation_required');

  // Preview mode: IP = IN defaults to INR for display (revalidated at checkout)
  const ipOnlyPreview = resolveMarketEligibility({
    mode: 'preview',
    ipCountry: 'IN',
    declaredCountry: null,
  });
  assert.equal(ipOnlyPreview.market, 'IN');
  assert.equal(ipOnlyPreview.currency, 'INR');
  assert.equal(ipOnlyPreview.provider, 'razorpay');

  // Preview mode: unknown IP defaults to USD
  const unknownPreview = resolveMarketEligibility({
    mode: 'preview',
    ipCountry: null,
    declaredCountry: null,
  });
  assert.equal(unknownPreview.market, 'INTL');
  assert.equal(unknownPreview.currency, 'USD');
  assert.equal(unknownPreview.provider, 'dodo');

  // Explicit declared IN + matching IP IN -> eligible for IN
  const matched = resolveMarketEligibility({
    mode: 'checkout',
    ipCountry: 'IN',
    declaredCountry: 'IN',
  });
  assert.equal(matched.market, 'IN');
  assert.equal(matched.currency, 'INR');
  assert.equal(matched.provider, 'razorpay');
  assert.equal(matched.countryMismatch, false);

  // Declared IN + non-IN IP (e.g. VPN / travel) -> safe INTL fallback + manual review flag
  const mismatch = resolveMarketEligibility({
    mode: 'checkout',
    ipCountry: 'US',
    declaredCountry: 'IN',
  });
  assert.equal(mismatch.market, 'INTL');
  assert.equal(mismatch.currency, 'USD');
  assert.equal(mismatch.countryMismatch, true);
  assert.equal(mismatch.manualReviewRecommended, true);
  assert.equal(mismatch.eligibilityStatus, 'mismatch_fallback_intl');

  // Declared IN + matching IP IN, but prior verified country is US -> safe INTL fallback
  const verifiedConflict = resolveMarketEligibility({
    mode: 'checkout',
    ipCountry: 'IN',
    declaredCountry: 'IN',
    verifiedCountry: 'US',
  });
  assert.equal(verifiedConflict.market, 'INTL');
  assert.equal(verifiedConflict.countryMismatch, true);
  assert.equal(verifiedConflict.manualReviewRecommended, true);

  // Missing IP signal + declared IN -> safe INTL fallback (uncertain eligibility)
  const missingIp = resolveMarketEligibility({
    mode: 'checkout',
    ipCountry: null,
    declaredCountry: 'IN',
  });
  assert.equal(missingIp.market, 'INTL');
  assert.equal(missingIp.countryMismatch, true);
});

test('Phase 2 API: /api/v2/pricing, /api/v2/checkout/session guards, auth enforcement, and client manipulation rejection', async () => {
  resetRateLimitForTests();
  const db = new BillingTestDb();
  const env = makeEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);
  const token = makeAuthToken(privateKey, 'uid_v2_1', 'user1@clipki.test', nowSec);

  // 1. Public /api/v2/pricing with CF-IPCountry: IN defaults to INR for preview display
  const pRes1 = await handleRequest(
    new Request('https://api.example.com/api/v2/pricing', {
      headers: { 'CF-IPCountry': 'IN' },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(pRes1.status, 200);
  const pBody1 = (await pRes1.json()) as { ok: true; data: { market: string; currency: string; provider: string; offerLabel: string; plans: Array<{ id: string; offerLabel: string }> } };
  assert.equal(pBody1.data.market, 'IN');
  assert.equal(pBody1.data.currency, 'INR');
  assert.equal(pBody1.data.provider, 'razorpay');
  assert.equal(pBody1.data.offerLabel, 'Launch Offer');
  assert.ok(pBody1.data.plans.every((p) => p.offerLabel === 'Launch Offer'));

  // 1b. Public /api/v2/pricing?currency=USD switches preview display to USD
  const pResUsd = await handleRequest(
    new Request('https://api.example.com/api/v2/pricing?currency=USD', {
      headers: { 'CF-IPCountry': 'IN' },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  const pBodyUsd = (await pResUsd.json()) as { ok: true; data: { market: string; currency: string; provider: string; plansById: { lifetime: { displayPrice: string } } } };
  assert.equal(pBodyUsd.data.market, 'INTL');
  assert.equal(pBodyUsd.data.currency, 'USD');
  assert.equal(pBodyUsd.data.provider, 'dodo');
  assert.equal(pBodyUsd.data.plansById.lifetime.displayPrice, '$119');

  // 2. Public /api/v2/pricing with explicit country=IN & CF-IPCountry: IN -> INR
  const pRes2 = await handleRequest(
    new Request('https://api.example.com/api/v2/pricing?country=IN', {
      headers: { 'CF-IPCountry': 'IN' },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  const pBody2 = (await pRes2.json()) as { ok: true; data: { market: string; currency: string; provider: string; plansById: { lifetime: { displayPrice: string } } } };
  assert.equal(pBody2.data.market, 'IN');
  assert.equal(pBody2.data.currency, 'INR');
  assert.equal(pBody2.data.provider, 'razorpay');
  assert.equal(pBody2.data.plansById.lifetime.displayPrice, '₹3,999');

  // 3. Unauthenticated checkout creation -> 401
  const unauthRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'US' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(unauthRes.status, 401);

  // 4. Client price/currency/provider override attempt -> 400 CLIENT_PRICE_OVERRIDE_REJECTED
  const tamperRes = await handleRequest(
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
        amount: 100,
        currency: 'INR',
        provider: 'razorpay',
      }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(tamperRes.status, 400);
  const tamperBody = (await tamperRes.json()) as { error: { code: string } };
  assert.equal(tamperBody.error.code, 'CLIENT_PRICE_OVERRIDE_REJECTED');

  // 5. Missing declaredCountry -> 400 BILLING_COUNTRY_REQUIRED
  const noCountryRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'monthly' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(noCountryRes.status, 400);
  const noCountryBody = (await noCountryRes.json()) as { error: { code: string } };
  assert.equal(noCountryBody.error.code, 'BILLING_COUNTRY_REQUIRED');

  // 6. Valid IN checkout foundation session -> records provider='razorpay', market='IN', amount=399900
  const okInRes = await handleRequest(
    new Request('https://api.example.com/api/v2/checkout/session', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-IPCountry': 'IN',
      },
      body: JSON.stringify({ planType: 'lifetime', declaredCountry: 'IN' }),
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(okInRes.status, 200);
  const okInBody = (await okInRes.json()) as {
    ok: true;
    data: {
      provider: string;
      market: string;
      currency: string;
      amountMinor: number;
      checkoutEnabled: boolean;
      offerLabel: string;
    };
  };
  assert.equal(okInBody.data.provider, 'razorpay');
  assert.equal(okInBody.data.market, 'IN');
  assert.equal(okInBody.data.currency, 'INR');
  assert.equal(okInBody.data.amountMinor, 399900);
  assert.equal(okInBody.data.checkoutEnabled, false);
  assert.equal(okInBody.data.offerLabel, 'Launch Offer');
});

test('Phase 2 compatibility: existing Lifetime entitlement preserved, blocks checkout & cancellation; migration 0008 is non-destructive', async () => {
  resetRateLimitForTests();
  const db = new BillingTestDb();
  const env = makeEnv(db);
  const { privateKey, jwks } = createTestRsaKeys();
  const nowSec = Math.floor(Date.now() / 1000);
  const token = makeAuthToken(privateKey, 'uid_lt', 'lifetime@clipki.test', nowSec);

  // Seed existing valid Lifetime entitlement (as if migrated from legacy DB)
  db.users.set('usr_lt', {
    id: 'usr_lt',
    auth_provider_uid: 'uid_lt',
    email: 'lifetime@clipki.test',
    created_at: new Date(nowSec * 1000).toISOString(),
  });
  db.entitlements.set('usr_lt', {
    id: 'ent_lt',
    user_id: 'usr_lt',
    plan: 'pro',
    licence_type: 'lifetime',
    status: 'active',
    starts_at: new Date(nowSec * 1000).toISOString(),
    expires_at: null,
    provider: 'razorpay',
    provider_reference: 'order_existing_lt',
    cancel_at_cycle_end: 0,
    last_payment_id: 'pay_existing_lt',
    updated_at: new Date(nowSec * 1000).toISOString(),
  });

  // Subscription status reports lifetime from legacy entitlement
  const subRes = await handleRequest(
    new Request('https://api.example.com/api/v2/subscription', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(subRes.status, 200);
  const subBody = (await subRes.json()) as { ok: true; data: { plan: string; licenceType: string; hasSubscription: boolean } };
  assert.equal(subBody.data.plan, 'pro');
  assert.equal(subBody.data.licenceType, 'lifetime');
  assert.equal(subBody.data.hasSubscription, false);

  // Lifetime account cannot create new paid checkout -> 409 ALREADY_PRO_LIFETIME
  const chkRes = await handleRequest(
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
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(chkRes.status, 409);

  // Lifetime account cannot be cancelled as a subscription -> 400 LIFETIME_NOT_CANCELLABLE
  const cancelRes = await handleRequest(
    new Request('https://api.example.com/api/v2/subscription/cancel', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(cancelRes.status, 400);

  // Provider-neutral cancellation for recurring sub returns 501 (not yet wired in Phase 2)
  db.users.set('usr_sub', {
    id: 'usr_sub',
    auth_provider_uid: 'uid_sub',
    email: 'sub@clipki.test',
    created_at: new Date(nowSec * 1000).toISOString(),
  });
  db.entitlements.set('usr_sub', {
    id: 'ent_sub',
    user_id: 'usr_sub',
    plan: 'pro',
    licence_type: 'monthly',
    status: 'active',
    starts_at: new Date(nowSec * 1000).toISOString(),
    expires_at: new Date((nowSec + 86400 * 30) * 1000).toISOString(),
    provider: 'dodo',
    provider_reference: 'sub_dodo_123',
    cancel_at_cycle_end: 0,
    last_payment_id: 'pay_dodo_1',
    updated_at: new Date(nowSec * 1000).toISOString(),
  });
  const subToken = makeAuthToken(privateKey, 'uid_sub', 'sub@clipki.test', nowSec);
  const subCancelRes = await handleRequest(
    new Request('https://api.example.com/api/v2/subscription/cancel', {
      method: 'POST',
      headers: { Authorization: `Bearer ${subToken}` },
    }),
    env,
    { jwksOverride: jwks, nowSeconds: nowSec }
  );
  assert.equal(subCancelRes.status, 501);

  // Verify migration 0008 SQL is present and preserves existing rows
  const migrationPath = path.resolve(process.cwd(), 'migrations/0008_unified_billing_v2.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS billing_customers/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS subscriptions/);
  assert.match(sql, /INSERT INTO checkout_sessions_v2/);
  assert.match(sql, /ALTER TABLE payments ADD COLUMN market/);
  assert.match(sql, /ALTER TABLE webhook_events ADD COLUMN provider/);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
});
