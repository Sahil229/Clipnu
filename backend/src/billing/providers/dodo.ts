import {
  buildAuthoritativeEntitlement,
  ensureDefaultFreeEntitlement,
  findOrCreateUser,
} from '../../entitlements.js';
import { CHECKOUT_SESSION_TTL_MS, FetchLike, PaymentError } from '../../razorpay.js';
import {
  AuthoritativeEntitlement,
  CheckoutSessionRow,
  EntitlementRow,
  Env,
  PaymentRow,
  SubscriptionPlanType,
  VerifiedFirebaseUser,
} from '../../types.js';
import { getPaidPlanPrice } from '../catalog.js';
import { upsertBillingCustomerCountry } from '../service.js';
import {
  BillingCheckoutSessionResponse,
  MarketEligibilityResult,
  PaidPlanId,
} from '../types.js';

export const DODO_TEST_API_BASE = 'https://test.dodopayments.com';
const STANDARD_WEBHOOK_TOLERANCE_SEC = 300; // 5 minutes replay protection

export interface DodoTestConfig {
  apiKey: string;
  apiBaseUrl: string;
  webhookSecret?: string;
}

/**
 * Strict Phase 4 TEST-MODE guard for Dodo Payments.
 * Fails safely if:
 * - ENVIRONMENT is 'production'
 * - DODO_ENABLED is not 'true'
 * - DODO_ENVIRONMENT is not 'test_mode'
 * - DODO_API_KEY is missing
 */
export function requireDodoTestConfig(env: Env): DodoTestConfig {
  if (env.ENVIRONMENT?.trim().toLowerCase() === 'production') {
    throw new PaymentError(
      'PRODUCTION_CHECKOUT_DISABLED',
      'Phase 4 Dodo Payments checkout is test-mode only and disabled in production.',
      503
    );
  }
  if (env.DODO_ENABLED?.trim().toLowerCase() !== 'true') {
    throw new PaymentError(
      'DODO_DISABLED',
      'Dodo Payments international checkout is currently disabled.',
      503
    );
  }
  if (env.DODO_ENVIRONMENT?.trim().toLowerCase() !== 'test_mode') {
    throw new PaymentError(
      'DODO_LIVE_MODE_FORBIDDEN',
      'Only Dodo test_mode is permitted in Phase 4.',
      503
    );
  }
  const apiKey = env.DODO_API_KEY?.trim() || '';
  if (!apiKey) {
    throw new PaymentError(
      'DODO_NOT_CONFIGURED',
      'Dodo test API key (DODO_API_KEY) is not configured.',
      503
    );
  }
  return {
    apiKey,
    apiBaseUrl: DODO_TEST_API_BASE,
    webhookSecret: env.DODO_WEBHOOK_SECRET?.trim() || undefined,
  };
}

export function getDodoProductId(env: Env, planType: PaidPlanId): string {
  const productId =
    planType === 'monthly'
      ? env.DODO_MONTHLY_PRODUCT_ID?.trim()
      : planType === 'yearly'
        ? env.DODO_YEARLY_PRODUCT_ID?.trim()
        : env.DODO_LIFETIME_PRODUCT_ID?.trim();
  if (!productId) {
    throw new PaymentError(
      'DODO_PRODUCT_NOT_CONFIGURED',
      `Dodo ${planType} product ID (DODO_${planType.toUpperCase()}_PRODUCT_ID) is not configured.`,
      503
    );
  }
  return productId;
}

function getAllowedReturnBaseUrl(env: Env, requestOrigin?: string | null): string {
  const allowedList = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedSet = new Set(allowedList);

  if (requestOrigin) {
    const normalized = requestOrigin.trim().replace(/\/+$/, '');
    if (allowedSet.has(normalized)) {
      return normalized;
    }
  }

  return allowedList[0] || 'https://clipki-staging.pages.dev';
}

