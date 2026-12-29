// src/lib/rewards.ts
// ============================================================================
// الاتصال بدوال المكافآت والتقييمات والإكراميات من الواجهة.
// كل المبالغ والحدود تُقرأ من الخادم — لا يُبنى أي رصيد على العميل.
// ============================================================================
import { getFunctions, httpsCallable } from "firebase/functions";
import app from "./firebase";

const REGION = "europe-west1";
const functionsRegional = getFunctions(app, REGION);

export function extractErrorMessage(error: unknown, fallback: string): string {
  const message = (error as { message?: string })?.message;
  if (typeof message === "string" && message.trim()) {
    // Firebase يضيف بادئة "FirebaseError: " — ننظّفها للعرض
    return message.replace(/^FirebaseError:\s*/i, "").replace(/^functions\/[a-z-]+:\s*/i, "").trim();
  }
  return fallback;
}

export interface RewardsLedgerEntry {
  id: string;
  type: "EARN" | "REDEEM" | "REFUND" | "EXPIRE" | "ADJUSTMENT" | "REVERSAL" | "BONUS";
  points: number;
  discount: number | null;
  reason: string;
  orderId: string | null;
  at: number | null;
  expiresAt: number | null;
  expired: boolean;
}

export interface RewardsOverview {
  enabled: boolean;
  programName: string;
  programDescription: string;
  pointsBalance: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  pointValue: number;
  estimatedValue: number;
  minRedeemPoints: number;
  pointsPerCurrency: number;
  minOrderForPoints: number;
  pointsExpiryDays: number;
  allowPickupEarn: boolean;
  progress: {
    deliveredOrders: number;
    streakCount: number;
    /** طول السلسلة الحالية فعلياً (طلبات متتالية داخل النافذة الزمنية) */
    currentStreak?: number;
    streakWindowDays?: number;
    remainingToStreak: number;
    streakBonus: number;
    streakEligible?: boolean;
    firstOrderBonus: number;
    firstOrderAvailable?: boolean;
  };
  campaigns: Array<{ id: string; name: string; multiplier: number; startAt: number | null; endAt: number | null }>;
  ledger: RewardsLedgerEntry[];
}

const rewardsOverviewFn = httpsCallable<Record<string, never>, RewardsOverview>(
  functionsRegional,
  "getRewardsOverview",
);

export async function fetchRewardsOverview(): Promise<
  { ok: true; data: RewardsOverview } | { ok: false; message: string }
> {
  try {
    const res = await rewardsOverviewFn({});
    return { ok: true, data: res.data };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تحميل نقاطك") };
  }
}

// ---------------------------------------------------------------------------
// التقييمات
// ---------------------------------------------------------------------------
export interface RateOrderPayload {
  orderId: string;
  targetType: "restaurant" | "driver";
  stars: number;
  comment?: string;
  scores?: Record<string, number>;
}

const rateDetailedFn = httpsCallable<RateOrderPayload, { ok: boolean }>(
  functionsRegional,
  "rateOrderDetailed",
);

export async function rateOrderDetailed(
  payload: RateOrderPayload,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await rateDetailedFn(payload);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر إرسال التقييم") };
  }
}

const reportRatingFn = httpsCallable<
  { ratingId: string; targetType: "restaurant" | "driver"; reason?: string },
  { ok: boolean }
>(functionsRegional, "reportRating");

export async function reportRating(
  ratingId: string,
  targetType: "restaurant" | "driver",
  reason?: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await reportRatingFn({ ratingId, targetType, reason });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر إرسال البلاغ") };
  }
}

const moderateRatingFn = httpsCallable<
  { ratingId: string; targetType: "restaurant" | "driver"; hidden: boolean; reason: string },
  { ok: boolean }
>(functionsRegional, "moderateRating");

export async function moderateRating(
  ratingId: string,
  targetType: "restaurant" | "driver",
  hidden: boolean,
  reason: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await moderateRatingFn({ ratingId, targetType, hidden, reason });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تنفيذ الإجراء") };
  }
}

// ---------------------------------------------------------------------------
// الاستلام من المطعم
// ---------------------------------------------------------------------------
const confirmPickupFn = httpsCallable<
  { orderId: string },
  { ok: boolean; total: number; pointsAwarded: number }
>(functionsRegional, "confirmPickupOrder");

export async function confirmPickupOrder(
  orderId: string,
): Promise<{ ok: true; total: number; pointsAwarded: number } | { ok: false; message: string }> {
  try {
    const res = await confirmPickupFn({ orderId });
    return { ok: true, total: res.data.total, pointsAwarded: res.data.pointsAwarded };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تأكيد الاستلام") };
  }
}

// ---------------------------------------------------------------------------
// الإكراميات النقدية
// ---------------------------------------------------------------------------
const confirmTipFn = httpsCallable<{ orderId: string; received?: number }, { ok: boolean; confirmed: number }>(
  functionsRegional,
  "confirmTip",
);

export async function confirmTip(
  orderId: string,
  received?: number,
): Promise<{ ok: true; confirmed: number } | { ok: false; message: string }> {
  try {
    const res = await confirmTipFn({ orderId, received });
    return { ok: true, confirmed: res.data.confirmed };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تأكيد الإكرامية") };
  }
}

// ---------------------------------------------------------------------------
// الإدارة: إحصاءات ومهام
// ---------------------------------------------------------------------------
export interface RewardsAdminStats {
  counts: { earn: number; redeem: number; expire: number; adjust: number };
  topAccounts: Array<{ userId: string; points: number; lifetimeEarned: number; lifetimeRedeemed: number }>;
}

const rewardsStatsFn = httpsCallable<Record<string, never>, RewardsAdminStats>(
  functionsRegional,
  "getRewardsAdminStats",
);

export async function fetchRewardsAdminStats(): Promise<
  { ok: true; data: RewardsAdminStats } | { ok: false; message: string }
> {
  try {
    const res = await rewardsStatsFn({});
    return { ok: true, data: res.data };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تحميل إحصاءات المكافآت") };
  }
}

const adjustPointsFn = httpsCallable<
  { userId: string; points: number; reason: string },
  { ok: boolean; before: number; after: number }
>(functionsRegional, "adjustUserPoints");

export async function adjustUserPoints(
  userId: string,
  points: number,
  reason: string,
): Promise<{ ok: true; before: number; after: number } | { ok: false; message: string }> {
  try {
    const res = await adjustPointsFn({ userId, points, reason });
    return { ok: true, before: res.data.before, after: res.data.after };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تعديل النقاط") };
  }
}

const tipsStatsFn = httpsCallable<
  Record<string, never>,
  { last30Days: { declared: number; confirmed: number; confirmedCount: number; orders: number } }
>(functionsRegional, "getTipsStats");

export async function fetchTipsStats(): Promise<
  { ok: true; data: { declared: number; confirmed: number; confirmedCount: number; orders: number } } | { ok: false; message: string }
> {
  try {
    const res = await tipsStatsFn({});
    return { ok: true, data: res.data.last30Days };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر تحميل إحصاءات الإكراميات") };
  }
}

const updateFeaturesFn = httpsCallable<Record<string, unknown>, { ok: boolean; features: unknown }>(
  functionsRegional,
  "updateFeatureSettings",
);

export async function updateFeatureSettings(
  patch: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await updateFeaturesFn(patch);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: extractErrorMessage(error, "تعذّر حفظ الإعدادات") };
  }
}
