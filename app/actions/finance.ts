"use server";

import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCallerRole } from "./admin";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import { sendAlert } from "@/lib/notify";
import { isFinanceRole, isStaffRole } from "@/lib/roles";
import {
  FILE_KINDS,
  FINANCE_FILE_MAX_BYTES,
  FINANCE_FILE_TYPES,
  PAYMENT_MODES,
  expenseRef,
  finMessage,
  formatINR,
  type ExpenseStatus,
  type FileKind,
  type PaidBy,
} from "@/lib/finance";
import { buildUploadPath } from "@/lib/upload-path";

/**
 * Finance: tracking spend against the approved budget
 * (supabase/migrations/20261218000000_finance.sql).
 *
 * Every action checks the caller here first; RLS and the fin_* database
 * functions check again (is_finance(), self-approval, approval limit,
 * remaining budget), so a direct API call can't skip a rule.
 *
 * Finance-level roles (Finance Member, admin, super-admin) use the Finance
 * screen. Every other staff member submits their own requests and bills
 * from Operations → My claims.
 */

type Fail = { success: false; error: string };
type Ok = { success: true };
type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID);
const optUuid = z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null);
const paise = z.number().int().positive().max(1_000_000_000_00);
const optPaise = z.number().int().nonnegative().max(1_000_000_000_00).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const NOT_FINANCE: Fail = { success: false, error: "Only finance members, admins and the super-admin can do this." };
const NOT_STAFF: Fail = { success: false, error: "Sign in as staff to continue." };

async function requireFinance(): Promise<{ userId: string; role: string } | null> {
  const caller = await getCallerRole();
  return caller && isFinanceRole(caller.role) ? caller : null;
}
async function requireStaff(): Promise<{ userId: string; role: string } | null> {
  const caller = await getCallerRole();
  return caller && isStaffRole(caller.role) ? caller : null;
}

type RpcResult = { result: string; [k: string]: unknown };
async function rpc(supabase: SupabaseServer, fn: string, args: Record<string, unknown>): Promise<RpcResult | null> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error || !data) {
    if (error) console.error(`${fn} failed:`, error.message);
    return null;
  }
  return data as RpcResult;
}

/** Who gets told about new requests and bills: Finance Members, else admins. */
async function financeRecipients(excludeId: string): Promise<string[]> {
  const admin = createAdminClient();
  const { data: fin } = await admin.from("profiles").select("id").contains("roles", ["finance"]);
  let ids = (fin ?? []).map((r) => r.id as string);
  if (!ids.length) {
    const { data: admins } = await admin.from("profiles").select("id").overlaps("roles", ["admin", "super_admin"]);
    ids = (admins ?? []).map((r) => r.id as string);
  }
  return ids.filter((id) => id !== excludeId);
}

function notifyLater(input: Parameters<typeof sendAlert>[0]) {
  after(() => sendAlert(input).then(() => undefined).catch((e) => console.error("finance alert failed:", e)));
}

// ===========================================================================
// Types returned to the screens.
// ===========================================================================

export type FinSettings = {
  approval_limit_paise: number;
  budget_locked_at: string | null;
  budget_locked_by_name: string | null;
  approval_note: string | null;
};
export type FinCategory = { id: string; code: string; name: string; committee_id: string | null; sort_order: number };
export type FinLine = {
  id: string;
  category_id: string;
  section: string | null;
  description: string;
  details: string | null;
  quantity: number | null;
  unit_label: string | null;
  unit_rate_paise: number | null;
  days: number | null;
  gst_rate: number | null;
  approved_paise: number;
  sort_order: number;
  // From fin_line_status:
  budget_paise: number;
  realloc_in_paise: number;
  realloc_out_paise: number;
  committed_paise: number;
  spent_paise: number;
  paid_paise: number;
  requested_paise: number;
  remaining_paise: number;
};
export type FinReallocation = {
  id: string;
  from_line_id: string;
  to_line_id: string;
  amount_paise: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_by_name: string | null;
  requested_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
};
export type ExpenseRow = {
  id: string;
  ref_no: number;
  status: ExpenseStatus;
  title: string;
  notes: string | null;
  category_id: string;
  category_name: string;
  line_id: string | null;
  line_label: string | null;
  committee_id: string | null;
  vendor_id: string | null;
  vendor_name: string | null;
  estimate_paise: number | null;
  amount_paise: number | null;
  gst_paise: number | null;
  bill_no: string | null;
  bill_date: string | null;
  paid_by: PaidBy;
  advance_id: string | null;
  payment_mode: string | null;
  payment_ref: string | null;
  paid_on: string | null;
  over_budget: boolean;
  submitted_by: string;
  submitted_by_name: string;
  created_at: string;
  updated_at: string;
  file_count: number;
  bill_count: number;
};
export type ExpenseFile = {
  id: string;
  kind: FileKind;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
};
export type ExpenseEvent = {
  id: number;
  from_status: string | null;
  to_status: string;
  note: string | null;
  actor_name: string | null;
  created_at: string;
};
export type PickLists = {
  categories: { id: string; name: string }[];
  lines: { id: string; category_id: string; section: string | null; description: string }[];
};

function lineLabel(l: { section: string | null; description: string } | null | undefined): string | null {
  if (!l) return null;
  return l.section && l.section !== l.description ? `${l.section} · ${l.description}` : l.description;
}

async function profileNames(supabase: SupabaseServer, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  const map = new Map<string, string>();
  if (!unique.length) return map;
  const { data } = await supabase.from("profiles").select("id, full_name, email").in("id", unique);
  for (const p of data ?? []) map.set(p.id, p.full_name || p.email || "Staff");
  return map;
}

// ===========================================================================
// Budget.
// ===========================================================================

export type BudgetData = {
  success: true;
  settings: FinSettings;
  categories: FinCategory[];
  lines: FinLine[];
  reallocations: FinReallocation[];
  committees: { id: string; name: string }[];
  callerRole: string;
};

async function loadSettings(supabase: SupabaseServer): Promise<FinSettings> {
  const { data } = await supabase
    .from("fin_settings")
    .select("approval_limit_paise, budget_locked_at, budget_locked_by, approval_note")
    .eq("id", 1)
    .single();
  const names = await profileNames(supabase, [data?.budget_locked_by]);
  return {
    approval_limit_paise: Number(data?.approval_limit_paise ?? 1000000),
    budget_locked_at: data?.budget_locked_at ?? null,
    budget_locked_by_name: data?.budget_locked_by ? names.get(data.budget_locked_by) ?? null : null,
    approval_note: data?.approval_note ?? null,
  };
}

async function loadLines(supabase: SupabaseServer): Promise<{ categories: FinCategory[]; lines: FinLine[] } | null> {
  const [cats, lines, status] = await Promise.all([
    supabase.from("fin_categories").select("id, code, name, committee_id, sort_order").order("sort_order"),
    supabase
      .from("fin_budget_lines")
      .select("id, category_id, section, description, details, quantity, unit_label, unit_rate_paise, days, gst_rate, approved_paise, sort_order")
      .order("sort_order"),
    supabase.from("fin_line_status").select("*"),
  ]);
  if (cats.error || lines.error || status.error) return null;
  const byLine = new Map((status.data ?? []).map((s) => [s.line_id as string, s]));
  const n = (v: unknown) => Number(v ?? 0);
  return {
    categories: (cats.data ?? []) as FinCategory[],
    lines: (lines.data ?? []).map((l) => {
      const s = byLine.get(l.id) ?? {};
      return {
        ...l,
        quantity: l.quantity === null ? null : Number(l.quantity),
        days: l.days === null ? null : Number(l.days),
        gst_rate: l.gst_rate === null ? null : Number(l.gst_rate),
        unit_rate_paise: l.unit_rate_paise === null ? null : Number(l.unit_rate_paise),
        approved_paise: n(l.approved_paise),
        budget_paise: n(s.budget_paise ?? l.approved_paise),
        realloc_in_paise: n(s.realloc_in_paise),
        realloc_out_paise: n(s.realloc_out_paise),
        committed_paise: n(s.committed_paise),
        spent_paise: n(s.spent_paise),
        paid_paise: n(s.paid_paise),
        requested_paise: n(s.requested_paise),
        remaining_paise: n(s.remaining_paise ?? l.approved_paise),
      } as FinLine;
    }),
  };
}

