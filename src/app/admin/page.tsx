// src/app/admin/page.tsx
// ============================================================================
// ✅ قشرة لوحة الإدارة: شريط جانبي مجمّع + شريط علوي + تبويب نشط واحد.
//    كل تبويب مكوّن مستقل يدير بياناته (لم يتغيّر سلوك أي تبويب).
//    - "لوحة التحكم" تبويب جديد بأرقام حقيقية (DashboardTab).
//    - التجميع: تشغيل / كتالوج / أعمال / نظام — بدل شريط تبويبات طويل.
//    - دعم الروابط المباشرة ?tab=… (تستخدمها تنبيهات لوحة التحكم).
// ============================================================================
"use client";

import { useEffect, useMemo, useState } from "react";
import { useAppStore } from "@/store/useAppStore";
import { RequireRole } from "@/components/auth/RequireRole";
import { ADMIN_ICONS, AdminShell, type AdminNavGroup } from "@/components/admin/AdminShell";
import { DashboardTab } from "@/components/admin/DashboardTab";
import { OrdersTab } from "@/components/admin/OrdersTab";
import { RestaurantsTab } from "@/components/admin/RestaurantsTab";
import { ProductsTab } from "@/components/admin/ProductsTab";
import { ZonesTab } from "@/components/admin/ZonesTab";
import { PromoCodesTab } from "@/components/admin/PromoCodesTab";
import { CategoriesTab } from "@/components/admin/CategoriesTab";
import { BannersTab } from "@/components/admin/BannersTab";
import { AccessTab } from "@/components/admin/AccessTab";
import { CustomersTab } from "@/components/admin/CustomersTab";
import { AnalyticsTab } from "@/components/admin/AnalyticsTab";
import { FinanceTab } from "@/components/admin/FinanceTab";
import { ReportsTab } from "@/components/admin/ReportsTab";
import { SupportTab } from "@/components/admin/SupportTab";
import { SettingsTab } from "@/components/admin/SettingsTab";
import { FeaturesTab } from "@/components/admin/FeaturesTab";
import { RewardsTab } from "@/components/admin/RewardsTab";
import { ReviewsTab } from "@/components/admin/ReviewsTab";
import { PickupTipsTab } from "@/components/admin/PickupTipsTab";
import { ADMIN_PANEL_ROLES, isFinanceRole, isFullAdminRole, isSupportRole } from "@/lib/roles";

type AdminTab =
  | "dashboard"
  | "orders"
  | "restaurants"
  | "products"
  | "zones"
  | "promocodes"
  | "categories"
  | "banners"
  | "access"
  | "customers"
  | "analytics"
  | "finance"
  | "reports"
  | "support"
  | "settings"
  | "features"
  | "rewards"
  | "reviews"
  | "pickupTips";

const TAB_TITLES: Record<AdminTab, { title: string; subtitle: string }> = {
  dashboard: { title: "لوحة التحكم", subtitle: "نظرة شاملة على الطلبات والمبيعات والتنبيهات" },
  orders: { title: "الطلبات", subtitle: "متابعة الطلبات الحالية وتغيير حالاتها" },
  restaurants: { title: "المطاعم", subtitle: "إضافة المطاعم وتفعيلها وربط المالكين" },
  products: { title: "المنتجات", subtitle: "أصناف القوائم والأسعار والتوفر" },
  zones: { title: "مناطق التوصيل", subtitle: "الرسوم والحد الأدنى لكل منطقة" },
  promocodes: { title: "أكواد الخصم", subtitle: "إنشاء الكوبونات وحدود استخدامها" },
  categories: { title: "الفئات", subtitle: "تصنيفات المطاعم والتنقل" },
  banners: { title: "الإعلانات", subtitle: "بانرات الصفحة الرئيسية" },
  access: { title: "الوصول والفرق", subtitle: "الأدوار والصلاحيات ومحافظ المناديب" },
  customers: { title: "العملاء", subtitle: "حسابات العملاء وسجلّاتهم" },
  analytics: { title: "الإحصائيات", subtitle: "مؤشرات الإيرادات والتقييمات" },
  finance: { title: "المالية", subtitle: "التسويات والمستحقات والمحافظ" },
  reports: { title: "التقارير", subtitle: "تقارير الفترات والتصدير" },
  support: { title: "الدعم", subtitle: "تذاكر العملاء والردود" },
  settings: { title: "الإعدادات", subtitle: "إعدادات المنصة العامة" },
  features: { title: "خصائص المنصة", subtitle: "تفعيل الميزات وإعداداتها" },
  rewards: { title: "المكافآت", subtitle: "قواعد النقاط وأرصدة العملاء" },
  reviews: { title: "مراجعة التقييمات", subtitle: "إخفاء المحتوى المخالف ومعالجة البلاغات" },
  pickupTips: { title: "الاستلام والإكراميات", subtitle: "إعدادات الاستلام وإحصاءات الإكراميات" },
};

const ADMIN_TABS: AdminTab[] = Object.keys(TAB_TITLES) as AdminTab[];

const isAdminTab = (value: string): value is AdminTab => (ADMIN_TABS as string[]).includes(value);

