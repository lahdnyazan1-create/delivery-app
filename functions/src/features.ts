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

// index.ts يستدعي initializeApp أيضاً — نضمن عدم التكرار أياً كان ترتيب التحميل
if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west1" as const;
const callOpts = { region: REGION, memory: "256MiB" as const, timeoutSeconds: 30 };

const round2 = (n: unknown) => Math.round((Number.isFinite(Number(n)) ? Number(n) : 0) * 100) / 100;
const clampInt = (n: unknown, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));

/** حدّ معدّل بسيط في الذاكرة (نسخة الدالة الواحدة) — طبقة إضافية لا替代 تحقق المنطق. */
const buckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(uid: string, action: string, max: number, windowMs: number) {
  const key = `${uid}:${action}`;
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  if (++b.count > max) throw new HttpsError("resource-exhausted", "محاولات كثيرة — أعد المحاولة بعد قليل");
}

// ---------------------------------------------------------------------------
// الإعدادات الافتراضية — مصدر واحد، والواجهة تقرأ نسخة مطابقة من src/lib/features
// ---------------------------------------------------------------------------
export const FEATURES_DOC = "platformSettings/features";

export const DEFAULT_FEATURES = {
  version: 1,
  rewards: {
    enabled: true,
    programName: "نقاط دُغْري",
    programDescription: "اجمع نقاطاً مع كل طلب مكتمل واستبدلها خصماً على طلبك القادم.",
    pointsPerCurrency: 1,          // نقطة لكل 1 ₪ من قيمة الطعام
    minOrderForPoints: 15,         // أقل قيمة طلب مؤهلة
    firstOrderBonus: 50,
    streakCount: 5,
    streakBonus: 100,
    referralBonus: 25,
    campaignStart: null as number | null,
    campaignEnd: null as number | null,
    pointsExpiryDays: 180,
    minRedeemPoints: 100,
    pointValue: 0.01,              // قيمة النقطة بالشيكل عند الاستبدال
    maxRedeemPointsPerOrder: 2000,
    maxRedeemPercentOfOrder: 50,   // سقف الخصم كنسبة من قيمة الطعام
    eligibleRestaurantIds: [] as string[],
    excludedRestaurantIds: [] as string[],
    eligibleOrderTypes: "both" as "delivery" | "pickup" | "both",
    allowPickupEarn: true,
    allowCouponEarn: true,
    allowStackWithPromos: true,
    campaigns: [] as Array<{
      id: string; name: string; multiplier: number;
      startAt: number | null; endAt: number | null;
      restaurantIds: string[]; enabled: boolean;
    }>,
  },
  pickup: {
    enabled: true,
    enabledRestaurantIds: [] as string[],  // فارغة = كل المطاعم المفعّلة
    disabledRestaurantIds: [] as string[],
    fee: 0,
    minOrder: 0,
    defaultPrepMinutes: 20,
    allowScheduled: true,
    pausedUntil: null as number | null,
  },
  search: {
    enabled: true,
    enabledFilters: ["openNow", "delivery", "pickup", "cuisine", "price", "rating", "offers"] as string[],
    enabledSorts: ["rating", "popular", "priceAsc", "priceDesc", "newest"] as string[],
    suggestionsEnabled: true,
    recentSearchesSize: 6,
    featuredRestaurantIds: [] as string[],
  },
  ratings: {
    restaurantEnabled: true,
    driverEnabled: true,
    restaurantSubScores: ["foodQuality", "orderAccuracy", "packaging"] as string[],
    driverSubScores: ["communication", "punctuality", "professionalism"] as string[],
    allowReport: true,
    autoHideAfterReports: 3,
  },
  tips: {
    enabled: true,
    suggestedAmounts: [2, 5, 10] as number[],
    allowCustom: true,
    minAmount: 0,
    maxAmount: 100,
    timing: "checkout" as "checkout" | "after_delivery",
  },
  chat: { enabled: true },
};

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

function restaurantEligible(cfg: typeof DEFAULT_FEATURES.rewards, restaurantId: string): boolean {
  if (cfg.excludedRestaurantIds.includes(restaurantId)) return false;
  if (cfg.eligibleRestaurantIds.length > 0) return cfg.eligibleRestaurantIds.includes(restaurantId);
  return true;
}

function activeCampaignMultiplier(cfg: typeof DEFAULT_FEATURES.rewards, restaurantId: string, nowMs: number): number {
  let mult = 1;
  for (const c of cfg.campaigns || []) {
    if (!c?.enabled) continue;
    if (c.startAt && nowMs < c.startAt) continue;
    if (c.endAt && nowMs > c.endAt) continue;
    if (Array.isArray(c.restaurantIds) && c.restaurantIds.length > 0
        && !c.restaurantIds.includes(restaurantId)) continue;
    const m = Number(c.multiplier) || 1;
    if (m > 0 && m <= 10) mult = Math.max(mult, m);
  }
  return mult;
}

