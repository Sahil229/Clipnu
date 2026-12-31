import { Env } from '../types.js';
import {
  BillingCurrency,
  BillingInterval,
  BillingMarket,
  BillingPlanId,
  BillingProvider,
  PaidPlanId,
  RegionalPlanPrice,
} from './types.js';

/**
 * Single authoritative source for Clipki's launch-offer label.
 * Do NOT add an invented expiry date or fabricated original/reference price.
 */
export const LAUNCH_OFFER_LABEL = 'Launch Offer';

export interface MarketDefinition {
  market: BillingMarket;
  provider: BillingProvider;
  currency: BillingCurrency;
  symbol: string;
}

export const MARKET_DEFINITIONS: Record<BillingMarket, MarketDefinition> = {
  IN: {
    market: 'IN',
    provider: 'razorpay',
    currency: 'INR',
    symbol: '₹',
  },
  INTL: {
    market: 'INTL',
    provider: 'dodo',
    currency: 'USD',
    symbol: '$',
  },
};

export interface PlanCatalogEntry {
  id: BillingPlanId;
  name: string;
  interval: BillingInterval;
  intervalLabel: string | null;
  amountsMinor: Record<BillingMarket, number>;
  features: string[];
  providerEnvKey: Record<BillingMarket, string | null>;
}

/**
 * Finalised launch-offer pricing catalogue (authoritative server-side minor units).
 * - India (INR, paise): Free ₹0 (0), Monthly ₹299 (29900), Yearly ₹1,999 (199900), Lifetime ₹3,999 (399900)
 * - International (USD, cents): Free $0 (0), Monthly $9 (900), Yearly $59 (5900), Lifetime $119 (11900)
 */
export const BILLING_PLAN_CATALOG: Record<BillingPlanId, PlanCatalogEntry> = {
  free: {
    id: 'free',
    name: 'Free',
    interval: 'none',
    intervalLabel: null,
    amountsMinor: {
      IN: 0,
      INTL: 0,
    },
    features: ['10 saved clips', '6 exports / month', 'YouTube, 1080p, 30 FPS'],
    providerEnvKey: {
      IN: null,
      INTL: null,
    },
  },
  monthly: {
    id: 'monthly',
    name: 'Pro Monthly',
    interval: 'month',
    intervalLabel: '/month',
    amountsMinor: {
      IN: 29900,
      INTL: 900,
    },
    features: ['All Pro creator tools', 'Unlimited exports', 'Flexible monthly billing'],
    providerEnvKey: {
      IN: 'RAZORPAY_INR_MONTHLY_PLAN_ID',
      INTL: 'DODO_MONTHLY_PRODUCT_ID',
    },
  },
  yearly: {
    id: 'yearly',
    name: 'Pro Yearly',
    interval: 'year',
    intervalLabel: '/year',
    amountsMinor: {
      IN: 199900,
      INTL: 5900,
    },
    features: ['All Pro creator tools', 'Unlimited exports', 'Annual billing'],
    providerEnvKey: {
      IN: 'RAZORPAY_INR_YEARLY_PLAN_ID',
      INTL: 'DODO_YEARLY_PRODUCT_ID',
    },
  },
  lifetime: {
    id: 'lifetime',
    name: 'Pro Lifetime',
    interval: 'one_time',
    intervalLabel: 'one-time',
    amountsMinor: {
      IN: 399900,
      INTL: 11900,
    },
    features: [
      '50 saved clips',
      'Unlimited exports',
      'YouTube, Twitch & Kick',
      '2K QHD, 60 FPS & AI Subtitles',
    ],
    providerEnvKey: {
      IN: null, // Razorpay one-time orders do not require a plan ID
      INTL: 'DODO_LIFETIME_PRODUCT_ID',
    },
  },
};

export const PLAN_ORDER: BillingPlanId[] = ['free', 'monthly', 'yearly', 'lifetime'];

export function formatMinorPrice(amountMinor: number, currency: BillingCurrency): string {
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
    return currency === 'INR' ? '₹0' : '$0';
  }
  const major = amountMinor / 100;
  if (currency === 'INR') {
    const formatted = Number.isInteger(major)
      ? major.toLocaleString('en-IN')
      : major.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `₹${formatted}`;
  }
  return Number.isInteger(major) ? `$${major}` : `$${major.toFixed(2)}`;
}

