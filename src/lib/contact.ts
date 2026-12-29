// src/lib/contact.ts
// ============================================================================
// روابط اتصال مجانية 100%: tel: + wa.me. لا تُرسل أي رسالة تلقائياً —
// واتساب يفتح المحادثة برسالة جاهزة ويبقى على المستخدم تأكيد الإرسال.
// ============================================================================

export const SUPPORT_WHATSAPP =
  process.env.NEXT_PUBLIC_ADMIN_WHATSAPP?.trim() || "";

/** تحويل الرقم المحلي الفلسطيني (05xxxxxxxx) إلى صيغة دولية بلا + */
export function normalizeWhatsAppPhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/[^\d]/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0")) return `970${digits.slice(1)}`;
  return digits;
}

export function whatsappUrl(phone: string | null | undefined, message: string): string | null {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized || normalized.length < 8) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export function orderWhatsAppMessage(params: {
  orderId: string;
  restaurantName?: string;
  statusLabel?: string;
  side: "customer" | "courier";
}): string {
  const shortId = params.orderId.slice(-6);
  const restaurant = params.restaurantName ? ` من ${params.restaurantName}` : "";
  if (params.side === "courier") {
    return `مرحباً، أنا مندوب طلب #${shortId}${restaurant}. وصلت لتسليم طلبك، هل يمكنك تأكيد العنوان؟ (الرسالة لم تُرسل بعد — اضغط إرسال في واتساب)`;
  }
  return `مرحباً، بخصوص طلبي #${shortId}${restaurant}${params.statusLabel ? ` — الحالة: ${params.statusLabel}` : ""}. (الرسالة لم تُرسل بعد — اضغط إرسال في واتساب)`;
}
