"use server";

import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getCallerRole } from "./admin";
import { isAdminLevelRole } from "@/lib/roles";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import { canOpenOps } from "@/lib/ops-tabs";
import { sendAlert } from "@/lib/notify";
import { POSITION_LABELS, formatIstRange } from "@/lib/ops-format";

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

/**
 * Tells people they were put on (or taken off) a shift. Sent after the
 * response, so assigning stays fast; the alert names the admin who did it.
 */
async function notifyShiftChange(supabase: SupabaseServer, shiftId: string, profileIds: string[], added: boolean, sentBy: string) {
  if (!profileIds.length) return;
  const { data: shift } = await supabase
    .from("shifts")
    .select("title, zone, starts_at, ends_at, committees(name)")
    .eq("id", shiftId)
    .single();
  if (!shift) return;
  const committee = (Array.isArray(shift.committees) ? shift.committees[0] : shift.committees) as { name: string } | null;
  const when = formatIstRange(shift.starts_at, shift.ends_at);
  after(() =>
    sendAlert({
      kind: "system",
      title: added ? `You’re on a shift: ${shift.title}` : `Taken off a shift: ${shift.title}`,
      body: [when, shift.zone, committee ? `${committee.name} committee` : null].filter(Boolean).join(" · "),
      url: "/dashboard/ops/my-shift",
      profileIds,
      sentBy,
    }).then(() => undefined),
  );
}

/**
 * Ground operations, part 1: committees, shifts and "My shift"
 * (supabase/migrations/20261122000000_ops_committees_shifts.sql).
 *
 * Staff read their own committees, shifts and leads through the
 * my_ops_context() RPC and check in through check_in_shift(); both only
 * act on the caller's own rows. Everything else here is admin-only, and
 * is checked here, then again by RLS (is_admin()).
 */

type Fail = { success: false; error: string };
type Ok = { success: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID);

export type CommitteePosition = "gadgeon_professional" | "sps_professional" | "student_lead" | "volunteer";
const POSITIONS: CommitteePosition[] = ["gadgeon_professional", "sps_professional", "student_lead", "volunteer"];

export type MyCommittee = { id: string; slug: string; name: string; position: CommitteePosition };
export type MyShift = {
  id: string;
  title: string;
  zone: string | null;
  notes: string | null;
  starts_at: string;
  ends_at: string;
  committee_name: string;
  checked_in_at: string | null;
};
export type CommitteeLead = { committee_name: string; full_name: string; position: CommitteePosition; phone: string | null };
export type MyOpsContext = { committees: MyCommittee[]; shifts: MyShift[]; leads: CommitteeLead[] };

