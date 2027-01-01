-- 181: members' accounts, locked (build 29; docs/legal-basis.md section 134; CLAUDE.md, "Security").
--
-- How accounts on sites like ours are taken, and what stops each of them here:
--   * passwords that leaked from somewhere else, tried on every account by a script (1);
--   * a session copied off somebody's computer, used from another (2);
--   * somebody who's in for a minute, changing the email, the password and where the money goes (3, 6);
--   * and the member finding out a week later, with nothing they can do about it (4, 5).
-- All of it is our own sign-in's (migration 70), and the API's alone to call, as everything in that schema is.

alter table signin.accounts
  -- shut by its owner ("This wasn't me": 5), until a new password's chosen with a code to their own email
  add column if not exists locked_at timestamptz,
  add column if not exists locked_why text check (length(locked_why) <= 200),
  -- the last change somebody who'd got in would have made first: cash-outs wait a few days after one (6)
  add column if not exists risky_at timestamptz,
  add column if not exists risky_why text check (risky_why in ('reset', 'email', 'step', 'locked'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Passwords tried by scripts
-- ---------------------------------------------------------------------------------------------------------------------

-- Wrong passwords are counted by the address that was typed, whether there's an account or not (so nobody learns which there are), and only
-- from devices that haven't been checked for it: nobody can lock a member out of their own. The address is an HMAC the API makes.
create table signin.guesses (
  address bytea primary key check (length(address) = 32),
  wrong int not null default 0,
  since timestamptz not null default now(),
  shut_until timestamptz,
  times int not null default 0
);
alter table signin.guesses enable row level security;
create index guesses_since on signin.guesses (since);

-- and from a device that's been checked, by that device alone: after this many it's one we don't know again. And when somebody last logged in
-- on it in Australia, and from overseas (2)
alter table signin.devices add column if not exists wrong int not null default 0, add column if not exists home_at timestamptz, add column if not exists abroad_at timestamptz;

-- What each server has seen, minute by minute: passwords from devices we don't know, how many were wrong, how many were turned away for a small
-- sum and never came back with it, on how many addresses, and how many joined. Never who.
create table signin.guess_minutes (
  at timestamptz not null,
  server text not null check (length(server) <= 80),
  asked int not null default 0,
  wrong int not null default 0,
  turned int not null default 0,
  addresses int not null default 0,
  joined int not null default 0,
  primary key (at, server)
);
alter table signin.guess_minutes enable row level security;

-- The small sums a browser or an app is given to do while somebody's trying passwords here (src/lib/puzzle.ts): each answer counts once.
create table signin.puzzles (
  id bytea primary key check (length(id) between 8 and 32),
  until timestamptz not null
);
alter table signin.puzzles enable row level security;

create or replace function signin.lock_limits() returns jsonb language sql immutable as $$
  select '{"tries": 10, "shutMinutes": 15, "shutMostHours": 24, "freshMinutes": 15, "waitHours": 72, "notMeDays": 30, "lostHours": 72, "lostResetHours": 168,
           "abroadDays": 60, "guessing": {"minutes": 5, "wrong": 60, "bits": 18, "manyWrong": 3000, "manyBits": 20, "joined": 300}}'::jsonb
$$;

-- What logging in needs to know about an address: the account's password and second steps, whether this is a device that's been checked for
-- it, and whether the address is shut to devices that haven't.
create or replace function signin.login_look(p_email text, p_address bytea, p_device bytea, p_days int) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('shut', coalesce((select g.shut_until > now() from signin.guesses g where g.address = p_address), false))
    || coalesce((select jsonb_build_object('user', a.user_id, 'email', a.email, 'hash', a.password_hash,
      'confirmed', a.email_confirmed_at is not null, 'locked', a.locked_at is not null, 'first', a.first_step,
      'known', exists (select 1 from signin.devices d where d.user_id = a.user_id and d.key_hash = p_device
        and d.last_seen_at > now() - make_interval(days => p_days) and d.wrong < (signin.lock_limits()->>'tries')::int),
      'factors', coalesce((select jsonb_agg(distinct f.kind) from signin.factors f where f.user_id = a.user_id and f.verified_at is not null), '[]'),
      'recovery', exists (select 1 from signin.recovery_codes r where r.user_id = a.user_id and r.used_at is null))
      from signin.accounts a where a.email = lower(trim(p_email))), '{}'::jsonb)
$$;

-- A password looked at. Ten wrong ones within the hour from devices we don't know, and no more are looked at from any of them for a while,
-- twice as long each time up to a day: whoever it is can still log in from a device they've used, with a passkey, or by a code we email.
create or replace function signin.password_looked_at(p_user uuid, p_address bytea, p_device bytea, p_known boolean, p_ok boolean) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
declare l jsonb := signin.lock_limits(); g signin.guesses;
begin
  if p_ok then
    if p_known then update signin.devices set wrong = 0 where user_id = p_user and key_hash = p_device and wrong > 0; end if;
    return false;
  end if;
  if p_known then
    update signin.devices set wrong = wrong + 1 where user_id = p_user and key_hash = p_device;
    return false;
  end if;
  insert into signin.guesses as x (address, wrong) values (p_address, 1)
  on conflict (address) do update set
    times = case when x.shut_until < now() - interval '7 days' then 0 else x.times end,
    wrong = case when x.since < now() - interval '1 hour' then 1 else x.wrong + 1 end,
    since = case when x.since < now() - interval '1 hour' then now() else x.since end
  returning * into g;
  if g.wrong < (l->>'tries')::int then return false; end if;
  update signin.guesses set wrong = 0, since = now(), times = least(g.times + 1, 12),
    shut_until = now() + least(make_interval(mins => (l->>'shutMinutes')::int) * (1 << least(g.times, 12)), make_interval(hours => (l->>'shutMostHours')::int))
  where address = p_address;
  return true;
end $$;

-- This server's minute, and how hard the sum is that a device we don't know is given just now: none to log in unless a lot of passwords from
-- such devices are wrong, and most of them are (people get theirs wrong about one time in four); none to join unless it's a flood. It's asked
-- for until they've stopped coming: whoever won't do it is still there. A harder one is only for those who do it.
create or replace function signin.guess_say(p_server text, p_at timestamptz, p_asked int, p_wrong int, p_addresses int, p_joined int, p_turned int default 0) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare g jsonb := signin.lock_limits()->'guessing'; v_asked bigint; v_wrong bigint; v_joined bigint; v_turned bigint;
begin
  if p_asked > 0 or p_joined > 0 or p_turned > 0 then
    insert into signin.guess_minutes as m (at, server, asked, wrong, turned, addresses, joined)
    values (date_trunc('minute', p_at), left(p_server, 80), p_asked, p_wrong, p_turned, p_addresses, p_joined)
    on conflict (at, server) do update set asked = greatest(m.asked, excluded.asked), wrong = greatest(m.wrong, excluded.wrong), turned = greatest(m.turned, excluded.turned),
      addresses = greatest(m.addresses, excluded.addresses), joined = greatest(m.joined, excluded.joined);
  end if;
  select coalesce(sum(asked), 0), coalesce(sum(wrong), 0), coalesce(sum(joined), 0), coalesce(sum(turned), 0) into v_asked, v_wrong, v_joined, v_turned from signin.guess_minutes
   where at > now() - make_interval(mins => (g->>'minutes')::int);
  return jsonb_build_object(
    'logIn', case when v_wrong >= (g->>'manyWrong')::int and v_wrong * 2 > v_asked then (g->>'manyBits')::int
      when v_wrong + v_turned >= (g->>'wrong')::int and (v_wrong + v_turned) * 2 > v_asked + v_turned then (g->>'bits')::int else 0 end,
    'join', case when v_joined >= (g->>'joined')::int then (g->>'bits')::int else 0 end);
end $$;

-- A sum's answer, used: true the first time only.
create or replace function signin.puzzle_use(p_id bytea, p_until timestamptz) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  insert into signin.puzzles (id, until) values (p_id, p_until) on conflict (id) do nothing;
  return found;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Sessions: tied to the device they began on, and over everywhere the second they're ended
-- ---------------------------------------------------------------------------------------------------------------------

-- key: the public half of a key that was made on the device and can't leave it (the iPhone's Secure Enclave, Android's Keystore, or a
-- computer's own chip where the browser looks after it: "device bound session credentials"). A session that has one is carried on only by
-- whoever can sign with it, so a copy of everything else it has is no use on another machine.
alter table signin.sessions
  add column if not exists key bytea check (length(key) between 60 and 200),
  add column if not exists key_how text check (key_how in ('app', 'browser')),
  add column if not exists key_id uuid,
  add column if not exists challenge text check (length(challenge) <= 100),
  add column if not exists place text check (length(place) <= 40),
  add column if not exists reset boolean not null default false,
  -- the page of ours they showed who they are on (its own word's hash): what they'd just shown it was them for is done from there and nowhere
  -- else, and a copy of what the browser keeps to stay logged in doesn't have it (Security/Whereabouts.cs)
  add column if not exists fresh_page bytea check (length(fresh_page) = 32);
-- safe: nothing's in these tables until the data move, when our own sign-in takes over
create index if not exists sessions_ended on signin.sessions (ended_at) where ended_at is not null;
-- safe: nothing's in these tables until the data move, when our own sign-in takes over
create unique index if not exists sessions_key_id on signin.sessions (key_id) where key_id is not null;

-- The doors our team can shut in a hurry (Admin, Alarms: migration 184), as whatever's behind each of them asks: settings 'doors', by the door.
create or replace function public.door_shut(p_door text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value ? p_door from settings where key = 'doors'), false)
$$;
revoke execute on function public.door_shut(text) from public, anon, authenticated;
grant execute on function public.door_shut(text) to service_role;

-- Whether a session's from before everybody was logged out (and isn't whoever did it).
create or replace function signin.shut_out(s signin.sessions) returns boolean
language sql stable security definer set search_path = signin, pg_temp as $$
  select coalesce((select s.created_at < (value -> 'everyone' ->> 'at')::timestamptz and s.id::text is distinct from value -> 'everyone' ->> 'keep' from public.settings where key = 'doors'), false)
