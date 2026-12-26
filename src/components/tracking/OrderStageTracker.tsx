// src/components/tracking/OrderStageTracker.tsx
// ============================================================================
// التعديل: أُضيفت مرحلة "Accepted" (كانت غائبة تماماً) — قبلها كان أي طلب
// بحالة Accepted يُعرض بصرياً وكأنه لا يزال "Pending" لأن findIndex كانت
// ترجع -1 ويُصحَّح إلى 0 (أول مرحلة) بدل مكانه الحقيقي بالتسلسل.
// ============================================================================

"use client";

import { motion } from "framer-motion";
import type { OrderStatus } from "@/types/database";

const STAGES: {
  status: OrderStatus;
  titleAr: string;
  titleEn: string;
  icon: string;
}[] = [
  {
    status: "Pending",
    titleAr: "تم استلام الطلب",
    titleEn: "Order Received",
    icon: "📝",
  },
  {
    status: "Accepted",
    titleAr: "المطعم وافق على طلبك",
    titleEn: "Order Accepted",
    icon: "👍",
  },
  {
    status: "Preparing",
    titleAr: "المطبخ يجهز طلبك",
    titleEn: "Kitchen Preparing",
    icon: "🍳",
  },
  {
    status: "Ready",
    titleAr: "طلبك جاهز، بانتظار المندوب",
    titleEn: "Ready for Pickup",
    icon: "📦",
  },
  {
    status: "Assigned",
    titleAr: "أُسند مندوب لطلبك",
    titleEn: "Courier Assigned",
    icon: "🧑‍✈️",
  },
  {
    status: "PickedUp",
    titleAr: "المندوب استلم طلبك",
    titleEn: "Picked Up",
    icon: "🛍️",
  },
  {
    status: "OnTheWay",
    titleAr: "السائق في الطريق إليك",
    titleEn: "On The Way",
    icon: "🛵",
  },
  {
    status: "Delivered",
    titleAr: "وصل طلبك!",
    titleEn: "Delivered",
    icon: "🎉",
  },
];

type OrderStageTrackerProps = {
  status: OrderStatus;
  scheduledFor?: number | null;
};

function ScooterCartoon() {
  return (
    <motion.div
      className="relative mx-auto mt-4 flex h-24 w-full max-w-[220px] items-end justify-center"
      aria-hidden
    >
      <div className="absolute bottom-3 h-2 w-full rounded-full bg-foreground/10" />
      <motion.div
        className="relative z-10 text-5xl"
        animate={{ y: [0, -8, 0], x: [0, 6, 0] }}
        transition={{ duration: 1.2, repeat: Infinity, ease: "easeInOut" }}
      >
        🛵
      </motion.div>
      <motion.span
        className="absolute bottom-6 left-6 size-2 rounded-full bg-primary/70"
        animate={{ opacity: [0.2, 0.8, 0.2], x: [-4, 8] }}
        transition={{ duration: 0.9, repeat: Infinity }}
      />
      <motion.span
        className="absolute bottom-8 left-10 size-1.5 rounded-full bg-primary/50"
        animate={{ opacity: [0.1, 0.6, 0.1], x: [-2, 10] }}
        transition={{ duration: 1.1, repeat: Infinity, delay: 0.2 }}
      />
    </motion.div>
  );
}

function RejectedView() {
  return (
    <motion.div
      className="glass overflow-hidden rounded-3xl p-5 text-center"
      dir="rtl"
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
    >
      <div className="mb-3 text-6xl">🙏</div>
      <h2 className="text-xl font-extrabold text-primary">اعتذر المطعم عن طلبك</h2>
      <p className="mt-1 text-sm text-foreground-muted">
        لم يتمكن المطعم من قبول الطلب هذه المرة. لم يُخصم منك أي مبلغ نقدي.
      </p>
      <p className="mt-3 text-xs text-foreground-muted">
        جرّب مطعماً آخر أو أعد المحاولة لاحقاً.
      </p>
    </motion.div>
  );
}

