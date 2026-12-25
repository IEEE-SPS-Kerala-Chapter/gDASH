"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { isStaffRole } from "@/lib/roles";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import { buildUploadPath } from "@/lib/upload-path";
import {
  FILE_KINDS,
  FILE_TARGETS,
  FINANCE_FILE_MAX_BYTES,
  FINANCE_FILE_TYPES,
  formatINR,
  hasAnyFinanceAccess,
  seesAll,
  seesBudget,
  type FileTarget,
  type FinAccess,
} from "@/lib/finance";
import {
  loadBudgetRequests,
  loadFiles,
  loadLines,
  loadSettings,
  type FinCategory,
  type FinFile,
  type FinLine,
  type FinSettings,
  type BudgetChange,
  type BudgetRequest,
} from "@/lib/finance-data";
import {
  NO_ACCESS,
  NOT_STAFF,
  finCaller,
  isoDate,
  num,
  optUuid,
  paise,
  paise0,
  profileNames,
  refusal,
  rpc,
  text,
  uuid,
  type Fail,
  type Ok,
} from "@/lib/finance-server";

/**
 * Finance (supabase/migrations/20261224000000_finance_srs.sql): access,
 * settings, the budget, documents, funding and the dashboards. Cash
 * advances are in finance-advances.ts, direct bills and vendors in
 * finance-bills.ts, reports in finance-reports.ts.
 */

// ===========================================================================
// Access.
// ===========================================================================

/** The caller's Finance access (null when they have none at all). */
export type { FinCategory, FinFile, FinLine, FinSettings, BudgetChange, HistoryRow } from "@/lib/finance-data";

export async function getFinAccess(): Promise<FinAccess | null> {
  const caller = await finCaller();
  if (!caller || !hasAnyFinanceAccess(caller.access)) return null;
  return caller.access;
}

// ===========================================================================
// Budget.
// ===========================================================================

export type BudgetData = {
  success: true;
  access: FinAccess;
  settings: FinSettings;
  categories: FinCategory[];
  lines: FinLine[];
  changes: BudgetChange[];
  committees: { id: string; name: string }[];
  approvedByName: string | null;
  /** For the Super Admin and Budget Owner only. */
  budgetRequests: BudgetRequest[];
};

export async function getBudget(): Promise<BudgetData | Fail> {
  const caller = await finCaller();
  if (!caller || !seesBudget(caller.access)) return NO_ACCESS;
  const { supabase } = caller;
  const [settings, loaded, changes, committees, budgetRequests] = await Promise.all([
    loadSettings(supabase),
    loadLines(supabase),
    supabase.from("fin_budget_changes").select("*").order("created_at", { ascending: false }),
    supabase.from("committees").select("id, name").order("sort_order"),
    caller.access.super_admin || caller.access.owner_ok ? loadBudgetRequests(supabase) : Promise.resolve([] as BudgetRequest[]),
  ]);
  if (!settings || !loaded) return { success: false, error: "Could not load the budget." };
  const names = await profileNames(supabase, [settings.budget_approved_by, ...(changes.data ?? []).map((c) => c.created_by)]);
  return {
    success: true,
    access: caller.access,
    settings,
    ...loaded,
    changes: (changes.data ?? []).map((c) => ({
      ...c,
      amount_paise: num(c.amount_paise),
      created_by_name: c.created_by ? names.get(c.created_by) ?? null : null,
    })) as BudgetChange[],
    committees: (committees.data ?? []) as { id: string; name: string }[],
    approvedByName: settings.budget_approved_by ? names.get(settings.budget_approved_by) ?? null : null,
    budgetRequests,
  };
}

const lineSchema = z.object({
  id: optUuid,
  categoryId: uuid,
  section: text(80),
  description: z.string().trim().min(2, "Describe the subcategory (2–120 characters).").max(120),
  details: text(1000),
  approvedPaise: paise0,
});

