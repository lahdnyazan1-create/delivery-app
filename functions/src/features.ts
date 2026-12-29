// functions/src/features.ts
// ============================================================================
// ميزات المنصة: المكافآت والولاء، الاستلام من المطعم، البحث، التقييمات،
// الإكراميات النقدية. جميع العمليات الحساسة هنا (Cloud Functions) وليست في
// الواجهة. الإعدادات تُقرأ/تُكتب من platformSettings/features فقط.
// ============================================================================
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { isFinanceRole, isFullAdminRole } from "./permissions";
// ✅ حدود المعدّل موحّدة في وحدة واحدة (في الذاكرة + موزّعة في Firestore)
import { assertRateLimit, assertDurableRateLimit, bumpResourceCounter } from "./rateLimit";
import { finalizePromoRedemption } from "./promo";
// ✅ القيم الافتراضية الموحّدة + منطق النقاط النقي (قابل للاختبار مباشرة)
import { FEATURE_DEFAULTS } from "./featureDefaults";
import {
  computeEarnedPoints,
  streakLength,
  type PointsConfig,
} from "./pointsLogic";

// index.ts يستدعي initializeApp أيضاً — نضمن عدم التكرار أياً كان ترتيب التحميل
if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west1" as const;
const callOpts = { region: REGION, memory: "256MiB" as const, timeoutSeconds: 30 };

const round2 = (n: unknown) => Math.round((Number.isFinite(Number(n)) ? Number(n) : 0) * 100) / 100;
const clampInt = (n: unknown, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));

/** حدّ في الذاكرة كطبقة أولى فقط (لمنع إغراق النسخة الواحدة). */
function rateLimit(uid: string, action: string, max: number, windowMs: number) {
  assertRateLimit(uid, action, max, windowMs);
}

// ---------------------------------------------------------------------------
// الإعدادات الافتراضية — مصدر واحد مشترك مع الواجهة (featureDefaults)
// ---------------------------------------------------------------------------
export const FEATURES_DOC = "platformSettings/features";

export const DEFAULT_FEATURES = FEATURE_DEFAULTS;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** دمج عميق آمن: لا يسمح بحذف مفاتيح افتراضية أو تغيير أنواعها. */
function mergeSettings<T extends Record<string, any>>(base: T, patch: any, depth = 0): T {
  if (depth > 4 || typeof patch !== "object" || patch === null || Array.isArray(patch)) return base;
  const out: any = { ...base };
  for (const key of Object.keys(patch)) {
    if (!(key in base)) continue;
    const bv = (base as any)[key];
    const pv = patch[key];
    if (Array.isArray(bv)) {
      if (Array.isArray(pv)) out[key] = pv.slice(0, 60);
    } else if (bv && typeof bv === "object") {
      out[key] = mergeSettings(bv, pv, depth + 1);
    } else if (typeof pv === typeof bv || pv === null) {
      out[key] = pv;
    }
  }
  return out as T;
}

export async function loadFeatures(): Promise<typeof DEFAULT_FEATURES> {
  const snap = await db.doc(FEATURES_DOC).get();
  if (!snap.exists) return DEFAULT_FEATURES;
  return mergeSettings(DEFAULT_FEATURES, snap.data());
}

async function loadRole(uid: string): Promise<string | null> {
  const snap = await db.doc(`users/${uid}`).get();
  return (snap.data()?.role as string) ?? null;
}

async function requireAdmin(uid: string): Promise<string> {
  const role = await loadRole(uid);
  if (!isFullAdminRole(role)) throw new HttpsError("permission-denied", "هذه العملية للإدارة فقط");
  return role as string;
}

async function writeAudit(actor: string, action: string, target: string, details: Record<string, unknown>) {
  await db.collection("adminAuditLog").add({
    actor, action, target, details,
    createdAt: Timestamp.now(),
  });
}

// ---------------------------------------------------------------------------
// 1) المكافآت — محرك النقاط
// ---------------------------------------------------------------------------
const POINTS_LEDGER = "pointsLedger";
const REWARD_ACCOUNTS = "rewardAccounts";

export type PointsMovement =
  | "EARN" | "REDEEM" | "REFUND" | "EXPIRE" | "ADJUSTMENT" | "REVERSAL" | "BONUS";

function expiryFor(cfg: typeof DEFAULT_FEATURES.rewards, now: Date): Timestamp | null {
  const days = clampInt(cfg.pointsExpiryDays, 0, 3650);
  if (days <= 0) return null;
  return Timestamp.fromMillis(now.getTime() + days * 86_400_000);
}

/** سجل كتابات جاهز للتنفيذ بعد اكتمال كل القراءات داخل المعاملة. */
export interface PreparedPointWrites {
  writes: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }>;
  totalPoints: number;
  userId: string;
  breakdown?: Record<string, unknown>;
}

/** تنفيذ الكتابات المُحضَّرة — لا قراءات هنا إطلاقاً. */
export function applyPreparedPointWrites(
  t: FirebaseFirestore.Transaction,
  prepared: PreparedPointWrites | null,
): number {
  if (!prepared) return 0;
  for (const write of prepared.writes) t.set(write.ref, write.data, { merge: true });
  return prepared.totalPoints;
}

/**
 * المرحلة 1 من منح نقاط الطلب: **قراءات فقط** (Firestore يمنع قراءة معاملات
 * بعد أول كتابة). تُرجع الكتابات جاهزة للتنفيذ في المرحلة 2.
 *
 * إصلاحات هذه المراجعة:
 *  • لا يوجد طرح "-1" على عدّاد الطلبات: الاستعلام لا يتضمن الطلب الجاري
 *    (حالته ليست Delivered بعد) فالعدد الناتج هو «الطلبات السابقة» فعلياً.
 *  • مكافأة أول طلب تُمنح مرة واحدة لكل عميل عبر علامة معاملاتية
 *    `pointsLedger/first_{uid}` + شرط عدم وجود طلب مُسلَّم سابق.
 *  • السلسلة تُحسب من أوقات تسليم حقيقية بسقف فاصل زمني قابل للضبط
 *    (وليست «كل N طلبات»).
 */
