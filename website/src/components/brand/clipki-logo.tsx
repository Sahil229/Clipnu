import Image from "next/image";
import { cn } from "@/lib/utils";

interface ClipkiWordmarkProps {
  variant?: "white" | "black";
  height?: number;
  withClearSpace?: boolean;
  className?: string;
}

/**
 * Official Clipki wordmark enforcing Brand Kit rules:
 * - Minimum width 96px (never below 48px)
 * - Clear space = 1/3 of wordmark height on all sides when `withClearSpace` is true
 * - Never stretched, recolored, rotated, or given glows
 */
export function ClipkiWordmark({
  variant = "white",
  height = 32,
  withClearSpace = false,
  className,
}: ClipkiWordmarkProps) {
  // Wordmark SVG is 1200x400 (3:1 aspect ratio)
  const safeHeight = Math.max(height, 32);
  const width = Math.round(safeHeight * 3);
  const clearSpace = withClearSpace ? Math.round(safeHeight / 3) : 0;

  return (
    <span
      className={cn("inline-flex items-center select-none shrink-0", className)}
      style={clearSpace ? { padding: `${clearSpace}px` } : undefined}
    >
      <Image
        src={
          variant === "white"
            ? "/brand/wordmark-white.svg"
            : "/brand/wordmark-black.svg"
        }
        alt="Clipki"
        width={width}
        height={safeHeight}
        priority
        className="h-auto w-auto select-none pointer-events-none"
        style={{ height: `${safeHeight}px`, width: `${width}px` }}
      />
    </span>
  );
}

interface ClipkiIconProps {
  variant?: "dark" | "lime";
  size?: number;
  className?: string;
}

/**
 * Official Clipki disc icon:
 * - `dark` for dark backgrounds
 * - `lime` for light backgrounds or high-contrast badges
 */
export function ClipkiIcon({
  variant = "dark",
  size = 36,
  className,
}: ClipkiIconProps) {
  const safeSize = Math.max(size, 16);
  return (
    <Image
      src={variant === "dark" ? "/brand/icon-dark.svg" : "/brand/icon-lime.svg"}
      alt="Clipki icon"
      width={safeSize}
      height={safeSize}
      className={cn("shrink-0 select-none pointer-events-none", className)}
      style={{ width: `${safeSize}px`, height: `${safeSize}px` }}
    />
  );
}
