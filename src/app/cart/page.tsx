// src/app/cart/page.tsx
// ============================================================================
// التعديلات الجديدة:
// - ✅ حُذف <ScratchCard /> نهائياً (كان يفعّل كود "DAGHRI30" المخفي تلقائياً
//   بميكانيكية "اخدش واربح"). خانة كود الخصم اليدوية بقيت كما هي بالأسفل.
// - ✅ العنوان صار موحّداً مع صفحة البروفايل: يُملأ تلقائياً من
//   user.address عند فتح السلة إن لم يكن قد كُتب شيء بعد، مع زر
//   "استخدام عنواني المحفوظ" وعرض حالة GPS إن وُجدت إحداثيات محفوظة.
// - ✅ رسائل أوضح لحالة عدم وجود مناطق توصيل بعد.
// ============================================================================

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, Trash2, MapPin, Check, LocateFixed, CalendarClock } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { SwipeButton } from "@/components/checkout/SwipeButton";
import { useAppStore } from "@/store/useAppStore";
import { useCartStore } from "@/store/useCartStore";
import { formatPrice } from "@/constants/currency";
import { fetchAddresses, formatSavedAddress } from "@/lib/addresses";
import type { SavedAddress } from "@/types/database";
import { isWithinOpeningHours } from "@/lib/openingHours";
import { useFeatures, pickupAllowedFor, pointsToCurrency } from "@/lib/features";
import { FulfillmentToggle } from "@/components/cart/FulfillmentToggle";
import { PointsRedeemer } from "@/components/cart/PointsRedeemer";
import { TipSelector } from "@/components/cart/TipSelector";
import { PickupInfo } from "@/components/cart/PickupInfo";

