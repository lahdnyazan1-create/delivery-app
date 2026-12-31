// src/lib/firestore.ts
// ============================================================================
// التعديلات (تراكمية):
// - ✅ حُذفت updateOrderStatus() القديمة — كل تغيير حالة يمر عبر lib/orders.ts
// - ✅ subscribeRestaurantOrders() للوحة الفيندور
// - ✅ جديد: addZone / updateZone / fetchAllZones لإدارة مناطق التوصيل من الأدمن
// - ✅ جديد: fetchDriverWallets لعرض أرصدة كاش المندوبين بلوحة الأدمن
// ============================================================================

import { db } from "./firebase";
import {
  collection,
  limit,
  getDocs,
  getDoc,
  addDoc,
  updateDoc,
  setDoc,
  doc,
  onSnapshot,
  query,
  orderBy,
  where,
  serverTimestamp,
  getCountFromServer,
  type Unsubscribe,
} from "firebase/firestore";
import {
  Restaurant,
  Dish,
  Driver,
  Order,
  PromoCode,
  UserProfile,
  Zone,
  DriverWallet,
  OrderBoardEntry,
  Settlement,
  normalizeOrderStatus,
} from "@/types/database";


/** ✅ مابر واحد لكل اشتراكات الطلبات: يطبّع الحالة القديمة OutForDelivery. */
const mapOrderDoc = (doc: any): Order => {
  const data = doc.data();
  return {
    id: doc.id,
    ...data,
    status: normalizeOrderStatus(data.status),
    statusHistory: Array.isArray(data.statusHistory)
      ? data.statusHistory.map((e: any) => ({
          ...e,
          status: normalizeOrderStatus(e?.status),
        }))
      : data.statusHistory,
    createdAt: data.createdAt?.toMillis?.() || data.createdAt,
    updatedAt: data.updatedAt?.toMillis?.() || data.updatedAt,
  } as Order;
};

export const fetchRestaurants = async (): Promise<Restaurant[]> => {
  const snapshot = await getDocs(collection(db, "restaurants"));
  return snapshot.docs.map(
    (doc) => ({ id: doc.id, ...doc.data() }) as Restaurant,
  );
};

export const fetchDishes = async (): Promise<Dish[]> => {
  const snapshot = await getDocs(collection(db, "dishes"));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Dish);
};

// ✅ أطباق مطعم واحد — تضمن اكتمال القائمة بغض النظر عن الحد العالمي
export const fetchDishesForRestaurant = async (
  restaurantId: string,
): Promise<Dish[]> => {
  const snap = await getDocs(
    query(collection(db, "dishes"), where("restaurantId", "==", restaurantId)),
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Dish);
};

export const fetchDrivers = async (): Promise<Driver[]> => {
  const snapshot = await getDocs(collection(db, "drivers"));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Driver);
};

export const fetchPromoCodes = async (): Promise<PromoCode[]> => {
  const snapshot = await getDocs(collection(db, "promoCodes"));
  return snapshot.docs.map(
    (doc) => ({ code: doc.id, ...doc.data() }) as PromoCode,
  );
};

/**
 * ✅ مقيدة بالمستخدم — تجلب فقط طلبات المستخدم المسجل
 */
export const subscribeOrders = (
  userId: string,
  callback: (orders: Order[]) => void,
): Unsubscribe => {
  // ✅ حد 50 طلباً — سجل العميل يكبر إلى ما لا نهاية بدون Pagination
  const q = query(
    collection(db, "orders"),
    where("userId", "==", userId),
    orderBy("createdAt", "desc"),
    limit(50),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const orders = snapshot.docs.map(mapOrderDoc);
      callback(orders);
    },
    (error) => {
      console.error("Orders subscription error:", error);
      callback([]);
    },
  );
};

/**
 * ✅ اشتراك عام للمشرفين — يجلب كل الطلبات
 */

