# DATA_MIGRATIONS — Daghri Delivery

## 1. العمولة من restaurants إلى restaurantSettings (ترحيل بمراحل)
**الحالة:** مكتمل في الكود · يحتاج نشر الدوال + تشغيلاً يدوياً في مشروع الإنتاج.

المراحل (كلها من تبويب «المالية» → لوحة «ترحيل عمولات المطاعم»، أو بالاستدعاء
`migrateRestaurantCommissions({mode})`):

| الوضع | ما يفعله | كتابة بيانات؟ |
|---|---|---|
| `preview` (Dry Run) | يفحص كل المطاعم ويصنّف: يحتاج نقل / يحتاج تنظيف / تعارض / قيمة غير صالحة / بلا عمولة | لا |
| `move` | ينسخ القيمة العامة الصالحة إلى `restaurantSettings` ثم يعيد قراءتها للتحقق | نعم (خاص) |
| `resolve` | يحفظ قرار التعارض: `keepPrivate` أو `keepPublic` | لا (قرار فقط) |
| `cleanup` | يحذف الحقل العام فقط بعد التأكد من وجود قيمة خاصة مطابقة/محسومة | نعم (حذف عام) |
| `verify` | فحص كامل بكل الصفحات؛ لا يُعلن الاكتمال مع أي سجل ناقص | لا |
| `reset` | يمسح مؤشرات التقدم فقط (لا يعيد أي عمولة) | نعم (حالة) |

خطوات التشغيل:
1. انشر: `firebase deploy --only firestore:rules,firestore:indexes,storage,functions`.
2. خذ نسخة احتياطية (`OPERATIONS.md`).
3. `preview` حتى `hasMore=false` ثم راجع الأرقام والحالات المعروضة.
4. `move` حتى النهاية، ثم احسم التعارضات، ثم `cleanup`، ثم `verify`.
5. بعد `completed` فقط يتوقف fallback القديم تلقائياً في حساب العمولة
   (`resolveCommissionPercent`) وتصبح `restaurantSettings` المصدر الوحيد.
6. القيم غير الصالحة (خارج 0–100) تمنع الاكتمال: صحّحها من تبويب «المطاعم».

ضمانات:
- كل صفحة تُنفَّذ في استدعاء مستقل مع مؤشر محفوظ في
  `systemMigrations/restaurantCommissions`؛ انقطاع الشبكة أو تجاوز المهلة
  يُستأنف من نفس النقطة دون تكرار أو فقد.
- قفل `lock` يمنع تشغيل صفحتين بالتوازي وينتهي تلقائياً بعد 5 دقائق.
- لا يُحذف الحقل العام قبل كتابة القيمة الخاصة والتحقق من مطابقتها.
- `commissionSource` يُسجَّل في `financials` و`ledger` لكل طلب مسلَّم لمعرفة
  أي مصدر حُسبت منه العمولة.

## 2. التقرير المالي إصدار 2
- أضف فهرس `orders(status ASC, deliveredAt ASC)`.
- التقارير القديمة تُعاد بناؤها يدوياً من تبويب «التقارير» أو
  `generateDailyReport({date:"YYYY-MM-DD"})`.
- الطلبات المسلَّمة قبل إضافة `deliveredAt` لا تظهر تلقائياً في تقرير المال؛
  يلزم سكربت/تقارير مخصصة لبيانات ما قبل الترحيل.

## 3. `idempotencyKeys`
- فعّل TTL على `expireAt` (24 ساعة).
- لا تحذف المجموعة يدوياً أثناء وجود طلبات قيد المعالجة.
- كل مستند يحمل `type/entityId/amount/fingerprint`، وإعادة استخدام المفتاح
  لطلب مختلف تُرفض (`already-exists`) بدل إرجاع طلب قديم.

## 3.b أقفال وحدود جديدة تحتاج TTL (اختياري لكن موصى به)
- `reportLocks/{dateKey}` → `expireAt` (دقيقتان، تُجدَّد بالنبض): أقفال بناء التقارير.
- `commissionMigrationRecords/{restaurantId}`: حالة كل مطعم على حدة (لا TTL).
- `promoRedemptions/{orderId}`: حجز/تحرير/استهلاك كود الخصم (لا TTL — تدقيق).
- `rateLimits/{action_uid_windowStart}` → `expireAt` (نافذتان): عدّادات الحدّ
  المعدّل الدائم للعمليات الحساسة. كلاهما غير مقروء من العميل.

## 4. `accountDeletions` (مراحل حذف الحساب)
- لكل طلب حذف مستند `accountDeletions/{uidHash}` يحمل: `status`
  (`in_progress|blocked|failed|completed`)، `phase`، `cursors`، `counts`،
  `attempts`، `lastError`. لا يحتوي بريداً/هاتفاً/اسماً.
- المراحل: `validate → orders → support → addresses → notifications →
  ratings → profile → auth → done`. لا يُحذف مستند المستخدم أو حساب Auth
  قبل إنهاء تنظيف البيانات.
- الاستكمال: المستخدم يعيد الضغط على «حذف الحساب»، أو الإدارة تستخدم
  `resumeAccountDeletion({uid})` (ترفض أي حساب بلا سجل حذف مسبق).
- لا تحذف سجلات `accountDeletions` لأغراض التدقيق؛ يمكن أرشفتها لاحقاً.

## 5. تراجع/استعادة
- قبل أي ترحيل: تصدير Firestore وفق `OPERATIONS.md`.
- استعادة إلى مشروع اختبار أولاً، ثم مقارنة أعداد المطاعم/الطلبات/الدفتر.
- لا تُعدّل قيود `ledger` أو `settlements` التاريخية يدوياً؛ أنشئ قيداً تصحيحياً.