function toLocalInputValue(ms: number): string {
  const d = new Date(ms);
  const local = new Date(ms - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export default function CartPage() {
  const router = useRouter();
  const {
    cart,
    cartRestaurantId,
    appliedPromo,
    user,
    getDish,
    getRestaurant,
    updateQuantity,
    removeFromCart,
    applyPromo,
    removePromo,
    placeOrder,
    getCartTotal,
    zones,
    selectedZoneId,
    setSelectedZoneId,
    deliveryAddressDetails,
    setDeliveryAddressDetails,
    orderNotes,
    setOrderNotes,
    fulfillmentMode,
    setFulfillmentMode,
    setPickupConfig,
    pointsToRedeem,
    setPointsToRedeem,
    tipAmount,
    setTipAmount,
  } = useAppStore();

  const totals = getCartTotal();
  const { subtotal, discount, deliveryFee } = totals;
  const { features } = useFeatures();
  const isPickup = fulfillmentMode === "pickup";
  // ✅ القيمة التقديرية لخصم النقاط — الخادم يعيد حسابها دائماً
  const pointsDiscount = pointsToCurrency(pointsToRedeem, features);
  const total = Math.max(0, Math.round((subtotal - discount - pointsDiscount + deliveryFee + totals.pickupFee) * 100) / 100);
  const tipTotal = isPickup ? 0 : tipAmount;

  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState("");
  const [promoMsg, setPromoMsg] = useState("");
  const [checkoutError, setCheckoutError] = useState("");
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState(() =>
    toLocalInputValue(Date.now() + 60 * 60_000),
  );

  const isAuthenticated = Boolean(user);

  // ✅ لا اختيار تلقائي لأول منطقة — كان يفرض رسم توصيل لم يوافق عليه
  //    الزبون. الاختيار الآن صريح من الشرائح بالأسفل.

  // ✅ توحيد العنوان مع البروفايل: إن كان عند المستخدم عنوان محفوظ ولم يكتب
  // شيئاً بعد بهذه الجلسة، نعبّئه تلقائياً (يقدر يعدّله وقتها براحته)
  useEffect(() => {
    if (!deliveryAddressDetails && user?.address) {
      setDeliveryAddressDetails(user.address);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.address]);

  // ✅ تحميل دفتر العناوين — لا نستبدل نصاً كتبه المستخدم للتو
  useEffect(() => {
    if (!user?.uid) {
      setSavedAddresses([]);
      return;
    }
    let alive = true;
    fetchAddresses(user.uid)
      .then((list) => {
        if (!alive) return;
        setSavedAddresses(list);
        if (deliveryAddressDetails.trim().length < 3 && list.length > 0) {
          const preferred =
            list.find((a) => a.id === user.defaultAddressId) || list[0];
          setSelectedAddressId(preferred.id);
          setDeliveryAddressDetails(formatSavedAddress(preferred));
          if (preferred.zoneId) setSelectedZoneId(preferred.zoneId);
        }
      })
      .catch((e) => console.warn("addresses load failed", e));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  // ✅ مزامنة إعدادات الاستلام من المنصة + إرجاع الوضع للتوصيل إن أُغلق للمطعم
  useEffect(() => {
    setPickupConfig({ fee: features.pickup.fee, minOrder: features.pickup.minOrder });
    if (isPickup && !pickupAllowedFor(features, cartRestaurantId)) {
      setFulfillmentMode("delivery");
      setPointsToRedeem(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [features.pickup.fee, features.pickup.minOrder, cartRestaurantId, isPickup]);

  // ✅ لا إكرامية على طلبات الاستلام ولا على طلبات غير مؤهلة
  useEffect(() => {
    if (isPickup && tipAmount > 0) setTipAmount(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPickup]);

  const hasZone = Boolean(selectedZoneId);
  const hasAddressDetails = Boolean(deliveryAddressDetails.trim().length >= 3);
  const canCheckout = Boolean(
    isAuthenticated
      && cart.length > 0
      && (isPickup || (hasZone && hasAddressDetails)),
  );
  const cartRestaurant = getRestaurant(cartRestaurantId || "");

  const applySavedAddress = (address: SavedAddress) => {
    setSelectedAddressId(address.id);
    setDeliveryAddressDetails(formatSavedAddress(address));
    if (address.zoneId) setSelectedZoneId(address.zoneId);
  };

  const useSavedAddress = () => {
    const preferred =
      savedAddresses.find((a) => a.id === user?.defaultAddressId) || savedAddresses[0];
    if (preferred) {
      applySavedAddress(preferred);
      return;
    }
    if (user?.address) setDeliveryAddressDetails(user.address);
  };

  const handleConfirm = async () => {
    let scheduledFor: number | null = null;
    if (scheduleEnabled) {
      const ms = new Date(scheduledLocal).getTime();
      if (!Number.isFinite(ms) || ms < Date.now() + 45 * 60_000) {
        setCheckoutError("اختر وقتاً بعد 45 دقيقة على الأقل");
        return false;
      }
      scheduledFor = ms;
      const restaurant = cartRestaurantId ? getRestaurant(cartRestaurantId) : null;
      if (
        restaurant &&
        restaurant.openingHours &&
        !isWithinOpeningHours(restaurant.openingHours, new Date(ms))
      ) {
        setCheckoutError("الوقت المختار خارج ساعات عمل المطعم");
        return false;
      }
    }
    const result = await placeOrder(undefined, scheduledFor);
    if (!result.ok) {
      setCheckoutError(result.message || "");
      return false;
    }
    setCheckoutError("");
    router.push("/order-tracking");
    return true;
  };

  const visibleCart = cart.filter((item) => getDish(item.dishId));

  const checkoutLabel = !isAuthenticated
    ? "يتطلب تسجيل الدخول"
    : isPickup
      ? "اسحب لتأكيد طلب الاستلام"
      : !hasZone
        ? "اختر منطقة التوصيل"
        : !hasAddressDetails
          ? "أضف تفاصيل العنوان"
          : "اسحب لتأكيد الطلب";

  return (
    <AppShell>
      <div className="mb-4">
        <h1 className="text-2xl font-extrabold text-foreground">السلة</h1>
        {cartRestaurant && (
          <p className="mt-1 text-sm text-foreground-muted">
            تطلب من{" "}
            <span className="font-semibold text-primary">
              {cartRestaurant.name}
            </span>
          </p>
        )}
      </div>

      {visibleCart.length > 0 && (
        <FulfillmentToggle
          features={features}
          restaurantId={cartRestaurantId}
          restaurantName={cartRestaurant?.name}
          value={fulfillmentMode}
          onChange={(mode) => {
            setFulfillmentMode(mode);
            if (mode === "pickup") {
              setPointsToRedeem(0);
              setTipAmount(0);
            }
          }}
          subTotal={subtotal}
        />
      )}

      {visibleCart.length === 0 ? (
        <div className="glass space-y-3 rounded-3xl px-5 py-10 text-center">
          <p className="text-base font-semibold text-foreground">
            سلتك فارغة
          </p>
          <p className="text-sm text-foreground-muted">
            اختر مطعمًا، أضف أطباقًا، ثم اسحب للتأكيد.
          </p>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="no-select touch-target mt-2 inline-flex rounded-2xl bg-primary px-5 py-3 text-sm font-bold text-white"
          >
            تصفح المطاعم
          </button>
        </div>
      ) : (
        <>
          <ul className="mb-5 space-y-3">
            <AnimatePresence initial={false}>
              {visibleCart.map((item) => {
                const dish = getDish(item.dishId)!;
                // ✅ مفتاح فريد لكل نسخة (ملاحظات/إضافات مختلفة) — سابقاً
                //    key={item.dishId} كان يسبب مفاتيح مكررة لنفس الطبق
                const itemKey = `${item.dishId}::${item.notes || ""}::${JSON.stringify(item.selectedAddons || [])}`;
                return (
                  <motion.li
                    key={itemKey}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -24 }}
                    className="glass flex gap-3 rounded-3xl p-3"
                  >
                    <div
                      className={`size-16 shrink-0 rounded-2xl bg-gradient-to-br ${dish.gradient || "from-gray-600 to-gray-800"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-foreground">
                            {dish.name}
                          </p>
                          {item.notes && (
                            <p className="text-[11px] text-amber-400 bg-amber-400/10 rounded-md px-1.5 py-0.5 mt-0.5 w-fit">
                              📝 {item.notes}
                            </p>
                          )}
                          <p className="text-xs text-foreground-muted">
                            {dish.category}
                          </p>
                          <p className="text-sm text-primary">
                            {formatPrice(dish.price + (item.selectedAddons?.reduce((s, a) => s + a.price, 0) || 0))}
                          </p>
                          {item.selectedAddons && item.selectedAddons.length > 0 && (
                            <p className="text-[10px] text-foreground-muted">
                              + {item.selectedAddons.map(a => a.name).join("، ")}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.dishId, item.notes || "", item.selectedAddons || [])}
                          className="no-select touch-target flex size-11 items-center justify-center rounded-xl text-foreground-muted hover:text-primary"
                          aria-label={`إزالة ${dish.name}`}
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                      <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-foreground/5 p-1">
                        <button
                          type="button"
                          className="no-select touch-target flex size-11 items-center justify-center rounded-full active:bg-foreground/10 transition-colors"
                          onClick={() =>
                            updateQuantity(item.dishId, item.quantity - 1, item.notes || "", item.selectedAddons || [])
                          }
                          aria-label="تقليل الكمية"
                        >
                          <Minus className="size-4" />
                        </button>
                        <span className="w-8 text-center text-sm font-bold">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          className="no-select touch-target flex size-11 items-center justify-center rounded-full active:bg-foreground/10 transition-colors"
                          onClick={() =>
                            updateQuantity(item.dishId, item.quantity + 1, item.notes || "", item.selectedAddons || [])
                          }
                          aria-label="زيادة الكمية"
                        >
                          <Plus className="size-4" />
                        </button>
                      </div>
                    </div>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>

          {isPickup && (
            <PickupInfo
              restaurantName={cartRestaurant?.name}
              address={cartRestaurant?.address}
              phone={cartRestaurant?.phone}
              prepMinutes={features.pickup.defaultPrepMinutes}
            />
          )}

          {/* قسم اختيار منطقة التوصيل + تفاصيل العنوان (موحّد مع البروفايل) */}
          <div className={`glass mb-5 rounded-3xl p-4 ${isPickup ? "hidden" : ""}`} dir="rtl">
            <div className="mb-3 flex items-center gap-2">
              <MapPin className="size-4 text-primary" />
              <p className="text-sm font-bold">التوصيل</p>
            </div>

            {!isAuthenticated ? (
              <button
                type="button"
                onClick={() => router.push("/login?next=/cart")}
                className="no-select touch-target w-full rounded-xl bg-primary/15 py-3 text-sm font-bold text-primary"
              >
                سجّل الدخول لإتمام الطلب
              </button>
            ) : (
              <>
                {savedAddresses.length > 0 && (
                  <div className="mb-3">
                    <p className="mb-2 text-xs font-bold text-foreground-muted">
                      عناوينك المحفوظة
                    </p>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {savedAddresses.map((address) => (
                        <button
                          key={address.id}
                          type="button"
                          onClick={() => applySavedAddress(address)}
                          className={`shrink-0 rounded-xl border px-3 py-2 text-right text-[11px] font-bold transition ${
                            selectedAddressId === address.id
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-glass-border bg-secondary text-foreground-muted"
                          }`}
                        >
                          <span className="block">{address.label}</span>
                          <span className="block font-normal">
                            {formatSavedAddress(address).slice(0, 38)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <p className="mb-2 text-xs font-bold text-foreground-muted">
                  اختر منطقتك
                </p>
                {zones.length === 0 ? (
                  <p className="mb-4 rounded-xl bg-secondary px-3 py-2.5 text-xs text-foreground-muted">
                    لا توجد مناطق توصيل مُضافة بعد من الإدارة. تواصل معنا أو
                    حاول لاحقاً.
                  </p>
                ) : (
                  <div className="-mx-4 mb-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <ul className="flex w-max gap-2 pb-1">
                      {zones.map((zone) => {
                        const isSelected = selectedZoneId === zone.id;
                        return (
                          <li key={zone.id}>
                            <button
                              type="button"
                              onClick={() => setSelectedZoneId(zone.id)}
                              className={`no-select touch-target flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2.5 text-xs font-bold transition-all ${
                                isSelected
                                  ? "bg-primary text-white shadow-[0_6px_20px_rgb(255_107_53_/_0.35)]"
                                  : "glass text-foreground-muted hover:text-foreground"
                              }`}
                            >
                              {isSelected && <Check className="size-3.5" />}
                              {zone.name} — {formatPrice(zone.deliveryFee)}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-bold text-foreground-muted">
                    تفاصيل العنوان (اسم الشارع، رقم المبنى، الطابق...)
                  </p>
                  {user?.address && (
                    <button
                      type="button"
                      onClick={useSavedAddress}
                      className="flex items-center gap-1 text-[11px] font-bold text-accent"
                    >
                      <LocateFixed className="size-3" />
                      استخدام عنواني المحفوظ
                    </button>
                  )}
                </div>
                <textarea
                  value={deliveryAddressDetails}
                  onChange={(e) => setDeliveryAddressDetails(e.target.value)}
                  placeholder="مثال: شارع رفيديا، عمارة الأمل، طابق 2"
                  rows={2}
                  className="w-full resize-none rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none placeholder:text-foreground-muted/60"
                />
                {(user?.lat != null || user?.locationLabel) && (
                  <p className="mt-1.5 text-[11px] text-foreground-muted">
                    📍 موقعك الدقيق محفوظ ({user.locationLabel || "GPS"}) —
                    سيُرفق تلقائياً مع الطلب لمساعدة المندوب على الوصول.
                  </p>
                )}
                {user?.lat == null && (
                  <p className="mt-1.5 text-[11px] text-foreground-muted">
                    لتحديد موقعك بدقة أكبر عبر GPS، فعّله من صفحة{" "}
                    <button
                      type="button"
                      onClick={() => router.push("/profile")}
                      className="font-bold text-accent underline"
                    >
                      الملف الشخصي
                    </button>
                    .
                  </p>
                )}
              </>
            )}
          </div>

          <div className="glass mb-5 rounded-3xl p-4">
            <label className="flex items-center justify-between gap-3 text-xs font-bold text-foreground-muted">
              <span className="flex items-center gap-2">
                <CalendarClock className="size-4 text-primary" /> جدولة الطلب
              </span>
              <input
                type="checkbox"
                checked={scheduleEnabled}
                onChange={(e) => setScheduleEnabled(e.target.checked)}
              />
            </label>
            {scheduleEnabled && (
              <div className="mt-3 space-y-2">
                <input
                  type="datetime-local"
                  value={scheduledLocal}
                  min={toLocalInputValue(Date.now() + 45 * 60_000)}
                  max={toLocalInputValue(Date.now() + 7 * 24 * 60 * 60_000)}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                  className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none"
                  aria-label="وقت التوصيل المطلوب"
                />
                <p className="text-[11px] leading-relaxed text-foreground-muted">
                  الحد الأدنى 45 دقيقة، والحد الأقصى 7 أيام. يُحرَّر الطلب
                  للمطبخ تلقائياً قبل الموعد حسب وقت التحضير، ولا يُقبل خارج
                  ساعات عمل المطعم.
                </p>
              </div>
            )}
          </div>

          <div className="glass mb-5 rounded-3xl p-4">
            <p className="mb-2 text-xs font-bold text-foreground-muted">
              ملاحظات عامة للطلب (للمطعم أو السائق)
            </p>
            <textarea
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="مثال: اتصل بي قبل الوصول، الباب مفتوح من اليمين..."
              rows={2}
              className="w-full resize-none rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none placeholder:text-foreground-muted/60"
            />
          </div>

          <PointsRedeemer
            features={features}
            isAuthenticated={isAuthenticated}
            foodValue={Math.max(0, subtotal - discount)}
            value={pointsToRedeem}
            onChange={setPointsToRedeem}
          />

          {!isPickup && (
            <TipSelector
              features={features}
              value={tipAmount}
              onChange={setTipAmount}
              disabled={!isAuthenticated}
            />
          )}

          {appliedPromo ? (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-2.5">
              <p className="text-xs font-bold text-accent">
                ✅ {appliedPromo} مطبّق — وفّر {formatPrice(discount)}
              </p>
              <button
                type="button"
                onClick={() => {
                  removePromo();
                  setPromoInput("");
                  setPromoMsg("");
                }}
                className="no-select touch-target shrink-0 rounded-lg bg-foreground/10 px-2.5 py-1 text-[11px] font-bold text-foreground-muted transition hover:text-danger"
                aria-label="إزالة كود الخصم"
              >
                إزالة ✕
              </button>
            </div>
          ) : (
            <div className="glass mb-5 flex gap-2 rounded-3xl p-3">
              <input
                value={promoInput}
                onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                placeholder="كود الخصم"
                className="min-w-0 flex-1 rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  setPromoMsg("جارٍ التحقق…");
                  const result = await applyPromo(promoInput);
                  setPromoMsg(result.message);
                }}
                className="no-select touch-target rounded-xl bg-primary px-4 text-sm font-bold text-white"
              >
                تطبيق
              </button>
            </div>
          )}
          {promoMsg && (
            <p className="mb-4 text-center text-xs text-foreground-muted">
              {promoMsg}
            </p>
          )}

          <div className="glass mb-5 space-y-2 rounded-3xl p-4 text-sm">
            <div className="flex justify-between text-foreground-muted">
              <span>المجموع الفرعي</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            <div className="flex justify-between text-foreground-muted">
              <span>{isPickup ? "رسم الاستلام" : "التوصيل"}</span>
              <span>{formatPrice(isPickup ? totals.pickupFee : deliveryFee)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-accent">
                <span>خصم ({appliedPromo})</span>
                <span>-{formatPrice(discount)}</span>
              </div>
            )}
            {pointsDiscount > 0 && (
              <div className="flex justify-between text-accent">
                <span>خصم النقاط ({pointsToRedeem} نقطة)</span>
                <span>-{formatPrice(pointsDiscount)}</span>
              </div>
            )}
            {tipTotal > 0 && (
              <div className="flex justify-between text-foreground-muted">
                <span>إكرامية نقدية للمندوب (لا تُحصَّل مع الطلب)</span>
                <span>{formatPrice(tipTotal)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-glass-border pt-2 text-base font-extrabold text-foreground">
              <span>الإجمالي</span>
              <span className="text-primary">{formatPrice(total)}</span>
            </div>
          </div>

          {checkoutError && (
            <p className="mb-3 text-center text-sm font-semibold text-danger" role="alert">
              {checkoutError}
            </p>
          )}

          <SwipeButton
            disabled={!canCheckout}
            label={checkoutLabel}
            onConfirm={handleConfirm}
          />
        </>
      )}
    </AppShell>
  );
}
