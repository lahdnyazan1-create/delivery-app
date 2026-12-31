// src/components/ui/DataDisplay.tsx
// ============================================================================
// ✅ عناصر عرض البيانات الموحّدة: شارة حالة، بطاقة مؤشر، جدول متجاوب، وترقيم صفحات.
//    تُستخدم في لوحة الإدارة والمطعم والطلبات لضمان شكل واحد في كل المنصة.
// ============================================================================
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export type BadgeTone = "neutral" | "primary" | "success" | "warning" | "danger" | "teal";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-foreground/10 text-foreground-muted",
  primary: "bg-primary/15 text-primary",
  success: "bg-accent/15 text-accent",
  warning: "bg-amber-500/15 text-amber-500",
  danger: "bg-danger/15 text-danger",
  teal: "bg-teal/15 text-teal",
};

export function Badge({
  tone = "neutral",
  children,
  className,
  icon,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
  icon?: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold",
        BADGE_TONES[tone],
        className,
      )}
    >
      {icon && <span className="[&>svg]:size-3">{icon}</span>}
      {children}
    </span>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "primary",
  trend,
  loading,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: BadgeTone;
  trend?: { direction: "up" | "down" | "flat"; label: string };
  loading?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-glass-border bg-background-elevated/70 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-bold text-foreground-muted">{label}</p>
        {icon && (
          <span className={cn("rounded-lg p-1.5 [&>svg]:size-4", BADGE_TONES[tone])}>{icon}</span>
        )}
      </div>
      {loading ? (
        <div className="shimmer mt-2 h-7 w-20 rounded-lg bg-foreground/10" />
      ) : (
        <p className="mt-1 text-xl font-extrabold leading-tight text-foreground">{value}</p>
      )}
      <div className="mt-1 flex items-center gap-1.5">
        {trend && (
          <span
            className={cn(
              "text-[10px] font-bold",
              trend.direction === "up" && "text-accent",
              trend.direction === "down" && "text-danger",
              trend.direction === "flat" && "text-foreground-muted",
            )}
          >
            {trend.direction === "up" ? "▲" : trend.direction === "down" ? "▼" : "•"} {trend.label}
          </span>
        )}
        {hint && <span className="text-[10px] text-foreground-muted">{hint}</span>}
      </div>
    </div>
  );
}

/** جدول متجاوب: يتحوّل إلى تمرير أفقي على الهاتف بدل كسر التصميم. */
export function Table({
  head,
  children,
  className,
  caption,
}: {
  head: ReactNode[];
  children: ReactNode;
  className?: string;
  caption?: string;
}) {
  return (
    <div className={cn("-mx-1 overflow-x-auto", className)}>
      <table className="w-full min-w-[560px] border-collapse text-right text-xs">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b border-glass-border text-[10px] uppercase tracking-wide text-foreground-muted">
            {head.map((cell, index) => (
              <th key={index} scope="col" className="whitespace-nowrap px-2 py-2 font-bold">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-glass-border/60">{children}</tbody>
      </table>
    </div>
  );
}

export function Pagination({
  page,
  pageCount,
  onChange,
  total,
}: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  total?: number;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav className="mt-3 flex items-center justify-between gap-2 text-[11px] font-bold text-foreground-muted" aria-label="ترقيم الصفحات">
      <span>
        صفحة {page} من {pageCount}
        {typeof total === "number" && ` · ${total} عنصر`}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="h-8 rounded-lg border border-glass-border px-2.5 disabled:opacity-40"
        >
          السابق
        </button>
        <button
          type="button"
          onClick={() => onChange(Math.min(pageCount, page + 1))}
          disabled={page >= pageCount}
          className="h-8 rounded-lg border border-glass-border px-2.5 disabled:opacity-40"
        >
          التالي
        </button>
      </div>
    </nav>
  );
}
