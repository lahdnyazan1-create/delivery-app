export type UserRole =
  | "customer"
  | "admin"
  | "super_admin"
  | "support"
  | "finance"
  | "vendor"
  | "staff"
  | "courier";
export type UserGender = "male" | "female";

export interface UserProfile {
  uid: string;
  /** يُدخله المستخدم يدوياً عند التسجيل — لا تحقق عبر SMS/WhatsApp */
  phone: string;
  email?: string;
  displayName?: string;
  /** العمر بالسنوات — يُدخل عند التسجيل */
  age?: number;
  gender?: UserGender;
  role: UserRole;
  /** للموظف (staff): المطعم المسند إليه — يُدار من الإدارة فقط. */
  restaurantId?: string | null;
  address?: string;
  locationLabel?: string;
  lat?: number;
  lng?: number;
  createdAt: number;
  updatedAt?: number;
  /** كود دعوة المندوب — يُدار عبر Cloud Function فقط */
  referralCode?: string;
  /** الشوفير المرتبط بهذا الزبون عبر كود الدعوة عند التسجيل (مرة واحدة) */
  referredByCourierId?: string | null;
  /** كود الدعوة الذي استخدمه الزبون عند الربط */
  referredByCode?: string | null;
  /** توكنات Push للإشعارات */
  fcmTokens?: string[];
  /** ✅ العنوان الافتراضي المختار من دفتر العناوين */
  defaultAddressId?: string | null;
  /** معرّفات المطاعم/الأطباق المفضلة (حد أعلى في القواعد) */
  favoriteRestaurants?: string[];
  favoriteDishes?: string[];
}

