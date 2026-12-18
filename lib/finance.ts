/**
 * Finance helpers shared by the server actions and the client screens
 * (supabase/migrations/20261218000000_finance.sql). Money is always whole
 * paise (integers) in code and in the database; rupees only at the edges
 * (typing an amount, showing one).
 */
import type { BadgeVariant } from "@/components/admin/ui";

export type ExpenseStatus =
  | "requested"
  | "approved"
  | "submitted"
  | "needs_changes"
  | "verified"
  | "paid"
  | "rejected"
  | "cancelled";

export const EXPENSE_STATUS: Record<ExpenseStatus, { label: string; variant: BadgeVariant; hint: string }> = {
  requested: { label: "Requested", variant: "warn", hint: "Waiting for finance to approve the spend" },
  approved: { label: "Approved", variant: "neutral", hint: "Go ahead and buy; then add the bill" },
  submitted: { label: "Bill submitted", variant: "warn", hint: "Waiting for finance to check the bill" },
  needs_changes: { label: "Needs changes", variant: "danger", hint: "Fix what finance asked for and resubmit" },
  verified: { label: "Verified", variant: "success", hint: "Bill accepted; payment pending" },
  paid: { label: "Paid", variant: "success", hint: "Paid and closed" },
  rejected: { label: "Rejected", variant: "danger", hint: "Not approved" },
  cancelled: { label: "Cancelled", variant: "neutral", hint: "Withdrawn" },
};

export const PAID_BY_LABELS = {
  org: "To be paid by the organisation (vendor)",
  self: "I paid (reimburse me)",
  advance: "Paid from my cash advance",
} as const;
export type PaidBy = keyof typeof PAID_BY_LABELS;

export const PAYMENT_MODES = ["upi", "bank", "cash", "cheque", "card", "other"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export const PAYMENT_MODE_LABELS: Record<string, string> = {
  upi: "UPI",
  bank: "Bank transfer",
  cash: "Cash",
  cheque: "Cheque",
  card: "Card",
  advance: "Cash advance",
  other: "Other",
};

export const FILE_KINDS = ["bill", "payment_proof", "quote", "acknowledgement", "other"] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const FILE_KIND_LABELS: Record<FileKind, string> = {
  bill: "Bill / invoice",
  payment_proof: "Payment proof",
  quote: "Quotation",
  acknowledgement: "Signed acknowledgement",
  other: "Other",
};

export const FINANCE_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const FINANCE_FILE_MAX_BYTES = 15 * 1024 * 1024;

/** "EXP-0042" */
export function expenseRef(refNo: number | string): string {
  return `EXP-${String(refNo).padStart(4, "0")}`;
}
/** "ADV-007" */
export function advanceRef(refNo: number | string): string {
  return `ADV-${String(refNo).padStart(3, "0")}`;
}

const INR = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const INR_WHOLE = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

/** ₹1,23,456.50, or ₹1,23,456 when there are no paise. */
export function formatINR(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || Number.isNaN(paise)) return "—";
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const text = abs % 100 === 0 ? INR_WHOLE.format(abs / 100) : INR.format(abs / 100);
  return `${negative ? "−" : ""}₹${text}`;
}

/** Short form for tiles: ₹16.57 L, ₹45.2 K. */
export function formatINRShort(paise: number): string {
  const rupees = paise / 100;
  const abs = Math.abs(rupees);
  if (abs >= 1e7) return `₹${(rupees / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `₹${(rupees / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `₹${(rupees / 1e3).toFixed(1)} K`;
  return formatINR(paise);
}

/** "1,234.50" or "1234.5" → 123450 paise. Null when not a valid amount. */
export function rupeesToPaise(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const text = String(input).replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** 123450 → "1234.50" (for an input's value). */
export function paiseToRupeesInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  return (paise / 100).toFixed(2).replace(/\.00$/, "");
}

/**
 * Quantity × unit rate (× days), plus GST at `gstRate` %, in paise.
 * Rounded to the nearest paisa, as on a bill.
 */
export function calcAmount(input: {
  quantity: number;
  unitRatePaise: number;
  days?: number | null;
  gstRate?: number | null;
}): { basePaise: number; gstPaise: number; totalPaise: number } {
  const base = Math.round(input.quantity * input.unitRatePaise * (input.days || 1));
  const gst = Math.round((base * (input.gstRate || 0)) / 100);
  return { basePaise: base, gstPaise: gst, totalPaise: base + gst };
}

/** The GST part of a GST-inclusive total. */
export function gstFromInclusive(totalPaise: number, gstRate: number): number {
  if (!gstRate) return 0;
  return Math.round(totalPaise - totalPaise / (1 + gstRate / 100));
}

/** Percentage used, for the bars (0–999, so overspend still shows). */
export function usedPercent(usedPaise: number, budgetPaise: number): number {
  if (budgetPaise <= 0) return usedPaise > 0 ? 999 : 0;
  return Math.min(999, Math.round((usedPaise / budgetPaise) * 100));
}

/** What each refusal from the database functions means, in words. */
export const FIN_RESULT_MESSAGES: Record<string, string> = {
  not_found: "That record doesn't exist, or you can't change it.",
  locked: "This can't be changed any more.",
  bad_line: "Choose a budget line from the list.",
  need_line: "Choose the budget line this comes out of first.",
  need_category: "Choose a budget category.",
  bad_title: "Describe it in 3–120 characters.",
  bad_paid_by: "Choose who pays.",
  bad_advance: "Choose one of your open cash advances.",
  bad_gst: "GST can't be more than the total.",
  need_amount: "Enter an amount greater than zero.",
  bad_mode: "Choose a payment mode.",
  wrong_status: "Someone else just changed this. Refresh to see where it stands.",
  own: "You can't approve or pay your own request or bill. Ask another finance member.",
  need_note: "Write a short note saying why.",
  bad_note: "Keep the note under 500 characters.",
  need_bill: "Attach the bill or invoice before verifying.",
  needs_super_admin: "This needs the super-admin's approval.",
  need_ref: "Enter the UTR or reference number of the payment.",
  bad_ref: "The reference is too long.",
  bad_date: "Enter the date it was paid.",
  none: "Select at least one bill.",
  bad_kind: "Choose what the file is.",
  bad_file: "Upload the file again.",
  bad_target: "Upload the file again.",
  need_reason: "Give a reason (5–500 characters).",
  insufficient: "The line you're moving money from doesn't have that much left.",
  settled: "This advance is already settled.",
  too_much: "That's more than what is left of the advance.",
  open_bills: "Some bills from this advance are still open. Decide on them first.",
  unbalanced: "Bills plus cash returned must equal the advance before settling.",
  bad_decision: "Choose approve, send back or reject.",
};

export function finMessage(code: string | undefined | null): string {
  return (code && FIN_RESULT_MESSAGES[code]) || "Something went wrong. Try again.";
}

/** Date in IST as "18 Dec 2026". */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00+05:30`) : new Date(value);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

/** Today in IST, YYYY-MM-DD. */
export function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}
