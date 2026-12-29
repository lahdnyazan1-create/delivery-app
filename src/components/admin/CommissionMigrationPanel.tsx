"use client";

// ============================================================================
// لوحة ترحيل عمولات المطاعم — فحص أولي (Dry Run) قبل أي تعديل، ثم ترحيل
// بصفحات قابلة للاستكمال، حل التعارضات، تنظيف الحقل العام، وتحقق نهائي.
// الحالة تأتي من الخادم فقط (systemMigrations/restaurantCommissions) وكل زر
// هنا يقابل عملية خادمية حقيقية — لا شيء يُنفَّذ في المتصفح.
// ============================================================================

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Play, RefreshCw, ScanLine, ShieldCheck, Trash2 } from "lucide-react";
import { useToastStore } from "@/store/useToastStore";
import {
  runCommissionMigration,
  type CommissionMigrationIssue,
  type CommissionMigrationMode,
  type CommissionMigrationState,
} from "@/lib/orders";

const PHASE_LABELS: Record<CommissionMigrationState["phase"], string> = {
  idle: "لم يبدأ",
  previewing: "جارٍ الفحص الأولي",
  previewed: "الفحص مكتمل — بانتظار الترحيل",
  moving: "جارٍ نقل العمولات",
  moved: "اكتمل النقل — بانتظار التنظيف/التحقق",
  cleaning: "جارٍ حذف الحقل العام",
  restoring: "جارٍ استرجاع الحقل العام",
  completed: "مكتمل ومتحقق منه",
};

function issueKindLabel(kind: CommissionMigrationIssue["kind"]) {
  if (kind === "conflict") return "تعارض";
  if (kind === "invalid") return "قيمة غير صالحة";
  return "خطأ";
}

