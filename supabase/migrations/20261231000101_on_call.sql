-- On call, and the status page (migration 101; register section 55; docs/ecosystem-plan.md, stage 4)
--
-- Rory (22 December 2026, "Okay next" after risk scores): one person on call at a time gets a text when the site breaks,
-- and it goes to the rest of the team if they don't answer. The way PagerDuty's escalation policies work: the first
-- person is told straight away, the next after a set time if nobody has said they're on it ("acknowledged"), then the
-- next, and the whole policy repeats while nobody has; saying you're on it stops it. And what Trade Me does when its site
-- breaks: it tells members on its Site status announcements, and extends the auctions that were due to close while it
-- wasn't working ("Our normal practice is to extend affected auctions to ensure sellers can realise their best price and
-- buyers get the opportunity to place their best bid"; its monthly maintenance hour extends listings closing in it by an
-- hour). Statuspage's words for where a problem is up to (investigating, identified, monitoring, resolved) and for
-- planned maintenance (scheduled, in progress, completed), in plainer words on the page.
--
--   1. The rota: oncall_shifts (who's on call, and the backup, from when until when; staff add, end and delete them:
--      admin_oncall_shift()), oncall_now() (who's on now).
--   2. Problems: incidents, one open at a time, made of the Site health checks that fail. oncall_tick() runs after every
--      Site health run (both runners, in place of the alert each check sent before): it opens one when a check fails
--      (or opens the last one again if it was fixed in the last half hour), adds a check that fails while it's open, and
--      closes it when nothing fails; while nobody has said they're on it, it pages the person on call, then the backup,
--      then everyone on the team, 10 minutes apart, and everyone again every 30 minutes, 3 more times
--      (oncall_limits() = ONCALL_LIMITS in src/lib/onCallWords.ts). Nobody on call: everyone, straight away (as before).
--      The person on call and the backup are always texted; everyone else as the health setting says. "I'm on it"
--      (admin_incident_ack()) stops it and tells the others; a check that fails while someone's on it goes to them (and
--      the person on call); "Fixed" goes to everyone who was told. Every message is a row in incident_events.
--   3. The status page (status_page(): public, members' words; Trade Me's Site status): staff post a problem or planned
--      maintenance with what it affects, and updates as it goes (admin_status_post()).
--   4. More time to bid: admin_extend_closing() moves the close of the auctions due to close in a window later by the
--      same hours (Trade Me's practice after an outage, or before maintenance), telling their bidders, watchers and
--      sellers, and saying so on the status page.
--   5. The mark Site health reads ('oncall': is anyone on call, can they get texts), and oncall_prune() (2 years).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The rota
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.oncall_limits() returns jsonb language sql immutable as $$
  select '{"escalate": 10, "repeat": 30, "repeats": 3, "reopen": 30, "shiftDays": 31, "aheadDays": 365, "everyone": 20, "keepYears": 2}'::jsonb
$$;

create table if not exists public.oncall_shifts (
  id bigint generated always as identity primary key,
  staff_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('primary', 'backup')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  constraint oncall_shifts_times check (ends_at >= starts_at and ends_at <= starts_at + interval '31 days') -- (one ended the moment it started is over)
);
create index if not exists oncall_shifts_when on public.oncall_shifts (role, ends_at, starts_at);
create index if not exists oncall_shifts_staff on public.oncall_shifts (staff_id);
alter table public.oncall_shifts enable row level security;
drop trigger if exists zz_audit_admin on public.oncall_shifts;
create trigger zz_audit_admin after insert or update or delete on public.oncall_shifts for each row execute function public.audit_admin_write('id');

-- A staff member as the team knows them: their name, else their email.
create or replace function public.staff_label(p_staff uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when p_staff is null then null
    else coalesce((select coalesce(nullif(trim(concat_ws(' ', first_name, last_name)), ''), email) from profiles where id = p_staff), 'Someone') end
$$;

-- A time as the team reads it: "Wed 23 Dec, 9:00 am" (Brisbane), and how long something took: "12 minutes".
create or replace function public.oncall_when(p_at timestamptz) returns text language sql stable as $$
  select to_char(p_at at time zone 'Australia/Brisbane', 'FMDy FMDD Mon, FMHH12:MI am')
$$;
create or replace function public.oncall_duration(p_for interval) returns text language sql immutable as $$
  select case when m <= 1 then 'a minute' when m < 120 then m || ' minutes' when m < 2880 then round(m / 60.0) || ' hours' else round(m / 1440.0) || ' days' end
  from (select greatest(0, floor(extract(epoch from p_for) / 60))::bigint as m) x
$$;

-- Names as a sentence says them: "Pia", "Pia and Ben", "Pia, Ben and Cy".
create or replace function public.oncall_names(p_names text[]) returns text language sql immutable as $$
  select case when cardinality(p_names) is null or cardinality(p_names) = 0 then null
              when cardinality(p_names) = 1 then p_names[1]
              else array_to_string(p_names[1:cardinality(p_names) - 1], ', ') || ' and ' || p_names[cardinality(p_names)] end
$$;

-- Who's on call (and the backup) at a time: staff still on the team, the latest shift if two meet.
create or replace function public.oncall_now(p_at timestamptz default now())
returns table (role text, staff_id uuid, ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select distinct on (s.role) s.role, s.staff_id, s.ends_at
  from oncall_shifts s join profiles p on p.id = s.staff_id
  where s.starts_at <= p_at and s.ends_at > p_at and p.role = 'admin' and p.deleted_at is null and p.suspended_at is null
  order by s.role, s.starts_at desc, s.id desc
$$;

-- Staff add a shift (someone on the team with a checked mobile, so the texts reach them; on call or the backup; no two on
-- call, or two backups, at once, and nobody both), end the one that's on now, or delete one that hasn't started.
create or replace function public.admin_oncall_shift(p_op text, p_shift bigint default null, p_staff uuid default null, p_role text default null,
  p_from timestamptz default null, p_to timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); lim jsonb := oncall_limits(); sh oncall_shifts%rowtype; p record; o record; v_from timestamptz;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  perform pg_advisory_xact_lock(hashtext('oncall_shifts'));
  if p_op = 'add' then
    select id, role, mobile, mobile_verified, deleted_at, suspended_at into p from profiles where id = p_staff;
    if not found or p.role <> 'admin' or p.deleted_at is not null or p.suspended_at is not null then
      raise exception 'oncall:only someone on the team can be on call';
    end if;
    if p_role is null or p_role not in ('primary', 'backup') then raise exception 'oncall:choose on call or backup'; end if;
    if p.mobile is null or not coalesce(p.mobile_verified, false) then
      raise exception 'oncall:%', staff_label(p_staff) || ' needs a checked mobile first, so the texts reach them';
    end if;
    if p_from is null or p_to is null then raise exception 'oncall:choose when the shift starts and ends'; end if;
    v_from := greatest(p_from, now()); -- one that starts in the past starts now
    if p_to <= v_from then raise exception 'oncall:the shift has to end after it starts, and after now'; end if;
    if p_to > v_from + make_interval(days => (lim ->> 'shiftDays')::int) then raise exception 'oncall:a shift can be % days at most', lim ->> 'shiftDays'; end if;
    if v_from > now() + make_interval(days => (lim ->> 'aheadDays')::int) then raise exception 'oncall:a shift can start up to a year ahead'; end if;
    select s.ends_at, staff_label(s.staff_id) as who into o from oncall_shifts s
      where s.role = p_role and s.starts_at < p_to and s.ends_at > v_from order by s.starts_at limit 1;
    if found then
      raise exception 'oncall:%', o.who || case when p_role = 'primary' then ' is on call then' else ' is the backup then' end
        || ' (until ' || oncall_when(o.ends_at) || ')';
    end if;
    if exists (select 1 from oncall_shifts s where s.staff_id = p_staff and s.role <> p_role and s.starts_at < p_to and s.ends_at > v_from) then
      raise exception 'oncall:nobody can be on call and the backup at the same time';
    end if;
    insert into oncall_shifts (staff_id, role, starts_at, ends_at, made_by) values (p_staff, p_role, v_from, p_to, me) returning * into sh;
  elsif p_op in ('end', 'delete') then
    select * into sh from oncall_shifts where id = p_shift for update;
    if not found then raise exception 'oncall:we couldn''t find that shift'; end if;
    if p_op = 'end' then
      if not (sh.starts_at <= now() and sh.ends_at > now()) then raise exception 'oncall:only a shift that''s on now can be ended'; end if;
      update oncall_shifts set ends_at = now() where id = sh.id returning * into sh;
    else
      if sh.starts_at <= now() then raise exception 'oncall:a shift that''s started can be ended, not deleted'; end if;
      delete from oncall_shifts where id = sh.id;
    end if;
  else
    raise exception 'oncall:that can''t be done to a shift';
  end if;
  return jsonb_build_object('id', sh.id, 'done', p_op, 'name', staff_label(sh.staff_id), 'role', sh.role, 'from', sh.starts_at, 'to', sh.ends_at);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Problems, and who's told
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.incidents (
  id bigint generated always as identity primary key,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  title text not null,                       -- the first check that failed, as it read then
  checks jsonb not null default '[]'::jsonb, -- [{ key, title, at }]: every check that failed while it was open, in order
  opened_at timestamptz not null default now(),
  level int not null default 0 check (level between 0 and 3), -- who's been paged this round: 0 nobody yet, 1 on call, 2 the backup, 3 everyone
  repeats int not null default 0,            -- how many times everyone's been paged again this round
  round int not null default 0,              -- opened again, or paging started again (each round's messages are its own)
  paged_at timestamptz,
  ack_at timestamptz,
  ack_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  reopened int not null default 0,
  constraint incidents_ack check (status <> 'acknowledged' or ack_at is not null),
  constraint incidents_resolved check ((status = 'resolved') = (resolved_at is not null))
);
create unique index if not exists incidents_one_open on public.incidents ((true)) where status <> 'resolved';
create index if not exists incidents_opened on public.incidents (opened_at desc);
create index if not exists incidents_resolved on public.incidents (resolved_at desc) where status = 'resolved';
alter table public.incidents enable row level security;

create table if not exists public.incident_events (
  id bigint generated always as identity primary key,
  incident_id bigint not null references public.incidents(id) on delete cascade,
  at timestamptz not null default now(),
  -- opened, check (another check failed), page (someone paged, at a level), ack (someone's on it), told (someone told
  -- something: note ack, also, again or fixed), again (failing again after it was fixed), resolved
  kind text not null check (kind in ('opened', 'check', 'page', 'ack', 'told', 'again', 'resolved')),
  level int,
  staff_id uuid references public.profiles(id) on delete set null,
  by_text boolean not null default false,
  by_email boolean not null default false,
  note text
);
create index if not exists incident_events_incident on public.incident_events (incident_id, at, id);
alter table public.incident_events enable row level security;

-- One message to one staff member, by email (and text when asked and they have a checked mobile), once: the bell, the
-- outbox and the incident's record. Kind 'health', as Site health's alerts always were (the marketplace's rule that
-- members are never texted leaves staff alerts alone).
create or replace function public.oncall_send(p_incident bigint, p_staff uuid, p_tag text, p_kind text, p_level int, p_note text,
  p_title text, p_body text, p_text boolean, p_at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare a record; v_sms boolean; v_key text := 'oncall:' || p_incident || ':' || p_tag || ':' || p_staff; v_title text := left(p_title, 160);
begin
  select id, email, mobile, mobile_verified into a from profiles where id = p_staff and role = 'admin' and deleted_at is null;
  if not found then return 0; end if;
  if exists (select 1 from outbox where dedupe_key in (v_key || ':email', v_key || ':sms')) then return 0; end if;
  v_sms := p_text and a.mobile is not null and coalesce(a.mobile_verified, false);
  insert into notifications (user_id, kind, title, body, link, channels)
    values (a.id, 'health', v_title, p_body, '/admin/on-call', array_remove(array[case when v_sms then 'sms' end, case when a.email is not null then 'email' end], null));
  if a.email is not null then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      values (a.id, 'email', a.email, 'health', v_title, p_body, '/admin/on-call', v_key || ':email', 1) on conflict (dedupe_key) do nothing;
  end if;
  if v_sms then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      values (a.id, 'sms', a.mobile, 'health', v_title, p_body, '/admin/on-call', v_key || ':sms', 1) on conflict (dedupe_key) do nothing;
  end if;
  insert into incident_events (incident_id, at, kind, level, staff_id, by_text, by_email, note)
    values (p_incident, p_at, p_kind, p_level, a.id, v_sms, a.email is not null, p_note);
  return 1;
end $$;

-- What's failing, in words: the first check with what it says, then the rest by name.
create or replace function public.oncall_failing_text(p_fail jsonb) returns text language sql immutable as $$
  select coalesce(p_fail -> 0 ->> 'title', 'Something on the site is failing') || '.' || coalesce(' ' || nullif(p_fail -> 0 ->> 'detail', ''), '')
    || case when jsonb_array_length(p_fail) > 1 then E'\n\nAlso failing: '
         || (select string_agg(x ->> 'title', '; ' order by n) from jsonb_array_elements(p_fail) with ordinality as t(x, n) where n > 1) || '.' else '' end
$$;

-- Page the next people: 1 the person on call, 2 the backup, 3 everyone on the team, 4 everyone again. Says who it went to
-- before and what happens next, and moves the problem on to that level.
create or replace function public.oncall_page(p_id bigint, p_level int, p_primary uuid, p_backup uuid, p_fail jsonb, p_texts boolean, p_now timestamptz)
returns int language plpgsql security definer set search_path = public as $$
declare lim jsonb := oncall_limits(); i incidents%rowtype; v_esc int := (lim ->> 'escalate')::int; v_first timestamptz;
  v_lead text; v_title text; v_head text; v_names text; v_tag text; v_sent int := 0; v_text boolean; r record; v_staff uuid[];
begin
  select * into i from incidents where id = p_id for update;
  v_head := case when i.reopened > 0 and i.level = 0 then 'Failing again: ' else 'Site problem: ' end;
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

-- After every Site health run (both runners): open, add to, page, and close the problem, and keep the mark Site health
-- reads. Returns how many were told this time.
create or replace function public.oncall_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  lim jsonb := oncall_limits(); s jsonb; v_alerts boolean; v_texts boolean;
  v_primary uuid; v_backup uuid; inc incidents%rowtype; v_fail jsonb; v_n int; v_fixed_at timestamptz;
  v_sent int := 0; v_to int; v_body text; c jsonb; r record; v_p1 uuid;
begin
  -- one at a time (each website's Site health can run it)
  perform pg_advisory_xact_lock(hashtext('oncall_tick'));
  select value into s from settings where key = 'health';
  v_alerts := coalesce((s ->> 'alerts')::boolean, true);
  v_texts := coalesce((s ->> 'sms')::boolean, true);
  select o.staff_id into v_primary from oncall_now(p_now) o where o.role = 'primary';
  select o.staff_id into v_backup from oncall_now(p_now) o where o.role = 'backup';
  select coalesce(jsonb_agg(jsonb_build_object('key', h.key, 'title', h.title, 'detail', h.detail) order by h.since, h.key), '[]'::jsonb)
    into v_fail from health_checks h where h.status = 'fail';
  v_n := jsonb_array_length(v_fail);
  select * into inc from incidents where status <> 'resolved' order by id desc limit 1 for update;

  if v_n = 0 then
    if inc.id is not null then
      -- nothing fails: fixed, and everyone who was told hears it (by email: nobody's woken for good news)
      update incidents set status = 'resolved', resolved_at = p_now where id = inc.id returning * into inc;
      insert into incident_events (incident_id, at, kind) values (inc.id, p_now, 'resolved');
      if v_alerts then
        v_body := 'It''s back to normal: ' || (select string_agg(x ->> 'title', '; ' order by n) from jsonb_array_elements(inc.checks) with ordinality as t(x, n))
          || '. It was failing for ' || oncall_duration(p_now - inc.opened_at) || '.'
          || case when inc.ack_by is not null then ' ' || staff_label(inc.ack_by) || ' was on it.' else '' end;
        for r in select distinct e.staff_id from incident_events e where e.incident_id = inc.id and e.kind in ('page', 'ack') and e.staff_id is not null loop
          v_sent := v_sent + oncall_send(inc.id, r.staff_id, 'fixed.r' || inc.round, 'told', null, 'fixed', 'Fixed: ' || inc.title, v_body, false, p_now);
        end loop;
      end if;
    end if;
  else
    if inc.id is null then
      -- failing again within half an hour of being fixed: the same problem, opened again (so a check that flips on and off
      -- never starts a new one every few minutes); else a new one
      select * into inc from incidents where status = 'resolved' and resolved_at > p_now - make_interval(mins => (lim ->> 'reopen')::int)
        order by id desc limit 1 for update;
      if inc.id is not null then
        v_fixed_at := inc.resolved_at;
        update incidents set status = case when ack_by is not null then 'acknowledged' else 'open' end, resolved_at = null,
            reopened = reopened + 1, round = round + 1,
            level = case when ack_by is not null then level else 0 end, repeats = case when ack_by is not null then repeats else 0 end
          where id = inc.id returning * into inc;
        insert into incident_events (incident_id, at, kind, note) values (inc.id, p_now, 'again', v_fail -> 0 ->> 'title');
        if inc.status = 'acknowledged' and v_alerts then
          v_body := oncall_failing_text(v_fail) || E'\n\nIt was fixed ' || oncall_duration(p_now - v_fixed_at) || ' ago and has failed again. '
            || staff_label(inc.ack_by) || ' was on it, so it''s gone to them' || case when v_primary is not null and v_primary <> inc.ack_by
              then ' and to ' || staff_label(v_primary) || ', who''s on call' else '' end || '.';
          for r in select distinct u from unnest(array[inc.ack_by, v_primary]) as t(u) where u is not null loop
            v_sent := v_sent + oncall_send(inc.id, r.u, 'again.r' || inc.round, 'told', null, 'again', 'Failing again: ' || inc.title, v_body, true, p_now);
          end loop;
        end if;
      else
        insert into incidents (title, checks, opened_at)
          values (v_fail -> 0 ->> 'title', (select jsonb_agg(jsonb_build_object('key', x ->> 'key', 'title', x ->> 'title', 'at', p_now) order by n)
                                            from jsonb_array_elements(v_fail) with ordinality as t(x, n)), p_now)
          returning * into inc;
        insert into incident_events (incident_id, at, kind, note) values (inc.id, p_now, 'opened', inc.title);
      end if;
    end if;
    -- checks that have started failing since: added; whoever's on it (and the person on call) hears
    for c in select x from jsonb_array_elements(v_fail) as t(x)
             where not exists (select 1 from jsonb_array_elements(inc.checks) y where y ->> 'key' = x ->> 'key') loop
      update incidents set checks = checks || jsonb_build_array(jsonb_build_object('key', c ->> 'key', 'title', c ->> 'title', 'at', p_now))
        where id = inc.id returning * into inc;
      insert into incident_events (incident_id, at, kind, note) values (inc.id, p_now, 'check', c ->> 'title');
      if inc.status = 'acknowledged' and v_alerts then
        v_body := (c ->> 'title') || '.' || coalesce(' ' || nullif(c ->> 'detail', ''), '') || E'\n\nIt''s part of the problem '
          || staff_label(inc.ack_by) || ' is on (it started with: ' || inc.title || ').';
        for r in select distinct u from unnest(array[inc.ack_by, v_primary]) as t(u) where u is not null loop
          v_sent := v_sent + oncall_send(inc.id, r.u, 'also.' || (c ->> 'key') || '.r' || inc.round, 'told', null, 'also', 'Also failing: ' || (c ->> 'title'), v_body, true, p_now);
        end loop;
      elsif inc.status = 'open' and inc.level = 3 and inc.repeats >= (lim ->> 'repeats')::int then
        -- nobody answered every page, and now something else has broken: start the paging again
        update incidents set level = 0, repeats = 0, round = round + 1 where id = inc.id returning * into inc;
      end if;
    end loop;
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

-- A problem as the On call page shows it: its checks (still failing or not, and what Site health says to do), who's on
-- it, when the next page goes and to whom, and everything that happened.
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
  return jsonb_build_object('id', i.id, 'status', i.status, 'title', i.title, 'opened_at', i.opened_at, 'level', i.level, 'repeats', i.repeats,
    'paged_at', i.paged_at, 'reopened', i.reopened, 'resolved_at', i.resolved_at, 'next', v_next,
    'ack', case when i.ack_at is not null then jsonb_build_object('name', staff_label(i.ack_by), 'me', i.ack_by = p_me, 'at', i.ack_at) end,
    'checks', (select coalesce(jsonb_agg(jsonb_build_object('key', x ->> 'key', 'title', coalesce(h.title, x ->> 'title'), 'at', x ->> 'at',
                 'failing', coalesce(h.status = 'fail', false), 'fix', h.fix) order by n), '[]'::jsonb)
               from jsonb_array_elements(i.checks) with ordinality as t(x, n) left join health_checks h on h.key = x ->> 'key'),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'level', e.level, 'name', staff_label(e.staff_id),
                 'me', e.staff_id = p_me, 'text', e.by_text, 'email', e.by_email, 'note', e.note) order by e.at, e.id), '[]'::jsonb)
               from incident_events e where e.incident_id = i.id));
end $$;

-- "I'm on it": the paging stops, and everyone else who was paged hears who's on it, the way they were paged (so nobody
-- else gets up).
create or replace function public.admin_incident_ack(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); i incidents%rowtype; v_name text; r record;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  perform pg_advisory_xact_lock(hashtext('oncall_tick'));
  select * into i from incidents where id = p_id for update;
  if not found then raise exception 'oncall:we couldn''t find that problem'; end if;
  if i.status = 'resolved' then raise exception 'oncall:that''s been fixed already'; end if;
  if i.status = 'acknowledged' then
    if i.ack_by = me then return oncall_incident_doc(p_id, me); end if;
    raise exception 'oncall:%', staff_label(i.ack_by) || ' is on it already';
  end if;
  update incidents set status = 'acknowledged', ack_at = now(), ack_by = me where id = p_id returning * into i;
  insert into incident_events (incident_id, kind, staff_id) values (p_id, 'ack', me);
  v_name := staff_label(me);
  for r in select e.staff_id, bool_or(e.by_text) as texted from incident_events e
           where e.incident_id = p_id and e.kind = 'page' and e.staff_id is not null and e.staff_id <> me group by e.staff_id loop
    perform oncall_send(p_id, r.staff_id, 'ack.r' || i.round, 'told', null, 'ack', v_name || '''s on it: ' || i.title,
      v_name || ' said they''re on it at ' || oncall_when(now()) || '. You don''t need to do anything.', r.texted);
  end loop;
  return oncall_incident_doc(p_id, me);
end $$;

-- The On call page: who's on now, the rota, the team (who can be put on call), the open problem, and the last 30 days.
create or replace function public.admin_oncall() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'now', now(),
    'limits', oncall_limits(),
    'alerts', coalesce((select (value ->> 'alerts')::boolean from settings where key = 'health'), true),
    'texts', coalesce((select (value ->> 'sms')::boolean from settings where key = 'health'), true),
    'on', (select coalesce(jsonb_object_agg(o.role, jsonb_build_object('id', o.staff_id, 'name', staff_label(o.staff_id), 'until', o.ends_at, 'me', o.staff_id = me,
             'texts', (select p.mobile is not null and coalesce(p.mobile_verified, false) from profiles p where p.id = o.staff_id))), '{}'::jsonb)
           from oncall_now(now()) o),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'role', s.role, 'from', s.starts_at, 'to', s.ends_at,
                 'now', s.starts_at <= now() and s.ends_at > now(), 'over', s.ends_at <= now(),
                 'staff', jsonb_build_object('id', s.staff_id, 'name', staff_label(s.staff_id), 'me', s.staff_id = me), 'by', staff_label(s.made_by))
                 order by s.starts_at, s.role), '[]'::jsonb)
               from oncall_shifts s where s.ends_at > now() - interval '7 days'),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', staff_label(p.id), 'me', p.id = me,
                'texts', p.mobile is not null and coalesce(p.mobile_verified, false), 'email', p.email is not null) order by staff_label(p.id), p.id), '[]'::jsonb)
              from profiles p where p.role = 'admin' and p.deleted_at is null and p.suspended_at is null),
    'open', (select oncall_incident_doc(i.id, me) from incidents i where i.status <> 'resolved' order by i.id desc limit 1),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'status', i.status, 'checks', jsonb_array_length(i.checks),
                 'opened_at', i.opened_at, 'ack_at', i.ack_at, 'ack', staff_label(i.ack_by), 'resolved_at', i.resolved_at, 'reopened', i.reopened)
                 order by i.id desc), '[]'::jsonb)
               from (select * from incidents where opened_at > now() - interval '30 days' order by id desc limit 50) i));
end $$;

-- One problem, open or not (/admin/on-call?i=).
create or replace function public.admin_incident(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return oncall_incident_doc(p_id, auth.uid());
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The status page
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.status_parts() returns text[] language sql immutable as $$
  select array['website', 'apps', 'login', 'search', 'buying', 'selling', 'payments', 'messages']
$$;
create or replace function public.status_limits() returns jsonb language sql immutable as $$
  select '{"title": [5, 120], "body": [5, 1000], "maintenanceDays": 7, "upcomingDays": 14, "pastDays": 30, "updates": 20, "past": 30}'::jsonb
$$;
-- "Wednesday 23 December, 11:00 am" (Brisbane), as the status page and its notes say a time.
create or replace function public.status_when(p_at timestamptz) returns text language sql stable as $$
  select to_char(p_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am')
$$;

create table if not exists public.status_posts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('incident', 'maintenance')),
  title text not null check (char_length(title) between 5 and 120),
  parts text[] not null check (cardinality(parts) between 1 and 8 and parts <@ public.status_parts()),
  impact text check (impact in ('minor', 'major')),
  status text not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  resolved_at timestamptz,
  incident_id bigint references public.incidents(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint status_posts_kind check (
    (kind = 'incident' and status in ('investigating', 'identified', 'monitoring', 'resolved') and impact is not null)
    or (kind = 'maintenance' and status in ('scheduled', 'in_progress', 'completed') and impact is null and ends_at is not null and ends_at > starts_at)),
  constraint status_posts_closed check ((status in ('resolved', 'completed')) = (resolved_at is not null))
);
create index if not exists status_posts_open on public.status_posts (starts_at) where resolved_at is null;
create index if not exists status_posts_resolved on public.status_posts (resolved_at desc) where resolved_at is not null;
alter table public.status_posts enable row level security;
drop trigger if exists zz_audit_admin on public.status_posts;
create trigger zz_audit_admin after insert or update or delete on public.status_posts for each row execute function public.audit_admin_write('id');

create table if not exists public.status_updates (
  id bigint generated always as identity primary key,
  post_id bigint not null references public.status_posts(id) on delete cascade,
  status text not null,
  body text not null check (char_length(body) between 5 and 1000),
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now()
);
create index if not exists status_updates_post on public.status_updates (post_id, made_at desc, id desc);
alter table public.status_updates enable row level security;
drop trigger if exists zz_audit_admin on public.status_updates;
create trigger zz_audit_admin after insert or update or delete on public.status_updates for each row execute function public.audit_admin_write('id');

-- A post as the page shows it (the latest 20 updates, newest first); staff also see who wrote each and the problem behind it.
create or replace function public.status_post_doc(p_id bigint, p_staff boolean default false) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'kind', p.kind, 'title', p.title, 'impact', p.impact, 'status', p.status, 'parts', to_jsonb(p.parts),
      'starts_at', p.starts_at, 'ends_at', p.ends_at, 'resolved_at', p.resolved_at, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'updates', coalesce((select jsonb_agg(jsonb_build_object('status', u.status, 'body', u.body, 'at', u.made_at)
                  || case when p_staff then jsonb_build_object('by', staff_label(u.made_by)) else '{}'::jsonb end order by u.made_at desc, u.id desc)
                from (select * from status_updates where post_id = p.id order by made_at desc, id desc limit 20) u), '[]'::jsonb))
    || case when p_staff then jsonb_build_object('by', staff_label(p.created_by), 'incident', p.incident_id) else '{}'::jsonb end
  from status_posts p where p.id = p_id
$$;

-- The status page (public, kept at the edge): how each part of Tyrebiter is now, what's happening and what's planned (the
-- next 14 days), and the last 30 days. Never who on the team wrote it.
create or replace function public.status_page() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lim jsonb := status_limits(); v_cur bigint[]; v_past bigint[]; v_parts jsonb; v_state text;
begin
  select coalesce(array_agg(p.id order by case when p.kind = 'incident' then 0 when p.status = 'in_progress' then 1 else 2 end,
           case when p.kind = 'incident' then -extract(epoch from p.starts_at) else extract(epoch from p.starts_at) end, p.id), '{}'::bigint[])
    into v_cur from status_posts p
    where p.resolved_at is null
      and (p.kind = 'incident' or (p.ends_at > now() - interval '12 hours' and p.starts_at < now() + make_interval(days => (lim ->> 'upcomingDays')::int)));
  select coalesce(array_agg(x.id order by x.resolved_at desc, x.id desc), '{}'::bigint[]) into v_past
    from (select id, resolved_at from status_posts where resolved_at > now() - make_interval(days => (lim ->> 'pastDays')::int)
          order by resolved_at desc, id desc limit (lim ->> 'past')::int) x;
  select jsonb_agg(jsonb_build_object('key', t.k, 'state', (
      select case max(case when p.kind = 'incident' and p.impact = 'major' then 3 when p.kind = 'incident' then 2 when p.status = 'in_progress' then 1 else 0 end)
               when 3 then 'major' when 2 then 'minor' when 1 then 'maintenance' else 'ok' end
      from status_posts p where p.id = any(v_cur) and t.k = any(p.parts))) order by t.n)
    into v_parts from unnest(status_parts()) with ordinality as t(k, n);
  v_state := case when v_parts @> '[{"state": "major"}]' then 'major' when v_parts @> '[{"state": "minor"}]' then 'minor'
                  when v_parts @> '[{"state": "maintenance"}]' then 'maintenance' else 'ok' end;
  return jsonb_build_object('at', now(), 'state', v_state, 'parts', v_parts,
    'current', (select coalesce(jsonb_agg(status_post_doc(x.id) order by x.n), '[]'::jsonb) from unnest(v_cur) with ordinality as x(id, n)),
    'past', (select coalesce(jsonb_agg(status_post_doc(x.id) order by x.n), '[]'::jsonb) from unnest(v_past) with ordinality as x(id, n)));
end $$;

-- Staff post a problem or planned maintenance (what it affects, how bad, where it's up to, what to say), then add to it as
-- it goes, until it's fixed or done. A post that's closed stays as it is: post a new one if it happens again.
create or replace function public.admin_status_post(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_op text := p ->> 'do'; post status_posts%rowtype; v_kind text; v_title text; v_body text; v_status text;
  v_impact text; v_parts text[]; v_starts timestamptz; v_ends timestamptz; v_incident bigint; v_id bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_body := btrim(regexp_replace(coalesce(p ->> 'body', ''), '\s+', ' ', 'g'));
  if char_length(v_body) < 5 or char_length(v_body) > 1000 then raise exception 'site_status:say what''s happening (5 to 1,000 characters)'; end if;
  if jsonb_typeof(p -> 'parts') = 'array' then
    v_parts := array(select distinct x from jsonb_array_elements_text(p -> 'parts') as t(x) order by x);
    if cardinality(v_parts) = 0 or not (v_parts <@ status_parts()) then raise exception 'site_status:choose what it affects'; end if;
  end if;
  if v_op = 'post' then
    v_kind := p ->> 'kind';
    if v_kind is null or v_kind not in ('incident', 'maintenance') then raise exception 'site_status:choose a problem or planned maintenance'; end if;
    v_title := btrim(regexp_replace(coalesce(p ->> 'title', ''), '\s+', ' ', 'g'));
    if char_length(v_title) < 5 or char_length(v_title) > 120 then raise exception 'site_status:give it a title (5 to 120 characters)'; end if;
    if v_parts is null then raise exception 'site_status:choose what it affects'; end if;
    if v_kind = 'incident' then
      v_impact := p ->> 'impact';
      if v_impact is null or v_impact not in ('minor', 'major') then raise exception 'site_status:choose how bad it is'; end if;
      v_status := coalesce(nullif(p ->> 'status', ''), 'investigating');
      if v_status not in ('investigating', 'identified', 'monitoring') then raise exception 'site_status:choose where it''s up to'; end if;
      v_starts := now();
    else
      v_status := coalesce(nullif(p ->> 'status', ''), 'scheduled');
      if v_status not in ('scheduled', 'in_progress') then raise exception 'site_status:choose where it''s up to'; end if;
      begin
        v_starts := (p ->> 'starts')::timestamptz;
        v_ends := (p ->> 'ends')::timestamptz;
      exception when others then
        raise exception 'site_status:choose when it starts and ends';
      end;
      if v_starts is null or v_ends is null then raise exception 'site_status:choose when it starts and ends'; end if;
      if v_ends <= v_starts then raise exception 'site_status:it has to end after it starts'; end if;
      if v_ends <= now() then raise exception 'site_status:that''s already over'; end if;
      if v_ends > v_starts + make_interval(days => (status_limits() ->> 'maintenanceDays')::int) then raise exception 'site_status:planned maintenance can be 7 days at most'; end if;
    end if;
    if nullif(p ->> 'incident', '') is not null then
      v_incident := case when p ->> 'incident' ~ '^\d{1,12}$' then (p ->> 'incident')::bigint end;
      if v_incident is null or not exists (select 1 from incidents where id = v_incident) then raise exception 'site_status:we couldn''t find that problem'; end if;
    end if;
    insert into status_posts (kind, title, parts, impact, status, starts_at, ends_at, resolved_at, incident_id, created_by)
      values (v_kind, v_title, v_parts, v_impact, v_status, v_starts, v_ends, null, v_incident, me) returning id into v_id;
    insert into status_updates (post_id, status, body, made_by) values (v_id, v_status, v_body, me);
  elsif v_op = 'update' then
    select * into post from status_posts where id = case when p ->> 'postId' ~ '^\d{1,12}$' then (p ->> 'postId')::bigint end for update;
    if not found then raise exception 'site_status:we couldn''t find that post'; end if;
    if post.resolved_at is not null then raise exception 'site_status:that''s closed: post a new one if it''s happening again'; end if;
    v_status := coalesce(nullif(p ->> 'status', ''), post.status);
    if (post.kind = 'incident' and v_status not in ('investigating', 'identified', 'monitoring', 'resolved'))
       or (post.kind = 'maintenance' and v_status not in ('scheduled', 'in_progress', 'completed')) then
      raise exception 'site_status:choose where it''s up to';
    end if;
    v_impact := post.impact;
    if post.kind = 'incident' and nullif(p ->> 'impact', '') is not null then
      v_impact := p ->> 'impact';
      if v_impact not in ('minor', 'major') then raise exception 'site_status:choose how bad it is'; end if;
    end if;
    update status_posts set status = v_status, impact = v_impact, parts = coalesce(v_parts, parts),
        resolved_at = case when v_status in ('resolved', 'completed') then now() end, updated_at = now()
      where id = post.id;
    insert into status_updates (post_id, status, body, made_by) values (post.id, v_status, v_body, me);
    v_id := post.id;
  else
    raise exception 'site_status:that can''t be done to a post';
  end if;
  return status_post_doc(v_id, true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. More time to bid
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.extend_limits() returns jsonb language sql immutable as $$
  select '{"hours": 24, "window": 24, "backDays": 2, "aheadDays": 30, "why": [5, 300], "first": 10}'::jsonb
$$;

create table if not exists public.closing_extensions (
  id bigint generated always as identity primary key,
  from_at timestamptz not null,
  to_at timestamptz not null,
  hours int not null check (hours between 1 and 24),
  reason text not null check (reason in ('outage', 'maintenance')),
  why text not null check (char_length(why) between 5 and 300),
  post_id bigint references public.status_posts(id) on delete set null,
  listings int not null default 0,
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  constraint closing_extensions_window check (to_at > from_at and to_at <= from_at + interval '24 hours')
);
create index if not exists closing_extensions_made on public.closing_extensions (made_at desc);
alter table public.closing_extensions enable row level security;
drop trigger if exists zz_audit_admin on public.closing_extensions;
create trigger zz_audit_admin after insert or update or delete on public.closing_extensions for each row execute function public.audit_admin_write('id');

create table if not exists public.closing_extension_lots (
  extension_id bigint not null references public.closing_extensions(id) on delete cascade,
  lot_id bigint not null references public.lots(id) on delete cascade,
  was_at timestamptz not null,
  new_at timestamptz not null,
  primary key (extension_id, lot_id)
);
create index if not exists closing_extension_lots_lot on public.closing_extension_lots (lot_id);
alter table public.closing_extension_lots enable row level security;

-- The auctions (live or scheduled, each its own: not in a sale) due to close in a window, and not moved already for a
-- window that meets it.
create or replace function public.extend_targets(p_from timestamptz, p_to timestamptz) returns table (id bigint)
language sql stable security definer set search_path = public as $$
  select l.id from lots l
  where l.status in ('scheduled', 'live') and l.method = 'auction' and l.sale_id is null and l.ends_at between p_from and p_to
    and not exists (select 1 from closing_extension_lots cl join closing_extensions ce on ce.id = cl.extension_id
                    where cl.lot_id = l.id and ce.from_at <= p_to and ce.to_at >= p_from)
  order by l.ends_at, l.id
$$;

-- Staff move the close of the auctions due to close in a window (up to 24 hours long, from 2 days ago to 30 days ahead)
-- later by 1 to 24 hours (and at least an hour from now), saying why: Tyrebiter wasn't working properly then, or planned
-- maintenance. Bidders, watchers and sellers are told; the post on the status page says so. With p_dry, nothing changes:
-- how many, and the first few.
create or replace function public.admin_extend_closing(p_from timestamptz, p_to timestamptz, p_hours int, p_reason text, p_why text,
  p_post bigint default null, p_dry boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); lim jsonb := extend_limits(); v_why text; v_ext bigint; v_post status_posts%rowtype; t record; l record;
  v_new timestamptz; v_n int := 0; v_first jsonb := '[]'::jsonb; v_because text; v_bidders uuid[]; v_watchers uuid[];
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'extend_closing:choose when the window starts and ends'; end if;
  if p_to > p_from + make_interval(hours => (lim ->> 'window')::int) then raise exception 'extend_closing:a window can be 24 hours at most'; end if;
  if p_from < now() - make_interval(days => (lim ->> 'backDays')::int) then raise exception 'extend_closing:the window can start up to 2 days ago'; end if;
  if p_to > now() + make_interval(days => (lim ->> 'aheadDays')::int) then raise exception 'extend_closing:the window can end up to 30 days ahead'; end if;
  if p_hours is null or p_hours < 1 or p_hours > (lim ->> 'hours')::int then raise exception 'extend_closing:choose 1 to 24 hours'; end if;
  if p_reason is null or p_reason not in ('outage', 'maintenance') then raise exception 'extend_closing:choose why'; end if;
  v_why := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g'));
  if char_length(v_why) < 5 or char_length(v_why) > 300 then raise exception 'extend_closing:say what happened (5 to 300 characters): it''s kept with the change'; end if;
  if p_post is not null then
    select * into v_post from status_posts where id = p_post;
    if not found then raise exception 'extend_closing:we couldn''t find that post'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('closing_extensions'));
  if coalesce(p_dry, true) then
    for t in select l2.id, l2.title, l2.ends_at, l2.state from extend_targets(p_from, p_to) x join lots l2 on l2.id = x.id loop
      v_n := v_n + 1;
      if v_n <= (lim ->> 'first')::int then
        v_first := v_first || jsonb_build_object('id', t.id, 'title', t.title, 'was', t.ends_at,
          'new', greatest(t.ends_at + make_interval(hours => p_hours), now() + interval '1 hour'));
      end if;
    end loop;
    return jsonb_build_object('dry', true, 'listings', v_n, 'first', v_first);
  end if;
  insert into closing_extensions (from_at, to_at, hours, reason, why, post_id, made_by) values (p_from, p_to, p_hours, p_reason, v_why, p_post, me) returning id into v_ext;
  v_because := case p_reason when 'outage' then 'Tyrebiter wasn''t working properly around when it was due to close'
                             else 'of planned maintenance on Tyrebiter around when it was due to close' end;
  for t in select x.id from extend_targets(p_from, p_to) x loop
    select id, title, state, ends_at, status into l from lots where id = t.id for update;
    -- closed (or moved) while we got to it
    if l.status not in ('scheduled', 'live') or l.ends_at not between p_from and p_to then continue; end if;
    v_new := greatest(l.ends_at + make_interval(hours => p_hours), now() + interval '1 hour');
    update lots set ends_at = v_new, updated_at = now() where id = l.id;
    insert into closing_extension_lots (extension_id, lot_id, was_at, new_at) values (v_ext, l.id, l.ends_at, v_new);
    v_n := v_n + 1;
    if v_n <= (lim ->> 'first')::int then v_first := v_first || jsonb_build_object('id', l.id, 'title', l.title, 'was', l.ends_at, 'new', v_new); end if;
    select array_agg(distinct b.bidder_id) into v_bidders from bids b where b.lot_id = l.id;
    select array_agg(distinct w.user_id) into v_watchers from watchlist w where w.lot_id = l.id and not (w.user_id = any(coalesce(v_bidders, '{}'::uuid[])));
    if v_bidders is not null then
      perform queue_notice_many(v_bidders, 'account', 'More time to bid: ' || l.title,
        'We''ve moved the close of an auction you bid on later, because ' || v_because || '. It now closes ' || local_when(v_new, l.state) || '.',
        '/lot/' || l.id, 'extended:' || v_ext || ':' || l.id, v_new);
    end if;
    if v_watchers is not null then
      perform queue_notice_many(v_watchers, 'ending', 'An auction you''re watching closes later: ' || l.title,
        'We''ve moved its close later, because ' || v_because || '. It now closes ' || local_when(v_new, l.state) || '.',
        '/lot/' || l.id, 'extended-w:' || v_ext || ':' || l.id, v_new);
    end if;
    perform queue_seller_notice(l.id, 'Your auction closes later: ' || l.title,
      'We''ve moved the close of your auction later, because ' || v_because || ', so bidders get a fair chance. It now closes ' || local_when(v_new, l.state) || '.',
      '/sell/dashboard', 'extended:' || v_ext || ':' || l.id);
  end loop;
  if v_n = 0 then raise exception 'extend_closing:no auctions are due to close then (or they''ve been moved already)'; end if;
  update closing_extensions set listings = v_n where id = v_ext;
  if p_post is not null then
    insert into status_updates (post_id, status, body, made_by) values (p_post, v_post.status,
      'We''ve moved the close of ' || v_n || case when v_n = 1 then ' auction that was' else ' auctions that were' end || ' due to close between '
        || status_when(p_from) || ' and ' || status_when(p_to) || ' (Brisbane time) later by ' || p_hours || case when p_hours = 1 then ' hour' else ' hours' end
        || ', so everyone gets a fair chance to bid.', me);
    update status_posts set updated_at = now() where id = p_post;
  end if;
  return jsonb_build_object('dry', false, 'extension', v_ext, 'listings', v_n, 'first', v_first);
end $$;

-- The Site status page: what's posted (open first, then the last 90 days), the moves of closing times, and the open
-- problem (a post can say it's about it).
create or replace function public.admin_status() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'now', now(), 'limits', status_limits(), 'extend', extend_limits(), 'parts', to_jsonb(status_parts()),
    'open', (select coalesce(jsonb_agg(status_post_doc(p.id, true) order by p.starts_at desc, p.id desc), '[]'::jsonb) from status_posts p where p.resolved_at is null),
    'recent', (select coalesce(jsonb_agg(status_post_doc(x.id, true) order by x.resolved_at desc, x.id desc), '[]'::jsonb)
               from (select id, resolved_at from status_posts where resolved_at > now() - interval '90 days' order by resolved_at desc, id desc limit 30) x),
    'extensions', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'from', e.from_at, 'to', e.to_at, 'hours', e.hours, 'reason', e.reason,
                     'why', e.why, 'post', e.post_id, 'listings', e.listings, 'by', staff_label(e.made_by), 'at', e.made_at) order by e.made_at desc, e.id desc), '[]'::jsonb)
                   from (select * from closing_extensions where made_at > now() - interval '90 days' order by made_at desc, id desc limit 30) e),
    'incident', (select jsonb_build_object('id', i.id, 'title', i.title, 'status', i.status) from incidents i where i.status <> 'resolved' order by i.id desc limit 1));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Tidying up (the clocks, nightly): problems and closing-time moves 2 years after, shifts a year after, posts 2 years
-- after they closed.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.oncall_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_inc int; v_shifts int; v_posts int; v_moves int; v_keep interval := make_interval(years => (oncall_limits() ->> 'keepYears')::int);
begin
  delete from incidents where status = 'resolved' and resolved_at < now() - v_keep;
  get diagnostics v_inc = row_count;
  delete from oncall_shifts where ends_at < now() - interval '1 year';
  get diagnostics v_shifts = row_count;
  delete from status_posts where resolved_at < now() - v_keep;
  get diagnostics v_posts = row_count;
  delete from closing_extensions where made_at < now() - v_keep;
  get diagnostics v_moves = row_count;
  return jsonb_build_object('incidents', v_inc, 'shifts', v_shifts, 'posts', v_posts, 'moves', v_moves);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
-- the status page is public (kept at the edge)
create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page']
$$;
revoke all on function public.status_page() from public;
grant execute on function public.status_page() to anon, authenticated, service_role;

do $$
declare f text;
begin
  foreach f in array array[
    'public.staff_label(uuid)', 'public.oncall_now(timestamptz)', 'public.oncall_send(bigint, uuid, text, text, int, text, text, text, boolean, timestamptz)',
    'public.oncall_page(bigint, int, uuid, uuid, jsonb, boolean, timestamptz)', 'public.oncall_tick(timestamptz)', 'public.oncall_incident_doc(bigint, uuid)',
    'public.status_post_doc(bigint, boolean)', 'public.extend_targets(timestamptz, timestamptz)', 'public.oncall_prune()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array[
    'public.admin_oncall_shift(text, bigint, uuid, text, timestamptz, timestamptz)', 'public.admin_incident_ack(bigint)', 'public.admin_oncall()',
    'public.admin_incident(bigint)', 'public.admin_status_post(jsonb)', 'public.admin_extend_closing(timestamptz, timestamptz, int, text, text, bigint, boolean)',
    'public.admin_status()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
-- the plain words and limits anyone may read
revoke all on function public.oncall_limits() from public, anon;
grant execute on function public.oncall_limits() to authenticated, service_role;

revoke all on public.oncall_shifts, public.incidents, public.incident_events, public.status_posts, public.status_updates,
  public.closing_extensions, public.closing_extension_lots from anon, authenticated;
grant select, insert, update, delete on public.oncall_shifts, public.incidents, public.incident_events, public.status_posts,
  public.status_updates, public.closing_extensions, public.closing_extension_lots to service_role;
