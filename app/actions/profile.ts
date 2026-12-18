"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMfaState, mfaSatisfied } from "@/lib/staff-mfa";
import { logAuditEvent } from "@/lib/audit-log";
import { revalidateDashboard } from "@/lib/revalidate-dashboard";
import { isStaffRole, roleLabel } from "@/lib/roles";

export type MyProfile = {
  /** The role they are acting as now. */
  role: "super_admin" | "admin" | "judge" | "volunteer" | "finance" | string;
  /** Every role they hold; more than one means they can switch. */
  roles: string[];
  fullName: string;
  mustResetPassword: boolean;
};

/**
 * The signed-in staff member's own role + name, for branching dashboard UI
 * by role. Null while the session still owes the 2FA code (see
 * lib/staff-mfa.ts).
 */
export async function getMyProfile(): Promise<MyProfile | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, roles, full_name, must_reset_password")
    .eq("id", user.id)
    .single();
  if (!profile) return null;
  const roles: string[] = profile.roles ?? [profile.role];
  if (!mfaSatisfied(await getMfaState(supabase, user), roles)) return null;

  return { role: profile.role, roles, fullName: profile.full_name, mustResetPassword: profile.must_reset_password };
}

/**
 * Switch which of your roles you are acting as (Admin, Judge, ...). Only to
 * a role you hold; the whole dashboard and every database permission then
 * follow that role (profiles.role is the active role, see
 * supabase/migrations/20261219000000_multiple_roles.sql). The service role
 * writes it: staff can't change their own profile row.
 */
export async function switchActiveRole(role: string): Promise<{ success: true } | { success: false; error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Please sign in again." };

  const { data: profile } = await supabase.from("profiles").select("role, roles").eq("id", user.id).single();
  if (!profile) return { success: false, error: "Please sign in again." };
  const roles: string[] = profile.roles ?? [profile.role];
  if (!mfaSatisfied(await getMfaState(supabase, user), roles)) {
    return { success: false, error: "Enter your two-factor code first." };
  }
  if (!isStaffRole(role) || !roles.includes(role)) {
    return { success: false, error: "You don't have that role." };
  }
  if (role === profile.role) return { success: true };

  const { error } = await createAdminClient().from("profiles").update({ role }).eq("id", user.id);
  if (error) return { success: false, error: "Could not switch role. Please try again." };

  await logAuditEvent(supabase, "staff.role_switched", {
    targetType: "profile",
    targetId: user.id,
    metadata: { from: profile.role, to: role, label: roleLabel(role) },
  });
  revalidateDashboard();
  return { success: true };
}
