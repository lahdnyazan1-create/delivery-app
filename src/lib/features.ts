// src/lib/features.ts
// ============================================================================
// إعدادات ميزات المنصة — النسخة العامة للواجهة.
// • المصدر الحقيقي على الخادم: platformSettings/features عبر getPublicFeatures.
// • الافتراضيات تأتي من `featureDefaults` (مصدر واحد مشترك مع Cloud Functions)
//   وهناك اختبار يقارن النسختين حرفياً.
// • ✅ سياسة «مغلق عند الفشل»: إن فشل تحميل الإعدادات ولم توجد نسخة موثوقة
//   محفوظة محلياً (أقل من 7 أيام)، تبقى الميزات الجديدة **معطّلة**.
// • الميزات المعطّلة تُخفى من الواجهة، والخادم يرفض استعمالها أصلاً.
// ============================================================================
"use client";

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import app from "./firebase";
import { FEATURE_DEFAULTS } from "./featureDefaults";

const REGION = "europe-west1";
const CACHE_KEY = "daghri:features:v2";
/** أقصى عمر لنسخة محفوظة قبل اعتبارها غير موثوقة (7 أيام). */
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface RewardsFeature {
  enabled: boolean;
  programName: string;
  programDescription: string;
  pointValue: number;
  minRedeemPoints: number;
  maxRedeemPointsPerOrder: number;
  maxRedeemPercentOfOrder: number;
  pointsPerCurrency: number;
  minOrderForPoints: number;
  pointsExpiryDays: number;
  allowPickupEarn: boolean;
  allowCouponEarn: boolean;
  allowStackWithPromos: boolean;
  firstOrderBonus: number;
  streakCount: number;
  streakWindowDays: number;
  streakBonus: number;
  campaignActive: boolean;
}

export interface PickupFeature {
  enabled: boolean;
  fee: number;
  minOrder: number;
  defaultPrepMinutes: number;
  allowScheduled: boolean;
  enabledRestaurantIds: string[];
  disabledRestaurantIds: string[];
}

export interface SearchFeature {
  enabled: boolean;
  enabledFilters: string[];
  enabledSorts: string[];
  suggestionsEnabled: boolean;
  recentSearchesSize: number;
  featuredRestaurantIds: string[];
}

export interface RatingsFeature {
  restaurantEnabled: boolean;
  driverEnabled: boolean;
  restaurantSubScores: string[];
  driverSubScores: string[];
  allowReport: boolean;
}

export interface TipsFeature {
  enabled: boolean;
  suggestedAmounts: number[];
  allowCustom: boolean;
  minAmount: number;
  maxAmount: number;
  timing: "checkout" | "after_delivery";
}

export interface ChatFeature {
  enabled: boolean;
  maxMessageLength: number;
  messagesPerMinute: number;
}

export interface FeatureSettings {
  rewards: RewardsFeature;
  pickup: PickupFeature;
  search: SearchFeature;
  ratings: RatingsFeature;
  tips: TipsFeature;
  chat: ChatFeature;
}

const SERVER_DEFAULTS = FEATURE_DEFAULTS;

