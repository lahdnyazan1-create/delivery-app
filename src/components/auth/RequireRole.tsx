"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAppStore } from "@/store/useAppStore";
import { UserRole } from "@/types/database";

interface RequireRoleProps {
  children: React.ReactNode;
  /** الدور الوحيد المطلوب (للوحات المطعم/المندوب). */
  role?: UserRole;
  /** قائمة أدوار مسموحة (لوحة الإدارة متعددة الأدوار). */
  roles?: UserRole[];
}

export function RequireRole({ children, role, roles }: RequireRoleProps) {
  const router = useRouter();
  const { user, isAuthenticated, authReady } = useAppStore();
  const [isAuthorized, setIsAuthorized] = useState(false);

  useEffect(() => {
    if (!authReady) return; // ⏳ ما زلنا نتحقق من الجلسة المحفوظة، لا نقرر شيئاً بعد
    const allowedRoles = roles || (role ? [role] : []);

    if (!isAuthenticated) {
      router.replace("/login");
    } else if (!allowedRoles.includes(user?.role as UserRole)) {
      router.replace("/");
    } else {
      setIsAuthorized(true);
    }
  }, [authReady, user, isAuthenticated, role, roles, router]);

  if (!isAuthorized) {
    return (
      <div className="app-gradient flex min-h-dvh flex-col items-center justify-center gap-4 px-6">
        <div className="size-12 animate-spin rounded-full border-4 border-glass-border border-t-primary" />
        <p className="animate-pulse text-sm font-semibold text-foreground-muted">
          جاري التحقق من الصلاحيات...
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
