-- A person checks some of what Claude passed (docs/legal-basis.md section 125). The automatic checks (migration 98) flag what looks wrong and a
-- person decides; nobody ever looked at what they let through. Now some of it, picked at random each working day, comes to trust and safety, who say
-- whether Claude was right or missed something; and a flag that was right can be said to have been. So we know how good it is, by rule, in numbers.

create table public.screen_samples (
  id bigint generated always as identity primary key,
  check_id bigint unique references public.screen_checks(id) on delete set null,
  kind text not null check (kind in ('listing', 'question')),
  item text not null,
  lot_id bigint references public.lots(id) on delete set null,
  model text,
  checked_at timestamptz not null,
  picked_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'right', 'missed', 'lapsed')),
  reasons text[] not null default '{}',
  note text check (note is null or char_length(note) between 5 and 500),
  done_at timestamptz,
  done_by uuid references public.profiles(id) on delete set null,
  constraint screen_samples_done check ((status = 'waiting') = (done_at is null)),
  -- what it missed is always said: which rule, and what it was
  constraint screen_samples_missed check ((status = 'missed') = (cardinality(reasons) > 0) and (status <> 'missed' or note is not null))
);
create index screen_samples_waiting on public.screen_samples (picked_at) where status = 'waiting';
create index screen_samples_done_at on public.screen_samples (done_at) where status in ('right', 'missed');
create index screen_samples_lot on public.screen_samples (lot_id);
alter table public.screen_samples enable row level security;
revoke all on public.screen_samples from anon, authenticated;
grant select, insert, update, delete on public.screen_samples to service_role;

-- a flag dealt with: true, it was right; false, it looked fine to whoever checked. Null while nobody's said, and for one Claude couldn't check.
alter table public.screen_checks add column cleared_right boolean;
alter table public.screen_checks add constraint screen_checks_right check (cleared_right is null or cleared_at is not null);
update public.screen_checks set cleared_right = false where cleared_at is not null and status = 'done' and verdict = 'flag';

update public.settings set value = value || '{"sample": 10}'::jsonb where key = 'screening' and not value ? 'sample';

create index screen_checks_done on public.screen_checks (checked_at) where status = 'done';

create or replace function public.sample_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"week": 10, "most": 50, "days": 7, "questions": 0.3, "window": 90, "year": 365, "months": 25}'::jsonb
$$;

/** Whether a check we picked can still be looked at: it still stands (nothing's been changed since), Claude passed it, and it's still up. */
create or replace function public.screen_sample_open(p_check bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from screen_checks c join lots l on l.id = c.lot_id left join lot_questions q on c.kind = 'question' and q.id::text = c.item
    where c.id = p_check and c.current and c.status = 'done' and c.verdict = 'ok'
      and case when c.kind = 'listing' then l.status in ('live', 'scheduled') else q.id is not null and q.status <> 'hidden' end)
$$;

/**
 * Each morning (the API's clock): some of what Claude passed in the last week and is still up, picked at random, so that by Friday there have been as many as
 * our team asked for. About three in ten are questions. One that's changed or come down before anyone looked lapses, and another takes its place.
 */
