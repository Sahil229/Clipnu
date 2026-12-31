// Background service worker for Clipnu
import { ExtensionMessage, CaptureDiagnostics, ExtensionAuthState } from '../shared/types';
import { validateDownloadPayload } from '../shared/downloadValidation';
import { isSupportedPlatformUrl } from '../content/platformAdapter';
import {
  DEFAULT_PUBLIC_PRICING,
  parsePublicPricingResponse,
  PublicPricingSnapshot,
} from '../shared/pricing';
import {
  deserializeClipRecordFromIpc,
  getAllSavedClipMetadata,
  getAllSavedClips,
  getSavedClipById,
  LibraryLimitError,
  saveClipRecord,
  deleteSavedClipRecord,
  serializeClipRecordForIpc,
} from '../shared/clipStorage';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBSITE_BASE_URL,
  DISCONNECTED_AUTH_STATE,
  isAllowedBridgeOrigin,
  isSessionExpired,
  mapAuthErrorMessage,
  sanitizeApiBaseUrl,
  shouldRevokePreviousSessionOnSwitch,
  STORAGE_KEY_ANON_TOKEN,
  STORAGE_KEY_AUTH_SESSION,
  STORAGE_KEY_DEVICE_ID,
  STORAGE_KEY_TRUSTED_API_BASE_URL,
  StoredExtensionAuthSession,
  toPublicAuthState,
} from '../shared/authBridge';

const SUPPORTED_TAB_URL_PATTERNS = [
  'https://www.youtube.com/*',
  'https://www.twitch.tv/*',
  'https://clips.twitch.tv/*',
  'https://kick.com/*',
  'https://www.kick.com/*',
];

const OFFSCREEN_PATH = 'src/offscreen/index.html';
const SESSION_VERIFY_INTERVAL_MS = 5 * 60_000;

interface BackendEntitlementPayload {
  userId: string;
  email: string | null;
  plan: 'free' | 'pro';
  licenceType: 'none' | 'monthly' | 'yearly' | 'lifetime';
  status: 'active' | 'paused' | 'past_due' | 'cancelled' | 'expired';
  usage?: {
    periodKey: string;
    exportsUsed: number;
    exportsRemaining: number | null;
  };
}

let cachedPublicPricing: { value: PublicPricingSnapshot; fetchedAt: number } | null = null;
const PRICING_CACHE_TTL_MS = 5 * 60_000;

async function fetchCachedPublicPricing(): Promise<PublicPricingSnapshot> {
  if (cachedPublicPricing && Date.now() - cachedPublicPricing.fetchedAt < PRICING_CACHE_TTL_MS) {
    return cachedPublicPricing.value;
  }
  try {
    const apiBaseUrl = await readTrustedApiBaseUrl();
    const res = await fetch(`${apiBaseUrl}/api/v2/pricing`, { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown } | null;
      if (json?.ok && json.data) {
        const parsed = parsePublicPricingResponse(json.data);
        cachedPublicPricing = { value: parsed, fetchedAt: Date.now() };
        return parsed;
      }
    }
  } catch {}
  return cachedPublicPricing
    ? { ...cachedPublicPricing.value, isStaleFallback: true }
    : { ...DEFAULT_PUBLIC_PRICING, isStaleFallback: true };
}

async function getOrCreateDeviceId(): Promise<string> {
  try {
    const existing = await chrome.storage.local.get(STORAGE_KEY_DEVICE_ID);
    const id = existing?.[STORAGE_KEY_DEVICE_ID];
    if (typeof id === 'string' && /^dev_[0-9a-f-]{36}$/i.test(id)) {
      return id;
    }
  } catch {}
  const newId = `dev_${crypto.randomUUID()}`;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY_DEVICE_ID]: newId });
  } catch {}
  return newId;
}

function getDeviceLabel(): string {
  try {
    const ua = navigator.userAgent || '';
    if (ua.includes('Windows')) return 'Chrome on Windows';
    if (ua.includes('Mac OS') || ua.includes('Macintosh')) return 'Chrome on macOS';
    if (ua.includes('CrOS')) return 'Chrome on ChromeOS';
    if (ua.includes('Linux')) return 'Chrome on Linux';
  } catch {}
  return 'Chrome Browser';
}

async function readStoredAuthSession(): Promise<StoredExtensionAuthSession | null> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY_AUTH_SESSION);
    const raw = result?.[STORAGE_KEY_AUTH_SESSION] as StoredExtensionAuthSession | undefined;
    if (!raw || typeof raw.sessionToken !== 'string' || !raw.sessionToken) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

async function writeStoredAuthSession(session: StoredExtensionAuthSession): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY_AUTH_SESSION]: session });
}

async function readTrustedApiBaseUrl(): Promise<string> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY_TRUSTED_API_BASE_URL);
    const raw = result?.[STORAGE_KEY_TRUSTED_API_BASE_URL];
    if (typeof raw === 'string' && raw.trim()) {
      return sanitizeApiBaseUrl(raw);
    }
  } catch {}
  return DEFAULT_API_BASE_URL;
}

