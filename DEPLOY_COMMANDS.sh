#!/bin/bash
# ============================================================================
# أوامر النشر الآمن للتطبيق
# ============================================================================

echo "🔍 التحقق من وجود Firebase CLI..."
if ! command -v firebase &> /dev/null; then
    echo "❌ Firebase CLI غير مثبت. قم بتثبيته بالأمر:"
    echo "   npm install -g firebase-tools"
    exit 1
fi

echo "✅ Firebase CLI موجود"

# ✅ إن وُجد مفتاح خدمة مثبّت محليًا، استخدمه تلقائيًا بدل firebase login
DEPLOY_KEY="${XDG_CONFIG_HOME:-$HOME/.config}/zest-delivery/firebase-deploy-key.json"
if [ -f "$DEPLOY_KEY" ] && [ -z "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]; then
    export GOOGLE_APPLICATION_CREDENTIALS="$DEPLOY_KEY"
    echo "🔑 استخدام مفتاح الخدمة: $DEPLOY_KEY"
fi
if [ -z "${GOOGLE_APPLICATION_CREDENTIALS:-}" ] && [ ! -f "${HOME}/.config/configstore/firebase-tools.json" ]; then
    echo "⚠️  لا يوجد مفتاح خدمة ولا جلسة firebase login."
    echo "   إما: firebase login"
    echo "   أو : scripts/setup-deploy-key.sh install /path/to/service-account.json"
fi

echo ""
echo "📋 حالة الملفات قبل النشر:"
echo "--------------------------"
echo "📄 firestore.rules: $(wc -l < firestore.rules) سطر"
echo "📄 storage.rules: $(wc -l < storage.rules) سطر"
echo "📄 firestore.indexes.json: $(cat firestore.indexes.json | grep -c '"fieldPath"') حقول مفهرسة"
echo "📄 functions/src/index.ts: $(wc -l < functions/src/index.ts) سطر"
echo "📄 صفحات الاستضافة: $(ls oauth-site/*.html 2>/dev/null | wc -l) ملفات"
echo ""

echo "🚀 بدء النشر..."
echo "================"
echo ""

# نشر قواعد Firestore
echo "🔐 نشر قواعد Firestore الأمنية..."
firebase deploy --only firestore:rules
if [ $? -ne 0 ]; then
    echo "❌ فشل نشر قواعد Firestore"
    exit 1
fi
echo "✅ تم نشر قواعد Firestore بنجاح"
echo ""

# نشر فهارس Firestore
echo "📑 نشر فهارس Firestore..."
firebase deploy --only firestore:indexes
if [ $? -ne 0 ]; then
    echo "❌ فشل نشر الفهارس"
    exit 1
fi
echo "✅ تم نشر الفهارس بنجاح"
echo ""

# نشر قواعد Storage
echo "🗄️ نشر قواعد Storage..."
firebase deploy --only storage
if [ $? -ne 0 ]; then
    echo "❌ فشل نشر قواعد Storage"
    exit 1
fi
echo "✅ تم نشر قواعد Storage بنجاح"
echo ""

# نشر Cloud Functions
echo "⚡ نشر Cloud Functions..."
firebase deploy --only functions
if [ $? -ne 0 ]; then
    echo "❌ فشل نشر Cloud Functions"
    exit 1
fi
echo "✅ تم نشر Cloud Functions بنجاح"
echo ""

# نشر الاستضافة (صفحة التعريف + سياسة الخصوصية + شروط الاستخدام)
# ✅ مطلوب لشاشة موافقة OAuth في Google Cloud Console
echo "🌐 نشر الاستضافة (Firebase Hosting)..."
firebase deploy --only hosting
if [ $? -ne 0 ]; then
    echo "❌ فشل نشر الاستضافة"
    exit 1
fi
echo "✅ تم نشر الاستضافة بنجاح"
echo ""

echo "🎉 اكتمل النشر بنجاح!"
echo "===================="
echo ""
echo "📝 الخطوات التالية:"
echo "1. Google Cloud Console → OAuth consent screen:"
echo "   • Application name        = Daghri — دُغْري"
echo "   • Application home page   = https://daghri-delivery.web.app/"
echo "   • Privacy policy URL      = https://daghri-delivery.web.app/privacy.html"
echo "   • Authorized domains      = daghri-delivery.web.app"
echo "2. فعّل Firebase App Check من Firebase Console"
echo "3. اختبر السيناريوهات الحرجة (انظر PRE_LAUNCH_CHECKLIST.md)"
echo "4. راقب الأخطاء في Cloud Functions Logs"
echo ""
