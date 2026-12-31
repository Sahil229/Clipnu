import {
  buildAuthoritativeEntitlement,
  ensureDefaultFreeEntitlement,
  findOrCreateUser,
} from './entitlements.js';
import {
  AuthoritativeEntitlement,
  CheckoutPlanType,
  CheckoutSessionRow,
  EntitlementRow,
  Env,
  PaymentRow,
  PublicPricingResponse,
  SubscriptionPlanType,
  VerifiedFirebaseUser,
} from './types.js';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';
export const LIFETIME_INTRO_AMOUNT_CENTS = 6500;
export const LIFETIME_STANDARD_AMOUNT_CENTS = 9000;
export const MONTHLY_AMOUNT_CENTS = 800;
export const MONTHLY_REFERENCE_AMOUNT_CENTS = 1000;
export const YEARLY_AMOUNT_CENTS = 4900;
export const YEARLY_REFERENCE_AMOUNT_CENTS = 6000;
export const EXPECTED_CURRENCY = 'USD';
export const CHECKOUT_SESSION_TTL_MS = 30 * 60_000; // 30 minutes
const DEFAULT_MONTHLY_TOTAL_COUNT = 1200;
const DEFAULT_YEARLY_TOTAL_COUNT = 100;

export class PaymentError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export type FetchLike = typeof fetch;

function requireRazorpayAuth(env: Env): { keyId: string; keySecret: string } {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw new PaymentError(
      'RAZORPAY_NOT_CONFIGURED',
      'Razorpay API credentials are not configured',
      503
    );
  }
  return { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET };
}

function getSubscriptionTotalCount(env: Env, planType: SubscriptionPlanType): number {
  const raw =
    planType === 'yearly'
      ? env.RAZORPAY_YEARLY_TOTAL_COUNT?.trim()
      : env.RAZORPAY_MONTHLY_TOTAL_COUNT?.trim();
  const fallback =
    planType === 'yearly' ? DEFAULT_YEARLY_TOTAL_COUNT : DEFAULT_MONTHLY_TOTAL_COUNT;
  if (!raw) return fallback;
  const parsed = Number(raw);
  const max = planType === 'yearly' ? 100 : 1200;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new PaymentError(
      'INVALID_TOTAL_COUNT',
      `RAZORPAY_${planType.toUpperCase()}_TOTAL_COUNT must be an integer between 1 and ${max}`,
      500
    );
  }
  return parsed;
}

function getSubscriptionPlanConfig(
  env: Env,
  planType: SubscriptionPlanType
): {
  planId: string;
  expectedAmountCents: number;
  expectedPeriod: 'monthly' | 'yearly';
  totalCount: number;
} {
  const planId =
    planType === 'yearly'
      ? env.RAZORPAY_YEARLY_PLAN_ID?.trim()
      : env.RAZORPAY_MONTHLY_PLAN_ID?.trim();
  if (!planId) {
    throw new PaymentError(
      'PLAN_NOT_CONFIGURED',
      `Razorpay ${planType} plan ID is not configured`,
      503
    );
  }
  return {
    planId,
    expectedAmountCents: planType === 'yearly' ? YEARLY_AMOUNT_CENTS : MONTHLY_AMOUNT_CENTS,
    expectedPeriod: planType,
    totalCount: getSubscriptionTotalCount(env, planType),
  };
}

function getIntervalFallbackExpiryIso(planType: SubscriptionPlanType, nowMs = Date.now()): string {
  const days = planType === 'yearly' ? 366 : 31;
  return new Date(nowMs + days * 86400_000).toISOString();
}

export async function getLifetimeOfferState(
  db: D1Database
): Promise<{ introActive: boolean; amountCents: number }> {
  try {
    const row = await db
      .prepare("SELECT value FROM pricing_config WHERE key = 'lifetime_intro_active'")
      .first<{ value: string }>();
    const introActive = !row || row.value.trim().toLowerCase() !== 'false';
    return {
      introActive,
      amountCents: introActive ? LIFETIME_INTRO_AMOUNT_CENTS : LIFETIME_STANDARD_AMOUNT_CENTS,
    };
  } catch {
    // Fallback if pricing_config table is not yet present in an older test fixture
    return {
      introActive: true,
      amountCents: LIFETIME_INTRO_AMOUNT_CENTS,
    };
  }
}

