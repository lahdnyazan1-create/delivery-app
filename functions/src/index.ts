import { onCall, HttpsError } from "firebase-functions/v2/https";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { getAuth } from "firebase-admin/auth";
import * as crypto from "crypto";
import { isFinanceRole, isFullAdminRole, isSupportRole } from "./permissions";
import { onSchedule } from "firebase-functions/v2/scheduler";
// ✅ منطق الميزات (نقاط/استلام/تقييمات/إكراميات) في وحدة منفصلة لتقليل حجم هذا الملف
import {
  loadFeatures as loadFeatureSettings,
  prepareOrderPoints,
  applyOrderPoints,
  redeemPointsTx,
} from "./features";

// ✅ إعادة تصدير دوال الميزات حتى تُنشر مع نفس نقطة الدخول
export {
  getRewardsOverview,
  getRewardsAdminStats,
  adjustUserPoints,
  updateFeatureSettings,
  getPublicFeatures,
  expireRewardPoints,
  confirmPickupOrder,
  rateOrderDetailed,
  reportRating,
  moderateRating,
  confirmTip,
  getTipsStats,
  sendOrderMessage,
  markOrderChatRead,
} from "./features";

if (!getApps().length) initializeApp();
const db = getFirestore();

/**
 * ✅ إرسال إشعار Push لمستخدم على كل أجهزته المسجلة (fcmTokens).
 *    التوكنات غير الصالحة تُحذف تلقائياً (تطبيق حُذف أو جهاز تغيّر).
 */
async function sendPushToUser(uid: string, title: string, body: string, data?: Record<string, string>) {
  try {
    const userSnap = await db.doc(`users/${uid}`).get();
    const tokens: string[] = userSnap.data()?.fcmTokens || [];
    if (tokens.length === 0) return;

    const response = await getMessaging().sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: data || {},
    });

    // ✅ حذف التوكنات الميتة فقط — كان أي خطأ (شبكة/حصة) يحذف توكنات صالحة
    const PERMANENT_ERRORS = new Set([
      "messaging/registration-token-not-registered",
      "messaging/invalid-registration-token",
      "messaging/invalid-argument",
    ]);
    const deadTokens = response.responses
      .map((res, i) =>
        res.error && PERMANENT_ERRORS.has(res.error.code) ? tokens[i] : null,
      )
      .filter((t): t is string => t !== null);
    if (deadTokens.length > 0) {
      await db.doc(`users/${uid}`).update({
        fcmTokens: FieldValue.arrayRemove(...deadTokens),
      });
    }
  } catch (e) {
    console.warn(`[push] فشل الإرسال لـ ${uid}:`, e);
  }
}

interface PlaceOrderItem { dishId: string; quantity: number; notes?: string; selectedAddons?: { id: string; name: string; price: number }[]; }
interface PlaceOrderInput {
  restaurantId: string; items: PlaceOrderItem[]; promoCode?: string | null; idempotencyKey?: string;
  zoneId: string; deliveryAddressDetails: string; orderNotes?: string;
  customerLat?: number | null; customerLng?: number | null;
  referralCode?: string | null; // ✅ كود دعوة الشوفير
  scheduledFor?: number | null; // وقت التوصيل المطلوب (ms) — اختياري
  // ✅ حقول اختيارية جديدة (توافق خلفي كامل: الغياب = توصيل بلا نقاط/إكرامية)
  fulfillmentMode?: "delivery" | "pickup"; // استلام من المطعم
  pointsToRedeem?: number;                 // نقاط يريد العميل استبدالها (يُتحقق منها هنا)
  tipAmount?: number;                      // إكرامية نقدية للمندوب (تُحصَّل نقداً فقط)
}

// ✅ حد أقصى للكمية لمنع الطلبات غير المنطقية
const MAX_QUANTITY_PER_ITEM = 50;
const MAX_ITEMS_PER_ORDER = 50;
const MAX_TEXT = 500;

// ✅ إنفاذ App Check اختياري وقت النشر: لا يُفعَّل افتراضياً حتى لا يُعطّل
//    مستخدمين حقيقيين قبل تسجيل تطبيق الويب ومراقبة نسبة الرموز الصالحة.
//    النشر: ENFORCE_APP_CHECK=true firebase deploy --only functions
const appCheckOpts = process.env.ENFORCE_APP_CHECK === "true"
  ? { enforceAppCheck: true }
  : {};

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
const clampPercent = (n: unknown) => Math.min(100, Math.max(0, Number(n) || 0));

/**
 * ✅ تمثيل نصي ثابت (مفاتيح مرتبة) — يستخدم لبصمة العملية المالية.
 *    JSON.stringify وحده يعتمد ترتيب المفاتيح، فطلبان متطابقان قد يعطيان
 *    بصمتين مختلفتين ويُقبلان كعمليتين منفصلتين.
 */
function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/** ✅ بصمة ثابتة لعملية مالية: النوع + الكيان + المبلغ + البيانات الجوهرية. */
function operationFingerprint(payload: Record<string, unknown>): string {
  return crypto.createHash("sha256").update(stableStringify(payload)).digest("hex").slice(0, 40);
}

/**
 * ✅ لوحة الطلبات العامة للمناديب: مستند مُجرَّد من كل بيانات الزبون
 *    (الاسم/الهاتف/العنوان/الملاحظات/الإحداثيات). المندوب يرى منها
 *    مطعماً ومنطقة وقيمة فقط حتى يستلم الطلب، ثم تُحذف عند الإسناد.
 *    الحقول هنا هي مصدر الحقيقة لما تعرضه لوحة المندوب.
 */
function orderBoardPayload(
  orderId: string,
  order: Record<string, any>,
  status: string,
  available: boolean,
  preferredCourierId: string | null,
  now: Timestamp,
) {
  return {
    orderId,
    restaurantId: order.restaurantId || null,
    restaurantName: order.restaurantName || "مطعم",
    zoneId: order.zoneId || null,
    zoneName: order.zoneName || null,
    itemCount: Array.isArray(order.items)
      ? order.items.reduce((sum: number, i: any) => sum + (Number(i.quantity) || 0), 0)
      : 0,
    subtotal: round2(Number(order.subtotal) || 0),
    deliveryFee: round2(Number(order.deliveryFee) || 0),
    total: round2(Number(order.total) || 0),
    etaMinutes: Number(order.etaMinutes) || 25,
    status,
    available,
    preferredCourierId: preferredCourierId || null,
    createdAt: order.createdAt || now,
    readyAt: status === "Ready" ? order.readyAt || now : order.readyAt || null,
    updatedAt: now,
  };
}

/**
 * ✅ إشعار مكتوب في قاعدة البيانات + Push، بمعرّف ثابت لكل حدث
 *    (orderId_status) حتى لا يتكرر عند إعادة تنفيذ الدالة.
 */
/**
 * ✅ Outbox: كل إشعار يُسجَّل أولاً في `notificationOutbox/{notificationId}`
 *    (معرّف حتمي = مفتاح التكرار)، ثم يُسلَّم فوراً؛ وإن فشل التسليم يبقى
 *    بحالة queued ليعيد العامل المجدول المحاولة. خمس محاولات ثم dead-letter.
 *    الإشعار ليس جزءاً من المعاملة المالية، لكن ضياعه يجب أن يكون مرئياً.
 */
const OUTBOX_MAX_ATTEMPTS = 5;

async function recordOutbox(
  notificationId: string,
  payload: {
    userId: string;
    title: string;
    body: string;
    type: string;
    orderId?: string | null;
    push?: { title: string; body: string; data?: Record<string, string> } | null;
  },
): Promise<boolean> {
  try {
    const ref = db.doc(`notificationOutbox/${notificationId}`);
    const now = Timestamp.now();
    await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (snap.exists) {
        const status = snap.data()?.status;
        if (status === "sent" || status === "dead") return;
        t.set(
          ref,
          { attempts: FieldValue.increment(1), lastAttemptAt: now, updatedAt: now },
          { merge: true },
        );
        return;
      }
      t.set(ref, {
        eventId: notificationId,
        userId: payload.userId,
        title: payload.title,
        body: payload.body,
        type: payload.type,
        orderId: payload.orderId || null,
        push: payload.push || null,
        status: "queued",
        attempts: 1,
        nextAttemptAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      });
    });
    return true;
  } catch (e) {
    console.warn(`[outbox] فشل تسجيل ${notificationId}:`, e);
    return false;
  }
}

async function markOutbox(
  notificationId: string,
  status: "sent" | "queued" | "dead",
  error?: unknown,
) {
  try {
    const now = Timestamp.now();
    const patch: Record<string, any> = { status, updatedAt: now };
    if (status === "sent") patch.sentAt = now;
    if (status === "queued") {
      patch.nextAttemptAt = Timestamp.fromMillis(now.toMillis() + 5 * 60_000);
    }
    if (error) {
      patch.lastError = String((error as any)?.message || error).slice(0, 300);
    }
    await db.doc(`notificationOutbox/${notificationId}`).set(patch, { merge: true });
  } catch (e) {
    console.warn(`[outbox] فشل تحديث حالة ${notificationId}:`, e);
  }
}

async function notifyOnce(
  notificationId: string,
  userId: string,
  title: string,
  body: string,
  type: string,
  orderId: string,
  push?: { title: string; body: string; data?: Record<string, string> },
) {
  try {
    const ref = db.doc(`notifications/${notificationId}`);
    const snap = await ref.get();
    if (snap.exists) return;
    await recordOutbox(notificationId, {
      userId,
      title,
      body,
      type,
      orderId,
      push: push || null,
    });
    await ref.set({
      userId,
      title,
      body,
      type,
      orderId,
      createdAt: Timestamp.now(),
      read: false,
    });
    if (push) {
      try {
        await sendPushToUser(userId, push.title, push.body, push.data);
        await markOutbox(notificationId, "sent");
      } catch (pushError) {
        await markOutbox(notificationId, "queued", pushError);
      }
    } else {
      await markOutbox(notificationId, "sent");
    }
  } catch (e) {
    // الإشعار ليس جزءاً من المعاملة المالية — فشله لا يلغي العملية
    console.warn(`[notify] فشل إشعار ${notificationId}:`, e);
  }
}

/**
 * ✅ عامل Outbox: يعيد تسليم الإشعارات التي فشل تسليمها (queued) بعد
 *    nextAttemptAt، ويحوّلها إلى dead-letter بعد OUTBOX_MAX_ATTEMPTS حتى لا
 *    تدور بلا نهاية. لا يعيد تسليم ما نجح (sent) ولا ما أُهمل (dead).
 */
export const processNotificationOutbox = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "Asia/Hebron",
    region: "europe-west1",
    memory: "256MiB",
    timeoutSeconds: 120,
  },
  async () => {
    const now = Timestamp.now();
    const snap = await db
      .collection("notificationOutbox")
      .where("status", "==", "queued")
      .where("nextAttemptAt", "<=", now)
      .orderBy("nextAttemptAt")
      .limit(50)
      .get();

    let sent = 0;
    let failed = 0;
    let dead = 0;
    for (const doc of snap.docs) {
      const data = doc.data() || {};
      const attempts = Number(data.attempts) || 1;
      try {
        // ✅ معرّف الإشعار حتمي = معرّف الـOutbox، فلا يتكرر الإشعار داخل التطبيق
        const notifRef = db.doc(`notifications/${doc.id}`);
        const notifSnap = await notifRef.get();
        if (!notifSnap.exists) {
          await notifRef.set({
            userId: String(data.userId || ""),
            title: String(data.title || ""),
            body: String(data.body || ""),
            type: String(data.type || "system"),
            orderId: data.orderId || null,
            createdAt: Timestamp.now(),
            read: false,
          });
        }
        // Push يُعاد فقط إن لم يُسلَّم سابقاً (markOutbox sent يمنع التكرار)
        if (data.push && data.push.title) {
          await sendPushToUser(
            String(data.userId || ""),
            String(data.push.title),
            String(data.push.body || ""),
            data.push.data,
          );
        }
        await markOutbox(doc.id, "sent");
        sent += 1;
      } catch (e) {
        if (attempts >= OUTBOX_MAX_ATTEMPTS) {
          await markOutbox(doc.id, "dead", e);
          dead += 1;
        } else {
          await db.doc(`notificationOutbox/${doc.id}`).set(
            {
              attempts: attempts + 1,
              lastError: String((e as any)?.message || e).slice(0, 300),
              nextAttemptAt: Timestamp.fromMillis(now.toMillis() + 5 * 60_000 * attempts),
              updatedAt: now,
            },
            { merge: true },
          );
          failed += 1;
        }
      }
    }
    console.log(
      `[outbox] sent=${sent} retry=${failed} dead=${dead} scanned=${snap.size}`,
    );
  },
);