/** The signed-in staff member's own committees, shifts and leads. */
export async function getMyOpsContext(): Promise<({ success: true } & MyOpsContext) | Fail> {
  const caller = await getCallerRole();
  if (!caller || !canOpenOps(caller.role)) return { success: false, error: "Only staff can open Operations." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_ops_context");
  if (error || !data) return { success: false, error: "Could not load your shifts." };
  const ctx = data as MyOpsContext;
  return { success: true, committees: ctx.committees ?? [], shifts: ctx.shifts ?? [], leads: ctx.leads ?? [] };
}

export type ShiftCheckInResult = { success: true; result: "ok" | "already" | "not_assigned" | "not_open" } | Fail;

export async function checkInShift(shiftId: string): Promise<ShiftCheckInResult> {
  const caller = await getCallerRole();
  if (!caller || !canOpenOps(caller.role)) return { success: false, error: "Only staff can check in." };
  if (!uuid.safeParse(shiftId).success) return { success: false, error: "That shift doesn't exist." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_in_shift", { p_shift_id: shiftId });
  if (error || !data) return { success: false, error: "Could not check you in." };
  const result = (data as { result: "ok" | "already" | "not_assigned" | "not_open" }).result;
  if (result === "ok") {
    await logAuditEvent(supabase, "ops.shift_checked_in", { targetType: "shift", targetId: shiftId });
    revalidateDashboard();
  }
  return { success: true, result };
}

// ---------------------------------------------------------------------------
// Admin: committees, contacts, shifts.

async function requireAdmin(): Promise<{ userId: string } | null> {
  const caller = await getCallerRole();
  return caller && isAdminLevelRole(caller.role) ? { userId: caller.userId } : null;
}
const NOT_ADMIN: Fail = { success: false, error: "Only admins can manage committees and shifts." };

export type RosterStaff = { id: string; full_name: string; email: string; role: string; phone: string | null };
export type RosterCommittee = {
  id: string;
  slug: string;
  name: string;
  under_operations: boolean;
  members: { profile_id: string; position: CommitteePosition }[];
};
export type RosterShift = {
  id: string;
  committee_id: string;
  title: string;
  zone: string | null;
  notes: string | null;
  starts_at: string;
  ends_at: string;
  assignees: { profile_id: string; checked_in_at: string | null }[];
};
export type OpsRoster = { staff: RosterStaff[]; committees: RosterCommittee[]; shifts: RosterShift[] };

export async function getOpsRoster(): Promise<({ success: true } & OpsRoster) | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  const supabase = await createClient();
  const [staffQ, contactsQ, committeesQ, membersQ, shiftsQ, assignQ] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, role").order("full_name"),
    supabase.from("staff_contacts").select("profile_id, phone"),
    supabase.from("committees").select("id, slug, name, under_operations, sort_order").order("sort_order"),
    supabase.from("committee_members").select("committee_id, profile_id, position"),
    supabase.from("shifts").select("id, committee_id, title, zone, notes, starts_at, ends_at").order("starts_at"),
    supabase.from("shift_assignments").select("shift_id, profile_id, checked_in_at"),
  ]);
  if (staffQ.error || contactsQ.error || committeesQ.error || membersQ.error || shiftsQ.error || assignQ.error) {
    return { success: false, error: "Could not load committees and shifts." };
  }
  const phones = new Map((contactsQ.data ?? []).map((c) => [c.profile_id, c.phone as string]));
  const staff: RosterStaff[] = (staffQ.data ?? []).map((s) => ({ ...s, phone: phones.get(s.id) ?? null }));
  const committees: RosterCommittee[] = (committeesQ.data ?? []).map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    under_operations: c.under_operations,
    members: (membersQ.data ?? [])
      .filter((m) => m.committee_id === c.id)
      .map((m) => ({ profile_id: m.profile_id, position: m.position as CommitteePosition })),
  }));
  const shifts: RosterShift[] = (shiftsQ.data ?? []).map((s) => ({
    ...s,
    assignees: (assignQ.data ?? [])
      .filter((a) => a.shift_id === s.id)
      .map((a) => ({ profile_id: a.profile_id, checked_in_at: a.checked_in_at })),
  }));
  return { success: true, staff, committees, shifts };
}

export async function setCommitteeMember(committeeId: string, profileId: string, position: string): Promise<Ok | Fail> {
  const admin = await requireAdmin();
  if (!admin) return NOT_ADMIN;
  if (!uuid.safeParse(committeeId).success || !uuid.safeParse(profileId).success || !POSITIONS.includes(position as CommitteePosition)) {
    return { success: false, error: "Pick a committee, a person and a position." };
  }
  const supabase = await createClient();
  const { data: before } = await supabase
    .from("committee_members")
    .select("position")
    .eq("committee_id", committeeId)
    .eq("profile_id", profileId)
    .maybeSingle();
  const { error } = await supabase
    .from("committee_members")
    .upsert({ committee_id: committeeId, profile_id: profileId, position, added_by: admin.userId }, { onConflict: "committee_id,profile_id" });
  if (error) return { success: false, error: "Could not save that committee member." };
  if (before?.position !== position) {
    const { data: c } = await supabase.from("committees").select("name").eq("id", committeeId).single();
    const role = POSITION_LABELS[position] ?? position;
    after(() =>
      sendAlert({
        kind: "system",
        title: before ? `Your role in ${c?.name ?? "your committee"} is now ${role}` : `You’re in the ${c?.name ?? ""} committee`.replace("  ", " "),
        body: before ? undefined : `Position: ${role}. Your shifts and leads are under My shift.`,
        url: "/dashboard/ops/my-shift",
        profileIds: [profileId],
        sentBy: admin.userId,
      }).then(() => undefined),
    );
  }
  await logAuditEvent(supabase, "ops.committee_member_set", {
    targetType: "committee",
    targetId: committeeId,
    metadata: { profile_id: profileId, position },
  });
  revalidateDashboard();
  return { success: true };
}

