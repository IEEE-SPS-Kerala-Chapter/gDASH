/**
 * Finance helpers shared by the server actions and the client screens
 * (supabase/migrations/20261224000000_finance_srs.sql, built to the
 * g-IGNITE Finance Management SRS). Money is always whole paise (integers)
 * in code and in the database; rupees only at the edges (typing an amount,
 * showing one). Currency is INR.
 */
import type { BadgeVariant } from "@/components/admin/ui";

// ---------------------------------------------------------------------------
// Who the caller is, for Finance (my_fin_access()).
// ---------------------------------------------------------------------------

export type FinAccess = {
  /** "primary" / "alternate" when this person is a Budget Owner. */
  owner: "primary" | "alternate" | null;
  /** Budget Owner and signed in with 2FA, so allowed to act as one. */
  owner_ok: boolean;
  requester: boolean;
  budget_viewer: boolean;
  lead_committees: { id: string; name: string }[];
  super_admin: boolean;
  admin: boolean;
  submissions_enabled: boolean;
  budget_approved: boolean;
};

export function hasAnyFinanceAccess(a: FinAccess | null | undefined): boolean {
  return Boolean(
    a && (a.owner || a.requester || a.budget_viewer || a.lead_committees.length > 0 || a.super_admin || a.admin),
  );
}

/** Sees every transaction: the Budget Owner (with 2FA) and the Super Admin. */
export function seesAll(a: FinAccess): boolean {
  return a.owner_ok || a.super_admin;
}

export function seesBudget(a: FinAccess): boolean {
  return seesAll(a) || a.budget_viewer || a.lead_committees.length > 0;
}

export const ACCESS_LABELS = {
  requester: "Requester",
  budget_viewer: "Budget viewer",
  committee_lead: "Committee lead",
} as const;
export type AccessKind = keyof typeof ACCESS_LABELS;
export const ACCESS_HINTS: Record<AccessKind, string> = {
  requester: "Raises cash advances, submits bills against them and raises direct vendor bills",
  budget_viewer: "Reads the whole budget: allocations, actuals, commitments and balances",
  committee_lead: "Reads only their committee's part of the budget",
};

// ---------------------------------------------------------------------------
// Statuses (SRS §5.5): approval, payment, lifecycle and verification are
// stored separately.
// ---------------------------------------------------------------------------

type StatusMeta = { label: string; variant: BadgeVariant };

