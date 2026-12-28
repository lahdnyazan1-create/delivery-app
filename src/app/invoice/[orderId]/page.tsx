"use client";

// ============================================================================
// ✅ فاتورة طلب قابلة للطباعة (العربية/ RTL) — تُبنى من بيانات الطلب الحقيقية
//    لا من حسابات المتصفح. الأرقام المالية (عمولة/مستحق مطعم/أجرة مندوب) تُعرض
//    فقط لمن يملك صلاحية قراءتها: الإدارة/المالية/صاحب المطعم.
//    الطباعة تستخدم window.print مع CSS طباعة مخصص (A4، بلا أزرار).
// ============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { doc, getDoc } from "firebase/firestore";
import { ArrowRight, Printer } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAppStore } from "@/store/useAppStore";
import { formatPrice } from "@/constants/currency";
import { isFinanceRole, isFullAdminRole } from "@/lib/roles";

interface InvoiceOrder {
  id: string;
  restaurantName?: string;
  customerName?: string;
  customerPhone?: string;
  deliveryAddressDetails?: string;
  deliveryAddress?: string;
  items?: { name?: string; quantity?: number; price?: number }[];
  subtotal?: number;
  discount?: number;
  deliveryFee?: number;
  total?: number;
  paymentMethod?: string;
  status?: string;
  createdAt?: number;
  deliveredAt?: number;
  courierName?: string;
  promoCode?: string;
  restaurantId?: string;
  financials?: {
    platformCommission?: number;
    commissionPercent?: number;
    restaurantPayable?: number;
    courierEarning?: number;
    customerPaid?: number;
  };
}

function toMillis(value: unknown): number | undefined {
  if (!value) return undefined;
  if (typeof value === "number") return value;
  const maybe = value as { toMillis?: () => number; seconds?: number };
  if (typeof maybe.toMillis === "function") return maybe.toMillis();
  if (typeof maybe.seconds === "number") return maybe.seconds * 1000;
  return undefined;
}

