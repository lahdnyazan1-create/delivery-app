// src/components/admin/DashboardTab.tsx
// ============================================================================
// ✅ لوحة تحكم الإدارة — أرقام حقيقية من المخازن/قاعدة البيانات فقط.
//    لا بيانات وهمية ولا أرقام ثابتة: كل مؤشر محسوب من الطلبات المحمّلة
//    (useOrderStore) أو من تجميع count() على Firestore.
//    - فلتر زمني (اليوم/٧ أيام/٣٠ يوماً/الكل) يؤثر على كل الأرقام.
//    - تنبيهات تشغيلية مبنية على أعمار الطلبات، لا على نصوص تجريبية.
// ============================================================================
"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  Bike,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  Percent,
  Store,
  TrendingUp,
  Users,
  XCircle,
} from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { formatPrice } from "@/constants/currency";
import { countUsersByRole } from "@/lib/firestore";
import { Badge, Card, CardHeader, EmptyState, StatCard, Table } from "@/components/ui";
import type { Order, OrderStatus } from "@/types/database";

type RangeKey = "today" | "7d" | "30d" | "all";

const RANGE_LABELS: Record<RangeKey, string> = {
  today: "اليوم",
  "7d": "٧ أيام",
  "30d": "٣٠ يوماً",
  all: "كل الفترات",
};

const ACTIVE_STATUSES: OrderStatus[] = [
  "Scheduled",
  "Pending",
  "Accepted",
  "Preparing",
  "Ready",
  "Assigned",
  "PickedUp",
  "OnTheWay",
];

const STATUS_LABEL: Partial<Record<OrderStatus, string>> = {
  Scheduled: "مجدول",
  Pending: "بانتظار المطعم",
  Accepted: "مقبول",
  Preparing: "قيد التحضير",
  Ready: "جاهز",
  Assigned: "أُسند لمندوب",
  PickedUp: "استُلم",
  OnTheWay: "في الطريق",
  Delivered: "مُسلَّم",
  Cancelled: "ملغى",
  Rejected: "مرفوض",
};

const startOfDay = (date = new Date()) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

function rangeStart(range: RangeKey): number {
  const now = Date.now();
  switch (range) {
    case "today":
      return startOfDay();
    case "7d":
      return now - 7 * 86_400_000;
    case "30d":
      return now - 30 * 86_400_000;
    default:
      return 0;
  }
}

const minutesSince = (ms: number) => Math.max(0, Math.floor((Date.now() - ms) / 60_000));

