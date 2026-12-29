// src/components/admin/RewardsTab.tsx
// ============================================================================
// ✅ لوحة إدارة المكافآت: إحصاءات الدفتر + أعلى الأرصدة + تعديل يدوي للنقاط
//    (سبب إلزامي + سجل تدقيق على الخادم). لا تُعدَّل الأرصدة من المتصفح مباشرة.
// ============================================================================
"use client";

import { useEffect, useState } from "react";
import { Sparkles, Loader2, RefreshCw, SlidersHorizontal, UserCog, AlertCircle } from "lucide-react";
import { fetchRewardsAdminStats, adjustUserPoints, type RewardsAdminStats } from "@/lib/rewards";
import { useToastStore } from "@/store/useToastStore";

export function RewardsTab() {
  const toast = useToastStore();
  const [stats, setStats] = useState<RewardsAdminStats | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [form, setForm] = useState({ userId: "", points: "", reason: "" });
  const [busy, setBusy] = useState(false);

  const load = () => {
    setStatus("loading");
    fetchRewardsAdminStats()
      .then((res) => {
        if (res.ok) {
          setStats(res.data);
          setStatus("ready");
        } else {
          setError(res.message);
          setStatus("error");
        }
      })
      .catch(() => {
        setError("تعذّر تحميل الإحصاءات");
        setStatus("error");
      });
  };

  useEffect(() => {
    load();
  }, []);

  const submitAdjustment = async () => {
    const points = Number(form.points);
    if (!form.userId.trim() || !Number.isFinite(points) || points === 0 || form.reason.trim().length < 3) {
      toast.error("أدخل معرّف المستخدم وعدد النقاط (موجب/سالب) وسبباً واضحاً");
      return;
    }
    setBusy(true);
    const result = await adjustUserPoints(form.userId.trim(), Math.trunc(points), form.reason.trim());
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(`تم التعديل: ${result.before} → ${result.after}`);
    setForm({ userId: "", points: "", reason: "" });
    load();
  };

  if (status === "loading") {
    return (
      <div className="glass rounded-2xl p-6 text-sm text-foreground-muted">
        <Loader2 className="mb-2 size-5 animate-spin" /> جارٍ تحميل إحصاءات المكافآت…
      </div>
    );
  }

  if (status === "error" || !stats) {
    return (
      <div className="glass rounded-2xl p-6">
        <p className="flex items-center gap-1.5 text-sm font-bold text-danger">
          <AlertCircle className="size-4" /> {error || "لا بيانات"}
        </p>
        <button
          type="button"
          onClick={load}
          className="mt-3 flex items-center gap-1 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white"
        >
          <RefreshCw className="size-3.5" /> إعادة المحاولة
        </button>
      </div>
    );
  }

  const cards = [
    { label: "قيود كسب", value: stats.counts.earn, tone: "text-accent" },
    { label: "عمليات استبدال", value: stats.counts.redeem, tone: "text-primary" },
    { label: "قيود انتهاء صلاحية", value: stats.counts.expire, tone: "text-foreground-muted" },
    { label: "تعديلات إدارية", value: stats.counts.adjust, tone: "text-foreground-muted" },
  ];

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Sparkles className="size-5 text-primary" /> إدارة المكافآت
        </h2>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-1 rounded-xl bg-secondary px-3 py-2 text-xs font-bold text-foreground-muted"
        >
          <RefreshCw className="size-3.5" /> تحديث
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="glass rounded-2xl p-4">
            <p className="text-[11px] font-bold text-foreground-muted">{card.label}</p>
            <p className={`mt-1 text-2xl font-extrabold tabular-nums ${card.tone}`}>{card.value}</p>
          </div>
        ))}
      </div>

      <div className="glass rounded-2xl p-4">
        <h3 className="mb-2 text-sm font-bold">أعلى الأرصدة (20)</h3>
        {stats.topAccounts.length === 0 ? (
          <p className="rounded-xl bg-secondary px-3 py-6 text-center text-xs text-foreground-muted">
            لا يوجد أي حساب مكافآت بعد — تُنشأ الحسابات تلقائياً عند أول طلب مكتمل.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="text-[10px] uppercase text-foreground-muted">
                <tr>
                  <th className="px-2 py-1.5">المستخدم</th>
                  <th className="px-2 py-1.5">الرصيد</th>
                  <th className="px-2 py-1.5">إجمالي المكتسب</th>
                  <th className="px-2 py-1.5">إجمالي المستبدل</th>
                </tr>
              </thead>
              <tbody>
                {stats.topAccounts.map((account) => (
                  <tr key={account.userId} className="border-t border-glass-border">
                    <td className="px-2 py-1.5 font-mono text-[10px]">{account.userId.slice(0, 12)}…</td>
                    <td className="px-2 py-1.5 font-bold tabular-nums">{account.points}</td>
                    <td className="px-2 py-1.5 tabular-nums text-foreground-muted">{account.lifetimeEarned}</td>
                    <td className="px-2 py-1.5 tabular-nums text-foreground-muted">{account.lifetimeRedeemed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="glass rounded-2xl p-4">
        <h3 className="mb-1 flex items-center gap-2 text-sm font-bold">
          <UserCog className="size-4 text-primary" /> تعديل رصيد يدوي
        </h3>
        <p className="mb-3 text-[11px] text-foreground-muted">
          للتسويات فقط (تعويض/تصحيح). يُسجَّل في دفتر النقاط وسجل التدقيق مع سببك.
        </p>
        <div className="grid gap-2 md:grid-cols-4">
          <input
            value={form.userId}
            onChange={(e) => setForm({ ...form, userId: e.target.value })}
            placeholder="معرّف المستخدم (uid)"
            className="rounded-xl border border-glass-border bg-secondary px-3 py-2 text-xs outline-none"
          />
          <input
            type="number"
            value={form.points}
            onChange={(e) => setForm({ ...form, points: e.target.value })}
            placeholder="النقاط (+/-)"
            className="rounded-xl border border-glass-border bg-secondary px-3 py-2 text-xs outline-none"
          />
          <input
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            placeholder="السبب (إلزامي)"
            className="rounded-xl border border-glass-border bg-secondary px-3 py-2 text-xs outline-none"
          />
          <button
            type="button"
            onClick={submitAdjustment}
            disabled={busy}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <SlidersHorizontal className="size-3.5" />}
            تنفيذ
          </button>
        </div>
      </div>

      <p className="rounded-xl bg-secondary/60 px-3 py-2 text-[10px] leading-relaxed text-foreground-muted">
        إعدادات البرنامج (نقاط لكل شيكل، قيمة النقطة، السقوف، الحملات، الاستثناءات) في تبويب
        «خصائص المنصة». جميع الحسابات تُنفَّذ على الخادم داخل معاملات مع منع التكرار.
      </p>
    </div>
  );
}
