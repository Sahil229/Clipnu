import {
  buildAuthoritativeEntitlement,
  ensureDefaultFreeEntitlement,
  findOrCreateUser,
} from '../entitlements.js';
import { Env, VerifiedFirebaseUser } from '../types.js';
import {
  getPaidPlanPrice,
  LAUNCH_OFFER_LABEL,
  resolvePlanCatalogForMarket,
} from './catalog.js';
import { normalizeCountryCode, resolveMarketEligibility } from './market.js';
import {
  cancelDodoSubscription,
  createDodoCheckoutSession,
  requireDodoTestConfig,
} from './providers/dodo.js';
import {
  cancelRazorpayInrSubscription,
  createRazorpayInrCheckoutSession,
  requireRazorpayTestCredentials,
} from './providers/razorpayInr.js';
import { FetchLike } from '../razorpay.js';
import {
  BillingCheckoutSessionResponse,
  BillingCustomerRow,
  BillingPlanId,
  PaidPlanId,
  PublicRegionalPricingV2Response,
  RegionalPlanPrice,
  SubscriptionRecordRow,
  SubscriptionStatusResponse,
} from './types.js';

export const V2_CHECKOUT_SESSION_TTL_MS = 30 * 60_000; // 30 minutes

const FORBIDDEN_CLIENT_FIELDS = [
  'amount',
  'amountMinor',
  'amountCents',
  'price',
  'currency',
  'provider',
  'market',
  'userId',
  'user_id',
  'planId',
  'plan_id',
  'productId',
  'product_id',
  'entitlement',
  'licenceType',
  'status',
] as const;

export class BillingFoundationError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export async function getBillingCustomer(
  db: D1Database,
  userId: string
): Promise<BillingCustomerRow | null> {
  try {
    return await db
      .prepare(
        `SELECT user_id, declared_country, verified_country, razorpay_customer_id, dodo_customer_id, country_mismatch_flag, updated_at
         FROM billing_customers WHERE user_id = ?`
      )
      .bind(userId)
      .first<BillingCustomerRow>();
  } catch {
    // Graceful fallback if migration 0008 has not been applied in an older test fixture
    return null;
  }
}

export async function upsertBillingCustomerCountry(
  db: D1Database,
  userId: string,
  declaredCountry: string,
  countryMismatch: boolean,
  nowMs = Date.now()
): Promise<void> {
  const nowIso = new Date(nowMs).toISOString();
  const mismatchInt = countryMismatch ? 1 : 0;
  try {
    await db
      .prepare(
        `INSERT INTO billing_customers (user_id, declared_country, verified_country, country_mismatch_flag, updated_at)
         VALUES (?, ?, NULL, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           declared_country = excluded.declared_country,
           country_mismatch_flag = CASE WHEN excluded.country_mismatch_flag = 1 THEN 1 ELSE billing_customers.country_mismatch_flag END,
           updated_at = excluded.updated_at`
      )
      .bind(userId, declaredCountry, mismatchInt, nowIso)
      .run();
  } catch {
    // Keep foundation resilient in pre-0008 test fixtures
  }
}

export function getPublicRegionalPricingV2(
  env: Env,
  input: {
    ipCountry: string | null;
    declaredCountry?: string | null;
    requestedCurrency?: string | null;
    verifiedCountry?: string | null;
    nowMs?: number;
  }
): PublicRegionalPricingV2Response {
  const eligibility = resolveMarketEligibility({
    mode: 'preview',
    ipCountry: input.ipCountry,
    declaredCountry: input.declaredCountry ?? null,
    verifiedCountry: input.verifiedCountry ?? null,
  });

  // Allow explicit currency preview switching on GET /api/v2/pricing?currency=INR|USD
  // Display only: POST /api/v2/checkout/session ALWAYS revalidates market eligibility server-side.
  const normCurrency = input.requestedCurrency?.trim().toUpperCase();
  const displayMarket =
    normCurrency === 'INR'
      ? 'IN'
      : normCurrency === 'USD'
        ? 'INTL'
        : eligibility.market;
  const displayCurrency = displayMarket === 'IN' ? 'INR' : 'USD';
  const displayProvider = displayMarket === 'IN' ? 'razorpay' : 'dodo';

  const plans = resolvePlanCatalogForMarket(displayMarket, env);
  const plansById = {} as Record<BillingPlanId, RegionalPlanPrice>;
  for (const plan of plans) {
    plansById[plan.id] = plan;
  }

  return {
    version: 2,
    offerLabel: LAUNCH_OFFER_LABEL,
    market: displayMarket,
    provider: displayProvider,
    currency: displayCurrency,
    eligibility,
    plans,
    plansById,
    fetchedAt: new Date(input.nowMs ?? Date.now()).toISOString(),
  };
}

