# مصفوفة ترحيل الميزات (Feature Migration Matrix)

> **المقياس:** كل صف مرتبط بملف حقيقي على الفرع. التصنيف: **A** يُعاد استخدامه · **B** يحتاج تعديلًا · **C** يُعاد بناؤه · **D** يُستبدل بتقنية أصلية.
> الأرقام = أسطر الكود المقيسة (وليست تقديرات).

## 1. العميل (Customer)

| # | الميزة | الملف الحالي | الأسطر | التصنيف | ما يلزم في RN |
|---|---|---|---|---|---|
| C-1 | الصفحة الرئيسية | `src/app/page.tsx` + `src/components/home/*` (5) | 291 + 473 | **C** | شاشة + قوائم `FlatList`/`FlashList` |
| C-2 | قائمة المتاجر/التصنيفات | `src/app/categories/page.tsx`, `src/app/mart/page.tsx` | 13 + 29 | **C** | رقيقة أصلًا؛ إعادة بناء سريعة |
| C-3 | صفحة المتجر والقائمة | `src/app/restaurant/[id]/page.tsx` (54) + `src/app/restaurant/page.tsx` (11) + `src/components/restaurant/*` (4) + `src/components/menu/*` (2) | 65 + 760 + 339 | **C** | `restaurant/[id].tsx` في expo-router |
| C-4 | السلة والحسابات | `src/app/cart/page.tsx` (627) + `src/components/cart/*` (4) + `src/lib/calcTotals.ts` | 627 + 430 | **C** واجهة / **A** منطق | منطق المجاميع **نسخة واحدة** في `packages/cart` |
| C-5 | إتمام الطلب | `src/components/checkout/*` (2) + `placeOrder` (callable) | 257 | **C** / **B** | `placeOrder` كما هي؛ مفاتيح idempotency عبر `KeyValueStore` |
| C-6 | تتبّع الطلب | `src/app/order-tracking/page.tsx` (739) + `src/components/tracking/*` | 739 + 241 | **C** | خريطة/خط زمني أصلي؛ `onSnapshot` مباشر |
| C-7 | طلباتي + الفاتورة | `src/app/orders/page.tsx` (54), `src/app/invoice/[orderId]/page.tsx` (290) | 344 | **C** | الفاتورة: عرض + `expo-print`/`expo-sharing` |
| C-8 | البحث | `src/app/search/page.tsx` (394) + `src/lib/search.ts` (401) | 795 | **B/C** | المنطق **A** ناقص سجل البحث (371–397) |
| C-9 | الملف الشخصي والعناوين | `src/app/profile/page.tsx` (429) + `src/components/profile/*` (3) | 429 + 686 | **C** | نماذج أصلية |
| C-10 | المكافآت والنقاط | `src/app/rewards/page.tsx` (264) + `src/lib/rewards.ts` (254) + `getRewardsOverview` | 518 | **B** | المنطق مشترك |
| C-11 | الدعم والمحادثة | `src/app/support/page.tsx` (368) + `src/components/chat/*` (217) + `src/lib/support.ts` (154) | 739 | **C** | `KeyboardAvoidingView` + `FlatList` معكوسة |
| C-12 | التقييمات | `src/components/reviews/*` (260) + `rateOrderDetailed` | 260 | **C** | نجوم تفاعلية أصلية |
| C-13 | تسجيل الدخول | `src/app/login/page.tsx` (497) + `src/components/auth/*` | 543 | **C** | نفس Firebase Auth |
| C-14 | الشاشة التعريفية | `src/app/onboarding/page.tsx` | 37 | **C** | `expo-router` + تخزين محلي |
| C-15 | عدم الاتصال | `src/app/offline/page.tsx` (32) + `src/hooks/useOnlineStatus.ts` (24) | 56 | **D** | `NetInfo` 12.1.6 + بانر |
| C-16 | الروابط الخارجية (اتصال/واتساب) | `tel:` في `order-tracking:385,519`، `support:188`، `components/cart/PickupInfo.tsx:33`، `components/checkout/FloatingCartBar.tsx:57`، `src/lib/contact.ts` | — | **A** منطق / **D** تقنية | `Linking.openURL('tel:…')` و`wa.me` — **تعمل كما هي** |

