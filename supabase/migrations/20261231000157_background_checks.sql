-- =====================================================================================================================
-- Background checks on vehicle listings, read again as an offer is accepted (migration 157; register section 111)
--
-- The reference site checks every car listed on it against the police's stolen vehicles, its history and, with a Standard or
-- Premium listing (or for a few dollars on a Basic one), money owing; shows it under the photos; and checks it again, free,
-- as an offer on it is accepted. Here the records are Australia's: NEVDIS, the states' own exchange (stolen, written off,
-- registered), and the PPSR (money owing), read by number plate or VIN through a supplier the API asks (IVehicleChecks).
--   * background_checks holds each time we asked and what came back: what buyers see is the newest answer for the plate or
--     VIN the listing gives now. Nobody can type a result in: not the seller, and not our team.
--   * a listing is asked about as it goes live, when its plate or VIN changes, when a money owing check is added, when its
--     seller asks again (3 times, a day apart) and as an offer on it is accepted. A relist uses an answer up to 14 days old.
--   * recorded as stolen: it can't be bid on, bought or offered on, its auction doesn't sell when it closes, buyers aren't
--     put in touch with its seller, and our team hears at once. Only a clear answer from the records puts that right.
--   * something new as an offer's accepted: the sale doesn't go ahead, its offers close and both sides are told. If the
--     records can't be read in time the sale goes ahead, and both are told before it's paid for if anything turns up.
-- Nothing's asked, sold or shown until the API says a supplier is connected (health_marks 'background').
--
-- The functions written out again at the end are the newest ones with only these changes: tests/unit/background.test.mjs.
-- =====================================================================================================================

-- BACKGROUND_LIMITS and ROAD_VEHICLES in src/lib (background.ts, categories.ts)
create or replace function public.background_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"freshDays": 14, "again": 3, "againHours": 24, "aDay": 10, "tries": 5, "saleSeconds": 8, "keepDays": 365, "noteMin": 5, "noteMax": 300}'::jsonb
$$;
create or replace function public.background_categories() returns text[] language sql immutable set search_path = public as $$
  select array['cars', 'specialist-cars', 'wrecked-cars', 'motorbikes', 'trucks', 'buses', 'caravans', 'trailers', 'horse-floats']
$$;

insert into public.settings (key, value) values ('background', '{"on": true}'::jsonb) on conflict (key) do nothing;

-- Whether they're on: the marketplace's, a supplier connected (the API says so each time its clock runs) and not turned
-- off by our team. 'owing' is whether money owing can be read too.
create or replace function public.background_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', x.ready, 'owing', x.ready and coalesce((x.v->>'owing')::boolean, false))
    from (select platform_mode() and coalesce((m.value->>'ready')::boolean, false)
                 and coalesce((select (value->>'on')::boolean from settings where key = 'background'), true) as ready, m.value as v
            from (select 1) one left join health_marks m on m.key = 'background') x
$$;
-- whether a listing can have a money owing check (a road vehicle, while it can be read)
create or replace function public.background_offered(p_category text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_category = any (background_categories()), false) and (background_state()->>'owing')::boolean
$$;

-- What a listing is looked up by: its number plate and state when it's registered, its VIN or chassis number (with the plate
-- too, when it gives both), or nothing; with what it says it is, which an answer is held to.
create or replace function public.background_identity(l lots) returns jsonb language sql immutable set search_path = public as $$
  select case
    when l.category is null or not (l.category = any (background_categories())) then null
    when l.registration = 'registered' and x.plate <> '' and l.rego_state is not null
      then jsonb_strip_nulls(jsonb_build_object('plate', x.plate, 'state', l.rego_state, 'vin', nullif(x.vin, ''))) || x.says
    when x.vin <> '' then jsonb_build_object('vin', x.vin) || x.says end
    from (select upper(regexp_replace(coalesce(l.rego_plate, ''), '[^A-Za-z0-9]', '', 'g')) as plate,
                 upper(regexp_replace(coalesce(l.vin, ''), '[^A-Za-z0-9]', '', 'g')) as vin,
                 jsonb_build_object('category', l.category, 'make', lower(regexp_replace(trim(coalesce(l.make, '')), '\s+', ' ', 'g')), 'year', l.year) as says) x
$$;
-- The plate or VIN alone; and with what the listing says it is, which is what an answer's kept for: one read for a 2015
-- Mazda says nothing of the same number plate on a listing for something else.
create or replace function public.background_plate(p jsonb) returns text language sql immutable set search_path = public as $$
  select case when p is not null then coalesce(p->>'state', '') || ':' || coalesce(p->>'plate', '') || ':' || coalesce(p->>'vin', '') end
$$;
create or replace function public.background_key(p jsonb) returns text language sql immutable set search_path = public as $$
  select background_plate(p) || ':' || coalesce(p->>'category', '') || ':' || coalesce(p->>'make', '') || ':' || coalesce(p->>'year', '')
$$;
-- whether its background check has money owing: Standard and Premium (and the dealer packages at those levels), or added
create or replace function public.background_owing(l lots) returns boolean language sql immutable set search_path = public as $$
  select coalesce(l.package in ('standard', 'premium'), false) or 'owing' = any (coalesce(l.extras, '{}'))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Each time we asked, and what came back
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.background_checks (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots (id) on delete cascade,
  seller_id uuid references public.profiles (id) on delete set null,
  why text not null check (why in ('listed', 'changed', 'added', 'again', 'sale', 'staff')),
  asked_by uuid references public.profiles (id) on delete set null,
  offer_id bigint references public.price_offers (id) on delete set null,
  copied_from bigint references public.background_checks (id) on delete set null,
  -- what we looked up
  key text not null, plate text, plate_state text, vin text,
  want_records boolean not null, want_owing boolean not null,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'failed', 'skipped')),
  tries int not null default 0,
  queued_at timestamptz not null default now(), next_at timestamptz not null default now(), lease_until timestamptz, done_at timestamptz,
  supplier text, reference text, problem text,
  -- the vehicle and police records (NEVDIS); matched false: they're for something else, or don't know it
  records_at timestamptz, matched boolean, found_is text, found_vin text,
  stolen boolean,
  written_off text check (written_off in ('none', 'repairable', 'statutory', 'inspected', 'other')), written_state text, written_on date,
  registered text check (registered in ('registered', 'unregistered', 'suspended')), rego_state text, rego_until date,
  -- the PPSR; holders are who it's recorded for (only the seller and our team see them)
  owing_at timestamptz, owing boolean, holders text[] not null default '{}',
  -- what our team did about it
  dealt_at timestamptz, dealt_by uuid references public.profiles (id) on delete set null, dealt_note text,
  constraint background_checks_wants check (want_records or want_owing),
  constraint background_checks_looked_up check (plate is not null or vin is not null),
  constraint background_checks_dealt check ((dealt_at is null) = (dealt_note is null))
);
comment on table public.background_checks is 'Each time we asked the national vehicle, police and PPSR records about a listing, and what they said (migration 157). Server only: buyers read lot_background()';
create index if not exists background_checks_lot on public.background_checks (lot_id, id desc);
create index if not exists background_checks_waiting on public.background_checks (next_at, id) where status = 'waiting';
create index if not exists background_checks_done on public.background_checks (done_at) where copied_from is null;
create index if not exists background_checks_key on public.background_checks (key, seller_id) where status = 'done';
create index if not exists background_checks_failed on public.background_checks (queued_at) where status = 'failed';
create index if not exists background_checks_problem on public.background_checks (id) where problem is not null;
create index if not exists background_checks_staff on public.background_checks (records_at) where dealt_at is null and (stolen or matched = false);
create index if not exists background_checks_offer on public.background_checks (offer_id) where offer_id is not null;
alter table public.background_checks enable row level security;
revoke all on public.background_checks from anon, authenticated;
grant select, insert, update, delete on public.background_checks to service_role;
drop trigger if exists zz_audit_admin on public.background_checks;
create trigger zz_audit_admin after insert or update or delete on public.background_checks for each row execute function audit_admin_write('id');

