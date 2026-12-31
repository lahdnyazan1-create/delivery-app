# البناء والإصدار بدون جهاز Mac (EAS Build)

> **الحالة:** مرجع تخطيطي. لا يوجد اليوم أي `eas.json` أو `app.json` في المستودع — هذا وصف لِما سيُبنى، لا لِما هو موجود.
> **قيد مستخدم:** لا نشر إلى أي متجر ولا إنشاء حسابات مدفوعة قبل موافقة صريحة.

---

## 1. لماذا EAS أصلًا؟

بناء iOS يتطلب أدوات Apple (Xcode) التي تعمل على macOS فقط. لا يوجد Mac في هذه البيئة ولا في مسار العمل الحالي. **EAS Build** يبني على خوادم Expo (Linux لأندرويد، macOS لـ iOS) ويُعيد لك:
- `.apk` / `.aab` لأندرويد
- `.ipa` لـ iOS (توقيع سحابي)

بديل بلا EAS: GitHub Actions مع `macos-latest` — ممكن لكنه أبطأ وأكثر تعقيدًا في إدارة الشهادات.

---

## 2. ملفات الإعداد المطلوبة (ستُنشأ في `apps/mobile`)

| الملف | الغرض | محتوى أساسي |
|---|---|---|
| `app.json` (أو `app.config.ts`) | هوية التطبيق | `name` عربي، `slug: daghri`، `scheme: daghri`، `ios.bundleIdentifier`, `android.package`، `version`, `icon`, `splash`, `plugins: [expo-router, expo-notifications, expo-image-picker, expo-location?]` |
| `eas.json` | ملفات البناء | ثلاثة profiles: `development`, `preview`, `production` |
| `metro.config.js` | حزم monorepo | `watchFolders: [monorepoRoot]` + `nodeModulesPaths` (ضروري مع `packages/*`) |
| `babel.config.js` | `babel-preset-expo` + `react-native-reanimated/plugin` | — |
| `.easignore` | تقليل حجم السياق | استثناء `functions/`, `docs/`, `apps/web/` |

### نموذج `eas.json` (مقترح)

```json
{
  "cli": { "version": ">= 28.5.0", "appVersionSource": "remote" },
  "build": {
    "development": {
      "developmentClient": true,
      "distribution": "internal",
      "android": { "buildType": "apk" }
    },
    "preview": {
      "distribution": "internal",
      "channel": "preview",
      "android": { "buildType": "apk" }
    },
    "production": {
      "channel": "production",
      "android": { "buildType": "app-bundle" },
      "autoIncrement": true
    }
  },
  "submit": { "production": {} }
}
```

---

## 3. الملفات الناتجة (ما تحصل عليه فعليًا)

| الملف | لأي غرض | أين يُستخدم |
|---|---|---|
| **APK** | تثبيت مباشر للتجربة الداخلية | `preview` — يُرسل رابط تنزيل لفريقك/المندوبين |
| **AAB** (Android App Bundle) | الصيغة التي يطلبها Google Play | `production` |
| **IPA** | صيغة iOS | `production` → TestFlight → App Store |
| **Simulator build** (`.app`) | محاكي iOS | يحتاج Mac لتشغيله ⇒ **غير مفيد هنا** |

> ملاحظة: **لا يمكن** تثبيت IPA على iPhone يدويًا كملف؛ الطريق هو TestFlight أو Ad Hoc مع UDID مسجّل.

---

## 4. بيانات الاعتماد (Credentials)

| المنصة | ما تحتاجه | من يوفّره | ملاحظة |
|---|---|---|---|
| Android | Keystore | EAS يمكنه توليده وإدارته | احتفظ بنسخة احتياطية؛ فقدانه يمنع تحديث التطبيق للأبد |
| iOS | شهادة توزيع + Provisioning Profile + APNs Key | EAS يديرها بحساب Apple | يتطلب عضوية Apple Developer **99 دولارًا/سنة** |
| Firebase (Android) | `google-services.json` | Firebase Console (المشروع الحالي) | لا تستخدم مفاتيح جديدة |
| Firebase (iOS) | `GoogleService-Info.plist` | Firebase Console | إضافة تطبيق iOS للمشروع نفسه |
| APNs | مفتاح `.p8` مرفوع إلى Firebase | Apple Developer | إلزامي لإشعارات iOS |
| App Check | App Attest (iOS) / Play Integrity (Android) | Firebase Console | لا تغيير في القواعد، فقط تفعيل المزوّد |

