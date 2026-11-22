-- Ground operations, part 1: committees, shifts and "My shift".
--
-- committees          the 13 committees from the gIGNITE Hackathon Blueprint.
-- committee_members   which staff account belongs to which committee, and in
--                     what position (Gadgeon professional, IEEE SPS KC
--                     professional, student lead, volunteer).
-- staff_contacts      a phone number per staff account. Kept OUT of profiles
--                     on purpose: every staff account can read every profile
--                     (profiles_select_own_or_staff), and phone numbers should
--                     only reach people in the same committee.
-- shifts              a block of time a committee covers, with a zone.
-- shift_assignments   who is on each shift, and when they checked in.
--
-- Access:
--   * Admins and super-admins manage everything through RLS (is_admin()).
--   * Everyone else touches none of these tables directly. Each staff
--     member reads their own committees, shifts and leads only through
--     my_ops_context(), and checks in to their own shift through
--     check_in_shift(). Both re-check the caller and only ever act on
--     auth.uid()'s own rows.

-- ---------------------------------------------------------------------------
create table if not exists committees (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  sort_order integer not null default 0,
  -- The Mentor committee is a separate entity, not under Operations.
  under_operations boolean not null default true,
  created_at timestamptz not null default now()
);

insert into committees (slug, name, sort_order, under_operations) values
  ('registration', 'Registration', 1, true),
  ('program', 'Program', 2, true),
  ('technical', 'Technical', 3, true),
  ('hospitality', 'Hospitality', 4, true),
  ('food', 'Food', 5, true),
  ('media', 'Media', 6, true),
  ('mentor', 'Mentor', 7, false),
  ('ideation', 'Ideation', 8, true),
  ('logistics', 'Logistics', 9, true),
  ('finance', 'Finance', 10, true),
  ('safety_security', 'Safety & Security', 11, true),
  ('power_nap', 'Power Nap', 12, true),
  ('design', 'Design', 13, true)
on conflict (slug) do nothing;