export const APPROVAL_STATUS: Record<string, StatusMeta> = {
  draft: { label: "Draft", variant: "neutral" },
  submitted: { label: "Submitted", variant: "warn" },
  under_review: { label: "Under review", variant: "warn" },
  approved: { label: "Approved", variant: "success" },
  rejected: { label: "Rejected", variant: "danger" },
  returned: { label: "Returned for correction", variant: "danger" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

export const PAYMENT_STATUS: Record<string, StatusMeta> = {
  not_initiated: { label: "Not initiated", variant: "neutral" },
  email_generated: { label: "Email generated", variant: "warn" },
  email_sent: { label: "Email sent", variant: "warn" },
  processing: { label: "Processing", variant: "warn" },
  partially_disbursed: { label: "Partially disbursed", variant: "warn" },
  disbursed: { label: "Disbursed", variant: "success" },
  partially_paid: { label: "Partially paid", variant: "warn" },
  paid: { label: "Paid", variant: "success" },
  on_hold: { label: "On hold", variant: "danger" },
  failed: { label: "Failed", variant: "danger" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

export const LIFECYCLE_STATUS: Record<string, StatusMeta> = {
  not_started: { label: "Not started", variant: "neutral" },
  active: { label: "Active", variant: "warn" },
  partially_accounted: { label: "Partially accounted", variant: "warn" },
  refund_pending: { label: "Refund pending", variant: "danger" },
  settled: { label: "Settled", variant: "success" },
  refunded: { label: "Refunded", variant: "success" },
  closed: { label: "Closed", variant: "neutral" },
};

export const ENTRY_STATUS: Record<string, StatusMeta> = {
  submitted: { label: "Submitted", variant: "warn" },
  under_review: { label: "Under review", variant: "warn" },
  verified: { label: "Verified", variant: "success" },
  rejected: { label: "Rejected", variant: "danger" },
  returned: { label: "Returned for clarification", variant: "danger" },
};

export const VENDOR_STATUS: Record<string, StatusMeta> = {
  draft: { label: "Draft", variant: "neutral" },
  pending_verification: { label: "Pending verification", variant: "warn" },
  active: { label: "Active", variant: "success" },
  inactive: { label: "Inactive", variant: "neutral" },
};

export const INSTRUCTION_STATUS: Record<string, StatusMeta> = {
  generated: { label: "Generated, not sent", variant: "warn" },
  sent: { label: "Sent", variant: "success" },
  superseded: { label: "Superseded", variant: "neutral" },
  invalidated: { label: "Invalidated", variant: "danger" },
};

export const BUDGET_REQUEST_STATUS: Record<string, StatusMeta> = {
  pending: { label: "Waiting for Super Admin", variant: "warn" },
  approved: { label: "Budget added", variant: "success" },
  rejected: { label: "Refused", variant: "danger" },
  withdrawn: { label: "Withdrawn", variant: "neutral" },
};

export const STATUS_SETS = {
  approval: APPROVAL_STATUS,
  payment: PAYMENT_STATUS,
  lifecycle: LIFECYCLE_STATUS,
  entry: ENTRY_STATUS,
  vendor: VENDOR_STATUS,
  instruction: INSTRUCTION_STATUS,
  budget_request: BUDGET_REQUEST_STATUS,
} as const;
export type StatusSet = keyof typeof STATUS_SETS;

export function statusLabel(set: StatusSet, status: string | null | undefined): string {
  if (!status) return "—";
  return STATUS_SETS[set][status]?.label ?? status;
}

// ---------------------------------------------------------------------------
// Payment methods, modes and documents.
// ---------------------------------------------------------------------------

export const PAYMENT_METHODS = ["neft", "rtgs", "imps", "upi", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  neft: "NEFT",
  rtgs: "RTGS",
  imps: "IMPS",
  upi: "UPI",
  cheque: "Cheque",
  cash: "Cash",
  other: "Other",
};
export const DISBURSEMENT_MODES = ["neft", "rtgs", "imps", "upi", "cheque", "cash", "other"] as const;
export const BILL_PAYMENT_MODES = ["neft", "rtgs", "imps", "upi", "cheque", "other"] as const;

export const FILE_KINDS = [
  "supporting",
  "receipt",
  "invoice",
  "payment_proof",
  "refund_proof",
  "vendor_document",
  "bank_proof",
  "other",
] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const FILE_KIND_LABELS: Record<FileKind, string> = {
  supporting: "Supporting document",
  receipt: "Bill / receipt",
  invoice: "Invoice",
  payment_proof: "Payment proof",
  refund_proof: "Refund proof",
  vendor_document: "Vendor document (PAN, GST, MSME)",
  bank_proof: "Bank proof (cancelled cheque, letter)",
  other: "Other",
};

export const FILE_TARGETS = ["advance", "entry", "bill", "vendor", "disbursement", "refund", "bill_payment", "fund_receipt"] as const;
export type FileTarget = (typeof FILE_TARGETS)[number];

export const FINANCE_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
export const FINANCE_FILE_MAX_BYTES = 15 * 1024 * 1024;

export const VENDOR_TYPES: Record<string, string> = {
  company: "Company",
  proprietorship: "Proprietorship",
  partnership: "Partnership",
  llp: "LLP",
  individual: "Individual",
  government: "Government body",
  other: "Other",
};
export const GST_REG_TYPES: Record<string, string> = {
  regular: "Regular",
  composition: "Composition",
  sez: "SEZ",
  other: "Other",
};
export const MSME_STATUS: Record<string, string> = {
  not_msme: "Not MSME",
  micro: "Micro",
  small: "Small",
  medium: "Medium",
};

export const INDIAN_STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
];

// ---------------------------------------------------------------------------
// Reference numbers.
// ---------------------------------------------------------------------------

const pad = (n: number | string, w: number) => String(n).padStart(w, "0");
/** "CA-0007" cash advance request */
export const advanceRef = (n: number | string) => `CA-${pad(n, 4)}`;
/** "CA-EXP-0012" expenditure entry against an advance */
export const entryRef = (n: number | string) => `CA-EXP-${pad(n, 4)}`;
/** "DB-0003" direct bill request */
export const billRef = (n: number | string) => `DB-${pad(n, 4)}`;
export const budgetRequestRef = (n: number | string) => `BR-${pad(n, 4)}`;
/** "VEN-004" */
export const vendorRef = (n: number | string) => `VEN-${pad(n, 3)}`;
export const disbursementRef = (n: number | string) => `DSB-${pad(n, 4)}`;
export const refundRef = (n: number | string) => `RFD-${pad(n, 4)}`;
export const paymentRef = (n: number | string) => `PAY-${pad(n, 4)}`;
export const ledgerRef = (n: number | string) => `LED-${pad(n, 5)}`;
export const instructionRef = (n: number | string) => `INS-${pad(n, 4)}`;

// ---------------------------------------------------------------------------
// Money.
// ---------------------------------------------------------------------------

const INR = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹1,23,456.50 — always two decimals, so amounts line up (SRS §6). */
export function formatINR(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || Number.isNaN(paise)) return "—";
  const negative = paise < 0;
  return `${negative ? "−" : ""}₹${INR.format(Math.abs(paise) / 100)}`;
}

/** The same without the symbol, for exports: "123456.50". */
export function rupeesPlain(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  const negative = paise < 0;
  const abs = Math.abs(paise);
  return `${negative ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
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

/** Percentage used, for the bars (0–999, so overspend still shows). */
export function usedPercent(usedPaise: number, budgetPaise: number): number {
  if (budgetPaise <= 0) return usedPaise > 0 ? 999 : 0;
  return Math.min(999, Math.round((usedPaise / budgetPaise) * 100));
}

// ---------------------------------------------------------------------------
// Direct bill arithmetic (SRS §4.12.2) and the GST rule.
// ---------------------------------------------------------------------------

export type GstMode = "intra" | "inter" | "none";

/**
 * Same state as g-IGNITE → CGST + SGST; another state → IGST; a vendor
 * not registered for GST → none. The database applies the same rule.
 */
export function gstModeFor(vendor: { gst_status: string; state: string | null } | null | undefined, homeState: string): GstMode {
  if (!vendor) return "intra";
  if (vendor.gst_status === "unregistered") return "none";
  return (vendor.state ?? "").trim().toLowerCase() === homeState.trim().toLowerCase() ? "intra" : "inter";
}

export function billAmounts(b: {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  other: number;
  tds: number;
  deductions: number;
}): { gross: number; net: number } {
  const gross = b.taxable + b.cgst + b.sgst + b.igst + b.other;
  return { gross, net: gross - b.tds - b.deductions };
}

/** GST at a rate on a taxable amount, split for intra-state (CGST + SGST halves). */
export function gstSplit(taxablePaise: number, ratePercent: number, mode: GstMode): { cgst: number; sgst: number; igst: number } {
  if (mode === "none" || !ratePercent) return { cgst: 0, sgst: 0, igst: 0 };
  const total = Math.round((taxablePaise * ratePercent) / 100);
  if (mode === "inter") return { cgst: 0, sgst: 0, igst: total };
  const half = Math.round(total / 2);
  return { cgst: half, sgst: half, igst: 0 };
}

/** "XXXXXX1234" — bank account numbers are masked unless revealed. */
export function maskAccount(acc: string | null | undefined): string {
  if (!acc) return "—";
  return `${"•".repeat(Math.max(0, acc.length - 4))}${acc.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Refusals from the database functions, in words.
// ---------------------------------------------------------------------------

export const FIN_RESULT_MESSAGES: Record<string, string> = {
  not_found: "That record doesn't exist, or you can't change it.",
  locked: "This can't be changed any more.",
  wrong_status: "Someone just changed this. Refresh to see where it stands.",
  own: "You can't act on your own request.",
  bad_line: "Choose a budget category and subcategory.",
  need_amount: "Enter an amount greater than zero.",
  bad_amount: "That amount isn't allowed here.",
  above_requested: "The approved amount can't be more than the amount requested. Return it if the requester should ask for more.",
  bad_purpose: "Describe the purpose in 3–500 characters.",
  bad_method: "Choose how the money should be paid.",
  bad_date: "Check the dates.",
  need_beneficiary: "Enter the beneficiary's name and how they're authorised to receive the money.",
  bad_details: "Some details aren't valid. Check account numbers, IFSC, UPI ID, PAN and GSTIN formats.",
  submissions_closed: "New requests are closed right now. Ask the Super Admin.",
  budget_not_approved: "The budget isn't approved yet, so requests can't be submitted.",
  no_owner: "No Budget Owner is assigned yet. Ask the Super Admin.",
  insufficient: "There isn't enough available in that budget subcategory. Ask the Super Admin for extra budget first.",
  already_asked: "Extra budget has already been asked for on this request. Wait for the Super Admin, or withdraw that ask first.",
  need_sources: "Say where the extra budget comes from: an increase, other subcategories, or both.",
  bad_decision: "Choose an action.",
  need_note: "Write a short note saying why.",
  bad_note: "The note is too long.",
  need_reason: "Give a reason (at least 5 characters).",
  too_much: "That's more than is allowed for this record.",
  bad_status: "That status isn't allowed here.",
  accounted: "Bills, refunds or adjustments already account for this money, so it can't be pulled back.",
  closed: "This advance is closed.",
  has_activity: "Money has already moved on this. Use an adjustment instead of cancelling.",
  need_bill: "Attach the bill or receipt before verifying.",
  need_cross: "This bill is in a different budget category from the advance. Tick the box to authorise that.",
  open_entries: "Some expenditure entries are still awaiting a decision.",
  outstanding: "There's still an outstanding balance. Record refunds or an authorised adjustment first.",
  nothing_disbursed: "Nothing was disbursed. Cancel the advance instead of closing it.",
  bad_vendor: "Choose an active, verified vendor.",
  gst_unregistered: "This vendor isn't registered for GST, so no GST can be charged.",
  gst_intra: "The vendor is in the same state as g-IGNITE: use CGST and SGST (equal halves), not IGST.",
  gst_inter: "The vendor is in another state: use IGST, not CGST/SGST.",
  bad_tds: "Tick \"TDS applies\" to enter TDS.",
  need_invoice: "Attach the invoice before submitting.",
  need_bank: "Add the vendor's bank details first.",
  need_pan: "Add the vendor's PAN first.",
  need_state: "Add the vendor's state first (it decides the GST type).",
  need_recipient: "Enter who you sent it to.",
  bad_kind: "Choose what the file is.",
  bad_file: "Upload the file again.",
  bad_target: "Upload the file again.",
  need_budget: "Approve the budget before opening submissions.",
  need_owner: "Assign a Budget Owner before opening submissions.",
  need_primary: "Choose the primary Budget Owner first.",
  same_owner: "The alternate must be a different person.",
  already_approved: "The budget is already approved. Use a revision or reallocation.",
  empty_budget: "The budget has no amounts yet.",
  not_approved: "Approve the budget first; until then, edit lines directly.",
  bad_access: "Choose an access type (and the committee for a committee lead).",
  owner_cannot_request: "A Budget Owner can't also be a Requester.",
};

export function finMessage(code: string | undefined | null): string {
  return (code && FIN_RESULT_MESSAGES[code]) || "Something went wrong. Try again.";
}

// ---------------------------------------------------------------------------
// Dates (IST).
// ---------------------------------------------------------------------------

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
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  })
    // Server (Node) and browsers disagree on "pm"/"PM"; one form avoids a hydration mismatch.
    .replace(/\b(am|pm)\b/gi, (m) => m.toLowerCase());
}

/** Today in IST, YYYY-MM-DD. */
export function todayIst(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/** Now in IST for a datetime-local input: "2026-12-24T14:05". */
export function nowIstLocal(): string {
  const d = new Date(Date.now() + 5.5 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
}

/** A datetime-local value typed in IST → ISO string. */
export function istLocalToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  return new Date(`${value}:00+05:30`).toISOString();
}

/** Readable action names for the history timeline. */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  created: "Created as draft",
  edited: "Edited",
  submitted: "Submitted",
  under_review: "Marked under review",
  approved: "Approved",
  rejected: "Rejected",
  returned: "Returned for correction",
  cancelled: "Cancelled",
  payment_status: "Payment status changed",
  lifecycle_status: "Advance status changed",
  instruction_generated: "Payment instruction generated",
  instruction_sent: "Payment instruction sent to Finance",
  disbursement_confirmed: "Disbursement recorded",
  disbursement_failed: "Disbursement failed",
  disbursement_cancelled: "Disbursement cancelled",
  entry_submitted: "Expenditure submitted",
  entry_resubmitted: "Expenditure resubmitted",
  entry_under_review: "Expenditure under review",
  entry_verified: "Expenditure verified",
  entry_rejected: "Expenditure rejected",
  entry_returned: "Expenditure returned for clarification",
  entry_reversed: "Verification reversed",
  refund_recorded: "Refund recorded",
  refund_reversed: "Refund reversed",
  advance_adjusted: "Authorised adjustment",
  closed: "Advance closed",
  payment_recorded: "Payment recorded",
  payment_reversed: "Payment reversed",
  bill_adjusted: "Authorised adjustment (write-off)",
  file_added: "Document added",
  file_removed: "Document removed",
  vendor_created: "Vendor created",
  vendor_edited: "Vendor edited",
  vendor_bank_changed: "Bank details changed",
  vendor_verified: "Vendor verified and activated",
  vendor_inactive: "Vendor deactivated",
  vendor_pending_verification: "Sent for verification",
  vendor_bank_viewed: "Full bank details viewed",
  settings_changed: "Settings changed",
  budget_approved: "Budget approved",
  budget_revision: "Budget revised",
  budget_reallocation: "Budget reallocated",
  budget_requested: "Extra budget asked from Super Admin",
  budget_request_approved: "Extra budget added by Super Admin",
  budget_request_rejected: "Extra budget refused by Super Admin",
  budget_request_withdrawn: "Ask for extra budget withdrawn",
  access_granted: "Finance access given",
  access_revoked: "Finance access removed",
};

export function auditLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action.replace(/_/g, " ");
}
