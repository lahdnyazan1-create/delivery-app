# معمارية الانتقال إلى React Native + Expo (مع بقاء الويب)

> **الحالة:** مقترح معماري — **لم يُنفَّذ أي شيء**.
> **الفرع:** `arena/17ccacd5-delivery-app` على أساس `02fa9de`.
> **قيد مطلق:** لا تغيير في الخادم: `functions/` (42 دالة، 8,098 سطرًا)، Firestore، Storage، Rules، Schema، والفوترة.
> **قيد مطلق:** لا حذف ولا استبدال لأي جزء من تطبيق Next.js الحالي قبل نهاية التدقيق وموافقة صريحة.

---

## 1. المبدأ: مساران متوازيان لا انقلاب مفاجئ

الانتقال يقوم على **Strangler Pattern**: يبقى `apps/web` (Next.js الحالي) منتجًا كاملًا يعمل، ويُبنى `apps/mobile` بجانبه، ويُستخرج المنطق المشترك تدريجيًا إلى `packages/shared`. أي عطل في الجوال لا يمسّ الويب، وأي عطل في الويب يمكن التراجع عنه بلا علاقة بالجوال.

```
delivery-app/
├── apps/
│   ├── web/                 # Next.js الحالي، ينتقل إليه src/app + src/components كما هي
│   │   ├── src/app/         # 19 page + 12 layout + api/push-config
│   │   ├── src/components/  # 67 مكوّنًا (بما فيها admin)
│   │   ├── public/          # sw.js, firebase-messaging-sw.js, icons/
│   │   └── next.config.mjs
│   └── mobile/              # Expo (SDK 58 / RN 0.89) — جديد بالكامل
│       ├── app/             # expo-router
│       │   ├── (customer)/  # index, restaurant/[id], cart, checkout, order/[id], orders, search, rewards, profile, support, invoice/[id]
│       │   └── (driver)/    # driver home, order/[id], earnings
│       ├── src/
│       │   ├── ui/          # نظير components/ui الأصلي (RN primitives)
│       │   ├── features/    # شاشات حسب الدور
│       │   ├── adapters/    # storage.ts, notifications.ts, share.ts, image.ts, haptics.ts
│       │   └── theme/       # توليد من design-tokens
│       ├── app.json / eas.json
│       └── assets/
├── packages/
│   ├── shared/              # منطق خالص + أنواع (بدون DOM، بدون Firebase)
│   ├── api/                 # غلاف استدعاءات Cloud Functions + قراءات Firestore
│   ├── data/                # مخططات Firestore + مفاتيح المجموعات + محوّلات
│   ├── auth/                # واجهة المصادقة + حالة المستخدم
│   ├── cart/                # منطق السلة والحسابات (calcTotals)
│   └── design-tokens/       # ألوان/مسافات/خطوط مُصدَّرة كـ JS + Tailwind preset
├── functions/               # ← لا يُلمس
├── firestore.rules / storage.rules / firestore.indexes.json   # ← لا يُلمس
├── docs/
└── package.json             # npm workspaces
```

> **ملاحظة على أداة الحزم:** `package.json` الحالي **بلا** حقل `workspaces` (تحقّق: `node -e "console.log(require('./package.json').workspaces)"` → `none`). تفعيل npm workspaces مطلوب قبل إنشاء `apps/` و`packages/`. هذه خطوة بنيوية **لا تُنفَّذ قبل الموافقة**.

---

## 2. حدود الحزم: ما يدخل `packages/shared` وما لا يدخل

**قاعدة القبول:** لا `import` لـ `react-native`, `react-dom`, `next/*`, `firebase/*`, ولا استخدام `window`/`document`/`localStorage` داخل `packages/shared`. أي ملف يحتاجها يبقى في التطبيق المعني.

| ملف حالي | الأسطر | الوجهة | السبب |
|---|---|---|---|
| `src/types/database.ts` | 649 | `packages/data` | أنواع خالصة، بلا اعتماديات |
| `src/lib/calcTotals.ts` | — | `packages/cart` | حسابات نقدية يجب أن تكون **نسخة واحدة** بين الجوال والويب |
| `src/lib/roles.ts` | — | `packages/auth` | توجيه الدور |
| `src/lib/openingHours.ts` | — | `packages/shared` | منطق أوقات خالص |
| `src/lib/search.ts` (بدون 371–397) | 401 | `packages/shared` | الترشيح والفرز خالص؛ سجلّ البحث (`localStorage`) يبقى في التطبيق |
| `src/lib/rewards.ts` (منطق) | 254 | `packages/shared` | قواعد النقاط؛ استدعاءات Firestore إلى `packages/api` |
| `src/lib/addresses.ts`, `account.ts`, `csv.ts` | — | `shared` / `adapter` | `csv.ts` منطق التوليد مشترك، التنزيل محوّل لكل منصة |
| `src/lib/firestore.ts` (769) | 769 | `packages/api` (بواجهة مجرّدة) | يجب ألا يستورد `firebase/firestore` مباشرة في الجوال إن اعتمدنا RNFirebase |
| `src/lib/orders.ts` (668) | 668 | `packages/api` + محوّل idempotency | مفاتيح idempotency (أسطر 164/172/183) تُنقل إلى واجهة `KeyValueStore` |
| `src/lib/features.ts` (334، كاش `localStorage` 219–235) | 334 | `packages/api` + محوّل كاش | نفس السبب |
| `src/lib/push.ts` | — | **لا يُنقل** | FCM ويب؛ الجوال يستخدم `expo-notifications` |
| `src/lib/imageCompress.ts` | — | **لا يُنقل** | canvas؛ الجوال `expo-image-manipulator` |
| `src/lib/sound-haptics.ts` | — | **لا يُنقل** | `AudioContext`؛ الجوال `expo-haptics` + `expo-audio` |
| `src/lib/server-data.ts`, `firebase-admin.ts` | — | **يبقى في web** | Admin SDK للـ SSR فقط |
| `src/store/*` | 1,497 | `apps/web` + `apps/mobile` بنسخة منطق مشتركة | الحالة نفسها، لكن الـ persist adapter مختلف |

