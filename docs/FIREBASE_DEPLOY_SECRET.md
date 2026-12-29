# مفتاح النشر على Firebase (Deploy Credential)

هذا الملف يشرح كيف يُمنح **النشر** (`firebase deploy`) صلاحياته على مشروع
`zest-delivery-97e51` — من GitHub Actions ومن جهازك — دون وضع أي مفتاح داخل Git.

> ⚠️ المستودع **عام (public)**. أي مفتاح يُرفع إلى Git يُعدّ مسرّبًا فورًا ويجب إبطاله.

---

## 1) الخلاصة السريعة

| الحاجة | الآلية |
|---|---|
| النشر من GitHub Actions | سر باسم `KEY_FI` يحوي ملف JSON كاملًا |
| النشر من جهازك | `GOOGLE_APPLICATION_CREDENTIALS` يشير إلى ملف بصلاحيات `600` خارج المستودع |
| اسم المفتاح/السر في CI | `KEY_FI` |
| سكربت المساعدة | `scripts/setup-deploy-key.sh` |
| الوركفلو | `.github/workflows/deploy.yml` |

---

## 2) إضافة المفتاح إلى GitHub Actions

### الطريقة أ — من الواجهة
1. افتح: `https://github.com/lahdnyazan1-create/delivery-app/settings/secrets/actions/new`
2. الاسم: `KEY_FI`
3. القيمة: **محتوى ملف JSON كاملًا** (من `{` إلى `}`)
4. Save

### الطريقة ب — بـ gh CLI
```bash
gh secret set KEY_FI \
  --repo lahdnyazan1-create/delivery-app \
  < /path/to/zest-delivery-97e51-firebase-adminsdk-*.json
```

### التحقق
```bash
scripts/setup-deploy-key.sh github     # يطبع الأمر الجاهز
```
بعدها من تبويب Actions شغّل **Deploy to Firebase** يدويًا (Run workflow) واختر الهدف.

> ملاحظة: التوكن المتاح لهذه الجلسة لا يملك صلاحية كتابة أسرار Actions (`403`)،
> لذلك يجب تنفيذ الخطوة أعلاه من حسابك — أو إعادة ربط GitHub بصلاحية Secrets.

---

## 3) النشر من جهازك

### أمر واحد (موصى به)
```bash
./scripts/deploy-now.sh /path/to/service-account.json all          # نشر كامل
./scripts/deploy-now.sh key.json rules                            # القواعد + الفهارس + التخزين
./scripts/deploy-now.sh key.json functions                         # الدوال فقط
./scripts/deploy-now.sh key.json hosting                           # الاستضافة فقط
./scripts/deploy-now.sh key.json all --ci                          # عبر GitHub Actions (سر + وسم)
./scripts/deploy-now.sh key.json all --dry-run                     # طباعة الأوامر بلا تنفيذ
```
السكربت يتحقق من مفتاح المشروع، يثبّته بصلاحيات `600`، يفحص الاتصال بـ Google، ثم ينشر.


```bash
./scripts/setup-deploy-key.sh install /path/to/service-account.json
eval "$(./scripts/setup-deploy-key.sh env)"     # يصدّر GOOGLE_APPLICATION_CREDENTIALS
firebase deploy --project zest-delivery-97e51
# أو: ./DEPLOY_COMMANDS.sh   (يلتقط المفتاح تلقائيًا إن كان مثبتًا)
```

