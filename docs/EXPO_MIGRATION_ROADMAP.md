# خارطة طريق الانتقال إلى Expo (مراحل A–H)

> **حالة الوثيقة:** خطة فقط. **لا تبدأ أي مرحلة قبل موافقة صريحة على `EXPO_MIGRATION_DECISIONS.md` و`EXPO_MIGRATION_ESTIMATE.md`.**
> **قاعدة عامة لكل مرحلة:** لا تغيير في `functions/`, `firestore.rules`, `storage.rules`, `firestore.indexes.json`، ولا نشر إلى Firebase/Vercel/أي مستضيف، ولا دمج PR بلا موافقة.
> **بوابة خروج موحّدة:** `npx tsc --noEmit` نظيف + `npx vitest run` أخضر + بناء الويب ناجح + مراجعة بشرية للشاشات المتأثرة.

---

## المرحلة A — تثبيت الأساس (Baseline & Guardrails)

**الهدف:** ضمان أن أي خطوة لاحقة قابلة للعكس بالكامل.

| البند | التفصيل |
|---|---|
| ملفات متأثرة | لا شيء داخل `src/`. تُضاف فقط: `docs/EXPO_*` (تمت)، وقد يُضاف لاحقًا `docs/EXPO_BASELINE.md` |
| العمل | (1) وسم نقطة أساس `git tag web-baseline-2026-12` على `02fa9de`. (2) تسجيل نتائج `next build` و`vitest` الحالية كخط أساس. (3) التأكد أن `apps/` غير موجود (مؤكَّد: غير موجود). |
| اعتماديات | لا شيء |
| معيار الدخول | موافقة صريحة على الوثائق |
| معيار الخروج | وسم موجود + نتائج خط الأساس مسجّلة + تأكيد أن `package.json` بلا `workspaces` (حاليًا `none`) |
| الكلفة التقديرية | **0.5 يوم** |
| قابلية العكس | كاملة (حذف الوسم فقط) |

---

## المرحلة B — بنية المستودع (Monorepo Skeleton)

**الهدف:** فصل التطبيقات دون تغيير سلوك أي شيء.

| البند | التفصيل |
|---|---|
| ملفات متأثرة | `package.json` (إضافة `workspaces`)، `src/**` → `apps/web/src/**`، `public/` → `apps/web/public/`، `next.config.mjs`، `tsconfig.json`، `tailwind.config.*`، `postcss.config.*`، `vitest.config.*`، `.github/workflows/deploy.yml` (مسارات!) |
| العمل | 1) إضافة `apps/*` و`packages/*` إلى workspaces. 2) `git mv` لـ `src/` و`public/` إلى `apps/web/`. 3) تحديث المسارات في `tsconfig`, `tailwind.config`, `vitest.config`, وسكربتات `package.json`. 4) تعديل `deploy.yml` ليبني من `apps/web` — **دون تشغيله**. |
| اعتماديات | المرحلة A |
| معيار الدخول | وسم الأساس موجود |
| معيار الخروج | `cd apps/web && next build` ينجح بنفس الناتج، `npx vitest run` 56/56، `npx tsc --noEmit` نظيف، **ولا تغيير بصري** في الصفحات الـ19 |
| المخاطر | مسارات نسبية داخل `src` (`@/`) و`next.config.mjs` (CSP headers, image domains)؛ نسيان مسار في CI يعطّل النشر لاحقًا |
| الكلفة التقديرية | **2–3 أيام** |
| قابلية العكس | عالية (`git revert` واحد) |

---

## المرحلة C — استخراج الحزم المشتركة (`packages/*`)

**الهدف:** نسخة واحدة من المنطق بين الويب والجوال.

