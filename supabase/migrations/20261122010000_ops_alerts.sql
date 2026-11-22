-- Ground operations, part 2: alerts (in-app, web push, Telegram).
--
-- notifications        one row per alert per person: the in-app inbox.
-- push_subscriptions   browser push endpoints per staff member's device.
-- telegram_links       a staff member's own Telegram chat (personal alerts).
-- telegram_chats       Telegram groups linked to a committee, the control
--                      room or all volunteers.
-- telegram_link_codes  one-time codes (stored only as SHA-256 hashes) that
--                      link a person or a group; 10 minutes, single use.
--
-- Access:
--   * Alerts are WRITTEN only by the server with the service role
--     (lib/notify.ts), after the server action has checked the caller.
--   * A staff member reads their own notifications (RLS), and manages their
--     own devices and Telegram link only through the RPCs below, which act
--     on auth.uid() alone.
--   * Admins read the Telegram setup (RLS is_admin()).
--   * Push endpoints must be on a known browser push service: the server
--     POSTs to these URLs, so an arbitrary URL would let a staff account
--     make the server call any address (SSRF). Checked here and in the app.

-- ---------------------------------------------------------------------------
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('test', 'help', 'nap', 'announcement', 'system')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text check (body is null or char_length(body) <= 500),
  -- Only links inside the staff dashboard (no open redirects from a tap).
  url text check (url is null or url ~ '^/dashboard(/[A-Za-z0-9/_?=&.-]*)?$'),
  sent_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_profile_idx on notifications (profile_id, created_at desc);
create index if not exists notifications_sender_idx on notifications (sent_by, created_at desc);

create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  endpoint text not null unique check (
    char_length(endpoint) <= 1000 and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
  ),
  p256dh text not null check (char_length(p256dh) between 20 and 200),
  auth text not null check (char_length(auth) between 8 and 100),
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0
);
create index if not exists push_subscriptions_profile_idx on push_subscriptions (profile_id);

create table if not exists telegram_links (
  profile_id uuid primary key references profiles(id) on delete cascade,
  chat_id bigint not null unique,
  username text check (username is null or char_length(username) <= 64),
  linked_at timestamptz not null default now()
);

create table if not exists telegram_chats (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('committee', 'control_room', 'all_volunteers')),
  committee_id uuid references committees(id) on delete cascade,
  chat_id bigint not null unique,
  title text check (title is null or char_length(title) <= 128),
  linked_at timestamptz not null default now(),
  linked_by uuid references profiles(id) on delete set null,
  constraint telegram_chats_committee_matches check ((purpose = 'committee') = (committee_id is not null))
);
create unique index if not exists telegram_chats_one_per_committee on telegram_chats (committee_id) where purpose = 'committee';
create unique index if not exists telegram_chats_one_per_purpose on telegram_chats (purpose) where purpose <> 'committee';

create table if not exists telegram_link_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('person', 'chat')),
  profile_id uuid references profiles(id) on delete cascade,
  purpose text check (purpose is null or purpose in ('committee', 'control_room', 'all_volunteers')),
  committee_id uuid references committees(id) on delete cascade,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  used_at timestamptz,
  constraint telegram_link_codes_shape check (
    (kind = 'person' and profile_id is not null and purpose is null)
    or (kind = 'chat' and purpose is not null and ((purpose = 'committee') = (committee_id is not null)))
  )
);

-- ---------------------------------------------------------------------------
alter table notifications enable row level security;
alter table push_subscriptions enable row level security;
alter table telegram_links enable row level security;
alter table telegram_chats enable row level security;
alter table telegram_link_codes enable row level security;

drop policy if exists "notifications_select_own" on notifications;
create policy "notifications_select_own" on notifications
  for select using (profile_id = auth.uid() and is_staff());

drop policy if exists "telegram_links_admin_select" on telegram_links;
create policy "telegram_links_admin_select" on telegram_links for select using (is_admin());
drop policy if exists "telegram_chats_admin_select" on telegram_chats;
create policy "telegram_chats_admin_select" on telegram_chats for select using (is_admin());
drop policy if exists "telegram_chats_admin_delete" on telegram_chats;
create policy "telegram_chats_admin_delete" on telegram_chats for delete using (is_admin());
-- push_subscriptions and telegram_link_codes: no policies (RPC / service role only).

