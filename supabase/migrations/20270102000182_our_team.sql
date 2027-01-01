-- 182: our own team, locked (build 29; docs/legal-basis.md section 134; CLAUDE.md, "Security").
--
-- Most of the places like ours that were got into lately were got into through somebody on the team: a call from "IT", a screen that was
-- shared, or one log-in that was stolen and opened everything. Here:
--   1. the staff pages open only with a passkey an owner has said yes to, used in that session in the last 12 hours: there's nothing to
--      read out over a phone, type into a page that looks like ours, or copy;
--   2. what moves money, closes an account or changes who's on the team wants it again, there and then;
--   3. the riskiest of it takes two people, and nobody can put the second one there that day, or take the other owner off and carry on alone;
--   4. who looked at whom is kept, nobody can look at everybody, and what's private is hidden until somebody who needs it asks for it;
--   5. nobody who works here can see what somebody would go to, or a reserve while the auction's on;
--   6. and nobody on the team can get into anybody's account at all (migration 181, section 8).
-- All of it for our own sign-in's sessions: while somebody else signs members in, two-step sign-in is asked for as it was.

-- safe: the numbers are added to, and everything that reads them asks by name
create or replace function public.staff_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"idleDays": 45, "checkDays": 365, "warnDays": 14, "keyHours": 12, "idleMinutes": 60, "touchMinutes": 5, "waitHours": 72, "askHours": 24,
    "peopleHour": 100, "peopleDay": 400, "detailsHour": 60, "detailsDay": 200, "twoMember": 2, "twoDay": 10}'::jsonb
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Passkeys an owner has said yes to
-- ---------------------------------------------------------------------------------------------------------------------

-- One row a passkey that's ever been used at the door of the staff pages. Kept for good: who was let in, by whom, and why one was taken off.
create table public.staff_keys (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  factor uuid not null,
  name text not null default '' check (char_length(name) <= 60),
  device text not null default '' check (char_length(device) <= 80),
  place text check (char_length(place) <= 40),
  asked_at timestamptz not null default now(),
  -- an only owner's new one, when there's nobody else to say yes to it: it opens by itself a few days later, and everyone's told now
  opens_at timestamptz,
  ok_at timestamptz,
  ok_by uuid references public.profiles (id),
  ended_at timestamptz,
  ended_by uuid references public.profiles (id),
  ended_why text check (char_length(ended_why) <= 300),
  used_at timestamptz
);
alter table public.staff_keys enable row level security;
revoke all on public.staff_keys from public, anon, authenticated;
create unique index staff_keys_factor on public.staff_keys (factor) where ended_at is null;
create index staff_keys_user on public.staff_keys (user_id);

