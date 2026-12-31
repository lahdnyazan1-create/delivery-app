// src/components/ui/Field.tsx
// ============================================================================
// ✅ حقول النماذج الموحّدة: تسمية + تلميح + رسالة خطأ + حقول (نص/نص طويل/قائمة).
//    - كل حقل يحصل على نفس الارتفاع والحدود وحلقة التركيز.
//    - `aria-invalid` و`aria-describedby` مربوطان تلقائياً برسالة الخطأ.
// ============================================================================
"use client";

import { forwardRef, useId } from "react";
import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/cn";

const CONTROL =
  "w-full rounded-xl border bg-secondary/60 px-3 text-sm text-foreground outline-none transition-colors placeholder:text-foreground-muted/70 " +
  "focus:border-primary/60 focus:ring-2 focus:ring-primary/25 disabled:opacity-60";

export function Field({
  label,
  hint,
  error,
  required,
  children,
  htmlFor,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1", className)}>
      <label htmlFor={htmlFor} className="block text-[11px] font-bold text-foreground-muted">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {children}
      {error ? (
        <p id={htmlFor ? `${htmlFor}-error` : undefined} className="text-[11px] font-bold text-danger">
          {error}
        </p>
      ) : (
        hint && <p className="text-[10px] leading-relaxed text-foreground-muted">{hint}</p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...rest }, ref) {
    return (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cn(CONTROL, "h-11", invalid ? "border-danger/60" : "border-glass-border", className)}
        {...rest}
      />
    );
  },
);

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }
>(function Textarea({ className, invalid, rows = 3, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(
        CONTROL,
        "min-h-20 resize-y py-2.5 leading-relaxed",
        invalid ? "border-danger/60" : "border-glass-border",
        className,
      )}
      {...rest}
    />
  );
});

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }
>(function Select({ className, invalid, children, ...rest }, ref) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={cn(CONTROL, "h-11", invalid ? "border-danger/60" : "border-glass-border", className)}
      {...rest}
    >
      {children}
    </select>
  );
});

/** حقل نص جاهز: تسمية + إدخال مربوطان بمعرّف فريد. */
export function TextField({
  label,
  hint,
  error,
  required,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
}) {
  const id = useId();
  const inputId = rest.id || id;
  return (
    <Field label={label} hint={hint} error={error} required={required} htmlFor={inputId} className={className}>
      <Input
        id={inputId}
        invalid={Boolean(error)}
        aria-describedby={error ? `${inputId}-error` : undefined}
        {...rest}
      />
    </Field>
  );
}

/** مفتاح تشغيل موحّد (Switch) — يعمل باللمس ولوحة المفاتيح. */
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-secondary/50 px-3 py-2.5",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <span className="min-w-0">
        <span className="block text-xs font-bold text-foreground">{label}</span>
        {description && (
          <span className="mt-0.5 block text-[10px] leading-relaxed text-foreground-muted">{description}</span>
        )}
      </span>
      <span className="relative inline-flex shrink-0 items-center">
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden
          className={cn(
            "h-6 w-11 rounded-full border border-glass-border transition-colors",
            checked ? "bg-primary" : "bg-foreground/15",
          )}
        />
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute top-0.5 size-5 rounded-full bg-white shadow transition-all",
            checked ? "start-[22px]" : "start-0.5",
          )}
        />
      </span>
    </label>
  );
}