export function CommissionMigrationPanel() {
  const [state, setState] = useState<CommissionMigrationState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resolution, setResolution] = useState<"keepPrivate" | "keepPublic">("keepPrivate");

  const applyResult = useCallback((next: CommissionMigrationState) => {
    setState(next);
  }, []);

  const refresh = useCallback(async () => {
    const res = await runCommissionMigration({ mode: "status" });
    if (res.ok) {
      applyResult(res.state);
      setError(null);
    } else {
      setError(res.message);
    }
  }, [applyResult]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** تشغيل وضع حتى نهاية كل الصفحات، مع تحديث التقدم بعد كل صفحة. */
  const runPaged = async (
    mode: CommissionMigrationMode,
    opts: { restart?: boolean; confirmReset?: boolean } = {},
  ) => {
    setBusy(mode);
    setError(null);
    let pages = 0;
    try {
      for (;;) {
        const res = await runCommissionMigration({
          mode,
          restart: pages === 0 ? opts.restart : false,
          confirmReset: opts.confirmReset,
          pageSize: 100,
        });
        if (!res.ok) {
          setError(res.message);
          useToastStore.getState().error(res.message);
          // الحالة قد تغيّرت جزئياً — نقرأها ليعرض المستخدم من أين يستأنف
          await refresh();
          return;
        }
        applyResult(res.state);
        pages += 1;
        if (!res.state.hasMore) {
          useToastStore.getState().success(
            mode === "preview"
              ? "اكتمل الفحص الأولي — راجع الأرقام قبل الترحيل"
              : mode === "move"
                ? "اكتمل نقل العمولات في هذه الدفعة"
                : mode === "cleanup"
                  ? "اكتمل تنظيف الحقول العامة في هذه الدفعة"
                  : "تم",
          );
          return;
        }
        if (pages > 500) {
          setError("توقف التنفيذ بعد 500 صفحة — استأنف من الزر نفسه");
          return;
        }
      }
    } finally {
      setBusy(null);
    }
  };

  const resolveConflicts = async () => {
    setBusy("resolve");
    setError(null);
    const res = await runCommissionMigration({ mode: "resolve", resolution });
    setBusy(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    applyResult(res.state);
    useToastStore.getState().success("تم حفظ قرار التعارضات — سيُطبَّق أثناء التنظيف");
  };

  const verify = async () => {
    setBusy("verify");
    setError(null);
    const res = await runCommissionMigration({ mode: "verify" });
    setBusy(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    applyResult(res.state);
    if (res.state.canComplete) {
      useToastStore.getState().success("التحقق نجح — الترحيل مكتمل وأُوقف fallback القديم");
    } else {
      useToastStore.getState().error(
        `التحقق لم يكتمل: ${res.state.blocking ?? 0} سجلاً يحتاج معالجة`,
      );
    }
  };

  const reset = async () => {
    const ok = await useToastStore.getState().confirm({
      title: "إعادة ضبط مسار الترحيل؟",
      message:
        "تمسح مؤشرات التقدم والإحصاءات فقط — لا تحذف أي عمولة ولا تعيد أي قيمة عامة. استخدمها فقط لبدء فحص جديد بعد تغييرات كبيرة.",
      confirmText: "إعادة الضبط",
    });
    if (!ok) return;
    setBusy("reset");
    const res = await runCommissionMigration({ mode: "reset", confirmReset: true });
    setBusy(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setState(res.state);
  };

  /** ✅ استرجاع الحقل العام لمطعم واحد أو لكل من فشل تنظيفه — بلا تعديل العمولة الخاصة */
  const restore = async () => {
    const ok = await useToastStore.getState().confirm({
      title: "استرجاع الحقل العام؟",
      message:
        "يعيد كتابة commissionPercent العام في مستند المطعم من القيمة الخاصة المسجّلة (لمن فشل تنظيفه فقط، أو للجميع بعد الاكتمال) ويعلّم السجل cleanup_failed. لا يغيّر قيمة العمولة نفسها.",
      confirmText: "استرجاع",
    });
    if (!ok) return;
    setBusy("restore");
    setError(null);
    const res = await runCommissionMigration({ mode: "restore", pageSize: 100 });
    setBusy(null);
    if (!res.ok) {
      setError(res.message);
      useToastStore.getState().error(res.message);
      return;
    }
    applyResult(res.state);
    useToastStore.getState().success(
      `تم استرجاع ${res.state.pageRestored ?? 0} حقلاً عاماً — أعد التحقق النهائي بعد المعالجة`,
    );
  };

  const phase = state?.phase ?? "idle";
  const previewDone = phase === "previewed";
  const conflicts = state?.conflicts ?? 0;
  const invalid = state?.invalid ?? 0;
  const resolutionSaved = Boolean(state?.resolution);
  const cleanedEverything = (state?.needsCleanup ?? 0) === 0 && phase === "moved";
  const records = state?.records ?? null;
  const verification = state?.verification ?? null;
  const canRestore =
    phase === "completed" || (records?.cleanup_failed ?? 0) > 0;
  const issues = [...(state?.issues ?? [])];
  const errors = state?.errors ?? [];

  return (
    <section className="glass rounded-2xl p-5" dir="rtl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold">
            <ShieldCheck className="size-4 text-primary" /> ترحيل عمولات المطاعم
          </h3>
          <p className="mt-1 max-w-2xl text-[11px] leading-5 text-foreground-muted">
            ينقل <code className="font-mono">restaurants.commissionPercent</code> العام إلى
            <code className="mx-1 font-mono">restaurantSettings.commissionPercent</code> الخاص،
            ويتحقق من مطابقة كل قيمة قبل حذف الحقل العام. لا تُحذف أي قيمة قبل نجاح النقل
            والتحقق، والـfallback القديم يبقى فعّالاً حتى إعلان الاكتمال.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-secondary px-2 py-1 text-[10px] font-bold text-foreground-muted">
            المرحلة: {PHASE_LABELS[phase]}
          </span>
          {state?.legacyFallbackActive ? (
            <span className="rounded-lg bg-warning/15 px-2 py-1 text-[10px] font-bold text-warning">
              fallback القديم مفعّل
            </span>
          ) : (
            <span className="rounded-lg bg-success/15 px-2 py-1 text-[10px] font-bold text-success">
              مصدر العمولة: المستند الخاص فقط
            </span>
          )}
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy !== null}
            className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-2.5 py-1 text-[11px] font-bold text-foreground-muted disabled:opacity-50"
          >
            <RefreshCw className="size-3.5" /> تحديث الحالة
          </button>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-[11px] font-bold text-danger">
          {error}
        </p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["مطاعم مفحوصة", state?.scanned ?? 0],
          ["تحتاج نقل", state?.needsMove ?? 0],
          ["تحتاج تنظيف", state?.needsCleanup ?? 0],
          ["تعارضات", state?.conflicts ?? 0],
          ["قيم غير صالحة", state?.invalid ?? 0],
          ["مطاعم بلا عمولة (افتراضي)", state?.noValue ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl bg-secondary p-3">
            <p className="text-[10px] font-bold text-foreground-muted">{label}</p>
            <p className="mt-1 text-lg font-extrabold text-primary">{Number(value) || 0}</p>
          </div>
        ))}
      </div>

      {records && (
        <div className="mt-3">
          <p className="mb-2 text-[10px] font-bold text-foreground-muted">
            حالة السجلات لكل مطعم (لا يُعلن الاكتمال إلا عندما تصبح كل السجلات completed)
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {[
              ["بانتظار المعالجة", records.pending, "text-foreground-muted"],
              ["منقولة", records.moved, "text-primary"],
              ["تعارض", records.conflict, "text-warning"],
              ["غير صالحة", records.invalid, "text-danger"],
              ["فشل تنظيف", records.cleanup_failed, "text-danger"],
              ["متحققة", records.verified, "text-success"],
              ["مكتملة", records.completed, "text-success"],
            ].map(([label, value, cls]) => (
              <div key={String(label)} className="rounded-lg bg-secondary px-2 py-1.5">
                <p className="text-[9px] font-bold text-foreground-muted">{label}</p>
                <p className={`mt-0.5 text-sm font-extrabold ${cls}`}>{Number(value) || 0}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {verification && (
        <div
          className={`mt-3 rounded-xl px-3 py-2 text-[11px] font-bold ${
            verification.canComplete ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
          }`}
        >
          آخر تحقق ({new Date(verification.at).toLocaleString("ar-EG")}): {verification.totalRestaurants} مطعماً ·{" "}
          {verification.publicFieldsRemaining} حقلاً عاماً متبقياً · {verification.completedRecords} سجلاً مكتملاً ·{" "}
          {verification.mismatches} حالة عدم تطابق
          {verification.canComplete ? " — يمكن إقفال الترحيل" : " — لا يمكن الإقفال قبل تصفيرها"}
        </div>
      )}

      {busy && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-primary/10 px-3 py-2 text-[11px] font-bold text-primary">
          <Loader2 className="size-4 animate-spin" />
          جارٍ التنفيذ على الخادم… لا تغلق الصفحة (يمكنك الاستئناف لاحقاً من نفس النقطة)
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void runPaged("preview", { restart: true })}
          disabled={busy !== null || phase === "moving" || phase === "cleaning" || phase === "completed"}
          className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-[11px] font-bold text-foreground disabled:opacity-50"
        >
          <ScanLine className="size-3.5" /> فحص أولي (Dry Run)
        </button>
        <button
          type="button"
          onClick={() => void runPaged("move")}
          disabled={busy !== null || !previewDone || !state?.previewToken}
          className="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
          title={!previewDone ? "أكمل الفحص الأولي أولاً" : "نقل القيم إلى المستند الخاص"}
        >
          <Play className="size-3.5" /> بدء/استئناف النقل
        </button>
        <button
          type="button"
          onClick={() => void runPaged("cleanup")}
          disabled={
            busy !== null ||
            phase !== "moved" ||
            (conflicts > 0 && !resolutionSaved) ||
            invalid > 0
          }
          className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-3 py-1.5 text-[11px] font-bold text-foreground disabled:opacity-50"
          title={
            invalid > 0
              ? "صحّح القيم غير الصالحة من تبويب المطاعم أولاً"
              : conflicts > 0 && !resolutionSaved
                ? "احسم التعارضات أولاً"
                : "حذف الحقل العام بعد التأكد من القيمة الخاصة"
          }
        >
          <Trash2 className="size-3.5" /> تنظيف الحقل العام
        </button>
        <button
          type="button"
          onClick={() => void verify()}
          disabled={busy !== null || (phase !== "moved" && phase !== "cleaning") || (conflicts > 0 && !resolutionSaved)}
          className="flex items-center gap-1 rounded-lg bg-success px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
          title="فحص كامل قبل إعلان الاكتمال"
        >
          <CheckCircle2 className="size-3.5" /> تحقق نهائي
        </button>
        <button
          type="button"
          onClick={() => void restore()}
          disabled={busy !== null || !canRestore}
          className="rounded-lg border border-warning/50 px-2.5 py-1.5 text-[10px] font-bold text-warning disabled:opacity-40"
          title={
            canRestore
              ? "إعادة الحقل العام لمن فشل تنظيفه (لا يغيّر قيمة العمولة)"
              : "متاح بعد الاكتمال أو عند وجود سجلات فشل تنظيف"
          }
        >
          استرجاع الحقل العام
        </button>
        <button
          type="button"
          onClick={() => void reset()}
          disabled={busy !== null}
          className="rounded-lg px-2 py-1.5 text-[10px] font-bold text-foreground-muted underline disabled:opacity-50"
        >
          إعادة ضبط المسار
        </button>
      </div>

      {conflicts > 0 && (
        <div className="mt-4 rounded-xl border border-warning/40 bg-warning/10 p-3">
          <p className="flex items-center gap-1 text-[11px] font-bold text-warning">
            <AlertTriangle className="size-3.5" /> {conflicts} مطعماً له قيمة عامة تخالف القيمة
            الخاصة المحفوظة
          </p>
          <p className="mt-1 text-[10px] leading-5 text-foreground-muted">
            اختر القرار الذي سيُطبَّق أثناء التنظيف: الإبقاء على القيمة الخاصة المحفوظة (الأكثر
            أماناً — لا يغيّر عمولة أي مطعم)، أو اعتماد القيمة العامة القديمة (يستبدل القيمة
            الخاصة).
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] font-bold">
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="commission-resolution"
                checked={resolution === "keepPrivate"}
                onChange={() => setResolution("keepPrivate")}
              />
              الإبقاء على الخاصة
            </label>
            <label className="flex items-center gap-1">
              <input
                type="radio"
                name="commission-resolution"
                checked={resolution === "keepPublic"}
                onChange={() => setResolution("keepPublic")}
              />
              اعتماد العامة
            </label>
            <button
              type="button"
              onClick={() => void resolveConflicts()}
              disabled={busy !== null}
              className="rounded-lg bg-warning px-2.5 py-1 text-[10px] font-bold text-black disabled:opacity-50"
            >
              حفظ قرار الحل
            </button>
            {resolutionSaved && (
              <span className="text-[10px] font-bold text-success">
                محفوظ: {state?.resolution === "keepPublic" ? "اعتماد العامة" : "الإبقاء على الخاصة"}
              </span>
            )}
          </div>
        </div>
      )}

      {invalid > 0 && (
        <p className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-[11px] font-bold text-danger">
          {invalid} مطعماً له قيمة عمولة عامة غير صالحة (خارج 0–100 أو ليست رقماً). صحّحها من تبويب
          «المطاعم» (تُكتب في المستند الخاص) ثم أعد الفحص — لن يُعلن الاكتمال قبل ذلك.
        </p>
      )}

      {issues.length > 0 && (
        <details className="mt-4 rounded-xl bg-secondary p-3">
          <summary className="cursor-pointer text-[11px] font-bold">
            الحالات التي تحتاج مراجعة ({issues.length}
            {state?.issuesTruncated ? "+ — القائمة مختصرة" : ""})
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[420px] text-right text-[10px]">
              <thead className="text-foreground-muted">
                <tr className="border-b border-glass-border">
                  <th className="p-1.5">المطعم</th>
                  <th className="p-1.5">الحالة</th>
                  <th className="p-1.5">العامة</th>
                  <th className="p-1.5">الخاصة</th>
                </tr>
              </thead>
              <tbody>
                {issues.slice(0, 40).map((issue) => (
                  <tr key={`${issue.restaurantId}-${issue.kind}`} className="border-b border-glass-border/40">
                    <td className="p-1.5 font-mono">{issue.restaurantId}</td>
                    <td className="p-1.5">{issueKindLabel(issue.kind)}</td>
                    <td className="p-1.5">{issue.publicValue ?? "—"}</td>
                    <td className="p-1.5">{issue.privateValue ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {errors.length > 0 && (
        <details className="mt-3 rounded-xl bg-danger/10 p-3" open>
          <summary className="cursor-pointer text-[11px] font-bold text-danger">
            أخطاء دفعات سابقة ({errors.length}) — أعد المحاولة من نفس الزر
          </summary>
          <ul className="mt-2 space-y-1 text-[10px] text-danger">
            {errors.slice(-10).map((e, i) => (
              <li key={`${e.restaurantId}-${i}`} className="font-mono">
                {e.restaurantId}: {e.message || e.kind}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="mt-4 grid gap-2 text-[10px] leading-5 text-foreground-muted sm:grid-cols-2">
        <p>
          آخر التقدم: نُقل {state?.moved ?? 0} من {state?.needsMove ?? 0} متبقياً · نُظّف{" "}
          {state?.cleaned ?? 0} حقل عام · عولجت {state?.resolvedConflicts ?? 0} حالة تعارض.
        </p>
        <p>
          {cleanedEverything && conflicts === 0
            ? "كل القيم الخاصة مطابقة — اضغط «تحقق نهائي» لإقفال الترحيل."
            : state?.completedAt
              ? `اكتمل في ${new Date(state.completedAt).toLocaleString("ar-EG")}`
              : "الترحيل لم يُقفل بعد؛ عمولة التسليم تستخدم المستند الخاص أولاً ثم fallback القديم."}
        </p>
      </div>
    </section>
  );
}
