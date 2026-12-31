# مصفوفة توافق المكتبات: Next.js الحالي ← React Native / Expo

> **طريقة التصنيف** (مطبَّقة على كل اعتمادية في `package.json` حرفيًا):
> **A** = يُعاد استخدامه كما هو (يعمل في RN بلا تعديل) · **B** = يحتاج تعديلًا/محوّلًا · **C** = يُعاد بناؤه (لا نظير مباشر) · **D** = يُستبدل بمكتبة أصلية أخرى.
> الإصدارات الأصلية مأخوذة من `package.json` على الفرع؛ إصدارات RN مأخوذة من مستودع npm (`npm view <pkg> version`) في 2026-12-29.

## 0. النسخ المرجعية للمنصة المستهدفة

| الحزمة | أحدث إصدار على npm |
|---|---|
| `expo` | **58.1.5** (SDK 58) |
| `react-native` | **0.89.1** |
| `expo-router` | **58.1.2** |
| `react-native-web` | 0.22.0 (لتصدير الويب إن لزم) |
| `@react-native-firebase/*` | **27.2.0** (app, auth, firestore, functions, storage, app-check, messaging) |
| `zustand` | 5.1.1 (المشروع على `^4.5.4`) |
| `@react-native-async-storage/async-storage` | 3.2.1 |
| `react-native-reanimated` | 4.9.0 |
| `lucide-react-native` | 1.97.0 |
| `nativewind` | 4.2.7 |
| `expo-notifications` | 58.1.12 |
| `eas-cli` | 28.5.0 |

> ⚠️ **لا يوجد في هذا المشروع أي ملف Expo أو RN اليوم** (لا `app.json`, لا `metro.config.js`, لا `eas.json`) — كل ما يلي مقترح بناءً على قياس الاعتماديات فقط.

---

## 1. اعتماديات التشغيل (10)

| # | الحزمة | الإصدار | الاستخدام المقيس في الكود | التصنيف | البديل / الإجراء في RN |
|---|---|---|---|---|---|
| 1 | `next` | 15.5.31 | 19 صفحة + 12 layout، `next/link` في 20 ملفًا، `next/navigation` في 18، `next/image` في 7، `metadata` في 13 | **C** | `expo-router` 58.1.2: كل صفحة تصبح ملفًا في `app/`؛ `next/image` → `expo-image`؛ `metadata` تُحذف |
| 2 | `react` | 19.3.1 | كل الواجهات | **A** (مع تحفّظ) | Expo SDK 58 يوفّر React 19؛ يجب تثبيت النسخة التي يفرضها SDK (`npx expo install react`) لا نسخة `package.json` الحالية |
| 3 | `react-dom` | 19.3.1 | ضمنيًا عبر Next | **C** | غير موجود في RN؛ يُبقى للويب فقط |
| 4 | `firebase` | 13.5.1 | `firebase.ts` (auth/firestore/functions/storage)، `push.ts` (`firebase/messaging`)، استدعاءات `onCall` | **B** (auth/firestore/functions/storage) / **D** (`messaging`) | JS SDK يعمل على RN عبر Metro، لكن `firebase/messaging` **ويب فقط**. الإشعارات → `expo-notifications` 58.1.12 أو `@react-native-firebase/messaging` 27.2.0 |
| 5 | `firebase-admin` | 13.10.0 | `src/lib/firebase-admin.ts` + `server-data.ts` (SSR فقط) | **C** (لا ينتقل) | ليس له معنى على الجوال؛ يبقى في `apps/web` |
| 6 | `framer-motion` | ^11.3.0 | **19 ملفًا** (حركات، انتقالات، `AnimatePresence`) | **D** | `react-native-reanimated` 4.9.0 + `moti` للحركات التصريحية؛ إعادة كتابة وليست نقلًا |
| 7 | `lucide-react` | ^0.400.0 | **67 ملفًا** (أيقونات الواجهة) | **D** | `lucide-react-native` 1.97.0 — نفس أسماء الأيقونات تقريبًا؛ تحقّق يدوي من كل أيقونة مستخدمة |
| 8 | `zustand` | ^4.5.4 | 7 ملفات / 1,497 سطرًا، `persist` + `createJSONStorage(() => localStorage)` (`useAuthStore:206`, `useCartStore:297`) | **B** | يعمل في RN؛ `persist` يحتاج `AsyncStorage` بدل `localStorage`. يمكن البقاء على v4 لتفادي تغييرات v5، أو الترقية المتعمّدة |
| 9 | `@fontsource/poppins` | 5.3.1 | خط الواجهة | **B** | `expo-font` + ملفات TTF نفسها |
| 10 | `@fontsource-variable/cairo` | 5.3.1 | خط عربي | **B** | `expo-font` (خط متغيّر مدعوم) |

