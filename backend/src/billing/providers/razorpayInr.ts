import {
  buildAuthoritativeEntitlement,
  ensureDefaultFreeEntitlement,
  findOrCreateUser,
} from '../../entitlements.js';
import {
  cancelRazorpaySubscriptionSafely,
  CHECKOUT_SESSION_TTL_MS,
  FetchLike,
  PaymentError,
  razorpayRequest,
  verifyOrderPaymentSignature,
  verifySubscriptionPaymentSignature,
} from '../../razorpay.js';
import {
  AuthoritativeEntitlement,
  CheckoutSessionRow,
  EntitlementRow,
  Env,
  SubscriptionPlanType,
  VerifiedFirebaseUser,
} from '../../types.js';
import { getPaidPlanPrice } from '../catalog.js';
import { getBillingCustomer, upsertBillingCustomerCountry } from '../service.js';
import {
  BillingCheckoutSessionResponse,
  MarketEligibilityResult,
  PaidPlanId,
} from '../types.js';

const DEFAULT_MONTHLY_TOTAL_COUNT = 1200;
const DEFAULT_YEARLY_TOTAL_COUNT = 100;

export interface RazorpayTestCredentials {
  keyId: string;
  keySecret: string;
}

/**
 * Strict Phase 3 TEST-MODE guard.
 * Fails safely if:
 * - ENVIRONMENT is 'production'
 * - RAZORPAY_KEY_ID or RAZORPAY_KEY_SECRET is missing
 * - RAZORPAY_KEY_ID is a live key (not starting with 'rzp_test_')
 */
export function requireRazorpayTestCredentials(env: Env): RazorpayTestCredentials {
  if (env.ENVIRONMENT?.trim().toLowerCase() === 'production') {
    throw new PaymentError(
      'PRODUCTION_CHECKOUT_DISABLED',
      'Phase 3 Razorpay INR checkout is test-mode only and disabled in production.',
      503
    );
  }
  const keyId = env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim() || '';
  if (!keyId || !keySecret) {
    throw new PaymentError(
      'RAZORPAY_NOT_CONFIGURED',
      'Razorpay test API credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not configured.',
      503
    );
  }
  if (!keyId.startsWith('rzp_test_')) {
    throw new PaymentError(
      'RAZORPAY_LIVE_MODE_FORBIDDEN',
      'Live Razorpay credentials are forbidden in Phase 3 test mode. Use an rzp_test_ key.',
      503
    );
  }
  return { keyId, keySecret };
}

export function isRazorpayInrTestPlanConfigured(env: Env, planId: PaidPlanId): boolean {
  if (env.ENVIRONMENT?.trim().toLowerCase() === 'production') return false;
  const keyId = env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = env.RAZORPAY_KEY_SECRET?.trim() || '';
  if (!keyId.startsWith('rzp_test_') || !keySecret) return false;
  if (planId === 'lifetime') return true;
  if (planId === 'monthly') return Boolean(env.RAZORPAY_INR_MONTHLY_PLAN_ID?.trim());
  return Boolean(env.RAZORPAY_INR_YEARLY_PLAN_ID?.trim());
}