async function writeTrustedApiBaseUrl(rawUrl: unknown): Promise<void> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
  const sanitized = sanitizeApiBaseUrl(rawUrl);
  try {
    await chrome.storage.local.set({ [STORAGE_KEY_TRUSTED_API_BASE_URL]: sanitized });
  } catch {}
}

let anonRegisterInFlight: Promise<string | null> | null = null;

async function getOrRegisterAnonymousToken(apiBaseUrl?: string): Promise<string | null> {
  const baseUrl = sanitizeApiBaseUrl(apiBaseUrl ?? DEFAULT_API_BASE_URL);
  try {
    const existing = await chrome.storage.local.get(STORAGE_KEY_ANON_TOKEN);
    const token = existing?.[STORAGE_KEY_ANON_TOKEN];
    if (typeof token === 'string' && token.startsWith('ckanon_')) {
      return token;
    }
  } catch {}

  if (anonRegisterInFlight) {
    return anonRegisterInFlight;
  }

  anonRegisterInFlight = (async () => {
    try {
      const res = await fetch(`${baseUrl}/api/auth/anonymous/register`, {
        method: 'POST',
        cache: 'no-store',
      });
      const body = (await res.json().catch(() => null)) as
        | { ok: true; data: { installToken: string } }
        | null;
      if (res.ok && body?.ok && body.data?.installToken) {
        await chrome.storage.local.set({ [STORAGE_KEY_ANON_TOKEN]: body.data.installToken });
        return body.data.installToken;
      }
    } catch {}
    return null;
  })();

  try {
    return await anonRegisterInFlight;
  } finally {
    anonRegisterInFlight = null;
  }
}

async function getActiveBackendAuth(): Promise<{ token: string; apiBaseUrl: string } | null> {
  const stored = await readStoredAuthSession();
  if (stored && !isSessionExpired(stored.expiresAt)) {
    return {
      token: stored.sessionToken,
      apiBaseUrl: sanitizeApiBaseUrl(stored.apiBaseUrl),
    };
  }
  const anonToken = await getOrRegisterAnonymousToken(DEFAULT_API_BASE_URL);
  if (!anonToken) return null;
  return {
    token: anonToken,
    apiBaseUrl: sanitizeApiBaseUrl(DEFAULT_API_BASE_URL),
  };
}

async function clearStoredAuthSession(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEY_AUTH_SESSION);
}

function broadcastAuthState(state: ExtensionAuthState): void {
  chrome.tabs.query({ url: SUPPORTED_TAB_URL_PATTERNS }, (tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'AUTH_STATUS_CHANGED', payload: state }).catch(() => {});
      }
    }
  });
}

let exchangeInFlight: Promise<ExtensionAuthState> | null = null;

async function revokeSessionTokenSafely(apiBaseUrl: string, sessionToken: string): Promise<void> {
  try {
    const baseUrl = sanitizeApiBaseUrl(apiBaseUrl);
    await fetch(`${baseUrl}/api/auth/extension/revoke`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionToken}`,
      },
      cache: 'no-store',
    });
  } catch {
    // Best-effort cleanup; never block a legitimate new connection or expose tokens
  }
}

async function performExchangeCodeForSession(
  code: string,
  apiBaseUrl?: string
): Promise<ExtensionAuthState> {
  const baseUrl = apiBaseUrl
    ? sanitizeApiBaseUrl(apiBaseUrl)
    : await readTrustedApiBaseUrl();
  const previousSession = await readStoredAuthSession();
  const deviceId = await getOrCreateDeviceId();
  const deviceLabel = getDeviceLabel();
  const response = await fetch(`${baseUrl}/api/auth/extension/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim(), deviceId, deviceLabel }),
    cache: 'no-store',
  });

  const payload = (await response.json().catch(() => null)) as
    | {
        ok: true;
        data: {
          sessionToken: string;
          expiresAt: string;
          entitlement: BackendEntitlementPayload;
        };
      }
    | {
        ok: false;
        error?: {
          code?: string;
          message?: string;
          details?: { activeDeviceLabel?: string; lastActiveAt?: string };
        };
      }
    | null;

  if (!response.ok || !payload || !payload.ok) {
    const codeStr = payload && !payload.ok ? payload.error?.code : undefined;
    const msgStr = payload && !payload.ok ? payload.error?.message : undefined;
    if (response.status === 409 || codeStr === 'DEVICE_LIMIT_REACHED') {
      const limitState: ExtensionAuthState = {
        ...DISCONNECTED_AUTH_STATE,
        status: 'device_limit',
        activeDeviceLabel: payload && !payload.ok ? payload.error?.details?.activeDeviceLabel ?? null : null,
        errorMessage: mapAuthErrorMessage(codeStr, msgStr),
      };
      broadcastAuthState(limitState);
      return limitState;
    }
    return {
      ...DISCONNECTED_AUTH_STATE,
      status: 'error',
      errorMessage: mapAuthErrorMessage(codeStr, msgStr),
    };
  }

  // If switching from a different user account on this installation, revoke the old session first
  if (
    previousSession &&
    shouldRevokePreviousSessionOnSwitch(
      previousSession,
      payload.data.entitlement.userId,
      payload.data.sessionToken
    )
  ) {
    await revokeSessionTokenSafely(previousSession.apiBaseUrl, previousSession.sessionToken);
  }

  const session: StoredExtensionAuthSession = {
    sessionToken: payload.data.sessionToken,
    expiresAt: payload.data.expiresAt,
    apiBaseUrl: baseUrl,
    userId: payload.data.entitlement.userId,
    email: payload.data.entitlement.email,
    plan: payload.data.entitlement.plan,
    licenceType: payload.data.entitlement.licenceType,
    entitlementStatus: payload.data.entitlement.status,
    usage: payload.data.entitlement.usage,
    lastVerifiedAt: Date.now(),
  };

  await writeStoredAuthSession(session);
  const publicState = toPublicAuthState(session);
  broadcastAuthState(publicState);
  return publicState;
}

