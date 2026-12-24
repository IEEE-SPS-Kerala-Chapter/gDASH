"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { setFinanceAccess, updateFinanceSettings, type SettingsData } from "@/app/actions/finance";
import { Field, Select, Switch, TextInput } from "@/components/admin/ui";
import { Notice, Section, SmallButton, Table, Td, When } from "@/components/finance/ui";
import { ACCESS_HINTS, ACCESS_LABELS, INDIAN_STATES, type AccessKind } from "@/lib/finance";

/** Finance → Settings: Budget Owners and Finance's email (Super Admin); who has access (admins too). */
export function SettingsView({ data }: { data: SettingsData }) {
  const router = useRouter();
  const sa = data.access.super_admin;
  const s = data.settings;
  const [v, setV] = useState({
    displayName: s.display_name,
    primaryOwnerId: s.primary_owner_id ?? "",
    alternateOwnerId: s.alternate_owner_id ?? "",
    financeEmail: s.finance_email ?? "",
    homeState: s.home_state,
    submissionsEnabled: s.submissions_enabled,
  });
  const [busy, setBusy] = useState(false);
  const [grant, setGrant] = useState({ userId: "", access: "requester" as AccessKind, committeeId: "" });
  const [showRevoked, setShowRevoked] = useState(false);
  const staffName = new Map(data.staff.map((p) => [p.id, p]));
  const active = data.grants.filter((g) => !g.revoked_at);
  const revoked = data.grants.filter((g) => g.revoked_at);
  const owners = [s.primary_owner_id, s.alternate_owner_id].filter(Boolean);

  async function save() {
    setBusy(true);
    const res = await updateFinanceSettings(v);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Settings saved.");
    router.refresh();
  }

  async function give() {
    if (!grant.userId) return toast.error("Choose a person.");
    setBusy(true);
    const res = await setFinanceAccess({ ...grant, committeeId: grant.access === "committee_lead" ? grant.committeeId : null, grant: true });
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Access given.");
    setGrant({ ...grant, userId: "" });
    router.refresh();
  }

  async function revoke(userId: string, access: AccessKind, committeeId: string | null) {
    const res = await setFinanceAccess({ userId, access, committeeId, grant: false });
    if (!res.success) return toast.error(res.error);
    toast.success("Access removed.");
    router.refresh();
  }

  const ownerWithoutMfa = [v.primaryOwnerId, v.alternateOwnerId].filter((id) => id && !staffName.get(id)?.mfa);

  return (
    <div className="flex flex-col gap-4">
      {sa && (
        <Section title="Budget Owners and Finance">
          <Notice>
            The Budget Owner approves every request, records what Finance paid, verifies bills and closes advances. They cannot raise requests themselves. The alternate acts when the primary
            is away. Both must sign in with two-factor authentication to act.
          </Notice>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Primary Budget Owner">
              <Select value={v.primaryOwnerId} onChange={(e) => setV({ ...v, primaryOwnerId: e.target.value })}>
                <option value="">Not set</option>
                {data.staff.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.mfa ? "" : " (no 2FA yet)"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Alternate Budget Owner (optional)">
              <Select value={v.alternateOwnerId} onChange={(e) => setV({ ...v, alternateOwnerId: e.target.value })}>
                <option value="">None</option>
                {data.staff
                  .filter((p) => p.id !== v.primaryOwnerId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.mfa ? "" : " (no 2FA yet)"}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          {ownerWithoutMfa.length > 0 && <Notice tone="warn">{ownerWithoutMfa.map((id) => staffName.get(id)?.name).join(" and ")} must set up an authenticator app (on their profile) before they can act.</Notice>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Gadgeon Finance email" hint="Where payment emails are addressed. The app never sends them itself.">
              <TextInput type="email" value={v.financeEmail} onChange={(e) => setV({ ...v, financeEmail: e.target.value })} />
            </Field>
            <Field label="Event's GST state" hint="Vendors here charge CGST + SGST; elsewhere IGST.">
              <Select value={v.homeState} onChange={(e) => setV({ ...v, homeState: e.target.value })}>
                {INDIAN_STATES.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Event name in emails and reports">
              <TextInput value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} maxLength={60} />
            </Field>
          </div>
          <div className="flex items-center gap-3 font-ui text-[14px] text-ignite-ink">
            <Switch checked={v.submissionsEnabled} onChange={(x) => setV({ ...v, submissionsEnabled: x })} ariaLabel="Accept new requests" />
            <span>
              Accept new requests {!s.budget_approved_at && <span className="text-ignite-muted">(needs an approved budget and a Budget Owner)</span>}
            </span>
          </div>
          <div>
            <SmallButton tone="primary" busy={busy} onClick={save}>
              Save settings
            </SmallButton>
          </div>
        </Section>
      )}

      <Section title="Who has Finance access">
        <Notice>
          Admins and the Super Admin give access. {Object.entries(ACCESS_LABELS).map(([k, l]) => `${l}: ${ACCESS_HINTS[k as AccessKind].toLowerCase()}.`).join(" ")}
        </Notice>
        <div className="flex flex-col gap-2 lg:flex-row lg:items-end">
          <Field label="Person">
            <Select value={grant.userId} onChange={(e) => setGrant({ ...grant, userId: e.target.value })}>
              <option value="">Choose a staff member…</option>
              {data.staff.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.email}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Access">
            <Select value={grant.access} onChange={(e) => setGrant({ ...grant, access: e.target.value as AccessKind })}>
              {Object.entries(ACCESS_LABELS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          {grant.access === "committee_lead" && (
            <Field label="Committee">
              <Select value={grant.committeeId} onChange={(e) => setGrant({ ...grant, committeeId: e.target.value })}>
                <option value="">Choose…</option>
                {data.committees.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="pb-1">
            <SmallButton tone="primary" busy={busy} disabled={!grant.userId || (grant.access === "committee_lead" && !grant.committeeId)} onClick={give}>
              Give access
            </SmallButton>
          </div>
        </div>
        {grant.access === "requester" && owners.includes(grant.userId) && <Notice tone="danger">A Budget Owner can&apos;t be a requester.</Notice>}
        {grant.access === "committee_lead" && <p className="m-0 font-ui text-[12px] text-ignite-muted">A lead sees the categories linked to their committee (Budget → the committee picker under each category).</p>}
        <Table head={["Person", "Access", "Given by", "Since", ""]} empty={!active.length && <p className="m-0 py-3 font-ui text-[14px] text-ignite-muted">Nobody yet.</p>}>
          {active.map((g) => (
            <tr key={g.id}>
              <Td>{g.user_name}</Td>
              <Td>
                {ACCESS_LABELS[g.access]}
                {g.committee_name ? `: ${g.committee_name}` : ""}
              </Td>
              <Td>{g.granted_by_name ?? "—"}</Td>
              <Td>
                <When value={g.granted_at} />
              </Td>
              <Td>
                <SmallButton tone="danger" onClick={() => revoke(g.user_id, g.access, g.committee_id)}>
                  Remove
                </SmallButton>
              </Td>
            </tr>
          ))}
        </Table>
        {revoked.length > 0 && (
          <button type="button" onClick={() => setShowRevoked(!showRevoked)} className="self-start font-ui text-[13px] font-semibold text-ignite-muted hover:text-ignite-ink">
            {showRevoked ? "Hide" : "Show"} removed access ({revoked.length})
          </button>
        )}
        {showRevoked && (
          <Table head={["Person", "Access", "Given", "Removed"]}>
            {revoked.map((g) => (
              <tr key={g.id}>
                <Td>{g.user_name}</Td>
                <Td>
                  {ACCESS_LABELS[g.access]}
                  {g.committee_name ? `: ${g.committee_name}` : ""}
                </Td>
                <Td>
                  {g.granted_by_name ?? "—"}, <When value={g.granted_at} />
                </Td>
                <Td>
                  {g.revoked_by_name ?? "—"}, <When value={g.revoked_at} />
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