export async function removeCommitteeMember(committeeId: string, profileId: string): Promise<Ok | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  if (!uuid.safeParse(committeeId).success || !uuid.safeParse(profileId).success) {
    return { success: false, error: "That member doesn't exist." };
  }
  const supabase = await createClient();
  const { error } = await supabase.from("committee_members").delete().eq("committee_id", committeeId).eq("profile_id", profileId);
  if (error) return { success: false, error: "Could not remove them." };
  await logAuditEvent(supabase, "ops.committee_member_removed", {
    targetType: "committee",
    targetId: committeeId,
    metadata: { profile_id: profileId },
  });
  const { data: c } = await supabase.from("committees").select("name").eq("id", committeeId).single();
  const sentBy = (await getCallerRole())?.userId ?? null;
  after(() =>
    sendAlert({
      kind: "system",
      title: `You’ve been taken off the ${c?.name ?? ""} committee`.replace("  ", " "),
      url: "/dashboard/ops/my-shift",
      profileIds: [profileId],
      sentBy,
    }).then(() => undefined),
  );
  revalidateDashboard();
  return { success: true };
}

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 -]{6,18}[0-9]$/, "Enter a phone number like +91 98765 43210.");

/** Empty `phone` removes the number. */
export async function setStaffPhone(profileId: string, phone: string): Promise<Ok | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  if (!uuid.safeParse(profileId).success) return { success: false, error: "That person doesn't exist." };
  const supabase = await createClient();
  if (!phone.trim()) {
    const { error } = await supabase.from("staff_contacts").delete().eq("profile_id", profileId);
    if (error) return { success: false, error: "Could not remove the number." };
  } else {
    const parsed = phoneSchema.safeParse(phone);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid phone number." };
    const { error } = await supabase
      .from("staff_contacts")
      .upsert({ profile_id: profileId, phone: parsed.data, updated_at: new Date().toISOString() }, { onConflict: "profile_id" });
    if (error) return { success: false, error: "Could not save the number." };
  }
  await logAuditEvent(supabase, "ops.staff_phone_set", { targetType: "profile", targetId: profileId });
  revalidateDashboard();
  return { success: true };
}

