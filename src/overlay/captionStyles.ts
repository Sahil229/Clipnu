/**
 * Clipki Caption Style Engine — Style Registry & Configuration (Milestone 1)
 *
 * Defines typed presets for the four experimental Pro caption styles
 * (Minimal, Dynamic Highlight, Editorial, Kinetic) and pure segmentation
 * helpers built on top of existing Whisper word timestamps.
 */

import { segmentWordsIntoCaptions } from '../ai/captionSegmenter';
import { ClipkiCapabilities } from '../shared/capabilities';
import {
  AiCaptionsData,
  AspectRatioOption,
  CaptionStyleId,
  TimedCaptionSegment,
  TimedWord,
} from '../shared/types';

export const CAPTION_STYLE_IDS: readonly CaptionStyleId[] = [
  'minimal',
  'dynamic_highlight',
  'editorial',
  'kinetic',
] as const;

export type CaptionTextTransform = 'none' | 'lowercase' | 'uppercase';
export type CaptionBackgroundType = 'none' | 'pill' | 'active_word_pill';
export type CaptionAnimationType = 'fade' | 'pop_highlight' | 'editorial_drift' | 'kinetic_spring';
export type CaptionEasingType = 'ease-out' | 'cubic-bezier(0.22,1,0.36,1)' | 'spring-overshoot';

export interface CaptionStyleTypography {
  fontFamily: string;
  accentFontFamily?: string;
  fontWeight: number;
  accentFontWeight?: number;
  accentFontStyle?: 'normal' | 'italic';
  textTransform: CaptionTextTransform;
  letterSpacingRatio: number;
  lineHeightRatio: number;
  fontScaleByAspect: Record<AspectRatioOption, number>;
  accentScaleMultiplier: number;
}

export interface CaptionStyleColors {
  baseColor: string;
  inactiveColor: string;
  activeColor: string;
  accentColor: string;
  activePillColor?: string;
  activePillTextColor?: string;
}

export interface CaptionStyleBackground {
  type: CaptionBackgroundType;
  fillColor: string;
  borderColor: string;
  borderWidthRatio: number;
  borderRadiusRatio: number;
  padXRatio: number;
  padYRatio: number;
}

