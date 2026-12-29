import {
  AspectRatioOption,
  BrandingConfig,
  BrandingPosition,
  CompositionRatio,
  CreatorPreset,
  ExportFps,
  ExportQualityPreset,
  ExportResolution,
} from './types';

export const PRESETS_STORAGE_KEY = 'clipki_presets';
export const BRANDING_STORAGE_KEY = 'clipki_branding';
export const MAX_CREATOR_PRESETS = 20;

export const DEFAULT_BRANDING_CONFIG: BrandingConfig = {
  enabled: false,
  handle: '',
  position: 'top-right',
  opacity: 0.85,
};

const VALID_POSITIONS: BrandingPosition[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const VALID_RATIOS: CompositionRatio[] = ['30/70', '50/50', '70/30'];
const VALID_ASPECT_RATIOS: AspectRatioOption[] = ['9:16', '1:1', '4:5', '16:9'];
const VALID_RESOLUTIONS: ExportResolution[] = ['1080p', '2k'];
const VALID_FPS: ExportFps[] = [30, 60];
const VALID_QUALITIES: ExportQualityPreset[] = ['standard', 'high', 'studio'];

export function sanitizeBrandingConfig(input?: Partial<BrandingConfig> | null): BrandingConfig {
  const rawHandle = typeof input?.handle === 'string' ? input.handle.trim().slice(0, 32) : '';
  const position = input?.position && VALID_POSITIONS.includes(input.position)
    ? input.position
    : DEFAULT_BRANDING_CONFIG.position;
  const rawOpacity = typeof input?.opacity === 'number' && Number.isFinite(input.opacity)
    ? input.opacity
    : DEFAULT_BRANDING_CONFIG.opacity;
  const opacity = Math.min(1.0, Math.max(0.4, rawOpacity));

  return {
    enabled: Boolean(input?.enabled) && rawHandle.length > 0,
    handle: rawHandle,
    position,
    opacity,
  };
}

export function sanitizePresetInput(
  input: Omit<CreatorPreset, 'id' | 'schemaVersion' | 'createdAt' | 'updatedAt'> & { id?: string },
  nowMs = Date.now(),
  existingCreatedAt?: number
): CreatorPreset {
  const name = (typeof input.name === 'string' ? input.name.trim() : '').slice(0, 48) || 'Untitled Preset';
  const ratio = VALID_RATIOS.includes(input.layout?.compositionRatio)
    ? input.layout.compositionRatio
    : '50/50';
  const splitPercent =
    typeof input.layout?.splitPercent === 'number' && Number.isFinite(input.layout.splitPercent)
      ? Math.min(80, Math.max(20, Math.round(input.layout.splitPercent)))
      : 50;
  const yPercent =
    typeof input.caption?.yPercent === 'number' && Number.isFinite(input.caption.yPercent)
      ? Math.min(90, Math.max(10, Math.round(input.caption.yPercent)))
      : 72;

  const aspectRatio = VALID_ASPECT_RATIOS.includes(input.layout?.aspectRatio as AspectRatioOption)
    ? (input.layout.aspectRatio as AspectRatioOption)
    : '9:16';
  const resolution = VALID_RESOLUTIONS.includes(input.exportDefaults?.resolution as ExportResolution)
    ? (input.exportDefaults.resolution as ExportResolution)
    : '1080p';
  const fps = VALID_FPS.includes(input.exportDefaults?.fps as ExportFps)
    ? (input.exportDefaults.fps as ExportFps)
    : 30;
  const quality = VALID_QUALITIES.includes(input.exportDefaults?.quality as ExportQualityPreset)
    ? (input.exportDefaults.quality as ExportQualityPreset)
    : 'standard';

  return {
    id: input.id && input.id.trim() ? input.id.trim() : `preset_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
    schemaVersion: 1,
    name,
    createdAt: existingCreatedAt ?? nowMs,
    updatedAt: nowMs,
    layout: {
      compositionRatio: ratio,
      splitPercent,
      swapOrder: Boolean(input.layout?.swapOrder),
      aspectRatio,
    },
    caption: {
      color: input.caption?.color === 'black' ? 'black' : 'white',
      yPercent,
    },
    branding: sanitizeBrandingConfig(input.branding),
    exportDefaults: {
      mode: input.exportDefaults?.mode === 'remaster' ? 'remaster' : 'quick',
      deblurPreset: input.exportDefaults?.deblurPreset === 'maximum' ? 'maximum' : 'balanced',
      resolution,
      fps,
      quality,
    },
  };
}

export function upsertPresetInList(list: CreatorPreset[], preset: CreatorPreset): CreatorPreset[] {
  const filtered = list.filter((item) => item.id !== preset.id);
  const next = [preset, ...filtered];
  next.sort((a, b) => b.updatedAt - a.updatedAt);
  return next.slice(0, MAX_CREATOR_PRESETS);
}

export function deletePresetFromList(list: CreatorPreset[], presetId: string): CreatorPreset[] {
  return list.filter((item) => item.id !== presetId);
}

export async function loadCreatorPresets(): Promise<CreatorPreset[]> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      return await new Promise<CreatorPreset[]>((resolve) => {
        chrome.storage.local.get([PRESETS_STORAGE_KEY], (res) => {
          if (chrome.runtime.lastError) {
            resolve([]);
            return;
          }
          const raw = res?.[PRESETS_STORAGE_KEY];
          resolve(Array.isArray(raw) ? raw : []);
        });
      });
    }
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function persistCreatorPresets(presets: CreatorPreset[]): Promise<void> {
  const bounded = presets.slice(0, MAX_CREATOR_PRESETS);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await new Promise<void>((resolve) => {
        chrome.storage.local.set({ [PRESETS_STORAGE_KEY]: bounded }, () => resolve());
      });
      return;
    }
    localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(bounded));
  } catch (err) {
    console.warn('Clipnu presets: Failed to save presets:', err);
  }
}

export async function saveCreatorPreset(
  input: Omit<CreatorPreset, 'id' | 'schemaVersion' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<CreatorPreset[]> {
  const existing = await loadCreatorPresets();
  const prev = input.id ? existing.find((p) => p.id === input.id) : undefined;
  const preset = sanitizePresetInput(input, Date.now(), prev?.createdAt);
  const next = upsertPresetInList(existing, preset);
  await persistCreatorPresets(next);
  return next;
}

export async function deleteCreatorPreset(presetId: string): Promise<CreatorPreset[]> {
  const existing = await loadCreatorPresets();
  const next = deletePresetFromList(existing, presetId);
  await persistCreatorPresets(next);
  return next;
}
