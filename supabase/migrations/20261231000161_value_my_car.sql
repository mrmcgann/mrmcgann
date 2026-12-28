-- =====================================================================================================================
-- Value my car (migration 161; register section 115)
--
-- The reference site's page asks for a car's number plate and kilometres and gives the lowest, middle and highest prices of
-- cars like it, whether you're selling or buying. Ours does it for cars, motorbikes, trucks, caravans and boats:
--   * by make, model, year and kilometres, from what's sold on Tyrebiter in the last 12 months. price_guide() (migration
--     143, the guide in Start a listing) is the one place a price is worked out, so the two always say the same. It now
--     leaves out anything recorded as written off, and once enough have sold (value_steps, worked out each night) it moves
--     each sale to the year and kilometres asked about before it takes the middle of them. car_value() asks it for only
--     those within 4 years: a price is never given from fewer than 5, nor from any year at all.
--   * by number plate, a valuer the API asks (IVehicleValuer) says what it is and what it's worth. Each one costs us, so
--     it's off until our team types what one costs and the most to spend in a month; only for a member who's
--     authenticated, a few each in 30 days; and never asked twice about the same plate in 30 days.
-- It's in the menus once it can price enough models to be any use (or a valuer's connected), or when our team says so.
-- =====================================================================================================================

insert into public.settings (key, value) values ('car_value', '{"on": true, "plates": true, "show": false}'::jsonb) on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What a year and 10,000 km have been worth
-- ---------------------------------------------------------------------------------------------------------------------

-- VALUE_LIMITS in src/lib/carValue.ts. What a year and the kilometres are worth needs 60 sales across 12 models that have
-- each sold 3 times (sales, models, perModel); it's in the menus from 20 models it can price (shown); a member values 3
-- number plates in 30 days (plates, plateDays), and one asked about within those days with about the same kilometres
-- (plateKm) is said again; what was asked is kept 2 years without the plate or who asked (keepDays).
create or replace function public.value_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"sales": 60, "models": 12, "perModel": 3, "shown": 20, "plates": 3, "plateDays": 30, "plateKm": 5000, "keepDays": 730, "waitSeconds": 15}'::jsonb
$$;
-- VALUE_CATEGORIES: those with a make, model and year that say most of what one's worth
create or replace function public.value_categories() returns text[] language sql immutable set search_path = public as $$
  select array['cars', 'motorbikes', 'trucks', 'caravans', 'boats']
$$;

-- What our own sales say a year newer and 10,000 km more have been worth in each category, as logarithms (0.1 is about 10%
-- more), found between ones of the same make and model. year_step and km_step go together, for when both sides give their
-- kilometres; year_alone is a year on its own.
create table if not exists public.value_steps (
  category text primary key,
  year_step float8, km_step float8, year_alone float8,
  sales int not null, models int not null, day date not null,
  constraint value_steps_both check ((year_step is null) = (km_step is null)),
  constraint value_steps_some check (year_step is not null or year_alone is not null)
);
comment on table public.value_steps is 'What a year and 10,000 km have been worth, from our own sales, worked out each night (migration 161). Server only';
alter table public.value_steps enable row level security;
revoke all on public.value_steps from anon, authenticated;
grant select, insert, update, delete on public.value_steps to service_role;

-- A sale's price moved to another year and kilometres; the price as it is without the sums, or without its year. Never to
-- more than twice or less than half: past that, it isn't like it.
create or replace function public.value_moved(p_price numeric, p_from_year int, p_from_km int, p_year int, p_km int, s public.value_steps) returns numeric
language sql immutable set search_path = public as $$
  select case
    when p_year is null or p_from_year is null then p_price
    when s.year_step is not null and p_km is not null and p_from_km is not null
      then p_price * exp(greatest(-0.693, least(0.693, s.year_step * (p_year - p_from_year) + s.km_step * (p_km - p_from_km) / 10000.0)))::numeric
    when s.year_alone is not null then p_price * exp(greatest(-0.693, least(0.693, s.year_alone * (p_year - p_from_year))))::numeric
    else p_price end
