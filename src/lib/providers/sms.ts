// ✅ واجهة SMS — لا مزوّد مدفوع مفعّل افتراضياً.
//    عند تفعيل مزوّد: أضف تنفيذاً هنا يُستدعى من Cloud Functions (لا من المتصفح)،
//    لأن مفاتيح المزوّدين لا يجوز أن تُشحن إلى الواجهة.
export type SmsResult =
  | { ok: true; providerId: string }
  | { ok: false; reason: "unconfigured" | "failed"; message?: string };

export async function sendSms(_params: {
  to: string;
  body: string;
}): Promise<SmsResult> {
  // لا مزوّد مفعّل: نُرجع حالة صريحة بدل نجاح وهمي.
  return { ok: false, reason: "unconfigured" };
}

export const smsConfigured = false;
