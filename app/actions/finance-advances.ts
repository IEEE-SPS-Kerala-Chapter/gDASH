"use server";

import { z } from "zod";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import {
  DISBURSEMENT_MODES,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  advanceRef,
  billRef,
  entryRef,
  formatDate,
  formatINR,
  seesAll,
  type FinAccess,
} from "@/lib/finance";
import { loadBudgetRequests, loadFiles, loadHistory, loadLineNames, loadSettings, type BudgetRequest, type FinFile, type HistoryRow } from "@/lib/finance-data";
import {
  NO_ACCESS,
  OWNER_2FA,
  finCaller,
  isoDate,
  notifyLater,
  num,
  numOrNull,
  optDate,
  optUuid,
  ownerIds,
  paise,
  profileNames,
  refusal,
  rpc,
  text,
  uuid,
  type FinCaller,
  type Fail,
  type Ok,
} from "@/lib/finance-server";

/**
 * Cash advances (SRS §4.3–4.8): request → Budget Owner approval → payment
 * instruction emailed to Finance by hand → disbursements → expenditure
 * entries verified one by one → refunds → closure.
 */

function needOwner(c: FinCaller | null): Fail | null {
  if (!c) return NO_ACCESS;
  if (c.access.owner && !c.access.owner_ok) return OWNER_2FA;
  return c.access.owner_ok ? null : NO_ACCESS;
}

// ===========================================================================
// Reading.
// ===========================================================================

export type AdvanceTotals = {
  approved_paise: number;
  disbursed_paise: number;
  verified_paise: number;
  pending_paise: number;
  rejected_paise: number;
  refunds_paise: number;
  adjustments_paise: number;
  outstanding_paise: number;
  undisbursed_paise: number;
  commitment_paise: number;
  open_entries: number;
  entries: number;
};

export type AdvanceRow = {
  id: string;
  ref_no: number;
  requester_id: string;
  requester_name: string;
  committee_id: string | null;
  line_id: string;
  line_label: string;
  category_name: string;
  purpose: string;
  requested_paise: number;
  approved_paise: number | null;
  beneficiary_name: string;
  approval_status: string;
  payment_status: string;
  lifecycle_status: string;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  totals: AdvanceTotals;
};

const ADV_COLS =
  "id, ref_no, requester_id, committee_id, line_id, purpose, requested_paise, approved_paise, beneficiary_name, approval_status, payment_status, lifecycle_status, submitted_at, created_at, updated_at, fin_budget_lines(section, description, fin_categories(name))";

function emptyTotals(): AdvanceTotals {
  return {
    approved_paise: 0,
    disbursed_paise: 0,
    verified_paise: 0,
    pending_paise: 0,
    rejected_paise: 0,
    refunds_paise: 0,
    adjustments_paise: 0,
    outstanding_paise: 0,
    undisbursed_paise: 0,
    commitment_paise: 0,
    open_entries: 0,
    entries: 0,
  };
}

/** Totals for many advances at once, from the visible records. */
async function totalsFor(c: FinCaller, ids: string[]): Promise<Map<string, AdvanceTotals>> {
  const out = new Map<string, AdvanceTotals>();
  if (!ids.length) return out;
  const { supabase } = c;
  const [adv, d, e, r, j, l] = await Promise.all([
    supabase.from("fin_advances").select("id, approved_paise").in("id", ids),
    supabase.from("fin_disbursements").select("advance_id, amount_paise, status").in("advance_id", ids),
    supabase.from("fin_advance_entries").select("advance_id, status, total_paise, verified_paise, reversed_at").in("advance_id", ids),
    supabase.from("fin_refunds").select("advance_id, amount_paise, status").in("advance_id", ids),
    supabase.from("fin_adjustments").select("advance_id, amount_paise").in("advance_id", ids),
    seesAll(c.access) ? supabase.from("fin_ledger").select("advance_id, commitment_paise").in("advance_id", ids) : Promise.resolve({ data: [] as { advance_id: string; commitment_paise: number }[] }),
  ]);
  for (const a of adv.data ?? []) out.set(a.id, { ...emptyTotals(), approved_paise: num(a.approved_paise) });
  for (const x of d.data ?? []) if (x.status === "confirmed") out.get(x.advance_id)!.disbursed_paise += num(x.amount_paise);
  for (const x of e.data ?? []) {
    const t = out.get(x.advance_id)!;
    t.entries++;
    if (x.status === "verified" && !x.reversed_at) t.verified_paise += num(x.verified_paise);
    if (["submitted", "under_review", "returned"].includes(x.status)) {
      t.pending_paise += num(x.total_paise);
      t.open_entries++;
    }
    if (x.status === "rejected") t.rejected_paise += num(x.total_paise);
  }
  for (const x of r.data ?? []) if (x.status === "confirmed") out.get(x.advance_id)!.refunds_paise += num(x.amount_paise);
  for (const x of j.data ?? []) out.get(x.advance_id)!.adjustments_paise += num(x.amount_paise);
  for (const x of l.data ?? []) out.get(x.advance_id)!.commitment_paise += num(x.commitment_paise);
  for (const t of out.values()) {
    t.outstanding_paise = t.disbursed_paise - t.verified_paise - t.refunds_paise - t.adjustments_paise;
    t.undisbursed_paise = Math.max(t.approved_paise - t.disbursed_paise, 0);
  }
  return out;
}

