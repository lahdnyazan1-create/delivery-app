// functions/src/pointsLogic.ts
// ============================================================================
// منطق حساب النقاط — وحدة **نقية** (بلا Firebase) حتى تُختبر مباشرة
// وتكون مصدر الحقيقة الوحيد لحساب الكسب والمكافآت.
//
// القواعد المطبَّقة هنا:
//  • مكافأة أول طلب: تُمنح مرة واحدة فقط لكل عميل (يُفرض بعلامة في الدفتر
//    + شرط عدم وجود أي طلب مُسلَّم سابق). لا يوجد أي طرح "-1" على العدّاد.
//  • السلسلة (Streak): طلبات متتالية حقيقية — كل طلب لا يفصله عن السابق
//    أكثر من `streakWindowDays`. تُمنح المكافأة عند كل مضاعف للعدد المطلوب.
//  • الكوبونات: `allowCouponEarn` يحكم نقاط الطلب الأساسية، و
//    `allowStackWithPromos` يحكم المكافآت الإضافية (أول طلب/سلسلة/حملة).
// ============================================================================

export interface PointsConfig {
  enabled: boolean;
  pointsPerCurrency: number;
  minOrderForPoints: number;
  firstOrderBonus: number;
  streakCount: number;
  streakBonus: number;
  streakWindowDays: number;
  campaignStart: number | null;
  campaignEnd: number | null;
  eligibleRestaurantIds: string[];
  excludedRestaurantIds: string[];
  eligibleOrderTypes: "delivery" | "pickup" | "both";
  allowPickupEarn: boolean;
  allowCouponEarn: boolean;
  allowStackWithPromos: boolean;
  campaigns: Array<{
    id: string;
    name: string;
    multiplier: number;
    startAt: number | null;
    endAt: number | null;
    restaurantIds: string[];
    enabled: boolean;
  }>;
}

export interface PointsOrderFacts {
  foodValue: number;                 // قيمة الطعام بعد الخصم المالي
  restaurantId: string;
  fulfillmentMode: "delivery" | "pickup";
  hasPromoCode: boolean;
}

export interface PointsEarnContext {
  /** عدد الطلبات المُسلَّمة **السابقة** (لا يشمل الطلب الجاري) */
  priorDeliveredCount: number;
  /** هل سبق منح مكافأة أول طلب لهذا العميل؟ (علامة في دفتر النقاط) */
  firstOrderBonusGranted: boolean;
  /** طول السلسلة المتتالية المنتهية بهذا الطلب (1 = بلا سلسلة سابقة) */
  streakLength: number;
  nowMs: number;
}

export interface PointsBonus {
  type: "FIRST_ORDER" | "STREAK";
  points: number;
  reason: string;
}

export interface PointsEarnResult {
  eligible: boolean;
  base: number;
  bonuses: PointsBonus[];
  multiplier: number;
  total: number;
  reason: string;
}

const clampInt = (n: unknown, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.floor(Number(n) || 0)));
const round2 = (n: unknown) => Math.round((Number.isFinite(Number(n)) ? Number(n) : 0) * 100) / 100;
const DAY_MS = 86_400_000;

/** مضاعف الحملة السارية على مطعم معيّن (الأعلى يفوز، بحد أقصى ×10). */
export function activeCampaignMultiplier(
  cfg: Pick<PointsConfig, "campaigns">,
  restaurantId: string,
  nowMs: number,
): number {
  let mult = 1;
  for (const campaign of cfg.campaigns || []) {
    if (!campaign?.enabled) continue;
    if (campaign.startAt && nowMs < campaign.startAt) continue;
    if (campaign.endAt && nowMs > campaign.endAt) continue;
    if (Array.isArray(campaign.restaurantIds) && campaign.restaurantIds.length > 0
        && !campaign.restaurantIds.includes(restaurantId)) continue;
    const value = Number(campaign.multiplier) || 1;
    if (value > 1 && value <= 10) mult = Math.max(mult, value);
  }
  return mult;
}

export function restaurantEligible(
  cfg: Pick<PointsConfig, "eligibleRestaurantIds" | "excludedRestaurantIds">,
  restaurantId: string,
): boolean {
  if (cfg.excludedRestaurantIds?.includes(restaurantId)) return false;
  const only = cfg.eligibleRestaurantIds || [];
  if (only.length > 0) return only.includes(restaurantId);
  return true;
}

/**
 * طول السلسلة المتتالية الحقيقية المنتهية بالطلب الحالي.
 * @param priorDeliveredAtMs أوقات تسليم الطلبات السابقة مرتبة تنازلياً (الأحدث أولاً)
 * @param currentMs وقت تسليم الطلب الحالي
 * @param windowDays أقصى فاصل مسموح بين طلبين متتاليين (0 = السلسلة معطّلة)
 */
