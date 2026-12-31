// src/components/admin/AdminShell.tsx
// ============================================================================
// ✅ هيكل لوحة الإدارة: شريط جانبي مجمّع + شريط علوي + محتوى.
//    - التجميع بدل قائمة واحدة طويلة: تشغيل / كتالوج / أعمال / نظام.
//    - على الهاتف يتحوّل الشريط الجانبي إلى درج يُفتح بزر واحد.
//    - يعرض عدد العناصر في المجموعات التي تُعرف أعدادها (طلبات/مطاعم).
//    - لا يخفي أي تبويب: كل تبويب متاح بحسب الصلاحية فقط.
// ============================================================================
"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  BarChart3,
  Building2,
  ChevronLeft,
  ClipboardList,
  CreditCard,
  Gift,
  LayoutDashboard,
  Menu as MenuIcon,
  MessageSquare,
  Percent,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { ROLE_LABELS_AR } from "@/lib/roles";
import type { UserRole } from "@/types/database";

export interface AdminNavItem {
  key: string;
  label: string;
  icon: ReactNode;
  count?: number;
  show: boolean;
}

export interface AdminNavGroup {
  key: string;
  label: string;
  items: AdminNavItem[];
}

export const ADMIN_ICONS = {
  dashboard: <LayoutDashboard />,
  orders: <ClipboardList />,
  restaurants: <Store />,
  products: <ShoppingBag />,
  zones: <Building2 />,
  promocodes: <Tag />,
  categories: <MenuIcon />,
  banners: <Star />,
  access: <ShieldCheck />,
  customers: <Users />,
  finance: <Wallet />,
  support: <MessageSquare />,
  reports: <Percent />,
  analytics: <BarChart3 />,
  features: <Settings />,
  rewards: <Gift />,
  reviews: <Star />,
  pickupTips: <CreditCard />,
  settings: <Settings />,
} as const;

export function AdminShell({
  groups,
  activeKey,
  onSelect,
  title,
  subtitle,
  user,
  children,
}: {
  groups: AdminNavGroup[];
  activeKey: string;
  onSelect: (key: string) => void;
  title: string;
  subtitle?: string;
  user?: { name?: string | null; role?: UserRole | string | null } | null;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState("");

  const visibleGroups = useMemo(
    () =>
      groups
        .map((group) => ({ ...group, items: group.items.filter((item) => item.show) }))
        .filter((group) => group.items.length > 0),
    [groups],
  );

  const filteredGroups = useMemo(() => {
    const term = query.trim();
    if (!term) return visibleGroups;
    return visibleGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => item.label.includes(term)),
      }))
      .filter((group) => group.items.length > 0);
  }, [visibleGroups, query]);

  const activeItem = visibleGroups.flatMap((g) => g.items).find((i) => i.key === activeKey);

  useEffect(() => {
    setMobileOpen(false);
  }, [activeKey]);

  const nav = (
    <nav className="ds-scroll flex h-full flex-col gap-4 overflow-y-auto p-3" aria-label="أقسام لوحة الإدارة">
      <div className="flex items-center gap-2 px-1">
        <span className="rounded-xl bg-primary/15 p-2 text-primary">
          <LayoutDashboard className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-extrabold text-foreground">دُغْري · الإدارة</p>
          <p className="truncate text-[10px] text-foreground-muted">مركز التحكم بالمنصة</p>
        </div>
      </div>

      {filteredGroups.length === 0 && (
        <p className="rounded-xl bg-foreground/5 px-3 py-2 text-[11px] text-foreground-muted">
          لا قسم مطابق لبحثك
        </p>
      )}

      {filteredGroups.map((group) => (
        <div key={group.key}>
          <p className="mb-1 px-2 text-[10px] font-bold uppercase tracking-wide text-foreground-muted/70">
            {group.label}
          </p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = item.key === activeKey;
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    onClick={() => onSelect(item.key)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-start text-xs font-bold transition-colors",
                      active
                        ? "bg-primary text-white shadow-[0_4px_14px_rgb(var(--color-primary)/0.3)]"
                        : "text-foreground-muted hover:bg-foreground/5 hover:text-foreground",
                    )}
                  >
                    <span className="shrink-0 [&>svg]:size-4">{item.icon}</span>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {typeof item.count === "number" && item.count > 0 && (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
                          active ? "bg-white/20 text-white" : "bg-foreground/10 text-foreground-muted",
                        )}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex min-h-screen">
        {/* Sidebar — سطح مكتب */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-e border-glass-border bg-background-elevated/60 lg:block">
          {nav}
        </aside>

        {/* Drawer — هاتف */}
        {mobileOpen && (
          <div className="fixed inset-0 z-[65] lg:hidden">
            <button
              type="button"
              aria-label="إغلاق القائمة"
              className="absolute inset-0 bg-black/60"
              onClick={() => setMobileOpen(false)}
            />
            <div className="absolute inset-y-0 end-0 w-72 border-s border-glass-border bg-background-elevated shadow-2xl">
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="إغلاق"
                className="absolute start-2 top-2 rounded-lg p-1.5 text-foreground-muted hover:bg-foreground/5"
              >
                <X className="size-4" />
              </button>
              {nav}
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Topbar */}
          <header className="sticky top-0 z-40 flex flex-wrap items-center gap-2 border-b border-glass-border bg-background/85 px-3 py-2.5 backdrop-blur md:px-5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex size-9 items-center justify-center rounded-xl border border-glass-border text-foreground-muted lg:hidden"
              aria-label="فتح القائمة"
            >
              <MenuIcon className="size-4" />
            </button>

            <div className="min-w-0 flex-1">
              <h1 className="truncate text-sm font-extrabold md:text-base">{title}</h1>
              {subtitle && <p className="truncate text-[10px] text-foreground-muted md:text-[11px]">{subtitle}</p>}
            </div>

            <div className="relative hidden md:block">
              <Search className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-foreground-muted" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="بحث سريع في الأقسام…"
                aria-label="بحث سريع في أقسام الإدارة"
                className="h-9 w-56 rounded-xl border border-glass-border bg-secondary/50 ps-7 pe-3 text-xs outline-none focus:border-primary/50"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <ThemeToggle />
              <div className="hidden items-center gap-2 rounded-xl border border-glass-border px-2 py-1 sm:flex">
                <span className="grid size-6 place-items-center rounded-full bg-primary/15 text-[10px] font-extrabold text-primary">
                  {(user?.name || "م").slice(0, 1)}
                </span>
                <span className="max-w-[110px] truncate text-[11px] font-bold">
                  {user?.name || "مستخدم"}
                </span>
                <span className="rounded-full bg-foreground/10 px-1.5 py-0.5 text-[9px] font-bold text-foreground-muted">
                  {typeof user?.role === "string"
                    ? ROLE_LABELS_AR[user.role as UserRole] || user.role
                    : "—"}
                </span>
              </div>
            </div>
          </header>

          <main className="flex-1 p-3 md:p-5">
            {activeItem && (
              <div className="mb-3 flex items-center gap-1 text-[10px] text-foreground-muted">
                <span>الإدارة</span>
                <ChevronLeft className="size-3" />
                <span className="font-bold text-foreground">{activeItem.label}</span>
              </div>
            )}
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
