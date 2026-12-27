import { getFunctions, httpsCallable } from "firebase/functions";
import app from "./firebase";
import type { Order, OrderStatus, CartItem, PaymentMethod } from "@/types/database";

const FUNCTIONS_REGION = "europe-west1";
const functionsRegional = getFunctions(app, FUNCTIONS_REGION);

export interface PlaceOrderPayload {
  restaurantId: string;
  items: { dishId: string; quantity: number; notes?: string; selectedAddons?: any[] }[];
  promoCode?: string | null;
  idempotencyKey: string;
  zoneId: string;
  deliveryAddressDetails: string;
  orderNotes?: string;
  customerLat?: number | null;
  customerLng?: number | null;
  paymentMethod?: PaymentMethod;
  scheduledFor?: number | null;
}

export interface PlaceOrderResponse {
  ok: boolean;
  orderId: string;
  order: Order;
}

const placeOrderFn = httpsCallable<PlaceOrderPayload, PlaceOrderResponse>(
  functionsRegional,
  "placeOrder",
);

export async function placeOrder(params: {
  restaurantId: string;
  cart: CartItem[];
  promoCode?: string | null;
  zoneId: string;
  deliveryAddressDetails: string;
  orderNotes?: string;
  paymentMethod?: PaymentMethod;
  customerLat?: number | null;
  customerLng?: number | null;
  idempotencyKey?: string;
  scheduledFor?: number | null;
}): Promise<{ ok: true; orderId: string; order: Order } | { ok: false; message: string }> {
  const { restaurantId, cart, promoCode = null, zoneId, deliveryAddressDetails, orderNotes, paymentMethod, customerLat = null, customerLng = null, idempotencyKey, scheduledFor = null } = params;

  if (cart.length === 0) return { ok: false, message: "السلة فارغة" };
  if (!restaurantId) return { ok: false, message: "لم يتم تحديد مطعم" };
  if (!zoneId) return { ok: false, message: "يجب اختيار منطقة التوصيل" };
  if (!deliveryAddressDetails || deliveryAddressDetails.trim().length < 3) return { ok: false, message: "يرجى إدخال تفاصيل العنوان" };

  try {
    const response = await placeOrderFn({
      restaurantId,
      // ✅ إرسال الإضافات للسيرفر ليقوم بحساب سعرها الفعلي
      items: cart.map((c) => ({ dishId: c.dishId, quantity: c.quantity, notes: c.notes || "", selectedAddons: c.selectedAddons || [] })),
      promoCode,
      idempotencyKey: idempotencyKey || generateIdempotencyKey(),
      zoneId,
      deliveryAddressDetails: deliveryAddressDetails.trim(),
      orderNotes: orderNotes?.trim() || "",
      paymentMethod,
      customerLat,
      customerLng,
      scheduledFor,
    });

    const { orderId, order } = response.data;
    return { ok: true, orderId, order };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشل إنشاء الطلب") };
  }
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface UpdateOrderStatusPayload {
  orderId: string;
  newStatus: OrderStatus;
  targetDriverId?: string;
}

export interface UpdateOrderStatusResponse { ok: boolean; }

const updateOrderStatusFn = httpsCallable<UpdateOrderStatusPayload, UpdateOrderStatusResponse>(functionsRegional, "updateOrderStatus");

export async function updateOrderStatus(orderId: string, newStatus: OrderStatus): Promise<{ ok: boolean; message?: string }> {
  try {
    await updateOrderStatusFn({ orderId, newStatus });
    return { ok: true };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشل تحديث الحالة") };
  }
}

export async function claimOrder(orderId: string): Promise<{ ok: boolean; message: string }> {
  try {
    // ✅ الاستلام من البطاقة العامة = إسناد (Assigned)، لا استلام الطعام.
    //    المندوب يؤكد الاستلام الحقيقي من المطعم بخطوة PickedUp.
    const updateOrderStatusFn = httpsCallable<UpdateOrderStatusPayload, UpdateOrderStatusResponse>(functionsRegional, "updateOrderStatus");
    await updateOrderStatusFn({ orderId, newStatus: "Assigned" });
    return { ok: true, message: "تم إسناد الطلب إليك — توجه للمطعم" };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشل الاستلام") };
  }
}

export async function assignDriverToOrder(orderId: string, driverId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    await updateOrderStatusFn({ orderId, newStatus: "Assigned", targetDriverId: driverId });
    return { ok: true };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشل إسناد المندوب") };
  }
}

export interface SettleDriverCashPayload {
  driverId: string;
  amountReceived: number;
  notes?: string;
  settlementId?: string;
}

