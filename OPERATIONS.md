# تشغيل Daghri بأقل تكلفة — قائمة تحقق

> **لا تُفعّل خطة Billing جديدة أو ترفع حدود الإنفاق دون موافقة صريحة.**
> Firebase Cloud Functions تحتاج عادةً خطة Blaze. إن كان مشروعك ما زال على
> Spark فلن تُنشر الدوال، وهذا يحتاج قراراً منك — لم يغيّر هذا الفرع أي خطة.

## إيقاف/صيانة الطلبات
- من لوحة الإدارة → الإعدادات: عطّل «استقبال طلبات جديدة» أو فعّل «وضع الصيانة».
- الخادم (`placeOrder`) يرفض الطلبات الجديدة فوراً؛ لا تحتاج نشراً لإيقافها.
- الطلبات القائمة تكمل دورتها الطبيعية (قبول/تحضير/توصيل/إلغاء).
- أزل الإيقاف بعد الانتهاء؛ لا تعتمد على إخفاء زر الواجهة.

## 1. قبل النشر
```bash
npm run typecheck && npm run lint && npm test
npm run build --prefix functions
firebase deploy --only firestore:rules,firestore:indexes,storage
firebase deploy --only functions
```
- راجع `firestore.indexes.json` — الفهرس المركّب الناقص يظهر كخطأ `failed-precondition` عند أول استعلام.
- لا ترفع الأسرار إلى Git. متغيرات `NEXT_PUBLIC_*` عامة بطبيعتها؛ لا تضع فيها مفاتيح سرية.

## 2. TTL
Firebase Console → Firestore → TTL:
- Collection: `idempotencyKeys` — Field: `expireAt` (24 ساعة).
بدون TTL تنمو المجموعة وتزيد التكلفة.

## 3. App Check (اختياري مجاني — موصى به قبل الإطلاق)

1. Firebase Console → App Check → Web → reCAPTCHA v3 (مجاني).
2. أضف `NEXT_PUBLIC_RECAPTCHA_SITE_KEY`.
3. راقب نسبة الطلبات الموثقة (`App Check` في Console) قبل تفعيل الإنفاذ.
4. عند التأكد: `ENFORCE_APP_CHECK=true firebase deploy --only functions`.
   الافتراضي في الكود غير مفعّل حتى لا يُعطّل مستخدمين حقيقيين.
5. لا تضع `debug token` في الإنتاج.

## 4. الحدود والتكلفة
- `NEXT_PUBLIC_MAX_LIVE_RESTAURANTS` (200)، `NEXT_PUBLIC_MAX_LIVE_DISHES` (1000)، `NEXT_PUBLIC_MAX_LIVE_ORDERS` (500).
- لا تشترك بخرائط/SMS/WhatsApp API/بوابات دفع. الأزرار الحالية `wa.me` و`tel:` وروابط Google Maps الاختيارية مجانية.
- تنبيه الميزانية في Google Cloud **ليس سقفاً صارماً**؛ راقب الاستخدام أسبوعياً من Console.
- تجنّب الاستعلامات غير المحدودة. كل الاشتراكات الحية لها `limit`.

## 5. التقارير المالية
- التقارير إصدار 2 تفصل `createdAt` عن `deliveredAt`.
- أيام ما قبل إضافة `deliveredAt` لا تظهر تلقائياً؛ راجع `DATA_MIGRATIONS.md`.
- أعد بناء تقرير سابق من «الإدارة → التقارير» أو `generateDailyReport`.

## 6. النسخ الاحتياطي والاستعادة
> GitHub ليس نسخة احتياطية لقاعدة البيانات.

```bash
# تصدير يومي (يتطلب gcloud ومخزناً — تحقق من التكلفة قبل التفعيل)
gcloud firestore export gs://BUCKET/daghri-backups/$(date +%F)

# استعادة إلى مشروع اختبار أولاً — لا تستعد فوق الإنتاج مباشرة
gcloud firestore import gs://BUCKET/daghri-backups/YYYY-MM-DD
```
- فعّل Firestore PITR (7 أيام) إن كانت الخطة تسمح؛ راجع التكلفة.
- اختبر الاستعادة على مشروع منفصل قبل الاعتماد عليها.
- احتفظ بتصدير أسبوعي لمدة شهر على الأقل.

## 7. المراقبة
- Cloud Logging: تصفية `resource.type="cloud_function"` و`severity>=ERROR`.
- تنبيه عند فشل `placeOrder` أو `updateOrderStatus` أو `settleDriverCash`.
- راقب: عدد قراءات Firestore، استدعاءات الدوال، وحجم Storage.
- راجع سجلات `ledger` و`settlements` يومياً في بداية التشغيل.

## 8. استعادة الحساب/الصلاحيات
- لا تمنح `admin` إلا لحساب واحد مخصص؛ تغيير الدور من Firestore Console فقط.
- إذا فُقد وصول الأدمن: أنشئ مستخدماً جديداً وحدّث `users/{uid}.role = "admin"` يدوياً من Console.

## 9. خطة الطوارئ المالية
- أوقف استقبال الطلبات من لوحة المطعم (`active=false`) عند أي خلل مالي.
- لا تصفر محفظة مندوب يدوياً؛ استخدم تبويب المالية ليُسجَّل العجز/الزيادة.
- أي تعديل يدوي في Console يجب أن يُوثَّق في سجل خارجي مع السبب.