export async function getBudget(): Promise<BudgetData | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [settings, loaded, reallocs] = await Promise.all([
    loadSettings(supabase),
    loadLines(supabase),
    supabase
      .from("fin_reallocations")
      .select("id, from_line_id, to_line_id, amount_paise, reason, status, requested_by, requested_at, decided_by, decided_at, decision_note")
      .order("requested_at", { ascending: false }),
  ]);
  if (!loaded || reallocs.error) return { success: false, error: "Could not load the budget." };
  const names = await profileNames(supabase, (reallocs.data ?? []).flatMap((r) => [r.requested_by, r.decided_by]));
  // Committee names come from the service role: the committees table is
  // admin-only, and Finance Members only need the names.
  const { data: committees } = await createAdminClient().from("committees").select("id, name").order("sort_order");
  return {
    success: true,
    settings,
    categories: loaded.categories,
    lines: loaded.lines,
    reallocations: (reallocs.data ?? []).map((r) => ({
      ...r,
      amount_paise: Number(r.amount_paise),
      requested_by_name: r.requested_by ? names.get(r.requested_by) ?? null : null,
      decided_by_name: r.decided_by ? names.get(r.decided_by) ?? null : null,
    })) as FinReallocation[],
    committees: (committees ?? []) as { id: string; name: string }[],
    callerRole: caller.role,
  };
}

const lineSchema = z.object({
  id: optUuid,
  category_id: uuid,
  section: z.string().trim().max(80).optional().transform((v) => v || null),
  description: z.string().trim().min(2, "Describe the line (2–120 characters).").max(120),
  details: z.string().trim().max(1000).optional().transform((v) => v || null),
  quantity: z.number().positive().max(1e9).nullable(),
  unit_label: z.string().trim().max(30).optional().transform((v) => v || null),
  unit_rate_paise: optPaise,
  days: z.number().positive().max(365).nullable(),
  gst_rate: z.number().min(0).max(28).nullable(),
  approved_paise: z.number().int().nonnegative().max(1_000_000_000_00),
});

/** Admins edit the approved budget until the super-admin locks it. */
export async function saveBudgetLine(input: z.input<typeof lineSchema>): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || !["admin", "super_admin"].includes(caller.role)) return { success: false, error: "Only admins can edit the budget." };
  const parsed = lineSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the line's details." };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  const { data: settings } = await supabase.from("fin_settings").select("budget_locked_at").eq("id", 1).single();
  if (settings?.budget_locked_at) return { success: false, error: "The budget is locked. Use a reallocation instead." };

  const res = id
    ? await supabase.from("fin_budget_lines").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id).select("id")
    : await supabase
        .from("fin_budget_lines")
        .insert({ ...row, sort_order: 1000 })
        .select("id");
  if (res.error || !res.data?.length) return { success: false, error: "Could not save the line." };
  await logAuditEvent(supabase, id ? "finance.budget_line_updated" : "finance.budget_line_added", {
    targetType: "fin_budget_line",
    targetId: res.data[0].id,
    targetLabel: row.description,
    metadata: { approved: formatINR(row.approved_paise) },
  });
  revalidateDashboard();
  return { success: true };
}

export async function deleteBudgetLine(id: string): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || !["admin", "super_admin"].includes(caller.role)) return { success: false, error: "Only admins can edit the budget." };
  if (!uuid.safeParse(id).success) return { success: false, error: "That line doesn't exist." };
  const supabase = await createClient();
  const { data: used } = await supabase.from("fin_expenses").select("id").eq("line_id", id).limit(1);
  if (used?.length) return { success: false, error: "Bills or requests already use this line, so it can't be removed." };
  const { data, error } = await supabase.from("fin_budget_lines").delete().eq("id", id).select("description");
  if (error || !data?.length) return { success: false, error: "Could not remove the line (the budget may be locked)." };
  await logAuditEvent(supabase, "finance.budget_line_removed", { targetType: "fin_budget_line", targetId: id, targetLabel: data[0].description });
  revalidateDashboard();
  return { success: true };
}

export async function setCategoryCommittee(categoryId: string, committeeId: string | null): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || !["admin", "super_admin"].includes(caller.role)) return { success: false, error: "Only admins can change this." };
  if (!uuid.safeParse(categoryId).success || (committeeId && !uuid.safeParse(committeeId).success)) {
    return { success: false, error: "Choose a committee from the list." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_categories")
    .update({ committee_id: committeeId })
    .eq("id", categoryId)
    .select("name");
  if (error || !data?.length) return { success: false, error: "Could not save." };
  await logAuditEvent(supabase, "finance.category_committee_set", { targetType: "fin_category", targetId: categoryId, targetLabel: data[0].name });
  revalidateDashboard();
  return { success: true };
}

export async function setBudgetLock(lock: boolean, note: string): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || caller.role !== "super_admin") return { success: false, error: "Only the super-admin can lock or unlock the budget." };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_set_budget_lock", { p_lock: lock, p_note: note.slice(0, 300) });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };
  await logAuditEvent(supabase, lock ? "finance.budget_locked" : "finance.budget_unlocked", { targetType: "fin_settings", metadata: { note } });
  revalidateDashboard();
  return { success: true };
}

export async function setApprovalLimit(limitPaise: number): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || caller.role !== "super_admin") return { success: false, error: "Only the super-admin can change the approval limit." };
  if (!Number.isSafeInteger(limitPaise) || limitPaise < 0) return { success: false, error: "Enter a valid amount." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_settings")
    .update({ approval_limit_paise: limitPaise, updated_at: new Date().toISOString() })
    .eq("id", 1)
    .select("id");
  if (error || !data?.length) return { success: false, error: "Could not save the limit." };
  await logAuditEvent(supabase, "finance.approval_limit_set", { targetType: "fin_settings", metadata: { limit: formatINR(limitPaise) } });
  revalidateDashboard();
  return { success: true };
}

export async function requestReallocation(input: { fromLineId: string; toLineId: string; amountPaise: number; reason: string }): Promise<Ok | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  if (!uuid.safeParse(input.fromLineId).success || !uuid.safeParse(input.toLineId).success) {
    return { success: false, error: "Choose both lines." };
  }
  if (!paise.safeParse(input.amountPaise).success) return { success: false, error: finMessage("need_amount") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_request_reallocation", {
    p_from: input.fromLineId,
    p_to: input.toLineId,
    p_amount: input.amountPaise,
    p_reason: input.reason,
  });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };
  await logAuditEvent(supabase, "finance.reallocation_requested", {
    targetType: "fin_reallocation",
    targetId: res.id as string,
    metadata: { amount: formatINR(input.amountPaise), reason: input.reason },
  });
  if (caller.role !== "super_admin") {
    const { data: supers } = await createAdminClient().from("profiles").select("id").contains("roles", ["super_admin"]);
    notifyLater({
      kind: "system",
      title: `Budget reallocation to approve: ${formatINR(input.amountPaise)}`,
      body: input.reason.slice(0, 200),
      url: "/dashboard/finance/approvals",
      profileIds: (supers ?? []).map((s) => s.id),
      sentBy: caller.userId,
    });
  }
  revalidateDashboard();
  return { success: true };
}

export async function decideReallocation(id: string, approve: boolean, note: string): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || caller.role !== "super_admin") return { success: false, error: "Only the super-admin approves reallocations." };
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_decide_reallocation", { p_id: id, p_approve: approve, p_note: note });
  if (!res || res.result !== "ok") {
    const extra = res?.result === "insufficient" ? ` It has ${formatINR(Number(res.remaining_paise))} left.` : "";
    return { success: false, error: finMessage(res?.result) + extra };
  }
  await logAuditEvent(supabase, approve ? "finance.reallocation_approved" : "finance.reallocation_rejected", {
    targetType: "fin_reallocation",
    targetId: id,
    metadata: { note },
  });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Overview.
// ===========================================================================

export type FinanceOverview = {
  success: true;
  settings: FinSettings;
  categories: (FinCategory & {
    budget_paise: number;
    committed_paise: number;
    spent_paise: number;
    remaining_paise: number;
    requested_paise: number;
  })[];
  totals: {
    approved_paise: number;
    budget_paise: number;
    committed_paise: number;
    spent_paise: number;
    paid_paise: number;
    remaining_paise: number;
    requested_paise: number;
    funds_committed_paise: number;
    funds_received_paise: number;
    cash_out_paise: number;
    reimbursements_owed_paise: number;
    vendor_payable_paise: number;
  };
  todo: {
    to_approve: number;
    to_verify: number;
    to_pay: number;
    missing_bills: number;
    open_advances: number;
    pending_reallocations: number;
    over_budget_lines: number;
  };
  hotLines: (FinLine & { category_name: string })[];
  recent: ExpenseRow[];
};

