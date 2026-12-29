#!/usr/bin/env bash
# ============================================================================
# ✅ نشر Firebase محلي/على جهازك — بأقل صلاحيات وبفحوصات قبل النشر.
#
#    الاستخدام:
#      FIREBASE_PROJECT_ID=my-project bash scripts/deploy.sh            # نشر كامل
#      FIREBASE_PROJECT_ID=my-project bash scripts/deploy.sh functions  # دالة فقط
#      FIREBASE_PROJECT_ID=my-project bash scripts/deploy.sh --dry-run  # فحص بلا نشر
#
#    المتطلبات: firebase-tools (npx يكفي)، وحساب مسجّل `firebase login`
#    أو متغير FIREBASE_TOKEN (CI token). لا تُخزّن أي مفتاح داخل المستودع.
#
#    الأهداف المسموحة: all | functions | rules | indexes | storage | hosting
# ============================================================================
set -Eeuo pipefail

TARGET="${1:-all}"
PROJECT="${FIREBASE_PROJECT_ID:-}"
DRY_RUN="false"
ALLOW_DIRTY="false"

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN="true" ;;
    --allow-dirty) ALLOW_DIRTY="true" ;;
    all|functions|rules|indexes|storage|hosting) TARGET="$arg" ;;
    -h|--help)
      grep -E '^#( |$)' "$0" | sed 's/^# \{0,1\}//' | head -20
      exit 0
      ;;
    *) echo "هدف غير معروف: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }
ok() { printf '\033[1;32m✓\033[0m %s\n' "$*"; }

cd "$(dirname "$0")/.."

[[ -n "$PROJECT" ]] || fail "حدّد المشروع: FIREBASE_PROJECT_ID=... (أو استخدم scripts/deploy.sh مع متغير البيئة)"
[[ -f firebase.json ]] || fail "لا يوجد firebase.json — شغّل الأمر من جذر المستودع"

say "1) فحص شجرة Git"
if [[ -n "$(git status --porcelain)" ]]; then
  if [[ "$ALLOW_DIRTY" == "true" ]]; then
    echo "⚠️  توجد تغييرات غير محفوظة (مسموح بسبب --allow-dirty)"
  else
    fail "شجرة العمل غير نظيفة — اعمل commit أو استخدم --allow-dirty (النشر من كود غير محفوظ خطر)"
  fi
else
  ok "الشجرة نظيفة — $(git log --oneline -1)"
fi

say "2) فحص ملفات النشر"
node -e "JSON.parse(require('fs').readFileSync('firestore.indexes.json','utf8'));console.log('firestore.indexes.json صالح')"
[[ -s firestore.rules ]] || fail "firestore.rules فارغ أو غير موجود"
[[ -s storage.rules ]] || fail "storage.rules فارغ أو غير موجود"
ok "ملفات القواعد والفهارس موجودة"

say "3) بناء Cloud Functions"
npm ci --prefix functions --no-audit --no-fund
npm run build --prefix functions
ok "الدوال تُبنى بلا أخطاء TypeScript"

if [[ "$TARGET" == "all" || "$TARGET" == "functions" ]]; then
  say "4) اختبارات الواجهة واللينت (لأن نشر الدوال قد يكسر التطبيق)"
  npm ci --no-audit --no-fund
  npm run lint
  npm test --silent || fail "الاختبارات فشلت — لا نشر"
  ok "اللينت والاختبارات نجحت"
fi

say "5) التحقق من تسجيل الدخول"
if [[ -n "${FIREBASE_TOKEN:-}" ]]; then
  ok "سيُستخدم FIREBASE_TOKEN من البيئة"
else
  if ! npx --yes firebase-tools@13 projects:list --project "$PROJECT" >/dev/null 2>&1; then
    fail "غير مسجّل في Firebase أو لا صلاحية على المشروع $PROJECT — نفّذ: npx firebase-tools login"
  fi
  ok "الحساب يملك صلاحية على $PROJECT"
fi

case "$TARGET" in
  all) ONLY="functions,firestore:rules,firestore:indexes,storage" ;;
  functions) ONLY="functions" ;;
  rules) ONLY="firestore:rules" ;;
  indexes) ONLY="firestore:indexes" ;;
  storage) ONLY="storage" ;;
  hosting) ONLY="hosting" ;;
esac

if [[ "$DRY_RUN" == "true" ]]; then
  say "DRY RUN — لن يُنشر شيء"
  echo "المشروع:  $PROJECT"
  echo "الهدف:     $ONLY"
  echo "الأمر:     npx firebase-tools@13 deploy --only $ONLY --project $PROJECT"
  exit 0
fi

say "6) تأكيد نهائي"
echo "المشروع: $PROJECT"
echo "سيُنشر:  $ONLY"
if [[ "${SKIP_CONFIRM:-false}" != "true" ]]; then
  read -r -p "اكتب معرّف المشروع للتأكيد: " ANSWER
  [[ "$ANSWER" == "$PROJECT" ]] || fail "لم يتم التأكيد — أُلغي النشر"
fi

say "7) النشر"
npx --yes firebase-tools@13 deploy --only "$ONLY" --project "$PROJECT" --non-interactive
ok "تم النشر"

cat <<'TXT'

خطوات تبقى يدوية في Firebase / Google Cloud Console:
  1. TTL: idempotencyKeys (24h) · reportLocks (2m) · rateLimits (نافذتان).
  2. App Check enforcement بعد اختبار التطبيقات (ENFORCE_APP_CHECK=true).
  3. ترحيل العمولات من لوحة الإدارة: preview → move → cleanup → verify
     قبل الاعتماد على «المستند الخاص فقط».
  4. راقب notificationOutbox (queued أقدم من 30 دقيقة، وdead) أول 24 ساعة.
  5. تحقق من الفهارس: Firebase Console → Firestore → Indexes (حالة «Enabled»).
TXT
