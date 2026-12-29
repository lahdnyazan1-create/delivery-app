// src/components/cart/PickupInfo.tsx
// ============================================================================
// ✅ بطاقة معلومات الاستلام من المطعم: العنوان، الهاتف، ووقت التحضير المتوقع.
// ============================================================================
"use client";

import { Store, Phone, Clock, MapPin } from "lucide-react";

export function PickupInfo({
  restaurantName,
  address,
  phone,
  prepMinutes,
}: {
  restaurantName?: string;
  address?: string | null;
  phone?: string | null;
  prepMinutes: number;
}) {
  return (
    <div className="glass mb-4 rounded-3xl p-4" dir="rtl">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-foreground">
        <Store className="size-4 text-primary" /> استلام من {restaurantName || "المطعم"}
      </p>
      <ul className="space-y-1.5 text-xs text-foreground-muted">
        <li className="flex items-start gap-1.5">
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-primary" />
          <span>{address || "عنوان المطعم يظهر في صفحة الطلب بعد القبول."}</span>
        </li>
        {phone && (
          <li className="flex items-center gap-1.5">
            <Phone className="size-3.5 shrink-0 text-primary" />
            <a href={`tel:${phone}`} className="font-bold text-accent underline">
              {phone}
            </a>
          </li>
        )}
        <li className="flex items-center gap-1.5">
          <Clock className="size-3.5 shrink-0 text-primary" />
          <span>مدة التحضير المتوقعة: {prepMinutes} دقيقة تقريباً.</span>
        </li>
      </ul>
      <p className="mt-2 rounded-xl bg-secondary px-3 py-2 text-[11px] leading-relaxed text-foreground-muted">
        لن يُسند مندوب لهذا الطلب. عند جاهزيته يصلك إشعار «جاهز للاستلام»، وبعد استلامك
        تؤكد ذلك من صفحة الطلب لتُغلق العملية وتُضاف نقاطك.
      </p>
    </div>
  );
}