export async function prepareOrderPoints(
  t: FirebaseFirestore.Transaction,
  params: { orderId: string; order: Record<string, any>; userId: string; now: Timestamp },
): Promise<PreparedPointWrites | null> {
  const { orderId, order, userId, now } = params;
  const cfg = await loadFeatures();
  const rewardsCfg = cfg.rewards;
  if (!rewardsCfg.enabled) return null;

  const earnRef = db.doc(`${POINTS_LEDGER}/earn_${orderId}`);
  if ((await t.get(earnRef)).exists) return null;

  // عدد الطلبات المُسلَّمة **السابقة** — الطلب الجاري لم يصل Delivered بعد
  const priorDeliveredSnap = await db.collection("orders")
    .where("userId", "==", userId)
    .where("status", "==", "Delivered")
    .count()
    .get();
  const priorDeliveredCount = Math.max(0, priorDeliveredSnap.data().count);

  // علامة «مُنحت مكافأة أول طلب» — قراءة معاملاتية تمنع المنح المزدوج
  const firstMarkerRef = db.doc(`${POINTS_LEDGER}/first_${userId}`);
  const firstMarkerSnap = await t.get(firstMarkerRef);
  const firstOrderBonusGranted = firstMarkerSnap.exists;

  // أوقات تسليم آخر الطلبات لقياس السلسلة المتتالية (قراءة قبل أي كتابة)
  const streakTarget = clampInt(rewardsCfg.streakCount, 0, 100);
  let priorDeliveredAt: number[] = [];
  if (streakTarget >= 2 && rewardsCfg.streakBonus > 0) {
    const recent = await db.collection("orders")
      .where("userId", "==", userId)
      .where("status", "==", "Delivered")
      .orderBy("deliveredAt", "desc")
      .limit(Math.min(streakTarget, 30))
      .get();
    priorDeliveredAt = recent.docs
      .map((doc) => {
        const value = doc.data()?.deliveredAt;
        return typeof value?.toMillis === "function" ? value.toMillis() : Number(value) || 0;
      })
      .filter((ms) => ms > 0);
  }

  const mode = order.fulfillmentMode === "pickup" ? "pickup" : "delivery";
  const calc = computeEarnedPoints(
    rewardsCfg as unknown as PointsConfig,
    {
      foodValue: round2(Number(order.subtotal || 0) - Number(order.discount || 0)),
      restaurantId: String(order.restaurantId || ""),
      fulfillmentMode: mode,
      hasPromoCode: Boolean(order.promoCode),
    },
    {
      priorDeliveredCount,
      firstOrderBonusGranted,
      streakLength: streakLength(priorDeliveredAt, now.toMillis(), rewardsCfg.streakWindowDays),
      nowMs: now.toMillis(),
    },
  );

  if (!calc.eligible || calc.total <= 0) return null;

  const accountRef = db.doc(`${REWARD_ACCOUNTS}/${userId}`);
  const accountSnap = await t.get(accountRef);
  const before = Math.max(0, Number(accountSnap.data()?.pointsBalance || 0));
  const after = before + calc.total;
  const expiresAt = expiryFor(rewardsCfg, now.toDate());
  const grantsFirstOrder = calc.bonuses.some((bonus) => bonus.type === "FIRST_ORDER");
  const grantsStreak = calc.bonuses.some((bonus) => bonus.type === "STREAK");

  const writes: PreparedPointWrites["writes"] = [
    {
      ref: earnRef,
      data: {
        id: earnRef.id, userId, orderId, type: "EARN", points: calc.total,
        basePoints: calc.base,
        balanceBefore: before, balanceAfter: after,
        reason: calc.reason, source: mode === "pickup" ? "pickup_completed" : "order_delivered",
        breakdown: {
          base: calc.base,
          multiplier: calc.multiplier,
          bonuses: calc.bonuses,
          streakLength: streakLength(priorDeliveredAt, now.toMillis(), rewardsCfg.streakWindowDays),
          priorDeliveredCount,
        },
        expiresAt, expiresAtMs: expiresAt ? expiresAt.toMillis() : null, expired: false,
        idempotencyKey: earnRef.id, createdAt: now,
      },
    },
    {
      ref: accountRef,
      data: {
        userId, pointsBalance: after,
        lifetimeEarned: FieldValue.increment(calc.total),
        lastEarnAt: now, updatedAt: now,
      },
    },
    {
      ref: db.doc(`users/${userId}`),
      data: { points: after, updatedAt: now },
    },
  ];

  // ✅ علامة أحادية لمنح مكافأة أول طلب — لا يمكن منحها مرتين
  if (grantsFirstOrder) {
    writes.push({
      ref: firstMarkerRef,
      data: {
        id: firstMarkerRef.id, userId, type: "FIRST_ORDER_MARKER",
        orderId, grantedPoints: calc.bonuses
          .filter((bonus) => bonus.type === "FIRST_ORDER")
          .reduce((sum, bonus) => sum + bonus.points, 0),
        createdAt: now,
      },
    });
  }
  if (grantsStreak) {
    writes.push({
      ref: db.doc(`${REWARD_ACCOUNTS}/${userId}`),
      data: { lastStreakAt: now },
    });
  }

  return {
    writes,
    totalPoints: calc.total,
    userId,
    breakdown: {
      base: calc.base,
      multiplier: calc.multiplier,
      bonuses: calc.bonuses,
      priorDeliveredCount,
      streakLength: streakLength(priorDeliveredAt, now.toMillis(), rewardsCfg.streakWindowDays),
      firstOrderBonusGranted,
    },
  };
}

/**
 * إرجاع النقاط المستبدلة عند إلغاء/رفض الطلب — قراءات فقط، ثم تُنفَّذ
 * الكتابات في المرحلة 2. idempotent بمعرّف `refund_{orderId}`.
 */
export async function prepareRedeemRefund(
  t: FirebaseFirestore.Transaction,
  params: { orderId: string; now: Timestamp },
): Promise<PreparedPointWrites | null> {
  const { orderId, now } = params;
  const redeemRef = db.doc(`${POINTS_LEDGER}/redeem_${orderId}`);
  const redeemSnap = await t.get(redeemRef);
  if (!redeemSnap.exists) return null;

  const refundRef = db.doc(`${POINTS_LEDGER}/refund_${orderId}`);
  if ((await t.get(refundRef)).exists) return null;

  const redeem = redeemSnap.data()!;
  const userId = String(redeem.userId || "");
  const points = Math.abs(Number(redeem.points) || 0);
  if (!userId || points <= 0) return null;

  const accountRef = db.doc(`${REWARD_ACCOUNTS}/${userId}`);
  const accountSnap = await t.get(accountRef);
  const before = Math.max(0, Number(accountSnap.data()?.pointsBalance || 0));
  const after = before + points;

  return {
    userId,
    totalPoints: points,
    writes: [
      {
        ref: refundRef,
        data: {
          id: refundRef.id, userId, orderId, type: "REFUND", points,
          balanceBefore: before, balanceAfter: after,
          reason: "إرجاع نقاط طلب أُلغي أو رُفض",
          source: "order_cancelled", relatedEntryId: redeemRef.id,
          idempotencyKey: refundRef.id, createdAt: now,
        },
      },
      {
        ref: accountRef,
        data: {
          userId, pointsBalance: after,
          lifetimeRedeemed: FieldValue.increment(-points),
          updatedAt: now,
        },
      },
      {
        ref: db.doc(`users/${userId}`),
        data: { points: after, updatedAt: now },
      },
    ],
  };
}