/** إسقاط افتراضيات الخادم على شكل الواجهة — يمنع تباعد القيم بين الطرفين. */
function projectSettings(): FeatureSettings {
  const r = SERVER_DEFAULTS.rewards;
  const p = SERVER_DEFAULTS.pickup;
  const sr = SERVER_DEFAULTS.search;
  const rt = SERVER_DEFAULTS.ratings;
  const tp = SERVER_DEFAULTS.tips;
  const ch = SERVER_DEFAULTS.chat;
  return {
    rewards: {
      enabled: r.enabled,
      programName: r.programName,
      programDescription: r.programDescription,
      pointValue: r.pointValue,
      minRedeemPoints: r.minRedeemPoints,
      maxRedeemPointsPerOrder: r.maxRedeemPointsPerOrder,
      maxRedeemPercentOfOrder: r.maxRedeemPercentOfOrder,
      pointsPerCurrency: r.pointsPerCurrency,
      minOrderForPoints: r.minOrderForPoints,
      pointsExpiryDays: r.pointsExpiryDays,
      allowPickupEarn: r.allowPickupEarn,
      allowCouponEarn: r.allowCouponEarn,
      allowStackWithPromos: r.allowStackWithPromos,
      firstOrderBonus: r.firstOrderBonus,
      streakCount: r.streakCount,
      streakWindowDays: r.streakWindowDays,
      streakBonus: r.streakBonus,
      campaignActive: true,
    },
    pickup: {
      enabled: p.enabled,
      fee: p.fee,
      minOrder: p.minOrder,
      defaultPrepMinutes: p.defaultPrepMinutes,
      allowScheduled: p.allowScheduled,
      enabledRestaurantIds: [...p.enabledRestaurantIds],
      disabledRestaurantIds: [...p.disabledRestaurantIds],
    },
    search: {
      enabled: sr.enabled,
      enabledFilters: [...sr.enabledFilters],
      enabledSorts: [...sr.enabledSorts],
      suggestionsEnabled: sr.suggestionsEnabled,
      recentSearchesSize: sr.recentSearchesSize,
      featuredRestaurantIds: [...sr.featuredRestaurantIds],
    },
    ratings: {
      restaurantEnabled: rt.restaurantEnabled,
      driverEnabled: rt.driverEnabled,
      restaurantSubScores: [...rt.restaurantSubScores],
      driverSubScores: [...rt.driverSubScores],
      allowReport: rt.allowReport,
    },
    tips: {
      enabled: tp.enabled,
      suggestedAmounts: [...tp.suggestedAmounts],
      allowCustom: tp.allowCustom,
      minAmount: tp.minAmount,
      maxAmount: tp.maxAmount,
      timing: tp.timing,
    },
    chat: {
      enabled: ch.enabled,
      maxMessageLength: ch.maxMessageLength,
      messagesPerMinute: ch.messagesPerMinute,
    },
  };
}

/** الافتراضيات المعلنة (كل ميزة جديدة معطّلة حتى موافقة الإدارة). */
export const DEFAULT_FEATURE_SETTINGS: FeatureSettings = projectSettings();

/** ✅ حالة «مغلق عند الفشل»: نفس القيم لكن كل مفاتيح التشغيل مطفأة. */
export const DISABLED_FEATURE_SETTINGS: FeatureSettings = (() => {
  const base = projectSettings();
  return {
    ...base,
    rewards: { ...base.rewards, enabled: false, campaignActive: false },
    pickup: { ...base.pickup, enabled: false },
    tips: { ...base.tips, enabled: false },
    ratings: { ...base.ratings, driverEnabled: false },
    chat: { ...base.chat, enabled: false },
    // البحث محلي بالكامل وبلا تكلفة أو بيانات، فيبقى متاحاً
    search: { ...base.search, enabled: true },
  };
})();

let cache: FeatureSettings | null = null;
let inflight: Promise<FeatureSettings> | null = null;

interface CachedPayload {
  trusted: boolean;
  savedAt: number;
  data: FeatureSettings;
}

/** دمج آمن مع الافتراضيات: لا يسمح بحذف مفاتيح ولا بتغيير الأنواع. */
function mergeClientSettings(raw: any, base: FeatureSettings): FeatureSettings {
  const merge = (b: any, p: any, depth = 0): any => {
    if (depth > 3 || typeof p !== "object" || p === null || Array.isArray(p)) return b;
    const out: any = { ...b };
    for (const key of Object.keys(p)) {
      if (!(key in b)) continue;
      const bv = b[key];
      const pv = p[key];
      if (Array.isArray(bv)) {
        if (Array.isArray(pv)) out[key] = pv.slice(0, 60);
      } else if (bv && typeof bv === "object") {
        out[key] = merge(bv, pv, depth + 1);
      } else if (typeof pv === typeof bv) {
        out[key] = pv;
      }
    }
    return out;
  };
  return merge(base, raw);
}

