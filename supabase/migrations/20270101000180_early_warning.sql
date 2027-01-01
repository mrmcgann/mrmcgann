-- Early warning (build 28 of the comparison; CLAUDE.md, "Early warning"; docs/ecosystem-plan.md, stage 7, part 6; tests/warnings
-- breaks things quietly to see how soon we know).
--
-- Until now we knew when a machine of ours was in trouble. This is for knowing that members are, before one of them has to say so,
-- and for finding out why:
--   1  what people do here, minute by minute: how much of it works, is turned away, fails or is slow, and what's usual at that hour
--   2  our own rounds: what we try ourselves, every few minutes, as anybody would
--   3  what's going to run out, and the dates that have to be kept
--   4  what changed just before a problem, and what Claude made of it
--   5  a word to whoever's on call about what isn't a problem yet
--   6  parts that can be turned off in a hurry

create or replace function public.early_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"minutes": 1560, "slots": 36, "days": 800, "reasons": 8, "weeks": 4, "causes": 730, "rounds": 14, "again": 30, "stale": 60, "leftOpen": 15, "slow": 120, "nightFrom": 20, "nightTo": 7}'::jsonb
$$;

-- ---------- parts that can be turned off in a hurry ----------

-- Turning one off is a last resort that makes the site plainer or slower, never wrong (Early/Switches.cs says what each one leaves).
create or replace function public.early_switches() returns jsonb
language sql immutable set search_path = public as $$
  select '{"live": ["switches", "live"], "closer": ["switches", "closer"], "memory": ["switches", "memory"], "photo_search": ["photo_search", "on"], "describe": ["describe", "on"],
    "screening": ["screening", "on"], "spin_blur": ["spin_blur", "on"], "causes": ["switches", "causes"]}'::jsonb
$$;

-- What's off just now, for each server to look at every few seconds (Early/Switches.cs).
create or replace function public.early_off() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(s.key order by s.key), '{}') from jsonb_each(early_switches()) s join settings v on v.key = s.value ->> 0 where v.value -> (s.value ->> 1) = 'false'::jsonb
$$;

-- ---------- 1. what people do here ----------

-- By the minute, for telling when something began (kept 26 hours), and by ten minutes, for what's usual (kept 36 days). Never who, and
-- never what for: only how many.
create table if not exists public.journey_minutes (
  at timestamptz not null,
  journey text not null check (journey ~ '^[a-z]{2,12}$'),
  part text not null check (part ~ '^[a-z]{2,12}$'),    -- the website, an app; a kind of page; how a code was sent
  asked integer not null default 0 check (asked >= 0),
  worked integer not null default 0 check (worked >= 0),
  refused integer not null default 0 check (refused >= 0),   -- answered with a no (400 to 499)
  failed integer not null default 0 check (failed >= 0),     -- not answered (500 and up), or given up on
  slow integer not null default 0 check (slow >= 0),
  crawl integer not null default 0 check (crawl >= 0),       -- so slow that it's as good as nothing
  ms bigint not null default 0 check (ms >= 0),
  people integer not null default 0 check (people >= 0),     -- how many different people it didn't work for (each once an hour, as each server saw them)
  primary key (at, journey, part)
) with (fillfactor = 60);
alter table public.journey_minutes enable row level security;

create table if not exists public.journey_slots (like public.journey_minutes including defaults including constraints including storage, primary key (at, journey, part)) with (fillfactor = 60);
alter table public.journey_slots enable row level security;

-- Each day's, for how often each thing worked over a month or a year (kept two years and a bit).
create table if not exists public.journey_days (
  day date not null,
  journey text not null,
  asked bigint not null, worked bigint not null, refused bigint not null, failed bigint not null, slow bigint not null,
  primary key (day, journey)
);
alter table public.journey_days enable row level security;

-- Why people were turned away, by the name of the rule that did it, ten minutes at a time.
create table if not exists public.journey_reasons (
  at timestamptz not null,
  journey text not null check (journey ~ '^[a-z]{2,12}$'),
  reason text not null check (char_length(reason) between 1 and 60),
  n integer not null default 0 check (n >= 0),
  primary key (at, journey, reason)
);
alter table public.journey_reasons enable row level security;

-- What's usual about now: the least and the middle of the same stretch in the last four weeks, and the last seven days altogether.
create table if not exists public.journey_usual (
  journey text not null,
  part text not null,                              -- 'all': the whole of it
  until timestamptz not null,
  weeks integer not null default 0,
  least bigint[] not null default '{}',            -- one for each of journey_stretches()
  middle bigint[] not null default '{}',
  asked bigint not null default 0, worked bigint not null default 0, refused bigint not null default 0, failed bigint not null default 0,
  slow bigint not null default 0, crawl bigint not null default 0, ms bigint not null default 0, people bigint not null default 0,
  primary key (journey, part)
);
alter table public.journey_usual enable row level security;

revoke all on public.journey_minutes, public.journey_slots, public.journey_days, public.journey_reasons, public.journey_usual from anon, authenticated;
grant select, insert, update, delete on public.journey_minutes, public.journey_slots, public.journey_days, public.journey_reasons, public.journey_usual to service_role;

-- The stretches that are compared with the weeks before (JourneyRules.Compared), in minutes.
create or replace function public.journey_stretches() returns integer[]
language sql immutable set search_path = public as $$ select array[10, 30, 60, 180, 360, 720, 1440] $$;

