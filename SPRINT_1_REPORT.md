# Sprint 1 — Stability, Security & Financial Integrity

**التاريخ:** 26 ديسمبر 2026  
**الفرع:** `arena/08908043-delivery-app`  
**النطاق المنفَّذ:** Sprint 1 (الأمان/الطلبات/المالية/الإشعارات) + أجزاء من Sprint 2 (واتساب، مناطق، PWA) وSprint 3 (عرض المالية).

## 1. ما أصبح يعمل فعلياً

### الخصوصية والصلاحيات
- **المندوب لا يقرأ أي طلب غير مسند إليه**: أُزيل شرط `status == 'Ready'` من قراءة `orders`، وصار يقرأ فقط `courierId == uid`.
- **قائمة الطلبات المتاحة معزولة**: مجموعة جديدة `orderBoard` تحتوي مطعماً/منطقة/قيمة/عدد أصناف فقط — **بلا اسم أو هاتف أو عنوان أو إحداثيات الزبون** — تُنشأ من الخادم وتُحذف فور الإسناد. أي مندوب يحاول قراءة طلب غير مسند يُرفض من القواعد.
- **المطعم** يقرأ طلبات مطعمه فقط عبر `ownerId`، و**الزبون** طلباته فقط.
- **لا يمكن تغيير الدور أو كود الدعوة** من العميل (قواعد `users` تمنع ذلك صراحةً).
- **لا يمكن حذف طلب** إطلاقاً (له أثر مالي/تدقيقي؛ الإلغاء بديل).
- **بيانات المندوب/الزبون** لا تُقرأ جماعياً: هاتف المندوب يُنسخ إلى الطلب عند الإسناد.
- **المالية**: `ledger` و`restaurantPayouts` قراءة للأدمن/صاحب المطعم فقط، و`driverWallets`/`settlements` للمندوب نفسه والأدمن.

### الطلبات
- آلة حالات صارمة في الخادم: `Pending → Accepted → Preparing → Ready → OutForDelivery → Delivered` مع سماح الإلغاء قبل `Ready` فقط.
- **سجل زمني لكل انتقال** داخل `order.statusHistory` (الحالة/الوقت/الفاعل/الدور/السبب).
- **سبب الإلغاء** يُحفظ في `cancelReason` ويظهر للزبون.
- **دعوة مندوب مفضل** تُحترم على الخادم: لا يمكن لمندوب آخر استلام الطلب أثناء مهلة الأولوية، حتى لو تجاوز الواجهة.
- **منع طلبين متزامنين**: معاملة Firestore + فحص `courierId,status=OutForDelivery`، ومنع أكثر من مندوب باستخدام نفس الطلب.
- **منع التكرار**: Idempotency key ثابت + إعادة الطلب الأصلي + TTL 24h.
- **التحقق من المدخلات**: عدد الأصناف/الكمية/نص العنوان/طول الملاحظات/الكود/مفتاح الطلب.

### المالية
نظام مالي متعدد الحقول بدل حقل واحد:
- **قيمة الطلب** (`total`) و**المدفوع نقداً** (`cashCollected` / `customerPaid`).
- **عمولة المنصة** (`platformCommission`) من `restaurant.commissionPercent` القابلة للتعديل لكل مطعم (0 = بلا عمولة؛ أو `platformSettings/finance.defaultCommissionPercent`).
- **مستحقات المطعم** (`restaurantPayable = subtotal − discount − commission`) وتُجمع في `restaurantWallets/{id}.pendingBalance`.
- **مستحقات المندوب** (`courierEarning = deliveryFee`) وتُجمع في `driverWallets/{id}.totalEarnings`.
- **الكاش المطلوب تسليمه** (`courierCashDueToAdmin = cashCollected − courierEarning`) في `driverWallets/{id}.cashDueToAdmin`.
- **دفتر حركات** `ledger/{orderId}` بكل التفاصيل + `postedBy` + التاريخ.
- **محفظة المنصة** `platformWallet/main.commissionRevenue`.
- **تسوية مندوب** `settleDriverCash`: إدخال المبلغ المستلم، تسجيل `settlements`، ترحيل العجز (`shortageCarried`) بدل تصفيره، رصيد دائن للزيادة، ومنع التكرار بـ`settlementId` — كل ذلك داخل معاملة واحدة.
- **صرف مستحقات مطعم** `settleRestaurantPayable`: يسجل `restaurantPayouts` و`ledger` ويخصم الرصيد داخل معاملة واحدة.
- **لا يصبح الطلب مدفوعاً** عند تسليمه للمندوب؛ `paymentStatus` يبدأ `unpaid` ولا يصبح `cash_collected` إلا عند تأكيد التسليم.
- **إثبات تسليم**: `deliveryProof` (المندوب، الوقت، المبلغ، ملاحظة) + `deliveredAt` من الخادم.

### الإشعارات
- إشعارات الحالة تُرسل **بعد** انتهاء المعاملة المالية، لا داخلها — فشل Push لا يلغي التسليم ولا يكرره.
- `notifyOnce` بمعرّف ثابت لكل حدث يمنع تكرار الإشعار.
- كل إشعار يُحفظ في `notifications` مع `read`، وPush اختياري.