/** ✅ معرّف عملية مالي ثابت — يُنشأ قبل الإرسال ويُعاد استخدامه عند المحاولة. */
export function newOperationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
interface SettleDriverCashResult {
  ok: boolean;
  settlementId?: string;
  amountExpected?: number;
  amountReceived?: number;
  shortageCarried?: number;
  overageCredit?: number;
  duplicate?: boolean;
}
const settleDriverCashFn = httpsCallable<SettleDriverCashPayload, SettleDriverCashResult>(
  functionsRegional,
  "settleDriverCash",
);

export async function settleDriverCash(
  driverId: string,
  amountReceived: number,
  notes?: string,
  settlementId?: string,
): Promise<{ ok: boolean; message?: string; result?: SettleDriverCashResult }> {
  try {
    const res = await settleDriverCashFn({
      driverId,
      amountReceived,
      notes,
      settlementId: settlementId || newOperationId(),
    });
    return { ok: true, result: res.data };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشلت التسوية") };
  }
}

// ----------------------------------------------------------------------------
// ✅ التحقق من كود خصم — بديل قراءة مجموعة promoCodes من العميل
// ----------------------------------------------------------------------------

const checkPromoFn = httpsCallable<
  { code: string; restaurantId?: string; subtotal?: number },
  {
    ok: boolean;
    code: string;
    percentOff: number;
    amountOff?: number;
    discountType?: "percent" | "fixed";
    maxDiscount?: number | null;
    minOrder?: number;
    discount?: number;
  }
>(functionsRegional, "checkPromo");

export interface PromoCheckInput {
  code: string;
  restaurantId?: string | null;
  subtotal?: number;
}

export interface PromoCheckResult {
  ok: true;
  percentOff: number;
  amountOff?: number;
  discountType?: "percent" | "fixed";
  maxDiscount?: number | null;
  minOrder?: number;
  discount?: number;
}

export async function checkPromoCode(
  code: string,
  context?: { restaurantId?: string | null; subtotal?: number },
): Promise<PromoCheckResult | { ok: false; message: string }> {
  try {
    const res = await checkPromoFn({
      code,
      restaurantId: context?.restaurantId || "",
      subtotal: context?.subtotal || 0,
    });
    return {
      ok: true,
      percentOff: res.data.percentOff,
      amountOff: res.data.amountOff,
      discountType: res.data.discountType,
      maxDiscount: res.data.maxDiscount ?? null,
      minOrder: res.data.minOrder,
      discount: res.data.discount,
    };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر التحقق من الكود") };
  }
}

// ----------------------------------------------------------------------------
// ✅ نظام كود الإحالة — أولوية استلام الطلب لسائق مفضل
// ----------------------------------------------------------------------------

const rateOrderFn = httpsCallable<
  { orderId: string; stars: number; comment?: string },
  { ok: boolean; restaurantId: string }
>(functionsRegional, "rateOrder");

/** تقييم طلب مُسلَّم (نجوم 1-5 + تعليق اختياري) — مرة واحدة لكل طلب */
export async function rateOrder(
  orderId: string,
  stars: number,
  comment?: string,
): Promise<{ ok: true; restaurantId: string } | { ok: false; message: string }> {
  try {
    const res = await rateOrderFn({ orderId, stars, comment: comment?.trim() || "" });
    return { ok: true, restaurantId: res.data.restaurantId };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر إرسال التقييم") };
  }
}

export interface RestaurantRatingEntry {
  id: string;
  stars: number;
  comment: string;
  createdAt: number;
  customerName: string;
}

const getRatingsFn = httpsCallable<
  { restaurantId: string },
  { ok: boolean; ratings: RestaurantRatingEntry[] }
>(functionsRegional, "getRestaurantRatings");

/** آخر تقييمات مطعم مع تعليقاتها وأسماء أصحابها */
export async function getRestaurantRatings(
  restaurantId: string,
): Promise<{ ok: true; ratings: RestaurantRatingEntry[] } | { ok: false; message: string }> {
  try {
    const res = await getRatingsFn({ restaurantId });
    return { ok: true, ratings: res.data.ratings || [] };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر جلب التقييمات") };
  }
}

const generateReferralFn = httpsCallable<Record<string, never>, { ok: boolean; referralCode: string }>(
  functionsRegional,
  "generateCourierReferralCode",
);

/** يجلب كود دعوة السائق أو يولّده أول مرة (للسائق المسجل فقط) */
export async function getMyReferralCode(): Promise<{ ok: boolean; referralCode?: string; message?: string }> {
  try {
    const res = await generateReferralFn({});
    return { ok: true, referralCode: res.data.referralCode };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر توليد الكود") };
  }
}

const respondInviteFn = httpsCallable<{ orderId: string; accept: boolean }, { ok: boolean }>(
  functionsRegional,
  "respondToCourierInvite",
);

