"use client";

import { useState } from "react";
import { Clock, Save } from "lucide-react";
import { useToastStore } from "@/store/useToastStore";
import { setRestaurantOpeningHours } from "@/lib/firestore";
import { ARABIC_DAYS, isWithinOpeningHours, openingHoursLabel } from "@/lib/openingHours";
import type { Restaurant } from "@/types/database";

export function OpeningHoursEditor({ restaurant }: { restaurant: Restaurant }) {
  const [open, setOpen] = useState(restaurant.openingHours?.open || "10:00");
  const [close, setClose] = useState(restaurant.openingHours?.close || "23:00");
  const [days, setDays] = useState<number[]>(restaurant.openingHours?.days || [0, 1, 2, 3, 4, 5, 6]);
  const [enabled, setEnabled] = useState(Boolean(restaurant.openingHours));
  const [busy, setBusy] = useState(false);

  const toggleDay = (d: number) =>
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));

  const save = async () => {
    setBusy(true);
    try {
      await setRestaurantOpeningHours(
        restaurant.id,
        enabled ? { open, close, days } : null,
      );
      useToastStore.getState().success(
        enabled ? "تم حفظ ساعات العمل" : "تم إلغاء قيود ساعات العمل",
      );
    } catch (e: any) {
      useToastStore.getState().error(
        e?.code === "permission-denied"
          ? "تم الرفض — انشر أحدث قواعد Firestore"
          : e?.message || "تعذّر حفظ ساعات العمل",
      );
    } finally {
      setBusy(false);
    }
  };

  const openNow = isWithinOpeningHours(restaurant.openingHours);

  return (
    <details className="glass mb-5 rounded-2xl p-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold">
        <span className="flex items-center gap-2">
          <Clock className="size-4 text-primary" /> ساعات العمل
        </span>
        <span className={`text-[11px] font-bold ${openNow ? "text-accent" : "text-amber-500"}`}>
          {restaurant.openingHours
            ? `${openNow ? "داخل الدوام" : "خارج الدوام"} · ${openingHoursLabel(restaurant.openingHours)}`
            : "بلا قيود — مفتوح دائماً"}
        </span>
      </summary>
      <div className="mt-3 space-y-3 border-t border-glass-border pt-3">
        <label className="flex items-center gap-2 text-xs font-bold">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          تفعيل ساعات عمل محددة
        </label>
        <div className={`grid grid-cols-2 gap-2 ${enabled ? "" : "opacity-50"}`}>
          <label className="text-[11px] text-foreground-muted">
            من
            <input
              type="time"
              value={open}
              disabled={!enabled}
              onChange={(e) => setOpen(e.target.value)}
              className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1.5 text-sm text-foreground"
            />
          </label>
          <label className="text-[11px] text-foreground-muted">
            إلى
            <input
              type="time"
              value={close}
              disabled={!enabled}
              onChange={(e) => setClose(e.target.value)}
              className="mt-1 w-full rounded-lg border border-glass-border bg-secondary px-2 py-1.5 text-sm text-foreground"
            />
          </label>
        </div>
        <div className={`flex flex-wrap gap-1.5 ${enabled ? "" : "opacity-50"}`}>
          {ARABIC_DAYS.map((label, d) => {
            const selected = days.includes(d);
            return (
              <button
                key={d}
                type="button"
                disabled={!enabled}
                onClick={() => toggleDay(d)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                  selected ? "bg-primary text-white" : "bg-secondary text-foreground-muted"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-foreground-muted">
          إن كان وقت الإغلاق أصغر من الفتح (مثل 18:00–02:00) فهو دوام ليلي.
          الطلبات خارج الدوام تُرفض من الخادم.
        </p>
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="flex items-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-60"
        >
          <Save className="size-3.5" /> {busy ? "جارٍ الحفظ…" : "حفظ ساعات العمل"}
        </button>
      </div>
    </details>
  );
}
