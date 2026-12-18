"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCallerRole } from "./admin";
import { canOpenOps } from "@/lib/ops-tabs";
import { logAuditEvent } from "@/lib/audit-log";
import { sendAlert } from "@/lib/notify";

/**
 * Messages from any staff member (volunteers included) to:
 *   - the control room: every admin and super-admin (and the control-room
 *     Telegram group);
 *   - one of THEIR OWN committees (every member, and its Telegram group);
 *   - the sender of an alert they received ("Reply").
 * Nobody can pick an arbitrary person or "everyone" here. Each target is
 * checked on the server; 10 messages per person per 10 minutes.
 */

type Fail = { success: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 10;

const schema = z
  .object({
    to: z.enum(["control_room", "committee", "reply"]),
    committeeId: z.string().regex(UUID).optional(),
    replyTo: z.string().regex(UUID).optional(),
    text: z.string().trim().min(1, "Write a message.").max(500, "Messages can be up to 500 characters."),
  })
  .refine((v) => v.to !== "committee" || v.committeeId, { message: "Pick a committee." })
  .refine((v) => v.to !== "reply" || v.replyTo, { message: "Nothing to reply to." });

export type MessageTargets = { committees: { id: string; name: string }[] };

/** The committees the caller may message (their own). */
export async function getMyMessageTargets(): Promise<({ success: true } & MessageTargets) | Fail> {
  const caller = await getCallerRole();
  if (!caller || !canOpenOps(caller.role)) return { success: false, error: "Only staff can send messages." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_ops_context");
  if (error || !data) return { success: false, error: "Could not load your committees." };
  const committees = ((data as { committees?: { id: string; name: string }[] }).committees ?? []).map((c) => ({ id: c.id, name: c.name }));
  return { success: true, committees };
}

export async function sendMessage(input: z.input<typeof schema>): Promise<{ success: true; people: number } | Fail> {
  const caller = await getCallerRole();
  if (!caller || !canOpenOps(caller.role)) return { success: false, error: "Only staff can send messages." };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check your message." };
  const { to, committeeId, replyTo, text } = parsed.data;

  const admin = createAdminClient();
  const { count } = await admin
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("actor_id", caller.userId)
    .eq("action", "messages.sent")
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if ((count ?? 0) >= LIMIT) return { success: false, error: `You’ve sent ${LIMIT} messages in 10 minutes. Wait a little, or use your walkie-talkie if it’s urgent.` };

  let profileIds: string[] = [];
  let committeeIds: string[] | undefined;
  let audience: string;
  let title: string;
  let toControlRoom = false;

  if (to === "control_room") {
    const { data } = await admin.from("profiles").select("id").overlaps("roles", ["admin", "super_admin"]);
    profileIds = (data ?? []).map((p) => p.id);
    toControlRoom = true;
    audience = "Control room";
    title = "Message to the control room";
  } else if (to === "committee") {
    // The sender must belong to this committee.
    const { data: membership } = await admin
      .from("committee_members")
      .select("committees(name)")
      .eq("committee_id", committeeId!)
      .eq("profile_id", caller.userId)
      .maybeSingle();
    if (!membership) return { success: false, error: "You can only message your own committee." };
    const c = (Array.isArray(membership.committees) ? membership.committees[0] : membership.committees) as { name: string } | null;
    committeeIds = [committeeId!];
    audience = `${c?.name ?? "Your"} committee`;
    title = `Message to the ${audience}`;
  } else {
    // Only the sender of an alert the caller actually received.
    const supabase = await createClient();
    const { data: original } = await supabase
      .from("notifications")
      .select("sent_by, title")
      .eq("id", replyTo!)
      .eq("profile_id", caller.userId)
      .maybeSingle();
    if (!original?.sent_by || original.sent_by === caller.userId) return { success: false, error: "You can’t reply to that one." };
    profileIds = [original.sent_by];
    audience = "Reply";
    title = `Re: ${original.title.replace(/^Re: /, "")}`.slice(0, 120);
  }

  // Don't send people their own message (they still get it if a committee they're in is the target, minus themselves).
  const report = await sendAlert({
    kind: "message",
    title,
    body: text,
    url: "/dashboard/notifications",
    profileIds: profileIds.filter((id) => id !== caller.userId),
    committeeIds,
    excludeProfileIds: [caller.userId],
    toCommitteeGroups: to === "committee",
    toControlRoom,
    sentBy: caller.userId,
    audience,
  });

  const supabase = await createClient();
  await logAuditEvent(supabase, "messages.sent", {
    targetType: to,
    targetId: to === "committee" ? committeeId : to === "reply" ? replyTo : null,
    targetLabel: audience,
    metadata: { recipients: report.people, length: text.length },
  });
  return { success: true, people: report.people };
}
