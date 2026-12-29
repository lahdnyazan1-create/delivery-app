"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { Order } from "@/types/database";
import { useAppStore } from "@/store/useAppStore";
import { STATUS_LABELS_AR } from "@/constants/orderStatuses";
import { playSound, triggerHaptic } from "@/lib/sound-haptics";
import { RotateCcw, PackageCheck, Star } from "lucide-react";
import { formatPrice } from "@/constants/currency";
import { useToastStore } from "@/store/useToastStore";
import { isWithinOpeningHours } from "@/lib/openingHours";
import type { DishAddon } from "@/types/database";

export default function OrderHistory() {
  const router = useRouter();
  const {
    orders,
    loading,
    addToCart,
    clearCart,
    getDish,
    setActiveOrder,
    restaurants,
  } = useAppStore();

  const handleQuickReOrder = async (
    orderItems: Order["items"],
    restaurantId: string,
  ) => {
    const restaurant = restaurants.find((r) => r.id === restaurantId);
    if (
      !restaurant ||
      restaurant.active !== true ||
      restaurant.acceptingOrders === false ||
      !isWithinOpeningHours(restaurant.openingHours)
    ) {
      useToastStore.getState().error("المطعم غير متاح للطلب حالياً");
      return;
    }

    // ✅ إعادة بناء السلة بأسعار وإضافات اليوم، وليس بأسعار الطلب القديم.
    const lines: {
      dishId: string;
      quantity: number;
      notes: string;
      addons: DishAddon[];
    }[] = [];
    const missing: string[] = [];
    let removedAddons = 0;

    for (const item of orderItems) {
      const dish = getDish(item.dishId || item.id || "");
      if (!dish || dish.available === false || dish.restaurantId !== restaurantId) {
        missing.push(item.name);
        continue;
      }
      const addons: DishAddon[] = [];
      for (const oldAddon of item.selectedAddons || []) {
        const current = (dish.addons || []).find((a) => a.id === oldAddon.id);
        if (current) addons.push({ ...current });
        else removedAddons++;
      }
      lines.push({
        dishId: dish.id,
        quantity: Math.max(1, Number(item.quantity) || 1),
        notes: String(item.notes || "").slice(0, 300),
        addons,
      });
    }

    if (lines.length === 0) {
      useToastStore.getState().error(
        "كل أصناف هذا الطلب غير متاحة حالياً — تصفّح القائمة الجديدة",
      );
      return;
    }

    if (missing.length > 0 || removedAddons > 0) {
      const details = [
        missing.length > 0
          ? `غير متاح: ${missing.slice(0, 4).join("، ")}${missing.length > 4 ? "…" : ""}`
          : "",
        removedAddons > 0 ? `أُزيلت ${removedAddons} إضافة لم تعد موجودة` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const ok = await useToastStore.getState().confirm({
        title: "بعض الأصناف تغيّرت",
        message: `${details}. هل تريد إضافة الأصناف المتاحة فقط بأسعارها الحالية؟`,
        confirmText: "متابعة",
        danger: true,
      });
      if (!ok) return;
    }

    playSound("add");
    triggerHaptic("medium");
    clearCart();
    for (const line of lines) {
      const result = addToCart(
        line.dishId,
        restaurantId,
        line.notes,
        line.addons,
        line.quantity,
      );
      if (!result.ok) {
        useToastStore.getState().error(result.message || "تعذّر بناء السلة");
        return;
      }
    }
    useToastStore.getState().success("أُعيد بناء السلة بأسعار اليوم — راجعها قبل الدفع");
    router.push("/cart");
  };

  // ✅ التقييم يحدث من صفحة التتبع (تفتح نافذة التقييم تلقائياً للطلب المُسلَّم)
  const handleRate = (order: Order) => {
    setActiveOrder(order);
    router.push("/order-tracking");
  };

  if (loading) {
    return (
      <div className="p-4 text-center text-xs text-foreground-muted">
        جاري تحميل سجل الطلبات...
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="glass rounded-2xl p-6 text-center" dir="rtl">
        <PackageCheck className="mx-auto mb-2 size-8 text-foreground-muted opacity-50" />
        <p className="text-sm font-bold">لا توجد طلبات سابقة حتى الآن</p>
        <p className="text-xs text-foreground-muted">اطلب وجبتك الأولى لتظهر هنا!</p>
      </div>
    );
  }

  return (
    <div className="space-y-3" dir="rtl">
      <h3 className="text-sm font-bold px-1">سجل الطلبات وإعادة الطلب السريع 📜</h3>
      {orders.map((order) => (
        <div key={order.id} className="glass rounded-2xl p-4 transition-all hover:bg-foreground/5">
          <div className="flex items-center justify-between border-b border-glass-border pb-2 mb-3">
            <div>
              <span className="text-xs font-bold text-primary block">طلب #{order.id?.slice(0, 6) ?? ""}</span>
              <span className="text-[10px] text-foreground-muted">
                {order.createdAt ? new Date(order.createdAt).toLocaleDateString("ar-EG") : "مؤخراً"}
              </span>
            </div>
            <span className="rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-bold text-primary">
              {STATUS_LABELS_AR[order.status] ?? order.status}
            </span>
          </div>

          <ul className="mb-3 space-y-1">
            {order.items.map((item, idx) => (
              <li key={idx} className="flex justify-between text-xs text-foreground-muted">
                <span>{item.quantity}x {item.name}</span>
                <span>{formatPrice(item.price * item.quantity)}</span>
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-between border-t border-glass-border pt-2">
            <div>
              <span className="text-[10px] text-foreground-muted block">المجموع</span>
              <span className="text-sm font-extrabold text-foreground">{formatPrice(order.total)}</span>
            </div>
            <div className="flex items-center gap-2">
              {/* ✅ تقييم طلب مُسلَّم لم يُقيَّم بعد — يظهر بجانب إعادة الطلب */}
              {order.status === "Delivered" && !order.ratedAt && (
                <button
                  type="button"
                  onClick={() => handleRate(order)}
                  className="no-select touch-target flex items-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-bold text-white shadow-sm active:scale-95 transition-all"
                >
                  <Star className="size-3.5 fill-current" />
                  <span>قيّم</span>
                </button>
              )}
              {/* ✅ تقييم المندوب منفصل عن تقييم المطعم — مرة واحدة لكل طلب */}
              {order.status === "Delivered"
                && order.ratedAt
                && order.courierId
                && order.fulfillmentMode !== "pickup"
                && !order.driverRatedAt && (
                <button
                  type="button"
                  onClick={() => handleRate(order)}
                  className="no-select touch-target flex items-center gap-1.5 rounded-xl bg-secondary px-3 py-2 text-xs font-bold text-accent shadow-sm active:scale-95 transition-all"
                >
                  <Star className="size-3.5" />
                  <span>قيّم المندوب</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleQuickReOrder(order.items, order.restaurantId)}
                className="no-select touch-target flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-white shadow-sm active:scale-95 transition-all"
              >
                <RotateCcw className="size-3.5" />
                <span>إعادة الطلب ⚡</span>
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
