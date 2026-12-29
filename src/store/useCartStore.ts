import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { CartItem } from "@/types/database";
import { calcTotals } from "@/lib/calcTotals";
import { checkPromoCode } from "@/lib/orders";
import { useDataStore } from "./useDataStore";

export interface CheckoutContext {
  scheduledFor?: number | null;
  paymentMethod?: string | null;
  customerLat?: number | null;
  customerLng?: number | null;
  fulfillmentMode?: "delivery" | "pickup" | null;
  pointsToRedeem?: number | null;
  tipAmount?: number | null;
}

interface CartState {
  cart: CartItem[];
  cartRestaurantId: string | null;
  appliedPromo: string | null;
  /** نسبة الخصم المُتحقَّق منها من الخادم عبر checkPromo — مصدر الحقيقة للحساب */
  appliedPromoPercent: number | null;
  /** قاعدة الخصم الكاملة (ثابت/سقف/حد أدنى) بعد تحقق الخادم */
  appliedPromoRule: import("@/lib/calcTotals").AppliedPromoRule | null;
  selectedZoneId: string | null;
  deliveryAddressDetails: string;
  orderNotes: string;
  /** ✅ وضع التسليم: توصيل (افتراضي) أو استلام من المطعم */
  fulfillmentMode: "delivery" | "pickup";
  /** ✅ رسم الاستلام المقروء من إعدادات الميزات (لعرض الإجمالي فقط) */
  pickupFee: number;
  /** ✅ الحد الأدنى لطلبات الاستلام */
  pickupMinOrder: number;
  /** ✅ نقاط يرغب العميل باستبدالها — الخادم يعيد حساب القيمة */
  pointsToRedeem: number;
  /** ✅ إكرامية نقدية للمندوب */
  tipAmount: number;
  /** ✅ مفتاح ثابت لنفس نيّة الطلب — يمنع إنشاء طلبين */
  checkoutKey: string | null;
  /** ✅ بصمة محتوى الطلب المرتبطة بالمفتاح: تغيّر السلة/العنوان = نيّة جديدة */
  checkoutKeyFingerprint: string | null;

  /** ✅ مفتاح نيّة الطلب — يشمل كل ما يغيّر الطلب فعلياً (ومنها الجدولة) */
  getCheckoutKey: (context?: CheckoutContext) => string;

  addToCart: (dishId: string, restaurantId: string, notes?: string, selectedAddons?: any[], quantity?: number) => { ok: boolean; message?: string; conflict?: boolean };
  replaceCartAndAdd: (dishId: string, restaurantId: string, notes?: string, selectedAddons?: any[], quantity?: number) => void;
  removeFromCart: (dishId: string, notes?: string, selectedAddons?: any[]) => void;
  updateQuantity: (dishId: string, quantity: number, notes?: string, selectedAddons?: any[]) => void;
  clearCart: () => void;
  applyPromo: (code: string) => Promise<{ ok: boolean; message: string }>;
  removePromo: () => void;
  setSelectedZoneId: (zoneId: string | null) => void;
  setDeliveryAddressDetails: (details: string) => void;
  setOrderNotes: (notes: string) => void;
  setFulfillmentMode: (mode: "delivery" | "pickup") => void;
  setPickupConfig: (config: { fee: number; minOrder: number }) => void;
  setPointsToRedeem: (points: number) => void;
  setTipAmount: (amount: number) => void;
  getCartTotal: () => {
    subtotal: number;
    discount: number;
    deliveryFee: number;
    pickupFee: number;
    total: number;
  };
}

/**
 * ✅ بصمة ثابتة لمحتوى نيّة الطلب (بدون أسعار — الخادم هو من يحسب المال).
 *    الغرض منها فقط: هل هذه إعادة محاولة لنفس الطلب أم طلب جديد؟
 */
