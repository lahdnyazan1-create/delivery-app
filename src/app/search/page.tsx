// src/app/search/page.tsx
// ============================================================================
// ✅ بحث متقدم: نص حر (اسم مطعم/طبق/وصف/فئة/كلمة مفتاحية) + اقتراحات فورية
//    + سجل بحث محلي + فلاتر (مفتوح الآن، توصيل، استلام، مطبخ، سعر، تقييم،
//    عروض، منتجات متاحة) + ترتيب (تقييم/الأكثر طلباً/سعر/أحدث/مميّزة).
//    كل شيء محلي بلا أي خدمة بحث مدفوعة، والفلاتر تُخفى إذا عطّلتها الإدارة.
// ============================================================================
"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Search as SearchIcon, X, SlidersHorizontal, Clock, TrendingUp, RotateCcw } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { CuisineSlider } from "@/components/home/CuisineSlider";
import { RestaurantCard } from "@/components/home/RestaurantCard";
import { useAppStore } from "@/store/useAppStore";
import { formatPrice } from "@/constants/currency";
import { useFeatures } from "@/lib/features";
import {
  DEFAULT_FILTERS,
  FILTER_LABELS,
  SORT_LABELS,
  applyFilters,
  buildSearchIndex,
  buildSuggestions,
  clearSearchHistory,
  pushSearchHistory,
  readSearchHistory,
  searchRestaurants,
  sortHits,
  type SearchFilters,
  type SortKey,
} from "@/lib/search";

function Toggle({
  active, onClick, children,
}: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`no-select touch-target shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-bold transition ${
        active ? "bg-primary text-white" : "glass text-foreground-muted"
      }`}
    >
      {children}
    </button>
  );
}

