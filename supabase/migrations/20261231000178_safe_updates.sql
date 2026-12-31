-- Safe updates (build 26 of the comparison; CLAUDE.md, "Safe updates"; docs/ecosystem-plan.md, stage 7, part 4; tests/updates
-- rehearses them).
--
-- A new version goes up beside the one everyone's using, is tried where nobody sees it, has a few people sent to it, then more,
-- then everyone; and if it answers any worse than the one before, they're sent back to that and our team's told. All of that is done
-- from outside, by the updater (api/src/Tyrebiter.Api/Updates), so it never leans on what it's changing. What it keeps is here:
--   1  what each version has answered, ten seconds at a time, so one can be held to the other over the same minutes; and each server
--      that's running it, so one that stops by itself is noticed
--   2  each update, from being handed over to being done or put back, and what happened on the way
--   3  what our team can do: hold them, send one now, put the last one back
--   4  what the clock does: starts one that's waited for its time, and one whose updater stopped half way

create or replace function public.update_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"from": 9, "to": 15, "days": 5, "closing": 40, "lease": 90, "stuck": 240, "nudge": 180, "gone": 30, "keepSlots": 3, "keep": 730}'::jsonb
$$;

-- ---------- 1. what each version has answered ----------

-- How long answers took, counted by the first of these (thousandths of a second) they were done within, and the rest after them.
create or replace function public.version_times() returns integer[]
language sql immutable set search_path = public as $$ select array[25, 50, 100, 200, 400, 800, 1600, 3200, 6400] $$;

create table if not exists public.version_slots (
  at timestamptz not null,                        -- ten seconds from here
  service text not null check (service in ('api', 'live', 'web')),
  version text not null check (version ~ '^[0-9a-z][0-9a-z-]{0,62}$'),   -- Cloud Run's own name for it, so the same code with other settings is another

  asked integer not null default 0 check (asked >= 0),     -- what people asked for, never our own looking
  failed integer not null default 0 check (failed >= 0),   -- what it couldn't answer (500 and up)
  times integer[] not null check (cardinality(times) = 10),
  primary key (at, service, version)
);
alter table public.version_slots enable row level security;

create or replace function public.version_slots_save(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into version_slots as s (at, service, version, asked, failed, times)
  select to_timestamp(floor((x ->> 'at')::numeric / 10) * 10), x ->> 'service', x ->> 'version', (x ->> 'asked')::integer, (x ->> 'failed')::integer,
         array(select t::integer from jsonb_array_elements_text(x -> 'times') with ordinality as e(t, i) order by i)
  from jsonb_array_elements(p) x
  where (x ->> 'at')::numeric between extract(epoch from now()) - 3600 and extract(epoch from now()) + 60
  -- (always in the same order, so two servers writing the same ten seconds never wait on each other)
  order by 1, 2, 3
  on conflict (at, service, version) do update set asked = s.asked + excluded.asked, failed = s.failed + excluded.failed,
    times = array(select a + b from unnest(s.times, excluded.times) with ordinality as u(a, b, i) order by i);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.version_numbers(p_service text, p_version text, p_from timestamptz, p_to timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('asked', coalesce(sum(s.asked), 0), 'failed', coalesce(sum(s.failed), 0),
    'times', coalesce((select jsonb_agg(x.n order by x.i) from (
                         select u.i, sum(u.n) as n from version_slots t, unnest(t.times) with ordinality as u(n, i)
                         where t.service = p_service and t.version = p_version and t.at >= p_from and t.at < p_to group by u.i) x), '[]'::jsonb))
  from version_slots s where s.service = p_service and s.version = p_version and s.at >= p_from and s.at < p_to
$$;

-- Each server, from when it starts to when it's told to stop. One that goes without a word has stopped by itself (it crashed, or used up
-- its memory), and took whatever it was in the middle of with it. Google starts another straight away, so nothing else says so.
create table if not exists public.version_servers (
  id uuid primary key,
  service text not null check (service in ('api', 'live', 'web')),
  version text not null check (version ~ '^[0-9a-z][0-9a-z-]{0,62}$'),
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),     -- it says it's here every few seconds
  told_at timestamptz                             -- when it was told to stop
) with (fillfactor = 50);
alter table public.version_servers enable row level security;

