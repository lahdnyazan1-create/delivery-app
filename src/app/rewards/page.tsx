// src/app/rewards/page.tsx
// ============================================================================
// ✅ صفحة المكافآت للعميل: الرصيد، التقدم نحو المكافآت، الحملات، وسجل الحركات.
//    كل الأرقام تأتي من الخادم (getRewardsOverview) — لا حساب على العميل.
//    لا شيء يُعرض إذا كانت الميزة معطّلة من الإدارة (حالة تعطيل لطيفة).
// ============================================================================
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Sparkles, Gift, TrendingUp, Clock, RefreshCw, ChevronLeft, Info, Trophy,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAppStore } from "@/store/useAppStore";
import { formatPrice } from "@/constants/currency";
import { fetchRewardsOverview, type RewardsOverview, type RewardsLedgerEntry } from "@/lib/rewards";

const TYPE_LABEL: Record<RewardsLedgerEntry["type"], string> = {
  EARN: "نقاط طلب",
  BONUS: "مكافأة",
  REDEEM: "استبدال",
  REFUND: "استرجاع",
  EXPIRE: "انتهاء صلاحية",
  ADJUSTMENT: "تعديل إداري",
  REVERSAL: "قيد عكسي",
};

function formatDate(ms: number | null): string {
  if (!ms) return "—";
  try {
    return new Intl.DateTimeFormat("ar", { dateStyle: "medium" }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleDateString();
  }
}

export default function RewardsPage() {
  const { user } = useAppStore();
  const [data, setData] = useState<RewardsOverview | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");

  const load = () => {
    setStatus("loading");
    fetchRewardsOverview()
      .then((res) => {
        if (res.ok) {
          setData(res.data);
          setStatus("ready");
        } else {
          setMessage(res.message);
          setStatus("error");
        }
      })
      .catch(() => {
        setMessage("تعذّر الاتصال بالخادم");
        setStatus("error");
      });
  };

  useEffect(() => {
    if (!user) {
      setStatus("ready");
      return;
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  return (
    <AppShell>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-foreground">
          <Sparkles className="size-6 text-primary" /> {data?.programName || "المكافآت"}
        </h1>
        {status === "ready" && user && (
          <button
            type="button"
            onClick={load}
            className="no-select touch-target flex items-center gap-1 rounded-xl bg-secondary px-3 py-2 text-xs font-bold text-foreground-muted"
            aria-label="تحديث"
          >
            <RefreshCw className="size-3.5" /> تحديث
          </button>
        )}
      </div>

      {!user ? (
        <div className="glass rounded-3xl px-5 py-10 text-center">
          <p className="mb-1 text-base font-bold">سجّل الدخول لعرض نقاطك</p>
          <p className="mb-4 text-sm text-foreground-muted">نقاطك محفوظة بحسابك.</p>
          <Link
            href="/login?next=/rewards"
            className="no-select touch-target inline-flex rounded-2xl bg-primary px-5 py-3 text-sm font-bold text-white"
          >
            تسجيل الدخول
          </Link>
        </div>
      ) : status === "loading" ? (
        <div className="space-y-3" aria-busy="true">
          <div className="glass h-28 animate-pulse rounded-3xl" />
          <div className="glass h-20 animate-pulse rounded-3xl" />
          <div className="glass h-20 animate-pulse rounded-3xl" />
        </div>
      ) : status === "error" ? (
        <div className="glass rounded-3xl px-5 py-8 text-center">
          <p className="text-sm font-bold text-danger">{message || "تعذّر تحميل البيانات"}</p>
          <button
            type="button"
            onClick={load}
            className="no-select touch-target mt-3 rounded-2xl bg-primary px-4 py-2.5 text-sm font-bold text-white"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : !data ? null : !data.enabled ? (
        <div className="glass rounded-3xl px-5 py-10 text-center">
          <Info className="mx-auto mb-2 size-6 text-foreground-muted" />
          <p className="text-sm font-bold">برنامج النقاط غير متاح حالياً</p>
          <p className="mt-1 text-sm text-foreground-muted">
            أوقفت الإدارة البرنامج مؤقتاً. نقاطك السابقة محفوظة ولا تُفقد.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* الرصيد */}
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary to-[#ff9b4a] p-5 text-white shadow-[0_12px_40px_rgb(244_89_62_/_0.35)]">
            <p className="text-xs font-bold opacity-90">رصيدك الحالي</p>
            <p className="mt-1 text-4xl font-extrabold tabular-nums">{data.pointsBalance}</p>
            <p className="mt-1 text-sm font-semibold opacity-90">
              نقطة ≈ {formatPrice(data.estimatedValue)} قابلة للاستبدال
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold">
              <span className="rounded-full bg-white/20 px-2.5 py-1">
                كسبت {data.lifetimeEarned} نقطة
              </span>
              <span className="rounded-full bg-white/20 px-2.5 py-1">
                استبدلت {data.lifetimeRedeemed} نقطة
              </span>
              <span className="rounded-full bg-white/20 px-2.5 py-1">
                {data.pointsPerCurrency} نقطة لكل {formatPrice(1)}
              </span>
            </div>
          </div>

          {/* التقدم */}
          <div className="glass rounded-3xl p-4">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
              <TrendingUp className="size-4 text-primary" /> تقدّمك
            </p>
            <div className="mb-3">
              <div className="mb-1 flex justify-between text-[11px] font-bold text-foreground-muted">
                <span>سلسلة {data.progress.streakCount} طلبات متتالية</span>
                <span>
                  الحالية {data.progress.currentStreak ?? 0} — تبقّى {data.progress.remainingToStreak}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-foreground/10">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{
                    width: `${Math.min(100, data.progress.streakCount > 0
                      ? ((data.progress.streakCount - data.progress.remainingToStreak) / data.progress.streakCount) * 100
                      : 0)}%`,
                  }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-foreground-muted">
                تُحتسب الطلبات متتالية إذا لم يفصل بينها أكثر من{" "}
                {data.progress.streakWindowDays ?? 7} أيام. عند إكمال السلسلة تحصل على{" "}
                {data.progress.streakBonus} نقطة إضافية.
              </p>
            </div>
            {data.progress.firstOrderBonus > 0 && (
              <p className="flex items-center gap-1.5 rounded-xl bg-accent/10 px-3 py-2 text-[11px] font-bold text-accent">
                <Gift className="size-3.5" /> أول طلب مكتمل يمنحك {data.progress.firstOrderBonus} نقطة ترحيبية.
              </p>
            )}
          </div>

          {/* الحملات */}
          {data.campaigns.length > 0 && (
            <div className="glass rounded-3xl p-4">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
                <Trophy className="size-4 text-primary" /> حملات نشطة
              </p>
              <ul className="space-y-2">
                {data.campaigns.map((campaign) => (
                  <li key={campaign.id} className="rounded-xl bg-secondary px-3 py-2 text-xs">
                    <p className="font-bold">{campaign.name}</p>
                    <p className="text-foreground-muted">
                      نقاط مضاعفة ×{campaign.multiplier}
                      {campaign.endAt ? ` — حتى ${formatDate(campaign.endAt)}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* كيف تكسب */}
          <div className="glass rounded-3xl p-4 text-xs leading-relaxed text-foreground-muted">
            <p className="mb-1 text-sm font-bold text-foreground">كيف تكسب النقاط؟</p>
            <ul className="list-inside list-disc space-y-1">
              <li>{data.pointsPerCurrency} نقطة لكل {formatPrice(1)} من قيمة الطعام بعد الخصم.</li>
              <li>الحد الأدنى لقيمة الطلب المؤهل: {formatPrice(data.minOrderForPoints)}.</li>
              <li>النقاط تُمنح بعد اكتمال الطلب فعلياً (تسليم أو تأكيد استلام) فقط.</li>
              <li>{data.allowPickupEarn ? "طلبات الاستلام من المطعم تحتسب نقاطاً أيضاً." : "طلبات الاستلام غير مؤهلة حالياً."}</li>
              <li>
                الحد الأدنى للاستبدال {data.minRedeemPoints} نقطة، وتنتهي صلاحية النقاط بعد{" "}
                {data.pointsExpiryDays} يوماً من كسبها.
              </li>
            </ul>
          </div>

          {/* السجل */}
          <div className="glass rounded-3xl p-4">
            <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
              <Clock className="size-4 text-primary" /> آخر الحركات
            </p>
            {data.ledger.length === 0 ? (
              <p className="rounded-xl bg-secondary px-3 py-6 text-center text-xs text-foreground-muted">
                لا توجد حركات بعد — اطلب الآن لتبدأ جمع النقاط.
              </p>
            ) : (
              <ul className="divide-y divide-glass-border">
                {data.ledger.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-foreground">
                        {entry.reason || TYPE_LABEL[entry.type]}
                      </p>
                      <p className="text-[10px] text-foreground-muted">
                        {TYPE_LABEL[entry.type]} · {formatDate(entry.at)}
                        {entry.expiresAt && entry.type === "EARN" && !entry.expired
                          ? ` · تنتهي ${formatDate(entry.expiresAt)}`
                          : ""}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-sm font-extrabold tabular-nums ${
                        entry.points >= 0 ? "text-accent" : "text-danger"
                      }`}
                    >
                      {entry.points >= 0 ? "+" : ""}{entry.points}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <Link
            href="/"
            className="no-select touch-target flex items-center justify-center gap-1 rounded-2xl bg-primary px-5 py-3 text-sm font-bold text-white"
          >
            اطلب واجمع المزيد <ChevronLeft className="size-4" />
          </Link>
        </div>
      )}
    </AppShell>
  );
}
