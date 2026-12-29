// ============================================================================
// ✅ إطار المزوّدين (Providers) — طبقة تجريد واحدة لكل خدمة خارجية:
//    إشعارات Push، SMS، بريد، خرائط، دفع، تخزين ملفات.
//
//    المبدأ: **المجاني أولاً**. كل مزوّد إما:
//      - `firebase` / `osm` / `builtin`  → يعمل بلا أي حساب مدفوع، أو
//      - `unconfigured`                   → غير مفعّل، ويُرجع نتيجة صريحة
//        `{ ok: false, reason: "unconfigured" }` بدل الفشل الصامت أو بيانات وهمية.
//
//    لا يوجد أي مزوّد مدفوع مفعّل افتراضياً، ولا مفاتيح في الكود — تُقرأ من
//    متغيرات البيئة العامة (NEXT_PUBLIC_*) أو إعدادات الخادم فقط.
//    التفاصيل والتكلفة في docs/PROVIDERS.md.
// ============================================================================

export type ProviderKind =
  | "notification"
  | "sms"
  | "email"
  | "maps"
  | "payment"
  | "storage";

export interface ProviderStatus {
  kind: ProviderKind;
  id: string;
  label: string;
  /** هل المزوّد جاهز للعمل الآن بمفاتيح/إعدادات موجودة؟ */
  configured: boolean;
  /** هل يحتاج حساباً مدفوعاً قبل التشغيل؟ (يُعرض للمشرف فقط) */
  paid: boolean;
  notes: string;
}

const env = (key: string): string =>
  (typeof process !== "undefined" ? process.env?.[key] : undefined) ?? "";

export const PROVIDERS: ProviderStatus[] = [
  {
    kind: "notification",
    id: "firebase-fcm",
    label: "Firebase Cloud Messaging",
    configured: Boolean(env("NEXT_PUBLIC_FIREBASE_API_KEY")),
    paid: false,
    notes: "مفعّل عبر firebase-messaging-sw.js وsendPushToUser في Cloud Functions (مجاني).",
  },
  {
    kind: "sms",
    id: "unconfigured",
    label: "SMS (لا مزوّد مفعّل)",
    configured: false,
    paid: true,
    notes:
      "لا يوجد مزوّد SMS مجاني دائم. عند الحاجة: Twilio/Vonage/MsgMedia (مدفوع). الواجهة جاهزة في sms.ts وتُرجع unconfigured حتى تُضاف المفاتيح.",
  },
  {
    kind: "email",
    id: "unconfigured",
    label: "بريد إلكتروني (لا مزوّد مفعّل)",
    configured: false,
    paid: false,
    notes:
      "البديل المجاني: Firebase Auth لإرسال روابط تحقق/استعادة كلمة المرور (مفعّل بالفعل). أي بريد معاملاتي آخر يحتاج مزوّداً.",
  },
  {
    kind: "maps",
    id: "osm",
    label: "OpenStreetMap / Nominatim",
    configured: true,
    paid: false,
    notes: "مجاني مع حدود استخدام عادلة (طلب واحد/ثانية، User-Agent واضح).",
  },
  {
    kind: "payment",
    id: "cash",
    label: "الدفع النقدي عند التسليم",
    configured: true,
    paid: false,
    notes:
      "الوضع الحالي للتطبيق: نقدي فقط، مع تسجيل cashCollected/cashVariance وتسويات المناديب. أي بوابة دفع تحتاج قرار عملاء ورسوم.",
  },
  {
    kind: "storage",
    id: "firebase-storage",
    label: "Firebase Storage",
    configured: Boolean(env("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET")),
    paid: false,
    notes: "صور الأطباق والبانرات وإثباتات التوصيل عبر storage.rules (خطة Spark تكفي للبداية).",
  },
];

export function providerFor(kind: ProviderKind): ProviderStatus {
  return PROVIDERS.find((p) => p.kind === kind) ?? PROVIDERS[0];
}

export function configuredProviders(): ProviderStatus[] {
  return PROVIDERS.filter((p) => p.configured);
}