async function exchangeCodeForSession(
  code: string,
  apiBaseUrl?: string
): Promise<ExtensionAuthState> {
  const run = async () => performExchangeCodeForSession(code, apiBaseUrl);
  const next = exchangeInFlight
    ? exchangeInFlight.catch(() => undefined).then(run)
    : run();
  exchangeInFlight = next;
  try {
    return await next;
  } finally {
    if (exchangeInFlight === next) {
      exchangeInFlight = null;
    }
  }
}

async function verifyAndGetAuthState(forceVerify = false): Promise<ExtensionAuthState> {
  const stored = await readStoredAuthSession();
  if (!stored) {
    // Anonymous Free user: fetch usage from backend if registered
    const anonToken = await getOrRegisterAnonymousToken(DEFAULT_API_BASE_URL);
    if (!anonToken) {
      return {
        ...DISCONNECTED_AUTH_STATE,
        backendReachable: false,
        errorMessage: 'Unable to reach Clipki server. Check your connection and retry.',
      };
    }
    try {
      const baseUrl = sanitizeApiBaseUrl(DEFAULT_API_BASE_URL);
      let res = await fetch(`${baseUrl}/api/entitlement`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${anonToken}` },
        cache: 'no-store',
      });
      if (res.status === 401) {
        await chrome.storage.local.remove(STORAGE_KEY_ANON_TOKEN).catch(() => {});
        const refreshedToken = await getOrRegisterAnonymousToken(baseUrl);
        if (refreshedToken) {
          res = await fetch(`${baseUrl}/api/entitlement`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${refreshedToken}` },
            cache: 'no-store',
          });
        }
      }
      const body = (await res.json().catch(() => null)) as
        | { ok: true; data: BackendEntitlementPayload }
        | null;
      if (res.ok && body?.ok) {
        return {
          ...DISCONNECTED_AUTH_STATE,
          usage: body.data.usage,
          lastVerifiedAt: Date.now(),
          backendReachable: true,
        };
      }
      return {
        ...DISCONNECTED_AUTH_STATE,
        backendReachable: false,
        errorMessage: 'Unable to reach Clipki server. Check your connection and retry.',
      };
    } catch {
      return {
        ...DISCONNECTED_AUTH_STATE,
        backendReachable: false,
        errorMessage: 'Unable to reach Clipki server. Check your connection and retry.',
      };
    }
  }

  if (isSessionExpired(stored.expiresAt)) {
    await clearStoredAuthSession();
    const expiredState: ExtensionAuthState = {
      ...DISCONNECTED_AUTH_STATE,
      status: 'expired',
      errorMessage: mapAuthErrorMessage('SESSION_EXPIRED'),
    };
    broadcastAuthState(expiredState);
    return expiredState;
  }

  const isFresh = Date.now() - stored.lastVerifiedAt < SESSION_VERIFY_INTERVAL_MS;
  if (!forceVerify && isFresh) {
    return toPublicAuthState(stored);
  }

  const baseUrl = sanitizeApiBaseUrl(stored.apiBaseUrl);
  try {
    const response = await fetch(`${baseUrl}/api/auth/extension/session`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${stored.sessionToken}`,
      },
      cache: 'no-store',
    });

    const payload = (await response.json().catch(() => null)) as
      | { ok: true; data: { entitlement: BackendEntitlementPayload } }
      | { ok: false; error?: { code?: string; message?: string } }
      | null;

    if (response.status === 401) {
      await clearStoredAuthSession();
      const codeStr = payload && !payload.ok ? payload.error?.code : 'SESSION_EXPIRED';
      const msgStr = payload && !payload.ok ? payload.error?.message : undefined;
      const expiredState: ExtensionAuthState = {
        ...DISCONNECTED_AUTH_STATE,
        status: 'expired',
        errorMessage: mapAuthErrorMessage(codeStr, msgStr),
      };
      broadcastAuthState(expiredState);
      return expiredState;
    }

    if (!response.ok || !payload || !payload.ok) {
      const codeStr = payload && !payload.ok ? payload.error?.code : undefined;
      const msgStr = payload && !payload.ok ? payload.error?.message : undefined;
      return {
        ...toPublicAuthState(stored),
        errorMessage: mapAuthErrorMessage(codeStr, msgStr),
      };
    }

    const updated: StoredExtensionAuthSession = {
      ...stored,
      userId: payload.data.entitlement.userId,
      email: payload.data.entitlement.email,
      plan: payload.data.entitlement.plan,
      licenceType: payload.data.entitlement.licenceType,
      entitlementStatus: payload.data.entitlement.status,
      usage: payload.data.entitlement.usage,
      lastVerifiedAt: Date.now(),
    };
    await writeStoredAuthSession(updated);
    return toPublicAuthState(updated);
  } catch {
    // Network offline / transient error: keep cached session until expiry or next verify
    return {
      ...toPublicAuthState(stored),
      backendReachable: false,
      errorMessage: 'Unable to reach Clipki server to refresh session.',
    };
  }
}

async function disconnectAuthSession(): Promise<ExtensionAuthState> {
  const stored = await readStoredAuthSession();
  if (stored) {
    const baseUrl = sanitizeApiBaseUrl(stored.apiBaseUrl);
    try {
      await fetch(`${baseUrl}/api/auth/extension/revoke`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stored.sessionToken}`,
        },
        cache: 'no-store',
      });
    } catch {
      // Best-effort revocation; always clear local session
    }
  }
  await clearStoredAuthSession();
  const disconnected = { ...DISCONNECTED_AUTH_STATE };
  broadcastAuthState(disconnected);
  return disconnected;
}

