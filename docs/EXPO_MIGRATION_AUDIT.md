# تدقيق جاهزية دُغري للانتقال إلى React Native + Expo

> **نوع الوثيقة:** تدقيق قراءة فقط (Read-only audit) — لا تنفيذ، لا حذف، لا تعديل كود.
> **الفرع:** `arena/17ccacd5-delivery-app` — **الأساس:** `02fa9def5295ac58e7039b6bc7e6b4c1927b35ef` (main).
> **تاريخ التدقيق:** 2026-12-29.
> **طريقة العمل:** فحص الملفات الحقيقية على الفرع بأوامر قراءة فقط (`grep`, `wc`, `find`, `git`)، لا اعتماد على تقارير سابقة ولا على أسماء ملفات فقط.
> **قاعدة حاكمة:** نجاح `next build` أو الاختبارات **لا يعني** جاهزية للانتقال إلى RN.

---

## 1. ملخص تنفيذي

| السؤال | الجواب المبني على القياس |
|---|---|
| هل التطبيق الحالي Next.js فقط؟ | نعم. Next.js `15.5.31` + App Router، 19 صفحة + 12 layout + مسار API واحد (`src/app/api/push-config/route.ts`). كل الواجهات `"use client"` في 84 ملفًا. |
| هل المنطق منفصل عن الواجهة بما يكفي لإعادة الاستخدام؟ | جزئيًا. `src/types/database.ts` (649 سطرًا) و`src/lib/calcTotals.ts` و`src/lib/roles.ts` و`src/lib/openingHours.ts` منطق خالص قابل للنقل كما هو. لكن أغلب الملفات تلمس `localStorage` أو `window` أو DOM. |
| ما أكبر عائق تقني؟ | أربعة: (1) Tailwind/DOM في 101 ملف `.tsx`، (2) `next/navigation` و`next/link` (18 و20 ملفًا)، (3) `localStorage` في المخازن و4 ملفات lib، (4) FCM Web + App Check reCAPTCHA (ويب فقط). |
| هل الخادم يحتاج تغييرًا؟ | لا. 42 دالة سحابية في `functions/` (8,098 سطرًا) تُستدعى كما هي من RN عبر Firebase JS SDK أو RNFirebase. لا تغيير في Firestore/Storage/Rules/Schema. |
| هل يمكن استمرار الويب كما هو؟ | نعم، وبشرط: إبقاء `apps/web` مشروع Next.js مستقلًا بدل تحويله إلى تصدير Expo Web. التفصيل في `EXPO_MIGRATION_DECISIONS.md`. |
| هل الترحيل مجدٍ للأدمن؟ | لا في المرحلة الأولى. لوحة الأدمن = 7,891 سطرًا في `src/components/admin` + 208 في `src/app/admin/page.tsx` = **40% من كل كود الواجهات** لقيمة استخدام-جوال منخفضة. |
| التوصية الأولية | تطبيق Expo أصلي لـ**العميل** و**المندوب** فقط، مع إبقاء المتجر والأدمن على الويب. التفصيل والتبرير في القسم 8. |

---

## 2. الحجم المقيس (أساس كل تقدير لاحق)

| المكوّن | الملفات | الأسطر | ملاحظة |
|---|---|---|---|
| `src/app/**` (صفحات + layouts + API) | 32 ملفًا (19 `page.tsx`, 12 `layout.tsx`, 1 `route.ts`) | **5,939** | توجيه Next.js كامل — يحتاج إعادة بناء بـ expo-router |
| `src/components/**` | 67 `.tsx` | **13,958** | منها `admin` 23 ملفًا / **7,891** سطرًا |
| `src/lib/**` | 29 ملفًا (منها 6 اختبارات) | **4,546** (4,085 بدون اختبارات) | منطق أعمال + تكامل Firebase |
| `src/store/**` | 7 ملفات (منها `useCartStore.test.ts`) | **1,497** | Zustand + `persist/localStorage` |
| `src/types/database.ts` | 1 | **649** | أنواع Firestore — قابلة للمشاركة 100% |
| `src/hooks/useOnlineStatus.ts` | 1 | **24** | يعتمد `navigator.onLine` |
| `src/app/globals.css` | 1 | — | Tailwind + متغيّرات CSS |
| `functions/src/**` | 42 دالة مُصدَّرة | **8,098** | **لا يُلمس** |
| **إجمالي كود الواجهة القابل للترحيل** | — | **≈ 21,394 سطرًا** | app + components + store + lib + types |

توزيع الواجهات حسب الدور (قياس مباشر):