// ✅ حدّ معدّل بسيط في الذاكرة لكل مستخدم/عملية — طبقة دفاع أولى ضد
//    السبام وإغراق الدوال (لا تغني عن App Check، لكنها لا تحتاج إعداداً).
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function assertRateLimit(uid: string, action: string, max: number, windowMs: number) {
  const key = `${action}:${uid}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > max) {
    throw new HttpsError("resource-exhausted", "محاولات كثيرة — انتظر قليلاً ثم أعد المحاولة");
  }
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (v.resetAt <= now) rateBuckets.delete(k);
  }
}

/**
 * ✅ حدّ معدّل دائم في Firestore للعمليات الحساسة (تسويات، صرف مستحقات،
 *    تقارير، حذف حساب، ترحيل عمولات). الحدّ في الذاكرة وحده يُلتف عليه
 *    بإعادة تشغيل الـinstance أو توزيع الطلبات على نسخ متعددة.
 *    التكلفة: قراءة + كتابة واحدة لكل استدعاء، والعمليات المحمية قليلة.
 *    الحقول: action/uid/windowStart/count + expireAt (TTL مقترح).
 */
async function assertDurableRateLimit(
  uid: string,
  action: string,
  max: number,
  windowMs: number,
) {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const ref = db.doc(`rateLimits/${action}_${uid}_${windowStart}`);
  const count = await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const current = Number(snap.data()?.count) || 0;
    if (current >= max) return current + 1;
    t.set(
      ref,
      {
        action,
        uid,
        windowStart,
        count: current + 1,
        expireAt: Timestamp.fromMillis(windowStart + windowMs * 2),
      },
      { merge: true },
    );
    return current + 1;
  });
  if (count > max) {
    throw new HttpsError(
      "resource-exhausted",
      "محاولات كثيرة على عملية حساسة — انتظر قليلاً ثم أعد المحاولة",
    );
  }
}

/**
 * توليد كود دعوة فريد للشوفير
 */
function generateReferralCode(): string {
  return 'DRV' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * التحقق من صحة إحداثيات GPS
 */
function isValidCoordinate(lat: number | null | undefined, lng: number | null | undefined): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * ✅ تقييم مخاطر الطلبات المجدولة — **لا حظر تلقائي**:
 *    نحسب درجة مخاطر ونرفقها بالطلب + ننبّه الإدارة عند تجاوز الحد.
 *    الحدود قابلة للضبط من `platformSettings/risk` (admin) بلا إعادة نشر:
 *      { scheduledMaxPerDay, cancelLookbackDays, cancelMax, newAccountMinutes,
 *        longScheduleDays, notifyAtScore }
 *    كل الإشارات قابلة للتفسير ومكتوبة نصاً، ولا تُغيّر السعر ولا تُلغي الطلب.
 */
interface RiskAssessment {
  score: number;
  flags: string[];
  level: "low" | "medium" | "high";
}

async function assessScheduledOrderRisk(
  uid: string,
  userCreatedAt: unknown,
  scheduledMs: number | null,
): Promise<RiskAssessment | null> {
  if (!scheduledMs) return null;
  let cfg: Record<string, any> = {};
  try {
    const snap = await db.doc("platformSettings/risk").get();
    cfg = snap.data() || {};
  } catch {
    cfg = {};
  }
  const maxPerDay = Math.max(1, Number(cfg.scheduledMaxPerDay) || 4);
  const lookbackDays = Math.min(30, Math.max(1, Number(cfg.cancelLookbackDays) || 7));
  const cancelMax = Math.max(1, Number(cfg.cancelMax) || 3);
  const newAccountMinutes = Math.max(0, Number(cfg.newAccountMinutes) || 60);
  const longScheduleDays = Math.max(1, Number(cfg.longScheduleDays) || 3);
  const notifyAt = Math.min(100, Math.max(10, Number(cfg.notifyAtScore) || 60));

  const flags: string[] = [];
  let score = 0;

  // (1) عدد الطلبات المجدولة في نفس اليوم (24 ساعة حول الموعد)
  try {
    const dayStart = Timestamp.fromMillis(scheduledMs - 12 * 60 * 60_000);
    const dayEnd = Timestamp.fromMillis(scheduledMs + 12 * 60 * 60_000);
    const snap = await db
      .collection("orders")
      .where("userId", "==", uid)
      .where("scheduledFor", ">=", dayStart)
      .where("scheduledFor", "<=", dayEnd)
      .limit(maxPerDay + 1)
      .get();
    if (snap.size >= maxPerDay) {
      score += 40;
      flags.push(`عدد الطلبات المجدولة في نفس اليوم بلغ ${snap.size} (الحد ${maxPerDay})`);
    }
  } catch (e) {
    console.warn("[risk] تعذّر عدّ الطلبات المجدولة:", e);
  }

  // (2) إلغاءات سابقة للطلبات المجدولة
  try {
    const since = Timestamp.fromMillis(Date.now() - lookbackDays * 24 * 60 * 60_000);
    const snap = await db
      .collection("orders")
      .where("userId", "==", uid)
      .where("status", "==", "Cancelled")
      .where("createdAt", ">=", since)
      .limit(50)
      .get();
    const cancelledScheduled = snap.docs.filter(
      (d) => d.data()?.scheduledFor !== null && d.data()?.scheduledFor !== undefined,
    ).length;
    if (cancelledScheduled >= cancelMax) {
      score += 30;
      flags.push(
        `${cancelledScheduled} طلباً مجدولاً ملغى خلال ${lookbackDays} يوماً (الحد ${cancelMax})`,
      );
    }
  } catch (e) {
    console.warn("[risk] تعذّر عدّ الإلغاءات:", e);
  }

  // (3) حساب جديد + جدولة بعيدة
  try {
    const seconds = (userCreatedAt as any)?.seconds;
    const createdMs: number | null =
      (userCreatedAt as any)?.toMillis?.() ??
      (typeof seconds === "number" ? seconds * 1000 : null);
    if (createdMs && Date.now() - createdMs < newAccountMinutes * 60_000) {
      score += 15;
      flags.push("حساب جديد جداً");
    }
  } catch {
    /* تجاهل */
  }
  if (scheduledMs - Date.now() > longScheduleDays * 24 * 60 * 60_000) {
    score += 15;
    flags.push(`جدولة بعيدة (أكثر من ${longScheduleDays} أيام)`);
  }

  const level: RiskAssessment["level"] = score >= 60 ? "high" : score >= 30 ? "medium" : "low";
  // تنبيه الإدارة مرة واحدة لكل طلب مرتفع — بلا حظر ولا إلغاء
  if (score >= notifyAt) {
    try {
      await db.collection("notifications").add({
        userId: null,
        audience: "admins",
        title: "طلب مجدول يحتاج مراجعة",
        body: `درجة مخاطر ${score}: ${flags.join(" · ").slice(0, 200)}`,
        type: "scheduled_risk",
        read: false,
        createdAt: Timestamp.now(),
      });
    } catch (e) {
      console.warn("[risk] فشل تنبيه الإدارة:", e);
    }
  }
  return { score, flags, level };
}

export const placeOrder = onCall<PlaceOrderInput>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "placeOrder", 8, 60_000);

    const { restaurantId, items, promoCode, idempotencyKey, zoneId, deliveryAddressDetails, orderNotes, referralCode, scheduledFor } = request.data || {};
    // ✅ وضع التسليم: توصيل (افتراضي) أو استلام من المطعم. الغياب = توصيل
    //    حتى تظل الطلبات والعملاء القدامى يعملون بلا أي تغيير.
    const fulfillmentMode: "delivery" | "pickup" =
      request.data?.fulfillmentMode === "pickup" ? "pickup" : "delivery";
    const isPickup = fulfillmentMode === "pickup";
    const featureCfg = await loadFeatureSettings();
    if (isPickup) {
      const pickupCfg = featureCfg.pickup;
      if (!pickupCfg.enabled) {
        throw new HttpsError("failed-precondition", "الاستلام من المطعم غير مفعّل حالياً");
      }
      if (pickupCfg.pausedUntil && Date.now() < pickupCfg.pausedUntil) {
        throw new HttpsError("failed-precondition", "الاستلام من المطعم متوقف مؤقتاً — جرّب لاحقاً");
      }
    }
    if (typeof restaurantId !== "string" || !restaurantId
        || (!isPickup && (typeof zoneId !== "string" || !zoneId))
        || !Array.isArray(items) || items.length === 0) {
      throw new HttpsError("invalid-argument", "بيانات الطلب غير مكتملة");
    }
    if (items.length > MAX_ITEMS_PER_ORDER) {
      throw new HttpsError("invalid-argument", `الحد الأقصى ${MAX_ITEMS_PER_ORDER} بنداً في الطلب`);
    }
    // ✅ عنوان التوصيل مطلوب للتوصيل فقط؛ طلب الاستلام لا يحتاج عنواناً
    if (!isPickup && (typeof deliveryAddressDetails !== "string"
        || deliveryAddressDetails.trim().length < 3
        || deliveryAddressDetails.length > MAX_TEXT)) {
      throw new HttpsError("invalid-argument", "تفاصيل العنوان مطلوبة (3-500 حرف)");
    }

    // ✅ النقاط والإكرامية: قيم رقمية فقط ويُعاد التحقق من الرصيد داخل المعاملة
    const requestedPoints = Math.floor(Number(request.data?.pointsToRedeem) || 0);
    if (!Number.isFinite(requestedPoints) || requestedPoints < 0 || requestedPoints > 100_000) {
      throw new HttpsError("invalid-argument", "عدد النقاط المطلوب غير صالح");
    }
    const requestedTip = round2(Math.max(0, Number(request.data?.tipAmount) || 0));
    const tipsCfg = featureCfg.tips;
    if (requestedTip > 0) {
      if (!tipsCfg.enabled) throw new HttpsError("failed-precondition", "الإكراميات غير مفعّلة");
      if (isPickup) throw new HttpsError("failed-precondition", "الإكرامية للمندوب في طلبات التوصيل فقط");
      if (requestedTip > Math.max(0, Number(tipsCfg.maxAmount) || 0)) {
        throw new HttpsError("invalid-argument", `أقصى إكرامية ${tipsCfg.maxAmount}`);
      }
      if (requestedTip < Math.max(0, Number(tipsCfg.minAmount) || 0)) {
        throw new HttpsError("invalid-argument", `أدنى إكرامية ${tipsCfg.minAmount}`);
      }
    }
    if (idempotencyKey !== undefined && idempotencyKey !== null
        && (typeof idempotencyKey !== "string" || idempotencyKey.length > 128)) {
      throw new HttpsError("invalid-argument", "مفتاح الطلب غير صالح");
    }
    if (promoCode !== undefined && promoCode !== null
        && (typeof promoCode !== "string" || promoCode.length > 40)) {
      throw new HttpsError("invalid-argument", "كود الخصم غير صالح");
    }

    // ✅ طلب مجدول: 45 دقيقة على الأقل، 7 أيام كحد أقصى، وداخل ساعات المطعم
    let scheduledMs: number | null = null;
    if (scheduledFor !== undefined && scheduledFor !== null && scheduledFor !== 0) {
      scheduledMs = Number(scheduledFor);
      const nowMs = Date.now();
      if (!Number.isFinite(scheduledMs)) {
        throw new HttpsError("invalid-argument", "وقت الجدولة غير صالح");
      }
      if (scheduledMs < nowMs + 45 * 60_000) {
        throw new HttpsError("failed-precondition", "أقرب وقت للطلب المجدول بعد 45 دقيقة");
      }
      if (scheduledMs > nowMs + 7 * 24 * 60 * 60_000) {
        throw new HttpsError("failed-precondition", "لا يمكن الجدولة لأكثر من 7 أيام");
      }
    }

    // ✅ التحقق من صحة إحداثيات GPS
    const { customerLat, customerLng } = request.data;
    if (customerLat !== null && customerLng !== null) {
      if (!isValidCoordinate(customerLat, customerLng)) {
        throw new HttpsError("invalid-argument", "إحداثيات الموقع غير صحيحة");
      }
    }

    // ✅ بصمة الطلب: الكيان + البنود + الكود + المنطقة + العنوان + وقت الجدولة.
    //    تُستخدم لرفض إعادة استخدام المفتاح نفسه لطلب مختلف (سلة معدّلة مثلاً)
    //    بدل إرجاع طلب قديم كأنه الطلب الجديد.
    //    القائمة المعتمدة (يجب أن تطابق ما يشمله مفتاح الواجهة):
    //    المطعم + البنود/الكميات/الإضافات وأسعارها + كود الخصم + المنطقة +
    //    العنوان + الملاحظات + طريقة الدفع + الجدولة + الإحداثيات + كود الدعوة.
    const normalizedLat = isValidCoordinate(customerLat, customerLng)
      ? Math.round(Number(customerLat) * 1e6) / 1e6
      : null;
    const normalizedLng = isValidCoordinate(customerLat, customerLng)
      ? Math.round(Number(customerLng) * 1e6) / 1e6
      : null;
    // ✅ تقييم مخاطر الجدولة (بلا حظر): يُرفق بالطلب لمراجعة الإدارة
    //    نقرأ الملف هنا (خارج المعاملة) لأن المعاملة لا تسمح بالاستعلامات.
    let riskUserCreatedAt: unknown = null;
    if (scheduledMs) {
      try {
        const riskUserSnap = await db.doc(`users/${uid}`).get();
        riskUserCreatedAt = riskUserSnap.data()?.createdAt ?? null;
      } catch {
        riskUserCreatedAt = null;
      }
    }
    const riskAssessment = await assessScheduledOrderRisk(
      uid,
      riskUserCreatedAt,
      scheduledMs,
    );

    const requestFingerprint = operationFingerprint({
      type: "place_order",
      uid,
      restaurantId,
      zoneId,
      paymentMethod: "CASH",
      customerLat: normalizedLat,
      customerLng: normalizedLng,
      referralCode: referralCode || null,
      promoCode: promoCode || null,
      items: (items as PlaceOrderItem[])
        .map((i) => ({
          dishId: i.dishId,
          quantity: i.quantity,
          notes: i.notes || "",
          addons: (i.selectedAddons || []).map((a) => ({ id: a.id, price: a.price })),
        }))
        .sort((a, b) => (a.dishId === b.dishId ? a.quantity - b.quantity : a.dishId.localeCompare(b.dishId))),
      deliveryAddressDetails: (deliveryAddressDetails || "").trim(),
      orderNotes: (orderNotes || "").trim(),
      scheduledFor: scheduledMs ?? null,
      fulfillmentMode,
      pointsToRedeem: requestedPoints,
      tipAmount: requestedTip,
    });

    const result = await db.runTransaction(async (t) => {
      // ✅ التحقق من IdempotencyKey داخل الـ Transaction لمنع Race Condition
      if (idempotencyKey) {
        const idemRef = db.doc(`idempotencyKeys/${idempotencyKey}`);
        const idemSnap = await t.get(idemRef);
        if (idemSnap.exists) {
          const idem = idemSnap.data()!;
          // ✅ نفس المستخدم يعيد المحاولة (ضغط مزدوج/انقطاع شبكة): نعيد
          //    الطلب الأصلي بدل خطأ بلا أي انتقال.
          if (idem.uid !== uid) throw new HttpsError("permission-denied", "مفتاح طلب غير صالح");
          // ✅ المفتاح مرتبط بمحتوى الطلب: استخدامه لسلة/عنوان/كود آخر = رفض
          if (idem.fingerprint && idem.fingerprint !== requestFingerprint) {
            throw new HttpsError(
              "already-exists",
              "هذا المفتاح استُخدم لطلب مختلف — عدّل السلة ثم أعد المحاولة",
            );
          }
          const existingSnap = await t.get(db.doc(`orders/${idem.orderId}`));
          if (existingSnap.exists) {
            return { orderId: existingSnap.id, order: existingSnap.data()!, duplicate: true };
          }
          throw new HttpsError("already-exists", "تمت معالجة هذا الطلب مسبقاً");
        }
      }

      const userRef = db.doc(`users/${uid}`);
      const userSnap = await t.get(userRef);
      if (!userSnap.exists) throw new HttpsError("failed-precondition", "الملف الشخصي غير موجود");
      const userData = userSnap.data()!;

      // ✅ التحقق من أن المستخدم لديه دور 'customer' قبل السماح بالطلب
      if (userData.role !== 'customer') {
        throw new HttpsError("permission-denied", "فقط الزبائن يمكنهم تقديم الطلبات");
      }

      // ✅ حساب قيد الحذف لا يُنشئ طلبات جديدة — وإلا ظهرت بيانات بعد تنظيفها
      if (userData.deletionStatus === "in_progress") {
        throw new HttpsError(
          "failed-precondition",
          "حسابك قيد الحذف — أكمل الحذف من صفحة الحساب أو تواصل مع الدعم",
        );
      }

      // ✅ تحديد الشوفير المفضل:
      //    1) الشوفير المرتبط بالزبون عبر كود الدعوة عند التسجيل (referredByCourierId)
      //       — كل طلبات هذا الزبون تُوجَّه له تلقائيا
      //    2) الكود الممرر مع الطلب نفسه (توافق قديم للزبائن غير المرتبطين)
      let preferredCourierId: string | null =
        typeof userData.referredByCourierId === "string" ? userData.referredByCourierId : null;

      if (preferredCourierId) {
        // التأكد أن حساب الشوفير ما يزال قائما وبدور courier
        const courierSnap = await t.get(db.doc(`users/${preferredCourierId}`));
        if (!courierSnap.exists || courierSnap.data()?.role !== "courier") {
          preferredCourierId = null;
        }
      } else if (referralCode) {
        const couriersQuery = await db.collection('users')
          .where('role', '==', 'courier')
          .where('referralCode', '==', referralCode)
          .limit(1)
          .get();

        if (couriersQuery.empty) {
          throw new HttpsError("invalid-argument", "كود الدعوة غير صحيح");
        }

        preferredCourierId = couriersQuery.docs[0].id;
      }

      // ✅ إيقاف استقبال الطلبات/الصيانة يُفرض على الخادم وليس بإخفاء زر.
      const platformSnap = await t.get(db.doc("platformSettings/general"));
      const platform = platformSnap.data() || {};
      if (platform.maintenanceMode === true) {
        throw new HttpsError(
          "unavailable",
          platform.maintenanceMessage
            ? String(platform.maintenanceMessage).slice(0, 300)
            : "التطبيق في صيانة مؤقتة — جرّب بعد قليل",
        );
      }
      if (platform.allowNewOrders === false) {
        throw new HttpsError(
          "failed-precondition",
          "استقبال الطلبات متوقف مؤقتاً — جرّب بعد قليل",
        );
      }

      const restaurantRef = db.doc(`restaurants/${restaurantId}`);
      const restaurantSnap = await t.get(restaurantRef);
      if (!restaurantSnap.exists || restaurantSnap.data()?.active !== true) throw new HttpsError("failed-precondition", "المطعم غير متاح حالياً");
      if (restaurantSnap.data()?.acceptingOrders === false) {
        throw new HttpsError("failed-precondition", "المطعم أوقف استقبال الطلبات مؤقتاً — جرّب لاحقاً");
      }
      if (!isWithinOpeningHours(
        restaurantSnap.data()?.openingHours,
        scheduledMs ? new Date(scheduledMs) : new Date(),
      )) {
        throw new HttpsError(
          "failed-precondition",
          scheduledMs
            ? "الوقت المختار خارج ساعات عمل المطعم"
            : "المطعم خارج ساعات العمل حالياً — جرّب في وقت آخر",
        );
      }
      const restaurant = restaurantSnap.data()!;

      // ✅ طلب الاستلام لا يحتاج منطقة توصيل إطلاقاً (لا منطقة/عنوان/مندوب)
      let zone: Record<string, any> | null = null;
      if (!isPickup) {
        const zoneRef = db.doc(`zones/${zoneId}`);
        const zoneSnap = await t.get(zoneRef);
        if (!zoneSnap.exists || zoneSnap.data()?.active !== true) throw new HttpsError("failed-precondition", "منطقة التوصيل غير متاحة");
        zone = zoneSnap.data()!;

        // ✅ ربط اختياري بين المنطقة والمطاعم: إن ضُبطت restaurantIds على
        //    المنطقة فلا يُقبل الطلب من مطعم خارجها. الحقل الغائب = كل المطاعم.
        if (Array.isArray(zone!.restaurantIds) && zone!.restaurantIds.length > 0
            && !zone!.restaurantIds.includes(restaurantId)) {
          throw new HttpsError("failed-precondition", "هذا المطعم لا يوصّل إلى المنطقة المختارة");
        }
      } else {
        // ✅ أهلية المطعم للاستلام تُدار مركزياً من إعدادات الميزات
        const pickupCfg = featureCfg.pickup;
        if (pickupCfg.disabledRestaurantIds.includes(restaurantId)) {
          throw new HttpsError("failed-precondition", "هذا المطعم لا يدعم الاستلام حالياً");
        }
        if (pickupCfg.enabledRestaurantIds.length > 0 && !pickupCfg.enabledRestaurantIds.includes(restaurantId)) {
          throw new HttpsError("failed-precondition", "هذا المطعم لا يدعم الاستلام حالياً");
        }
      }

      const dishIds = [...new Set(items.map((i) => i.dishId))];
      const dishSnaps = await t.getAll(...dishIds.map((id) => db.doc(`dishes/${id}`)));
      const dishMap = new Map();
      dishSnaps.forEach((snap) => { if (snap.exists) dishMap.set(snap.id, snap.data()!); });

      const orderItems = [];
      let subtotal = 0;

      for (const item of items) {
        if (!item || typeof item.dishId !== "string" || !item.dishId) {
          throw new HttpsError("invalid-argument", "بند طلب غير صالح");
        }
        const rawQuantity = Number(item.quantity);
        const quantity = Math.floor(rawQuantity);
        if (!Number.isFinite(rawQuantity) || quantity < 1) {
          throw new HttpsError("invalid-argument", "كمية البند غير صالحة");
        }
        const dish = dishMap.get(item.dishId);

        // ✅ التحقق من عدم تجاوز الحد الأقصى للكمية
        if (quantity > MAX_QUANTITY_PER_ITEM) {
          throw new HttpsError("invalid-argument", `الكمية القصوى المسموحة لكل صنف هي ${MAX_QUANTITY_PER_ITEM}`);
        }
        
        if (!dish) throw new HttpsError("invalid-argument", `طبق غير موجود: ${item.dishId}`);
        if (dish.restaurantId !== restaurantId) throw new HttpsError("invalid-argument", "الطبق لا يتبع هذا المطعم");
        if (dish.available !== true) throw new HttpsError("failed-precondition", `الطبق غير متوفر: ${dish.name}`);

        let addonsPrice = 0;
        const validatedAddons: { id: string; name: string; price: number }[] = [];
        const seenAddonIds = new Set<string>();
        if (item.selectedAddons && Array.isArray(item.selectedAddons)) {
          // ✅ أسعار وأسماء الإضافات من Firestore حصراً — ما يرسله العميل
          //    غير موثوق (كان يُقبل price:0 من العميل سابقاً)
          for (const sel of item.selectedAddons) {
            if (!sel?.id || seenAddonIds.has(sel.id)) continue;
            const stored = (dish.addons || []).find((a: any) => a?.id === sel.id);
            if (!stored) {
              throw new HttpsError("invalid-argument", `إضافة غير معروفة لهذا الطبق: ${sel?.name || sel.id}`);
            }
            seenAddonIds.add(sel.id);
            const addonPrice = Number(stored.price);
            if (!Number.isFinite(addonPrice) || addonPrice < 0 || addonPrice > 1000) {
              throw new HttpsError("failed-precondition", `سعر الإضافة غير صالح: ${stored.name || stored.id}`);
            }
            addonsPrice += addonPrice;
            validatedAddons.push({
              id: String(stored.id),
              name: String(stored.name || "").slice(0, 80),
              price: addonPrice,
            });
          }
        }
        // ✅ سعر الطبق من Firestore وليس من العميل + التحقق من النوع
        const dishPrice = Number(dish.price);
        if (!Number.isFinite(dishPrice) || dishPrice < 0 || dishPrice > 100_000) {
          throw new HttpsError("failed-precondition", `سعر الطبق غير صالح: ${dish.name}`);
        }
        // ✅ حساب السعر بشكل صحيح (سعر الطبق + الإضافات) × الكمية
        subtotal += (dishPrice + addonsPrice) * quantity;
        orderItems.push({
          dishId: item.dishId,
          name: String(dish.name || "").slice(0, 120),
          price: dishPrice,
          quantity,
          notes: typeof item.notes === "string" ? item.notes.trim().slice(0, 300) : "",
          selectedAddons: validatedAddons,
          addonsPrice,
        });
      }

      let discount = 0;
      let validatedPromoCode = null;
      if (promoCode) {
        const normalizedPromo = String(promoCode).trim().toUpperCase();
        const promoRef = db.doc(`promoCodes/${normalizedPromo}`);
        const promoSnap = await t.get(promoRef);
        if (!promoSnap.exists || promoSnap.data()?.active !== true) {
          throw new HttpsError("failed-precondition", "كود الخصم غير صالح أو غير مفعّل");
        }
        // ✅ هل هذا أول طلب للمستخدم؟ (داخل المعاملة)
        const priorOrderSnap = await t.get(
          db.collection("orders").where("userId", "==", uid).limit(1),
        );
        const promoResult = evaluatePromo(promoSnap.data() as PromoLike, {
          uid,
          subtotal,
          restaurantId,
          zoneId: zoneId || "",
          isFirstOrder: priorOrderSnap.empty,
        });
        discount = promoResult.discount;
        validatedPromoCode = normalizedPromo;
      }

      // ✅ مُعرّف الطلب يُنشأ قبل حساب النقاط حتى يكون سجل الاستبدال idempotent
      const orderRef = db.collection("orders").doc();
      // ✅ الرسوم حسب وضع التسليم: توصيل (منطقة) أو استلام (رسم مركزي ثابت)
      const deliveryFee = isPickup ? 0 : Math.max(0, Number(zone?.deliveryFee) || 0);
      const pickupFee = isPickup ? Math.max(0, Number(featureCfg.pickup.fee) || 0) : 0;
      const minOrder = isPickup
        ? Math.max(0, Number(featureCfg.pickup.minOrder) || 0)
        : Math.max(0, Number(zone?.minOrder) || 0);
      if (minOrder > 0 && subtotal < minOrder) {
        throw new HttpsError(
          "failed-precondition",
          isPickup
            ? `الحد الأدنى لطلبات الاستلام هو ${minOrder}`
            : `الحد الأدنى للطلب في ${zone?.name || "المنطقة"} هو ${minOrder}`,
        );
      }

      // ✅ خصم النقاط يُحسب ويُخصم من الرصيد داخل نفس المعاملة — لا يُقبل من العميل
      const foodValueAfterPromo = Math.max(0, subtotal - discount);
      let pointsUsed = 0;
      let pointsDiscount = 0;
      if (requestedPoints > 0 && foodValueAfterPromo > 0) {
        const redeemed = await redeemPointsTx(t, {
          userId: uid,
          orderId: orderRef.id,
          requested: requestedPoints,
          foodValue: foodValueAfterPromo,
          now: Timestamp.now(),
        });
        pointsUsed = redeemed.pointsUsed;
        pointsDiscount = redeemed.discount;
      }
      const total = round2(Math.max(0, subtotal - discount - pointsDiscount) + deliveryFee + pickupFee);
      const now = Timestamp.now();
      const orderStatus = scheduledMs ? "Scheduled" : "Pending";
      const scheduledReleaseAt = scheduledMs
        ? Math.max(
            Date.now() + 5 * 60_000,
            scheduledMs - ((Number(restaurant.etaMinutes) || 25) + 15) * 60_000,
          )
        : null;

      // ✅ الإصلاح: إضافة paymentMethod و customerLat/customerLng للطلب
      // ✅ إضافة preferredCourierId للطلب
      const newOrder = {
        id: orderRef.id,
        restaurantId, restaurantName: restaurant.name, items: orderItems, subtotal, discount, deliveryFee, total,
        promoCode: validatedPromoCode, status: orderStatus, createdAt: now, updatedAt: now,
        scheduledFor: scheduledMs ? scheduledMs : null,
        scheduledReleaseAt,
        // ✅ الحقول الجديدة: الوضع، رسم الاستلام، النقاط، الإكرامية
        fulfillmentMode,
        pickupFee,
        pickupAddress: isPickup ? (restaurant.address || restaurant.name || null) : null,
        pickupPhone: isPickup ? (restaurant.phone || null) : null,
        pickupPrepMinutes: isPickup ? Math.max(5, Number(featureCfg.pickup.defaultPrepMinutes) || 20) : null,
        pointsUsed,
        pointsDiscount,
        pointsAwarded: 0, // يُحدَّث عند التسليم/الاستلام فقط
        tip: requestedTip > 0 ? {
          declared: requestedTip,
          confirmed: null,
          status: "declared",
          method: "CASH",
          includeInRevenue: false, // ✅ لا تدخل إيراد المنصة ولا العمولة
        } : null,
        pipeline: isPickup ? "pickup" : "delivery",
        courierId: null,
        zoneName: zone?.name || null,
        paymentStatus: "unpaid", // ✅ لا يصبح مدفوعاً إلا بتحصيل فعلي عند التسليم
        statusHistory: [{ status: orderStatus, at: now, by: uid, role: "customer" }],
        // ✅ التسجيل الجديد بالبريد: الهاتف يُدخل يدوياً وقد يغيب أو يتأخر
        //    على الحسابات القديمة — الاسم يسقط للبريد ثم للهاتف كخيار أخير
        customerName: userData.displayName || userData.email || userData.phone || "زبون",
        customerPhone: userData.phone || "",
        etaMinutes: restaurant.etaMinutes || 25,
        deliveryAddress: isPickup
          ? (restaurant.address || "استلام من المطعم")
          : (userData.address || deliveryAddressDetails),
        deliveryAddressDetails: isPickup ? "" : deliveryAddressDetails,
        zoneId: isPickup ? null : zoneId, userId: uid,
        orderNotes: (typeof orderNotes === "string" ? orderNotes.trim() : "").slice(0, 500), // ✅ ملاحظات العميل (حتى 500 حرف)
        paymentMethod: "CASH", // ✅ ثابت: الدفع عند الاستلام فقط
        customerLat: isValidCoordinate(customerLat, customerLng) ? customerLat : null, // ✅ إحداثيات GPS
        customerLng: isValidCoordinate(customerLat, customerLng) ? customerLng : null, // ✅ إحداثيات GPS
        preferredCourierId: isPickup ? null : preferredCourierId, // ✅ الشوفير المفضل عبر كود الدعوة
        // ✅ الطلب المجدول لا يبدأ دعوة المندوب قبل تحريره للمطبخ
        // ✅ درجة مخاطر الطلب المجدول (لا تُغيّر السعر ولا تُلغي الطلب)
        riskScore: riskAssessment?.score ?? 0,
        riskFlags: riskAssessment?.flags ?? [],
        riskLevel: riskAssessment?.level ?? null,
        courierInviteStatus: preferredCourierId && !scheduledMs ? "pending" : null,
        courierInviteExpiresAt: preferredCourierId && !scheduledMs ? new Timestamp(now.seconds + 300, 0) : null,
      };

      t.set(orderRef, newOrder);
      // ✅ لوحة عامة مُجرَّدة للطلب المخصص لمندوب مفضل (قبل أن يصبح Ready)
      if (preferredCourierId && !scheduledMs && !isPickup) {
        t.set(
          db.doc(`orderBoard/${orderRef.id}`),
          orderBoardPayload(orderRef.id, newOrder, "Pending", false, preferredCourierId, now),
        );
      }
      // ✅ expireAt لسياسة TTL في Firestore
      if (idempotencyKey) {
        t.set(db.doc(`idempotencyKeys/${idempotencyKey}`), {
          createdAt: now,
          // ✅ expireAt لسياسة TTL في Firestore (تحتاج تفعيلها على الحقل)
          expireAt: Timestamp.fromMillis(now.toMillis() + 24 * 60 * 60 * 1000),
          uid,
          type: "place_order",
          entityId: orderRef.id,
          orderId: orderRef.id,
          amount: total,
          fingerprint: requestFingerprint,
        });
      }
      if (validatedPromoCode) {
        // ✅ حجز الكود: العدّادات + سجل التدقيق داخل نفس معاملة الطلب
        const promoRef = db.doc(`promoCodes/${validatedPromoCode}`);
        // الحجز يزيد العدّادات فقط (لا قراءة بعد كتابة داخل المعاملة)
        t.update(promoRef, {
          usageCount: FieldValue.increment(1),
          reservedCount: FieldValue.increment(1),
          totalDiscount: FieldValue.increment(round2(Math.abs(discount))),
          usedBy: FieldValue.arrayUnion(uid),
          lastUsedAt: now,
        });
        t.set(db.doc(`promoRedemptions/${orderRef.id}`), {
          orderId: orderRef.id,
          code: validatedPromoCode,
          uid,
          restaurantId,
          zoneId,
          discount: round2(discount),
          subtotal: round2(subtotal),
          status: "reserved",
          createdAt: now,
          finalizedAt: null,
        });
      }

      return { orderId: orderRef.id, order: { ...newOrder, id: orderRef.id }, duplicate: false };
    });

    // ✅ إشعار للشوفير المفضل إذا وجد — داخل التطبيق + Push حتى والإشعار مغلق
    if (!result.duplicate && result.order.preferredCourierId && !scheduledFor) {
      try {
        await db.collection('notifications').add({
          userId: result.order.preferredCourierId,
          title: 'طلب جديد من زبونك!',
          body: `لديك طلب جديد من ${result.order.customerName}. لديك 5 دقائق للقبول.`,
          orderId: result.orderId,
          type: 'priority_courier_invite',
          createdAt: Timestamp.now(),
          read: false
        });
        await sendPushToUser(
          result.order.preferredCourierId,
          'طلب جديد من زبونك! 🚀',
          `لديك 5 دقائق لقبول طلب ${result.order.customerName} قبل تحريره لجميع المندوبين.`,
          { url: '/driver', tag: `invite-${result.orderId}` },
        );
      } catch (e) {
        console.error('فشل إرسال إشعار للشوفير المفضل:', e);
      }
    }

    // ✅ إشعار صاحب المطعم بوصول طلب جديد
    if (!result.duplicate && !scheduledFor) {
      try {
        const restSnap = await db.doc(`restaurants/${restaurantId}`).get();
        const ownerId = restSnap.data()?.ownerId;
        if (ownerId) {
          await db.collection("notifications").add({
            userId: ownerId,
            title: "طلب جديد 🛎️",
            body: `طلب جديد من ${result.order.customerName} بقيمة ${result.order.total}.`,
            orderId: result.orderId,
            type: "new_order",
            createdAt: Timestamp.now(),
            read: false,
          });
          await sendPushToUser(
            ownerId,
            "طلب جديد 🛎️",
            `وصلك طلب من ${result.order.customerName} — افتح لوحة المطعم للقبول.`,
            { url: "/vendor", tag: `new-order-${result.orderId}` },
          );
        }
      } catch (e) {
        console.error("فشل إشعار المطعم بطلب جديد:", e);
      }
    }

    return { ok: true, orderId: result.orderId, order: result.order };
  }
);

// ✅ حساب/التحقق الموحّد لكود الخصم — نفس المنطق في checkPromo وplaceOrder
//    حتى لا تعرض الواجهة خصماً يرفضه الخادم.
type PromoLike = {
  percentOff?: number;
  amountOff?: number;
  discountType?: "percent" | "fixed";
  minOrder?: number;
  maxDiscount?: number;
  maxUses?: number;
  firstOrderOnly?: boolean;
  restaurantIds?: string[];
  zoneIds?: string[];
  usageCount?: number;
  totalDiscount?: number;
  startsAt?: any;
  expiresAt?: any;
  usedBy?: string[];
};

function evaluatePromo(
  promo: PromoLike,
  ctx: {
    uid: string;
    subtotal: number;
    restaurantId: string;
    /** منطقة التوصيل المختارة — تُستخدم لاستهداف مناطق محددة بالكود */
    zoneId?: string | null;
    isFirstOrder: boolean;
  },
) {
  if (promo.usedBy && Array.isArray(promo.usedBy) && promo.usedBy.includes(ctx.uid)) {
    throw new HttpsError("failed-precondition", "لقد قمت باستخدام كود الخصم هذا مسبقاً");
  }
  if (
    promo.startsAt &&
    typeof promo.startsAt.toMillis === "function" &&
    promo.startsAt.toMillis() > Date.now()
  ) {
    throw new HttpsError("failed-precondition", "كود الخصم لم يبدأ بعد");
  }
  if (
    promo.expiresAt &&
    typeof promo.expiresAt.toMillis === "function" &&
    promo.expiresAt.toMillis() < Date.now()
  ) {
    throw new HttpsError("failed-precondition", "انتهت صلاحية كود الخصم");
  }
  if (
    Array.isArray(promo.restaurantIds) &&
    promo.restaurantIds.length > 0 &&
    !promo.restaurantIds.includes(ctx.restaurantId)
  ) {
    throw new HttpsError("failed-precondition", "كود الخصم لا ينطبق على هذا المطعم");
  }
  // ✅ استهداف مناطق: كود بلا zoneIds يعمل في كل المناطق، وكود بمناطق
  //    محددة يُرفض لأي منطقة أخرى (الحكم على الخادم لا في الواجهة).
  if (Array.isArray(promo.zoneIds) && promo.zoneIds.length > 0) {
    const zoneId = ctx.zoneId ? String(ctx.zoneId) : "";
    if (!zoneId || !promo.zoneIds.includes(zoneId)) {
      throw new HttpsError("failed-precondition", "كود الخصم غير متاح لمنطقة التوصيل المختارة");
    }
  }
  if (promo.firstOrderOnly === true && !ctx.isFirstOrder) {
    throw new HttpsError("failed-precondition", "هذا الكود للطلب الأول فقط");
  }
  const maxUses = Number(promo.maxUses);
  // ✅ الحد الكلي يُقاس بالاستخدامات النشطة فعلياً (usageCount يتقدم على usedBy
  //    عند تعدد الاستخدامات لنفس المستخدم مستقبلاً)
  const usesSoFar = Math.max(
    Array.isArray(promo.usedBy) ? promo.usedBy.length : 0,
    Number((promo as any).usageCount) || 0,
  );
  if (Number.isFinite(maxUses) && maxUses > 0 && usesSoFar >= maxUses) {
    throw new HttpsError("failed-precondition", "بلغ كود الخصم الحد الأقصى للاستخدام");
  }
  const minOrder = Math.max(0, Number(promo.minOrder) || 0);
  const subtotal = round2(Math.max(0, ctx.subtotal));
  if (minOrder > 0 && subtotal < minOrder) {
    throw new HttpsError(
      "failed-precondition",
      `الحد الأدنى لاستخدام الكود ${minOrder} — أضف ${round2(minOrder - subtotal)}`,
    );
  }

  let discount = 0;
  if (promo.discountType === "fixed") {
    discount = Math.min(subtotal, Math.max(0, Number(promo.amountOff) || 0));
  } else {
    const percent = Math.min(100, Math.max(0, Number(promo.percentOff) || 0));
    discount = (subtotal * percent) / 100;
    const cap = Number(promo.maxDiscount);
    if (Number.isFinite(cap) && cap > 0) discount = Math.min(discount, cap);
  }
  discount = round2(Math.min(subtotal, Math.max(0, discount)));
  if (discount <= 0) {
    throw new HttpsError("failed-precondition", "هذا الكود لا يمنح خصماً على طلبك الحالي");
  }
  return { discount, minOrder };
}

// ✅ آلة الحالة الرسمية: 11 حالة + Scheduled.
//    "OutForDelivery" تبقى للتوافق فقط مع طلبات قديمة، وتُعامل كـ OnTheWay.
const validTransitions: Record<string, string[]> = {
  "Scheduled": ["Pending", "Cancelled"],
  "Pending": ["Accepted", "Rejected", "Cancelled"],
  "Accepted": ["Preparing", "Cancelled"],
  "Rejected": [],
  "Preparing": ["Ready", "Cancelled"],
  "Ready": ["Assigned", "Cancelled"],
  "Assigned": ["PickedUp", "Cancelled"],
  "PickedUp": ["OnTheWay", "Delivered", "Cancelled"],
  "OnTheWay": ["Delivered", "Cancelled"],
  "Delivered": [],
  "Cancelled": [],
  "OutForDelivery": ["Delivered"],
};

// ✅ تسجيل مستحقات المندوب والمطعم والمنصة في نفس معاملة التسليم.
//    لا قراءة بعد كتابة: كل القيم محسوبة مسبقاً، والكتابة merge/increment.
function applyDeliveryFinancials(
  driverId: string,
  restaurantId: string,
  collectedAmount: number,
  courierEarning: number,
  cashDueToAdmin: number,
  restaurantPayable: number,
  t: any,
  now: Timestamp,
) {
  t.set(
    db.doc(`driverWallets/${driverId}`),
    {
      driverId,
      totalCashInHand: FieldValue.increment(collectedAmount),
      cashDueToAdmin: FieldValue.increment(cashDueToAdmin),
      totalEarnings: FieldValue.increment(courierEarning),
      cashOrdersSinceSettlement: FieldValue.increment(1),
      updatedAt: now,
    },
    { merge: true },
  );

  t.set(
    db.doc(`restaurantWallets/${restaurantId}`),
    {
      restaurantId,
      pendingBalance: FieldValue.increment(round2(Math.max(0, restaurantPayable))),
      lifetimeEarned: FieldValue.increment(round2(Math.max(0, restaurantPayable))),
      updatedAt: now,
    },
    { merge: true },
  );
}

export const updateOrderStatus = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");
    assertRateLimit(uid, "updateOrderStatus", 60, 60_000);

    const { orderId, newStatus, targetDriverId, reason, collectedAmount, note } =
      request.data || {};
    if (typeof orderId !== "string" || !orderId || typeof newStatus !== "string") {
      throw new HttpsError("invalid-argument", "بيانات غير مكتملة");
    }
    if (!Object.prototype.hasOwnProperty.call(validTransitions, newStatus)) {
      throw new HttpsError("invalid-argument", "حالة طلب غير معروفة");
    }
    const cancelReason =
      typeof reason === "string" ? reason.trim().slice(0, 200) : null;
    const deliveryNote = typeof note === "string" ? note.trim().slice(0, 200) : null;

    const result = await db.runTransaction(async (t) => {
      const now = Timestamp.now();
      const orderRef = db.doc(`orders/${orderId}`);
      const boardRef = db.doc(`orderBoard/${orderId}`);
      const orderSnap = await t.get(orderRef);

      if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");

      const orderData = orderSnap.data()!;
      const currentStatus = orderData.status;
      const userSnap = await t.get(db.doc(`users/${uid}`));
      const role = userSnap.data()?.role;

      // ✅ إعادة المحاولة (شبكة/مهلة) بعد نجاح الانتقال: لا نعيد أي أثر مالي
      //    أو إشعار، ونرجع نجاحاً حتى لا تظهر للمستخدم رسالة فشل كاذبة.
      if (currentStatus === newStatus) {
        return { ok: true, duplicate: true, notify: null };
      }

      // ✅ لا يُحرَّر الطلب المجدول يدوياً من العميل/المطعم؛ دالة الجدولة فقط.
      if (currentStatus === "Scheduled" && newStatus === "Pending" && !isFullAdminRole(role)) {
        throw new HttpsError(
          "failed-precondition",
          "الطلب المجدول يُحرَّر تلقائياً في وقته — لا يمكن تحريره يدوياً",
        );
      }

      // ✅ صلاحية الإلغاء حسب المرحلة (لا إلغاء مجاني بعد بدء الطبخ):
      //    - الزبون: المجدول/الانتظار/المقبول فقط.
      //    - المطعم: حتى إسناد المندوب.
      //    - الأدمن: أي حالة غير منتهية.
      if (newStatus === "Cancelled") {
        const customerAllowed = ["Scheduled", "Pending", "Accepted"];
        const vendorAllowed = [
          "Scheduled", "Pending", "Accepted", "Preparing", "Ready", "Assigned",
        ];
        let canCancel = isFullAdminRole(role);
        if (!canCancel && orderData.userId === uid) {
          canCancel = customerAllowed.includes(currentStatus);
        }
        if (!canCancel && (role === "vendor" || role === "staff") && orderData.restaurantId) {
          const restSnap = await t.get(db.doc(`restaurants/${orderData.restaurantId}`));
          const managesRestaurant =
            role === "staff"
              ? userSnap.data()?.restaurantId === orderData.restaurantId
              : restSnap.exists && restSnap.data()?.ownerId === uid;
          canCancel = managesRestaurant && vendorAllowed.includes(currentStatus);
        }
        if (!canCancel) {
          throw new HttpsError(
            "permission-denied",
            "انتهت مهلة الإلغاء في هذه المرحلة — تواصل مع الدعم",
          );
        }

        // ✅ تحرير حجز كود الخصم يتم بعد نجاح المعاملة (finalizePromoRedemption)
        //    حتى لا تُخلط قراءات/كتابات داخل نفس المعاملة وتُمنع التكرار أصلاً.
      }

      // ✅ رفض المطعم للطلب (Pending → Rejected) قبل بدء التحضير.
      if (newStatus === "Rejected") {
        let authorized = isFullAdminRole(role);
        if (!authorized && (role === "vendor" || role === "staff") && orderData.restaurantId) {
          const restSnap = await t.get(db.doc(`restaurants/${orderData.restaurantId}`));
          authorized =
            role === "staff"
              ? userSnap.data()?.restaurantId === orderData.restaurantId
              : restSnap.exists && restSnap.data()?.ownerId === uid;
        }
        if (!authorized) {
          throw new HttpsError("permission-denied", "فقط المطعم يمكنه رفض الطلب");
        }
        // ✅ (انظر finalizePromoRedemption أدناه) — نفس سياسة الإلغاء
      }

      const allowed = validTransitions[currentStatus] || [];
      if (!allowed.includes(newStatus)) {
        throw new HttpsError(
          "failed-precondition",
          `لا يمكن تغيير الحالة من ${currentStatus} إلى ${newStatus}`,
        );
      }

      const historyEvent: Record<string, any> = {
        status: newStatus,
        at: now,
        by: uid,
        role: role || "unknown",
      };
      if (cancelReason) historyEvent.reason = cancelReason;
      const baseUpdate: Record<string, any> = {
        status: newStatus,
        updatedAt: now,
        statusHistory: FieldValue.arrayUnion(historyEvent),
      };
      if (newStatus === "Cancelled") {
        baseUpdate.cancelReason = cancelReason || "بدون سبب مسجل";
        baseUpdate.cancelledBy = uid;
        baseUpdate.cancelledAt = now;
      }
      if (newStatus === "Rejected") {
        baseUpdate.rejectedAt = now;
        baseUpdate.rejectionReason = cancelReason || "رفض المطعم الطلب";
      }

      // ✅ إسناد المندوب (Ready → Assigned): منع التزامن والطلبين، ونسخ
      //    بيانات التواصل للطلب. لا يعني أن المندوب استلم الطعام بعد.
      if (newStatus === "Assigned") {
        if (orderData.fulfillmentMode === "pickup") {
          throw new HttpsError("failed-precondition", "طلب الاستلام من المطعم لا يُسند إلى مندوب");
        }
        let courierId: string;
        let courierData: Record<string, any> | undefined;

        if (targetDriverId && isFullAdminRole(role)) {
          if (typeof targetDriverId !== "string") {
            throw new HttpsError("invalid-argument", "السائق المحدد غير صالح");
          }
          const driverSnap = await t.get(db.doc(`users/${targetDriverId}`));
          if (!driverSnap.exists || driverSnap.data()?.role !== "courier") {
            throw new HttpsError("invalid-argument", "السائق المحدد غير صالح");
          }
          courierId = targetDriverId;
          courierData = driverSnap.data() as Record<string, any>;
        } else if (role === "courier") {
          if (orderData.courierId && orderData.courierId !== uid) {
            throw new HttpsError("permission-denied", "هذا الطلب مسند لسائق آخر");
          }
          courierId = uid;
          courierData = userSnap.data() as Record<string, any> | undefined;
        } else {
          throw new HttpsError("permission-denied", "فقط المندوبون يمكنهم استلام الطلبات");
        }

        // ✅ احترام دعوة الأولوية: لا يسرق مندوب آخر طلباً ما زالت دعوته
        //    سارية. بعد انتهاء المهلة يصبح متاحاً حتى لو لم يعمل المجدول بعد.
        const inviteExpiresMs =
          orderData.courierInviteExpiresAt?.toMillis?.() || 0;
        const inviteActive =
          orderData.courierInviteStatus === "pending" &&
          orderData.preferredCourierId &&
          inviteExpiresMs > Date.now();
        if (
          inviteActive &&
          orderData.preferredCourierId !== courierId &&
          !isFullAdminRole(role)
        ) {
          throw new HttpsError(
            "failed-precondition",
            "هذا الطلب محجوز لمندوب آخر ضمن مهلة الأولوية",
          );
        }

        const busySnap = await t.get(
          db.collection("orders")
            .where("courierId", "==", courierId)
            .where("status", "in", ["Assigned", "PickedUp", "OnTheWay", "OutForDelivery"])
            .limit(1),
        );
        if (!busySnap.empty && busySnap.docs[0].id !== orderId) {
          throw new HttpsError("failed-precondition", "لديك توصيل جارٍ — أكمل الطلب الحالي أولاً");
        }

        t.update(orderRef, {
          ...baseUpdate,
          courierId,
          courierName: courierData?.displayName || null,
          courierPhone: courierData?.phone || null,
          assignedAt: now,
          courierAssignedAt: now,
        });
        // ✅ حذف البطاقة العامة فور الإسناد — لم يعد للمناديب الاطلاع عليها
        t.delete(boardRef);

        return {
          ok: true,
          notify: {
            userId: orderData.userId,
            event: "Assigned",
            title: "تم إسناد مندوب لطلبك 🛵",
            body: `المندوب ${courierData?.displayName || ""} في طريقه إلى ${orderData.restaurantName} لاستلام طلبك.`.trim(),
            type: "order_assigned",
            pushData: { url: "/order-tracking", tag: `status-${orderId}` },
          },
        };
      }

      // ✅ استلام المندوب للطعام من المطعم (Assigned → PickedUp):
      //    فقط المندوب المسند أو الأدمن، ويُسجَّل وقت الاستلام الحقيقي.
      if (newStatus === "PickedUp") {
        if (!isFullAdminRole(role) && orderData.courierId !== uid) {
          throw new HttpsError(
            "permission-denied",
            "فقط المندوب المسند يمكنه تأكيد استلام الطعام",
          );
        }
        t.update(orderRef, {
          ...baseUpdate,
          pickedUpAt: now,
        });
        t.delete(boardRef);
        return {
          ok: true,
          notify: {
            userId: orderData.userId,
            event: "PickedUp",
            title: "المندوب استلم طلبك 🛍️",
            body: `استلم ${orderData.courierName || "المندوب"} طلبك من ${orderData.restaurantName} وسيبدأ التوصيل.`,
            type: "order_picked_up",
            pushData: { url: "/order-tracking", tag: `status-${orderId}` },
          },
        };
      }

      // ✅ انطلاق المندوب إلى العميل (PickedUp → OnTheWay).
      if (newStatus === "OnTheWay") {
        if (!isFullAdminRole(role) && orderData.courierId !== uid) {
          throw new HttpsError(
            "permission-denied",
            "فقط المندوب المسند يمكنه بدء التوصيل",
          );
        }
        t.update(orderRef, {
          ...baseUpdate,
          onTheWayAt: now,
        });
        return {
          ok: true,
          notify: {
            userId: orderData.userId,
            event: "OnTheWay",
            title: "طلبك في الطريق! 🛵",
            body: `${orderData.courierName || "المندوب"} انطلق بطلبك من ${orderData.restaurantName} وهو متوجه إليك الآن.`,
            type: "order_out_for_delivery",
            pushData: { url: "/order-tracking", tag: `status-${orderId}` },
          },
        };
      }

      // ✅ التسليم: إثبات + تحصيل + قيود مالية ذرية (لا ازدواج).
      if (newStatus === "Delivered") {
        // ✅ طلب الاستلام يُغلق عبر confirmPickupOrder (زبون/إدارة) لا عبر مندوب
        if (orderData.fulfillmentMode === "pickup") {
          throw new HttpsError(
            "failed-precondition",
            "طلب الاستلام يُكمل من صفحة الطلب بعد استلامه من المطعم",
          );
        }
        const courierId = orderData.courierId;
        if (!courierId) {
          throw new HttpsError("failed-precondition", "لا يوجد سائق مرتبط بهذا الطلب");
        }
        if (orderData.courierId !== uid && !isFullAdminRole(role)) {
          throw new HttpsError(
            "permission-denied",
            "فقط السائق المسند أو الأدمن يمكنه تأكيد التسليم",
          );
        }

        const orderTotal = round2(Number(orderData.total) || 0);
        const collected =
          collectedAmount === undefined || collectedAmount === null
            ? orderTotal
            : round2(Number(collectedAmount));
        if (!Number.isFinite(collected) || collected < 0 || collected > 1_000_000) {
          throw new HttpsError("invalid-argument", "المبلغ المحصل غير صالح");
        }
        // ✅ المندوب لا يقرر مبلغاً أقل من الإجمالي؛ الفروقات للأدمن فقط.
        if (!isFullAdminRole(role) && Math.abs(collected - orderTotal) > 0.009) {
          throw new HttpsError(
            "failed-precondition",
            "المبلغ المحصل يجب أن يطابق إجمالي الطلب — راجع الإدارة لأي استثناء",
          );
        }

        const restaurantSnap = await t.get(
          db.doc(`restaurants/${orderData.restaurantId}`),
        );
        const settingsSnap = await t.get(
          db.doc(`restaurantSettings/${orderData.restaurantId}`),
        );
        const financeSnap = await t.get(db.doc("platformSettings/finance"));
        const restaurantData = restaurantSnap.data() || {};
        const settings = settingsSnap.data() || {};
        const finance = financeSnap.data() || {};
        // ✅ مصدر واحد لقرار العمولة: المستند الخاص أولاً، ثم القيمة العامة
        //    القديمة فقط إن لم يكتمل ترحيل العمولات والتحقق منه، ثم الافتراضي
        //    المالي. الدالة تقرأ حالة الترحيل داخل نفس المعاملة.
        const commission = await resolveCommissionPercent(
          (ref) => t.get(ref),
          orderData.restaurantId,
          settings,
          restaurantData,
          finance,
        );
        const commissionPercent = clampPercent(commission.percent);
        const netFood = round2(
          Math.max(0, (Number(orderData.subtotal) || 0) - (Number(orderData.discount) || 0)),
        );
        const platformCommission = round2((netFood * commissionPercent) / 100);
        const restaurantPayable = round2(Math.max(0, netFood - platformCommission));
        const deliveryFee = round2(Math.max(0, Number(orderData.deliveryFee) || 0));
        // سياسة افتراضية واضحة: رسم التوصيل كامل مستحق للمندوب، والمنصة
        // تعتمد على عمولة المطعم القابلة للضبط لكل مطعم من لوحة الإدارة.
        const courierEarning = deliveryFee;
        const cashDueToAdmin = round2(Math.max(0, collected - courierEarning));
        const ledgerRef = db.doc(`ledger/${orderId}`);
        const ledgerSnap = await t.get(ledgerRef);
        if (ledgerSnap.exists) {
          throw new HttpsError("already-exists", "تم تسجيل مالياً لهذا الطلب مسبقاً");
        }

        const financials = {
          orderTotal,
          customerPaid: collected,
          restaurantPayable,
          platformCommission,
          commissionPercent,
          commissionSource: commission.source,
          deliveryFee,
          courierEarning,
          courierCashDueToAdmin: cashDueToAdmin,
          cashVariance: round2(collected - orderTotal),
        };

        // ✅ قراءات النقاط قبل أول كتابة في المعاملة (قيد Firestore)
        const preparedPoints = await prepareOrderPoints(t, {
          orderId,
          order: { ...orderData, total: orderTotal, deliveryFee },
          userId: orderData.userId,
          now,
        }).catch((e) => {
          console.error("[points] تعذّر تحضير نقاط الطلب:", e);
          return null;
        });

        t.update(orderRef, {
          ...baseUpdate,
          deliveredAt: now,
          paymentStatus: collected >= orderTotal ? "cash_collected" : "cash_short",
          cashCollected: collected,
          financials,
          deliveryProof: {
            confirmedBy: uid,
            confirmedAt: now,
            courierId,
            collectedAmount: collected,
            note: deliveryNote,
          },
        });
        applyDeliveryFinancials(
          courierId,
          orderData.restaurantId,
          collected,
          courierEarning,
          cashDueToAdmin,
          restaurantPayable,
          t,
          now,
        );
        t.set(db.doc("platformWallet/main"), {
          commissionRevenue: FieldValue.increment(platformCommission),
          deliveryRevenue: 0,
          ordersCount: FieldValue.increment(1),
          updatedAt: now,
        }, { merge: true });
        t.set(ledgerRef, {
          entryId: orderId,
          type: "order_delivered",
          orderId,
          restaurantId: orderData.restaurantId,
          restaurantName: orderData.restaurantName || null,
          courierId,
          subtotal: round2(Number(orderData.subtotal) || 0),
          discount: round2(Number(orderData.discount) || 0),
          deliveryFee,
          orderTotal,
          customerPaid: collected,
          paymentMethod: orderData.paymentMethod || "CASH",
          paymentStatus: "cash_collected",
          platformCommission,
          commissionPercent,
          commissionSource: commission.source,
          restaurantPayable,
          courierEarning,
          courierCashDueToAdmin: cashDueToAdmin,
          cashVariance: round2(collected - orderTotal),
          postedBy: uid,
          createdAt: now,
        });

        // ✅ دفتر أستاذ مركزي: قيد مستقل لكل طرف بمعرّف حتمي
        //    (`ledger/{orderId}__party`) فلا يمكن أن يتكرر القيد عند إعادة المحاولة،
        //    ولا يُعدَّل قيد قائم — التصحيح يكون بقيد مقابل فقط.
        const groupId = orderId;
        const baseEntry = {
          groupId,
          orderId,
          restaurantId: orderData.restaurantId,
          restaurantName: orderData.restaurantName || null,
          courierId,
          currency: "ILS",
          status: "posted",
          corrects: null,
          createdAt: now,
          postedBy: uid,
        };
        t.set(db.doc(`ledger/${orderId}__restaurant`), {
          ...baseEntry,
          entryId: `${orderId}__restaurant`,
          type: "restaurant_payable",
          partyKind: "restaurant",
          partyId: orderData.restaurantId,
          debit: 0,
          credit: restaurantPayable,
          amount: restaurantPayable,
          grossFood: round2(Number(orderData.subtotal) || 0),
          discount: round2(Number(orderData.discount) || 0),
          commission: platformCommission,
          commissionPercent,
          commissionSource: commission.source,
        });
        t.set(db.doc(`ledger/${orderId}__courier`), {
          ...baseEntry,
          entryId: `${orderId}__courier`,
          type: "courier_earning",
          partyKind: "courier",
          partyId: courierId,
          debit: 0,
          credit: courierEarning,
          amount: courierEarning,
          cashCollected: collected,
          cashDueToAdmin,
        });
        t.set(db.doc(`ledger/${orderId}__platform`), {
          ...baseEntry,
          entryId: `${orderId}__platform`,
          type: "platform_commission",
          partyKind: "platform",
          partyId: "platform",
          debit: 0,
          credit: platformCommission,
          amount: platformCommission,
        });
        t.set(db.doc(`ledger/${orderId}__cod`), {
          ...baseEntry,
          entryId: `${orderId}__cod`,
          type: "cod_collected",
          partyKind: "courier",
          partyId: courierId,
          debit: 0,
          credit: 0,
          amount: round2(collected - courierEarning),
          cashCollected: collected,
          cashVariance: round2(collected - orderTotal),
          note: "كاش محصَّل من العميل يستحق للمنصة بعد استبعاد مستحق المندوب",
        });
        t.delete(boardRef);

        // ✅ منح نقاط الولاء بعد التسليم الفعلي فقط (idempotent بمستند earn_{orderId}).
        //    الكتابة فقط هنا — كل قراءات النقاط تمّت قبل أول كتابة.
        const pointsAwarded = applyOrderPoints(t, preparedPoints, now);

        return {
          ok: true,
          pointsAwarded,
          notify: {
            userId: orderData.userId,
            event: "Delivered",
            title: "تم توصيل طلبك ✅",
            body: `استمتعت بالوجبة؟ نتمنى لك يوماً سعيداً من ${orderData.restaurantName}!`,
            type: "order_delivered",
            pushData: { url: "/orders", tag: `status-${orderId}` },
          },
        };
      }

      // ✅ حالات المطبخ: الأدمن أو مالك المطعم فقط.
      if (
        newStatus === "Accepted" ||
        newStatus === "Rejected" ||
        newStatus === "Preparing" ||
        newStatus === "Ready"
      ) {
        let authorized = isFullAdminRole(role);
        if (!authorized && (role === "vendor" || role === "staff")) {
          const restSnap = await t.get(db.doc(`restaurants/${orderData.restaurantId}`));
          authorized =
            role === "staff"
              ? userSnap.data()?.restaurantId === orderData.restaurantId
              : restSnap.exists && restSnap.data()?.ownerId === uid;
        }
        if (!authorized) {
          throw new HttpsError("permission-denied", "غير مصرح بتغيير حالة هذا الطلب");
        }

        t.update(orderRef, baseUpdate);

        // ✅ الرفض يغلق الطلب نهائياً — لا تبقى بطاقة عامة أو دعوة معلقة.
        if (newStatus === "Rejected") {
          t.delete(boardRef);
        }

        if (newStatus === "Ready") {
          const preferredPending =
            orderData.courierInviteStatus === "pending" && orderData.preferredCourierId;
          if (orderData.courierId || orderData.fulfillmentMode === "pickup") {
            // مندوب معيَّن مسبقاً أو طلب استلام — لا حاجة لبطاقة عامة
            t.delete(boardRef);
          } else {
            t.set(
              boardRef,
              orderBoardPayload(
                orderId,
                orderData,
                "Ready",
                !preferredPending,
                preferredPending ? orderData.preferredCourierId : null,
                now,
              ),
            );
          }
        } else if (orderData.preferredCourierId
                   && orderData.courierInviteStatus === "pending") {
          t.set(boardRef, { status: newStatus, updatedAt: now }, { merge: true });
        }

        const kitchenMessages: Record<string, { title: string; body: string; type: string }> = {
          Accepted: {
            title: "تم قبول طلبك ✅",
            body: `بدأ ${orderData.restaurantName} تجهيز طلبك.`,
            type: "order_accepted",
          },
          Preparing: {
            title: "طلبك قيد التحضير 👨‍🍳",
            body: `${orderData.restaurantName} يعمل على طلبك الآن.`,
            type: "order_preparing",
          },
          Ready: {
            title: orderData.fulfillmentMode === "pickup" ? "طلبك جاهز للاستلام 🛍️" : "طلبك جاهز 🛎️",
            body: orderData.fulfillmentMode === "pickup"
              ? `طلبك من ${orderData.restaurantName} جاهز — توجّه لاستلامه من المطعم.`
              : `طلبك من ${orderData.restaurantName} جاهز — بانتظار مندوب.`,
            type: "order_ready",
          },
          Rejected: {
            title: "اعتذر المطعم عن طلبك",
            body: `${orderData.restaurantName} لم يتمكن من قبول الطلب${
              cancelReason ? ` — السبب: ${cancelReason}` : ""
            }. لم يُخصم منك شيء.`,
            type: "order_rejected",
          },
        };
        const msg = kitchenMessages[newStatus];
        return {
          ok: true,
          duplicate: false,
          notify: msg
            ? {
                userId: orderData.userId,
                event: newStatus,
                title: msg.title,
                body: msg.body,
                type: msg.type,
                pushData: { url: "/order-tracking", tag: `status-${orderId}` },
              }
            : null,
        };
      }

      // ✅ إلغاء (أو أي انتقال متبقٍ): تحديث الطلب وحذف البطاقة العامة.
      t.update(orderRef, baseUpdate);
      t.delete(boardRef);
      return {
        ok: true,
        notify:
          newStatus === "Cancelled" && orderData.userId !== uid
            ? {
                userId: orderData.userId,
                event: "Cancelled",
                title: "تم إلغاء الطلب",
                body: `أُلغي طلبك من ${orderData.restaurantName}${
                  cancelReason ? ` — السبب: ${cancelReason}` : ""
                }.`,
                type: "order_cancelled",
                pushData: { url: "/orders", tag: `status-${orderId}` },
              }
            : null,
      };
    });

    // ✅ إغلاق حجز كود الخصم بعد نجاح المعاملة (idempotent):
    //    إلغاء/رفض → تحرير الحجز وإرجاع العدّادات؛ تسليم → تحويله إلى مستهلك.
    if (newStatus === "Cancelled" || newStatus === "Rejected") {
      await finalizePromoRedemption(orderId, "released");
    } else if (newStatus === "Delivered") {
      await finalizePromoRedemption(orderId, "consumed");
      // ✅ تثبيت عدد النقاط الممنوحة على مستند الطلب (بعد نجاح المعاملة)
      const awarded = (result as { pointsAwarded?: number })?.pointsAwarded;
      if (awarded && awarded > 0) {
        await db.doc(`orders/${orderId}`)
          .set({ pointsAwarded: awarded }, { merge: true })
          .catch((e) => console.warn("[points] تعذّر تثبيت النقاط على الطلب:", e));
      }
    }

    if (result.notify) {
      const n = result.notify;
      await notifyOnce(
        `${orderId}_${n.event}`,
        n.userId,
        n.title,
        n.body,
        n.type,
        orderId,
        { title: n.title, body: n.body, data: n.pushData },
      );
    }

    return { ok: true };
  },
);

export const checkPromo = onCall(
  { ...appCheckOpts, region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "checkPromo", 30, 60_000);

    const code = typeof request.data?.code === "string" ? request.data.code.trim().toUpperCase() : "";
    if (!code) throw new HttpsError("invalid-argument", "أدخل كود الخصم");

    const promoSnap = await db.doc(`promoCodes/${code}`).get();
    if (!promoSnap.exists) throw new HttpsError("not-found", "كود غير صالح");

    const promo = promoSnap.data()!;
    if (promo.active !== true) throw new HttpsError("failed-precondition", "هذا الكود غير مفعّل حالياً");

    const restaurantId = typeof request.data?.restaurantId === "string"
      ? request.data.restaurantId
      : "";
    const rawSubtotal = Number(request.data?.subtotal);
    const subtotal = Number.isFinite(rawSubtotal) && rawSubtotal >= 0 ? rawSubtotal : 0;
    const priorOrderSnap = await db.collection("orders")
      .where("userId", "==", uid)
      .limit(1)
      .get();
    const zoneId = typeof request.data?.zoneId === "string" ? request.data.zoneId : "";
    const evaluated = evaluatePromo(promo as PromoLike, {
      uid,
      subtotal,
      restaurantId,
      zoneId,
      isFirstOrder: priorOrderSnap.empty,
    });

    return {
      ok: true,
      code,
      percentOff: Math.min(100, Math.max(0, Number(promo.percentOff) || 0)),
      amountOff: Math.max(0, Number(promo.amountOff) || 0),
      discountType: promo.discountType === "fixed" ? "fixed" : "percent",
      maxDiscount: Number(promo.maxDiscount) || null,
      minOrder: evaluated.minOrder,
      discount: evaluated.discount,
    };
  }
);

/**
 * ✅ تعديل طلب بعد إنشائه — بحدود صارمة:
 *    - الزبون يعدّل: تفاصيل العنوان، الملاحظات، ووقت الجدولة (قبل القبول فقط).
 *    - المطعم/الموظف يعدّل: ملاحظات المطبخ فقط (قبل التسليم وقبل التسليم للمندوب).
 *    - الإدارة: نفس الحقول مع تسجيل السبب.
 *    الأسعار والبنود والمنطقة لا تُعدَّل هنا — تغييرها يعني إلغاء وإعادة طلب
 *    (حماية للمال ولأثر العمولة).
 *    كل تعديل يُسجَّل في `orderEdits/{editId}` مع قبل/بعد، ويُشعر الطرف الآخر.
 */
export const editOrder = onCall<{
  orderId?: string;
  deliveryAddressDetails?: string;
  orderNotes?: string;
  scheduledFor?: number | null;
  reason?: string;
}>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");
    assertRateLimit(uid, "editOrder", 20, 60_000);
    await assertDurableRateLimit(uid, "editOrder", 2, 120_000);

    const orderId = typeof request.data?.orderId === "string" ? request.data.orderId : "";
    if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

    const userSnap = await db.doc(`users/${uid}`).get();
    const userData = userSnap.data() || {};
    const role = userData.role as string | undefined;
    const isAdmin = isFullAdminRole(role);

    const result = await db.runTransaction(async (t) => {
      const orderRef = db.doc(`orders/${orderId}`);
      const orderSnap = await t.get(orderRef);
      if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
      const order = orderSnap.data()!;
      const status = String(order.status || "");

      const isCustomer = order.userId === uid;
      // ✅ قراءة المطعم قبل أي كتابة (قاعدة القراءة-قبل-الكتابة في المعاملات)
      const restSnap = await t.get(db.doc(`restaurants/${order.restaurantId}`));
      const restData = restSnap.data() || {};
      let isVendor = false;
      if (!isCustomer && (role === "vendor" || role === "staff")) {
        isVendor =
          role === "staff"
            ? userData.restaurantId === order.restaurantId
            : restData.ownerId === uid;
      }
      if (!isCustomer && !isVendor && !isAdmin) {
        throw new HttpsError("permission-denied", "غير مصرح بتعديل هذا الطلب");
      }

      const now = Timestamp.now();
      const patch: Record<string, any> = {};
      const changes: Record<string, { before: any; after: any }> = {};

      const rawAddress = request.data?.deliveryAddressDetails;
      if (typeof rawAddress === "string") {
        const address = rawAddress.trim();
        if (address.length < 3 || address.length > MAX_TEXT) {
          throw new HttpsError("invalid-argument", "تفاصيل العنوان غير صالحة");
        }
        if (!isAdmin && ["Accepted", "Preparing", "Ready", "Assigned", "PickedUp", "OnTheWay", "Delivered", "Cancelled", "Rejected"].includes(status)) {
          throw new HttpsError(
            "failed-precondition",
            "لا يمكن تغيير العنوان بعد قبول المطعم — تواصل مع الدعم",
          );
        }
        if (address !== (order.deliveryAddressDetails || "")) {
          changes.deliveryAddressDetails = {
            before: order.deliveryAddressDetails || "",
            after: address,
          };
          patch.deliveryAddressDetails = address;
        }
      }

      const rawNotes = request.data?.orderNotes;
      if (typeof rawNotes === "string") {
        const notes = rawNotes.trim().slice(0, 300);
        if (!["Pending", "Scheduled", "Accepted", "Preparing"].includes(status) && !isAdmin) {
          throw new HttpsError(
            "failed-precondition",
            "لا يمكن تعديل الملاحظات في هذه المرحلة",
          );
        }
        if (notes !== (order.orderNotes || "")) {
          changes.orderNotes = { before: order.orderNotes || "", after: notes };
          patch.orderNotes = notes;
        }
      }

      if (request.data && "scheduledFor" in request.data) {
        if (!isCustomer && !isAdmin) {
          throw new HttpsError("permission-denied", "الجدولة يعدّلها صاحب الطلب فقط");
        }
        const raw = request.data.scheduledFor;
        if (raw === null) {
          if (!["Pending", "Scheduled"].includes(status)) {
            throw new HttpsError("failed-precondition", "لا يمكن إلغاء الجدولة الآن");
          }
          if (order.scheduledFor) {
            changes.scheduledFor = { before: order.scheduledFor, after: null };
            patch.scheduledFor = FieldValue.delete();
            patch.status = "Pending";
            patch.isScheduled = false;
          }
        } else {
          const when = Number(raw);
          if (!Number.isFinite(when)) {
            throw new HttpsError("invalid-argument", "وقت الجدولة غير صالح");
          }
          const minLead = 20 * 60_000;
          if (when < Date.now() + minLead) {
            throw new HttpsError(
              "failed-precondition",
              "وقت الجدولة يجب أن يكون بعد 20 دقيقة على الأقل",
            );
          }
          if (when > Date.now() + 7 * 24 * 60 * 60 * 1000) {
            throw new HttpsError("failed-precondition", "أقصى جدولة أسبوع واحد");
          }
          if (!["Pending", "Scheduled"].includes(status)) {
            throw new HttpsError(
              "failed-precondition",
              "لا يمكن تغيير الجدولة بعد قبول المطعم",
            );
          }
          const before = order.scheduledFor?.toMillis?.() ?? order.scheduledFor ?? null;
          if (before !== when) {
            changes.scheduledFor = { before, after: when };
            patch.scheduledFor = Timestamp.fromMillis(when);
            patch.status = "Scheduled";
            patch.isScheduled = true;
          }
        }
      }

      if (Object.keys(changes).length === 0) {
        return { changed: false, changes: {}, order };
      }

      patch.updatedAt = now;
      patch.editCount = FieldValue.increment(1);
      patch.lastEditedAt = now;
      t.update(orderRef, patch);

      const editRef = db.collection("orderEdits").doc();
      t.set(editRef, {
        editId: editRef.id,
        orderId,
        userId: order.userId,
        restaurantId: order.restaurantId || null,
        editedBy: uid,
        editorRole: role || null,
        reason:
          typeof request.data?.reason === "string"
            ? request.data.reason.trim().slice(0, 300)
            : null,
        changes,
        beforeStatus: status,
        afterStatus: patch.status || status,
        createdAt: now,
      });

      // ✅ إشعار الطرف الآخر — الزبون يُشعَر عند تعديل المطعم/الإدارة والعكس
      const notifyVendor = isCustomer || isAdmin;
      const notifRef = db.collection("notifications").doc();
      t.set(notifRef, {
        userId: notifyVendor ? restData.ownerId || null : order.userId,
        restaurantId: notifyVendor ? order.restaurantId : null,
        audience: notifyVendor ? "restaurant" : "customer",
        title: notifyVendor ? "تعديل على طلب" : "تعديل على طلبك",
        body: notifyVendor
          ? `عدّل الزبون الطلب #${orderId.slice(-6)} (${Object.keys(changes).join("، ")}) — راجع التفاصيل.`
          : `عدّلت الإدارة/المطعم طلبك #${orderId.slice(-6)} (${Object.keys(changes).join("، ")}).`,
        type: "order_edited",
        orderId,
        read: false,
        createdAt: now,
      });

      return { changed: true, changes, order };
    });

    return {
      ok: true,
      changed: result.changed,
      changes: Object.keys(result.changes),
      message: result.changed ? "تم حفظ التعديل وإشعار الطرف الآخر" : "لا تغييرات للحفظ",
    };
  },
);

