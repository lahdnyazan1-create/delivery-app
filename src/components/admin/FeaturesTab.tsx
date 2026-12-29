// src/components/admin/FeaturesTab.tsx
// ============================================================================
// ✅ «إدارة خصائص المنصة» — قسم موحّد للتحكم بكل ميزة:
//    المكافآت/الولاء، الاستلام من المطعم، البحث والفلاتر، التقييمات،
//    الإكراميات النقدية، والمحادثة (معطّلة). لكل ميزة: مفتاح تشغيل + إعدادات
//    تفصيلية + استثناءات لكل مطعم، مع تحقق على الخادم وسجل تدقيق.
//    الحفظ عبر updateFeatureSettings (تحقق + تدقيق) وليس كتابة مباشرة.
// ============================================================================
"use client";

import { useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAppStore } from "@/store/useAppStore";
import { useToastStore } from "@/store/useToastStore";
import { updateFeatureSettings } from "@/lib/rewards";
// ✅ الافتراضيات من مصدر واحد مشترك مع الخادم (بلا Firebase — ملف نقي)
import { FEATURE_DEFAULTS } from "@/lib/featureDefaults";
import { formatPrice } from "@/constants/currency";
import {
  Sparkles, Store, Search as SearchIcon, Star, HandCoins, MessageSquare,
  Save, Loader2, RefreshCw, Info, Plus, X,
} from "lucide-react";

interface AdminFeatures {
  rewards: {
    enabled: boolean; programName: string; programDescription: string;
    pointsPerCurrency: number; minOrderForPoints: number; firstOrderBonus: number;
    streakCount: number; streakBonus: number; streakWindowDays: number;
    campaignStart: number | null; campaignEnd: number | null; pointsExpiryDays: number;
    minRedeemPoints: number; pointValue: number; maxRedeemPointsPerOrder: number;
    maxRedeemPercentOfOrder: number; eligibleRestaurantIds: string[]; excludedRestaurantIds: string[];
    eligibleOrderTypes: "delivery" | "pickup" | "both";
    allowPickupEarn: boolean; allowCouponEarn: boolean; allowStackWithPromos: boolean;
    campaigns: Array<{ id: string; name: string; multiplier: number; startAt: number | null; endAt: number | null; restaurantIds: string[]; enabled: boolean }>;
  };
  pickup: {
    enabled: boolean; enabledRestaurantIds: string[]; disabledRestaurantIds: string[];
    fee: number; minOrder: number; defaultPrepMinutes: number; allowScheduled: boolean; pausedUntil: number | null;
  };
  search: {
    enabled: boolean; enabledFilters: string[]; enabledSorts: string[];
    suggestionsEnabled: boolean; recentSearchesSize: number; featuredRestaurantIds: string[];
  };
  ratings: {
    restaurantEnabled: boolean; driverEnabled: boolean;
    restaurantSubScores: string[]; driverSubScores: string[];
    allowReport: boolean; autoHideAfterReports: number;
  };
  tips: {
    enabled: boolean; suggestedAmounts: number[]; allowCustom: boolean;
    minAmount: number; maxAmount: number; timing: "checkout" | "after_delivery";
  };
  chat: { enabled: boolean; messagesPerMinute: number; maxMessageLength: number; maxPerOrder: number };
}

