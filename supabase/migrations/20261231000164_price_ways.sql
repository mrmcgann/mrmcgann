-- Migration 164: price on application, and prices plus GST (build 14; register section 118), as the reference site has them
-- for its dealers: a truck dealer's price can show before GST, and a truck or boat dealer can list something new with its
-- price on application (it's made to order, so there's no one price for it). Both come with any dealer package while the
-- store's on show. A listing that's up keeps the way its price shows.
--
-- One thing isn't as the reference site has it. Here, wherever any part of a price shows, the whole of it shows too, just as
-- big (the Australian Consumer Law, s 48). So a price plus GST is kept as its full price (lots.asking_price, GST in it, like
-- every other listing's), and what searches, sorts, compares or adds up goes by that. The price before GST is only ever
-- worked out from it (before_gst()). Price on application keeps no price at all: such a listing comes last when they're in
-- order of price, is in no price range, and is in no average.
--
-- Refusals are price_way:<words>, word for word with PRICE_WAY_ERRORS (src/lib/priceWays.ts; tests/unit/priceways.test.mjs).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. How a price shows: the price with GST in it (every listing's, unless its dealer says), plus GST, or on application
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column price_type text not null default 'asking';
alter table public.lots add constraint lots_price_type_check check (price_type in ('asking', 'plus_gst', 'poa'));
alter table public.lots add constraint lots_price_type_shape
  check (price_type = 'asking' or (method = 'classified' and (price_type <> 'poa' or asking_price is null)));

-- a price before GST as the whole price, and back, in whole dollars. The whole price is rounded up, so what a buyer is shown
-- is never less than the price before GST and the GST on it (withGst() and beforeGst())
create or replace function public.with_gst(p numeric) returns numeric
language sql immutable as $$ select ceil(p * 11 / 10) $$;
create or replace function public.before_gst(p numeric) returns numeric
language sql immutable as $$ select floor(p * 10 / 11) $$;

-- what each way is for: the reference site's truck dealers', and its truck and boat dealers' (PRICE_WAY_CATEGORIES)
create or replace function public.price_way_categories(p_type text) returns text[]
language sql immutable as $$
  select case p_type when 'plus_gst' then array['trucks', 'buses', 'trailers']
                     when 'poa' then array['trucks', 'buses', 'trailers', 'boats'] else '{}'::text[] end
$$;

-- the ways a seller's prices can show: a dealer package's while its store's on show, and plus GST once it's registered for it
create or replace function public.seller_price_ways(p_seller uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select array['asking'] || case when exists (select 1 from stores s join store_private p on p.store_id = s.id
                                               where s.owner_id = p_seller and store_live(s) and p.plan = any (dealer_tiers()))
    then case when coalesce((select gst_registered from profiles where id = p_seller), false) then array['plus_gst', 'poa'] else array['poa'] end
    else '{}'::text[] end
$$;

-- an asking price in a sentence: "$49,500", "$45,000 + GST ($49,500 including GST)" or "price on application"
create or replace function public.asking_price_words(p_type text, p_price numeric) returns text
language sql immutable as $$
  select case when p_type = 'poa' or p_price is null then 'price on application'
    when p_type = 'plus_gst' then '$' || to_char(before_gst(p_price), 'FM999,999,990') || ' + GST ($' || to_char(p_price, 'FM999,999,990') || ' including GST)'
    else '$' || to_char(p_price, 'FM999,999,990') end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Checked as a listing goes up, and when what it depends on changes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_price_way_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ways text[];
begin
  if new.price_type = 'asking' or new.status not in ('scheduled', 'live') or not platform_mode() then return new; end if;
  if tg_op = 'INSERT' or old.status not in ('scheduled', 'live') or new.price_type is distinct from old.price_type then
    -- a listing that's up keeps the way its price shows, whatever becomes of the package
    v_ways := seller_price_ways(new.seller_id);
    if not (new.price_type = any (v_ways)) then
      if 'poa' = any (v_ways) then
        raise exception 'price_way:a price plus GST is for a business registered for GST. Add it to your business details first';
      end if;
      raise exception 'price_way:prices plus GST and price on application come with a dealer package, while your store is on show';
    end if;
  elsif (new.category, new.condition, new.registration, new.gst_status) is not distinct from (old.category, old.condition, old.registration, old.gst_status) then
    return new;
  end if;
  if not (new.category = any (price_way_categories(new.price_type))) then
    if new.price_type = 'poa' then raise exception 'price_way:price on application is for trucks, buses, trailers and boats'; end if;
    raise exception 'price_way:prices plus GST are for trucks, buses and trailers';
  end if;
  if new.price_type = 'plus_gst' and new.gst_status is distinct from 'inc' then
    raise exception 'price_way:a price plus GST is for a business registered for GST. Add it to your business details first';
  end if;
  if new.price_type = 'poa' then
    if new.registration = 'registered' then
      raise exception 'price_way:something that''s been registered isn''t new, so give it a price';
    end if;
    if new.condition is distinct from 'new' then
      raise exception 'price_way:price on application is only for something new. Say it''s new, or give it a price';
    end if;
  end if;
  return new;
end $$;
-- after the seller's own kind is known (lot_a_seller_type), and before the last of the checks as it goes live
create trigger lot_b_price_way before insert or update of price_type, status, category, condition, registration, gst_status on public.lots
  for each row execute function public.lot_price_way_rules();

-- its price is kept as the way it shows says, whichever of them changes (lot_classified_rules(), below)
drop trigger lot_000_classified on public.lots;
create trigger lot_000_classified before insert or update of method, asking_price, price_type, near_offer, start_price, buy_now_price, has_reserve, reserve_met, run_days, end_hour, status
  on public.lots for each row execute function public.lot_classified_rules();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. In order of price, lowest or highest first, one with no price comes last: what search_price() reads, indexed each way
-- ---------------------------------------------------------------------------------------------------------------------
drop index public.lots_live_shown_price;
create index lots_live_price_up on public.lots ((nullif(greatest(current_bid, start_price), 0))) where status = 'live';
create index lots_live_price_down on public.lots ((nullif(greatest(current_bid, start_price), 0)) desc nulls last) where status = 'live';

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. An offer to the members watching a listing with no price has something extra in it, and no price it was
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.watch_offers alter column was drop not null;
alter table public.watch_offers add constraint watch_offers_was check (was is not null or kind = 'extra');

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The functions written out again, with only what a price plus GST or on application changes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_classified_rules() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.method is distinct from old.method and 'classified' in (new.method, old.method)
     and old.status not in ('draft', 'cancelled') then
    raise exception 'method_locked:how it''s sold can''t change once it''s listed';
  end if;
  if new.method = 'classified' then
    -- price on application (migration 164): no price anywhere, so nothing sorts, filters or adds up by one
    if new.price_type = 'poa' then
      new.asking_price := null;
      new.start_price := 0;
      new.near_offer := false;
      new.was_price := null;
      new.sale_ends_at := null;
    elsif new.asking_price is not null then new.start_price := new.asking_price; end if;
    new.buy_now_price := null;
    new.has_reserve := false;
    new.reserve_met := true;
    new.run_days := null;
    new.end_hour := null;
  elsif new.asking_price is not null or new.near_offer or new.price_type <> 'asking' then
    new.asking_price := null;
    new.price_type := 'asking';
    new.near_offer := false;
  end if;
  return new;
end $$;

create or replace function public.lot_market_listing() returns trigger
language plpgsql set search_path = public as $$
begin
  if platform_mode() and new.status in ('live', 'scheduled') and (tg_op = 'INSERT' or old.status = 'draft')
     and current_user in ('authenticated', 'service_role', 'anon') then
    if char_length(trim(coalesce(new.title, ''))) < 5 then
      raise exception 'not_ready:give it a title (at least 5 characters)';
    end if;
    if char_length(trim(coalesce(new.suburb, ''))) < 2 or coalesce(new.state, '') = '' or coalesce(new.postcode, '') !~ '^[0-9]{4}$' then
      raise exception 'not_ready:add the suburb, state and postcode where it is (the listing shows the suburb, never the street)';
    end if;
    if coalesce(new.start_price, 0) < 1 and new.price_type <> 'poa' then
      raise exception 'not_ready:set a starting price of at least $1';
    end if;
    if new.pickup = 'none' and jsonb_array_length(new.shipping) = 0 and not new.ship_arrange and not new.ship_free then
      raise exception 'not_ready:with no pick-ups, offer shipping (free, your shipping costs, or shipping you''ll arrange later)';
    end if;
    if new.category = any (parts_categories()) and new.condition is null then
      raise exception 'not_ready:say whether it''s new or used';
    end if;
  end if;
  return new;
end $$;

create or replace function public.search_price(f jsonb) returns text
language sql immutable as $$
  select case when coalesce(nullif(f->>'view', ''), 'live') = 'live' then 'nullif(greatest(l.current_bid, l.start_price), 0)'
              else 'coalesce(l.sold_price, nullif(greatest(l.current_bid, l.start_price), 0))' end
$$;

create or replace function public.search_lots(f jsonb, p_limit int default 49, p_offset int default 0)
returns setof public.lots
language plpgsql stable set search_path = public as $$
declare g jsonb := search_prep(f); p text := search_price(g); ord text;
begin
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
    -- nearest first (migration 123): only with a place to be near, then featured first for listings the same distance away
    when 'near' then case when jsonb_typeof(g->'_o') = 'array' then
      $o$earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric) asc nulls last, l.promo_rank desc, l.ends_at asc$o$
      when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.promo_rank desc, l.ends_at asc' end
    else case when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.promo_rank desc, l.ends_at asc' end end;
  return query execute format('select l.* from lots l where %s order by %s, l.id limit $2 offset $3', search_where(g), ord)
    using g, least(greatest(coalesce(p_limit, 49), 1), 100), least(greatest(coalesce(p_offset, 0), 0), 5000);
end $$;

create or replace function public.search_doc(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', l.id, 'status', l.status, 'category', l.category, 'kind', l.kind,
    'make', l.make, 'make_lc', lower(l.make), 'model_lc', lower(l.model),
    'make_model', case when l.make is not null and l.model is not null then l.make || '|' || l.model end,
    'state', l.state, 'district', l.district, 'fuel_group', l.fuel_group, 'trans_group', l.trans_group, 'drive', l.drive, 'search', l.search,
    'price_live', nullif(greatest(l.current_bid, l.start_price), 0),
    'price_shown', coalesce(l.sold_price, nullif(greatest(l.current_bid, l.start_price), 0)),
    'year', l.year, 'odometer', l.odometer, 'hours', l.hours, 'usage', coalesce(l.odometer, l.hours),
    'engine_cc', l.engine_cc, 'berths', l.berths, 'length_m', l.length_m, 'sale_id', l.sale_id,
    'licence_rank', array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class),
    'lams', l.lams, 'has_reserve', l.has_reserve, 'reserve_met', l.reserve_met,
    'buy_now_price', l.buy_now_price, 'buy_now_open', (l.buy_now_price is not null and l.current_bid < l.buy_now_price),
    'registration', l.registration, 'runs', l.runs, 'inspected', l.inspected_at is not null,
    'write_off_status', l.write_off_status, 'method', l.method, 'live_state', l.live_state,
    'seller_type', l.seller_type, 'visual_grade', l.visual_grade, 'ship_free', l.ship_free, 'pickup_ok', l.pickup <> 'none', 'safety', l.safety,
    'ends_at', l.ends_at, 'published_at', l.published_at, 'promo_rank', l.promo_rank, 'bid_count', l.bid_count,
    'location', case when l.lat is not null and l.lng is not null then jsonb_build_object('lat', l.lat, 'lon', l.lng) end))