-- (staff_nets: the networks the passkey's been used on in this session since the pages were opened, each a mark only the API can make)
alter table signin.sessions add column if not exists staff_key bigint, add column if not exists staff_at timestamptz, add column if not exists staff_seen_at timestamptz,
  add column if not exists staff_nets bytea[] not null default '{}';

-- The session of our own sign-in this request is in (null: somebody else's, or nobody's).
create or replace function public.staff_session() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select s.id from signin.sessions s
   where s.id = (case when (select auth.jwt()) ->> 'session_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then ((select auth.jwt()) ->> 'session_id')::uuid end)
$$;

-- Whether a passkey opens the staff pages: said yes to (or its few days are up), not taken off, and still on their account.
create or replace function public.staff_key_good(k public.staff_keys) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select k.ended_at is null and (k.ok_at is not null or coalesce(k.opens_at <= now(), false))
     and exists (select 1 from signin.factors f where f.id = k.factor and f.user_id = k.user_id and f.verified_at is not null)
$$;

-- Where somebody on the team is up to at the door: 'ok'; 'touch' (use your passkey); 'waiting' (an owner hasn't said yes to it); 'no' (one
-- did say no); 'none' (they haven't got a passkey).
create or replace function public.staff_key_state(p_user uuid, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s signin.sessions; k staff_keys; l jsonb := staff_limits();
begin
  select * into s from signin.sessions where id = p_session and user_id = p_user and ended_at is null;
  if not found then return '{"state": "touch"}'; end if;
  if s.staff_key is not null then
    select * into k from staff_keys where id = s.staff_key;
    if k.ended_at is not null then return jsonb_build_object('state', 'no'); end if;
    if not staff_key_good(k) and k.ok_at is null then
      return jsonb_build_object('state', 'waiting', 'since', k.asked_at, 'opens', k.opens_at);
    end if;
    if staff_key_good(k) and s.staff_at > now() - make_interval(hours => (l ->> 'keyHours')::int)
       and greatest(s.staff_at, s.staff_seen_at) > now() - make_interval(mins => (l ->> 'idleMinutes')::int) then
      return '{"state": "ok"}';
    end if;
  end if;
  if exists (select 1 from signin.factors f where f.user_id = p_user and f.kind = 'passkey' and f.verified_at is not null) then return '{"state": "touch"}'; end if;
  return '{"state": "none"}';
end $$;

-- safe: what it says to somebody whose session isn't our own sign-in's is word for word what it said (migration 175's copy of 128's)
create or replace function public.staff_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare answer jsonb; v_session uuid; k jsonb;
begin
  select x.a into answer from (
select case
    when s.user_id is null then jsonb_build_object('access', 'no', 'roles', '[]'::jsonb)
    when staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at) is not null
      then jsonb_build_object('access', 'paused', 'paused', staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at), 'roles', '[]'::jsonb)
    -- (an owner's shut them to everyone else for now: Admin, Alarms, migration 184)
    when not ('owner' = any (s.roles)) and door_shut('team') then jsonb_build_object('access', 'paused', 'paused', 'shut', 'roles', '[]'::jsonb)
    when admin_mfa_required() and coalesce((select auth.jwt()) ->> 'aal', '') <> 'aal2' then jsonb_build_object('access', 'mfa', 'roles', to_jsonb(s.roles))
    else jsonb_build_object('access', 'ok', 'roles', to_jsonb(s.roles)) end
    from (select (select auth.uid()) as uid) u
    left join profiles p on p.id = u.uid and p.role = 'admin' and p.deleted_at is null and not p.suspended
    left join staff_members s on s.user_id = p.id
) as x(a) limit 1;
  -- our own sign-in's: the passkey, whatever else they logged in with
  v_session := staff_session();
  if v_session is not null and answer ->> 'access' in ('ok', 'mfa') then
    k := staff_key_state((select auth.uid()), v_session);
    answer := case when k ->> 'state' = 'ok' then answer || '{"access": "ok"}'
      else jsonb_build_object('access', 'key', 'key', k, 'roles', '[]'::jsonb) end;
  end if;
  return answer;
end $$;

-- And from a network the passkey hasn't been used on in this session, it's wanted again: what a browser keeps to stay logged in, copied off
-- one of our computers, opens nothing of the team's anywhere else. (Somebody who moves about, or whose address changes, is asked once for each.)
-- safe: the version before asks it with nothing, and the one that takes nothing is still there (above)
create or replace function public.staff_access(p_net bytea) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare answer jsonb := staff_access(); v_session uuid := staff_session();
begin
  if answer ->> 'access' = 'ok' and v_session is not null and p_net is not null
     and not exists (select 1 from signin.sessions s where s.id = v_session and p_net = any (s.staff_nets)) then
    return jsonb_build_object('access', 'key', 'key', jsonb_build_object('state', 'touch', 'moved', true), 'roles', '[]'::jsonb);
  end if;
  return answer;
end $$;
revoke execute on function public.staff_access(bytea) from public, anon;
grant execute on function public.staff_access(bytea) to authenticated, service_role;

-- A passkey's just been used in this session, by somebody on the team. One we haven't seen at this door before waits for an owner.
create or replace function public.staff_touch(p_user uuid, p_session uuid, p_credential bytea, p_device text, p_place text, p_net bytea default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_roles text[] := staff_roles_of(p_user); f record; k staff_keys; v_first boolean; v_alone boolean; v_who text := staff_label(p_user); a record;
begin
  if cardinality(v_roles) = 0 then return '{}'; end if;
  select id, name into f from signin.factors where user_id = p_user and credential_id = p_credential and kind = 'passkey' and verified_at is not null;
  if not found then return '{}'; end if;
  perform pg_advisory_xact_lock(hashtext('staff-key:' || p_user));
  select * into k from staff_keys where factor = f.id order by ended_at is null desc, id desc limit 1;
  if not found then
    -- the very first owner's, before there's anybody to ask: the one time it's taken as it is
    v_first := 'owner' = any (v_roles) and not exists (select 1 from staff_keys where ok_at is not null);
    v_alone := 'owner' = any (v_roles) and not exists (select 1 from staff_members s where s.user_id <> p_user and 'owner' = any (staff_roles_of(s.user_id))
      and exists (select 1 from staff_keys x where x.user_id = s.user_id and staff_key_good(x)));
    insert into staff_keys (user_id, factor, name, device, place, ok_at, opens_at)
    values (p_user, f.id, left(f.name, 60), left(coalesce(p_device, ''), 80), left(p_place, 40), case when v_first then now() end,
      case when v_alone and not v_first then now() + make_interval(hours => (staff_limits() ->> 'waitHours')::int) end) returning * into k;
    if not v_first then
      -- the other owners say yes; an only owner's is told to everyone who keeps the site up, who can say no
      for a in select s.user_id from staff_members s where s.user_id <> p_user
                and (case when v_alone then staff_roles_of(s.user_id) && array['owner', 'tech'] else 'owner' = any (staff_roles_of(s.user_id)) end) loop
        perform queue_notice(a.user_id, 'account', v_who || ' has a new passkey for the staff pages',
          v_who || ' used a passkey that hasn''t opened our staff pages before' || case when k.device <> '' then ', on ' || k.device else '' end || '. Ask them whether it''s theirs, face to face or on a number you know, never by replying to a message. Then say yes or no on Admin, Staff.'
          || case when v_alone then ' If nobody says no, it opens the staff pages on ' || to_char(k.opens_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth "at" FMHH12:MIam') || ', Brisbane time.' else '' end,
          '/admin/staff', 'staff-key:' || k.id || ':' || a.user_id);
      end loop;
      perform queue_notice(p_user, 'account', 'A new passkey for the staff pages',
        'A passkey that hasn''t opened our staff pages before was used on your account' || case when k.device <> '' then ', on ' || k.device else '' end || '. '
        || case when v_alone then 'There''s no other owner to say yes to it, so it opens them on ' || to_char(k.opens_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth "at" FMHH12:MIam') || ', Brisbane time.'
           else 'We''ve asked an owner to say yes to it.' end || ' If that wasn''t you, log out everywhere else under Log-in and security now, and ring an owner.',
        '/account/security', 'staff-key:' || k.id || ':own');
    end if;
  end if;
  if k.ended_at is null then update staff_keys set used_at = now() where id = k.id; end if;
  update signin.sessions set staff_key = k.id, staff_at = case when staff_key_good(k) then now() else staff_at end, staff_seen_at = case when staff_key_good(k) then now() else staff_seen_at end,
      staff_nets = case when not staff_key_good(k) or p_net is null then staff_nets
        when staff_key is distinct from k.id or coalesce(staff_at, '-infinity') < now() - make_interval(hours => (staff_limits() ->> 'keyHours')::int) then array[p_net]
        when p_net = any (staff_nets) then staff_nets else (array_prepend(p_net, staff_nets))[1:12] end
   where id = p_session and user_id = p_user and ended_at is null;
  return staff_key_state(p_user, p_session);
end $$;

-- Used in the last few minutes, on the page that's asking: what moves money, closes an account or changes the team needs that (2).
create or replace function public.staff_touched(p_session uuid, p_page bytea default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.staff_at > now() - make_interval(mins => (staff_limits() ->> 'touchMinutes')::int) and (s.fresh_page is null or s.fresh_page = p_page)
    from signin.sessions s where s.id = p_session and s.ended_at is null), false)
$$;

-- safe: beside the one the version before calls, which has one less to give it: each call finds its own by how many it gives
create or replace function public.staff_seen(p_user uuid, p_session uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform staff_seen(p_user);
  update signin.sessions set staff_seen_at = now() where id = p_session and staff_at is not null and (staff_seen_at is null or staff_seen_at < now() - interval '2 minutes');
end $$;

-- safe: for a session that isn't our own sign-in's it's word for word what it was (migration 175's copy of 128's). In one that is, nobody has
-- a member of our team's powers, an owner included, but inside a request the API has checked, and with their passkey used
create or replace function public.is_admin() returns boolean
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare answer boolean; v_session uuid;
begin
  select x.a into answer from (
select coalesce((
    select cardinality(r.roles) > 0
       and (not public.admin_mfa_required() or coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2')
       and ('owner' = any(r.roles) or coalesce(current_setting('tyrebiter.staff', true), '') = (select auth.uid())::text)
      from (select public.staff_roles_of((select auth.uid())) as roles) r), false)
) as x(a) limit 1;
  if answer or coalesce(current_setting('tyrebiter.staff', true), '') <> '' then
    v_session := public.staff_session();
    if v_session is not null then
      return coalesce(current_setting('tyrebiter.staff', true), '') = (select auth.uid())::text
        and cardinality(public.staff_roles_of((select auth.uid()))) > 0
        and public.staff_key_state((select auth.uid()), v_session) ->> 'state' = 'ok';
    end if;
  end if;
  return answer;
end $$;

-- Yes, no, or taken off. Another owner says yes; nobody says yes to their own.
create or replace function public.admin_staff_key(p_id bigint, p_do text, p_why text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := (select auth.uid()); k staff_keys; v_why text := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')); v_who text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into k from staff_keys where id = p_id for update;
  if not found or p_do not in ('yes', 'no', 'end') then raise exception 'staff:that passkey isn''t there any more'; end if;
  v_who := staff_label(k.user_id);
  -- (whoever keeps the site up can say no to an only owner's new one: they're who's told)
  if not ('owner' = any (staff_roles_of(v_me))) and not (p_do = 'no' and k.opens_at is not null and 'tech' = any (staff_roles_of(v_me))) then
    raise exception 'staff:only an owner can change who''s on the team';
  end if;
  if k.ended_at is not null then raise exception 'staff:that passkey''s been taken off already'; end if;
  if p_do = 'yes' then
    if k.user_id = v_me then raise exception 'staff:another owner says yes to your own passkey'; end if;
    if k.ok_at is not null then raise exception 'staff:that passkey''s been said yes to already'; end if;
    update staff_keys set ok_at = now(), ok_by = v_me where id = p_id;
    perform queue_notice(k.user_id, 'account', 'Your passkey opens the staff pages', staff_label(v_me) || ' said yes to your passkey' || case when k.device <> '' then ' on ' || k.device else '' end || '. Use it to open Admin.', '/admin', 'staff-key-yes:' || k.id);
    return jsonb_build_object('id', k.id, 'name', v_who, 'done', 'yes');
  end if;
  if length(v_why) < 5 or length(v_why) > 300 then raise exception 'reason_needed'; end if;
  if p_do = 'no' and k.ok_at is not null then raise exception 'staff:that passkey''s been said yes to already'; end if;
  update staff_keys set ended_at = now(), ended_by = v_me, ended_why = v_why where id = p_id;
  update signin.sessions set staff_at = null where staff_key = p_id and ended_at is null;
  if k.user_id <> v_me then
    perform queue_notice(k.user_id, 'account', 'Your passkey doesn''t open the staff pages', staff_label(v_me) || case when p_do = 'no' then ' said no to' else ' took off' end || ' your passkey' || case when k.device <> '' then ' on ' || k.device else '' end || ': ' || v_why, '/account/security', 'staff-key-' || p_do || ':' || k.id);
  end if;
  return jsonb_build_object('id', k.id, 'name', v_who, 'done', p_do);
end $$;

-- Taken off the team: their passkeys open nothing, and the sessions they're in are an ordinary member's. (Put back, they ask an owner again.)
create or replace function public.staff_gone() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update staff_keys set ended_at = now(), ended_by = (select auth.uid()), ended_why = 'They left the team.' where user_id = old.user_id and ended_at is null;
  update signin.sessions set staff_at = null, staff_key = null where user_id = old.user_id and ended_at is null;
  return old;
end $$;
create trigger zz_staff_gone after delete on public.staff_members for each row execute function public.staff_gone();

-- Each person's passkeys on the Staff page, and who may say yes to which.
create or replace function public.admin_staff_keys() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'user', k.user_id, 'who', staff_label(k.user_id), 'name', k.name, 'device', k.device, 'place', k.place,
      'asked_at', k.asked_at, 'opens_at', k.opens_at, 'ok_at', k.ok_at, 'ok_by', staff_label(k.ok_by), 'used_at', k.used_at, 'good', staff_key_good(k), 'mine', k.user_id = (select auth.uid()),
      'there', exists (select 1 from signin.factors f where f.id = k.factor)) order by k.ok_at is null desc, k.asked_at desc)
    from staff_keys k join staff_members s on s.user_id = k.user_id where k.ended_at is null), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Two people
-- ---------------------------------------------------------------------------------------------------------------------

-- Two people is only as good as who the second one is. Somebody who'd stolen an owner's place here could put a helper of their own on the
-- team and have them say yes that afternoon, or take the other owner off it and be the only one left. So the second person is somebody whose
-- role has included it for three days (staff_limits()' waitHours), with a passkey that's been good for three; everybody who keeps the site up
-- is told at once when either changes; and when whoever could have said yes has been taken away, one person can't do it alone until three
-- days after.
alter table public.staff_members add column if not exists roles_at timestamptz;

create or replace function public.staff_second(p_user uuid, p_roles text[]) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(staff_roles_of(p_user) && (p_roles || array['owner']), false)
     and exists (select 1 from staff_members s where s.user_id = p_user and coalesce(s.roles_at, s.added_at) <= now() - make_interval(hours => (staff_limits() ->> 'waitHours')::int))
     and exists (select 1 from staff_keys k where k.user_id = p_user and staff_key_good(k)
           -- (the very first owner's was there before anybody: nobody put it there. One that opened by itself has waited already)
           and case when k.ok_at is null or k.ok_by is null then true else k.ok_at <= now() - make_interval(hours => (staff_limits() ->> 'waitHours')::int) end)
$$;

-- Who could have been the second person, until now: kept as they leave, lose a role, or have their passkey taken off.
create table public.staff_had (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  roles text[] not null,
  at timestamptz not null default now()
);
alter table public.staff_had enable row level security;
revoke all on public.staff_had from public, anon, authenticated;
create index staff_had_at on public.staff_had (at);

create or replace function public.staff_had_note(p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_roles text[] := staff_roles_of(p_user);
begin
  if cardinality(v_roles) > 0 and staff_second(p_user, v_roles) then insert into staff_had (user_id, roles) values (p_user, v_roles); end if;
end $$;

-- (before each change, so it's who they were)
create or replace function public.staff_had_before() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'profiles' then
    if old.role = 'admin' then perform staff_had_note(old.id); end if;
  elsif tg_table_name = 'factors' then
    if exists (select 1 from staff_keys where factor = old.id and ended_at is null) then perform staff_had_note(old.user_id); end if;
  elsif tg_table_name = 'staff_members' then
    if tg_op = 'DELETE' or not (old.roles <@ new.roles) then perform staff_had_note(old.user_id); end if;
    if tg_op = 'UPDATE' and not (new.roles <@ old.roles) then new.roles_at := now(); end if;
  else
    perform staff_had_note(old.user_id);
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger aa_staff_had before delete or update of roles on public.staff_members for each row execute function public.staff_had_before();
create trigger aa_staff_had before update of ended_at on public.staff_keys for each row when (old.ended_at is null and new.ended_at is not null) execute function public.staff_had_before();
create trigger aa_staff_had before delete on signin.factors for each row when (old.kind = 'passkey') execute function public.staff_had_before();
create trigger aa_staff_had before update of role, suspended, deleted_at on public.profiles for each row
  when (old.role = 'admin' and (new.role is distinct from old.role or (new.suspended and not old.suspended) or (new.deleted_at is not null and old.deleted_at is null))) execute function public.staff_had_before();

-- What somebody asked to do that takes two: the request itself is kept only as its hash, and what it is in words. Whoever else on the team
-- could have done it says yes or no; then the same press, by the same person, goes through once.
create table public.staff_asks (
  id bigint generated always as identity primary key,
  asked_by uuid not null references public.profiles (id),
  action text not null check (char_length(action) <= 80),
  hash bytea not null check (length(hash) = 32),
  what text not null check (char_length(what) between 5 and 600),
  roles text[] not null,
  -- who it's about, when it's one of the team: never who's asked to say yes to it
  about uuid,
  link text check (char_length(link) <= 200),
  asked_at timestamptz not null default now(),
  answered_at timestamptz,
  answered_by uuid references public.profiles (id),
  ok boolean,
  note text check (char_length(note) <= 300),
  used_at timestamptz,
  check ((answered_at is null) = (ok is null)),
  check (answered_by is distinct from asked_by)
);
alter table public.staff_asks enable row level security;
revoke all on public.staff_asks from public, anon, authenticated;
create index staff_asks_open on public.staff_asks (asked_by, action, asked_at desc);

-- Whether it can go ahead now: { go: true, by } (somebody said yes, and this uses it up); { go: true, alone: true } (there's nobody else on
-- the team who could say yes, and hasn't been for three days: everyone's told instead); { wait: until } (there was, until just now); { no:
-- why, by }; or { asked: who } (it's been asked, or had been).
create or replace function public.staff_ask(p_staff uuid, p_action text, p_hash bytea, p_what text, p_roles text[], p_about uuid, p_link text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare x staff_asks; v_since timestamptz := now() - make_interval(hours => (staff_limits() ->> 'askHours')::int); v_wait interval := make_interval(hours => (staff_limits() ->> 'waitHours')::int);
  v_who uuid[]; v_names text; v_until timestamptz; a uuid;
begin
  perform pg_advisory_xact_lock(hashtext('staff-ask:' || p_staff));
  select * into x from staff_asks where asked_by = p_staff and action = p_action and hash = p_hash and used_at is null and asked_at > v_since order by asked_at desc limit 1 for update;
  if found and x.ok and x.answered_at > v_since then
    update staff_asks set used_at = now() where id = x.id;
    return jsonb_build_object('go', true, 'by', staff_label(x.answered_by), 'ask', x.id);
  end if;
  if found and x.ok is false then return jsonb_build_object('no', x.note, 'by', staff_label(x.answered_by)); end if;
  select array_agg(s.user_id order by s.added_at), string_agg(staff_label(s.user_id), ', ' order by s.added_at) into v_who, v_names
    from staff_members s where s.user_id <> p_staff and s.user_id is distinct from p_about and staff_second(s.user_id, p_roles);
  if v_who is null then
    select max(h.at) + v_wait into v_until from staff_had h where h.user_id <> p_staff and h.user_id is distinct from p_about and h.at > now() - v_wait and h.roles && (p_roles || array['owner']);
    if v_until is not null then return jsonb_build_object('wait', v_until); end if;
    insert into staff_asks (asked_by, action, hash, what, roles, about, link, used_at) values (p_staff, p_action, p_hash, left(p_what, 600), p_roles, p_about, left(p_link, 200), now()) returning * into x;
    for a in select s.user_id from staff_members s where cardinality(staff_roles_of(s.user_id)) > 0 loop
      perform queue_notice(a, 'account', 'Done by one person: it usually takes two', staff_label(p_staff) || ': ' || left(p_what, 600) || ' Nobody else on the team could say yes to it, so it went ahead. If you don''t know about it, ring them now.', coalesce(left(p_link, 200), '/admin'), 'staff-alone:' || x.id || ':' || a);
    end loop;
    return jsonb_build_object('go', true, 'alone', true, 'ask', x.id);
  end if;
  if x.id is null then
    insert into staff_asks (asked_by, action, hash, what, roles, about, link) values (p_staff, p_action, p_hash, left(p_what, 600), p_roles, p_about, left(p_link, 200)) returning * into x;
    foreach a in array v_who loop
      perform queue_notice(a, 'account', staff_label(p_staff) || ' needs a second person', left(p_what, 600) || ' Ask them about it, face to face or on a number you know, then say yes or no on Admin, Two people.', '/admin/two-people', 'staff-ask:' || x.id || ':' || a);
    end loop;
  end if;
  return jsonb_build_object('asked', v_names, 'ask', x.id);
end $$;

-- Money moved by hand in smaller pieces, so nobody gets round the second person by doing it ten times: whose it was, and how much. Kept as
-- it's about to be done, so one that's refused afterwards for something else counts too; what two people said yes to doesn't.
create table public.staff_money (
  id bigint generated always as identity primary key,
  staff uuid not null references public.profiles (id),
  action text not null check (char_length(action) <= 80),
  about uuid,
  amount numeric(12, 2) not null check (amount >= 0),
  at timestamptz not null default now()
);
alter table public.staff_money enable row level security;
revoke all on public.staff_money from public, anon, authenticated;
create index staff_money_staff on public.staff_money (staff, at desc);
create index staff_money_about on public.staff_money (about, at desc) where about is not null;

-- Null to go ahead on one person's word; else why it takes two: { member: what it comes to for them in a week } or { day: what this person's
-- moved today }. p_most: how much takes two at once (STAFF_TWO).
create or replace function public.staff_money_look(p_staff uuid, p_action text, p_about uuid, p_amount numeric, p_most numeric) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_member numeric; v_day numeric; l jsonb := staff_limits();
begin
  perform pg_advisory_xact_lock(hashtext('staff-money'));
  select coalesce(sum(amount), 0) + p_amount into v_member from staff_money where action = p_action and about = p_about and at > now() - interval '7 days';
  if p_about is not null and v_member >= p_most * (l ->> 'twoMember')::int then return jsonb_build_object('member', v_member); end if;
  select coalesce(sum(amount), 0) + p_amount into v_day from staff_money where action = p_action and staff = p_staff and at > now() - interval '24 hours';
  if v_day >= p_most * (l ->> 'twoDay')::int then return jsonb_build_object('day', v_day); end if;
  insert into staff_money (staff, action, about, amount) values (p_staff, p_action, p_about, p_amount);
  return null;
end $$;

-- What a bank statement would put on members' balances, were it to be uploaded: each top-up that's waiting and that a line names, as
-- bank_line_match() reads them (migration 82).
create or replace function public.statement_topups(p_lines jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('ref', t.reference, 'about', t.user_id, 'who', staff_label(t.user_id), 'amount', x.amount) order by x.amount desc), '[]'::jsonb)
    from jsonb_array_elements(p_lines) r
    cross join lateral (select (r ->> 'amount')::numeric as amount, substring(upper(r ->> 'description') from '(?:^|[^A-Z0-9])TU[ -]?([0-9]{1,7})(?:[^0-9]|$)') as digits) x
    join balance_topups t on t.reference = 'TU' || lpad(coalesce(nullif(ltrim(x.digits, '0'), ''), '0'), 7, '0') and t.method in ('payid', 'bank') and t.status = 'pending'
   where x.amount > 0
$$;

create or replace function public.admin_staff_asks() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_me uuid := (select auth.uid()); v_roles text[] := staff_roles_of((select auth.uid())); v_since timestamptz := now() - make_interval(hours => (staff_limits() ->> 'askHours')::int);
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'who', staff_label(x.asked_by), 'what', x.what, 'at', x.asked_at, 'until', x.asked_at + make_interval(hours => (staff_limits() ->> 'askHours')::int),
        -- (somebody new, or new to that role, can say no and not yet yes)
        'yes', staff_second(v_me, x.roles)) order by x.asked_at)
      from staff_asks x where x.ok is null and x.used_at is null and x.asked_at > v_since and x.asked_by <> v_me and x.about is distinct from v_me and v_roles && (x.roles || array['owner'])), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'what', x.what, 'at', x.asked_at, 'ok', x.ok, 'by', staff_label(x.answered_by), 'note', x.note, 'link', x.link, 'used', x.used_at is not null) order by x.asked_at desc)
      from (select * from staff_asks where asked_by = v_me and asked_at > now() - interval '7 days' order by asked_at desc limit 20) x), '[]'::jsonb),
    'done', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'who', staff_label(x.asked_by), 'what', x.what, 'at', x.asked_at, 'ok', x.ok, 'by', staff_label(x.answered_by), 'note', x.note, 'used', x.used_at is not null) order by x.asked_at desc)
      from (select * from staff_asks where asked_by <> v_me and (answered_by = v_me or 'owner' = any (v_roles)) and (ok is not null or used_at is not null) and asked_at > now() - interval '90 days' order by asked_at desc limit 50) x), '[]'::jsonb));
