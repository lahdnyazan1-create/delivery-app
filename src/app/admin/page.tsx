// src/app/admin/page.tsx
// ============================================================================
// التعديلات:
// - ✅ STATUS_LABELS أصبحت تغطي "Accepted" أيضاً (كانت ناقصة فتسبب خطأ عرض)
// - ✅ عرض deliveryAddressDetails بدل deliveryAddress المهجور + شارة طريقة الدفع
// - ✅ "ربط مالك مطعم" صار يضبط role="vendor" تلقائياً (كان يربط ownerId فقط
//   بدون ترقية الدور، فكانت لوحة /vendor ترفض دخوله لأنها تتحقق من الدور)
// - ✅ تبويب "مناطق التوصيل" جديد بالكامل — إضافة/تعديل رسوم/تفعيل وتعطيل
// - ✅ قسم جديد بتبويب "الوصول والفرق" لعرض وتسوية محافظ كاش المندوبين
// ============================================================================
// ملاحظة إعادة الهيكلة: تم تقسيم هذه الصفحة الضخمة إلى مكوّنات مستقلة لكل
// تبويب داخل src/components/admin/ — الصفحة نفسها صارت قشرة رقيقة تحمل
// شريط التبويبات فقط، وكل تبويب يحمّل بياناته ويدير حالته بنفسه دون أي
// تغيير بالسلوك الظاهر للمستخدم.
// ============================================================================

"use client";

import React, { useState } from "react";
import { useAppStore } from "@/store/useAppStore";
import { RequireRole } from "@/components/auth/RequireRole";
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
import {
  ADMIN_PANEL_ROLES,
  ROLE_LABELS_AR,
  isFinanceRole,
  isFullAdminRole,
  isSupportRole,
} from "@/lib/roles";

type AdminTab =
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

function AdminDashboardContent() {
  const { restaurants, orders, user } = useAppStore();
  const canOps = isFullAdminRole(user?.role);
  const canFinance = isFinanceRole(user?.role);
  const canSupport = isSupportRole(user?.role);

  const tabs: { key: AdminTab; label: string; show: boolean }[] = [
    { key: "orders", label: `الطلبات (${orders.length})`, show: canOps },
    { key: "restaurants", label: `المطاعم (${restaurants.length})`, show: canOps },
    { key: "products", label: "المنتجات", show: canOps },
    { key: "zones", label: "مناطق التوصيل", show: canOps },
    { key: "promocodes", label: "أكواد الخصم", show: canOps },
    { key: "categories", label: "الفئات", show: canOps },
    { key: "banners", label: "الإعلانات", show: canOps },
    { key: "access", label: "الوصول والفرق", show: canOps },
    { key: "customers", label: "العملاء", show: canOps },
    { key: "finance", label: "المالية", show: canFinance },
    { key: "support", label: "الدعم", show: canSupport },
    { key: "reports", label: "التقارير", show: canFinance },
    { key: "analytics", label: "الإحصائيات", show: canOps },
    { key: "features", label: "خصائص المنصة", show: canOps },
    { key: "rewards", label: "المكافآت", show: canFinance },
    { key: "pickupTips", label: "الاستلام والإكراميات", show: canOps },
    { key: "reviews", label: "مراجعة التقييمات", show: canOps },
    { key: "settings", label: "الإعدادات", show: canOps },
  ];
  const firstAllowed = tabs.find((t) => t.show)?.key || "orders";
  const [activeTab, setActiveTab] = useState<AdminTab>(firstAllowed);
  const effectiveTab = tabs.some((t) => t.key === activeTab && t.show)
    ? activeTab
    : firstAllowed;

  return (
    <div className="min-h-screen bg-background p-4 text-foreground md:p-8">
      <header className="mb-8 flex flex-col justify-between gap-4 border-b border-glass-border pb-6 md:flex-row md:items-center">
        <div>
          <h1 className="bg-gradient-to-r from-primary to-primary-soft bg-clip-text text-3xl font-bold text-transparent">
            لوحة تحكم الإدارة
          </h1>
          <p className="mt-1 text-sm text-foreground-muted">
            إدارة المطاعم، الطلبات، والعمليات المباشرة
            {user?.role && ` · ${ROLE_LABELS_AR[user.role] || user.role}`}
          </p>
        </div>

        <div className="glass flex flex-wrap rounded-xl p-1">
          {tabs.filter((tab) => tab.show).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                effectiveTab === tab.key
                  ? "bg-primary font-bold text-white"
                  : "text-foreground-muted hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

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
    </div>
  );
}

export default function AdminDashboard() {
  return (
    <RequireRole roles={ADMIN_PANEL_ROLES}>
      <AdminDashboardContent />
    </RequireRole>
  );
}
