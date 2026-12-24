import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DashboardShell } from "@/components/admin/dashboard-shell";
import { getMfaState, mfaSatisfied } from "@/lib/staff-mfa";
import { isStaffRole } from "@/lib/roles";
import { hasAnyFinanceAccess, type FinAccess } from "@/lib/finance";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, roles, full_name, must_reset_password, mfa_skipped_at")
    .eq("id", user.id)
    .single();

  // RLS is the real backstop (staff-only SELECT policies on teams/team_members/
  // registrations) — this redirect is just so a non-staff account sees a clean
  // bounce instead of an empty/broken dashboard.
  if (!profile || !isStaffRole(profile.role)) {
    redirect("/");
  }

  // Single gate for everything under /dashboard — a staff member who hasn't
  // reset their (admin-chosen, once-plaintext) initial password yet gets
  // bounced to do that first. /reset-password is a sibling route, not
  // nested under /dashboard, so it isn't itself subject to this check.
  if (profile.must_reset_password) {
    redirect("/reset-password");
  }

  // Then 2FA (lib/staff-mfa.ts): enter the code if there's an authenticator
  // app; the super-admin must set one up; anyone else who hasn't chosen yet
  // is asked once whether to set it up or skip. The database applies the
  // same rule regardless (20261022000000_optional_staff_mfa.sql).
  const mfa = await getMfaState(supabase, user);
  const owesCode = !mfaSatisfied(mfa, profile.roles ?? [profile.role]);
  const notChosenYet = !mfa?.enrolled && !profile.mfa_skipped_at;
  if (owesCode || notChosenYet) {
    redirect("/login/2fa");
  }

  // Finance is granted per person, not by role (lib/finance.ts).
  const { data: finAccess } = await supabase.rpc("my_fin_access");

  return (
    <DashboardShell
      role={profile.role}
      roles={profile.roles ?? [profile.role]}
      name={profile.full_name}
      financeAccess={hasAnyFinanceAccess(finAccess as FinAccess | null)}
    >
      {children}
    </DashboardShell>
  );
}
