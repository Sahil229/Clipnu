import {
  AspectRatioOption,
  BrandingConfig,
  CompositionRatio,
  ExportFps,
  ExportQualityPreset,
  ExportResolution,
  FrameRegionSelection,
} from '../shared/types';
import { breakCaptionLines, computeBubbleLayout } from '../shared/captionBubble';
import { computeResponsiveBrandingFit, formatBrandingHandle } from './brandingOverlay';

export interface ExportDimensions {
  width: number;
  height: number;
}

export interface DestRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export interface CropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface H264SupportResult {
  supported: boolean;
  config?: VideoEncoderConfig;
  reason?: string;
}

export function getExportDimensions(
  aspectRatio: AspectRatioOption = '9:16',
  resolution: ExportResolution = '1080p'
): ExportDimensions {
  const is2k = resolution === '2k';
  switch (aspectRatio) {
    case '1:1':
      return is2k ? { width: 1440, height: 1440 } : { width: 1080, height: 1080 };
    case '4:5':
      return is2k ? { width: 1440, height: 1800 } : { width: 1080, height: 1350 };
    case '16:9':
      return is2k ? { width: 2560, height: 1440 } : { width: 1920, height: 1080 };
    case '9:16':
    default:
      return is2k ? { width: 1440, height: 2560 } : { width: 1080, height: 1920 };
  }
}

export function getSplitLayoutRects(
  aspectRatio: AspectRatioOption,
  width: number,
  height: number,
  splitPercent: number | undefined,
  ratio: CompositionRatio | undefined,
  hasTopFrame: boolean,
  hasBottomFrame: boolean
): { rect1: DestRect | null; rect2: DestRect | null } {
  if (!hasTopFrame && !hasBottomFrame) {
    return { rect1: null, rect2: null };
  }
  if (hasTopFrame && !hasBottomFrame) {
    return { rect1: { dx: 0, dy: 0, dw: width, dh: height }, rect2: null };
  }
  if (!hasTopFrame && hasBottomFrame) {
    return { rect1: null, rect2: { dx: 0, dy: 0, dw: width, dh: height } };
  }

  let primaryFrac = 0.5;
  if (typeof splitPercent === 'number' && Number.isFinite(splitPercent) && splitPercent >= 10 && splitPercent <= 90) {
    primaryFrac = splitPercent / 100;
  } else if (ratio === '30/70') {
    primaryFrac = 0.3;
  } else if (ratio === '70/30') {
    primaryFrac = 0.7;
  }

  // 16:9 and 1:1 use horizontal side-by-side split; 9:16 and 4:5 use top/bottom stack
  if (aspectRatio === '16:9' || aspectRatio === '1:1') {
    const w1 = Math.round(width * primaryFrac);
    const w2 = width - w1;
    return {
      rect1: { dx: 0, dy: 0, dw: w1, dh: height },
      rect2: { dx: w1, dy: 0, dw: w2, dh: height },
    };
  }

  const h1 = Math.round(height * primaryFrac);
  const h2 = height - h1;
  return {
    rect1: { dx: 0, dy: 0, dw: width, dh: h1 },
    rect2: { dx: 0, dy: h1, dw: width, dh: h2 },
  };
}

export function computeTargetBitrate(
  quality: ExportQualityPreset = 'standard',
  resolution: ExportResolution = '1080p',
  fps: ExportFps = 30
): number {
  const is2k = resolution === '2k';
  const is60 = fps >= 50;

  if (quality === 'studio') {
    if (is2k) return is60 ? 28_000_000 : 24_000_000;
    return is60 ? 18_000_000 : 14_000_000;
  }
  if (quality === 'high') {
    if (is2k) return is60 ? 22_000_000 : 18_000_000;
    return is60 ? 14_000_000 : 10_000_000;
  }
  // 'standard'
  if (is2k) return is60 ? 16_000_000 : 12_000_000;
  return is60 ? 8_000_000 : 6_000_000;
}

/**
 * Returns candidate H.264 VideoEncoderConfig objects ordered by macroblock capacity & profile.
 * - 2K @ 60fps: Level 5.2 first (avc1.4d0034 / avc1.640034), then Level 5.1
 * - 2K @ 30fps: Level 5.1 first (avc1.4d0033 / avc1.640033), then Level 5.0
 * - 1080p @ 30/60fps: Level 4.2 (avc1.4d002a / avc1.64002a / avc1.42e02a)
 */
