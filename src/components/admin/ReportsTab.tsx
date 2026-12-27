// src/components/admin/ReportsTab.tsx
// تقارير يومية محفوظة (مجاميع فقط، بلا بيانات شخصية) + إعادة توليد يدوية.
"use client";

import { useEffect, useMemo, useState } from "react";
import { BarChart3, Download, Loader2, RefreshCw } from "lucide-react";
import { useToastStore } from "@/store/useToastStore";
import {
  fetchDailyReports,
  generateReport,
  rebuildReportRange,
  type DailyReport,
} from "@/lib/reports";
import { formatPrice } from "@/constants/currency";
import { downloadCsv, stampForFilename } from "@/lib/csv";

function dayLabel(key: string) {
  try {
    return new Date(`${key}T12:00:00`).toLocaleDateString("ar-EG", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  } catch {
    return key;
  }
}

function sum(reports: DailyReport[], field: keyof DailyReport) {
  return reports.reduce((acc, r) => acc + (Number(r[field]) || 0), 0);
}

export function ReportsTab() {
  const [reports, setReports] = useState<DailyReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [rangeBusy, setRangeBusy] = useState(false);
  const [rangeLog, setRangeLog] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setReports(await fetchDailyReports(31));
    } catch (e: any) {
      useToastStore.getState().error(
        e?.code === "permission-denied"
          ? "تعذّر قراءة التقارير — انشر قواعد Firestore الحديثة"
          : e?.message || "تعذّر تحميل التقارير",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const last7 = reports.slice(0, 7);
  const last30 = reports.slice(0, 30);
  const maxSales = Math.max(...last30.map((r) => r.grossSales || 0), 1);

  const totals = useMemo(
    () => ({
      orders: sum(last30, "ordersCount"),
      delivered: sum(last30, "deliveredCount"),
      gross: sum(last30, "grossSales"),
      commission: sum(last30, "platformCommission"),
      restaurant: sum(last30, "restaurantNet"),
      driver: sum(last30, "driverEarnings"),
      cash: sum(last30, "cashCollected"),
      short: sum(last30, "cashShortfall"),
    }),
    [last30],
  );

  const exportCsv = async () => {
    if (reports.length === 0) {
      useToastStore.getState().error("لا توجد تقارير للتصدير");
      return;
    }
    // ✅ لا يُصدَّر تقرير غير مكتمل كأنه نهائي: إما استبعاده أو إعادة بنائه
    const partial = reports.filter((r) => r.complete === false || r.final === false);
    let exportable = reports;
    if (partial.length > 0) {
      const ok = await useToastStore.getState().confirm({
        title: "توجد تقارير غير مكتملة",
        message: `${partial.length} تقريراً لم يُقرأ كاملاً (${partial
          .slice(0, 5)
          .map((r) => r.dateKey)
          .join("، ")}${partial.length > 5 ? "…" : ""}). لن تُصدَّر هذه الأيام. أعد بناءها من الأزرار أعلاه لتظهر نهائية.`,
        confirmText: "تصدير المكتملة فقط",
        danger: true,
      });
      if (!ok) return;
      exportable = reports.filter((r) => r.complete !== false && r.final !== false);
      if (exportable.length === 0) {
        useToastStore.getState().error("لا يوجد تقرير مكتمل للتصدير — أعد البناء أولاً");
        return;
      }
    }
    const rows: (string | number)[][] = [
      [
        "التاريخ", "طلبات", "مسلّم", "ملغي", "مرفوض", "نشط", "GMV",
        "صافي الطعام", "توصيل", "خصومات", "عمولة المنصة", "صافي المطاعم",
        "أرباح المناديب", "كاش محصّل", "كاش مستحق للإدارة", "نقص كاش", "مكتمل",
      ],
      ...exportable.map((r) => [
        r.dateKey,
        r.ordersCount,
        r.deliveredCount,
        r.cancelledCount,
        r.rejectedCount || 0,
        r.activeCount,
        r.grossSales || 0,
        r.foodNet || 0,
        r.deliveryFees || 0,
        r.discounts || 0,
        r.platformCommission || 0,
        r.restaurantNet || 0,
        r.driverEarnings || 0,
        r.cashCollected || 0,
        r.cashDueToAdmin || 0,
        r.cashShortfall || 0,
        r.complete === false ? "لا" : "نعم",
      ]),
    ];
    downloadCsv(
      `daghri-daily-reports-${exportable.length === reports.length ? "final" : "final-only"}-${stampForFilename()}.csv`,
      rows,
    );
  };

  const generate = async () => {
    setBusy(true);
    try {
      // التقرير الأصلي غالباً نهائي: نطلب تأكيداً صريحاً قبل الكتابة فوقه
      const ok = await useToastStore.getState().confirm({
        title: "إعادة بناء تقرير الأمس؟",
        message:
          "سيُعاد احتساب تقرير الأمس من الطلبات المسلَّمة فعلياً (حسب deliveredAt بتوقيت فلسطين). الأرقام القديمة تُستبدل، ولا تُحذف أي طلبات أو حركات مالية.",
        confirmText: "إعادة البناء",
      });
      if (!ok) return;
      const res = await generateReport(undefined, { force: true });
      useToastStore.getState().success(
        res.report.final === false
          ? `تم بناء ${res.report.dateKey} — لكنه غير مكتمل (تجاوز حدود المعالجة)`
          : `تم إعادة بناء تقرير ${res.report.dateKey} (نهائي)`,
      );
      await load();
    } catch (e: any) {
      useToastStore.getState().error(e?.message || "تعذّر توليد التقرير");
    } finally {
      setBusy(false);
    }
  };

  const rebuildRange = async () => {
    if (!rangeFrom || !rangeTo) {
      useToastStore.getState().error("حدد تاريخ البداية والنهاية");
      return;
    }
    if (rangeFrom > rangeTo) {
      useToastStore.getState().error("تاريخ البداية بعد النهاية");
      return;
    }
    const todayKey = new Date().toLocaleDateString("en-CA");
    if (rangeTo > todayKey) {
      useToastStore.getState().error("لا يمكن بناء تقارير مستقبلية");
      return;
    }
    const ok = await useToastStore.getState().confirm({
      title: "إعادة بناء تقارير النطاق؟",
      message: `سيُعاد حساب كل يوم من ${rangeFrom} إلى ${rangeTo} (بحد أقصى 31 يوماً في المرة). التقارير النهائية تُبنى من جديد لكن لا تُحذف أي بيانات تاريخية.`,
      confirmText: "بدء إعادة البناء",
    });
    if (!ok) return;
    setRangeBusy(true);
    setRangeLog(null);
    let cursor: string | null = rangeFrom;
    let rebuilt = 0;
    let partial = 0;
    let failed = 0;
    let skipped = 0;
    try {
      for (let guard = 0; cursor && guard < 12; guard += 1) {
        const res = await rebuildReportRange({ from: cursor, to: rangeTo, force: true });
        rebuilt += res.rebuilt;
        partial += res.partial;
        failed += res.failed;
        skipped += res.skipped;
        setRangeLog(
          `أُعيد بناء ${rebuilt} يوم · جزئية ${partial} · فشل ${failed} · متخطّى ${skipped}`,
        );
        cursor = res.stoppedEarly ? res.nextDate : null;
      }
      useToastStore.getState().success(
        `اكتملت إعادة البناء: ${rebuilt} يوماً${partial ? `، منها ${partial} غير مكتمل` : ""}${failed ? `، ${failed} فشل` : ""}`,
      );
      await load();
    } catch (e: any) {
      useToastStore.getState().error(e?.message || "فشلت إعادة بناء النطاق");
    } finally {
      setRangeBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold">
            <BarChart3 className="size-5 text-primary" /> التقارير اليومية
          </h2>
          <p className="mt-1 text-xs text-foreground-muted">
            تُبنى تلقائياً 00:10 بتوقيت فلسطين — مجاميع فقط، بلا أسماء أو هواتف.
          </p>
        </div>
        <div className="flex gap-2">
        <button
          type="button"
          onClick={exportCsv}
          disabled={loading || reports.length === 0}
          className="flex items-center gap-2 rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-xs font-bold text-foreground disabled:opacity-50"
          title="تصدير التقارير المعروضة إلى CSV (متوافق مع Excel)"
        >
          <Download className="size-4" /> CSV
        </button>
        <button
          type="button"
          onClick={generate}
          disabled={busy}
          className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          توليد تقرير الأمس
        </button>
        </div>
      </div>

      <div className="glass flex flex-wrap items-end gap-2 rounded-2xl p-3">
        <div>
          <label className="block text-[10px] font-bold text-foreground-muted" htmlFor="range-from">
            من تاريخ
          </label>
          <input
            id="range-from"
            type="date"
            value={rangeFrom}
            max={rangeTo || undefined}
            onChange={(e) => setRangeFrom(e.target.value)}
            className="mt-1 rounded-lg border border-glass-border bg-background px-2 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-foreground-muted" htmlFor="range-to">
            إلى تاريخ
          </label>
          <input
            id="range-to"
            type="date"
            value={rangeTo}
            min={rangeFrom || undefined}
            onChange={(e) => setRangeTo(e.target.value)}
            className="mt-1 rounded-lg border border-glass-border bg-background px-2 py-1.5 text-xs"
          />
        </div>
        <button
          type="button"
          onClick={() => void rebuildRange()}
          disabled={rangeBusy}
          className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-3 py-2 text-xs font-bold disabled:opacity-50"
        >
          {rangeBusy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          إعادة بناء النطاق
        </button>
        {rangeLog && (
          <span className="text-[10px] font-bold text-foreground-muted">{rangeLog}</span>
        )}
        <p className="basis-full text-[10px] leading-5 text-foreground-muted">
          إعادة البناء تحترم قفل كل يوم (لا بناء متزامن لنفس التاريخ)، وتتوقف عند مهلة
          التنفيذ وتستأنف من اليوم التالي بدل إسقاط أي يوم.
        </p>
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm text-foreground-muted">جارٍ تحميل التقارير…</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: "طلبات آخر 30 يوماً", value: totals.orders.toString() },
              { label: "المبيعات (GMV)", value: formatPrice(totals.gross) },
              { label: "عمولة المنصة", value: formatPrice(totals.commission) },
              { label: "كاش محصّل", value: formatPrice(totals.cash), hint: `نقص تحصيل ${formatPrice(totals.short)}` },
            ].map((c) => (
              <div key={c.label} className="glass rounded-2xl p-4">
                <p className="text-xs text-foreground-muted">{c.label}</p>
                <p className="mt-1 text-2xl font-extrabold text-primary">{c.value}</p>
                {c.hint && <p className="mt-1 text-[10px] text-foreground-muted">{c.hint}</p>}
              </div>
            ))}
          </div>

          <div className="grid gap-3 text-xs sm:grid-cols-3">
            <div className="glass rounded-xl p-3">
              <span className="text-foreground-muted">مستحق المطاعم: </span>
              <strong>{formatPrice(totals.restaurant)}</strong>
            </div>
            <div className="glass rounded-xl p-3">
              <span className="text-foreground-muted">أرباح المناديب: </span>
              <strong>{formatPrice(totals.driver)}</strong>
            </div>
            <div className="glass rounded-xl p-3">
              <span className="text-foreground-muted">مُسلَّم: </span>
              <strong>{totals.delivered} طلب</strong>
            </div>
          </div>

          <div className="glass rounded-2xl p-4">
            <h3 className="mb-3 text-sm font-bold">المبيعات اليومية (آخر 30 تقريراً)</h3>
            <div className="flex h-36 items-end gap-1">
              {last30
                .slice()
                .reverse()
                .map((r) => (
                  <div key={r.dateKey} className="group flex flex-1 flex-col items-center gap-1">
                    <div
                      className="w-full rounded-t bg-gradient-to-t from-primary to-primary-soft"
                      style={{
                        height: `${Math.max(2, ((r.grossSales || 0) / maxSales) * 100)}%`,
                      }}
                      title={`${r.dateKey}: ${formatPrice(r.grossSales || 0)}`}
                    />
                  </div>
                ))}
            </div>
            <div className="mt-2 flex justify-between text-[10px] text-foreground-muted">
              <span>{last30.length ? dayLabel(last30[last30.length - 1].dateKey) : ""}</span>
              <span>{last30.length ? dayLabel(last30[0].dateKey) : ""}</span>
            </div>
          </div>

          <div className="glass overflow-x-auto rounded-2xl">
            <table className="w-full min-w-[640px] text-right text-xs">
              <thead className="border-b border-glass-border text-foreground-muted">
                <tr>
                  <th className="p-3">اليوم</th>
                  <th className="p-3">طلبات</th>
                  <th className="p-3">مُسلَّم</th>
                  <th className="p-3">ملغي</th>
                  <th className="p-3">GMV</th>
                  <th className="p-3">عمولة</th>
                  <th className="p-3">مطاعم</th>
                  <th className="p-3">مناديب</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.dateKey} className="border-b border-glass-border/50 last:border-0">
                    <td className="p-3 font-bold">
                      {dayLabel(r.dateKey)}
                      {(r.complete === false || r.final === false) && (
                        <span
                          className="ms-1 rounded bg-amber-500/20 px-1 text-[9px] font-bold text-amber-500"
                          title="تجاوز حدود المعالجة — التقرير غير مكتمل ولا يُصدَّر كنهائي"
                        >
                          غير مكتمل
                        </span>
                      )}
                    </td>
                    <td className="p-3">{r.ordersCount}</td>
                    <td className="p-3 text-accent">{r.deliveredCount}</td>
                    <td className="p-3 text-danger">
                      {r.cancelledCount}
                      {(r.rejectedCount || 0) > 0 && (
                        <span className="block text-[10px] text-foreground-muted">
                          +{r.rejectedCount} مرفوض
                        </span>
                      )}
                    </td>
                    <td className="p-3 font-mono">{formatPrice(r.grossSales || 0)}</td>
                    <td className="p-3 font-mono">{formatPrice(r.platformCommission || 0)}</td>
                    <td className="p-3 font-mono">{formatPrice(r.restaurantNet || 0)}</td>
                    <td className="p-3 font-mono">{formatPrice(r.driverEarnings || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {reports.length === 0 && (
              <p className="p-8 text-center text-sm text-foreground-muted">
                لا توجد تقارير بعد — اضغط «توليد تقرير الأمس» أو انتظر التشغيل التلقائي.
              </p>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-foreground-muted">
            GMV هي قيمة الطلبات المسلّمة (حسب deliveredAt) وليست إيراد المنصة.
            إيراد المنصة هو العمولة فقط. أعداد «طلبات» محسوبة حسب تاريخ الإنشاء،
            بينما المال محسوب حسب تاريخ التسليم — لذلك قد يختلف عدّ اليوم عن ماله
            عند الطلبات العابرة لمنتصف الليل.
            {last7.length > 0 && (
              <> آخر 7 تقارير: {sum(last7, "ordersCount")} طلب، عمولة {formatPrice(sum(last7, "platformCommission"))}.</>
            )}
          </p>
        </>
      )}
    </div>
  );
}
