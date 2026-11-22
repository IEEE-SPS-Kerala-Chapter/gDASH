#!/usr/bin/env node
// Access test for the Operations features (committees, shifts, My shift).
//
// Run against the DEV project only:   node scripts/security/ops-access-test.mjs
//
// It creates throwaway staff accounts (…@ops-test.invalid), signs in as
// each one, calls the tables and RPCs DIRECTLY with the Supabase client the
// way an attacker would (no server actions in between), checks every
// answer, and deletes everything it created at the end, pass or fail.
// It refuses to run against production.

import fs from "node:fs";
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
const URL = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !ANON || !SERVICE) throw new Error("Missing Supabase keys in .env.local");
if (URL.includes(PROD_REF)) throw new Error("Refusing to run against production.");

const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
const run = Math.random().toString(36).slice(2, 8);
const created = { users: [], shifts: [] };
let failures = 0;
let passes = 0;

function check(name, ok, detail) {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? `\n      got: ${JSON.stringify(detail)}` : ""}`);
}

async function makeUser(label, role) {
  const email = `ops-${label}-${run}@ops-test.invalid`;
  const password = `T3st-${crypto.randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Test ${label}` } });
  if (error) throw error;
  created.users.push(data.user.id);
  const { error: pErr } = await admin
    .from("profiles")
    .upsert({ id: data.user.id, email, role, full_name: `Test ${label} ${run}`, must_reset_password: false }, { onConflict: "id" });
  if (pErr) throw pErr;
  const client = createClient(URL, ANON, { auth: { persistSession: false } });
  const { error: sErr } = await client.auth.signInWithPassword({ email, password });
  if (sErr) throw sErr;
  return { id: data.user.id, client };
}

async function cleanup() {
  for (const id of created.shifts) await admin.from("shifts").delete().eq("id", id);
  for (const id of created.users) {
    await admin.from("profiles").delete().eq("id", id);
    await admin.auth.admin.deleteUser(id);
  }
}

try {
  const { data: committees } = await admin.from("committees").select("id, slug");
  const cid = Object.fromEntries(committees.map((c) => [c.slug, c.id]));
  check("13 committees seeded", committees.length === 13, committees.length);

  const adm = await makeUser("admin", "admin");
  const volA = await makeUser("vol-food", "volunteer");
  const lead = await makeUser("lead-food", "volunteer");
  const volB = await makeUser("vol-design", "volunteer");
  const judge = await makeUser("judge", "judge");
  const anon = createClient(URL, ANON, { auth: { persistSession: false } });

  // Setup through the ADMIN's own session (so admin RLS is exercised too).
  const a = adm.client;
  let r = await a.from("committee_members").insert([
    { committee_id: cid.food, profile_id: volA.id, position: "volunteer" },
    { committee_id: cid.food, profile_id: lead.id, position: "student_lead" },
    { committee_id: cid.design, profile_id: volB.id, position: "volunteer" },
  ]);
  check("admin can add committee members", !r.error, r.error?.message);
  r = await a.from("staff_contacts").insert({ profile_id: lead.id, phone: "+91 98765 43210" });
  check("admin can save a phone number", !r.error, r.error?.message);

  const now = Date.now();
  const iso = (ms) => new Date(now + ms).toISOString();
  r = await a
    .from("shifts")
    .insert([
      { committee_id: cid.food, title: `Test food shift ${run}`, starts_at: iso(-10 * 60_000), ends_at: iso(2 * 3_600_000) },
      { committee_id: cid.design, title: `Test design shift ${run}`, starts_at: iso(-10 * 60_000), ends_at: iso(2 * 3_600_000) },
      { committee_id: cid.food, title: `Test later shift ${run}`, starts_at: iso(5 * 3_600_000), ends_at: iso(7 * 3_600_000) },
    ])
    .select("id, title");
  check("admin can create shifts", !r.error && r.data?.length === 3, r.error?.message);
  const [foodShift, designShift, laterShift] = r.data ?? [];
  created.shifts.push(...(r.data ?? []).map((s) => s.id));
  r = await a.from("shift_assignments").insert([
    { shift_id: foodShift.id, profile_id: volA.id },
    { shift_id: laterShift.id, profile_id: volA.id },
    { shift_id: designShift.id, profile_id: volB.id },
  ]);
  check("admin can assign people to shifts", !r.error, r.error?.message);
  r = await a.from("committees").select("id");
  check("admin reads all 13 committees", r.data?.length === 13, r.data?.length);

  // ---- anon ---------------------------------------------------------------
  for (const t of ["committees", "committee_members", "staff_contacts", "shifts", "shift_assignments"]) {
    r = await anon.from(t).select("*");
    check(`anon cannot read ${t}`, Boolean(r.error) || (r.data ?? []).length === 0, r.data?.length);
  }
  r = await anon.rpc("my_ops_context");
  check("anon cannot call my_ops_context", Boolean(r.error), r.data);
  r = await anon.rpc("check_in_shift", { p_shift_id: foodShift.id });
  check("anon cannot call check_in_shift", Boolean(r.error), r.data);

  // ---- volunteer A: direct table access is closed ---------------------------
  const v = volA.client;
  for (const t of ["committees", "committee_members", "staff_contacts", "shifts", "shift_assignments"]) {
    r = await v.from(t).select("*");
    check(`volunteer cannot read ${t} directly`, Boolean(r.error) || (r.data ?? []).length === 0, r.data?.length);
  }
  r = await v.from("committee_members").insert({ committee_id: cid.finance, profile_id: volA.id, position: "student_lead" });
  check("volunteer cannot add themselves to a committee", Boolean(r.error), r.status);
  r = await v.from("staff_contacts").insert({ profile_id: volA.id, phone: "+91 90000 00000" });
  check("volunteer cannot write phone numbers", Boolean(r.error), r.status);
  r = await v.from("shift_assignments").update({ checked_in_at: new Date().toISOString() }).eq("shift_id", designShift.id).select();
  check("volunteer cannot mark someone else's shift", Boolean(r.error) || (r.data ?? []).length === 0, r.data);
  r = await v.from("shifts").delete().eq("id", foodShift.id).select();
  check("volunteer cannot delete a shift", Boolean(r.error) || (r.data ?? []).length === 0, r.data);
  r = await v.from("committees").update({ name: "Hacked" }).eq("id", cid.food).select();
  check("volunteer cannot rename a committee", Boolean(r.error) || (r.data ?? []).length === 0, r.data);

  // ---- volunteer A: own context only -----------------------------------------
  r = await v.rpc("my_ops_context");
  const ctxA = r.data;
  check("volunteer A gets their context", !r.error && ctxA, r.error?.message);
  check("volunteer A sees only Food", ctxA?.committees?.length === 1 && ctxA.committees[0].slug === "food", ctxA?.committees);
  check(
    "volunteer A sees only their own 2 shifts",
    ctxA?.shifts?.length === 2 && ctxA.shifts.every((s) => s.title.includes("food") || s.title.includes("later")),
    ctxA?.shifts?.map((s) => s.title),
  );
  check(
    "volunteer A sees their Food lead with phone",
    ctxA?.leads?.length === 1 && ctxA.leads[0].phone === "+91 98765 43210",
    ctxA?.leads,
  );

  r = await v.rpc("check_in_shift", { p_shift_id: foodShift.id });
  check("volunteer A checks in to their live shift", r.data?.result === "ok", r.data ?? r.error?.message);
  r = await v.rpc("check_in_shift", { p_shift_id: foodShift.id });
  check("second check-in says already", r.data?.result === "already", r.data);
  r = await v.rpc("check_in_shift", { p_shift_id: designShift.id });
  check("cannot check in to someone else's shift", r.data?.result === "not_assigned", r.data);
  r = await v.rpc("check_in_shift", { p_shift_id: laterShift.id });
  check("cannot check in 5 hours early", r.data?.result === "not_open", r.data);
  r = await v.rpc("check_in_shift", { p_shift_id: "not-a-uuid" });
  check("garbage shift id is rejected", Boolean(r.error), r.data);

  // ---- volunteer B: other committee's phone stays private ----------------------
  r = await volB.client.rpc("my_ops_context");
  check("volunteer B sees only Design", r.data?.committees?.length === 1 && r.data.committees[0].slug === "design", r.data?.committees);
  check("volunteer B does not get the Food lead's phone", (r.data?.leads ?? []).length === 0, r.data?.leads);
  r = await volB.client.from("profiles").select("*").eq("id", lead.id);
  check("profiles row carries no phone column", r.data?.[0] && !("phone" in r.data[0]), r.data?.[0]);

  // ---- judge -----------------------------------------------------------------
  r = await judge.client.rpc("my_ops_context");
  check("judge can open My shift (empty)", !r.error && r.data?.committees?.length === 0, r.data ?? r.error?.message);
  r = await judge.client.from("shifts").select("*");
  check("judge cannot read shifts directly", Boolean(r.error) || (r.data ?? []).length === 0, r.data?.length);

  // ---- admin sees the check-in --------------------------------------------------
  r = await a.from("shift_assignments").select("checked_in_at").eq("shift_id", foodShift.id).eq("profile_id", volA.id).single();
  check("admin sees volunteer A's check-in time", Boolean(r.data?.checked_in_at), r.data);
} catch (e) {
  failures++;
  console.error("ERROR", e.message ?? e);
} finally {
  await cleanup();
  const { data: left } = await admin.from("profiles").select("id").like("email", `%-${run}@ops-test.invalid`);
  console.log(`\nCleanup: ${left?.length ? `${left.length} test profiles LEFT BEHIND` : "all test data removed"}`);
  console.log(`${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