export function getCandidateH264Configs(
  width: number,
  height: number,
  fps: ExportFps,
  bitrate: number
): VideoEncoderConfig[] {
  const pixels = width * height;
  const is2k = pixels > 1920 * 1080;
  const is60 = fps >= 50;

  const codecs = is2k
    ? is60
      ? ['avc1.4d0034', 'avc1.640034', 'avc1.4d0033', 'avc1.640033']
      : ['avc1.4d0033', 'avc1.640033', 'avc1.4d0032', 'avc1.640032']
    : ['avc1.4d002a', 'avc1.64002a', 'avc1.42e02a'];

  const configs: VideoEncoderConfig[] = [];
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference'] as const) {
    for (const codec of codecs) {
      configs.push({
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        latencyMode: 'realtime',
        hardwareAcceleration,
        avc: { format: 'avc' },
      });
    }
  }
  return configs;
}

export async function selectSupportedH264Config(
  width: number,
  height: number,
  fps: ExportFps,
  bitrate: number,
  isConfigSupportedFn?: (config: VideoEncoderConfig) => Promise<{ supported?: boolean; config?: VideoEncoderConfig }>
): Promise<H264SupportResult> {
  const checker =
    isConfigSupportedFn ??
    (typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function'
      ? (cfg: VideoEncoderConfig) => VideoEncoder.isConfigSupported(cfg)
      : null);

  if (!checker) {
    return {
      supported: false,
      reason: 'WebCodecs VideoEncoder is not available in this browser.',
    };
  }

  const candidates = getCandidateH264Configs(width, height, fps, bitrate);
  for (const candidate of candidates) {
    try {
      const res = await checker(candidate);
      if (res?.supported) {
        return { supported: true, config: res.config || candidate };
      }
    } catch {
      // Try next candidate
    }
  }

  return {
    supported: false,
    reason: `Your browser or GPU encoder does not support H.264 ${width}×${height} at ${fps} FPS.`,
  };
}

export function calculateCropRect(
  frame: FrameRegionSelection | undefined | null,
  dw: number,
  dh: number,
  vW: number,
  vH: number,
  isDirectElement: boolean = false
): CropRect | null {
  if (!frame || dw <= 0 || dh <= 0) return null;

  let sx = frame.normalized.x * vW;
  let sy = frame.normalized.y * vH;
  let sw = frame.normalized.width * vW;
  let sh = frame.normalized.height * vH;

  if (!isDirectElement && frame.contentBounds && frame.viewport && frame.viewport.width > 0) {
    const scaleX = vW / frame.viewport.width;
    const scaleY = vH / frame.viewport.height;
    const videoX = frame.contentBounds.left * scaleX;
    const videoY = frame.contentBounds.top * scaleY;
    const videoW = frame.contentBounds.width * scaleX;
    const videoH = frame.contentBounds.height * scaleY;

    sx = Math.max(0, videoX + frame.normalized.x * videoW);
    sy = Math.max(0, videoY + frame.normalized.y * videoH);
    sw = Math.min(vW - sx, frame.normalized.width * videoW);
    sh = Math.min(vH - sy, frame.normalized.height * videoH);
  }

  if (sw <= 0 || sh <= 0) return null;

  const rawScale = typeof frame.scale === 'number' && Number.isFinite(frame.scale) ? frame.scale : 1.0;
  const userScale = Math.max(0.4, Math.min(3.0, rawScale));
  const userPanX = frame.panOffset?.x || 0;
  const userPanY = frame.panOffset?.y || 0;

  if (userScale !== 1.0 || userPanX !== 0 || userPanY !== 0) {
    const scaledSw = Math.min(vW, sw / userScale);
    const scaledSh = Math.min(vH, sh / userScale);
    const centerX = sx + sw / 2 + userPanX * sw;
    const centerY = sy + sh / 2 + userPanY * sh;

    sx = Math.max(0, Math.min(vW - scaledSw, centerX - scaledSw / 2));
    sy = Math.max(0, Math.min(vH - scaledSh, centerY - scaledSh / 2));
    sw = scaledSw;
    sh = scaledSh;
  }

  sx = Math.min(vW - 10, sx + 1);
  sy = Math.min(vH - 10, sy + 1);
  sw = Math.max(10, sw - 2);
  sh = Math.max(10, sh - 2);

  const sourceAspect = sw / sh;
  const destAspect = dw / dh;
  let cropSx = sx;
  let cropSy = sy;
  let cropSw = sw;
  let cropSh = sh;

  if (sourceAspect > destAspect) {
    cropSw = sh * destAspect;
    cropSx = sx + (sw - cropSw) / 2;
  } else if (sourceAspect < destAspect) {
    cropSh = sw / destAspect;
    cropSy = sy + (sh - cropSh) / 2;
  }

  return {
    sx: Math.round(cropSx),
    sy: Math.round(cropSy),
    sw: Math.round(cropSw),
    sh: Math.round(cropSh),
  };
}