end $$;

create or replace function public.admin_staff_ask(p_id bigint, p_ok boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_me uuid := (select auth.uid()); x staff_asks; v_note text := btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into x from staff_asks where id = p_id for update;
  if not found or x.ok is not null or x.used_at is not null or x.asked_at <= now() - make_interval(hours => (staff_limits() ->> 'askHours')::int) then raise exception 'two_people:that''s been answered already, or has run out'; end if;
  if x.asked_by = v_me then raise exception 'two_people:somebody else has to say yes to what you asked for'; end if;
  if x.about = v_me then raise exception 'two_people:it''s about you, so somebody else answers it'; end if;
  if not (staff_roles_of(v_me) && (x.roles || array['owner'])) then raise exception 'two_people:your role doesn''t include what they asked for'; end if;
  if p_ok and not staff_second(v_me, x.roles) then raise exception 'two_people:you can say yes once your role, and your passkey, have been yours for three days'; end if;
  if not p_ok and (length(v_note) < 5 or length(v_note) > 300) then raise exception 'reason_needed'; end if;
  update staff_asks set ok = p_ok, answered_at = now(), answered_by = v_me, note = nullif(left(v_note, 300), '') where id = p_id;
  perform queue_notice(x.asked_by, 'account', staff_label(v_me) || case when p_ok then ' said yes' else ' said no' end, x.what
    || case when p_ok then ' Do it again within 24 hours, just as it was, and it goes through.' else ' ' || v_note end, case when p_ok then coalesce(x.link, '/admin') else '/admin/two-people' end, 'staff-ask-answer:' || x.id);
  return jsonb_build_object('id', x.id, 'who', staff_label(x.asked_by), 'ok', p_ok);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who looked at whom
-- ---------------------------------------------------------------------------------------------------------------------

-- Each time somebody on the team opens a member's page (or a page that's about some members), or asks to see something private. Never what
-- they saw. It can't be changed, and goes after a year.
create table public.staff_looks (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  staff uuid not null references public.profiles (id),
  kind text not null check (kind in ('people', 'detail', 'file')),
  about uuid,
  page text not null check (char_length(page) <= 80),
  what text check (char_length(what) <= 80)
);
alter table public.staff_looks enable row level security;
revoke all on public.staff_looks from public, anon, authenticated;
create index staff_looks_staff on public.staff_looks (staff, at desc);
create index staff_looks_about on public.staff_looks (about, at desc) where about is not null;

