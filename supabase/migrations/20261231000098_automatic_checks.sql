-- The automatic checks (migration 98; register section 52; docs/ecosystem-plan.md, stage 4, part 2).
-- Rory (21 December 2026, "Next" after the queue): Claude looks over each listing's words and photos when it goes live
-- or changes, and every question and answer, against our rules, and puts anything doubtful in the queue for the team.
-- It never takes anything down: a person decides, as Trade Me's Trust and Safety team does (its listings aren't removed
-- automatically either). The API's clock does the checking (Services/Screening.cs) with the Anthropic key it already
-- has; without the key nothing is checked and Site health says so. The rules, the prompt and the limits are
-- SCREEN_REASONS, SCREEN_PROMPT and SCREEN_LIMITS in src/lib/screenWords.ts, held to this file by unit screen.

-- 1. The rules each kind of check can flag (SCREEN_REASONS, in its order), and the settings: on or off, and how many of
--    a listing's photos are sent (the first by their order; at most 16, so a check stays under the model's 100,000-token
--    price step). Staff only.
create or replace function public.screen_reasons() returns jsonb
language sql immutable set search_path = public as $$
  select '{"listing": ["contact", "prohibited", "scam", "rights", "offensive", "photos", "category", "other"], "question": ["contact", "scam", "offensive", "other"]}'::jsonb
$$;

insert into public.settings (key, value) values ('screening', '{"on": true, "photos": 12}'::jsonb)
on conflict (key) do nothing;

-- 2. Each version of a listing or a question, as it was checked (or is waiting to be): its fingerprint is what Claude
--    read, so the same words and photos are never checked twice, and only the newest version is current. A version
--    waiting to be checked settles first (photos arriving one by one are checked once); one that fails is tried 3 times.
--    Server only: staff read and act through the functions below.
create table if not exists public.screen_checks (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('listing', 'question')),
  item text not null check (char_length(item) between 1 and 60),
  lot_id bigint not null references public.lots(id) on delete cascade,
  fingerprint text not null,
  current boolean not null default true,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'failed', 'skipped')),
  tries int not null default 0,
  lease_until timestamptz,
  queued_at timestamptz not null default now(),
  checked_at timestamptz,
  model text check (model is null or char_length(model) <= 60),
  -- the photos Claude saw, in the order it saw them (its photo numbers are positions in this list)
  photo_ids uuid[] not null default '{}',
  verdict text check (verdict in ('ok', 'flag')),
  reasons text[] not null default '{}',
  flagged_photos uuid[] not null default '{}',
  note text check (note is null or char_length(note) <= 400),
  cleared_at timestamptz,
  cleared_by uuid references public.profiles(id) on delete set null,
  cleared_note text check (cleared_note is null or char_length(cleared_note) <= 500),
  unique (kind, item, fingerprint)
);
create unique index if not exists screen_checks_current on public.screen_checks (kind, item) where current;
create index if not exists screen_checks_due on public.screen_checks (queued_at) where current and status = 'waiting';
create index if not exists screen_checks_flagged on public.screen_checks (checked_at)
  where current and (verdict = 'flag' or status = 'failed') and cleared_at is null;
create index if not exists screen_checks_lot on public.screen_checks (lot_id, id);
alter table public.screen_checks enable row level security;
revoke all on public.screen_checks from public, anon, authenticated;
grant select, insert, update, delete on public.screen_checks to service_role;

-- 3. A member's words as material to check: no control characters, and no angle brackets, so nothing they write can
--    open or close the tags it's sent inside; at most so many characters. Money as the listing shows it.
create or replace function public.screen_text(p text, p_max int) returns text
language sql immutable set search_path = public as $$
  select nullif(trim(left(translate(regexp_replace(coalesce(p, ''), '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'), '<>', '‹›'), p_max)), '')
$$;

create or replace function public.screen_money(p numeric) returns text
language sql immutable set search_path = public as $$
  select case when p is null then null when p = trunc(p) then to_char(p, 'FM999,999,999,990') else to_char(p, 'FM999,999,999,990.00') end
$$;