function lineLabelOf(l: { section: string | null; description: string; fin_categories?: { name: string } | null } | null): {
  label: string;
  category: string;
} {
  if (!l) return { label: "—", category: "—" };
  const cat = l.fin_categories?.name ?? "";
  return { label: `${l.section && l.section !== cat ? `${l.section} · ` : ""}${l.description}`, category: cat };
}

async function toRows(c: FinCaller, data: Record<string, unknown>[]): Promise<AdvanceRow[]> {
  const ids = data.map((a) => a.id as string);
  const [totals, names, lineNames] = await Promise.all([
    totalsFor(c, ids),
    profileNames(c.supabase, data.map((a) => a.requester_id as string)),
    loadLineNames(c.supabase),
  ]);
  return data.map((a) => {
    const l = lineNames.get(a.line_id as string) ?? lineLabelOf(a.fin_budget_lines as never);
    return {
      id: a.id as string,
      ref_no: Number(a.ref_no),
      requester_id: a.requester_id as string,
      requester_name: names.get(a.requester_id as string) ?? "—",
      committee_id: a.committee_id as string | null,
      line_id: a.line_id as string,
      line_label: l.label,
      category_name: l.category,
      purpose: a.purpose as string,
      requested_paise: num(a.requested_paise),
      approved_paise: numOrNull(a.approved_paise),
      beneficiary_name: a.beneficiary_name as string,
      approval_status: a.approval_status as string,
      payment_status: a.payment_status as string,
      lifecycle_status: a.lifecycle_status as string,
      submitted_at: a.submitted_at as string | null,
      created_at: a.created_at as string,
      updated_at: a.updated_at as string,
      totals: totals.get(a.id as string) ?? emptyTotals(),
    };
  });
}

/** "mine": the caller's own; "all": every advance (Budget Owner / Super Admin). */
export async function listAdvances(scope: "mine" | "all"): Promise<({ success: true; access: FinAccess; advances: AdvanceRow[] }) | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (scope === "all" && !seesAll(c.access)) return c.access.owner ? OWNER_2FA : NO_ACCESS;
  let q = c.supabase.from("fin_advances").select(ADV_COLS).order("created_at", { ascending: false });
  if (scope === "mine") q = q.eq("requester_id", c.userId);
  const { data, error } = await q;
  if (error) return { success: false, error: "Could not load cash advances." };
  return { success: true, access: c.access, advances: await toRows(c, data ?? []) };
}

export type Disbursement = {
  id: string;
  ref_no: number;
  amount_paise: number;
  paid_on: string;
  mode: string;
  utr: string;
  finance_ref: string | null;
  status: string;
  status_note: string | null;
  remarks: string | null;
  recorded_by_name: string | null;
  created_at: string;
  files: FinFile[];
};
export type Entry = {
  id: string;
  ref_no: number;
  batch_no: number;
  line_id: string;
  line_label: string;
  category_name: string;
  cross_category: boolean;
  expense_date: string;
  supplier: string;
  description: string;
  invoice_no: string | null;
  taxable_paise: number | null;
  gst_paise: number;
  other_paise: number;
  total_paise: number;
  payment_ref: string | null;
  remarks: string | null;
  status: string;
  possible_duplicate: boolean;
  verified_paise: number | null;
  cross_category_authorised: boolean;
  adjustment_ref: string | null;
  decision_note: string | null;
  decided_by_name: string | null;
  decided_at: string | null;
  reversed_at: string | null;
  reversal_reason: string | null;
  version: number;
  created_at: string;
  files: FinFile[];
};
export type Refund = {
  id: string;
  ref_no: number;
  amount_paise: number;
  received_on: string;
  mode: string;
  reference: string;
  receiving_account: string | null;
  status: string;
  reversal_reason: string | null;
  recorded_by_name: string | null;
  created_at: string;
  files: FinFile[];
};
export type Adjustment = { id: string; ref_no: number; amount_paise: number; reason: string; approval_ref: string | null; created_by_name: string | null; created_at: string };
export type Instruction = {
  id: string;
  ref_no: number;
  version_no: number;
  subject: string;
  body: string;
  recipient: string | null;
  status: string;
  status_reason: string | null;
  generated_by_name: string | null;
  generated_at: string;
  sent_at: string | null;
  sent_by_name: string | null;
  sent_to: string | null;
  sent_reference: string | null;
  sent_remarks: string | null;
};