function getIntervalFallbackExpiryIso(planType: SubscriptionPlanType, nowMs: number): string {
  const days = planType === 'yearly' ? 366 : 31;
  return new Date(nowMs + days * 86400_000).toISOString();
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function constantTimeEqualStr(a: string, b: string): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Pure Web Crypto verifier following the Standard Webhooks specification used by Dodo Payments.
 * Verifies:
 * - Required headers: webhook-id, webhook-timestamp, webhook-signature
 * - Timestamp within ±300s tolerance window (replay protection)
 * - HMAC-SHA256(secret, `${id}.${timestamp}.${rawBody}`) matches at least one `v1,<sig>` entry
 */
export async function verifyDodoStandardWebhookSignature(input: {
  rawBody: string;
  webhookSecret: string;
  webhookId: string | null;
  webhookTimestamp: string | null;
  webhookSignature: string | null;
  nowSeconds?: number;
}): Promise<boolean> {
  const { rawBody, webhookSecret, webhookId, webhookTimestamp, webhookSignature } = input;
  if (!webhookId?.trim() || !webhookTimestamp?.trim() || !webhookSignature?.trim()) {
    return false;
  }

  const tsSec = Number(webhookTimestamp.trim());
  const nowSec = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsSec) || Math.abs(nowSec - tsSec) > STANDARD_WEBHOOK_TOLERANCE_SEC) {
    return false;
  }

  const secretBase64 = webhookSecret.startsWith('whsec_')
    ? webhookSecret.slice('whsec_'.length)
    : webhookSecret;

  let secretBytes: Uint8Array;
  try {
    secretBytes = base64ToBytes(secretBase64);
  } catch {
    return false;
  }

  const signedContent = `${webhookId.trim()}.${webhookTimestamp.trim()}.${rawBody}`;
  const key = await crypto.subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedContent));
  const expectedB64 = bytesToBase64(new Uint8Array(sigBuf));

  const candidates = webhookSignature.trim().split(/\s+/);
  for (const candidate of candidates) {
    const [version, sigValue] = candidate.split(',', 2);
    if (version === 'v1' && sigValue && constantTimeEqualStr(expectedB64, sigValue)) {
      return true;
    }
  }
  return false;
}

