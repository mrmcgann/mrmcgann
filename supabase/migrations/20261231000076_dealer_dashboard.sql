-- The dealer dashboard, the Trade Me way (stage 2, part 2 of the ecosystem plan, docs/ecosystem-plan.md; Rory,
-- 20 December 2026: "Next", after dealer packages: the tools dealers get with their packages).
--
-- Trade Me's dealers run their stock and read their numbers in DealerBase: their stock and whether each is live, the
-- views, the most and least popular listings, how quickly stock sells against the market by price band, which listings
-- are about to become aged stock, the leads each brings, who views them and from where, how each listing does against
-- similar ones on the site (its Listing Performance Rating), and what buyers search for. Ours, for any business that
-- owns a store (a dealer package or the store on its own), worked out by the database from what it already keeps:
--  - Views by the day (lot_daily): bump_view() counts each listing's views a visitor a day, as lots.views does, by
--    Brisbane's day, and they're kept for two years.
--  - Calls (lot_calls): a member shown a seller's number (lot_phone()) is recorded once a listing a day, beside what's
--    already kept: emails to the seller (lot_enquiries), questions, watchlist adds, bidders and offers. These are the
--    leads. A business sees how many, never who.
--  - Similar listings (market_benchmarks, each night for the day before): for each category and price band, the middle
--    views a day of the live listings up 3 days or more over the 14 days to then, their photos and the words in their
--    descriptions, and the middle days from going live to sold over the year to then (shown with 5 sales or more).
--  - What buyers look at (market_demand, each night): the views and watchlist adds each make and model had that day,
--    by category and price band.
--  - Aged stock: a listing up for 60 days or more (45 to 59: nearly aged), as dealers commonly draw the line.
--  - dealer_dashboard(days), dealer_stock(days), dealer_market(days) and dealer_stock_csv(days), read as the store's
--    owner for the last 7, 14, 30 or 90 days, each set against the days before; me() says whether a member has a store
--    (has_store), for the menu.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Views by the day: counted as each view is (bump_view, the same one a visitor a day as lots.views)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.lot_daily (
  lot_id bigint not null references public.lots(id) on delete cascade,
  day date not null,
  views int not null default 0,
  primary key (lot_id, day)
);
alter table public.lot_daily enable row level security;
-- no policies: only the database's own functions read or write it

create or replace function public.bump_view(p_lot bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update lots set views = views + 1 where id = p_lot and status <> 'draft';
  if found then
    insert into lot_daily (lot_id, day, views) values (p_lot, (now() at time zone 'Australia/Brisbane')::date, 1)
      on conflict (lot_id, day) do update set views = lot_daily.views + 1;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Calls: a member shown a seller's number, once a listing a day (never the seller looking at their own)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.lot_calls (
  lot_id bigint not null references public.lots(id) on delete cascade,
  member uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  primary key (lot_id, member, day)
);
create index if not exists lot_calls_lot on public.lot_calls (lot_id, day);
alter table public.lot_calls enable row level security;
-- no policies: only lot_phone() writes it, and a business only ever sees how many

