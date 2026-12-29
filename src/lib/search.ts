// src/lib/search.ts
// ============================================================================
// ✅ محرك بحث وفلترة محلي بالكامل (بلا أي خدمة مدفوعة):
//    • تطبيع عربي: همزات، ة/ه، ى/ي، تشكيل، تطويل، أرقام عربية.
//    • بحث في اسم المطعم/المطبخ/الوصف/الوسوم + أسماء الأطباق ووصفها وفئتها.
//    • تحمّل أخطاء إملائية بسيط (مسافة حرف واحد لكلمات 4+ أحرف).
//    • اقتراحات إكمال تلقائي + سجل بحث محلي.
//    • فلاتر وترتيب مبنيّة على بيانات حقيقية فقط (لا أرقام مصطنعة).
// ============================================================================
import type { Dish, Restaurant, Zone } from "@/types/database";
import type { FeatureSettings } from "./features";
import { isWithinOpeningHours } from "./openingHours";

// ---------------------------------------------------------------------------
// تطبيع عربي
// ---------------------------------------------------------------------------
const ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;

export function normalizeArabic(input: string): string {
  if (!input) return "";
  return input
    .toString()
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, "")
    .replace(TATWEEL, "")
    // أرقام عربية/فارسية → لاتينية
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ئ/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(input: string): string[] {
  const normalized = normalizeArabic(input);
  return normalized ? normalized.split(" ").filter((t) => t.length > 0) : [];
}

/** مسافة تحرير محدودة (Levenshtein) — تتوقف مبكراً إذا تجاوزت الحد. */
export function editDistanceWithin(a: string, b: string, max: number): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return false;
    prev = curr;
  }
  return prev[b.length] <= max;
}

/** هل يطابق الرمز نصاً ما؟ (بادئة أسرع + تحمّل خطأ إملائي واحد للكلمات الطويلة) */
function tokenMatches(token: string, haystackTokens: string[], haystackText: string): number {
  if (haystackText.includes(token)) {
    // مطابقة كاملة للكلمة تتفوّق على مطابقة جزئية
    return haystackTokens.includes(token) ? 3 : 2;
  }
  if (token.length >= 4) {
    for (const word of haystackTokens) {
      if (editDistanceWithin(token, word, 1)) return 1;
    }
  }
  return 0;
}

function buildHaystack(parts: Array<string | null | undefined>): { tokens: string[]; text: string } {
  const text = normalizeArabic(parts.filter(Boolean).join(" "));
  return { tokens: text.split(" ").filter(Boolean), text: ` ${text} ` };
}

// ---------------------------------------------------------------------------
// نموذج نتيجة البحث
// ---------------------------------------------------------------------------
export interface SearchableRestaurant {
  restaurant: Restaurant;
  /** الأطباق المتاحة/كل الأطباق */
  dishes: Dish[];
  /** أقل سعر متاح (للفلترة والترتيب) */
  minPrice: number | null;
  avgPrice: number | null;
  /** عدد الأطباق المتاحة */
  availableCount: number;
  /** هل يخدم المنطقة المختارة */
  servesZone: (zoneId: string | null) => boolean;
}

export interface SearchHit extends SearchableRestaurant {
  score: number;
  matchedDishes: Array<{ dish: Dish; score: number }>;
}

export interface SearchFilters {
  query: string;
  cuisine: string;            // "all" أو cuisineId/اسم
  openNow: boolean;
  deliveryOnly: boolean;
  pickupOnly: boolean;
  minRating: number;          // 0 = بلا فلترة
  maxPrice: number | null;    // أعلى سعر لطبق
  priceLevel: 0 | 1 | 2 | 3;  // 0 = الكل
  hasOffers: boolean;
  availableProductsOnly: boolean;
  zoneId: string | null;
}

export type SortKey = "featured" | "rating" | "popular" | "priceAsc" | "priceDesc" | "newest";

export const DEFAULT_FILTERS: SearchFilters = {
  query: "",
  cuisine: "all",
  openNow: false,
  deliveryOnly: false,
  pickupOnly: false,
  minRating: 0,
  maxPrice: null,
  priceLevel: 0,
  hasOffers: false,
  availableProductsOnly: false,
  zoneId: null,
};

export const SORT_LABELS: Record<SortKey, string> = {
  featured: "المميّزة",
  rating: "الأعلى تقييماً",
  popular: "الأكثر طلباً",
  priceAsc: "الأقل سعراً",
  priceDesc: "الأعلى سعراً",
  newest: "الأحدث",
};

