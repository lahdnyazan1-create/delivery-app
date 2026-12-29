// functions/src/promo.ts
// ============================================================================
// إغلاق حجز كود الخصم بعد انتقال الحالة النهائي (إفراج أو استهلاك).
// مستقل هنا لأن مسارين يستدعيانها: updateOrderStatus (index.ts) و
// confirmPickupOrder (features.ts). كلاهما لا يمكنه استيراد الآخر مباشرة
// بلا استيراد دائري.
// ============================================================================
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

if (!getApps().length) initializeApp();
const db = getFirestore();

const round2 = (n: unknown) => Math.round((Number.isFinite(Number(n)) ? Number(n) : 0) * 100) / 100;

/** تعديل عدّادات الكود بشكل آمن (لا سالب). */
export function promoCounterPatch(
  data: Record<string, any>,
  change: { delta: number; discount: number; reserved: number; consumed: number },
) {
  const usage = Math.max(0, (Number(data.usageCount) || 0) + change.delta);
  const totalDiscount = Math.max(0, round2((Number(data.totalDiscount) || 0) + change.discount));
  const reserved = Math.max(0, (Number(data.reservedCount) || 0) + change.reserved);
  const consumed = Math.max(0, (Number(data.consumedCount) || 0) + change.consumed);
  return { usageCount: usage, totalDiscount, reservedCount: reserved, consumedCount: consumed };
}

/**
 * ✅ إغلاق حجز كود الخصم. idempotent: لا يعمل إلا إذا كان الحجز `reserved`،
 *    فلا يُعكس مرتين ولا يُحسب مرتين.
 */
export async function finalizePromoRedemption(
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
        const current = promoSnap.data() || {};
        if (outcome === "released") {
          const usedBy: string[] = Array.isArray(current.usedBy) ? current.usedBy : [];
          t.set(
            promoRef,
            {
              ...promoCounterPatch(current, { delta: -1, discount: -discount, reserved: -1, consumed: 0 }),
              usedBy: usedBy.filter((u) => u !== redemption.uid),
              lastReleasedAt: now,
            },
            { merge: true },
          );
        } else {
          t.set(
            promoRef,
            {
              ...promoCounterPatch(current, { delta: 0, discount: 0, reserved: -1, consumed: 1 }),
              lastConsumedAt: now,
            },
            { merge: true },
          );
        }
      }

      t.set(
        redemptionRef,
        { status: outcome, finalizedAt: now, code, discount },
        { merge: true },
      );
    });
  } catch (e) {
    console.warn(`[promo] فشل إغلاق حجز ${orderId} (${outcome}):`, e);
  }
}
