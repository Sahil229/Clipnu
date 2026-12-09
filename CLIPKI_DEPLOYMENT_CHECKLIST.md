# Clipki Website — Production Deployment Checklist

**Target URL:** `https://clipki.sahiluxd.com/`  
**Hosting:** Vercel  
**DNS:** GoDaddy

---

## Pre-Deployment Steps (Manual)

- [ ] **1. Create Formspree Form:**
  - Sign in to Formspree, create a new form for Clipki feedback, and copy the endpoint (`https://formspree.io/f/...`).
  - Enable Formspree spam protection in the form settings.
- [ ] **2. Configure Vercel Environment Variables:**
  - `NEXT_PUBLIC_SITE_URL` = `https://clipki.sahiluxd.com`
  - `NEXT_PUBLIC_FORMSPREE_ENDPOINT` = `https://formspree.io/f/<your_form_id>`
  - `NEXT_PUBLIC_CHROME_WEB_STORE_URL` = *(leave empty until Chrome Web Store listing is published, then add and redeploy)*
- [ ] **3. Legal Review:**
  - Review `/terms` (`website/src/app/terms/page.tsx`) with legal counsel and remove the draft notice once finalized.
- [ ] **4. Verify Vercel Root Directory:**
  - Confirm the Vercel project's **Root Directory** is set to `website`.

## Post-Deployment Verification

- [ ] Visit `https://clipki.sahiluxd.com/` and verify HTTPS, security headers (`curl -I https://clipki.sahiluxd.com/`), and console cleanliness.
- [ ] Verify all routes: `/`, `/how-it-works`, `/help`, `/contact`, `/privacy`, `/terms`, `/robots.txt`, `/sitemap.xml`, and `/nonexistent` (404).
- [ ] Submit a test message in the Feedback form (homepage and `/contact`) and confirm delivery in Formspree.
- [ ] Test validation errors (invalid email, empty message) and confirm no false success message is shown.
- [ ] Submit `https://clipki.sahiluxd.com/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
- [ ] Run Lighthouse (Performance, Accessibility, Best Practices, SEO) on the live production URL.