| الدور | الملفات الرئيسية | الأسطر |
|---|---|---|
| العميل | `src/app/page.tsx` 291، `cart` 627، `order-tracking` 739، `search` 394، `support` 368، `profile` 429، `rewards` 264، `invoice/[orderId]` 290، `restaurant/[id]` 54، `orders` 54، `mart` 29، `categories` 13، `onboarding` 37، `offline` 32 + مكوّنات `home` 473، `restaurant` 760، `menu` 339، `cart` 430، `checkout` 257، `tracking` 241، `reviews` 260، `chat` 217، `profile` 686 | ≈ 8,000+ |
| المندوب | `src/app/driver/page.tsx` 839 | 839 (+ مكوّنات مشتركة) |
| المتجر | `src/app/vendor/page.tsx` 438 + `src/components/vendor` 628 | 1,066 |
| الأدمن | `src/app/admin/page.tsx` 208 + `src/components/admin` 7,891 | 8,099 |
| مشترك | `login` 497، `layout` 353، `ui` 1,353، `brand` 60، `auth` 46 | 2,309 |

---

## 3. الاقتران بالـ DOM والمتصفح (العائق الأول)

| القياس | القيمة | الملفات الأكثر تأثرًا |
|---|---|---|
| ملفات تلمس `window.*` أو `document.*` | **28** | `src/components/ui/Modal.tsx` (focus trap + قفل تمرير)، `src/hooks/useOnlineStatus.ts`، `src/lib/sound-haptics.ts` |
| ملفات تلمس واجهات متصفح (كامل القياس السابق) | **34** | `imageCompress.ts` (canvas)، `feedback.ts`، `csv.ts` (Blob/download)، `push.ts` (FCM web) |
| عناصر HTML المستخدمة | `div` **703**، `span` 298، `label` 110، `table` 8، `form` 15، `select` 1، `input` 2، `button` 16، `img` 0 | Tailwind classes في كل مكان |
| `next/image` | 7 ملفات | يحتاج `expo-image` |
| `lucide-react` | 67 ملفًا | يحتاج `lucide-react-native` (نفس الأسماء تقريبًا، بعضها مختلف) |
| `framer-motion` | 19 ملفًا | يحتاج `react-native-reanimated` + إعادة كتابة الحركات |
| `next/link` | 20 ملفًا | `<Link>` من expo-router |
| `next/navigation` | 18 ملفًا | `useRouter/useSearchParams/usePathname` → نظائرها في expo-router |
| ملفات `"use client"` | 84 | ميزة: لا Server Components ولا Server Actions (0) ⇒ لا عائق SSR |

**استنتاج:** الطبقة البصرية **لا تُنقل**، بل تُعاد كتابة. ما يخفف الكلفة أن نظام التصميم مركزي: `src/components/ui/` = 11 ملفًا / 1,353 سطرًا فيه `Button`, `Card`, `Badge`, `Modal`, `Input`… ⇒ إعادة كتابة 11 مكوّنًا أساسيًا تُغطي جزءًا كبيرًا من الـ 703 `div`.

---

## 4. اقتران Firebase (العائق الثاني)

| الطبقة | الملف | الحالة | الأثر على RN |
|---|---|---|---|
| تهيئة العميل | `src/lib/firebase.ts` | `getFirestore/getAuth/getFunctions("europe-west1")/getStorage` على مستوى الوحدة | يعمل في RN عبر Firebase JS SDK، **لكن** App Check يستخدم `ReCaptchaV3Provider` وهو ويب فقط ⇒ يجب `ReactNativeAppCheckProvider` (App Attest/DeviceCheck/Play Integrity) أو تعطيله على الجوال |
| المصادقة | `useAuthStore` + `firebase/auth` | بريد/كلمة مرور (يُفترض) | يعمل؛ `persist` يحتاج `AsyncStorage` |
| Firestore | `src/lib/firestore.ts` (769 سطرًا) + 4 ملفات فيها `onSnapshot` | حقيقي | يعمل مع `firebase/firestore` أو `@react-native-firebase/firestore` |
| Cloud Functions | 42 دالة `onCall` (مثل `placeOrder`, `updateOrderStatus`, `requestCourier`, `respondToCourierInvite`, `settleDriverCash`) | المنطق كله على الخادم | يعمل؛ RNFirebase تعطي مزايا أداء وإعادة محاولة |
| Storage | صور المتاجر/المنتجات | قراءة فقط من العميل | يعمل |
| Push | `src/lib/push.ts` + `public/firebase-messaging-sw.js` | FCM **ويب** عبر Service Worker | **لا يعمل في RN** ⇒ `expo-notifications` + APNs/FCM عبر RNFirebase |
| SSR/SEO | `src/lib/server-data.ts` + `firebase-admin.ts` + 13 ملفًا يصدّر `metadata` | خاص بالويب | غير مطلوب على الجوال (لا فهرسة) |