-- the marketplace's categories by name (MARKET_CATEGORIES' labels in src/lib/vehicles.ts)
create or replace function public.screen_category_name(p text) returns text
language sql immutable set search_path = public as $$
  select coalesce('{"aircraft": "Aircraft", "boats": "Boats & marine", "buses": "Buses", "car-parts": "Car parts & accessories", "car-stereos": "Car stereos", "caravans": "Caravans & motorhomes", "cars": "Cars", "horse-floats": "Horse floats", "motorbikes": "Motorbikes", "specialist-cars": "Specialist cars", "trailers": "Trailers", "trucks": "Trucks", "wrecked-cars": "Wrecked cars"}'::jsonb ->> p, p)
$$;

-- 4. What a listing says, as Claude reads it: its words, and its photos in their order (stored ones only: the sample
--    listings' outside photos aren't checked). Its fingerprint counts the photos whatever their order, so rearranging
--    them doesn't check it again.
create or replace function public.screen_listing_doc(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_text text;
begin
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  v_text := concat_ws(E'\n',
    'Category: ' || screen_category_name(l.category) || coalesce(' (' || screen_text(l.kind, 40) || ')', ''),
    'Seller: ' || case when l.seller_type = 'business' then 'a business' else 'a private seller' end,
    'Title: ' || screen_text(l.title, 200),
    'Subtitle: ' || screen_text(l.subtitle, 200),
    'Make and model: ' || nullif(trim(concat_ws(' ', screen_text(l.make, 60), screen_text(l.model, 60), screen_text(l.variant, 60),
                                                case when l.year is not null then '(' || l.year || ')' end)), ''),
    'Condition: ' || screen_text(l.condition, 40),
    'How it''s sold: ' || case l.method
        when 'classified' then 'an asking price of $' || screen_money(l.asking_price) || case when l.near_offer then ', or near offer' else '' end
        when 'buynow' then 'Buy Now only, $' || screen_money(l.buy_now_price) || ' each, ' || coalesce(l.quantity, 1) || ' available'
        else 'an auction starting at $' || screen_money(l.start_price) || coalesce(', or Buy Now for $' || screen_money(l.buy_now_price), '') end,
    'Ways to pay: ' || nullif(concat_ws('; ', nullif(array_to_string(l.pay_methods, ', '), ''), screen_text(l.pay_note, 200)), ''),
    'Shipping: ' || nullif((select string_agg(coalesce(screen_text(s->>'label', 80), 'Shipping')
                                              || coalesce(' ($' || screen_money(case when jsonb_typeof(s->'cost') = 'number' then (s->>'cost')::numeric end) || ')', ''), '; ')
                              from jsonb_array_elements(case when jsonb_typeof(l.shipping) = 'array' then l.shipping else '[]'::jsonb end) s
                             where jsonb_typeof(s) = 'object'), ''),
    'Description:' || E'\n' || coalesce(screen_text(l.take, 8000), '(none)'));
  return jsonb_build_object(
    'text', v_text,
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.path) order by p.sort, p.id)
                          from lot_photos p where p.lot_id = p_lot and p.path !~ '^(https?:|/)'), '[]'::jsonb),
    'print', md5(v_text || '|' || coalesce((select string_agg(p.path, ',' order by p.path) from lot_photos p
                                             where p.lot_id = p_lot and p.path !~ '^(https?:|/)'), '')));
end $$;

