# Clipki Website (`website/`)

Official product website, help center, account portal, and checkout frontend for **Clipki** (formerly known as **Clipnu**).

Live site: [https://clipki.sahiluxd.com](https://clipki.sahiluxd.com)

---

## Technology Stack

- **Framework:** Next.js 16.5.0 (App Router, Turbopack)
- **UI:** React 19, Tailwind CSS v4, Radix Slot, Lucide Icons
- **Motion & Effects:** Motion (`motion`), GSAP (`gsap`), Lenis (`lenis`)
- **Authentication:** Firebase Authentication (Web SDK)
- **Language:** TypeScript 5

---

## Application Routes (`src/app/`)

| Route | Purpose |
|---|---|
| `/` | Homepage (hero, product demo video, workflow preview, why Clipki, feedback) |
| `/how-it-works` | Step-by-step Clipki workflow guide |
| `/pricing` | Free vs. Pro plan comparison and checkout entry |
| `/help` | FAQs and troubleshooting |
| `/contact` | Feedback form (Formspree) and direct support email |
| `/login` | Firebase Authentication sign-in |
| `/account` | Entitlement status, extension linking, and Pro device release |
| `/welcome` | Post-install onboarding page |
| `/checkout/success` | Post-checkout confirmation page |
| `/checkout/failure` | Checkout error / retry page |
| `/privacy` | Privacy Policy and extension permissions overview |
| `/refund-policy` | Refund Policy |
| `/terms` | Terms of Use |

---

## Configuration & Hosting Modes

`next.config.ts` supports two build modes:

- **Standard Next.js mode (default):** Emits security headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) directly from `next.config.ts`.
- **Static export mode (`CF_PAGES=1` or `STATIC_EXPORT=true`):** Enables `output: "export"` and unoptimized images for Cloudflare Pages, paired with `public/_headers` for HTTP security headers.

### Environment Variables

Copy `.env.example` to `.env.local` for local development. Only public client-side variables (`NEXT_PUBLIC_*`) belong here:

- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_CHROME_WEB_STORE_URL`
- `NEXT_PUBLIC_FORMSPREE_ENDPOINT`
- `NEXT_PUBLIC_API_BASE_URL`
- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_APP_ID`

---

## Local Development

```bash
cd website
npm install
cp .env.example .env.local
npm run dev      # http://localhost:3000
npm run lint     # ESLint
npm run build    # Production build
```

For full multi-package setup and testing instructions, see [../docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md) and [../docs/TESTING.md](../docs/TESTING.md).
