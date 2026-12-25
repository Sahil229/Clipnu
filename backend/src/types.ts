export type PlanType = 'free' | 'pro';
export type LicenceType = 'none' | 'monthly' | 'lifetime';
export type EntitlementStatus = 'active' | 'paused' | 'past_due' | 'cancelled' | 'expired';

export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGINS: string;
  ALLOWED_EXTENSION_IDS?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  RAZORPAY_MONTHLY_PLAN_ID?: string;
  RAZORPAY_MONTHLY_TOTAL_COUNT?: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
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
  plan_type: 'monthly' | 'lifetime';
  provider_reference: string;
  expected_amount: number;
  expected_currency: string;
  status: 'created' | 'completed' | 'failed';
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
  plan_type: 'monthly' | 'lifetime' | null;
  event_reference: string | null;
  created_at: string;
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
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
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
