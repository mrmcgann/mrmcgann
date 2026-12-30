-- A launch-day rush (build 23 of the comparison; docs/ecosystem-plan.md, stage 7; tests/load has the test and its numbers).
--
-- A copy of Tyrebiter the size of a busy one (150,000 listings for sale, as many that have closed, 600,000 members, 620,000 bids, 1.6 million on watchlists)
-- was hit with far more people than it could take, to see what gave way first. No rule changes here: what was slow
-- answers the same, faster. The pieces, each held to what it replaces by the database tests and unit test `rush`:
--   1  what's for sale in a table of its own (live_lots), with a record of what changes in it (live_changes)
--   2  searching and counting it there, and 3 to 5 listings like this one, listings you might like and the price guide too
--   6  dealer packages looked at once a dealer; 7 emails about saved searches sent for everything new at once
--   8  what's on show checked against what was paid for in one pass; 9 and 10 a business's pages and the dealer directory
--   11 a bid that writes one row and no index
--   12 looks, visits and ad views written together, once a second
--   13 the clock in two lanes, so closing auctions never waits
--   14 an alert a company's too busy to take is sent again, never lost
--   15 the functions every page goes through keep their plans

-- 1. What's for sale, small enough to search. A listing's own row is wide (180 columns, about 2 KB), so a search that had to
--    look at every listing read half a gigabyte. live_lots has only what searching, counting and finding similar listings
--    look at, for live listings only, and is kept by the listing's own trigger, in the same transaction.
create table if not exists public.live_lots (
  id bigint primary key,
  seller_id uuid,
  category text not null,
  kind text,
  make text,
  model text,
  year integer,
  state text,
  district text,
  lat numeric(6,4),
  lng numeric(7,4),
  fuel_group text,
  trans_group text,
  drive text,
  odometer integer,
  hours integer,
  engine_cc integer,
  berths integer,
  length_m numeric(5,2),
  licence_class text,
  lams boolean,
  method text not null,
  seller_type text not null,
  condition text,
  safety smallint,
  registration text,
  runs text,
  write_off_status text not null,
  visual_grade text,
  live_state text,
  sale_id bigint,
  pickup text not null,
  ship_free boolean not null,
  inspected_at date,
  has_reserve boolean not null,
  reserve_met boolean not null,
  current_bid numeric(12,2) not null,
  start_price numeric(12,2) not null,
  buy_now_price numeric(12,2),
  bid_count integer not null,
  boosted boolean not null,
  promo_rank smallint,
  top_at timestamptz,
  home_feature boolean,
  published_at timestamptz,
  ends_at timestamptz,
  search text,
  direct boolean not null,
  -- always 'live': the same words find a listing here and in lots (search_pred())
  status text not null default 'live' check (status = 'live')
) with (fillfactor = 80);
comment on table public.live_lots is 'What searching reads of each live listing, kept by lots'' trigger zz_lots_live (migration 175)';
alter table public.live_lots enable row level security;
drop policy if exists live_lots_read on public.live_lots;
create policy live_lots_read on public.live_lots for select to anon, authenticated using (true);
revoke all on public.live_lots from anon, authenticated;
grant select on public.live_lots to anon, authenticated;
grant all on public.live_lots to service_role;

-- which of them have changed, in order, so anything that keeps a copy (each API server's own search) reads only those: everything from a transaction
-- numbered at or after the oldest one still open when it last looked is read again, so nothing is ever missed. Kept for a quarter of an hour.
create table if not exists public.live_changes (
  at xid8 not null default pg_current_xact_id(),
  id bigint not null,
  made timestamptz not null default now()
);
comment on table public.live_changes is 'Each change to live_lots (a listing with no row there has closed; 0: all of it), for the API servers'' own search; a quarter of an hour of them';
alter table public.live_changes enable row level security;
revoke all on public.live_changes from anon, authenticated;
grant select, insert, update, delete on public.live_changes to service_role;
create index if not exists live_changes_at on public.live_changes (at);

create or replace function public.live_lots_keep() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'DELETE' then
    delete from live_lots where id = old.id;
    if found then insert into live_changes (id) values (old.id); end if;
    return null;
  end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'live' and new.status <> 'live' then return null; end if;
    -- most changes to a live listing are looks and its bidders' own: nothing's written unless something here changed
    if old.status = new.status and
       (old.seller_id, old.category, old.kind, old.make, old.model, old.year, old.state, old.district, old.lat, old.lng, old.fuel_group, old.trans_group, old.drive, old.odometer, old.hours, old.engine_cc, old.berths,
        old.length_m, old.licence_class, old.lams, old.method, old.seller_type, old.condition, old.safety, old.registration, old.runs, old.write_off_status, old.visual_grade, old.live_state, old.sale_id, old.pickup,
        old.ship_free, old.inspected_at, old.has_reserve, old.reserve_met, old.current_bid, old.start_price, old.buy_now_price, old.bid_count, old.boosted, old.promo_rank, old.top_at, old.home_feature, old.published_at,
        old.ends_at, old.search, coalesce(old.fees->>'pay_mode', '') = 'direct')
       is not distinct from
       (new.seller_id, new.category, new.kind, new.make, new.model, new.year, new.state, new.district, new.lat, new.lng, new.fuel_group, new.trans_group, new.drive, new.odometer, new.hours, new.engine_cc, new.berths,
        new.length_m, new.licence_class, new.lams, new.method, new.seller_type, new.condition, new.safety, new.registration, new.runs, new.write_off_status, new.visual_grade, new.live_state, new.sale_id, new.pickup,
        new.ship_free, new.inspected_at, new.has_reserve, new.reserve_met, new.current_bid, new.start_price, new.buy_now_price, new.bid_count, new.boosted, new.promo_rank, new.top_at, new.home_feature, new.published_at,
        new.ends_at, new.search, coalesce(new.fees->>'pay_mode', '') = 'direct') then
      return null;
    end if;
  elsif new.status <> 'live' then
    return null;
  end if;
  -- the listing as it is now, never as it was when this was set off: another trigger may have changed it again since (what one of those changes is
  -- seen to before this is), and an old copy would be left in its place
  update live_lots x set (seller_id, category, kind, make, model, year, state, district, lat, lng, fuel_group, trans_group, drive, odometer, hours, engine_cc, berths, length_m, licence_class, lams, method, seller_type, condition, safety,
        registration, runs, write_off_status, visual_grade, live_state, sale_id, pickup, ship_free, inspected_at, has_reserve, reserve_met, current_bid, start_price, buy_now_price, bid_count, boosted, promo_rank, top_at,
        home_feature, published_at, ends_at, search, direct)
      = (l.seller_id, l.category, l.kind, l.make, l.model, l.year, l.state, l.district, l.lat, l.lng, l.fuel_group, l.trans_group, l.drive, l.odometer, l.hours, l.engine_cc, l.berths, l.length_m, l.licence_class, l.lams,
        l.method, l.seller_type, l.condition, l.safety, l.registration, l.runs, l.write_off_status, l.visual_grade, l.live_state, l.sale_id, l.pickup, l.ship_free, l.inspected_at, l.has_reserve, l.reserve_met, l.current_bid,
        l.start_price, l.buy_now_price, l.bid_count, l.boosted, l.promo_rank, l.top_at, l.home_feature, l.published_at, l.ends_at, l.search, coalesce(l.fees->>'pay_mode', '') = 'direct')
    from lots l where x.id = new.id and l.id = new.id and l.status = 'live';
  if not found then
    insert into live_lots (id, seller_id, category, kind, make, model, year, state, district, lat, lng, fuel_group, trans_group, drive, odometer, hours, engine_cc, berths, length_m, licence_class, lams, method, seller_type, condition, safety,
        registration, runs, write_off_status, visual_grade, live_state, sale_id, pickup, ship_free, inspected_at, has_reserve, reserve_met, current_bid, start_price, buy_now_price, bid_count, boosted, promo_rank, top_at,
        home_feature, published_at, ends_at, search, direct)
      select l.id, l.seller_id, l.category, l.kind, l.make, l.model, l.year, l.state, l.district, l.lat, l.lng, l.fuel_group, l.trans_group, l.drive, l.odometer, l.hours, l.engine_cc, l.berths, l.length_m, l.licence_class, l.lams,
        l.method, l.seller_type, l.condition, l.safety, l.registration, l.runs, l.write_off_status, l.visual_grade, l.live_state, l.sale_id, l.pickup, l.ship_free, l.inspected_at, l.has_reserve, l.reserve_met, l.current_bid,
        l.start_price, l.buy_now_price, l.bid_count, l.boosted, l.promo_rank, l.top_at, l.home_feature, l.published_at, l.ends_at, l.search, coalesce(l.fees->>'pay_mode', '') = 'direct'
        from lots l where l.id = new.id and l.status = 'live' on conflict (id) do nothing;
    if not found then
      -- closed, sold or taken down
      delete from live_lots where id = new.id;
      if not found then return null; end if;
    end if;
  end if;
  insert into live_changes (id) values (new.id);
  return null;
end $function$;
revoke all on function public.live_lots_keep() from public, anon, authenticated;

insert into public.live_lots (id, seller_id, category, kind, make, model, year, state, district, lat, lng, fuel_group, trans_group, drive, odometer, hours, engine_cc, berths, length_m, licence_class, lams, method, seller_type, condition,
    safety, registration, runs, write_off_status, visual_grade, live_state, sale_id, pickup, ship_free, inspected_at, has_reserve, reserve_met, current_bid, start_price, buy_now_price, bid_count, boosted, promo_rank, top_at, home_feature, published_at, ends_at, search, direct)
  select id, seller_id, category, kind, make, model, year, state, district, lat, lng, fuel_group, trans_group, drive, odometer, hours, engine_cc, berths, length_m, licence_class, lams, method, seller_type, condition,
    safety, registration, runs, write_off_status, visual_grade, live_state, sale_id, pickup, ship_free, inspected_at, has_reserve, reserve_met, current_bid, start_price, buy_now_price, bid_count, boosted, promo_rank, top_at, home_feature, published_at, ends_at, search, coalesce(fees->>'pay_mode', '') = 'direct'
  from public.lots where status = 'live'
  on conflict (id) do nothing;

drop trigger if exists zz_lots_live on public.lots;
create trigger zz_lots_live after insert or update or delete on public.lots for each row execute function public.live_lots_keep();
-- whatever else is switched off while something is loaded, this is kept in step
alter table public.lots enable always trigger zz_lots_live;

create index if not exists live_lots_place on public.live_lots (boosted desc, promo_rank desc, (case when promo_rank > 0 then top_at end) desc nulls last, ends_at, id);
create index if not exists live_lots_ends on public.live_lots (ends_at, id);
create index if not exists live_lots_new on public.live_lots (published_at desc nulls last, id);
create index if not exists live_lots_cat_ends on public.live_lots (category, ends_at, id);
create index if not exists live_lots_cat_new on public.live_lots (category, published_at desc nulls last, id);
create index if not exists live_lots_kind on public.live_lots (category, kind, ends_at, id);
create index if not exists live_lots_make on public.live_lots (category, lower(make), (greatest(coalesce(current_bid, 0), coalesce(start_price, 0))), id);
create index if not exists live_lots_model on public.live_lots (category, lower(make), lower(model), (greatest(coalesce(current_bid, 0), coalesce(start_price, 0))), id);
create index if not exists live_lots_place_in on public.live_lots (state, district);
create index if not exists live_lots_lat on public.live_lots (lat);
create index if not exists live_lots_seller on public.live_lots (seller_id);
create index if not exists live_lots_home on public.live_lots (ends_at) where home_feature;
create index if not exists live_lots_make_ends on public.live_lots (category, lower(make), ends_at, id);

-- 2. Searching it. The rules are search_pred()'s, word for word; only the table they're asked of changes: what's closed is still asked of lots.
create or replace function public.search_from(g jsonb) returns text language sql immutable set search_path to 'public' as $function$
  select case when coalesce(nullif(g->>'view', ''), 'live') in ('offers', 'closed') then 'lots' else 'live_lots' end
$function$;

-- A page of a search: the listings' numbers in order, and how far each is (whole kilometres) on a search near a place. The one place
-- the orders are said: search_lots() is the listings themselves, and an API server's own copy (LiveIndex) is held to it by its tests.
create or replace function public.search_ids(f jsonb, p_limit integer default 49, p_offset integer default 0)
returns table (id bigint, km integer, n bigint) language plpgsql stable set search_path to 'public' as $function$
#variable_conflict use_column
declare g jsonb := search_prep(f); p text := search_price(g); ord text; src text := search_from(g); far text := 'null::int';
begin
  -- nearest first, and how far (migration 123): only with a place to be near
  if jsonb_typeof(g->'_o') = 'array' then far := $o$round(earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric))::int$o$; end if;
  ord := case g->>'sort'
    when 'price' then p || ' asc'
    when 'price_desc' then p || ' desc nulls last'
    when 'newest' then 'l.published_at desc nulls last'
    when 'buynow' then 'l.buy_now_price asc nulls last'
    when 'buynow_desc' then 'l.buy_now_price desc nulls last'
    when 'km' then 'coalesce(l.odometer, l.hours) asc nulls last'
    when 'km_desc' then 'coalesce(l.odometer, l.hours) desc nulls last'
    when 'year' then 'l.year desc nulls last'
    when 'year_asc' then 'l.year asc nulls last'
    when 'bids' then 'l.bid_count desc'
    when 'ending' then case when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.ends_at asc' end
    -- then the soonest to close, for listings the same distance away
    when 'near' then case when jsonb_typeof(g->'_o') = 'array' then
      $o$earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric) asc nulls last, l.ends_at asc$o$ end
    else null end;
  ord := coalesce(ord, case when g->>'view' = 'closed' then 'l.ends_at desc'
    else 'l.boosted desc, l.promo_rank desc, case when l.promo_rank > 0 then l.top_at end desc nulls last, l.ends_at asc' end);
  return query execute format('select x.id, x.km, row_number() over () from (select l.id, %s km from %I l where %s order by %s, l.id limit $2 offset $3) x', far, src, search_where(g), ord)
    using g, least(greatest(coalesce(p_limit, 49), 1), 100), least(greatest(coalesce(p_offset, 0), 0), 5000);
end $function$;

create or replace function public.search_lots(f jsonb, p_limit integer default 49, p_offset integer default 0)
returns setof lots language plpgsql stable set search_path to 'public' as $function$
begin
  return query select l.* from search_ids(f, p_limit, p_offset) x join lots l on l.id = x.id order by x.n;
end $function$;

-- The counts beside every filter. Each part of Refine is counted as if it weren't chosen (the makes stay there to change to), so
-- the parts nobody's chosen from are all counted in one pass over what matches, and each one that is chosen in a pass of its own.
create or replace function public.lot_facets(f jsonb) returns jsonb language plpgsql stable set search_path to 'public' as $function$
declare
  g jsonb := search_prep(f);
  src text := search_from(g);
  price text := search_price(g);
  parts text[] := array['cat', 'make', 'state', 'fuel', 'trans', 'drive'];
  cols text[] := array['category', 'make', 'state', 'fuel_group', 'trans_group', 'drive'];
  own text[] := array(select search_pred(g, x) from unnest(parts) with ordinality t(x, n) order by n); -- null: nothing's chosen there
  rest text := search_where(g, parts);
  w_all text := rest;
  w text[] := '{}';       -- for each part, everything chosen but in it
  v_in text[] := '{}';    -- the columns counted together, in one pass over what matches
  v_sets text := '()';
  v_counts text[] := '{}';
  v_types text; v_models text; v_districts text;
  s text; v_all int; r jsonb;