**مجموع واجهة العميل المقيس ≈ 6,900 سطر صفحة + 4,500 سطر مكوّنات.**

---

## 2. المندوب (Driver)

| # | الميزة | الملف | الأسطر | التصنيف | ملاحظات |
|---|---|---|---|---|---|
| D-1 | لوحة الطلبات المتاحة/الحالية | `src/app/driver/page.tsx` | 839 | **C** | أكبر شاشة واحدة في المشروع |
| D-2 | قبول/رفض دعوة مندوب | callables `requestCourier`, `respondToCourierInvite`, `confirmPickupOrder` | — | **A** (خادم) / **B** (نداء) | لا تغيير على الخادم |
| D-3 | تغيير حالة الطلب | `updateOrderStatus` (callable) | — | **A** | نفس النداء |
| D-4 | الاتصال بالعميل | `driver/page.tsx:652` (`tel:`) | — | **A** | `Linking.openURL` |
| D-5 | تسوية النقد | `settleDriverCash` (callable) | — | **A** | لا تغيير |
| D-6 | إشعار طلب جديد | **غير موجود أصليًا في الويب** (يعتمد على `push.ts` FCM web) | — | **D** | `expo-notifications` + أولوية عالية — **ميزة جديدة جوهرية للمندوب** |
| D-7 | الموقع المباشر | **لا يوجد كود geolocation في العميل اليوم** (لا `navigator.geolocation`) | 0 | **C (جديد)** | `expo-location` + صلاحيات — نطاق **جديد** لا ترحيل |

> ⚠️ **تنبيه صدق:** لا يوجد اليوم أي كود لتتبّع موقع المندوب في `src/`. أي "خريطة مباشرة" في الجوال هي **ميزة جديدة** تحتاج تصميمًا وخادمًا (كتابة موقع دوريًا في Firestore) ⇒ تخرج عن نطاق "ترحيل بلا تغيير خادم". يجب قرار صريح قبل تضمينها.

---

## 3. المتجر (Vendor)

| # | الميزة | الملف | الأسطر | التصنيف | القرار |
|---|---|---|---|---|---|
| V-1 | لوحة الطلبات | `src/app/vendor/page.tsx` | 438 | **C** | **يبقى ويبًا** في المرحلة الأولى |
| V-2 | مكوّنات المتجر | `src/components/vendor/*` (3) | 628 | **C** | — |
| V-3 | إدارة القائمة/المنتجات | `src/components/admin/ProductsTab.tsx` (444) — تُستخدم من الأدمن | 444 | **C** | ويب |
| V-4 | إشعار طلب جديد للمتجر | `push.ts` (FCM web) | — | **D** | ممكن لاحقًا بـ `expo-notifications` إن قرّرنا تطبيق متجر |

---

## 4. الأدمن (Admin) — خارج نطاق الجوال

| # | المكوّن | الأسطر |
|---|---|---|
| A-1 | `AdminShell.tsx`, `DashboardTab` 412, `FeaturesTab` 737, `PartyStatementPanel` 620, `CommissionMigrationPanel` 484, `ProductsTab` 444, `ZonesTab` 434, `ReportsTab` 413, `FinanceTab` 411, `PromoCodesTab` 429 + 13 ملفًا آخر | **7,891** |
| A-2 | `src/app/admin/page.tsx` | 208 |
| — | **الإجمالي** | **8,099** |

**التصنيف:** **لا يُرحَّل.** استخدام مكتبي، جداول (8 `<table>`) ونماذج معقّدة؛ كلفته ≈ 38% من كل الواجهات مقابل قيمة جوال شبه معدومة.

---

## 5. ميزات المنصة (Platform Features)