/**
 * ✅ "اطلب مندوب" — المطعم يطلب مندوب دلفري لطلب جاهز:
 *    - يتحقق أن الطالب مالك المطعم أو أدمن
 *    - الطلب يجب أن يكون Ready وبلا مندوب
 *    - حد أقصى طلب كل دقيقتين لنفس الطلب (منع الإزعاج)
 *    - Push لكل المندوبين المسجلين للإشعارات
 */
export const requestCourier = onCall(
  { ...appCheckOpts, region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");

    assertRateLimit(uid, "requestCourier", 10, 60_000);
    const { orderId } = request.data;
    if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

    const orderRef = db.doc(`orders/${orderId}`);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");

    const orderData = orderSnap.data()!;

    // صلاحية: أدمن أو مالك المطعم
    const userSnap = await db.doc(`users/${uid}`).get();
    const role = userSnap.data()?.role;
    let authorized = isFullAdminRole(role);
    if (!authorized && (role === "vendor" || role === "staff")) {
      const restSnap = await db.doc(`restaurants/${orderData.restaurantId}`).get();
      authorized =
        role === "staff"
          ? userSnap.data()?.restaurantId === orderData.restaurantId
          : restSnap.exists && restSnap.data()?.ownerId === uid;
    }
    if (!authorized) throw new HttpsError("permission-denied", "غير مصرح بطلب مندوب لهذا الطلب");

    if (orderData.status !== "Ready") throw new HttpsError("failed-precondition", "الطلب ليس جاهزاً للاستلام بعد");
    if (orderData.courierId) throw new HttpsError("failed-precondition", "طلبك لديه مندوب بالفعل");

    // حد الإزعاج: طلب كل دقيقتين كحد أقصى
    const lastAt = orderData.lastCourierRequestedAt;
    if (lastAt && Date.now() - lastAt.toMillis() < 2 * 60 * 1000) {
      throw new HttpsError("resource-exhausted", "تم إرسال الطلب للمندوبين قبل قليل — انتظر دقيقتين");
    }

    const now = Timestamp.now();
    await orderRef.update({ lastCourierRequestedAt: now });
    // ✅ إنشاء/تحديث بطاقة الطلب العامة (تدعم أيضاً الطلبات الجاهزة قبل
    //    نشر هذه النسخة والتي لا بطاقة لها بعد).
    await db.doc(`orderBoard/${orderId}`).set(
      orderBoardPayload(
        orderId,
        orderData,
        "Ready",
        !(orderData.courierInviteStatus === "pending" && orderData.preferredCourierId),
        orderData.courierInviteStatus === "pending" ? orderData.preferredCourierId : null,
        now,
      ),
      { merge: true },
    );

    // Push لكل المندوبين
    const couriersSnap = await db.collection("users")
      .where("role", "==", "courier")
      .limit(25)
      .get();

    const restaurantName = orderData.restaurantName || "مطعم";
    await Promise.all(
      couriersSnap.docs
        .filter((d) => d.id !== orderData.preferredCourierId)
        .map((d) =>
          sendPushToUser(
            d.id,
            `مندوب مطلوب! 🛵 ${restaurantName}`,
            "يوجد طلب جاهز بانتظار مندوب — افتح لوحة المندوب للاستلام.",
            { url: "/driver", tag: `request-courier-${orderId}` },
          ),
        ),
    );

    return { ok: true, notified: couriersSnap.size };
  }
);