/** نسخة محفوظة محلياً — تُعتبر موثوقة فقط إن كانت وليدة استجابة خادم حديثة. */
function readLocalCache(): FeatureSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPayload>;
    if (!parsed?.trusted || !parsed.data) return null;
    const savedAt = Number(parsed.savedAt) || 0;
    if (!savedAt || Date.now() - savedAt > CACHE_MAX_AGE_MS) return null;
    return mergeClientSettings(parsed.data, DEFAULT_FEATURE_SETTINGS);
  } catch {
    return null;
  }
}

function writeLocalCache(value: FeatureSettings) {
  if (typeof window === "undefined") return;
  try {
    const payload: CachedPayload = { trusted: true, savedAt: Date.now(), data: value };
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* التخزين المحلي قد يكون معطلاً — لا ضرورة للعمل */
  }
}

/**
 * تحميل الإعدادات العامة.
 * ✅ عند الفشل: نستخدم آخر نسخة موثوقة حديثة فقط، وإلا نرجع الحالة المعطّلة
 *    (لا نفعّل ميزات لم يوافق عليها المدير).
 */
export async function loadFeatures(force = false): Promise<FeatureSettings> {
  if (!force && cache) return cache;
  if (!force && inflight) return inflight;
  inflight = (async () => {
    try {
      const fn = httpsCallable<Record<string, never>, Partial<FeatureSettings>>(
        getFunctions(app, REGION),
        "getPublicFeatures",
      );
      const res = await fn({});
      const merged = mergeClientSettings(res.data || {}, DEFAULT_FEATURE_SETTINGS);
      cache = merged;
      writeLocalCache(merged);
      return merged;
    } catch {
      const trusted = cache || readLocalCache();
      cache = trusted || DISABLED_FEATURE_SETTINGS;
      return cache;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * هوك قراءة الإعدادات.
 * ✅ يبدأ بالحالة المعطّلة (أو نسخة موثوقة محفوظة) كي لا تظهر ميزة قبل
 *    التأكد من تفعيلها على الخادم.
 */
export function useFeatures() {
  const [features, setFeatures] = useState<FeatureSettings>(
    () => cache || readLocalCache() || DISABLED_FEATURE_SETTINGS,
  );
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    let alive = true;
    loadFeatures()
      .then((value) => {
        if (alive) {
          setFeatures(value);
          setLoading(false);
        }
      })
      .catch(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  return { features, loading };
}

/** هل الاستلام مفعّل لهذا المطعم تحديداً؟ */
export function pickupAllowedFor(features: FeatureSettings, restaurantId: string | null | undefined): boolean {
  if (!features.pickup.enabled || !restaurantId) return false;
  if (features.pickup.disabledRestaurantIds?.includes(restaurantId)) return false;
  const only = features.pickup.enabledRestaurantIds || [];
  if (only.length > 0 && !only.includes(restaurantId)) return false;
  return true;
}

/** قيمة النقاط بالشيكل (للعرض التقديري — الخادم هو من يعتمد المبلغ). */
export function pointsToCurrency(points: number, features: FeatureSettings): number {
  const value = Number(features.rewards.pointValue) || 0;
  return Math.round(points * value * 100) / 100;
}

/**
 * أقصى نقاط قابلة للاستبدال في طلب — يحاكي نفس سقوف الخادم
 * (الرصيد + السقف المطلق + نسبة من قيمة الطعام) حتى لا يرفض الخادم الطلب.
 */
export function maxRedeemablePoints(params: {
  balance: number;
  foodValue: number;
  features: FeatureSettings;
}): number {
  const { balance, foodValue, features } = params;
  const cfg = features.rewards;
  if (!cfg.enabled) return 0;
  const value = Number(cfg.pointValue) || 0;
  if (value <= 0) return 0;
  const byBalance = Math.max(0, Math.floor(balance));
  const byCap = Math.max(0, Math.floor(cfg.maxRedeemPointsPerOrder));
  const byPercent = Math.floor((foodValue * (Number(cfg.maxRedeemPercentOfOrder) || 0)) / 100 / value);
  const max = Math.min(byBalance, byCap, Math.max(0, byPercent));
  return max >= cfg.minRedeemPoints ? max : 0;
}