---

## 3. طبقة التخزين: واجهة واحدة، تنفيذان

المشكلة الحقيقية ليست `localStorage` بحد ذاتها، بل أن المنطق يستدعيه مباشرة في 6 مواضع على الأقل (`useAuthStore:206`, `useCartStore:297`, `orders.ts:164/172/183`, `search.ts:371–397`, `features.ts:219–235`).

```ts
// packages/shared/src/storage.ts  (مقترح — غير منفَّذ)
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}
```

| البيئة | التنفيذ | الحزمة |
|---|---|---|
| الويب | `window.localStorage` (سلوك مطابق لليوم) | — |
| الجوال | AsyncStorage | `@react-native-async-storage/async-storage` 3.2.1 |
| حساس (توكن إشعار/جلسة) | SecureStore | `expo-secure-store` 58.0.4 |

Zustand `persist` يقبل `createJSONStorage` غير متزامن، لذا التبديل يكون في سطر واحد لكل مخزن بدل إعادة كتابته.

---

## 4. المصادقة

- **نفس المشروع ونفس Firebase Auth.** لا مستخدمين جدد ولا ترحيل بيانات.
- `src/store/useAuthStore.ts` (217 سطرًا) → منطق الحالة في `packages/auth`، والـ persist عبر `KeyValueStore`.
- **App Check (نقطة حرجة):** `src/lib/firebase.ts` يهيّئ `ReCaptchaV3Provider` داخل `typeof window !== "undefined"`. على الجوال يجب مزوّد أصلي (`App Attest` على iOS، `Play Integrity`/`DeviceCheck` على Android) عبر `@react-native-firebase/app-check` 27.2.0، وإلا فإمّا تُرفض الطلبات أو تُفتح الدوال بلا حماية. القرار النهائي في `EXPO_MIGRATION_DECISIONS.md` (البند D-3).
- لا تغيير في Custom Claims أو قواعد الوصول.

---

## 5. طبقة الـ API

**الخيار (أ) — Firebase JS SDK على RN:** أقل تغيير، نفس `import` تقريبًا، يعمل على RN عبر Metro مع `firebase/auth` و`firebase/firestore`.
**الخيار (ب) — `@react-native-firebase/*` 27.2.0:** أداء أفضل، إعادة محاولة أصلية، دعم App Check أصلي، لكنه **لا يعمل في Expo Go** (يستلزم Development Build).

المقترح: **البدء بـ (أ)** لتقليل المفاجآت، مع حزم `packages/api` بواجهة مجرّدة تسمح بالتبديل إلى (ب) لاحقًا دون لمس الشاشات. التبرير الكامل في `EXPO_MIGRATION_DECISIONS.md` (D-1).

**عقد مشترك لكل نداء دالة سحابية:**

```ts
// packages/api/src/functions.ts (مقترح)
export interface ApiResult<T> { ok: true; data: T } | { ok: false; code: string; message: string }
```
هذا يوازي نمط `{success, error}` المستخدم بيدويًا في الويب، ويمنع اختلاف التعامل مع الأخطاء بين المنصتين.

---

## 6. التصميم: من Tailwind إلى Tokens

| العنصر | اليوم | المقترح |
|---|---|---|
| الألوان/المسافات/الحدود | `src/app/globals.css` + `tailwind.config` | `packages/design-tokens` يُصدّر كائنات TS + Tailwind preset للويب (نفس القيم حرفيًا) |
| المكوّنات الأساسية | `src/components/ui/` 11 ملفًا / 1,353 سطرًا | نظير RN: `Pressable` بدل `button`، `Modal` من RN بدل `Modal.tsx` الحالي (focus trap غير لازم لكن قفل التمرير مطلوب) |
| الأيقونات | `lucide-react` في 67 ملفًا | `lucide-react-native` 1.97.0 — نفس الأسماء تقريبًا (تحذير: أسماء مفقودة مثل `Restaurant` له خصائص مختلفة) |
| الحركة | `framer-motion` في 19 ملفًا | `react-native-reanimated` 4.9.0 — **إعادة كتابة** وليست نقلًا |
| الخطوط | `@fontsource*` | `expo-font` مع نفس ملفات TTF |

