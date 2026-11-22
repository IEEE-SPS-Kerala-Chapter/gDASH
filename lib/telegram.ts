/**
 * Minimal Telegram Bot API client. SERVER ONLY: it reads the bot token.
 * Import it only from server actions, route handlers and lib/notify.ts.
 *
 * The Bot API is free. Limits (about 30 messages/second overall, about 20
 * per minute into one group) are far above what the event needs.
 */

export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET);
}

export function telegramBotUsername(): string | null {
  const name = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  return name && /^[A-Za-z0-9_]{5,32}$/.test(name) ? name : null;
}

/** Escape text for parse_mode "HTML". */
export function tgEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function telegramCall<T = unknown>(method: string, payload: Record<string, unknown>): Promise<{ ok: true; result: T } | { ok: false; error: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: "Telegram bot is not configured." };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
    return data.ok ? { ok: true, result: data.result as T } : { ok: false, error: data.description ?? `HTTP ${res.status}` };
  } catch (e) {
    // Never echo the request (it contains the token in the URL).
    return { ok: false, error: e instanceof Error && e.name === "TimeoutError" ? "Telegram timed out." : "Could not reach Telegram." };
  }
}

export function telegramSend(chatId: number | string, html: string) {
  return telegramCall("sendMessage", {
    chat_id: chatId,
    text: html.slice(0, 4000),
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
}
