-- Finance: requests above the budget, and asking the Super Admin for more.
--
-- * A requester can submit a cash advance or vendor bill of any amount; the
--   budget is no longer checked when submitting.
-- * The Budget Owner still approves only what the subcategory can cover
--   (fin_decide_advance / fin_decide_bill keep that check). When a request
--   is over, they ask the Super Admin for extra budget (a budget request).
-- * The Super Admin grants it by raising the subcategory (a revision),
--   moving money from other subcategories (reallocations), or both; each
--   piece is recorded in fin_budget_changes, linked to the budget request.

-- ===========================================================================
-- 1. Submitting no longer checks the budget.
-- ===========================================================================

create or replace function fin_submit_advance(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_advances%rowtype;
  v_block text;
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

create or replace function fin_submit_bill(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_bills%rowtype;
  v_block text;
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
  update fin_bills set approval_status = 'submitted', version = version + 1, submitted_at = now(), updated_at = now()
  where id = p_id returning * into v_row;
  insert into fin_versions (target_type, target_id, version_no, snapshot, created_by)
  values ('bill', p_id, v_row.version, to_jsonb(v_row), auth.uid());
  perform fin_log('submitted', 'bill', p_id, 'draft', 'submitted', null, null, null, 'v' || v_row.version);
  return jsonb_build_object('result', 'ok');
end;
$$;

-- ===========================================================================
-- 2. Budget requests (Budget Owner → Super Admin).
-- ===========================================================================

create table if not exists fin_budget_requests (
  id uuid primary key default gen_random_uuid(),
  ref_no bigint generated always as identity unique,
  line_id uuid not null references fin_budget_lines(id) on delete restrict,
  advance_id uuid references fin_advances(id) on delete cascade,
  bill_id uuid references fin_bills(id) on delete cascade,
  -- The extra amount asked for.
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null check (char_length(btrim(reason)) between 5 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  requested_by uuid references profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  -- What the Super Admin added in the end (may differ from the ask).
  granted_paise bigint check (granted_paise is null or granted_paise > 0),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  constraint fin_budget_requests_one_target check (num_nonnulls(advance_id, bill_id) = 1)
);
create index if not exists fin_budget_requests_status_idx on fin_budget_requests (status, requested_at);
create index if not exists fin_budget_requests_advance_idx on fin_budget_requests (advance_id);
create index if not exists fin_budget_requests_bill_idx on fin_budget_requests (bill_id);
-- At most one open ask per advance or bill.
create unique index if not exists fin_budget_requests_one_pending
  on fin_budget_requests ((coalesce(advance_id, bill_id))) where status = 'pending';

-- Each budget change made to answer a request points back at it.
alter table fin_budget_changes
  add column if not exists budget_request_id uuid references fin_budget_requests(id) on delete restrict;
create index if not exists fin_budget_changes_request_idx on fin_budget_changes (budget_request_id);

alter table fin_budget_requests enable row level security;
drop policy if exists "fin_budget_requests_select" on fin_budget_requests;
create policy "fin_budget_requests_select" on fin_budget_requests for select using (fin_sees_all());

-- Rows change only through the functions below.
revoke all on fin_budget_requests from public, anon, authenticated;
grant select on fin_budget_requests to authenticated;
grant all on fin_budget_requests to service_role;

-- ---------------------------------------------------------------------------
-- Internal: make one revision or reallocation (checks shape and money; not
-- who is calling). fin_change_budget and fin_decide_budget_request use it.
-- ---------------------------------------------------------------------------
create or replace function fin_apply_budget_change(
  p_kind text, p_from uuid, p_to uuid, p_amount bigint, p_reason text, p_effective date, p_ref text, p_request uuid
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

  insert into fin_budget_changes (kind, from_line_id, to_line_id, amount_paise, reason, effective_date, approval_ref, created_by, budget_request_id)
  values (p_kind, case when p_kind = 'reallocation' then p_from end, p_to, p_amount, btrim(p_reason), p_effective,
    nullif(btrim(p_ref), ''), auth.uid(), p_request)
  returning id into v_id;
  perform fin_log('budget_' || p_kind, 'budget_change', v_id, null, null, p_reason, null,
    jsonb_build_object('from_line_id', p_from, 'to_line_id', p_to, 'amount_paise', p_amount, 'effective_date', p_effective,
      'budget_request_id', p_request), p_ref);
  return jsonb_build_object('result', 'ok', 'id', v_id);
end;
$$;
revoke execute on function fin_apply_budget_change(text, uuid, uuid, bigint, text, date, text, uuid) from public, anon, authenticated;

-- Same signature and behaviour as before; now shares the code above.
create or replace function fin_change_budget(
  p_kind text, p_from uuid, p_to uuid, p_amount bigint, p_reason text, p_effective date, p_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return fin_apply_budget_change(p_kind, p_from, p_to, p_amount, p_reason, p_effective, p_ref, null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Budget Owner: ask the Super Admin for extra budget for a request that is
-- waiting for a decision.
-- ---------------------------------------------------------------------------
create or replace function fin_request_budget(p_target text, p_id uuid, p_amount bigint, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line uuid;
  v_status text;
  v_id uuid;
  v_ref bigint;
begin
  if not fin_is_owner() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if fin_budget_unlocked() then return jsonb_build_object('result', 'budget_not_approved'); end if;
  if p_target = 'advance' then
    select line_id, approval_status into v_line, v_status from fin_advances where id = p_id for update;
  elsif p_target = 'bill' then
    select line_id, approval_status into v_line, v_status from fin_bills where id = p_id for update;
  else
    return jsonb_build_object('result', 'bad_target');
  end if;
  if v_line is null then return jsonb_build_object('result', 'not_found'); end if;
  if v_status not in ('submitted', 'under_review') then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000000 then return jsonb_build_object('result', 'need_amount'); end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 1000 then
    return jsonb_build_object('result', 'need_reason');
  end if;
  if exists (select 1 from fin_budget_requests where coalesce(advance_id, bill_id) = p_id and status = 'pending') then
    return jsonb_build_object('result', 'already_asked');
  end if;

  insert into fin_budget_requests (line_id, advance_id, bill_id, amount_paise, reason, requested_by)
  values (v_line, case when p_target = 'advance' then p_id end, case when p_target = 'bill' then p_id end,
    p_amount, btrim(p_reason), auth.uid())
  returning id, ref_no into v_id, v_ref;
  perform fin_log('budget_requested', 'budget_request', v_id, null, 'pending', p_reason, null,
    jsonb_build_object('amount_paise', p_amount, 'target', p_target, 'target_id', p_id, 'line_id', v_line), 'BR-' || lpad(v_ref::text, 4, '0'));
  perform fin_log('budget_requested', p_target, p_id, null, null, p_reason, null,
    jsonb_build_object('amount_paise', p_amount, 'budget_request_id', v_id), 'BR-' || lpad(v_ref::text, 4, '0'));
  return jsonb_build_object('result', 'ok', 'id', v_id, 'ref_no', v_ref);
end;
$$;

-- Budget Owner: withdraw an ask that hasn't been decided.
create or replace function fin_withdraw_budget_request(p_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_budget_requests%rowtype;
begin
  if not fin_is_owner() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_budget_requests where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.status <> 'pending' then return jsonb_build_object('result', 'wrong_status'); end if;
  if char_length(coalesce(p_note, '')) > 1000 then return jsonb_build_object('result', 'bad_note'); end if;
  update fin_budget_requests set status = 'withdrawn', decision_note = nullif(btrim(p_note), ''),
    decided_by = auth.uid(), decided_at = now()
  where id = p_id;
  perform fin_log('budget_request_withdrawn', 'budget_request', p_id, 'pending', 'withdrawn', p_note, null, null, 'BR-' || lpad(v_row.ref_no::text, 4, '0'));
  perform fin_log('budget_request_withdrawn', case when v_row.advance_id is not null then 'advance' else 'bill' end,
    coalesce(v_row.advance_id, v_row.bill_id), null, null, p_note, null, null, 'BR-' || lpad(v_row.ref_no::text, 4, '0'));
  return jsonb_build_object('result', 'ok');
end;
$$;

-- Super Admin: grant or refuse. p_sources is a list of
--   {"from_line_id": <uuid or null>, "amount_paise": <n>}
-- where a null from_line_id raises the budget (total goes up) and a line id
-- moves that much of its available money into the requested subcategory.
create or replace function fin_decide_budget_request(p_id uuid, p_decision text, p_note text, p_sources jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row fin_budget_requests%rowtype;
  v_target text;
  v_target_id uuid;
  v_src jsonb;
  v_from uuid;
  v_amount bigint;
  v_total bigint := 0;
  v_reason text;
  v_res jsonb;
  r record;
begin
  if not is_super_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into v_row from fin_budget_requests where id = p_id for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;
  if v_row.status <> 'pending' then return jsonb_build_object('result', 'wrong_status'); end if;
  if p_decision not in ('approve', 'reject') then return jsonb_build_object('result', 'bad_decision'); end if;
  if char_length(coalesce(p_note, '')) > 1000 then return jsonb_build_object('result', 'bad_note'); end if;
  v_target := case when v_row.advance_id is not null then 'advance' else 'bill' end;
  v_target_id := coalesce(v_row.advance_id, v_row.bill_id);

  if p_decision = 'reject' then
    if char_length(btrim(coalesce(p_note, ''))) < 3 then return jsonb_build_object('result', 'need_note'); end if;
    update fin_budget_requests set status = 'rejected', decision_note = btrim(p_note), decided_by = auth.uid(), decided_at = now()
    where id = p_id;
    perform fin_log('budget_request_rejected', 'budget_request', p_id, 'pending', 'rejected', p_note, null, null, 'BR-' || lpad(v_row.ref_no::text, 4, '0'));
    perform fin_log('budget_request_rejected', v_target, v_target_id, null, null, p_note, null, null, 'BR-' || lpad(v_row.ref_no::text, 4, '0'));
    return jsonb_build_object('result', 'ok');
  end if;

  -- Check every piece before changing anything.
  if p_sources is null or jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) = 0 or jsonb_array_length(p_sources) > 20 then
    return jsonb_build_object('result', 'need_sources');
  end if;
  for v_src in select * from jsonb_array_elements(p_sources) loop
    begin
      v_from := nullif(v_src->>'from_line_id', '')::uuid;
      v_amount := (v_src->>'amount_paise')::bigint;
    exception when others then
      return jsonb_build_object('result', 'need_sources');
    end;
    if v_amount is null or v_amount <= 0 then return jsonb_build_object('result', 'need_amount'); end if;
    if v_from = v_row.line_id or (v_from is not null and not exists (select 1 from fin_budget_lines where id = v_from)) then
      return jsonb_build_object('result', 'bad_line');
    end if;
    v_total := v_total + v_amount;
  end loop;
  for r in
    select nullif(s->>'from_line_id', '')::uuid as from_id, sum((s->>'amount_paise')::bigint) as amount
    from jsonb_array_elements(p_sources) s
    where nullif(s->>'from_line_id', '') is not null
    group by 1
  loop
    if fin_lock_available(r.from_id) < r.amount then
      return jsonb_build_object('result', 'insufficient', 'available_paise', fin_line_available(r.from_id), 'line_id', r.from_id);
    end if;
  end loop;

  v_reason := left('Budget request BR-' || v_row.ref_no || ': ' || btrim(v_row.reason), 500);
  for v_src in select * from jsonb_array_elements(p_sources) loop
    v_from := nullif(v_src->>'from_line_id', '')::uuid;
    v_amount := (v_src->>'amount_paise')::bigint;
    v_res := fin_apply_budget_change(case when v_from is null then 'revision' else 'reallocation' end,
      v_from, v_row.line_id, v_amount, v_reason, current_date, 'BR-' || lpad(v_row.ref_no::text, 4, '0'), p_id);
    if v_res->>'result' <> 'ok' then
      -- Checked above, so this shouldn't happen; undo everything if it does.
      raise exception 'budget change failed: %', v_res->>'result';
    end if;
  end loop;

  update fin_budget_requests set status = 'approved', granted_paise = v_total, decision_note = nullif(btrim(p_note), ''),
    decided_by = auth.uid(), decided_at = now()
  where id = p_id;
  perform fin_log('budget_request_approved', 'budget_request', p_id, 'pending', 'approved', p_note, null,
    jsonb_build_object('granted_paise', v_total, 'sources', p_sources), 'BR-' || lpad(v_row.ref_no::text, 4, '0'));
  perform fin_log('budget_request_approved', v_target, v_target_id, null, null, p_note, null,
    jsonb_build_object('granted_paise', v_total), 'BR-' || lpad(v_row.ref_no::text, 4, '0'));
  return jsonb_build_object('result', 'ok', 'granted_paise', v_total, 'available_paise', fin_line_available(v_row.line_id));
end;
$$;

-- An ask is withdrawn by itself when its advance or bill is rejected,
-- returned to the requester or cancelled.
create or replace function fin_budget_request_follow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.approval_status in ('rejected', 'returned', 'cancelled') and old.approval_status is distinct from new.approval_status then
    update fin_budget_requests
    set status = 'withdrawn', decided_at = now(), decided_by = auth.uid(),
      decision_note = 'The request was ' || new.approval_status || ', so the ask was withdrawn.'
    where status = 'pending' and coalesce(advance_id, bill_id) = new.id;
  end if;
  return new;
end;
$$;
revoke execute on function fin_budget_request_follow() from public, anon, authenticated;

drop trigger if exists fin_advances_budget_request_follow on fin_advances;
create trigger fin_advances_budget_request_follow after update of approval_status on fin_advances
  for each row execute function fin_budget_request_follow();
drop trigger if exists fin_bills_budget_request_follow on fin_bills;
create trigger fin_bills_budget_request_follow after update of approval_status on fin_bills
  for each row execute function fin_budget_request_follow();

do $$
declare
  f text;
begin
  foreach f in array array[
    'fin_submit_advance(uuid)',
    'fin_submit_bill(uuid)',
    'fin_change_budget(text, uuid, uuid, bigint, text, date, text)',
    'fin_request_budget(text, uuid, bigint, text)',
    'fin_withdraw_budget_request(uuid, text)',
    'fin_decide_budget_request(uuid, text, text, jsonb)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
