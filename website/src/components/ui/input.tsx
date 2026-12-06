import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  tone?: "dark" | "light";
}

/**
 * Restyled shadcn/ui Input matching Clipki brand tokens (14px radius).
 */
const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, tone = "dark", ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "flex h-12 w-full rounded-[var(--ck-radius)] px-4 text-[15px] font-medium transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:cursor-not-allowed disabled:opacity-50",
          tone === "dark"
            ? "bg-surface border border-line text-white placeholder:text-muted focus-visible:border-lime"
            : "bg-ink text-white border border-ink/20 placeholder:text-muted focus-visible:outline-ink",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
