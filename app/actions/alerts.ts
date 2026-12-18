"use server";

import crypto from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCallerRole } from "./admin";
import { isAdminLevelRole } from "@/lib/roles";
import { canOpenOps } from "@/lib/ops-tabs";
import { logAuditEvent } from "@/lib/audit-log";
import { isAllowedPushEndpoint, sendAlert, type AlertReport } from "@/lib/notify";
import { telegramBotUsername, telegramCall, telegramConfigured } from "@/lib/telegram";
import { STAFF_ROLES } from "@/lib/roles";

/**
 * Alerts (supabase/migrations/20261122010000_ops_alerts.sql): each staff
 * member manages their own devices and Telegram link; admins set up the
 * Telegram bot and groups and send test alerts. Every action checks the
 * caller here; the database checks again.
 */

type Fail = { success: false; error: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireStaff() {
  const caller = await getCallerRole();
  return caller && canOpenOps(caller.role) ? caller : null;
}
async function requireAdmin() {
  const caller = await getCallerRole();
  return caller && isAdminLevelRole(caller.role) ? caller : null;
}
const NOT_STAFF: Fail = { success: false, error: "Only staff can manage alerts." };
const NOT_ADMIN: Fail = { success: false, error: "Only admins can manage alert setup." };

function newCode(): { code: string; hash: string } {
  const code = crypto.randomBytes(24).toString("base64url"); // 32 chars, [A-Za-z0-9_-]
  return { code, hash: crypto.createHash("sha256").update(code).digest("hex") };
}

// ---------------------------------------------------------------------------
// Your own alerts.

export type MyAlertStatus = {
  pushDevices: number;
  telegramLinked: boolean;
  telegramAvailable: boolean;
  vapidPublicKey: string | null;
};

export async function getMyAlertStatus(): Promise<({ success: true } & MyAlertStatus) | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_alert_status");
  if (error || !data) return { success: false, error: "Could not load your alert settings." };
  const d = data as { push_devices: number; telegram_linked: boolean };
  return {
    success: true,
    pushDevices: d.push_devices,
    telegramLinked: d.telegram_linked,
    telegramAvailable: telegramConfigured() && Boolean(telegramBotUsername()),
    vapidPublicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null,
  };
}

const subscriptionSchema = z.object({
  endpoint: z.string().max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

export async function savePushSubscription(sub: unknown, userAgent: string): Promise<{ success: true } | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const parsed = subscriptionSchema.safeParse(sub);
  if (!parsed.success || !isAllowedPushEndpoint(parsed.data.endpoint)) {
    return { success: false, error: "This browser’s push service isn’t supported." };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("register_push_subscription", {
    p_endpoint: parsed.data.endpoint,
    p_p256dh: parsed.data.keys.p256dh,
    p_auth: parsed.data.keys.auth,
    p_user_agent: String(userAgent ?? "").slice(0, 300),
  });
  if (error) return { success: false, error: "Could not turn on notifications." };
  await logAuditEvent(supabase, "alerts.push_enabled");
  return { success: true };
}

export async function removePushSubscription(endpoint: string): Promise<{ success: true } | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const supabase = await createClient();
  const { error } = await supabase.rpc("unregister_push_subscription", { p_endpoint: String(endpoint).slice(0, 1000) });
  if (error) return { success: false, error: "Could not turn off notifications." };
  return { success: true };
}

/** Sends the caller a test alert on every channel they have (3 per 10 minutes). */
export async function sendMeTestAlert(): Promise<({ success: true } & AlertReport) | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const admin = createAdminClient();
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const { count } = await admin
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("sent_by", caller.userId)
    .eq("kind", "test")
    .gte("created_at", since);
  if ((count ?? 0) >= 3) return { success: false, error: "You’ve sent 3 tests in the last 10 minutes. Try again shortly." };
  const report = await sendAlert({
    kind: "test",
    title: "gdash test alert",
    body: "If you can see this, alerts reach you on this device.",
    url: "/dashboard/notifications",
    profileIds: [caller.userId],
    sentBy: caller.userId,
  });
  return { success: true, ...report };
}

