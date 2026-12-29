import { describe, it, expect, beforeEach, vi } from "vitest";

// ✅ محاكاة طبقة Cloud Functions — لا نلمس الشبكة في اختبارات الوحدة
const checkPromoCodeMock = vi.fn();
vi.mock("@/lib/orders", () => ({
  checkPromoCode: (...args: unknown[]) => checkPromoCodeMock(...args),
}));

// ✅ محاكاة تهيئة Firebase — getAuth يرفض بيئة node (يتطلب متصفحاً)؛
//    والاختبارات لا تستدعي عمليات Firestore فعلياً
vi.mock("@/lib/firebase", () => ({
  default: {},
  app: {},
  db: {},
  auth: {},
  functions: {},
  storage: {},
}));

import { useCartStore } from "./useCartStore";
import { useDataStore } from "./useDataStore";
import type { Dish, Zone } from "@/types/database";

const dish = (id: string, price: number): Dish => ({
  id,
  restaurantId: "r1",
  name: `طبق ${id}`,
  description: "",
  price,
  category: "رئيسية",
  available: true,
});

const zone = (id: string, fee: number): Zone => ({
  id,
  name: `منطقة ${id}`,
  deliveryFee: fee,
  active: true,
});

beforeEach(() => {
  useCartStore.getState().clearCart();
  useCartStore.setState({
    selectedZoneId: "z1",
    appliedPromo: null,
    appliedPromoPercent: null,
    appliedPromoRule: null,
  });
  useDataStore.setState({
    dishes: [dish("a", 20), dish("b", 30)],
    zones: [zone("z1", 10)],
  });
  checkPromoCodeMock.mockReset();
});

describe("useCartStore — سير السلة", () => {
  it("أول إضافة تربط السلة بالمطعم", () => {
    const r = useCartStore.getState().addToCart("a", "r1");
    expect(r.ok).toBe(true);
    expect(useCartStore.getState().cartRestaurantId).toBe("r1");
  });

  it("إضافة من مطعم آخر تُرفض بإشعار تعارض", () => {
    useCartStore.getState().addToCart("a", "r1");
    const r = useCartStore.getState().addToCart("b", "r2");
    expect(r.ok).toBe(false);
    expect(r.conflict).toBe(true);
  });

  it("نفس الطبق بنفس الملاحظات والإضافات يُدمج كمياً لا يُكرَّر سطراً", () => {
    useCartStore.getState().addToCart("a", "r1", "", [{ id: "x", name: "جبنة", price: 5 }]);
    useCartStore.getState().addToCart("a", "r1", "", [{ id: "x", name: "جبنة", price: 5 }]);
    const cart = useCartStore.getState().cart;
    expect(cart).toHaveLength(1);
    expect(cart[0].quantity).toBe(2);
  });

  it("إضافات مختلفة تصنع سطرين مستقلين", () => {
    useCartStore.getState().addToCart("a", "r1", "", [{ id: "x", name: "جبنة", price: 5 }]);
    useCartStore.getState().addToCart("a", "r1", "", [{ id: "y", name: "صوص", price: 3 }]);
    expect(useCartStore.getState().cart).toHaveLength(2);
  });

  it("replaceCartAndAdd يستبدل السلة ويصفر الخصم المطبّق", async () => {
    useCartStore.getState().addToCart("a", "r1");
    useCartStore.setState({ appliedPromo: "SAVE", appliedPromoPercent: 10 });

    useCartStore.getState().replaceCartAndAdd("b", "r9");

    const s = useCartStore.getState();
    expect(s.cartRestaurantId).toBe("r9");
    expect(s.cart).toHaveLength(1);
    expect(s.appliedPromo).toBeNull();
    expect(s.appliedPromoPercent).toBeNull();
  });

  it("updateQuantity بصفر يحذف الصنف", () => {
    useCartStore.getState().addToCart("a", "r1");
    useCartStore.getState().updateQuantity("a", 0);
    expect(useCartStore.getState().cart).toHaveLength(0);
    expect(useCartStore.getState().cartRestaurantId).toBeNull();
  });
});

describe("useCartStore — أكواد الخصم (عبر الخادم)", () => {
  it("كود صالح يُطبّق النسبة ويظهر في حساب الإجمالي", async () => {
    checkPromoCodeMock.mockResolvedValue({ ok: true, percentOff: 25 });
    useCartStore.getState().addToCart("a", "r1", "", [{ id: "x", name: "جبنة", price: 10 }]);

    const r = await useCartStore.getState().applyPromo("save");
    expect(r.ok).toBe(true);
    expect(r.message).toContain("25");

    const { subtotal, discount, total } = useCartStore.getState().getCartTotal();
    expect(subtotal).toBe(30);
    expect(discount).toBe(7.5);
    expect(total).toBe(32.5); // 30 - 7.5 + 10 توصيل
  });

  it("كود مرفوض من الخادم يُبلَّغ برسالة الخطأ ولا يغيّر الحالة", async () => {
    useCartStore.getState().addToCart("a", "r1");
    checkPromoCodeMock.mockResolvedValue({ ok: false, message: "كود غير صالح" });

    const r = await useCartStore.getState().applyPromo("BAD");
    expect(r.ok).toBe(false);
    expect(useCartStore.getState().appliedPromo).toBeNull();
    expect(useCartStore.getState().getCartTotal().discount).toBe(0);
  });

  it("الكود يُطبَّع بأحرف كبيرة قبل الإرسال", async () => {
    checkPromoCodeMock.mockResolvedValue({ ok: true, percentOff: 10 });
    await useCartStore.getState().applyPromo(" save ");
    expect(checkPromoCodeMock).toHaveBeenCalledWith(
      "SAVE",
      expect.objectContaining({ restaurantId: null, subtotal: 0 }),
    );
  });

  it("يرسل منطقة التوصيل المختارة مع التحقق من الكود (استهداف المناطق)", async () => {
    useCartStore.getState().addToCart("a", "r1");
    useCartStore.getState().setSelectedZoneId("z1");
    checkPromoCodeMock.mockResolvedValue({ ok: true, percentOff: 10 });
    await useCartStore.getState().applyPromo("ZONE10");
    expect(checkPromoCodeMock).toHaveBeenCalledWith(
      "ZONE10",
      expect.objectContaining({ zoneId: "z1", restaurantId: "r1" }),
    );
  });
});

