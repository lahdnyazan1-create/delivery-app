import type { OpeningHours } from "@/types/database";

export const BUSINESS_TIME_ZONE = "Asia/Hebron";
export const ARABIC_DAYS = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];

function toMinutes(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value || "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function zonedDayAndMinutes(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  const map: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  const day = map[get("weekday")] ?? new Date().getDay();
  const hour = Number(get("hour")) % 24;
  return { day, minutes: hour * 60 + Number(get("minute")) };
}

export function isWithinOpeningHours(
  hours: OpeningHours | null | undefined,
  now = new Date(),
): boolean {
  if (!hours?.open || !hours?.close) return true;
  const open = toMinutes(hours.open);
  const close = toMinutes(hours.close);
  if (open === null || close === null || open === close) return true;

  const { day, minutes } = zonedDayAndMinutes(now);
  const allowedDays =
    Array.isArray(hours.days) && hours.days.length > 0 ? hours.days : [0, 1, 2, 3, 4, 5, 6];

  if (open < close) {
    return allowedDays.includes(day) && minutes >= open && minutes < close;
  }
  // دوام ليلي: من open حتى منتصف الليل (يوم اليوم) أو بعد منتصف الليل
  // حتى close (يوم الأمس)
  if (minutes >= open) return allowedDays.includes(day);
  if (minutes < close) return allowedDays.includes((day + 6) % 7);
  return false;
}

export function openingHoursLabel(hours: OpeningHours | null | undefined): string {
  if (!hours?.open || !hours?.close) return "بلا قيود وقتية";
  const days =
    Array.isArray(hours.days) && hours.days.length > 0 && hours.days.length < 7
      ? hours.days.map((d) => ARABIC_DAYS[d]).join("، ")
      : "كل الأيام";
  return `${days} · ${hours.open}–${hours.close}`;
}