export type AdvanceDetail = {
  success: true;
  access: FinAccess;
  callerId: string;
  advance: Record<string, unknown> & AdvanceRow;
  isMine: boolean;
  disbursements: Disbursement[];
  entries: Entry[];
  refunds: Refund[];
  adjustments: Adjustment[];
  instructions: Instruction[];
  files: FinFile[];
  history: HistoryRow[];
  /** The requester's other advances still open (BR-009). */
  exposure: { count: number; approved_paise: number; disbursed_paise: number; verified_paise: number; refunds_paise: number; outstanding_paise: number };
  available_paise: number | null;
  line_budget_paise: number | null;
  budgetRequests: BudgetRequest[];
  financeEmail: string | null;
};

export async function getAdvance(id: string): Promise<AdvanceDetail | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const { supabase } = c;
  const { data: a } = await supabase.from("fin_advances").select(`*, fin_budget_lines(section, description, category_id, fin_categories(name))`).eq("id", id).maybeSingle();
  if (!a) return { success: false, error: "That advance doesn't exist, or you can't see it." };
  const [row] = await toRows(c, [a]);
  const owner = c.access.owner_ok;

  const [disb, entries, refunds, adjustments, instructions, status, budgetRequests, settings] = await Promise.all([
    supabase.from("fin_disbursements").select("*").eq("advance_id", id).order("created_at"),
    supabase
      .from("fin_advance_entries")
      .select("*, fin_budget_lines(section, description, category_id, fin_categories(name))")
      .eq("advance_id", id)
      .order("batch_no")
      .order("created_at"),
    supabase.from("fin_refunds").select("*").eq("advance_id", id).order("created_at"),
    supabase.from("fin_adjustments").select("*").eq("advance_id", id).order("created_at"),
    owner ? supabase.from("fin_instructions").select("*").eq("advance_id", id).order("version_no", { ascending: false }) : Promise.resolve({ data: [] }),
    seesAll(c.access) ? supabase.from("fin_line_status").select("available_paise, budget_paise").eq("line_id", a.line_id).maybeSingle() : Promise.resolve({ data: null }),
    seesAll(c.access) ? loadBudgetRequests(supabase, { targetId: id }) : Promise.resolve([] as BudgetRequest[]),
    loadSettings(supabase),
  ]);
  const entryIds = (entries.data ?? []).map((e) => e.id as string);
  const [advFiles, entryFiles, disbFiles, refundFiles, history] = await Promise.all([
    loadFiles(supabase, "advance", [id]),
    loadFiles(supabase, "entry", entryIds),
    loadFiles(supabase, "disbursement", (disb.data ?? []).map((d) => d.id)),
    loadFiles(supabase, "refund", (refunds.data ?? []).map((r) => r.id)),
    loadHistory(supabase, [
      { type: "advance", ids: [id] },
      { type: "entry", ids: entryIds },
    ]),
  ]);
  const names = await profileNames(supabase, [
    ...(disb.data ?? []).map((d) => d.recorded_by),
    ...(entries.data ?? []).map((e) => e.decided_by),
    ...(refunds.data ?? []).map((r) => r.recorded_by),
    ...(adjustments.data ?? []).map((r) => r.created_by),
    ...((instructions.data ?? []) as Record<string, string>[]).flatMap((i) => [i.generated_by, i.sent_by]),
    a.decided_by,
    a.closed_by,
  ]);
  const nm = (v: string | null | undefined) => (v ? names.get(v) ?? null : null);

  // Exposure: the requester's other approved advances not yet closed.
  let exposure = { count: 0, approved_paise: 0, disbursed_paise: 0, verified_paise: 0, refunds_paise: 0, outstanding_paise: 0 };
  if (seesAll(c.access)) {
    const { data: others } = await supabase
      .from("fin_advances")
      .select("id")
      .eq("requester_id", a.requester_id)
      .eq("approval_status", "approved")
      .is("closed_at", null)
      .neq("id", id);
    const t = await totalsFor(c, (others ?? []).map((o) => o.id));
    for (const v of t.values()) {
      exposure = {
        count: exposure.count + 1,
        approved_paise: exposure.approved_paise + v.approved_paise,
        disbursed_paise: exposure.disbursed_paise + v.disbursed_paise,
        verified_paise: exposure.verified_paise + v.verified_paise,
        refunds_paise: exposure.refunds_paise + v.refunds_paise,
        outstanding_paise: exposure.outstanding_paise + v.outstanding_paise,
      };
    }
  }

  const lineNames = await loadLineNames(supabase);
  const advCategory = lineNames.get(a.line_id)?.category_id;
  return {
    success: true,
    access: c.access,
    callerId: c.userId,
    advance: {
      ...a,
      ...row,
      decided_by_name: nm(a.decided_by),
      closed_by_name: nm(a.closed_by),
    },
    isMine: a.requester_id === c.userId,
    disbursements: (disb.data ?? []).map((d) => ({
      ...d,
      ref_no: Number(d.ref_no),
      amount_paise: num(d.amount_paise),
      recorded_by_name: nm(d.recorded_by),
      files: disbFiles.get(d.id) ?? [],
    })),
    entries: (entries.data ?? []).map((e) => {
      const l = lineNames.get(e.line_id) ?? { ...lineLabelOf(e.fin_budget_lines), category_id: undefined };
      return {
        ...e,
        ref_no: Number(e.ref_no),
        line_label: l.label,
        category_name: l.category,
        cross_category: l.category_id !== advCategory,
        taxable_paise: numOrNull(e.taxable_paise),
        gst_paise: num(e.gst_paise),
        other_paise: num(e.other_paise),
        total_paise: num(e.total_paise),
        verified_paise: numOrNull(e.verified_paise),
        decided_by_name: nm(e.decided_by),
        files: entryFiles.get(e.id) ?? [],
      } as Entry;
    }),
    refunds: (refunds.data ?? []).map((r) => ({
      ...r,
      ref_no: Number(r.ref_no),
      amount_paise: num(r.amount_paise),
      recorded_by_name: nm(r.recorded_by),
      files: refundFiles.get(r.id) ?? [],
    })),
    adjustments: (adjustments.data ?? []).map((j) => ({ ...j, ref_no: Number(j.ref_no), amount_paise: num(j.amount_paise), created_by_name: nm(j.created_by) })),
    instructions: ((instructions.data ?? []) as Record<string, unknown>[]).map((i) => ({
      ...(i as unknown as Instruction),
      ref_no: Number(i.ref_no),
      generated_by_name: nm(i.generated_by as string),
      sent_by_name: nm(i.sent_by as string),
    })),
    files: advFiles.get(id) ?? [],
    history,
    exposure,
    available_paise: status.data ? num((status.data as { available_paise: number }).available_paise) : null,
    line_budget_paise: status.data ? num((status.data as { budget_paise: number }).budget_paise) : null,
    budgetRequests,
    financeEmail: owner ? settings?.finance_email ?? null : null,
  };
}