/** قبول/رفض دعوة أولوية الاستلام الموجهة للسائق */
export async function respondToCourierInvite(
  orderId: string,
  accept: boolean,
): Promise<{ ok: boolean; message?: string }> {
  try {
    await respondInviteFn({ orderId, accept });
    return { ok: true, message: accept ? "تم قبول الدعوة" : "تم رفض الدعوة" };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تنفيذ الرد") };
  }
}

const applyReferralFn = httpsCallable<{ code: string }, { ok: boolean; courierName?: string }>(
  functionsRegional,
  "applyReferralCode",
);

/**
 * ربط كود دعوة الزبون بحسابه — مرة واحدة عند التسجيل لأول مرة.
 * بعده تُوجَّه كل طلبات الزبون تلقائياً للشوفير صاحب الكود.
 */
export async function applyReferralCode(
  code: string,
): Promise<{ ok: true; courierName?: string } | { ok: false; message: string }> {
  try {
    const res = await applyReferralFn({ code: code.trim().toUpperCase() });
    return { ok: true, courierName: res.data.courierName };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر ربط كود الدعوة") };
  }
}

// ----------------------------------------------------------------------------
// ✅ "اطلب مندوب" — المطعم يطلب مندوب دلفري لطلب جاهز
// ----------------------------------------------------------------------------

const requestCourierFn = httpsCallable<{ orderId: string }, { ok: boolean; notified: number }>(
  functionsRegional,
  "requestCourier",
);

export async function requestCourierForOrder(
  orderId: string,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await requestCourierFn({ orderId });
    return { ok: true, message: `تم إرسال الطلب إلى ${res.data.notified} مندوب 🛵` };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر إرسال الطلب") };
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (
      code === "functions/unavailable" ||
      code === "functions/deadline-exceeded" ||
      code === "functions/internal" ||
      code === "functions/unknown"
    ) {
      return "تعذّر الاتصال بالخادم — تحقق من الإنترنت وأعد المحاولة";
    }
    if (code === "functions/unauthenticated") {
      return "انتهت الجلسة — سجّل الدخول من جديد";
    }
    const msg = (error as { message?: unknown }).message;
    if (
      typeof msg === "string" &&
      msg.length > 0 &&
      !msg.startsWith("Firebase:") &&
      !msg.includes("functions/")
    ) {
      return msg;
    }
  }
  return fallback;
}


// ----------------------------------------------------------------------------
// ✅ صرف مستحقات مطعم — للأدمن فقط (الخادم يتحقق من الدور والرصيد)
// ----------------------------------------------------------------------------

const settleRestaurantPayableFn = httpsCallable<
  {
    restaurantId: string;
    amountPaid: number;
    notes?: string;
    payoutId?: string;
  },
  {
    ok: boolean;
    payoutId?: string;
    amountExpected?: number;
    amountPaid?: number;
    remainingBalance?: number;
    overpayment?: number;
    duplicate?: boolean;
  }
>(functionsRegional, "settleRestaurantPayable");

export async function settleRestaurantPayable(
  restaurantId: string,
  amountPaid: number,
  notes?: string,
  payoutId?: string,
): Promise<{
  ok: boolean;
  message?: string;
  result?: {
    payoutId?: string;
    amountExpected?: number;
    amountPaid?: number;
    remainingBalance?: number;
    overpayment?: number;
    duplicate?: boolean;
  };
}> {
  try {
    const res = await settleRestaurantPayableFn({
      restaurantId,
      amountPaid,
      notes,
      payoutId: payoutId || newOperationId(),
    });
    return { ok: true, result: res.data };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشل صرف المستحقات") };
  }
}

// ----------------------------------------------------------------------------
// ✅ ترحيل عمولات المطاعم القديمة إلى المستند الخاص (إدارة فقط)
// ----------------------------------------------------------------------------
export interface CommissionMigrationResult {
  ok: boolean;
  dryRun: boolean;
  scanned: number;
  pendingMigration: number;
  migrated: number;
  publicFieldsRemoved: number;
  invalidSkipped: number;
  complete: boolean;
}

const migrateCommissionsFn = httpsCallable<
  { dryRun?: boolean },
  CommissionMigrationResult
>(functionsRegional, "migrateRestaurantCommissions");

export async function migrateRestaurantCommissions(
  dryRun = false,
): Promise<{ ok: true; result: CommissionMigrationResult } | { ok: false; message: string }> {
  try {
    const res = await migrateCommissionsFn({ dryRun });
    return { ok: true, result: res.data };
  } catch (error: unknown) {
    return {
      ok: false,
      message: extractErrorMessage(error, "فشل ترحيل العمولات"),
    };
  }
}
