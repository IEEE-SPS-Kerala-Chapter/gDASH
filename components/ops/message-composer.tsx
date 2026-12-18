"use client";

import { useState } from "react";
import { toast } from "sonner";
import { sendMessage } from "@/app/actions/messages";
import { Field, Panel, PrimaryButton, SecondaryButton, SectionLabel, Select, TextArea } from "@/components/admin/ui";

export type ComposeTarget = { mode: "new"; to?: string } | { mode: "reply"; replyTo: string; sender: string; title: string };

/**
 * Write a message to the control room, one of your committees, or (reply)
 * the person who sent you an alert. The server re-checks every target.
 */
export function MessageComposer({
  target,
  committees,
  onDone,
}: {
  target: ComposeTarget;
  committees: { id: string; name: string }[];
  onDone: () => void;
}) {
  const [to, setTo] = useState(target.mode === "new" ? (target.to ?? "control_room") : "reply");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    const res =
      target.mode === "reply"
        ? await sendMessage({ to: "reply", replyTo: target.replyTo, text })
        : to === "control_room"
          ? await sendMessage({ to: "control_room", text })
          : await sendMessage({ to: "committee", committeeId: to.slice("committee:".length), text });
    setSending(false);
    if (!res.success) return toast.error(res.error);
    toast.success(`Sent to ${res.people} ${res.people === 1 ? "person" : "people"}.`);
    setText("");
    onDone();
  }

  return (
    <Panel className="border-ignite-magenta/40 px-5 py-5">
      <form onSubmit={send} className="flex flex-col gap-3">
        <SectionLabel>{target.mode === "reply" ? `Reply to ${target.sender}` : "New message"}</SectionLabel>
        {target.mode === "reply" ? (
          <p className="m-0 font-ui text-[13px] text-ignite-muted">About: {target.title}</p>
        ) : (
          <Field label="To">
            <Select value={to} onChange={(e) => setTo(e.target.value)} className="sm:max-w-[360px]">
              <option value="control_room">Control room (all admins)</option>
              {committees.map((c) => (
                <option key={c.id} value={`committee:${c.id}`}>
                  {c.name} committee
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Message" hint={`${text.length}/500`}>
          <TextArea value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={3} autoFocus required />
        </Field>
        <p className="m-0 font-ui text-[12px] text-ignite-muted">
          Don’t include phone numbers or private details: messages can show on lock screens and in Telegram. For
          emergencies, use your walkie-talkie.
        </p>
        <div className="flex flex-wrap gap-2">
          <PrimaryButton type="submit" loading={sending} disabled={sending || !text.trim()} className="sm:w-auto">
            Send
          </PrimaryButton>
          <SecondaryButton type="button" onClick={onDone} disabled={sending}>
            Cancel
          </SecondaryButton>
        </div>
      </form>
    </Panel>
  );
}
