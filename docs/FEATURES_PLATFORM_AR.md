# خصائص المنصة الجديدة — التوثيق التقني

> آخر تحديث: 2026-12-29 · الفروع: `arena/17ccacd5-delivery-app` · لم يُنشر (deploy) ضمن هذه الدفعة.
> الملفات المرجعية: `functions/src/features.ts` (الخادم)، `src/lib/features.ts` و`src/lib/rewards.ts` (الواجهة)،
> `firestore.rules`، `firestore.indexes.json`، `src/types/database.ts`.

---

## 1) مصدر الحقيقة: `platformSettings/features`

مستند واحد يحمل كل إعدادات الميزات. الافتراضيات في `DEFAULT_FEATURES` (الخادم) و`DEFAULT_FEATURE_SETTINGS` (الواجهة) — متطابقتان.

| القسم | أهم الحقول |
| --- | --- |
| `rewards` | enabled, programName, programDescription, pointsPerCurrency, minOrderForPoints, firstOrderBonus, streakCount, streakBonus, streakWindowDays, campaignStart/End, pointsExpiryDays, minRedeemPoints, pointValue, maxRedeemPointsPerOrder, maxRedeemPercentOfOrder, eligibleRestaurantIds, excludedRestaurantIds, eligibleOrderTypes, allowPickupEarn, allowCouponEarn, allowStackWithPromos, campaigns[] |
| `pickup` | enabled, enabledRestaurantIds, disabledRestaurantIds, fee, minOrder, defaultPrepMinutes, allowScheduled, pausedUntil |
| `search` | enabled, enabledFilters[], enabledSorts[], suggestionsEnabled, recentSearchesSize, featuredRestaurantIds[] |
| `ratings` | restaurantEnabled, driverEnabled, restaurantSubScores[], driverSubScores[], allowReport, autoHideAfterReports |
| `tips` | enabled, suggestedAmounts[], allowCustom, minAmount, maxAmount, timing |
| `chat` | enabled |

**الوصول:** القراءة للجميع عبر دالة `getPublicFeatures` (تُرجع حقولاً عامة فقط بلا استثناءات إدارية حساسة)، والكتابة عبر `updateFeatureSettings` (إدارة كاملة + تحقق + سجل تدقيق). القواعد تسمح بقراءة المستند للإدارة/المالية فقط.

---

## 2) مجموعات Firestore الجديدة

| المجموعة | المعرّف | الحقول الأساسية | من يكتب |
| --- | --- | --- | --- |
| `pointsLedger` | `earn_{orderId}` / `redeem_{orderId}` / `expire_{entryId}` / auto | userId, orderId, type (EARN/REDEEM/BONUS/EXPIRE/ADJUSTMENT), points, discount, balanceBefore/After, reason, breakdown, expiresAt, expired, idempotencyKey | الدوال فقط |
| `rewardAccounts` | `{uid}` | userId, pointsBalance, lifetimeEarned, lifetimeRedeemed, lastEarnAt | الدوال فقط |
| `tips` | `{orderId}` | orderId, courierId, userId, declaredAmount, status (declared/confirmed/cancelled/disputed), confirmedAmount, confirmedBy/At | الدوال فقط |
| `driverRatings` | `{orderId}` | courierId, userId, stars, scores{}, comment, hidden, reports | الدوال فقط |
| `ratingReports` | auto | ratingId, targetType, reason, reportedBy | الدوال فقط |
| `adminAuditLog` | auto | actor, action, target, details, createdAt | الدوال فقط |
| `orders/{orderId}/messages` | auto | senderId, senderRole, text, createdAt | الدوال فقط (`sendOrderMessage`) |

