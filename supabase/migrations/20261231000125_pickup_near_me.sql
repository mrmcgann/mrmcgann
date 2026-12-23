-- Pick-up near me, the Trade Me way (Rory, 24 December 2026, "Okay next" after a listing's video: stage 5's next buyer
-- gap, the rest of the ecosystem plan's row 29; register section 73).
--
-- Trade Me's apps (never its website) have "Pickup near me" under Location: the phone's location, a distance (2 to 75 km,
-- 40 km the first time), and only listings with pick-up available. Trade Me says it doesn't track where you are or keep it,
-- and limits it to about a kilometre. Searching near a suburb or postcode is migration 123's; here:
--
--   1. place_nearest(): the suburb nearest a point, for the apps' Pick-up near me. The point is rounded to two decimal
--      places first (about a kilometre), and the suburb found is what's searched near, as if it had been typed: where the
--      phone was is never kept, and a search saved keeps only the suburb. Further than 500 km from any suburb (a phone
--      overseas) is nowhere: null.
--   2. pickup ("1": pick-up available, Trade Me's filter): listings whose seller allows pick-up (lots.pickup 'allowed' or
--      'must', never 'none'), in search_pred(), the alerts for saved searches and search_doc() (the search engine's
--      pickup_ok). The apps' Pick-up near me sets it with the place; Refine has it as a switch, on the website too.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The suburb nearest a point
-- ---------------------------------------------------------------------------------------------------------------------
-- how far a phone can be from a suburb and still be in Australia: the outback's suburbs are far apart, the sea isn't
create or replace function public.place_near_max() returns int
language sql immutable parallel safe as $$ select 500 $$;

-- a band of latitude first (an index finds it), then the nearest suburb's point, never a mail centre
create index if not exists places_lat on public.places (lat);

create or replace function public.place_nearest(p_lat numeric, p_lng numeric) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('name', p.name, 'state', p.state, 'postcode', p.postcode, 'label', p.name || ', ' || p.state || ' ' || p.postcode)
  from (select round(p_lat, 2) lat, round(p_lng, 2) lng where p_lat between -90 and 90 and p_lng between -180 and 180) o
  cross join lateral (
    select x.name, x.state, x.postcode, earth_km(x.lat, x.lng, o.lat, o.lng) km
    from places x
    where not x.po and x.lat between o.lat - place_near_max() / 111.0 and o.lat + place_near_max() / 111.0
    order by km, x.id
    limit 1) p
  where p.km <= place_near_max()
$$;

grant execute on function public.place_near_max() to anon, authenticated, service_role;
grant execute on function public.place_nearest(numeric, numeric) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Pick-up available: migration 123's search_pred(), queue_search_alerts() and search_doc(), each with it added
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.search_pred(f jsonb, part text) returns text
language plpgsql immutable set search_path = public as $$
declare w text[] := '{}'; p text := search_price(f); n int;
begin
  case part
  when 'view' then
    return case coalesce(nullif(f->>'view', ''), 'live')
      when 'offers' then $s$l.status = 'offers'$s$
      when 'closed' then $s$(l.status in ('sold','passed','offers','referred') and l.ends_at > now() - interval '60 days')$s$
      else $s$l.status = 'live'$s$ end;
  when 'cat' then
    if f->>'cat' = 'cheap' then w := array_append(w, (p || ' < 5000')::text);
    elsif coalesce(f->>'cat', '') <> '' then w := array_append(w, $s$l.category = ($1->>'cat')$s$::text); end if;
    if coalesce(f->>'type', '') <> '' then w := array_append(w, $s$l.kind = ($1->>'type')$s$::text); end if;
  when 'make' then
    if coalesce(trim(f->>'make'), '') <> '' then w := array_append(w, $s$lower(l.make) = lower(trim($1->>'make'))$s$::text); end if;
    if coalesce(trim(f->>'model'), '') <> '' then
      w := array_append(w, $s$lower(l.model) like (replace(replace(replace(lower(trim($1->>'model')), '\', ''), '%', ''), '_', '') || '%')$s$::text);
    end if;
  when 'state' then
    if coalesce(f->>'state', '') <> '' then w := array_append(w, $s$l.state = upper($1->>'state')$s$::text); end if;
    -- within a distance of a suburb or postcode (migration 123): a box of latitude first (an index finds it), then the
    -- distance itself; a place there isn't (_o null) keeps nothing
    if coalesce(f->>'near', '') <> '' then
      w := array_append(w, $s$(l.lat between (($1->'_o'->>0)::numeric - ($1->'_o'->>2)::numeric / 111.0) and (($1->'_o'->>0)::numeric + ($1->'_o'->>2)::numeric / 111.0)
        and earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric) <= ($1->'_o'->>2)::numeric)$s$::text);
    end if;
  when 'fuel' then if coalesce(f->>'fuel', '') <> '' then w := array_append(w, $s$l.fuel_group = lower($1->>'fuel')$s$::text); end if;
  when 'trans' then if coalesce(f->>'trans', '') <> '' then w := array_append(w, $s$l.trans_group = lower($1->>'trans')$s$::text); end if;
  when 'drive' then if coalesce(f->>'drive', '') <> '' then w := array_append(w, $s$l.drive = upper($1->>'drive')$s$::text); end if;
  when 'rest' then
    if f ? '_lot' then w := array_append(w, $s$l.id = ($1->>'_lot')::bigint$s$::text); end if;
    n := coalesce(jsonb_array_length(case when jsonb_typeof(f->'_w') = 'array' then f->'_w' end), 0);
    for i in 0 .. least(n, 6) - 1 loop
      w := array_append(w, format($s$l.search like ('%%' || ($1->'_w'->>%s) || '%%')$s$, i)::text);
    end loop;
    if f_num(f->>'min') is not null then w := array_append(w, (p || $s$ >= f_num($1->>'min')$s$)::text); end if;
    if f_num(f->>'max') is not null then w := array_append(w, (p || $s$ <= f_num($1->>'max')$s$)::text); end if;
    if f_num(f->>'ymin') is not null then w := array_append(w, $s$l.year >= f_num($1->>'ymin')$s$::text); end if;
    if f_num(f->>'ymax') is not null then w := array_append(w, $s$l.year <= f_num($1->>'ymax')$s$::text); end if;
    if f_num(f->>'km') is not null then w := array_append(w, $s$l.odometer <= f_num($1->>'km')$s$::text); end if;
    if f_num(f->>'hrs') is not null then w := array_append(w, $s$l.hours <= f_num($1->>'hrs')$s$::text); end if;
    if f_num(f->>'ccmin') is not null then w := array_append(w, $s$l.engine_cc >= f_num($1->>'ccmin')$s$::text); end if;
    if f_num(f->>'ccmax') is not null then w := array_append(w, $s$l.engine_cc <= f_num($1->>'ccmax')$s$::text); end if;
    if f_num(f->>'berths') is not null then w := array_append(w, $s$l.berths >= f_num($1->>'berths')$s$::text); end if;
    if f_num(f->>'lenmin') is not null then w := array_append(w, $s$l.length_m >= f_num($1->>'lenmin')$s$::text); end if;
    if f_num(f->>'lenmax') is not null then w := array_append(w, $s$l.length_m <= f_num($1->>'lenmax')$s$::text); end if;
    if f_num(f->>'sale') is not null then w := array_append(w, $s$l.sale_id = f_num($1->>'sale')$s$::text); end if;
    if upper(f->>'lic') in ('C','LR','MR','HR','HC','MC') then
      w := array_append(w, $s$array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class) <= array_position(array['C','LR','MR','HR','HC','MC'], upper($1->>'lic'))$s$::text);
    end if;
    if f->>'lams' = '1' then w := array_append(w, 'l.lams'::text); end if;
    if f->>'nores' = '1' then w := array_append(w, '(not l.has_reserve or l.reserve_met)'::text); end if;
    if f->>'buynow' = '1' then w := array_append(w, '(l.buy_now_price is not null and l.current_bid < l.buy_now_price)'::text); end if;
    if f->>'free' = '1' then w := array_append(w, 'l.ship_free'::text); end if;
    -- can be picked up (migration 125: Pick-up near me): Trade Me's filter shows only listings with pick-up available
    if f->>'pickup' = '1' then w := array_append(w, $s$l.pickup <> 'none'$s$::text); end if;
    if f->>'rego' in ('registered','unregistered') then w := array_append(w, $s$l.registration = ($1->>'rego')$s$::text); end if;
    if f->>'runs' = 'drives' then w := array_append(w, $s$l.runs = 'drives'$s$::text); end if;
    if f->>'inspected' = '1' then w := array_append(w, 'l.inspected_at is not null'::text); end if;
    if f->>'wo' = 'clear' then w := array_append(w, $s$l.write_off_status = 'none'$s$::text); end if;
    if f->>'wo' = 'writeoff' then w := array_append(w, $s$l.write_off_status in ('repairable','inspected','statutory')$s$::text); end if;
    if f->>'how' = 'timed' then w := array_append(w, $s$(l.method = 'auction' and l.live_state is null)$s$::text); end if;
    if f->>'how' = 'live' then w := array_append(w, 'l.live_state is not null'::text); end if;
    if f->>'how' = 'tender' then w := array_append(w, $s$l.method = 'tender'$s$::text); end if;
    if f->>'how' = 'auction' then w := array_append(w, $s$l.method = 'auction'$s$::text); end if;
    if f->>'how' = 'classified' then w := array_append(w, $s$l.method = 'classified'$s$::text); end if;
    if f->>'seller' in ('private','business') then w := array_append(w, $s$l.seller_type = ($1->>'seller')$s$::text); end if;
    if upper(f->>'grade') in ('A','B','C','D','E') then w := array_append(w, $s$l.visual_grade <= upper($1->>'grade')$s$::text); end if;
    if f->>'ending' = '1h' then w := array_append(w, $s$l.ends_at <= now() + interval '1 hour'$s$::text); end if;
    if f->>'ending' = 'today' then w := array_append(w, $s$l.ends_at <= now() + interval '24 hours'$s$::text); end if;
    if f->>'ending' = '3d' then w := array_append(w, $s$l.ends_at <= now() + interval '3 days'$s$::text); end if;
  else return null;
  end case;
  return case when cardinality(w) = 0 then null else '(' || array_to_string(w, ' and ') || ')' end;
end $$;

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
      string_agg(l.title || ' · ' || case when l.method = 'tender' then 'tender' else '$' || to_char(greatest(l.current_bid, l.start_price), 'FM999,999,990') end,
        E'\n' order by l.ends_at) items
    from saved_searches s left join nearby nb on nb.id = s.id join fresh l on l.published_at > coalesce(s.last_notified_at, s.created_at)
      and (nb.id is null or (l.lat is not null and earth_km(l.lat, l.lng, nb.o[1], nb.o[2]) <= nb.km))
      and (s.f_cat is null or s.f_cat = l.category or (s.f_cat = 'cheap' and greatest(l.current_bid, l.start_price) < 5000))
      and (s.f_type is null or s.f_type = l.kind)
      and (s.f_state is null or s.f_state = l.state)
      and (s.f_make is null or lower(l.make) = s.f_make)
      and (s.f_model is null or lower(l.model) like s.f_model || '%')
      and (s.f_min is null or greatest(l.current_bid, l.start_price) >= s.f_min)
      and (s.f_max is null or greatest(l.current_bid, l.start_price) <= s.f_max)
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
revoke execute on function public.queue_search_alerts() from public, anon, authenticated;
grant execute on function public.queue_search_alerts() to service_role;

create or replace function public.search_doc(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', l.id, 'status', l.status, 'category', l.category, 'kind', l.kind,
    'make', l.make, 'make_lc', lower(l.make), 'model_lc', lower(l.model),
    'make_model', case when l.make is not null and l.model is not null then l.make || '|' || l.model end,
    'state', l.state, 'fuel_group', l.fuel_group, 'trans_group', l.trans_group, 'drive', l.drive, 'search', l.search,
    'price_live', greatest(l.current_bid, l.start_price),
    'price_shown', coalesce(l.sold_price, greatest(l.current_bid, l.start_price)),
    'year', l.year, 'odometer', l.odometer, 'hours', l.hours, 'usage', coalesce(l.odometer, l.hours),
    'engine_cc', l.engine_cc, 'berths', l.berths, 'length_m', l.length_m, 'sale_id', l.sale_id,
    'licence_rank', array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class),
    'lams', l.lams, 'has_reserve', l.has_reserve, 'reserve_met', l.reserve_met,
    'buy_now_price', l.buy_now_price, 'buy_now_open', (l.buy_now_price is not null and l.current_bid < l.buy_now_price),
    'registration', l.registration, 'runs', l.runs, 'inspected', l.inspected_at is not null,
    'write_off_status', l.write_off_status, 'method', l.method, 'live_state', l.live_state,
    'seller_type', l.seller_type, 'visual_grade', l.visual_grade, 'ship_free', l.ship_free, 'pickup_ok', l.pickup <> 'none',
    'ends_at', l.ends_at, 'published_at', l.published_at, 'promo_rank', l.promo_rank, 'bid_count', l.bid_count,
    'location', case when l.lat is not null and l.lng is not null then jsonb_build_object('lat', l.lat, 'lon', l.lng) end))
$$;