$$;

create or replace function public.queue_search_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare n int; v_minute bigint := floor(extract(epoch from now()) / 60)::bigint;
begin
  with fresh as (
    select * from lots where status = 'live' and published_at > now() - interval '1 day'
  ), nearby as materialized (
    -- where each saved search near a place is (migration 123), worked out once a sweep, not once a listing
    select s.id, place_point(s.query->>'near') o, search_within(s.query->>'within') km
    from saved_searches s where coalesce(s.query->>'near', '') <> ''
  ), m as (
    select s.id, s.user_id, s.label, count(*) cnt,
      string_agg(l.title || ' · ' || case when l.method = 'tender' then 'tender' when l.price_type <> 'asking' then asking_price_words(l.price_type, l.asking_price) else '$' || to_char(greatest(l.current_bid, l.start_price), 'FM999,999,990') end,
        E'\n' order by l.ends_at) items
    from saved_searches s left join nearby nb on nb.id = s.id join fresh l on l.published_at > coalesce(s.last_notified_at, s.created_at)
      and (nb.id is null or (l.lat is not null and earth_km(l.lat, l.lng, nb.o[1], nb.o[2]) <= nb.km))
      and (s.f_cat is null or s.f_cat = l.category or (s.f_cat = 'cheap' and nullif(greatest(l.current_bid, l.start_price), 0) < 5000))
      and (s.f_type is null or s.f_type = l.kind)
      and (s.f_state is null or s.f_state = l.state)
      and (coalesce(s.query->>'district', '') = '' or l.district = s.query->>'district')
      and (coalesce(s.query->>'safety', '') not in ('3', '4', '5') or l.safety >= f_num(s.query->>'safety'))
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
        and (s.query->>'grade' is null or l.visual_grade <= upper(s.query->>'grade'))))
    group by s.id, s.user_id, s.label
  ), upd as (
    update saved_searches s set last_notified_at = now() from m where s.id = m.id returning m.*
  ), t as (
    select u.id sid, u.user_id, u.items,
      u.cnt || ' new match' || case when u.cnt > 1 then 'es' else '' end || ' for “' || u.label || '”' as title,
      p.email, p.mobile, p.mobile_verified, coalesce(p.notify -> 'searches', '{"sms":false,"email":true}'::jsonb) prefs
    from upd u join profiles p on p.id = u.user_id where not p.suspended
  ), app as (
    insert into notifications (user_id, kind, title, body, link, channels)
    select user_id, 'searches', title, items, '/watchlist#searches',
      array_remove(array[case when (prefs->>'sms')::boolean and mobile_verified then 'sms' end,
                         case when (prefs->>'email')::boolean and email is not null then 'email' end], null)
    from t returning 1
  ), sms as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select user_id, 'sms', mobile, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':sms', 9
    from t where (prefs->>'sms')::boolean and mobile is not null and mobile_verified
    on conflict (dedupe_key) do nothing returning 1
  ), em as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select user_id, 'email', email, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':email', 9
    from t where (prefs->>'email')::boolean and email is not null
    on conflict (dedupe_key) do nothing returning 1
  )
  select (select count(*) from app) into n;
  return n;
