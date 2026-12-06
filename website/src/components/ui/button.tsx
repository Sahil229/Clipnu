import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--ck-radius)] text-[15px] font-semibold tracking-[-0.01em] transition-[transform,background-color,border-color,color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 select-none",
  {
    variants: {
      variant: {
        primary:
          "bg-lime text-ink hover:bg-[#c5ff33] shadow-[0_1px_0_0_rgba(255,255,255,0.2)_inset]",
        secondary:
          "bg-surface text-white border border-line hover:border-muted/60 hover:bg-[#222923]",
        outline:
          "bg-transparent text-white border border-line hover:border-lime/70 hover:text-lime",
        ghost:
          "bg-transparent text-muted hover:text-white hover:bg-surface/60",
        ink:
          "bg-ink text-white hover:bg-ink-deep border border-ink",
        record:
          "bg-record text-ink hover:bg-[#ff6668]",
      },
      size: {
        sm: "h-10 px-4 text-sm",
        md: "h-12 px-6 text-[15px]",
        lg: "h-14 px-7 text-base",
        icon: "h-11 w-11",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

/**
 * Restyled shadcn/ui Button matching Clipki brand tokens (14px radius, Ink on Lime/Record).
 */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