function getInrSubscriptionTotalCount(env: Env, planType: SubscriptionPlanType): number {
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

function getInrPlanId(env: Env, planType: SubscriptionPlanType): string {
  const planId =
    planType === 'yearly'
      ? env.RAZORPAY_INR_YEARLY_PLAN_ID?.trim()
      : env.RAZORPAY_INR_MONTHLY_PLAN_ID?.trim();
  if (!planId) {
    throw new PaymentError(
      'PLAN_NOT_CONFIGURED',
      `Razorpay INR ${planType} plan ID (RAZORPAY_INR_${planType.toUpperCase()}_PLAN_ID) is not configured.`,
      503
    );
  }
  return planId;
}

function getIntervalFallbackExpiryIso(planType: SubscriptionPlanType, nowMs: number): string {
  const days = planType === 'yearly' ? 366 : 31;
  return new Date(nowMs + days * 86400_000).toISOString();
}

export async function createRazorpayInrCheckoutSession(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  input: {
    planType: PaidPlanId;
    eligibility: MarketEligibilityResult;
    idempotencyKey: string | null;
    fetchFn?: FetchLike;
    nowMs?: number;
  }
): Promise<BillingCheckoutSessionResponse> {
  const { keyId } = requireRazorpayTestCredentials(env);
  const { planType, eligibility, idempotencyKey } = input;
  const fetchFn = input.fetchFn ?? fetch;
  const nowMs = input.nowMs ?? Date.now();

  if (eligibility.market !== 'IN' || eligibility.provider !== 'razorpay') {
    throw new PaymentError(
      'COUNTRY_NOT_ELIGIBLE_FOR_INR',
      'Account or location is not eligible for India INR Razorpay checkout.',
      400
    );
  }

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

  const priced = getPaidPlanPrice('IN', planType);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + CHECKOUT_SESSION_TTL_MS).toISOString();

  // Idempotency check: return existing active session if client retries with same idempotencyKey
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
      existing.expected_currency === 'INR' &&
      existing.status === 'created'
    ) {
      return {
        sessionId: existing.id,
        provider: 'razorpay',
        market: 'IN',
        planType,
        currency: 'INR',
        amountMinor: existing.expected_amount,
        displayPrice: priced.displayPrice,
        offerLabel: priced.offerLabel,
        status: 'created',
        checkoutEnabled: true,
        providerMode: 'test_mode',
        mode: 'modal',
        keyId,
        orderId: planType === 'lifetime' ? existing.provider_reference : null,
        subscriptionId: planType !== 'lifetime' ? existing.provider_reference : null,
        eligibility,
        expiresAt: existing.expires_at ?? expiresAtIso,
        message: 'Existing Razorpay INR test checkout session reused.',
      };
    }
  }

  let providerReference: string;
  let providerPriceId: string | null = null;

  if (planType === 'lifetime') {
    const receipt = `ck_in_lt_${nowMs.toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
    const order = await razorpayRequest<{ id: string; amount: number; currency: string }>(
      env,
      '/orders',
      {
        method: 'POST',
        body: {
          amount: priced.amountMinor,
          currency: 'INR',
          receipt,
          notes: {
            clipki_user_id: user.id,
            plan_type: 'lifetime',
            market: 'IN',
            mode: 'test',
          },
        },
      },
      fetchFn
    );
    if (order.amount !== priced.amountMinor || order.currency !== 'INR') {
      throw new PaymentError(
        'RAZORPAY_ORDER_MISMATCH',
        'Created Razorpay order does not match expected INR amount.',
        502
      );
    }
    providerReference = order.id;
  } else {
    const planId = getInrPlanId(env, planType);
    const totalCount = getInrSubscriptionTotalCount(env, planType);

    // Authoritatively validate plan currency, amount, and interval on Razorpay before creating subscription
    const rzpPlan = await razorpayRequest<{
      id: string;
      period?: string;
      interval?: number;
      item?: { amount?: number; currency?: string };
    }>(env, `/plans/${encodeURIComponent(planId)}`, { method: 'GET' }, fetchFn);

    if (
      rzpPlan.item?.currency !== 'INR' ||
      rzpPlan.item?.amount !== priced.amountMinor ||
      (rzpPlan.period && rzpPlan.period !== planType)
    ) {
      throw new PaymentError(
        'INVALID_RAZORPAY_PLAN',
        `Configured Razorpay INR ${planType} plan does not match expected INR ${priced.amountMinor} paise / ${planType} period.`,
        502
      );
    }

    const subscription = await razorpayRequest<{ id: string }>(
      env,
      '/subscriptions',
      {
        method: 'POST',
        body: {
          plan_id: planId,
          total_count: totalCount,
          customer_notify: 1,
          notes: {
            clipki_user_id: user.id,
            plan_type: planType,
            market: 'IN',
            mode: 'test',
          },
        },
      },
      fetchFn
    );
    providerReference = subscription.id;
    providerPriceId = planId;
  }

  const sessionId = `chk2_${crypto.randomUUID()}`;
  await upsertBillingCustomerCountry(db, user.id, 'IN', false, nowMs);

  await db
    .prepare(
      `INSERT INTO checkout_sessions
       (id, user_id, plan_type, provider, market, provider_reference, provider_price_id,
        expected_amount, expected_currency, billing_country, ip_country, country_mismatch,
        idempotency_key, status, expires_at, created_at)
       VALUES (?, ?, ?, 'razorpay', 'IN', ?, ?, ?, 'INR', 'IN', ?, 0, ?, 'created', ?, ?)`
    )
    .bind(
      sessionId,
      user.id,
      planType,
      providerReference,
      providerPriceId,
      priced.amountMinor,
      eligibility.ipCountry,
      idempotencyKey,
      expiresAtIso,
      nowIso
    )
    .run();

  return {
    sessionId,
    provider: 'razorpay',
    market: 'IN',
    planType,
    currency: 'INR',
    amountMinor: priced.amountMinor,
    displayPrice: priced.displayPrice,
    offerLabel: priced.offerLabel,
    status: 'created',
    checkoutEnabled: true,
    providerMode: 'test_mode',
    mode: 'modal',
    keyId,
    orderId: planType === 'lifetime' ? providerReference : null,
    subscriptionId: planType !== 'lifetime' ? providerReference : null,
    eligibility,
    expiresAt: expiresAtIso,
    message: 'Razorpay INR test checkout session created.',
  };
}

export async function verifyRazorpayInrCheckoutPayment(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  input: {
    planType: PaidPlanId;
    paymentId: string;
    orderId?: string;
    subscriptionId?: string;
    signature: string;
    fetchFn?: FetchLike;
    nowMs?: number;
  }
): Promise<AuthoritativeEntitlement> {
  const { keySecret } = requireRazorpayTestCredentials(env);
  const fetchFn = input.fetchFn ?? fetch;
  const nowMs = input.nowMs ?? Date.now();
  const user = await findOrCreateUser(db, verifiedUser);

  const providerRef =
    input.planType === 'lifetime'
      ? input.orderId?.trim()
      : input.subscriptionId?.trim();

  if (!providerRef || !input.paymentId?.trim() || !input.signature?.trim()) {
    throw new PaymentError(
      'INVALID_VERIFY_PAYLOAD',
      'Missing required Razorpay verification fields.',
      400
    );
  }

  const session = await db
    .prepare(
      `SELECT id, user_id, plan_type, provider_reference, expected_amount, expected_currency, status, expires_at, created_at
       FROM checkout_sessions WHERE provider_reference = ?`
    )
    .bind(providerRef)
    .first<CheckoutSessionRow>();

  if (
    !session ||
    session.user_id !== user.id ||
    session.plan_type !== input.planType ||
    session.expected_currency !== 'INR'
  ) {
    throw new PaymentError(
      'CHECKOUT_SESSION_NOT_FOUND',
      'Matching INR checkout session not found for user.',
      404
    );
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
    throw new PaymentError(
      'INVALID_PAYMENT_SIGNATURE',
      'Razorpay payment signature verification failed.',
      400
    );
  }

  const payment = await razorpayRequest<{
    id: string;
    amount: number;
    currency: string;
    status: string;
    order_id?: string;
  }>(env, `/payments/${encodeURIComponent(input.paymentId)}`, { method: 'GET' }, fetchFn);

  if (session.status !== 'completed' && session.expires_at) {
    const expiryMs = Date.parse(session.expires_at);
    if (Number.isFinite(expiryMs) && expiryMs <= nowMs && payment.status !== 'captured') {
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
    payment.currency !== 'INR'
  ) {
    throw new PaymentError(
      'PAYMENT_NOT_CAPTURED',
      'Payment is not captured with the expected INR amount.',
      400
    );
  }

  if (input.planType === 'lifetime' && payment.order_id !== providerRef) {
    throw new PaymentError(
      'PAYMENT_ORDER_MISMATCH',
      'Payment order_id does not match checkout session order.',
      400
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const currentEntitlement: EntitlementRow = await ensureDefaultFreeEntitlement(db, user.id);

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO payments
         (id, user_id, provider, provider_payment_id, provider_order_or_subscription_id, amount, currency, status, plan_type, event_reference, market, billing_country, created_at)
         VALUES (?, ?, 'razorpay', ?, ?, ?, 'INR', 'captured', ?, 'v2.checkout.verify', 'IN', 'IN', ?)`
      )
      .bind(
        `pay_${crypto.randomUUID()}`,
        user.id,
        payment.id,
        providerRef,
        payment.amount,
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
    const subDetails = await razorpayRequest<{
      id: string;
      status?: string;
      current_start?: number;
      current_end?: number;
    }>(env, `/subscriptions/${encodeURIComponent(providerRef)}`, { method: 'GET' }, fetchFn);

    if (subDetails.status && ['cancelled', 'halted', 'expired'].includes(subDetails.status)) {
      throw new PaymentError(
        'SUBSCRIPTION_NOT_ACTIVE',
        'Subscription is no longer active.',
        400
      );
    }

    const periodStart =
      typeof subDetails.current_start === 'number' && subDetails.current_start > 0
        ? new Date(subDetails.current_start * 1000).toISOString()
        : nowIso;
    const periodEnd =
      typeof subDetails.current_end === 'number' && subDetails.current_end > 0
        ? new Date(subDetails.current_end * 1000).toISOString()
        : getIntervalFallbackExpiryIso(input.planType, nowMs);

    statements.push(
      db
        .prepare(
          `INSERT INTO subscriptions
           (id, user_id, provider, provider_subscription_id, plan_type, market, currency, amount_minor,
            status, cancel_at_cycle_end, current_period_start, current_period_end, last_payment_id, created_at, updated_at)
           VALUES (?, ?, 'razorpay', ?, ?, 'IN', 'INR', ?, 'active', 0, ?, ?, ?, ?, ?)
           ON CONFLICT(provider_subscription_id) DO UPDATE SET
             status = 'active',
             cancel_at_cycle_end = 0,
             current_period_start = excluded.current_period_start,
             current_period_end = excluded.current_period_end,
             last_payment_id = excluded.last_payment_id,
             updated_at = excluded.updated_at`
        )
        .bind(
          `subrec_${crypto.randomUUID()}`,
          user.id,
          providerRef,
          input.planType,
          session.expected_amount,
          periodStart,
          periodEnd,
          payment.id,
          nowIso,
          nowIso
        ),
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
          periodEnd,
          providerRef,
          payment.id,
          nowIso,
          user.id
        )
    );
  }

  await db.batch(statements);

  // Mark billing customer verified_country = 'IN' on authoritative verified INR payment
  const bc = await getBillingCustomer(db, user.id);
  if (bc && !bc.verified_country) {
    await db
      .prepare(`UPDATE billing_customers SET verified_country = 'IN', updated_at = ? WHERE user_id = ?`)
      .bind(nowIso, user.id)
      .run()
      .catch(() => {});
  }

  if (priorSubToCancel) {
    await cancelRazorpaySubscriptionSafely(env, priorSubToCancel, fetchFn);
  }

  const updated = await ensureDefaultFreeEntitlement(db, user.id);
  return buildAuthoritativeEntitlement(user, updated, nowMs);
}

export async function cancelRazorpayInrSubscription(
  db: D1Database,
  env: Env,
  verifiedUser: VerifiedFirebaseUser,
  providerSubscriptionId: string,
  fetchFn: FetchLike = fetch,
  nowMs = Date.now()
): Promise<AuthoritativeEntitlement> {
  requireRazorpayTestCredentials(env);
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

  await razorpayRequest(
    env,
    `/subscriptions/${encodeURIComponent(providerSubscriptionId)}/cancel`,
    {
      method: 'POST',
      body: { cancel_at_cycle_end: 1 },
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
