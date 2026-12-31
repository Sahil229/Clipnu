export type PlanType = "free" | "pro";
export type LicenceType = "none" | "monthly" | "yearly" | "lifetime";
export type EntitlementStatus =
  | "active"
  | "paused"
  | "past_due"
  | "cancelled"
  | "expired";

export interface AuthoritativeEntitlement {
  userId: string;
  email: string | null;
  plan: PlanType;
  licenceType: LicenceType;
  status: EntitlementStatus;
  startsAt: string;
  expiresAt: string | null;
  cancelAtCycleEnd?: boolean;
  limits: {
    savedClipsMax: number;
    monthlyExportsMax: number | null;
  };
  features: {
    remaster2k: boolean;
    advancedDeblur: boolean;
  };
  usage?: {
    periodKey: string;
    exportsUsed: number;
    exportsRemaining: number | null;
  };
  updatedAt: string;
}

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL || ""
)
  .trim()
  .replace(/\/+$/, "");

export function isApiConfigured(): boolean {
  return Boolean(API_BASE_URL);
}

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export interface PublicPricingResponse {
  currency: "USD";
  lifetime: {
    amountCents: number;
    standardAmountCents: number;
    introActive: boolean;
  };
  monthly: {
    amountCents: number;
    referenceAmountCents: number;
    available: boolean;
  };
  yearly: {
    amountCents: number;
    referenceAmountCents: number;
    available: boolean;
  };
}

export async function fetchPublicPricing(): Promise<PublicPricingResponse> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/pricing`, {
    method: "GET",
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: PublicPricingResponse }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Pricing request failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

// --- Phase 2: Provider-Neutral Regional Pricing V2 Contracts ---

export type BillingMarket = "IN" | "INTL";
export type BillingProvider = "razorpay" | "dodo";
export type BillingCurrency = "INR" | "USD";
export type BillingPlanId = "free" | "monthly" | "yearly" | "lifetime";
export type BillingInterval = "none" | "month" | "year" | "one_time";

export interface RegionalPlanPrice {
  id: BillingPlanId;
  name: string;
  interval: BillingInterval;
  amountMinor: number;
  currency: BillingCurrency;
  displayPrice: string;
  intervalLabel: string | null;
  offerLabel: string;
  provider: BillingProvider | null;
  available: boolean;
  availabilityReason: string | null;
  features: string[];
}

export interface MarketEligibilityResult {
  market: BillingMarket;
  currency: BillingCurrency;
  provider: BillingProvider;
  ipCountry: string | null;
  declaredCountry: string | null;
  verifiedCountry: string | null;
  requiresBillingCountryConfirmation: boolean;
  countryMismatch: boolean;
  manualReviewRecommended: boolean;
  eligibilityStatus:
    | "eligible"
    | "eligible_pending_confirmation"
    | "confirmation_required"
    | "mismatch_fallback_intl"
    | "international";
  reason: string;
}

export interface PublicRegionalPricingV2Response {
  version: 2;
  offerLabel: string;
  market: BillingMarket;
  provider: BillingProvider;
  currency: BillingCurrency;
  eligibility: MarketEligibilityResult;
  plans: RegionalPlanPrice[];
  plansById: Record<BillingPlanId, RegionalPlanPrice>;
  fetchedAt: string;
}

export async function fetchPublicRegionalPricingV2(options?: {
  declaredCountry?: string | null;
  currency?: BillingCurrency | null;
  idToken?: string | null;
}): Promise<PublicRegionalPricingV2Response> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const params = new URLSearchParams();
  if (options?.declaredCountry) {
    params.set("country", options.declaredCountry.trim().toUpperCase());
  }
  if (options?.currency) {
    params.set("currency", options.currency);
  }
  const qs = params.toString();
  const headers: Record<string, string> = {};
  if (options?.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const response = await fetch(
    `${API_BASE_URL}/api/v2/pricing${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      headers,
      cache: "no-store",
    }
  );

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: PublicRegionalPricingV2Response }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Regional pricing request failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export interface SubscriptionStatusV2 {
  hasSubscription: boolean;
  plan: PlanType;
  licenceType: LicenceType;
  status: EntitlementStatus | "on_hold";
  provider: BillingProvider | string | null;
  market: BillingMarket | null;
  currency: BillingCurrency | null;
  amountMinor: number | null;
  cancelAtCycleEnd: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  providerSubscriptionId: string | null;
  source: "subscriptions" | "entitlements_legacy";
}