### واجهة المندوب
- تبويب الطلبات المتاحة يقرأ من `orderBoard` فقط، ويعرض بوضوح: «بيانات الزبون تظهر بعد الاستلام».
- زر «استلمت الطلب من المطعم» للطلب المسند بحالة Ready.
- الدعوات تُعرض بلا بيانات زبون، وتختفي فوراً عند القبول/الرفض/انتهاء المهلة.
- المحفظة تعرض «المطلوب تسليمه للإدارة» وأرباح التوصيل.
- زر واتساب للتواصل مع الزبون (يفتح رسالة جاهزة، الإرسال يدوي).

### واجهة الإدارة
- تبويب **المالية**: GMV (ليس إيراداً)، العمولة، مستحقات المطاعم، كاش المندوبين، التسويات، العجز، آخر الحركات.
- **صرف مستحقات المطاعم** بزر ومبلغ قابل للتعديل.
- **تسوية كاش المندوبين** بمبلغ مستلم فعلي + ملاحظة + ترحيل العجز.
- **عمولة كل مطعم** من تبويب المطاعم.
- **مناطق التوصيل**: حد أدنى للطلب + ربط اختياري بمطاعم (بلا تحديد = كل المطاعم).

### واجهة الزبون
- السجل الزمني للطلب وسبب الإلغاء.
- أزرار اتصال/واتساب بالمندوب أثناء التوصيل، ودعم واتساب اختياري عبر `NEXT_PUBLIC_ADMIN_WHATSAPP` (لا يُرسل تلقائياً).
- PWA: manifest أكمل (`id/scope/lang/dir/categories`)، SW v2 لا يخزن API/RSC أو بيانات الجلسة، وتحديث الكاش.

## 2. تغييرات قاعدة البيانات

| المجموعة/الحقل | الاستخدام |
|---|---|
| `orderBoard/{orderId}` | بطاقة عامة مُجرَّدة للمناديب (مصدر الحقيقة للطلبات المتاحة) |
| `orders.statusHistory[]` | سجل زمني لكل انتقال |
| `orders.financials` | تفصيل مالي ثابت عند التسليم |
| `orders.paymentStatus/cashCollected/deliveryProof` | التحصيل وإثبات التسليم |
| `ledger/{orderId}` | دفتر حركات الطلب |
| `ledger/{payoutId}` | حركة صرف مستحقات مطعم |
| `driverWallets.cashDueToAdmin/totalEarnings/creditBalance/totalShortage` | محفظة المندوب |
| `restaurantWallets/{restaurantId}` | مستحقات المطعم |
| `restaurantPayouts/{payoutId}` | سجل الصرف |
| `settlements/{settlementId}` | سجل تسوية المندوب |
| `platformWallet/main` | إجمالي عمولات المنصة |
| `platformSettings/finance.defaultCommissionPercent` | نسبة افتراضية اختيارية |
| `zones.minOrder/restaurantIds` | حد أدنى وربط مطاعم |
| `restaurants.commissionPercent` | عمولة المطعم (0-100) |

## 3. الفهارس المطلوبة
- `orderBoard(status, available, createdAt desc)`
- `orderBoard(preferredCourierId, createdAt desc)`
- `orders(courierId, status)` (فحص التوصيل النشط)
- `orders(courierId, createdAt desc)` و`ratings(restaurantId, createdAt desc)` (سابقاً)

## 4. إعداد يدوي مطلوب بعد النشر
1. `firebase deploy --only firestore:rules,firestore:indexes,storage`
2. `firebase deploy --only functions`
3. ضبط `NEXT_PUBLIC_ADMIN_WHATSAPP` (اختياري) و`NEXT_PUBLIC_FCM_VAPID_KEY`.
4. تفعيل TTL على `idempotencyKeys.expireAt`.
5. ضبط عمولة كل مطعم من لوحة الإدارة (تبدأ 0 افتراضياً — لا نفرض نسبة عشوائية).
6. إنشاء `platformSettings/finance` إن رغبت بنسبة افتراضية بدل ضبط كل مطعم.

## 5. ما لا يزال ناقصاً (صراحة)
- **دفتر عناوين متعدد** (محافظة/بلدة/حي/شارع/معلم/عنوان افتراضي): الحالي عنوان نصي واحد + منطقة. لم يُبنَ بعد.
- **لوحة المطعم**: تعديل القائمة/الأسعار/الإضافات/ساعات العمل/إيقاف الاستقبال من واجهة المطعم — لا تزال من الأدمن.
- **تتبع حي/خرائط**: روابط GPS اختيارية فقط؛ لا خرائط مدفوعة ولا تتبع لحظي.
- **واتساب رسمي/SMS/دفع إلكتروني**: غير منفذ ولا يتطلب تكلفة الآن.
- **صرف مستحقات المطاعم**: يعمل يدوياً من تبويب المالية (لا تحويل بنكي آلي).
- **قواعد Firestore/Storage لم تُختبر بمحاكي** (لا Java في بيئة التنفيذ) — يلزم اختبار E2E بعد النشر.
- **إشعارات Push** تحتاج VAPID وService Worker على HTTPS.
- **إعادة الطلب/المفضلة/العناوين** من Sprint 4 لم تُنفَّذ بعد.

## 6. التكلفة
لا خدمات مدفوعة جديدة: لا خرائط، لا SMS، لا WhatsApp Business API، لا بوابة دفع، لا Billing. كل ما أُضيف يعمل ضمن Firebase الحالي وروابط `wa.me`/`tel:` المجانية.

## 7. التحقق
`tsc` ✅ · `lint` ✅ · `vitest 17/17` ✅ · بناء Next 24/24 ✅ · بناء الدوال ✅. لم يُشغَّل E2E على مشروع Firebase حقيقي.
