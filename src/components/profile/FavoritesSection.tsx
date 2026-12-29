"use client";

import Link from "next/link";
import { Heart, Star } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { useToastStore } from "@/store/useToastStore";
import { formatPrice } from "@/constants/currency";

/** ✅ المفضلة من مستند المستخدم — تُعاد الأسعار/التوفر من البيانات الحالية. */
export function FavoritesSection() {
  const {
    user,
    isAuthenticated,
    restaurants,
    dishes,
    toggleFavoriteRestaurant,
    toggleFavoriteDish,
  } = useAppStore();

  if (!isAuthenticated || !user) return null;

  const favoriteRestaurants = (user.favoriteRestaurants || [])
    .map((id) => restaurants.find((r) => r.id === id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r));
  const favoriteDishes = (user.favoriteDishes || [])
    .map((id) => dishes.find((d) => d.id === id))
    .filter((d): d is NonNullable<typeof d> => Boolean(d));

  if (favoriteRestaurants.length === 0 && favoriteDishes.length === 0) {
    return (
      <section className="glass mb-5 rounded-2xl p-4">
        <h2 className="flex items-center gap-2 text-sm font-bold">
          <Heart className="size-4 text-primary" /> المفضلة
        </h2>
        <p className="mt-2 text-xs text-foreground-muted">
          اضغط القلب على أي مطعم أو طبق ليظهر هنا.
        </p>
      </section>
    );
  }

  return (
    <section className="glass mb-5 rounded-2xl p-4">
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <Heart className="size-4 fill-current text-primary" /> المفضلة
      </h2>

      {favoriteRestaurants.length > 0 && (
        <div className="mt-3 space-y-2">
          {favoriteRestaurants.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 rounded-xl bg-secondary p-2.5 text-xs">
              <Link href={`/restaurant/${r.id}`} className="min-w-0 flex-1">
                <span className="block truncate font-bold">{r.name}</span>
                <span className="flex items-center gap-1 text-[10px] text-foreground-muted">
                  <Star className="size-3 fill-current text-amber-400" />
                  {r.rating?.toFixed(1) || "0.0"} ·{" "}
                  {r.active && r.acceptingOrders !== false ? "متاح" : "مغلق حالياً"}
                </span>
              </Link>
              <button
                type="button"
                onClick={async () => {
                  const res = await toggleFavoriteRestaurant(r.id);
                  if (!res.ok) useToastStore.getState().error(res.message || "تعذّر الحذف");
                }}
                aria-label={`إزالة ${r.name}`}
                className="text-primary"
              >
                <Heart className="size-4 fill-current" />
              </button>
            </div>
          ))}
        </div>
      )}

      {favoriteDishes.length > 0 && (
        <div className="mt-3 space-y-2">
          {favoriteDishes.map((d) => {
            const rest = restaurants.find((r) => r.id === d.restaurantId);
            const available = d.available !== false && rest?.active === true;
            return (
              <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl bg-secondary p-2.5 text-xs">
                <Link href={`/restaurant/${d.restaurantId}`} className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{d.name}</span>
                  <span className="block truncate text-[10px] text-foreground-muted">
                    {rest?.name || "مطعم"} · {formatPrice(Number(d.price) || 0)} ·{" "}
                    {available ? "متاح" : "غير متاح"}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await toggleFavoriteDish(d.id);
                    if (!res.ok) useToastStore.getState().error(res.message || "تعذّر الحذف");
                  }}
                  aria-label={`إزالة ${d.name}`}
                  className="text-primary"
                >
                  <Heart className="size-4 fill-current" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
