# Clipki System Architecture

This document describes the architecture, package boundaries, data flows, and runtime responsibilities for **Clipki** (formerly known as **Clipnu**) as reflected on `origin/clipki-cloudflare-staging` (`manifest.json` v0.1.1).

---

## High-Level Overview

Clipki uses a **local-first hybrid architecture**:

- **All video and audio processing runs locally inside Chrome.** Captured media is never uploaded to developer servers.
- **Cloud services handle identity, export quotas, and entitlements.** Authentication, entitlement checks, and export quota reservations may require backend connectivity.
- **Payment processing is handled externally** by the Unified Billing V2 providers: **Razorpay INR** (India market, `INR`) and **Dodo Payments** (international markets, `USD`). Paid checkout is currently disabled in production pending provider launch approval.
- **Website analytics** (Google Tag Manager) apply only to the marketing website, not inside the Chrome extension.

```mermaid
flowchart TB
  subgraph Browser["User Browser (Google Chrome — Local Processing)"]
    direction TB
    Tab["Supported Video Page<br/>YouTube · Twitch · Kick"]
    CS["Content Script & Studio UI<br/>(src/content/, src/overlay/)"]
    BG["Background Service Worker<br/>(src/background/index.ts)"]
    OFF["Offscreen Document<br/>(src/offscreen/ — fallback capture & AI)"]
    PIPE["Capture & Composition<br/>(directCapture, composer, composerV2, mp4-muxer)"]
    AI["On-Device AI<br/>(src/ai/, @huggingface/transformers)"]
    IDB["IndexedDB (ClipkiDB)<br/>Saved clips, thumbnails, metadata"]
    STORE["chrome.storage.local<br/>Settings, onboarding, presets, tokens"]
    DL["Downloads Folder<br/>MP4 / WebM / Batch ZIP"]

    Tab --> CS
    CS <--> BG
    BG <--> OFF
    CS --> PIPE
    PIPE --> AI
    PIPE --> IDB
    PIPE --> DL
    CS <--> STORE
  end

  subgraph Web["Website & Identity"]
    NEXT["Next.js 16 App Router<br/>(website/)"]
    FB["Firebase Authentication"]
    PAY["Billing V2 Providers<br/>(Dodo Payments · Razorpay INR)<br/>(checkout disabled in prod)"]
  end

  subgraph API["Cloudflare Backend"]
    WORKER["Cloudflare Worker API<br/>(backend/src/index.ts, billing/)"]
    D1["Cloudflare D1 (SQLite)<br/>(backend/migrations/0001–0008)"]
    WORKER <--> D1
  end

  CS -- "externally_connectable bridge" --> NEXT
  CS -- "Bearer token (anon / session)" --> WORKER
  NEXT -- "Firebase ID token" --> FB
  NEXT -- "REST API (CORS allowlisted)" --> WORKER
  NEXT <--> PAY
  PAY -- "Signed webhook POST" --> WORKER
  WORKER -- "JWKS ID token verification" --> FB
```

---

## Component Responsibilities

### 1. Chrome Extension (`src/`, `manifest.json`, `public/`)

- **Manifest version:** V3 (`0.1.1`).
- **Build tooling:** Vite 5 + `@crxjs/vite-plugin` + TypeScript 5.6 + React 18.
- **Permissions:** `tabCapture`, `offscreen`, `storage`, `activeTab`, `scripting`, `downloads`.
- **Content script hosts:** `https://www.youtube.com/*`, `https://www.twitch.tv/*`, `https://clips.twitch.tv/*`, `https://kick.com/*`, `https://www.kick.com/*`.
- **Externally connectable web origins:** `https://clipki.sahiluxd.com/*`, `https://clipki-staging.pages.dev/*`, `http://localhost:3000/*`.
- **Submodules:**
  - `src/content/` — Video player detection (`detector.ts`), direct `<video>` capture (`directCapture.ts`), and overlay mounting (`index.tsx`).
  - `src/background/` — Service worker coordinating toolbar clicks, lazy offscreen document lifecycle, storage, and downloads.
  - `src/offscreen/` — Temporary offscreen document used for fallback `tabCapture` recording and local AI workloads when needed.
  - `src/overlay/` — React Studio sidebar, framing boxes, `PhonePreview`, `FilmstripTrimTimeline`, `MomentFinderPanel`, `CaptionStyleModal`, `SavedClipsView`, `PlanPricingGrid`, `batchExporter`, `composer`, `composerV2`, `remaster`, `synchronizer`.
  - `src/ai/` — Local speech, composition planning, and highlight intelligence modules (using `@huggingface/transformers`).
  - `src/shared/` — Shared types, pricing snapshot helpers (`pricing.ts`), IndexedDB persistence (`clipStorage.ts`), presets, diagnostics, and bundled font assets (`archivoFont.ts`).

### 2. Product Website (`website/`)

- **Framework:** Next.js 16.5.0 (App Router), React 19, Tailwind CSS v4, TypeScript 5.
- **Hosting modes (`website/next.config.ts`):**
  - Standard Next.js server mode (security headers emitted via `headers()`).
  - Conditional static export mode when `CF_PAGES=1` or `STATIC_EXPORT=true` (sets `output: "export"` and pairs with `website/public/_headers` for Cloudflare Pages).
- **Responsibilities:** Marketing pages, help/FAQ, legal documents, Formspree feedback form, Firebase Auth sign-in, `/account` entitlement & device management, Razorpay checkout, and extension auth bridge.

### 3. Backend API (`backend/`)

