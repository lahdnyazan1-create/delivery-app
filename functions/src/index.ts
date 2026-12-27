import { onCall, HttpsError } from "firebase-functions/v2/https";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { getAuth } from "firebase-admin/auth";
import * as crypto from "crypto";
import { isFinanceRole, isFullAdminRole, isSupportRole } from "./permissions";

initializeApp();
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
    if (!snap.exists) {
      await ref.set({
        userId,
        title,
        body,
        type,
        orderId,
        createdAt: Timestamp.now(),
        read: false,
      });
      if (push) await sendPushToUser(userId, push.title, push.body, push.data);
    }
  } catch (e) {
    // الإشعار ليس جزءاً من المعاملة المالية — فشله لا يلغي العملية
    console.warn(`[notify] فشل إشعار ${notificationId}:`, e);
  }
}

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

export const placeOrder = onCall<PlaceOrderInput>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "placeOrder", 8, 60_000);

    const { restaurantId, items, promoCode, idempotencyKey, zoneId, deliveryAddressDetails, orderNotes, referralCode, scheduledFor } = request.data || {};
    if (typeof restaurantId !== "string" || !restaurantId
        || typeof zoneId !== "string" || !zoneId
        || !Array.isArray(items) || items.length === 0) {
      throw new HttpsError("invalid-argument", "بيانات الطلب غير مكتملة");
    }
    if (items.length > MAX_ITEMS_PER_ORDER) {
      throw new HttpsError("invalid-argument", `الحد الأقصى ${MAX_ITEMS_PER_ORDER} بنداً في الطلب`);
    }
    if (typeof deliveryAddressDetails !== "string"
        || deliveryAddressDetails.trim().length < 3
        || deliveryAddressDetails.length > MAX_TEXT) {
      throw new HttpsError("invalid-argument", "تفاصيل العنوان مطلوبة (3-500 حرف)");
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

      const zoneRef = db.doc(`zones/${zoneId}`);
      const zoneSnap = await t.get(zoneRef);
      if (!zoneSnap.exists || zoneSnap.data()?.active !== true) throw new HttpsError("failed-precondition", "منطقة التوصيل غير متاحة");
      const zone = zoneSnap.data()!;

      // ✅ ربط اختياري بين المنطقة والمطاعم: إن ضُبطت restaurantIds على
      //    المنطقة فلا يُقبل الطلب من مطعم خارجها. الحقل الغائب = كل المطاعم.
      if (Array.isArray(zone.restaurantIds) && zone.restaurantIds.length > 0
          && !zone.restaurantIds.includes(restaurantId)) {
        throw new HttpsError("failed-precondition", "هذا المطعم لا يوصّل إلى المنطقة المختارة");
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
          isFirstOrder: priorOrderSnap.empty,
        });
        discount = promoResult.discount;
        validatedPromoCode = normalizedPromo;
      }

      // ✅ رسم توصيل غير سالب + حد أدنى اختياري للمنطقة
      const deliveryFee = Math.max(0, Number(zone.deliveryFee) || 0);
      const minOrder = Math.max(0, Number(zone.minOrder) || 0);
      if (minOrder > 0 && subtotal < minOrder) {
        throw new HttpsError(
          "failed-precondition",
          `الحد الأدنى للطلب في ${zone.name} هو ${minOrder}`,
        );
      }
      const total = Math.max(0, subtotal - discount) + deliveryFee;
      const orderRef = db.collection("orders").doc();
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
        zoneName: zone.name || null,
        paymentStatus: "unpaid", // ✅ لا يصبح مدفوعاً إلا بتحصيل فعلي عند التسليم
        statusHistory: [{ status: orderStatus, at: now, by: uid, role: "customer" }],
        // ✅ التسجيل الجديد بالبريد: الهاتف يُدخل يدوياً وقد يغيب أو يتأخر
        //    على الحسابات القديمة — الاسم يسقط للبريد ثم للهاتف كخيار أخير
        customerName: userData.displayName || userData.email || userData.phone || "زبون",
        customerPhone: userData.phone || "",
        etaMinutes: restaurant.etaMinutes || 25,
        deliveryAddress: userData.address || deliveryAddressDetails, deliveryAddressDetails, zoneId, userId: uid,
        orderNotes: (typeof orderNotes === "string" ? orderNotes.trim() : "").slice(0, 500), // ✅ ملاحظات العميل (حتى 500 حرف)
        paymentMethod: "CASH", // ✅ ثابت: الدفع عند الاستلام فقط
        customerLat: isValidCoordinate(customerLat, customerLng) ? customerLat : null, // ✅ إحداثيات GPS
        customerLng: isValidCoordinate(customerLat, customerLng) ? customerLng : null, // ✅ إحداثيات GPS
        preferredCourierId, // ✅ الشوفير المفضل عبر كود الدعوة
        // ✅ الطلب المجدول لا يبدأ دعوة المندوب قبل تحريره للمطبخ
        courierInviteStatus: preferredCourierId && !scheduledMs ? "pending" : null,
        courierInviteExpiresAt: preferredCourierId && !scheduledMs ? new Timestamp(now.seconds + 300, 0) : null,
      };

      t.set(orderRef, newOrder);
      // ✅ لوحة عامة مُجرَّدة للطلب المخصص لمندوب مفضل (قبل أن يصبح Ready)
      if (preferredCourierId && !scheduledMs) {
        t.set(
          db.doc(`orderBoard/${orderRef.id}`),
          orderBoardPayload(orderRef.id, newOrder, "Pending", false, preferredCourierId, now),
        );
      }
      // ✅ expireAt لسياسة TTL في Firestore
      if (idempotencyKey) {
        t.set(db.doc(`idempotencyKeys/${idempotencyKey}`), {
          createdAt: now,
          expireAt: Timestamp.fromMillis(now.toMillis() + 24 * 60 * 60 * 1000),
          uid,
          orderId: orderRef.id,
        });
      }
      if (validatedPromoCode) t.update(db.doc(`promoCodes/${validatedPromoCode}`), { usedBy: FieldValue.arrayUnion(uid) });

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
  if (promo.firstOrderOnly === true && !ctx.isFirstOrder) {
    throw new HttpsError("failed-precondition", "هذا الكود للطلب الأول فقط");
  }
  const maxUses = Number(promo.maxUses);
  if (Number.isFinite(maxUses) && maxUses > 0
      && (promo.usedBy?.length || 0) >= maxUses) {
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

        // ✅ تحرير كود الخصم عند الإلغاء/الرفض
        if (orderData.promoCode) {
          t.set(
            db.doc(`promoCodes/${orderData.promoCode}`),
            { usedBy: FieldValue.arrayRemove(orderData.userId) },
            { merge: true },
          );
        }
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
        if (orderData.promoCode) {
          t.set(
            db.doc(`promoCodes/${orderData.promoCode}`),
            { usedBy: FieldValue.arrayRemove(orderData.userId) },
            { merge: true },
          );
        }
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
        // ✅ العمولة في مستند خاص غير مقروء للعامة؛ fallback للتوافق فقط.
        const commissionPercent = clampPercent(
          settings.commissionPercent !== undefined
            ? settings.commissionPercent
            : restaurantData.commissionPercent !== undefined
              ? restaurantData.commissionPercent
              : finance.defaultCommissionPercent,
        );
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
          deliveryFee,
          courierEarning,
          courierCashDueToAdmin: cashDueToAdmin,
          cashVariance: round2(collected - orderTotal),
        };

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
          restaurantPayable,
          courierEarning,
          courierCashDueToAdmin: cashDueToAdmin,
          cashVariance: round2(collected - orderTotal),
          postedBy: uid,
          createdAt: now,
        });
        t.delete(boardRef);

        return {
          ok: true,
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
          if (orderData.courierId) {
            // مندوب معيَّن مسبقاً — لا حاجة لبطاقة عامة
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
            title: "طلبك جاهز 🛎️",
            body: `طلبك من ${orderData.restaurantName} جاهز — بانتظار مندوب.`,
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
    const evaluated = evaluatePromo(promo as PromoLike, {
      uid,
      subtotal,
      restaurantId,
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

    const summary = await db.runTransaction(async (t) => {
      const now = Timestamp.now();
      const settlementRef = settlementId
        ? db.doc(`settlements/${settlementId}`)
        : db.collection("settlements").doc();

      // ✅ التحقق من التكرار أولاً: إعادة المحاولة بعد نجاح التسوية يجب أن
      //    تعيد النتيجة الأصلية حتى لو أصبح رصيد المحفظة صفراً.
      if (settlementId) {
        const existing = await t.get(settlementRef);
        if (existing.exists) {
          const prev = existing.data()!;
          if (prev.driverId && prev.driverId !== driverId) {
            throw new HttpsError("permission-denied", "معرّف تسوية مستخدم لمندوب آخر");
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
import { onSchedule } from "firebase-functions/v2/scheduler";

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

    const ratings = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        stars: data.stars,
        comment: data.comment || "",
        createdAt: data.createdAt?.toMillis?.() || data.createdAt,
        customerName: users.get(data.userId) || "عميل",
      };
    });

    return { ok: true, ratings };
  }
);


// ============================================================================
// ✅ حذف الحساب (حق المستخدم في المحو) — لم يكن هناك أي مسار لحذف الحساب
//    رغم أن سياسة الخصوصية تذكر إمكانية طلبه. يحذف مستند المستخدم وحساب
//    Auth ويُجهّل بياناته الشخصية في الطلبات السابقة.
// ============================================================================
export const deleteMyAccount = onCall(
  { ...appCheckOpts, region: "europe-west1", memory: "512MiB", timeoutSeconds: 540 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");

    const uidHash = crypto.createHash("sha256").update(uid).digest("hex").slice(0, 32);
    const auditRef = db.doc(`accountDeletions/${uidHash}`);
    const userRef = db.doc(`users/${uid}`);
    const userSnap = await userRef.get();
    const role = userSnap.exists ? userSnap.data()?.role : "customer";

    if (role !== "customer") {
      throw new HttpsError(
        "failed-precondition",
        "حسابات المطاعم والمندوبين والإدارة لا يمكن حذفها ذاتياً — تواصل مع الدعم",
      );
    }

    // ✅ كل طلبات المستخدم بالصفحات — لا حد 500 صلب. الطلبات النشطة تمنع
    //    الحذف حتى لا يبقى طلب بلا صاحبه.
    const orders = await readPagedQuery(
      db.collection("orders").where("userId", "==", uid).orderBy("__name__"),
      50_000,
      300,
    );
    if (!orders.complete) {
      throw new HttpsError(
        "resource-exhausted",
        "عدد طلبات الحساب كبير جداً — تواصل مع الدعم لإتمام الحذف يدوياً",
      );
    }
    const active = orders.docs.some(
      (d: any) => !["Delivered", "Cancelled"].includes(d.data().status),
    );
    if (active) {
      throw new HttpsError(
        "failed-precondition",
        "لديك طلب جارٍ — انتظر اكتماله أو ألغِه قبل حذف الحساب",
      );
    }

    // سجل تدقيق بلا أي بيانات شخصية: بصمة UID فقط + أعداد العملية.
    await auditRef.set(
      {
        uidHash,
        action: "delete_my_account",
        status: "started",
        role,
        startedAt: Timestamp.now(),
      },
      { merge: true },
    );

    const anonymized = {
      customerName: "حساب محذوف",
      customerPhone: "",
      customerLat: null,
      customerLng: null,
      deliveryAddress: "",
      deliveryAddressDetails: "",
      orderNotes: "",
      deletedUser: true,
    };
    let anonymizedOrders = 0;
    for (let i = 0; i < orders.docs.length; i += 400) {
      const batch = db.batch();
      orders.docs.slice(i, i + 400).forEach((d: any) => {
        batch.update(d.ref, anonymized);
        anonymizedOrders++;
      });
      await batch.commit();
    }

    // ✅ حذف كل صفحات دفتر العناوين
    let deletedAddresses = 0;
    for (;;) {
      const snap = await db.collection(`users/${uid}/addresses`).limit(400).get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => {
        batch.delete(d.ref);
        deletedAddresses++;
      });
      await batch.commit();
      if (snap.size < 400) break;
    }

    // ✅ حذف كل الإشعارات المرتبطة بالحساب
    let deletedNotifications = 0;
    for (;;) {
      const snap = await db
        .collection("notifications")
        .where("userId", "==", uid)
        .limit(400)
        .get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => {
        batch.delete(d.ref);
        deletedNotifications++;
      });
      await batch.commit();
      if (snap.size < 400) break;
    }

    // ✅ إخفاء هوية التقييمات مع الحفاظ على متوسط تقييم المطعم
    let anonymizedRatings = 0;
    for (;;) {
      const snap = await db
        .collection("ratings")
        .where("userId", "==", uid)
        .limit(400)
        .get();
      if (snap.empty) break;
      const batch = db.batch();
      snap.docs.forEach((d) => {
        batch.update(d.ref, { userId: "deleted", deletedUser: true });
        anonymizedRatings++;
      });
      await batch.commit();
      if (snap.size < 400) break;
    }

    // ✅ لا نبتلع فشل حذف مستند المستخدم — وإلا حُذف حساب Auth وبقيت البيانات.
    await userRef.delete();
    await getAuth().deleteUser(uid).catch((e: any) => {
      if (e?.code !== "auth/user-not-found") throw e;
    });

    await auditRef.set(
      {
        status: "completed",
        completedAt: Timestamp.now(),
        anonymizedOrders,
        deletedAddresses,
        deletedNotifications,
        anonymizedRatings,
      },
      { merge: true },
    );

    return { ok: true };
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

async function buildDailyReport(dateKey: string) {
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

  // (ب) الطلبات المسلَّمة في اليوم — أساس GMV والعمولات والأرباح والتحصيل.
  //     هذا يفصل تاريخ الإنشاء عن تاريخ التسليم/التحصيل للطلبات العابرة لمنتصف الليل.
  const delivered = await readPagedQuery(
    db.collection("orders")
      .where("status", "==", "Delivered")
      .where("deliveredAt", ">=", startTs)
      .where("deliveredAt", "<", endTs)
      .orderBy("deliveredAt", "asc"),
  );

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
    const report = await buildDailyReport(yesterday);
    console.log(`dailyReport ${yesterday}: ${report.ordersCount} طلب، مبيعات ${report.grossSales}`);
  },
);

export const generateDailyReport = onCall<{ date?: string }>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 120 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFinanceRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "المالية أو الإدارة فقط");
    }
    const requested = typeof request.data?.date === "string" ? request.data.date : "";
    const dateKey = requested || previousDateKey(localDateKey());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new HttpsError("invalid-argument", "صيغة التاريخ يجب أن تكون YYYY-MM-DD");
    }
    if (dateKey > localDateKey()) {
      throw new HttpsError("invalid-argument", "لا يمكن إنشاء تقرير لتاريخ مستقبلي");
    }
    const report = await buildDailyReport(dateKey);
    return { ok: true, report };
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
// ✅ ترحيل عمولات المطاعم من المستند العام (restaurants) إلى المستند الخاص
//    (restaurantSettings) ثم حذف الحقل العام. آمن للتشغيل أكثر من مرة.
// ============================================================================
export const migrateRestaurantCommissions = onCall<{ dryRun?: boolean }>(
  { ...appCheckOpts, region: "europe-west1", memory: "256MiB", timeoutSeconds: 300 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    const userSnap = await db.doc(`users/${uid}`).get();
    if (!isFullAdminRole(userSnap.data()?.role)) {
      throw new HttpsError("permission-denied", "هذه العملية للإدارة فقط");
    }
    const dryRun = request.data?.dryRun === true;

    const restaurants = await readPagedQuery(
      db.collection("restaurants").orderBy("__name__"),
      10_000,
      300,
    );

    let scanned = 0;
    let pendingMigration = 0;
    let migrated = 0;
    let publicFieldsRemoved = 0;
    let invalidSkipped = 0;
    const examples: { restaurantId: string; action: string; percent?: number }[] = [];

    for (const docSnap of restaurants.docs) {
      scanned++;
      const data = docSnap.data() || {};
      const publicHas = Object.prototype.hasOwnProperty.call(data, "commissionPercent");
      if (!publicHas) continue;
      const raw = Number(data.commissionPercent);
      const valid = Number.isFinite(raw) && raw >= 0 && raw <= 100;
      const settingsSnap = await db.doc(`restaurantSettings/${docSnap.id}`).get();
      const settingsHas =
        settingsSnap.exists &&
        settingsSnap.data()?.commissionPercent !== undefined;

      if (!settingsHas && valid) {
        pendingMigration++;
        if (examples.length < 20) {
          examples.push({
            restaurantId: docSnap.id,
            action: "move_to_private",
            percent: Math.round(raw * 100) / 100,
          });
        }
        if (!dryRun) {
          await db.doc(`restaurantSettings/${docSnap.id}`).set(
            {
              commissionPercent: Math.round(raw * 100) / 100,
              updatedAt: Timestamp.now(),
              migratedFromPublicRestaurant: true,
            },
            { merge: true },
          );
        }
      } else if (!settingsHas && !valid) {
        invalidSkipped++;
      }

      if (!dryRun) {
        await docSnap.ref.update({ commissionPercent: FieldValue.delete() });
        publicFieldsRemoved++;
      }
      if (settingsHas || valid) migrated++;
    }

    return {
      ok: true,
      dryRun,
      scanned,
      pendingMigration,
      migrated,
      publicFieldsRemoved,
      invalidSkipped,
      examples,
      complete: restaurants.complete,
    };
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
    const due = await db.collection("orders")
      .where("status", "==", "Scheduled")
      .where("scheduledReleaseAt", "<=", nowMs)
      .limit(50)
      .get();
    if (due.empty) return;

    let released = 0;
    for (const docSnap of due.docs) {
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
        const ownerId = restSnap.data()?.ownerId;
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
    console.log(`[scheduled] released ${released}/${due.size}`);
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
