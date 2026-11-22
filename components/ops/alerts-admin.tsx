"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy } from "lucide-react";
import {
  connectTelegramWebhook,
  createGroupLinkCode,
  sendAdminAlert,
  unlinkGroup,
  type AlertsAdminData,
} from "@/app/actions/alerts";
import { Badge, Field, Panel, PrimaryButton, SecondaryButton, SectionLabel, SegmentedToggle, Select, TextArea, TextInput } from "@/components/admin/ui";

export function AlertsAdmin({ data }: { data: AlertsAdminData }) {
  return (
    <div className="flex flex-col gap-4">
      <SendAlertForm data={data} />
      <CoverageTable data={data} />
      <TelegramSetup data={data} />
    </div>
  );
}

// ---------------------------------------------------------------------------
function SendAlertForm({ data }: { data: AlertsAdminData }) {
  const [target, setTarget] = useState<"everyone" | "committee" | "person">("committee");
  const [id, setId] = useState("");
  const [kind, setKind] = useState<"announcement" | "test">("announcement");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [includeGroup, setIncludeGroup] = useState(true);
  const [sending, setSending] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (target !== "everyone" && !id) return toast.error(target === "person" ? "Pick a person." : "Pick a committee.");
    setSending(true);
    const res = await sendAdminAlert({ target, id: id || undefined, kind, title, message, includeGroup });
    setSending(false);
    if (!res.success) return toast.error(res.error);
    toast.success(
      `Sent to ${res.people} ${res.people === 1 ? "person" : "people"}: ${res.push} phone notification${res.push === 1 ? "" : "s"}, ${res.telegram} Telegram message${res.telegram === 1 ? "" : "s"}${res.groups ? `, ${res.groups} group${res.groups === 1 ? "" : "s"}` : ""}.${res.pushFailed ? ` ${res.pushFailed} device(s) didn’t accept it.` : ""}`,
      { duration: 10_000 },
    );
    setTitle("");
    setMessage("");
  }

  const options = target === "person" ? data.staff.map((s) => ({ id: s.id, name: s.full_name })) : data.committees;

  return (
    <Panel className="px-5 py-5">
      <form onSubmit={send} className="flex flex-col gap-3">
        <SectionLabel>Send an alert</SectionLabel>
        <p className="m-0 font-ui text-[13px] text-ignite-muted">
          It appears in each person’s Notifications (the bell) with your name and the time, and as a phone notification
          and Telegram message where they’ve turned those on.
        </p>
        <div className="flex flex-wrap gap-3">
          <SegmentedToggle
            value={target}
            onChange={(v) => {
              setTarget(v);
              setId("");
            }}
            options={[
              { value: "everyone", label: "Everyone" },
              { value: "committee", label: "A committee" },
              { value: "person", label: "One person" },
            ]}
          />
          <SegmentedToggle
            value={kind}
            onChange={setKind}
            options={[
              { value: "announcement", label: "Announcement" },
              { value: "test", label: "Test" },
            ]}
          />
        </div>
        {target !== "everyone" && (
          <Field label={target === "person" ? "Person" : "Committee"}>
            <Select value={id} onChange={(e) => setId(e.target.value)} className="sm:max-w-[360px]">
              <option value="">Choose…</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Title">
          <TextInput
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            placeholder={kind === "test" ? "Test alert" : "Dinner is served at the canteen"}
            required
          />
        </Field>
        <Field label="Message (optional)">
          <TextArea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} rows={3} />
        </Field>
        {target !== "person" && (
          <label className="flex items-center gap-2 font-ui text-[14px] text-ignite-ink-soft">
            <input type="checkbox" checked={includeGroup} onChange={(e) => setIncludeGroup(e.target.checked)} />
            {target === "everyone" ? "Also post in the all-volunteers Telegram group" : "Also post in the committee’s Telegram group"}
          </label>
        )}
        <PrimaryButton type="submit" loading={sending} disabled={sending} className="sm:w-auto sm:self-start">
          Send alert
        </PrimaryButton>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
function CoverageTable({ data }: { data: AlertsAdminData }) {
  const groupFor = (committeeId: string) => data.chats.find((c) => c.purpose === "committee" && c.committeeId === committeeId);
  return (
    <Panel className="flex flex-col gap-3 px-5 py-5">
      <SectionLabel>Who can be reached</SectionLabel>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-collapse font-ui text-[14px]">
          <thead>
            <tr className="text-left text-[12px] uppercase tracking-[0.08em] text-ignite-muted">
              <th className="py-2 pr-3 font-bold">Committee</th>
              <th className="py-2 pr-3 font-bold">People</th>
              <th className="py-2 pr-3 font-bold">Phone alerts on</th>
              <th className="py-2 pr-3 font-bold">Telegram linked</th>
              <th className="py-2 font-bold">Telegram group</th>
            </tr>
          </thead>
          <tbody>
            {data.committees.map((c) => {
              const g = groupFor(c.id);
              return (
                <tr key={c.id} className="border-t border-ignite-edge/[0.08] text-ignite-ink">
                  <td className="py-2 pr-3 font-semibold">{c.name}</td>
                  <td className="py-2 pr-3">{c.members}</td>
                  <td className="py-2 pr-3">
                    <Coverage n={c.withPush} of={c.members} />
                  </td>
                  <td className="py-2 pr-3">
                    <Coverage n={c.withTelegram} of={c.members} />
                  </td>
                  <td className="py-2">{g ? <Badge variant="success">{g.title ?? "Linked"}</Badge> : <span className="text-ignite-muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function Coverage({ n, of }: { n: number; of: number }) {
  if (of === 0) return <span className="text-ignite-muted">—</span>;
  return <Badge variant={n === of ? "success" : n === 0 ? "danger" : "warn"}>{`${n} of ${of}`}</Badge>;
}

// ---------------------------------------------------------------------------
function TelegramSetup({ data }: { data: AlertsAdminData }) {
  const router = useRouter();
  const tg = data.telegram;
  const [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState("control_room");
  const [command, setCommand] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    const res = await connectTelegramWebhook();
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    toast.success("Telegram is connected to this site.");
    router.refresh();
  }

  async function makeCode() {
    setBusy(true);
    const isCommittee = slot.startsWith("committee:");
    const res = await createGroupLinkCode(isCommittee ? "committee" : slot, isCommittee ? slot.slice(10) : null);
    setBusy(false);
    if (!res.success) return toast.error(res.error);
    setCommand(res.command);
  }

  const slotName = (c: AlertsAdminData["chats"][number]) =>
    c.purpose === "control_room"
      ? "Control room"
      : c.purpose === "all_volunteers"
        ? "All volunteers"
        : (data.committees.find((x) => x.id === c.committeeId)?.name ?? "Committee");

  return (
    <Panel className="flex flex-col gap-4 px-5 py-5">
      <SectionLabel>Telegram bot</SectionLabel>
      {!tg.configured ? (
        <p className="m-0 font-ui text-[14px] text-ignite-muted">
          Not set up yet. Add <code>TELEGRAM_BOT_TOKEN</code>, <code>TELEGRAM_BOT_USERNAME</code> and{" "}
          <code>TELEGRAM_WEBHOOK_SECRET</code> to this site’s Vercel environment variables, redeploy, then come back here.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-1 font-ui text-[14px]">
              <span className="text-ignite-ink">
                Bot: <b>{tg.botUsername ? `@${tg.botUsername}` : "username missing"}</b>{" "}
                {tg.webhookUrl ? <Badge variant="success">Connected</Badge> : <Badge variant="warn">Not connected</Badge>}
              </span>
              {tg.webhookError && <span className="text-ignite-danger">Last Telegram error: {tg.webhookError}</span>}
            </div>
            <SecondaryButton type="button" onClick={connect} disabled={busy}>
              {tg.webhookUrl ? "Reconnect" : "Connect to this site"}
            </SecondaryButton>
          </div>

          <div className="flex flex-col gap-2 border-t border-ignite-edge/[0.08] pt-4">
            <span className="font-ui text-[14px] font-semibold text-ignite-ink">Linked groups</span>
            {data.chats.length === 0 ? (
              <span className="font-ui text-[13px] text-ignite-muted">None yet.</span>
            ) : (
              data.chats.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 font-ui text-[14px]">
                  <span>
                    <b>{slotName(c)}</b> → {c.title ?? "group"}
                  </span>
                  <SecondaryButton
                    type="button"
                    onClick={async () => {
                      const res = await unlinkGroup(c.id);
                      if (!res.success) return toast.error(res.error);
                      toast.success("Group unlinked.");
                      router.refresh();
                    }}
                  >
                    Unlink
                  </SecondaryButton>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-col gap-2 border-t border-ignite-edge/[0.08] pt-4">
            <span className="font-ui text-[14px] font-semibold text-ignite-ink">Link a group</span>
            <span className="font-ui text-[13px] text-ignite-muted">
              Add the bot to the Telegram group, make a code here, and send it in the group within 10 minutes. Each code
              works once.
            </span>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select value={slot} onChange={(e) => setSlot(e.target.value)} className="sm:max-w-[320px]">
                <option value="control_room">Control room</option>
                <option value="all_volunteers">All volunteers</option>
                {data.committees.map((c) => (
                  <option key={c.id} value={`committee:${c.id}`}>
                    {c.name} committee
                  </option>
                ))}
              </Select>
              <SecondaryButton type="button" onClick={makeCode} disabled={busy}>
                Make link code
              </SecondaryButton>
            </div>
            {command && (
              <div className="flex items-center gap-2 rounded-xl bg-ignite-lavender px-3 py-2 font-mono text-[13px] text-ignite-ink">
                <span className="min-w-0 flex-1 break-all">{command}</span>
                <button
                  type="button"
                  aria-label="Copy the link command"
                  onClick={() => navigator.clipboard.writeText(command).then(() => toast.success("Copied."))}
                  className="flex-none text-ignite-ink-soft hover:text-ignite-ink"
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
