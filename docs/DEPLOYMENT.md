# النشر والصلاحيات — دليل عملي

## أولاً: ما لا يمكنني فعله من هذه البيئة (بصراحة)

بيئة العمل التي أعمل فيها لها **وصول شبكي محدود**: `github.com`, `codeload.github.com`,
`api.github.com`, `registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org` **فقط**.
`firebase.googleapis.com` و`oauth2.googleapis.com` و`iam.googleapis.com` محجوبة.

النتيجة الحقيقية: **حتى لو أعطيتني مفتاح حساب خدمة، `firebase deploy` سيفشل هنا**
(لا اتصال بـGoogle APIs)، ثم يصبح المفتاح مكشوفاً بلا فائدة. لذلك لا تُرسل أي مفتاح
في الدردشة — لا أنا ولا أي وكيل يحتاج ذلك.

الوصول الحقيقي للنشر يتحقق بإحدى طريقتين:

| الطريقة | من ينفّذ النشر | ما أحتاجه |
| --- | --- | --- |
| **A. GitHub Actions** (موصى بها) | GitHub، بمفتاح مخزّن في Secrets | أن يكون سير العمل على `main` + إضافة السر مرة واحدة منك |
| **B. جهازك/سيرفرك** | أنت (أمر واحد) | `scripts/deploy.sh` — أنا أجهّزه، أنت تشغّله |

## أ) النشر عبر GitHub Actions (بلا مفاتيح في الكود)

### 1. أنشئ حساب خدمة للنشر (مرة واحدة)

```bash
export PROJECT_ID=your-firebase-project

gcloud iam service-accounts create gh-deployer \
  --project "$PROJECT_ID" \
  --display-name "GitHub Actions deployer"

SA="gh-deployer@${PROJECT_ID}.iam.gserviceaccount.com"
```

### 2. امنحه أقل صلاحيات تكفي للنشر

```bash
for ROLE in \
  roles/firebase.admin \
  roles/cloudfunctions.admin \
  roles/iam.serviceAccountUser \
  roles/cloudscheduler.admin \
  roles/firebaserules.admin \
  roles/datastore.indexAdmin \
  roles/serviceusage.serviceUsageConsumer \
  roles/artifactregistry.writer \
  roles/run.admin \
  roles/storage.admin
do
  gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member "serviceAccount:${SA}" --role "$ROLE" --quiet
done
```

> `roles/firebase.admin` واسع. إن أردت تضييقاً أكبر: جرّب النشر بمجموعة الأدوار
> المحددة فقط واحذف `firebase.admin`، وأعد الإضافة إذا فشل `firebase deploy`
> (الدوال من الجيل الثاني تحتاج `run.admin` و`artifactregistry`).

### 3. (الأفضل) Workload Identity Federation بدل مفتاح ثابت

```bash
gcloud iam workload-identity-pools create gh-pool --location=global --project "$PROJECT_ID"
gcloud iam workload-identity-pools providers create-oidc gh-provider \
  --location=global --workload-identity-pool=gh-pool --project "$PROJECT_ID" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --attribute-condition="assertion.repository=='lahdnyazan1-create/delivery-app'"

gcloud iam service-accounts add-iam-policy-binding "$SA" \
  --project "$PROJECT_ID" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/gh-pool/attribute.repository/lahdnyazan1-create/delivery-app"
```

### 4. أضف الأسرار في GitHub (Settings → Secrets and variables → Actions)

