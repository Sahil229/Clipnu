# Clipki Backend API (`backend/`)

Cloudflare Worker API and D1 SQLite database powering account authentication, export quotas, entitlements, Pro device binding, and Razorpay billing for **Clipki** (formerly **Clipnu**).

> **Privacy boundary:** This backend never receives, stores, or processes captured video or audio files. All media processing occurs locally in the Chrome extension.

---

## Stack

- **Runtime:** Cloudflare Workers (TypeScript, ES Modules)
- **Database:** Cloudflare D1 (SQLite)
- **CLI / Tooling:** Wrangler 3 (`backend/package.json`)
- **Auth Verification:** Firebase ID Tokens (Google JWKS) + opaque anonymous (`ckanon_`) and extension session tokens
- **Billing:** Razorpay orders, subscriptions, verification, and signed webhooks

---

## Source Layout

| File | Responsibility |
|---|---|
| `src/index.ts` | Request router, CORS allowlist, per-IP rate limiting (60 req/min), JSON response helpers |
| `src/auth.ts` | Bearer token extraction and Firebase ID token verification |
| `src/extensionAuth.ts` | One-time extension connection codes, session token lifecycle, revocation, Pro device binding |
| `src/entitlements.ts` | User upsert, default Free entitlement creation, authoritative Pro/Free resolution |
| `src/quotas.ts` | Anonymous installation registration and atomic Free export reservation/commit/release |
| `src/razorpay.ts` | Public pricing config, checkout order/subscription creation, payment verification, cancellation, webhooks |
| `src/types.ts` | TypeScript interfaces for `Env`, D1 rows, and API responses |
| `tests/worker.test.ts` | Automated Worker test suite (synthetic test fixtures) |

---

## API Routes (`src/index.ts`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service and D1 connectivity health check |
| `GET` | `/api/pricing` | Public pricing snapshot (Lifetime, Monthly, Yearly) |
| `GET` | `/api/entitlement` | Resolve authoritative entitlement for Firebase, extension session, or anonymous token |
| `POST` | `/api/auth/anonymous/register` | Issue anonymous installation token (`ckanon_`) for Free-tier quota tracking |
| `POST` | `/api/exports/reserve` | Atomically reserve a Free monthly export slot (10-minute TTL) |
| `POST` | `/api/exports/commit` | Commit a reserved export slot after successful local export |
| `POST` | `/api/exports/release` | Release a reserved slot if export fails or is cancelled |
| `POST` | `/api/auth/extension/code` | Generate a short-lived code linking a signed-in web user to the extension |
| `POST` | `/api/auth/extension/exchange` | Exchange a connection code (with device metadata) for an extension session token |
| `GET` | `/api/auth/extension/session` | Verify an active extension session and return entitlement |
| `POST` | `/api/auth/extension/revoke` | Revoke the current extension session |
| `POST` | `/api/auth/extension/revoke-all` | Disconnect all extension sessions for the signed-in user |
| `GET` | `/api/auth/device` | Return active Pro device binding status |
| `POST` | `/api/auth/device/release` | Release the bound Pro device (requires sign-in within 24 hours) |
| `POST` | `/api/checkout/order` | Create a Razorpay Lifetime order checkout session |
| `POST` | `/api/checkout/subscription` | Create a Razorpay subscription checkout session (`monthly` / `yearly`) |
| `POST` | `/api/checkout/verify` | Verify Razorpay checkout signature and activate entitlement |
| `POST` | `/api/subscription/cancel` | Cancel an active recurring subscription |
| `POST` | `/api/webhooks/razorpay` | Process signed Razorpay webhook events (exempt from IP rate limit) |

---

## D1 Database Migrations (`migrations/`)

Apply migrations sequentially using Wrangler:

1. `0001_init.sql` — Initial schema
2. `0002_payment_lifecycle.sql` — Payment lifecycle fields
3. `0003_payment_refunded_amount.sql` — Refunded amount tracking
4. `0004_extension_auth.sql` — Extension auth codes and session tokens
5. `0005_anonymous_installations.sql` — Anonymous installations and export quota tables
6. `0006_pro_device_binding.sql` — Single-device Pro binding
7. `0007_yearly_and_pricing_config.sql` — Yearly plan and dynamic pricing config

---

## Local Development

```bash
cd backend
npm install
npm run db:migrate:local   # Apply D1 migrations locally
npm run dev                # Start wrangler dev server
npm run typecheck          # Type-check with tsc --noEmit
npm test                   # Run Worker tests
```

Configure secrets (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) via Wrangler secrets or an untracked local `.dev.vars` file—never commit credentials to Git.

See [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) and [../docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md) for full environment context.