end $$;

create or replace function public.listing_lot_band(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when l.category = any (parts_categories()) then 3
      when l.method = 'classified' then coalesce((select max((f.plan->>'band')::int) from listing_fees f
                                                   where f.lot_id = p_lot and f.status = 'paid' and f.plan ? 'band' and (f.plan->>'band')::int between 4 and 6),
                                                 case when l.price_type = 'poa' then 6 else 4 + listing_band(l.asking_price) end)
      else coalesce((select max((f.plan->>'band')::int) from listing_fees f
                      where f.lot_id = p_lot and f.status = 'paid' and f.plan ? 'band' and (f.plan->>'band')::int between 0 and 2),
                    listing_band(listing_basis(p_lot))) end
      from lots l where l.id = p_lot), 0)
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
    -- price on application (migration 164) has none; plus GST, it's the full price
    if v_new.price_type is null then v_new.price_type := l.price_type; end if;
    if v_new.price_type = 'poa' then
      v_new.asking_price := null;
    elsif v_new.asking_price is null or v_new.asking_price < 1 or v_new.asking_price <> round(v_new.asking_price) or v_new.asking_price > 10000000 then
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
    v_new_band := case when l.method = 'classified' then case when v_new.price_type = 'poa' then 6 else 4 + listing_band(v_new.asking_price) end else listing_band(coalesce(p_reserve, v_new.buy_now_price, 0)) end;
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
                 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note', 'asking_price', 'price_type', 'near_offer', 'show_phone', 'quantity');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, vin = v_new.vin, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, ship_free = coalesce(v_new.ship_free, false), ship_per = coalesce(v_new.ship_per, 'item'),
      pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, price_type = case when l.method = 'classified' then coalesce(v_new.price_type, l.price_type) else 'asking' end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), quantity = case when l.method = 'buynow' then v_new.quantity else quantity end, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