function getProviderAvailability(
  market: BillingMarket,
  planId: BillingPlanId,
  env: Env
): { available: boolean; reason: string | null } {
  if (planId === 'free') {
    return { available: true, reason: null };
  }

  // Phase 3: India (Razorpay) is enabled ONLY in non-production environments
  // with valid rzp_test_ credentials and required INR plan IDs.
  if (market === 'IN') {
    if (env.ENVIRONMENT?.trim().toLowerCase() === 'production') {
      return {
        available: false,
        reason: 'Live India checkout is disabled until both payment providers launch.',
      };
    }
    const keyId = env.RAZORPAY_KEY_ID?.trim() || '';
    const keySecret = env.RAZORPAY_KEY_SECRET?.trim() || '';
    if (!keyId || !keySecret) {
      return {
        available: false,
        reason: 'Razorpay test API credentials are not configured.',
      };
    }
    if (!keyId.startsWith('rzp_test_')) {
      return {
        available: false,
        reason: 'Only Razorpay test keys (rzp_test_) are permitted in Phase 3.',
      };
    }
    const hasInrPlan =
      planId === 'lifetime' ||
      (planId === 'monthly' && Boolean(env.RAZORPAY_INR_MONTHLY_PLAN_ID?.trim())) ||
      (planId === 'yearly' && Boolean(env.RAZORPAY_INR_YEARLY_PLAN_ID?.trim()));
    if (!hasInrPlan) {
      return {
        available: false,
        reason: `Razorpay INR ${planId} plan ID is not yet configured.`,
      };
    }
    return {
      available: true,
      reason: null,
    };
  }

  // Phase 4: International (Dodo Payments) is enabled ONLY in non-production environments
  // with DODO_ENABLED='true', DODO_ENVIRONMENT='test_mode', DODO_API_KEY, and product IDs configured.
  if (env.ENVIRONMENT?.trim().toLowerCase() === 'production') {
    return {
      available: false,
      reason: 'Live international checkout is disabled until onboarding approval and launch.',
    };
  }
  const dodoEnabled = env.DODO_ENABLED?.trim().toLowerCase() === 'true';
  if (!dodoEnabled) {
    return {
      available: false,
      reason: 'Dodo Payments international checkout is awaiting activation.',
    };
  }
  if (env.DODO_ENVIRONMENT?.trim().toLowerCase() !== 'test_mode') {
    return {
      available: false,
      reason: 'Only Dodo test_mode is permitted in Phase 4.',
    };
  }
  if (!env.DODO_API_KEY?.trim()) {
    return {
      available: false,
      reason: 'Dodo test API key (DODO_API_KEY) is not configured.',
    };
  }

  const productConfigured =
    (planId === 'monthly' && Boolean(env.DODO_MONTHLY_PRODUCT_ID?.trim())) ||
    (planId === 'yearly' && Boolean(env.DODO_YEARLY_PRODUCT_ID?.trim())) ||
    (planId === 'lifetime' && Boolean(env.DODO_LIFETIME_PRODUCT_ID?.trim()));

  if (!productConfigured) {
    return {
      available: false,
      reason: `Dodo ${planId} product ID is not yet configured.`,
    };
  }

  return {
    available: true,
    reason: null,
  };
}

export function resolvePlanCatalogForMarket(
  market: BillingMarket,
  env: Env
): RegionalPlanPrice[] {
  const def = MARKET_DEFINITIONS[market];
  return PLAN_ORDER.map((planId) => {
    const entry = BILLING_PLAN_CATALOG[planId];
    const amountMinor = entry.amountsMinor[market];
    const availability = getProviderAvailability(market, planId, env);

    return {
      id: entry.id,
      name: entry.name,
      interval: entry.interval,
      amountMinor,
      currency: def.currency,
      displayPrice: formatMinorPrice(amountMinor, def.currency),
      intervalLabel: entry.intervalLabel,
      offerLabel: LAUNCH_OFFER_LABEL,
      provider: planId === 'free' ? null : def.provider,
      providerProductOrPlanEnvKey: entry.providerEnvKey[market],
      available: availability.available,
      availabilityReason: availability.reason,
      features: [...entry.features],
    };
  });
}

export function getPaidPlanPrice(market: BillingMarket, planId: PaidPlanId): {
  market: BillingMarket;
  provider: BillingProvider;
  currency: BillingCurrency;
  amountMinor: number;
  displayPrice: string;
  interval: BillingInterval;
  offerLabel: string;
} {
  const def = MARKET_DEFINITIONS[market];
  const entry = BILLING_PLAN_CATALOG[planId];
  const amountMinor = entry.amountsMinor[market];
  return {
    market,
    provider: def.provider,
    currency: def.currency,
    amountMinor,
    displayPrice: formatMinorPrice(amountMinor, def.currency),
    interval: entry.interval,
    offerLabel: LAUNCH_OFFER_LABEL,
  };
}
