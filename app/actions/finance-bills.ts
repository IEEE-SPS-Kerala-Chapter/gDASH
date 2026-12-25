"use server";

import { z } from "zod";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import { BILL_PAYMENT_MODES, billRef, formatINR, seesAll, type FinAccess } from "@/lib/finance";
import { loadBudgetRequests, loadFiles, loadHistory, loadLineNames, loadSettings, type BudgetRequest, loadVendorNames, type FinFile, type HistoryRow } from "@/lib/finance-data";
import {
  NO_ACCESS,
  OWNER_2FA,
  finCaller,
  isoDate,
  notifyLater,
  num,
  optDate,
  optUuid,
  ownerIds,
  paise,
  paise0,
  profileNames,
  refusal,
  rpc,
  text,
  uuid,
  type FinCaller,
  type Fail,
  type Ok,
} from "@/lib/finance-server";
import type { Adjustment, Instruction } from "./finance-advances";

/**
 * Direct vendor bills (SRS §4.9–4.10) and the vendor master (§4.11).
 * Finance pays the vendor; the expense is recognised when the bill is
 * fully paid (or the rest written off), as the team decided.
 */

function needOwner(c: FinCaller | null): Fail | null {
  if (!c) return NO_ACCESS;
  if (c.access.owner && !c.access.owner_ok) return OWNER_2FA;
  return c.access.owner_ok ? null : NO_ACCESS;
}

// ===========================================================================
// Bills: reading.
// ===========================================================================

export type BillRow = {
  id: string;
  ref_no: number;
  requester_id: string;
  requester_name: string;
  vendor_id: string;
  vendor_name: string;
  line_id: string;
  line_label: string;
  category_name: string;
  purpose: string;
  invoice_no: string;
  invoice_date: string;
  due_date: string | null;
  gross_paise: number;
  tds_paise: number;
  other_deductions_paise: number;
  net_paise: number;
  paid_paise: number;
  writeoff_paise: number;
  outstanding_paise: number;
  approval_status: string;
  payment_status: string;
  possible_duplicate: boolean;
  submitted_at: string | null;
  settled_at: string | null;
  created_at: string;
};

const BILL_COLS =
  "id, ref_no, requester_id, vendor_id, line_id, purpose, invoice_no, invoice_date, due_date, gross_paise, tds_paise, other_deductions_paise, net_paise, approval_status, payment_status, possible_duplicate, submitted_at, settled_at, created_at, fin_vendors(legal_name), fin_budget_lines(section, description, fin_categories(name))";

function lineLabelOf(l: { section: string | null; description: string; fin_categories?: { name: string } | null } | null) {
  if (!l) return { label: "—", category: "—" };
  const cat = l.fin_categories?.name ?? "";
  return { label: `${l.section && l.section !== cat ? `${l.section} · ` : ""}${l.description}`, category: cat };
}

async function toBillRows(c: FinCaller, data: Record<string, unknown>[]): Promise<BillRow[]> {
  const ids = data.map((b) => b.id as string);
  const [pays, adj, names, lineNames, vendorNames] = await Promise.all([
    ids.length ? c.supabase.from("fin_bill_payments").select("bill_id, amount_paise, status").in("bill_id", ids) : Promise.resolve({ data: [] }),
    ids.length ? c.supabase.from("fin_adjustments").select("bill_id, amount_paise").in("bill_id", ids) : Promise.resolve({ data: [] }),
    profileNames(c.supabase, data.map((b) => b.requester_id as string)),
    loadLineNames(c.supabase),
    loadVendorNames(c.supabase),
  ]);
  const paid = new Map<string, number>();
  for (const p of (pays.data ?? []) as { bill_id: string; amount_paise: number; status: string }[]) {
    if (p.status === "confirmed") paid.set(p.bill_id, (paid.get(p.bill_id) ?? 0) + num(p.amount_paise));
  }
  const wo = new Map<string, number>();
  for (const j of (adj.data ?? []) as { bill_id: string; amount_paise: number }[]) wo.set(j.bill_id, (wo.get(j.bill_id) ?? 0) + num(j.amount_paise));
  return data.map((b) => {
    const l = lineNames.get(b.line_id as string) ?? lineLabelOf(b.fin_budget_lines as never);
    const p = paid.get(b.id as string) ?? 0;
    const w = wo.get(b.id as string) ?? 0;
    return {
      id: b.id as string,
      ref_no: Number(b.ref_no),
      requester_id: b.requester_id as string,
      requester_name: names.get(b.requester_id as string) ?? "—",
      vendor_id: b.vendor_id as string,
      vendor_name: vendorNames.get(b.vendor_id as string)?.legal_name ?? (b.fin_vendors as { legal_name: string } | null)?.legal_name ?? "—",
      line_id: b.line_id as string,
      line_label: l.label,
      category_name: l.category,
      purpose: b.purpose as string,
      invoice_no: b.invoice_no as string,
      invoice_date: b.invoice_date as string,
      due_date: b.due_date as string | null,
      gross_paise: num(b.gross_paise),
      tds_paise: num(b.tds_paise),
      other_deductions_paise: num(b.other_deductions_paise),
      net_paise: num(b.net_paise),
      paid_paise: p,
      writeoff_paise: w,
      outstanding_paise: b.approval_status === "approved" ? num(b.net_paise) - p - w : 0,
      approval_status: b.approval_status as string,
      payment_status: b.payment_status as string,
      possible_duplicate: Boolean(b.possible_duplicate),
      submitted_at: b.submitted_at as string | null,
      settled_at: b.settled_at as string | null,
      created_at: b.created_at as string,
    };
  });
}

