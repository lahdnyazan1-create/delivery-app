# مراجعة وإصلاح ما بعد التنفيذ (الدفعات A–F)

> الفرع: `arena/17ccacd5-delivery-app` · تاريخ المراجعة: 2025-12-29
> نطاق العمل: **مراجعة وإصلاح فقط** — لا ميزات جديدة، **ولا نشر**، ولا تعديل على إعدادات Firebase الإنتاجية، ولا دمج.
> كل ما ورد هنا قابل للتحقق من الكود في هذا الفرع مع رقم الملف والسطر.

---

## 1) أخطاء وجدتها فعلياً في الكود (وكيف أُثبتت)

| # | الخطأ | الدليل قبل الإصلاح | الأثر |
| --- | --- | --- | --- |
| 1 | مكافأة أول طلب مبنية على `deliveredCount - 1` دون إثبات أن استعلام العدّ يشمل الطلب الجاري | `computeOrderPoints` القديمة في `functions/src/features.ts` | خطر منح/حجب المكافأة مرتين أو أبداً، وسلوك غير قابل للإثبات |
| 2 | «السلسلة» لم تكن متتالية: `delivered % streakCount` (عدّاد كلي) | نفس الملف | مكافأة تُمنح بلا سلسلة حقيقية = التزام مالي غير مبرَّر |
| 3 | `allowStackWithPromos` وُجد في الإعدادات بلا أي أثر حسابي | `activeCampaignMultiplier` + بناء المكافآت | إعداد في لوحة الإدارة يوهم بتحكم غير موجود |
| 4 | `referralBonus` في الافتراضيات بلا أي تنفيذ خادمي | `DEFAULT_FEATURES` القديمة | التزام معلن بلا نظام إحالة للعميل |
| 5 | النقاط المستبدلة لا تُرجَع عند الإلغاء/الرفض | `updateOrderStatus` (مسار Cancelled) | خسارة رصيد العميل عند إلغاء الطلب |
| 6 | نقاط الطلب تُمنح داخل معاملة فيها قراءات بعد كتابات (Firestore يرفضها) | أُصلح سابقاً في `fix(points)`، وأُكمل هنا بفصل كامل | فشل متقطع لمنح النقاط |
| 7 | نسبة عمولة طلب الاستلام تُقرأ من مستند الطلب فقط ⇒ 0% | `confirmPickupOrder` قبل الإصلاح | المطعم يستلم كامل المبلغ بلا عمولة |
| 8 | طلب الاستلام لا يُغلق حجز كود الخصم كـ«مستهلك» | `confirmPickupOrder` (لا استدعاء لـ`finalizePromoRedemption`) | عدّادات الكود تبقى `reserved` للأبد ⇒ تقارير خاطئة |
| 9 | حدّ المحادثة في الذاكرة فقط (لكل نسخة Function) | `rateLimit` في `features.ts` | حدّ غير عالمي؛ سبام موزّع يمرّ |
| 10 | المحادثة لا تُغلق عند `Delivered` (فقط إلغاء/رفض) | `CHAT_CLOSED_STATUSES` | رسائل بعد انتهاء الطلب |
| 11 | `markOrderChatRead` لم تكن تسمح لموظف المطعم (staff) وكانت تتجاوز `chat.enabled` | `features.ts` | تعارض حالة المحادثة بين الأدوار |
| 12 | الميزات الجديدة (نقاط/استلام/إكراميات/محادثة/تقييم مندوب) **مفعّلة افتراضياً** قبل موافقة الإدارة | `DEFAULT_FEATURES` + `DEFAULT_FEATURE_SETTINGS` + `FeaturesTab` | مخالفة صريحة لقاعدة «لا تفعيل بلا موافقة» |
| 13 | الواجهة عند فشل تحميل الإعدادات كانت تفعّل الافتراضيات بدل الإغلاق | `src/lib/features.ts` (`catch` يعيد الافتراضيات) | ميزة قد تعمل بالواجهة رغم تعطيلها |
| 14 | حفظ إعدادات الميزات يرسل الكائن كاملاً ويكتب المستند كاملاً | `FeaturesTab.save` + `updateFeatureSettings` (`merge:false`) | حفظ إعداد واحد يمحو تعديلات مدير آخر |
| 15 | الكتابة المباشرة على `platformSettings` مسموحة لـ`isAdmin()` من المتصفح | `firestore.rules` | تجاوز التحقق والتدقيق في `features`/`finance` |
| 16 | `confirmTip` بلا بوابة `tips.enabled`، وتقبل مبلغاً أكبر من المُعلن، وتعيد كتابة `createdAt` | `confirmTip` | إكرامية مفعّلة/مضخّمة/سجل زمني خاطئ |
| 17 | تقييم المطعم القديم (`rateOrder` في `index.ts`) يتجاوز إعدادات الميزات | `index.ts` | تعطيل التقييم من الإدارة لا يمنع الخادم |
| 18 | استبدال تقييم مخفي يزيد `ratingCount` ومتوسط المطعم/المندوب | `rateOrderDetailed` | تضخيم تقييمات |
| 19 | تكرار منطق حرج في ملفين: `rateLimit`/`assertDurableRateLimit` و`finalizePromoRedemption`/`promoCounterPatch` | `index.ts` + `features.ts` | نسختان تتباعدان بالتعديلات |
| 20 | التقرير السابق ذكر «المحادثة مفعّلة افتراضياً» و«34 اختباراً» كأنها نهائية | `docs/EXECUTION_REPORT_AR.md` | ادعاء يكذّبه الكود/الواقع |