export interface CaptionStyleOutlineAndShadow {
  strokeColor: string;
  strokeWidthRatio: number;
  shadowColor: string;
  shadowBlurRatio: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export interface CaptionStylePositioning {
  alignment: 'center' | 'left' | 'right';
  bottomRatioByAspect: Record<AspectRatioOption, number>;
  maxBoxWidthRatioByAspect: Record<AspectRatioOption, number>;
  splitSeamAware: boolean;
}

export interface CaptionStyleSegmentation {
  maxWords: number;
  maxChars: number;
  pauseSeconds: number;
}

export interface CaptionStyleAnimation {
  type: CaptionAnimationType;
  durationMs: number;
  easing: CaptionEasingType;
  scaleFrom: number;
  scalePeak: number;
  scaleTo: number;
  translateYOffsetRatio: number;
  maxRotationDeg: number;
  keepPreviousWordsVisible: boolean;
}

export interface CaptionStylePreset {
  id: CaptionStyleId;
  name: string;
  description: string;
  proOnly: true;
  typography: CaptionStyleTypography;
  colors: CaptionStyleColors;
  background: CaptionStyleBackground;
  outlineAndShadow: CaptionStyleOutlineAndShadow;
  positioning: CaptionStylePositioning;
  segmentation: CaptionStyleSegmentation;
  animation: CaptionStyleAnimation;
}

const DEFAULT_FONT_STACK =
  '"Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif';

export const CAPTION_STYLE_PRESETS: Record<CaptionStyleId, CaptionStylePreset> = {
  minimal: {
    id: 'minimal',
    name: 'Minimal',
    description: 'Clean, restrained sans-serif captions with soft shadow and gentle fade.',
    proOnly: true,
    typography: {
      fontFamily: DEFAULT_FONT_STACK,
      fontWeight: 600,
      textTransform: 'none',
      letterSpacingRatio: 0,
      lineHeightRatio: 1.26,
      fontScaleByAspect: { '9:16': 0.042, '4:5': 0.042, '1:1': 0.040, '16:9': 0.038 },
      accentScaleMultiplier: 1.0,
    },
    colors: {
      baseColor: '#FFFFFF',
      inactiveColor: 'rgba(255, 255, 255, 0.68)',
      activeColor: '#FFFFFF',
      accentColor: '#FFFFFF',
    },
    background: {
      type: 'none',
      fillColor: 'transparent',
      borderColor: 'transparent',
      borderWidthRatio: 0,
      borderRadiusRatio: 0,
      padXRatio: 0.35,
      padYRatio: 0.2,
    },
    outlineAndShadow: {
      strokeColor: 'transparent',
      strokeWidthRatio: 0,
      shadowColor: 'rgba(0, 0, 0, 0.58)',
      shadowBlurRatio: 0.16,
      shadowOffsetX: 0,
      shadowOffsetY: 2,
    },
    positioning: {
      alignment: 'center',
      bottomRatioByAspect: { '9:16': 0.80, '4:5': 0.82, '1:1': 0.84, '16:9': 0.86 },
      maxBoxWidthRatioByAspect: { '9:16': 0.84, '4:5': 0.84, '1:1': 0.84, '16:9': 0.72 },
      splitSeamAware: true,
    },
    segmentation: {
      maxWords: 3,
      maxChars: 22,
      pauseSeconds: 0.35,
    },
    animation: {
      type: 'fade',
      durationMs: 100,
      easing: 'ease-out',
      scaleFrom: 0.98,
      scalePeak: 1.0,
      scaleTo: 1.0,
      translateYOffsetRatio: 0,
      maxRotationDeg: 0,
      keepPreviousWordsVisible: false,
    },
  },

  dynamic_highlight: {
    id: 'dynamic_highlight',
    name: 'Dynamic Highlight',
    description: 'Bold captions with active-word accent pill, stroke contrast and micro-pop.',
    proOnly: true,
    typography: {
      fontFamily: DEFAULT_FONT_STACK,
      fontWeight: 800,
      textTransform: 'none',
      letterSpacingRatio: 0.01,
      lineHeightRatio: 1.28,
      fontScaleByAspect: { '9:16': 0.048, '4:5': 0.048, '1:1': 0.046, '16:9': 0.044 },
      accentScaleMultiplier: 1.08,
    },
    colors: {
      baseColor: '#FFFFFF',
      inactiveColor: 'rgba(255, 255, 255, 0.88)',
      activeColor: '#B6FF00',
      accentColor: '#3B82F6',
      activePillColor: '#B6FF00',
      activePillTextColor: '#0B0F14',
    },
    background: {
      type: 'active_word_pill',
      fillColor: 'rgba(12, 14, 18, 0.72)',
      borderColor: 'rgba(255, 255, 255, 0.14)',
      borderWidthRatio: 0.03,
      borderRadiusRatio: 0.28,
      padXRatio: 0.45,
      padYRatio: 0.25,
    },
    outlineAndShadow: {
      strokeColor: 'rgba(0, 0, 0, 0.85)',
      strokeWidthRatio: 0.08,
      shadowColor: 'rgba(0, 0, 0, 0.65)',
      shadowBlurRatio: 0.14,
      shadowOffsetX: 0,
      shadowOffsetY: 2,
    },
    positioning: {
      alignment: 'center',
      bottomRatioByAspect: { '9:16': 0.81, '4:5': 0.83, '1:1': 0.85, '16:9': 0.87 },
      maxBoxWidthRatioByAspect: { '9:16': 0.86, '4:5': 0.86, '1:1': 0.86, '16:9': 0.74 },
      splitSeamAware: false,
    },
    segmentation: {
      maxWords: 4,
      maxChars: 24,
      pauseSeconds: 0.35,
    },
    animation: {
      type: 'pop_highlight',
      durationMs: 90,
      easing: 'cubic-bezier(0.22,1,0.36,1)',
      scaleFrom: 0.96,
      scalePeak: 1.08,
      scaleTo: 1.0,
      translateYOffsetRatio: 0,
      maxRotationDeg: 0,
      keepPreviousWordsVisible: false,
    },
  },

  editorial: {
    id: 'editorial',
    name: 'Editorial',
    description: 'Paired sans-serif and italic serif hierarchy with deliberate cinematic spacing.',
    proOnly: true,
    typography: {
      fontFamily: DEFAULT_FONT_STACK,
      accentFontFamily: '"Playfair Display", Georgia, "Times New Roman", serif',
      fontWeight: 500,
      accentFontWeight: 600,
      accentFontStyle: 'italic',
      textTransform: 'lowercase',
      letterSpacingRatio: 0.015,
      lineHeightRatio: 1.32,
      fontScaleByAspect: { '9:16': 0.044, '4:5': 0.044, '1:1': 0.042, '16:9': 0.040 },
      accentScaleMultiplier: 1.15,
    },
    colors: {
      baseColor: '#FAF7F2',
      inactiveColor: 'rgba(250, 247, 242, 0.76)',
      activeColor: '#FAF7F2',
      accentColor: '#FFD600',
    },
    background: {
      type: 'none',
      fillColor: 'transparent',
      borderColor: 'transparent',
      borderWidthRatio: 0,
      borderRadiusRatio: 0,
      padXRatio: 0.35,
      padYRatio: 0.22,
    },
    outlineAndShadow: {
      strokeColor: 'transparent',
      strokeWidthRatio: 0,
      shadowColor: 'rgba(0, 0, 0, 0.45)',
      shadowBlurRatio: 0.14,
      shadowOffsetX: 0,
      shadowOffsetY: 2,
    },
    positioning: {
      alignment: 'center',
      bottomRatioByAspect: { '9:16': 0.78, '4:5': 0.80, '1:1': 0.82, '16:9': 0.85 },
      maxBoxWidthRatioByAspect: { '9:16': 0.84, '4:5': 0.84, '1:1': 0.84, '16:9': 0.70 },
      splitSeamAware: false,
    },
    segmentation: {
      maxWords: 4,
      maxChars: 26,
      pauseSeconds: 0.4,
    },
    animation: {
      type: 'editorial_drift',
      durationMs: 150,
      easing: 'cubic-bezier(0.22,1,0.36,1)',
      scaleFrom: 0.99,
      scalePeak: 1.0,
      scaleTo: 1.0,
      translateYOffsetRatio: 0.12,
      maxRotationDeg: 0,
      keepPreviousWordsVisible: false,
    },
  },

  kinetic: {
    id: 'kinetic',
    name: 'Kinetic',
    description: 'High-energy display typography with spring pop, stroke contrast and micro-tilt.',
    proOnly: true,
    typography: {
      fontFamily: DEFAULT_FONT_STACK,
      fontWeight: 900,
      textTransform: 'uppercase',
      letterSpacingRatio: 0.02,
      lineHeightRatio: 1.18,
      fontScaleByAspect: { '9:16': 0.056, '4:5': 0.054, '1:1': 0.052, '16:9': 0.048 },
      accentScaleMultiplier: 1.12,
    },
    colors: {
      baseColor: '#FFFFFF',
      inactiveColor: '#FFFFFF',
      activeColor: '#FFD600',
      accentColor: '#FF2E2E',
    },
    background: {
      type: 'none',
      fillColor: 'transparent',
      borderColor: 'transparent',
      borderWidthRatio: 0,
      borderRadiusRatio: 0,
      padXRatio: 0.4,
      padYRatio: 0.25,
    },
    outlineAndShadow: {
      strokeColor: '#000000',
      strokeWidthRatio: 0.12,
      shadowColor: 'rgba(0, 0, 0, 0.85)',
      shadowBlurRatio: 0.08,
      shadowOffsetX: 3,
      shadowOffsetY: 4,
    },
    positioning: {
      alignment: 'center',
      bottomRatioByAspect: { '9:16': 0.76, '4:5': 0.78, '1:1': 0.80, '16:9': 0.83 },
      maxBoxWidthRatioByAspect: { '9:16': 0.82, '4:5': 0.82, '1:1': 0.82, '16:9': 0.70 },
      splitSeamAware: false,
    },
    segmentation: {
      maxWords: 2,
      maxChars: 14,
      pauseSeconds: 0.28,
    },
    animation: {
      type: 'kinetic_spring',
      durationMs: 120,
      easing: 'spring-overshoot',
      scaleFrom: 0.72,
      scalePeak: 1.12,
      scaleTo: 1.0,
      translateYOffsetRatio: 0.18,
      maxRotationDeg: 2.5,
      keepPreviousWordsVisible: false,
    },
  },
};

export function isCaptionStyleId(value: unknown): value is CaptionStyleId {
  return typeof value === 'string' && (CAPTION_STYLE_IDS as readonly string[]).includes(value);
}

export function getCaptionStylePreset(styleId?: CaptionStyleId | null): CaptionStylePreset | null {
  if (!styleId || !isCaptionStyleId(styleId)) {
    return null;
  }
  return CAPTION_STYLE_PRESETS[styleId];
}

export function canUseCaptionStyle(
  capabilities: Pick<ClipkiCapabilities, 'canUseAiCaptions' | 'canUseCaptionStyles'>,
  styleId?: CaptionStyleId | null
): boolean {
  if (!styleId) return true;
  if (!isCaptionStyleId(styleId)) return false;
  return Boolean(capabilities.canUseAiCaptions && capabilities.canUseCaptionStyles);
}

function cloneWordsFromCaptions(aiCaptions: AiCaptionsData): TimedWord[] {
  const words: TimedWord[] = [];
  for (const seg of aiCaptions.segments) {
    if (!seg) continue;
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      for (const w of seg.words) {
        if (!w || typeof w.word !== 'string' || !w.word.trim()) continue;
        if (!Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
        words.push({
          word: w.word,
          start: w.start,
          end: w.end,
        });
      }
    } else if (typeof seg.text === 'string' && seg.text.trim() && Number.isFinite(seg.start) && Number.isFinite(seg.end)) {
      words.push({
        word: seg.text.trim(),
        start: seg.start,
        end: seg.end,
      });
    }
  }
  return words;
}

/**
 * Re-segments existing Whisper word timestamps according to the selected CaptionStylePreset.
 * Never mutates the input AiCaptionsData, its segments, or its words.
 * When styleId is null/undefined, returns cloned copies of existing segments to preserve legacy behaviour.
 */
export function getSegmentsForStyle(
  aiCaptions: AiCaptionsData | null | undefined,
  styleId?: CaptionStyleId | null
): TimedCaptionSegment[] {
  if (!aiCaptions || !Array.isArray(aiCaptions.segments) || aiCaptions.segments.length === 0) {
    return [];
  }

  if (!styleId) {
    return aiCaptions.segments.map((seg) => ({
      text: seg.text,
      start: seg.start,
      end: seg.end,
      words: Array.isArray(seg.words) ? seg.words.map((w) => ({ ...w })) : [],
    }));
  }

  const preset = getCaptionStylePreset(styleId);
  if (!preset) {
    return [];
  }

  const words = cloneWordsFromCaptions(aiCaptions);
  if (words.length === 0) {
    return [];
  }

  return segmentWordsIntoCaptions(words, preset.segmentation);
}