create or replace function public.staff_looks_kept() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and old.at < now() - interval '12 months' then return old; end if;
  raise exception 'staff_looks is only ever added to';
end $$;
create trigger staff_looks_append_only before update or delete on public.staff_looks for each row execute function public.staff_looks_kept();
create trigger staff_looks_no_truncate before truncate on public.staff_looks for each statement execute function public.staff_looks_kept();

-- A look, kept; false once that's more than anybody's job needs, in an hour or a day: nothing's shown, and the owners are told.
create or replace function public.staff_look(p_staff uuid, p_kind text, p_about uuid, p_page text, p_what text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare l jsonb := staff_limits(); v_hour int; v_day int; v_most text := case when p_kind = 'people' then 'people' else 'details' end; a record;
begin
  -- (the same one again within ten minutes is the same look)
  if exists (select 1 from staff_looks where staff = p_staff and at > now() - interval '10 minutes' and kind = p_kind and about is not distinct from p_about and page = left(p_page, 80) and what is not distinct from left(p_what, 80)) then return true; end if;
  select count(*) filter (where at > now() - interval '1 hour'), count(*) into v_hour, v_day from staff_looks where staff = p_staff and kind = p_kind and at > now() - interval '24 hours';
  if v_hour >= (l ->> (v_most || 'Hour'))::int or v_day >= (l ->> (v_most || 'Day'))::int then
    for a in select s.user_id from staff_members s where 'owner' = any (staff_roles_of(s.user_id)) loop
      perform queue_notice(a.user_id, 'account', staff_label(p_staff) || ' has looked at a lot of members', staff_label(p_staff) || ' has ' || case when p_kind = 'people' then 'opened the pages of ' || v_day || ' members' else 'asked to see ' || v_day || ' private details' end
        || ' in the last day, so they can''t see any more for now. Ask them why, face to face or on a number you know. If it isn''t them, log them out on Admin, Staff.', '/admin/security', 'staff-looks:' || p_staff || ':' || p_kind || ':' || to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM-DD') || ':' || a.user_id);
    end loop;
    perform security_alarm('staff.looks', 'now', staff_label(p_staff) || ' has looked at far more members than anybody''s job needs', 'They can''t see any more for now. If it isn''t them, somebody has their log-in: ring them, and take their passkey off on Admin, Staff.', jsonb_build_object('staff', p_staff));
    return false;
  end if;
  insert into staff_looks (staff, kind, about, page, what) values (p_staff, p_kind, p_about, left(p_page, 80), left(p_what, 80));
  return true;
end $$;

-- For the owners: who's looked at how many, and the latest. For one member (trust & safety's too): who's looked at them.
create or replace function public.admin_staff_looks(p_about uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_roles text[] := staff_roles_of((select auth.uid()));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_about is not null then
    if not (v_roles && array['owner', 'safety']) then return '[]'::jsonb; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('at', x.at, 'who', staff_label(x.staff), 'kind', x.kind, 'page', x.page, 'what', x.what) order by x.at desc)
      from (select * from staff_looks where about = p_about order by at desc limit 50) x), '[]'::jsonb);
  end if;
  perform staff_owner_only();
  return jsonb_build_object(
    'people', coalesce((select jsonb_agg(to_jsonb(t) order by t.month desc, t.who) from (
        select staff_label(x.staff) as who, x.staff as id, count(*) filter (where x.at > now() - interval '24 hours') as day, count(*) filter (where x.at > now() - interval '7 days') as week, count(*) as month,
          count(*) filter (where x.kind <> 'people') as details, count(distinct x.about) as members
        from staff_looks x where x.at > now() - interval '30 days' group by x.staff) t), '[]'::jsonb),
    'latest', coalesce((select jsonb_agg(jsonb_build_object('at', x.at, 'who', staff_label(x.staff), 'kind', x.kind, 'page', x.page, 'what', x.what, 'about', x.about,
        'member', (select coalesce(n.name, 'A member') from (select x.about as u) z left join member_names n on n.user_id = z.u)) order by x.at desc)
      from (select * from staff_looks order by at desc limit 100) x), '[]'::jsonb));
