-- Replying to say you're on it (migration 103; register section 58; docs/ecosystem-plan.md, stage 4)
--
-- Rory (22 December 2026, "Next" after the outside watcher): whoever's texted about a problem says they're on it by
-- replying to the text, instead of opening On call (or GitHub, when the outside watcher texted them). The way PagerDuty's
-- texts take "Reply 4: Ack" and Splunk On-Call's take a code: each problem has its own 4-digit code, its page texts say
-- "Reply 4821 if you're on it", and a reply with the code is "I'm on it", exactly as the button is (the paging stops and
-- the others who were texted are told). The code is a problem's own, so an old reply never stops a new problem's paging,
-- and a text that only pretends to come from someone's mobile needs it too.
--
-- Texts can only be replied to when they come from a number: a sender name ("Tyrebiter") is one-way. So on-call texts
-- come from a number of their own when it's set (the API's Twilio:OnCallFrom), and Twilio hands each reply to the API
-- (POST /api/oncall/reply, its signature checked there), which asks oncall_text_reply() here.
--
--   1. oncall_code(): 4 digits from a strong random source; incidents.reply_code, a problem's own for its life.
--   2. oncall_send(): a page's text carries the code (the outbox row's meta.reply_code; the sender adds the words only
--      when replies can come back).
--   3. incident_ack_core(): "I'm on it" from the button or a text; admin_incident_ack() is the button, unchanged.
--   4. oncall_text_reply(p): a reply from Twilio: who (someone on the team, by their checked mobile), which problem (its
--      code), and what to text back. oncall_replies keeps what was done and said, never the number or the words; 5 codes
--      that don't match in an hour and replies from that mobile are refused for the hour.
--   5. The outside watcher (migration 102) texts its own code: it reads replies to its texts from Twilio itself, and
--      tells the site its code (kept in the mark 'watcher', never shown), so a reply the site gets with it is answered.
--   6. Site health's mark 'oncall_reply': when a reply last got through, and when one was last turned away (Twilio's
--      signature didn't match).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A problem's code
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.oncall_code() returns text language sql volatile as $$
  select lpad((((get_byte(b, 0)::bigint << 24) + (get_byte(b, 1)::bigint << 16) + (get_byte(b, 2)::bigint << 8) + get_byte(b, 3)::bigint) % 10000)::text, 4, '0')
  from (select uuid_send(gen_random_uuid()) as b) x
$$;

alter table public.incidents add column if not exists reply_code text not null default public.oncall_code();
alter table public.incidents drop constraint if exists incidents_reply_code;
alter table public.incidents add constraint incidents_reply_code check (reply_code ~ '^[0-9]{4}$');
create index if not exists incidents_reply_code on public.incidents (reply_code);