export async function listBills(scope: "mine" | "all"): Promise<({ success: true; access: FinAccess; bills: BillRow[] }) | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (scope === "all" && !seesAll(c.access)) return c.access.owner ? OWNER_2FA : NO_ACCESS;
  let q = c.supabase.from("fin_bills").select(BILL_COLS).order("created_at", { ascending: false });
  if (scope === "mine") q = q.eq("requester_id", c.userId);
  const { data, error } = await q;
  if (error) return { success: false, error: "Could not load bills." };
  return { success: true, access: c.access, bills: await toBillRows(c, data ?? []) };
}

export type BillPayment = {
  id: string;
  ref_no: number;
  amount_paise: number;
  paid_on: string;
  mode: string;
  utr: string;
  finance_ref: string | null;
  deduction_note: string | null;
  status: string;
  reversal_reason: string | null;
  recorded_by_name: string | null;
  created_at: string;
  files: FinFile[];
};

export type BillDetail = {
  success: true;
  access: FinAccess;
  callerId: string;
  isMine: boolean;
  bill: BillRow & Record<string, unknown>;
  vendor: Record<string, unknown> | null;
  bankVersionNo: number | null;
  payments: BillPayment[];
  adjustments: Adjustment[];
  instructions: Instruction[];
  files: FinFile[];
  history: HistoryRow[];
  available_paise: number | null;
  line_budget_paise: number | null;
  budgetRequests: BudgetRequest[];
  financeEmail: string | null;
  homeState: string;
};