function CancelledView() {
  return (
    <motion.div
      className="glass overflow-hidden rounded-3xl p-5 text-center"
      dir="rtl"
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
    >
      <motion.div
        className="text-6xl mb-3"
        animate={{ rotate: [0, -10, 10, 0] }}
        transition={{ duration: 0.5, delay: 0.2 }}
      >
        ❌
      </motion.div>
      <h2 className="text-xl font-extrabold text-primary">تم إلغاء الطلب</h2>
      <p className="text-sm text-foreground-muted mt-1">
        نأسف، تم إلغاء طلبك. يمكنك طلب وجبة جديدة.
      </p>
      <p className="text-xs text-foreground-muted mt-3">
        إذا كان لديك استفسار، تواصل مع الدعم.
      </p>
    </motion.div>
  );
}

export function OrderStageTracker({ status, scheduledFor }: OrderStageTrackerProps) {
  // ✅ شاشة الإلغاء
  if (status === "Cancelled") {
    return <CancelledView />;
  }
  if (status === "Rejected") {
    return <RejectedView />;
  }

  // ✅ الطلب المجدول لا يبدأ مراحل المطبخ بعد — لا نعرضه كأنه Pending.
  if (status === "Scheduled") {
    return (
      <div className="glass rounded-3xl p-5 text-center" dir="rtl">
        <div className="text-5xl">🗓️</div>
        <h2 className="mt-2 text-xl font-extrabold text-foreground">طلبك مجدول</h2>
        <p className="mt-1 text-sm text-foreground-muted">
          {scheduledFor
            ? `موعد التوصيل المطلوب: ${new Date(scheduledFor).toLocaleString("ar-EG")}`
            : "سيُحرَّر طلبك للمطبخ في الوقت المناسب."}
        </p>
        <p className="mt-2 text-xs text-foreground-muted">
          يبدأ المطبخ التحضير تلقائياً قبل الموعد حسب وقت التحضير والتوصيل.
        </p>
      </div>
    );
  }

  const activeIndex = Math.max(
    0,
    STAGES.findIndex((s) => s.status === status),
  );
  return (
    <div className="glass overflow-hidden rounded-3xl p-5" dir="rtl">
      <p className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
        حالة الطلب
      </p>
      <h2 className="mt-1 text-xl font-extrabold text-foreground">
        {STAGES[activeIndex]?.titleAr}
      </h2>
      <p className="text-sm text-foreground-muted">
        {STAGES[activeIndex]?.titleEn}
      </p>

      {(status === "OnTheWay" || status === "PickedUp") && <ScooterCartoon />}
      {status === "Delivered" && (
        <motion.div
          className="mt-4 text-center text-5xl"
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 320, damping: 18 }}
        >
          🎉
        </motion.div>
      )}

      <div className="relative mt-6 mb-2 px-1">
        <ul className="relative grid grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-8">
          {STAGES.map((stage, i) => {
            const done = i <= activeIndex;
            const current = i === activeIndex;
            return (
              <li
                key={stage.status}
                className="flex flex-col items-center gap-2"
              >
                <motion.span
                  animate={{
                    scale: current ? 1.15 : 1,
                    backgroundColor: done
                      ? "rgb(0, 200, 83)"
                      : "rgba(255,255,255,0.08)",
                  }}
                  transition={{ type: "spring", stiffness: 350, damping: 20 }}
                  className={`flex size-9 items-center justify-center rounded-full text-sm shadow-sm ${current ? "pulse-ring" : ""}`}
                >
                  {stage.icon}
                </motion.span>
                <span
                  className={`text-center text-[10px] font-bold leading-tight transition-colors ${
                    current ? "text-primary" : done ? "text-foreground" : "text-foreground-muted"
                  }`}
                >
                  {stage.titleAr}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