| السر | القيمة | إلزامي؟ |
| --- | --- | --- |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/gh-pool/providers/gh-provider` | مع الخيار الموصى به |
| `GCP_SERVICE_ACCOUNT` | `gh-deployer@...iam.gserviceaccount.com` | مع الخيار الموصى به |
| `FIREBASE_SERVICE_ACCOUNT` | محتوى ملف JSON (بديل WIF) | بديل فقط |
| `FIREBASE_PROJECT_ID` | معرّف المشروع | نعم |
| `FIREBASE_TOKEN` | `firebase login:ci` (اختياري) | اختياري |

### 5. شغّل النشر

`.github/workflows/firebase-deploy.yml` يعمل بـ **workflow_dispatch فقط**:
- اختر الهدف (`functions` / `rules` / `indexes` / `storage` / `hosting` / `all`).
- اكتب `DEPLOY` في خانة التأكيد (وإلا الوظيفة تُلغى).
- النشر مرفوض من أي فرع غير `main`.
- البيئة `production` — يمكنك تقييدها بموافقة مراجعين من Settings → Environments.

> مهم: زر التشغيل يظهر فقط إذا كان الملف موجوداً على الفرع الافتراضي. حاليًا هو
> على فرع `arena/08908043-delivery-app` — سيصبح متاحاً بعد دمجه في `main`.

## ب) النشر من جهازك بأمر واحد

```bash
npx firebase-tools login                 # مرة واحدة
FIREBASE_PROJECT_ID=your-project bash scripts/deploy.sh --dry-run   # فحص بلا نشر
FIREBASE_PROJECT_ID=your-project bash scripts/deploy.sh             # نشر كامل
FIREBASE_PROJECT_ID=your-project bash scripts/deploy.sh functions   # دالة فقط
```

السكربت يرفض النشر إذا: الشجرة غير نظيفة، الدوال لا تُبنى، الاختبارات تفشل، أو
الحساب لا يملك صلاحية على المشروع. ويطلب كتابة معرّف المشروع للتأكيد.

## ج) «رؤية كاملة للمشروع» بدون إعطائي مفاتيح

أستطيع أن أفعل الكثير بلا أي صلاحية على مشروعك:

1. **مراجعة الكود كاملاً**: القواعد، الفهارس، الدوال، تدفق البيانات والمال.
2. **مراجعة تصدير Firestore** (JSON) إن أرسلته بعد إخفاء الحقول الشخصية.
3. **تحليل مخرجات أوامر للقراءة فقط** تنفّذها أنت وتلصق نتيجة (بلا أسرار):
   ```bash
   npx firebase-tools functions:list --project "$PROJECT_ID"
   npx firebase-tools firestore:indexes --project "$PROJECT_ID"
   gcloud logging read 'resource.type="cloud_function"' --limit=50 --project "$PROJECT_ID"
   ```
4. **تحسين الأداء/التكلفة** من إحصاءات الاستخدام التي تصدّرها من Console.

ما لا أستطيع فعله: تصفح Firebase Console كإنسان، أو تنفيذ أوامر على مشروعك مباشرة
من هذه البيئة (قيود الشبكة أعلاه). مشاركة «مستخدم» في Console تخص شخصاً، لا وكيلاً.

## د) الأمان — قواعد غير قابلة للتفاوض

1. **لا تلصق** مفتاح حساب خدمة أو `FIREBASE_TOKEN` أو رموز 2FA في الدردشة أو في
   ملفات المستودع. الأسرار في GitHub Secrets أو مدير أسرار.
2. **حساب خدمة منفصل للنشر** باسم واضح (`gh-deployer`)، وحساب آخر للقراءة فقط إن
   احتجت، ولا تستخدم مفتاح مالك المشروع.
3. **دوّر المفاتيح** كل 90 يوماً (أو استخدم WIF بلا مفاتيح).
4. **مشروع staging منفصل** للتجارب قبل الإنتاج (نفس `firebase.json` بمشروع آخر عبر
   `--project`).
5. **تنبيهات ميزانية** في Google Cloud + حد أقصى للاستخدام في Firebase.
6. **App Check** مفعّل، و`ENFORCE_APP_CHECK=true` بعد اختبار التطبيقات.
7. **لا تحذف** سجلات مالية/طلبات — التصحيح بقيد مقابل (`postLedgerCorrection`).

## هـ) بعد النشر — قائمة تحقق

- [ ] حالة الفهارس «Enabled» في Console (7 فهارس جديدة).
- [ ] سياسات TTL: `idempotencyKeys` 24h · `reportLocks` 2m · `rateLimits`.
- [ ] `processNotificationOutbox` ظهر في Scheduler (كل 5 دقائق).
- [ ] `notificationOutbox` بلا `queued` قديم أو `dead`.
- [ ] ترحيل العمولات: preview → move → cleanup → verify (من لوحة الإدارة).
- [ ] تجربة سيناريو كامل: طلب مجدول → تعديل → تسليم → كشف حساب مطعم/مندوب.
- [ ] Rollback جاهز: `firebase functions:list` يحفظ أسماء الدوال، وFirebase يحفظ
      إصدارات؛ التراجع = `git revert` + إعادة نشر، أو استعادة نسخة Firestore.

## و) Rollback مختصر

```bash
git revert <merge-or-commit>       # إرجاع الكود
bash scripts/deploy.sh all         # إعادة نشر النسخة الراجعة
```

قواعد Firestore: تُنشر نسخة جديدة فوراً؛ لا تُحذف نسخة، ويمكن الرجوع بملف
`firestore.rules` من commit سابق.

بيانات: استخدم تصدير/استيراد Firestore (`gcloud firestore export/import`) — لا
تحذف مجموعات يدوياً.