create or replace function public.stock_row_columns() returns text[]
language sql immutable set search_path = public as $$
  select array['method', 'asking_price', 'price_type', 'near_offer', 'show_phone', 'takes_offers', 'category', 'kind', 'vehicle_type', 'backdrop', 'title', 'subtitle',
    'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg',
    'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'vin', 'suburb', 'state', 'postcode', 'start_price',
    'buy_now_price', 'quantity', 'run_days', 'end_hour', 'pickup', 'shipping', 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note']
$$;

create or replace function public.lot_price_line(p_method text, p_asking numeric, p_near boolean, p_bids int, p_current numeric, p_start numeric) returns text
language sql immutable as $$
  select case when p_method = 'classified' and p_asking is null then 'Price on application.'
    when p_method = 'classified'
    then 'Asking price $' || to_char(p_asking, 'FM999,999,990') || case when p_near then ' or near offer' else '' end || '.'
    else reminder_price(p_bids, p_current, p_start) end
$$;

create or replace function public.notify_seller_live() returns trigger
language plpgsql security definer set search_path = public as $$
declare s sales%rowtype;
begin
  if new.status = 'live' and old.status is distinct from 'live' then
    if platform_mode() then
      perform queue_seller_notice(new.id, 'Your ' || new.title || ' is live',
        case when new.method = 'classified'
          then case when new.price_type = 'poa' then 'It''s listed with ' else 'It''s listed at ' end || asking_price_words(new.price_type, new.asking_price) || case when new.near_offer then ' or near offer' else '' end
            || ' until ' || local_when(new.ends_at, new.state) || '. Buyers ' || case when new.show_phone then 'can ring you, or ' else '' end
            || 'email you through Tyrebiter: their messages come to your email, and you reply to them direct. Once it''s sold, take it down from My listings.'
          else 'Bidding closes ' || local_when(new.ends_at, new.state) || '. Answer buyers'' questions from My listings. When it sells, you and the buyer '
            || 'each get the other''s details by email to sort out the payment and the pick-up.' end,
        '/sell/dashboard', 'live:' || new.id);
      return null;
    end if;
    select * into s from sales where id = new.sale_id and mode = 'live';
    perform queue_seller_notice(new.id, 'Your ' || new.title || ' is listed',
      case when s.id is not null
        then 'It''s in our live auction on ' || to_char(s.starts_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') ||
             ' (Brisbane time), and buyers can leave early bids now. You can lower your reserve from your seller dashboard until the hammer falls (or call us during the auction). '
        else 'Bidding is open until ' || to_char(new.ends_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') || ' (Brisbane time). ' end ||
      case when new.collect_from = 'seller'
        then 'Keep it at your place, insured and in the same condition, until the buyer has paid us and collected it. The listing shows your suburb only. '
          || 'A buyer can ask to view it: we agree a time with you first, tell you their name, and only then give them the address. '
          || 'Every sale goes through us: if anyone asks to buy it direct, say no and tell us. Follow the bids from your seller dashboard.'
        else 'Keep it at your place, insured and in the same condition, until our transport partner picks it up after the buyer has paid. Buyers never visit and are never told your name or address. If a bidder orders a mechanical inspection, our partner mechanic will call you to arrange a time. Follow the bids from your seller dashboard.' end,
      '/sell/dashboard', 'live:' || new.id);
  end if;
  return null;
end $$;

create or replace function public.screen_reasons() returns jsonb
language sql immutable set search_path = public as $$
  select '{"listing": ["contact", "prohibited", "scam", "rights", "price", "offensive", "photos", "category", "other"], "question": ["contact", "scam", "offensive", "other"]}'::jsonb
$$;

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
        when 'classified' then case when l.price_type = 'poa' then 'price on application, which is only for something new' else 'an asking price of ' || asking_price_words(l.price_type, l.asking_price) end || case when l.near_offer then ', or near offer' else '' end
        when 'buynow' then 'Buy Now only, $' || screen_money(l.buy_now_price) || ' each, ' || coalesce(l.quantity, 1) || ' available'
        else 'an auction starting at $' || screen_money(l.start_price) || coalesce(', or Buy Now for $' || screen_money(l.buy_now_price), '') end,
    'Ways to pay: ' || nullif(concat_ws('; ', nullif(array_to_string(l.pay_methods, ', '), ''), screen_text(l.pay_note, 200)), ''),
    'Shipping: ' || nullif((select string_agg(coalesce(screen_text(s->>'label', 80), 'Shipping')
                                              || coalesce(' ($' || screen_money(case when jsonb_typeof(s->'cost') = 'number' then (s->>'cost')::numeric end) || ')', ''), '; ')
                              from jsonb_array_elements(case when jsonb_typeof(l.shipping) = 'array' then l.shipping else '[]'::jsonb end) s
                             where jsonb_typeof(s) = 'object'), ''),
    'Hotspots on its 360° spin: ' || nullif((select string_agg(case h.kind when 'damage' then 'wear or damage' else 'feature' end || ', '
                                              || screen_text(h.label, 80) || coalesce(': ' || screen_text(h.note, 300), ''), '; ' order by h.place desc, h.id)
                                         from lot_spin_spots h where h.lot_id = p_lot), ''),
    'Description:' || E'\n' || coalesce(screen_text(l.take, 8000), '(none)'));
  return jsonb_build_object(
    'text', v_text,
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.path) order by p.sort, p.id)
                          from lot_photos p where p.lot_id = p_lot and p.path !~ '^(https?:|/)'), '[]'::jsonb),
    'print', md5(v_text || '|' || coalesce((select string_agg(p.path, ',' order by p.path) from lot_photos p
                                             where p.lot_id = p_lot and p.path !~ '^(https?:|/)'), '')));
end $$;

