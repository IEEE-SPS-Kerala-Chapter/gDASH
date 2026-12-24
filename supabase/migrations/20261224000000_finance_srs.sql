-- Finance, rebuilt to the g-IGNITE Finance Management SRS (2026-12-24).
--
-- Replaces the workflow from 20261218000000_finance.sql (one fin_expenses
-- table with a combined status, Finance Members approving, reimbursements)
-- with the SRS model. That workflow only ever ran on staging, so its
-- requests, bills, advances, vendors and files are dropped. The approved
-- budget (fin_categories = categories, fin_budget_lines = subcategories)
-- and funders/funds received are kept.
--
-- Who does what (decided with the team, see the SRS §2.2):
--   * Super Admin (profiles.role = 'super_admin'): settings, the Budget
--     Owner and alternate, the budget, its revisions and reallocations.
--     Never approves anything for being Super Admin.
--   * Budget Owner (fin_settings.primary_owner_id / alternate_owner_id):
--     the only approver; vendors; payment instructions; disbursements,
--     payments and refunds; expenditure verification; closing advances.
--     Never raises requests. Must use 2FA (aal2) to act.
--   * Finance access, given by an admin or the Super Admin (fin_access):
--       requester       raises cash advances, expenditure and direct bills
--       budget_viewer   reads the whole budget
--       committee_lead  reads its committee's budget (fin_categories.committee_id)
--   * Gadgeon Finance has no login: the Budget Owner emails it the
--     generated payment instructions and records what Finance confirms.
--
-- The role `finance` ("Finance Member") is retired. Anyone who held it
-- keeps their account and gets requester + budget_viewer access instead.
--
-- Money is whole paise (bigint), never floating point; currency is INR.
-- Every budget-impacting event writes fin_ledger, which is append-only;
-- balances come from the ledger. Approval, payment, verification and
-- advance lifecycle are separate status columns. Nothing approved is ever
-- deleted: corrections are reversals or adjustments with a reason.
-- fin_audit records every action with old and new values.
--
-- Each function returns {"result": "ok", …} or {"result": "<reason>"} for
-- a refusal the app explains (lib/finance.ts FIN_RESULT_MESSAGES); a
-- caller without access gets 42501.

-- ===========================================================================
-- 0. Drop the old workflow.
-- ===========================================================================

drop function if exists fin_save_expense(uuid, jsonb);
drop function if exists fin_submit_bill(uuid, jsonb);
drop function if exists fin_decide(uuid, text, text);
drop function if exists fin_mark_paid(uuid[], text, text, date);
drop function if exists fin_cancel_expense(uuid, text);
drop function if exists fin_add_file(text, uuid, text, text, text, text, bigint, text);
drop function if exists fin_remove_file(uuid);
drop function if exists fin_request_reallocation(uuid, uuid, bigint, text);
drop function if exists fin_decide_reallocation(uuid, boolean, text);
drop function if exists fin_set_budget_lock(boolean, text);
drop function if exists fin_update_advance(uuid, bigint, boolean);
drop function if exists my_fin_overview();
drop function if exists fin_line_used(uuid, uuid);
drop function if exists fin_line_budget(uuid);
drop view if exists fin_line_status;
drop table if exists fin_files, fin_expense_events, fin_expenses, fin_advances, fin_reallocations, fin_vendors cascade;

-- ===========================================================================
-- 1. Retire the Finance Member role.
-- ===========================================================================

create table if not exists fin_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  access text not null check (access in ('requester', 'budget_viewer', 'committee_lead')),
  committee_id uuid references committees(id) on delete cascade,
  granted_by uuid references profiles(id) on delete set null,
  granted_at timestamptz not null default now(),
  revoked_by uuid references profiles(id) on delete set null,
  revoked_at timestamptz,
  constraint fin_access_committee check ((access = 'committee_lead') = (committee_id is not null))
);
create unique index if not exists fin_access_active_uq
  on fin_access (user_id, access, coalesce(committee_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where revoked_at is null;
create index if not exists fin_access_user_idx on fin_access (user_id) where revoked_at is null;

insert into fin_access (user_id, access)
select p.id, a.access
from profiles p cross join (values ('requester'), ('budget_viewer')) as a(access)
where 'finance' = any(p.roles) or p.role = 'finance'
on conflict do nothing;

-- One statement, so role always stays one of roles (profiles_roles_check).
with fixed as (
  select id,
    case when cardinality(array_remove(roles, 'finance')) = 0 then array['volunteer'] else array_remove(roles, 'finance') end as new_roles
  from profiles
  where 'finance' = any(roles) or role = 'finance'
)
update profiles p
set roles = f.new_roles,
    role = case when p.role = 'finance' then f.new_roles[1] else p.role end
from fixed f
where p.id = f.id;

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin', 'judge', 'volunteer', 'super_admin'));
alter table profiles drop constraint if exists profiles_roles_check;
alter table profiles add constraint profiles_roles_check check (
  cardinality(roles) between 1 and 4
  and roles <@ array['admin', 'judge', 'volunteer', 'super_admin']::text[]
  and role = any(roles)
);

-- 2FA is required for the super-admin (the Budget Owner's own check is in
-- fin_is_owner(): it needs aal2 to act).
create or replace function staff_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or (
      not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = auth.uid() and f.status = 'verified'
      )
      and not exists (
        select 1 from profiles p
        where p.id = auth.uid() and 'super_admin' = any(p.roles)
      )
    )
  );
$$;

create or replace function is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select staff_mfa_ok() and exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin', 'judge', 'volunteer', 'super_admin')
  );
$$;

create or replace function is_staff_account()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin', 'judge', 'volunteer', 'super_admin')
  );
$$;

drop function if exists is_finance() cascade;

-- ===========================================================================
-- 2. Fixed g-IGNITE configuration (one row).
-- ===========================================================================

