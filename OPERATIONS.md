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

## Runbook: ترحيل عمولات المطاعم
1. `firebase deploy --only firestore:rules,firestore:indexes,storage,functions`.
2. تبويب «المالية» → «ترحيل عمولات المطاعم» → «فحص أولي (Dry Run)» حتى النهاية.
3. تحقق: عدد «تحتاج نقل» + «تعارضات» + «قيم غير صالحة» منطقي مقابل عدد المطاعم.
4. «بدء/استئناف النقل» → حل التعارضات → «تنظيف الحقل العام» → «تحقق نهائي».
5. عند النجاح تظهر «مصدر العمولة: المستند الخاص فقط» ويتوقف الـfallback.
6. عند أي انقطاع: أعد الضغط على نفس الزر؛ يُستأنف من المؤشر المحفوظ.
7. لا تعلن الاكتمال مع وجود قيم غير صالحة — صحّحها من تبويب «المطاعم».

## Runbook: تقرير يومي غير مكتمل
- تظهر في «التقارير» شارة «غير مكتمل» عندما يتجاوز اليوم سقف المعالجة
  (20 ألف مستند/صفحة) أو عند حدوث اقتطاع.
- التصدير يمنع تقديمها كنهائية. أعد البناء من «إعادة بناء النطاق» بتحديد
  التاريخ (يُعاد بناؤه من الطلبات المسلَّمة حسب `deliveredAt`).
- إن تكرر الفشل: تحقق من الفهارس `orders(status, deliveredAt)` ووجود قفل معلّق
  في `reportLocks/{dateKey}` بقفل موقّع (`lockToken`) و`heartbeatAt`، ومدة صلاحية
  120 ثانية تُجدَّد تلقائياً أثناء البناء (نبضتان بعد القراءتين الكبيرتين)، فيغطي
  قفل واحد ميزانية 240 ثانية للبناء. تحرير القفل يتحقق من الملكية، والقفل المنتهي
  لا يُحذف اعتباطاً بل يُستبدل بعد انتهاء `expireAt`.

## Runbook: حذف حساب معلّق
1. راجع `accountDeletions/{uidHash}` (`status`/`phase`/`lastError`).
2. المستخدم نفسه: إعادة الضغط على «حذف الحساب» في صفحة الحساب.
3. الإدارة: تبويب «الوصول والفرق» → «استكمال حذف حساب معلّق» + UID.
4. `blocked` بسبب طلب نشط: لا تكمل — أنهِ الطلب أو ألغِه أولاً.
5. لا تحذف سجل التدقيق بعد الاكتمال.

## TTL المقترح (Firestore → TTL)
| المجموعة | الحقل | المدة |
|---|---|---|
| `idempotencyKeys` | `expireAt` | 24 ساعة |
| `reportLocks` | `expireAt` | دقيقتان (يُجدَّد بالنبض أثناء البناء) |
| `promoRedemptions` | `finalizedAt` | لا TTL (سجل تدقيق مالي؛ يُؤرشف فقط) |
| `commissionMigrationRecords` | — | لا TTL (سجل ترحيل دائم) |
| `rateLimits` | `expireAt` | نافذتان (≤ ساعة) |
| `notificationOutbox` | — | لا TTL للـdead (مراجعة)، ويمكن TTL على `sentAt` بعد 30 يوماً |
| `payableDisputes` | — | لا TTL (سجل مالي) |
| `orderEdits` | — | لا TTL (سجل تعديلات الطلبات) |

## مراقبة الـOutbox (جديد)
1. `notificationOutbox` بحالة `queued` أقدم من 30 دقيقة = مشكلة Push.
2. `status == "dead"` يعني فشل 5 محاولات — أعد التسليم يدوياً بعد الإصلاح:
   `status="queued", attempts=0, nextAttemptAt=now`.
3. العامل المجدول: `processNotificationOutbox` كل 5 دقائق (50 حدثاً/دورة).
4. لا يوجد إشعار «ناجح» بلا `sentAt` — أي سجل بلا `sentAt` لم يُسلَّم.

## فهارس جديدة (تحتاج نشراً)
- `ledger(partyKind ASC, partyId ASC, createdAt DESC)` + `(restaurantId,createdAt)` +
  `(courierId,createdAt)` — كشوف الحساب.
- `notificationOutbox(status ASC, nextAttemptAt ASC)` — عامل الـOutbox.
- `orders(userId ASC, status ASC)` — منع حذف حساب له طلب نشط.
- `supportTickets(userId ASC, createdAt DESC)` — صفحات تذاكر المستخدم.
- تأكد من وجود `orders(status ASC, deliveredAt ASC)` لتقارير المال.

## دوال جديدة تحتاج نشراً
`getPartyStatement`, `postLedgerCorrection`, `setPayableDispute`, `editOrder`,
`processNotificationOutbox` (scheduled)، إضافة إلى نسخ `updateOrderStatus`
و`migrateRestaurantCommissions` المحدّثة من هذا الفرع.
الأمر: `firebase deploy --only functions,firestore:rules,firestore:indexes,storage` —
**لم يُنفَّذ من هذه الجلسة** (ممنوع النشر حسب تعليمات المشروع).

## مراقبة مقترحة (بلا تكلفة)
- تنبيه على `dailyReport` عندما يُسجّل «تقرير غير مكتمل».
- تنبيه على أخطاء `migrateRestaurantCommissions` و`resumeAccountDeletion`.
- عدّاد `rateLimits` المرتفع = محاولات إساءة استخدام محتملة.