-- The newest answers for the plate or VIN a listing gives now, as what it says it is (null when it gives neither), and
-- whether one's on its way.
create or replace function public.background_result(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; j jsonb; k text; r background_checks%rowtype; o background_checks%rowtype; w background_checks%rowtype;
begin
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  j := background_identity(l);
  k := background_key(j);
  if k is null then return null; end if;
  select * into r from background_checks where lot_id = p_lot and key = k and records_at is not null order by records_at desc, id desc limit 1;
  select * into o from background_checks where lot_id = p_lot and key = k and owing_at is not null order by owing_at desc, id desc limit 1;
  select * into w from background_checks where lot_id = p_lot and key = k and status = 'waiting' order by id desc limit 1;
  return jsonb_build_object('id', r.id, 'at', r.records_at, 'matched', r.matched, 'is', r.found_is, 'vin', coalesce(r.found_vin, j->>'vin'),
    'stolen', r.stolen, 'written_off', r.written_off, 'written_state', r.written_state, 'written_on', r.written_on,
    'registered', r.registered, 'rego_state', r.rego_state, 'rego_until', r.rego_until,
    'owing_id', o.id, 'owing_at', o.owing_at, 'owing', o.owing, 'holders', to_jsonb(coalesce(o.holders, '{}'::text[])),
    'waiting', w.id is not null, 'waiting_records', coalesce(w.want_records and w.records_at is null, false),
    'waiting_owing', coalesce(w.want_owing and w.owing_at is null, false),
    'failed', r.id is null and w.id is null and exists (select 1 from background_checks where lot_id = p_lot and key = k and status = 'failed'));
end $$;

-- Whether the records say it's stolen, for the plate or VIN it gives now: whatever it says it is, so a changed make or year
-- opens nothing while it's being looked at again.
create or replace function public.background_stolen(p_lot bigint) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; k text; v boolean;
begin
  select * into l from lots where id = p_lot;
  if not found then return false; end if;
  k := background_plate(background_identity(l));
  if k is null then return false; end if;
  select stolen and matched is not false into v from background_checks
   where lot_id = p_lot and starts_with(key, k || ':') and records_at is not null order by records_at desc, id desc limit 1;
  return coalesce(v, false);
end $$;

-- What buyers see on a listing (Background in src/lib/background.ts): null while there's nothing to say.
create or replace function public.lot_background(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; b jsonb;
begin
  select * into l from lots where id = p_lot;
  if not found or l.status in ('draft', 'cancelled') or not (l.category = any (background_categories())) then return null; end if;
  if background_identity(l) is null then
    if not (background_state()->>'on')::boolean or l.status not in ('live', 'scheduled') then return null; end if;
    return jsonb_build_object('state', 'none', 'need', case when l.registration = 'registered' then 'plate' else 'vin' end);
  end if;
  b := background_result(p_lot);
  if b->>'at' is null then
    return case when (b->>'waiting')::boolean then '{"state": "waiting"}'::jsonb when (b->>'failed')::boolean then '{"state": "failed"}'::jsonb end;
  end if;
  if not coalesce((b->>'matched')::boolean, true) then return '{"state": "unmatched"}'::jsonb; end if;
  return jsonb_build_object('state', 'done', 'at', b->'at', 'owing_at', b->'owing_at', 'vin_end', right(b->>'vin', 6),
    'stolen', b->'stolen', 'written_off', b->'written_off', 'written_state', b->'written_state', 'written_on', b->'written_on',
    'registered', b->'registered', 'rego_state', b->'rego_state', 'rego_until', b->'rego_until',
    'owing', b->'owing', 'owing_waiting', b->'waiting_owing');
end $$;

-- What its seller sees besides (SellerBackground): what the records say it is, who's owed, and asking again.
create or replace function public.seller_background(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v jsonb; b jsonb; v_lim jsonb := background_limits(); v_n int; v_last timestamptz; v_open boolean; v_band int; v_price numeric;
begin
  select * into l from lots where id = p_lot;
  if not found or not (auth.role() is null or auth.role() = 'service_role' or l.seller_id = (select auth.uid()) or is_admin()) then return null; end if;
  v := lot_background(p_lot);
  if v is null then return null; end if;
  b := background_result(p_lot);
  v_open := l.status in ('live', 'scheduled') and (background_state()->>'on')::boolean;
  if v_open and b is not null then
    select count(*), max(queued_at) into v_n, v_last from background_checks where lot_id = p_lot and why = 'again';
  end if;
  if v->>'state' = 'done' and b->>'owing' is null and l.status in ('live', 'scheduled') and not background_owing(l) and background_offered(l.category) then
    v_band := listing_lot_band(p_lot);
    v_price := listing_price_lot(p_lot, '{"package": "basic", "extras": ["owing"]}'::jsonb, v_band) - listing_price_lot(p_lot, '{"package": "basic"}'::jsonb, v_band);
  end if;
  return v || jsonb_build_object('plate', background_identity(l)->>'plate', 'plate_state', background_identity(l)->>'state', 'vin', background_identity(l)->>'vin',
    'is', case when v->>'state' = 'unmatched' then b->>'is' end, 'holders', case when (b->>'owing')::boolean then b->'holders' end,
    'says_registered', l.registration = 'registered', 'can_edit', l.status in ('draft', 'scheduled') or (l.status = 'live' and l.bid_count = 0),
    'owing_price', nullif(v_price, 0), 'checking', coalesce((b->>'waiting')::boolean, false),
    'again_left', greatest((v_lim->>'again')::int - coalesce(v_n, 0), 0),
    'again_at', v_last + make_interval(hours => (v_lim->>'againHours')::int), 'open', v_open);
end $$;

-- What a sale's buyer sees on their purchase (SaleBackground): the whole VIN too, so they can search the PPSR themselves
-- before they pay. Its buyer, its seller and our team.
create or replace function public.sale_background(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_lot bigint; l lots%rowtype; v jsonb;
begin
  select i.lot_id into v_lot from invoices i join lots x on x.id = i.lot_id
   where i.id = p_invoice and (auth.role() is null or auth.role() = 'service_role' or i.buyer_id = (select auth.uid()) or x.seller_id = (select auth.uid()) or is_admin());
  if v_lot is null then return null; end if;
  select * into l from lots where id = v_lot;
  if not (l.category = any (background_categories())) then return null; end if;
  v := lot_background(v_lot);
  return coalesce(v, '{}'::jsonb) || jsonb_build_object('state', coalesce(v->>'state', 'none'), 'vin', coalesce(background_result(v_lot)->>'vin', background_identity(l)->>'vin'));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Asking
-- ---------------------------------------------------------------------------------------------------------------------

-- What a listing needs that it hasn't got, or isn't being asked about already: its records, and money owing when it has that
-- check. An answer from the same seller's listing of the same one in the last 14 days (a relist) is used again; anything else
-- waits for the API to ask, 10 a listing a day at most, as each is paid for. Says how many were added.
create or replace function public.background_queue(p_lot bigint, p_why text) returns int
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; j jsonb; k text; v_state jsonb := background_state(); v_records boolean; v_owing boolean; c background_checks%rowtype; v_id bigint; n int := 0;
  v_fresh interval := make_interval(days => (background_limits()->>'freshDays')::int);
begin
  select * into l from lots where id = p_lot;
  if not found or l.status not in ('live', 'scheduled') or not (v_state->>'on')::boolean then return 0; end if;
  j := background_identity(l);
  k := background_key(j);
  perform pg_advisory_xact_lock(hashtext('background:' || p_lot));
  -- what it doesn't say any more isn't asked about
  update background_checks set status = 'skipped', lease_until = null where lot_id = p_lot and status = 'waiting' and why <> 'sale' and key is distinct from k;
  if k is null then return 0; end if;
  v_records := not exists (select 1 from background_checks where lot_id = p_lot and key = k
    and (records_at is not null or (status = 'waiting' and want_records) or (status = 'failed' and want_records and queued_at > now() - interval '1 day')));
  v_owing := background_owing(l) and (v_state->>'owing')::boolean and not exists (select 1 from background_checks where lot_id = p_lot and key = k
    and (owing_at is not null or (status = 'waiting' and want_owing) or (status = 'failed' and want_owing and queued_at > now() - interval '1 day')));
  if v_records then
    -- what an earlier plate or VIN's records said isn't this one's
    update lots set write_off_status = 'unknown' where id = p_lot and write_off_status <> 'unknown';
    select * into c from background_checks where key = k and seller_id = l.seller_id and lot_id <> p_lot and status = 'done'
       and records_at > now() - v_fresh and matched is not false order by records_at desc, id desc limit 1;
    if found then
      insert into background_checks (lot_id, seller_id, why, copied_from, key, plate, plate_state, vin, want_records, want_owing, status, done_at, supplier, reference,
        records_at, matched, found_is, found_vin, stolen, written_off, written_state, written_on, registered, rego_state, rego_until)
      values (p_lot, l.seller_id, p_why, c.id, k, c.plate, c.plate_state, c.vin, true, false, 'done', now(), c.supplier, c.reference,
        c.records_at, c.matched, c.found_is, c.found_vin, c.stolen, c.written_off, c.written_state, c.written_on, c.registered, c.rego_state, c.rego_until)
      returning id into v_id;
      perform background_settle(v_id, null);
      v_records := false; n := n + 1;
    end if;
  end if;
  if v_owing then
    select * into c from background_checks where key = k and seller_id = l.seller_id and lot_id <> p_lot and status = 'done'
       and owing_at > now() - v_fresh order by owing_at desc, id desc limit 1;
    if found then
      insert into background_checks (lot_id, seller_id, why, copied_from, key, plate, plate_state, vin, want_records, want_owing, status, done_at, supplier, reference,
        owing_at, owing, holders)
      values (p_lot, l.seller_id, p_why, c.id, k, c.plate, c.plate_state, c.vin, false, true, 'done', now(), c.supplier, c.reference, c.owing_at, c.owing, c.holders)
      returning id into v_id;
      perform background_settle(v_id, null);
      v_owing := false; n := n + 1;
    end if;
  end if;
  if (v_records or v_owing) and (select count(*) from background_checks where lot_id = p_lot and why in ('listed', 'changed', 'added') and copied_from is null
        and queued_at > now() - interval '1 day') < (background_limits()->>'aDay')::int then
    insert into background_checks (lot_id, seller_id, why, key, plate, plate_state, vin, want_records, want_owing)
    values (p_lot, l.seller_id, p_why, k, j->>'plate', j->>'state', j->>'vin', v_records, v_owing);
    n := n + 1;
  end if;
  return n;
end $$;

-- A listing going live, its plate or VIN added or changed, what it says it is changed (its make or year), a money owing
-- check added. A check never stops a change.
create or replace function public.lots_background_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_was boolean := false; v_why text := 'listed';
begin
  begin
    if tg_op = 'UPDATE' then v_was := old.status in ('live', 'scheduled'); end if;
    if v_was then
      v_why := case when background_key(background_identity(new)) is distinct from background_key(background_identity(old)) then 'changed' else 'added' end;
    end if;
    perform background_queue(new.id, v_why);
  exception when others then
    raise warning 'lots_background_changed %: %', new.id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists zz_lots_background on public.lots;
create trigger zz_lots_background after insert or update of status, category, registration, rego_plate, rego_state, vin, package, extras, make, year on public.lots
  for each row when (new.status in ('live', 'scheduled')) execute function lots_background_changed();

-- One more ask for a listing as it is now, whatever it has already (its seller, our team, or an offer being accepted). Null
-- when there's nothing to ask, or one's waiting already; an offer's own is always asked.
create or replace function public.background_ask(p_lot bigint, p_why text, p_by uuid, p_records boolean, p_owing boolean, p_offer bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; j jsonb; k text; v_id bigint; v_state jsonb := background_state();
begin
  select * into l from lots where id = p_lot;
  j := background_identity(l);
  k := background_key(j);
  if k is null or not (v_state->>'on')::boolean then return null; end if;
  perform pg_advisory_xact_lock(hashtext('background:' || p_lot));
  if p_why <> 'sale' and exists (select 1 from background_checks where lot_id = p_lot and key = k and status = 'waiting') then return null; end if;
  insert into background_checks (lot_id, seller_id, why, asked_by, offer_id, key, plate, plate_state, vin, want_records, want_owing)
  values (p_lot, l.seller_id, p_why, p_by, p_offer, k, j->>'plate', j->>'state', j->>'vin', p_records or not (v_state->>'owing')::boolean, p_owing and (v_state->>'owing')::boolean)
  returning id into v_id;
  return v_id;
end $$;

-- Listings that haven't been asked about: the ones that were live before a supplier was connected, or given a plate or a
-- check while they were off. A few at a time.
create or replace function public.background_sweep(p_limit int default 20) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_state jsonb := background_state();
begin
  if not (v_state->>'on')::boolean then return 0; end if;
  for r in
    select x.id from (select l.id, l.published_at, background_key(background_identity(l)) as k, background_owing(l) and (v_state->>'owing')::boolean as owing
                        from lots l where l.status in ('live', 'scheduled') and l.category = any (background_categories())) x
     where x.k is not null
       and (not exists (select 1 from background_checks c where c.lot_id = x.id and c.key = x.k and (c.records_at is not null or (c.want_records
                         and (c.status = 'waiting' or (c.status = 'failed' and c.queued_at > now() - interval '1 day')))))
            or (x.owing and not exists (select 1 from background_checks c where c.lot_id = x.id and c.key = x.k and (c.owing_at is not null or (c.want_owing
                         and (c.status = 'waiting' or (c.status = 'failed' and c.queued_at > now() - interval '1 day')))))))
     order by x.published_at nulls last, x.id
     limit greatest(1, least(coalesce(p_limit, 20), 200))
  loop
    n := n + background_queue(r.id, 'listed');
  end loop;
  return n;
end $$;

-- One check as the API asks it: what to look up, and which parts are still wanted.
create or replace function public.background_ask_doc(c background_checks) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'lot', c.lot_id, 'why', c.why, 'plate', c.plate, 'state', c.plate_state,
    'vin', coalesce(c.vin, c.found_vin, background_result(c.lot_id)->>'vin'),
    'records', c.want_records and c.records_at is null, 'owing', c.want_owing and c.owing_at is null,
    'category', l.category, 'make', l.make, 'model', l.model, 'year', l.year)
    from lots l where l.id = c.lot_id
$$;

-- What's waiting, for the API's clock: each leased for 3 minutes and counted as a try. One whose listing has ended, or says
-- something else now, isn't asked (an offer's is: it may have sold since).
create or replace function public.background_take(p_limit int default 5) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c background_checks%rowtype; l lots%rowtype; v_out jsonb := '[]'::jsonb;
begin
  if not (background_state()->>'on')::boolean then return v_out; end if;
  for c in select * from background_checks where status = 'waiting' and next_at <= now() and (lease_until is null or lease_until < now())
            order by next_at, id limit greatest(1, least(coalesce(p_limit, 5), 50)) for update skip locked
  loop
    select * into l from lots where id = c.lot_id;
    if c.why <> 'sale' and (l.status not in ('live', 'scheduled') or c.key is distinct from background_key(background_identity(l))) then
      update background_checks set status = 'skipped', lease_until = null where id = c.id;
      continue;
    end if;
    update background_checks set tries = tries + 1, lease_until = now() + interval '3 minutes' where id = c.id;
    v_out := v_out || jsonb_build_array(background_ask_doc(c));
  end loop;
  return v_out;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Answers
-- ---------------------------------------------------------------------------------------------------------------------

-- A part in words, as BACKGROUND says it (src/lib/background.ts).
create or replace function public.background_text(p_part text, p jsonb) returns text language sql immutable set search_path = public as $$
  select case p_part
    when 'stolen' then case (p->>'stolen')::boolean when true then 'Recorded as stolen' when false then 'Not recorded as stolen' else 'Not checked' end
    when 'written' then case p->>'written_off' when 'none' then 'Not recorded as written off' when 'repairable' then 'Recorded as a repairable write-off'
      when 'statutory' then 'Recorded as a statutory write-off' when 'inspected' then 'Written off, then repaired and inspected'
      when 'other' then 'Recorded as written off' else 'Not checked' end
    when 'registered' then case p->>'registered' when 'registered' then 'Registered' when 'unregistered' then 'Not registered'
      when 'suspended' then 'Registration suspended' else 'Not checked' end
    when 'owing' then case (p->>'owing')::boolean when true then 'Money owing recorded' when false then 'No money owing recorded' else 'Not checked' end end
$$;

-- What's against it, in a sentence's words: "it's recorded as stolen and money owing is recorded on it" (null: nothing).
create or replace function public.background_against(p jsonb) returns text language sql immutable set search_path = public as $$
  with x as (select array_remove(array[
      case when (p->>'stolen')::boolean then 'it''s recorded as stolen' end,
      case when coalesce(p->>'written_off', 'none') <> 'none' then case p->>'written_off' when 'inspected' then 'it''s recorded as written off, then repaired and inspected'
        when 'statutory' then 'it''s recorded as a statutory write-off' when 'repairable' then 'it''s recorded as a repairable write-off' else 'it''s recorded as written off' end end,
      case when (p->>'owing')::boolean then 'money owing is recorded on it' end], null) as a)
  select case cardinality(a) when 0 then null when 1 then a[1] when 2 then a[1] || ' and ' || a[2] else a[1] || ', ' || a[2] || ' and ' || a[3] end from x
$$;

-- What's new against it, that its listing hadn't shown: 'stolen', 'written', 'owing'.
create or replace function public.background_news(p_before jsonb, p_now jsonb) returns text[] language sql immutable set search_path = public as $$
  select case when not coalesce((p_now->>'matched')::boolean, true) then '{}'::text[] else array_remove(array[
    case when (p_now->>'stolen')::boolean and not coalesce((p_before->>'stolen')::boolean, false) then 'stolen' end,
    case when coalesce(p_now->>'written_off', 'none') <> 'none' and coalesce(p_before->>'written_off', 'none') = 'none' then 'written' end,
    case when (p_now->>'owing')::boolean and not coalesce((p_before->>'owing')::boolean, false) then 'owing' end], null) end
$$;

-- What an answer changes: the search's "never written off" filter; what buyers had seen, shown on the listing as a change
-- and sent to its bidders and watchers (a first answer only to those there already), with its open offers closed when
-- there's something new against it; and its seller told, when there's something against it or they asked.
create or replace function public.background_settle(p_id bigint, p_before jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c background_checks%rowtype; l lots%rowtype; b jsonb; v_part text; v_from text; v_to text; v_changes text[] := '{}'; v_seen boolean; v_ends timestamptz;
  v_said text; v_do text; v_first boolean; v_news text[]; x price_offers%rowtype;
begin
  select * into c from background_checks where id = p_id;
  select * into l from lots where id = c.lot_id for update;
  if c.key is distinct from background_key(background_identity(l)) then return; end if;
  b := background_result(l.id);
  if c.records_at is not null then
    update lots set write_off_status = case when not coalesce((b->>'matched')::boolean, true) then 'unknown'
        when b->>'written_off' in ('none', 'repairable', 'inspected', 'statutory') then b->>'written_off' else 'unknown' end
     where id = l.id;
  end if;
  v_first := p_before->>'at' is null or not coalesce((p_before->>'matched')::boolean, true);
  -- a listing with nobody watching or bidding yet has nobody a first answer is news to
  v_seen := not v_first or l.bid_count > 0 or exists (select 1 from watchlist where lot_id = l.id);
  if l.status = 'live' and v_seen and coalesce((b->>'matched')::boolean, true) then
    foreach v_part in array array['stolen', 'written', 'registered', 'owing'] loop
      v_from := background_text(v_part, case when v_part <> 'owing' and v_first then '{}'::jsonb else coalesce(p_before, '{}'::jsonb) end);
      v_to := background_text(v_part, b);
      -- the first time it's read, only what's against it is news
      if v_to <> 'Not checked' and v_from <> v_to and (v_from <> 'Not checked' or v_to in ('Recorded as stolen', 'Money owing recorded') or (v_part = 'written' and v_to <> 'Not recorded as written off')) then
        insert into lot_corrections (lot_id, field, label, before, after)
        values (l.id, 'background.' || v_part, 'Background check: ' || case v_part when 'stolen' then 'reported stolen' when 'written' then 'written off' when 'registered' then 'registered' else 'money owing' end,
                v_from, v_to);
        v_changes := v_changes || ('Background check: ' || v_from || ' → ' || v_to);
      end if;
    end loop;
    v_news := background_news(p_before, b);
    if cardinality(v_news) > 0 then
      -- something new against it: nobody's offer stands on what they'd seen, and as with any change to its details it
      -- keeps 24 hours of bidding
      for x in select * from price_offers where lot_id = l.id and status in ('open', 'countered') order by id for update loop
        if price_offer_status(x) <> 'ended' then perform price_offer_close(x, case when 'stolen' = any (v_news) then 'stolen' else 'check' end, l.title); end if;
      end loop;
      update lots set corrected_at = now(), updated_at = now(),
          ends_at = case when live_state is null and ends_at < now() + interval '24 hours' then now() + interval '24 hours' else ends_at end
       where id = l.id returning ends_at into v_ends;
    end if;
    if cardinality(v_changes) > 0 then perform lot_correction_notice(l.id, l.title, l.status, coalesce(v_ends, l.ends_at), v_changes); end if;
  end if;
  if l.seller_id is null or c.why = 'sale' then return; end if;
  -- its seller: what buyers can see against it, and what they can do; or that it came back clear, when they asked
  if not coalesce((b->>'matched')::boolean, true) then
    if v_first and c.why <> 'again' and p_before->>'at' is not null then return; end if;
    v_said := 'We couldn''t match it to the national records, so buyers see that it has no background check. ';
    v_do := case when b->>'is' is not null then 'The records say it''s ' || (b->>'is') || '. ' else '' end || 'Check its number plate or VIN.';
  else
    v_said := background_against(b);
    if v_said is null and c.why <> 'again' then return; end if;
    -- nothing they haven't been told already
    if c.why <> 'again' and p_before is not null and background_against(p_before) is not distinct from v_said then return; end if;
    v_do := case when v_said is null then '' when (b->>'stolen')::boolean
        then 'Nobody can bid on it or buy it while it is. If it''s been found, or the record''s wrong, ask the police to update it, then check it again.'
      when coalesce(b->>'written_off', 'none') <> 'none' and not coalesce((b->>'owing')::boolean, false)
        then 'If that''s wrong, ask the road authority that recorded it to fix it, then check it again. If it''s right, say so in your description.'
      else 'If it''s been paid off, ask the lender to take it off the PPSR, then check it again. If it hasn''t, tell buyers how you''ll pay it off.' end;
    v_said := case when v_said is null then 'Nothing''s recorded against it, and buyers can see that.'
                   else 'Buyers can see that ' || v_said || '. ' end;
  end if;
  perform queue_notice(l.seller_id, 'seller', case when c.why = 'again' then 'We''ve checked your ' || l.title || ' again'
      when (b->>'stolen')::boolean and coalesce((b->>'matched')::boolean, true) then 'Your ' || l.title || ' is recorded as stolen'
      else 'The background check on your ' || l.title end,
    v_said || v_do, '/sell/dashboard?tab=active', 'background:' || c.id);
end $$;

-- An answer from the records (the API's): { supplier, reference, records: { matched, is, vin, stolen, written_off, written_state,
-- written_on, registered, rego_state, rego_until } or null, owing: { any, holders } or null, problem }. What's still
-- wanted is tried again, up to 5 times. For an offer being accepted, it says what's new ('news'): then the sale doesn't go
-- ahead and everyone's told; if it has sold already (the records were slow), both sides are told before it's paid for.
create or replace function public.background_record(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c background_checks%rowtype; l lots%rowtype; v_before jsonb; b jsonb; r jsonb; o jsonb; v_status text; v_news text[] := '{}'; v_why text;
  v_said text; v_inv record; v_lim jsonb := background_limits();
begin
  -- the listing first, as everything else locks it
  select * into l from lots where id = (select lot_id from background_checks where id = p_id) for update;
  select * into c from background_checks where id = p_id for update;
  if c.id is null or c.status <> 'waiting' then return null; end if;
  v_before := background_result(l.id);
  r := case when jsonb_typeof(p->'records') = 'object' then p->'records' end;
  o := case when jsonb_typeof(p->'owing') = 'object' then p->'owing' end;
  if r is not null then
    update background_checks set records_at = now(), matched = coalesce((r->>'matched')::boolean, false), found_is = nullif(left(trim(r->>'is'), 120), ''),
        found_vin = nullif(left(upper(regexp_replace(coalesce(r->>'vin', ''), '[^A-Za-z0-9]', '', 'g')), 20), ''),
        stolen = (r->>'stolen')::boolean,
        written_off = case when r->>'written_off' in ('none', 'repairable', 'statutory', 'inspected', 'other') then r->>'written_off' end,
        written_state = case when upper(r->>'written_state') = any (array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT']) then upper(r->>'written_state') end,
        written_on = (r->>'written_on')::date,
        registered = case when r->>'registered' in ('registered', 'unregistered', 'suspended') then r->>'registered' end,
        rego_state = case when upper(r->>'rego_state') = any (array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT']) then upper(r->>'rego_state') end,
        rego_until = (r->>'rego_until')::date
     where id = p_id;
  end if;
  if o is not null then
    update background_checks set owing_at = now(), owing = coalesce((o->>'any')::boolean, false),
        holders = coalesce((select array_agg(h order by n) from (select left(trim(e), 120) as h, min(i) as n from jsonb_array_elements_text(
          case when jsonb_typeof(o->'holders') = 'array' then o->'holders' else '[]'::jsonb end) with ordinality t(e, i) where trim(e) <> '' group by 1 order by 2 limit 10) y), '{}')
     where id = p_id;
  end if;
  select * into c from background_checks where id = p_id;
  v_status := case when (not c.want_records or c.records_at is not null) and (not c.want_owing or c.owing_at is not null) then 'done'
                   when c.tries >= (v_lim->>'tries')::int then 'failed' else 'waiting' end;
  update background_checks set status = v_status, supplier = coalesce(nullif(left(p->>'supplier', 60), ''), supplier), reference = coalesce(nullif(left(p->>'reference', 120), ''), reference),
      problem = case when v_status = 'done' then null else coalesce(nullif(left(p->>'problem', 300), ''), 'No answer') end,
      done_at = case when v_status = 'done' then now() end, lease_until = null,
      -- a minute, 5, 20, then an hour later
      next_at = case when v_status = 'waiting' then now() + make_interval(mins => (array[1, 5, 20, 60, 60])[least(greatest(c.tries, 1), 5)]) else next_at end
   where id = p_id;
  if r is null and o is null then return jsonb_build_object('status', v_status, 'news', '[]'::jsonb); end if;
  b := background_result(l.id);
  if c.why = 'sale' then v_news := background_news(v_before, b); end if;
  if cardinality(v_news) > 0 and l.status = 'live' then
    -- the sale doesn't go ahead: background_settle() closes the offer
    v_why := case when 'stolen' = any (v_news) then 'stolen' else 'check' end;
    perform queue_notice(l.seller_id, 'seller', 'The sale of your ' || l.title || ' didn''t go ahead',
      'We checked it again as the offer was accepted, and ' || background_against(b) || '. Buyers can see that on your listing now. '
        || case when v_why = 'stolen' then 'If it''s been found, or the record''s wrong, ask the police to update it, then check it again.'
                else 'Put it right if it''s wrong, or tell buyers about it, and they can offer again.' end,
      '/sell/dashboard?tab=active', 'background-sale:' || c.id);
  end if;
  perform background_settle(p_id, v_before);
  if (b->>'stolen')::boolean and not coalesce((v_before->>'stolen')::boolean, false) then
    perform queue_staff_email(l.id, 'Recorded as stolen: ' || l.title, 'The national records say it''s stolen' || case when coalesce((b->>'matched')::boolean, true) then '. Nobody can bid on it or buy it while they do.'
      else ', but they''re for something else (' || coalesce(b->>'is', 'not known') || '), so check its number plate or VIN.' end, '/admin/listings/' || l.id, 'background-stolen:' || c.id);
  end if;
  -- sold while the records were slow: told before it's paid for
  if cardinality(v_news) > 0 and l.status <> 'live' then
    select i.id, i.buyer_id, i.status into v_inv from price_offers y join invoices i on i.id = y.invoice_id where y.id = c.offer_id and i.status <> 'cancelled';
    if v_inv.id is not null then
      v_said := 'We checked it again as it sold, and the records took a while. They say ' || background_against(b) || '.';
      perform queue_notice(v_inv.buyer_id, 'account', 'Read this before you pay for the ' || l.title,
        v_said || case when 'stolen' = any (v_news) then ' Don''t pay for it.' else ' Sort it out with the seller before you pay.' end || ' Its background check is on your purchase.',
        '/account/invoices/' || v_inv.id, 'background-sold:' || c.id);
      perform queue_notice(l.seller_id, 'seller', 'Your buyer has been told about the ' || l.title, v_said || ' They can see it on their purchase, so talk to them about it.',
        '/sell/dashboard?tab=sold', 'background-sold-seller:' || c.id);
    end if;
  end if;
  return jsonb_build_object('status', v_status, 'news', to_jsonb(v_news), 'why', v_why);
end $$;

-- An offer about to be accepted (its seller, or its buyer taking the counter-offer): what the API asks first, or null when
-- there's nothing to ask (the accept itself says so if it can't go ahead).
create or replace function public.background_sale_start(p_user uuid, p_lot bigint, p_offer bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x price_offers%rowtype; l lots%rowtype; v_id bigint; c background_checks%rowtype; v_n int; v_last timestamptz;
begin
  if p_user is null or not (background_state()->>'on')::boolean then return null; end if;
  if p_offer is not null then
    select * into x from price_offers where id = p_offer and seller_id = p_user;
    if x.id is null or price_offer_status(x) <> 'open' then return null; end if;
  else
    select * into x from price_offers where lot_id = p_lot and buyer_id = p_user order by n desc limit 1;
    if x.id is null or price_offer_status(x) <> 'countered' then return null; end if;
  end if;
  select * into l from lots where id = x.lot_id;
  if l.status <> 'live' or l.ends_at <= now() or background_identity(l) is null then return null; end if;
  -- pressed again: the answer from a moment ago stands, and so does today's newest once it's had 10 in a day (each is paid for)
  select count(*), max(done_at) filter (where status = 'done') into v_n, v_last from background_checks
   where lot_id = l.id and why = 'sale' and key = background_key(background_identity(l)) and queued_at > now() - interval '1 day';
  if v_last > now() - interval '10 minutes' or (v_last is not null and v_n >= (background_limits()->>'aDay')::int) then return null; end if;
  v_id := background_ask(l.id, 'sale', p_user, true, true, x.id);
  if v_id is null then return null; end if;
  update background_checks set tries = 1, lease_until = now() + interval '1 minute' where id = v_id returning * into c;
  return background_ask_doc(c);
end $$;

-- Its seller asks again: 3 times a listing, a day apart.
create or replace function public.background_again(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; v_lim jsonb := background_limits(); v_n int; v_last timestamptz; v_id bigint;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from v_uid then raise exception 'background:we couldn''t find that listing in your account'; end if;
  if not (l.category = any (background_categories())) then raise exception 'background:that kind of listing doesn''t have a background check'; end if;
  if l.status not in ('live', 'scheduled') then raise exception 'background:it isn''t listed now, so there''s nothing to check'; end if;
  if not (background_state()->>'on')::boolean then raise exception 'background:background checks aren''t available right now. Try again later'; end if;
  if background_identity(l) is null then raise exception 'background:add its number plate or VIN first'; end if;
  if (background_result(p_lot)->>'waiting')::boolean then raise exception 'background:it''s being checked now. Have another look in a few minutes'; end if;
  select count(*), max(queued_at) into v_n, v_last from background_checks where lot_id = p_lot and why = 'again';
  if v_n >= (v_lim->>'again')::int then raise exception 'background:you''ve checked it 3 times. If something''s still wrong, contact us'; end if;
  if v_last > now() - make_interval(hours => (v_lim->>'againHours')::int) then raise exception 'background:you checked it in the last day. Try again tomorrow'; end if;
  v_id := background_ask(p_lot, 'again', v_uid, true, background_owing(l));
  return seller_background(p_lot);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Our team, the clock and the tidy-up
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_background(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not exists (select 1 from lots l where l.id = p_lot and l.category = any (background_categories())) then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'why', c.why, 'status', c.status, 'at', coalesce(c.done_at, c.queued_at), 'plate', c.plate, 'plate_state', c.plate_state, 'vin', coalesce(c.found_vin, c.vin),
      'records_at', c.records_at, 'matched', c.matched, 'is', c.found_is, 'stolen', c.stolen, 'written_off', c.written_off, 'registered', c.registered,
      'owing_at', c.owing_at, 'owing', c.owing, 'holders', to_jsonb(c.holders), 'supplier', c.supplier, 'reference', c.reference, 'problem', c.problem, 'tries', c.tries, 'copied', c.copied_from is not null,
      'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = c.asked_by),
      'dealt', case when c.dealt_at is not null then jsonb_build_object('at', c.dealt_at, 'note', c.dealt_note,
        'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = c.dealt_by)) end) order by c.id desc), '[]'::jsonb) into v
    from (select * from background_checks where lot_id = p_lot order by id desc limit 12) c;
  return jsonb_build_object('now', seller_background(p_lot), 'checks', v, 'state', background_state());
end $$;

-- 'again': asked again now. 'match': what the records are for is this one (a make written another way, say), so buyers see
-- it. 'dealt': what our team did about it; the records still say what they say, so a stolen one stays stopped.
create or replace function public.admin_background_do(p_lot bigint, p_do text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_note text := trim(coalesce(p_note, '')); c background_checks%rowtype; v_before jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if p_do = 'again' then
    if background_identity(l) is null then raise exception 'background:add its number plate or VIN first'; end if;
    if not (background_state()->>'on')::boolean then raise exception 'background:background checks aren''t available right now. Try again later'; end if;
    if background_ask(p_lot, 'staff', auth.uid(), true, background_owing(l)) is null then raise exception 'background:it''s being checked now. Have another look in a few minutes'; end if;
    return admin_background(p_lot);
  end if;
  if p_do not in ('match', 'dealt') or p_do is null then raise exception 'background:that didn''t work. Try again'; end if;
  if char_length(v_note) < (background_limits()->>'noteMin')::int or char_length(v_note) > (background_limits()->>'noteMax')::int then raise exception 'reason_needed'; end if;
  v_before := background_result(p_lot);
  select * into c from background_checks where id = (v_before->>'id')::bigint for update;
  if c.id is null then raise exception 'background:there''s nothing recorded to deal with'; end if;
  if p_do = 'match' then
    if c.matched is not false then raise exception 'background:the records already match this listing'; end if;
    update background_checks set matched = true, dealt_at = now(), dealt_by = auth.uid(), dealt_note = v_note where id = c.id;
    perform background_settle(c.id, v_before);
  else
    update background_checks set dealt_at = now(), dealt_by = auth.uid(), dealt_note = v_note where id = c.id;
  end if;
  return admin_background(p_lot);
end $$;

-- The API's clock says each time it runs whether a supplier's connected, and Site health reads what's waiting.
create or replace function public.background_mark(p_ready boolean, p_owing boolean, p_supplier text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  v := jsonb_build_object('ready', coalesce(p_ready, false), 'owing', coalesce(p_owing, false), 'supplier', p_supplier,
    'off', not coalesce((select (value->>'on')::boolean from settings where key = 'background'), true),
    'waiting', (select count(*) from background_checks where status = 'waiting'),
    'oldest', coalesce((select floor(extract(epoch from now() - min(queued_at)))::bigint from background_checks where status = 'waiting'), 0),
    'done', (select count(*) from background_checks where done_at > now() - interval '24 hours' and copied_from is null),
    'failed', (select count(*) from background_checks where status = 'failed' and queued_at > now() - interval '24 hours'),
    'problem', (select problem from background_checks where problem is not null and queued_at > now() - interval '24 hours' order by id desc limit 1));
  insert into health_marks (key, at, value) values ('background', now(), v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- A year after its listing ended, what was recorded goes.
create or replace function public.background_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from background_checks c using lots l
   where l.id = c.lot_id and l.status not in ('live', 'scheduled', 'draft')
     and greatest(coalesce(l.ends_at, l.updated_at), c.queued_at) < now() - make_interval(days => (background_limits()->>'keepDays')::int);
  get diagnostics n = row_count;
  return n;
end $$;

-- Recorded as stolen: buyers aren't put in touch with its seller either (its number, the email form and live chat).
create or replace function public.background_no_contact() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if background_stolen(new.lot_id) then raise exception 'background:it''s recorded as stolen, so it can''t be bid on or bought until that''s cleared up'; end if;
  return new;
end $$;
drop trigger if exists aa_lot_calls_background on public.lot_calls;
create trigger aa_lot_calls_background before insert on public.lot_calls for each row execute function background_no_contact();
drop trigger if exists aa_chats_background on public.chats;
create trigger aa_chats_background before insert on public.chats for each row execute function background_no_contact();
drop trigger if exists aa_lot_enquiries_background on public.lot_enquiries;
create trigger aa_lot_enquiries_background before insert on public.lot_enquiries for each row execute function background_no_contact();

-- ---------------------------------------------------------------------------------------------------------------------
-- The money owing check a Basic listing's seller can add, and what closes an offer
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots drop constraint if exists lots_extras_check;
alter table public.lots add constraint lots_extras_check check (extras <@ array['subtitle', 'highlight', 'feature', 'owing']::text[]);
update public.settings set value = jsonb_set(value, '{extras,owing}', '3.3'::jsonb) where key = 'selling' and value ? 'extras' and not (value->'extras' ? 'owing');
insert into public.catalogue_products (code, name, phrase, settings_key, amount_path, banded, account, notice_days, plannable, link, sort)
values ('extra.owing', 'Money owing check', 'a Money owing check', 'selling', array['extras', 'owing'], false, '4110', 14, true, '/sell', 95) on conflict (code) do nothing;
insert into public.catalogue_prices (product, band, starts_on, amount, why, applied_at)
select 'extra.owing', null, date '2026-01-01', 3.3, 'The price at launch', now()
 where not exists (select 1 from public.catalogue_prices where product = 'extra.owing');

-- someone on our team can say they're on one
alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'background', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'make', 'campaign', 'adcomplaint', 'invoicing', 'cashout', 'apiapp'));

alter table public.price_offers drop constraint if exists price_offers_why_check;
alter table public.price_offers add constraint price_offers_why_check
  check (why = any (array['sold', 'bought', 'listing', 'off', 'seller', 'reserve', 'bid', 'price', 'quantity', 'changed', 'account', 'check', 'stolen']));

-- the terms and seller terms change with it (28 December 2026)
update public.settings set value = value || jsonb_build_object('buyer_version', '2026-12-28', 'seller_version', '2026-12-28') where key = 'terms';

-- An auction that didn't sell because it's recorded as stolen: its bidders and its seller are told why.
create or replace function public.background_not_sold(p_lot bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_users uuid[];
begin
  select * into l from lots where id = p_lot;
  select array_agg(bidder_id) into v_users from max_bids where lot_id = p_lot;
  if v_users is not null then
    perform queue_notice_many(v_users, 'account', 'The ' || l.title || ' didn''t sell',
      'It''s recorded as stolen in the national records, so its auction closed without a sale and nobody has bought it. You don''t need to do anything.', '/lot/' || p_lot, 'background-no-sale:' || p_lot);
  end if;
  perform queue_notice(l.seller_id, 'seller', 'Your ' || l.title || ' didn''t sell',
    'It''s recorded as stolen in the national records, so its auction closed without a sale. If it''s been found, or the record''s wrong, ask the police to update it, then list it again.',
    '/sell/dashboard?tab=unsold', 'background-no-sale-seller:' || p_lot);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The newest functions, each with only what background checks change
-- ---------------------------------------------------------------------------------------------------------------------

-- Standard and Premium include the money owing check, as the reference site's do
create or replace function public.listing_included(p_package text) returns text[]
language sql immutable as $$
  select case p_package when 'premium' then array['subtitle', 'highlight', 'feature', 'owing']
                        when 'standard' then array['subtitle', 'owing'] else array[]::text[] end
$$;

create or replace function public.listing_plan_clean(p jsonb) returns jsonb
language sql immutable as $$
  select jsonb_build_object('package', y.pk, 'extras', coalesce((
    select jsonb_agg(e order by e) from (
      select distinct e from jsonb_array_elements_text(case when jsonb_typeof(p->'extras') = 'array' then p->'extras' else '[]'::jsonb end) e
       where e in ('subtitle', 'highlight', 'feature', 'owing') and not (e = any(listing_included(y.pk)))) x), '[]'::jsonb))
  from (select case when p->>'package' in ('basic', 'standard', 'premium') then p->>'package' else 'basic' end pk) y
$$;

create or replace function public.listing_plan_name(p jsonb) returns text
language sql immutable set search_path = public as $$
  select (case c->>'package' when 'premium' then 'Premium' when 'standard' then 'Standard' else 'Basic' end)
      || coalesce((select string_agg(' + ' || case e when 'subtitle' then 'Subtitle' when 'highlight' then 'Highlight' when 'owing' then 'Money owing check' else 'Home page' end, '' order by e)
                     from jsonb_array_elements_text(c->'extras') e), '')
    from (select listing_plan_clean(coalesce(p, '{}'::jsonb)) c) x
$$;

create or replace function public.listing_price_on(p_selling jsonb, p_plan jsonb, p_band int) returns numeric
language sql stable set search_path = public as $$
  with s as (select coalesce(p_selling, '{}'::jsonb) v),
       d as (select '{"basic": [19, 39, 49], "standard": [39, 69, 89], "premium": [69, 109, 149]}'::jsonb pk,
                    '{"basic": [9, 29, 39], "standard": [29, 59, 79], "premium": [59, 99, 139]}'::jsonb cpk,
                    '{"subtitle": 5, "highlight": 9, "feature": 29, "owing": 3.3}'::jsonb ex,
                    '{"basic": 0, "standard": 0.81, "premium": 3.24}'::jsonb ppk,
                    '{"subtitle": 0.45, "highlight": 0.81, "feature": 2.83, "owing": 0}'::jsonb pex),
       p as (select listing_plan_clean(p_plan) j)
  select case when p_band = 3 then
      -- parts: band 3 (listing_lot_band)
      coalesce((coalesce(s.v->'parts'->'packages', d.ppk)->>(p.j->>'package'))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'parts'->'extras', d.pex)->>e)::numeric, (d.pex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0)
    when p_band between 4 and 6 then
      -- an asking price: bands 4 to 6
      coalesce((coalesce(s.v->'classified_packages'->(p.j->>'package'), d.cpk->(p.j->>'package'))->>(p_band - 4))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'extras', d.ex)->>e)::numeric, (d.ex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0)
    else
      coalesce((coalesce(s.v->'packages'->(p.j->>'package'), d.pk->(p.j->>'package'))->>least(greatest(coalesce(p_band, 0), 0), 2))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'extras', d.ex)->>e)::numeric, (d.ex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0) end
    from s, d, p
$$;

create or replace function public.listing_plan_merge(p_lot bigint, p_plan jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v jsonb := listing_plan_clean(coalesce(p_plan, '{}'::jsonb)); v_pk text; v_ex text[];
begin
  select * into l from lots where id = p_lot;
  if not found then return v; end if;
  -- the money owing check is offered on a road vehicle while it can be read (migration 157); a listing that has it keeps it
  if v->'extras' ? 'owing' and not ('owing' = any (coalesce(l.extras, '{}'))) and not background_offered(l.category) then
    v := jsonb_set(v, '{extras}', (v->'extras') - 'owing');
  end if;
  if p_plan is null then return listing_plan_clean(jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras))); end if;
  if l.status in ('draft', 'scheduled') and not exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid') then return v; end if;
  v_pk := case when listing_package_rank(v->>'package') >= listing_package_rank(l.package) then v->>'package' else l.package end;
  select array(select distinct e from (select jsonb_array_elements_text(v->'extras') e union select unnest(l.extras)) x) into v_ex;
  return listing_plan_clean(jsonb_build_object('package', v_pk, 'extras', to_jsonb(v_ex)));
end $$;

-- the VIN is one of the seller's own columns, in a stock file, an edit and a correction
create or replace function public.stock_row_columns() returns text[]
language sql immutable set search_path = public as $$
  select array['method', 'asking_price', 'near_offer', 'show_phone', 'takes_offers', 'category', 'kind', 'vehicle_type', 'backdrop', 'title', 'subtitle',
    'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg',
    'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'vin', 'suburb', 'state', 'postcode', 'start_price',
    'buy_now_price', 'quantity', 'run_days', 'end_hour', 'pickup', 'shipping', 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note']
$$;

create or replace function public.seller_edit_listing(p_lot bigint, p_seller uuid, p_row jsonb, p_reserve numeric, p_pay numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l lots%rowtype; v_new lots%rowtype;
  v_fields jsonb; v_band int; v_new_band int; v_plan jsonb; v_due numeric := 0; v_bal numeric; v_entry bigint; v_ends timestamptz;
  v_cover jsonb; v_covered numeric := 0; v_marker text; v_room numeric;
begin
  select * into l from lots where id = p_lot for update;
  if not found or p_seller is null or l.seller_id is distinct from p_seller then raise exception 'edit_not_yours'; end if;
  -- the marketplace's own listings (the agent model's are corrected by our team)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'edit_not_yours'; end if;
  if l.status <> 'live' or l.live_state is not null or l.ends_at is null or l.ends_at <= now() then raise exception 'edit_closed'; end if;
  if l.bid_count > 0 then raise exception 'edit_bids'; end if;
  -- Buy Now only (migration 89): as the reference site's, it can't change once something from it has sold
  if l.method = 'buynow' and l.quantity_sold > 0 then raise exception 'edit_sold'; end if;

  -- what it was listed under stays
  v_new := jsonb_populate_record(l, coalesce(p_row, '{}'::jsonb));
  if v_new.category is distinct from l.category then raise exception 'edit_category'; end if;
  if v_new.state is distinct from l.state then raise exception 'edit_state'; end if;
  if v_new.method is distinct from l.method then raise exception 'edit_method'; end if;
  if l.method <> 'classified' and (v_new.run_days is distinct from l.run_days or v_new.end_hour is distinct from l.end_hour) then raise exception 'edit_close'; end if;
  if l.method <> 'classified' and l.buy_now_price is null and v_new.buy_now_price is not null then raise exception 'edit_buy_now'; end if;
  if not (l.category = any (parts_categories())) and coalesce(l.published_at, l.starts_at, now()) <= now() - interval '7 days'
     and (v_new.kind, v_new.make, v_new.model, v_new.year) is distinct from (l.kind, l.make, l.model, l.year) then
    raise exception 'edit_vehicle';
  end if;

  -- the prices, whole dollars: an asking price (migration 64) and nothing else; or the reserve at least the start, a Buy
  -- Now above the start and at least the reserve
  if l.method = 'classified' then
    if v_new.asking_price is null or v_new.asking_price < 1 or v_new.asking_price <> round(v_new.asking_price) or v_new.asking_price > 10000000 then
      raise exception 'invalid_amount';
    end if;
    p_reserve := null;
  elsif l.method = 'buynow' then
    -- its Buy Now price (each, whole dollars) and how many, 1 to 1,000; never a reserve
    if v_new.buy_now_price is null or v_new.buy_now_price < 1 or v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price > 5000000
       or v_new.quantity is null or v_new.quantity < 1 or v_new.quantity > 1000 then
      raise exception 'invalid_amount';
    end if;
    p_reserve := null;
  elsif v_new.start_price is null or v_new.start_price < 1 or v_new.start_price <> round(v_new.start_price) or v_new.start_price > 5000000
     or (p_reserve is not null and (p_reserve <> round(p_reserve) or p_reserve < v_new.start_price or p_reserve > 10000000))
     or (v_new.buy_now_price is not null and (v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price <= v_new.start_price
         or (p_reserve is not null and v_new.buy_now_price < p_reserve))) then
    raise exception 'invalid_amount';
  end if;

  -- a higher price band costs the difference (never for parts, whose band is their category); a dealer's package covers
  -- its level's part of it (migration 75)
  if not (l.category = any (parts_categories())) then
    v_band := listing_lot_band(p_lot);
    v_new_band := case when l.method = 'classified' then 4 + listing_band(v_new.asking_price) else listing_band(coalesce(p_reserve, v_new.buy_now_price, 0)) end;
    if v_new_band > v_band then
      v_plan := listing_plan_merge(p_lot, null);
      v_cover := case when l.dealer_tier is not null and dealer_package_of(l.seller_id) is not null then dealer_plan(l.dealer_tier) end;
      v_covered := case when v_cover is not null then greatest(listing_price(v_cover, v_new_band) - listing_price(v_cover, v_band), 0) else 0 end;
      v_due := round(greatest(listing_price_lot(p_lot, v_plan, v_new_band) - listing_paid_value(p_lot) - v_covered, 0), 2);
    end if;
  end if;
  if v_due > 0 then
    if p_pay is null or p_pay < v_due then raise exception 'edit_fee:%', trim_scale(v_due); end if;
    if not is_authenticated(p_seller) then raise exception 'not_authenticated'; end if;
    -- on the business's account while monthly invoicing is on (migration 82), else from the balance
    if billing_on(p_seller) then
      v_marker := 'account:' || billing_charge(p_seller, 'raised', v_due, '4110', l.title, p_lot => p_lot,
        p_plan => v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
    else
      perform pg_advisory_xact_lock(hashtext('balance:' || p_seller::text));
      v_bal := balance_of(p_seller);
      -- with AutoPay on (migration 133), the fee can take the balance into debt, within its limit
      v_room := autopay_room(p_seller);
      if v_bal + v_room < v_due then
        if v_room > 0 then raise exception 'autopay_over:%:%:%', trim_scale(v_due), trim_scale(v_bal), trim_scale(v_room); end if;
        raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal);
      end if;
      insert into balance_entries (user_id, kind, amount, lot_id, note)
      values (p_seller, 'listing_fee', -v_due, p_lot, left('Listing fee, higher price band: ' || l.title, 300)) returning id into v_entry;
      v_marker := 'balance:' || v_entry;
    end if;
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
    values (p_lot, p_seller, 'fee', v_due, round(v_due / 11, 2), v_marker,
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
  end if;
  if v_cover is not null then
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, dealer)
    values (p_lot, p_seller, 'credit', v_covered, 0, 'Covered by your ' || initcap(l.dealer_tier) || ' dealer package, in a higher price band',
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true), l.dealer_tier);
  end if;

  -- the seller's own columns, nothing else (the category, state, close, status and money columns never come from here)
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_fields from jsonb_each(coalesce(p_row, '{}'::jsonb))
   where key in ('kind', 'title', 'subtitle', 'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours',
                 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg', 'berths', 'length_m', 'lams', 'registration', 'rego_plate',
                 'rego_state', 'rego_expiry', 'vin', 'suburb', 'postcode', 'start_price', 'buy_now_price', 'pickup', 'shipping',
                 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone', 'quantity');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, vin = v_new.vin, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, ship_free = coalesce(v_new.ship_free, false), ship_per = coalesce(v_new.ship_per, 'item'),
      pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), quantity = case when l.method = 'buynow' then v_new.quantity else quantity end, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

create or replace function public.admin_correct_listing(p_lot bigint, p_row jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new lots%rowtype; v_fields jsonb; v_note text := btrim(coalesce(p_note, '')); v_ends timestamptz;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- the marketplace's own listings (the agent model's are changed in the listing editor)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'not_market'; end if;
  if l.status not in ('live', 'referred', 'offers') then raise exception 'correct_closed'; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_fields from jsonb_each(coalesce(p_row, '{}'::jsonb))
   where key in ('title', 'subtitle', 'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel',
                 'colour', 'engine_cc', 'gvm_kg', 'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'vin',
                 'suburb', 'postcode');
  v_new := jsonb_populate_record(l, v_fields);
  -- a key fact that changes is shown on the listing, sent to bidders and watchers, and keeps 24 hours of bidding
  -- (lot_corrections_log)
  update lots set title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition, make = v_new.make,
      model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, vin = v_new.vin, suburb = v_new.suburb, postcode = v_new.postcode, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  return jsonb_build_object('ok', true, 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

-- in the marketplace what the records say is told by background_settle(), so the search's column says nothing of its own
create or replace function public.lot_corrections_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o jsonb := to_jsonb(old); n jsonb := to_jsonb(new);
  f record; k text; changes text[] := '{}';
begin
  if old.status not in ('live','referred','offers') then return new; end if;
  for f in select * from (values
      ('title','Title'), ('year','Year'), ('make','Make'), ('model','Model'), ('variant','Variant'), ('body','Body'), ('engine','Engine'),
      ('transmission','Transmission'), ('fuel','Fuel'), ('drive','Drive'), ('odometer','Odometer'), ('hours','Hours'),
      ('vin','VIN'), ('build_date','Build date'), ('compliance_date','Compliance date'), ('registration','Registration'),
      ('rego_plate','Plate'), ('rego_state','Registration state'),
      ('rego_expiry','Registration expiry'), ('write_off_status','Write-off status'), ('stolen_clear','Stolen check'),
      ('ppsr_clear','PPSR finance check'), ('keys','Keys'), ('service_books','Service books'), ('runs','Starts and drives'),
      ('known_faults','Known faults'), ('service_history','Service history'), ('roadworthy_note','Roadworthy'),
      ('roadworthy_issued_on','Roadworthy or safety certificate'),
      ('visual_grade','Visual grade'), ('grade_paint','Paint grade'), ('grade_interior','Interior grade'), ('grade_tyres','Tyre grade'),
      ('tyre_tread','Tyre tread'), ('seats','Seats'), ('gvm_kg','GVM'), ('seller_type','Seller'), ('gst_status','GST'),
      ('ev_battery_soh','Battery health'), ('colour','Colour'), ('take','Description'), ('suburb','Collect from'), ('state','State'),
      ('statutory_warranty','Statutory warranty'), ('estimate_low','Estimate (low)'), ('estimate_high','Estimate (high)'),
      ('plates_note','Sold without plates'), ('configuration','Configuration'), ('gcm_kg','GCM'), ('tare_kg','Tare'),
      ('engine_hp','Power'), ('cab','Cab'), ('suspension','Rear suspension'), ('emissions','Emissions'), ('gearbox','Gearbox'),
      ('rear_axles','Rear axles'), ('brakes','Brakes'), ('wheelbase_mm','Wheelbase'), ('fuel_capacity_l','Fuel capacity'),
      ('body_size','Body size'), ('features','Features')) t(field, label)
  loop
    if o->f.field is distinct from n->f.field and not (f.field = 'write_off_status' and platform_mode()) then
      insert into lot_corrections (lot_id, field, label, before, after)
        values (new.id, f.field, f.label, fact_text(f.field, o->f.field), fact_text(f.field, n->f.field));
      changes := changes || case when f.field = 'take' then 'Description updated (see the listing)'
        else f.label || ': ' || fact_text(f.field, o->f.field) || ' → ' || fact_text(f.field, n->f.field) end;
    end if;
  end loop;
  for k in select distinct key from (select jsonb_object_keys(coalesce(o->'disclosures', '{}')) key
                                     union select jsonb_object_keys(coalesce(n->'disclosures', '{}'))) s
           where key not in ('finance_amount','lender_name','lender_ref','rego_expiry','business','runs')
  loop
    if o->'disclosures'->k is distinct from n->'disclosures'->k then
      insert into lot_corrections (lot_id, field, label, before, after)
        values (new.id, 'disclosures.' || k, 'Seller declared: ' || replace(k, '_', ' '),
          fact_text(k, o->'disclosures'->k), fact_text(k, n->'disclosures'->k));
      changes := changes || ('Seller declared ' || replace(k, '_', ' ') || ': ' || fact_text(k, n->'disclosures'->k));
    end if;
  end loop;
  if cardinality(changes) = 0 then return new; end if;

  new.corrected_at := now();
  -- a timed auction keeps 24 hours of bidding after the change (a live one waits 24 hours before it's offered)
  if new.status = 'live' and new.live_state is null and new.ends_at is not null and new.ends_at < now() + interval '24 hours' then
    new.ends_at := now() + interval '24 hours';
  end if;
  perform lot_correction_notice(new.id, new.title, new.status, new.ends_at, changes);
  return new;
end $$;

-- recorded as stolen: no bid, no Buy Now, no offer
create or replace function public.bid_guard(p_lot bigint, p_user uuid) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_seller uuid; v_phone text; v_mobile text; v_terms text; v_current text;
begin
  select l.seller_id, regexp_replace(coalesce(p.seller_phone, ''), '\D', '', 'g')
    into v_seller, v_phone from lots l left join lot_private p on p.lot_id = l.id where l.id = p_lot;
  select regexp_replace(coalesce(mobile, ''), '\D', '', 'g'), terms_version into v_mobile, v_terms from profiles where id = p_user;
  if v_seller = p_user or (length(v_phone) >= 9 and right(v_phone, 9) = right(v_mobile, 9)) then
    raise exception 'own_vehicle';
  end if;
  select value->>'buyer_version' into v_current from settings where key = 'terms';
  if v_current is not null and v_terms is distinct from v_current then
    raise exception 'terms_outdated';
  end if;
  if background_stolen(p_lot) then raise exception 'background:it''s recorded as stolen, so it can''t be bid on or bought until that''s cleared up'; end if;
end $$;

-- and it doesn't sell when it closes
create or replace function public.close_one_lot(p_lot bigint) returns text
language plpgsql security definer set search_path = public as $$
declare l record; v_status text;
  v_days int := setting_num('auction','referral_days')::int;
  v_offer_days int := setting_num('auction','offer_days')::int;
  v_live_only boolean := live_only();
begin
  select lots.*, p.reserve_price into l from lots left join lot_private p on p.lot_id = lots.id where lots.id = p_lot for update of lots;
  if not found or l.status <> 'live' then return null; end if;
  if l.method = 'buynow' then
    -- Buy Now only (migration 89): its purchases are made already; it's sold if any were bought
    v_status := case when l.quantity_sold > 0 then 'sold' else 'passed' end;
    update lots set status = v_status, sold_price = case when v_status = 'sold' then buy_now_price end,
      sold_via = case when v_status = 'sold' then 'buy_now' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
    return v_status;
  end if;
  if l.leader_id is null then
    v_status := case when l.has_reserve and not v_live_only then 'offers' else 'passed' end;
    update lots set status = v_status, decision_by = case when v_status = 'offers' then business_days_from(now(), v_offer_days) end,
      live_state = case when live_state is not null then 'closed' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
  elsif platform_mode() and background_stolen(l.id) then
    -- recorded as stolen (migration 157): it doesn't sell, and the notices are its own
    v_status := 'passed';
    update lots set status = 'passed', notified_status = 'passed', ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
    perform background_not_sold(l.id);
  elsif l.reserve_price is null or l.current_bid >= l.reserve_price then
    v_status := 'sold';
    update lots set status = 'sold', winner_id = l.leader_id, sold_price = l.current_bid, sold_via = 'auction',
      live_state = case when live_state is not null then 'closed' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
    perform create_invoice(l.id, l.leader_id, l.current_bid, 'auction');
  elsif v_live_only then
    -- passed in: below the reserve, so no sale (the highest bidder owes nothing; it can go to a later auction)
    v_status := 'passed';
    update lots set status = 'passed', live_state = case when live_state is not null then 'closed' end,
      ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
  else
    v_status := 'referred';
    update lots set status = 'referred', decision_by = business_days_from(now(), v_days),
      live_state = case when live_state is not null then 'closed' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
  end if;
  return v_status;
end $$;

create or replace function public.price_offer_sell(l public.lots, o public.price_offers, p_price numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_total numeric := p_price * o.quantity; v_out boolean := true; v_left int; v_inv uuid; v_d jsonb; v_ship numeric; v_users uuid[];
begin
  if l.status <> 'live' or l.live_state is not null or l.ends_at <= now() then raise exception 'price_offer:it isn''t listed now'; end if;
  if background_stolen(l.id) then raise exception 'background:it''s recorded as stolen, so it can''t be bid on or bought until that''s cleared up'; end if;
  if exists (select 1 from profiles where id = o.buyer_id and (suspended or deleted_at is not null)) then raise exception 'price_offer:their account has been closed, so there''s no sale to make'; end if;
  if l.method = 'buynow' then
    v_left := l.quantity - l.quantity_sold;
    if o.quantity > v_left then raise exception 'price_offer:there aren''t that many left'; end if;
    v_out := o.quantity = v_left;
  end if;
  perform deposit_check(o.buyer_id, l.id, v_total);
  update price_offers set status = 'accepted' where id = o.id;
  -- what it sold for is on the invoice alone: a listing can be read by anyone. The notices are this function's own, so the
  -- status notices are marked done.
  if l.method = 'buynow' then
    update lots set quantity_sold = quantity_sold + o.quantity,
        status = case when v_out then 'sold' else status end, notified_status = case when v_out then 'sold' else notified_status end,
        winner_id = case when v_out then o.buyer_id else winner_id end, sold_via = case when v_out then 'offer' else sold_via end,
        ends_at = case when v_out then now() else ends_at end, updated_at = now()
     where id = l.id;
  else
    update lots set status = 'sold', winner_id = o.buyer_id, sold_price = null, sold_via = 'offer', ends_at = now(), notified_status = 'sold', updated_at = now()
     where id = l.id;
  end if;
  v_inv := create_invoice(l.id, o.buyer_id, v_total, 'offer', o.quantity);
  perform invoice_delivery_set(v_inv, o.delivery, o.ship_to);
  update price_offers set invoice_id = v_inv where id = o.id;
  insert into watchlist (user_id, lot_id) values (o.buyer_id, l.id) on conflict do nothing;
  select delivery, shipping into v_d, v_ship from invoices where id = v_inv;
  -- the seller, whichever of them accepted; the email (only) carries the buyer's name, mobile and email (migration 64)
  perform queue_notice(l.seller_id, 'seller', 'Sold: ' || case when o.quantity > 1 then sale_what(l.title, o.quantity) else 'your ' || l.title end
      || ' for $' || to_char(v_total, 'FM9,999,999,990'),
    case when o.counter is null then 'You accepted an offer. ' else 'Your counter-offer was accepted. ' end
      || case when sale_arranged(l) then sale_arrange_text(v_total, v_d, v_ship) else sale_seller_text(v_total, v_d, v_ship) end
      || case when l.method <> 'buynow' then '' when v_out then ' That was the last one, so the listing has closed.'
              when v_left - o.quantity = 1 then ' It''s still listed, with 1 left.'
              else ' It''s still listed, with ' || (v_left - o.quantity) || ' left.' end,
    '/sell/dashboard?tab=' || case when v_out then 'sold' else 'active' end, 'seller-sold:' || v_inv, sale_contact_meta(o.buyer_id, 'buyer'));
  -- everyone who bid on an auction that sold this way
  if l.method = 'auction' then
    select array_agg(bidder_id) into v_users from max_bids where lot_id = l.id and bidder_id is distinct from o.buyer_id;
    if v_users is not null then
      perform queue_notice_many(v_users, 'outbid', 'The ' || l.title || ' has sold',
        'The seller was taking offers and accepted one, so the auction has closed and your bid is no longer on it. Thanks for bidding.',
        '/auctions?cat=' || l.category, 'lost:' || l.id);
    end if;
  end if;
  return v_inv;
end $$;

create or replace function public.price_offer_closed_text(p_why text) returns text
language sql immutable as $$
  select case p_why
    when 'sold' then 'It''s sold.'
    when 'bought' then 'You''ve bought it.'
    when 'listing' then 'The listing has closed.'
    when 'off' then 'The listing isn''t taking offers any more.'
    when 'seller' then 'The seller sells as a business now, so the listing doesn''t take offers.'
    when 'reserve' then 'Bidding has met the reserve, so the listing isn''t taking offers any more. You can still bid on it.'
    when 'bid' then 'Bidding has reached it. Offer more, or bid on it.'
    when 'price' then 'The seller''s price has come down to it, or below. Have another look.'
    when 'quantity' then 'There aren''t that many left.'
    when 'changed' then 'The seller has changed the listing. See what''s different, and offer again if you still want it.'
    when 'check' then 'When we checked it again, its background check had changed. See what''s recorded now, and offer again if you still want it.'
    when 'stolen' then 'When we checked it again, it was recorded as stolen, so it can''t be sold here. Don''t buy it.'
    when 'account' then 'Their account has been closed.' end
$$;

-- what our team looks at: recorded as stolen, or the records are for something else
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "background": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "make": 2, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1, "apiapp": 2}'::jsonb
$$;

create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "background": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"], "apiapp": ["tech"]}'::jsonb
$$;

create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (the community watch): our own target, the next business day, or before the listing closes if sooner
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
  -- background checks (migration 157): recorded as stolen, or its plate or VIN is for something else; the same target as a
  -- listing report, and before it closes. One that sold in the last month stays until our team has dealt with it.
  select 'background', c.id::text, c.records_at, null,
         case when l.status = 'live' and l.ends_at > c.records_at
              then least(business_days_from(c.records_at, (d.j->>'background')::int), l.ends_at)
              else business_days_from(c.records_at, (d.j->>'background')::int) end,
         l.seller_id,
         jsonb_build_object('lot', l.id, 'title', l.title, 'stolen', coalesce(c.stolen, false), 'matched', c.matched, 'is', c.found_is,
                            'plate', c.plate, 'vin', c.vin, 'sold', l.status = 'sold', 'ends_at', l.ends_at)
    from d, background_checks c join lots l on l.id = c.lot_id
   where c.dealt_at is null and (c.stolen or c.matched = false) and c.records_at is not null and (c.stolen or c.found_is is not null)
     and (l.status in ('live', 'scheduled') or (l.status = 'sold' and c.records_at > now() - interval '30 days'))
     and c.key = background_key(background_identity(l)) and (background_result(l.id)->>'id')::bigint = c.id
  union all
  -- patterns (migration 99): the same target as a listing report, or before the soonest live auction it's about closes;
  -- whose it is, and who the other member is
  select 'pattern', p.id::text, p.opened_at, null,
         case when (p.facts->>'ends_at')::timestamptz > p.opened_at
              then least(business_days_from(p.opened_at, (d.j->>'pattern')::int), (p.facts->>'ends_at')::timestamptz)
              else business_days_from(p.opened_at, (d.j->>'pattern')::int) end,
         p.user_id,
         jsonb_build_object('pattern', p.kind, 'facts', p.facts, 'member', p.user_id,
           'other', case when p.other_id is null then null else jsonb_build_object('id', p.other_id,
             'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''), 'member', (select n.name from member_names n where n.user_id = p.other_id)) end,
           'reopened', p.cleared_at is not null)
    from d, member_patterns p join profiles u on u.id = p.user_id left join profiles o on o.id = p.other_id
   where p.status = 'open' and u.deleted_at is null and not coalesce(u.suspended, false)
  union all
  -- a chat reported by its buyer or by the business's team (migration 137): the next business day; the member it's about
  -- is the other side (a buyer reported by the team, else the business's owner), with what each said
  select 'chat', x.chat_id::text, x.came, null, business_days_from(x.came, (d.j->>'chat')::int),
         case when x.by_team then ch.buyer_id else ch.seller_id end,
         jsonb_build_object('chat', ch.id, 'store', s.name, 'slug', s.slug, 'title', ch.title, 'lot', ch.lot_id, 'reports', x.n,
           'reasons', x.reasons, 'by', x.roles, 'note', x.note, 'status', ch.status)
    from d cross join (
      select r.chat_id, min(r.created_at) as came, count(*)::int as n, bool_or(r.by_role = 'team') as by_team,
             jsonb_agg(distinct r.reason) as reasons, jsonb_agg(distinct r.by_role) as roles,
             (select left(r2.note, 300) from chat_reports r2 where r2.chat_id = r.chat_id and r2.status = 'open' and r2.note is not null
               order by r2.created_at desc limit 1) as note
        from chat_reports r where r.status = 'open' group by r.chat_id) x
    join chats ch on ch.id = x.chat_id join stores s on s.id = ch.store_id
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
  -- sales that fell through (migration 142, the reference site's way): only once our team is needed. The buyer says it's going
  -- ahead (ready now), or a paid sale they agreed to cancel that the buyer hasn't confirmed (ready after the 3 days)
  select 'sale', p.id::text, p.created_at,
         coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)),
         business_days_from(coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)), (d.j->>'sale')::int),
         p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title,
                            'answer', p.answer, 'answer_note', left(p.answer_note, 300), 'paid', p.paid)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open' and (p.answer = 'going_ahead' or (p.answer is null and p.auto_at is null))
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
  -- authorised makes (migration 111): a make a business asked us to show, checked on the maker's own dealer list within two
  -- business days, and each one shown, checked again a year after it was last checked
  select 'make', m.id::text, case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, null,
         business_days_from(case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, (d.j->>'make')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'make', m.make, 'category', m.category,
           'kind', dealer_make_kind(m.category), 'link', m.link, 'again', m.status = 'approved', 'checked_at', m.checked_at)
    from d, store_makes m join stores s on s.id = m.store_id join profiles u on u.id = s.owner_id
   where (m.status = 'asked' or (m.status = 'approved' and m.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
  union all
  -- ad campaigns (migration 119): one with no banner running two days before it starts, due by its start; one bought by
  -- the thousand views that's fallen behind, whose advertiser we talk to the next business day, before it ends (as Trade
  -- Me does); and one that finished short of its views in the last month, whose report told them we'd be in touch
  select 'campaign', c.id::text, w.came, null,
         case w.why when 'banners' then ad_campaign_from(c.starts_on)
                    when 'behind' then least(business_days_from(w.came, (d.j->>'campaign')::int), ad_campaign_from(c.ends_on))
                    else business_days_from(w.came, (d.j->>'campaign')::int) end,
         null::uuid,
         jsonb_build_object('why', w.why, 'ref', ad_campaign_ref(c.id), 'name', c.name, 'advertiser', c.advertiser, 'spot', c.spot,
           'buy', c.buy, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'started', c.starts_on <= n.today, 'views', c.views, 'shown', n.shown,
           'expected', case when w.why = 'behind' then n.expected end)
    from d cross join ad_campaigns c
    cross join lateral (
      select coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0)::bigint as shown,
             exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) as banner,
             (now() at time zone 'Australia/Brisbane')::date as today,
             case when c.views is null then null
                  else floor(c.views * least(1, greatest(0, extract(epoch from now() - ad_campaign_from(c.starts_on))
                         / extract(epoch from ad_campaign_from(c.ends_on + 1) - ad_campaign_from(c.starts_on)))))::bigint end as expected) n
    cross join lateral (
      select y.why, case y.why when 'banners' then greatest(c.created_at, ad_campaign_from(c.starts_on) - interval '2 days')
                               when 'behind' then c.behind_since
                               else ad_campaign_from(c.ends_on + 1) end as came
        from (select case when c.status = 'booked' and not n.banner and c.ends_on >= n.today and c.starts_on <= n.today + 2 then 'banners'
                          when c.status = 'booked' and n.banner and c.behind_since is not null and c.behind_noted_at is null
                               and c.ends_on >= n.today then 'behind'
                          when c.status = 'booked' and c.buy = 'views' and c.ends_on < n.today and c.ends_on >= n.today - 30
                               and n.shown < c.views and c.short_noted_at is null then 'short' end as why) y) w
   where w.why is not null and c.status = 'booked'
  union all
  -- an ad someone reported (migration 121), in the apps or on the website: our team looks the next business day (Apple's
  -- App Review Guideline 2.5.18 asks that people can report one). The reports about one ad are one item: how many, each
  -- reason with how many said it, and the latest note
  select 'adcomplaint', x.banner_id::text, x.came, null, business_days_from(x.came, (d.j->>'adcomplaint')::int), null::uuid,
         jsonb_build_object('banner', x.banner_id, 'name', p.name, 'advertiser', p.advertiser, 'alt', b.alt, 'kind', b.kind,
           'spots', to_jsonb(b.spots), 'active', b.active, 'reports', x.n, 'reasons', x.reasons, 'note', x.note)
    from d cross join (
      select r.banner_id, min(r.came) as came, sum(r.n)::int as n, jsonb_object_agg(r.reason, r.n) as reasons,
             (select left(c.note, 300) from ad_complaints c
               where c.banner_id = r.banner_id and c.status = 'open' and c.note is not null order by c.created_at desc limit 1) as note
        from (select c.banner_id, c.reason, min(c.created_at) as came, count(*)::int as n
                from ad_complaints c where c.status = 'open' group by c.banner_id, c.reason) r
       group by r.banner_id) x
    join ad_banners b on b.id = x.banner_id
    left join ad_banner_private p on p.banner_id = b.id
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day; with what to look at first (migration 99)
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount, 'held', w.held_at is not null, 'held_reason', w.held_reason,
           'risks', cashout_risks(w.id))
    from d, balance_withdrawals w
   where w.status = 'requested'
  union all
  -- a member at high risk (migration 100) with no pattern of theirs in the queue already: the next business day from when
  -- it went high, or from when it went up again after someone said it looked fine
  select 'risk', r.user_id::text, case when r.seen_at is null then r.high_since else r.rose_at end, null,
         business_days_from(case when r.seen_at is null then r.high_since else r.rose_at end, (d.j->>'risk')::int), r.user_id,
         jsonb_build_object('score', r.score, 'level', r.level, 'reasons', r.reasons, 'again', r.seen_at is not null)
    from d, member_risks r join profiles u on u.id = r.user_id
   where r.level = 'high' and (r.seen_at is null or r.score > r.seen_score)
     and u.deleted_at is null and not coalesce(u.suspended, false)
     and not exists (select 1 from member_patterns mp where mp.user_id = r.user_id and mp.status = 'open')
  union all
  -- an API application waiting for our team (migration 140): checked within two business days, by tech
  select 'apiapp', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'apiapp')::int), a.owner_id,
         jsonb_build_object('name', a.name, 'website', a.website, 'access', case when 'write' = any(a.scopes) then 'write' else 'read' end,
           'changed', a.approved_at is not null, 'members', (select count(*) from api_grants g where g.app_id = a.id))
    from d, api_apps a join profiles o on o.id = a.owner_id
   where a.status = 'waiting' and a.deleted_at is null and o.deleted_at is null and not coalesce(o.suspended, false)
$$;

create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page', 'ad_served', 'lot_background']
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['background_limits()', 'background_categories()', 'background_state()', 'background_offered(text)', 'background_identity(lots)', 'background_plate(jsonb)', 'background_key(jsonb)',
      'background_owing(lots)', 'background_result(bigint)', 'background_stolen(bigint)', 'lot_background(bigint)', 'seller_background(bigint)', 'sale_background(uuid)',
      'background_queue(bigint, text)', 'lots_background_changed()', 'background_ask(bigint, text, uuid, boolean, boolean, bigint)', 'background_sweep(int)',
      'background_ask_doc(background_checks)', 'background_take(int)', 'background_text(text, jsonb)', 'background_against(jsonb)', 'background_news(jsonb, jsonb)',
      'background_settle(bigint, jsonb)', 'background_record(bigint, jsonb)', 'background_sale_start(uuid, bigint, bigint)', 'background_again(bigint)', 'admin_background(bigint)',
      'admin_background_do(bigint, text, text)', 'background_mark(boolean, boolean, text)', 'background_prune()', 'background_no_contact()', 'background_not_sold(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- a listing's own is anyone's to read; the rest are the member's own or our team's, checked inside
  grant execute on function public.lot_background(bigint) to anon, authenticated;
  foreach f in array array['seller_background(bigint)', 'sale_background(uuid)', 'background_again(bigint)', 'admin_background(bigint)', 'admin_background_do(bigint, text, text)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
