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
  /** ✅ استلام من المطعم — الغياب/التوصيل = السلوك القديم */
  fulfillmentMode?: "delivery" | "pickup";
  /** ✅ نقاط ولاء يريد العميل استبدالها (الخادم يتحقق من الرصيد) */
  pointsToRedeem?: number;
  /** ✅ إكرامية نقدية للمندوب — تُحصَّل نقداً ولا تدخل الإيراد */
  tipAmount?: number;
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
  fulfillmentMode?: "delivery" | "pickup";
  pointsToRedeem?: number;
  tipAmount?: number;
}): Promise<{ ok: true; orderId: string; order: Order } | { ok: false; message: string }> {
  const { restaurantId, cart, promoCode = null, zoneId, deliveryAddressDetails, orderNotes, paymentMethod, customerLat = null, customerLng = null, idempotencyKey, scheduledFor = null } = params;
  const fulfillmentMode: "delivery" | "pickup" = params.fulfillmentMode === "pickup" ? "pickup" : "delivery";
  const isPickup = fulfillmentMode === "pickup";

  if (cart.length === 0) return { ok: false, message: "السلة فارغة" };
  if (!restaurantId) return { ok: false, message: "لم يتم تحديد مطعم" };
  // ✅ الاستلام لا يحتاج منطقة ولا عنواناً — التوصيل يحتاجهما
  if (!isPickup && !zoneId) return { ok: false, message: "يجب اختيار منطقة التوصيل" };
  if (!isPickup && (!deliveryAddressDetails || deliveryAddressDetails.trim().length < 3)) {
    return { ok: false, message: "يرجى إدخال تفاصيل العنوان" };
  }

  try {
    const response = await placeOrderFn({
      restaurantId,
      // ✅ إرسال الإضافات للسيرفر ليقوم بحساب سعرها الفعلي
      items: cart.map((c) => ({ dishId: c.dishId, quantity: c.quantity, notes: c.notes || "", selectedAddons: c.selectedAddons || [] })),
      promoCode,
      idempotencyKey: idempotencyKey || generateIdempotencyKey(),
      zoneId: zoneId || "",
      deliveryAddressDetails: (deliveryAddressDetails || "").trim(),
      orderNotes: orderNotes?.trim() || "",
      paymentMethod,
      customerLat,
      customerLng,
      scheduledFor,
      fulfillmentMode,
      pointsToRedeem: Math.max(0, Math.floor(Number(params.pointsToRedeem) || 0)),
      tipAmount: isPickup ? 0 : Math.max(0, Number(params.tipAmount) || 0),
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

const OP_ID_PREFIX = "daghri.op.";

/**
 * ✅ معرّف عملية مالي محفوظ في المتصفح — نفس المعرّف يعود عند إعادة المحاولة
 *    حتى بعد تحديث الصفحة أو انقطاع الشبكة، وبذلك لا تتكرر التسوية/الصرف.
 *    النطاق (scope) يشمل الكيان والمبلغ: تغيير المبلغ = نيّة عملية جديدة.
 */
export function persistedOperationId(scope: string, ttlMs = 6 * 60 * 60_000): string {
  if (typeof window === "undefined") return newOperationId();
  const storageKey = `${OP_ID_PREFIX}${scope}`;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: string; at?: number };
      if (parsed?.id && typeof parsed.at === "number" && Date.now() - parsed.at < ttlMs) {
        return parsed.id;
      }
    }
    const id = newOperationId();
    window.localStorage.setItem(storageKey, JSON.stringify({ id, at: Date.now() }));
    return id;
  } catch {
    return newOperationId();
  }
}

/** ✅ تنظيف معرّف العملية بعد نجاحها حتى لا يُعاد استخدامه لعملية مشابهة. */
export function clearPersistedOperationId(scope: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${OP_ID_PREFIX}${scope}`);
  } catch {
    // التخزين معطّل (وضع خاص) — لا شيء نفعله، المعرّف في الذاكرة كافٍ
  }
}

function moneyScope(value: number): string {
  return (Math.round((Number.isFinite(value) ? value : 0) * 100) / 100).toFixed(2);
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
  const scope = `settle-driver:${driverId}:${moneyScope(amountReceived)}`;
  try {
    const res = await settleDriverCashFn({
      driverId,
      amountReceived,
      notes,
      settlementId: settlementId || persistedOperationId(scope),
    });
    clearPersistedOperationId(scope);
    return { ok: true, result: res.data };
  } catch (error: unknown) {
    // المعرّف يبقى محفوظاً: إعادة المحاولة تُرجع نفس العملية لا تُنشئ ثانية
    return { ok: false, message: extractErrorMessage(error, "فشلت التسوية") };
  }
}

// ----------------------------------------------------------------------------
// ✅ التحقق من كود خصم — بديل قراءة مجموعة promoCodes من العميل
// ----------------------------------------------------------------------------

const checkPromoFn = httpsCallable<
  { code: string; restaurantId?: string; subtotal?: number; zoneId?: string },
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
  zoneId?: string | null;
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
  context?: { restaurantId?: string | null; subtotal?: number; zoneId?: string | null },
): Promise<PromoCheckResult | { ok: false; message: string }> {
  try {
    const res = await checkPromoFn({
      code,
      restaurantId: context?.restaurantId || "",
      subtotal: context?.subtotal || 0,
      zoneId: context?.zoneId || "",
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
  /** ✅ البنود الفرعية (جودة الطعام/الدقة/التغليف) */
  scores?: Record<string, number>;
}

/** ✅ ملخص التقييمات: متوسط + عدد + توزيع النجوم + متوسطات البنود */
export interface RestaurantRatingSummary {
  average: number;
  count: number;
  distribution: Record<string, number>;
  subScores: Record<string, number>;
}

const getRatingsFn = httpsCallable<
  { restaurantId: string },
  { ok: boolean; ratings: RestaurantRatingEntry[]; summary?: RestaurantRatingSummary }
>(functionsRegional, "getRestaurantRatings");

/** آخر تقييمات مطعم مع تعليقاتها وأسماء أصحابها + الملخص */
export async function getRestaurantRatings(
  restaurantId: string,
): Promise<
  { ok: true; ratings: RestaurantRatingEntry[]; summary: RestaurantRatingSummary | null }
  | { ok: false; message: string }
> {
  try {
    const res = await getRatingsFn({ restaurantId });
    return { ok: true, ratings: res.data.ratings || [], summary: res.data.summary || null };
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

export function extractErrorMessage(error: unknown, fallback: string): string {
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
    const scope = `payout:${restaurantId}:${moneyScope(amountPaid)}`;
    const res = await settleRestaurantPayableFn({
      restaurantId,
      amountPaid,
      notes,
      payoutId: payoutId || persistedOperationId(scope),
    });
    clearPersistedOperationId(scope);
    return { ok: true, result: res.data };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "فشل صرف المستحقات") };
  }
}

// ----------------------------------------------------------------------------
// ✅ ترحيل عمولات المطاعم — واجهة الخادم الجديدة (فحص أولي → ترحيل → تنظيف
//    → تحقق نهائي). كل نداء يعالج صفحة واحدة ويعيد الحالة الكاملة، لذا يمكن
//    للواجهة عرض التقدم واستئناف العملية بعد انقطاع دون تكرار أي عملية.
// ----------------------------------------------------------------------------

export type CommissionMigrationMode =
  | "status"
  | "preview"
  | "move"
  | "resolve"
  | "cleanup"
  | "verify"
  | "restore"
  | "reset";

export type CommissionMigrationPhase =
  | "idle"
  | "previewing"
  | "previewed"
  | "moving"
  | "moved"
  | "cleaning"
  | "restoring"
  | "completed";

/** ✅ حالة كل مطعم على حدة — لا يُعتبر completed بلا إثبات */
export type CommissionRecordState =
  | "pending"
  | "moved"
  | "conflict"
  | "invalid"
  | "verified"
  | "cleanup_failed"
  | "completed";

export interface CommissionRecordCounts {
  pending: number;
  moved: number;
  conflict: number;
  invalid: number;
  verified: number;
  cleanup_failed: number;
  completed: number;
}

export interface CommissionVerification {
  at: number;
  totalRestaurants: number;
  publicFieldsRemaining: number;
  completedRecords: number;
  mismatches: number;
  canComplete: boolean;
}

export interface CommissionMigrationIssue {
  restaurantId: string;
  kind: "conflict" | "invalid" | "error";
  publicValue?: number | null;
  privateValue?: number | null;
  message?: string;
}

export interface CommissionMigrationState {
  ok: boolean;
  mode: CommissionMigrationMode;
  phase: CommissionMigrationPhase;
  hasMore: boolean;
  scanned: number;
  needsMove: number;
  needsCleanup: number;
  conflicts: number;
  invalid: number;
  noValue: number;
  clean: number;
  moved: number;
  cleaned: number;
  resolvedConflicts: number;
  moveProcessed: number;
  cleanupProcessed: number;
  resolution: "keepPrivate" | "keepPublic" | null;
  records?: CommissionRecordCounts;
  verification?: CommissionVerification | null;
  restored?: number;
  previewToken: string | null;
  previewAt: number | null;
  startedAt: number | null;
  completedAt: number | null;
  issues: CommissionMigrationIssue[];
  issuesTruncated: boolean;
  errors: CommissionMigrationIssue[];
  legacyFallbackActive: boolean;
  canComplete?: boolean;
  verified?: boolean;
  blocking?: number;
  remainingIssues?: CommissionMigrationIssue[];
  pageProcessed?: number;
  pageMoved?: number;
  pageCleaned?: number;
  pageVerified?: number;
  pageVerifyFailed?: number;
  pageConflicts?: number;
  pageFailed?: number;
  pageRestored?: number;
  pageErrors?: CommissionMigrationIssue[];
}

const commissionMigrationFn = httpsCallable<
  {
    mode: CommissionMigrationMode;
    resolution?: "keepPrivate" | "keepPublic";
    restart?: boolean;
    confirmReset?: boolean;
    pageSize?: number;
  },
  CommissionMigrationState
>(functionsRegional, "migrateRestaurantCommissions");

const editOrderFn = httpsCallable<
  {
    orderId: string;
    deliveryAddressDetails?: string;
    orderNotes?: string;
    scheduledFor?: number | null;
    reason?: string;
  },
  { ok: boolean; changed: boolean; changes: string[]; message: string }
>(functionsRegional, "editOrder");

/**
 * ✅ تعديل طلب بعد إنشائه — العنوان/الملاحظات/الجدولة فقط، وبحدود الخادم.
 *    تغيير البنود أو المنطقة يحتاج إلغاء وإعادة طلب (حماية للأسعار والعمولة).
 */
export async function editOrder(payload: {
  orderId: string;
  deliveryAddressDetails?: string;
  orderNotes?: string;
  scheduledFor?: number | null;
  reason?: string;
}): Promise<{ ok: true; changed: boolean; message: string } | { ok: false; message: string }> {
  try {
    const res = await editOrderFn(payload);
    return { ok: true, changed: res.data.changed, message: res.data.message };
  } catch (error: unknown) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تعديل الطلب") };
  }
}

export async function runCommissionMigration(payload: {
  mode: CommissionMigrationMode;
  resolution?: "keepPrivate" | "keepPublic";
  restart?: boolean;
  confirmReset?: boolean;
  pageSize?: number;
}): Promise<{ ok: true; state: CommissionMigrationState } | { ok: false; message: string }> {
  try {
    const res = await commissionMigrationFn(payload);
    return { ok: true, state: res.data };
  } catch (error: unknown) {
    return {
      ok: false,
      message: extractErrorMessage(error, "فشل ترحيل العمولات"),
    };
  }
}