create or replace function public.version_servers_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into version_servers as s (id, service, version, told_at)
  select (x ->> 'id')::uuid, x ->> 'service', x ->> 'version', case when (x ->> 'told')::boolean then now() end
  from jsonb_array_elements(p) x order by 1
  on conflict (id) do update set seen_at = now(), told_at = coalesce(s.told_at, excluded.told_at);
end $$;

-- How many of a version's servers have stopped by themselves since then.
create or replace function public.version_gone(p_service text, p_version text, p_from timestamptz) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from version_servers
  where service = p_service and version = p_version and told_at is null
    and seen_at >= p_from and seen_at < now() - make_interval(secs => (update_limits() ->> 'gone')::integer)
$$;

-- ---------- 2. each update ----------

create table if not exists public.updates (
  id bigint generated always as identity primary key,
  release text not null check (release ~ '^[0-9a-f]{40}$'),
  what text not null default 'version' check (what in ('version', 'settings')),
  changes text[] not null default '{}',           -- what's in it, a line each
  images jsonb not null default '{}'::jsonb,
  asked_by text not null,
  asked_at timestamptz not null default now(),
  urgent boolean not null default false,          -- it goes up whatever the hour
  status text not null default 'waiting' check (status in ('waiting', 'going', 'done', 'undone', 'stopped', 'replaced')),
  took_over text,                                 -- the version it took over from, which it's put back to
  step text,
  share integer,                                  -- how many in a hundred people are on it
  state jsonb not null default '{}'::jsonb,       -- what the updater needs to carry on from where it was
  started_at timestamptz,
  ended_at timestamptz,
  why text,                                       -- why it was put back, or stopped
  undo_asked_at timestamptz,
  undo_by uuid references public.profiles(id) on delete set null,
  undo_why text,
  holder uuid,                                    -- the updater that has it
  seen_at timestamptz,                            -- when that last said it was there
  nudged_at timestamptz                           -- when the clock last sent for one
);
alter table public.updates enable row level security;
create unique index if not exists updates_going on public.updates (status) where status = 'going';
create unique index if not exists updates_waiting on public.updates (status) where status = 'waiting';
create index if not exists updates_asked on public.updates (asked_at desc);

create table if not exists public.update_events (
  id bigint generated always as identity primary key,
  update_id bigint not null references public.updates(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('asked', 'step', 'share', 'look', 'undo', 'end', 'note')),
  service text,
  words text not null,
  facts jsonb not null default '{}'::jsonb
);
alter table public.update_events enable row level security;
create index if not exists update_events_of on public.update_events (update_id, id);

