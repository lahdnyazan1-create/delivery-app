# تقرير الإصلاحات المنفَّذة — دُغْري (Daghri)

**التاريخ:** 26 ديسمبر 2026  
**الفرع:** `arena/08908043-delivery-app`  
**المرجع:** `PROJECT_AUDIT_REPORT.md` (تقرير ما قبل الإصلاح)

## 1. الملخّص التنفيذي

نُفِّذت إصلاحات P0 وP1 وجزء كبير من P2 مباشرةً في الكود. النتيجة الآلية:

| الفحص | النتيجة |
|---|---|
| `npx tsc --noEmit` | ✅ نجح |
| `npm run build --prefix functions` | ✅ نجح |
| `npm run lint` | ✅ بلا تحذيرات/أخطاء |
| `npm test` | ✅ 17/17 |
| `npm run build` (Next.js 15.5.31) | ✅ 24/24 صفحة |
| `npm audit --omit=dev` (الجذر) | ✅ 0 ثغرات |
| `npm audit --omit=dev` (functions) | ✅ 0 ثغرات |

> **تنبيه صدق:** هذه فحوص بناء/أنواع/اختبارات وحدات. لم يُشغَّل المشروع على
> مشروع Firebase حقيقي، ولم تُشغَّل محاكيات Firestore/Storage (لا يوجد Java في
> بيئة التنفيذ). يلزم اختبار E2E يدوي قبل الإطلاق.

## 2. إصلاحات P0

- **P0-01:** `updateDriverWallet` تستخدم `merge` مع `increment` بدل قراءة بعد
  كتابة داخل Transaction؛ وأُضيف `ledger/{orderId}` عند التسليم.
- **P0-02:** قاعدة تحديث `users` تستخدم `get('referralCode', null)`.
- **P0-03:** فهرس `ratings` المركّب في `firestore.indexes.json`.
- **P0-04:** متغيرات Firebase في CI، خطوة typecheck، واستبدال `next/font/google`
  بخطوط Fontsource محلية.
- **P0-05:** ترقية Next.js 15.5.31 + React 19.3.1، firebase 13.5.1،
  firebase-admin 13.10.0، firebase-functions 7.4.1، مع overrides آمنة.
- **P0-06:** حدّ معدّل داخل الدوال، وتهيئة App Check عند وجود مفتاح reCAPTCHA.

## 3. إصلاحات P1

| # | الإصلاح |
|---|---|
| P1-01 | المطعم يستطيع رفض/إلغاء الطلب بعد التحقق من `ownerId` |
| P1-02 | تسجيل SW الإشعارات وتمريره إلى `getToken`، وربط مستمع المقدمة |
| P1-03 | لا اختيار تلقائي لمنطقة؛ دعم `zone.restaurantIds` و`minOrder` |
| P1-04 | جلب أطباق المطعم باستعلام مستقل، وحدود قابلة للضبط، وحد 500 طلب |
| P1-05 | مفتاح Idempotency ثابت + إعادة الطلب الأصلي + `expireAt` |
| P1-06 | تطبيع كود الخصم، سقف 100%، `expiresAt`، تحرير الكود عند الإلغاء |
| P1-07 | استعادة كلمة السر، تأكيد البريد، حذف الحساب |
| P1-08 | قراءة `users` لصاحبها/الأدمن، نسخ هاتف المندوب للطلب، `ratings` للأدمن |
| P1-09 | فصل `create/update` عن `delete` في Storage وسماح مالك المطعم |
| P1-10 | دفتر `ledger` + سجل `settlements`، وصافي إيراد المطعم |
| P1-11 | قبول الدعوة لا يقفز بحالة المطبخ؛ منع أكثر من توصيل متزامن |
| P1-12 | `await` لإشعارات Push، حذف التوكنات الدائمة فقط، إشعار المطعم |
| P1-13 | تحديث سياسة الخصوصية والشروط لتطابق التطبيق |

## 4. إصلاحات P2

- SEO: السماح بـ`/restaurant`، canonical، Open Graph/Twitter.
- CSP أقوى في الإنتاج، `Permissions-Policy`، تقييد نطاقات الصور.
- وصولية: رابط تخطي المحتوى، مؤشر تركيز، `prefers-reduced-motion`.
- حذف `bundle-code.txt` (75MB) و`project_context.txt` من التتبّع، وإصلاح
  `.gitignore`.
- توثيق المراقبة/النسخ الاحتياطي/TTL/App Check في `README.md`.
- ترجمة أخطاء الشبكة/الجلسة بدل رسائل Firebase الخام.

## 5. خطوات إلزامية قبل/بعد النشر

1. `firebase deploy --only firestore:rules,firestore:indexes,storage`.
2. تفعيل TTL على `idempotencyKeys.expireAt` (24 ساعة).
3. تسجيل App Check ووضع `NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY` ثم Enforcement.
4. ضبط `NEXT_PUBLIC_FCM_VAPID_KEY` في بيئة النشر.
5. اختبار E2E: تسجيل → طلب كاش → قبول مطعم → استلام مندوب → تسليم → تقييم →
   إشعار خلفي مغلق.
6. ضبط `zones/{id}.restaurantIds` و`minOrder` إن رغبت (بلا واجهة أدمن بعد).

## 6. مخاطر متبقية

- القواعد لم تُختبر آلياً (لا محاكي) — راجعها بعد النشر.
- App Check غير مفروض حتى تسجيله؛ الحماية الحالية حد المعدّل.
- لا SLA/إلغاء تلقائي للطلبات المعلّقة، ولا إثبات تسليم، ولا تتبع حي.
- 6 ثغرات بيئة تطوير في الجذر (ESLint 8/Vitest)؛ حزمة الإنتاج 0.
- حجم الحزمة ارتفع مع Firebase 13/React 19 (~380KB أول تحميل لبعض الصفحات).
- رفع صور المطعم من لوحة المطعم غير مبني كواجهة رغم دعم القواعد.
