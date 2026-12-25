"use server";

import {
  PAYMENT_METHOD_LABELS,
  advanceRef,
  auditLabel,
  billRef,
  disbursementRef,
  entryRef,
  hasAnyFinanceAccess,
  instructionRef,
  refundRef,
  seesAll,
  seesBudget,
  statusLabel,
  vendorRef,
  type FinAccess,
} from "@/lib/finance";
import { loadBudgetRequests, loadLines, loadSettings, type BudgetRequest, type FinSettings } from "@/lib/finance-data";
import { REPORT_TITLES, availableReports, type ReportKey } from "@/lib/finance-report-keys";
import { NO_ACCESS, finCaller, num, profileNames, type FinCaller, type Fail } from "@/lib/finance-server";
import { listAdvances, type AdvanceRow } from "./finance-advances";
import { listBills, type BillRow } from "./finance-bills";

/** Dashboards (SRS §4.13) and the reports with their exports. */

// ===========================================================================
// Dashboard.
// ===========================================================================

export type BudgetTotals = { budget: number; committed: number; actual: number; available: number; original: number };

export type DashboardData = {
  success: true;
  access: FinAccess;
  settings: FinSettings | null;
  budget: (BudgetTotals & { categories: { id: string; name: string; budget: number; committed: number; actual: number; available: number }[] }) | null;
  mine: {
    advances: AdvanceRow[];
    bills: BillRow[];
  } | null;
  owner: {
    advancesToApprove: AdvanceRow[];
    billsToApprove: BillRow[];
    entriesToVerify: { id: string; ref_no: number; advance_id: string; advance_ref: number; supplier: string; total_paise: number; status: string; possible_duplicate: boolean; created_at: string }[];
    awaitingDispatch: { id: string; ref_no: number; advance_id: string | null; bill_id: string | null; subject: string; generated_at: string }[];
    paymentsInProgress: { kind: "advance" | "bill"; id: string; ref: string; who: string; status: string; amount_paise: number; paid_paise: number }[];
    outstandingAdvances: AdvanceRow[];
    outstandingAdvancePaise: number;
    refundDuePaise: number;
    vendorsToVerify: number;
    /** Per advance/bill waiting for a decision: how far over its subcategory it is, and the latest ask for extra budget. */
    budgetCheck: Record<string, { over_paise: number; ask: string | null }>;
  } | null;
  /** Paid out → actual spend, step by step (Budget Owner and Super Admin). */
  money: MoneyFlow | null;
  admin: {
    revisions: number;
    reallocations: number;
    accessCount: number;
    budgetRequests: BudgetRequest[];
    recentAudit: { id: number; actor_name: string | null; action: string; target_type: string; created_at: string }[];
  } | null;
};

export type MoneyFlow = {
  disbursed: number;
  billPaid: number;
  paidOut: number;
  /** Signed amounts that take "paid out" to "actual spend", in order. */
  steps: { key: string; label: string; hint: string; amount: number }[];
  actual: number;
};

/**
 * Explains why money paid out differs from actual spend. Exact identities:
 *   advance:  disbursed = verified + refunds + adjustments + outstanding
 *   bill:     a settled bill counts its gross; gross = paid + written off + TDS/deductions
 * Anything left (shouldn't be) shows as "Other ledger entries" so it always adds up.
 */
async function moneyFlow(c: FinCaller, ledgerActual: number | null): Promise<MoneyFlow> {
  const { supabase } = c;
  const [disb, refunds, adjustments, entries, payments, bills] = await Promise.all([
    supabase.from("fin_disbursements").select("amount_paise").eq("status", "confirmed"),
    supabase.from("fin_refunds").select("amount_paise").eq("status", "confirmed"),
    supabase.from("fin_adjustments").select("advance_id, bill_id, amount_paise"),
    supabase.from("fin_advance_entries").select("verified_paise").eq("status", "verified").is("reversed_at", null),
    supabase.from("fin_bill_payments").select("bill_id, amount_paise").eq("status", "confirmed"),
    supabase.from("fin_bills").select("id, gross_paise, net_paise, settled_at").not("settled_at", "is", null),
  ]);
  const sum = (rows: { amount_paise?: unknown }[] | null) => (rows ?? []).reduce((a, r) => a + num(r.amount_paise), 0);
  const disbursed = sum(disb.data);
  const refunded = sum(refunds.data);
  const advAdjusted = sum((adjustments.data ?? []).filter((j) => j.advance_id));
  const verified = (entries.data ?? []).reduce((a, e) => a + num(e.verified_paise), 0);
  const settled = new Map((bills.data ?? []).map((b) => [b.id as string, b]));
  const billPaid = sum(payments.data);
  const paidUnsettled = sum((payments.data ?? []).filter((p) => !settled.has(p.bill_id as string)));
  const writtenOff = sum((adjustments.data ?? []).filter((j) => j.bill_id && settled.has(j.bill_id as string)));
  const withheld = [...settled.values()].reduce((a, b) => a + num(b.gross_paise) - num(b.net_paise), 0);
  const withRequesters = disbursed - verified - refunded - advAdjusted;

  const steps: MoneyFlow["steps"] = [
    { key: "refunded", label: "Refunded back by requesters", hint: "Advance money returned, so not spent", amount: -refunded },
    withRequesters >= 0
      ? { key: "with_requesters", label: "Advance money not yet accounted for", hint: "Disbursed; bills not yet submitted or verified", amount: -withRequesters }
      : { key: "with_requesters", label: "Spent beyond the advances", hint: "Verified bills above what was disbursed; owed to requesters", amount: -withRequesters },
    { key: "adv_adjusted", label: "Advance adjustments", hint: "Authorised adjustments on advances", amount: -advAdjusted },
    { key: "part_paid", label: "Payments on bills not fully paid yet", hint: "A vendor bill counts as spent only once fully paid", amount: -paidUnsettled },
    { key: "withheld", label: "TDS and deductions on paid bills", hint: "Part of the bill's cost, not paid to the vendor", amount: withheld },
    { key: "written_off", label: "Written off on paid bills", hint: "Counted at the bill's full value", amount: writtenOff },
  ];
  const computed = disbursed + billPaid + steps.reduce((a, s) => a + s.amount, 0);
  const actual = ledgerActual ?? computed;
  if (actual !== computed) steps.push({ key: "other", label: "Other ledger entries", hint: "Corrections recorded directly in the ledger", amount: actual - computed });
  return { disbursed, billPaid, paidOut: disbursed + billPaid, steps: steps.filter((s) => s.amount !== 0), actual };
}

