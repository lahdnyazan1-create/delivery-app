// src/components/reviews/DetailedRatingDialog.tsx
// ============================================================================
// ✅ نافذة تقييم مفصّلة:
//    • تقييم المطعم: نجوم عامة + جودة الطعام + دقة الطلب + التغليف.
//    • تقييم المندوب: نجوم عامة + التعامل + الالتزام بالوقت + المظهر/المهنية.
//    • التعليق اختياري، وتقييم واحد لكل نوع لكل طلب، ولصاحب الطلب المُسلَّم فقط
//      (كل ذلك مفروض على الخادم في rateOrderDetailed).
// ============================================================================
"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Star, X, Send, Loader2, Info } from "lucide-react";
import { rateOrderDetailed } from "@/lib/rewards";
import { useToastStore } from "@/store/useToastStore";
import { playSuccessChime, vibrate } from "@/lib/feedback";

export type RatingTarget = "restaurant" | "driver";

const SCORE_LABELS: Record<string, string> = {
  foodQuality: "جودة الطعام",
  orderAccuracy: "دقة الطلب",
  packaging: "التغليف",
  communication: "التعامل والتواصل",
  punctuality: "الالتزام بالوقت",
  professionalism: "المهنية والمظهر",
};

const TARGET_TITLES: Record<RatingTarget, { title: string; subtitle: string }> = {
  restaurant: { title: "كيف كانت تجربتك مع المطعم؟", subtitle: "تقييمك يساعد الآخرين على الاختيار" },
  driver: { title: "كيف كان المندوب؟", subtitle: "تقييمك يحسّن جودة التوصيل" },
};

function StarRow({
  value, onChange, label, size = "lg",
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  size?: "lg" | "sm";
}) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <div className="flex items-center justify-between gap-2" dir="rtl">
      <span className={`${size === "lg" ? "text-sm font-bold" : "text-[11px] font-semibold text-foreground-muted"}`}>
        {label}
      </span>
      <div className="flex flex-row-reverse gap-0.5" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={value === star}
            aria-label={`${label}: ${star}`}
            onMouseEnter={() => setHover(star)}
            onMouseLeave={() => setHover(0)}
            onClick={() => {
              vibrate(10);
              onChange(star);
            }}
            className="p-0.5"
          >
            <Star
              className={`${size === "lg" ? "size-8" : "size-5"} transition-transform ${
                star <= shown ? "scale-105 fill-amber-400 text-amber-400" : "text-foreground/25"
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

export function DetailedRatingDialog({
  orderId,
  targetType,
  targetName,
  subScores,
  open,
  onClose,
  onDone,
}: {
  orderId: string;
  targetType: RatingTarget;
  targetName: string;
  subScores: string[];
  open: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [stars, setStars] = useState(0);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const toast = useToastStore((s) => s.success);

  useEffect(() => {
    if (open) {
      setStars(0);
      setScores({});
      setComment("");
      setBusy(false);
      setDone(false);
      setError("");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, busy]);

  const submit = async () => {
    if (stars < 1 || busy) return;
    setBusy(true);
    setError("");
    const result = await rateOrderDetailed({
      orderId,
      targetType,
      stars,
      comment: comment.trim(),
      scores,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone(true);
    playSuccessChime();
    vibrate([20, 40, 20]);
    toast("شكراً لك — تم حفظ تقييمك");
    onDone?.();
    setTimeout(() => onClose(), 1200);
  };

  const meta = TARGET_TITLES[targetType];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => !busy && onClose()}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={meta.title}
            initial={{ y: 60, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 60, opacity: 0 }}
            transition={{ type: "spring", damping: 24, stiffness: 240 }}
            onClick={(e) => e.stopPropagation()}
            className="glass w-full max-w-md rounded-t-3xl p-5 sm:rounded-3xl"
            dir="rtl"
          >
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="text-base font-extrabold text-foreground">{meta.title}</p>
                <p className="text-[11px] text-foreground-muted">
                  {targetName ? `${targetName} — ` : ""}{meta.subtitle}
                </p>
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                disabled={busy}
                className="no-select touch-target flex size-10 items-center justify-center rounded-xl text-foreground-muted"
                aria-label="إغلاق"
              >
                <X className="size-5" />
              </button>
            </div>

            {done ? (
              <div className="py-8 text-center">
                <p className="text-2xl">🎉</p>
                <p className="mt-2 text-sm font-bold">تم إرسال تقييمك</p>
                <p className="mt-1 text-[11px] text-foreground-muted">رأيك يُحسّن الخدمة للجميع.</p>
              </div>
            ) : (
              <>
                <div className="mb-4 flex flex-col items-center gap-1">
                  <StarRow value={stars} onChange={setStars} label="التقييم العام" />
                  <p className="text-[11px] text-foreground-muted">
                    {stars === 0 ? "اختر عدد النجوم" : ["", "ضعيف", "مقبول", "جيد", "جيد جداً", "ممتاز 🎉"][stars]}
                  </p>
                </div>

                {subScores.length > 0 && (
                  <div className="mb-4 space-y-2 rounded-2xl bg-secondary/60 p-3">
                    <p className="text-[11px] font-bold text-foreground-muted">تفاصيل (اختيارية)</p>
                    {subScores.map((key) => (
                      <StarRow
                        key={key}
                        size="sm"
                        label={SCORE_LABELS[key] || key}
                        value={scores[key] || 0}
                        onChange={(v) => setScores((prev) => ({ ...prev, [key]: v }))}
                      />
                    ))}
                  </div>
                )}

                <label className="mb-1 block text-[11px] font-bold text-foreground-muted">
                  ملاحظة (اختيارية — حتى 300 حرف)
                </label>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value.slice(0, 300))}
                  rows={2}
                  placeholder="ما الذي أعجبك؟ وما يمكن تحسينه؟"
                  className="mb-1 w-full resize-none rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none"
                />
                <p className="mb-3 text-[10px] text-foreground-muted">{comment.length}/300</p>

                {error && (
                  <p className="mb-3 rounded-xl bg-danger/10 px-3 py-2 text-[11px] font-bold text-danger" role="alert">
                    {error}
                  </p>
                )}

                <p className="mb-3 flex items-start gap-1 text-[10px] text-foreground-muted">
                  <Info className="mt-0.5 size-3 shrink-0" />
                  يُنشر اسمك الأول فقط مع التقييم. يمكنك تقييم كل طلب مرة واحدة لكل نوع.
                </p>

                <button
                  type="button"
                  onClick={submit}
                  disabled={stars < 1 || busy}
                  className="no-select touch-target flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-50"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                  إرسال التقييم
                </button>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
