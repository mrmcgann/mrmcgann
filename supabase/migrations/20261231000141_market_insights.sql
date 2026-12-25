-- Market insights, the Delve way (register section 90; docs/ecosystem-plan.md, stage 6). Rory, 26 December 2026 ("Okay
-- next please" after Trade Me's API): Trade Me Motors' Delve, the market module AutoGrab built for it (November 2025, an
-- exclusive addition to its Ultimate dealer package: the market's supply, demand, competition and average days to sell,
-- tailored to the dealer's own stock, showing what's selling, what's sitting and where the gaps are; its views "Average
-- Days Online", "Sales and TTS" and "For Sale and Days Supply"), and MyListings (every dealer package: each listing's
-- price, supply and age against similar makes and models on the site). Ours are worked out from listings on Tyrebiter
-- alone (AutoGrab's also read other sites; we read nothing from other sites), by the definitions Trade Me and AutoGrab
-- publish with their monthly Automotive Insights Report: for sale (listed at the time), sold (each sale), days to sell
-- (from first going live to sold) and market days supply (for sale, over the sales of the 60 days before, a day; more
-- days is more supply than demand). Totals and averages only, never who listed or bought what, and an average only from
-- 5 listings or more.
--
-- 1. The pieces: insight_limits(), insight_levels(), market_key(), market_age(), market_age_words(), market_sold()
-- 2. Each night: market_months, each month's figures by category, kind, make, model, age, fuel, state and seller,
--    worked out by market_months_fill() for the night before (the API's clock); this month's are the latest night's
-- 3. MyListings: each of a business's listings against similar ones (dealer_stock_market(), in dealer_stock() and its
--    spreadsheet)
-- 4. Delve: dealer_insights(filters) and its spreadsheet, for a store on show with an Ultimate package (and everyone on
--    its team: every role has the reports)
-- 5. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The pieces
-- ---------------------------------------------------------------------------------------------------------------------
-- INSIGHT_LIMITS in src/lib/marketInsights.ts: an average needs 5 listings (least); days supply reads the sales of the
-- last 60 days (supplyDays); views and watchlist adds are the last 30 days' (viewsDays); a trend is 12 or 24 months, and
-- 25 months are kept; a table shows 10; a gap sold 3 or more with 30 days supply or less; what's sitting has 5 or more
-- for sale; up to 6 changes are shown, each a move of 10 or more sold (or for sale) and a quarter, 5 days and 15% in days
-- to sell, or 5% in price; and a business's own sales of the last 90 days are set against the market's (paceDays).
create or replace function public.insight_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"least": 5, "supplyDays": 60, "viewsDays": 30, "months": [12, 24], "monthsKept": 25, "top": 10, "gapSold": 3,
    "gapSupply": 30, "sittingFor": 5, "highlights": 6, "moveCount": 10, "moveShare": 0.25, "moveDays": 5, "moveDaysShare": 0.15,
    "movePrice": 0.05, "paceDays": 90}'::jsonb
$$;

-- The dealer packages that include market insights (INSIGHT_LEVELS): Ultimate, as Delve is Trade Me's Ultimate dealers'
create or replace function public.insight_levels() returns text[] language sql immutable as $$ select array['ultimate'] $$;

-- A make or model as it's compared: lower case, spaces tidied ("Toyota  HiLux " and "toyota hilux" are one)
create or replace function public.market_key(p text) returns text language sql immutable as $$
  select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'))
$$;

-- Its age group by its year against the year on a day (AGE_GROUPS): 0 under 2 years old, 1 from 2 to 4, 2 from 5 to 7,
-- 3 from 8 to 10, 4 from 11 to 15, 5 over 15; -1 when it has no year (most parts)
create or replace function public.market_age(p_year int, p_on date) returns smallint language sql immutable as $$
  select (case when p_year is null or p_year < 1900 or p_on is null then -1
    else case when extract(year from p_on)::int - p_year <= 1 then 0 when extract(year from p_on)::int - p_year <= 4 then 1
              when extract(year from p_on)::int - p_year <= 7 then 2 when extract(year from p_on)::int - p_year <= 10 then 3
              when extract(year from p_on)::int - p_year <= 15 then 4 else 5 end end)::smallint
$$;