create or replace function public.partner_stock_doc(l lots, p_owner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'stock_number', l.stock_ref, 'listing_id', l.id,
    'status', case
       when l.status = 'live' then 'live'
       when l.status in ('draft', 'scheduled') and exists (select 1 from stock_photos q where q.lot_id = l.id and q.status = 'waiting') then 'waiting'
       when l.status in ('draft', 'scheduled') then 'draft'
       when l.status = 'cancelled' and l.withdrawn_at is null then 'deleted'
       when l.status = 'sold' or (l.status = 'cancelled' and p.withdrawn_reason = 'Sold' and p.withdrawn_by is not distinct from l.seller_id) then 'sold'
       else 'ended' end,
    'ended_by', case when l.status = 'cancelled' and l.withdrawn_at is not null then
       case when p.withdrawn_by is null and p.withdrawn_reason like 'Dealer package: %' then 'package'
            when p.withdrawn_by is not distinct from l.seller_id then
              case when p.withdrawn_reason = 'Sold' then 'sold' when p.withdrawn_reason = 'Taken down by your software' then 'software'
                   when p.withdrawn_reason = 'Not in the stock file' then 'file' when p.withdrawn_reason = 'Out of stock' then 'stock' else 'business' end
            else 'staff' end end,
    'problem', case when l.status in ('draft', 'scheduled') then
       (select x->>'code' from stock_imports i cross join lateral jsonb_array_elements(i.problems) x
         where i.seller_id = p_owner and i.created_at > now() - interval '30 days' and x ? 'code' and x->>'lot' = l.id::text
         order by i.id desc limit 1) end,
    'title', l.title, 'subtitle', l.subtitle, 'category', l.category, 'kind', l.kind, 'make', l.make, 'model', l.model, 'variant', l.variant,
    'year', l.year, 'odometer', l.odometer,
    'how', case when l.method = 'buynow' then 'buy_now' else 'asking' end,
    'price', case when l.method = 'buynow' then l.buy_now_price else l.asking_price end,
    'price_type', case when l.method = 'classified' then l.price_type end,
    'price_before_gst', case when l.method = 'classified' and l.price_type = 'plus_gst' then before_gst(l.asking_price) end,
    'quantity', case when l.method = 'buynow' then l.quantity - l.quantity_sold end,
    'sold_count', case when l.method = 'buynow' then l.quantity_sold end,
    'condition', l.condition,
    'video', case when l.youtube is not null then 'https://www.youtube.com/watch?v=' || l.youtube end,
    'near_offer', l.near_offer, 'was_price', l.was_price, 'sale_ends_at', l.sale_ends_at,
    'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode, 'package', l.package, 'covered', l.dealer_tier is not null,
    'listed_at', l.published_at, 'ends_at', l.ends_at, 'updated_at', l.updated_at, 'path', '/lot/' || l.id,
    'photos', jsonb_build_object('count', lot_media_count(l.id),
       'waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'),
       'failed', (select coalesce(jsonb_agg(jsonb_build_object('url', q.url, 'why', q.why) order by q.id), '[]'::jsonb)
                    from (select * from stock_photos x where x.lot_id = l.id and x.status = 'failed' order by x.id desc limit 20) q)),
    'numbers', jsonb_build_object('views', coalesce(l.views, 0),
       'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
       'emails', (select count(*) from lot_enquiries e where e.lot_id = l.id),
       'calls', (select count(*) from lot_calls c where c.lot_id = l.id),
       'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.status <> 'hidden')))
    from (select 1) one left join lot_private p on p.lot_id = l.id
$$;

create or replace function public.api_listing_doc(l lots) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'path', '/lot/' || l.id,
    'status', case when l.status in ('draft', 'scheduled', 'live', 'referred', 'offers', 'sold') then l.status
                   when l.status = 'passed' then 'unsold'
                   when l.status = 'cancelled' and l.withdrawn_at is not null then 'withdrawn'
                   else 'deleted' end,
    'title', l.title, 'subtitle', l.subtitle, 'category', l.category, 'kind', l.kind, 'condition', l.condition,
    'make', l.make, 'model', l.model, 'variant', l.variant, 'year', l.year, 'odometer', l.odometer,
    'how', case l.method when 'classified' then 'asking' when 'buynow' then 'buy_now' else 'auction' end,
    'start_price', case when l.method = 'auction' then l.start_price end,
    'reserve', case when l.method = 'auction' then p.reserve_price end,
    'reserve_met', case when l.method = 'auction' then coalesce(l.reserve_met, false) end,
    'buy_now', case when l.method <> 'classified' then l.buy_now_price end,
    'asking_price', case when l.method = 'classified' then l.asking_price end,
    'price_type', case when l.method = 'classified' then l.price_type end,
    'price_before_gst', case when l.method = 'classified' and l.price_type = 'plus_gst' then before_gst(l.asking_price) end,
    'near_offer', case when l.method = 'classified' then l.near_offer end,
    'was_price', l.was_price, 'sale_ends_at', l.sale_ends_at,
    'current_bid', case when l.method = 'auction' and coalesce(l.bid_count, 0) > 0 then l.current_bid end,
    'bids', case when l.method = 'auction' then coalesce(l.bid_count, 0) end,
    'quantity', case when l.method = 'buynow' then l.quantity end,
    'sold_count', case when l.method = 'buynow' then l.quantity_sold end,
    'run_days', l.run_days, 'end_hour', l.end_hour,
    'package', l.package, 'extras', coalesce(to_jsonb(l.extras), '[]'::jsonb), 'stock_number', l.stock_ref, 'ship_template', l.ship_template,
    'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode,
    'video', case when l.youtube is not null then 'https://www.youtube.com/watch?v=' || l.youtube end,
    'listed_at', l.published_at, 'closes_at', l.ends_at, 'created_at', l.created_at, 'updated_at', l.updated_at,
    'relisted_from', l.relisted_from,
    'numbers', jsonb_build_object('views', coalesce(l.views, 0),
       'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
       'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.status <> 'hidden'),
       'unanswered', (select count(*) from lot_questions q where q.lot_id = l.id and q.status = 'open')))
    from (select 1) one left join lot_private p on p.lot_id = l.id
$$;

create or replace function public.watch_offer_text(p_store text, p_kind text, p_price numeric, p_was numeric, p_extra text,
  p_last_day date, p_state text) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'what', case when p_kind = 'discount' then '$' || to_char(p_was - p_price, 'FM999,999,990') || ' off'
                 else '"' || p_extra || '"' end,
    'body', case when p_kind = 'discount'
        then p_store || ' is offering it to you for $' || to_char(p_price, 'FM999,999,990') || ', $' || to_char(p_was - p_price, 'FM999,999,990')
          || ' off its asking price of $' || to_char(p_was, 'FM999,999,990') || ', until the end of ' || to_char(p_last_day, 'FMDay FMDD FMMonth')
          || ' (' || state_zone_name(p_state) || ' time).'
        else p_store || ' is offering you something extra with it' || coalesce(', at its asking price of $' || to_char(p_was, 'FM999,999,990'), '') || ': "' || p_extra
          || '". It''s on until the end of ' || to_char(p_last_day, 'FMDay FMDD FMMonth') || ' (' || state_zone_name(p_state) || ' time).' end
      || ' It''s for the members watching this listing, and it ends early if the listing comes down. To take it up, contact '
      || p_store || ' from the listing before then.')
$$;

create or replace function public.market_sold(p_from timestamptz, p_to timestamptz)
returns table (lot_id bigint, units int, price numeric, published_at timestamptz, sold_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, 1, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at)
    from lots l
   where l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
  union all
  select l.id, 1, l.asking_price, l.published_at, l.withdrawn_at
    from lots l join lot_private p on p.lot_id = l.id
   where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id and l.price_type <> 'poa'
     and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
  union all
  select l.id, greatest(coalesce(i.quantity, 1), 1), coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1)), l.published_at, i.created_at
    from invoices i join lots l on l.id = i.lot_id
   where l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and coalesce(i.status, '') <> 'cancelled'
     and i.created_at >= p_from and i.created_at < p_to
$$;