$$;

-- Worked out each night (the API's clock): for each category, how a price moves with the year and the kilometres between
-- sales of the same make and model in the last 12 months. A least-squares fit about each model's own middle, leaving out
-- anything recorded as written off and a price many times its model's (a wreck, or a slip of the keyboard). Sums that come
-- out the wrong way round, or too steep to be true, aren't used; nor are the two together where they can't be told apart
-- (every newer one driven less by as much). And how many models it can price, for the menus.
create or replace function public.value_steps_fill(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_lim jsonb := value_limits(); v_each int := (v_lim->>'perModel')::int; v_sales int := (v_lim->>'sales')::int; v_least int := (v_lim->>'models')::int;
  v_from timestamptz := p_now - make_interval(days => (price_guide_limits()->>'days')::int); v jsonb;
begin
  with s as (
    select l.category as cat, market_key(l.make) as mk, market_key(l.model) as md, l.year::float8 as y, l.odometer::float8 / 10000 as k, ln(m.price::float8) as p
      from market_sold(v_from, p_now) m join lots l on l.id = m.lot_id
     where l.category = any (value_categories()) and l.year is not null and m.price >= 100 and market_key(l.make) <> '' and market_key(l.model) <> ''
       and coalesce(l.write_off_status, 'unknown') not in ('repairable', 'inspected', 'statutory')
  ), g as (select cat, mk, md, percentile_cont(0.5) within group (order by p) as mid from s group by 1, 2, 3
  ), c as (select s.* from s join g using (cat, mk, md) where abs(s.p - g.mid) < 2
  ), one as (select cat, count(*) as n, count(distinct (mk, md)) as models, sum(dy * dy) as yy, sum(dy * dp) as yp from (
       select cat, mk, md, y - avg(y) over w as dy, p - avg(p) over w as dp, count(*) over w as each from c window w as (partition by cat, mk, md)) x where each >= v_each group by cat
  ), two as (select cat, count(*) as n, count(distinct (mk, md)) as models, sum(dy * dy) as yy, sum(dk * dk) as kk, sum(dy * dk) as yk, sum(dy * dp) as yp, sum(dk * dp) as kp from (
       select cat, mk, md, y - avg(y) over w as dy, k - avg(k) over w as dk, p - avg(p) over w as dp, count(*) over w as each from c where k is not null
       window w as (partition by cat, mk, md)) x where each >= v_each group by cat
  ), fit as (select one.cat, one.n, one.models,
       case when one.n >= v_sales and one.models >= v_least then one.yp / nullif(one.yy, 0) end as alone,
       case when two.n >= v_sales and two.models >= v_least then (two.yp * two.kk - two.kp * two.yk) / t.apart end as ys,
       case when two.n >= v_sales and two.models >= v_least then (two.kp * two.yy - two.yp * two.yk) / t.apart end as ks
     from one left join two using (cat) left join lateral (select case when two.yy * two.kk - two.yk * two.yk > 0.1 * two.yy * two.kk then two.yy * two.kk - two.yk * two.yk end as apart) t on true
  ), use as (select cat, n, models, case when alone between 0 and 0.35 then alone end as alone,
       case when ys between 0 and 0.35 and ks between -0.1 and 0 then ys end as ys, case when ys between 0 and 0.35 and ks between -0.1 and 0 then ks end as ks from fit
  ), gone as (delete from value_steps t where not exists (select 1 from use where use.cat = t.category and coalesce(use.alone, use.ys) is not null) returning 1
  ), put as (insert into value_steps (category, year_step, km_step, year_alone, sales, models, day)
       select cat, ys, ks, alone, n, models, (p_now at time zone 'Australia/Brisbane')::date from use where coalesce(alone, ys) is not null
       on conflict (category) do update set year_step = excluded.year_step, km_step = excluded.km_step, year_alone = excluded.year_alone, sales = excluded.sales, models = excluded.models, day = excluded.day
       returning 1)
  select jsonb_build_object('models', (select count(*) from (select 1 from c group by cat, mk, md having count(*) >= (price_guide_limits()->>'least')::int) x),
      'sales', (select count(*) from c), 'steps', (select count(*) from put)) into v;
  insert into health_marks (key, at, value) values ('car_value', now(), v) on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The price guide, moved to the year and kilometres asked about (migration 143's, with only what's new)
-- ---------------------------------------------------------------------------------------------------------------------

-- Whether a listing is like the one asked about
create or replace function public.price_guide_match(l public.lots, p_how text, p_kind text, p_make text, p_model text,
  p_year int, p_km int, p_words text[]) returns boolean language sql stable set search_path = public as $$
  select case
    when p_how in ('words_make', 'words') then
      (p_kind is null or l.kind = p_kind)
      and (p_how = 'words' or market_key(l.make) = p_make)
      and (select count(*) from unnest(price_guide_words(l.title)) w where w = any(p_words)) >= least(2, cardinality(p_words))
    else
      market_key(l.make) = p_make and market_key(l.model) = p_model
      -- one recorded as written off sells for less: never like one that isn't (migration 161)
      and (l.category = 'wrecked-cars' or coalesce(l.write_off_status, 'unknown') not in ('repairable', 'inspected', 'statutory'))
      and (p_how = 'any' or p_year is null or (l.year is not null and abs(l.year - p_year)
        <= (price_guide_limits()->>(case when p_how = 'near' then 'yearsNear' else 'yearsWide' end))::int))
      and (p_how <> 'near' or p_km is null or l.odometer is null
        or abs(l.odometer - p_km) <= greatest(p_km, 1) * (price_guide_limits()->>'kmShare')::numeric)
  end
$$;

-- The guide: with 'worth' (car_value()'s), only those within 4 years, never any year. 'found' is how many it found the way
-- it says (so fewer than 5 can be said without a price), and 'moved' whether each price was moved to the year asked about
-- ('year'), or to its year and kilometres ('both').
create or replace function public.price_guide(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
begin
  if not platform_mode() then return null; end if;
  if v_cat is null or not (v_cat = any(selling_categories())) then return jsonb_build_object('why', 'category'); end if;
  v_parts := v_cat = any(parts_categories());
  if v_parts then
    v_words := price_guide_words(p->>'title');
    if cardinality(v_words) = 0 then return jsonb_build_object('why', 'details', 'parts', true); end if;
    v_tiers := case when v_make is null then array['words'] else array['words_make', 'words'] end;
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

  -- similar auctions that closed: how many sold, and what those that sold started at
  select count(*)::int, (count(*) filter (where l.status = 'sold'))::int,
         percentile_cont(0.5) within group (order by l.start_price) filter (where l.status = 'sold')
    into a_closed, a_sold, a_start
    from lots l
   where l.category = v_cat and l.method = 'auction' and l.status in ('sold', 'passed') and l.fees->>'pay_mode' = 'direct'
     and l.published_at is not null and l.ends_at >= v_from and l.ends_at <= now()
     and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words);

  -- what similar listings are for sale for now: an asking price, or a Buy Now price (never this one)
  select count(*)::int, percentile_cont(array[0.25, 0.75]) within group (order by x.price)
    into f_n, f_q
    from (select (case when l.method = 'classified' then l.asking_price else l.buy_now_price end)::numeric price
            from lots l
           where l.category = v_cat and l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.id is distinct from v_id
             and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words)) x
   where x.price > 0;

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
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What one's worth, by its make, model, year and kilometres
-- ---------------------------------------------------------------------------------------------------------------------

-- The API's, for anyone: { cat, make, model, year, km } (kilometres if they're known) to the price guide's answer for only
-- those within 4 years; why there's none ('category', 'details'); null while the page is off.
create or replace function public.car_value(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (car_value_state()->>'on')::boolean then return null; end if;
  if not (coalesce(p->>'cat', '') = any (value_categories())) then return jsonb_build_object('why', 'category'); end if;
  if market_key(p->>'make') = '' or market_key(p->>'model') = '' or btrim(coalesce(p->>'year', '')) !~ '^\d{4}$' then return jsonb_build_object('why', 'details'); end if;
  return price_guide(jsonb_build_object('category', p->>'cat', 'make', p->>'make', 'model', p->>'model', 'year', p->>'year', 'odometer', p->>'km', 'worth', true)) - 'words' - 'parts';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. By number plate, from an outside valuer: each one costs us
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.plate_values (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,             -- who asked, for 30 days
  plate text, plate_state text check (plate_state in ('QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT')), km int check (km between 0 and 5000000),
  status text not null default 'asking' check (status in ('asking', 'ready', 'unknown', 'failed')),
  supplier text, reference text, problem text,
  content jsonb,                                                               -- what it is and what it's worth: { make, model, year, variant, low, mid, high }
  cost numeric(8,4) not null default 0,                                        -- what it cost us, before GST
  asked_at timestamptz not null default now(), answered_at timestamptz,
  constraint plate_values_ready check ((status = 'ready') = (content is not null) and (status = 'asking') = (answered_at is null))
);
comment on table public.plate_values is 'A number plate valued by an outside valuer, and what it cost us (migration 161). Server only; the plate and who asked go after 30 days';
create index if not exists plate_values_plate on public.plate_values (plate, plate_state, answered_at desc) where status = 'ready';
create index if not exists plate_values_user on public.plate_values (user_id, asked_at desc) where user_id is not null;
create index if not exists plate_values_asked on public.plate_values (asked_at);
alter table public.plate_values enable row level security;
revoke all on public.plate_values from anon, authenticated;
grant select, insert, update, delete on public.plate_values to service_role;

-- What they've cost this month (Brisbane's), before GST
create or replace function public.plate_values_spent() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(cost), 0) from plate_values where asked_at >= (date_trunc('month', now() at time zone 'Australia/Brisbane') at time zone 'Australia/Brisbane')
$$;
-- Why plates can't be valued: the page is off, no valuer's connected, our team turned them off or hasn't typed what one
-- costs or the most to spend in a month, or this month's is spent. Null when they can.
create or replace function public.plate_values_why_off() returns text
language sql stable security definer set search_path = public as $$
  select case
    when not platform_mode() or not coalesce((s.v->>'on')::boolean, true) then 'page'
    when not coalesce((select (value->>'ready')::boolean from health_marks where key = 'car_valuer'), false) then 'supplier'
    when not coalesce((s.v->>'plates')::boolean, true) then 'team'
    when s.c->>'value' is null then 'costs'
    when s.c->>'value_month' is null then 'budget'
    when plate_values_spent() + (s.c->>'value')::numeric > (s.c->>'value_month')::numeric then 'spent' end
    from (select coalesce((select value from settings where key = 'car_value'), '{}'::jsonb) as v, coalesce((select value from settings where key = 'vehicle_costs'), '{}'::jsonb) as c) s