async function budgetTotals(c: FinCaller): Promise<DashboardData["budget"]> {
  const loaded = await loadLines(c.supabase);
  if (!loaded || !loaded.lines.length) return null;
  const cats = loaded.categories
    .map((cat) => {
      const ls = loaded.lines.filter((l) => l.category_id === cat.id);
      return {
        id: cat.id,
        name: cat.name,
        budget: ls.reduce((a, l) => a + l.budget_paise, 0),
        committed: ls.reduce((a, l) => a + l.committed_paise, 0),
        actual: ls.reduce((a, l) => a + l.actual_paise, 0),
        available: ls.reduce((a, l) => a + l.available_paise, 0),
      };
    })
    .filter((x) => loaded.lines.some((l) => l.category_id === x.id));
  return {
    budget: cats.reduce((a, x) => a + x.budget, 0),
    committed: cats.reduce((a, x) => a + x.committed, 0),
    actual: cats.reduce((a, x) => a + x.actual, 0),
    available: cats.reduce((a, x) => a + x.available, 0),
    original: loaded.lines.reduce((a, l) => a + l.approved_paise, 0),
    categories: cats,
  };
}

export async function getDashboard(): Promise<DashboardData | Fail> {
  const c = await finCaller();
  if (!c || !hasAnyFinanceAccess(c.access)) return NO_ACCESS;
  const a = c.access;
  const { supabase } = c;
  const settings = await loadSettings(supabase);
  const budget = seesBudget(a) ? await budgetTotals(c) : null;

  let mine: DashboardData["mine"] = null;
  if (a.requester) {
    const [adv, bills] = await Promise.all([listAdvances("mine"), listBills("mine")]);
    mine = { advances: adv.success ? adv.advances : [], bills: bills.success ? bills.bills : [] };
  }

  let owner: DashboardData["owner"] = null;
  if (a.owner_ok) {
    const [adv, bills, entries, instr, vendors, lineStatus, asks] = await Promise.all([
      listAdvances("all"),
      listBills("all"),
      supabase
        .from("fin_advance_entries")
        .select("id, ref_no, advance_id, supplier, total_paise, status, possible_duplicate, created_at, fin_advances(ref_no)")
        .in("status", ["submitted", "under_review"])
        .order("created_at"),
      supabase.from("fin_instructions").select("id, ref_no, advance_id, bill_id, subject, generated_at").eq("status", "generated").order("generated_at"),
      supabase.from("fin_vendors").select("id", { count: "exact", head: true }).eq("status", "pending_verification"),
      supabase.from("fin_line_status").select("line_id, available_paise"),
      supabase.from("fin_budget_requests").select("advance_id, bill_id, status, requested_at").order("requested_at"),
    ]);
    const avail = new Map((lineStatus.data ?? []).map((l) => [l.line_id as string, num(l.available_paise)]));
    const lastAsk = new Map((asks.data ?? []).map((r) => [(r.advance_id ?? r.bill_id) as string, r.status as string]));
    const advances = adv.success ? adv.advances : [];
    const billRows = bills.success ? bills.bills : [];
    const open = advances.filter((x) => x.approval_status === "approved" && x.lifecycle_status !== "closed");
    const doneAdv = ["disbursed", "cancelled"];
    const doneBill = ["paid", "cancelled"];
    owner = {
      advancesToApprove: advances.filter((x) => ["submitted", "under_review"].includes(x.approval_status)),
      billsToApprove: billRows.filter((x) => ["submitted", "under_review"].includes(x.approval_status)),
      entriesToVerify: (entries.data ?? []).map((e) => ({
        id: e.id,
        ref_no: Number(e.ref_no),
        advance_id: e.advance_id,
        advance_ref: Number((e.fin_advances as unknown as { ref_no: number } | null)?.ref_no ?? 0),
        supplier: e.supplier,
        total_paise: num(e.total_paise),
        status: e.status,
        possible_duplicate: e.possible_duplicate,
        created_at: e.created_at,
      })),
      awaitingDispatch: (instr.data ?? []).map((i) => ({ ...i, ref_no: Number(i.ref_no) })),
      paymentsInProgress: [
        ...open
          .filter((x) => !doneAdv.includes(x.payment_status))
          .map((x) => ({
            kind: "advance" as const,
            id: x.id,
            ref: advanceRef(x.ref_no),
            who: x.beneficiary_name,
            status: x.payment_status,
            amount_paise: x.approved_paise ?? 0,
            paid_paise: x.totals.disbursed_paise,
          })),
        ...billRows
          .filter((x) => x.approval_status === "approved" && !doneBill.includes(x.payment_status))
          .map((x) => ({
            kind: "bill" as const,
            id: x.id,
            ref: billRef(x.ref_no),
            who: x.vendor_name,
            status: x.payment_status,
            amount_paise: x.net_paise,
            paid_paise: x.paid_paise,
          })),
      ],
      outstandingAdvances: open.filter((x) => x.totals.outstanding_paise !== 0 || x.totals.open_entries > 0),
      outstandingAdvancePaise: open.reduce((s, x) => s + Math.max(x.totals.outstanding_paise, 0), 0),
      refundDuePaise: open.filter((x) => x.totals.open_entries === 0).reduce((s, x) => s + Math.max(x.totals.outstanding_paise, 0), 0),
      vendorsToVerify: vendors.count ?? 0,
      budgetCheck: Object.fromEntries(
        [
          ...advances.filter((x) => ["submitted", "under_review"].includes(x.approval_status)).map((x) => [x.id, x.line_id, x.requested_paise] as const),
          ...billRows.filter((x) => ["submitted", "under_review"].includes(x.approval_status)).map((x) => [x.id, x.line_id, x.gross_paise] as const),
        ].map(([id, line, amount]) => [id, { over_paise: Math.max(0, amount - (avail.get(line) ?? 0)), ask: lastAsk.get(id) ?? null }]),
      ),
    };
  }

  let admin: DashboardData["admin"] = null;
  if (a.super_admin) {
    const [changes, access, audit, pendingAsks] = await Promise.all([
      supabase.from("fin_budget_changes").select("kind"),
      supabase.from("fin_access").select("id", { count: "exact", head: true }).is("revoked_at", null),
      supabase.from("fin_audit").select("id, actor_id, action, target_type, created_at").order("id", { ascending: false }).limit(12),
      loadBudgetRequests(supabase),
    ]);
    const names = await profileNames(supabase, (audit.data ?? []).map((r) => r.actor_id));
    admin = {
      revisions: (changes.data ?? []).filter((x) => x.kind === "revision").length,
      reallocations: (changes.data ?? []).filter((x) => x.kind === "reallocation").length,
      accessCount: access.count ?? 0,
      budgetRequests: pendingAsks.filter((r) => r.status === "pending"),
      recentAudit: (audit.data ?? []).map((r) => ({
        id: Number(r.id),
        actor_name: r.actor_id ? names.get(r.actor_id) ?? null : null,
        action: r.action,
        target_type: r.target_type,
        created_at: r.created_at,
      })),
    };
  }

  const money = seesAll(a) ? await moneyFlow(c, budget ? budget.actual : null) : null;

  return { success: true, access: a, settings, budget, mine, owner, money, admin };
}