| البند | التفصيل |
|---|---|
| ملفات متأثرة | **نقل:** `src/types/database.ts` (649) → `packages/data`; `src/lib/calcTotals.ts` → `packages/cart`; `src/lib/roles.ts`, `account.ts`, `addresses.ts`, `openingHours.ts`, `search.ts`, `rewards.ts` → `packages/shared`. **إضافة:** `packages/shared/src/storage.ts` (واجهة `KeyValueStore`) + تنفيذ ويب. **تعديل:** `orders.ts:164/172/183`، `search.ts:371–397`، `features.ts:219–235`، `useAuthStore:206`، `useCartStore:297` لتمرير المحوّل |
| العمل | نقل تدريجي ملف-ملف بصدّارات توافق (`export * from "@daghri/shared/..."`) حتى لا تنكسر مسارات الاستيراد |
| اعتماديات | المرحلة B |
| معيار الدخول | الويب يبني من `apps/web` بنجاح |
| معيار الخروج | لا `localStorage` مباشر في الحزم المشتركة (فحص `grep -r "localStorage" packages/` = 0)، و`vitest` يغطي `calcTotals` و`roles` و`openingHours` من الحزمة، والويب يعمل بلا تغيير سلوك |
| المخاطر | **تغيير سلوك غير مقصود في الحسابات النقدية** (`calcTotals`) — يتطلب اختبارات مقارنة قبل/بعد |
| الكلفة التقديرية | **5–7 أيام** |
| قابلية العكس | متوسطة (ملف-ملف، وليس دفعة واحدة) |

---

## المرحلة D — هيكل Expo والتصميم والمصادقة

**الهدف:** تطبيق فارغ لكنه يعمل: تنقّل، ثيم، دخول، واتصال Firebase.

| البند | التفصيل |
|---|---|
| ملفات جديدة | `apps/mobile/app.json`, `eas.json`, `metro.config.js`, `babel.config.js`, `tsconfig.json`, `app/_layout.tsx`, `app/(customer|driver)/_layout.tsx`, `src/theme/*` (من `packages/design-tokens`), `src/ui/{Button,Card,Badge,Input,Modal,Sheet}.tsx`, `src/adapters/{storage,notifications,linking,image,haptics}.ts`, `src/firebase.ts` (بلا reCAPTCHA) |
| مرجع بصري | `src/components/ui/*` (11 ملفًا / 1,353 سطرًا)، `src/app/globals.css` |
| الاعتماديات | لا تُنسخ من `apps/web` إلا ما هو منصة-محايد: `zustand@4`, `firebase`, `typescript` |
| معيار الدخول | المرحلة C مكتملة |
| معيار الخروج | تسجيل دخول حقيقي يعمل على Android وiOS (Development Build)، تنقّل بين 3 شاشات، ثيم مطابق للألوان الحالية، `expo-doctor` نظيف |
| المخاطر | App Check (D-3)، اختيار Firebase JS SDK مقابل RNFirebase (D-1) — **يجب حلّهما قبل بدء D** |
| الكلفة التقديرية | **6–9 أيام** |
| قابلية العكس | كاملة (مجلد جديد) |

---

## المرحلة E — المسار الأساسي للعميل

**الهدف:** العميل يستطيع: تصفّح → سلة → طلب → تتبّع.

| البند | الشاشات (مرجعها الحالي) |
|---|---|
| الصفحة الرئيسية | `src/app/page.tsx` (291) + `src/components/home/*` (473) |
| المتجر والقائمة | `src/app/restaurant/[id]/page.tsx` + `src/components/restaurant/*` (760) + `src/components/menu/*` (339) |
| السلة | `src/app/cart/page.tsx` (627) + `src/components/cart/*` (430) + `src/components/checkout/*` (257) |
| الطلبات والتتبّع | `src/app/orders/page.tsx` + `src/app/order-tracking/page.tsx` (739) + `src/components/tracking/*` (241) |
| البروفايل | `src/app/profile/page.tsx` (429) + `src/components/profile/*` (686) |
| مساعد | `src/app/search/page.tsx` (394), `src/app/rewards/page.tsx` (264), `src/app/support/page.tsx` (368) |

| معيار | التفصيل |
|---|---|
| اعتماديات | المرحلة D |
| معيار الخروج | طلب كامل من الجوال يظهر في نفس Firestore ويُدار من لوحة المتجر الحالية على الويب، **بلا طلبات مكرّرة** (اختبار idempotency صريح)، وتتبّع يعمل بـ `onSnapshot` |
| المخاطر | idempotency (`orders.ts`)، تنسيق `calcTotals` مع الويب، RTL في RN (`I18nManager`)، الخطوط العربية |
| الكلفة التقديرية | **18–26 يومًا** |
| قابلية العكس | كاملة (لا يمسّ الويب) |