export function streakLength(
  priorDeliveredAtMs: number[],
  currentMs: number,
  windowDays: number,
): number {
  const days = clampInt(windowDays, 0, 365);
  if (days <= 0) return 1;
  const windowMs = days * DAY_MS;
  let length = 1;
  let previous = currentMs;
  for (const ts of priorDeliveredAtMs) {
    const value = Number(ts);
    if (!Number.isFinite(value) || value <= 0) break;
    if (previous - value <= windowMs) {
      length += 1;
      previous = value;
    } else {
      break;
    }
  }
  return length;
}

/** الحساب الكامل لنقاط طلب مكتمل — دالة نقية بلا آثار جانبية. */
export function computeEarnedPoints(
  cfg: PointsConfig,
  order: PointsOrderFacts,
  ctx: PointsEarnContext,
): PointsEarnResult {
  const none = (reason: string): PointsEarnResult => ({
    eligible: false, base: 0, bonuses: [], multiplier: 1, total: 0, reason,
  });

  if (!cfg.enabled) return none("برنامج النقاط معطّل");
  if (order.fulfillmentMode === "pickup" && !cfg.allowPickupEarn) {
    return none("طلبات الاستلام غير مؤهلة للنقاط");
  }
  if (cfg.eligibleOrderTypes !== "both" && cfg.eligibleOrderTypes !== order.fulfillmentMode) {
    return none("نوع الطلب غير مؤهل للنقاط");
  }
  if (!restaurantEligible(cfg, order.restaurantId)) return none("المطعم غير مشارك في النقاط");
  if (cfg.campaignStart && ctx.nowMs < cfg.campaignStart) return none("حملة النقاط لم تبدأ بعد");
  if (cfg.campaignEnd && ctx.nowMs > cfg.campaignEnd) return none("انتهت حملة النقاط");

  const foodValue = Math.max(0, round2(order.foodValue));
  const minOrder = Math.max(0, Number(cfg.minOrderForPoints) || 0);
  if (foodValue <= 0) return none("لا قيمة طعام مؤهلة في الطلب");
  if (foodValue < minOrder) return none("قيمة الطلب أقل من الحد الأدنى للنقاط");
  // ✅ إعدادان مستقلان ولهما أثر حقيقي منفصل:
  //    allowCouponEarn    → هل تُمنح نقاط الطلب الأساسية عند استخدام كوبون؟
  //    allowStackWithPromos → هل تُجمع المكافآت (أول طلب/سلسلة) مع الكوبون؟
  const couponBlocksBase = order.hasPromoCode && !cfg.allowCouponEarn;

  const multiplier = activeCampaignMultiplier(cfg, order.restaurantId, ctx.nowMs);
  const base = couponBlocksBase
    ? 0
    : Math.floor(foodValue * Math.max(0, Number(cfg.pointsPerCurrency) || 0) * multiplier);

  const bonuses: PointsBonus[] = [];
  // ✅ المكافآت الإضافية لا تُجمع مع الكوبون إلا إذا سُمح صراحةً
  const bonusesAllowed = !order.hasPromoCode || cfg.allowStackWithPromos;
  if (bonusesAllowed) {
    const firstBonus = clampInt(cfg.firstOrderBonus, 0, 10_000);
    if (
      firstBonus > 0
      && !ctx.firstOrderBonusGranted
      && ctx.priorDeliveredCount === 0
    ) {
      bonuses.push({ type: "FIRST_ORDER", points: firstBonus, reason: "مكافأة أول طلب مكتمل" });
    }

    const target = clampInt(cfg.streakCount, 0, 100);
    const streakBonus = clampInt(cfg.streakBonus, 0, 10_000);
    const length = Math.max(1, Math.floor(Number(ctx.streakLength) || 1));
    if (target >= 2 && streakBonus > 0 && length >= target && length % target === 0) {
      bonuses.push({
        type: "STREAK",
        points: streakBonus,
        reason: `مكافأة ${target} طلبات متتالية`,
      });
    }
  }

  const total = base + bonuses.reduce((sum, bonus) => sum + bonus.points, 0);
  if (total <= 0) {
    return none(
      couponBlocksBase
        ? "لا نقاط: الكوبون يمنع نقاط الطلب والمكافآت غير مسموحة معه"
        : "لا نقاط مستحقة على هذا الطلب",
    );
  }

  const reason = multiplier > 1
    ? `نقاط الطلب (حملة ×${multiplier})`
    : bonuses.length > 0
      ? "نقاط الطلب + مكافآت"
      : "نقاط الطلب";

  return { eligible: true, base, bonuses, multiplier, total, reason };
}
