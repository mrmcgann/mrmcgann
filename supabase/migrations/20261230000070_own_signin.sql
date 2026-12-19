-- 070: our own sign-in, the way Trade Me runs its own (Rory's decision, 20 December 2026).
--
-- Passwords, the second steps a member can add (a passkey, an authenticator app, a text code, recovery codes), the
-- codes we email (joining, a forgotten password, checking a new device, a new email, changing how they log in), the
-- devices a member has checked, and each session with its refresh tokens. The API's sign-in service
-- (api/src/Tyrebiter.Api/Services/OwnSignIn.cs) is the only caller: no member or visitor can read or run any of it.
-- Supabase Auth stays in charge until the data move (docs/rebuild-plan.md, phase 4; docs/ecosystem-plan.md, stage 1),
-- when signin.move_from_supabase() copies every account across; this sits unused till then.
--
-- Codes and tokens are never stored as they are: a code we email is kept as an HMAC (keyed with Auth:FactorKey), a
-- refresh token, recovery code or device key as its hash, an authenticator app's key sealed (AES-GCM). Passwords are
-- bcrypt, as Supabase's are, so members keep theirs when they move across.

create schema if not exists signin;
revoke all on schema signin from public;
grant usage on schema signin to service_role;
alter default privileges in schema signin revoke execute on functions from public;

-- One row a member: auth.users keeps who they are (and makes their profile), this how they log in.
create table signin.accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (email = lower(email) and length(email) between 3 and 320),
  password_hash text check (password_hash ~ '^\$2[aby]\$\d\d\$'),
  email_confirmed_at timestamptz,
  failed_count int not null default 0 check (failed_count >= 0),
  locked_until timestamptz,
  stamp uuid not null default gen_random_uuid(), -- a new password changes it, and every other session ends
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index accounts_email on signin.accounts (email);

-- A device a member has checked (an emailed code, or a second step, passed on it): no code there next time.
create table signin.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references signin.accounts (user_id) on delete cascade,
  key_hash bytea not null check (length(key_hash) = 32),
  name text not null default '' check (length(name) <= 80),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, key_hash)
);

-- The second steps a member has added.
create table signin.factors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references signin.accounts (user_id) on delete cascade,
  kind text not null check (kind in ('passkey', 'totp', 'sms')),
  name text not null default '' check (length(name) <= 60),
  secret bytea,           -- an authenticator app's key, sealed
  last_step bigint,       -- the last authenticator code used (30-second steps): a code works once
  phone text,             -- a text code's mobile: the member's checked mobile
  credential_id bytea,    -- a passkey's id
  passkey jsonb,          -- the rest of the passkey as .NET keeps it (public key, sign count, transports, flags)
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  check ((kind = 'totp') = (secret is not null)),
  check ((kind = 'sms') = (phone is not null)),
  check ((kind = 'passkey') = (credential_id is not null and passkey is not null))
);
create index factors_user on signin.factors (user_id);
create unique index factors_credential on signin.factors (credential_id) where credential_id is not null;
create unique index factors_one_app on signin.factors (user_id) where kind = 'totp' and verified_at is not null;
create unique index factors_one_phone on signin.factors (user_id) where kind = 'sms';

create table signin.recovery_codes (
  user_id uuid not null references signin.accounts (user_id) on delete cascade,
  code_hash bytea not null check (length(code_hash) = 32),
  used_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, code_hash)
);

-- Something waiting to be finished: a code we emailed, a login's second step (held by its ticket), a passkey being
-- added or used. Each is used once, and wrong tries are counted.
create table signin.challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references signin.accounts (user_id) on delete cascade,
  purpose text not null check (purpose in ('join', 'reset', 'login', 'email', 'manage', 'passkey_add', 'passkey_login', 'totp_add')),
  ticket_hash bytea unique check (ticket_hash is null or length(ticket_hash) = 32),
  code_hash bytea check (code_hash is null or length(code_hash) = 32),
  state text check (state is null or length(state) <= 8000),
  methods text[] not null default '{}',
  reset boolean not null default false,
  attempts int not null default 0,
  sends int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index challenges_open on signin.challenges (user_id, purpose) where used_at is null;
create index challenges_expires on signin.challenges (expires_at);