// Helper to check whether the offscreen document is already running
async function hasOffscreenDocument(): Promise<boolean> {
  if ('getContexts' in chrome.runtime) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    return contexts.length > 0;
  }
  return false;
}

// Helper to ensure the offscreen document exists
async function ensureOffscreenDocument(): Promise<void> {
  const exists = await hasOffscreenDocument();
  if (exists) {
    return;
  }

  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: [
        chrome.offscreen.Reason.USER_MEDIA,
        chrome.offscreen.Reason.AUDIO_PLAYBACK,
      ],
      justification: 'Capture and process active YouTube tab video and audio stream for Clipnu recording and composition',
    });
  } catch (err: any) {
    if (!err?.message?.includes('Only a single offscreen document may be created')) {
      console.warn('Clipnu Background: Error creating offscreen document:', err);
    }
  }
}

// Helper to close the offscreen document
async function closeOffscreenDocument(): Promise<void> {
  const exists = await hasOffscreenDocument();
  if (!exists) return;

  try {
    await chrome.offscreen.closeDocument();
  } catch (err) {
    console.warn('Clipnu Background: Error closing offscreen document:', err);
  }
}

// Helper to obtain tab media stream ID via chrome.tabCapture callback API
function getTabMediaStreamId(targetTabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId }, (streamId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!streamId) {
        reject(new Error('Failed to acquire streamId from chrome.tabCapture'));
      } else {
        resolve(streamId);
      }
    });
  });
}

// Keep offscreen document lazy — only spin up when user opens Clipnu on YouTube or fallback capture is needed.

function isRestrictedTabUrl(url?: string): boolean {
  if (!url) return false;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://') ||
    url.startsWith('view-source:') ||
    url.startsWith('https://chromewebstore.google.com/') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

// 1. Toolbar icon click listener: toggles overlay on any injectable page (and YouTube tabs opened before install)
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  if (isSupportedPlatformUrl(tab.url)) {
    // Ensure offscreen document is ready in memory
    ensureOffscreenDocument().catch(() => {});
  }

  const message: ExtensionMessage = {
    type: 'TOGGLE_OVERLAY',
  };

  try {
    await chrome.tabs.sendMessage(tab.id, message);
    return;
  } catch {
    // Content script not yet injected (e.g. non-YouTube page or tab open before install/update)
  }

  if (isRestrictedTabUrl(tab.url)) {
    console.warn('Clipnu: Cannot open overlay on restricted browser page:', tab.url);
    return;
  }

  try {
    const manifest = chrome.runtime.getManifest();
    const contentFiles = manifest.content_scripts?.[0]?.js;
    const files = contentFiles && contentFiles.length > 0 ? contentFiles : ['src/content/index.js'];

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files,
    });

    // Retry sending TOGGLE_OVERLAY while the freshly injected script mounts
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await chrome.tabs.sendMessage(tab.id, message);
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  } catch (error) {
    console.warn('Clipnu: Could not inject or communicate with tab:', error);
  }
});

let activeCaptureTabId: number | null = null;

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeCaptureTabId === tabId) {
    activeCaptureTabId = null;
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }).catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (activeCaptureTabId === tabId && changeInfo.status === 'loading') {
    activeCaptureTabId = null;
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }).catch(() => {});
  }
});