export default function InvoicePage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const { user } = useAppStore();
  const [order, setOrder] = useState<InvoiceOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const orderId = Array.isArray(params?.orderId) ? params.orderId[0] : params?.orderId;

  const load = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    try {
      const snap = await getDoc(doc(db, "orders", orderId));
      if (!snap.exists()) {
        setError("الطلب غير موجود أو لا تملك صلاحية عرضه");
        setLoading(false);
        return;
      }
      const data = snap.data() || {};
      setOrder({
        id: snap.id,
        ...data,
        createdAt: toMillis(data.createdAt),
        deliveredAt: toMillis(data.deliveredAt),
      } as InvoiceOrder);
      setError(null);
    } catch (e: unknown) {
      setError(
        e && typeof e === "object" && "code" in e && (e as { code?: string }).code === "permission-denied"
          ? "لا تملك صلاحية عرض فاتورة هذا الطلب"
          : "تعذّر تحميل الفاتورة",
      );
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  const canSeeFinancials = useMemo(
    () => isFinanceRole(user?.role) || isFullAdminRole(user?.role) || user?.role === "vendor" || user?.role === "staff",
    [user?.role],
  );

  const items = order?.items ?? [];
  const subtotal = Number(order?.subtotal) || items.reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0);
  const discount = Number(order?.discount) || 0;
  const deliveryFee = Number(order?.deliveryFee) || 0;
  const total = Number(order?.total) || Math.max(0, subtotal - discount + deliveryFee);
  const invoiceNumber = order ? `INV-${order.id.slice(-8).toUpperCase()}` : "";

  return (
    <main className="mx-auto max-w-3xl p-4 text-foreground" dir="rtl">
      <style>{`
        @media print {
          @page { size: A4; margin: 14mm; }
          .no-print { display: none !important; }
          body { background: #fff !important; color: #000 !important; }
          .print-card { box-shadow: none !important; border: 1px solid #ddd !important; }
        }
      `}</style>

      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => router.back()}
          className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-xs font-bold"
        >
          <ArrowRight className="size-3.5" /> رجوع
        </button>
        <div className="flex items-center gap-2">
          <Link
            href="/orders"
            className="rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-xs font-bold"
          >
            طلباتي
          </Link>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!order}
            className="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
          >
            <Printer className="size-3.5" /> طباعة / حفظ PDF
          </button>
        </div>
      </div>

      {loading && <p className="text-sm text-foreground-muted">جارٍ تحميل الفاتورة…</p>}
      {error && (
        <p className="rounded-xl bg-danger/10 px-3 py-2 text-sm font-bold text-danger">{error}</p>
      )}

      {order && (
        <article className="print-card glass rounded-2xl p-6">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-glass-border pb-4">
            <div>
              <h1 className="text-lg font-extrabold">فاتورة طلب</h1>
              <p className="mt-1 text-xs text-foreground-muted">
                رقم الفاتورة: <span className="font-mono">{invoiceNumber}</span>
              </p>
              <p className="text-xs text-foreground-muted">
                رقم الطلب: <span className="font-mono">#{order.id.slice(-6)}</span>
              </p>
            </div>
            <div className="text-xs leading-6 text-foreground-muted">
              <p>
                تاريخ الإنشاء:{" "}
                {order.createdAt ? new Date(order.createdAt).toLocaleString("ar-EG") : "—"}
              </p>
              {order.deliveredAt && (
                <p>
                  تاريخ التسليم: {new Date(order.deliveredAt).toLocaleString("ar-EG")}
                </p>
              )}
              <p>الحالة: {order.status || "—"}</p>
              <p>طريقة الدفع: {order.paymentMethod === "CASH" ? "نقداً عند التسليم" : order.paymentMethod || "—"}</p>
            </div>
          </header>

          <section className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
            <div>
              <p className="font-bold text-foreground-muted">المطعم</p>
              <p className="mt-1 font-bold">{order.restaurantName || "—"}</p>
            </div>
            <div>
              <p className="font-bold text-foreground-muted">العميل</p>
              <p className="mt-1 font-bold">{order.customerName || "—"}</p>
              {order.customerPhone && <p className="text-foreground-muted">{order.customerPhone}</p>}
            </div>
            <div className="sm:col-span-2">
              <p className="font-bold text-foreground-muted">عنوان التوصيل</p>
              <p className="mt-1">{order.deliveryAddressDetails || order.deliveryAddress || "—"}</p>
              {order.courierName && (
                <p className="mt-1 text-foreground-muted">المندوب: {order.courierName}</p>
              )}
            </div>
          </section>

          <table className="mt-5 w-full text-right text-xs">
            <thead>
              <tr className="border-b border-glass-border text-foreground-muted">
                <th className="p-2">الصنف</th>
                <th className="p-2">الكمية</th>
                <th className="p-2">السعر</th>
                <th className="p-2">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => {
                const price = Number(item.price) || 0;
                const qty = Number(item.quantity) || 1;
                return (
                  <tr key={`${item.name}-${index}`} className="border-b border-glass-border/40">
                    <td className="p-2">{item.name || "صنف"}</td>
                    <td className="p-2">{qty}</td>
                    <td className="p-2">{formatPrice(price)}</td>
                    <td className="p-2">{formatPrice(price * qty)}</td>
                  </tr>
                );
              })}
              {items.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-3 text-center text-foreground-muted">
                    لا بنود محفوظة في هذا الطلب.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="mt-4 ms-auto w-full max-w-xs space-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-foreground-muted">المجموع الفرعي</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-success">
                <span>الخصم{order.promoCode ? ` (${order.promoCode})` : ""}</span>
                <span>-{formatPrice(discount)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-foreground-muted">رسوم التوصيل</span>
              <span>{formatPrice(deliveryFee)}</span>
            </div>
            <div className="flex justify-between border-t border-glass-border pt-1 text-sm font-extrabold">
              <span>الإجمالي</span>
              <span>{formatPrice(total)}</span>
            </div>
          </div>

          {canSeeFinancials && order.financials && (
            <section className="mt-5 rounded-xl border border-glass-border p-3 text-xs">
              <p className="mb-2 font-bold">التوزيع المالي (داخلي — لا يُطبع للعميل)</p>
              <div className="grid gap-1 sm:grid-cols-2">
                <div className="flex justify-between">
                  <span className="text-foreground-muted">المحصَّل من العميل</span>
                  <span>{formatPrice(Number(order.financials.customerPaid) || total)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-foreground-muted">
                    عمولة المنصة ({Number(order.financials.commissionPercent) || 0}%)
                  </span>
                  <span>{formatPrice(Number(order.financials.platformCommission) || 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-foreground-muted">مستحق المطعم</span>
                  <span>{formatPrice(Number(order.financials.restaurantPayable) || 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-foreground-muted">أجرة المندوب</span>
                  <span>{formatPrice(Number(order.financials.courierEarning) || 0)}</span>
                </div>
              </div>
            </section>
          )}

          <footer className="mt-6 border-t border-glass-border pt-3 text-[10px] leading-5 text-foreground-muted">
            <p>
              هذه الفاتورة صادرة من نظام دغري للتوصيل وتعكس بيانات الطلب المسجلة على الخادم.
              أي تصحيح مالي بعد التسليم يُسجَّل كقيد مستقل في كشف الحساب.
            </p>
            <p className="mt-1">رقم الفاتورة {invoiceNumber} · {new Date().toLocaleDateString("ar-EG")}</p>
          </footer>
        </article>
      )}
    </main>
  );
}