create table signin.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references signin.accounts (user_id) on delete cascade,
  device_id uuid references signin.devices (id) on delete set null,
  aal text not null check (aal in ('aal1', 'aal2')),
  amr jsonb not null default '[]',
  stamp uuid not null,
  manage_until timestamptz,
  created_at timestamptz not null default now(),
  refreshed_at timestamptz not null default now(),
  ends_at timestamptz not null,
  ended_at timestamptz,
  ended_why text
);
create index sessions_user on signin.sessions (user_id) where ended_at is null;

create table signin.refresh_tokens (
  token_hash bytea primary key check (length(token_hash) = 32),
  session_id uuid not null references signin.sessions (id) on delete cascade,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index refresh_tokens_session on signin.refresh_tokens (session_id);

alter table signin.accounts enable row level security;
alter table signin.devices enable row level security;
alter table signin.factors enable row level security;
alter table signin.recovery_codes enable row level security;
alter table signin.challenges enable row level security;
alter table signin.sessions enable row level security;
alter table signin.refresh_tokens enable row level security;
revoke all on all tables in schema signin from public, anon, authenticated;

-- ===== Logging in =====

-- What logging in needs to know about an email: the password's hash and which second steps it has.
create or replace function signin.account_for_login(p_email text) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('user', a.user_id, 'email', a.email, 'hash', a.password_hash,
    'confirmed', a.email_confirmed_at is not null, 'locked', coalesce(a.locked_until > now(), false),
    'factors', coalesce((select jsonb_agg(distinct f.kind) from signin.factors f where f.user_id = a.user_id and f.verified_at is not null), '[]'),
    'recovery', exists (select 1 from signin.recovery_codes r where r.user_id = a.user_id and r.used_at is null),
    'admin', exists (select 1 from public.profiles p where p.id = a.user_id and p.role = 'admin'))
  from signin.accounts a where a.email = lower(trim(p_email))
$$;

-- A wrong password counts; p_max of them in a row locks logging in for p_minutes (a right one clears the count).
create or replace function signin.password_tried(p_user uuid, p_ok boolean, p_max int, p_minutes int) returns void
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  if p_ok then
    update signin.accounts set failed_count = 0, locked_until = null where user_id = p_user and (failed_count > 0 or locked_until is not null);
  else
    update signin.accounts set
      failed_count = case when failed_count + 1 >= p_max then 0 else failed_count + 1 end,
      locked_until = case when failed_count + 1 >= p_max then now() + make_interval(mins => p_minutes) else locked_until end
    where user_id = p_user;
  end if;
end $$;

-- Is this a device the member has checked before (seen in the last p_days)?
create or replace function signin.device_known(p_user uuid, p_device bytea, p_days int) returns boolean
language sql stable security definer set search_path = signin, pg_temp as $$
  select exists (select 1 from signin.devices d where d.user_id = p_user and d.key_hash = p_device
    and d.last_seen_at > now() - make_interval(days => p_days))
$$;

-- The second step a login needs, held by its ticket (and the code we emailed, when that's the step).
create or replace function signin.start_check(p_user uuid, p_ticket bytea, p_methods text[], p_code bytea, p_reset boolean, p_minutes int) returns void
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  update signin.challenges set used_at = now() where user_id = p_user and purpose = 'login' and used_at is null and created_at < now() - interval '1 hour';
  insert into signin.challenges (user_id, purpose, ticket_hash, methods, code_hash, reset, sends, expires_at)
  values (p_user, 'login', p_ticket, p_methods, p_code, coalesce(p_reset, false), case when p_code is null then 0 else 1 end, now() + make_interval(mins => p_minutes));
end $$;

-- An open login's second step: who it is, the steps on offer, a passkey's state.
create or replace function signin.check_ticket(p_ticket bytea) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('id', c.id, 'user', c.user_id, 'email', a.email, 'methods', to_jsonb(c.methods), 'attempts', c.attempts,
    'sends', c.sends, 'reset', c.reset, 'state', c.state)
  from signin.challenges c join signin.accounts a on a.user_id = c.user_id
  where c.ticket_hash = p_ticket and c.purpose = 'login' and c.used_at is null and c.expires_at > now()
$$;

-- A new emailed code (at most p_max_sends on one ticket), or a passkey's state, for an open login.
create or replace function signin.check_send(p_ticket bytea, p_code bytea, p_state text, p_max_sends int) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid;
begin
  update signin.challenges set code_hash = coalesce(p_code, code_hash), state = coalesce(p_state, state),
    sends = sends + case when p_code is null then 0 else 1 end
  where ticket_hash = p_ticket and purpose = 'login' and used_at is null and expires_at > now()
    and (p_code is null or sends < p_max_sends)
  returning id into v_id;
  return v_id is not null;
end $$;

-- A login's second step tried: the emailed code and a recovery code are checked here; an app's code, a text code or a
-- passkey by the API (p_ok). Right: the ticket is used up and the member is named. Wrong: counted, p_max in all.
create or replace function signin.check_try(p_ticket bytea, p_method text, p_code bytea, p_ok boolean, p_max int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges; v_ok boolean;
begin
  select * into c from signin.challenges where ticket_hash = p_ticket and purpose = 'login' and used_at is null and expires_at > now() for update;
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
  return jsonb_build_object('user', c.user_id, 'email', (select a.email from signin.accounts a where a.user_id = c.user_id), 'reset', c.reset,
    'recoveryLeft', (select count(*) from signin.recovery_codes r where r.user_id = c.user_id and r.used_at is null));
end $$;

-- ===== Sessions =====

-- Signed in: a session and its first refresh token; the device remembered when p_trust (it passed a check).
create or replace function signin.start_session(p_user uuid, p_aal text, p_amr jsonb, p_device bytea, p_device_name text, p_trust boolean, p_refresh bytea, p_days int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts; v_device uuid; v_session uuid;
begin
  select * into a from signin.accounts where user_id = p_user;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  if p_device is not null and p_trust then
    insert into signin.devices (user_id, key_hash, name) values (p_user, p_device, left(coalesce(p_device_name, ''), 80))
    on conflict (user_id, key_hash) do update set last_seen_at = now(), name = excluded.name
    returning id into v_device;
  elsif p_device is not null then
    update signin.devices set last_seen_at = now() where user_id = p_user and key_hash = p_device returning id into v_device;
  end if;
  insert into signin.sessions (user_id, device_id, aal, amr, stamp, ends_at)
  values (p_user, v_device, p_aal, coalesce(p_amr, '[]'), a.stamp, now() + make_interval(days => p_days))
  returning id into v_session;
  insert into signin.refresh_tokens (token_hash, session_id) values (p_refresh, v_session);
  update auth.users set last_sign_in_at = now() where id = p_user;
  return jsonb_build_object('session', v_session, 'user', p_user, 'email', a.email, 'aal', p_aal, 'amr', coalesce(p_amr, '[]'));
end $$;

-- Staying signed in: the refresh token traded for a new one. One used again after p_grace seconds means someone else
-- has a copy, so the session ends for both; a session ends too when the password changed or its year is up.
create or replace function signin.refresh(p_old bytea, p_new bytea, p_grace int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare t signin.refresh_tokens; s signin.sessions; a signin.accounts;
begin
  select * into t from signin.refresh_tokens where token_hash = p_old for update;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  select * into s from signin.sessions where id = t.session_id for update;
  select * into a from signin.accounts where user_id = s.user_id;
  if s.ended_at is not null or s.ends_at <= now() or a.stamp <> s.stamp then return jsonb_build_object('error', 'signInAgain'); end if;
  if t.used_at is not null and t.used_at < now() - make_interval(secs => p_grace) then
    update signin.sessions set ended_at = now(), ended_why = 'reused' where id = s.id;
    return jsonb_build_object('error', 'signInAgain');
  end if;
  update signin.refresh_tokens set used_at = coalesce(used_at, now()) where token_hash = p_old;
  insert into signin.refresh_tokens (token_hash, session_id) values (p_new, s.id);
  update signin.sessions set refreshed_at = now() where id = s.id;
  return jsonb_build_object('session', s.id, 'user', s.user_id, 'email', a.email, 'aal', s.aal, 'amr', s.amr);
end $$;

-- A session that's still going: how it was signed in, and whether its member may change how they log in now.
create or replace function signin.session_state(p_session uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('aal', s.aal, 'amr', s.amr, 'email', a.email, 'manage', coalesce(s.manage_until > now(), false),
    'admin', exists (select 1 from public.profiles p where p.id = s.user_id and p.role = 'admin'))
  from signin.sessions s join signin.accounts a on a.user_id = s.user_id
  where s.id = p_session and s.user_id = p_user and s.ended_at is null and s.ends_at > now() and a.stamp = s.stamp
$$;

create or replace function signin.end_session(p_session uuid, p_user uuid, p_why text) returns void
language sql security definer set search_path = signin, pg_temp as $$
  update signin.sessions set ended_at = now(), ended_why = left(p_why, 40) where id = p_session and user_id = p_user and ended_at is null
$$;

-- The session passed a second step while signed in (an admin's authenticator app): aal2 from now, on a new refresh
-- token (the old ones retire).
create or replace function signin.raise_session(p_session uuid, p_user uuid, p_method text, p_refresh bytea) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare s signin.sessions; v_email text;
begin
  update signin.sessions set aal = 'aal2',
    amr = amr || jsonb_build_array(jsonb_build_object('method', p_method, 'timestamp', extract(epoch from now())::bigint))
  where id = p_session and user_id = p_user and ended_at is null and ends_at > now()
  returning * into s;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  update signin.refresh_tokens set used_at = coalesce(used_at, now()) where session_id = p_session;
  insert into signin.refresh_tokens (token_hash, session_id) values (p_refresh, p_session);
  select email into v_email from signin.accounts where user_id = p_user;
  return jsonb_build_object('session', s.id, 'user', p_user, 'email', v_email, 'aal', s.aal, 'amr', s.amr);
end $$;

-- ===== Codes we email =====

-- Joining: a new account (its profile made by auth.users' own trigger) and the code that confirms its email. An
-- address that isn't confirmed yet takes the new password and a new code; a confirmed one is taken.
create or replace function signin.join(p_email text, p_hash text, p_meta jsonb, p_code bytea, p_minutes int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts; v_id uuid; v_email text := lower(trim(p_email));
begin
  select * into a from signin.accounts where email = v_email for update;
  if found and a.email_confirmed_at is not null then return jsonb_build_object('error', 'emailTaken'); end if;
  if found then
    v_id := a.user_id;
    update signin.accounts set password_hash = p_hash, updated_at = now() where user_id = v_id;
    update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || coalesce(p_meta, '{}') where id = v_id;
  else
    v_id := gen_random_uuid();
    insert into auth.users (id, email, raw_user_meta_data) values (v_id, v_email, coalesce(p_meta, '{}'));
    insert into signin.accounts (user_id, email, password_hash) values (v_id, v_email, p_hash);
  end if;
  update signin.challenges set used_at = now() where user_id = v_id and purpose = 'join' and used_at is null;
  insert into signin.challenges (user_id, purpose, code_hash, sends, expires_at) values (v_id, 'join', p_code, 1, now() + make_interval(mins => p_minutes));
  return jsonb_build_object('user', v_id, 'email', v_email);
exception when unique_violation then
  return jsonb_build_object('error', 'emailTaken');
end $$;

-- A new code (joining, or a forgotten password), the last one retired: nothing (and nothing said) when there's no
-- such account, or the account is confirmed already (joining).
create or replace function signin.new_code(p_email text, p_purpose text, p_code bytea, p_minutes int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts;
begin
  if p_purpose not in ('join', 'reset') then raise exception 'signin_purpose'; end if;
  select * into a from signin.accounts where email = lower(trim(p_email)) for update;
  if not found or (p_purpose = 'join' and a.email_confirmed_at is not null) then return '{}'; end if;
  update signin.challenges set used_at = now() where user_id = a.user_id and purpose = p_purpose and used_at is null;
  insert into signin.challenges (user_id, purpose, code_hash, sends, expires_at) values (a.user_id, p_purpose, p_code, 1, now() + make_interval(mins => p_minutes));
  return jsonb_build_object('user', a.user_id, 'email', a.email);
end $$;

-- The code we emailed, entered: used once, p_max wrong tries. Joining confirms the email; so does a reset (the code
-- went to it). The account's second steps come back, so a reset still asks for one.
create or replace function signin.use_code(p_email text, p_purpose text, p_code bytea, p_max int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts; c signin.challenges;
begin
  if p_purpose not in ('join', 'reset') then raise exception 'signin_purpose'; end if;
  select * into a from signin.accounts where email = lower(trim(p_email));
  if not found then return jsonb_build_object('error', 'badCode'); end if;
  select * into c from signin.challenges where user_id = a.user_id and purpose = p_purpose and used_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'badCode'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', 'badCode');
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  update signin.accounts set email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where user_id = a.user_id;
  return jsonb_build_object('user', a.user_id, 'email', a.email,
    'factors', coalesce((select jsonb_agg(distinct f.kind) from signin.factors f where f.user_id = a.user_id and f.verified_at is not null), '[]'),
    'recovery', exists (select 1 from signin.recovery_codes r where r.user_id = a.user_id and r.used_at is null));
end $$;

-- A new password: the account's stamp changes, so every other session ends (the one changing it carries on).
create or replace function signin.set_password(p_user uuid, p_hash text, p_keep uuid) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_stamp uuid := gen_random_uuid(); v_email text;
begin
  update signin.accounts set password_hash = p_hash, stamp = v_stamp, failed_count = 0, locked_until = null, updated_at = now()
  where user_id = p_user returning email into v_email;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  update signin.sessions set stamp = v_stamp where id = p_keep and user_id = p_user;
  update signin.sessions set ended_at = now(), ended_why = 'password' where user_id = p_user and id is distinct from p_keep and ended_at is null;
  return jsonb_build_object('email', v_email);
end $$;

-- The hash to check a new password against (the same one again is refused).
create or replace function signin.password_hash(p_user uuid) returns text
language sql stable security definer set search_path = signin, pg_temp as $$
  select password_hash from signin.accounts where user_id = p_user
$$;

-- A new email: a code to it first. Taken by another account: said so.
create or replace function signin.email_start(p_user uuid, p_email text, p_code bytea, p_minutes int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_email text := lower(trim(p_email)); v_old text;
begin
  select email into v_old from signin.accounts where user_id = p_user;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  if exists (select 1 from signin.accounts where email = v_email and user_id <> p_user) then return jsonb_build_object('error', 'emailTaken'); end if;
  update signin.challenges set used_at = now() where user_id = p_user and purpose = 'email' and used_at is null;
  insert into signin.challenges (user_id, purpose, code_hash, state, sends, expires_at)
  values (p_user, 'email', p_code, v_email, 1, now() + make_interval(mins => p_minutes));
  return jsonb_build_object('email', v_email, 'old', v_old);
end $$;

-- The new email's code: the account, its sign-in and its profile all move to it.
create or replace function signin.email_confirm(p_user uuid, p_code bytea, p_max int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges; v_old text;
begin
  select * into c from signin.challenges where user_id = p_user and purpose = 'email' and used_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'badCode'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', 'badCode');
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  select email into v_old from signin.accounts where user_id = p_user;
  update signin.accounts set email = c.state, email_confirmed_at = now(), updated_at = now() where user_id = p_user;
  update auth.users set email = c.state where id = p_user;
  update public.profiles set email = c.state where id = p_user;
  return jsonb_build_object('email', c.state, 'old', v_old);
exception when unique_violation then
  return jsonb_build_object('error', 'emailTaken');
end $$;

-- Changing how they log in needs a code we email first (as Trade Me asks): sent, then entered for p_window minutes.
create or replace function signin.manage_code(p_user uuid, p_code bytea, p_minutes int) returns text
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_email text;
begin
  select email into v_email from signin.accounts where user_id = p_user;
  if not found then return null; end if;
  update signin.challenges set used_at = now() where user_id = p_user and purpose = 'manage' and used_at is null;
  insert into signin.challenges (user_id, purpose, code_hash, sends, expires_at) values (p_user, 'manage', p_code, 1, now() + make_interval(mins => p_minutes));
  return v_email;
end $$;

create or replace function signin.manage_confirm(p_session uuid, p_user uuid, p_code bytea, p_max int, p_window int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare c signin.challenges;
begin
  select * into c from signin.challenges where user_id = p_user and purpose = 'manage' and used_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'badCode'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', 'badCode');
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  update signin.sessions set manage_until = now() + make_interval(mins => p_window) where id = p_session and user_id = p_user and ended_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- ===== Second steps =====

create or replace function signin.factors_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object(
    'factors', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'name', f.name, 'verified', f.verified_at is not null,
      'created', f.created_at, 'used', f.last_used_at, 'phone', f.phone) order by f.created_at) from signin.factors f where f.user_id = p_user), '[]'),
    'recoveryLeft', (select count(*) from signin.recovery_codes r where r.user_id = p_user and r.used_at is null),
    'admin', exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin'))
$$;

-- An authenticator app being added: its key (sealed), unverified until its first code. One app at a time.
create or replace function signin.totp_add(p_user uuid, p_secret bytea, p_name text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid;
begin
  if exists (select 1 from signin.factors where user_id = p_user and kind = 'totp' and verified_at is not null) then
    return jsonb_build_object('error', 'totpHave');
  end if;
  delete from signin.factors where user_id = p_user and kind = 'totp' and verified_at is null;
  insert into signin.factors (user_id, kind, name, secret) values (p_user, 'totp', left(coalesce(p_name, ''), 60), p_secret) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- The authenticator apps a check can use (their sealed keys): the one named, or every verified one.
create or replace function signin.totp_keys(p_user uuid, p_factor uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'secret', encode(f.secret, 'base64'), 'last', f.last_step, 'verified', f.verified_at is not null)), '[]')
  from signin.factors f where f.user_id = p_user and f.kind = 'totp' and (f.id = p_factor or (p_factor is null and f.verified_at is not null))
$$;

-- An authenticator code used: never again (its step, or an earlier one), and the app verified by its first.
create or replace function signin.totp_used(p_user uuid, p_factor uuid, p_step bigint) returns boolean
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  update signin.factors set last_step = p_step, last_used_at = now(), verified_at = coalesce(verified_at, now())
  where id = p_factor and user_id = p_user and kind = 'totp' and (last_step is null or last_step < p_step);
  return found;
end $$;

-- A mobile for text codes: the member's own checked mobile, the code already passed by Twilio Verify.
create or replace function signin.sms_add(p_user uuid, p_phone text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid;
begin
  insert into signin.factors (user_id, kind, name, phone, verified_at) values (p_user, 'sms', 'Text message', p_phone, now())
  on conflict (user_id) where kind = 'sms' do update set phone = excluded.phone, verified_at = now()
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function signin.sms_phone(p_user uuid) returns text
language sql stable security definer set search_path = signin, pg_temp as $$
  select phone from signin.factors where user_id = p_user and kind = 'sms' and verified_at is not null
$$;

create or replace function signin.factor_used(p_user uuid, p_kind text) returns void
language sql security definer set search_path = signin, pg_temp as $$
  update signin.factors set last_used_at = now() where user_id = p_user and kind = p_kind and verified_at is not null
$$;

-- A second step removed. An admin keeps an authenticator app or a passkey (staff tools need one); the recovery codes
-- go with the last step.
create or replace function signin.factor_remove(p_user uuid, p_factor uuid) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_kind text; v_left int;
begin
  select kind into v_kind from signin.factors where id = p_factor and user_id = p_user for update;
  if not found then return jsonb_build_object('error', 'factorGone'); end if;
  if v_kind in ('totp', 'passkey') and exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin')
     and not exists (select 1 from signin.factors f where f.user_id = p_user and f.id <> p_factor and f.kind in ('totp', 'passkey') and f.verified_at is not null) then
    return jsonb_build_object('error', 'adminNeedsStep');
  end if;
  delete from signin.factors where id = p_factor;
  select count(*) into v_left from signin.factors where user_id = p_user and verified_at is not null;
  if v_left = 0 then delete from signin.recovery_codes where user_id = p_user; end if;
  return jsonb_build_object('kind', v_kind, 'left', v_left);
end $$;

-- Recovery codes: a new set replaces the old (each kept as its hash).
create or replace function signin.recovery_new(p_user uuid, p_codes bytea[]) returns void
language sql security definer set search_path = signin, pg_temp as $$
  delete from signin.recovery_codes where user_id = p_user;
  insert into signin.recovery_codes (user_id, code_hash) select p_user, c from unnest(p_codes) c on conflict do nothing;
$$;

-- Passkeys: saved once checked, found by their id, listed for a login, their sign count kept up to date.
create or replace function signin.passkey_save(p_user uuid, p_credential bytea, p_info jsonb, p_name text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid;
begin
  if exists (select 1 from signin.factors where credential_id = p_credential and user_id <> p_user) then return jsonb_build_object('error', 'passkeyTaken'); end if;
  insert into signin.factors (user_id, kind, name, credential_id, passkey, verified_at)
  values (p_user, 'passkey', left(coalesce(p_name, ''), 60), p_credential, p_info, now())
  on conflict (credential_id) where credential_id is not null do update set passkey = excluded.passkey, name = excluded.name
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function signin.passkey_find(p_credential bytea) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('id', f.id, 'user', f.user_id, 'name', f.name, 'info', f.passkey, 'email', a.email)
  from signin.factors f join signin.accounts a on a.user_id = f.user_id
  where f.credential_id = p_credential and f.kind = 'passkey'
$$;

create or replace function signin.passkeys_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'info', f.passkey) order by f.created_at), '[]')
  from signin.factors f where f.user_id = p_user and f.kind = 'passkey'
$$;

create or replace function signin.passkey_used(p_user uuid, p_credential bytea, p_info jsonb) returns void
language sql security definer set search_path = signin, pg_temp as $$
  update signin.factors set passkey = p_info, last_used_at = now() where user_id = p_user and credential_id = p_credential and kind = 'passkey'
$$;

-- A passkey being added, or used to log in without a password: its state, held by a ticket.
create or replace function signin.ceremony_start(p_user uuid, p_purpose text, p_ticket bytea, p_state text, p_minutes int) returns void
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  if p_purpose not in ('passkey_add', 'passkey_login') then raise exception 'signin_purpose'; end if;
  insert into signin.challenges (user_id, purpose, ticket_hash, state, expires_at) values (p_user, p_purpose, p_ticket, p_state, now() + make_interval(mins => p_minutes));
end $$;

create or replace function signin.ceremony_take(p_ticket bytea, p_purpose text, p_user uuid) returns text
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_state text;
begin
  update signin.challenges set used_at = now()
  where ticket_hash = p_ticket and purpose = p_purpose and used_at is null and expires_at > now() and user_id is not distinct from p_user
  returning state into v_state;
  return v_state;
end $$;

-- ===== Leaving, and tidying =====

-- An account deleted: its sign-in goes (everything here, by cascade) and its email is freed, while auth.users keeps
-- its id so sale records stay linked, as Supabase's soft delete did.
create or replace function signin.delete_user(p_user uuid) returns void
language sql security definer set search_path = signin, pg_temp as $$
  delete from signin.accounts where user_id = p_user;
  update auth.users set email = null, raw_user_meta_data = '{}'::jsonb where id = p_user;
$$;

-- Who a passkey's member is, by id (the passkey kit asks).
create or replace function signin.account_email(p_user uuid) returns text
language sql stable security definer set search_path = signin, pg_temp as $$
  select email from signin.accounts where user_id = p_user
$$;

-- The data move (docs/rebuild-plan.md, phase 4): every Supabase sign-in copied across as it is, once (running it again
-- copies only accounts made since). Supabase's passwords are bcrypt too, so nobody chooses a new one; an account
-- without a password (none was ever set) resets it by email. Deleted accounts stay behind. How many were copied.
create or replace function signin.move_from_supabase() returns int
language plpgsql security definer set search_path = signin, pg_temp as $$
declare n int;
begin
  insert into signin.accounts (user_id, email, password_hash, email_confirmed_at)
  select u.id, lower(u.email), case when u.encrypted_password ~ '^\$2[aby]\$\d\d\$' then u.encrypted_password end, u.email_confirmed_at
  from auth.users u
  where u.email is not null and u.deleted_at is null
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Nightly: what's finished with goes (codes a day after they ran out, ended sessions after 30 days, devices unseen
-- for 400 days).
create or replace function signin.prune() returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_codes int; v_sessions int; v_devices int;
begin
  delete from signin.challenges where expires_at < now() - interval '1 day' or used_at < now() - interval '1 day';
  get diagnostics v_codes = row_count;
  delete from signin.sessions where ended_at < now() - interval '30 days' or ends_at < now() - interval '30 days';
  get diagnostics v_sessions = row_count;
  delete from signin.refresh_tokens t using signin.sessions s where s.id = t.session_id and (s.ended_at is not null or t.used_at < now() - interval '2 days');
  delete from signin.devices where last_seen_at < now() - interval '400 days';
  get diagnostics v_devices = row_count;
  return jsonb_build_object('codes', v_codes, 'sessions', v_sessions, 'devices', v_devices);
end $$;

revoke all on all functions in schema signin from public, anon, authenticated;
grant execute on all functions in schema signin to service_role;
