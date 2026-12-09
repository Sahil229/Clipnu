import type { Metadata } from "next";
import Link from "next/link";
import { Navbar } from "@/components/sections/navbar";
import { Footer } from "@/components/sections/footer";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Page Not Found",
  description: "The page you requested could not be found on Clipki.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function NotFound() {
  return (
    <>
      <Navbar />
      <main
        id="main-content"
        className="flex flex-1 items-center justify-center pt-28 pb-20 sm:pt-36 sm:pb-28"
      >
        <div className="mx-auto max-w-xl px-4 sm:px-6 text-center">
          <span className="font-mono text-xs uppercase tracking-[0.14em] text-lime">
            Error 404
          </span>
          <h1 className="mt-3 font-[family-name:var(--font-display)] text-4xl sm:text-6xl font-extrabold tracking-[-0.035em] text-white">
            Page not found.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted">
            The page you&apos;re looking for doesn&apos;t exist or has been
            moved.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
            <Button asChild size="md">
              <Link href="/">Back to Home</Link>
            </Button>
            <Button asChild variant="outline" size="md">
              <Link href="/help">Visit Help &amp; FAQ</Link>
            </Button>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