create or replace function public.market_months_fill(p_day date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_lim jsonb := insight_limits();
  v_day date := coalesce(p_day, (now() at time zone 'Australia/Brisbane')::date - 1);
  v_month date := date_trunc('month', v_day)::date;
  v_end timestamptz := (v_day + 1)::timestamp at time zone 'Australia/Brisbane';
  v_ms timestamptz := v_month::timestamp at time zone 'Australia/Brisbane';
  v_s60 timestamptz := (v_day - ((v_lim->>'supplyDays')::int - 1))::timestamp at time zone 'Australia/Brisbane';
  v_v date := v_day - ((v_lim->>'viewsDays')::int - 1);
  n int; np int;
begin
  -- a month's figures are never put back to an earlier night's
  if exists (select 1 from market_months where month = v_month and day > v_day) then
    return jsonb_build_object('day', v_day, 'month', v_month, 'skipped', true);
  end if;
  delete from market_months where month = v_month;
  insert into market_months (month, day, category, kind, make, model, age, fuel, state, seller, make_name, model_name,
      for_sale, online_days, priced, price_sum, listed, sold, sold_days, sold_sum, sold60, sold60_days, sold60_sum, views, watches)
  with fs as (
    select l.id, case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end u,
           greatest(v_day - (l.published_at at time zone 'Australia/Brisbane')::date, 0) d, dealer_price_of(l) p
      from lots l
     where l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and l.published_at < v_end),
  ls as (
    select l.id, case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1), 1) else 1 end u
      from lots l
     where l.fees->>'pay_mode' = 'direct' and l.published_at >= v_ms and l.published_at < v_end),
  sm as (
    select s.lot_id id, sum(s.units)::int u, sum(s.units * greatest(extract(epoch from s.sold_at - s.published_at) / 86400, 0)) d,
           sum(s.units * coalesce(s.price, 0)) p
      from market_sold(v_ms, v_end) s group by s.lot_id),
  s6 as (
    select s.lot_id id, sum(s.units)::int u, sum(s.units * greatest(extract(epoch from s.sold_at - s.published_at) / 86400, 0)) d,
           sum(s.units * coalesce(s.price, 0)) p
      from market_sold(v_s60, v_end) s group by s.lot_id),
  vw as (
    select d.lot_id id, sum(d.views)::int n from lot_daily d where d.day between v_v and v_day group by d.lot_id),
  wt as (
    select w.lot_id id, count(*)::int n from watchlist w
     where w.created_at >= v_v::timestamp at time zone 'Australia/Brisbane' and w.created_at < v_end group by w.lot_id),
  ids as (select id from fs union select id from ls union select id from sm union select id from s6 union select id from vw union select id from wt),
  seg as (
    select l.id, l.category, coalesce(btrim(l.kind), '') kind, market_key(l.make) make, market_key(l.model) model,
           market_age(l.year, v_day) age, coalesce(l.fuel_group, '') fuel, upper(coalesce(btrim(l.state), '')) state,
           case when l.seller_type = 'business' then 'business' else 'private' end seller,
           nullif(btrim(l.make), '') make_name, nullif(btrim(l.model), '') model_name
      from lots l join ids on ids.id = l.id
     where l.category is not null and l.fees->>'pay_mode' = 'direct' and l.price_type <> 'poa')
  select v_month, v_day, s.category, s.kind, s.make, s.model, s.age, s.fuel, s.state, s.seller,
         mode() within group (order by s.make_name), mode() within group (order by s.model_name),
         coalesce(sum(fs.u), 0), coalesce(sum(fs.u * fs.d), 0), coalesce(sum(fs.u) filter (where fs.p is not null), 0),
         coalesce(sum(fs.u * fs.p) filter (where fs.p is not null), 0), coalesce(sum(ls.u), 0),
         coalesce(sum(sm.u), 0), coalesce(sum(sm.d), 0), coalesce(sum(sm.p), 0),
         coalesce(sum(s6.u), 0), coalesce(sum(s6.d), 0), coalesce(sum(s6.p), 0), coalesce(sum(vw.n), 0), coalesce(sum(wt.n), 0)
    from seg s left join fs on fs.id = s.id left join ls on ls.id = s.id left join sm on sm.id = s.id left join s6 on s6.id = s.id
         left join vw on vw.id = s.id left join wt on wt.id = s.id
   group by s.category, s.kind, s.make, s.model, s.age, s.fuel, s.state, s.seller;
  get diagnostics n = row_count;
  delete from market_months where month < (v_month - make_interval(months => (v_lim->>'monthsKept')::int - 1))::date;
  get diagnostics np = row_count;
  return jsonb_build_object('day', v_day, 'month', v_month, 'rows', n, 'pruned', np);
end $$;

create or replace function public.insight_you(f jsonb, p_uid uuid, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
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
                       (p_day + 1)::timestamp at time zone 'Australia/Brisbane') s
      join lt on lt.id = s.lot_id)
  select jsonb_build_object('for_sale', live.u, 'online', case when live.u > 0 then round(live.d::numeric / live.u, 1) end,
    'sold', sold.u, 'days', case when sold.u > 0 then round(sold.d / sold.u, 1) end, 'price', case when sold.u > 0 then round(sold.p / sold.u) end)
    from live cross join sold
$$;

