// src/components/ui/States.tsx
// ============================================================================
// ✅ حالات موحّدة لكل الشاشات: تحميل/خطأ/فراغ + هياكل تحميل (Skeleton).
//    الفكرة: أي قائمة أو جدول يستخدم هذه الحالات بدل نصوص عشوائية متفرقة،
//    فتصبح التجربة متوقّعة في كل اللوحات.
// ============================================================================
"use client";

import type { ReactNode } from "react";
import { AlertTriangle, Inbox, RefreshCw } from "lucide-react";
import { cn } from "@/lib/cn";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("shimmer rounded-xl bg-foreground/5", className)} aria-hidden />;
}

/** هيكل تحميل لبطاقات/صفوف متكررة. */
export function ListSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-2", className)} role="status" aria-label="جارٍ التحميل">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className="h-16 w-full" />
      ))}
    </div>
  );
}

export function LoadingState({
  label = "جارٍ التحميل…",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex items-center justify-center gap-2 py-10 text-sm font-semibold text-foreground-muted", className)}
    >
      <span className="size-4 animate-spin rounded-full border-2 border-glass-border border-t-primary" />
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-glass-border px-4 py-10 text-center",
        className,
      )}
    >
      <span className="text-foreground-muted/80 [&>svg]:size-7">{icon || <Inbox />}</span>
      <p className="text-sm font-bold text-foreground">{title}</p>
      {description && <p className="max-w-xs text-[11px] leading-relaxed text-foreground-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "تعذّر تحميل البيانات",
  message,
  onRetry,
  className,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-2xl border border-danger/30 bg-danger/5 px-4 py-8 text-center",
        className,
      )}
    >
      <AlertTriangle className="size-6 text-danger" />
      <p className="text-sm font-bold text-foreground">{title}</p>
      {message && <p className="max-w-sm text-[11px] leading-relaxed text-foreground-muted">{message}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-xl bg-danger/15 px-3 text-xs font-bold text-danger transition-colors hover:bg-danger/25"
        >
          <RefreshCw className="size-3.5" />
          إعادة المحاولة
        </button>
      )}
    </div>
  );
}
