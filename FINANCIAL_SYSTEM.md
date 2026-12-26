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

## التسويات
- تسوية المندوب: `amountExpected = cashDueToAdmin`، `amountReceived` فعلي،
  `shortageCarried` يُرحَّل كدين، `overageCredit` يُضاف كرصيد.
- سجل `settlements` + `ledger/{settlementId}` + محفظة في معاملة واحدة.
- صرف المطعم: `restaurantPayouts` + `ledger` + خصم `pendingBalance`.
- التكرار يعيد النتيجة الأصلية؛ لا يعيد الخصم.

## التقارير
`reports/{date}` إصدار 2:
- `ordersCreated` حسب `createdAt`.
- `deliveredCount` وGMV/العمولة/المطاعم/المناديب/الكاش حسب `deliveredAt`.
- `cashShortfall` و`cashDueToAdmin`.
- Pagination بسقف 20 ألف مستند و`complete=false` بدل الكذب.
- إعادة البناء تستخدم `set` كامل ولا تُكرر الأثر.

## مقيّد/غير مبني
- استرداد مالي إلكتروني (لا بوابة دفع).
- قيود تصحيحية/إلغاء بعد التسليم.
- فواتير PDF/CSV (مخطط لاحق).
