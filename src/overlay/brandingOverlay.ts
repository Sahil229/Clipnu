import { BrandingConfig } from '../shared/types';

export function formatBrandingHandle(rawHandle: string): string {
  const trimmed = (rawHandle || '').trim().slice(0, 32);
  if (!trimmed) return '';
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

export interface ResponsiveTextFit {
  fontSize: number;
  maxBoxWidth: number;
  maxTextWidth: number;
  boxWidth: number;
}

/**
 * Computes proportional font-size scaling so long creator handles stay centred
 * inside their rounded background container without clipping or overflow.
 */
export function computeResponsiveBrandingFit(
  handleText: string,
  containerWidth: number,
  baseFontSize: number,
  minFontSize: number,
  padX: number,
  margin: number,
  measureWidthFn?: (fontSize: number, text: string) => number
): ResponsiveTextFit {
  const maxBoxWidth = Math.max(48, Math.round(containerWidth - margin * 2));
  const maxTextWidth = Math.max(24, maxBoxWidth - padX * 2);
  const measure =
    measureWidthFn ||
    ((fs: number, text: string) => text.length * fs * 0.58);

  const baseWidth = measure(baseFontSize, handleText);
  let fontSize = baseFontSize;
  if (baseWidth > maxTextWidth && baseWidth > 0) {
    const ratio = maxTextWidth / baseWidth;
    fontSize = Math.max(minFontSize, Math.floor(baseFontSize * ratio));
  }

  let finalWidth = measure(fontSize, handleText);
  while (finalWidth > maxTextWidth && fontSize > minFontSize) {
    fontSize -= 1;
    finalWidth = measure(fontSize, handleText);
  }

  const boxWidth = Math.min(maxBoxWidth, Math.ceil(finalWidth + padX * 2));
  return {
    fontSize,
    maxBoxWidth,
    maxTextWidth,
    boxWidth,
  };
}

export function getBrandingPreviewPositionStyle(
  position: BrandingConfig['position']
): Record<string, string> {
  switch (position) {
    case 'top-left':
      return { top: '12px', left: '12px' };
    case 'top-right':
      return { top: '12px', right: '12px' };
    case 'bottom-left':
      return { bottom: '44px', left: '12px' };
    case 'bottom-right':
    default:
      return { bottom: '44px', right: '12px' };
  }
}
