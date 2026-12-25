-- Finance: an advance that balances because money was refunded shows
-- "Refunded" instead of "Settled", so it's clear the money came back.
--   settled  = balanced by verified bills alone
--   refunded = balanced, and at least part of it was refunded

alter table fin_advances drop constraint if exists fin_advances_lifecycle_status_check;
alter table fin_advances add constraint fin_advances_lifecycle_status_check check (lifecycle_status in (
  'not_started', 'active', 'partially_accounted', 'refund_pending', 'settled', 'refunded', 'closed'));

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
    when t.open_entries = 0 and t.outstanding_paise = 0 and t.disbursed_paise > 0 and t.refunds_paise > 0 then 'refunded'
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


-- Re-work the status of advances already settled with a refund.
do $$
declare
  r record;
begin
  for r in select id from fin_advances where lifecycle_status = 'settled' loop
    perform fin_advance_refresh(r.id);
  end loop;
end;
$$;
