-- The outside watcher (migration 102; register section 57; docs/ecosystem-plan.md, stage 4)
--
-- Rory (22 December 2026, "Okay next" after the status page kept apart from the site): something outside Google Cloud
-- texts whoever's on call when the whole site goes down. Site health runs inside the site, so when it can't be reached,
-- its database isn't answering, or its checks have stopped running, nothing inside it can text anyone (migration 101's
-- paging needs the database and the clock). GitHub checks the site every 5 minutes from outside, the way members reach
-- it (scripts/watch.mjs, .github/workflows/watch.yml), the way Upptime runs on GitHub Actions and Issues; when the site
-- answers it checks in here, and when it doesn't it texts the person on call itself, then the backup, then everyone (the
-- same order and timings as On call), from the copy of the rota it got the last time it checked in.
--
--   1. watch_limits(): WATCH_LIMITS in src/lib/watchWords.ts, word for word.
--   2. oncall_watch_copy(): the copy the watcher keeps, sealed, between checks: the rota for the next 14 days, everyone
--      on the team who can get texts (their name, and their checked mobile as Twilio takes it), and Site health's two
--      switches (alerts at all; texts to everyone). Server only.
--   3. watch_check_in(p): what the watcher saw and did, kept as Site health's mark 'watcher' (only what it may say: its
--      own words, staff by name for the ids it sends, GitHub's addresses made here), and the copy back. Server only.
--      The website failing from outside while the API answers is Site health's check oncall.watcher, which pages
--      through On call, so the watcher only texts when nothing inside can.

create or replace function public.watch_limits() returns jsonb language sql immutable as $$
  select '{"every": 5, "confirm": 4, "tries": 3, "gap": 20, "timeout": 15, "aheadDays": 14, "silent": 120, "fresh": 15}'::jsonb
$$;

-- A checked Australian mobile as Twilio takes it (+61…), as the API sends texts (TwilioVerify.E164).
create or replace function public.mobile_e164(p_mobile text) returns text language sql immutable as $$
  select case when d = '' then null when d like '61%' then '+' || d when d like '0%' then '+61' || substr(d, 2) else '+' || d end
  from (select regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g') as d) x
$$;

-- The copy of the rota: shifts that haven't ended and start in the next 14 days (staff still on the team), and the
-- team who can get texts: everyone (the first 20, as On call's "everyone") and anyone on those shifts.
create or replace function public.oncall_watch_copy(p_at timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with first as (
    select x.id from profiles x where x.role = 'admin' and x.deleted_at is null and x.suspended_at is null
    order by x.id limit (oncall_limits() ->> 'everyone')::int
  ), shifts as (
    select s.id, s.role, s.staff_id, s.starts_at, s.ends_at from oncall_shifts s join profiles p on p.id = s.staff_id
    where s.ends_at > p_at and s.starts_at < p_at + make_interval(days => (watch_limits() ->> 'aheadDays')::int)
      and p.role = 'admin' and p.deleted_at is null and p.suspended_at is null
  ), team as (
    select p.id, staff_label(p.id) as name, mobile_e164(p.mobile) as mobile, p.id in (select id from first) as everyone
    from profiles p
    where p.role = 'admin' and p.deleted_at is null and p.suspended_at is null and p.mobile is not null and coalesce(p.mobile_verified, false)
  )
  select jsonb_build_object(
    'at', p_at,
    'alerts', coalesce((select (value ->> 'alerts')::boolean from settings where key = 'health'), true),
    'texts', coalesce((select (value ->> 'sms')::boolean from settings where key = 'health'), true),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'role', s.role, 'staff', s.staff_id, 'from', s.starts_at, 'to', s.ends_at)
                 order by s.starts_at, s.role, s.id), '[]'::jsonb) from shifts s),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'mobile', t.mobile, 'everyone', t.everyone) order by t.id), '[]'::jsonb)
              from team t where t.mobile is not null and (t.everyone or t.id in (select staff_id from shifts))))
$$;

-- A time the watcher sent, or null: only a full ISO time with its zone.
create or replace function public.watch_time(p_text text) returns timestamptz language plpgsql stable as $$
begin
  return case when p_text ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$' then p_text::timestamptz end;
exception when others then
  return null;
end $$;

-- A round of paging as the watcher reports it, in the site's words: when, what, how far it got, who was texted (by
-- name, from the ids it sends: staff only), who said they're on it (a GitHub name) and its issue's address.
create or replace function public.watch_round(r jsonb, p_repo text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when jsonb_typeof(r) = 'object' and watch_time(r ->> 'since') is not null then jsonb_build_object(
    'since', watch_time(r ->> 'since'),
    'to', watch_time(r ->> 'to'),
    'what', case when r ->> 'what' in ('unreachable', 'database', 'clock', 'web') then r ->> 'what' end,
    'level', case when r ->> 'level' ~ '^[0-3]$' then (r ->> 'level')::int end,
    'texted', (select coalesce(jsonb_agg(staff_label(p.id) order by x.n), '[]'::jsonb)
               from jsonb_array_elements_text(case when jsonb_typeof(r -> 'texted') = 'array' then r -> 'texted' else '[]'::jsonb end) with ordinality as x(id, n)
               join profiles p on p.id::text = x.id and p.role = 'admin'),
    'ack', case when r ->> 'ack' ~ '^[A-Za-z0-9][A-Za-z0-9-]{0,38}$' then r ->> 'ack' end,
    'issue_url', case when p_repo is not null and r ->> 'issue' ~ '^[0-9]{1,10}$' then 'https://github.com/' || p_repo || '/issues/' || (r ->> 'issue') end) end
$$;

-- The watcher checks in (POST /api/watcher, with the site's watch secret): Site health's mark 'watcher', then the copy.
create or replace function public.watch_check_in(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_repo text; v_api text; v_web text; v_copy jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then p := '{}'::jsonb; end if;
  v_repo := case when p ->> 'repo' ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$' then p ->> 'repo' end;
  v_api := case when p #>> '{saw,api}' in ('ok', 'check', 'clock', 'database', 'unreachable') then p #>> '{saw,api}' end;
  v_web := case when p #>> '{saw,web}' in ('ok', 'down') then p #>> '{saw,web}' end;
  v_copy := oncall_watch_copy(now());
  insert into health_marks (key, at, value) values ('watcher', now(), jsonb_build_object(
      'saw', jsonb_build_object('api', v_api, 'web', v_web),
      -- what Site health pages about through On call: the website, failing from outside while the API answers
      'failing', case when v_web = 'down' and v_api in ('ok', 'check') then '["web"]'::jsonb else '[]'::jsonb end,
      'key', coalesce(p -> 'key' = 'true'::jsonb, false),
      'people', jsonb_array_length(v_copy -> 'staff'),
      'round', watch_round(p -> 'round', v_repo),
      'last', watch_round(p -> 'last', v_repo),
      'run_url', case when v_repo is not null and p ->> 'run' ~ '^[0-9]{1,20}$' then 'https://github.com/' || v_repo || '/actions/runs/' || (p ->> 'run') end))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v_copy;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can call what: the watcher's copy and check-in are the API's alone (it checks the watch secret first)
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.oncall_watch_copy(timestamptz)', 'public.watch_round(jsonb, text)', 'public.watch_check_in(jsonb)',
    'public.mobile_e164(text)', 'public.watch_time(text)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
-- the plain numbers anyone signed in may read (as oncall_limits())
revoke all on function public.watch_limits() from public, anon;
grant execute on function public.watch_limits() to authenticated, service_role;
