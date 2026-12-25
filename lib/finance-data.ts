import { profileNames, num, type SupabaseServer } from "@/lib/finance-server";
import type { FileKind, FileTarget } from "@/lib/finance";

/**
 * Loaders shared by the Finance server actions. Not a "use server" file:
 * these take a Supabase client and must never be callable from the browser.
 */

export type FinSettings = {
  display_name: string;
  currency: string;
  submissions_enabled: boolean;
  budget_approved_at: string | null;
  budget_approved_by: string | null;
  budget_approval_ref: string | null;
  primary_owner_id: string | null;
  alternate_owner_id: string | null;
  finance_email: string | null;
  home_state: string;
  updated_at: string;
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
  // From fin_line_status.
  budget_paise: number;
  revised_paise: number;
  realloc_in_paise: number;
  realloc_out_paise: number;
  committed_paise: number;
  actual_paise: number;
  available_paise: number;
};

export type BudgetChange = {
  id: string;
  ref_no: number;
  kind: "revision" | "reallocation";
  from_line_id: string | null;
  to_line_id: string;
  amount_paise: number;
  reason: string;
  effective_date: string;
  approval_ref: string | null;
  created_by_name: string | null;
  created_at: string;
};

export async function loadSettings(supabase: SupabaseServer): Promise<FinSettings | null> {
  const { data } = await supabase.from("fin_settings").select("*").eq("id", 1).maybeSingle();
  return (data as FinSettings) ?? null;
}

/** Lines the caller can see, with where each stands (RLS narrows committee leads). */
export async function loadLines(supabase: SupabaseServer): Promise<{ categories: FinCategory[]; lines: FinLine[] } | null> {
  const [cats, lines, status] = await Promise.all([
    supabase.from("fin_categories").select("id, code, name, committee_id, sort_order").order("sort_order"),
    supabase
      .from("fin_budget_lines")
      .select("id, category_id, section, description, details, quantity, unit_label, unit_rate_paise, days, gst_rate, approved_paise, sort_order")
      .order("sort_order"),
    supabase.from("fin_line_status").select("*"),
  ]);
  if (cats.error || lines.error || status.error) return null;
  const st = new Map((status.data ?? []).map((s) => [s.line_id as string, s]));
  return {
    categories: (cats.data ?? []) as FinCategory[],
    lines: (lines.data ?? []).map((l) => {
      const s = st.get(l.id);
      return {
        ...l,
        quantity: l.quantity === null ? null : Number(l.quantity),
        unit_rate_paise: l.unit_rate_paise === null ? null : Number(l.unit_rate_paise),
        days: l.days === null ? null : Number(l.days),
        gst_rate: l.gst_rate === null ? null : Number(l.gst_rate),
        approved_paise: num(l.approved_paise),
        budget_paise: num(s?.budget_paise ?? l.approved_paise),
        revised_paise: num(s?.revised_paise),
        realloc_in_paise: num(s?.realloc_in_paise),
        realloc_out_paise: num(s?.realloc_out_paise),
        committed_paise: num(s?.committed_paise),
        actual_paise: num(s?.actual_paise),
        available_paise: num(s?.available_paise ?? l.approved_paise),
      } as FinLine;
    }),
  };
}

export type FinFile = {
  id: string;
  kind: FileKind;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
  removed_at: string | null;
};

const FILE_COLUMN: Record<FileTarget, string> = {
  advance: "advance_id",
  entry: "entry_id",
  bill: "bill_id",
  vendor: "vendor_id",
  disbursement: "disbursement_id",
  refund: "refund_id",
  bill_payment: "bill_payment_id",
  fund_receipt: "fund_receipt_id",
};

