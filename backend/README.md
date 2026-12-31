# Clipki Backend API (`backend/`)

Cloudflare Worker API and D1 SQLite database powering account authentication, export quotas, entitlements, Pro device binding, and Unified Billing V2 (**Dodo Payments** for international markets and **Razorpay INR** for India) for **Clipki** (formerly **Clipnu**).

> **Privacy boundary:** This backend never receives, stores, or processes captured video or audio files. All media processing occurs locally in the Chrome extension.
>
> **Launch status:** Paid checkout is **currently disabled in production** (`DODO_ENABLED = "false"`, `DODO_ENVIRONMENT = "test_mode"`) pending payment provider launch approval. Provider adapters operate strictly in test mode and are not live public checkout flows.

---

## Stack

- **Runtime:** Cloudflare Workers (TypeScript, ES Modules)
- **Database:** Cloudflare D1 (SQLite)
- **CLI / Tooling:** Wrangler 3 (`backend/package.json`)
- **Auth Verification:** Firebase ID Tokens (Google JWKS) + opaque anonymous (`ckanon_`) and extension session tokens
- **Billing (Unified V2):** Provider-neutral billing layer supporting **Razorpay INR** (`IN` / `INR`) and **Dodo Payments** (`INTL` / `USD`), with signed webhook verification (legacy V1 Razorpay routes remain present)

---

## Source Layout

| File | Responsibility |
|---|---|
| `src/index.ts` | Request router, CORS allowlist, per-IP rate limiting (60 req/min), JSON response helpers |
| `src/auth.ts` | Bearer token extraction and Firebase ID token verification |
| `src/extensionAuth.ts` | One-time extension connection codes, session token lifecycle, revocation, Pro device binding |
| `src/entitlements.ts` | User upsert, default Free entitlement creation, authoritative Pro/Free resolution |
| `src/quotas.ts` | Anonymous installation registration and atomic Free export reservation/commit/release |
| `src/razorpay.ts` | Legacy V1 pricing config, checkout order/subscription creation, payment verification, cancellation, webhooks |
| `src/billing/catalog.ts` | Authoritative Billing V2 plan catalog and market definitions (`IN` → `razorpay` / `INR`, `INTL` → `dodo` / `USD`) |
| `src/billing/market.ts` | Country normalization, Cloudflare IP signal helper, eligibility evaluation, and safe `INTL` fallback |
| `src/billing/service.ts` | Regional pricing, client-override guards, checkout session foundation, subscription status & cancellation |
| `src/billing/types.ts` | Shared Billing V2 TypeScript interfaces and response types |
| `src/billing/providers/dodo.ts` | Dodo Payments test-mode adapter and signed webhook handler (5-minute replay tolerance) |
| `src/billing/providers/razorpayInr.ts` | Razorpay INR test-mode adapter for India orders, subscriptions, and signature verification |
| `src/types.ts` | TypeScript interfaces for `Env`, D1 rows, and API responses |
| `tests/worker.test.ts` | Core Worker, auth, quota, device binding, and legacy Razorpay tests |
| `tests/billingFoundation.test.ts` | Unified Billing V2 market routing, catalog, and schema foundation tests |
| `tests/dodoPayments.test.ts` | Dodo Payments test-mode adapter and webhook verification tests |
| `tests/razorpayInr.test.ts` | Razorpay INR test-mode adapter and signature verification tests |

---

## API Routes (`src/index.ts`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service and D1 connectivity health check |
| `GET` | `/api/pricing` | Legacy public pricing snapshot (Lifetime, Monthly, Yearly) |
| `GET` | `/api/v2/pricing` | Unified Billing V2 regional pricing and market eligibility snapshot |
| `POST` | `/api/v2/checkout/session` | Create a Billing V2 checkout session (gated by provider mode / launch flags) |
| `POST` | `/api/v2/checkout/verify` | Verify a Billing V2 checkout session payment and update entitlement |
| `GET` | `/api/v2/subscription` | Return provider-neutral subscription status |
| `POST` | `/api/v2/subscription/cancel` | Request provider-neutral subscription cancellation |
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
| `POST` | `/api/checkout/order` | Legacy V1 Razorpay Lifetime order checkout session |
| `POST` | `/api/checkout/subscription` | Legacy V1 Razorpay subscription checkout session (`monthly` / `yearly`) |
| `POST` | `/api/checkout/verify` | Legacy V1 Razorpay checkout verification |
| `POST` | `/api/subscription/cancel` | Legacy V1 Razorpay subscription cancellation |
| `POST` | `/api/webhooks/dodo` | Process signed Dodo Payments webhook events (exempt from IP rate limit) |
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
8. `0008_unified_billing_v2.sql` — Additive Unified Billing V2 schema (`billing_customers`, `subscriptions`, extended `checkout_sessions`, `payments`, and `webhook_events` with provider attribution and retry tracking)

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

Configure secrets (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `DODO_API_KEY`, `DODO_WEBHOOK_SECRET`) via Wrangler secrets or an untracked local `.dev.vars` file—never commit credentials to Git.

See [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) and [../docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md) for full environment context.