$$;

-- Whether a log-in's device is used on both sides of the sea: somebody goes back and forth, or their work sends what they ask by way of
-- another country. What it's given then doesn't say where, or every other thing they asked would be turned away first. A device that's just
-- shown it's the one the log-in is tied to (p_proved) is seen there, as one somebody's logged in on is.
create or replace function signin.roams(p_session uuid, p_place text, p_proved boolean) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
declare d signin.devices; v_since timestamptz := now() - make_interval(days => (signin.lock_limits()->>'abroadDays')::int);
begin
  select x.* into d from signin.sessions s join signin.devices x on x.id = s.device_id where s.id = p_session;
  if d.id is null then return false; end if;
  -- (kept once a day at most: this is asked each time a log-in's carried on)
  if coalesce(p_proved, false) and p_place = 'overseas' and coalesce(d.abroad_at, '-infinity') < now() - interval '1 day' then
    update signin.devices set abroad_at = now() where id = d.id returning * into d;
  elsif coalesce(p_proved, false) and p_place <> 'overseas' and coalesce(d.home_at, '-infinity') < now() - interval '1 day' then
    update signin.devices set home_at = now() where id = d.id returning * into d;
  end if;
  return coalesce(d.home_at > v_since and d.abroad_at > v_since, false);
end $$;

-- Logged in: a session, its first refresh token, the key of the device it began on, and roughly where (a state, or "overseas": never an
-- address). p_fresh: they've just shown who they are with more than a password, so what matters can be changed for a while (3).
create or replace function signin.session_begin(p_user uuid, p_aal text, p_amr jsonb, p_device bytea, p_device_name text, p_refresh bytea, p_days int,
  p_key bytea, p_place text, p_fresh boolean, p_reset boolean, p_page bytea default null) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare s jsonb; v_new boolean;
begin
  -- (an account its owner has locked opens again only with the code we email: 5)
  if not coalesce(p_reset, false) and exists (select 1 from signin.accounts where user_id = p_user and locked_at is not null) then
    return jsonb_build_object('error', 'lockedByYou');
  end if;
  v_new := p_device is null or not exists (select 1 from signin.devices where user_id = p_user and key_hash = p_device);
  s := signin.start_session(p_user, p_aal, p_amr, p_device, p_device_name, true, p_refresh, p_days);
  if s ? 'error' then return s; end if;
  update signin.sessions set key = p_key, key_how = case when p_key is null then null else 'app' end, place = left(p_place, 40), reset = coalesce(p_reset, false),
    manage_until = case when p_fresh then now() + make_interval(mins => (signin.lock_limits()->>'freshMinutes')::int) end, fresh_page = p_page
  where id = (s->>'session')::uuid;
  update signin.devices set wrong = 0, home_at = case when p_place <> 'overseas' then now() else home_at end, abroad_at = case when p_place = 'overseas' then now() else abroad_at end
  where user_id = p_user and key_hash = p_device;
  return s || jsonb_build_object('newDevice', v_new, 'roams', signin.roams((s->>'session')::uuid, p_place, false));
end $$;

-- What a refresh token's session is tied to, if it is, and what it began on ("Chrome on Windows"), for the API to look at first.
create or replace function signin.session_look(p_refresh bytea) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('session', s.id, 'key', encode(s.key, 'base64'), 'how', s.key_how, 'device', d.name)
  from signin.refresh_tokens t join signin.sessions s on s.id = t.session_id left join signin.devices d on d.id = s.device_id
  -- (one that ended because everybody was logged out is told so: session_carry_on() says it)
  where t.token_hash = p_refresh and (s.ended_at is null or signin.shut_out(s))
$$;

-- Logging out with only a refresh token (the short one had run out): whoever has it can end what it's for, whatever it's tied to.
create or replace function signin.end_by(p_refresh bytea) returns uuid
language sql security definer set search_path = signin, pg_temp as $$
  update signin.sessions s set ended_at = now(), ended_why = 'signout'
  from signin.refresh_tokens t where t.token_hash = p_refresh and s.id = t.session_id and s.ended_at is null returning s.id
$$;

-- Carried on, as refresh() carries one on, but a session tied to a device only with its proof (p_proved: the API has checked it). Without
-- one it's over: whoever has the token hasn't got the device. p_key: an app that had none yet, showing it has one now.
create or replace function signin.session_carry_on(p_old bytea, p_new bytea, p_grace int, p_device bytea, p_place text, p_proved boolean, p_key bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare s signin.sessions; r jsonb; v_why text; v_on text;
begin
  select x.* into s from signin.refresh_tokens t join signin.sessions x on x.id = t.session_id where t.token_hash = p_old;
  if found and signin.shut_out(s) then return jsonb_build_object('error', 'everyoneOut'); end if;
  if s.id is not null and s.key is not null and s.ended_at is null and not coalesce(p_proved, false) then
    -- (a browser looks after its own, and carries on by itself: this is only asked when it couldn't just now)
    if s.key_how = 'browser' then return jsonb_build_object('error', 'bound'); end if;
    v_why := 'unproved';
  -- one that isn't tied to anything isn't carried on from the other side of the world: on a device nobody's logged in on from there lately
  elsif s.id is not null and s.key is null and p_key is null and s.ended_at is null and (p_place = 'overseas') <> (s.place = 'overseas')
    and not exists (select 1 from signin.devices d where d.id = s.device_id
      and case when p_place = 'overseas' then d.abroad_at else d.home_at end > now() - make_interval(days => (signin.lock_limits()->>'abroadDays')::int)) then
    v_why := 'abroad';
  end if;
  if v_why is not null then
    update signin.sessions set ended_at = now(), ended_why = v_why where id = s.id;
    r := jsonb_build_object('error', 'signInAgain');
  else
    r := signin.refresh(p_old, p_new, p_grace, p_device);
    if r ? 'session' then
      update signin.sessions set place = coalesce(left(p_place, 40), place), key = coalesce(key, p_key), key_how = case when key is null and p_key is not null then 'app' else key_how end
      where id = (r->>'session')::uuid and (place is distinct from coalesce(left(p_place, 40), place) or (key is null and p_key is not null));
      return r || jsonb_build_object('roams', signin.roams(s.id, p_place, coalesce(p_proved, false) and s.key is not null));
    end if;
    select x.ended_why into v_why from signin.sessions x where x.id = s.id and s.ended_at is null and x.ended_why = 'reused';
  end if;
  -- somebody else may have had it: the member's told, as nobody else would notice
  if v_why is not null then
    select d.name into v_on from signin.devices d where d.id = s.device_id;
    perform public.queue_notice(s.user_id, 'account', 'We''ve ended a log-in of yours',
      'Your log-in' || coalesce(' on ' || nullif(v_on, ''), '') || case when v_why = 'abroad' then ' was used from another country' else ' was used from somewhere else as well' end || ', so we''ve ended it. '
      || case when v_why = 'abroad' then 'If you''re travelling, log in again. If you aren''t, somebody' else 'If you were in two places at once, log in again. If you weren''t, somebody' end
      || ' may have copied it: check that computer for anything that shouldn''t be on it, and change your password on another one. Nobody can change how you log in or where your money goes with a log-in that''s been copied.',
      '/account/security', 'log-in-ended:' || s.id);
  end if;
  return r;
end $$;

-- A session that's tied to a browser's own key: which key, and what it has to sign next (each proof counts once).
create or replace function signin.bind_look(p_key_id uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('session', s.id, 'user', s.user_id, 'challenge', s.challenge, 'key', encode(s.key, 'base64'))
  from signin.sessions s join signin.accounts a on a.user_id = s.user_id
  where s.key_id = p_key_id and s.ended_at is null and s.ends_at > now() and a.stamp = s.stamp and not signin.shut_out(s)
$$;

-- Tied: the browser has shown it has the key. Only once: a session never moves to another.
create or replace function signin.bind(p_session uuid, p_key bytea, p_key_id uuid, p_next text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare s signin.sessions; v_email text;
begin
  update signin.sessions x set key = p_key, key_how = 'browser', key_id = p_key_id, challenge = p_next
  where x.id = p_session and x.key is null and x.ended_at is null and x.ends_at > now() returning * into s;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  select email into v_email from signin.accounts where user_id = s.user_id and stamp = s.stamp;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  return jsonb_build_object('session', s.id, 'user', s.user_id, 'email', v_email, 'aal', s.aal, 'amr', s.amr);
end $$;

-- Carried on by a browser's own proof: a new access token's worth, and the next thing to sign.
create or replace function signin.bind_carry_on(p_key_id uuid, p_was text, p_next text, p_place text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare s signin.sessions; v_email text;
begin
  update signin.sessions set challenge = p_next, refreshed_at = now(), place = coalesce(left(p_place, 40), place)
  where key_id = p_key_id and challenge = p_was and ended_at is null and ends_at > now() returning * into s;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  select email into v_email from signin.accounts where user_id = s.user_id and stamp = s.stamp;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  return jsonb_build_object('session', s.id, 'user', s.user_id, 'email', v_email, 'aal', s.aal, 'amr', s.amr, 'roams', signin.roams(s.id, p_place, true));
end $$;

-- (and our team can turn that off in a hurry, if it goes wrong: migration 180's list, with this in it)
create or replace function public.early_switches() returns jsonb
language sql immutable set search_path = public as $$
  select '{"live": ["switches", "live"], "closer": ["switches", "closer"], "memory": ["switches", "memory"], "photo_search": ["photo_search", "on"], "describe": ["describe", "on"],
    "screening": ["screening", "on"], "spin_blur": ["spin_blur", "on"], "device": ["switches", "device"], "causes": ["switches", "causes"]}'::jsonb
$$;

-- Every session that's ended since then, for the servers, which ask each second: an access token that's still in date is refused from that
-- moment (Security/EndedSessions.cs).
create or replace function signin.ended_since(p_at timestamptz) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('now', clock_timestamp(), 'ended', coalesce((select jsonb_agg(id) from signin.sessions where ended_at > p_at), '[]'))
$$;

-- An account that's closed or deleted has nobody logged in to it, from that moment.
create or replace function signin.member_gone() returns trigger
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  update signin.sessions set ended_at = now(), ended_why = 'closed' where user_id = new.id and ended_at is null;
  return new;
end $$;
create trigger zz_profile_sessions_end after update of suspended, deleted_at on public.profiles
  for each row when ((new.suspended and not old.suspended) or (new.deleted_at is not null and old.deleted_at is null))
  execute function signin.member_gone();

-- A phone that's logged out gets no more of their alerts: each phone's is the session's that asked for them.
alter table public.push_devices add column if not exists session_id uuid;
-- safe: beside the one the version before calls, which has one less to give it: each call finds its own by how many it gives
create or replace function public.register_push_device(p_user uuid, p_token text, p_platform text, p_version text, p_service text, p_session uuid) returns void
language sql security definer set search_path = public as $$
  insert into push_devices (user_id, token, platform, app_version, service, session_id)
  values (p_user, p_token, p_platform, left(p_version, 20), p_service, p_session)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, app_version = excluded.app_version,
    service = excluded.service, session_id = excluded.session_id, last_seen_at = now(), disabled_at = null;
$$;
revoke execute on function public.register_push_device(uuid, text, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.register_push_device(uuid, text, text, text, text, uuid) to service_role;
create or replace function signin.session_over() returns trigger
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  update public.push_devices set disabled_at = now() where user_id = new.user_id and session_id = new.id and disabled_at is null;
  return new;
end $$;
create trigger zz_session_over after update of ended_at on signin.sessions
  for each row when (new.ended_at is not null and old.ended_at is null) execute function signin.session_over();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Another check, before what somebody who'd got in would do first
-- ---------------------------------------------------------------------------------------------------------------------

alter table signin.challenges add column if not exists session_id uuid, add column if not exists device bytea,
  add column if not exists hash text check (hash ~ '^\$2[aby]\$\d\d\$');
-- safe: nothing's in this table until the data move, when our own sign-in takes over
alter table signin.challenges drop constraint if exists challenges_purpose_check;
-- safe: nothing's in this table until the data move, and it takes everything the version before makes
alter table signin.challenges add constraint challenges_purpose_check
  check (purpose in ('join', 'reset', 'login', 'email', 'manage', 'passkey_add', 'passkey_login', 'totp_add', 'fresh'));

-- Changing how they log in, where their money goes or who can act for them needs them to have shown who they are in the last few minutes,
-- in this session: a passkey, their authenticator app or a code to their phone if they have one, else a code we email.
create or replace function signin.is_fresh(p_session uuid, p_user uuid, p_page bytea default null) returns boolean
language sql stable security definer set search_path = signin, pg_temp as $$
  select exists (select 1 from signin.sessions where id = p_session and user_id = p_user and ended_at is null and manage_until > now() and (fresh_page is null or fresh_page = p_page))
$$;

create or replace function signin.mark_fresh(p_session uuid, p_user uuid, p_page bytea default null) returns void
language sql security definer set search_path = signin, pg_temp as $$
  update signin.sessions set manage_until = now() + make_interval(mins => (signin.lock_limits()->>'freshMinutes')::int), fresh_page = p_page where id = p_session and user_id = p_user and ended_at is null
$$;

create or replace function signin.fresh_start(p_session uuid, p_user uuid, p_ticket bytea, p_methods text[], p_code bytea, p_minutes int) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  if not exists (select 1 from signin.sessions where id = p_session and user_id = p_user and ended_at is null) then return false; end if;
  update signin.challenges set used_at = now() where user_id = p_user and purpose = 'fresh' and session_id = p_session and used_at is null;
  insert into signin.challenges (user_id, purpose, ticket_hash, methods, code_hash, sends, session_id, expires_at)
  values (p_user, 'fresh', p_ticket, p_methods, p_code, case when p_code is null then 0 else 1 end, p_session, now() + make_interval(mins => p_minutes));
  return true;
end $$;

-- An open check: a login's second step, or one of these.
create or replace function signin.check_ticket(p_ticket bytea) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('id', c.id, 'user', c.user_id, 'email', a.email, 'methods', to_jsonb(c.methods), 'attempts', c.attempts,
    'sends', c.sends, 'reset', c.reset, 'state', c.state, 'purpose', c.purpose, 'session', c.session_id)
  from signin.challenges c join signin.accounts a on a.user_id = c.user_id
  where c.ticket_hash = p_ticket and c.purpose in ('login', 'fresh') and c.used_at is null and c.expires_at > now()
$$;

create or replace function signin.check_send(p_ticket bytea, p_code bytea, p_state text, p_max_sends int) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid;
begin
  update signin.challenges set code_hash = coalesce(p_code, code_hash), state = coalesce(p_state, state),
    sends = sends + case when p_code is null then 0 else 1 end
  where ticket_hash = p_ticket and purpose in ('login', 'fresh') and used_at is null and expires_at > now()
    and (p_code is null or sends < p_max_sends)
  returning id into v_id;
  return v_id is not null;
end $$;

-- safe: the version before calls it with five things, and the one that takes five is still there (below): it hands them on to this one
create or replace function signin.check_try(p_ticket bytea, p_method text, p_code bytea, p_ok boolean, p_max int, p_page bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges; v_ok boolean;
begin
  select * into c from signin.challenges where ticket_hash = p_ticket and purpose in ('login', 'fresh') and used_at is null and expires_at > now() for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'checkExpired'); end if;
  if not (p_method = any (c.methods)) then return jsonb_build_object('error', 'checkMethod'); end if;
  if p_method = 'email' then
    v_ok := c.code_hash is not null and p_code is not null and c.code_hash = p_code;
  elsif p_method = 'recovery' then
    update signin.recovery_codes set used_at = now() where user_id = c.user_id and code_hash = p_code and used_at is null;
    v_ok := found;
  else
    v_ok := coalesce(p_ok, false);
  end if;
  if not v_ok then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', case when c.attempts + 1 >= p_max then 'checkExpired' else 'checkWrong' end);
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  if c.purpose = 'fresh' then
    update signin.sessions set manage_until = now() + make_interval(mins => (signin.lock_limits()->>'freshMinutes')::int), fresh_page = p_page,
      amr = amr || jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', extract(epoch from now())::bigint))
    where id = c.session_id and user_id = c.user_id and ended_at is null;
  end if;
  return jsonb_build_object('user', c.user_id, 'email', (select a.email from signin.accounts a where a.user_id = c.user_id), 'reset', c.reset,
    'recoveryLeft', (select count(*) from signin.recovery_codes r where r.user_id = c.user_id and r.used_at is null), 'fresh', c.purpose = 'fresh');
end $$;

-- (as the version before asks it, and an app, whose session's tied to its device: there's no page)
create or replace function signin.check_try(p_ticket bytea, p_method text, p_code bytea, p_ok boolean, p_max int) returns jsonb
language sql security definer set search_path = signin, pg_temp as $$ select signin.check_try(p_ticket, p_method, p_code, p_ok, p_max, null) $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Where they're logged in, and what's been changed
-- ---------------------------------------------------------------------------------------------------------------------

-- Each device they're logged in on: what it is, since when, when it was last used and roughly where; this one marked.
create or replace function signin.sessions_of(p_user uuid, p_session uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'device', coalesce(nullif(d.name, ''), ''), 'began', s.created_at, 'seen', s.refreshed_at, 'place', s.place,
    'here', s.id = p_session, 'tied', s.key is not null) order by s.id = p_session desc, s.refreshed_at desc), '[]')
  from (select * from signin.sessions where user_id = p_user and ended_at is null and ends_at > now()
        order by id = p_session desc, refreshed_at desc limit 50) s
  join signin.accounts a on a.user_id = s.user_id and a.stamp = s.stamp
  left join signin.devices d on d.id = s.device_id
$$;

-- Logged out on one (and it isn't a device we know any more), or on every other one.
create or replace function signin.sessions_end(p_user uuid, p_one uuid, p_keep uuid, p_why text) returns int
language plpgsql security definer set search_path = signin, pg_temp as $$
declare n int; v_devices uuid[];
begin
  with over as (
    update signin.sessions set ended_at = now(), ended_why = left(p_why, 40)
     where user_id = p_user and ended_at is null and id is distinct from p_keep and (p_one is null or id = p_one) returning device_id)
  select count(*), array_agg(device_id) filter (where device_id is not null) into n, v_devices from over;
  delete from signin.devices where user_id = p_user and id = any (v_devices)
    and id is distinct from (select device_id from signin.sessions where id = p_keep);
  return n;
end $$;

-- What's been changed about how they log in, and where their money goes: theirs to see, and each said to them by email with a way to say it
-- wasn't them (5). token: what that email's link carries, kept as its hash. Where and on what, never an address.
create table signin.changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references signin.accounts (user_id) on delete cascade,
  kind text not null check (kind in ('password', 'reset', 'email_asked', 'email', 'step_added', 'step_removed', 'lost_steps_asked', 'lost_steps', 'recovery', 'device', 'mobile', 'bank', 'cashout', 'software', 'business', 'locked', 'opened')),
  what text not null default '' check (length(what) <= 200),
  device text not null default '' check (length(device) <= 80),
  place text check (length(place) <= 40),
  facts jsonb not null default '{}',
  token_hash bytea unique check (token_hash is null or length(token_hash) = 32),
  at timestamptz not null default now(),
  used_at timestamptz
);
alter table signin.changes enable row level security;
create index changes_user on signin.changes (user_id, at desc);
create index changes_at on signin.changes (at);

create or replace function signin.change_note(p_user uuid, p_kind text, p_what text, p_facts jsonb, p_token bytea, p_device text, p_place text) returns uuid
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid;
begin
  insert into signin.changes (user_id, kind, what, facts, token_hash, device, place)
  values (p_user, p_kind, left(coalesce(p_what, ''), 200), coalesce(p_facts, '{}'), p_token, left(coalesce(p_device, ''), 80), left(p_place, 40)) returning id into v_id;
  if p_kind in ('reset', 'email', 'step_removed') then
    update signin.accounts set risky_at = now(), risky_why = case p_kind when 'step_removed' then 'step' else p_kind end where user_id = p_user;
  end if;
  return v_id;
end $$;

create or replace function signin.changes_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'what', what, 'device', device, 'place', place, 'at', at) order by at desc), '[]')
  from (select * from signin.changes where user_id = p_user and at > now() - interval '12 months' order by at desc limit 30) c
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. "This wasn't me"
-- ---------------------------------------------------------------------------------------------------------------------

-- What our team sees of it (the queue's: migration 184). The lock itself is signin.accounts'.
create table public.account_locks (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  why text not null check (char_length(why) <= 40),
  facts jsonb not null default '{}',
  at timestamptz not null default now(),
  opened_at timestamptz,
  seen_at timestamptz,
  seen_by uuid references public.profiles (id),
  seen_note text check (char_length(seen_note) <= 300)
);
alter table public.account_locks enable row level security;
revoke all on public.account_locks from public, anon, authenticated;
create index account_locks_user on public.account_locks (user_id, at desc);
create index account_locks_waiting on public.account_locks (at) where seen_at is null;

-- Where a seller's buyers pay is the first thing somebody who'd got into their account would change. So what it was is kept for as long as a
-- change can be said not to have been theirs (an empty one: there wasn't one before), a buyer who's still to pay hears of a change as it's
-- made, and their purchase says so too (sale_contacts(), below).
alter table public.seller_bank add column if not exists changed_at timestamptz, add column if not exists put_back_at timestamptz;

create table public.seller_bank_was (
  id bigint generated always as identity primary key,
  seller_id uuid not null references public.profiles (id) on delete cascade,
  at timestamptz not null default now(),
  account_name text,
  bsb text,
  account_number text,
  payid text,
  put_back_at timestamptz
);
alter table public.seller_bank_was enable row level security;
revoke all on public.seller_bank_was from public, anon, authenticated;
create index seller_bank_was_seller on public.seller_bank_was (seller_id, at);

-- Whether this is only what we have being sealed (migration 183) or put back: nothing's changed by either.
create or replace function public.only_sealing() returns boolean
language sql stable set search_path = public as $$
  select coalesce(current_setting('tyrebiter.sealing', true), '') = 'on'
$$;

-- Whether it's the same account: bank_key() says so, and a sealed PayID starts with its own mark (migration 183).
create or replace function public.same_bank(a public.seller_bank, b public.seller_bank) returns boolean
language sql immutable set search_path = public as $$
  select bank_key(a.bsb, a.account_number) is not distinct from bank_key(b.bsb, b.account_number)
     and lower(trim(a.account_name)) = lower(trim(b.account_name))
     and case when a.payid ~ '^s:' then split_part(a.payid, ':', 2) else lower(trim(coalesce(a.payid, ''))) end
       = case when b.payid ~ '^s:' then split_part(b.payid, ':', 2) else lower(trim(coalesce(b.payid, ''))) end
$$;

create or replace function public.seller_bank_moves() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if only_sealing() then return new; end if;
  if tg_op = 'INSERT' or not same_bank(old, new) then
    new.changed_at := now();
    new.put_back_at := null;
  end if;
  return new;
end $$;
create trigger aa_seller_bank_moves before insert or update on public.seller_bank for each row execute function public.seller_bank_moves();

create or replace function public.seller_bank_moved() returns trigger
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  if only_sealing() or (tg_op = 'UPDATE' and same_bank(old, new)) then return new; end if;
  if tg_op = 'INSERT' then
    insert into seller_bank_was (seller_id) values (new.seller_id);
    return new;
  end if;
  insert into seller_bank_was (seller_id, account_name, bsb, account_number, payid) values (old.seller_id, old.account_name, old.bsb, old.account_number, old.payid);
  for i in select x.id, x.buyer_id, l.title from invoices x join lots l on l.id = x.lot_id
            where l.seller_id = new.seller_id and x.pay_method = 'direct' and x.status not in ('paid', 'cancelled') and not sale_arranged(l) loop
    perform queue_notice(i.buyer_id, 'account', 'Check before you pay: where you pay for the ' || i.title || ' has changed',
      'The seller has changed the bank account for your payment. Before you pay, ring them on the number you''ve already spoken to them on, and read the new account back to them. '
        || 'If it doesn''t match, or you can''t reach them, don''t pay: contact us.',
      '/account/invoices/' || i.id, 'bank-moved:' || i.id || ':' || floor(extract(epoch from now())));
  end loop;
  return new;
end $$;
create trigger aa_seller_bank_moved after insert or update on public.seller_bank for each row execute function public.seller_bank_moved();

-- What it was before the first change since then, put back, and every buyer who's still to pay told not to pay the one they may have been
-- shown. How many were told; null when it hadn't been changed.
create or replace function public.seller_bank_back(p_seller uuid, p_since timestamptz) returns int
language plpgsql security definer set search_path = public as $$
declare w seller_bank_was; i record; n int := 0;
begin
  select * into w from seller_bank_was where seller_id = p_seller and at >= p_since and put_back_at is null order by at, id limit 1;
  if not found then return null; end if;
  perform set_config('tyrebiter.sealing', 'on', true);
  if w.account_number is null then
    delete from seller_bank where seller_id = p_seller;
  else
    update seller_bank set account_name = w.account_name, bsb = w.bsb, account_number = w.account_number, payid = w.payid, changed_at = now(), put_back_at = now(), updated_at = now()
     where seller_id = p_seller;
  end if;
  perform set_config('tyrebiter.sealing', '', true);
  update seller_bank_was set put_back_at = now() where seller_id = p_seller and at >= p_since and put_back_at is null;
  for i in select x.id, x.buyer_id, l.title from invoices x join lots l on l.id = x.lot_id
            where l.seller_id = p_seller and x.pay_method = 'direct' and x.status not in ('paid', 'cancelled') and not sale_arranged(l) loop
    perform queue_notice(i.buyer_id, 'account', 'Stop: don''t pay the account you were shown for the ' || i.title,
      'Somebody who''d got into the seller''s account changed where you pay, and it''s been put back. If you''ve paid in the last few days, ring your bank now and ask them to stop it, then contact us. '
        || 'If you haven''t, ring the seller first, and pay only the account on your purchase page.',
      '/account/invoices/' || i.id, 'bank-back:' || i.id || ':' || floor(extract(epoch from now())));
    n := n + 1;
  end loop;
  return n;
end $$;

-- What an email's link is about, before anything's pressed: nothing happens by opening it (programs that check links open them all).
create or replace function signin.not_me_look(p_token bytea) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('kind', c.kind, 'what', c.what, 'device', c.device, 'place', c.place, 'at', c.at, 'used', c.used_at is not null,
    'locked', a.locked_at is not null)
  from signin.changes c join signin.accounts a on a.user_id = c.user_id
  where c.token_hash = p_token and c.at > now() - make_interval(days => (signin.lock_limits()->>'notMeDays')::int)
$$;

-- It wasn't them. Everyone's logged out everywhere, no device is trusted any more, and nobody gets in again but with a code to their own email
-- (the one it was before, if that's what was changed) and a new password. What was added to the account around then goes, what's going out of
-- it stops, and our team's told.
create or replace function signin.not_me(p_token bytea) returns jsonb
language plpgsql security definer set search_path = signin, public, pg_temp as $$
declare c signin.changes; a signin.accounts; v_email text; v_was text; v_steps int; v_held int; v_sales int; v_bank int; v_first timestamptz; v_mobile text; v_business jsonb;
begin
  select * into c from signin.changes where token_hash = p_token and at > now() - make_interval(days => (signin.lock_limits()->>'notMeDays')::int) for update;
  if not found then return jsonb_build_object('error', 'notMeGone'); end if;
  select * into a from signin.accounts where user_id = c.user_id for update;
  if c.used_at is not null then return jsonb_build_object('user', c.user_id, 'email', a.email, 'again', true); end if;
  -- (every link that's out counts as used: some may have gone to an address that wasn't theirs)
  update signin.changes set used_at = now() where user_id = c.user_id and token_hash is not null and used_at is null;
  v_first := c.at - interval '1 day';

  -- the email it was before the first change of it since then
  select x.facts->>'old' into v_was from signin.changes x where x.user_id = c.user_id and x.kind = 'email' and x.at >= v_first and x.facts ? 'old' order by x.at limit 1;
  v_email := a.email;
  if v_was is not null and v_was <> a.email and not exists (select 1 from signin.accounts where email = v_was and user_id <> c.user_id) then
    update signin.accounts set email = v_was, updated_at = now() where user_id = c.user_id;
    update auth.users set email = v_was where id = c.user_id;
    update public.profiles set email = v_was where id = c.user_id;
    v_email := v_was;
  end if;
  -- second steps that were added since (theirs from before still hold)
  delete from signin.factors where user_id = c.user_id and created_at >= v_first;
  get diagnostics v_steps = row_count;
  if not exists (select 1 from signin.factors where user_id = c.user_id and verified_at is not null) then delete from signin.recovery_codes where user_id = c.user_id; end if;
  delete from signin.devices where user_id = c.user_id;
  update signin.challenges set used_at = now() where user_id = c.user_id and used_at is null;
  update signin.lifts set stopped_at = now(), stopped_why = 'notMe' where user_id = c.user_id and done_at is null and stopped_at is null;
  update signin.accounts set stamp = gen_random_uuid(), locked_at = now(), locked_why = c.kind, risky_at = now(), risky_why = 'locked' where user_id = c.user_id;
  update signin.sessions set ended_at = now(), ended_why = 'locked' where user_id = c.user_id and ended_at is null;

  -- who could act for them, and what's on its way out
  delete from api_grants where user_id = c.user_id;
  update balance_withdrawals set held_at = now(), held_reason = 'The member told us a change to their account wasn''t them.' where user_id = c.user_id and status = 'requested' and held_at is null;
  get diagnostics v_held = row_count;
  -- where their buyers pay, the mobile people ring them on, and a business's name and ABN: as they were
  v_bank := seller_bank_back(c.user_id, v_first);
  select x.facts->>'old' into v_mobile from signin.changes x where x.user_id = c.user_id and x.kind = 'mobile' and x.at >= v_first and x.facts ? 'old' order by x.at limit 1;
  select x.facts->'old' into v_business from signin.changes x where x.user_id = c.user_id and x.kind = 'business' and x.at >= v_first and x.facts ? 'old' order by x.at limit 1;
  begin
    if v_mobile is not null then update public.profiles set mobile = v_mobile, mobile_verified = true where id = c.user_id and mobile is distinct from v_mobile; end if;
    if jsonb_typeof(v_business) = 'object' then
      update public.profiles set company_name = v_business->>'company', abn = v_business->>'abn', gst_registered = coalesce((v_business->>'gst')::boolean, false) where id = c.user_id;
    end if;
  exception when others then
    raise warning 'details of % not put back: %', c.user_id, sqlerrm;
  end;
  select count(*) into v_sales from invoices i join lots l on l.id = i.lot_id where l.seller_id = c.user_id and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled');
  insert into public.account_locks (user_id, why, facts) values (c.user_id, c.kind, jsonb_build_object('at', c.at, 'email_back', v_email <> a.email, 'steps', v_steps, 'held', v_held, 'bank', v_bank, 'mobile', v_mobile is not null, 'business', v_business is not null, 'sales', v_sales));
  insert into signin.changes (user_id, kind, what) values (c.user_id, 'locked', '');
  return jsonb_build_object('user', c.user_id, 'email', v_email, 'changedFrom', case when v_email <> a.email then a.email end, 'sales', v_sales, 'bank', v_bank is not null);
end $$;

-- A new password, by somebody who came with the code we emailed: the account's open again. (Every other session ends: migration 70.)
create or replace function signin.password_set(p_user uuid, p_hash text, p_session uuid) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare r jsonb; v_reset boolean; v_locked boolean;
begin
  select reset into v_reset from signin.sessions where id = p_session and user_id = p_user and ended_at is null;
  select locked_at is not null into v_locked from signin.accounts where user_id = p_user;
  r := signin.set_password(p_user, p_hash, p_session);
  if r ? 'error' then return r; end if;
  if v_locked and v_reset then
    update signin.accounts set locked_at = null, locked_why = null where user_id = p_user;
    update public.account_locks set opened_at = now() where user_id = p_user and opened_at is null;
    insert into signin.changes (user_id, kind, what) values (p_user, 'opened', '');
  end if;
  -- the reset's done with: from here it's a session like any other
  update signin.sessions set reset = false where id = p_session and reset;
  return r || jsonb_build_object('reset', coalesce(v_reset, false));
end $$;

-- What a buyer sees of it (migration 162's, as it was): where they pay, with the day it was changed when that's since they bought it, and
-- whether that was us putting it back. They're given it until it's paid, and nobody else is: our team asks for one thing at a time, and
-- that's kept (migration 182).
-- safe: it's the same function behind the same name, which the version before goes on calling
alter function public.sale_contacts(uuid) rename to sale_contacts_core;
-- safe: nobody's ever asked for it by that name: what they ask for is right below
revoke execute on function public.sale_contacts_core(uuid) from public, anon, authenticated;
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := sale_contacts_core(p_invoice); b record;
begin
  if r is null or jsonb_typeof(r -> 'pay') is distinct from 'object' then return r; end if;
  if r ->> 'role' is distinct from 'buyer' or r ->> 'status' = 'paid' then return r || '{"pay": null}'::jsonb; end if;
  select case when s.changed_at > i.created_at then (s.changed_at at time zone state_tz(l.state))::date end as day, coalesce(s.put_back_at > i.created_at, false) as back
    into b from invoices i join lots l on l.id = i.lot_id join seller_bank s on s.seller_id = l.seller_id where i.id = p_invoice;
  return jsonb_set(r, '{pay}', (r -> 'pay') || jsonb_build_object('changed_day', b.day, 'put_back', b.back));
end $$;
revoke execute on function public.sale_contacts(uuid) from public, anon;
grant execute on function public.sale_contacts(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Money waits a few days after a change like that
-- ---------------------------------------------------------------------------------------------------------------------

alter table public.balance_withdrawals add column if not exists wait_until timestamptz, add column if not exists wait_why text check (wait_why in ('reset', 'email', 'step', 'locked'));

create or replace function signin.cashout_wait(p_user uuid) returns table (until timestamptz, why text)
language sql stable security definer set search_path = signin, pg_temp as $$
  select a.risky_at + make_interval(hours => (signin.lock_limits()->>'waitHours')::int), a.risky_why from signin.accounts a
   where a.user_id = p_user and a.risky_at > now() - make_interval(hours => (signin.lock_limits()->>'waitHours')::int)
$$;

create or replace function public.withdrawal_waits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select w.until, w.why into new.wait_until, new.wait_why from signin.cashout_wait(new.user_id) w;
  return new;
end $$;
create trigger ab_withdrawals_wait before insert on public.balance_withdrawals
  for each row execute function public.withdrawal_waits();

-- (paid only once it's waited: migration 99's admin_withdrawal(), which this stands in front of)
create or replace function public.withdrawal_waited() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.wait_until > now() then
    raise exception 'withdrawal_waiting:%', to_char(new.wait_until at time zone 'Australia/Brisbane', 'FMHH12:MIam "on" FMDay FMDD FMMonth');
  end if;
  return new;
end $$;
create trigger ab_withdrawals_waited before update of status on public.balance_withdrawals
  for each row when (new.status = 'paid' and old.status = 'requested') execute function public.withdrawal_waited();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The codes we email: each goes with the device that asked for it
-- ---------------------------------------------------------------------------------------------------------------------

-- So somebody typing wrong ones from anywhere else never uses up a member's tries, and somebody else typing your email into the join form can't
-- leave their password waiting for your code. Joining makes no account until its code's typed. An address that has an account is never said to
-- have one on the page: its owner's told by email instead.
alter table signin.challenges add column if not exists email text check (length(email) between 3 and 320);
-- safe: nothing's in this table until the data move, when our own sign-in takes over
create index if not exists challenges_email on signin.challenges (email, purpose) where email is not null and used_at is null;

create or replace function signin.join_ask(p_email text, p_hash text, p_meta jsonb, p_code bytea, p_minutes int, p_device bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_email text := lower(trim(p_email));
begin
  if exists (select 1 from signin.accounts where email = v_email and email_confirmed_at is not null) then return jsonb_build_object('email', v_email, 'taken', true); end if;
  update signin.challenges set used_at = now() where email = v_email and purpose = 'join' and used_at is null and device is not distinct from p_device;
  insert into signin.challenges (purpose, email, code_hash, sends, expires_at, device, hash, state)
  values ('join', v_email, p_code, 1, now() + make_interval(mins => p_minutes), p_device, p_hash, coalesce(p_meta, '{}')::text);
  return jsonb_build_object('email', v_email);
end $$;

-- A new code for a join that's under way on this device: nothing (and nothing said) when there isn't one.
create or replace function signin.join_again(p_email text, p_code bytea, p_minutes int, p_device bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges; v_email text := lower(trim(p_email));
begin
  select * into c from signin.challenges where email = v_email and purpose = 'join' and used_at is null and hash is not null and device is not distinct from p_device
     and created_at > now() - interval '1 day' order by created_at desc limit 1 for update;
  if not found then return '{}'; end if;
  update signin.challenges set used_at = now() where id = c.id;
  insert into signin.challenges (purpose, email, code_hash, sends, expires_at, device, hash, state)
  values ('join', v_email, p_code, 1, now() + make_interval(mins => p_minutes), p_device, c.hash, c.state);
  return jsonb_build_object('email', v_email);
end $$;

-- The join code, typed on the device that asked for it: the account's made, with the password that went with it.
create or replace function signin.join_done(p_email text, p_code bytea, p_max int, p_device bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts; c signin.challenges; v_email text := lower(trim(p_email)); v_id uuid;
begin
  select * into c from signin.challenges where email = v_email and purpose = 'join' and used_at is null and expires_at > now() and device is not distinct from p_device
  order by created_at desc limit 1 for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'badCode'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', 'badCode');
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  select * into a from signin.accounts where email = v_email for update;
  if found and a.email_confirmed_at is not null then return jsonb_build_object('error', 'badCode'); end if;
  if found then
    v_id := a.user_id;
    update signin.accounts set email_confirmed_at = now(), password_hash = c.hash, updated_at = now() where user_id = v_id;
    update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || coalesce(c.state, '{}')::jsonb where id = v_id;
  else
    v_id := gen_random_uuid();
    insert into auth.users (id, email, raw_user_meta_data) values (v_id, v_email, coalesce(c.state, '{}')::jsonb);
    insert into signin.accounts (user_id, email, password_hash, email_confirmed_at) values (v_id, v_email, c.hash, now());
  end if;
  -- (the password goes back as it's kept: it was sealed to their email, and now there's an account to seal it to)
  return jsonb_build_object('user', v_id, 'email', v_email, 'kept', c.hash);
exception when unique_violation then
  return jsonb_build_object('error', 'badCode');
end $$;

-- A forgotten password's code, for the device that asked: nothing when there's no account (and the page says the same either way).
create or replace function signin.reset_ask(p_email text, p_code bytea, p_minutes int, p_device bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts;
begin
  select * into a from signin.accounts where email = lower(trim(p_email)) for update;
  if not found or a.email_confirmed_at is null then return '{}'; end if;
  update signin.challenges set used_at = now() where user_id = a.user_id and purpose = 'reset' and used_at is null and device is not distinct from p_device;
  insert into signin.challenges (user_id, purpose, code_hash, sends, expires_at, device) values (a.user_id, 'reset', p_code, 1, now() + make_interval(mins => p_minutes), p_device);
  return jsonb_build_object('user', a.user_id, 'email', a.email);
end $$;

create or replace function signin.reset_done(p_email text, p_code bytea, p_max int, p_device bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts; c signin.challenges;
begin
  select * into a from signin.accounts where email = lower(trim(p_email));
  if not found then return jsonb_build_object('error', 'badCode'); end if;
  select * into c from signin.challenges where user_id = a.user_id and purpose = 'reset' and used_at is null and expires_at > now() and device is not distinct from p_device
  order by created_at desc limit 1 for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'badCode'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', 'badCode');
  end if;
  update signin.challenges set used_at = now() where user_id = a.user_id and purpose = 'reset' and used_at is null;
  return jsonb_build_object('user', a.user_id, 'email', a.email,
    'factors', coalesce((select jsonb_agg(distinct f.kind) from signin.factors f where f.user_id = a.user_id and f.verified_at is not null), '[]'),
    'recovery', exists (select 1 from signin.recovery_codes r where r.user_id = a.user_id and r.used_at is null),
    'first', a.first_step);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Locked out: a second step that's lost, or an email address that is
-- ---------------------------------------------------------------------------------------------------------------------

-- Nobody on our team can set a password, take a second step off or log in to anybody's account, whoever rings up and however good their
-- story is. A member who's lost every second step asks for them to be taken off, with their password (or a code to their email): it happens
-- a few days later, and not at all if one of them's used meanwhile. One who's lost their email address asks our team, and it takes two of
-- them to start it (migration 182): that happens a few days later too, and not at all if the account's been used meanwhile, since then it
-- wasn't lost. Either way the member's told at once everywhere we can tell them, with a way to say it wasn't them.
create table signin.lifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references signin.accounts (user_id) on delete cascade,
  kind text not null check (kind in ('steps', 'email')),
  email text check (length(email) between 3 and 320),
  asked_at timestamptz not null default now(),
  lifts_at timestamptz not null,
  done_at timestamptz,
  stopped_at timestamptz,
  stopped_why text check (stopped_why in ('used', 'notMe', 'member', 'staff', 'taken')),
  by_staff uuid references public.profiles (id),
  how text check (length(how) <= 300),
  device text check (length(device) <= 80),
  place text check (length(place) <= 40),
  check ((kind = 'email') = (email is not null))
);
alter table signin.lifts enable row level security;
create unique index lifts_open on signin.lifts (user_id) where done_at is null and stopped_at is null;
create index lifts_due on signin.lifts (lifts_at) where done_at is null and stopped_at is null;

-- safe: nothing's in this table until the data move, when our own sign-in takes over
alter table signin.challenges drop constraint if exists challenges_purpose_check;
-- safe: nothing's in this table until the data move, and it takes everything the version before makes
alter table signin.challenges add constraint challenges_purpose_check
  check (purpose in ('join', 'reset', 'login', 'email', 'manage', 'passkey_add', 'passkey_login', 'totp_add', 'fresh', 'lost'));

-- "I can't use any of these", from a login's second step: a code to their email first. Nothing when that step isn't open any more.
create or replace function signin.lost_ask(p_ticket bytea, p_new bytea, p_code bytea, p_minutes int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges;
begin
  select * into c from signin.challenges where ticket_hash = p_ticket and purpose = 'login' and used_at is null and expires_at > now()
    and not ('email' = any (methods));
  if not found then return jsonb_build_object('error', 'checkExpired'); end if;
  update signin.challenges set used_at = now() where user_id = c.user_id and purpose = 'lost' and used_at is null;
  insert into signin.challenges (user_id, purpose, ticket_hash, methods, code_hash, sends, reset, expires_at)
  values (c.user_id, 'lost', p_new, array['email'], p_code, 1, c.reset, now() + make_interval(mins => p_minutes));
  return jsonb_build_object('user', c.user_id, 'email', (select a.email from signin.accounts a where a.user_id = c.user_id));
end $$;

-- The code's typed: they come off in a few days (longer for somebody who came by a forgotten password: all they've shown is the email).
create or replace function signin.lost_start(p_ticket bytea, p_code bytea, p_max int, p_device text, p_place text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges; v_at timestamptz; l jsonb := signin.lock_limits();
begin
  select * into c from signin.challenges where ticket_hash = p_ticket and purpose = 'lost' and used_at is null and expires_at > now() for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'checkExpired'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', case when c.attempts + 1 >= p_max then 'checkExpired' else 'checkWrong' end);
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  v_at := now() + make_interval(hours => (l->>(case when c.reset then 'lostResetHours' else 'lostHours' end))::int);
  -- (asked for already: it's the one that's under way, at its own time)
  insert into signin.lifts (user_id, kind, lifts_at, device, place) values (c.user_id, 'steps', v_at, left(p_device, 80), left(p_place, 40))
  on conflict (user_id) where done_at is null and stopped_at is null do nothing;
  return (select jsonb_build_object('user', c.user_id, 'email', a.email, 'at', x.lifts_at, 'kind', x.kind, 'new', x.asked_at = now())
    from signin.lifts x join signin.accounts a on a.user_id = x.user_id where x.user_id = c.user_id and x.done_at is null and x.stopped_at is null);
end $$;

-- Our team's half (migration 182 has who may ask, and who has to say yes): the address somebody who's lost theirs will have instead.
create or replace function signin.email_lost(p_user uuid, p_email text, p_staff uuid, p_how text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_email text := lower(trim(p_email)); a signin.accounts; v_at timestamptz;
begin
  select * into a from signin.accounts where user_id = p_user for update;
  if not found or a.email_confirmed_at is null then return jsonb_build_object('error', 'noAccount'); end if;
  if v_email = a.email then return jsonb_build_object('error', 'sameEmail'); end if;
  if exists (select 1 from signin.accounts where email = v_email) then return jsonb_build_object('error', 'emailTaken'); end if;
  if exists (select 1 from signin.lifts where user_id = p_user and done_at is null and stopped_at is null) then return jsonb_build_object('error', 'underWay'); end if;
  insert into signin.lifts (user_id, kind, email, lifts_at, by_staff, how)
  values (p_user, 'email', v_email, now() + make_interval(hours => (signin.lock_limits()->>'lostHours')::int), p_staff, left(p_how, 300)) returning lifts_at into v_at;
  return jsonb_build_object('email', a.email, 'to', v_email, 'at', v_at);
end $$;

create or replace function signin.lift_stop(p_user uuid, p_why text) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  update signin.lifts set stopped_at = now(), stopped_why = p_why where user_id = p_user and done_at is null and stopped_at is null;
  return found;
end $$;

create or replace function signin.lift_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('kind', kind, 'email', email, 'asked', asked_at, 'at', lifts_at, 'device', device, 'place', place, 'staff', by_staff is not null, 'how', how)
  from signin.lifts where user_id = p_user and done_at is null and stopped_at is null
$$;

-- What's due (the clock's, each minute): done, or stopped because the account's been used since. Each comes back for the member to be told.
create or replace function signin.lifts_due(p_limit int) returns jsonb
language plpgsql security definer set search_path = signin, public, pg_temp as $$
declare x signin.lifts; a signin.accounts; v_out jsonb := '[]';
begin
  for x in select * from signin.lifts where done_at is null and stopped_at is null and lifts_at <= now() order by lifts_at limit p_limit for update skip locked loop
    select * into a from signin.accounts where user_id = x.user_id for update;
    if x.kind = 'email' and exists (select 1 from signin.sessions s where s.user_id = x.user_id and s.refreshed_at > x.asked_at) then
      update signin.lifts set stopped_at = now(), stopped_why = 'used' where id = x.id;
      v_out := v_out || jsonb_build_object('user', x.user_id, 'kind', x.kind, 'email', a.email, 'stopped', 'used');
      continue;
    end if;
    if x.kind = 'email' and exists (select 1 from signin.accounts where email = x.email and user_id <> x.user_id) then
      update signin.lifts set stopped_at = now(), stopped_why = 'taken' where id = x.id;
      v_out := v_out || jsonb_build_object('user', x.user_id, 'kind', x.kind, 'email', a.email, 'stopped', 'taken');
      continue;
    end if;
    update signin.lifts set done_at = now() where id = x.id;
    if x.kind = 'steps' then
      delete from signin.factors where user_id = x.user_id;
      delete from signin.recovery_codes where user_id = x.user_id;
      update signin.accounts set first_step = null, risky_at = now(), risky_why = 'step', updated_at = now() where user_id = x.user_id;
      insert into signin.changes (user_id, kind, what) values (x.user_id, 'lost_steps', '');
      v_out := v_out || jsonb_build_object('user', x.user_id, 'kind', x.kind, 'email', a.email);
    else
      -- theirs now, but shut: it opens with a code to this address and a new password, and their second step if they have one
      update signin.accounts set email = x.email, stamp = gen_random_uuid(), locked_at = now(), locked_why = 'moved', risky_at = now(), risky_why = 'email', updated_at = now() where user_id = x.user_id;
      update auth.users set email = x.email where id = x.user_id;
      update public.profiles set email = x.email where id = x.user_id;
      update signin.sessions set ended_at = now(), ended_why = 'moved' where user_id = x.user_id and ended_at is null;
      delete from signin.devices where user_id = x.user_id;
      update signin.challenges set used_at = now() where user_id = x.user_id and used_at is null;
      insert into signin.changes (user_id, kind, what, facts) values (x.user_id, 'email', x.email, jsonb_build_object('old', a.email, 'new', x.email, 'staff', true));
      v_out := v_out || jsonb_build_object('user', x.user_id, 'kind', x.kind, 'email', x.email, 'was', a.email);
    end if;
  end loop;
  return v_out;
end $$;

-- One of their second steps used: they haven't lost them. (A recovery code is one of them too.)
create or replace function signin.not_lost() returns trigger
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  update signin.lifts set stopped_at = now(), stopped_why = 'used' where user_id = new.user_id and kind = 'steps' and done_at is null and stopped_at is null;
  return new;
end $$;
create trigger zz_factor_used after update of last_used_at on signin.factors
  for each row when (new.last_used_at is distinct from old.last_used_at and new.last_used_at is not null) execute function signin.not_lost();
create trigger zz_recovery_used after update of used_at on signin.recovery_codes
  for each row when (new.used_at is not null and old.used_at is null) execute function signin.not_lost();

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Tidied up each hour with the rest
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function signin.prune_locks() returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_guesses int; v_changes int;
begin
  delete from signin.guesses where since < now() - interval '8 days' and coalesce(shut_until, '-infinity') < now() - interval '8 days';
  get diagnostics v_guesses = row_count;
  delete from signin.guess_minutes where at < now() - interval '30 days';
  delete from signin.puzzles where until < now();
  delete from signin.changes where at < now() - interval '12 months';
  get diagnostics v_changes = row_count;
  -- what it was before is only kept while it can be put back
  update signin.changes set facts = '{}' where facts <> '{}' and at < now() - make_interval(days => (signin.lock_limits()->>'notMeDays')::int + 1);
  delete from public.seller_bank_was where at < now() - make_interval(days => (signin.lock_limits()->>'notMeDays')::int + 1);
  delete from signin.lifts where coalesce(done_at, stopped_at) < now() - interval '12 months';
  return jsonb_build_object('guesses', v_guesses, 'changes', v_changes);
end $$;

-- safe: nobody but the API has ever had any of this (migration 70): it's said again for what's new above
revoke all on all tables in schema signin from public, anon, authenticated;
-- safe: nobody but the API has ever had any of this (migration 70): it's said again for what's new above
revoke all on all functions in schema signin from public, anon, authenticated;
grant execute on all functions in schema signin to service_role;
revoke execute on function public.seller_bank_moves(), public.seller_bank_moved(), public.seller_bank_back(uuid, timestamptz), public.same_bank(public.seller_bank, public.seller_bank), public.only_sealing() from public, anon, authenticated;
grant execute on function public.seller_bank_back(uuid, timestamptz), public.same_bank(public.seller_bank, public.seller_bank), public.only_sealing() to service_role;
revoke execute on function public.withdrawal_waits() from public, anon, authenticated;
revoke execute on function public.withdrawal_waited() from public, anon, authenticated;