$$;

-- Whether the page is on, by number plate too, and in the menus: once it can price 20 models (as the night before found),
-- or a plate can be valued (a month whose money's spent doesn't take it out again), or our team says so.
create or replace function public.car_value_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', x.yes, 'plates', x.yes and x.off is null, 'shown', x.yes and (x.show or coalesce(x.off, 'spent') = 'spent' or x.models >= (value_limits()->>'shown')::int), 'models', x.models)
    from (select platform_mode() and coalesce((s.v->>'on')::boolean, true) as yes, coalesce((s.v->>'show')::boolean, false) as show, plate_values_why_off() as off,
                 coalesce((select (value->>'models')::int from health_marks where key = 'car_value'), 0) as models
            from (select coalesce((select value from settings where key = 'car_value'), '{}'::jsonb) as v) s) x
$$;

create or replace function public.plate_value_doc(v public.plate_values) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', v.id, 'status', v.status, 'at', v.answered_at, 'km', v.km) || case when v.status = 'ready' then v.content else '{}'::jsonb end
$$;

-- A plate about to be valued (the API's, for a member): what was said of it in the last 30 days with about the same
-- kilometres, at no cost; else one of the member's few, and the month's money, taken one at a time so neither is ever
-- gone over. The API asks the valuer about what this answers, then plate_value_record() keeps what it said.
create or replace function public.plate_value_start(p_user uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_lim jsonb := value_limits(); v_since timestamptz := now() - make_interval(days => (v_lim->>'plateDays')::int); v_why text; v plate_values%rowtype; pr profiles%rowtype; v_n int; v_first timestamptz;
  v_plate text := upper(regexp_replace(coalesce(p->>'plate', ''), '[^A-Za-z0-9]', '', 'g')); v_state text := upper(btrim(coalesce(p->>'state', '')));
  v_kmt text := regexp_replace(coalesce(p->>'km', ''), '[^0-9]', '', 'g'); v_km int := case when v_kmt ~ '^\d{1,6}$' then v_kmt::int end;
begin
  select * into pr from profiles where id = p_user;
  if not found or pr.deleted_at is not null then raise exception 'not_signed_in'; end if;
  if pr.suspended then raise exception 'account_suspended'; end if;
  if char_length(v_plate) not between 1 and 9 then raise exception 'car_value:check the number plate: it''s up to 9 letters and numbers'; end if;
  if not (v_state = any (array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'])) then raise exception 'car_value:choose the state it''s registered in'; end if;
  if v_kmt <> '' and v_km is null then raise exception 'car_value:check the kilometres'; end if;
  v_why := plate_values_why_off();
  if v_why is not null and v_why <> 'spent' then raise exception 'car_value:valuing by number plate isn''t available right now. Use its make and model instead'; end if;
  if pr.authenticated_at is null then raise exception 'not_authenticated'; end if;

  perform pg_advisory_xact_lock(hashtext('plate_values'));
  select * into v from plate_values where plate = v_plate and plate_state = v_state and status = 'ready' and answered_at > v_since
     and (km is not distinct from v_km or abs(km - v_km) <= (v_lim->>'plateKm')::int) order by answered_at desc limit 1;
  if found then return plate_value_doc(v) || jsonb_build_object('again', true); end if;

  if plate_values_why_off() is not null then raise exception 'car_value:valuing by number plate is back at the start of next month. Use its make and model instead'; end if;
  select count(*), min(asked_at) into v_n, v_first from plate_values where user_id = p_user and asked_at > v_since and status <> 'failed';
  if v_n >= (v_lim->>'plates')::int then
    raise exception 'car_value:you can value % number plates in % days. Use its make and model instead, or try again from %', v_lim->>'plates', v_lim->>'plateDays',
      to_char((v_first + make_interval(days => (v_lim->>'plateDays')::int)) at time zone 'Australia/Brisbane', 'FMDD FMMonth');
  end if;
  insert into plate_values (user_id, plate, plate_state, km, cost)
  values (p_user, v_plate, v_state, v_km, (select (value->>'value')::numeric from settings where key = 'vehicle_costs')) returning * into v;
  return jsonb_build_object('id', v.id, 'plate', v.plate, 'state', v.plate_state, 'km', v.km);
end $$;

-- What the valuer said (the API's): { supplier, reference, content: { make, model, year, variant, low, mid, high } }, { unknown: true }
-- when it doesn't know the plate, or { problem }. One that failed cost nothing and isn't one of the member's few.
create or replace function public.plate_value_record(p_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v plate_values%rowtype; c jsonb := case when jsonb_typeof(p->'content') = 'object' then p->'content' end; v_low numeric; v_mid numeric; v_high numeric; v_status text;
begin
  select * into v from plate_values where id = p_id for update;
  if not found or v.status <> 'asking' then return null; end if;
  if c is not null then
    v_low := (c->>'low')::numeric; v_mid := (c->>'mid')::numeric; v_high := (c->>'high')::numeric;
    if not coalesce(v_low > 0 and v_low <= v_mid and v_mid <= v_high and nullif(btrim(c->>'make'), '') is not null and nullif(btrim(c->>'model'), '') is not null, false) then c := null; end if;
  end if;
  v_status := case when c is not null then 'ready' when coalesce((p->>'unknown')::boolean, false) then 'unknown' else 'failed' end;
  update plate_values set status = v_status, answered_at = now(), supplier = nullif(left(p->>'supplier', 60), ''), reference = nullif(left(p->>'reference', 120), ''),
      problem = case v_status when 'failed' then coalesce(nullif(left(p->>'problem', 300), ''), 'It didn''t say what it''s worth') end, cost = case when v_status = 'failed' then 0 else cost end,
      content = case when v_status = 'ready' then jsonb_build_object('make', left(btrim(c->>'make'), 60), 'model', left(btrim(c->>'model'), 60), 'variant', nullif(left(btrim(coalesce(c->>'variant', '')), 80), ''),
        'year', case when c->>'year' ~ '^\d{4}$' then (c->>'year')::int end, 'low', price_guide_round(v_low), 'mid', price_guide_round(v_mid), 'high', price_guide_round(v_high)) end
   where id = p_id returning * into v;
  return plate_value_doc(v);
end $$;

-- The API's clock says whether a valuer's connected, and Site health and our team read how it's going
create or replace function public.car_valuer_mark(p_ready boolean, p_supplier text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  v := jsonb_build_object('ready', coalesce(p_ready, false), 'supplier', p_supplier,
    'done', (select count(*) from plate_values where status in ('ready', 'unknown') and answered_at > now() - interval '24 hours'),
    'failed', (select count(*) from plate_values where status = 'failed' and answered_at > now() - interval '24 hours'),
    'problem', (select problem from plate_values where status = 'failed' and answered_at > now() - interval '24 hours' order by answered_at desc limit 1));
  insert into health_marks (key, at, value) values ('car_valuer', now(), v) on conflict (key) do update set at = excluded.at, value = excluded.value;
  v := v || jsonb_build_object('why_off', plate_values_why_off(), 'spent', plate_values_spent());
  update health_marks set value = v where key = 'car_valuer';
  return v;
end $$;

-- Each day: one nobody came back about is let go (it may have cost us, so its cost stays); the plate, who asked and what was
-- said go after 30 days; and the record of what it cost after 2 years.
create or replace function public.plate_values_prune() returns int
language plpgsql security definer set search_path = public as $$
declare v_lim jsonb := value_limits(); n int;
begin
  update plate_values set status = 'failed', answered_at = now(), problem = 'No answer' where status = 'asking' and asked_at < now() - interval '1 day';
  update plate_values set user_id = null, plate = null, plate_state = null, km = null, reference = null, problem = null, content = case when status = 'ready' then '{}'::jsonb end
   where asked_at < now() - make_interval(days => (v_lim->>'plateDays')::int) and (plate is not null or user_id is not null);
  get diagnostics n = row_count;
  delete from plate_values where asked_at < now() - make_interval(days => (v_lim->>'keepDays')::int);
  return n;
end $$;
-- An account that's deleted: who asked goes straight away
create or replace function public.plate_values_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update plate_values set user_id = null where user_id = new.id;
  return null;
end $$;
drop trigger if exists zz_profile_plate_values_forget on public.profiles;
create trigger zz_profile_plate_values_forget after update of deleted_at on public.profiles for each row when (new.deleted_at is not null and old.deleted_at is null) execute function plate_values_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Our team's page: Admin → Vehicle checks (migration 160's, with Value my car)
-- ---------------------------------------------------------------------------------------------------------------------


create or replace function public.admin_vehicle_checks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_costs jsonb := coalesce((select value from settings where key = 'vehicle_costs'), '{}'::jsonb); v_r numeric := (v_costs->>'records')::numeric; v_o numeric := (v_costs->>'owing')::numeric; v_p numeric := (v_costs->>'report')::numeric;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'checks', jsonb_build_object('on', background_state()->'on', 'owing', background_state()->'owing', 'wanted', coalesce((select (value->>'on')::boolean from settings where key = 'background'), true),
      'off', background_why_off(), 'mark', (select value || jsonb_build_object('at', at) from health_marks where key = 'background')),
    'reports', jsonb_build_object('on', reports_state()->'on', 'wanted', coalesce((select (value->>'on')::boolean from settings where key = 'vehicle_reports'), true),
      'off', reports_why_off(), 'mark', (select value || jsonb_build_object('at', at) from health_marks where key = 'vehicle_reports')),
    -- Value my car (migration 161): the page and its place in the menus, and valuing by number plate
    'value', car_value_state() || jsonb_build_object('wanted', coalesce((select (value->>'on')::boolean from settings where key = 'car_value'), true),
      'show', coalesce((select (value->>'show')::boolean from settings where key = 'car_value'), false), 'needed', (value_limits()->>'shown')::int,
      'night', (select value || jsonb_build_object('at', at) from health_marks where key = 'car_value'),
      'plates_wanted', coalesce((select (value->>'plates')::boolean from settings where key = 'car_value'), true), 'plates_off', plate_values_why_off(),
      'mark', (select value || jsonb_build_object('at', at) from health_marks where key = 'car_valuer'), 'spent', plate_values_spent()),
    'costs', v_costs,
    'prices', (select jsonb_agg(jsonb_build_object('product', c.product, 'name', c.name, 'band', c.band, 'band_words', catalogue_band_words(c.band), 'amount', c.amount, 'needs', c.needs, 'spare', c.spare,
        'covered', c.amount / 1.1 >= c.needs, 'test', c.test)) from vehicle_cover() c),
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(m.f, 'YYYY-MM'), 'reads', m.reads, 'reports', m.reports, 'plates', m.plates, 'sold', m.sold) order by m.f desc) from (
      select g.f::date as f,
        (select coalesce(jsonb_agg(jsonb_build_object('why', y.why, 'records', y.r, 'owing', y.o, 'cost', round(y.r * v_r + y.o * v_o, 2)) order by y.r + y.o desc, y.why), '[]'::jsonb) from (
          select coalesce(k.why, 'staff') as why, count(c.records_at) as r, count(c.owing_at) as o from background_checks c left join background_credits k on k.id = c.credit_id
           where c.copied_from is null and coalesce(c.records_at, c.owing_at) >= g.f and coalesce(c.records_at, c.owing_at) < g.t group by 1) y) as reads,
        (select jsonb_build_object('n', count(*), 'cost', round(count(*) * v_p, 2)) from vehicle_reports r where r.ready_at >= g.f and r.ready_at < g.t) as reports,
        (select jsonb_build_object('n', count(*), 'cost', coalesce(sum(v.cost), 0)) from plate_values v where v.asked_at >= g.f and v.asked_at < g.t and v.cost > 0) as plates,
        (select coalesce(jsonb_agg(jsonb_build_object('kind', z.kind, 'n', z.n, 'refunded', z.back, 'net', z.net) order by z.kind), '[]'::jsonb) from (
          select s.kind, count(*) as n, count(*) filter (where s.status = 'refunded') as back, coalesce(sum(s.amount - s.gst) filter (where s.status = 'paid'), 0) as net
            from service_sales s where s.paid_at >= g.f and s.paid_at < g.t group by 1) z) as sold
        from (select (d::timestamp at time zone 'Australia/Brisbane') as f, ((d + interval '1 month')::timestamp at time zone 'Australia/Brisbane') as t
                from generate_series(date_trunc('month', now() at time zone 'Australia/Brisbane') - interval '1 month', date_trunc('month', now() at time zone 'Australia/Brisbane'), interval '1 month') d) g) m),
    'latest', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'what', r.what, 'status', r.status, 'at', s.paid_at, 'problem', r.problem, 'ref', service_ref(s.id), 'amount', s.amount, 'refunded', s.status = 'refunded',
        'member', jsonb_build_object('id', p.id, 'name', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''))) order by s.paid_at desc), '[]'::jsonb)
      from (select * from vehicle_reports where status <> 'unpaid' order by made_at desc limit 20) r join service_sales s on s.id = r.sale_id join profiles p on p.id = r.user_id),
    'partners', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (select kind, count(*) as n from partners where active and kind in ('inspection', 'mechanic') group by 1) q));