-- One server's counts since it last wrote any.
create or replace function public.journey_save(p jsonb, p_why jsonb default '[]'::jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform set_config('synchronous_commit', 'off', true);
  -- (always in the same order, so two servers writing the same minute never wait on each other)
  insert into journey_minutes as m (at, journey, part, asked, worked, refused, failed, slow, crawl, ms, people)
    select date_trunc('minute', to_timestamp(x.at)), x.journey, x.part, sum(x.asked), sum(x.worked), sum(x.refused), sum(x.failed), sum(x.slow), sum(x.crawl), sum(x.ms), sum(x.people)
      from jsonb_to_recordset(p) as x(at bigint, journey text, part text, asked integer, worked integer, refused integer, failed integer, slow integer, crawl integer, ms bigint, people integer)
      where to_timestamp(x.at) between now() - interval '2 hours' and now() + interval '2 minutes' group by 1, 2, 3 order by 1, 2, 3
    on conflict (at, journey, part) do update set asked = m.asked + excluded.asked, worked = m.worked + excluded.worked, refused = m.refused + excluded.refused, failed = m.failed + excluded.failed,
      slow = m.slow + excluded.slow, crawl = m.crawl + excluded.crawl, ms = m.ms + excluded.ms, people = m.people + excluded.people;
  get diagnostics n = row_count;
  insert into journey_slots as m (at, journey, part, asked, worked, refused, failed, slow, crawl, ms, people)
    select date_bin('10 minutes', to_timestamp(x.at), 'epoch'), x.journey, x.part, sum(x.asked), sum(x.worked), sum(x.refused), sum(x.failed), sum(x.slow), sum(x.crawl), sum(x.ms), sum(x.people)
      from jsonb_to_recordset(p) as x(at bigint, journey text, part text, asked integer, worked integer, refused integer, failed integer, slow integer, crawl integer, ms bigint, people integer)
      where to_timestamp(x.at) between now() - interval '2 hours' and now() + interval '2 minutes' group by 1, 2, 3 order by 1, 2, 3
    on conflict (at, journey, part) do update set asked = m.asked + excluded.asked, worked = m.worked + excluded.worked, refused = m.refused + excluded.refused, failed = m.failed + excluded.failed,
      slow = m.slow + excluded.slow, crawl = m.crawl + excluded.crawl, ms = m.ms + excluded.ms, people = m.people + excluded.people;
  insert into journey_reasons as r (at, journey, reason, n)
    select date_bin('10 minutes', to_timestamp(x.at), 'epoch'), x.journey, left(x.reason, 60), sum(x.n)
      from jsonb_to_recordset(p_why) as x(at bigint, journey text, reason text, n integer)
      where to_timestamp(x.at) between now() - interval '2 hours' and now() + interval '2 minutes' and x.reason <> '' group by 1, 2, 3 order by 1, 2, 3
    on conflict (at, journey, reason) do update set n = r.n + excluded.n;
  return n;
end $$;

-- What's usual about now, worked out afresh every ten minutes. The same stretch in each of the last four weeks, and the least of it an
-- hour either side, so the clocks changing in the south is never taken for something that's broken; a week from before we were counting
-- isn't one. And everything of the last seven days but the last three hours: how much is usually turned away, and how long it takes.
create or replace function public.journey_usual_fill(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; v_end timestamptz := date_bin('10 minutes', p_now, 'epoch'); v_first timestamptz; v_weeks integer; v_stretches integer[] := journey_stretches();
begin
  select min(at) into v_first from journey_slots;
  if v_first is null then return 0; end if;
  select count(*) into v_weeks from generate_series(1, (early_limits() ->> 'weeks')::integer) k where v_first <= v_end - make_interval(days => 7 * k + 1, hours => 1);
  with slots as (
    select at, journey, part, asked::bigint, worked::bigint, refused::bigint, failed::bigint, slow::bigint, crawl::bigint, ms, people::bigint from journey_slots where at >= v_end - interval '30 days' and at < v_end
    union all
    select at, journey, 'all', sum(asked), sum(worked), sum(refused), sum(failed), sum(slow), sum(crawl), sum(ms), sum(people) from journey_slots where at >= v_end - interval '30 days' and at < v_end group by at, journey),
  series as (select distinct journey, part from slots),
  -- how long before the same moment of each week (minutes; a little after it is less than nothing)
  aged as (
    select k, s.journey, s.part, s.worked, extract(epoch from (v_end - make_interval(days => 7 * k)) - s.at) / 60 as before
    from generate_series(1, v_weeks) k join slots s on s.at >= v_end - make_interval(days => 7 * k + 1, hours => 1) and s.at < v_end - make_interval(days => 7 * k) + interval '1 hour'),
  sums as (
    select a.k, a.journey, a.part, m.i, h.h, sum(a.worked) as n
    from aged a cross join unnest(v_stretches) with ordinality as m(m, i) cross join generate_series(-1, 1) h(h)
    where a.before > h.h * 60 and a.before <= h.h * 60 + m.m group by 1, 2, 3, 4, 5),
  -- (nothing at all is nothing, not something that's missing)
  weeks as (
    select s.journey, s.part, m.i, k.k, min(coalesce(x.n, 0)) as least, max(coalesce(x.n, 0)) filter (where h.h = 0) as same
    from series s cross join generate_subscripts(v_stretches, 1) m(i) cross join generate_series(1, v_weeks) k(k) cross join generate_series(-1, 1) h(h)
    left join sums x on x.k = k.k and x.journey = s.journey and x.part = s.part and x.i = m.i and x.h = h.h
    group by 1, 2, 3, 4),
  usual as (select journey, part, i, min(least) as least, percentile_disc(0.5) within group (order by same) as middle from weeks group by 1, 2, 3),
  week as (
    select journey, part, sum(asked) as asked, sum(worked) as worked, sum(refused) as refused, sum(failed) as failed, sum(slow) as slow, sum(crawl) as crawl, sum(ms) as ms, sum(people) as people
    from slots where at >= v_end - interval '7 days' and at < v_end - interval '3 hours' group by 1, 2)
  insert into journey_usual as u (journey, part, until, weeks, least, middle, asked, worked, refused, failed, slow, crawl, ms, people)
    select s.journey, s.part, v_end, v_weeks, coalesce((select array_agg(x.least order by x.i) from usual x where x.journey = s.journey and x.part = s.part), '{}'),
      coalesce((select array_agg(x.middle order by x.i) from usual x where x.journey = s.journey and x.part = s.part), '{}'),
      coalesce(w.asked, 0), coalesce(w.worked, 0), coalesce(w.refused, 0), coalesce(w.failed, 0), coalesce(w.slow, 0), coalesce(w.crawl, 0), coalesce(w.ms, 0), coalesce(w.people, 0)
    from series s left join week w on w.journey = s.journey and w.part = s.part
    on conflict (journey, part) do update set until = excluded.until, weeks = excluded.weeks, least = excluded.least, middle = excluded.middle, asked = excluded.asked, worked = excluded.worked,
      refused = excluded.refused, failed = excluded.failed, slow = excluded.slow, crawl = excluded.crawl, ms = excluded.ms, people = excluded.people;
  get diagnostics n = row_count;
  delete from journey_usual where until < v_end - interval '1 day';
  return n;
end $$;

-- How it's going now, beside what's usual, for JourneyRules to go by: each journey's parts and all of it together; so many minutes up to
-- now, each as [asked, worked, refused, failed, slow, crawl, ms, people]; and why most of those turned away lately were.
create or replace function public.journey_look(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with minutes as (select * from journey_minutes where at > p_now - interval '360 minutes' and at <= p_now),
  each as (select at, journey, part, asked, worked, refused, failed, slow, crawl, ms, people from minutes
           union all select at, journey, 'all', sum(asked), sum(worked), sum(refused), sum(failed), sum(slow), sum(crawl), sum(ms), sum(people) from minutes group by at, journey),
  slots as (select * from journey_slots where at > p_now - interval '4320 minutes' and at <= p_now),
  long as (select at, journey, part, asked, worked, refused, failed, slow, crawl, ms, people from slots
           union all select at, journey, 'all', sum(asked), sum(worked), sum(refused), sum(failed), sum(slow), sum(crawl), sum(ms), sum(people) from slots group by at, journey),
  stretches as (
    select journey, part, m, jsonb_build_array(sum(asked), sum(worked), sum(refused), sum(failed), sum(slow), sum(crawl), sum(ms), sum(people)) as t
    from each cross join unnest(array[5, 10, 30, 60, 180, 360]) m where at > p_now - make_interval(mins => m) group by 1, 2, 3
    union all
    select journey, part, m, jsonb_build_array(sum(asked), sum(worked), sum(refused), sum(failed), sum(slow), sum(crawl), sum(ms), sum(people))
    from long cross join unnest(array[720, 1440, 4320]) m where at > p_now - make_interval(mins => m) group by 1, 2, 3),
  lasts as (
    select journey, part, max(at) filter (where failed > 0) as failed, max(at) filter (where worked > 0) as worked
    from each group by 1, 2),
  -- (how many have asked, and how many of those it worked for, since the last it failed for: with enough of them, it's over)
  after as (select e.journey, e.part, jsonb_build_array(sum(e.asked), sum(e.worked)) as n from each e join lasts l on l.journey = e.journey and l.part = e.part and e.at > l.failed group by 1, 2),
  -- (and how many have begun since the last it worked for, and how many people: all but the last five minutes of them, and all but the last ten.
  -- Of what's begun and finished a little later, nobody's finished any of those)
  idle as (select e.journey, e.part, jsonb_build_array(coalesce(sum(e.asked) filter (where e.at <= p_now - interval '5 minutes'), 0), coalesce(sum(e.people) filter (where e.at <= p_now - interval '5 minutes'), 0),
      coalesce(sum(e.asked) filter (where e.at <= p_now - interval '10 minutes'), 0), coalesce(sum(e.people) filter (where e.at <= p_now - interval '10 minutes'), 0)) as n
    from each e join lasts l on l.journey = e.journey and l.part = e.part and e.at > l.worked group by 1, 2),
  series as (select journey, part from stretches union select journey, part from journey_usual),
  parts as (
    select s.journey, s.part, jsonb_strip_nulls(jsonb_build_object(
      'in', coalesce((select jsonb_object_agg(x.m, x.t) from stretches x where x.journey = s.journey and x.part = s.part), '{}'::jsonb),
      'failed', l.failed, 'worked', l.worked, 'after', a.n, 'idle', i.n, 'weeks', u.weeks, 'least', to_jsonb(u.least), 'middle', to_jsonb(u.middle),
      'week', case when u.journey is not null then jsonb_build_array(u.asked, u.worked, u.refused, u.failed, u.slow, u.crawl, u.ms, u.people) end)) as doc
    from series s left join lasts l on l.journey = s.journey and l.part = s.part left join after a on a.journey = s.journey and a.part = s.part left join idle i on i.journey = s.journey and i.part = s.part left join journey_usual u on u.journey = s.journey and u.part = s.part),
  why as (select journey, jsonb_agg(jsonb_build_array(reason, n) order by n desc, reason) as reasons from (
      select journey, reason, sum(n) as n, row_number() over (partition by journey order by sum(n) desc, reason) as rank from journey_reasons where at > p_now - interval '70 minutes' and at <= p_now group by 1, 2) r
    where rank <= 8 group by 1)
  select jsonb_build_object('at', p_now, 'since', (select min(at) from journey_slots), 'journeys', coalesce((select jsonb_object_agg(j.journey, jsonb_build_object('parts', j.parts, 'reasons', coalesce(w.reasons, '[]'::jsonb)))
    from (select journey, jsonb_object_agg(part, doc) as parts from parts group by 1) j left join why w on w.journey = j.journey), '{}'::jsonb))
$$;

-- One of them minute by minute, for when it began: [minute, asked, worked, refused, failed, slow, crawl], oldest first, with nothing for a minute nobody asked.
create or replace function public.journey_minutes_of(p_journey text, p_part text, p_from timestamptz, p_to timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_array(at, asked, worked, refused, failed, slow, crawl) order by at), '[]'::jsonb) from (
    select at, sum(asked) as asked, sum(worked) as worked, sum(refused) as refused, sum(failed) as failed, sum(slow) as slow, sum(crawl) as crawl
    from journey_minutes where journey = p_journey and (p_part = 'all' or part = p_part) and at >= p_from and at <= p_to group by at) x
$$;

-- Each night: yesterday added up for good, and what's no longer needed gone.
create or replace function public.journey_prune(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare lim jsonb := early_limits(); n integer; m integer; v_today date := (p_now at time zone 'Australia/Brisbane')::date;
begin
  insert into journey_days as d (day, journey, asked, worked, refused, failed, slow)
    select (at at time zone 'Australia/Brisbane')::date, journey, sum(asked), sum(worked), sum(refused), sum(failed), sum(slow) from journey_slots
    where at >= ((v_today - 7)::timestamp at time zone 'Australia/Brisbane') and at < (v_today::timestamp at time zone 'Australia/Brisbane') group by 1, 2
    on conflict (day, journey) do update set asked = excluded.asked, worked = excluded.worked, refused = excluded.refused, failed = excluded.failed, slow = excluded.slow;
  delete from journey_minutes where at < p_now - make_interval(mins => (lim ->> 'minutes')::integer); get diagnostics n = row_count;
  delete from journey_slots where at < p_now - make_interval(days => (lim ->> 'slots')::integer); get diagnostics m = row_count; n := n + m;
  delete from journey_reasons where at < p_now - make_interval(days => (lim ->> 'reasons')::integer); get diagnostics m = row_count; n := n + m;
  delete from journey_days where day < v_today - (lim ->> 'days')::integer; get diagnostics m = row_count;
  return n + m;
end $$;

-- ---------- 2. our own rounds ----------

-- Every few minutes our own robot does what anybody would, through the front door: opens the site, searches, opens a listing, logs in,
-- and tries a bid that has to be refused (the API's Early/Rounds.cs).
create table if not exists public.rounds (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ok boolean not null,
  ms integer not null check (ms >= 0),
  steps jsonb not null check (jsonb_typeof(steps) = 'array')    -- [{ key, ok, ms, why }] in order; one that wasn't tried has no ok
);
create index if not exists rounds_at on public.rounds (at desc);
alter table public.rounds enable row level security;
revoke all on public.rounds from anon, authenticated;
grant select, insert, update, delete on public.rounds to service_role;

-- Whoever asks first when it's time does it: every five minutes, and a minute after one that went wrong. Somebody who's taken it and gone
-- (a server that stopped half way) has it for two minutes.
create or replace function public.round_take(p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_last timestamptz; v_ok boolean;
begin
  select at, ok into v_last, v_ok from rounds order by at desc limit 1;
  if v_last > p_now - (case when v_ok then interval '285 seconds' else interval '50 seconds' end) then return false; end if;
  insert into health_marks as m (key, at, value) values ('rounds', p_now, '{}')
    on conflict (key) do update set at = excluded.at where m.at < p_now - interval '2 minutes' or m.at <= v_last;
  return found;
end $$;

create or replace function public.round_save(p jsonb, p_at timestamptz default now()) returns bigint
language sql security definer set search_path = public as $$
  insert into rounds (at, ok, ms, steps) values (p_at, (p ->> 'ok')::boolean, coalesce((p ->> 'ms')::integer, 0), coalesce(p -> 'steps', '[]'::jsonb)) returning id
$$;

-- The robot's own account, made the first time it's needed: suspended from the start, so it can look and can never do anything, and is in
-- no count of members and on nobody's list. Its password and its device's key are worked out from our own signing key, never kept.
create or replace function public.rounds_robot(p_email text, p_hash text, p_device bytea) returns uuid
language plpgsql security definer set search_path = public, signin, pg_temp as $$
declare v_id uuid; v_email text := lower(trim(p_email));
begin
  select user_id into v_id from signin.accounts where email = v_email for update;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (id, email, raw_user_meta_data) values (v_id, v_email, jsonb_build_object('full_name', 'Our own rounds'));
    insert into signin.accounts (user_id, email, password_hash, email_confirmed_at) values (v_id, v_email, p_hash, now());
  else
    update signin.accounts set password_hash = p_hash, failed_count = 0, locked_until = null, updated_at = now() where user_id = v_id;
  end if;
  update profiles set suspended = true, suspended_at = coalesce(suspended_at, now()), suspended_reason = 'Our own robot, which tries the site every few minutes (Early warning). Leave it suspended.' where id = v_id;
  insert into signin.devices (user_id, key_hash, name) values (v_id, p_device, 'Our own rounds') on conflict (user_id, key_hash) do update set last_seen_at = now();
  return v_id;
end $$;

-- ---------- 3. what's going to run out ----------

-- What the API can find out for itself (a certificate's last day, what's left with Twilio) it looks up each morning and leaves in
-- health_marks 'coming' (Early/Coming.cs). These are the dates only a person knows: the domain name, Apple's membership, insurance.
create table if not exists public.kept_dates (
  id bigint generated always as identity primary key,
  what text not null check (char_length(what) between 3 and 80),
  due_on date not null,
  every text not null default 'year' check (every in ('year', 'once')),
  note text check (char_length(note) <= 300),
  added_by uuid references public.profiles(id) on delete set null,
  added_at timestamptz not null default now(),
  done_at timestamptz,                      -- when it was last seen to
  done_by uuid references public.profiles(id) on delete set null
);
alter table public.kept_dates enable row level security;
revoke all on public.kept_dates from anon, authenticated;
grant select, insert, update, delete on public.kept_dates to service_role;
drop trigger if exists zz_audit_admin on public.kept_dates;
create trigger zz_audit_admin after insert or update or delete on public.kept_dates for each row execute function public.audit_admin_write('id');

-- How many days are left, by a day that starts at nine in the morning: nobody's woken at midnight about a date.
create or replace function public.days_left(p_due date, p_now timestamptz default now()) returns integer
language sql stable set search_path = public as $$ select p_due - ((p_now at time zone 'Australia/Brisbane') - interval '9 hours')::date $$;

create or replace function public.kept_date_doc(k public.kept_dates, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', k.id, 'what', k.what, 'due_on', k.due_on, 'every', k.every, 'note', k.note, 'days', days_left(k.due_on, p_now),
    'done_at', k.done_at, 'done_by', staff_label(k.done_by))
$$;

create or replace function public.admin_kept_date_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k kept_dates%rowtype; v_what text := btrim(regexp_replace(coalesce(p ->> 'what', ''), '\s+', ' ', 'g')); v_note text := nullif(btrim(coalesce(p ->> 'note', '')), ''); v_due date;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_what) not between 3 and 80 then raise exception 'early:say what it is, in 3 to 80 characters'; end if;
  if char_length(coalesce(v_note, '')) > 300 then raise exception 'early:keep the note to 300 characters'; end if;
  if coalesce(p ->> 'due_on', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'early:choose the day it''s due'; end if;
  begin v_due := (p ->> 'due_on')::date; exception when others then raise exception 'early:choose the day it''s due'; end;
  if v_due not between current_date - 31 and current_date + 3700 then raise exception 'early:choose a day in the next ten years'; end if;
  if coalesce(p ->> 'every', 'year') not in ('year', 'once') then raise exception 'early:choose whether it comes round every year'; end if;
  if p ->> 'id' is not null then
    update kept_dates set what = v_what, due_on = v_due, every = coalesce(p ->> 'every', 'year'), note = v_note where id = (p ->> 'id')::bigint returning * into k;
    if not found then raise exception 'early:that date isn''t there any more'; end if;
  else
    if (select count(*) from kept_dates) >= 100 then raise exception 'early:that''s a hundred dates already'; end if;
    insert into kept_dates (what, due_on, every, note, added_by) values (v_what, v_due, coalesce(p ->> 'every', 'year'), v_note, auth.uid()) returning * into k;
  end if;
  return kept_date_doc(k);
end $$;

-- Seen to: one that comes round every year is due again a year on, and one that doesn't is gone from the list.
create or replace function public.admin_kept_date_done(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k kept_dates%rowtype; v_due date;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into k from kept_dates where id = p_id for update;
  if not found then raise exception 'early:that date isn''t there any more'; end if;
  if k.every = 'once' then delete from kept_dates where id = k.id; return jsonb_build_object('id', k.id, 'gone', true); end if;
  v_due := k.due_on;
  loop v_due := (v_due + interval '1 year')::date; exit when v_due > current_date + 30; end loop;
  update kept_dates set due_on = v_due, done_at = now(), done_by = auth.uid() where id = k.id returning * into k;
  return kept_date_doc(k);
end $$;

create or replace function public.admin_kept_date_remove(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  delete from kept_dates where id = p_id;
  if not found then raise exception 'early:that date isn''t there any more'; end if;
  return jsonb_build_object('id', p_id, 'gone', true);
end $$;

-- Servers that went without having been told to (they'd run out of room, or fallen over): Cloud Run starts another each time, so
-- nobody sees it until there are too many.
create or replace function public.servers_gone(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('service', service, 'soon', soon, 'hour', hour, 'six', six, 'last', last, 'running', running) order by service), '[]'::jsonb) from (
    select service, count(*) filter (where gone and seen_at > p_now - interval '20 minutes') as soon, count(*) filter (where gone and seen_at > p_now - interval '1 hour') as hour,
      count(*) filter (where gone) as six, max(seen_at) filter (where gone) as last, count(*) filter (where not gone and told_at is null) as running
    from (select service, seen_at, told_at, told_at is null and seen_at < p_now - make_interval(secs => (update_limits() ->> 'gone')::integer) as gone
          from version_servers where seen_at > p_now - interval '6 hours') s
    group by service) x where six > 0
$$;

-- ---------- 4. how it's all going, for the rules ----------

create or replace function public.early_look(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('at', p_now,
    'journeys', journey_look(p_now),
    'selling', (select count(*) from live_lots),
    'rounds', (select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'ok', r.ok, 'ms', r.ms, 'steps', r.steps) order by r.at desc), '[]'::jsonb)
               from (select * from rounds where at > p_now - interval '1 day' order by at desc limit 4) r),
    'coming', (select value || jsonb_build_object('at', at) from health_marks where key = 'coming'),
    'dates', (select coalesce(jsonb_agg(kept_date_doc(k, p_now) order by k.due_on, k.id), '[]'::jsonb) from kept_dates k where days_left(k.due_on, p_now) <= 45),
    'servers', servers_gone(p_now),
    'off', (select coalesce(jsonb_agg(jsonb_build_object('key', k, 'said', (select v.value -> 'said' -> k from settings v where v.key = 'switches')) order by k), '[]'::jsonb) from unnest(early_off()) k),
    'held', (select value from health_marks where key = 'early'))
$$;

create or replace function public.early_mark(p_key text, p_value jsonb, p_now timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  insert into health_marks (key, at, value) select p_key, p_now, p_value where p_key in ('early', 'coming')
  on conflict (key) do update set at = excluded.at, value = excluded.value
$$;

-- ---------- 5. a word about what isn't a problem yet ----------

-- What's failing pages whoever's on call (oncall_tick()). What only needs a look is said once, in the day, to whoever's on call (or, with
-- nobody on, everyone who looks after the site), and not again for a day however often it comes and goes.
alter table public.health_checks add column if not exists told_at timestamptz;

create or replace function public.early_tell(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; v_keys text[]; v_title text; v_body text; v_count integer; r record; v_hour integer := extract(hour from p_now at time zone 'Australia/Brisbane'); v_on uuid; v_tag text;
begin
  if v_hour < 7 or v_hour >= 21 then return 0; end if;
  if not coalesce((select (value ->> 'alerts')::boolean from settings where key = 'health'), true) then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('early_tell'));
  select array_agg(c.key order by c.since, c.key), count(*), (array_agg(c.title order by c.since, c.key))[1],
      string_agg('• ' || c.title || '.' || coalesce(' ' || nullif(c.detail, ''), '') || coalesce(E'\n  ' || nullif(c.fix, ''), ''), E'\n\n' order by c.since, c.key)
    into v_keys, v_count, v_title, v_body
    from (select * from health_checks where status = 'warn' and since < p_now - interval '10 minutes'
            and (told_at is null or (told_at < since and told_at < p_now - interval '1 day')
              -- (something that's running out is said again each week, until it's seen to)
              or (key like 'coming.%' and told_at < p_now - interval '7 days')) order by since, key limit 12) c;
  if v_count = 0 then return 0; end if;
  select o.staff_id into v_on from oncall_now(p_now) o where o.role = 'primary';
  v_tag := 'early:' || to_char(p_now at time zone 'UTC', 'YYYYMMDDHH24MI');
  for r in select id, email from profiles where role = 'admin' and deleted_at is null and (id = v_on or (v_on is null and staff_can_open(id, '/admin/early-warning'))) order by id limit 20 loop
    insert into notifications (user_id, kind, title, body, link, channels)
      values (r.id, 'health', left('Worth a look: ' || v_title || case when v_count > 1 then ' and ' || (v_count - 1) || ' more' else '' end, 160), v_body, '/admin/health', array_remove(array[case when r.email is not null then 'email' end], null));
    if r.email is not null then
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
        values (r.id, 'email', r.email, 'health', left('Worth a look: ' || v_title || case when v_count > 1 then ' and ' || (v_count - 1) || ' more' else '' end, 160),
          v_body || E'\n\nNothing''s failing: this is so it doesn''t. You won''t be told again unless it comes back another day.', '/admin/health', v_tag || ':' || r.id, 3) on conflict (dedupe_key) do nothing;
    end if;
    n := n + 1;
  end loop;
  -- (told, or with nobody to tell: either way it's been said)
  update health_checks set told_at = p_now where key = any(v_keys);
  return n;
end $$;

-- ---------- what's holding the database up ----------

-- Whoever everyone else in the database is waiting for: at the head of each queue for something that's been locked, who it is, since when, whether
-- it's doing anything, and how many are behind it.
create or replace function public.db_holding() returns jsonb
language sql stable security definer set search_path = public, pg_catalog as $$
  with recursive behind as materialized (
      select a.pid as waiter, h.pid as holder from pg_stat_activity a cross join lateral unnest(pg_blocking_pids(a.pid)) as h(pid) where a.wait_event_type = 'Lock' and h.pid <> 0),
    up as (select waiter, holder from behind union select u.waiter, b.holder from up u join behind b on b.waiter = u.holder),
    heads as (select holder, count(distinct waiter)::integer as waiting from up where not exists (select 1 from behind b where b.waiter = up.holder) group by holder)
  select coalesce(jsonb_agg(jsonb_build_object('pid', a.pid, 'began', a.xact_start, 'seconds', greatest(0, floor(extract(epoch from now() - a.xact_start)))::integer,
      'idle', a.state like 'idle in transaction%', 'still', greatest(0, floor(extract(epoch from now() - a.state_change)))::integer, 'waiting', q.waiting,
      'who', a.usename, 'app', nullif(a.application_name, ''), 'last', left(regexp_replace(a.query, '\s+', ' ', 'g'), 300)) order by q.waiting desc, a.xact_start), '[]'::jsonb)
    from heads q join pg_stat_activity a on a.pid = q.holder where a.backend_type = 'client backend' and a.xact_start is not null
$$;

-- The ones it's gone on too long for: left open with nothing being done, or still busy after a couple of minutes. Our own servers' are ended by
-- themselves; somebody's who opened one by hand, or a job's, would go on for as long as they left it.
create or replace function public.db_held() returns jsonb
language sql stable security definer set search_path = public, pg_catalog as $$
  select coalesce(jsonb_agg(h order by n), '[]'::jsonb) from jsonb_array_elements(db_holding()) with ordinality as x(h, n)
   where case when (h ->> 'idle')::boolean then (h ->> 'still')::integer >= (early_limits() ->> 'leftOpen')::integer else (h ->> 'seconds')::integer >= (early_limits() ->> 'slow')::integer end
$$;

-- And the way past: they're ended, and what each had begun is undone. A person presses it (Site health); nothing does it by itself.
create or replace function public.db_let_go() returns integer
language plpgsql security definer set search_path = public, pg_catalog as $$
declare n integer := 0; h jsonb; v_not integer;
begin
  for h in select * from jsonb_array_elements(db_held()) loop
    begin
      if pg_terminate_backend((h ->> 'pid')::integer) then n := n + 1; end if;
    exception when insufficient_privilege then v_not := (h ->> 'pid')::integer;
    end;
  end loop;
  if n = 0 and v_not is not null then raise exception 'early:the database won''t let us end it from here: in Google Cloud, AlloyDB, Studio, run "select pg_terminate_backend(%);"', v_not; end if;
  return n;
end $$;

-- How long the database usually takes to answer a tiny question, from what it's taken each minute: it follows slowly, and one far over counts for
-- little, so an afternoon of being slow never becomes what's usual. And for how many minutes it's been far over. (Site health's db.speed)
create or replace function public.db_speed_mark(p_ms numeric, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; u numeric; n integer; v_since timestamptz;
begin
  select value into v from health_marks where key = 'db_speed' for update;
  u := (v ->> 'usual')::numeric; n := coalesce((v ->> 'times')::integer, 0);
  v_since := case when n >= 60 and p_ms > greatest(100, 5 * u) then coalesce((v ->> 'since')::timestamptz, p_now) end;
  u := case when u is null then p_ms else u + (least(p_ms, 3 * u + 1) - u) / least(n + 1, 1440) end;
  v := jsonb_build_object('usual', round(u, 2), 'times', least(n + 1, 1440), 'since', v_since);
  insert into health_marks (key, at, value) values ('db_speed', p_now, v) on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v || jsonb_build_object('slow', coalesce(floor(extract(epoch from p_now - v_since) / 60)::integer, 0));
end $$;

revoke all on function public.db_holding(), public.db_held(), public.db_let_go(), public.db_speed_mark(numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.db_holding(), public.db_held(), public.db_let_go(), public.db_speed_mark(numeric, timestamptz) to service_role;

-- ---------- 6. the likely cause ----------

-- As a problem opens (or opens again), somebody has to work out why. This is a first look at it, by itself, so whoever's paged starts
-- with it: what changed just before, which of those it could be, and what Claude makes of it all (Early/Causes.cs). It never does
-- anything about it, and never holds up a page.
create table if not exists public.incident_causes (
  id bigint generated always as identity primary key,
  incident_id bigint not null references public.incidents(id) on delete cascade,
  round integer not null,
  look integer not null default 1,            -- the first is by itself, and another when something else fails; somebody can ask for one too
  status text not null default 'waiting' check (status in ('waiting', 'looking', 'done', 'failed')),
  due_at timestamptz not null,
  taken_at timestamptz,                       -- when what it goes by was gathered up
  about_from timestamptz,                     -- it's about what's failed since then (null: about all of it)
  about text,                                 -- and the first of that, by name
  lease_until timestamptz,
  tries integer not null default 0,
  began_from timestamptz,                     -- it began somewhere between these two
  began_to timestamptz,
  timeline jsonb not null default '[]'::jsonb,    -- what changed around then, in order: [{ at, kind, words }]
  suspects jsonb not null default '[]'::jsonb,    -- which of it could be why, by rule, the likeliest first: [{ kind, words, why, score, at }]
  model text,                                 -- which Claude looked, or 'rules' when it was only ours
  tokens_in integer, tokens_out integer,
  cost numeric(8, 4),                         -- about what that came to, in US dollars
  asked_at timestamptz,                       -- when Claude was asked, and how many times (another server starts again when one stops half way), for how many a day
  asks integer not null default 0,
  sure text check (sure in ('likely', 'possible', 'cant_tell')),
  cause text check (char_length(cause) <= 700),
  because jsonb not null default '[]'::jsonb,     -- what it goes by, each shown to be there: [{ said, saw, from }]
  first jsonb not null default '[]'::jsonb,       -- what to do first
  words text check (char_length(words) <= 300),   -- why Claude didn't look, or couldn't say
  took_ms integer,
  ended_at timestamptz,
  verdict text check (verdict in ('right', 'partly', 'wrong')),
  verdict_note text check (char_length(verdict_note) <= 500),
  verdict_by uuid references public.profiles(id) on delete set null,
  verdict_at timestamptz,
  unique (incident_id, round, look)
);
create index if not exists incident_causes_open on public.incident_causes (due_at) where status in ('waiting', 'looking');
create index if not exists incident_causes_asked on public.incident_causes (asked_at desc) where asked_at is not null;
alter table public.incident_causes enable row level security;
revoke all on public.incident_causes from anon, authenticated;
grant select, insert, update, delete on public.incident_causes to service_role;

-- A moment's wait, so everything that's gone wrong at once is there to look at. Something else that starts failing while a problem's open is looked
-- into too: something small can keep one open for days. But not within half an hour of a look that came to an answer, which is most likely the answer
-- to that as well; and one that fails while it's being looked into waits to see whether it does (cause_save()).
create or replace function public.incident_cause_wanted() returns trigger
language plpgsql security definer set search_path = public as $$
declare c incident_causes%rowtype;
begin
  if new.status = 'resolved' then return null; end if;
  if tg_op = 'INSERT' or new.round <> old.round then
    delete from incident_causes where incident_id = new.id and round < new.round and status = 'waiting';
    insert into incident_causes (incident_id, round, due_at) values (new.id, new.round, now() + interval '20 seconds') on conflict (incident_id, round, look) do nothing;
  elsif (select jsonb_agg(x - 'over' order by n) from jsonb_array_elements(new.checks) with ordinality as k(x, n)) is distinct from (select jsonb_agg(x - 'over' order by n) from jsonb_array_elements(old.checks) with ordinality as k(x, n)) then
    select * into c from incident_causes where incident_id = new.id order by round desc, look desc limit 1;
    if c.status in ('done', 'failed') and (coalesce(c.sure, 'cant_tell') = 'cant_tell' or c.ended_at < now() - make_interval(mins => (early_limits() ->> 'again')::integer)) then
      insert into incident_causes (incident_id, round, look, due_at) values (new.id, c.round, c.look + 1, now() + interval '20 seconds') on conflict (incident_id, round, look) do nothing;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists zz_incidents_cause on public.incidents;
create trigger zz_incidents_cause after insert or update of round, checks on public.incidents for each row execute function public.incident_cause_wanted();

-- ---------- a problem that's open a while, and what breaks behind it ----------

-- There's one problem open at a time, and something small can keep it open for days. What breaks meanwhile is never lost behind it: it's told by its
-- own name, and so is that it's over (oncall_tick()).
alter table public.incidents add column if not exists round_at timestamptz;                -- when this round of telling people began: what was failing before it was told before
alter table public.incidents add column if not exists again boolean not null default false; -- what it's about has been told before

-- What members feel comes first: a problem's called by it, however many other things are failing.
create or replace function public.oncall_rank(p_key text) returns integer
language sql immutable set search_path = public as $$
  select case when p_key = 'journeys.all' then 0 when p_key like 'journeys.%' or p_key like 'rounds.%' or p_key like 'auctions.%' or p_key = 'website.up' then 1 else 2 end
$$;

-- What can wait until the morning does: a line on a statement, a backup to look at, something that's running out. No member feels any of them, and
-- there's nobody to ring at three in the morning. What our team's been told of already isn't over because it's got dark.
create or replace function public.oncall_waits(p_key text, p_now timestamptz default now()) returns boolean
language sql stable set search_path = public as $$
  select (extract(hour from p_now at time zone 'Australia/Brisbane') >= (early_limits() ->> 'nightFrom')::int or extract(hour from p_now at time zone 'Australia/Brisbane') < (early_limits() ->> 'nightTo')::int)
    and ((p_key like 'backups.%' and p_key <> 'backups.city') or p_key like 'money.%' or p_key like 'coming.%' or p_key in ('setup.business', 'setup.form9', 'setup.holidays', 'jobs.courier', 'jobs.reports'))
    and not exists (select 1 from incidents i, jsonb_array_elements(i.checks) x where i.status <> 'resolved' and x ->> 'key' = p_key and x ->> 'over' is null)
$$;

-- What's waiting for the morning just now, for the On call page.
create or replace function public.oncall_waiting(p_now timestamptz default now()) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(h.title order by h.since, h.key), '[]'::jsonb) from health_checks h where h.status = 'fail' and oncall_waits(h.key, p_now)
$$;

-- What whoever was told knows it by, now that it's over: the first of what they were told about, and how many more there were.
create or replace function public.oncall_over_title(i public.incidents) returns text
language sql stable set search_path = public as $$
  select coalesce((array_agg(x ->> 'title' order by n))[1], i.title) || case when count(*) > 1 then ' (and ' || count(*) - 1 || ' more)' else '' end
    from jsonb_array_elements(i.checks) with ordinality as k(x, n) where (x ->> 'at')::timestamptz >= coalesce(i.round_at, i.opened_at) and x ->> 'over' is null
$$;

-- (migration 103's: the text about something else breaking can be answered too, while nobody's on it)
create or replace function public.oncall_send(p_incident bigint, p_staff uuid, p_tag text, p_kind text, p_level int, p_note text,
  p_title text, p_body text, p_text boolean, p_at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare a record; v_sms boolean; v_key text := 'oncall:' || p_incident || ':' || p_tag || ':' || p_staff; v_title text := left(p_title, 160);
  v_meta jsonb := '{}'::jsonb;
begin
  select id, email, mobile, mobile_verified into a from profiles where id = p_staff and role = 'admin' and deleted_at is null;
  if not found then return 0; end if;
  if exists (select 1 from outbox where dedupe_key in (v_key || ':email', v_key || ':sms')) then return 0; end if;
  v_sms := p_text and a.mobile is not null and coalesce(a.mobile_verified, false);
  -- a page asks for a reply: its text says "Reply 4821 if you're on it" (when replies can come back)
  if p_kind = 'page' or (p_note = 'also' and exists (select 1 from incidents i where i.id = p_incident and i.status = 'open')) then
    select jsonb_build_object('reply_code', i.reply_code) into v_meta from incidents i where i.id = p_incident;
  end if;
  insert into notifications (user_id, kind, title, body, link, channels)
    values (a.id, 'health', v_title, p_body, '/admin/on-call', array_remove(array[case when v_sms then 'sms' end, case when a.email is not null then 'email' end], null));
  if a.email is not null then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      values (a.id, 'email', a.email, 'health', v_title, p_body, '/admin/on-call', v_key || ':email', 1) on conflict (dedupe_key) do nothing;
  end if;
  if v_sms then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, meta)
      values (a.id, 'sms', a.mobile, 'health', v_title, p_body, '/admin/on-call', v_key || ':sms', 1, coalesce(v_meta, '{}'::jsonb)) on conflict (dedupe_key) do nothing;
  end if;
  insert into incident_events (incident_id, at, kind, level, staff_id, by_text, by_email, note)
    values (p_incident, p_at, p_kind, p_level, a.id, v_sms, a.email is not null, p_note);
  return 1;
end $$;

-- (migration 101's: "Failing again" is said only of what has been told before)
create or replace function public.oncall_page(p_id bigint, p_level int, p_primary uuid, p_backup uuid, p_fail jsonb, p_texts boolean, p_now timestamptz)
returns int language plpgsql security definer set search_path = public as $$
declare lim jsonb := oncall_limits(); i incidents%rowtype; v_esc int := (lim ->> 'escalate')::int; v_first timestamptz;
  v_lead text; v_title text; v_head text; v_names text; v_tag text; v_sent int := 0; v_text boolean; r record; v_staff uuid[];
begin
  select * into i from incidents where id = p_id for update;
  v_head := case when i.again and i.level = 0 then 'Failing again: ' else 'Site problem: ' end;
  select oncall_names(array_agg(staff_label(x.staff_id) order by x.first)) into v_names
    from (select e.staff_id, min(e.at) as first from incident_events e where e.incident_id = i.id and e.kind = 'page' and e.staff_id is not null
          and e.note is distinct from 'repeat' group by e.staff_id) x;
  if p_level = 1 then
    v_staff := array[p_primary];
    v_title := v_head || i.title;
    v_lead := 'You''re on call. Open On call and press “I''m on it” so nobody else is woken. If nobody does within ' || v_esc || ' minutes, it goes to '
      || coalesce(staff_label(p_backup) || ', the backup', 'everyone on the team') || '.';
  elsif p_level = 2 then
    v_staff := array[p_backup];
    v_title := case when i.level = 0 then v_head else 'Nobody''s on it yet: ' end || i.title;
    v_lead := case when i.level = 0 then 'Nobody''s on call, so it''s come to you as the backup. Open On call'
                   else 'It went to ' || coalesce(v_names, 'the person on call') || ' ' || v_esc || ' minutes ago and nobody has said they''re on it. You''re the backup: open On call' end
      || ' and press “I''m on it”. If nobody does within ' || v_esc || ' minutes, it goes to everyone on the team.';
  else
    select array_agg(id order by id) into v_staff from (select id from profiles where role = 'admin' and deleted_at is null and suspended_at is null
      order by id limit (lim ->> 'everyone')::int) x;
    if p_level = 3 then
      v_title := case when i.level = 0 then v_head else 'Nobody''s on it yet: ' end || i.title;
      v_lead := case when i.level = 0 then 'Nobody''s on call, so this has gone to everyone on the team.'
                     else 'It went to ' || coalesce(v_names, 'the person on call') || ' and nobody has said they''re on it, so it''s gone to everyone on the team.' end
        || ' Open On call and press “I''m on it” so the others know.';
    else
      select min(e.at) into v_first from incident_events e where e.incident_id = i.id and e.kind = 'page';
      v_title := 'Still nobody on it: ' || i.title;
      v_lead := 'It''s been ' || oncall_duration(p_now - coalesce(v_first, i.opened_at)) || ' and nobody has said they''re on it. Open On call and press “I''m on it” so the others know.';
    end if;
  end if;
  v_tag := 'p' || p_level || '.' || case when p_level = 4 then i.repeats + 1 else 0 end || '.r' || i.round;
  v_text := p_level in (1, 2) or p_texts; -- the person on call and the backup agreed to be texted; everyone else as the setting says
  for r in select distinct u from unnest(coalesce(v_staff, '{}'::uuid[])) as t(u) where u is not null loop
    v_sent := v_sent + oncall_send(i.id, r.u, v_tag, 'page', least(p_level, 3), case when p_level = 4 then 'repeat' end, v_title,
      oncall_failing_text(p_fail) || E'\n\n' || v_lead, v_text, p_now);
  end loop;
  update incidents set level = least(p_level, 3), repeats = case when p_level = 4 then repeats + 1 else repeats end, paged_at = p_now where id = i.id;
  return v_sent;
end $$;

-- (migration 101's, for a problem that stays open a while)
create or replace function public.oncall_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lim jsonb := oncall_limits(); s jsonb; v_alerts boolean; v_texts boolean;
  v_primary uuid; v_backup uuid; inc incidents%rowtype; v_fail jsonb; v_n int; v_fixed_at timestamptz;
  v_sent int := 0; v_to int; v_body text; c jsonb; r record; v_p1 uuid; lim_early jsonb := early_limits(); v_mine boolean;
  v_new jsonb; v_own jsonb; v_last timestamptz; v_title text;
begin
  -- one at a time (each website's Site health can run it)
  perform pg_advisory_xact_lock(hashtext('oncall_tick'));
  select value into s from settings where key = 'health';
  v_alerts := coalesce((s ->> 'alerts')::boolean, true);
  v_texts := coalesce((s ->> 'sms')::boolean, true);
  select o.staff_id into v_primary from oncall_now(p_now) o where o.role = 'primary';
  select o.staff_id into v_backup from oncall_now(p_now) o where o.role = 'backup';
  select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'title', h.title, 'detail', h.detail) order by oncall_rank(h.key), h.since, h.key), '[]'::jsonb)
    into v_fail from health_checks h where h.status = 'fail' and not oncall_waits(h.key, p_now);
  v_n := jsonb_array_length(v_fail);
  select * into inc from incidents where status <> 'resolved' order by id desc limit 1 for update;

  if v_n = 0 then
    if inc.id is not null then
      -- nothing fails: fixed, and everyone who was told hears it (by email: nobody's woken for good news)
      update incidents set status = 'resolved', resolved_at = p_now where id = inc.id returning * into inc;
      insert into incident_events (incident_id, at, kind) values (inc.id, p_now, 'resolved');
      if v_alerts then
        v_body := 'It''s back to normal: ' || (select string_agg(x ->> 'title', '; ' order by n) from jsonb_array_elements(inc.checks) with ordinality as t(x, n) where x ->> 'over' is null)
          || '. It was failing for ' || oncall_duration(p_now - inc.opened_at) || '.'
          || case when inc.ack_by is not null then ' ' || staff_label(inc.ack_by) || ' was on it.' else '' end;
        for r in select distinct e.staff_id from incident_events e where e.incident_id = inc.id and e.kind in ('page', 'ack') and e.staff_id is not null loop
          v_sent := v_sent + oncall_send(inc.id, r.staff_id, 'fixed.r' || inc.round, 'told', null, 'fixed', 'Fixed: ' || oncall_over_title(inc), v_body, false, p_now);
        end loop;
      end if;
    end if;
  else
    if inc.id is null then
      -- failing again within half an hour of being fixed: the same problem, opened again (so a check that flips on and off
      -- never starts a new one every few minutes); else a new one, as it is when it's something else that's failing now
      select * into inc from incidents where status = 'resolved' and resolved_at > p_now - make_interval(mins => (lim ->> 'reopen')::int)
        and exists (select 1 from jsonb_array_elements(checks) z join jsonb_array_elements(v_fail) f on f ->> 'key' = z ->> 'key')
        order by id desc limit 1 for update;
      if inc.id is not null then
        v_fixed_at := inc.resolved_at;
        -- "I'm on it" holds for an hour: after that it's told from the start. It goes by the name of something that's failing now
        v_mine := coalesce(inc.ack_at >= p_now - make_interval(mins => (lim_early ->> 'stale')::int), false);
        update incidents i set status = case when v_mine then 'acknowledged' else 'open' end, resolved_at = null,
            reopened = reopened + 1, round = round + 1, round_at = p_now,
            again = exists (select 1 from jsonb_array_elements(i.checks) z join jsonb_array_elements(v_fail) f on f ->> 'key' = z ->> 'key'
              where z ->> 'key' = v_fail -> 0 ->> 'key' or (z ->> 'title' = i.title and oncall_rank(z ->> 'key') <= oncall_rank(v_fail -> 0 ->> 'key'))),
            level = case when v_mine then level else 0 end, repeats = case when v_mine then repeats else 0 end,
            ack_at = case when v_mine then ack_at end, ack_by = case when v_mine then ack_by end,
            title = case when exists (select 1 from jsonb_array_elements(i.checks) z join jsonb_array_elements(v_fail) f on f ->> 'key' = z ->> 'key'
              where z ->> 'title' = i.title and oncall_rank(z ->> 'key') <= oncall_rank(v_fail -> 0 ->> 'key')) then i.title else v_fail -> 0 ->> 'title' end,
            checks = (select jsonb_agg(case when exists (select 1 from jsonb_array_elements(v_fail) f where f ->> 'key' = z ->> 'key') then z - 'over' || jsonb_build_object('at', p_now) else z end order by n)
              from jsonb_array_elements(i.checks) with ordinality as k(z, n))
          where id = inc.id returning * into inc;
        insert into incident_events (incident_id, at, kind, note) values (inc.id, p_now, 'again', v_fail -> 0 ->> 'title');
        if inc.status = 'acknowledged' and v_alerts then
          v_body := oncall_failing_text(v_fail) || E'\n\nIt was fixed ' || oncall_duration(p_now - v_fixed_at) || ' ago and has failed again. '
            || staff_label(inc.ack_by) || ' was on it, so it''s gone to them' || case when v_primary is not null and v_primary <> inc.ack_by
              then ' and to ' || staff_label(v_primary) || ', who''s on call' else '' end || '.';
          for r in select distinct u from unnest(array[inc.ack_by, v_primary]) as t(u) where u is not null loop
            v_sent := v_sent + oncall_send(inc.id, r.u, 'again.r' || inc.round, 'told', null, 'again', case when inc.again then 'Failing again: ' else 'Also failing: ' end || inc.title, v_body, true, p_now);
          end loop;
        end if;
      else
        insert into incidents (title, checks, opened_at, round_at)
          values (v_fail -> 0 ->> 'title', (select jsonb_agg(jsonb_build_object('key', x ->> 'key', 'title', x ->> 'title', 'at', p_now) order by n)
                                            from jsonb_array_elements(v_fail) with ordinality as t(x, n)), p_now, p_now)
          returning * into inc;
        insert into incident_events (incident_id, at, kind, note) values (inc.id, p_now, 'opened', inc.title);
      end if;
    end if;
    -- what has started failing since: added, and told. One that was put right and has failed again is said again once it's half an hour since they heard
    -- of it, or at once when they've been told it was over
    select coalesce(jsonb_agg(f || jsonb_build_object('again', z.at is not null) order by n), '[]'::jsonb) into v_new
      from jsonb_array_elements(v_fail) with ordinality as t(f, n) join health_checks h on h.key = f ->> 'key'
      left join lateral (select (x ->> 'at')::timestamptz as at, (x ->> 'over')::timestamptz as over from jsonb_array_elements(inc.checks) x where x ->> 'key' = f ->> 'key') z on true
      where z.at is null or h.since > coalesce(z.over, z.at + make_interval(mins => (lim_early ->> 'again')::int));
    if jsonb_array_length(v_new) > 0 then
      c := v_new -> 0;
      select max((x ->> 'at')::timestamptz) into v_last from jsonb_array_elements(inc.checks) x where not exists (select 1 from jsonb_array_elements(v_new) w where w ->> 'key' = x ->> 'key');
      update incidents set checks = (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from jsonb_array_elements(checks) with ordinality as k(x, n) where not exists (select 1 from jsonb_array_elements(v_new) w where w ->> 'key' = x ->> 'key'))
          || (select jsonb_agg(jsonb_build_object('key', w ->> 'key', 'title', w ->> 'title', 'at', p_now) order by n) from jsonb_array_elements(v_new) with ordinality as k(w, n))
        where id = inc.id returning * into inc;
      insert into incident_events (incident_id, at, kind, note) select inc.id, p_now, 'check', w ->> 'title' from jsonb_array_elements(v_new) with ordinality as k(w, n) order by n;
      if (inc.status = 'acknowledged' and inc.ack_at < p_now - make_interval(mins => (lim_early ->> 'stale')::int))
         or (inc.status = 'open' and inc.level > 0 and (coalesce(v_last, '-infinity') < p_now - make_interval(mins => (lim_early ->> 'again')::int) or (inc.level = 3 and inc.repeats >= (lim ->> 'repeats')::int))) then
        -- somebody's on something else, and said so over an hour ago; or nobody's on what has been failing a while, or has answered about it: this is told
        -- the way anything new is, from the start, and by its own name
        update incidents set status = 'open', title = c ->> 'title', ack_at = null, ack_by = null, level = 0, repeats = 0, round = round + 1, round_at = p_now, again = (c ->> 'again')::boolean
          where id = inc.id returning * into inc;
      elsif v_alerts and (inc.status = 'acknowledged' or inc.level > 0) then
        -- most likely part of what they've been told of: whoever's on it hears, and the person on call; and while nobody is, everyone who's been told so far
        v_title := case when (c ->> 'again')::boolean then 'Failing again: ' else 'Also failing: ' end || (c ->> 'title') || case when jsonb_array_length(v_new) > 1 then ' (and ' || jsonb_array_length(v_new) - 1 || ' more)' else '' end;
        v_body := oncall_failing_text(v_new) || E'\n\n' || case when inc.status = 'acknowledged' then 'It''s part of the problem ' || staff_label(inc.ack_by) || ' is on' else 'It''s part of a problem nobody has said they''re on' end
          || ' (it started with: ' || inc.title || ').' || case when inc.status = 'open' then ' Open On call and press “I''m on it” so the others know.' else '' end;
        for r in select distinct u from (select unnest(array[inc.ack_by, v_primary]) as u where inc.status = 'acknowledged'
            union all select e.staff_id from incident_events e where inc.status = 'open' and e.incident_id = inc.id and e.kind = 'page' and e.at >= coalesce(inc.round_at, inc.opened_at)) t where u is not null loop
          v_sent := v_sent + oncall_send(inc.id, r.u, 'also.' || (c ->> 'key') || '.r' || inc.round || case when (c ->> 'again')::boolean then '.' || extract(epoch from p_now)::bigint else '' end, 'told', null, 'also', v_title, v_body, true, p_now);
        end loop;
      end if;
    end if;
    -- what this round of telling people is about (what was failing before it was told before), which is said first
    select coalesce(jsonb_agg(x order by oncall_rank(x ->> 'key'), n), '[]'::jsonb) into v_own
      from jsonb_array_elements(inc.checks) with ordinality as k(x, n) where (x ->> 'at')::timestamptz >= coalesce(inc.round_at, inc.opened_at) and exists (select 1 from jsonb_array_elements(v_fail) f where f ->> 'key' = x ->> 'key');
    if jsonb_array_length(v_own) = 0 then
      -- it's over, and only what was failing before it still is: whoever was told hears so, and nobody's told of the rest all over again
      v_title := oncall_over_title(inc);
      if v_alerts then
        v_body := 'It''s back to normal: ' || (select string_agg(x ->> 'title', '; ' order by n) from jsonb_array_elements(inc.checks) with ordinality as k(x, n) where (x ->> 'at')::timestamptz >= inc.round_at)
          || '. It was failing for ' || oncall_duration(p_now - inc.round_at) || E'.\n\nStill failing, as it was before: ' || (select string_agg(f ->> 'title', '; ' order by n) from jsonb_array_elements(v_fail) with ordinality as k(f, n)) || '.';
        for r in select distinct e.staff_id from incident_events e where e.incident_id = inc.id and e.kind in ('page', 'ack') and e.staff_id is not null and e.at >= inc.round_at loop
          v_sent := v_sent + oncall_send(inc.id, r.staff_id, 'over.r' || inc.round, 'told', null, 'fixed', 'Fixed: ' || v_title, v_body, false, p_now);
        end loop;
      end if;
      insert into incident_events (incident_id, at, kind, note) values (inc.id, p_now, 'resolved', v_title);
      update incidents set level = 3, repeats = (lim ->> 'repeats')::int, round_at = opened_at, again = false,
          title = (select x ->> 'title' from jsonb_array_elements(checks) with ordinality as k(x, n) where exists (select 1 from jsonb_array_elements(v_fail) f where f ->> 'key' = x ->> 'key') order by oncall_rank(x ->> 'key'), n limit 1),
          checks = (select jsonb_agg(case when (x ->> 'at')::timestamptz >= inc.round_at then x || jsonb_build_object('over', p_now) else x end order by n) from jsonb_array_elements(checks) with ordinality as k(x, n))
        where id = inc.id returning * into inc;
    else
      if not exists (select 1 from jsonb_array_elements(v_own) x where x ->> 'title' = inc.title and oncall_rank(x ->> 'key') <= oncall_rank(v_own -> 0 ->> 'key')) then
        -- (what it was called by is over, or members feel something else that isn't)
        update incidents set title = v_own -> 0 ->> 'title' where id = inc.id returning * into inc;
      end if;
      v_fail := (select jsonb_agg(f order by (select x ->> 'title' = inc.title from jsonb_array_elements(v_own) x where x ->> 'key' = f ->> 'key') desc nulls last, n) from jsonb_array_elements(v_fail) with ordinality as k(f, n));
    end if;
    -- while nobody's on it: the person on call, then the backup, then everyone, 10 minutes apart; everyone again every
    -- 30 minutes, 3 more times
    if inc.status = 'open' and v_alerts then
      select e.staff_id into v_p1 from incident_events e where e.incident_id = inc.id and e.kind = 'page' and e.level = 1 order by e.at desc limit 1;
      v_to := case
        when inc.level = 0 then case when v_primary is not null then 1 when v_backup is not null then 2 else 3 end
        when inc.level in (1, 2) and inc.paged_at <= p_now - make_interval(mins => (lim ->> 'escalate')::int)
          then case when inc.level = 1 and v_backup is not null and v_backup is distinct from v_p1 then 2 else 3 end
        when inc.level = 3 and inc.repeats < (lim ->> 'repeats')::int and inc.paged_at <= p_now - make_interval(mins => (lim ->> 'repeat')::int) then 4
      end;
      if v_to is not null then
        v_sent := v_sent + oncall_page(inc.id, v_to, v_primary, v_backup, v_fail, v_texts, p_now);
        select * into inc from incidents where id = inc.id;
      end if;
    end if;
  end if;

  -- what Site health says about the rota (oncall.cover): nothing until it's been used
  insert into health_marks (key, at, value) values ('oncall', p_now, jsonb_build_object(
      'used', exists (select 1 from oncall_shifts where ends_at > p_now - interval '30 days'),
      'primary', v_primary is not null, 'backup', v_backup is not null,
      'texts', coalesce((select p.mobile is not null and coalesce(p.mobile_verified, false) from profiles p where p.id = v_primary), false),
      'open', case when inc.status in ('open', 'acknowledged') then inc.id end,
      'acked', coalesce(inc.status = 'acknowledged', false)))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return jsonb_build_object('paged', v_sent, 'incident', inc.id, 'status', inc.status, 'level', inc.level);
end $$;

-- A problem as the On call page shows it: migration 103's, with when what it's called by began, what's failing first, what's new before what was
-- failing already, since when, how it's looking, and the button that fixes it, when there is one.
create or replace function public.oncall_incident_doc(p_id bigint, p_me uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim jsonb := oncall_limits(); i incidents%rowtype; v_next jsonb; v_backup uuid; v_p1 uuid;
begin
  select * into i from incidents where id = p_id;
  if not found then return null; end if;
  if i.status = 'open' and i.level > 0 then
    select o.staff_id into v_backup from oncall_now(now()) o where o.role = 'backup';
    select e.staff_id into v_p1 from incident_events e where e.incident_id = i.id and e.kind = 'page' and e.level = 1 order by e.at desc limit 1;
    v_next := case
      when i.level in (1, 2) then jsonb_build_object('at', i.paged_at + make_interval(mins => (lim ->> 'escalate')::int),
        'level', case when i.level = 1 and v_backup is not null and v_backup is distinct from v_p1 then 2 else 3 end,
        'name', case when i.level = 1 and v_backup is not null and v_backup is distinct from v_p1 then staff_label(v_backup) end)
      when i.repeats < (lim ->> 'repeats')::int then jsonb_build_object('at', i.paged_at + make_interval(mins => (lim ->> 'repeat')::int), 'level', 3, 'name', null)
    end;
  end if;
  return jsonb_build_object('id', i.id, 'status', i.status, 'title', i.title, 'opened_at', i.opened_at, 'began', coalesce(i.round_at, i.opened_at), 'level', i.level, 'repeats', i.repeats,
    'paged_at', i.paged_at, 'reopened', i.reopened, 'resolved_at', i.resolved_at, 'next', v_next,
    'ack', case when i.ack_at is not null then jsonb_build_object('name', staff_label(i.ack_by), 'me', i.ack_by = p_me, 'at', i.ack_at,
             'how', case when (select e.note from incident_events e where e.incident_id = i.id and e.kind = 'ack' order by e.at desc, e.id desc limit 1) = 'text'
                         then 'text' else 'site' end) end,
    'checks', (select coalesce(jsonb_agg(jsonb_build_object('key', x ->> 'key', 'title', coalesce(h.title, x ->> 'title'), 'at', x ->> 'at',
                 'failing', coalesce(h.status = 'fail', false), 'since', case when h.status = 'fail' then h.since end, 'detail', case when h.status = 'fail' then h.detail end, 'fix', h.fix, 'action', h.action)
                 order by coalesce(h.status = 'fail', false) desc, (x ->> 'at')::timestamptz >= coalesce(i.round_at, i.opened_at) desc, oncall_rank(x ->> 'key'), n), '[]'::jsonb)
               from jsonb_array_elements(i.checks) with ordinality as t(x, n) left join health_checks h on h.key = x ->> 'key'),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'level', e.level, 'name', staff_label(e.staff_id),
                 'me', e.staff_id = p_me, 'text', e.by_text, 'email', e.by_email, 'note', e.note) order by e.at, e.id), '[]'::jsonb)
               from incident_events e where e.incident_id = i.id));
end $$;

-- Everything we keep a record of that changed around a problem, and how things stand. Something small can have been failing for days: once anything
-- has failed since p_after (the last look), it's about that, and whatever went in the half hour before it, with the rest set apart.
create or replace function public.incident_facts(p_incident bigint, p_now timestamptz default now(), p_after timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i incidents%rowtype; v_from timestamptz; v_first timestamptz; v_old text[]; v_title text;
begin
  select * into i from incidents where id = p_incident;
  if not found then return null; end if;
  select min((x ->> 'at')::timestamptz) into v_first from jsonb_array_elements(i.checks) x where (x ->> 'at')::timestamptz > p_after;
  select coalesce(array_agg(x ->> 'key'), '{}') into v_old from jsonb_array_elements(i.checks) x where (x ->> 'at')::timestamptz < v_first - interval '30 minutes';
  select (x ->> 'at')::timestamptz, x ->> 'title' into v_from, v_title from jsonb_array_elements(i.checks) with ordinality as k(x, n) where v_first is not null and x ->> 'key' <> all (v_old) order by 1, n limit 1;
  -- (what happened before this time round, when it's opened again)
  v_from := coalesce(v_from, (select max(e.at) from incident_events e where e.incident_id = i.id and e.kind in ('opened', 'again')), i.opened_at) - interval '6 hours';
  return jsonb_build_object('at', p_now, 'incident', jsonb_build_object('id', i.id, 'title', coalesce(v_title, i.title), 'opened_at', v_from + interval '6 hours', 'round', i.round, 'status', i.status),
    'failing', (select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'area', h.area, 'title', h.title, 'detail', h.detail, 'since', h.since) order by h.since, h.key), '[]'::jsonb) from health_checks h where h.status = 'fail' and h.key <> all (v_old) and not oncall_waits(h.key, p_now)),
    'older', (select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'area', h.area, 'title', h.title, 'detail', h.detail, 'since', h.since) order by h.since, h.key), '[]'::jsonb) from health_checks h where h.status = 'fail' and (h.key = any (v_old) or oncall_waits(h.key, p_now))),
    'was', (select coalesce(jsonb_agg(x order by n), '[]'::jsonb) from jsonb_array_elements(i.checks) with ordinality as k(x, n) where x ->> 'key' <> all (v_old)),
    'warnings', (select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'area', h.area, 'title', h.title, 'detail', h.detail, 'since', h.since) order by h.since desc), '[]'::jsonb)
                 from (select * from health_checks where status = 'warn' order by since desc limit 20) h),
    'journeys', journey_look(p_now) -> 'journeys',
    'updates', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'release', left(u.release, 7), 'whole', u.release, 'over', left(u.took_over, 7), 'over_whole', u.took_over, 'what', u.what, 'changes', to_jsonb(u.changes), 'by', u.asked_by, 'started_at', u.started_at,
                    'ended_at', u.ended_at, 'status', u.status, 'step', u.step, 'share', u.share, 'why', u.why,
                    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'service', e.service, 'words', e.words) order by e.id), '[]'::jsonb) from update_events e where e.update_id = u.id)) order by u.id desc), '[]'::jsonb)
                from (select * from updates where started_at is not null and coalesce(ended_at, p_now) > p_now - interval '3 days' order by id desc limit 5) u),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('service', s.service, 'version', s.version, 'asked', s.asked, 'failed', s.failed) order by s.service, s.asked desc), '[]'::jsonb)
                 from (select service, version, sum(asked) as asked, sum(failed) as failed from version_slots where at > p_now - interval '20 minutes' group by 1, 2) s),
    'changed', (select coalesce(jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'target', a.target, 'detail', a.detail, 'who', coalesce(staff_label(a.actor), 'the server')) order by a.at desc), '[]'::jsonb)
                from (select * from admin_audit where at between v_from and p_now and action not like 'refused%' and coalesce(outcome, 'ok') <> 'role' order by at desc limit 60) a),
    'companies', (select coalesce(jsonb_agg(jsonb_build_object('company', o.company, 'from', o.from_at, 'to', o.to_at, 'calls', o.calls, 'why', o.why) order by o.from_at desc), '[]'::jsonb)
                  from (select * from outside_spells where coalesce(to_at, seen_at, p_now) > v_from order by from_at desc limit 20) o),
    'servers', servers_gone(p_now),
    'errors', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'source', e.source, 'name', e.name, 'message', left(e.message, 300), 'route', e.route, 'count', e.count, 'first_seen', e.first_seen, 'last_seen', e.last_seen,
                    'release', case when e.source = 'app' then e.release else left(e.release, 7) end, 'first_release', left(e.first_release, 7), 'hour', (select coalesce(sum(h.n), 0) from app_error_hours h where h.error_id = e.id and h.hour > p_now - interval '2 hours')) order by e.first_seen desc), '[]'::jsonb)
               from (select * from app_errors where last_seen > v_from + interval '5 hours 30 minutes' and status <> 'ignored' order by (first_seen > v_from + interval '3 hours') desc, last_seen desc limit 20) e),
    'checks', (select coalesce(jsonb_agg(jsonb_build_object('at', v.at, 'key', v.key, 'from', v.from_status, 'to', v.to_status, 'title', v.title) order by v.at desc), '[]'::jsonb)
               from (select * from health_events where at > v_from order by at desc limit 60) v),
    'clock', (select coalesce(jsonb_agg(jsonb_build_object('at', c.started_at, 'job', c.job, 'failed', to_jsonb(c.failed)) order by c.started_at desc), '[]'::jsonb)
              from (select * from clock_runs where not ok and started_at > v_from + interval '4 hours' order by started_at desc limit 20) c),
    'outages', (select coalesce(jsonb_agg(jsonb_build_object('from', o.from_at, 'to', o.to_at, 'minutes', o.minutes) order by o.from_at desc), '[]'::jsonb) from outages o where o.noticed_at > v_from),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object('kind', m.kind, 'to', m.to_city, 'at', m.asked_at, 'status', m.status, 'ended_at', m.ended_at) order by m.asked_at desc), '[]'::jsonb) from city_moves m where m.asked_at > p_now - interval '1 day'),
    'database', jsonb_build_object('connections', (select count(*) from pg_stat_activity), 'most', current_setting('max_connections')::integer, 'busy', db_activity(),
                  'waiting', (select count(*) from pg_stat_activity where wait_event_type = 'Lock'), 'holding', db_holding()),
    'rounds', (select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'ok', r.ok, 'ms', r.ms, 'steps', r.steps) order by r.at desc), '[]'::jsonb) from (select * from rounds where at > v_from order by at desc limit 6) r),
    -- how the last ones turned out, so it learns from them
    'before', (select coalesce(jsonb_agg(jsonb_build_object('at', b.opened_at, 'title', b.title, 'cause', b.cause, 'sure', b.sure, 'verdict', b.verdict, 'note', b.verdict_note) order by b.opened_at desc), '[]'::jsonb)
               from (select n.opened_at, coalesce(c.about, n.title) as title, c.cause, c.sure, c.verdict, c.verdict_note from incident_causes c join incidents n on n.id = c.incident_id
                     where c.verdict is not null and c.incident_id <> i.id order by c.verdict_at desc limit 8) b));
