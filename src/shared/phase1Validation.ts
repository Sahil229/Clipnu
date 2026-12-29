import { FrameRegionSelection } from './types';

export function isValidFrameSelection(
  frame: FrameRegionSelection | null | undefined
): boolean {
  if (!frame || !frame.isComplete || !frame.normalized) {
    return false;
  }
  const { width, height } = frame.normalized;
  return (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  );
}

export function hasValidSaveSelection(
  frame1: FrameRegionSelection | null | undefined,
  frame2: FrameRegionSelection | null | undefined
): boolean {
  return isValidFrameSelection(frame1) || isValidFrameSelection(frame2);
}

export function canSaveNewClip(options: {
  savedCount: number;
  savedClipsMax: number;
  isUpdatingExisting: boolean;
}): boolean {
  if (options.isUpdatingExisting) {
    return true;
  }
  return options.savedCount < Math.max(1, options.savedClipsMax);
}

export function isFreeExportQuotaExhausted(options: {
  monthlyExportsMax: number | null;
  exportsUsed?: number;
  exportsRemaining?: number | null;
}): boolean {
  if (options.monthlyExportsMax === null) {
    return false;
  }
  if (typeof options.exportsRemaining === 'number') {
    return options.exportsRemaining <= 0;
  }
  const used = typeof options.exportsUsed === 'number' ? options.exportsUsed : 0;
  return used >= options.monthlyExportsMax;
}
