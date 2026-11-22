"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, X } from "lucide-react";
import {
  assignCommitteeToShift,
  createShift,
  deleteShift,
  removeCommitteeMember,
  setCommitteeMember,
  setShiftAssignment,
  setStaffPhone,
  type RosterCommittee,
  type RosterShift,
  type RosterStaff,
} from "@/app/actions/ops";
import {
  Badge,
  ChipButton,
  Field,
  Panel,
  PrimaryButton,
  SecondaryButton,
  SectionLabel,
  SegmentedToggle,
  Select,
  TextArea,
  TextInput,
} from "@/components/admin/ui";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import { POSITION_LABELS, formatIstRange } from "@/lib/ops-format";
import { roleLabel } from "@/lib/roles";

type Result = { success: true } | { success: false; error: string };
type View = "committees" | "shifts" | "contacts";

export function CommitteesManager({
  staff,
  committees: initialCommittees,
  shifts: initialShifts,
}: {
  staff: RosterStaff[];
  committees: RosterCommittee[];
  shifts: RosterShift[];
}) {
  const [view, setView] = useState<View>("committees");
  const [committees, setCommittees] = useState(initialCommittees);
  const [shifts, setShifts] = useState(initialShifts);
  useEffect(() => setCommittees(initialCommittees), [initialCommittees]);
  useEffect(() => setShifts(initialShifts), [initialShifts]);

  const byId = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);

  // The server actions revalidate the dashboard, which re-renders this page
  // with fresh props.
  async function run(action: () => Promise<Result>, done: string): Promise<boolean> {
    const res = await action();
    if (res.success) toast.success(done);
    else toast.error(res.error);
    return res.success;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="self-start">
        <SegmentedToggle
          value={view}
          onChange={setView}
          options={[
            { value: "committees", label: "Committees" },
            { value: "shifts", label: "Shifts" },
            { value: "contacts", label: "Contacts" },
          ]}
        />
      </div>
      {view === "committees" && <CommitteesView committees={committees} staff={staff} byId={byId} run={run} />}
      {view === "shifts" && <ShiftsView committees={committees} shifts={shifts} staff={staff} byId={byId} run={run} />}
      {view === "contacts" && <ContactsView staff={staff} run={run} />}
    </div>
  );
}

type RunFn = (action: () => Promise<Result>, done: string) => Promise<boolean>;

// ---------------------------------------------------------------------------
function CommitteesView({
  committees,
  staff,
  byId,
  run,
}: {
  committees: RosterCommittee[];
  staff: RosterStaff[];
  byId: Map<string, RosterStaff>;
  run: RunFn;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {committees.map((c) => (
        <CommitteeCard key={c.id} committee={c} staff={staff} byId={byId} run={run} />
      ))}
    </div>
  );
}