/**
 * ✅ اشتراك لوحة المندوب:
 *    - q1: الطلبات المسندة إليه فقط (بيانات كاملة — بعد الإسناد).
 *    - q2: بطاقات orderBoard المتاحة (بلا بيانات زبون).
 *    - q3: دعوات الأولوية الموجهة إليه من orderBoard.
 *    لا يقرأ المندوب أي طلب غير مسند إليه من مجموعة orders.
 */
export const subscribeCourierOrders = (
  courierId: string,
  callback: (orders: Order[]) => void,
  boardCallback?: (board: OrderBoardEntry[]) => void,
): Unsubscribe => {
  const q1 = query(
    collection(db, "orders"),
    where("courierId", "==", courierId),
    orderBy("createdAt", "desc"),
    limit(50),
  );

  const q2 = query(
    collection(db, "orderBoard"),
    where("status", "==", "Ready"),
    where("available", "==", true),
    orderBy("createdAt", "desc"),
    limit(50),
  );

  const q3 = query(
    collection(db, "orderBoard"),
    where("preferredCourierId", "==", courierId),
    orderBy("createdAt", "desc"),
    limit(10),
  );

  let board2: OrderBoardEntry[] = [];
  let board3: OrderBoardEntry[] = [];

  const mapBoard = (docSnap: any): OrderBoardEntry => {
    const data = docSnap.data();
    return {
      id: docSnap.id,
      ...data,
      createdAt: data.createdAt?.toMillis?.() || data.createdAt || 0,
      readyAt: data.readyAt?.toMillis?.() || data.readyAt || null,
      updatedAt: data.updatedAt?.toMillis?.() || data.updatedAt || 0,
    } as OrderBoardEntry;
  };

  const emitBoard = () => {
    if (!boardCallback) return;
    const unique = Array.from(
      new Map([...board2, ...board3].map((b) => [b.id, b])).values(),
    );
    unique.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    boardCallback(unique);
  };

  const unsub1 = onSnapshot(q1, (snapshot) => {
    callback(snapshot.docs.map(mapOrderDoc));
  }, (error) => {
    console.error("Courier orders (assigned) subscription error:", error);
    callback([]);
  });

  const unsub2 = onSnapshot(q2, (snapshot) => {
    board2 = snapshot.docs.map(mapBoard);
    emitBoard();
  }, (error) => {
    console.error("Courier order board (available) subscription error:", error);
  });

  const unsub3 = onSnapshot(q3, (snapshot) => {
    board3 = snapshot.docs.map(mapBoard);
    emitBoard();
  }, (error) => {
    console.error("Courier order board (invites) subscription error:", error);
  });

  return () => {
    unsub1();
    unsub2();
    unsub3();
  };
};

export const subscribeAllOrders = (
  callback: (orders: Order[]) => void,
): Unsubscribe => {
  // ✅ حد 500 (قابل للضبط) — الإحصاءات المالية كانت تُحسب من آخر 100 طلب فقط
  const maxOrders = Number(process.env.NEXT_PUBLIC_MAX_LIVE_ORDERS) || 500;
  const q = query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(maxOrders));
  return onSnapshot(
    q,
    (snapshot) => {
      const orders = snapshot.docs.map(mapOrderDoc);
      callback(orders);
    },
    (error) => {
      console.error("All orders subscription error:", error);
      callback([]);
    },
  );
};

/**
 * ✅ اشتراك خاص بلوحة الفيندور: يجلب فقط طلبات مطعم واحد.
 */
export const subscribeRestaurantOrders = (
  restaurantId: string,
  callback: (orders: Order[]) => void,
): Unsubscribe => {
  const q = query(
    collection(db, "orders"),
    where("restaurantId", "==", restaurantId),
    orderBy("createdAt", "desc"),
    limit(50),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const orders = snapshot.docs.map(mapOrderDoc);
      callback(orders);
    },
    (error) => {
      console.error("Restaurant orders subscription error:", error);
      callback([]);
    },
  );
};


/**
 * ✅ اشتراك مباشر بالإشعارات الخاصة بالمستخدم
 */