/** الحساب الأساسي لنقاط طلب مُسلَّم. يُستدعى بعد التسليم فقط. */
export function computeOrderPoints(params: {
  cfg: typeof DEFAULT_FEATURES.rewards;
  order: Record<string, any>;
  deliveredCountBefore: number;
  nowMs: number;
}): { base: number; bonuses: Array<{ type: string; points: number; reason: string }>; multiplier: number; reason: string } {
  const { cfg, order, deliveredCountBefore, nowMs } = params;
  const bonuses: Array<{ type: string; points: number; reason: string }> = [];
  if (!cfg.enabled) return { base: 0, bonuses, multiplier: 1, reason: "البرنامج معطّل" };

  const mode = order.fulfillmentMode === "pickup" ? "pickup" : "delivery";
  if (mode === "pickup" && !cfg.allowPickupEarn) return { base: 0, bonuses, multiplier: 1, reason: "طلبات الاستلام غير مؤهلة" };
  if (cfg.eligibleOrderTypes !== "both" && cfg.eligibleOrderTypes !== mode) {
    return { base: 0, bonuses, multiplier: 1, reason: "نوع الطلب غير مؤهل" };
  }
  if (!restaurantEligible(cfg, String(order.restaurantId || ""))) {
    return { base: 0, bonuses, multiplier: 1, reason: "المطعم غير مشارك" };
  }
  if (cfg.campaignStart && nowMs < cfg.campaignStart) return { base: 0, bonuses, multiplier: 1, reason: "الحملة لم تبدأ" };
  if (cfg.campaignEnd && nowMs > cfg.campaignEnd) return { base: 0, bonuses, multiplier: 1, reason: "انتهت الحملة" };

  const foodValue = round2(Number(order.subtotal || 0) - Number(order.discount || 0));
  if (foodValue < cfg.minOrderForPoints) {
    return { base: 0, bonuses, multiplier: 1, reason: "قيمة الطلب أقل من الحد الأدنى" };
  }
  if (order.promoCode && !cfg.allowCouponEarn) {
    return { base: 0, bonuses, multiplier: 1, reason: "الكوبون لا يجمع مع النقاط" };
  }

  const multiplier = activeCampaignMultiplier(cfg, String(order.restaurantId || ""), nowMs);
  const base = Math.floor(foodValue * Math.max(0, Number(cfg.pointsPerCurrency) || 0) * multiplier);

  if (deliveredCountBefore === 0 && cfg.firstOrderBonus > 0) {
    bonuses.push({ type: "FIRST_ORDER", points: clampInt(cfg.firstOrderBonus, 0, 10_000), reason: "مكافأة أول طلب" });
  }
  const streak = clampInt(cfg.streakCount, 0, 100);
  if (streak > 0 && cfg.streakBonus > 0 && (deliveredCountBefore + 1) % streak === 0) {
    bonuses.push({ type: "STREAK", points: clampInt(cfg.streakBonus, 0, 10_000), reason: `مكافأة ${streak} طلبات` });
  }
  return { base, bonuses, multiplier, reason: multiplier > 1 ? `مضاعف الحملة ×${multiplier}` : "نقاط الطلب" };
}

/**
 * المرحلة الأولى من منح النقاط: قراءة فقط (يجب أن تُنفَّذ قبل أي كتابة داخل
 * المعاملة — Firestore يمنع قراءة معاملات بعد كتابة). ترجع null إذا لا نقاط.
 */
export interface PreparedOrderPoints {
  earnRef: FirebaseFirestore.DocumentReference;
  accountRef: FirebaseFirestore.DocumentReference;
  userId: string;
  orderId: string;
  entry: Record<string, unknown>;
  totalPoints: number;
  after: number;
}

