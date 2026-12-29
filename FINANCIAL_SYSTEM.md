# FINANCIAL_SYSTEM — Daghri Delivery

## المبادئ
1. GMV ≠ إيراد المنصة. إيراد المنصة = `platformCommission`.
2. المال يُعترف به عند التسليم (`deliveredAt`) لا عند الإنشاء.
3. الكاش المحصّل = `financials.customerPaid` للطلبات النقدية المسلَّمة.
4. لا تُكتب محفظة أو Ledger من العميل؛ كلها من Cloud Functions.
5. التسوية والصرف idempotent بمعرّف ثابت ومعاملة واحدة.

## معادلات التسليم
```
netFood          = max(0, subtotal - discount)
platformCommission = netFood * commissionPercent / 100
restaurantPayable = netFood - platformCommission
deliveryFee       = من منطقة الطلب (وليست من العميل)
courierEarning    = deliveryFee
cashDueToAdmin    = max(0, collected - courierEarning)
cashVariance      = collected - orderTotal
```
`commissionPercent` من `restaurantSettings/{id}`، وإلا `platformSettings/finance.defaultCommissionPercent`
مع fallback مؤقت لحقل قديم حتى يُشغَّل الترحيل.

## أكواد الخصم
- الخصم يُحسب على المجموع الفرعي (وليس التوصيل) من الخادم؛ النسبة بسقف
  `maxDiscount` أو مبلغ ثابت، مع حد أدنى/مطاعم/أول طلب/حد استخدام.
- الواجهة تعرض نفس حساب الخادم، والطلب يُرفض إذا تغيّرت الشروط.
- `usedBy` يُسجّل مرة لكل مستخدم ويُحرَّر عند الإلغاء/الرفض.

## الإلغاء والرفض والاسترداد
- `Rejected` (رفض المطعم) و`Cancelled` قبل التسليم: لا قيد مالي، لا محفظة، ولا
  «استرداد» وهمي — الدفع نقدي عند التسليم ولم يُحصَّل شيء.
- بعد `Delivered`: لا إلغاء ولا استرداد تلقائي؛ أي تصحيح مالي يحتاج قيداً
  يدوياً موثقاً (غير مبني بعد).
- كود الخصم: `promoRedemptions/{orderId}` يوثّق الحجز (`reserved`) ثم يتحول إلى
  `consumed` عند التسليم أو `released` عند الإلغاء/الرفض، داخل معاملة وتحت شرط
  «لا انتقال إلا من reserved» فلا يمكن عكس الحجز مرتين. عدّادات الكود:
  `usageCount`/`totalDiscount` (صافي النشط)، `reservedCount`، `consumedCount`
  — وتقارير الاستهلاك تُبنى على `consumedCount` لا على `usageCount`.
- الإلغاء مسموح حسب المرحلة فقط (الزبون حتى `Accepted`، المطعم حتى `Assigned`،
  الأدمن لأي حالة غير منتهية) ويُحرَّر كود الخصم المستخدم.

## مصدر العمولة (مصدر حقيقة واحد)
`resolveCommissionPercent` في `functions/src/index.ts` هو المكان الوحيد الذي
يقرر نسبة العمولة عند التسليم:
1. `restaurantSettings/{id}.commissionPercent` (المصدر المعتمد).
2. `restaurants/{id}.commissionPercent` — توافق مؤقت **فقط** إذا لم تكتمل
   مراحل ترحيل العمولات (`systemMigrations/restaurantCommissions.phase !== completed`).
3. `platformSettings/finance.defaultCommissionPercent` ثم صفر.
الناتج يُخزَّن كـ `commissionPercent` + `commissionSource`
(`settings|legacy_public|platform_default|none`) في `financials` وفي `ledger`،
فيمكن تدقيق أي طلب بمعرفة أي مصدر استُخدم.

## التسويات
- تسوية المندوب: `amountExpected = cashDueToAdmin`، `amountReceived` فعلي،
  `shortageCarried` يُرحَّل كدين، `overageCredit` يُضاف كرصيد.
- سجل `settlements` + `ledger/{settlementId}` + محفظة في معاملة واحدة.
- صرف المطعم: `restaurantPayouts` + `ledger` + خصم `pendingBalance`.
- التكرار يعيد النتيجة الأصلية؛ لا يعيد الخصم.
- كل تسوية/صرف يحمل `operationKey` + `requestFingerprint`
  (نوع العملية + الكيان + المبلغ + المنفّذ). إعادة استخدام المعرّف بمبلغ
  مختلف تُرفض صراحةً بدل إرجاع نتيجة عملية أخرى.
- الواجهة تحفظ معرّف العملية في `localStorage` (`daghri.op.*`) وتُعيده عند
  إعادة المحاولة حتى بعد تحديث الصفحة، وتُمسح بعد النجاح.
- تسوية بصفر مقابل صفر مرفوضة (`failed-precondition`) — لا سجلات مالية فارغة.

## التقارير
`reports/{date}` إصدار 2:
- قفل لكل تاريخ (`reportLocks/{dateKey}`) يمنع بناء نفس اليوم بالتوازي.
- كل تقرير يحمل `final`/`status` و`operationalBasis=createdAt`
  و`financialBasis=deliveredAt` و`timeZone=Asia/Hebron`؛ والتصدير يمنع تقديم
  تقرير غير مكتمل كنهائي.
- `generateDailyReport` لا يستبدل تقريراً نهائياً إلا بـ `force=true`،
  و`rebuildDailyReports` يعيد بناء نطاق (≤31 يوماً) مع `nextDate` للاستكمال.
- `ordersCreated` حسب `createdAt`.
- `deliveredCount` وGMV/العمولة/المطاعم/المناديب/الكاش حسب `deliveredAt`.
- `cashShortfall` و`cashDueToAdmin`.
- `cancelledCount` و`rejectedCount` منفصلان؛ لا يدخل أي منهما في GMV.
- Pagination بسقف 20 ألف مستند و`complete=false` بدل الكذب.
- إعادة البناء تستخدم `set` كامل ولا تُكرر الأثر.

## مقيّد/غير مبني
- استرداد مالي إلكتروني (لا بوابة دفع).
- قيود تصحيحية/إلغاء بعد التسليم.
- فواتير PDF/CSV (مخطط لاحق — Cycle C).
- قيد تصحيحي واجهةً (البنية: `ledger` يدعم `corrects`/`correctedBy` لكن لا شاشة).