begin
  for i in 1 .. 6 loop
    s := rest;
    for k in 1 .. 6 loop
      if k <> i and own[k] is not null then s := s || ' and ' || own[k]; end if;
    end loop;
    w := array_append(w, s);
    if own[i] is not null then
      w_all := w_all || ' and ' || own[i];
    else
      v_in := v_in || ('l.' || cols[i]) || case when i = 2 then array['l.model'] else '{}'::text[] end;
      v_sets := v_sets || ', (l.' || cols[i] || ')' || case when i = 2 then ', (l.make, l.model)' else '' end;
    end if;
  end loop;
  -- grouping() numbers each of those counts by the columns it isn't by: all of them for the total
  v_all := (1 << cardinality(v_in)) - 1;
  for i in 1 .. 6 loop
    v_counts := array_append(v_counts, case
      when own[i] is null then format('(select jsonb_object_agg(x.%1$I, x.n) from (select %1$I, n from b where k = %2$s and %1$I is not null%3$s) x)', cols[i],
        v_all - (1 << (cardinality(v_in) - array_position(v_in, 'l.' || cols[i]))), case when i = 2 then ' order by n desc limit 120' else '' end)
      when i = 1 then '(select jsonb_object_agg(k, n) from c)'
      else format('(select jsonb_object_agg(x.k, x.n) from (select l.%1$I k, count(*) n from %2$I l where %3$s and l.%1$I is not null group by 1%4$s) x)', cols[i], src, w[i],
        case when i = 2 then ' order by 2 desc limit 120' else '' end) end);
  end loop;
  v_models := case when own[2] is null then format($s$(select jsonb_object_agg(x.k, x.n) from (select make || '|' || model k, n from b where k = %s and make is not null and model is not null order by n desc limit 400) x)$s$,
      v_all - (1 << (cardinality(v_in) - array_position(v_in, 'l.make'))) - (1 << (cardinality(v_in) - array_position(v_in, 'l.model'))))
    else format($s$(select jsonb_object_agg(x.k, x.n) from (select l.make || '|' || l.model k, count(*) n from %I l where %s and l.make is not null and l.model is not null
        and (coalesce(trim($1->>'make'), '') = '' or lower(l.make) = lower(trim($1->>'make'))) group by 1 order by 2 desc limit 400) x)$s$, src, w[2]) end;
  -- the kinds of the category that's chosen, and the districts of the state that is
  v_types := case when coalesce(g->>'cat', '') in ('', 'cheap') then 'null' else
    format($s$(select jsonb_object_agg(x.k, x.n) from (select l.kind k, count(*) n from %I l where %s and l.category = ($1->>'cat') and l.kind is not null group by 1) x)$s$, src, w[1]) end;
  v_districts := case when coalesce(g->>'state', '') = '' then 'null' else
    format($s$(select jsonb_object_agg(x.k, x.n) from (select l.district k, count(*) n from %I l where %s and l.state = upper($1->>'state') and l.district is not null group by 1) x)$s$, src, w[3]) end;
  execute format($q$
    with b as materialized (
      select %1$s k%2$s, count(*) n, count(*) filter (where %3$s < 5000) cheap from %4$I l where %5$s group by grouping sets (%6$s))%7$s
    select jsonb_build_object(
      'total', (select n from b where k = %8$s),
      'cats', coalesce(%9$s, '{}'::jsonb),
      'cheap', %10$s,
      'types', coalesce(%11$s, '{}'::jsonb), 'makes', coalesce(%12$s, '{}'::jsonb), 'models', coalesce(%13$s, '{}'::jsonb), 'states', coalesce(%14$s, '{}'::jsonb), 'districts', coalesce(%15$s, '{}'::jsonb),
      'fuels', coalesce(%16$s, '{}'::jsonb), 'trans', coalesce(%17$s, '{}'::jsonb), 'drives', coalesce(%18$s, '{}'::jsonb))
  $q$, case when cardinality(v_in) = 0 then '0' else 'grouping(' || array_to_string(v_in, ', ') || ')' end, case when cardinality(v_in) = 0 then '' else ', ' || array_to_string(v_in, ', ') end,
       price, src, w_all, v_sets,
       case when own[1] is null then '' else format(', c as materialized (select l.category k, count(*) n, count(*) filter (where %s < 5000) cheap from %I l where %s group by 1)', price, src, w[1]) end,
       v_all, v_counts[1], case when own[1] is null then format('(select cheap from b where k = %s)', v_all) else '(select coalesce(sum(cheap), 0)::bigint from c)' end,
       v_types, v_counts[2], v_models, v_counts[3], v_districts, v_counts[4], v_counts[5], v_counts[6])
  into r using g;
  return r;
end $function$;

-- how many listings are new on a saved search since a member last looked (migration 153's, counting what's live from its own table)
create or replace function public.search_count_since(f jsonb, p_since timestamp with time zone, p_most integer)
 returns integer language plpgsql stable set search_path to 'public' as $function$
declare g jsonb := search_prep(case when jsonb_typeof(f) = 'object' then f - 'view' - 'sort' else '{}'::jsonb end); n int;
begin
  execute format('select count(*) from (select 1 from %s l where l.published_at > $2 and %s limit $3) x', search_from(g), search_where(g))
    into n using g, p_since, greatest(coalesce(p_most, 0), 0);
  return n;
end $function$;

-- 3. Listings like this one (migration 134), found by index on both sides of its price, instead of reading every listing of its make.
--    How alike two listings are is lot_likeness()'s sum, word for word, as one expression the database can work out in place: the
--    seed's parts are given one by one, so nothing's read out of JSON once a listing.
create or replace function public.lot_alike(
  s_cat text, s_kind text, s_make text, s_model text, s_prefix boolean, s_year int, s_ymin int, s_ymax int, s_price float8, s_pmin float8, s_pmax float8, s_km int, s_fuel text, s_trans text, s_state text,
  c_cat text, c_kind text, c_make text, c_model text, c_year int, c_price float8, c_km int, c_fuel text, c_trans text, c_state text)
returns numeric language sql immutable parallel safe as $function$
  select case when s_cat is null or s_cat is distinct from c_cat then 0 else round((10
    + case when s_make = c_make then case when c_model is not null and (c_model = s_model or (s_prefix and left(c_model, length(s_model)) = s_model)) then 60 else 30 end else 0 end
    + case when s_kind = c_kind then 12 else 0 end
    + case when c_year is null then 0 when s_year is not null then greatest(0, 10 - 2 * abs(s_year - c_year))
           when (s_ymin is not null or s_ymax is not null) and c_year between coalesce(s_ymin, 0) and coalesce(s_ymax, 9999) then 10 else 0 end
    + case when c_price is null or c_price <= 0 then 0 when s_price > 0 then 20 * greatest(0, 1 - abs(ln(c_price / s_price)) / ln(2::float8))
           when (s_pmin is not null or s_pmax is not null) and c_price between coalesce(s_pmin, 0) and coalesce(s_pmax, 1e12) then 20 else 0 end
    + case when c_km is not null and s_km is not null then 6 * greatest(0, 1 - abs(s_km - c_km) / 100000.0::float8) else 0 end
    + case when s_fuel = c_fuel then 3 else 0 end
    + case when s_trans = c_trans then 2 else 0 end
    + case when s_state = c_state then 5 else 0 end)::numeric, 3) end
$function$;

create or replace function public.lot_likeness(s jsonb, c public.lots) returns numeric language sql immutable parallel safe set search_path to 'public' as $function$
  select lot_alike(s->>'cat', s->>'kind', s->>'make', s->>'model', s ? 'prefix', (s->>'year')::int, (s->>'ymin')::int, (s->>'ymax')::int, (s->>'price')::float8, (s->>'pmin')::float8, (s->>'pmax')::float8,
    (s->>'km')::numeric::int, s->>'fuel', s->>'trans', s->>'state',
    c.category, c.kind, lower(c.make), lower(c.model), c.year, greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0))::float8, c.odometer, c.fuel_group, c.trans_group, upper(c.state))
$function$;

create or replace function public.lot_similar(p_lot bigint, p_limit integer default 8) returns bigint[] language plpgsql stable set search_path to 'public' as $function$
declare
  me lots%rowtype; mk text; md text; kd text; st text; fu text; tr text; p numeric; pf float8;
  v_lim int := least(greatest(coalesce(p_limit, 8), 1), (suggest_limits()->>'max')::int); r bigint[];
begin
  select * into me from lots where id = p_lot;
  if not found then return '{}'::bigint[]; end if;
  -- what it is (lot_seed()): nothing's alike in what a listing doesn't say
  mk := nullif(lower(me.make), ''); md := nullif(lower(me.model), ''); kd := nullif(me.kind, ''); st := nullif(upper(me.state), ''); fu := nullif(me.fuel_group, ''); tr := nullif(me.trans_group, '');
  p := greatest(coalesce(me.current_bid, 0), coalesce(me.start_price, 0)); pf := nullif(p, 0)::float8;
  with ids as (
    -- the same make and model, nearest the price first; the same make; the same kind; then the category, soonest closing
    (select x.id from (
        (select c.id, greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) px from live_lots c where c.category = me.category and lower(c.make) = mk and lower(c.model) = md
            and greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) >= p order by greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)), c.id limit 121)
        union all
        (select c.id, greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) from live_lots c where c.category = me.category and lower(c.make) = mk and lower(c.model) = md
            and greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) < p order by greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) desc, c.id desc limit 121)) x
      where x.id <> me.id order by abs(x.px - p), x.id limit 120)
    union
    (select x.id from (
        (select c.id, greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) px from live_lots c where c.category = me.category and lower(c.make) = mk
            and greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) >= p order by greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)), c.id limit 121)
        union all
        (select c.id, greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) from live_lots c where c.category = me.category and lower(c.make) = mk
            and greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) < p order by greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) desc, c.id desc limit 121)) x
      where x.id <> me.id order by abs(x.px - p), x.id limit 120)
    union
    (select c.id from live_lots c where c.category = me.category and c.kind = kd and c.id <> me.id order by c.ends_at, c.id limit 120)
    union
    (select c.id from live_lots c where c.category = me.category and c.id <> me.id order by c.ends_at, c.id limit 60)
  )
  select coalesce(array_agg(x.id order by x.v desc, x.ends_at, x.id), '{}'::bigint[]) into r from (
    select c.id, c.ends_at, lot_alike(me.category, kd, mk, md, false, me.year, null, null, pf, null, null, me.odometer, fu, tr, st,
             c.category, c.kind, lower(c.make), lower(c.model), c.year, greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0))::float8, c.odometer, c.fuel_group, c.trans_group, upper(c.state)) v
      from ids join live_lots c on c.id = ids.id
     where c.seller_id is distinct from me.seller_id
     order by v desc, c.ends_at, c.id limit v_lim) x;
  return r;
end $function$;

-- 4. Listings you might like (migrations 134 and 135): the same rules, asked of live_lots, and each make and model looked up once
--    however many of the member's listings are the same.
create or replace function public.suggestions_for(p_user uuid, p_limit integer default 8, p_since timestamptz default null, p_near boolean default false)
returns bigint[] language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_lim int := least(greatest(coalesce(p_limit, 8), 0), (suggest_limits()->>'max')::int);
  v_days int := recently_viewed_days();
  v_parts text[] := parts_categories();
begin
  if p_user is null or v_lim = 0 then return '{}'::bigint[]; end if;
  return coalesce((
      with seen as (
        select r.lot_id, 1.0 / (1 + extract(epoch from now() - r.viewed_at) / 1209600.0) w
          from recently_viewed r where r.member = p_user and r.viewed_at > now() - make_interval(days => v_days)
        union all
        select x.lot_id, 3.0 from watchlist x where x.user_id = p_user and x.created_at > now() - make_interval(days => v_days)
        union all
        select b.lot_id, 3.0 from max_bids b where b.bidder_id = p_user and b.updated_at > now() - make_interval(days => v_days)
      ),
      seen_lots as (select lot_id, sum(w) w from seen group by lot_id),
      seeds as (
        select lot_seed(l) s, sl.w from seen_lots sl join lots l on l.id = sl.lot_id
         where l.seller_id is distinct from p_user and l.status not in ('draft', 'cancelled')
        union all
        select saved_search_seed(ss), 2.0 from saved_searches ss where ss.user_id = p_user
      ),
      top as materialized (
        select t.w, row_number() over (order by t.w desc, t.s::text) k,
               t.s->>'cat' cat, t.s->>'kind' kind, t.s->>'make' make, t.s->>'model' model, t.s ? 'prefix' pre, (t.s->>'year')::int yr, (t.s->>'ymin')::int ymin, (t.s->>'ymax')::int ymax,
               (t.s->>'price')::float8 price, (t.s->>'pmin')::float8 pmin, (t.s->>'pmax')::float8 pmax, (t.s->>'km')::numeric::int km, t.s->>'fuel' fuel, t.s->>'trans' trans, t.s->>'state' state
          from (select s, w from seeds where s ? 'cat' order by w desc, s::text limit (suggest_limits()->>'seeds')::int) t
      ),
      -- what to look for: each category, make, model and kind once (and its state, when only near ones are wanted)
      want as materialized (
        select row_number() over () g, x.* from (select distinct cat, kind, make, model, case when p_near and not (cat = any(v_parts)) then state end near from top) x
      ),
      cand as materialized (
        select t.g, c.id from want t cross join lateral (
          (select x.id from (
              (select c.id, true m, c.ends_at from live_lots c where t.model is not null and c.category = t.cat and lower(c.make) = t.make and lower(c.model) >= t.model and lower(c.model) < t.model || chr(1114111)
                  and (p_since is null or c.published_at >= p_since) and (t.near is null or upper(c.state) = t.near)
                order by c.ends_at, c.id limit 60)
              union all
              (select c.id, coalesce(left(lower(c.model), length(t.model)) = t.model, false), c.ends_at from live_lots c where c.category = t.cat and lower(c.make) = t.make
                  and (p_since is null or c.published_at >= p_since) and (t.near is null or upper(c.state) = t.near)
                order by c.ends_at, c.id limit 60)) x
            group by x.id, x.m, x.ends_at order by x.m desc, x.ends_at, x.id limit 60)
          union
          (select c.id from live_lots c where c.category = t.cat and t.kind is not null and c.kind = t.kind
              and (p_since is null or c.published_at >= p_since) and (t.near is null or upper(c.state) = t.near)
            order by c.ends_at, c.id limit 40)
          union
          (select c.id from live_lots c where c.category = t.cat
              and (p_since is null or c.published_at >= p_since) and (t.near is null or upper(c.state) = t.near)
            order by c.ends_at, c.id limit case when t.kind is null then 40 else 20 end)
        ) c
      ),
      pairs as (
        select l.id, t.k, l.ends_at, t.w * lot_alike(t.cat, t.kind, t.make, t.model, t.pre, t.yr, t.ymin, t.ymax, t.price, t.pmin, t.pmax, t.km, t.fuel, t.trans, t.state,
                 l.category, l.kind, lower(l.make), lower(l.model), l.year, greatest(coalesce(l.current_bid, 0), coalesce(l.start_price, 0))::float8, l.odometer, l.fuel_group, l.trans_group, upper(l.state)) v
          from top t
          join want w on (w.cat, w.kind, w.make, w.model, w.near) is not distinct from (t.cat, t.kind, t.make, t.model, case when p_near and not (t.cat = any(v_parts)) then t.state end)
          join cand cd on cd.g = w.g join live_lots l on l.id = cd.id
         where l.seller_id is distinct from p_user
           and not exists (select 1 from recently_viewed r where r.member = p_user and r.lot_id = l.id)
           and not exists (select 1 from watchlist x where x.user_id = p_user and x.lot_id = l.id)
           and not exists (select 1 from max_bids b where b.bidder_id = p_user and b.lot_id = l.id)
      ),
      -- each once, by the seed it's most like, with how alike it is to all of them together
      best as (select distinct on (id) id, k, v, ends_at, sum(v) over (partition by id) t from pairs order by id, v desc, k),
      ranked as (
        select b.id, b.ends_at, b.v + 0.2 * (b.t - b.v) score,
               row_number() over (partition by b.k order by b.v + 0.2 * (b.t - b.v) desc, b.ends_at, b.id) rn
          from best b where b.v > 0
      )
      select array_agg(x.id order by x.o)
        from (select id, row_number() over (order by rn > 3, score desc, ends_at, id) o from ranked) x where x.o <= v_lim), '{}'::bigint[]);
