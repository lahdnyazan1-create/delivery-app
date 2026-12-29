# دُغْري — Daghri | تطبيق توصيل طعام (Next.js + Firebase)

تطبيق ويب تقدمي (PWA) لتوصيل الطعام: واجهة زبون، لوحة مطعم، لوحة مندوب، ولوحة إدارة.
الواجهة **Next.js 15 App Router**، البيانات والمصادقة والدوال عبر **Firebase**.

## التشغيل المحلي

```bash
cp .env.example .env.local   # املأ قيم Firebase
npm ci
npm run dev                  # http://localhost:3000
```

### Firebase Emulators (اختياري)

```bash
npm i -g firebase-tools
npm run emulators
```

## التحقق قبل النشر

```bash
npm run typecheck            # TypeScript للواجهة
npm run lint
npm test                     # Vitest
npm run build                # يتطلب NEXT_PUBLIC_FIREBASE_* (قيم وهمية تكفي للبناء)
npm run build --prefix functions
```

> البناء لا يحتاج شبكة: الخطوط (Cairo/Poppins) تُستضاف محلياً عبر
> `@fontsource`، وCI يمرّر قيم Firebase وهمية عند غياب الأسرار.

## النشر

```bash
firebase deploy --only firestore:rules,firestore:indexes,storage
firebase deploy --only functions
# الواجهة على Vercel (أو أي منصة Next.js) مع نفس متغيرات .env.example
```

### اعتماد النشر (مفتاح الخدمة)

النشر يحتاج مفتاح حساب خدمة — **لا يوضع في Git إطلاقًا** (المستودع عام):

```bash
# نشر بأمر واحد (تحقق + تثبيت آمن + نشر)
./scripts/deploy-now.sh /path/to/service-account.json all

# أو يدويًا: تثبيت آمن خارج المستودع + طباعة متغيرات البيئة
./scripts/setup-deploy-key.sh install /path/to/service-account.json
eval "$(./scripts/setup-deploy-key.sh env)"
```

للنشر الآلي: أضف السر `FIREBASE_SERVICE_ACCOUNT` (محتوى ملف JSON كاملًا) في
`Settings → Secrets and variables → Actions`، ثم شغّل وركفلو **Deploy to Firebase**.
التفاصيل والصلاحيات المطلوبة (IAM) والتدوير: [`docs/FIREBASE_DEPLOY_SECRET.md`](docs/FIREBASE_DEPLOY_SECRET.md).

### خطوات إلزامية بعد النشر

1. **الفهارس:** `firebase deploy --only firestore:indexes` (يوجد فهرس `ratings`
   المركّب).
2. **TTL:** فعّل سياسة TTL على مجموعة `idempotencyKeys` والحقل `expireAt`
   (24 ساعة) من Firebase Console.
3. **App Check:** سجّل تطبيق الويب بمزود reCAPTCHA v3 المجاني، ضع
   `NEXT_PUBLIC_RECAPTCHA_SITE_KEY`، ثم فعّل Enforcement تدريجياً.
4. **النسخ الاحتياطي:** فعّل Firestore PITR (7 أيام) + تصدير يومي إلى GCS:
   `gcloud firestore export gs://<bucket>/backups/$(date +%F)`.
5. **المراقبة:** Cloud Logging + تنبيهات على `resource.type="cloud_function" severity>=ERROR`، وتنبيه ميزانية.

## البنية الأمنية

- إنشاء/تعديل الطلبات والمحافظ والأكواد عبر Cloud Functions فقط.
- قراءة ملفات المستخدمين محصورة بصاحبها/الأدمن؛ هاتف المندوب يُنسخ إلى الطلب.
- **قائمة الطلبات المتاحة للمناديب** تأتي من `orderBoard` المُجرَّد (بلا اسم/هاتف/عنوان الزبون)، وتُحذف فور الإسناد. لا يقرأ المندوب أي طلب غير مسند إليه.
- التقييمات غير مقروءة علناً (العرض عبر `getRestaurantRatings` بالاسم فقط).
- رفع الصور: أدمن أو مالك المطعم/الطبق، نوع صورة وحجم ≤ 5MB، والحذف مسموح.
- `next.config.mjs`: CSP بلا `unsafe-eval` في الإنتاج، `Permissions-Policy`،
  ونطاقات صور محدودة.
- حدّ معدّل داخل الدوال (`placeOrder` 8/دقيقة، `checkPromo` 20/دقيقة).

## السجلات المالية

كل طلب مُسلَّم يكتب `ledger/{orderId}` ويحدّث **ذرّياً**:
- `restaurantWallets/{id}.pendingBalance` = صافي الطعام − عمولة المطعم.
- `driverWallets/{id}.totalEarnings` = رسم التوصيل (أرباح المندوب).
- `driverWallets/{id}.cashDueToAdmin` = المحصل − أرباح المندوب.
- `platformWallet/main.commissionRevenue` = العمولة.

عمولة كل مطعم من `restaurantSettings/{id}.commissionPercent` (مستند خاص، ليس عاماً) (0-100، افتراضياً 0)
أو `platformSettings/finance.defaultCommissionPercent`. لا توجد نسبة ثابتة
مفروضة في الكود.

تسوية المندوب (`settleDriverCash`) تأخذ المبلغ المستلم فعلياً، تسجّل
`settlements`، ترحّل العجز، وتصفّر المحفظة داخل معاملة واحدة. صرف مستحقات
المطعم (`settleRestaurantPayable`) يسجّل `restaurantPayouts` + `ledger`
ويخصم الرصيد داخل معاملة واحدة.

## التقارير

- تقرير يومي مجمّع في `reports/{YYYY-MM-DD}` يُبنى تلقائياً 00:10 بتوقيت
  فلسطين، أو يدوياً من تبويب «التقارير» في لوحة الإدارة.
- لا يحتوي على أسماء/هواتف؛ فقط أعداد ومجاميع مالية وأفضل المطاعم.
- GMV ليست إيراداً — إيراد المنصة هو `platformCommission` فقط.

## دفتر العناوين وإدارة المطعم

- لكل زبون عدة عناوين في `users/{uid}/addresses` مع عنوان افتراضي وربط
  اختياري بمنطقة توصيل؛ تظهر شرائحها في السلة ولا تتطلب GPS.
- صاحب المطعم يدير أطباقه وأسعاره من تبويب «القائمة» في `/vendor`، ويرى
  مستحقاته من تبويب «المالية»، ويضيف إضافات/خيارات لكل طبق، ويحدد
  ساعات العمل وأيامه، ويوقف استقبال الطلبات مؤقتاً دون اختفاء المطعم
  من قائمة الزبائن.

## واتساب والدعم

- أزرار `wa.me` تفتح رسالة جاهزة — **لا تُرسل تلقائياً**؛ المستخدم يضغط إرسال.
- اضبط `NEXT_PUBLIC_ADMIN_WHATSAPP` (صيغة دولية بلا +) لإظهار زر دعم الإدارة.

## ملاحظات معروفة

- الدفع نقدي عند الاستلام فقط (`PaymentMethod = "CASH"`).
- لا يوجد OTP/SMS؛ الدخول بالبريد وكلمة السر مع استعادة كلمة السر وتأكيد البريد.
- حذف الحساب متاح للزبائن من الملف الشخصي.
- يمكن ربط المناطق بمطاعم عبر `zones/{id}.restaurantIds` (فارغ = كل المطاعم)،
  وحد أدنى عبر `zones/{id}.minOrder`.
