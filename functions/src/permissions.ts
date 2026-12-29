// functions/src/permissions.ts
// المصدر الوحيد لصلاحيات الأدوار على الخادم. الأدوار القديمة تبقى صالحة:
// admin = مدير كامل، super_admin = مدير عام. finance/support قدرات محددة فقط.

export const FULL_ADMIN_ROLES = ["admin", "super_admin"] as const;
export const FINANCE_ROLES = ["admin", "super_admin", "finance"] as const;
export const SUPPORT_ROLES = ["admin", "super_admin", "support"] as const;

export function isFullAdminRole(role: unknown): boolean {
  return role === "admin" || role === "super_admin";
}

export function isFinanceRole(role: unknown): boolean {
  return isFullAdminRole(role) || role === "finance";
}

export function isSupportRole(role: unknown): boolean {
  return isFullAdminRole(role) || role === "support";
}