**قاعدة أمنية:** لا تُودَع هذه الملفات في Git. تُرفع عبر `eas credentials` أو EAS Secrets، وتُضاف إلى `.gitignore`.

---

## 5. التكامل مع GitHub Actions

يمكن بناء نسخة عند كل وسم (`v*`) عبر `expo/expo-github-action` + `eas build --non-interactive`.

**لكن:** هذا يستهلك حصة EAS ويُنشئ ملفات إصدار — **لا يُفعَّل قبل موافقة**. النشر الحالي (`deploy.yml`) يخصّ Firebase (rules/hosting) ولا علاقة له بالجوال؛ يجب أن يبقى **منفصلًا تمامًا**.

---

## 6. ما هو مجاني وما هو مدفوع

| البند | مجاني؟ | تفصيل |
|---|---|---|
| EAS Build — خطة مجانية | **نعم، بحدود** | عدد عمليات البناء شهريًا محدود + طوابير أطول. **الحد الدقيق غير مؤكَّد في هذه البيئة — يجب التحقق من صفحة أسعار Expo قبل الاعتماد** |
| EAS Build — خطة مدفوعة | لا | ترفع الحصة والتوازي (سعر تقريبي ~19 دولارًا/شهر، **غير مؤكَّد**) |
| EAS Update (OTA) | نعم بحدود | مفيد للتصحيحات السريعة دون مراجعة متجر (لـ JS فقط) |
| Apple Developer | **لا — 99 دولارًا/سنة** | إلزامي لأي إصدار iOS ولو تجريبي عبر TestFlight |
| Google Play Console | **لا — 25 دولارًا مرة واحدة** | إلزامي للنشر العام؛ يوجد مسار تجريبي بدون رسوم عبر APK مباشر |
| Firebase (FCM/APNs) | نعم | ضمن الطبقة المجانية — **راقب الاستهلاك** |
| TestFlight | نعم | مشمول بعضوية Apple |
| GitHub Actions لبناء الويب | نعم (داخل الحصة) | — |

---

## 7. متطلبات المتاجر (قائمة تحقّق)

| البند | الحالة اليوم | مطلوب |
|---|---|---|
| أيقونة 1024×1024 | `public/icons/*` (ويب) | نسخة عالية الدقة للتطبيق |
| شاشة بداية (Splash) | `manifest.ts` | `expo-splash-screen` |
| سياسة خصوصية عامة (URL) | يوجد `public/oauth-site/privacy.html` | قد يُعاد استخدامه إن كان مطابقًا لجمع بيانات الجوال |
| نصوص صلاحيات عربية | لا شيء | `NSCameraUsageDescription`, `NSLocationWhenInUseUsageDescription`, … |
| حذف الحساب داخل التطبيق | `deleteMyAccount` (callable) موجود ✅ | Apple **يشترطه** — ميزة جاهزة من الخادم |
| شرح المراجعة (Review notes) | — | حساب تجريبي + خطوات |
| عدم كون التطبيق WebView | — | مرفوض من Apple (4.2) |

---

## 8. إصدار آمن في 6 خطوات

1. `development` build → تجربة داخلية على جهازين.
2. `preview` APK → دائرة 5–10 مستخدمين (مندوبين حقيقيين).
3. إصلاحات → `expo-updates` للتصحيحات السريعة.
4. `production` AAB → Google Play Internal testing.
5. `production` IPA → TestFlight.
6. نشر عام **بعد** أسبوع بلا أخطاء حاجزة + موافقة صريحة.

---

## 9. ما لا يفعله هذا الملف

- لا ينشئ حسابًا ولا يدفع.
- لا يبني شيئًا الآن.
- لا يعدّل `deploy.yml` الحالي.
