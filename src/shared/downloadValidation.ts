// Validation and sanitization helpers for DOWNLOAD_CLIP payloads

export interface DownloadPayloadValidationResult {
  valid: boolean;
  url?: string;
  filename?: string;
  error?: string;
}

/**
 * Sanitizes a download filename to a safe single-segment basename.
 */
export function sanitizeDownloadFilename(rawFilename: unknown, fallback = 'clipki-video.mp4'): string {
  if (typeof rawFilename !== 'string') {
    return fallback;
  }

  // Strip directory components (both / and \)
  const normalized = rawFilename.replace(/\\/g, '/');
  const segments = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
  let basename = segments.length > 0 ? segments[segments.length - 1] : '';

  // Remove control chars and Windows-illegal filename characters
  basename = basename.replace(/[\x00-\x1f<>:"/\\|?*]/g, '').trim();

  // Prevent leading dots or empty result
  basename = basename.replace(/^\.+/, '');

  if (!basename) {
    return fallback;
  }

  // Cap length to a safe filesystem limit
  if (basename.length > 180) {
    const lastDot = basename.lastIndexOf('.');
    if (lastDot > 0 && basename.length - lastDot <= 10) {
      const ext = basename.slice(lastDot);
      basename = basename.slice(0, 180 - ext.length) + ext;
    } else {
      basename = basename.slice(0, 180);
    }
  }

  return basename;
}

/**
 * Validates that a download URL uses an expected local/extension-safe scheme
 * (data:video/*, data:application/octet-stream, or extension-origin blob: URL).
 */
export function isAllowedDownloadUrl(rawUrl: unknown, extensionOriginPrefix?: string): boolean {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
    return false;
  }

  const lower = rawUrl.toLowerCase();
  if (
    lower.startsWith('data:video/') ||
    lower.startsWith('data:application/zip') ||
    lower.startsWith('data:application/octet-stream')
  ) {
    return true;
  }

  if (extensionOriginPrefix && rawUrl.startsWith(`blob:${extensionOriginPrefix}`)) {
    return true;
  }

  return false;
}

/**
 * Validates and sanitizes a DOWNLOAD_CLIP message payload.
 */
export function validateDownloadPayload(
  payload: unknown,
  extensionOriginPrefix?: string
): DownloadPayloadValidationResult {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Invalid download payload' };
  }

  const { url, filename } = payload as { url?: unknown; filename?: unknown };

  if (!isAllowedDownloadUrl(url, extensionOriginPrefix)) {
    return { valid: false, error: 'Invalid or disallowed download URL scheme' };
  }

  return {
    valid: true,
    url: url as string,
    filename: sanitizeDownloadFilename(filename),
  };
}