end $$;

-- What's hidden on a staff page until it's asked for: one thing about one member (the API has asked which roles may, and kept the look).
create or replace function public.admin_detail(p_about uuid, p_what text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p profiles;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into p from profiles where id = p_about;
  if not found then return null; end if;
  -- (who can ask for which is STAFF_DETAILS, checked by the API before it asks)
  return case p_what when 'email' then p.email when 'mobile' then p.mobile
    when 'address' then nullif(concat_ws(', ', nullif(trim(p.street), ''), nullif(trim(concat_ws(' ', p.suburb, p.state, p.postcode)), '')), '')
    -- where the cash-out they're waiting for goes, sealed as it's kept (migration 183): the API opens it
    when 'bank' then (select w.account_number from balance_withdrawals w where w.user_id = p_about and w.status = 'requested') end;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What nobody who works here can see
-- ---------------------------------------------------------------------------------------------------------------------

-- What somebody would go to (their auto-bid), ever; and a reserve, until the listing's closed. Whoever knew either could run a price up, or
-- tell a friend what it takes. Staff see what's been bid, as everybody does, and that there's a reserve. ("max" stays for the version before:
-- it's what they've bid now.)
-- safe: two amounts are what they've bid in place of what they'd go to, and the reserve waits for the close (migration 89's copy otherwise)
create or replace function public.admin_listing(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; pr lot_private%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  select * into pr from lot_private where lot_id = p_lot;
  return jsonb_build_object(
    'lot', to_jsonb(l) - 'search',
    'private', jsonb_build_object('reserve_price', case when l.status not in ('draft', 'scheduled', 'live') then pr.reserve_price end, 'reserve_hidden', l.status in ('draft', 'scheduled', 'live') and pr.reserve_price is not null, 'withdrawn_reason', pr.withdrawn_reason,
      'withdrawn_by', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name) from profiles p where p.id = pr.withdrawn_by)),
    'seller', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
        'member_name', (select n.name from member_names n where n.user_id = p.id), 'authenticated_at', p.authenticated_at, 'suspended', p.suspended,
        'balance', (select coalesce(sum(e.amount), 0) from balance_entries e where e.user_id = p.id),
        'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'status', s.status) from stores s where s.owner_id = p.id order by s.created_at desc limit 1),
        'listed_year', (select count(*) from lots x where x.seller_id = p.id and x.published_at > now() - interval '12 months'))
      from profiles p where p.id = l.seller_id),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.path, 'sort', ph.sort) order by ph.sort, ph.id) from lot_photos ph where ph.lot_id = p_lot), '[]'::jsonb),
    'fees', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'amount', f.amount, 'gst', f.gst, 'status', f.status, 'reason', f.reason,
        'plan', f.plan, 'paid_at', f.paid_at, 'refunded_at', f.refunded_at, 'dealer', f.dealer, 'given', f.given_by is not null,
        'given_by', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name) from profiles p where p.id = f.given_by),
        'paid_by', case when f.stripe_payment_intent like 'balance:%' then 'balance' when f.stripe_payment_intent is not null then 'card' end) order by f.paid_at, f.id)
      from listing_fees f where f.lot_id = p_lot), '[]'::jsonb),
    'balance', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'note', e.note, 'created_at', e.created_at) order by e.created_at, e.id)
      from balance_entries e where e.lot_id = p_lot), '[]'::jsonb),
    'bidders', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.bidder_id, 'bid', b.bid, 'max', b.bid, 'first_set_at', m.first_set_at,
        'first_name', p.first_name, 'last_name', p.last_name, 'mobile', p.mobile, 'email', p.email,
        'member_name', (select n.name from member_names n where n.user_id = m.bidder_id), 'leading', m.bidder_id = l.leader_id) order by m.bidder_id is not distinct from l.leader_id desc, b.bid desc nulls last, m.first_set_at)
      from max_bids m left join profiles p on p.id = m.bidder_id
      left join lateral (select max(x.amount) bid from bids x where x.lot_id = p_lot and x.bidder_id = m.bidder_id) b on true where m.lot_id = p_lot), '[]'::jsonb),
    'removed', coalesce((select jsonb_agg(jsonb_build_object('bidder', (select n.name from member_names n where n.user_id = r.bidder_id),
        'first_name', p.first_name, 'last_name', p.last_name, 'max', null, 'reason', r.reason, 'created_at', r.created_at) order by r.created_at desc)
      from bid_removals r left join profiles p on p.id = r.bidder_id where r.lot_id = p_lot), '[]'::jsonb),
    'watchers', (select count(*) from watchlist w where w.lot_id = p_lot),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'answer', q.answer, 'status', q.status,
        'created_at', q.created_at, 'answered_at', q.answered_at, 'asker', (select n.name from member_names n where n.user_id = q.user_id)) order by q.created_at desc, q.id desc)
      from lot_questions q where q.lot_id = p_lot), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'details', r.details, 'status', r.status, 'created_at', r.created_at,
        'email', (select p.email from profiles p where p.id = r.user_id)) order by r.created_at desc, r.id desc)
      from reports r where r.lot_id = p_lot), '[]'::jsonb),
    'corrections', coalesce((select jsonb_agg(jsonb_build_object('label', c.label, 'before', c.before, 'after', c.after, 'created_at', c.created_at) order by c.created_at desc, c.id desc)
      from lot_corrections c where c.lot_id = p_lot), '[]'::jsonb),
    'sale', (select jsonb_build_object('id', i.id, 'ref', i.ref, 'status', i.status, 'price', i.price, 'quantity', i.quantity, 'sold_via', i.sold_via, 'created_at', i.created_at,
        'buyer_says_paid_at', i.buyer_says_paid_at, 'seller_paid_at', i.seller_paid_at,
        'buyer', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
          'member_name', (select n.name from member_names n where n.user_id = p.id)) from profiles p where p.id = i.buyer_id))
      from invoices i where i.lot_id = p_lot order by i.created_at desc, i.id desc limit 1),
    -- every purchase from a Buy Now only listing (migration 89), newest first, as the sale above is the latest
    'sales', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'status', i.status, 'price', i.price, 'quantity', i.quantity,
        'created_at', i.created_at, 'buyer_says_paid_at', i.buyer_says_paid_at,
        'buyer', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
          'member_name', (select n.name from member_names n where n.user_id = p.id)) from profiles p where p.id = i.buyer_id)) order by i.created_at desc, i.id desc)
      from invoices i where i.lot_id = p_lot), '[]'::jsonb),
    'problems', coalesce((select jsonb_agg(jsonb_build_object('id', sp.id, 'reason', sp.reason, 'note', sp.note, 'status', sp.status, 'created_at', sp.created_at,
        'decision_note', sp.decision_note) order by sp.created_at desc, sp.id desc) from sale_problems sp where sp.lot_id = p_lot), '[]'::jsonb),
    -- what it has, against what it shows, and the free promotions given it (migration 83)
    'has', listing_entitled(p_lot));