export const FILTER_LABELS: Record<string, string> = {
  openNow: "مفتوح الآن",
  delivery: "توصيل",
  pickup: "استلام",
  cuisine: "المطبخ",
  price: "السعر",
  rating: "التقييم",
  offers: "عروض",
};

export function buildSearchIndex(
  restaurants: Restaurant[],
  dishes: Dish[],
  zones: Zone[],
): SearchableRestaurant[] {
  const dishesByRestaurant = new Map<string, Dish[]>();
  for (const dish of dishes) {
    const list = dishesByRestaurant.get(dish.restaurantId) || [];
    list.push(dish);
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  return restaurants.map((restaurant) => {
    const own = dishesByRestaurant.get(restaurant.id) || [];
    const available = own.filter((d) => d.available);
    const prices = (available.length > 0 ? available : own).map((d) => Number(d.price) || 0).filter((p) => p > 0);
    const minPrice = prices.length > 0 ? Math.min(...prices) : null;
    const avgPrice = prices.length > 0 ? prices.reduce((s, p) => s + p, 0) / prices.length : null;
    return {
      restaurant,
      dishes: own,
      minPrice,
      avgPrice,
      availableCount: available.length,
      servesZone: (zoneId: string | null) => {
        if (!zoneId) return true;
        const zone = zones.find((z) => z.id === zoneId);
        if (!zone) return true;
        return !zone.restaurantIds || zone.restaurantIds.length === 0
          || zone.restaurantIds.includes(restaurant.id);
      },
    };
  });
}

/** البحث النصي — يعيد النتائج مرتّبة بالصلة (ثم الفلترة لاحقاً). */
export function searchRestaurants(
  index: SearchableRestaurant[],
  query: string,
): SearchHit[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) {
    return index.map((item) => ({ ...item, score: 0, matchedDishes: [] }));
  }

  const hits: SearchHit[] = [];
  for (const item of index) {
    const r = item.restaurant;
    const restHay = buildHaystack([r.name, r.tagline, r.cuisine, r.address, ...(r.keywords || [])]);
    let score = 0;
    let allTokensMatched = true;

    for (const token of tokens) {
      let tokenScore = tokenMatches(token, restHay.tokens, restHay.text) * 3;
      if (tokenScore === 0) {
        // فئة/مطبخ
        const cuisineHay = buildHaystack([r.cuisine, r.cuisineId]);
        tokenScore = tokenMatches(token, cuisineHay.tokens, cuisineHay.text) * 2;
      }
      if (tokenScore === 0) allTokensMatched = false;
      score += tokenScore;
    }

    const matchedDishes: Array<{ dish: Dish; score: number }> = [];
    for (const dish of item.dishes) {
      const dishHay = buildHaystack([dish.name, dish.description, dish.category, ...(dish.keywords || [])]);
      let dishScore = 0;
      for (const token of tokens) {
        dishScore += tokenMatches(token, dishHay.tokens, dishHay.text);
      }
      if (dishScore > 0) {
        matchedDishes.push({ dish, score: dishScore });
        score += dishScore * (dish.available ? 2 : 0.5);
      }
    }

    if (score === 0) continue;
    // ✅ كل كلمات البحث موجودة = نتيجة أرجح
    if (allTokensMatched) score += 4;
    matchedDishes.sort((a, b) => b.score - a.score);
    hits.push({ ...item, score, matchedDishes: matchedDishes.slice(0, 4) });
  }

  return hits.sort((a, b) => b.score - a.score);
}

