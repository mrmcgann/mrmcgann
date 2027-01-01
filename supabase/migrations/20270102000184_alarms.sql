-- Migration 184 – alarms and traps, and every door shut with one press (build 29; docs/ecosystem-plan.md, stage 7, part 7)
--
-- Whoever's after a site like this one is through it in minutes now, and most find out weeks later, from somebody else. So:
--   1. what each version of the website's made of is kept, and our own robot holds what anybody's given to it, every few minutes;
--   2. no server starts with another key than the one what's kept was sealed with;
--   3. an alarm is something that's never anybody's ordinary day: it wakes whoever's on call, and stays until somebody says what it was;
--   4. the doors: everybody logged out, no cash-outs, no other software, nothing new taken, our own pages for owners alone. Anyone who keeps the
--      site safe can shut one; only an owner opens it again;
--   5. one account locked, for a member who rings to say somebody's in it, and the ones who've told us so themselves in the queue;
--   6. what's looked for every minute: many accounts taken in a day, far more money going out than usual, passwords tried by scripts.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What each version of the website's made of
-- ---------------------------------------------------------------------------------------------------------------------

-- Its files by their SHA-256, the lines of script that are written into its pages by theirs, and the rules its pages come with, as its own
-- servers said as they started (web/src/built.ts; the API's Early/OurPages.cs reads it). Nothing about anybody.
create table public.site_built (
  release text primary key check (release ~ '^[0-9a-f]{7}$'),
  files jsonb not null check (jsonb_typeof(files) = 'object'),
  scripts jsonb not null check (jsonb_typeof(scripts) = 'array'),
  policy text not null check (char_length(policy) between 40 and 4000),
  at timestamptz not null default now()
);
alter table public.site_built enable row level security;
revoke all on public.site_built from public, anon, authenticated;

-- The first to say so is believed; every server of that version after it says the same, or one of them isn't ours.
create or replace function public.site_built_save(p_release text, p_files jsonb, p_scripts jsonb, p_policy text) returns text
language plpgsql security definer set search_path = public as $$
declare b site_built;
begin
  insert into site_built (release, files, scripts, policy) values (p_release, p_files, p_scripts, p_policy) on conflict (release) do nothing;
  if found then
    -- (a page can be open for weeks; nobody's given one a year old)
    delete from site_built where at < now() - interval '12 months';
    return 'new';
  end if;
  select * into b from site_built where release = p_release;
  return case when b.files = p_files and b.scripts @> p_scripts and p_scripts @> b.scripts and b.policy = p_policy then 'same' else 'other' end;
end $$;

create or replace function public.site_built_of(p_release text) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(b) - 'at' from site_built b where b.release = p_release
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The key what's kept is sealed with
-- ---------------------------------------------------------------------------------------------------------------------

-- A line the first server ever sealed: every one since has to be able to open it before it takes anybody (Security/KeptDesk.cs). With p_name,
-- the line's made again with the key that's in use now, once everything else has been.
create or replace function public.vault_line(p_line text, p_name text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  select value ->> 'line' into v from settings where key = 'vault';
  if v is null then
    insert into settings (key, value) values ('vault', jsonb_build_object('line', p_line)) on conflict (key) do nothing;
    select value ->> 'line' into v from settings where key = 'vault';
  elsif p_name is not null and split_part(v, '.', 1) <> p_name then
    update settings set value = jsonb_build_object('line', p_line) where key = 'vault' returning value ->> 'line' into v;
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Alarms
-- ---------------------------------------------------------------------------------------------------------------------

-- level: 'now' wakes whoever's on call, whatever the hour; 'look' is for the day. One of a kind is open at a time, and counts how often it's
-- happened since. Never who a member is, but by their number in facts when it's about one.
create table public.security_alarms (
  id bigint generated always as identity primary key,
  key text not null check (key ~ '^[a-z][a-z0-9_.-]{2,60}$'),
  level text not null check (level in ('now', 'look')),
  title text not null check (char_length(title) between 5 and 160),
  detail text check (char_length(detail) <= 800),
  facts jsonb not null default '{}',
  times int not null default 1,
  at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.profiles (id),
  closed_note text check (char_length(closed_note) between 5 and 300),
  constraint security_alarms_closed check ((closed_at is null) = (closed_note is null))
);
alter table public.security_alarms enable row level security;
revoke all on public.security_alarms from public, anon, authenticated;
create unique index security_alarms_open on public.security_alarms (key) where closed_at is null;
create index security_alarms_at on public.security_alarms (last_at desc);

-- p_count, with something that goes on being so (five members today, twice the usual money): once somebody's said what it was it isn't said
-- again for a day, unless there's twice as much of it.
create or replace function public.security_alarm(p_key text, p_level text, p_title text, p_detail text default null, p_facts jsonb default '{}', p_count numeric default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_count is not null and exists (select 1 from security_alarms a where a.key = p_key and a.closed_at > now() - interval '24 hours'
      and coalesce((a.facts ->> 'count')::numeric, 0) * 2 > p_count) then
    return null;
  end if;
  insert into security_alarms as a (key, level, title, detail, facts)
  values (p_key, p_level, left(p_title, 160), left(p_detail, 800), coalesce(p_facts, '{}') || case when p_count is null then '{}'::jsonb else jsonb_build_object('count', p_count) end)
  on conflict (key) where closed_at is null do update set last_at = now(),
    -- (something that goes on being so is the same one; something that's happened again is counted)
    times = a.times + case when p_count is null then 1 else 0 end, title = excluded.title, detail = excluded.detail, facts = a.facts || excluded.facts,
    level = case when excluded.level = 'now' then 'now' else a.level end
  returning a.id into v_id;
  return v_id;
end $$;

-- What it was, by whoever looked into it.
create or replace function public.admin_alarm_close(p_id bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_note text := trim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) not between 5 and 300 then raise exception 'reason_needed'; end if;
  update security_alarms set closed_at = now(), closed_by = (select auth.uid()), closed_note = v_note where id = p_id and closed_at is null;
  if not found then raise exception 'security_alarm:somebody''s already said what that was'; end if;
  return admin_alarms();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The doors
-- ---------------------------------------------------------------------------------------------------------------------

-- Each and who can shut it (an owner always can, and only an owner opens one again): door_shut() (migration 181) is what reads it, behind each,
-- and every server hears within a second (signin.ended_since()).
create or replace function public.security_doors() returns jsonb language sql immutable set search_path = public as $$
  select '{"everyone": ["safety", "tech"], "cashouts": ["safety", "finance", "tech"], "software": ["safety", "tech"], "changes": ["tech"], "team": ["safety", "tech"]}'::jsonb
$$;

-- p_open: an owner opening it again. 'everyone' is done the moment it's pressed and never stands open or shut: whoever pressed it stays in, and
-- everybody else logs in again.
create or replace function public.admin_door(p_door text, p_open boolean, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_roles text[] := staff_roles_of((select auth.uid())); v_why text := trim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')); a record; v_what text; v_log bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not security_doors() ? p_door or (p_open and p_door = 'everyone') then raise exception 'security_door:there isn''t a door called that'; end if;
  if char_length(v_why) not between 5 and 300 then raise exception 'reason_needed'; end if;
  if p_open and not ('owner' = any (v_roles)) then raise exception 'security_door:only an owner can open it again'; end if;
  if not p_open and not (v_roles && (array['owner'] || array(select jsonb_array_elements_text(security_doors() -> p_door)))) then raise exception 'security_door:your role can''t shut that one'; end if;
  insert into settings (key, value) values ('doors', '{}') on conflict (key) do nothing;
  perform 1 from settings where key = 'doors' for update;
  if p_open then
    update settings set value = value - p_door where key = 'doors' and value ? p_door;
    if not found then raise exception 'security_door:it''s open already'; end if;
  else
    if p_door <> 'everyone' and door_shut(p_door) then raise exception 'security_door:it''s shut already'; end if;
    update settings set value = value || jsonb_build_object(p_door, jsonb_strip_nulls(jsonb_build_object('at', clock_timestamp(), 'by', v_me, 'why', v_why,
      'keep', case when p_door = 'everyone' then staff_session() end))) where key = 'doors';
  end if;
  insert into security_door_log (door, opened, by_staff, why) values (p_door, p_open, v_me, v_why) returning id into v_log;
  v_what := case p_door when 'everyone' then 'logged everyone out' when 'cashouts' then case when p_open then 'let cash-outs go again' else 'stopped every cash-out' end
    when 'software' then case when p_open then 'let other software in again' else 'shut out every other company''s software' end
    when 'changes' then case when p_open then 'opened the site for bids and everything else again' else 'stopped the site taking anything new' end
    else case when p_open then 'opened the staff pages to the team again' else 'shut the staff pages to everyone but owners' end end;
  for a in select s.user_id from staff_members s where s.user_id <> v_me and staff_roles_of(s.user_id) && array['owner', 'tech'] loop
    perform queue_notice(a.user_id, 'account', left(staff_label(v_me) || ' ' || v_what, 160), 'Why: ' || v_why || case when p_open or p_door = 'everyone' then '' else E'\n\nOnly an owner can open it again, on Admin, Alarms.' end,
      '/admin/alarms', 'door:' || v_log || ':' || a.user_id);
  end loop;
  return admin_alarms();
end $$;

-- Each time one's shut or opened, by whom and why: kept with what our team does (two years).
create table public.security_door_log (
  id bigint generated always as identity primary key,
  door text not null,
  opened boolean not null,
  by_staff uuid not null references public.profiles (id),
  why text not null check (char_length(why) between 5 and 300),
  at timestamptz not null default now()
);
alter table public.security_door_log enable row level security;
revoke all on public.security_door_log from public, anon, authenticated;

-- The doors that are shut, and any shut or opened within the hour: what people can't do because we've stopped it, or haven't had time to do again,
-- isn't something that's gone wrong (Early/EarlyLook.cs).
create or replace function public.doors_lately(p_now timestamptz default now()) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(d order by d), '{}') from (
    select k as d from settings s, jsonb_object_keys(s.value) k where s.key = 'doors' and k <> 'everyone'
    union select x.door from security_door_log x where x.at > p_now - interval '1 hour' and x.at <= p_now) t
$$;
revoke execute on function public.doors_lately(timestamptz) from public, anon, authenticated;
grant execute on function public.doors_lately(timestamptz) to service_role;

-- Everybody's logged out the moment it's pressed: every server refuses a token from before then (Security/EndedSessions.cs), and nothing from before
-- then is carried on (signin.shut_out(), migration 181). This is the writing down of it, so many at a time until there are none left, and each
-- device's alerts with it.
create or replace function public.security_log_out(p_limit int default 5000) returns int
language plpgsql security definer set search_path = public, signin, pg_temp as $$
declare n int; d jsonb := (select value -> 'everyone' from settings where key = 'doors');
begin
  if d is null or d ? 'done' then return 0; end if;
  update signin.sessions set ended_at = now(), ended_why = 'everyone'
   where id in (select id from signin.sessions where ended_at is null and created_at < (d ->> 'at')::timestamptz and id::text is distinct from d ->> 'keep' limit p_limit);
  get diagnostics n = row_count;
  if n < p_limit then update settings set value = jsonb_set(value, '{everyone,done}', 'true') where key = 'doors' and value -> 'everyone' ->> 'at' = d ->> 'at'; end if;
  return n;
end $$;

-- What every server asks each second (migration 181's, with the doors): who's been logged out since, when everybody was, and what's shut.
create or replace function signin.ended_since(p_at timestamptz) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('now', clock_timestamp(), 'ended', coalesce((select jsonb_agg(id) from signin.sessions where ended_at > p_at and ended_why is distinct from 'everyone'), '[]'))
    || coalesce((select jsonb_build_object('out', value -> 'everyone' -> 'at', 'keep', value -> 'everyone' -> 'keep', 'shut', (select coalesce(jsonb_agg(k), '[]') from jsonb_object_keys(value - 'everyone') k))
                   from public.settings where key = 'doors'), '{}')
$$;

-- No money goes out while cash-outs are stopped: nothing new's asked for, and nothing that's waiting is paid. (Cancelling one is always fine.)
create or replace function public.withdrawals_shut() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if door_shut('cashouts') then raise exception 'cashouts_shut'; end if;
  return new;
end $$;
-- safe: nothing's stopped until somebody presses it, and it's the one table where money goes out
create trigger aa_withdrawals_shut before insert on public.balance_withdrawals for each row execute function public.withdrawals_shut();
-- safe: as above
create trigger aa_withdrawals_shut_paid before update of status on public.balance_withdrawals
  for each row when (new.status = 'paid' and old.status is distinct from 'paid') execute function public.withdrawals_shut();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. One account
-- ---------------------------------------------------------------------------------------------------------------------

-- A member rings to say somebody's in their account, and can't find our email: whoever they're talking to locks it. Exactly what "This wasn't me"
-- does to who can get in, and nothing else: they open it themselves, with the code we email them and a new password. Nobody here can.
create or replace function public.admin_account_lock(p_user uuid, p_why text) returns jsonb
language plpgsql security definer set search_path = public, signin, pg_temp as $$
declare v_why text := trim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')); v_held int; p profiles;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) not between 5 and 300 then raise exception 'reason_needed'; end if;
  select * into p from profiles where id = p_user and deleted_at is null;
  if not found then raise exception 'member_not_found'; end if;
  if p.role = 'admin' then raise exception 'account_lock:they''re on the team: take away their access, or their passkey, on Admin, Staff'; end if;
  update signin.accounts set stamp = gen_random_uuid(), locked_at = now(), locked_why = 'team', risky_at = now(), risky_why = 'locked' where user_id = p_user and locked_at is null;
  if not found then raise exception 'account_lock:%', case when exists (select 1 from signin.accounts where user_id = p_user) then 'it''s locked already' else 'their log-in isn''t ours to lock yet' end; end if;
  update signin.sessions set ended_at = now(), ended_why = 'locked' where user_id = p_user and ended_at is null;
  delete from signin.devices where user_id = p_user;
  update signin.challenges set used_at = now() where user_id = p_user and used_at is null;
  update signin.lifts set stopped_at = now(), stopped_why = 'team' where user_id = p_user and done_at is null and stopped_at is null;
  delete from api_grants where user_id = p_user;
  update balance_withdrawals set held_at = now(), held_reason = 'Held while you make your account safe again.' where user_id = p_user and status = 'requested' and held_at is null;
  get diagnostics v_held = row_count;
  insert into account_locks (user_id, why, facts, seen_at, seen_by, seen_note) values (p_user, 'team', jsonb_build_object('held', v_held), now(), (select auth.uid()), v_why);
  insert into signin.changes (user_id, kind, what) values (p_user, 'locked', '');
  perform queue_notice(p_user, 'account', 'We''ve locked your account', 'You asked us to, or something wasn''t right about it, so nobody can use it just now, and everyone''s been logged out of it.'
    || ' To open it again, choose "Forgot your password?" where you log in. We''ll email a code to this address, then you choose a new password.'
    || case when v_held > 0 then ' The cash-out you were waiting for is held until then.' else '' end || ' We never ask for that code, by phone or any other way.', '/forgot', 'account-lock:' || p_user || ':' || extract(epoch from now())::bigint);
  return jsonb_build_object('ok', true, 'held', v_held);
end $$;

-- One who told us it wasn't them has been looked into: what we found, and what we did.
create or replace function public.admin_account_lock_seen(p_id bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_note text := trim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')); l account_locks;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) not between 5 and 300 then raise exception 'reason_needed'; end if;
  update account_locks set seen_at = now(), seen_by = (select auth.uid()), seen_note = v_note where id = p_id and seen_at is null returning * into l;
  if not found then raise exception 'account_lock:somebody''s already looked into that one'; end if;
  return jsonb_build_object('ok', true, 'user', l.user_id);
end $$;

-- What a member's page on the staff side says of it: what they told us wasn't them, or who here locked it, newest first.
create or replace function public.admin_account_locks(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public, signin, pg_temp as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'locked', (select a.locked_at is not null from signin.accounts a where a.user_id = p_user),
    'ours', exists (select 1 from signin.accounts a where a.user_id = p_user),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'why', l.why, 'facts', l.facts, 'at', l.at, 'opened_at', l.opened_at, 'seen_at', l.seen_at, 'seen_by', staff_label(l.seen_by), 'seen_note', l.seen_note) order by l.at desc)
      from (select * from account_locks where user_id = p_user order by at desc limit 10) l), '[]'));
end $$;

-- ---- in the queue (migration 97): trust & safety's, the next business day

-- safe: one kind is added, and nothing else is different (migration 170's copy otherwise)
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"locked": 1, "report": 1, "check": 1, "background": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "courier": 1, "store": 2, "licence": 2, "make": 2, "lender": 2, "sample": 5, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1, "apiapp": 2}'::jsonb
$$;

-- safe: as above (migration 170's copy otherwise)
create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"locked": ["safety"], "report": ["safety"], "check": ["safety"], "background": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"], "sample": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"], "courier": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "lender": ["sales", "safety"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"], "apiapp": ["tech"]}'::jsonb
$$;

-- safe: as above (migration 171's copy otherwise)
create or replace function public.queue_kind_name(p_kind text) returns text
language sql immutable set search_path = public as $$
  select case p_kind when 'locked' then 'Somebody in their account' when 'report' then 'Listing report' when 'check' then 'Automatic check' when 'background' then 'Background check' when 'pattern' then 'Pattern to look at'
    when 'risk' then 'Member at high risk' when 'chat' then 'Chat reported' when 'dispute' then 'Dispute report' when 'feedback' then 'Feedback report' when 'sale' then 'Sale that fell through'
    when 'message' then 'Message' when 'courier' then 'Courier booking' when 'store' then 'Store to check' when 'licence' then 'Dealer licence to check' when 'make' then 'Make to check'
    when 'lender' then 'Lender to check' when 'sample' then 'One Claude passed, to check' when 'campaign' then 'Ad campaign to look at' when 'adcomplaint' then 'Ad reported' when 'invoicing' then 'Monthly invoicing to decide'
    when 'cashout' then 'Cash-out to pay' when 'apiapp' then 'API application' else p_kind end
$$;

-- safe: the claims are a handful, and every kind there was is still allowed
alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
-- safe: a handful of rows to read, and one kind more than it allowed before
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('locked', 'report', 'check', 'background', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'courier', 'store', 'licence', 'make', 'lender', 'sample', 'campaign', 'adcomplaint', 'invoicing', 'cashout', 'apiapp'));

-- safe: what was there is word for word what it was, but that a cash-out that has to wait (migration 181) isn't ready until it has; and one
-- kind is added (migration 170's copy otherwise)
create or replace function public.queue_items() returns table(kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  select q.kind, q.item, q.came, case when w.wait_until > now() then w.wait_until else q.ready end,
         case when w.wait_until > now() then business_days_from(w.wait_until, (queue_days()->>'cashout')::int) else q.due end, q.who,
         case when w.wait_until is null then q.facts else q.facts || jsonb_build_object('wait_until', w.wait_until, 'wait_why', w.wait_why) end
    from queue_items_core() q
    left join lateral (select b.wait_until, b.wait_why from balance_withdrawals b where q.kind = 'cashout' and b.id = case when q.kind = 'cashout' then q.item::bigint end) w on true
  union all
  -- some of what Claude passed, for a person to look at (migration 170): our own check, so nobody's waiting to hear
  select 'sample', s.id::text, s.picked_at, null, business_days_from(s.picked_at, (queue_days()->>'sample')::int), case when s.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', s.kind, 'lot', s.lot_id, 'title', l.title, 'question', left(q.question, 200), 'ends_at', l.ends_at)
    from screen_samples s join lots l on l.id = s.lot_id left join lot_questions q on s.kind = 'question' and q.id::text = s.item
   where s.status = 'waiting' and screen_sample_open(s.check_id)
  union all
  -- a member who's told us a change to their account wasn't them: what was put back, and how many of their sales were on (migration 181)
  select 'locked', k.id::text, k.at, null, business_days_from(k.at, (queue_days()->>'locked')::int), k.user_id, jsonb_build_object('why', k.why, 'opened', k.opened_at is not null) || k.facts
    from account_locks k join profiles p on p.id = k.user_id where k.seen_at is null and p.deleted_at is null
$$;

-- safe: one kind is added, and the rest go the way they did (migration 171's, called for them)
alter function public.queue_dealt(text, text, timestamptz, timestamptz) rename to queue_dealt_core;
create or replace function public.queue_dealt(p_kind text, p_item text, p_came timestamptz, p_now timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare v timestamptz;
begin
  if p_kind <> 'locked' then return queue_dealt_core(p_kind, p_item, p_came, p_now); end if;
  select seen_at into v from account_locks where id = p_item::bigint;
  return case when v >= p_came then least(v, p_now) end;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. What's looked for, and what our team sees
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.security_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"taken": 3, "moneyLeast": 5000, "moneyTimes": 5, "doorHours": 4, "keepYears": 2}'::jsonb
$$;

-- Every minute, with the rest of Site health (Security/Watch.cs): what nobody'd see by looking at one account or one cash-out. Then what's open,
-- what's shut and how many have told us it wasn't them.
create or replace function public.security_look(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, signin, pg_temp as $$
declare l jsonb := security_limits(); n int; v_sum numeric; v_usual numeric; v_wrong bigint; v_asked bigint; v_addresses bigint; v_turned bigint; v_over interval;
begin
  select count(distinct user_id) into n from account_locks where at > p_now - interval '24 hours' and why <> 'team';
  if n >= (l ->> 'taken')::int then
    perform security_alarm('accounts.taken', 'now', n || ' members say somebody''s been in their accounts', 'Each has pressed "This wasn''t me" in the last day, and their accounts are locked. One or two are somebody''s stolen password; this many at once may be something of ours.'
      || ' Look at what they have in common (Admin, Queue), and at whether an update or another company''s software came first.', jsonb_build_object('members', n), n);
  end if;

  select coalesce(sum(amount), 0) into v_sum from balance_withdrawals where requested_at > p_now - interval '24 hours' and status <> 'cancelled';
  select coalesce(sum(amount), 0) / 28 into v_usual from balance_withdrawals where requested_at <= p_now - interval '24 hours' and requested_at > p_now - interval '29 days' and status <> 'cancelled';
  if v_sum >= (l ->> 'moneyLeast')::numeric and v_sum >= (l ->> 'moneyTimes')::numeric * v_usual then
    perform security_alarm('money.out', 'look', 'Far more money than usual is being cashed out', '$' || to_char(v_sum, 'FM999,999,990.00') || ' was asked for in the last day, and it''s usually about $' || to_char(v_usual, 'FM999,999,990.00')
      || '. Look at whose they are before any more are paid (Admin, Balances); you can stop them all on Admin, Alarms.', jsonb_build_object('usual', round(v_usual, 2)), v_sum);
  end if;

  -- (a lot of them at once; or a few at a time all day long, which no sum's ever asked of)
  foreach v_over in array array[interval '10 minutes', interval '24 hours'] loop
    select coalesce(sum(wrong), 0), coalesce(sum(asked), 0), coalesce(sum(addresses), 0), coalesce(sum(turned), 0) into v_wrong, v_asked, v_addresses, v_turned from signin.guess_minutes where at > p_now - v_over;
    if v_wrong + v_turned >= (signin.lock_limits() -> 'guessing' ->> 'wrong')::int * (case when v_over < interval '1 hour' then 2 else 20 end) and (v_wrong + v_turned) * 2 > v_asked + v_turned then
      perform security_alarm('accounts.guessing', 'look', 'Somebody''s trying stolen passwords on our members'' accounts', (v_wrong + v_turned) || case when v_over < interval '1 hour' then ' in ten minutes' else ' in a day, a few at a time' end
        || ', on about ' || v_addresses || ' email addresses. It''s being held off: while they come fast, each device we don''t know has a sum to do first (' || v_turned || ' wouldn''t), and a right password from one still needs a code we email.'
        || ' There''s nothing to press unless members say they''ve been got into.', jsonb_build_object('addresses', v_addresses), v_wrong + v_turned);
      exit;
    end if;
  end loop;

  delete from security_alarms where closed_at < p_now - make_interval(years => (l ->> 'keepYears')::int);
  delete from security_door_log where at < p_now - make_interval(years => (l ->> 'keepYears')::int);
  return jsonb_build_object(
    'alarms', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'level', level, 'title', title, 'detail', detail, 'times', times, 'at', at, 'last_at', last_at) order by (level = 'now') desc, last_at desc) from security_alarms where closed_at is null), '[]'),
    'doors', coalesce((select value - 'everyone' from settings where key = 'doors'), '{}'),
    'locks', (select count(*) from account_locks k join profiles p on p.id = k.user_id where k.seen_at is null and p.deleted_at is null),
    'locks_since', (select min(k.at) from account_locks k join profiles p on p.id = k.user_id where k.seen_at is null and p.deleted_at is null),
    -- how many owners could open the staff pages right now, and passkeys that have waited more than a day for one of them to say yes
    'owners', (select count(distinct s.user_id) from staff_members s join staff_keys k on k.user_id = s.user_id where 'owner' = any (staff_roles_of(s.user_id)) and staff_key_good(k)),
    'waiting', (select count(*) from staff_keys k where k.ended_at is null and k.ok_at is null and k.asked_at < p_now - interval '1 day' and cardinality(staff_roles_of(k.user_id)) > 0));
end $$;

-- The page (Admin, Alarms): what's open, what's been closed and what it was, each door, and how the passwords are going.
create or replace function public.admin_alarms() returns jsonb
language plpgsql stable security definer set search_path = public, signin, pg_temp as $$
declare v_roles text[] := staff_roles_of((select auth.uid())); v_doors jsonb := coalesce((select value from settings where key = 'doors'), '{}');
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'key', key, 'level', level, 'title', title, 'detail', detail, 'times', times, 'at', at, 'last_at', last_at) order by (level = 'now') desc, last_at desc) from security_alarms where closed_at is null), '[]'),
    'closed', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'level', x.level, 'title', x.title, 'times', x.times, 'at', x.at, 'closed_at', x.closed_at, 'closed_by', staff_label(x.closed_by), 'note', x.closed_note) order by x.closed_at desc)
      from (select * from security_alarms where closed_at is not null order by closed_at desc limit 30) x), '[]'),
    'doors', (select jsonb_agg(jsonb_build_object('key', d.key, 'shut', case when d.key <> 'everyone' and v_doors ? d.key then (v_doors -> d.key) - 'by' - 'keep' || jsonb_build_object('by', staff_label((v_doors -> d.key ->> 'by')::uuid)) end,
        'last', case when d.key = 'everyone' then v_doors -> d.key ->> 'at' end, 'can', v_roles && (array['owner'] || array(select jsonb_array_elements_text(d.value))))) from jsonb_each(security_doors()) d),
    'log', coalesce((select jsonb_agg(jsonb_build_object('door', x.door, 'opened', x.opened, 'by', staff_label(x.by_staff), 'why', x.why, 'at', x.at) order by x.at desc) from (select * from security_door_log order by at desc limit 20) x), '[]'),
    'owner', 'owner' = any (v_roles),
    'guesses', (select jsonb_build_object('wrong', coalesce(sum(wrong), 0), 'asked', coalesce(sum(asked), 0), 'turned', coalesce(sum(turned), 0)) from signin.guess_minutes where at > now() - interval '24 hours'),
    'locks', (select count(*) from account_locks k join profiles p on p.id = k.user_id where k.seen_at is null and p.deleted_at is null));