export const subscribeToNotifications = (
  userId: string,
  callback: (notifications: any[]) => void,
): Unsubscribe => {
  const q = query(
    collection(db, "notifications"),
    where("userId", "==", userId),
    orderBy("createdAt", "desc"),
    limit(20),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const notifications = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toMillis?.() || doc.data().createdAt,
      }));
      callback(notifications);
    },
    (error) => {
      console.error("Notifications subscription error:", error);
      callback([]);
    },
  );
};


/**
 * ✅ جديد — يجلب كل المستخدمين المسجلين للوحة الإدارة
 */
export const fetchAllUsers = async (): Promise<UserProfile[]> => {
  const snapshot = await getDocs(collection(db, "users"));
  return snapshot.docs.map((doc) => ({ uid: doc.id, ...doc.data() }) as UserProfile);
};

export const updateUserProfile = async (
  uid: string,
  profile: Partial<UserProfile>,
) => {
  const ref = doc(db, "users", uid);
  await updateDoc(ref, { ...profile, updatedAt: serverTimestamp() });
};

// إضافات لإدارة المطاعم والأطباق (للأدمن)
export const addRestaurant = async (
  restaurant: Omit<Restaurant, "id">,
): Promise<string> => {
  const ref = await addDoc(collection(db, "restaurants"), restaurant);
  return ref.id;
};

export const toggleRestaurantActive = async (
  restaurantId: string,
  active: boolean,
) => {
  const ref = doc(db, "restaurants", restaurantId);
  await updateDoc(ref, { active });
};

/** ✅ إيقاف/استئناف استقبال الطلبات دون إخفاء المطعم من القائمة */
export const setRestaurantAcceptingOrders = async (
  restaurantId: string,
  acceptingOrders: boolean,
) => {
  await updateDoc(doc(db, "restaurants", restaurantId), {
    acceptingOrders,
    updatedAt: serverTimestamp(),
  });
};

/** ✅ ساعات عمل المطعم — null يعني بلا قيود */
export const setRestaurantOpeningHours = async (
  restaurantId: string,
  openingHours: import("@/types/database").OpeningHours | null,
) => {
  await updateDoc(doc(db, "restaurants", restaurantId), {
    openingHours,
    updatedAt: serverTimestamp(),
  });
};

/** ✅ عمولة المطعم في مستند خاص (غير مقروء للعامة) */
export const setRestaurantCommission = async (
  restaurantId: string,
  commissionPercent: number,
) => {
  const pct = Math.min(100, Math.max(0, Number(commissionPercent) || 0));
  await setDoc(
    doc(db, "restaurantSettings", restaurantId),
    { commissionPercent: pct, updatedAt: serverTimestamp() },
    { merge: true },
  );
};

export const fetchRestaurantSettings = async (restaurantId: string) => {
  const snap = await getDoc(doc(db, "restaurantSettings", restaurantId));
  return snap.exists() ? snap.data() : null;
};

export const addDish = async (dish: Omit<Dish, "id">): Promise<string> => {
  const ref = await addDoc(collection(db, "dishes"), dish);
  return ref.id;
};

export const updateDish = async (dishId: string, dish: Partial<Dish>) => {
  const ref = doc(db, "dishes", dishId);
  await updateDoc(ref, { ...dish, updatedAt: serverTimestamp() });
};

/**
 * ✅ إعادة تسمية فئة أطباق داخل مطعم واحد — تُحدَّث كل أطباق الفئة دفعة
 * واحدة (batch). يستقبل قائمة معرّفات الأطباق بدل الاستعلام عنها لتفادي
 * الحاجة إلى فهرس مركّب (restaurantId + category) في Firestore.
 */
export const renameDishCategory = async (
  dishIds: string[],
  newName: string,
) => {
  const { writeBatch } = await import("firebase/firestore");
  const trimmed = newName.trim();
  if (!trimmed) throw new Error("اسم الفئة الجديد مطلوب");
  const batch = writeBatch(db);
  dishIds.forEach((id) =>
    batch.update(doc(db, "dishes", id), {
      category: trimmed,
      updatedAt: serverTimestamp(),
    }),
  );
  await batch.commit();
};

