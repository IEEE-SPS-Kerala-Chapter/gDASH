-- Several roles per staff account, with a switch.
--
-- One email can now hold several roles (e.g. Admin + Judge). profiles.roles
-- lists every role the person holds; profiles.role stays the ACTIVE role,
-- the one they are acting as right now. Every existing permission check
-- (is_admin(), is_finance(), RLS policies, the app) keeps reading
-- profiles.role, so it applies to whichever role is active and nothing
-- else changes. Switching sets profiles.role to another role from
-- profiles.roles; only the server does that (app/actions/profile.ts,
-- switchActiveRole), and only the super-admin changes profiles.roles
-- (app/actions/admin.ts, setStaffRoles).
--
-- Fairness rules for people who are both an admin and a judge:
--   * nobody can assign a team to themselves to judge;
--   * scores are given only while acting as Judge;
--   * while acting as Admin, you can't see other judges' scores for a team
--     assigned to you until you have submitted your own score for it.
--
-- Two-factor sign-in: required if ANY role held requires it (super_admin,
-- finance), so switching never lands in a role the session isn't
-- protected enough for.

alter table profiles add column if not exists roles text[];
update profiles set roles = array[role] where roles is null or cardinality(roles) = 0;
alter table profiles alter column roles set not null;
alter table profiles alter column roles set default '{}';

alter table profiles drop constraint if exists profiles_roles_check;
alter table profiles add constraint profiles_roles_check check (
  cardinality(roles) between 1 and 5
  and roles <@ array['admin', 'judge', 'volunteer', 'super_admin', 'finance']::text[]
  and role = any(roles)
);

create index if not exists profiles_roles_idx on profiles using gin (roles);

-- A profile created with just a role (e.g. by scripts/seed-*.mjs) holds
-- that one role.
create or replace function profiles_default_roles()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.roles is null or cardinality(new.roles) = 0 then
    new.roles := array[new.role];
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_default_roles on profiles;
create trigger profiles_default_roles
  before insert on profiles
  for each row execute function profiles_default_roles();
revoke execute on function profiles_default_roles() from public, anon, authenticated;

-- Role and identity (now including roles) change only through the server.
create or replace function profiles_protect_privileged_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    if tg_op = 'INSERT' then
      raise exception 'staff profiles can only be created by the server' using errcode = '42501';
    end if;
    if new.role is distinct from old.role or new.roles is distinct from old.roles
       or new.id is distinct from old.id or new.email is distinct from old.email then
      raise exception 'profile role and identity can only be changed by the server' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- 2FA: required when any role held requires it, whichever role is active.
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
        where p.id = auth.uid() and p.roles && array['super_admin', 'finance']::text[]
      )
    )
  );
$$;

-- Assigning teams: the person must hold the Judge role (whatever they are
-- acting as now), and nobody assigns a team to themselves.
drop policy if exists "registration_assignments_insert_admin" on registration_assignments;
create policy "registration_assignments_insert_admin" on registration_assignments
  for insert with check (
    is_admin()
    and judge_id <> auth.uid()
    and exists (select 1 from profiles where id = judge_id and 'judge' = any(roles))
    and exists (
      select 1 from registrations r
      where r.id = registration_id and r.verification_status = 'verified'
    )
  );

-- True unless the caller is assigned to judge this registration and hasn't
-- submitted their own score for it yet. Security definer: it reads
-- judge_scores from inside judge_scores' own policy.
create or replace function can_see_other_scores(p_registration_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from registration_assignments ra
    where ra.registration_id = p_registration_id
      and ra.judge_id = auth.uid()
      and not exists (
        select 1 from judge_scores s
        where s.registration_id = ra.registration_id
          and s.judge_id = auth.uid()
          and s.status = 'submitted'
      )
  );
$$;
revoke execute on function can_see_other_scores(uuid) from public, anon;
grant execute on function can_see_other_scores(uuid) to authenticated;

drop policy if exists "judge_scores_select" on judge_scores;
create policy "judge_scores_select" on judge_scores
  for select using (
    (staff_mfa_ok() and judge_id = auth.uid())
    or (is_admin() and can_see_other_scores(registration_id))
  );

-- Scores are given while acting as Judge.
drop policy if exists "judge_scores_insert" on judge_scores;
create policy "judge_scores_insert" on judge_scores
  for insert with check (
    staff_mfa_ok()
    and judge_id = auth.uid()
    and exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'judge')
    and exists (
      select 1 from registration_assignments ra
      where ra.registration_id = judge_scores.registration_id and ra.judge_id = auth.uid()
    )
  );

drop policy if exists "judge_scores_update" on judge_scores;
create policy "judge_scores_update" on judge_scores
  for update
  using (staff_mfa_ok() and judge_id = auth.uid())
  with check (
    staff_mfa_ok()
    and judge_id = auth.uid()
    and exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'judge')
    and exists (
      select 1 from registration_assignments ra
      where ra.registration_id = judge_scores.registration_id and ra.judge_id = auth.uid()
    )
  );
