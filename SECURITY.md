# SECURITY — Daghri Delivery

## الدعم والشكاوى
- قراءة التذكرة/رسائلها: صاحبها أو الأدمن فقط؛ لا قراءة عامة.
- الإنشاء/الرد/تغيير الحالة عبر دوال Cloud Functions فقط مع Rate Limit.
- ربط الطلب يُتحقق من ملكيته على الخادم؛ لا يُقبل معرّف طلب عشوائي.
- إشعارات الدعم idempotent ولا تحتوي بيانات دفع حساسة.

## هوية وصلاحيات
- Firebase Auth، والأدوار: `customer|vendor|staff|courier|admin|super_admin|support|finance`.
- `admin/super_admin` إدارة كاملة؛ `finance` قراءة/عمليات مالية وتقارير؛
  `support` تذاكر الدعم؛ لا كتابة مباشرة لأي منهما خارج الدوال.
- العميل لا يغيّر `role` أو `referralCode` أو الحقول المالية.
- عمليات الأدمن الحساسة تتحقق من الدور داخل Cloud Function، وليس بإخفاء زر.

## Firestore
- كتابة `orders`, `orderBoard`, `ledger`, `settlements`, `reports`,
  `idempotencyKeys`, المحافظ: `false` للعميل (Admin SDK فقط).
- `users` self-update بقائمة `hasOnly`، والعناوين بقائمة حقول محددة.
- `restaurantSettings` خاصة بالعمولة؛ `restaurants` عامة بلا عمولة بعد الترحيل.
- `ratings` قراءة خام للأدمن فقط؛ العام يمر عبر `getRestaurantRatings` باسم أول.
- لا حذف للطلبات؛ الإلغاء حالة.

## Storage
- رفع الصور ≤ 5MB ونوع `image/*` فقط.
- `restaurants/{id}` لمالك المطعم/الأدمن، `dishes/{id}` مالك طبق المطعم،
  `banners` للأدمن فقط. قراءة عامة للصور.

## الدوال
- Transactions للطلبات/المالية/الدعوات/التسويات.
- Idempotency ومفاتيح ثابتة للعمليات المالية.
- Rate limits محلية لكل instance (ليست موزعة)؛ App Check اختياري.
- `ENFORCE_APP_CHECK=true` عند النشر **بعد** مراقبة رموز العميل؛ افتراضياً غير مفعّل.
- لا تُعاد أخطاء تفصيلية تكشف بيانات مستخدمين.

## مخاطر معروفة
- Rate limit في الذاكرة يعاد ضبطه مع cold start/تعدد النسخ.
- لا اختبار Emulator/E2E في هذه البيئة.
- حذف الحساب عملية طويلة؛ السقف 50 ألف طلب مع رفض آمن.
- موظف المطعم (staff) مرتبط بمطعم واحد؛ لا صلاحيات أدق داخل المطعم بعد.
- لا تنبيهات أمنية/مراقبة مُفعّلة بعد.
