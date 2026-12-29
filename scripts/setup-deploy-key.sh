#!/usr/bin/env bash
# ============================================================================
# إدارة مفتاح الخدمة (Service Account) المستخدم في النشر على Firebase
# ----------------------------------------------------------------------------
# هذا السكربت لا يُنشئ مفاتيح Google (يتطلب ذلك gcloud)، بل يقوم بـ:
#   1) التحقق من صلاحية ملف المفتاح ومطابقته للمشروع الصحيح.
#   2) نسخه إلى مكان آمن خارج المستودع بصلاحيات 600.
#   3) تهيئة متغير GOOGLE_APPLICATION_CREDENTIALS لعمليات النشر المحلية.
#   4) طباعة الأمر الجاهز لإضافته كـ GitHub Secret (بدون كشف المفتاح).
#
# الاستخدام:
#   scripts/setup-deploy-key.sh install /path/to/service-account.json
#   scripts/setup-deploy-key.sh check   /path/to/service-account.json
#   scripts/setup-deploy-key.sh env          # لتفعيل المفتاح في الجلسة الحالية
#   eval "$(scripts/setup-deploy-key.sh env)"
#   scripts/setup-deploy-key.sh github       # أمر gh secret set الجاهز
#   scripts/setup-deploy-key.sh rotate-help  # خطوات تدوير المفتاح
# ============================================================================
set -euo pipefail

EXPECTED_PROJECT="zest-delivery-97e51"
KEY_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/zest-delivery"
KEY_PATH="$KEY_DIR/firebase-deploy-key.json"
SECRET_NAME="FIREBASE_SERVICE_ACCOUNT"
REPO="${GITHUB_REPO:-lahdnyazan1-create/delivery-app}"

red()  { printf '\033[31m%s\033[0m\n' "$*"; }
grn()  { printf '\033[32m%s\033[0m\n' "$*"; }
ylw()  { printf '\033[33m%s\033[0m\n' "$*"; }

die() { red "❌ $*"; exit 1; }

# ---------------------------------------------------------------------------
# التحقق من ملف المفتاح — بدون طباعة أي جزء من المفتاح الخاص
# ---------------------------------------------------------------------------
validate_key() {
  local file="${1:-}"
  [ -n "$file" ] || die "مرّر مسار ملف المفتاح: $0 check /path/to/key.json"
  [ -f "$file" ] || die "الملف غير موجود: $file"

  python3 - "$file" "$EXPECTED_PROJECT" <<'PY'
import json, sys

path, expected = sys.argv[1], sys.argv[2]
try:
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
except json.JSONDecodeError:
    sys.exit("❌ الملف ليس JSON صالحًا")

required = ["type", "project_id", "private_key", "client_email", "token_uri"]
missing = [k for k in required if not data.get(k)]
if missing:
    sys.exit("❌ حقول ناقصة: " + ", ".join(missing))

if data["type"] != "service_account":
    sys.exit(f"❌ نوع الاعتماد غير صحيح: {data['type']} (المطلوب service_account)")

if data["project_id"] != expected:
    sys.exit(f"❌ المفتاح لمشروع آخر: {data['project_id']} (المتوقع {expected})")

if "BEGIN PRIVATE KEY" not in data["private_key"]:
    sys.exit("❌ private_key غير صالح")

print("✅ ملف المفتاح صالح")
print(f"   project_id  : {data['project_id']}")
print(f"   client_email: {data['client_email']}")
print(f"   key_id      : {data.get('private_key_id', '—')}")
PY
}