export function DashboardTab() {
  const { orders, restaurants, drivers, zones, user } = useAppStore();
  const [range, setRange] = useState<RangeKey>("today");
  const [customers, setCustomers] = useState<number | null>(null);
  const [customersLoading, setCustomersLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    countUsersByRole("customer")
      .then((count) => {
        if (!alive) return;
        setCustomers(count);
      })
      .finally(() => alive && setCustomersLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const metrics = useMemo(() => {
    const from = rangeStart(range);
    const inRange = orders.filter((order) => order.createdAt >= from);
    const delivered = inRange.filter((order) => order.status === "Delivered");
    const active = orders.filter((order) => ACTIVE_STATUSES.includes(order.status));
    const cancelled = inRange.filter((order) => order.status === "Cancelled" || order.status === "Rejected");

    const sales = delivered.reduce((sum, order) => sum + order.total, 0);
    const commission = delivered.reduce(
      (sum, order) => sum + (Number(order.financials?.platformCommission) || 0),
      0,
    );
    const tips = delivered.reduce(
      (sum, order) => sum + Number(order.tip?.confirmed ?? order.tip?.declared ?? 0),
      0,
    );

    const byZone = new Map<string, { name: string; count: number; sales: number }>();
    for (const order of delivered) {
      const zoneName = zones.find((zone) => zone.id === order.zoneId)?.name || order.zoneId || "بدون منطقة";
      const entry = byZone.get(order.zoneId || "none") || { name: zoneName, count: 0, sales: 0 };
      entry.count += 1;
      entry.sales += order.total;
      byZone.set(order.zoneId || "none", entry);
    }

    const byRestaurant = new Map<string, { name: string; count: number; sales: number }>();
    for (const order of delivered) {
      const entry =
        byRestaurant.get(order.restaurantId) || { name: order.restaurantName || order.restaurantId, count: 0, sales: 0 };
      entry.count += 1;
      entry.sales += order.total;
      byRestaurant.set(order.restaurantId, entry);
    }

    const todayStart = startOfDay();
    return {
      total: inRange.length,
      today: orders.filter((order) => order.createdAt >= todayStart).length,
      active: active.length,
      delivered: delivered.length,
      cancelled: cancelled.length,
      sales,
      commission,
      tips,
      avgOrder: delivered.length > 0 ? sales / delivered.length : 0,
      cancelRate: inRange.length > 0 ? (cancelled.length / inRange.length) * 100 : 0,
      zones: [...byZone.values()].sort((a, b) => b.sales - a.sales).slice(0, 5),
      restaurants: [...byRestaurant.values()].sort((a, b) => b.sales - a.sales).slice(0, 5),
      latest: [...orders].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6),
    };
  }, [orders, zones, range]);

  const operations = useMemo(() => {
    const pending = orders.filter((order) => order.status === "Pending");
    const stalePending = pending.filter((order) => minutesSince(order.createdAt) >= 10);
    const ready = orders.filter((order) => order.status === "Ready");
    const staleReady = ready.filter((order) => minutesSince(order.updatedAt || order.createdAt) >= 20);
    const unassigned = orders.filter(
      (order) => order.status === "Ready" && !order.courierId && order.fulfillmentMode !== "pickup",
    );
    const cashUnsettled = orders.filter(
      (order) => order.status === "Delivered" && order.paymentStatus !== "cash_collected",
    );
    return { pending, stalePending, staleReady, unassigned, cashUnsettled };
  }, [orders]);

  // ✅ "المفتوح" = نشط ومستقبل للطلبات (لا نحسب مطعماً موقوفاً مؤقتاً كمفتوح)
  const openRestaurants = restaurants.filter(
    (restaurant) => restaurant.active !== false && restaurant.acceptingOrders !== false,
  ).length;
  const availableCouriers = drivers.filter((driver) => driver.isAvailable !== false).length;

  return (
    <div className="space-y-4">
      {/* الفلاتر الزمنية */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-glass-border p-1">
          {(Object.keys(RANGE_LABELS) as RangeKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              className={`rounded-lg px-3 py-1.5 text-[11px] font-bold transition-colors ${
                range === key ? "bg-primary text-white" : "text-foreground-muted hover:text-foreground"
              }`}
            >
              {RANGE_LABELS[key]}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-foreground-muted">
          كل الأرقام محسوبة من الطلبات الحالية · آخر تحديث لحظي
        </p>
      </div>

      {/* المؤشرات الأساسية */}
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        <StatCard
          label="إجمالي الطلبات"
          value={metrics.total}
          icon={<ClipboardList />}
          hint={range === "today" ? "منذ منتصف الليل" : RANGE_LABELS[range]}
        />
        <StatCard
          label="طلبات نشطة الآن"
          value={metrics.active}
          tone="teal"
          icon={<Clock />}
          hint="بانتظار/قيد التنفيذ"
        />
        <StatCard
          label="مبيعات مُسلَّمة"
          value={formatPrice(metrics.sales)}
          tone="success"
          icon={<Coins />}
          hint={`${metrics.delivered} طلب مُسلَّم`}
        />
        <StatCard
          label="عمولة المنصة"
          value={formatPrice(metrics.commission)}
          tone="warning"
          icon={<Percent />}
          hint="من الملخص المالي للطلبات المسلَّمة"
        />
        <StatCard
          label="متوسط قيمة الطلب"
          value={formatPrice(metrics.avgOrder)}
          icon={<TrendingUp />}
          hint="المبيعات ÷ عدد الطلبات المسلَّمة"
        />
        <StatCard
          label="طلبات ملغاة/مرفوضة"
          value={metrics.cancelled}
          tone="danger"
          icon={<XCircle />}
          hint={`نسبة ${metrics.cancelRate.toFixed(1)}%`}
        />
        <StatCard
          label="العملاء"
          value={customers === null ? "—" : customers}
          tone="teal"
          icon={<Users />}
          loading={customersLoading}
          hint="حسابات بدور عميل"
        />
        <StatCard
          label="المطاعم المفتوحة"
          value={`${openRestaurants}/${restaurants.length}`}
          tone="success"
          icon={<Store />}
          hint={`${availableCouriers} مندوب متاح من ${drivers.length}`}
        />
      </div>

      {/* التنبيهات التشغيلية */}
      <Card tone="solid">
        <CardHeader
          title="تنبيهات تشغيلية"
          description="مبنية على أعمار الطلبات الفعلية الآن — لا بيانات تجريبية."
          icon={<AlertTriangle />}
        />
        {operations.stalePending.length === 0 &&
        operations.staleReady.length === 0 &&
        operations.cashUnsettled.length === 0 ? (
          <p className="flex items-center gap-2 rounded-xl bg-accent/10 px-3 py-2 text-[11px] font-bold text-accent">
            <BadgeCheck className="size-4" /> لا توجد تنبيهات — كل الطلبات تحت السيطرة.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {operations.stalePending.length > 0 && (
              <li className="flex items-center justify-between rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-500">
                <span>
                  {operations.stalePending.length} طلب بانتظار قبول المطعم لأكثر من ١٠ دقائق
                </span>
                <Link href="/admin?tab=orders" className="underline">
                  مراجعة
                </Link>
              </li>
            )}
            {operations.unassigned.length > 0 && (
              <li className="flex items-center justify-between rounded-xl bg-danger/10 px-3 py-2 text-[11px] font-bold text-danger">
                <span>
                  {operations.unassigned.length} طلب جاهز بلا مندوب
                  {operations.staleReady.length > 0 && ` · ${operations.staleReady.length} متأخر ٢٠+ دقيقة`}
                </span>
                <Link href="/admin?tab=orders" className="underline">
                  إسناد
                </Link>
              </li>
            )}
            {operations.cashUnsettled.length > 0 && (
              <li className="flex items-center justify-between rounded-xl bg-foreground/5 px-3 py-2 text-[11px] font-bold text-foreground-muted">
                <span>{operations.cashUnsettled.length} طلب مُسلَّم لم يُسجَّل تحصيله نقداً</span>
                <Link href="/admin?tab=finance" className="underline">
                  المالية
                </Link>
              </li>
            )}
          </ul>
        )}
      </Card>

      <div className="grid gap-3 lg:grid-cols-2">
        {/* الطلبات حسب المنطقة */}
        <Card>
          <CardHeader title="الطلبات حسب المنطقة" icon={<Store />} description="أعلى ٥ مناطق بالمبيعات المسلَّمة" />
          {metrics.zones.length === 0 ? (
            <EmptyState title="لا مبيعات في هذه الفترة" description="جرّب توسيع الفلتر الزمني." />
          ) : (
            <Table head={["المنطقة", "الطلبات", "المبيعات"]} caption="الطلبات حسب المنطقة">
              {metrics.zones.map((zone) => (
                <tr key={zone.name} className="hover:bg-foreground/5">
                  <td className="px-2 py-2 font-bold">{zone.name}</td>
                  <td className="px-2 py-2 text-foreground-muted">{zone.count}</td>
                  <td className="px-2 py-2 font-bold text-accent">{formatPrice(zone.sales)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        {/* أفضل المطاعم */}
        <Card>
          <CardHeader title="أكثر المطاعم مبيعاً" icon={<TrendingUp />} description="حسب المبيعات المسلَّمة" />
          {metrics.restaurants.length === 0 ? (
            <EmptyState title="لا مبيعات في هذه الفترة" />
          ) : (
            <ul className="space-y-1.5">
              {metrics.restaurants.map((restaurant, index) => (
                <li key={restaurant.name} className="ds-row border border-glass-border/60">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="grid size-5 place-items-center rounded-full bg-primary/15 text-[10px] font-extrabold text-primary">
                      {index + 1}
                    </span>
                    <span className="truncate text-xs font-bold">{restaurant.name}</span>
                  </span>
                  <span className="shrink-0 text-[11px] font-bold text-accent">
                    {formatPrice(restaurant.sales)}
                    <span className="ms-1 text-foreground-muted">({restaurant.count})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* أحدث الطلبات */}
      <Card>
        <CardHeader
          title="أحدث الطلبات"
          icon={<ClipboardList />}
          action={
            <Link href="/admin?tab=orders" className="text-[11px] font-bold text-primary underline">
              كل الطلبات
            </Link>
          }
        />
        {metrics.latest.length === 0 ? (
          <EmptyState title="لا طلبات بعد" description="ستظهر هنا أحدث الطلبات فور وصولها." />
        ) : (
          <Table head={["الطلب", "المطعم", "الحالة", "الإجمالي", "الوقت"]} caption="أحدث الطلبات">
            {metrics.latest.map((order) => (
              <tr key={order.id} className="hover:bg-foreground/5">
                <td className="px-2 py-2 font-mono text-[10px] text-foreground-muted" dir="ltr">
                  #{order.id.slice(-6)}
                </td>
                <td className="max-w-[160px] truncate px-2 py-2 font-bold">{order.restaurantName}</td>
                <td className="px-2 py-2">
                  <OrderBadge status={order.status} />
                </td>
                <td className="px-2 py-2 font-bold">{formatPrice(order.total)}</td>
                <td className="px-2 py-2 text-foreground-muted">
                  {minutesSince(order.createdAt)} د
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {/* ملاحظة التكلفة */}
      <p className="flex items-start gap-1.5 rounded-xl bg-secondary/40 px-3 py-2 text-[10px] leading-relaxed text-foreground-muted">
        <Bike className="mt-0.5 size-3 shrink-0" />
        عدّاد العملاء يُقرأ بتجميع count() واحد عند فتح اللوحة (قراءة واحدة لكل ١٠٠٠ حساب)، وباقي
        الأرقام من الطلبات المحمّلة مسبقاً — لا استعلامات إضافية عند كل تحديث.
        <CreditCard className="ms-1 mt-0.5 size-3 shrink-0" />
        الإكراميات المعروضة محسوبة من حقل الطلب لكنها <strong className="mx-0.5">ليست</strong> إيراد منصة.
      </p>
    </div>
  );
}

function OrderBadge({ status }: { status: OrderStatus }) {
  const tone =
    status === "Delivered"
      ? "success"
      : status === "Cancelled" || status === "Rejected"
        ? "danger"
        : status === "Pending" || status === "Scheduled"
          ? "warning"
          : "teal";
  return <Badge tone={tone}>{STATUS_LABEL[status] || status}</Badge>;
}

/** ترتيب الطلبات للاستخدام الخارجي (اختبارات/تصفية سريعة). */
export const sortOrdersByNewest = (orders: Order[]) => [...orders].sort((a, b) => b.createdAt - a.createdAt);
