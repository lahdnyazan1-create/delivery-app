// src/components/cart/TipSelector.tsx
// ============================================================================
// ✅ إكرامية نقدية للمندوب (اختيارية): بلا / مبالغ مقترحة / مبلغ مخصص.
//    • تُحصَّل نقداً للمندوب ولا تدخل إيراد المنصة ولا العمولة ولا المحافظ.
//    • لا تظهر أبداً في طلبات الاستلام (لا يوجد مندوب).
//    • الحدود والمبالغ المقترحة تأتي من إعدادات المنصة.
// ============================================================================
"use client";

import { useState } from "react";
import { HandCoins } from "lucide-react";
import { formatPrice } from "@/constants/currency";
import type { FeatureSettings } from "@/lib/features";

export function TipSelector({
  features,
  value,
  onChange,
  disabled,
}: {
  features: FeatureSettings;
  value: number;
  onChange: (amount: number) => void;
  disabled?: boolean;
}) {
  const [customOpen, setCustomOpen] = useState(false);
  const [customValue, setCustomValue] = useState("");

  if (!features.tips.enabled) return null;

  const suggested = (features.tips.suggestedAmounts || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .slice(0, 4);
  const min = Math.max(0, Number(features.tips.minAmount) || 0);
  const max = Math.max(min, Number(features.tips.maxAmount) || 0);

  const commitCustom = (raw: string) => {
    setCustomValue(raw);
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onChange(0);
      return;
    }
    onChange(Math.min(max, Math.max(min, Math.round(parsed * 100) / 100)));
  };

  return (
    <div className="glass mb-4 rounded-3xl p-4" dir="rtl">
      <p className="mb-1 flex items-center gap-1.5 text-sm font-bold text-foreground">
        <HandCoins className="size-4 text-primary" /> إكرامية للمندوب (اختيارية)
      </p>
      <p className="mb-3 text-[11px] leading-relaxed text-foreground-muted">
        تُدفع نقداً للمندوب عند التسليم — لا تُضاف إلى إجمالي الطلب ولا تدخل إيراد المنصة.
      </p>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setCustomOpen(false);
            onChange(0);
          }}
          className={`no-select touch-target rounded-xl px-3 py-2 text-xs font-bold transition ${
            value === 0 ? "bg-primary text-white" : "bg-secondary text-foreground-muted"
          } ${disabled ? "opacity-50" : ""}`}
        >
          بلا إكرامية
        </button>

        {suggested.map((amount) => (
          <button
            key={amount}
            type="button"
            disabled={disabled}
            onClick={() => {
              setCustomOpen(false);
              onChange(amount);
            }}
            className={`no-select touch-target rounded-xl px-3 py-2 text-xs font-bold transition ${
              value === amount ? "bg-primary text-white" : "bg-secondary text-foreground-muted"
            } ${disabled ? "opacity-50" : ""}`}
          >
            {formatPrice(amount)}
          </button>
        ))}

        {features.tips.allowCustom && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setCustomOpen(true);
              commitCustom(customValue || String(value || ""));
            }}
            className={`no-select touch-target rounded-xl px-3 py-2 text-xs font-bold transition ${
              customOpen ? "bg-primary text-white" : "bg-secondary text-foreground-muted"
            } ${disabled ? "opacity-50" : ""}`}
          >
            مبلغ آخر
          </button>
        )}
      </div>

      {customOpen && features.tips.allowCustom && (
        <div className="mt-3">
          <input
            type="number"
            inputMode="decimal"
            min={min}
            max={max}
            step="0.5"
            value={customValue}
            onChange={(e) => commitCustom(e.target.value)}
            placeholder={`بين ${min} و ${max}`}
            className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none"
            aria-label="مبلغ الإكرامية"
          />
          <p className="mt-1 text-[10px] text-foreground-muted">
            الحد الأدنى {formatPrice(min)} والأقصى {formatPrice(max)}.
          </p>
        </div>
      )}

      {value > 0 && (
        <p className="mt-3 rounded-xl bg-accent/10 px-3 py-2 text-[11px] font-bold text-accent">
          إكرامية {formatPrice(value)} — تُدفع نقداً للمندوب، ويؤكد استلامها من حسابه.
        </p>
      )}
    </div>
  );
}