**حقول جديدة على مستندات قائمة (لا حذف، لا إعادة تسمية):**
- `orders`: `fulfillmentMode`, `pickupFee`, `pickupAddress`, `pickupPhone`, `pickupPrepMinutes`, `pickupProof`, `pointsUsed`, `pointsDiscount`, `pointsAwarded`, `tip{declared,confirmed,status,method,includeInRevenue}`, `driverRatedAt`, `lastMessageAt`, `lastMessagePreview`, `chatReadBy`.
- `ratings`: `targetType`, `scores{}`, `courierId`, `hidden`, `reports`, `moderatedBy/At`, `moderationReason`.
- `users`: `points`, `driverRating`, `driverRatingCount`.
- `restaurants`: `phone`, `pickupEnabled`, `keywords[]`, `priceLevel`.
- `dishes`: `keywords[]`.

الحقول القديمة كلها باقية: أي طلب قديم بلا `fulfillmentMode` يُعامل كتوصيل.

---

## 3) دوال Cloud Functions الجديدة (12)

| الدالة | الصلاحية | الوظيفة |
| --- | --- | --- |
| `getPublicFeatures` | عامة | الإعدادات العامة لإخفاء الميزات المعطّلة |
| `updateFeatureSettings` | admin/super_admin | دمج آمن + تحقق + تدقيق |
| `getRewardsOverview` | مستخدم | الرصيد + السجل + التقدم + الحملات |
| `adjustUserPoints` | finance/admin | تسوية يدوية بسبب إلزامي + تدقيق |
| `getRewardsAdminStats` | finance/admin | إحصاءات الدفتر وأعلى الأرصدة |
| `expireRewardPoints` | مجدول يومي 03:30 (Asia/Hebron) | انتهاء صلاحية النقاط بدفعات 150 |
| `confirmPickupOrder` | صاحب الطلب/إدارة | إغلاق طلب الاستلام + المالية + النقاط |
| `rateOrderDetailed` | صاحب طلب مُسلَّم | تقييم مطعم/مندوب + بنود فرعية + متوسطات |
| `reportRating` | مستخدم | الإبلاغ عن تقييم |
| `moderateRating` | admin/super_admin | إخفاء/إظهار بسبب + تدقيق |
| `confirmTip` | مندوب الطلب/إدارة | تأكيد استلام الإكرامية نقداً |
| `getTipsStats` | finance/admin | إحصاءات الإكراميات 30 يوماً |
| `sendOrderMessage` | مشاركو الطلب | رسالة محصورة بالطلب + حدّ معدّل + إشعار |
| `markOrderChatRead` | مشاركو الطلب | تسجيل قراءة المحادثة |

> ملاحظة: `getTipsStats` و`getRewardsAdminStats` و`moderateRating` وغيرها لا تمس الدفتر المالي. `rateOrder` القديم باقٍ للتوافق.

**تعديلات على دوال قائمة:**
- `placeOrder`: يقبل `fulfillmentMode` (توصيل/استلام)، `pointsToRedeem`، `tipAmount`. تخطّي المنطقة/العنوان للمطعم في وضع الاستلام، وحساب رسم الاستلام وحدّه الأدنى من الإعدادات، وخصم النقاط داخل المعاملة، وتسجيل الإكرامية كإقرار فقط.
- `updateOrderStatus`: يمنع إسناد مندوب لطلب استلام، ويمنع `Delivered` لطلب الاستلام (يُغلق عبر `confirmPickupOrder`)، ويمنح النقاط عند التسليم الفعلي فقط (idempotent)، ويستخدم رسالة «جاهز للاستلام» لطلبات الاستلام ولا ينشئ بطاقة مندوب لها.
- `getRestaurantRatings`: يضيف `summary` (متوسط + عدد + توزيع النجوم + متوسطات البنود) ويستثني التقييمات المخفية.

---

## 4) قواعد Firestore المضافة