---

## المرحلة F — المندوب والإشعارات

| البند | التفصيل |
|---|---|
| الشاشات | `src/app/driver/page.tsx` (839) → شاشات: الطلبات المتاحة، الطلب الحالي، المحفظة/التسوية |
| النداءات | `requestCourier`, `respondToCourierInvite`, `confirmPickupOrder`, `updateOrderStatus`, `settleDriverCash` — **بلا تغيير** |
| الإشعارات | `expo-notifications` + توكن يُسجَّل في Firestore (⚠️ **هذا كتابة جديدة في Firestore** — إن كان ممنوعًا فيُوقف عند حد التسجيل) |
| معيار الدخول | المرحلة E مكتملة + حلّ بند الإشعارات في `EXPO_MIGRATION_DECISIONS.md` |
| معيار الخروج | مندوب يستقبل إشعار طلب جديد على جهاز حقيقي (iOS+Android)، ويقبل/يرفض، وتظهر التسوية |
| المخاطر | **عالية:** الإشعارات في RN هي أكبر مصدر فشل؛ صلاحيات iOS؛ APNs key |
| الكلفة التقديرية | **10–15 يومًا** |
| قابلية العكس | كاملة |

---

## المرحلة G — الجودة والإصدار (Beta → المتاجر)

| البند | التفصيل |
|---|---|
| العمل | EAS Build (dev/preview/production)، اختبار داخلي (TestFlight/Internal testing)، أيقونة/سبلاش، نصوص صلاحيات عربية، سياسة خصوصية عامة، مراجعة المتاجر |
| معيار الخروج | بناء `production` ناجح، نسخة تجريبية عند 5–10 مستخدمين، لا أخطاء حاجزة أسبوعًا |
| المخاطر | رفض Apple (إرشادات 4.2 "مجرد موقع مغلّف"، 5.1.1 الخصوصية) — يجب أن يكون التطبيق أصليًا فعليًا لا WebView |
| الكلفة التقديرية | **5–8 أيام** + زمن مراجعة المتاجر (غير محدد مسبقًا) |
| قابلية العكس | لا (بعد النشر العام) — لذلك تُنشر النسخة العامة بعد نجاح Beta فقط |

---

## المرحلة H — التوسّع الاختياري

| البند | القيمة | التكلفة |
|---|---|---|
| تطبيق المتجر | متابعة الطلبات من الجوال | 8–12 يومًا |
| الأدمن على الجوال | **غير موصى به** | 25–35 يومًا مقابل قيمة ضعيفة |
| تتبّع موقع المندوب | **ميزة جديدة** تتطلب كتابة على الخادم | 6–10 أيام + قرار خادم |
| روابط عميقة (Universal/App Links) | مشاركة متجر/طلب | 2–4 أيام + ملفات على نطاق الويب |
| خرائط داخل التطبيق | تجربة تتبّع أفضل | 4–7 أيام + مفاتيح خرائط (قد تكون مدفوعة) |

---

## ترتيب الاعتماديات (مبسّط)

```
A ─▶ B ─▶ C ─▶ D ─▶ E ─▶ F ─▶ G ─▶ H
             │
             └─▶ (الويب يعمل في كل نقطة، بلا انقطاع)
```

## قواعد ثابتة عبر المراحل

1. **لا تُحذف** أي شاشة ويب مقابل شاشة جوال.
2. الويب يُنشر من `apps/web` بنفس طريقة اليوم (دوال GitHub Actions الموجودة).
3. لا نشر تلقائي من `apps/mobile` بلا موافقة صريحة على إصدار.
4. كل مرحلة تنتهي بتحديث `docs/CURRENT_STATE.md` و`docs/MASTER_PLATFORM_PROGRESS.md`.
5. أي مرحلة تفشل في معيار الخروج **تتوقف**، ولا يُبنى عليها.