export function createScaledCaptionCanvas(
  text: string | undefined,
  color: 'white' | 'black' = 'white',
  yPercent: number = 72,
  canvasWidth: number = 1080,
  canvasHeight: number = 1920
): HTMLCanvasElement | null {
  if (!text || !text.trim()) return null;

  const captionCanvas = document.createElement('canvas');
  captionCanvas.width = canvasWidth;
  captionCanvas.height = canvasHeight;
  const ctx = captionCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  (ctx as any).textRendering = 'geometricPrecision';

  const shortSide = Math.min(canvasWidth, canvasHeight);
  const scale = shortSide / 1080;
  const fontSize = Math.round(56 * scale);
  const captionFont = `500 ${fontSize}px "Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`;
  ctx.font = captionFont;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextWidth = Math.round(canvasWidth * 0.78);
  const lines = breakCaptionLines(text, (str) => ctx.measureText(str).width, maxTextWidth);
  if (lines.length === 0) return null;

  const layout = computeBubbleLayout(lines, (str) => ctx.measureText(str).width, fontSize, scale);
  if (!layout) return null;

  const boxCenterX = Math.round(canvasWidth / 2);
  const boxCenterY = Math.round((yPercent / 100) * canvasHeight);
  const originX = Math.round(boxCenterX - layout.maxBoxWidth / 2);
  const originY = Math.round(boxCenterY - layout.totalHeight / 2);

  ctx.save();
  ctx.translate(originX, originY);

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.40)';
  ctx.shadowBlur = Math.round(18 * scale);
  ctx.shadowOffsetY = Math.round(6 * scale);
  ctx.fillStyle = color === 'white' ? '#FFFFFF' : '#000000';
  const bubblePath = new Path2D(layout.svgPath);
  ctx.fill(bubblePath);
  ctx.restore();

  ctx.fillStyle = color === 'white' ? '#000000' : '#FFFFFF';
  ctx.font = captionFont;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const bubbleCenterX = Math.round(layout.maxBoxWidth / 2);
  layout.lines.forEach((lineItem, index) => {
    const lineCenterY = Math.round((index + 0.5) * layout.lineHeight);
    ctx.fillText(lineItem.text, bubbleCenterX, lineCenterY);
  });

  ctx.restore();
  return captionCanvas;
}

export function createBrandingCanvas(
  branding: BrandingConfig | undefined,
  canvasWidth: number,
  canvasHeight: number
): HTMLCanvasElement | null {
  if (!branding?.enabled) return null;
  const handleText = formatBrandingHandle(branding.handle);
  if (!handleText) return null;

  const brandCanvas = document.createElement('canvas');
  brandCanvas.width = canvasWidth;
  brandCanvas.height = canvasHeight;
  const ctx = brandCanvas.getContext('2d');
  if (!ctx) return null;

  const scale = Math.min(canvasWidth, canvasHeight) / 1080;
  const baseFontSize = Math.round(30 * scale);
  const minFontSize = Math.max(12, Math.round(15 * scale));
  const padX = Math.round(20 * scale);
  const padY = Math.round(10 * scale);
  const margin = Math.round(36 * scale);
  const bottomMargin = Math.round(72 * scale);

  const fit = computeResponsiveBrandingFit(
    handleText,
    canvasWidth,
    baseFontSize,
    minFontSize,
    padX,
    margin,
    (fs, text) => {
      ctx.font = `600 ${fs}px "Archivo", system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif`;
      return ctx.measureText(text).width;
    }
  );
  const fontSize = fit.fontSize;

  ctx.font = `600 ${fontSize}px "Archivo", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const boxW = fit.boxWidth;
  const boxH = Math.round(fontSize + padY * 2);
  const radius = Math.round(14 * scale);

  let x = margin;
  let y = margin;
  if (branding.position === 'top-right') {
    x = canvasWidth - margin - boxW;
    y = margin;
  } else if (branding.position === 'bottom-left') {
    x = margin;
    y = canvasHeight - bottomMargin - boxH;
  } else if (branding.position === 'bottom-right') {
    x = canvasWidth - margin - boxW;
    y = canvasHeight - bottomMargin - boxH;
  }

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.4, branding.opacity || 0.85));
  ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
  ctx.beginPath();
  if (typeof (ctx as any).roundRect === 'function') {
    (ctx as any).roundRect(x, y, boxW, boxH, radius);
  } else {
    ctx.rect(x, y, boxW, boxH);
  }
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(handleText, x + boxW / 2, y + boxH / 2, fit.maxTextWidth);
  ctx.restore();

  return brandCanvas;
}
