import { describe, expect, it } from "vitest";
import {
  applyFilters,
  buildSearchIndex,
  buildSuggestions,
  DEFAULT_FILTERS,
  editDistanceWithin,
  normalizeArabic,
  searchRestaurants,
  sortHits,
} from "./search";
import type { Dish, Restaurant } from "@/types/database";
import type { FeatureSettings } from "./features";

const restaurant = (overrides: Partial<Restaurant>): Restaurant => ({
  id: "r1",
  name: "مطعم الشاورما",
  rating: 4.5,
  ratingCount: 10,
  deliveryFee: 0,
  etaMinutes: 25,
  active: true,
  ...overrides,
});

const dish = (overrides: Partial<Dish>): Dish => ({
  id: "d1",
  restaurantId: "r1",
  name: "شاورما دجاج",
  description: "شاورما بالثوم",
  price: 18,
  category: "ساندويش",
  available: true,
  ...overrides,
});

describe("تطبيع البحث العربي", () => {
  it("يوحّد الهمزات والتاء المربوطة والياء", () => {
    expect(normalizeArabic("أحمد")).toBe("احمد");
    expect(normalizeArabic("مطعمُ الشاورما")).toBe("مطعم الشاورما");
    expect(normalizeArabic("بيتزا")).toBe("بيتزا");
    expect(normalizeArabic("سَلَطَة")).toBe("سلطه");
    expect(normalizeArabic("قهوةٌ")).toBe("قهوه");
  });

  it("يحذف التشكيل والتطويل ويطبّع الأرقام", () => {
    expect(normalizeArabic("مـــطعم")).toBe("مطعم");
    expect(normalizeArabic("٣ وجبات")).toBe("3 وجبات");
  });

  it("يقبل خطأً إملائياً واحداً في الكلمات الطويلة فقط", () => {
    expect(editDistanceWithin("شاورما", "شاورمة", 1)).toBe(true);
    expect(editDistanceWithin("شاورما", "شورما", 1)).toBe(true);
    expect(editDistanceWithin("شاورما", "بيتزا", 1)).toBe(false);
    expect(editDistanceWithin("كب", "ك", 1)).toBe(true);
  });
});

describe("البحث والفلاتر والترتيب", () => {
  const restaurants = [
    restaurant({ id: "r1", name: "مطعم الشاورما", rating: 4.5, ratingCount: 10, promoTag: "خصم" }),
    restaurant({ id: "r2", name: "بيتزا رومانو", cuisine: "إيطالي", rating: 3.2, ratingCount: 40 }),
    restaurant({ id: "r3", name: "كافيه الصباح", rating: 4.9, ratingCount: 2 }),
  ];
  const dishes = [
    dish({ id: "d1", restaurantId: "r1", name: "شاورما دجاج", price: 18 }),
    dish({ id: "d2", restaurantId: "r2", name: "بيتزا مارغريتا", price: 35 }),
    dish({ id: "d3", restaurantId: "r3", name: "قهوة عربية", price: 8, available: false }),
  ];

  const index = buildSearchIndex(restaurants, dishes, []);
  // نسخة محلية من الإعدادات الافتراضية — لتفادي تهيئة Firebase أثناء الاختبار
  const features: FeatureSettings = {
    rewards: {
      enabled: true, programName: "نقاط", programDescription: "",
      pointValue: 0.01, minRedeemPoints: 100, maxRedeemPointsPerOrder: 2000,
      maxRedeemPercentOfOrder: 50, pointsPerCurrency: 1, minOrderForPoints: 15,
      pointsExpiryDays: 180, allowPickupEarn: true, allowCouponEarn: true,
      allowStackWithPromos: false, firstOrderBonus: 100, streakCount: 5,
      streakWindowDays: 7, streakBonus: 200, campaignActive: true,
    },
    pickup: {
      enabled: true, fee: 0, minOrder: 0, defaultPrepMinutes: 20,
      allowScheduled: true, enabledRestaurantIds: [], disabledRestaurantIds: [],
    },
    search: {
      enabled: true,
      enabledFilters: ["openNow", "delivery", "pickup", "cuisine", "price", "rating", "offers"],
      enabledSorts: ["featured", "rating", "popular", "priceAsc", "priceDesc", "newest"],
      suggestionsEnabled: true, recentSearchesSize: 6, featuredRestaurantIds: [],
    },
    ratings: {
      restaurantEnabled: true, driverEnabled: true,
      restaurantSubScores: [], driverSubScores: [], allowReport: true,
    },
    tips: {
      enabled: true, suggestedAmounts: [2, 5], allowCustom: true,
      minAmount: 0, maxAmount: 100, timing: "checkout",
    },
    chat: { enabled: true, maxMessageLength: 500, messagesPerMinute: 12 },
  };

  it("يجد المطعم باسم الطبق", () => {
    const hits = searchRestaurants(index, "شاورما");
    expect(hits[0]?.restaurant.id).toBe("r1");
    expect(hits[0]?.matchedDishes[0]?.dish.id).toBe("d1");
  });

  it("يتحمّل خطأً إملائياً واحداً", () => {
    const hits = searchRestaurants(index, "بيتز");
    expect(hits.some((h) => h.restaurant.id === "r2")).toBe(true);
  });

  it("يقترح إكمالاً تلقائياً من الأسماء", () => {
    const suggestions = buildSuggestions(index, "شاو", 5);
    expect(suggestions.length).toBeGreaterThan(0);
  });

  it("يفلتر بالحد الأدنى للتقييم والعروض والمنتجات المتاحة", () => {
    const hits = searchRestaurants(index, "");
    const filtered = applyFilters(hits, { ...DEFAULT_FILTERS, minRating: 4 }, features);
    expect(filtered.map((h) => h.restaurant.id).sort()).toEqual(["r1", "r3"]);

    const offers = applyFilters(hits, { ...DEFAULT_FILTERS, hasOffers: true }, features);
    expect(offers.map((h) => h.restaurant.id)).toEqual(["r1"]);

    const available = applyFilters(hits, { ...DEFAULT_FILTERS, availableProductsOnly: true }, features);
    expect(available.map((h) => h.restaurant.id).sort()).toEqual(["r1", "r2"]);
  });

  it("يرتّب حسب السعر والتقييم والأكثر طلباً", () => {
    const hits = searchRestaurants(index, "");
    expect(sortHits(hits, "priceAsc", features)[0].restaurant.id).toBe("r3");
    expect(sortHits(hits, "priceDesc", features)[0].restaurant.id).toBe("r2");
    expect(sortHits(hits, "rating", features)[0].restaurant.id).toBe("r3");
    // الأكثر طلباً = عدد التقييمات الحقيقي
    expect(sortHits(hits, "popular", features)[0].restaurant.id).toBe("r2");
  });
});
