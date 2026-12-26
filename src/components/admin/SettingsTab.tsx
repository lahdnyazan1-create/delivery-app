"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Save, Settings2 } from "lucide-react";
import { useToastStore } from "@/store/useToastStore";
import {
  fetchPlatformSettings,
  savePlatformSettings,
} from "@/lib/platformSettings";
import type { PlatformSettings } from "@/types/database";
import { inputClass, labelClass } from "./shared";

export function SettingsTab() {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchPlatformSettings()
      .then(setSettings)
      .finally(() => setLoading(false));
  }, []);

  const patch = (next: Partial<PlatformSettings>) =>
    setSettings((prev) => ({ ...(prev || {}), ...next }));

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    const result = await savePlatformSettings({
      allowNewOrders: settings.allowNewOrders !== false,
      maintenanceMode: settings.maintenanceMode === true,
      maintenanceMessage: settings.maintenanceMessage || "",
      supportPhone: settings.supportPhone || "",
      supportWhatsapp: settings.supportWhatsapp || "",
    });
    setSaving(false);
    if (!result.ok) {
      useToastStore.getState().error(result.message || "تعذّر الحفظ");
      return;
    }
    useToastStore.getState().success("تم حفظ إعدادات المنصة");
  };

  if (loading || !settings) {
    return <p className="py-10 text-center text-sm text-foreground-muted">جارٍ تحميل الإعدادات…</p>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="glass rounded-2xl p-5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-primary">
          <Settings2 className="size-5" /> إعدادات التشغيل
        </h2>
        <p className="mt-1 text-xs text-foreground-muted">
          تُفرض على الخادم مباشرة في `placeOrder` — ليست إخفاء أزرار.
        </p>

        <label className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-secondary p-3">
          <span className="text-sm font-bold">استقبال طلبات جديدة</span>
          <input
            type="checkbox"
            checked={settings.allowNewOrders !== false}
            onChange={(e) => patch({ allowNewOrders: e.target.checked })}
            className="size-5 accent-[rgb(0,200,83)]"
          />
        </label>

        <label className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-secondary p-3">
          <span className="text-sm font-bold">وضع الصيانة (يمنع كل الطلبات)</span>
          <input
            type="checkbox"
            checked={settings.maintenanceMode === true}
            onChange={(e) => patch({ maintenanceMode: e.target.checked })}
            className="size-5 accent-amber-500"
          />
        </label>

        <div className="mt-4">
          <label className={labelClass}>رسالة الصيانة/الإغلاق للعميل</label>
          <textarea
            value={settings.maintenanceMessage || ""}
            onChange={(e) => patch({ maintenanceMessage: e.target.value })}
            maxLength={300}
            rows={3}
            placeholder="نعود بعد قليل…"
            className={inputClass}
          />
        </div>

        {(settings.maintenanceMode || settings.allowNewOrders === false) && (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-xs font-bold text-amber-500">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            الطلبات الجديدة مرفوضة من الخادم الآن. الطلبات القائمة تستمر.
          </p>
        )}
      </div>

      <div className="glass rounded-2xl p-5">
        <h2 className="text-lg font-bold text-primary">قنوات الدعم</h2>
        <p className="mt-1 text-xs text-foreground-muted">
          تُعرض في صفحة الدعم والملف الشخصي (لاحقاً) — الأرقام بصيغة دولية.
        </p>
        <div className="mt-4 space-y-3">
          <div>
            <label className={labelClass}>هاتف الدعم</label>
            <input
              value={settings.supportPhone || ""}
              onChange={(e) => patch({ supportPhone: e.target.value })}
              maxLength={30}
              dir="ltr"
              placeholder="+970…"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>واتساب الدعم</label>
            <input
              value={settings.supportWhatsapp || ""}
              onChange={(e) => patch({ supportWhatsapp: e.target.value })}
              maxLength={30}
              dir="ltr"
              placeholder="+970…"
              className={inputClass}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-60"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          {saving ? "جارٍ الحفظ…" : "حفظ الإعدادات"}
        </button>
        <p className="mt-2 text-[10px] text-foreground-muted">
          آخر تحديث: {settings.updatedAt ? new Date(settings.updatedAt).toLocaleString("ar-EG") : "—"}
        </p>
      </div>
    </div>
  );
}