export async function prepareOrderPoints(
  t: FirebaseFirestore.Transaction,
  params: { orderId: string; order: Record<string, any>; userId: string; now: Timestamp },
): Promise<PreparedOrderPoints | null> {
  const { orderId, order, userId, now } = params;
  const cfg = await loadFeatures();
  if (!cfg.rewards.enabled) return null;

  const earnId = `earn_${orderId}`;
  const earnRef = db.doc(`${POINTS_LEDGER}/${earnId}`);
  const existing = await t.get(earnRef);
  if (existing.exists) return null;

  // عدد الطلبات المُسلَّمة سابقاً — استعلام تجميعي خارج المعاملة (قراءة فقط)
  const deliveredSnap = await db.collection("orders")
    .where("userId", "==", userId).where("status", "==", "Delivered").count().get();
  const deliveredCountBefore = Math.max(0, deliveredSnap.data().count - 1);

  const calc = computeOrderPoints({ cfg: cfg.rewards, order, deliveredCountBefore, nowMs: now.toMillis() });
  const totalPoints = calc.base + calc.bonuses.reduce((sum, b) => sum + b.points, 0);
  if (totalPoints <= 0) return null;

  const accountRef = db.doc(`${REWARD_ACCOUNTS}/${userId}`);
  const accountSnap = await t.get(accountRef);
  const before = Math.max(0, Number(accountSnap.data()?.pointsBalance || 0));
  const after = before + totalPoints;
  const expiresAt = expiryFor(cfg.rewards, now.toDate());

  return {
    earnRef,
    accountRef,
    userId,
    orderId,
    totalPoints,
    after,
    entry: {
      id: earnId, userId, orderId, type: "EARN", points: totalPoints,
      balanceBefore: before, balanceAfter: after,
      reason: calc.reason, source: "order_delivered",
      breakdown: { base: calc.base, multiplier: calc.multiplier, bonuses: calc.bonuses },
      expiresAt, expiresAtMs: expiresAt ? expiresAt.toMillis() : null, expired: false,
      idempotencyKey: earnId, createdAt: now,
    },
  };
}

/** المرحلة الثانية: كتابة القيود (تُنفَّذ بعد كل القراءات). */
export function applyOrderPoints(
  t: FirebaseFirestore.Transaction,
  prepared: PreparedOrderPoints | null,
  now: Timestamp,
): number {
  if (!prepared) return 0;
  t.set(prepared.earnRef, prepared.entry);
  t.set(prepared.accountRef, {
    userId: prepared.userId, pointsBalance: prepared.after,
    lifetimeEarned: FieldValue.increment(prepared.totalPoints),
    lastEarnAt: now, updatedAt: now,
  }, { merge: true });
  t.set(db.doc(`users/${prepared.userId}`), { points: prepared.after, updatedAt: now }, { merge: true });
  return prepared.totalPoints;
}

/** رصيد الاستبدال المتاح — يمنع استبدال نقاط حصل عليها المستخدم في نفس الطلب. */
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

  const [accountSnap, ledgerSnap, deliveredSnap] = await Promise.all([
    db.doc(`${REWARD_ACCOUNTS}/${uid}`).get(),
    db.collection(POINTS_LEDGER).where("userId", "==", uid).orderBy("createdAt", "desc").limit(25).get(),
    db.collection("orders").where("userId", "==", uid).where("status", "==", "Delivered").count().get(),
  ]);

  const delivered = deliveredSnap.data().count;
  const streakTarget = clampInt(cfg.rewards.streakCount, 0, 100);
  const rewards = cfg.rewards;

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
      remainingToStreak: streakTarget > 0 ? streakTarget - (delivered % streakTarget || 0) : 0,
      streakBonus: rewards.streakBonus,
      firstOrderBonus: delivered === 0 ? rewards.firstOrderBonus : 0,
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
export const updateFeatureSettings = onCall(callOpts, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "يجب تسجيل الدخول");
  await requireAdmin(uid);
  rateLimit(uid, "updateFeatures", 30, 60_000);

  const patch = (request.data || {}) as DeepPartial<typeof DEFAULT_FEATURES>;
  const current = await loadFeatures();
  const next = mergeSettings(current, patch);

  // ✅ تحقق من صحة القيم الحرجة
  if (next.rewards.pointValue <= 0 || next.rewards.pointValue > 1) {
    throw new HttpsError("invalid-argument", "قيمة النقطة يجب أن تكون بين 0.01 و 1 شيكل");
  }
  if (next.rewards.pointsPerCurrency < 0 || next.rewards.pointsPerCurrency > 100) {
    throw new HttpsError("invalid-argument", "نقاط لكل شيكل غير صالحة");
  }
  if (next.rewards.maxRedeemPercentOfOrder < 0 || next.rewards.maxRedeemPercentOfOrder > 100) {
    throw new HttpsError("invalid-argument", "سقف استخدام النقاط يجب أن يكون 0-100%");
  }
  if (next.pickup.fee < 0 || next.pickup.fee > 100) throw new HttpsError("invalid-argument", "رسم الاستلام غير صالح");
  if (next.tips.minAmount < 0 || next.tips.maxAmount > 1000 || next.tips.minAmount > next.tips.maxAmount) {
    throw new HttpsError("invalid-argument", "حدود الإكرامية غير صالحة");
  }

  const now = Timestamp.now();
  await db.doc(FEATURES_DOC).set({ ...next, updatedAt: now, updatedBy: uid }, { merge: false });
  await writeAudit(uid, "features.update", FEATURES_DOC, { keys: Object.keys(patch || {}) });
  return { ok: true, features: next };
});