end $$;

-- What's woken somebody first: an alarm, then what members feel (migration 180's order otherwise).
-- safe: one line is put first, and the rest are as they were
create or replace function public.oncall_rank(p_key text) returns integer
language sql immutable set search_path = public as $$
  select case when p_key like 'security.%' then -1 when p_key = 'journeys.all' then 0 when p_key like 'journeys.%' or p_key like 'rounds.%' or p_key like 'auctions.%' or p_key = 'website.up' then 1 else 2 end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Something to find
-- ---------------------------------------------------------------------------------------------------------------------

-- A member who isn't one: a name, an address at our own domain and a password nobody has, made by the API (Security/Alarms.cs), which works out who
-- it is from a secret the database hasn't got, so nothing here says so. Anybody who tries to log in as them has a copy of our members.
create or replace function public.decoy_member(p_email text, p_first text, p_last text, p_state text, p_hash text) returns uuid
language plpgsql security definer set search_path = public, signin, pg_temp as $$
declare v_id uuid; v_at timestamptz;
begin
  select user_id into v_id from signin.accounts where email = lower(p_email);
  if v_id is not null then return v_id; end if;
  v_id := gen_random_uuid();
  insert into auth.users (id, email, raw_user_meta_data) values (v_id, lower(p_email), jsonb_build_object('full_name', p_first || ' ' || p_last));
  insert into signin.accounts (user_id, email, password_hash, email_confirmed_at) values (v_id, lower(p_email), p_hash, now());
  -- (they want nothing from us by email: nobody's there to read it)
  update profiles set first_name = p_first, last_name = p_last, state = p_state,
    notify = (select coalesce(jsonb_object_agg(k, '{"email": false, "push": false, "sms": false}'::jsonb), '{}') from jsonb_object_keys(notify) k) where id = v_id;
  return v_id;
end $$;

-- Which of them aren't there yet: the API may ask nothing of the accounts but through functions like these.
create or replace function public.decoys_missing(p_emails text[]) returns text[]
language sql stable security definer set search_path = signin, pg_temp as $$
  select coalesce(array_agg(e), '{}') from unnest(p_emails) e where not exists (select 1 from signin.accounts a where a.email = lower(e))
$$;

-- And the key our log-ins are signed with opens nothing by itself (Security/RealSessions.cs). A pass says which session it's for and whose, and
-- each session's written down as it begins: 'ok'; 'over' once it's ended; 'gone' when it may have been real and we haven't got it any more (the
-- account's been deleted, or it began in the last moments of a city that went); 'forged' when only somebody with our key could have made it.
create or replace function signin.session_real(p_session uuid, p_user uuid, p_made timestamptz) returns text
language plpgsql stable security definer set search_path = signin, pg_temp as $$
declare s signin.sessions;
begin
  select * into s from signin.sessions where id = p_session;
  if found then return case when s.user_id is distinct from p_user then 'forged' when s.ended_at is null then 'ok' else 'over' end; end if;
  if not exists (select 1 from signin.accounts where user_id = p_user) and exists (select 1 from auth.users where id = p_user) then return 'gone'; end if;
  if exists (select 1 from public.settings where key = 'city' and (value ->> 'turn')::int > 1 and p_made < (value ->> 'since')::timestamptz) then return 'gone'; end if;
  return 'forged';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who may ask for any of it
-- ---------------------------------------------------------------------------------------------------------------------

-- safe: only who may call each new function here, which takes no time and nothing calls yet
do $$
declare f text;
begin
  foreach f in array array['site_built_save(text, jsonb, jsonb, text)', 'site_built_of(text)', 'vault_line(text, text)', 'security_alarm(text, text, text, text, jsonb, numeric)', 'security_doors()', 'security_log_out(int)',
    'withdrawals_shut()', 'security_limits()', 'security_look(timestamptz)', 'decoy_member(text, text, text, text, text)', 'decoys_missing(text[])', 'queue_dealt(text, text, timestamptz, timestamptz)', 'queue_dealt_core(text, text, timestamptz, timestamptz)', 'queue_items()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['admin_alarms()', 'admin_alarm_close(bigint, text)', 'admin_door(text, boolean, text)', 'admin_account_lock(uuid, text)', 'admin_account_lock_seen(bigint, text)', 'admin_account_locks(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
revoke execute on function signin.ended_since(timestamptz), signin.session_real(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function signin.ended_since(timestamptz), signin.session_real(uuid, uuid, timestamptz) to service_role;