// ✅ نفس افتراضيات الخادم حرفياً: الميزات الجديدة معطّلة حتى موافقة الإدارة،
//    و«التركيب مع العروض» و«السلسلة» لهما إعدادات حقيقية قابلة للتحكم.
const DEFAULTS: AdminFeatures = {
  rewards: {
    enabled: FEATURE_DEFAULTS.rewards.enabled,
    programName: FEATURE_DEFAULTS.rewards.programName,
    programDescription: FEATURE_DEFAULTS.rewards.programDescription,
    pointsPerCurrency: FEATURE_DEFAULTS.rewards.pointsPerCurrency,
    minOrderForPoints: FEATURE_DEFAULTS.rewards.minOrderForPoints,
    firstOrderBonus: FEATURE_DEFAULTS.rewards.firstOrderBonus,
    streakCount: FEATURE_DEFAULTS.rewards.streakCount,
    streakBonus: FEATURE_DEFAULTS.rewards.streakBonus,
    streakWindowDays: FEATURE_DEFAULTS.rewards.streakWindowDays,
    campaignStart: FEATURE_DEFAULTS.rewards.campaignStart,
    campaignEnd: FEATURE_DEFAULTS.rewards.campaignEnd,
    pointsExpiryDays: FEATURE_DEFAULTS.rewards.pointsExpiryDays,
    minRedeemPoints: FEATURE_DEFAULTS.rewards.minRedeemPoints,
    pointValue: FEATURE_DEFAULTS.rewards.pointValue,
    maxRedeemPointsPerOrder: FEATURE_DEFAULTS.rewards.maxRedeemPointsPerOrder,
    maxRedeemPercentOfOrder: FEATURE_DEFAULTS.rewards.maxRedeemPercentOfOrder,
    eligibleRestaurantIds: [],
    excludedRestaurantIds: [],
    eligibleOrderTypes: FEATURE_DEFAULTS.rewards.eligibleOrderTypes,
    allowPickupEarn: FEATURE_DEFAULTS.rewards.allowPickupEarn,
    allowCouponEarn: FEATURE_DEFAULTS.rewards.allowCouponEarn,
    allowStackWithPromos: FEATURE_DEFAULTS.rewards.allowStackWithPromos,
    campaigns: [],
  },
  pickup: {
    enabled: FEATURE_DEFAULTS.pickup.enabled,
    enabledRestaurantIds: [],
    disabledRestaurantIds: [],
    fee: FEATURE_DEFAULTS.pickup.fee,
    minOrder: FEATURE_DEFAULTS.pickup.minOrder,
    defaultPrepMinutes: FEATURE_DEFAULTS.pickup.defaultPrepMinutes,
    allowScheduled: FEATURE_DEFAULTS.pickup.allowScheduled,
    pausedUntil: null,
  },
  search: {
    enabled: FEATURE_DEFAULTS.search.enabled,
    enabledFilters: [...FEATURE_DEFAULTS.search.enabledFilters],
    enabledSorts: [...FEATURE_DEFAULTS.search.enabledSorts],
    suggestionsEnabled: FEATURE_DEFAULTS.search.suggestionsEnabled,
    recentSearchesSize: FEATURE_DEFAULTS.search.recentSearchesSize,
    featuredRestaurantIds: [],
  },
  ratings: {
    restaurantEnabled: FEATURE_DEFAULTS.ratings.restaurantEnabled,
    driverEnabled: FEATURE_DEFAULTS.ratings.driverEnabled,
    restaurantSubScores: [...FEATURE_DEFAULTS.ratings.restaurantSubScores],
    driverSubScores: [...FEATURE_DEFAULTS.ratings.driverSubScores],
    allowReport: FEATURE_DEFAULTS.ratings.allowReport,
    autoHideAfterReports: FEATURE_DEFAULTS.ratings.autoHideAfterReports,
  },
  tips: {
    enabled: FEATURE_DEFAULTS.tips.enabled,
    suggestedAmounts: [...FEATURE_DEFAULTS.tips.suggestedAmounts],
    allowCustom: FEATURE_DEFAULTS.tips.allowCustom,
    minAmount: FEATURE_DEFAULTS.tips.minAmount,
    maxAmount: FEATURE_DEFAULTS.tips.maxAmount,
    timing: FEATURE_DEFAULTS.tips.timing,
  },
  chat: {
    enabled: FEATURE_DEFAULTS.chat.enabled,
    messagesPerMinute: FEATURE_DEFAULTS.chat.messagesPerMinute,
    maxMessageLength: FEATURE_DEFAULTS.chat.maxMessageLength,
    maxPerOrder: FEATURE_DEFAULTS.chat.maxPerOrder,
  },
};

function Field({
  label, hint, children,
}: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-bold text-foreground-muted">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[10px] text-foreground-muted">{hint}</span>}
    </label>
  );
}

