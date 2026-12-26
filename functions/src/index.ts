import { onCall, HttpsError } from "firebase-functions/v2/https";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { getAuth } from "firebase-admin/auth";
import * as crypto from "crypto";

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
}

// ✅ حد أقصى للكمية لمنع الطلبات غير المنطقية
const MAX_QUANTITY_PER_ITEM = 50;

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
  { region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "placeOrder", 8, 60_000);

    const { restaurantId, items, promoCode, idempotencyKey, zoneId, deliveryAddressDetails, orderNotes, referralCode } = request.data || {};
    if (!restaurantId || !Array.isArray(items) || items.length === 0 || !zoneId) throw new HttpsError("invalid-argument", "بيانات الطلب غير مكتملة");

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

      const restaurantRef = db.doc(`restaurants/${restaurantId}`);
      const restaurantSnap = await t.get(restaurantRef);
      if (!restaurantSnap.exists || restaurantSnap.data()?.active !== true) throw new HttpsError("failed-precondition", "المطعم غير متاح حالياً");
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
        const dish = dishMap.get(item.dishId);
        const quantity = Math.max(1, Math.floor(Number(item.quantity) || 0));
        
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
            addonsPrice += stored.price || 0;
            validatedAddons.push({ id: stored.id, name: stored.name, price: stored.price });
          }
        }
        // ✅ حساب السعر بشكل صحيح (سعر الطبق + الإضافات) × الكمية
        subtotal += (dish.price + addonsPrice) * quantity;
        orderItems.push({ dishId: item.dishId, name: dish.name, price: dish.price, quantity, notes: item.notes || "", selectedAddons: validatedAddons, addonsPrice });
      }

      let discount = 0;
      let validatedPromoCode = null;
      if (promoCode) {
        // ✅ تطبيع الكود (كان checkPromo يطبّعه وplaceOrder لا)
        const normalizedPromo = String(promoCode).trim().toUpperCase();
        const promoRef = db.doc(`promoCodes/${normalizedPromo}`);
        const promoSnap = await t.get(promoRef);
        if (!promoSnap.exists || promoSnap.data()?.active !== true) {
          throw new HttpsError("failed-precondition", "كود الخصم غير صالح أو غير مفعّل");
        }
        const promo = promoSnap.data()!;
        if (promo.usedBy && Array.isArray(promo.usedBy) && promo.usedBy.includes(uid)) {
          throw new HttpsError("failed-precondition", "لقد قمت باستخدام كود الخصم هذا مسبقاً");
        }
        // ✅ سقف النسبة (0-100)
        const percent = Math.min(100, Math.max(0, Number(promo.percentOff) || 0));
        if (promo.expiresAt && typeof promo.expiresAt.toMillis === "function" && promo.expiresAt.toMillis() < Date.now()) {
          throw new HttpsError("failed-precondition", "انتهت صلاحية كود الخصم");
        }
        discount = (subtotal * percent) / 100;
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

      // ✅ الإصلاح: إضافة paymentMethod و customerLat/customerLng للطلب
      // ✅ إضافة preferredCourierId للطلب
      const newOrder = {
        id: orderRef.id,
        restaurantId, restaurantName: restaurant.name, items: orderItems, subtotal, discount, deliveryFee, total,
        promoCode: validatedPromoCode, status: "Pending", createdAt: now, updatedAt: now,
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
        courierInviteStatus: preferredCourierId ? "pending" : null, // ✅ حالة دعوة الشوفير
        courierInviteExpiresAt: preferredCourierId ? new Timestamp(now.seconds + 300, 0) : null, // ✅ تنتهي بعد 5 دقائق
      };

      t.set(orderRef, newOrder);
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
    if (!result.duplicate && result.order.preferredCourierId) {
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
    if (!result.duplicate) {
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

const validTransitions: Record<string, string[]> = {
  "Pending": ["Accepted", "Cancelled"],
  "Accepted": ["Preparing", "Cancelled"],
  "Preparing": ["Ready", "Cancelled"],
  "Ready": ["OutForDelivery"],
  "OutForDelivery": ["Delivered"],
  "Delivered": [],
  "Cancelled": []
};

// ✅ دالة مساعدة لتحديث محفظة السائق عند التسليم.
//    كانت تقرأ المحفظة بـ t.get بعد t.update على الطلب داخل نفس الـ
//    transaction — وهذا يخالف قاعدة Firestore "كل القراءات قبل الكتابة"
//    فيفشل تأكيد التسليم (خصوصاً طلبات CASH). الحل: كتابة دمجية
//    (merge) مع FieldValue.increment لا تحتاج قراءة مسبقة.
function updateDriverWallet(driverId: string, orderTotal: number, t: any) {
  const walletRef = db.doc(`driverWallets/${driverId}`);
  t.set(
    walletRef,
    {
      driverId,
      totalCashInHand: FieldValue.increment(orderTotal),
      cashOrdersSinceSettlement: FieldValue.increment(1),
      updatedAt: Timestamp.now()
    },
    { merge: true }
  );
}

export const updateOrderStatus = onCall(
  { region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");
    assertRateLimit(uid, "updateOrderStatus", 60, 60_000);

    const { orderId, newStatus, targetDriverId } = request.data;
    if (!orderId || !newStatus) throw new HttpsError("invalid-argument", "بيانات غير مكتملة");

    // ✅ استخدام Transaction لمنع Race Condition
    return await db.runTransaction(async (t) => {
      const orderRef = db.doc(`orders/${orderId}`);
      const orderSnap = await t.get(orderRef);
      
      if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
      
      const orderData = orderSnap.data()!;
      const currentStatus = orderData.status;
      const userSnap = await t.get(db.doc(`users/${uid}`));
      const role = userSnap.data()?.role;
      
      // ✅ التحقق من صلاحية إلغاء الطلب:
      //    الأدمن، الزبون صاحب الطلب، أو صاحب المطعم (رفض الطلب).
      if (newStatus === "Cancelled") {
        let canCancel = role === "admin" || orderData.userId === uid;
        if (!canCancel && role === "vendor" && orderData.restaurantId) {
          const restSnap = await t.get(db.doc(`restaurants/${orderData.restaurantId}`));
          canCancel = restSnap.exists && restSnap.data()?.ownerId === uid;
        }
        if (!canCancel) {
          throw new HttpsError("permission-denied", "ليس لديك صلاحية إلغاء هذا الطلب");
        }

        // ✅ تحرير كود الخصم عند الإلغاء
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
        throw new HttpsError("failed-precondition", `لا يمكن تغيير الحالة من ${currentStatus} إلى ${newStatus}`);
      }

      // ✅ ربط السائق بالطلب عند استلامه — المندوب يستلم بنفسه، أو الأدمن يُسند مندوباً
      if (newStatus === "OutForDelivery") {
        let courierId: string;
        let courierData: Record<string, any> | undefined;

        if (targetDriverId && role === "admin") {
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

        // ✅ منع السائق من حمل أكثر من توصيل في الوقت نفسه
        const busySnap = await t.get(
          db.collection("orders")
            .where("courierId", "==", courierId)
            .where("status", "==", "OutForDelivery")
            .limit(1)
        );
        if (!busySnap.empty && busySnap.docs[0].id !== orderId) {
          throw new HttpsError("failed-precondition", "لديك توصيل جارٍ — أكمل الطلب الحالي أولاً");
        }

        // ✅ نسخ اسم/هاتف المندوب إلى الطلب (يُغني عن قراءة ملفات المندوبين)
        t.update(orderRef, {
          status: newStatus,
          courierId,
          courierName: courierData?.displayName || null,
          courierPhone: courierData?.phone || null,
          updatedAt: Timestamp.now()
        });

        await sendPushToUser(
          orderData.userId,
          'طلبك في الطريق! 🛵',
          `المندوب استلم طلبك من ${orderData.restaurantName} وهو متوجه إليك الآن.`,
          { url: '/order-tracking', tag: `status-${orderId}` },
        );

        return { ok: true };
      }

      // ✅ عند التسليم، تحديث محفظة السائق
      if (newStatus === "Delivered") {
        const courierId = orderData.courierId;
        if (!courierId) {
          throw new HttpsError("failed-precondition", "لا يوجد سائق مرتبط بهذا الطلب");
        }
        
        // التحقق من أن السائق هو من ينفذ التسليم
        if (orderData.courierId !== uid) {
          if (role !== "admin") {
            throw new HttpsError("permission-denied", "فقط السائق المسند أو الأدمن يمكنه تأكيد التسليم");
          }
        }
        
        // تحديث حالة الطلب
        t.update(orderRef, { 
          status: newStatus, 
          deliveredAt: Timestamp.now(),
          updatedAt: Timestamp.now() 
        });
        
        // ✅ إشعار Push للزبون — تم التسليم
        await sendPushToUser(
          orderData.userId,
          'تم توصيل طلبك ✅',
          `استمتعت بالوجبة؟ نتمنى لك يوماً سعيداً من ${orderData.restaurantName}!`,
          { url: '/orders', tag: `status-${orderId}` },
        );
        
        // ✅ تحديث محفظة السائق (كتابة دمجية — لا قراءة بعد كتابة)
        if (orderData.paymentMethod === "CASH") {
          updateDriverWallet(courierId, orderData.total, t);
        }

        // ✅ دفتر مالي لكل طلب مُسلَّم
        t.set(db.doc(`ledger/${orderId}`), {
          orderId,
          restaurantId: orderData.restaurantId,
          restaurantName: orderData.restaurantName,
          courierId,
          subtotal: orderData.subtotal || 0,
          discount: orderData.discount || 0,
          deliveryFee: orderData.deliveryFee || 0,
          total: orderData.total || 0,
          paymentMethod: orderData.paymentMethod || "CASH",
          type: "order_delivered",
          createdAt: Timestamp.now(),
        });

        return { ok: true };
      }

      // ✅ حالات المطبخ (Accepted/Preparing/Ready): الأدمن أو مالك المطعم فقط.
      //    Callable Functions تعمل بـ Admin SDK فتتجاوز firestore.rules —
      //    لذا التحقق من الدور هنا إلزامي (سابقاً كان أي مستخدم يمرر الطلب لأي حالة).
      if (newStatus === "Accepted" || newStatus === "Preparing" || newStatus === "Ready") {
        let authorized = role === "admin";
        if (!authorized && role === "vendor") {
          const restSnap = await t.get(db.doc(`restaurants/${orderData.restaurantId}`));
          authorized = restSnap.exists && restSnap.data()?.ownerId === uid;
        }

        if (!authorized) {
          throw new HttpsError("permission-denied", "غير مصرح بتغيير حالة هذا الطلب");
        }
      }

      // تحديث الحالة للحالات الأخرى
      t.update(orderRef, { status: newStatus, updatedAt: Timestamp.now() });
      return { ok: true };
    });
  }
);

/**
 * ✅ التحقق من كود خصم قبل الدفع — بديل قراءة مجموعة promoCodes كاملة
 *    من العميل (كانت القراءة متاحة للجميع فيحصر أي شخص كل الأكوام النشطة).
 *    يتحقق أيضاً من الاستخدام المسبق ليعرف العميل مبكراً بما كان سيفشل
 *    عند placeOrder لاحقاً.
 */
export const checkPromo = onCall(
  { region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "checkPromo", 20, 60_000);

    const code = typeof request.data?.code === "string" ? request.data.code.trim().toUpperCase() : "";
    if (!code) throw new HttpsError("invalid-argument", "أدخل كود الخصم");

    const promoSnap = await db.doc(`promoCodes/${code}`).get();
    if (!promoSnap.exists) throw new HttpsError("not-found", "كود غير صالح");

    const promo = promoSnap.data()!;
    if (promo.active !== true) throw new HttpsError("failed-precondition", "هذا الكود غير مفعّل حالياً");

    if (Array.isArray(promo.usedBy) && promo.usedBy.includes(uid)) {
      throw new HttpsError("failed-precondition", "لقد استخدمت هذا الكود مسبقاً");
    }

    if (promo.expiresAt && typeof promo.expiresAt.toMillis === "function" && promo.expiresAt.toMillis() < Date.now()) {
      throw new HttpsError("failed-precondition", "انتهت صلاحية كود الخصم");
    }

    return { ok: true, code, percentOff: Math.min(100, Math.max(0, Number(promo.percentOff) || 0)) };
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
  { region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");

    const { orderId } = request.data;
    if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

    const orderRef = db.doc(`orders/${orderId}`);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");

    const orderData = orderSnap.data()!;

    // صلاحية: أدمن أو مالك المطعم
    const userSnap = await db.doc(`users/${uid}`).get();
    const role = userSnap.data()?.role;
    let authorized = role === "admin";
    if (!authorized && role === "vendor") {
      const restSnap = await db.doc(`restaurants/${orderData.restaurantId}`).get();
      authorized = restSnap.exists && restSnap.data()?.ownerId === uid;
    }
    if (!authorized) throw new HttpsError("permission-denied", "غير مصرح بطلب مندوب لهذا الطلب");

    if (orderData.status !== "Ready") throw new HttpsError("failed-precondition", "الطلب ليس جاهزاً للاستلام بعد");
    if (orderData.courierId) throw new HttpsError("failed-precondition", "طلبك لديه مندوب بالفعل");

    // حد الإزعاج: طلب كل دقيقتين كحد أقصى
    const lastAt = orderData.lastCourierRequestedAt;
    if (lastAt && Date.now() - lastAt.toMillis() < 2 * 60 * 1000) {
      throw new HttpsError("resource-exhausted", "تم إرسال الطلب للمندوبين قبل قليل — انتظر دقيقتين");
    }

    await orderRef.update({ lastCourierRequestedAt: Timestamp.now() });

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
  { region: "europe-west1" },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "غير مصرح");

    const { driverId } = request.data;
    if (!driverId) throw new HttpsError("invalid-argument", "معرّف السائق مطلوب");
    
    const userSnap = await db.doc(`users/${uid}`).get();
    if (userSnap.data()?.role !== 'admin') throw new HttpsError("permission-denied", "الإدارة فقط");

    // ✅ التحقق من وجود محفظة السائق
    const walletSnap = await db.doc(`driverWallets/${driverId}`).get();
    if (!walletSnap.exists) {
      throw new HttpsError("not-found", "محفظة السائق غير موجودة");
    }

    // ✅ سجل تسوية دائم قبل التصفير
    const wallet = walletSnap.data()!;
    await db.collection("settlements").add({
      driverId,
      amount: wallet.totalCashInHand || 0,
      ordersCount: wallet.cashOrdersSinceSettlement || 0,
      settledBy: uid,
      createdAt: Timestamp.now(),
    });

    // ✅ تصفير الحقول الصحيحة
    await db.doc(`driverWallets/${driverId}`).set({
      totalCashInHand: 0,
      cashOrdersSinceSettlement: 0,
      lastSettlementAt: Timestamp.now(),
      updatedAt: Timestamp.now()
    }, { merge: true });
    
    return { ok: true };
  }
);

/**
 * ✅ دالة جديدة: قبول أو رفض دعوة الطلب المفضل
 * يستخدمها الشوفير للرد على دعوات الطلبات ذات الأولوية
 */
export const respondToCourierInvite = onCall(
  { region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");

    const { orderId, accept } = request.data;
    if (!orderId || typeof accept !== 'boolean') {
      throw new HttpsError("invalid-argument", "بيانات غير مكتملة");
    }

    return await db.runTransaction(async (t) => {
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
        // ✅ قبول الدعوة: منع السائق المشغول — لو لديه طلب قيد التوصيل
        //    يُرفض قبوله فوراً ويبقى الطلب متاحاً له بعد انتهاء رحلته أو
        //    يتحرر للسائق الآخر عند الرفض/انتهاء المهلة
        //    (القراءة عبر t.get — كل قراءات الـ Transaction يجب أن تمر بها)
        const busySnap = await t.get(db.collection('orders')
          .where('courierId', '==', uid)
          .where('status', '==', 'OutForDelivery')
          .limit(1));
        if (!busySnap.empty) {
          throw new HttpsError("failed-precondition", "أنت مشغول بتوصيل طلب آخر — أكمل رحلتك الحالية أولاً");
        }

        // ✅ قبول الدعوة: تعيين السائق للطلب فقط دون تغيير حالة المطبخ.
        //    كان يقفز بها إلى Accepted قبل موافقة المطعم.
        t.update(orderRef, {
          courierId: uid,
          courierInviteStatus: 'accepted',
          courierInviteExpiresAt: null,
          updatedAt: Timestamp.now()
        });

        // إرسال إشعار للزبون بأن شوفيره قبل الطلب
        await db.collection('notifications').add({
          userId: orderData.userId,
          title: 'تم قبول طلبك!',
          body: `${orderData.customerName}, شوفيرك الخاص سيتابع طلبك حتى التسليم.`,
          orderId,
          type: 'courier_accepted',
          createdAt: Timestamp.now(),
          read: false
        });
      } else {
        // ✅ رفض الدعوة: تحرير الطلب للجميع
        t.update(orderRef, {
          preferredCourierId: null,
          courierInviteStatus: 'rejected',
          courierInviteExpiresAt: null,
          updatedAt: Timestamp.now()
        });
      }

      return { ok: true };
    });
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
  { region: "europe-west1" },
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
  { region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
    assertRateLimit(uid, "checkPromo", 20, 60_000);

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
  { region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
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
  { region: "europe-west1", memory: "256MiB", timeoutSeconds: 30 },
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
          users.set(u.id, d.displayName || d.email || "عميل");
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
  { region: "europe-west1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");

    const userRef = db.doc(`users/${uid}`);
    const userSnap = await userRef.get();
    const role = userSnap.exists ? userSnap.data()?.role : "customer";

    if (role !== "customer") {
      throw new HttpsError(
        "failed-precondition",
        "حسابات المطاعم والمندوبين والإدارة لا يمكن حذفها ذاتياً — تواصل مع الدعم",
      );
    }

    const ordersSnap = await db
      .collection("orders")
      .where("userId", "==", uid)
      .orderBy("createdAt", "desc")
      .limit(500)
      .get();

    const active = ordersSnap.docs.some(
      (d) => !["Delivered", "Cancelled"].includes(d.data().status),
    );
    if (active) {
      throw new HttpsError(
        "failed-precondition",
        "لديك طلب جارٍ — انتظر اكتماله أو ألغِه قبل حذف الحساب",
      );
    }

    const anonymized = {
      customerName: "حساب محذوف",
      customerPhone: "",
      customerLat: null,
      customerLng: null,
      deliveryAddress: "",
      deliveryAddressDetails: "",
      orderNotes: "",
    };
    for (let i = 0; i < ordersSnap.docs.length; i += 400) {
      const batch = db.batch();
      ordersSnap.docs.slice(i, i + 400).forEach((d) => batch.update(d.ref, anonymized));
      await batch.commit();
    }

    await userRef.delete().catch(() => {});
    await getAuth().deleteUser(uid).catch((e: any) => {
      if (e?.code !== "auth/user-not-found") throw e;
    });

    return { ok: true };
  },
);
