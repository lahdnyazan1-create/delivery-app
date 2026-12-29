"use client";

// ============================================================================
// دفتر العناوين: عدة عناوين محفوظة، عنوان افتراضي، وربط اختياري بمنطقة
// التوصيل. لا يشترط GPS إطلاقاً — الحقول النصية كافية للوصول.
// ============================================================================

import React, { useEffect, useMemo, useState } from "react";
import { MapPin, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { useToastStore } from "@/store/useToastStore";
import {
  createAddress,
  deleteAddress,
  fetchAddresses,
  formatSavedAddress,
  updateAddress,
} from "@/lib/addresses";
import { inputClass, labelClass } from "@/components/admin/shared";
import type { SavedAddress } from "@/types/database";

const emptyForm = {
  label: "المنزل",
  governorate: "",
  town: "",
  area: "",
  neighborhood: "",
  street: "",
  landmark: "",
  details: "",
  phone: "",
  zoneId: "",
  isDefault: false,
};

export function AddressBook() {
  const { user, zones } = useAppStore();
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!user?.uid) return;
    setLoading(true);
    try {
      setAddresses(await fetchAddresses(user.uid));
    } catch (e: any) {
      console.error("addresses load", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    setForm((f) => ({ ...f, phone: f.phone || user?.phone || "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const defaultId = user?.defaultAddressId || null;
  const zoneName = useMemo(() => {
    const map = new Map(zones.map((z) => [z.id, z.name]));
    return (id?: string | null) => (id ? map.get(id) || "منطقة محذوفة" : "بدون ربط");
  }, [zones]);

  const reset = () => {
    setEditingId(null);
    setForm({ ...emptyForm, phone: user?.phone || "" });
  };

  const startEdit = (a: SavedAddress) => {
    setEditingId(a.id);
    setForm({
      label: a.label || "المنزل",
      governorate: a.governorate || "",
      town: a.town || "",
      area: a.area || "",
      neighborhood: a.neighborhood || "",
      street: a.street || "",
      landmark: a.landmark || "",
      details: a.details || "",
      phone: a.phone || user?.phone || "",
      zoneId: a.zoneId || "",
      isDefault: defaultId === a.id,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid) return;
    if (!form.label.trim() || !form.town.trim() || !form.street.trim()) {
      useToastStore.getState().error("الاسم والبلدة والشارع مطلوبة");
      return;
    }
    setBusy(true);
    const payload = {
      label: form.label.trim(),
      governorate: form.governorate.trim(),
      town: form.town.trim(),
      area: form.area.trim(),
      neighborhood: form.neighborhood.trim(),
      street: form.street.trim(),
      landmark: form.landmark.trim(),
      details: form.details.trim(),
      phone: form.phone.trim(),
      zoneId: form.zoneId || null,
      isDefault: form.isDefault,
    };
    try {
      if (editingId) {
        await updateAddress(user.uid, editingId, payload);
        useToastStore.getState().success("تم حفظ العنوان");
      } else {
        await createAddress(user.uid, payload);
        useToastStore.getState().success("تمت إضافة العنوان");
      }
      reset();
      await load();
    } catch (error: any) {
      useToastStore.getState().error(
        error?.code === "permission-denied"
          ? "تم الرفض — انشر قواعد Firestore المحدّثة"
          : `فشل الحفظ: ${error?.message || "خطأ"}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (a: SavedAddress) => {
    if (!user?.uid) return;
    const ok = await useToastStore.getState().confirm({
      title: `حذف عنوان "${a.label}"؟`,
      message: "سيُحذف من دفترك فقط، والطلبات السابقة لا تتأثر.",
      confirmText: "حذف",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteAddress(user.uid, a.id);
      if (editingId === a.id) reset();
      await load();
    } catch (e: any) {
      useToastStore.getState().error(`فشل الحذف: ${e?.message || ""}`);
    }
  };

  const makeDefault = async (a: SavedAddress) => {
    if (!user?.uid) return;
    try {
      await updateAddress(user.uid, a.id, { isDefault: true });
      await load();
      useToastStore.getState().success("تم تعيين العنوان الافتراضي");
    } catch (e: any) {
      useToastStore.getState().error(`فشل التعيين: ${e?.message || ""}`);
    }
  };

  if (!user) return null;

  return (
    <div className="glass mb-5 space-y-3 rounded-2xl p-4" dir="rtl">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-sm font-bold">
          <MapPin className="size-4 text-primary" /> دفتر العناوين
        </p>
        <span className="text-[11px] text-foreground-muted">{addresses.length} عنوان</span>
      </div>

      {loading ? (
        <p className="text-xs text-foreground-muted">جارٍ التحميل…</p>
      ) : addresses.length === 0 ? (
        <p className="rounded-xl bg-secondary px-3 py-2 text-xs text-foreground-muted">
          لا عناوين محفوظة بعد. أضف عنواناً ليظهر تلقائياً في السلة.
        </p>
      ) : (
        <div className="space-y-2">
          {addresses.map((a) => (
            <div key={a.id} className="rounded-xl bg-secondary p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold">
                    {a.label}
                    {defaultId === a.id && (
                      <span className="mr-2 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] text-primary">
                        افتراضي
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-[11px] leading-5 text-foreground-muted">
                    {formatSavedAddress(a)}
                  </p>
                  <p className="text-[10px] text-foreground-muted">
                    {a.phone} · {zoneName(a.zoneId)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  {defaultId !== a.id && (
                    <button
                      type="button"
                      onClick={() => makeDefault(a)}
                      title="تعيين افتراضي"
                      className="rounded-lg bg-background p-2 text-accent"
                    >
                      <Star className="size-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => startEdit(a)}
                    title="تعديل"
                    className="rounded-lg bg-background p-2 text-primary"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(a)}
                    title="حذف"
                    className="rounded-lg bg-danger/10 p-2 text-danger"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-2 border-t border-glass-border pt-3">
        <p className="text-xs font-bold text-foreground-muted">
          {editingId ? "تعديل العنوان" : "إضافة عنوان"}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={labelClass}>الاسم (منزل/عمل)</label>
            <input
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>المحافظة</label>
            <input
              value={form.governorate}
              onChange={(e) => setForm({ ...form, governorate: e.target.value })}
              className={inputClass}
              placeholder="نابلس"
            />
          </div>
          <div>
            <label className={labelClass}>البلدة *</label>
            <input
              required
              value={form.town}
              onChange={(e) => setForm({ ...form, town: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>المنطقة</label>
            <input
              value={form.area}
              onChange={(e) => setForm({ ...form, area: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>الحي</label>
            <input
              value={form.neighborhood}
              onChange={(e) => setForm({ ...form, neighborhood: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>الشارع *</label>
            <input
              required
              value={form.street}
              onChange={(e) => setForm({ ...form, street: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>أقرب معلم</label>
            <input
              value={form.landmark}
              onChange={(e) => setForm({ ...form, landmark: e.target.value })}
              className={inputClass}
              placeholder="قرب مسجد/مدرسة"
            />
          </div>
          <div>
            <label className={labelClass}>رقم الهاتف</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className={inputClass}
            />
          </div>
        </div>
        <div>
          <label className={labelClass}>وصف تفصيلي (طابق/لون الباب/ملاحظات)</label>
          <textarea
            rows={2}
            value={form.details}
            onChange={(e) => setForm({ ...form, details: e.target.value })}
            className={`${inputClass} resize-none`}
          />
        </div>
        <div>
          <label className={labelClass}>منطقة التوصيل المرتبطة (اختياري)</label>
          <select
            value={form.zoneId}
            onChange={(e) => setForm({ ...form, zoneId: e.target.value })}
            className={inputClass}
          >
            <option value="">بدون ربط — اخترها في السلة</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold">
          <input
            type="checkbox"
            checked={form.isDefault}
            onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
          />
          اجعله العنوان الافتراضي
        </label>
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={busy}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary py-2.5 text-xs font-bold text-white disabled:opacity-50"
          >
            <Plus className="size-3.5" />
            {busy ? "جارٍ الحفظ…" : editingId ? "حفظ التعديل" : "إضافة العنوان"}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={reset}
              className="rounded-xl bg-secondary px-4 text-xs font-bold text-foreground-muted"
            >
              إلغاء
            </button>
          )}
        </div>
        <p className="text-[10px] text-foreground-muted">
          لا حاجة لتشغيل GPS — الوصف والمعلم يكفيان للوصول.
        </p>
      </form>
    </div>
  );
}
