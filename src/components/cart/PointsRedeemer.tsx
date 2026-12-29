// src/components/cart/PointsRedeemer.tsx
// ============================================================================
// ✅ استبدال نقاط الولاء داخل السلة.
//    الرصيد يُقرأ من getRewardsOverview، والسقوف من إعدادات الميزات،
//    والقيمة النهائية يفرضها الخادم داخل معاملة placeOrder.
// ============================================================================
"use client";

import { useEffect, useMemo, useState } from "react";
import { Sparkles, Loader2, Info } from "lucide-react";
import { formatPrice } from "@/constants/currency";
import { maxRedeemablePoints, pointsToCurrency, type FeatureSettings } from "@/lib/features";
import { fetchRewardsOverview } from "@/lib/rewards";

export function PointsRedeemer({
  features,
  isAuthenticated,
  foodValue,
  value,
  onChange,
}: {
  features: FeatureSettings;
  isAuthenticated: boolean;
  foodValue: number;
  value: number;
  onChange: (points: number) => void;
}) {
  const [balance, setBalance] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "ready">("idle");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!features.rewards.enabled || !isAuthenticated) return;
    let alive = true;
    setStatus("loading");
    fetchRewardsOverview()
      .then((res) => {
        if (!alive) return;
        if (res.ok) {
          setBalance(res.data.pointsBalance);
          setStatus("ready");
        } else {
          setStatus("error");
          setMessage(res.message);
        }
      })
      .catch(() => alive && setStatus("error"));
    return () => {
      alive = false;
    };
  }, [features.rewards.enabled, isAuthenticated]);

  const maxPoints = useMemo(
    () => maxRedeemablePoints({ balance: balance ?? 0, foodValue, features }),
    [balance, foodValue, features],
  );

  // ✅ لو تغيّرت السلة وتقلّص الحد المسموح، نصحّح القيمة بدل إرسال طلب يرفضه الخادم
  useEffect(() => {
    if (value > maxPoints) onChange(maxPoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxPoints]);

  if (!features.rewards.enabled || !isAuthenticated) return null;

  if (status === "loading" || status === "idle") {
    return (
      <div className="glass mb-4 flex items-center gap-2 rounded-3xl px-4 py-3 text-xs text-foreground-muted">
        <Loader2 className="size-4 animate-spin" /> جارٍ تحميل رصيد نقاطك…
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="glass mb-4 rounded-3xl px-4 py-3 text-xs text-foreground-muted">
        تعذّر تحميل النقاط حالياً{message ? ` — ${message}` : ""}. يمكنك المتابعة بدونه.
      </div>
    );
  }

  if (!balance || balance < features.rewards.minRedeemPoints) {
    return (
      <div className="glass mb-4 flex items-start gap-2 rounded-3xl px-4 py-3 text-xs text-foreground-muted">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          رصيدك {balance ?? 0} نقطة — الحد الأدنى للاستبدال {features.rewards.minRedeemPoints} نقطة.
          اجمع المزيد مع كل طلب مكتمل.
        </span>
      </div>
    );
  }

  const canUse = maxPoints >= features.rewards.minRedeemPoints;
  const discount = pointsToCurrency(value, features);

  return (
    <div className="glass mb-4 rounded-3xl p-4" dir="rtl">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-bold text-foreground">
          <Sparkles className="size-4 text-primary" /> {features.rewards.programName}
        </p>
        <span className="text-[11px] font-bold text-foreground-muted">رصيدك {balance} نقطة</span>
      </div>

      {!canUse ? (
        <p className="rounded-xl bg-secondary px-3 py-2 text-[11px] text-foreground-muted">
          قيمة هذا الطلب لا تسمح باستخدام النقاط (الحد الأدنى للاستبدال{" "}
          {features.rewards.minRedeemPoints} نقطة وبحد أقصى{" "}
          {features.rewards.maxRedeemPercentOfOrder}% من قيمة الطعام).
        </p>
      ) : (
        <>
          <label className="mb-1 flex items-center justify-between text-[11px] font-bold text-foreground-muted">
            <span>استخدم نقاطاً</span>
            <span>حتى {maxPoints} نقطة ≈ {formatPrice(pointsToCurrency(maxPoints, features))}</span>
          </label>
          <input
            type="range"
            min={0}
            max={maxPoints}
            step={10}
            value={Math.min(value, maxPoints)}
            onChange={(e) => onChange(Number(e.target.value) || 0)}
            className="w-full accent-[rgb(244_89_62)]"
            aria-label="عدد النقاط المستخدمة"
          />
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="font-bold text-foreground">{value} نقطة</span>
            <span className="font-bold text-accent">-{formatPrice(discount)}</span>
          </div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => onChange(maxPoints)}
              className="no-select touch-target rounded-xl bg-primary/15 px-3 py-2 text-[11px] font-bold text-primary"
            >
              استخدم الحد الأقصى
            </button>
            {value > 0 && (
              <button
                type="button"
                onClick={() => onChange(0)}
                className="no-select touch-target rounded-xl bg-foreground/10 px-3 py-2 text-[11px] font-bold text-foreground-muted"
              >
                إلغاء
              </button>
            )}
          </div>
          <p className="mt-2 flex items-start gap-1 text-[10px] text-foreground-muted">
            <Info className="mt-0.5 size-3 shrink-0" />
            يُخصم الرصيد ويُحتسب المبلغ نهائياً على الخادم — القيمة المعروضة تقديرية.
          </p>
        </>
      )}
    </div>
  );
}