end $$;

-- The next one to look into, ours for a few minutes: nothing for one that's hours old, or that's been fixed while it waited. It's about what's failed
-- since the last look at the same problem; or, when nothing has, about what that one was.
create or replace function public.cause_take(p_seconds integer default 420, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c incident_causes%rowtype; l incident_causes%rowtype; v_facts jsonb;
begin
  update incident_causes set status = 'failed', words = 'It took too long, three times over.', ended_at = p_now where status = 'looking' and lease_until < p_now and tries >= 3;
  select * into c from incident_causes where ((status = 'waiting' and due_at <= p_now) or (status = 'looking' and lease_until < p_now)) and due_at > p_now - interval '6 hours'
    order by due_at limit 1 for update skip locked;
  if not found then return null; end if;
  select * into l from incident_causes where incident_id = c.incident_id and id <> c.id and taken_at is not null order by taken_at desc limit 1;
  c.about_from := case when exists (select 1 from incidents i, jsonb_array_elements(i.checks) x where i.id = c.incident_id and (x ->> 'at')::timestamptz > l.taken_at) then l.taken_at else l.about_from end;
  v_facts := incident_facts(c.incident_id, p_now, c.about_from);
  update incident_causes set status = 'looking', tries = tries + 1, taken_at = p_now, about_from = c.about_from, about = left(v_facts #>> '{incident,title}', 300), lease_until = p_now + make_interval(secs => p_seconds) where id = c.id returning * into c;
  return jsonb_build_object('id', c.id, 'tries', c.tries, 'today', (select coalesce(sum(asks), 0) from incident_causes where asked_at > p_now - interval '1 day'), 'facts', v_facts);
end $$;

-- What's been found so far (each part as it's found, so the page has it straight away), and at the end a word to whoever was paged:
-- by email, and by text to anyone who was texted when it's likely, since that's worth having in your hand on the way to a computer.
create or replace function public.cause_save(p_id bigint, p jsonb, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c incident_causes%rowtype; i incidents%rowtype; r record; n integer := 0; v_body text;
begin
  update incident_causes set
      began_from = coalesce((p ->> 'began_from')::timestamptz, began_from), began_to = coalesce((p ->> 'began_to')::timestamptz, began_to),
      timeline = coalesce(p -> 'timeline', timeline), suspects = coalesce(p -> 'suspects', suspects), model = coalesce(p ->> 'model', model),
      asked_at = coalesce((p ->> 'asked_at')::timestamptz, asked_at), asks = asks + case when p ? 'asked_at' then 1 else 0 end, tokens_in = coalesce((p ->> 'tokens_in')::integer, tokens_in), tokens_out = coalesce((p ->> 'tokens_out')::integer, tokens_out), cost = coalesce((p ->> 'cost')::numeric, cost),
      sure = coalesce(p ->> 'sure', sure), cause = coalesce(left(p ->> 'cause', 700), cause), because = coalesce(p -> 'because', because), first = coalesce(p -> 'first', first),
      words = coalesce(left(p ->> 'words', 300), words), took_ms = coalesce((p ->> 'took_ms')::integer, took_ms),
      status = coalesce(p ->> 'status', status), ended_at = case when p ->> 'status' in ('done', 'failed') then p_now else ended_at end
    where id = p_id returning * into c;
  if not found then return null; end if;
  -- something else failed while it was looking, and it couldn't tell: there's more to go on now
  if p ->> 'status' in ('done', 'failed') and coalesce(c.sure, 'cant_tell') = 'cant_tell' then
    insert into incident_causes (incident_id, round, look, due_at) select c.incident_id, c.round, c.look + 1, p_now + interval '20 seconds' from incidents n
      where n.id = c.incident_id and n.status <> 'resolved' and n.round = c.round and exists (select 1 from jsonb_array_elements(n.checks) x where (x ->> 'at')::timestamptz > c.taken_at)
      on conflict (incident_id, round, look) do nothing;
  end if;
  if c.status = 'done' and p ->> 'status' = 'done' and c.sure in ('likely', 'possible') and c.cause is not null and coalesce((select (value ->> 'alerts')::boolean from settings where key = 'health'), true) then
    select * into i from incidents where id = c.incident_id;
    v_body := coalesce('This is about: ' || c.about || E'.\n\n', '') || case when c.sure = 'likely' then 'What probably did it: ' else 'What might have done it: ' end || c.cause
      || case when jsonb_array_length(c.because) > 0 then E'\n\nWhat that goes by:\n' || (select string_agg('• ' || (b ->> 'said'), E'\n' order by o) from jsonb_array_elements(c.because) with ordinality as t(b, o)) else '' end
      || case when jsonb_array_length(c.first) > 0 then E'\n\nWhat to try first:\n' || (select string_agg('• ' || (f #>> '{}'), E'\n' order by o) from jsonb_array_elements(c.first) with ordinality as t(f, o)) else '' end
      || case when c.model = 'rules' then E'\n\nThis is only by our own rules, from what changed just before it: check it before you do anything. Nothing''s been changed.'
           else E'\n\nClaude worked this out by itself from our own records, and it''s often wrong: check it before you do anything. Nothing''s been changed.' end;
    for r in select e.staff_id, bool_or(e.by_text) as texted from incident_events e where e.incident_id = i.id and e.kind in ('page', 'ack') and e.staff_id is not null group by e.staff_id loop
      n := n + oncall_send(i.id, r.staff_id, 'cause.r' || c.round || case when c.look > 1 then '.' || c.look else '' end, 'told', null, 'cause', case when c.sure = 'likely' then 'Probably: ' else 'Perhaps: ' end || left(coalesce(p ->> 'short', c.cause), 120), v_body,
        c.sure = 'likely' and r.texted and i.status <> 'resolved', p_now);
    end loop;
  end if;
  return jsonb_build_object('id', c.id, 'status', c.status, 'told', n);
end $$;

create or replace function public.cause_doc(c public.incident_causes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'incident', c.incident_id, 'round', c.round, 'look', c.look, 'about', c.about, 'status', c.status, 'began_from', c.began_from, 'began_to', c.began_to, 'timeline', c.timeline, 'suspects', c.suspects,
    'model', c.model, 'tokens_in', c.tokens_in, 'tokens_out', c.tokens_out, 'cost', c.cost, 'sure', c.sure, 'cause', c.cause, 'because', c.because, 'first', c.first, 'words', c.words, 'took_ms', c.took_ms, 'ended_at', c.ended_at,
    'verdict', case when c.verdict is null then null else jsonb_build_object('said', c.verdict, 'note', c.verdict_note, 'by', staff_label(c.verdict_by), 'at', c.verdict_at) end)
$$;

create or replace function public.admin_incident_cause(p_incident bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return (select cause_doc(c) from incident_causes c where c.incident_id = p_incident order by c.round desc, c.look desc limit 1);
end $$;

-- Another look, when more has come to light (or the first couldn't be finished), from what's there now. Each is kept, with what it cost
-- and what was said of it, and counts towards how many Claude's asked in a day.
create or replace function public.admin_cause_again(p_incident bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c incident_causes%rowtype; i incidents%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into i from incidents where id = p_incident;
  if not found then raise exception 'early:there''s no problem by that number'; end if;
  if i.status = 'resolved' and i.resolved_at < now() - interval '1 day' then raise exception 'early:that one was over a day ago: there''s nothing left to look at'; end if;
  perform pg_advisory_xact_lock(hashtext('cause:' || i.id));
  if exists (select 1 from incident_causes where incident_id = i.id and status in ('waiting', 'looking')) then raise exception 'early:it''s being looked into now'; end if;
  insert into incident_causes (incident_id, round, look, due_at) values (i.id, i.round, coalesce((select max(look) from incident_causes where incident_id = i.id and round = i.round), 0) + 1, now()) returning * into c;
  return cause_doc(c);
end $$;

-- Whether that was it, from whoever fixed it: how much it's worth listening to is worked out from these.
create or replace function public.admin_cause_verdict(p_id bigint, p_verdict text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c incident_causes%rowtype; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_verdict not in ('right', 'partly', 'wrong') then raise exception 'early:say whether that was it'; end if;
  if char_length(coalesce(v_note, '')) > 500 then raise exception 'early:keep it to 500 characters'; end if;
  if p_verdict <> 'right' and char_length(coalesce(v_note, '')) < 5 then raise exception 'early:say what it really was, so the next one''s better'; end if;
  update incident_causes set verdict = p_verdict, verdict_note = v_note, verdict_by = auth.uid(), verdict_at = now() where id = p_id and status = 'done' returning * into c;
  if not found then raise exception 'early:there''s nothing there to say that about'; end if;
  return cause_doc(c);
end $$;

-- ---------- 7. turning a part off, and on again ----------

create or replace function public.admin_switch(p_key text, p_on boolean, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_at jsonb := early_switches() -> p_key; v_why text := btrim(coalesce(p_why, ''));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_at is null or p_on is null then raise exception 'early:there''s no switch like that'; end if;
  if char_length(v_why) not between 5 and 300 then raise exception 'reason_needed'; end if;
  insert into settings (key, value) values (v_at ->> 0, jsonb_build_object(v_at ->> 1, p_on)) on conflict (key) do update set value = settings.value || jsonb_build_object(v_at ->> 1, p_on);
  insert into settings (key, value) values ('switches', jsonb_build_object('said', jsonb_build_object(p_key, jsonb_build_object('on', p_on, 'why', v_why, 'at', now(), 'by', staff_label(auth.uid())))))
    on conflict (key) do update set value = settings.value || jsonb_build_object('said', coalesce(settings.value -> 'said', '{}'::jsonb) || jsonb_build_object(p_key, jsonb_build_object('on', p_on, 'why', v_why, 'at', now(), 'by', staff_label(auth.uid()))));
  return jsonb_build_object('key', p_key, 'on', p_on);
end $$;

-- ---------- 8. the staff page ----------

create or replace function public.admin_early() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Australia/Brisbane')::date;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object('at', now(),
    'checks', (select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'area', h.area, 'status', h.status, 'title', h.title, 'detail', h.detail, 'fix', h.fix, 'since', h.since, 'value', h.value) order by h.key), '[]'::jsonb)
               from health_checks h where h.key like 'journeys.%' or h.key like 'rounds.%' or h.key like 'coming.%' or h.key = 'website.servers'),
    'since', (select min(at) from journey_slots),
    'weeks', (select max(weeks) from journey_usual),
    -- each thing people do: the last hour a minute at a time, and each day of the last thirty
    'journeys', (select coalesce(jsonb_object_agg(j.journey, jsonb_build_object('hour', j.hour, 'days', d.days, 'month', d.month)), '{}'::jsonb)
      from (select journey, jsonb_build_array(sum(asked), sum(worked), sum(refused), sum(failed), sum(slow)) as hour from journey_minutes where at > now() - interval '1 hour' group by journey) j
      full join (select journey, jsonb_agg(jsonb_build_array(day, asked, worked, refused, failed) order by day) as days, jsonb_build_array(sum(asked), sum(worked), sum(refused), sum(failed)) as month from (
          select day, journey, asked, worked, refused, failed from journey_days where day > v_today - 30 and day < v_today
          union all select v_today, journey, sum(asked), sum(worked), sum(refused), sum(failed) from journey_slots where at >= (v_today::timestamp at time zone 'Australia/Brisbane') group by journey) x group by journey) d using (journey)),
    'rounds', jsonb_build_object('last', (select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'ok', r.ok, 'ms', r.ms, 'steps', r.steps) order by r.at desc), '[]'::jsonb) from (select * from rounds order by at desc limit 12) r),
      'day', (select jsonb_build_object('n', count(*), 'bad', count(*) filter (where not ok)) from rounds where at > now() - interval '1 day'),
      'bad', (select coalesce(jsonb_agg(jsonb_build_object('at', r.at, 'steps', r.steps) order by r.at desc), '[]'::jsonb) from (select * from rounds where not ok order by at desc limit 10) r)),
    'coming', (select value || jsonb_build_object('at', at) from health_marks where key = 'coming'),
    'dates', (select coalesce(jsonb_agg(kept_date_doc(k) order by k.due_on, k.id), '[]'::jsonb) from kept_dates k),
    'servers', servers_gone(),
    'switches', (select jsonb_object_agg(s.key, jsonb_build_object('on', coalesce((select (v.value ->> (s.value ->> 1))::boolean from settings v where v.key = s.value ->> 0), true),
                   'said', (select v.value -> 'said' -> s.key from settings v where v.key = 'switches'))) from jsonb_each(early_switches()) s),
    'causes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'incident', c.incident_id, 'title', coalesce(c.about, i.title), 'at', coalesce(c.taken_at, i.opened_at), 'status', c.status, 'sure', c.sure, 'cause', c.cause, 'verdict', c.verdict, 'took_ms', c.took_ms) order by c.id desc), '[]'::jsonb)
               from (select * from incident_causes order by id desc limit 12) c join incidents i on i.id = c.incident_id),
    'score', (select jsonb_build_object('asked', count(*) filter (where asked_at is not null), 'right', count(*) filter (where verdict = 'right'), 'partly', count(*) filter (where verdict = 'partly'), 'wrong', count(*) filter (where verdict = 'wrong'),
                'cost', coalesce(sum(cost), 0)) from incident_causes where due_at > now() - interval '90 days'));
end $$;

create or replace function public.early_prune(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare lim jsonb := early_limits(); n integer; m integer;
begin
  n := journey_prune(p_now);
  delete from rounds where at < p_now - make_interval(days => (lim ->> 'rounds')::integer); get diagnostics m = row_count; n := n + m;
  delete from incident_causes where due_at < p_now - make_interval(days => (lim ->> 'causes')::integer); get diagnostics m = row_count;
  return n + m;
end $$;

-- ---------- two that watch us from outside ----------

-- (migration 103's, for two of them: GitHub's, every 5 minutes at best, and Cloudflare's, every minute: watcher/worker.ts, register section 133.
-- What each said last is kept in 'seen': when it looked, whether it can text and read the replies, and how many looks in a row the website hasn't
-- answered it while the API did, and whether GitHub's found Cloudflare's. One that hasn't been heard from in 30 days has been taken down, and is
-- forgotten.)
create or replace function public.watch_check_in(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_repo text; v_api text; v_web text; v_copy jsonb; v_round jsonb; v_from text; v_mark jsonb; v_seen jsonb; v_minute boolean;
begin
  if jsonb_typeof(p) is distinct from 'object' then p := '{}'::jsonb; end if;
  v_repo := case when p ->> 'repo' ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$' then p ->> 'repo' end;
  v_api := case when p #>> '{saw,api}' in ('ok', 'check', 'clock', 'database', 'unreachable') then p #>> '{saw,api}' end;
  v_web := case when p #>> '{saw,web}' in ('ok', 'down') then p #>> '{saw,web}' end;
  v_copy := oncall_watch_copy(now());
  v_round := watch_round(p -> 'round', v_repo);
  v_from := case when p ->> 'from' = 'cloudflare' then 'cloudflare' else 'github' end;
  select value into v_mark from health_marks where key = 'watcher' for update;
  select coalesce(jsonb_object_agg(s.key, s.value), '{}'::jsonb) into v_seen
    from jsonb_each(case when jsonb_typeof(v_mark -> 'seen') = 'object' then v_mark -> 'seen' else '{}'::jsonb end) s where watch_time(s.value ->> 'at') > now() - interval '30 days';
  v_seen := v_seen || jsonb_build_object(v_from, jsonb_build_object('at', now(), 'key', coalesce(p -> 'key' = 'true'::jsonb, false),
      'replies', case when jsonb_typeof(p -> 'replies') = 'boolean' then p -> 'replies' end,
      'down', case when v_web = 'down' and v_api in ('ok', 'check') then least(coalesce((v_seen #>> array[v_from, 'down'])::integer, 0) + 1, 999) else 0 end,
      'met', case when jsonb_typeof(p -> 'met') = 'boolean' then p -> 'met' end));
  v_minute := coalesce(watch_time(v_seen #>> '{cloudflare,at}') > now() - interval '5 minutes', false);
  insert into health_marks (key, at, value) values ('watcher', now(), jsonb_build_object(
      'saw', jsonb_build_object('api', v_api, 'web', v_web),
      -- what Site health pages about through On call: the website, failing from outside while the API answers (the one that looks every minute
      -- says so while it's looking, once it's been so twice in a row)
      'failing', case when v_minute and (v_seen #>> '{cloudflare,down}')::integer >= 2 or not v_minute and (v_seen #>> '{github,down}')::integer >= 1 then '["web"]'::jsonb else '[]'::jsonb end,
      'key', coalesce((v_seen #>> '{github,key}')::boolean, false) or coalesce((v_seen #>> '{cloudflare,key}')::boolean, false),
      'seen', v_seen,
      'people', jsonb_array_length(v_copy -> 'staff'),
      'round', v_round,
      'last', watch_round(p -> 'last', v_repo),
      'code', case when v_round is not null and p #>> '{round,code}' ~ '^[0-9]{4}$' then p #>> '{round,code}' end,
      'replies', coalesce((v_seen #>> '{cloudflare,replies}')::boolean, (v_seen #>> '{github,replies}')::boolean),
      'run_url', case when v_from = 'cloudflare' then v_mark ->> 'run_url' when v_repo is not null and p ->> 'run' ~ '^[0-9]{1,20}$' then 'https://github.com/' || v_repo || '/actions/runs/' || (p ->> 'run') end))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v_copy;
end $$;

-- ---------- who can use what ----------

-- (migration 179's, with "early-warning")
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
    "health": ["tech"], "early-warning": ["tech"], "updates": ["tech"], "backup-city": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
$$;

revoke all on function public.early_limits(), public.journey_stretches(), public.journey_save(jsonb, jsonb), public.journey_usual_fill(timestamptz), public.journey_look(timestamptz), public.journey_minutes_of(text, text, timestamptz, timestamptz),
  public.journey_prune(timestamptz), public.round_take(timestamptz), public.round_save(jsonb, timestamptz), public.rounds_robot(text, text, bytea), public.days_left(date, timestamptz), public.kept_date_doc(public.kept_dates, timestamptz), public.admin_kept_date_save(jsonb),
  public.admin_kept_date_done(bigint), public.admin_kept_date_remove(bigint), public.servers_gone(timestamptz), public.early_look(timestamptz), public.early_mark(text, jsonb, timestamptz), public.early_tell(timestamptz),
  public.oncall_rank(text), public.oncall_waits(text, timestamptz), public.oncall_waiting(timestamptz), public.oncall_over_title(public.incidents), public.incident_cause_wanted(), public.incident_facts(bigint, timestamptz, timestamptz), public.cause_take(integer, timestamptz), public.cause_save(bigint, jsonb, timestamptz), public.cause_doc(public.incident_causes), public.admin_incident_cause(bigint),
  public.admin_cause_verdict(bigint, text, text), public.admin_cause_again(bigint), public.early_switches(), public.early_off(), public.admin_switch(text, boolean, text), public.admin_early(), public.early_prune(timestamptz)
  from public, anon, authenticated;
grant execute on function public.early_limits(), public.journey_stretches(), public.journey_save(jsonb, jsonb), public.journey_usual_fill(timestamptz), public.journey_look(timestamptz), public.journey_minutes_of(text, text, timestamptz, timestamptz),
  public.journey_prune(timestamptz), public.round_take(timestamptz), public.round_save(jsonb, timestamptz), public.rounds_robot(text, text, bytea), public.days_left(date, timestamptz), public.kept_date_doc(public.kept_dates, timestamptz), public.servers_gone(timestamptz),
  public.early_look(timestamptz), public.early_mark(text, jsonb, timestamptz), public.early_tell(timestamptz), public.incident_facts(bigint, timestamptz, timestamptz), public.cause_take(integer, timestamptz), public.cause_save(bigint, jsonb, timestamptz),
  public.oncall_waits(text, timestamptz), public.oncall_waiting(timestamptz), public.cause_doc(public.incident_causes), public.early_switches(), public.early_off(), public.early_prune(timestamptz)
  to service_role;
grant execute on function public.admin_kept_date_save(jsonb), public.admin_kept_date_done(bigint), public.admin_kept_date_remove(bigint), public.admin_incident_cause(bigint), public.admin_cause_verdict(bigint, text, text),
  public.admin_cause_again(bigint), public.admin_switch(text, boolean, text), public.admin_early() to authenticated, service_role;
