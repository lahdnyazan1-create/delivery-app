// functions/src/featureDefaults.ts
// ============================================================================
// ✅ المصدر المعتمد للقيم الافتراضية لإعدادات الميزات (نسخة الخادم).
//    ملف نقي بلا أي استيراد حتى يمكن مقارنته بالنسخة الأمامية في اختبار وحد.
//    نسخة مطابقة حرفياً: src/lib/featureDefaults.ts — وأي اختلاف يُفشل الاختبار
//    `src/lib/featureDefaults.test.ts`.
//
//    الافتراضيات الآمنة: الميزات الجديدة (النقاط، الاستلام، الإكراميات،
//    المحادثة، تقييم المندوب) **معطّلة** حتى تعتمدها الإدارة. الميزات
//    القائمة سابقاً (البحث، تقييم المطعم) تبقى مفعّلة حتى لا تنكسر تجربة
//    المستخدم الحالية.
// ============================================================================

export const FEATURE_DEFAULTS = {
  version: 2,
  rewards: {
    enabled: false,
    programName: "نقاط دُغْري",
    programDescription: "اجمع نقاطاً مع كل طلب مكتمل واستبدلها خصماً على طلبك القادم.",
    pointsPerCurrency: 1,
    minOrderForPoints: 15,
    firstOrderBonus: 50,
    streakCount: 5,
    streakBonus: 100,
    streakWindowDays: 7,
    campaignStart: null as number | null,
    campaignEnd: null as number | null,
    pointsExpiryDays: 180,
    minRedeemPoints: 100,
    pointValue: 0.01,
    maxRedeemPointsPerOrder: 2000,
    maxRedeemPercentOfOrder: 50,
    eligibleRestaurantIds: [] as string[],
    excludedRestaurantIds: [] as string[],
    eligibleOrderTypes: "both" as "delivery" | "pickup" | "both",
    allowPickupEarn: true,
    allowCouponEarn: true,
    allowStackWithPromos: true,
    campaigns: [] as Array<{
      id: string;
      name: string;
      multiplier: number;
      startAt: number | null;
      endAt: number | null;
      restaurantIds: string[];
      enabled: boolean;
    }>,
  },
  pickup: {
    enabled: false,
    enabledRestaurantIds: [] as string[],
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
    enabledSorts: ["featured", "rating", "popular", "priceAsc", "priceDesc", "newest"] as string[],
    suggestionsEnabled: true,
    recentSearchesSize: 6,
    featuredRestaurantIds: [] as string[],
  },
  ratings: {
    restaurantEnabled: true,
    driverEnabled: false,
    restaurantSubScores: ["foodQuality", "orderAccuracy", "packaging"] as string[],
    driverSubScores: ["communication", "punctuality", "professionalism"] as string[],
    allowReport: true,
    autoHideAfterReports: 3,
  },
  tips: {
    enabled: false,
    suggestedAmounts: [2, 5, 10] as number[],
    allowCustom: true,
    minAmount: 0,
    maxAmount: 100,
    timing: "checkout" as "checkout" | "after_delivery",
  },
  chat: {
    enabled: false,
    messagesPerMinute: 12,
    maxMessageLength: 500,
    maxPerOrder: 60,
  },
};
