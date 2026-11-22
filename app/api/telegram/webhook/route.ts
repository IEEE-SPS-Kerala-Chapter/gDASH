import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { telegramSend, tgEscape } from "@/lib/telegram";

/**
 * Telegram webhook. Only Telegram knows the secret (set with setWebhook's
 * secret_token and sent back in X-Telegram-Bot-Api-Secret-Token); anything
 * without it gets 401 before the body is read.
 *
 * It does two things, both needing a one-time code made in gdash:
 *   /start <code>   in a private chat: links that Telegram account to a
 *                   staff member, for personal alerts.
 *   /link <code>    in a group: links the group to a committee, the control
 *                   room or all volunteers.
 * It also forgets a group the bot is removed from. Everything else is ignored.
 */

export const dynamic = "force-dynamic";

const MAX_BODY = 64 * 1024;
const CODE = "([A-Za-z0-9_-]{32})";
const START_RE = new RegExp(`^/start ${CODE}$`);
const LINK_RE = new RegExp(`^/link(?:@[A-Za-z0-9_]{5,32})? ${CODE}$`);

function secretOk(header: string | null): boolean {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const hash = (code: string) => crypto.createHash("sha256").update(code).digest("hex");

type TgChat = { id: number; type: "private" | "group" | "supergroup" | "channel"; title?: string };
type TgUpdate = {
  message?: { text?: string; chat: TgChat; from?: { username?: string; is_bot?: boolean } };
  my_chat_member?: { chat: TgChat; new_chat_member: { status: string } };
};

const PURPOSE_LABEL: Record<string, string> = { control_room: "the control room", all_volunteers: "all volunteers" };

export async function POST(request: NextRequest) {
  if (!secretOk(request.headers.get("x-telegram-bot-api-secret-token"))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY) return NextResponse.json({ ok: true });

  let update: TgUpdate;
  try {
    update = JSON.parse(raw) as TgUpdate;
  } catch {
    return NextResponse.json({ ok: true });
  }

  const admin = createAdminClient();

  // Bot removed from a group: stop sending there.
  const member = update.my_chat_member;
  if (member && ["left", "kicked"].includes(member.new_chat_member?.status) && Number.isSafeInteger(member.chat?.id)) {
    await admin.from("telegram_chats").delete().eq("chat_id", member.chat.id);
    return NextResponse.json({ ok: true });
  }

  const msg = update.message;
  const text = msg?.text?.trim();
  if (!msg || !text || msg.from?.is_bot || !Number.isSafeInteger(msg.chat?.id)) {
    return NextResponse.json({ ok: true });
  }
  const chat = msg.chat;

  if (chat.type === "private") {
    const m = text.match(START_RE);
    if (!m) {
      if (text.startsWith("/start")) {
        await telegramSend(chat.id, "Hi! To get gdash alerts here, open gdash → Operations → My shift and tap <b>Connect Telegram</b>.");
      }
      return NextResponse.json({ ok: true });
    }
    const { data: grant } = await admin.rpc("consume_telegram_code", { p_code_hash: hash(m[1]) });
    const g = grant as { kind: string; profile_id: string | null } | null;
    if (!g || g.kind !== "person" || !g.profile_id) {
      await telegramSend(chat.id, "That link has expired or was already used. Make a new one in gdash → My shift.");
      return NextResponse.json({ ok: true });
    }
    // One Telegram account ↔ one staff member.
    await admin.from("telegram_links").delete().eq("chat_id", chat.id);
    await admin.from("telegram_links").upsert(
      { profile_id: g.profile_id, chat_id: chat.id, username: msg.from?.username?.slice(0, 64) ?? null, linked_at: new Date().toISOString() },
      { onConflict: "profile_id" },
    );
    await telegramSend(chat.id, "✅ Connected. gdash alerts for you will arrive here.");
    return NextResponse.json({ ok: true });
  }

  if (chat.type === "group" || chat.type === "supergroup") {
    const m = text.match(LINK_RE);
    if (!m) return NextResponse.json({ ok: true });
    const { data: grant } = await admin.rpc("consume_telegram_code", { p_code_hash: hash(m[1]) });
    const g = grant as { kind: string; purpose: string; committee_id: string | null; created_by: string | null } | null;
    if (!g || g.kind !== "chat") {
      await telegramSend(chat.id, "That link code has expired or was already used. Make a new one in gdash → Operations → Alerts.");
      return NextResponse.json({ ok: true });
    }
    // Replace whatever this group or this slot was linked to before.
    await admin.from("telegram_chats").delete().eq("chat_id", chat.id);
    if (g.purpose === "committee") await admin.from("telegram_chats").delete().eq("committee_id", g.committee_id!);
    else await admin.from("telegram_chats").delete().eq("purpose", g.purpose);
    const { error } = await admin.from("telegram_chats").insert({
      purpose: g.purpose,
      committee_id: g.committee_id,
      chat_id: chat.id,
      title: chat.title?.slice(0, 128) ?? null,
      linked_by: g.created_by,
    });
    let label = PURPOSE_LABEL[g.purpose] ?? "a committee";
    if (g.committee_id) {
      const { data: c } = await admin.from("committees").select("name").eq("id", g.committee_id).single();
      if (c) label = `the ${c.name} committee`;
    }
    await telegramSend(chat.id, error ? "Could not link this group. Try a new code." : `✅ This group now receives gdash alerts for ${tgEscape(label)}.`);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ ok: true });
}