async function dodoRequest<T>(
  config: DodoTestConfig,
  path: string,
  init: { method: 'GET' | 'POST' | 'PATCH'; body?: Record<string, unknown> },
  fetchFn: FetchLike = fetch
): Promise<T> {
  const response = await fetchFn(`${config.apiBaseUrl}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

  const data = (await response.json().catch(() => null)) as
    | (T & { message?: string; error?: string })
    | null;

  if (!response.ok || !data) {
    const desc = data?.message || data?.error || `Dodo API error (${response.status})`;
    throw new PaymentError('DODO_API_ERROR', desc, 502);
  }
  return data;
}

export async function createDodoCheckoutSession(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  input: {
    planType: PaidPlanId;
    eligibility: MarketEligibilityResult;
    declaredCountry: string;
    idempotencyKey: string | null;
    requestOrigin?: string | null;
    fetchFn?: FetchLike;
    nowMs?: number;
  }
): Promise<BillingCheckoutSessionResponse> {
  const config = requireDodoTestConfig(env);
  const { planType, eligibility, declaredCountry, idempotencyKey } = input;
  const fetchFn = input.fetchFn ?? fetch;
  const nowMs = input.nowMs ?? Date.now();
  const productId = getDodoProductId(env, planType);

  const user = await findOrCreateUser(db, verifiedUser);
  const currentEntRow = await ensureDefaultFreeEntitlement(db, user.id);
  const currentAuth = buildAuthoritativeEntitlement(user, currentEntRow, nowMs);

  if (currentAuth.plan === 'pro' && currentAuth.licenceType === 'lifetime') {
    throw new PaymentError(
      'ALREADY_PRO_LIFETIME',
      'Account already has an active Pro Lifetime licence.',
      409
    );
  }
  if (
    planType !== 'lifetime' &&
    currentAuth.plan === 'pro' &&
    (currentAuth.licenceType === 'monthly' || currentAuth.licenceType === 'yearly') &&
    currentAuth.status === 'active'
  ) {
    throw new PaymentError(
      'ALREADY_PRO_SUBSCRIPTION',
      `Account already has an active Pro ${currentAuth.licenceType === 'monthly' ? 'Monthly' : 'Yearly'} subscription.`,
      409
    );
  }

  const priced = getPaidPlanPrice('INTL', planType);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + CHECKOUT_SESSION_TTL_MS).toISOString();

  // Idempotency reuse for duplicate clicks
  if (idempotencyKey) {
    const existing = await db
      .prepare(
        `SELECT id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, expires_at, created_at
         FROM checkout_sessions WHERE idempotency_key = ?`
      )
      .bind(idempotencyKey)
      .first<CheckoutSessionRow>();

    if (
      existing &&
      existing.user_id === user.id &&
      existing.plan_type === planType &&
      existing.expected_currency === 'USD' &&
      existing.status === 'created'
    ) {
      const reused = await dodoRequest<{ session_id?: string; checkout_url?: string }>(
        config,
        `/checkouts/${encodeURIComponent(existing.provider_reference)}`,
        { method: 'GET' },
        fetchFn
      ).catch(() => null);

      if (reused?.checkout_url) {
        return {
          sessionId: existing.id,
          provider: 'dodo',
          market: 'INTL',
          planType,
          currency: 'USD',
          amountMinor: existing.expected_amount,
          displayPrice: priced.displayPrice,
          offerLabel: priced.offerLabel,
          status: 'created',
          checkoutEnabled: true,
          providerMode: 'test_mode',
          mode: 'redirect',
          checkoutUrl: reused.checkout_url,
          eligibility,
          expiresAt: existing.expires_at ?? expiresAtIso,
          message: 'Existing Dodo test checkout session reused.',
        };
      }
    }
  }

  const internalSessionId = `chk2_${crypto.randomUUID()}`;
  const returnBaseUrl = getAllowedReturnBaseUrl(env, input.requestOrigin);
  const returnUrl = `${returnBaseUrl}/checkout/success?plan=${planType}&provider=dodo&session=${encodeURIComponent(internalSessionId)}`;

  const created = await dodoRequest<{ session_id: string; checkout_url: string }>(
    config,
    '/checkouts',
    {
      method: 'POST',
      body: {
        product_cart: [{ product_id: productId, quantity: 1 }],
        customer: {
          ...(verifiedUser.email ? { email: verifiedUser.email } : {}),
        },
        return_url: returnUrl,
        metadata: {
          clipki_user_id: user.id,
          checkout_session_id: internalSessionId,
          plan_type: planType,
          market: 'INTL',
          mode: 'test',
        },
      },
    },
    fetchFn
  );

  if (!created.session_id || !created.checkout_url) {
    throw new PaymentError(
      'DODO_CHECKOUT_INVALID',
      'Dodo API did not return a valid session_id and checkout_url.',
      502
    );
  }

  await upsertBillingCustomerCountry(
    db,
    user.id,
    declaredCountry,
    eligibility.countryMismatch,
    nowMs
  );

  await db
    .prepare(
      `INSERT INTO checkout_sessions
       (id, user_id, plan_type, provider, market, provider_reference, provider_price_id,
        expected_amount, expected_currency, billing_country, ip_country, country_mismatch,
        idempotency_key, status, expires_at, created_at)
       VALUES (?, ?, ?, 'dodo', 'INTL', ?, ?, ?, 'USD', ?, ?, ?, ?, 'created', ?, ?)`
    )
    .bind(
      internalSessionId,
      user.id,
      planType,
      created.session_id,
      productId,
      priced.amountMinor,
      declaredCountry,
      eligibility.ipCountry,
      eligibility.countryMismatch ? 1 : 0,
      idempotencyKey,
      expiresAtIso,
      nowIso
    )
    .run();

  return {
    sessionId: internalSessionId,
    provider: 'dodo',
    market: 'INTL',
    planType,
    currency: 'USD',
    amountMinor: priced.amountMinor,
    displayPrice: priced.displayPrice,
    offerLabel: priced.offerLabel,
    status: 'created',
    checkoutEnabled: true,
    providerMode: 'test_mode',
    mode: 'redirect',
    checkoutUrl: created.checkout_url,
    eligibility,
    expiresAt: expiresAtIso,
    message: 'Dodo test checkout session created.',
  };
}

export async function cancelDodoSubscription(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  providerSubscriptionId: string,
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<AuthoritativeEntitlement> {
  const config = requireDodoTestConfig(env);
  const user = await findOrCreateUser(db, verifiedUser);
  const row = await ensureDefaultFreeEntitlement(db, user.id);

  if (row.licence_type === 'lifetime') {
    throw new PaymentError(
      'LIFETIME_NOT_CANCELLABLE',
      'Lifetime licences are one-time purchases and cannot be cancelled.',
      400
    );
  }

  if (row.cancel_at_cycle_end === 1 || row.status === 'cancelled') {
    return buildAuthoritativeEntitlement(user, row, nowMs);
  }

  await dodoRequest(
    config,
    `/subscriptions/${encodeURIComponent(providerSubscriptionId)}`,
    {
      method: 'PATCH',
      body: { cancel_at_next_billing_date: true },
    },
    fetchFn
  );

  const nowIso = new Date(nowMs).toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE entitlements
         SET status = 'cancelled', cancel_at_cycle_end = 1, updated_at = ?
         WHERE user_id = ? AND licence_type IN ('monthly', 'yearly')`
      )
      .bind(nowIso, user.id),
    db
      .prepare(
        `UPDATE subscriptions
         SET status = 'cancelled', cancel_at_cycle_end = 1, updated_at = ?
         WHERE user_id = ? AND provider_subscription_id = ?`
      )
      .bind(nowIso, user.id, providerSubscriptionId),
  ]);

  const updated = await ensureDefaultFreeEntitlement(db, user.id);
  return buildAuthoritativeEntitlement(user, updated, nowMs);
}