// ============================================================================
// ✅ مفتاح نيّة الطلب (Idempotency): ثابت لإعادة المحاولة، جديد لأي طلب مختلف.
//    هذا ما يمنع إنشاء طلبين عند الضغط المزدوج، ويمنع إرجاع طلب قديم مكان طلب
//    جديد بعد تعديل السلة أو العنوان.
// ============================================================================
describe("مفتاح نيّة الطلب في السلة", () => {
  it("يعيد نفس المفتاح عندما لا يتغيّر محتوى الطلب", () => {
    useCartStore.getState().addToCart("a", "r1", "", [], 2);
    const first = useCartStore.getState().getCheckoutKey();
    const second = useCartStore.getState().getCheckoutKey();
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it("يولّد مفتاحاً جديداً عند تعديل بنود السلة", () => {
    useCartStore.getState().addToCart("a", "r1");
    const first = useCartStore.getState().getCheckoutKey();
    useCartStore.getState().addToCart("b", "r1");
    const second = useCartStore.getState().getCheckoutKey();
    expect(second).not.toBe(first);
  });

  it("يولّد مفتاحاً جديداً عند تغيير كمية صنف", () => {
    useCartStore.getState().addToCart("a", "r1", "", [], 1);
    const first = useCartStore.getState().getCheckoutKey();
    useCartStore.getState().updateQuantity("a", 3);
    const second = useCartStore.getState().getCheckoutKey();
    expect(second).not.toBe(first);
  });

  it("يولّد مفتاحاً جديداً عند تغيير عنوان التوصيل", () => {
    useCartStore.getState().addToCart("a", "r1");
    const first = useCartStore.getState().getCheckoutKey();
    useCartStore.getState().setDeliveryAddressDetails("شارع جديد 5");
    const second = useCartStore.getState().getCheckoutKey();
    expect(second).not.toBe(first);
  });

  it("يولّد مفتاحاً جديداً عند تغيير وقت الجدولة (نفس السلة)", () => {
    useCartStore.getState().addToCart("a", "r1");
    const first = useCartStore.getState().getCheckoutKey({
      scheduledFor: 1700000000000,
    });
    const same = useCartStore.getState().getCheckoutKey({
      scheduledFor: 1700000000000,
    });
    const later = useCartStore.getState().getCheckoutKey({
      scheduledFor: 1700007200000,
    });
    expect(same).toBe(first);
    expect(later).not.toBe(first);
  });

  it("يعيد استخدام نتيجة الطلب السابق لنفس الجدولة بدل رفضه", () => {
    useCartStore.getState().addToCart("a", "r1");
    const ctx = { scheduledFor: 1700000000000, paymentMethod: "CASH" };
    useCartStore.getState().getCheckoutKey(ctx);
    const fingerprint = useCartStore.getState().checkoutKeyFingerprint;
    expect(fingerprint).toBeTruthy();
    useCartStore.setState({ checkoutKey: "idem-1" });
    // نفس البصمة ⇒ يعيد نفس المفتاح (الخادم يعيد نتيجة الطلب السابق بدل رفضه)
    const second = useCartStore.getState().getCheckoutKey(ctx);
    expect(second).toBe("idem-1");
  });

  it("يولّد مفتاحاً جديداً عند تغيير الإحداثيات (عنوان مختلف لنفس النص)", () => {
    useCartStore.getState().addToCart("a", "r1");
    const first = useCartStore.getState().getCheckoutKey({ customerLat: 32.2211, customerLng: 35.2544 });
    const second = useCartStore.getState().getCheckoutKey({ customerLat: 32.2212, customerLng: 35.2544 });
    expect(second).not.toBe(first);
  });

  it("clearCart يصفّر المفتاح فلا يُعاد استخدامه لطلب لاحق", () => {
    useCartStore.getState().addToCart("a", "r1");
    useCartStore.getState().getCheckoutKey();
    useCartStore.getState().clearCart();
    expect(useCartStore.getState().checkoutKey).toBeNull();
    expect(useCartStore.getState().checkoutKeyFingerprint).toBeNull();
  });
});
