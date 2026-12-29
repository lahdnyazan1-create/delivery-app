// functions/src/rateLimit.ts
// ============================================================================
// حدود المعدّل — نسختان:
//  1) في الذاكرة: دفاع أولى رخيص (لكنها لكل نسخة Function وليست حداً عالمياً).
//  2) دائم في Firestore: عدّاد موزّع transactional يعمل بين كل النسخ.
//     التكلفة: قراءة + كتابة لكل استدعاء محمي — لذلك تُستخدم فقط في
//     العمليات الحساسة (الدردشة، التسويات، الصرف...).
// ============================================================================
import { HttpsError } from "firebase-functions/v2/https";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

if (!getApps().length) initializeApp();
const db = getFirestore();

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

/** حدّ في الذاكرة (لا يُعتبر حداً عالمياً — طبقة أولى فقط). */
export function assertRateLimit(uid: string, action: string, max: number, windowMs: number) {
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
 * حدّ دائم موزّع في Firestore — مستند واحد لكل (عملية + مستخدم + نافذة).
 * يعيد العدد الحالي؛ ويرمي resource-exhausted عند التجاوز.
 */
export async function assertDurableRateLimit(
  uid: string,
  action: string,
  max: number,
  windowMs: number,
): Promise<number> {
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
  return count;
}

/**
 * سقف إجمالي لعدد المرات على مورد واحد (مثل عدد رسائل الطلب الواحد).
 * idempotent: يستخدم نفس مستند العدّاد دائماً.
 */
export async function bumpResourceCounter(
  resourceKey: string,
  max: number,
  windowMs: number,
): Promise<number> {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const ref = db.doc(`rateLimits/${resourceKey}_${windowStart}`);
  const count = await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const current = Number(snap.data()?.count) || 0;
    if (current >= max) return current + 1;
    t.set(
      ref,
      {
        action: resourceKey,
        windowStart,
        count: current + 1,
        expireAt: Timestamp.fromMillis(windowStart + windowMs * 2),
      },
      { merge: true },
    );
    return current + 1;
  });
  if (count > max) {
    throw new HttpsError("resource-exhausted", "تجاوزت الحد الأقصى المسموح لهذه المحادثة");
  }
  return count;
}
