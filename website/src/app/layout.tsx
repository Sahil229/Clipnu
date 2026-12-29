import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, DM_Sans, JetBrains_Mono } from "next/font/google";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { CustomCursor } from "@/components/motion/custom-cursor";
import { ProductHuntBanner } from "@/components/product-hunt-badge";
import { AuthProvider } from "@/components/auth/auth-provider";
import {
  SITE_NAME,
  SITE_URL,
  STUDIO_NAME,
  SUPPORT_EMAIL,
  serializeJsonLd,
} from "@/lib/site-config";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  display: "swap",
});

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Clipki — Catch it. Clip it. Create.",
    template: "%s · Clipki",
  },
  description:
    "Clipki is a Chrome extension for real-time video clipping on YouTube, Twitch, and Kick. Capture moments as you watch, frame layouts, add subtitles, and export locally.",
  keywords: [
    "Clipki",
    "Chrome extension",
    "short-form video",
    "vertical video",
    "split screen",
    "YouTube clips",
    "Twitch clips",
    "Kick clips",
    "local video clipper",
  ],
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "Clipki — Catch it. Clip it. Create.",
    description:
      "Capture moments in real time as you watch YouTube, Twitch, and Kick. Frame layouts, add subtitles, and export short-form clips locally in your browser.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Clipki — Catch it. Clip it. Create.",
    description:
      "Capture moments in real time as you watch YouTube, Twitch, and Kick. Frame layouts, add subtitles, and export short-form clips locally in your browser.",
  },
  robots: {
    index: true,
    follow: true,
  },
  creator: STUDIO_NAME,
  publisher: STUDIO_NAME,
};

export const viewport: Viewport = {
  themeColor: "#101310",
  width: "device-width",
  initialScale: 1,
};

const GTM_ID = "GTM-N8ZNCC72";

const structuredData = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${SITE_URL}/#organization`,
    name: SITE_NAME,
    url: SITE_URL,
    email: SUPPORT_EMAIL,
    logo: `${SITE_URL}/brand/icon-lime.svg`,
    parentOrganization: {
      "@type": "Organization",
      name: STUDIO_NAME,
    },
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    name: SITE_NAME,
    url: SITE_URL,
  },
];

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bricolage.variable} ${dmSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        {/* Google tag (gtag.js / GTM) */}
        <script
          async
          src={`https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());`,
          }}
        />
      </head>
      <body className="min-h-full bg-ink text-white selection:bg-lime selection:text-ink">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[200] focus:rounded-[var(--ck-radius)] focus:bg-lime focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-ink"
        >
          Skip to main content
        </a>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}
        />
        <div
          aria-hidden="true"
          className="ck-grain pointer-events-none fixed inset-0 z-[1]"
        />
        <CustomCursor />
        <SmoothScroll>
          <AuthProvider>
            <div className="relative z-[2] flex min-h-screen flex-col">
              <ProductHuntBanner />
              {children}
            </div>
          </AuthProvider>
        </SmoothScroll>
      </body>
    </html>
  );
}
