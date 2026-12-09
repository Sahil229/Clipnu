/**
 * Central configuration for the Clipki product website.
 *
 * External URLs and endpoints are read from environment variables so no
 * credentials or unverified store links are hardcoded.
 */

const rawSiteUrl =
  process.env.NEXT_PUBLIC_SITE_URL || "https://clipki.sahiluxd.com";

export const SITE_URL = rawSiteUrl.replace(/\/+$/, "");
export const SITE_NAME = "Clipki";
export const SUPPORT_EMAIL = "sahilbhatia2209@gmail.com";
export const DEMO_YOUTUBE_ID = "QDmjSsBeKSw";

/**
 * Central Chrome Web Store listing URL.
 * Set NEXT_PUBLIC_CHROME_WEB_STORE_URL once the verified listing is live.
 * When empty, the Install Clipki CTA opens a graceful temporary status modal.
 */
export const CHROME_WEB_STORE_URL = (
  process.env.NEXT_PUBLIC_CHROME_WEB_STORE_URL || ""
).trim();

/**
 * Formspree endpoint for the feedback & contact form.
 * Configured via NEXT_PUBLIC_FORMSPREE_ENDPOINT.
 */
export const FORMSPREE_ENDPOINT = (
  process.env.NEXT_PUBLIC_FORMSPREE_ENDPOINT || ""
).trim();

export function hasChromeWebStoreUrl(): boolean {
  return /^https:\/\/chromewebstore\.google\.com\//i.test(
    CHROME_WEB_STORE_URL
  ) || /^https:\/\/chrome\.google\.com\/webstore\//i.test(CHROME_WEB_STORE_URL);
}
