# Clipki Website — Security Report

**Date:** December 9, 2026  
**Scope:** `website/` Next.js application (`https://clipki.sahiluxd.com/`)

---

## 1. HTTP Security Headers Implemented

Configured in `website/next.config.ts` for all routes (`/:path*`) and verified on `next start`:

| Header | Configured Value |
| :--- | :--- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' https://formspree.io; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://formspree.io; object-src 'none'; upgrade-insecure-requests` (`'unsafe-eval'` only in `development`, `upgrade-insecure-requests` omitted in `development`) |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), interest-cohort=()` |
| `X-Powered-By` | Disabled (`poweredByHeader: false`) |

### CSP Notes
- `'unsafe-inline'` is retained on `script-src` and `style-src` because Next.js static/cached App Router pages emit inline hydration/flight scripts and Tailwind/Motion apply inline styles without per-request nonces.
- `connect-src` and `form-action` explicitly allow `https://formspree.io` for feedback submissions.

---

## 2. Application Security Findings & Hardening

- **XSS & Unsafe HTML:** No `dangerouslySetInnerHTML` is used with user input. The only `dangerouslySetInnerHTML` call is static JSON-LD in `website/src/app/layout.tsx` serialized via `JSON.stringify`.
- **Unused API Route Removed:** Removed `website/src/app/api/early-access/route.ts` to eliminate an unauthenticated, unused endpoint.
- **Input Validation & Spam Protection:** `FeedbackForm` (`website/src/components/feedback-form.tsx`) validates email format, enforces required message length (`5..4000` chars), enforces field `maxLength` attributes, and includes a `_gotcha` honeypot field.
- **Secrets Management:** No private API keys or credentials exist in frontend code. `VITE_FORMSPREE_ENDPOINT` is a public Formspree form submission URL.
- **Error-Message Leakage:** Upstream Formspree failures fall back to safe generic messages without exposing stack traces or internal configuration in production.
- **Dependency Audit:** `npm audit` in `website/` reported **0 vulnerabilities** (`found 0 vulnerabilities`).

---

## 3. Vercel & Domain Security Recommendations (Manual Setup)

- **Deployment Protection:** Enable Vercel Standard Protection / Authentication on Preview deployments if previews should not be publicly indexed or accessed.
- **Environment Variables:** Store `VITE_FORMSPREE_ENDPOINT`, `NEXT_PUBLIC_SITE_URL`, and `NEXT_PUBLIC_CHROME_WEB_STORE_URL` in Vercel Environment Variables; never commit `.env.local`.
- **Branch Protection:** Enable GitHub branch protection on `main` (require PR reviews and passing status checks before production auto-deploy).
- **HTTPS & Redirects:** Verify Vercel Domains has `clipki.sahiluxd.com` configured with automatic HTTPS/TLS and redirect `www.clipki.sahiluxd.com` (if configured) to `https://clipki.sahiluxd.com`.
- **GoDaddy DNS:** Do not modify GoDaddy DNS records unless updating/verifying Vercel A/CNAME records; verify CAA/DNSSEC if desired.
- **Rollback:** Vercel retains immutable deployment snapshots; use **Vercel → Deployments → Instant Rollback** if a production regression occurs.

*Note: Security headers and controls reduce common web risks but do not guarantee immunity against all threats.*