end $function$;

-- 5. The price guide and Value my car (migrations 143, 150 and 161): the same sums, but what it reads is found by make, model and year
--    first (or by the words that matter, for parts), instead of asking the rule of every listing ever sold.
create index if not exists lots_guide_closed on public.lots (category, public.market_key(make), public.market_key(model), year)
  where status in ('sold', 'passed', 'cancelled') and (fees->>'pay_mode') = 'direct';

create or replace function public.price_guide_sold(p_cat text, p_from timestamptz, p_how text, p_kind text, p_make text, p_model text, p_year integer, p_km integer, p_words text[])
returns table(lot_id bigint, price numeric) language plpgsql stable set search_path to 'public' as $function$
#variable_conflict use_column
declare v_y int := case p_how when 'near' then (price_guide_limits()->>'yearsNear')::int when 'model' then (price_guide_limits()->>'yearsWide')::int end;
begin
  if p_how in ('words_make', 'words') then
    -- a part: one of the words that matter has to be there somewhere before its title's looked at word by word
    return query
      select l.id, lot_sold_for(l)::numeric
        from lots l
       where l.category = p_cat and l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct'
         and l.published_at is not null and coalesce(l.ends_at, l.updated_at) >= p_from and l.search like any (array(select '%' || w || '%' from unnest(p_words) w))
         and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
      union all
      select l.id, l.asking_price::numeric
        from lots l join lot_private pr on pr.lot_id = l.id
       where l.category = p_cat and l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and pr.withdrawn_reason = 'Sold' and pr.withdrawn_by = l.seller_id and l.withdrawn_at >= p_from and l.search like any (array(select '%' || w || '%' from unnest(p_words) w))
         and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
      union all
      select l.id, coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1))::numeric
        from invoices i join lots l on l.id = i.lot_id
       where l.category = p_cat and l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and coalesce(i.status, '') <> 'cancelled' and i.created_at >= p_from and l.search like any (array(select '%' || w || '%' from unnest(p_words) w))
         and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words);
  else
    return query
      select l.id, lot_sold_for(l)::numeric
        from lots l
       where l.category = p_cat and market_key(l.make) = p_make and market_key(l.model) = p_model and (v_y is null or p_year is null or l.year between p_year - v_y and p_year + v_y)
         and l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct'
         and l.published_at is not null and coalesce(l.ends_at, l.updated_at) >= p_from
         and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
      union all
      select l.id, l.asking_price::numeric
        from lots l join lot_private pr on pr.lot_id = l.id
       where l.category = p_cat and market_key(l.make) = p_make and market_key(l.model) = p_model and (v_y is null or p_year is null or l.year between p_year - v_y and p_year + v_y)
         and l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and pr.withdrawn_reason = 'Sold' and pr.withdrawn_by = l.seller_id and l.withdrawn_at >= p_from
         and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
      union all
      select l.id, coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1))::numeric
        from invoices i join lots l on l.id = i.lot_id
       where l.category = p_cat and market_key(l.make) = p_make and market_key(l.model) = p_model and (v_y is null or p_year is null or l.year between p_year - v_y and p_year + v_y)
         and l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and coalesce(i.status, '') <> 'cancelled' and i.created_at >= p_from
         and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words);
  end if;
end $function$;

-- the rule itself, its year asked first: it's asked of thousands of listings at a time
create or replace function public.price_guide_match(l public.lots, p_how text, p_kind text, p_make text, p_model text, p_year integer, p_km integer, p_words text[])
returns boolean language plpgsql stable set search_path to 'public' as $function$
declare t text;
begin
  if p_how in ('words_make', 'words') then
    if not ((p_kind is null or l.kind = p_kind) and (p_how = 'words' or market_key(l.make) = p_make)) then return false; end if;
    -- how many of the words that matter (price_guide_words()) are words of its title
    t := ' ' || regexp_replace(lower(coalesce(l.title, '')), '[^a-z0-9]+', ' ', 'g') || ' ';
    return (select count(*) from unnest(p_words) w where t like '% ' || w || ' %') >= least(2, cardinality(p_words));
  end if;
  if not (p_how = 'any' or p_year is null or (l.year is not null and abs(l.year - p_year) <= (price_guide_limits()->>(case when p_how = 'near' then 'yearsNear' else 'yearsWide' end))::int)) then return false; end if;
  if not (p_how <> 'near' or p_km is null or l.odometer is null or abs(l.odometer - p_km) <= greatest(p_km, 1) * (price_guide_limits()->>'kmShare')::numeric) then return false; end if;
  -- one recorded as written off sells for less: never like one that isn't (migration 161)
  return (l.category = 'wrecked-cars' or coalesce(l.write_off_status, 'unknown') not in ('repairable', 'inspected', 'statutory'))
    and market_key(l.make) = p_make and market_key(l.model) = p_model;
end $function$;

-- price_guide() (migration 161), its last two questions asked the same way
create or replace function public.price_guide(p jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_lim jsonb := price_guide_limits();
  v_least int := (v_lim->>'least')::int;
  v_from timestamptz := now() - make_interval(days => (v_lim->>'days')::int);
  v_cat text := nullif(btrim(coalesce(p->>'category', '')), '');
  v_kind text := nullif(btrim(coalesce(p->>'kind', '')), '');
  v_make text := nullif(market_key(p->>'make'), '');
  v_model text := nullif(market_key(p->>'model'), '');
  v_year int := case when btrim(coalesce(p->>'year', '')) ~ '^\d{4}$' then btrim(p->>'year')::int end;
  v_kmt text := regexp_replace(coalesce(p->>'odometer', ''), '[^0-9]', '', 'g');
  v_km int := case when v_kmt ~ '^\d{1,7}$' then v_kmt::int end;
  v_id bigint := case when coalesce(p->>'id', '') ~ '^\d{1,18}$' then (p->>'id')::bigint end;
  v_parts boolean;
  v_words text[] := '{}';
  v_tiers text[];
  v_how text;
  v_n int := 0;
  v_q float8[];
  a_closed int := 0;
  a_sold int := 0;
  a_start float8;
  f_n int := 0;
  f_q float8[];
  -- migration 161: only for what one's worth (car_value()), never any year; and what a year and 10,000 km have been worth
  v_worth boolean := coalesce(p->>'worth', '') = 'true';
  v_steps value_steps%rowtype;
  v_like text[];
begin
  if not platform_mode() then return null; end if;
  if v_cat is null or not (v_cat = any(selling_categories())) then return jsonb_build_object('why', 'category'); end if;
  v_parts := v_cat = any(parts_categories());
  if v_parts then
    v_words := price_guide_words(p->>'title');
    if cardinality(v_words) = 0 then return jsonb_build_object('why', 'details', 'parts', true); end if;
    v_tiers := case when v_make is null then array['words'] else array['words_make', 'words'] end;
    v_like := array(select '%' || w || '%' from unnest(v_words) w);
  else
    if v_make is null or v_model is null then return jsonb_build_object('why', 'details', 'parts', false); end if;
    v_tiers := case when v_worth then array['near', 'model'] else array['near', 'model', 'any'] end;
    if v_year is not null then select * into v_steps from value_steps where category = v_cat; end if;
  end if;

  -- what they sold for: the narrowest way of finding them with 5 sales, else the widest
  foreach v_how in array v_tiers loop
    select count(*)::int, percentile_cont(array[0.25, 0.5, 0.75]) within group (order by case when v_how = 'any' then s.price else value_moved(s.price, l.year, l.odometer, v_year, v_km, v_steps) end)
      into v_n, v_q
      from price_guide_sold(v_cat, v_from, v_how, v_kind, v_make, v_model, v_year, v_km, v_words) s join lots l on l.id = s.lot_id
     where s.price > 0;
    exit when v_n >= v_least;
  end loop;

  -- similar auctions that closed: how many sold, and what those that sold started at; and what similar listings are for sale for
  -- now: an asking price, or a Buy Now price (never this one). A vehicle's found by its make and model, a part by its words.
  if v_parts then
    select count(*)::int, (count(*) filter (where l.status = 'sold'))::int,
           percentile_cont(0.5) within group (order by l.start_price) filter (where l.status = 'sold')
      into a_closed, a_sold, a_start
      from lots l
     where l.category = v_cat and l.search like any (v_like) and l.method = 'auction' and l.status in ('sold', 'passed') and l.fees->>'pay_mode' = 'direct'
       and l.published_at is not null and l.ends_at >= v_from and l.ends_at <= now()
       and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words);
    select count(*)::int, percentile_cont(array[0.25, 0.75]) within group (order by x.price)
      into f_n, f_q
      from (select (case when l.method = 'classified' then l.asking_price else l.buy_now_price end)::numeric price
              from lots l
             where l.category = v_cat and l.search like any (v_like) and l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.id is distinct from v_id
               and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words)) x
     where x.price > 0;
  else
    select count(*)::int, (count(*) filter (where l.status = 'sold'))::int,
           percentile_cont(0.5) within group (order by l.start_price) filter (where l.status = 'sold')
      into a_closed, a_sold, a_start
      from lots l
     where l.category = v_cat and market_key(l.make) = v_make and market_key(l.model) = v_model and l.method = 'auction' and l.status in ('sold', 'passed') and l.fees->>'pay_mode' = 'direct'
       and l.published_at is not null and l.ends_at >= v_from and l.ends_at <= now()
       and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words);
    select count(*)::int, percentile_cont(array[0.25, 0.75]) within group (order by x.price)
      into f_n, f_q
      from (select (case when l.method = 'classified' then l.asking_price else l.buy_now_price end)::numeric price
              from lots l
             where l.category = v_cat and market_key(l.make) = v_make and market_key(l.model) = v_model and l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.id is distinct from v_id
               and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words)) x
     where x.price > 0;
  end if;

  return jsonb_build_object(
    'why', null, 'parts', v_parts, 'how', v_how, 'days', (v_lim->>'days')::int, 'least', v_least,
    'words', to_jsonb(v_words[1:(v_lim->>'words')::int]), 'found', v_n,
    'moved', case when v_how = 'any' or v_steps.category is null then null when v_km is not null and v_steps.year_step is not null then 'both' when v_steps.year_alone is not null then 'year' end,
    'sold', case when v_n >= v_least then jsonb_build_object('n', v_n, 'low', price_guide_round(v_q[1]::numeric),
      'mid', price_guide_round(v_q[2]::numeric), 'high', price_guide_round(v_q[3]::numeric)) end,
    'auctions', case when a_closed >= v_least then jsonb_build_object('closed', a_closed, 'sold', a_sold,
      'start', case when a_sold >= v_least then price_guide_round(a_start::numeric) end) end,
    'for_sale', case when f_n >= v_least then jsonb_build_object('n', f_n, 'low', price_guide_round(f_q[1]::numeric),
      'high', price_guide_round(f_q[2]::numeric)) end);
end $function$;

-- 6. The dealers' minute (migration 75): whose package has ended is asked once a dealer, not once a listing.
drop index if exists public.lots_dealer_covered;
create index lots_dealer_covered on public.lots (seller_id, id) where dealer_tier is not null and status in ('draft', 'scheduled', 'live');

