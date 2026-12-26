"use client";

// ============================================================================
// تبويب المالية — يعرض دفتر الحركات، عمولات المنصة، مستحقات المطاعم،
// كاش المندوبين غير المسوّى، وسجل التسويات. كل الأرقام من الخادم فقط.
// ============================================================================

import React, { useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { Download } from "lucide-react";
import { db } from "@/lib/firebase";
import {
  fetchDriverWallets,
  fetchLedger,
  fetchRestaurantWallets,
  fetchSettlements,
} from "@/lib/firestore";
import { useAppStore } from "@/store/useAppStore";
import { formatPrice } from "@/constants/currency";
import type { DriverWallet, Settlement } from "@/types/database";
import {
  migrateRestaurantCommissions,
  newOperationId,
  settleRestaurantPayable,
} from "@/lib/orders";
import { useToastStore } from "@/store/useToastStore";
import { downloadCsv, stampForFilename } from "@/lib/csv";
import { isFullAdminRole } from "@/lib/roles";

interface LedgerEntry {
  id: string;
  orderId: string;
  restaurantName?: string;
  orderTotal: number;
  customerPaid: number;
  platformCommission: number;
  restaurantPayable: number;
  courierEarning: number;
  courierCashDueToAdmin: number;
  createdAt?: number;
}

interface RestaurantWalletRow {
  id: string;
  pendingBalance?: number;
  lifetimeEarned?: number;
}

export function FinanceTab() {
  const { restaurants, drivers, user } = useAppStore();
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [restaurantWallets, setRestaurantWallets] = useState<RestaurantWalletRow[]>([]);
  const [driverWallets, setDriverWallets] = useState<DriverWallet[]>([]);
  const [platformCommission, setPlatformCommission] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payoutAmounts, setPayoutAmounts] = useState<Record<string, string>>({});
  const [payoutBusy, setPayoutBusy] = useState<string | null>(null);
  // ✅ معرّف صرف ثابت لكل مطعم — إعادة المحاولة لا تصرف مرتين
  const [payoutOps, setPayoutOps] = useState<Record<string, string>>({});
  const [migrating, setMigrating] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [l, s, rw, dw, pw] = await Promise.all([
        fetchLedger(500),
        fetchSettlements(200),
        fetchRestaurantWallets(),
        fetchDriverWallets(),
        getDoc(doc(db, "platformWallet", "main")),
      ]);
      setLedger(l as LedgerEntry[]);
      setSettlements(s);
      setRestaurantWallets(rw as RestaurantWalletRow[]);
      setDriverWallets(dw);
      setPlatformCommission(Number(pw.data()?.commissionRevenue) || 0);
    } catch (e: any) {
      console.error("finance load failed", e);
      setError(e?.message || "تعذّر تحميل البيانات المالية");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePayout = async (restaurantId: string, pending: number) => {
    const raw = payoutAmounts[restaurantId];
    const amount = raw === undefined || raw === "" ? pending : Number(raw);
    if (!Number.isFinite(amount) || amount <= 0 || amount > pending) {
      useToastStore.getState().error("أدخل مبلغاً صحيحاً لا يتجاوز الرصيد المعلّق");
      return;
    }
    const ok = await useToastStore.getState().confirm({
      title: "صرف مستحقات المطعم؟",
      message: `المعلّق ${formatPrice(pending)} — سيُصرف ${formatPrice(amount)} ويتبقى ${formatPrice(
        pending - amount,
      )}.`,
      confirmText: "تأكيد الصرف",
    });
    if (!ok) return;
    const operationId = payoutOps[restaurantId] || newOperationId();
    if (!payoutOps[restaurantId]) {
      setPayoutOps((prev) => ({ ...prev, [restaurantId]: operationId }));
    }
    setPayoutBusy(restaurantId);
    const result = await settleRestaurantPayable(
      restaurantId,
      amount,
      undefined,
      operationId,
    );
    setPayoutBusy(null);
    if (!result.ok) {
      useToastStore.getState().error(result.message || "فشل الصرف");
    } else {
      useToastStore.getState().success("تم تسجيل صرف المستحقات");
      setPayoutOps((prev) => {
        const next = { ...prev };
        delete next[restaurantId];
        return next;
      });
      await load();
    }
  };

  const exportSettlementsCsv = () => {
    if (settlements.length === 0) {
      useToastStore.getState().error("لا توجد تسويات للتصدير");
      return;
    }
    const driverName = (id: string) =>
      drivers.find((d) => d.id === id)?.name || id;
    const rows: (string | number)[][] = [
      [
        "معرّف التسوية", "المندوب", "المطلوب", "المستلم", "الفرق",
        "عجز مرحّل", "رصيد زائد", "عدد الطلبات", "التاريخ", "ملاحظات",
      ],
      ...settlements.map((s) => [
        s.id,
        driverName(s.driverId),
        s.amountExpected,
        s.amountReceived,
        s.difference,
        s.shortageCarried,
        s.overageCredit,
        s.ordersCount,
        s.createdAt ? new Date(s.createdAt).toISOString() : "",
        s.notes || "",
      ]),
    ];
    downloadCsv(`daghri-driver-settlements-${stampForFilename()}.csv`, rows);
  };

  const exportLedgerCsv = () => {
    if (ledger.length === 0) {
      useToastStore.getState().error("لا توجد حركات للتصدير");
      return;
    }
    const rows: (string | number)[][] = [
      [
        "معرّف الحركة", "الطلب", "المطعم", "قيمة الطلب", "المحصّل",
        "عمولة المنصة", "صافي المطعم", "أرباح المندوب", "كاش للإدارة", "التاريخ",
      ],
      ...ledger.map((l) => [
        l.id,
        l.orderId,
        l.restaurantName || "",
        l.orderTotal,
        l.customerPaid,
        l.platformCommission,
        l.restaurantPayable,
        l.courierEarning,
        l.courierCashDueToAdmin,
        l.createdAt ? new Date(l.createdAt).toISOString() : "",
      ]),
    ];
    downloadCsv(`daghri-ledger-${stampForFilename()}.csv`, rows);
  };

  const handleMigrateCommissions = async () => {
    const ok = await useToastStore.getState().confirm({
      title: "ترحيل عمولات المطاعم؟",
      message:
        "ينقل commissionPercent من مستند المطعم العام إلى restaurantSettings الخاصة ثم يحذف الحقل العام. آمن للتشغيل أكثر من مرة.",
      confirmText: "بدء الترحيل",
    });
    if (!ok) return;
    setMigrating(true);
    const result = await migrateRestaurantCommissions(false);
    setMigrating(false);
    if (!result.ok) {
      useToastStore.getState().error(result.message);
      return;
    }
    const r = result.result;
    useToastStore.getState().success(
      `تم فحص ${r.scanned} مطعماً — نُقل ${r.pendingMigration}، حُذف الحقل العام من ${r.publicFieldsRemoved}`,
    );
    await load();
  };

  const totals = useMemo(() => {
    const sum = (fn: (e: LedgerEntry) => number) =>
      ledger.reduce((acc, e) => acc + (Number(fn(e)) || 0), 0);
    return {
      gmv: sum((e) => e.orderTotal),
      collected: sum((e) => e.customerPaid),
      commission: sum((e) => e.platformCommission),
      restaurantPayable: sum((e) => e.restaurantPayable),
      courierEarnings: sum((e) => e.courierEarning),
      courierCashDue: sum((e) => e.courierCashDueToAdmin),
      pendingRestaurants: restaurantWallets.reduce(
        (acc, w) => acc + (Number(w.pendingBalance) || 0),
        0,
      ),
      driverCashDue: driverWallets.reduce(
        (acc, w) => acc + (Number(w.cashDueToAdmin ?? w.totalCashInHand) || 0),
        0,
      ),
      settlementsReceived: settlements.reduce(
        (acc, s) => acc + (Number(s.amountReceived) || 0),
        0,
      ),
      shortages: settlements.reduce(
        (acc, s) => acc + (Number(s.shortageCarried) || 0),
        0,
      ),
    };
  }, [ledger, restaurantWallets, driverWallets, settlements]);

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-primary">المالية والتسويات</h2>
          <p className="text-xs text-foreground-muted">
            كل الأرقام من دفتر الحركات المكتوب من الخادم عند التسليم — ليست
            تقديرات من المتصفح.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportLedgerCsv}
            disabled={ledger.length === 0}
            className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-xs font-bold text-foreground disabled:opacity-50"
            title="تصدير دفتر الحركات CSV"
          >
            <Download className="size-3.5" /> دفتر الحركات
          </button>
          <button
            type="button"
            onClick={exportSettlementsCsv}
            disabled={settlements.length === 0}
            className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-xs font-bold text-foreground disabled:opacity-50"
            title="تصدير تسويات المناديب CSV"
          >
            <Download className="size-3.5" /> التسويات
          </button>
          {isFullAdminRole(user?.role) && (
            <button
              type="button"
              onClick={handleMigrateCommissions}
              disabled={migrating}
              className="rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-xs font-bold text-foreground-muted disabled:opacity-50"
            >
              {migrating ? "جارٍ الترحيل…" : "ترحيل العمولات القديمة"}
            </button>
          )}
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="rounded-lg bg-secondary px-3 py-1.5 text-xs font-bold text-foreground-muted disabled:opacity-50"
          >
            {loading ? "جارٍ التحديث…" : "تحديث"}
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-xl bg-danger/10 px-3 py-2 text-xs font-bold text-danger">
          {error}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["إجمالي قيمة الطلبات (GMV)", totals.gmv, "ليس إيراداً للمنصة"],
          ["عمولة المنصة (من الدفتر)", totals.commission, `محفظة المنصة: ${formatPrice(platformCommission)}`],
          ["مستحقات المطاعم المعلّقة", totals.pendingRestaurants, "قابلة للصرف بعد التسوية"],
          ["كاش المندوبين المطلوب", totals.driverCashDue, "يُستلم عبر تسوية"],
        ].map(([label, value, hint]) => (
          <div key={String(label)} className="glass rounded-2xl p-4">
            <p className="text-[11px] font-bold text-foreground-muted">{label}</p>
            <p className="mt-1 text-xl font-extrabold text-primary">
              {formatPrice(Number(value) || 0)}
            </p>
            <p className="mt-1 text-[10px] text-foreground-muted">{hint}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">نقدي محصّل من الزبائن</p>
          <p className="mt-1 text-lg font-extrabold">{formatPrice(totals.collected)}</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">أرباح المناديب</p>
          <p className="mt-1 text-lg font-extrabold">{formatPrice(totals.courierEarnings)}</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">مستلم في التسويات</p>
          <p className="mt-1 text-lg font-extrabold">{formatPrice(totals.settlementsReceived)}</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">عجز مرحّل من التسويات</p>
          <p className="mt-1 text-lg font-extrabold text-danger">{formatPrice(totals.shortages)}</p>
        </div>
      </div>

      <section className="glass rounded-2xl p-5">
        <h3 className="mb-3 text-sm font-bold">مستحقات المطاعم</h3>
        {restaurantWallets.length === 0 ? (
          <p className="text-xs text-foreground-muted">لا توجد مستحقات مسجلة بعد.</p>
        ) : (
          <div className="space-y-2">
            {restaurantWallets
              .filter((w) => (Number(w.pendingBalance) || 0) > 0)
              .map((w) => {
                const rest = restaurants.find((r) => r.id === w.id);
                return (
                  <div
                    key={w.id}
                    className="rounded-xl bg-secondary p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{rest?.name || w.id}</span>
                      <span className="font-extrabold text-primary">
                        {formatPrice(Number(w.pendingBalance) || 0)}
                      </span>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="number"
                        min={0}
                        max={Number(w.pendingBalance) || 0}
                        step="0.5"
                        value={
                          payoutAmounts[w.id] ??
                          String(Number(w.pendingBalance) || 0)
                        }
                        onChange={(e) =>
                          setPayoutAmounts((prev) => ({
                            ...prev,
                            [w.id]: e.target.value,
                          }))
                        }
                        className="flex-1 rounded-lg border border-glass-border bg-background px-2 py-1.5 text-xs"
                        aria-label="مبلغ الصرف"
                      />
                      <button
                        type="button"
                        disabled={payoutBusy === w.id}
                        onClick={() =>
                          handlePayout(w.id, Number(w.pendingBalance) || 0)
                        }
                        className="rounded-lg bg-primary px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
                      >
                        {payoutBusy === w.id ? "جارٍ…" : "صرف"}
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
        <p className="mt-3 text-[10px] leading-5 text-foreground-muted">
          الرصيد المعلّق هو ما يخص المطعم بعد عمولته. صرف المستحقات للمطاعم
          الصرف يُسجَّل في restaurantPayouts وledger ويخصم من الرصيد داخل
          معاملة واحدة، فلا يمكن صرف المبلغ نفسه مرتين.
        </p>
      </section>

      <section className="glass rounded-2xl p-5">
        <h3 className="mb-3 text-sm font-bold">آخر الحركات المالية ({ledger.length})</h3>
        {ledger.length === 0 ? (
          <p className="text-xs text-foreground-muted">لا توجد طلبات مسلّمة مسجلة مالياً بعد.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-right text-[11px]">
              <thead className="text-foreground-muted">
                <tr className="border-b border-glass-border">
                  <th className="p-2">الطلب</th>
                  <th className="p-2">المطعم</th>
                  <th className="p-2">الإجمالي</th>
                  <th className="p-2">العمولة</th>
                  <th className="p-2">للمطعم</th>
                  <th className="p-2">للمندوب</th>
                  <th className="p-2">كاش للإدارة</th>
                </tr>
              </thead>
              <tbody>
                {ledger.slice(0, 50).map((e) => (
                  <tr key={e.id} className="border-b border-glass-border/40">
                    <td className="p-2 font-mono">#{e.orderId?.slice(-6)}</td>
                    <td className="p-2">{e.restaurantName || "—"}</td>
                    <td className="p-2">{formatPrice(e.orderTotal || 0)}</td>
                    <td className="p-2 text-primary">{formatPrice(e.platformCommission || 0)}</td>
                    <td className="p-2">{formatPrice(e.restaurantPayable || 0)}</td>
                    <td className="p-2">{formatPrice(e.courierEarning || 0)}</td>
                    <td className="p-2">{formatPrice(e.courierCashDueToAdmin || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="glass rounded-2xl p-5">
        <h3 className="mb-3 text-sm font-bold">آخر تسويات المناديب ({settlements.length})</h3>
        {settlements.length === 0 ? (
          <p className="text-xs text-foreground-muted">لا توجد تسويات بعد.</p>
        ) : (
          <div className="space-y-2">
            {settlements.slice(0, 20).map((s) => {
              const driver = drivers.find((d) => d.id === s.driverId);
              return (
                <div key={s.id} className="rounded-xl bg-secondary p-3 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold">{driver?.name || s.driverId}</span>
                    <span className="font-extrabold text-primary">
                      {formatPrice(s.amountReceived || 0)} / {formatPrice(s.amountExpected || 0)}
                    </span>
                  </div>
                  <p className="mt-1 text-foreground-muted">
                    {s.ordersCount} طلب · العجز المرحّل {formatPrice(s.shortageCarried || 0)}
                    {s.overageCredit ? ` · رصيد زائد ${formatPrice(s.overageCredit)}` : ""}
                    {s.createdAt ? ` · ${new Date(Number(s.createdAt)).toLocaleString("ar-EG")}` : ""}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