create or replace function public.screen_samples_pick(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_set jsonb := coalesce((select value from settings where key = 'screening'), '{}'::jsonb);
  l jsonb := sample_limits();
  v_week integer := least((l->>'most')::int, greatest(0, case when jsonb_typeof(v_set->'sample') = 'number' then (v_set->>'sample')::numeric::int else (l->>'week')::int end));
  v_local timestamp := p_now at time zone 'Australia/Brisbane';
  v_want integer; v_questions integer; n integer := 0;
begin
  update screen_samples s set status = 'lapsed', done_at = p_now where s.status = 'waiting' and not coalesce(screen_sample_open(s.check_id), false);
  delete from screen_samples where done_at < p_now - make_interval(months => (l->>'months')::int);
  if v_set->'on' = 'false'::jsonb or v_week = 0 or extract(isodow from v_local) > 5 then return 0; end if;
  select round(v_week * extract(isodow from v_local)::int / 5.0)::int - count(*)::int into v_want
    from screen_samples where picked_at >= date_trunc('week', v_local) at time zone 'Australia/Brisbane' and status <> 'lapsed';
  if v_want <= 0 then return 0; end if;
  v_questions := floor(v_want * (l->>'questions')::numeric + random()::numeric);
  insert into screen_samples (check_id, kind, item, lot_id, model, checked_at, picked_at)
    select p.id, p.kind, p.item, p.lot_id, p.model, p.checked_at, p_now
      from (select c.*, row_number() over (partition by c.kind order by random()) as nth
              from screen_checks c
             where c.current and c.status = 'done' and c.verdict = 'ok' and c.checked_at > p_now - make_interval(days => (l->>'days')::int) and c.checked_at <= p_now
               and not exists (select 1 from screen_samples s where s.check_id = c.id) and screen_sample_open(c.id)) p
     order by p.nth > case when p.kind = 'question' then v_questions else v_want - v_questions end, p.nth
     limit v_want;
  get diagnostics n = row_count;
  return n;
end $$;

/** One looked at: Claude was right to pass it, or what it missed (its rules, and what it was). Dealing with the listing itself is done on its own page. */
create or replace function public.admin_screen_sample(p_id bigint, p_right boolean, p_reasons text[] default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s screen_samples%rowtype; v_note text := nullif(left(trim(coalesce(p_note, '')), 500), ''); v_reasons text[];
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into s from screen_samples where id = p_id for update;
  if not found then raise exception 'screen:we couldn''t find that one'; end if;
  if s.status in ('right', 'missed') then raise exception 'screen:someone''s looked at that one already'; end if;
  if s.status = 'lapsed' or not coalesce(screen_sample_open(s.check_id), false) then
    raise exception 'screen:it''s changed or come down since Claude saw it, so there''s nothing to check any more';
  end if;
  if p_right is null then raise exception 'screen:say whether Claude was right'; end if;
  if p_right then
    update screen_samples set status = 'right', note = case when char_length(v_note) >= 5 then v_note end, done_at = now(), done_by = (select auth.uid()) where id = s.id;
  else
    select coalesce(array_agg(r order by array_position(array(select jsonb_array_elements_text(screen_reasons()->s.kind)), r)), '{}') into v_reasons
      from (select distinct r from unnest(coalesce(p_reasons, '{}')) r where screen_reasons()->s.kind ? r) x;
    if cardinality(v_reasons) = 0 then raise exception 'screen:say which rule it broke'; end if;
    if char_length(coalesce(v_note, '')) < 5 then raise exception 'reason_needed'; end if;
    update screen_samples set status = 'missed', reasons = v_reasons, note = v_note, done_at = now(), done_by = (select auth.uid()) where id = s.id;
  end if;
  return jsonb_build_object('id', s.id, 'right', p_right, 'lot', s.lot_id, 'kind', s.kind, 'left', (select count(*) from screen_samples x where x.status = 'waiting' and screen_sample_open(x.check_id)));
end $$;

create or replace function public.admin_screen_clear(p_id bigint, p_note text default null, p_right boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c screen_checks%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into c from screen_checks where id = p_id for update;
  if not found or not c.current or not (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') or c.cleared_at is not null then
    raise exception 'screen:that check isn''t waiting on anyone any more';
  end if;
  if p_right and c.status = 'failed' then raise exception 'screen:Claude couldn''t check that one, so there''s nothing it was right about'; end if;
  if p_right and char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
  update screen_checks set cleared_at = now(), cleared_by = (select auth.uid()), cleared_note = nullif(left(trim(coalesce(p_note, '')), 500), ''),
    cleared_right = case when c.status = 'done' then coalesce(p_right, false) end
   where id = p_id;
  return jsonb_build_object('cleared', true, 'id', p_id);
end $$;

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
         cleared_at = null, cleared_by = null, cleared_note = null, cleared_right = null
   where id = p_id;
  return jsonb_build_object('again', true, 'id', p_id);
end $$;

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
                    'cleared_at', c.cleared_at, 'cleared_by', c.cleared_name, 'cleared_note', c.cleared_note, 'cleared_right', c.cleared_right)
                    from c where c.kind = 'listing' and c.current),
      'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'item', h.item, 'status', h.status, 'current', h.current,
                    'queued_at', h.queued_at, 'checked_at', h.checked_at, 'model', h.model, 'verdict', h.verdict, 'reasons', to_jsonb(h.reasons),
                    'note', h.note, 'photo_ids', to_jsonb(h.photo_ids), 'flagged_photos', to_jsonb(h.flagged_photos),
                    'cleared_at', h.cleared_at, 'cleared_by', h.cleared_name, 'cleared_note', h.cleared_note, 'cleared_right', h.cleared_right) order by h.id desc)
                    from (select * from c where c.kind = 'listing' and not c.current and c.status in ('done', 'failed') order by c.id desc limit 5) h), '[]'::jsonb),
      'questions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'item', c.item, 'status', c.status, 'current', c.current,
                    'queued_at', c.queued_at, 'checked_at', c.checked_at, 'model', c.model, 'verdict', c.verdict, 'reasons', to_jsonb(c.reasons),
                    'note', c.note, 'photo_ids', '[]'::jsonb, 'flagged_photos', '[]'::jsonb,
                    'cleared_at', c.cleared_at, 'cleared_by', c.cleared_name, 'cleared_note', c.cleared_note, 'cleared_right', c.cleared_right,
                    'question', left(q.question, 300), 'answer', left(q.answer, 300)) order by c.checked_at desc nulls last, c.id desc)
                    from c join lot_questions q on q.id::text = c.item
                   where c.kind = 'question' and c.current and q.status <> 'hidden'
                     and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null), '[]'::jsonb)));