// 2. Message router for Tab Capture & MediaRecorder Recording
chrome.runtime.onMessage.addListener((message: ExtensionMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message.type !== 'string') {
    return false;
  }

  if (message.type === 'PREPARE_TAB_CAPTURE') {
    const tabId = sender.tab?.id;
    if (!tabId) {
      sendResponse({ status: 'error', errorMessage: 'Target tab ID not found' });
      return true;
    }

    (async () => {
      try {
        await ensureOffscreenDocument();

        // If tab is already actively streaming, reuse existing stream without calling getMediaStreamId again
        if (activeCaptureTabId === tabId) {
          sendResponse({ status: 'ready' });
          return;
        }

        const streamId = await getTabMediaStreamId(tabId);
        activeCaptureTabId = tabId;
        const diagnostics = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_PREPARE_CAPTURE',
          payload: { streamId },
        });
        sendResponse(diagnostics);
      } catch (err: any) {
        if (err?.message?.includes('active stream')) {
          activeCaptureTabId = tabId;
          sendResponse({ status: 'ready' });
        } else {
          console.warn('Clipnu Background: Error in PREPARE_TAB_CAPTURE:', err);
          sendResponse({ status: 'error', errorMessage: err?.message });
        }
      }
    })();

    return true;
  }

  if (message.type === 'OFFSCREEN_RELEASE_CAPTURE') {
    activeCaptureTabId = null;
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_RELEASE_CAPTURE' }).catch(() => {});
    sendResponse({ status: 'released' });
    return true;
  }

  if ((message as any).type === 'PREWARM_OFFSCREEN') {
    ensureOffscreenDocument()
      .then(() => sendResponse({ status: 'ready' }))
      .catch((err) => sendResponse({ status: 'error', message: err?.message }));
    return true;
  }

  if (message.type === 'START_TAB_CAPTURE' || (message.type as any) === 'START_RECORDING') {
    const tabId = sender.tab?.id;
    if (!tabId) {
      sendResponse({
        status: 'error',
        hasVideoTrack: false,
        hasAudioTrack: false,
        width: 0,
        height: 0,
        frameRate: 0,
        errorMessage: 'Target tab ID not found',
      } as CaptureDiagnostics);
      return true;
    }

    (async () => {
      try {
        await ensureOffscreenDocument();

        let streamId: string | null = null;
        // Only request a new streamId if this tab is not already actively streaming
        if (activeCaptureTabId !== tabId) {
          try {
            streamId = await getTabMediaStreamId(tabId);
            activeCaptureTabId = tabId;
          } catch (streamErr: any) {
            if (streamErr?.message?.includes('active stream')) {
              activeCaptureTabId = tabId;
              streamId = null;
            } else {
              throw streamErr;
            }
          }
        }

        // Instruct offscreen document to begin recording (instantaneous if stream already pre-warmed)
        let diagnostics: CaptureDiagnostics = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_START_CAPTURE',
          payload: { streamId },
        });

        // If the offscreen document reported missing stream (e.g. stream lost across reload), retry clean capture once
        if (diagnostics.status === 'error' && !streamId) {
          try {
            activeCaptureTabId = null;
            streamId = await getTabMediaStreamId(tabId);
            activeCaptureTabId = tabId;
            diagnostics = await chrome.runtime.sendMessage({
              type: 'OFFSCREEN_START_CAPTURE',
              payload: { streamId },
            });
          } catch (retryErr: any) {
            console.warn('Clipnu Background: Retry stream acquisition warning:', retryErr);
          }
        }

        if (diagnostics.status === 'error') {
          activeCaptureTabId = null;
        }

        sendResponse(diagnostics);
      } catch (err: any) {
        activeCaptureTabId = null;
        console.error('Clipnu Background: Failed to start tab capture & recording:', err);
        sendResponse({
          status: 'error',
          hasVideoTrack: false,
          hasAudioTrack: false,
          width: 0,
          height: 0,
          frameRate: 0,
          errorMessage: err?.message || 'Failed to start tab recording',
        } as CaptureDiagnostics);
      }
    })();

    return true; // Keep message channel open for async response
  }

  if (message.type === 'STOP_TAB_CAPTURE' || (message.type as any) === 'STOP_RECORDING') {
    (async () => {
      try {
        const diagnostics: CaptureDiagnostics = await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_STOP_CAPTURE',
        });
        activeCaptureTabId = null;
        sendResponse(diagnostics);
      } catch (err: any) {
        console.warn('Clipnu Background: Error stopping recording:', err);
        sendResponse({
          status: 'stopped',
          hasVideoTrack: false,
          hasAudioTrack: false,
          width: 0,
          height: 0,
          frameRate: 0,
          errorMessage: err?.message,
        } as CaptureDiagnostics);
      }
    })();

    return true;
  }

  if (message.type === 'OFFSCREEN_GET_RECORDING_BLOB') {
    (async () => {
      try {
        const info = await chrome.runtime.sendMessage(message);
        sendResponse(info);
      } catch (err: any) {
        sendResponse({ hasBlob: false, blobSize: 0, mimeType: '', blobUrl: '' });
      }
    })();
    return true;
  }

  // STEP 04: Forward Vertical Composition Rendering requests to Offscreen Document
  if (message.type === 'START_RENDER_COMPOSITION') {
    (async () => {
      try {
        await ensureOffscreenDocument();
        const result = await chrome.runtime.sendMessage(message);
        sendResponse(result);
      } catch (err: any) {
        console.error('Clipnu Background: Render composition error:', err);
        sendResponse({
          status: 'error',
          progress: 0,
          width: 1080,
          height: 1920,
          duration: 0,
          blobSize: 0,
          mimeType: '',
          playbackVerified: false,
          errorMessage: err?.message || 'Failed to execute vertical composition rendering',
        });
      }
    })();
    return true;
  }

  if (message.type === 'CANCEL_RENDER_COMPOSITION') {
    (async () => {
      try {
        const result = await chrome.runtime.sendMessage(message);
        sendResponse(result);
      } catch (err: any) {
        sendResponse({ status: 'cancelled' });
      }
    })();
    return true;
  }

  if (message.type === 'DOWNLOAD_CLIP') {
    const validation = validateDownloadPayload((message as any).payload, chrome.runtime.getURL(''));
    if (!validation.valid || !validation.url || !validation.filename) {
      sendResponse({ success: false, error: validation.error || 'Invalid download request' });
      return false;
    }

    chrome.downloads.download(
      {
        url: validation.url,
        filename: validation.filename,
        saveAs: false, // Auto-save directly to Downloads folder without dialog
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({
            success: false,
            error: chrome.runtime.lastError.message || 'Download failed',
          });
        } else {
          sendResponse({ success: !!downloadId, downloadId });
        }
      }
    );
    return true;
  }

  if (message.type === 'RENDER_PROGRESS_UPDATE') {
    // Broadcast progress update from offscreen document to all active supported-platform tabs
    chrome.tabs.query({ url: SUPPORTED_TAB_URL_PATTERNS }, (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, message).catch(() => {});
        }
      }
    });
    return false;
  }

  // M3-Spike isolated AI transcription message routing (only route tab-originated UI requests)
  if (
    sender.tab &&
    ((message.type as string) === 'AI_SPIKE_TRANSCRIBE' ||
      (message.type as string) === 'AI_SPIKE_CANCEL' ||
      (message.type as string) === 'AI_SPIKE_CACHE_STATUS' ||
      (message.type as string) === 'AI_SPIKE_CLEAR_CACHE')
  ) {
    let responded = false;
    const respondOnce = (payload: any) => {
      if (responded) return;
      responded = true;
      try {
        sendResponse(payload);
      } catch {}
    };

    (async () => {
      const keepAliveTimer =
        (message.type as string) === 'AI_SPIKE_TRANSCRIBE'
          ? setInterval(() => {
              try {
                chrome.runtime.getPlatformInfo(() => {});
              } catch {}
            }, 20_000)
          : null;

      try {
        await ensureOffscreenDocument();

        // Wait briefly for aiOffscreen.ts module listener if offscreen document just spawned
        for (let attempt = 0; attempt < 15; attempt++) {
          try {
            const ping = await chrome.runtime.sendMessage({ type: 'AI_SPIKE_PING' });
            if (ping?.ready) break;
          } catch {
            await new Promise((r) => setTimeout(r, 80));
          }
        }

        const result = await chrome.runtime.sendMessage(message);
        respondOnce(result ?? { ok: false, error: 'Empty response from AI offscreen host' });
      } catch (err: any) {
        respondOnce({ ok: false, error: err?.message || 'AI spike offscreen error' });
      } finally {
        if (keepAliveTimer !== null) {
          clearInterval(keepAliveTimer);
        }
      }
    })();
    return true;
  }

  if ((message.type as string) === 'AI_SPIKE_PROGRESS') {
    chrome.tabs.query({ url: SUPPORTED_TAB_URL_PATTERNS }, (tabs) => {
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, message).catch(() => {});
        }
      }
    });
    return false;
  }

  if (message.type === 'AUTH_GET_STATUS') {
    verifyAndGetAuthState(false)
      .then((state) => sendResponse(state))
      .catch(() => sendResponse({ ...DISCONNECTED_AUTH_STATE, status: 'error', errorMessage: 'Failed to read session.' }));
    return true;
  }

  if (message.type === 'AUTH_REFRESH_SESSION') {
    verifyAndGetAuthState(true)
      .then((state) => sendResponse(state))
      .catch(() => sendResponse({ ...DISCONNECTED_AUTH_STATE, status: 'error', errorMessage: 'Failed to refresh session.' }));
    return true;
  }

  if (message.type === 'AUTH_CONNECT_WITH_CODE') {
    const payload = message.payload as { code?: string; apiBaseUrl?: string } | undefined;
    if (!payload?.code || !payload.code.trim()) {
      sendResponse({
        ...DISCONNECTED_AUTH_STATE,
        status: 'error',
        errorMessage: 'Please enter a connection code from your Clipki account page.',
      });
      return false;
    }
    exchangeCodeForSession(payload.code, payload.apiBaseUrl)
      .then((state) => sendResponse(state))
      .catch(() =>
        sendResponse({
          ...DISCONNECTED_AUTH_STATE,
          status: 'error',
          errorMessage: 'Unable to reach Clipki server to connect account.',
        })
      );
    return true;
  }

  if (message.type === 'AUTH_DISCONNECT') {
    disconnectAuthSession()
      .then((state) => sendResponse(state))
      .catch(() => sendResponse({ ...DISCONNECTED_AUTH_STATE }));
    return true;
  }

  if (message.type === 'EXPORT_QUOTA_RESERVE') {
    (async () => {
      try {
        const auth = await getActiveBackendAuth();
        if (!auth) {
          sendResponse({
            allowed: false,
            errorMessage: 'Unable to verify export quota. Please check your connection.',
          });
          return;
        }
        const res = await fetch(`${auth.apiBaseUrl}/api/exports/reserve`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${auth.token}` },
          cache: 'no-store',
        });
        const body = (await res.json().catch(() => null)) as
          | {
              ok: true;
              data: {
                allowed: boolean;
                unlimited: boolean;
                reservationId: string | null;
                usage: { periodKey: string; exportsUsed: number; exportsRemaining: number | null };
              };
            }
          | { ok: false; error?: { code?: string; message?: string } }
          | null;

        if (!res.ok || !body || !body.ok) {
          const code = body && !body.ok ? body.error?.code : undefined;
          const msg = body && !body.ok ? body.error?.message : undefined;
          sendResponse({
            allowed: false,
            quotaExceeded: res.status === 429 || code === 'EXPORT_QUOTA_EXCEEDED',
            errorMessage: mapAuthErrorMessage(code, msg),
          });
          return;
        }
        sendResponse(body.data);
      } catch {
        sendResponse({
          allowed: false,
          errorMessage: 'Unable to reach Clipki server to verify export quota.',
        });
      }
    })();
    return true;
  }

  if (message.type === 'EXPORT_QUOTA_COMMIT' || message.type === 'EXPORT_QUOTA_RELEASE') {
    const reservationId = (message.payload as { reservationId?: string } | undefined)?.reservationId;
    if (!reservationId) {
      sendResponse({ ok: true });
      return false;
    }
    (async () => {
      try {
        const auth = await getActiveBackendAuth();
        if (!auth) {
          sendResponse({ ok: false });
          return;
        }
        const endpoint =
          message.type === 'EXPORT_QUOTA_COMMIT' ? '/api/exports/commit' : '/api/exports/release';
        const res = await fetch(`${auth.apiBaseUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${auth.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ reservationId }),
          cache: 'no-store',
        });
        if (res.ok) {
          const updatedState = await verifyAndGetAuthState(false);
          broadcastAuthState(updatedState);
        }
        sendResponse({ ok: res.ok });
      } catch {
        sendResponse({ ok: false });
      }
    })();
    return true;
  }

  if (message.type === 'GET_PUBLIC_PRICING') {
    (async () => {
      try {
        const pricing = await fetchCachedPublicPricing();
        sendResponse({ ok: true, pricing });
      } catch {
        sendResponse({ ok: true, pricing: DEFAULT_PUBLIC_PRICING });
      }
    })();
    return true;
  }

  if (message.type === 'CLIP_STORAGE_GET_ALL_META') {
    const maxClips = (message.payload as { maxClips?: number } | undefined)?.maxClips;
    getAllSavedClipMetadata(maxClips)
      .then((metadata) => sendResponse({ ok: true, metadata }))
      .catch(() => sendResponse({ ok: false, metadata: [] }));
    return true;
  }

  if (message.type === 'CLIP_STORAGE_GET_ALL') {
    const maxClips = (message.payload as { maxClips?: number } | undefined)?.maxClips;
    (async () => {
      try {
        const records = await getAllSavedClips(maxClips);
        const serialized = [];
        for (const rec of records) {
          serialized.push(await serializeClipRecordForIpc(rec));
        }
        sendResponse({ ok: true, records: serialized });
      } catch {
        sendResponse({ ok: false, records: [] });
      }
    })();
    return true;
  }

  if (message.type === 'CLIP_STORAGE_GET_BY_ID') {
    const id = (message.payload as { id?: string } | undefined)?.id;
    if (!id) {
      sendResponse({ ok: false, record: null });
      return false;
    }
    (async () => {
      try {
        const rec = await getSavedClipById(id);
        if (!rec) {
          sendResponse({ ok: true, record: null });
          return;
        }
        sendResponse({ ok: true, record: await serializeClipRecordForIpc(rec) });
      } catch {
        sendResponse({ ok: false, record: null });
      }
    })();
    return true;
  }

  if (message.type === 'CLIP_STORAGE_SAVE') {
    const payload = message.payload as
      | { record?: any; maxClips?: number; rejectWhenFull?: boolean }
      | undefined;
    if (!payload?.record) {
      sendResponse({ ok: false, error: 'Missing clip record' });
      return false;
    }
    (async () => {
      try {
        const rec = deserializeClipRecordFromIpc(payload.record);
        await saveClipRecord(rec, payload.maxClips, {
          rejectWhenFull: payload.rejectWhenFull,
        });
        sendResponse({ ok: true });
      } catch (err) {
        if (err instanceof LibraryLimitError) {
          sendResponse({ ok: false, limitError: true, maxClips: err.maxClips });
          return;
        }
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to save clip',
        });
      }
    })();
    return true;
  }

  if (message.type === 'CLIP_STORAGE_DELETE') {
    const id = (message.payload as { id?: string } | undefined)?.id;
    if (!id) {
      sendResponse({ ok: false });
      return false;
    }
    deleteSavedClipRecord(id)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'CLIP_STORAGE_IMPORT_BATCH') {
    const records = (message.payload as { records?: any[] } | undefined)?.records;
    if (!Array.isArray(records) || records.length === 0) {
      sendResponse({ ok: true, imported: 0 });
      return false;
    }
    (async () => {
      let imported = 0;
      for (const rawRec of records) {
        try {
          if (!rawRec?.id) continue;
          const existing = await getSavedClipById(rawRec.id);
          if (existing) continue;
          const rec = deserializeClipRecordFromIpc(rawRec);
          await saveClipRecord(rec, 100, { rejectWhenFull: false });
          imported++;
        } catch {}
      }
      sendResponse({ ok: true, imported });
    })();
    return true;
  }

  return false;
});

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  if (!isAllowedBridgeOrigin(sender.origin)) {
    sendResponse({ ok: false, error: 'Unauthorized website origin.' });
    return false;
  }

  if (!message || typeof message.type !== 'string') {
    return false;
  }

  if (message.type === 'CLIPKI_BRIDGE_PING') {
    sendResponse({
      ok: true,
      app: 'clipki',
      version: chrome.runtime.getManifest().version,
    });
    return false;
  }

  if (message.type === 'CLIPKI_BRIDGE_STATUS') {
    verifyAndGetAuthState(false)
      .then((state) => {
        sendResponse({
          ok: true,
          app: 'clipki',
          connected: state.status === 'connected',
          email: state.email,
          plan: state.plan,
        });
      })
      .catch(() => {
        sendResponse({ ok: true, app: 'clipki', connected: false, email: null, plan: 'free' });
      });
    return true;
  }

  if (message.type === 'CLIPKI_BRIDGE_CONNECT') {
    const code = typeof message.code === 'string' ? message.code : '';
    const apiBaseUrl = typeof message.apiBaseUrl === 'string' ? message.apiBaseUrl : undefined;
    if (!code.trim()) {
      sendResponse({ ok: false, error: 'Connection code is missing.' });
      return false;
    }
    void writeTrustedApiBaseUrl(apiBaseUrl);
    exchangeCodeForSession(code, apiBaseUrl)
      .then((state) => {
        if (state.status === 'connected') {
          sendResponse({ ok: true, email: state.email });
        } else {
          sendResponse({ ok: false, error: state.errorMessage || 'Connection failed.' });
        }
      })
      .catch(() => {
        sendResponse({ ok: false, error: 'Could not reach Clipki backend to complete connection.' });
      });
    return true;
  }

  if (message.type === 'CLIPKI_BRIDGE_DISCONNECT') {
    clearStoredAuthSession()
      .then(() => {
        broadcastAuthState({ ...DISCONNECTED_AUTH_STATE });
        sendResponse({ ok: true });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});

const UNINSTALL_FEEDBACK_URL = 'https://clipki.sahiluxd.com/contact?source=extension-uninstall';

function configureUninstallUrl(): void {
  try {
    chrome.runtime.setUninstallURL(UNINSTALL_FEEDBACK_URL, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Ignore if runtime API is unavailable
  }
}

configureUninstallUrl();

chrome.runtime.onStartup.addListener(() => {
  configureUninstallUrl();
  verifyAndGetAuthState(true).catch(() => {});
});

// Close offscreen document when target tabs close to prevent leaks
chrome.tabs.onRemoved.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: SUPPORTED_TAB_URL_PATTERNS });
  if (tabs.length === 0) {
    await closeOffscreenDocument();
  }
});

chrome.runtime.onInstalled.addListener((details) => {
  configureUninstallUrl();
  getOrCreateDeviceId().catch(() => {});
  if (details.reason === 'install') {
    const welcomeUrl = `${DEFAULT_WEBSITE_BASE_URL}/welcome`;
    chrome.tabs.query({ url: `${DEFAULT_WEBSITE_BASE_URL}/welcome*` }, (existingTabs) => {
      if (chrome.runtime.lastError || !existingTabs || existingTabs.length === 0) {
        chrome.tabs.create({ url: welcomeUrl }).catch(() => {});
      } else if (existingTabs[0]?.id) {
        chrome.tabs.update(existingTabs[0].id, { active: true }).catch(() => {});
      }
    });
  }
});

export {};