-- lot_phone() as migration 64 left it, now recording the call
create or replace function public.lot_phone(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; v_mobile text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' or not l.show_phone then
    raise exception 'phone_hidden:the seller''s number isn''t shown on this listing. Email them instead';
  end if;
  if not hit_rate_limit('phone:' || v_uid, 30, 3600) or not hit_rate_limit('phone-day:' || v_uid, 100, 86400) then
    raise exception 'phone_limit:that''s a lot of numbers for now. Try again later, or email the seller';
  end if;
  select mobile into v_mobile from profiles where id = l.seller_id and mobile_verified and not suspended;
  if coalesce(v_mobile, '') = '' then
    raise exception 'phone_hidden:the seller''s number isn''t shown on this listing. Email them instead';
  end if;
  if v_uid <> l.seller_id then
    insert into lot_calls (lot_id, member, day) values (p_lot, v_uid, (now() at time zone 'Australia/Brisbane')::date)
      on conflict do nothing;
  end if;
  return jsonb_build_object('phone', v_mobile);
end $$;

-- the nightly count of what was watched each day reads watchlist adds by when they were added
create index if not exists watchlist_created on public.watchlist (created_at);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The pieces: a listing's price for comparing, its price band, its description's words, and every sale
-- ---------------------------------------------------------------------------------------------------------------------
-- The price bands the reports compare by (a band is from one edge up to the next; the last has no top)
create or replace function public.dealer_band_edges() returns numeric[]
language sql immutable as $$ select array[0, 5000, 10000, 20000, 35000, 50000, 75000, 100000]::numeric[] $$;

create or replace function public.dealer_price_band(p numeric) returns int
language sql immutable as $$
  select case when p is null or p < 0 then null else width_bucket(p, dealer_band_edges()) - 1 end
$$;

-- A band's bottom and top (null for the last), for its words ("$10,000 to $19,999")
create or replace function public.dealer_band_range(p_band int) returns jsonb
language sql immutable as $$
  select case when p_band is null then null else jsonb_build_object('lo', (dealer_band_edges())[p_band + 1],
    'hi', case when p_band + 2 <= cardinality(dealer_band_edges()) then (dealer_band_edges())[p_band + 2] - 1 end) end
$$;

-- What a listing is priced at, for comparing it with others: what it sold for, its asking price, or its Buy Now, else
-- its bid or starting price
create or replace function public.dealer_price_of(l public.lots) returns numeric
language sql immutable as $$
  select case when l.status = 'sold' then coalesce(l.sold_price, l.current_bid)
              when l.method = 'classified' then l.asking_price
              else coalesce(l.buy_now_price, nullif(greatest(coalesce(l.current_bid, 0), coalesce(l.start_price, 0)), 0)) end
$$;

create or replace function public.dealer_words(p text) returns int
language sql immutable as $$
  select case when coalesce(btrim(p), '') = '' then 0 else coalesce(array_length(regexp_split_to_array(btrim(p), '\s+'), 1), 0) end
$$;

-- Every marketplace sale between two moments: an auction sold (at auction, by Buy Now or an accepted offer) when it
-- closed, or an asking price its seller marked sold when they did, with what it went for and when it first went live
create or replace function public.market_sales(p_from timestamptz, p_to timestamptz)
returns table (id bigint, seller_id uuid, category text, price numeric, published_at timestamptz, sold_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, l.seller_id, l.category, coalesce(l.sold_price, l.current_bid), l.published_at, coalesce(l.ends_at, l.updated_at)
    from lots l
   where l.status = 'sold' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
  union all
  select l.id, l.seller_id, l.category, l.asking_price, l.published_at, l.withdrawn_at
    from lots l join lot_private p on p.lot_id = l.id
   where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id
     and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Each night, for the day before: similar listings (market_benchmarks) and what buyers looked at (market_demand)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.market_benchmarks (
  day date not null,             -- worked out for the 14 days (views) and the 365 days (sales) to this day
  category text not null,
  band int not null,             -- dealer_price_band()
  listings int not null default 0,   -- live listings up 3 days or more
  views numeric,                 -- their middle views a day
  photos int,                    -- their middle number of photos and videos
  words int,                     -- the middle number of words in their descriptions
  sold int not null default 0,   -- sales in the year to the day
  days_to_sell numeric,          -- the middle days from going live to sold
  primary key (day, category, band)
);
alter table public.market_benchmarks enable row level security;

create table if not exists public.market_demand (
  day date not null,
  category text not null,
  band int not null,
  make text not null default '',
  model text not null default '',
  views int not null default 0,
  watches int not null default 0,
  primary key (day, category, band, make, model)
);
alter table public.market_demand enable row level security;
-- no policies on either: worked out by the clock, read through the dealer_ functions

create or replace function public.dealer_numbers_fill(p_day date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_day date := coalesce(p_day, (now() at time zone 'Australia/Brisbane')::date - 1);
  v_from timestamptz; v_to timestamptz; nb int; nd int; np int;
begin
  v_from := (v_day - 364)::timestamp at time zone 'Australia/Brisbane';
  v_to := (v_day + 1)::timestamp at time zone 'Australia/Brisbane';
  delete from market_benchmarks where day = v_day;
  insert into market_benchmarks (day, category, band, listings, views, photos, words, sold, days_to_sell)
  with live as (
    select l.id, l.category, dealer_price_band(dealer_price_of(l)) band, l.body,
           (l.published_at at time zone 'Australia/Brisbane')::date pd
      from lots l
     where l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
       and (l.published_at at time zone 'Australia/Brisbane')::date <= v_day - 2),
  per as (
    select v.category, v.band,
           (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id = v.id and d.day between greatest(v_day - 13, v.pd) and v_day)::numeric
             / least(14, v_day - v.pd + 1) vpd,
           lot_media_count(v.id) photos, dealer_words(v.body) words
      from live v where v.band is not null),
  seen as (
    select category, band, count(*)::int n, percentile_cont(0.5) within group (order by vpd) vpd,
           percentile_cont(0.5) within group (order by photos) photos, percentile_cont(0.5) within group (order by words) words
      from per group by category, band),
  sales as (
    select s.category, dealer_price_band(s.price) band, count(*)::int n,
           percentile_cont(0.5) within group (order by extract(epoch from s.sold_at - s.published_at) / 86400) days
      from market_sales(v_from, v_to) s where dealer_price_band(s.price) is not null group by 1, 2)
  select v_day, coalesce(a.category, b.category), coalesce(a.band, b.band), coalesce(a.n, 0), round(a.vpd::numeric, 2),
         round(a.photos)::int, round(a.words)::int, coalesce(b.n, 0), round(b.days::numeric, 1)
    from seen a full join sales b on b.category = a.category and b.band = a.band;
  get diagnostics nb = row_count;

  delete from market_demand where day = v_day;
  insert into market_demand (day, category, band, make, model, views, watches)
  select v_day, x.category, x.band, x.make, x.model, sum(x.views)::int, sum(x.watches)::int from (
    select l.category, dealer_price_band(dealer_price_of(l)) band, coalesce(btrim(l.make), '') make, coalesce(btrim(l.model), '') model,
           d.views, 0 watches
      from lot_daily d join lots l on l.id = d.lot_id
     where d.day = v_day and l.fees->>'pay_mode' = 'direct'
    union all
    select l.category, dealer_price_band(dealer_price_of(l)), coalesce(btrim(l.make), ''), coalesce(btrim(l.model), ''), 0, 1
      from watchlist w join lots l on l.id = w.lot_id
     where w.created_at >= v_day::timestamp at time zone 'Australia/Brisbane' and w.created_at < v_to and l.fees->>'pay_mode' = 'direct'
  ) x where x.band is not null
  group by x.category, x.band, x.make, x.model;
  get diagnostics nd = row_count;

  -- kept: a listing's days for two years, what was looked at for 400 days, similar listings for 60
  delete from lot_daily where day < v_day - 730;
  get diagnostics np = row_count;
  delete from market_demand where day < v_day - 400;
  delete from market_benchmarks where day < v_day - 60;
  return jsonb_build_object('day', v_day, 'benchmarks', nb, 'demand', nd, 'pruned', np);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The business's own numbers, read as its owner
-- ---------------------------------------------------------------------------------------------------------------------
-- The member asking, who must have a store (any plan, approved or not: it's their own data)
create or replace function public.dealer_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if not exists (select 1 from stores where owner_id = v_uid) then raise exception 'no_store'; end if;
  return v_uid;
end $$;

-- How many of each kind of view and lead the seller's listings had from one day to another (Brisbane's days)
create or replace function public.dealer_totals(p_seller uuid, p_slug text, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select id from lots where seller_id = p_seller and fees->>'pay_mode' = 'direct' and published_at is not null),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b),
  sold as (select s.price from market_sales((select a from span), (select b from span)) s where s.seller_id = p_seller)
  select jsonb_build_object(
    'views', (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id in (select id from mine) and d.day between p_from and p_to),
    'watchers', (select count(*) from watchlist w, span where w.lot_id in (select id from mine) and w.created_at >= span.a and w.created_at < span.b),
    'emails', (select count(*) from lot_enquiries e, span where e.lot_id in (select id from mine) and e.created_at >= span.a and e.created_at < span.b),
    'calls', (select count(*) from lot_calls c where c.lot_id in (select id from mine) and c.day between p_from and p_to),
    'questions', (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'bidders', (select count(distinct (b.lot_id, b.bidder_id)) from bids b, span where b.lot_id in (select id from mine) and b.created_at >= span.a and b.created_at < span.b),
    'offers', (select count(*) from offers o, span where o.lot_id in (select id from mine) and o.created_at >= span.a and o.created_at < span.b),
    'listed', (select count(*) from lots l, span where l.seller_id = p_seller and l.fees->>'pay_mode' = 'direct' and l.published_at >= span.a and l.published_at < span.b),
    'sold', (select count(*) from sold),
    'sold_value', (select coalesce(sum(price), 0) from sold),
    -- the store's own page, from the visits kept (90 days)
    'store_views', case when p_from >= (now() at time zone 'Australia/Brisbane')::date - 89 then
      (select count(*) from web_events e, span where e.kind = 'view' and e.path = '/stores/' || p_slug and e.at >= span.a and e.at < span.b) end)
$$;

-- Each day's views and leads, for the charts
create or replace function public.dealer_daily(p_seller uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select id from lots where seller_id = p_seller and fees->>'pay_mode' = 'direct' and published_at is not null),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b),
  days as (select generate_series(p_from, p_to, interval '1 day')::date d),
  v as (select day, sum(views) n from lot_daily where lot_id in (select id from mine) and day between p_from and p_to group by day),
  w as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from watchlist, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  e as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from lot_enquiries, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  c as (select day, count(*) n from lot_calls where lot_id in (select id from mine) and day between p_from and p_to group by day),
  q as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from lot_questions, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  b as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(distinct (lot_id, bidder_id)) n from bids, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  o as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from offers, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', days.d, 'views', coalesce(v.n, 0), 'watchers', coalesce(w.n, 0),
      'emails', coalesce(e.n, 0), 'calls', coalesce(c.n, 0), 'questions', coalesce(q.n, 0), 'bidders', coalesce(b.n, 0),
      'offers', coalesce(o.n, 0)) order by days.d), '[]'::jsonb)
    from days left join v on v.day = days.d left join w on w.day = days.d left join e on e.day = days.d left join c on c.day = days.d
         left join q on q.day = days.d left join b on b.day = days.d left join o on o.day = days.d
