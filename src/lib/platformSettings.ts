import { doc, getDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import app, { db } from "./firebase";
import type { PlatformSettings } from "@/types/database";

const functionsRegional = getFunctions(app, "europe-west1");
const updateFn = httpsCallable<
  Partial<PlatformSettings>,
  { ok: boolean }
>(functionsRegional, "updatePlatformSettings");

export const DEFAULT_PLATFORM_SETTINGS: Required<
  Pick<PlatformSettings, "allowNewOrders" | "maintenanceMode">
> = {
  allowNewOrders: true,
  maintenanceMode: false,
};

export async function fetchPlatformSettings(): Promise<PlatformSettings> {
  try {
    const snap = await getDoc(doc(db, "platformSettings", "general"));
    if (!snap.exists()) return { ...DEFAULT_PLATFORM_SETTINGS };
    const data = snap.data();
    return {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...data,
      updatedAt: data.updatedAt?.toMillis?.() || data.updatedAt || 0,
    } as PlatformSettings;
  } catch (error) {
    console.warn("Platform settings unavailable:", error);
    return { ...DEFAULT_PLATFORM_SETTINGS };
  }
}

export async function savePlatformSettings(
  settings: Partial<PlatformSettings>,
): Promise<{ ok: boolean; message?: string }> {
  try {
    await updateFn(settings);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, message: e?.message || "تعذّر حفظ الإعدادات" };
  }
}
