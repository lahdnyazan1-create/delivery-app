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

### خطوات إلزامية بعد النشر

1. **الفهارس:** `firebase deploy --only firestore:indexes` (يوجد فهرس `ratings`
   المركّب).
2. **TTL:** فعّل سياسة TTL على مجموعة `idempotencyKeys` والحقل `expireAt`
   (24 ساعة) من Firebase Console.
3. **App Check:** سجّل تطبيق الويب بمزود reCAPTCHA Enterprise، ضع
   `NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY`، ثم فعّل Enforcement تدريجياً.
4. **النسخ الاحتياطي:** فعّل Firestore PITR (7 أيام) + تصدير يومي إلى GCS:
   `gcloud firestore export gs://<bucket>/backups/$(date +%F)`.
5. **المراقبة:** Cloud Logging + تنبيهات على `resource.type="cloud_function" severity>=ERROR`، وتنبيه ميزانية.

## البنية الأمنية

- إنشاء/تعديل الطلبات والمحافظ والأكواد عبر Cloud Functions فقط.
- قراءة ملفات المستخدمين محصورة بصاحبها/الأدمن؛ هاتف المندوب يُنسخ إلى الطلب.
- التقييمات غير مقروءة علناً (العرض عبر `getRestaurantRatings` بالاسم فقط).
- رفع الصور: أدمن أو مالك المطعم/الطبق، نوع صورة وحجم ≤ 5MB، والحذف مسموح.
- `next.config.mjs`: CSP بلا `unsafe-eval` في الإنتاج، `Permissions-Policy`،
  ونطاقات صور محدودة.
- حدّ معدّل داخل الدوال (`placeOrder` 8/دقيقة، `checkPromo` 20/دقيقة).

## سجلات مالية

كل طلب مُسلَّم يكتب مستنداً في `ledger/{orderId}`. تسوية كاش المندوب تكتب
مستنداً في `settlements` قبل تصفير المحفظة.

## ملاحظات معروفة

- الدفع نقدي عند الاستلام فقط (`PaymentMethod = "CASH"`).
- لا يوجد OTP/SMS؛ الدخول بالبريد وكلمة السر مع استعادة كلمة السر وتأكيد البريد.
- حذف الحساب متاح للزبائن من الملف الشخصي.
- يمكن ربط المناطق بمطاعم عبر `zones/{id}.restaurantIds` (فارغ = كل المطاعم)،
  وحد أدنى عبر `zones/{id}.minOrder`.