function cartFingerprint(
  state: {
    cart: CartItem[];
    cartRestaurantId: string | null;
    appliedPromo: string | null;
    selectedZoneId: string | null;
    deliveryAddressDetails: string;
    orderNotes: string;
    fulfillmentMode?: "delivery" | "pickup";
    pointsToRedeem?: number;
    tipAmount?: number;
  },
  context: CheckoutContext = {},
): string {
  const round6 = (n: unknown) => {
    const value = Number(n);
    return Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null;
  };
  const items = state.cart
    .map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      notes: (item.notes || "").trim(),
      addons: (item.selectedAddons || [])
        .map((a: any) => ({
          id: a?.id ?? null,
          // السعر يدخل البصمة كما يرسله العميل، والخادم يعيد حسابه دائماً
          price: Math.round((Number(a?.price) || 0) * 100) / 100,
        }))
        .sort((a: any, b: any) => `${a.id}:${a.price}`.localeCompare(`${b.id}:${b.price}`)),
    }))
    .sort((a, b) =>
      a.dishId === b.dishId
        ? JSON.stringify(a).localeCompare(JSON.stringify(b))
        : a.dishId.localeCompare(b.dishId),
    );
  // ✅ نفس قائمة الحقول التي يبصمها الخادم — أي تغيير فيها = نيّة طلب جديدة
  return JSON.stringify({
    r: state.cartRestaurantId,
    p: state.appliedPromo,
    z: state.selectedZoneId,
    a: state.deliveryAddressDetails.trim(),
    n: state.orderNotes.trim(),
    fm: state.fulfillmentMode || "delivery",
    pt: Math.max(0, Math.floor(Number(state.pointsToRedeem) || 0)),
    tp: Math.max(0, Math.round((Number(state.tipAmount) || 0) * 100) / 100),
    pm: (context.paymentMethod || "CASH").toString(),
    sf: context.scheduledFor ? Math.floor(Number(context.scheduledFor)) : null,
    lat: round6(context.customerLat),
    lng: round6(context.customerLng),
    i: items,
  });
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      cart: [],
      cartRestaurantId: null,
      appliedPromo: null,
      appliedPromoPercent: null,
      appliedPromoRule: null,
      selectedZoneId: null,
      deliveryAddressDetails: "",
      orderNotes: "",
      fulfillmentMode: "delivery",
      pickupFee: 0,
      pickupMinOrder: 0,
      pointsToRedeem: 0,
      tipAmount: 0,
      checkoutKey: null,
      checkoutKeyFingerprint: null,

      // ✅ المفتاح ثابت ما دامت نيّة الطلب نفسها (نفس السلة/الكود/المنطقة/
      //    العنوان)، ويُستبدل تلقائياً عند أي تغيير. بهذا: الضغط المزدوج أو
      //    إعادة المحاولة بعد انقطاع الشبكة لا تُنشئ طلباً ثانياً، وتعديل
      //    السلة لا يُعيد طلباً قديماً على أنه الطلب الجديد.
      getCheckoutKey: (context?: CheckoutContext) => {
        const state = get();
        const fingerprint = cartFingerprint(state, context);
        if (state.checkoutKey && state.checkoutKeyFingerprint === fingerprint) {
          return state.checkoutKey;
        }
        const key =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        set({ checkoutKey: key, checkoutKeyFingerprint: fingerprint });
        return key;
      },

      addToCart: (dishId, restaurantId, notes = "", selectedAddons = [], quantity = 1) => {
        const state = get();
        if (state.cartRestaurantId && state.cartRestaurantId !== restaurantId) {
          return { ok: false, message: "سلتك تحتوي أصناف من مطعم آخر", conflict: true };
        }

        const safeQuantity = Math.max(1, Math.floor(quantity));
        // ✅ مقارنة الإضافات كمعرّف فريد لمنع دمج أصناف لها إضافات مختلفة
        const addonsKey = JSON.stringify(selectedAddons || []);
        const existingIndex = state.cart.findIndex(
          (item) => item.dishId === dishId && (item.notes || "") === notes && JSON.stringify(item.selectedAddons || []) === addonsKey
        );

        let newCart;
        if (existingIndex !== -1) {
          newCart = state.cart.map((item, index) =>
            index === existingIndex ? { ...item, quantity: item.quantity + safeQuantity } : item,
          );
        } else {
          newCart = [...state.cart, { dishId, quantity: safeQuantity, notes, selectedAddons }];
        }
        set({ cart: newCart, cartRestaurantId: restaurantId });
        return { ok: true };
      },

      replaceCartAndAdd: (dishId, restaurantId, notes = "", selectedAddons = [], quantity = 1) => {
        // ✅ يجب تصفير النسبة أيضاً — إبقاؤها كان يعرض خصماً وهمياً على السلة
        //    الجديدة لا يعترف به الخادم وقت الطلب
        set({ cart: [{ dishId, quantity: Math.max(1, Math.floor(quantity)), notes, selectedAddons }], cartRestaurantId: restaurantId, appliedPromo: null, appliedPromoPercent: null, appliedPromoRule: null, checkoutKey: null, checkoutKeyFingerprint: null });
      },

      // ✅ الحذف/التعديل يُميّزان نسخ الطبق (ملاحظات/إضافات مختلفة) —
      //    سابقاً كان حذف نسخة واحدة يحذف كل نسخ الطبق نفسه
      removeFromCart: (dishId, notes = "", selectedAddons = []) => {
        const { cart } = get();
        const addonsKey = JSON.stringify(selectedAddons || []);
        const newCart = cart.filter(
          (item) => !(item.dishId === dishId && (item.notes || "") === notes && JSON.stringify(item.selectedAddons || []) === addonsKey),
        );
        set({ cart: newCart, cartRestaurantId: newCart.length === 0 ? null : get().cartRestaurantId });
      },

      updateQuantity: (dishId, quantity, notes = "", selectedAddons = []) => {
        const addonsKey = JSON.stringify(selectedAddons || []);
        if (quantity <= 0) { get().removeFromCart(dishId, notes, selectedAddons); return; }
        const { cart } = get();
        const newCart = cart.map((item) =>
          item.dishId === dishId && (item.notes || "") === notes && JSON.stringify(item.selectedAddons || []) === addonsKey
            ? { ...item, quantity }
            : item,
        );
        set({ cart: newCart });
      },

      clearCart: () => { set({ cart: [], cartRestaurantId: null, appliedPromo: null, appliedPromoPercent: null, appliedPromoRule: null, checkoutKey: null, checkoutKeyFingerprint: null }); },

      // ✅ التحقق يتم عبر checkPromo Cloud Function — لم تعد قائمة الأكواد
      //    تُقرأ من العميل إطلاقاً (خصوصية + استحالة التعداد)
      applyPromo: async (code) => {
        const trimmed = code.trim().toUpperCase();
        if (!trimmed) return { ok: false, message: "أدخل كود الخصم" };
        const { subtotal } = get().getCartTotal();
        const result = await checkPromoCode(trimmed, {
          restaurantId: get().cartRestaurantId,
          subtotal,
          // ✅ الكود قد يكون مقيّداً بمناطق — نرسل المنطقة المختارة
          zoneId: get().selectedZoneId,
        });
        if (!result.ok) return { ok: false, message: result.message };
        const rule: import("@/lib/calcTotals").AppliedPromoRule | null =
          result.discountType
            ? {
                discountType: result.discountType,
                percentOff: result.percentOff,
                amountOff: result.amountOff,
                maxDiscount: result.maxDiscount ?? null,
              }
            : null;
        set({
          appliedPromo: trimmed,
          appliedPromoPercent: result.percentOff,
          appliedPromoRule: rule,
        });
        const label =
          result.discountType === "fixed"
            ? `${result.amountOff || 0}`
            : `${result.percentOff}%`;
        return { ok: true, message: `تم تطبيق الخصم (${label})` };
      },

      removePromo: () =>
        set({ appliedPromo: null, appliedPromoPercent: null, appliedPromoRule: null }),
      setSelectedZoneId: (zoneId) => set({ selectedZoneId: zoneId }),
      setDeliveryAddressDetails: (details) => set({ deliveryAddressDetails: details }),
      setOrderNotes: (notes) => set({ orderNotes: notes }),

      getCartTotal: () => {
        const {
          cart, appliedPromoPercent, appliedPromoRule, selectedZoneId,
          fulfillmentMode, pickupFee,
        } = get();
        const { dishes, zones } = useDataStore.getState();
        const zone = zones.find((z) => z.id === selectedZoneId);
        // ✅ طلب الاستلام بلا رسم توصيل — الرسم المركزي فقط (غالباً 0)
        const isPickup = fulfillmentMode === "pickup";
        const deliveryFee = isPickup ? 0 : zone ? zone.deliveryFee : 0;
        const totals = calcTotals(
          cart,
          dishes,
          appliedPromoPercent,
          deliveryFee,
          appliedPromoRule,
        );
        const fee = isPickup ? Math.max(0, Number(pickupFee) || 0) : 0;
        return {
          ...totals,
          deliveryFee,
          pickupFee: fee,
          total: Math.round((totals.subtotal - totals.discount + deliveryFee + fee) * 100) / 100,
        };
      },

      setFulfillmentMode: (mode) => set({ fulfillmentMode: mode === "pickup" ? "pickup" : "delivery" }),
      setPickupConfig: (config) => set({
        pickupFee: Math.max(0, Number(config.fee) || 0),
        pickupMinOrder: Math.max(0, Number(config.minOrder) || 0),
      }),
      setPointsToRedeem: (points) => set({ pointsToRedeem: Math.max(0, Math.floor(Number(points) || 0)) }),
      setTipAmount: (amount) => set({ tipAmount: Math.max(0, Math.round((Number(amount) || 0) * 100) / 100) }),
    }),
    {
      name: "daghri-cart",
      storage: createJSONStorage(() => localStorage),
      // ✅ نفس إصلاح hydration — سلة/عنوان/منطقة محفوظة كانت تُسترجع
      //    قبل أول رسم فتختلف قيم input عن HTML الخادم (React #422)
      skipHydration: true,
      partialize: (state) => ({
        cart: state.cart,
        cartRestaurantId: state.cartRestaurantId,
        appliedPromo: state.appliedPromo,
        appliedPromoPercent: state.appliedPromoPercent,
        appliedPromoRule: state.appliedPromoRule,
        selectedZoneId: state.selectedZoneId,
        deliveryAddressDetails: state.deliveryAddressDetails,
        orderNotes: state.orderNotes,
        fulfillmentMode: state.fulfillmentMode,
        pointsToRedeem: state.pointsToRedeem,
        tipAmount: state.tipAmount,
        checkoutKey: state.checkoutKey,
        checkoutKeyFingerprint: state.checkoutKeyFingerprint,
      }),
    },
  ),
);