create or replace function public.dealer_sweep() returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_changed int := 0; v_renewed int := 0; v_down int := 0; v_kept int := 0; v_days int; x bigint; n int;
begin
  -- a cheaper plan, on its day
  for r in select store_id from store_private where next_from is not null and next_from <= now() loop
    perform dealer_plan_due(r.store_id);
    v_changed := v_changed + 1;
  end loop;
  -- a package that ended (the store's off show, or has no package now): what it covered isn't covered any more
  for r in select x.seller_id, (select array_agg(l.id order by l.id) from lots l where l.seller_id is not distinct from x.seller_id and l.dealer_tier is not null and l.status in ('draft', 'scheduled', 'live')) ids
             from (select distinct l.seller_id from lots l where l.dealer_tier is not null and l.status in ('draft', 'scheduled', 'live')) x
            where not exists (select 1 from stores s join store_private p on p.store_id = s.id where s.owner_id = x.seller_id and p.plan <> 'store' and store_live(s)) loop
    n := 0;
    foreach x in array r.ids loop
      if dealer_uncover(x, 'it ended') = 'down' then n := n + 1; else v_kept := v_kept + 1; end if;
    end loop;
    v_down := v_down + n;
    if n > 0 then
      perform queue_notice(r.seller_id, 'seller', 'Your dealer package has ended', 'Your dealer package has ended, so the ' || n
        || case when n = 1 then ' asking-price listing' else ' asking-price listings' end
        || ' it covered came down. Your auctions run on until they close. Start your package again on Your store to list with it.',
        '/account/store', 'dealer-ended:' || r.seller_id || ':' || (now() at time zone 'Australia/Brisbane')::date);
    end if;
  end loop;
  -- an asking price a package covers runs on while the package does: no need to relist
  v_days := coalesce((select catalogue_number(value, '{classified_days}')::int from settings where key = 'selling'), 90);
  with up as (
    update lots l set ends_at = greatest(l.ends_at, now()) + make_interval(days => v_days), updated_at = now()
     where l.dealer_tier is not null and l.status = 'live' and l.method = 'classified' and l.ends_at < now() + interval '1 day'
       and dealer_package_of(l.seller_id) is not null
    returning 1)
  select count(*) into v_renewed from up;
  return jsonb_build_object('changed', v_changed, 'renewed', v_renewed, 'down', v_down, 'kept', v_kept);
end $function$;

-- 7. Saved searches' alerts (migrations 4, 68, 88, 93, 125, 127, 158, 164). Each listing that goes live waits in a short list and is looked at once, instead
-- of every saved search being held against every listing of the last day; a search many people have saved is worked out once for all of them.
-- An email about a saved search goes at most once a day, with everything new on it since the last one; the bell and the app's alerts still come as
-- listings go up.
create table if not exists public.search_alert_lots (
  lot_id bigint primary key,
  at timestamptz not null default now()
);
alter table public.search_alert_lots enable row level security;
revoke all on public.search_alert_lots from anon, authenticated;
grant select, insert, update, delete on public.search_alert_lots to service_role;
create index if not exists search_alert_lots_at on public.search_alert_lots (at);

create or replace function public.live_lots_alerts() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' or new.published_at is distinct from old.published_at then
    insert into search_alert_lots (lot_id) values (new.id) on conflict (lot_id) do nothing;
  end if;
  return null;
end $function$;
revoke all on function public.live_lots_alerts() from public, anon, authenticated;
drop trigger if exists zz_live_lots_alerts on public.live_lots;
create trigger zz_live_lots_alerts after insert or update of published_at on public.live_lots for each row execute function public.live_lots_alerts();

-- when each saved search was last emailed about, and when it's due again (nothing new since: not due). Kept apart from the search itself, so telling
-- thousands of people never holds up one of them opening theirs
create table if not exists public.search_alert_mail (
  search_id uuid primary key references public.saved_searches (id) on delete cascade,
  due_at timestamptz,
  sent_at timestamptz
);
alter table public.search_alert_mail enable row level security;
revoke all on public.search_alert_mail from anon, authenticated;
grant select, insert, update, delete on public.search_alert_mail to service_role;
create index if not exists search_alert_mail_due on public.search_alert_mail (due_at) where due_at is not null;

-- one listing in an alert: what it is and its price
create or replace function public.search_alert_line(l public.lots) returns text language sql stable set search_path to 'public' as $function$
  select l.title || ' · ' || case when l.method = 'tender' then 'tender' when l.price_type <> 'asking' then asking_price_words(l.price_type, l.asking_price) else '$' || to_char(greatest(l.current_bid, l.start_price), 'FM999,999,990') end
$function$;
revoke all on function public.search_alert_line(public.lots) from public, anon, authenticated;
grant execute on function public.search_alert_line(public.lots) to service_role;

-- "3 new matches for “HiLux auto”", and the first ten of them
create or replace function public.search_alert_title(p_count bigint, p_label text) returns text language sql immutable set search_path to 'public' as $function$
  select p_count || ' new match' || case when p_count > 1 then 'es' else '' end || ' for “' || p_label || '”'
$function$;
create or replace function public.search_alert_body(p_lines text, p_count bigint) returns text language sql immutable set search_path to 'public' as $function$
  select p_lines || case when p_count > 10 then E'\n' || 'and ' || (p_count - 10) || ' more' else '' end
$function$;

-- what's gone up on a search since then (never the member's own): how many, and the first ten
create or replace function public.search_alert_new(f jsonb, p_since timestamptz, p_not uuid, out n bigint, out lines text) language plpgsql stable set search_path to 'public' as $function$
declare g jsonb := search_prep(case when jsonb_typeof(f) = 'object' then f - 'view' - 'sort' else '{}'::jsonb end);
begin
  execute format('with x as (select l.id, l.ends_at from %s l where l.published_at > $2 and ($3::uuid is null or l.seller_id is distinct from $3) and %s),
      t as (select id, ends_at from x order by ends_at, id limit 10)
    select (select count(*) from x), (select string_agg(search_alert_line(l), chr(10) order by t.ends_at, t.id) from t join lots l on l.id = t.id)', search_from(g), search_where(g))
    into n, lines using g, p_since, p_not;
end $function$;
revoke all on function public.search_alert_new(jsonb, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.search_alert_new(jsonb, timestamptz, uuid) to service_role;

create or replace function public.queue_search_alerts() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int := 0; v_minute bigint := floor(extract(epoch from now()) / 60)::bigint; v_lots bigint[]; v_sellers uuid[]; v_from timestamptz; r record; v_new record;
begin
  if not pg_try_advisory_xact_lock(hashtext('tyrebiter.search_alerts')) then return 0; end if;

  -- the listings that have gone live since the last run, up to 2,000 at a time
  with x as (delete from search_alert_lots where lot_id in (select lot_id from search_alert_lots order by at limit 2000) returning lot_id)
  select array_agg(l.id), array_agg(distinct l.seller_id) filter (where l.seller_id is not null), min(l.published_at) into v_lots, v_sellers, v_from
    from x join lots l on l.id = x.lot_id where l.status = 'live';

  if v_lots is not null then
    with fresh as materialized (select l.* from lots l where l.id = any (v_lots)),
    -- the saved searches any of them could be for, and each different one once
    sq as materialized (
      select s.id, s.user_id, s.label, s.query, s.created_at, (s.created_at >= v_from or coalesce(s.user_id = any (v_sellers), false)) own from saved_searches s
       where (s.f_cat is null or s.f_cat = 'cheap' or s.f_cat in (select category from fresh)) and (s.f_make is null or s.f_make in (select lower(make) from fresh))),
    q as materialized (select s.* from saved_searches s where s.id in (select (array_agg(id))[1] from sq group by query)),
    nearby as materialized (
      -- where each saved search near a place is (migration 123), worked out once a search, not once a listing
      select q.id, place_point(q.query->>'near') o, search_within(q.query->>'within') km from q where coalesce(q.query->>'near', '') <> ''),
    pair as (
      select q.id sid, l.id lid from q join fresh l on lower(l.make) = q.f_make
      union all select q.id, l.id from q join fresh l on l.category = q.f_cat where q.f_make is null
      union all select q.id, l.id from q cross join fresh l where q.f_make is null and (q.f_cat is null or q.f_cat = 'cheap')),
    hit as materialized (
      select s.query, l.id, l.seller_id, l.published_at, l.ends_at from pair p join q s on s.id = p.sid join fresh l on l.id = p.lid left join nearby nb on nb.id = s.id
       where (nb.id is null or (l.lat is not null and earth_km(l.lat, l.lng, nb.o[1], nb.o[2]) <= nb.km))
      and (s.f_cat is null or s.f_cat = l.category or (s.f_cat = 'cheap' and nullif(greatest(l.current_bid, l.start_price), 0) < 5000))
      and (s.f_type is null or s.f_type = l.kind)
      and (s.f_state is null or s.f_state = l.state)
      and (coalesce(s.query->>'district', '') = '' or l.district = s.query->>'district')
      and (coalesce(s.query->>'safety', '') not in ('3', '4', '5') or l.safety >= f_num(s.query->>'safety'))
      and (coalesce(s.query->>'cond', '') not in ('new', 'demo', 'used') or coalesce(l.condition, 'used') = s.query->>'cond')
      and (s.f_make is null or lower(l.make) = s.f_make)
      and (s.f_model is null or lower(l.model) like s.f_model || '%')
      and (s.f_min is null or nullif(greatest(l.current_bid, l.start_price), 0) >= s.f_min)
      and (s.f_max is null or nullif(greatest(l.current_bid, l.start_price), 0) <= s.f_max)
      and (s.f_ymin is null or l.year >= s.f_ymin)
      and (s.f_ymax is null or l.year <= s.f_ymax)
      and (s.f_km is null or l.odometer <= s.f_km)
      and (s.f_fuel is null or l.fuel_group = s.f_fuel)
      and (s.f_trans is null or l.trans_group = s.f_trans)
      and (s.f_drive is null or l.drive = s.f_drive)
      and (s.query->>'rego' is null or l.registration = s.query->>'rego')
      and (s.query->>'runs' is null or l.runs = s.query->>'runs')
      and ((s.query->>'inspected') is distinct from '1' or l.inspected_at is not null)
      and ((s.query->>'wo') is distinct from 'clear' or l.write_off_status = 'none')
      and ((s.query->>'wo') is distinct from 'writeoff' or l.write_off_status in ('repairable','inspected','statutory'))
      and ((s.query->>'how') is distinct from 'timed' or (l.method = 'auction' and l.live_state is null))
      and ((s.query->>'how') is distinct from 'live' or l.live_state is not null)
      and ((s.query->>'how') is distinct from 'tender' or l.method = 'tender')
      and ((s.query->>'how') is distinct from 'auction' or l.method = 'auction')
      and ((s.query->>'how') is distinct from 'classified' or l.method = 'classified')
      and ((s.query->>'free') is distinct from '1' or l.ship_free)
      and ((s.query->>'pickup') is distinct from '1' or l.pickup <> 'none')
      and (f_num(s.query->>'sale') is null or l.sale_id = f_num(s.query->>'sale'))
      and (s.f_words = '{}' or not exists (select 1 from unnest(s.f_words) w where l.search not like '%' || w || '%'))
      and (not s.f_extra or (
            ((s.query->>'lams') is distinct from '1' or l.lams)
        and ((s.query->>'nores') is distinct from '1' or not l.has_reserve or l.reserve_met)
        and (s.query->>'lic' is null or array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class) <= array_position(array['C','LR','MR','HR','HC','MC'], upper(s.query->>'lic')))
        and (f_num(s.query->>'berths') is null or l.berths >= f_num(s.query->>'berths'))
        and (f_num(s.query->>'hrs') is null or l.hours <= f_num(s.query->>'hrs'))
        and (f_num(s.query->>'ccmin') is null or l.engine_cc >= f_num(s.query->>'ccmin'))
        and (f_num(s.query->>'ccmax') is null or l.engine_cc <= f_num(s.query->>'ccmax'))
        and (f_num(s.query->>'lenmin') is null or l.length_m >= f_num(s.query->>'lenmin'))
        and (f_num(s.query->>'lenmax') is null or l.length_m <= f_num(s.query->>'lenmax'))
        and (s.query->>'seller' is null or l.seller_type = s.query->>'seller')
        and (s.query->>'grade' is null or l.visual_grade <= upper(s.query->>'grade'))))),
    line as materialized (select l.id, search_alert_line(l) t from lots l where l.id in (select id from hit)),
    everyone as materialized (
      select x.query, x.cnt, search_alert_body(string_agg(line.t, E'\n' order by x.ends_at, x.id), x.cnt) items
        from (select h.query, h.id, h.ends_at, count(*) over w cnt, row_number() over (w order by h.ends_at, h.id) k from hit h window w as (partition by h.query)) x join line on line.id = x.id
       where x.k <= 10 group by x.query, x.cnt),
    -- someone who saved it after one of them went up, or is selling one of them, is told of the others
    m as (
      select sq.id, sq.user_id, sq.label, e.cnt, e.items from sq join everyone e on e.query = sq.query where not sq.own
      union all
      select x.id, x.user_id, x.label, x.cnt, search_alert_body(string_agg(line.t, E'\n' order by x.ends_at, x.lid), x.cnt)
        from (select sq.id, sq.user_id, sq.label, h.id lid, h.ends_at, count(*) over w cnt, row_number() over (w order by h.ends_at, h.id) k
                from sq join hit h on h.query = sq.query where sq.own and h.published_at > sq.created_at and h.seller_id is distinct from sq.user_id window w as (partition by sq.id)) x join line on line.id = x.lid
       where x.k <= 10 group by x.id, x.user_id, x.label, x.cnt),
    t as materialized (
      select m.id sid, m.user_id, m.items, search_alert_title(m.cnt, m.label) as title,
        p.email, p.mobile, p.mobile_verified, coalesce(p.notify -> 'searches', '{"sms":false,"email":true}'::jsonb) prefs
      from m join profiles p on p.id = m.user_id where not p.suspended),
    -- an email a day at most: now if there hasn't been one for a day, else a day after the last
    mail as (
      insert into search_alert_mail as w (search_id, due_at) select sid, now() from t where (prefs->>'email')::boolean and email is not null
      on conflict (search_id) do update set due_at = greatest(now(), w.sent_at + interval '1 day') where w.due_at is null),
    app as (
      insert into notifications (user_id, kind, title, body, link, channels)
      select user_id, 'searches', title, items, '/watchlist#searches',
        array_remove(array[case when (prefs->>'sms')::boolean and mobile_verified then 'sms' end,
                           case when (prefs->>'email')::boolean and email is not null then 'email' end], null)
      from t returning 1),
    sms as (
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      select user_id, 'sms', mobile, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':sms', 9
      from t where (prefs->>'sms')::boolean and mobile is not null and mobile_verified
      on conflict (dedupe_key) do nothing returning 1)
    select (select count(*) from app) into n;
  end if;

  -- the emails that are due, each different search worked out once: everything new on it in the day since the last one
  for r in
    select s.query, array_agg(s.id) ids, case when s.created_at > now() - interval '25 hours' then s.created_at else now() - interval '25 hours' end since, x.own
      from search_alert_mail w join saved_searches s on s.id = w.search_id cross join lateral (select case when exists (select 1 from live_lots l where l.seller_id = s.user_id and l.published_at > now() - interval '25 hours') then s.user_id end own) x
     where w.due_at <= now() group by s.query, 3, x.own
  loop
    select * into v_new from search_alert_new(r.query, r.since, r.own);
    if v_new.n > 0 then
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      select s.user_id, 'email', p.email, 'searches', search_alert_title(v_new.n, s.label), search_alert_body(v_new.lines, v_new.n), '/watchlist#searches', 'search:' || s.id || ':' || v_minute || ':email', 9
        from saved_searches s join profiles p on p.id = s.user_id
       where s.id = any (r.ids) and not p.suspended and p.email is not null and coalesce((p.notify->'searches'->>'email')::boolean, true)
      on conflict (dedupe_key) do nothing;
    end if;
    update search_alert_mail set due_at = null, sent_at = case when v_new.n > 0 then now() else sent_at end where search_id = any (r.ids);
  end loop;
  return n;
end $function$;

-- 8. What's on show against what was paid for or given (migration 83), in one pass: only the listings that don't add up at first sight are gone into one by one.
create index if not exists listing_fees_lot on public.listing_fees (lot_id, id);

create or replace function public.entitlement_check() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare n_l int := 0; n_s int := 0; n_live int := 0; v_l jsonb := '[]'::jsonb; v_s jsonb := '[]'::jsonb; v_look bigint[];
begin
  if platform_mode() then
    with live as materialized (
      select l.id, listing_package_rank(l.package) shown, l.package, l.extras, dealer_plan(l.dealer_tier) dealer from lots l where l.seller_id is not null and l.status in ('scheduled', 'live')
    ), paid as (
      select f.lot_id, max(listing_package_rank(coalesce(f.plan->>'package', 'basic'))) top from listing_fees f where f.status = 'paid' and f.lot_id is not null group by f.lot_id
    ), bought as (
      select f.lot_id, array_agg(distinct e) extras from listing_fees f, jsonb_array_elements_text(case when jsonb_typeof(f.plan->'extras') = 'array' then f.plan->'extras' end) e
       where f.status = 'paid' and f.lot_id is not null group by f.lot_id
    ), sums as (
      select live.*, paid.lot_id is not null or live.dealer is not null anything, greatest(coalesce(paid.top, 0), coalesce(listing_package_rank(live.dealer->>'package'), 0)) top, coalesce(bought.extras, '{}') bought
        from live left join paid on paid.lot_id = live.id left join bought on bought.lot_id = live.id
    )
    select (select count(*) from live), array_agg(s.id) filter (where not (s.anything and s.shown <= s.top
        and (coalesce(cardinality(s.extras), 0) = 0 or not exists (select 1 from unnest(s.extras) e where not (e = any (s.bought || listing_included(s.package)) or coalesce(s.dealer->'extras' ? e, false))))))
      into n_live, v_look from sums s;
    with bad as (
      select l.id, l.title, x.e, row_number() over (order by l.id desc) rn from lots l cross join lateral (select listing_entitled(l.id) e) x where l.id = any (v_look) and (x.e->>'beyond')::boolean
    )
    select count(*),
           coalesce(jsonb_agg(jsonb_build_object('kind', 'listing', 'id', id, 'title', title, 'shows', e->>'shows_name', 'has', e->>'has_name') order by id desc) filter (where rn <= 5), '[]'::jsonb)
      into n_l, v_l from bad;
  end if;
  with paid as (
    select s.id, s.name, s.paid_until,
           (select max(coalesce(p.period_end, p.paid_at + interval '1 month')) + interval '3 days' from store_payments p where p.store_id = s.id and p.status = 'paid') covered
      from stores s where s.paid_until > now()
  ), bad as (
    select paid.*, row_number() over (order by id desc) rn from paid where covered is null or paid_until > covered + interval '1 minute'
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('kind', 'store', 'id', id, 'name', name, 'paid_until', paid_until, 'covered', covered) order by id desc) filter (where rn <= 5), '[]'::jsonb)
    into n_s, v_s from bad;
  return jsonb_build_object('listings', n_l, 'stores', n_s, 'live', n_live, 'examples', v_l || v_s);
end $function$;

-- a store's month (migration 67): its page's visits by their own small index, never the whole of the month's visits
create index if not exists web_events_stores on public.web_events (path, at) where path like '/stores/%';