**قاعدة:** أي قيمة لون أو مقاس تُكتب مرة واحدة في `design-tokens`؛ يُمنع تكرار Hex داخل الشاشات.

---

## 7. التوجيه: Next App Router ← expo-router

| Next | expo-router |
|---|---|
| `src/app/page.tsx` | `app/(customer)/index.tsx` |
| `src/app/restaurant/[id]/page.tsx` | `app/(customer)/restaurant/[id].tsx` |
| `src/app/order-tracking/page.tsx` | `app/(customer)/order/[id].tsx` |
| `src/app/driver/page.tsx` | `app/(driver)/index.tsx` |
| `useSearchParams()` | `useLocalSearchParams()` |
| `usePathname()` | `usePathname()` |
| `<Link href>` | `<Link href>` |
| `metadata` (13 ملفًا) | غير مطلوب؛ يُستبدل بعنوان شاشة ديناميكي |

**الروابط العميقة:** مخطط `daghri://` + Universal Links/App Links. الحالي يستخدم `tel:` (4 مواضع: `driver:652`, `order-tracking:385/519`, `support:188`, `vendor:276`) و`https://wa.me/...` (`FloatingCartBar:57`, `lib/contact.ts`) — هذه **تعمل أصلًا** في RN عبر `Linking.openURL` بلا تعديل منطقي.

---

## 8. ما يبقى ويبًا بشكل مقصود

| الجزء | السبب |
|---|---|
| `src/components/admin` (7,891) + `admin/page.tsx` (208) | 40% من الواجهات، استخدام مكتبي، لا قيمة جوّال تُبرّر الكلفة |
| `src/app/vendor/page.tsx` (438) + `components/vendor` (628) | المتجر يعمل من متصفح/تابلت؛ تحويله ممكن لاحقًا كمرحلة اختيارية |
| `src/app/api/push-config/route.ts` | مسار ويب فقط |
| SSR/SEO (`server-data.ts`, `metadata`) | لا معنى له أصليًا |
| `public/sw.js`, `manifest.ts`, `offline/page.tsx` | PWA للويب |

الإبقاء على هذه الأجزاء هو ما يجعل التقدير واقعيًا بدلًا من مشروع إعادة كتابة كامل (≈21 ألف سطر).

---

## 9. كيف يبقى الويب مستقرًا وقابلًا للتراجع

1. **لا نقل ملفات قبل الموافقة:** `src/` يبقى كما هو؛ نقل إلى `apps/web` خطوة مستقلة قابلة للعكس بـ `git revert` واحد.
2. **بعد النقل:** `apps/web` يجب أن يبني بنفس الأمر (`next build`) وبنفس النتائج البصرية؛ بوابة الخروج = بناء ناجح + `npx vitest run` + جولة يدوية على الصفحات الـ19.
3. **الاستخراج التدريجي:** كل ملف يُنقل إلى `packages/shared` يبقى له مُصدِّر توافق (`export * from "@daghri/shared/..."`) حتى ينتهي الترحيل.
4. **إصدارات الويب مستقلة:** نشر الويب لا ينتظر الجوال، والعكس صحيح.
5. **لا تغيير في Firebase Hosting/Vercel في هذه المرحلة**؛ مستضيف الويب قرار معلّق (D-2).

---

## 10. متغيّرات البيئة

| الحالي (ويب) | الجوال | ملاحظة |
|---|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` … | `EXPO_PUBLIC_FIREBASE_API_KEY` … | **نفس القيم**؛ لا أسرار جديدة |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` | غير مستخدم | يُستبدل بمزوّد App Check أصلي |
| `NEXT_PUBLIC_VAPID_KEY` (FCM web) | غير مستخدم | APNs/FCM يُدار في EAS/Google Console |
| `EXPO_PUBLIC_*` | تُحزَّم في التطبيق | لا تُضع فيها أسرارًا (نفس قاعدة `NEXT_PUBLIC`) |

راجع `.env.example` الحالي لقياس المفاتيح الفعلية قبل التنفيذ.

---

## 11. الحالة النهائية المستهدفة

| المنتج | التقنية | المستخدمون |
|---|---|---|
| `apps/web` | Next.js 15 (كما هو) | العميل (متصفح/PWA)، المتجر، الأدمن |
| `apps/mobile` | Expo SDK 58 / RN 0.89 / expo-router | العميل (iOS/Android)، المندوب (iOS/Android) |
| `packages/*` | TypeScript خالص | مشترك |
| `functions/` | Node 22 / europe-west1 — **بلا تغيير** | الجميع |

---

## 12. ما لا تفعله هذه المعمارية

- لا WebView يلفّ الموقع (مرفوض صراحة: يكسر الأداء والإشعارات ومراجعة المتاجر).
- لا نسخة ثانية من قواعد الحساب (`calcTotals`) ولا من الأدوار — نسخة واحدة في `packages`.
- لا تغيير في مخطط Firestore أو Rules أو الفوترة.
- لا حذف لأي شاشة ويب.