export async function createMyTelegramLink(): Promise<{ success: true; url: string } | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const bot = telegramBotUsername();
  if (!telegramConfigured() || !bot) return { success: false, error: "The Telegram bot isn’t set up yet." };
  const { code, hash } = newCode();
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_my_telegram_code", { p_code_hash: hash });
  if (error) {
    return { success: false, error: error.message.includes("too many") ? "Too many link codes. Wait 10 minutes." : "Could not create a link." };
  }
  return { success: true, url: `https://t.me/${bot}?start=${code}` };
}

export async function unlinkMyTelegram(): Promise<{ success: true } | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const supabase = await createClient();
  const { error } = await supabase.rpc("unlink_my_telegram");
  if (error) return { success: false, error: "Could not disconnect Telegram." };
  await logAuditEvent(supabase, "alerts.telegram_unlinked");
  return { success: true };
}

export type InAppAlert = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  url: string | null;
  created_at: string;
  read_at: string | null;
  /** Full name of whoever sent it; null for automatic alerts. */
  sender: string | null;
  /** Who it was addressed to ("Control room", "Food committee", "Reply"). */
  audience: string | null;
  /** True when the caller can reply (someone else sent it). */
  canReply: boolean;
};

type RawAlert = Omit<InAppAlert, "sender" | "canReply"> & {
  sent_by: string | null;
  sender: { full_name: string } | { full_name: string }[] | null;
};
const ALERT_COLUMNS = "id, kind, title, body, url, created_at, read_at, audience, sent_by, sender:profiles!notifications_sent_by_fkey(full_name)";
function toAlert(r: RawAlert, me: string): InAppAlert {
  const s = Array.isArray(r.sender) ? r.sender[0] : r.sender;
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    body: r.body,
    url: r.url,
    created_at: r.created_at,
    read_at: r.read_at,
    sender: s?.full_name ?? null,
    audience: r.audience,
    canReply: Boolean(r.sent_by && r.sent_by !== me),
  };
}

/**
 * For the bell, polled every 20 seconds: the unread count, plus unread
 * alerts from the last 2 hours (the bell shows each once as a banner).
 */
export async function getAlertFeed(): Promise<{ success: true; unread: number; recent: InAppAlert[] } | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const supabase = await createClient();
  const [countQ, recentQ] = await Promise.all([
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("profile_id", caller.userId).is("read_at", null),
    supabase
      .from("notifications")
      .select(ALERT_COLUMNS)
      .eq("profile_id", caller.userId)
      .is("read_at", null)
      .gte("created_at", new Date(Date.now() - 2 * 3_600_000).toISOString())
      .order("created_at", { ascending: true })
      .limit(10),
  ]);
  if (countQ.error || recentQ.error) return { success: false, error: "Could not load alerts." };
  return { success: true, unread: countQ.count ?? 0, recent: ((recentQ.data ?? []) as RawAlert[]).map((r) => toAlert(r, caller.userId)) };
}

const ALERT_KINDS = ["test", "help", "nap", "announcement", "system", "message"] as const;
const PAGE = 30;

/** The Notifications screen: your alerts, newest first, 30 at a time. */
export async function getMyNotifications(opts: { unreadOnly?: boolean; kind?: string; before?: string } = {}): Promise<
  { success: true; items: InAppAlert[]; hasMore: boolean } | Fail
> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const supabase = await createClient();
  let q = supabase.from("notifications").select(ALERT_COLUMNS).eq("profile_id", caller.userId);
  if (opts.unreadOnly) q = q.is("read_at", null);
  if (opts.kind && (ALERT_KINDS as readonly string[]).includes(opts.kind)) q = q.eq("kind", opts.kind);
  if (opts.before && !Number.isNaN(Date.parse(opts.before))) q = q.lt("created_at", new Date(opts.before).toISOString());
  const { data, error } = await q.order("created_at", { ascending: false }).limit(PAGE + 1);
  if (error) return { success: false, error: "Could not load notifications." };
  const rows = ((data ?? []) as RawAlert[]).map((r) => toAlert(r, caller.userId));
  return { success: true, items: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
}

export async function markAlertsRead(ids: string[]): Promise<{ success: true } | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const clean = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && UUID.test(id)).slice(0, 200);
  if (!clean.length) return { success: true };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_my_notifications_read", { p_ids: clean });
  return error ? { success: false, error: "Could not update alerts." } : { success: true };
}

