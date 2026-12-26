import { OrderStatus } from "@/types/database";

/**
 * ✅ المصدر الوحيد لحالات الطلب وترجمتها العربية.
 * كان "Accepted" مفقوداً من هذه القائمة فتعرض لوحة المطعم خيارات
 * غير قانونية ولا تتيح قبول طلب Pending، وكانت التسميات العربية
 * معرّفة نسخاً منفصلة في admin وvendor وorder-tracking.
 */
export const ORDER_STATUSES: OrderStatus[] = [
  "Scheduled",
  "Pending",
  "Accepted",
  "Rejected",
  "Preparing",
  "Ready",
  "Assigned",
  "PickedUp",
  "OnTheWay",
  "Delivered",
  "Cancelled",
];

export const STATUS_LABELS_AR: Record<OrderStatus, string> = {
  Scheduled: "طلب مجدول",
  Pending: "قيد الانتظار",
  Accepted: "مقبول من المطعم",
  Rejected: "رفضه المطعم",
  Preparing: "قيد التحضير",
  Ready: "جاهز — بانتظار مندوب",
  Assigned: "أُسند لمندوب",
  PickedUp: "استلمه المندوب",
  OnTheWay: "في الطريق للعميل",
  Delivered: "تم التسليم",
  Cancelled: "ملغى",
};