revoke all on notifications, push_subscriptions, telegram_links, telegram_chats, telegram_link_codes from anon;
revoke all on push_subscriptions, telegram_link_codes from authenticated;
grant select on notifications, telegram_links to authenticated;
grant select, delete on telegram_chats to authenticated;
revoke insert, update, delete, truncate, trigger, references on notifications, telegram_links from authenticated;
revoke insert, update, truncate, trigger, references on telegram_chats from authenticated;
grant all on notifications, push_subscriptions, telegram_links, telegram_chats, telegram_link_codes to service_role;

-- ---------------------------------------------------------------------------
-- Devices: the caller registers / removes their own browser.
create or replace function register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- A browser endpoint belongs to whoever is signed in on it now.
  delete from push_subscriptions where endpoint = p_endpoint;
  insert into push_subscriptions (profile_id, endpoint, p256dh, auth, user_agent)
  values (v_uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300));
  -- At most 10 devices per person; the oldest go first.
  delete from push_subscriptions
  where id in (
    select id from push_subscriptions where profile_id = v_uid
    order by created_at desc offset 10
  );
end;
$$;

create or replace function unregister_push_subscription(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from push_subscriptions where endpoint = p_endpoint and profile_id = auth.uid();
end;
$$;

-- The caller's own alert setup, for My shift.
create or replace function my_alert_status()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select case when auth.uid() is null or not is_staff() then null else jsonb_build_object(
    'push_devices', (select count(*) from push_subscriptions where profile_id = auth.uid()),
    'telegram_linked', exists (select 1 from telegram_links where profile_id = auth.uid())
  ) end;
$$;

create or replace function mark_my_notifications_read(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update notifications set read_at = now()
  where profile_id = auth.uid() and read_at is null and id = any (p_ids[1:200]);
end;
$$;

create or replace function unlink_my_telegram()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from telegram_links where profile_id = auth.uid();
end;
$$;

-- One-time link codes. The app makes a random code, keeps only its hash
-- here, and shows the code once.
create or replace function create_my_telegram_code(p_code_hash text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not is_staff() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from telegram_link_codes where expires_at < now() - interval '1 day';
  if (select count(*) from telegram_link_codes
      where profile_id = v_uid and created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'too many codes' using errcode = 'P0001';
  end if;
  insert into telegram_link_codes (code_hash, kind, profile_id, created_by)
  values (p_code_hash, 'person', v_uid, v_uid);
end;
$$;

create or replace function create_telegram_chat_code(p_code_hash text, p_purpose text, p_committee_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into telegram_link_codes (code_hash, kind, purpose, committee_id, created_by)
  values (p_code_hash, 'chat', p_purpose, case when p_purpose = 'committee' then p_committee_id end, auth.uid());
end;
$$;

-- Used by the Telegram webhook (service role only): spends a code and
-- returns what it was for, or nothing if it is unknown, used or expired.
create or replace function consume_telegram_code(p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row telegram_link_codes%rowtype;
begin
  update telegram_link_codes
     set used_at = now()
   where code_hash = p_code_hash and used_at is null and expires_at > now()
  returning * into v_row;
  if v_row.code_hash is null then
    return null;
  end if;
  return jsonb_build_object(
    'kind', v_row.kind, 'profile_id', v_row.profile_id, 'purpose', v_row.purpose,
    'committee_id', v_row.committee_id, 'created_by', v_row.created_by);
end;
$$;

revoke execute on function register_push_subscription(text, text, text, text) from public, anon;
revoke execute on function unregister_push_subscription(text) from public, anon;
revoke execute on function my_alert_status() from public, anon;
revoke execute on function mark_my_notifications_read(uuid[]) from public, anon;
revoke execute on function unlink_my_telegram() from public, anon;
revoke execute on function create_my_telegram_code(text) from public, anon;
revoke execute on function create_telegram_chat_code(text, text, uuid) from public, anon;
revoke execute on function consume_telegram_code(text) from public, anon, authenticated;

grant execute on function register_push_subscription(text, text, text, text) to authenticated;
grant execute on function unregister_push_subscription(text) to authenticated;
grant execute on function my_alert_status() to authenticated;
grant execute on function mark_my_notifications_read(uuid[]) to authenticated;
grant execute on function unlink_my_telegram() to authenticated;
grant execute on function create_my_telegram_code(text) to authenticated;
grant execute on function create_telegram_chat_code(text, text, uuid) to authenticated;
grant execute on function consume_telegram_code(text) to service_role;