end $$;

-- safe: what they've bid in place of what they'd go to (migration 99's copy otherwise)
create or replace function public.admin_member(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p profiles%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into p from profiles where id = p_user;
  if not found then raise exception 'member_not_found'; end if;
  return jsonb_build_object(
    'profile', jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
      'mobile_verified', p.mobile_verified, 'member_name', (select name from member_names where user_id = p.id),
      'membership', p.membership, 'company_name', p.company_name, 'abn', p.abn, 'suburb', p.suburb, 'state', p.state,
      'created_at', p.created_at, 'authenticated_at', p.authenticated_at, 'role', p.role, 'suspended', coalesce(p.suspended, false),
      'suspended_reason', p.suspended_reason, 'suspended_at', p.suspended_at, 'deleted_at', p.deleted_at, 'balance', balance_of(p.id),
      'banned', exists (select 1 from banned_identities where user_id = p.id)),
    'links', member_links(p.id),
    'patterns', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'status', x.status, 'as', case when x.user_id = p.id then 'member' else 'other' end,
                  'member', case when x.user_id = p.id then null else jsonb_build_object('id', x.user_id, 'name', nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''),
                    'member_name', (select name from member_names where user_id = x.user_id)) end,
                  'other', case when x.other_id is null or x.other_id = p.id then null else jsonb_build_object('id', x.other_id, 'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''),
                    'member_name', (select name from member_names where user_id = x.other_id)) end,
                  'facts', x.facts, 'opened_at', x.opened_at, 'evidence_at', x.evidence_at, 'cleared_at', x.cleared_at,
                  'cleared_by', nullif(trim(concat_ws(' ', cb.first_name, cb.last_name)), ''), 'cleared_note', x.cleared_note)
                  order by (x.status = 'open') desc, x.opened_at desc)
                from member_patterns x join profiles u on u.id = x.user_id left join profiles o on o.id = x.other_id left join profiles cb on cb.id = x.cleared_by
               where x.user_id = p.id or x.other_id = p.id), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'created_at', l.created_at,
                  'ends_at', l.ends_at, 'bids', l.bid_count,
                  'price', coalesce(case when l.status = 'sold' then l.sold_price end, case l.method when 'classified' then l.asking_price when 'buynow' then l.buy_now_price end,
                                    nullif(l.current_bid, 0), l.start_price)) order by l.created_at desc)
                from (select * from lots where seller_id = p.id order by created_at desc limit 20) l), '[]'::jsonb),
    'bids', coalesce((select jsonb_agg(jsonb_build_object('lot', l.id, 'title', l.title, 'status', l.status, 'bid', h.bid, 'max', h.bid, 'at', b.at, 'removed', b.removed,
                  'won', l.winner_id = p.id and l.status = 'sold',
                  'seller', jsonb_build_object('id', l.seller_id, 'name', nullif(trim(concat_ws(' ', s.first_name, s.last_name)), ''),
                    'member_name', (select name from member_names where user_id = l.seller_id))) order by b.at desc)
                from (select lot_id, max_amount, first_set_at at, false removed from max_bids where bidder_id = p.id
                      union all
                      select lot_id, max_amount, created_at, true from bid_removals where bidder_id = p.id
                      order by 3 desc limit 20) b
                join lots l on l.id = b.lot_id left join profiles s on s.id = l.seller_id
                left join lateral (select max(x.amount) bid from bids x where x.lot_id = b.lot_id and x.bidder_id = p.id) h on true), '[]'::jsonb),
    'purchases', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', l.title, 'price', i.price, 'status', i.status,
                  'created_at', i.created_at) order by i.created_at desc)
                from (select * from invoices where buyer_id = p.id order by created_at desc limit 20) i join lots l on l.id = i.lot_id), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', l.title, 'price', i.price, 'status', i.status,
                  'created_at', i.created_at) order by i.created_at desc)
                from (select i2.* from invoices i2 join lots l2 on l2.id = i2.lot_id where l2.seller_id = p.id order by i2.created_at desc limit 20) i
                join lots l on l.id = i.lot_id), '[]'::jsonb),
    'topups', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'amount', t.amount, 'method', t.method, 'status', t.status, 'at', coalesce(t.paid_at, t.created_at),
                  'card_brand', t.card_brand, 'card_last4', t.card_last4, 'card_country', t.card_country) order by t.created_at desc)
                from (select * from balance_topups where user_id = p.id order by created_at desc limit 10) t), '[]'::jsonb),
    'cashouts', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'payout', w.payout, 'status', w.status, 'at', w.requested_at,
                  'paid_at', w.paid_at, 'held_at', w.held_at, 'held_reason', w.held_reason, 'account_name', w.account_name, 'account_end', right(w.account_number, 3),
                  'risks', case when w.status = 'requested' then cashout_risks(w.id) else '[]'::jsonb end) order by w.requested_at desc)
                from (select * from balance_withdrawals where user_id = p.id order by requested_at desc limit 10) w), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'lot', r.lot_id, 'title', l.title, 'type', r.type, 'status', r.status, 'at', r.created_at,
                  'by_them', r.user_id = p.id) order by r.created_at desc)
                from (select r2.* from reports r2 left join lots l2 on l2.id = r2.lot_id
                       where r2.user_id = p.id or l2.seller_id = p.id order by r2.created_at desc limit 20) r
                left join lots l on l.id = r.lot_id), '[]'::jsonb),
    'disputes', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'lot', d.lot_id, 'reason', d.reason, 'status', d.status, 'outcome', d.outcome,
                  'as', case when d.buyer_id = p.id then 'buyer' else 'seller' end, 'at', d.created_at) order by d.created_at desc)
                from (select * from trade_disputes where buyer_id = p.id or seller_id = p.id order by created_at desc limit 10) d), '[]'::jsonb),
    'feedback', (select jsonb_build_object('positive', count(*) filter (where rating = 'positive'), 'neutral', count(*) filter (where rating = 'neutral'),
                  'negative', count(*) filter (where rating = 'negative'))
                   from member_feedback where to_id = p.id and removed_at is null),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'outcome', a.outcome, 'at', a.at, 'by', a.actor_email) order by a.at desc)
                from (select * from admin_audit where target = 'userId:' || p.id::text order by at desc limit 15) a), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The pages, who's told, and tidying up
