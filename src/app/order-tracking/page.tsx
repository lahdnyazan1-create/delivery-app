// src/app/order-tracking/page.tsx
// ============================================================================
// التعديلات:
// - ✅ أُضيفت "Accepted" لقائمة STEPS (كانت غائبة، نفس باق OrderStageTracker)
// - ✅ عرض deliveryAddressDetails بدل deliveryAddress المهجور
// - ✅ fallback: لو المستخدم عمل Refresh للصفحة، activeOrder بالمتجر بيصير
//   null (غير محفوظ محلياً)، فنجيب أحدث طلب غير منتهٍ من قائمة orders
//   (اللي بتوصل عبر subscribeToOrders) بدل ما نقول "لا يوجد طلب نشط" بالغلط
// ============================================================================

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Phone, XCircle, Star, MessageCircle, Headphones, PencilLine, FileText, Store, HandCoins, Loader2 } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { OrderStageTracker } from "@/components/tracking/OrderStageTracker";
import { DetailedRatingDialog } from "@/components/reviews/DetailedRatingDialog";
import { OrderChat } from "@/components/chat/OrderChat";
import { useAppStore } from "@/store/useAppStore";
import { useToastStore } from "@/store/useToastStore";
import { formatPrice } from "@/constants/currency";
import { editOrder as editOrderApi } from "@/lib/orders";
import { useFeatures } from "@/lib/features";
import { confirmPickupOrder } from "@/lib/rewards";
import type { OrderStatus } from "@/types/database";
import {
  SUPPORT_WHATSAPP,
  orderWhatsAppMessage,
  whatsappUrl,
} from "@/lib/contact";

const STEPS: OrderStatus[] = [
  "Pending",
  "Accepted",
  "Preparing",
  "Ready",
  "Assigned",
  "PickedUp",
  "OnTheWay",
  "Delivered",
];

// ✅ دورة حياة طلب الاستلام من المطعم (بلا مندوب ولا توصيل)
const PICKUP_STEPS: OrderStatus[] = ["Pending", "Accepted", "Preparing", "Ready", "Delivered"];

const STEP_LABELS: Record<OrderStatus, string> = {
  Scheduled: "طلب مجدول",
  Pending: "قيد الانتظار",
  Accepted: "تم القبول من المطعم",
  Rejected: "رفض المطعم الطلب",
  Preparing: "قيد التحضير",
  Ready: "جاهز للتوصيل",
  Assigned: "أُسند لمندوب",
  PickedUp: "المندوب استلم الطعام",
  OnTheWay: "في الطريق إليك",
  Delivered: "تم التوصيل",
  Cancelled: "ملغي",
};

