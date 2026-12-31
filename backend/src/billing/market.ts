import { MARKET_DEFINITIONS } from './catalog.js';
import { MarketEligibilityResult } from './types.js';

const ISO_COUNTRY_REGEX = /^[A-Z]{2}$/;

/**
 * Normalize a raw country string to an uppercase ISO 3166-1 alpha-2 code.
 * Treats Cloudflare pseudo-codes ('XX', 'T1') and invalid strings as null.
 */
export function normalizeCountryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (!ISO_COUNTRY_REGEX.test(trimmed)) return null;
  if (trimmed === 'XX' || trimmed === 'T1') return null;
  return trimmed;
}

/**
 * Extract Cloudflare edge IP country strictly as a supporting signal.
 * Never treat IP country alone as proof of residence or billing eligibility.
 */
export function extractCloudflareIpCountry(request: Request): string | null {
  const cf = (request as Request & { cf?: { country?: unknown } }).cf;
  const fromCf = normalizeCountryCode(cf?.country);
  if (fromCf) return fromCf;

  // Header fallback is only valid when Cloudflare injects CF-IPCountry at the edge.
  return normalizeCountryCode(request.headers.get('CF-IPCountry'));
}

/**
 * Conservative country eligibility resolver.
 *
 * Rules:
 * 1. India (INR / Razorpay) eligibility requires ALL of:
 *    - Explicit user billing-country confirmation: declaredCountry === 'IN'
 *    - Supporting network signal matches: ipCountry === 'IN'
 *    - No conflicting prior verified country: verifiedCountry is null or 'IN'
 * 2. IP country alone NEVER grants India pricing.
 * 3. Missing, conflicting, or uncertain signals ALWAYS fail safe to International (USD / Dodo)
 *    with a recommendation for manual review when the user claims India.
 */
export function resolveMarketEligibility(input: {
  mode: 'preview' | 'checkout';
  ipCountry: string | null;
  declaredCountry: string | null;
  verifiedCountry?: string | null;
}): MarketEligibilityResult {
  const ipCountry = normalizeCountryCode(input.ipCountry);
  const declaredCountry = normalizeCountryCode(input.declaredCountry);
  const verifiedCountry = normalizeCountryCode(input.verifiedCountry ?? null);

  // Case A: User explicitly declared India
  if (declaredCountry === 'IN') {
    const verifiedConflicts = Boolean(verifiedCountry && verifiedCountry !== 'IN');
    const ipMatchesIndia = ipCountry === 'IN';

    if (ipMatchesIndia && !verifiedConflicts) {
      const def = MARKET_DEFINITIONS.IN;
      return {
        market: def.market,
        currency: def.currency,
        provider: def.provider,
        ipCountry,
        declaredCountry,
        verifiedCountry,
        requiresBillingCountryConfirmation: false,
        countryMismatch: false,
        manualReviewRecommended: false,
        eligibilityStatus:
          verifiedCountry === 'IN' ? 'eligible' : 'eligible_pending_confirmation',
        reason:
          verifiedCountry === 'IN'
            ? 'Declared billing country, IP signal, and prior verified country match India.'
            : 'Declared billing country and supporting IP signal match India.',
      };
    }

    // Mismatch or uncertain signal while user claimed India -> safe fallback to INTL
    const def = MARKET_DEFINITIONS.INTL;
    return {
      market: def.market,
      currency: def.currency,
      provider: def.provider,
      ipCountry,
      declaredCountry,
      verifiedCountry,
      requiresBillingCountryConfirmation: false,
      countryMismatch: true,
      manualReviewRecommended: true,
      eligibilityStatus: 'mismatch_fallback_intl',
      reason: verifiedConflicts
        ? 'Declared billing country conflicts with a previously verified non-India billing country; international USD pricing applies.'
        : 'India billing country could not be corroborated by supporting location signal; international USD pricing applies.',
    };
  }

  // Case B: User explicitly declared a non-India country
  if (declaredCountry && declaredCountry !== 'IN') {
    const def = MARKET_DEFINITIONS.INTL;
    return {
      market: def.market,
      currency: def.currency,
      provider: def.provider,
      ipCountry,
      declaredCountry,
      verifiedCountry,
      requiresBillingCountryConfirmation: false,
      countryMismatch: false,
      manualReviewRecommended: false,
      eligibilityStatus: 'international',
      reason: 'Declared billing country qualifies for international USD pricing.',
    };
  }

  // Case C: No explicit declared country
  if (input.mode === 'preview' && ipCountry === 'IN') {
    // Preview mode defaults to INR for India IP signals; checkout mode ALWAYS revalidates strictly.
    const def = MARKET_DEFINITIONS.IN;
    return {
      market: def.market,
      currency: def.currency,
      provider: def.provider,
      ipCountry,
      declaredCountry: null,
      verifiedCountry,
      requiresBillingCountryConfirmation: false,
      countryMismatch: false,
      manualReviewRecommended: false,
      eligibilityStatus: 'eligible_pending_confirmation',
      reason: 'Preview defaults to INR based on India network signal; verified at checkout.',
    };
  }

  if (ipCountry === 'IN') {
    // Checkout mode: IP alone NEVER grants India pricing.
    const def = MARKET_DEFINITIONS.INTL;
    return {
      market: def.market,
      currency: def.currency,
      provider: def.provider,
      ipCountry,
      declaredCountry: null,
      verifiedCountry,
      requiresBillingCountryConfirmation: true,
      countryMismatch: false,
      manualReviewRecommended: false,
      eligibilityStatus: 'confirmation_required',
      reason:
        'IP signal suggests India, but explicit billing-country confirmation is required before granting India INR pricing.',
    };
  }

  // Case D: No declared country and non-IN or unknown IP -> safe international default
  const def = MARKET_DEFINITIONS.INTL;
  return {
    market: def.market,
    currency: def.currency,
    provider: def.provider,
    ipCountry,
    declaredCountry: null,
    verifiedCountry,
    requiresBillingCountryConfirmation: false,
    countryMismatch: false,
    manualReviewRecommended: false,
    eligibilityStatus: 'international',
    reason: 'International USD pricing applies.',
  };
}