/** أرصدة الاستبدال ناقصة ⬇️: دوال قديمة محفوظة للتوافق */
export async function redeemPointsTx(
  t: FirebaseFirestore.Transaction,
  params: { userId: string; orderId: string; requested: number; foodValue: number; now: Timestamp },
): Promise<{ pointsUsed: number; discount: number; cfg: typeof DEFAULT_FEATURES.rewards }> {
  const { userId, orderId, requested, foodValue, now } = params;
  const cfg = (await loadFeatures()).rewards;
  if (!cfg.enabled || requested <= 0) return { pointsUsed: 0, discount: 0, cfg };

  const accountRef = db.doc(`${REWARD_ACCOUNTS}/${userId}`);
  const accountSnap = await t.get(accountRef);
  const balance = Math.max(0, Number(accountSnap.data()?.pointsBalance || 0));

  const minRedeem = clampInt(cfg.minRedeemPoints, 1, 100_000);
  if (requested < minRedeem) {
    throw new HttpsError("failed-precondition", `الحد الأدنى لاستبدال النقاط ${minRedeem} نقطة`);
  }
  let points = Math.min(clampInt(requested, 1, 100_000), clampInt(cfg.maxRedeemPointsPerOrder, 1, 100_000), balance);

  const value = Math.max(0, Number(cfg.pointValue) || 0);
  const maxByPercent = Math.floor((foodValue * clampInt(cfg.maxRedeemPercentOfOrder, 0, 100)) / 100 / (value || 1));
  points = Math.min(points, Math.max(0, maxByPercent));
  if (points <= 0) throw new HttpsError("failed-precondition", "لا يمكن استخدام نقاط في هذا الطلب");

  const discount = round2(Math.min(points * value, foodValue));
  if (discount <= 0) throw new HttpsError("failed-precondition", "قيمة النقاط غير كافية للخصم");

  const entryId = `redeem_${orderId}`;
  const entryRef = db.doc(`${POINTS_LEDGER}/${entryId}`);
  const existing = await t.get(entryRef);
  if (existing.exists) {
    const d = existing.data()!;
    return { pointsUsed: Number(d.points) || 0, discount: Number(d.discount) || 0, cfg };
  }

  const after = balance - points;
  t.set(entryRef, {
    id: entryId, userId, orderId, type: "REDEEM", points: -points,
    discount, balanceBefore: balance, balanceAfter: after,
    reason: "خصم نقاط على الطلب", source: "checkout",
    idempotencyKey: entryId, createdAt: now,
  });
  t.set(accountRef, {
    userId, pointsBalance: after, lifetimeRedeemed: FieldValue.increment(points), updatedAt: now,
  }, { merge: true });
  t.set(db.doc(`users/${userId}`), { points: after, updatedAt: now }, { merge: true });

  return { pointsUsed: points, discount, cfg };
}

/** 2) قراءة حالة المكافآت للعميل (رصيد + سجل + تقدم). */
export const getRewardsOverview = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  rateLimit(uid, "rewardsOverview", 20, 60_000);

  const cfg = await loadFeatures();
  const nowMs = Date.now();
  const campaignActive = (!cfg.rewards.campaignStart || nowMs >= cfg.rewards.campaignStart)
    && (!cfg.rewards.campaignEnd || nowMs <= cfg.rewards.campaignEnd);

  const rewards = cfg.rewards;
  const streakTarget = clampInt(rewards.streakCount, 0, 100);

  const [accountSnap, ledgerSnap, deliveredSnap, markerSnap] = await Promise.all([
    db.doc(`${REWARD_ACCOUNTS}/${uid}`).get(),
    db.collection(POINTS_LEDGER).where("userId", "==", uid).orderBy("createdAt", "desc").limit(25).get(),
    db.collection("orders").where("userId", "==", uid).where("status", "==", "Delivered").count().get(),
    db.doc(`${POINTS_LEDGER}/first_${uid}`).get(),
  ]);

  const delivered = deliveredSnap.data().count;
  const firstOrderGranted = markerSnap.exists;

  // ✅ السلسلة الحقيقية: أوقات تسليم متتالية داخل نافذة زمنية قابلة للضبط
  let currentStreak = 0;
  if (streakTarget >= 2 && delivered > 0) {
    const recent = await db.collection("orders")
      .where("userId", "==", uid)
      .where("status", "==", "Delivered")
      .orderBy("deliveredAt", "desc")
      .limit(Math.min(streakTarget, 30))
      .get();
    const times = recent.docs
      .map((d) => {
        const v = d.data()?.deliveredAt;
        return typeof v?.toMillis === "function" ? v.toMillis() : Number(v) || 0;
      })
      .filter((ms) => ms > 0);
    currentStreak = streakLength(times, nowMs, rewards.streakWindowDays);
  }

  return {
    enabled: rewards.enabled && campaignActive,
    programName: rewards.programName,
    programDescription: rewards.programDescription,
    pointsBalance: Math.max(0, Number(accountSnap.data()?.pointsBalance || 0)),
    lifetimeEarned: Math.max(0, Number(accountSnap.data()?.lifetimeEarned || 0)),
    lifetimeRedeemed: Math.max(0, Number(accountSnap.data()?.lifetimeRedeemed || 0)),
    pointValue: rewards.pointValue,
    estimatedValue: round2(Math.max(0, Number(accountSnap.data()?.pointsBalance || 0)) * rewards.pointValue),
    minRedeemPoints: rewards.minRedeemPoints,
    pointsPerCurrency: rewards.pointsPerCurrency,
    minOrderForPoints: rewards.minOrderForPoints,
    pointsExpiryDays: rewards.pointsExpiryDays,
    allowPickupEarn: rewards.allowPickupEarn,
    progress: {
      deliveredOrders: delivered,
      streakCount: streakTarget,
      streakWindowDays: rewards.streakWindowDays,
      currentStreak,
      remainingToStreak: streakTarget > 0 ? Math.max(0, streakTarget - currentStreak) : 0,
      streakBonus: rewards.streakBonus,
      streakEligible: streakTarget >= 2 && currentStreak >= streakTarget,
      firstOrderBonus: firstOrderGranted ? 0 : rewards.firstOrderBonus,
      firstOrderAvailable: !firstOrderGranted && delivered === 0,
    },
    campaigns: (rewards.campaigns || []).filter((c) =>
      c.enabled && (!c.startAt || nowMs >= c.startAt) && (!c.endAt || nowMs <= c.endAt)),
    ledger: ledgerSnap.docs.map((d) => {
      const v = d.data();
      return {
        id: d.id, type: v.type, points: v.points, discount: v.discount ?? null,
        reason: v.reason, orderId: v.orderId ?? null,
        at: v.createdAt?.toMillis?.() ?? null,
        expiresAt: v.expiresAtMs ?? null,
        expired: v.expired === true,
      };
    }),
  };
});

/** 3) تعديل رصيد يدوي بصلاحية مالية + سبب إلزامي + سجل تدقيق. */
export const adjustUserPoints = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  const role = await loadRole(uid);
  if (!isFinanceRole(role)) throw new HttpsError("permission-denied", "هذه العملية للمالية/الإدارة فقط");
  rateLimit(uid, "adjustPoints", 20, 60_000);

  const { userId, points, reason } = (request.data || {}) as { userId?: string; points?: number; reason?: string };
  if (!userId || typeof userId !== "string") throw new HttpsError("invalid-argument", "معرّف المستخدم مطلوب");
  const delta = Math.trunc(Number(points) || 0);
  if (delta === 0 || Math.abs(delta) > 100_000) throw new HttpsError("invalid-argument", "عدد النقاط غير صالح");
  const cleanReason = String(reason || "").trim().slice(0, 200);
  if (cleanReason.length < 3) throw new HttpsError("invalid-argument", "سبب التعديل مطلوب");

  const result = await db.runTransaction(async (t) => {
    const accountRef = db.doc(`${REWARD_ACCOUNTS}/${userId}`);
    const snap = await t.get(accountRef);
    const before = Math.max(0, Number(snap.data()?.pointsBalance || 0));
    const after = Math.max(0, before + delta);
    const now = Timestamp.now();
    const entryRef = db.collection(POINTS_LEDGER).doc();
    t.set(entryRef, {
      id: entryRef.id, userId, type: "ADJUSTMENT", points: after - before,
      balanceBefore: before, balanceAfter: after, reason: cleanReason,
      source: "admin_adjustment", adminId: uid, idempotencyKey: entryRef.id, createdAt: now,
    });
    t.set(accountRef, { userId, pointsBalance: after, updatedAt: now }, { merge: true });
    t.set(db.doc(`users/${userId}`), { points: after, updatedAt: now }, { merge: true });
    return { before, after };
  });

  await writeAudit(uid, "points.adjust", `users/${userId}`, { delta, reason: cleanReason, ...result });
  return { ok: true, ...result };
});

