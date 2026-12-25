"use server";

import { z } from "zod";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import { advanceRef, billRef, formatINR } from "@/lib/finance";
import { loadBudgetRequests, type BudgetRequest } from "@/lib/finance-data";
import { NO_ACCESS, OWNER_2FA, finCaller, notifyLater, ownerIds, paise, refusal, rpc, superAdminIds, uuid, type Fail, type Ok } from "@/lib/finance-server";

/**
 * Extra budget: the Budget Owner asks the Super Admin for more money on a
 * subcategory so a request above the budget can be approved; the Super
 * Admin grants it (increase, reallocation, or both) or refuses.
 */

export type { BudgetRequest };

export async function listBudgetRequests(): Promise<({ success: true; requests: BudgetRequest[] }) | Fail> {
  const c = await finCaller();
  if (!c) return NO_ACCESS;
  if (!c.access.super_admin && !c.access.owner_ok) return c.access.owner ? OWNER_2FA : NO_ACCESS;
  return { success: true, requests: await loadBudgetRequests(c.supabase) };
}

const askSchema = z.object({
  target: z.enum(["advance", "bill"]),
  id: uuid,
  amountPaise: paise,
  reason: z.string().trim().min(5, "Say why the extra budget is needed (at least 5 characters).").max(1000),
});

/** Budget Owner: ask the Super Admin for extra budget for a request. */
export async function requestBudget(input: z.input<typeof askSchema>): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c?.access.owner_ok) return c?.access.owner ? OWNER_2FA : NO_ACCESS;
  const parsed = askSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(c.supabase, "fin_request_budget", { p_target: v.target, p_id: v.id, p_amount: v.amountPaise, p_reason: v.reason });
  if (!res || res.result !== "ok") return refusal(res);
  const { data: t } =
    v.target === "advance"
      ? await c.supabase.from("fin_advances").select("ref_no").eq("id", v.id).single()
      : await c.supabase.from("fin_bills").select("ref_no").eq("id", v.id).single();
  const ref = v.target === "advance" ? advanceRef(t?.ref_no ?? 0) : billRef(t?.ref_no ?? 0);
  await logAuditEvent(c.supabase, "finance.budget_requested", {
    targetType: "fin_budget_request",
    targetId: res.id as string,
    metadata: { amount: formatINR(v.amountPaise), for: ref },
  });
  notifyLater({
    kind: "system",
    title: `Extra budget of ${formatINR(v.amountPaise)} asked for ${ref}`,
    body: v.reason,
    url: "/dashboard/finance/budget#budget-requests",
    profileIds: await superAdminIds(),
  });
  revalidateDashboard();
  return { success: true };
}

/** Budget Owner: withdraw an ask the Super Admin hasn't decided yet. */
export async function withdrawBudgetRequest(id: string, note: string): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c?.access.owner_ok) return c?.access.owner ? OWNER_2FA : NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const res = await rpc(c.supabase, "fin_withdraw_budget_request", { p_id: id, p_note: note.slice(0, 1000) });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

const decideSchema = z.object({
  id: uuid,
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(1000).optional().default(""),
  sources: z
    .array(z.object({ fromLineId: z.union([uuid, z.null()]), amountPaise: paise }))
    .max(20)
    .optional()
    .default([]),
});

/**
 * Super Admin: grant (from an increase and/or other subcategories) or refuse.
 * A source with fromLineId null raises the budget; otherwise money moves
 * from that subcategory.
 */
export async function decideBudgetRequest(input: z.input<typeof decideSchema>): Promise<Ok | Fail> {
  const c = await finCaller();
  if (!c?.access.super_admin) return NO_ACCESS;
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  if (v.decision === "approve" && !v.sources.length) return { success: false, error: "Add where the extra budget comes from." };
  const res = await rpc(c.supabase, "fin_decide_budget_request", {
    p_id: v.id,
    p_decision: v.decision,
    p_note: v.note,
    p_sources: v.decision === "approve" ? v.sources.map((s) => ({ from_line_id: s.fromLineId, amount_paise: s.amountPaise })) : null,
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  const [row] = (await loadBudgetRequests(c.supabase, { limit: 200 })).filter((r) => r.id === v.id);
  const what = row ? `${row.target === "advance" ? advanceRef(row.target_ref_no) : billRef(row.target_ref_no)}` : "a request";
  await logAuditEvent(c.supabase, `finance.budget_request_${v.decision === "approve" ? "approved" : "rejected"}`, {
    targetType: "fin_budget_request",
    targetId: v.id,
    metadata: v.decision === "approve" ? { granted: formatINR(Number(res.granted_paise ?? 0)) } : { note: v.note },
  });
  notifyLater({
    kind: "system",
    title:
      v.decision === "approve"
        ? `${formatINR(Number(res.granted_paise ?? 0))} extra budget added for ${what}`
        : `Extra budget for ${what} refused`,
    body: v.decision === "approve" ? "You can approve the request now if the subcategory covers it." : v.note,
    url: row ? `/dashboard/finance/${row.target === "advance" ? "advances" : "bills"}/${row.target_id}` : "/dashboard/finance/approvals",
    profileIds: await ownerIds(),
  });
  revalidateDashboard();
  return { success: true };
}
