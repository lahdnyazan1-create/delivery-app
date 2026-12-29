// src/components/admin/PickupTipsTab.tsx
// ============================================================================
// ✅ لوحة تشغيل «الاستلام والإكراميات»:
//    • طلبات الاستلام الجارية (Pending → Ready) مع الوقت والمبلغ، بلا مندوب.
//    • إحصاءات الإكراميات النقدية لآخر 30 يوماً (مُعلنة/مؤكدة).
//    لا تُحتسب الإكراميات في إيراد المنصة — عرض معلوماتي فقط.
// ============================================================================
"use client";

import { useEffect, useMemo, useState } from "react";
import { Store, HandCoins, Loader2, RefreshCw, Clock } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { fetchTipsStats } from "@/lib/rewards";
import { formatPrice } from "@/constants/currency";

const PICKUP_STATUSES = ["Pending", "Accepted", "Preparing", "Ready"];

const STATUS_LABELS: Record<string, string> = {
  Pending: "بانتظار قبول المطعم",
  Accepted: "مقبول",
  Preparing: "قيد التحضير",
  Ready: "جاهز للاستلام",
};

export function PickupTipsTab() {
  const { orders } = useAppStore();
  const [stats, setStats] = useState<
    { declared: number; confirmed: number; confirmedCount: number; orders: number } | null
  >(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  const load = () => {
    setStatus("loading");
    fetchTipsStats()
      .then((res) => {
        if (res.ok) {
          setStats(res.data);
          setStatus("ready");
        } else {
          setStatus("error");
        }
      })
      .catch(() => setStatus("error"));
  };

  useEffect(() => {
    load();
  }, []);

  const pickupOrders = useMemo(
    () => orders.filter((o) => o.fulfillmentMode === "pickup" && PICKUP_STATUSES.includes(o.status)),
    [orders],
  );

  const pendingPickupConfirm = useMemo(
    () => orders.filter((o) => o.fulfillmentMode === "pickup" && o.status === "Ready").length,
    [orders],
  );

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Store className="size-5 text-primary" /> الاستلام والإكراميات
        </h2>
        <button
          type="button"
          onClick={load}
          className="flex items-center gap-1 rounded-xl bg-secondary px-3 py-2 text-xs font-bold text-foreground-muted"
        >
          <RefreshCw className="size-3.5" /> تحديث
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">طلبات استلام جارية</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums">{pickupOrders.length}</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">جاهزة بانتظار تأكيد العميل</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-amber-500">{pendingPickupConfirm}</p>
        </div>
        <div className="glass rounded-2xl p-4">
          <p className="text-[11px] font-bold text-foreground-muted">إكراميات مؤكدة (30 يوماً)</p>
          <p className="mt-1 text-2xl font-extrabold tabular-nums text-accent">
            {status === "loading" ? "—" : formatPrice(stats?.confirmed || 0)}
          </p>
        </div>
      </div>

      <div className="glass rounded-2xl p-4">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-bold">
          <HandCoins className="size-4 text-primary" /> إحصاءات الإكراميات النقدية (آخر 30 يوماً)
        </h3>
        {status === "loading" ? (
          <p className="flex items-center gap-2 text-xs text-foreground-muted">
            <Loader2 className="size-3.5 animate-spin" /> جارٍ التحميل…
          </p>
        ) : status === "error" || !stats ? (
          <p className="text-xs font-bold text-danger">تعذّر تحميل إحصاءات الإكراميات</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-4">
            <div className="rounded-xl bg-secondary px-3 py-2">
              <p className="text-[10px] text-foreground-muted">مُعلنة</p>
              <p className="font-bold tabular-nums">{formatPrice(stats.declared)}</p>
            </div>
            <div className="rounded-xl bg-secondary px-3 py-2">
              <p className="text-[10px] text-foreground-muted">مؤكدة الاستلام</p>
              <p className="font-bold tabular-nums">{formatPrice(stats.confirmed)}</p>
            </div>
            <div className="rounded-xl bg-secondary px-3 py-2">
              <p className="text-[10px] text-foreground-muted">عدد التأكيدات</p>
              <p className="font-bold tabular-nums">{stats.confirmedCount}</p>
            </div>
            <div className="rounded-xl bg-secondary px-3 py-2">
              <p className="text-[10px] text-foreground-muted">طلبات بإكرامية</p>
              <p className="font-bold tabular-nums">{stats.orders}</p>
            </div>
          </div>
        )}
        <p className="mt-2 rounded-xl bg-secondary/60 px-3 py-2 text-[10px] leading-relaxed text-foreground-muted">
          الإكراميات تُدفع نقداً للمندوب ولا تدخل إيراد المنصة أو العمولة أو محافظ المستحقات.
        </p>
      </div>

      <div className="glass rounded-2xl p-4">
        <h3 className="mb-2 text-sm font-bold">طلبات الاستلام الجارية</h3>
        {pickupOrders.length === 0 ? (
          <p className="rounded-xl bg-secondary px-3 py-6 text-center text-xs text-foreground-muted">
            لا توجد طلبات استلام جارية الآن.
          </p>
        ) : (
          <ul className="space-y-2">
            {pickupOrders.slice(0, 20).map((order) => (
              <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-secondary px-3 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-bold">
                    {order.restaurantName} · {order.customerName}
                  </p>
                  <p className="text-[10px] text-foreground-muted">
                    #{order.id.slice(-6)} · {formatPrice(order.total)} · {STATUS_LABELS[order.status] || order.status}
                  </p>
                </div>
                <span className="flex items-center gap-1 text-[10px] text-foreground-muted">
                  <Clock className="size-3" />
                  {order.createdAt ? new Date(order.createdAt).toLocaleTimeString("ar", { hour: "2-digit", minute: "2-digit" }) : "—"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