/** 4) تحديث إعدادات الميزات (إدارة كاملة فقط) مع تحقق و سجل تدقيق. */
/**
 * ✅ تحقق مركزي من القيم الحرجة — يمنع حفظ إعدادات تكسر الحسابات أو المحادثة.
 */
function validateFeatures(cfg: typeof DEFAULT_FEATURES): void {
  const fail = (msg: string) => { throw new HttpsError("invalid-argument", msg); };
  if (!(cfg.rewards.pointValue > 0) || cfg.rewards.pointValue > 1) {
    fail("قيمة النقطة يجب أن تكون أكبر من 0 وحتى 1 شيكل");
  }
  if (cfg.rewards.pointsPerCurrency < 0 || cfg.rewards.pointsPerCurrency > 100) {
    fail("نقاط لكل شيكل غير صالحة (0-100)");
  }
  if (cfg.rewards.maxRedeemPercentOfOrder < 0 || cfg.rewards.maxRedeemPercentOfOrder > 100) {
    fail("سقف استخدام النقاط يجب أن يكون 0-100%");
  }
  if (cfg.rewards.minRedeemPoints < 0 || cfg.rewards.minRedeemPoints > 100_000) {
    fail("الحد الأدنى للاستبدال غير صالح");
  }
  if (cfg.rewards.pointsExpiryDays < 0 || cfg.rewards.pointsExpiryDays > 3650) {
    fail("مدة صلاحية النقاط يجب أن تكون 0-3650 يوماً");
  }
  if (cfg.rewards.streakCount !== 0 && cfg.rewards.streakCount < 2) {
    fail("عدد طلبات السلسلة يجب أن يكون صفراً (معطّل) أو 2 على الأقل");
  }
  if (cfg.rewards.streakWindowDays < 1 || cfg.rewards.streakWindowDays > 365) {
    fail("نافذة السلسلة الزمنية يجب أن تكون 1-365 يوماً");
  }
  if (cfg.rewards.streakBonus < 0 || cfg.rewards.firstOrderBonus < 0) {
    fail("مكافآت النقاط لا تكون سالبة");
  }
  if (cfg.pickup.fee < 0 || cfg.pickup.fee > 100) fail("رسم الاستلام غير صالح (0-100)");
  if (cfg.tips.minAmount < 0 || cfg.tips.maxAmount > 1000 || cfg.tips.minAmount > cfg.tips.maxAmount) {
    fail("حدود الإكرامية غير صالحة");
  }
  if (cfg.chat.messagesPerMinute < 1 || cfg.chat.messagesPerMinute > 60) {
    fail("عدد الرسائل في الدقيقة يجب أن يكون 1-60");
  }
  if (cfg.chat.maxMessageLength < 50 || cfg.chat.maxMessageLength > 2000) {
    fail("طول الرسالة يجب أن يكون 50-2000 حرف");
  }
  if (cfg.chat.maxPerOrder < 1 || cfg.chat.maxPerOrder > 500) {
    fail("سقف رسائل الطلب يجب أن يكون 1-500");
  }
}

export const updateFeatureSettings = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  await requireAdmin(uid);
  rateLimit(uid, "updateFeatures", 30, 60_000);

  const patch = (request.data || {}) as DeepPartial<typeof DEFAULT_FEATURES>;

  // ✅ دمج فقط: لا يُعاد كتابة أي إعداد لم يُرسله المدير (كان يكتب المستند
  //    كاملاً من نسخة قديمة فيمسح تعديلات مدير آخر).
  const next = await db.runTransaction(async (t) => {
    const snap = await t.get(db.doc(FEATURES_DOC));
    const base = snap.exists ? mergeSettings(DEFAULT_FEATURES, snap.data()) : DEFAULT_FEATURES;
    const merged = mergeSettings(base, patch);
    validateFeatures(merged);
    t.set(
      db.doc(FEATURES_DOC),
      { ...merged, updatedAt: Timestamp.now(), updatedBy: uid },
      { merge: true },
    );
    return merged;
  });
  await writeAudit(uid, "features.update", FEATURES_DOC, { keys: Object.keys(patch || {}) });
  return {
    ok: true,
    features: next,
    // مفاتيح لم تعد موجودة (مثل referralBonus) تُتجاهل بوضوح بدلاً من حفظها بلا أثر
    ignoredKeys: Object.keys(patch || {}).filter((key) => !(key in DEFAULT_FEATURES)),
  };
});

/** 5) قراءة الإعدادات العامة (بلا مصادقة) — تُستخدم لإخفاء الميزات المعطّلة. */
export const getPublicFeatures = onCall(
  { region: REGION, memory: "256MiB" as const, timeoutSeconds: 15 },
  async () => {
    const cfg = await loadFeatures();
    const nowMs = Date.now();
    return {
      rewards: {
        // ✅ التفعيل الفعلي = مفتاح الإدارة + نافذة الحملة الزمنية
        enabled: cfg.rewards.enabled
          && (!cfg.rewards.campaignStart || nowMs >= cfg.rewards.campaignStart)
          && (!cfg.rewards.campaignEnd || nowMs <= cfg.rewards.campaignEnd),
        campaignActive: (!cfg.rewards.campaignStart || nowMs >= cfg.rewards.campaignStart)
          && (!cfg.rewards.campaignEnd || nowMs <= cfg.rewards.campaignEnd),
        programName: cfg.rewards.programName,
        programDescription: cfg.rewards.programDescription,
        pointValue: cfg.rewards.pointValue,
        minRedeemPoints: cfg.rewards.minRedeemPoints,
        maxRedeemPointsPerOrder: cfg.rewards.maxRedeemPointsPerOrder,
        maxRedeemPercentOfOrder: cfg.rewards.maxRedeemPercentOfOrder,
        pointsPerCurrency: cfg.rewards.pointsPerCurrency,
        minOrderForPoints: cfg.rewards.minOrderForPoints,
        allowPickupEarn: cfg.rewards.allowPickupEarn,
        allowCouponEarn: cfg.rewards.allowCouponEarn,
        allowStackWithPromos: cfg.rewards.allowStackWithPromos,
        streakCount: cfg.rewards.streakCount,
        streakWindowDays: cfg.rewards.streakWindowDays,
        streakBonus: cfg.rewards.streakBonus,
        firstOrderBonus: cfg.rewards.firstOrderBonus,
      },
      pickup: {
        enabled: cfg.pickup.enabled && (!cfg.pickup.pausedUntil || nowMs > cfg.pickup.pausedUntil),
        fee: cfg.pickup.fee,
        minOrder: cfg.pickup.minOrder,
        defaultPrepMinutes: cfg.pickup.defaultPrepMinutes,
        allowScheduled: cfg.pickup.allowScheduled,
        enabledRestaurantIds: cfg.pickup.enabledRestaurantIds,
        disabledRestaurantIds: cfg.pickup.disabledRestaurantIds,
      },
      search: {
        enabled: cfg.search.enabled,
        enabledFilters: cfg.search.enabledFilters,
        enabledSorts: cfg.search.enabledSorts,
        suggestionsEnabled: cfg.search.suggestionsEnabled,
        recentSearchesSize: cfg.search.recentSearchesSize,
        featuredRestaurantIds: cfg.search.featuredRestaurantIds,
      },
      ratings: {
        restaurantEnabled: cfg.ratings.restaurantEnabled,
        driverEnabled: cfg.ratings.driverEnabled,
        restaurantSubScores: cfg.ratings.restaurantSubScores,
        driverSubScores: cfg.ratings.driverSubScores,
        allowReport: cfg.ratings.allowReport,
      },
      tips: {
        enabled: cfg.tips.enabled,
        suggestedAmounts: cfg.tips.suggestedAmounts,
        allowCustom: cfg.tips.allowCustom,
        minAmount: cfg.tips.minAmount,
        maxAmount: cfg.tips.maxAmount,
        timing: cfg.tips.timing,
      },
      chat: {
        enabled: cfg.chat.enabled,
        maxMessageLength: cfg.chat.maxMessageLength,
        messagesPerMinute: cfg.chat.messagesPerMinute,
      },
    };
  },
);

