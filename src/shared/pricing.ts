export interface PublicPricingSnapshot {
  currency: string;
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

export const DEFAULT_PUBLIC_PRICING: PublicPricingSnapshot = {
  currency: 'USD',
  lifetime: {
    amountCents: 6500,
    standardAmountCents: 9000,
    introActive: true,
  },
  monthly: {
    amountCents: 800,
    referenceAmountCents: 1000,
    available: false,
  },
  yearly: {
    amountCents: 4900,
    referenceAmountCents: 6000,
    available: false,
  },
};

export function formatUsdFromCents(amountCents: number): string {
  const safeCents = Number.isFinite(amountCents) && amountCents > 0 ? amountCents : 6500;
  const dollars = safeCents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export function formatLifetimePriceLabel(pricing: PublicPricingSnapshot): string {
  return formatUsdFromCents(pricing.lifetime.amountCents);
}

export type ExtensionPlanId = 'free' | 'lifetime' | 'monthly' | 'yearly';

export interface ExtensionPlanCardState {
  id: ExtensionPlanId;
  name: string;
  priceText: string;
  priceSubtext: string | null;
  referencePriceText: string | null;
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

  const lifetimeCurrent = formatUsdFromCents(pricing.lifetime.amountCents);
  const lifetimeStandard = formatUsdFromCents(pricing.lifetime.standardAmountCents);
  const monthlyPrice = formatUsdFromCents(pricing.monthly.amountCents);
  const monthlyRef = formatUsdFromCents(pricing.monthly.referenceAmountCents);
  const yearlyPrice = formatUsdFromCents(pricing.yearly.amountCents);
  const yearlyRef = formatUsdFromCents(pricing.yearly.referenceAmountCents);

  return [
    {
      id: 'free',
      name: 'Free',
      priceText: '$0',
      priceSubtext: null,
      referencePriceText: null,
      statusLabel: isPro ? 'BASE PLAN' : 'ACTIVE',
      isActive: !isPro,
      isProminent: false,
      ctaLabel: null,
      ctaDisabled: true,
      canCheckout: false,
      features: ['10 saved clips', '6 exports / month', 'YouTube, 1080p'],
    },
    {
      id: 'lifetime',
      name: 'Pro Lifetime',
      priceText: lifetimeCurrent,
      priceSubtext: pricing.lifetime.introActive
        ? `Introductory (${lifetimeStandard} standard)`
        : 'one-time',
      referencePriceText: pricing.lifetime.introActive ? lifetimeStandard : null,
      statusLabel: isLifetimeActive ? 'ACTIVE / PURCHASED' : null,
      isActive: isLifetimeActive,
      isProminent: !isPro,
      ctaLabel: isLifetimeActive ? null : isPro ? null : 'UPGRADE NOW',
      ctaDisabled: isPro,
      canCheckout: !isPro,
      features: [
        '50 saved clips',
        'Unlimited exports',
        'YouTube, Twitch & Kick',
        '2K QHD, 60 FPS & AI Subtitles',
      ],
    },
    {
      id: 'monthly',
      name: 'Pro Monthly',
      priceText: `${monthlyPrice}/month`,
      priceSubtext: null,
      referencePriceText: `${monthlyRef}/month`,
      statusLabel: isMonthlyActive ? 'ACTIVE' : 'COMING SOON',
      isActive: isMonthlyActive,
      isProminent: false,
      ctaLabel: isMonthlyActive ? null : 'COMING SOON',
      ctaDisabled: true,
      canCheckout: false,
      features: ['All Pro creator tools', 'Cancel anytime'],
    },
    {
      id: 'yearly',
      name: 'Pro Yearly',
      priceText: `${yearlyPrice}/year`,
      priceSubtext: null,
      referencePriceText: `${yearlyRef}/year`,
      statusLabel: isYearlyActive ? 'ACTIVE' : 'COMING SOON',
      isActive: isYearlyActive,
      isProminent: false,
      ctaLabel: isYearlyActive ? null : 'COMING SOON',
      ctaDisabled: true,
      canCheckout: false,
      features: ['All Pro creator tools', 'Annual billing'],
    },
  ];
}

export function parsePublicPricingResponse(raw: unknown): PublicPricingSnapshot {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_PUBLIC_PRICING;
  }
  const data = raw as Partial<PublicPricingSnapshot>;
  if (
    !data.lifetime ||
    typeof data.lifetime.amountCents !== 'number' ||
    typeof data.lifetime.standardAmountCents !== 'number'
  ) {
    return DEFAULT_PUBLIC_PRICING;
  }
  return {
    currency: typeof data.currency === 'string' ? data.currency : 'USD',
    lifetime: {
      amountCents: data.lifetime.amountCents,
      standardAmountCents: data.lifetime.standardAmountCents,
      introActive: Boolean(data.lifetime.introActive),
    },
    monthly: {
      amountCents: data.monthly?.amountCents ?? DEFAULT_PUBLIC_PRICING.monthly.amountCents,
      referenceAmountCents:
        data.monthly?.referenceAmountCents ?? DEFAULT_PUBLIC_PRICING.monthly.referenceAmountCents,
      available: Boolean(data.monthly?.available),
    },
    yearly: {
      amountCents: data.yearly?.amountCents ?? DEFAULT_PUBLIC_PRICING.yearly.amountCents,
      referenceAmountCents:
        data.yearly?.referenceAmountCents ?? DEFAULT_PUBLIC_PRICING.yearly.referenceAmountCents,
      available: Boolean(data.yearly?.available),
    },
  };
}