# ---------------------------------------------------------------------------
# install — نسخ المفتاح إلى مكان آمن خارج المستودع
# ---------------------------------------------------------------------------
cmd_install() {
  local src="${1:-}"
  validate_key "$src"

  mkdir -p "$KEY_DIR"
  chmod 700 "$KEY_DIR"
  install -m 600 "$src" "$KEY_PATH"

  grn "✅ تم تثبيت المفتاح في: $KEY_PATH (صلاحيات 600، خارج المستودع)"
  echo
  echo "لتفعيله في الجلسة الحالية:"
  echo "   eval \"\$($0 env)\""
  echo
  echo "أو صدّر المتغير يدويًا:"
  echo "   export GOOGLE_APPLICATION_CREDENTIALS=\"$KEY_PATH\""
  echo
  echo "ثم انشر بـ: firebase deploy --project $EXPECTED_PROJECT"
}

cmd_env() {
  [ -f "$KEY_PATH" ] || die "لا يوجد مفتاح مثبّت. نفّذ أولًا: $0 install /path/to/key.json"
  echo "export GOOGLE_APPLICATION_CREDENTIALS=\"$KEY_PATH\""
  echo "export GCLOUD_PROJECT=\"$EXPECTED_PROJECT\""
  echo "export CLOUDSDK_CORE_PROJECT=\"$EXPECTED_PROJECT\""
}

# ---------------------------------------------------------------------------
# github — أمر إضافة السر إلى GitHub Actions
# ---------------------------------------------------------------------------
cmd_github() {
  local src="${1:-$KEY_PATH}"
  [ -f "$src" ] || die "لا يوجد ملف مفتاح: $src"

  echo "أضف المفتاح كسر GitHub Actions (مشفّر، لا يمكن قراءته بعد الإضافة):"
  echo
  echo "   gh secret set $SECRET_NAME --repo $REPO < \"$src\""
  echo
  echo "أو من الواجهة:"
  echo "   https://github.com/$REPO/settings/secrets/actions/new"
  echo "   Name  : $SECRET_NAME"
  echo "   Value : محتوى الملف كاملًا (JSON)"
  echo
  ylw "⚠️  المستودع عام (public): لا تُضِف الملف إلى Git أبدًا — استخدم السر فقط."
}

cmd_rotate_help() {
  cat <<'EOF'
# تدوير المفتاح (Rotation)
#
# 1) أنشئ مفتاحًا جديدًا لحساب الخدمة نفسه:
gcloud iam service-accounts keys create nueva-key.json \
  --iam-account=firebase-adminsdk-fbsvc@zest-delivery-97e51.iam.gserviceaccount.com \
  --project=zest-delivery-97e51
#
# 2) ثبّته وحدّث السر في GitHub:
scripts/setup-deploy-key.sh install nueva-key.json
gh secret set FIREBASE_SERVICE_ACCOUNT --repo lahdnyazan1-create/delivery-app < nueva-key.json
rm -f nueva-key.json
#
# 3) احذف المفتاح القديم:
gcloud iam service-accounts keys list \
  --iam-account=firebase-adminsdk-fbsvc@zest-delivery-97e51.iam.gserviceaccount.com
gcloud iam service-accounts keys delete OLD_KEY_ID \
  --iam-account=firebase-adminsdk-fbsvc@zest-delivery-97e51.iam.gserviceaccount.com
#
# الأفضل على المدى الطويل: Workload Identity Federation بدل مفاتيح ثابتة:
#   https://github.com/google-github-actions/auth#workload-identity-federation
EOF
}

case "${1:-}" in
  install)     shift; cmd_install "$@" ;;
  check)       shift; validate_key "${1:-}" ;;
  env)         cmd_env ;;
  github)      shift; cmd_github "$@" ;;
  rotate-help) cmd_rotate_help ;;
  *)
    cat <<EOF
الاستخدام:
  $0 install /path/to/service-account.json   # تثبيت آمن خارج المستودع
  $0 check   /path/to/service-account.json   # تحقق فقط
  $0 env                                     # طباعة متغيرات البيئة
  $0 github [file]                           # أمر إضافة GitHub Secret
  $0 rotate-help                             # خطوات تدوير المفتاح
EOF
    exit 1 ;;
esac