export async function getPublicPricing(
  db: D1Database,
  env: Env
): Promise<PublicPricingResponse> {
  const lifetime = await getLifetimeOfferState(db);
  return {
    currency: EXPECTED_CURRENCY,
    lifetime: {
      amountCents: lifetime.amountCents,
      standardAmountCents: LIFETIME_STANDARD_AMOUNT_CENTS,
      introActive: lifetime.introActive,
    },
    monthly: {
      amountCents: MONTHLY_AMOUNT_CENTS,
      referenceAmountCents: MONTHLY_REFERENCE_AMOUNT_CENTS,
      available: Boolean(env.RAZORPAY_MONTHLY_PLAN_ID?.trim()),
    },
    yearly: {
      amountCents: YEARLY_AMOUNT_CENTS,
      referenceAmountCents: YEARLY_REFERENCE_AMOUNT_CENTS,
      available: Boolean(env.RAZORPAY_YEARLY_PLAN_ID?.trim()),
    },
  };
}

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (normA.length === 0 || normA.length !== normB.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < normA.length; i++) {
    diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeHmacSha256Hex(payload: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toHex(sig);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(digest);
}

export async function verifyOrderPaymentSignature(
  orderId: string,
  paymentId: string,
  secret: string,
  signature: string
): Promise<boolean> {
  const expected = await computeHmacSha256Hex(`${orderId}|${paymentId}`, secret);
  return constantTimeEqualHex(expected, signature);
}

export async function verifySubscriptionPaymentSignature(
  paymentId: string,
  subscriptionId: string,
  secret: string,
  signature: string
): Promise<boolean> {
  const expected = await computeHmacSha256Hex(`${paymentId}|${subscriptionId}`, secret);
  return constantTimeEqualHex(expected, signature);
}

export async function verifyWebhookSignature(
  rawBody: string,
  secret: string,
  signature: string
): Promise<boolean> {
  const expected = await computeHmacSha256Hex(rawBody, secret);
  return constantTimeEqualHex(expected, signature);
}

export async function razorpayRequest<T>(
  env: Env,
  path: string,
  init: { method: 'GET' | 'POST'; body?: Record<string, unknown> },
  fetchFn: FetchLike = fetch
): Promise<T> {
  const { keyId, keySecret } = requireRazorpayAuth(env);
  const basicAuth = btoa(`${keyId}:${keySecret}`);

  const response = await fetchFn(`${RAZORPAY_API_BASE}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/json',
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

  const data = (await response.json().catch(() => null)) as
    | (T & { error?: { description?: string; code?: string } })
    | null;

  if (!response.ok || !data) {
    const desc = data?.error?.description || `Razorpay API error (${response.status})`;
    throw new PaymentError('RAZORPAY_API_ERROR', desc, 502);
  }

  return data;
}

export async function cancelRazorpaySubscriptionSafely(
  env: Env,
  subscriptionId: string,
  fetchFn: FetchLike = fetch
): Promise<void> {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return;
  }
  try {
    await razorpayRequest(
      env,
      `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
      {
        method: 'POST',
        body: { cancel_at_cycle_end: 0 },
      },
      fetchFn
    );
  } catch (err) {
    // Lifetime activation must not fail if prior subscription cancellation fails;
    // log for manual/reconciliation follow-up.
    console.warn(`Failed to auto-cancel prior subscription ${subscriptionId} after Lifetime upgrade:`, err);
  }
}