export async function getFinanceOverview(): Promise<FinanceOverview | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [settings, loaded, expenses, funders, receipts, advances, reallocs] = await Promise.all([
    loadSettings(supabase),
    loadLines(supabase),
    loadExpenses(supabase, { limit: 1000 }),
    supabase.from("fin_funders").select("committed_paise"),
    supabase.from("fin_fund_receipts").select("amount_paise"),
    supabase.from("fin_advances").select("id, amount_paise, returned_paise, settled_at"),
    supabase.from("fin_reallocations").select("id").eq("status", "pending"),
  ]);
  if (!loaded || !expenses) return { success: false, error: "Could not load the finance overview." };

  const sum = (rows: { [k: string]: unknown }[] | null, key: string) => (rows ?? []).reduce((a, r) => a + Number(r[key] ?? 0), 0);
  const categories = loaded.categories.map((c) => {
    const ls = loaded.lines.filter((l) => l.category_id === c.id);
    return {
      ...c,
      budget_paise: ls.reduce((a, l) => a + l.budget_paise, 0),
      committed_paise: ls.reduce((a, l) => a + l.committed_paise, 0),
      spent_paise: ls.reduce((a, l) => a + l.spent_paise, 0),
      remaining_paise: ls.reduce((a, l) => a + l.remaining_paise, 0),
      requested_paise: ls.reduce((a, l) => a + l.requested_paise, 0),
    };
  });

  // Cash still out with people: advances minus what their verified bills
  // account for, minus cash handed back.
  const advSpent = new Map<string, number>();
  for (const e of expenses) {
    if (e.advance_id && (e.status === "verified" || e.status === "paid")) {
      advSpent.set(e.advance_id, (advSpent.get(e.advance_id) ?? 0) + (e.amount_paise ?? 0));
    }
  }
  const openAdvances = (advances.data ?? []).filter((a) => !a.settled_at);
  const cashOut = openAdvances.reduce(
    (a, adv) => a + Number(adv.amount_paise) - Number(adv.returned_paise) - (advSpent.get(adv.id) ?? 0),
    0,
  );

  const verified = expenses.filter((e) => e.status === "verified");
  const categoryName = new Map(loaded.categories.map((c) => [c.id, c.name]));
  const hotLines = loaded.lines
    .filter((l) => l.committed_paise + l.spent_paise > 0 && (l.remaining_paise < 0 || (l.committed_paise + l.spent_paise) / Math.max(1, l.budget_paise) >= 0.8))
    .sort((a, b) => a.remaining_paise - b.remaining_paise)
    .slice(0, 8)
    .map((l) => ({ ...l, category_name: categoryName.get(l.category_id) ?? "" }));

  return {
    success: true,
    settings,
    categories,
    totals: {
      approved_paise: loaded.lines.reduce((a, l) => a + l.approved_paise, 0),
      budget_paise: loaded.lines.reduce((a, l) => a + l.budget_paise, 0),
      committed_paise: loaded.lines.reduce((a, l) => a + l.committed_paise, 0),
      spent_paise: loaded.lines.reduce((a, l) => a + l.spent_paise, 0),
      paid_paise: loaded.lines.reduce((a, l) => a + l.paid_paise, 0),
      remaining_paise: loaded.lines.reduce((a, l) => a + l.remaining_paise, 0),
      requested_paise: loaded.lines.reduce((a, l) => a + l.requested_paise, 0),
      funds_committed_paise: sum(funders.data, "committed_paise"),
      funds_received_paise: sum(receipts.data, "amount_paise"),
      cash_out_paise: cashOut,
      reimbursements_owed_paise: verified.filter((e) => e.paid_by === "self").reduce((a, e) => a + (e.amount_paise ?? 0), 0),
      vendor_payable_paise: verified.filter((e) => e.paid_by === "org").reduce((a, e) => a + (e.amount_paise ?? 0), 0),
    },
    todo: {
      to_approve: expenses.filter((e) => e.status === "requested").length,
      to_verify: expenses.filter((e) => e.status === "submitted").length,
      to_pay: verified.length,
      missing_bills: expenses.filter((e) => ["submitted", "verified", "paid"].includes(e.status) && e.bill_count === 0).length,
      open_advances: openAdvances.length,
      pending_reallocations: reallocs.data?.length ?? 0,
      over_budget_lines: loaded.lines.filter((l) => l.remaining_paise < 0).length,
    },
    hotLines,
    recent: expenses.slice(0, 8),
  };
}

// ===========================================================================
// Expenses (requests and bills).
// ===========================================================================

async function loadExpenses(
  supabase: SupabaseServer,
  opts: { limit?: number; statuses?: ExpenseStatus[]; ids?: string[] } = {},
): Promise<ExpenseRow[] | null> {
  let q = supabase
    .from("fin_expenses")
    .select(
      "id, ref_no, status, title, notes, category_id, line_id, committee_id, vendor_id, vendor_name, estimate_paise, amount_paise, gst_paise, bill_no, bill_date, paid_by, advance_id, payment_mode, payment_ref, paid_on, over_budget, submitted_by, created_at, updated_at, fin_categories(name), fin_budget_lines(section, description), fin_files(kind)",
    )
    .order("created_at", { ascending: false })
    .limit(opts.limit ?? 500);
  if (opts.statuses?.length) q = q.in("status", opts.statuses);
  if (opts.ids?.length) q = q.in("id", opts.ids);
  const { data, error } = await q;
  if (error) {
    console.error("loadExpenses:", error.message);
    return null;
  }
  const names = await profileNames(supabase, (data ?? []).map((e) => e.submitted_by));
  const one = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;
  return (data ?? []).map((e) => {
    const files = (e.fin_files ?? []) as { kind: string }[];
    return {
      id: e.id,
      ref_no: Number(e.ref_no),
      status: e.status,
      title: e.title,
      notes: e.notes,
      category_id: e.category_id,
      category_name: one<{ name: string }>(e.fin_categories)?.name ?? "",
      line_id: e.line_id,
      line_label: lineLabel(one<{ section: string | null; description: string }>(e.fin_budget_lines)),
      committee_id: e.committee_id,
      vendor_id: e.vendor_id,
      vendor_name: e.vendor_name,
      estimate_paise: e.estimate_paise === null ? null : Number(e.estimate_paise),
      amount_paise: e.amount_paise === null ? null : Number(e.amount_paise),
      gst_paise: e.gst_paise === null ? null : Number(e.gst_paise),
      bill_no: e.bill_no,
      bill_date: e.bill_date,
      paid_by: e.paid_by,
      advance_id: e.advance_id,
      payment_mode: e.payment_mode,
      payment_ref: e.payment_ref,
      paid_on: e.paid_on,
      over_budget: e.over_budget,
      submitted_by: e.submitted_by,
      submitted_by_name: names.get(e.submitted_by) ?? "Staff",
      created_at: e.created_at,
      updated_at: e.updated_at,
      file_count: files.length,
      bill_count: files.filter((f) => f.kind === "bill").length,
    } as ExpenseRow;
  });
}

export async function listExpenses(): Promise<({ success: true; expenses: ExpenseRow[] } & PickLists) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [expenses, picks] = await Promise.all([loadExpenses(supabase, { limit: 2000 }), loadPickLists(supabase)]);
  if (!expenses) return { success: false, error: "Could not load bills and requests." };
  return { success: true, expenses, ...picks };
}

async function loadPickLists(supabase: SupabaseServer): Promise<PickLists> {
  const [cats, lines] = await Promise.all([
    supabase.from("fin_categories").select("id, name").order("sort_order"),
    supabase.from("fin_budget_lines").select("id, category_id, section, description").order("sort_order"),
  ]);
  return { categories: cats.data ?? [], lines: lines.data ?? [] };
}

export type ApprovalsData = {
  success: true;
  callerId: string;
  callerRole: string;
  approvalLimitPaise: number;
  requests: ExpenseRow[];
  bills: ExpenseRow[];
  reallocations: (FinReallocation & { from_label: string; to_label: string; from_remaining_paise: number })[];
  lines: Pick<FinLine, "id" | "category_id" | "section" | "description" | "budget_paise" | "remaining_paise">[];
};