/** 6) إحصاءات لوحة الإدارة للمكافآت. */
export const getRewardsAdminStats = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  const role = await loadRole(uid);
  if (!isFinanceRole(role)) throw new HttpsError("permission-denied", "للمالية/الإدارة فقط");

  const byType = async (type: PointsMovement) =>
    (await db.collection(POINTS_LEDGER).where("type", "==", type).count().get()).data().count;
  const [earn, redeem, expire, adjust] = await Promise.all([
    byType("EARN"), byType("REDEEM"), byType("EXPIRE"), byType("ADJUSTMENT"),
  ]);
  const accounts = await db.collection(REWARD_ACCOUNTS).orderBy("pointsBalance", "desc").limit(20).get();

  return {
    counts: { earn, redeem, expire, adjust },
    topAccounts: accounts.docs.map((d) => ({
      userId: d.id,
      points: Number(d.data().pointsBalance || 0),
      lifetimeEarned: Number(d.data().lifetimeEarned || 0),
      lifetimeRedeemed: Number(d.data().lifetimeRedeemed || 0),
    })),
  };
});

/** 7) انتهاء صلاحية النقاط — مهمة يومية محدودة (دفعات صغيرة). */
export const expireRewardPoints = onSchedule(
  { region: REGION, schedule: "every day 03:30", timeZone: "Asia/Hebron", memory: "512MiB", timeoutSeconds: 120 },
  async () => {
    const now = Timestamp.now();
    const due = await db.collection(POINTS_LEDGER)
      .where("type", "==", "EARN")
      .where("expired", "==", false)
      .where("expiresAt", "<=", now)
      .limit(150)
      .get();
    if (due.empty) return;

    for (const doc of due.docs) {
      const entry = doc.data();
      const userId = String(entry.userId || "");
      if (!userId) continue;
      await db.runTransaction(async (t) => {
        const fresh = await t.get(doc.ref);
        if (!fresh.exists || fresh.data()?.expired === true) return;
        const amount = Math.max(0, Number(fresh.data()?.points || 0));
        const accountRef = db.doc(`${REWARD_ACCOUNTS}/${userId}`);
        const accountSnap = await t.get(accountRef);
        const before = Math.max(0, Number(accountSnap.data()?.pointsBalance || 0));
        const after = Math.max(0, before - amount);
        const expireRef = db.doc(`${POINTS_LEDGER}/expire_${doc.id}`);
        t.set(expireRef, {
          id: expireRef.id, userId, type: "EXPIRE", points: -(before - after),
          balanceBefore: before, balanceAfter: after, reason: "انتهاء صلاحية النقاط",
          source: "scheduler", relatedEntryId: doc.id,
          idempotencyKey: expireRef.id, createdAt: Timestamp.now(),
        });
        t.update(doc.ref, { expired: true, expiredAt: Timestamp.now() });
        t.set(accountRef, { userId, pointsBalance: after, updatedAt: Timestamp.now() }, { merge: true });
        t.set(db.doc(`users/${userId}`), { points: after, updatedAt: Timestamp.now() }, { merge: true });
      });
    }
  },
);

// ---------------------------------------------------------------------------
// 8) الاستلام من المطعم — تأكيد الاستلام
// ---------------------------------------------------------------------------
/**
 * ✅ تحليل نسبة عمولة المطعم بترتيب أولويات صريح:
 *    1) النسبة المثبتة على الطلب نفسه (إن وُجدت)
 *    2) إعدادات المطعم `restaurantSettings/{id}.commissionPercent`
 *    3) الحقل القديم على مستند المطعم
 *    4) النسبة العامة في `platformSettings/finance`
 *    5) صفر (بلا عمولة) — لا نخترع نسبة.
 */