export async function createLifetimeOrderCheckout(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<{
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
}> {
  const { keyId } = requireRazorpayAuth(env);
  const user = await findOrCreateUser(db, verifiedUser);
  const currentRow = await ensureDefaultFreeEntitlement(db, user.id);
  const currentAuth = buildAuthoritativeEntitlement(user, currentRow, nowMs);

  if (currentAuth.plan === 'pro' && currentAuth.licenceType === 'lifetime') {
    throw new PaymentError('ALREADY_PRO_LIFETIME', 'Account already has an active Pro Lifetime licence', 409);
  }

  const offer = await getLifetimeOfferState(db);
  const receipt = `ck_lt_${nowMs.toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
  const order = await razorpayRequest<{ id: string; amount: number; currency: string }>(
    env,
    '/orders',
    {
      method: 'POST',
      body: {
        amount: offer.amountCents,
        currency: EXPECTED_CURRENCY,
        receipt,
        notes: {
          clipki_user_id: user.id,
          plan_type: 'lifetime',
        },
      },
    },
    fetchFn
  );

  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + CHECKOUT_SESSION_TTL_MS).toISOString();
  await db
    .prepare(
      `INSERT INTO checkout_sessions
       (id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, expires_at, created_at)
       VALUES (?, ?, 'lifetime', ?, ?, ?, 'created', ?, ?)`
    )
    .bind(
      `chk_${crypto.randomUUID()}`,
      user.id,
      order.id,
      offer.amountCents,
      EXPECTED_CURRENCY,
      expiresAtIso,
      nowIso
    )
    .run();

  return {
    orderId: order.id,
    amount: offer.amountCents,
    currency: EXPECTED_CURRENCY,
    keyId,
  };
}

export async function createSubscriptionCheckout(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  planType: SubscriptionPlanType = 'monthly',
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<{
  subscriptionId: string;
  keyId: string;
  planType: SubscriptionPlanType;
  amount: number;
  currency: string;
}> {
  const { keyId } = requireRazorpayAuth(env);
  const planConfig = getSubscriptionPlanConfig(env, planType);

  const user = await findOrCreateUser(db, verifiedUser);
  const currentRow = await ensureDefaultFreeEntitlement(db, user.id);
  const currentAuth = buildAuthoritativeEntitlement(user, currentRow, nowMs);

  if (currentAuth.plan === 'pro' && currentAuth.licenceType === 'lifetime') {
    throw new PaymentError('ALREADY_PRO_LIFETIME', 'Account already has an active Pro Lifetime licence', 409);
  }
  if (
    currentAuth.plan === 'pro' &&
    (currentAuth.licenceType === 'monthly' || currentAuth.licenceType === 'yearly') &&
    currentAuth.status === 'active'
  ) {
    const code =
      currentAuth.licenceType === 'monthly' ? 'ALREADY_PRO_MONTHLY' : 'ALREADY_PRO_SUBSCRIPTION';
    throw new PaymentError(
      code,
      `Account already has an active Pro ${currentAuth.licenceType === 'monthly' ? 'Monthly' : 'Yearly'} subscription`,
      409
    );
  }

  // Validate Razorpay Plan currency, amount, and interval before creating subscription
  const rzpPlan = await razorpayRequest<{
    id: string;
    period?: string;
    interval?: number;
    item?: { amount?: number; currency?: string };
  }>(env, `/plans/${encodeURIComponent(planConfig.planId)}`, { method: 'GET' }, fetchFn);

  if (
    rzpPlan.item?.currency !== EXPECTED_CURRENCY ||
    rzpPlan.item?.amount !== planConfig.expectedAmountCents ||
    (rzpPlan.period && rzpPlan.period !== planConfig.expectedPeriod)
  ) {
    throw new PaymentError(
      'INVALID_RAZORPAY_PLAN',
      `Configured Razorpay ${planType} plan does not match expected ${EXPECTED_CURRENCY} ${planConfig.expectedAmountCents} cents`,
      502
    );
  }

  const subscription = await razorpayRequest<{ id: string }>(
    env,
    '/subscriptions',
    {
      method: 'POST',
      body: {
        plan_id: planConfig.planId,
        total_count: planConfig.totalCount,
        customer_notify: 1,
        notes: {
          clipki_user_id: user.id,
          plan_type: planType,
        },
      },
    },
    fetchFn
  );

  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + CHECKOUT_SESSION_TTL_MS).toISOString();
  await db
    .prepare(
      `INSERT INTO checkout_sessions
       (id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'created', ?, ?)`
    )
    .bind(
      `chk_${crypto.randomUUID()}`,
      user.id,
      planType,
      subscription.id,
      planConfig.expectedAmountCents,
      EXPECTED_CURRENCY,
      expiresAtIso,
      nowIso
    )
    .run();

  return {
    subscriptionId: subscription.id,
    keyId,
    planType,
    amount: planConfig.expectedAmountCents,
    currency: EXPECTED_CURRENCY,
  };
}

export async function createMonthlySubscriptionCheckout(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<{
  subscriptionId: string;
  keyId: string;
  planType: SubscriptionPlanType;
  amount: number;
  currency: string;
}> {
  return createSubscriptionCheckout(db, env, verifiedUser, 'monthly', fetchFn, nowMs);
}

export async function verifyCheckoutPayment(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  input: {
    planType: CheckoutPlanType;
    paymentId: string;
    orderId?: string;
    subscriptionId?: string;
    signature: string;
  },
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<AuthoritativeEntitlement> {
  const { keySecret } = requireRazorpayAuth(env);
  const user = await findOrCreateUser(db, verifiedUser);
  const providerRef =
    input.planType === 'lifetime' ? input.orderId?.trim() : input.subscriptionId?.trim();

  if (!providerRef || !input.paymentId?.trim() || !input.signature?.trim()) {
    throw new PaymentError('INVALID_VERIFY_PAYLOAD', 'Missing required Razorpay verification fields', 400);
  }

  const session = await db
    .prepare(
      `SELECT id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, expires_at, created_at
       FROM checkout_sessions WHERE provider_reference = ?`
    )
    .bind(providerRef)
    .first<CheckoutSessionRow>();

  if (!session || session.user_id !== user.id || session.plan_type !== input.planType) {
    throw new PaymentError('CHECKOUT_SESSION_NOT_FOUND', 'Matching checkout session not found for user', 404);
  }

  const signatureValid =
    input.planType === 'lifetime'
      ? await verifyOrderPaymentSignature(providerRef, input.paymentId, keySecret, input.signature)
      : await verifySubscriptionPaymentSignature(
          input.paymentId,
          providerRef,
          keySecret,
          input.signature
        );

  if (!signatureValid) {
    throw new PaymentError('INVALID_PAYMENT_SIGNATURE', 'Razorpay payment signature verification failed', 400);
  }

  const payment = await razorpayRequest<{
    id: string;
    amount: number;
    currency: string;
    status: string;
    order_id?: string;
  }>(env, `/payments/${encodeURIComponent(input.paymentId)}`, { method: 'GET' }, fetchFn);

  // Reject expired unpaid sessions, but never reject an already-captured payment
  if (session.status !== 'completed' && session.expires_at) {
    const sessionExpiryMs = Date.parse(session.expires_at);
    if (Number.isFinite(sessionExpiryMs) && sessionExpiryMs <= nowMs && payment.status !== 'captured') {
      throw new PaymentError(
        'CHECKOUT_SESSION_EXPIRED',
        'Checkout session has expired. Please start a new checkout.',
        400
      );
    }
  }

  if (
    payment.status !== 'captured' ||
    payment.amount !== session.expected_amount ||
    payment.currency !== session.expected_currency
  ) {
    throw new PaymentError(
      'PAYMENT_NOT_CAPTURED',
      'Payment is not captured with expected amount and currency',
      400
    );
  }

  if (input.planType === 'lifetime' && payment.order_id !== providerRef) {
    throw new PaymentError(
      'PAYMENT_ORDER_MISMATCH',
      'Payment order_id does not match checkout session order',
      400
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const currentEntitlement = await ensureDefaultFreeEntitlement(db, user.id);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO payments
         (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, created_at)
         VALUES (?, ?, 'razorpay', ?, ?, ?, ?, 'captured', ?, 'checkout.verify', ?)`
      )
      .bind(
        `pay_${crypto.randomUUID()}`,
        user.id,
        payment.id,
        providerRef,
        payment.amount,
        payment.currency,
        input.planType,
        nowIso
      ),
    db
      .prepare(`UPDATE checkout_sessions SET status = 'completed' WHERE id = ?`)
      .bind(session.id),
  ];

  const isAlreadyActiveLifetime =
    currentEntitlement.plan === 'pro' &&
    currentEntitlement.licence_type === 'lifetime' &&
    currentEntitlement.status === 'active';

  let priorSubToCancel: string | null = null;

  if (input.planType === 'lifetime') {
    if (
      (currentEntitlement.licence_type === 'monthly' ||
        currentEntitlement.licence_type === 'yearly') &&
      currentEntitlement.provider_reference?.startsWith('sub_') &&
      currentEntitlement.cancel_at_cycle_end !== 1
    ) {
      priorSubToCancel = currentEntitlement.provider_reference;
    }

    statements.push(
      db
        .prepare(
          `UPDATE entitlements
           SET plan = 'pro', licence_type = 'lifetime', status = 'active',
               starts_at = ?, expires_at = NULL, provider = 'razorpay',
               provider_reference = ?, cancel_at_cycle_end = 0, last_payment_id = ?, updated_at = ?
           WHERE user_id = ?`
        )
        .bind(nowIso, providerRef, payment.id, nowIso, user.id)
    );
  } else if (!isAlreadyActiveLifetime) {
    const subDetails = await razorpayRequest<{ id: string; status?: string; current_end?: number }>(
      env,
      `/subscriptions/${encodeURIComponent(providerRef)}`,
      { method: 'GET' },
      fetchFn
    );
    if (
      subDetails.status &&
      ['cancelled', 'halted', 'expired'].includes(subDetails.status)
    ) {
      throw new PaymentError(
        'SUBSCRIPTION_NOT_ACTIVE',
        'Subscription is no longer active',
        400
      );
    }

    const expiresAt = subDetails.current_end
      ? new Date(subDetails.current_end * 1000).toISOString()
      : getIntervalFallbackExpiryIso(input.planType, nowMs);

    statements.push(
      db
        .prepare(
          `UPDATE entitlements
           SET plan = 'pro', licence_type = ?, status = 'active',
               starts_at = CASE WHEN licence_type = ? AND provider_reference = ? THEN starts_at ELSE ? END,
               expires_at = ?, provider = 'razorpay',
               provider_reference = ?, cancel_at_cycle_end = 0, last_payment_id = ?, updated_at = ?
           WHERE user_id = ?`
        )
        .bind(
          input.planType,
          input.planType,
          providerRef,
          nowIso,
          expiresAt,
          providerRef,
          payment.id,
          nowIso,
          user.id
        )
    );
  }

  await db.batch(statements);

  if (priorSubToCancel) {
    await cancelRazorpaySubscriptionSafely(env, priorSubToCancel, fetchFn);
  }

  const updated = await ensureDefaultFreeEntitlement(db, user.id);
  return buildAuthoritativeEntitlement(user, updated, nowMs);
}

