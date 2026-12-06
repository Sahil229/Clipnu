// Structured diagnostic reporter and safe video playback manager for Clipnu
export interface StructuredPlaybackDiagnostic {
  context: string;
  timestamp: string;
  error: {
    name: string;
    message: string;
    code?: number;
    stack?: string | null;
  };
  videoState: {
    currentSrc: string;
    readyState: number;
    readyStateLabel: string;
    networkState: number;
    networkStateLabel: string;
    paused: boolean;
    muted: boolean;
    volume: number;
    duration: number;
    currentTime: number;
    videoWidth: number;
    videoHeight: number;
    hasError: boolean;
    errorCode?: number;
    errorMessage?: string;
  } | null;
  extra?: Record<string, any>;
}

const READY_STATE_MAP: Record<number, string> = {
  0: 'HAVE_NOTHING (0)',
  1: 'HAVE_METADATA (1)',
  2: 'HAVE_CURRENT_DATA (2)',
  3: 'HAVE_FUTURE_DATA (3)',
  4: 'HAVE_ENOUGH_DATA (4)',
};

const NETWORK_STATE_MAP: Record<number, string> = {
  0: 'NETWORK_EMPTY (0)',
  1: 'NETWORK_IDLE (1)',
  2: 'NETWORK_LOADING (2)',
  3: 'NETWORK_NO_SOURCE (3)',
};

const MEDIA_ERROR_MAP: Record<number, string> = {
  1: 'MEDIA_ERR_ABORTED (1)',
  2: 'MEDIA_ERR_NETWORK (2)',
  3: 'MEDIA_ERR_DECODE (3)',
  4: 'MEDIA_ERR_SRC_NOT_SUPPORTED (4)',
};

/**
 * Capture and report rich structured playback diagnostics to console
 */
export function reportPlaybackDiagnostic(
  context: string,
  video: HTMLVideoElement | null,
  err: any,
  extra?: Record<string, any>
): StructuredPlaybackDiagnostic | null {
  // 1. Silently ignore benign browser events:
  // MEDIA_ERR_ABORTED (1) occurs naturally when a video unmounts, is paused, or when src changes
  const errorCode = video?.error?.code ?? err?.code;
  const errorName = err?.name || '';
  if (
    errorCode === 1 || // MEDIA_ERR_ABORTED
    errorName === 'AbortError' ||
    (typeof err?.message === 'string' &&
      (err.message.includes('interrupted by a call to pause') ||
        err.message.includes('The fetching process for the media resource was aborted')))
  ) {
    return null;
  }

  // 2. Silently ignore elements without a src attribute or empty source teardown
  const currentSrc = video?.currentSrc || video?.src || '';
  if (!currentSrc) {
    return null;
  }
  if (video && video.networkState === 3 && video.readyState === 0 && !video.videoWidth) {
    // Media element in NETWORK_NO_SOURCE with HAVE_NOTHING and 0x0 size: unmounted or revoked teardown
    return null;
  }

  const errorObj = {
    name: err?.name || (err instanceof DOMException ? 'DOMException' : 'UnknownError'),
    message: err?.message || String(err),
    code: err?.code,
    stack: err?.stack || null,
  };

  const videoState = video
    ? {
        currentSrc,
        readyState: video.readyState,
        readyStateLabel: READY_STATE_MAP[video.readyState] || `Unknown (${video.readyState})`,
        networkState: video.networkState,
        networkStateLabel: NETWORK_STATE_MAP[video.networkState] || `Unknown (${video.networkState})`,
        paused: video.paused,
        muted: video.muted,
        volume: video.volume,
        duration: isFinite(video.duration) ? video.duration : 0,
        currentTime: video.currentTime || 0,
        videoWidth: video.videoWidth || 0,
        videoHeight: video.videoHeight || 0,
        hasError: !!video.error,
        errorCode: video.error?.code,
        errorMessage: video.error
          ? `${MEDIA_ERROR_MAP[video.error.code] || 'Code ' + video.error.code}: ${video.error.message}`
          : undefined,
      }
    : null;

  const report: StructuredPlaybackDiagnostic = {
    context,
    timestamp: new Date().toISOString(),
    error: errorObj,
    videoState,
    extra,
  };

  // Use console.warn for diagnostics so that browser DevTools preserves full expandable details
  // without triggering spurious red error badges on chrome://extensions.
  const stateSummary = videoState
    ? ` [ready=${videoState.readyStateLabel}, net=${videoState.networkStateLabel}, size=${videoState.videoWidth}x${videoState.videoHeight}]`
    : '';
  console.warn(`[Clipnu Diagnostic] ${context}: ${errorObj.name} - ${errorObj.message}${stateSummary}`, report);
  return report;
}

/**
 * Safely plays an HTMLVideoElement with readyState validation,
 * automatic fallback for Autoplay policy (NotAllowedError -> muted play),
 * and structured error diagnostics.
 */
export async function safePlayVideo(
  video: HTMLVideoElement,
  options: {
    allowMutedFallback?: boolean;
    context?: string;
    onMutedFallbackApplied?: () => void;
  } = {}
): Promise<{ success: boolean; isMutedFallback: boolean; error?: any }> {
  const { allowMutedFallback = true, context = 'safePlayVideo', onMutedFallbackApplied } = options;

  if (!video) {
    return { success: false, isMutedFallback: false, error: new Error('No video element provided') };
  }

  // Ensure video is ready to play
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          cleanup();
          resolve(); // Try play anyway after timeout
        }, 1200);

        const onCanPlay = () => {
          cleanup();
          resolve();
        };

        const onError = () => {
          cleanup();
          const err = video.error;
          if (err && err.code === 1 /* MEDIA_ERR_ABORTED */) {
            resolve();
          } else {
            reject(err || new Error('Video loading error'));
          }
        };

        const cleanup = () => {
          clearTimeout(timeout);
          video.removeEventListener('canplay', onCanPlay);
          video.removeEventListener('error', onError);
        };

        video.addEventListener('canplay', onCanPlay, { once: true });
        video.addEventListener('error', onError, { once: true });
      });
    } catch (loadErr: any) {
      if (loadErr?.code !== 1 && loadErr?.name !== 'AbortError') {
        reportPlaybackDiagnostic(`${context}:waitForCanPlayFailed`, video, loadErr);
      }
      return { success: false, isMutedFallback: false, error: loadErr };
    }
  }

  // Attempt standard play
  try {
    await video.play();
    return { success: true, isMutedFallback: false };
  } catch (playErr: any) {
    // Check for Autoplay policy restriction (NotAllowedError)
    if (playErr?.name === 'NotAllowedError' && allowMutedFallback && !video.muted) {
      console.info(`[Clipnu] ${context}: Autoplay with sound restricted by browser policy. Falling back to muted playback...`);
      video.muted = true;
      if (onMutedFallbackApplied) {
        onMutedFallbackApplied();
      }

      try {
        await video.play();
        console.info(`[Clipnu] ${context}: Muted playback successfully started.`);
        return { success: true, isMutedFallback: true };
      } catch (mutedErr: any) {
        if (mutedErr?.name !== 'AbortError') {
          reportPlaybackDiagnostic(`${context}:mutedFallbackPlayFailed`, video, mutedErr);
        }
        return { success: false, isMutedFallback: true, error: mutedErr };
      }
    }

    // Report structured error for any non-abort failure (e.g. NotSupportedError, decode errors)
    if (playErr?.name !== 'AbortError') {
      reportPlaybackDiagnostic(`${context}:playFailed`, video, playErr);
    }
    return { success: false, isMutedFallback: false, error: playErr };
  }
}