end $$;

create or replace function public.admin_vehicle_costs(p jsonb, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb; v_was jsonb := coalesce((select value from settings where key = 'vehicle_costs'), '{}'::jsonb); k text; n numeric; v_out jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  foreach k in array array['records', 'owing', 'report', 'value', 'value_month'] loop
    if coalesce(trim(p->>k), '') = '' then continue; end if;
    if (p->>k) !~ '^[0-9]{1,4}(\.[0-9]{1,4})?$' then raise exception 'vehicle_costs:give each cost in dollars and cents, before GST'; end if;
    n := (p->>k)::numeric;
    if n <= 0 then raise exception 'vehicle_costs:a cost is more than nothing: leave it empty until you know it'; end if;
    v := v || jsonb_build_object(k, n);
  end loop;
  update settings set value = v where key = 'vehicle_costs';
  v_out := jsonb_build_object('costs', v, 'checks', vehicle_covered('checks'), 'report', vehicle_covered('report'),
    'short', (select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'band_words', catalogue_band_words(c.band), 'amount', c.amount, 'least', ceil(c.needs * 110) / 100, 'test', c.test)), '[]'::jsonb)
                from vehicle_cover() c where c.amount / 1.1 < c.needs));
  if p_dry then update settings set value = v_was where key = 'vehicle_costs'; end if;
  return v_out || jsonb_build_object('dry', coalesce(p_dry, false));