export async function markAllAlertsRead(): Promise<{ success: true } | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const supabase = await createClient();
  const { data, error } = await supabase.from("notifications").select("id").eq("profile_id", caller.userId).is("read_at", null).limit(1000);
  if (error) return { success: false, error: "Could not update alerts." };
  const ids = (data ?? []).map((r) => r.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { error: e } = await supabase.rpc("mark_my_notifications_read", { p_ids: ids.slice(i, i + 200) });
    if (e) return { success: false, error: "Could not update alerts." };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Admin: Telegram setup, coverage, test alerts.

export type AlertsAdminData = {
  telegram: {
    configured: boolean;
    botUsername: string | null;
    webhookUrl: string | null;
    webhookError: string | null;
    pendingUpdates: number;
  };
  chats: { id: string; purpose: string; committeeId: string | null; title: string | null }[];
  committees: { id: string; name: string; members: number; withPush: number; withTelegram: number }[];
  staff: { id: string; full_name: string }[];
};

export async function getAlertsAdmin(): Promise<({ success: true } & AlertsAdminData) | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  const supabase = await createClient();
  const [committeesQ, membersQ, chatsQ, linksQ, staffQ] = await Promise.all([
    supabase.from("committees").select("id, name, sort_order").order("sort_order"),
    supabase.from("committee_members").select("committee_id, profile_id"),
    supabase.from("telegram_chats").select("id, purpose, committee_id, title"),
    supabase.from("telegram_links").select("profile_id"),
    supabase.from("profiles").select("id, full_name").order("full_name"),
  ]);
  if (committeesQ.error || membersQ.error || chatsQ.error || linksQ.error || staffQ.error) {
    return { success: false, error: "Could not load alert setup." };
  }
  // Device counts per person: push_subscriptions has no API access, so read
  // only the owner column with the service role (caller is a confirmed admin).
  const { data: subs } = await createAdminClient().from("push_subscriptions").select("profile_id");
  const withPush = new Set((subs ?? []).map((s) => s.profile_id));
  const withTelegram = new Set((linksQ.data ?? []).map((l) => l.profile_id));

  const committees = (committeesQ.data ?? []).map((c) => {
    const members = (membersQ.data ?? []).filter((m) => m.committee_id === c.id).map((m) => m.profile_id);
    return {
      id: c.id,
      name: c.name,
      members: members.length,
      withPush: members.filter((p) => withPush.has(p)).length,
      withTelegram: members.filter((p) => withTelegram.has(p)).length,
    };
  });

  let webhookUrl: string | null = null;
  let webhookError: string | null = null;
  let pendingUpdates = 0;
  if (telegramConfigured()) {
    const info = await telegramCall<{ url: string; pending_update_count: number; last_error_message?: string }>("getWebhookInfo", {});
    if (info.ok) {
      webhookUrl = info.result.url || null;
      webhookError = info.result.last_error_message ?? null;
      pendingUpdates = info.result.pending_update_count;
    } else {
      webhookError = info.error;
    }
  }

  return {
    success: true,
    telegram: { configured: telegramConfigured(), botUsername: telegramBotUsername(), webhookUrl, webhookError, pendingUpdates },
    chats: (chatsQ.data ?? []).map((c) => ({ id: c.id, purpose: c.purpose, committeeId: c.committee_id, title: c.title })),
    committees,
    staff: staffQ.data ?? [],
  };
}

/** Points the bot at this site's webhook, protected by the secret token. */
export async function connectTelegramWebhook(): Promise<{ success: true; url: string } | Fail> {
  const caller = await requireAdmin();
  if (!caller) return NOT_ADMIN;
  if (!telegramConfigured()) return { success: false, error: "Add TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET first." };
  const host = (await headers()).get("host") ?? "";
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host) || host.startsWith("localhost") || host.startsWith("127.")) {
    return { success: false, error: "Connect the webhook from the deployed staff site, not localhost." };
  }
  const url = `https://${host}/api/telegram/webhook`;
  const res = await telegramCall("setWebhook", {
    url,
    secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "my_chat_member"],
    drop_pending_updates: true,
    max_connections: 10,
  });
  if (!res.ok) return { success: false, error: `Telegram said: ${res.error}` };
  const supabase = await createClient();
  await logAuditEvent(supabase, "alerts.telegram_webhook_set", { metadata: { url } });
  return { success: true, url };
}