create or replace function public.store_month_stats(p_store bigint, p_month date) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with s as (select * from stores where id = p_store),
  span as (select (date_trunc('month', p_month::timestamp) at time zone 'Australia/Brisbane') a,
                  ((date_trunc('month', p_month::timestamp) + interval '1 month') at time zone 'Australia/Brisbane') b),
  mine as (select l.id, l.title, l.status, l.published_at, l.withdrawn_at, l.asking_price from lots l, s
            where l.seller_id = s.owner_id and l.fees->>'pay_mode' = 'direct'),
  ev as (select e.lot_id, e.visitor, e.region, e.device, e.source from web_events e, span
          where e.kind = 'view' and e.at >= span.a and e.at < span.b and e.lot_id in (select id from mine)),
  auction_sold as (select i.price from invoices i, span where i.lot_id in (select id from mine) and i.pay_method = 'direct'
                    and i.status <> 'cancelled' and i.created_at >= span.a and i.created_at < span.b),
  asking_sold as (select m.asking_price price from mine m join lot_private p on p.lot_id = m.id, span
                   where m.status = 'cancelled' and p.withdrawn_reason = 'Sold' and p.withdrawn_by = (select owner_id from s)
                     and m.withdrawn_at >= span.a and m.withdrawn_at < span.b)
  select case when not exists (select 1 from s) then null else jsonb_build_object(
    'views', (select count(*) from ev),
    'visitors', (select count(distinct visitor) from ev),
    'store_views', (select count(*) from web_events e, span, s where e.kind = 'view' and e.at >= span.a and e.at < span.b and e.path like '/stores/%' and e.path = '/stores/' || s.slug),
    'watchers', (select count(*) from watchlist w, span where w.lot_id in (select id from mine) and w.created_at >= span.a and w.created_at < span.b),
    'questions', (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'enquiries', (select count(*) from lot_enquiries q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'sold', (select count(*) from auction_sold) + (select count(*) from asking_sold),
    'sold_value', coalesce((select sum(price) from auction_sold), 0) + coalesce((select sum(price) from asking_sold), 0),
    'listed', (select count(*) from mine, span where mine.published_at >= span.a and mine.published_at < span.b),
    'live', (select count(*) from mine where status = 'live'),
    'regions', coalesce((select jsonb_object_agg(k, n) from (select coalesce(region, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'devices', coalesce((select jsonb_object_agg(k, n) from (select coalesce(device, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'sources', coalesce((select jsonb_object_agg(k, n) from (select coalesce(source, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'views', t.views, 'watchers', t.watchers) order by t.views desc, t.id) from (
        select m.id, m.title, count(*) views, (select count(*) from watchlist w where w.lot_id = m.id) watchers
          from ev join mine m on m.id = ev.lot_id group by m.id, m.title order by count(*) desc, m.id limit 3) t), '[]'::jsonb)) end
$function$;

-- 9. The dealer's pages (migrations 76, 84, 85, 141, 163, 165): a business's own sales by its own listings, never by going through everyone's.
drop function if exists public.market_sales(timestamptz, timestamptz);
create or replace function public.market_sales(p_from timestamptz, p_to timestamptz, p_seller uuid default null)
returns table (id bigint, seller_id uuid, category text, price numeric, published_at timestamptz, sold_at timestamptz) language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
begin
  if p_seller is not null then
    return query
      select l.id, l.seller_id, l.category, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at) from lots l
       where l.seller_id = p_seller and l.status = 'sold' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and (l.ends_at >= p_from or l.ends_at is null)
         and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
      union all
      select l.id, l.seller_id, l.category, l.asking_price, l.published_at, l.withdrawn_at from lots l join lot_private p on p.lot_id = l.id
       where l.seller_id = p_seller and l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id and l.withdrawn_at >= p_from and l.withdrawn_at < p_to;
  else
    return query
      select l.id, l.seller_id, l.category, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at) from lots l
       where l.status = 'sold' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
      union all
      select l.id, l.seller_id, l.category, l.asking_price, l.published_at, l.withdrawn_at from lots l join lot_private p on p.lot_id = l.id
       where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id and l.withdrawn_at >= p_from and l.withdrawn_at < p_to;
  end if;
end $function$;
revoke all on function public.market_sales(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.market_sales(timestamptz, timestamptz, uuid) to service_role;


create or replace function public.dealer_market(p_days integer) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_uid uuid := dealer_owner(); v_to date := (now() at time zone 'Australia/Brisbane')::date; v_from date; v_bench date;
  v_cats text[];
begin
  if p_days is null or p_days not in (7, 14, 30, 90) then raise exception 'dealer_days'; end if;
  v_from := v_to - (p_days - 1);
  select max(day) into v_bench from market_benchmarks;
  select array_agg(distinct category order by category) into v_cats from lots
   where seller_id = v_uid and fees->>'pay_mode' = 'direct' and published_at >= now() - interval '365 days';
  return jsonb_build_object(
    'period', jsonb_build_object('days', p_days, 'from', v_from, 'to', v_to),
    'categories', to_jsonb(coalesce(v_cats, '{}'::text[])),
    'bench_day', v_bench,
    'sell', (with s as (select * from market_sales(now() - interval '365 days', now() + interval '1 second', v_uid))
      select jsonb_build_object(
        'sold', (select count(*) from s),
        'days', (select round((percentile_cont(0.5) within group (order by extract(epoch from sold_at - published_at) / 86400))::numeric, 1) from s),
        'rows', coalesce((select jsonb_agg(jsonb_build_object('category', coalesce(m.category, k.category), 'band', coalesce(m.band, k.band),
              'range', dealer_band_range(coalesce(m.band, k.band)), 'sold', coalesce(m.n, 0), 'days', m.days,
              'market_sold', coalesce(k.sold, 0), 'market_days', case when k.sold >= 5 then k.days_to_sell end)
            order by coalesce(m.category, k.category), coalesce(m.band, k.band))
          from (select category, dealer_price_band(price) band, count(*)::int n,
                       round((percentile_cont(0.5) within group (order by extract(epoch from sold_at - published_at) / 86400))::numeric, 1) days
                  from s where dealer_price_band(price) is not null group by 1, 2) m
          full join (select category, band, sold, days_to_sell from market_benchmarks
                      where day = v_bench and sold >= 5 and category = any(coalesce(v_cats, '{}'::text[]))) k
            on k.category = m.category and k.band = m.band), '[]'::jsonb))),
    'searches', coalesce((select jsonb_agg(jsonb_build_object('term', t, 'n', n) order by n desc, t) from (
        select substr(dim, 3) t, sum(value)::int n from metric_values
         where metric = 'search_terms' and dim like 'q:%' and day between v_from and v_to
         group by 1 having sum(value) >= 3 order by 2 desc, 1 limit 10) x), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('category', category, 'make', make, 'model', model, 'views', v, 'watches', w) order by v desc, make, model) from (
        select category, make, model, sum(views)::int v, sum(watches)::int w from market_demand
         where day between v_from and v_to and make <> '' and (v_cats is null or category = any(v_cats))
         group by 1, 2, 3 having sum(views) >= 10 order by 4 desc, 2, 3 limit 10) x), '[]'::jsonb),
    'bands', coalesce((select jsonb_agg(jsonb_build_object('category', category, 'band', band, 'range', dealer_band_range(band), 'views', v, 'watches', w) order by category, band) from (
        select category, band, sum(views)::int v, sum(watches)::int w from market_demand
         where day between v_from and v_to and (v_cats is null or category = any(v_cats))
         group by 1, 2) x), '[]'::jsonb));
end $function$;

create or replace function public.dealer_totals(p_seller uuid, p_slug text, p_from date, p_to date) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with mine as (select id from lots where seller_id = p_seller and fees->>'pay_mode' = 'direct' and published_at is not null),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b),
  sold as (select s.price from market_sales((select a from span), (select b from span), p_seller) s)
  select jsonb_build_object(
    'views', (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id in (select id from mine) and d.day between p_from and p_to),
    'watchers', (select count(*) from watchlist w, span where w.lot_id in (select id from mine) and w.created_at >= span.a and w.created_at < span.b),
    'emails', (select count(*) from lot_enquiries e, span where e.lot_id in (select id from mine) and e.created_at >= span.a and e.created_at < span.b),
    'chats', (select count(*) from chats c, span where c.lot_id in (select id from mine) and c.started_at >= span.a and c.started_at < span.b),
    'calls', (select count(*) from lot_calls c where c.lot_id in (select id from mine) and c.day between p_from and p_to),
    'questions', (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'bidders', (select count(distinct (b.lot_id, b.bidder_id)) from bids b, span where b.lot_id in (select id from mine) and b.created_at >= span.a and b.created_at < span.b),
    'offers', (select count(*) from offers o, span where o.lot_id in (select id from mine) and o.created_at >= span.a and o.created_at < span.b),
    'listed', (select count(*) from lots l, span where l.seller_id = p_seller and l.fees->>'pay_mode' = 'direct' and l.published_at >= span.a and l.published_at < span.b),
    'sold', (select count(*) from sold),
    'sold_value', (select coalesce(sum(price), 0) from sold),
    -- the store's own page, from the visits kept (90 days)
    'store_views', case when p_from >= (now() at time zone 'Australia/Brisbane')::date - 89 then
      (select count(*) from web_events e, span where e.kind = 'view' and e.path like '/stores/%' and e.path = '/stores/' || p_slug and e.at >= span.a and e.at < span.b) end)
$function$;

-- what sold in the market insights' terms (migration 141, 164), a business's own the same way
drop function if exists public.market_sold(timestamptz, timestamptz);
create or replace function public.market_sold(p_from timestamptz, p_to timestamptz, p_seller uuid default null)
returns table (lot_id bigint, units integer, price numeric, published_at timestamptz, sold_at timestamptz) language plpgsql stable security definer set search_path to 'public' as $function$
#variable_conflict use_column
begin
  if p_seller is not null then
    return query
      select l.id, 1, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at) from lots l
       where l.seller_id = p_seller and l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and (l.ends_at >= p_from or l.ends_at is null)
         and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
      union all
      select l.id, 1, l.asking_price, l.published_at, l.withdrawn_at from lots l join lot_private p on p.lot_id = l.id
       where l.seller_id = p_seller and l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id and l.price_type <> 'poa' and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
      union all
      select l.id, greatest(coalesce(i.quantity, 1), 1), coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1)), l.published_at, i.created_at
        from lots l join invoices i on i.lot_id = l.id
       where l.seller_id = p_seller and l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and coalesce(i.status, '') <> 'cancelled'
         and i.created_at >= p_from and i.created_at < p_to;
  else
    return query
      select l.id, 1, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at) from lots l
       where l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
      union all
      select l.id, 1, l.asking_price, l.published_at, l.withdrawn_at from lots l join lot_private p on p.lot_id = l.id
       where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
         and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id and l.price_type <> 'poa' and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
      union all
      select l.id, greatest(coalesce(i.quantity, 1), 1), coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1)), l.published_at, i.created_at
        from invoices i join lots l on l.id = i.lot_id
       where l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and coalesce(i.status, '') <> 'cancelled'
         and i.created_at >= p_from and i.created_at < p_to;
  end if;
end $function$;
revoke all on function public.market_sold(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.market_sold(timestamptz, timestamptz, uuid) to service_role;

create or replace function public.insight_pace(f jsonb, p_uid uuid, p_month date, p_day date) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with lim as (select (insight_limits()->>'least')::int n),
  segs as (
    select m.category, case when m.make <> '' then m.make else '' end mk, case when m.make <> '' then m.model else '' end md,
           case when m.make = '' then m.kind else '' end kd, m.age, sum(m.sold60) s6, sum(m.sold60_days) d6
      from market_months m where m.month = p_month and m.category = f->>'cat'
     group by 1, 2, 3, 4, 5),
  own as (
    select s.units u, greatest(extract(epoch from s.sold_at - s.published_at) / 86400, 0) d, l.category, coalesce(btrim(l.kind), '') kind,
           market_key(l.make) make, market_key(l.model) model, market_age(l.year, p_day) age
      from market_sold((p_day - ((insight_limits()->>'paceDays')::int - 1))::timestamp at time zone 'Australia/Brisbane',
                       (p_day + 1)::timestamp at time zone 'Australia/Brisbane', p_uid) s
      join lots l on l.id = s.lot_id
     where l.seller_id = p_uid and l.category = f->>'cat'
       and market_seg_ok(f, '{}', coalesce(btrim(l.kind), ''), market_key(l.make), market_key(l.model), market_age(l.year, p_day),
             coalesce(l.fuel_group, ''), upper(coalesce(btrim(l.state), '')), case when l.seller_type = 'business' then 'business' else 'private' end)),
  j as (
    select o.u, o.d, g.d6 / g.s6 md from own o cross join lim
      join segs g on g.category = o.category and g.mk = case when o.make <> '' then o.make else '' end
       and g.md = case when o.make <> '' then o.model else '' end and g.kd = case when o.make = '' then o.kind else '' end and g.age = o.age
     where g.s6 >= lim.n)
  select jsonb_build_object('sold', coalesce(sum(j.u), 0), 'yours', round(sum(j.u * j.d) / nullif(sum(j.u), 0), 1),
    'market', round(sum(j.u * j.md) / nullif(sum(j.u), 0), 1), 'of', (select coalesce(sum(u), 0) from own))
    from j
$function$;

create or replace function public.insight_you(f jsonb, p_uid uuid, p_day date) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with lt as (
    select l.id, l.status, l.published_at, dealer_price_of(l) price,
           case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end units
      from lots l
     where l.seller_id = p_uid and l.fees->>'pay_mode' = 'direct' and l.category = f->>'cat' and l.published_at is not null and l.price_type <> 'poa'
       and market_seg_ok(f, '{}', coalesce(btrim(l.kind), ''), market_key(l.make), market_key(l.model), market_age(l.year, p_day),
             coalesce(l.fuel_group, ''), upper(coalesce(btrim(l.state), '')), case when l.seller_type = 'business' then 'business' else 'private' end)),
  live as (
    select coalesce(sum(units), 0) u, sum(units * greatest(p_day - (published_at at time zone 'Australia/Brisbane')::date, 0)) d
      from lt where status = 'live'),
  sold as (
    select coalesce(sum(s.units), 0) u, sum(s.units * greatest(extract(epoch from s.sold_at - s.published_at) / 86400, 0)) d,
           sum(s.units * coalesce(s.price, 0)) p
      from market_sold((p_day - ((insight_limits()->>'supplyDays')::int - 1))::timestamp at time zone 'Australia/Brisbane',
                       (p_day + 1)::timestamp at time zone 'Australia/Brisbane', p_uid) s
      join lt on lt.id = s.lot_id)
  select jsonb_build_object('for_sale', live.u, 'online', case when live.u > 0 then round(live.d::numeric / live.u, 1) end,
    'sold', sold.u, 'days', case when sold.u > 0 then round(sold.d / sold.u, 1) end, 'price', case when sold.u > 0 then round(sold.p / sold.u) end)
    from live cross join sold
$function$;

create or replace function public.insight_months(f jsonb, p_uid uuid, p_from date, p_month date, p_day date) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with lim as (select (insight_limits()->>'least')::int n, (insight_limits()->>'supplyDays')::numeric sd),
  ms as (select m.month, max(m.day) as day from market_months m where m.month between p_from and p_month group by m.month),
  t as (
    select m.month, coalesce(sum(m.for_sale), 0) fs, coalesce(sum(m.online_days), 0) od, coalesce(sum(m.priced), 0) np,
           coalesce(sum(m.price_sum), 0) ps, coalesce(sum(m.listed), 0) li, coalesce(sum(m.sold), 0) sm, coalesce(sum(m.sold_days), 0) sd,
           coalesce(sum(m.sold_sum), 0) sp, coalesce(sum(m.sold60), 0) s6
      from market_months m
     where m.month between p_from and p_month and m.category = f->>'cat'
       and market_seg_ok(f, '{}', m.kind, m.make, m.model, m.age, m.fuel, m.state, m.seller)
     group by m.month),
  own as (
    select date_trunc('month', s.sold_at at time zone 'Australia/Brisbane')::date as month, sum(s.units) u,
           sum(s.units * greatest(extract(epoch from s.sold_at - s.published_at) / 86400, 0)) d
      from market_sold(p_from::timestamp at time zone 'Australia/Brisbane', (p_day + 1)::timestamp at time zone 'Australia/Brisbane', p_uid) s
      join lots l on l.id = s.lot_id
     where l.seller_id = p_uid and l.category = f->>'cat'
       and market_seg_ok(f, '{}', coalesce(btrim(l.kind), ''), market_key(l.make), market_key(l.model),
             market_age(l.year, (date_trunc('month', s.sold_at at time zone 'Australia/Brisbane') + interval '1 month' - interval '1 day')::date),
             coalesce(l.fuel_group, ''), upper(coalesce(btrim(l.state), '')), case when l.seller_type = 'business' then 'business' else 'private' end)
     group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('month', ms.month, 'day', ms.day,
      'partial', ms.day < (ms.month + interval '1 month' - interval '1 day')::date,
      'for_sale', coalesce(t.fs, 0), 'online', case when t.fs >= lim.n then round(t.od::numeric / t.fs, 1) end,
      'sold', coalesce(t.sm, 0), 'days', case when t.sm >= lim.n then round(t.sd / t.sm, 1) end,
      'supply', case when t.s6 > 0 then round(t.fs / (t.s6 / lim.sd)) end,
      'asking', case when t.np >= lim.n then round(t.ps / t.np) end, 'price', case when t.sm >= lim.n then round(t.sp / t.sm) end,
      'listed', coalesce(t.li, 0), 'you_sold', coalesce(own.u, 0), 'you_days', case when own.u > 0 then round(own.d / own.u, 1) end)
      order by ms.month), '[]'::jsonb)
    from ms cross join lim left join t on t.month = ms.month left join own on own.month = ms.month
$function$;

-- a seller's listings by where they're up to: a business with thousands sold is asked for the few that are live
create index if not exists lots_seller_status on public.lots (seller_id, status, id);
drop index if exists public.lots_seller;

create or replace function public.boost_count(p_owner uuid, p_cars boolean) returns integer language sql stable security definer set search_path to 'public' as $function$
  select count(*)::int from lots where seller_id = p_owner and status = 'live' and category = any ((select boost_categories(p_cars))::text[])
$function$;

create or replace function public.boost_counts(p_owner uuid, p_cars boolean, p_from date, p_to date) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with mine as (select id from lots where seller_id = p_owner and published_at is not null and category = any ((select boost_categories(p_cars))::text[])),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b)
  select jsonb_build_object(
    'views', (select coalesce(sum(d.views), 0)::int from lot_daily d where d.lot_id in (select id from mine) and d.day between p_from and p_to),
    'leads', (select count(*) from lot_enquiries e, span where e.lot_id in (select id from mine) and e.created_at >= span.a and e.created_at < span.b)
      + (select count(*) from chats c, span where c.lot_id in (select id from mine) and c.started_at >= span.a and c.started_at < span.b)
      + (select count(*) from lot_calls c where c.lot_id in (select id from mine) and c.day between p_from and p_to)
      + (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b)
      + (select count(distinct (b.lot_id, b.bidder_id)) from bids b, span where b.lot_id in (select id from mine) and b.created_at >= span.a and b.created_at < span.b))