export async function getApprovals(): Promise<ApprovalsData | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [settings, expenses, loaded, reallocs] = await Promise.all([
    loadSettings(supabase),
    loadExpenses(supabase, { statuses: ["requested", "submitted"] }),
    loadLines(supabase),
    supabase
      .from("fin_reallocations")
      .select("id, from_line_id, to_line_id, amount_paise, reason, status, requested_by, requested_at, decided_by, decided_at, decision_note")
      .eq("status", "pending")
      .order("requested_at"),
  ]);
  if (!expenses || !loaded) return { success: false, error: "Could not load approvals." };
  const lineById = new Map(loaded.lines.map((l) => [l.id, l]));
  const names = await profileNames(supabase, (reallocs.data ?? []).map((r) => r.requested_by));
  const oldestFirst = (a: ExpenseRow, b: ExpenseRow) => a.created_at.localeCompare(b.created_at);
  return {
    success: true,
    callerId: caller.userId,
    callerRole: caller.role,
    approvalLimitPaise: settings.approval_limit_paise,
    requests: expenses.filter((e) => e.status === "requested").sort(oldestFirst),
    bills: expenses.filter((e) => e.status === "submitted").sort(oldestFirst),
    reallocations: (reallocs.data ?? []).map((r) => ({
      ...r,
      amount_paise: Number(r.amount_paise),
      requested_by_name: r.requested_by ? names.get(r.requested_by) ?? null : null,
      decided_by_name: null,
      from_label: lineLabel(lineById.get(r.from_line_id)) ?? "",
      to_label: lineLabel(lineById.get(r.to_line_id)) ?? "",
      from_remaining_paise: lineById.get(r.from_line_id)?.remaining_paise ?? 0,
    })) as ApprovalsData["reallocations"],
    lines: loaded.lines.map(({ id, category_id, section, description, budget_paise, remaining_paise }) => ({
      id,
      category_id,
      section,
      description,
      budget_paise,
      remaining_paise,
    })),
  };
}

export type ExpenseDetail = {
  success: true;
  expense: ExpenseRow;
  files: ExpenseFile[];
  events: ExpenseEvent[];
  line: FinLine | null;
  isFinance: boolean;
  callerId: string;
  callerRole: string;
  approvalLimitPaise: number | null;
  picks: PickLists;
  vendors: { id: string; name: string }[];
  advances: { id: string; ref_no: number; purpose: string; balance_paise: number }[];
  duplicates: { file_id: string; refs: number[] }[];
};

/** One request or bill, for finance or for the person who submitted it. */
export async function getExpense(id: string): Promise<ExpenseDetail | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const isFinance = isFinanceRole(caller.role);

  // RLS: finance sees every expense, anyone else only their own.
  const rows = await loadExpenses(supabase, { ids: [id], limit: 1 });
  const expense = rows?.[0];
  if (!expense) return { success: false, error: finMessage("not_found") };

  const [files, events] = await Promise.all([
    supabase
      .from("fin_files")
      .select("id, kind, file_name, mime_type, size_bytes, uploaded_by, created_at, sha256")
      .eq("expense_id", id)
      .order("created_at"),
    supabase.from("fin_expense_events").select("id, from_status, to_status, note, actor_id, created_at").eq("expense_id", id).order("created_at"),
  ]);
  const names = await profileNames(supabase, [
    ...(files.data ?? []).map((f) => f.uploaded_by),
    ...(events.data ?? []).map((e) => e.actor_id),
  ]);

  let line: FinLine | null = null;
  let approvalLimitPaise: number | null = null;
  let vendors: { id: string; name: string }[] = [];
  let duplicates: ExpenseDetail["duplicates"] = [];
  if (isFinance) {
    const [loaded, settings, vendorRows] = await Promise.all([
      loadLines(supabase),
      loadSettings(supabase),
      supabase.from("fin_vendors").select("id, name").order("name"),
    ]);
    line = loaded?.lines.find((l) => l.id === expense.line_id) ?? null;
    approvalLimitPaise = settings.approval_limit_paise;
    vendors = vendorRows.data ?? [];
    // Same file (by SHA-256) on another live expense: likely a duplicate claim.
    const hashes = (files.data ?? []).map((f) => f.sha256).filter(Boolean) as string[];
    if (hashes.length) {
      const { data: same } = await supabase
        .from("fin_files")
        .select("sha256, fin_expenses!inner(id, ref_no, status)")
        .in("sha256", hashes)
        .neq("expense_id", id);
      duplicates = (files.data ?? [])
        .map((f) => ({
          file_id: f.id,
          refs: (same ?? [])
            .filter((s) => s.sha256 === f.sha256)
            .map((s) => (Array.isArray(s.fin_expenses) ? s.fin_expenses[0] : s.fin_expenses) as { ref_no: number; status: string })
            .filter((e) => e && !["rejected", "cancelled"].includes(e.status))
            .map((e) => Number(e.ref_no)),
        }))
        .filter((d) => d.refs.length);
    }
  }

  // The submitter's open advances, to pay a bill from.
  const advances = await loadOpenAdvances(supabase, expense.submitted_by, isFinance, caller.userId);

  return {
    success: true,
    expense,
    files: (files.data ?? []).map((f) => ({
      id: f.id,
      kind: f.kind,
      file_name: f.file_name,
      mime_type: f.mime_type,
      size_bytes: f.size_bytes === null ? null : Number(f.size_bytes),
      uploaded_by: f.uploaded_by,
      uploaded_by_name: f.uploaded_by ? names.get(f.uploaded_by) ?? null : null,
      created_at: f.created_at,
    })),
    events: (events.data ?? []).map((e) => ({
      id: Number(e.id),
      from_status: e.from_status,
      to_status: e.to_status,
      note: e.note,
      actor_name: e.actor_id ? names.get(e.actor_id) ?? null : null,
      created_at: e.created_at,
    })),
    line,
    isFinance,
    callerId: caller.userId,
    callerRole: caller.role,
    approvalLimitPaise,
    picks: await loadPickListsFor(supabase, isFinance),
    vendors,
    advances,
    duplicates,
  };
}

async function loadPickListsFor(supabase: SupabaseServer, isFinance: boolean): Promise<PickLists> {
  if (isFinance) return loadPickLists(supabase);
  const { data } = await supabase.rpc("my_fin_overview");
  const d = (data ?? {}) as Partial<PickLists>;
  return { categories: d.categories ?? [], lines: d.lines ?? [] };
}

/** Open advances a bill can be paid from: the submitter's own. */
async function loadOpenAdvances(supabase: SupabaseServer, holderId: string, isFinance: boolean, callerId: string) {
  if (!isFinance) {
    if (holderId !== callerId) return [];
    const { data } = await supabase.rpc("my_fin_overview");
    return ((data as { advances?: MyAdvance[] } | null)?.advances ?? [])
      .filter((a) => !a.settled_at)
      .map((a) => ({
        id: a.id,
        ref_no: Number(a.ref_no),
        purpose: a.purpose,
        balance_paise: Number(a.amount_paise) - Number(a.returned_paise) - Number(a.spent_paise),
      }));
  }
  const { data: rows } = await supabase
    .from("fin_advances")
    .select("id, ref_no, purpose, amount_paise, returned_paise")
    .eq("holder_id", holderId)
    .is("settled_at", null);
  if (!rows?.length) return [];
  const { data: spent } = await supabase
    .from("fin_expenses")
    .select("advance_id, amount_paise")
    .in("advance_id", rows.map((r) => r.id))
    .in("status", ["verified", "paid"]);
  return rows.map((r) => ({
    id: r.id,
    ref_no: Number(r.ref_no),
    purpose: r.purpose,
    balance_paise:
      Number(r.amount_paise) -
      Number(r.returned_paise) -
      (spent ?? []).filter((x) => x.advance_id === r.id).reduce((a, x) => a + Number(x.amount_paise), 0),
  }));
}

const expenseSchema = z.object({
  mode: z.enum(["request", "bill"]).optional(),
  title: z.string().trim().min(3, "Describe it in 3–120 characters.").max(120),
  notes: z.string().trim().max(1000).optional().default(""),
  category_id: uuid,
  line_id: optUuid,
  committee_id: optUuid,
  vendor_id: optUuid,
  vendor_name: z.string().trim().max(120).optional().default(""),
  estimate_paise: optPaise,
  amount_paise: optPaise,
  gst_paise: optPaise,
  bill_no: z.string().trim().max(60).optional().default(""),
  bill_date: z.union([isoDate, z.literal(""), z.null()]).optional().transform((v) => v || null),
  paid_by: z.enum(["org", "self", "advance"]).default("self"),
  advance_id: optUuid,
});
export type ExpenseInput = z.input<typeof expenseSchema>;