export async function fetchSubscriptionStatusV2(
  idToken: string
): Promise<SubscriptionStatusV2> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/v2/subscription`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: SubscriptionStatusV2 }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Subscription status request failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export interface CheckoutSessionV2Response {
  sessionId: string;
  provider: BillingProvider;
  market: BillingMarket;
  planType: "monthly" | "yearly" | "lifetime";
  currency: BillingCurrency;
  amountMinor: number;
  displayPrice: string;
  offerLabel: string;
  status: "foundation_pending" | "created";
  checkoutEnabled: boolean;
  providerMode: "unwired_phase2" | "test_mode";
  mode?: "modal" | "redirect";
  keyId?: string;
  orderId?: string | null;
  subscriptionId?: string | null;
  checkoutUrl?: string | null;
  eligibility: MarketEligibilityResult;
  expiresAt: string;
  message: string;
}

export async function createCheckoutSessionV2(
  idToken: string,
  input: {
    planType: "monthly" | "yearly" | "lifetime";
    declaredCountry: string;
    idempotencyKey?: string;
  }
): Promise<CheckoutSessionV2Response> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/v2/checkout/session`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      planType: input.planType,
      declaredCountry: input.declaredCountry.trim().toUpperCase(),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    }),
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: CheckoutSessionV2Response }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Checkout creation failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function verifyCheckoutPaymentV2(
  idToken: string,
  input: {
    planType: "monthly" | "yearly" | "lifetime";
    paymentId: string;
    orderId?: string;
    subscriptionId?: string;
    signature: string;
  }
): Promise<AuthoritativeEntitlement> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/v2/checkout/verify`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: AuthoritativeEntitlement }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Payment verification failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function fetchAuthoritativeEntitlement(
  idToken: string
): Promise<AuthoritativeEntitlement> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/entitlement`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: AuthoritativeEntitlement }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Request failed with status ${response.status}`;
    throw new Error(message);
  }

  return payload.data;
}

export interface LifetimeOrderResponse {
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
}

export async function createLifetimeOrder(
  idToken: string
): Promise<LifetimeOrderResponse> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/checkout/order`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: LifetimeOrderResponse }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Order creation failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function verifyLifetimePayment(
  idToken: string,
  input: {
    orderId: string;
    paymentId: string;
    signature: string;
  }
): Promise<AuthoritativeEntitlement> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/checkout/verify`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      planType: "lifetime",
      orderId: input.orderId,
      paymentId: input.paymentId,
      signature: input.signature,
    }),
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: AuthoritativeEntitlement }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Payment verification failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export interface SubscriptionCheckoutResponse {
  subscriptionId: string;
  keyId: string;
  planType: "monthly" | "yearly";
  amount: number;
  currency: string;
}

export type MonthlySubscriptionResponse = SubscriptionCheckoutResponse;

export async function createSubscriptionCheckout(
  idToken: string,
  planType: "monthly" | "yearly"
): Promise<SubscriptionCheckoutResponse> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/checkout/subscription`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ planType }),
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: SubscriptionCheckoutResponse }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Subscription creation failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function createMonthlySubscription(
  idToken: string
): Promise<SubscriptionCheckoutResponse> {
  return createSubscriptionCheckout(idToken, "monthly");
}

export async function verifySubscriptionPayment(
  idToken: string,
  input: {
    planType: "monthly" | "yearly";
    subscriptionId: string;
    paymentId: string;
    signature: string;
  }
): Promise<AuthoritativeEntitlement> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/checkout/verify`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      planType: input.planType,
      subscriptionId: input.subscriptionId,
      paymentId: input.paymentId,
      signature: input.signature,
    }),
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: AuthoritativeEntitlement }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Payment verification failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function verifyMonthlyPayment(
  idToken: string,
  input: {
    subscriptionId: string;
    paymentId: string;
    signature: string;
  }
): Promise<AuthoritativeEntitlement> {
  return verifySubscriptionPayment(idToken, { ...input, planType: "monthly" });
}

export async function cancelMonthlySubscription(
  idToken: string
): Promise<AuthoritativeEntitlement> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/subscription/cancel`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: AuthoritativeEntitlement }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Subscription cancellation failed (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export interface ProDeviceStatus {
  bound: boolean;
  deviceLabel: string | null;
  lastActiveAt: string | null;
  boundAt: string | null;
  transferCount: number;
}

export async function fetchProDeviceStatus(
  idToken: string
): Promise<ProDeviceStatus> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/device`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: ProDeviceStatus }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Failed to fetch device status (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function releaseProDevice(
  idToken: string
): Promise<{ released: boolean; transferCount: number }> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/device/release`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: { released: boolean; transferCount: number } }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Failed to release device (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export interface ExtensionConnectCodeResponse {
  code: string;
  expiresAt: string;
}

export async function createExtensionConnectCode(
  idToken: string
): Promise<ExtensionConnectCodeResponse> {
  if (!API_BASE_URL) {
    throw new Error("Backend API URL is not configured");
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/extension/code`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: ExtensionConnectCodeResponse }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Failed to generate connection code (${response.status})`;
    throw new Error(message);
  }

  return payload.data;
}

export async function revokeAllExtensionSessions(
  idToken: string
): Promise<void> {
  if (!API_BASE_URL) {
    return;
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/extension/revoke-all`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });

  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: { revoked: boolean } }
    | { ok: false; error?: { code?: string; message?: string } }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const message =
      payload && !payload.ok && payload.error?.message
        ? payload.error.message
        : `Failed to disconnect extensions (${response.status})`;
    throw new Error(message);
  }
}
