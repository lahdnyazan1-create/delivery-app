// src/lib/pointsLogic.test.ts
// ============================================================================
// اختبارات محرّك النقاط النقي (functions/src/pointsLogic.ts):
//  • مكافأة أول طلب تُمنح مرة واحدة ولا تُحسب بطرح "-1".
//  • السلسلة حقيقية: طلبات متتالية داخل نافذة زمنية، وليست "كل N طلبات".
//  • allowCouponEarn و allowStackWithPromos لهما أثران منفصلان.
// ============================================================================
import { describe, expect, it } from "vitest";
import {
  computeEarnedPoints,
  streakLength,
  type PointsConfig,
  type PointsOrderFacts,
} from "../../functions/src/pointsLogic";

const DAY = 86_400_000;

const cfg = (over: Partial<PointsConfig> = {}): PointsConfig => ({
  enabled: true,
  pointsPerCurrency: 1,
  minOrderForPoints: 15,
  firstOrderBonus: 50,
  streakCount: 5,
  streakBonus: 100,
  streakWindowDays: 7,
  campaignStart: null,
  campaignEnd: null,
  eligibleRestaurantIds: [],
  excludedRestaurantIds: [],
  eligibleOrderTypes: "both",
  allowPickupEarn: true,
  allowCouponEarn: true,
  allowStackWithPromos: true,
  campaigns: [],
  ...over,
});

const order = (over: Partial<PointsOrderFacts> = {}): PointsOrderFacts => ({
  foodValue: 60,
  restaurantId: "r1",
  fulfillmentMode: "delivery",
  hasPromoCode: false,
  ...over,
});

const ctx = (over: Partial<Parameters<typeof computeEarnedPoints>[2]> = {}) => ({
  priorDeliveredCount: 3,
  firstOrderBonusGranted: false,
  streakLength: 1,
  nowMs: 1_700_000_000_000,
  ...over,
});

describe("computeEarnedPoints — النقاط الأساسية", () => {
  it("يمنح نقطة لكل شيكل بعد الخصم", () => {
    const res = computeEarnedPoints(cfg(), order({ foodValue: 40 }), ctx());
    expect(res.eligible).toBe(true);
    expect(res.base).toBe(40);
    expect(res.total).toBe(40);
  });

  it("يرفض ما دون الحد الأدنى لقيمة الطلب", () => {
    const res = computeEarnedPoints(cfg(), order({ foodValue: 10 }), ctx());
    expect(res.eligible).toBe(false);
    expect(res.total).toBe(0);
  });

  it("يحترم مضاعف الحملة السارية", () => {
    const res = computeEarnedPoints(
      cfg({
        campaigns: [
          { id: "c1", name: "×2", multiplier: 2, startAt: null, endAt: null, restaurantIds: ["r1"], enabled: true },
        ],
      }),
      order({ foodValue: 30 }),
      ctx(),
    );
    expect(res.multiplier).toBe(2);
    expect(res.base).toBe(60);
  });

  it("البرنامج المعطّل لا يمنح أي نقاط", () => {
    const res = computeEarnedPoints(cfg({ enabled: false }), order(), ctx());
    expect(res.total).toBe(0);
  });
});

describe("مكافأة أول طلب — مرة واحدة فقط", () => {
  it("تُمنح للعميل الذي لا طلبات مُسلَّمة سابقة له", () => {
    const res = computeEarnedPoints(
      cfg(),
      order(),
      ctx({ priorDeliveredCount: 0, firstOrderBonusGranted: false }),
    );
    expect(res.bonuses.filter((b) => b.type === "FIRST_ORDER")).toHaveLength(1);
    expect(res.total).toBe(60 + 50);
  });

  it("لا تُمنح ثانية بعد منحها (علامة الدفتر)", () => {
    const res = computeEarnedPoints(
      cfg(),
      order(),
      ctx({ priorDeliveredCount: 0, firstOrderBonusGranted: true }),
    );
    expect(res.bonuses.filter((b) => b.type === "FIRST_ORDER")).toHaveLength(0);
  });

  it("لا تُمنح لعميل لديه طلبات مُسلَّمة سابقة", () => {
    const res = computeEarnedPoints(
      cfg(),
      order(),
      ctx({ priorDeliveredCount: 1, firstOrderBonusGranted: false }),
    );
    expect(res.bonuses.filter((b) => b.type === "FIRST_ORDER")).toHaveLength(0);
  });
});