/** Create a request or a bill (id null), or edit one. */
export async function saveExpense(id: string | null, input: ExpenseInput): Promise<({ success: true; id: string }) | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (id && !uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const parsed = expenseSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  if (!id && !v.mode) return { success: false, error: "Choose request or bill." };

  const supabase = await createClient();
  let previousStatus: string | null = null;
  if (id) {
    const { data: before } = await supabase.from("fin_expenses").select("status").eq("id", id).maybeSingle();
    previousStatus = before?.status ?? null;
  }
  const res = await rpc(supabase, "fin_save_expense", {
    p_id: id,
    p: {
      ...v,
      estimate_paise: v.estimate_paise ?? null,
      amount_paise: v.amount_paise ?? null,
      gst_paise: v.gst_paise ?? null,
    },
  });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };
  const newId = res.id as string;
  const status = res.status as ExpenseStatus;

  await logAuditEvent(supabase, id ? "finance.expense_edited" : status === "requested" ? "finance.request_created" : "finance.bill_submitted", {
    targetType: "fin_expense",
    targetId: newId,
    targetLabel: v.title,
    metadata: { amount: formatINR(v.amount_paise ?? v.estimate_paise ?? 0), status },
  });

  // Tell finance about new work: a new request or bill, or a resubmission.
  if (!id || previousStatus === "needs_changes") {
    const { data: row } = await supabase.from("fin_expenses").select("ref_no").eq("id", newId).single();
    const recipients = await financeRecipients(caller.userId);
    if (recipients.length) {
      notifyLater({
        kind: "system",
        title:
          status === "requested"
            ? `Spend request to approve: ${formatINR(v.estimate_paise ?? 0)}`
            : `Bill to verify: ${formatINR(v.amount_paise ?? 0)}`,
        body: `${row ? expenseRef(row.ref_no) + " · " : ""}${v.title}`,
        url: `/dashboard/finance/bills/${newId}`,
        profileIds: recipients,
        sentBy: caller.userId,
      });
    }
  }
  revalidateDashboard();
  return { success: true, id: newId };
}

const billSchema = z.object({
  amount_paise: paise,
  gst_paise: optPaise,
  bill_no: z.string().trim().max(60).optional().default(""),
  bill_date: z.union([isoDate, z.literal(""), z.null()]).optional().transform((v) => v || null),
  vendor_name: z.string().trim().max(120).optional().default(""),
  vendor_id: optUuid,
  paid_by: z.enum(["org", "self", "advance"]).default("self"),
  advance_id: optUuid,
});

/** Add the bill to an approved request. */
export async function submitBill(id: string, input: z.input<typeof billSchema>): Promise<Ok | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const parsed = billSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? finMessage("need_amount") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_submit_bill", { p_id: id, p: { ...parsed.data, gst_paise: parsed.data.gst_paise ?? null } });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };
  const { data: row } = await supabase.from("fin_expenses").select("ref_no, title").eq("id", id).single();
  await logAuditEvent(supabase, "finance.bill_submitted", {
    targetType: "fin_expense",
    targetId: id,
    targetLabel: row?.title ?? null,
    metadata: { amount: formatINR(parsed.data.amount_paise) },
  });
  notifyLater({
    kind: "system",
    title: `Bill to verify: ${formatINR(parsed.data.amount_paise)}`,
    body: row ? `${expenseRef(row.ref_no)} · ${row.title}` : undefined,
    url: `/dashboard/finance/bills/${id}`,
    profileIds: await financeRecipients(caller.userId),
    sentBy: caller.userId,
  });
  revalidateDashboard();
  return { success: true };
}

export type DecideResult =
  | { success: true; status: ExpenseStatus }
  | { success: false; error: string; needsSuperAdmin?: { overLimit: boolean; overBudget: boolean; remainingPaise: number } };

export async function decideExpense(id: string, decision: "approve" | "return" | "reject", note: string): Promise<DecideResult> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  if (!["approve", "return", "reject"].includes(decision)) return { success: false, error: finMessage("bad_decision") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_decide", { p_id: id, p_decision: decision, p_note: note.slice(0, 500) });
  if (!res) return { success: false, error: finMessage(null) };
  if (res.result === "needs_super_admin") {
    const overLimit = Boolean(res.over_limit);
    const overBudget = Boolean(res.over_budget);
    const remaining = Number(res.remaining_paise ?? 0);
    const why = [
      overLimit ? "it's above the approval limit" : null,
      overBudget ? `the line has only ${formatINR(remaining)} left` : null,
    ]
      .filter(Boolean)
      .join(" and ");
    // Let the super-admin know there is something waiting for them.
    const { data: supers } = await createAdminClient().from("profiles").select("id").contains("roles", ["super_admin"]);
    const { data: row } = await supabase.from("fin_expenses").select("ref_no, title").eq("id", id).single();
    notifyLater({
      kind: "system",
      title: "Needs your approval (finance)",
      body: row ? `${expenseRef(row.ref_no)} · ${row.title} · ${why}` : why,
      url: `/dashboard/finance/bills/${id}`,
      profileIds: (supers ?? []).map((s) => s.id).filter((s) => s !== caller.userId),
      sentBy: caller.userId,
    });
    return {
      success: false,
      error: `Only the super-admin can approve this: ${why}. They've been notified.`,
      needsSuperAdmin: { overLimit, overBudget, remainingPaise: remaining },
    };
  }
  if (res.result !== "ok") return { success: false, error: finMessage(res.result) };

  const status = res.status as ExpenseStatus;
  const { data: row } = await supabase.from("fin_expenses").select("ref_no, title, submitted_by, amount_paise, estimate_paise").eq("id", id).single();
  await logAuditEvent(supabase, `finance.expense_${decision === "approve" ? (status === "approved" ? "approved" : "verified") : decision === "return" ? "returned" : "rejected"}`, {
    targetType: "fin_expense",
    targetId: id,
    targetLabel: row?.title ?? null,
    metadata: { note, status, over_budget: Boolean(res.over_budget) },
  });
  if (row && row.submitted_by !== caller.userId) {
    const words: Record<string, string> = {
      approved: "Approved: go ahead and buy",
      verified: "Bill accepted",
      paid: "Bill accepted (from your advance)",
      needs_changes: "Needs changes",
      rejected: "Not approved",
    };
    notifyLater({
      kind: "system",
      title: `${words[status] ?? status}: ${row.title}`,
      body: `${expenseRef(row.ref_no)}${note ? ` · ${note}` : ""}`,
      url: "/dashboard/ops/claims",
      profileIds: [row.submitted_by],
      sentBy: caller.userId,
    });
  }
  revalidateDashboard();
  return { success: true, status };
}

export async function markPaid(input: { ids: string[]; mode: string; reference: string; paidOn: string }): Promise<({ success: true; count: number }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  if (!input.ids.length || input.ids.length > 200 || !input.ids.every((i) => uuid.safeParse(i).success)) {
    return { success: false, error: finMessage("none") };
  }
  if (!(PAYMENT_MODES as readonly string[]).includes(input.mode)) return { success: false, error: finMessage("bad_mode") };
  if (!isoDate.safeParse(input.paidOn).success) return { success: false, error: finMessage("bad_date") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_mark_paid", {
    p_ids: input.ids,
    p_mode: input.mode,
    p_ref: input.reference,
    p_paid_on: input.paidOn,
  });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };

  const { data: rows } = await supabase.from("fin_expenses").select("id, ref_no, title, amount_paise, paid_by, submitted_by").in("id", input.ids);
  await logAuditEvent(supabase, "finance.marked_paid", {
    targetType: "fin_expense",
    targetLabel: (rows ?? []).map((r) => expenseRef(r.ref_no)).join(", "),
    metadata: { mode: input.mode, reference: input.reference, count: input.ids.length },
  });
  // Tell each person who's being reimbursed.
  const owed = new Map<string, number>();
  for (const r of rows ?? []) {
    if (r.paid_by === "self") owed.set(r.submitted_by, (owed.get(r.submitted_by) ?? 0) + Number(r.amount_paise));
  }
  for (const [profileId, amount] of owed) {
    notifyLater({
      kind: "system",
      title: `Reimbursed: ${formatINR(amount)}`,
      body: input.reference ? `Reference ${input.reference}` : "Paid in cash",
      url: "/dashboard/ops/claims",
      profileIds: [profileId],
      sentBy: caller.userId,
    });
  }
  revalidateDashboard();
  return { success: true, count: Number(res.count ?? input.ids.length) };
}

