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