create or replace function public.dealer_stock_market(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with lim as (select (insight_limits()->>'least')::int n, (insight_limits()->>'supplyDays')::numeric sd),
  cur as (select date_trunc('month', max(day))::date as month from market_months),
  mine as (
    select l.id, l.category, coalesce(btrim(l.kind), '') kind, market_key(l.make) make, market_key(l.model) model, l.year,
           l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') open, l.status = 'live' and l.price_type <> 'poa' live, dealer_price_of(l) price,
           case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end units,
           coalesce(l.withdrawn_at, l.ends_at, l.updated_at) ended_at
      from lots l
     where l.seller_id = p_uid and (l.fees->>'pay_mode' = 'direct' or (l.fees is null and platform_mode())) and l.category is not null
       and not (l.status = 'cancelled' and (l.relisted_from is not null or l.starts_at is null))
       and (l.status in ('draft', 'scheduled', 'live', 'referred', 'offers')
            or coalesce(l.withdrawn_at, l.ends_at, l.updated_at) >= now() - interval '90 days')),
  keyed as (
    select m.*, case when m.open then (select month from cur) else date_trunc('month', m.ended_at at time zone 'Australia/Brisbane')::date end at_month
      from mine m),
  agg as (
    select r.month, max(r.day) as day, r.category, case when r.make <> '' then r.make else '' end mk, case when r.make <> '' then r.model else '' end md,
           case when r.make = '' then r.kind else '' end kd, r.age,
           sum(r.for_sale) fs, sum(r.priced) np, sum(r.price_sum) ps, sum(r.sold60) s6, sum(r.sold60_days) d6, sum(r.sold60_sum) p6
      from market_months r
     where r.month in (select at_month from keyed) and r.category in (select category from keyed)
     group by r.month, r.category, 4, 5, 6, r.age),
  own as (
    select k.*, a.month a_month, a.day a_day, a.fs, a.np, a.ps, a.s6, a.d6, a.p6,
           case when k.live then k.units else 0 end own_n, case when k.live and k.price is not null then k.units else 0 end own_p
      from keyed k join agg a on a.month = k.at_month and a.category = k.category
       and a.mk = case when k.make <> '' then k.make else '' end and a.md = case when k.make <> '' then k.model else '' end
       and a.kd = case when k.make = '' then k.kind else '' end and a.age = market_age(k.year, a.day))
  select coalesce(jsonb_object_agg(o.id::text, jsonb_build_object(
      'now', o.open, 'month', o.a_month, 'day', o.a_day,
      'similar', greatest(o.fs - o.own_n, 0),
      'asking', case when o.np - o.own_p >= lim.n then round((o.ps - o.own_p * coalesce(o.price, 0)) / (o.np - o.own_p)) end,
      'sold', o.s6,
      'days', case when o.s6 >= lim.n then round(o.d6 / o.s6, 1) end,
      'price', case when o.s6 >= lim.n then round(o.p6 / o.s6) end,
      'supply', case when o.s6 > 0 then round(o.fs / (o.s6 / lim.sd)) end)), '{}'::jsonb)
    from own o cross join lim
$$;

create or replace function public.dealer_stock(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_to date := (now() at time zone 'Australia/Brisbane')::date; v_from date; v_bench date;
  v_a timestamptz; v_b timestamptz; v_platform boolean := platform_mode(); v_market jsonb;
begin
  if p_days is null or p_days not in (7, 14, 30, 90) then raise exception 'dealer_days'; end if;
  v_from := v_to - (p_days - 1);
  v_a := v_from::timestamp at time zone 'Australia/Brisbane';
  v_b := (v_to + 1)::timestamp at time zone 'Australia/Brisbane';
  select max(day) into v_bench from market_benchmarks;
  v_market := dealer_stock_market(v_uid);
  return coalesce((select jsonb_agg(r.doc order by r.is_open desc, r.since_at desc, r.id desc) from (
    select l.id, l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') is_open, coalesce(l.published_at, l.created_at) since_at,
      jsonb_build_object(
        'id', l.id, 'stock_ref', l.stock_ref, 'title', l.title, 'category', l.category, 'make', l.make, 'model', l.model, 'year', l.year,
        'status', l.status, 'method', l.method, 'price_type', l.price_type, 'package', l.package, 'covered', l.dealer_tier is not null, 'tier', l.dealer_tier,
        'price', dealer_price_of(l), 'was_price', l.was_price, 'bid_count', l.bid_count, 'cover_path', l.cover_path,
        'published_at', l.published_at, 'ends_at', l.ends_at,
        'age', case when l.published_at is not null then v_to - (l.published_at at time zone 'Australia/Brisbane')::date end,
        'aged', case when l.status = 'live' and l.published_at is not null then
            case when v_to - (l.published_at at time zone 'Australia/Brisbane')::date >= 60 then 'aged'
                 when v_to - (l.published_at at time zone 'Australia/Brisbane')::date >= 45 then 'soon' end end,
        'views', (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id = l.id and d.day between v_from and v_to),
        'views_total', l.views,
        'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
        'emails', (select count(*) from lot_enquiries e where e.lot_id = l.id and e.created_at >= v_a and e.created_at < v_b),
        'chats', (select count(*) from chats ch where ch.lot_id = l.id and ch.started_at >= v_a and ch.started_at < v_b),
        'calls', (select count(*) from lot_calls c where c.lot_id = l.id and c.day between v_from and v_to),
        'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.created_at >= v_a and q.created_at < v_b),
        'bidders', (select count(distinct b.bidder_id) from bids b where b.lot_id = l.id and b.created_at >= v_a and b.created_at < v_b),
        'offers', (select count(*) from offers o where o.lot_id = l.id and o.created_at >= v_a and o.created_at < v_b),
        'photos', lot_media_count(l.id), 'words', dealer_words(l.take),
        'ended', case when l.status = 'cancelled' then seller_lot_ended(l.id) end,
        'rating', dealer_rating(l, v_bench),
        'market', v_market->(l.id::text)) doc
      from lots l
     where l.seller_id = v_uid and (l.fees->>'pay_mode' = 'direct' or (l.fees is null and v_platform))
       and not (l.status = 'cancelled' and (l.relisted_from is not null or l.starts_at is null))
       and (l.status in ('draft', 'scheduled', 'live', 'referred', 'offers')
            or coalesce(l.withdrawn_at, l.ends_at, l.updated_at) >= now() - interval '90 days')
     order by 2 desc, 3 desc, 1 desc limit 1000) r), '[]'::jsonb);
end $$;

create or replace function public.dealer_stock_csv(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rows jsonb := dealer_stock(p_days);
begin
  return jsonb_build_object(
    'name', 'tyrebiter-stock-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Listing', 'Stock number', 'Title', 'Status', 'How it''s sold', 'Price', 'Days listed', 'Views (last ' || p_days || ' days)',
      'Views (all time)', 'Watchers', 'Emails', 'Chats', 'Calls', 'Questions', 'Bidders', 'Offers', 'Photos and videos', 'Words in the description',
      'Covered by your dealer package', 'Against similar listings', 'Similar for sale', 'Their average asking price', 'Days supply',
      'Similar sold in (days, on average)'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        r->>'id', coalesce(r->>'stock_ref', ''), r->>'title',
        case r->>'status' when 'draft' then 'Draft' when 'scheduled' then 'Scheduled' when 'live' then 'Live'
          when 'referred' then 'Waiting on your decision' when 'offers' then 'Taking offers' when 'sold' then 'Sold'
          when 'passed' then 'Didn''t sell'
          else case r->>'ended' when 'sold' then 'Sold' when 'package' then 'Came down with your dealer package'
                                when 'staff' then 'Taken down by Tyrebiter' when 'taken' then 'Taken down' else 'Ended' end end,
        case when r->>'method' = 'classified' then case r->>'price_type' when 'poa' then 'Price on application' when 'plus_gst' then 'Asking price, shown plus GST' else 'Asking price' end else 'Auction' end,
        trim_scale((r->>'price')::numeric)::text, r->>'age', r->>'views', r->>'views_total', r->>'watchers', r->>'emails', r->>'chats', r->>'calls',
        r->>'questions', r->>'bidders', r->>'offers', r->>'photos', r->>'words',
        case when (r->>'covered')::boolean then 'Yes' else 'No' end,
        case r->'rating'->>'is' when 'above' then 'More views than similar listings' when 'about' then 'About the same views as similar listings'
          when 'below' then 'Fewer views than similar listings'
          else case r->'rating'->>'why' when 'new' then 'Too new to compare' when 'few' then 'Not enough similar listings to compare' end end,
        coalesce(r->'market'->>'similar', ''), coalesce(r->'market'->>'asking', ''),
        case when r->'market' is null or jsonb_typeof(r->'market') = 'null' then ''
             when r->'market'->>'supply' is null then case when (r->'market'->>'similar')::int > 0 then 'No sales in 60 days' else '' end
             else r->'market'->>'supply' end,
        coalesce(trim_scale((r->'market'->>'days')::numeric)::text, ''))
        order by e.ord) from jsonb_array_elements(v_rows) with ordinality e(r, ord)), '[]'::jsonb));