export async function cancelExpense(id: string, note: string): Promise<Ok | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_cancel_expense", { p_id: id, p_note: note.slice(0, 500) });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };
  await logAuditEvent(supabase, "finance.expense_cancelled", { targetType: "fin_expense", targetId: id, metadata: { note } });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Files: bills, payment proofs, quotes, acknowledgements.
// ===========================================================================

/**
 * A one-time upload link into the caller's own folder of the private
 * finance-files bucket. The browser uploads straight to Storage, which
 * records the caller as the owner; attachFinanceFile() then checks that.
 */
export async function createFinanceUploadUrl(
  fileName: string,
  mimeType: string,
  size: number,
): Promise<{ success: true; path: string; token: string } | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (!fileName || fileName.length > 200) return { success: false, error: "Rename the file to under 200 characters." };
  if (!FINANCE_FILE_TYPES.includes(mimeType)) return { success: false, error: "Upload a PDF or a photo (JPG, PNG, WEBP, HEIC)." };
  if (!(size > 0 && size <= FINANCE_FILE_MAX_BYTES)) return { success: false, error: "Files can be up to 15 MB." };
  const supabase = await createClient();
  const path = buildUploadPath(caller.userId, fileName);
  const { data, error } = await supabase.storage.from("finance-files").createSignedUploadUrl(path);
  if (error || !data) return { success: false, error: "Upload failed. Try again." };
  return { success: true, path: data.path, token: data.token };
}

const attachSchema = z.object({
  target: z.enum(["expense", "fund_receipt", "advance"]),
  targetId: uuid,
  kind: z.enum(FILE_KINDS),
  path: z.string().min(3).max(400),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().max(100),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});

export async function attachFinanceFile(input: z.input<typeof attachSchema>): Promise<({ success: true; duplicates: number[] }) | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const parsed = attachSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Upload the file again." };
  const v = parsed.data;
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_add_file", {
    p_target: v.target,
    p_target_id: v.targetId,
    p_kind: v.kind,
    p_path: v.path,
    p_name: v.fileName,
    p_mime: v.mimeType,
    p_size: v.size,
    p_sha256: v.sha256,
  });
  if (!res || res.result !== "ok") {
    // Don't leave an unattached upload behind.
    await createAdminClient().storage.from("finance-files").remove([v.path]);
    return { success: false, error: finMessage(res?.result) };
  }
  await logAuditEvent(supabase, "finance.file_added", {
    targetType: v.target === "expense" ? "fin_expense" : v.target === "advance" ? "fin_advance" : "fin_fund_receipt",
    targetId: v.targetId,
    targetLabel: v.fileName,
    metadata: { kind: v.kind },
  });
  revalidateDashboard();
  return { success: true, duplicates: ((res.duplicates as number[]) ?? []).map(Number) };
}

export async function removeFinanceFile(fileId: string): Promise<Ok | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(fileId).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_remove_file", { p_file_id: fileId });
  if (!res || res.result !== "ok") return { success: false, error: finMessage(res?.result) };
  await createAdminClient().storage.from("finance-files").remove([res.path as string]);
  await logAuditEvent(supabase, "finance.file_removed", { targetType: "fin_file", targetId: fileId });
  revalidateDashboard();
  return { success: true };
}

/** A 5-minute link to view a file the caller is allowed to see. */
export async function getFinanceFileUrl(fileId: string): Promise<({ success: true; url: string }) | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(fileId).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  // RLS decides visibility: finance, or the expense's own submitter.
  const { data: file } = await supabase.from("fin_files").select("storage_path").eq("id", fileId).maybeSingle();
  if (!file) return { success: false, error: finMessage("not_found") };
  const { data, error } = await createAdminClient().storage.from("finance-files").createSignedUrl(file.storage_path, 60 * 5);
  if (error || !data) return { success: false, error: "Could not open the file." };
  return { success: true, url: data.signedUrl };
}