export async function getBill(id: string): Promise<BillDetail | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const { supabase } = c;
  const { data: b } = await supabase.from("fin_bills").select(`*, fin_vendors(legal_name), fin_budget_lines(section, description, fin_categories(name))`).eq("id", id).maybeSingle();
  if (!b) return { success: false, error: "That bill doesn't exist, or you can't see it." };
  const [row] = await toBillRows(c, [b]);
  const owner = c.access.owner_ok;
  const [payments, adjustments, instructions, vendor, status, budgetRequests, settings] = await Promise.all([
    supabase.from("fin_bill_payments").select("*").eq("bill_id", id).order("created_at"),
    supabase.from("fin_adjustments").select("*").eq("bill_id", id).order("created_at"),
    owner ? supabase.from("fin_instructions").select("*").eq("bill_id", id).order("version_no", { ascending: false }) : Promise.resolve({ data: [] }),
    seesAll(c.access) ? supabase.from("fin_vendors").select("*").eq("id", b.vendor_id).maybeSingle() : loadVendorNames(supabase),
    seesAll(c.access) ? supabase.from("fin_line_status").select("available_paise, budget_paise").eq("line_id", b.line_id).maybeSingle() : Promise.resolve({ data: null }),
    seesAll(c.access) ? loadBudgetRequests(supabase, { targetId: id }) : Promise.resolve([] as BudgetRequest[]),
    loadSettings(supabase),
  ]);
  let vendorRow: Record<string, unknown> | null = null;
  if (vendor instanceof Map) vendorRow = (vendor.get(b.vendor_id) as unknown as Record<string, unknown>) ?? { legal_name: row.vendor_name };
  else vendorRow = (vendor.data as Record<string, unknown>) ?? null;
  let bankVersionNo: number | null = null;
  if (owner && vendorRow?.bank_version_id) {
    const { data: bv } = await supabase.from("fin_vendor_bank_versions").select("version_no").eq("id", vendorRow.bank_version_id).maybeSingle();
    bankVersionNo = bv ? Number(bv.version_no) : null;
  }
  const [billFiles, payFiles, history] = await Promise.all([
    loadFiles(supabase, "bill", [id]),
    loadFiles(supabase, "bill_payment", (payments.data ?? []).map((p) => p.id)),
    loadHistory(supabase, [{ type: "bill", ids: [id] }]),
  ]);
  const names = await profileNames(supabase, [
    ...(payments.data ?? []).map((p) => p.recorded_by),
    ...(adjustments.data ?? []).map((j) => j.created_by),
    ...((instructions.data ?? []) as Record<string, string>[]).flatMap((i) => [i.generated_by, i.sent_by]),
    b.decided_by,
  ]);
  const nm = (v: string | null | undefined) => (v ? names.get(v) ?? null : null);
  return {
    success: true,
    access: c.access,
    callerId: c.userId,
    isMine: b.requester_id === c.userId,
    bill: { ...b, ...row, decided_by_name: nm(b.decided_by) },
    vendor: vendorRow,
    bankVersionNo,
    payments: (payments.data ?? []).map((p) => ({
      ...p,
      ref_no: Number(p.ref_no),
      amount_paise: num(p.amount_paise),
      recorded_by_name: nm(p.recorded_by),
      files: payFiles.get(p.id) ?? [],
    })),
    adjustments: (adjustments.data ?? []).map((j) => ({ ...j, ref_no: Number(j.ref_no), amount_paise: num(j.amount_paise), created_by_name: nm(j.created_by) })),
    instructions: ((instructions.data ?? []) as Record<string, unknown>[]).map((i) => ({
      ...(i as unknown as Instruction),
      ref_no: Number(i.ref_no),
      generated_by_name: nm(i.generated_by as string),
      sent_by_name: nm(i.sent_by as string),
    })),
    files: billFiles.get(id) ?? [],
    history,
    available_paise: status.data ? num((status.data as { available_paise: number }).available_paise) : null,
    line_budget_paise: status.data ? num((status.data as { budget_paise: number }).budget_paise) : null,
    budgetRequests,
    financeEmail: owner ? settings?.finance_email ?? null : null,
    homeState: settings?.home_state ?? "Kerala",
  };
}

// ===========================================================================
// Bills: requester.
// ===========================================================================

const billSchema = z.object({
  committeeId: optUuid,
  lineId: uuid,
  purpose: z.string().trim().min(3, "Describe the purpose (3–500 characters).").max(500),
  vendorId: uuid,
  invoiceNo: z.string().trim().min(1, "Enter the invoice number.").max(60),
  invoiceDate: isoDate,
  dueDate: optDate,
  taxablePaise: paise0,
  cgstPaise: paise0,
  sgstPaise: paise0,
  igstPaise: paise0,
  otherChargesPaise: paise0,
  tdsApplicable: z.boolean(),
  tdsPaise: paise0,
  otherDeductionsPaise: paise0,
  deductionNote: text(300),
  remarks: text(1000),
});
export type BillInput = z.input<typeof billSchema>;

/** Save as draft; the invoice is attached before submitting (submitBill). */
export async function saveBill(id: string | null, input: BillInput): Promise<({ success: true; id: string; duplicate: boolean }) | Fail> {
  const c = await finCaller();
  if (!c?.access.requester) return NO_ACCESS;
  if (id && !uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const parsed = billSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c.supabase, "fin_save_bill", {
    p_id: id,
    p: {
      committee_id: v.committeeId ?? "",
      line_id: v.lineId,
      purpose: v.purpose,
      vendor_id: v.vendorId,
      invoice_no: v.invoiceNo,
      invoice_date: v.invoiceDate,
      due_date: v.dueDate ?? "",
      taxable_paise: v.taxablePaise,
      cgst_paise: v.cgstPaise,
      sgst_paise: v.sgstPaise,
      igst_paise: v.igstPaise,
      other_charges_paise: v.otherChargesPaise,
      tds_applicable: v.tdsApplicable,
      tds_paise: v.tdsApplicable ? v.tdsPaise : 0,
      other_deductions_paise: v.otherDeductionsPaise,
      deduction_note: v.deductionNote,
      remarks: v.remarks,
    },
  });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true, id: res.id as string, duplicate: Boolean(res.duplicate) };
}

