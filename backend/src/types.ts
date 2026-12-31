export type PlanType = 'free' | 'pro';
export type SubscriptionPlanType = 'monthly' | 'yearly';
export type CheckoutPlanType = 'monthly' | 'yearly' | 'lifetime';
export type LicenceType = 'none' | 'monthly' | 'yearly' | 'lifetime';
export type EntitlementStatus = 'active' | 'paused' | 'past_due' | 'cancelled' | 'expired';

export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGINS: string;
  ALLOWED_EXTENSION_IDS?: string;
  // Legacy Razorpay USD config (preserved for backwards compatibility during transition)
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  RAZORPAY_MONTHLY_PLAN_ID?: string;
  RAZORPAY_MONTHLY_TOTAL_COUNT?: string;
  RAZORPAY_YEARLY_PLAN_ID?: string;
  RAZORPAY_YEARLY_TOTAL_COUNT?: string;
  // Phase 2+ Regional Billing V2 config (India INR — Razorpay)
  RAZORPAY_INR_MONTHLY_PLAN_ID?: string;
  RAZORPAY_INR_YEARLY_PLAN_ID?: string;
  // Phase 2+ Regional Billing V2 config (International USD — Dodo Payments)
  DODO_ENABLED?: string;
  DODO_ENVIRONMENT?: 'test_mode' | 'live_mode';
  DODO_API_KEY?: string;
  DODO_WEBHOOK_SECRET?: string;
  DODO_MONTHLY_PRODUCT_ID?: string;
  DODO_YEARLY_PRODUCT_ID?: string;
  DODO_LIFETIME_PRODUCT_ID?: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  authTime?: number;
}

export interface UserRow {
  id: string;
  auth_provider_uid: string;
  email: string | null;
  created_at: string;
}

export interface EntitlementRow {
  id: string;
  user_id: string;
  plan: PlanType;
  licence_type: LicenceType;
  status: EntitlementStatus;
  starts_at: string;
  expires_at: string | null;
  provider: string | null;
  provider_reference: string | null;
  cancel_at_cycle_end?: number;
  last_payment_id?: string | null;
  updated_at: string;
}

export interface CheckoutSessionRow {
  id: string;
  user_id: string;
  plan_type: CheckoutPlanType;
  provider_reference: string;
  expected_amount: number;
  expected_currency: string;
  status: 'created' | 'completed' | 'failed';
  expires_at?: string | null;
  created_at: string;
}

export interface PaymentRow {
  id: string;
  user_id: string;
  provider: string;
  provider_payment_id: string;
  provider_order_or_subscription_id: string;
  amount: number;
  refunded_amount?: number;
  currency: string;
  status: string;
  plan_type: CheckoutPlanType | null;
  event_reference: string | null;
  created_at: string;
}

export interface PricingConfigRow {
  key: string;
  value: string;
  updated_at: string;
}

export interface PublicPricingResponse {
  currency: 'USD';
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

export interface ExtensionAuthCodeRow {
  code_hash: string;
  user_id: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface ExtensionSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  extension_id: string | null;
  device_id?: string | null;
  device_label?: string | null;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
}

export interface ProDeviceBindingRow {
  user_id: string;
  device_id: string;
  device_label: string | null;
  active_session_id: string;
  transfer_count: number;
  last_transferred_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AnonymousInstallationRow {
  id: string;
  token_hash: string;
  extension_id: string | null;
  revoked_at: string | null;
  created_at: string;
  last_seen_at: string;
}

export interface UsageSummary {
  periodKey: string;
  exportsUsed: number;
  exportsRemaining: number | null;
}

export interface AuthoritativeEntitlement {
  userId: string;
  email: string | null;
  plan: PlanType;
  licenceType: LicenceType;
  status: EntitlementStatus;
  startsAt: string;
  expiresAt: string | null;
  cancelAtCycleEnd: boolean;
  limits: {
    savedClipsMax: number;
    monthlyExportsMax: number | null;
  };
  features: {
    remaster2k: boolean;
    advancedDeblur: boolean;
  };
  usage?: UsageSummary;
  updatedAt: string;
}
