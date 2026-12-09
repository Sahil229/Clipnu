import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, DM_Sans, JetBrains_Mono } from "next/font/google";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { CustomCursor } from "@/components/motion/custom-cursor";
import {
  CHROME_WEB_STORE_URL,
  SITE_NAME,
  SITE_URL,
  SUPPORT_EMAIL,
  hasChromeWebStoreUrl,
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
    "Clipki is a Chrome extension for capturing YouTube video moments in real time, combining regions into a vertical composition, and exporting clips locally.",
  keywords: [
    "Clipki",
    "Chrome extension",
    "vertical video",
    "9:16 split screen",
    "YouTube clips",
    "local video clipper",
  ],
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: "Clipki — Catch it. Clip it. Create.",
    description:
      "Capture video moments in real time, combine regions in a vertical composition, and export clips locally in your browser.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Clipki — Catch it. Clip it. Create.",
    description:
      "Capture video moments in real time, combine regions in a vertical composition, and export clips locally in your browser.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  themeColor: "#101310",
  width: "device-width",
  initialScale: 1,
};

const structuredData = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: SITE_URL,
    email: SUPPORT_EMAIL,
    logo: `${SITE_URL}/brand/icon-lime.svg`,
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: SITE_URL,
  },
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Chrome",
    browserRequirements: "Google Chrome",
    url: SITE_URL,
    description:
      "A Chrome extension for capturing YouTube video moments in real time, combining video regions in a vertical composition, and previewing and exporting clips locally.",
    ...(hasChromeWebStoreUrl() ? { downloadUrl: CHROME_WEB_STORE_URL } : {}),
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
      <body className="min-h-full bg-ink text-white selection:bg-lime selection:text-ink">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[200] focus:rounded-[var(--ck-radius)] focus:bg-lime focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-ink"
        >
          Skip to main content
        </a>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <div
          aria-hidden="true"
          className="ck-grain pointer-events-none fixed inset-0 z-[1]"
        />
        <CustomCursor />
        <SmoothScroll>
          <div className="relative z-[2] flex min-h-screen flex-col">
            {children}
          </div>
        </SmoothScroll>
      </body>
    </html>
  );
}