export async function submitBill(id: string): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c?.access.requester) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c.supabase, "fin_submit_bill", { p_id: id });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  const { data: b } = await c.supabase.from("fin_bills").select("ref_no, gross_paise, purpose").eq("id", id).single();
  await logAuditEvent(c.supabase, "finance.bill_submitted", { targetType: "fin_bill", targetId: id });
  notifyLater({
    kind: "system",
    title: `Vendor bill ${billRef(b?.ref_no ?? 0)} to approve`,
    body: `${formatINR(num(b?.gross_paise))}: ${b?.purpose ?? ""}`,
    url: `/dashboard/finance/bills/${id}`,
    profileIds: await ownerIds(),
  });
  revalidateDashboard();
  return { success: true };
}

export async function cancelBill(id: string, note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c.supabase, "fin_cancel_bill", { p_id: id, p_note: note.slice(0, 1000) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Bills: Budget Owner.
// ===========================================================================

export async function decideBill(id: string, decision: "review" | "approve" | "reject" | "return", note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_decide_bill", { p_id: id, p_decision: decision, p_note: note.slice(0, 1000) });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  if (decision !== "review") {
    const { data: b } = await c!.supabase.from("fin_bills").select("ref_no, requester_id").eq("id", id).single();
    const word = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "returned for correction";
    notifyLater({
      kind: "system",
      title: `Vendor bill ${billRef(b?.ref_no ?? 0)} ${word}`,
      body: note || undefined,
      url: `/dashboard/finance/bills/${id}`,
      profileIds: b ? [b.requester_id] : [],
    });
  }
  revalidateDashboard();
  return { success: true };
}

const paymentSchema = z.object({
  amountPaise: paise,
  paidOn: isoDate,
  mode: z.enum(BILL_PAYMENT_MODES),
  utr: z.string().trim().min(3, "Enter the UTR or payment reference.").max(100),
  financeRef: text(120),
  deductionNote: text(300),
});

export async function recordBillPayment(billId: string, input: z.input<typeof paymentSchema>): Promise<({ success: true; id: string }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success || !uuid.safeParse(billId).success) return { success: false, error: parsed.error?.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c!.supabase, "fin_record_bill_payment", {
    p_id: billId,
    p: { amount_paise: v.amountPaise, paid_on: v.paidOn, mode: v.mode, utr: v.utr, finance_ref: v.financeRef, deduction_note: v.deductionNote },
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  revalidateDashboard();
  return { success: true, id: res.id as string };
}

export async function reverseBillPayment(paymentId: string, reason: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(paymentId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_reverse_bill_payment", { p_payment: paymentId, p_reason: reason.slice(0, 500) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

export async function adjustBill(billId: string, amountPaise: number, reason: string, approvalRef: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(billId).success || !Number.isSafeInteger(amountPaise)) return { success: false, error: "Check the details." };
  const res = await rpc(c!.supabase, "fin_adjust_bill", { p_id: billId, p_amount: amountPaise, p_reason: reason.slice(0, 500), p_ref: approvalRef.slice(0, 120) });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Vendor master (Budget Owner).
// ===========================================================================

export type VendorRow = {
  id: string;
  ref_no: number;
  legal_name: string;
  vendor_type: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  state: string | null;
  pin_code: string | null;
  pan: string | null;
  gst_status: string;
  gstin: string | null;
  gst_reg_type: string | null;
  msme_status: string;
  msme_number: string | null;
  notes: string | null;
  status: string;
  bank_version_id: string | null;
  verified_at: string | null;
  verified_by_name: string | null;
  created_at: string;
  updated_at: string;
  bank: { version_no: number; bank_name: string; account_last4: string; ifsc_masked: string } | null;
  bill_count: number;
};

export type BankVersion = {
  id: string;
  version_no: number;
  account_holder: string;
  bank_name: string;
  account_last4: string;
  account_type: string;
  upi_id: string | null;
  effective_date: string;
  change_reason: string | null;
  changed_by_name: string | null;
  created_at: string;
};

export async function listVendors(): Promise<({ success: true; access: FinAccess; vendors: VendorRow[] }) | Fail> {
  const c = await finCaller();
  if (!c || !seesAll(c.access)) return c?.access.owner ? OWNER_2FA : NO_ACCESS;
  const { supabase } = c;
  const [vendors, banks, bills] = await Promise.all([
    supabase.from("fin_vendors").select("*").order("legal_name"),
    c.access.owner_ok ? supabase.from("fin_vendor_bank_versions").select("id, version_no, bank_name, account_number, ifsc") : Promise.resolve({ data: [] }),
    supabase.from("fin_bills").select("vendor_id"),
  ]);
  if (vendors.error) return { success: false, error: "Could not load vendors." };
  const bankById = new Map(((banks.data ?? []) as Record<string, string>[]).map((b) => [b.id, b]));
  const count = new Map<string, number>();
  for (const b of bills.data ?? []) count.set(b.vendor_id, (count.get(b.vendor_id) ?? 0) + 1);
  const names = await profileNames(supabase, (vendors.data ?? []).map((v) => v.verified_by));
  return {
    success: true,
    access: c.access,
    vendors: (vendors.data ?? []).map((v) => {
      const b = v.bank_version_id ? bankById.get(v.bank_version_id) : undefined;
      return {
        ...v,
        ref_no: Number(v.ref_no),
        verified_by_name: v.verified_by ? names.get(v.verified_by) ?? null : null,
        bank: b
          ? { version_no: Number(b.version_no), bank_name: b.bank_name, account_last4: String(b.account_number).slice(-4), ifsc_masked: `${String(b.ifsc).slice(0, 4)}•••••••` }
          : null,
        bill_count: count.get(v.id) ?? 0,
      } as VendorRow;
    }),
  };
}

export async function getVendor(id: string): Promise<
  | {
      success: true;
      access: FinAccess;
      vendor: VendorRow;
      bankVersions: BankVersion[];
      files: FinFile[];
      history: HistoryRow[];
      duplicates: { id: string; ref_no: number; legal_name: string; field: string }[];
      bills: BillRow[];
    }
  | Fail
> {
  const c = await finCaller();
  if (!c || !seesAll(c.access)) return c?.access.owner ? OWNER_2FA : NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const list = await listVendors();
  if (!list.success) return list;
  const vendor = list.vendors.find((v) => v.id === id);
  if (!vendor) return { success: false, error: "Not found." };
  const { supabase } = c;
  const [versions, files, history, dupes, bills] = await Promise.all([
    c.access.owner_ok ? supabase.from("fin_vendor_bank_versions").select("*").eq("vendor_id", id).order("version_no", { ascending: false }) : Promise.resolve({ data: [] }),
    c.access.owner_ok ? loadFiles(supabase, "vendor", [id]) : Promise.resolve(new Map<string, FinFile[]>()),
    loadHistory(supabase, [{ type: "vendor", ids: [id] }]),
    c.access.owner_ok ? supabase.rpc("fin_vendor_duplicates", { p_vendor: id }) : Promise.resolve({ data: [] }),
    supabase.from("fin_bills").select(BILL_COLS).eq("vendor_id", id).order("created_at", { ascending: false }),
  ]);
  const names = await profileNames(supabase, ((versions.data ?? []) as Record<string, string>[]).map((v) => v.changed_by));
  return {
    success: true,
    access: c.access,
    vendor,
    bankVersions: ((versions.data ?? []) as Record<string, unknown>[]).map((v) => ({
      id: v.id as string,
      version_no: Number(v.version_no),
      account_holder: v.account_holder as string,
      bank_name: v.bank_name as string,
      account_last4: String(v.account_number).slice(-4),
      account_type: v.account_type as string,
      upi_id: v.upi_id as string | null,
      effective_date: v.effective_date as string,
      change_reason: v.change_reason as string | null,
      changed_by_name: v.changed_by ? names.get(v.changed_by as string) ?? null : null,
      created_at: v.created_at as string,
    })),
    files: files.get(id) ?? [],
    history,
    duplicates: (dupes.data ?? []) as { id: string; ref_no: number; legal_name: string; field: string }[],
    bills: await toBillRows(c, bills.data ?? []),
  };
}

const vendorSchema = z.object({
  legalName: z.string().trim().min(2, "Enter the vendor's legal name.").max(160),
  vendorType: z.string().max(20),
  contactPerson: text(100),
  phone: text(25),
  email: z.union([z.string().trim().email("Enter a valid email."), z.literal("")]).optional().default(""),
  address: text(400),
  state: text(60),
  pinCode: z.union([z.string().trim().regex(/^[1-9][0-9]{5}$/, "PIN code is 6 digits."), z.literal("")]).optional().default(""),
  pan: z.union([z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN looks like ABCDE1234F."), z.literal("")]).optional().default(""),
  gstStatus: z.enum(["registered", "unregistered"]),
  gstin: z.union([z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, "GSTIN is 15 characters, like 32ABCDE1234F1Z5."), z.literal("")]).optional().default(""),
  gstRegType: text(20),
  msmeStatus: z.enum(["not_msme", "micro", "small", "medium"]),
  msmeNumber: text(40),
  notes: text(500),
});
export type VendorInput = z.input<typeof vendorSchema>;

export async function saveVendor(id: string | null, input: VendorInput): Promise<({ success: true; id: string; duplicates: { legal_name: string; field: string }[] }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (id && !uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const parsed = vendorSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  if (v.gstStatus === "registered" && !v.gstin) return { success: false, error: "Enter the GSTIN, or mark the vendor as not registered for GST." };
  const res = await rpc(c!.supabase, "fin_save_vendor", {
    p_id: id,
    p: {
      legal_name: v.legalName,
      vendor_type: v.vendorType,
      contact_person: v.contactPerson,
      phone: v.phone,
      email: v.email,
      address: v.address,
      state: v.state,
      pin_code: v.pinCode,
      pan: v.pan,
      gst_status: v.gstStatus,
      gstin: v.gstin,
      gst_reg_type: v.gstRegType,
      msme_status: v.msmeStatus,
      msme_number: v.msmeNumber,
      notes: v.notes,
    },
  });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true, id: res.id as string, duplicates: (res.duplicates as { legal_name: string; field: string }[]) ?? [] };
}

const bankSchema = z.object({
  accountHolder: z.string().trim().min(2, "Enter the account holder's name.").max(120),
  bankName: z.string().trim().min(2, "Enter the bank's name.").max(100),
  accountNumber: z.string().trim().regex(/^[0-9]{6,18}$/, "Account number is 6–18 digits."),
  ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC looks like SBIN0001234."),
  accountType: z.enum(["savings", "current", "other"]),
  upiId: text(130),
  effectiveDate: isoDate,
  changeReason: text(500),
});

export async function saveVendorBank(vendorId: string, input: z.input<typeof bankSchema>): Promise<({ success: true; invalidated: number }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  const parsed = bankSchema.safeParse(input);
  if (!parsed.success || !uuid.safeParse(vendorId).success) return { success: false, error: parsed.error?.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c!.supabase, "fin_save_vendor_bank", {
    p_vendor: vendorId,
    p: {
      account_holder: v.accountHolder,
      bank_name: v.bankName,
      account_number: v.accountNumber,
      ifsc: v.ifsc,
      account_type: v.accountType,
      upi_id: v.upiId,
      effective_date: v.effectiveDate,
      change_reason: v.changeReason,
    },
  });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true, invalidated: Number(res.invalidated ?? 0) };
}

export async function setVendorStatus(vendorId: string, status: "pending_verification" | "active" | "inactive", note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(vendorId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_set_vendor_status", { p_vendor: vendorId, p_status: status, p_note: note.slice(0, 500) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

/** Full account number and IFSC of one bank version (logged). */
export async function revealVendorBank(versionId: string): Promise<({ success: true; accountNumber: string; ifsc: string; upiId: string | null }) | Fail> {
  const c = await finCaller();
  const denied = needOwner(c);
  if (denied) return denied;
  if (!uuid.safeParse(versionId).success) return { success: false, error: "Not found." };
  const res = await rpc(c!.supabase, "fin_reveal_vendor_bank", { p_version: versionId });
  if (!res || res.result !== "ok") return refusal(res);
  return { success: true, accountNumber: res.account_number as string, ifsc: res.ifsc as string, upiId: (res.upi_id as string) ?? null };
}
