/**
 * Safe website-to-extension bridge helper.
 * Always verifies the target extension responds to CLIPKI_BRIDGE_PING
 * with { ok: true, app: "clipki" } before sending auth or disconnect payloads.
 */

const CHROME_EXTENSION_ID_REGEX = /^[a-p]{32}$/;

const PUBLISHED_EXTENSION_ID = "affpapeicncdlkdefgfpkhleibepnkje";
const DEFAULT_FALLBACK_EXTENSION_IDS = [
  PUBLISHED_EXTENSION_ID,
  "ceeelocgdamdocokghebdlmldehjblcg",
];

function parseExtensionIdList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter((id) => CHROME_EXTENSION_ID_REGEX.test(id));
}

const CANDIDATE_EXTENSION_IDS: string[] = Array.from(
  new Set([
    ...parseExtensionIdList(process.env.NEXT_PUBLIC_EXTENSION_ID),
    ...parseExtensionIdList(process.env.NEXT_PUBLIC_EXTENSION_IDS),
    ...(process.env.NEXT_PUBLIC_EXTENSION_ID || process.env.NEXT_PUBLIC_EXTENSION_IDS
      ? []
      : DEFAULT_FALLBACK_EXTENSION_IDS),
  ])
);

let cachedActiveExtensionId: string | null = null;

export function getCandidateExtensionIds(): string[] {
  return [...CANDIDATE_EXTENSION_IDS];
}

export function getTargetExtensionId(): string | null {
  return cachedActiveExtensionId ?? CANDIDATE_EXTENSION_IDS[0] ?? null;
}

function logBridgeDebug(message: string, detail?: string): void {
  if (typeof console === "undefined" || typeof console.debug !== "function") return;
  if (detail) {
    console.debug(`[clipki-bridge] ${message}`, detail);
  } else {
    console.debug(`[clipki-bridge] ${message}`);
  }
}

interface ChromeRuntimeLike {
  sendMessage?: (
    extensionId: string,
    message: unknown,
    callback?: (response?: Record<string, unknown>) => void
  ) => void;
  lastError?: { message?: string };
}

function getChromeRuntime(): ChromeRuntimeLike | null {
  if (typeof window === "undefined") return null;
  const runtime = (
    window as unknown as { chrome?: { runtime?: ChromeRuntimeLike } }
  ).chrome?.runtime;
  return runtime?.sendMessage ? runtime : null;
}

function sendRawMessage(
  extensionId: string,
  message: unknown,
  timeoutMs = 1500
): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const runtime = getChromeRuntime();
    if (!runtime?.sendMessage) {
      resolve(null);
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      runtime.sendMessage(extensionId, message, (response) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (runtime.lastError || !response || typeof response !== "object") {
          logBridgeDebug(
            `No response from extension ${extensionId}`,
            runtime.lastError?.message || "empty response"
          );
          resolve(null);
          return;
        }
        resolve(response);
      });
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        logBridgeDebug(`Bridge sendMessage threw for extension ${extensionId}`);
        resolve(null);
      }
    }
  });
}

async function resolveInstalledExtensionId(): Promise<{
  extensionId: string | null;
  version?: string;
}> {
  if (CANDIDATE_EXTENSION_IDS.length === 0) {
    logBridgeDebug("No valid extension IDs configured");
    return { extensionId: null };
  }

  const ordered = cachedActiveExtensionId
    ? [
        cachedActiveExtensionId,
        ...CANDIDATE_EXTENSION_IDS.filter((id) => id !== cachedActiveExtensionId),
      ]
    : CANDIDATE_EXTENSION_IDS;

  for (const extensionId of ordered) {
    const res = await sendRawMessage(extensionId, {
      type: "CLIPKI_BRIDGE_PING",
    });
    if (res?.ok === true && res?.app === "clipki") {
      cachedActiveExtensionId = extensionId;
      logBridgeDebug(`Detected Clipki extension ${extensionId}`);
      return {
        extensionId,
        version: typeof res.version === "string" ? res.version : undefined,
      };
    }
  }

  cachedActiveExtensionId = null;
  logBridgeDebug("Clipki extension not detected on any configured ID");
  return { extensionId: null };
}

export async function pingClipkiExtension(): Promise<{
  installed: boolean;
  version?: string;
}> {
  const { extensionId, version } = await resolveInstalledExtensionId();
  if (!extensionId) return { installed: false };
  return { installed: true, version };
}

export async function getClipkiExtensionStatus(): Promise<{
  installed: boolean;
  connected: boolean;
  email: string | null;
  plan: "free" | "pro";
}> {
  const ordered = cachedActiveExtensionId
    ? [
        cachedActiveExtensionId,
        ...CANDIDATE_EXTENSION_IDS.filter((id) => id !== cachedActiveExtensionId),
      ]
    : CANDIDATE_EXTENSION_IDS;

  for (const extensionId of ordered) {
    const res = await sendRawMessage(
      extensionId,
      { type: "CLIPKI_BRIDGE_STATUS" },
      3000
    );
    if (res?.ok === true && res?.app === "clipki") {
      cachedActiveExtensionId = extensionId;
      return {
        installed: true,
        connected: res.connected === true,
        email: typeof res.email === "string" ? res.email : null,
        plan: res.plan === "pro" ? "pro" : "free",
      };
    }
  }

  cachedActiveExtensionId = null;
  return { installed: false, connected: false, email: null, plan: "free" };
}

export async function connectClipkiExtension(
  code: string,
  apiBaseUrl: string
): Promise<{ delivered: boolean; ok?: boolean; error?: string }> {
  const { extensionId } = await resolveInstalledExtensionId();
  if (!extensionId) {
    return { delivered: false };
  }

  const res = await sendRawMessage(
    extensionId,
    {
      type: "CLIPKI_BRIDGE_CONNECT",
      code,
      apiBaseUrl,
    },
    10000
  );
  if (!res) {
    cachedActiveExtensionId = null;
    return { delivered: false };
  }
  return {
    delivered: true,
    ok: res.ok === true,
    error: typeof res.error === "string" ? res.error : undefined,
  };
}

export async function disconnectClipkiExtension(): Promise<boolean> {
  const { extensionId } = await resolveInstalledExtensionId();
  if (!extensionId) return false;

  const res = await sendRawMessage(
    extensionId,
    {
      type: "CLIPKI_BRIDGE_DISCONNECT",
    },
    5000
  );
  if (!res) {
    cachedActiveExtensionId = null;
    return false;
  }
  return res.ok === true;
}