function resolveCommissionPercent(input: {
  orderPercent?: unknown;
  settings: Record<string, any>;
  restaurant: Record<string, any>;
  finance: Record<string, any>;
}): number {
  const candidates: unknown[] = [
    input.orderPercent,
    input.settings?.commissionPercent,
    input.restaurant?.commissionPercent,
    input.finance?.defaultCommissionPercent,
    input.finance?.commissionPercent,
  ];
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined || candidate === "") continue;
    const value = Number(candidate);
    if (!Number.isFinite(value)) continue;
    return Math.min(100, Math.max(0, round2(value)));
  }
  return 0;
}
export const confirmPickupOrder = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  rateLimit(uid, "confirmPickup", 10, 60_000);

  const { orderId } = (request.data || {}) as { orderId?: string };
  if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

  const role = await loadRole(uid);
  const orderRef = db.doc(`orders/${orderId}`);

  const outcome = await db.runTransaction(async (t) => {
    const snap = await t.get(orderRef);
    if (!snap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
    const order = snap.data()!;

    if (order.fulfillmentMode !== "pickup") {
      throw new HttpsError("failed-precondition", "هذا الطلب ليس طلب استلام");
    }
    if (order.userId !== uid && !isFullAdminRole(role)) {
      throw new HttpsError("permission-denied", "يمكنك تأكيد استلام طلباتك فقط");
    }
    if (order.status !== "Ready") {
      throw new HttpsError("failed-precondition", "لا يمكن تأكيد الاستلام قبل أن يصبح الطلب جاهزاً");
    }

    const now = Timestamp.now();
    const subtotal = round2(Number(order.subtotal) || 0);
    const discount = round2(Number(order.discount) || 0);

    // ✅ نسبة العمولة: من إعدادات المطعم ثم المستند القديم ثم الإعداد العام
    //    (كانت تُقرأ من الطلب فقط فتصبح 0% لطلبات الاستلام قبل التسليم)
    const [restaurantSnap, settingsSnap, financeSnap] = await Promise.all([
      t.get(db.doc(`restaurants/${order.restaurantId}`)),
      t.get(db.doc(`restaurantSettings/${order.restaurantId}`)),
      t.get(db.doc("platformSettings/finance")),
    ]);
    const commissionPercent = resolveCommissionPercent({
      orderPercent: order.commissionPercent ?? order.financials?.commissionPercent,
      settings: settingsSnap.data() || {},
      restaurant: restaurantSnap.data() || {},
      finance: financeSnap.data() || {},
    });
    const commissionAmount = round2(Math.max(0, subtotal - discount) * (commissionPercent / 100));
    const restaurantPayable = round2(Math.max(0, subtotal - discount - commissionAmount));
    const total = round2(Math.max(0, subtotal - discount) + Math.max(0, Number(order.pickupFee) || 0));
    const tipDeclared = round2(Number(order?.tip?.declared) || 0);

    // ✅ قراءات النقاط أولاً — Firestore يمنع أي قراءة معاملة بعد أول كتابة
    const preparedPoints = await prepareOrderPoints(t, {
      orderId, order: { ...order, total }, userId: order.userId, now,
    }).catch((e) => {
      console.error("[points] تعذّر تحضير النقاط:", e);
      return null;
    });

    t.update(orderRef, {
      status: "Delivered",
      updatedAt: now,
      deliveredAt: now,
      pickedUpAt: now,
      paymentStatus: "cash_collected",
      cashCollected: total,
      statusHistory: [
        ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
        { status: "Delivered", at: now, by: uid, role: isFullAdminRole(role) ? "admin" : "customer", reason: "تأكيد استلام الطلب" },
      ],
      pickupProof: {
        confirmedBy: uid,
        confirmedByRole: isFullAdminRole(role) ? "admin" : "customer",
        confirmedAt: now,
      },
      financials: {
        orderTotal: total, customerPaid: total, restaurantPayable,
        platformCommission: commissionAmount, commissionPercent,
        deliveryFee: 0, courierEarning: 0, courierCashDueToAdmin: 0, cashVariance: 0,
      },
    });

    // محفظة المطعم — لا مندوب ولا رسم توصيل
    t.set(db.doc(`restaurantWallets/${order.restaurantId}`), {
      restaurantId: order.restaurantId,
      pendingBalance: FieldValue.increment(restaurantPayable),
      lifetimeEarned: FieldValue.increment(restaurantPayable),
      updatedAt: now,
    }, { merge: true });
    t.set(db.doc("platformWallet/main"), {
      commissionRevenue: FieldValue.increment(commissionAmount),
      ordersCount: FieldValue.increment(1),
      updatedAt: now,
    }, { merge: true });
    t.set(db.doc(`ledger/${orderId}`), {
      entryId: orderId, type: "pickup_delivered", orderId,
      restaurantId: order.restaurantId, restaurantName: order.restaurantName || null,
      fulfillmentMode: "pickup", subtotal, discount, deliveryFee: 0,
      orderTotal: total, customerPaid: total, paymentMethod: "CASH", paymentStatus: "cash_collected",
      platformCommission: commissionAmount, commissionPercent,
      restaurantPayable, courierEarning: 0, courierCashDueToAdmin: 0, cashVariance: 0,
      tipDeclared, postedBy: uid, createdAt: now,
    }, { merge: true });
    t.set(db.doc(`orderBoard/${orderId}`), { available: false, updatedAt: now }, { merge: true });

    // ✅ النقاط تُمنح هنا فقط بعد اكتمال الطلب فعلياً (كتابة بعد كل القراءات)
    const pointsAwarded = applyPreparedPointWrites(t, preparedPoints);
    return { pointsAwarded, total };
  });

  await db.doc(`orders/${orderId}`).set(
    { pointsAwarded: outcome.pointsAwarded },
    { merge: true },
  ).catch(() => undefined);

  // ✅ إغلاق حجز كود الخصم كـ«مستهلك» تماماً كما في مسار التوصيل
  await finalizePromoRedemption(orderId, "consumed");

  return { ok: true, ...outcome };
});

// ---------------------------------------------------------------------------
// 9) التقييمات — مطعم ومندوب (نقاط فرعية + تعديل إداري)
// ---------------------------------------------------------------------------
interface RatingInput {
  orderId?: string; targetType?: "restaurant" | "driver";
  stars?: number; comment?: string;
  scores?: Record<string, number>;
}

export const rateOrderDetailed = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  rateLimit(uid, "rateOrder", 15, 60_000);

  const { orderId, targetType = "restaurant", stars, comment, scores } = (request.data || {}) as RatingInput;
  if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");
  const starCount = Math.floor(Number(stars));
  if (!Number.isFinite(starCount) || starCount < 1 || starCount > 5) {
    throw new HttpsError("invalid-argument", "التقييم يجب أن يكون من 1 إلى 5 نجوم");
  }
  const cfg = await loadFeatures();
  if (targetType === "restaurant" && !cfg.ratings.restaurantEnabled) {
    throw new HttpsError("failed-precondition", "تقييم المطاعم معطّل حالياً");
  }
  if (targetType === "driver" && !cfg.ratings.driverEnabled) {
    throw new HttpsError("failed-precondition", "تقييم المندوبين معطّل حالياً");
  }
  const cleanComment = typeof comment === "string" ? comment.trim().slice(0, 300) : "";
  const allowed = targetType === "driver" ? cfg.ratings.driverSubScores : cfg.ratings.restaurantSubScores;
  const cleanScores: Record<string, number> = {};
  for (const key of allowed) {
    const v = Math.floor(Number((scores || {})[key]));
    if (Number.isFinite(v) && v >= 1 && v <= 5) cleanScores[key] = v;
  }

  const orderRef = db.doc(`orders/${orderId}`);
  const collection = targetType === "driver" ? "driverRatings" : "ratings";
  const ratingRef = db.doc(`${collection}/${orderId}`);

  const result = await db.runTransaction(async (t) => {
    const orderSnap = await t.get(orderRef);
    if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
    const order = orderSnap.data()!;
    if (order.userId !== uid) throw new HttpsError("permission-denied", "يمكنك تقييم طلباتك فقط");
    if (order.status !== "Delivered") throw new HttpsError("failed-precondition", "يمكن التقييم بعد اكتمال الطلب");
    if (targetType === "driver") {
      if (order.fulfillmentMode === "pickup" || !order.courierId) {
        throw new HttpsError("failed-precondition", "لا يوجد مندوب مرتبط بهذا الطلب");
      }
    }

    const existing = await t.get(ratingRef);
    if (existing.exists && existing.data()?.hidden !== true) {
      throw new HttpsError("already-exists", "تم تقييم هذا الطلب مسبقاً");
    }
    // ✅ استبدال تقييم مخفي لا يزيد العدّاد (كان يضخّم متوسط المطعم/المندوب)
    const replacingHidden = existing.exists && existing.data()?.hidden === true;

    const now = Timestamp.now();
    t.set(ratingRef, {
      id: orderId, orderId, targetType,
      restaurantId: order.restaurantId || null,
      courierId: targetType === "driver" ? order.courierId : null,
      userId: uid, stars: starCount, scores: cleanScores, comment: cleanComment,
      hidden: false, reports: 0, createdAt: now, updatedAt: now,
    }, { merge: false });

    // متوسط المطعم — يجب أن يبقى متوافقاً مع الحقل القديم rating/ratingCount
    if (targetType === "restaurant") {
      const restSnap = await t.get(db.doc(`restaurants/${order.restaurantId}`));
      const prevCount = Math.max(0, Number(restSnap.data()?.ratingCount || 0));
      const prevAvg = Number(restSnap.data()?.rating || 0);
      if (replacingHidden) {
        t.set(db.doc(`restaurants/${order.restaurantId}`), { updatedAt: now }, { merge: true });
      } else {
        const nextCount = prevCount + 1;
        const nextAvg = round2((prevAvg * prevCount + starCount) / nextCount);
        t.set(db.doc(`restaurants/${order.restaurantId}`), {
          rating: nextAvg, ratingCount: nextCount, updatedAt: now,
        }, { merge: true });
      }
    } else {
      const driverRef = db.doc(`users/${order.courierId}`);
      const driverSnap = await t.get(driverRef);
      const prevCount = Math.max(0, Number(driverSnap.data()?.driverRatingCount || 0));
      const prevAvg = Number(driverSnap.data()?.driverRating || 0);
      if (!replacingHidden) {
        const nextCount = prevCount + 1;
        const nextAvg = round2((prevAvg * prevCount + starCount) / nextCount);
        t.set(driverRef, { driverRating: nextAvg, driverRatingCount: nextCount }, { merge: true });
      }
    }

    t.set(orderRef, targetType === "driver"
      ? { driverRatedAt: now }
      : { ratedAt: now, ratingStars: starCount }, { merge: true });

    return { ok: true as const };
  });

  return result;
});