-- An age group in words, for the spreadsheet (AGE_GROUPS' words)
create or replace function public.market_age_words(p_age int) returns text language sql immutable as $$
  select case p_age when 0 then 'Under 2 years old' when 1 then '2 to 4 years old' when 2 then '5 to 7 years old'
    when 3 then '8 to 10 years old' when 4 then '11 to 15 years old' when 5 then 'Over 15 years old' else 'No year' end
$$;

-- Every marketplace sale between two moments, one row a sale, each with how many and the price of each: an auction that
-- sold (at auction, by Buy Now, an accepted offer or a Fixed Price Offer) when it closed, as market_sales() counts it;
-- an asking price its seller marked sold, when they did; and each purchase from a Buy Now only listing (migration 89:
-- each purchase is a sale of its own), when it was made, unless it was cancelled. A sale that fell through isn't one.
create or replace function public.market_sold(p_from timestamptz, p_to timestamptz)
returns table (lot_id bigint, units int, price numeric, published_at timestamptz, sold_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, 1, coalesce(l.sold_price, l.current_bid), l.published_at, coalesce(l.ends_at, l.updated_at)
    from lots l
   where l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
  union all
  select l.id, 1, l.asking_price, l.published_at, l.withdrawn_at
    from lots l join lot_private p on p.lot_id = l.id
   where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id
     and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
  union all
  select l.id, greatest(coalesce(i.quantity, 1), 1), coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1)), l.published_at, i.created_at
    from invoices i join lots l on l.id = i.lot_id
   where l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and coalesce(i.status, '') <> 'cancelled'
     and i.created_at >= p_from and i.created_at < p_to
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Each night: the market's figures for the month, by what each listing is
-- ---------------------------------------------------------------------------------------------------------------------
-- One row a month for each category, kind, make, model (as market_key() writes them), age group, fuel (lots.fuel_group),
-- state and seller (a business or a private seller): how many are for sale at the end of the night (each Buy Now only
-- listing counts what's left), their days online and prices added up, how many went live and sold in the month so far,
-- the sales of the 60 days to then with their days to sell and prices added up, and the views and watchlist adds of the
-- 30 days to then. Sums, so any part of the market adds up from them; this month's rows are the latest night's, and an
-- earlier month's are its last night's (kept 25 months).
create table if not exists public.market_months (
  month date not null,
  day date not null,
  category text not null,
  kind text not null default '',
  make text not null default '',
  model text not null default '',
  age smallint not null default -1,
  fuel text not null default '',
  state text not null default '',
  seller text not null default 'private' check (seller in ('business', 'private')),
  make_name text,
  model_name text,
  for_sale int not null default 0,
  online_days bigint not null default 0,
  priced int not null default 0,
  price_sum numeric not null default 0,
  listed int not null default 0,
  sold int not null default 0,
  sold_days numeric not null default 0,
  sold_sum numeric not null default 0,
  sold60 int not null default 0,
  sold60_days numeric not null default 0,
  sold60_sum numeric not null default 0,
  views int not null default 0,
  watches int not null default 0,
  primary key (month, category, kind, make, model, age, fuel, state, seller)
);
alter table public.market_months enable row level security;
-- no policies: worked out by the clock, read only through the dealer_ functions
revoke all on public.market_months from public, anon, authenticated;
grant select, insert, update, delete on public.market_months to service_role;

-- the nightly 30 days of views are read by the day
create index if not exists lot_daily_day on public.lot_daily (day);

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
     where l.category is not null and l.fees->>'pay_mode' = 'direct')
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. MyListings: each of the business's listings against similar ones (the same category, make, model and age group, or
--    for one without a make the same kind and age group), by the latest night's figures; one that came down in the last
--    90 days against the figures of the month it came down (AutoGrab's delisted stock: the market when it delisted)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_stock_market(p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with lim as (select (insight_limits()->>'least')::int n, (insight_limits()->>'supplyDays')::numeric sd),
  cur as (select date_trunc('month', max(day))::date as month from market_months),
  mine as (
    select l.id, l.category, coalesce(btrim(l.kind), '') kind, market_key(l.make) make, market_key(l.model) model, l.year,
           l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') open, l.status = 'live' live, dealer_price_of(l) price,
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

-- Migration 137's dealer_stock(), each listing now with its market (dealer_stock_market())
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
        'status', l.status, 'method', l.method, 'package', l.package, 'covered', l.dealer_tier is not null, 'tier', l.dealer_tier,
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

-- Migration 137's spreadsheet of the stock, with each listing's market: similar listings for sale, their average asking
-- price, the days supply and how quickly similar ones sold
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
        case when r->>'method' = 'classified' then 'Asking price' else 'Auction' end,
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Delve: the market around the business, for an Ultimate package while its store is on show
-- ---------------------------------------------------------------------------------------------------------------------
-- Whether a row (or a listing) fits what's asked: each filter given (state, kind, make, model, age, fuel, seller), but
-- those skipped (a breakdown by state reads every state)
create or replace function public.market_seg_ok(f jsonb, p_skip text[], p_kind text, p_make text, p_model text, p_age smallint,
  p_fuel text, p_state text, p_seller text) returns boolean language sql immutable as $$
  select ('state' = any(p_skip) or coalesce(f->>'state', '') = '' or p_state = f->>'state')
     and ('kind' = any(p_skip) or coalesce(f->>'kind', '') = '' or p_kind = f->>'kind')
     and ('make' = any(p_skip) or coalesce(f->>'make', '') = '' or p_make = f->>'make')
     and ('model' = any(p_skip) or coalesce(f->>'model', '') = '' or p_model = f->>'model')
     and ('age' = any(p_skip) or jsonb_typeof(f->'age') is distinct from 'number' or p_age = (f->>'age')::smallint)
     and ('fuel' = any(p_skip) or coalesce(f->>'fuel', '') = '' or p_fuel = f->>'fuel')
     and ('seller' = any(p_skip) or coalesce(f->>'seller', '') = '' or p_seller = f->>'seller')
$$;

-- What's asked, cleaned: a category we sell (else the one the business lists most in, else cars), a state (else the
-- store's own, or all of Australia when it's asked for), a kind, a make and its model (as market_key() writes them), an
-- age group, a fuel, a seller, and 12 or 24 months; with the business's own categories, most listed first (mine)
create or replace function public.insight_filters(p jsonb, p_uid uuid, p_state text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_mine text[]; v_cat text; v_state text; v_make text;
begin
  p := coalesce(p, '{}'::jsonb);
  select coalesce(array_agg(x.category order by x.n desc, x.category), '{}') into v_mine from (
    select l.category, count(*) n from lots l
     where l.seller_id = p_uid and l.fees->>'pay_mode' = 'direct' and l.published_at >= now() - interval '365 days'
       and l.category = any(selling_categories())
     group by 1) x;
  v_cat := btrim(coalesce(p->>'cat', ''));
  if not (v_cat = any(selling_categories())) then
    v_cat := coalesce(v_mine[1], case when 'cars' = any(selling_categories()) then 'cars' end, (selling_categories())[1]);
  end if;
  v_state := case when p ? 'state' then upper(btrim(coalesce(p->>'state', ''))) else upper(btrim(coalesce(p_state, ''))) end;
  if not (v_state = any(array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT'])) then v_state := ''; end if;
  v_make := left(market_key(p->>'make'), 60);
  return jsonb_build_object('cat', v_cat, 'state', v_state, 'kind', left(btrim(coalesce(p->>'kind', '')), 60), 'make', v_make,
    'model', case when v_make = '' then '' else left(market_key(p->>'model'), 60) end,
    'age', case when coalesce(p->>'age', '') ~ '^[0-5]$' then (p->>'age')::int end,
    'fuel', case when lower(coalesce(p->>'fuel', '')) = any(array['petrol', 'diesel', 'hybrid', 'electric', 'lpg', 'other']) then lower(p->>'fuel') else '' end,
    'seller', case when p->>'seller' in ('business', 'private') then p->>'seller' else '' end,
    'months', case when p->>'months' = '24' then 24 else 12 end,
    'mine', to_jsonb(v_mine));
end $$;

-- What the tables are by: one model's age groups (a make and model asked for), models across makes (a category with
-- makes), else kinds (parts)
create or replace function public.insight_by(f jsonb, p_month date) returns text
language sql stable security definer set search_path = public as $$
  select case when coalesce(f->>'make', '') <> '' and coalesce(f->>'model', '') <> '' then 'age'
              when exists (select 1 from market_months m where m.month = p_month and m.category = f->>'cat' and m.make <> '') then 'model'
              else 'kind' end
$$;

-- Each group (a model, an age group or a kind) of the month's rows that fit: for sale, days online, sold in the 60 days,
-- days to sell, days supply, asking and sold prices, views and watchlist adds, and how many of the business's own
-- listings are for sale in it (yours)
create or replace function public.insight_groups(f jsonb, p_month date, p_day date, p_uid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with lim as (select (insight_limits()->>'least')::int n, (insight_limits()->>'supplyDays')::numeric sd),
  b as (select insight_by(f, p_month) how),
  r as (
    select m.*, case (select how from b) when 'age' then m.age::text when 'model' then m.make || '|' || m.model else m.kind end k
      from market_months m
     where m.month = p_month and m.category = f->>'cat' and market_seg_ok(f, '{}', m.kind, m.make, m.model, m.age, m.fuel, m.state, m.seller)
       and case (select how from b) when 'model' then m.make <> '' when 'kind' then m.kind <> '' else true end),
  g as (
    select r.k, max(r.make) make, max(r.model) model, max(r.make_name) make_name, max(r.model_name) model_name, max(r.age) age, max(r.kind) kind,
           sum(r.for_sale) fs, sum(r.online_days) od, sum(r.priced) np, sum(r.price_sum) ps, sum(r.sold60) s6, sum(r.sold60_days) d6,
           sum(r.sold60_sum) p6, sum(r.views) v, sum(r.watches) w
      from r group by r.k),
  mine as (
    select case (select how from b) when 'age' then market_age(l.year, p_day)::text when 'model' then market_key(l.make) || '|' || market_key(l.model)
                else coalesce(btrim(l.kind), '') end k,
           sum(case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end) u
      from lots l
     where l.seller_id = p_uid and l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.category = f->>'cat'
       and market_seg_ok(f, '{}', coalesce(btrim(l.kind), ''), market_key(l.make), market_key(l.model), market_age(l.year, p_day),
             coalesce(l.fuel_group, ''), upper(coalesce(btrim(l.state), '')), case when l.seller_type = 'business' then 'business' else 'private' end)
     group by 1)
  select jsonb_build_object('by', (select how from b), 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'key', g.k, 'make', g.make, 'model', g.model, 'make_name', g.make_name, 'model_name', g.model_name, 'age', g.age, 'kind', g.kind,
      'for_sale', g.fs, 'online', case when g.fs >= lim.n then round(g.od::numeric / g.fs, 1) end,
      'sold', g.s6, 'days', case when g.s6 >= lim.n then round(g.d6 / g.s6, 1) end,
      'supply', case when g.s6 > 0 then round(g.fs / (g.s6 / lim.sd)) end,
      'asking', case when g.np >= lim.n then round(g.ps / g.np) end,
      'price', case when g.s6 >= lim.n then round(g.p6 / g.s6) end,
      'views', g.v, 'watches', g.w, 'yours', coalesce(m.u, 0)) order by g.k), '[]'::jsonb))
    from g cross join lim left join mine m on m.k = g.k
$$;

-- The market for what's asked (the month's rows that fit): for sale, days online, sold in the 60 days and the month so
-- far, days to sell, days supply, asking and sold prices, new listings, views and watchlist adds, and businesses' share
-- of what's for sale and what sold
create or replace function public.insight_now(f jsonb, p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  with lim as (select (insight_limits()->>'least')::int n, (insight_limits()->>'supplyDays')::numeric sd),
  t as (
    select coalesce(sum(m.for_sale), 0) fs, coalesce(sum(m.online_days), 0) od, coalesce(sum(m.priced), 0) np, coalesce(sum(m.price_sum), 0) ps,
           coalesce(sum(m.listed), 0) li, coalesce(sum(m.sold), 0) sm, coalesce(sum(m.sold60), 0) s6, coalesce(sum(m.sold60_days), 0) d6,
           coalesce(sum(m.sold60_sum), 0) p6, coalesce(sum(m.views), 0) v, coalesce(sum(m.watches), 0) w,
           coalesce(sum(m.for_sale) filter (where m.seller = 'business'), 0) bfs, coalesce(sum(m.sold60) filter (where m.seller = 'business'), 0) bs6
      from market_months m
     where m.month = p_month and m.category = f->>'cat' and market_seg_ok(f, '{}', m.kind, m.make, m.model, m.age, m.fuel, m.state, m.seller))
  select jsonb_build_object('for_sale', t.fs, 'online', case when t.fs >= lim.n then round(t.od::numeric / t.fs, 1) end,
    'sold', t.s6, 'days', case when t.s6 >= lim.n then round(t.d6 / t.s6, 1) end,
    'supply', case when t.s6 > 0 then round(t.fs / (t.s6 / lim.sd)) end,
    'asking', case when t.np >= lim.n then round(t.ps / t.np) end, 'price', case when t.s6 >= lim.n then round(t.p6 / t.s6) end,
    'listed', t.li, 'sold_month', t.sm, 'views', t.v, 'watches', t.w,
    'business_for_sale', case when t.fs >= lim.n then round(t.bfs::numeric / t.fs, 3) end,
    'business_sold', case when t.s6 >= lim.n then round(t.bs6::numeric / t.s6, 3) end)
    from t cross join lim
$$;

-- The business's own, for what's asked: its listings for sale now and their days online, and its sales of the 60 days
-- to the night, their days to sell and price
create or replace function public.insight_you(f jsonb, p_uid uuid, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  with lt as (
    select l.id, l.status, l.published_at, dealer_price_of(l) price,
           case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end units
      from lots l
     where l.seller_id = p_uid and l.fees->>'pay_mode' = 'direct' and l.category = f->>'cat' and l.published_at is not null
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

-- How quickly the business sells against the market (Delve's "Track your dealership's KPIs, like days to sell, against
-- the entire market"): each of its sales of the last 90 days that fits, against the market's average days to sell for
-- similar listings (as MyListings matches them: the same category, make, model and age group, or for one without a make
-- the same kind and age group; in every state, from 5 sales or more), across all of them
create or replace function public.insight_pace(f jsonb, p_uid uuid, p_month date, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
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
                       (p_day + 1)::timestamp at time zone 'Australia/Brisbane') s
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
$$;

-- Each month's (Delve's "Average Days Online", "Sales and TTS" and "For Sale and Days Supply"), from the first month asked
-- to this one: for sale at the month's last night, their days online, sales in the month and their days to sell, the
-- days supply then, asking and sold prices and new listings; and the business's own sales in each month. A month whose
-- last night isn't in yet is partial (this one, as it goes).
create or replace function public.insight_months(f jsonb, p_uid uuid, p_from date, p_month date, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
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
      from market_sold(p_from::timestamp at time zone 'Australia/Brisbane', (p_day + 1)::timestamp at time zone 'Australia/Brisbane') s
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
$$;

-- The month's rows that fit, by one thing (each state, kind or fuel, every one of it read: the filter on it skipped):
-- for sale, sold in the 60 days, days to sell, days supply, days online, sold price, and the business's own for sale
create or replace function public.insight_breakdown(f jsonb, p_month date, p_day date, p_uid uuid, p_dim text) returns jsonb
language sql stable security definer set search_path = public as $$
  with lim as (select (insight_limits()->>'least')::int n, (insight_limits()->>'supplyDays')::numeric sd),
  g as (
    select case p_dim when 'state' then m.state when 'kind' then m.kind else m.fuel end k,
           sum(m.for_sale) fs, sum(m.online_days) od, sum(m.sold60) s6, sum(m.sold60_days) d6, sum(m.sold60_sum) p6
      from market_months m
     where m.month = p_month and m.category = f->>'cat' and market_seg_ok(f, array[p_dim], m.kind, m.make, m.model, m.age, m.fuel, m.state, m.seller)
       and case p_dim when 'state' then m.state when 'kind' then m.kind else m.fuel end <> ''
     group by 1),
  mine as (
    select case p_dim when 'state' then upper(coalesce(btrim(l.state), '')) when 'kind' then coalesce(btrim(l.kind), '') else coalesce(l.fuel_group, '') end k,
           sum(case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end) u
      from lots l
     where l.seller_id = p_uid and l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.category = f->>'cat'
       and market_seg_ok(f, array[p_dim], coalesce(btrim(l.kind), ''), market_key(l.make), market_key(l.model), market_age(l.year, p_day),
             coalesce(l.fuel_group, ''), upper(coalesce(btrim(l.state), '')), case when l.seller_type = 'business' then 'business' else 'private' end)
     group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('key', g.k, 'for_sale', g.fs, 'online', case when g.fs >= lim.n then round(g.od::numeric / g.fs, 1) end,
      'sold', g.s6, 'days', case when g.s6 >= lim.n then round(g.d6 / g.s6, 1) end,
      'supply', case when g.s6 > 0 then round(g.fs / (g.s6 / lim.sd)) end,
      'price', case when g.s6 >= lim.n then round(g.p6 / g.s6) end, 'yours', coalesce(m.u, 0))
      order by g.fs + g.s6 desc, g.k), '[]'::jsonb)
    from g cross join lim left join mine m on m.k = g.k
$$;

-- What changed between the last two full months (Delve's highlights of the market's shifts, worked out by rules): for
-- each group, its sales up or down by a quarter (10 or more sold), its days to sell 5 days and 15% faster or slower (5
-- sales or more each month), what's for sale up or down by a quarter (10 or more), or its average price 5% (10 sales or
-- more each month); the biggest moves first against their own bar, one a group, up to 6
create or replace function public.insight_highlights(f jsonb, p_m1 date, p_m2 date) returns jsonb
language sql stable security definer set search_path = public as $$
  with lim as (
    select (insight_limits()->>'least')::int n, (insight_limits()->>'moveCount')::int mc, (insight_limits()->>'moveShare')::numeric ms,
           (insight_limits()->>'moveDays')::numeric md, (insight_limits()->>'moveDaysShare')::numeric mds,
           (insight_limits()->>'movePrice')::numeric mp, (insight_limits()->>'highlights')::int top),
  b as (select insight_by(f, p_m1) how),
  r as (
    select m.*, case (select how from b) when 'age' then m.age::text when 'model' then m.make || '|' || m.model else m.kind end k
      from market_months m
     where p_m1 is not null and p_m2 is not null and m.month in (p_m1, p_m2) and m.category = f->>'cat'
       and market_seg_ok(f, '{}', m.kind, m.make, m.model, m.age, m.fuel, m.state, m.seller)
       and case (select how from b) when 'model' then m.make <> '' when 'kind' then m.kind <> '' else true end),
  g as (
    select r.k, max(r.make_name) make_name, max(r.model_name) model_name, max(r.age) age, max(r.kind) kind,
           coalesce(sum(r.sold) filter (where r.month = p_m1), 0) s1, coalesce(sum(r.sold) filter (where r.month = p_m2), 0) s2,
           sum(r.sold_days) filter (where r.month = p_m1) sd1, sum(r.sold_days) filter (where r.month = p_m2) sd2,
           sum(r.sold_sum) filter (where r.month = p_m1) sp1, sum(r.sold_sum) filter (where r.month = p_m2) sp2,
           coalesce(sum(r.for_sale) filter (where r.month = p_m1), 0) f1, coalesce(sum(r.for_sale) filter (where r.month = p_m2), 0) f2
      from r group by r.k),
  v as (
    select g.*, case when g.s1 >= lim.n then g.sd1 / g.s1 end d1, case when g.s2 >= lim.n then g.sd2 / g.s2 end d2,
           case when g.s1 >= lim.mc then g.sp1 / g.s1 end p1, case when g.s2 >= lim.mc then g.sp2 / g.s2 end p2
      from g cross join lim),
  c as (
    select v.k, v.make_name, v.model_name, v.age, v.kind kind_key, 'sales' what, case when v.s1 > v.s2 then 'up' else 'down' end dir,
           v.s1::numeric now, v.s2::numeric was, case when v.s2 > 0 then abs(v.s1 - v.s2)::numeric / v.s2 else 1 end / lim.ms score
      from v cross join lim
     where greatest(v.s1, v.s2) >= lim.mc and v.s1 <> v.s2 and (v.s2 = 0 or abs(v.s1 - v.s2)::numeric / v.s2 >= lim.ms)
    union all
    select v.k, v.make_name, v.model_name, v.age, v.kind, 'speed', case when v.d1 > v.d2 then 'up' else 'down' end,
           round(v.d1, 1), round(v.d2, 1), abs(v.d1 - v.d2) / v.d2 / lim.mds
      from v cross join lim
     where v.d1 is not null and v.d2 > 0 and abs(v.d1 - v.d2) >= lim.md and abs(v.d1 - v.d2) / v.d2 >= lim.mds
    union all
    select v.k, v.make_name, v.model_name, v.age, v.kind, 'supply', case when v.f1 > v.f2 then 'up' else 'down' end,
           v.f1::numeric, v.f2::numeric, case when v.f2 > 0 then abs(v.f1 - v.f2)::numeric / v.f2 else 1 end / lim.ms
      from v cross join lim
     where greatest(v.f1, v.f2) >= lim.mc and v.f1 <> v.f2 and (v.f2 = 0 or abs(v.f1 - v.f2)::numeric / v.f2 >= lim.ms)
    union all
    select v.k, v.make_name, v.model_name, v.age, v.kind, 'price', case when v.p1 > v.p2 then 'up' else 'down' end,
           round(v.p1), round(v.p2), abs(v.p1 - v.p2) / v.p2 / lim.mp
      from v cross join lim
     where v.p1 is not null and v.p2 > 0 and abs(v.p1 - v.p2) / v.p2 >= lim.mp),
  one as (select distinct on (c.k) c.* from c order by c.k, c.score desc, c.what)
  select coalesce(jsonb_agg(jsonb_build_object('what', x.what, 'dir', x.dir, 'key', x.k, 'make_name', x.make_name, 'model_name', x.model_name,
      'age', x.age, 'kind', x.kind_key, 'now', x.now, 'was', x.was) order by x.score desc, x.k), '[]'::jsonb)
    from (select * from one order by score desc, k limit (select top from lim)) x
$$;

-- What can be asked for, from the latest month: each category's activity (for sale and sold in the 60 days), and in the
-- one asked for its kinds, makes (of the kind asked), the make's models, fuels, age groups and states
create or replace function public.insight_choices(f jsonb, p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  with r as (select * from market_months m where m.month = p_month),
  rc as (select * from r where r.category = f->>'cat')
  select jsonb_build_object(
    'cats', coalesce((select jsonb_agg(jsonb_build_object('key', x.category, 'n', x.n) order by x.category) from (
        select category, sum(for_sale + sold60) n from r group by 1) x), '[]'::jsonb),
    'kinds', coalesce((select jsonb_agg(jsonb_build_object('key', x.kind, 'n', x.n) order by x.kind) from (
        select kind, sum(for_sale + sold60) n from rc where kind <> '' group by 1) x), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('key', x.make, 'name', x.name, 'n', x.n) order by lower(x.name), x.make) from (
        select make, max(make_name) name, sum(for_sale + sold60) n from rc
         where make <> '' and (coalesce(f->>'kind', '') = '' or kind = f->>'kind') group by 1) x), '[]'::jsonb),
    'models', coalesce((select jsonb_agg(jsonb_build_object('key', x.model, 'name', x.name, 'n', x.n) order by lower(x.name), x.model) from (
        select model, max(model_name) name, sum(for_sale + sold60) n from rc
         where coalesce(f->>'make', '') <> '' and make = f->>'make' and model <> '' group by 1) x), '[]'::jsonb),
    'fuels', coalesce((select jsonb_agg(jsonb_build_object('key', x.fuel, 'n', x.n) order by x.fuel) from (
        select fuel, sum(for_sale + sold60) n from rc where fuel <> '' group by 1) x), '[]'::jsonb),
    'ages', coalesce((select jsonb_agg(jsonb_build_object('key', x.age, 'n', x.n) order by x.age) from (
        select age, sum(for_sale + sold60) n from rc where age >= 0 group by 1) x), '[]'::jsonb),
    'states', coalesce((select jsonb_agg(jsonb_build_object('key', x.state, 'n', x.n) order by x.state) from (
        select state, sum(for_sale + sold60) n from rc where state <> '' group by 1) x), '[]'::jsonb))
$$;

-- The page (GET /api/dealer/insights): for the store's owner and everyone on its team. Without an Ultimate package and the
-- store on show, what it would need (can false). Else what was asked (cleaned), by the latest night's figures: what can be
-- asked for, the market now, the business's own, how quickly it sells against the market, each month, what's selling
-- (the most sold), what's sitting (the most days supply, 5 or more for sale), where the gaps are (3 or more sold with 30
-- days supply or less, and none of the business's own), by state, kind and fuel, and what changed between the last two
-- full months
create or replace function public.dealer_insights(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a jsonb := dealer_access();
  v_uid uuid := (a->>'owner')::uuid;
  v_lim jsonb := insight_limits();
  v_top int := (v_lim->>'top')::int;
  s stores%rowtype; v_plan text; f jsonb; v_day date; v_month date; v_m1 date; v_m2 date; v_from date; g jsonb;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  select sp.plan into v_plan from store_private sp where sp.store_id = s.id;
  v_plan := coalesce(v_plan, 'store');
  if not (v_plan = any(insight_levels()) and store_live(s)) then
    return jsonb_build_object('can', false, 'plan', v_plan, 'live', store_live(s), 'levels', to_jsonb(insight_levels()));
  end if;
  f := insight_filters(p, v_uid, s.state);
  select max(day) into v_day from market_months;
  if v_day is null then
    return jsonb_build_object('can', true, 'plan', v_plan, 'live', true, 'levels', to_jsonb(insight_levels()), 'as_of', null,
      'filters', f - 'mine', 'mine', f->'mine', 'store_state', nullif(upper(btrim(coalesce(s.state, ''))), ''));
  end if;
  v_month := date_trunc('month', v_day)::date;
  -- the last two full months: this one once its last night is in, else the one before; and the month before that
  v_m1 := case when v_day = (v_month + interval '1 month' - interval '1 day')::date then v_month
               else (select max(m.month) from market_months m where m.month < v_month) end;
  v_m2 := (select max(m.month) from market_months m where m.month < v_m1);
  if v_m2 is distinct from (v_m1 - interval '1 month')::date then v_m2 := null; end if;
  v_from := (v_month - make_interval(months => (f->>'months')::int - 1))::date;
  g := insight_groups(f, v_month, v_day, v_uid);
  return jsonb_build_object(
    'can', true, 'plan', v_plan, 'live', true, 'levels', to_jsonb(insight_levels()),
    'as_of', v_day, 'month', v_month, 'complete', v_m1, 'previous', v_m2,
    'filters', f - 'mine', 'mine', f->'mine', 'store_state', nullif(upper(btrim(coalesce(s.state, ''))), ''), 'by', g->>'by',
    'choices', insight_choices(f, v_month),
    'now', insight_now(f, v_month),
    'you', insight_you(f, v_uid, v_day),
    'pace', insight_pace(f, v_uid, v_month, v_day),
    'months', insight_months(f, v_uid, v_from, v_month, v_day),
    'selling', coalesce((select jsonb_agg(x.r order by x.o) from (
        select r, row_number() over (order by (r->>'sold')::int desc, (r->>'supply')::numeric nulls last, r->>'key') o
          from jsonb_array_elements(g->'rows') r where (r->>'sold')::int > 0) x where x.o <= v_top), '[]'::jsonb),
    'sitting', coalesce((select jsonb_agg(x.r order by x.o) from (
        select r, row_number() over (order by (r->>'sold')::int = 0 desc, (r->>'supply')::numeric desc nulls first,
               (r->>'online')::numeric desc nulls last, r->>'key') o
          from jsonb_array_elements(g->'rows') r where (r->>'for_sale')::int >= (v_lim->>'sittingFor')::int) x where x.o <= v_top), '[]'::jsonb),
    'gaps', coalesce((select jsonb_agg(x.r order by x.o) from (
        select r, row_number() over (order by (r->>'supply')::numeric nulls first, (r->>'sold')::int desc, r->>'key') o
          from jsonb_array_elements(g->'rows') r
         where (r->>'sold')::int >= (v_lim->>'gapSold')::int and (r->>'yours')::int = 0
           and (r->>'supply')::numeric <= (v_lim->>'gapSupply')::numeric) x where x.o <= v_top), '[]'::jsonb),
    'states', insight_breakdown(f, v_month, v_day, v_uid, 'state'),
    'kinds', insight_breakdown(f, v_month, v_day, v_uid, 'kind'),
    'fuels', insight_breakdown(f, v_month, v_day, v_uid, 'fuel'),
    'highlights', insight_highlights(f, v_m1, v_m2));
end $$;

-- The groups as a spreadsheet (GET /api/dealer/insights.csv): the database's own cells, every group of what's asked
create or replace function public.dealer_insights_csv(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a jsonb := dealer_access();
  v_uid uuid := (a->>'owner')::uuid;
  s stores%rowtype; v_plan text; f jsonb; v_day date; g jsonb; v_by text;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  select sp.plan into v_plan from store_private sp where sp.store_id = s.id;
  if not (coalesce(v_plan, 'store') = any(insight_levels()) and store_live(s)) then
    raise exception 'market_insights:market insights come with the Ultimate dealer package, while your store''s on show';
  end if;
  f := insight_filters(p, v_uid, s.state);
  select max(day) into v_day from market_months;
  g := case when v_day is null then jsonb_build_object('by', 'model', 'rows', '[]'::jsonb)
            else insight_groups(f, date_trunc('month', v_day)::date, v_day, v_uid) end;
  v_by := g->>'by';
  return jsonb_build_object(
    'name', 'tyrebiter-market-' || (f->>'cat') || case when f->>'state' <> '' then '-' || lower(f->>'state') else '' end || '-'
      || to_char(coalesce(v_day, (now() at time zone 'Australia/Brisbane')::date), 'YYYY-MM-DD') || '.csv',
    'head', (case v_by when 'model' then jsonb_build_array('Make', 'Model') when 'age' then jsonb_build_array('Age') else jsonb_build_array('Type') end)
      || jsonb_build_array('For sale', 'Sold (last 60 days)', 'Average days to sell', 'Days supply', 'Average price sold', 'Average asking price',
           'Average days online', 'Views (last 30 days)', 'Watchlist adds (last 30 days)', 'Yours for sale'),
    'rows', coalesce((select jsonb_agg(
        (case v_by when 'model' then jsonb_build_array(coalesce(r->>'make_name', r->>'make'), coalesce(r->>'model_name', r->>'model'))
                   when 'age' then jsonb_build_array(market_age_words((r->>'age')::int))
                   else jsonb_build_array(upper(left(replace(r->>'kind', '-', ' '), 1)) || substr(replace(r->>'kind', '-', ' '), 2)) end)
        || jsonb_build_array(r->>'for_sale', r->>'sold', coalesce(trim_scale((r->>'days')::numeric)::text, ''),
             case when r->>'supply' is not null then r->>'supply' when (r->>'for_sale')::int > 0 then 'No sales in 60 days' else '' end,
             coalesce(r->>'price', ''), coalesce(r->>'asking', ''), coalesce(trim_scale((r->>'online')::numeric)::text, ''), r->>'views', r->>'watches', r->>'yours')
        order by (r->>'sold')::int desc, (r->>'for_sale')::int desc, r->>'key')
      from jsonb_array_elements(g->'rows') r), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- the server's own
  foreach f in array array['public.market_sold(timestamptz, timestamptz)', 'public.market_months_fill(date)',
    'public.dealer_stock_market(uuid)', 'public.insight_filters(jsonb, uuid, text)', 'public.insight_by(jsonb, date)',
    'public.insight_groups(jsonb, date, date, uuid)', 'public.insight_now(jsonb, date)', 'public.insight_you(jsonb, uuid, date)',
    'public.insight_pace(jsonb, uuid, date, date)', 'public.insight_months(jsonb, uuid, date, date, date)',
    'public.insight_breakdown(jsonb, date, date, uuid, text)', 'public.insight_highlights(jsonb, date, date)', 'public.insight_choices(jsonb, date)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- members', checked inside (the business they own or are on the team of, its package)
  foreach f in array array['public.dealer_insights(jsonb)', 'public.dealer_insights_csv(jsonb)', 'public.dealer_stock(int)', 'public.dealer_stock_csv(int)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- the limits, the levels and the words for an age group: anyone's (they say nothing about anyone)
revoke all on function public.insight_limits() from public;
grant execute on function public.insight_limits() to anon, authenticated, service_role;
revoke all on function public.insight_levels() from public;
grant execute on function public.insight_levels() to anon, authenticated, service_role;
revoke all on function public.market_age_words(int) from public;
grant execute on function public.market_age_words(int) to anon, authenticated, service_role;
revoke all on function public.market_key(text) from public, anon;
grant execute on function public.market_key(text) to authenticated, service_role;
revoke all on function public.market_age(int, date) from public, anon;
grant execute on function public.market_age(int, date) to authenticated, service_role;
revoke all on function public.market_seg_ok(jsonb, text[], text, text, text, smallint, text, text, text) from public, anon;
grant execute on function public.market_seg_ok(jsonb, text[], text, text, text, smallint, text, text, text) to authenticated, service_role;

-- Nothing else new is open to the public
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    if not (f.proname = any(public.public_function_allowlist())) then
      execute format('revoke execute on function %s from public, anon', f.sig);
    end if;
  end loop;
end $$;