export const settleDriverCash = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");

    assertRateLimit(uid, "settleDriverCash", 20, 60_000);
    await assertDurableRateLimit(uid, "settleDriverCash", 10, 60_000);
    const { driverId, amountReceived, notes, settlementId } = request.data || {};
    if (typeof driverId !== "string" || !driverId) {
      throw new HttpsError("invalid-argument", "معرّف السائق مطلوب");
    }
    const received = round2(Number(amountReceived));
    if (!Number.isFinite(received) || received < 0 || received > 10_000_000) {
      throw new HttpsError("invalid-argument", "المبلغ المستلم غير صالح");
    }
    if (settlementId !== undefined
        && (typeof settlementId !== "string" || settlementId.length > 128)) {
      throw new HttpsError("invalid-argument", "معرّف التسوية غير صالح");
    }
    const noteText = typeof notes === "string" ? notes.trim().slice(0, 300) : "";

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFinanceRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "المالية أو الإدارة فقط");
    }

    const settleFingerprint = operationFingerprint({
      type: "driver_cash_settlement",
      driverId,
      received,
      settledBy: uid,
    });

    const summary = await db.runTransaction(async (t) => {
      const now = Timestamp.now();
      const settlementRef = settlementId
        ? db.doc(`settlements/${settlementId}`)
        : db.collection("settlements").doc();

      // ✅ التحقق من التكرار أولاً: إعادة المحاولة بعد نجاح التسوية يجب أن
      //    تعيد النتيجة الأصلية حتى لو أصبح رصيد المحفظة صفراً. وإذا تغيّر
      //    المبلغ أو المندوب لنفس المعرّف فهذا خطأ في الواجهة يُرفض بوضوح
      //    بدل إرجاع نتيجة عملية أخرى.
      if (settlementId) {
        const existing = await t.get(settlementRef);
        if (existing.exists) {
          const prev = existing.data()!;
          if (prev.driverId && prev.driverId !== driverId) {
            throw new HttpsError("permission-denied", "معرّف تسوية مستخدم لمندوب آخر");
          }
          if (prev.requestFingerprint && prev.requestFingerprint !== settleFingerprint) {
            throw new HttpsError(
              "already-exists",
              "هذا المعرّف استُخدم لتسوية بمبلغ/بيانات مختلفة — استخدم عملية جديدة",
            );
          }
          return {
            duplicate: true,
            settlementId: settlementRef.id,
            amountExpected: Number(prev.amountExpected) || 0,
            amountReceived: Number(prev.amountReceived) || 0,
            shortageCarried: Number(prev.shortageCarried) || 0,
            overageCredit: Number(prev.overageCredit) || 0,
          };
        }
      }

      const walletRef = db.doc(`driverWallets/${driverId}`);
      const walletSnap = await t.get(walletRef);
      if (!walletSnap.exists) {
        throw new HttpsError("not-found", "محفظة السائق غير موجودة");
      }
      const wallet = walletSnap.data()!;

      // ✅ المصدر الأساسي هو cashDueToAdmin؛ الرصيد القديم fallback للتوافق.
      const expected = round2(
        Number(
          wallet.cashDueToAdmin !== undefined
            ? wallet.cashDueToAdmin
            : wallet.totalCashInHand,
        ) || 0,
      );
      // ✅ لا تسوية فارغة (صفر مقابل صفر) — كانت تُنشئ سجلات مالية بلا معنى
      if (expected <= 0 && received <= 0) {
        throw new HttpsError(
          "failed-precondition",
          "لا يوجد كاش مستحق على هذا المندوب — لا حاجة لتسوية",
        );
      }
      const difference = round2(received - expected);
      const shortageCarried = round2(Math.max(0, expected - received));
      const overageCredit = round2(Math.max(0, received - expected));

      t.set(settlementRef, {
        settlementId: settlementRef.id,
        type: "driver_cash_settlement",
        driverId,
        amountExpected: expected,
        amountReceived: received,
        difference,
        shortageCarried,
        overageCredit,
        ordersCount: Number(wallet.cashOrdersSinceSettlement) || 0,
        totalCashCollected: round2(Number(wallet.totalCashInHand) || 0),
        settledBy: uid,
        settledByName: userSnap.data()?.displayName || null,
        notes: noteText,
        operationKey: settlementRef.id,
        requestFingerprint: settleFingerprint,
        createdAt: now,
      });

      t.set(
        walletRef,
        {
          totalCashInHand: 0,
          // ✅ العجز لا يُمسح: يُرحَّل كدين على المندوب حتى التسوية التالية.
          cashDueToAdmin: shortageCarried,
          cashOrdersSinceSettlement: 0,
          creditBalance: FieldValue.increment(overageCredit),
          totalShortage: FieldValue.increment(shortageCarried),
          lastSettlementAt: now,
          lastSettlementId: settlementRef.id,
          updatedAt: now,
        },
        { merge: true },
      );

      // ✅ سجل تدقيق مالي مستقل بجانب التسوية — لا يُعدَّل لاحقاً من العميل.
      t.set(db.doc(`ledger/${settlementRef.id}`), {
        entryId: settlementRef.id,
        type: "driver_cash_settlement",
        partyKind: "courier",
        partyId: driverId,
        debit: received,
        credit: 0,
        amount: received,
        status: "posted",
        corrects: null,
        driverId,
        amountExpected: expected,
        amountReceived: received,
        difference,
        shortageCarried,
        overageCredit,
        ordersCount: Number(wallet.cashOrdersSinceSettlement) || 0,
        postedBy: uid,
        createdAt: now,
      });

      return {
        duplicate: false,
        settlementId: settlementRef.id,
        amountExpected: expected,
        amountReceived: received,
        shortageCarried,
        overageCredit,
      };
    });

    return { ok: true, ...summary };
  }
);

/**
 * ✅ صرف مستحقات مطعم — إجراء مالي للأدمن فقط، داخل معاملة واحدة:
 *    يقرأ الرصيد المعلق، يسجّل الصرف في restaurantPayouts وledger،
 *    ثم يخصم المبلغ. لا يمكن صرف نفس الرصيد مرتين.
 */
export const settleRestaurantPayable = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");

    assertRateLimit(uid, "settleRestaurantPayable", 20, 60_000);
    await assertDurableRateLimit(uid, "settleRestaurantPayable", 10, 60_000);
    const { restaurantId, amountPaid, notes, payoutId } = request.data || {};
    if (typeof restaurantId !== "string" || !restaurantId) {
      throw new HttpsError("invalid-argument", "معرّف المطعم مطلوب");
    }
    const paid = round2(Number(amountPaid));
    if (!Number.isFinite(paid) || paid <= 0 || paid > 10_000_000) {
      throw new HttpsError("invalid-argument", "مبلغ الصرف غير صالح");
    }
    if (payoutId !== undefined
        && (typeof payoutId !== "string" || payoutId.length > 128)) {
      throw new HttpsError("invalid-argument", "معرّف الصرف غير صالح");
    }
    const noteText = typeof notes === "string" ? notes.trim().slice(0, 300) : "";

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFinanceRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "المالية أو الإدارة فقط");
    }

    const payoutFingerprint = operationFingerprint({
      type: "restaurant_payout",
      restaurantId,
      paid,
      paidBy: uid,
    });

    const summary = await db.runTransaction(async (t) => {
      const now = Timestamp.now();
      const payoutRef = payoutId
        ? db.doc(`restaurantPayouts/${payoutId}`)
        : db.collection("restaurantPayouts").doc();

      // ✅ التحقق من التكرار قبل فحص الرصيد — وإلا فإن إعادة المحاولة بعد
      //    صرف كامل الرصيد تفشل بدل أن تعيد نتيجة الصرف الأصلية.
      if (payoutId) {
        const existing = await t.get(payoutRef);
        if (existing.exists) {
          const prev = existing.data()!;
          if (prev.restaurantId && prev.restaurantId !== restaurantId) {
            throw new HttpsError("permission-denied", "معرّف صرف يخص مطعماً آخر");
          }
          if (prev.requestFingerprint && prev.requestFingerprint !== payoutFingerprint) {
            throw new HttpsError(
              "already-exists",
              "هذا المعرّف استُخدم لصرف بمبلغ/بيانات مختلفة — استخدم عملية جديدة",
            );
          }
          return {
            duplicate: true,
            payoutId: payoutRef.id,
            amountExpected: Number(prev.amountExpected) || 0,
            amountPaid: Number(prev.amountPaid) || 0,
            remainingBalance: Number(prev.remainingBalance) || 0,
            overpayment: Number(prev.overpayment) || 0,
          };
        }
      }

      const walletRef = db.doc(`restaurantWallets/${restaurantId}`);
      const walletSnap = await t.get(walletRef);
      if (!walletSnap.exists) {
        throw new HttpsError("not-found", "لا توجد مستحقات مسجلة لهذا المطعم");
      }
      const pending = round2(Number(walletSnap.data()?.pendingBalance) || 0);
      if (pending <= 0) {
        throw new HttpsError("failed-precondition", "لا يوجد رصيد مستحق لهذا المطعم");
      }

      const remainingBalance = round2(Math.max(0, pending - paid));
      const overpayment = round2(Math.max(0, paid - pending));

      t.set(payoutRef, {
        payoutId: payoutRef.id,
        type: "restaurant_payout",
        restaurantId,
        amountExpected: pending,
        amountPaid: paid,
        remainingBalance,
        overpayment,
        paidBy: uid,
        paidByName: userSnap.data()?.displayName || null,
        notes: noteText,
        operationKey: payoutRef.id,
        requestFingerprint: payoutFingerprint,
        createdAt: now,
      });
      t.set(
        walletRef,
        {
          pendingBalance: remainingBalance,
          lifetimePaid: FieldValue.increment(paid),
          advanceBalance: FieldValue.increment(overpayment),
          lastPayoutAt: now,
          lastPayoutId: payoutRef.id,
          updatedAt: now,
        },
        { merge: true },
      );
      t.set(db.doc(`ledger/${payoutRef.id}`), {
        entryId: payoutRef.id,
        type: "restaurant_payout",
        partyKind: "restaurant",
        partyId: restaurantId,
        debit: paid,
        credit: 0,
        amount: paid,
        status: "posted",
        corrects: null,
        restaurantId,
        amountExpected: pending,
        amountPaid: paid,
        remainingBalance,
        overpayment,
        postedBy: uid,
        createdAt: now,
      });

      return {
        duplicate: false,
        payoutId: payoutRef.id,
        amountExpected: pending,
        amountPaid: paid,
        remainingBalance,
        overpayment,
      };
    });

    return { ok: true, ...summary };
  }
);

/**
 * ✅ دالة جديدة: قبول أو رفض دعوة الطلب المفضل
 * يستخدمها الشوفير للرد على دعوات الطلبات ذات الأولوية
 */
// ============================================================================
// ✅ Cycle B — النواة المالية: كشوف حساب الأطراف، القيود التصحيحية، النزاعات
//    مبادئ ثابتة:
//    - الدفتر `ledger` ملحق-فقط (append-only): لا تعديل ولا حذف لأي مبلغ.
//    - أي تصحيح = قيد جديد `type: "correction"` يحمل `corrects` و`reason`.
//    - معرّفات القيود حتمية (`{orderId}__party`) أو مشتقة من مفتاح العملية،
//      فلا يمكن أن يتكرر قيد عند إعادة المحاولة.
//    - النزاع سجل مستقل `payableDisputes/{entryId}` فلا يلمس القيد الأصلي.
// ============================================================================

const STATEMENT_MAX_LIMIT = 200;
const STATEMENT_DEFAULT_LIMIT = 50;
const LEDGER_PARTIES = ["restaurant", "courier", "platform"] as const;
type LedgerParty = (typeof LEDGER_PARTIES)[number];

function parseStatementRange(fromRaw: unknown, toRaw: unknown) {
  const now = Date.now();
  const defaultFrom = now - 30 * 24 * 60 * 60 * 1000;
  const fromMs = typeof fromRaw === "number" && Number.isFinite(fromRaw) ? fromRaw : defaultFrom;
  const toMs = typeof toRaw === "number" && Number.isFinite(toRaw) ? toRaw : now + 60_000;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    throw new HttpsError("invalid-argument", "نطاق التاريخ غير صالح");
  }
  if (toMs - fromMs > 400 * 24 * 60 * 60 * 1000) {
    throw new HttpsError("invalid-argument", "النطاق الأقصى للكشف 400 يوم — قسّمه إلى فترات");
  }
  return { from: Timestamp.fromMillis(fromMs), to: Timestamp.fromMillis(toMs) };
}

/**
 * ✅ كشف حساب طرف (مطعم/مندوب/المنصة) من الدفتر المركزي + رصيده الحالي.
 *    الصلاحية: المالية/الإدارة لأي طرف، وصاحب المطعم أو المندوب لطرفه فقط.
 */
export const getPartyStatement = onCall<{
  partyKind?: LedgerParty;
  partyId?: string;
  from?: number;
  to?: number;
  limit?: number;
  cursor?: string;
}>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 120 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");
    assertRateLimit(uid, "getPartyStatement", 60, 60_000);

    const partyKind = (request.data?.partyKind || "restaurant") as LedgerParty;
    if (!LEDGER_PARTIES.includes(partyKind)) {
      throw new HttpsError("invalid-argument", "نوع الطرف غير معروف");
    }
    const partyIdRaw = request.data?.partyId;
    let partyId = typeof partyIdRaw === "string" ? partyIdRaw.trim() : "";
    if (partyKind === "platform") partyId = "platform";
    if (!partyId) throw new HttpsError("invalid-argument", "معرّف الطرف مطلوب");
    if (partyId.length > 128) throw new HttpsError("invalid-argument", "معرّف الطرف غير صالح");

    const { from, to } = parseStatementRange(request.data?.from, request.data?.to);
    const limit = Math.min(
      STATEMENT_MAX_LIMIT,
      Math.max(1, Number(request.data?.limit) || STATEMENT_DEFAULT_LIMIT),
    );

    const userSnap = await db.doc(`users/${uid}`).get();
    const userData = userSnap.data() || {};
    const role = userData.role as string | undefined;
    const isFinance = isFinanceRole(role);
    if (!isFinance) {
      let allowed = false;
      if (partyKind === "courier" && partyId === uid) allowed = true;
      if (partyKind === "restaurant" && (role === "vendor" || role === "staff")) {
        const restSnap = await db.doc(`restaurants/${partyId}`).get();
        const rest = restSnap.data() || {};
        allowed =
          role === "staff"
            ? userData.restaurantId === partyId
            : rest.ownerId === uid;
      }
      if (!allowed) throw new HttpsError("permission-denied", "غير مصرح بعرض هذا الكشف");
    }

    // قيود الصفحة الواحدة.
    let q = db
      .collection("ledger")
      .where("partyKind", "==", partyKind)
      .where("partyId", "==", partyId)
      .where("createdAt", ">=", from)
      .where("createdAt", "<", to)
      .orderBy("createdAt", "desc");
    const cursor = typeof request.data?.cursor === "string" ? request.data.cursor : "";
    if (cursor) {
      const cursorSnap = await db.doc(`ledger/${cursor}`).get();
      if (!cursorSnap.exists) throw new HttpsError("invalid-argument", "مؤشر صفحة غير صالح");
      q = q.startAfter(cursorSnap);
    }
    const page = await q.limit(limit + 1).get();
    const docs = page.docs.slice(0, limit);

    let credit = 0;
    let debit = 0;
    let corrections = 0;
    const entries = docs.map((d) => {
      const data = d.data() || {};
      const amount = round2(Number(data.amount) || 0);
      const isCorrection = data.type === "correction";
      if (isCorrection) {
        corrections += amount;
      } else {
        credit += round2(Number(data.credit) || 0);
        debit += round2(Number(data.debit) || 0);
      }
      return {
        entryId: d.id,
        type: String(data.type || "unknown"),
        amount,
        credit: round2(Number(data.credit) || 0),
        debit: round2(Number(data.debit) || 0),
        orderId: data.orderId || null,
        restaurantId: data.restaurantId || null,
        courierId: data.courierId || null,
        corrects: data.corrects || null,
        reason: data.reason || null,
        createdAt: data.createdAt?.toMillis?.() ?? null,
        actorId: data.postedBy || null,
      };
    });

    // النزاعات المفتوحة على قيود هذا الطرف داخل النطاق (بلا لمس القيد).
    const disputeIds = docs.map((d) => d.id);
    const disputes: Record<string, any> = {};
    if (disputeIds.length > 0) {
      const ds = await db
        .collection("payableDisputes")
        .where("entryId", "in", disputeIds.slice(0, 10))
        .limit(10)
        .get();
      ds.docs.forEach((d) => {
        const data = d.data() || {};
        disputes[String(data.entryId)] = {
          status: data.status || "open",
          reason: data.reason || null,
        };
      });
    }

    // الرصيد الحالي للطرف من محفظته (مصدر الحقيقة التشغيلي).
    let balance: Record<string, any> = {};
    if (partyKind === "restaurant") {
      const snap = await db.doc(`restaurantWallets/${partyId}`).get();
      const w = snap.data() || {};
      balance = {
        pendingBalance: round2(Number(w.pendingBalance) || 0),
        lifetimeEarned: round2(Number(w.lifetimeEarned) || 0),
      };
    } else if (partyKind === "courier") {
      const snap = await db.doc(`driverWallets/${partyId}`).get();
      const w = snap.data() || {};
      balance = {
        cashDueToAdmin: round2(
          Number(w.cashDueToAdmin !== undefined ? w.cashDueToAdmin : w.totalCashInHand) || 0,
        ),
        totalEarnings: round2(Number(w.totalEarnings) || 0),
      };
    } else {
      const snap = await db.doc("platformWallet/main").get();
      const w = snap.data() || {};
      balance = {
        commissionRevenue: round2(Number(w.commissionRevenue) || 0),
        ordersCount: Number(w.ordersCount) || 0,
      };
    }

    return {
      ok: true,
      partyKind,
      partyId,
      from: from.toMillis(),
      to: to.toMillis(),
      entries,
      disputes,
      summary: {
        credit: round2(credit),
        debit: round2(debit),
        corrections: round2(corrections),
        net: round2(credit - debit + corrections),
        pageCount: entries.length,
      },
      balance,
      hasMore: page.docs.length > limit,
      nextCursor: page.docs.length > limit ? docs[docs.length - 1].id : null,
    };
  },
);

/**
 * ✅ قيد تصحيحي (append-only): لا يعدّل القيد الأصلي ولا يحذفه.
 *    مالية/إدارة فقط، مع سبب إلزامي ومفتاح عملية يمنع التكرار، وحد أقصى
 *    يساوي أصل القيد لمنع «تصحيح» يضخّم رصيداً.
 */
export const postLedgerCorrection = onCall<{
  originalEntryId?: string;
  amount?: number;
  reason?: string;
  operationKey?: string;
  applyToBalance?: boolean;
}>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");
    assertRateLimit(uid, "postLedgerCorrection", 20, 60_000);
    await assertDurableRateLimit(uid, "postLedgerCorrection", 10, 60_000);

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFinanceRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "المالية أو الإدارة فقط");
    }

    const originalEntryId =
      typeof request.data?.originalEntryId === "string"
        ? request.data.originalEntryId.trim()
        : "";
    if (!originalEntryId || originalEntryId.length > 200) {
      throw new HttpsError("invalid-argument", "معرّف القيد الأصلي مطلوب");
    }
    const amount = round2(Number(request.data?.amount));
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1_000_000) {
      throw new HttpsError("invalid-argument", "مبلغ التصحيح غير صالح");
    }
    const reason =
      typeof request.data?.reason === "string" ? request.data.reason.trim() : "";
    if (reason.length < 10 || reason.length > 500) {
      throw new HttpsError("invalid-argument", "سبب التصحيح مطلوب (10–500 حرف)");
    }
    const operationKeyRaw =
      typeof request.data?.operationKey === "string" ? request.data.operationKey.trim() : "";
    if (operationKeyRaw && operationKeyRaw.length > 128) {
      throw new HttpsError("invalid-argument", "مفتاح العملية غير صالح");
    }
    const operationKey = operationKeyRaw || db.collection("_scratch").doc().id;
    const applyToBalance = request.data?.applyToBalance !== false;

    const summary = await db.runTransaction(async (t) => {
      const now = Timestamp.now();
      const correctionRef = db.doc(`ledger/corr_${operationKey}`);
      const existing = await t.get(correctionRef);
      if (existing.exists) {
        return { duplicate: true, correctionId: correctionRef.id, amount, balanceAfter: null };
      }

      const originalSnap = await t.get(db.doc(`ledger/${originalEntryId}`));
      if (!originalSnap.exists) throw new HttpsError("not-found", "القيد الأصلي غير موجود");
      const original = originalSnap.data()!;
      if (original.type === "correction") {
        throw new HttpsError(
          "failed-precondition",
          "لا يُصحَّح قيد تصحيحي — أنشئ قيداً مقابلاً لقيده الأصلي",
        );
      }
      const baseAmount = round2(
        Number(original.amount) ||
          Math.max(Number(original.credit) || 0, Number(original.debit) || 0),
      );
      if (Math.abs(amount) > baseAmount + 0.009) {
        throw new HttpsError(
          "failed-precondition",
          "مبلغ التصحيح يتجاوز قيمة القيد الأصلي",
        );
      }

      const partyKind = String(original.partyKind || "");
      const partyId = String(original.partyId || "");
      if (!["restaurant", "courier", "platform"].includes(partyKind) || !partyId) {
        throw new HttpsError(
          "failed-precondition",
          "القيد الأصلي لا يحمل طرفاً محاسبياً — لا يمكن تصحيحه آلياً",
        );
      }

      let balanceAfter: number | null = null;
      if (applyToBalance) {
        if (partyKind === "restaurant") {
          const walletRef = db.doc(`restaurantWallets/${partyId}`);
          const walletSnap = await t.get(walletRef);
          const pending = round2(Number(walletSnap.data()?.pendingBalance) || 0);
          const next = round2(Math.max(0, pending + amount));
          t.set(
            walletRef,
            { pendingBalance: next, updatedAt: now },
            { merge: true },
          );
          balanceAfter = next;
        } else if (partyKind === "courier") {
          const walletRef = db.doc(`driverWallets/${partyId}`);
          const walletSnap = await t.get(walletRef);
          const current = round2(
            Number(walletSnap.data()?.cashDueToAdmin) || 0,
          );
          const next = round2(Math.max(0, current - amount));
          t.set(walletRef, { cashDueToAdmin: next, updatedAt: now }, { merge: true });
          balanceAfter = next;
        } else {
          const walletRef = db.doc("platformWallet/main");
          const walletSnap = await t.get(walletRef);
          const current = round2(Number(walletSnap.data()?.commissionRevenue) || 0);
          const next = round2(current - amount);
          t.set(walletRef, { commissionRevenue: next, updatedAt: now }, { merge: true });
          balanceAfter = next;
        }
      }

      t.set(correctionRef, {
        entryId: correctionRef.id,
        type: "correction",
        groupId: original.groupId || originalEntryId,
        corrects: originalEntryId,
        partyKind,
        partyId,
        orderId: original.orderId || null,
        restaurantId: original.restaurantId || null,
        courierId: original.courierId || null,
        currency: "ILS",
        debit: amount < 0 ? round2(Math.abs(amount)) : 0,
        credit: amount > 0 ? amount : 0,
        amount,
        status: "posted",
        reason,
        operationKey,
        applyToBalance,
        balanceAfter,
        postedBy: uid,
        postedByName: userSnap.data()?.displayName || null,
        createdAt: now,
      });

      return { duplicate: false, correctionId: correctionRef.id, amount, balanceAfter };
    });

    return { ok: true, ...summary };
  },
);

/**
 * ✅ نزاع على مستحق (مطعم أو مندوب): يفتح سجلاً مستقلاً بجانب القيد.
 *    لا يغيّر أي مبلغ، ولا يجمّد الدفعات تلقائياً — القرار للمالية.
 */
export const setPayableDispute = onCall<{
  entryId?: string;
  action?: "open" | "resolve";
  reason?: string;
  resolution?: "accepted" | "rejected";
}>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");
    assertRateLimit(uid, "setPayableDispute", 20, 60_000);

    const entryId = typeof request.data?.entryId === "string" ? request.data.entryId.trim() : "";
    if (!entryId || entryId.length > 200) {
      throw new HttpsError("invalid-argument", "معرّف القيد مطلوب");
    }
    const action = request.data?.action;
    if (action !== "open" && action !== "resolve") {
      throw new HttpsError("invalid-argument", "إجراء غير معروف");
    }

    const userSnap = await db.doc(`users/${uid}`).get();
    const userData = userSnap.data() || {};
    const role = userData.role as string | undefined;
    const isFinance = isFinanceRole(role);

    const entrySnap = await db.doc(`ledger/${entryId}`).get();
    if (!entrySnap.exists) throw new HttpsError("not-found", "القيد غير موجود");
    const entry = entrySnap.data()!;

    if (!isFinance) {
      let allowed = false;
      if (entry.partyKind === "courier" && entry.partyId === uid) allowed = true;
      if (entry.partyKind === "restaurant" && (role === "vendor" || role === "staff")) {
        allowed =
          role === "staff"
            ? userData.restaurantId === entry.partyId
            : (await db.doc(`restaurants/${entry.partyId}`).get()).data()?.ownerId === uid;
      }
      if (!allowed) throw new HttpsError("permission-denied", "غير مصرح بهذا القيد");
      if (action === "resolve") {
        throw new HttpsError("permission-denied", "حل النزاع للمالية فقط");
      }
    }

    const disputeRef = db.doc(`payableDisputes/${entryId}`);
    const now = Timestamp.now();
    if (action === "open") {
      const reason =
        typeof request.data?.reason === "string" ? request.data.reason.trim() : "";
      if (reason.length < 5 || reason.length > 400) {
        throw new HttpsError("invalid-argument", "سبب النزاع مطلوب (5–400 حرف)");
      }
      const existing = await disputeRef.get();
      if (existing.exists && existing.data()?.status === "open") {
        return { ok: true, status: "open", duplicate: true };
      }
      await disputeRef.set(
        {
          entryId,
          partyKind: entry.partyKind || null,
          partyId: entry.partyId || null,
          amount: round2(Number(entry.amount) || 0),
          status: "open",
          reason,
          openedBy: uid,
          openedAt: now,
          resolvedBy: null,
          resolvedAt: null,
          resolution: null,
        },
        { merge: true },
      );
      return { ok: true, status: "open", duplicate: false };
    }

    const resolution = request.data?.resolution;
    if (resolution !== "accepted" && resolution !== "rejected") {
      throw new HttpsError("invalid-argument", "قرار النزاع غير معروف");
    }
    await disputeRef.set(
      {
        entryId,
        status: resolution === "accepted" ? "accepted" : "rejected",
        resolution,
        resolvedBy: uid,
        resolvedAt: now,
      },
      { merge: true },
    );
    return { ok: true, status: resolution, duplicate: false };
  },
);

