// src/components/ui/Card.tsx
// ============================================================================
// ✅ بطاقة موحّدة (سطح + رأس + جسم + تذييل) بدل تكرار "glass rounded-2xl p-4"
//    في كل صفحة. `tone` يضبط قوة الخلفية حسب أهمية المحتوى.
// ============================================================================
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Tone = "glass" | "solid" | "plain";

const TONES: Record<Tone, string> = {
  glass: "glass",
  solid: "bg-background-elevated border border-glass-border",
  plain: "bg-transparent border border-glass-border",
};

export function Card({
  tone = "glass",
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { tone?: Tone }) {
  return (
    <div
      className={cn("rounded-2xl p-4 shadow-[var(--shadow-card)]", TONES[tone], className)}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  action,
  icon,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-3 flex items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          {icon && <span className="shrink-0 text-primary [&>svg]:size-4">{icon}</span>}
          <span className="truncate">{title}</span>
        </h3>
        {description && (
          <p className="mt-1 text-[11px] leading-relaxed text-foreground-muted">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("space-y-2", className)}>{children}</div>;
}

export function CardFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("mt-3 flex items-center justify-end gap-2 border-t border-glass-border pt-3", className)}>
      {children}
    </div>
  );
}

/** قسم بصفحة (عنوان + محتوى) — للصفحات الطويلة داخل اللوحات. */
export function Section({
  title,
  description,
  action,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-3", className)}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-foreground">{title}</h2>
          {description && (
            <p className="mt-0.5 text-xs text-foreground-muted">{description}</p>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
