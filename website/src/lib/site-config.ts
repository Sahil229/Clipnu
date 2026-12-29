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
export const STUDIO_NAME = "Layout Studio";
export const SUPPORT_EMAIL = "sahilbhatia2209@gmail.com";

/**
 * Central Chrome Web Store listing URL.
 * Override via NEXT_PUBLIC_CHROME_WEB_STORE_URL if needed.
 */
export const CHROME_WEB_STORE_URL = (
  process.env.NEXT_PUBLIC_CHROME_WEB_STORE_URL ||
  "https://chromewebstore.google.com/detail/affpapeicncdlkdefgfpkhleibepnkje?utm_source=item-share-cb"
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

export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function getSoftwareApplicationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": `${SITE_URL}/#software`,
    name: SITE_NAME,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Chrome",
    browserRequirements: "Google Chrome",
    url: SITE_URL,
    creator: {
      "@type": "Organization",
      name: STUDIO_NAME,
    },
    description:
      "A Chrome extension for capturing moments in real time while watching YouTube, Twitch, and Kick—with split-screen or vertical framing, subtitles, and local browser export.",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
    ...(hasChromeWebStoreUrl() ? { downloadUrl: CHROME_WEB_STORE_URL } : {}),
  };
}