---

## 2) الملفات التي تغيّرت في هذه المراجعة

### جديدة (6)
| الملف | الدور |
| --- | --- |
| `functions/src/pointsLogic.ts` | محرّك نقاط **نقي** (بلا Firebase): مكافأة أول طلب مرة واحدة، سلسلة متتالية حقيقية، فصل `allowCouponEarn` عن `allowStackWithPromos` |
| `functions/src/featureDefaults.ts` | المصدر الوحيد للافتراضيات (v2) على الخادم |
| `src/lib/featureDefaults.ts` | نسخة مطابقة حرفياً للواجهة (مقارَنة باختبار) |
| `functions/src/rateLimit.ts` | `assertRateLimit` (ذاكرة، طبقة أولى) + `assertDurableRateLimit` و`bumpResourceCounter` (موزّعة في Firestore) |
| `functions/src/promo.ts` | `promoCounterPatch` + `finalizePromoRedemption` (idempotent) |
| `src/lib/featureDefaults.test.ts`، `src/lib/pointsLogic.test.ts` | 23 اختباراً جديداً يحمي ما سبق |

### معدّلة (11)
`functions/src/features.ts` · `functions/src/index.ts` · `firestore.rules` · `src/lib/features.ts` ·
`src/components/admin/FeaturesTab.tsx` · `src/components/chat/OrderChat.tsx` ·
`src/app/driver/page.tsx` · `src/app/order-tracking/page.tsx` · `src/app/vendor/page.tsx` ·
`src/app/rewards/page.tsx` · `src/lib/rewards.ts` · `src/lib/search.test.ts` · `functions/package-lock.json`

---

## 3) الإصلاحات المنفَّذة (مع إثبات Wiring)

### أ) النقاط والمكافآت
- **أول طلب مرة واحدة**: تُمنح فقط إذا `priorDeliveredCount === 0` **و** لا توجد علامة `pointsLedger/first_{uid}`، والعلامة تُكتب في نفس المعاملة (`functions/src/pointsLogic.ts:138`، `functions/src/features.ts:136`). لا يوجد أي `-1`؛ الاستعلام `status == "Delivered"` لا يشمل الطلب الجاري لأنه ليس Delivered بعد.
- **سلسلة حقيقية**: `streakLength()` يحسب الطلبات المتتالية داخل `streakWindowDays` (`pointsLogic.ts:114`)، والمكافأة تُمنح عند الوصول للهدف ومضاعفاته، و`progress` في `getRewardsOverview` صار يعرض `currentStreak` الفعلي.
- **`allowStackWithPromos` له أثر**: مع كوبون و`allowCouponEarn=true` ⇒ النقاط الأساسية تُمنح، والمكافآت تُمنع إن كان `allowStackWithPromos=false` (`pointsLogic.ts` — اختبارات `pointsLogic.test.ts` تغطي الحالتين).
- **`referralBonus` حُذف** من الافتراضيات نهائياً — لم يبقَ إعداد بلا تنفيذ (اختبار `featureDefaults.test.ts` يفشل لو عاد).
- **إرجاع النقاط عند الإلغاء/الرفض**: `prepareRedeemRefund` تقرأ ثم `applyPreparedPointWrites` تكتب، بمعرّف `pointsLedger/refund_{orderId}` (idempotent) في `updateOrderStatus` (`index.ts:1820`).
- **انتهاء الصلاحية**: مهمة `expireRewardPoints` لا تعيد خصم قيد انتهى (`expired` flag + معاملة واحدة لكل قيد) — لا حركات مكرّرة.