end $$;
create or replace function public.admin_vehicle_switch(p_what text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_what is null or p_what not in ('checks', 'reports', 'value', 'plates', 'value_show') or p_on is null then raise exception 'vehicle_costs:choose what to turn on or off'; end if;
  -- Value my car: the page, valuing by number plate, and showing it in the menus before it shows by itself (migration 161)
  if p_what in ('value', 'plates', 'value_show') then
    insert into settings (key, value) values ('car_value', jsonb_build_object(case p_what when 'value' then 'on' when 'plates' then 'plates' else 'show' end, p_on))
    on conflict (key) do update set value = settings.value || excluded.value;
    return admin_vehicle_checks();
  end if;
  insert into settings (key, value) values (case p_what when 'checks' then 'background' else 'vehicle_reports' end, jsonb_build_object('on', p_on))
  on conflict (key) do update set value = settings.value || jsonb_build_object('on', p_on);
  return admin_vehicle_checks();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- the API's alone: anyone's asking comes through it, and a plate costs us money
  foreach f in array array['value_steps_fill(timestamptz)', 'car_value(jsonb)', 'car_value_state()', 'plate_values_spent()', 'plate_values_why_off()', 'plate_value_doc(plate_values)',
      'plate_value_start(uuid, jsonb)', 'plate_value_record(uuid, jsonb)', 'car_valuer_mark(boolean, text)', 'plate_values_prune()', 'plate_values_forget()',
      'price_guide_match(lots, text, text, text, text, int, int, text[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['price_guide(jsonb)', 'value_limits()', 'value_categories()', 'value_moved(numeric, int, int, int, int, value_steps)', 'admin_vehicle_checks()',
      'admin_vehicle_costs(jsonb, boolean)', 'admin_vehicle_switch(text, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
