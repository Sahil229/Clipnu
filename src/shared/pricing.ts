export type BillingMarket = 'IN' | 'INTL';
export type BillingCurrency = 'INR' | 'USD';
export type ExtensionPlanId = 'free' | 'lifetime' | 'monthly' | 'yearly';

export const FALLBACK_LAUNCH_OFFER_LABEL = 'Launch Offer';

export interface RegionalPlanPriceSnapshot {
  id: ExtensionPlanId;
  name: string;
  amountMinor: number;
  currency: BillingCurrency;
  displayPrice: string;
  intervalLabel: string | null;
  offerLabel: string;
  available: boolean;
  availabilityReason: string | null;
  features: string[];
}

export interface PublicPricingSnapshot {
  version: 2;
  offerLabel: string;
  market: BillingMarket;
  currency: BillingCurrency;
  requiresBillingCountryConfirmation: boolean;
  isStaleFallback: boolean;
  plans: Record<ExtensionPlanId, RegionalPlanPriceSnapshot>;
}

/**
 * Offline/stale fallback matching Clipki's finalised international launch-offer catalogue.
 * Treated strictly as potentially stale display data — never determines checkout eligibility.
 */
export const DEFAULT_PUBLIC_PRICING: PublicPricingSnapshot = {
  version: 2,
  offerLabel: FALLBACK_LAUNCH_OFFER_LABEL,
  market: 'INTL',
  currency: 'USD',
  requiresBillingCountryConfirmation: false,
  isStaleFallback: true,
  plans: {
    free: {
      id: 'free',
      name: 'Free',
      amountMinor: 0,
      currency: 'USD',
      displayPrice: '$0',
      intervalLabel: null,
      offerLabel: FALLBACK_LAUNCH_OFFER_LABEL,
      available: true,
      availabilityReason: null,
      features: ['10 saved clips', '6 exports / month', 'YouTube, 1080p, 30 FPS'],
    },
    monthly: {
      id: 'monthly',
      name: 'Pro Monthly',
      amountMinor: 900,
      currency: 'USD',
      displayPrice: '$9',
      intervalLabel: '/month',
      offerLabel: FALLBACK_LAUNCH_OFFER_LABEL,
      available: false,
      availabilityReason: 'Checkout activates when both providers launch.',
      features: ['All Pro creator tools', 'Unlimited exports', 'Flexible monthly billing'],
    },
    yearly: {
      id: 'yearly',
      name: 'Pro Yearly',
      amountMinor: 5900,
      currency: 'USD',
      displayPrice: '$59',
      intervalLabel: '/year',
      offerLabel: FALLBACK_LAUNCH_OFFER_LABEL,
      available: false,
      availabilityReason: 'Checkout activates when both providers launch.',
      features: ['All Pro creator tools', 'Unlimited exports', 'Annual billing'],
    },
    lifetime: {
      id: 'lifetime',
      name: 'Pro Lifetime',
      amountMinor: 11900,
      currency: 'USD',
      displayPrice: '$119',
      intervalLabel: 'one-time',
      offerLabel: FALLBACK_LAUNCH_OFFER_LABEL,
      available: false,
      availabilityReason: 'Checkout activates when both providers launch.',
      features: [
        '50 saved clips',
        'Unlimited exports',
        'YouTube, Twitch & Kick',
        '2K QHD, 60 FPS & AI Subtitles',
      ],
    },
  },
};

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

export function formatLifetimePriceLabel(pricing: PublicPricingSnapshot): string {
  return pricing.plans.lifetime.displayPrice;
}

export interface ExtensionPlanCardState {
  id: ExtensionPlanId;
  name: string;
  priceText: string;
  priceSubtext: string | null;
  offerLabel: string;
  statusLabel: string | null;
  isActive: boolean;
  isProminent: boolean;
  ctaLabel: string | null;
  ctaDisabled: boolean;
  canCheckout: boolean;
  features: string[];
}