export const respondToCourierInvite = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");

    assertRateLimit(uid, "respondToCourierInvite", 30, 60_000);
    const { orderId, accept } = request.data;
    if (!orderId || typeof accept !== 'boolean') {
      throw new HttpsError("invalid-argument", "بيانات غير مكتملة");
    }

    const result = await db.runTransaction(async (t) => {
      const orderRef = db.doc(`orders/${orderId}`);
      const orderSnap = await t.get(orderRef);
      
      if (!orderSnap.exists) {
        throw new HttpsError("not-found", "الطلب غير موجود");
      }

      const orderData = orderSnap.data()!;
      
      // التحقق من أن المستخدم هو السائق المدعو
      if (orderData.preferredCourierId !== uid) {
        throw new HttpsError("permission-denied", "لست السائق المدعو لهذا الطلب");
      }

      // التحقق من حالة الدعوة
      if (orderData.courierInviteStatus !== 'pending') {
        throw new HttpsError("failed-precondition", "هذه الدعوة لم تعد قيد الانتظار");
      }

      // التحقق من انتهاء صلاحية الدعوة
      if (orderData.courierInviteExpiresAt && orderData.courierInviteExpiresAt.toDate() < new Date()) {
        throw new HttpsError("failed-precondition", "انتهت صلاحية هذه الدعوة");
      }

      if (accept) {
        if (orderData.status !== 'Ready') {
          throw new HttpsError("failed-precondition", "الطلب لم يصل مرحلة الجاهزية بعد");
        }
        // ✅ قبول الدعوة: منع السائق المشغول — لو لديه طلب قيد التوصيل
        //    يُرفض قبوله فوراً ويبقى الطلب متاحاً له بعد انتهاء رحلته أو
        //    يتحرر للسائق الآخر عند الرفض/انتهاء المهلة
        //    (القراءة عبر t.get — كل قراءات الـ Transaction يجب أن تمر بها)
        const busySnap = await t.get(db.collection('orders')
          .where('courierId', '==', uid)
          .where('status', 'in', ['Assigned', 'PickedUp', 'OnTheWay', 'OutForDelivery'])
          .limit(1));
        if (!busySnap.empty && busySnap.docs[0].id !== orderId) {
          throw new HttpsError("failed-precondition", "أنت مشغول بتوصيل طلب آخر — أكمل رحلتك الحالية أولاً");
        }
        const courierSnap = await t.get(db.doc(`users/${uid}`));
        const courierName = courierSnap.data()?.displayName || null;
        const courierPhone = courierSnap.data()?.phone || null;
        const now = Timestamp.now();

        // ✅ قبول الدعوة = إسناد (Assigned) وليس استلاماً للطعام.
        //    ينتقل بعدها المندوب إلى PickedUp ثم OnTheWay بنفسه.
        t.update(orderRef, {
          status: 'Assigned',
          courierId: uid,
          courierName,
          courierPhone,
          courierInviteStatus: 'accepted',
          courierInviteExpiresAt: null,
          courierAssignedAt: now,
          assignedAt: now,
          updatedAt: now,
          statusHistory: FieldValue.arrayUnion({
            status: 'Assigned',
            at: now,
            by: uid,
            role: 'courier',
            reason: 'courier_invite_accepted',
          }),
        });
        // ✅ لم يعد الطلب عاماً — المندوب يقرأ تفاصيله عبر courierId
        t.delete(db.doc(`orderBoard/${orderId}`));
      } else {
        // ✅ رفض الدعوة: تحرير الطلب للجميع
        t.update(orderRef, {
          preferredCourierId: null,
          courierInviteStatus: 'rejected',
          courierInviteExpiresAt: null,
          updatedAt: Timestamp.now()
        });
        if (orderData.status === 'Ready') {
          t.set(db.doc(`orderBoard/${orderId}`), {
            preferredCourierId: null,
            available: true,
            updatedAt: Timestamp.now(),
          }, { merge: true });
        } else {
          t.delete(db.doc(`orderBoard/${orderId}`));
        }
      }

      return {
        ok: true,
        notify: accept
          ? {
              userId: orderData.userId,
              title: 'تم إسناد مندوب لطلبك 🛵',
              body: 'المندوب في طريقه إلى المطعم لاستلام طلبك.',
            }
          : null,
      };
    });

    if (result.notify) {
      await notifyOnce(
        `${orderId}_Assigned`,
        result.notify.userId,
        result.notify.title,
        result.notify.body,
        'courier_accepted',
        orderId,
      );
    }
    return { ok: true };
  }
);

/**
 * ✅ دالة مجدولة: تحويل الطلبات المعلقة إلى عامة بعد انتهاء الوقت
 * تعمل كل دقيقة للتحقق من الطلبات منتهية الصلاحية
 */

export const checkExpiredCourierInvites = onSchedule(
  { schedule: "every 1 minutes", region: "europe-west1", memory: "256MiB" },
  async (event) => {
    const now = Timestamp.now();
    
    // البحث عن الطلبات التي انتهت صلاحية دعوتها
    const expiredOrders = await db.collection('orders')
      .where('courierInviteStatus', '==', 'pending')
      .where('courierInviteExpiresAt', '<=', now)
      .limit(100)
      .get();

    if (expiredOrders.empty) {
      console.log('لا توجد دعوات منتهية الصلاحية');
      return;
    }

    const batch = db.batch();
    let count = 0;

    expiredOrders.forEach((doc) => {
      batch.update(doc.ref, {
        preferredCourierId: null,
        courierInviteStatus: 'expired',
        courierInviteExpiresAt: null,
        updatedAt: now
      });
      const boardRef = db.doc(`orderBoard/${doc.id}`);
      if (doc.data().status === 'Ready') {
        batch.set(boardRef, {
          preferredCourierId: null,
          available: true,
          updatedAt: now,
        }, { merge: true });
      } else {
        batch.delete(boardRef);
      }
      count++;
    });

    await batch.commit();
    console.log(`تم تحرير ${count} طلبات للدعوة العامة`);
  }
);

/**
 * ✅ دالة لإنشاء كود دعوة للشوفير عند تحويل حسابه إلى courier
 */
export const generateCourierReferralCode = onCall(
  { ...appCheckOpts, region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!userSnap.exists) {
      throw new HttpsError("not-found", "المستخدم غير موجود");
    }

    const userData = userSnap.data()!;
    
    // التحقق من أن المستخدم سائق
    if (userData.role !== 'courier') {
      throw new HttpsError("permission-denied", "فقط السائقين يمكنهم الحصول على كود دعوة");
    }

    // إذا كان لديه كود بالفعل، إرجاعه
    if (userData.referralCode) {
      return { ok: true, referralCode: userData.referralCode };
    }

    // توليد كود جديد
    const referralCode = generateReferralCode();
    
    await db.doc(`users/${uid}`).update({
      referralCode,
      updatedAt: Timestamp.now()
    });

    return { ok: true, referralCode };
  }
);

/**
 * ✅ ربط زبون جديد بشوفير عبر كود الدعوة — مرة واحدة عند التسجيل لأول مرة.
 *    بعد الربط تُوجَّه كل طلبات هذا الزبون تلقائياً للشوفير صاحب الكود
 *    (مع مهلة 5 دقائق للقبول قبل تحرير الطلب لبقية المندوبين).
 */
export const applyReferralCode = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "applyReferralCode", 10, 60_000);

    const code = typeof request.data?.code === "string" ? request.data.code.trim().toUpperCase() : "";
    if (!code) throw new HttpsError("invalid-argument", "أدخل كود الدعوة");
    if (!/^[A-Z0-9]{4,16}$/.test(code)) throw new HttpsError("invalid-argument", "صيغة كود الدعوة غير صحيحة");

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!userSnap.exists) throw new HttpsError("not-found", "المستخدم غير موجود");
    const userData = userSnap.data()!;

    if (userData.role !== "customer") {
      throw new HttpsError("permission-denied", "فقط الزبائن يمكنهم ربط كود دعوة");
    }
    if (userData.referredByCourierId) {
      throw new HttpsError("failed-precondition", "حسابك مرتبط بالفعل بشوفير — لا يمكن تغييره");
    }

    const couriersQuery = await db.collection("users")
      .where("role", "==", "courier")
      .where("referralCode", "==", code)
      .limit(1)
      .get();
    if (couriersQuery.empty) {
      throw new HttpsError("not-found", "كود الدعوة غير صحيح — تأكد منه مع الشوفير");
    }

    const courierDoc = couriersQuery.docs[0];
    const courierName = courierDoc.data()?.displayName || "الشوفير";

    await db.doc(`users/${uid}`).update({
      referredByCourierId: courierDoc.id,
      referredByCode: code,
      updatedAt: Timestamp.now(),
    });

    // إشعار الشوفير بانضمام زبون جديد عبر كوده
    try {
      await db.collection("notifications").add({
        userId: courierDoc.id,
        title: "زبون جديد انضم بكودك 🎉",
        body: `${userData.displayName || userData.email || userData.phone || "زبون جديد"} استخدم الكود ${code} — طلباته ستُوجَّه إليك تلقائياً.`,
        type: "referral_customer_joined",
        createdAt: Timestamp.now(),
        read: false,
      });
      await sendPushToUser(
        courierDoc.id,
        "زبون جديد انضم بكودك 🎉",
        `${userData.displayName || "زبون جديد"} انضم بالكود ${code} — طلباته ستصل إليك أولاً.`,
        { url: "/driver", tag: `referral-${uid}` },
      );
    } catch (e) {
      console.warn("فشل إرسال إشعار الإحالة:", e);
    }

    return { ok: true, courierName };
  }
);

// ============================================================================
// ✅ التقييم الحقيقي بعد استلام الطلب — rateOrder
//    شروط صارمة تجعل كل تقييم فعلياً:
//    1) صاحب الطلب فقط (userId == caller uid)
//    2) الطلب مُسلَّم فعلاً (status == "Delivered")
//    3) تقييم واحد لكل طلب — معرّف مستند التقييم = معرّف الطلب
//    4) نجوم 1-5 صحيحة، وتعليق اختياري حتى 300 حرف
//    في Transaction واحدة: تُنشأ/تُحدَّث وثيقة rating، وتُحدَّث وثيقة
//    المطعم بمتوسط وعدد التقييمات، وتُوسم وثيقة الطلب ratedAt/ratingStars.
// ============================================================================

interface RateOrderInput { orderId: string; stars: number; comment?: string; }

export const rateOrder = onCall<RateOrderInput>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");

    const { orderId, stars, comment } = request.data || {};
    const starCount = Math.floor(Number(stars));
    if (!orderId || typeof orderId !== "string") {
      throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");
    }
    if (!Number.isFinite(stars) || starCount < 1 || starCount > 5) {
      throw new HttpsError("invalid-argument", "التقييم يجب أن يكون من 1 إلى 5 نجوم");
    }
    const cleanComment =
      typeof comment === "string" ? comment.trim().slice(0, 300) : "";

    const orderRef = db.doc(`orders/${orderId}`);
    const ratingRef = db.doc(`ratings/${orderId}`);

    const result = await db.runTransaction(async (t) => {
      const orderSnap = await t.get(orderRef);
      if (!orderSnap.exists) {
        throw new HttpsError("not-found", "الطلب غير موجود");
      }
      const order = orderSnap.data()!;
      if (order.userId !== uid) {
        throw new HttpsError("permission-denied", "يمكنك تقييم طلباتك فقط");
      }
      if (order.status !== "Delivered") {
        throw new HttpsError("failed-precondition", "يمكن التقييم بعد استلام الطلب فقط");
      }

      const ratingSnap = await t.get(ratingRef);
      if (ratingSnap.exists) {
        throw new HttpsError("already-exists", "تم تقييم هذا الطلب مسبقاً");
      }

      // ✅ متوسط تقييم المطعم يُحدَّث حسابياً من (المجموع × العدد) السابقين
      //    — لا نثق بأي قيمة مرسلة من العميل
      const restaurantRef = db.doc(`restaurants/${order.restaurantId}`);
      const restaurantSnap = await t.get(restaurantRef);
      if (!restaurantSnap.exists) {
        throw new HttpsError("not-found", "المطعم غير موجود");
      }
      const restaurant = restaurantSnap.data()!;
      const oldCount = Math.max(0, Number(restaurant.ratingCount) || 0);
      const oldRating = Math.max(0, Math.min(5, Number(restaurant.rating) || 0));
      // استرجاع المتوسط الحقيقي: قد يكون rating قيمة أولية مزروعة بلا
      // ratingCount — نتعامل معها كأساس متحفظ وليس تقييمات فعلية
      const newCount = oldCount + 1;
      const newRating = (oldRating * oldCount + starCount) / newCount;

      const now = Timestamp.now();
      t.set(ratingRef, {
        orderId,
        restaurantId: order.restaurantId,
        userId: uid,
        stars: starCount,
        ...(cleanComment ? { comment: cleanComment } : {}),
        createdAt: now,
      });
      t.update(restaurantRef, {
        rating: Math.round(newRating * 10) / 10,
        ratingCount: newCount,
        updatedAt: now,
      });
      t.update(orderRef, {
        ratedAt: now,
        ratingStars: starCount,
        updatedAt: now,
      });

      return { restaurantId: order.restaurantId, restaurantName: order.restaurantName };
    });

    return { ok: true, ...result };
  }
);

// ============================================================================
// ✅ جلب تقييمات مطعم مع آخر التعليقات — getRestaurantRatings
//    يقرأ من مجموعة ratings (قابلة للقراءة للجميع) ويعيد آخر 20 تقييماً
//    مع اسم صاحب كل تقييم لعرضها في صفحة المطعم/لوحة الأدمن.
// ============================================================================

export const getRestaurantRatings = onCall<{ restaurantId: string }>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const { restaurantId } = request.data || {};
    if (!restaurantId || typeof restaurantId !== "string") {
      throw new HttpsError("invalid-argument", "معرّف المطعم مطلوب");
    }

    const snap = await db.collection("ratings")
      .where("restaurantId", "==", restaurantId)
      .orderBy("createdAt", "desc")
      .limit(20)
      .get();

    // ✅ ملخص التقييمات (متوسط + توزيع النجوم + متوسطات البنود الفرعية)
    //    يُحسب من آخر 500 تقييم غير مخفي — بلا أي بيانات شخصية.
    const bulk = await db.collection("ratings")
      .where("restaurantId", "==", restaurantId)
      .orderBy("createdAt", "desc")
      .limit(500)
      .get();
    const visible = bulk.docs.map((d) => d.data()).filter((r) => r.hidden !== true);
    const distribution: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
    const scoreSums: Record<string, { sum: number; count: number }> = {};
    let starSum = 0;
    for (const r of visible) {
      const stars = Math.round(Number(r.stars) || 0);
      if (stars >= 1 && stars <= 5) distribution[String(stars)] += 1;
      starSum += Number(r.stars) || 0;
      const scores = (r.scores || {}) as Record<string, number>;
      for (const [key, value] of Object.entries(scores)) {
        const v = Number(value) || 0;
        if (v < 1 || v > 5) continue;
        scoreSums[key] = scoreSums[key] || { sum: 0, count: 0 };
        scoreSums[key].sum += v;
        scoreSums[key].count += 1;
      }
    }
    const summary = {
      average: visible.length > 0 ? Math.round((starSum / visible.length) * 10) / 10 : 0,
      count: visible.length,
      distribution,
      subScores: Object.fromEntries(
        Object.entries(scoreSums).map(([k, v]) => [k, Math.round((v.sum / v.count) * 10) / 10]),
      ),
    };

    // أسماء أصحاب التقييمات — قراءة متعددة بدفعة واحدة (بدون مصفوفة)
    const userIds = [...new Set(snap.docs.map((d) => d.data().userId).filter(Boolean))];
    const users = new Map<string, string>();
    if (userIds.length > 0) {
      const userSnaps = await Promise.all(
        userIds.map((id: string) => db.doc(`users/${id}`).get()),
      );
      userSnaps.forEach((u) => {
        if (u.exists) {
          const d = u.data()!;
          const rawName = String(d.displayName || "").trim();
          // ✅ الاسم الأول فقط في العرض العام — لا نكشف الاسم الكامل/البريد
          users.set(u.id, rawName ? rawName.split(/\s+/)[0] : "عميل");
        }
      });
    }

    const ratings = snap.docs
      .filter((d) => d.data().hidden !== true)
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          stars: data.stars,
          comment: data.comment || "",
          scores: data.scores || {},
          createdAt: data.createdAt?.toMillis?.() || data.createdAt,
          customerName: users.get(data.userId) || "عميل",
        };
      });

    return { ok: true, ratings, summary };
  }
);


// ============================================================================
// ✅ حذف الحساب (حق المستخدم في المحو) — لم يكن هناك أي مسار لحذف الحساب
//    رغم أن سياسة الخصوصية تذكر إمكانية طلبه. يحذف مستند المستخدم وحساب
//    Auth ويُجهّل بياناته الشخصية في الطلبات السابقة.
// ============================================================================
// ============================================================================
// ✅ حذف الحساب — آلة مراحل قابلة للاستكمال
//    القاعدة الذهبية: لا يُحذف حساب Auth قبل إنهاء معالجة البيانات، ولا تبقى
//    بيانات شخصية في الطلبات/العناوين/الإشعارات/التقييمات/الدعم.
//    كل مرحلة تُحفظ حالتها ومؤشرها في accountDeletions/{uidHash} (بلا بيانات
//    شخصية)، فأي فشل جزئي يُستأنف من نفس النقطة دون تكرار أو فقد.
// ============================================================================

type AccountDeletionPhase =
  | "validate"
  | "orders"
  | "support"
  | "addresses"
  | "notifications"
  | "ratings"
  | "extras"
  | "profile"
  | "auth"
  | "done";

const ACCOUNT_DELETION_PHASES: AccountDeletionPhase[] = [
  "validate",
  "orders",
  "support",
  "addresses",
  "notifications",
  "ratings",
  "extras",
  "profile",
  "auth",
  "done",
];
const DELETION_BATCH = 200;
const DELETION_TIME_BUDGET_MS = 360_000;
const ACTIVE_ORDER_STATUSES = [
  "Scheduled",
  "Pending",
  "Accepted",
  "Preparing",
  "Ready",
  "Assigned",
  "PickedUp",
  "OnTheWay",
];

interface AccountDeletionState {
  uidHash: string;
  action: "delete_account";
  status: "in_progress" | "completed" | "failed" | "blocked";
  phase: AccountDeletionPhase;
  cursors: Record<string, string | null>;
  counts: {
    orders: number;
    supportTickets: number;
    supportMessages: number;
    outboxEvents: number;
    disputesAnonymized: number;
    addresses: number;
    notifications: number;
    ratings: number;
  };
  requestedBy: "self" | "admin";
  role: string | null;
  startedAt: Timestamp;
  updatedAt: Timestamp;
  completedAt: Timestamp | null;
  lastError: string | null;
  attempts: number;
}

const uidHashOf = (uid: string) =>
  crypto.createHash("sha256").update(uid).digest("hex").slice(0, 32);

const ANONYMIZED_ORDER_FIELDS = {
  customerName: "حساب محذوف",
  customerPhone: "",
  customerLat: null as number | null,
  customerLng: null as number | null,
  deliveryAddress: "",
  deliveryAddressDetails: "",
  orderNotes: "",
  deletedUser: true,
};

async function hasActiveOrders(uid: string): Promise<boolean> {
  const snap = await db
    .collection("orders")
    .where("userId", "==", uid)
    .where("status", "in", ACTIVE_ORDER_STATUSES)
    .limit(1)
    .get();
  return !snap.empty;
}

/** حذف مستندات مجموعة فرعية/مرتبطة على صفحات — بلا حد صلب. */
async function deletePagedDocs(
  queryBuilder: () => any,
  onDeleted: (count: number) => void,
): Promise<number> {
  let deleted = 0;
  for (;;) {
    const snap = await queryBuilder().limit(DELETION_BATCH).get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((d: any) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < DELETION_BATCH) break;
  }
  onDeleted(deleted);
  return deleted;
}

/**
 * ✅ لا يُحذف حساب له مسؤوليات تشغيلية أو مالية قائمة:
 *    مالك مطعم، موظف مرتبط، مندوب عليه كاش غير مسوّى، أو دور إداري/مالي/دعم.
 *    هذه الحمايات تُنفَّذ خادمياً في مرحلة validate لكل المسارات (ذاتي/إداري).
 */
async function assertNoOperationalResponsibilities(
  uid: string,
  role: string | null,
): Promise<void> {
  if (!role) return;
  if (role === "vendor") {
    const owned = await db
      .collection("restaurants")
      .where("ownerId", "==", uid)
      .limit(1)
      .get();
    if (!owned.empty) {
      throw new HttpsError(
        "failed-precondition",
        "هذا الحساب مالك مطعم — انقل الملكية لحساب آخر قبل الحذف",
      );
    }
  }
  if (role === "staff") {
    throw new HttpsError(
      "failed-precondition",
      "حساب موظف مطعم — اطلب من الإدارة إلغاء الربط قبل الحذف",
    );
  }
  if (role === "courier") {
    const walletSnap = await db.doc(`driverWallets/${uid}`).get();
    const wallet = walletSnap.data() || {};
    const cashDue = round2(
      Number(wallet.cashDueToAdmin ?? wallet.totalCashInHand) || 0,
    );
    if (cashDue > 0.009) {
      throw new HttpsError(
        "failed-precondition",
        `عليك كاش غير مسوّى (${cashDue}) — سوِّه مع الإدارة قبل حذف الحساب`,
      );
    }
  }
  if (["admin", "super_admin", "finance", "support"].includes(role)) {
    throw new HttpsError(
      "failed-precondition",
      "حساب إداري/مالي/دعم — يجب تنزيل الدور من إدارة أخرى قبل الحذف",
    );
  }
}

/**
 * ✅ قفل تشغيل واحد لكل حساب: يمنع عمليتي حذف متزامنتين لنفس المستخدم
 *    (مستخدم يضغط مرتين + إداري يستكمل في الوقت نفسه).
 */
const DELETION_RUN_LOCK_MS = 2 * 60_000;

async function acquireDeletionRunLock(
  auditRef: any,
  token: string,
): Promise<void> {
  await db.runTransaction(async (t) => {
    const snap: any = await t.get(auditRef);
    const data = snap.data() || {};
    const at = data.runLock?.at?.toMillis?.() ?? 0;
    if (at && Date.now() - at < DELETION_RUN_LOCK_MS && data.runLock?.token !== token) {
      throw new HttpsError(
        "resource-exhausted",
        "عملية حذف لهذا الحساب قيد التنفيذ الآن — أعد المحاولة بعد دقيقتين",
      );
    }
    t.set(auditRef, { runLock: { token, at: Timestamp.now() } }, { merge: true });
  });
}

async function releaseDeletionRunLock(auditRef: any, token: string): Promise<void> {
  try {
    await db.runTransaction(async (t) => {
      const snap: any = await t.get(auditRef);
      if (snap.exists && snap.data()?.runLock?.token === token) {
        t.set(auditRef, { runLock: null }, { merge: true });
      }
    });
  } catch (e) {
    console.warn("[account-deletion] فشل تحرير القفل:", e);
  }
}

async function runAccountDeletion(params: {
  uid: string;
  requestedBy: "self" | "admin";
}): Promise<{
  ok: true;
  status: AccountDeletionState["status"];
  phase: AccountDeletionPhase;
  counts: AccountDeletionState["counts"];
  remainingPhases: AccountDeletionPhase[];
  message?: string;
}> {
  const { uid, requestedBy } = params;
  const uidHash = uidHashOf(uid);
  const auditRef = db.doc(`accountDeletions/${uidHash}`);
  const userRef = db.doc(`users/${uid}`);

  const [auditSnap, userSnap] = await Promise.all([auditRef.get(), userRef.get()]);
  const existing = auditSnap.exists ? (auditSnap.data() as AccountDeletionState) : null;
  if (existing?.status === "completed") {
    return {
      ok: true,
      status: "completed",
      phase: "done",
      counts: existing.counts,
      remainingPhases: [],
      message: "الحساب محذوف مسبقاً",
    };
  }

  const userData = userSnap.data() || null;
  const role = (userData?.role as string) ?? existing?.role ?? null;

  // ✅ قفل التشغيل قبل أي كتابة (يمنع التنفيذ المتزامن لنفس الحساب)
  const runToken = crypto.randomUUID();
  await acquireDeletionRunLock(auditRef, runToken);
  const zeroCounts = {
    orders: 0,
    supportTickets: 0,
    supportMessages: 0,
    outboxEvents: 0,
    disputesAnonymized: 0,
    addresses: 0,
    notifications: 0,
    ratings: 0,
  };

  if (!userSnap.exists && !existing) {
    // لا مستند مستخدم ولا سجل حذف: لا شيء لمعالجته
    return {
      ok: true,
      status: "completed",
      phase: "done",
      counts: zeroCounts,
      remainingPhases: [],
      message: "لا توجد بيانات محفوظة لهذا الحساب",
    };
  }

  if (requestedBy === "self" && role && role !== "customer") {
    throw new HttpsError(
      "failed-precondition",
      "حسابات المطاعم والمندوبين والإدارة لا يمكن حذفها ذاتياً — تواصل مع الدعم",
    );
  }

  const now = Timestamp.now();
  if (!existing) {
    await auditRef.set({
      uidHash,
      action: "delete_account",
      status: "in_progress",
      phase: "validate" as AccountDeletionPhase,
      cursors: {},
      counts: zeroCounts,
      requestedBy,
      role,
      startedAt: now,
      updatedAt: now,
      completedAt: null,
      lastError: null,
      attempts: 1,
    });
  } else {
    await auditRef.set(
      {
        status: "in_progress",
        requestedBy,
        role,
        attempts: (existing.attempts || 1) + 1,
        lastError: null,
        updatedAt: now,
      },
      { merge: true },
    );
  }

  const state: AccountDeletionState = {
    ...(existing || {
      uidHash,
      action: "delete_account" as const,
      phase: "validate" as AccountDeletionPhase,
      cursors: {},
      counts: zeroCounts,
      startedAt: now,
      attempts: 1,
    }),
    status: "in_progress",
    requestedBy,
    role,
    lastError: null,
    updatedAt: now,
    completedAt: null,
  };

  const counts = { ...zeroCounts, ...(existing?.counts || {}) };
  const cursors: Record<string, string | null> = { ...(existing?.cursors || {}) };
  const deadline = Date.now() + DELETION_TIME_BUDGET_MS;
  let phaseIndex = Math.max(0, ACCOUNT_DELETION_PHASES.indexOf(state.phase || "validate"));

  const persist = async (patch: Record<string, unknown>) => {
    await auditRef.set(
      { ...patch, counts, cursors, updatedAt: Timestamp.now() },
      { merge: true },
    );
  };

  try {
    while (phaseIndex < ACCOUNT_DELETION_PHASES.length) {
      const phase = ACCOUNT_DELETION_PHASES[phaseIndex];
      if (phase === "done") break;
      if (Date.now() > deadline) {
        await persist({ phase, status: "in_progress" });
        return {
          ok: true,
          status: "in_progress",
          phase,
          counts,
          remainingPhases: ACCOUNT_DELETION_PHASES.slice(phaseIndex),
          message: "انتهت مهلة التنفيذ — أعد الاستدعاء للاستكمال من نفس المرحلة",
        };
      }

      if (phase === "validate") {
        if (await hasActiveOrders(uid)) {
          await persist({ phase, status: "blocked", lastError: "active_order" });
          throw new HttpsError(
            "failed-precondition",
            "لديك طلب جارٍ — انتظر اكتماله أو ألغِه قبل حذف الحساب",
          );
        }
        // ✅ مسؤوليات تشغيلية/مالية تمنع الحذف (سجل blocked بسبب واضح)
        try {
          await assertNoOperationalResponsibilities(uid, role);
        } catch (e: any) {
          await persist({
            phase,
            status: "blocked",
            lastError: String(e?.message || e).slice(0, 200),
          });
          throw e;
        }
        if (userSnap.exists) {
          await userRef.set(
            {
              deletionStatus: "in_progress",
              deletionStartedAt: Timestamp.now(),
            },
            { merge: true },
          );
        }
        phaseIndex += 1;
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "orders") {
        let q = db.collection("orders").where("userId", "==", uid);
        if (cursors.orders) q = q.startAfter(db.doc(`orders/${cursors.orders}`));
        const snap = await q.limit(DELETION_BATCH).get();
        if (snap.empty) {
          phaseIndex += 1;
          await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
          continue;
        }
        const batch = db.batch();
        snap.docs.forEach((d: any) => batch.update(d.ref, ANONYMIZED_ORDER_FIELDS));
        await batch.commit();
        counts.orders += snap.size;
        cursors.orders = snap.docs[snap.size - 1].id;
        const finished = snap.size < DELETION_BATCH;
        if (finished) {
          cursors.orders = null;
          phaseIndex += 1;
        }
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "support") {
        let q = db.collection("supportTickets").where("userId", "==", uid);
        if (cursors.support) q = q.startAfter(db.doc(`supportTickets/${cursors.support}`));
        const snap = await q.limit(DELETION_BATCH).get();
        if (snap.empty) {
          phaseIndex += 1;
          await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
          continue;
        }
        let outOfTime = false;
        for (const ticket of snap.docs) {
          // ✅ حذف رسائل التذكرة الفرعية أولاً — كانت تُترك سابقاً بلا معالجة
          for (;;) {
            const messages = await ticket.ref.collection("messages").limit(400).get();
            if (messages.empty) break;
            const msgBatch = db.batch();
            messages.docs.forEach((m) => msgBatch.delete(m.ref));
            await msgBatch.commit();
            counts.supportMessages += messages.size;
            if (Date.now() > deadline) {
              outOfTime = true;
              break;
            }
            if (messages.size < 400) break;
          }
          if (outOfTime) break;

          const data = ticket.data() || {};
          const patch: Record<string, any> = {
            userId: "deleted",
            anonymized: true,
            anonymizedAt: Timestamp.now(),
          };
          // حذف أي حقول شخصية معروفة إن وُجدت (الحذف لا يضر إن كانت غائبة)
          ["userName", "customerName", "userPhone", "customerPhone", "phone", "contactPhone"].forEach(
            (field) => {
              if (Object.prototype.hasOwnProperty.call(data, field)) {
                patch[field] = FieldValue.delete();
              }
            },
          );
          await ticket.ref.update(patch);
          counts.supportTickets += 1;
          cursors.support = ticket.id;
        }

        // ✅ مهلة منتهية: نحفظ التقدم ونعيد نفس التذكرة في الاستدعاء القادم
        //    (الرسائل المحذوفة لا تعود، فالعملية idempotent).
        if (outOfTime) {
          await persist({ phase, status: "in_progress" });
          return {
            ok: true,
            status: "in_progress",
            phase,
            counts,
            remainingPhases: ACCOUNT_DELETION_PHASES.slice(phaseIndex),
            message: "انتهت مهلة التنفيذ أثناء حذف رسائل الدعم — أعد الاستدعاء للاستكمال",
          };
        }

        if (snap.size < DELETION_BATCH) {
          cursors.support = null;
          phaseIndex += 1;
        }
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "addresses") {
        await deletePagedDocs(
          () => db.collection(`users/${uid}/addresses`),
          (n) => {
            counts.addresses += n;
          },
        );
        phaseIndex += 1;
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "notifications") {
        await deletePagedDocs(
          () => db.collection("notifications").where("userId", "==", uid),
          (n) => {
            counts.notifications += n;
          },
        );
        phaseIndex += 1;
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "ratings") {
        // إخفاء الهوية فقط — المتوسط المحفوظ على المطعم لا يتغيّر
        let q = db.collection("ratings").where("userId", "==", uid);
        if (cursors.ratings) q = q.startAfter(db.doc(`ratings/${cursors.ratings}`));
        const snap = await q.limit(DELETION_BATCH).get();
        if (!snap.empty) {
          const batch = db.batch();
          snap.docs.forEach((d: any) =>
            batch.update(d.ref, { userId: "deleted", deletedUser: true }),
          );
          await batch.commit();
          counts.ratings += snap.size;
          cursors.ratings = snap.docs[snap.size - 1].id;
        }
        if (snap.empty || snap.size < DELETION_BATCH) {
          cursors.ratings = null;
          phaseIndex += 1;
        }
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      // ✅ جرد إضافي: مجموعات تحمل معرّف المستخدم ولم تكن مشمولة سابقاً.
      //    - notificationOutbox: لا قيمة محاسبية ⇒ حذف.
      //    - payableDisputes: سجل محاسبي ⇒ إخفاء هوية الفاتح فقط.
      //    - orderEdits: سجل تدقيق ⇒ يبقى بلا تغيير (المعرّف فقط، لا PII نصي).
      if (phase === "extras") {
        // (1) صندوق الإشعارات
        const outbox = await db
          .collection("notificationOutbox")
          .where("userId", "==", uid)
          .limit(DELETION_BATCH)
          .get();
        if (!outbox.empty) {
          const batch = db.batch();
          outbox.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          counts.outboxEvents += outbox.size;
          await persist({ phase, status: "in_progress" });
          return {
            ok: true,
            status: "in_progress",
            phase,
            counts,
            remainingPhases: ACCOUNT_DELETION_PHASES.slice(phaseIndex),
            message: "جارٍ إفراغ صندوق الإشعارات — أعد الاستدعاء للاستكمال",
          };
        }

        // (2) نزاعات المستحقات المفتوحة بمعرّف المستخدم
        const disputes = await db
          .collection("payableDisputes")
          .where("openedBy", "==", uid)
          .limit(DELETION_BATCH)
          .get();
        if (!disputes.empty) {
          const batch = db.batch();
          disputes.docs.forEach((d) => {
            batch.set(
              d.ref,
              { openedBy: "deleted", anonymizedAt: Timestamp.now() },
              { merge: true },
            );
          });
          await batch.commit();
          counts.disputesAnonymized += disputes.size;
        }

        phaseIndex += 1;
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "profile") {
        // آخر خطوة قبل Auth: حذف الملف الشخصي (يفشل بصوت عالٍ بدل تجاهل)
        if (userSnap.exists) await userRef.delete();
        phaseIndex += 1;
        await persist({ phase: ACCOUNT_DELETION_PHASES[phaseIndex] });
        continue;
      }

      if (phase === "auth") {
        await getAuth()
          .deleteUser(uid)
          .catch((e: any) => {
            if (e?.code !== "auth/user-not-found") throw e;
          });
        phaseIndex += 1;
        await persist({ phase: "done" });
        continue;
      }

      phaseIndex += 1;
    }

    await persist({
      phase: "done",
      status: "completed",
      completedAt: Timestamp.now(),
      lastError: null,
    });
    return {
      ok: true,
      status: "completed",
      phase: "done",
      counts,
      remainingPhases: [],
      message: "اكتمل حذف الحساب وتنظيف بياناته",
    };
  } catch (e: any) {
    const message = String(e?.message || e).slice(0, 300);
    await persist({
      status: e?.code === "failed-precondition" ? "blocked" : "failed",
      lastError: message,
    }).catch(() => undefined);
    if (e instanceof HttpsError) throw e;
    // ✅ لا تُسرَّب تفاصيل داخلية للمستخدم — تُسجَّل في سجل التدقيق فقط
    console.error("[account-deletion] failed:", e);
    throw new HttpsError(
      "internal",
      "تعذّر إكمال حذف الحساب — أعد المحاولة، أو استخدم الاستكمال اليدوي من الدعم",
    );
  } finally {
    await releaseDeletionRunLock(auditRef, runToken);
  }
}

export const deleteMyAccount = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "512MiB", timeoutSeconds: 540 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "deleteMyAccount", 6, 10 * 60_000);
    await assertDurableRateLimit(uid, "deleteMyAccount", 3, 10 * 60_000);
    return runAccountDeletion({ uid, requestedBy: "self" });
  },
);