$function$;

create or replace function public.boost_begin(p_id bigint) returns void language plpgsql security definer set search_path to 'public' as $function$
declare b boosts%rowtype; v_state text; n int;
begin
  update boosts set status = 'running', starts_at = now(), ends_at = now() + make_interval(days => (boost_limits()->>'days')::int) where id = p_id returning * into b;
  select state into v_state from stores where id = b.store_id;
  update lots set boosted = true, top_at = now() where seller_id = b.owner_id and status = 'live' and category = any ((select boost_categories(b.cars))::text[]);
  get diagnostics n = row_count;
  perform queue_notice(b.owner_id, 'seller', 'Your boost has started',
    case n when 0 then 'Listings you put up come' when 1 then 'Your listing comes' else 'Your ' || n || ' listings come' end || ' before every listing that isn''t boosted, in our default search order, until '
      || local_when(b.ends_at, v_state) || '.' || case when n > 0 then ' Any you put up before then are boosted too.' else '' end, '/dealer/boosts', 'boost-start:' || b.id);
end $function$;

-- a business's sales by when they sold
create index if not exists lots_seller_sold on public.lots (seller_id, ends_at) where status = 'sold';
create index if not exists lots_seller_taken on public.lots (seller_id, withdrawn_at) where status = 'cancelled' and withdrawn_at is not null;

create or replace function public.dealer_listing_offers() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare a jsonb := dealer_need('settings'); s stores%rowtype; v_day date;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  v_day := store_day(s.state);
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s), 'state', s.state, 'colour', s.colour),
    'plan', coalesce((select p.plan from store_private p where p.store_id = s.id), 'store'), 'levels', to_jsonb(listing_offer_levels()),
    'on', listing_offers_on(s.id), 'today', v_day, 'role', a->>'role',
    'offers', coalesce((select jsonb_agg(listing_offer_doc(o, v_day) || jsonb_build_object('showing', (select count(*) from lots l
                 where l.seller_id = s.owner_id and l.status = 'live' and listing_offer_for(l.id, o.kind) = o.id)) order by o.kind desc, o.id)
                 from listing_offers o where o.store_id = s.id and o.deleted_at is null), '[]'::jsonb),
    'lenders', coalesce((select jsonb_agg(store_lender_doc(n) order by n.id) from store_lenders n where n.store_id = s.id
                 and (n.status in ('asked', 'approved') or (n.ended_by_us and n.ended_at > now() - interval '90 days'))), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'price', dealer_price_of(l), 'year', l.year,
                   'stock_ref', l.stock_ref, 'cover_path', l.cover_path,
                   'special', (select jsonb_build_object('pick', case when c.lot_id is null then to_jsonb('usual'::text) else coalesce(to_jsonb(c.offer_id), to_jsonb('none'::text)) end,
                                 'shows', listing_offer_for(l.id, 'special')) from (select 1) one left join lot_listing_offers c on c.lot_id = l.id and c.kind = 'special'),
                   'finance', (select jsonb_build_object('pick', case when c.lot_id is null then to_jsonb('usual'::text) else coalesce(to_jsonb(c.offer_id), to_jsonb('none'::text)) end,
                                 'shows', listing_offer_for(l.id, 'finance')) from (select 1) one left join lot_listing_offers c on c.lot_id = l.id and c.kind = 'finance'))
                   order by l.status = 'live' desc, l.id desc)
                 from lots l where l.seller_id = s.owner_id and l.status in ('draft', 'scheduled', 'live') and not (l.category = any ((select parts_categories())::text[]))
                   and (l.status = 'draft' or l.fees->>'pay_mode' = 'direct')), '[]'::jsonb));
end $function$;

create or replace function public.dealer_spins() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  s stores%rowtype; p store_private%rowtype;
begin
  select * into s from stores where id = v_store;
  select * into p from store_private where store_id = v_store;
  return jsonb_build_object(
    'store', s.name, 'plan', coalesce(p.plan, 'store'), 'live', store_live(s), 'role', a->>'role', 'can', store_spins(v_store),
    'limits', spin_limits(), 'inside_limits', inside_limits(), 'spot_limits', spot_limits(),
    'blur', jsonb_build_object('on', coalesce(p.spin_blur, false), 'set', coalesce((a->'rights') ? 'settings', false)),
    'listings', (select coalesce(jsonb_agg(x order by x->>'status' = 'draft', x->>'title', (x->>'id')::bigint), '[]'::jsonb) from (
      select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'category', l.category, 'stock_ref', l.stock_ref,
          'cover_path', l.cover_path,
          'spin', (select jsonb_build_object('key', sp.key, 'frames', sp.frames, 'width', sp.width, 'height', sp.height, 'reverse', sp.reverse,
                      'source', sp.source, 'made_at', sp.made_at, 'blur_key', sp.blur_key, 'blurred_at', sp.blurred_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = sp.made_by))
                     from lot_spins sp where sp.lot_id = l.id),
          'inside', (select jsonb_build_object('key', i.key, 'width', i.width, 'height', i.height, 'heading', i.heading, 'made_at', i.made_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = i.made_by))
                     from lot_spin_insides i where i.lot_id = l.id),
          'spots', jsonb_build_object(
            'outside', (select count(*) from lot_spin_spots t where t.lot_id = l.id and t.place = 'outside'),
            'inside', (select count(*) from lot_spin_spots t where t.lot_id = l.id and t.place = 'inside'))) x
        from lots l where l.seller_id = v_owner and l.status in ('draft', 'scheduled', 'live') and not (l.category = any ((select parts_categories())::text[]))
       order by l.id desc limit 500) q));
end $function$;

-- 10. How many a business has for sale, counted in the live listings' own table.

create or replace function public.lot_seller_card(p_lot bigint) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select case when l.id is null or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null
              or l.status not in ('live', 'referred', 'offers', 'sold', 'passed') then null
    else jsonb_build_object('name', n.name, 'since', p.created_at, 'id_verified', p.id_status = 'verified', 'business', l.seller_type = 'business',
      'summary', feedback_summary(l.seller_id),
      'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'logo_path', s.logo_path, 'colour', s.colour, 'licence', s.licence,
                    'forms', case when l.status = 'live' and l.method = 'classified' and ((s.viewings and s.hours is not null) or s.trade_ins) then
                      jsonb_build_object('viewing', s.viewings and s.hours is not null, 'note', case when s.viewings then s.viewing_note end,
                        'trade_in', s.trade_ins, 'state', coalesce(s.state, l.state),
                        'days', case when s.viewings and s.hours is not null then store_viewing_days(s.hours, coalesce(s.state, l.state)) else '[]'::jsonb end)
                    end,
                    'chat', case when l.status = 'live' and s.chat_on then jsonb_build_object('greeting', s.chat_greeting, 'online', store_chat_online(s.id)) end,
                    'branded', b.branded, 'standard_text', s.standard_text, 'pin', store_pin(s))
                  || case when b.branded then jsonb_build_object('tagline', s.tagline, 'about', store_about_short(s.about),
                       'banner_path', nullif(s.banner_path, ''), 'website', s.website, 'suburb', s.suburb, 'state', s.state, 'hours', s.hours,
                       'promos', coalesce(s.promos, '[]'::jsonb),
                       'services', coalesce(s.services, '[]'::jsonb),
                       'listings', (select count(*) from live_lots o where o.seller_id = s.owner_id and o.direct))
                     else '{}'::jsonb end
                  from stores s cross join lateral (select store_branded(s.id) as branded) b
                  where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$function$;

create or replace function public.dealer_directory(p_state text default NULL::text, p_town text default NULL::text, p_type text default NULL::text, p_q text default NULL::text, p_page integer default 1, p_make text default NULL::text) returns jsonb language sql stable set search_path to 'public' as $function$
  with arg as (
    select nullif(upper(btrim(coalesce(p_state, ''))), '') st, nullif(lower(btrim(coalesce(p_town, ''))), '') tw,
           nullif(lower(btrim(coalesce(p_type, ''))), '') ty, nullif(lower(btrim(coalesce(p_make, ''))), '') mk,
           nullif(left(lower(regexp_replace(btrim(coalesce(p_q, '')), '\s+', ' ', 'g')), 60), '') q,
           greatest(coalesce(p_page, 1), 1) pg, dealer_directory_per() per
  ),
  ok as (
    select * from arg
     where (st is null or st = any (array['QLD','NSW','VIC','WA','SA','TAS','ACT','NT']))
       and (ty is null or ty = any (selling_categories())) and (tw is null or st is not null)
       and (mk is null or (tw is null and ty is null and char_length(mk) <= 40 and mk ~ '^[a-z0-9]+(-[a-z0-9]+)*$'))
  ),
  d as (
    select s.id, s.slug, s.name, s.logo_path, s.colour, s.street, s.suburb, s.state, s.postcode, s.phone, dealer_town_slug(s.suburb) town, x.n, x.types,
           coalesce((select array_agg(distinct m.make_slug) from store_makes m where m.store_id = s.id and m.status = 'approved'), '{}'::text[]) makes
      from stores s
      cross join lateral (select count(*)::int n, coalesce(array_agg(distinct l.category) filter (where l.category is not null), '{}'::text[]) types
                            from live_lots l where l.seller_id = s.owner_id and l.direct) x
     where store_live(s)
  ),
  f as (
    select d.* from d, ok
     where (ok.st is null or d.state = ok.st) and (ok.tw is null or d.town = ok.tw) and (ok.ty is null or ok.ty = any (d.types))
       and (ok.mk is null or ok.mk = any (d.makes))
       and (ok.q is null or position(ok.q in lower(concat_ws(' ', d.name, d.street, d.suburb, d.state, d.postcode))) > 0)
  ),
  -- the makes checked on the stores on show (read as whoever asks: only those are seen)
  mm as (
    select m.store_id, m.make_slug slug, m.make, m.category, d.state from store_makes m join d on d.id = m.store_id where m.status = 'approved'
  )
  select case when not exists (select 1 from ok) then null else jsonb_build_object(
    'total', (select count(*) from f),
    'page', (select pg from ok),
    'per', (select per from ok),
    'pages', greatest(ceil((select count(*) from f)::numeric / (select per from ok))::int, 1),
    'dealers', coalesce((select jsonb_agg(jsonb_build_object('slug', y.slug, 'name', y.name, 'logo_path', y.logo_path, 'colour', y.colour,
          'street', y.street, 'suburb', y.suburb, 'state', y.state, 'postcode', y.postcode, 'phone', y.phone, 'listings', y.n,
          'makes', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'make', z.make, 'categories', z.cats) order by lower(z.make), z.slug)
                               from (select mm.slug, min(mm.make) make, jsonb_agg(mm.category order by array_position(dealer_make_categories(), mm.category)) cats
                                       from mm where mm.store_id = y.id group by mm.slug) z), '[]'::jsonb))
          order by lower(y.name), y.id)
        from (select f.* from f order by lower(f.name), f.id offset ((select pg from ok) - 1) * (select per from ok) limit (select per from ok)) y), '[]'::jsonb),
    'states', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'dealers', z.n) order by z.state)
        from (select d.state, count(*) n from d, ok where d.state is not null and (ok.ty is null or ok.ty = any (d.types))
                and (ok.mk is null or ok.mk = any (d.makes)) group by d.state) z), '[]'::jsonb),
    'towns', coalesce((select jsonb_agg(jsonb_build_object('slug', z.town, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.town)
        from (select d.town, mode() within group (order by d.suburb) name, count(*) n from d, ok
               where ok.st is not null and ok.mk is null and d.state = ok.st and d.town is not null group by d.town) z), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', z.t, 'dealers', z.n) order by z.t)
        from (select t, count(*) n from d, ok, unnest(d.types) t where ok.mk is null and (ok.st is null or d.state = ok.st) group by t) z), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.slug)
        from (select mm.slug, min(mm.make) name, count(distinct mm.store_id) n from mm, ok
               where ok.tw is null and ok.ty is null and (ok.st is null or mm.state = ok.st) group by mm.slug) z), '[]'::jsonb),
    'town', (select jsonb_build_object('slug', min(d.town), 'name', mode() within group (order by d.suburb), 'dealers', count(*))
               from d, ok where ok.tw is not null and d.state = ok.st and d.town = ok.tw having count(*) > 0),
    'make', (select jsonb_build_object('slug', min(mm.slug), 'name', min(mm.make), 'dealers', count(distinct mm.store_id))
               from mm, ok where ok.mk is not null and mm.slug = ok.mk having count(*) > 0)
  ) end
$function$;