export async function cancelUserSubscription(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<AuthoritativeEntitlement> {
  const user = await findOrCreateUser(db, verifiedUser);
  const row = await ensureDefaultFreeEntitlement(db, user.id);

  if (
    (row.licence_type !== 'monthly' && row.licence_type !== 'yearly') ||
    row.plan !== 'pro' ||
    !row.provider_reference
  ) {
    throw new PaymentError(
      'NO_ACTIVE_SUBSCRIPTION',
      'No active subscription found to cancel',
      400
    );
  }

  if (row.cancel_at_cycle_end === 1 || row.status === 'cancelled') {
    return buildAuthoritativeEntitlement(user, row, nowMs);
  }

  await razorpayRequest(
    env,
    `/subscriptions/${encodeURIComponent(row.provider_reference)}/cancel`,
    {
      method: 'POST',
      body: { cancel_at_cycle_end: 1 },
    },
    fetchFn
  );

  const nowIso = new Date(nowMs).toISOString();
  await db
    .prepare(
      `UPDATE entitlements
       SET status = 'cancelled', cancel_at_cycle_end = 1, updated_at = ?
       WHERE user_id = ? AND licence_type IN ('monthly', 'yearly')`
    )
    .bind(nowIso, user.id)
    .run();

  const updated = await ensureDefaultFreeEntitlement(db, user.id);
  return buildAuthoritativeEntitlement(user, updated, nowMs);
}

interface WebhookPayload {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        amount?: number;
        currency?: string;
        status?: string;
        notes?: Record<string, string>;
      };
    };
    subscription?: {
      entity?: {
        id?: string;
        status?: string;
        current_end?: number;
        notes?: Record<string, string>;
      };
    };
    refund?: {
      entity?: {
        id?: string;
        payment_id?: string;
        amount?: number;
      };
    };
  };
}