export function assertNoClientBillingOverrides(rawBody: Record<string, unknown>): void {
  const rejected: string[] = [];
  for (const key of FORBIDDEN_CLIENT_FIELDS) {
    if (key in rawBody && rawBody[key] !== undefined) {
      rejected.push(key);
    }
  }
  if (rejected.length > 0) {
    throw new BillingFoundationError(
      'CLIENT_PRICE_OVERRIDE_REJECTED',
      'Client-supplied price, currency, provider, market, userId, or entitlement fields are not allowed.',
      400,
      { rejectedFields: rejected }
    );
  }
}

/**
 * Phase 2 authenticated checkout-session foundation.
 * Revalidates market, currency, provider, and authoritative price strictly on the backend.
 * Does NOT call live Razorpay or Dodo APIs in Phase 2.
 */
export async function createFoundationCheckoutSession(
  db: D1Database,
  verifiedUser: VerifiedFirebaseUser,
  input: {
    rawBody: Record<string, unknown>;
    ipCountry: string | null;
    requestOrigin?: string | null;
    env?: Env;
    fetchFn?: FetchLike;
    nowMs?: number;
  }
): Promise<BillingCheckoutSessionResponse> {
  assertNoClientBillingOverrides(input.rawBody);

  const rawPlanType = input.rawBody.planType;
  if (rawPlanType !== 'monthly' && rawPlanType !== 'yearly' && rawPlanType !== 'lifetime') {
    throw new BillingFoundationError(
      'INVALID_PLAN_TYPE',
      'planType must be one of: monthly, yearly, lifetime.',
      400
    );
  }
  const planType: PaidPlanId = rawPlanType;

  const declaredCountry = normalizeCountryCode(input.rawBody.declaredCountry);
  if (!declaredCountry) {
    throw new BillingFoundationError(
      'BILLING_COUNTRY_REQUIRED',
      'Explicit billing country confirmation (ISO 3166-1 alpha-2 code) is required before creating checkout.',
      400
    );
  }

  const nowMs = input.nowMs ?? Date.now();
  const user = await findOrCreateUser(db, verifiedUser);
  const currentEntRow = await ensureDefaultFreeEntitlement(db, user.id);
  const currentAuth = buildAuthoritativeEntitlement(user, currentEntRow, nowMs);

  // Preserve existing Lifetime and active-subscription guards
  if (currentAuth.plan === 'pro' && currentAuth.licenceType === 'lifetime') {
    throw new BillingFoundationError(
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
    throw new BillingFoundationError(
      'ALREADY_PRO_SUBSCRIPTION',
      `Account already has an active Pro ${currentAuth.licenceType === 'monthly' ? 'Monthly' : 'Yearly'} subscription.`,
      409
    );
  }

  const billingCustomer = await getBillingCustomer(db, user.id);
  const eligibility = resolveMarketEligibility({
    mode: 'checkout',
    ipCountry: input.ipCountry,
    declaredCountry,
    verifiedCountry: billingCustomer?.verified_country ?? null,
  });

  const rawIdemKey =
    typeof input.rawBody.idempotencyKey === 'string' && input.rawBody.idempotencyKey.trim()
      ? input.rawBody.idempotencyKey.trim().slice(0, 128)
      : null;

  // Phase 3: Dispatch eligible India (INR) checkouts to Razorpay TEST-MODE adapter when configured
  if (eligibility.market === 'IN' && eligibility.provider === 'razorpay' && input.env) {
    const hasAnyRazorpayConfig = Boolean(
      input.env.RAZORPAY_KEY_ID?.trim() || input.env.RAZORPAY_KEY_SECRET?.trim()
    );
    if (hasAnyRazorpayConfig) {
      // Fail safely on live keys or production env before touching Razorpay API
      requireRazorpayTestCredentials(input.env);
      return createRazorpayInrCheckoutSession(db, input.env, verifiedUser, {
        planType,
        eligibility,
        idempotencyKey: rawIdemKey,
        fetchFn: input.fetchFn,
        nowMs,
      });
    }
  }

  // Phase 4: Dispatch eligible International (USD) checkouts to Dodo TEST-MODE adapter when enabled
  if (eligibility.market === 'INTL' && eligibility.provider === 'dodo' && input.env) {
    if (input.env.DODO_ENABLED?.trim().toLowerCase() === 'true') {
      requireDodoTestConfig(input.env);
      return createDodoCheckoutSession(db, input.env, verifiedUser, {
        planType,
        eligibility,
        declaredCountry,
        idempotencyKey: rawIdemKey,
        requestOrigin: input.requestOrigin,
        fetchFn: input.fetchFn,
        nowMs,
      });
    }
  }

  const priced = getPaidPlanPrice(eligibility.market, planType);
  const sessionId = `chk2_${crypto.randomUUID()}`;
  const providerReference = `pending_${eligibility.provider}_${crypto.randomUUID()}`;
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + V2_CHECKOUT_SESSION_TTL_MS).toISOString();

  await upsertBillingCustomerCountry(
    db,
    user.id,
    declaredCountry,
    eligibility.countryMismatch,
    nowMs
  );

  // Persist provider-aware checkout session (Phase 2 foundation record; no provider charge initiated)
  await db
    .prepare(
      `INSERT INTO checkout_sessions
       (id, user_id, plan_type, provider, market, provider_reference, provider_price_id,
        expected_amount, expected_currency, billing_country, ip_country, country_mismatch,
        idempotency_key, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'created', ?, ?)`
    )
    .bind(
      sessionId,
      user.id,
      planType,
      eligibility.provider,
      eligibility.market,
      providerReference,
      priced.amountMinor,
      priced.currency,
      declaredCountry,
      eligibility.ipCountry,
      eligibility.countryMismatch ? 1 : 0,
      rawIdemKey,
      expiresAt,
      nowIso
    )
    .run();

  return {
    sessionId,
    provider: eligibility.provider,
    market: eligibility.market,
    planType,
    currency: priced.currency,
    amountMinor: priced.amountMinor,
    displayPrice: priced.displayPrice,
    offerLabel: priced.offerLabel,
    status: 'foundation_pending',
    checkoutEnabled: false,
    providerMode: 'unwired_phase2',
    eligibility,
    expiresAt,
    message:
      'Checkout session foundation validated and recorded. Live provider checkout activates after Razorpay INR and Dodo Payments launch approval.',
  };
}

