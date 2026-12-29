"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  ChevronRight,
  Package,
  Shield,
  Settings2,
  LogIn,
  LogOut,
  LocateFixed,
  Bell,
  MailCheck,
  UserX,
  MessageCircle,
  LifeBuoy,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { useAppStore } from "@/store/useAppStore";
import { enablePushNotifications } from "@/lib/push";
import { deleteMyAccount, resendVerificationEmail } from "@/lib/account";
import { auth } from "@/lib/firebase";
import { useToastStore } from "@/store/useToastStore";
import { SUPPORT_WHATSAPP, whatsappUrl } from "@/lib/contact";
import { AddressBook } from "@/components/profile/AddressBook";
import { FavoritesSection } from "@/components/profile/FavoritesSection";
import { canAccessAdminPanel } from "@/lib/roles";
import { useFeatures } from "@/lib/features";

export default function ProfilePage() {
  const { features } = useFeatures();
  const router = useRouter();
  const {
    user,
    isAuthenticated,
    orders,
    logoutUser,
    updateUserLocation,
    cart,
    restaurants,
  } = useAppStore();
  const ownedRestaurant = user
    ? restaurants.find(
        (r) =>
          r.ownerId === user.uid ||
          (user.role === "staff" && r.id === user.restaurantId),
      )
    : null;
  const cartCount = cart.reduce((sum: number, item: any) => sum + item.quantity, 0);
  const [draftAddress, setDraftAddress] = useState<string | null>(null);
  const [geoMsg, setGeoMsg] = useState("");
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState("");
  const [verifyMsg, setVerifyMsg] = useState("");
  const [emailVerified, setEmailVerified] = useState(true);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const address = draftAddress ?? user?.address ?? "";

  useEffect(() => {
    setEmailVerified(auth.currentUser?.emailVerified ?? true);
  }, [user?.uid]);

  const handleDeleteAccount = async () => {
    const confirmed = await useToastStore.getState().confirm({
      title: "حذف الحساب نهائياً؟",
      message:
        "سيُحذف حسابك وبياناتك الشخصية، وتبقى سجلات الطلبات السابقة بلا اسم أو هاتف. لا يمكن التراجع.",
      confirmText: "نعم، احذف حسابي",
      danger: true,
    });
    if (!confirmed) return;
    setDeleteBusy(true);
    const result = await deleteMyAccount();
    setDeleteBusy(false);
    if (!result.ok) {
      setGeoMsg(result.message);
      return;
    }
    if (result.status !== "completed") {
      // ✅ الحذف مراحل: البيانات الشخصية تُنظَّف أولاً ثم يُحذف الحساب.
      //    إن انقطعت العملية نكمل من حيث توقفت بنفس الضغط مرة أخرى.
      const remaining = (result.remainingPhases || []).filter((p) => p !== "done").length;
      setGeoMsg(
        `${result.message} (المتبقي ${remaining} مرحلة). اضغط «حذف الحساب» مرة أخرى للاستكمال.`,
      );
      return;
    }
    await logoutUser();
    router.replace("/");
  };

  const saveAddress = async () => {
    const result = await updateUserLocation({
      address,
      locationLabel: address.trim() || user?.locationLabel || "",
    });
    setGeoMsg(result.message);
    if (result.ok) setDraftAddress(null);
  };

  const locateMe = () => {
    if (!isAuthenticated) {
      setGeoMsg("سجّل الدخول أولاً قبل تحديد الموقع");
      return;
    }
    if (!navigator.geolocation) {
      setGeoMsg("المتصفح لا يدعم تحديد الموقع");
      return;
    }
    setGeoMsg("جاري تحديد موقعك…");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        const label = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
        const nextAddress = address.trim() || `موقع تلقائي · ${label}`;
        const result = await updateUserLocation({
          lat: latitude,
          lng: longitude,
          locationLabel: label,
          address: nextAddress,
        });
        setDraftAddress(null);
        setGeoMsg(result.ok ? "تم تحديد موقعك الحالي" : result.message);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoMsg(
            "تم رفض إذن الموقع — اكتب العنوان يدوياً أو فعّل الموقع من إعدادات المتصفح",
          );
        } else {
          setGeoMsg("تعذر الحصول على الموقع — اكتب العنوان يدوياً");
        }
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  return (
    <AppShell>
      <h1 className="mb-1 text-2xl font-extrabold">الملف الشخصي</h1>
      <p className="mb-6 text-sm text-foreground-muted">
        {isAuthenticated && user
          ? `${user.displayName || "حسابي"}${user.email ? ` · ${user.email}` : ""}`
          : "زائر · سجّل دخولك"}
      </p>

      {!isAuthenticated ? (
        <button
          type="button"
          onClick={() => router.push("/login?next=/profile")}
          className="no-select glass touch-target mb-5 flex w-full items-center gap-3 rounded-2xl p-4 text-left"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <LogIn className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">تسجيل الدخول</span>
            <span className="block text-xs text-foreground-muted">
              بالبريد وكلمة السر لإتمام الطلبات
            </span>
          </span>
          <ChevronRight className="size-5 text-foreground-muted" />
        </button>
      ) : (
        <button
          type="button"
          onClick={logoutUser}
          className="no-select glass touch-target mb-5 flex w-full items-center gap-3 rounded-2xl p-4 text-left"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-foreground/5 text-foreground-muted">
            <LogOut className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">تسجيل الخروج</span>
            <span className="block text-xs text-foreground-muted">
              إنهاء الجلسة من هذا الجهاز
            </span>
          </span>
        </button>
      )}

      {isAuthenticated && !emailVerified && (
        <div className="glass mb-5 space-y-2 rounded-2xl p-4" dir="rtl">
          <p className="flex items-center gap-2 text-sm font-bold text-right">
            <MailCheck className="size-4 text-accent" /> أكّد بريدك الإلكتروني
          </p>
          <p className="text-xs leading-5 text-foreground-muted">
            تأكيد البريد يحمي حسابك ويُسهّل استعادته. أرسلنا رابطاً عند التسجيل،
            ويمكنك طلب رابط جديد.
          </p>
          <button
            type="button"
            onClick={async () => {
              const result = await resendVerificationEmail();
              setVerifyMsg(result.message);
              setEmailVerified(auth.currentUser?.emailVerified ?? false);
            }}
            className="no-select touch-target w-full rounded-xl bg-accent/15 py-2.5 text-xs font-bold text-accent"
          >
            إعادة إرسال رابط التأكيد
          </button>
          {verifyMsg && <p className="text-xs text-foreground-muted">{verifyMsg}</p>}
        </div>
      )}

      {isAuthenticated && <FavoritesSection />}
      {isAuthenticated && <AddressBook />}

      <div className="glass mb-5 space-y-3 rounded-2xl p-4" dir="rtl">
        <p className="text-sm font-bold text-right">العنوان السريع / GPS</p>
        <textarea
          value={address}
          onChange={(e) => setDraftAddress(e.target.value)}
          rows={3}
          placeholder="اكتب عنوانك بالتفصيل…"
          className="w-full rounded-xl border border-glass-border bg-secondary px-3 py-2.5 text-sm outline-none disabled:opacity-50"
          disabled={!isAuthenticated}
        />
        <button
          type="button"
          onClick={locateMe}
          disabled={!isAuthenticated}
          className="no-select touch-target flex w-full items-center justify-center gap-2 rounded-xl bg-accent/15 py-3 text-sm font-bold text-accent disabled:opacity-50"
        >
          <LocateFixed className="size-4" />
          تحديد موقعي الحالي تلقائياً 📍
        </button>
        <button
          type="button"
          onClick={saveAddress}
          disabled={!isAuthenticated}
          className="no-select touch-target w-full rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-50"
        >
          حفظ العنوان
        </button>
        {(user?.lat != null || user?.locationLabel) && (
          <p className="text-xs text-foreground-muted">
            GPS: {user.locationLabel || `${user.lat}, ${user.lng}`}
          </p>
        )}
        {geoMsg && <p className="text-xs text-accent">{geoMsg}</p>}
      </div>

      {/* ✅ تفعيل الإشعارات الفورية — تصلك حتى والتطبيق مغلق (عند تثبيته كتطبيق) */}
      {isAuthenticated && (
        <div className="glass mb-5 space-y-3 rounded-2xl p-4" dir="rtl">
          <p className="text-sm font-bold text-right">الإشعارات الفورية</p>
          <p className="text-xs leading-5 text-foreground-muted">
            فعّل الإشعارات ليصلك تنبيه عند تغيّر حالة طلبك (قيد التحضير، في الطريق، تم التسليم) حتى
            والتطبيق مغلق أو يعمل بالخلفية.
          </p>
          <button
            type="button"
            onClick={async () => {
              setPushBusy(true);
              const result = await enablePushNotifications();
              setPushBusy(false);
              setPushMsg(result.message);
            }}
            disabled={pushBusy}
            className="no-select touch-target flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-bold text-white disabled:opacity-50"
          >
            <Bell className="size-4" aria-hidden />
            {pushBusy ? "جارٍ التفعيل…" : "تفعيل الإشعارات 🔔"}
          </button>
          {pushMsg && <p className="text-xs text-accent">{pushMsg}</p>}
        </div>
      )}

      {isAuthenticated && (
        <Link
          href="/support"
          className="glass no-select mb-3 flex items-center justify-between gap-3 rounded-2xl border border-primary/30 p-4"
          dir="rtl"
        >
          <span className="flex items-center gap-2 text-sm font-bold">
            <LifeBuoy className="size-4 text-primary" /> الدعم والشكاوى
          </span>
          <span className="flex items-center gap-1 text-xs text-foreground-muted">
            تذكرة موثّقة ومتابعة
            <ChevronRight className="size-4" />
          </span>
        </Link>
      )}

      {isAuthenticated && whatsappUrl(SUPPORT_WHATSAPP, "مرحباً، أحتاج مساعدة في تطبيق دُغْري") && (
        <a
          href={whatsappUrl(SUPPORT_WHATSAPP, "مرحباً، أحتاج مساعدة في تطبيق دُغْري")!}
          target="_blank"
          rel="noopener noreferrer"
          className="glass no-select mb-5 flex items-center justify-center gap-2 rounded-2xl border border-emerald-600/30 py-3 text-sm font-bold text-emerald-500"
          dir="rtl"
        >
          <MessageCircle className="size-4" /> التواصل مع الدعم عبر واتساب
        </a>
      )}

      {isAuthenticated && user?.role === "customer" && (
        <div className="glass mb-5 rounded-2xl border border-danger/30 p-4" dir="rtl">
          <p className="flex items-center gap-2 text-sm font-bold text-danger">
            <UserX className="size-4" /> حذف الحساب
          </p>
          <p className="mt-1 text-xs leading-5 text-foreground-muted">
            يحذف حسابك وبياناتك الشخصية نهائياً. تُجهَّل بياناتك في الطلبات
            السابقة (بلا اسم/هاتف/عنوان) لأغراض السجلات المالية فقط.
          </p>
          <button
            type="button"
            onClick={handleDeleteAccount}
            disabled={deleteBusy}
            className="no-select touch-target mt-3 w-full rounded-xl border border-danger/40 bg-danger/10 py-2.5 text-xs font-bold text-danger disabled:opacity-60"
          >
            {deleteBusy ? "جارِ الحذف…" : "حذف حسابي نهائياً"}
          </button>
        </div>
      )}

      <div className="mb-5 grid grid-cols-3 gap-3">
        {[
          { label: "الطلبات", value: orders.length },
          { label: "في السلة", value: cartCount },
          { label: "العروض", value: 0 },
        ].map((stat) => (
          <div
            key={stat.label}
            className="glass rounded-2xl px-3 py-4 text-center"
          >
            <p className="text-xl font-extrabold text-primary">{stat.value}</p>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
              {stat.label}
            </p>
          </div>
        ))}
      </div>

      <Link
        href="/orders"
        className="glass no-select mb-5 flex items-center gap-3 rounded-2xl p-4"
      >
        <span className="flex size-11 items-center justify-center rounded-xl bg-accent/15 text-accent">
          <Package className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold">طلباتي</span>
          <span className="block text-xs text-foreground-muted">
            {orders.length} طلب سابق · تتبع وإعادة الطلب
          </span>
        </span>
        <ChevronRight className="size-5 text-foreground-muted" />
      </Link>

      {/* ✅ نقاط الولاء — يظهر الرابط فقط إذا كانت الميزة مفعّلة */}
      {features.rewards.enabled && (
        <Link
          href="/rewards"
          className="glass no-select mb-5 flex items-center gap-3 rounded-2xl p-4"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Sparkles className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">{features.rewards.programName}</span>
            <span className="block text-xs text-foreground-muted">
              رصيدك وسجل النقاط ومكافآتك
            </span>
          </span>
          <ChevronRight className="size-5 text-foreground-muted" />
        </Link>
      )}

      {canAccessAdminPanel(user?.role) && (
        <button
          type="button"
          onClick={() => router.push("/admin")}
          className="no-select glass touch-target mb-3 flex w-full items-center gap-3 rounded-2xl p-4 text-left"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Shield className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">لوحة الإدارة والمتابعة</span>
            <span className="block text-xs text-foreground-muted">
              تظهر التبويبات حسب صلاحية دورك
            </span>
          </span>
          <Settings2 className="size-5 text-foreground-muted" />
        </button>
      )}
      {user?.role === "courier" && (
        <button
          type="button"
          onClick={() => router.push("/driver")}
          className="no-select glass touch-target mb-3 flex w-full items-center gap-3 rounded-2xl p-4 text-left"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Shield className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">لوحة المندوب</span>
            <span className="block text-xs text-foreground-muted">
              الطلبات المتاحة والمُسندة إليك
            </span>
          </span>
          <Settings2 className="size-5 text-foreground-muted" />
        </button>
      )}
      {ownedRestaurant && (
        <button
          type="button"
          onClick={() => router.push("/vendor")}
          className="no-select glass touch-target flex w-full items-center gap-3 rounded-2xl p-4 text-left"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Shield className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">لوحة المطعم</span>
            <span className="block text-xs text-foreground-muted">
              {ownedRestaurant.name}
            </span>
          </span>
          <Settings2 className="size-5 text-foreground-muted" />
        </button>
      )}
    </AppShell>
  );
}