-- What a reply did, and what was texted back (the same again if Twilio sends it twice). Never the number it came from
-- or what it said. Server only; kept 30 days.
create table if not exists public.oncall_replies (
  id bigint generated always as identity primary key,
  sid text not null unique check (sid ~ '^[A-Za-z0-9]{2,64}$'),  -- Twilio's message id (SM…)
  at timestamptz not null default now(),
  staff_id uuid references public.profiles(id) on delete set null,
  incident_id bigint references public.incidents(id) on delete set null,
  -- ack (they're on it now), yours (they already were), taken (someone else is), fixed, watcher (the outside watcher's
  -- code), wrong (a code that matches nothing), nocode, none (nothing's broken), locked (too many wrong codes), test,
  -- unknown (not someone on the team with a checked mobile), optout (STOP and the like: Twilio answers those)
  outcome text not null check (outcome in ('ack', 'yours', 'taken', 'fixed', 'watcher', 'wrong', 'nocode', 'none', 'locked', 'test', 'unknown', 'optout')),
  reply text
);
create index if not exists oncall_replies_wrong on public.oncall_replies (staff_id, at) where outcome = 'wrong';
create index if not exists oncall_replies_at on public.oncall_replies (at);
alter table public.oncall_replies enable row level security;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A page's text carries its problem's code
-- ---------------------------------------------------------------------------------------------------------------------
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
  if p_kind = 'page' then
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. "I'm on it", from the button or a text
-- ---------------------------------------------------------------------------------------------------------------------
-- ack (they're on it now), yours (they already were), taken (someone else is), fixed, missing. Everyone else who was
-- paged hears who's on it, the way they were paged (so nobody else gets up), and how they said so.
create or replace function public.incident_ack_core(p_id bigint, p_staff uuid, p_how text) returns text
language plpgsql security definer set search_path = public as $$
declare i incidents%rowtype; v_name text; v_said text; r record;
begin
  perform pg_advisory_xact_lock(hashtext('oncall_tick'));
  select * into i from incidents where id = p_id for update;
  if not found then return 'missing'; end if;
  if i.status = 'resolved' then return 'fixed'; end if;
  if i.status = 'acknowledged' then return case when i.ack_by = p_staff then 'yours' else 'taken' end; end if;
  update incidents set status = 'acknowledged', ack_at = now(), ack_by = p_staff where id = p_id returning * into i;
  insert into incident_events (incident_id, kind, staff_id, note) values (p_id, 'ack', p_staff, case when p_how = 'text' then 'text' end);
  v_name := staff_label(p_staff);
  v_said := case when p_how = 'text' then ' replied to the text at ' || oncall_when(now()) || ' to say they''re on it.'
                 else ' said they''re on it at ' || oncall_when(now()) || '.' end;
  for r in select e.staff_id, bool_or(e.by_text) as texted from incident_events e
           where e.incident_id = p_id and e.kind = 'page' and e.staff_id is not null and e.staff_id <> p_staff group by e.staff_id loop
    perform oncall_send(p_id, r.staff_id, 'ack.r' || i.round, 'told', null, 'ack', v_name || '''s on it: ' || i.title,
      v_name || v_said || ' You don''t need to do anything.', r.texted);
  end loop;
  return 'ack';
end $$;

-- The button (Admin → On call): as before.
create or replace function public.admin_incident_ack(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v := incident_ack_core(p_id, me, 'site');
  if v = 'missing' then raise exception 'oncall:we couldn''t find that problem'; end if;
  if v = 'fixed' then raise exception 'oncall:that''s been fixed already'; end if;
  if v = 'taken' then raise exception 'oncall:%', (select staff_label(ack_by) from incidents where id = p_id) || ' is on it already'; end if;
  return oncall_incident_doc(p_id, me);
end $$;

-- A problem as the On call page shows it: as migration 101's, and how whoever's on it said so (a text, or the button).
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
    'ack', case when i.ack_at is not null then jsonb_build_object('name', staff_label(i.ack_by), 'me', i.ack_by = p_me, 'at', i.ack_at,
             'how', case when (select e.note from incident_events e where e.incident_id = i.id and e.kind = 'ack' order by e.at desc, e.id desc limit 1) = 'text'
                         then 'text' else 'site' end) end,
    'checks', (select coalesce(jsonb_agg(jsonb_build_object('key', x ->> 'key', 'title', coalesce(h.title, x ->> 'title'), 'at', x ->> 'at',
                 'failing', coalesce(h.status = 'fail', false), 'fix', h.fix) order by n), '[]'::jsonb)
               from jsonb_array_elements(i.checks) with ordinality as t(x, n) left join health_checks h on h.key = x ->> 'key'),
    'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'kind', e.kind, 'level', e.level, 'name', staff_label(e.staff_id),
                 'me', e.staff_id = p_me, 'text', e.by_text, 'email', e.by_email, 'note', e.note) order by e.at, e.id), '[]'::jsonb)
               from incident_events e where e.incident_id = i.id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A reply, as Twilio hands it to the API (its signature checked there)
-- ---------------------------------------------------------------------------------------------------------------------
-- p: { sid, from (+61…), body, optout }. Answers { outcome, reply (what to text back, or null: nothing), incident }.
create or replace function public.oncall_text_reply(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sid text := p ->> 'sid'; v_from text := mobile_e164(p ->> 'from'); v_body text := left(coalesce(p ->> 'body', ''), 1600);
  v_staff uuid; v_first text; v_codes text[]; v_tries int; v_outcome text; v_reply text; v_others int;
  i incidents%rowtype; o incidents%rowtype; v_watch jsonb; v_old record; v_state text;
begin
  if jsonb_typeof(p) is distinct from 'object' or v_sid is null or v_sid !~ '^[A-Za-z0-9]{2,64}$' then
    return jsonb_build_object('outcome', null, 'reply', null);
  end if;
  -- the same message again (Twilio can send it twice): the same answer
  select r.outcome, r.reply, r.incident_id into v_old from oncall_replies r where r.sid = v_sid;
  if found then return jsonb_build_object('outcome', v_old.outcome, 'reply', v_old.reply, 'incident', v_old.incident_id); end if;
  -- Site health: a reply got through
  insert into health_marks (key, at, value) values ('oncall_reply', now(), jsonb_build_object('last', now()))
    on conflict (key) do update set at = excluded.at, value = coalesce(health_marks.value, '{}'::jsonb) || jsonb_build_object('last', now());

  -- who: someone on the team, by their checked mobile (anyone else gets no answer)
  select pr.id, coalesce(nullif(btrim(pr.first_name), ''), staff_label(pr.id)) into v_staff, v_first from profiles pr
    where pr.role = 'admin' and pr.deleted_at is null and pr.suspended_at is null and pr.mobile is not null and coalesce(pr.mobile_verified, false)
      and v_from is not null and mobile_e164(pr.mobile) = v_from
    order by pr.id limit 1;
  if v_staff is null or coalesce(p ->> 'optout', '') <> '' then
    insert into oncall_replies (sid, staff_id, outcome) values (v_sid, v_staff, case when v_staff is null then 'unknown' else 'optout' end) on conflict (sid) do nothing;
    return jsonb_build_object('outcome', case when v_staff is null then 'unknown' else 'optout' end, 'reply', null);
  end if;

  -- the problem that's open (if any), as a line to text back
  select * into o from incidents where status <> 'resolved' order by id desc limit 1;
  v_state := case when o.id is null then 'Nothing''s broken right now. When you''re texted about a problem, reply with its code to say you''re on it.'
                  when o.status = 'open' then 'To say you''re on it, reply ' || o.reply_code || '.'
                  when o.ack_by = v_staff then 'You''re on it (since ' || oncall_when(o.ack_at) || ').'
                  else staff_label(o.ack_by) || ' is on it (since ' || oncall_when(o.ack_at) || ').' end;
  select coalesce(array_agg(m[1]), '{}'::text[]) into v_codes from regexp_matches(v_body, '(?<![0-9])([0-9]{4})(?![0-9])', 'g') as m;
  select count(*) into v_tries from oncall_replies r where r.staff_id = v_staff and r.outcome = 'wrong' and r.at > now() - interval '1 hour';

  if upper(btrim(v_body)) ~ '^TEST\M' then
    v_outcome := 'test';
    v_reply := 'Replies work. When you''re texted about a problem, reply with its code to say you''re on it.';
  elsif cardinality(v_codes) > 0 and v_tries >= 5 then
    v_outcome := 'locked';
    v_reply := 'Too many codes that didn''t match in the last hour. To say you''re on it, open On call in Tyrebiter''s staff tools.';
  else
    -- the problem the code is for: the open one first, else one fixed in the last day
    select * into i from incidents x where x.reply_code = any(v_codes) and (x.status <> 'resolved' or x.resolved_at > now() - interval '1 day')
      order by (x.status <> 'resolved') desc, x.id desc limit 1;
    if i.id is not null then
      v_outcome := incident_ack_core(i.id, v_staff, 'text');
      select * into i from incidents where id = i.id;
      select count(distinct e.staff_id) into v_others from incident_events e
        where e.incident_id = i.id and e.kind = 'page' and e.staff_id is not null and e.staff_id <> v_staff;
      v_reply := case v_outcome
        when 'ack' then 'Thanks, ' || v_first || '. You''re on it: ' || i.title || '. The texts have stopped'
          || case when v_others > 0 then ', and the others have been told.' else '.' end
        when 'yours' then 'You''re already on it (since ' || oncall_when(i.ack_at) || ').'
        when 'taken' then staff_label(i.ack_by) || ' is already on it (since ' || oncall_when(i.ack_at) || '). You don''t need to do anything.'
        when 'fixed' then 'That one''s fixed already (at ' || oncall_when(i.resolved_at) || '). You don''t need to do anything.'
        else v_state end;
    else
      -- the outside watcher's code (the site answers while GitHub pages: its checks had stopped running)
      select h.value into v_watch from health_marks h where h.key = 'watcher' and h.at > now() - interval '30 minutes';
      if v_watch ->> 'code' = any(v_codes) and jsonb_typeof(v_watch -> 'round') = 'object' then
        v_outcome := 'watcher';
        v_reply := case when coalesce(v_watch #>> '{round,ack_by}', v_watch #>> '{round,ack}') is not null
                          then coalesce(v_watch #>> '{round,ack_by}', v_watch #>> '{round,ack}') || ' is already on it.'
                        else 'Thanks, ' || v_first || '. GitHub''s watcher checks for replies every 5 minutes: it''ll stop the texts and tell the others you''re on it.' end;
      elsif cardinality(v_codes) > 0 then
        v_outcome := 'wrong';
        v_reply := 'That code doesn''t match. ' || v_state;
      else
        v_outcome := case when o.id is null then 'none' else 'nocode' end;
        v_reply := v_state;
      end if;
    end if;
  end if;
  insert into oncall_replies (sid, staff_id, incident_id, outcome, reply) values (v_sid, v_staff, i.id, v_outcome, v_reply) on conflict (sid) do nothing;
  return jsonb_build_object('outcome', v_outcome, 'reply', v_reply, 'incident', i.id);
end $$;

-- A reply turned away (Twilio's signature didn't match, with our own account's id on it): Site health warns.
create or replace function public.oncall_reply_refused() returns void
language sql security definer set search_path = public as $$
  insert into health_marks (key, at, value) values ('oncall_reply', now(), jsonb_build_object('refused', now()))
  on conflict (key) do update set at = excluded.at, value = coalesce(health_marks.value, '{}'::jsonb) || jsonb_build_object('refused', now())
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The outside watcher: a reply to its texts, and its code
-- ---------------------------------------------------------------------------------------------------------------------
-- A round as the watcher reports it (migration 102's), and who said they're on it by replying to its text (by name, from
-- the id it sends: staff only) and how (GitHub or a text).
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
    'ack_by', (select staff_label(p.id) from profiles p where p.id::text = r ->> 'ack_id' and p.role = 'admin'),
    'ack_how', case when r ->> 'ack_how' in ('github', 'text') then r ->> 'ack_how' end,
    'issue_url', case when p_repo is not null and r ->> 'issue' ~ '^[0-9]{1,10}$' then 'https://github.com/' || p_repo || '/issues/' || (r ->> 'issue') end) end
$$;

-- The watcher checks in (migration 102's), and keeps its round's code (so a reply the site gets with it is answered;
-- never shown) and whether it could read replies to its texts the last time it tried.
create or replace function public.watch_check_in(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_repo text; v_api text; v_web text; v_copy jsonb; v_round jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then p := '{}'::jsonb; end if;
  v_repo := case when p ->> 'repo' ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$' then p ->> 'repo' end;
  v_api := case when p #>> '{saw,api}' in ('ok', 'check', 'clock', 'database', 'unreachable') then p #>> '{saw,api}' end;
  v_web := case when p #>> '{saw,web}' in ('ok', 'down') then p #>> '{saw,web}' end;
  v_copy := oncall_watch_copy(now());
  v_round := watch_round(p -> 'round', v_repo);
  insert into health_marks (key, at, value) values ('watcher', now(), jsonb_build_object(
      'saw', jsonb_build_object('api', v_api, 'web', v_web),
      -- what Site health pages about through On call: the website, failing from outside while the API answers
      'failing', case when v_web = 'down' and v_api in ('ok', 'check') then '["web"]'::jsonb else '[]'::jsonb end,
      'key', coalesce(p -> 'key' = 'true'::jsonb, false),
      'people', jsonb_array_length(v_copy -> 'staff'),
      'round', v_round,
      'last', watch_round(p -> 'last', v_repo),
      'code', case when v_round is not null and p #>> '{round,code}' ~ '^[0-9]{4}$' then p #>> '{round,code}' end,
      'replies', case when jsonb_typeof(p -> 'replies') = 'boolean' then p -> 'replies' end,
      'run_url', case when v_repo is not null and p ->> 'run' ~ '^[0-9]{1,20}$' then 'https://github.com/' || v_repo || '/actions/runs/' || (p ->> 'run') end))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v_copy;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Tidying up: replies after 30 days (migration 101's, and the replies)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.oncall_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_inc int; v_shifts int; v_posts int; v_moves int; v_replies int; v_keep interval := make_interval(years => (oncall_limits() ->> 'keepYears')::int);
begin
  delete from incidents where status = 'resolved' and resolved_at < now() - v_keep;
  get diagnostics v_inc = row_count;
  delete from oncall_shifts where ends_at < now() - interval '1 year';
  get diagnostics v_shifts = row_count;
  delete from status_posts where resolved_at < now() - v_keep;
  get diagnostics v_posts = row_count;
  delete from closing_extensions where made_at < now() - v_keep;
  get diagnostics v_moves = row_count;
  delete from oncall_replies where at < now() - interval '30 days';
  get diagnostics v_replies = row_count;
  return jsonb_build_object('incidents', v_inc, 'shifts', v_shifts, 'posts', v_posts, 'moves', v_moves, 'replies', v_replies);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can call what: a reply is the API's alone (it checks Twilio's signature first)
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.oncall_code()', 'public.incident_ack_core(bigint, uuid, text)', 'public.oncall_text_reply(jsonb)',
    'public.oncall_reply_refused()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