/**
 * ✅ استكمال يدوي آمن لحالات الحذف العالقة (فشل شبكة/مهلة/بيانات شاذة).
 *    الإدارة فقط، ولا يحذف حساباً لم يُطلب حذفه: يجب أن يوجد سجل حذف سابق
 *    بنفس بصمة UID، وهذا يمنع استخدام الدالة كأداة حذف عشوائية.
 */
export const resumeAccountDeletion = onCall<{ uid?: string }>(
  { ...appCheckOpts, region: "europe-west1", memory: "512MiB", timeoutSeconds: 540 },
  async (request) => {
    const adminUid = request.auth?.uid;
    if (!adminUid) throw new HttpsError("unauthenticated", "غير مصرح");
    const adminSnap = await db.doc(`users/${adminUid}`).get();
    if (!isFullAdminRole(adminSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "الإدارة فقط يمكنها استكمال حذف الحسابات");
    }
    const targetUid = typeof request.data?.uid === "string" ? request.data.uid.trim() : "";
    if (!targetUid || targetUid.length > 128 || !/^[A-Za-z0-9_-]+$/.test(targetUid)) {
      throw new HttpsError("invalid-argument", "معرّف المستخدم غير صالح");
    }
    assertRateLimit(adminUid, "resumeAccountDeletion", 10, 60_000);
    await assertDurableRateLimit(adminUid, "resumeAccountDeletion", 5, 60_000);

    const auditSnap = await db.doc(`accountDeletions/${uidHashOf(targetUid)}`).get();
    if (!auditSnap.exists) {
      throw new HttpsError(
        "failed-precondition",
        "لا يوجد سجل حذف لهذا المستخدم — لا يمكن حذف حساب لم يطلبه صاحبه من هنا",
      );
    }
    return runAccountDeletion({ uid: targetUid, requestedBy: "admin" });
  },
);


// ============================================================================
// ✅ تقارير يومية محفوظة — تُبنى مرة واحدة يومياً بدل حسابها من آخر 500 طلب.
//    لا تُخزَّن أي بيانات شخصية: مجاميع فقط + أفضل المطاعم.
// ============================================================================

const REPORTS_TZ = "Asia/Hebron";

function tzOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const name = parts.find((p) => p.type === "timeZoneName")?.value || "GMT+00:00";
  const m = name.match(/GMT([+-])(\d{1,2}):?(\d{2})?/);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
}

/** تحويل تاريخ محلي (Asia/Hebron) إلى UTC — يراعي التوقيت الصيفي. */
function zonedMidnightUtc(dateKey: string, timeZone = REPORTS_TZ): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  let offset = tzOffsetMinutes(new Date(guess), timeZone);
  let utc = guess - offset * 60_000;
  // تصحيح مرة ثانية عند حدود تغيير التوقيت
  offset = tzOffsetMinutes(new Date(utc), timeZone);
  utc = guess - offset * 60_000;
  return new Date(utc);
}

function previousDateKey(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function localDateKey(date = new Date(), timeZone = REPORTS_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * ✅ قراءة كل الصفحات بدل حد 1000 صلب. سقف 20 ألف مستند حماية من الشذوذ،
 *    ويُعلَّم التقرير `complete=false` إذا تجاوزه بدل أن يكذب.
 */
async function readPagedQuery(
  baseQuery: any,
  maxDocs = 20_000,
  pageSize = 300,
): Promise<{ docs: any[]; complete: boolean }> {
  const docs: any[] = [];
  let last: any = null;
  while (docs.length < maxDocs) {
    let q = baseQuery;
    if (last) q = q.startAfter(last);
    const snap = await q.limit(pageSize).get();
    docs.push(...snap.docs);
    if (snap.size < pageSize) return { docs, complete: true };
    last = snap.docs[snap.size - 1];
  }
  return { docs: docs.slice(0, maxDocs), complete: false };
}

const REPORT_LOCK_TTL_MS = 120_000;

/**
 * ✅ قفل تقرير بملكية صريحة:
 *    - lockToken فريد لكل عملية، ولا يحرر القفل إلا مالكه.
 *    - heartbeat يمدد القفل أثناء العمل الطويل، فلا ينتهي تحت عملية نشطة.
 *    - expireAt + heartbeatAt يسمحان باكتشاف القفل الميت بعد فشل الدالة.
 *    - لا يمكن لعملية قديمة حذف قفل عملية جديدة (تحقق من الـtoken).
 */
interface ReportLockHandle {
  token: string;
  heartbeat: () => Promise<void>;
  release: () => Promise<void>;
}

async function acquireReportLock(dateKey: string, owner: string): Promise<ReportLockHandle> {
  const ref = db.doc(`reportLocks/${dateKey}`);
  const token = crypto.randomUUID();

  await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const data = snap.data() || {};
    const heartbeatAt = data.heartbeatAt?.toMillis?.() ?? 0;
    const ttl = Number(data.ttlMs) || REPORT_LOCK_TTL_MS;
    if (snap.exists && heartbeatAt && Date.now() - heartbeatAt < ttl) {
      throw new HttpsError(
        "resource-exhausted",
        `تقرير ${dateKey} قيد البناء الآن — أعد المحاولة بعد دقيقة`,
      );
    }
    const now = Timestamp.now();
    t.set(
      ref,
      {
        dateKey,
        lockToken: token,
        lockedBy: owner,
        lockedAt: now,
        heartbeatAt: now,
        ttlMs: ttl,
        expireAt: Timestamp.fromMillis(Date.now() + ttl),
      },
      { merge: true },
    );
  });

  const heartbeat = async () => {
    await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (!snap.exists || snap.data()?.lockToken !== token) {
        throw new HttpsError(
          "aborted",
          `فُقد قفل التقرير ${dateKey} أثناء العمل — أعد المحاولة`,
        );
      }
      const now = Timestamp.now();
      t.set(
        ref,
        {
          heartbeatAt: now,
          expireAt: Timestamp.fromMillis(Date.now() + REPORT_LOCK_TTL_MS),
        },
        { merge: true },
      );
    });
  };

  const release = async () => {
    await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      // ✅ الحذف مشروط بالملكية: عملية أقدم لا تمسح قفل عملية أحدث
      if (snap.exists && snap.data()?.lockToken === token) t.delete(ref);
    });
  };

  return { token, heartbeat, release };
}

async function withReportLock<T>(
  dateKey: string,
  owner: string,
  fn: (heartbeat: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const lock = await acquireReportLock(dateKey, owner);
  try {
    return await fn(lock.heartbeat);
  } finally {
    await lock
      .release()
      .catch((e) => console.warn(`[reports] فشل تحرير قفل ${dateKey}:`, e));
  }
}

async function buildDailyReport(
  dateKey: string,
  heartbeat?: () => Promise<void>,
) {
  const start = zonedMidnightUtc(dateKey);
  // اليوم التالي محلياً — مستقل عن عدد الساعات (23/24/25) في يوم التوقيت الصيفي
  const nextKey = localDateKey(new Date(start.getTime() + 36 * 3600_000));
  const end = zonedMidnightUtc(nextKey);
  const startTs = Timestamp.fromDate(start);
  const endTs = Timestamp.fromDate(end);

  // (أ) الطلبات المنشأة في اليوم — لعدّ الطلبات والحالات، وليست أساس المال.
  const created = await readPagedQuery(
    db.collection("orders")
      .where("createdAt", ">=", startTs)
      .where("createdAt", "<", endTs)
      .orderBy("createdAt", "asc"),
  );
  // ✅ تمديد القفل بعد أول قراءة كبيرة (التقارير الثقيلة تتجاوز مدة القفل)
  if (heartbeat) await heartbeat();

  // (ب) الطلبات المسلَّمة في اليوم — أساس GMV والعمولات والأرباح والتحصيل.
  //     هذا يفصل تاريخ الإنشاء عن تاريخ التسليم/التحصيل للطلبات العابرة لمنتصف الليل.
  const delivered = await readPagedQuery(
    db.collection("orders")
      .where("status", "==", "Delivered")
      .where("deliveredAt", ">=", startTs)
      .where("deliveredAt", "<", endTs)
      .orderBy("deliveredAt", "asc"),
  );
  if (heartbeat) await heartbeat();

  let deliveredCount = 0;
  let cancelledCount = 0;
  let rejectedCount = 0;
  let activeCount = 0;
  let gmv = 0;
  let foodNet = 0;
  let deliveryFees = 0;
  let discounts = 0;
  let platformCommission = 0;
  let restaurantNet = 0;
  let driverEarnings = 0;
  let cashCollected = 0;
  let cashShortfall = 0;
  let cashDueToAdmin = 0;
  let prepaidTotal = 0;
  const byStatus: Record<string, number> = {};
  const topRestaurants: Record<string, { name: string; orders: number; sales: number }> = {};

  created.docs.forEach((docSnap: any) => {
    const o = docSnap.data();
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    if (o.status === "Cancelled") cancelledCount++;
    else if (o.status === "Rejected") rejectedCount++;
    else if (!["Delivered"].includes(o.status)) activeCount++;
  });

  delivered.docs.forEach((docSnap: any) => {
    const o = docSnap.data();
    deliveredCount++;
    const total = round2(Number(o.total) || 0);
    const subtotal = round2(Number(o.subtotal) || 0);
    const discount = round2(Number(o.discount) || 0);
    const delivery = round2(Number(o.deliveryFee) || 0);
    const f = o.financials || {};
    const paid = round2(
      Number(f.customerPaid ?? o.cashCollected ?? total) || 0,
    );
    const method = o.paymentMethod || "CASH";
    gmv += total;
    foodNet += Math.max(0, subtotal - discount);
    deliveryFees += delivery;
    discounts += discount;
    platformCommission += Number(f.platformCommission) || 0;
    restaurantNet += Number(f.restaurantPayable ?? f.restaurantNet) || 0;
    driverEarnings += Number(f.courierEarning ?? f.driverEarning) || 0;
    cashDueToAdmin += Number(f.courierCashDueToAdmin) || 0;
    cashShortfall += Math.max(0, round2(total - paid));
    if (method === "CASH") cashCollected += paid;
    else prepaidTotal += paid;

    const rid = o.restaurantId || "unknown";
    if (!topRestaurants[rid]) {
      topRestaurants[rid] = {
        name: String(o.restaurantName || "مطعم"),
        orders: 0,
        sales: 0,
      };
    }
    topRestaurants[rid].orders++;
    topRestaurants[rid].sales += total;
  });

  const report = {
    dateKey,
    version: 2,
    periodStart: startTs,
    periodEnd: endTs,
    // عدّ الطلبات (حسب الإنشاء) — لا تُخلط مع أرقام التحصيل (حسب التسليم)
    ordersCount: created.docs.length,
    ordersCreated: created.docs.length,
    deliveredCount,
    cancelledCount,
    rejectedCount,
    activeCount,
    // أرقام مالية (حسب التسليم)
    gmv: round2(gmv),
    grossSales: round2(gmv), // توافق مع الواجهة القديمة
    foodNet: round2(foodNet),
    deliveryFees: round2(deliveryFees),
    discounts: round2(discounts),
    platformCommission: round2(platformCommission),
    restaurantNet: round2(restaurantNet),
    driverEarnings: round2(driverEarnings),
    cashCollected: round2(cashCollected),
    prepaidTotal: round2(prepaidTotal),
    cashDueToAdmin: round2(cashDueToAdmin),
    cashShortfall: round2(cashShortfall),
    uncollectedCash: round2(cashShortfall),
    avgOrderValue: round2(deliveredCount ? gmv / deliveredCount : 0),
    byStatus,
    topRestaurants: Object.entries(topRestaurants)
      .map(([id, v]) => ({ id, ...v, sales: round2(v.sales) }))
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 10),
    complete: created.complete && delivered.complete,
    truncated: !(created.complete && delivered.complete),
    // ✅ لا يُعرض التقرير الناقص كنهائي: الواجهة والتصدير يعتمدان على final
    final: created.complete && delivered.complete,
    status: created.complete && delivered.complete ? "final" : "partial",
    // أساس الأرقام موثّق داخل التقرير نفسه (تشغيلي بالإنشاء، مالي بالتسليم)
    operationalBasis: "createdAt",
    financialBasis: "deliveredAt",
    timeZone: REPORTS_TZ,
    generatedAt: Timestamp.now(),
  };
  // set كامل (لا merge) حتى لا تبقى حقول قديمة من إعادة بناء سابقة.
  await db.doc(`reports/${dateKey}`).set(report);
  return report;
}

export const dailyReport = onSchedule(
  {
    schedule: "10 0 * * *",
    timeZone: REPORTS_TZ,
    region: "europe-west1",
    memory: "256MiB",
    timeoutSeconds: 120,
  },
  async () => {
    const yesterday = previousDateKey(localDateKey());
    try {
      const report = await withReportLock(yesterday, "scheduler", (heartbeat) =>
        buildDailyReport(yesterday, heartbeat),
      );
      if (!report.final) {
        console.warn(
          `dailyReport ${yesterday}: تقرير غير مكتمل (${report.ordersCount} طلب) — يحتاج إعادة بناء`,
        );
      } else {
        console.log(
          `dailyReport ${yesterday}: ${report.ordersCount} طلب، مبيعات ${report.grossSales}`,
        );
      }
    } catch (e) {
      console.error(`dailyReport ${yesterday} فشل:`, e);
    }
  },
);

export const generateDailyReport = onCall<{ date?: string; force?: boolean }>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 120 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFinanceRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "المالية أو الإدارة فقط");
    }
    assertRateLimit(uid, "generateDailyReport", 12, 60_000);
    await assertDurableRateLimit(uid, "generateDailyReport", 6, 60_000);
    const requested = typeof request.data?.date === "string" ? request.data.date : "";
    const dateKey = requested || previousDateKey(localDateKey());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new HttpsError("invalid-argument", "صيغة التاريخ يجب أن تكون YYYY-MM-DD");
    }
    if (dateKey > localDateKey()) {
      throw new HttpsError("invalid-argument", "لا يمكن إنشاء تقرير لتاريخ مستقبلي");
    }

    // ✅ إعادة البناء تتطلب طلباً صريحاً إذا كان التقرير نهائياً بالفعل
    const existing = await db.doc(`reports/${dateKey}`).get();
    if (existing.exists && existing.data()?.final === true && request.data?.force !== true) {
      return {
        ok: true,
        rebuilt: false,
        existingFinal: true,
        report: { dateKey, ...existing.data() },
        message: "التقرير النهائي موجود — إعادة البناء تحتاج force=true",
      };
    }

    const report = await withReportLock(dateKey, uid, (heartbeat) =>
      buildDailyReport(dateKey, heartbeat),
    );
    const before = existing.exists ? existing.data() : null;
    if (request.data?.force === true && before) {
      const rebuiltByHash = crypto.createHash("sha256").update(uid).digest("hex").slice(0, 16);
      await db.doc(`reports/${dateKey}`).set(
        {
          rebuiltAt: Timestamp.now(),
          rebuiltByHash,
          previousFinal: before.final === true,
        },
        { merge: true },
      );
    }
    return { ok: true, rebuilt: true, report };
  },
);

/**
 * ✅ إعادة بناء تقارير نطاق تاريخي — تاريخ واحد في كل مرة، وبقفل مستقل، مع
 *    إيقاف آمن عند تجاوز مهلة التنفيذ وإرجاع التاريخ التالي للاستكمال.
 *    لا تكتب أرقاماً جزئية أبداً: كل تقرير يُبنى كاملاً أو يبقى كما هو.
 */
export const rebuildDailyReports = onCall<{
  from?: string;
  to?: string;
  force?: boolean;
}>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 300 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFinanceRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "المالية أو الإدارة فقط");
    }
    assertRateLimit(uid, "rebuildDailyReports", 6, 60_000);
    await assertDurableRateLimit(uid, "rebuildDailyReports", 3, 60_000);

    const isDate = (v: unknown): v is string =>
      typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const today = localDateKey();
    const from = isDate(request.data?.from) ? request.data!.from! : previousDateKey(today);
    const to = isDate(request.data?.to) ? request.data!.to! : from;
    if (from > to) throw new HttpsError("invalid-argument", "النطاق معكوس: from بعد to");
    if (to > today) throw new HttpsError("invalid-argument", "لا يمكن بناء تقارير مستقبلية");

    const dates: string[] = [];
    for (let d = from; d <= to; d = localDateKey(new Date(zonedMidnightUtc(d).getTime() + 36 * 3600_000))) {
      dates.push(d);
      if (dates.length >= 31) break;
    }

    const deadline = Date.now() + 240_000;
    const results: {
      dateKey: string;
      status: "rebuilt" | "skipped_locked" | "failed" | "not_reached";
      final?: boolean;
      error?: string;
    }[] = [];
    let nextDate: string | null = null;

    for (let i = 0; i < dates.length; i += 1) {
      const dateKey = dates[i];
      if (Date.now() > deadline) {
        nextDate = dateKey;
        results.push(...dates.slice(i).map((d) => ({ dateKey: d, status: "not_reached" as const })));
        break;
      }
      const existing = await db.doc(`reports/${dateKey}`).get();
      if (existing.data()?.final === true && request.data?.force !== true) {
        results.push({ dateKey, status: "skipped_locked", final: true });
        continue;
      }
      try {
        const report = await withReportLock(dateKey, uid, (heartbeat) =>
      buildDailyReport(dateKey, heartbeat),
    );
        results.push({ dateKey, status: "rebuilt", final: report.final });
      } catch (e: any) {
        if (e instanceof HttpsError && e.code === "resource-exhausted") {
          results.push({ dateKey, status: "skipped_locked" });
        } else {
          results.push({ dateKey, status: "failed", error: String(e?.message || e).slice(0, 200) });
        }
      }
    }

    return {
      ok: true,
      from,
      to,
      rebuilt: results.filter((r) => r.status === "rebuilt").length,
      partial: results.filter((r) => r.status === "rebuilt" && r.final === false).length,
      failed: results.filter((r) => r.status === "failed").length,
      skipped: results.filter((r) => r.status === "skipped_locked").length,
      stoppedEarly: nextDate !== null,
      nextDate,
      results,
    };
  },
);