-- Whether one may start now, and if not, why: they're on hold; it's outside the hours somebody's up to see it (9 am to 3 pm on a
-- working day in Brisbane, well before the evening most auctions close in); a lot of auctions with bids on them are about to close; or
-- something's wrong on the site already. One that's urgent (a fix) waits only for a hold.
create or replace function public.update_when(p_urgent boolean default false, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_hold jsonb; k jsonb := update_limits(); v_day date; v_local timestamp := p_now at time zone 'Australia/Brisbane'; v_open timestamptz; n integer;
begin
  select value -> 'hold' into v_hold from settings where key = 'updates';
  if jsonb_typeof(v_hold) = 'object' then return jsonb_build_object('ok', false, 'why', 'hold', 'hold', v_hold); end if;
  if p_urgent then return '{"ok": true}'; end if;
  v_day := v_local::date;
  for i in 0..20 loop
    if extract(isodow from v_day) <= (k ->> 'days')::integer and not exists (select 1 from public_holidays h where h.day = v_day and h.state in ('', 'QLD'))
       and (v_day > v_local::date or extract(hour from v_local) < (k ->> 'to')::integer) then
      v_open := (v_day + make_interval(hours => (k ->> 'from')::integer)) at time zone 'Australia/Brisbane';
      exit;
    end if;
    v_day := v_day + 1;
  end loop;
  if v_open is null or v_open > p_now then return jsonb_build_object('ok', false, 'why', 'hours', 'at', v_open); end if;
  if exists (select 1 from incidents where resolved_at is null) then return '{"ok": false, "why": "trouble"}'; end if;
  select count(*) into n from live_lots l where l.method = 'auction' and l.bid_count > 0 and l.ends_at between p_now and p_now + interval '1 hour';
  if n >= (k ->> 'closing')::integer then return jsonb_build_object('ok', false, 'why', 'closing', 'n', n); end if;
  return '{"ok": true}';
end $$;

-- One handed over. It takes the place of any still waiting: what's in those is in it too.
create or replace function public.update_ask(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint; v_release text := p ->> 'release'; v_what text := coalesce(p ->> 'what', 'version'); v_images jsonb := coalesce(p -> 'images', '{}'::jsonb);
  v_urgent boolean := coalesce((p ->> 'urgent')::boolean, false); v_again boolean := coalesce((p ->> 'again')::boolean, false); u updates;
begin
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  if v_what = 'settings' then
    -- the version everyone's on, with the settings it's been given since
    select release, images into v_release, v_images from updates where status = 'done' order by ended_at desc, id desc limit 1;
    if v_release is null then raise exception 'site_update:no version has gone up this way yet, so there''s none to give new settings to'; end if;
  end if;
  -- handed over twice (GitHub does as each of its checks finishes), it goes up once
  select * into u from updates where release = v_release and what = v_what and status in ('waiting', 'going') order by id desc limit 1;
  if u.id is null and v_what = 'version' and not v_again then
    select * into u from updates where status = 'done' order by ended_at desc, id desc limit 1;
    if u.release is distinct from v_release then u := null; end if;
  end if;
  if u.id is not null then
    if u.status = 'waiting' and v_urgent then update updates set urgent = true where id = u.id; end if;
    return jsonb_build_object('id', u.id, 'already', case when u.status = 'done' then 'up' else 'going' end, 'when', update_when(u.urgent or v_urgent));
  end if;
  if v_what = 'version' and exists (select 1 from updates where release = v_release and status = 'undone') and not v_again then
    raise exception 'site_update:that version was put back once already: send up one with the fix in it';
  end if;
  update updates set status = 'replaced', ended_at = now() where status = 'waiting';
  insert into updates (release, what, changes, images, asked_by, urgent)
    values (v_release, v_what, array(select left(btrim(c), 200) from jsonb_array_elements_text(coalesce(p -> 'changes', '[]'::jsonb)) c where btrim(c) <> '' limit 200),
            v_images, left(coalesce(nullif(btrim(p ->> 'by'), ''), 'our team'), 120), v_urgent)
    returning id into v_id;
  insert into update_events (update_id, kind, words) values (v_id, 'asked', left(coalesce(nullif(btrim(p ->> 'words'), ''), 'Handed over.'), 400));
  return jsonb_build_object('id', v_id, 'when', update_when(v_urgent));
end $$;

-- What there is for the updater to do, taken by it alone for as long as it keeps saying it's there: carry on with the one under way
-- (its own updater having gone quiet), put the last one back, or start the one that's waiting if it's time.
create or replace function public.update_take(p_holder uuid, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype; w jsonb; v_free timestamptz := p_now - make_interval(secs => (update_limits() ->> 'lease')::integer);
begin
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  select * into u from updates where status = 'going';
  if not found then select * into u from updates where status = 'done' and undo_asked_at is not null order by ended_at desc, id desc limit 1; end if;
  if found then
    if u.holder is not null and u.holder <> p_holder and u.seen_at > v_free then return jsonb_build_object('do', null, 'why', 'taken'); end if;
    update updates set holder = p_holder, seen_at = p_now where id = u.id;
    return jsonb_build_object('do', case when u.undo_asked_at is not null then 'undo' else 'carry_on' end, 'update', to_jsonb(u));
  end if;
  select * into u from updates where status = 'waiting';
  if not found then return jsonb_build_object('do', null, 'why', 'nothing'); end if;
  w := update_when(u.urgent, p_now);
  if not (w ->> 'ok')::boolean then return jsonb_build_object('do', null, 'why', w ->> 'why', 'when', w); end if;
  update updates set status = 'going', started_at = p_now, holder = p_holder, seen_at = p_now where id = u.id returning * into u;
  return jsonb_build_object('do', 'go', 'update', to_jsonb(u));
end $$;

-- The updater, saying it's still there, where it's up to and what's happened; and hearing whether somebody's asked for it to be put back.
create or replace function public.update_saw(p_id bigint, p_holder uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype;
begin
  update updates set seen_at = now(), step = coalesce(p ->> 'step', step), share = coalesce((p ->> 'share')::integer, share),
      state = coalesce(p -> 'state', state), took_over = coalesce(p ->> 'took_over', took_over)
    where id = p_id and holder = p_holder returning * into u;
  if not found then raise exception 'site_update:another updater has it now'; end if;
  insert into update_events (update_id, kind, service, words, facts)
    select p_id, e ->> 'kind', e ->> 'service', left(e ->> 'words', 1000), coalesce(e -> 'facts', '{}'::jsonb) from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) e;
  return jsonb_build_object('undo', u.undo_asked_at is not null, 'why', u.undo_why);
end $$;

create or replace function public.update_end(p_id bigint, p_holder uuid, p_status text, p_why text default null) returns void
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype;
begin
  update updates set status = p_status, ended_at = now(), why = left(p_why, 1000), share = case when p_status = 'undone' then 0 else share end, seen_at = now(), holder = null
    where id = p_id and holder = p_holder returning * into u;
  if not found then
    -- (said twice: the answer to the first never came)
    if exists (select 1 from updates where id = p_id and status = p_status) then return; end if;
    raise exception 'site_update:another updater has it now';
  end if;
  perform update_ended(u);
end $$;

-- What's said about one that's ended: on its own page, and to our team when it was put back or couldn't go on.
create or replace function public.update_ended(u public.updates) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into update_events (update_id, kind, words) values (u.id, 'end', coalesce(u.why, 'Done: everyone''s on it.'));
  if u.status not in ('undone', 'stopped') then return; end if;
  perform queue_health_alert(
    case when u.status = 'undone' then 'An update was put back: version ' || left(u.release, 7) else 'An update stopped before anyone was on it: version ' || left(u.release, 7) end,
    u.why || E'\n\n' || case when u.status = 'undone' then 'Everyone''s back on ' || coalesce('version ' || left(u.took_over, 7), 'the version before') || ', and nothing else needs doing now. What happened is on the Updates page.'
      else 'Everyone''s still on the version before. What happened is on the Updates page.' end,
    '/admin/updates', 'update:' || u.id || ':' || u.status, false);
end $$;

-- Asked for from outside (GitHub's "Put it back"), for when the site itself can't be used.
create or replace function public.update_undo_ask(p_why text, p_by text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  select id into v_id from updates where status in ('going', 'done') order by (status = 'going') desc, ended_at desc, id desc limit 1;
  if v_id is null then raise exception 'site_update:there''s no version to put back'; end if;
  perform update_undo_core(v_id, null, left(btrim(p_why), 260) || coalesce(' (asked for from outside, by ' || nullif(left(btrim(p_by), 40), '') || ')', ''));
  return v_id;
end $$;

-- And when it was put back while none of this could be reached: written down once it can.
create or replace function public.update_put_back(p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  select * into u from updates where status in ('going', 'done') order by (status = 'going') desc, ended_at desc, id desc limit 1;
  if u.id is null or u.took_over is null then return; end if;
  update updates set status = 'undone', ended_at = now(), why = left(p_why, 1000), share = 0, seen_at = now(), holder = null where id = u.id returning * into u;
  perform update_ended(u);
end $$;

-- Faults nobody had ever seen before this version: the surest sign that it's the version.
create or replace function public.update_faults(p_release text, p_from timestamptz) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('source', x.source, 'name', x.name, 'message', left(x.message, 200), 'route', x.route, 'count', x.count) order by x.count desc), '[]'::jsonb)
  from (select e.source, e.name, e.message, e.route, e.count from app_errors e
        where e.first_release = left(p_release, 7) and e.first_seen >= p_from and e.status <> 'ignored' order by e.count desc limit 20) x
$$;

-- The versions a page can be left open on: the one everyone's on; the one before it, whose pages the database and the API still suit
-- (that's what's promised, and no more); and the one that's going up, in that one's place. A page open on any other, one that was put back
-- say, is opened afresh at the next link pressed (web/src/app/shared/afresh.ts). None before the first version's gone up this way.
create or replace function public.releases_fine() returns text[]
language plpgsql stable security definer set search_path = public as $$
declare g updates%rowtype; l updates%rowtype; v_live text; v_before text;
begin
  select * into g from updates where status = 'going';
  select * into l from updates where status in ('done', 'undone') order by ended_at desc, id desc limit 1;
  v_live := coalesce(g.took_over, case when l.status = 'done' then l.release else l.took_over end);
  if v_live is null then return '{}'; end if;
  if g.id is null then
    select took_over into v_before from updates where status = 'done' and what = 'version' and left(release, 7) = left(v_live, 7) order by ended_at desc, id desc limit 1;
  end if;
  return array(select distinct left(r, 7) from unnest(array[v_live, coalesce(g.release, v_before)]) r where r is not null order by 1);
end $$;

-- ---------- 3. our team ----------

create or replace function public.update_doc(u public.updates) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', u.id, 'release', u.release, 'what', u.what, 'changes', to_jsonb(u.changes), 'asked_by', u.asked_by, 'asked_at', u.asked_at, 'urgent', u.urgent,
    'status', u.status, 'took_over', u.took_over, 'step', u.step, 'share', u.share, 'started_at', u.started_at, 'ended_at', u.ended_at, 'why', u.why, 'seen_at', u.seen_at,
    'undo', case when u.undo_asked_at is null then null else jsonb_build_object('at', u.undo_asked_at, 'why', u.undo_why,
      'by', (select coalesce(nullif(btrim(p.first_name || ' ' || coalesce(p.last_name, '')), ''), p.email) from profiles p where p.id = u.undo_by)) end)
$$;

create or replace function public.admin_updates() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d updates%rowtype; w updates%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into d from updates where status in ('done', 'undone') order by ended_at desc, id desc limit 1;
  select * into w from updates where status = 'waiting';
  return jsonb_build_object(
    -- what everyone's on, and the version before it while it can still be put back
    'live', case when d.id is null then null else jsonb_build_object('release', case when d.status = 'done' then d.release else d.took_over end, 'since', d.ended_at) end,
    'last', case when d.status = 'done' then update_doc(d) end,
    'going', (select update_doc(u) || jsonb_build_object('events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'service', e.service, 'words', e.words) order by e.id), '[]'::jsonb) from update_events e where e.update_id = u.id))
              from updates u where u.status = 'going'),
    'waiting', case when w.id is null then null else update_doc(w) || jsonb_build_object('when', update_when(w.urgent)) end,
    'hold', (select value -> 'hold' from settings where key = 'updates'),
    'recent', (select coalesce(jsonb_agg(update_doc(u) order by u.id desc), '[]'::jsonb) from (select * from updates where status in ('done', 'undone', 'stopped') order by id desc limit 30) u),
    'limits', update_limits());
end $$;

create or replace function public.admin_update(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u updates%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into u from updates where id = p_id;
  if not found then raise exception 'site_update:there''s no update with that number'; end if;
  return update_doc(u) || jsonb_build_object(
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'service', e.service, 'words', e.words) order by e.id), '[]'::jsonb) from update_events e where e.update_id = u.id),
    -- each version's answers while it went up, a minute at a time, while they're kept
    'minutes', (select coalesce(jsonb_agg(jsonb_build_object('at', m.at, 'service', m.service, 'new', m.new, 'asked', m.asked, 'failed', m.failed) order by m.at, m.service, m.new), '[]'::jsonb)
                from (select date_trunc('minute', s.at) as at, s.service, s.version = u.state -> 'new' ->> s.service as new, sum(s.asked) as asked, sum(s.failed) as failed from version_slots s
                      where s.at between u.started_at and coalesce(u.ended_at, now()) and s.version in (u.state -> 'new' ->> s.service, u.state -> 'old' ->> s.service) group by 1, 2, 3) m));
end $$;

-- On hold, nothing starts until somebody lets them go again (a sale day, say). One that's under way carries on.
create or replace function public.admin_update_hold(p_on boolean, p_why text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_who text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_on and length(btrim(coalesce(p_why, ''))) not between 5 and 300 then raise exception 'reason_needed'; end if;
  select coalesce(nullif(btrim(first_name || ' ' || coalesce(last_name, '')), ''), email) into v_who from profiles where id = auth.uid();
  insert into settings (key, value) values ('updates', jsonb_build_object('hold', case when p_on then jsonb_build_object('at', now(), 'by', v_who, 'why', btrim(p_why)) end))
    on conflict (key) do update set value = settings.value || excluded.value;
  return admin_updates();
end $$;

create or replace function public.admin_update_now(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if length(btrim(coalesce(p_why, ''))) not between 5 and 300 then raise exception 'reason_needed'; end if;
  update updates set urgent = true, nudged_at = null where id = p_id and status = 'waiting';
  if not found then raise exception 'site_update:that one isn''t waiting any more'; end if;
  insert into update_events (update_id, kind, words) values (p_id, 'note', 'Sent up now: ' || btrim(p_why));
  return admin_updates();
end $$;

create or replace function public.admin_update_undo(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if length(btrim(coalesce(p_why, ''))) not between 5 and 300 then raise exception 'reason_needed'; end if;
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  perform update_undo_core(p_id, auth.uid(), btrim(p_why));
  return admin_updates();
end $$;

create or replace function public.update_undo_core(p_id bigint, p_by uuid, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype;
begin
  select * into u from updates where id = p_id;
  if u.undo_asked_at is not null and u.status in ('going', 'done') then raise exception 'site_update:it''s being put back already'; end if;
  if u.status is distinct from 'going' and (u.status is distinct from 'done'
     or exists (select 1 from updates x where x.status in ('done', 'undone', 'going') and x.id <> u.id and coalesce(x.ended_at, now()) > u.ended_at)) then
    raise exception 'site_update:only the version everyone''s on now can be put back, and only to the one before it';
  end if;
  if u.status = 'done' and u.took_over is null then raise exception 'site_update:there''s no version before it to go back to'; end if;
  update updates set undo_asked_at = now(), undo_by = p_by, undo_why = p_why, nudged_at = null where id = p_id;
  insert into update_events (update_id, kind, words) values (p_id, 'undo', 'Our team asked for it to be put back: ' || p_why);
end $$;

-- ---------- 4. the clock ----------

-- Each minute: whether the updater has to be sent for (one whose time has come, one to be put back, or one whose updater went quiet), at
-- most every few minutes for the same one; and what Site health is told.
create or replace function public.update_check(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype; g updates%rowtype; b updates%rowtype; w updates%rowtype; d updates%rowtype; k jsonb := update_limits(); v_start boolean := false;
begin
  select * into g from updates where status = 'going';
  select * into b from updates where status = 'done' and undo_asked_at is not null order by ended_at desc, id desc limit 1;
  select * into w from updates where status = 'waiting';
  select * into d from updates where status in ('done', 'undone', 'stopped') order by ended_at desc, id desc limit 1;
  u := case when g.id is not null then g when b.id is not null then b when w.id is not null and (update_when(w.urgent, p_now) ->> 'ok')::boolean then w end;
  if u.id is not null and (u.holder is null or u.seen_at is null or u.seen_at < p_now - make_interval(secs => (k ->> 'lease')::integer)) then
    update updates set nudged_at = p_now where id = u.id and (nudged_at is null or nudged_at < p_now - make_interval(secs => (k ->> 'nudge')::integer));
    v_start := found;
  end if;
  insert into health_marks (key, at, value) values ('updates', p_now, jsonb_strip_nulls(jsonb_build_object(
      'going', case when g.id is not null then jsonb_build_object('release', left(g.release, 7), 'since', g.started_at, 'seen', g.seen_at, 'share', g.share) end,
      'undoing', case when b.id is not null or g.undo_asked_at is not null then jsonb_build_object('release', left(coalesce(b.release, g.release), 7), 'since', coalesce(b.undo_asked_at, g.undo_asked_at)) end,
      'waiting', case when w.id is not null then jsonb_build_object('release', left(w.release, 7), 'since', w.asked_at) end,
      'last', case when d.id is not null then jsonb_build_object('release', left(d.release, 7), 'status', d.status, 'at', d.ended_at) end,
      'hold', (select value -> 'hold' -> 'at' from settings where key = 'updates' and jsonb_typeof(value -> 'hold') = 'object'))))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return jsonb_build_object('start', v_start);
end $$;

-- One that was sent for couldn't be (Google wasn't answering): the next to look sends again, rather than waiting for it.
create or replace function public.update_unsent() returns void
language plpgsql security definer set search_path = public as $$
begin
  update updates set nudged_at = null where nudged_at is not null and (status in ('going', 'waiting') or undo_asked_at is not null);
end $$;

create or replace function public.updates_prune() returns integer
language plpgsql security definer set search_path = public as $$
declare k jsonb := update_limits(); n integer;
begin
  delete from version_slots where at < now() - make_interval(days => (k ->> 'keepSlots')::integer);
  delete from version_servers where seen_at < now() - make_interval(days => (k ->> 'keepSlots')::integer);
  delete from updates where ended_at < now() - make_interval(days => (k ->> 'keep')::integer);
  get diagnostics n = row_count;
  return n;
end $$;

-- Whose page it is: whoever looks after the site (and the owners).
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
    "health": ["tech"], "updates": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
$$;

revoke all on function public.update_limits(), public.version_times(), public.version_slots_save(jsonb), public.version_numbers(text, text, timestamptz, timestamptz),
  public.version_servers_save(jsonb), public.version_gone(text, text, timestamptz),
  public.update_when(boolean, timestamptz), public.update_ask(jsonb), public.update_take(uuid, timestamptz), public.update_saw(bigint, uuid, jsonb), public.update_end(bigint, uuid, text, text),
  public.update_ended(public.updates), public.update_undo_ask(text, text), public.update_undo_core(bigint, uuid, text), public.update_put_back(text),
  public.update_faults(text, timestamptz), public.releases_fine(), public.update_doc(public.updates), public.admin_updates(), public.admin_update(bigint), public.admin_update_hold(boolean, text),
  public.admin_update_now(bigint, text), public.admin_update_undo(bigint, text), public.update_check(timestamptz), public.update_unsent(), public.updates_prune()
  from public, anon, authenticated;
grant execute on function public.update_limits(), public.version_times(), public.version_slots_save(jsonb), public.version_numbers(text, text, timestamptz, timestamptz),
  public.version_servers_save(jsonb), public.version_gone(text, text, timestamptz),
  public.update_when(boolean, timestamptz), public.update_ask(jsonb), public.update_take(uuid, timestamptz), public.update_saw(bigint, uuid, jsonb), public.update_end(bigint, uuid, text, text),
  public.update_undo_ask(text, text), public.update_put_back(text), public.update_faults(text, timestamptz), public.releases_fine(), public.update_check(timestamptz), public.update_unsent(),
  public.updates_prune() to service_role;
grant execute on function public.admin_updates(), public.admin_update(bigint), public.admin_update_hold(boolean, text), public.admin_update_now(bigint, text),
  public.admin_update_undo(bigint, text) to authenticated, service_role;
