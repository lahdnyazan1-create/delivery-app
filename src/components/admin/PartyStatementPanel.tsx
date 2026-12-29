"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Download, FileText, Loader2, Scale, ShieldAlert } from "lucide-react";
import { collection, getDocs, limit as queryLimit, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { formatPrice } from "@/constants/currency";
import { useToastStore } from "@/store/useToastStore";
import {
  getPartyStatement,
  postLedgerCorrection,
  setPayableDispute,
  type LedgerPartyKind,
  type PartyStatement,
  type PartyStatementEntry,
} from "@/lib/ledger";

interface PartyOption {
  id: string;
  name: string;
}

const PARTY_LABELS: Record<LedgerPartyKind, string> = {
  restaurant: "مطعم",
  courier: "مندوب",
  platform: "المنصة",
};

const ENTRY_LABELS: Record<string, string> = {
  restaurant_payable: "مستحق مطعم",
  courier_earning: "أجرة مندوب",
  platform_commission: "عمولة المنصة",
  cod_collected: "كاش محصَّل",
  driver_cash_settlement: "تسوية كاش مندوب",
  restaurant_payout: "صرف مستحقات مطعم",
  correction: "قيد تصحيحي",
};

function daysAgoIso(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function toMillis(value: string, endOfDay = false) {
  const ms = new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}`).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

function csvCell(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function PartyStatementPanel({ canCorrect = true }: { canCorrect?: boolean }) {
  const [partyKind, setPartyKind] = useState<LedgerPartyKind>("restaurant");
  const [partyId, setPartyId] = useState("");
  const [restaurants, setRestaurants] = useState<PartyOption[]>([]);
  const [couriers, setCouriers] = useState<PartyOption[]>([]);
  const [from, setFrom] = useState(daysAgoIso(30));
  const [to, setTo] = useState(todayIso());
  const [statement, setStatement] = useState<PartyStatement | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [correction, setCorrection] = useState<{ entry: PartyStatementEntry; amount: string; reason: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [disputeDraft, setDisputeDraft] = useState<{ entry: PartyStatementEntry; reason: string } | null>(null);

  // ✅ قوائم الأطراف تُقرأ مرة واحدة من مجموعات الإدارة
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [restSnap, courierSnap] = await Promise.all([
          getDocs(query(collection(db, "restaurants"), queryLimit(200))),
          getDocs(
            query(collection(db, "users"), where("role", "==", "courier"), queryLimit(200)),
          ),
        ]);
        if (!active) return;
        setRestaurants(
          restSnap.docs.map((d) => ({
            id: d.id,
            name: String(d.data().name || d.id),
          })),
        );
        setCouriers(
          courierSnap.docs.map((d) => ({
            id: d.id,
            name: String(d.data().displayName || d.data().name || d.id),
          })),
        );
      } catch {
        // القوائم مساعدة فقط — الكشف يعمل بمعرّف مكتوب يدوياً أيضاً
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const options = useMemo(() => {
    if (partyKind === "platform") return [{ id: "platform", name: "المنصة" }];
    return partyKind === "restaurant" ? restaurants : couriers;
  }, [partyKind, restaurants, couriers]);

  const load = useCallback(
    async (cursor?: string) => {
      const targetId = partyKind === "platform" ? "platform" : partyId;
      if (!targetId) {
        setError("اختر الطرف أولاً");
        return;
      }
      setLoading(true);
      setError(null);
      const res = await getPartyStatement({
        partyKind,
        partyId: targetId,
        from: toMillis(from),
        to: toMillis(to, true),
        limit: 100,
        cursor,
      });
      setLoading(false);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setStatement((prev) =>
        cursor && prev
          ? {
              ...res.statement,
              entries: [...prev.entries, ...res.statement.entries],
              summary: {
                ...res.statement.summary,
                credit: prev.summary.credit + res.statement.summary.credit,
                debit: prev.summary.debit + res.statement.summary.debit,
                corrections: prev.summary.corrections + res.statement.summary.corrections,
                net: prev.summary.corrections + res.statement.summary.corrections + prev.summary.credit + res.statement.summary.credit - prev.summary.debit - res.statement.summary.debit,
                pageCount: prev.summary.pageCount + res.statement.summary.pageCount,
              },
            }
          : res.statement,
      );
    },
    [partyKind, partyId, from, to],
  );

  useEffect(() => {
    setStatement(null);
    setError(null);
  }, [partyKind, partyId, from, to]);

  const exportCsv = () => {
    if (!statement) return;
    const header = [
      "entryId",
      "type",
      "orderId",
      "credit",
      "debit",
      "amount",
      "corrects",
      "reason",
      "createdAt",
    ];
    const rows = statement.entries.map((e) =>
      [
        e.entryId,
        e.type,
        e.orderId || "",
        e.credit,
        e.debit,
        e.amount,
        e.corrects || "",
        e.reason || "",
        e.createdAt ? new Date(e.createdAt).toISOString() : "",
      ]
        .map(csvCell)
        .join(","),
    );
    const csv = `\uFEFF${header.map(csvCell).join(",")}\n${rows.join("\n")}\n`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `statement-${statement.partyKind}-${statement.partyId}-${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    useToastStore.getState().success("تم تصدير الكشف CSV");
  };

  const submitCorrection = async () => {
    if (!correction) return;
    const amount = Number(correction.amount);
    if (!Number.isFinite(amount) || amount === 0) {
      useToastStore.getState().error("أدخل مبلغاً غير صفري (سالب لخصم، موجب لإضافة)");
      return;
    }
    if (correction.reason.trim().length < 10) {
      useToastStore.getState().error("السبب مطلوب (10 أحرف على الأقل)");
      return;
    }
    setBusyId(correction.entry.entryId);
    const res = await postLedgerCorrection({
      originalEntryId: correction.entry.entryId,
      amount,
      reason: correction.reason.trim(),
      operationKey: `ui_${correction.entry.entryId}_${Date.now()}`,
    });
    setBusyId(null);
    if (!res.ok) {
      useToastStore.getState().error(res.message);
      return;
    }
    useToastStore.getState().success(
      res.duplicate
        ? "هذا القيد التصحيحي مسجّل مسبقاً"
        : `تم تسجيل القيد التصحيحي · الرصيد بعد التصحيح ${formatPrice(res.balanceAfter ?? 0)}`,
    );
    setCorrection(null);
    void load();
  };

  const submitDispute = async () => {
    if (!disputeDraft) return;
    const reason = disputeDraft.reason.trim();
    if (reason.length < 5) {
      useToastStore.getState().error("سبب النزاع مطلوب (5 أحرف على الأقل)");
      return;
    }
    setBusyId(disputeDraft.entry.entryId);
    const res = await setPayableDispute({
      entryId: disputeDraft.entry.entryId,
      action: "open",
      reason,
    });
    setBusyId(null);
    if (!res.ok) {
      useToastStore.getState().error(res.message);
      return;
    }
    useToastStore.getState().success("تم فتح النزاع — لن يتغيّر أي مبلغ");
    setDisputeDraft(null);
    void load();
  };

  const resolveDispute = async (
    entry: PartyStatementEntry,
    resolution: "accepted" | "rejected",
  ) => {
    setBusyId(entry.entryId);
    const res = await setPayableDispute({ entryId: entry.entryId, action: "resolve", resolution });
    setBusyId(null);
    if (!res.ok) {
      useToastStore.getState().error(res.message);
      return;
    }
    useToastStore.getState().success("تم حفظ قرار النزاع");
    void load();
  };

  const balanceRows = statement
    ? Object.entries(statement.balance).map(([key, value]) => ({
        label:
          key === "pendingBalance"
            ? "رصيد مستحق (غير مصروف)"
            : key === "lifetimeEarned"
              ? "إجمالي المستحقات المتراكمة"
              : key === "cashDueToAdmin"
                ? "كاش مستحق للمنصة"
                : key === "totalEarnings"
                  ? "إجمالي أجور المندوب"
                  : key === "commissionRevenue"
                    ? "إيراد العمولات (منصة)"
                    : key === "ordersCount"
                      ? "عدد الطلبات المالية"
                      : key,
        value,
      }))
    : [];

  return (
    <section className="glass rounded-2xl p-5" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <FileText className="size-4 text-primary" /> كشف حساب وقيد تصحيحي
          </h3>
          <p className="mt-1 max-w-2xl text-[11px] leading-5 text-foreground-muted">
            كل رقم هنا مقروء من الدفتر المركزي (append-only). لا يمكن تعديل قيد أو حذفه —
            التصحيح يُسجَّل كقيد جديد مرتبط بالأصل بسبب موثّق، ويُحدَّث الرصيد في نفس المعاملة.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={!statement || statement.entries.length === 0}
            className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-2.5 py-1 text-[11px] font-bold text-foreground disabled:opacity-50"
          >
            <Download className="size-3.5" /> تصدير CSV
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <label className="text-[10px] font-bold text-foreground-muted">
          نوع الطرف
          <select
            value={partyKind}
            onChange={(e) => {
              setPartyKind(e.target.value as LedgerPartyKind);
              setPartyId("");
            }}
            className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1.5 text-[11px] text-foreground"
          >
            {(Object.keys(PARTY_LABELS) as LedgerPartyKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {PARTY_LABELS[kind]}
              </option>
            ))}
          </select>
        </label>

        {partyKind !== "platform" && (
          <label className="text-[10px] font-bold text-foreground-muted">
            الطرف
            <select
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1.5 text-[11px] text-foreground"
            >
              <option value="">— اختر —</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="text-[10px] font-bold text-foreground-muted">
          من
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => setFrom(e.target.value)}
            className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
        <label className="text-[10px] font-bold text-foreground-muted">
          إلى
          <input
            type="date"
            value={to}
            min={from}
            max={todayIso()}
            onChange={(e) => setTo(e.target.value)}
            className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || (partyKind !== "platform" && !partyId)}
            className="w-full rounded-lg bg-primary px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
          >
            {loading ? "جارٍ التحميل…" : "عرض الكشف"}
          </button>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-[11px] font-bold text-danger">{error}</p>
      )}

      {statement && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["إجمالي الدائن", statement.summary.credit],
              ["إجمالي المدين", statement.summary.debit],
              ["تصحيحات", statement.summary.corrections],
              ["الصافي", statement.summary.net],
              ["عدد القيود", statement.summary.pageCount],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl bg-secondary p-3">
                <p className="text-[10px] font-bold text-foreground-muted">{label}</p>
                <p className="mt-1 text-sm font-extrabold text-primary">
                  {label === "عدد القيود" ? Number(value) : formatPrice(Number(value) || 0)}
                </p>
              </div>
            ))}
            {balanceRows.map((row) => (
              <div key={row.label} className="rounded-xl bg-secondary p-3">
                <p className="text-[10px] font-bold text-foreground-muted">{row.label}</p>
                <p className="mt-1 text-sm font-extrabold text-success">
                  {row.label === "عدد الطلبات المالية" ? row.value : formatPrice(row.value)}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-right text-[10px]">
              <thead className="text-foreground-muted">
                <tr className="border-b border-glass-border">
                  <th className="p-2">النوع</th>
                  <th className="p-2">الطلب</th>
                  <th className="p-2">دائن</th>
                  <th className="p-2">مدين</th>
                  <th className="p-2">المبلغ</th>
                  <th className="p-2">التاريخ</th>
                  <th className="p-2">ملاحظات</th>
                  <th className="p-2">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {statement.entries.map((entry) => {
                  const disputeState = statement.disputes[entry.entryId];
                  return (
                    <tr key={entry.entryId} className="border-b border-glass-border/40">
                      <td className="p-2 font-bold">
                        {ENTRY_LABELS[entry.type] || entry.type}
                        {entry.corrects && (
                          <span className="ms-1 rounded bg-warning/15 px-1 text-[9px] text-warning">
                            تصحيح
                          </span>
                        )}
                      </td>
                      <td className="p-2 font-mono">{entry.orderId ? `#${entry.orderId.slice(-6)}` : "—"}</td>
                      <td className="p-2 text-success">
                        {entry.credit ? <span className="inline-flex items-center gap-0.5"><ArrowDownLeft className="size-3" />{formatPrice(entry.credit)}</span> : "—"}
                      </td>
                      <td className="p-2 text-danger">
                        {entry.debit ? <span className="inline-flex items-center gap-0.5"><ArrowUpRight className="size-3" />{formatPrice(entry.debit)}</span> : "—"}
                      </td>
                      <td className="p-2 font-extrabold">{formatPrice(entry.amount)}</td>
                      <td className="p-2">
                        {entry.createdAt ? new Date(entry.createdAt).toLocaleDateString("ar-EG") : "—"}
                      </td>
                      <td className="max-w-[160px] p-2 text-foreground-muted">
                        {entry.reason || "—"}
                        {disputeState && (
                          <span className="ms-1 rounded bg-danger/15 px-1 text-[9px] text-danger">
                            نزاع: {disputeState.status === "open" ? "مفتوح" : disputeState.status === "accepted" ? "مقبول" : "مرفوض"}
                          </span>
                        )}
                      </td>
                      <td className="p-2">
                        <div className="flex flex-wrap gap-1">
                          {canCorrect && entry.type !== "correction" && (
                            <button
                              type="button"
                              onClick={() => setCorrection({ entry, amount: "", reason: "" })}
                              className="rounded bg-warning/15 px-1.5 py-0.5 text-[9px] font-bold text-warning"
                              disabled={busyId === entry.entryId}
                            >
                              تصحيح
                            </button>
                          )}
                          {!disputeState && entry.type !== "correction" && (
                            <button
                              type="button"
                              onClick={() => setDisputeDraft({ entry, reason: "" })}
                              className="rounded bg-secondary px-1.5 py-0.5 text-[9px] font-bold text-foreground-muted"
                              disabled={busyId === entry.entryId}
                            >
                              نزاع
                            </button>
                          )}
                          {canCorrect && disputeState?.status === "open" && (
                            <>
                              <button
                                type="button"
                                onClick={() => void resolveDispute(entry, "accepted")}
                                className="rounded bg-success/15 px-1.5 py-0.5 text-[9px] font-bold text-success"
                                disabled={busyId === entry.entryId}
                              >
                                قبول
                              </button>
                              <button
                                type="button"
                                onClick={() => void resolveDispute(entry, "rejected")}
                                className="rounded bg-danger/15 px-1.5 py-0.5 text-[9px] font-bold text-danger"
                                disabled={busyId === entry.entryId}
                              >
                                رفض
                              </button>
                            </>
                          )}
                          {busyId === entry.entryId && <Loader2 className="size-3 animate-spin" />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {statement.entries.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-4 text-center text-foreground-muted">
                      لا قيود في هذه الفترة.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {statement.hasMore && (
            <button
              type="button"
              onClick={() => void load(statement.nextCursor ?? undefined)}
              disabled={loading}
              className="mt-3 rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-[11px] font-bold disabled:opacity-50"
            >
              {loading ? "جارٍ التحميل…" : "تحميل المزيد"}
            </button>
          )}
        </>
      )}

      {disputeDraft && (
        <div className="mt-4 rounded-xl border border-danger/40 bg-danger/10 p-3">
          <p className="text-[11px] font-bold text-danger">
            فتح نزاع على القيد {disputeDraft.entry.entryId}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="flex-1 text-[10px] font-bold text-foreground-muted">
              سبب النزاع
              <input
                value={disputeDraft.reason}
                onChange={(e) => setDisputeDraft({ ...disputeDraft, reason: e.target.value })}
                placeholder="مثال: الطلب أُلغي لكن المستحق لم يُعكس"
                className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1 text-[11px] text-foreground"
              />
            </label>
            <button
              type="button"
              onClick={() => void submitDispute()}
              disabled={busyId !== null}
              className="rounded-lg bg-danger px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
            >
              فتح النزاع
            </button>
            <button
              type="button"
              onClick={() => setDisputeDraft(null)}
              className="rounded-lg px-2 py-1.5 text-[10px] font-bold text-foreground-muted underline"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {correction && (
        <div className="mt-4 rounded-xl border border-warning/40 bg-warning/10 p-3">
          <p className="flex items-center gap-1 text-[11px] font-bold text-warning">
            <Scale className="size-3.5" /> قيد تصحيحي على {correction.entry.entryId}
          </p>
          <p className="mt-1 text-[10px] text-foreground-muted">
            المبلغ الأصلي {formatPrice(correction.entry.amount)} — أدخل مبلغاً موجباً (إضافة) أو
            سالباً (خصم) لا يتجاوز قيمة القيد. لن يُعدَّل القيد الأصلي.
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-[10px] font-bold text-foreground-muted">
              المبلغ
              <input
                type="number"
                step="0.01"
                value={correction.amount}
                onChange={(e) => setCorrection({ ...correction, amount: e.target.value })}
                className="mt-1 w-28 rounded-lg border border-glass-border bg-secondary px-2 py-1 text-[11px] text-foreground"
              />
            </label>
            <label className="flex-1 text-[10px] font-bold text-foreground-muted">
              السبب (إلزامي)
              <input
                value={correction.reason}
                onChange={(e) => setCorrection({ ...correction, reason: e.target.value })}
                placeholder="مثال: إلغاء طلب بعد التسليم بقرار الإدارة — عكس مستحق المطعم"
                className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1 text-[11px] text-foreground"
              />
            </label>
            <button
              type="button"
              onClick={() => void submitCorrection()}
              disabled={busyId !== null}
              className="rounded-lg bg-warning px-3 py-1.5 text-[11px] font-bold text-black disabled:opacity-50"
            >
              تسجيل القيد
            </button>
            <button
              type="button"
              onClick={() => setCorrection(null)}
              className="rounded-lg px-2 py-1.5 text-[10px] font-bold text-foreground-muted underline"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      <p className="mt-3 flex items-start gap-1 text-[10px] leading-5 text-foreground-muted">
        <AlertTriangle className="mt-0.5 size-3 shrink-0" />
        النزاع لا يوقف الدفعات تلقائياً — القرار المالي يبقى للمالية. القيود التصحيحية تظهر
        منفصلة في الكشف ولا تُحتسب داخل الدائن/المدين، بل داخل «تصحيحات».
        <ShieldAlert className="mt-0.5 size-3 shrink-0" />
      </p>
    </section>
  );
}
