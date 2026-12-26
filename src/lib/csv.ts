// src/lib/csv.ts
// تصدير CSV آمن للملفات المحاسبية — بلا مكتبات إضافية.
// - BOM ليفتح Excel العربية بشكل صحيح.
// - تهريب علامات التنصيص.
// - منع CSV/Formula Injection (خلايا تبدأ بـ = + - @).

export type CsvCell = string | number | boolean | null | undefined;

function safeCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function buildCsv(rows: CsvCell[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(safeCell).join(",")).join("\r\n");
}

export function downloadCsv(filename: string, rows: CsvCell[][]) {
  const blob = new Blob([buildCsv(rows)], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function stampForFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