// ===========================================================================
// Requester: create, edit, submit, cancel.
// ===========================================================================

const advanceSchema = z.object({
  committeeId: optUuid,
  lineId: uuid,
  purpose: z.string().trim().min(3, "Describe the purpose (3–500 characters).").max(500),
  requestedPaise: paise,
  expectedExpenseDate: optDate,
  expectedSettlementDate: optDate,
  beneficiaryIsRequester: z.boolean(),
  beneficiaryName: text(120),
  beneficiaryRole: text(120),
  beneficiaryAuthorisation: text(300),
  paymentMethod: z.enum(PAYMENT_METHODS),
  accountHolder: text(120),
  accountNumber: text(30),
  ifsc: text(11),
  bankName: text(100),
  upiId: text(130),
  otherDetails: text(300),
  remarks: text(1000),
});
export type AdvanceInput = z.input<typeof advanceSchema>;

export async function saveAdvance(id: string | null, input: AdvanceInput, submit: boolean): Promise<({ success: true; id: string; openAdvances?: number }) | Fail> {
  const c = await finCaller();
  if (!c?.access.requester) return NO_ACCESS;
  if (id && !uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const parsed = advanceSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  if (["neft", "rtgs", "imps"].includes(v.paymentMethod) && !(v.accountHolder && v.accountNumber && v.ifsc)) {
    return { success: false, error: "Enter the account holder, account number and IFSC." };
  }
  if (v.paymentMethod === "upi" && !v.upiId) return { success: false, error: "Enter the UPI ID." };
  if (v.paymentMethod === "other" && !v.otherDetails) return { success: false, error: "Describe how the money should be paid." };
  const res = await rpc(c.supabase, "fin_save_advance", {
    p_id: id,
    p: {
      committee_id: v.committeeId ?? "",
      line_id: v.lineId,
      purpose: v.purpose,
      requested_paise: v.requestedPaise,
      expected_expense_date: v.expectedExpenseDate ?? "",
      expected_settlement_date: v.expectedSettlementDate ?? "",
      beneficiary_is_requester: v.beneficiaryIsRequester,
      beneficiary_name: v.beneficiaryName,
      beneficiary_role: v.beneficiaryRole,
      beneficiary_authorisation: v.beneficiaryAuthorisation,
      payment_method: v.paymentMethod,
      pay_account_holder: v.accountHolder,
      pay_account_number: v.accountNumber,
      pay_ifsc: v.ifsc,
      pay_bank_name: v.bankName,
      pay_upi_id: v.upiId,
      pay_other: v.otherDetails,
      remarks: v.remarks,
    },
  });
  if (!res || res.result !== "ok") return refusal(res);
  const savedId = res.id as string;
  if (!submit) {
    revalidateDashboard();
    return { success: true, id: savedId };
  }
  const sub = await submitAdvance(savedId);
  if (!sub.success) return { ...sub, error: `Saved as a draft, but not submitted: ${sub.error}` };
  return { success: true, id: savedId, openAdvances: sub.openAdvances };
}

export async function submitAdvance(id: string): Promise<({ success: true; openAdvances: number }) | Fail> {
  const c = await finCaller();
  if (!c?.access.requester) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c.supabase, "fin_submit_advance", { p_id: id });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  const { data: a } = await c.supabase.from("fin_advances").select("ref_no, requested_paise, purpose").eq("id", id).single();
  await logAuditEvent(c.supabase, "finance.advance_submitted", { targetType: "fin_advance", targetId: id });
  notifyLater({
    kind: "system",
    title: `Cash advance ${advanceRef(a?.ref_no ?? 0)} to approve`,
    body: `${formatINR(num(a?.requested_paise))}: ${a?.purpose ?? ""}`,
    url: `/dashboard/finance/advances/${id}`,
    profileIds: await ownerIds(),
  });
  revalidateDashboard();
  return { success: true, openAdvances: Number(res.open_advances ?? 0) };
}

