import { AspectRatioOption, ExportFps, ExportQualityPreset, ExportResolution } from './types';

export type PlanTier = 'free' | 'pro';
export type LicenceType = 'none' | 'monthly' | 'yearly' | 'lifetime';

export interface ClipkiCapabilities {
  plan: PlanTier;
  licenceType: LicenceType;
  savedClipsMax: number;
  monthlyExportsMax: number | null; // null = unlimited
  canBatchExport: boolean;
  canUsePresets: boolean;
  canUseCustomBranding: boolean;
  maxResolution: ExportResolution;
  maxFps: ExportFps;
  allowedResolutions: ExportResolution[];
  allowedFps: ExportFps[];
  allowedQualityPresets: ExportQualityPreset[];
  allowedAspectRatios: AspectRatioOption[];
  canUseAdvancedDeblur: boolean;
  canUseAiCaptions: boolean;
  canUseCaptionStyles: boolean;
  canUseMultiPlatform: boolean;
  canUseInstantReplay: boolean;
  canUseMomentFinder: boolean;
  canEditClips: boolean;
}

export interface EntitlementSnapshot {
  plan: PlanTier;
  licenceType: LicenceType;
  status: 'active' | 'paused' | 'past_due' | 'cancelled' | 'expired';
  expiresAt: string | null;
}

export const FREE_CAPABILITIES: ClipkiCapabilities = {
  plan: 'free',
  licenceType: 'none',
  savedClipsMax: 10,
  monthlyExportsMax: 6,
  canBatchExport: false,
  canUsePresets: false,
  canUseCustomBranding: false,
  maxResolution: '1080p',
  maxFps: 30,
  allowedResolutions: ['1080p'],
  allowedFps: [30],
  allowedQualityPresets: ['standard'],
  allowedAspectRatios: ['9:16'],
  canUseAdvancedDeblur: false,
  canUseAiCaptions: false,
  canUseCaptionStyles: false,
  canUseMultiPlatform: false,
  canUseInstantReplay: false,
  canUseMomentFinder: false,
  canEditClips: false,
};

export function createProCapabilities(
  licenceType: 'monthly' | 'yearly' | 'lifetime' = 'lifetime'
): ClipkiCapabilities {
  return {
    plan: 'pro',
    licenceType,
    savedClipsMax: 50,
    monthlyExportsMax: null,
    canBatchExport: true,
    canUsePresets: true,
    canUseCustomBranding: true,
    maxResolution: '2k',
    maxFps: 60,
    allowedResolutions: ['1080p', '2k'],
    allowedFps: [30, 60],
    allowedQualityPresets: ['standard', 'high', 'studio'],
    allowedAspectRatios: ['9:16', '1:1', '4:5', '16:9'],
    canUseAdvancedDeblur: true,
    canUseAiCaptions: true,
    canUseCaptionStyles: true,
    canUseMultiPlatform: true,
    canUseInstantReplay: true,
    canUseMomentFinder: true,
    canEditClips: true,
  };
}

export const PRO_CAPABILITIES: ClipkiCapabilities = createProCapabilities('lifetime');

function isEntitlementProActive(entitlement: EntitlementSnapshot | null | undefined, nowMs: number): boolean {
  if (!entitlement || entitlement.plan !== 'pro') return false;
  if (entitlement.licenceType === 'lifetime') {
    return entitlement.status === 'active';
  }
  if (entitlement.licenceType === 'monthly' || entitlement.licenceType === 'yearly') {
    if (!['active', 'cancelled', 'past_due', 'paused'].includes(entitlement.status)) {
      return false;
    }
    if (!entitlement.expiresAt) return false;
    const expiryMs = Date.parse(entitlement.expiresAt);
    return Number.isFinite(expiryMs) && expiryMs > nowMs;
  }
  return false;
}

/**
 * Pure capability resolver.
 * - Free is always the default.
 * - Development overrides are ONLY honored when `isDev === true`.
 * - Supports both Pro Monthly and Pro Lifetime entitlements.
 */
export function resolveCapabilities(options: {
  isDev: boolean;
  devOverridePlan?: PlanTier | null;
  entitlement?: EntitlementSnapshot | null;
  nowMs?: number;
}): ClipkiCapabilities {
  const { isDev, devOverridePlan, entitlement, nowMs = Date.now() } = options;

  if (isDev) {
    if (devOverridePlan === 'pro') {
      return PRO_CAPABILITIES;
    }
    if (devOverridePlan === 'free') {
      return FREE_CAPABILITIES;
    }
  }

  if (isEntitlementProActive(entitlement, nowMs) && entitlement) {
    const licence =
      entitlement.licenceType === 'monthly' || entitlement.licenceType === 'yearly'
        ? entitlement.licenceType
        : 'lifetime';
    return createProCapabilities(licence);
  }

  return FREE_CAPABILITIES;
}

const DEV_OVERRIDE_STORAGE_KEY = 'clipki_dev_plan_override';

export function getDevCapabilitiesOverride(): PlanTier | null {
  if (!import.meta.env.DEV) {
    return null;
  }
  try {
    const val = (globalThis as any).__CLIPKI_DEV_PLAN__ ?? localStorage.getItem(DEV_OVERRIDE_STORAGE_KEY);
    if (val === 'pro' || val === 'free') {
      return val;
    }
  } catch {}
  return null;
}

export function setDevCapabilitiesOverride(plan: PlanTier | null): void {
  if (!import.meta.env.DEV) {
    return;
  }
  try {
    if (plan === null) {
      delete (globalThis as any).__CLIPKI_DEV_PLAN__;
      localStorage.removeItem(DEV_OVERRIDE_STORAGE_KEY);
    } else {
      (globalThis as any).__CLIPKI_DEV_PLAN__ = plan;
      localStorage.setItem(DEV_OVERRIDE_STORAGE_KEY, plan);
    }
  } catch {}
}

/**
 * Runtime capability accessor for the extension UI & storage.
 * Free is always the default; dev overrides are statically stripped in production builds.
 */
export function getEffectiveCapabilities(entitlement?: EntitlementSnapshot | null): ClipkiCapabilities {
  const isDev = Boolean(import.meta.env.DEV);
  const devOverridePlan = isDev ? getDevCapabilitiesOverride() : null;
  return resolveCapabilities({
    isDev,
    devOverridePlan,
    entitlement,
  });
}
