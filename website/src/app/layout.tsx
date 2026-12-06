import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, DM_Sans, JetBrains_Mono } from "next/font/google";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { CustomCursor } from "@/components/motion/custom-cursor";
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

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://clipki.app";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Clipki — Catch it. Clip it. Create.",
    template: "%s · Clipki",
  },
  description:
    "Draw a frame on the streamer and one on the gameplay, press record, and get a vertical 9:16 split-screen clip ready to post. No pasting links, no uploads.",
  keywords: [
    "Clipki",
    "Chrome extension",
    "stream clipper",
    "vertical video",
    "9:16 split screen",
    "YouTube clips",
    "gaming clips",
  ],
  openGraph: {
    type: "website",
    locale: "en_US",
    url: siteUrl,
    siteName: "Clipki",
    title: "Clipki — Catch it. Clip it. Create.",
    description:
      "Draw 1 or 2 frames over any stream, press record, and export a vertical 9:16 split-screen clip ready to post.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Clipki — Catch it. Clip it. Create.",
    description:
      "Draw 1 or 2 frames over any stream, press record, and export a vertical 9:16 split-screen clip ready to post.",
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