end $$;

create or replace function public.dealer_offers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  s stores%rowtype; p store_private%rowtype;
begin
  select * into s from stores where id = v_store;
  select * into p from store_private where store_id = v_store;
  return jsonb_build_object(
    'store', s.name, 'plan', coalesce(p.plan, 'store'), 'live', store_live(s), 'role', a->>'role',
    'can', coalesce(p.plan, 'store') = any (watch_offer_levels()) and store_live(s) and p.offers_stopped_at is null,
    -- stopped by our team (migration 105): when, and why (the business was told)
    'stopped', case when p.offers_stopped_at is not null then jsonb_build_object('at', p.offers_stopped_at, 'why', p.offers_stopped_why) end,
    'listings', (select coalesce(jsonb_agg(x order by x->>'title', (x->>'id')::bigint), '[]'::jsonb) from (
      select jsonb_build_object('id', l.id, 'title', l.title, 'asking_price', l.asking_price, 'price_type', l.price_type, 'state', l.state, 'stock_ref', l.stock_ref,
          'cover_path', l.cover_path,
          'watchers', cardinality(watch_offer_audience(l.id)),
          'running', (select jsonb_build_object('id', o.id, 'kind', o.kind, 'amount', o.amount, 'price', o.price, 'was', o.was, 'extra', o.extra,
                         'last_day', o.last_day, 'ends_at', o.ends_at, 'sent_to', o.sent_to)
                        from watch_offers o where o.lot_id = l.id and o.ends_at > now() order by o.sent_at desc limit 1),
          'next_at', (select max(o.sent_at) + interval '7 days' from watch_offers o where o.lot_id = l.id having max(o.sent_at) + interval '7 days' > now())) x
        from lots l where l.seller_id = v_owner and l.status = 'live' and l.method = 'classified') q),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'lot_id', o.lot_id, 'title', l.title, 'kind', o.kind, 'amount', o.amount,
          'price', o.price, 'was', o.was, 'extra', o.extra, 'last_day', o.last_day, 'ends_at', o.ends_at, 'state', o.state, 'sent_at', o.sent_at,
          'sent_to', o.sent_to,
          'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = o.sent_by),
          'status', case when o.ends_at > now() and l.status = 'live' then 'running'
                         when l.status = 'sold' or (l.status = 'cancelled' and lp.withdrawn_reason = 'Sold') then 'sold'
                         when l.status <> 'live' and coalesce(l.withdrawn_at, l.ends_at, now()) < o.ends_at then 'down'
                         else 'ended' end,
          'emails', (select count(*) from dealer_leads d where d.store_id = o.store_id and d.lot_id = o.lot_id
                      and d.created_at >= o.sent_at and d.created_at < least(o.ends_at, now())),
          'calls', (select count(*) from lot_calls c where c.lot_id = o.lot_id and c.created_at >= o.sent_at and c.created_at < least(o.ends_at, now())))
        order by o.sent_at desc), '[]'::jsonb)
      from watch_offers o join lots l on l.id = o.lot_id left join lot_private lp on lp.lot_id = l.id
     where o.store_id = v_store and o.sent_at > now() - interval '90 days'));
end $$;

create or replace function public.admin_listings(p_q text default '', p_status text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_q text := left(btrim(coalesce(p_q, '')), 100); v_status text := coalesce(p_status, ''); v_id bigint; v_like text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_q ~ '^#?[0-9]{1,15}$' then v_id := ltrim(v_q, '#')::bigint; end if;
  -- the words as typed: % and _ are themselves
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return jsonb_build_object('q', v_q, 'status', v_status, 'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
    select l.id, l.title, l.category, l.kind, l.status, l.state, l.suburb, l.method, l.asking_price, l.price_type, l.start_price, l.buy_now_price, l.current_bid, l.bid_count,
           l.has_reserve, l.reserve_met, l.ends_at, l.published_at, l.created_at, l.package, l.sold_price, l.withdrawn_at, l.seller_id, l.cover_path,
           (select n.name from member_names n where n.user_id = l.seller_id) seller_name,
           (select p.email from profiles p where p.id = l.seller_id) seller_email,
           (select count(*) from reports r where r.lot_id = l.id and r.status = 'open') reports_open
      from lots l
     where (v_status = '' or l.status = v_status)
       and (v_q = '' or l.id = v_id or l.title ilike v_like
            or l.seller_id in (select n.user_id from member_names n where n.name ilike v_like
                               union all select p.id from profiles p where p.email ilike v_like))
     order by l.created_at desc, l.id desc limit 200) x), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Two functions as the database has them (one reworded by migration 155, one renamed by 115), changed only here
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare d text; was text; w text[];
begin
  foreach w slice 1 in array array[
    -- a listing goes up without an asking price when its price is on application
    ['public.lot_publish_check()', '          if coalesce(new.asking_price, 0) < 1 then', '          if coalesce(new.asking_price, 0) < 1 and new.price_type <> ''poa'' then'],
    -- an offer on one is something extra: there's no price to take something off
    ['public.watch_offer_send_core(bigint, text, numeric, text, int, boolean)', 'l.method <> ''classified'' or l.asking_price is null then', 'l.method <> ''classified'' or (l.asking_price is null and l.price_type <> ''poa'') then'],
    ['public.watch_offer_send_core(bigint, text, numeric, text, int, boolean)', E'  if p_kind = ''discount'' then\n', E'  if p_kind = ''discount'' then\n    if l.price_type = ''poa'' then raise exception ''watch_offer_poa''; end if;\n']
  ] loop
    was := pg_get_functiondef(w[1]::regprocedure);
    if (length(was) - length(replace(was, w[2], ''))) / length(w[2]) <> 1 then raise exception '% doesn''t say "%" once', w[1], w[2]; end if;
    d := replace(was, w[2], w[3]);
    execute d;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what: the API's alone (the rest are sums and words)
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.seller_price_ways(uuid) from public, anon, authenticated;
grant execute on function public.seller_price_ways(uuid) to service_role;
revoke all on function public.lot_price_way_rules() from public, anon, authenticated;