export const deleteDish = async (dishId: string) => {
  const { deleteDoc } = await import("firebase/firestore");
  await deleteDoc(doc(db, "dishes", dishId));
};

export const addDriver = async (
  driver: Omit<Driver, "id">,
): Promise<string> => {
  const ref = await addDoc(collection(db, "drivers"), driver);
  return ref.id;
};

export const updateDriver = async (
  driverId: string,
  driver: Partial<Driver>,
) => {
  const ref = doc(db, "drivers", driverId);
  await updateDoc(ref, { ...driver, updatedAt: serverTimestamp() });
};

// ✅ ترقية دور مستخدم موجود (يُستخدم من لوحة الأدمن فقط، القواعد تفرض ذلك)
export const setUserRole = async (
  uid: string,
  role: UserProfile["role"],
  restaurantId?: string | null,
) => {
  const ref = doc(db, "users", uid);
  await updateDoc(ref, {
    role,
    ...(role === "staff" ? { restaurantId: restaurantId || null } : {}),
    updatedAt: serverTimestamp(),
  });
};

export const setUserRestaurant = async (
  uid: string,
  restaurantId: string | null,
) => {
  await updateDoc(doc(db, "users", uid), {
    restaurantId: restaurantId || null,
    updatedAt: serverTimestamp(),
  });
};

// ✅ إنشاء/تحديث بروفايل سائق بمعرّف مطابق تماماً لـ uid حساب المستخدم
export const upsertDriverProfile = async (
  uid: string,
  driver: Omit<Driver, "id">,
) => {
  const ref = doc(db, "drivers", uid);
  await setDoc(ref, { ...driver, updatedAt: serverTimestamp() }, { merge: true });
};

// ✅ تحديث عام لبيانات مطعم (يُستخدم هنا لربط ownerId بمالك المطعم)
export const updateRestaurant = async (
  restaurantId: string,
  data: Partial<Restaurant>,
) => {
  const ref = doc(db, "restaurants", restaurantId);
  await updateDoc(ref, { ...data, updatedAt: serverTimestamp() });
};

// ----------------------------------------------------------------------------
// ✅ جديد — Zones (مناطق التوصيل)
// ----------------------------------------------------------------------------

/** يجلب كل المناطق (فعّالة وغير فعّالة) — لعرضها وإدارتها بلوحة الأدمن */
export const fetchAllZones = async (): Promise<Zone[]> => {
  const snapshot = await getDocs(collection(db, "zones"));
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Zone);
};