function unixToIso(ts?: number): string | null {
  return typeof ts === 'number' && Number.isFinite(ts) && ts > 0
    ? new Date(ts * 1000).toISOString()
    : null;
}

export async function processRazorpayWebhook(
  db: D1Database,
  env: Env,
  rawBody: string,
  signatureHeader: string | null,
  eventIdHeader: string | null,
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<{ duplicate: boolean; eventType: string }> {
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    throw new PaymentError(
      'WEBHOOK_NOT_CONFIGURED',
      'Razorpay webhook secret is not configured',
      503
    );
  }
  if (!signatureHeader) {
    throw new PaymentError('MISSING_WEBHOOK_SIGNATURE', 'Missing X-Razorpay-Signature header', 401);
  }

  const valid = await verifyWebhookSignature(rawBody, webhookSecret, signatureHeader);
  if (!valid) {
    throw new PaymentError('INVALID_WEBHOOK_SIGNATURE', 'Webhook signature verification failed', 401);
  }

  let body: WebhookPayload;
  try {
    body = JSON.parse(rawBody) as WebhookPayload;
  } catch {
    throw new PaymentError('INVALID_WEBHOOK_JSON', 'Webhook body is not valid JSON', 400);
  }

  const eventType = body.event || 'unknown';
  const eventId = eventIdHeader?.trim() || `sha256_${await sha256Hex(rawBody)}`;
  const now = new Date(nowMs).toISOString();

  const existingEvent = await db
    .prepare('SELECT event_id FROM webhook_events WHERE event_id = ?')
    .bind(eventId)
    .first<{ event_id: string }>();

  if (existingEvent) {
    return { duplicate: true, eventType };
  }

  const paymentEntity = body.payload?.payment?.entity;
  const subEntity = body.payload?.subscription?.entity;
  const refundEntity = body.payload?.refund?.entity;

  // Insert webhook_events FIRST in the atomic batch so concurrent duplicates fail immediately
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO webhook_events (event_id, event_type, processed_at, provider, status, attempts, received_at)
         VALUES (?, ?, ?, 'razorpay', 'processed', 1, ?)`
      )
      .bind(eventId, eventType, now, now),
  ];

  let priorSubToCancel: string | null = null;

  if (eventType === 'payment.captured' && paymentEntity?.id && paymentEntity.order_id) {
    const session = await db
      .prepare(
        `SELECT id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, created_at
         FROM checkout_sessions WHERE provider_reference = ?`
      )
      .bind(paymentEntity.order_id)
      .first<CheckoutSessionRow>();

    if (
      session &&
      session.plan_type === 'lifetime' &&
      paymentEntity.amount === session.expected_amount &&
      paymentEntity.currency === session.expected_currency
    ) {
      const currentEnt = await db
        .prepare(
          'SELECT licence_type, provider_reference, cancel_at_cycle_end FROM entitlements WHERE user_id = ?'
        )
        .bind(session.user_id)
        .first<Pick<EntitlementRow, 'licence_type' | 'provider_reference' | 'cancel_at_cycle_end'>>();

      if (
        currentEnt &&
        (currentEnt.licence_type === 'monthly' || currentEnt.licence_type === 'yearly') &&
        currentEnt.provider_reference?.startsWith('sub_') &&
        currentEnt.cancel_at_cycle_end !== 1
      ) {
        priorSubToCancel = currentEnt.provider_reference;
      }

      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO payments
             (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, created_at)
             VALUES (?, ?, 'razorpay', ?, ?, ?, ?, 'captured', 'lifetime', ?, ?)`
          )
          .bind(
            `pay_${crypto.randomUUID()}`,
            session.user_id,
            paymentEntity.id,
            session.provider_reference,
            paymentEntity.amount,
            paymentEntity.currency,
            eventId,
            now
          ),
        db
          .prepare(`UPDATE checkout_sessions SET status = 'completed' WHERE id = ?`)
          .bind(session.id),
        db
          .prepare(
            `UPDATE entitlements
             SET plan = 'pro', licence_type = 'lifetime', status = 'active',
                 starts_at = ?, expires_at = NULL, provider = 'razorpay',
                 provider_reference = ?, cancel_at_cycle_end = 0, last_payment_id = ?, updated_at = ?
             WHERE user_id = ?`
          )
          .bind(now, session.provider_reference, paymentEntity.id, now, session.user_id)
      );
    }
  } else if (
    eventType === 'subscription.authenticated' &&
    subEntity?.id
  ) {
    // Mandate / authorization completed; do NOT grant Pro access until activated/charged.
    const session = await db
      .prepare(`SELECT id FROM checkout_sessions WHERE provider_reference = ?`)
      .bind(subEntity.id)
      .first<{ id: string }>();
    if (session && paymentEntity?.id) {
      // Optionally log auth payment attempt only — entitlement remains unchanged until subscription.activated/charged.
    }
  } else if (
    (eventType === 'subscription.activated' || eventType === 'subscription.charged') &&
    subEntity?.id
  ) {
    const session = await db
      .prepare(
        `SELECT id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, created_at
         FROM checkout_sessions WHERE provider_reference = ?`
      )
      .bind(subEntity.id)
      .first<CheckoutSessionRow>();

    let resolvedUserId: string | null = null;
    let resolvedPlanType: SubscriptionPlanType | null = null;
    let expectedAmount = 0;
    let expectedCurrency = EXPECTED_CURRENCY;

    if (session && (session.plan_type === 'monthly' || session.plan_type === 'yearly')) {
      resolvedUserId = session.user_id;
      resolvedPlanType = session.plan_type;
      expectedAmount = session.expected_amount;
      expectedCurrency = session.expected_currency;
    } else {
      // Fallback lookup through entitlements if checkout_sessions row is unavailable
      const fallbackEnt = await db
        .prepare(
          `SELECT user_id, licence_type FROM entitlements
           WHERE provider_reference = ? AND licence_type IN ('monthly', 'yearly')`
        )
        .bind(subEntity.id)
        .first<{ user_id: string; licence_type: SubscriptionPlanType }>();
      if (fallbackEnt) {
        resolvedUserId = fallbackEnt.user_id;
        resolvedPlanType = fallbackEnt.licence_type;
        expectedAmount =
          resolvedPlanType === 'yearly' ? YEARLY_AMOUNT_CENTS : MONTHLY_AMOUNT_CENTS;
      }
    }

    if (resolvedUserId && resolvedPlanType) {
      const amountValid =
        !paymentEntity ||
        (paymentEntity.amount === expectedAmount && paymentEntity.currency === expectedCurrency);

      if (amountValid) {
        if (paymentEntity?.id) {
          statements.push(
            db
              .prepare(
                `INSERT OR IGNORE INTO payments
                 (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, created_at)
                 VALUES (?, ?, 'razorpay', ?, ?, ?, ?, 'captured', ?, ?, ?)`
              )
              .bind(
                `pay_${crypto.randomUUID()}`,
                resolvedUserId,
                paymentEntity.id,
                subEntity.id,
                paymentEntity.amount ?? expectedAmount,
                paymentEntity.currency ?? expectedCurrency,
                resolvedPlanType,
                eventId,
                now
              )
          );
        }

        const currentEnt = await db
          .prepare(
            'SELECT licence_type, status, provider_reference, starts_at, expires_at FROM entitlements WHERE user_id = ?'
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

        if (session) {
          statements.push(
            db
              .prepare(`UPDATE checkout_sessions SET status = 'completed' WHERE id = ?`)
              .bind(session.id)
          );
        }

        if (!isLifetime) {
          const newExpiresAt =
            unixToIso(subEntity.current_end) ??
            getIntervalFallbackExpiryIso(resolvedPlanType, nowMs);

          const sameSub =
            currentEnt?.licence_type === resolvedPlanType &&
            currentEnt?.provider_reference === subEntity.id;
          const isStaleRenewal =
            sameSub &&
            Boolean(currentEnt?.expires_at) &&
            newExpiresAt <= (currentEnt?.expires_at as string);

          if (!isStaleRenewal) {
            const nextStartsAt = sameSub && currentEnt?.starts_at ? currentEnt.starts_at : now;
            statements.push(
              db
                .prepare(
                  `UPDATE entitlements
                   SET plan = 'pro', licence_type = ?, status = 'active',
                       starts_at = ?, expires_at = ?, provider = 'razorpay',
                       provider_reference = ?, cancel_at_cycle_end = 0,
                       last_payment_id = COALESCE(?, last_payment_id), updated_at = ?
                   WHERE user_id = ?`
                )
                .bind(
                  resolvedPlanType,
                  nextStartsAt,
                  newExpiresAt,
                  subEntity.id,
                  paymentEntity?.id ?? null,
                  now,
                  resolvedUserId
                )
            );
          }
        }
      }
    }
  } else if (
    (eventType === 'subscription.pending' ||
      eventType === 'subscription.halted' ||
      eventType === 'subscription.paused' ||
      eventType === 'subscription.resumed' ||
      eventType === 'subscription.cancelled' ||
      eventType === 'subscription.completed') &&
    subEntity?.id
  ) {
    const session = await db
      .prepare(`SELECT user_id FROM checkout_sessions WHERE provider_reference = ?`)
      .bind(subEntity.id)
      .first<{ user_id: string }>();

    let resolvedUserId = session?.user_id ?? null;
    if (!resolvedUserId) {
      const fallbackEnt = await db
        .prepare(
          `SELECT user_id FROM entitlements
           WHERE provider_reference = ? AND licence_type IN ('monthly', 'yearly')`
        )
        .bind(subEntity.id)
        .first<{ user_id: string }>();
      resolvedUserId = fallbackEnt?.user_id ?? null;
    }

    if (resolvedUserId) {
      const currentEnt = await db
        .prepare(
          'SELECT licence_type, status, provider_reference, expires_at FROM entitlements WHERE user_id = ?'
        )
        .bind(resolvedUserId)
        .first<Pick<EntitlementRow, 'licence_type' | 'status' | 'provider_reference' | 'expires_at'>>();

      const isLifetime =
        currentEnt?.licence_type === 'lifetime' && currentEnt?.status === 'active';

      const nextExpiresAt = unixToIso(subEntity.current_end);
      const isStaleCycleEvent =
        Boolean(nextExpiresAt) &&
        Boolean(currentEnt?.expires_at) &&
        (nextExpiresAt as string) < (currentEnt?.expires_at as string);
      const isDowngradeOverCancel =
        currentEnt?.status === 'cancelled' &&
        (eventType === 'subscription.pending' ||
          eventType === 'subscription.halted' ||
          eventType === 'subscription.paused');

      if (
        !isLifetime &&
        currentEnt?.provider_reference === subEntity.id &&
        !isStaleCycleEvent &&
        !isDowngradeOverCancel
      ) {
        const nextStatus =
          eventType === 'subscription.pending'
            ? 'past_due'
            : eventType === 'subscription.halted' || eventType === 'subscription.paused'
              ? 'paused'
              : eventType === 'subscription.resumed'
                ? 'active'
                : 'cancelled';

        const cancelFlag =
          eventType === 'subscription.cancelled' || eventType === 'subscription.completed' ? 1 : 0;

        statements.push(
          db
            .prepare(
              `UPDATE entitlements
               SET status = ?,
                   cancel_at_cycle_end = ?,
                   expires_at = COALESCE(?, expires_at),
                   updated_at = ?
               WHERE user_id = ? AND licence_type IN ('monthly', 'yearly') AND provider_reference = ?`
            )
            .bind(nextStatus, cancelFlag, nextExpiresAt, now, resolvedUserId, subEntity.id)
        );
      }
    }
  } else if (eventType === 'payment.failed' && paymentEntity?.id) {
    const refId = subEntity?.id || paymentEntity.order_id;
    if (refId) {
      const session = await db
        .prepare(`SELECT user_id, plan_type FROM checkout_sessions WHERE provider_reference = ?`)
        .bind(refId)
        .first<{ user_id: string; plan_type: string }>();
      let resolvedUserId = session?.user_id ?? null;
      let resolvedPlanType = session?.plan_type ?? null;
      if (!resolvedUserId) {
        const fallbackEnt = await db
          .prepare(`SELECT user_id, licence_type FROM entitlements WHERE provider_reference = ?`)
          .bind(refId)
          .first<{ user_id: string; licence_type: string }>();
        if (fallbackEnt && fallbackEnt.licence_type !== 'none') {
          resolvedUserId = fallbackEnt.user_id;
          resolvedPlanType = fallbackEnt.licence_type;
        }
      }
      if (resolvedUserId && resolvedPlanType) {
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO payments
               (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, created_at)
               VALUES (?, ?, 'razorpay', ?, ?, ?, ?, 'failed', ?, ?, ?)`
            )
            .bind(
              `pay_${crypto.randomUUID()}`,
              resolvedUserId,
              paymentEntity.id,
              refId,
              paymentEntity.amount ?? 0,
              paymentEntity.currency ?? EXPECTED_CURRENCY,
              resolvedPlanType,
              eventId,
              now
            )
        );
      }
    }
  } else if (
    eventType === 'refund.processed' ||
    eventType === 'payment.dispute.created' ||
    eventType === 'payment.dispute.won' ||
    eventType === 'payment.dispute.lost'
  ) {
    const targetPaymentId = refundEntity?.payment_id || paymentEntity?.id;
    if (targetPaymentId) {
      const paymentRow = await db
        .prepare(
          `SELECT id, user_id, provider_payment_id, provider_order_or_subscription_id, amount, refunded_amount, status, plan_type
           FROM payments WHERE provider_payment_id = ?`
        )
        .bind(targetPaymentId)
        .first<PaymentRow>();

      if (paymentRow) {
        let shouldRevoke = eventType === 'payment.dispute.lost';

        if (eventType === 'refund.processed') {
          const refundIncrement =
            typeof refundEntity?.amount === 'number' && refundEntity.amount > 0
              ? refundEntity.amount
              : paymentRow.amount;
          const newRefundedAmount = (paymentRow.refunded_amount ?? 0) + refundIncrement;
          shouldRevoke = newRefundedAmount >= paymentRow.amount;
          const nextPayStatus = shouldRevoke ? 'refunded' : 'partially_refunded';

          statements.push(
            db
              .prepare(`UPDATE payments SET status = ?, refunded_amount = ? WHERE id = ?`)
              .bind(nextPayStatus, newRefundedAmount, paymentRow.id)
          );
        } else if (eventType === 'payment.dispute.created') {
          statements.push(
            db
              .prepare(`UPDATE payments SET status = 'disputed' WHERE id = ?`)
              .bind(paymentRow.id)
          );
        } else if (eventType === 'payment.dispute.won') {
          statements.push(
            db
              .prepare(`UPDATE payments SET status = 'captured' WHERE id = ? AND status = 'disputed'`)
              .bind(paymentRow.id)
          );
        } else {
          statements.push(
            db
              .prepare(`UPDATE payments SET status = 'dispute_lost' WHERE id = ?`)
              .bind(paymentRow.id)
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

          const matchesCurrentEntitlement =
            currentEnt &&
            currentEnt.provider_reference === paymentRow.provider_order_or_subscription_id &&
            currentEnt.last_payment_id === targetPaymentId;

          if (matchesCurrentEntitlement) {
            statements.push(
              db
                .prepare(
                  `UPDATE entitlements
                   SET plan = 'free', status = 'expired', cancel_at_cycle_end = 0, updated_at = ?
                   WHERE user_id = ? AND provider_reference = ? AND last_payment_id = ?`
                )
                .bind(
                  now,
                  paymentRow.user_id,
                  paymentRow.provider_order_or_subscription_id,
                  targetPaymentId
                )
            );
          }
        }
      }
    }
  }

  try {
    await db.batch(statements);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('UNIQUE constraint failed') && msg.includes('webhook_events')) {
      return { duplicate: true, eventType };
    }
    throw err;
  }

  if (priorSubToCancel) {
    await cancelRazorpaySubscriptionSafely(env, priorSubToCancel, fetchFn);
  }

  return { duplicate: false, eventType };
}