describe("السلسلة — متتالية حقيقية", () => {
  it("streakLength يعدّ الطلبات المتقاربة زمنياً فقط", () => {
    const now = 10 * DAY;
    // 3 طلبات متقاربة + فجوة كبيرة ثم طلب قديم
    const times = [now - 2 * DAY, now - 4 * DAY, now - 6 * DAY, now - 40 * DAY];
    expect(streakLength(times, now, 7)).toBe(4);
    // بنافذة يومين: الفجوة يومان مسموحة (تساوٍ)، والفجوة 34 يوماً تقطع السلسلة
    expect(streakLength(times, now, 2)).toBe(4);
    // بنافذة يوم واحد: أول فجوة (يومان) تقطع → السلسلة 1 (الطلب الحالي وحده)
    expect(streakLength(times, now, 1)).toBe(1);
  });

  it("السلسلة المعطّلة (0 يوم) تُرجع 1", () => {
    expect(streakLength([1, 2, 3], 4, 0)).toBe(1);
  });

  it("تُمنح مكافأة السلسلة عند الوصول للهدف ومضاعفاته", () => {
    const at5 = computeEarnedPoints(cfg(), order(), ctx({ streakLength: 5 }));
    expect(at5.bonuses.filter((b) => b.type === "STREAK")).toHaveLength(1);
    expect(at5.total).toBe(60 + 100);

    const at4 = computeEarnedPoints(cfg(), order(), ctx({ streakLength: 4 }));
    expect(at4.bonuses.filter((b) => b.type === "STREAK")).toHaveLength(0);
  });

  it("عدد 3 طلبات لا يساوي «سلسلة» تلقائياً إن لم تتحقق الشروط", () => {
    const res = computeEarnedPoints(cfg(), order(), ctx({ streakLength: 3 }));
    expect(res.bonuses.filter((b) => b.type === "STREAK")).toHaveLength(0);
  });
});

describe("الكوبونات والتركيب مع العروض", () => {
  it("allowCouponEarn=false يمنع النقاط الأساسية عند استخدام كوبون", () => {
    const res = computeEarnedPoints(
      cfg({ allowCouponEarn: false, allowStackWithPromos: false }),
      order({ hasPromoCode: true }),
      ctx(),
    );
    expect(res.eligible).toBe(false);
    expect(res.base).toBe(0);
  });

  it("allowStackWithPromos=false يمنع المكافآت مع الكوبون ويُبقي الأساس", () => {
    const res = computeEarnedPoints(
      cfg({ allowCouponEarn: true, allowStackWithPromos: false }),
      order({ hasPromoCode: true }),
      ctx({ priorDeliveredCount: 0 }),
    );
    expect(res.base).toBe(60);
    expect(res.bonuses).toHaveLength(0);
    expect(res.total).toBe(60);
  });

  it("allowStackWithPromos=true يجمع المكافآت مع الكوبون", () => {
    const res = computeEarnedPoints(
      cfg({ allowCouponEarn: true, allowStackWithPromos: true }),
      order({ hasPromoCode: true }),
      ctx({ priorDeliveredCount: 0 }),
    );
    expect(res.total).toBe(60 + 50);
  });
});

describe("الاستلام والتقييم", () => {
  it("نقاط الاستلام تتبع allowPickupEarn", () => {
    const off = computeEarnedPoints(
      cfg({ allowPickupEarn: false }),
      order({ fulfillmentMode: "pickup" }),
      ctx(),
    );
    expect(off.eligible).toBe(false);
    const on = computeEarnedPoints(
      cfg({ allowPickupEarn: true }),
      order({ fulfillmentMode: "pickup" }),
      ctx(),
    );
    expect(on.eligible).toBe(true);
  });

  it("eligibleOrderTypes يقيّد نوع الطلب", () => {
    const res = computeEarnedPoints(
      cfg({ eligibleOrderTypes: "delivery" }),
      order({ fulfillmentMode: "pickup" }),
      ctx(),
    );
    expect(res.eligible).toBe(false);
  });

  it("المطعم المستثنى لا يمنح نقاطاً", () => {
    const res = computeEarnedPoints(
      cfg({ excludedRestaurantIds: ["r1"] }),
      order({ restaurantId: "r1" }),
      ctx(),
    );
    expect(res.eligible).toBe(false);
  });
});
