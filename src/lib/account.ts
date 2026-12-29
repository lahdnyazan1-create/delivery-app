// src/lib/account.ts
// ============================================================================
// عمليات الحساب الحساسة: حذف الحساب (عبر Cloud Function لأن حذف مستند
// المستخدم محجوز للأدمن في firestore.rules) وإعادة إرسال رابط تأكيد البريد.
// ============================================================================

import { getFunctions, httpsCallable } from "firebase/functions";
import { sendEmailVerification } from "firebase/auth";
import app, { auth } from "./firebase";

const functionsRegional = getFunctions(app, "europe-west1");
export type AccountDeletionPhase =
  | "validate"
  | "orders"
  | "support"
  | "addresses"
  | "notifications"
  | "ratings"
  | "profile"
  | "auth"
  | "done";

export interface AccountDeletionResult {
  ok: boolean;
  message: string;
  /** completed = انتهى الحذف فعلاً، in_progress = يحتاج استكمالاً */
  status: "completed" | "in_progress" | "failed";
  phase?: AccountDeletionPhase;
  remainingPhases?: AccountDeletionPhase[];
  counts?: {
    orders: number;
    supportTickets: number;
    supportMessages: number;
    outboxEvents: number;
    disputesAnonymized: number;
    addresses: number;
    notifications: number;
    ratings: number;
  };
}

const deleteMyAccountFn = httpsCallable<
  Record<string, never>,
  {
    ok: boolean;
    status: "completed" | "in_progress";
    phase: AccountDeletionPhase;
    remainingPhases: AccountDeletionPhase[];
    counts?: AccountDeletionResult["counts"];
    message?: string;
  }
>(functionsRegional, "deleteMyAccount");

export async function deleteMyAccount(): Promise<AccountDeletionResult> {
  try {
    const res = await deleteMyAccountFn({});
    const data = res.data;
    return {
      ok: true,
      status: data.status === "completed" ? "completed" : "in_progress",
      phase: data.phase,
      remainingPhases: data.remainingPhases,
      counts: data.counts,
      message:
        data.message ||
        (data.status === "completed"
          ? "تم حذف الحساب"
          : "الحذف لم يكتمل بعد — أعد المحاولة لإكماله من حيث توقف"),
    };
  } catch (error: any) {
    return {
      ok: false,
      status: "failed",
      message:
        error?.message ||
        "تعذّر حذف الحساب — تأكد من تسجيل الدخول مجدداً وحاول مرة أخرى",
    };
  }
}

const resumeAccountDeletionFn = httpsCallable<
  { uid: string },
  {
    ok: boolean;
    status: "completed" | "in_progress";
    phase: AccountDeletionPhase;
    counts?: AccountDeletionResult["counts"];
    message?: string;
  }
>(functionsRegional, "resumeAccountDeletion");

/** ✅ للأدمن فقط: استكمال حذف حساب معلّق (لا يحذف حساباً بلا سجل طلب حذف). */
export async function resumeAccountDeletion(uid: string): Promise<AccountDeletionResult> {
  try {
    const res = await resumeAccountDeletionFn({ uid });
    return {
      ok: true,
      status: res.data.status,
      phase: res.data.phase,
      counts: res.data.counts,
      message: res.data.message || "تم تنفيذ مرحلة الحذف",
    };
  } catch (error: any) {
    return {
      ok: false,
      status: "failed",
      message: error?.message || "تعذّر استكمال الحذف",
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
