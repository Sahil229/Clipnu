import { AuthError, extractBearerToken, verifyFirebaseIdToken } from './auth.js';
import { findOrCreateUser, resolveUserEntitlement } from './entitlements.js';
import {
  ANONYMOUS_TOKEN_PREFIX,
  buildAnonymousEntitlement,
  commitExportQuota,
  getAnonymousUsageSummary,
  QuotaError,
  registerAnonymousInstallation,
  releaseExportQuota,
  reserveExportQuota,
  verifyAnonymousToken,
} from './quotas.js';
import {
  createExtensionAuthCode,
  exchangeExtensionAuthCode,
  EXTENSION_TOKEN_PREFIX,
  getProDeviceStatus,
  releaseProDeviceBinding,
  revokeAllUserExtensionSessions,
  revokeExtensionSession,
  verifyExtensionSessionToken,
} from './extensionAuth.js';
import {
  cancelUserSubscription,
  createLifetimeOrderCheckout,
  createSubscriptionCheckout,
  FetchLike,
  getPublicPricing,
  PaymentError,
  processRazorpayWebhook,
  verifyCheckoutPayment,
} from './razorpay.js';
import { extractCloudflareIpCountry } from './billing/market.js';
import {
  BillingFoundationError,
  createFoundationCheckoutSession,
  getBillingCustomer,
  getPublicRegionalPricingV2,
  getSubscriptionStatusV2,
  requestProviderNeutralCancellation,
} from './billing/service.js';
import { verifyRazorpayInrCheckoutPayment } from './billing/providers/razorpayInr.js';
import { processDodoWebhook } from './billing/providers/dodo.js';
import { CheckoutPlanType, Env, SubscriptionPlanType } from './types.js';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 60;
const ipRateBuckets = new Map<string, { count: number; resetAtMs: number }>();

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function isOriginAllowed(
  origin: string | null,
  allowedOrigins: Set<string>,
  allowedExtensionIds: Set<string>
): boolean {
  if (!origin) return true;
  if (allowedOrigins.has(origin)) return true;
  if (origin.startsWith('chrome-extension://')) {
    const extId = origin.slice('chrome-extension://'.length);
    return Boolean(extId && allowedExtensionIds.has(extId));
  }
  return false;
}

function extractExtensionIdFromOrigin(origin: string | null): string | null {
  if (!origin || !origin.startsWith('chrome-extension://')) {
    return null;
  }
  const extId = origin.slice('chrome-extension://'.length).trim();
  return extId || null;
}