/** Files of fund receipts and advances (finance only). */
export async function listAttachedFiles(target: "fund_receipt" | "advance", targetId: string): Promise<({ success: true; files: ExpenseFile[] }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  if (!uuid.safeParse(targetId).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const { data } = await supabase
    .from("fin_files")
    .select("id, kind, file_name, mime_type, size_bytes, uploaded_by, created_at")
    .eq(target === "advance" ? "advance_id" : "fund_receipt_id", targetId)
    .order("created_at");
  return {
    success: true,
    files: (data ?? []).map((f) => ({ ...f, size_bytes: f.size_bytes === null ? null : Number(f.size_bytes), uploaded_by_name: null })) as ExpenseFile[],
  };
}

// ===========================================================================
// Payments.
// ===========================================================================

export async function getPayables(): Promise<({ success: true; callerId: string; payables: ExpenseRow[]; recentlyPaid: ExpenseRow[] }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [payables, paid] = await Promise.all([
    loadExpenses(supabase, { statuses: ["verified"] }),
    loadExpenses(supabase, { statuses: ["paid"], limit: 50 }),
  ]);
  if (!payables || !paid) return { success: false, error: "Could not load payments." };
  return { success: true, callerId: caller.userId, payables, recentlyPaid: paid };
}

// ===========================================================================
// Cash advances.
// ===========================================================================

export type AdvanceRow = {
  id: string;
  ref_no: number;
  holder_id: string;
  holder_name: string;
  amount_paise: number;
  purpose: string;
  given_on: string;
  mode: string;
  reference: string | null;
  returned_paise: number;
  settled_at: string | null;
  spent_paise: number;
  pending_paise: number;
  open_bills: number;
  balance_paise: number;
};

export async function getAdvances(): Promise<({ success: true; callerId: string; advances: AdvanceRow[]; staff: { id: string; name: string; role: string }[] }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [{ data: rows, error }, { data: staff }] = await Promise.all([
    supabase
      .from("fin_advances")
      .select("id, ref_no, holder_id, amount_paise, purpose, given_on, mode, reference, returned_paise, settled_at")
      .order("given_on", { ascending: false }),
    supabase.from("profiles").select("id, full_name, email, role").overlaps("roles", ["volunteer", "judge", "admin", "super_admin", "finance"]).order("full_name"),
  ]);
  if (error) return { success: false, error: "Could not load advances." };
  const ids = (rows ?? []).map((r) => r.id);
  const { data: bills } = ids.length
    ? await supabase.from("fin_expenses").select("advance_id, amount_paise, status").in("advance_id", ids)
    : { data: [] as { advance_id: string; amount_paise: number | null; status: string }[] };
  const names = new Map((staff ?? []).map((s) => [s.id, s.full_name || s.email]));
  return {
    success: true,
    callerId: caller.userId,
    staff: (staff ?? []).map((s) => ({ id: s.id, name: s.full_name || s.email, role: s.role })),
    advances: (rows ?? []).map((r) => {
      const mine = (bills ?? []).filter((b) => b.advance_id === r.id);
      const spent = mine.filter((b) => ["verified", "paid"].includes(b.status)).reduce((a, b) => a + Number(b.amount_paise ?? 0), 0);
      const pending = mine.filter((b) => b.status === "submitted").reduce((a, b) => a + Number(b.amount_paise ?? 0), 0);
      const amount = Number(r.amount_paise);
      const returned = Number(r.returned_paise);
      return {
        ...r,
        ref_no: Number(r.ref_no),
        amount_paise: amount,
        returned_paise: returned,
        holder_name: names.get(r.holder_id) ?? "Staff",
        spent_paise: spent,
        pending_paise: pending,
        open_bills: mine.filter((b) => ["requested", "approved", "submitted", "needs_changes"].includes(b.status)).length,
        balance_paise: amount - returned - spent,
      };
    }),
  };
}

const advanceSchema = z.object({
  holderId: uuid,
  amountPaise: paise,
  purpose: z.string().trim().min(3, "Say what the cash is for (3–200 characters).").max(200),
  givenOn: isoDate,
  mode: z.enum(["cash", "upi", "bank", "other"]),
  reference: z.string().trim().max(100).optional().default(""),
});

export async function createAdvance(input: z.input<typeof advanceSchema>): Promise<Ok | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const parsed = advanceSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  if (v.holderId === caller.userId) return { success: false, error: "Another finance member must record an advance given to you." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_advances")
    .insert({
      holder_id: v.holderId,
      amount_paise: v.amountPaise,
      purpose: v.purpose,
      given_on: v.givenOn,
      mode: v.mode,
      reference: v.reference || null,
      created_by: caller.userId,
    })
    .select("id, ref_no")
    .single();
  if (error || !data) return { success: false, error: "Could not record the advance." };
  await logAuditEvent(supabase, "finance.advance_given", {
    targetType: "fin_advance",
    targetId: data.id,
    targetLabel: v.purpose,
    metadata: { amount: formatINR(v.amountPaise), holder: v.holderId },
  });
  notifyLater({
    kind: "system",
    title: `Cash advance recorded: ${formatINR(v.amountPaise)}`,
    body: `${v.purpose}. Submit bills against it from My claims, and return what's left.`,
    url: "/dashboard/ops/claims",
    profileIds: [v.holderId],
    sentBy: caller.userId,
  });
  revalidateDashboard();
  return { success: true };
}

export async function updateAdvance(id: string, returnedPaise: number, settle: boolean): Promise<Ok | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  if (!Number.isSafeInteger(returnedPaise) || returnedPaise < 0) return { success: false, error: finMessage("need_amount") };
  const supabase = await createClient();
  const res = await rpc(supabase, "fin_update_advance", { p_id: id, p_returned: returnedPaise, p_settle: settle });
  if (!res || res.result !== "ok") {
    const extra = res && "balance_paise" in res ? ` Balance: ${formatINR(Number(res.balance_paise))}.` : "";
    return { success: false, error: (res?.result === "own" ? "Another finance member must settle your own advance." : finMessage(res?.result)) + extra };
  }
  await logAuditEvent(supabase, settle ? "finance.advance_settled" : "finance.advance_updated", {
    targetType: "fin_advance",
    targetId: id,
    metadata: { returned: formatINR(returnedPaise) },
  });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Funds received.
// ===========================================================================

export type FunderRow = { id: string; name: string; committed_paise: number; notes: string | null; received_paise: number };
export type FundReceiptRow = {
  id: string;
  funder_id: string;
  funder_name: string;
  amount_paise: number;
  received_on: string;
  mode: string;
  reference: string | null;
  notes: string | null;
  recorded_by_name: string | null;
  file_count: number;
};

export async function getFunds(): Promise<({ success: true; callerRole: string; funders: FunderRow[]; receipts: FundReceiptRow[]; approvedTotalPaise: number; spentPaise: number; committedPaise: number }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [funders, receipts, loaded] = await Promise.all([
    supabase.from("fin_funders").select("id, name, committed_paise, notes").order("name"),
    supabase
      .from("fin_fund_receipts")
      .select("id, funder_id, amount_paise, received_on, mode, reference, notes, recorded_by, fin_files(id)")
      .order("received_on", { ascending: false }),
    loadLines(supabase),
  ]);
  if (funders.error || receipts.error || !loaded) return { success: false, error: "Could not load funds." };
  const names = await profileNames(supabase, (receipts.data ?? []).map((r) => r.recorded_by));
  const funderName = new Map((funders.data ?? []).map((f) => [f.id, f.name]));
  const rows = (receipts.data ?? []).map((r) => ({
    id: r.id,
    funder_id: r.funder_id,
    funder_name: funderName.get(r.funder_id) ?? "",
    amount_paise: Number(r.amount_paise),
    received_on: r.received_on,
    mode: r.mode,
    reference: r.reference,
    notes: r.notes,
    recorded_by_name: r.recorded_by ? names.get(r.recorded_by) ?? null : null,
    file_count: (r.fin_files ?? []).length,
  }));
  return {
    success: true,
    callerRole: caller.role,
    funders: (funders.data ?? []).map((f) => ({
      ...f,
      committed_paise: Number(f.committed_paise),
      received_paise: rows.filter((r) => r.funder_id === f.id).reduce((a, r) => a + r.amount_paise, 0),
    })),
    receipts: rows,
    approvedTotalPaise: loaded.lines.reduce((a, l) => a + l.budget_paise, 0),
    spentPaise: loaded.lines.reduce((a, l) => a + l.spent_paise, 0),
    committedPaise: loaded.lines.reduce((a, l) => a + l.committed_paise, 0),
  };
}

const funderSchema = z.object({
  id: optUuid,
  name: z.string().trim().min(2, "Enter the funder's name.").max(80),
  committedPaise: z.number().int().nonnegative().max(1_000_000_000_00),
  notes: z.string().trim().max(500).optional().default(""),
});

export async function saveFunder(input: z.input<typeof funderSchema>): Promise<Ok | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const parsed = funderSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const supabase = await createClient();
  const row = { name: v.name, committed_paise: v.committedPaise, notes: v.notes || null };
  const res = v.id ? await supabase.from("fin_funders").update(row).eq("id", v.id).select("id") : await supabase.from("fin_funders").insert(row).select("id");
  if (res.error || !res.data?.length) {
    return { success: false, error: res.error?.code === "23505" ? "A funder with that name already exists." : "Could not save the funder." };
  }
  await logAuditEvent(supabase, v.id ? "finance.funder_updated" : "finance.funder_added", {
    targetType: "fin_funder",
    targetId: res.data[0].id,
    targetLabel: v.name,
    metadata: { committed: formatINR(v.committedPaise) },
  });
  revalidateDashboard();
  return { success: true };
}

const receiptSchema = z.object({
  funderId: uuid,
  amountPaise: paise,
  receivedOn: isoDate,
  mode: z.enum(["bank", "upi", "cheque", "cash", "other"]),
  reference: z.string().trim().max(100).optional().default(""),
  notes: z.string().trim().max(500).optional().default(""),
});

export async function addFundReceipt(input: z.input<typeof receiptSchema>): Promise<({ success: true; id: string }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_fund_receipts")
    .insert({
      funder_id: v.funderId,
      amount_paise: v.amountPaise,
      received_on: v.receivedOn,
      mode: v.mode,
      reference: v.reference || null,
      notes: v.notes || null,
      recorded_by: caller.userId,
    })
    .select("id")
    .single();
  if (error || !data) return { success: false, error: "Could not record the transfer." };
  await logAuditEvent(supabase, "finance.funds_received", {
    targetType: "fin_fund_receipt",
    targetId: data.id,
    metadata: { amount: formatINR(v.amountPaise), reference: v.reference },
  });
  revalidateDashboard();
  return { success: true, id: data.id };
}

export async function deleteFundReceipt(id: string): Promise<Ok | Fail> {
  const caller = await getCallerRole();
  if (!caller || caller.role !== "super_admin") return { success: false, error: "Only the super-admin can delete a recorded transfer." };
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const { data: files } = await supabase.from("fin_files").select("storage_path").eq("fund_receipt_id", id);
  const { data, error } = await supabase.from("fin_fund_receipts").delete().eq("id", id).select("amount_paise");
  if (error || !data?.length) return { success: false, error: "Could not delete it." };
  if (files?.length) await createAdminClient().storage.from("finance-files").remove(files.map((f) => f.storage_path));
  await logAuditEvent(supabase, "finance.funds_receipt_deleted", {
    targetType: "fin_fund_receipt",
    targetId: id,
    metadata: { amount: formatINR(Number(data[0].amount_paise)) },
  });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Vendors.
// ===========================================================================

export type VendorRow = {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  upi_id: string | null;
  bank_details: string | null;
  notes: string | null;
  billed_paise: number;
  paid_paise: number;
  bill_count: number;
};

export async function getVendors(): Promise<({ success: true; vendors: VendorRow[] }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const [{ data, error }, { data: bills }] = await Promise.all([
    supabase.from("fin_vendors").select("id, name, contact_name, phone, email, gstin, upi_id, bank_details, notes").order("name"),
    supabase.from("fin_expenses").select("vendor_id, amount_paise, status").not("vendor_id", "is", null),
  ]);
  if (error) return { success: false, error: "Could not load vendors." };
  return {
    success: true,
    vendors: (data ?? []).map((v) => {
      const mine = (bills ?? []).filter((b) => b.vendor_id === v.id);
      return {
        ...v,
        bill_count: mine.filter((b) => !["rejected", "cancelled"].includes(b.status)).length,
        billed_paise: mine.filter((b) => ["submitted", "verified", "paid"].includes(b.status)).reduce((a, b) => a + Number(b.amount_paise ?? 0), 0),
        paid_paise: mine.filter((b) => b.status === "paid").reduce((a, b) => a + Number(b.amount_paise ?? 0), 0),
      };
    }),
  };
}

const vendorSchema = z.object({
  id: optUuid,
  name: z.string().trim().min(2, "Enter the vendor's name.").max(120),
  contact_name: z.string().trim().max(80).optional().transform((v) => v || null),
  phone: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\+?[0-9][0-9 -]{6,18}[0-9]$/.test(v), "Enter a valid phone number."),
  email: z.union([z.string().trim().email("Enter a valid email."), z.literal("")]).optional().transform((v) => v || null),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .transform((v) => v || null)
    .refine((v) => v === null || /^[0-9]{2}[A-Z0-9]{13}$/.test(v), "A GSTIN is 15 characters, starting with 2 digits."),
  upi_id: z.string().trim().max(80).optional().transform((v) => v || null),
  bank_details: z.string().trim().max(300).optional().transform((v) => v || null),
  notes: z.string().trim().max(500).optional().transform((v) => v || null),
});

