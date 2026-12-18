-- Finance (2026-12-18): tracking spend against the approved budget.
--
-- The core team approved the budget and the total fund before this module
-- existed ("IEEE Gignite EVENT BUDGET (Finalised).xlsx", ₹16,56,629.58).
-- Everything here is about what happens after that approval: spending
-- against it, proving every rupee with documents, and closing the accounts.
-- The Blueprint (Chapter 11) requires every bill and receipt to be approved
-- and documented in gdash.
--
-- New role `finance` ("Finance Member"). Finance Members, admins and the
-- super-admin get the whole Finance area (is_finance()). Every other staff
-- account can only submit its own requests and bills and see their status
-- (Operations → My claims), through the functions below.
--
-- Tables
--   fin_settings          one row: approval limit, budget lock.
--   fin_categories        the approved budget's categories (Venue, Food, …).
--   fin_budget_lines      the approved line items, with the approved amount.
--   fin_reallocations     moving money between lines; super-admin approves.
--   fin_funders           who funds the event, and how much they committed.
--   fin_fund_receipts     each transfer actually received.
--   fin_vendors           vendor directory.
--   fin_advances          cash given to a person in advance, to settle with bills.
--   fin_expenses          one purchase: request → approval → bill → verify → paid.
--   fin_expense_events    every status change, with who, when and why.
--   fin_files             bills, payment proofs, quotes, acknowledgements.
--
-- Money is stored in whole paise (bigint), never as floating point.
--
-- Rules the database enforces, whatever the caller sends:
--   * Nobody approves or verifies their own request or bill.
--   * Above the approval limit, or past a line's remaining budget, only the
--     super-admin can approve.
--   * A bill is verified only with a bill document attached.
--   * Once a bill is verified it can't be edited (only re-classified by
--     finance); paid records can't be cancelled.
--   * After the super-admin locks the budget, approved amounts change only
--     through approved reallocations; the total never changes.

-- ===========================================================================
-- 1. The finance role.
-- ===========================================================================

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check
  check (role in ('admin', 'judge', 'volunteer', 'super_admin', 'finance'));

-- Finance Members handle money, so, like the super-admin, they must use 2FA.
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
        where p.id = auth.uid() and p.role in ('super_admin', 'finance')
      )
    )
  );
$$;

-- Finance Members are staff: they get Operations (shifts, notifications).
-- Team and participant data stays admin/assigned-judge only
-- (can_view_team(), can_view_registration()), so this exposes no PII.
create or replace function is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select staff_mfa_ok() and exists (
    select 1 from profiles
    where id = auth.uid() and role in ('admin', 'judge', 'volunteer', 'super_admin', 'finance')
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
    where id = auth.uid() and role in ('admin', 'judge', 'volunteer', 'super_admin', 'finance')
  );
$$;

create or replace function is_finance()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select staff_mfa_ok() and exists (
    select 1 from profiles where id = auth.uid() and role in ('finance', 'admin', 'super_admin')
  );
$$;

revoke execute on function is_finance() from public, anon;
grant execute on function is_finance() to authenticated;

-- ===========================================================================
-- 2. Tables.
-- ===========================================================================

create table if not exists fin_settings (
  id smallint primary key default 1 check (id = 1),
  -- Above this amount (₹10,000 by default) only the super-admin approves.
  approval_limit_paise bigint not null default 1000000 check (approval_limit_paise >= 0),
  budget_locked_at timestamptz,
  budget_locked_by uuid references profiles(id) on delete set null,
  approval_note text check (approval_note is null or char_length(approval_note) <= 300),
  updated_at timestamptz not null default now()
);
insert into fin_settings (id) values (1) on conflict (id) do nothing;