-- a question and its answer (the listing's title only says where it was asked: it isn't part of the fingerprint)
create or replace function public.screen_question_doc(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q lot_questions%rowtype; l lots%rowtype;
begin
  select * into q from lot_questions where id = p_id;
  if not found then return null; end if;
  select * into l from lots where id = q.lot_id;
  return jsonb_build_object(
    'text', concat_ws(E'\n',
      'On a listing in ' || screen_category_name(l.category) || ': ' || coalesce(screen_text(l.title, 200), '(untitled)'),
      'Question: ' || coalesce(screen_text(q.question, 1000), '(none)'),
      'Answer: ' || screen_text(q.answer, 2000)),
    'photos', '[]'::jsonb,
    'print', md5(coalesce(q.question, '') || '|' || coalesce(q.answer, '')));
end $$;

-- 5. Queueing a version: it's the current one; an earlier version still waiting is passed over (skipped). A version
--    seen before becomes current again with what was found then (one passed over waits its turn again). One at a time
--    an item.
create or replace function public.screen_queue(p_kind text, p_item text, p_lot bigint, p_print text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('screen:' || p_kind || ':' || p_item));
  update screen_checks set current = false, status = case when status = 'waiting' then 'skipped' else status end
   where kind = p_kind and item = p_item and current and fingerprint <> p_print;
  insert into screen_checks (kind, item, lot_id, fingerprint) values (p_kind, p_item, p_lot, p_print)
  on conflict (kind, item, fingerprint) do update
     set current = true,
         status = case when screen_checks.status = 'skipped' then 'waiting' else screen_checks.status end,
         tries = case when screen_checks.status = 'skipped' then 0 else screen_checks.tries end,
         queued_at = case when screen_checks.status in ('waiting', 'skipped') then now() else screen_checks.queued_at end;
end $$;

-- a listing on the marketplace once it's live or scheduled (a draft isn't public, so it's checked when it goes live)
create or replace function public.screen_listing_queue(p_lot bigint) returns void
language plpgsql security definer set search_path = public as $$
declare d jsonb;
begin
  if not platform_mode() then return; end if;
  if not exists (select 1 from lots where id = p_lot and status in ('live', 'scheduled')) then return; end if;
  d := screen_listing_doc(p_lot);
  if d is not null then perform screen_queue('listing', p_lot::text, p_lot, d->>'print'); end if;
end $$;

-- a question as it's asked, and again as it's answered (until it's hidden)
create or replace function public.screen_question_queue(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q lot_questions%rowtype;
begin
  if not platform_mode() then return; end if;
  select * into q from lot_questions where id = p_id;
  if not found or q.status = 'hidden' then return; end if;
  perform screen_queue('question', p_id::text, q.lot_id, screen_question_doc(p_id)->>'print');
end $$;

-- 6. What queues them: a listing going live or its words changing, a photo added, removed or replaced, a question asked
--    or answered. A check never stops the change that queued it.
create or replace function public.screen_lots_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform screen_listing_queue(new.id);
  exception when others then
    raise warning 'screen_lots_changed %: %', new.id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists zz_lots_screen on public.lots;
create trigger zz_lots_screen after insert or update of status, title, subtitle, take, category, kind, make, model, variant, year, condition,
    method, asking_price, near_offer, start_price, buy_now_price, quantity, pay_methods, pay_note, shipping, seller_type on public.lots
  for each row when (new.status in ('live', 'scheduled')) execute function public.screen_lots_changed();

create or replace function public.screen_photos_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform screen_listing_queue(coalesce(new.lot_id, old.lot_id));
  exception when others then
    raise warning 'screen_photos_changed: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists zz_lot_photos_screen on public.lot_photos;
create trigger zz_lot_photos_screen after insert or delete or update of path on public.lot_photos
  for each row execute function public.screen_photos_changed();

create or replace function public.screen_questions_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform screen_question_queue(new.id);
  exception when others then
    raise warning 'screen_questions_changed %: %', new.id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists zz_lot_questions_screen on public.lot_questions;
create trigger zz_lot_questions_screen after insert or update of question, answer on public.lot_questions
  for each row when (new.status <> 'hidden') execute function public.screen_questions_changed();

-- 7. The clock's side (the API's Services/Screening.cs, server only). The checks due: current, waiting, settled, not
--    leased; each with what Claude reads, leased for 5 minutes and counted as a try. One no longer to be checked (the
--    listing ended or was taken down, the question hidden) is skipped; one that changed some way no trigger saw is
--    queued as it is now.
create or replace function public.screen_take(p_limit int default 4, p_settle int default 120) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; d jsonb; v_out jsonb := '[]'::jsonb;
  v_photos int := least(16, greatest(0, coalesce((select case when jsonb_typeof(value->'photos') = 'number' then (value->>'photos')::numeric::int end
                                                   from settings where key = 'screening'), 12)));
begin
  for r in select * from screen_checks
            where current and status = 'waiting' and queued_at <= now() - make_interval(secs => greatest(0, p_settle))
              and (lease_until is null or lease_until < now())
            order by queued_at, id
            limit greatest(1, least(coalesce(p_limit, 4), 20))
            for update skip locked
  loop
    if r.kind = 'listing' then
      d := case when exists (select 1 from lots where id = r.lot_id and status in ('live', 'scheduled')) then screen_listing_doc(r.lot_id) end;
    else
      d := case when exists (select 1 from lot_questions where id::text = r.item and status <> 'hidden') then screen_question_doc(r.item::uuid) end;
    end if;
    if d is null then
      update screen_checks set status = 'skipped', lease_until = null where id = r.id;
    elsif d->>'print' is distinct from r.fingerprint then
      perform screen_queue(r.kind, r.item, r.lot_id, d->>'print');
    else
      update screen_checks set tries = tries + 1, lease_until = now() + interval '5 minutes' where id = r.id;
      v_out := v_out || jsonb_build_array(jsonb_build_object('id', r.id, 'kind', r.kind, 'lot', r.lot_id, 'text', d->>'text',
        'photos', coalesce((select jsonb_agg(p order by o) from jsonb_array_elements(d->'photos') with ordinality t(p, o) where o <= v_photos), '[]'::jsonb),
        'photosAll', jsonb_array_length(d->'photos')));
    end if;
  end loop;
  return v_out;
end $$;

-- What Claude found (record_check's input, as it gave it), made safe: a verdict of ok or flag, only the rules this kind
-- of check has (in their order; a flag with none is "other"), its photo numbers as the photos it saw (p_sent, in the
-- order it saw them), and a short note with no control characters. Ok keeps nothing else.
create or replace function public.screen_record(p_id bigint, p_answer jsonb, p_model text, p_sent uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare c screen_checks%rowtype; v_verdict text; v_reasons text[]; v_photos uuid[]; v_note text; v_given jsonb; v_numbers jsonb;
  v_sent uuid[] := coalesce(p_sent, '{}');
begin
  select * into c from screen_checks where id = p_id for update;
  if not found then raise exception 'screen:that check is gone'; end if;
  v_verdict := case when p_answer->>'verdict' = 'flag' then 'flag' else 'ok' end;
  v_given := case when jsonb_typeof(p_answer->'reasons') = 'array' then p_answer->'reasons' else '[]'::jsonb end;
  select coalesce(array_agg(a.r order by a.o), '{}') into v_reasons
    from jsonb_array_elements_text(screen_reasons()->c.kind) with ordinality a(r, o)
   where v_given ? a.r;
  v_numbers := case when jsonb_typeof(p_answer->'photos') = 'array' then p_answer->'photos' else '[]'::jsonb end;
  select coalesce(array_agg(v_sent[x.n] order by x.n), '{}') into v_photos
    from (select distinct (e #>> '{}')::int as n from jsonb_array_elements(v_numbers) e
           where jsonb_typeof(e) = 'number' and (e #>> '{}') ~ '^\d{1,3}$') x
   where x.n between 1 and coalesce(cardinality(v_sent), 0);
  v_note := nullif(left(trim(regexp_replace(coalesce(p_answer->>'note', ''), '[[:space:][:cntrl:]]+', ' ', 'g')), 300), '');
  if v_verdict = 'flag' then
    if cardinality(v_reasons) = 0 then v_reasons := array['other']; end if;
  else
    v_reasons := '{}'; v_photos := '{}'; v_note := null;
  end if;
  update screen_checks
     set status = 'done', checked_at = now(), lease_until = null, model = left(nullif(trim(coalesce(p_model, '')), ''), 60),
         photo_ids = v_sent, verdict = v_verdict, reasons = v_reasons, flagged_photos = v_photos, note = v_note
   where id = p_id;
  return jsonb_build_object('id', p_id, 'verdict', v_verdict, 'reasons', to_jsonb(v_reasons));
end $$;

-- A check that couldn't be done: tried again 5, then 10 minutes later; given up on after 3 tries, with why (in staff's
-- words: the API's), so a person looks at it instead.
create or replace function public.screen_failed(p_id bigint, p_why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update screen_checks
     set lease_until = case when tries >= 3 then null else now() + make_interval(mins => 5 * greatest(tries, 1)) end,
         status = case when tries >= 3 then 'failed' else status end,
         checked_at = case when tries >= 3 then now() else checked_at end,
         note = case when tries >= 3 then nullif(left(trim(regexp_replace(coalesce(p_why, ''), '[[:space:][:cntrl:]]+', ' ', 'g')), 300), '') else note end
   where id = p_id and status = 'waiting';
end $$;

-- How the checks are going, for Site health (health_marks 'screening'): whether they can run, what's waiting and for
-- how long (seconds), and the last day's checks, flags and what's been given up on.
create or replace function public.screen_mark(p_ready boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  v := jsonb_build_object(
    'ready', coalesce(p_ready, false),
    'waiting', (select count(*) from screen_checks where current and status = 'waiting'),
    'oldest', coalesce((select floor(extract(epoch from now() - min(queued_at)))::bigint from screen_checks where current and status = 'waiting'), 0),
    'checked', (select count(*) from screen_checks where checked_at > now() - interval '24 hours' and status = 'done'),
    'flagged', (select count(*) from screen_checks where checked_at > now() - interval '24 hours' and verdict = 'flag'),
    'failed', (select count(*) from screen_checks where current and status = 'failed' and cleared_at is null));
  insert into health_marks (key, at, value) values ('screening', now(), v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- Old checks go (the API's clock, daily): versions no longer current 90 days after they were checked, and the rest 12
--    months after, once the listing isn't open any more.
create or replace function public.screen_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from screen_checks s
   where (not s.current and coalesce(s.checked_at, s.queued_at) < now() - interval '90 days')
      or (coalesce(s.checked_at, s.queued_at) < now() - interval '12 months'
          and not exists (select 1 from lots l where l.id = s.lot_id and l.status in ('live', 'scheduled')));
  get diagnostics n = row_count;
  return n;
end $$;

-- 8. Staff (Admin → Queue, and the listing's and the questions' staff pages). "Looks fine": a flag nobody has dealt with,
--    or one Claude couldn't check, on the version that's current; it leaves the queue, with who said so and why.
create or replace function public.admin_screen_clear(p_id bigint, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c screen_checks%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into c from screen_checks where id = p_id for update;
  if not found or not c.current or not (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') or c.cleared_at is not null then
    raise exception 'screen:that check isn''t waiting on anyone any more';
  end if;
  update screen_checks set cleared_at = now(), cleared_by = (select auth.uid()), cleared_note = nullif(left(trim(coalesce(p_note, '')), 500), '')
   where id = p_id;
  return jsonb_build_object('cleared', true, 'id', p_id);
end $$;

-- "Check again": a current check that was done or given up on waits its turn again, settled already (what it found
--    before goes: the new answer is the one that counts).
create or replace function public.admin_screen_again(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c screen_checks%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into c from screen_checks where id = p_id for update;
  if not found or not c.current or c.status not in ('done', 'failed') then
    raise exception 'screen:that check can''t be done again: it''s waiting already, or the listing has changed since';
  end if;
  update screen_checks
     set status = 'waiting', tries = 0, lease_until = null, queued_at = now() - interval '2 minutes',
         verdict = null, reasons = '{}', flagged_photos = '{}', note = null,
         cleared_at = null, cleared_by = null, cleared_note = null
   where id = p_id;
  return jsonb_build_object('again', true, 'id', p_id);
end $$;

-- A listing's checks, for its staff page: its current one, its earlier ones (newest first, 5), and its questions' that
-- are flagged or were given up on; who said each looks fine.
create or replace function public.admin_screen_checks(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return (
    with c as (
      select s.*, nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as cleared_name
        from screen_checks s left join profiles p on p.id = s.cleared_by
       where s.lot_id = p_lot)
    select jsonb_build_object(
      'listing', (select jsonb_build_object('id', c.id, 'kind', c.kind, 'item', c.item, 'status', c.status, 'current', c.current,
                    'queued_at', c.queued_at, 'checked_at', c.checked_at, 'model', c.model, 'verdict', c.verdict, 'reasons', to_jsonb(c.reasons),
                    'note', c.note, 'photo_ids', to_jsonb(c.photo_ids), 'flagged_photos', to_jsonb(c.flagged_photos),
                    'cleared_at', c.cleared_at, 'cleared_by', c.cleared_name, 'cleared_note', c.cleared_note)
                    from c where c.kind = 'listing' and c.current),
      'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'item', h.item, 'status', h.status, 'current', h.current,
                    'queued_at', h.queued_at, 'checked_at', h.checked_at, 'model', h.model, 'verdict', h.verdict, 'reasons', to_jsonb(h.reasons),
                    'note', h.note, 'photo_ids', to_jsonb(h.photo_ids), 'flagged_photos', to_jsonb(h.flagged_photos),
                    'cleared_at', h.cleared_at, 'cleared_by', h.cleared_name, 'cleared_note', h.cleared_note) order by h.id desc)
                    from (select * from c where c.kind = 'listing' and not c.current and c.status in ('done', 'failed') order by c.id desc limit 5) h), '[]'::jsonb),
      'questions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'item', c.item, 'status', c.status, 'current', c.current,
                    'queued_at', c.queued_at, 'checked_at', c.checked_at, 'model', c.model, 'verdict', c.verdict, 'reasons', to_jsonb(c.reasons),
                    'note', c.note, 'photo_ids', '[]'::jsonb, 'flagged_photos', '[]'::jsonb,
                    'cleared_at', c.cleared_at, 'cleared_by', c.cleared_name, 'cleared_note', c.cleared_note,
                    'question', left(q.question, 300), 'answer', left(q.answer, 300)) order by c.checked_at desc nulls last, c.id desc)
                    from c join lot_questions q on q.id::text = c.item
                   where c.kind = 'question' and c.current and q.status <> 'hidden'
                     and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null), '[]'::jsonb)));
end $$;

-- 9. The queue (migration 97) with what the checks flagged or couldn't check: our own target, as for a listing report
--    (the next business day, or before the listing closes if that's sooner), for as long as the listing is live or
--    scheduled (a question: while it isn't hidden), until someone says it looks fine or has it checked again.
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "invoicing": 1, "cashout": 1}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'invoicing', 'cashout'));

create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (Community Watch): our own target, the next business day, or before the listing closes if sooner
  select 'report'::text, r.id::text, r.created_at, null::timestamptz,
         case when l.status = 'live' and l.ends_at > r.created_at
              then least(business_days_from(r.created_at, (d.j->>'report')::int), l.ends_at)
              else business_days_from(r.created_at, (d.j->>'report')::int) end,
         r.user_id,
         jsonb_build_object('type', r.type, 'details', left(r.details, 300), 'lot', r.lot_id, 'title', l.title,
                            'live', coalesce(l.status = 'live', false), 'ends_at', l.ends_at)
    from d, reports r left join lots l on l.id = r.lot_id
   where r.status = 'open'
  union all
  -- what the automatic checks flagged, or couldn't check (migration 98): the same target as a listing report; the member
  -- it's about is the seller, for a listing
  select 'check', c.id::text, c.checked_at, null,
         case when l.status = 'live' and l.ends_at > c.checked_at
              then least(business_days_from(c.checked_at, (d.j->>'check')::int), l.ends_at)
              else business_days_from(c.checked_at, (d.j->>'check')::int) end,
         case when c.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', c.kind, 'lot', c.lot_id, 'title', l.title, 'reasons', to_jsonb(c.reasons), 'note', c.note,
                            'photos', coalesce(cardinality(c.flagged_photos), 0), 'question', left(q.question, 200),
                            'qid', case when c.kind = 'question' then c.item end, 'failed', c.status = 'failed',
                            'live', l.status = 'live', 'ends_at', l.ends_at)
    from d, screen_checks c join lots l on l.id = c.lot_id
         left join lot_questions q on c.kind = 'question' and q.id::text = c.item
   where c.current and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null
     and case when c.kind = 'listing' then l.status in ('live', 'scheduled') else q.id is not null and q.status <> 'hidden' end
  union all
  -- dispute reports (migration 96): our team looks at both sides within 5 business days
  select 'dispute', t.id::text, t.created_at, null, business_days_from(t.created_at, (d.j->>'dispute')::int), t.buyer_id,
         jsonb_build_object('reason', t.reason, 'ref', i.ref, 'lot', t.lot_id, 'title', l.title,
           'answered', exists (select 1 from trade_dispute_messages m where m.dispute_id = t.id and m.role = 'seller'))
    from d, trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.status = 'open'
  union all
  -- feedback reports (migration 48): decided within 7 days (the marketplace terms, section 13); reported by the member
  -- the feedback is about
  select 'feedback', f.id::text, f.reported_at, null, f.reported_at + make_interval(days => (d.j->>'feedback')::int), f.to_id,
         jsonb_build_object('rating', f.rating, 'comment', f.comment, 'note', left(f.report_note, 300), 'lot', f.lot_id,
           'from', (select n.name from member_names n where n.user_id = f.from_id), 'from_role', f.from_role)
    from d, member_feedback f
   where f.reported_at is not null and f.report_done_at is null
  union all
  -- sales that fell through (migration 44): the buyer has 2 business days to give their side, then we decide
  select 'sale', p.id::text, p.created_at, business_days_from(p.created_at, 2),
         business_days_from(p.created_at, 2 + (d.j->>'sale')::int), p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open'
  union all
  -- messages through Contact us, which says we reply within 1 business day
  select 'message', c.id::text, c.created_at, null, business_days_from(c.created_at, (d.j->>'message')::int), c.user_id,
         jsonb_build_object('name', c.name, 'email', c.email, 'topic', c.topic, 'message', left(c.message, 300))
    from d, contact_messages c
   where c.status = 'new'
  union all
  -- stores asking to go live (migration 66): checked usually within two business days
  select 'store', s.id::text, coalesce(s.asked_at, s.updated_at), null,
         business_days_from(coalesce(s.asked_at, s.updated_at), (d.j->>'store')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence is not null)
    from d, stores s left join store_private p on p.store_id = s.id
   where s.approval = 'asked' and s.status <> 'suspended'
  union all
  -- a dealer's licence on a store that's approved, checked on the state's register as a new store is
  select 'licence', s.id::text, coalesce(p.licence_given_at, s.updated_at), null,
         business_days_from(coalesce(p.licence_given_at, s.updated_at), (d.j->>'licence')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence, 'state', p.dealer_licence_state)
    from d, stores s join store_private p on p.store_id = s.id
   where s.approval = 'approved' and s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount)
    from d, balance_withdrawals w
   where w.status = 'requested'
$$;

-- 10. Who can call what: the clock's functions and the triggers' are the server's; staff's check is_admin() themselves.
revoke all on function public.screen_listing_doc(bigint) from public, anon, authenticated;
revoke all on function public.screen_question_doc(uuid) from public, anon, authenticated;
revoke all on function public.screen_queue(text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.screen_listing_queue(bigint) from public, anon, authenticated;
revoke all on function public.screen_question_queue(uuid) from public, anon, authenticated;
revoke all on function public.screen_lots_changed() from public, anon, authenticated;
revoke all on function public.screen_photos_changed() from public, anon, authenticated;
revoke all on function public.screen_questions_changed() from public, anon, authenticated;
revoke all on function public.screen_take(int, int) from public, anon, authenticated;
revoke all on function public.screen_record(bigint, jsonb, text, uuid[]) from public, anon, authenticated;
revoke all on function public.screen_failed(bigint, text) from public, anon, authenticated;
revoke all on function public.screen_mark(boolean) from public, anon, authenticated;
revoke all on function public.screen_prune() from public, anon, authenticated;
revoke all on function public.queue_items() from public, anon, authenticated;
grant execute on function public.screen_take(int, int) to service_role;
grant execute on function public.screen_record(bigint, jsonb, text, uuid[]) to service_role;
grant execute on function public.screen_failed(bigint, text) to service_role;
grant execute on function public.screen_mark(boolean) to service_role;
grant execute on function public.screen_prune() to service_role;
grant execute on function public.screen_listing_doc(bigint) to service_role;
grant execute on function public.screen_question_doc(uuid) to service_role;
grant execute on function public.queue_items() to service_role;
revoke all on function public.admin_screen_clear(bigint, text) from public, anon;
revoke all on function public.admin_screen_again(bigint) from public, anon;
revoke all on function public.admin_screen_checks(bigint) from public, anon;
grant execute on function public.admin_screen_clear(bigint, text) to authenticated, service_role;
grant execute on function public.admin_screen_again(bigint) to authenticated, service_role;
grant execute on function public.admin_screen_checks(bigint) to authenticated, service_role;