create or replace function public.dealer_directory_index() returns jsonb language sql stable set search_path to 'public' as $function$
  with d as (
    select s.id, s.state, dealer_town_slug(s.suburb) town, s.suburb, x.types
      from stores s
      cross join lateral (select coalesce(array_agg(distinct l.category) filter (where l.category is not null), '{}'::text[]) types
                            from live_lots l where l.seller_id = s.owner_id and l.direct) x
     where store_live(s)
  ),
  mm as (
    select m.store_id, m.make_slug slug, m.make, d.state from store_makes m join d on d.id = m.store_id where m.status = 'approved'
  )
  select jsonb_build_object(
    'total', (select count(*) from d),
    'states', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'dealers', z.n) order by z.state)
        from (select state, count(*) n from d where state is not null group by state) z), '[]'::jsonb),
    'towns', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'slug', z.town, 'name', z.name, 'dealers', z.n) order by z.state, lower(z.name), z.town)
        from (select state, town, mode() within group (order by suburb) name, count(*) n from d where state is not null and town is not null group by state, town) z), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', z.t, 'dealers', z.n) order by z.t)
        from (select t, count(*) n from d, unnest(d.types) t group by t) z), '[]'::jsonb),
    'state_types', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'type', z.t, 'dealers', z.n) order by z.state, z.t)
        from (select state, t, count(*) n from d, unnest(d.types) t where state is not null group by state, t) z), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.slug)
        from (select slug, min(make) name, count(distinct store_id) n from mm group by slug) z), '[]'::jsonb),
    'make_states', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'name', z.name, 'state', z.state, 'dealers', z.n)
                               order by lower(z.name), z.slug, z.state)
        from (select slug, state, min(make) name, count(distinct store_id) n from mm where state is not null group by slug, state) z), '[]'::jsonb))
$function$;

create or replace function public.store_locations_shown(p_store bigint) returns jsonb language sql stable set search_path to 'public' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('slug', o.slug, 'name', o.name, 'logo_path', o.logo_path, 'colour', o.colour,
      'suburb', o.suburb, 'state', o.state,
      'listings', (select count(*) from live_lots l where l.seller_id = o.owner_id and l.direct))
      order by lower(o.name), o.id), '[]'::jsonb)
    from store_group_members m
    join store_group_members g on g.group_id = m.group_id and g.store_id <> m.store_id
    join stores o on o.id = g.store_id
   where m.store_id = p_store and store_live(o)
$function$;

create or replace function public.store_names() returns jsonb language sql stable set search_path to 'public' as $function$
  select coalesce(jsonb_agg(jsonb_build_object('slug', x.slug, 'name', x.name, 'n', x.n) order by x.n desc, x.name, x.slug), '[]'::jsonb)
    from (select s.slug, s.name, (select count(*) from live_lots l where l.seller_id = s.owner_id and l.direct)::int n
            from stores s where store_live(s) order by s.created_at, s.id limit 500) x
$function$;

-- 11. A bid writes one listing row and none of its indexes. Searching reads live_lots now, so the indexes on lots that were for it go; a bid changes no column
--     an index is on, so the row is changed in place (it has room to be: fillfactor). Closed listings keep theirs.
drop index if exists public.lots_write_off, public.lots_live_rego, public.lots_live_runs, public.lots_live_seller_type, public.lots_inspected, public.lots_method,
  public.lots_live_home_feature, public.lots_live_lat, public.lots_live_district, public.lots_live_cat_kind, public.lots_live_safety, public.lots_live_price_up, public.lots_live_price_down,
  public.lots_live_place, public.lots_live_cat, public.lots_published, public.lots_live_make, public.lots_live_price, public.lots_live_year, public.lots_live_odo, public.lots_live_hours,
  public.lots_live_state, public.lots_live_specs, public.lots_live_extras, public.lots_live_ends, public.lots_leader;
alter table public.lots set (fillfactor = 85);
drop index if exists public.lots_search_trgm;
create index lots_search_trgm on public.lots using gin (search extensions.gin_trgm_ops) where status <> 'live';

create or replace function public.deposit_committed(p_user uuid, p_except bigint default NULL::bigint) returns numeric language sql stable security definer set search_path to 'public' as $function$
  with f as (select coalesce((select value from settings where key = 'fees'), '{}'::jsonb) v)
  select coalesce((select sum(deposit_for_with(case when l.status = 'live' then greatest(coalesce(p.leader_max, 0), l.current_bid) else l.current_bid end, f.v))
                     from lots l left join lot_private p on p.lot_id = l.id
                    where l.id in (select mb.lot_id from max_bids mb where mb.bidder_id = p_user) and l.leader_id = p_user and l.status in ('live','referred') and l.id is distinct from p_except), 0)
       + coalesce((select sum(deposit_for_with(o.amount, f.v)) from offers o join lots l on l.id = o.lot_id
                    where o.user_id = p_user and o.status = 'pending' and l.status in ('offers','referred') and o.lot_id is distinct from p_except), 0)
       + coalesce((select sum(deposit_for_with(m.max_amount, f.v)) from max_bids m join lots l on l.id = m.lot_id
                    where m.bidder_id = p_user and l.method = 'tender' and l.status = 'live' and l.leader_id is null
                      and l.id is distinct from p_except), 0)
       + coalesce((select sum(deposit_for_with(o.amount, f.v)) from second_chance_offers o
                    where o.user_id = p_user and o.kind = 'after_auction' and o.status = 'cooling_off' and o.lot_id is distinct from p_except), 0)
  from f
$function$;

create or replace function public.my_deposit() returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select deposit_summary(auth.uid()) || jsonb_build_object(
    'history', (select coalesce(jsonb_agg(h order by h.created_at desc), '[]') from (
      select d.id, d.kind, d.amount, d.status, d.created_at, d.done_at, d.method, d.note,
             i.ref as invoice_ref, i.id as invoice_id, i.status as invoice_status, i.cancel_reason, l.title as vehicle
        from bidder_deposits d left join invoices i on i.id = d.invoice_id left join lots l on l.id = i.lot_id
       where d.user_id = auth.uid() order by d.created_at desc limit 60) h),
    'holding', (select coalesce(jsonb_agg(x), '[]') from (
      select l.id as lot_id, l.title, l.status,
             deposit_for(case when l.status = 'live' then greatest(coalesce(p.leader_max, 0), l.current_bid) else l.current_bid end) as amount,
             case when l.status = 'live' then 'winning' else 'with the seller' end as why
        from lots l left join lot_private p on p.lot_id = l.id
       where l.id in (select mb.lot_id from max_bids mb where mb.bidder_id = auth.uid()) and l.leader_id = auth.uid() and l.status in ('live','referred')
      union all
      select l.id, l.title, l.status, deposit_for(o.amount), 'your offer'
        from offers o join lots l on l.id = o.lot_id
       where o.user_id = auth.uid() and o.status = 'pending' and l.status in ('offers','referred')) x),
    'unpaid', exists (select 1 from invoices where buyer_id = auth.uid() and status in ('pending_charge','charging','deposit_paid','payment_failed')),
    'refund_to', (select jsonb_build_object('name', payer_name, 'bsb', payer_bsb, 'ending', right(payer_account, 4))
                    from bidder_deposits where user_id = auth.uid() and kind = 'received' and status = 'done'
                   order by (payer_account is not null) desc, created_at desc limit 1))
  where auth.uid() is not null
$function$;

