import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCallerRole } from "@/app/actions/admin";
import { sendAlert } from "@/lib/notify";
import { isStaffRole } from "@/lib/roles";
import { finMessage, type FinAccess } from "@/lib/finance";

/**
 * Server-only plumbing for the Finance actions (app/actions/finance*.ts).
 * Every action checks the caller here first; the fin_* database functions
 * and RLS check again, so a direct API call can't skip a rule.
 */

export type Fail = { success: false; error: string };
export type Ok = { success: true };
export type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuid = z.string().regex(UUID);
export const optUuid = z.union([uuid, z.literal(""), z.null()]).optional().transform((v) => v || null);
export const paise = z.number().int().positive().max(1_000_000_000_00);
export const paise0 = z.number().int().nonnegative().max(1_000_000_000_00);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const optDate = z.union([isoDate, z.literal(""), z.null()]).optional().transform((v) => v || null);
export const text = (max: number) => z.string().trim().max(max).optional().default("");

export const NO_ACCESS: Fail = { success: false, error: "You don't have access to this part of Finance." };
export const NOT_STAFF: Fail = { success: false, error: "Sign in as staff to continue." };
export const OWNER_2FA: Fail = {
  success: false,
  error: "Budget Owners must sign in with two-factor authentication. Set up an authenticator app, then sign in again.",
};

export type FinCaller = { userId: string; role: string; access: FinAccess; supabase: SupabaseServer };

/** The signed-in staff member and their Finance access, or null. */
export async function finCaller(): Promise<FinCaller | null> {
  const caller = await getCallerRole();
  if (!caller || !isStaffRole(caller.role)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_fin_access");
  if (error || !data) return null;
  return { ...caller, access: data as FinAccess, supabase };
}

export type RpcResult = { result: string; [k: string]: unknown };

export async function rpc(supabase: SupabaseServer, fn: string, args: Record<string, unknown>): Promise<RpcResult | null> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error || !data) {
    if (error) console.error(`${fn} failed:`, error.message);
    return null;
  }
  return data as RpcResult;
}

/** Turns a database refusal into a Fail with words (and the amount left, when there is one). */
export function refusal(res: RpcResult | null, fmt?: (paise: number) => string): Fail {
  let msg = finMessage(res?.result);
  const left = (res?.available_paise ?? res?.left_paise ?? res?.outstanding_paise) as number | undefined;
  if (fmt && typeof left === "number") msg += ` Available: ${fmt(Number(left))}.`;
  return { success: false, error: msg };
}

export async function profileNames(supabase: SupabaseServer, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (!unique.length) return new Map();
  // Names of colleagues only; the admin client avoids per-role profile RLS.
  const { data } = await createAdminClient().from("profiles").select("id, full_name").in("id", unique);
  void supabase;
  return new Map((data ?? []).map((p) => [p.id as string, p.full_name as string]));
}

/** The Budget Owner(s), for alerts. */
export async function ownerIds(): Promise<string[]> {
  const { data } = await createAdminClient().from("fin_settings").select("primary_owner_id, alternate_owner_id").eq("id", 1).maybeSingle();
  return [data?.primary_owner_id, data?.alternate_owner_id].filter((v): v is string => Boolean(v));
}

export function notifyLater(input: Parameters<typeof sendAlert>[0]) {
  after(() =>
    sendAlert(input)
      .then(() => undefined)
      .catch((e) => console.error("finance alert failed:", e)),
  );
}

export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Super Admins, for alerts about budget requests. */
export async function superAdminIds(): Promise<string[]> {
  const { data } = await createAdminClient().from("profiles").select("id").contains("roles", ["super_admin"]);
  return (data ?? []).map((p) => p.id as string);
}
