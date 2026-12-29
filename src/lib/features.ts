// src/lib/features.ts
// ============================================================================
// إعدادات ميزات المنصة — النسخة العامة للواجهة.
// • المصدر الحقيقي على الخادم: platformSettings/features عبر getPublicFeatures.
// • هذه نسخة احتياطية مطابقة للافتراضيات حتى لا تتعطل الواجهة إن فشل الاتصال.
// • أي ميزة معطّلة تُخفى من الواجهة (لا تُعرض كزر معطّل).
// ============================================================================
"use client";

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import app from "./firebase";

const REGION = "europe-west1";
const CACHE_KEY = "daghri:features:v1";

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
  allowPickupEarn: boolean;
  allowCouponEarn: boolean;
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

export interface FeatureSettings {
  rewards: RewardsFeature;
  pickup: PickupFeature;
  search: SearchFeature;
  ratings: RatingsFeature;
  tips: TipsFeature;
  chat: { enabled: boolean };
}

export const DEFAULT_FEATURE_SETTINGS: FeatureSettings = {
  rewards: {
    enabled: true,
    programName: "نقاط دُغْري",
    programDescription: "اجمع نقاطاً مع كل طلب مكتمل واستبدلها خصماً على طلبك القادم.",
    pointValue: 0.01,
    minRedeemPoints: 100,
    maxRedeemPointsPerOrder: 2000,
    maxRedeemPercentOfOrder: 50,
    pointsPerCurrency: 1,
    minOrderForPoints: 15,
    allowPickupEarn: true,
    allowCouponEarn: true,
    campaignActive: true,
  },
  pickup: {
    enabled: true,
    fee: 0,
    minOrder: 0,
    defaultPrepMinutes: 20,
    allowScheduled: true,
    enabledRestaurantIds: [],
    disabledRestaurantIds: [],
  },
  search: {
    enabled: true,
    enabledFilters: ["openNow", "delivery", "pickup", "cuisine", "price", "rating", "offers"],
    enabledSorts: ["rating", "popular", "priceAsc", "priceDesc", "newest", "featured"],
    suggestionsEnabled: true,
    recentSearchesSize: 6,
    featuredRestaurantIds: [],
  },
  ratings: {
    restaurantEnabled: true,
    driverEnabled: true,
    restaurantSubScores: ["foodQuality", "orderAccuracy", "packaging"],
    driverSubScores: ["communication", "punctuality", "professionalism"],
    allowReport: true,
  },
  tips: {
    enabled: true,
    suggestedAmounts: [2, 5, 10],
    allowCustom: true,
    minAmount: 0,
    maxAmount: 100,
    timing: "checkout",
  },
  chat: { enabled: true },
};

let cache: FeatureSettings | null = null;
let inflight: Promise<FeatureSettings> | null = null;

function readLocalCache(): FeatureSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FeatureSettings;
    return { ...DEFAULT_FEATURE_SETTINGS, ...parsed };
  } catch {
    return null;
  }
}

function writeLocalCache(value: FeatureSettings) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(value));
  } catch {
    /* التخزين المحلي قد يكون معطلاً — لا ضرورة للعمل */
  }
}

/** تحميل الإعدادات العامة (مع تخزين مؤقت للجلسة والجهاز). */
export async function loadFeatures(force = false): Promise<FeatureSettings> {
  if (!force && cache) return cache;
  if (!force && inflight) return inflight;
  inflight = (async () => {
    try {
      const fn = httpsCallable<Record<string, never>, FeatureSettings>(
        getFunctions(app, REGION),
        "getPublicFeatures",
      );
      const res = await fn({});
      const merged: FeatureSettings = { ...DEFAULT_FEATURE_SETTINGS, ...(res.data || {}) };
      cache = merged;
      writeLocalCache(merged);
      return merged;
    } catch {
      // ✅ لا نعطّل الميزات عند فشل الشبكة — نستخدم آخر نسخة معروفة
      cache = cache || readLocalCache() || DEFAULT_FEATURE_SETTINGS;
      return cache;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** هوك قراءة الإعدادات — يرجع الافتراضيات أثناء التحميل حتى لا ترتجف الواجهة. */
export function useFeatures() {
  const [features, setFeatures] = useState<FeatureSettings>(
    () => cache || readLocalCache() || DEFAULT_FEATURE_SETTINGS,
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