create or replace function public.account_deletion_blockers(p_user uuid) returns text[] language sql stable security definer set search_path to 'public' as $function$
  with b as (
    select balance_of(p_user) bal,
           greatest(balance_setting('min_withdrawal', 10), balance_setting('withdrawal_fee', 4.10) + 1) least_out
  ), m as (
    select b.*,
           '$' || case when abs(b.bal) = trunc(abs(b.bal)) then to_char(abs(b.bal), 'FM999,999,990') else to_char(abs(b.bal), 'FM999,999,990.00') end bal_text,
           '$' || case when b.least_out = trunc(b.least_out) then to_char(b.least_out, 'FM999,999,990') else to_char(b.least_out, 'FM999,999,990.00') end least_text
    from b
  )
  select case when platform_mode() then array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on listings that are still open. Withdraw them, or wait until they close.' end,
    case when exists (select 1 from lots l where l.id in (select mb.lot_id from max_bids mb where mb.bidder_id = p_user) and l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    -- an offer on a listing that's still open (migration 150): it could be accepted
    case when exists (select 1 from price_offers o where o.buyer_id = p_user and o.status in ('open', 'countered') and price_offer_status(o) <> 'ended')
      then 'You have an offer on a listing, or a counter-offer to answer. Take it back or answer it first.' end,
    -- a sale paid straight to the seller is finished once the seller confirms the money arrived (or it's cancelled)
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled'
                        and (i.status <> 'paid' or (i.pay_method is distinct from 'direct' and i.collected_at is null)))
      then 'You''ve bought something and the seller hasn''t confirmed your payment yet.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled'))
      then 'You''ve sold something and haven''t confirmed the buyer''s payment yet (or told us the sale fell through).' end,
    -- problems with a trade (migration 96): a dispute report still open, either side, and a cancelled sale's refund owed
    case when exists (select 1 from trade_disputes d where d.status = 'open' and (d.buyer_id = p_user or d.seller_id = p_user))
      then 'You have a dispute report that''s still open.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status = 'cancelled' and i.cancelled_by is not null
                        and i.seller_refunded_at is null and (i.balance_paid_at is not null or i.buyer_says_paid_at is not null))
      then 'You owe a buyer a refund for a sale that was cancelled. Refund them, then say so in My listings.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('scheduled', 'live', 'referred', 'offers'))
      then 'You have a listing that''s still open.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end,
    case when exists (select 1 from balance_withdrawals w where w.user_id = p_user and w.status = 'requested')
      then 'Your cash-out is still on its way.' end,
    -- a courier they've booked (migration 162): it could still be cancelled, or charged for
    case when exists (select 1 from courier_bookings k where k.user_id = p_user and k.status in ('waiting', 'booked', 'collected'))
      then 'A courier you booked hasn''t delivered yet.' end,
    case when m.bal > 0
      then 'You have ' || m.bal_text || ' on your balance. Cash it out first, or if it''s less than ' || m.least_text || ', ask us and we''ll pay it back.' end,
    case when m.bal < 0
      then 'You owe ' || m.bal_text || ' in fees. Top up your balance to clear it first.' end,
    case when exists (select 1 from stores s join store_private p on p.store_id = s.id
                      where s.owner_id = p_user and p.stripe_subscription is not null and p.cancel_at is null)
      then 'Your store is still open. Stop it first, on Your store.' end,
    -- monthly invoicing (migration 82)
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and a.status in ('asked', 'open'))
      then 'Monthly invoicing is still on. Turn it off first, on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric > 0)
      then 'You owe ' || (select billing_money((billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' on your monthly invoicing. It''s taken on its due day, or pay it sooner on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric < 0)
      then 'We owe you ' || (select billing_money(-(billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' from your monthly invoicing. Ask us and we''ll pay it back.' end,
    case when exists (select 1 from billing_payments x where x.user_id = p_user and x.status = 'processing')
      then 'A payment for your monthly invoicing is still on its way.' end
  ], null)
  else array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on vehicles that are still live. Bids can''t be withdrawn, so wait until those auctions end.' end,
    case when exists (select 1 from lots l where l.id in (select mb.lot_id from max_bids mb where mb.bidder_id = p_user) and l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled' and (i.status <> 'paid' or i.collected_at is null))
      then 'You have a purchase that isn''t fully paid for and collected yet.' end,
    case when exists (select 1 from claims c where c.buyer_id = p_user and c.status = 'open')
      then 'You have an open claim.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('draft', 'scheduled', 'live', 'referred', 'offers'))
      then 'You have a vehicle for sale with us.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from bidder_deposits d where d.user_id = p_user and d.kind = 'withdrawal' and d.status = 'pending')
      then 'Your deposit refund is still on its way.' end,
    case when (select coalesce(sum(amount), 0) from bidder_deposits d where d.user_id = p_user and d.status <> 'cancelled') > 0
      then 'You have a bidding deposit with us. Withdraw it first (Account → Bidding deposit).' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end
  ], null) end
  from m
$function$;

-- 12. Looks, visits and ad views, written together. Each API server adds up what it's counted and writes it once a second, in one go, instead of a write or
--     three for every page anyone opens; a listing's own row (the one bids need) is only touched when its count is folded in, once a minute.
create table if not exists public.lot_looks (
  lot_id bigint primary key,
  n integer not null
) with (fillfactor = 70);
comment on table public.lot_looks is 'Looks at a listing counted but not yet added to lots.views (looks_fold(), every minute)';
alter table public.lot_looks enable row level security;
revoke all on public.lot_looks from anon, authenticated;
grant select, insert, update, delete on public.lot_looks to service_role;

-- a member's look at a listing, kept in their Recently viewed (migrations 122 and 148), whoever's asking on their behalf
create or replace function public.recent_view_core(p_user uuid, p_lot bigint, p_at timestamptz default now()) returns boolean language plpgsql security definer set search_path to 'public' as $function$
declare
  v_gap interval := make_interval(mins => (promotion_limits()->>'gap')::int);
  v_views int;
  v_counted boolean;
  v_new boolean;
begin
  if p_user is null or p_lot is null then return false; end if;
  if not exists (select 1 from profiles where id = p_user and remember_viewed and deleted_at is null) then return false; end if;
  if not exists (select 1 from lots where id = p_lot and status not in ('draft', 'cancelled') and seller_id is distinct from p_user) then
    return false;
  end if;
  insert into recently_viewed as r (member, lot_id, viewed_at, views, counted_at) values (p_user, p_lot, p_at, 1, p_at)
    on conflict (member, lot_id) do update set viewed_at = greatest(r.viewed_at, excluded.viewed_at),
      views = case when r.counted_at <= p_at - v_gap then r.views + 1 else r.views end,
      counted_at = case when r.counted_at <= p_at - v_gap then p_at else r.counted_at end
    returning r.views, r.counted_at = p_at, r.xmax = 0 into v_views, v_counted, v_new;
  if v_new then
    delete from recently_viewed r where r.member = p_user and r.lot_id in (
      select x.lot_id from recently_viewed x where x.member = p_user order by x.viewed_at desc, x.lot_id desc offset recently_viewed_max());
  end if;
  -- Discover More Buyers: the look that makes it more than three times, as it's counted (never stopping the look being kept)
  if v_counted and v_views = (promotion_limits()->>'views')::int then
    begin
      perform discover_note(p_user, p_lot, 'views');
    exception when others then
      raise warning 'discover_note: %', sqlerrm;
    end;
  end if;
  return true;
end $function$;
revoke all on function public.recent_view_core(uuid, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.recent_view_core(uuid, bigint, timestamptz) to service_role;

create or replace function public.recent_view(p_lot bigint) returns boolean language plpgsql security definer set search_path to 'public' as $function$
begin
  return recent_view_core(auth.uid(), p_lot);
end $function$;

-- so many looks at a listing: its day's count now, its own row within a minute
create or replace function public.looks_add(p_looks jsonb) returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  -- (only listings there are, never a draft; always in the same order, so two servers' counts never wait on each other both ways)
  with x as (select (e->>0)::bigint lot, sum((e->>1)::int)::int n from jsonb_array_elements(p_looks) e group by 1),
  y as materialized (select x.* from x join lots l on l.id = x.lot where l.status <> 'draft' and x.n > 0 order by x.lot),
  d as (insert into lot_daily (lot_id, day, views) select lot, (now() at time zone 'Australia/Brisbane')::date, n from y order by lot
          on conflict (lot_id, day) do update set views = lot_daily.views + excluded.views)
  insert into lot_looks (lot_id, n) select lot, n from y order by lot on conflict (lot_id) do update set n = lot_looks.n + excluded.n;
end $function$;
revoke all on function public.looks_add(jsonb) from public, anon, authenticated;
grant execute on function public.looks_add(jsonb) to service_role;

create or replace function public.bump_view(p_lot bigint) returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  perform looks_add(jsonb_build_array(jsonb_build_array(p_lot, 1)));
  perform looks_fold(1, p_lot);
end $function$;

-- the counts waiting, added to the listings' own rows a few at a time (each call is short, so a bid never waits on it)
create or replace function public.looks_fold(p_limit integer default 100, p_lot bigint default null) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v int;
begin
  with x as (delete from lot_looks where lot_id in (select lot_id from lot_looks where p_lot is null or lot_id = p_lot order by lot_id limit p_limit for update skip locked) returning lot_id, n)
  update lots l set views = l.views + x.n from x where l.id = x.lot_id;
  get diagnostics v = row_count;
  return v;
end $function$;
revoke all on function public.looks_fold(integer, bigint) from public, anon, authenticated;
grant execute on function public.looks_fold(integer, bigint) to service_role;

-- everything a server counted since it last wrote: looks (each with the network it came from: 120 an hour from one, as ever), members' own looks,
-- visits for Insights, and ad views. A write that's lost with the server is a second of counting, so it needn't wait for the disk.
create or replace function public.tally_save(p jsonb) returns void language plpgsql security definer set search_path to 'public' as $function$
declare one record; v_looks jsonb;
begin
  perform set_config('synchronous_commit', 'off', true);
  -- each kind by itself: one that can't be kept never takes the others with it
  begin
    if jsonb_typeof(p->'looks') = 'array' and jsonb_array_length(p->'looks') > 0 then
      with x as materialized (select (e->>0)::bigint lot, e->>1 net, row_number() over (partition by e->>1 order by n) k from jsonb_array_elements(p->'looks') with ordinality t(e, n)),
      hits as (
        insert into rate_limits as r (key, window_start, hits) select 'view:' || net, now(), max(k) from x group by net order by net
        on conflict (key) do update set
          hits = case when r.window_start < now() - interval '1 hour' then excluded.hits else r.hits + excluded.hits end,
          window_start = case when r.window_start < now() - interval '1 hour' then now() else r.window_start end
        returning r.key, r.hits)
      select jsonb_agg(jsonb_build_array(y.lot, y.n)) into v_looks from (
        select x.lot, count(*) n from x join hits h on h.key = 'view:' || x.net join (select net, max(k) most from x group by net) m on m.net = x.net
         where h.hits - m.most + x.k <= 120 group by x.lot) y;
      if v_looks is not null then perform looks_add(v_looks); end if;
    end if;
  exception when others then raise warning 'tally_save, looks: %', sqlerrm;
  end;
  if jsonb_typeof(p->'recent') = 'array' then
    for one in select (e->>0)::uuid member, (e->>1)::bigint lot, max((e->>2)::timestamptz) at from jsonb_array_elements(p->'recent') e group by 1, 2 order by 1, 2 loop
      begin
        perform recent_view_core(one.member, one.lot, least(one.at, now()));
      exception when others then raise warning 'recent_view_core: %', sqlerrm;
      end;
    end loop;
  end if;
  begin
    if jsonb_typeof(p->'visits') = 'array' then
      insert into web_events (at, kind, path, page, lot_id, visitor, source, medium, campaign, referrer, device, region, query, results, member)
      select least(coalesce(v.at, now()), now()), v.kind, v.path, v.page, v.lot_id, v.visitor, coalesce(v.source, 'direct'), v.medium, v.campaign, v.referrer, v.device, v.region, v.query, v.results, coalesce(v.member, false)
        from jsonb_to_recordset(p->'visits') v (at timestamptz, kind text, path text, page text, lot_id bigint, visitor text, source text, medium text, campaign text, referrer text, device text, region text, query text, results bigint, member boolean);
    end if;
  exception when others then raise warning 'tally_save, visits: %', sqlerrm;
  end;
  begin
    if jsonb_typeof(p->'ads') = 'array' then
      for one in select * from jsonb_to_recordset(p->'ads') a (banner bigint, spot text, what text, size text, cat text, state text, seconds numeric, n int)
                order by banner, spot, size nulls first, cat nulls first, state nulls first, what loop
        perform ad_count_many(one.banner, one.spot, one.what, one.size, one.cat, one.state, one.seconds, one.n);
      end loop;
    end if;
  exception when others then raise warning 'tally_save, ads: %', sqlerrm;
  end;
end $function$;
revoke all on function public.tally_save(jsonb) from public, anon, authenticated;
grant execute on function public.tally_save(jsonb) to service_role;

-- ad_count() (migrations 118, 119, 146), so many at once
create or replace function public.ad_count_many(p_banner bigint, p_spot text, p_what text, p_size text, p_cat text, p_state text, p_seconds numeric, p_n integer) returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  v_size text := case when p_size = any(ad_spot_sizes(p_spot)) then p_size else '' end;
  v_cat text := case when p_cat = any(selling_categories()) then p_cat else '' end;
  v_state text := case when upper(p_state) = any(array['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA']) then upper(p_state) else '' end;
  v_len numeric;
  v_sec bigint := 0;
  v_n int := greatest(coalesce(p_n, 1), 1);
begin
  if p_what is null or p_what not in ('view', 'click', 'play', 'q25', 'q50', 'q75', 'done', 'watched') then return; end if;
  if p_what in ('view', 'click') then
    if not exists (select 1 from ad_banners b where b.id = p_banner and p_spot = any(b.spots)) then return; end if;
  else
    -- a video's events: only a banner with a video, in the large spot
    select v.seconds into v_len from ad_banners b join ad_videos v on v.path = b.video where b.id = p_banner and p_spot = 'large' and 'large' = any(b.spots);
    if not found then return; end if;
    if p_what = 'watched' then
      v_sec := least(greatest(coalesce(round(p_seconds), 0), 0), ceil(v_len))::bigint;
      if v_sec <= 0 then return; end if;
      v_sec := v_sec * v_n;
    end if;
  end if;
  insert into ad_stats (day, banner_id, spot, size, cat, state, views, clicks, plays, q25, q50, q75, done, watched)
  values ((now() at time zone 'Australia/Brisbane')::date, p_banner, p_spot, coalesce(v_size, ''), coalesce(v_cat, ''), coalesce(v_state, ''),
          (p_what = 'view')::int * v_n, (p_what = 'click')::int * v_n, (p_what = 'play')::int * v_n, (p_what = 'q25')::int * v_n, (p_what = 'q50')::int * v_n,
          (p_what = 'q75')::int * v_n, (p_what = 'done')::int * v_n, v_sec)
  on conflict (day, banner_id, spot, size, cat, state)
  do update set views = ad_stats.views + excluded.views, clicks = ad_stats.clicks + excluded.clicks, plays = ad_stats.plays + excluded.plays,
    q25 = ad_stats.q25 + excluded.q25, q50 = ad_stats.q50 + excluded.q50, q75 = ad_stats.q75 + excluded.q75, done = ad_stats.done + excluded.done,
    watched = ad_stats.watched + excluded.watched;
end $function$;
revoke all on function public.ad_count_many(bigint, text, text, text, text, text, numeric, integer) from public, anon, authenticated;
grant execute on function public.ad_count_many(bigint, text, text, text, text, text, numeric, integer) to service_role;

create or replace function public.ad_count(p_banner bigint, p_spot text, p_what text, p_size text default null, p_cat text default null, p_state text default null, p_seconds numeric default null)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  perform ad_count_many(p_banner, p_spot, p_what, p_size, p_cat, p_state, p_seconds, 1);
end $function$;

-- 13. The clock in two lanes: closing auctions and telling people never waits behind the night's sums or an outside company, and a lane that's still going is
--     never started a second time beside itself (each API server asks here first; a lane whose server died is free again when its lease runs out).
create table if not exists public.clock_lanes (
  lane text primary key,
  until timestamptz not null,
  holder text
);
alter table public.clock_lanes enable row level security;
revoke all on public.clock_lanes from anon, authenticated;
grant select, insert, update, delete on public.clock_lanes to service_role;

create or replace function public.clock_lane_take(p_lane text, p_holder text, p_seconds integer) returns boolean language plpgsql security definer set search_path to 'public' as $function$
begin
  insert into clock_lanes as c (lane, until, holder) values (p_lane, clock_timestamp() + make_interval(secs => p_seconds), p_holder)
    on conflict (lane) do update set until = excluded.until, holder = excluded.holder where c.until <= clock_timestamp() or c.holder = excluded.holder;
  return found;
end $function$;
create or replace function public.clock_lane_free(p_lane text, p_holder text) returns void language sql security definer set search_path to 'public' as $function$
  update clock_lanes set until = clock_timestamp() where lane = p_lane and holder = p_holder
$function$;
revoke all on function public.clock_lane_take(text, text, integer), public.clock_lane_free(text, text) from public, anon, authenticated;
grant execute on function public.clock_lane_take(text, text, integer), public.clock_lane_free(text, text) to service_role;

-- the changes to live listings nobody can still need (every API server reads them each second), and anything left of the second-by-second counts
create or replace function public.live_changes_prune() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  delete from live_changes where made < now() - interval '15 minutes';
  get diagnostics n = row_count;
  return n;
end $function$;
revoke all on function public.live_changes_prune() from public, anon, authenticated;
grant execute on function public.live_changes_prune() to service_role;

create index if not exists live_lots_boosted on public.live_lots (id) where boosted;

create or replace function public.boost_flags(p_owner uuid default NULL::uuid) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n int;
begin
  update lots l set boosted = x.want
    from (select c.id, boost_lifts(c.seller_id, c.category) as want
            from (select id, seller_id, category from live_lots where boosted and (p_owner is null or seller_id = p_owner)
                  union
                  select l2.id, l2.seller_id, l2.category from boosts b join lots l2 on l2.seller_id = b.owner_id and l2.status = 'live'
                   where b.status = 'running' and (p_owner is null or b.owner_id = p_owner)) c) x
   where l.id = x.id and l.boosted is distinct from x.want;
  get diagnostics n = row_count;
  return n;
end $function$;

-- broadcasts (migration 9) only where something listens: Supabase's own Realtime, which the first website used. On Google Cloud nothing does, so nothing's put together for it.

create or replace function public.broadcast_lot() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if to_regclass('realtime.messages') is null and to_regclass('realtime.sent') is null then return null; end if;
  if new.status <> 'draft' and (
     new.current_bid is distinct from old.current_bid or new.bid_count is distinct from old.bid_count
     or new.ends_at is distinct from old.ends_at or new.status is distinct from old.status
     or new.reserve_met is distinct from old.reserve_met or new.reserve_near is distinct from old.reserve_near
     or new.buy_now_price is distinct from old.buy_now_price
     or new.live_state is distinct from old.live_state or new.tender_count is distinct from old.tender_count
     or new.quantity is distinct from old.quantity or new.quantity_sold is distinct from old.quantity_sold) then
    perform realtime.send(public.lot_live_payload(new), 'lot', 'lot:' || new.id, false);
  end if;
  return null;
exception when others then
  return null; -- a live-update hiccup must never block a bid
end $function$;

create or replace function public.broadcast_sale() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if to_regclass('realtime.messages') is null and to_regclass('realtime.sent') is null then return null; end if;
  if new.published and new.mode = 'live' and (
     new.live_status is distinct from old.live_status or new.current_lot_id is distinct from old.current_lot_id
     or new.live_message_at is distinct from old.live_message_at or new.starts_at is distinct from old.starts_at) then
    perform realtime.send(public.sale_live_payload(new), 'sale', 'sale:' || new.id, false);
  end if;
  return null;
exception when others then
  return null; -- a live-update hiccup must never block the auctioneer
end $function$;

-- 14. An alert a company's too busy to take isn't lost. The queue gives up on a message after five tries, half an hour apart at most: right for one that was
--     refused (a wrong address), but a rush, or an hour's trouble at the company sending our emails, is no fault of the message's. Those are sent again (`later`:
--     in how many seconds) without counting against it, until it's a day old.
create or replace function public.finish_outbox(p_sent bigint[], p_failed jsonb default '[]'::jsonb) returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  update outbox set status = 'sent', sent_at = now(), locked_at = null where id = any(p_sent);
  -- failures retry with back-off (1, 4, 9, 16 minutes), then give up
  update outbox o set
    status = case when f.later is null and o.attempts >= 5 or f.later is not null and o.created_at < now() - interval '1 day' then 'failed' else 'queued' end,
    attempts = case when f.later is null then o.attempts else greatest(o.attempts - 1, 0) end,
    run_after = now() + case when f.later is null then make_interval(mins => o.attempts * o.attempts) else make_interval(secs => least(greatest(f.later, 1), 900)) end,
    last_error = left(f.err, 500), locked_at = null
  from jsonb_to_recordset(p_failed) as f(id bigint, err text, later integer)
  where o.id = f.id;
end $function$;

-- 15. The functions every page, look and bid goes through keep their plans. PostgreSQL works out an SQL-language function afresh each time it's called (a tenth to
--     more than half of what each cost); the same body in PL/pgSQL is worked out once a connection. Same name, arguments, answer, rights and owner: only the
--     language changes. A later migration that replaces one of these writes it in PL/pgSQL too (the database test's "launch-day rush" block checks).
do $$
declare p regprocedure; d text; b text; r record;
begin
  for r in select unnest(array['platform_mode', 'pay_mode', 'is_admin', 'admin_access', 'admin_mfa_required', 'staff_access', 'staff_roles_of', 'staff_paused', 'staff_pauses_at', 'setting_num', 'selling_categories', 'parts_categories',
      'me', 'balance_of', 'my_reports', 'my_couriers_any', 'can_bid', 'is_authenticated',
      'my_lot_state', 'fixed_offer_ask_state', 'fixed_offer_mine', 'fixed_offer_doc', 'lot_watch_offer', 'price_offer_doc', 'ship_combine_with',
      'lot_seller_card', 'lot_delivery_choices', 'lot_listing_offers_shown', 'listing_offer_for', 'listing_offer_fits', 'listing_offer_doc', 'lot_ratings', 'lot_spin_shown', 'lot_subtitle', 'feedback_summary', 'store_branded', 'ship_eta',
      'background_state', 'background_why_off', 'background_identity', 'background_key', 'background_plate', 'background_categories', 'background_limits', 'reports_state', 'reports_why_off', 'new_cars_state', 'car_value_state', 'ratings_state', 'courier_state', 'courier_why_off',
      'late_bid_close', 'bid_lands', 'bid_increment', 'member_link_kinds', 'member_sms_off', 'seller_promotions', 'store_promotions', 'promotion_limits', 'pattern_limits', 'alert_act', 'live_only', 'weekly_format',
      'search_where', 'search_from', 'store_names', 'dealer_rights']) n loop
    for p in select f.oid::regprocedure from pg_proc f join pg_language l on l.oid = f.prolang where f.pronamespace = 'public'::regnamespace and f.proname = r.n and l.lanname = 'sql'
               and (f.prosecdef or f.proconfig is not null) and not f.proretset and f.prorettype <> 'void'::regtype loop
      select f.prosrc into b from pg_proc f where f.oid = p;
      d := pg_get_functiondef(p);
      d := regexp_replace(d, 'LANGUAGE sql', 'LANGUAGE plpgsql');
      d := left(d, strpos(d, 'AS $function$') - 1) || 'AS $function$' || E'\n#variable_conflict use_column\ndeclare answer ' || pg_get_function_result(p) || E';\nbegin\n  select x.a into answer from (\n'
        || rtrim(rtrim(btrim(b, E' \n\t')), ';') || E'\n) as x(a) limit 1;\n  return answer;\nend $function$';
      execute d;
    end loop;
  end loop;
end $$;