function buildCorsHeaders(
  origin: string | null,
  allowedOrigins: Set<string>,
  allowedExtensionIds: Set<string>
): Headers {
  const headers = new Headers();
  if (origin && isOriginAllowed(origin, allowedOrigins, allowedExtensionIds)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  headers.set('Access-Control-Max-Age', '86400');
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Headers,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers(corsHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function checkRateLimit(clientIp: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
  const existing = ipRateBuckets.get(clientIp);
  if (!existing || nowMs >= existing.resetAtMs) {
    ipRateBuckets.set(clientIp, { count: 1, resetAtMs: nowMs + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimitForTests(): void {
  ipRateBuckets.clear();
}

export async function handleRequest(
  request: Request,
  env: Env,
  options?: {
    jwksOverride?: { keys: Array<JsonWebKey & { kid: string }> };
    nowSeconds?: number;
    fetchFn?: FetchLike;
  }
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
  const allowedExtensionIds = parseAllowedOrigins(env.ALLOWED_EXTENSION_IDS);
  const corsHeaders = buildCorsHeaders(origin, allowedOrigins, allowedExtensionIds);

  if (origin && !isOriginAllowed(origin, allowedOrigins, allowedExtensionIds)) {
    return jsonResponse(
      { ok: false, error: { code: 'CORS_FORBIDDEN', message: 'Origin is not allowed' } },
      403,
      corsHeaders
    );
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const isWebhookRoute =
    request.method === 'POST' &&
    (url.pathname === '/api/webhooks/razorpay' || url.pathname === '/api/webhooks/dodo');
  if (!isWebhookRoute) {
    const clientIp = request.headers.get('CF-Connecting-IP') || 'local';
    const rate = checkRateLimit(clientIp);
    if (!rate.allowed) {
      return jsonResponse(
        { ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
        429,
        corsHeaders,
        { 'Retry-After': String(rate.retryAfterSec) }
      );
    }
  }

  if (request.method === 'GET' && url.pathname === '/api/pricing') {
    try {
      const pricing = await getPublicPricing(env.DB, env);
      return jsonResponse({ ok: true, data: pricing }, 200, corsHeaders);
    } catch (err) {
      console.error('Pricing lookup error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to load pricing' } },
        500,
        corsHeaders
      );
    }
  }

  // Phase 2: Provider-Neutral Regional Pricing V2 endpoint (shared by website & extension)
  if (request.method === 'GET' && url.pathname === '/api/v2/pricing') {
    try {
      const ipCountry = extractCloudflareIpCountry(request);
      const declaredCountry = url.searchParams.get('country');
      const requestedCurrency = url.searchParams.get('currency');
      let verifiedCountry: string | null = null;

      // Optional bearer token lets returning users reflect their stored verified country.
      const authHeader = request.headers.get('Authorization');
      if (authHeader) {
        try {
          const token = extractBearerToken(authHeader);
          const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
          if (!token.startsWith(ANONYMOUS_TOKEN_PREFIX)) {
            const verifiedUser = token.startsWith(EXTENSION_TOKEN_PREFIX)
              ? await verifyExtensionSessionToken(env.DB, token, nowMs)
              : await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
            const user = await findOrCreateUser(env.DB, verifiedUser);
            const bc = await getBillingCustomer(env.DB, user.id);
            verifiedCountry = bc?.verified_country ?? null;
          }
        } catch {
          // Ignore invalid optional auth on public pricing endpoint
        }
      }

      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const pricingV2 = getPublicRegionalPricingV2(env, {
        ipCountry,
        declaredCountry,
        requestedCurrency,
        verifiedCountry,
        nowMs,
      });
      return jsonResponse({ ok: true, data: pricingV2 }, 200, corsHeaders);
    } catch (err) {
      console.error('Regional V2 pricing lookup error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to load regional pricing' } },
        500,
        corsHeaders
      );
    }
  }

  // Phase 2: Authenticated provider-neutral checkout session foundation
  if (request.method === 'POST' && url.pathname === '/api/v2/checkout/session') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const rawBody = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
        return jsonResponse(
          { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Request body must be a JSON object' } },
          400,
          corsHeaders
        );
      }
      const ipCountry = extractCloudflareIpCountry(request);
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const session = await createFoundationCheckoutSession(env.DB, verifiedUser, {
        rawBody,
        ipCountry,
        requestOrigin: origin,
        env,
        fetchFn: options?.fetchFn,
        nowMs,
      });
      return jsonResponse({ ok: true, data: session }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError || err instanceof BillingFoundationError || err instanceof PaymentError) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: err.code,
              message: err.message,
              ...(err instanceof BillingFoundationError && err.details ? { details: err.details } : {}),
            },
          },
          err.status,
          corsHeaders
        );
      }
      console.error('V2 checkout session foundation error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to create checkout session foundation' } },
        500,
        corsHeaders
      );
    }
  }

  // Phase 3: Authenticated Razorpay INR test-mode payment verification
  if (request.method === 'POST' && url.pathname === '/api/v2/checkout/verify') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const body = (await request.json().catch(() => null)) as {
        planType?: CheckoutPlanType;
        paymentId?: string;
        orderId?: string;
        subscriptionId?: string;
        signature?: string;
      } | null;

      if (
        !body ||
        (body.planType !== 'lifetime' && body.planType !== 'monthly' && body.planType !== 'yearly')
      ) {
        return jsonResponse(
          { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Invalid verification payload' } },
          400,
          corsHeaders
        );
      }

      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const entitlement = await verifyRazorpayInrCheckoutPayment(env.DB, env, verifiedUser, {
        planType: body.planType,
        paymentId: body.paymentId || '',
        orderId: body.orderId,
        subscriptionId: body.subscriptionId,
        signature: body.signature || '',
        fetchFn: options?.fetchFn,
        nowMs,
      });
      return jsonResponse({ ok: true, data: entitlement }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError || err instanceof PaymentError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('V2 checkout verify error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to verify payment' } },
        500,
        corsHeaders
      );
    }
  }

  // Phase 2: Authenticated provider-neutral subscription status retrieval
  if (request.method === 'GET' && url.pathname === '/api/v2/subscription') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const verifiedUser = token.startsWith(EXTENSION_TOKEN_PREFIX)
        ? await verifyExtensionSessionToken(env.DB, token, nowMs)
        : await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const status = await getSubscriptionStatusV2(env.DB, verifiedUser, nowMs);
      return jsonResponse({ ok: true, data: status }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError || err instanceof BillingFoundationError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('V2 subscription status error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to load subscription status' } },
        500,
        corsHeaders
      );
    }
  }

  // Phase 2/3: Authenticated provider-neutral subscription cancellation interface
  if (request.method === 'POST' && url.pathname === '/api/v2/subscription/cancel') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const result = await requestProviderNeutralCancellation(env.DB, verifiedUser, nowMs, {
        env,
        fetchFn: options?.fetchFn,
      });
      return jsonResponse({ ok: true, data: result }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError || err instanceof BillingFoundationError || err instanceof PaymentError) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: err.code,
              message: err.message,
              ...(err instanceof BillingFoundationError && err.details ? { details: err.details } : {}),
            },
          },
          err.status,
          corsHeaders
        );
      }
      console.error('V2 subscription cancel error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to process cancellation request' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'GET' && url.pathname === '/api/health') {
    let dbStatus = 'ok';
    try {
      await env.DB.prepare('SELECT 1 AS ok').first();
    } catch {
      dbStatus = 'error';
    }
    return jsonResponse(
      {
        ok: dbStatus === 'ok',
        data: {
          service: 'clipki-api',
          environment: env.ENVIRONMENT || 'staging',
          db: dbStatus,
          timestamp: new Date().toISOString(),
        },
      },
      dbStatus === 'ok' ? 200 : 503,
      corsHeaders
    );
  }

  if (request.method === 'GET' && url.pathname === '/api/entitlement') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      if (token.startsWith(ANONYMOUS_TOKEN_PREFIX)) {
        const anon = await verifyAnonymousToken(env.DB, token, nowMs);
        const usage = await getAnonymousUsageSummary(env.DB, anon.id, nowMs);
        return jsonResponse(
          { ok: true, data: buildAnonymousEntitlement(anon.id, usage, anon.last_seen_at) },
          200,
          corsHeaders
        );
      }
      const verifiedUser = token.startsWith(EXTENSION_TOKEN_PREFIX)
        ? await verifyExtensionSessionToken(env.DB, token, nowMs)
        : await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const entitlement = await resolveUserEntitlement(env.DB, verifiedUser, nowMs);

      return jsonResponse({ ok: true, data: entitlement }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Entitlement lookup error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to resolve entitlement' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/anonymous/register') {
    try {
      const extensionId = extractExtensionIdFromOrigin(origin);
      if (origin && !extensionId) {
        return jsonResponse(
          { ok: false, error: { code: 'CORS_FORBIDDEN', message: 'Only authorized Clipki extensions may register anonymous installations' } },
          403,
          corsHeaders
        );
      }
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const created = await registerAnonymousInstallation(env.DB, extensionId, nowMs);
      return jsonResponse({ ok: true, data: created }, 200, corsHeaders);
    } catch (err) {
      console.error('Anonymous registration error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to register installation' } },
        500,
        corsHeaders
      );
    }
  }

  if (
    request.method === 'POST' &&
    (url.pathname === '/api/exports/reserve' ||
      url.pathname === '/api/exports/commit' ||
      url.pathname === '/api/exports/release')
  ) {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      let subject:
        | { kind: 'user'; userId: string; isPro: boolean }
        | { kind: 'anon'; installId: string };

      if (token.startsWith(ANONYMOUS_TOKEN_PREFIX)) {
        const anon = await verifyAnonymousToken(env.DB, token, nowMs);
        subject = { kind: 'anon', installId: anon.id };
      } else {
        const verifiedUser = token.startsWith(EXTENSION_TOKEN_PREFIX)
          ? await verifyExtensionSessionToken(env.DB, token, nowMs)
          : await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
        const entitlement = await resolveUserEntitlement(env.DB, verifiedUser, nowMs);
        subject = {
          kind: 'user',
          userId: entitlement.userId,
          isPro: entitlement.plan === 'pro',
        };
      }

      if (url.pathname === '/api/exports/reserve') {
        const reserved = await reserveExportQuota(env.DB, subject, nowMs);
        return jsonResponse({ ok: true, data: reserved }, 200, corsHeaders);
      }

      const body = (await request.json().catch(() => null)) as { reservationId?: string } | null;
      const reservationId = body?.reservationId?.trim();
      if (!reservationId) {
        return jsonResponse(
          { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'reservationId is required' } },
          400,
          corsHeaders
        );
      }

      if (url.pathname === '/api/exports/commit') {
        const usage = await commitExportQuota(env.DB, subject, reservationId, nowMs);
        return jsonResponse({ ok: true, data: { usage } }, 200, corsHeaders);
      }

      const usage = await releaseExportQuota(env.DB, subject, reservationId, nowMs);
      return jsonResponse({ ok: true, data: { usage } }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError || err instanceof QuotaError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Export quota route error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to process export quota' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/extension/code') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const user = await findOrCreateUser(env.DB, verifiedUser);
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const codeData = await createExtensionAuthCode(env.DB, user.id, nowMs);
      return jsonResponse({ ok: true, data: codeData }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Extension auth code error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to create extension connection code' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/extension/exchange') {
    try {
      const body = (await request.json().catch(() => null)) as {
        code?: string;
        deviceId?: string;
        deviceLabel?: string;
      } | null;
      if (!body || typeof body.code !== 'string' || !body.code.trim()) {
        return jsonResponse(
          { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Connection code is required' } },
          400,
          corsHeaders
        );
      }
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const extensionId = extractExtensionIdFromOrigin(origin);
      const exchanged = await exchangeExtensionAuthCode(env.DB, body.code, extensionId, nowMs, {
        deviceId: body.deviceId,
        deviceLabel: body.deviceLabel,
      });
      const entitlement = await resolveUserEntitlement(env.DB, exchanged.verifiedUser, nowMs);
      return jsonResponse(
        {
          ok: true,
          data: {
            sessionToken: exchanged.sessionToken,
            expiresAt: exchanged.expiresAt,
            entitlement,
          },
        },
        200,
        corsHeaders
      );
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: err.code,
              message: err.message,
              ...(err.details ? { details: err.details } : {}),
            },
          },
          err.status,
          corsHeaders
        );
      }
      console.error('Extension code exchange error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to exchange extension connection code' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/extension/session') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const verifiedUser = await verifyExtensionSessionToken(env.DB, token, nowMs);
      const entitlement = await resolveUserEntitlement(env.DB, verifiedUser);
      return jsonResponse({ ok: true, data: { entitlement } }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Extension session verification error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to verify extension session' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/extension/revoke') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      await revokeExtensionSession(env.DB, token, nowMs);
      return jsonResponse({ ok: true, data: { revoked: true } }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Extension session revoke error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to revoke extension session' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/extension/revoke-all') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const user = await findOrCreateUser(env.DB, verifiedUser);
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      await revokeAllUserExtensionSessions(env.DB, user.id, nowMs);
      return jsonResponse({ ok: true, data: { revoked: true } }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Extension revoke-all error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to disconnect extension sessions' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/device') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const user = await findOrCreateUser(env.DB, verifiedUser);
      const status = await getProDeviceStatus(env.DB, user.id);
      return jsonResponse({ ok: true, data: status }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Device status error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to load device status' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/device/release') {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);
      const nowSec = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
      if (typeof verifiedUser.authTime === 'number' && nowSec - verifiedUser.authTime > 24 * 3600) {
        return jsonResponse(
          {
            ok: false,
            error: {
              code: 'REAUTH_REQUIRED',
              message: 'Please sign in again before releasing your registered Pro device.',
            },
          },
          401,
          corsHeaders
        );
      }
      const user = await findOrCreateUser(env.DB, verifiedUser);
      const result = await releaseProDeviceBinding(env.DB, user.id, nowSec * 1000);
      return jsonResponse({ ok: true, data: result }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Device release error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to release Pro device' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/webhooks/dodo') {
    try {
      const rawBody = await request.text();
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const result = await processDodoWebhook(
        env.DB,
        env,
        rawBody,
        {
          webhookId: request.headers.get('webhook-id'),
          webhookTimestamp: request.headers.get('webhook-timestamp'),
          webhookSignature: request.headers.get('webhook-signature'),
        },
        nowMs
      );
      return jsonResponse({ ok: true, data: result }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof PaymentError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Dodo webhook processing error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to process Dodo webhook' } },
        500,
        corsHeaders
      );
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/webhooks/razorpay') {
    try {
      const rawBody = await request.text();
      const signature = request.headers.get('X-Razorpay-Signature');
      const eventId = request.headers.get('x-razorpay-event-id');
      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();
      const result = await processRazorpayWebhook(
        env.DB,
        env,
        rawBody,
        signature,
        eventId,
        options?.fetchFn,
        nowMs
      );
      return jsonResponse({ ok: true, data: result }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof PaymentError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Webhook processing error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to process webhook' } },
        500,
        corsHeaders
      );
    }
  }

  if (
    request.method === 'POST' &&
    (url.pathname === '/api/checkout/order' ||
      url.pathname === '/api/checkout/subscription' ||
      url.pathname === '/api/checkout/verify' ||
      url.pathname === '/api/subscription/cancel')
  ) {
    try {
      const token = extractBearerToken(request.headers.get('Authorization'));
      const verifiedUser = await verifyFirebaseIdToken(token, env.FIREBASE_PROJECT_ID, options);

      const nowMs = options?.nowSeconds ? options.nowSeconds * 1000 : Date.now();

      if (url.pathname === '/api/checkout/order') {
        const order = await createLifetimeOrderCheckout(
          env.DB,
          env,
          verifiedUser,
          options?.fetchFn,
          nowMs
        );
        return jsonResponse({ ok: true, data: order }, 200, corsHeaders);
      }

      if (url.pathname === '/api/checkout/subscription') {
        const body = (await request.json().catch(() => null)) as {
          planType?: string;
        } | null;
        let subPlanType: SubscriptionPlanType = 'monthly';
        if (body && body.planType !== undefined) {
          if (body.planType !== 'monthly' && body.planType !== 'yearly') {
            return jsonResponse(
              { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Invalid subscription planType' } },
              400,
              corsHeaders
            );
          }
          subPlanType = body.planType;
        }
        const sub = await createSubscriptionCheckout(
          env.DB,
          env,
          verifiedUser,
          subPlanType,
          options?.fetchFn,
          nowMs
        );
        return jsonResponse({ ok: true, data: sub }, 200, corsHeaders);
      }

      if (url.pathname === '/api/checkout/verify') {
        const body = (await request.json().catch(() => null)) as {
          planType?: CheckoutPlanType;
          paymentId?: string;
          orderId?: string;
          subscriptionId?: string;
          signature?: string;
        } | null;
        if (
          !body ||
          (body.planType !== 'lifetime' && body.planType !== 'monthly' && body.planType !== 'yearly')
        ) {
          return jsonResponse(
            { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'Invalid verification payload' } },
            400,
            corsHeaders
          );
        }
        const entitlement = await verifyCheckoutPayment(
          env.DB,
          env,
          verifiedUser,
          {
            planType: body.planType,
            paymentId: body.paymentId || '',
            orderId: body.orderId,
            subscriptionId: body.subscriptionId,
            signature: body.signature || '',
          },
          options?.fetchFn,
          nowMs
        );
        return jsonResponse({ ok: true, data: entitlement }, 200, corsHeaders);
      }

      const cancelled = await cancelUserSubscription(
        env.DB,
        env,
        verifiedUser,
        options?.fetchFn,
        nowMs
      );
      return jsonResponse({ ok: true, data: cancelled }, 200, corsHeaders);
    } catch (err) {
      if (err instanceof AuthError || err instanceof PaymentError) {
        return jsonResponse(
          { ok: false, error: { code: err.code, message: err.message } },
          err.status,
          corsHeaders
        );
      }
      console.error('Checkout/subscription route error:', err);
      return jsonResponse(
        { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Payment request failed' } },
        500,
        corsHeaders
      );
    }
  }

  return jsonResponse(
    { ok: false, error: { code: 'NOT_FOUND', message: 'Endpoint not found' } },
    404,
    corsHeaders
  );
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