### ب) توحيد الإعدادات
- مصدر افتراضيات واحد (خادم + واجهة + لوحة إدارة) ومقارن حرفياً باختبار.
- الميزات الجديدة **معطّلة افتراضياً**: `rewards=false`, `pickup=false`, `tips=false`, `chat=false`, `ratings.driverEnabled=false`؛ ويبقى `search` و`ratings.restaurantEnabled` مفعّلين (موجودان قبل الدفعات).
- **إغلاق عند الفشل**: `loadFeatures` في الواجهة يبدأ من `DISABLED_FEATURE_SETTINGS`، ولا يقبل النسخة المحفوظة إلا إن كانت من استجابة خادم أحدث من 7 أيام (`src/lib/features.ts`).
- **الحفظ دمج فقط**: `FeaturesTab` يرسل `dirty` فقط، و`updateFeatureSettings` يقرأ داخل معاملة ويدمج على المستند المخزّن ثم يكتب `merge: true` مع تحقق مركزي (`validateFeatures`) وسجل تدقيق.
- **التعطيل يمنع الخادم**: `placeOrder` (استلام)، `confirmTip`، `rateOrderDetailed`، `rateOrder` القديم، `sendOrderMessage`/`markOrderChatRead` — كلها تتحقق من الإعدادات قبل أي عمل.
- **قواعد Firestore**: `platformSettings` صار `allow write: if false` (كل التعديلات عبر الدوال)، وإعدادات الميزات تُقرأ في الواجهة عبر `getPublicFeatures` أو لمستخدم مالي/إداري.

### ج) حماية المحادثة
- حدّ **موزّع** في Firestore لكل مرسل: `assertDurableRateLimit(uid, "chatMessage", perMinute, 60s)`، وسقف لكل طلب `bumpResourceCounter("chatOrder_{id}", maxPerOrder, 24h)` (`features.ts:1118-1119`).
- الحدود **من إعدادات الإدارة**: `messagesPerMinute` (1-60)، `maxMessageLength` (50-2000)، `maxPerOrder` (1-500) — تظهر في `FeaturesTab` وتُمرَّر للعميل عبر `getPublicFeatures` وتُفرض على الخادم.
- **عضوية المشاركين**: العميل = `order.userId`، المندوب = `order.courierId`، المطعم = `restaurants/{id}.ownerId`، الموظف = `users/{uid}.restaurantId === order.restaurantId`، الإدارة = دور إداري. مطعم آخر لا يمرّ (فحص صريح بالمعرّف، والقراءة أصلاً محكومة بالقواعد).
- **إغلاق المحادثة**: `Cancelled | Rejected | Delivered` (+ أي حالة غير معروفة تُرفض).
- **بلا خدمة خارجية**: Firestore فقط، والكتابة من الخادم (`allow write: if false` على `orders/{id}/messages`).

### د) الاستلام والتقييمات والإكراميات
- طلب الاستلام: لا مندوب (`Assigned` مرفوض، `index.ts:1355`)، لا تسليم من مندوب (`index.ts:1489`)، `deliveryFee=0` و`courierEarning=0` في `financials`، ولا نقاط قبل `Delivered`.
- العمولة تُحلَّل بترتيب صريح: نسبة الطلب → `restaurantSettings.commissionPercent` → حقل المطعم → النسبة العامة في `platformSettings/finance` → صفر (`resolveCommissionPercent`، `features.ts:721`).
- التقييم: يشترط `Delivered` + ملكية الطلب + وجود مندوب مرتبط (وليس pickup) + منع التكرار، ولا يزيد المتوسط عند استبدال تقييم مخفي.
- الإكرامية: `tips/{orderId}` + `orders/{id}.tip` فقط، **لا تدخل** `financials` ولا `ledger` ولا محافظ المنصة/المندوب ولا العمولة؛ ولا تُسجَّل كمحصّلة قبل تأكيد المندوب؛ ولا يمكن تأكيد أكثر من المُعلن.

---

## 4) ما لم يكتمل (بصراحة)

| العنصر | الحالة | لماذا |
| --- | --- | --- |
| مكافأة إحالة العميل | **محذوفة** من الافتراضيات | لا يوجد نظام إحالة للعميل؛ نظام الموجود إحالة مناديب. تحتاج تصميم مستقل (أهلية + منع تكرار) قبل إعادتها |
| سياسة TTL على `rateLimits` | **غير مهيّأة** | تحتاج أمر `firebase firestore fields ttl update` على المشروع (يحتاج وصولاً/نشراً)؛ حالياً المستندات تُستهلك منطقياً لكنها تتراكم |
| سياسة احتفاظ برسائل المحادثة | **غير منفَّذة** | تحتاج قرار تجاري + مهمة حذف مجدولة؛ التكلفة الحالية مهملة لكنها تنمو مع الاستخدام |
| توحيد `rateOrder` القديم مع `rateOrderDetailed` | **مُقيَّد فقط** | أضفت بوابة الإعدادات؛ الحذف النهائي يحتاج التأكد من عدم استخدام واجهة قديمة له |
| اقتصاديات النقاط | **بانتظار قرارك** | 0.01 ₪/نقطة، 100 حد أدنى، سقف 50%، صلاحية 180 يوماً، سلسلة 5 طلبات/7 أيام |
| الإكراميات | **معطّلة افتراضياً** | تحتاج موافقتك (وكان سؤالي عن «مبلغ مخصص» بلا جواب) |
| النشر | **لم يُنفَّذ** | بلا موافقة، وبلا وصول Google API من هذه البيئة |
| اختبار المحاكي/القواعد | **لم يُشغَّل** | لا محاكي Firebase ولا مشروع إنتاج في هذه البيئة؛ التحقق النهائي عند النشر |

