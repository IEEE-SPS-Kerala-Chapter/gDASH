"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { MessageSquare, Phone } from "lucide-react";
import { checkInShift, type CommitteeLead, type MyCommittee, type MyShift as Shift } from "@/app/actions/ops";
import { Badge, Panel, PrimaryButton, SectionLabel } from "@/components/admin/ui";
import { POSITION_LABELS, formatIstRange, shiftPhase } from "@/lib/ops-format";

const CHECK_IN_MESSAGES: Record<string, string> = {
  not_assigned: "You're not on this shift.",
  not_open: "Check-in opens 30 minutes before the shift starts.",
};

export function MyShift({ committees, shifts, leads }: { committees: MyCommittee[]; shifts: Shift[]; leads: CommitteeLead[] }) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [checkedIn, setCheckedIn] = useState<Record<string, boolean>>({});

  // Re-evaluate "upcoming / open / live" every 30 seconds.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  async function handleCheckIn(id: string) {
    setBusy(id);
    const res = await checkInShift(id);
    setBusy(null);
    if (!res.success) return toast.error(res.error);
    if (res.result === "ok" || res.result === "already") {
      setCheckedIn((c) => ({ ...c, [id]: true }));
      toast.success(res.result === "ok" ? "You're checked in." : "You were already checked in.");
    } else {
      toast.error(CHECK_IN_MESSAGES[res.result]);
    }
  }

  const active = shifts.filter((s) => shiftPhase(s.starts_at, s.ends_at, now) !== "ended");
  const current = active[0];

  if (committees.length === 0 && shifts.length === 0) {
    return (
      <Panel className="px-6 py-10 text-center">
        <p className="m-0 font-ui text-[15px] text-ignite-muted">
          You haven’t been added to a committee or a shift yet. Ask your student lead or an admin.
        </p>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {current ? (
        <ShiftCard
          shift={current}
          phase={shiftPhase(current.starts_at, current.ends_at, now)}
          highlight
          checkedIn={Boolean(current.checked_in_at) || checkedIn[current.id]}
          busy={busy === current.id}
          onCheckIn={() => handleCheckIn(current.id)}
        />
      ) : (
        <Panel className="px-6 py-6">
          <p className="m-0 font-ui text-[15px] text-ignite-muted">You have no upcoming shifts.</p>
        </Panel>
      )}

      {active.length > 1 && (
        <div className="flex flex-col gap-3">
          <SectionLabel>Later shifts</SectionLabel>
          {active.slice(1).map((s) => (
            <ShiftCard
              key={s.id}
              shift={s}
              phase={shiftPhase(s.starts_at, s.ends_at, now)}
              checkedIn={Boolean(s.checked_in_at) || checkedIn[s.id]}
              busy={busy === s.id}
              onCheckIn={() => handleCheckIn(s.id)}
            />
          ))}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Panel className="flex flex-col gap-3 px-5 py-5">
          <SectionLabel>Your committees</SectionLabel>
          {committees.length === 0 ? (
            <p className="m-0 text-[14px] text-ignite-muted">Not in a committee yet.</p>
          ) : (
            committees.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3">
                <span className="font-ui text-[15px] font-semibold text-ignite-ink">{c.name}</span>
                <Badge>{POSITION_LABELS[c.position] ?? c.position}</Badge>
              </div>
            ))
          )}
        </Panel>
        <Panel className="flex flex-col gap-3 px-5 py-5">
          <div className="flex items-center justify-between gap-2">
            <SectionLabel>Your leads</SectionLabel>
            <Link
              href="/dashboard/notifications?compose=control_room"
              className="flex items-center gap-1.5 rounded-full bg-ignite-lavender px-3 py-1.5 font-ui text-[13px] font-semibold text-ignite-ink"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Message control room
            </Link>
          </div>
          {leads.length === 0 ? (
            <p className="m-0 text-[14px] text-ignite-muted">No leads listed yet.</p>
          ) : (
            leads.map((l, i) => (
              <div key={i} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-ui text-[15px] font-semibold text-ignite-ink">{l.full_name}</span>
                  <span className="font-ui text-[12px] text-ignite-muted">
                    {POSITION_LABELS[l.position] ?? l.position} · {l.committee_name}
                  </span>
                </div>
                {l.phone && (
                  <a
                    href={`tel:${l.phone.replace(/[^\d+]/g, "")}`}
                    className="flex flex-none items-center gap-1.5 rounded-full bg-ignite-lavender px-3 py-1.5 font-ui text-[13px] font-semibold text-ignite-ink"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    Call
                  </a>
                )}
              </div>
            ))
          )}
        </Panel>
      </div>
    </div>
  );
}

function ShiftCard({
  shift,
  phase,
  highlight = false,
  checkedIn,
  busy,
  onCheckIn,
}: {
  shift: Shift;
  phase: ReturnType<typeof shiftPhase>;
  highlight?: boolean;
  checkedIn: boolean;
  busy: boolean;
  onCheckIn: () => void;
}) {
  const label = phase === "live" ? "On now" : phase === "open" ? "Starting soon" : "Upcoming";
  return (
    <Panel className={highlight ? "flex flex-col gap-3 border-ignite-magenta/40 px-6 py-6" : "flex flex-col gap-3 px-5 py-4"}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={phase === "live" ? "success" : phase === "open" ? "warn" : "neutral"}>{label}</Badge>
        <span className="font-ui text-[13px] text-ignite-muted">{shift.committee_name}</span>
      </div>
      <h2 className={highlight ? "m-0 font-display text-[22px] font-bold text-ignite-ink" : "m-0 font-display text-[17px] font-bold text-ignite-ink"}>
        {shift.title}
      </h2>
      <p className="m-0 font-ui text-[15px] text-ignite-ink-soft">
        {formatIstRange(shift.starts_at, shift.ends_at)}
        {shift.zone ? ` · ${shift.zone}` : ""}
      </p>
      {shift.notes && <p className="m-0 whitespace-pre-line font-ui text-[14px] text-ignite-muted">{shift.notes}</p>}
      {checkedIn ? (
        <Badge variant="success" className="self-start">Checked in</Badge>
      ) : (
        (phase === "open" || phase === "live") && (
          <PrimaryButton className="sm:w-auto sm:self-start" loading={busy} disabled={busy} onClick={onCheckIn}>
            Check in
          </PrimaryButton>
        )
      )}
    </Panel>
  );
}