// ===========================================================================
// Reports (SRS §4.13). Each returns columns and rows; the screen filters,
// shows and exports them (Excel, PDF). RLS already narrows what each
// person can see (a requester only their own records); bank account
// numbers are never included.
// ===========================================================================

export type ColType = "text" | "money" | "date" | "datetime" | "number" | "percent";
export type ReportColumn = { key: string; label: string; type: ColType };
export type ReportRow = Record<string, string | number | null> & {
  _date?: string | null;
  _category?: string | null;
  _line?: string | null;
  _requester?: string | null;
  _beneficiary?: string | null;
  _vendor?: string | null;
  _status?: string | null;
};

export type ReportResult = {
  success: true;
  key: ReportKey;
  title: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Filters this report can use. */
  filters: ("date" | "category" | "requester" | "beneficiary" | "vendor" | "status")[];
  generatedAt: string;
  eventName: string;
};

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);

export async function getReport(key: ReportKey): Promise<ReportResult | Fail> {
  const c = await finCaller();
  if (!c || !hasAnyFinanceAccess(c.access)) return NO_ACCESS;
  const allowed = availableReports(c.access);
  if (!allowed.includes(key)) return NO_ACCESS;
  const { supabase } = c;
  const settings = await loadSettings(supabase);
  const scope = seesAll(c.access) ? "all" : "mine";
  const base = { success: true as const, key, generatedAt: new Date().toISOString(), eventName: settings?.display_name ?? "g-IGNITE" };

  switch (key) {
    case "budget_summary":
    case "category_utilization": {
      const loaded = await loadLines(supabase);
      if (!loaded) return { success: false, error: "Could not load the budget." };
      const catName = new Map(loaded.categories.map((x) => [x.id, x.name]));
      if (key === "budget_summary") {
        const rows: ReportRow[] = loaded.categories
          .map((cat) => {
            const ls = loaded.lines.filter((l) => l.category_id === cat.id);
            if (!ls.length) return null;
            const orig = ls.reduce((s, l) => s + l.approved_paise, 0);
            const budget = ls.reduce((s, l) => s + l.budget_paise, 0);
            const actual = ls.reduce((s, l) => s + l.actual_paise, 0);
            const committed = ls.reduce((s, l) => s + l.committed_paise, 0);
            return {
              category: cat.name,
              approved: orig,
              revised: budget,
              actual,
              committed,
              available: budget - actual - committed,
              utilization: pct(actual, budget),
              _category: cat.name,
            } as ReportRow;
          })
          .filter((r): r is ReportRow => r !== null);
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["category"],
          columns: [
            { key: "category", label: "Category", type: "text" },
            { key: "approved", label: "Approved", type: "money" },
            { key: "revised", label: "Current (revised)", type: "money" },
            { key: "actual", label: "Actual", type: "money" },
            { key: "committed", label: "Commitments", type: "money" },
            { key: "available", label: "Available", type: "money" },
            { key: "utilization", label: "Utilization %", type: "percent" },
          ],
          rows,
        };
      }
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["category"],
        columns: [
          { key: "category", label: "Category", type: "text" },
          { key: "subcategory", label: "Subcategory", type: "text" },
          { key: "allocation", label: "Allocation", type: "money" },
          { key: "actual", label: "Actual", type: "money" },
          { key: "committed", label: "Commitments", type: "money" },
          { key: "available", label: "Available", type: "money" },
          { key: "utilization", label: "Utilization %", type: "percent" },
        ],
        rows: loaded.lines.map((l) => ({
          category: catName.get(l.category_id) ?? "",
          subcategory: `${l.section ? `${l.section} · ` : ""}${l.description}`,
          allocation: l.budget_paise,
          actual: l.actual_paise,
          committed: l.committed_paise,
          available: l.available_paise,
          utilization: pct(l.actual_paise, l.budget_paise),
          _category: catName.get(l.category_id) ?? null,
        })),
      };
    }

    case "advance_register":
    case "advance_expenditure":
    case "requester_outstanding": {
      const res = await listAdvances(scope);
      if (!res.success) return res;
      const advs = res.advances.filter((x) => !["draft"].includes(x.approval_status));
      if (key === "advance_register") {
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["date", "category", "requester", "beneficiary", "status"],
          columns: [
            { key: "ref", label: "Request", type: "text" },
            { key: "date", label: "Submitted", type: "date" },
            { key: "requester", label: "Requester", type: "text" },
            { key: "beneficiary", label: "Beneficiary", type: "text" },
            { key: "category", label: "Category", type: "text" },
            { key: "approved", label: "Approved", type: "money" },
            { key: "disbursed", label: "Disbursed", type: "money" },
            { key: "verified", label: "Verified bills", type: "money" },
            { key: "pending", label: "Pending bills", type: "money" },
            { key: "refunds", label: "Refunds", type: "money" },
            { key: "approval", label: "Approval", type: "text" },
            { key: "payment", label: "Payment", type: "text" },
            { key: "lifecycle", label: "Status", type: "text" },
          ],
          rows: advs.map((x) => ({
            ref: advanceRef(x.ref_no),
            date: x.submitted_at,
            requester: x.requester_name,
            beneficiary: x.beneficiary_name,
            category: `${x.category_name} · ${x.line_label}`,
            approved: x.approved_paise,
            disbursed: x.totals.disbursed_paise,
            verified: x.totals.verified_paise,
            pending: x.totals.pending_paise,
            refunds: x.totals.refunds_paise,
            approval: statusLabel("approval", x.approval_status),
            payment: statusLabel("payment", x.payment_status),
            lifecycle: statusLabel("lifecycle", x.lifecycle_status),
            _date: x.submitted_at,
            _category: x.category_name,
            _requester: x.requester_name,
            _beneficiary: x.beneficiary_name,
            _status: x.approval_status,
          })),
        };
      }
      if (key === "advance_expenditure") {
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["date", "category", "requester", "status"],
          columns: [
            { key: "ref", label: "Advance", type: "text" },
            { key: "requester", label: "Requester", type: "text" },
            { key: "disbursed", label: "Disbursed", type: "money" },
            { key: "submitted", label: "Submitted", type: "money" },
            { key: "verified", label: "Verified", type: "money" },
            { key: "pending", label: "Pending", type: "money" },
            { key: "rejected", label: "Rejected", type: "money" },
            { key: "refunds", label: "Refunds", type: "money" },
            { key: "outstanding", label: "Outstanding", type: "money" },
            { key: "lifecycle", label: "Status", type: "text" },
          ],
          rows: advs
            .filter((x) => x.approval_status === "approved")
            .map((x) => ({
              ref: advanceRef(x.ref_no),
              requester: x.requester_name,
              disbursed: x.totals.disbursed_paise,
              submitted: x.totals.verified_paise + x.totals.pending_paise + x.totals.rejected_paise,
              verified: x.totals.verified_paise,
              pending: x.totals.pending_paise,
              rejected: x.totals.rejected_paise,
              refunds: x.totals.refunds_paise,
              outstanding: x.totals.outstanding_paise,
              lifecycle: statusLabel("lifecycle", x.lifecycle_status),
              _date: x.submitted_at,
              _category: x.category_name,
              _requester: x.requester_name,
              _status: x.lifecycle_status,
            })),
        };
      }
      const by = new Map<string, ReportRow>();
      for (const x of advs.filter((y) => y.approval_status === "approved")) {
        const k = `${x.requester_name}|${x.beneficiary_name}`;
        const r = by.get(k) ?? {
          requester: x.requester_name,
          beneficiary: x.beneficiary_name,
          open: 0,
          approved: 0,
          disbursed: 0,
          verified: 0,
          refunds: 0,
          outstanding: 0,
          _requester: x.requester_name,
          _beneficiary: x.beneficiary_name,
        };
        if (x.lifecycle_status !== "closed") r.open = Number(r.open) + 1;
        r.approved = Number(r.approved) + (x.approved_paise ?? 0);
        r.disbursed = Number(r.disbursed) + x.totals.disbursed_paise;
        r.verified = Number(r.verified) + x.totals.verified_paise;
        r.refunds = Number(r.refunds) + x.totals.refunds_paise;
        r.outstanding = Number(r.outstanding) + x.totals.outstanding_paise;
        by.set(k, r);
      }
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["requester", "beneficiary"],
        columns: [
          { key: "requester", label: "Requester", type: "text" },
          { key: "beneficiary", label: "Beneficiary", type: "text" },
          { key: "open", label: "Open advances", type: "number" },
          { key: "approved", label: "Approved", type: "money" },
          { key: "disbursed", label: "Disbursed", type: "money" },
          { key: "verified", label: "Verified", type: "money" },
          { key: "refunds", label: "Refunds", type: "money" },
          { key: "outstanding", label: "Outstanding", type: "money" },
        ],
        rows: [...by.values()],
      };
    }

    case "disbursement_register": {
      const { data } = await supabase
        .from("fin_disbursements")
        .select("ref_no, amount_paise, paid_on, mode, utr, finance_ref, status, fin_advances(ref_no, beneficiary_name, requester_id), fin_files(id)")
        .order("paid_on", { ascending: false });
      const names = await profileNames(supabase, (data ?? []).map((d) => (d.fin_advances as unknown as { requester_id: string })?.requester_id));
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["date", "requester", "beneficiary", "status"],
        columns: [
          { key: "ref", label: "Disbursement", type: "text" },
          { key: "advance", label: "Advance", type: "text" },
          { key: "beneficiary", label: "Beneficiary", type: "text" },
          { key: "date", label: "Payment date", type: "date" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "mode", label: "Mode", type: "text" },
          { key: "utr", label: "UTR / reference", type: "text" },
          { key: "proof", label: "Proof", type: "text" },
          { key: "status", label: "Status", type: "text" },
        ],
        rows: (data ?? []).map((d) => {
          const a = d.fin_advances as unknown as { ref_no: number; beneficiary_name: string; requester_id: string };
          return {
            ref: disbursementRef(d.ref_no),
            advance: advanceRef(a?.ref_no ?? 0),
            beneficiary: a?.beneficiary_name ?? "",
            date: d.paid_on,
            amount: num(d.amount_paise),
            mode: PAYMENT_METHOD_LABELS[d.mode] ?? d.mode,
            utr: d.utr,
            proof: (d.fin_files ?? []).length ? `${(d.fin_files ?? []).length} file(s)` : "Missing",
            status: d.status === "confirmed" ? "Confirmed" : d.status === "failed" ? "Failed" : "Cancelled",
            _date: d.paid_on,
            _beneficiary: a?.beneficiary_name,
            _requester: names.get(a?.requester_id) ?? null,
            _status: d.status,
          };
        }),
      };
    }

    case "pending_verification": {
      const { data } = await supabase
        .from("fin_advance_entries")
        .select("ref_no, expense_date, supplier, description, invoice_no, total_paise, status, possible_duplicate, created_at, submitted_by, fin_advances(ref_no), fin_budget_lines(description, fin_categories(name))")
        .in("status", ["submitted", "under_review", "returned"])
        .order("created_at");
      const names = await profileNames(supabase, (data ?? []).map((e) => e.submitted_by));
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["date", "category", "requester", "status"],
        columns: [
          { key: "ref", label: "Entry", type: "text" },
          { key: "advance", label: "Advance", type: "text" },
          { key: "requester", label: "Requester", type: "text" },
          { key: "date", label: "Expense date", type: "date" },
          { key: "supplier", label: "Supplier", type: "text" },
          { key: "invoice", label: "Invoice", type: "text" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "status", label: "Status", type: "text" },
          { key: "flag", label: "Flag", type: "text" },
        ],
        rows: (data ?? []).map((e) => {
          const l = e.fin_budget_lines as unknown as { description: string; fin_categories: { name: string } };
          return {
            ref: entryRef(e.ref_no),
            advance: advanceRef((e.fin_advances as unknown as { ref_no: number })?.ref_no ?? 0),
            requester: names.get(e.submitted_by) ?? "",
            date: e.expense_date,
            supplier: e.supplier,
            invoice: e.invoice_no,
            amount: num(e.total_paise),
            status: statusLabel("entry", e.status),
            flag: e.possible_duplicate ? "Possible duplicate" : "",
            _date: e.expense_date,
            _category: l?.fin_categories?.name ?? null,
            _requester: names.get(e.submitted_by) ?? null,
            _status: e.status,
          };
        }),
      };
    }

    case "refund_register": {
      const res = await listAdvances(scope);
      if (!res.success) return res;
      const byId = new Map(res.advances.map((x) => [x.id, x]));
      const { data } = await supabase
        .from("fin_refunds")
        .select("ref_no, advance_id, amount_paise, received_on, mode, reference, status, fin_files(id)")
        .order("received_on", { ascending: false });
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["date", "requester", "beneficiary", "status"],
        columns: [
          { key: "ref", label: "Refund", type: "text" },
          { key: "advance", label: "Advance", type: "text" },
          { key: "beneficiary", label: "From", type: "text" },
          { key: "date", label: "Received", type: "date" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "mode", label: "Mode", type: "text" },
          { key: "reference", label: "Reference", type: "text" },
          { key: "proof", label: "Proof", type: "text" },
          { key: "balance", label: "Advance balance now", type: "money" },
          { key: "status", label: "Status", type: "text" },
        ],
        rows: (data ?? []).map((r) => {
          const a = byId.get(r.advance_id);
          return {
            ref: refundRef(r.ref_no),
            advance: a ? advanceRef(a.ref_no) : "",
            beneficiary: a?.beneficiary_name ?? "",
            date: r.received_on,
            amount: num(r.amount_paise),
            mode: PAYMENT_METHOD_LABELS[r.mode] ?? r.mode,
            reference: r.reference,
            proof: (r.fin_files ?? []).length ? `${(r.fin_files ?? []).length} file(s)` : "Missing",
            balance: a?.totals.outstanding_paise ?? null,
            status: r.status === "confirmed" ? "Confirmed" : "Reversed",
            _date: r.received_on,
            _requester: a?.requester_name ?? null,
            _beneficiary: a?.beneficiary_name ?? null,
            _status: r.status,
          };
        }),
      };
    }

    case "bill_register":
    case "vendor_summary":
    case "partial_outstanding": {
      const res = await listBills(scope);
      if (!res.success) return res;
      const bills = res.bills.filter((b) => b.approval_status !== "draft");
      if (key === "bill_register") {
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["date", "category", "requester", "vendor", "status"],
          columns: [
            { key: "ref", label: "Bill", type: "text" },
            { key: "vendor", label: "Vendor", type: "text" },
            { key: "invoice", label: "Invoice", type: "text" },
            { key: "date", label: "Invoice date", type: "date" },
            { key: "gross", label: "Gross", type: "money" },
            { key: "deductions", label: "Deductions (TDS + other)", type: "money" },
            { key: "net", label: "Net payable", type: "money" },
            { key: "paid", label: "Paid", type: "money" },
            { key: "outstanding", label: "Outstanding", type: "money" },
            { key: "approval", label: "Approval", type: "text" },
            { key: "payment", label: "Payment", type: "text" },
          ],
          rows: bills.map((b) => ({
            ref: billRef(b.ref_no),
            vendor: b.vendor_name,
            invoice: b.invoice_no,
            date: b.invoice_date,
            gross: b.gross_paise,
            deductions: b.tds_paise + b.other_deductions_paise,
            net: b.net_paise,
            paid: b.paid_paise,
            outstanding: b.outstanding_paise,
            approval: statusLabel("approval", b.approval_status),
            payment: statusLabel("payment", b.payment_status),
            _date: b.invoice_date,
            _category: b.category_name,
            _requester: b.requester_name,
            _vendor: b.vendor_name,
            _status: b.approval_status,
          })),
        };
      }
      if (key === "partial_outstanding") {
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["date", "vendor"],
          columns: [
            { key: "ref", label: "Bill", type: "text" },
            { key: "vendor", label: "Vendor", type: "text" },
            { key: "invoice", label: "Invoice", type: "text" },
            { key: "due", label: "Due date", type: "date" },
            { key: "net", label: "Net payable", type: "money" },
            { key: "paid", label: "Paid", type: "money" },
            { key: "outstanding", label: "Outstanding", type: "money" },
            { key: "payment", label: "Payment", type: "text" },
          ],
          rows: bills
            .filter((b) => b.approval_status === "approved" && b.outstanding_paise > 0)
            .map((b) => ({
              ref: billRef(b.ref_no),
              vendor: b.vendor_name,
              invoice: b.invoice_no,
              due: b.due_date,
              net: b.net_paise,
              paid: b.paid_paise,
              outstanding: b.outstanding_paise,
              payment: statusLabel("payment", b.payment_status),
              _date: b.due_date ?? b.invoice_date,
              _vendor: b.vendor_name,
            })),
        };
      }
      const byV = new Map<string, ReportRow>();
      for (const b of bills.filter((x) => x.approval_status === "approved")) {
        const r = byV.get(b.vendor_id) ?? { vendor: b.vendor_name, invoices: 0, gross: 0, deductions: 0, net: 0, paid: 0, outstanding: 0, _vendor: b.vendor_name };
        r.invoices = Number(r.invoices) + 1;
        r.gross = Number(r.gross) + b.gross_paise;
        r.deductions = Number(r.deductions) + b.tds_paise + b.other_deductions_paise;
        r.net = Number(r.net) + b.net_paise;
        r.paid = Number(r.paid) + b.paid_paise;
        r.outstanding = Number(r.outstanding) + b.outstanding_paise;
        byV.set(b.vendor_id, r);
      }
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["vendor"],
        columns: [
          { key: "vendor", label: "Vendor", type: "text" },
          { key: "invoices", label: "Invoices", type: "number" },
          { key: "gross", label: "Gross", type: "money" },
          { key: "deductions", label: "Deductions", type: "money" },
          { key: "net", label: "Net payable", type: "money" },
          { key: "paid", label: "Paid", type: "money" },
          { key: "outstanding", label: "Outstanding", type: "money" },
        ],
        rows: [...byV.values()],
      };
    }

    case "budget_changes": {
      const [loaded, changes, settingsRow] = await Promise.all([
        loadLines(supabase),
        supabase.from("fin_budget_changes").select("*").order("created_at"),
        Promise.resolve(settings),
      ]);
      if (!loaded) return { success: false, error: "Could not load the budget." };
      const line = new Map(loaded.lines.map((l) => [l.id, l]));
      const cat = new Map(loaded.categories.map((x) => [x.id, x.name]));
      const label = (id: string | null) => {
        const l = id ? line.get(id) : undefined;
        return l ? `${cat.get(l.category_id)} · ${l.description}` : "";
      };
      const names = await profileNames(supabase, (changes.data ?? []).map((x) => x.created_by));
      void settingsRow;
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["date", "category"],
        columns: [
          { key: "kind", label: "Type", type: "text" },
          { key: "from", label: "From", type: "text" },
          { key: "to", label: "To / line", type: "text" },
          { key: "original", label: "Original allocation (to)", type: "money" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "reason", label: "Reason", type: "text" },
          { key: "reference", label: "Approval reference", type: "text" },
          { key: "by", label: "By", type: "text" },
          { key: "date", label: "Effective", type: "date" },
        ],
        rows: (changes.data ?? []).map((x) => ({
          kind: x.kind === "revision" ? "Revision" : "Reallocation",
          from: label(x.from_line_id),
          to: label(x.to_line_id),
          original: line.get(x.to_line_id)?.approved_paise ?? null,
          amount: num(x.amount_paise),
          reason: x.reason,
          reference: x.approval_ref,
          by: x.created_by ? names.get(x.created_by) ?? "" : "",
          date: x.effective_date,
          _date: x.effective_date,
          _category: line.get(x.to_line_id) ? cat.get(line.get(x.to_line_id)!.category_id) ?? null : null,
        })),
      };
    }

    case "approval_history":
    case "audit_trail":
    case "payment_coordination": {
      if (key === "payment_coordination") {
        const [adv, bills, instr] = await Promise.all([
          listAdvances("all"),
          listBills("all"),
          supabase.from("fin_instructions").select("ref_no, advance_id, bill_id, version_no, status, generated_at, sent_at, sent_to, sent_reference").order("generated_at", { ascending: false }),
        ]);
        const a = new Map((adv.success ? adv.advances : []).map((x) => [x.id, x]));
        const b = new Map((bills.success ? bills.bills : []).map((x) => [x.id, x]));
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["date", "status"],
          columns: [
            { key: "ref", label: "Instruction", type: "text" },
            { key: "record", label: "For", type: "text" },
            { key: "payee", label: "Payee", type: "text" },
            { key: "version", label: "Version", type: "number" },
            { key: "email", label: "Email", type: "text" },
            { key: "generated", label: "Generated", type: "datetime" },
            { key: "sent", label: "Sent", type: "datetime" },
            { key: "sent_to", label: "Sent to", type: "text" },
            { key: "payment", label: "Payment status", type: "text" },
            { key: "reference", label: "Reference", type: "text" },
          ],
          rows: (instr.data ?? []).map((i) => {
            const ad = i.advance_id ? a.get(i.advance_id) : undefined;
            const bi = i.bill_id ? b.get(i.bill_id) : undefined;
            return {
              ref: instructionRef(i.ref_no),
              record: ad ? advanceRef(ad.ref_no) : bi ? billRef(bi.ref_no) : "",
              payee: ad?.beneficiary_name ?? bi?.vendor_name ?? "",
              version: i.version_no,
              email: statusLabel("instruction", i.status),
              generated: i.generated_at,
              sent: i.sent_at,
              sent_to: i.sent_to,
              payment: statusLabel("payment", ad?.payment_status ?? bi?.payment_status),
              reference: i.sent_reference,
              _date: i.generated_at,
              _status: i.status,
            };
          }),
        };
      }
      const approvals = key === "approval_history";
      let q = supabase
        .from("fin_audit")
        .select("id, actor_id, action, target_type, target_id, from_status, to_status, reason, txn_ref, old_value, new_value, created_at")
        .order("id", { ascending: false })
        .limit(approvals ? 2000 : 5000);
      if (approvals) q = q.in("action", ["submitted", "under_review", "approved", "rejected", "returned", "cancelled", "entry_verified", "entry_rejected", "entry_returned", "entry_reversed"]);
      const { data } = await q;
      const names = await profileNames(supabase, (data ?? []).map((r) => r.actor_id));
      // Reference numbers for the records involved.
      const ids = (t: string) => [...new Set((data ?? []).filter((r) => r.target_type === t && r.target_id).map((r) => r.target_id as string))];
      const [advs, bls, ents, vens] = await Promise.all([
        ids("advance").length ? supabase.from("fin_advances").select("id, ref_no").in("id", ids("advance")) : Promise.resolve({ data: [] }),
        ids("bill").length ? supabase.from("fin_bills").select("id, ref_no").in("id", ids("bill")) : Promise.resolve({ data: [] }),
        ids("entry").length ? supabase.from("fin_advance_entries").select("id, ref_no").in("id", ids("entry")) : Promise.resolve({ data: [] }),
        ids("vendor").length && seesAll(c.access) ? supabase.from("fin_vendors").select("id, ref_no").in("id", ids("vendor")) : Promise.resolve({ data: [] }),
      ]);
      const ref = new Map<string, string>();
      for (const x of (advs.data ?? []) as { id: string; ref_no: number }[]) ref.set(x.id, advanceRef(x.ref_no));
      for (const x of (bls.data ?? []) as { id: string; ref_no: number }[]) ref.set(x.id, billRef(x.ref_no));
      for (const x of (ents.data ?? []) as { id: string; ref_no: number }[]) ref.set(x.id, entryRef(x.ref_no));
      for (const x of (vens.data ?? []) as { id: string; ref_no: number }[]) ref.set(x.id, vendorRef(x.ref_no));
      const short = (v: unknown) => {
        if (v === null || v === undefined) return "";
        const s = JSON.stringify(v);
        return s.length > 400 ? `${s.slice(0, 400)}…` : s;
      };
      if (approvals) {
        return {
          ...base,
          title: REPORT_TITLES[key],
          filters: ["date", "requester", "status"],
          columns: [
            { key: "record", label: "Request", type: "text" },
            { key: "decision", label: "Decision", type: "text" },
            { key: "by", label: "By", type: "text" },
            { key: "at", label: "When", type: "datetime" },
            { key: "remarks", label: "Remarks", type: "text" },
          ],
          rows: (data ?? []).map((r) => ({
            record: r.target_id ? ref.get(r.target_id) ?? r.target_type : r.target_type,
            decision: auditLabel(r.action),
            by: r.actor_id ? names.get(r.actor_id) ?? "" : "",
            at: r.created_at,
            remarks: r.reason,
            _date: r.created_at,
            _requester: r.actor_id ? names.get(r.actor_id) ?? null : null,
            _status: r.action,
          })),
        };
      }
      return {
        ...base,
        title: REPORT_TITLES[key],
        filters: ["date", "status"],
        columns: [
          { key: "at", label: "When", type: "datetime" },
          { key: "user", label: "User", type: "text" },
          { key: "action", label: "Action", type: "text" },
          { key: "record", label: "Record", type: "text" },
          { key: "change", label: "Status change", type: "text" },
          { key: "old", label: "Old value", type: "text" },
          { key: "new", label: "New value", type: "text" },
          { key: "reason", label: "Reason", type: "text" },
          { key: "txn", label: "Transaction ref", type: "text" },
        ],
        rows: (data ?? []).map((r) => ({
          at: r.created_at,
          user: r.actor_id ? names.get(r.actor_id) ?? "" : "System",
          action: auditLabel(r.action),
          record: r.target_id ? ref.get(r.target_id) ?? `${r.target_type}` : r.target_type,
          change: r.from_status || r.to_status ? `${r.from_status ?? "—"} → ${r.to_status ?? "—"}` : "",
          old: short(r.old_value),
          new: short(r.new_value),
          reason: r.reason,
          txn: r.txn_ref,
          _date: r.created_at,
          _status: r.action,
        })),
      };
    }
  }
  return { success: false, error: "Unknown report." };
}
