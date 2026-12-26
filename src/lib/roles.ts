// src/lib/roles.ts
// المصدر الوحيد لقدرات الأدوار في الواجهة. القواعد والدوال تفرض نفس التقسيم
// على الخادم — إخفاء تبويب ليس أماناً، لكنه يمنع الوصول العبثي ويوضح الصلاحية.

import type { UserRole } from "@/types/database";

export const FULL_ADMIN_ROLES: UserRole[] = ["admin", "super_admin"];
export const FINANCE_ROLES: UserRole[] = ["admin", "super_admin", "finance"];
export const SUPPORT_ROLES: UserRole[] = ["admin", "super_admin", "support"];
export const ADMIN_PANEL_ROLES: UserRole[] = [
  "admin",
  "super_admin",
  "support",
  "finance",
];

export function isFullAdminRole(role?: UserRole | string | null): boolean {
  return role === "admin" || role === "super_admin";
}

export function isFinanceRole(role?: UserRole | string | null): boolean {
  return isFullAdminRole(role) || role === "finance";
}

export function isSupportRole(role?: UserRole | string | null): boolean {
  return isFullAdminRole(role) || role === "support";
}

export function canAccessAdminPanel(role?: UserRole | string | null): boolean {
  return isFullAdminRole(role) || role === "support" || role === "finance";
}

export const ROLE_LABELS_AR: Record<UserRole, string> = {
  customer: "زبون",
  admin: "مدير",
  super_admin: "مدير عام",
  support: "دعم فني",
  finance: "مالية",
  vendor: "صاحب مطعم",
  staff: "موظف مطعم",
  courier: "مندوب",
};