/** ✅ عنوان محفوظ للزبون — يدعم عدة عناوين بدون اشتراط GPS */
export interface SavedAddress {
  id: string;
  label: string;
  governorate?: string;
  town: string;
  area?: string;
  neighborhood?: string;
  street: string;
  landmark?: string;
  details?: string;
  phone: string;
  zoneId?: string | null;
  lat?: number | null;
  lng?: number | null;
  isDefault?: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface Restaurant {
  id: string;
  ownerId?: string;
  name: string;
  cuisineId?: string;
  cuisine?: string;
  /** متوسط التقييمات الفعلية (1-5) — يُحدَّث عبر rateOrder فقط */
  rating: number;
  /** عدد التقييمات الفعلية التي شكّلت المتوسط أعلاه */
  ratingCount?: number;
  /** @deprecated استُبدل بـ zone.deliveryFee */
  deliveryFee: number;
  etaMinutes: number;
  coverGradient?: string;
  logoGradient?: string;
  image?: string;
  tagline?: string;
  promoTag?: string | null;
  address?: string;
  active: boolean;
  /** ✅ ظاهر للزبائن لكنه أوقف استقبال الطلبات مؤقتاً */
  acceptingOrders?: boolean;
  openingHours?: OpeningHours | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface OpeningHours {
  /** HH:MM (24h) */
  open: string;
  /** HH:MM (24h) — إن كان أقل من open فهذا دوام ليلي يعبر منتصف الليل */
  close: string;
  /** أيام العمل 0=الأحد … 6=السبت — فارغة = كل الأيام */
  days: number[];
}

export interface DishAddon {
  id: string;
  name: string;
  price: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  price: number;
  image?: string;
  category: string;
  available: boolean;
  isHot?: boolean;
  gradient?: string;
  addons?: DishAddon[];
  createdAt?: number;
  updatedAt?: number;
}

export interface Driver {
  id: string;
  name: string;
  phone: string;
  vehicle: string;
  plateNumber: string;
  isAvailable?: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface Zone {
  id: string;
  name: string;
  deliveryFee: number;
  /** حد أدنى اختياري لقيمة الطلب قبل التوصيل — يفرضه السيرفر */
  minOrder?: number;
  /** معرّفات المطاعم التي تخدمها المنطقة — فارغ/غائب = كل المطاعم */
  restaurantIds?: string[];
  estimatedMinutes?: number;
  active: boolean;
  createdAt?: number;
  updatedAt?: number;
}

export interface DriverWallet {
  driverId: string;
  /** إجمالي الكاش المحصل منذ آخر تسوية (للتدقيق) */
  totalCashInHand: number;
  /** ✅ المبلغ المستحق تسليمه للإدارة بعد استثناء أرباح المندوب */
  cashDueToAdmin?: number;
  /** ✅ إجمالي أرباح التوصيل التراكمية */
  totalEarnings?: number;
  cashOrdersSinceSettlement: number;
  /** رصيد دائن من تسوية زائدة */
  creditBalance?: number;
  /** تراكم العجز المرحَّل */
  totalShortage?: number;
  lastSettlementAt?: number | null;
  lastSettlementId?: string;
  updatedAt?: number;
}

export interface RestaurantWallet {
  restaurantId: string;
  pendingBalance: number;
  lifetimeEarned: number;
  updatedAt?: number;
}

export interface FinancialBreakdown {
  orderTotal: number;
  customerPaid: number;
  restaurantPayable: number;
  platformCommission: number;
  commissionPercent: number;
  deliveryFee: number;
  courierEarning: number;
  courierCashDueToAdmin: number;
  cashVariance: number;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  at: number | { toMillis: () => number } | null;
  by?: string;
  role?: string;
  reason?: string;
}

export interface Settlement {
  id: string;
  driverId: string;
  amountExpected: number;
  amountReceived: number;
  difference: number;
  shortageCarried: number;
  overageCredit: number;
  ordersCount: number;
  totalCashCollected?: number;
  settledBy: string;
  settledByName?: string | null;
  notes?: string;
  createdAt?: number;
}

export type PaymentMethod = "CASH"; // ✅ الدفع عند الاستلام فقط خلال الـ 3 سنوات الأولى

export type OrderStatus =
  | "Scheduled"
  | "Pending"
  | "Accepted"
  | "Rejected"
  | "Preparing"
  | "Ready"
  | "Assigned"
  | "PickedUp"
  | "OnTheWay"
  | "Delivered"
  | "Cancelled";

/**
 * آلة الحالة الرسمية (11 حالة + Scheduled). الخادم هو من يفرضها؛
 * هذه النسخة للواجهة فقط (إخفاء الأزرار غير القانونية، وليست أماناً).
 * "OutForDelivery" حالة قديمة تُقرأ وتُطبَّع إلى "OnTheWay".
 */
export const STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Scheduled: ["Pending", "Cancelled"],
  Pending: ["Accepted", "Rejected", "Cancelled"],
  Accepted: ["Preparing", "Cancelled"],
  Rejected: [],
  Preparing: ["Ready", "Cancelled"],
  Ready: ["Assigned", "Cancelled"],
  Assigned: ["PickedUp", "Cancelled"],
  PickedUp: ["OnTheWay", "Delivered", "Cancelled"],
  OnTheWay: ["Delivered", "Cancelled"],
  Delivered: [],
  Cancelled: [],
};

/** تطبيع الحالات القديمة المقروءة من Firestore (OutForDelivery → OnTheWay). */
export function normalizeOrderStatus(status: unknown): OrderStatus {
  if (status === "OutForDelivery") return "OnTheWay";
  return (typeof status === "string" ? status : "Pending") as OrderStatus;
}

// ✅ إضافة selectedAddons و addonsPrice للواجهة لتطابق ما يحفظه السيرفر
/** ✅ بطاقة الطلب المتاح للمندوب — بلا أي بيانات شخصية للزبون */
export interface OrderBoardEntry {
  id: string;
  orderId?: string;
  restaurantId: string;
  restaurantName: string;
  zoneId?: string | null;
  zoneName?: string | null;
  itemCount: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  etaMinutes?: number;
  status: OrderStatus;
  available: boolean;
  preferredCourierId?: string | null;
  createdAt: number;
  readyAt?: number | null;
  updatedAt?: number;
}

export interface OrderItem {
  dishId?: string;
  id?: string;
  name: string;
  price: number;
  quantity: number;
  notes?: string;
  selectedAddons?: DishAddon[];
  addonsPrice?: number;
}

export interface Order {
  id: string;
  userId?: string;
  restaurantId: string;
  restaurantName: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  promoCode?: string | null;
  status: OrderStatus;
  /** ✅ سجل زمني لكل انتقال حالة (لا يُعدَّل من العميل) */
  statusHistory?: OrderStatusEvent[];
  /** ✅ ملخص مالي ثابت يُكتب عند التسليم */
  financials?: FinancialBreakdown;
  paymentStatus?: "unpaid" | "cash_collected" | "cash_short";
  cashCollected?: number;
  cancelReason?: string;
  cancelledAt?: number;
  pickedUpAt?: number;
  deliveryProof?: {
    confirmedBy: string;
    confirmedAt: number | { toMillis: () => number };
    courierId: string;
    collectedAmount: number;
    note?: string | null;
  };
  courierId?: string | null;
  /** ينسخهما updateOrderStatus من ملف المندوب عند الاستلام — للاتصال به */
  courierName?: string | null;
  courierPhone?: string | null;
  driver?: Driver | null;
  createdAt: number;
  updatedAt?: number;
  etaMinutes?: number;
  /** طلب مجدول: وقت التوصيل المطلوب ووقت تحريره للمطبخ (ms) */
  scheduledFor?: number | null;
  /** ✅ حُرِّر الطلب المجدول بينما المطعم مغلق/لا يستقبل طلبات */
  restaurantClosedAtRelease?: boolean;
  restaurantClosedAtReleaseMessage?: string | null;
  scheduledReleaseAt?: number | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  zoneId: string;
  deliveryAddressDetails: string;
  orderNotes?: string;
  customerLat?: number | null;
  customerLng?: number | null;
  paymentMethod: PaymentMethod;
  deliveredAt?: number | null;
  /** نظام كود الإحالة — السائق المفضل وحالة دعوته */
  preferredCourierId?: string | null;
  courierInviteStatus?: "pending" | "accepted" | "rejected" | "expired" | null;
  /** تصل من Firestore كـ Timestamp (toMillis) أو رقم ملي ثانية بعد التحويل */
  courierInviteExpiresAt?: number | { toMillis: () => number } | null;
  /** ✅ التقييم بعد التسليم — يكتبها rateOrder Cloud Function فقط */
  ratedAt?: number | null;
  /** ✅ درجة مخاطر الطلب المجدول (0–100) — تُحسب خادمياً ولا تمنع الطلب */
  riskScore?: number;
  riskLevel?: "low" | "medium" | "high" | null;
  riskFlags?: string[];
  /** ✅ عدد مرات تعديل الطلب بعد إنشائه (editOrder) */
  editCount?: number;
  ratingStars?: number | null;
}

/** ✅ تقييم فعلي من عميل على طلب مُسلَّم — معرّف المستند = معرّف الطلب (تقييم واحد لكل طلب) */
export interface Rating {
  id: string;
  orderId: string;
  restaurantId: string;
  userId: string;
  stars: number;
  comment?: string;
  createdAt: number;
}

export interface PromoCode {
  code: string;
  percentOff: number;
  active: boolean;
  discountType?: "percent" | "fixed";
  amountOff?: number;
  minOrder?: number;
  maxDiscount?: number;
  maxUses?: number;
  firstOrderOnly?: boolean;
  restaurantIds?: string[];
  /** مناطق توصيل مستهدفة — فارغة = كل المناطق */
  zoneIds?: string[];
  /** عدّادات استخدام تُحدَّث خادمياً مع كل طلب */
  usageCount?: number;
  totalDiscount?: number;
  /** محجوز (طلبات لم تُحسم) ومستهلك (طلبات مسلَّمة) — مصدر تقارير الاستخدام */
  reservedCount?: number;
  consumedCount?: number;
  usedBy?: string[];
  /** اختياري — Timestamp بداية/انتهاء صلاحية الكود */
  startsAt?: unknown;
  expiresAt?: unknown;
}

export interface CartItem {
  dishId: string;
  quantity: number;
  notes?: string;
  selectedAddons?: DishAddon[];
}

export type ActiveOrder = Order;

export interface Category {
  id: string;
  label: string;
  icon: string;
  order: number;
  visible: boolean;
}

export interface Banner {
  id: string;
  title: string;
  subtitle?: string;
  ctaText?: string;
  ctaLink?: string;
  gradient?: string;
  imageUrl?: string;
  order: number;
  active: boolean;
}

// ============================================================================
// ✅ مركز الدعم — لا كتابة مباشرة من العميل؛ القراءة عبر القواعد فقط.
// ============================================================================

export type SupportCategory = "order" | "payment" | "account" | "restaurant" | "other";
export type SupportStatus = "open" | "in_progress" | "resolved" | "closed";

export interface SupportTicket {
  id: string;
  ticketId?: string;
  userId: string;
  userName?: string;
  userRole?: string;
  orderId?: string | null;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  priority?: "normal" | "high";
  lastMessage?: string;
  lastMessageAt?: number;
  lastMessageByRole?: string;
  unreadForAdmin?: number;
  unreadForCustomer?: number;
  createdAt: number;
  updatedAt?: number;
}

export interface SupportMessage {
  id: string;
  ticketId?: string;
  senderId: string;
  senderRole: string;
  senderName?: string;
  body: string;
  createdAt: number;
}

export interface PlatformSettings {
  supportPhone?: string;
  supportWhatsapp?: string;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  allowNewOrders?: boolean;
  updatedAt?: number;
  updatedBy?: string;
}