export const addZone = async (
  zone: Omit<Zone, "id" | "createdAt" | "updatedAt">,
): Promise<string> => {
  const ref = await addDoc(collection(db, "zones"), {
    ...zone,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
};

export const updateZone = async (
  zoneId: string,
  data: Partial<Omit<Zone, "id">>,
) => {
  const ref = doc(db, "zones", zoneId);
  await updateDoc(ref, { ...data, updatedAt: serverTimestamp() });
};

export const toggleZoneActive = async (zoneId: string, active: boolean) => {
  await updateZone(zoneId, { active });
};

/** حذف منطقة توصيل نهائياَ (صلاحيته للأدمن فقط عبر القواعد) */
export const deleteZone = async (zoneId: string) => {
  const { deleteDoc } = await import("firebase/firestore");
  await deleteDoc(doc(db, "zones", zoneId));
};

/** حذف ملف مستخدم من Firestore (يُبقي حساب Auth — لا يمكن حذفه من هنا) */
export const deleteUserDoc = async (uid: string) => {
  const { deleteDoc } = await import("firebase/firestore");
  await deleteDoc(doc(db, "users", uid));
};

/**
 * حذف مطعم نهائياَ مع كل أطباقه المرتبطة به.
 * يستخدم batch واحد للأطباق ثم حذف مستند المطعم — لو فشل منتصف العملية
 * تُعاد محاولة الحذف وتكتمل (delete عملية idempotent).
 */
export const deleteRestaurant = async (restaurantId: string) => {
  const { deleteDoc, writeBatch, query, where, getDocs } = await import(
    "firebase/firestore"
  );
  const dishesQ = query(
    collection(db, "dishes"),
    where("restaurantId", "==", restaurantId),
  );
  const snap = await getDocs(dishesQ);
  if (snap.docs.length > 0) {
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await deleteDoc(doc(db, "restaurants", restaurantId));
};

// ----------------------------------------------------------------------------
// ✅ جديد — Driver Wallets (محافظ كاش المندوبين)
// ----------------------------------------------------------------------------

/** يجلب كل محافظ المندوبين مرة واحدة — تُستخدم بلوحة الأدمن لعرض الأرصدة */
export const fetchDriverWallets = async (): Promise<DriverWallet[]> => {
  const snapshot = await getDocs(collection(db, "driverWallets"));
  return snapshot.docs.map(
    (doc) => ({ driverId: doc.id, ...doc.data() }) as DriverWallet,
  );
};

// ----------------------------------------------------------------------------
// ✅ جديد — Ratings (تقييمات المطاعم الفعلية — مرآة الأدمن)
// ----------------------------------------------------------------------------

export interface RatingDoc {
  id: string;
  orderId: string;
  restaurantId: string;
  userId: string;
  stars: number;
  comment?: string;
  createdAt: number;
}

/** آخر التقييمات على كل المطاعم — للعرض والتحليل في لوحة الأدمن */
export const fetchAllRatings = async (limitCount = 100): Promise<RatingDoc[]> => {
  const snap = await getDocs(
    query(collection(db, "ratings"), orderBy("createdAt", "desc"), limit(limitCount)),
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      orderId: data.orderId || d.id,
      restaurantId: data.restaurantId || "",
      userId: data.userId || "",
      stars: Number(data.stars) || 0,
      comment: data.comment || "",
      createdAt: data.createdAt?.toMillis?.() || data.createdAt || 0,
    };
  });
};

// ----------------------------------------------------------------------------
// ✅ جديد — أكواد الخصم الحقيقية (PromoCode) — منفصلة تماماً عن promoTag
// الزخرفي على المطعم. هذه هي التي تُطبَّق فعلياً على حساب السعر عبر
// calcTotals عند إدخال العميل للكود في شاشة السلة.
// ----------------------------------------------------------------------------

/** معرّف المستند = نص الكود نفسه (بأحرف كبيرة) لضمان عدم التكرار */
export const addPromoCode = async (
  code: string,
  percentOff: number,
  options?: {
    discountType?: "percent" | "fixed";
    amountOff?: number;
    minOrder?: number;
    maxDiscount?: number;
    maxUses?: number;
    firstOrderOnly?: boolean;
    restaurantIds?: string[];
    zoneIds?: string[];
  },
): Promise<void> => {
  const ref = doc(db, "promoCodes", code.trim().toUpperCase());
  await setDoc(ref, {
    percentOff: Number(percentOff),
    discountType: options?.discountType || "percent",
    amountOff: Math.max(0, Number(options?.amountOff) || 0),
    minOrder: Math.max(0, Number(options?.minOrder) || 0),
    maxDiscount: Math.max(0, Number(options?.maxDiscount) || 0),
    maxUses: Math.max(0, Number(options?.maxUses) || 0),
    firstOrderOnly: options?.firstOrderOnly === true,
    restaurantIds: Array.isArray(options?.restaurantIds) ? options.restaurantIds : [],
    zoneIds: Array.isArray(options?.zoneIds) ? options.zoneIds : [],
    usageCount: 0,
    totalDiscount: 0,
    active: true,
    createdAt: serverTimestamp(),
  });
};

export const updatePromoCode = async (
  code: string,
  data: Partial<{
    percentOff: number;
    active: boolean;
    discountType: "percent" | "fixed";
    amountOff: number;
    minOrder: number;
    maxDiscount: number;
    maxUses: number;
    firstOrderOnly: boolean;
    restaurantIds: string[];
    zoneIds: string[];
  }>,
) => {
  const ref = doc(db, "promoCodes", code);
  await updateDoc(ref, { ...data, updatedAt: serverTimestamp() });
};

export const deletePromoCodeDoc = async (code: string) => {
  const { deleteDoc } = await import("firebase/firestore");
  await deleteDoc(doc(db, "promoCodes", code));
};

// ----------------------------------------------------------------------------
// ✅ جديد — Categories (فئات الرئيسية)
// ----------------------------------------------------------------------------

export const fetchAllCategories = async () => {
  const snapshot = await getDocs(
    query(collection(db, "categories"), orderBy("order", "asc")),
  );
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
};

export const addCategory = async (category: {
  label: string;
  icon: string;
  order: number;
  visible: boolean;
}): Promise<string> => {
  const ref = await addDoc(collection(db, "categories"), category);
  return ref.id;
};

export const updateCategory = async (
  categoryId: string,
  data: Partial<{
    label: string;
    icon: string;
    order: number;
    visible: boolean;
  }>,
) => {
  const ref = doc(db, "categories", categoryId);
  await updateDoc(ref, data);
};

export const deleteCategoryDoc = async (categoryId: string) => {
  const { deleteDoc } = await import("firebase/firestore");
  await deleteDoc(doc(db, "categories", categoryId));
};

// ----------------------------------------------------------------------------
// ✅ جديد — Banners (إعلانات الرئيسية)
// ----------------------------------------------------------------------------

export const fetchAllBanners = async () => {
  const snapshot = await getDocs(
    query(collection(db, "banners"), orderBy("order", "asc")),
  );
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
};

export const addBanner = async (banner: {
  title: string;
  subtitle?: string;
  ctaText?: string;
  ctaLink?: string;
  gradient?: string;
  imageUrl?: string;
  order: number;
  active: boolean;
}): Promise<string> => {
  const ref = await addDoc(collection(db, "banners"), banner);
  return ref.id;
};

export const updateBanner = async (
  bannerId: string,
  data: Partial<{
    title: string;
    subtitle: string;
    ctaText: string;
    ctaLink: string;
    gradient: string;
    imageUrl: string;
    order: number;
    active: boolean;
  }>,
) => {
  const ref = doc(db, "banners", bannerId);
  await updateDoc(ref, data);
};

export const deleteBannerDoc = async (bannerId: string) => {
  const { deleteDoc } = await import("firebase/firestore");
  await deleteDoc(doc(db, "banners", bannerId));
};


/** ✅ دفتر الحركات المالي — للأدمن فقط (القواعد تمنع غيره) */
export const fetchLedger = async (max = 500): Promise<any[]> => {
  const snap = await getDocs(
    query(collection(db, "ledger"), orderBy("createdAt", "desc"), limit(max)),
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      createdAt: data.createdAt?.toMillis?.() || data.createdAt,
    };
  });
};

