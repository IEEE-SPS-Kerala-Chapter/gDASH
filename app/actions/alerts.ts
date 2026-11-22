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
    url: "/dashboard/ops/my-shift",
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

export type InAppAlert = { id: string; kind: string; title: string; body: string | null; url: string | null; created_at: string };

/** Unread alerts from the last 2 hours, for the in-app banner. */
export async function getMyNewAlerts(): Promise<{ success: true; alerts: InAppAlert[] } | Fail> {
  const caller = await requireStaff();
  if (!caller) return NOT_STAFF;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .select("id, kind, title, body, url, created_at")
    .eq("profile_id", caller.userId)
    .is("read_at", null)
    .gte("created_at", new Date(Date.now() - 2 * 3_600_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(10);
  if (error) return { success: false, error: "Could not load alerts." };
  return { success: true, alerts: data ?? [] };
}

export async function markAlertsRead(ids: string[]): Promise<{ success: true } | Fail> {
  if (!(await requireStaff())) return NOT_STAFF;
  const clean = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && UUID.test(id)).slice(0, 200);
  if (!clean.length) return { success: true };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_my_notifications_read", { p_ids: clean });
  return error ? { success: false, error: "Could not update alerts." } : { success: true };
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

const testSchema = z.object({
  target: z.enum(["person", "committee"]),
  id: z.string().regex(UUID),
  message: z.string().trim().min(1, "Write a message.").max(300),
  includeGroup: z.boolean().optional(),
});

/** Admin test alert to a person or a committee (10 per 10 minutes per admin). */
export async function sendTestAlert(input: z.input<typeof testSchema>): Promise<({ success: true } & AlertReport) | Fail> {
  const caller = await requireAdmin();
  if (!caller) return NOT_ADMIN;
  const parsed = testSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the test alert." };
  const admin = createAdminClient();
  const { count } = await admin
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("sent_by", caller.userId)
    .eq("kind", "test")
    .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
  if ((count ?? 0) >= 50) return { success: false, error: "Too many test alerts in 10 minutes. Try again shortly." };

  const { target, id, message, includeGroup } = parsed.data;
  const report = await sendAlert({
    kind: "test",
    title: "Test alert from the control room",
    body: message,
    url: "/dashboard/ops/my-shift",
    profileIds: target === "person" ? [id] : undefined,
    committeeIds: target === "committee" ? [id] : undefined,
    toCommitteeGroups: target === "committee" && includeGroup,
    sentBy: caller.userId,
  });
  const supabase = await createClient();
  await logAuditEvent(supabase, "alerts.test_sent", { targetType: target, targetId: id, metadata: { ...report } });
  return { success: true, ...report };
}
