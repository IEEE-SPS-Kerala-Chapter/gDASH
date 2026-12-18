"use client";

import { useState } from "react";
import { toast } from "sonner";
import { createStaffAccount, deleteStaffAccount, resetStaffMfa, type StaffAccount } from "@/app/actions/admin";
import { Badge, Field, FormCard, Panel, PrimaryButton, SecondaryButton, SectionLabel, Select, TextInput } from "@/components/admin/ui";
import { ROLE_LABELS } from "@/lib/roles";

const PASSWORD_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

function generatePassword(): string {
  const bytes = new Uint32Array(14);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => PASSWORD_CHARS[b % PASSWORD_CHARS.length]).join("");
}

export function StaffManager({
  staff: initialStaff,
  currentUserId,
}: {
  staff: StaffAccount[];
  /** The signed-in super-admin — their own row gets no Reset 2FA. */
  currentUserId: string | null;
}) {
  const [staff, setStaff] = useState(initialStaff);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("judge");
  const [signInMethod, setSignInMethod] = useState<"google" | "password">("google");
  const [password, setPassword] = useState(() => generatePassword());
  const [submitting, setSubmitting] = useState(false);
  const [justCreated, setJustCreated] = useState<{ email: string; password: string | null } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<StaffAccount | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState<StaffAccount | null>(null);
  const [resetting, setResetting] = useState(false);

  async function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    setSubmitting(true);
    const result = await createStaffAccount({
      email,
      fullName,
      role,
      signInMethod,
      password: signInMethod === "password" ? password : undefined,
    });
    setSubmitting(false);
    if (!result.success) {
      toast.error(result.error);
      return;
    }

    setJustCreated({ email, password: signInMethod === "password" ? password : null });
    setStaff((prev) => [result.account, ...prev]);
    setFullName("");
    setEmail("");
    setRole("judge");
    setPassword(generatePassword());
    toast.success("Account created.");
  }

  async function handleConfirmedDelete() {
    if (!confirmingDelete) return;
    const target = confirmingDelete;
    setDeleting(true);
    const result = await deleteStaffAccount(target.id);
    setDeleting(false);
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    setStaff((prev) => prev.filter((s) => s.id !== target.id));
    setConfirmingDelete(null);
    toast.success("Account deleted.");
  }

  async function handleConfirmedReset() {
    if (!confirmingReset) return;
    const target = confirmingReset;
    setResetting(true);
    const result = await resetStaffMfa(target.id);
    setResetting(false);
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    setStaff((prev) => prev.map((s) => (s.id === target.id ? { ...s, mfaEnabled: false } : s)));
    setConfirmingReset(null);
    toast.success(`Two-factor sign-in reset — ${target.full_name} is asked whether to set it up again at their next sign-in.`);
  }

  async function copyCredentials() {
    if (!justCreated) return;
    try {
      await navigator.clipboard.writeText(
        justCreated.password
          ? `Email: ${justCreated.email}\nPassword: ${justCreated.password}`
          : `Sign in with Google using ${justCreated.email}`,
      );
      toast.success("Copied to clipboard.");
    } catch {
      toast.error("Couldn't copy — select and copy manually.");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {justCreated && (
        <Panel className="border-ignite-ink/40">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-[14px]">
            <div>
              {justCreated.password ? (
                <>
                  <p className="m-0 font-semibold text-ignite-ink">Account created — share these with them yourself:</p>
                  <p className="m-0 text-ignite-muted">
                    {justCreated.email} / {justCreated.password}
                  </p>
                </>
              ) : (
                <>
                  <p className="m-0 font-semibold text-ignite-ink">Account created — no password needed.</p>
                  <p className="m-0 text-ignite-muted">
                    Tell them to open the staff site and use Sign in with Google with {justCreated.email}.
                  </p>
                </>
              )}
            </div>
            <div className="flex gap-2">
              <SecondaryButton type="button" onClick={copyCredentials}>
                Copy
              </SecondaryButton>
              <SecondaryButton type="button" onClick={() => setJustCreated(null)}>
                Dismiss
              </SecondaryButton>
            </div>
          </div>
        </Panel>
      )}

      <FormCard>
        <h2 className="m-0 font-display text-[19px] font-bold text-ignite-ink">Add a staff account</h2>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name">
              <TextInput required value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </Field>
            <Field label="Email">
              <TextInput type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="judge">Judge</option>
                <option value="volunteer">Volunteer</option>
                <option value="finance">Finance Member</option>
                <option value="admin">Admin</option>
              </Select>
            </Field>
            <Field label="How they sign in">
              <Select value={signInMethod} onChange={(e) => setSignInMethod(e.target.value as "google" | "password")}>
                <option value="google">Google only (no password)</option>
                <option value="password">Google or password</option>
              </Select>
            </Field>
            {signInMethod === "password" && (
              <Field label="Temporary password">
                <div className="flex gap-2">
                  <TextInput required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
                  <SecondaryButton type="button" onClick={() => setPassword(generatePassword())}>
                    Generate
                  </SecondaryButton>
                </div>
              </Field>
            )}
          </div>
          <p className="m-0 text-[13px] text-ignite-muted">
            {signInMethod === "google"
              ? "Use the exact email of their Google account (a Gmail address, or a college/work address that has a Google account). They sign in with Google — there's no password to share."
              : "There's no invite email yet — after creating the account, send this email and password to them yourself. They change the password at first sign-in, and can also use Sign in with Google with this email."}
          </p>
          <div className="w-fit">
            <PrimaryButton type="submit" disabled={submitting} loading={submitting}>
              {submitting ? "Creating…" : "Create account"}
            </PrimaryButton>
          </div>
        </form>
      </FormCard>

      <div className="flex flex-col gap-2">
        <SectionLabel>Existing staff ({staff.length})</SectionLabel>
        <Panel className="flex flex-col divide-y divide-ignite-edge/[0.07]">
          {staff.map((s) => (
            <div key={s.id} className="flex flex-col gap-3 p-3 text-[14px]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-ignite-ink">{s.full_name}</div>
                  <div className="text-ignite-muted">{s.email}</div>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Badge variant={s.mfaEnabled ? "success" : "neutral"}>{s.mfaEnabled ? "2FA on" : "2FA not set up"}</Badge>
                  <Badge>{ROLE_LABELS[s.role] ?? s.role}</Badge>
                  {/* Anyone but yourself — including another super-admin, so
                      two super-admins can rescue each other. Your own reset
                      is the SQL step in the 2FA migration (resetStaffMfa
                      refuses your own account too). */}
                  {s.id !== currentUserId && s.mfaEnabled && (
                    <button
                      type="button"
                      aria-label={`Reset two-factor sign-in for ${s.full_name}`}
                      onClick={() => {
                        setConfirmingDelete(null);
                        setConfirmingReset(s);
                      }}
                      className="rounded-[7px] border-[1.5px] border-ignite-edge/[0.25] px-2.5 py-1 font-ui text-[10px] font-bold uppercase tracking-[0.1em] text-ignite-ink-soft transition-colors hover:border-ignite-ink hover:text-ignite-ink"
                    >
                      Reset 2FA
                    </button>
                  )}
                  {/* Super-admin accounts can't be deleted here at all — the
                      server rejects it too (see deleteStaffAccount), this
                      just avoids offering a button that would always fail. */}
                  {s.role !== "super_admin" && (
                    <button
                      type="button"
                      aria-label={`Delete ${s.full_name}`}
                      onClick={() => {
                        setConfirmingReset(null);
                        setConfirmingDelete(s);
                      }}
                      className="rounded-[7px] border-[1.5px] border-ignite-danger/50 px-2.5 py-1 font-ui text-[10px] font-bold uppercase tracking-[0.1em] text-ignite-danger transition-colors hover:border-ignite-danger hover:bg-ignite-danger hover:text-white"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {confirmingReset?.id === s.id && (
                <div className="flex flex-col gap-3 rounded-[10px] border-[1.5px] border-ignite-ink/40 bg-ignite-bg p-4">
                  <span className="text-[14px] leading-[1.55] text-ignite-ink-soft">
                    Reset two-factor sign-in for <span className="font-semibold text-ignite-ink">{s.full_name}</span>? Their
                    authenticator app and backup codes stop working and they&apos;re signed out everywhere. At their next sign-in
                    they set up a new authenticator. Only do this after confirming it&apos;s really them asking.
                  </span>
                  <div className="flex gap-2.5">
                    <button
                      type="button"
                      onClick={handleConfirmedReset}
                      disabled={resetting}
                      className="flex-1 rounded-[9px] bg-ignite-primary px-4 py-2.5 font-display text-[14px] font-medium text-ignite-on-primary transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {resetting ? "Resetting…" : "Reset 2FA"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingReset(null)}
                      disabled={resetting}
                      className="flex-1 rounded-[9px] border-[1.5px] border-ignite-edge/[0.18] bg-ignite-surface px-4 py-2.5 font-display text-[14px] font-medium text-ignite-ink-soft transition-colors hover:border-ignite-ink hover:text-ignite-ink"
                    >
                      Keep
                    </button>
                  </div>
                </div>
              )}

              {confirmingDelete?.id === s.id && (
                <div className="flex flex-col gap-3 rounded-[10px] border-[1.5px] border-ignite-danger bg-ignite-bg p-4">
                  <div className="flex gap-2.5">
                    <span className="mt-0.5 flex h-[18px] w-[18px] flex-none items-center justify-center rounded-full bg-ignite-danger text-[11px] font-bold text-white">
                      !
                    </span>
                    <span className="flex-1 text-[14px] leading-[1.55] text-ignite-ink-soft">
                      Permanently delete <span className="font-semibold text-ignite-ink">{s.full_name}</span>&apos;s{" "}
                      {ROLE_LABELS[s.role] ?? s.role} account?{" "}
                      {s.role === "judge"
                        ? "Any scores they've already submitted are deleted with it, not just the account."
                        : "This cannot be undone."}
                    </span>
                  </div>
                  <div className="flex gap-2.5">
                    <button
                      type="button"
                      onClick={handleConfirmedDelete}
                      disabled={deleting}
                      className="flex-1 rounded-[9px] bg-ignite-danger px-4 py-2.5 font-display text-[14px] font-medium text-white transition-colors hover:bg-ignite-danger/85 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {deleting ? "Deleting…" : "Delete account"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(null)}
                      disabled={deleting}
                      className="flex-1 rounded-[9px] border-[1.5px] border-ignite-edge/[0.18] bg-ignite-surface px-4 py-2.5 font-display text-[14px] font-medium text-ignite-ink-soft transition-colors hover:border-ignite-ink hover:text-ignite-ink"
                    >
                      Keep
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}