create table if not exists fin_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  -- The committee that spends from this category (for its leads' view).
  committee_id uuid references committees(id) on delete set null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists fin_budget_lines (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references fin_categories(id) on delete restrict,
  section text check (section is null or char_length(btrim(section)) between 1 and 80),
  description text not null check (char_length(btrim(description)) between 2 and 120),
  details text check (details is null or char_length(details) <= 1000),
  -- How the approved amount was worked out (shown, not recalculated).
  quantity numeric(12, 2) check (quantity is null or quantity > 0),
  unit_label text check (unit_label is null or char_length(unit_label) <= 30),
  unit_rate_paise bigint check (unit_rate_paise is null or unit_rate_paise >= 0),
  days numeric(6, 2) check (days is null or days > 0),
  gst_rate numeric(5, 2) check (gst_rate is null or gst_rate between 0 and 28),
  -- The approved amount: authoritative, exactly as in the approved sheet.
  approved_paise bigint not null check (approved_paise >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fin_budget_lines_category_idx on fin_budget_lines (category_id, sort_order);

create table if not exists fin_reallocations (
  id uuid primary key default gen_random_uuid(),
  from_line_id uuid not null references fin_budget_lines(id) on delete restrict,
  to_line_id uuid not null references fin_budget_lines(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by uuid references profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  constraint fin_reallocations_distinct check (from_line_id <> to_line_id)
);

create table if not exists fin_funders (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(btrim(name)) between 2 and 80),
  committed_paise bigint not null default 0 check (committed_paise >= 0),
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists fin_fund_receipts (
  id uuid primary key default gen_random_uuid(),
  funder_id uuid not null references fin_funders(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  received_on date not null,
  mode text not null check (mode in ('bank', 'upi', 'cheque', 'cash', 'other')),
  reference text check (reference is null or char_length(reference) <= 100),
  notes text check (notes is null or char_length(notes) <= 500),
  recorded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists fin_vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  contact_name text check (contact_name is null or char_length(contact_name) <= 80),
  phone text check (phone is null or phone ~ '^\+?[0-9][0-9 -]{6,18}[0-9]$'),
  email text check (email is null or char_length(email) <= 120),
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  upi_id text check (upi_id is null or char_length(upi_id) <= 80),
  bank_details text check (bank_details is null or char_length(bank_details) <= 300),
  notes text check (notes is null or char_length(notes) <= 500),
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists fin_advances (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  holder_id uuid not null references profiles(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  purpose text not null check (char_length(btrim(purpose)) between 3 and 200),
  given_on date not null default current_date,
  mode text not null check (mode in ('cash', 'upi', 'bank', 'other')),
  reference text check (reference is null or char_length(reference) <= 100),
  -- Unspent cash handed back.
  returned_paise bigint not null default 0 check (returned_paise >= 0),
  settled_at timestamptz,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists fin_advances_holder_idx on fin_advances (holder_id);

create table if not exists fin_expenses (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  status text not null check (status in (
    'requested',      -- asking before buying; estimate only
    'approved',       -- request approved: the estimate is committed
    'submitted',      -- bill submitted with the actual amount; awaiting verification
    'needs_changes',  -- sent back to the submitter
    'verified',       -- bill accepted: counts as spent, awaiting payment
    'paid',           -- paid (to the vendor, reimbursed, or from an advance)
    'rejected',
    'cancelled'
  )),
  title text not null check (char_length(btrim(title)) between 3 and 120),
  notes text check (notes is null or char_length(notes) <= 1000),
  category_id uuid not null references fin_categories(id) on delete restrict,
  -- Required before approval; staff may leave it to finance.
  line_id uuid references fin_budget_lines(id) on delete restrict,
  committee_id uuid references committees(id) on delete set null,
  vendor_id uuid references fin_vendors(id) on delete set null,
  vendor_name text check (vendor_name is null or char_length(vendor_name) <= 120),
  estimate_paise bigint check (estimate_paise is null or estimate_paise > 0),
  -- The bill's total, GST included; gst_paise is the GST part of it.
  amount_paise bigint check (amount_paise is null or amount_paise > 0),
  gst_paise bigint check (gst_paise is null or gst_paise >= 0),
  bill_no text check (bill_no is null or char_length(bill_no) <= 60),
  bill_date date,
  -- Who pays: the organisation (to the vendor), the submitter out of
  -- pocket (reimbursed later), or a cash advance the submitter holds.
  paid_by text not null default 'org' check (paid_by in ('org', 'self', 'advance')),
  advance_id uuid references fin_advances(id) on delete restrict,
  payment_mode text check (payment_mode is null or payment_mode in ('upi', 'bank', 'cash', 'cheque', 'card', 'advance', 'other')),
  payment_ref text check (payment_ref is null or char_length(payment_ref) <= 100),
  paid_on date,
  over_budget boolean not null default false,
  submitted_by uuid not null references profiles(id) on delete restrict,
  approved_by uuid references profiles(id) on delete set null,
  approved_at timestamptz,
  verified_by uuid references profiles(id) on delete set null,
  verified_at timestamptz,
  paid_marked_by uuid references profiles(id) on delete set null,
  paid_marked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint fin_expenses_gst_within check (gst_paise is null or amount_paise is null or gst_paise <= amount_paise),
  constraint fin_expenses_advance check ((paid_by = 'advance') = (advance_id is not null)),
  constraint fin_expenses_has_amount check (estimate_paise is not null or amount_paise is not null)
);
create index if not exists fin_expenses_status_idx on fin_expenses (status, created_at desc);
create index if not exists fin_expenses_line_idx on fin_expenses (line_id);
create index if not exists fin_expenses_submitter_idx on fin_expenses (submitted_by, created_at desc);
create index if not exists fin_expenses_advance_idx on fin_expenses (advance_id) where advance_id is not null;

create table if not exists fin_expense_events (
  id bigint generated always as identity primary key,
  expense_id uuid not null references fin_expenses(id) on delete cascade,
  actor_id uuid references profiles(id) on delete set null,
  from_status text,
  to_status text not null,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists fin_expense_events_expense_idx on fin_expense_events (expense_id, created_at);

create table if not exists fin_files (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid references fin_expenses(id) on delete cascade,
  fund_receipt_id uuid references fin_fund_receipts(id) on delete cascade,
  advance_id uuid references fin_advances(id) on delete cascade,
  kind text not null check (kind in ('bill', 'payment_proof', 'quote', 'acknowledgement', 'other')),
  storage_path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime_type text check (mime_type is null or char_length(mime_type) <= 100),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint fin_files_one_parent check (num_nonnulls(expense_id, fund_receipt_id, advance_id) = 1)
);
create index if not exists fin_files_expense_idx on fin_files (expense_id);
create index if not exists fin_files_sha_idx on fin_files (sha256) where sha256 is not null;

-- ===========================================================================
-- 3. Where each budget line stands.
--   budget     = approved + reallocated in − reallocated out
--   committed  = approved requests not yet billed + bills awaiting verification
--   spent      = verified + paid bills
--   remaining  = budget − committed − spent
--   requested  = requests still awaiting approval (not deducted)
-- ===========================================================================

create or replace view fin_line_status
with (security_invoker = true)
as
select
  l.id as line_id,
  l.category_id,
  l.approved_paise,
  coalesce(ri.amount, 0)::bigint as realloc_in_paise,
  coalesce(ro.amount, 0)::bigint as realloc_out_paise,
  (l.approved_paise + coalesce(ri.amount, 0) - coalesce(ro.amount, 0))::bigint as budget_paise,
  coalesce(e.committed, 0)::bigint as committed_paise,
  coalesce(e.spent, 0)::bigint as spent_paise,
  coalesce(e.paid, 0)::bigint as paid_paise,
  coalesce(e.requested, 0)::bigint as requested_paise,
  (l.approved_paise + coalesce(ri.amount, 0) - coalesce(ro.amount, 0)
    - coalesce(e.committed, 0) - coalesce(e.spent, 0))::bigint as remaining_paise
from fin_budget_lines l
left join (
  select to_line_id as line_id, sum(amount_paise) as amount
  from fin_reallocations where status = 'approved' group by to_line_id
) ri on ri.line_id = l.id
left join (
  select from_line_id as line_id, sum(amount_paise) as amount
  from fin_reallocations where status = 'approved' group by from_line_id
) ro on ro.line_id = l.id
left join (
  select
    line_id,
    sum(case when status = 'approved' then estimate_paise
             when status = 'submitted' then amount_paise else 0 end) as committed,
    sum(case when status in ('verified', 'paid') then amount_paise else 0 end) as spent,
    sum(case when status = 'paid' then amount_paise else 0 end) as paid,
    sum(case when status = 'requested' then estimate_paise else 0 end) as requested
  from fin_expenses
  where line_id is not null
  group by line_id
) e on e.line_id = l.id;

-- Internal: a line's budget, and what is already used from it (committed +
-- spent), leaving out one expense. Only called from the functions below.
create or replace function fin_line_budget(p_line_id uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select l.approved_paise
    + coalesce((select sum(amount_paise) from fin_reallocations where status = 'approved' and to_line_id = l.id), 0)
    - coalesce((select sum(amount_paise) from fin_reallocations where status = 'approved' and from_line_id = l.id), 0)
  from fin_budget_lines l where l.id = p_line_id;
$$;

create or replace function fin_line_used(p_line_id uuid, p_exclude uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(case when status = 'approved' then estimate_paise
                           when status in ('submitted', 'verified', 'paid') then amount_paise
                           else 0 end), 0)::bigint
  from fin_expenses
  where line_id = p_line_id and (p_exclude is null or id <> p_exclude);
$$;

create or replace function fin_budget_unlocked()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select budget_locked_at is null from fin_settings where id = 1;
$$;

revoke execute on function fin_line_budget(uuid) from public, anon, authenticated;
revoke execute on function fin_line_used(uuid, uuid) from public, anon, authenticated;
revoke execute on function fin_budget_unlocked() from public, anon;
grant execute on function fin_budget_unlocked() to authenticated;

-- ===========================================================================
-- 4. Row-level security. Finance reads everything; the money-moving writes
--    go through the functions in section 5 only.
-- ===========================================================================

alter table fin_settings enable row level security;
alter table fin_categories enable row level security;
alter table fin_budget_lines enable row level security;
alter table fin_reallocations enable row level security;
alter table fin_funders enable row level security;
alter table fin_fund_receipts enable row level security;
alter table fin_vendors enable row level security;
alter table fin_advances enable row level security;
alter table fin_expenses enable row level security;
alter table fin_expense_events enable row level security;
alter table fin_files enable row level security;

drop policy if exists "fin_settings_select" on fin_settings;
create policy "fin_settings_select" on fin_settings for select using (is_finance());
drop policy if exists "fin_settings_update" on fin_settings;
create policy "fin_settings_update" on fin_settings for update using (is_super_admin()) with check (is_super_admin());

drop policy if exists "fin_categories_select" on fin_categories;
create policy "fin_categories_select" on fin_categories for select using (is_finance());
drop policy if exists "fin_categories_insert" on fin_categories;
create policy "fin_categories_insert" on fin_categories for insert with check (is_admin() and fin_budget_unlocked());
-- Name and committee only; renaming doesn't move money.
drop policy if exists "fin_categories_update" on fin_categories;
create policy "fin_categories_update" on fin_categories for update using (is_admin()) with check (is_admin());
drop policy if exists "fin_categories_delete" on fin_categories;
create policy "fin_categories_delete" on fin_categories for delete using (is_admin() and fin_budget_unlocked());

drop policy if exists "fin_budget_lines_select" on fin_budget_lines;
create policy "fin_budget_lines_select" on fin_budget_lines for select using (is_finance());
drop policy if exists "fin_budget_lines_insert" on fin_budget_lines;
create policy "fin_budget_lines_insert" on fin_budget_lines for insert with check (is_admin() and fin_budget_unlocked());
drop policy if exists "fin_budget_lines_update" on fin_budget_lines;
create policy "fin_budget_lines_update" on fin_budget_lines for update
  using (is_admin() and fin_budget_unlocked()) with check (is_admin() and fin_budget_unlocked());
drop policy if exists "fin_budget_lines_delete" on fin_budget_lines;
create policy "fin_budget_lines_delete" on fin_budget_lines for delete using (is_admin() and fin_budget_unlocked());

drop policy if exists "fin_reallocations_select" on fin_reallocations;
create policy "fin_reallocations_select" on fin_reallocations for select using (is_finance());

drop policy if exists "fin_funders_select" on fin_funders;
create policy "fin_funders_select" on fin_funders for select using (is_finance());
drop policy if exists "fin_funders_write" on fin_funders;
create policy "fin_funders_write" on fin_funders for insert with check (is_finance());
drop policy if exists "fin_funders_update" on fin_funders;
create policy "fin_funders_update" on fin_funders for update using (is_finance()) with check (is_finance());
drop policy if exists "fin_funders_delete" on fin_funders;
create policy "fin_funders_delete" on fin_funders for delete using (is_super_admin());

drop policy if exists "fin_fund_receipts_select" on fin_fund_receipts;
create policy "fin_fund_receipts_select" on fin_fund_receipts for select using (is_finance());
drop policy if exists "fin_fund_receipts_insert" on fin_fund_receipts;
create policy "fin_fund_receipts_insert" on fin_fund_receipts for insert
  with check (is_finance() and recorded_by = auth.uid());
drop policy if exists "fin_fund_receipts_delete" on fin_fund_receipts;
create policy "fin_fund_receipts_delete" on fin_fund_receipts for delete using (is_super_admin());

drop policy if exists "fin_vendors_select" on fin_vendors;
create policy "fin_vendors_select" on fin_vendors for select using (is_finance());
drop policy if exists "fin_vendors_insert" on fin_vendors;
create policy "fin_vendors_insert" on fin_vendors for insert with check (is_finance());
drop policy if exists "fin_vendors_update" on fin_vendors;
create policy "fin_vendors_update" on fin_vendors for update using (is_finance()) with check (is_finance());
drop policy if exists "fin_vendors_delete" on fin_vendors;
create policy "fin_vendors_delete" on fin_vendors for delete using (is_finance());

drop policy if exists "fin_advances_select" on fin_advances;
create policy "fin_advances_select" on fin_advances for select using (is_finance());
drop policy if exists "fin_advances_insert" on fin_advances;
create policy "fin_advances_insert" on fin_advances for insert
  with check (is_finance() and created_by = auth.uid() and holder_id <> auth.uid());

drop policy if exists "fin_expenses_select" on fin_expenses;
create policy "fin_expenses_select" on fin_expenses for select
  using (is_finance() or (submitted_by = auth.uid() and is_staff()));

drop policy if exists "fin_expense_events_select" on fin_expense_events;
create policy "fin_expense_events_select" on fin_expense_events for select
  using (is_finance() or exists (
    select 1 from fin_expenses e where e.id = expense_id and e.submitted_by = auth.uid() and is_staff()
  ));

drop policy if exists "fin_files_select" on fin_files;
create policy "fin_files_select" on fin_files for select
  using (is_finance() or exists (
    select 1 from fin_expenses e where e.id = expense_id and e.submitted_by = auth.uid() and is_staff()
  ));

-- Grants (since 2026-10-30 new tables get none by default). anon gets
-- nothing; RLS above narrows authenticated.
revoke all on fin_settings, fin_categories, fin_budget_lines, fin_reallocations, fin_funders,
  fin_fund_receipts, fin_vendors, fin_advances, fin_expenses, fin_expense_events, fin_files from anon;
revoke all on fin_line_status from anon;
grant select, update on fin_settings to authenticated;
grant select, insert, update, delete on fin_categories, fin_budget_lines, fin_funders, fin_vendors to authenticated;
grant select, insert, delete on fin_fund_receipts to authenticated;
grant select, insert on fin_advances to authenticated;
grant select on fin_reallocations, fin_expenses, fin_expense_events, fin_files, fin_line_status to authenticated;
revoke truncate, trigger, references on fin_settings, fin_categories, fin_budget_lines, fin_reallocations, fin_funders,
  fin_fund_receipts, fin_vendors, fin_advances, fin_expenses, fin_expense_events, fin_files from authenticated;
grant all on fin_settings, fin_categories, fin_budget_lines, fin_reallocations, fin_funders,
  fin_fund_receipts, fin_vendors, fin_advances, fin_expenses, fin_expense_events, fin_files, fin_line_status to service_role;

-- ===========================================================================
-- 5. Functions. Each returns {"result": "ok", …} or {"result": "<reason>"}
--    for a refusal the app explains; a caller without access gets 42501.
-- ===========================================================================

-- Create (p_id null) or edit an expense.
--   p: mode ('request' | 'bill', create only), title, notes, category_id,
--      line_id, committee_id, vendor_id, vendor_name, estimate_paise,
--      amount_paise, gst_paise, bill_no, bill_date, paid_by, advance_id.
create or replace function fin_save_expense(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_fin boolean := is_finance();
  v_row fin_expenses%rowtype;
  v_line_id uuid := nullif(p ->> 'line_id', '')::uuid;
  v_cat uuid := nullif(p ->> 'category_id', '')::uuid;
  v_committee uuid := nullif(p ->> 'committee_id', '')::uuid;
  v_vendor uuid := nullif(p ->> 'vendor_id', '')::uuid;
  v_vendor_name text := nullif(btrim(coalesce(p ->> 'vendor_name', '')), '');
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_notes text := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_estimate bigint := nullif(p ->> 'estimate_paise', '')::bigint;
  v_amount bigint := nullif(p ->> 'amount_paise', '')::bigint;
  v_gst bigint := nullif(p ->> 'gst_paise', '')::bigint;
  v_bill_no text := nullif(btrim(coalesce(p ->> 'bill_no', '')), '');
  v_bill_date date := nullif(p ->> 'bill_date', '')::date;
  v_paid_by text := coalesce(nullif(p ->> 'paid_by', ''), 'self');
  v_adv uuid := nullif(p ->> 'advance_id', '')::uuid;
  v_submitter uuid;
  v_status text;
  v_new_status text;
  v_has_bill boolean;
  v_id uuid;
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if p_id is not null then
    select * into v_row from fin_expenses where id = p_id for update;
    if not found or (v_row.submitted_by <> v_uid and not v_fin) then
      return jsonb_build_object('result', 'not_found');
    end if;
  end if;
  v_submitter := coalesce(v_row.submitted_by, v_uid);

  -- Re-classification only (finance, after approval or verification).
  if p_id is not null and v_row.status in ('approved', 'verified') then
    if not v_fin then
      return jsonb_build_object('result', 'locked');
    end if;
    if v_line_id is not null then
      select category_id into v_cat from fin_budget_lines where id = v_line_id;
      if v_cat is null then return jsonb_build_object('result', 'bad_line'); end if;
    else
      -- Approved and verified spend always sits on a budget line.
      return jsonb_build_object('result', 'need_line');
    end if;
    update fin_expenses set
      title = case when char_length(v_title) between 3 and 120 then v_title else title end,
      notes = v_notes,
      category_id = v_cat,
      line_id = v_line_id,
      committee_id = v_committee,
      vendor_id = v_vendor,
      vendor_name = v_vendor_name,
      updated_at = now()
    where id = p_id;
    insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
    values (p_id, v_uid, v_row.status, v_row.status, 'Re-classified');
    return jsonb_build_object('result', 'ok', 'id', p_id, 'status', v_row.status);
  end if;

  if p_id is not null and v_row.status not in ('requested', 'submitted', 'needs_changes') then
    return jsonb_build_object('result', 'locked');
  end if;

  -- Validation shared by create and full edit.
  if char_length(v_title) not between 3 and 120 then
    return jsonb_build_object('result', 'bad_title');
  end if;
  if v_line_id is not null then
    select category_id into v_cat from fin_budget_lines where id = v_line_id;
    if v_cat is null then return jsonb_build_object('result', 'bad_line'); end if;
  end if;
  if v_cat is null or not exists (select 1 from fin_categories where id = v_cat) then
    return jsonb_build_object('result', 'need_category');
  end if;
  if v_paid_by not in ('org', 'self', 'advance') then
    return jsonb_build_object('result', 'bad_paid_by');
  end if;
  if v_paid_by = 'advance' then
    if v_adv is null or not exists (
      select 1 from fin_advances a where a.id = v_adv and a.holder_id = v_submitter and a.settled_at is null
    ) then
      return jsonb_build_object('result', 'bad_advance');
    end if;
  else
    v_adv := null;
  end if;
  if v_gst is not null and v_amount is not null and v_gst > v_amount then
    return jsonb_build_object('result', 'bad_gst');
  end if;

  if p_id is null then
    if p ->> 'mode' = 'request' then
      if v_estimate is null or v_estimate <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
      v_status := 'requested';
      v_amount := null; v_gst := null; v_bill_no := null; v_bill_date := null;
    elsif p ->> 'mode' = 'bill' then
      if v_amount is null or v_amount <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
      v_status := 'submitted';
    else
      return jsonb_build_object('result', 'bad_mode');
    end if;

    insert into fin_expenses (status, title, notes, category_id, line_id, committee_id, vendor_id, vendor_name,
      estimate_paise, amount_paise, gst_paise, bill_no, bill_date, paid_by, advance_id, submitted_by)
    values (v_status, v_title, v_notes, v_cat, v_line_id, v_committee, v_vendor, v_vendor_name,
      v_estimate, v_amount, v_gst, v_bill_no, v_bill_date, v_paid_by, v_adv, v_uid)
    returning id into v_id;
    insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
    values (v_id, v_uid, null, v_status, case when v_status = 'requested' then 'Request created' else 'Bill submitted' end);
    return jsonb_build_object('result', 'ok', 'id', v_id, 'status', v_status);
  end if;

  -- Full edit of a request or bill that isn't decided yet.
  v_has_bill := v_row.amount_paise is not null;
  if v_has_bill then
    if v_amount is null or v_amount <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  else
    if v_estimate is null or v_estimate <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
    v_amount := null; v_gst := null; v_bill_no := null; v_bill_date := null;
  end if;
  -- An edit answers "needs changes": it goes back for a decision.
  v_new_status := case
    when v_row.status = 'needs_changes' then case when v_has_bill then 'submitted' else 'requested' end
    else v_row.status end;

  update fin_expenses set
    status = v_new_status,
    title = v_title,
    notes = v_notes,
    category_id = v_cat,
    line_id = v_line_id,
    committee_id = v_committee,
    vendor_id = v_vendor,
    vendor_name = v_vendor_name,
    estimate_paise = case when v_has_bill then estimate_paise else v_estimate end,
    amount_paise = v_amount,
    gst_paise = v_gst,
    bill_no = v_bill_no,
    bill_date = v_bill_date,
    paid_by = v_paid_by,
    advance_id = v_adv,
    updated_at = now()
  where id = p_id;
  insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
  values (p_id, v_uid, v_row.status, v_new_status, case when v_new_status <> v_row.status then 'Edited and resubmitted' else 'Edited' end);
  return jsonb_build_object('result', 'ok', 'id', p_id, 'status', v_new_status);
end;
$$;

-- Attach the bill to an approved request: approved → submitted.
create or replace function fin_submit_bill(p_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row fin_expenses%rowtype;
  v_amount bigint := nullif(p ->> 'amount_paise', '')::bigint;
  v_gst bigint := nullif(p ->> 'gst_paise', '')::bigint;
  v_paid_by text := coalesce(nullif(p ->> 'paid_by', ''), 'self');
  v_adv uuid := nullif(p ->> 'advance_id', '')::uuid;
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_expenses where id = p_id for update;
  if not found or (v_row.submitted_by <> v_uid and not is_finance()) then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_row.status <> 'approved' then
    return jsonb_build_object('result', 'wrong_status');
  end if;
  if v_amount is null or v_amount <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  if v_gst is not null and v_gst > v_amount then return jsonb_build_object('result', 'bad_gst'); end if;
  if v_paid_by not in ('org', 'self', 'advance') then return jsonb_build_object('result', 'bad_paid_by'); end if;
  if v_paid_by = 'advance' then
    if v_adv is null or not exists (
      select 1 from fin_advances a where a.id = v_adv and a.holder_id = v_row.submitted_by and a.settled_at is null
    ) then
      return jsonb_build_object('result', 'bad_advance');
    end if;
  else
    v_adv := null;
  end if;

  update fin_expenses set
    status = 'submitted',
    amount_paise = v_amount,
    gst_paise = v_gst,
    bill_no = nullif(btrim(coalesce(p ->> 'bill_no', '')), ''),
    bill_date = nullif(p ->> 'bill_date', '')::date,
    vendor_name = coalesce(nullif(btrim(coalesce(p ->> 'vendor_name', '')), ''), vendor_name),
    vendor_id = coalesce(nullif(p ->> 'vendor_id', '')::uuid, vendor_id),
    paid_by = v_paid_by,
    advance_id = v_adv,
    updated_at = now()
  where id = p_id;
  insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
  values (p_id, v_uid, 'approved', 'submitted', 'Bill submitted');
  return jsonb_build_object('result', 'ok', 'id', p_id, 'status', 'submitted');
end;
$$;

-- Finance decides on a request or a bill.
--   approve: requested → approved, or submitted → verified (→ paid when it
--            was paid from a cash advance: that money has already gone).
--   return:  → needs_changes (a note is required).
--   reject:  → rejected (a note is required).
create or replace function fin_decide(p_id uuid, p_decision text, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row fin_expenses%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_amount bigint;
  v_limit bigint;
  v_budget bigint;
  v_used bigint;
  v_over_limit boolean;
  v_over_budget boolean;
  v_new text;
begin
  if v_uid is null or not is_finance() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'return', 'reject') then
    return jsonb_build_object('result', 'bad_decision');
  end if;
  select * into v_row from fin_expenses where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.status not in ('requested', 'submitted') then
    return jsonb_build_object('result', 'wrong_status');
  end if;
  if v_row.submitted_by = v_uid then
    return jsonb_build_object('result', 'own');
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    return jsonb_build_object('result', 'bad_note');
  end if;

  if p_decision in ('return', 'reject') then
    if v_note is null then return jsonb_build_object('result', 'need_note'); end if;
    v_new := case when p_decision = 'return' then 'needs_changes' else 'rejected' end;
    update fin_expenses set status = v_new, updated_at = now() where id = p_id;
    insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
    values (p_id, v_uid, v_row.status, v_new, v_note);
    return jsonb_build_object('result', 'ok', 'status', v_new);
  end if;

  if v_row.line_id is null then
    return jsonb_build_object('result', 'need_line');
  end if;
  if v_row.status = 'submitted' and not exists (
    select 1 from fin_files f where f.expense_id = p_id and f.kind = 'bill'
  ) then
    return jsonb_build_object('result', 'need_bill');
  end if;

  v_amount := case when v_row.status = 'requested' then v_row.estimate_paise else v_row.amount_paise end;
  select approval_limit_paise into v_limit from fin_settings where id = 1;
  v_budget := fin_line_budget(v_row.line_id);
  v_used := fin_line_used(v_row.line_id, p_id);
  v_over_limit := v_amount > coalesce(v_limit, 0);
  v_over_budget := v_used + v_amount > v_budget;
  if (v_over_limit or v_over_budget) and not is_super_admin() then
    return jsonb_build_object('result', 'needs_super_admin',
      'over_limit', v_over_limit, 'over_budget', v_over_budget,
      'remaining_paise', v_budget - v_used);
  end if;

  if v_row.status = 'requested' then
    v_new := 'approved';
    update fin_expenses set status = v_new, approved_by = v_uid, approved_at = now(),
      over_budget = v_over_budget, updated_at = now()
    where id = p_id;
  elsif v_row.paid_by = 'advance' then
    v_new := 'paid';
    update fin_expenses set status = v_new, verified_by = v_uid, verified_at = now(),
      payment_mode = 'advance', paid_on = current_date, paid_marked_by = v_uid, paid_marked_at = now(),
      over_budget = v_over_budget, updated_at = now()
    where id = p_id;
  else
    v_new := 'verified';
    update fin_expenses set status = v_new, verified_by = v_uid, verified_at = now(),
      over_budget = v_over_budget, updated_at = now()
    where id = p_id;
  end if;

  insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
  values (p_id, v_uid, v_row.status, v_new,
    nullif(concat_ws(' · ', v_note,
      case when v_over_budget then 'Over the line''s budget' end,
      case when v_over_limit then 'Above the approval limit' end), ''));
  return jsonb_build_object('result', 'ok', 'status', v_new, 'over_budget', v_over_budget);
end;
$$;

-- Mark verified bills paid, one or several with the same payment.
create or replace function fin_mark_paid(p_ids uuid[], p_mode text, p_ref text, p_paid_on date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ref text := nullif(btrim(coalesce(p_ref, '')), '');
  v_count integer;
begin
  if v_uid is null or not is_finance() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    return jsonb_build_object('result', 'none');
  end if;
  if p_mode not in ('upi', 'bank', 'cash', 'cheque', 'card', 'other') then
    return jsonb_build_object('result', 'bad_mode');
  end if;
  if p_mode <> 'cash' and v_ref is null then
    return jsonb_build_object('result', 'need_ref');
  end if;
  if v_ref is not null and char_length(v_ref) > 100 then
    return jsonb_build_object('result', 'bad_ref');
  end if;
  if p_paid_on is null or p_paid_on > current_date + 1 then
    return jsonb_build_object('result', 'bad_date');
  end if;

  perform 1 from fin_expenses where id = any(p_ids) for update;
  select count(*) into v_count from fin_expenses where id = any(p_ids) and status = 'verified';
  if v_count <> cardinality(p_ids) then
    return jsonb_build_object('result', 'wrong_status');
  end if;
  -- Nobody marks their own reimbursement paid.
  if exists (select 1 from fin_expenses where id = any(p_ids) and paid_by = 'self' and submitted_by = v_uid) then
    return jsonb_build_object('result', 'own');
  end if;

  update fin_expenses set status = 'paid', payment_mode = p_mode, payment_ref = v_ref, paid_on = p_paid_on,
    paid_marked_by = v_uid, paid_marked_at = now(), updated_at = now()
  where id = any(p_ids);
  insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
  select id, v_uid, 'verified', 'paid', concat_ws(' · ', upper(p_mode), v_ref) from unnest(p_ids) as id;
  return jsonb_build_object('result', 'ok', 'count', v_count);
end;
$$;

-- Withdraw a request or bill. The submitter or finance, until it's
-- verified; a verified (unpaid) bill only by the super-admin.
create or replace function fin_cancel_expense(p_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row fin_expenses%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_expenses where id = p_id for update;
  if not found or (v_row.submitted_by <> v_uid and not is_finance()) then
    return jsonb_build_object('result', 'not_found');
  end if;
  if v_row.status in ('paid', 'rejected', 'cancelled')
     or (v_row.status = 'verified' and not is_super_admin()) then
    return jsonb_build_object('result', 'locked');
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    return jsonb_build_object('result', 'bad_note');
  end if;
  update fin_expenses set status = 'cancelled', updated_at = now() where id = p_id;
  insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
  values (p_id, v_uid, v_row.status, 'cancelled', coalesce(v_note, 'Cancelled'));
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Record a file the caller uploaded to the finance-files bucket against
-- an expense, a fund receipt or an advance. Returns the reference numbers
-- of other expenses that already have the same file (same SHA-256).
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
  v_row fin_expenses%rowtype;
  v_id uuid;
  v_dupes jsonb;
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_kind not in ('bill', 'payment_proof', 'quote', 'acknowledgement', 'other') then
    return jsonb_build_object('result', 'bad_kind');
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> v_uid::text or not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'finance-files' and o.name = p_path
      and coalesce(o.owner_id, o.owner::text) = v_uid::text
  ) then
    return jsonb_build_object('result', 'bad_file');
  end if;

  if p_target = 'expense' then
    select * into v_row from fin_expenses where id = p_target_id;
    if not found or (v_row.submitted_by <> v_uid and not is_finance()) then
      return jsonb_build_object('result', 'not_found');
    end if;
    if v_row.status in ('rejected', 'cancelled')
       or (not is_finance() and v_row.status not in ('requested', 'approved', 'submitted', 'needs_changes')) then
      return jsonb_build_object('result', 'locked');
    end if;
    insert into fin_files (expense_id, kind, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
    values (p_target_id, p_kind, p_path, left(coalesce(nullif(p_name, ''), 'file'), 200), left(p_mime, 100), p_size, p_sha256, v_uid)
    returning id into v_id;
  elsif p_target in ('fund_receipt', 'advance') then
    if not is_finance() then return jsonb_build_object('result', 'not_found'); end if;
    if p_target = 'fund_receipt' and not exists (select 1 from fin_fund_receipts where id = p_target_id)
       or p_target = 'advance' and not exists (select 1 from fin_advances where id = p_target_id) then
      return jsonb_build_object('result', 'not_found');
    end if;
    insert into fin_files (fund_receipt_id, advance_id, kind, storage_path, file_name, mime_type, size_bytes, sha256, uploaded_by)
    values (case when p_target = 'fund_receipt' then p_target_id end,
            case when p_target = 'advance' then p_target_id end,
            p_kind, p_path, left(coalesce(nullif(p_name, ''), 'file'), 200), left(p_mime, 100), p_size, p_sha256, v_uid)
    returning id into v_id;
  else
    return jsonb_build_object('result', 'bad_target');
  end if;

  select coalesce(jsonb_agg(distinct e.ref_no), '[]'::jsonb) into v_dupes
  from fin_files f join fin_expenses e on e.id = f.expense_id
  where p_sha256 is not null and f.sha256 = p_sha256 and f.id <> v_id
    and e.id is distinct from p_target_id and e.status not in ('rejected', 'cancelled');

  return jsonb_build_object('result', 'ok', 'id', v_id, 'duplicates', v_dupes);
end;
$$;

-- Remove a file while its expense is still open. Returns the storage path
-- so the server can delete the object.
create or replace function fin_remove_file(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_file fin_files%rowtype;
  v_status text;
  v_submitter uuid;
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_file from fin_files where id = p_file_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;

  if v_file.expense_id is not null then
    select status, submitted_by into v_status, v_submitter from fin_expenses where id = v_file.expense_id;
    if not is_finance() and not (v_submitter = v_uid and v_file.uploaded_by = v_uid) then
      return jsonb_build_object('result', 'not_found');
    end if;
    if v_status not in ('requested', 'approved', 'submitted', 'needs_changes') then
      return jsonb_build_object('result', 'locked');
    end if;
    insert into fin_expense_events (expense_id, actor_id, from_status, to_status, note)
    values (v_file.expense_id, v_uid, v_status, v_status, 'Removed file: ' || v_file.file_name);
  elsif not is_finance() then
    return jsonb_build_object('result', 'not_found');
  end if;

  delete from fin_files where id = p_file_id;
  return jsonb_build_object('result', 'ok', 'path', v_file.storage_path);
end;
$$;

-- Ask to move money between two lines (finance).
create or replace function fin_request_reallocation(p_from uuid, p_to uuid, p_amount bigint, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not is_finance() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from = p_to
     or not exists (select 1 from fin_budget_lines where id = p_from)
     or not exists (select 1 from fin_budget_lines where id = p_to) then
    return jsonb_build_object('result', 'bad_line');
  end if;
  if p_amount is null or p_amount <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    return jsonb_build_object('result', 'need_reason');
  end if;
  insert into fin_reallocations (from_line_id, to_line_id, amount_paise, reason, requested_by)
  values (p_from, p_to, p_amount, btrim(p_reason), auth.uid())
  returning id into v_id;
  return jsonb_build_object('result', 'ok', 'id', v_id);
end;
$$;

-- The super-admin approves or rejects a reallocation.
create or replace function fin_decide_reallocation(p_id uuid, p_approve boolean, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_reallocations%rowtype;
  v_free bigint;
begin
  if auth.uid() is null or not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_reallocations where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.status <> 'pending' then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_approve then
    v_free := fin_line_budget(v_row.from_line_id) - fin_line_used(v_row.from_line_id, null);
    if v_free < v_row.amount_paise then
      return jsonb_build_object('result', 'insufficient', 'remaining_paise', v_free);
    end if;
  end if;
  update fin_reallocations set
    status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(),
    decision_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
  where id = p_id;
  return jsonb_build_object('result', 'ok');
end;
$$;

-- The super-admin locks (or unlocks) the approved budget.
create or replace function fin_set_budget_lock(p_lock boolean, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update fin_settings set
    budget_locked_at = case when p_lock then now() end,
    budget_locked_by = case when p_lock then auth.uid() end,
    approval_note = case when p_lock then left(nullif(btrim(coalesce(p_note, '')), ''), 300) else approval_note end,
    updated_at = now()
  where id = 1;
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Record cash handed back from an advance, and settle it when done.
create or replace function fin_update_advance(p_id uuid, p_returned bigint, p_settle boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advances%rowtype;
  v_spent bigint;
begin
  if auth.uid() is null or not is_finance() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_advances where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.settled_at is not null then return jsonb_build_object('result', 'settled'); end if;
  if v_row.holder_id = auth.uid() then return jsonb_build_object('result', 'own'); end if;
  if p_returned is null or p_returned < 0 then return jsonb_build_object('result', 'need_amount'); end if;

  select coalesce(sum(amount_paise), 0) into v_spent
  from fin_expenses where advance_id = p_id and status in ('verified', 'paid');
  if p_returned + v_spent > v_row.amount_paise then
    return jsonb_build_object('result', 'too_much', 'balance_paise', v_row.amount_paise - v_spent);
  end if;
  if p_settle and exists (
    select 1 from fin_expenses where advance_id = p_id and status in ('requested', 'approved', 'submitted', 'needs_changes')
  ) then
    return jsonb_build_object('result', 'open_bills');
  end if;
  if p_settle and p_returned + v_spent <> v_row.amount_paise then
    return jsonb_build_object('result', 'unbalanced', 'balance_paise', v_row.amount_paise - v_spent - p_returned);
  end if;

  update fin_advances set returned_paise = p_returned,
    settled_at = case when p_settle then now() end
  where id = p_id;
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Operations → My claims: the caller's own requests, bills and advances,
-- the categories and lines to choose from (no amounts), and, for committee
-- leads, where their committee's budget lines stand.
create or replace function my_fin_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'expenses', coalesce((
      select jsonb_agg(row_to_json(x) order by x.created_at desc)
      from (
        select e.id, e.ref_no, e.status, e.title, e.notes, e.category_id, c.name as category_name,
               e.line_id, l.description as line_description, e.vendor_name,
               e.estimate_paise, e.amount_paise, e.gst_paise, e.bill_no, e.bill_date,
               e.paid_by, e.advance_id, e.payment_mode, e.payment_ref, e.paid_on, e.created_at, e.updated_at,
               (select count(*) from fin_files f where f.expense_id = e.id) as file_count,
               (select ev.note from fin_expense_events ev
                 where ev.expense_id = e.id and ev.to_status in ('needs_changes', 'rejected')
                 order by ev.created_at desc limit 1) as last_feedback
        from fin_expenses e
        join fin_categories c on c.id = e.category_id
        left join fin_budget_lines l on l.id = e.line_id
        where e.submitted_by = v_uid
        order by e.created_at desc
        limit 200
      ) x
    ), '[]'::jsonb),
    'advances', coalesce((
      select jsonb_agg(row_to_json(a) order by a.given_on desc)
      from (
        select ad.id, ad.ref_no, ad.amount_paise, ad.purpose, ad.given_on, ad.returned_paise, ad.settled_at,
               coalesce((select sum(amount_paise) from fin_expenses
                         where advance_id = ad.id and status in ('verified', 'paid')), 0) as spent_paise,
               coalesce((select sum(amount_paise) from fin_expenses
                         where advance_id = ad.id and status = 'submitted'), 0) as pending_paise
        from fin_advances ad where ad.holder_id = v_uid
      ) a
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort_order) from fin_categories c
    ), '[]'::jsonb),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'category_id', l.category_id,
               'section', l.section, 'description', l.description) order by l.sort_order)
      from fin_budget_lines l
    ), '[]'::jsonb),
    'committee_lines', coalesce((
      select jsonb_agg(jsonb_build_object(
               'committee_name', cm.name, 'category_name', c.name, 'section', l.section,
               'description', l.description, 'budget_paise', s.budget_paise,
               'committed_paise', s.committed_paise, 'spent_paise', s.spent_paise,
               'remaining_paise', s.remaining_paise)
             order by c.sort_order, l.sort_order)
      from committee_members mine
      join committees cm on cm.id = mine.committee_id
      join fin_categories c on c.committee_id = mine.committee_id
      join fin_budget_lines l on l.category_id = c.id
      join fin_line_status s on s.line_id = l.id
      where mine.profile_id = v_uid and mine.position <> 'volunteer'
    ), '[]'::jsonb)
  );
end;
$$;

revoke execute on function fin_save_expense(uuid, jsonb) from public, anon;
revoke execute on function fin_submit_bill(uuid, jsonb) from public, anon;
revoke execute on function fin_decide(uuid, text, text) from public, anon;
revoke execute on function fin_mark_paid(uuid[], text, text, date) from public, anon;
revoke execute on function fin_cancel_expense(uuid, text) from public, anon;
revoke execute on function fin_add_file(text, uuid, text, text, text, text, bigint, text) from public, anon;
revoke execute on function fin_remove_file(uuid) from public, anon;
revoke execute on function fin_request_reallocation(uuid, uuid, bigint, text) from public, anon;
revoke execute on function fin_decide_reallocation(uuid, boolean, text) from public, anon;
revoke execute on function fin_set_budget_lock(boolean, text) from public, anon;
revoke execute on function fin_update_advance(uuid, bigint, boolean) from public, anon;
revoke execute on function my_fin_overview() from public, anon;
grant execute on function fin_save_expense(uuid, jsonb) to authenticated;
grant execute on function fin_submit_bill(uuid, jsonb) to authenticated;
grant execute on function fin_decide(uuid, text, text) to authenticated;
grant execute on function fin_mark_paid(uuid[], text, text, date) to authenticated;
grant execute on function fin_cancel_expense(uuid, text) to authenticated;
grant execute on function fin_add_file(text, uuid, text, text, text, text, bigint, text) to authenticated;
grant execute on function fin_remove_file(uuid) to authenticated;
grant execute on function fin_request_reallocation(uuid, uuid, bigint, text) to authenticated;
grant execute on function fin_decide_reallocation(uuid, boolean, text) to authenticated;
grant execute on function fin_set_budget_lock(boolean, text) to authenticated;
grant execute on function fin_update_advance(uuid, bigint, boolean) to authenticated;
grant execute on function my_fin_overview() to authenticated;

-- ===========================================================================
-- 6. Storage: bills, payment proofs, quotes and acknowledgements.
--    Private. Staff upload only into their own folder (<user id>/…); reads
--    go through the server, which checks access and signs a short link.
-- ===========================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('finance-files', 'finance-files', false, 15728640,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "finance_files_insert" on storage.objects;
create policy "finance_files_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'finance-files'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and (select is_staff())
  );

-- ===========================================================================
-- 7. The approved budget, from "IEEE Gignite EVENT BUDGET (Finalised).xlsx".
--    Total ₹16,56,629.58. Loaded once, unlocked: admins check it against
--    the sheet, then the super-admin locks it from Finance → Budget.
-- ===========================================================================

do $$
begin
  if exists (select 1 from fin_categories) then
    return;
  end if;

  insert into fin_categories (code, name, committee_id, sort_order)
  select v.code, v.name, (select id from committees where slug = v.committee), v.sort_order
  from (values
    ('venue', 'Venue', null, 1),
    ('food', 'Food', 'food', 2),
    ('snacks', 'Snacks & refreshments', 'food', 3),
    ('goodies', 'Goodies', null, 4),
    ('hospitality', 'Hospitality', 'hospitality', 5),
    ('accommodation', 'Accommodation', 'hospitality', 6),
    ('media_rental', 'Media rental', 'media', 7),
    ('transport', 'Transport', 'logistics', 8),
    ('prize_money', 'Prize money', null, 9),
    ('ca_prizes', 'CA prizes', null, 10),
    ('marketing', 'Marketing', 'media', 11)
  ) as v(code, name, committee, sort_order);

  insert into fin_budget_lines (category_id, sort_order, section, description, details,
    quantity, unit_label, unit_rate_paise, days, gst_rate, approved_paise)
  select c.id, v.sort_order, v.section, v.description, v.details,
    v.quantity, v.unit_label, v.unit_rate_paise, v.days, v.gst_rate, v.approved_paise
  from (values
    -- Venue: ₹5,87,654.00 (excluding taxes)
    ('venue', 1, 'Venue', 'LED wall', null, 340::numeric, 'sq ft', 13000::bigint, null::numeric, null::numeric, 4420000::bigint),
    ('venue', 2, 'Venue', 'Box speaker', null, 8, 'nos', 250000, null, null, 2000000),
    ('venue', 3, 'Venue', 'Truss (light)', null, 1, null, 1500000, null, null, 1500000),
    ('venue', 4, 'Venue', 'AC (65 ton)', null, 65, 'ton', 180000, null, null, 11700000),
    ('venue', 5, 'Venue', 'Generator', null, 2, 'nos', 1200000, null, null, 2400000),
    ('venue', 6, 'Venue', 'Small generator', null, 1, 'nos', 800000, null, null, 800000),
    ('venue', 7, 'Venue', 'Diesel', null, 1, null, 7800000, null, null, 7800000),
    ('venue', 8, 'Venue', 'LED strip light (90 m)', null, 90, 'm', 15000, null, null, 1350000),
    ('venue', 9, 'Venue', 'LED par light', null, 70, 'nos', 35000, null, null, 2450000),
    ('venue', 10, 'Venue', 'Table + cloth', null, 25, 'nos', 30000, null, null, 750000),
    ('venue', 11, 'Venue', 'Face light', null, 20, 'nos', 45000, null, null, 900000),
    ('venue', 12, 'Venue', 'Spot light (MH)', null, 30, 'nos', 35000, null, null, 1050000),
    ('venue', 13, 'Venue', 'Power sockets', null, 100, 'nos', 8000, null, null, 800000),
    ('venue', 14, 'Venue', 'Wall masking (inside auditorium)', null, 1, null, 9000000, null, null, 9000000),
    ('venue', 15, 'Venue', 'Wall masking (auditorium entrance tunnel)', null, 1, null, 2500000, null, null, 2500000),
    ('venue', 16, 'Venue', 'Coffee machine', null, 1, 'nos', 290000, null, null, 290000),
    ('venue', 17, 'Venue', 'Tea/coffee powder', null, 1, null, 190000, null, null, 190000),
    ('venue', 18, 'Venue', 'Standee flyers (with flex)', null, 6, 'nos', 224200, null, null, 1345200),
    ('venue', 19, 'Venue', 'Banners', null, 10, 'nos', 106200, null, null, 1062000),
    ('venue', 20, 'Venue', 'Winner prize cheque', null, 3, 'nos', 212400, null, null, 637200),
    ('venue', 21, 'Venue', 'Kilo sheet', null, 4, 'nos', 6000, null, null, 24000),
    ('venue', 22, 'Venue', 'Rivet gun', null, 1, 'nos', 65000, null, null, 65000),
    ('venue', 23, 'Venue', 'Bean bag', null, 30, 'nos', 75000, null, null, 2250000),
    ('venue', 24, 'Venue', 'First-aid kit (with sanitary pads)', null, 1, null, 282000, null, null, 282000),
    ('venue', 25, 'Venue', 'Decor props', null, 1, null, 490000, null, null, 490000),
    ('venue', 26, 'Venue', 'Logo flex 7×6', null, 1, 'nos', 140000, null, null, 140000),
    ('venue', 27, 'Venue', '3D decor props', null, 1, null, 270000, null, null, 270000),
    ('venue', 28, 'Venue', 'Polaroid', null, 1, null, 700000, null, null, 700000),
    ('venue', 29, 'Venue', 'Paper cups (drinking cups)', null, 1, null, 50000, null, null, 50000),
    ('venue', 30, 'Venue', 'Miscellaneous', null, 1, null, 1550000, null, null, 1550000),

    -- Food: ₹2,93,100.00 (excluding taxes)
    ('food', 1, 'Day 0', 'Dinner', 'Aloo gobi masala, Nadan chicken curry, Veg pulao, Chapathi, Ice cream', 65, 'plates', 18000, null, null, 1170000),
    ('food', 2, 'Day 1', 'Breakfast', 'Sambar, Chutney, Bhaji, Dosa (live), Poori, Idli, Tea/coffee', 150, 'plates', 10500, null, null, 1575000),
    ('food', 3, 'Day 1', 'Lunch', 'Veg biriyani, Chicken biriyani, Chicken 65, Gobi 65, Pickle, Raitha, Pappadam, Coleslaw salad, Russian salad, Gulab jamun, Ice cream', 210, 'plates', 34000, null, null, 7140000),
    ('food', 4, 'Day 1', 'Dinner', 'Veg/non-veg soup, Butter chicken masala, Chilli gobi (gravy), Veg fried rice, Porotta/naan, Cut fruits, Ice cream', 210, 'plates', 33000, null, null, 6930000),
    ('food', 5, 'Day 2', 'Breakfast', 'Chicken kuruma, Veg kuruma, Appam, Idiyappam, Cut fruits, Tea/coffee', 210, 'plates', 21000, null, null, 4410000),
    ('food', 6, 'Day 2', 'Lunch', 'Veg soup, Chicken soup, Coin porotta, Pathiri, Matta rice, Chicken varutharachathu, Paneer butter masala, Meen molakittathu, Angamaly manga curry, Thoran, Aviyal, Pickle, Pappadam, Carrot halwa, Ice cream', 210, 'plates', 38500, null, null, 8085000),

    -- Snacks & refreshments: ₹46,550.00
    ('snacks', 1, 'Day 1', 'Morning snack', 'Cookies or biscuits, tea & coffee', 210, 'people', 4750, null, null, 997500),
    ('snacks', 2, 'Day 1', 'Evening snack', 'Veg sandwich, tea & coffee', 210, 'people', 6000, null, null, 1260000),
    ('snacks', 3, 'Day 1', 'Midnight snack box', 'Chips, roasted peanuts, 2 biscuit packets, 200 ml juice bottle', 100, 'boxes', 14000, null, null, 1400000),
    ('snacks', 4, 'Day 2', 'Evening snack', 'Cookies or biscuits, tea & coffee', 210, 'people', 4750, null, null, 997500),

    -- Goodies: ₹2,17,632.06 (GST included)
    ('goodies', 1, 'Deccan Expedition goodies', 'Notepad (with print)', null, 125, 'nos', 4700, null, 18, 693250),
    ('goodies', 2, 'Deccan Expedition goodies', 'Premium polo T-shirt', null, 210, 'nos', 49000, null, 18, 12142200),
    ('goodies', 3, 'Deccan Expedition goodies', 'Premium cap', null, 125, 'nos', 12000, null, 5, 1575000),
    ('goodies', 4, 'Deccan Expedition goodies', 'Metal pen (without case)', null, 125, 'nos', 3400, null, 12, 476000),
    ('goodies', 5, 'Deccan Expedition goodies', 'ID card (double-side lamination)', null, 220, 'nos', 3000, null, 18, 778800),
    ('goodies', 6, 'Deccan Expedition goodies', 'Lanyard', null, 210, 'nos', 3700, null, 18, 916860),
    ('goodies', 7, 'Deccan Expedition goodies', 'Tote bag', null, 125, 'nos', 18000, null, 5, 2362500),
    ('goodies', 8, 'Deccan Expedition goodies', 'Laptop sticker', null, 125, 'nos', 2700, null, 18, 398250),
    ('goodies', 9, 'Deccan Expedition goodies', 'Customised trophy & medal label sticker', null, 11, 'nos', 2700, null, 18, 35046),
    ('goodies', 10, 'Deccan Expedition goodies', 'Laptop bag (single embroidery)', null, 10, 'nos', 42500, null, 18, 501500),
    ('goodies', 11, 'Awards, recognition & certification', '1st prize trophy', null, 1, 'nos', 190000, null, 5, 199500),
    ('goodies', 12, 'Awards, recognition & certification', '2nd prize trophy', null, 1, 'nos', 150000, null, 5, 157500),
    ('goodies', 13, 'Awards, recognition & certification', '3rd prize trophy', null, 1, 'nos', 111000, null, 5, 116550),
    ('goodies', 14, 'Awards, recognition & certification', 'Prize position certificates', null, 15, 'nos', 32000, null, null, 480000),
    ('goodies', 15, 'Awards, recognition & certification', 'Participation certificates', null, 100, 'nos', 2000, null, null, 200000),
    ('goodies', 16, 'Awards, recognition & certification', 'Mementos (mentors, guests)', null, 12, 'nos', 35000, null, null, 420000),
    ('goodies', 17, 'Awards, recognition & certification', 'Medals', null, 15, 'nos', 7000, null, 5, 110250),
    ('goodies', 18, 'Stationery', 'Stationery items', 'Pocket files, A4 sheet bundle, pens, pencils, erasers, sharpeners', 1, null, 200000, null, null, 200000),

    -- Hospitality: ₹6,550.00
    ('hospitality', 1, 'Hospitality', 'Refreshments', null, 1, null, 125000, null, null, 125000),
    ('hospitality', 2, 'Hospitality', 'Snacks', null, 1, null, 220000, null, null, 220000),
    ('hospitality', 3, 'Hospitality', 'Rose', null, 20, 'nos', 5500, null, null, 110000),
    ('hospitality', 4, 'Hospitality', 'Miscellaneous', null, 1, null, 200000, null, null, 200000),

    -- Accommodation: ₹66,615.52
    ('accommodation', 1, 'Accommodation', 'Bed rental', null, 50, 'beds', 11000, null, null, 550000),
    ('accommodation', 2, 'Accommodation', 'Core team', null, 1, null, 3000000, null, null, 3000000),
    ('accommodation', 3, 'Guest rooms', 'Guest rooms (1 night)', null, 4, 'rooms', 260000, null, 5.12, 1093248),
    ('accommodation', 4, 'Guest rooms', 'Guest rooms (2 nights)', null, 4, 'rooms', 480000, null, 5.12, 2018304),

    -- Media rental: ₹29,028.00 (3-day rental, GST included)
    ('media_rental', 1, 'Camera', 'Sony a7 V mirrorless camera', null, 1, 'nos', 220000, 3, 18, 778800),
    ('media_rental', 2, 'Camera', 'Sony FE 28-70 mm f/2 GM lens', null, 1, 'nos', 150000, 3, 18, 531000),
    ('media_rental', 3, 'Camera', 'DJI RS 5 gimbal stabiliser', null, 1, 'nos', 150000, 3, 18, 531000),
    ('media_rental', 4, 'Communication', 'Walkie-talkie', null, 10, 'nos', 25000, 3, 18, 885000),
    ('media_rental', 5, 'Sound', 'Speaker', null, 1, 'nos', 50000, 3, 18, 177000),

    -- Transport: ₹54,500.00
    ('transport', 1, 'Transport', 'Bed transportation', null, 1, null, 400000, null, null, 400000),
    ('transport', 2, 'Transport', 'IEEE SPS Kerala Chapter travel expenses', null, 1, null, 1300000, null, null, 1300000),
    ('transport', 3, 'Transport', 'Gadgeon team travel expenses', null, 1, null, 3000000, null, null, 3000000),
    ('transport', 4, 'Transport', 'Volunteer transportation (expected)', null, 1, null, 750000, null, null, 750000),

    -- Approved as single amounts.
    ('prize_money', 1, null, 'Prize money (1st, 2nd and 3rd)', null, null, null, null, null, null, 30000000),
    ('ca_prizes', 1, null, 'Campus ambassador prizes', null, null, null, null, null, null, 3000000),
    ('marketing', 1, null, 'Marketing', null, null, null, null, null, null, 2500000)
  ) as v(code, sort_order, section, description, details, quantity, unit_label, unit_rate_paise, days, gst_rate, approved_paise)
  join fin_categories c on c.code = v.code;
end;
$$;