| المسار | قراءة | كتابة |
| --- | --- | --- |
| `ratings/{id}` | الإدارة + صاحب التقييم | ممنوعة |
| `driverRatings/{id}` | الإدارة + صاحب التقييم | ممنوعة |
| `ratingReports/{id}` | الإدارة | ممنوعة |
| `pointsLedger/{id}` | المالية/الإدارة + صاحب النقاط | ممنوعة |
| `rewardAccounts/{uid}` | المالية/الإدارة + صاحب الحساب | ممنوعة |
| `tips/{orderId}` | المالية/الإدارة + العميل + المندوب | ممنوعة |
| `adminAuditLog/{id}` | الإدارة | ممنوعة |
| `orders/{id}/messages/{msgId}` | مشاركو الطلب (userId/courierId/إدارة المطعم/الإدارة) | ممنوعة |

---

## 5) الفهارس الجديدة (11)

`pointsLedger(userId, createdAt↓)`، `pointsLedger(type, expired, expiresAt)`، `rewardAccounts(pointsBalance↓)`،
`tips(createdAt↓)`، `tips(courierId, createdAt↓)`، `driverRatings(courierId, createdAt↓)`،
`driverRatings(restaurantId, createdAt↓)`، `ratings(restaurantId, hidden, createdAt↓)`،
`driverRatings(courierId, hidden, createdAt↓)`،
`orders(restaurantId, fulfillmentMode, status, createdAt↓)`، `orders(userId, fulfillmentMode, createdAt↓)`.
المجموع الآن 37 فهرساً في `firestore.indexes.json`.

---

## 6) الواجهة (صفحات ومكوّنات)

| المسار | الوصف |
| --- | --- |
| `/rewards` | صفحة نقاط العميل: الرصيد، التقدم، الحملات، السجل، حالات تحميل/خطأ/تعطيل |
| `/search` | بحث متقدم: تطبيع عربي، اقتراحات، سجل محلي، فلاتر، ترتيب |
| `/cart` | مفتاح توصيل/استلام + بطاقة استلام + استبدال نقاط + إكرامية + صفوف إجمالي محدّثة |
| `/order-tracking` | دورة حياة الاستلام، زر «أكدت الاستلام»، محادثة الطلب، تقييم مفصّل للمطعم والمندوب |
| `/vendor` | شارة «استلام من المطعم»، زر «جاهز للاستلام»، محادثة الطلب |
| `/driver` | تأكيد الإكراميات النقدية، محادثة العميل |
| `/restaurant/[id]` | ملخص التقييمات: متوسط + توزيع نجوم + متوسطات البنود |
| `/admin` | تبويبات جديدة: خصائص المنصة، المكافآت، الاستلام والإكراميات، مراجعة التقييمات |

**مكوّنات جديدة:** `components/cart/{FulfillmentToggle,PointsRedeemer,TipSelector,PickupInfo}`،
`components/reviews/DetailedRatingDialog`، `components/chat/OrderChat`،
`components/admin/{FeaturesTab,RewardsTab,ReviewsTab,PickupTipsTab}`.

**مكتبات:** `lib/features.ts` (إعدادات + هوك + سقوف)، `lib/rewards.ts` (كل الدوال)، `lib/search.ts` (تطبيع/بحث/فلاتر/ترتيب/سجل).

---

## 7) مبادئ التنفيذ (غير قابلة للتفاوض)

1. كل مبلغ/رصيد/نقاط/سقف يُحسب على الخادم داخل معاملة. الواجهة تعرض تقديراً فقط.
2. منع التكرار بمعرّفات حتمية (`earn_{orderId}`, `redeem_{orderId}`, `expire_{entryId}`).
3. النقاط تُمنح فقط بعد اكتمال الطلب فعلياً (تسليم مندوب أو تأكيد استلام).
4. الإكرامية لا تدخل `financials` ولا `ledger` ولا محافظ المستحقات (`includeInRevenue: false`).
5. كل تغيير إداري حساس يُسجَّل في `adminAuditLog` مع سبب.
6. تعطيل ميزة من الإدارة يخفيها من الواجهة (لا أزرار معطّلة)، والخادم يرفضها أيضاً.
7. لا خدمات مدفوعة: لا بوابات دفع، لا خرائط، لا بحث مدفوع، لا محادثة خارجية.