المفتاح يُنسخ إلى `~/.config/zest-delivery/firebase-deploy-key.json` بصلاحيات `600،
أي **خارج المستودع**، فلا يمكن أن يُرفع إلى Git بالخطأ.

---

## 4) الصلاحيات المطلوبة (IAM)

حساب الخدمة `firebase-adminsdk-fbsvc@zest-delivery-97e51.iam.gserviceaccount.com` يجب أن
يملك الأدوار التالية على المشروع، وإلا سيفشل النشر بأخطاء `403`:

| الدور | لماذا |
|---|---|
| `roles/firebasehosting.admin` | نشر Firebase Hosting |
| `roles/firebaserules.admin` | نشر `firestore.rules` / `storage.rules` |
| `roles/datastore.indexAdmin` | نشر `firestore.indexes.json` |
| `roles/firebase.storageAdmin` | نشر `storage.rules` |
| `roles/cloudfunctions.developer` | نشر Cloud Functions |
| `roles/run.admin` | Functions من الجيل الثاني (تعمل على Cloud Run) |
| `roles/artifactregistry.writer` | رفع صور Functions |
| `roles/iam.serviceAccountUser` | تشغيل Functions بهوية حساب الخدمة |
| `roles/serviceusage.serviceUsageConsumer` | تفعيل/قراءة APIs |

### أخطاء ترجمة/فهارس ظهرت عند أول نشر حقيقي

| الخطأ | السبب | الإصلاح |
|---|---|---|
| `[E] 75:68 - Unexpected ')'` في `firestore.rules` | قوس زائد في قاعدة تحديث `users` | أُزيل القوس (commit `fix(rules)`) |
| `400 this index is not necessary ... collectionGroups/payableDisputes/indexes` | فهرس حقل واحد `entryId ASC` — Firestore يفهرسه تلقائيًا | أُزيل من `firestore.indexes.json` |

> هذان الخطآن كانا مخفيّين لأن القواعد والفهارس **لم تُنشر من المستودع إطلاقًا** قبل
> منح الصلاحيات. رصيد الأقواس في `firestore.rules` صار 0، والفهارس 26 بلا حقل مفرد.

### عقبات الدوال التي حُلّت بالتتابع (بعد منح `serviceAccountUser`)

| الخطأ | السبب | الإصلاح |
|---|---|---|
| `Runtime Node.js 20 was decommissioned on 2026-10-31` | توقف دعم Node 20 على Functions | `engines.node = 22` و `functions.runtime = nodejs22` |
| `Cannot access 'scheduler_1' before initialization`<br>`Functions codebase could not be analyzed` | استيراد `onSchedule` كان في منتصف `index.ts` (سطر 2971) وأول استخدام قبل ذلك (سطر 261) | نُقل الاستيراد إلى أعلى الملف |
| `Cloud Billing API has not been used ... or it is disabled` | الـ API غير مفعّل على المشروع | `gcloud services enable cloudbilling.googleapis.com --project=zest-delivery-97e51` + التأكد من خطة Blaze |
| `403 lacks IAM permission "cloudscheduler.jobs.update"` للدوال المجدولة الأربع | حساب النشر لا يدير مهام Cloud Scheduler | `roles/cloudscheduler.admin` |

### حالة النشر الحالية (بعد إصلاح الصلاحيات بمفتاح `KEY2`)

| الهدف | الحالة | الوسم |
|---|---|---|
| Hosting (oauth-site) | ✅ منشور | `v1.0.0-env-key2` |
| Firestore rules + 26 index + Storage rules | ✅ منشورة | `v1.0.0-env-key2` |
| Cloud Functions (28 دالة، منها 4 مجدولة) | ✅ منشورة | `v1.0.0-env-key2` |

> ✅ **آخر تشغيل شامل (`--only all`) نجح بالكامل** — حساب النشر `zest-870@`.

### الدوال العالقة و`Precondition failed`

دالتان (`settleRestaurantPayable`, `replySupportTicket`) كانتا تفشلان في كل تحديث
بحالة `Precondition failed` من نشر سابق. الحل المُطبَّق: وسم يحتوي `-recreate`
يشغّل `functions:delete` لهما قبل النشر، فيُعاد إنشاؤهما ويزول التعارض:

```bash
git tag vX-env-key2-functions-recreate && git push origin refs/tags/vX-env-key2-functions-recreate
```

حساب النشر المستخدم: `zest-870@zest-delivery-97e51.iam.gserviceaccount.com`
(سر `KEY2` داخل بيئة GitHub المسماة `KEY2`).

### أخطاء 403 التي ظهرت فعليًا (تم التحقق منها في Actions)

| الخطأ | السبب | الحل |
|---|---|---|
| `Missing permissions required for functions deploy ... iam.serviceAccounts.ActAs on zest-delivery-97e51@appspot.gserviceaccount.com` | لا يحق للحساب التصرف كحساب تشغيل الدوال | ربط `roles/iam.serviceAccountUser` على `appspot` |
| `Permission denied to get service [firebasestorage.googleapis.com]` | لا يقرأ حالة تفعيل الـ APIs | `roles/serviceusage.serviceUsageConsumer` |
| `firebaserules.googleapis.com ... 403 The caller does not have permission` | لا يملك نشر القواعد | `roles/firebaserules.admin` (+ `roles/datastore.indexAdmin`) |

```bash
PROJECT=zest-delivery-97e51
SA=firebase-adminsdk-fbsvc@$PROJECT.iam.gserviceaccount.com   # أو حساب النشر المخصص