end $$;

/** How many a week our team wants to look at (trust and safety), and the checks themselves: on or off, and how many photos of a listing they see (an owner). */
create or replace function public.admin_screen_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := coalesce((select value from settings where key = 'screening'), '{}'::jsonb); v_new jsonb := '{}'::jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p ? 'sample' then
    if jsonb_typeof(p->'sample') <> 'number' or (p->>'sample')::numeric <> trunc((p->>'sample')::numeric) or (p->>'sample')::numeric not between 0 and (sample_limits()->>'most')::int then
      raise exception 'screen:choose a whole number from 0 to %', sample_limits()->>'most';
    end if;
    v_new := v_new || jsonb_build_object('sample', (p->>'sample')::numeric::int);
  end if;
  if p ? 'on' or p ? 'photos' then
    if not ('owner' = any(staff_roles_of((select auth.uid())))) then raise exception 'screen:only an owner can turn the checks on or off, or change how many photos they see'; end if;
    if p ? 'on' then
      if jsonb_typeof(p->'on') <> 'boolean' then raise exception 'screen:say whether they''re on or off'; end if;
      v_new := v_new || jsonb_build_object('on', p->'on');
    end if;
    if p ? 'photos' then
      if jsonb_typeof(p->'photos') <> 'number' or (p->>'photos')::numeric <> trunc((p->>'photos')::numeric) or (p->>'photos')::numeric not between 0 and 16 then
        raise exception 'screen:choose a whole number of photos from 0 to 16';
      end if;
      v_new := v_new || jsonb_build_object('photos', (p->>'photos')::numeric::int);
    end if;
  end if;
  if v_new = '{}'::jsonb then raise exception 'screen:there''s nothing to change'; end if;
  insert into settings (key, value) values ('screening', v || v_new) on conflict (key) do update set value = excluded.value;
  return v || v_new;
end $$;

/**
 * Admin → Automatic checks: the ones to look at now, as Claude read them (its words and the photos it saw); what's come of its flags in the last 90 days, rule by
 * rule; what a person found in what it passed over the last year; and what it passed that our team later took down for another reason or another way.
 */