$$;

-- Who looked at the seller's listings: from which states, on what and from where (from the visits kept: 90 days),
-- never who. Visitors are counted a day each (a visitor's code changes every day).
create or replace function public.dealer_audience(p_seller uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select id from lots where seller_id = p_seller and fees->>'pay_mode' = 'direct' and published_at is not null),
  ev as (select e.visitor, (e.at at time zone 'Australia/Brisbane')::date as day, e.region, e.device, e.source from web_events e
          where e.kind = 'view' and e.lot_id in (select id from mine)
            and e.at >= p_from::timestamp at time zone 'Australia/Brisbane' and e.at < (p_to + 1)::timestamp at time zone 'Australia/Brisbane')
  select jsonb_build_object(
    'views', (select count(*) from ev),
    'visitors', (select count(*) from (select distinct day, visitor from ev) x),
    'regions', coalesce((select jsonb_object_agg(k, n) from (select coalesce(region, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'devices', coalesce((select jsonb_object_agg(k, n) from (select coalesce(device, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'sources', coalesce((select jsonb_object_agg(k, n) from (select coalesce(source, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'since', greatest(p_from, (now() at time zone 'Australia/Brisbane')::date - 89))
$$;

-- How a live listing is doing against similar ones (the same category and price band, up 3 days or more): its views a
-- day over the 14 days to the night's figures, against theirs (more: at least a quarter more; fewer: at least a quarter
-- fewer), and their photos and words, for what might help. Too new under 3 days; too few under 5 similar listings.
create or replace function public.dealer_rating(l public.lots, p_day date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_pd date; v_vpd numeric; b market_benchmarks%rowtype;
begin
  if l.status <> 'live' or l.published_at is null then return null; end if;
  v_pd := (l.published_at at time zone 'Australia/Brisbane')::date;
  if p_day is null then return jsonb_build_object('is', null, 'why', 'few'); end if;  -- no night's figures yet
  if p_day - v_pd + 1 < 3 then return jsonb_build_object('is', null, 'why', 'new'); end if;
  select * into b from market_benchmarks where day = p_day and category = l.category and band = dealer_price_band(dealer_price_of(l));
  if not found or b.listings < 5 then return jsonb_build_object('is', null, 'why', 'few'); end if;
  select coalesce(sum(d.views), 0)::numeric / least(14, p_day - v_pd + 1) into v_vpd
    from lot_daily d where d.lot_id = l.id and d.day between greatest(p_day - 13, v_pd) and p_day;
  return jsonb_build_object(
    'is', case when coalesce(b.views, 0) = 0 then case when v_vpd > 0 then 'above' else 'about' end
               when v_vpd >= b.views * 1.25 then 'above' when v_vpd <= b.views * 0.75 then 'below' else 'about' end,
    'mine', round(v_vpd, 1), 'similar', round(coalesce(b.views, 0), 1), 'listings', b.listings, 'photos', b.photos, 'words', b.words,
    'day', p_day);
end $$;

-- The dashboard: the period's numbers and the same days before, each day's, the store and its package, the stock
-- (live, drafts, aged and nearly aged) and the audience
create or replace function public.dealer_dashboard(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); s stores%rowtype; sp store_private%rowtype;
  v_to date := (now() at time zone 'Australia/Brisbane')::date; v_from date; v_bfrom date; v_bto date;
begin
  if p_days is null or p_days not in (7, 14, 30, 90) then raise exception 'dealer_days'; end if;
  v_from := v_to - (p_days - 1);
  v_bto := v_from - 1;
  v_bfrom := v_bto - (p_days - 1);
  select * into s from stores where owner_id = v_uid;
  select * into sp from store_private where store_id = s.id;
  return jsonb_build_object(
    'period', jsonb_build_object('days', p_days, 'from', v_from, 'to', v_to),
    'before', jsonb_build_object('from', v_bfrom, 'to', v_bto),
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s), 'plan', coalesce(sp.plan, 'store'),
      'limit', sp.listing_limit, 'used', dealer_used(v_uid), 'next_plan', sp.next_plan, 'next_limit', sp.next_limit,
      'next_from', sp.next_from, 'paid_until', s.paid_until),
    'totals', dealer_totals(v_uid, s.slug, v_from, v_to),
    'was', dealer_totals(v_uid, s.slug, v_bfrom, v_bto),
    'daily', dealer_daily(v_uid, v_from, v_to),
    'stock', (select jsonb_build_object('live', count(*) filter (where status = 'live'),
        'drafts', count(*) filter (where status in ('draft', 'scheduled')),
        'aged', count(*) filter (where status = 'live' and age >= 60),
        'soon', count(*) filter (where status = 'live' and age >= 45 and age < 60),
        'aged_days', 60, 'soon_days', 45)
      from (select status, v_to - (published_at at time zone 'Australia/Brisbane')::date age from lots
             where seller_id = v_uid and (fees->>'pay_mode' = 'direct' or (fees is null and platform_mode()))
               and status in ('draft', 'scheduled', 'live')) x),
    'audience', dealer_audience(v_uid, v_from, v_to));
end $$;

-- The stock: every listing of the business (as My listings, without a relist they said no to or a draft they deleted;
-- a listing's fees are only locked when it goes live, so in the marketplace a draft without them is the business's too),
-- live and waiting first, then those that ended in the last 90 days, each with its numbers for the period, how long
-- it's been up, whether it's aged, its photos and words, and how it's doing against similar listings
create or replace function public.dealer_stock(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_to date := (now() at time zone 'Australia/Brisbane')::date; v_from date; v_bench date;
  v_a timestamptz; v_b timestamptz; v_platform boolean := platform_mode();
begin
  if p_days is null or p_days not in (7, 14, 30, 90) then raise exception 'dealer_days'; end if;
  v_from := v_to - (p_days - 1);
  v_a := v_from::timestamp at time zone 'Australia/Brisbane';
  v_b := (v_to + 1)::timestamp at time zone 'Australia/Brisbane';
  select max(day) into v_bench from market_benchmarks;
  return coalesce((select jsonb_agg(r.doc order by r.is_open desc, r.since_at desc, r.id desc) from (
    select l.id, l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') is_open, coalesce(l.published_at, l.created_at) since_at,
      jsonb_build_object(
        'id', l.id, 'title', l.title, 'category', l.category, 'make', l.make, 'model', l.model, 'year', l.year,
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
        'calls', (select count(*) from lot_calls c where c.lot_id = l.id and c.day between v_from and v_to),
        'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.created_at >= v_a and q.created_at < v_b),
        'bidders', (select count(distinct b.bidder_id) from bids b where b.lot_id = l.id and b.created_at >= v_a and b.created_at < v_b),
        'offers', (select count(*) from offers o where o.lot_id = l.id and o.created_at >= v_a and o.created_at < v_b),
        'photos', lot_media_count(l.id), 'words', dealer_words(l.body),
        'ended', case when l.status = 'cancelled' then seller_lot_ended(l.id) end,
        'rating', dealer_rating(l, v_bench)) doc
      from lots l
     where l.seller_id = v_uid and (l.fees->>'pay_mode' = 'direct' or (l.fees is null and v_platform))
       and not (l.status = 'cancelled' and (l.relisted_from is not null or l.starts_at is null))
       and (l.status in ('draft', 'scheduled', 'live', 'referred', 'offers')
            or coalesce(l.withdrawn_at, l.ends_at, l.updated_at) >= now() - interval '90 days')
     order by 2 desc, 3 desc, 1 desc limit 1000) r), '[]'::jsonb);
end $$;

-- The market around the business: how quickly its stock sells against similar listings by category and price band
-- (the year to now; the market's with 5 sales or more), what buyers searched for (the filters, never typed words, with
-- 3 searches or more), and which makes and models and price bands were looked at most in its categories
create or replace function public.dealer_market(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
    'sell', (with s as (select * from market_sales(now() - interval '365 days', now() + interval '1 second') where seller_id = v_uid)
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
end $$;

-- The stock as a spreadsheet: the database's own cells (Sheets.cs and toCsv() write them)
create or replace function public.dealer_stock_csv(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rows jsonb := dealer_stock(p_days);
begin
  return jsonb_build_object(
    'name', 'tyrebiter-stock-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Listing', 'Title', 'Status', 'How it''s sold', 'Price', 'Days listed', 'Views (last ' || p_days || ' days)',
      'Views (all time)', 'Watchers', 'Emails', 'Calls', 'Questions', 'Bidders', 'Offers', 'Photos and videos', 'Words in the description',
      'Covered by your dealer package', 'Against similar listings'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        r->>'id', r->>'title',
        case r->>'status' when 'draft' then 'Draft' when 'scheduled' then 'Scheduled' when 'live' then 'Live'
          when 'referred' then 'Waiting on your decision' when 'offers' then 'Taking offers' when 'sold' then 'Sold'
          when 'passed' then 'Didn''t sell'
          else case r->>'ended' when 'sold' then 'Sold' when 'package' then 'Came down with your dealer package'
                                when 'staff' then 'Taken down by Tyrebiter' when 'taken' then 'Taken down' else 'Ended' end end,
        case when r->>'method' = 'classified' then 'Asking price' else 'Auction' end,
        trim_scale((r->>'price')::numeric)::text, r->>'age', r->>'views', r->>'views_total', r->>'watchers', r->>'emails', r->>'calls',
        r->>'questions', r->>'bidders', r->>'offers', r->>'photos', r->>'words',
        case when (r->>'covered')::boolean then 'Yes' else 'No' end,
        case r->'rating'->>'is' when 'above' then 'More views than similar listings' when 'about' then 'About the same views as similar listings'
          when 'below' then 'Fewer views than similar listings'
          else case r->'rating'->>'why' when 'new' then 'Too new to compare' when 'few' then 'Not enough similar listings to compare' end end)
        order by e.ord) from jsonb_array_elements(v_rows) with ordinality e(r, ord)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. me(), as migration 51 left it, saying whether the member has a store (the dealer dashboard's menu item)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'is_creator', exists (select 1 from creators c where c.user_id = p.id),
    'has_store', exists (select 1 from stores s where s.owner_id = p.id),
    'terms_current', p.terms_version is not distinct from (select value->>'buyer_version' from settings where key = 'terms'),
    'pay_mode', pay_mode(),
    'marketplace', platform_mode(),
    'authenticated', p.authenticated_at is not null,
    'balance', balance_of(p.id),
    'payment_ok', case pay_mode() when 'deposit' then deposit_balance(p.id) >= deposit_for(1)
                                  when 'card' then p.payment_method_id is not null
                                  when 'hold' then card_ok(p)
                                  when 'direct' then p.authenticated_at is not null
                                  else true end,
    'card_expired', p.payment_method_id is not null and not card_ok(p),
    'deposit', case when pay_mode() = 'deposit' then deposit_summary(p.id) end)
  from profiles p where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.bump_view(bigint) from public, anon, authenticated;
grant execute on function public.bump_view(bigint) to service_role;
revoke all on function public.lot_phone(bigint) from public, anon;
grant execute on function public.lot_phone(bigint) to authenticated, service_role;
revoke all on function public.market_sales(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.market_sales(timestamptz, timestamptz) to service_role;
revoke all on function public.dealer_numbers_fill(date) from public, anon, authenticated;
grant execute on function public.dealer_numbers_fill(date) to service_role;
revoke all on function public.dealer_owner() from public, anon, authenticated;
revoke all on function public.dealer_totals(uuid, text, date, date) from public, anon, authenticated;
revoke all on function public.dealer_daily(uuid, date, date) from public, anon, authenticated;
revoke all on function public.dealer_audience(uuid, date, date) from public, anon, authenticated;
revoke all on function public.dealer_rating(public.lots, date) from public, anon, authenticated;
grant execute on function public.dealer_owner() to service_role;
grant execute on function public.dealer_totals(uuid, text, date, date) to service_role;
grant execute on function public.dealer_daily(uuid, date, date) to service_role;
grant execute on function public.dealer_audience(uuid, date, date) to service_role;
grant execute on function public.dealer_rating(public.lots, date) to service_role;
revoke all on function public.dealer_dashboard(int) from public, anon;
revoke all on function public.dealer_stock(int) from public, anon;
revoke all on function public.dealer_market(int) from public, anon;
revoke all on function public.dealer_stock_csv(int) from public, anon;
grant execute on function public.dealer_dashboard(int) to authenticated, service_role;
grant execute on function public.dealer_stock(int) to authenticated, service_role;
grant execute on function public.dealer_market(int) to authenticated, service_role;
grant execute on function public.dealer_stock_csv(int) to authenticated, service_role;
revoke all on function public.me() from public, anon;
grant execute on function public.me() to authenticated, service_role;
