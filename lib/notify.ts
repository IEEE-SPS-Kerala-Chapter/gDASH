import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/admin";
import { telegramConfigured, telegramSend, tgEscape } from "@/lib/telegram";

/**
 * Sends one alert to people and/or committees, through every channel each
 * person has: the in-app inbox (always), web push (each registered device)
 * and Telegram (personal chat, plus the committee's group if asked).
 *
 * SERVER ONLY, and it uses the service role: callers MUST have checked the
 * caller's permission first. Never put personal details (phone numbers,
 * scores, incident details) in an alert: they reach lock screens and
 * Telegram.
 */

export type AlertKind = "test" | "help" | "nap" | "announcement" | "system" | "message";
export type AlertInput = {
  kind: AlertKind;
  title: string;
  body?: string;
  /** A dashboard path to open on tap, e.g. "/dashboard/ops/my-shift". */
  url?: string;
  profileIds?: string[];
  committeeIds?: string[];
  /** Never deliver to these (e.g. the sender of a message to their own committee). */
  excludeProfileIds?: string[];
  /** Also post to the linked Telegram groups of committeeIds. */
  toCommitteeGroups?: boolean;
  /** Also post to the control-room Telegram group. */
  toControlRoom?: boolean;
  /** Also post to the all-volunteers Telegram group. */
  toAllVolunteersGroup?: boolean;
  sentBy?: string | null;
  /** Who it was addressed to, shown to recipients ("Control room", "Food committee"). */
  audience?: string;
};
export type AlertReport = { people: number; push: number; pushFailed: number; telegram: number; groups: number };

/** Hosts of the browser push services; nothing else is ever POSTed to. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/, /^[a-z0-9.-]+\.notify\.windows\.com$/];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && endpoint.length <= 1000 && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

const SAFE_URL = /^\/dashboard(\/[A-Za-z0-9/_?=&.-]*)?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let vapidReady: boolean | null = null;
function setupVapid(): boolean {
  if (vapidReady !== null) return vapidReady;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || "mailto:gignite@gadgeon.com";
  vapidReady = Boolean(pub && priv);
  if (vapidReady) webpush.setVapidDetails(subject, pub!, priv!);
  return vapidReady;
}

export async function sendAlert(input: AlertInput): Promise<AlertReport> {
  const admin = createAdminClient();
  const title = input.title.trim().slice(0, 120);
  const body = input.body?.trim().slice(0, 500) || null;
  const url = input.url && SAFE_URL.test(input.url) ? input.url : null;
  const report: AlertReport = { people: 0, push: 0, pushFailed: 0, telegram: 0, groups: 0 };
  // Only well-formed ids: committee ids are also placed in a filter string below.
  const committeeIds = (input.committeeIds ?? []).filter((id) => UUID.test(id));

  // Recipients: named people plus every member of the named committees.
  const ids = new Set((input.profileIds ?? []).filter((id) => UUID.test(id)));
  if (committeeIds.length) {
    const { data } = await admin.from("committee_members").select("profile_id").in("committee_id", committeeIds);
    for (const r of data ?? []) ids.add(r.profile_id);
  }
  for (const id of input.excludeProfileIds ?? []) ids.delete(id);
  const people = [...ids];
  report.people = people.length;

  if (people.length) {
    await admin.from("notifications").insert(
      people.map((profile_id) => ({
        profile_id,
        kind: input.kind,
        title,
        body,
        url,
        sent_by: input.sentBy ?? null,
        audience: input.audience?.slice(0, 80) ?? null,
      })),
    );

    // Web push, every device of every recipient.
    if (setupVapid()) {
      const { data: subs } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth, failure_count").in("profile_id", people);
      const payload = JSON.stringify({ title, body, url: url ?? "/dashboard/ops/my-shift", kind: input.kind });
      await Promise.all(
        (subs ?? []).map(async (s) => {
          if (!isAllowedPushEndpoint(s.endpoint)) {
            await admin.from("push_subscriptions").delete().eq("id", s.id);
            return;
          }
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
              TTL: 600,
              urgency: input.kind === "help" || input.kind === "nap" ? "high" : "normal",
              timeout: 8000,
            });
            report.push++;
            await admin.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), failure_count: 0 }).eq("id", s.id);
          } catch (e) {
            report.pushFailed++;
            const status = (e as { statusCode?: number }).statusCode;
            // 404/410: the browser dropped this subscription. Repeated failures: give up on it.
            if (status === 404 || status === 410 || s.failure_count >= 4) await admin.from("push_subscriptions").delete().eq("id", s.id);
            else await admin.from("push_subscriptions").update({ failure_count: s.failure_count + 1 }).eq("id", s.id);
          }
        }),
      );
    }
  }

  // Telegram: personal chats and groups.
  if (telegramConfigured()) {
    let from = "";
    if (input.sentBy && UUID.test(input.sentBy)) {
      const { data: sender } = await admin.from("profiles").select("full_name").eq("id", input.sentBy).maybeSingle();
      if (sender?.full_name) from = `\n<i>From ${tgEscape(sender.full_name)}${input.audience ? ` → ${tgEscape(input.audience)}` : ""}</i>`;
    }
    const html = `<b>${tgEscape(title)}</b>${body ? `\n${tgEscape(body)}` : ""}${from}`;
    if (people.length) {
      const { data: links } = await admin.from("telegram_links").select("chat_id").in("profile_id", people);
      for (const l of links ?? []) if ((await telegramSend(l.chat_id, html)).ok) report.telegram++;
    }
    const groupFilters: string[] = [];
    if (input.toCommitteeGroups && committeeIds.length) groupFilters.push(`committee_id.in.(${committeeIds.join(",")})`);
    if (input.toControlRoom) groupFilters.push("purpose.eq.control_room");
    if (input.toAllVolunteersGroup) groupFilters.push("purpose.eq.all_volunteers");
    if (groupFilters.length) {
      const { data: chats } = await admin.from("telegram_chats").select("chat_id").or(groupFilters.join(","));
      for (const c of chats ?? []) if ((await telegramSend(c.chat_id, html)).ok) report.groups++;
    }
  }

  return report;
}
