# ARCHITECTURE — Daghri Delivery

## الواجهة
Next.js App Router + React + TypeScript + Tailwind، RTL، PWA. المتاجر:
`useAuthStore` (هوية/ملف)، `useDataStore` (قوائم عامة)، `useCartStore` (سلة
محفوظة)، `useOrderStore` (طلبات/تتبع). الصفحات تحت `src/app`، المكونات تحت
`src/components`، الوصول المشترك في `src/lib`.

## الخلفية
Firebase Auth + Firestore + Storage + FCM + Cloud Functions v2 في
`europe-west1`. المعاملات الحساسة (إنشاء الطلب، الحالة، المالية، التسوية)
داخل `functions/src/index.ts` باستخدام Transactions/Admin SDK. العميل لا
يكتب الطلبات أو الحالات أو المحافظ مباشرة.

## مجموعات Firestore الأساسية
`users`, `users/{uid}/addresses`, `restaurants`, `restaurantSettings`,
`dishes`, `zones`, `promoCodes`, `orders`, `orderBoard`, `drivers`,
`driverWallets`, `restaurantWallets`, `platformWallet`, `platformSettings`,
`ledger`, `settlements`, `restaurantPayouts`, `ratings`, `notifications`,
`idempotencyKeys`, `reports`, `accountDeletions`.

## الحدود الأمنية
- القراءة العامة: مطاعم/أطباق/فئات/بانرات/مناطق فقط.
- `orders`: صاحب الطلب، الأدمن، مندوب الطلب المسند، مالك المطعم.
- `orderBoard`: مندوب للطلبات الجاهزة أو دعوة موجهة؛ بلا PII.
- `ledger`: أدمن، مالك المطعم لقيوده، مندوب لقيود تسويته.
- `restaurantSettings`: أدمن/مالك فقط.
- الكتابة المالية من الدوال فقط.

## قرارات
- `OutForDelivery` تمثل «استلم المندوب وانطلق»؛ لا نضيف Assigned/PickedUp/OnTheWay
  كحالات مكررة حالياً، والانتقال محكوم بـ `validTransitions`.
- `deliveredAt` هو تاريخ الاعتراف بالمال؛ `createdAt` لتاريخ الطلب.
- `restaurantSettings` تفصل العمولة عن المستند العام.
- Idempotency عبر مفتاح عميل ثابت + قيد `idempotencyKeys` (TTL) أو مستند
  التسوية نفسه.
