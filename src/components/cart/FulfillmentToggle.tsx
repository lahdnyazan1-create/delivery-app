// src/components/cart/FulfillmentToggle.tsx
// ============================================================================
// ✅ اختيار وضع التسليم: توصيل أو استلام من المطعم.
//    يظهر فقط إذا كانت ميزة الاستلام مفعّلة لهذا المطعم من إعدادات المنصة.
// ============================================================================
"use client";

import { Bike, ShoppingBag, Store } from "lucide-react";
import { formatPrice } from "@/constants/currency";
import type { FeatureSettings } from "@/lib/features";
import { pickupAllowedFor } from "@/lib/features";

export function FulfillmentToggle({
  features,
  restaurantId,
  restaurantName,
  value,
  onChange,
  subTotal,
}: {
  features: FeatureSettings;
  restaurantId: string | null;
  restaurantName?: string;
  value: "delivery" | "pickup";
  onChange: (mode: "delivery" | "pickup") => void;
  subTotal: number;
}) {
  if (!pickupAllowedFor(features, restaurantId)) return null;

  const belowMin = subTotal < (Number(features.pickup.minOrder) || 0);

  return (
    <div className="glass mb-4 rounded-3xl p-3" dir="rtl">
      <p className="mb-2 px-1 text-xs font-bold text-foreground-muted">طريقة استلام الطلب</p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="طريقة استلام الطلب">
        <button
          type="button"
          role="radio"
          aria-checked={value === "delivery"}
          onClick={() => onChange("delivery")}
          className={`no-select touch-target flex flex-col items-start gap-1 rounded-2xl border px-3 py-3 text-right transition ${
            value === "delivery"
              ? "border-primary bg-primary/15 text-primary"
              : "border-glass-border bg-secondary text-foreground-muted"
          }`}
        >
          <span className="flex items-center gap-1.5 text-sm font-extrabold">
            <Bike className="size-4" /> توصيل
          </span>
          <span className="text-[11px] font-normal">إلى عنوانك مع مندوب</span>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={value === "pickup"}
          disabled={belowMin}
          onClick={() => onChange("pickup")}
          className={`no-select touch-target flex flex-col items-start gap-1 rounded-2xl border px-3 py-3 text-right transition ${
            value === "pickup"
              ? "border-primary bg-primary/15 text-primary"
              : "border-glass-border bg-secondary text-foreground-muted"
          } ${belowMin ? "opacity-50" : ""}`}
        >
          <span className="flex items-center gap-1.5 text-sm font-extrabold">
            <Store className="size-4" /> استلام
          </span>
          <span className="text-[11px] font-normal">
            {Number(features.pickup.fee) > 0
              ? `من ${restaurantName || "المطعم"} — رسم ${formatPrice(features.pickup.fee)}`
              : `من ${restaurantName || "المطعم"} بلا رسم توصيل`}
          </span>
        </button>
      </div>

      {belowMin && (
        <p className="mt-2 rounded-xl bg-amber-400/10 px-3 py-2 text-[11px] font-semibold text-amber-400">
          الحد الأدنى لطلبات الاستلام {formatPrice(Number(features.pickup.minOrder) || 0)} — أضف أصنافاً أكثر.
        </p>
      )}

      {value === "pickup" && (
        <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-accent/10 px-3 py-2 text-[11px] font-semibold text-accent">
          <ShoppingBag className="mt-0.5 size-3.5 shrink-0" />
          ستستلم الطلب من المطعم بنفسك — لا يوجد مندوب ولا رسم توصيل، وتُمنح النقاط عند تأكيد الاستلام.
        </p>
      )}
    </div>
  );
}