export async function cancelAdvance(id: string, note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c.supabase, "fin_cancel_advance", { p_id: id, p_note: note.slice(0, 1000) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Budget Owner: decide, pay, verify, refund, close.
// ===========================================================================

export async function decideAdvance(
  id: string,
  decision: "review" | "approve" | "reject" | "return",
  input: { amountPaise?: number | null; note?: string; conditions?: string },
): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_decide_advance", {
    p_id: id,
    p_decision: decision,
    p_amount: input.amountPaise ?? null,
    p_note: (input.note ?? "").slice(0, 1000),
    p_conditions: (input.conditions ?? "").slice(0, 500),
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  if (decision !== "review") {
    const { data: a } = await c!.supabase.from("fin_advances").select("ref_no, requester_id").eq("id", id).single();
    const word = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "returned for correction";
    notifyLater({
      kind: "system",
      title: `Cash advance ${advanceRef(a?.ref_no ?? 0)} ${word}`,
      body: input.note || undefined,
      url: `/dashboard/finance/advances/${id}`,
      profileIds: a ? [a.requester_id] : [],
    });
  }
  revalidateDashboard();
  return { success: true };
}

const disbursementSchema = z.object({
  amountPaise: paise,
  paidOn: isoDate,
  mode: z.enum(DISBURSEMENT_MODES),
  utr: z.string().trim().min(3, "Enter the UTR or payment reference.").max(100),
  financeRef: text(120),
  status: z.enum(["confirmed", "failed"]),
  remarks: text(500),
});

export async function recordDisbursement(id: string, input: z.input<typeof disbursementSchema>): Promise<({ success: true; id: string }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  const parsed = disbursementSchema.safeParse(input);
  if (!parsed.success || !uuid.safeParse(id).success) return { success: false, error: parsed.error?.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c!.supabase, "fin_record_disbursement", {
    p_id: id,
    p: { amount_paise: v.amountPaise, paid_on: v.paidOn, mode: v.mode, utr: v.utr, finance_ref: v.financeRef, status: v.status, remarks: v.remarks },
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  if (v.status === "confirmed") {
    const { data: a } = await c!.supabase.from("fin_advances").select("ref_no, requester_id").eq("id", id).single();
    notifyLater({
      kind: "system",
      title: `${formatINR(v.amountPaise)} disbursed for ${advanceRef(a?.ref_no ?? 0)}`,
      body: "Submit your bills against the advance once you've spent it.",
      url: `/dashboard/finance/advances/${id}`,
      profileIds: a ? [a.requester_id] : [],
    });
  }
  revalidateDashboard();
  return { success: true, id: res.id as string };
}

export async function setDisbursementStatus(disbursementId: string, status: "failed" | "cancelled", note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(disbursementId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_set_disbursement_status", { p_id: disbursementId, p_status: status, p_note: note.slice(0, 500) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

export async function setPaymentStatus(target: "advance" | "bill", id: string, status: "processing" | "on_hold" | "failed", note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_set_payment_status", { p_target: target, p_id: id, p_status: status, p_note: note.slice(0, 500) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

// ---------------------------------------------------------------------------
// Payment instructions (advances and bills). The text is built here from
// the approved record and the verified payment details; the Budget Owner
// copies it into an email to Finance and confirms dispatch separately.
// ---------------------------------------------------------------------------

export async function generateInstruction(target: "advance" | "bill", id: string): Promise<({ success: true; id: string }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const { supabase } = c!;
  const settings = await loadSettings(supabase);
  const event = settings?.display_name ?? "g-IGNITE";
  let subject = "";
  let body = "";

  if (target === "advance") {
    const { data: a } = await supabase.from("fin_advances").select("*, fin_budget_lines(section, description, fin_categories(name))").eq("id", id).maybeSingle();
    if (!a) return { success: false, error: "Not found." };
    const names = await profileNames(supabase, [a.requester_id]);
    const l = lineLabelOf(a.fin_budget_lines);
    const ref = advanceRef(a.ref_no);
    const pay =
      a.payment_method === "upi"
        ? [`UPI ID: ${a.pay_upi_id}`]
        : a.payment_method === "other"
          ? [`Details: ${a.pay_other}`]
          : [`Account holder: ${a.pay_account_holder}`, `Account number: ${a.pay_account_number}`, `IFSC: ${a.pay_ifsc}`, a.pay_bank_name ? `Bank: ${a.pay_bank_name}` : ""].filter(Boolean);
    const { data: disb } = await supabase.from("fin_disbursements").select("amount_paise").eq("advance_id", id).eq("status", "confirmed");
    const paid = (disb ?? []).reduce((s, d) => s + num(d.amount_paise), 0);
    const toPay = num(a.approved_paise) - paid;
    subject = `${event} | Cash advance ${ref} | Please transfer ${formatINR(toPay)} to ${a.beneficiary_name}`;
    body = [
      "Dear Finance team,",
      "",
      `Please transfer the approved ${event} cash advance below.`,
      "",
      `Request ID: ${ref}`,
      `Event: ${event}`,
      `Requester: ${names.get(a.requester_id) ?? ""}`,
      `Beneficiary: ${a.beneficiary_name}${a.beneficiary_role ? ` (${a.beneficiary_role})` : ""}`,
      `Purpose: ${a.purpose}`,
      `Budget: ${l.category} / ${l.label}`,
      `Approved amount: ${formatINR(num(a.approved_paise))}`,
      paid > 0 ? `Already disbursed: ${formatINR(paid)}` : null,
      `Amount to transfer now: ${formatINR(toPay)}`,
      "",
      `Payment method: ${PAYMENT_METHOD_LABELS[a.payment_method] ?? a.payment_method}`,
      ...pay,
      "",
      a.approval_conditions ? `Conditions: ${a.approval_conditions}` : null,
      `Payment remarks: ${ref} ${event} advance`,
      "",
      "Please reply with the UTR / reference number and the payment date once done.",
      "",
      "Regards,",
      `${event} Budget Owner`,
    ]
      .filter((x): x is string => x !== null)
      .filter((x, i, arr) => !(x === "" && arr[i - 1] === ""))
      .join("\n");
  } else {
    const { data: b } = await supabase
      .from("fin_bills")
      .select("*, fin_vendors(legal_name, gstin, pan, bank_version_id), fin_budget_lines(section, description, fin_categories(name))")
      .eq("id", id)
      .maybeSingle();
    if (!b) return { success: false, error: "Not found." };
    const vendor = b.fin_vendors as { legal_name: string; gstin: string | null; pan: string | null; bank_version_id: string | null };
    const { data: bank } = await supabase.from("fin_vendor_bank_versions").select("*").eq("id", vendor.bank_version_id).maybeSingle();
    if (!bank) return { success: false, error: "The vendor has no verified bank details." };
    const { data: pays } = await supabase.from("fin_bill_payments").select("amount_paise").eq("bill_id", id).eq("status", "confirmed");
    const paid = (pays ?? []).reduce((s, p) => s + num(p.amount_paise), 0);
    const toPay = num(b.net_paise) - paid;
    const ref = billRef(b.ref_no);
    const l = lineLabelOf(b.fin_budget_lines);
    subject = `${event} | Vendor payment ${ref} | ${vendor.legal_name} | ${formatINR(toPay)}`;
    body = [
      "Dear Finance team,",
      "",
      `Please pay the approved ${event} vendor invoice below.`,
      "",
      `Bill request ID: ${ref}`,
      `Event: ${event}`,
      `Vendor: ${vendor.legal_name}`,
      vendor.gstin ? `GSTIN: ${vendor.gstin}` : null,
      vendor.pan ? `PAN: ${vendor.pan}` : null,
      `Invoice: ${b.invoice_no} dated ${formatDate(b.invoice_date)}${b.due_date ? `, due ${formatDate(b.due_date)}` : ""}`,
      `Budget: ${l.category} / ${l.label}`,
      "",
      `Taxable amount: ${formatINR(num(b.taxable_paise))}`,
      num(b.cgst_paise) ? `CGST: ${formatINR(num(b.cgst_paise))}` : null,
      num(b.sgst_paise) ? `SGST: ${formatINR(num(b.sgst_paise))}` : null,
      num(b.igst_paise) ? `IGST: ${formatINR(num(b.igst_paise))}` : null,
      num(b.other_charges_paise) ? `Other charges: ${formatINR(num(b.other_charges_paise))}` : null,
      `Gross invoice amount: ${formatINR(num(b.gross_paise))}`,
      `TDS: ${formatINR(num(b.tds_paise))}`,
      num(b.other_deductions_paise) ? `Other deductions: ${formatINR(num(b.other_deductions_paise))}${b.deduction_note ? ` (${b.deduction_note})` : ""}` : null,
      `Net payable to vendor: ${formatINR(num(b.net_paise))}`,
      paid > 0 ? `Already paid: ${formatINR(paid)}` : null,
      `Amount to pay now: ${formatINR(toPay)}`,
      "",
      `Vendor bank details (verified, version ${bank.version_no}):`,
      `Account holder: ${bank.account_holder}`,
      `Account number: ${bank.account_number}`,
      `IFSC: ${bank.ifsc}`,
      `Bank: ${bank.bank_name}`,
      bank.upi_id ? `UPI ID: ${bank.upi_id}` : null,
      "",
      `Payment remarks: ${ref} ${b.invoice_no}`,
      "",
      "The invoice is attached. Please reply with the UTR / reference number and the payment date once done.",
      "",
      "Regards,",
      `${event} Budget Owner`,
    ]
      .filter((x): x is string => x !== null)
      .filter((x, i, arr) => !(x === "" && arr[i - 1] === ""))
      .join("\n");
  }

  const res = await rpc(supabase, "fin_create_instruction", {
    p_target: target,
    p_id: id,
    p_subject: subject.slice(0, 200),
    p_body: body,
    p_recipient: settings?.finance_email ?? null,
  });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true, id: res.id as string };
}

const dispatchSchema = z.object({
  sentAt: z.string().min(10),
  sentTo: z.string().trim().min(3, "Enter who you sent it to.").max(200),
  reference: text(200),
  remarks: text(500),
});

export async function confirmDispatch(instructionId: string, input: z.input<typeof dispatchSchema>): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  const parsed = dispatchSchema.safeParse(input);
  if (!parsed.success || !uuid.safeParse(instructionId).success) return { success: false, error: parsed.error?.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c!.supabase, "fin_confirm_dispatch", {
    p_id: instructionId,
    p_sent_at: v.sentAt,
    p_sent_to: v.sentTo,
    p_reference: v.reference,
    p_remarks: v.remarks,
  });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

// ---------------------------------------------------------------------------
// Expenditure entries.
// ---------------------------------------------------------------------------

const entrySchema = z.object({
  batchNo: z.number().int().positive().nullable().optional(),
  lineId: uuid,
  expenseDate: isoDate,
  supplier: z.string().trim().min(2, "Enter the vendor or supplier.").max(160),
  description: z.string().trim().min(3, "Describe the expense.").max(300),
  invoiceNo: text(60),
  taxablePaise: z.number().int().nonnegative().nullable().optional(),
  gstPaise: z.number().int().nonnegative().optional().default(0),
  otherPaise: z.number().int().nonnegative().optional().default(0),
  totalPaise: paise,
  paymentRef: text(120),
  remarks: text(500),
});
export type EntryInput = z.input<typeof entrySchema>;

/** Submit an entry (entryId null) or resubmit a returned one. */
export async function saveEntry(entryId: string | null, advanceId: string, input: EntryInput): Promise<({ success: true; id: string; duplicate: boolean }) | Fail> {
  const c = await finCaller();
  if (!c?.access.requester) return NO_ACCESS;
  const parsed = entrySchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  if (!uuid.safeParse(advanceId).success || (entryId && !uuid.safeParse(entryId).success)) return { success: false, error: "Not found." };
  const v = parsed.data;
  if (v.taxablePaise !== null && v.taxablePaise !== undefined && v.taxablePaise + v.gstPaise + v.otherPaise !== v.totalPaise) {
    return { success: false, error: "Taxable amount + GST + other charges must equal the bill total." };
  }
  const res = await rpc(c.supabase, "fin_save_entry", {
    p_id: entryId,
    p_advance: advanceId,
    p: {
      batch_no: v.batchNo ?? "",
      line_id: v.lineId,
      expense_date: v.expenseDate,
      supplier: v.supplier,
      description: v.description,
      invoice_no: v.invoiceNo,
      taxable_paise: v.taxablePaise ?? "",
      gst_paise: v.gstPaise,
      other_paise: v.otherPaise,
      total_paise: v.totalPaise,
      payment_ref: v.paymentRef,
      remarks: v.remarks,
    },
  });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true, id: res.id as string, duplicate: Boolean(res.duplicate) };
}

/** Tell the Budget Owner a batch of entries is ready (after their files are attached). */
export async function notifyEntriesSubmitted(advanceId: string, count: number): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c?.access.requester || !uuid.safeParse(advanceId).success) return NO_ACCESS;
  const { data: a } = await c.supabase.from("fin_advances").select("ref_no").eq("id", advanceId).eq("requester_id", c.userId).maybeSingle();
  if (!a) return { success: false, error: "Not found." };
  notifyLater({
    kind: "system",
    title: `${count} bill${count === 1 ? "" : "s"} to verify on ${advanceRef(a.ref_no)}`,
    url: `/dashboard/finance/advances/${advanceId}`,
    profileIds: await ownerIds(),
  });
  return { success: true };
}

export async function decideEntry(
  entryId: string,
  decision: "review" | "verify" | "reject" | "return",
  input: { amountPaise?: number | null; note?: string; adjustmentRef?: string; crossCategory?: boolean },
): Promise<({ success: true; overDisbursed: boolean }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(entryId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_decide_entry", {
    p_id: entryId,
    p_decision: decision,
    p_amount: input.amountPaise ?? null,
    p_note: (input.note ?? "").slice(0, 1000),
    p_ref: (input.adjustmentRef ?? "").slice(0, 120),
    p_cross: Boolean(input.crossCategory),
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  if (decision === "reject" || decision === "return") {
    const { data: e } = await c!.supabase.from("fin_advance_entries").select("ref_no, advance_id, submitted_by").eq("id", entryId).single();
    notifyLater({
      kind: "system",
      title: `Bill ${entryRef(e?.ref_no ?? 0)} ${decision === "reject" ? "rejected" : "returned for clarification"}`,
      body: input.note || undefined,
      url: `/dashboard/finance/advances/${e?.advance_id}`,
      profileIds: e ? [e.submitted_by] : [],
    });
  }
  revalidateDashboard();
  return { success: true, overDisbursed: Boolean(res.over_disbursed) };
}

export async function reverseEntry(entryId: string, reason: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(entryId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_reverse_entry", { p_id: entryId, p_reason: reason.slice(0, 500) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

// ---------------------------------------------------------------------------
// Refunds, adjustments, closure.
// ---------------------------------------------------------------------------

const refundSchema = z.object({
  amountPaise: paise,
  receivedOn: isoDate,
  mode: z.enum(DISBURSEMENT_MODES),
  reference: z.string().trim().min(3, "Enter the UTR or reference.").max(100),
  receivingAccount: text(120),
});

export async function recordRefund(advanceId: string, input: z.input<typeof refundSchema>): Promise<({ success: true; id: string; provisional: boolean }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  const parsed = refundSchema.safeParse(input);
  if (!parsed.success || !uuid.safeParse(advanceId).success) return { success: false, error: parsed.error?.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c!.supabase, "fin_record_refund", {
    p_id: advanceId,
    p: { amount_paise: v.amountPaise, received_on: v.receivedOn, mode: v.mode, reference: v.reference, receiving_account: v.receivingAccount },
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  revalidateDashboard();
  return { success: true, id: res.id as string, provisional: Boolean(res.provisional) };
}

export async function reverseRefund(refundId: string, reason: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(refundId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_reverse_refund", { p_id: refundId, p_reason: reason.slice(0, 500) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

export async function adjustAdvance(advanceId: string, amountPaise: number, reason: string, approvalRef: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(advanceId).success || !Number.isSafeInteger(amountPaise)) return { success: false, error: "Check the details." };
  const res = await rpc(c!.supabase, "fin_adjust_advance", {
    p_id: advanceId,
    p_amount: amountPaise,
    p_reason: reason.slice(0, 500),
    p_ref: approvalRef.slice(0, 120),
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  revalidateDashboard();
  return { success: true };
}

export async function closeAdvance(advanceId: string, remarks: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(advanceId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_close_advance", { p_id: advanceId, p_remarks: remarks.slice(0, 1000) });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  const { data: a } = await c!.supabase.from("fin_advances").select("ref_no, requester_id").eq("id", advanceId).single();
  notifyLater({
    kind: "system",
    title: `Cash advance ${advanceRef(a?.ref_no ?? 0)} closed`,
    url: `/dashboard/finance/advances/${advanceId}`,
    profileIds: a ? [a.requester_id] : [],
  });
  revalidateDashboard();
  return { success: true };
}
