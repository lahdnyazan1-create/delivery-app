"use client";

// ============================================================================
// إدارة قائمة المطعم من صاحب المطعم مباشرةً (بدون تدخل الإدارة):
// إضافة/تعديل/إخفاء/حذف الأطباق والأسعار. القواعد تمنع لمس أطباق مطعم آخر.
// ============================================================================

import React, { useMemo, useState } from "react";
import { Pencil, Plus, Trash2, Eye, EyeOff } from "lucide-react";
import { useDataStore } from "@/store/useDataStore";
import { useToastStore } from "@/store/useToastStore";
import { addDish, deleteDish, updateDish } from "@/lib/firestore";
import { ImageUploader } from "@/components/ui/ImageUploader";
import { formatPrice } from "@/constants/currency";
import type { Dish, DishAddon } from "@/types/database";

const emptyForm = {
  name: "",
  description: "",
  price: 0,
  category: "أطباق رئيسية",
  image: "",
  available: true,
  addons: [] as DishAddon[],
};

export function MenuManager({ restaurantId }: { restaurantId: string }) {
  const dishes = useDataStore((s) => s.dishes);
  const myDishes = useMemo(
    () => dishes.filter((d) => d.restaurantId === restaurantId),
    [dishes, restaurantId],
  );

  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addonName, setAddonName] = useState("");
  const [addonPrice, setAddonPrice] = useState(0);

  const categories = useMemo(
    () => Array.from(new Set(myDishes.map((d) => d.category).filter(Boolean))),
    [myDishes],
  );

  const reset = () => {
    setEditingId(null);
    setForm({ ...emptyForm, addons: [] });
    setAddonName("");
    setAddonPrice(0);
  };

  const startEdit = (dish: Dish) => {
    setEditingId(dish.id);
    setForm({
      name: dish.name,
      description: dish.description || "",
      price: Number(dish.price) || 0,
      category: dish.category || "أطباق رئيسية",
      image: dish.image || "",
      available: dish.available !== false,
      addons: (dish.addons || []).map((a) => ({ ...a })),
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (!Number.isFinite(form.price) || form.price < 0) {
      useToastStore.getState().error("أدخل سعراً صحيحاً");
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        await updateDish(editingId, {
          name: form.name.trim(),
          description: form.description.trim(),
          price: Number(form.price),
          category: form.category.trim() || "أطباق رئيسية",
          image: form.image || "",
          available: form.available,
          addons: form.addons,
        });
        useToastStore.getState().success("تم حفظ الطبق");
      } else {
        await addDish({
          restaurantId,
          name: form.name.trim(),
          description: form.description.trim(),
          price: Number(form.price),
          category: form.category.trim() || "أطباق رئيسية",
          image: form.image || undefined,
          available: form.available,
          addons: form.addons,
          createdAt: Date.now(),
        });
        useToastStore.getState().success("أُضيف الطبق");
      }
      reset();
    } catch (error: any) {
      useToastStore.getState().error(
        error?.code === "permission-denied"
          ? "تم الرفض — تأكد من نشر قواعد Firestore المحدّثة"
          : `فشل الحفظ: ${error?.message || "خطأ غير معروف"}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (dish: Dish) => {
    const ok = await useToastStore.getState().confirm({
      title: `حذف "${dish.name}"؟`,
      message: "سيُخفى من القائمة نهائياً. الطلبات السابقة تحتفظ باسمه وسعره.",
      confirmText: "حذف الطبق",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteDish(dish.id);
      if (editingId === dish.id) reset();
      useToastStore.getState().success("تم حذف الطبق");
    } catch (error: any) {
      useToastStore.getState().error(`فشل الحذف: ${error?.message || ""}`);
    }
  };

  const toggleAvailable = async (dish: Dish) => {
    try {
      await updateDish(dish.id, { available: !(dish.available !== false) });
    } catch (error: any) {
      useToastStore.getState().error(`فشل التحديث: ${error?.message || ""}`);
    }
  };

  return (
    <div className="grid gap-4 pb-8 lg:grid-cols-3" dir="rtl">
      <form onSubmit={handleSave} className="glass h-fit space-y-3 rounded-2xl p-4">
        <h2 className="text-sm font-bold text-primary">
          {editingId ? "تعديل طبق" : "إضافة طبق جديد"}
        </h2>
        <div>
          <label className="mb-1 block text-[11px] font-bold text-foreground-muted">صورة الطبق</label>
          {editingId ? (
            <ImageUploader
              folder="dishes"
              entityId={editingId}
              currentUrl={form.image}
              onUploaded={(url) => setForm({ ...form, image: url })}
            />
          ) : (
            <p className="rounded-lg bg-secondary px-3 py-2 text-[11px] text-foreground-muted">
              احفظ الطبق أولاً، ثم عدّله لإضافة صورة (قواعد التخزين تتحقق من
              ملكية الطبق).
            </p>
          )}
        </div>
        <input
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="اسم الطبق"
          className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm"
        />
        <textarea
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="وصف قصير"
          rows={2}
          className="w-full resize-none rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm"
        />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11px] font-bold text-foreground-muted">السعر (₪)</label>
            <input
              type="number"
              min={0}
              step="0.5"
              value={form.price}
              onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-bold text-foreground-muted">الفئة</label>
            <input
              list="vendor-categories"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm"
            />
            <datalist id="vendor-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold">
          <input
            type="checkbox"
            checked={form.available}
            onChange={(e) => setForm({ ...form, available: e.target.checked })}
          />
          متوفر للطلب الآن
        </label>

        {/* ✅ إضافات/خيارات الطبق — يراها الزبون في نافذة الطبق */}
        <div className="space-y-2 rounded-xl border border-glass-border bg-secondary/60 p-3">
          <p className="text-[11px] font-bold text-foreground-muted">
            إضافات اختيارية (جبنة، صوص، حجم…)
          </p>
          {form.addons.length > 0 && (
            <ul className="space-y-1">
              {form.addons.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 text-xs">
                  <span>{a.name}</span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-foreground-muted">+{formatPrice(a.price)}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm({ ...form, addons: form.addons.filter((x) => x.id !== a.id) })
                      }
                      className="text-danger"
                      aria-label={`حذف ${a.name}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <input
              value={addonName}
              onChange={(e) => setAddonName(e.target.value)}
              placeholder="اسم الإضافة"
              className="min-w-0 flex-1 rounded-lg border border-glass-border bg-background px-2 py-1.5 text-xs"
            />
            <input
              type="number"
              min={0}
              step="0.5"
              value={addonPrice}
              onChange={(e) => setAddonPrice(Number(e.target.value))}
              className="w-20 rounded-lg border border-glass-border bg-background px-2 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => {
                const name = addonName.trim();
                if (!name) return;
                if (!Number.isFinite(addonPrice) || addonPrice < 0) return;
                setForm({
                  ...form,
                  addons: [
                    ...form.addons,
                    { id: `a-${Date.now()}-${form.addons.length}`, name, price: addonPrice },
                  ],
                });
                setAddonName("");
                setAddonPrice(0);
              }}
              className="rounded-lg bg-primary/15 px-2.5 text-xs font-bold text-primary"
              aria-label="إضافة خيار"
            >
              <Plus className="size-3.5" />
            </button>
          </div>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-2.5 text-sm font-bold text-white disabled:opacity-50"
        >
          <Plus className="size-4" />
          {busy ? "جارٍ الحفظ…" : editingId ? "حفظ التعديلات" : "إضافة الطبق"}
        </button>
        {editingId && (
          <button
            type="button"
            onClick={reset}
            className="w-full rounded-xl border border-glass-border bg-secondary py-2 text-xs font-bold text-foreground-muted"
          >
            إلغاء التعديل
          </button>
        )}
      </form>

      <div className="space-y-3 lg:col-span-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">قائمة الطعام ({myDishes.length})</h2>
          <span className="text-[11px] text-foreground-muted">
            المتاح: {myDishes.filter((d) => d.available !== false).length}
          </span>
        </div>
        {myDishes.length === 0 ? (
          <div className="glass rounded-2xl p-8 text-center text-xs text-foreground-muted">
            لا أطباق بعد — أضف أول طبق من النموذج.
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {myDishes.map((dish) => (
              <div
                key={dish.id}
                className={`glass rounded-2xl p-3 ${dish.available === false ? "opacity-60" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{dish.name}</p>
                    <p className="text-[11px] text-foreground-muted">{dish.category}</p>
                    <p className="mt-1 text-sm font-extrabold text-primary">
                      {formatPrice(Number(dish.price) || 0)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      onClick={() => toggleAvailable(dish)}
                      title={dish.available === false ? "إظهار" : "إخفاء"}
                      className="rounded-lg bg-secondary p-2 text-foreground-muted"
                    >
                      {dish.available === false ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(dish)}
                      title="تعديل"
                      className="rounded-lg bg-secondary p-2 text-primary"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(dish)}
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
      </div>
    </div>
  );
}