function NumberInput({
  value, onChange, min = 0, max = 1_000_000, step = 1,
}: { value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <input
      type="number"
      value={Number.isFinite(value) ? value : 0}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const parsed = Number(e.target.value);
        onChange(Math.min(max, Math.max(min, Number.isFinite(parsed) ? parsed : min)));
      }}
      className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
    />
  );
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl bg-secondary px-3 py-2.5">
      <span className="text-xs font-bold text-foreground">{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4" />
    </label>
  );
}

export function FeaturesTab() {
  const { restaurants } = useAppStore();
  const toast = useToastStore();
  const [data, setData] = useState<AdminFeatures>(DEFAULTS);
  /**
   * ✅ الحفظ «دمج فقط»: نرسل فقط الحقول التي عدّلها المدير، فلا تُعاد كتابة
   *    بقية الإعدادات من نسخة قديمة (كان الحفظ يرسل الكائن كاملاً).
   */
  const [dirty, setDirty] = useState<Partial<Record<keyof AdminFeatures, Record<string, unknown>>>>({});
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [campaignDraft, setCampaignDraft] = useState({ name: "", multiplier: 2 });

  const load = async () => {
    setStatus("loading");
    setError("");
    try {
      const snap = await getDoc(doc(db, "platformSettings", "features"));
      if (snap.exists()) {
        const stored = snap.data() as Partial<AdminFeatures>;
        setData({
          rewards: { ...DEFAULTS.rewards, ...(stored.rewards || {}) },
          pickup: { ...DEFAULTS.pickup, ...(stored.pickup || {}) },
          search: { ...DEFAULTS.search, ...(stored.search || {}) },
          ratings: { ...DEFAULTS.ratings, ...(stored.ratings || {}) },
          tips: { ...DEFAULTS.tips, ...(stored.tips || {}) },
          chat: { ...DEFAULTS.chat, ...(stored.chat || {}) },
        });
      } else {
        setData(DEFAULTS);
      }
      setDirty({});
      setStatus("ready");
    } catch {
      setStatus("error");
      setError("تعذّر تحميل إعدادات الميزات — تحقّق من صلاحياتك أو الاتصال.");
    }
  };

  useEffect(() => {
    load();
  }, []);

  const patch = <K extends keyof AdminFeatures>(key: K, value: Partial<AdminFeatures[K]>) => {
    setData((prev) => ({ ...prev, [key]: { ...prev[key], ...value } }));
    setDirty((prev) => ({ ...prev, [key]: { ...(prev[key] || {}), ...(value as Record<string, unknown>) } }));
  };

  const restaurantName = useMemo(() => {
    const map = new Map(restaurants.map((r) => [r.id, r.name]));
    return (id: string) => map.get(id) || id;
  }, [restaurants]);

  const save = async () => {
    if (Object.keys(dirty).length === 0) {
      toast.info("لا توجد تغييرات للحفظ");
      return;
    }
    setSaving(true);
    setError("");
    const result = await updateFeatureSettings(dirty);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      toast.error(result.message);
      return;
    }
    setDirty({});
    toast.success("تم حفظ التغييرات");
    load();
  };

  if (status === "loading") {
    return (
      <div className="glass rounded-2xl p-6 text-sm text-foreground-muted">
        <Loader2 className="mb-2 size-5 animate-spin" /> جارٍ تحميل إعدادات الميزات…
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="glass rounded-2xl p-6">
        <p className="text-sm font-bold text-danger">{error}</p>
        <button
          type="button"
          onClick={load}
          className="mt-3 flex items-center gap-1 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white"
        >
          <RefreshCw className="size-3.5" /> إعادة المحاولة
        </button>
      </div>
    );
  }

  const card = "glass rounded-2xl p-4";

  return (
    <div className="space-y-5" dir="rtl">
      <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div>
          <h2 className="text-lg font-bold">إدارة خصائص المنصة</h2>
          <p className="mt-0.5 text-[11px] text-foreground-muted">
            كل تغيير يُتحقق منه على الخادم ويُسجَّل في سجل التدقيق. الميزة المعطّلة تُخفى عن
            المستخدمين ولا تُعرض كزر معطّل.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={load}
            className="flex items-center gap-1 rounded-xl bg-secondary px-3 py-2 text-xs font-bold text-foreground-muted"
          >
            <RefreshCw className="size-3.5" /> تحديث
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
          >
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
            {saving ? "جارٍ الحفظ…" : "حفظ الإعدادات"}
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-xl bg-danger/10 px-4 py-2.5 text-xs font-bold text-danger" role="alert">{error}</p>
      )}

      {/* ================= المكافآت ================= */}
      <section className={card}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <Sparkles className="size-4 text-primary" /> المكافآت والولاء
          </h3>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${data.rewards.enabled ? "bg-accent/15 text-accent" : "bg-foreground/10 text-foreground-muted"}`}>
            {data.rewards.enabled ? "مفعّلة" : "معطّلة"}
          </span>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Switch label="تفعيل برنامج النقاط" checked={data.rewards.enabled} onChange={(v) => patch("rewards", { enabled: v })} />
          <Field label="اسم البرنامج">
            <input
              value={data.rewards.programName}
              onChange={(e) => patch("rewards", { programName: e.target.value.slice(0, 40) })}
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
            />
          </Field>
          <Field label="وصف البرنامج يظهر للعميل">
            <textarea
              value={data.rewards.programDescription}
              onChange={(e) => patch("rewards", { programDescription: e.target.value.slice(0, 200) })}
              rows={2}
              className="w-full resize-none rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
            />
          </Field>
          <Field label="نقاط لكل 1 ₪ من قيمة الطعام" hint="0 = لا كسب تلقائي">
            <NumberInput value={data.rewards.pointsPerCurrency} min={0} max={100} step={0.1} onChange={(v) => patch("rewards", { pointsPerCurrency: v })} />
          </Field>
          <Field label="أقل قيمة طلب مؤهلة (₪)">
            <NumberInput value={data.rewards.minOrderForPoints} onChange={(v) => patch("rewards", { minOrderForPoints: v })} />
          </Field>
          <Field label="مكافأة أول طلب (نقطة)">
            <NumberInput value={data.rewards.firstOrderBonus} onChange={(v) => patch("rewards", { firstOrderBonus: v })} />
          </Field>
          <Field label="عدد الطلبات لمكافأة السلسلة">
            <NumberInput value={data.rewards.streakCount} max={100} onChange={(v) => patch("rewards", { streakCount: v })} />
          </Field>
          <Field label="مكافأة السلسلة (نقطة)">
            <NumberInput value={data.rewards.streakBonus} onChange={(v) => patch("rewards", { streakBonus: v })} />
          </Field>
          <Field label="نافذة السلسلة (أيام)" hint="أقصى فاصل بين طلبين ليُحتسبا متتاليين">
            <NumberInput value={data.rewards.streakWindowDays} min={1} max={365} onChange={(v) => patch("rewards", { streakWindowDays: v })} />
          </Field>
          <Field label="نقاط لكل أصغر وحدة استبدال" hint={`قيمة النقطة = ${formatPrice(data.rewards.pointValue)}`}>
            <NumberInput value={data.rewards.pointValue} min={0.01} max={1} step={0.01} onChange={(v) => patch("rewards", { pointValue: v })} />
          </Field>
          <Field label="أدنى نقاط قابلة للاستبدال">
            <NumberInput value={data.rewards.minRedeemPoints} onChange={(v) => patch("rewards", { minRedeemPoints: v })} />
          </Field>
          <Field label="أقصى نقاط لطلب واحد">
            <NumberInput value={data.rewards.maxRedeemPointsPerOrder} onChange={(v) => patch("rewards", { maxRedeemPointsPerOrder: v })} />
          </Field>
          <Field label="أقصى نسبة استبدال من قيمة الطعام (%)">
            <NumberInput value={data.rewards.maxRedeemPercentOfOrder} max={100} onChange={(v) => patch("rewards", { maxRedeemPercentOfOrder: v })} />
          </Field>
          <Field label="صلاحية النقاط (أيام)" hint="0 = بلا انتهاء">
            <NumberInput value={data.rewards.pointsExpiryDays} max={3650} onChange={(v) => patch("rewards", { pointsExpiryDays: v })} />
          </Field>
          <Field label="نوع الطلبات المؤهلة">
            <select
              value={data.rewards.eligibleOrderTypes}
              onChange={(e) => patch("rewards", { eligibleOrderTypes: e.target.value as AdminFeatures["rewards"]["eligibleOrderTypes"] })}
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
            >
              <option value="both">توصيل واستلام</option>
              <option value="delivery">توصيل فقط</option>
              <option value="pickup">استلام فقط</option>
            </select>
          </Field>
          <Switch label="نقاط على طلبات الاستلام" checked={data.rewards.allowPickupEarn} onChange={(v) => patch("rewards", { allowPickupEarn: v })} />
          <Switch label="نقاط مع كوبونات الخصم" checked={data.rewards.allowCouponEarn} onChange={(v) => patch("rewards", { allowCouponEarn: v })} />
          <Switch label="السماح بجمع النقاط مع العروض" checked={data.rewards.allowStackWithPromos} onChange={(v) => patch("rewards", { allowStackWithPromos: v })} />
        </div>

        {/* حملات المضاعفة */}
        <div className="mt-4 rounded-xl bg-secondary/60 p-3">
          <p className="mb-2 text-[11px] font-bold text-foreground-muted">حملات نقاط مضاعفة</p>
          {data.rewards.campaigns.length === 0 ? (
            <p className="text-[11px] text-foreground-muted">لا توجد حملات.</p>
          ) : (
            <ul className="mb-2 space-y-1">
              {data.rewards.campaigns.map((campaign, index) => (
                <li key={campaign.id} className="flex items-center justify-between gap-2 rounded-lg bg-background/40 px-2 py-1.5 text-[11px]">
                  <span className="font-bold">{campaign.name} — ×{campaign.multiplier}</span>
                  <span className="flex items-center gap-2 text-foreground-muted">
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={campaign.enabled}
                        onChange={(e) => {
                          const next = [...data.rewards.campaigns];
                          next[index] = { ...campaign, enabled: e.target.checked };
                          patch("rewards", { campaigns: next });
                        }}
                      />
                      نشطة
                    </label>
                    <button
                      type="button"
                      onClick={() => patch("rewards", { campaigns: data.rewards.campaigns.filter((c) => c.id !== campaign.id) })}
                      className="text-danger"
                      aria-label="حذف الحملة"
                    >
                      <X className="size-3.5" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <input
              value={campaignDraft.name}
              onChange={(e) => setCampaignDraft({ ...campaignDraft, name: e.target.value.slice(0, 40) })}
              placeholder="اسم الحملة"
              className="min-w-0 flex-1 rounded-lg border border-glass-border bg-background/60 px-2 py-1.5 text-[11px] outline-none"
            />
            <input
              type="number"
              min={1.1}
              max={10}
              step={0.1}
              value={campaignDraft.multiplier}
              onChange={(e) => setCampaignDraft({ ...campaignDraft, multiplier: Number(e.target.value) || 1 })}
              className="w-20 rounded-lg border border-glass-border bg-background/60 px-2 py-1.5 text-[11px] outline-none"
            />
            <button
              type="button"
              disabled={!campaignDraft.name.trim()}
              onClick={() => {
                patch("rewards", {
                  campaigns: [
                    ...data.rewards.campaigns,
                    {
                      id: `c_${Date.now()}`,
                      name: campaignDraft.name.trim(),
                      multiplier: Math.min(10, Math.max(1.1, campaignDraft.multiplier)),
                      startAt: null, endAt: null, restaurantIds: [], enabled: true,
                    },
                  ],
                });
                setCampaignDraft({ name: "", multiplier: 2 });
              }}
              className="flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
            >
              <Plus className="size-3" /> إضافة
            </button>
          </div>
        </div>

        {/* استثناءات المطاعم */}
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(["excludedRestaurantIds", "eligibleRestaurantIds"] as const).map((key) => (
            <div key={key} className="rounded-xl bg-secondary/60 p-3">
              <p className="mb-1 text-[11px] font-bold text-foreground-muted">
                {key === "excludedRestaurantIds" ? "مطاعم مستثناة من النقاط" : "قصر النقاط على مطاعم محددة (فارغة = الكل)"}
              </p>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {data.rewards[key].length === 0 && <span className="text-[10px] text-foreground-muted">لا شيء</span>}
                {data.rewards[key].map((id) => (
                  <span key={id} className="flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary">
                    {restaurantName(id)}
                    <button
                      type="button"
                      onClick={() => patch("rewards", { [key]: data.rewards[key].filter((x) => x !== id) } as never)}
                      aria-label="إزالة"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
              <select
                value=""
                onChange={(e) => {
                  const id = e.target.value;
                  if (id && !data.rewards[key].includes(id)) {
                    patch("rewards", { [key]: [...data.rewards[key], id] } as never);
                  }
                }}
                className="w-full rounded-lg border border-glass-border bg-background/60 px-2 py-1.5 text-[11px] outline-none"
              >
                <option value="">+ اختر مطعماً</option>
                {restaurants.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </section>

      {/* ================= الاستلام ================= */}
      <section className={card}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <Store className="size-4 text-primary" /> الاستلام من المطعم
          </h3>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${data.pickup.enabled ? "bg-accent/15 text-accent" : "bg-foreground/10 text-foreground-muted"}`}>
            {data.pickup.enabled ? "مفعّل" : "معطّل"}
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Switch label="تفعيل خيار الاستلام" checked={data.pickup.enabled} onChange={(v) => patch("pickup", { enabled: v })} />
          <Switch label="السماح بالجدولة لطلبات الاستلام" checked={data.pickup.allowScheduled} onChange={(v) => patch("pickup", { allowScheduled: v })} />
          <Field label="رسم الاستلام (₪)" hint="الافتراضي 0 — لا رسم توصيل">
            <NumberInput value={data.pickup.fee} max={100} step={0.5} onChange={(v) => patch("pickup", { fee: v })} />
          </Field>
          <Field label="أقل قيمة لطلب الاستلام (₪)">
            <NumberInput value={data.pickup.minOrder} onChange={(v) => patch("pickup", { minOrder: v })} />
          </Field>
          <Field label="مدة التحضير المتوقعة (دقيقة)">
            <NumberInput value={data.pickup.defaultPrepMinutes} min={5} max={180} onChange={(v) => patch("pickup", { defaultPrepMinutes: v })} />
          </Field>
          <Field label="إيقاف الاستلام مؤقتاً حتى" hint="اتركه فارغاً للتعطيل الفوري">
            <input
              type="datetime-local"
              value={data.pickup.pausedUntil ? new Date(data.pickup.pausedUntil).toISOString().slice(0, 16) : ""}
              onChange={(e) => patch("pickup", { pausedUntil: e.target.value ? new Date(e.target.value).getTime() : null })}
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
            />
          </Field>
        </div>

        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {(["disabledRestaurantIds", "enabledRestaurantIds"] as const).map((key) => (
            <div key={key} className="rounded-xl bg-secondary/60 p-3">
              <p className="mb-1 text-[11px] font-bold text-foreground-muted">
                {key === "disabledRestaurantIds" ? "مطاعم لا تدعم الاستلام" : "قصر الاستلام على مطاعم محددة (فارغة = الكل)"}
              </p>
              <div className="mb-1.5 flex flex-wrap gap-1">
                {data.pickup[key].length === 0 && <span className="text-[10px] text-foreground-muted">لا شيء</span>}
                {data.pickup[key].map((id) => (
                  <span key={id} className="flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary">
                    {restaurantName(id)}
                    <button
                      type="button"
                      onClick={() => patch("pickup", { [key]: data.pickup[key].filter((x) => x !== id) } as never)}
                      aria-label="إزالة"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
              <select
                value=""
                onChange={(e) => {
                  const id = e.target.value;
                  if (id && !data.pickup[key].includes(id)) {
                    patch("pickup", { [key]: [...data.pickup[key], id] } as never);
                  }
                }}
                className="w-full rounded-lg border border-glass-border bg-background/60 px-2 py-1.5 text-[11px] outline-none"
              >
                <option value="">+ اختر مطعماً</option>
                {restaurants.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </section>

      {/* ================= البحث ================= */}
      <section className={card}>
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold">
          <SearchIcon className="size-4 text-primary" /> البحث والفلاتر والترتيب
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          <Switch label="تفعيل البحث المتقدم" checked={data.search.enabled} onChange={(v) => patch("search", { enabled: v })} />
          <Switch label="اقتراحات الإكمال التلقائي" checked={data.search.suggestionsEnabled} onChange={(v) => patch("search", { suggestionsEnabled: v })} />
          <Field label="عدد عناصر سجل البحث المحلي">
            <NumberInput value={data.search.recentSearchesSize} min={1} max={20} onChange={(v) => patch("search", { recentSearchesSize: v })} />
          </Field>
        </div>

        <p className="mb-1 mt-3 text-[11px] font-bold text-foreground-muted">الفلاتر المعروضة للعميل</p>
        <div className="flex flex-wrap gap-2">
          {["openNow", "delivery", "pickup", "cuisine", "price", "rating", "offers"].map((key) => {
            const active = data.search.enabledFilters.includes(key);
            const labels: Record<string, string> = {
              openNow: "مفتوح الآن", delivery: "توصيل", pickup: "استلام",
              cuisine: "المطبخ", price: "السعر", rating: "التقييم", offers: "عروض",
            };
            return (
              <button
                key={key}
                type="button"
                onClick={() =>
                  patch("search", {
                    enabledFilters: active
                      ? data.search.enabledFilters.filter((f) => f !== key)
                      : [...data.search.enabledFilters, key],
                  })
                }
                className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${active ? "bg-primary text-white" : "bg-secondary text-foreground-muted"}`}
              >
                {labels[key]}
              </button>
            );
          })}
        </div>

        <p className="mb-1 mt-3 text-[11px] font-bold text-foreground-muted">خيارات الترتيب</p>
        <div className="flex flex-wrap gap-2">
          {[
            ["featured", "المميّزة"], ["rating", "الأعلى تقييماً"], ["popular", "الأكثر طلباً"],
            ["priceAsc", "الأقل سعراً"], ["priceDesc", "الأعلى سعراً"], ["newest", "الأحدث"],
          ].map(([key, label]) => {
            const active = data.search.enabledSorts.includes(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() =>
                  patch("search", {
                    enabledSorts: active
                      ? data.search.enabledSorts.filter((s) => s !== key)
                      : [...data.search.enabledSorts, key],
                  })
                }
                className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${active ? "bg-accent text-white" : "bg-secondary text-foreground-muted"}`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <p className="mt-2 flex items-start gap-1 text-[10px] text-foreground-muted">
          <Info className="mt-0.5 size-3 shrink-0" />
          «الأكثر طلباً» يعتمد عدد التقييمات الحقيقي — لا أرقام مصطنعة.
        </p>
      </section>

      {/* ================= التقييمات ================= */}
      <section className={card}>
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold">
          <Star className="size-4 text-primary" /> التقييمات
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          <Switch label="تقييم المطعم" checked={data.ratings.restaurantEnabled} onChange={(v) => patch("ratings", { restaurantEnabled: v })} />
          <Switch label="تقييم المندوب" checked={data.ratings.driverEnabled} onChange={(v) => patch("ratings", { driverEnabled: v })} />
          <Switch label="السماح بالإبلاغ عن تقييم" checked={data.ratings.allowReport} onChange={(v) => patch("ratings", { allowReport: v })} />
          <Field label="إخفاء تلقائي بعد عدد بلاغات" hint="0 = لا إخفاء تلقائي (المراجعة يدوية)">
            <NumberInput value={data.ratings.autoHideAfterReports} max={50} onChange={(v) => patch("ratings", { autoHideAfterReports: v })} />
          </Field>
        </div>
      </section>

      {/* ================= الإكراميات ================= */}
      <section className={card}>
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold">
          <HandCoins className="size-4 text-primary" /> الإكراميات النقدية
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          <Switch label="تفعيل الإكراميات" checked={data.tips.enabled} onChange={(v) => patch("tips", { enabled: v })} />
          <Switch label="السماح بمبلغ مخصص" checked={data.tips.allowCustom} onChange={(v) => patch("tips", { allowCustom: v })} />
          <Field label="أقل إكرامية (₪)">
            <NumberInput value={data.tips.minAmount} max={500} step={0.5} onChange={(v) => patch("tips", { minAmount: v })} />
          </Field>
          <Field label="أعلى إكرامية (₪)">
            <NumberInput value={data.tips.maxAmount} max={500} step={0.5} onChange={(v) => patch("tips", { maxAmount: v })} />
          </Field>
          <Field label="وقت اختيار الإكرامية">
            <select
              value={data.tips.timing}
              onChange={(e) => patch("tips", { timing: e.target.value as "checkout" | "after_delivery" })}
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
            >
              <option value="checkout">وقت الطلب</option>
              <option value="after_delivery">بعد التوصيل</option>
            </select>
          </Field>
          <Field label="المبالغ المقترحة (مفصولة بفاصلة)">
            <input
              value={data.tips.suggestedAmounts.join(", ")}
              onChange={(e) =>
                patch("tips", {
                  suggestedAmounts: e.target.value
                    .split(",")
                    .map((v) => Number(v.trim()))
                    .filter((n) => Number.isFinite(n) && n > 0 && n <= 500)
                    .slice(0, 6),
                })
              }
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm outline-none"
            />
          </Field>
        </div>
        <p className="mt-2 flex items-start gap-1 rounded-xl bg-secondary/60 px-3 py-2 text-[10px] leading-relaxed text-foreground-muted">
          <Info className="mt-0.5 size-3 shrink-0" />
          الإكرامية تُدفع نقداً للمندوب ولا تدخل إيراد المنصة ولا العمولة ولا محافظ المستحقات،
          ولا تُحصَّل ضمن إجمالي الطلب.
        </p>
      </section>

      {/* ================= المحادثة ================= */}
      <section className={card}>
        <h3 className="mb-2 flex items-center gap-2 text-sm font-bold">
          <MessageSquare className="size-4 text-primary" /> المحادثة داخل الطلب
        </h3>
        <p className="mb-2 text-[11px] leading-relaxed text-foreground-muted">
          محادثة محصورة بكل طلب (عميل/مندوب/مطعم/إدارة) عبر Firestore فقط بلا أي خدمة مدفوعة.
          حدّ 12 رسالة/دقيقة لكل مرسل، وطول الرسالة 500 حرف، وتُغلق المحادثة بانتهاء الطلب.
          تقدير التكلفة في <code className="rounded bg-secondary px-1">docs/CHAT_COST_STUDY_AR.md</code>.
        </p>
        <Switch label="تفعيل محادثة الطلب" checked={data.chat.enabled} onChange={(v) => patch("chat", { enabled: v })} />
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <Field label="حد الرسائل/الدقيقة (لكل مرسل)" hint="حدّ موزّع في Firestore يعمل بين كل النسخ">
            <NumberInput value={data.chat.messagesPerMinute} min={1} max={60} onChange={(v) => patch("chat", { messagesPerMinute: v })} />
          </Field>
          <Field label="أقصى طول للرسالة (حرف)" hint="50-2000">
            <NumberInput value={data.chat.maxMessageLength} min={50} max={2000} onChange={(v) => patch("chat", { maxMessageLength: v })} />
          </Field>
          <Field label="سقف رسائل الطلب الواحد" hint="عدّاد يومي لكل طلب">
            <NumberInput value={data.chat.maxPerOrder} min={1} max={500} onChange={(v) => patch("chat", { maxPerOrder: v })} />
          </Field>
        </div>
      </section>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {saving ? "جارٍ الحفظ…" : "حفظ كل الإعدادات"}
        </button>
      </div>
    </div>
  );
}
