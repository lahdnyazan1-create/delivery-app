// src/lib/featureDefaults.test.ts
// ============================================================================
// ✅ حماية من تباعد الافتراضيات بين الخادم والواجهة:
//    ملفا الافتراضيات نقيّان (بلا Firebase) لذا يمكن مقارنتهما حرفياً.
//    أي اختلاف — ولو بمفتاح واحد — يُفشل هذا الاختبار.
// ============================================================================
import { describe, expect, it } from "vitest";
import { FEATURE_DEFAULTS as SERVER_DEFAULTS } from "../../functions/src/featureDefaults";
import { FEATURE_DEFAULTS as CLIENT_DEFAULTS } from "./featureDefaults";
// ملاحظة: لا نستورد `./features` هنا لأنه يهيّئ Firebase (طرفية/متصفح).

describe("افتراضيات الميزات — مصدر واحد", () => {
  it("نسخة الخادم والواجهة متطابقتان حرفياً", () => {
    expect(JSON.stringify(CLIENT_DEFAULTS)).toBe(JSON.stringify(SERVER_DEFAULTS));
  });

  it("الميزات الجديدة معطّلة افتراضياً حتى موافقة الإدارة", () => {
    expect(SERVER_DEFAULTS.rewards.enabled).toBe(false);
    expect(SERVER_DEFAULTS.pickup.enabled).toBe(false);
    expect(SERVER_DEFAULTS.tips.enabled).toBe(false);
    expect(SERVER_DEFAULTS.chat.enabled).toBe(false);
    expect(SERVER_DEFAULTS.ratings.driverEnabled).toBe(false);
    // ميزات قائمة سابقاً تبقى مفعّلة
    expect(SERVER_DEFAULTS.search.enabled).toBe(true);
    expect(SERVER_DEFAULTS.ratings.restaurantEnabled).toBe(true);
  });

  it("لا توجد مكافأة إحالة غير منفّذة في الافتراضيات", () => {
    expect(Object.keys(SERVER_DEFAULTS.rewards)).not.toContain("referralBonus");
  });

  it("إعدادات السلسلة والمحادثة حقيقية وقابلة للضبط", () => {
    expect(SERVER_DEFAULTS.rewards.streakWindowDays).toBeGreaterThan(0);
    expect(SERVER_DEFAULTS.rewards.streakCount).toBeGreaterThanOrEqual(2);
    expect(SERVER_DEFAULTS.chat.maxPerOrder).toBeGreaterThan(0);
    expect(SERVER_DEFAULTS.chat.messagesPerMinute).toBeGreaterThan(0);
    expect(SERVER_DEFAULTS.chat.maxMessageLength).toBeGreaterThanOrEqual(50);
  });

  it("الافتراضيات كافية لبناء حالة «مغلق عند الفشل»", () => {
    // features.ts تبني DISABLED_FEATURE_SETTINGS من هذه القيم بإطفاء المفاتيح،
    // فهذا الاختبار يضمن أن المفاتيح موجودة وأن القيم رقمية صالحة.
    const r = CLIENT_DEFAULTS.rewards;
    expect(Number.isFinite(r.pointValue) && r.pointValue > 0).toBe(true);
    expect(Number.isFinite(r.streakWindowDays) && r.streakWindowDays >= 1).toBe(true);
    expect(Number.isFinite(CLIENT_DEFAULTS.chat.maxMessageLength)).toBe(true);
  });
});