alter table fin_settings drop column if exists approval_limit_paise;
alter table fin_settings drop column if exists approval_note;
alter table fin_settings rename column budget_locked_at to budget_approved_at;
alter table fin_settings rename column budget_locked_by to budget_approved_by;
alter table fin_settings
  add column if not exists display_name text not null default 'g-IGNITE' check (char_length(btrim(display_name)) between 2 and 60),
  add column if not exists currency text not null default 'INR' check (currency = 'INR'),
  add column if not exists budget_approval_ref text check (budget_approval_ref is null or char_length(budget_approval_ref) <= 120),
  add column if not exists submissions_enabled boolean not null default false,
  add column if not exists primary_owner_id uuid references profiles(id) on delete set null,
  add column if not exists alternate_owner_id uuid references profiles(id) on delete set null,
  add column if not exists finance_email text check (finance_email is null or finance_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column if not exists home_state text not null default 'Kerala' check (char_length(btrim(home_state)) between 2 and 60),
  add column if not exists updated_by uuid references profiles(id) on delete set null;
alter table fin_settings drop constraint if exists fin_settings_owners_distinct;
alter table fin_settings add constraint fin_settings_owners_distinct
  check (alternate_owner_id is null or alternate_owner_id is distinct from primary_owner_id);
alter table fin_settings drop constraint if exists fin_settings_submissions_need_budget;
alter table fin_settings add constraint fin_settings_submissions_need_budget
  check (not submissions_enabled or (budget_approved_at is not null and primary_owner_id is not null));

-- ===========================================================================
-- 3. Who the caller is, for finance.
-- ===========================================================================

create or replace function fin_owner_ids()
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select array_remove(array[primary_owner_id, alternate_owner_id], null) from fin_settings where id = 1;
$$;

-- Budget Owner, signed in with 2FA (aal2).
create or replace function fin_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_staff()
    and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    and auth.uid() = any(coalesce(fin_owner_ids(), '{}'));
$$;

create or replace function fin_has_access(p_access text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_staff() and exists (
    select 1 from fin_access a
    where a.user_id = auth.uid() and a.access = p_access and a.revoked_at is null
  );
$$;

-- Budget Owners never raise requests.
create or replace function fin_is_requester()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_has_access('requester') and not (auth.uid() = any(coalesce(fin_owner_ids(), '{}')));
$$;

-- Sees every transaction (registers, reports): the Budget Owner and the Super Admin.
create or replace function fin_sees_all()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_is_owner() or is_super_admin();
$$;

-- Sees the whole budget.
create or replace function fin_sees_budget()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_sees_all() or fin_has_access('budget_viewer');
$$;

-- Sees this budget line: whole-budget readers, or a committee lead of the
-- line's category's committee.
create or replace function fin_sees_line(p_line_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_sees_budget() or (is_staff() and exists (
    select 1
    from fin_budget_lines l
    join fin_categories c on c.id = l.category_id
    join fin_access a on a.committee_id = c.committee_id
    where l.id = p_line_id and a.user_id = auth.uid() and a.access = 'committee_lead' and a.revoked_at is null
  ));
$$;

create or replace function fin_sees_category(p_category_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_sees_budget() or (is_staff() and exists (
    select 1
    from fin_categories c
    join fin_access a on a.committee_id = c.committee_id
    where c.id = p_category_id and a.user_id = auth.uid() and a.access = 'committee_lead' and a.revoked_at is null
  ));
$$;

-- Everything the app needs to decide which Finance screens to show.
create or replace function my_fin_access()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'owner', case
      when s.primary_owner_id = auth.uid() then 'primary'
      when s.alternate_owner_id = auth.uid() then 'alternate'
    end,
    'owner_ok', fin_is_owner(),
    'requester', fin_is_requester(),
    'budget_viewer', fin_has_access('budget_viewer'),
    'lead_committees', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
      from fin_access a join committees c on c.id = a.committee_id
      where a.user_id = auth.uid() and a.access = 'committee_lead' and a.revoked_at is null
    ), '[]'::jsonb),
    'super_admin', is_super_admin(),
    'admin', is_admin(),
    'submissions_enabled', s.submissions_enabled,
    'budget_approved', s.budget_approved_at is not null
  )
  from fin_settings s where s.id = 1 and is_staff();
$$;

revoke execute on function fin_owner_ids(), fin_is_owner(), fin_has_access(text), fin_is_requester(),
  fin_sees_all(), fin_sees_budget(), fin_sees_line(uuid), fin_sees_category(uuid), my_fin_access() from public, anon;
grant execute on function fin_owner_ids(), fin_is_owner(), fin_has_access(text), fin_is_requester(),
  fin_sees_all(), fin_sees_budget(), fin_sees_line(uuid), fin_sees_category(uuid), my_fin_access() to authenticated;

-- ===========================================================================
-- 4. Audit (append-only) and the shared "never edit history" trigger.
-- ===========================================================================

create table if not exists fin_audit (
  id bigint generated always as identity primary key,
  actor_id uuid references profiles(id) on delete set null,
  action text not null check (char_length(action) between 2 and 60),
  target_type text not null check (char_length(target_type) between 2 and 40),
  target_id uuid,
  from_status text,
  to_status text,
  old_value jsonb,
  new_value jsonb,
  reason text check (reason is null or char_length(reason) <= 1000),
  txn_ref text check (txn_ref is null or char_length(txn_ref) <= 120),
  created_at timestamptz not null default now()
);
create index if not exists fin_audit_target_idx on fin_audit (target_type, target_id, created_at);
create index if not exists fin_audit_created_idx on fin_audit (created_at desc);

create or replace function fin_block_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end;
$$;
revoke execute on function fin_block_change() from public, anon, authenticated;

drop trigger if exists fin_audit_append_only on fin_audit;
create trigger fin_audit_append_only before update or delete on fin_audit
  for each row execute function fin_block_change();

create or replace function fin_log(
  p_action text, p_target_type text, p_target_id uuid,
  p_from text default null, p_to text default null,
  p_reason text default null, p_old jsonb default null, p_new jsonb default null, p_txn_ref text default null
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into fin_audit (actor_id, action, target_type, target_id, from_status, to_status, reason, old_value, new_value, txn_ref)
  values (auth.uid(), p_action, p_target_type, p_target_id, p_from, p_to, left(p_reason, 1000), p_old, p_new, left(p_txn_ref, 120));
$$;
revoke execute on function fin_log(text, text, uuid, text, text, text, jsonb, jsonb, text) from public, anon, authenticated;

-- fin_access changes are audited too.
create or replace function fin_access_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform fin_log('access_granted', 'user', new.user_id, null, new.access, null, null, to_jsonb(new));
  elsif new.revoked_at is not null and old.revoked_at is null then
    perform fin_log('access_revoked', 'user', new.user_id, new.access, null, null, to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end;
$$;
revoke execute on function fin_access_audit() from public, anon, authenticated;
drop trigger if exists fin_access_audit on fin_access;
create trigger fin_access_audit after insert or update on fin_access
  for each row execute function fin_access_audit();

-- Give or take away finance access: admins and the Super Admin.
create or replace function fin_set_access(p_user uuid, p_access text, p_committee uuid, p_grant boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_access not in ('requester', 'budget_viewer', 'committee_lead')
     or (p_access = 'committee_lead') <> (p_committee is not null) then
    return jsonb_build_object('result', 'bad_access');
  end if;
  if not exists (select 1 from profiles where id = p_user and role in ('admin', 'judge', 'volunteer', 'super_admin')) then
    return jsonb_build_object('result', 'not_found');
  end if;
  if p_grant then
    if p_access = 'requester' and p_user = any(coalesce(fin_owner_ids(), '{}')) then
      return jsonb_build_object('result', 'owner_cannot_request');
    end if;
    if p_committee is not null and not exists (select 1 from committees where id = p_committee) then
      return jsonb_build_object('result', 'not_found');
    end if;
    insert into fin_access (user_id, access, committee_id, granted_by)
    values (p_user, p_access, p_committee, auth.uid())
    on conflict do nothing;
  else
    update fin_access set revoked_at = now(), revoked_by = auth.uid()
    where user_id = p_user and access = p_access
      and committee_id is not distinct from p_committee and revoked_at is null;
  end if;
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Settings: Super Admin only.
--   p: display_name, submissions_enabled, primary_owner_id,
--      alternate_owner_id, finance_email, home_state.
create or replace function fin_update_settings(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old fin_settings%rowtype;
  v_new fin_settings%rowtype;
  v_primary uuid := nullif(p ->> 'primary_owner_id', '')::uuid;
  v_alt uuid := nullif(p ->> 'alternate_owner_id', '')::uuid;
begin
  if not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_old from fin_settings where id = 1 for update;
  v_new := v_old;

  if p ? 'primary_owner_id' then v_new.primary_owner_id := v_primary; end if;
  if p ? 'alternate_owner_id' then v_new.alternate_owner_id := v_alt; end if;
  if v_new.alternate_owner_id is not null and v_new.primary_owner_id is null then
    return jsonb_build_object('result', 'need_primary');
  end if;
  if v_new.alternate_owner_id = v_new.primary_owner_id then
    return jsonb_build_object('result', 'same_owner');
  end if;
  if exists (
    select 1 from unnest(array_remove(array[v_new.primary_owner_id, v_new.alternate_owner_id], null)) o(id)
    where not exists (select 1 from profiles where id = o.id and role in ('admin', 'judge', 'volunteer', 'super_admin'))
  ) then
    return jsonb_build_object('result', 'not_found');
  end if;

  if p ? 'display_name' then v_new.display_name := btrim(p ->> 'display_name'); end if;
  if p ? 'finance_email' then v_new.finance_email := nullif(btrim(p ->> 'finance_email'), ''); end if;
  if p ? 'home_state' then v_new.home_state := btrim(p ->> 'home_state'); end if;
  if p ? 'submissions_enabled' then v_new.submissions_enabled := (p ->> 'submissions_enabled')::boolean; end if;

  if v_new.submissions_enabled and v_new.budget_approved_at is null then
    return jsonb_build_object('result', 'need_budget');
  end if;
  if v_new.submissions_enabled and v_new.primary_owner_id is null then
    return jsonb_build_object('result', 'need_owner');
  end if;

  update fin_settings set
    display_name = v_new.display_name,
    finance_email = v_new.finance_email,
    home_state = v_new.home_state,
    submissions_enabled = v_new.submissions_enabled,
    primary_owner_id = v_new.primary_owner_id,
    alternate_owner_id = v_new.alternate_owner_id,
    updated_by = auth.uid(),
    updated_at = now()
  where id = 1
  returning * into v_new;

  -- A Budget Owner never raises requests: their requester access ends.
  update fin_access set revoked_at = now(), revoked_by = auth.uid()
  where access = 'requester' and revoked_at is null
    and user_id = any(array_remove(array[v_new.primary_owner_id, v_new.alternate_owner_id], null));

  perform fin_log('settings_changed', 'settings', null, null, null, null,
    to_jsonb(v_old) - 'updated_at', to_jsonb(v_new) - 'updated_at');
  return jsonb_build_object('result', 'ok');
end;
$$;

revoke execute on function fin_set_access(uuid, text, uuid, boolean), fin_update_settings(jsonb) from public, anon;
grant execute on function fin_set_access(uuid, text, uuid, boolean), fin_update_settings(jsonb) to authenticated;

-- ===========================================================================
-- 5. Budget: categories, subcategories (budget lines), revisions and
--    reallocations. Before the Super Admin approves the budget, lines are
--    edited directly; after, amounts change only through fin_budget_changes.
-- ===========================================================================

create or replace function fin_budget_unlocked()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select budget_approved_at is null from fin_settings where id = 1;
$$;
revoke execute on function fin_budget_unlocked() from public, anon;
grant execute on function fin_budget_unlocked() to authenticated;

create table if not exists fin_budget_changes (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  kind text not null check (kind in ('revision', 'reallocation')),
  -- Reallocation: from → to. Revision: to_line_id is the line revised.
  from_line_id uuid references fin_budget_lines(id) on delete restrict,
  to_line_id uuid not null references fin_budget_lines(id) on delete restrict,
  -- Reallocation: > 0. Revision: + raises, − lowers the line (and the total).
  amount_paise bigint not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  effective_date date not null,
  approval_ref text check (approval_ref is null or char_length(approval_ref) <= 120),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fin_budget_changes_shape check (
    (kind = 'revision' and from_line_id is null and amount_paise <> 0)
    or (kind = 'reallocation' and from_line_id is not null and from_line_id <> to_line_id and amount_paise > 0)
  )
);
drop trigger if exists fin_budget_changes_append_only on fin_budget_changes;
create trigger fin_budget_changes_append_only before update or delete on fin_budget_changes
  for each row execute function fin_block_change();

-- ===========================================================================
-- 6. The ledger. One row per budget-impacting event, per line:
--      commitment_paise  + reserves, − releases
--      actual_paise      + recognised expense, − reversed
--    Never updated or deleted; a correction is a new row pointing at the
--    one it reverses. (source_type, source_id, event, line_id) is unique,
--    so the same event can't be posted twice.
-- ===========================================================================

create table if not exists fin_ledger (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  line_id uuid not null references fin_budget_lines(id) on delete restrict,
  source_type text not null check (source_type in (
    'advance', 'advance_entry', 'advance_refund', 'advance_adjustment', 'bill', 'bill_payment', 'bill_adjustment')),
  source_id uuid not null,
  event text not null check (event in ('approve', 'verify', 'reverse', 'refund', 'writeoff', 'close', 'cancel', 'paid', 'unpaid')),
  advance_id uuid,
  bill_id uuid,
  commitment_paise bigint not null default 0,
  actual_paise bigint not null default 0,
  reverses_id uuid references fin_ledger(id) on delete restrict,
  note text check (note is null or char_length(note) <= 500),
  txn_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fin_ledger_nonzero check (commitment_paise <> 0 or actual_paise <> 0),
  constraint fin_ledger_once unique (source_type, source_id, event, line_id)
);
create index if not exists fin_ledger_line_idx on fin_ledger (line_id);
create index if not exists fin_ledger_advance_idx on fin_ledger (advance_id) where advance_id is not null;
create index if not exists fin_ledger_bill_idx on fin_ledger (bill_id) where bill_id is not null;
drop trigger if exists fin_ledger_append_only on fin_ledger;
create trigger fin_ledger_append_only before update or delete on fin_ledger
  for each row execute function fin_block_change();

-- Where each line stands, from the approved amount, budget changes and the ledger.
--   budget      = approved ± revisions + reallocated in − reallocated out
--   available   = budget − actual − committed
create or replace view fin_line_status
with (security_invoker = true)
as
select
  l.id as line_id,
  l.category_id,
  l.approved_paise,
  coalesce(ch.revised, 0)::bigint as revised_paise,
  coalesce(ch.moved_in, 0)::bigint as realloc_in_paise,
  coalesce(ch.moved_out, 0)::bigint as realloc_out_paise,
  (l.approved_paise + coalesce(ch.revised, 0) + coalesce(ch.moved_in, 0) - coalesce(ch.moved_out, 0))::bigint as budget_paise,
  coalesce(lg.committed, 0)::bigint as committed_paise,
  coalesce(lg.actual, 0)::bigint as actual_paise,
  (l.approved_paise + coalesce(ch.revised, 0) + coalesce(ch.moved_in, 0) - coalesce(ch.moved_out, 0)
    - coalesce(lg.committed, 0) - coalesce(lg.actual, 0))::bigint as available_paise
from fin_budget_lines l
left join (
  select line_id,
    sum(revised) as revised, sum(moved_in) as moved_in, sum(moved_out) as moved_out
  from (
    select to_line_id as line_id,
      case when kind = 'revision' then amount_paise else 0 end as revised,
      case when kind = 'reallocation' then amount_paise else 0 end as moved_in,
      0::bigint as moved_out
    from fin_budget_changes
    union all
    select from_line_id, 0, 0, amount_paise from fin_budget_changes where kind = 'reallocation'
  ) x
  group by line_id
) ch on ch.line_id = l.id
left join (
  select line_id, sum(commitment_paise) as committed, sum(actual_paise) as actual
  from fin_ledger group by line_id
) lg on lg.line_id = l.id
where fin_sees_line(l.id);

-- Internal: a line's available amount (budget − committed − actual).
create or replace function fin_line_available(p_line_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select l.approved_paise
    + coalesce((select sum(amount_paise) from fin_budget_changes where to_line_id = l.id), 0)
    - coalesce((select sum(amount_paise) from fin_budget_changes where kind = 'reallocation' and from_line_id = l.id), 0)
    - coalesce((select sum(commitment_paise + actual_paise) from fin_ledger where line_id = l.id), 0)
  from fin_budget_lines l where l.id = p_line_id;
$$;
revoke execute on function fin_line_available(uuid) from public, anon, authenticated;

-- Internal: the same, locking the line first so two approvals can't both
-- take the last of it (BR-024).
create or replace function fin_lock_available(p_line_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from fin_budget_lines where id = p_line_id for update;
  if not found then return null; end if;
  return fin_line_available(p_line_id);
end;
$$;
revoke execute on function fin_lock_available(uuid) from public, anon, authenticated;

-- Internal: post one ledger row (skipped when both amounts are zero).
create or replace function fin_post(
  p_line uuid, p_source_type text, p_source_id uuid, p_event text,
  p_commit bigint, p_actual bigint, p_advance uuid, p_bill uuid,
  p_note text default null, p_reverses uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(p_commit, 0) = 0 and coalesce(p_actual, 0) = 0 then
    return;
  end if;
  insert into fin_ledger (line_id, source_type, source_id, event, advance_id, bill_id,
    commitment_paise, actual_paise, note, reverses_id, created_by)
  values (p_line, p_source_type, p_source_id, p_event, p_advance, p_bill,
    coalesce(p_commit, 0), coalesce(p_actual, 0), left(p_note, 500), p_reverses, auth.uid());
end;
$$;
revoke execute on function fin_post(uuid, text, uuid, text, bigint, bigint, uuid, uuid, text, uuid) from public, anon, authenticated;

-- Internal: reverse every row one event posted for a source.
create or replace function fin_reverse_posting(p_source_type text, p_source_id uuid, p_from_event text, p_event text, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r fin_ledger%rowtype;
begin
  for r in select * from fin_ledger where source_type = p_source_type and source_id = p_source_id and event = p_from_event loop
    insert into fin_ledger (line_id, source_type, source_id, event, advance_id, bill_id,
      commitment_paise, actual_paise, note, reverses_id, created_by)
    values (r.line_id, r.source_type, r.source_id, p_event, r.advance_id, r.bill_id,
      -r.commitment_paise, -r.actual_paise, left(p_note, 500), r.id, auth.uid());
  end loop;
end;
$$;
revoke execute on function fin_reverse_posting(text, uuid, text, text, text) from public, anon, authenticated;

-- Approve the budget (Super Admin). From then on amounts change only
-- through revisions and reallocations.
create or replace function fin_approve_budget(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total bigint;
begin
  if not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not fin_budget_unlocked() then
    return jsonb_build_object('result', 'already_approved');
  end if;
  select coalesce(sum(approved_paise), 0) into v_total from fin_budget_lines;
  if v_total <= 0 then
    return jsonb_build_object('result', 'empty_budget');
  end if;
  update fin_settings set budget_approved_at = now(), budget_approved_by = auth.uid(),
    budget_approval_ref = nullif(btrim(p_ref), ''), updated_at = now(), updated_by = auth.uid()
  where id = 1;
  perform fin_log('budget_approved', 'budget', null, null, 'approved', p_ref, null,
    jsonb_build_object('total_paise', v_total), p_ref);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Revise a line (changes the total) or reallocate between lines (total
-- unchanged). Super Admin only, after the budget is approved.
create or replace function fin_change_budget(
  p_kind text, p_from uuid, p_to uuid, p_amount bigint, p_reason text, p_effective date, p_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_avail bigint;
  v_id uuid;
begin
  if not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if fin_budget_unlocked() then
    return jsonb_build_object('result', 'not_approved');
  end if;
  if p_kind not in ('revision', 'reallocation') then
    return jsonb_build_object('result', 'bad_kind');
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 500 then
    return jsonb_build_object('result', 'need_reason');
  end if;
  if p_effective is null then
    return jsonb_build_object('result', 'bad_date');
  end if;
  if p_amount is null or p_amount = 0 or (p_kind = 'reallocation' and p_amount < 0) then
    return jsonb_build_object('result', 'need_amount');
  end if;
  if not exists (select 1 from fin_budget_lines where id = p_to)
     or (p_kind = 'reallocation' and (p_from is null or p_from = p_to or not exists (select 1 from fin_budget_lines where id = p_from))) then
    return jsonb_build_object('result', 'bad_line');
  end if;

  -- Money leaving a line must be uncommitted.
  if p_kind = 'reallocation' then
    v_avail := fin_lock_available(p_from);
    perform fin_lock_available(p_to);
    if v_avail < p_amount then
      return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
    end if;
  elsif p_amount < 0 then
    v_avail := fin_lock_available(p_to);
    if v_avail < -p_amount then
      return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
    end if;
  end if;

  insert into fin_budget_changes (kind, from_line_id, to_line_id, amount_paise, reason, effective_date, approval_ref, created_by)
  values (p_kind, case when p_kind = 'reallocation' then p_from end, p_to, p_amount, btrim(p_reason), p_effective,
    nullif(btrim(p_ref), ''), auth.uid())
  returning id into v_id;
  perform fin_log('budget_' || p_kind, 'budget_change', v_id, null, null, p_reason, null,
    jsonb_build_object('from_line_id', p_from, 'to_line_id', p_to, 'amount_paise', p_amount, 'effective_date', p_effective), p_ref);
  return jsonb_build_object('result', 'ok', 'id', v_id);
end;
$$;

revoke execute on function fin_approve_budget(text), fin_change_budget(text, uuid, uuid, bigint, text, date, text) from public, anon;
grant execute on function fin_approve_budget(text), fin_change_budget(text, uuid, uuid, bigint, text, date, text) to authenticated;

-- Direct edits to lines and categories (before approval) are audited.
create or replace function fin_budget_edit_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform fin_log(lower(tg_op) || '_' || tg_table_name, tg_table_name,
    coalesce(new.id, old.id), null, null, null,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end;
$$;
revoke execute on function fin_budget_edit_audit() from public, anon, authenticated;
drop trigger if exists fin_budget_lines_audit on fin_budget_lines;
create trigger fin_budget_lines_audit after insert or update or delete on fin_budget_lines
  for each row execute function fin_budget_edit_audit();
drop trigger if exists fin_categories_audit on fin_categories;
create trigger fin_categories_audit after insert or update or delete on fin_categories
  for each row execute function fin_budget_edit_audit();

-- ===========================================================================
-- 7. Vendor master: the Budget Owner only. Bank details are versioned;
--    only the Budget Owner reads them, and a change sends the vendor back
--    for verification and voids unexecuted instructions that used the old
--    details.
-- ===========================================================================

create table if not exists fin_vendors (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  legal_name text not null check (char_length(btrim(legal_name)) between 2 and 160),
  vendor_type text not null default 'company' check (vendor_type in (
    'company', 'proprietorship', 'partnership', 'llp', 'individual', 'government', 'other')),
  contact_person text check (contact_person is null or char_length(contact_person) <= 100),
  phone text check (phone is null or phone ~ '^\+?[0-9][0-9 -]{6,18}[0-9]$'),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  address text check (address is null or char_length(address) <= 400),
  state text check (state is null or char_length(btrim(state)) between 2 and 60),
  pin_code text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$'),
  pan text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  gst_status text not null default 'registered' check (gst_status in ('registered', 'unregistered')),
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  gst_reg_type text check (gst_reg_type is null or gst_reg_type in ('regular', 'composition', 'sez', 'other')),
  msme_status text not null default 'not_msme' check (msme_status in ('not_msme', 'micro', 'small', 'medium')),
  msme_number text check (msme_number is null or char_length(msme_number) <= 40),
  notes text check (notes is null or char_length(notes) <= 500),
  status text not null default 'draft' check (status in ('draft', 'pending_verification', 'active', 'inactive')),
  bank_version_id uuid,
  verified_by uuid references profiles(id) on delete set null,
  verified_at timestamptz,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fin_vendors_gstin check (gst_status = 'unregistered' or gstin is not null)
);

create table if not exists fin_vendor_bank_versions (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references fin_vendors(id) on delete restrict,
  version_no integer not null,
  account_holder text not null check (char_length(btrim(account_holder)) between 2 and 120),
  bank_name text not null check (char_length(btrim(bank_name)) between 2 and 100),
  account_number text not null check (account_number ~ '^[0-9]{6,18}$'),
  ifsc text not null check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  account_type text not null default 'current' check (account_type in ('savings', 'current', 'other')),
  upi_id text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$'),
  effective_date date not null,
  change_reason text check (change_reason is null or char_length(change_reason) <= 500),
  changed_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (vendor_id, version_no)
);
alter table fin_vendors drop constraint if exists fin_vendors_bank_version_fk;
alter table fin_vendors add constraint fin_vendors_bank_version_fk
  foreign key (bank_version_id) references fin_vendor_bank_versions(id) on delete restrict;
drop trigger if exists fin_vendor_bank_versions_append_only on fin_vendor_bank_versions;
create trigger fin_vendor_bank_versions_append_only before update or delete on fin_vendor_bank_versions
  for each row execute function fin_block_change();

-- ===========================================================================
-- 8. Cash advances: request → approval → instruction → disbursements →
--    expenditure entries (verified one by one) → refunds → closure.
--    Approval, payment and lifecycle are separate columns (SRS §5.5).
-- ===========================================================================

create table if not exists fin_advances (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  requester_id uuid not null references profiles(id) on delete restrict,
  committee_id uuid references committees(id) on delete set null,
  line_id uuid not null references fin_budget_lines(id) on delete restrict,
  purpose text not null check (char_length(btrim(purpose)) between 3 and 500),
  requested_paise bigint not null check (requested_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  expected_expense_date date,
  expected_settlement_date date,
  -- Who receives the money: the requester or another authorised person.
  beneficiary_is_requester boolean not null default true,
  beneficiary_name text not null check (char_length(btrim(beneficiary_name)) between 2 and 120),
  beneficiary_role text check (beneficiary_role is null or char_length(beneficiary_role) <= 120),
  beneficiary_authorisation text check (beneficiary_authorisation is null or char_length(beneficiary_authorisation) <= 300),
  payment_method text not null check (payment_method in ('neft', 'rtgs', 'imps', 'upi', 'other')),
  pay_account_holder text check (pay_account_holder is null or char_length(pay_account_holder) <= 120),
  pay_account_number text check (pay_account_number is null or pay_account_number ~ '^[0-9]{6,18}$'),
  pay_ifsc text check (pay_ifsc is null or pay_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  pay_bank_name text check (pay_bank_name is null or char_length(pay_bank_name) <= 100),
  pay_upi_id text check (pay_upi_id is null or pay_upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$'),
  pay_other text check (pay_other is null or char_length(pay_other) <= 300),
  remarks text check (remarks is null or char_length(remarks) <= 1000),
  approval_status text not null default 'draft' check (approval_status in (
    'draft', 'submitted', 'under_review', 'approved', 'rejected', 'returned', 'cancelled')),
  payment_status text not null default 'not_initiated' check (payment_status in (
    'not_initiated', 'email_generated', 'email_sent', 'processing', 'partially_disbursed', 'disbursed',
    'on_hold', 'failed', 'cancelled')),
  lifecycle_status text not null default 'not_started' check (lifecycle_status in (
    'not_started', 'active', 'partially_accounted', 'refund_pending', 'settled', 'closed')),
  approved_paise bigint check (approved_paise is null or approved_paise > 0),
  approval_conditions text check (approval_conditions is null or char_length(approval_conditions) <= 500),
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz,
  version integer not null default 0,
  submitted_at timestamptz,
  closed_by uuid references profiles(id) on delete set null,
  closed_at timestamptz,
  closure_remarks text check (closure_remarks is null or char_length(closure_remarks) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fin_advances_approved_within check (approved_paise is null or approved_paise <= requested_paise),
  constraint fin_advances_bank_details check (
    payment_method not in ('neft', 'rtgs', 'imps')
    or (pay_account_holder is not null and pay_account_number is not null and pay_ifsc is not null)
  ),
  constraint fin_advances_upi_details check (payment_method <> 'upi' or pay_upi_id is not null),
  constraint fin_advances_other_details check (payment_method <> 'other' or pay_other is not null)
);
create index if not exists fin_advances_requester_idx on fin_advances (requester_id, created_at desc);
create index if not exists fin_advances_status_idx on fin_advances (approval_status, created_at desc);

create table if not exists fin_disbursements (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  advance_id uuid not null references fin_advances(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  paid_on date not null,
  mode text not null check (mode in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'other')),
  utr text not null check (char_length(btrim(utr)) between 3 and 100),
  finance_ref text check (finance_ref is null or char_length(finance_ref) <= 120),
  -- Only confirmed disbursements count; failed and cancelled stay on record.
  status text not null default 'confirmed' check (status in ('confirmed', 'failed', 'cancelled')),
  status_note text check (status_note is null or char_length(status_note) <= 500),
  remarks text check (remarks is null or char_length(remarks) <= 500),
  recorded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_disbursements_advance_idx on fin_disbursements (advance_id);

create table if not exists fin_advance_entries (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  advance_id uuid not null references fin_advances(id) on delete restrict,
  batch_no integer not null default 1 check (batch_no > 0),
  line_id uuid not null references fin_budget_lines(id) on delete restrict,
  expense_date date not null,
  supplier text not null check (char_length(btrim(supplier)) between 2 and 160),
  description text not null check (char_length(btrim(description)) between 3 and 300),
  invoice_no text check (invoice_no is null or char_length(invoice_no) <= 60),
  taxable_paise bigint check (taxable_paise is null or taxable_paise >= 0),
  gst_paise bigint not null default 0 check (gst_paise >= 0),
  other_paise bigint not null default 0 check (other_paise >= 0),
  total_paise bigint not null check (total_paise > 0),
  payment_ref text check (payment_ref is null or char_length(payment_ref) <= 120),
  remarks text check (remarks is null or char_length(remarks) <= 500),
  status text not null default 'submitted' check (status in ('submitted', 'under_review', 'verified', 'rejected', 'returned')),
  possible_duplicate boolean not null default false,
  verified_paise bigint check (verified_paise is null or verified_paise > 0),
  cross_category_authorised boolean not null default false,
  adjustment_ref text check (adjustment_ref is null or char_length(adjustment_ref) <= 120),
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz,
  -- A verified entry found wrong later is reversed, never deleted.
  reversed_at timestamptz,
  reversed_by uuid references profiles(id) on delete set null,
  reversal_reason text check (reversal_reason is null or char_length(reversal_reason) <= 500),
  version integer not null default 1,
  submitted_by uuid not null references profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fin_advance_entries_total check (
    taxable_paise is null or total_paise = taxable_paise + gst_paise + other_paise),
  constraint fin_advance_entries_verified check ((status = 'verified') = (verified_paise is not null)),
  constraint fin_advance_entries_verified_within check (verified_paise is null or verified_paise <= total_paise),
  constraint fin_advance_entries_reversal check (reversed_at is null or status = 'verified')
);
create index if not exists fin_advance_entries_advance_idx on fin_advance_entries (advance_id, batch_no);
create index if not exists fin_advance_entries_status_idx on fin_advance_entries (status) where status in ('submitted', 'under_review');

create table if not exists fin_refunds (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  advance_id uuid not null references fin_advances(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  received_on date not null,
  mode text not null check (mode in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'other')),
  reference text not null check (char_length(btrim(reference)) between 3 and 100),
  receiving_account text check (receiving_account is null or char_length(receiving_account) <= 120),
  status text not null default 'confirmed' check (status in ('confirmed', 'reversed')),
  reversal_reason text check (reversal_reason is null or char_length(reversal_reason) <= 500),
  reversed_by uuid references profiles(id) on delete set null,
  reversed_at timestamptz,
  recorded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_refunds_advance_idx on fin_refunds (advance_id);

-- ===========================================================================
-- 9. Direct vendor bills: Finance pays the vendor; the requester never
--    receives the money.
-- ===========================================================================

create table if not exists fin_bills (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  requester_id uuid not null references profiles(id) on delete restrict,
  committee_id uuid references committees(id) on delete set null,
  line_id uuid not null references fin_budget_lines(id) on delete restrict,
  purpose text not null check (char_length(btrim(purpose)) between 3 and 500),
  vendor_id uuid not null references fin_vendors(id) on delete restrict,
  invoice_no text not null check (char_length(btrim(invoice_no)) between 1 and 60),
  invoice_date date not null,
  due_date date,
  currency text not null default 'INR' check (currency = 'INR'),
  taxable_paise bigint not null check (taxable_paise >= 0),
  cgst_paise bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise bigint not null default 0 check (sgst_paise >= 0),
  igst_paise bigint not null default 0 check (igst_paise >= 0),
  other_charges_paise bigint not null default 0 check (other_charges_paise >= 0),
  gross_paise bigint generated always as (taxable_paise + cgst_paise + sgst_paise + igst_paise + other_charges_paise) stored,
  tds_applicable boolean not null default false,
  tds_paise bigint not null default 0 check (tds_paise >= 0),
  other_deductions_paise bigint not null default 0 check (other_deductions_paise >= 0),
  deduction_note text check (deduction_note is null or char_length(deduction_note) <= 300),
  net_paise bigint generated always as (
    taxable_paise + cgst_paise + sgst_paise + igst_paise + other_charges_paise - tds_paise - other_deductions_paise) stored,
  remarks text check (remarks is null or char_length(remarks) <= 1000),
  possible_duplicate boolean not null default false,
  approval_status text not null default 'draft' check (approval_status in (
    'draft', 'submitted', 'under_review', 'approved', 'rejected', 'returned', 'cancelled')),
  payment_status text not null default 'not_initiated' check (payment_status in (
    'not_initiated', 'email_generated', 'email_sent', 'processing', 'partially_paid', 'paid',
    'on_hold', 'failed', 'cancelled')),
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz,
  version integer not null default 0,
  submitted_at timestamptz,
  -- Fully paid or written off: the gross is recognised as actual expense.
  settled_at timestamptz,
  settled_source_type text check (settled_source_type is null or settled_source_type in ('bill_payment', 'bill_adjustment')),
  settled_source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fin_bills_gst_split check (igst_paise = 0 or (cgst_paise = 0 and sgst_paise = 0)),
  constraint fin_bills_tds check (tds_applicable or tds_paise = 0),
  constraint fin_bills_net_positive check (
    taxable_paise + cgst_paise + sgst_paise + igst_paise + other_charges_paise - tds_paise - other_deductions_paise > 0),
  constraint fin_bills_due check (due_date is null or due_date >= invoice_date)
);
create index if not exists fin_bills_requester_idx on fin_bills (requester_id, created_at desc);
create index if not exists fin_bills_status_idx on fin_bills (approval_status, created_at desc);
create index if not exists fin_bills_vendor_invoice_idx on fin_bills (vendor_id, lower(invoice_no));

create table if not exists fin_bill_payments (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  bill_id uuid not null references fin_bills(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  paid_on date not null,
  mode text not null check (mode in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'other')),
  utr text not null check (char_length(btrim(utr)) between 3 and 100),
  finance_ref text check (finance_ref is null or char_length(finance_ref) <= 120),
  deduction_note text check (deduction_note is null or char_length(deduction_note) <= 300),
  status text not null default 'confirmed' check (status in ('confirmed', 'reversed')),
  reversal_reason text check (reversal_reason is null or char_length(reversal_reason) <= 500),
  reversed_by uuid references profiles(id) on delete set null,
  reversed_at timestamptz,
  recorded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_bill_payments_bill_idx on fin_bill_payments (bill_id);

-- Authorised adjustments, with a reason (never a silent edit).
--   Advance, amount > 0: cash not returned, written off (counts as spent).
--   Advance, amount < 0: spending above the disbursement, accepted by
--                        management (no reimbursement is created).
--   Bill,    amount > 0: part of the net payable that won't be paid.
create table if not exists fin_adjustments (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  advance_id uuid references fin_advances(id) on delete restrict,
  bill_id uuid references fin_bills(id) on delete restrict,
  amount_paise bigint not null check (amount_paise <> 0),
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  approval_ref text check (approval_ref is null or char_length(approval_ref) <= 120),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fin_adjustments_one_target check (num_nonnulls(advance_id, bill_id) = 1),
  constraint fin_adjustments_bill_positive check (bill_id is null or amount_paise > 0)
);
drop trigger if exists fin_adjustments_append_only on fin_adjustments;
create trigger fin_adjustments_append_only before update or delete on fin_adjustments
  for each row execute function fin_block_change();

-- ===========================================================================
-- 10. Payment instructions: generated text the Budget Owner emails to
--     Finance by hand. Generated ≠ sent: dispatch is confirmed separately.
-- ===========================================================================

create table if not exists fin_instructions (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  advance_id uuid references fin_advances(id) on delete restrict,
  bill_id uuid references fin_bills(id) on delete restrict,
  version_no integer not null,
  subject text not null check (char_length(subject) between 3 and 200),
  body text not null check (char_length(body) between 10 and 20000),
  recipient text check (recipient is null or char_length(recipient) <= 200),
  -- The vendor bank details this instruction quotes (bills).
  bank_version_id uuid references fin_vendor_bank_versions(id) on delete restrict,
  status text not null default 'generated' check (status in ('generated', 'sent', 'superseded', 'invalidated')),
  status_reason text check (status_reason is null or char_length(status_reason) <= 300),
  generated_by uuid references profiles(id) on delete set null,
  generated_at timestamptz not null default now(),
  sent_at timestamptz,
  sent_by uuid references profiles(id) on delete set null,
  sent_to text check (sent_to is null or char_length(sent_to) <= 200),
  sent_reference text check (sent_reference is null or char_length(sent_reference) <= 200),
  sent_remarks text check (sent_remarks is null or char_length(sent_remarks) <= 500),
  confirmed_at timestamptz,
  constraint fin_instructions_one_target check (num_nonnulls(advance_id, bill_id) = 1),
  constraint fin_instructions_sent check (status <> 'sent' or sent_at is not null)
);
create unique index if not exists fin_instructions_version_uq
  on fin_instructions (coalesce(advance_id, bill_id), version_no);

-- ===========================================================================
-- 11. Submitted versions (every submission is kept) and documents.
-- ===========================================================================

create table if not exists fin_versions (
  id bigint generated always as identity primary key,
  target_type text not null check (target_type in ('advance', 'entry', 'bill')),
  target_id uuid not null,
  version_no integer not null,
  snapshot jsonb not null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (target_type, target_id, version_no)
);
drop trigger if exists fin_versions_append_only on fin_versions;
create trigger fin_versions_append_only before update or delete on fin_versions
  for each row execute function fin_block_change();

create table if not exists fin_files (
  id uuid primary key default gen_random_uuid(),
  advance_id uuid references fin_advances(id) on delete restrict,
  entry_id uuid references fin_advance_entries(id) on delete restrict,
  bill_id uuid references fin_bills(id) on delete restrict,
  vendor_id uuid references fin_vendors(id) on delete restrict,
  disbursement_id uuid references fin_disbursements(id) on delete restrict,
  refund_id uuid references fin_refunds(id) on delete restrict,
  bill_payment_id uuid references fin_bill_payments(id) on delete restrict,
  fund_receipt_id uuid references fin_fund_receipts(id) on delete cascade,
  kind text not null check (kind in (
    'supporting', 'receipt', 'invoice', 'payment_proof', 'refund_proof', 'vendor_document', 'bank_proof', 'other')),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime_type text check (mime_type is null or char_length(mime_type) <= 100),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  -- Kept when "removed": earlier versions of a document stay on record.
  removed_at timestamptz,
  removed_by uuid references profiles(id) on delete set null,
  uploaded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fin_files_one_parent check (num_nonnulls(
    advance_id, entry_id, bill_id, vendor_id, disbursement_id, refund_id, bill_payment_id, fund_receipt_id) = 1)
);
create index if not exists fin_files_advance_idx on fin_files (advance_id) where advance_id is not null;
create index if not exists fin_files_entry_idx on fin_files (entry_id) where entry_id is not null;
create index if not exists fin_files_bill_idx on fin_files (bill_id) where bill_id is not null;
create index if not exists fin_files_vendor_idx on fin_files (vendor_id) where vendor_id is not null;
create index if not exists fin_files_sha_idx on fin_files (sha256) where sha256 is not null;

-- ===========================================================================
-- 12. Cash advance functions.
-- ===========================================================================

-- Totals for one advance (SRS §4.12.1).
create or replace function fin_advance_totals(p_id uuid)
returns table (
  approved_paise bigint, disbursed_paise bigint, verified_paise bigint, pending_paise bigint,
  rejected_paise bigint, refunds_paise bigint, adjustments_paise bigint, outstanding_paise bigint,
  undisbursed_paise bigint, commitment_paise bigint, open_entries integer, entries integer
)
language sql
stable
security definer
set search_path = public
as $$
  with a as (select * from fin_advances where id = p_id),
  d as (select coalesce(sum(amount_paise), 0)::bigint as v from fin_disbursements where advance_id = p_id and status = 'confirmed'),
  e as (
    select
      coalesce(sum(verified_paise) filter (where status = 'verified' and reversed_at is null), 0)::bigint as verified,
      coalesce(sum(total_paise) filter (where status in ('submitted', 'under_review', 'returned')), 0)::bigint as pending,
      coalesce(sum(total_paise) filter (where status = 'rejected'), 0)::bigint as rejected,
      count(*) filter (where status in ('submitted', 'under_review', 'returned'))::int as open_entries,
      count(*)::int as entries
    from fin_advance_entries where advance_id = p_id
  ),
  r as (select coalesce(sum(amount_paise), 0)::bigint as v from fin_refunds where advance_id = p_id and status = 'confirmed'),
  j as (select coalesce(sum(amount_paise), 0)::bigint as v from fin_adjustments where advance_id = p_id),
  c as (select coalesce(sum(commitment_paise), 0)::bigint as v from fin_ledger where advance_id = p_id)
  select
    coalesce(a.approved_paise, 0), d.v, e.verified, e.pending, e.rejected, r.v, j.v,
    d.v - e.verified - r.v - j.v,
    greatest(coalesce(a.approved_paise, 0) - d.v, 0),
    c.v, e.open_entries, e.entries
  from a, d, e, r, j, c;
$$;
revoke execute on function fin_advance_totals(uuid) from public, anon, authenticated;

-- What the app shows for an advance it can see.
create or replace function fin_advance_summary(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  t record;
begin
  if not exists (select 1 from fin_advances where id = p_id and (requester_id = auth.uid() and is_staff() or fin_sees_all())) then
    return null;
  end if;
  select * into t from fin_advance_totals(p_id);
  return to_jsonb(t);
end;
$$;

-- Internal: recompute payment and lifecycle status from the records.
create or replace function fin_advance_refresh(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a fin_advances%rowtype;
  t record;
  v_payment text;
  v_life text;
begin
  select * into a from fin_advances where id = p_id for update;
  if a.approval_status <> 'approved' then return; end if;
  select * into t from fin_advance_totals(p_id);

  v_payment := a.payment_status;
  if a.payment_status <> 'cancelled' then
    if t.disbursed_paise >= a.approved_paise then v_payment := 'disbursed';
    elsif t.disbursed_paise > 0 then
      if a.payment_status not in ('on_hold', 'processing') then v_payment := 'partially_disbursed'; end if;
    elsif a.payment_status in ('partially_disbursed', 'disbursed') then v_payment := 'failed';
    end if;
  end if;

  v_life := case
    when a.closed_at is not null then 'closed'
    when t.disbursed_paise = 0 and t.entries = 0 then 'not_started'
    when t.open_entries = 0 and t.outstanding_paise = 0 and t.disbursed_paise > 0 then 'settled'
    when t.open_entries = 0 and t.outstanding_paise > 0 and (t.verified_paise > 0 or t.rejected_paise > 0 or t.refunds_paise > 0) then 'refund_pending'
    when t.verified_paise > 0 or t.refunds_paise > 0 then 'partially_accounted'
    else 'active'
  end;

  if v_payment is distinct from a.payment_status or v_life is distinct from a.lifecycle_status then
    update fin_advances set payment_status = v_payment, lifecycle_status = v_life, updated_at = now() where id = p_id;
    if v_payment is distinct from a.payment_status then
      perform fin_log('payment_status', 'advance', p_id, a.payment_status, v_payment);
    end if;
    if v_life is distinct from a.lifecycle_status then
      perform fin_log('lifecycle_status', 'advance', p_id, a.lifecycle_status, v_life);
    end if;
  end if;
end;
$$;
revoke execute on function fin_advance_refresh(uuid) from public, anon, authenticated;

-- Internal: why new requests can't be submitted right now, or null.
create or replace function fin_submission_block()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when not submissions_enabled then 'submissions_closed'
    when budget_approved_at is null then 'budget_not_approved'
    when primary_owner_id is null then 'no_owner'
  end
  from fin_settings where id = 1;
$$;
revoke execute on function fin_submission_block() from public, anon, authenticated;

-- Create (p_id null) or edit a draft/returned advance request (requester).
--   p: committee_id, line_id, purpose, requested_paise, expected_expense_date,
--      expected_settlement_date, beneficiary_is_requester, beneficiary_name,
--      beneficiary_role, beneficiary_authorisation, payment_method,
--      pay_account_holder, pay_account_number, pay_ifsc, pay_bank_name,
--      pay_upi_id, pay_other, remarks.
create or replace function fin_save_advance(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row fin_advances%rowtype;
  v_self boolean := coalesce((p ->> 'beneficiary_is_requester')::boolean, true);
  v_name text;
  v_method text := p ->> 'payment_method';
begin
  if not fin_is_requester() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_id is not null then
    select * into v_row from fin_advances where id = p_id for update;
    if not found or v_row.requester_id <> v_uid then return jsonb_build_object('result', 'not_found'); end if;
    if v_row.approval_status not in ('draft', 'returned') then return jsonb_build_object('result', 'locked'); end if;
  end if;

  if not exists (select 1 from fin_budget_lines where id = nullif(p ->> 'line_id', '')::uuid) then
    return jsonb_build_object('result', 'bad_line');
  end if;
  if coalesce((p ->> 'requested_paise')::bigint, 0) <= 0 then
    return jsonb_build_object('result', 'need_amount');
  end if;
  if char_length(btrim(coalesce(p ->> 'purpose', ''))) not between 3 and 500 then
    return jsonb_build_object('result', 'bad_purpose');
  end if;
  if v_method is null or v_method not in ('neft', 'rtgs', 'imps', 'upi', 'other') then
    return jsonb_build_object('result', 'bad_method');
  end if;
  if nullif(p ->> 'expected_settlement_date', '') is not null and nullif(p ->> 'expected_expense_date', '') is not null
     and (p ->> 'expected_settlement_date')::date < (p ->> 'expected_expense_date')::date then
    return jsonb_build_object('result', 'bad_date');
  end if;

  if v_self then
    select full_name into v_name from profiles where id = v_uid;
  else
    v_name := btrim(p ->> 'beneficiary_name');
    if char_length(coalesce(v_name, '')) < 2 or char_length(btrim(coalesce(p ->> 'beneficiary_authorisation', ''))) < 3 then
      return jsonb_build_object('result', 'need_beneficiary');
    end if;
  end if;

  begin
    if p_id is null then
      insert into fin_advances (requester_id, committee_id, line_id, purpose, requested_paise,
        expected_expense_date, expected_settlement_date, beneficiary_is_requester, beneficiary_name,
        beneficiary_role, beneficiary_authorisation, payment_method, pay_account_holder, pay_account_number,
        pay_ifsc, pay_bank_name, pay_upi_id, pay_other, remarks)
      values (v_uid, nullif(p ->> 'committee_id', '')::uuid, (p ->> 'line_id')::uuid, btrim(p ->> 'purpose'),
        (p ->> 'requested_paise')::bigint,
        nullif(p ->> 'expected_expense_date', '')::date, nullif(p ->> 'expected_settlement_date', '')::date,
        v_self, coalesce(v_name, 'Requester'),
        case when v_self then 'Requester' else nullif(btrim(p ->> 'beneficiary_role'), '') end,
        case when v_self then null else nullif(btrim(p ->> 'beneficiary_authorisation'), '') end,
        v_method,
        case when v_method in ('neft', 'rtgs', 'imps') then nullif(btrim(p ->> 'pay_account_holder'), '') end,
        case when v_method in ('neft', 'rtgs', 'imps') then nullif(regexp_replace(coalesce(p ->> 'pay_account_number', ''), '\s', '', 'g'), '') end,
        case when v_method in ('neft', 'rtgs', 'imps') then nullif(upper(btrim(p ->> 'pay_ifsc')), '') end,
        case when v_method in ('neft', 'rtgs', 'imps') then nullif(btrim(p ->> 'pay_bank_name'), '') end,
        case when v_method = 'upi' then nullif(btrim(p ->> 'pay_upi_id'), '') end,
        case when v_method = 'other' then nullif(btrim(p ->> 'pay_other'), '') end,
        nullif(btrim(p ->> 'remarks'), ''))
      returning * into v_row;
      perform fin_log('created', 'advance', v_row.id, null, 'draft');
    else
      update fin_advances set
        committee_id = nullif(p ->> 'committee_id', '')::uuid,
        line_id = (p ->> 'line_id')::uuid,
        purpose = btrim(p ->> 'purpose'),
        requested_paise = (p ->> 'requested_paise')::bigint,
        expected_expense_date = nullif(p ->> 'expected_expense_date', '')::date,
        expected_settlement_date = nullif(p ->> 'expected_settlement_date', '')::date,
        beneficiary_is_requester = v_self,
        beneficiary_name = coalesce(v_name, 'Requester'),
        beneficiary_role = case when v_self then 'Requester' else nullif(btrim(p ->> 'beneficiary_role'), '') end,
        beneficiary_authorisation = case when v_self then null else nullif(btrim(p ->> 'beneficiary_authorisation'), '') end,
        payment_method = v_method,
        pay_account_holder = case when v_method in ('neft', 'rtgs', 'imps') then nullif(btrim(p ->> 'pay_account_holder'), '') end,
        pay_account_number = case when v_method in ('neft', 'rtgs', 'imps') then nullif(regexp_replace(coalesce(p ->> 'pay_account_number', ''), '\s', '', 'g'), '') end,
        pay_ifsc = case when v_method in ('neft', 'rtgs', 'imps') then nullif(upper(btrim(p ->> 'pay_ifsc')), '') end,
        pay_bank_name = case when v_method in ('neft', 'rtgs', 'imps') then nullif(btrim(p ->> 'pay_bank_name'), '') end,
        pay_upi_id = case when v_method = 'upi' then nullif(btrim(p ->> 'pay_upi_id'), '') end,
        pay_other = case when v_method = 'other' then nullif(btrim(p ->> 'pay_other'), '') end,
        remarks = nullif(btrim(p ->> 'remarks'), ''),
        updated_at = now()
      where id = p_id
      returning * into v_row;
      perform fin_log('edited', 'advance', p_id, v_row.approval_status, v_row.approval_status);
    end if;
  exception when check_violation or foreign_key_violation or invalid_text_representation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;
  return jsonb_build_object('result', 'ok', 'id', v_row.id);
end;
$$;

-- Submit (or resubmit) to the Budget Owner.
create or replace function fin_submit_advance(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advances%rowtype;
  v_block text;
  v_avail bigint;
  v_open integer;
begin
  if not fin_is_requester() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_advances where id = p_id for update;
  if not found or v_row.requester_id <> auth.uid() then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.approval_status not in ('draft', 'returned') then return jsonb_build_object('result', 'wrong_status'); end if;
  v_block := fin_submission_block();
  if v_block is not null then return jsonb_build_object('result', v_block); end if;

  v_avail := fin_line_available(v_row.line_id);
  if v_avail < v_row.requested_paise then
    return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
  end if;

  update fin_advances set approval_status = 'submitted', version = version + 1, submitted_at = now(), updated_at = now()
  where id = p_id returning * into v_row;
  insert into fin_versions (target_type, target_id, version_no, snapshot, created_by)
  values ('advance', p_id, v_row.version, to_jsonb(v_row), auth.uid());
  perform fin_log('submitted', 'advance', p_id, 'draft', 'submitted', null, null, null, 'v' || v_row.version);

  select count(*) into v_open from fin_advances
  where requester_id = v_row.requester_id and id <> p_id and approval_status = 'approved' and closed_at is null;
  return jsonb_build_object('result', 'ok', 'open_advances', v_open);
end;
$$;

-- Approve, reject, return or mark under review (Budget Owner).
create or replace function fin_decide_advance(p_id uuid, p_decision text, p_amount bigint, p_note text, p_conditions text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advances%rowtype;
  v_amount bigint;
  v_avail bigint;
  v_to text;
begin
  if not fin_is_owner() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_row.approval_status not in ('submitted', 'under_review') then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_decision not in ('review', 'approve', 'reject', 'return') then return jsonb_build_object('result', 'bad_decision'); end if;
  if p_decision in ('reject', 'return') and char_length(btrim(coalesce(p_note, ''))) < 3 then
    return jsonb_build_object('result', 'need_note');
  end if;
  if char_length(coalesce(p_note, '')) > 1000 or char_length(coalesce(p_conditions, '')) > 500 then
    return jsonb_build_object('result', 'bad_note');
  end if;

  if p_decision = 'review' then
    if v_row.approval_status = 'under_review' then return jsonb_build_object('result', 'ok'); end if;
    update fin_advances set approval_status = 'under_review', updated_at = now() where id = p_id;
    perform fin_log('under_review', 'advance', p_id, v_row.approval_status, 'under_review', p_note);
    return jsonb_build_object('result', 'ok');
  end if;

  if p_decision = 'approve' then
    v_amount := coalesce(p_amount, v_row.requested_paise);
    if v_amount <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
    if v_amount > v_row.requested_paise then return jsonb_build_object('result', 'above_requested'); end if;
    v_avail := fin_lock_available(v_row.line_id);
    if v_avail < v_amount then
      return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
    end if;
    perform fin_post(v_row.line_id, 'advance', p_id, 'approve', v_amount, 0, p_id, null, 'Cash advance approved');
    update fin_advances set approval_status = 'approved', approved_paise = v_amount,
      approval_conditions = nullif(btrim(p_conditions), ''), decision_note = nullif(btrim(p_note), ''),
      decided_by = auth.uid(), decided_at = now(), lifecycle_status = 'not_started', payment_status = 'not_initiated',
      updated_at = now()
    where id = p_id;
    perform fin_log('approved', 'advance', p_id, v_row.approval_status, 'approved', p_note, null,
      jsonb_build_object('approved_paise', v_amount, 'conditions', p_conditions));
    return jsonb_build_object('result', 'ok');
  end if;

  v_to := case p_decision when 'reject' then 'rejected' else 'returned' end;
  update fin_advances set approval_status = v_to, decision_note = btrim(p_note),
    decided_by = auth.uid(), decided_at = now(), updated_at = now()
  where id = p_id;
  perform fin_log(v_to, 'advance', p_id, v_row.approval_status, v_to, p_note);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Cancel: the requester before approval; the Budget Owner after approval
-- while nothing has been disbursed (the commitment is released).
create or replace function fin_cancel_advance(p_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advances%rowtype;
  t record;
begin
  select * into v_row from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if char_length(btrim(coalesce(p_note, ''))) < 3 then return jsonb_build_object('result', 'need_note'); end if;

  if v_row.approval_status in ('draft', 'submitted', 'under_review', 'returned') then
    if not (fin_is_requester() and v_row.requester_id = auth.uid()) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    update fin_advances set approval_status = 'cancelled', decision_note = btrim(p_note), updated_at = now() where id = p_id;
    perform fin_log('cancelled', 'advance', p_id, v_row.approval_status, 'cancelled', p_note);
    return jsonb_build_object('result', 'ok');
  end if;

  if v_row.approval_status = 'approved' then
    if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
    select * into t from fin_advance_totals(p_id);
    if t.disbursed_paise > 0 or t.entries > 0 then return jsonb_build_object('result', 'has_activity'); end if;
    perform fin_post(v_row.line_id, 'advance', p_id, 'cancel', -t.commitment_paise, 0, p_id, null, 'Cash advance cancelled');
    update fin_advances set approval_status = 'cancelled', payment_status = 'cancelled', decision_note = btrim(p_note),
      updated_at = now() where id = p_id;
    update fin_instructions set status = 'invalidated', status_reason = 'Advance cancelled'
    where advance_id = p_id and status in ('generated', 'sent');
    perform fin_log('cancelled', 'advance', p_id, 'approved', 'cancelled', p_note);
    return jsonb_build_object('result', 'ok');
  end if;
  return jsonb_build_object('result', 'wrong_status');
end;
$$;

-- Record a disbursement Finance confirmed (Budget Owner).
--   p: amount_paise, paid_on, mode, utr, finance_ref, status ('confirmed' | 'failed'), remarks.
create or replace function fin_record_disbursement(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advances%rowtype;
  t record;
  v_amount bigint := (p ->> 'amount_paise')::bigint;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'confirmed');
  v_new uuid;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_row from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_row.approval_status <> 'approved' or v_row.closed_at is not null or v_row.payment_status = 'cancelled' then
    return jsonb_build_object('result', 'wrong_status');
  end if;
  if coalesce(v_amount, 0) <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  if v_status not in ('confirmed', 'failed') then return jsonb_build_object('result', 'bad_status'); end if;
  select * into t from fin_advance_totals(p_id);
  if v_status = 'confirmed' and t.disbursed_paise + v_amount > v_row.approved_paise then
    return jsonb_build_object('result', 'too_much', 'left_paise', v_row.approved_paise - t.disbursed_paise);
  end if;
  begin
    insert into fin_disbursements (advance_id, amount_paise, paid_on, mode, utr, finance_ref, status, remarks, recorded_by)
    values (p_id, v_amount, (p ->> 'paid_on')::date, p ->> 'mode', btrim(p ->> 'utr'),
      nullif(btrim(p ->> 'finance_ref'), ''), v_status, nullif(btrim(p ->> 'remarks'), ''), auth.uid())
    returning id into v_new;
  exception when check_violation or not_null_violation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;
  perform fin_log('disbursement_' || v_status, 'advance', p_id, null, null, p ->> 'remarks', null,
    jsonb_build_object('disbursement_id', v_new, 'amount_paise', v_amount, 'utr', p ->> 'utr'), p ->> 'utr');
  perform fin_advance_refresh(p_id);
  return jsonb_build_object('result', 'ok', 'id', v_new);
end;
$$;

-- A confirmed disbursement later failed or was cancelled.
create or replace function fin_set_disbursement_status(p_id uuid, p_status text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_d fin_disbursements%rowtype;
  t record;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_d from fin_disbursements where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_d.status <> 'confirmed' or p_status not in ('failed', 'cancelled') then return jsonb_build_object('result', 'wrong_status'); end if;
  if char_length(btrim(coalesce(p_note, ''))) < 3 then return jsonb_build_object('result', 'need_note'); end if;
  perform 1 from fin_advances where id = v_d.advance_id and closed_at is null for update;
  if not found then return jsonb_build_object('result', 'closed'); end if;
  select * into t from fin_advance_totals(v_d.advance_id);
  -- Can't pull back money that bills or refunds already account for.
  if (t.refunds_paise > 0 or t.adjustments_paise > 0) and t.outstanding_paise - v_d.amount_paise < 0 then
    return jsonb_build_object('result', 'accounted');
  end if;
  update fin_disbursements set status = p_status, status_note = btrim(p_note) where id = p_id;
  perform fin_log('disbursement_' || p_status, 'advance', v_d.advance_id, 'confirmed', p_status, p_note, null,
    jsonb_build_object('disbursement_id', p_id), v_d.utr);
  perform fin_advance_refresh(v_d.advance_id);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Set the payment coordination status by hand (Processing, On hold,
-- Failed) for an advance or a bill (Budget Owner).
create or replace function fin_set_payment_status(p_target text, p_id uuid, p_status text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status not in ('processing', 'on_hold', 'failed') then return jsonb_build_object('result', 'bad_status'); end if;
  if p_target = 'advance' then
    select payment_status into v_old from fin_advances where id = p_id and approval_status = 'approved' and closed_at is null for update;
    if not found then return jsonb_build_object('result', 'not_found'); end if;
    if v_old in ('disbursed', 'cancelled') then return jsonb_build_object('result', 'wrong_status'); end if;
    if v_old = 'partially_disbursed' and p_status = 'failed' then return jsonb_build_object('result', 'wrong_status'); end if;
    update fin_advances set payment_status = p_status, updated_at = now() where id = p_id;
  elsif p_target = 'bill' then
    select payment_status into v_old from fin_bills where id = p_id and approval_status = 'approved' for update;
    if not found then return jsonb_build_object('result', 'not_found'); end if;
    if v_old in ('paid', 'cancelled') then return jsonb_build_object('result', 'wrong_status'); end if;
    if v_old = 'partially_paid' and p_status = 'failed' then return jsonb_build_object('result', 'wrong_status'); end if;
    update fin_bills set payment_status = p_status, updated_at = now() where id = p_id;
  else
    return jsonb_build_object('result', 'bad_target');
  end if;
  perform fin_log('payment_status', p_target, p_id, v_old, p_status, p_note);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Internal: flag an invoice already claimed elsewhere (same supplier and
-- invoice number, or same supplier, date and amount), across advance
-- expenditure and direct bills (BR-018).
create or replace function fin_is_duplicate(
  p_supplier text, p_invoice text, p_date date, p_amount bigint, p_entry uuid, p_bill uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from fin_advance_entries e
    where e.id is distinct from p_entry and e.status <> 'rejected'
      and lower(btrim(e.supplier)) = lower(btrim(p_supplier))
      and ((nullif(btrim(p_invoice), '') is not null and lower(btrim(e.invoice_no)) = lower(btrim(p_invoice)))
        or (e.expense_date = p_date and e.total_paise = p_amount))
  ) or exists (
    select 1 from fin_bills b join fin_vendors v on v.id = b.vendor_id
    where b.id is distinct from p_bill and b.approval_status not in ('rejected', 'cancelled', 'draft')
      and lower(btrim(v.legal_name)) = lower(btrim(p_supplier))
      and ((nullif(btrim(p_invoice), '') is not null and lower(btrim(b.invoice_no)) = lower(btrim(p_invoice)))
        or (b.invoice_date = p_date and b.gross_paise = p_amount))
  );
$$;
revoke execute on function fin_is_duplicate(text, text, date, bigint, uuid, uuid) from public, anon, authenticated;

-- Submit an expenditure entry against an approved advance, or resubmit a
-- returned one (requester).
--   p: batch_no, line_id, expense_date, supplier, description, invoice_no,
--      taxable_paise, gst_paise, other_paise, total_paise, payment_ref, remarks.
create or replace function fin_save_entry(p_id uuid, p_advance uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_adv fin_advances%rowtype;
  v_row fin_advance_entries%rowtype;
  v_total bigint := (p ->> 'total_paise')::bigint;
  v_batch integer := nullif(p ->> 'batch_no', '')::integer;
  v_dup boolean;
begin
  if not fin_is_requester() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_id is not null then
    select * into v_row from fin_advance_entries where id = p_id for update;
    if not found or v_row.submitted_by <> auth.uid() then return jsonb_build_object('result', 'not_found'); end if;
    if v_row.status <> 'returned' then return jsonb_build_object('result', 'locked'); end if;
    p_advance := v_row.advance_id;
  end if;
  select * into v_adv from fin_advances where id = p_advance for update;
  if not found or v_adv.requester_id <> auth.uid() then return jsonb_build_object('result', 'not_found'); end if;
  if v_adv.approval_status <> 'approved' or v_adv.closed_at is not null then return jsonb_build_object('result', 'wrong_status'); end if;
  if not exists (select 1 from fin_budget_lines where id = nullif(p ->> 'line_id', '')::uuid) then
    return jsonb_build_object('result', 'bad_line');
  end if;
  if coalesce(v_total, 0) <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  if nullif(p ->> 'expense_date', '') is null or (p ->> 'expense_date')::date > (now() at time zone 'Asia/Kolkata')::date then
    return jsonb_build_object('result', 'bad_date');
  end if;
  if v_batch is null then
    select coalesce(max(batch_no), 0) + 1 into v_batch from fin_advance_entries where advance_id = p_advance;
  end if;
  v_dup := fin_is_duplicate(p ->> 'supplier', p ->> 'invoice_no', (p ->> 'expense_date')::date, v_total, p_id, null);

  begin
    if p_id is null then
      insert into fin_advance_entries (advance_id, batch_no, line_id, expense_date, supplier, description, invoice_no,
        taxable_paise, gst_paise, other_paise, total_paise, payment_ref, remarks, possible_duplicate, submitted_by)
      values (p_advance, v_batch, (p ->> 'line_id')::uuid, (p ->> 'expense_date')::date, btrim(p ->> 'supplier'),
        btrim(p ->> 'description'), nullif(btrim(p ->> 'invoice_no'), ''),
        nullif(p ->> 'taxable_paise', '')::bigint, coalesce(nullif(p ->> 'gst_paise', '')::bigint, 0),
        coalesce(nullif(p ->> 'other_paise', '')::bigint, 0), v_total,
        nullif(btrim(p ->> 'payment_ref'), ''), nullif(btrim(p ->> 'remarks'), ''), v_dup, auth.uid())
      returning * into v_row;
      perform fin_log('entry_submitted', 'entry', v_row.id, null, 'submitted', null, null, null, 'v1');
    else
      update fin_advance_entries set
        line_id = (p ->> 'line_id')::uuid, expense_date = (p ->> 'expense_date')::date,
        supplier = btrim(p ->> 'supplier'), description = btrim(p ->> 'description'),
        invoice_no = nullif(btrim(p ->> 'invoice_no'), ''),
        taxable_paise = nullif(p ->> 'taxable_paise', '')::bigint,
        gst_paise = coalesce(nullif(p ->> 'gst_paise', '')::bigint, 0),
        other_paise = coalesce(nullif(p ->> 'other_paise', '')::bigint, 0),
        total_paise = v_total, payment_ref = nullif(btrim(p ->> 'payment_ref'), ''),
        remarks = nullif(btrim(p ->> 'remarks'), ''), possible_duplicate = v_dup,
        status = 'submitted', version = version + 1, updated_at = now()
      where id = p_id
      returning * into v_row;
      perform fin_log('entry_resubmitted', 'entry', p_id, 'returned', 'submitted', null, null, null, 'v' || v_row.version);
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;
  insert into fin_versions (target_type, target_id, version_no, snapshot, created_by)
  values ('entry', v_row.id, v_row.version, to_jsonb(v_row), auth.uid());
  perform fin_advance_refresh(p_advance);
  return jsonb_build_object('result', 'ok', 'id', v_row.id, 'duplicate', v_dup);
end;
$$;

-- Review, verify, reject or return one expenditure entry (Budget Owner).
-- Verifying moves the amount from the advance's commitment to actual
-- expense on the entry's line.
create or replace function fin_decide_entry(
  p_id uuid, p_decision text, p_amount bigint, p_note text, p_ref text, p_cross boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advance_entries%rowtype;
  v_adv fin_advances%rowtype;
  v_amount bigint;
  v_release bigint;
  v_avail bigint;
  v_cross boolean;
  t record;
  v_to text;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_row from fin_advance_entries where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  select * into v_adv from fin_advances where id = v_row.advance_id for update;
  if v_adv.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_adv.closed_at is not null then return jsonb_build_object('result', 'closed'); end if;
  if v_row.status not in ('submitted', 'under_review') then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_decision not in ('review', 'verify', 'reject', 'return') then return jsonb_build_object('result', 'bad_decision'); end if;
  if p_decision in ('reject', 'return') and char_length(btrim(coalesce(p_note, ''))) < 3 then
    return jsonb_build_object('result', 'need_note');
  end if;

  if p_decision = 'review' then
    update fin_advance_entries set status = 'under_review', updated_at = now() where id = p_id;
    perform fin_log('entry_under_review', 'entry', p_id, v_row.status, 'under_review', p_note);
    perform fin_advance_refresh(v_adv.id);
    return jsonb_build_object('result', 'ok');
  end if;

  if p_decision = 'verify' then
    v_amount := coalesce(p_amount, v_row.total_paise);
    if v_amount <= 0 or v_amount > v_row.total_paise then return jsonb_build_object('result', 'bad_amount'); end if;
    if not exists (select 1 from fin_files where entry_id = p_id and removed_at is null and kind in ('receipt', 'invoice')) then
      return jsonb_build_object('result', 'need_bill');
    end if;
    select (lc.category_id <> ac.category_id) into v_cross
    from fin_budget_lines lc, fin_budget_lines ac where lc.id = v_row.line_id and ac.id = v_adv.line_id;
    if v_cross and not coalesce(p_cross, false) then return jsonb_build_object('result', 'need_cross'); end if;

    select * into t from fin_advance_totals(v_adv.id);
    v_release := least(v_amount, greatest(t.commitment_paise, 0));
    v_avail := fin_lock_available(v_row.line_id);
    if v_row.line_id = v_adv.line_id then
      if v_avail < v_amount - v_release then
        return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
      end if;
      perform fin_post(v_row.line_id, 'advance_entry', p_id, 'verify', -v_release, v_amount, v_adv.id, null, 'Expenditure verified');
    else
      if v_avail < v_amount then
        return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
      end if;
      perform fin_lock_available(v_adv.line_id);
      perform fin_post(v_adv.line_id, 'advance_entry', p_id, 'verify', -v_release, 0, v_adv.id, null, 'Expenditure verified (commitment released)');
      perform fin_post(v_row.line_id, 'advance_entry', p_id, 'verify', 0, v_amount, v_adv.id, null, 'Expenditure verified (other category)');
    end if;
    update fin_advance_entries set status = 'verified', verified_paise = v_amount,
      cross_category_authorised = coalesce(v_cross, false), adjustment_ref = nullif(btrim(p_ref), ''),
      decision_note = nullif(btrim(p_note), ''), decided_by = auth.uid(), decided_at = now(), updated_at = now()
    where id = p_id;
    perform fin_log('entry_verified', 'entry', p_id, v_row.status, 'verified', p_note, null,
      jsonb_build_object('verified_paise', v_amount, 'cross_category', v_cross), p_ref);
    perform fin_advance_refresh(v_adv.id);
    select * into t from fin_advance_totals(v_adv.id);
    return jsonb_build_object('result', 'ok', 'over_disbursed', t.verified_paise > t.disbursed_paise);
  end if;

  v_to := case p_decision when 'reject' then 'rejected' else 'returned' end;
  update fin_advance_entries set status = v_to, decision_note = btrim(p_note),
    decided_by = auth.uid(), decided_at = now(), updated_at = now()
  where id = p_id;
  perform fin_log('entry_' || v_to, 'entry', p_id, v_row.status, v_to, p_note);
  perform fin_advance_refresh(v_adv.id);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- A verified entry was wrong: reverse it (never delete the verification).
create or replace function fin_reverse_entry(p_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advance_entries%rowtype;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then return jsonb_build_object('result', 'need_reason'); end if;
  select * into v_row from fin_advance_entries where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.status <> 'verified' or v_row.reversed_at is not null then return jsonb_build_object('result', 'wrong_status'); end if;
  perform 1 from fin_advances where id = v_row.advance_id and closed_at is null for update;
  if not found then return jsonb_build_object('result', 'closed'); end if;
  perform fin_reverse_posting('advance_entry', p_id, 'verify', 'reverse', 'Verification reversed: ' || p_reason);
  update fin_advance_entries set reversed_at = now(), reversed_by = auth.uid(), reversal_reason = btrim(p_reason), updated_at = now()
  where id = p_id;
  perform fin_log('entry_reversed', 'entry', p_id, 'verified', 'reversed', p_reason);
  perform fin_advance_refresh(v_row.advance_id);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Record unused money returned (Budget Owner).
--   p: amount_paise, received_on, mode, reference, receiving_account.
create or replace function fin_record_refund(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_adv fin_advances%rowtype;
  t record;
  v_amount bigint := (p ->> 'amount_paise')::bigint;
  v_new uuid;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_adv from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_adv.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_adv.approval_status <> 'approved' or v_adv.closed_at is not null then return jsonb_build_object('result', 'wrong_status'); end if;
  if coalesce(v_amount, 0) <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  select * into t from fin_advance_totals(p_id);
  if v_amount > t.outstanding_paise then
    return jsonb_build_object('result', 'too_much', 'left_paise', greatest(t.outstanding_paise, 0));
  end if;
  begin
    insert into fin_refunds (advance_id, amount_paise, received_on, mode, reference, receiving_account, recorded_by)
    values (p_id, v_amount, (p ->> 'received_on')::date, p ->> 'mode', btrim(p ->> 'reference'),
      nullif(btrim(p ->> 'receiving_account'), ''), auth.uid())
    returning id into v_new;
  exception when check_violation or not_null_violation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;
  perform fin_post(v_adv.line_id, 'advance_refund', v_new, 'refund', -least(v_amount, greatest(t.commitment_paise, 0)), 0,
    p_id, null, 'Refund received');
  perform fin_log('refund_recorded', 'advance', p_id, null, null, null, null,
    jsonb_build_object('refund_id', v_new, 'amount_paise', v_amount), p ->> 'reference');
  perform fin_advance_refresh(p_id);
  return jsonb_build_object('result', 'ok', 'id', v_new, 'provisional', t.open_entries > 0);
end;
$$;

create or replace function fin_reverse_refund(p_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r fin_refunds%rowtype;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then return jsonb_build_object('result', 'need_reason'); end if;
  select * into v_r from fin_refunds where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_r.status <> 'confirmed' then return jsonb_build_object('result', 'wrong_status'); end if;
  perform 1 from fin_advances where id = v_r.advance_id and closed_at is null for update;
  if not found then return jsonb_build_object('result', 'closed'); end if;
  perform fin_reverse_posting('advance_refund', p_id, 'refund', 'reverse', 'Refund reversed: ' || p_reason);
  update fin_refunds set status = 'reversed', reversal_reason = btrim(p_reason), reversed_by = auth.uid(), reversed_at = now()
  where id = p_id;
  perform fin_log('refund_reversed', 'advance', v_r.advance_id, 'confirmed', 'reversed', p_reason, null,
    jsonb_build_object('refund_id', p_id), v_r.reference);
  perform fin_advance_refresh(v_r.advance_id);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Authorised adjustment of an advance's outstanding balance (see
-- fin_adjustments). Only once every entry is resolved.
create or replace function fin_adjust_advance(p_id uuid, p_amount bigint, p_reason text, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_adv fin_advances%rowtype;
  t record;
  v_new uuid;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then return jsonb_build_object('result', 'need_reason'); end if;
  select * into v_adv from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_adv.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_adv.approval_status <> 'approved' or v_adv.closed_at is not null then return jsonb_build_object('result', 'wrong_status'); end if;
  select * into t from fin_advance_totals(p_id);
  if t.open_entries > 0 then return jsonb_build_object('result', 'open_entries'); end if;
  if coalesce(p_amount, 0) = 0
     or (p_amount > 0 and p_amount > t.outstanding_paise)
     or (p_amount < 0 and -p_amount > -t.outstanding_paise) then
    return jsonb_build_object('result', 'bad_amount', 'outstanding_paise', t.outstanding_paise);
  end if;
  insert into fin_adjustments (advance_id, amount_paise, reason, approval_ref, created_by)
  values (p_id, p_amount, btrim(p_reason), nullif(btrim(p_ref), ''), auth.uid())
  returning id into v_new;
  if p_amount > 0 then
    -- Unreturned cash written off: it was spent, without a bill.
    perform fin_post(v_adv.line_id, 'advance_adjustment', v_new, 'writeoff',
      -least(p_amount, greatest(t.commitment_paise, 0)), p_amount, p_id, null, 'Outstanding advance written off');
  end if;
  perform fin_log('advance_adjusted', 'advance', p_id, null, null, p_reason, null,
    jsonb_build_object('adjustment_id', v_new, 'amount_paise', p_amount), p_ref);
  perform fin_advance_refresh(p_id);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Close an advance: every entry resolved and nothing outstanding. The
-- rest of the commitment (anything approved but not spent) is released.
create or replace function fin_close_advance(p_id uuid, p_remarks text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_adv fin_advances%rowtype;
  t record;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_adv from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_adv.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_adv.approval_status <> 'approved' or v_adv.closed_at is not null then return jsonb_build_object('result', 'wrong_status'); end if;
  select * into t from fin_advance_totals(p_id);
  if t.open_entries > 0 then return jsonb_build_object('result', 'open_entries'); end if;
  if t.outstanding_paise <> 0 then
    return jsonb_build_object('result', 'outstanding', 'outstanding_paise', t.outstanding_paise);
  end if;
  if t.disbursed_paise = 0 then return jsonb_build_object('result', 'nothing_disbursed'); end if;
  perform fin_post(v_adv.line_id, 'advance', p_id, 'close', -t.commitment_paise, 0, p_id, null, 'Advance closed: unspent commitment released');
  update fin_advances set lifecycle_status = 'closed', closed_at = now(), closed_by = auth.uid(),
    closure_remarks = nullif(btrim(p_remarks), ''), updated_at = now()
  where id = p_id;
  update fin_instructions set status = 'invalidated', status_reason = 'Advance closed'
  where advance_id = p_id and status = 'generated';
  perform fin_log('closed', 'advance', p_id, v_adv.lifecycle_status, 'closed', p_remarks, null, to_jsonb(t));
  return jsonb_build_object('result', 'ok');
end;
$$;

-- ===========================================================================
-- 13. Vendor functions (Budget Owner).
-- ===========================================================================

-- Other vendors with the same PAN, GSTIN or bank account (FR-VEN-006).
create or replace function fin_vendor_duplicates(p_vendor uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('id', o.id, 'ref_no', o.ref_no, 'legal_name', o.legal_name, 'field', d.field)), '[]'::jsonb)
  from fin_vendors v
  join fin_vendors o on o.id <> v.id
  left join fin_vendor_bank_versions vb on vb.id = v.bank_version_id
  left join fin_vendor_bank_versions ob on ob.id = o.bank_version_id
  cross join lateral (values
    (case when v.pan is not null and v.pan = o.pan then 'PAN' end),
    (case when v.gstin is not null and v.gstin = o.gstin then 'GSTIN' end),
    (case when vb.account_number is not null and vb.account_number = ob.account_number and vb.ifsc = ob.ifsc then 'bank account' end)
  ) as d(field)
  where v.id = p_vendor and d.field is not null and fin_is_owner();
$$;

--   p: legal_name, vendor_type, contact_person, phone, email, address, state,
--      pin_code, pan, gst_status, gstin, gst_reg_type, msme_status, msme_number, notes.
create or replace function fin_save_vendor(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old fin_vendors%rowtype;
  v_row fin_vendors%rowtype;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_id is not null then
    select * into v_old from fin_vendors where id = p_id for update;
    if not found then return jsonb_build_object('result', 'not_found'); end if;
  end if;
  begin
    if p_id is null then
      insert into fin_vendors (legal_name, vendor_type, contact_person, phone, email, address, state, pin_code, pan,
        gst_status, gstin, gst_reg_type, msme_status, msme_number, notes, created_by)
      values (btrim(p ->> 'legal_name'), coalesce(nullif(p ->> 'vendor_type', ''), 'company'),
        nullif(btrim(p ->> 'contact_person'), ''), nullif(btrim(p ->> 'phone'), ''), nullif(btrim(p ->> 'email'), ''),
        nullif(btrim(p ->> 'address'), ''), nullif(btrim(p ->> 'state'), ''), nullif(btrim(p ->> 'pin_code'), ''),
        nullif(upper(btrim(p ->> 'pan')), ''), coalesce(nullif(p ->> 'gst_status', ''), 'registered'),
        case when p ->> 'gst_status' = 'unregistered' then null else nullif(upper(btrim(p ->> 'gstin')), '') end,
        case when p ->> 'gst_status' = 'unregistered' then null else nullif(p ->> 'gst_reg_type', '') end,
        coalesce(nullif(p ->> 'msme_status', ''), 'not_msme'), nullif(btrim(p ->> 'msme_number'), ''),
        nullif(btrim(p ->> 'notes'), ''), auth.uid())
      returning * into v_row;
      perform fin_log('vendor_created', 'vendor', v_row.id, null, 'draft', null, null, to_jsonb(v_row));
    else
      update fin_vendors set
        legal_name = btrim(p ->> 'legal_name'),
        vendor_type = coalesce(nullif(p ->> 'vendor_type', ''), 'company'),
        contact_person = nullif(btrim(p ->> 'contact_person'), ''),
        phone = nullif(btrim(p ->> 'phone'), ''),
        email = nullif(btrim(p ->> 'email'), ''),
        address = nullif(btrim(p ->> 'address'), ''),
        state = nullif(btrim(p ->> 'state'), ''),
        pin_code = nullif(btrim(p ->> 'pin_code'), ''),
        pan = nullif(upper(btrim(p ->> 'pan')), ''),
        gst_status = coalesce(nullif(p ->> 'gst_status', ''), 'registered'),
        gstin = case when p ->> 'gst_status' = 'unregistered' then null else nullif(upper(btrim(p ->> 'gstin')), '') end,
        gst_reg_type = case when p ->> 'gst_status' = 'unregistered' then null else nullif(p ->> 'gst_reg_type', '') end,
        msme_status = coalesce(nullif(p ->> 'msme_status', ''), 'not_msme'),
        msme_number = nullif(btrim(p ->> 'msme_number'), ''),
        notes = nullif(btrim(p ->> 'notes'), ''),
        -- Changed tax identity on an active vendor needs verifying again.
        status = case when v_old.status = 'active'
          and (v_old.pan is distinct from nullif(upper(btrim(p ->> 'pan')), '')
            or v_old.gstin is distinct from nullif(upper(btrim(p ->> 'gstin')), '')
            or v_old.state is distinct from nullif(btrim(p ->> 'state'), ''))
          then 'pending_verification' else v_old.status end,
        updated_at = now()
      where id = p_id
      returning * into v_row;
      perform fin_log('vendor_edited', 'vendor', p_id, v_old.status, v_row.status, null, to_jsonb(v_old), to_jsonb(v_row));
    end if;
  exception when check_violation or not_null_violation then
    return jsonb_build_object('result', 'bad_details');
  end;
  return jsonb_build_object('result', 'ok', 'id', v_row.id, 'duplicates', fin_vendor_duplicates(v_row.id));
end;
$$;

-- New bank details: a new version. An active vendor goes back for
-- verification, and unexecuted instructions quoting the old details are
-- invalidated (BR-023).
--   p: account_holder, bank_name, account_number, ifsc, account_type,
--      upi_id, effective_date, change_reason.
create or replace function fin_save_vendor_bank(p_vendor uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor fin_vendors%rowtype;
  v_no integer;
  v_id uuid;
  v_voided integer := 0;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_vendor from fin_vendors where id = p_vendor for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_vendor.bank_version_id is not null and char_length(btrim(coalesce(p ->> 'change_reason', ''))) < 5 then
    return jsonb_build_object('result', 'need_reason');
  end if;
  select coalesce(max(version_no), 0) + 1 into v_no from fin_vendor_bank_versions where vendor_id = p_vendor;
  begin
    insert into fin_vendor_bank_versions (vendor_id, version_no, account_holder, bank_name, account_number, ifsc,
      account_type, upi_id, effective_date, change_reason, changed_by)
    values (p_vendor, v_no, btrim(p ->> 'account_holder'), btrim(p ->> 'bank_name'),
      regexp_replace(coalesce(p ->> 'account_number', ''), '\s', '', 'g'), upper(btrim(p ->> 'ifsc')),
      coalesce(nullif(p ->> 'account_type', ''), 'current'), nullif(btrim(p ->> 'upi_id'), ''),
      coalesce(nullif(p ->> 'effective_date', '')::date, (now() at time zone 'Asia/Kolkata')::date),
      nullif(btrim(p ->> 'change_reason'), ''), auth.uid())
    returning id into v_id;
  exception when check_violation or not_null_violation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;

  update fin_vendors set bank_version_id = v_id,
    status = case when status = 'active' then 'pending_verification' else status end,
    verified_by = case when status = 'active' then null else verified_by end,
    verified_at = case when status = 'active' then null else verified_at end,
    updated_at = now()
  where id = p_vendor;

  with voided as (
    update fin_instructions i set status = 'invalidated', status_reason = 'Vendor bank details changed'
    from fin_bills b
    where i.bill_id = b.id and b.vendor_id = p_vendor and i.status in ('generated', 'sent')
      and i.bank_version_id is distinct from v_id and b.settled_at is null
    returning i.id
  )
  select count(*) into v_voided from voided;

  perform fin_log('vendor_bank_changed', 'vendor', p_vendor, v_vendor.status,
    case when v_vendor.status = 'active' then 'pending_verification' else v_vendor.status end,
    p ->> 'change_reason', jsonb_build_object('bank_version_id', v_vendor.bank_version_id),
    jsonb_build_object('bank_version_id', v_id, 'version_no', v_no, 'instructions_invalidated', v_voided));
  return jsonb_build_object('result', 'ok', 'version_no', v_no, 'invalidated', v_voided,
    'duplicates', fin_vendor_duplicates(p_vendor));
end;
$$;

-- Move a vendor through Draft → Pending verification → Active ↔ Inactive.
-- Active (verified) needs PAN and current bank details.
create or replace function fin_set_vendor_status(p_vendor uuid, p_status text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v fin_vendors%rowtype;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from fin_vendors where id = p_vendor for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if p_status not in ('pending_verification', 'active', 'inactive') or p_status = v.status then
    return jsonb_build_object('result', 'bad_status');
  end if;
  if p_status = 'active' then
    if v.bank_version_id is null then return jsonb_build_object('result', 'need_bank'); end if;
    if v.pan is null then return jsonb_build_object('result', 'need_pan'); end if;
    if v.state is null then return jsonb_build_object('result', 'need_state'); end if;
    update fin_vendors set status = 'active', verified_by = auth.uid(), verified_at = now(), updated_at = now() where id = p_vendor;
  else
    if p_status = 'inactive' and char_length(btrim(coalesce(p_note, ''))) < 3 then return jsonb_build_object('result', 'need_note'); end if;
    update fin_vendors set status = p_status, updated_at = now() where id = p_vendor;
  end if;
  perform fin_log(case p_status when 'active' then 'vendor_verified' else 'vendor_' || p_status end,
    'vendor', p_vendor, v.status, p_status, p_note);
  return jsonb_build_object('result', 'ok', 'duplicates', fin_vendor_duplicates(p_vendor));
end;
$$;

-- What a requester may pick: active, verified vendors, bank details masked.
create or replace function fin_vendor_options()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'ref_no', v.ref_no, 'legal_name', v.legal_name, 'state', v.state,
    'gst_status', v.gst_status, 'gstin', v.gstin,
    'account_last4', right(b.account_number, 4), 'bank_name', b.bank_name
  ) order by v.legal_name), '[]'::jsonb)
  from fin_vendors v join fin_vendor_bank_versions b on b.id = v.bank_version_id
  where v.status = 'active' and (fin_is_requester() or fin_sees_all());
$$;

-- Vendors on the bills the caller can see. Requesters can't read the
-- vendor table itself; this gives them the names on their own bills.
create or replace function fin_bill_vendor_names()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'ref_no', v.ref_no, 'legal_name', v.legal_name, 'state', v.state,
    'gst_status', v.gst_status, 'gstin', v.gstin, 'status', v.status
  )), '[]'::jsonb)
  from fin_vendors v
  where fin_sees_all()
     or exists (select 1 from fin_bills b where b.vendor_id = v.id and b.requester_id = auth.uid());
$$;

-- Budget lines a requester can charge (names only, no amounts).
create or replace function fin_line_options()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'category_id', c.id, 'category', c.name, 'section', l.section, 'description', l.description
  ) order by c.sort_order, l.sort_order), '[]'::jsonb)
  from fin_budget_lines l join fin_categories c on c.id = l.category_id
  where fin_is_requester() or fin_sees_all();
$$;

-- Full bank details of a vendor version (Budget Owner; audited).
create or replace function fin_reveal_vendor_bank(p_version uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b fin_vendor_bank_versions%rowtype;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into b from fin_vendor_bank_versions where id = p_version;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  perform fin_log('vendor_bank_viewed', 'vendor', b.vendor_id, null, null, null, null, jsonb_build_object('version_no', b.version_no));
  return jsonb_build_object('result', 'ok', 'account_number', b.account_number, 'ifsc', b.ifsc, 'upi_id', b.upi_id);
end;
$$;

-- ===========================================================================
-- 14. Direct bill functions.
-- ===========================================================================

create or replace function fin_bill_totals(p_id uuid)
returns table (paid_paise bigint, writeoff_paise bigint, outstanding_paise bigint, commitment_paise bigint, actual_paise bigint)
language sql
stable
security definer
set search_path = public
as $$
  with b as (select net_paise from fin_bills where id = p_id),
  p as (select coalesce(sum(amount_paise), 0)::bigint as v from fin_bill_payments where bill_id = p_id and status = 'confirmed'),
  w as (select coalesce(sum(amount_paise), 0)::bigint as v from fin_adjustments where bill_id = p_id),
  l as (select coalesce(sum(commitment_paise), 0)::bigint as c, coalesce(sum(actual_paise), 0)::bigint as a from fin_ledger where bill_id = p_id)
  select p.v, w.v, b.net_paise - p.v - w.v, l.c, l.a from b, p, w, l;
$$;
revoke execute on function fin_bill_totals(uuid) from public, anon, authenticated;

create or replace function fin_bill_summary(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  t record;
begin
  if not exists (select 1 from fin_bills where id = p_id and (requester_id = auth.uid() and is_staff() or fin_sees_all())) then
    return null;
  end if;
  select * into t from fin_bill_totals(p_id);
  return to_jsonb(t);
end;
$$;

-- Internal: after a payment, reversal or write-off. Fully settled → the
-- gross becomes actual expense (and the commitment is released); no
-- longer settled → that recognition is reversed.
create or replace function fin_bill_refresh(p_id uuid, p_source_type text, p_source_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b fin_bills%rowtype;
  t record;
begin
  select * into b from fin_bills where id = p_id for update;
  select * into t from fin_bill_totals(p_id);
  if t.outstanding_paise = 0 and b.settled_at is null then
    perform fin_post(b.line_id, p_source_type, p_source_id, 'paid', -t.commitment_paise, b.gross_paise - t.actual_paise,
      null, p_id, 'Bill settled: gross recognised as expense');
    update fin_bills set settled_at = now(), settled_source_type = p_source_type, settled_source_id = p_source_id,
      payment_status = 'paid', updated_at = now() where id = p_id;
    perform fin_log('payment_status', 'bill', p_id, b.payment_status, 'paid');
  elsif t.outstanding_paise > 0 and b.settled_at is not null then
    perform fin_reverse_posting(b.settled_source_type, b.settled_source_id, 'paid', 'unpaid', 'Bill no longer fully paid');
    update fin_bills set settled_at = null, settled_source_type = null, settled_source_id = null,
      payment_status = case when t.paid_paise > 0 then 'partially_paid' else 'failed' end, updated_at = now()
    where id = p_id;
    perform fin_log('payment_status', 'bill', p_id, b.payment_status, case when t.paid_paise > 0 then 'partially_paid' else 'failed' end);
  elsif t.outstanding_paise > 0 and t.paid_paise > 0 and b.payment_status not in ('partially_paid', 'on_hold', 'processing') then
    update fin_bills set payment_status = 'partially_paid', updated_at = now() where id = p_id;
    perform fin_log('payment_status', 'bill', p_id, b.payment_status, 'partially_paid');
  end if;
end;
$$;
revoke execute on function fin_bill_refresh(uuid, text, uuid) from public, anon, authenticated;

-- Create or edit a draft/returned bill (requester). GST follows the
-- vendor's state: same state as g-IGNITE (fin_settings.home_state) →
-- CGST + SGST, equal halves; another state → IGST; unregistered → none.
--   p: committee_id, line_id, purpose, vendor_id, invoice_no, invoice_date,
--      due_date, taxable_paise, cgst_paise, sgst_paise, igst_paise,
--      other_charges_paise, tds_applicable, tds_paise, other_deductions_paise,
--      deduction_note, remarks.
create or replace function fin_save_bill(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  v_vendor fin_vendors%rowtype;
  v_home text;
  v_cgst bigint := coalesce(nullif(p ->> 'cgst_paise', '')::bigint, 0);
  v_sgst bigint := coalesce(nullif(p ->> 'sgst_paise', '')::bigint, 0);
  v_igst bigint := coalesce(nullif(p ->> 'igst_paise', '')::bigint, 0);
  v_taxable bigint := nullif(p ->> 'taxable_paise', '')::bigint;
  v_gross bigint;
  v_dup boolean;
begin
  if not fin_is_requester() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_id is not null then
    select * into v_row from fin_bills where id = p_id for update;
    if not found or v_row.requester_id <> auth.uid() then return jsonb_build_object('result', 'not_found'); end if;
    if v_row.approval_status not in ('draft', 'returned') then return jsonb_build_object('result', 'locked'); end if;
  end if;
  select * into v_vendor from fin_vendors where id = nullif(p ->> 'vendor_id', '')::uuid;
  if not found or v_vendor.status <> 'active' or v_vendor.bank_version_id is null then
    return jsonb_build_object('result', 'bad_vendor');
  end if;
  if not exists (select 1 from fin_budget_lines where id = nullif(p ->> 'line_id', '')::uuid) then
    return jsonb_build_object('result', 'bad_line');
  end if;
  if v_taxable is null or v_taxable < 0 then return jsonb_build_object('result', 'need_amount'); end if;
  select home_state into v_home from fin_settings where id = 1;
  if v_vendor.gst_status = 'unregistered' then
    if v_cgst + v_sgst + v_igst > 0 then return jsonb_build_object('result', 'gst_unregistered'); end if;
  elsif lower(btrim(v_vendor.state)) = lower(btrim(v_home)) then
    if v_igst > 0 or v_cgst <> v_sgst then return jsonb_build_object('result', 'gst_intra'); end if;
  else
    if v_cgst + v_sgst > 0 then return jsonb_build_object('result', 'gst_inter'); end if;
  end if;
  if coalesce((p ->> 'tds_applicable')::boolean, false) = false and coalesce(nullif(p ->> 'tds_paise', '')::bigint, 0) > 0 then
    return jsonb_build_object('result', 'bad_tds');
  end if;
  v_gross := v_taxable + v_cgst + v_sgst + v_igst + coalesce(nullif(p ->> 'other_charges_paise', '')::bigint, 0);
  v_dup := fin_is_duplicate(v_vendor.legal_name, p ->> 'invoice_no', nullif(p ->> 'invoice_date', '')::date, v_gross, null, p_id);

  begin
    if p_id is null then
      insert into fin_bills (requester_id, committee_id, line_id, purpose, vendor_id, invoice_no, invoice_date, due_date,
        taxable_paise, cgst_paise, sgst_paise, igst_paise, other_charges_paise, tds_applicable, tds_paise,
        other_deductions_paise, deduction_note, remarks, possible_duplicate)
      values (auth.uid(), nullif(p ->> 'committee_id', '')::uuid, (p ->> 'line_id')::uuid, btrim(p ->> 'purpose'),
        v_vendor.id, btrim(p ->> 'invoice_no'), (p ->> 'invoice_date')::date, nullif(p ->> 'due_date', '')::date,
        v_taxable, v_cgst, v_sgst, v_igst, coalesce(nullif(p ->> 'other_charges_paise', '')::bigint, 0),
        coalesce((p ->> 'tds_applicable')::boolean, false), coalesce(nullif(p ->> 'tds_paise', '')::bigint, 0),
        coalesce(nullif(p ->> 'other_deductions_paise', '')::bigint, 0), nullif(btrim(p ->> 'deduction_note'), ''),
        nullif(btrim(p ->> 'remarks'), ''), v_dup)
      returning * into v_row;
      perform fin_log('created', 'bill', v_row.id, null, 'draft');
    else
      update fin_bills set
        committee_id = nullif(p ->> 'committee_id', '')::uuid, line_id = (p ->> 'line_id')::uuid,
        purpose = btrim(p ->> 'purpose'), vendor_id = v_vendor.id, invoice_no = btrim(p ->> 'invoice_no'),
        invoice_date = (p ->> 'invoice_date')::date, due_date = nullif(p ->> 'due_date', '')::date,
        taxable_paise = v_taxable, cgst_paise = v_cgst, sgst_paise = v_sgst, igst_paise = v_igst,
        other_charges_paise = coalesce(nullif(p ->> 'other_charges_paise', '')::bigint, 0),
        tds_applicable = coalesce((p ->> 'tds_applicable')::boolean, false),
        tds_paise = coalesce(nullif(p ->> 'tds_paise', '')::bigint, 0),
        other_deductions_paise = coalesce(nullif(p ->> 'other_deductions_paise', '')::bigint, 0),
        deduction_note = nullif(btrim(p ->> 'deduction_note'), ''), remarks = nullif(btrim(p ->> 'remarks'), ''),
        possible_duplicate = v_dup, updated_at = now()
      where id = p_id
      returning * into v_row;
      perform fin_log('edited', 'bill', p_id, v_row.approval_status, v_row.approval_status);
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;
  return jsonb_build_object('result', 'ok', 'id', v_row.id, 'duplicate', v_dup);
end;
$$;

create or replace function fin_submit_bill(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  v_block text;
  v_avail bigint;
begin
  if not fin_is_requester() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_row from fin_bills where id = p_id for update;
  if not found or v_row.requester_id <> auth.uid() then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.approval_status not in ('draft', 'returned') then return jsonb_build_object('result', 'wrong_status'); end if;
  v_block := fin_submission_block();
  if v_block is not null then return jsonb_build_object('result', v_block); end if;
  if not exists (select 1 from fin_vendors where id = v_row.vendor_id and status = 'active') then
    return jsonb_build_object('result', 'bad_vendor');
  end if;
  if not exists (select 1 from fin_files where bill_id = p_id and kind = 'invoice' and removed_at is null) then
    return jsonb_build_object('result', 'need_invoice');
  end if;
  v_avail := fin_line_available(v_row.line_id);
  if v_avail < v_row.gross_paise then
    return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
  end if;
  update fin_bills set approval_status = 'submitted', version = version + 1, submitted_at = now(), updated_at = now()
  where id = p_id returning * into v_row;
  insert into fin_versions (target_type, target_id, version_no, snapshot, created_by)
  values ('bill', p_id, v_row.version, to_jsonb(v_row), auth.uid());
  perform fin_log('submitted', 'bill', p_id, 'draft', 'submitted', null, null, null, 'v' || v_row.version);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Approve (commits the gross), reject, return or mark under review.
create or replace function fin_decide_bill(p_id uuid, p_decision text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  v_avail bigint;
  v_to text;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_row from fin_bills where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_row.approval_status not in ('submitted', 'under_review') then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_decision not in ('review', 'approve', 'reject', 'return') then return jsonb_build_object('result', 'bad_decision'); end if;
  if p_decision in ('reject', 'return') and char_length(btrim(coalesce(p_note, ''))) < 3 then
    return jsonb_build_object('result', 'need_note');
  end if;

  if p_decision = 'review' then
    update fin_bills set approval_status = 'under_review', updated_at = now() where id = p_id;
    perform fin_log('under_review', 'bill', p_id, v_row.approval_status, 'under_review', p_note);
    return jsonb_build_object('result', 'ok');
  end if;

  if p_decision = 'approve' then
    if not exists (select 1 from fin_vendors where id = v_row.vendor_id and status = 'active') then
      return jsonb_build_object('result', 'bad_vendor');
    end if;
    v_avail := fin_lock_available(v_row.line_id);
    if v_avail < v_row.gross_paise then
      return jsonb_build_object('result', 'insufficient', 'available_paise', v_avail);
    end if;
    perform fin_post(v_row.line_id, 'bill', p_id, 'approve', v_row.gross_paise, 0, null, p_id, 'Direct bill approved');
    update fin_bills set approval_status = 'approved', payment_status = 'not_initiated',
      decision_note = nullif(btrim(p_note), ''), decided_by = auth.uid(), decided_at = now(), updated_at = now()
    where id = p_id;
    perform fin_log('approved', 'bill', p_id, v_row.approval_status, 'approved', p_note, null,
      jsonb_build_object('gross_paise', v_row.gross_paise, 'net_paise', v_row.net_paise));
    return jsonb_build_object('result', 'ok');
  end if;

  v_to := case p_decision when 'reject' then 'rejected' else 'returned' end;
  update fin_bills set approval_status = v_to, decision_note = btrim(p_note),
    decided_by = auth.uid(), decided_at = now(), updated_at = now()
  where id = p_id;
  perform fin_log(v_to, 'bill', p_id, v_row.approval_status, v_to, p_note);
  return jsonb_build_object('result', 'ok');
end;
$$;

create or replace function fin_cancel_bill(p_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  t record;
begin
  select * into v_row from fin_bills where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if char_length(btrim(coalesce(p_note, ''))) < 3 then return jsonb_build_object('result', 'need_note'); end if;
  if v_row.approval_status in ('draft', 'submitted', 'under_review', 'returned') then
    if not (fin_is_requester() and v_row.requester_id = auth.uid()) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    update fin_bills set approval_status = 'cancelled', decision_note = btrim(p_note), updated_at = now() where id = p_id;
    perform fin_log('cancelled', 'bill', p_id, v_row.approval_status, 'cancelled', p_note);
    return jsonb_build_object('result', 'ok');
  end if;
  if v_row.approval_status = 'approved' then
    if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
    select * into t from fin_bill_totals(p_id);
    if t.paid_paise > 0 or t.writeoff_paise > 0 then return jsonb_build_object('result', 'has_activity'); end if;
    perform fin_post(v_row.line_id, 'bill', p_id, 'cancel', -t.commitment_paise, 0, null, p_id, 'Direct bill cancelled');
    update fin_bills set approval_status = 'cancelled', payment_status = 'cancelled', decision_note = btrim(p_note),
      updated_at = now() where id = p_id;
    update fin_instructions set status = 'invalidated', status_reason = 'Bill cancelled'
    where bill_id = p_id and status in ('generated', 'sent');
    perform fin_log('cancelled', 'bill', p_id, 'approved', 'cancelled', p_note);
    return jsonb_build_object('result', 'ok');
  end if;
  return jsonb_build_object('result', 'wrong_status');
end;
$$;

-- Record a payment Finance made to the vendor (Budget Owner).
--   p: amount_paise, paid_on, mode, utr, finance_ref, deduction_note.
create or replace function fin_record_bill_payment(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  t record;
  v_amount bigint := (p ->> 'amount_paise')::bigint;
  v_new uuid;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_row from fin_bills where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_row.approval_status <> 'approved' or v_row.payment_status = 'cancelled' then return jsonb_build_object('result', 'wrong_status'); end if;
  if coalesce(v_amount, 0) <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  select * into t from fin_bill_totals(p_id);
  if v_amount > t.outstanding_paise then
    return jsonb_build_object('result', 'too_much', 'left_paise', t.outstanding_paise);
  end if;
  begin
    insert into fin_bill_payments (bill_id, amount_paise, paid_on, mode, utr, finance_ref, deduction_note, recorded_by)
    values (p_id, v_amount, (p ->> 'paid_on')::date, p ->> 'mode', btrim(p ->> 'utr'),
      nullif(btrim(p ->> 'finance_ref'), ''), nullif(btrim(p ->> 'deduction_note'), ''), auth.uid())
    returning id into v_new;
  exception when check_violation or not_null_violation or invalid_datetime_format then
    return jsonb_build_object('result', 'bad_details');
  end;
  perform fin_log('payment_recorded', 'bill', p_id, null, null, null, null,
    jsonb_build_object('payment_id', v_new, 'amount_paise', v_amount, 'utr', p ->> 'utr'), p ->> 'utr');
  perform fin_bill_refresh(p_id, 'bill_payment', v_new);
  return jsonb_build_object('result', 'ok', 'id', v_new);
end;
$$;

create or replace function fin_reverse_bill_payment(p_payment uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p fin_bill_payments%rowtype;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then return jsonb_build_object('result', 'need_reason'); end if;
  select * into v_p from fin_bill_payments where id = p_payment for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_p.status <> 'confirmed' then return jsonb_build_object('result', 'wrong_status'); end if;
  update fin_bill_payments set status = 'reversed', reversal_reason = btrim(p_reason), reversed_by = auth.uid(), reversed_at = now()
  where id = p_payment;
  perform fin_log('payment_reversed', 'bill', v_p.bill_id, 'confirmed', 'reversed', p_reason, null,
    jsonb_build_object('payment_id', p_payment, 'amount_paise', v_p.amount_paise), v_p.utr);
  perform fin_bill_refresh(v_p.bill_id, 'bill_payment', p_payment);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Authorised write-off of part of a bill's net payable.
create or replace function fin_adjust_bill(p_id uuid, p_amount bigint, p_reason text, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  t record;
  v_new uuid;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then return jsonb_build_object('result', 'need_reason'); end if;
  select * into v_row from fin_bills where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.requester_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if v_row.approval_status <> 'approved' or v_row.settled_at is not null then return jsonb_build_object('result', 'wrong_status'); end if;
  select * into t from fin_bill_totals(p_id);
  if coalesce(p_amount, 0) <= 0 or p_amount > t.outstanding_paise then
    return jsonb_build_object('result', 'bad_amount', 'outstanding_paise', t.outstanding_paise);
  end if;
  insert into fin_adjustments (bill_id, amount_paise, reason, approval_ref, created_by)
  values (p_id, p_amount, btrim(p_reason), nullif(btrim(p_ref), ''), auth.uid())
  returning id into v_new;
  perform fin_log('bill_adjusted', 'bill', p_id, null, null, p_reason, null,
    jsonb_build_object('adjustment_id', v_new, 'amount_paise', p_amount), p_ref);
  perform fin_bill_refresh(p_id, 'bill_adjustment', v_new);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- ===========================================================================
-- 15. Payment instructions (Budget Owner). The app builds the text from
--     the approved record; this records it as a new version. Dispatch is
--     confirmed separately and never inferred.
-- ===========================================================================

create or replace function fin_create_instruction(p_target text, p_id uuid, p_subject text, p_body text, p_recipient text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_no integer;
  v_bank uuid;
  v_new uuid;
  v_old_status text;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(coalesce(p_subject, '')) < 3 or char_length(coalesce(p_body, '')) < 10 then
    return jsonb_build_object('result', 'bad_details');
  end if;
  if p_target = 'advance' then
    select payment_status into v_old_status from fin_advances
    where id = p_id and approval_status = 'approved' and closed_at is null and payment_status not in ('disbursed', 'cancelled')
    for update;
    if not found then return jsonb_build_object('result', 'wrong_status'); end if;
  elsif p_target = 'bill' then
    select b.payment_status, v.bank_version_id into v_old_status, v_bank
    from fin_bills b join fin_vendors v on v.id = b.vendor_id
    where b.id = p_id and b.approval_status = 'approved' and b.settled_at is null and b.payment_status <> 'cancelled'
      and v.status = 'active'
    for update of b;
    if not found then return jsonb_build_object('result', 'wrong_status'); end if;
  else
    return jsonb_build_object('result', 'bad_target');
  end if;

  select coalesce(max(version_no), 0) + 1 into v_no from fin_instructions
  where (p_target = 'advance' and advance_id = p_id) or (p_target = 'bill' and bill_id = p_id);
  update fin_instructions set status = 'superseded', status_reason = 'Replaced by version ' || v_no
  where status = 'generated' and ((p_target = 'advance' and advance_id = p_id) or (p_target = 'bill' and bill_id = p_id));

  insert into fin_instructions (advance_id, bill_id, version_no, subject, body, recipient, bank_version_id, generated_by)
  values (case when p_target = 'advance' then p_id end, case when p_target = 'bill' then p_id end,
    v_no, p_subject, p_body, nullif(btrim(p_recipient), ''), v_bank, auth.uid())
  returning id into v_new;

  if v_old_status in ('not_initiated', 'failed') then
    if p_target = 'advance' then
      update fin_advances set payment_status = 'email_generated', updated_at = now() where id = p_id;
    else
      update fin_bills set payment_status = 'email_generated', updated_at = now() where id = p_id;
    end if;
  end if;
  perform fin_log('instruction_generated', p_target, p_id, v_old_status,
    case when v_old_status in ('not_initiated', 'failed') then 'email_generated' else v_old_status end,
    null, null, jsonb_build_object('instruction_id', v_new, 'version_no', v_no, 'bank_version_id', v_bank));
  return jsonb_build_object('result', 'ok', 'id', v_new, 'version_no', v_no);
end;
$$;

create or replace function fin_confirm_dispatch(p_id uuid, p_sent_at timestamptz, p_sent_to text, p_reference text, p_remarks text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_i fin_instructions%rowtype;
  v_target text;
  v_target_id uuid;
  v_old text;
begin
  if not fin_is_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_i from fin_instructions where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_i.status <> 'generated' then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_sent_at is null or p_sent_at > now() + interval '5 minutes' then return jsonb_build_object('result', 'bad_date'); end if;
  if char_length(btrim(coalesce(p_sent_to, ''))) < 3 then return jsonb_build_object('result', 'need_recipient'); end if;
  update fin_instructions set status = 'sent', sent_at = p_sent_at, sent_by = auth.uid(), sent_to = btrim(p_sent_to),
    sent_reference = nullif(btrim(p_reference), ''), sent_remarks = nullif(btrim(p_remarks), ''), confirmed_at = now()
  where id = p_id;
  v_target := case when v_i.advance_id is not null then 'advance' else 'bill' end;
  v_target_id := coalesce(v_i.advance_id, v_i.bill_id);
  if v_target = 'advance' then
    select payment_status into v_old from fin_advances where id = v_target_id for update;
    if v_old in ('not_initiated', 'email_generated', 'failed') then
      update fin_advances set payment_status = 'email_sent', updated_at = now() where id = v_target_id;
    end if;
  else
    select payment_status into v_old from fin_bills where id = v_target_id for update;
    if v_old in ('not_initiated', 'email_generated', 'failed') then
      update fin_bills set payment_status = 'email_sent', updated_at = now() where id = v_target_id;
    end if;
  end if;
  perform fin_log('instruction_sent', v_target, v_target_id, v_old,
    case when v_old in ('not_initiated', 'email_generated', 'failed') then 'email_sent' else v_old end,
    p_remarks, null, jsonb_build_object('instruction_id', p_id, 'version_no', v_i.version_no, 'sent_to', p_sent_to,
      'sent_at', p_sent_at), p_reference);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- ===========================================================================
-- 16. Who sees which record.
-- ===========================================================================

create or replace function fin_sees_advance(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_sees_all() or exists (select 1 from fin_advances where id = p_id and requester_id = auth.uid() and is_staff());
$$;

create or replace function fin_sees_bill(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_sees_all() or exists (select 1 from fin_bills where id = p_id and requester_id = auth.uid() and is_staff());
$$;

create or replace function fin_sees_target(p_type text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select fin_sees_all() or case p_type
    when 'advance' then fin_sees_advance(p_id)
    when 'bill' then fin_sees_bill(p_id)
    when 'entry' then exists (select 1 from fin_advance_entries e where e.id = p_id and fin_sees_advance(e.advance_id))
    else false
  end;
$$;

create or replace function fin_sees_file(f fin_files)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when f.advance_id is not null then fin_sees_advance(f.advance_id)
    when f.entry_id is not null then exists (select 1 from fin_advance_entries e where e.id = f.entry_id and fin_sees_advance(e.advance_id))
    when f.bill_id is not null then fin_sees_bill(f.bill_id)
    when f.disbursement_id is not null then exists (select 1 from fin_disbursements d where d.id = f.disbursement_id and fin_sees_advance(d.advance_id))
    when f.refund_id is not null then exists (select 1 from fin_refunds r where r.id = f.refund_id and fin_sees_advance(r.advance_id))
    when f.bill_payment_id is not null then exists (select 1 from fin_bill_payments bp where bp.id = f.bill_payment_id and fin_sees_bill(bp.bill_id))
    -- Vendor documents carry bank and statutory details: Budget Owner only.
    when f.vendor_id is not null then fin_is_owner()
    when f.fund_receipt_id is not null then is_super_admin()
    else false
  end;
$$;

revoke execute on function fin_sees_advance(uuid), fin_sees_bill(uuid), fin_sees_target(text, uuid), fin_sees_file(fin_files) from public, anon;
grant execute on function fin_sees_advance(uuid), fin_sees_bill(uuid), fin_sees_target(text, uuid), fin_sees_file(fin_files) to authenticated;

-- ===========================================================================
-- 17. Documents. Files go to the private finance-files bucket (staff upload
--     into their own folder; reads are signed by the server after RLS says
--     the caller may see the record). Nothing is deleted: "removing" a file
--     hides it from the current version and keeps it on record.
-- ===========================================================================

create or replace function fin_add_file(
  p_target text, p_target_id uuid, p_kind text, p_path text,
  p_name text, p_mime text, p_size bigint, p_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ok boolean := false;
  v_id uuid;
  v_dupes jsonb;
  v_status text;
  v_owner uuid;
begin
  if v_uid is null or not is_staff() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('supporting', 'receipt', 'invoice', 'payment_proof', 'refund_proof', 'vendor_document', 'bank_proof', 'other') then
    return jsonb_build_object('result', 'bad_kind');
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> v_uid::text or not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'finance-files' and o.name = p_path
      and coalesce(o.owner_id, o.owner::text) = v_uid::text
  ) then
    return jsonb_build_object('result', 'bad_file');
  end if;

  if p_target = 'advance' then
    select approval_status, requester_id into v_status, v_owner from fin_advances where id = p_target_id and closed_at is null;
    v_ok := found and ((v_owner = v_uid and fin_is_requester() and v_status in ('draft', 'returned', 'submitted'))
      or (fin_is_owner() and v_status not in ('rejected', 'cancelled')));
  elsif p_target = 'entry' then
    select e.status, e.submitted_by into v_status, v_owner
    from fin_advance_entries e join fin_advances a on a.id = e.advance_id
    where e.id = p_target_id and a.closed_at is null;
    v_ok := found and ((v_owner = v_uid and fin_is_requester() and v_status in ('submitted', 'returned'))
      or (fin_is_owner() and v_status in ('submitted', 'under_review')));
  elsif p_target = 'bill' then
    select approval_status, requester_id into v_status, v_owner from fin_bills where id = p_target_id;
    v_ok := found and ((v_owner = v_uid and fin_is_requester() and v_status in ('draft', 'returned', 'submitted'))
      or (fin_is_owner() and v_status not in ('rejected', 'cancelled')));
  elsif p_target in ('vendor', 'disbursement', 'refund', 'bill_payment') then
    v_ok := fin_is_owner() and (
      (p_target = 'vendor' and exists (select 1 from fin_vendors where id = p_target_id))
      or (p_target = 'disbursement' and exists (select 1 from fin_disbursements where id = p_target_id))
      or (p_target = 'refund' and exists (select 1 from fin_refunds where id = p_target_id))
      or (p_target = 'bill_payment' and exists (select 1 from fin_bill_payments where id = p_target_id)));
  elsif p_target = 'fund_receipt' then
    v_ok := is_super_admin() and exists (select 1 from fin_fund_receipts where id = p_target_id);
  else
    return jsonb_build_object('result', 'bad_target');
  end if;
  if not v_ok then return jsonb_build_object('result', 'not_found'); end if;

  insert into fin_files (advance_id, entry_id, bill_id, vendor_id, disbursement_id, refund_id, bill_payment_id, fund_receipt_id,
    kind, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
  values (
    case when p_target = 'advance' then p_target_id end,
    case when p_target = 'entry' then p_target_id end,
    case when p_target = 'bill' then p_target_id end,
    case when p_target = 'vendor' then p_target_id end,
    case when p_target = 'disbursement' then p_target_id end,
    case when p_target = 'refund' then p_target_id end,
    case when p_target = 'bill_payment' then p_target_id end,
    case when p_target = 'fund_receipt' then p_target_id end,
    p_kind, p_path, left(coalesce(nullif(p_name, ''), 'file'), 200), left(p_mime, 100), p_size, p_sha256, v_uid)
  returning id into v_id;
  perform fin_log('file_added', p_target, p_target_id, null, null, null, null,
    jsonb_build_object('file_id', v_id, 'kind', p_kind, 'name', p_name, 'sha256', p_sha256));

  -- The same file already attached to another bill or entry.
  select coalesce(jsonb_agg(distinct coalesce(
      'CA-EXP-' || lpad(e.ref_no::text, 4, '0'),
      'DB-' || lpad(b.ref_no::text, 4, '0'))), '[]'::jsonb)
    into v_dupes
  from fin_files f
  left join fin_advance_entries e on e.id = f.entry_id
  left join fin_bills b on b.id = f.bill_id
  where p_sha256 is not null and f.sha256 = p_sha256 and f.id <> v_id and f.removed_at is null
    and (e.id is not null or b.id is not null)
    and coalesce(f.entry_id, f.bill_id) is distinct from p_target_id;

  return jsonb_build_object('result', 'ok', 'id', v_id, 'duplicates', v_dupes);
end;
$$;

create or replace function fin_remove_file(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f fin_files%rowtype;
  v_editable boolean := false;
begin
  if auth.uid() is null or not is_staff() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into f from fin_files where id = p_file_id for update;
  if not found or f.removed_at is not null then return jsonb_build_object('result', 'not_found'); end if;
  if f.uploaded_by <> auth.uid() then return jsonb_build_object('result', 'not_found'); end if;
  v_editable := case
    when f.advance_id is not null then exists (select 1 from fin_advances where id = f.advance_id and approval_status in ('draft', 'returned'))
    when f.entry_id is not null then exists (select 1 from fin_advance_entries where id = f.entry_id and status = 'returned')
    when f.bill_id is not null then exists (select 1 from fin_bills where id = f.bill_id and approval_status in ('draft', 'returned'))
    when f.vendor_id is not null then fin_is_owner()
    when f.fund_receipt_id is not null then is_super_admin()
    else false
  end;
  if not v_editable then return jsonb_build_object('result', 'locked'); end if;
  update fin_files set removed_at = now(), removed_by = auth.uid() where id = p_file_id;
  perform fin_log('file_removed', 'file', p_file_id, null, null, null, to_jsonb(f), null);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- ===========================================================================
-- 18. Row-level security. Reads follow the visibility rules above; every
--     money-moving write goes through the functions (security definer).
-- ===========================================================================

alter table fin_access enable row level security;
alter table fin_audit enable row level security;
alter table fin_budget_changes enable row level security;
alter table fin_ledger enable row level security;
alter table fin_vendors enable row level security;
alter table fin_vendor_bank_versions enable row level security;
alter table fin_advances enable row level security;
alter table fin_disbursements enable row level security;
alter table fin_advance_entries enable row level security;
alter table fin_refunds enable row level security;
alter table fin_bills enable row level security;
alter table fin_bill_payments enable row level security;
alter table fin_adjustments enable row level security;
alter table fin_instructions enable row level security;
alter table fin_versions enable row level security;
alter table fin_files enable row level security;

-- Policies on the kept tables used is_finance() and went with it; any
-- left over are replaced here.
do $$
declare
  r record;
begin
  for r in select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename in ('fin_settings', 'fin_categories', 'fin_budget_lines', 'fin_funders', 'fin_fund_receipts')
  loop
    execute format('drop policy if exists %I on %I', r.policyname, r.tablename);
  end loop;
end;
$$;

create policy "fin_settings_select" on fin_settings for select using (is_staff());

create policy "fin_categories_select" on fin_categories for select using (fin_sees_category(id));
create policy "fin_categories_insert" on fin_categories for insert with check (is_super_admin() and fin_budget_unlocked());
create policy "fin_categories_update" on fin_categories for update using (is_super_admin()) with check (is_super_admin());
create policy "fin_categories_delete" on fin_categories for delete using (is_super_admin() and fin_budget_unlocked());

create policy "fin_budget_lines_select" on fin_budget_lines for select using (fin_sees_line(id));
create policy "fin_budget_lines_insert" on fin_budget_lines for insert with check (is_super_admin() and fin_budget_unlocked());
create policy "fin_budget_lines_update" on fin_budget_lines for update
  using (is_super_admin() and fin_budget_unlocked()) with check (is_super_admin() and fin_budget_unlocked());
create policy "fin_budget_lines_delete" on fin_budget_lines for delete using (is_super_admin() and fin_budget_unlocked());

-- Funding (kept for when the module is used beyond g-IGNITE): Super Admin.
create policy "fin_funders_select" on fin_funders for select using (is_super_admin());
create policy "fin_funders_insert" on fin_funders for insert with check (is_super_admin());
create policy "fin_funders_update" on fin_funders for update using (is_super_admin()) with check (is_super_admin());
create policy "fin_funders_delete" on fin_funders for delete using (is_super_admin());
create policy "fin_fund_receipts_select" on fin_fund_receipts for select using (is_super_admin());
create policy "fin_fund_receipts_insert" on fin_fund_receipts for insert
  with check (is_super_admin() and recorded_by = auth.uid());
create policy "fin_fund_receipts_delete" on fin_fund_receipts for delete using (is_super_admin());

drop policy if exists "fin_access_select" on fin_access;
create policy "fin_access_select" on fin_access for select using (is_admin() or (user_id = auth.uid() and is_staff()));

drop policy if exists "fin_audit_select" on fin_audit;
create policy "fin_audit_select" on fin_audit for select
  using (fin_sees_all() or (target_type in ('advance', 'bill', 'entry') and fin_sees_target(target_type, target_id)));

drop policy if exists "fin_budget_changes_select" on fin_budget_changes;
create policy "fin_budget_changes_select" on fin_budget_changes for select
  using (fin_sees_line(to_line_id) or (from_line_id is not null and fin_sees_line(from_line_id)));

drop policy if exists "fin_ledger_select" on fin_ledger;
create policy "fin_ledger_select" on fin_ledger for select using (fin_sees_line(line_id));

drop policy if exists "fin_vendors_select" on fin_vendors;
create policy "fin_vendors_select" on fin_vendors for select using (fin_sees_all());
drop policy if exists "fin_vendor_bank_versions_select" on fin_vendor_bank_versions;
create policy "fin_vendor_bank_versions_select" on fin_vendor_bank_versions for select using (fin_is_owner());

drop policy if exists "fin_advances_select" on fin_advances;
create policy "fin_advances_select" on fin_advances for select
  using (fin_sees_all() or (requester_id = auth.uid() and is_staff()));
drop policy if exists "fin_disbursements_select" on fin_disbursements;
create policy "fin_disbursements_select" on fin_disbursements for select using (fin_sees_advance(advance_id));
drop policy if exists "fin_advance_entries_select" on fin_advance_entries;
create policy "fin_advance_entries_select" on fin_advance_entries for select using (fin_sees_advance(advance_id));
drop policy if exists "fin_refunds_select" on fin_refunds;
create policy "fin_refunds_select" on fin_refunds for select using (fin_sees_advance(advance_id));

drop policy if exists "fin_bills_select" on fin_bills;
create policy "fin_bills_select" on fin_bills for select
  using (fin_sees_all() or (requester_id = auth.uid() and is_staff()));
drop policy if exists "fin_bill_payments_select" on fin_bill_payments;
create policy "fin_bill_payments_select" on fin_bill_payments for select using (fin_sees_bill(bill_id));

drop policy if exists "fin_adjustments_select" on fin_adjustments;
create policy "fin_adjustments_select" on fin_adjustments for select
  using ((advance_id is not null and fin_sees_advance(advance_id)) or (bill_id is not null and fin_sees_bill(bill_id)));

-- Instructions quote bank details: Budget Owner only.
drop policy if exists "fin_instructions_select" on fin_instructions;
create policy "fin_instructions_select" on fin_instructions for select using (fin_is_owner());

drop policy if exists "fin_versions_select" on fin_versions;
create policy "fin_versions_select" on fin_versions for select using (fin_sees_target(target_type, target_id));

drop policy if exists "fin_files_select" on fin_files;
create policy "fin_files_select" on fin_files for select using (fin_sees_file(fin_files));

-- ===========================================================================
-- 19. Grants (since 2026-10-30 new tables get none by default). anon gets
--     nothing; authenticated reads through RLS and writes only the budget
--     tables (Super Admin, before approval) and funding.
-- ===========================================================================

revoke all on fin_access, fin_audit, fin_budget_changes, fin_ledger, fin_vendors, fin_vendor_bank_versions,
  fin_advances, fin_disbursements, fin_advance_entries, fin_refunds, fin_bills, fin_bill_payments,
  fin_adjustments, fin_instructions, fin_versions, fin_files, fin_line_status from anon;
revoke all on fin_access, fin_audit, fin_budget_changes, fin_ledger, fin_vendors, fin_vendor_bank_versions,
  fin_advances, fin_disbursements, fin_advance_entries, fin_refunds, fin_bills, fin_bill_payments,
  fin_adjustments, fin_instructions, fin_versions, fin_files from authenticated;
grant select on fin_access, fin_audit, fin_budget_changes, fin_ledger, fin_vendors, fin_vendor_bank_versions,
  fin_advances, fin_disbursements, fin_advance_entries, fin_refunds, fin_bills, fin_bill_payments,
  fin_adjustments, fin_instructions, fin_versions, fin_files, fin_line_status to authenticated;
revoke update, insert, delete on fin_settings from authenticated;
grant select on fin_settings to authenticated;
grant all on fin_access, fin_audit, fin_budget_changes, fin_ledger, fin_vendors, fin_vendor_bank_versions,
  fin_advances, fin_disbursements, fin_advance_entries, fin_refunds, fin_bills, fin_bill_payments,
  fin_adjustments, fin_instructions, fin_versions, fin_files, fin_line_status to service_role;

-- Every function: callable by signed-in users only; each checks the caller.
do $$
declare
  f text;
begin
  foreach f in array array[
    'fin_approve_budget(text)',
    'fin_change_budget(text, uuid, uuid, bigint, text, date, text)',
    'fin_advance_summary(uuid)',
    'fin_save_advance(uuid, jsonb)',
    'fin_submit_advance(uuid)',
    'fin_decide_advance(uuid, text, bigint, text, text)',
    'fin_cancel_advance(uuid, text)',
    'fin_record_disbursement(uuid, jsonb)',
    'fin_set_disbursement_status(uuid, text, text)',
    'fin_set_payment_status(text, uuid, text, text)',
    'fin_save_entry(uuid, uuid, jsonb)',
    'fin_decide_entry(uuid, text, bigint, text, text, boolean)',
    'fin_reverse_entry(uuid, text)',
    'fin_record_refund(uuid, jsonb)',
    'fin_reverse_refund(uuid, text)',
    'fin_adjust_advance(uuid, bigint, text, text)',
    'fin_close_advance(uuid, text)',
    'fin_vendor_duplicates(uuid)',
    'fin_save_vendor(uuid, jsonb)',
    'fin_save_vendor_bank(uuid, jsonb)',
    'fin_set_vendor_status(uuid, text, text)',
    'fin_vendor_options()',
    'fin_line_options()',
    'fin_reveal_vendor_bank(uuid)',
    'fin_bill_summary(uuid)',
    'fin_save_bill(uuid, jsonb)',
    'fin_submit_bill(uuid)',
    'fin_decide_bill(uuid, text, text)',
    'fin_cancel_bill(uuid, text)',
    'fin_record_bill_payment(uuid, jsonb)',
    'fin_reverse_bill_payment(uuid, text)',
    'fin_adjust_bill(uuid, bigint, text, text)',
    'fin_create_instruction(text, uuid, text, text, text)',
    'fin_confirm_dispatch(uuid, timestamptz, text, text, text)',
    'fin_add_file(text, uuid, text, text, text, text, bigint, text)',
    'fin_remove_file(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