export async function saveVendor(input: z.input<typeof vendorSchema>): Promise<({ success: true; id: string }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const parsed = vendorSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const { id, ...row } = parsed.data;
  const supabase = await createClient();
  const res = id
    ? await supabase.from("fin_vendors").update(row).eq("id", id).select("id")
    : await supabase.from("fin_vendors").insert({ ...row, created_by: caller.userId }).select("id");
  if (res.error || !res.data?.length) return { success: false, error: "Could not save the vendor." };
  await logAuditEvent(supabase, id ? "finance.vendor_updated" : "finance.vendor_added", {
    targetType: "fin_vendor",
    targetId: res.data[0].id,
    targetLabel: row.name,
  });
  revalidateDashboard();
  return { success: true, id: res.data[0].id };
}

export async function deleteVendor(id: string): Promise<Ok | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  if (!uuid.safeParse(id).success) return { success: false, error: finMessage("not_found") };
  const supabase = await createClient();
  const { data, error } = await supabase.from("fin_vendors").delete().eq("id", id).select("name");
  if (error || !data?.length) return { success: false, error: "Could not remove the vendor." };
  await logAuditEvent(supabase, "finance.vendor_removed", { targetType: "fin_vendor", targetId: id, targetLabel: data[0].name });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Reports.
// ===========================================================================

export type LedgerRow = ExpenseRow & { file_names: string[] };

export async function getLedger(): Promise<({ success: true; expenses: ExpenseRow[]; lines: (FinLine & { category_name: string })[]; reallocations: FinReallocation[] }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const budget = await getBudget();
  if (!budget.success) return budget;
  const expenses = await loadExpenses(supabase, { limit: 5000 });
  if (!expenses) return { success: false, error: "Could not load the ledger." };
  const catName = new Map(budget.categories.map((c) => [c.id, c.name]));
  return {
    success: true,
    expenses,
    lines: budget.lines.map((l) => ({ ...l, category_name: catName.get(l.category_id) ?? "" })),
    reallocations: budget.reallocations,
  };
}

/**
 * Every file of every live expense (and of fund receipts and advances),
 * with a 10-minute link each and a tidy path inside the zip:
 *   Food/EXP-0012 Night snacks/bill - invoice.pdf
 */
export async function getReceiptBundle(): Promise<({ success: true; files: { zipPath: string; url: string }[] }) | Fail> {
  const caller = await requireFinance();
  if (!caller) return NOT_FINANCE;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fin_files")
    .select(
      "id, kind, file_name, storage_path, expense_id, fund_receipt_id, advance_id, fin_expenses(ref_no, title, status, fin_categories(name)), fin_fund_receipts(received_on, fin_funders(name)), fin_advances(ref_no, purpose)",
    )
    .limit(3000);
  if (error) return { success: false, error: "Could not list the files." };
  const one = <T,>(v: unknown): T | null => ((Array.isArray(v) ? v[0] : v) as T | null) ?? null;
  const clean = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").slice(0, 60).trim();
  const items: { zipPath: string; storagePath: string }[] = [];
  const used = new Set<string>();
  for (const f of data ?? []) {
    let folder: string;
    const exp = one<{ ref_no: number; title: string; status: string; fin_categories: unknown }>(f.fin_expenses);
    if (exp) {
      if (["rejected", "cancelled"].includes(exp.status)) continue;
      const cat = one<{ name: string }>(exp.fin_categories)?.name ?? "Uncategorised";
      folder = `${clean(cat)}/${expenseRef(exp.ref_no)} ${clean(exp.title)}`;
    } else if (f.fund_receipt_id) {
      const r = one<{ received_on: string; fin_funders: unknown }>(f.fin_fund_receipts);
      folder = `Funds received/${r?.received_on ?? ""} ${clean(one<{ name: string }>(r?.fin_funders ?? null)?.name ?? "")}`;
    } else {
      const a = one<{ ref_no: number; purpose: string }>(f.fin_advances);
      folder = `Cash advances/ADV-${String(a?.ref_no ?? "").padStart(3, "0")} ${clean(a?.purpose ?? "")}`;
    }
    let path = `${folder}/${f.kind} - ${clean(f.file_name.replace(/\.[^.]+$/, ""))}${(f.file_name.match(/\.[^.]+$/) ?? [""])[0]}`;
    for (let i = 2; used.has(path); i++) path = path.replace(/( \(\d+\))?(\.[^.]+)?$/, ` (${i})$2`);
    used.add(path);
    items.push({ zipPath: path, storagePath: f.storage_path });
  }
  if (!items.length) return { success: true, files: [] };
  const { data: signed, error: signError } = await createAdminClient()
    .storage.from("finance-files")
    .createSignedUrls(items.map((i) => i.storagePath), 60 * 10);
  if (signError || !signed) return { success: false, error: "Could not prepare the files." };
  await logAuditEvent(supabase, "finance.receipts_downloaded", { targetType: "fin_files", metadata: { count: items.length } });
  return {
    success: true,
    files: items
      .map((it, i) => ({ zipPath: it.zipPath, url: signed[i]?.signedUrl ?? "" }))
      .filter((f) => f.url),
  };
}

// ===========================================================================
// Operations → My claims (any staff member).
// ===========================================================================

export type MyClaim = {
  id: string;
  ref_no: number;
  status: ExpenseStatus;
  title: string;
  category_name: string;
  line_description: string | null;
  vendor_name: string | null;
  estimate_paise: number | null;
  amount_paise: number | null;
  paid_by: PaidBy;
  payment_ref: string | null;
  paid_on: string | null;
  created_at: string;
  file_count: number;
  last_feedback: string | null;
};
export type MyAdvance = {
  id: string;
  ref_no: number;
  amount_paise: number;
  purpose: string;
  given_on: string;
  returned_paise: number;
  settled_at: string | null;
  spent_paise: number;
  pending_paise: number;
};
export type CommitteeLine = {
  committee_name: string;
  category_name: string;
  section: string | null;
  description: string;
  budget_paise: number;
  committed_paise: number;
  spent_paise: number;
  remaining_paise: number;
};
export type MyClaimsData = {
  success: true;
  isFinance: boolean;
  expenses: MyClaim[];
  advances: MyAdvance[];
  committeeLines: CommitteeLine[];
} & PickLists;

export async function getMyClaims(): Promise<MyClaimsData | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_fin_overview");
  if (error || !data) return { success: false, error: "Could not load your claims." };
  const d = data as {
    expenses: MyClaim[];
    advances: MyAdvance[];
    categories: PickLists["categories"];
    lines: PickLists["lines"];
    committee_lines: CommitteeLine[];
  };
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    success: true,
    isFinance: isFinanceRole(caller.role),
    expenses: (d.expenses ?? []).map((e) => ({
      ...e,
      ref_no: Number(e.ref_no),
      estimate_paise: num(e.estimate_paise),
      amount_paise: num(e.amount_paise),
      file_count: Number(e.file_count),
    })),
    advances: (d.advances ?? []).map((a) => ({
      ...a,
      ref_no: Number(a.ref_no),
      amount_paise: Number(a.amount_paise),
      returned_paise: Number(a.returned_paise),
      spent_paise: Number(a.spent_paise),
      pending_paise: Number(a.pending_paise),
    })),
    committeeLines: (d.committee_lines ?? []).map((l) => ({
      ...l,
      budget_paise: Number(l.budget_paise),
      committed_paise: Number(l.committed_paise),
      spent_paise: Number(l.spent_paise),
      remaining_paise: Number(l.remaining_paise),
    })),
    categories: d.categories ?? [],
    lines: d.lines ?? [],
  };
}
