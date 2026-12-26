// src/lib/account.ts
// ============================================================================
// عمليات الحساب الحساسة: حذف الحساب (عبر Cloud Function لأن حذف مستند
// المستخدم محجوز للأدمن في firestore.rules) وإعادة إرسال رابط تأكيد البريد.
// ============================================================================

import { getFunctions, httpsCallable } from "firebase/functions";
import { sendEmailVerification } from "firebase/auth";
import app, { auth } from "./firebase";

const functionsRegional = getFunctions(app, "europe-west1");
const deleteMyAccountFn = httpsCallable<Record<string, never>, { ok: boolean }>(
  functionsRegional,
  "deleteMyAccount",
);

export async function deleteMyAccount(): Promise<{ ok: boolean; message: string }> {
  try {
    await deleteMyAccountFn({});
    return { ok: true, message: "تم حذف الحساب" };
  } catch (error: any) {
    return {
      ok: false,
      message:
        error?.message ||
        "تعذّر حذف الحساب — تأكد من تسجيل الدخول مجدداً وحاول مرة أخرى",
    };
  }
}

export async function resendVerificationEmail(): Promise<{ ok: boolean; message: string }> {
  const current = auth.currentUser;
  if (!current) return { ok: false, message: "يجب تسجيل الدخول أولاً" };
  if (current.emailVerified) return { ok: true, message: "بريدك مؤكد بالفعل ✅" };
  try {
    await sendEmailVerification(current);
    return { ok: true, message: "أُرسل رابط التأكيد إلى بريدك — تحقق من صندوق الوارد/المزعج" };
  } catch (error: any) {
    return { ok: false, message: error?.message || "تعذّر إرسال رابط التأكيد" };
  }
}
