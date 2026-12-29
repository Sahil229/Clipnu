import { VerifiedFirebaseUser } from './types.js';

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SECONDS = 60;

interface JwkEntry extends JsonWebKey {
  kid: string;
  alg?: string;
  use?: string;
}

interface JwksCache {
  keys: Map<string, CryptoKey>;
  expiresAtMs: number;
}

let jwksCache: JwksCache | null = null;

export class AuthError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 401, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJsonSegment<T>(segment: string): T {
  const bytes = base64UrlToUint8Array(segment);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as T;
}

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return 3600_000;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 3600_000;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 3600_000;
}

async function importJwksMap(jwks: { keys: JwkEntry[] }): Promise<Map<string, CryptoKey>> {
  const map = new Map<string, CryptoKey>();
  for (const jwk of jwks.keys || []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    map.set(jwk.kid, cryptoKey);
  }
  return map;
}

async function getVerificationKey(
  kid: string,
  jwksOverride?: { keys: JwkEntry[] }
): Promise<CryptoKey | null> {
  if (jwksOverride) {
    const map = await importJwksMap(jwksOverride);
    return map.get(kid) ?? null;
  }

  const now = Date.now();
  if (jwksCache && now < jwksCache.expiresAtMs && jwksCache.keys.has(kid)) {
    return jwksCache.keys.get(kid) ?? null;
  }

  const response = await fetch(GOOGLE_JWKS_URL);
  if (!response.ok) {
    throw new AuthError('JWKS_FETCH_FAILED', 'Unable to fetch Firebase public keys', 503);
  }

  const body = (await response.json()) as { keys: JwkEntry[] };
  const keys = await importJwksMap(body);
  const ttlMs = parseMaxAgeMs(response.headers.get('cache-control'));
  jwksCache = { keys, expiresAtMs: now + ttlMs };
  return keys.get(kid) ?? null;
}

export function extractBearerToken(authHeader: string | null): string {
  if (!authHeader) {
    throw new AuthError('MISSING_TOKEN', 'Authorization header is required');
  }
  const match = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    throw new AuthError('INVALID_AUTH_HEADER', 'Authorization header must use Bearer scheme');
  }
  return match[1];
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
  options?: { nowSeconds?: number; jwksOverride?: { keys: JwkEntry[] } }
): Promise<VerifiedFirebaseUser> {
  if (!projectId) {
    throw new AuthError('AUTH_NOT_CONFIGURED', 'Firebase project ID is not configured', 500);
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AuthError('MALFORMED_TOKEN', 'Token must have 3 JWT segments');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeJsonSegment<{ alg?: string; kid?: string }>(headerSeg);
    payload = decodeJsonSegment<Record<string, unknown>>(payloadSeg);
  } catch {
    throw new AuthError('MALFORMED_TOKEN', 'Token segments are not valid JSON');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new AuthError('INVALID_TOKEN_HEADER', 'Unsupported token algorithm or missing key ID');
  }

  const key = await getVerificationKey(header.kid, options?.jwksOverride);
  if (!key) {
    throw new AuthError('UNKNOWN_KEY_ID', 'Token signing key was not found');
  }

  const signingInput = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const signature = base64UrlToUint8Array(sigSeg);
  const validSignature = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    signature,
    signingInput
  );

  if (!validSignature) {
    throw new AuthError('INVALID_SIGNATURE', 'Token signature verification failed');
  }

  const now = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.iss !== expectedIssuer) {
    throw new AuthError('INVALID_ISSUER', 'Token issuer does not match Firebase project');
  }
  if (payload.aud !== projectId) {
    throw new AuthError('INVALID_AUDIENCE', 'Token audience does not match Firebase project');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= now) {
    throw new AuthError('TOKEN_EXPIRED', 'Firebase ID token has expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > now + CLOCK_SKEW_SECONDS) {
    throw new AuthError('INVALID_IAT', 'Token issued-at claim is in the future');
  }
  if (
    typeof payload.auth_time !== 'number' ||
    payload.auth_time > now + CLOCK_SKEW_SECONDS
  ) {
    throw new AuthError('INVALID_AUTH_TIME', 'Token auth_time claim is invalid');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new AuthError('INVALID_SUBJECT', 'Token subject claim is missing or invalid');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true,
    authTime: payload.auth_time,
  };
}
