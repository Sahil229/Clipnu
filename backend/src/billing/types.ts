export type BillingMarket = 'IN' | 'INTL';
export type BillingProvider = 'razorpay' | 'dodo';
export type BillingCurrency = 'INR' | 'USD';
export type BillingPlanId = 'free' | 'monthly' | 'yearly' | 'lifetime';
export type PaidPlanId = Exclude<BillingPlanId, 'free'>;
export type BillingInterval = 'none' | 'month' | 'year' | 'one_time';

export type EligibilityStatus =
  | 'eligible'
  | 'eligible_pending_confirmation'
  | 'confirmation_required'
  | 'mismatch_fallback_intl'
  | 'international';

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
  providerProductOrPlanEnvKey: string | null;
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
  eligibilityStatus: EligibilityStatus;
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

export interface BillingCustomerRow {
  user_id: string;
  declared_country: string | null;
  verified_country: string | null;
  razorpay_customer_id: string | null;
  dodo_customer_id: string | null;
  country_mismatch_flag: number;
  updated_at: string;
}

export interface SubscriptionRecordRow {
  id: string;
  user_id: string;
  provider: BillingProvider;
  provider_subscription_id: string;
  plan_type: 'monthly' | 'yearly';
  market: BillingMarket;
  currency: BillingCurrency;
  amount_minor: number;
  status: 'active' | 'past_due' | 'on_hold' | 'paused' | 'cancelled' | 'expired';
  cancel_at_cycle_end: number;
  current_period_start: string | null;
  current_period_end: string | null;
  last_payment_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BillingCheckoutSessionResponse {
  sessionId: string;
  provider: BillingProvider;
  market: BillingMarket;
  planType: PaidPlanId;
  currency: BillingCurrency;
  amountMinor: number;
  displayPrice: string;
  offerLabel: string;
  status: 'foundation_pending' | 'created';
  checkoutEnabled: boolean;
  providerMode: 'unwired_phase2' | 'test_mode';
  mode?: 'modal' | 'redirect';
  keyId?: string;
  orderId?: string | null;
  subscriptionId?: string | null;
  checkoutUrl?: string | null;
  eligibility: MarketEligibilityResult;
  expiresAt: string;
  message: string;
}

export interface SubscriptionStatusResponse {
  hasSubscription: boolean;
  plan: 'free' | 'pro';
  licenceType: 'none' | 'monthly' | 'yearly' | 'lifetime';
  status: 'active' | 'paused' | 'past_due' | 'on_hold' | 'cancelled' | 'expired';
  provider: BillingProvider | string | null;
  market: BillingMarket | null;
  currency: BillingCurrency | null;
  amountMinor: number | null;
  cancelAtCycleEnd: boolean;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  providerSubscriptionId: string | null;
  source: 'subscriptions' | 'entitlements_legacy';
}
