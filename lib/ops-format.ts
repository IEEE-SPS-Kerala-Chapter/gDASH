/** Display helpers shared by the Operations tabs. Event times are India time. */

export const POSITION_LABELS: Record<string, string> = {
  gadgeon_professional: "Gadgeon professional",
  sps_professional: "IEEE SPS KC professional",
  student_lead: "Student lead",
  volunteer: "Volunteer",
};

const IST = "Asia/Kolkata";

export function formatIstDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatIstTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

/** "Sat 16 Jan, 9:30 pm – 11:30 pm" (the end shows its date only if it differs). */
export function formatIstRange(startIso: string, endIso: string): string {
  const day = (iso: string) =>
    new Intl.DateTimeFormat("en-IN", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  const end = day(startIso) === day(endIso) ? formatIstTime(endIso) : formatIstDateTime(endIso);
  return `${formatIstDateTime(startIso)} – ${end}`;
}

/** ISO → the value an <input type="datetime-local"> wants, in India time. */
export function isoToIstLocal(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export type ShiftPhase = "upcoming" | "open" | "live" | "ended";

/** Check-in opens 30 minutes before a shift starts (matches check_in_shift()). */
export function shiftPhase(startIso: string, endIso: string, now = Date.now()): ShiftPhase {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (now > end) return "ended";
  if (now >= start) return "live";
  if (now >= start - 30 * 60_000) return "open";
  return "upcoming";
}