export function resolveExtensionPlanStates(
  pricing: PublicPricingSnapshot,
  entitlement: { plan: 'free' | 'pro'; licenceType: 'none' | 'monthly' | 'yearly' | 'lifetime' }
): ExtensionPlanCardState[] {
  const isPro = entitlement.plan === 'pro';
  const isLifetimeActive = isPro && entitlement.licenceType === 'lifetime';
  const isMonthlyActive = isPro && entitlement.licenceType === 'monthly';
  const isYearlyActive = isPro && entitlement.licenceType === 'yearly';

  const makeCard = (
    id: ExtensionPlanId,
    isActive: boolean,
    isProminent: boolean
  ): ExtensionPlanCardState => {
    const p = pricing.plans[id] ?? DEFAULT_PUBLIC_PRICING.plans[id];
    const priceText =
      p.intervalLabel && p.intervalLabel !== 'one-time'
        ? `${p.displayPrice}${p.intervalLabel}`
        : p.displayPrice;
    const priceSubtext = p.intervalLabel === 'one-time' ? 'one-time' : null;
    const canCheckout = id !== 'free' && !isPro && p.available;

    let statusLabel: string | null = null;
    if (id === 'free') {
      statusLabel = isPro ? 'BASE PLAN' : 'ACTIVE';
    } else if (isActive) {
      statusLabel = id === 'lifetime' ? 'ACTIVE / PURCHASED' : 'ACTIVE';
    } else if (!p.available) {
      statusLabel = 'LAUNCHING SOON';
    }

    let ctaLabel: string | null = null;
    if (id !== 'free' && !isActive && !isPro) {
      ctaLabel = p.available ? 'UPGRADE NOW' : 'LAUNCHING SOON';
    }

    return {
      id,
      name: p.name,
      priceText,
      priceSubtext,
      offerLabel: p.offerLabel || pricing.offerLabel || FALLBACK_LAUNCH_OFFER_LABEL,
      statusLabel,
      isActive,
      isProminent,
      ctaLabel,
      ctaDisabled: !canCheckout,
      canCheckout,
      features: [...p.features],
    };
  };

  return [
    makeCard('free', !isPro, false),
    makeCard('lifetime', isLifetimeActive, !isPro),
    makeCard('monthly', isMonthlyActive, false),
    makeCard('yearly', isYearlyActive, false),
  ];
}

export function parsePublicPricingResponse(raw: unknown): PublicPricingSnapshot {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PUBLIC_PRICING, isStaleFallback: true };
  }

  const data = raw as Partial<PublicPricingSnapshot> & {
    plans?: unknown;
    plansById?: Record<string, Partial<RegionalPlanPriceSnapshot>>;
    eligibility?: { requiresBillingCountryConfirmation?: boolean };
  };

  // V2 response contract from GET /api/v2/pricing
  if (data.version === 2 && (data.plansById || Array.isArray(data.plans))) {
    const currency: BillingCurrency = data.currency === 'INR' ? 'INR' : 'USD';
    const market: BillingMarket = data.market === 'IN' ? 'IN' : 'INTL';
    const offerLabel =
      typeof data.offerLabel === 'string' && data.offerLabel.trim()
        ? data.offerLabel.trim()
        : FALLBACK_LAUNCH_OFFER_LABEL;

    const mapFromApi = new Map<string, Partial<RegionalPlanPriceSnapshot>>();
    if (Array.isArray(data.plans)) {
      for (const item of data.plans) {
        if (item && typeof item === 'object' && 'id' in item) {
          const entry = item as Partial<RegionalPlanPriceSnapshot>;
          if (entry.id) mapFromApi.set(entry.id, entry);
        }
      }
    }
    if (data.plansById && typeof data.plansById === 'object') {
      for (const [key, val] of Object.entries(data.plansById)) {
        if (val && typeof val === 'object') {
          mapFromApi.set(key, val);
        }
      }
    }

    const resolvePlan = (id: ExtensionPlanId): RegionalPlanPriceSnapshot => {
      const fallback = DEFAULT_PUBLIC_PRICING.plans[id];
      const apiItem = mapFromApi.get(id);
      if (!apiItem) return fallback;

      const amountMinor =
        typeof apiItem.amountMinor === 'number' && Number.isFinite(apiItem.amountMinor)
          ? apiItem.amountMinor
          : fallback.amountMinor;
      const planCurrency: BillingCurrency =
        apiItem.currency === 'INR' ? 'INR' : apiItem.currency === 'USD' ? 'USD' : currency;

      return {
        id,
        name: typeof apiItem.name === 'string' ? apiItem.name : fallback.name,
        amountMinor,
        currency: planCurrency,
        displayPrice:
          typeof apiItem.displayPrice === 'string' && apiItem.displayPrice.trim()
            ? apiItem.displayPrice.trim()
            : formatMinorPrice(amountMinor, planCurrency),
        intervalLabel:
          apiItem.intervalLabel === null || typeof apiItem.intervalLabel === 'string'
            ? apiItem.intervalLabel
            : fallback.intervalLabel,
        offerLabel:
          typeof apiItem.offerLabel === 'string' && apiItem.offerLabel.trim()
            ? apiItem.offerLabel.trim()
            : offerLabel,
        available: Boolean(apiItem.available),
        availabilityReason:
          typeof apiItem.availabilityReason === 'string' ? apiItem.availabilityReason : null,
        features: Array.isArray(apiItem.features)
          ? apiItem.features.filter((f): f is string => typeof f === 'string')
          : fallback.features,
      };
    };

    return {
      version: 2,
      offerLabel,
      market,
      currency,
      requiresBillingCountryConfirmation: Boolean(
        data.eligibility?.requiresBillingCountryConfirmation ??
          data.requiresBillingCountryConfirmation
      ),
      isStaleFallback: Boolean(data.isStaleFallback),
      plans: {
        free: resolvePlan('free'),
        monthly: resolvePlan('monthly'),
        yearly: resolvePlan('yearly'),
        lifetime: resolvePlan('lifetime'),
      },
    };
  }

  // Unknown or legacy shape -> return explicit stale fallback (never invent eligibility)
  return { ...DEFAULT_PUBLIC_PRICING, isStaleFallback: true };
}