create or replace function public.admin_checks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l jsonb := sample_limits(); v_from timestamptz := now() - make_interval(days => (sample_limits()->>'window')::int); v_year timestamptz := now() - make_interval(days => (sample_limits()->>'year')::int);
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return (
    with c as materialized (
      select c.id, c.kind, c.model, c.verdict, c.reasons, c.checked_at,
             case when c.verdict = 'ok' then 'ok' when c.cleared_right then 'right' when c.cleared_at is not null then 'fine'
                  when c.current and c.kind = 'listing' and t.withdrawn_at >= c.checked_at then 'right' when c.current and c.kind = 'question' and q.status = 'hidden' then 'right'
                  when c.current and (case when c.kind = 'listing' then t.status in ('live', 'scheduled') else q.id is not null end) then 'waiting' else 'gone' end as went
        from screen_checks c left join lots t on t.id = c.lot_id left join lot_questions q on c.kind = 'question' and q.id::text = c.item
       where c.status = 'done' and c.checked_at >= v_from),
    s as materialized (select s.* from screen_samples s where s.status in ('right', 'missed') and s.done_at >= v_year)
    select jsonb_build_object(
      'settings', (select jsonb_build_object('on', coalesce(value->'on', 'true'::jsonb), 'photos', coalesce(value->'photos', '12'::jsonb), 'sample', coalesce(value->'sample', l->'week')) from settings where key = 'screening'),
      'limits', l, 'mark', (select jsonb_build_object('at', at) || value from health_marks where key = 'screening'),
      'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'item', x.item, 'lot', x.lot_id, 'title', t.title, 'picked_at', x.picked_at, 'checked_at', x.checked_at,
            'text', case when x.kind = 'listing' then screen_listing_doc(x.lot_id)->>'text' else screen_question_doc(x.item::uuid)->>'text' end,
            'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.path) order by o.n) from unnest(k.photo_ids) with ordinality o(id, n) join lot_photos p on p.id = o.id), '[]'::jsonb),
            'photos_all', (select count(*) from lot_photos p where p.lot_id = x.lot_id and x.kind = 'listing'),
            'seller', case when x.kind = 'listing' and t.seller_id is not null then jsonb_build_object('id', t.seller_id, 'member', (select n.name from member_names n where n.user_id = t.seller_id)) end)
            order by x.picked_at, x.id)
          from screen_samples x join screen_checks k on k.id = x.check_id join lots t on t.id = x.lot_id where x.status = 'waiting' and screen_sample_open(x.check_id)), '[]'::jsonb),
      'checked', (select jsonb_build_object('listing', count(*) filter (where kind = 'listing'), 'question', count(*) filter (where kind = 'question')) from c),
      'flags', (select jsonb_build_object('n', count(*), 'right', count(*) filter (where went = 'right'), 'fine', count(*) filter (where went = 'fine'), 'gone', count(*) filter (where went = 'gone'),
                  'waiting', count(*) filter (where went = 'waiting')) from c where verdict = 'flag'),
      'samples', (select jsonb_agg(jsonb_build_object('kind', k, 'n', (select count(*) from s where s.kind = k), 'missed', (select count(*) from s where s.kind = k and s.status = 'missed')) order by k) from unnest(array['listing', 'question']) k),
      -- rule by rule: what it flagged for it and what came of that, and how many of those it passed broke it
      'rules', coalesce((select jsonb_agg(jsonb_build_object('reason', r.reason, 'flagged', r.n, 'right', r.good, 'fine', r.fine, 'missed', r.missed) order by r.n + r.missed desc, r.reason) from (
          select r as reason, (select count(*) from c where c.verdict = 'flag' and r = any(c.reasons)) as n, (select count(*) from c where c.went = 'right' and r = any(c.reasons)) as good,
                 (select count(*) from c where c.went = 'fine' and r = any(c.reasons)) as fine, (select count(*) from s where s.status = 'missed' and r = any(s.reasons)) as missed
            from jsonb_array_elements_text(screen_reasons()->'listing') r) r where r.n + r.missed > 0), '[]'::jsonb),
      'models', coalesce((select jsonb_agg(jsonb_build_object('model', m.model, 'checked', m.n, 'flagged', m.flagged, 'sampled', m.sampled, 'missed', m.missed) order by m.n desc) from (
          select c.model, count(*) as n, count(*) filter (where c.verdict = 'flag') as flagged, (select count(*) from s where s.model = c.model) as sampled,
                 (select count(*) from s where s.model = c.model and s.status = 'missed') as missed from c where c.model is not null group by c.model) m), '[]'::jsonb),
      'missed', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'lot', m.lot_id, 'title', t.title, 'reasons', to_jsonb(m.reasons), 'note', m.note, 'at', m.done_at,
                    'by', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), 'up', coalesce(t.status in ('live', 'scheduled'), false)) order by m.done_at desc)
                  from (select * from s where status = 'missed' order by done_at desc limit 20) m left join lots t on t.id = m.lot_id left join profiles p on p.id = m.done_by), '[]'::jsonb),
      'down', coalesce((select jsonb_agg(jsonb_build_object('lot', d.id, 'title', d.title, 'at', d.withdrawn_at, 'why', d.why) order by d.withdrawn_at desc) from (
          select t.id, t.title, t.withdrawn_at, lp.withdrawn_reason as why from screen_checks k join lots t on t.id = k.lot_id left join lot_private lp on lp.lot_id = t.id
           where k.kind = 'listing' and k.current and k.status = 'done' and k.verdict = 'ok' and t.withdrawn_at >= greatest(k.checked_at, v_from) order by t.withdrawn_at desc limit 10) d), '[]'::jsonb),
      'down_n', (select count(*) from screen_checks k join lots t on t.id = k.lot_id where k.kind = 'listing' and k.current and k.status = 'done' and k.verdict = 'ok' and t.withdrawn_at >= greatest(k.checked_at, v_from))));
