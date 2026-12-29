"use client";

import React, { useEffect, useState } from "react";
import { Download, Wallet } from "lucide-react";
import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { formatPrice } from "@/constants/currency";
import { downloadCsv, stampForFilename } from "@/lib/csv";
import type { RestaurantWallet } from "@/types/database";

interface Entry {
  id: string;
  orderId?: string;
  orderTotal?: number;
  restaurantPayable?: number;
  platformCommission?: number;
  createdAt?: number;
  type?: string;
  amountPaid?: number;
}

export function VendorFinance({ restaurantId }: { restaurantId: string }) {
  const [wallet, setWallet] = useState<RestaurantWallet | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const [walletSnap, ledgerSnap] = await Promise.all([
          getDoc(doc(db, "restaurantWallets", restaurantId)),
          getDocs(
            query(
              collection(db, "ledger"),
              where("restaurantId", "==", restaurantId),
              orderBy("createdAt", "desc"),
              limit(50),
            ),
          ),
        ]);
        if (!alive) return;
        setWallet(
          walletSnap.exists()
            ? ({ restaurantId, ...walletSnap.data() } as RestaurantWallet)
            : null,
        );
        setEntries(
          ledgerSnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ...data,
              createdAt: data.createdAt?.toMillis?.() || data.createdAt,
            } as Entry;
          }),
        );
      } catch (e) {
        console.error("vendor finance", e);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [restaurantId]);

  const exportStatement = () => {
    const rows: (string | number)[][] = [
      ["النوع", "الطلب", "قيمة الطلب", "عمولة المنصة", "صافي المطعم", "المبلغ المصروف", "التاريخ"],
      ...entries.map((e) => [
        e.type === "restaurant_payout" ? "صرف مستحقات" : "تسليم طلب",
        e.orderId || "",
        e.orderTotal || 0,
        e.platformCommission || 0,
        e.restaurantPayable || 0,
        e.amountPaid || 0,
        e.createdAt ? new Date(Number(e.createdAt)).toISOString() : "",
      ]),
    ];
    downloadCsv(`restaurant-statement-${restaurantId}-${stampForFilename()}.csv`, rows);
  };

  if (loading) {
    return <p className="glass rounded-2xl p-6 text-center text-xs text-foreground-muted">جارٍ التحميل…</p>;
  }

  return (
    <div className="space-y-4 pb-8" dir="rtl">
      <div className="glass rounded-2xl p-4">
        <p className="flex items-center gap-2 text-xs font-bold text-foreground-muted">
          <Wallet className="size-4 text-primary" /> المستحقات المعلّقة للمطعم
        </p>
        <p className="mt-1 text-2xl font-extrabold text-primary">
          {formatPrice(Number(wallet?.pendingBalance) || 0)}
        </p>
        <p className="mt-1 text-[11px] text-foreground-muted">
          إجمالي المستحق التراكمي: {formatPrice(Number(wallet?.lifetimeEarned) || 0)}
          {" · "}تُصرف من الإدارة عبر تبويب المالية.
        </p>
      </div>

      <div className="glass rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">آخر الحركات ({entries.length})</h3>
          <button
            type="button"
            onClick={exportStatement}
            disabled={entries.length === 0}
            className="flex items-center gap-1 rounded-lg border border-glass-border bg-secondary px-2.5 py-1.5 text-[11px] font-bold text-foreground disabled:opacity-50"
          >
            <Download className="size-3.5" /> كشف CSV
          </button>
        </div>
        {entries.length === 0 ? (
          <p className="text-xs text-foreground-muted">لا حركات مالية بعد.</p>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-secondary p-3 text-[11px]"
              >
                <div>
                  <p className="font-bold">
                    {entry.type === "restaurant_payout"
                      ? "صرف مستحقات"
                      : `طلب #${entry.orderId?.slice(-6)}`}
                  </p>
                  <p className="text-foreground-muted">
                    {entry.createdAt
                      ? new Date(Number(entry.createdAt)).toLocaleString("ar-EG")
                      : ""}
                  </p>
                </div>
                <div className="text-left">
                  <p className="font-extrabold text-primary">
                    {formatPrice(
                      Number(
                        entry.type === "restaurant_payout"
                          ? entry.amountPaid
                          : entry.restaurantPayable,
                      ) || 0,
                    )}
                  </p>
                  {entry.type !== "restaurant_payout" && (
                    <p className="text-[10px] text-foreground-muted">
                      عمولة: {formatPrice(Number(entry.platformCommission) || 0)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