// Shift times are typed in India time (IST, UTC+05:30) from a
// datetime-local field: "2027-01-16T21:30".
const LOCAL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
function istToIso(local: string): string | null {
  if (!LOCAL_DT.test(local)) return null;
  const d = new Date(`${local}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const shiftSchema = z.object({
  committeeId: uuid,
  title: z.string().trim().min(2, "Give the shift a title.").max(80),
  zone: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional(),
  startsAt: z.string(),
  endsAt: z.string(),
});

export async function createShift(input: z.input<typeof shiftSchema>): Promise<Ok | Fail> {
  const admin = await requireAdmin();
  if (!admin) return NOT_ADMIN;
  const parsed = shiftSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the shift details." };
  const startsAt = istToIso(parsed.data.startsAt);
  const endsAt = istToIso(parsed.data.endsAt);
  if (!startsAt || !endsAt) return { success: false, error: "Enter a start and end time." };
  const hours = (Date.parse(endsAt) - Date.parse(startsAt)) / 3_600_000;
  if (hours <= 0 || hours > 24) return { success: false, error: "A shift must end after it starts, within 24 hours." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("shifts")
    .insert({
      committee_id: parsed.data.committeeId,
      title: parsed.data.title,
      zone: parsed.data.zone || null,
      notes: parsed.data.notes || null,
      starts_at: startsAt,
      ends_at: endsAt,
      created_by: admin.userId,
    })
    .select("id")
    .single();
  if (error || !data) return { success: false, error: "Could not add the shift." };
  await logAuditEvent(supabase, "ops.shift_created", { targetType: "shift", targetId: data.id, targetLabel: parsed.data.title });
  revalidateDashboard();
  return { success: true };
}

export async function deleteShift(shiftId: string): Promise<Ok | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  if (!uuid.safeParse(shiftId).success) return { success: false, error: "That shift doesn't exist." };
  const supabase = await createClient();
  const { error } = await supabase.from("shifts").delete().eq("id", shiftId);
  if (error) return { success: false, error: "Could not delete the shift." };
  await logAuditEvent(supabase, "ops.shift_deleted", { targetType: "shift", targetId: shiftId });
  revalidateDashboard();
  return { success: true };
}

export async function setShiftAssignment(shiftId: string, profileId: string, assigned: boolean): Promise<Ok | Fail> {
  const admin = await requireAdmin();
  if (!admin) return NOT_ADMIN;
  if (!uuid.safeParse(shiftId).success || !uuid.safeParse(profileId).success) {
    return { success: false, error: "Pick a shift and a person." };
  }
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("shift_assignments")
    .select("profile_id")
    .eq("shift_id", shiftId)
    .eq("profile_id", profileId)
    .maybeSingle();
  const { error } = assigned
    ? await supabase
        .from("shift_assignments")
        .upsert({ shift_id: shiftId, profile_id: profileId, assigned_by: admin.userId }, { onConflict: "shift_id,profile_id", ignoreDuplicates: true })
    : await supabase.from("shift_assignments").delete().eq("shift_id", shiftId).eq("profile_id", profileId);
  if (error) return { success: false, error: assigned ? "Could not add them to the shift." : "Could not remove them." };
  await logAuditEvent(supabase, assigned ? "ops.shift_assigned" : "ops.shift_unassigned", {
    targetType: "shift",
    targetId: shiftId,
    metadata: { profile_id: profileId },
  });
  // Only tell people about a real change (not a repeat click).
  if (assigned !== Boolean(existing)) await notifyShiftChange(supabase, shiftId, [profileId], assigned, admin.userId);
  revalidateDashboard();
  return { success: true };
}

/** Puts every member of the shift's committee on it, and tells the new ones. */
export async function assignCommitteeToShift(shiftId: string): Promise<{ success: true; added: number } | Fail> {
  const admin = await requireAdmin();
  if (!admin) return NOT_ADMIN;
  if (!uuid.safeParse(shiftId).success) return { success: false, error: "That shift doesn't exist." };
  const supabase = await createClient();
  const { data: shift } = await supabase.from("shifts").select("committee_id").eq("id", shiftId).single();
  if (!shift) return { success: false, error: "That shift doesn't exist." };
  const [{ data: members }, { data: already }] = await Promise.all([
    supabase.from("committee_members").select("profile_id").eq("committee_id", shift.committee_id),
    supabase.from("shift_assignments").select("profile_id").eq("shift_id", shiftId),
  ]);
  const have = new Set((already ?? []).map((a) => a.profile_id));
  const toAdd = (members ?? []).map((m) => m.profile_id).filter((p) => !have.has(p));
  if (!toAdd.length) return { success: true, added: 0 };
  const { error } = await supabase
    .from("shift_assignments")
    .insert(toAdd.map((profile_id) => ({ shift_id: shiftId, profile_id, assigned_by: admin.userId })));
  if (error) return { success: false, error: "Could not add the committee to the shift." };
  await logAuditEvent(supabase, "ops.shift_committee_assigned", { targetType: "shift", targetId: shiftId, metadata: { added: toAdd.length } });
  await notifyShiftChange(supabase, shiftId, toAdd, true, admin.userId);
  revalidateDashboard();
  return { success: true, added: toAdd.length };
}