/** Add or edit a subcategory (Super Admin, before the budget is approved). */
export async function saveBudgetLine(input: z.input<typeof lineSchema>): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const parsed = lineSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const row = {
    category_id: v.categoryId,
    section: v.section || null,
    description: v.description,
    details: v.details || null,
    approved_paise: v.approvedPaise,
  };
  const { supabase } = caller;
  const res = v.id
    ? await supabase.from("fin_budget_lines").update({ ...row, updated_at: new Date().toISOString() }).eq("id", v.id).select("id")
    : await supabase.from("fin_budget_lines").insert({ ...row, sort_order: 999 }).select("id");
  if (res.error || !res.data?.length) return { success: false, error: "Could not save. Once the budget is approved, use a revision instead." };
  revalidateDashboard();
  return { success: true };
}

export async function deleteBudgetLine(id: string): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const { data, error } = await caller.supabase.from("fin_budget_lines").delete().eq("id", id).select("id");
  if (error || !data?.length) return { success: false, error: "Could not delete it. A line that has been used, or an approved budget, can't change." };
  revalidateDashboard();
  return { success: true };
}

/** Which committee's leads see a category (Super Admin). */
export async function setCategoryCommittee(categoryId: string, committeeId: string | null): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  if (!uuid.safeParse(categoryId).success || (committeeId && !uuid.safeParse(committeeId).success)) {
    return { success: false, error: "Not found." };
  }
  const { data, error } = await caller.supabase.from("fin_categories").update({ committee_id: committeeId }).eq("id", categoryId).select("id");
  if (error || !data?.length) return { success: false, error: "Could not save." };
  revalidateDashboard();
  return { success: true };
}

export async function approveBudget(reference: string): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const res = await rpc(caller.supabase, "fin_approve_budget", { p_ref: reference.trim().slice(0, 120) });
  if (!res || res.result !== "ok") return refusal(res);
  await logAuditEvent(caller.supabase, "finance.budget_approved", { targetType: "fin_budget", metadata: { reference } });
  revalidateDashboard();
  return { success: true };
}

const changeSchema = z.object({
  kind: z.enum(["revision", "reallocation"]),
  fromLineId: optUuid,
  toLineId: uuid,
  amountPaise: z.number().int().refine((n) => n !== 0, "Enter an amount."),
  reason: z.string().trim().min(5, "Give a reason (5–500 characters).").max(500),
  effectiveDate: isoDate,
  approvalRef: text(120),
});

/** Revise one subcategory (changes the total) or move money between two (total unchanged). */
export async function changeBudget(input: z.input<typeof changeSchema>): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(caller.supabase, "fin_change_budget", {
    p_kind: v.kind,
    p_from: v.fromLineId,
    p_to: v.toLineId,
    p_amount: v.amountPaise,
    p_reason: v.reason,
    p_effective: v.effectiveDate,
    p_ref: v.approvalRef,
  });
  if (!res || res.result !== "ok") return refusal(res, formatINR);
  await logAuditEvent(caller.supabase, `finance.budget_${v.kind}`, {
    targetType: "fin_budget_change",
    targetId: res.id as string,
    metadata: { amount: formatINR(v.amountPaise), reason: v.reason },
  });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Settings and access (Finance → Settings).
// ===========================================================================

export type AccessGrant = {
  id: string;
  user_id: string;
  user_name: string;
  access: "requester" | "budget_viewer" | "committee_lead";
  committee_id: string | null;
  committee_name: string | null;
  granted_by_name: string | null;
  granted_at: string;
  revoked_at: string | null;
  revoked_by_name: string | null;
};

export type StaffOption = { id: string; name: string; email: string; roles: string[]; mfa: boolean };

export type SettingsData = {
  success: true;
  access: FinAccess;
  settings: FinSettings;
  staff: StaffOption[];
  committees: { id: string; name: string }[];
  grants: AccessGrant[];
};