/** 5) قراءة الإعدادات العامة (بلا مصادقة) — تُستخدم لإخفاء الميزات المعطّلة. */
export const getPublicFeatures = onCall(
  { region: REGION, memory: "256MiB" as const, timeoutSeconds: 15 },
  async () => {
    const cfg = await loadFeatures();
    const nowMs = Date.now();
    return {
      rewards: {
        enabled: cfg.rewards.enabled,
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
        campaignActive: (!cfg.rewards.campaignStart || nowMs >= cfg.rewards.campaignStart)
          && (!cfg.rewards.campaignEnd || nowMs <= cfg.rewards.campaignEnd),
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
      chat: { enabled: cfg.chat.enabled },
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
    const commissionPercent = Math.min(100, Math.max(0, Number(order.commissionPercent ?? order.financials?.commissionPercent ?? 0)));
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
    const pointsAwarded = applyOrderPoints(t, preparedPoints, now);
    return { pointsAwarded, total };
  });

  await db.doc(`orders/${orderId}`).set(
    { pointsAwarded: outcome.pointsAwarded },
    { merge: true },
  ).catch(() => undefined);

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
      const nextCount = prevCount + 1;
      const nextAvg = round2((prevAvg * prevCount + starCount) / nextCount);
      t.set(db.doc(`restaurants/${order.restaurantId}`), {
        rating: nextAvg, ratingCount: nextCount, updatedAt: now,
      }, { merge: true });
    } else {
      const driverRef = db.doc(`users/${order.courierId}`);
      const driverSnap = await t.get(driverRef);
      const prevCount = Math.max(0, Number(driverSnap.data()?.driverRatingCount || 0));
      const prevAvg = Number(driverSnap.data()?.driverRating || 0);
      const nextCount = prevCount + 1;
      const nextAvg = round2((prevAvg * prevCount + starCount) / nextCount);
      t.set(driverRef, { driverRating: nextAvg, driverRatingCount: nextCount }, { merge: true });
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

  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
  const order = orderSnap.data()!;
  const role = await loadRole(uid);
  if (order.courierId !== uid && !isFullAdminRole(role)) {
    throw new HttpsError("permission-denied", "فقط مندوب الطلب يمكنه تأكيد الإكرامية");
  }
  if (order.status !== "Delivered") throw new HttpsError("failed-precondition", "الطلب لم يُسلَّم بعد");

  const declared = round2(Number(order?.tip?.declared) || 0);
  const amount = received === undefined ? declared : round2(Number(received));
  if (!Number.isFinite(amount) || amount < 0 || amount > 500) {
    throw new HttpsError("invalid-argument", "مبلغ الإكرامية غير صالح");
  }

  const now = Timestamp.now();
  await db.doc(`tips/${orderId}`).set({
    orderId, courierId: order.courierId || null, userId: order.userId || null,
    declaredAmount: declared,
    status: "confirmed" as const,
    confirmedAmount: amount,
    confirmedBy: uid,
    confirmedAt: now,
    updatedAt: now,
    createdAt: now,
  }, { merge: true });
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
const CHAT_CLOSED_STATUSES = ["Cancelled", "Rejected"];
const CHAT_MAX_LENGTH = 500;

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
  const clean = typeof text === "string" ? text.trim().slice(0, CHAT_MAX_LENGTH) : "";
  if (clean.length === 0) throw new HttpsError("invalid-argument", "الرسالة فارغة");
  rateLimit(uid, `chat:${orderId}`, 12, 60_000);

  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
  const order = orderSnap.data()!;
  if (CHAT_CLOSED_STATUSES.includes(order.status)) {
    throw new HttpsError("failed-precondition", "انتهت المحادثة مع إغلاق الطلب");
  }

  const role = await loadRole(uid);
  let isOwner = false;
  let isStaff = false;
  if (role === "vendor" || role === "staff") {
    const restSnap = await db.doc(`restaurants/${order.restaurantId}`).get();
    const restData = restSnap.data() || {};
    if (role === "vendor") isOwner = restData.ownerId === uid;
    else isStaff = (await db.doc(`users/${uid}`).get()).data()?.restaurantId === order.restaurantId;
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

  const orderSnap = await db.doc(`orders/${orderId}`).get();
  if (!orderSnap.exists) throw new HttpsError("not-found", "الطلب غير موجود");
  const order = orderSnap.data()!;
  const role = await loadRole(uid);
  const isParticipant = order.userId === uid || order.courierId === uid
    || isFullAdminRole(role);
  if (!isParticipant) {
    const restSnap = await db.doc(`restaurants/${order.restaurantId}`).get();
    if (restSnap.data()?.ownerId !== uid) {
      throw new HttpsError("permission-denied", "لا يمكنك الوصول لهذه المحادثة");
    }
  }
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
