/** How a report cell reads on screen and in exports (no heavy imports). */
export type ExportCol = { key: string; label: string; type: "text" | "money" | "date" | "datetime" | "number" | "percent" };

export const ist = (iso: string, time: boolean) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  }).format(new Date(iso));

export function cellText(col: ExportCol, v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (col.type === "money") return (Number(v) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (col.type === "percent") return `${v}%`;
  if (col.type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? ist(`${v}T00:00:00+05:30`, false) : ist(String(v), false);
  if (col.type === "datetime") return ist(String(v), true);
  return String(v);
}