end $$;

-- the queue: one to look at within five working days, for trust and safety. The kinds there were (migration 163's) are read as they are.
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "background": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "courier": 1, "store": 2, "licence": 2, "make": 2, "lender": 2, "sample": 5, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1, "apiapp": 2}'::jsonb
$$;

create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "background": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"], "sample": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"], "courier": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "lender": ["sales", "safety"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"], "apiapp": ["tech"]}'::jsonb
$$;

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
    "health": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
$$;

alter function public.queue_items() rename to queue_items_core;
create or replace function public.queue_items() returns table(kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  select * from queue_items_core()
  union all
  -- some of what Claude passed, for a person to look at (migration 170): our own check, so nobody's waiting to hear
  select 'sample', s.id::text, s.picked_at, null, business_days_from(s.picked_at, (queue_days()->>'sample')::int), case when s.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', s.kind, 'lot', s.lot_id, 'title', l.title, 'question', left(q.question, 200), 'ends_at', l.ends_at)
    from screen_samples s join lots l on l.id = s.lot_id left join lot_questions q on s.kind = 'question' and q.id::text = s.item
   where s.status = 'waiting' and screen_sample_open(s.check_id)
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'background', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'courier', 'store', 'licence', 'make', 'lender', 'sample', 'campaign', 'adcomplaint', 'invoicing', 'cashout', 'apiapp'));

drop function if exists public.admin_screen_clear(bigint, text);
revoke all on function public.sample_limits(), public.screen_sample_open(bigint), public.screen_samples_pick(timestamptz), public.admin_screen_sample(bigint, boolean, text[], text),
  public.admin_screen_clear(bigint, text, boolean), public.admin_screen_settings(jsonb), public.admin_checks(), public.queue_items(), public.queue_items_core() from public, anon, authenticated;
grant execute on function public.sample_limits(), public.screen_sample_open(bigint), public.screen_samples_pick(timestamptz), public.queue_items(), public.queue_items_core() to service_role;
grant execute on function public.admin_screen_sample(bigint, boolean, text[], text), public.admin_screen_clear(bigint, text, boolean), public.admin_screen_settings(jsonb), public.admin_checks() to authenticated, service_role;