function CommitteeCard({
  committee,
  staff,
  byId,
  run,
}: {
  committee: RosterCommittee;
  staff: RosterStaff[];
  byId: Map<string, RosterStaff>;
  run: RunFn;
}) {
  const [person, setPerson] = useState("");
  const [position, setPosition] = useState("volunteer");
  const [saving, setSaving] = useState(false);
  const memberIds = new Set(committee.members.map((m) => m.profile_id));
  const candidates = staff.filter((s) => !memberIds.has(s.id));
  const order = ["gadgeon_professional", "sps_professional", "student_lead", "volunteer"];
  const members = [...committee.members].sort(
    (a, b) => order.indexOf(a.position) - order.indexOf(b.position) || (byId.get(a.profile_id)?.full_name ?? "").localeCompare(byId.get(b.profile_id)?.full_name ?? ""),
  );

  async function add() {
    if (!person) return;
    setSaving(true);
    const ok = await run(() => setCommitteeMember(committee.id, person, position), "Added to the committee.");
    setSaving(false);
    if (ok) setPerson("");
  }

  return (
    <Panel className="flex flex-col gap-3 px-5 py-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 font-display text-[18px] font-bold text-ignite-ink">{committee.name}</h2>
        <span className="font-ui text-[12px] text-ignite-muted">
          {committee.members.length} {committee.members.length === 1 ? "person" : "people"}
          {!committee.under_operations && " · separate entity"}
        </span>
      </div>
      {members.length === 0 ? (
        <p className="m-0 text-[14px] text-ignite-muted">Nobody yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {members.map((m) => {
            const s = byId.get(m.profile_id);
            return (
              <li key={m.profile_id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-ui text-[14px] text-ignite-ink">{s?.full_name ?? "Unknown"}</span>
                <span className="flex flex-none items-center gap-2">
                  <Select
                    aria-label={`Position of ${s?.full_name ?? "member"}`}
                    className="!w-auto !py-1.5 !text-[13px]"
                    value={m.position}
                    onChange={(e) => run(() => setCommitteeMember(committee.id, m.profile_id, e.target.value), "Position updated.")}
                  >
                    {order.map((p) => (
                      <option key={p} value={p}>
                        {POSITION_LABELS[p]}
                      </option>
                    ))}
                  </Select>
                  <ChipButton
                    tone="danger"
                    ariaLabel={`Remove ${s?.full_name ?? "member"} from ${committee.name}`}
                    onClick={() => run(() => removeCommitteeMember(committee.id, m.profile_id), "Removed from the committee.")}
                  >
                    <X className="h-4 w-4" />
                  </ChipButton>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-col gap-2 border-t border-ignite-edge/[0.08] pt-3 sm:flex-row">
        <Select aria-label="Person to add" value={person} onChange={(e) => setPerson(e.target.value)} className="sm:flex-1">
          <option value="">Add a person…</option>
          {candidates.map((s) => (
            <option key={s.id} value={s.id}>
              {s.full_name} ({roleLabel(s.role)})
            </option>
          ))}
        </Select>
        <Select aria-label="Position" value={position} onChange={(e) => setPosition(e.target.value)} className="sm:w-[200px]">
          {order.map((p) => (
            <option key={p} value={p}>
              {POSITION_LABELS[p]}
            </option>
          ))}
        </Select>
        <SecondaryButton type="button" onClick={add} disabled={!person || saving}>
          Add
        </SecondaryButton>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
function ShiftsView({
  committees,
  shifts,
  staff,
  byId,
  run,
}: {
  committees: RosterCommittee[];
  shifts: RosterShift[];
  staff: RosterStaff[];
  byId: Map<string, RosterStaff>;
  run: RunFn;
}) {
  const [filter, setFilter] = useState(committees[0]?.id ?? "");
  const committee = committees.find((c) => c.id === filter);
  const visible = shifts.filter((s) => s.committee_id === filter);

  return (
    <div className="flex flex-col gap-4">
      <Field label="Committee">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="sm:max-w-[320px]">
          {committees.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      {committee && <NewShiftForm key={committee.id} committee={committee} run={run} />}
      {visible.length === 0 ? (
        <Panel className="px-6 py-8 text-center">
          <p className="m-0 text-[14px] text-ignite-muted">No shifts for this committee yet.</p>
        </Panel>
      ) : (
        visible.map((s) => <ShiftRow key={s.id} shift={s} committee={committee} staff={staff} byId={byId} run={run} />)
      )}
    </div>
  );
}

function NewShiftForm({ committee, run }: { committee: RosterCommittee; run: RunFn }) {
  const [title, setTitle] = useState("");
  const [zone, setZone] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const ok = await run(
      () => createShift({ committeeId: committee.id, title, zone, notes, startsAt, endsAt }),
      "Shift added.",
    );
    setSaving(false);
    if (ok) {
      setTitle("");
      setZone("");
      setNotes("");
    }
  }

  return (
    <Panel className="px-5 py-5">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <SectionLabel>New {committee.name} shift</SectionLabel>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Title">
            <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Night crew, nap room (girls)" required />
          </Field>
          <Field label="Zone (optional)">
            <TextInput value={zone} onChange={(e) => setZone(e.target.value)} maxLength={80} placeholder="EI classroom, south quadrangle" />
          </Field>
          <Field label="Starts (India time)">
            <TextInput type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
          </Field>
          <Field label="Ends (India time)">
            <TextInput type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} required />
          </Field>
        </div>
        <Field label="Notes (optional)">
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} rows={2} />
        </Field>
        <PrimaryButton type="submit" loading={saving} disabled={saving} className="sm:w-auto sm:self-start">
          Add shift
        </PrimaryButton>
      </form>
    </Panel>
  );
}

function ShiftRow({
  shift,
  committee,
  staff,
  byId,
  run,
}: {
  shift: RosterShift;
  committee: RosterCommittee | undefined;
  staff: RosterStaff[];
  byId: Map<string, RosterStaff>;
  run: RunFn;
}) {
  const [person, setPerson] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const assigned = new Set(shift.assignees.map((a) => a.profile_id));
  const inCommittee = new Set(committee?.members.map((m) => m.profile_id) ?? []);
  const own = staff.filter((s) => inCommittee.has(s.id) && !assigned.has(s.id));
  const others = staff.filter((s) => !inCommittee.has(s.id) && !assigned.has(s.id));

  return (
    <Panel className="flex flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="font-display text-[16px] font-bold text-ignite-ink">{shift.title}</span>
          <span className="font-ui text-[13px] text-ignite-muted">
            {formatIstRange(shift.starts_at, shift.ends_at)}
            {shift.zone ? ` · ${shift.zone}` : ""}
          </span>
        </div>
        <SecondaryButton type="button" onClick={() => setConfirming(true)}>
          Delete
        </SecondaryButton>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Delete “${shift.title}”?`}
          confirmLabel="Delete shift"
          busy={deleting}
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            setDeleting(true);
            await run(() => deleteShift(shift.id), "Shift deleted.");
            setDeleting(false);
            setConfirming(false);
          }}
        >
          Everyone on this shift is taken off it too.
        </ConfirmDialog>
      )}
      <div className="flex flex-wrap gap-2">
        {shift.assignees.length === 0 && <span className="text-[13px] text-ignite-muted">Nobody on this shift yet.</span>}
        {shift.assignees.map((a) => (
          <span key={a.profile_id} className="flex items-center gap-1.5 rounded-full bg-ignite-lavender px-3 py-1 font-ui text-[13px] text-ignite-ink">
            {a.checked_in_at && <Check className="h-3.5 w-3.5 text-ignite-success" aria-label="Checked in" />}
            {byId.get(a.profile_id)?.full_name ?? "Unknown"}
            <ChipButton
              tone="danger"
              ariaLabel={`Remove ${byId.get(a.profile_id)?.full_name ?? "person"} from this shift`}
              onClick={() => run(() => setShiftAssignment(shift.id, a.profile_id, false), "Removed from the shift.")}
            >
              <X className="h-3.5 w-3.5" />
            </ChipButton>
          </span>
        ))}
      </div>
      {own.length > 0 && committee && (
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton
            type="button"
            onClick={async () => {
              const res = await assignCommitteeToShift(shift.id);
              if (!res.success) return toast.error(res.error);
              toast.success(res.added ? `Added ${res.added} ${res.added === 1 ? "person" : "people"} from ${committee.name}. They’ve been notified.` : "Everyone is already on it.");
            }}
          >
            Add whole {committee.name} committee ({own.length})
          </SecondaryButton>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select aria-label="Person to put on this shift" value={person} onChange={(e) => setPerson(e.target.value)} className="sm:flex-1">
          <option value="">Put someone on this shift…</option>
          {own.length > 0 && (
            <optgroup label={committee ? `${committee.name} committee` : "Committee"}>
              {own.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Other staff">
              {others.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({roleLabel(s.role)})
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        <SecondaryButton
          type="button"
          disabled={!person}
          onClick={async () => {
            if (await run(() => setShiftAssignment(shift.id, person, true), "Added to the shift. They’ve been notified.")) setPerson("");
          }}
        >
          Add
        </SecondaryButton>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
function ContactsView({ staff, run }: { staff: RosterStaff[]; run: RunFn }) {
  return (
    <Panel className="flex flex-col gap-1 px-5 py-4">
      <p className="m-0 pb-2 font-ui text-[13px] text-ignite-muted">
        Numbers are shown only to people in the same committee (under My shift), never to everyone.
      </p>
      {staff.map((s) => (
        <ContactRow key={s.id} person={s} run={run} />
      ))}
    </Panel>
  );
}

function ContactRow({ person, run }: { person: RosterStaff; run: RunFn }) {
  const [phone, setPhone] = useState(person.phone ?? "");
  useEffect(() => setPhone(person.phone ?? ""), [person.phone]);
  const dirty = phone.trim() !== (person.phone ?? "");
  return (
    <div className="flex flex-col gap-2 border-b border-ignite-edge/[0.06] py-2.5 last:border-0 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-ui text-[14px] font-semibold text-ignite-ink">{person.full_name}</span>
        <span className="truncate font-ui text-[12px] text-ignite-muted">
          {roleLabel(person.role)} · {person.email}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <TextInput
          aria-label={`Phone number for ${person.full_name}`}
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+91 98765 43210"
          maxLength={20}
          className="sm:w-[200px]"
        />
        <SecondaryButton type="button" disabled={!dirty} onClick={() => run(() => setStaffPhone(person.id, phone), phone.trim() ? "Number saved." : "Number removed.")}>
          Save
        </SecondaryButton>
        {person.phone && <Badge variant="success">Saved</Badge>}
      </div>
    </div>
  );
}