for ROLE in roles/firebaserules.admin roles/datastore.indexAdmin \
            roles/firebasestorage.admin roles/serviceusage.serviceUsageConsumer \
            roles/firebasehosting.admin roles/cloudfunctions.developer \
            roles/run.admin roles/artifactregistry.writer \
            roles/iam.serviceAccountUser; do
  gcloud projects add-iam-policy-binding $PROJECT \
    --member="serviceAccount:$SA" --role="$ROLE" --condition=None --quiet
done

# إلزامي للدوال: التصرف كحساب تشغيل App Engine
gcloud iam service-accounts add-iam-policy-binding $PROJECT@appspot.gserviceaccount.com \
  --member="serviceAccount:$SA" --role=roles/iam.serviceAccountUser --project=$PROJECT
```

> الحالة بعد آخر تشغيل: **الاستضافة نُشرت بنجاح**، وبقيت القواعد/الفهارس/الدوال
> متوقفة على الصلاحيات أعلاه.

### الأفضل أمنيًا: حساب خدمة مخصّص للنشر فقط

بدل استخدام مفتاح `firebase-adminsdk` (واسع الصلاحيات)، أنشئ حسابًا للنشر وحده:

```bash
PROJECT=zest-delivery-97e51
SA=firebase-deployer
SA_EMAIL="$SA@$PROJECT.iam.gserviceaccount.com"

gcloud iam service-accounts create $SA \
  --display-name="Firebase Deployer (CI)" --project=$PROJECT

for ROLE in \
  roles/firebasehosting.admin \
  roles/firebaserules.admin \
  roles/datastore.indexAdmin \
  roles/firebase.storageAdmin \
  roles/cloudfunctions.developer \
  roles/run.admin \
  roles/artifactregistry.writer \
  roles/iam.serviceAccountUser \
  roles/serviceusage.serviceUsageConsumer ; do
  gcloud projects add-iam-policy-binding $PROJECT \
    --member="serviceAccount:$SA_EMAIL" --role="$ROLE" --condition=None --quiet
done

gcloud iam service-accounts keys create firebase-deployer-key.json \
  --iam-account=$SA_EMAIL --project=$PROJECT

gh secret set KEY_FI \
  --repo lahdnyazan1-create/delivery-app < firebase-deployer-key.json

./scripts/setup-deploy-key.sh install firebase-deployer-key.json
shred -u firebase-deployer-key.json 2>/dev/null || rm -f firebase-deployer-key.json
```

> ⚠️ لا يمكن إنشاء مفاتيح Google من داخل بيئة الوكيل (لا وصول إلى `googleapis.com`)،
> لذا تُنفَّذ أوامر `gcloud` أعلاه من جهازك أو Cloud Shell.

---

## 5) التحقق من عمل المفتاح قبل النشر

```bash
eval "$(./scripts/setup-deploy-key.sh env)"
gcloud auth application-default print-access-token >/dev/null && echo "المفتاح يعمل"
firebase projects:list | grep zest-delivery-97e51
```

---

## 6) التدوير والإبطال (Rotation)

المفتاح الذي رُفع في المحادثة يجب اعتباره **مكشوفًا** → دوّره بعد ضبط السر:

```bash
./scripts/setup-deploy-key.sh rotate-help    # الخطوات الكاملة
```

باختصار: أنشئ مفتاحًا جديدًا → حدّث السر → احذف المفتاح القديم من IAM
(`gcloud iam service-accounts keys delete KEY_ID`).

---

## 7) الأفضل على المدى الطويل

مفاتيح حساب الخدمة الثابتة مخاطرة: لا تنتهي صلاحيتها، وأي تسريب = صلاحيات كاملة.

استخدم **Workload Identity Federation** بدلًا منها، فيصبح الوركفلو هكذا بلا أي سر JSON:

```yaml
- uses: google-github-actions/auth@v2
  with:
    workload_identity_provider: projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/POOL/providers/PROVIDER
    service_account: firebase-deployer@zest-delivery-97e51.iam.gserviceaccount.com
```

مع `permissions: id-token: write` في الوركفلو. التفاصيل:
<https://github.com/google-github-actions/auth#workload-identity-federation>

---

## 8) ملفات ذات صلة

- `.github/workflows/deploy.yml` — النشر الآلي
- `.github/workflows/ci.yml` — البناء والاختبار
- `scripts/setup-deploy-key.sh` — تثبيت/فحص/تدوير المفتاح
- `DEPLOY_COMMANDS.sh` — نشر محلي خطوة بخطوة