**نقطة حرجة:** `src/lib/orders.ts` يستخدم `window.localStorage` لحفظ مفاتيح عدم التكرار (idempotency) في الأسطر 164/172/183 — نقلها خطأً يعني **تكرار طلبات**. هذه أعلى نقطة خطر وظيفية في الترحيل.

---

## 5. أجزاء الويب التي لا معنى لها أصليًا (وتُستثنى صراحة)

| الملف | الوظيفة | القرار |
|---|---|---|
| `public/sw.js` (`CACHE = "daghri-v2"`) | Service Worker + offline | يبقى للويب؛ على الجوال تُستبدل بـ `expo-updates` + تخزين محلي |
| `public/firebase-messaging-sw.js` | FCM web | يبقى للويب فقط |
| `src/app/manifest.ts` | PWA manifest | يبقى للويب فقط |
| `src/components/*/ServiceWorkerRegister`, `SWUpdatePrompt` | تسجيل/تحديث SW | حذف من مسار الجوال |
| `src/app/offline/page.tsx` (32) | صفحة عدم الاتصال | تُستبدل بشاشة/بانر حالة الشبكة |
| `src/components/brand/*` (60) | شعار/هوية | يُنقل كأصول صور |
| `src/app/invoice/[orderId]/page.tsx` (290) | فاتورة قابلة للطباعة | على الجوال: عرض + `expo-print`/`expo-sharing` (لا يوجد كود طباعة حالي) |

---

## 6. نقاط الخطر المرتّبة

| # | الخطر | الدليل | الشدة |
|---|---|---|---|
| 1 | تكرار الطلبات عند نقل مفاتيح idempotency | `src/lib/orders.ts:164,172,183` | **عالية** |
| 2 | تعطّل الإشعارات كليًا بعد الترحيل | `src/lib/push.ts` + `firebase-messaging-sw.js` | **عالية** |
| 3 | كسر حماية App Check (أو فتح الدوال للجميع) | `src/lib/firebase.ts` | **عالية** |
| 4 | انحراف تصميم بصري واسع | 703 `div` + Tailwind + 19 ملف framer-motion | متوسطة |
| 5 | تباعد سلوك التوجيه (روابط عميقة، رجوع) | 20 `next/link` + 18 `next/navigation` | متوسطة |
| 6 | تشعّب نسختين من المنطق (web vs mobile) | 4,546 سطر lib | متوسطة (يُعالَج بحزمة `packages/shared`) |
| 7 | كلفة الأدمن غير المبرَّرة | 8,099 سطرًا = 40% من الواجهات | متوسطة (مالية/زمنية) |
| 8 | نقص بيئة iOS في هذه البيئة (لا Mac) | — | تُعالَج بـ EAS Build (انظر `EXPO_BUILD_AND_RELEASE.md`) |

---

## 7. ما لم يُفحَص (شفافية)

- **لم** يُشغَّل التطبيق فعليًا على جهاز أو محاكي؛ لا يوجد جهاز في هذه البيئة.
- **لم** تُقرأ قواعد Firestore/Storage/Functions (خارج نطاق المهمة، وممنوع تغييرها).
- **لم** يُتحقَّق من استجابة الدوال السحابية لكل حالة (لا محاكي Firestore ولا صلاحيات Google API في هذه البيئة).
- **لم** يُحدَّد مستضيف الويب النهائي (Vercel أو غيره) — سؤال معلّق للمستخدم، مسجَّل في `EXPO_MIGRATION_DECISIONS.md`.
- أرقام الأداء (زمن الإقلاع، حجم الحزمة) **غير محددة** قبل وجود بناء فعلي.

---

## 8. الخلاصة

1. المنطق الخالص والأنواع والمخازن **قابلة للنقل** بنسبة معقولة (تقدير مفصّل في `EXPO_MIGRATION_ESTIMATE.md`).
2. الواجهات **تُعاد كتابتها**، ونظام التصميم المركزي (`src/components/ui`) هو ما يجعل ذلك ممكنًا.
3. الخادم (42 دالة) وFirestore **لا يتغيران** — وهذا ما يجعل الترحيل قابلًا للتراجع.
4. **نطاق مقترح:** تطبيق Expo لـ**العميل + المندوب**، والأدمن والمتجر يبقيان على الويب. التفصيل في `EXPO_MIGRATION_ARCHITECTURE.md` و`EXPO_MIGRATION_ROADMAP.md`.
