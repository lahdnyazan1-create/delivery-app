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
  /** ✅ التقرير نهائي فقط إذا قرأ كل الصفحات بلا اقتطاع */
  final?: boolean;
  status?: "final" | "partial";
  rebuiltAt?: { toMillis?: () => number } | number;
  generatedAt?: { toMillis?: () => number } | number;
}

export async function fetchDailyReports(count = 31): Promise<DailyReport[]> {
  const snap = await getDocs(
    query(collection(db, "reports"), orderBy("dateKey", "desc"), limit(count)),
  );
  return snap.docs.map((d) => d.data() as DailyReport);
}

export async function generateReport(
  date?: string,
  options: { force?: boolean } = {},
): Promise<{ report: DailyReport; rebuilt: boolean; existingFinal?: boolean; message?: string }> {
  const fn = httpsCallable<
    { date?: string; force?: boolean },
    {
      ok: boolean;
      report: DailyReport;
      rebuilt?: boolean;
      existingFinal?: boolean;
      message?: string;
    }
  >(functions, "generateDailyReport");
  const res = await fn({ ...(date ? { date } : {}), ...(options.force ? { force: true } : {}) });
  return {
    report: res.data.report,
    rebuilt: res.data.rebuilt !== false,
    existingFinal: res.data.existingFinal,
    message: res.data.message,
  };
}

export interface ReportRangeResult {
  dateKey: string;
  status: "rebuilt" | "skipped_locked" | "failed" | "not_reached";
  final?: boolean;
  error?: string;
}

/**
 * ✅ إعادة بناء تقارير نطاق — استدعاء واحد يعالج حتى 31 يوماً أو 240 ثانية،
 *    ويعيد `nextDate` للاستكمال بدل إسقاط أي يوم بصمت.
 */
export async function rebuildReportRange(params: {
  from: string;
  to: string;
  force?: boolean;
}): Promise<{
  rebuilt: number;
  partial: number;
  failed: number;
  skipped: number;
  stoppedEarly: boolean;
  nextDate: string | null;
  results: ReportRangeResult[];
}> {
  const fn = httpsCallable<
    { from: string; to: string; force?: boolean },
    {
      ok: boolean;
      rebuilt: number;
      partial: number;
      failed: number;
      skipped: number;
      stoppedEarly: boolean;
      nextDate: string | null;
      results: ReportRangeResult[];
    }
  >(functions, "rebuildDailyReports");
  const res = await fn(params);
  return res.data;
}
