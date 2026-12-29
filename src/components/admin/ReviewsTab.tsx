// src/components/admin/ReviewsTab.tsx
// ============================================================================
// ✅ طابور مراجعة التقييمات: أحدث تقييمات المطاعم والمندوبين مع إمكانية
//    الإخفاء/الإظهار بصلاحية إدارية وسبب إلزامي (moderateRating).
//    لا تُعرض بيانات شخصية حساسة — اسم العميل لا يُقرأ هنا إلا كمعرّف مختصر.
// ============================================================================
"use client";

import { useCallback, useEffect, useState } from "react";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Star, Loader2, RefreshCw, EyeOff, Eye, AlertCircle, Quote } from "lucide-react";
import { moderateRating } from "@/lib/rewards";
import { useToastStore } from "@/store/useToastStore";

interface ModerationRow {
  id: string;
  targetType: "restaurant" | "driver";
  stars: number;
  comment: string;
  hidden: boolean;
  reports: number;
  restaurantId?: string | null;
  courierId?: string | null;
  scores?: Record<string, number>;
  createdAt: number;
}

const SCORE_LABELS: Record<string, string> = {
  foodQuality: "الطعام",
  orderAccuracy: "الدقة",
  packaging: "التغليف",
  communication: "التعامل",
  punctuality: "الالتزام",
  professionalism: "المهنية",
};

export function ReviewsTab() {
  const toast = useToastStore();
  const [rows, setRows] = useState<ModerationRow[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "empty">("loading");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "restaurant" | "driver" | "reported">("all");

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      const [restaurantSnap, driverSnap] = await Promise.all([
        getDocs(query(collection(db, "ratings"), orderBy("createdAt", "desc"), limit(60))),
        getDocs(query(collection(db, "driverRatings"), orderBy("createdAt", "desc"), limit(60))),
      ]);
      const mapped: ModerationRow[] = [
        ...restaurantSnap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id, targetType: "restaurant" as const, stars: Number(v.stars) || 0,
            comment: String(v.comment || ""), hidden: v.hidden === true,
            reports: Number(v.reports) || 0, restaurantId: v.restaurantId || null,
            scores: (v.scores || {}) as Record<string, number>,
            createdAt: v.createdAt?.toMillis?.() || 0,
          };
        }),
        ...driverSnap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id, targetType: "driver" as const, stars: Number(v.stars) || 0,
            comment: String(v.comment || ""), hidden: v.hidden === true,
            reports: Number(v.reports) || 0, courierId: v.courierId || null,
            scores: (v.scores || {}) as Record<string, number>,
            createdAt: v.createdAt?.toMillis?.() || 0,
          };
        }),
      ].sort((a, b) => b.createdAt - a.createdAt);

      setRows(mapped);
      setStatus(mapped.length === 0 ? "empty" : "ready");
    } catch {
      setError("تعذّر تحميل التقييمات — تحقّق من صلاحياتك.");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleHidden = async (row: ModerationRow) => {
    const reason = window.prompt(
      row.hidden ? "سبب إعادة إظهار التقييم (إلزامي):" : "سبب إخفاء التقييم (إلزامي):",
    );
    if (reason === null) return;
    if (reason.trim().length < 3) {
      toast.error("السبب مطلوب (3 أحرف على الأقل)");
      return;
    }
    setBusyId(`${row.targetType}:${row.id}`);
    const result = await moderateRating(row.id, row.targetType, !row.hidden, reason.trim());
    setBusyId(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success(row.hidden ? "تم إظهار التقييم" : "تم إخفاء التقييم");
    setRows((prev) => prev.map((r) => (r.id === row.id && r.targetType === row.targetType ? { ...r, hidden: !r.hidden } : r)));
  };

  const visible = rows.filter((row) => {
    if (filter === "restaurant") return row.targetType === "restaurant";
    if (filter === "driver") return row.targetType === "driver";
    if (filter === "reported") return row.reports > 0;
    return true;
  });

  if (status === "loading") {
    return (
      <div className="glass rounded-2xl p-6 text-sm text-foreground-muted">
        <Loader2 className="mb-2 size-5 animate-spin" /> جارٍ تحميل التقييمات…
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="glass rounded-2xl p-6">
        <p className="flex items-center gap-1.5 text-sm font-bold text-danger">
          <AlertCircle className="size-4" /> {error}
        </p>
        <button
          type="button"
          onClick={load}
          className="mt-3 flex items-center gap-1 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white"
        >
          <RefreshCw className="size-3.5" /> إعادة المحاولة
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Star className="size-5 text-primary" /> مراجعة التقييمات
        </h2>
        <div className="flex items-center gap-2">
          {([
            ["all", "الكل"], ["restaurant", "المطاعم"], ["driver", "المندوبون"], ["reported", "مُبلَّغ عنها"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${filter === key ? "bg-primary text-white" : "bg-secondary text-foreground-muted"}`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={load}
            className="flex items-center gap-1 rounded-xl bg-secondary px-3 py-2 text-xs font-bold text-foreground-muted"
          >
            <RefreshCw className="size-3.5" />
          </button>
        </div>
      </div>

      {status === "empty" || visible.length === 0 ? (
        <div className="glass rounded-2xl px-4 py-10 text-center">
          <p className="text-sm font-bold">لا توجد تقييمات</p>
          <p className="mt-1 text-xs text-foreground-muted">
            تظهر هنا تقييمات المطاعم والمندوبين بعد تسليم الطلبات.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((row) => {
            const key = `${row.targetType}:${row.id}`;
            return (
              <li key={key} className={`glass rounded-2xl p-4 ${row.hidden ? "opacity-60" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-bold">
                      {row.targetType === "restaurant" ? "مطعم" : "مندوب"}
                      <span className="flex">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={`size-3.5 ${n <= row.stars ? "fill-amber-400 text-amber-400" : "text-foreground/20"}`}
                          />
                        ))}
                      </span>
                      {row.reports > 0 && (
                        <span className="rounded-full bg-danger/15 px-2 py-0.5 text-[10px] font-bold text-danger">
                          {row.reports} بلاغ
                        </span>
                      )}
                      {row.hidden && (
                        <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold text-foreground-muted">
                          مخفي
                        </span>
                      )}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-foreground-muted">
                      {row.targetType === "restaurant" ? row.restaurantId : row.courierId} · {row.id.slice(0, 10)}…
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleHidden(row)}
                    disabled={busyId === key}
                    className={`flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-bold ${
                      row.hidden ? "bg-accent/15 text-accent" : "bg-danger/10 text-danger"
                    } disabled:opacity-50`}
                  >
                    {busyId === key ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : row.hidden ? (
                      <Eye className="size-3.5" />
                    ) : (
                      <EyeOff className="size-3.5" />
                    )}
                    {row.hidden ? "إظهار" : "إخفاء"}
                  </button>
                </div>

                {row.comment && (
                  <p className="mt-2 flex items-start gap-1.5 rounded-xl bg-secondary px-3 py-2 text-xs text-foreground">
                    <Quote className="mt-0.5 size-3 shrink-0 text-foreground-muted" />
                    {row.comment}
                  </p>
                )}

                {row.scores && Object.keys(row.scores).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(row.scores).map(([key2, value]) => (
                      <span key={key2} className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-foreground-muted">
                        {SCORE_LABELS[key2] || key2}: {value}/5
                      </span>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