/** ✅ فحص ساعات العمل بتوقيت فلسطين — نفس منطق العميل، والخادم هو الحكم. */
function isWithinOpeningHours(hours: any, at: Date = new Date()): boolean {
  if (!hours || typeof hours.open !== "string" || typeof hours.close !== "string") return true;
  const toMin = (v: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(v);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const open = toMin(hours.open);
  const close = toMin(hours.close);
  if (open === null || close === null || open === close) return true;

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: REPORTS_TZ,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const dayMap: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  const day = dayMap[get("weekday")] ?? new Date().getDay();
  const minutes = (Number(get("hour")) % 24) * 60 + Number(get("minute"));
  const days: number[] =
    Array.isArray(hours.days) && hours.days.length > 0
      ? hours.days.map(Number).filter((d: number) => d >= 0 && d <= 6)
      : [0, 1, 2, 3, 4, 5, 6];
  if (open < close) return days.includes(day) && minutes >= open && minutes < close;
  if (minutes >= open) return days.includes(day);
  if (minutes < close) return days.includes((day + 6) % 7);
  return false;
}

// ============================================================================
// ✅ ترحيل عمولات المطاعم — v2: سجل مستقل لكل مطعم + عمليات ذرية + تحقق مستقل
//
//    المستند العام restaurants/{id}.commissionPercent (قديم ومقروء للجميع)
//    → المستند الخاص restaurantSettings/{id}.commissionPercent.
//
//    لكل مطعم مستند حالة مستقل في commissionMigrationRecords/{id}:
//      pending | moved | conflict | invalid | verified | cleanup_failed | completed
//    ولا يُحذف الحقل العام إلا داخل معاملة تقرأ القيمة الخاصة أولاً وتتأكد من
//    صلاحيتها (وبتطبيق قرار التعارض عند الحاجة) — أي فشل يوقف هذا السجل وحده
//    ويُسجَّل، دون المساس بسجلات أخرى.
//
//    المراحل: idle → previewing → previewed → moving → moved → cleaning →
//    (restoring) → completed. الاكتمال يتطلب verify كاملاً يطابق الأعداد
//    والقيم، وبعده فقط يتوقف fallback القديم في حساب العمولة.
//    وضع restore يعيد كتابة القيمة الخاصة من القيمة العامة المحفوظة في السجل
//    عند اكتشاف عدم تطابق بعد الاكتمال (شبكة أمان موثقة).
// ============================================================================

const COMMISSION_MIGRATION_DOC = "systemMigrations/restaurantCommissions";
const COMMISSION_RECORDS_COLLECTION = "commissionMigrationRecords";
const COMMISSION_LOCK_MS = 5 * 60_000;
const COMMISSION_MAX_PAGE = 200;
const COMMISSION_DEFAULT_PAGE = 60;
const COMMISSION_EPS = 0.005;
const COMMISSION_MAX_ISSUES = 300;

type CommissionPhase =
  | "idle"
  | "previewing"
  | "previewed"
  | "moving"
  | "moved"
  | "cleaning"
  | "restoring"
  | "completed";

type CommissionClass = "move" | "cleanup" | "conflict" | "invalid" | "noValue" | "clean";

/** ✅ حالات السجل الواحد — لا يُعتبر أي مطعم completed قبل إثبات الحذف */
type CommissionRecordState =
  | "pending"
  | "moved"
  | "conflict"
  | "invalid"
  | "verified"
  | "cleanup_failed"
  | "completed";

interface CommissionIssue {
  restaurantId: string;
  kind: "conflict" | "invalid" | "error" | "cleanup_failed";
  publicValue?: number | null;
  privateValue?: number | null;
  message?: string;
  at?: Timestamp;
}

interface CommissionCounts {
  scan: number;
  move: number;
  cleanup: number;
  conflict: number;
  invalid: number;
  noValue: number;
  clean: number;
}

interface CommissionEntry {
  restaurantId: string;
  kind: CommissionClass;
  publicValue: number | null;
  privateValue: number | null;
}

interface CommissionRecordCounts {
  pending: number;
  moved: number;
  conflict: number;
  invalid: number;
  verified: number;
  cleanup_failed: number;
  completed: number;
}

const EMPTY_RECORD_COUNTS: CommissionRecordCounts = {
  pending: 0,
  moved: 0,
  conflict: 0,
  invalid: 0,
  verified: 0,
  cleanup_failed: 0,
  completed: 0,
};

interface CommissionMigrationState {
  phase: CommissionPhase;
  previewCursor: string | null;
  moveCursor: string | null;
  cleanupCursor: string | null;
  restoreCursor: string | null;
  scanned: number;
  moveProcessed: number;
  cleanupProcessed: number;
  needsMove: number;
  needsCleanup: number;
  conflicts: number;
  invalid: number;
  noValue: number;
  clean: number;
  moved: number;
  cleaned: number;
  restored: number;
  resolvedConflicts: number;
  records: CommissionRecordCounts;
  verification: {
    at: Timestamp;
    totalRestaurants: number;
    publicFieldsRemaining: number;
    completedRecords: number;
    mismatches: number;
    canComplete: boolean;
  } | null;
  issues: CommissionIssue[];
  errors: CommissionIssue[];
  issuesTruncated: boolean;
  resolution: "keepPrivate" | "keepPublic" | null;
  previewToken: string | null;
  previewAt: Timestamp | null;
  startedAt: Timestamp | null;
  completedAt: Timestamp | null;
  lock: { owner: string; at: Timestamp } | null;
  history: { action: string; by: string; at: Timestamp }[];
}

const EMPTY_COMMISSION_COUNTS: CommissionCounts = {
  scan: 0, move: 0, cleanup: 0, conflict: 0, invalid: 0, noValue: 0, clean: 0,
};

function emptyCommissionState(): CommissionMigrationState {
  return {
    phase: "idle",
    previewCursor: null,
    moveCursor: null,
    cleanupCursor: null,
    restoreCursor: null,
    scanned: 0,
    moveProcessed: 0,
    cleanupProcessed: 0,
    needsMove: 0,
    needsCleanup: 0,
    conflicts: 0,
    invalid: 0,
    noValue: 0,
    clean: 0,
    moved: 0,
    cleaned: 0,
    restored: 0,
    resolvedConflicts: 0,
    records: { ...EMPTY_RECORD_COUNTS },
    verification: null,
    issues: [],
    errors: [],
    issuesTruncated: false,
    resolution: null,
    previewToken: null,
    previewAt: null,
    startedAt: null,
    completedAt: null,
    lock: null,
    history: [],
  };
}

/** نسبة عمولة صالحة (0-100) أو null — لا نخزّن NaN ولا نصوصاً غريبة. */
function normalizeCommissionPercent(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "number" && typeof raw !== "string") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

async function loadCommissionState(): Promise<CommissionMigrationState> {
  const snap = await db.doc(COMMISSION_MIGRATION_DOC).get();
  if (!snap.exists) return emptyCommissionState();
  const data = snap.data() as any;
  return {
    ...emptyCommissionState(),
    ...data,
    records: { ...EMPTY_RECORD_COUNTS, ...(data.records || {}) },
    issues: Array.isArray(data.issues) ? data.issues : [],
    errors: Array.isArray(data.errors) ? data.errors : [],
    history: Array.isArray(data.history) ? data.history : [],
    verification: data.verification?.at ? data.verification : null,
  };
}

async function saveCommissionState(patch: Record<string, unknown>) {
  await db.doc(COMMISSION_MIGRATION_DOC).set(
    { ...patch, updatedAt: Timestamp.now() },
    { merge: true },
  );
}

/** قفل قصير الأجل يمنع تشغيل صفحتين من الترحيل في نفس الوقت. */
async function acquireCommissionLock(owner: string) {
  await db.runTransaction(async (t) => {
    const ref = db.doc(COMMISSION_MIGRATION_DOC);
    const snap = await t.get(ref);
    const lock = snap.data()?.lock;
    const lockAt = lock?.at?.toMillis?.() ?? 0;
    if (lockAt && Date.now() - lockAt < COMMISSION_LOCK_MS && lock?.owner !== owner) {
      throw new HttpsError(
        "resource-exhausted",
        "عملية ترحيل قيد التنفيذ الآن — أعد المحاولة بعد دقائق",
      );
    }
    t.set(ref, { lock: { owner, at: Timestamp.now() } }, { merge: true });
  });
}

async function releaseCommissionLock() {
  try {
    await db.doc(COMMISSION_MIGRATION_DOC).set(
      { lock: null, updatedAt: Timestamp.now() },
      { merge: true },
    );
  } catch (e) {
    // القفل ينتهي تلقائياً بعد COMMISSION_LOCK_MS حتى لو فشل التحرير
    console.warn("[commission] فشل تحرير القفل:", e);
  }
}

/** مسح صفحة واحدة من المطاعم وتصنيف حالة العمولة لكل مطعم. */
async function scanCommissionPage(
  cursor: string | null,
  pageSize: number,
): Promise<{
  entries: CommissionEntry[];
  counts: CommissionCounts;
  hasMore: boolean;
  nextCursor: string | null;
}> {
  let q = db.collection("restaurants").orderBy("__name__").limit(pageSize);
  if (cursor) q = q.startAfter(db.doc(`restaurants/${cursor}`));
  const snap = await q.get();
  const docs = snap.docs;
  const settingsSnaps = docs.length
    ? await db.getAll(...docs.map((d) => db.doc(`restaurantSettings/${d.id}`)))
    : [];

  const counts: CommissionCounts = { ...EMPTY_COMMISSION_COUNTS };
  const entries: CommissionEntry[] = [];
  docs.forEach((docSnap, i) => {
    const data = docSnap.data() || {};
    const hasPublic = Object.prototype.hasOwnProperty.call(data, "commissionPercent");
    const publicValue = hasPublic ? normalizeCommissionPercent(data.commissionPercent) : null;
    const privateValue = normalizeCommissionPercent(settingsSnaps[i]?.data()?.commissionPercent);
    counts.scan += 1;

    let kind: CommissionClass;
    if (!hasPublic) {
      kind = privateValue === null ? "noValue" : "clean";
    } else if (publicValue === null) {
      kind = "invalid";
    } else if (privateValue === null) {
      kind = "move";
    } else if (Math.abs(privateValue - publicValue) <= COMMISSION_EPS) {
      kind = "cleanup";
    } else {
      kind = "conflict";
    }
    counts[kind] += 1;
    entries.push({ restaurantId: docSnap.id, kind, publicValue, privateValue });
  });

  return {
    entries,
    counts,
    hasMore: snap.size === pageSize,
    nextCursor: docs.length ? docs[docs.length - 1].id : cursor,
  };
}

function addCounts(target: CommissionCounts, add: CommissionCounts): CommissionCounts {
  return {
    scan: target.scan + add.scan,
    move: target.move + add.move,
    cleanup: target.cleanup + add.cleanup,
    conflict: target.conflict + add.conflict,
    invalid: target.invalid + add.invalid,
    noValue: target.noValue + add.noValue,
    clean: target.clean + add.clean,
  };
}

function issuesFromEntries(entries: CommissionEntry[]): CommissionIssue[] {
  return entries
    .filter((e) => e.kind === "conflict" || e.kind === "invalid")
    .map((e) => ({
      restaurantId: e.restaurantId,
      kind: e.kind as "conflict" | "invalid",
      publicValue: e.publicValue,
      privateValue: e.privateValue,
      at: Timestamp.now(),
    }));
}

function capIssues(list: CommissionIssue[]): { issues: CommissionIssue[]; truncated: boolean } {
  if (list.length <= COMMISSION_MAX_ISSUES) return { issues: list, truncated: false };
  return { issues: list.slice(0, COMMISSION_MAX_ISSUES), truncated: true };
}

const commissionRecordRef = (restaurantId: string) =>
  db.doc(`${COMMISSION_RECORDS_COLLECTION}/${restaurantId}`);

async function saveCommissionRecord(
  restaurantId: string,
  patch: Record<string, unknown>,
) {
  await commissionRecordRef(restaurantId).set(
    { restaurantId, updatedAt: Timestamp.now(), ...patch },
    { merge: true },
  );
}

/**
 * ✅ نقل مطعم واحد إلى المستند الخاص داخل معاملة واحدة (قراءة أولاً ثم كتابة).
 *    لا يمس أي مطعم آخر، ولا يكرر النقل إن أُعيد تشغيله.
 */
async function moveOneCommission(
  entry: CommissionEntry,
  token: string,
): Promise<{ state: CommissionRecordState; privateValue: number | null; error?: string }> {
  const settingsRef = db.doc(`restaurantSettings/${entry.restaurantId}`);
  const recordRef = commissionRecordRef(entry.restaurantId);
  const restaurantRef = db.doc(`restaurants/${entry.restaurantId}`);

  return db.runTransaction(async (t) => {
    const settingsSnap = await t.get(settingsRef);
    await t.get(recordRef);
    const freshRestaurant = await t.get(restaurantRef);
    const data = freshRestaurant.data() || {};
    const hasPublic = Object.prototype.hasOwnProperty.call(data, "commissionPercent");
    const publicValue = hasPublic ? normalizeCommissionPercent(data.commissionPercent) : null;
    const privateValue = normalizeCommissionPercent(settingsSnap.data()?.commissionPercent);
    const now = Timestamp.now();

    if (publicValue === null && !hasPublic) {
      // لا قيمة عامة: لا شيء يُنقل (إما بلا عمولة أو منقول سابقاً)
      const state: CommissionRecordState = privateValue === null ? "pending" : "verified";
      t.set(
        recordRef,
        {
          restaurantId: entry.restaurantId,
          state,
          publicValue: null,
          privateValue,
          token,
          updatedAt: now,
        },
        { merge: true },
      );
      return { state, privateValue };
    }

    if (publicValue === null) {
      // قيمة عامة موجودة لكنها غير صالحة — لا نقل ولا حذف، تحتاج تدخلاً
      t.set(
        recordRef,
        {
          restaurantId: entry.restaurantId,
          state: "invalid",
          publicValue: null,
          privateValue,
          lastError: "public_value_invalid",
          token,
          updatedAt: now,
        },
        { merge: true },
      );
      return { state: "invalid", privateValue, error: "public_value_invalid" };
    }

    if (privateValue !== null) {
      const matches = Math.abs(privateValue - publicValue) <= COMMISSION_EPS;
      const state: CommissionRecordState = matches ? "verified" : "conflict";
      t.set(
        recordRef,
        {
          restaurantId: entry.restaurantId,
          state,
          publicValue,
          privateValue,
          token,
          verifiedAt: matches ? now : null,
          updatedAt: now,
        },
        { merge: true },
      );
      return { state, privateValue };
    }

    // القيمة الخاصة غائبة: نكتبها ونثبت في السجل أنها كُتبت بنفس المعاملة
    t.set(
      settingsRef,
      {
        commissionPercent: publicValue,
        updatedAt: now,
        migratedFromPublicRestaurant: true,
        migrationToken: token,
      },
      { merge: true },
    );
    t.set(
      recordRef,
      {
        restaurantId: entry.restaurantId,
        state: "moved",
        publicValue,
        privateValue: publicValue,
        movedAt: now,
        token,
        updatedAt: now,
      },
      { merge: true },
    );
    return { state: "moved", privateValue: publicValue };
  });
}

/**
 * ✅ تنظيف سجل واحد: حذف القيمة العامة داخل معاملة تقرأ القيمة الخاصة أولاً.
 *    - لا حذف إن كانت القيمة الخاصة غائبة أو غير صالحة.
 *    - التعارض يُحل بقرار صريح (keepPrivate/keepPublic) قبل أي حذف.
 *    - إن فشل أي شرط: يُعلَّم السجل cleanup_failed ولا يُحذف شيء.
 */
async function cleanupOneCommission(
  entry: CommissionEntry,
  resolution: "keepPrivate" | "keepPublic" | null,
  token: string,
): Promise<{ state: CommissionRecordState; error?: string }> {
  const restaurantRef = db.doc(`restaurants/${entry.restaurantId}`);
  const settingsRef = db.doc(`restaurantSettings/${entry.restaurantId}`);
  const recordRef = commissionRecordRef(entry.restaurantId);

  return db.runTransaction(async (t) => {
    const settingsSnap = await t.get(settingsRef);
    const restaurantSnap = await t.get(restaurantRef);
    const recordSnap = await t.get(recordRef);
    const now = Timestamp.now();
    const record = recordSnap.data() || {};
    const settingsHasValue =
      settingsSnap.exists &&
      Object.prototype.hasOwnProperty.call(settingsSnap.data() || {}, "commissionPercent");
    const privateValue = normalizeCommissionPercent(settingsSnap.data()?.commissionPercent);
    const publicValue = normalizeCommissionPercent(restaurantSnap.data()?.commissionPercent);

    const fail = (reason: string, extra: Record<string, unknown> = {}) => {
      t.set(
        recordRef,
        {
          restaurantId: entry.restaurantId,
          state: "cleanup_failed",
          lastError: reason,
          attempts: (Number(record.attempts) || 0) + 1,
          publicValue,
          privateValue,
          token,
          updatedAt: now,
          ...extra,
        },
        { merge: true },
      );
      return { state: "cleanup_failed" as CommissionRecordState, error: reason };
    };

    // 1) لا قيمة عامة: السجل مكتمل أصلاً (idempotent)
    if (!Object.prototype.hasOwnProperty.call(restaurantSnap.data() || {}, "commissionPercent")) {
      t.set(
        recordRef,
        {
          restaurantId: entry.restaurantId,
          state: privateValue !== null ? "completed" : record.state || "pending",
          publicValue: null,
          privateValue,
          completedAt: privateValue !== null ? record.completedAt || now : record.completedAt || null,
          token,
          updatedAt: now,
        },
        { merge: true },
      );
      return { state: privateValue !== null ? "completed" : "pending" };
    }

    // 2) القيمة العامة غير صالحة → تدخل يدوي، لا حذف
    if (publicValue === null) return fail("public_value_invalid");

    // 3) لا قيمة خاصة صالحة → لا حذف إطلاقاً
    if (!settingsHasValue || privateValue === null) {
      return fail("missing_private_value");
    }

    // 4) تعارض بين القيمتين يحتاج قراراً محفوظاً
    const isConflict = Math.abs(privateValue - publicValue) > COMMISSION_EPS;
    const effectiveResolution = record.resolution || resolution;
    if (isConflict && !effectiveResolution) {
      t.set(
        recordRef,
        {
          restaurantId: entry.restaurantId,
          state: "conflict",
          publicValue,
          privateValue,
          token,
          updatedAt: now,
        },
        { merge: true },
      );
      return { state: "conflict", error: "conflict_unresolved" };
    }

    const finalPrivateValue = isConflict && effectiveResolution === "keepPublic"
      ? publicValue
      : privateValue;

    if (isConflict && effectiveResolution === "keepPublic") {
      t.set(
        settingsRef,
        {
          commissionPercent: publicValue,
          updatedAt: now,
          migrationResolution: "keepPublic",
          migrationToken: token,
        },
        { merge: true },
      );
    }

    // 5) الحذف النهائي — القيمة الخاصة صالحة ومحسومة داخل نفس المعاملة
    t.update(restaurantRef, {
      commissionPercent: FieldValue.delete(),
      commissionMigratedAt: now,
    });
    t.set(
      recordRef,
      {
        restaurantId: entry.restaurantId,
        state: "completed",
        publicValue,
        privateValue: finalPrivateValue,
        resolution: isConflict ? effectiveResolution : null,
        completedAt: now,
        lastError: null,
        token,
        updatedAt: now,
      },
      { merge: true },
    );
    return { state: "completed" };
  });
}

/**
 * ✅ استرجاع آمن: إن فُقدت القيمة الخاصة بعد الاكتمال، تُكتب من القيمة العامة
 *    المحفوظة في سجل الترحيل (publicValue) — لا حاجة لنسخة احتياطية.
 */
async function restoreOneCommission(
  restaurantId: string,
  token: string,
): Promise<{ state: CommissionRecordState; restored: boolean; reason?: string }> {
  const settingsRef = db.doc(`restaurantSettings/${restaurantId}`);
  const recordRef = commissionRecordRef(restaurantId);
  const restaurantRef = db.doc(`restaurants/${restaurantId}`);
  return db.runTransaction(async (t) => {
    const recordSnap = await t.get(recordRef);
    const settingsSnap = await t.get(settingsRef);
    const restaurantSnap = await t.get(restaurantRef);
    const now = Timestamp.now();
    const record = recordSnap.data() || {};
    const savedValue = normalizeCommissionPercent(record.publicValue);
    const currentValue = normalizeCommissionPercent(settingsSnap.data()?.commissionPercent);
    const publicStillThere = Object.prototype.hasOwnProperty.call(
      restaurantSnap.data() || {},
      "commissionPercent",
    );

    if (savedValue === null) {
      t.set(
        recordRef,
        { state: "cleanup_failed", lastError: "no_saved_public_value", updatedAt: now },
        { merge: true },
      );
      return {
        state: "cleanup_failed" as CommissionRecordState,
        restored: false,
        reason: "no_saved_public_value",
      };
    }

    // ✅ إن عادت القيمة العامة للظهور بعد الاكتمال، فالسجل يحتاج تنظيفاً لا استرجاعاً
    if (publicStillThere) {
      t.set(
        recordRef,
        {
          state: "cleanup_failed",
          lastError: "public_value_reappeared",
          privateValue: currentValue,
          updatedAt: now,
        },
        { merge: true },
      );
      return {
        state: "cleanup_failed" as CommissionRecordState,
        restored: false,
        reason: "public_value_reappeared",
      };
    }

    if (currentValue !== null && Math.abs(currentValue - savedValue) <= COMMISSION_EPS) {
      t.set(
        recordRef,
        { state: "completed", privateValue: currentValue, lastError: null, updatedAt: now },
        { merge: true },
      );
      return { state: "completed" as CommissionRecordState, restored: false };
    }

    t.set(
      settingsRef,
      {
        commissionPercent: savedValue,
        updatedAt: now,
        restoredFromMigrationRecord: true,
        migrationToken: token,
      },
      { merge: true },
    );
    t.set(
      recordRef,
      {
        state: "completed",
        privateValue: savedValue,
        verifiedAt: now,
        restoredAt: now,
        lastError: null,
        updatedAt: now,
      },
      { merge: true },
    );
    return { state: "completed" as CommissionRecordState, restored: true };
  });
}

/**
 * ✅ مصدر واحد لقرار نسبة العمولة عند التسليم:
 *    1) القيمة الخاصة restaurantSettings (المصدر المعتمد)
 *    2) القيمة العامة restaurants (توافق مؤقت فقط، يُلغى تلقائياً بعد اكتمال الترحيل)
 *    3) الافتراضي في platformSettings/finance
 *    تُقرأ حالة الترحيل داخل نفس المعاملة لضمان عدم استخدام fallback قديم
 *    بعد إعلان الاكتمال.
 */
async function resolveCommissionPercent(
  get: (ref: any) => Promise<any>,
  restaurantId: string,
  settings: Record<string, any>,
  restaurantData: Record<string, any>,
  finance: Record<string, any>,
): Promise<{ percent: number; source: "settings" | "legacy_public" | "platform_default" | "none" }> {
  const privateValue = normalizeCommissionPercent(settings.commissionPercent);
  if (privateValue !== null) return { percent: privateValue, source: "settings" };

  const migrationSnap = await get(db.doc(COMMISSION_MIGRATION_DOC));
  const phase = (migrationSnap.data()?.phase as CommissionPhase) || "idle";
  if (phase !== "completed") {
    const legacyValue = normalizeCommissionPercent(restaurantData.commissionPercent);
    if (legacyValue !== null) return { percent: legacyValue, source: "legacy_public" };
  }

  const platformDefault = normalizeCommissionPercent(finance.defaultCommissionPercent);
  if (platformDefault !== null) return { percent: platformDefault, source: "platform_default" };
  return { percent: 0, source: "none" };
}

// ============================================================================
// ✅ دورة حياة استهلاك كود الخصم: محجوز (reserved) → مُستهلك (consumed)
//    أو مُحرَّر (released) عند الإلغاء/الرفض قبل التسليم.
//    مستند promoRedemptions/{orderId} هو سجل التدقيق ومفتاح منع التكرار،
//    والعدّادات في promoCodes تبقى متسقة معه داخل معاملة واحدة.
//    - usageCount/totalDiscount: الصافي النشط (محجوز + مستهلك)
//    - reservedCount: حُجز ولم يُحسم بعد
//    - consumedCount: طلبات مسلَّمة فعلاً (أساس تقارير الاستخدام والتكلفة)
// ============================================================================

function promoCounterPatch(
  data: Record<string, any>,
  change: { delta: number; discount: number; reserved: number; consumed: number },
) {
  const usage = Math.max(0, (Number(data.usageCount) || 0) + change.delta);
  const totalDiscount = Math.max(
    0,
    round2((Number(data.totalDiscount) || 0) + change.discount),
  );
  const reserved = Math.max(0, (Number(data.reservedCount) || 0) + change.reserved);
  const consumed = Math.max(0, (Number(data.consumedCount) || 0) + change.consumed);
  return { usageCount: usage, totalDiscount, reservedCount: reserved, consumedCount: consumed };
}

/**
 * ✅ إغلاق حجز كود الخصم بعد انتقال الحالة النهائي.
 *    idempotent: لا يعمل إلا إذا كان الحجز `reserved`، فلا يُعكس مرتين.
 */
async function finalizePromoRedemption(
  orderId: string,
  outcome: "released" | "consumed",
) {
  try {
    await db.runTransaction(async (t) => {
      const redemptionRef = db.doc(`promoRedemptions/${orderId}`);
      const redemptionSnap = await t.get(redemptionRef);
      if (!redemptionSnap.exists) return;
      const redemption = redemptionSnap.data()!;
      if (redemption.status !== "reserved") return;

      const code = String(redemption.code || "");
      const promoRef = db.doc(`promoCodes/${code}`);
      const promoSnap = await t.get(promoRef);
      const now = Timestamp.now();
      const discount = round2(Number(redemption.discount) || 0);

      if (promoSnap.exists) {
        if (outcome === "released") {
          const current = promoSnap.data() || {};
          const usedBy: string[] = Array.isArray(current.usedBy) ? current.usedBy : [];
          t.set(
            promoRef,
            {
              ...promoCounterPatch(current, {
                delta: -1,
                discount: -discount,
                reserved: -1,
                consumed: 0,
              }),
              usedBy: usedBy.filter((u) => u !== redemption.uid),
              lastReleasedAt: now,
            },
            { merge: true },
          );
        } else {
          const current = promoSnap.data() || {};
          t.set(
            promoRef,
            {
              ...promoCounterPatch(current, {
                delta: 0,
                discount: 0,
                reserved: -1,
                consumed: 1,
              }),
              lastConsumedAt: now,
            },
            { merge: true },
          );
        }
      }

      t.set(
        redemptionRef,
        {
          status: outcome,
          finalizedAt: now,
          // أثر مالي بلا PII إضافي
          code,
          discount,
        },
        { merge: true },
      );
    });
  } catch (e) {
    // لا نُفشل انتقال الحالة بسبب عدّاد — لكن نترك أثراً واضحاً للمراجعة
    console.warn(`[promo] فشل إغلاق حجز ${orderId} (${outcome}):`, e);
  }
}

const COMMISSION_MODES = [
  "status", "preview", "move", "resolve", "cleanup", "verify", "restore", "reset",
] as const;
type CommissionMode = (typeof COMMISSION_MODES)[number];

/** عدّ حالات السجلات عبر تجميع count() — بلا قراءة كل المستندات. */
async function readCommissionRecordCounts(): Promise<CommissionRecordCounts> {
  const states: CommissionRecordState[] = [
    "pending", "moved", "conflict", "invalid", "verified", "cleanup_failed", "completed",
  ];
  const results = await Promise.all(
    states.map((state) =>
      db
        .collection(COMMISSION_RECORDS_COLLECTION)
        .where("state", "==", state)
        .count()
        .get()
        .then((snap) => snap.data().count)
        .catch(() => 0),
    ),
  );
  const counts: CommissionRecordCounts = { ...EMPTY_RECORD_COUNTS };
  states.forEach((state, i) => {
    counts[state] = results[i];
  });
  return counts;
}

/**
 * ✅ ترحيل عمولات المطاعم — استدعاء واحد لكل صفحة (سجل واحد = معاملة واحدة).
 *    dryRun=true يبقى مدعوماً للتوافق ويُفسَّر كـ preview.
 */
export const migrateRestaurantCommissions = onCall<{
  mode?: CommissionMode;
  dryRun?: boolean;
  restart?: boolean;
  resolution?: "keepPrivate" | "keepPublic";
  confirmReset?: boolean;
  pageSize?: number;
}>(
  { ...appCheckOpts, region: "europe-west1", memory: "512MiB", timeoutSeconds: 300 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFullAdminRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "هذه العملية للإدارة فقط");
    }
    assertRateLimit(uid, "migrateRestaurantCommissions", 60, 60_000);
    await assertDurableRateLimit(uid, "migrateRestaurantCommissions", 60, 60_000);

    const requestedMode = request.data?.mode as CommissionMode | undefined;
    const mode: CommissionMode =
      requestedMode && COMMISSION_MODES.includes(requestedMode)
        ? requestedMode
        : request.data?.dryRun === true
          ? "preview"
          : "status";
    const pageSize = Math.min(
      COMMISSION_MAX_PAGE,
      Math.max(10, Math.floor(Number(request.data?.pageSize) || COMMISSION_DEFAULT_PAGE)),
    );

    let state = await loadCommissionState();
    const now = Timestamp.now();

    const summary = (extra: Record<string, unknown> = {}) => ({
      ok: true,
      mode,
      phase: state.phase,
      hasMore: false,
      needsMove: state.needsMove,
      needsCleanup: state.needsCleanup,
      conflicts: state.conflicts,
      invalid: state.invalid,
      noValue: state.noValue,
      clean: state.clean,
      scanned: state.scanned,
      moved: state.moved,
      cleaned: state.cleaned,
      restored: state.restored,
      resolvedConflicts: state.resolvedConflicts,
      moveProcessed: state.moveProcessed,
      cleanupProcessed: state.cleanupProcessed,
      records: state.records,
      verification: state.verification
        ? {
            at: state.verification.at.toMillis(),
            totalRestaurants: state.verification.totalRestaurants,
            publicFieldsRemaining: state.verification.publicFieldsRemaining,
            completedRecords: state.verification.completedRecords,
            mismatches: state.verification.mismatches,
            canComplete: state.verification.canComplete,
          }
        : null,
      resolution: state.resolution,
      previewToken: state.previewToken,
      previewAt: state.previewAt ? state.previewAt.toMillis() : null,
      startedAt: state.startedAt ? state.startedAt.toMillis() : null,
      completedAt: state.completedAt ? state.completedAt.toMillis() : null,
      issues: state.issues,
      issuesTruncated: state.issuesTruncated,
      errors: state.errors.slice(-50),
      legacyFallbackActive: state.phase !== "completed",
      ...extra,
    });

    // حالات القراءة فقط لا تحتاج قفلاً
    if (mode === "status") {
      const records = await readCommissionRecordCounts();
      state = { ...state, records };
      return summary({ records });
    }

    if (mode === "reset") {
      if (request.data?.confirmReset !== true) {
        throw new HttpsError("invalid-argument", "إعادة الضبط تحتاج confirmReset=true");
      }
      // ✅ لا يعيد أي قيمة عامة ولا يحذف السجلات — يصفّر مسار الترحيل فقط،
      //    لكن يمنع ذلك بعد الاكتمال إلا لو أُريد إعادة فحص كامل.
      const fresh = emptyCommissionState();
      await saveCommissionState({
        ...fresh,
        history: [...(state.history || []), { action: "reset", by: uid, at: now }].slice(-30),
      });
      return { ...summary(), phase: "idle" as CommissionPhase, reset: true };
    }

    const lockOwner = `${uid}:${crypto.randomUUID()}`;
    await acquireCommissionLock(lockOwner);

    try {
      if (mode === "preview") {
        if (state.phase === "moving" || state.phase === "cleaning") {
          throw new HttpsError(
            "failed-precondition",
            "الترحيل بدأ بالفعل — أكمل المراحل أو أعد الضبط قبل فحص جديد",
          );
        }
        const restart = request.data?.restart === true || state.phase === "idle";
        const cursor = restart ? null : state.previewCursor;
        const page = await scanCommissionPage(cursor, pageSize);
        const base = restart ? EMPTY_COMMISSION_COUNTS : {
          scan: state.scanned,
          move: state.needsMove,
          cleanup: state.needsCleanup,
          conflict: state.conflicts,
          invalid: state.invalid,
          noValue: state.noValue,
          clean: state.clean,
        };
        const totals = addCounts(base, page.counts);
        const mergedIssues = capIssues([
          ...(restart ? [] : state.issues),
          ...issuesFromEntries(page.entries),
        ]);
        const hasMore = page.hasMore;
        await saveCommissionState({
          phase: hasMore ? "previewing" : "previewed",
          previewCursor: hasMore ? page.nextCursor : null,
          scanned: totals.scan,
          needsMove: totals.move,
          needsCleanup: totals.cleanup,
          conflicts: totals.conflict,
          invalid: totals.invalid,
          noValue: totals.noValue,
          clean: totals.clean,
          issues: mergedIssues.issues,
          issuesTruncated: mergedIssues.truncated,
          errors: [],
          previewToken: hasMore
            ? null
            : crypto
                .createHash("sha256")
                .update(`${totals.scan}:${totals.move}:${totals.cleanup}:${totals.conflict}:${totals.invalid}:${now.toMillis()}`)
                .digest("hex")
                .slice(0, 24),
          previewAt: hasMore ? null : now,
          startedAt: state.startedAt || now,
          ...(restart
            ? {
                moveCursor: null,
                cleanupCursor: null,
                restoreCursor: null,
                moveProcessed: 0,
                cleanupProcessed: 0,
                moved: 0,
                cleaned: 0,
                resolution: null,
                resolvedConflicts: 0,
                verification: null,
              }
            : {}),
          history: [
            ...(state.history || []),
            { action: restart ? "preview_start" : "preview_page", by: uid, at: now },
          ].slice(-30),
        });
        return summary({
          hasMore,
          phase: hasMore ? "previewing" : "previewed",
          scanned: totals.scan,
          needsMove: totals.move,
          needsCleanup: totals.cleanup,
          conflicts: totals.conflict,
          invalid: totals.invalid,
          noValue: totals.noValue,
          clean: totals.clean,
          previewToken: hasMore ? null : "issued",
          previewAt: hasMore ? null : now.toMillis(),
          issues: mergedIssues.issues,
          issuesTruncated: mergedIssues.truncated,
        });
      }

      if (mode === "resolve") {
        const resolution = request.data?.resolution;
        if (resolution !== "keepPrivate" && resolution !== "keepPublic") {
          throw new HttpsError("invalid-argument", "حدد طريقة حل التعارض: keepPrivate أو keepPublic");
        }
        if (!["previewed", "moved", "cleaning"].includes(state.phase)) {
          throw new HttpsError("failed-precondition", "لا يوجد فحص أولي/ترحيل لحل تعارضاته");
        }
        await saveCommissionState({
          resolution,
          history: [...(state.history || []), { action: `resolve:${resolution}`, by: uid, at: now }].slice(-30),
        });
        return summary({ resolution });
      }

      if (mode === "move") {
        if (state.phase === "idle" || state.phase === "previewing") {
          throw new HttpsError("failed-precondition", "شغّل الفحص الأولي (Dry Run) كاملاً قبل الترحيل");
        }
        if (!state.previewToken) {
          throw new HttpsError("failed-precondition", "الفحص الأولي غير مكتمل — أعد تشغيله");
        }
        if (state.phase === "completed") {
          throw new HttpsError("failed-precondition", "الترحيل مكتمل ومتحقق منه بالفعل");
        }

        const page = await scanCommissionPage(state.moveCursor, pageSize);
        const outcomes: CommissionRecordState[] = [];
        const pageErrors: CommissionIssue[] = [];

        for (const entry of page.entries) {
          try {
            const result = await moveOneCommission(entry, state.previewToken || "move");
            outcomes.push(result.state);
            if (result.error) {
              pageErrors.push({
                restaurantId: entry.restaurantId,
                kind: result.state === "invalid" ? "invalid" : "error",
                publicValue: entry.publicValue,
                privateValue: result.privateValue,
                message: result.error,
                at: now,
              });
            }
          } catch (e: any) {
            // ✅ فشل سجل واحد لا يوقف الصفحة ولا يفقد غيره
            outcomes.push("pending");
            pageErrors.push({
              restaurantId: entry.restaurantId,
              kind: "error",
              message: String(e?.message || e).slice(0, 200),
              at: now,
            });
            await saveCommissionRecord(entry.restaurantId, {
              state: "pending",
              lastError: String(e?.message || e).slice(0, 200),
              attempts: 1,
            }).catch(() => undefined);
          }
        }

        // ✅ تحقق مستقل بعد الكتابة: نعيد قراءة القيم الخاصة ونتأكد من مطابقتها
        const movedIds = page.entries
          .filter((_, i) => outcomes[i] === "moved")
          .map((e) => e.restaurantId);
        let verifiedNow = 0;
        let failedVerify = 0;
        if (movedIds.length > 0) {
          const snaps = await db.getAll(...movedIds.map((id) => db.doc(`restaurantSettings/${id}`)));
          const records = await db.getAll(...movedIds.map((id) => commissionRecordRef(id)));
          for (let i = 0; i < movedIds.length; i += 1) {
            const written = normalizeCommissionPercent(snaps[i].data()?.commissionPercent);
            const expected = normalizeCommissionPercent(records[i].data()?.publicValue);
            if (written !== null && expected !== null && Math.abs(written - expected) <= COMMISSION_EPS) {
              verifiedNow += 1;
              await saveCommissionRecord(movedIds[i], {
                state: "verified",
                privateValue: written,
                verifiedAt: Timestamp.now(),
                lastError: null,
              });
            } else {
              failedVerify += 1;
              await saveCommissionRecord(movedIds[i], {
                state: "cleanup_failed",
                privateValue: written,
                lastError: "post_write_verification_failed",
              });
              pageErrors.push({
                restaurantId: movedIds[i],
                kind: "cleanup_failed",
                publicValue: expected,
                privateValue: written,
                message: "post_write_verification_failed",
                at: now,
              });
            }
          }
        }

        const hasMore = page.hasMore;
        const issues = capIssues([...state.issues, ...issuesFromEntries(page.entries)]);
        await saveCommissionState({
          phase: hasMore ? "moving" : "moved",
          moveCursor: hasMore ? page.nextCursor : null,
          moveProcessed: state.moveProcessed + page.counts.scan,
          moved: state.moved + outcomes.filter((o) => o === "moved" || o === "verified").length,
          needsMove: Math.max(0, state.needsMove - outcomes.filter((o) => o === "moved" || o === "verified").length),
          cleanupCursor: null,
          cleanupProcessed: 0,
          cleaned: 0,
          issues: issues.issues,
          issuesTruncated: issues.truncated,
          errors: [...state.errors, ...pageErrors].slice(-200),
          history: [...(state.history || []), { action: "move_page", by: uid, at: now }].slice(-30),
        });
        return summary({
          hasMore,
          phase: hasMore ? "moving" : "moved",
          moved: state.moved + outcomes.filter((o) => o === "moved" || o === "verified").length,
          moveProcessed: state.moveProcessed + page.counts.scan,
          pageProcessed: page.counts.scan,
          pageMoved: outcomes.filter((o) => o === "moved").length,
          pageVerified: verifiedNow,
          pageVerifyFailed: failedVerify,
          pageErrors,
        });
      }

      if (mode === "cleanup") {
        if (state.phase !== "moved" && state.phase !== "cleaning") {
          throw new HttpsError("failed-precondition", "أكمل مرحلة نقل العمولات قبل التنظيف");
        }
        if (state.conflicts > 0 && !state.resolution) {
          throw new HttpsError(
            "failed-precondition",
            `توجد ${state.conflicts} حالة تعارض عمولة — احسم طريقة الحل أولاً`,
          );
        }
        if (state.invalid > 0) {
          throw new HttpsError(
            "failed-precondition",
            `توجد ${state.invalid} قيمة عمولة عامة غير صالحة — صحّحها من تبويب المطاعم أولاً`,
          );
        }

        const page = await scanCommissionPage(state.cleanupCursor, pageSize);
        let completedNow = 0;
        let conflictNow = 0;
        let failedNow = 0;
        const pageErrors: CommissionIssue[] = [];

        for (const entry of page.entries) {
          if (entry.kind === "noValue" || entry.kind === "invalid") continue;
          try {
            const result = await cleanupOneCommission(
              entry,
              state.resolution,
              state.previewToken || "cleanup",
            );
            if (result.state === "completed") completedNow += 1;
            else if (result.state === "conflict") conflictNow += 1;
            else {
              failedNow += 1;
              pageErrors.push({
                restaurantId: entry.restaurantId,
                kind: "cleanup_failed",
                publicValue: entry.publicValue,
                privateValue: entry.privateValue,
                message: result.error,
                at: now,
              });
            }
          } catch (e: any) {
            failedNow += 1;
            pageErrors.push({
              restaurantId: entry.restaurantId,
              kind: "error",
              message: String(e?.message || e).slice(0, 200),
              at: now,
            });
            await saveCommissionRecord(entry.restaurantId, {
              state: "cleanup_failed",
              lastError: String(e?.message || e).slice(0, 200),
            }).catch(() => undefined);
          }
        }

        const hasMore = page.hasMore;
        await saveCommissionState({
          phase: hasMore ? "cleaning" : "moved",
          cleanupCursor: hasMore ? page.nextCursor : null,
          cleanupProcessed: state.cleanupProcessed + page.counts.scan,
          cleaned: state.cleaned + completedNow,
          needsCleanup: Math.max(0, state.needsCleanup - completedNow),
          resolvedConflicts:
            state.resolution === "keepPrivate"
              ? Math.min(state.conflicts, state.resolvedConflicts + completedNow)
              : Math.min(state.conflicts, state.resolvedConflicts + completedNow),
          errors: [...state.errors, ...pageErrors].slice(-200),
          history: [...(state.history || []), { action: "cleanup_page", by: uid, at: now }].slice(-30),
        });
        return summary({
          hasMore,
          phase: hasMore ? "cleaning" : "moved",
          cleaned: state.cleaned + completedNow,
          cleanupProcessed: state.cleanupProcessed + page.counts.scan,
          pageProcessed: page.counts.scan,
          pageCleaned: completedNow,
          pageConflicts: conflictNow,
          pageFailed: failedNow,
          pageErrors,
        });
      }

      if (mode === "restore") {
        // ✅ استرجاع آمن بعد الاكتمال: يعيد القيم الخاصة المفقودة من السجل
        let cursor = state.restoreCursor;
        let scanned = 0;
        let restored = 0;
        let stillBad = 0;
        let hasMore = true;
        const chunkSize = 50;
        while (scanned < pageSize) {
          const limitNow = Math.min(chunkSize, pageSize - scanned);
          let q = db
            .collection(COMMISSION_RECORDS_COLLECTION)
            .where("state", "in", ["completed", "cleanup_failed"])
            .orderBy("__name__")
            .limit(limitNow);
          if (cursor) q = q.startAfter(db.doc(`${COMMISSION_RECORDS_COLLECTION}/${cursor}`));
          const snap = await q.get();
          if (snap.empty) {
            hasMore = false;
            cursor = null;
            break;
          }
          for (const recordDoc of snap.docs) {
            scanned += 1;
            const result = await restoreOneCommission(recordDoc.id, state.previewToken || "restore");
            if (result.restored) restored += 1;
            else if (result.state === "cleanup_failed") stillBad += 1;
          }
          cursor = snap.docs[snap.docs.length - 1].id;
          if (snap.size < limitNow) {
            hasMore = false;
            cursor = null;
            break;
          }
        }
        return summary({
          hasMore,
          phase: state.phase === "completed" ? "completed" : "restoring",
          restored: state.restored + restored,
          pageProcessed: scanned,
          pageRestored: restored,
          pageFailed: stillBad,
        });
      }

      if (mode === "verify") {
        if (state.phase === "completed") {
          const records = await readCommissionRecordCounts();
          return summary({ canComplete: true, verified: true, records });
        }
        if (!["moved", "cleaning", "restoring"].includes(state.phase)) {
          throw new HttpsError("failed-precondition", "أكمل مرحلة النقل والتنظيف قبل التحقق النهائي");
        }

        // ✅ فحص كامل بكل الصفحات (قراءة فقط) + مقارنة الأعداد والقيم
        let cursor: string | null = null;
        let hasMore = true;
        const totals: CommissionCounts = { ...EMPTY_COMMISSION_COUNTS };
        const remainingIssues: CommissionIssue[] = [];
        let publicFieldsRemaining = 0;
        let mismatches = 0;
        let recordWrites = 0;
        while (hasMore) {
          const page: Awaited<ReturnType<typeof scanCommissionPage>> = await scanCommissionPage(
            cursor,
            COMMISSION_MAX_PAGE,
          );
          totals.scan += page.counts.scan;
          totals.move += page.counts.move;
          totals.cleanup += page.counts.cleanup;
          totals.conflict += page.counts.conflict;
          totals.invalid += page.counts.invalid;
          totals.noValue += page.counts.noValue;
          totals.clean += page.counts.clean;
          publicFieldsRemaining +=
            page.counts.move + page.counts.cleanup + page.counts.conflict + page.counts.invalid;
          mismatches += page.counts.conflict;
          remainingIssues.push(...issuesFromEntries(page.entries));
          // تحديث سجلات الحالات غير المكتملة فقط (توفيراً للكتابات)
          for (const entry of page.entries) {
            if (entry.kind === "conflict" || entry.kind === "invalid" || entry.kind === "move") {
              await saveCommissionRecord(entry.restaurantId, {
                state: entry.kind === "conflict" ? "conflict" : entry.kind === "invalid" ? "invalid" : "pending",
                publicValue: entry.publicValue,
                privateValue: entry.privateValue,
              });
              recordWrites += 1;
            }
          }
          hasMore = page.hasMore;
          cursor = page.nextCursor;
        }

        const records = await readCommissionRecordCounts();
        const blocking =
          totals.move + totals.cleanup + totals.conflict + totals.invalid + records.cleanup_failed;
        const canComplete = blocking === 0 && records.pending === 0;
        const verification = {
          at: now,
          totalRestaurants: totals.scan,
          publicFieldsRemaining,
          completedRecords: records.completed,
          mismatches,
          canComplete,
        };
        await saveCommissionState({
          scanned: totals.scan,
          needsMove: totals.move,
          needsCleanup: totals.cleanup,
          conflicts: totals.conflict,
          invalid: totals.invalid,
          noValue: totals.noValue,
          clean: totals.clean,
          issues: capIssues(remainingIssues).issues,
          issuesTruncated: capIssues(remainingIssues).truncated,
          records,
          verification,
          phase: canComplete ? "completed" : state.phase,
          completedAt: canComplete ? now : null,
          history: [
            ...(state.history || []),
            { action: canComplete ? "verify_completed" : "verify_blocked", by: uid, at: now },
          ].slice(-30),
        });
        return summary({
          records,
          verification: {
            at: now.toMillis(),
            totalRestaurants: totals.scan,
            publicFieldsRemaining,
            completedRecords: records.completed,
            mismatches,
            canComplete,
          },
          canComplete,
          verified: canComplete,
          blocking,
          recordWrites,
          remainingIssues: capIssues(remainingIssues).issues,
        });
      }

      throw new HttpsError("invalid-argument", "وضع ترحيل غير معروف");
    } catch (e: any) {
      if (e instanceof HttpsError) throw e;
      console.error("[commission] page failed:", e);
      await saveCommissionState({
        errors: [
          ...state.errors,
          { restaurantId: "-", kind: "error", message: String(e?.message || e).slice(0, 300), at: now },
        ].slice(-200),
      });
      throw new HttpsError(
        "internal",
        "فشلت هذه الصفحة — أعد المحاولة من نفس النقطة (لن تتكرر أي عملية)",
      );
    } finally {
      await releaseCommissionLock();
    }
  },
);

