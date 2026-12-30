// src/components/ui/Button.tsx
// ============================================================================
// ✅ زر موحّد لكل المنصة: أحجام، أنماط، حالة تحميل، أيقونات، ودعم كامل RTL.
//    - كل الأصناف من متغيرات الهوية (primary/secondary/accent/danger).
//    - يحترم prefers-reduced-motion تلقائياً (الانتقالات من globals.css).
//    - يمنع النقر المتكرر أثناء التحميل (disabled + aria-busy).
// ============================================================================
"use client";

import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "danger"
  | "success";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-white shadow-[0_6px_18px_rgb(var(--color-primary)/0.32)] hover:bg-primary-soft active:scale-[0.99]",
  secondary:
    "bg-secondary text-white hover:bg-secondary-muted active:scale-[0.99]",
  outline:
    "border border-glass-border bg-transparent text-foreground hover:bg-foreground/5",
  ghost: "bg-transparent text-foreground-muted hover:bg-foreground/5 hover:text-foreground",
  danger: "bg-danger text-white hover:opacity-90 active:scale-[0.99]",
  success: "bg-accent text-white hover:opacity-90 active:scale-[0.99]",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-xs gap-1.5 rounded-xl",
  md: "h-11 px-4 text-sm gap-2 rounded-xl",
  lg: "h-12 px-6 text-base gap-2 rounded-2xl",
  icon: "size-10 rounded-xl",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** أيقونة قبل النص (في RTL تظهر يميناً تلقائياً بسبب اتجاه الصفحة). */
  icon?: ReactNode;
  /** أيقونة بعد النص. */
  trailing?: ReactNode;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, icon, trailing, fullWidth, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex items-center justify-center font-bold transition-all duration-200",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-55 disabled:active:scale-100",
        VARIANTS[variant],
        SIZES[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? (
        <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
      ) : (
        icon && <span className="shrink-0 [&>svg]:size-4">{icon}</span>
      )}
      {children}
      {trailing && !loading && <span className="shrink-0 [&>svg]:size-4">{trailing}</span>}
    </button>
  );
});

/** رابط بنفس شكل الزر — للتنقل دون فقدان التوحيد البصري. */
export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  icon,
  trailing,
  fullWidth,
  className,
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  trailing?: ReactNode;
  fullWidth?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center justify-center font-bold transition-all duration-200",
        VARIANTS[variant],
        SIZES[size],
        fullWidth && "w-full",
        className,
      )}
    >
      {icon && <span className="shrink-0 [&>svg]:size-4">{icon}</span>}
      {children}
      {trailing && <span className="shrink-0 [&>svg]:size-4">{trailing}</span>}
    </Link>
  );
}