-- ---------------------------------------------------------------------------------------------------------------------

-- The Two people page is everybody's on the team: whoever's role includes what's been asked for answers it there.
-- safe: a page is added, and nothing else is different (migration 180's copy otherwise)
create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"], "couriers": ["support", "finance"],
    "reports": ["safety"], "checks": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "waits": ["support", "safety", "finance", "sales", "tech"],
    "balances": ["finance"], "money": ["finance"], "month-end": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "customers": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "articles": ["marketing"], "new-cars": ["marketing", "sales"],
    "health": ["tech"], "early-warning": ["tech"], "updates": ["tech"], "backup-city": ["tech"], "site-status": ["tech"], "api-apps": ["tech"], "alarms": ["safety", "tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": [], "two-people": ["support", "safety", "finance", "sales", "marketing", "tech"]}'::jsonb
$$;

-- safe: only how they're told to get in is different, once we sign members in ourselves (migration 128's copy otherwise)
create or replace function public.admin_staff_add(p_email text, p_roles text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_roles text[] := staff_roles_clean(p_roles); p record;
begin
  perform staff_owner_only();
  if cardinality(v_roles) = 0 then raise exception 'staff:choose at least one role'; end if;
  select id, role, suspended into p from profiles
   where lower(email) = lower(trim(coalesce(p_email, ''))) and trim(coalesce(p_email, '')) <> '' and deleted_at is null
   order by created_at limit 1;
  if not found then raise exception 'staff:nobody has a Tyrebiter account with that email address: they need to join first'; end if;
  if p.role = 'admin' then raise exception 'staff:they''re on the team already: change their roles instead'; end if;
  if p.suspended then raise exception 'staff:that account is suspended'; end if;
  perform pg_advisory_xact_lock(hashtext('staff:' || p.id));
  insert into staff_members (user_id, roles, added_by, added_at, confirmed_at, confirmed_by, seen_at)
  values (p.id, v_roles, v_me, now(), now(), v_me, null)
  on conflict (user_id) do update set roles = excluded.roles, added_by = excluded.added_by, added_at = excluded.added_at,
    confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by, seen_at = null;
  update profiles set role = 'admin' where id = p.id;
  perform queue_notice(p.id, 'account', 'You''re on Tyrebiter''s team',
    'An owner gave you staff access: ' || staff_roles_words(v_roles) || '. ' || case when exists (select 1 from signin.accounts a where a.user_id = p.id)
      then 'The staff pages open with a passkey (your fingerprint, your face, or a security key), and nothing else. Add one under Log-in and security, then open Admin from My Tyrebiter: an owner says yes to it the first time.'
      else 'Open Admin from My Tyrebiter. The first time, you''ll set up two-step sign-in: a code from your phone as well as your password.' end,
    '/admin', 'staff-added:' || p.id || ':' || extract(epoch from now())::bigint);
  return jsonb_build_object('id', p.id, 'name', staff_label(p.id), 'roles', to_jsonb(v_roles));
end $$;

create or replace function public.staff_prune() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_looks int; v_asks int;
begin
  delete from staff_looks where at < now() - interval '12 months';
  get diagnostics v_looks = row_count;
  delete from staff_asks where asked_at < now() - interval '2 years';
  get diagnostics v_asks = row_count;
  delete from staff_had where at < now() - interval '30 days';
  delete from staff_money where at < now() - interval '30 days';
  return jsonb_build_object('looks', v_looks, 'asks', v_asks);
end $$;

-- safe: only who may call each new function here, which takes no time and nothing calls yet
do $$
declare f text;
begin
  foreach f in array array['staff_session()', 'staff_key_good(public.staff_keys)', 'staff_key_state(uuid, uuid)', 'staff_touch(uuid, uuid, bytea, text, text, bytea)', 'staff_touched(uuid, bytea)', 'staff_seen(uuid, uuid)',
    'staff_gone()', 'staff_ask(uuid, text, bytea, text, text[], uuid, text)', 'staff_second(uuid, text[])', 'staff_money_look(uuid, text, uuid, numeric, numeric)', 'statement_topups(jsonb)', 'staff_had_note(uuid)', 'staff_had_before()', 'staff_look(uuid, text, uuid, text, text)', 'staff_looks_kept()', 'staff_prune()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_staff_key(bigint, text, text)', 'admin_staff_keys()', 'admin_staff_asks()', 'admin_staff_ask(bigint, boolean, text)', 'admin_staff_looks(uuid)', 'admin_detail(uuid, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