---

## 2. اعتماديات التطوير (13)

| # | الحزمة | الإصدار | التصنيف | ملاحظة |
|---|---|---|---|---|
| 11 | `typescript` | ^5.5.0 | **A** | نفس الإعداد في `apps/mobile` و`packages/*` |
| 12 | `vitest` | ^4.1.10 | **B** | يبقى للمنطق الخالص؛ اختبارات RN تحتاج `jest-expo` + `@testing-library/react-native` (غير موجودة اليوم) |
| 13 | `eslint` | ^8.57.0 | **B** | RN يحتاج `eslint-config-expo`؛ لا يمكن مشاركة إعداد Next حرفيًا |
| 14 | `eslint-config-next` | 15.5.31 | **C** | خاص بالويب |
| 15 | `tailwindcss` | ^3.4.4 | **C** | لا يعمل في RN؛ البديل `nativewind` 4.2.7 (اختياري) أو `StyleSheet` + tokens |
| 16 | `postcss` | 8.5.35 | **C** | ويب فقط |
| 17 | `autoprefixer` | ^10.4.19 | **C** | ويب فقط |
| 18 | `@types/node` | ^20 | **A** | للـ functions والويب؛ الجوال يستخدم أنواع RN |
| 19 | `@types/react` | 19.3.4 | **A** | يجب أن يطابق نسخة React التي يفرضها SDK 58 |
| 20 | `@types/react-dom` | 19.3.0 | **C** | ويب فقط |

> `tailwindcss`, `postcss`, `autoprefixer` لا تُثبَّت في `apps/mobile` إطلاقًا.

---

## 3. حزم RN المطلوبة إضافيًا (غير موجودة اليوم)

| الحاجة | الحزمة | الإصدار | لماذا |
|---|---|---|---|
| تخزين دائم | `@react-native-async-storage/async-storage` | 3.2.1 | بديل `localStorage` |
| أسرار الجهاز | `expo-secure-store` | 58.0.4 | توكن الإشعار/الجلسة |
| إشعارات | `expo-notifications` (+ `expo-device`) | 58.1.12 | بديل FCM web |
| جهاز/بناء | `expo-device`, `expo-constants` | — | معلومات البناء |
| حالة الشبكة | `@react-native-community/netinfo` | 12.1.6 | بديل `navigator.onLine` في `useOnlineStatus` |
| اهتزاز | `expo-haptics` | 58.0.8 | بديل `navigator.vibrate` |
| صور | `expo-image`, `expo-image-picker`, `expo-image-manipulator` | 58.0.16 (manipulator) | بديل `next/image` + `imageCompress.ts` |
| ملفات/مشاركة | `expo-file-system` 58.0.18, `expo-sharing` 58.0.25 | — | بديل `csv.ts` (Blob/download) |
| فتح روابط خارجية | `expo-linking` 58.0.18, `expo-web-browser` 58.1.0 | — | `tel:`, `wa.me`, روابط عميقة |
| طباعة فاتورة | `expo-print` 58.0.9 | — | `invoice/[orderId]` |
| واجهة آمنة | `react-native-safe-area-context` 5.11.1 | — | بديل padding الـ layout |
| تحديثات OTA | `expo-updates` | — | بديل جزئي عن `sw.js` |
| اختيار قوائم | `@react-native-picker/picker` 2.14.0 | — | `<select>` (موضع واحد فقط اليوم) |
| App Check أصلي | `@react-native-firebase/app-check` | 27.2.0 | بديل reCAPTCHA |
| RNFirebase (اختياري) | `@react-native-firebase/{app,auth,firestore,functions,storage,messaging}` | 27.2.0 | يتطلب Development Build (لا Expo Go) |

---

## 4. مصفوفة "كل ملف في `src/lib` — أين ينتهي؟"