function SearchContent() {
  const params = useSearchParams();
  const { restaurants, dishes, zones, selectedZoneId } = useAppStore();
  const { features } = useFeatures();

  const categoryParam = params.get("category");
  const queryParam = params.get("q") || "";

  const [query, setQuery] = useState(queryParam);
  const [filters, setFilters] = useState<SearchFilters>({
    ...DEFAULT_FILTERS,
    cuisine: categoryParam || "all",
    zoneId: selectedZoneId,
  });
  const [sort, setSort] = useState<SortKey>("featured");
  const [showFilters, setShowFilters] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setHistory(readSearchHistory()), []);
  useEffect(() => {
    if (categoryParam !== null) setFilters((f) => ({ ...f, cuisine: categoryParam || "all" }));
  }, [categoryParam]);
  useEffect(() => setFilters((f) => ({ ...f, zoneId: selectedZoneId })), [selectedZoneId]);

  // ✅ فهرس البحث يُبنى مرة واحدة عند تغيّر البيانات
  const index = useMemo(
    () => buildSearchIndex(restaurants, dishes, zones),
    [restaurants, dishes, zones],
  );

  const suggestions = useMemo(
    () => (features.search.suggestionsEnabled ? buildSuggestions(index, query, 6) : []),
    [index, query, features.search.suggestionsEnabled],
  );

  const results = useMemo(() => {
    const hits = searchRestaurants(index, query);
    const filtered = applyFilters(hits, filters, features);
    return sortHits(filtered, sort, features);
  }, [index, query, filters, features, sort]);

  const commitQuery = (value: string) => {
    setQuery(value);
    setSuggestOpen(false);
    if (value.trim().length >= 2) {
      setHistory(pushSearchHistory(value, features.search.recentSearchesSize));
    }
  };

  const activeFilterCount = [
    filters.openNow,
    filters.deliveryOnly,
    filters.pickupOnly,
    filters.hasOffers,
    filters.availableProductsOnly,
    filters.minRating > 0,
    filters.maxPrice !== null,
    filters.priceLevel !== 0,
    filters.cuisine !== "all",
  ].filter(Boolean).length;

  const resetFilters = () => setFilters({ ...DEFAULT_FILTERS, zoneId: selectedZoneId });

  const sortOptions = (Object.keys(SORT_LABELS) as SortKey[])
    .filter((key) => features.search.enabledSorts.includes(key));

  return (
    <>
      <h1 className="mb-3 text-2xl font-extrabold">البحث</h1>

      {/* حقل البحث + الاقتراحات */}
      <div className="relative mb-3">
        <label className="glass flex items-center gap-3 rounded-2xl px-3 py-2.5">
          <SearchIcon className="size-5 shrink-0 text-foreground-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSuggestOpen(true);
            }}
            onFocus={() => setSuggestOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitQuery(query);
              if (e.key === "Escape") setSuggestOpen(false);
            }}
            placeholder="مطعم، طبق، مطبخ، أو وصف…"
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground-muted"
            aria-label="البحث عن مطاعم وأطباق"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="no-select flex size-7 items-center justify-center rounded-full bg-foreground/10 text-foreground-muted"
              aria-label="مسح البحث"
            >
              <X className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`no-select flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold ${
              activeFilterCount > 0 ? "bg-primary text-white" : "bg-secondary text-foreground-muted"
            }`}
            aria-expanded={showFilters}
          >
            <SlidersHorizontal className="size-3.5" />
            فلترة{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
          </button>
        </label>

        {suggestOpen && (suggestions.length > 0 || history.length > 0) && (
          <div className="glass absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-2xl p-2">
            {suggestions.length > 0 && (
              <ul>
                {suggestions.map((suggestion) => (
                  <li key={suggestion}>
                    <button
                      type="button"
                      onClick={() => commitQuery(suggestion)}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-right text-sm text-foreground hover:bg-foreground/5"
                    >
                      <SearchIcon className="size-3.5 text-foreground-muted" />
                      {suggestion}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!query && history.length > 0 && (
              <div className="border-t border-glass-border pt-2">
                <div className="mb-1 flex items-center justify-between px-2">
                  <p className="flex items-center gap-1 text-[10px] font-bold text-foreground-muted">
                    <Clock className="size-3" /> بحثك الأخير
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      clearSearchHistory();
                      setHistory([]);
                    }}
                    className="text-[10px] font-bold text-danger"
                  >
                    حذف
                  </button>
                </div>
                {history.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => commitQuery(item)}
                    className="block w-full rounded-xl px-2.5 py-1.5 text-right text-xs text-foreground-muted hover:bg-foreground/5"
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* الفلاتر */}
      {showFilters && (
        <div className="glass mb-4 space-y-3 rounded-3xl p-4" dir="rtl">
          <div className="flex flex-wrap gap-2">
            {features.search.enabledFilters.includes("openNow") && (
              <Toggle active={filters.openNow} onClick={() => setFilters((f) => ({ ...f, openNow: !f.openNow }))}>
                {FILTER_LABELS.openNow}
              </Toggle>
            )}
            {features.search.enabledFilters.includes("delivery") && (
              <Toggle active={filters.deliveryOnly} onClick={() => setFilters((f) => ({ ...f, deliveryOnly: !f.deliveryOnly }))}>
                {FILTER_LABELS.delivery}
              </Toggle>
            )}
            {features.search.enabledFilters.includes("pickup") && features.pickup.enabled && (
              <Toggle active={filters.pickupOnly} onClick={() => setFilters((f) => ({ ...f, pickupOnly: !f.pickupOnly }))}>
                {FILTER_LABELS.pickup}
              </Toggle>
            )}
            {features.search.enabledFilters.includes("offers") && (
              <Toggle active={filters.hasOffers} onClick={() => setFilters((f) => ({ ...f, hasOffers: !f.hasOffers }))}>
                عروض
              </Toggle>
            )}
            <Toggle
              active={filters.availableProductsOnly}
              onClick={() => setFilters((f) => ({ ...f, availableProductsOnly: !f.availableProductsOnly }))}
            >
              منتجات متاحة
            </Toggle>
          </div>

          {features.search.enabledFilters.includes("rating") && (
            <div>
              <p className="mb-1.5 text-[11px] font-bold text-foreground-muted">أدنى تقييم</p>
              <div className="flex gap-2">
                {[0, 3, 4, 4.5].map((value) => (
                  <Toggle
                    key={value}
                    active={filters.minRating === value}
                    onClick={() => setFilters((f) => ({ ...f, minRating: value }))}
                  >
                    {value === 0 ? "الكل" : `${value}+ ★`}
                  </Toggle>
                ))}
              </div>
            </div>
          )}

          {features.search.enabledFilters.includes("price") && (
            <div>
              <p className="mb-1.5 text-[11px] font-bold text-foreground-muted">السعر</p>
              <div className="flex flex-wrap gap-2">
                {[
                  { level: 0 as const, label: "الكل" },
                  { level: 1 as const, label: "حتى 15 ₪" },
                  { level: 2 as const, label: "15-30 ₪" },
                  { level: 3 as const, label: "أكثر من 30 ₪" },
                ].map((option) => (
                  <Toggle
                    key={option.level}
                    active={filters.priceLevel === option.level}
                    onClick={() => setFilters((f) => ({ ...f, priceLevel: option.level }))}
                  >
                    {option.label}
                  </Toggle>
                ))}
              </div>
            </div>
          )}

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="flex items-center gap-1 text-[11px] font-bold text-primary"
            >
              <RotateCcw className="size-3" /> إعادة ضبط الفلاتر
            </button>
          )}
        </div>
      )}

      <div className="mb-4">
        <CuisineSlider
          value={filters.cuisine}
          onChange={(value) => setFilters((f) => ({ ...f, cuisine: value }))}
        />
      </div>

      {/* الترتيب */}
      {sortOptions.length > 1 && (
        <div className="-mx-4 mb-4 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ul className="flex w-max gap-2">
            {sortOptions.map((key) => (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => setSort(key)}
                  className={`no-select touch-target whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-bold transition ${
                    sort === key ? "bg-accent text-white" : "glass text-foreground-muted"
                  }`}
                >
                  {SORT_LABELS[key]}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mb-3 flex items-center gap-1 text-xs font-medium text-foreground-muted">
        <TrendingUp className="size-3.5" />
        {results.length} مطعم{query ? ` لـ «${query}»` : ""}
        {filters.maxPrice !== null ? ` — حتى ${formatPrice(filters.maxPrice)}` : ""}
      </p>

      {results.length === 0 ? (
        <div className="glass rounded-2xl px-4 py-10 text-center">
          <p className="text-sm font-bold text-foreground">لا توجد نتائج مطابقة</p>
          <p className="mt-1 text-xs text-foreground-muted">
            جرّب كلمة أقصر أو أزل بعض الفلاتر.
          </p>
          {(query || activeFilterCount > 0) && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                resetFilters();
              }}
              className="no-select touch-target mt-3 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white"
            >
              مسح البحث والفلاتر
            </button>
          )}
        </div>
      ) : (
        <ul className="space-y-4">
          {results.map((hit, indexPosition) => (
            <li key={hit.restaurant.id}>
              <RestaurantCard restaurant={hit.restaurant} index={indexPosition} />
              {hit.matchedDishes.length > 0 && query.trim() && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 px-1">
                  {hit.matchedDishes.map(({ dish }) => (
                    <Link
                      key={dish.id}
                      href={`/restaurant/${hit.restaurant.id}?dish=${dish.id}`}
                      className="rounded-full bg-secondary px-2.5 py-1 text-[10px] font-bold text-foreground-muted"
                    >
                      {dish.name} · {formatPrice(dish.price)}
                      {!dish.available && " (غير متاح)"}
                    </Link>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function SearchPage() {
  return (
    <AppShell>
      <Suspense fallback={<p className="text-sm text-foreground-muted">جارِ التحميل…</p>}>
        <SearchContent />
      </Suspense>
    </AppShell>
  );
}
