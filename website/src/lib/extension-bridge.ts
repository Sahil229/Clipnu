/**
 * Safe website-to-extension bridge helper.
 * Always verifies the target extension responds to CLIPKI_BRIDGE_PING
 * with { ok: true, app: "clipki" } before sending auth or disconnect payloads.
 */

const CHROME_EXTENSION_ID_REGEX = /^[a-p]{32}$/;

const CONFIGURED_EXTENSION_ID = (
  process.env.NEXT_PUBLIC_EXTENSION_ID || "affpapeicncdlkdefgfpkhleibepnkje"
).trim();

export function getTargetExtensionId(): string | null {
  return CHROME_EXTENSION_ID_REGEX.test(CONFIGURED_EXTENSION_ID)
    ? CONFIGURED_EXTENSION_ID
    : null;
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
  message: unknown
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
    }, 1500);

    try {
      runtime.sendMessage(extensionId, message, (response) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (runtime.lastError || !response || typeof response !== "object") {
          resolve(null);
          return;
        }
        resolve(response);
      });
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

export async function pingClipkiExtension(): Promise<{
  installed: boolean;
  version?: string;
}> {
  const extensionId = getTargetExtensionId();
  if (!extensionId) return { installed: false };

  const res = await sendRawMessage(extensionId, {
    type: "CLIPKI_BRIDGE_PING",
  });
  if (res?.ok === true && res?.app === "clipki") {
    return {
      installed: true,
      version: typeof res.version === "string" ? res.version : undefined,
    };
  }
  return { installed: false };
}

export async function connectClipkiExtension(
  code: string,
  apiBaseUrl: string
): Promise<{ delivered: boolean; ok?: boolean; error?: string }> {
  const extensionId = getTargetExtensionId();
  if (!extensionId) {
    return { delivered: false };
  }

  const ping = await pingClipkiExtension();
  if (!ping.installed) {
    return { delivered: false };
  }

  const res = await sendRawMessage(extensionId, {
    type: "CLIPKI_BRIDGE_CONNECT",
    code,
    apiBaseUrl,
  });
  if (!res) {
    return { delivered: false };
  }
  return {
    delivered: true,
    ok: res.ok === true,
    error: typeof res.error === "string" ? res.error : undefined,
  };
}

export async function disconnectClipkiExtension(): Promise<boolean> {
  const extensionId = getTargetExtensionId();
  if (!extensionId) return false;

  const ping = await pingClipkiExtension();
  if (!ping.installed) return false;

  const res = await sendRawMessage(extensionId, {
    type: "CLIPKI_BRIDGE_DISCONNECT",
  });
  return res?.ok === true;
}
