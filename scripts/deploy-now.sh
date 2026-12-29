#!/usr/bin/env bash
# ============================================================================
# نشر تحديثات المشروع على Firebase بأمر واحد
# ----------------------------------------------------------------------------
# الاستخدام:
#   scripts/deploy-now.sh /path/to/service-account.json            # نشر كامل
#   scripts/deploy-now.sh key.json rules                           # القواعد فقط
#   scripts/deploy-now.sh key.json functions                       # الدوال فقط
#   scripts/deploy-now.sh key.json hosting                         # الاستضافة فقط
#   scripts/deploy-now.sh key.json all --ci                        # نشر عبر GitHub Actions
#   scripts/deploy-now.sh key.json all --dry-run                   # طباعة الأوامر فقط
#
# ملاحظة: يحتاج اتصالًا بـ Google APIs (firebase.googleapis.com ...)،
#         لذا يُنفَّذ من جهازك أو من GitHub Actions — لا من بيئة معزولة الشبكة.
# ============================================================================
set -euo pipefail

KEY_FILE="${1:-}"
TARGET="${2:-all}"
MODE="${3:-}"

PROJECT="zest-delivery-97e51"
KEY_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/zest-delivery"
KEY_PATH="$KEY_DIR/firebase-deploy-key.json"
REPO="${GITHUB_REPO:-lahdnyazan1-create/delivery-app}"
SECRET_NAME="${FIREBASE_SECRET_NAME:-KEY_FI}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

grn() { printf '\033[32m%s\033[0m\n' "$*"; }
ylw() { printf '\033[33m%s\033[0m\n' "$*"; }
red() { printf '\033[31m%s\033[0m\n' "$*"; }
die() { red "❌ $*"; exit 1; }

[ -n "$KEY_FILE" ] || die "مرّر مسار مفتاح الخدمة: $0 /path/to/key.json [all|rules|functions|hosting]"

case "$TARGET" in
  all)       ONLY="firestore:rules,firestore:indexes,storage,functions,hosting" ;;
  rules)     ONLY="firestore:rules,firestore:indexes,storage" ;;
  functions) ONLY="functions" ;;
  hosting)   ONLY="hosting" ;;
  indexes)   ONLY="firestore:indexes" ;;
  *) die "هدف غير معروف: $TARGET (all|rules|functions|hosting|indexes)" ;;
esac

cd "$ROOT"

# ── 1) التحقق من المفتاح ومطابقته للمشروع ──────────────────────────────────
"$HERE/setup-deploy-key.sh" check "$KEY_FILE" || die "المفتاح غير صالح للنشر على $PROJECT"

# ── 2) النشر عبر GitHub Actions ────────────────────────────────────────────
if [ "$MODE" = "--ci" ]; then
  command -v gh >/dev/null || die "gh CLI غير مثبت"
  ylw "→ إضافة السر $SECRET_NAME إلى $REPO"
  if ! gh secret set "$SECRET_NAME" --repo "$REPO" < "$KEY_FILE"; then
    red "❌ تعذّر إضافة السر (صلاحية التوكن ناقصة). أضفه يدويًا:"
    echo "   https://github.com/$REPO/settings/secrets/actions/new"
    exit 1
  fi
  grn "✅ تم تحديث السر"

  if command -v git >/dev/null && git -C "$ROOT" rev-parse >/dev/null 2>&1; then
    TAG="deploy/$(date +%Y%m%d-%H%M%S)"
    ylw "→ تشغيل الوركفلو عبر وسم: $TAG"
    git tag "$TAG" && git push origin "refs/tags/$TAG"
    grn "✅ تم إطلاق النشر — تابع: gh run watch"
  else
    ylw "شغّل الوركفلو يدويًا: Actions → Deploy to Firebase → Run workflow"
  fi
  exit 0
fi

# ── 3) النشر المحلي ────────────────────────────────────────────────────────
if [ "$MODE" = "--dry-run" ]; then
  echo "dry-run:"
  echo "  install -m 600 $KEY_FILE $KEY_PATH"
  echo "  export GOOGLE_APPLICATION_CREDENTIALS=$KEY_PATH"
  echo "  npx --yes firebase-tools@13 deploy --project $PROJECT --only $ONLY --non-interactive"
  exit 0
fi

mkdir -p "$KEY_DIR"; chmod 700 "$KEY_DIR"
install -m 600 "$KEY_FILE" "$KEY_PATH"
export GOOGLE_APPLICATION_CREDENTIALS="$KEY_PATH"
export GCLOUD_PROJECT="$PROJECT"
export CLOUDSDK_CORE_PROJECT="$PROJECT"
grn "✅ المفتاح مثبّت: $KEY_PATH (600)"

# فحص الاتصال بـ Google قبل النشر لتشخيص سريع
if command -v curl >/dev/null; then
  CODE=$(curl -s -o /dev/null -m 8 -w '%{http_code}' "https://firebase.googleapis.com/" 2>/dev/null) || CODE="000"
  if [ "$CODE" = "000" ]; then
    red "❌ لا يوجد اتصال بـ firebase.googleapis.com — تأكد من الشبكة/الـ VPN ثم أعد المحاولة"
    exit 1
  fi
fi

FB="npx --yes firebase-tools@13"
if command -v firebase >/dev/null; then FB="firebase"; fi

ylw "🚀 بدء النشر ($TARGET) على $PROJECT ..."
$FB deploy --project "$PROJECT" --only "$ONLY" --non-interactive
grn "🎉 تم النشر بنجاح"
echo
echo "روابط سريعة:"
echo "  Hosting   : https://$PROJECT.web.app"
echo "  Functions : $FB functions:log --project $PROJECT"