/** الإبلاغ عن تقييم + الإخفاء التلقائي عند تجاوز الحد. */
export const reportRating = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  rateLimit(uid, "reportRating", 10, 60_000);
  const cfg = await loadFeatures();
  if (!cfg.ratings.allowReport) throw new HttpsError("failed-precondition", "الإبلاغ غير متاح");

  const { ratingId, targetType = "restaurant", reason } = (request.data || {}) as
    { ratingId?: string; targetType?: "restaurant" | "driver"; reason?: string };
  if (!ratingId) throw new HttpsError("invalid-argument", "معرّف التقييم مطلوب");
  const collection = targetType === "driver" ? "driverRatings" : "ratings";
  const ref = db.doc(`${collection}/${ratingId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "التقييم غير موجود");

  await db.collection("ratingReports").add({
    ratingId, targetType, reason: String(reason || "").slice(0, 200),
    reportedBy: uid, createdAt: Timestamp.now(),
  });
  await ref.set({ reports: FieldValue.increment(1) }, { merge: true });
  return { ok: true };
});

/** إخفاء/إظهار تقييم بصلاحية إدارية + سبب + سجل تدقيق. */
export const moderateRating = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  await requireAdmin(uid);
  const { ratingId, targetType = "restaurant", hidden, reason } = (request.data || {}) as
    { ratingId?: string; targetType?: "restaurant" | "driver"; hidden?: boolean; reason?: string };
  if (!ratingId) throw new HttpsError("invalid-argument", "معرّف التقييم مطلوب");
  const cleanReason = String(reason || "").trim().slice(0, 200);
  if (cleanReason.length < 3) throw new HttpsError("invalid-argument", "سبب الإجراء مطلوب");

  const collection = targetType === "driver" ? "driverRatings" : "ratings";
  await db.doc(`${collection}/${ratingId}`).set({
    hidden: hidden === true,
    moderatedBy: uid,
    moderatedAt: Timestamp.now(),
    moderationReason: cleanReason,
  }, { merge: true });
  await writeAudit(uid, hidden ? "rating.hide" : "rating.show", `${collection}/${ratingId}`, { reason: cleanReason });
  return { ok: true };
});

// ---------------------------------------------------------------------------
// 10) الإكراميات النقدية
// ---------------------------------------------------------------------------
/** تأكيد المندوب استلام الإكرامية نقداً — لا تدخل محفظته ولا إيراد المنصة. */
export const confirmTip = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  rateLimit(uid, "confirmTip", 20, 60_000);

  const { orderId, received } = (request.data || {}) as { orderId?: string; received?: number };
  if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

  const cfg = await loadFeatures();
  if (!cfg.tips.enabled) throw new HttpsError("failed-precondition", "الإكراميات غير مفعّلة");

  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
  const order = orderSnap.data()!;
  const role = await loadRole(uid);
  if (order.courierId !== uid && !isFullAdminRole(role)) {
    throw new HttpsError("permission-denied", "فقط مندوب الطلب يمكنه تأكيد الإكرامية");
  }
  if (order.status !== "Delivered") throw new HttpsError("failed-precondition", "الطلب لم يُسلَّم بعد");
  if (order.fulfillmentMode === "pickup") {
    throw new HttpsError("failed-precondition", "طلبات الاستلام لا تتضمن مندوباً ولا إكرامية");
  }

  const declared = round2(Number(order?.tip?.declared) || 0);
  if (declared <= 0) throw new HttpsError("failed-precondition", "لا توجد إكرامية مُعلنة على هذا الطلب");
  const amount = received === undefined ? declared : round2(Number(received));
  if (!Number.isFinite(amount) || amount < 0 || amount > 500) {
    throw new HttpsError("invalid-argument", "مبلغ الإكرامية غير صالح");
  }
  // ✅ لا يمكن تأكيد تحصيل أكثر من المُعلن (يمنع تضخيم مبلغ الإكرامية)
  if (amount > declared) {
    throw new HttpsError("invalid-argument", "المبلغ المُحصَّل لا يمكن أن يتجاوز الإكرامية المُعلنة");
  }

  // ✅ تأكيد آمن ضد التكرار: نحفظ تاريخ الإنشاء الأصلي ولا نعيد كتابته
  const tipRef = db.doc(`tips/${orderId}`);
  const tipSnap = await tipRef.get();
  const now = Timestamp.now();
  const alreadyConfirmed = tipSnap.exists && tipSnap.data()?.status === "confirmed";
  await tipRef.set({
    orderId, courierId: order.courierId || null, userId: order.userId || null,
    declaredAmount: declared,
    status: "confirmed" as const,
    confirmedAmount: amount,
    confirmedBy: uid,
    confirmedAt: tipSnap.data()?.confirmedAt ?? now,
    updatedAt: now,
    ...(tipSnap.exists ? {} : { createdAt: now }),
    confirmCount: FieldValue.increment(1),
  }, { merge: true });
  if (alreadyConfirmed) {
    return { ok: true, declared, confirmed: amount, duplicate: true };
  }
  await db.doc(`orders/${orderId}`).set({
    tip: { declared, confirmed: amount, status: "confirmed", confirmedAt: now },
  }, { merge: true });

  return { ok: true, declared, confirmed: amount };
});

// ---------------------------------------------------------------------------
// 11) المحادثة داخل الطلب (order-scoped chat)
// ---------------------------------------------------------------------------
//    • محصورة بطلب واحد ومشاركين معروفين من مستند الطلب فقط.
//    • الكتابة من الخادم حصراً (قواعد Firestore تمنع الكتابة من المتصفح).
//    • حدّ معدّل لكل مرسل + طول رسالة أقصى + منع الرسائل بعد إغلاق الطلب.
//    • لا تُستخدم أي خدمة محادثة مدفوعة — Firestore فقط (انظر دراسة التكلفة).
// ✅ المحادثة تُغلق عند أي حالة نهائية: التسليم أو الإلغاء أو الرفض
const CHAT_CLOSED_STATUSES = ["Cancelled", "Rejected", "Delivered"];
const CHAT_OPEN_STATUSES = [
  "Scheduled", "Pending", "Accepted", "Preparing", "Ready",
  "Assigned", "PickedUp", "OnTheWay", "OutForDelivery",
];

function chatRoleFor(input: {
  uid: string; order: Record<string, any>; role: string | null; isOwner: boolean; isStaff: boolean;
}): "customer" | "courier" | "vendor" | "admin" | null {
  const { uid, order, role, isOwner, isStaff } = input;
  if (order.userId === uid) return "customer";
  if (order.courierId === uid) return "courier";
  if (isOwner || isStaff) return "vendor";
  if (isFullAdminRole(role)) return "admin";
  return null;
}

export const sendOrderMessage = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  const cfg = await loadFeatures();
  if (!cfg.chat.enabled) throw new HttpsError("failed-precondition", "المحادثة غير متاحة حالياً");

  const { orderId, text } = (request.data || {}) as { orderId?: string; text?: string };
  if (!orderId || typeof orderId !== "string") throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

  // ✅ الحدود من إعدادات الإدارة (وليست ثوابت في الكود)
  const maxLength = clampInt(cfg.chat.maxMessageLength, 50, 2000) || 500;
  const perMinute = clampInt(cfg.chat.messagesPerMinute, 1, 60) || 12;
  const perOrder = clampInt(cfg.chat.maxPerOrder, 1, 500) || 60;

  const clean = typeof text === "string" ? text.trim().slice(0, maxLength) : "";
  if (clean.length === 0) throw new HttpsError("invalid-argument", "الرسالة فارغة");

  // ✅ حدّ موزّع في Firestore (يعمل بين كل النسخ) + حدّ ذاكرة كطبقة أولى.
  //    التكلفة: قراءة + كتابة واحدة لكل رسالة على مستند عدّاد مؤقت.
  rateLimit(uid, `chat:${orderId}`, perMinute, 60_000);
  await assertDurableRateLimit(uid, "chatMessage", perMinute, 60_000);
  await bumpResourceCounter(`chatOrder_${orderId}`, perOrder, 24 * 60 * 60_000);

  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
  const order = orderSnap.data()!;
  if (CHAT_CLOSED_STATUSES.includes(order.status)
      || !CHAT_OPEN_STATUSES.includes(order.status)) {
    throw new HttpsError("failed-precondition", "انتهت المحادثة مع إغلاق الطلب");
  }

  const userSnap = await db.doc(`users/${uid}`).get();
  const role = (userSnap.data()?.role as string | null) ?? null;
  let isOwner = false;
  let isStaff = false;
  if (role === "vendor" || role === "staff") {
    const restSnap = await db.doc(`restaurants/${order.restaurantId}`).get();
    const restData = restSnap.data() || {};
    // ✅ المطعم/الموظف يصل فقط لمحادثات مطعمه هو (مقارنة صريحة بالمعرّف)
    if (role === "vendor") isOwner = restData.ownerId === uid;
    else if (role === "staff") {
      isStaff = userSnap.data()?.restaurantId === order.restaurantId;
    }
  }
  const senderRole = chatRoleFor({ uid, order, role, isOwner, isStaff });
  if (!senderRole) throw new HttpsError("permission-denied", "لا يمكنك مراسلة هذا الطلب");

  const now = Timestamp.now();
  const messageRef = db.collection(`orders/${orderId}/messages`).doc();
  await messageRef.set({
    id: messageRef.id,
    orderId,
    senderId: uid,
    senderRole,
    text: clean,
    createdAt: now,
  });
  await db.doc(`orders/${orderId}`).set({
    lastMessageAt: now,
    lastMessagePreview: clean.slice(0, 80),
    lastMessageBy: senderRole,
  }, { merge: true });

  // ✅ إشعار للطرف الآخر (لا يُرسل للمرسل نفسه) — بلا محتوى حساس دائم
  const recipient =
    senderRole === "customer"
      ? order.courierId || null
      : order.userId || null;
  if (recipient && recipient !== uid) {
    try {
      await db.collection("notifications").add({
        userId: recipient,
        title: "رسالة جديدة على الطلب 💬",
        body: clean.slice(0, 90),
        orderId,
        type: "order_message",
        createdAt: now,
        read: false,
      });
    } catch (e) {
      console.warn("[chat] فشل إشعار المستلم:", e);
    }
  }

  return { ok: true, messageId: messageRef.id };
});

/** عدّاد قراءة بسيط: يسجّل أن الطرف فتح المحادثة (بلا كتابة نصية من العميل). */
export const markOrderChatRead = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  const { orderId } = (request.data || {}) as { orderId?: string };
  if (!orderId) throw new HttpsError("invalid-argument", "معرّف الطلب مطلوب");

  const cfg = await loadFeatures();
  if (!cfg.chat.enabled) throw new HttpsError("failed-precondition", "المحادثة غير متاحة حالياً");

  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
  const order = orderSnap.data()!;

  // ✅ نفس فحص المشاركة المستخدم في الإرسال (عميل/مندوب/مطعم أو موظفه/إدارة)
  const userSnap = await db.doc(`users/${uid}`).get();
  const role = (userSnap.data()?.role as string | null) ?? null;
  let isOwner = false;
  let isStaff = false;
  if (role === "vendor" || role === "staff") {
    const restSnap = await db.doc(`restaurants/${order.restaurantId}`).get();
    if (role === "vendor") isOwner = restSnap.data()?.ownerId === uid;
    else isStaff = userSnap.data()?.restaurantId === order.restaurantId;
  }
  const senderRole = chatRoleFor({ uid, order, role, isOwner, isStaff });
  if (!senderRole) throw new HttpsError("permission-denied", "لا يمكنك الوصول لهذه المحادثة");
  await db.doc(`orders/${orderId}`).set({
    chatReadBy: FieldValue.arrayUnion(uid),
  }, { merge: true });
  return { ok: true };
});

/** إحصاءات الإكراميات للإدارة (بلا أسماء). */
export const getTipsStats = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  const role = await loadRole(uid);
  if (!isFinanceRole(role)) throw new HttpsError("permission-denied", "للمالية/الإدارة فقط");

  const since = Timestamp.fromMillis(Date.now() - 30 * 86_400_000);
  const recent = await db.collection("tips").where("createdAt", ">=", since).limit(300).get();
  let declared = 0, confirmed = 0, confirmedCount = 0;
  recent.docs.forEach((d) => {
    declared += Number(d.data().declaredAmount || 0);
    if (d.data().status === "confirmed") {
      confirmed += Number(d.data().confirmedAmount || 0);
      confirmedCount += 1;
    }
  });
  return {
    last30Days: { declared: round2(declared), confirmed: round2(confirmed), confirmedCount, orders: recent.size },
  };
});