export default function OrderTrackingPage() {
  const router = useRouter();
  const {
    activeOrder,
    orders,
    setActiveOrder,
    user,
    subscribeToOrders,
    updateOrderStatus,
  } = useAppStore();
  const [cancelling, setCancelling] = useState(false);
  const [courierPhone, setCourierPhone] = useState<string | null>(null);
  // ✅ نافذة التقييم بعد استلام الطلب — تفتح تلقائياً مرة واحدة عند أول
  //    وصول للحالة Delivered بلا ratedAt، ويقدر المستخدم يعود إليها بزر
  const [ratingOpen, setRatingOpen] = useState(false);
  const [driverRatingOpen, setDriverRatingOpen] = useState(false);
  const [pickupBusy, setPickupBusy] = useState(false);
  const [pickupError, setPickupError] = useState("");
  const [pickupDone, setPickupDone] = useState(false);
  const { features } = useFeatures();
  // ✅ تعديل الطلب بعد إنشائه (عنوان/ملاحظات/جدولة) — بحدود الخادم
  const [editOpen, setEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editForm, setEditForm] = useState({ address: "", notes: "", scheduledFor: "" });
  const ratingPromptShownRef = useRef<string | null>(null);

  // ✅ فتح نافذة التقييم تلقائياً فور تسليم الطلب (قبل أن يغادرها المستخدم)
  useEffect(() => {
    if (
      activeOrder?.status === "Delivered" &&
      activeOrder.id &&
      !activeOrder.ratedAt &&
      ratingPromptShownRef.current !== activeOrder.id
    ) {
      ratingPromptShownRef.current = activeOrder.id;
      setRatingOpen(true);
    }
  }, [activeOrder?.status, activeOrder?.id, activeOrder?.ratedAt]);

  // ✅ هاتف المندوب ينسخه الخادم إلى مستند الطلب عند الاستلام، فلا حاجة
  //    لقراءة ملف المندوب من العميل (كانت القواعد تسمح بقراءة هاتف كل المندوبين).
  useEffect(() => {
    setCourierPhone(
      activeOrder?.status === "OnTheWay" || activeOrder?.status === "PickedUp"
        ? activeOrder?.courierPhone || null
        : null,
    );
  }, [activeOrder?.courierPhone, activeOrder?.status]);

  // ✅ إلغاء الطلب — الخادم يسمح للزبون صاحب الطلب بالإلغاء قبل التحضير
  const handleCancel = async () => {
    if (!activeOrder) return;
    const ok = await useToastStore.getState().confirm({
      title: "إلغاء الطلب؟",
      message: "سيتم إلغاء طلبك نهائياً ولا يمكن التراجع.",
      confirmText: "نعم، إلغاء الطلب",
      danger: true,
    });
    if (!ok) return;
    setCancelling(true);
    const result = await updateOrderStatus(activeOrder.id, "Cancelled");
    setCancelling(false);
    if (result.ok) {
      useToastStore.getState().success("تم إلغاء الطلب");
      setActiveOrder(null);
    } else {
      useToastStore.getState().error(result.message || "تعذّر الإلغاء");
    }
  };

  // ✅ فتح نافذة التعديل بقيم الطلب الحالية
  const openEdit = () => {
    if (!activeOrder) return;
    const scheduled = activeOrder.scheduledFor
      ? new Date(Number(activeOrder.scheduledFor)).toISOString().slice(0, 16)
      : "";
    setEditForm({
      address: activeOrder.deliveryAddressDetails || activeOrder.deliveryAddress || "",
      notes: (activeOrder as any).orderNotes || "",
      scheduledFor: scheduled,
    });
    setEditOpen(true);
  };

  const submitEdit = async () => {
    if (!activeOrder) return;
    const payload: {
      orderId: string;
      deliveryAddressDetails?: string;
      orderNotes?: string;
      scheduledFor?: number | null;
    } = { orderId: activeOrder.id };
    const address = editForm.address.trim();
    if (address.length >= 3 && address !== (activeOrder.deliveryAddressDetails || "")) {
      payload.deliveryAddressDetails = address;
    }
    if ((editForm.notes || "").trim() !== ((activeOrder as any).orderNotes || "")) {
      payload.orderNotes = editForm.notes.trim();
    }
    if (editForm.scheduledFor) {
      const ms = new Date(editForm.scheduledFor).getTime();
      if (Number.isFinite(ms)) payload.scheduledFor = ms;
    }
    if (
      payload.deliveryAddressDetails === undefined &&
      payload.orderNotes === undefined &&
      payload.scheduledFor === undefined
    ) {
      useToastStore.getState().info("لا تغييرات للحفظ");
      setEditOpen(false);
      return;
    }
    setEditBusy(true);
    const res = await editOrderApi(payload);
    setEditBusy(false);
    if (!res.ok) {
      useToastStore.getState().error(res.message);
      return;
    }
    useToastStore.getState().success(res.message);
    setEditOpen(false);
  };

  // ✅ يضمن وجود اشتراك مباشر بالطلبات حتى لو المستخدم فتح هذه الصفحة
  // مباشرة (رابط محفوظ / تحديث الصفحة) بدون المرور بشاشة السلة أولاً
  useEffect(() => {
    if (user?.uid) subscribeToOrders(user.uid, user.role);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  // ✅ عند تحديث الصفحة يفرغ activeOrder المؤقت بالمتجر — نعيد ربطه بأحدث
  // طلب غير منتهٍ (Delivered/Cancelled) من قائمة orders المشترك بها فعلياً
  useEffect(() => {
    if (!activeOrder && orders.length > 0) {
      const ongoing = orders.find(
        (o) =>
          o.status !== "Delivered" &&
          o.status !== "Cancelled" &&
          o.status !== "Rejected",
      );
      if (ongoing) setActiveOrder(ongoing);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrder, orders]);

  if (!activeOrder) {
    return (
      <AppShell hideNav>
        <button
          type="button"
          onClick={() => router.push("/")}
          className="no-select touch-target mb-4 inline-flex items-center gap-2 text-sm font-semibold text-foreground-muted"
        >
          <ArrowLeft className="size-4" /> العودة للرئيسية
        </button>
        <div className="glass rounded-3xl px-5 py-10 text-center">
          <p className="font-bold">لا يوجد طلب نشط</p>
          <p className="mt-2 text-sm text-foreground-muted">
            قم بطلب من سلتك لبدء التتبع المباشر.
          </p>
          <Link
            href="/cart"
            className="mt-4 inline-flex rounded-2xl bg-primary px-5 py-3 text-sm font-bold text-white"
          >
            الذهاب للسلة
          </Link>
        </div>
      </AppShell>
    );
  }

  const isPickupOrder = activeOrder.fulfillmentMode === "pickup";
  const activeSteps = isPickupOrder ? PICKUP_STEPS : STEPS;
  const stepIndex = activeSteps.indexOf(activeOrder.status);
  const isCancelled = activeOrder.status === "Cancelled";
  const canConfirmPickup = isPickupOrder && activeOrder.status === "Ready" && !pickupDone;
  const canRateRestaurant =
    activeOrder.status === "Delivered" && features.ratings.restaurantEnabled && !activeOrder.ratedAt;
  const canRateDriver =
    activeOrder.status === "Delivered"
    && !isPickupOrder
    && Boolean(activeOrder.courierId)
    && features.ratings.driverEnabled
    && !activeOrder.driverRatedAt;
  const statusHistory = activeOrder.statusHistory || [];
  const courierWhatsApp = whatsappUrl(
    activeOrder.courierPhone,
    orderWhatsAppMessage({
      orderId: activeOrder.id,
      restaurantName: activeOrder.restaurantName,
      statusLabel: STEP_LABELS[activeOrder.status],
      side: "customer",
    }),
  );
  const supportWhatsApp = whatsappUrl(
    SUPPORT_WHATSAPP,
    `مرحباً، أحتاج مساعدة بخصوص طلب #${activeOrder.id.slice(-6)}`,
  );
  const historyTime = (at: any): string => {
    const ms =
      at && typeof at === "object" && typeof at.toMillis === "function"
        ? at.toMillis()
        : typeof at === "number"
          ? at
          : null;
    if (!ms) return "";
    return new Date(ms).toLocaleString("ar-EG", {
      dateStyle: "short",
      timeStyle: "short",
    });
  };

  return (
    <AppShell hideNav>
      <div className="mb-4 flex items-center gap-3">
        <button
          type="button"
          onClick={() => router.push("/")}
          className="no-select touch-target flex size-11 items-center justify-center rounded-xl glass"
          aria-label="رجوع"
        >
          <ArrowLeft className="size-5" />
        </button>
        <div>
          <h1 className="text-xl font-extrabold">تتبع الطلب</h1>
          <p className="text-xs text-foreground-muted">
            {activeOrder.restaurantName}
            {activeOrder.etaMinutes != null && ` · الوقت المتوقع ~${activeOrder.etaMinutes} دقيقة`}
          </p>
        </div>
      </div>

      {/* ✅ حالة الإلغاء: سابقاً كانت تُعرض بقايا Steps كلها باهتة بلا أي
          تفسير للمستخدم — الآن بطاقة واضحة تشرح وتتيح طلباً جديداً */}
      {isCancelled ? (
        <div className="glass rounded-3xl px-5 py-10 text-center">
          <span className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-danger/15 text-danger">
            <XCircle className="size-7" aria-hidden />
          </span>
          <p className="text-lg font-extrabold">تم إلغاء هذا الطلب</p>
          <p className="mt-2 text-sm leading-relaxed text-foreground-muted">
            لم يُنفَّذ هذا الطلب — يمكنك إعادة الطلب من سلتك أو بدء طلب جديد
            وقتما تشاء.
          </p>
          {activeOrder.cancelReason && (
            <p className="mt-2 rounded-xl bg-danger/10 px-3 py-2 text-xs font-bold text-danger">
              سبب الإلغاء: {activeOrder.cancelReason}
            </p>
          )}
          <Link
            href="/"
            className="mt-4 inline-flex rounded-2xl bg-primary px-5 py-3 text-sm font-bold text-white"
          >
            بدء طلب جديد
          </Link>
        </div>
      ) : (
        <div className="mb-5">
          <OrderStageTracker
            status={activeOrder.status}
            scheduledFor={activeOrder.scheduledFor}
          />
        </div>
      )}

      {!isCancelled &&
        activeOrder.status !== "Scheduled" &&
        activeOrder.status !== "Rejected" && (
      <ol className="glass mb-5 space-y-0 rounded-3xl p-4">
        {activeSteps.map((step, i) => {
          const done = i <= stepIndex;
          const current = i === stepIndex;
          return (
            <li key={step} className="flex gap-3 pb-4 last:pb-0">
              <div className="flex flex-col items-center">
                <span
                  className={`flex size-8 items-center justify-center rounded-full text-xs font-bold ${
                    done
                      ? "bg-accent text-secondary"
                      : "bg-foreground/10 text-foreground-muted"
                  }`}
                >
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                {i < activeSteps.length - 1 && (
                  <span
                    className={`mt-1 min-h-4 w-0.5 flex-1 ${
                      i < stepIndex ? "bg-accent" : "bg-foreground/10"
                    }`}
                  />
                )}
              </div>
              <div className="pt-1">
                <p
                  className={`text-sm font-bold ${
                    current ? "text-primary" : "text-foreground"
                  }`}
                >
                  {STEP_LABELS[step]}
                </p>
                {current && (
                  <p className="text-xs text-foreground-muted">
                    يتحدّث فوراً عند تغيير الحالة من الإدارة.
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
        )}

      <div className="glass mb-4 rounded-3xl p-4">
        {isPickupOrder ? (
          <>
            <p className="mb-1 flex items-center gap-1.5 text-sm font-bold">
              <Store className="size-4 text-primary" /> استلام من {activeOrder.restaurantName}
            </p>
            <p className="text-sm text-foreground">
              {activeOrder.pickupAddress || activeOrder.restaurantName}
            </p>
            {activeOrder.pickupPhone && (
              <a
                href={`tel:${activeOrder.pickupPhone}`}
                className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-accent"
              >
                <Phone className="size-3.5" /> {activeOrder.pickupPhone}
              </a>
            )}
            <p className="mt-2 rounded-xl bg-secondary px-3 py-2 text-[11px] leading-relaxed text-foreground-muted">
              لا يوجد مندوب لهذا الطلب. عند جاهزيته توجّه للمطعم واستلمه، ثم أكّد الاستلام
              بالزر بالأسفل لإغلاق الطلب وإضافة نقاطك.
            </p>
          </>
        ) : (
          <>
            <p className="mb-1 text-sm font-bold">التوصيل إلى</p>
            <p className="text-sm text-foreground-muted">
              {activeOrder.customerPhone
                ? `${activeOrder.customerName} · ${activeOrder.customerPhone}`
                : activeOrder.customerName}
            </p>
            <p className="mt-1 text-sm text-foreground">
              {activeOrder.deliveryAddressDetails || activeOrder.deliveryAddress}
            </p>
          </>
        )}
      </div>

      {/* ✅ محادثة الطلب — تُخفى إذا عطّلتها الإدارة أو أُغلق الطلب */}
      <div className="mb-4">
        <OrderChat
          orderId={activeOrder.id}
          enabled={features.chat.enabled}
          closed={isCancelled || activeOrder.status === "Delivered" || activeOrder.status === "Rejected"}
          maxLength={features.chat.maxMessageLength}
          title="محادثة الطلب (المطعم/المندوب)"
        />
      </div>

      {/* ✅ تأكيد استلام طلب الاستلام من المطعم — يُغلق الطلب ويضيف النقاط */}
      {isPickupOrder && activeOrder.status === "Delivered" && (
        <div className="glass mb-4 rounded-3xl border border-accent/30 bg-accent/10 p-4 text-center">
          <p className="text-sm font-bold text-accent">تم استلام طلبك بنجاح ✅</p>
          {typeof activeOrder.pointsAwarded === "number" && activeOrder.pointsAwarded > 0 && (
            <p className="mt-1 text-[11px] font-semibold text-foreground-muted">
              أُضيفت {activeOrder.pointsAwarded} نقطة إلى رصيدك.
            </p>
          )}
          <Link href="/rewards" className="mt-2 inline-block text-xs font-bold text-primary underline">
            عرض نقاطي
          </Link>
        </div>
      )}

      {canConfirmPickup && (
        <div className="glass mb-4 rounded-3xl p-4">
          <button
            type="button"
            disabled={pickupBusy}
            onClick={async () => {
              setPickupBusy(true);
              setPickupError("");
              const res = await confirmPickupOrder(activeOrder.id);
              setPickupBusy(false);
              if (res.ok) {
                setPickupDone(true);
              } else {
                setPickupError(res.message);
              }
            }}
            className="no-select touch-target flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-3.5 text-sm font-extrabold text-white disabled:opacity-60"
          >
            {pickupBusy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            {pickupBusy ? "جارٍ التأكيد…" : "أكدت استلام الطلب من المطعم"}
          </button>
          {pickupError && (
            <p className="mt-2 rounded-xl bg-danger/10 px-3 py-2 text-[11px] font-bold text-danger" role="alert">
              {pickupError}
            </p>
          )}
          <p className="mt-2 text-center text-[10px] text-foreground-muted">
            اضغط فقط بعد استلامك الطعام فعلياً — لا يمكن التراجع عن هذا الإجراء.
          </p>
        </div>
      )}

      {/* ✅ تقييم المطعم والمندوب بعد اكتمال الطلب */}
      {activeOrder.status === "Delivered" && (canRateRestaurant || canRateDriver) && (
        <div className="glass mb-4 rounded-3xl p-4">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
            <Star className="size-4 text-amber-400" /> قيّم تجربتك
          </p>
          <div className="flex gap-2">
            {canRateRestaurant && (
              <button
                type="button"
                onClick={() => setRatingOpen(true)}
                className="no-select touch-target flex-1 rounded-xl bg-primary/15 py-2.5 text-xs font-bold text-primary"
              >
                تقييم المطعم
              </button>
            )}
            {canRateDriver && (
              <button
                type="button"
                onClick={() => setDriverRatingOpen(true)}
                className="no-select touch-target flex-1 rounded-xl bg-accent/15 py-2.5 text-xs font-bold text-accent"
              >
                تقييم المندوب
              </button>
            )}
          </div>
        </div>
      )}

      {/* ✅ الإكرامية النقدية: تُحصَّل نقداً للمندوب ولا تدخل إيراد المنصة */}
      {!isPickupOrder && activeOrder.tip && Number(activeOrder.tip.declared) > 0 && (
        <div className="glass mb-4 flex items-start gap-2 rounded-3xl p-4">
          <HandCoins className="mt-0.5 size-4 shrink-0 text-accent" />
          <div className="text-xs">
            <p className="font-bold">
              إكرامية {formatPrice(Number(activeOrder.tip.declared))} نقداً للمندوب
            </p>
            <p className="mt-0.5 text-foreground-muted">
              {activeOrder.tip.status === "confirmed"
                ? "أكّد المندوب استلامها — شكراً لك."
                : "لم تُحصَّل مع الطلب. أعطها للمندوب نقداً عند التسليم."}
            </p>
          </div>
        </div>
      )}

      {/* ✅ إجراءات حسب الحالة: الاتصال بالمندوب أثناء التوصيل + الإلغاء قبل التحضير */}
      <div className="mb-4 flex gap-2">
        {(activeOrder.status === "OnTheWay" || activeOrder.status === "PickedUp") && courierPhone && (
          <a
            href={`tel:${courierPhone}`}
            className="no-select touch-target flex flex-1 items-center justify-center gap-2 rounded-2xl bg-accent py-3 text-sm font-bold text-white transition active:scale-95"
          >
            <Phone className="size-4" aria-hidden /> الاتصال بالمندوب
          </a>
        )}
        {(activeOrder.status === "OnTheWay" || activeOrder.status === "PickedUp") && courierWhatsApp && (
          <a
            href={courierWhatsApp}
            target="_blank"
            rel="noopener noreferrer"
            className="no-select touch-target flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3 text-sm font-bold text-white transition active:scale-95"
            title="يفتح واتساب برسالة جاهزة — أنت من يضغط إرسال"
          >
            <MessageCircle className="size-4" aria-hidden /> واتساب
          </a>
        )}
        {(activeOrder.status === "Scheduled" ||
          activeOrder.status === "Pending" ||
          activeOrder.status === "Accepted") && (
          <button
            type="button"
            onClick={handleCancel}
            disabled={cancelling}
            className="no-select touch-target flex flex-1 items-center justify-center gap-2 rounded-2xl border border-danger/40 bg-danger/10 py-3 text-sm font-bold text-danger transition active:scale-95 disabled:opacity-50"
          >
            <XCircle className="size-4" aria-hidden />
            {cancelling ? "جارٍ الإلغاء…" : "إلغاء الطلب"}
          </button>
        )}
        {/* ✅ فاتورة قابلة للطباعة من بيانات الخادم */}
        <Link
          href={`/invoice/${activeOrder.id}`}
          className="no-select touch-target flex flex-1 items-center justify-center gap-2 rounded-2xl border border-glass-border bg-secondary py-3 text-sm font-bold text-foreground transition active:scale-95"
        >
          <FileText className="size-4" aria-hidden /> الفاتورة
        </Link>
        {/* ✅ تعديل الطلب قبل قبول المطعم — العنوان/الملاحظات/الوقت */}
        {(activeOrder.status === "Pending" || activeOrder.status === "Scheduled") && (
          <button
            type="button"
            onClick={openEdit}
            className="no-select touch-target flex flex-1 items-center justify-center gap-2 rounded-2xl border border-glass-border bg-secondary py-3 text-sm font-bold text-foreground transition active:scale-95"
          >
            <PencilLine className="size-4" aria-hidden /> تعديل الطلب
          </button>
        )}
        {/* ✅ بعد الاستلام: التقييم الحقيقي — يغيب الزر بعد التقييم (ratedAt) */}
        {activeOrder.status === "Delivered" && !activeOrder.ratedAt && (
          <button
            type="button"
            onClick={() => setRatingOpen(true)}
            className="no-select touch-target pulse-ring flex flex-1 items-center justify-center gap-2 rounded-2xl bg-accent py-3 text-sm font-bold text-white transition active:scale-95"
          >
            <Star className="size-4 fill-current" aria-hidden />
            قيّم طلبك
          </button>
        )}
        {activeOrder.status === "Delivered" && activeOrder.ratedAt && (
          <div className="glass flex flex-1 items-center justify-center gap-2 rounded-2xl py-3 text-sm font-bold text-accent">
            <Star className="size-4 fill-current" aria-hidden />
            قيّمت الطلب
            {activeOrder.ratingStars != null && (
              <span className="font-extrabold">({activeOrder.ratingStars}/5)</span>
            )}
          </div>
        )}
      </div>

      {statusHistory.length > 0 && (
        <div className="glass mb-5 rounded-3xl p-4">
          <p className="mb-3 text-sm font-bold">السجل الزمني للطلب</p>
          <ol className="space-y-2">
            {statusHistory.map((event, i) => (
              <li key={`${event.status}-${i}`} className="flex items-start gap-3">
                <span className="mt-1 flex size-2 shrink-0 rounded-full bg-accent" />
                <div>
                  <p className="text-xs font-bold">{STEP_LABELS[event.status]}</p>
                  <p className="text-[11px] text-foreground-muted">
                    {historyTime(event.at)}
                    {event.reason ? ` · ${event.reason}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="glass rounded-3xl p-4">
        <p className="mb-1 text-sm font-bold">تفاصيل الطلب</p>
        <p className="mb-3 text-xs text-foreground-muted">
          من {activeOrder.restaurantName}
        </p>
        <ul className="mb-3 space-y-2">
          {activeOrder.items.map((item) => (
            <li
              key={item.dishId || item.id}
              className="flex justify-between text-sm text-foreground-muted"
            >
              <span className="min-w-0">
                {item.quantity}× {item.name}
                {item.selectedAddons && item.selectedAddons.length > 0 && (
                  <span className="block text-[11px] text-foreground-muted/80">
                    + {item.selectedAddons.map((a) => a.name).join("، ")}
                  </span>
                )}
              </span>
              {/* ✅ سعر البند يشمل الإضافات (يحسبها الخادم) — سابقاً كان
                  مجموع البنود لا يطابق الإجمالي المعروض عند وجود إضافات */}
              <span>
                {formatPrice((item.price + (item.addonsPrice || 0)) * item.quantity)}
              </span>
            </li>
          ))}
        </ul>
        {activeOrder.discount > 0 && (
          <p className="mb-1 flex justify-between text-sm text-accent">
            <span>خصم ({activeOrder.promoCode})</span>
            <span>-{formatPrice(activeOrder.discount)}</span>
          </p>
        )}
        <p className="flex justify-between border-t border-glass-border pt-2 text-base font-extrabold">
          <span>الإجمالي</span>
          <span className="text-primary">{formatPrice(activeOrder.total)}</span>
        </p>
      </div>

      {/* ✅ نافذة التقييم — تفتح تلقائياً عند الاستلام أو بزر "قيّم طلبك" */}
      {supportWhatsApp && (
        <a
          href={supportWhatsApp}
          target="_blank"
          rel="noopener noreferrer"
          className="no-select touch-target mb-4 flex w-full items-center justify-center gap-2 rounded-2xl border border-glass-border bg-secondary py-3 text-sm font-bold text-foreground-muted"
        >
          <Headphones className="size-4" aria-hidden /> تواصل مع الدعم عبر واتساب
        </a>
      )}

      {editOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center" role="dialog" aria-modal="true">
          <div className="glass w-full max-w-md rounded-3xl p-5" dir="rtl">
            <p className="text-sm font-bold">تعديل الطلب #{activeOrder.id.slice(-6)}</p>
            <p className="mt-1 text-[11px] leading-5 text-foreground-muted">
              يمكن تعديل العنوان والملاحظات ووقت الجدولة قبل قبول المطعم. لتغيير الأصناف أو
              المنطقة ألغِ الطلب وأعِد الطلب من جديد (الأسعار والعمولة تُحسب على الخادم).
            </p>

            <label className="mt-3 block text-[11px] font-bold text-foreground-muted">
              تفاصيل العنوان
              <input
                value={editForm.address}
                onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                className="mt-1 w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm text-foreground"
                placeholder="الحي، الشارع، رقم البناية، علامة مميزة"
              />
            </label>

            <label className="mt-3 block text-[11px] font-bold text-foreground-muted">
              ملاحظات للمطعم
              <textarea
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                rows={2}
                className="mt-1 w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm text-foreground"
                placeholder="بدون بصل، حار قليل…"
              />
            </label>

            <label className="mt-3 block text-[11px] font-bold text-foreground-muted">
              وقت الجدولة (اختياري)
              <input
                type="datetime-local"
                value={editForm.scheduledFor}
                onChange={(e) => setEditForm({ ...editForm, scheduledFor: e.target.value })}
                className="mt-1 w-full rounded-xl border border-glass-border bg-secondary px-3 py-2 text-sm text-foreground"
              />
            </label>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => void submitEdit()}
                disabled={editBusy}
                className="flex-1 rounded-2xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-50"
              >
                {editBusy ? "جارٍ الحفظ…" : "حفظ التعديل"}
              </button>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="rounded-2xl border border-glass-border px-4 py-3 text-sm font-bold text-foreground-muted"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      <DetailedRatingDialog
        orderId={activeOrder.id}
        targetType="restaurant"
        targetName={activeOrder.restaurantName}
        subScores={features.ratings.restaurantSubScores}
        open={ratingOpen}
        onClose={() => setRatingOpen(false)}
      />

      <DetailedRatingDialog
        orderId={activeOrder.id}
        targetType="driver"
        targetName={activeOrder.courierName || "المندوب"}
        subScores={features.ratings.driverSubScores}
        open={driverRatingOpen}
        onClose={() => setDriverRatingOpen(false)}
      />
    </AppShell>
  );
}
