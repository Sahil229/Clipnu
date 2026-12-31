# Development Setup

This guide explains how to set up local development for all three packages in the **Clipki** (formerly **Clipnu**) repository.

---

## Prerequisites

- **Node.js** (LTS version compatible with Vite 5, Next.js 16, and Wrangler 3)
- **npm**
- **Google Chrome** (for loading the unpacked Manifest V3 extension)
- **Git**

---

## 1. Chrome Extension (Repository Root)

The extension lives at the repository root (`src/`, `public/`, `manifest.json`).

```bash
npm install
npm run dev      # Start Vite dev server
npm run build    # Run tsc type-check and build unpacked extension into dist/
```

To load the extension locally in Chrome:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the generated `dist/` directory.

---

## 2. Product Website (`website/`)

The website is a Next.js 16.5.0 App Router application using React 19 and Tailwind CSS v4.

```bash
cd website
npm install
```

Copy the example environment file before starting the dev server:

```bash
cp .env.example .env.local
```

### Website Environment Variables (`website/.env.example`)

All values below are public client-side configuration (`NEXT_PUBLIC_*`). **Never place private keys or service-account secrets in `website/.env.local`.**

| Variable | Purpose | Local Example |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Canonical URL for Open Graph, `sitemap.xml`, and `robots.txt` | `http://localhost:3000` (prod: `https://clipki.sahiluxd.com`) |
| `NEXT_PUBLIC_CHROME_WEB_STORE_URL` | Optional override for the Chrome Web Store install link | *(leave default or set store URL)* |
| `NEXT_PUBLIC_FORMSPREE_ENDPOINT` | Formspree endpoint for feedback & contact forms | `https://formspree.io/f/FORM_ID` |
| `NEXT_PUBLIC_API_BASE_URL` | Base URL for the Cloudflare Worker API | `http://localhost:8787` |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Firebase Web App public API key | `YOUR_FIREBASE_WEB_API_KEY` |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain | `PROJECT_ID.firebaseapp.com` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Firebase project ID | `PROJECT_ID` |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Firebase Web App ID | `YOUR_FIREBASE_APP_ID` |

> **Note:** Earlier December 9 docs referenced `VITE_FORMSPREE_ENDPOINT`. The current codebase (`website/.env.example`) uses `NEXT_PUBLIC_FORMSPREE_ENDPOINT`.

### Run the Website Locally

```bash
npm run dev      # http://localhost:3000
npm run lint     # ESLint
npm run build    # Production build (set CF_PAGES=1 or STATIC_EXPORT=true for static export)
```

---

## 3. Backend API (`backend/`)

The API is a Cloudflare Worker backed by Cloudflare D1 (SQLite).

```bash
cd backend
npm install
npm run db:migrate:local   # Apply D1 migrations 0001–0008 to local SQLite
npm run dev                # Start local Worker via wrangler dev (default http://localhost:8787)
```

### Backend Bindings & Secrets (`backend/src/types.ts`)

Non-secret configuration lives in `backend/wrangler.toml`:

- `DB` — D1 database binding (`clipki-db`)
- `ENVIRONMENT` — Environment name (e.g., `staging`, `production`)
- `FIREBASE_PROJECT_ID` — Firebase project ID used for ID token verification
- `ALLOWED_ORIGINS` — Comma-separated CORS origin allowlist
- `ALLOWED_EXTENSION_IDS` — Comma-separated Chrome extension ID allowlist
- `RAZORPAY_MONTHLY_PLAN_ID`, `RAZORPAY_MONTHLY_TOTAL_COUNT`, `RAZORPAY_YEARLY_PLAN_ID`, `RAZORPAY_YEARLY_TOTAL_COUNT` — Legacy V1 Razorpay plan configuration
- `RAZORPAY_INR_MONTHLY_PLAN_ID`, `RAZORPAY_INR_YEARLY_PLAN_ID` — Billing V2 India (`INR`) plan IDs (configured under `[env.production.vars]`)
- `DODO_ENABLED` — Feature gate controlling Dodo Payments test-mode checkout (`"true"` in staging, `"false"` in production pending launch approval)
- `DODO_ENVIRONMENT` — Provider mode (`"test_mode"` or `"live_mode"`; currently `"test_mode"` in both staging and production)
- `DODO_MONTHLY_PRODUCT_ID`, `DODO_YEARLY_PRODUCT_ID`, `DODO_LIFETIME_PRODUCT_ID` — Dodo Payments product IDs

Sensitive credentials must be supplied via Wrangler secrets (or local `.dev.vars`, never committed):

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`
- `DODO_API_KEY`
- `DODO_WEBHOOK_SECRET`

---

## Configuration Distinction: Local vs. Staging vs. Production

| Setting | Local | Staging | Production |
|---|---|---|---|
| Website URL | `http://localhost:3000` | `https://clipki-staging.pages.dev` | `https://clipki.sahiluxd.com` |
| Static Export Flag | Unset (dev server) | `CF_PAGES=1` / `STATIC_EXPORT=true` | Depends on hosting target |
| API Base URL | `http://localhost:8787` | Staging Worker URL | Production Worker URL |
| Database | Local D1 (`--local`) | Staging D1 | Production D1 |
| Payments | Test mode / mocked | Test mode | Live keys via secret store |

---

## Codebase Naming Note

Existing CSS classes and internal identifiers inside `src/` and `tests/` use the legacy `clipnu-*` prefix. Keep those intact unless performing a dedicated, tested refactor.