- **Runtime:** Cloudflare Workers (TypeScript, Wrangler 3).
- **Datastore:** Cloudflare D1 (SQLite), managed via SQL migrations `0001` through `0008` (including `0008_unified_billing_v2.sql`).
- **Security controls:**
  - Strict CORS allowlist (`ALLOWED_ORIGINS` + `ALLOWED_EXTENSION_IDS`).
  - Per-IP in-memory rate limiting (`60` requests / `60s` window, excluding signed Razorpay and Dodo webhook routes).
  - `Cache-Control: no-store` on all JSON responses.
  - Firebase ID token verification against Google JWKS.
  - Signed webhook verification for Razorpay and Dodo Payments (including 5-minute replay protection window on Dodo webhooks).
- **Core modules:**
  - `index.ts` — Router, CORS, rate limiting, and error mapping.
  - `auth.ts` — Bearer token extraction and Firebase ID token verification.
  - `extensionAuth.ts` — One-time extension connection codes, opaque extension session tokens, revocation, and Pro device binding/release.
  - `quotas.ts` — Anonymous installation registration (`ckanon_` token prefix) and atomic monthly export reservation/commit/release (`FREE_MONTHLY_EXPORTS_MAX = 6`, `FREE_SAVED_CLIPS_MAX = 10`).
  - `entitlements.ts` — Authoritative Free/Pro resolution (`PRO_SAVED_CLIPS_MAX = 50`, unlimited exports).
  - `razorpay.ts` — Legacy V1 pricing lookup, order/subscription creation, payment verification, cancellation, and webhook processing.
- **Unified Billing V2 (`backend/src/billing/`):**
  - `catalog.ts` — Authoritative server-side plan catalog and market definitions (`IN` → `razorpay` / `INR`, `INTL` → `dodo` / `USD`).
  - `market.ts` — Billing country normalization, Cloudflare edge IP country extraction as a supporting signal only, eligibility evaluation, and safe mismatch fallback to `INTL`.
  - `service.ts` — Provider-neutral regional pricing, client-override rejection (`assertNoClientBillingOverrides`), checkout session foundation, subscription status, and cancellation orchestration.
  - `types.ts` — Shared Billing V2 TypeScript contracts (`BillingMarket`, `BillingProvider`, `BillingCurrency`, `MarketEligibilityResult`, checkout/subscription responses).
  - `providers/dodo.ts` — Dodo Payments test-mode adapter (checkout sessions, verification, signed webhooks with replay protection).
  - `providers/razorpayInr.ts` — Razorpay INR test-mode adapter for India market orders, subscriptions, and verification.

### Market Routing & Currency Selection

- **India (`IN`):** Routes to **Razorpay INR** (`INR`, paise minor units) only when declared billing country and supporting verification/IP signals align with India.
- **International (`INTL`):** Routes to **Dodo Payments** (`USD`, cents minor units).
- **Safe fallback:** Country mismatches or uncertain signals fall back safely to `INTL` and flag manual review rather than trusting IP alone as proof of residence.
- **Production availability:** Paid checkout is **currently disabled in production** (`DODO_ENABLED = "false"`, `DODO_ENVIRONMENT = "test_mode"` in `backend/wrangler.toml`) pending provider launch approval. Test-mode checkout adapters are **not** publicly available production checkout flows.

---

## Key Data Flows

### Local Capture & Export (Local Media Processing)

1. User clicks the toolbar icon on a supported video page.
2. Content script injects the Studio overlay and detects the `<video>` element.
3. User draws Frame 1 (and optionally Frame 2) and presses `R` or clicks **Clip now**.
4. Capture uses `directCapture` as the primary path (falling back to `tabCapture` + offscreen document if needed).
5. Video capture, media processing, composition, and encoding happen locally in Chrome via Canvas/WebCodecs/`mp4-muxer`; saved clips persist in IndexedDB (`ClipkiDB`).
6. Before and after export, authentication, entitlement checks, and export quota reservations may require connectivity to the Cloudflare Worker backend (see **Export Quota Reservation** below). Once authorized, exports download directly to the user's Downloads folder.

> **Note:** While media processing itself stays strictly local on the device, the overall export workflow is not guaranteed to operate completely offline when backend quota or entitlement verification is required.

### Export Quota Reservation (Free Plan)

1. Unauthenticated installs obtain an opaque `ckanon_` token via `POST /api/auth/anonymous/register`.
2. Before export, the extension calls `POST /api/exports/reserve` (atomic D1 insert with a 10-minute reservation TTL).
3. On success, it calls `POST /api/exports/commit`; on failure/cancel, `POST /api/exports/release`.
4. Pro users bypass quota limits (`unlimited: true`).

### Extension Account Linking (Auth Bridge)

1. User signs in on the website using Firebase Authentication.
2. Website calls `POST /api/auth/extension/code` with the Firebase ID token to receive a short-lived one-time code.
3. Extension exchanges the code (with `deviceId` / `deviceLabel`) via `POST /api/auth/extension/exchange` for an opaque session token stored locally.
4. For Pro accounts, single-device binding tracks the active session. Users can release the bound device from `/account` via `POST /api/auth/device/release` (requires recent sign-in within 24 hours).

---

## Environments Overview

| Environment | Website Origin | Backend | Notes |
|---|---|---|---|
| **Production** | `https://clipki.sahiluxd.com` | Cloudflare Worker + D1 | Listed in `manifest.json` `externally_connectable` |
| **Staging** | `https://clipki-staging.pages.dev` | Cloudflare Worker + D1 (staging config) | Conditional static export (`CF_PAGES=1`) |
| **Local** | `http://localhost:3000` | `http://localhost:8787` (`wrangler dev`) | Allowed in `website/next.config.ts` dev CSP `connect-src` |
