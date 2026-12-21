export type PlanType = "free" | "pro";
export type LicenceType = "none" | "monthly" | "lifetime";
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
  limits: {
    savedClipsMax: number;
    monthlyExportsMax: number | null;
  };
  features: {
    remaster2k: boolean;
    advancedDeblur: boolean;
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
