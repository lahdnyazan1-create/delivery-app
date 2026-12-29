# سجل النشر — 2025-12-29

المشروع: `zest-delivery-97e51` · المنطقة: `europe-west1` · البيئة: `KEY2` · المُشغِّل: GitHub Actions `Deploy to Firebase`.

## ما نُشر

| العنصر | الحالة | التشغيل |
| --- | --- | --- |
| Firestore Rules + Indexes + Storage Rules | ✅ نجح | `52613015908` |
| Cloud Functions (42 دالة) | ✅ نجحت كلها (على مجموعات) | `52605104023` … `52612626342` |
| Hosting (`oauth-site`) | ✅ نجح | `52613125896` |

> ملاحظة: أول محاولة نشر كاملة (`52601252220`) فشلت لأن Firestore يرفض فهرسين أحاديّي الحقل — أُصلح في PR #9. ثم فشل نشر الدوال المتعدد بسبب حصة Cloud Run.

## العقبات التي واجهت النشر (ومعالجتها)

1. **فهرس غير ضروري:** `HTTP 400 — this index is not necessary, configure using single field index controls` على `rewardAccounts.pointsBalance` و`tips.createdAt`. الحل: حذفهما من `firestore.indexes.json` (الفهارس الأحادية تُدار تلقائياً).
2. **فهرس مفقود:** استعلام السلسلة في `prepareOrderPoints`/`getRewardsOverview` يحتاج `orders(userId, status, deliveredAt DESC)` — أُضيف في PR #8.
3. **حصة Cloud Run:** `Could not create or update Cloud Run service …, Container Healthcheck failed. Quota exceeded for total allowable CPU per project per region (europe-west1)`. الحل العملي: نشر الدوال على **مجموعات صغيرة (3 دوال)** مع إعادة محاولة فردية؛ الحصة تتحرّر تدريجياً.
4. **خدمة عالقة:** `markOrderChatRead` رفضت التحديث حتى بعد الحذف؛ نجحت في محاولة لاحقة بعد تحرّر الحصة.

## إضافات على وركفلو النشر

- `functions_only`: نشر دوال محددة (`fnA,fnB`) — للتشخيص والنشر التدريجي.
- `functions_delete`: حذف دوال عالقة قبل إعادة إنشائها.
- ملخّص فشل النشر يُكتب في `GITHUB_STEP_SUMMARY` لأن تنزيل سجلات التشغيل محجوب في بيئة الوكيل.

## ما يحتاج انتباهك بعد النشر

1. **كل ميزات الدفعات معطّلة افتراضياً** (نقاط/استلام/إكراميات/محادثة/تقييم مندوب). فعّلها من «خصائص المنصة» بعد تأكيد اقتصاديات النقاط.
2. **حصة Cloud Run CPU في europe-west1 قاربت الحد**: أي دالة **جديدة** مستقبلاً قد تفشل عند الإنشاء. اطلب زيادة حصة `Total allowable CPU` من Google Cloud Console (أو نظّف خدمات Cloud Run المهجورة) قبل إضافة دوال جديدة.
3. **سياسة TTL** على مجموعة `rateLimits` (حقل `expireAt`) غير مهيّأة — تُنفَّذ بأمر `firebase firestore fields ttl update`.