export async function getFinanceSettings(): Promise<SettingsData | Fail> {
  const caller = await finCaller();
  if (!caller || !(caller.access.super_admin || caller.access.admin)) return NO_ACCESS;
  const { supabase } = caller;
  const admin = createAdminClient();
  const [settings, grants, committees, staff] = await Promise.all([
    loadSettings(supabase),
    supabase.from("fin_access").select("*").order("granted_at", { ascending: false }),
    supabase.from("committees").select("id, name").order("sort_order"),
    admin.from("profiles").select("id, full_name, email, role, roles").order("full_name"),
  ]);
  if (!settings) return { success: false, error: "Could not load settings." };
  const staffList = (staff.data ?? []).filter((p) => isStaffRole(p.role));
  // Only the Super Admin picks Budget Owners, so only they need the 2FA flags.
  const withMfa = new Set<string>();
  if (caller.access.super_admin) {
    await Promise.all(
      staffList.map(async (p) => {
        const { data } = await admin.auth.admin.mfa.listFactors({ userId: p.id });
        if ((data?.factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified")) withMfa.add(p.id);
      }),
    );
  }
  const staffRows: StaffOption[] = staffList.map((p) => ({
    id: p.id,
    name: p.full_name,
    email: p.email,
    roles: p.roles ?? [p.role],
    mfa: withMfa.has(p.id),
  }));
  const nameOf = new Map(staffRows.map((s) => [s.id, s.name]));
  const committeeName = new Map((committees.data ?? []).map((c) => [c.id as string, c.name as string]));
  return {
    success: true,
    access: caller.access,
    settings,
    staff: staffRows,
    committees: (committees.data ?? []) as { id: string; name: string }[],
    grants: (grants.data ?? []).map((g) => ({
      id: g.id,
      user_id: g.user_id,
      user_name: nameOf.get(g.user_id) ?? "—",
      access: g.access,
      committee_id: g.committee_id,
      committee_name: g.committee_id ? committeeName.get(g.committee_id) ?? null : null,
      granted_by_name: g.granted_by ? nameOf.get(g.granted_by) ?? null : null,
      granted_at: g.granted_at,
      revoked_at: g.revoked_at,
      revoked_by_name: g.revoked_by ? nameOf.get(g.revoked_by) ?? null : null,
    })),
  };
}

const settingsSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  primaryOwnerId: optUuid,
  alternateOwnerId: optUuid,
  financeEmail: z.union([z.string().trim().email("Enter a valid Finance email."), z.literal("")]),
  homeState: z.string().trim().min(2).max(60),
  submissionsEnabled: z.boolean(),
});

export async function updateFinanceSettings(input: z.input<typeof settingsSchema>): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const res = await rpc(caller.supabase, "fin_update_settings", {
    p: {
      display_name: v.displayName,
      primary_owner_id: v.primaryOwnerId ?? "",
      alternate_owner_id: v.alternateOwnerId ?? "",
      finance_email: v.financeEmail,
      home_state: v.homeState,
      submissions_enabled: v.submissionsEnabled,
    },
  });
  if (!res || res.result !== "ok") return refusal(res);
  await logAuditEvent(caller.supabase, "finance.settings_changed", { targetType: "fin_settings", metadata: { ...v } });
  revalidateDashboard();
  return { success: true };
}

const accessSchema = z.object({
  userId: uuid,
  access: z.enum(["requester", "budget_viewer", "committee_lead"]),
  committeeId: optUuid,
  grant: z.boolean(),
});

/** Give or take away Finance access (admins and the Super Admin). */
export async function setFinanceAccess(input: z.input<typeof accessSchema>): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller || !(caller.access.admin || caller.access.super_admin)) return NO_ACCESS;
  const parsed = accessSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Choose a person and an access type." };
  const v = parsed.data;
  const res = await rpc(caller.supabase, "fin_set_access", {
    p_user: v.userId,
    p_access: v.access,
    p_committee: v.committeeId,
    p_grant: v.grant,
  });
  if (!res || res.result !== "ok") return refusal(res);
  await logAuditEvent(caller.supabase, v.grant ? "finance.access_granted" : "finance.access_revoked", {
    targetType: "profile",
    targetId: v.userId,
    metadata: { access: v.access, committee: v.committeeId },
  });
  revalidateDashboard();
  return { success: true };
}

// ===========================================================================
// Pick lists for the request forms.
// ===========================================================================

export type LineOption = { id: string; category_id: string; category: string; section: string | null; description: string };
export type VendorOption = {
  id: string;
  ref_no: number;
  legal_name: string;
  state: string | null;
  gst_status: string;
  gstin: string | null;
  account_last4: string;
  bank_name: string;
};

export async function getPickLists(): Promise<
  | { success: true; lines: LineOption[]; vendors: VendorOption[]; committees: { id: string; name: string }[]; homeState: string }
  | Fail
