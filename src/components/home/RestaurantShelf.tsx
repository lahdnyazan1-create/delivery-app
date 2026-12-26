// src/components/home/RestaurantShelf.tsx
// ============================================================================
// التعديلات:
// - ✅ يعرض restaurant.image الفعلية إن وُجدت
// - ✅ حُذفت شارة "توصيل مجاني" المبنية على restaurant.deliveryFee (مهجور
//   الآن، الرسوم تُحدَّد بمنطقة العميل وقت الطلب وليست خاصية ثابتة للمطعم)
// ============================================================================

"use client";

import Link from "next/link";
import Image from "next/image";
import { Clock, Heart, Star } from "lucide-react";
import { motion } from "framer-motion";
import type { Restaurant } from "@/types/database";
import { isWithinOpeningHours } from "@/lib/openingHours";
import { useAppStore } from "@/store/useAppStore";
import { useToastStore } from "@/store/useToastStore";

type RestaurantShelfProps = {
  title: string;
  restaurants: Restaurant[];
  emptyHint?: string;
};

export function RestaurantShelf({
  title,
  restaurants,
  emptyHint,
}: RestaurantShelfProps) {
  const { user, isAuthenticated, toggleFavoriteRestaurant } = useAppStore();
  if (restaurants.length === 0 && !emptyHint) return null;

  const toggleFavorite = async (id: string) => {
    if (!isAuthenticated) {
      useToastStore.getState().info("سجّل الدخول لحفظ المفضلة");
      return;
    }
    const result = await toggleFavoriteRestaurant(id);
    if (!result.ok) useToastStore.getState().error(result.message || "تعذّر التحديث");
  };

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-foreground">{title}</h2>
      {restaurants.length === 0 ? (
        <p className="glass rounded-2xl px-4 py-6 text-center text-xs text-foreground-muted">
          {emptyHint}
        </p>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ul className="flex w-max gap-3 pb-1">
            {restaurants.map((restaurant, i) => (
              <motion.li
                key={restaurant.id}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05, type: "spring", stiffness: 300, damping: 26 }}
                className="relative w-48 shrink-0"
              >
                <Link
                  href={`/restaurant/${restaurant.id}`}
                  className="no-select glass card-lift block overflow-hidden rounded-2xl"
                >
                  <div
                    className={`relative aspect-[4/3] overflow-hidden bg-gradient-to-br ${
                      restaurant.coverGradient || "from-gray-700 to-gray-900"
                    }`}
                  >
                    {restaurant.image && (
                      <Image
                        src={restaurant.image}
                        alt={restaurant.name}
                        fill
                        sizes="192px"
                        className="object-cover transition-transform duration-500 hover:scale-110"
                      />
                    )}
                    {(restaurant.acceptingOrders === false ||
                      !isWithinOpeningHours(restaurant.openingHours)) && (
                      <span className="absolute inset-0 flex items-center justify-center bg-background/65 text-xs font-extrabold text-foreground backdrop-blur-[1px]">
                        {restaurant.acceptingOrders === false ? "موقوف مؤقتاً" : "خارج الدوام"}
                      </span>
                    )}
                    {restaurant.promoTag && (
                      <span className="absolute right-2 top-2 rounded-full bg-primary px-2 py-1 text-[10px] font-bold text-white shadow-[var(--shadow-glow)]">
                        {restaurant.promoTag}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1 p-3">
                    <p className="truncate text-sm font-bold text-foreground">
                      {restaurant.name}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-foreground-muted">
                      <span className="inline-flex items-center gap-0.5 text-accent-soft">
                        <Star className="size-3 fill-current" />
                        {restaurant.rating?.toFixed(1) ?? "0.0"}
                        {(restaurant.ratingCount ?? 0) > 0 && (
                          <span className="text-foreground-muted">({restaurant.ratingCount})</span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="size-3" />
                        {restaurant.etaMinutes} د
                      </span>
                    </div>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => toggleFavorite(restaurant.id)}
                  className={`absolute left-2 top-2 flex size-8 items-center justify-center rounded-full bg-background/80 backdrop-blur transition ${
                    user?.favoriteRestaurants?.includes(restaurant.id)
                      ? "text-primary"
                      : "text-foreground-muted"
                  }`}
                  aria-label={
                    user?.favoriteRestaurants?.includes(restaurant.id)
                      ? "إزالة من المفضلة"
                      : "إضافة إلى المفضلة"
                  }
                >
                  <Heart
                    className={`size-4 ${
                      user?.favoriteRestaurants?.includes(restaurant.id) ? "fill-current" : ""
                    }`}
                  />
                </button>
              </motion.li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