---

## 5) التكاليف: ما يحتاج Billing فعلاً وما هو ضمن الحصة

| البند | يحتاج Billing؟ | الشرط/الحصة | بعد تجاوز الحصة |
| --- | --- | --- | --- |
| نشر Cloud Functions (v2) | **نعم** | يجب وجود حساب فوترة + خطة Blaze (حتى لو الاستخدام ضمن الحصة) | 2 مليون استدعاء/شهر مجاناً، ثم ≈0.40 USD/مليون |
| Cloud Scheduler (انتهاء النقاط + المهام المجدولة) | **نعم** (نفس شرط Blaze) | 3 مهام مجاناً/شهر | ≈0.10 USD/مهمة/شهر |
| Firestore قراءات/كتابات | **نعم للتفعيل** (Blaze) لكن الاستخدام مجاني ضمن الحصة | 50 ألف قراءة + 20 ألف كتابة/يوم، 1 GiB تخزين | 0.03/100 ألف قراءة، 0.09/100 ألف كتابة |
| محادثة الطلب | لا خدمة مدفوعة | ≈ كتابة+قراءة لكل رسالة + قراءة نموذجية عند فتح الشاشة | ≈0.00004 USD/طلب ≈0.52 USD لـ10 آلاف طلب شهرياً |
| دفتر النقاط | تدخل ضمن Firestore أعلاه | كتابة/قراءة واحدة لكل طلب | ضمن الحصة للمراحل المبكرة |
| البحث | **مجاني تماماً** | محلي في المتصفح، لا API | صفر |
| التقييمات/الإكراميات | تدخل ضمن Firestore أعلاه | مستند واحد لكل تقييم/إكرامية | صفر إضافي |
| خدمات خارجية (دفع/خرائط/محادثة SaaS) | **لا** | غير مستخدمة | — |

> لا أصف أي ميزة بأنها «مجانية» بلا شرط: كل ما فوق يعتمد على خطة Blaze وحصص Firestore اليومية.

---

## 6) إثبات الاكتمال (UI ↔ الخادم ↔ قاعدة البيانات ↔ القواعد)

| الميزة | الواجهة | الخادم | البيانات | القواعد |
| --- | --- | --- | --- | --- |
| النقاط/الاستبدال | `PointsRedeemer`, `app/rewards` | `redeemPointsTx`, `prepareOrderPoints`, `getRewardsOverview` | `pointsLedger`, `rewardAccounts` | قراءة للمالك/المالية، `write:false` |
| الاستلام | `cart`, `order-tracking` (تأكيد الاستلام) | `placeOrder` (بوابة pickup), `confirmPickupOrder` | `orders.fulfillmentMode/pickupFee`, `financials` | `orders` write فقط عبر الدوال |
| التقييمات | `DetailedRatingDialog`, `ReviewsTab` | `rateOrderDetailed`, `moderateRating` | `ratings`, `driverRatings`, `ratingReports` | قراءة المالك/الإدارة، `write:false` |
| الإكراميات | checkout + `driver` (تأكيد) + `PickupTipsTab` | `confirmTip`, `getTipsStats` | `tips/{orderId}` | قراءة الأطراف، `write:false` |
| المحادثة | `OrderChat` في 3 لوحات | `sendOrderMessage`, `markOrderChatRead` | `orders/{id}/messages` | قراءة المشاركين، `write:false` |
| إعدادات الميزات | `FeaturesTab` | `updateFeatureSettings` (تحقق + تدقيق), `getPublicFeatures` | `platformSettings/features` | `write:false` من المتصفح |

---

## 7) آخر حالة Git

| البند | القيمة |
| --- | --- |
| الفرع | `arena/17ccacd5-delivery-app` |
| كوميتات هذه المراجعة | `ee17a93` (fix rewards) → `1fcb89e` (fix features) → `9eabded` (tests) → *هذا التقرير* |
| آخر كوميت قبل المراجعة | `3d32d31` |
| الحالة | لم يُدمج، لم يُنشر |
| الفحوص | `tsc` (functions + root) ✅ · `lint` ✅ · `vitest` 56/56 في 6 ملفات ✅ · `next build` 26 صفحة ✅ |