// ============================================================================
// ✅ تحرير الطلبات المجدولة: Scheduled → Pending في وقت التحضير المناسب.
//    يعمل كل 5 دقائق؛ كل طلب داخل معاملة مستقلة حتى لا يُفشل طلب واحد الباقي.
// ============================================================================
export const releaseScheduledOrders = onSchedule(
  {
    schedule: "every 5 minutes",
    region: "europe-west1",
    memory: "256MiB",
    timeoutSeconds: 120,
  },
  async () => {
    const nowMs = Date.now();
    // ✅ لا سقف 50 صلباً: نقرأ الصفحات حتى نهاية الطلبات المستحقة أو انتهاء
    //    الميزانية الزمنية، وإلا تأخرت الطلبات المجدولة عند الذروة.
    const deadline = nowMs + 100_000;
    const dueDocs: any[] = [];
    let cursor: any = null;
    for (;;) {
      let q = db.collection("orders")
        .where("status", "==", "Scheduled")
        .where("scheduledReleaseAt", "<=", Date.now())
        .orderBy("scheduledReleaseAt", "asc")
        .limit(100);
      if (cursor) q = q.startAfter(cursor);
      const snap = await q.get();
      dueDocs.push(...snap.docs);
      if (snap.size < 100) break;
      cursor = snap.docs[snap.size - 1];
      if (Date.now() > deadline || dueDocs.length >= 1000) break;
    }
    if (dueDocs.length === 0) return;

    let released = 0;
    let skippedClosed = 0;
    for (const docSnap of dueDocs) {
      if (Date.now() > deadline) break;
      const orderId = docSnap.id;
      const outcome = await db.runTransaction(async (t) => {
        const orderRef = db.doc(`orders/${orderId}`);
        const snap = await t.get(orderRef);
        if (!snap.exists) return null;
        const order = snap.data()!;
        if (order.status !== "Scheduled") return null;
        const now = Timestamp.now();
        const preferred = typeof order.preferredCourierId === "string"
          ? order.preferredCourierId
          : null;
        t.update(orderRef, {
          status: "Pending",
          scheduledReleasedAt: now,
          updatedAt: now,
          statusHistory: FieldValue.arrayUnion({
            status: "Pending",
            at: now,
            by: "system",
            role: "scheduler",
            reason: "scheduled_release",
          }),
          ...(preferred
            ? {
                courierInviteStatus: "pending",
                courierInviteExpiresAt: new Timestamp(now.seconds + 300, 0),
              }
            : {}),
        });
        if (preferred) {
          t.set(
            db.doc(`orderBoard/${orderId}`),
            orderBoardPayload(orderId, order, "Pending", false, preferred, now),
          );
        }
        return { order, preferred };
      });
      if (!outcome) continue;
      released++;

      const { order, preferred } = outcome;
      try {
        const restSnap = await db.doc(`restaurants/${order.restaurantId}`).get();
        const restData = restSnap.data() || {};
        const ownerId = restData.ownerId;

        // ✅ المطعم قد يكون أغلق أو غيّر ساعات عمله بعد إنشاء الطلب المجدول.
        //    لا نُسقط الطلب ولا نُلغيه من تلقاء أنفسنا: نحرّره مع علامة
        //    واضحة + إشعار لصاحب المطعم والإدارة ليقررا (إلغاء/تأجيل).
        const closedNow =
          restData.active === false ||
          restData.acceptingOrders === false ||
          !isWithinOpeningHours(restData.openingHours, new Date());
        if (closedNow) {
          skippedClosed += 1;
          const nowTs = Timestamp.now();
          await db.doc(`orders/${orderId}`).set(
            {
              restaurantClosedAtRelease: true,
              restaurantClosedAtReleaseMessage:
                "المطعم مغلق/لا يستقبل طلبات وقت تحرير الطلب المجدول — يحتاج قراراً (تأجيل أو إلغاء).",
              updatedAt: nowTs,
            },
            { merge: true },
          );
          await notifyOnce(
            `${orderId}_scheduled_closed_notice`,
            ownerId || "admin",
            "طلب مجدول والمطعم مغلق ⚠️",
            `تحرير الطلب المجدول تم بينما المطعم لا يستقبل طلبات. راجع الطلب وقرر التأجيل أو الإلغاء.`,
            "scheduled_order_closed",
            orderId,
            { title: "طلب مجدول ⚠️", body: "المطعم مغلق — راجع الطلب المجدول.", data: { url: "/vendor" } },
          );
          const admins = await db
            .collection("users")
            .where("role", "in", ["admin", "super_admin"])
            .limit(10)
            .get();
          await Promise.all(
            admins.docs.map((a) =>
              notifyOnce(
                `${orderId}_scheduled_closed_admin_${a.id}`,
                a.id,
                "طلب مجدول حُرِّر والمطعم مغلق",
                `الطلب ${orderId.slice(-6)} من ${order.restaurantName || "مطعم"} حُرِّر خارج ساعات العمل.`,
                "scheduled_order_closed",
                orderId,
                { title: "طلب مجدول ⚠️", body: "راجع الطلبات المجدولة المحررة.", data: { url: "/admin" } },
              ),
            ),
          );
        }
        if (ownerId) {
          await notifyOnce(
            `${orderId}_scheduled_release_restaurant`,
            ownerId,
            "طلب مجدول حان وقته 🛎️",
            `الطلب المجدول من ${order.customerName || "زبون"} جاهز للقبول الآن.`,
            "scheduled_order_released",
            orderId,
            { title: "طلب مجدول 🛎️", body: "حان وقت تجهيز الطلب — افتح لوحة المطعم.", data: { url: "/vendor" } },
          );
        }
        if (preferred) {
          await notifyOnce(
            `${orderId}_scheduled_release_courier`,
            preferred,
            "طلب مجدول من زبونك",
            "حان وقت تجهيز الطلب المجدول — لديك 5 دقائق لقبول الدعوة.",
            "scheduled_courier_invite",
            orderId,
            { title: "طلب مجدول 🚀", body: "افتح لوحة المندوب لقبول الطلب.", data: { url: "/driver" } },
          );
        }
      } catch (e) {
        console.warn(`[scheduled] notification failed for ${orderId}`, e);
      }
    }
    console.log(
      `[scheduled] released ${released}/${dueDocs.length} (مطاعم مغلقة: ${skippedClosed})`,
    );
  },
);

// ============================================================================
// ✅ مركز الدعم والشكاوى — تذاكر حقيقية (قراءة فقط للعميل عبر القواعد،
//    وكل كتابة تمر من هذه الدوال). لا رسائل من المتصفح مباشرة.
// ============================================================================

const SUPPORT_CATEGORIES = ["order", "payment", "account", "restaurant", "other"];
const SUPPORT_OPEN_STATUSES = ["open", "in_progress"];
const SUPPORT_ALL_STATUSES = ["open", "in_progress", "resolved", "closed"];

async function notifyAdminsAboutSupport(
  ticketId: string,
  eventSuffix: string,
  title: string,
  body: string,
) {
  try {
    const admins = await db
      .collection("users")
      .where("role", "in", ["admin", "super_admin", "support"])
      .limit(20)
      .get();
    await Promise.all(
      admins.docs.map((adminDoc) =>
        notifyOnce(
          `support_${ticketId}_${eventSuffix}_${adminDoc.id}`,
          adminDoc.id,
          title,
          body,
          "support_ticket",
          ticketId,
          { title, body, data: { url: "/admin", tag: `support-${ticketId}` } },
        ),
      ),
    );
  } catch (e) {
    console.warn("فشل إشعار إدارة الدعم:", e);
  }
}

export const createSupportTicket = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "createSupportTicket", 5, 10 * 60_000);

    const data = request.data || {};
    const category = typeof data.category === "string" ? data.category : "other";
    if (!SUPPORT_CATEGORIES.includes(category)) {
      throw new HttpsError("invalid-argument", "تصنيف التذكرة غير صالح");
    }
    const subject = typeof data.subject === "string" ? data.subject.trim().slice(0, 120) : "";
    const message = typeof data.message === "string" ? data.message.trim().slice(0, 2000) : "";
    const orderId = typeof data.orderId === "string" && data.orderId ? data.orderId : null;
    if (subject.length < 3) throw new HttpsError("invalid-argument", "اكتب عنواناً واضحاً للمشكلة");
    if (message.length < 5) throw new HttpsError("invalid-argument", "اكتب تفاصيل المشكلة");

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!userSnap.exists) throw new HttpsError("not-found", "المستخدم غير موجود");
    const userData = userSnap.data()!;

    if (orderId) {
      const orderSnap = await db.doc(`orders/${orderId}`).get();
      if (!orderSnap.exists || orderSnap.data()?.userId !== uid) {
        throw new HttpsError("permission-denied", "لا يمكنك ربط تذكرة بطلب لا يخصك");
      }
    }

    const now = Timestamp.now();
    const ticketRef = db.collection("supportTickets").doc();
    const messageRef = ticketRef.collection("messages").doc();
    const ticket = {
      ticketId: ticketRef.id,
      userId: uid,
      userName: userData.displayName || userData.email || "زبون",
      userRole: userData.role || "customer",
      orderId,
      category,
      subject,
      status: "open",
      priority: category === "payment" || category === "order" ? "high" : "normal",
      lastMessage: message.slice(0, 160),
      lastMessageAt: now,
      lastMessageByRole: userData.role || "customer",
      unreadForAdmin: 1,
      unreadForCustomer: 0,
      createdAt: now,
      updatedAt: now,
    };

    const batch = db.batch();
    batch.set(ticketRef, ticket);
    batch.set(messageRef, {
      ticketId: ticketRef.id,
      senderId: uid,
      senderRole: userData.role || "customer",
      senderName: userData.displayName || "زبون",
      body: message,
      createdAt: now,
    });
    await batch.commit();

    await notifyAdminsAboutSupport(
      ticketRef.id,
      "created",
      "تذكرة دعم جديدة 🎫",
      `${ticket.userName}: ${subject}`,
    );

    return { ok: true, ticketId: ticketRef.id };
  },
);

export const replySupportTicket = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "replySupportTicket", 30, 60_000);

    const data = request.data || {};
    const ticketId = typeof data.ticketId === "string" ? data.ticketId : "";
    const body = typeof data.message === "string" ? data.message.trim().slice(0, 2000) : "";
    if (!ticketId) throw new HttpsError("invalid-argument", "معرّف التذكرة مطلوب");
    if (body.length < 1) throw new HttpsError("invalid-argument", "اكتب رسالة");

    const userSnap = await db.doc(`users/${uid}`).get();
    const userData = userSnap.data() || {};
    const isAdminReply = isSupportRole(userData.role);
    const ticketRef = db.doc(`supportTickets/${ticketId}`);
    const ticketSnap = await ticketRef.get();
    if (!ticketSnap.exists) throw new HttpsError("not-found", "التذكرة غير موجودة");
    const ticket = ticketSnap.data()!;
    if (!isAdminReply && ticket.userId !== uid) {
      throw new HttpsError("permission-denied", "ليست تذكرتك");
    }

    const now = Timestamp.now();
    const messageRef = ticketRef.collection("messages").doc();
    const update: Record<string, any> = {
      lastMessage: body.slice(0, 160),
      lastMessageAt: now,
      lastMessageByRole: userData.role || "customer",
      updatedAt: now,
    };
    if (isAdminReply) {
      update.unreadForCustomer = FieldValue.increment(1);
      update.unreadForAdmin = 0;
      if (ticket.status === "open") update.status = "in_progress";
    } else {
      update.unreadForAdmin = FieldValue.increment(1);
      update.unreadForCustomer = 0;
      if (!SUPPORT_OPEN_STATUSES.includes(ticket.status)) update.status = "open";
    }

    const batch = db.batch();
    batch.set(messageRef, {
      ticketId,
      senderId: uid,
      senderRole: userData.role || "customer",
      senderName: userData.displayName || (isAdminReply ? "الدعم" : "زبون"),
      body,
      createdAt: now,
    });
    batch.update(ticketRef, update);
    await batch.commit();

    if (isAdminReply) {
      await notifyOnce(
        `support_${ticketId}_${messageRef.id}_customer`,
        ticket.userId,
        "رد جديد من الدعم 💬",
        body.slice(0, 120),
        "support_reply",
        ticketId,
        {
          title: "رد جديد من الدعم 💬",
          body: body.slice(0, 120),
          data: { url: "/support", tag: `support-${ticketId}` },
        },
      );
    } else {
      await notifyAdminsAboutSupport(
        ticketId,
        `${messageRef.id}_reply`,
        "رسالة جديدة في تذكرة دعم 💬",
        `${ticket.subject}: ${body.slice(0, 100)}`,
      );
    }

    return { ok: true, messageId: messageRef.id };
  },
);

export const updateSupportTicketStatus = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "updateSupportTicketStatus", 30, 60_000);

    const data = request.data || {};
    const ticketId = typeof data.ticketId === "string" ? data.ticketId : "";
    const status = typeof data.status === "string" ? data.status : "";
    if (!ticketId || !SUPPORT_ALL_STATUSES.includes(status)) {
      throw new HttpsError("invalid-argument", "بيانات الحالة غير صالحة");
    }

    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isSupportRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "الدعم أو الإدارة فقط");
    }

    const ticketRef = db.doc(`supportTickets/${ticketId}`);
    const ticketSnap = await ticketRef.get();
    if (!ticketSnap.exists) throw new HttpsError("not-found", "التذكرة غير موجودة");
    const ticket = ticketSnap.data()!;
    if (ticket.status === status) return { ok: true, duplicate: true };

    const now = Timestamp.now();
    const statusLabelsAr: Record<string, string> = {
      open: "مفتوحة",
      in_progress: "قيد المعالجة",
      resolved: "تم الحل",
      closed: "مغلقة",
    };
    const messageRef = ticketRef.collection("messages").doc();
    const batch = db.batch();
    batch.update(ticketRef, {
      status,
      updatedAt: now,
      lastMessage: `تم تغيير حالة التذكرة إلى: ${statusLabelsAr[status]}`,
      lastMessageAt: now,
      lastMessageByRole: "system",
      unreadForCustomer: FieldValue.increment(1),
    });
    batch.set(messageRef, {
      ticketId,
      senderId: "system",
      senderRole: "system",
      senderName: "النظام",
      body: `تم تغيير حالة التذكرة إلى: ${statusLabelsAr[status]}`,
      createdAt: now,
    });
    await batch.commit();

    await notifyOnce(
      `support_${ticketId}_status_${status}`,
      ticket.userId,
      "تحديث على تذكرة الدعم 🎫",
      `حالة تذكرتك «${ticket.subject}» أصبحت: ${statusLabelsAr[status]}`,
      "support_status",
      ticketId,
      {
        title: "تحديث على تذكرة الدعم 🎫",
        body: `حالة تذكرتك أصبحت: ${statusLabelsAr[status]}`,
        data: { url: "/support", tag: `support-${ticketId}` },
      },
    );

    return { ok: true };
  },
);


// ============================================================================
// ✅ إعدادات المنصة العامة — الإدارة الكاملة فقط. القراءة العامة للجميع
//    لأنها تحتوي شعار الصيانة/الدعم، بينما platformSettings/finance تبقى خاصة.
// ============================================================================
export const updatePlatformSettings = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "updatePlatformSettings", 20, 60_000);
    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFullAdminRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "الإدارة الكاملة فقط");
    }

    const data = request.data || {};
    const update: Record<string, any> = {};
    if (typeof data.maintenanceMode === "boolean") update.maintenanceMode = data.maintenanceMode;
    if (typeof data.allowNewOrders === "boolean") update.allowNewOrders = data.allowNewOrders;
    if (typeof data.maintenanceMessage === "string") {
      update.maintenanceMessage = data.maintenanceMessage.trim().slice(0, 300);
    }
    if (typeof data.supportPhone === "string") {
      update.supportPhone = data.supportPhone.trim().slice(0, 30);
    }
    if (typeof data.supportWhatsapp === "string") {
      update.supportWhatsapp = data.supportWhatsapp.trim().slice(0, 30);
    }
    if (Object.keys(update).length === 0) {
      throw new HttpsError("invalid-argument", "لا توجد إعدادات صالحة");
    }
    update.updatedAt = Timestamp.now();
    update.updatedBy = uid;
    await db.doc("platformSettings/general").set(update, { merge: true });
    return { ok: true };
  },
);
