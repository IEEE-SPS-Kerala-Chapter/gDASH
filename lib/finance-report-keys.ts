import { seesAll, seesBudget, type FinAccess } from "@/lib/finance";

/** The Finance reports (SRS §4.13) and who may run each. */
export const REPORT_KEYS = [
  "budget_summary",
  "category_utilization",
  "advance_register",
  "disbursement_register",
  "advance_expenditure",
  "requester_outstanding",
  "pending_verification",
  "refund_register",
  "bill_register",
  "vendor_summary",
  "partial_outstanding",
  "budget_changes",
  "approval_history",
  "payment_coordination",
  "audit_trail",
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export const REPORT_TITLES: Record<ReportKey, string> = {
  budget_summary: "g-IGNITE Budget Summary",
  category_utilization: "Category Utilization",
  advance_register: "Cash Advance Register",
  disbursement_register: "Advance Disbursement Register",
  advance_expenditure: "Advance-wise Expenditure Summary",
  requester_outstanding: "Requester-wise Outstanding Advance",
  pending_verification: "Pending Verification",
  refund_register: "Refund Register",
  bill_register: "Direct Bill Payment Register",
  vendor_summary: "Vendor-wise Payment Summary",
  partial_outstanding: "Partial Payment Outstanding",
  budget_changes: "Budget Revision / Reallocation",
  approval_history: "Approval History",
  payment_coordination: "Payment Coordination",
  audit_trail: "Audit Trail",
};

const BUDGET_REPORTS: ReportKey[] = ["budget_summary", "category_utilization", "budget_changes"];
/** A requester runs these over their own records only (RLS). */
const REQUESTER_REPORTS: ReportKey[] = ["advance_register", "advance_expenditure", "disbursement_register", "refund_register", "bill_register", "approval_history"];

export function availableReports(access: FinAccess): ReportKey[] {
  if (seesAll(access)) return [...REPORT_KEYS];
  const out: ReportKey[] = [];
  if (seesBudget(access)) out.push(...BUDGET_REPORTS);
  if (access.requester) out.push(...REQUESTER_REPORTS);
  return REPORT_KEYS.filter((k) => out.includes(k));
}