/** Files on records the caller can see (RLS), newest last. */
export async function loadFiles(
  supabase: SupabaseServer,
  target: FileTarget,
  ids: string[],
): Promise<Map<string, FinFile[]>> {
  const out = new Map<string, FinFile[]>();
  if (!ids.length) return out;
  const col = FILE_COLUMN[target];
  const cols: string = `id, ${col}, kind, file_name, mime_type, size_bytes, uploaded_by, created_at, removed_at`;
  const res = await supabase.from("fin_files").select(cols).in(col, ids).order("created_at");
  const data = (res.data ?? []) as unknown as Record<string, unknown>[];
  const names = await profileNames(supabase, data.map((f) => f.uploaded_by as string | null));
  for (const f of data) {
    const key = f[col] as string;
    const list = out.get(key) ?? [];
    list.push({
      id: f.id as string,
      kind: f.kind as FileKind,
      file_name: f.file_name as string,
      mime_type: f.mime_type as string | null,
      size_bytes: f.size_bytes === null ? null : Number(f.size_bytes),
      uploaded_by: f.uploaded_by as string | null,
      uploaded_by_name: f.uploaded_by ? names.get(f.uploaded_by as string) ?? null : null,
      created_at: f.created_at as string,
      removed_at: f.removed_at as string | null,
    });
    out.set(key, list);
  }
  return out;
}

// ===========================================================================
// History (fin_audit) for a record.
// ===========================================================================

export type HistoryRow = {
  id: number;
  actor_name: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  from_status: string | null;
  to_status: string | null;
  reason: string | null;
  txn_ref: string | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
};

export async function loadHistory(supabase: SupabaseServer, targets: { type: string; ids: string[] }[]): Promise<HistoryRow[]> {
  const rows: Record<string, unknown>[] = [];
  for (const t of targets) {
    if (!t.ids.length) continue;
    const { data } = await supabase
      .from("fin_audit")
      .select("id, actor_id, action, target_type, target_id, from_status, to_status, reason, txn_ref, new_value, created_at")
      .eq("target_type", t.type)
      .in("target_id", t.ids);
    rows.push(...(data ?? []));
  }
  const names = await profileNames(supabase, rows.map((r) => r.actor_id as string | null));
  return rows
    .map((r) => ({
      id: Number(r.id),
      actor_name: r.actor_id ? names.get(r.actor_id as string) ?? null : null,
      action: r.action as string,
      target_type: r.target_type as string,
      target_id: r.target_id as string | null,
      from_status: r.from_status as string | null,
      to_status: r.to_status as string | null,
      reason: r.reason as string | null,
      txn_ref: r.txn_ref as string | null,
      new_value: r.new_value as Record<string, unknown> | null,
      created_at: r.created_at as string,
    }))
    .sort((a, b) => a.id - b.id);
}

// ---------------------------------------------------------------------------
// Names a requester may see without seeing the budget or the vendor table
// (fin_line_options(), fin_bill_vendor_names()).
// ---------------------------------------------------------------------------

export type LineName = { label: string; category: string; category_id: string };
export type VendorName = { id: string; ref_no: number; legal_name: string; state: string | null; gst_status: string; gstin: string | null; status: string };

export async function loadLineNames(supabase: SupabaseServer): Promise<Map<string, LineName>> {
  const { data } = await supabase.rpc("fin_line_options");
  const out = new Map<string, LineName>();
  for (const l of (data ?? []) as { id: string; category_id: string; category: string; section: string | null; description: string }[]) {
    out.set(l.id, {
      label: `${l.section && l.section !== l.category ? `${l.section} · ` : ""}${l.description}`,
      category: l.category,
      category_id: l.category_id,
    });
  }
  return out;
}

export async function loadVendorNames(supabase: SupabaseServer): Promise<Map<string, VendorName>> {
  const { data } = await supabase.rpc("fin_bill_vendor_names");
  return new Map(((data ?? []) as VendorName[]).map((v) => [v.id, v]));
}

// ---------------------------------------------------------------------------
// Budget requests: the Budget Owner asking the Super Admin for extra budget
// on a subcategory, for one cash advance or vendor bill. Only the Budget
// Owner and Super Admin can read them (RLS).
// ---------------------------------------------------------------------------

