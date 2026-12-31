# CURRENT_STATE — دُغْري للتوصيل

> آخر تحديث: 2025-12-29 · الفرع: `arena/17ccacd5-delivery-app` · آخر نشر: `zest-delivery-97e51` (functions + rules + indexes + hosting)

## البنية

| الطبقة | التقنية | ملاحظات |
| --- | --- | --- |
| الواجهة | Next.js 15 (App Router) + React 19 + Tailwind 3 | عربي RTL، ثيم فاتح/داكن عبر `data-theme` |
| الحالة | Zustand (`useAuthStore`, `useDataStore`, `useCartStore`, `useOrderStore`) + `useAppStore` كمُجمِّع | كل حقل يُقرأ بمحدّد دقيق |
| الخادم | Cloud Functions v2 (Node 22, `europe-west1`) | 42 دالة منشورة |
| البيانات | Firestore + Storage | قواعد صارمة: الكتابة الحساسة من الدوال فقط |
| المصادقة | Firebase Auth (بريد/كلمة مرور) | أدوار في `users/{uid}.role` |

## الصفحات الحالية

`/` الرئيسية · `/search` · `/categories` · `/restaurant/[id]` · `/cart` · `/orders` · `/order-tracking` · `/profile` · `/rewards` · `/support` · `/vendor` · `/driver` · `/admin` · `/invoice` · `/login` · `/onboarding` · `/mart` · `/offline`

## الأدوار (الحالية)

`customer`, `vendor`, `staff`, `courier`, `support`, `finance`, `admin`, `super_admin` — تُفحص في `src/lib/roles.ts` و`functions/src/permissions.ts`.

## إعدادات الميزات

`platformSettings/features` — مصدر واحد: `functions/src/featureDefaults.ts` و`src/lib/featureDefaults.ts`
(مقارنة حرفية باختبار). **كل الميزات الجديدة معطّلة افتراضياً**: النقاط، الاستلام، الإكراميات، المحادثة، تقييم المندوب؛ البحث وتقييم المطعم مفعّلان.

## لوحة الإدارة (بعد الدفعة 2)

- هيكل: `AdminShell` — شريط جانبي مجمّع (نظرة عامة/التشغيل/المحتوى/الأعمال/النظام) + شريط علوي (بحث أقسام، ثيم، حساب) + درج هاتف.
- تبويب جديد «لوحة التحكم» بأرقام حقيقية فقط.
- بقية التبويبات كما هي وظيفياً (لم يُحذف أي تبويب).

## نظام التصميم

`src/components/ui` هي المصدر لكل عنصر واجهة: زر، بطاقة، حقل، نافذة، حالة، شارة، مؤشر، جدول، ترقيم.
عند إضافة أي شاشة جديدة: استخدم هذه المكونات ولا تكتب أصنافاً يدوياً مكرّرة.

## القيود المعروفة

1. حصة Cloud Run CPU في `europe-west1` قاربت الحد — إضافة دوال جديدة قد تفشل عند الإنشاء (انظر `docs/DEPLOY_LOG_2026-12-29_AR.md`).
2. لا يوجد اختبار محاكي Firestore في هذه البيئة؛ التحقق النهائي للقواعد عند النشر.
3. الطباعة (فاتورة/تذكرة مطبخ) غير منفّذة بعد — لا تُعرض كزر فعّال.
