export type UserRole = "customer" | "admin" | "courier" | "vendor";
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
  createdAt?: number;
  updatedAt?: number;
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
  totalCashInHand: number;
  cashOrdersSinceSettlement: number;
  lastSettlementAt?: number | null;
  updatedAt?: number;
}

export type PaymentMethod = "CASH"; // ✅ الدفع عند الاستلام فقط خلال الـ 3 سنوات الأولى

export type OrderStatus =
  | "Pending"
  | "Accepted"
  | "Preparing"
  | "Ready"
  | "OutForDelivery"
  | "Delivered"
  | "Cancelled";

export const STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  Pending: ["Accepted", "Cancelled"],
  Accepted: ["Preparing", "Cancelled"],
  Preparing: ["Ready", "Cancelled"], // ✅ المطعم يمكنه الإلغاء حتى مرحلة Ready
  Ready: ["OutForDelivery"], // ✅ المطعم فقط يلغي قبل Ready
  OutForDelivery: ["Delivered"], // ✅ السائق لا يستطيع الإلغاء
  Delivered: [],
  Cancelled: [],
};

// ✅ إضافة selectedAddons و addonsPrice للواجهة لتطابق ما يحفظه السيرفر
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
  courierId?: string | null;
  /** ينسخهما updateOrderStatus من ملف المندوب عند الاستلام — للاتصال به */
  courierName?: string | null;
  courierPhone?: string | null;
  driver?: Driver | null;
  createdAt: number;
  updatedAt?: number;
  etaMinutes?: number;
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
  usedBy?: string[];
  /** اختياري — Timestamp انتهاء صلاحية الكود */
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