| الملف | الأسطر | الفئة | المصير |
|---|---|---|---|
| `types/../database.ts` (أنواع) | 649 | **A** | `packages/data` كما هو |
| `calcTotals.ts` | — | **A** | `packages/cart` |
| `roles.ts` | — | **A** | `packages/auth` |
| `openingHours.ts` | — | **A** | `packages/shared` |
| `addresses.ts` | — | **A** | `packages/shared` |
| `account.ts` | — | **A** | `packages/shared` |
| `csv.ts` | — | **B** | التوليد مشترك، التنزيل عبر `expo-file-system`/`expo-sharing` |
| `search.ts` | 401 | **B** | المنطق مشترك؛ سجل البحث (371–397) عبر `KeyValueStore` |
| `rewards.ts` | 254 | **B** | المنطق مشترك؛ قراءات Firestore عبر `packages/api` |
| `features.ts` | 334 | **B** | كاش `localStorage` (219–235) → `KeyValueStore` |
| `orders.ts` | 668 | **B ⚠️** | idempotency (164/172/183) يجب أن يكون عبر `KeyValueStore` — **خطر تكرار طلبات** |
| `firestore.ts` | 769 | **B** | تغليف عبر `packages/api` |
| `ledger.ts` | 133 | **B** | قراءة فقط + تنسيق |
| `support.ts` | 154 | **B** | `createSupportTicket` عبر callable |
| `reports.ts`, `platformSettings.ts` | — | **B** | تخصيص إداري، قد لا يلزم للجوال |
| `firebase.ts` | — | **C** | تهيئة جديدة بلا reCAPTCHA |
| `push.ts` | — | **D** | `expo-notifications` |
| `imageCompress.ts` | — | **D** | `expo-image-manipulator` |
| `sound-haptics.ts` | — | **D** | `expo-haptics` (+ `expo-audio` للأصوات) |
| `feedback.ts` | — | **C** | يعتمد `window`؛ يُعاد بناؤه |
| `server-data.ts`, `firebase-admin.ts` | — | **C** | ويب فقط |
| `cn.ts` (إذا استُخدم) | — | **B** | `clsx`/`twMerge` تعمل، لكن الفئات تُترجم إلى styles |

---

## 5. ملاحظات توافق يجب فحصها يدويًا قبل أي تنفيذ

1. **`firebase` 13.5.1 على RN:** يحتاج `@react-native-async-storage/async-storage` للتخزين واستيراد `firebase/auth` بمسار RN. التوافق مع RN 0.89 **لم يُختبر هنا** ⇒ يُصنَّف "يحتاج تحقّقًا" لا "مضمون".
2. **`lucide-react-native` 1.97.0 مقابل `lucide-react ^0.400.0`:** فرق كبير في الترقيم ⇒ أسماء/خصائص قد تختلف (`Restaurant`, `isOpen`, …). جرد الأيقونات الفعلي مطلوب (67 ملفًا).
3. **`zustand` v4 → v5:** الترقية ليست شرطًا؛ الأفضل تثبيت v4 في `apps/mobile` والعمل على `AsyncStorage` فقط.
4. **`framer-motion`:** لا نظير مطابق. أي حركة مرتبطة بـ DOM (`layoutId`, `useScroll`) تحتاج تصميمًا بديلًا في Reanimated.
5. **`react-native-web` 0.22:** لا يُنصح باستخدامه لتشغيل الموقع الحالي (Tailwind + App Router + `next/image` + SSR) — التفصيل في `EXPO_MIGRATION_DECISIONS.md` (D-2).
6. **RNFirebase 27.2.0:** لا يعمل داخل Expo Go؛ يفرض Development Build على كل المسار.

---

## 6. خلاصة الأرقام

| الفئة | عدد الاعتماديات | أيها |
|---|---|---|
| **A** (كما هي) | 4 | `react`, `typescript`, `@types/node`, `@types/react` |
| **B** (تعديل/محوّل) | 6 | `firebase` (جزئيًا), `zustand`, `@fontsource/poppins`, `@fontsource-variable/cairo`, `vitest`, `eslint` |
| **C** (إعادة بناء/ويب فقط) | 9 | `next`, `react-dom`, `firebase-admin`, `eslint-config-next`, `tailwindcss`, `postcss`, `autoprefixer`, `@types/react-dom` (+ `fc` الخاص بـ `firebase-admin`) |
| **D** (استبدال أصلي) | 4 | `framer-motion`, `lucide-react`, + `firebase/messaging` و`push.ts` داخل الحزمة نفسها |

**الاستنتاج:** من 10 اعتماديات تشغيل، **واحدة فقط (`react`)** تُنقل حرفيًا. هذا يفسّر لماذا التقدير يفصل بوضوح بين "منطق قابل للنقل" و"واجهة تُعاد كتابتها".