create table if not exists committee_members (
  committee_id uuid not null references committees(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  position text not null default 'volunteer'
    check (position in ('gadgeon_professional', 'sps_professional', 'student_lead', 'volunteer')),
  added_at timestamptz not null default now(),
  added_by uuid references profiles(id) on delete set null,
  primary key (committee_id, profile_id)
);
create index if not exists committee_members_profile_idx on committee_members (profile_id);

create table if not exists staff_contacts (
  profile_id uuid primary key references profiles(id) on delete cascade,
  phone text not null check (phone ~ '^\+?[0-9][0-9 -]{6,18}[0-9]$'),
  updated_at timestamptz not null default now()
);

create table if not exists shifts (
  id uuid primary key default gen_random_uuid(),
  committee_id uuid not null references committees(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 80),
  zone text check (zone is null or char_length(btrim(zone)) between 1 and 80),
  notes text check (notes is null or char_length(notes) <= 500),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid references profiles(id) on delete set null,
  constraint shifts_time_order check (ends_at > starts_at and ends_at - starts_at <= interval '24 hours')
);
create index if not exists shifts_committee_idx on shifts (committee_id, starts_at);

create table if not exists shift_assignments (
  shift_id uuid not null references shifts(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  assigned_by uuid references profiles(id) on delete set null,
  checked_in_at timestamptz,
  primary key (shift_id, profile_id)
);
create index if not exists shift_assignments_profile_idx on shift_assignments (profile_id);

-- ---------------------------------------------------------------------------
-- RLS: admins only. Nobody else gets a policy, so nobody else sees a row.
alter table committees enable row level security;
alter table committee_members enable row level security;
alter table staff_contacts enable row level security;
alter table shifts enable row level security;
alter table shift_assignments enable row level security;

drop policy if exists "committees_admin_select" on committees;
create policy "committees_admin_select" on committees for select using (is_admin());
-- The 13 committees are fixed by the Blueprint: no insert/delete over the API.
drop policy if exists "committees_admin_update" on committees;
create policy "committees_admin_update" on committees for update using (is_admin()) with check (is_admin());

drop policy if exists "committee_members_admin_all" on committee_members;
create policy "committee_members_admin_all" on committee_members for all using (is_admin()) with check (is_admin());

drop policy if exists "staff_contacts_admin_all" on staff_contacts;
create policy "staff_contacts_admin_all" on staff_contacts for all using (is_admin()) with check (is_admin());

drop policy if exists "shifts_admin_all" on shifts;
create policy "shifts_admin_all" on shifts for all using (is_admin()) with check (is_admin());

drop policy if exists "shift_assignments_admin_all" on shift_assignments;
create policy "shift_assignments_admin_all" on shift_assignments for all using (is_admin()) with check (is_admin());

-- Grants (since 2026-10-30 new tables get none by default). anon gets
-- nothing; RLS above narrows authenticated to admins.
revoke all on committees, committee_members, staff_contacts, shifts, shift_assignments from anon;
grant select, update on committees to authenticated;
grant select, insert, update, delete on committee_members, staff_contacts, shifts, shift_assignments to authenticated;
revoke truncate, trigger, references on committees, committee_members, staff_contacts, shifts, shift_assignments from authenticated;
grant all on committees, committee_members, staff_contacts, shifts, shift_assignments to service_role;

-- ---------------------------------------------------------------------------
-- my_ops_context(): the caller's own committees, shifts and committee leads.
-- Shifts that ended more than 12 hours ago are left out. Leads' phone
-- numbers are shared only with members of the same committee.
create or replace function my_ops_context()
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
    'committees', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'slug', c.slug, 'name', c.name, 'position', cm.position)
             order by c.sort_order)
      from committee_members cm
      join committees c on c.id = cm.committee_id
      where cm.profile_id = v_uid
    ), '[]'::jsonb),
    'shifts', coalesce((
      select jsonb_agg(row_to_json(s) order by s.starts_at)
      from (
        select sh.id, sh.title, sh.zone, sh.notes, sh.starts_at, sh.ends_at,
               c.name as committee_name, sa.checked_in_at
        from shift_assignments sa
        join shifts sh on sh.id = sa.shift_id
        join committees c on c.id = sh.committee_id
        where sa.profile_id = v_uid
          and sh.ends_at > now() - interval '12 hours'
        order by sh.starts_at
        limit 30
      ) s
    ), '[]'::jsonb),
    'leads', coalesce((
      select jsonb_agg(jsonb_build_object(
               'committee_name', c.name, 'full_name', p.full_name,
               'position', lead.position, 'phone', sc.phone)
             order by c.sort_order, lead.position)
      from committee_members mine
      join committees c on c.id = mine.committee_id
      join committee_members lead on lead.committee_id = mine.committee_id
                                 and lead.position <> 'volunteer'
                                 and lead.profile_id <> v_uid
      join profiles p on p.id = lead.profile_id
      left join staff_contacts sc on sc.profile_id = lead.profile_id
      where mine.profile_id = v_uid
    ), '[]'::jsonb)
  );
end;
$$;

-- check_in_shift(): the caller marks themselves present on their own
-- shift, from 30 minutes before it starts until it ends.
create or replace function check_in_shift(p_shift_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_starts timestamptz;
  v_ends timestamptz;
  v_checked timestamptz;
  v_found boolean;
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select true, sh.starts_at, sh.ends_at, sa.checked_in_at
    into v_found, v_starts, v_ends, v_checked
  from shift_assignments sa
  join shifts sh on sh.id = sa.shift_id
  where sa.shift_id = p_shift_id and sa.profile_id = v_uid;

  if v_found is null then
    return jsonb_build_object('result', 'not_assigned');
  end if;
  if v_checked is not null then
    return jsonb_build_object('result', 'already', 'checked_in_at', v_checked);
  end if;
  if now() < v_starts - interval '30 minutes' or now() > v_ends then
    return jsonb_build_object('result', 'not_open');
  end if;

  update shift_assignments
     set checked_in_at = now()
   where shift_id = p_shift_id and profile_id = v_uid and checked_in_at is null
  returning checked_in_at into v_checked;

  return jsonb_build_object('result', 'ok', 'checked_in_at', v_checked);
end;
$$;

revoke execute on function my_ops_context() from public, anon;
revoke execute on function check_in_shift(uuid) from public, anon;
grant execute on function my_ops_context() to authenticated;
grant execute on function check_in_shift(uuid) to authenticated;