export type BudgetRequest = {
  id: string;
  ref_no: number;
  line_id: string;
  line_label: string;
  category: string;
  target: "advance" | "bill";
  target_id: string;
  target_ref_no: number;
  /** What the advance asks for, or the bill's gross. */
  target_amount_paise: number;
  target_title: string;
  target_status: string;
  amount_paise: number;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  requested_by_name: string | null;
  requested_at: string;
  granted_paise: number | null;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  /** The subcategory now. */
  line_budget_paise: number;
  line_available_paise: number;
  /** How it was granted: null from_label = the budget was increased. */
  sources: { from_label: string | null; amount_paise: number }[];
};

export async function loadBudgetRequests(
  supabase: SupabaseServer,
  opts: { targetId?: string; limit?: number } = {},
): Promise<BudgetRequest[]> {
  let q = supabase
    .from("fin_budget_requests")
    .select("*, fin_advances(ref_no, requested_paise, purpose, approval_status), fin_bills(ref_no, gross_paise, invoice_no, approval_status)")
    .order("requested_at", { ascending: false })
    .limit(opts.limit ?? 200);
  if (opts.targetId) q = q.or(`advance_id.eq.${opts.targetId},bill_id.eq.${opts.targetId}`);
  const { data } = await q;
  const rows = (data ?? []) as Record<string, unknown>[];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id as string);
  const lineIds = [...new Set(rows.map((r) => r.line_id as string))];
  const [lines, status, changes] = await Promise.all([
    loadLineNames(supabase),
    supabase.from("fin_line_status").select("line_id, budget_paise, available_paise").in("line_id", lineIds),
    supabase.from("fin_budget_changes").select("budget_request_id, kind, from_line_id, amount_paise").in("budget_request_id", ids),
  ]);
  const st = new Map((status.data ?? []).map((s) => [s.line_id as string, s]));
  const names = await profileNames(
    supabase,
    rows.flatMap((r) => [r.requested_by as string | null, r.decided_by as string | null]),
  );
  const lineText = (id: string) => {
    const l = lines.get(id);
    return l ? `${l.category} · ${l.label}` : "—";
  };
  return rows.map((r) => {
    const adv = r.fin_advances as { ref_no: number; requested_paise: number; purpose: string; approval_status: string } | null;
    const bill = r.fin_bills as { ref_no: number; gross_paise: number; invoice_no: string; approval_status: string } | null;
    const line = lines.get(r.line_id as string);
    const s = st.get(r.line_id as string);
    return {
      id: r.id as string,
      ref_no: Number(r.ref_no),
      line_id: r.line_id as string,
      line_label: line?.label ?? "—",
      category: line?.category ?? "—",
      target: adv ? "advance" : "bill",
      target_id: (r.advance_id ?? r.bill_id) as string,
      target_ref_no: Number(adv?.ref_no ?? bill?.ref_no ?? 0),
      target_amount_paise: num(adv?.requested_paise ?? bill?.gross_paise),
      target_title: adv?.purpose ?? (bill ? `Invoice ${bill.invoice_no}` : ""),
      target_status: adv?.approval_status ?? bill?.approval_status ?? "",
      amount_paise: num(r.amount_paise),
      reason: r.reason as string,
      status: r.status as BudgetRequest["status"],
      requested_by_name: r.requested_by ? names.get(r.requested_by as string) ?? null : null,
      requested_at: r.requested_at as string,
      granted_paise: r.granted_paise === null ? null : num(r.granted_paise),
      decided_by_name: r.decided_by ? names.get(r.decided_by as string) ?? null : null,
      decided_at: (r.decided_at as string | null) ?? null,
      decision_note: (r.decision_note as string | null) ?? null,
      line_budget_paise: num(s?.budget_paise),
      line_available_paise: num(s?.available_paise),
      sources: (changes.data ?? [])
        .filter((c) => c.budget_request_id === r.id)
        .map((c) => ({ from_label: c.kind === "reallocation" && c.from_line_id ? lineText(c.from_line_id as string) : null, amount_paise: num(c.amount_paise) })),
    };
  });
}
