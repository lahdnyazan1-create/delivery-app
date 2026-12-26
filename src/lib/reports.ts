import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { collection, getDocs, limit, orderBy, query } from "firebase/firestore";
import { db } from "@/lib/firebase";

export interface DailyReport {
  dateKey: string;
  ordersCount: number;
  deliveredCount: number;
  cancelledCount: number;
  rejectedCount?: number;
  activeCount: number;
  grossSales: number;
  foodNet: number;
  deliveryFees: number;
  discounts: number;
  platformCommission: number;
  restaurantNet: number;
  driverEarnings: number;
  cashCollected: number;
  cashShortfall?: number;
  prepaidTotal?: number;
  cashDueToAdmin?: number;
  avgOrderValue: number;
  byStatus?: Record<string, number>;
  topRestaurants?: { id: string; name: string; orders: number; sales: number }[];
  complete?: boolean;
  generatedAt?: { toMillis?: () => number } | number;
}

export async function fetchDailyReports(count = 31): Promise<DailyReport[]> {
  const snap = await getDocs(
    query(collection(db, "reports"), orderBy("dateKey", "desc"), limit(count)),
  );
  return snap.docs.map((d) => d.data() as DailyReport);
}

export async function generateReport(date?: string) {
  const fn = httpsCallable<{ date?: string }, { ok: boolean; report: DailyReport }>(
    functions,
    "generateDailyReport",
  );
  const res = await fn(date ? { date } : {});
  return res.data.report;
}
