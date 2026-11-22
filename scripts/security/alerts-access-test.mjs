#!/usr/bin/env node
// Access test for alerts (notifications, push devices, Telegram links).
//
// Run against the DEV project only:   node scripts/security/alerts-access-test.mjs
// Optional webhook checks against a running server:
//   WEBHOOK_BASE=http://localhost:3123 node scripts/security/alerts-access-test.mjs
//
// Creates throwaway staff accounts (…@ops-test.invalid), attacks the tables
// and RPCs directly, checks every answer, and deletes everything it created.
// It refuses to run against production.

import fs from "node:fs";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const PROD_REF = "xekitmuyvfojnmxhvvgt";
const env = Object.fromEntries(
  fs
    .readFileSync(".env.local", "utf8")
    .split("\n")
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
if (!URL_ || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing Supabase keys in .env.local");
if (URL_.includes(PROD_REF)) throw new Error("Refusing to run against production.");

const admin = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Math.random().toString(36).slice(2, 8);
const created = [];
let passes = 0;
let failures = 0;
const check = (name, ok, detail) => {
  ok ? passes++ : failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? `\n      got: ${JSON.stringify(detail)}` : ""}`);
};
const refused = (r) => Boolean(r.error) || (Array.isArray(r.data) && r.data.length === 0);
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const code = () => crypto.randomBytes(24).toString("base64url");

async function makeUser(label, role) {
  const email = `alerts-${label}-${run}@ops-test.invalid`;
  const password = `T3st-${crypto.randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  created.push(data.user.id);
  await admin.from("profiles").upsert({ id: data.user.id, email, role, full_name: `Alerts ${label} ${run}`, must_reset_password: false });
  const client = createClient(URL_, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { error: sErr } = await client.auth.signInWithPassword({ email, password });
  if (sErr) throw sErr;
  return { id: data.user.id, client };
}

const FCM = (n) => `https://fcm.googleapis.com/fcm/send/test-${run}-${n}`;
const KEYS = { p256dh: "B".repeat(87), auth: "A".repeat(22) };

try {
  const adm = await makeUser("admin", "admin");
  const v1 = await makeUser("v1", "volunteer");
  const v2 = await makeUser("v2", "volunteer");
  const anon = createClient(URL_, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  let r;

  // ---- anon --------------------------------------------------------------
  for (const t of ["notifications", "push_subscriptions", "telegram_links", "telegram_chats", "telegram_link_codes"]) {
    r = await anon.from(t).select("*");
    check(`anon cannot read ${t}`, refused(r), r.data?.length);
  }
  for (const [fn, args] of [
    ["register_push_subscription", { p_endpoint: FCM(0), p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_user_agent: "x" }],
    ["my_alert_status", {}],
    ["create_my_telegram_code", { p_code_hash: sha(code()) }],
    ["consume_telegram_code", { p_code_hash: sha(code()) }],
  ]) {
    r = await anon.rpc(fn, args);
    check(`anon cannot call ${fn}`, Boolean(r.error), r.data);
  }

  // ---- push endpoints: SSRF guard ---------------------------------------------
  for (const evil of ["http://169.254.169.254/latest/meta-data/", "https://127.0.0.1/x", "https://evil.example.com/push", "https://fcm.googleapis.com.evil.com/x"]) {
    r = await v1.client.rpc("register_push_subscription", { p_endpoint: evil, p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_user_agent: "x" });
    check(`push endpoint refused: ${evil}`, Boolean(r.error), r.data);
  }
  r = await v1.client.rpc("register_push_subscription", { p_endpoint: FCM(1), p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_user_agent: "x" });
  check("volunteer registers a real push service endpoint", !r.error, r.error?.message);
  r = await v1.client.from("push_subscriptions").select("*");
  check("volunteer cannot read push_subscriptions directly", refused(r), r.data?.length);
  r = await v1.client.rpc("my_alert_status");
  check("my_alert_status counts own device", r.data?.push_devices === 1, r.data);
  r = await v2.client.rpc("my_alert_status");
  check("another volunteer sees 0 devices", r.data?.push_devices === 0, r.data);
  r = await v2.client.rpc("unregister_push_subscription", { p_endpoint: FCM(1) });
  const { count: still } = await admin.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("endpoint", FCM(1));
  check("volunteer cannot remove someone else's device", still === 1, still);
  for (let i = 2; i <= 12; i++) {
    await v1.client.rpc("register_push_subscription", { p_endpoint: FCM(i), p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_user_agent: "x" });
  }
  const { count: devices } = await admin.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("profile_id", v1.id);
  check("at most 10 devices per person", devices === 10, devices);

  // ---- notifications --------------------------------------------------------
  r = await admin.from("notifications").insert({ profile_id: v1.id, kind: "test", title: "bad", url: "https://evil.example.com" });
  check("alert links must stay inside /dashboard", Boolean(r.error), r.status);
  r = await admin.from("notifications").insert({ profile_id: v1.id, kind: "test", title: "bad", url: "//evil.example.com" });
  check("protocol-relative alert links refused", Boolean(r.error), r.status);
  const { data: n1 } = await admin.from("notifications").insert({ profile_id: v1.id, kind: "test", title: `for v1 ${run}`, url: "/dashboard/ops/my-shift" }).select("id").single();
  const { data: n2 } = await admin.from("notifications").insert({ profile_id: v2.id, kind: "test", title: `for v2 ${run}` }).select("id").single();
  r = await v1.client.from("notifications").select("id, title");
  check("volunteer reads only their own alerts", r.data?.length === 1 && r.data[0].id === n1.id, r.data);
  r = await v1.client.from("notifications").insert({ profile_id: v2.id, kind: "help", title: "fake" });
  check("volunteer cannot create alerts", Boolean(r.error), r.status);
  r = await v1.client.from("notifications").update({ title: "edited" }).eq("id", n1.id).select();
  check("volunteer cannot edit alerts", refused(r), r.data);
  await v1.client.rpc("mark_my_notifications_read", { p_ids: [n1.id, n2.id] });
  const { data: reads } = await admin.from("notifications").select("id, read_at").in("id", [n1.id, n2.id]);
  check("marking read works on own alert", Boolean(reads.find((x) => x.id === n1.id)?.read_at), reads);
  check("cannot mark someone else's alert read", !reads.find((x) => x.id === n2.id)?.read_at, reads);

  // ---- Telegram codes --------------------------------------------------------
  r = await v1.client.from("telegram_link_codes").select("*");
  check("volunteer cannot read link codes", refused(r), r.data?.length);
  r = await v1.client.rpc("create_telegram_chat_code", { p_code_hash: sha(code()), p_purpose: "control_room", p_committee_id: null });
  check("volunteer cannot make group link codes", Boolean(r.error), r.data);
  r = await v1.client.rpc("consume_telegram_code", { p_code_hash: sha(code()) });
  check("volunteer cannot spend link codes", Boolean(r.error), r.data);
  r = await v1.client.from("telegram_chats").delete().neq("id", "00000000-0000-0000-0000-000000000000").select();
  check("volunteer cannot delete Telegram groups", refused(r), r.data);

  const mine = code();
  r = await v1.client.rpc("create_my_telegram_code", { p_code_hash: sha(mine) });
  check("volunteer makes their own link code", !r.error, r.error?.message);
  for (let i = 0; i < 4; i++) await v1.client.rpc("create_my_telegram_code", { p_code_hash: sha(code()) });
  r = await v1.client.rpc("create_my_telegram_code", { p_code_hash: sha(code()) });
  check("6th link code in 10 minutes is refused", Boolean(r.error), r.data);
  r = await admin.rpc("consume_telegram_code", { p_code_hash: sha(mine) });
  check("server spends a valid code (for that volunteer)", r.data?.kind === "person" && r.data?.profile_id === v1.id, r.data);
  r = await admin.rpc("consume_telegram_code", { p_code_hash: sha(mine) });
  check("a code works only once", r.data === null, r.data);
  const old = code();
  await admin.from("telegram_link_codes").insert({ code_hash: sha(old), kind: "person", profile_id: v2.id, expires_at: new Date(Date.now() - 1000).toISOString() });
  r = await admin.rpc("consume_telegram_code", { p_code_hash: sha(old) });
  check("an expired code is refused", r.data === null, r.data);

  const grp = code();
  r = await adm.client.rpc("create_telegram_chat_code", { p_code_hash: sha(grp), p_purpose: "control_room", p_committee_id: null });
  check("admin makes a group link code", !r.error, r.error?.message);
  r = await adm.client.from("telegram_chats").select("*");
  check("admin can read Telegram groups", !r.error, r.error?.message);

  // ---- webhook (optional, needs a running server) ---------------------------
  const base = process.env.WEBHOOK_BASE;
  if (base) {
    const post = (headers, body) =>
      fetch(`${base}/api/telegram/webhook`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    let res = await post({}, { message: { text: `/start ${grp}`, chat: { id: 1, type: "private" } } });
    check("webhook without secret → 401", res.status === 401, res.status);
    res = await post({ "X-Telegram-Bot-Api-Secret-Token": "wrong-secret-value" }, {});
    check("webhook with wrong secret → 401", res.status === 401, res.status);
    if (env.TELEGRAM_WEBHOOK_SECRET) {
      const linkCode = code();
      await v2.client.rpc("create_my_telegram_code", { p_code_hash: sha(linkCode) });
      const chatId = 900000000 + Math.floor(Math.random() * 99999);
      res = await post({ "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET }, { message: { text: `/start ${linkCode}`, chat: { id: chatId, type: "private" }, from: { username: "tester" } } });
      const { data: link } = await admin.from("telegram_links").select("profile_id").eq("chat_id", chatId).maybeSingle();
      check("webhook links a person with a valid code", res.status === 200 && link?.profile_id === v2.id, { status: res.status, link });
      res = await post({ "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET }, { message: { text: `/start ${linkCode}`, chat: { id: chatId + 1, type: "private" } } });
      const { data: reuse } = await admin.from("telegram_links").select("profile_id").eq("chat_id", chatId + 1).maybeSingle();
      check("webhook refuses a reused code", !reuse, reuse);
      res = await post({ "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET }, { message: { text: `/link ${grp}`, chat: { id: -chatId, type: "private" } } });
      const { data: wrongPlace } = await admin.from("telegram_chats").select("id").eq("chat_id", -chatId).maybeSingle();
      check("a group code does nothing in a private chat", !wrongPlace, wrongPlace);
      await admin.from("telegram_links").delete().eq("chat_id", chatId);
    }
  } else {
    console.log("(skipping webhook checks: set WEBHOOK_BASE to a running server)");
  }
} catch (e) {
  failures++;
  console.error("ERROR", e.message ?? e);
} finally {
  await admin.from("telegram_link_codes").delete().in("created_by", created);
  await admin.from("telegram_link_codes").delete().in("profile_id", created);
  for (const id of created) {
    await admin.from("profiles").delete().eq("id", id);
    await admin.auth.admin.deleteUser(id);
  }
  const { count } = await admin.from("push_subscriptions").select("id", { count: "exact", head: true }).like("endpoint", `%test-${run}-%`);
  console.log(`\nCleanup: ${count ? `${count} push rows LEFT BEHIND` : "all test data removed"}`);
  console.log(`${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