function AdminDashboardContent() {
  const { restaurants, orders, user } = useAppStore();
  const canOps = isFullAdminRole(user?.role);
  const canFinance = isFinanceRole(user?.role);
  const canSupport = isSupportRole(user?.role);

  const groups = useMemo<AdminNavGroup[]>(
    () => [
      {
        key: "overview",
        label: "نظرة عامة",
        items: [
          { key: "dashboard", label: "لوحة التحكم", icon: ADMIN_ICONS.dashboard, show: canOps || canFinance || canSupport },
          { key: "analytics", label: "الإحصائيات", icon: ADMIN_ICONS.analytics, show: canOps },
          { key: "reports", label: "التقارير", icon: ADMIN_ICONS.reports, show: canFinance },
        ],
      },
      {
        key: "operations",
        label: "التشغيل",
        items: [
          { key: "orders", label: "الطلبات", icon: ADMIN_ICONS.orders, count: orders.length, show: canOps },
          { key: "restaurants", label: "المطاعم", icon: ADMIN_ICONS.restaurants, count: restaurants.length, show: canOps },
          { key: "products", label: "المنتجات", icon: ADMIN_ICONS.products, show: canOps },
          { key: "zones", label: "مناطق التوصيل", icon: ADMIN_ICONS.zones, show: canOps },
          { key: "support", label: "الدعم", icon: ADMIN_ICONS.support, show: canSupport },
        ],
      },
      {
        key: "catalog",
        label: "المحتوى والعروض",
        items: [
          { key: "categories", label: "الفئات", icon: ADMIN_ICONS.categories, show: canOps },
          { key: "banners", label: "الإعلانات", icon: ADMIN_ICONS.banners, show: canOps },
          { key: "promocodes", label: "أكواد الخصم", icon: ADMIN_ICONS.promocodes, show: canOps },
        ],
      },
      {
        key: "business",
        label: "الأعمال",
        items: [
          { key: "finance", label: "المالية", icon: ADMIN_ICONS.finance, show: canFinance },
          { key: "rewards", label: "المكافآت", icon: ADMIN_ICONS.rewards, show: canFinance },
          { key: "pickupTips", label: "الاستلام والإكراميات", icon: ADMIN_ICONS.pickupTips, show: canOps },
        ],
      },
      {
        key: "system",
        label: "النظام",
        items: [
          { key: "customers", label: "العملاء", icon: ADMIN_ICONS.customers, show: canOps },
          { key: "access", label: "الوصول والفرق", icon: ADMIN_ICONS.access, show: canOps },
          { key: "reviews", label: "مراجعة التقييمات", icon: ADMIN_ICONS.reviews, show: canOps },
          { key: "features", label: "خصائص المنصة", icon: ADMIN_ICONS.features, show: canOps },
          { key: "settings", label: "الإعدادات", icon: ADMIN_ICONS.settings, show: canOps },
        ],
      },
    ],
    [canFinance, canOps, canSupport, orders.length, restaurants.length],
  );

  const allowedTabs = useMemo(
    () => groups.flatMap((group) => group.items.filter((item) => item.show).map((item) => item.key as AdminTab)),
    [groups],
  );

  const [activeTab, setActiveTab] = useState<AdminTab>(allowedTabs[0] || "dashboard");

  // ✅ روابط مباشرة ?tab=orders (تستخدمها تنبيهات لوحة التحكم) — تُقرأ بعد التحميل
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("tab");
    if (param && isAdminTab(param) && allowedTabs.includes(param)) {
      setActiveTab(param);
    }
  }, [allowedTabs]);

  const selectTab = (key: string) => {
    if (!isAdminTab(key)) return;
    setActiveTab(key);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", key);
    window.history.replaceState({}, "", url.toString());
  };

  const effectiveTab = allowedTabs.includes(activeTab) ? activeTab : allowedTabs[0] || "dashboard";
  const meta = TAB_TITLES[effectiveTab];

  return (
    <AdminShell
      groups={groups}
      activeKey={effectiveTab}
      onSelect={selectTab}
      title={meta.title}
      subtitle={meta.subtitle}
      user={{ name: user?.displayName || user?.phone || "مستخدم", role: user?.role }}
    >
      {effectiveTab === "dashboard" && <DashboardTab />}
      {effectiveTab === "orders" && <OrdersTab />}
      {effectiveTab === "restaurants" && <RestaurantsTab />}
      {effectiveTab === "products" && <ProductsTab />}
      {effectiveTab === "zones" && <ZonesTab />}
      {effectiveTab === "promocodes" && <PromoCodesTab />}
      {effectiveTab === "categories" && <CategoriesTab />}
      {effectiveTab === "banners" && <BannersTab />}
      {effectiveTab === "access" && <AccessTab />}
      {effectiveTab === "customers" && <CustomersTab />}
      {effectiveTab === "analytics" && <AnalyticsTab />}
      {effectiveTab === "finance" && <FinanceTab />}
      {effectiveTab === "reports" && <ReportsTab />}
      {effectiveTab === "support" && <SupportTab />}
      {effectiveTab === "settings" && <SettingsTab />}
      {effectiveTab === "features" && <FeaturesTab />}
      {effectiveTab === "rewards" && <RewardsTab />}
      {effectiveTab === "reviews" && <ReviewsTab />}
      {effectiveTab === "pickupTips" && <PickupTipsTab />}
    </AdminShell>
  );
}

export default function AdminDashboard() {
  return (
    <RequireRole roles={ADMIN_PANEL_ROLES}>
      <AdminDashboardContent />
    </RequireRole>
  );
}