/** اقتراحات إكمال تلقائي من الأسماء والأطباق والمطابخ. */
export function buildSuggestions(
  index: SearchableRestaurant[],
  query: string,
  limit = 6,
): string[] {
  const q = normalizeArabic(query);
  if (q.length < 2) return [];
  const out = new Map<string, string>(); // normalized → display
  const push = (display: string) => {
    const norm = normalizeArabic(display);
    if (!norm || norm === q) return;
    if (!norm.startsWith(q) && !norm.includes(q)) return;
    if (!out.has(norm)) out.set(norm, display.trim());
  };

  for (const item of index) {
    push(item.restaurant.name);
    if (item.restaurant.cuisine) push(item.restaurant.cuisine);
    for (const dish of item.dishes.slice(0, 40)) push(dish.name);
    if (out.size >= limit * 4) break;
  }

  return [...out.values()]
    .sort((a, b) => {
      const an = normalizeArabic(a).startsWith(q) ? 0 : 1;
      const bn = normalizeArabic(b).startsWith(q) ? 0 : 1;
      return an - bn || a.length - b.length;
    })
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// الفلاتر والترتيب
// ---------------------------------------------------------------------------
const CN = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const PRICE_BOUNDS: Record<1 | 2 | 3, [number, number]> = {
  1: [0, 15],
  2: [15, 30],
  3: [30, Infinity],
};

export function applyFilters(
  hits: SearchHit[],
  filters: SearchFilters,
  features: FeatureSettings,
  now: Date = new Date(),
): SearchHit[] {
  return hits.filter(({ restaurant, minPrice, availableCount, servesZone }) => {
    if (!restaurant.active) return false;
    if (features.search.enabledFilters.includes("cuisine") && filters.cuisine !== "all") {
      if (restaurant.cuisineId !== filters.cuisine && restaurant.cuisine !== filters.cuisine) return false;
    }
    if (filters.openNow
        && features.search.enabledFilters.includes("openNow")
        && !isWithinOpeningHours(restaurant.openingHours, now)) {
      return false;
    }
    if (filters.deliveryOnly
        && features.search.enabledFilters.includes("delivery")
        && !servesZone(filters.zoneId)) {
      return false;
    }
    if (filters.pickupOnly && features.search.enabledFilters.includes("pickup")) {
      const blocked = features.pickup.disabledRestaurantIds?.includes(restaurant.id);
      const only = features.pickup.enabledRestaurantIds || [];
      const allowed = features.pickup.enabled
        && !blocked
        && (only.length === 0 || only.includes(restaurant.id))
        && restaurant.pickupEnabled !== false;
      if (!allowed) return false;
    }
    if (filters.minRating > 0 && CN(restaurant.rating) < filters.minRating) return false;
    if (filters.maxPrice !== null && (minPrice === null ? Infinity : minPrice) > filters.maxPrice) return false;
    if (filters.priceLevel !== 0 && restaurant.priceLevel && restaurant.priceLevel !== filters.priceLevel) {
      const [lo, hi] = PRICE_BOUNDS[filters.priceLevel];
      const price = minPrice;
      if (price !== null && (price < lo || price >= hi)) return false;
    }
    if (filters.hasOffers && features.search.enabledFilters.includes("offers") && !restaurant.promoTag) {
      return false;
    }
    if (filters.availableProductsOnly && availableCount === 0) return false;
    return true;
  });
}

export function sortHits(
  hits: SearchHit[],
  sort: SortKey,
  features: FeatureSettings,
): SearchHit[] {
  const featured = new Set(features.search.featuredRestaurantIds || []);
  const price = (h: SearchHit) => h.minPrice ?? Number.POSITIVE_INFINITY;
  const copy = [...hits];
  switch (sort) {
    case "rating":
      // ✅ المتوسط الحقيقي فقط؛ وعند التعادل: عدد التقييمات الأكبر أولاً
      return copy.sort(
        (a, b) => CN(b.restaurant.rating) - CN(a.restaurant.rating)
          || (b.restaurant.ratingCount || 0) - (a.restaurant.ratingCount || 0),
      );
    case "popular":
      // ✅ «الأكثر طلباً» = عدد التقييمات الحقيقي (لا رقم مصطنع)
      return copy.sort((a, b) => (b.restaurant.ratingCount || 0) - (a.restaurant.ratingCount || 0));
    case "priceAsc":
      return copy.sort((a, b) => price(a) - price(b));
    case "priceDesc":
      return copy.sort((a, b) => (b.minPrice ?? -1) - (a.minPrice ?? -1));
    case "newest":
      return copy.sort(
        (a, b) => (b.restaurant.createdAt || 0) - (a.restaurant.createdAt || 0),
      );
    case "featured":
    default:
      return copy.sort((a, b) => {
        const af = featured.has(a.restaurant.id) ? 1 : 0;
        const bf = featured.has(b.restaurant.id) ? 1 : 0;
        return bf - af || b.score - a.score || CN(b.restaurant.rating) - CN(a.restaurant.rating);
      });
  }
}

// ---------------------------------------------------------------------------
// سجل البحث المحلي (آخر عمليات البحث) — لا يُرسل للخادم
// ---------------------------------------------------------------------------
const HISTORY_KEY = "daghri:search-history:v1";

export function readSearchHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function pushSearchHistory(query: string, max = 6): string[] {
  const trimmed = query.trim();
  if (!trimmed || typeof window === "undefined") return readSearchHistory();
  const current = readSearchHistory().filter(
    (q) => normalizeArabic(q) !== normalizeArabic(trimmed),
  );
  const next = [trimmed, ...current].slice(0, Math.max(1, max));
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    /* لا مشكلة إن كان التخزين مغلقاً */
  }
  return next;
}

export function clearSearchHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(HISTORY_KEY);
  } catch {
    /* تجاهل */
  }
}