| الميزة | اليوم | التصنيف | البديل الأصلي | متطلبات إضافية |
|---|---|---|---|---|
| Push notifications | `src/lib/push.ts` + `public/firebase-messaging-sw.js` (FCM web) | **D** | `expo-notifications` 58.1.12 (+ APNs key, FCM v1) | حساب Apple Developer، مشروع Firebase (موجود) |
| الروابط العميقة | لا يوجد مخطط روابط مخصّص اليوم | **C (جديد)** | `expo-linking` + Universal Links/App Links | ملف `apple-app-site-association` + `assetlinks.json` على نطاق الويب (تعديل استضافة، يحتاج موافقة) |
| مشاركة | لا كود مشاركة اليوم | **C (جديد)** | `expo-sharing` / `Share` API | — |
| واتساب | `wa.me` في `FloatingCartBar:57`, `contact.ts` | **A** | `Linking.openURL` | — |
| الكاميرا/الصور | `src/lib/imageCompress.ts` (canvas) للضغط قبل الرفع | **D** | `expo-image-picker` + `expo-image-manipulator` 58.0.16 | صلاحيات Info.plist/AndroidManifest |
| الموقع الجغرافي | **غير موجود** | **C (جديد)** | `expo-location` | قرار نطاق + كتابة على الخادم |
| التخزين المحلي | `localStorage` في 6 مواضع | **B** | `AsyncStorage` 3.2.1 / `SecureStore` 58.0.4 | — |
| العمل بلا اتصال | `public/sw.js` (`daghri-v2`) + `offline/page.tsx` | **D** | كاش Firestore (`persistentLocalCache`) + شاشة حالة | — |
| الاهتزاز | `navigator.vibrate` في `sound-haptics.ts` | **D** | `expo-haptics` 58.0.8 | — |
| الأصوات | `AudioContext` في `sound-haptics.ts` | **D** | `expo-audio` | — |
| شريط الحالة | CSS/`layout.tsx` | **C** | `expo-status-bar` | — |
| شاشة البداية | `src/app/manifest.ts` + `public/icons/*` | **D** | `expo-splash-screen` + `app.json` | تصميم أيقونة/سبلاش |
| الصلاحيات | لا شيء (ويب) | **C (جديد)** | نصوص صلاحيات عربية في `app.json` | مراجعة Apple ترفض النصوص العامة |
| التحديثات | `sw.js` + `SWUpdatePrompt` | **D** | `expo-updates` (OTA) + مراجعة المتجر للتغييرات الأصلية | — |
| App Check | `ReCaptchaV3Provider` في `src/lib/firebase.ts` | **C** | App Attest / Play Integrity | إعداد في Firebase Console (لا تغيير قواعد) |
| الطباعة | لا كود طباعة | **C (جديد)** | `expo-print` 58.0.9 | — |
| تصدير CSV | `src/lib/csv.ts` (Blob + download) | **D** | `expo-file-system` + `expo-sharing` | — |

---

## 6. جدول تجميعي للنطاق

| الدور/الطبقة | أسطر | A | B | C | D | داخل النطاق؟ |
|---|---|---|---|---|---|---|
| منطق مشترك (`lib` + `types` + `store`) | 6,692 | أنواع 649، `calcTotals`, `roles`, `openingHours`, `addresses`, `account` | `orders`, `search`, `features`, `firestore`, `rewards`, `support`, `ledger`, المخازن | `firebase.ts`, `feedback.ts` | `push`, `imageCompress`, `sound-haptics`, `csv` | **نعم** |
| عميل (صفحات+مكوّنات) | ≈ 11,400 | — | — | أغلبها | 3 مكوّنات | **نعم** |
| مندوب | 839 + مشترك | — | نداءات | الشاشة | الإشعارات | **نعم** |
| متجر | 1,066 | — | — | — | — | **لا (مرحلة لاحقة)** |
| أدمن | 8,099 | — | — | — | — | **لا** |
| دوال سحابية | 8,098 | **A بالكامل** | — | — | — | **لا تُلمس** |

---

## 7. ما هو "ميزة جديدة" وليس "ترحيلًا" (يجب قرار منفصل)

1. تتبّع موقع المندوب المباشر (لا كود حاليًا).
2. خريطة تفاعلية داخل التطبيق (لا مكتبة خرائط اليوم).
3. الروابط العميقة العامة (تحتاج ملفات على نطاق الويب).
4. الإشعارات للمندوب والمتجر (الويب لا يملك إلا FCM ويب).
5. الدفع داخل التطبيق — **غير موجود أصلًا**، ولا يُطرح هنا (يتطلب مراجعة متاجر وفوترة).

عدم الفصل بين "ترحيل" و"ميزة جديدة" هو أكثر ما يفسد تقديرات مشاريع مثل هذه؛ لذلك فُصلت هنا صراحة.