interface DodoWebhookEnvelope {
  business_id?: string;
  type?: string;
  timestamp?: string;
  data?: {
    payload_type?: string;
    payment_id?: string;
    subscription_id?: string;
    subscription_ids?: string[];
    refund_id?: string;
    dispute_id?: string;
    customer_id?: string;
    product_id?: string;
    status?: string;
    amount?: number;
    currency?: string;
    is_subscription?: boolean;
    next_billing_time?: string | null;
    next_billing_date?: string | null;
    billing?: { country?: string };
    metadata?: Record<string, string>;
  };
}

function normalizeDodoAmountMinor(rawAmount: unknown): number | null {
  if (typeof rawAmount === 'number' && Number.isFinite(rawAmount) && rawAmount >= 0) {
    return Math.round(rawAmount);
  }
  return null;
}

export async function processDodoWebhook(
  db: D1Database,
  env: Env,
  rawBody: string,
  headers: {
    webhookId: string | null;
    webhookTimestamp: string | null;
    webhookSignature: string | null;
  },
  nowMs = Date.now()
): Promise<{ duplicate: boolean; eventType: string }> {
  const webhookSecret = env.DODO_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    throw new PaymentError(
      'DODO_WEBHOOK_NOT_CONFIGURED',
      'Dodo webhook secret is not configured.',
      503
    );
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  const valid = await verifyDodoStandardWebhookSignature({
    rawBody,
    webhookSecret,
    webhookId: headers.webhookId,
    webhookTimestamp: headers.webhookTimestamp,
    webhookSignature: headers.webhookSignature,
    nowSeconds,
  });

  if (!valid) {
    throw new PaymentError(
      'INVALID_WEBHOOK_SIGNATURE',
      'Dodo webhook signature or timestamp verification failed.',
      401
    );
  }

  let envelope: DodoWebhookEnvelope;
  try {
    envelope = JSON.parse(rawBody) as DodoWebhookEnvelope;
  } catch {
    throw new PaymentError('INVALID_WEBHOOK_JSON', 'Dodo webhook body is not valid JSON.', 400);
  }

  const eventType = envelope.type || 'unknown';
  const eventId = `dodo_${headers.webhookId!.trim()}`;
  const nowIso = new Date(nowMs).toISOString();

  const existingEvent = await db
    .prepare('SELECT event_id FROM webhook_events WHERE event_id = ?')
    .bind(eventId)
    .first<{ event_id: string }>();

  if (existingEvent) {
    return { duplicate: true, eventType };
  }

  const data = envelope.data || {};
  const metadata = data.metadata || {};
  const metaUserId = metadata.clipki_user_id?.trim() || null;
  const metaSessionId = metadata.checkout_session_id?.trim() || null;
  const metaPlanType =
    metadata.plan_type === 'monthly' ||
    metadata.plan_type === 'yearly' ||
    metadata.plan_type === 'lifetime'
      ? metadata.plan_type
      : null;

  // Insert webhook_events FIRST in the atomic batch for concurrent duplicate safety
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO webhook_events (event_id, event_type, processed_at, provider, status, attempts, received_at)
         VALUES (?, ?, ?, 'dodo', 'processed', 1, ?)`
      )
      .bind(eventId, eventType, nowIso, nowIso),
  ];

  // Resolve user from checkout_sessions, entitlements, or metadata
  const resolveSession = async () => {
    if (metaSessionId) {
      return db
        .prepare(
          `SELECT id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, created_at
           FROM checkout_sessions WHERE id = ?`
        )
        .bind(metaSessionId)
        .first<CheckoutSessionRow>();
    }
    return null;
  };

  if (eventType === 'customer.created' || eventType === 'customer.updated') {
    if (metaUserId && data.customer_id) {
      statements.push(
        db
          .prepare(
            `UPDATE billing_customers SET dodo_customer_id = ?, updated_at = ? WHERE user_id = ?`
          )
          .bind(data.customer_id, nowIso, metaUserId)
      );
    }
  } else if (eventType === 'payment.succeeded' && data.payment_id) {
    const session = await resolveSession();
    const resolvedUserId = session?.user_id || metaUserId;
    const resolvedPlanType = session?.plan_type || metaPlanType;
    const paymentAmount = normalizeDodoAmountMinor(data.amount);
    const currency = (data.currency || 'USD').toUpperCase();
    const isSubPayment =
      Boolean(data.is_subscription) ||
      (Array.isArray(data.subscription_ids) && data.subscription_ids.length > 0);
    const refId =
      (Array.isArray(data.subscription_ids) && data.subscription_ids[0]) ||
      data.subscription_id ||
      session?.provider_reference ||
      data.payment_id;

    if (resolvedUserId && resolvedPlanType) {
      const amountValid =
        !session ||
        paymentAmount === null ||
        (paymentAmount === session.expected_amount && currency === session.expected_currency);

      if (amountValid) {
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO payments
               (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, market, billing_country, created_at)
               VALUES (?, ?, 'dodo', ?, ?, ?, ?, 'captured', ?, ?, 'INTL', ?, ?)`
            )
            .bind(
              `pay_${crypto.randomUUID()}`,
              resolvedUserId,
              data.payment_id,
              refId,
              paymentAmount ?? session?.expected_amount ?? 0,
              currency,
              resolvedPlanType,
              eventId,
              data.billing?.country ?? null,
              nowIso
            )
        );

        if (session) {
          statements.push(
            db
              .prepare(`UPDATE checkout_sessions SET status = 'completed' WHERE id = ?`)
              .bind(session.id)
          );
        }

        // One-time Lifetime payment activates Lifetime Pro immediately
        if (resolvedPlanType === 'lifetime' && !isSubPayment) {
          statements.push(
            db
              .prepare(
                `UPDATE entitlements
                 SET plan = 'pro', licence_type = 'lifetime', status = 'active',
                     starts_at = ?, expires_at = NULL, provider = 'dodo',
                     provider_reference = ?, cancel_at_cycle_end = 0, last_payment_id = ?, updated_at = ?
                 WHERE user_id = ?`
              )
              .bind(nowIso, refId, data.payment_id, nowIso, resolvedUserId)
          );
        }
      }
    }
  } else if (eventType === 'payment.failed' && data.payment_id) {
    const session = await resolveSession();
    const resolvedUserId = session?.user_id || metaUserId;
    const resolvedPlanType = session?.plan_type || metaPlanType;
    const refId = data.subscription_id || session?.provider_reference || data.payment_id;
    if (resolvedUserId && resolvedPlanType) {
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO payments
             (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, market, created_at)
             VALUES (?, ?, 'dodo', ?, ?, ?, ?, 'failed', ?, ?, 'INTL', ?)`
          )
          .bind(
            `pay_${crypto.randomUUID()}`,
            resolvedUserId,
            data.payment_id,
            refId,
            normalizeDodoAmountMinor(data.amount) ?? 0,
            (data.currency || 'USD').toUpperCase(),
            resolvedPlanType,
            eventId,
            nowIso
          )
      );
    }
  } else if (
    (eventType === 'subscription.active' || eventType === 'subscription.renewed') &&
    data.subscription_id
  ) {
    const session = await resolveSession();
    let resolvedUserId = session?.user_id || metaUserId;
    let resolvedPlanType: SubscriptionPlanType | null =
      session?.plan_type === 'monthly' || session?.plan_type === 'yearly'
        ? session.plan_type
        : metaPlanType === 'monthly' || metaPlanType === 'yearly'
          ? metaPlanType
          : null;

    if (!resolvedUserId || !resolvedPlanType) {
      const existingEnt = await db
        .prepare(
          `SELECT user_id, licence_type FROM entitlements
           WHERE provider_reference = ? AND licence_type IN ('monthly', 'yearly')`
        )
        .bind(data.subscription_id)
        .first<{ user_id: string; licence_type: SubscriptionPlanType }>();
      if (existingEnt) {
        resolvedUserId = resolvedUserId || existingEnt.user_id;
        resolvedPlanType = resolvedPlanType || existingEnt.licence_type;
      }
    }

    if (resolvedUserId && resolvedPlanType) {
      const currentEnt = await db
        .prepare(
          `SELECT licence_type, status, provider_reference, starts_at, expires_at
           FROM entitlements WHERE user_id = ?`
        )
        .bind(resolvedUserId)
        .first<
          Pick<
            EntitlementRow,
            'licence_type' | 'status' | 'provider_reference' | 'starts_at' | 'expires_at'
          >
        >();

      const isLifetime =
        currentEnt?.licence_type === 'lifetime' && currentEnt?.status === 'active';

      const nextBillingIso =
        data.next_billing_time ||
        data.next_billing_date ||
        getIntervalFallbackExpiryIso(resolvedPlanType, nowMs);

      const sameSub =
        currentEnt?.licence_type === resolvedPlanType &&
        currentEnt?.provider_reference === data.subscription_id;
      const isStaleRenewal =
        sameSub &&
        Boolean(currentEnt?.expires_at) &&
        nextBillingIso <= (currentEnt?.expires_at as string);

      if (session) {
        statements.push(
          db
            .prepare(`UPDATE checkout_sessions SET status = 'completed' WHERE id = ?`)
            .bind(session.id)
        );
      }

      if (!isLifetime && !isStaleRenewal) {
        const amountMinor =
          session?.expected_amount ?? (resolvedPlanType === 'yearly' ? 5900 : 900);
        const nextStartsAt = sameSub && currentEnt?.starts_at ? currentEnt.starts_at : nowIso;

        statements.push(
          db
            .prepare(
              `INSERT INTO subscriptions
               (id, user_id, provider, provider_subscription_id, plan_type, market, currency, amount_minor,
                status, cancel_at_cycle_end, current_period_start, current_period_end, last_payment_id, created_at, updated_at)
               VALUES (?, ?, 'dodo', ?, ?, 'INTL', 'USD', ?, 'active', 0, ?, ?, ?, ?, ?)
               ON CONFLICT(provider_subscription_id) DO UPDATE SET
                 status = 'active',
                 cancel_at_cycle_end = 0,
                 current_period_end = excluded.current_period_end,
                 last_payment_id = COALESCE(excluded.last_payment_id, subscriptions.last_payment_id),
                 updated_at = excluded.updated_at`
            )
            .bind(
              `subrec_${crypto.randomUUID()}`,
              resolvedUserId,
              data.subscription_id,
              resolvedPlanType,
              amountMinor,
              nextStartsAt,
              nextBillingIso,
              data.payment_id ?? null,
              nowIso,
              nowIso
            ),
          db
            .prepare(
              `UPDATE entitlements
               SET plan = 'pro', licence_type = ?, status = 'active',
                   starts_at = ?, expires_at = ?, provider = 'dodo',
                   provider_reference = ?, cancel_at_cycle_end = 0,
                   last_payment_id = COALESCE(?, last_payment_id), updated_at = ?
               WHERE user_id = ?`
            )
            .bind(
              resolvedPlanType,
              nextStartsAt,
              nextBillingIso,
              data.subscription_id,
              data.payment_id ?? null,
              nowIso,
              resolvedUserId
            )
        );
      }
    }
  } else if (
    (eventType === 'subscription.past_due' ||
      eventType === 'subscription.on_hold' ||
      eventType === 'subscription.cancelled' ||
      eventType === 'subscription.updated') &&
    data.subscription_id
  ) {
    const existingEnt = await db
      .prepare(
        `SELECT user_id, licence_type, status, provider_reference, expires_at
         FROM entitlements WHERE provider_reference = ? AND licence_type IN ('monthly', 'yearly')`
      )
      .bind(data.subscription_id)
      .first<
        Pick<
          EntitlementRow,
          'user_id' | 'licence_type' | 'status' | 'provider_reference' | 'expires_at'
        >
      >();

    if (existingEnt) {
      const isLifetime =
        existingEnt.licence_type === 'lifetime' && existingEnt.status === 'active';
      const nextPeriodEnd = data.next_billing_time || data.next_billing_date || null;
      const isStale =
        Boolean(nextPeriodEnd) &&
        Boolean(existingEnt.expires_at) &&
        (nextPeriodEnd as string) < (existingEnt.expires_at as string);
      const isDowngradeOverCancel =
        existingEnt.status === 'cancelled' &&
        (eventType === 'subscription.past_due' || eventType === 'subscription.on_hold');

      if (!isLifetime && !isStale && !isDowngradeOverCancel) {
        const nextStatus =
          eventType === 'subscription.past_due'
            ? 'past_due'
            : eventType === 'subscription.on_hold'
              ? 'paused'
              : eventType === 'subscription.cancelled'
                ? 'cancelled'
                : existingEnt.status;
        const cancelFlag = eventType === 'subscription.cancelled' ? 1 : existingEnt.status === 'cancelled' ? 1 : 0;

        statements.push(
          db
            .prepare(
              `UPDATE entitlements
               SET status = ?, cancel_at_cycle_end = ?, expires_at = COALESCE(?, expires_at), updated_at = ?
               WHERE user_id = ? AND provider_reference = ? AND licence_type IN ('monthly', 'yearly')`
            )
            .bind(nextStatus, cancelFlag, nextPeriodEnd, nowIso, existingEnt.user_id, data.subscription_id),
          db
            .prepare(
              `UPDATE subscriptions
               SET status = ?, cancel_at_cycle_end = ?, current_period_end = COALESCE(?, current_period_end), updated_at = ?
               WHERE provider_subscription_id = ?`
            )
            .bind(
              eventType === 'subscription.on_hold' ? 'on_hold' : nextStatus,
              cancelFlag,
              nextPeriodEnd,
              nowIso,
              data.subscription_id
            )
        );
      }
    }
  } else if (
    (eventType === 'refund.succeeded' ||
      eventType === 'dispute.opened' ||
      eventType === 'dispute.won' ||
      eventType === 'dispute.lost' ||
      eventType === 'dispute.accepted') &&
    data.payment_id
  ) {
    const paymentRow = await db
      .prepare(
        `SELECT id, user_id, provider_payment_id, provider_order_or_subscription_id, amount, refunded_amount, status, plan_type
         FROM payments WHERE provider_payment_id = ?`
      )
      .bind(data.payment_id)
      .first<PaymentRow>();

    if (paymentRow) {
      let shouldRevoke = eventType === 'dispute.lost' || eventType === 'dispute.accepted';

      if (eventType === 'refund.succeeded') {
        const inc = normalizeDodoAmountMinor(data.amount) ?? paymentRow.amount;
        const newRefunded = (paymentRow.refunded_amount ?? 0) + inc;
        shouldRevoke = newRefunded >= paymentRow.amount;
        statements.push(
          db
            .prepare(`UPDATE payments SET status = ?, refunded_amount = ? WHERE id = ?`)
            .bind(shouldRevoke ? 'refunded' : 'partially_refunded', newRefunded, paymentRow.id)
        );
      } else if (eventType === 'dispute.opened') {
        statements.push(
          db
            .prepare(`UPDATE payments SET status = 'disputed', dispute_id = COALESCE(?, dispute_id) WHERE id = ?`)
            .bind(data.dispute_id ?? null, paymentRow.id)
        );
      } else if (eventType === 'dispute.won') {
        statements.push(
          db
            .prepare(`UPDATE payments SET status = 'captured' WHERE id = ? AND status = 'disputed'`)
            .bind(paymentRow.id)
        );
      } else {
        statements.push(
          db
            .prepare(`UPDATE payments SET status = 'dispute_lost', dispute_id = COALESCE(?, dispute_id) WHERE id = ?`)
            .bind(data.dispute_id ?? null, paymentRow.id)
        );
      }

      if (shouldRevoke) {
        const currentEnt = await db
          .prepare(
            `SELECT plan, licence_type, provider_reference, last_payment_id
             FROM entitlements WHERE user_id = ?`
          )
          .bind(paymentRow.user_id)
          .first<
            Pick<EntitlementRow, 'plan' | 'licence_type' | 'provider_reference' | 'last_payment_id'>
          >();

        const matchesCurrent =
          currentEnt &&
          currentEnt.provider_reference === paymentRow.provider_order_or_subscription_id &&
          currentEnt.last_payment_id === data.payment_id;

        if (matchesCurrent) {
          statements.push(
            db
              .prepare(
                `UPDATE entitlements
                 SET plan = 'free', status = 'expired', cancel_at_cycle_end = 0, updated_at = ?
                 WHERE user_id = ? AND provider_reference = ? AND last_payment_id = ?`
              )
              .bind(
                nowIso,
                paymentRow.user_id,
                paymentRow.provider_order_or_subscription_id,
                data.payment_id
              )
          );
        }
      }
    }
  }

  // Only return 200 after the atomic D1 batch commits successfully; if it throws, Dodo retries.
  try {
    await db.batch(statements);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('UNIQUE constraint failed') && msg.includes('webhook_events')) {
      return { duplicate: true, eventType };
    }
    throw err;
  }

  return { duplicate: false, eventType };
}