> {
  const caller = await finCaller();
  if (!caller || !(caller.access.requester || seesAll(caller.access))) return NO_ACCESS;
  const { supabase } = caller;
  const [lines, vendors, committees, settings] = await Promise.all([
    supabase.rpc("fin_line_options"),
    supabase.rpc("fin_vendor_options"),
    supabase.from("committees").select("id, name").order("sort_order"),
    loadSettings(supabase),
  ]);
  return {
    success: true,
    lines: (lines.data ?? []) as LineOption[],
    vendors: (vendors.data ?? []) as VendorOption[],
    committees: (committees.data ?? []) as { id: string; name: string }[],
    homeState: settings?.home_state ?? "Kerala",
  };
}

// ===========================================================================
// Documents.
// ===========================================================================

export async function listFiles(target: FileTarget, targetId: string): Promise<({ success: true; files: FinFile[] }) | Fail> {
  const caller = await finCaller();
  if (!caller) return NOT_STAFF;
  if (!FILE_TARGETS.includes(target) || !uuid.safeParse(targetId).success) return { success: false, error: "Not found." };
  const files = await loadFiles(caller.supabase, target, [targetId]);
  return { success: true, files: files.get(targetId) ?? [] };
}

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
  const caller = await finCaller();
  if (!caller) return NOT_STAFF;
  if (!fileName || fileName.length > 200) return { success: false, error: "Rename the file to under 200 characters." };
  if (!FINANCE_FILE_TYPES.includes(mimeType)) return { success: false, error: "Upload a PDF or a photo (JPG, PNG, WEBP, HEIC)." };
  if (!(size > 0 && size <= FINANCE_FILE_MAX_BYTES)) return { success: false, error: "Files can be up to 15 MB." };
  const path = buildUploadPath(caller.userId, fileName);
  const { data, error } = await caller.supabase.storage.from("finance-files").createSignedUploadUrl(path);
  if (error || !data) return { success: false, error: "Upload failed. Try again." };
  return { success: true, path: data.path, token: data.token };
}

const attachSchema = z.object({
  target: z.enum(FILE_TARGETS),
  targetId: uuid,
  kind: z.enum(FILE_KINDS),
  path: z.string().min(3).max(400),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().max(100),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});

export async function attachFinanceFile(input: z.input<typeof attachSchema>): Promise<({ success: true; duplicates: string[] }) | Fail> {
  const caller = await finCaller();
  if (!caller) return NOT_STAFF;
  const parsed = attachSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: "Upload the file again." };
  const v = parsed.data;
  const res = await rpc(caller.supabase, "fin_add_file", {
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
    return refusal(res);
  }
  revalidateDashboard();
  return { success: true, duplicates: (res.duplicates as string[]) ?? [] };
}

/** Hides a file from the current version; it stays on record. */
export async function removeFinanceFile(fileId: string): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(fileId).success) return { success: false, error: "Not found." };
  const res = await rpc(caller.supabase, "fin_remove_file", { p_file_id: fileId });
  if (!res || res.result !== "ok") return refusal(res);
  revalidateDashboard();
  return { success: true };
}

/** A 5-minute link to view a file the caller is allowed to see. */
export async function getFinanceFileUrl(fileId: string): Promise<({ success: true; url: string }) | Fail> {
  const caller = await finCaller();
  if (!caller) return NOT_STAFF;
  if (!uuid.safeParse(fileId).success) return { success: false, error: "Not found." };
  // RLS decides visibility (fin_sees_file()).
  const { data: file } = await caller.supabase.from("fin_files").select("storage_path").eq("id", fileId).maybeSingle();
  if (!file) return { success: false, error: "Not found." };
  const { data, error } = await createAdminClient().storage.from("finance-files").createSignedUrl(file.storage_path, 60 * 5);
  if (error || !data) return { success: false, error: "Could not open the file." };
  return { success: true, url: data.signedUrl };
}

// ===========================================================================
// Funding (Super Admin; kept for use beyond g-IGNITE).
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

export async function getFunds(): Promise<
  | {
      success: true;
      funders: FunderRow[];
      receipts: FundReceiptRow[];
      budgetPaise: number;
      actualPaise: number;
      committedPaise: number;
    }
  | Fail
> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const { supabase } = caller;
  const [funders, receipts, loaded] = await Promise.all([
    supabase.from("fin_funders").select("id, name, committed_paise, notes").order("name"),
    supabase
      .from("fin_fund_receipts")
      .select("id, funder_id, amount_paise, received_on, mode, reference, notes, recorded_by, fin_files(id)")
      .order("received_on", { ascending: false }),
    loadLines(supabase),
  ]);
  if (funders.error || receipts.error || !loaded) return { success: false, error: "Could not load funding." };
  const names = await profileNames(supabase, (receipts.data ?? []).map((r) => r.recorded_by));
  const funderName = new Map((funders.data ?? []).map((f) => [f.id, f.name]));
  const rows: FundReceiptRow[] = (receipts.data ?? []).map((r) => ({
    id: r.id,
    funder_id: r.funder_id,
    funder_name: funderName.get(r.funder_id) ?? "",
    amount_paise: num(r.amount_paise),
    received_on: r.received_on,
    mode: r.mode,
    reference: r.reference,
    notes: r.notes,
    recorded_by_name: r.recorded_by ? names.get(r.recorded_by) ?? null : null,
    file_count: (r.fin_files ?? []).length,
  }));
  return {
    success: true,
    funders: (funders.data ?? []).map((f) => ({
      ...f,
      committed_paise: num(f.committed_paise),
      received_paise: rows.filter((r) => r.funder_id === f.id).reduce((a, r) => a + r.amount_paise, 0),
    })),
    receipts: rows,
    budgetPaise: loaded.lines.reduce((a, l) => a + l.budget_paise, 0),
    actualPaise: loaded.lines.reduce((a, l) => a + l.actual_paise, 0),
    committedPaise: loaded.lines.reduce((a, l) => a + l.committed_paise, 0),
  };
}

const funderSchema = z.object({
  id: optUuid,
  name: z.string().trim().min(2, "Enter the funder's name.").max(80),
  committedPaise: paise0,
  notes: text(500),
});

export async function saveFunder(input: z.input<typeof funderSchema>): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const parsed = funderSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const { supabase } = caller;
  const row = { name: v.name, committed_paise: v.committedPaise, notes: v.notes || null };
  const res = v.id ? await supabase.from("fin_funders").update(row).eq("id", v.id).select("id") : await supabase.from("fin_funders").insert(row).select("id");
  if (res.error || !res.data?.length) {
    return { success: false, error: res.error?.code === "23505" ? "A funder with that name already exists." : "Could not save the funder." };
  }
  await logAuditEvent(supabase, v.id ? "finance.funder_updated" : "finance.funder_added", {
    targetType: "fin_funder",
    targetId: res.data[0].id,
    targetLabel: v.name,
  });
  revalidateDashboard();
  return { success: true };
}

const receiptSchema = z.object({
  funderId: uuid,
  amountPaise: paise,
  receivedOn: isoDate,
  mode: z.enum(["bank", "upi", "cheque", "cash", "other"]),
  reference: text(100),
  notes: text(500),
});

export async function addFundReceipt(input: z.input<typeof receiptSchema>): Promise<({ success: true; id: string }) | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the details." };
  const v = parsed.data;
  const { data, error } = await caller.supabase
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
  await logAuditEvent(caller.supabase, "finance.funds_received", {
    targetType: "fin_fund_receipt",
    targetId: data.id,
    metadata: { amount: formatINR(v.amountPaise), reference: v.reference },
  });
  revalidateDashboard();
  return { success: true, id: data.id };
}

export async function deleteFundReceipt(id: string): Promise<Ok | Fail> {
  const caller = await finCaller();
  if (!caller?.access.super_admin) return NO_ACCESS;
  if (!uuid.safeParse(id).success) return { success: false, error: "Not found." };
  const { supabase } = caller;
  const { data: files } = await supabase.from("fin_files").select("storage_path").eq("fund_receipt_id", id);
  const { data, error } = await supabase.from("fin_fund_receipts").delete().eq("id", id).select("amount_paise");
  if (error || !data?.length) return { success: false, error: "Could not delete it." };
  if (files?.length) await createAdminClient().storage.from("finance-files").remove(files.map((f) => f.storage_path));
  await logAuditEvent(supabase, "finance.funds_receipt_deleted", {
    targetType: "fin_fund_receipt",
    targetId: id,
    metadata: { amount: formatINR(num(data[0].amount_paise)) },
  });
  revalidateDashboard();
  return { success: true };
}

