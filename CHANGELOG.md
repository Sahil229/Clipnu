# Changelog

All notable changes to **Clipki** (formerly known as **Clipnu**) documented here are derived from verified Git history on `origin/clipki-cloudflare-staging` and tracked repository manifests.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [2.0.2](https://github.com/Sahil229/Clipnu/compare/v2.0.1...v2.0.2) (2027-01-01)


### Fixed

* support multiple extension IDs in website bridge ([3e6217b](https://github.com/Sahil229/Clipnu/commit/3e6217bea71ae855493137d7ac26bf66d938c746))

## [2.0.1](https://github.com/Sahil229/Clipnu/compare/v2.0.0...v2.0.1) (2026-12-31)


### Fixed

* **ci:** resolve backend types, pricing hook lint, and v2 pricing test ([7f4c824](https://github.com/Sahil229/Clipnu/commit/7f4c824d28f93492cc09c74dbe5bdd81d2c62cfa))
* **ci:** support cross-platform extension test extraction ([3832872](https://github.com/Sahil229/Clipnu/commit/38328723c3ce05113e4516779393a793c0205964))

## [Billing V2 Production Release] — 2026-12-31

### Added
- Unified Billing V2 foundation (`4e34d08`) supporting **Dodo Payments** (international / `USD`) and **Razorpay INR** (India / `INR`).
- Provider-neutral `backend/src/billing/` architecture (`catalog.ts`, `market.ts`, `service.ts`, `types.ts`, `providers/dodo.ts`, `providers/razorpayInr.ts`).
- Additive D1 migration `0008_unified_billing_v2.sql` (`billing_customers`, `subscriptions`, extended `checkout_sessions`, `payments`, and `webhook_events`).
- Six new backend endpoints: `GET /api/v2/pricing`, `POST /api/v2/checkout/session`, `POST /api/v2/checkout/verify`, `GET /api/v2/subscription`, `POST /api/v2/subscription/cancel`, and `POST /api/webhooks/dodo`.
- Three new backend test suites: `billingFoundation.test.ts`, `dodoPayments.test.ts`, and `razorpayInr.test.ts`.

### Notes
- Paid checkout remains disabled in production (`DODO_ENABLED = "false"`, `DODO_ENVIRONMENT = "test_mode"`) pending payment provider launch approval.

---

## [Unreleased] — V2 Staging Preparation

> **Scope note:** This section summarizes repository changes and staging preparation recorded on `origin/clipki-cloudflare-staging`. It does **not** necessarily mean every listed feature is available in the publicly released Chrome Web Store extension.

### Added
- Clipki V2 production release preparation commit (`4c2802d`).
- Release regression test coverage and updated documentation (`3534480`).
- Multi-platform clipping support (`youtube.com`, `twitch.tv`, `clips.twitch.tv`, `kick.com`) and Pro feature gating (`e45a193`).
- Pro device binding and monetization backend support in Cloudflare Workers + D1 (`f97b640`, migration `0006_pro_device_binding.sql` and `0007_yearly_and_pricing_config.sql`).
- Post-uninstall feedback experience on the website (`ebd3be6`).
- Anonymous installation registration, auth bridge between website and extension, export quotas, and Razorpay Lifetime checkout (`c947540`, `f7ed0b0`).
- Firebase Authentication login and `/account` page with Content Security Policy updates (`2e421e4`).
- Conditional Cloudflare Pages static export support (`CF_PAGES=1` / `STATIC_EXPORT=true`) and `website/public/_headers` (`1ec52bf`).
- Product Hunt launch banner and featured badge (`73358d4`).
- Google Tag Manager integration (`76abb3d`).

### Changed
- Simplified account UX and unified website typography (`df4f35e`).
- Refreshed website messaging, homepage, pricing layout, and feature parity (`d6a37ae`, `aeebe7a`, `665edfc`, `7034423`, `cb79366`).
- Updated website CTAs to link to the Chrome Web Store listing (`11befea`).

### Fixed
- Included missing extension bridge status export (`f59e468`).
- Surfaced a clear error when `NEXT_PUBLIC_API_BASE_URL` is unset (`7096bf6`).

---

## [0.1.1] — 2026-12-29

### Added
- Website updated for the Clipki `v0.1.1` release (`f87c879`).
- Extension manifest updated to version `0.1.1` (`manifest.json` and `package.json`).
- Chrome Web Store listing copy, permissions justification, and reviewer notes updated in `CHROMEWEBSTORE.md` (dated `2026-12-28`).

---

## [0.1.0 / Website Launch Prep] — 2026-12-09 – 2026-12-10

### Added
- Dedicated website routes: `/how-it-works`, `/help`, `/contact`, `/privacy`, `/terms`, custom 404, `robots.txt`, and `sitemap.xml` (`0db3f02`).
- Formspree feedback integration with client-side validation and honeypot spam protection (`0db3f02`).
- Phase 1 technical SEO metadata, canonical URLs, Open Graph cards, and JSON-LD structured data (`ff65f49`).
- HTTP security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) (`0db3f02`).

### Changed
- Replaced YouTube embed with local Clipki promo video in the demo section (`390461c`).
- Removed hero badge pill and draft/developer-facing notices from public website pages (`a683dee`, `a2fc4de`).

---

> **Note:** Exact Git tags are not present for every historical milestone. Entries above reference the corresponding commit dates and short SHAs from `origin/clipki-cloudflare-staging`.