/** A one-time "/link CODE" message an admin pastes into a Telegram group. */
export async function createGroupLinkCode(purpose: string, committeeId: string | null): Promise<{ success: true; command: string } | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  const bot = telegramBotUsername();
  if (!telegramConfigured() || !bot) return { success: false, error: "The Telegram bot isn’t set up yet." };
  if (!["committee", "control_room", "all_volunteers"].includes(purpose)) return { success: false, error: "Unknown group type." };
  if (purpose === "committee" && !(committeeId && UUID.test(committeeId))) return { success: false, error: "Pick a committee." };
  const { code, hash } = newCode();
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_telegram_chat_code", {
    p_code_hash: hash,
    p_purpose: purpose,
    p_committee_id: purpose === "committee" ? committeeId : null,
  });
  if (error) return { success: false, error: "Could not create a link code." };
  return { success: true, command: `/link@${bot} ${code}` };
}

export async function unlinkGroup(id: string): Promise<{ success: true } | Fail> {
  if (!(await requireAdmin())) return NOT_ADMIN;
  if (!UUID.test(id)) return { success: false, error: "That group doesn’t exist." };
  const supabase = await createClient();
  const { error } = await supabase.from("telegram_chats").delete().eq("id", id);
  if (error) return { success: false, error: "Could not unlink the group." };
  await logAuditEvent(supabase, "alerts.telegram_group_unlinked", { targetId: id });
  return { success: true };
}

const sendSchema = z
  .object({
    target: z.enum(["everyone", "committee", "person"]),
    id: z.string().regex(UUID).optional(),
    kind: z.enum(["announcement", "test"]),
    title: z.string().trim().min(1, "Give the alert a title.").max(120),
    message: z.string().trim().max(500).optional(),
    includeGroup: z.boolean().optional(),
  })
  .refine((v) => v.target === "everyone" || Boolean(v.id), { message: "Choose who gets it." });

/**
 * Admins send an alert (announcement or test) to everyone, a committee or
 * one person. It lands in each person's Notifications with the sender's
 * name. At most 20 sends per admin per 10 minutes.
 */
export async function sendAdminAlert(input: z.input<typeof sendSchema>): Promise<({ success: true } & AlertReport) | Fail> {
  const caller = await requireAdmin();
  if (!caller) return NOT_ADMIN;
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the alert." };

  const admin = createAdminClient();
  const { count } = await admin
    .from("audit_logs")
    .select("id", { count: "exact", head: true })
    .eq("actor_id", caller.userId)
    .eq("action", "alerts.sent")
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if ((count ?? 0) >= 20) return { success: false, error: "You’ve sent 20 alerts in 10 minutes. Try again shortly." };

  const { target, id, kind, title, message, includeGroup } = parsed.data;
  let profileIds: string[] | undefined;
  if (target === "person") profileIds = [id!];
  if (target === "everyone") {
    const { data } = await admin.from("profiles").select("id").overlaps("roles", [...STAFF_ROLES]);
    profileIds = (data ?? []).map((p) => p.id);
  }
  let audience: string | undefined = target === "everyone" ? "Everyone" : undefined;
  if (target === "committee") {
    const { data: c } = await admin.from("committees").select("name").eq("id", id!).maybeSingle();
    audience = c ? `${c.name} committee` : undefined;
  }
  const report = await sendAlert({
    kind,
    title,
    body: message || undefined,
    url: "/dashboard/notifications",
    audience,
    profileIds,
    committeeIds: target === "committee" ? [id!] : undefined,
    toCommitteeGroups: target === "committee" && includeGroup,
    toAllVolunteersGroup: target === "everyone" && includeGroup,
    sentBy: caller.userId,
  });
  const supabase = await createClient();
  await logAuditEvent(supabase, "alerts.sent", {
    targetType: target,
    targetId: target === "everyone" ? null : id,
    targetLabel: title,
    metadata: { kind, ...report },
  });
  return { success: true, ...report };
}