/** ✅ سجل التسويات — للأدمن فقط */
export const fetchSettlements = async (max = 200): Promise<Settlement[]> => {
  const snap = await getDocs(
    query(collection(db, "settlements"), orderBy("createdAt", "desc"), limit(max)),
  );
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      ...data,
      createdAt: data.createdAt?.toMillis?.() || data.createdAt,
    } as Settlement;
  });
};

/** ✅ محافظ المطاعم (مستحقات) — للأدمن فقط */
export const fetchRestaurantWallets = async (): Promise<any[]> => {
  const snap = await getDocs(collection(db, "restaurantWallets"));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
};


/**
 * ✅ عدد المستخدمين بدور معيّن — عبر تجميع count() بلا قراءة المستندات
 *    (تكلفة قراءة واحدة لكل 1000 مستند). الإدارة فقط تستطيع استدعاءها
 *    لأن قواعد Firestore تسمح لها بقراءة مجموعة users؛ أي مستخدم آخر
 *    سيحصل على خطأ صلاحيات تُترجم إلى null.
 */
export async function countUsersByRole(role: UserProfile["role"]): Promise<number | null> {
  try {
    const snap = await getCountFromServer(
      query(collection(db, "users"), where("role", "==", role)),
    );
    return snap.data().count;
  } catch (error) {
    console.warn("countUsersByRole failed", error);
    return null;
  }
}