export async function getSubscriptionStatusV2(
  db: D1Database,
  verifiedUser: VerifiedFirebaseUser,
  nowMs = Date.now()
): Promise<SubscriptionStatusResponse> {
  const user = await findOrCreateUser(db, verifiedUser);
  const entRow = await ensureDefaultFreeEntitlement(db, user.id);
  const auth = buildAuthoritativeEntitlement(user, entRow, nowMs);

  // Check new provider-neutral subscriptions table first (non-lifetime recurring records)
  let latestSub: SubscriptionRecordRow | null = null;
  try {
    latestSub = await db
      .prepare(
        `SELECT id, user_id, provider, provider_subscription_id, plan_type, market, currency, amount_minor,
                status, cancel_at_cycle_end, current_period_start, current_period_end, last_payment_id, created_at, updated_at
         FROM subscriptions
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .bind(user.id)
      .first<SubscriptionRecordRow>();
  } catch {
    latestSub = null;
  }

  // Lifetime always takes precedence over any historical subscription row
  if (auth.plan === 'pro' && auth.licenceType === 'lifetime') {
    return {
      hasSubscription: false,
      plan: 'pro',
      licenceType: 'lifetime',
      status: 'active',
      provider: entRow.provider,
      market: null,
      currency: null,
      amountMinor: null,
      cancelAtCycleEnd: false,
      currentPeriodStart: entRow.starts_at,
      currentPeriodEnd: null,
      providerSubscriptionId: null,
      source: 'entitlements_legacy',
    };
  }

  if (latestSub) {
    return {
      hasSubscription: true,
      plan: auth.plan,
      licenceType: latestSub.plan_type,
      status: latestSub.status,
      provider: latestSub.provider,
      market: latestSub.market,
      currency: latestSub.currency,
      amountMinor: latestSub.amount_minor,
      cancelAtCycleEnd: Boolean(latestSub.cancel_at_cycle_end),
      currentPeriodStart: latestSub.current_period_start,
      currentPeriodEnd: latestSub.current_period_end,
      providerSubscriptionId: latestSub.provider_subscription_id,
      source: 'subscriptions',
    };
  }

  const hasLegacySub =
    auth.licenceType === 'monthly' || auth.licenceType === 'yearly';

  return {
    hasSubscription: hasLegacySub,
    plan: auth.plan,
    licenceType: auth.licenceType,
    status: auth.status,
    provider: entRow.provider,
    market: null,
    currency: null,
    amountMinor: null,
    cancelAtCycleEnd: auth.cancelAtCycleEnd,
    currentPeriodStart: entRow.starts_at,
    currentPeriodEnd: entRow.expires_at,
    providerSubscriptionId: hasLegacySub ? entRow.provider_reference : null,
    source: 'entitlements_legacy',
  };
}

export async function requestProviderNeutralCancellation(
  db: D1Database,
  verifiedUser: VerifiedFirebaseUser,
  nowMs = Date.now(),
  options?: { env?: Env; fetchFn?: FetchLike }
): Promise<unknown> {
  const status = await getSubscriptionStatusV2(db, verifiedUser, nowMs);

  if (status.licenceType === 'lifetime') {
    throw new BillingFoundationError(
      'LIFETIME_NOT_CANCELLABLE',
      'Lifetime licences are one-time purchases and cannot be cancelled as subscriptions.',
      400
    );
  }

  if (!status.hasSubscription || !status.providerSubscriptionId) {
    throw new BillingFoundationError(
      'NO_ACTIVE_SUBSCRIPTION',
      'No active recurring subscription found to cancel.',
      400
    );
  }

  // Phase 3: Dispatch Razorpay cancellations when test credentials are configured
  if (
    status.provider === 'razorpay' &&
    options?.env &&
    options.env.RAZORPAY_KEY_ID?.trim().startsWith('rzp_test_') &&
    options.env.RAZORPAY_KEY_SECRET?.trim()
  ) {
    return cancelRazorpayInrSubscription(
      db,
      options.env,
      verifiedUser,
      status.providerSubscriptionId,
      options.fetchFn,
      nowMs
    );
  }

  // Phase 4: Dispatch Dodo cancellations when test mode is enabled
  if (
    status.provider === 'dodo' &&
    options?.env &&
    options.env.DODO_ENABLED?.trim().toLowerCase() === 'true'
  ) {
    return cancelDodoSubscription(
      db,
      options.env,
      verifiedUser,
      status.providerSubscriptionId,
      options.fetchFn,
      nowMs
    );
  }

  throw new BillingFoundationError(
    'PROVIDER_CANCELLATION_NOT_WIRED',
    `Cancellation adapter for provider '${status.provider ?? 'unknown'}' will be enabled when provider integrations activate.`,
    501,
    {
      provider: status.provider,
      providerSubscriptionId: status.providerSubscriptionId,
      preservesAccessThrough: status.currentPeriodEnd,
    }
  );
}
