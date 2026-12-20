-- Stock uploads and dealer feeds, the DealerBase way (stage 2, part 3 of the ecosystem plan, docs/ecosystem-plan.md;
-- register section 31; Rory, 20 December 2026: "Next", after the dealer dashboard).
--
-- Trade Me's dealers load their stock into DealerBase themselves or from their own dealer software, which "talks" to it:
-- each vehicle is matched by the dealer's stock number, its photos come from web addresses, and what's no longer in the
-- feed comes down. Ours, for a business with a dealer package:
--  - A file (a CSV spreadsheet, uploaded on the dealer dashboard, sent by the dealer's software with the store's feed
--    key, or read from an address the software keeps it at, each hour). Each row is a listing with an asking price,
--    matched by its stock number (lots.stock_ref: one open listing a stock number for each seller). The API reads and
--    checks the file with List an item's own rules (Words/Stock.cs, Words/ListItem.cs) and works out what changes: a
--    listing to add, one to change, one to take down (marked sold in the file, or, if the business chose, no longer in
--    it). Nothing is taken down by a feed that leaves out more than half its listings (more than 5).
--  - Bringing it in (stock_imports: what the check decided, applied in order and recorded as it goes, so a big file
--    finishes on the clock if it can't in one request): a new listing is made as List an item makes one, its seller
--    declarations the business accepted once in its stock settings (stock_feeds), covered by its dealer package (with
--    no room left, a row waits for the next file); a change goes through seller_edit_listing(), as one made by hand.
--  - Photos (stock_photos): fetched from their addresses by the API on the clock, cleaned and kept as any listing's are;
--    a new listing goes live once its photos are in (or couldn't be brought in).
--  - Also: migration 76 counted the words of a listing's description in lots.body (the old body type); the description
--    is lots.take. And a race in apply_listing_plan() (migration 75): two listings could both see the last place in a
--    package, and the second be recorded as free; the package's lock is now taken before the quote.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The dealer dashboard counts the description's words (lots.take), and lists each listing's stock number
-- ---------------------------------------------------------------------------------------------------------------------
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
    select l.id, l.category, dealer_price_band(dealer_price_of(l)) band, l.take,
           (l.published_at at time zone 'Australia/Brisbane')::date pd
      from lots l
     where l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
       and (l.published_at at time zone 'Australia/Brisbane')::date <= v_day - 2),
  per as (
    select v.category, v.band,
           (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id = v.id and d.day between greatest(v_day - 13, v.pd) and v_day)::numeric
             / least(14, v_day - v.pd + 1) vpd,
           lot_media_count(v.id) photos, dealer_words(v.take) words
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
        'calls', (select count(*) from lot_calls c where c.lot_id = l.id and c.day between v_from and v_to),
        'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.created_at >= v_a and q.created_at < v_b),
        'bidders', (select count(distinct b.bidder_id) from bids b where b.lot_id = l.id and b.created_at >= v_a and b.created_at < v_b),
        'offers', (select count(*) from offers o where o.lot_id = l.id and o.created_at >= v_a and o.created_at < v_b),
        'photos', lot_media_count(l.id), 'words', dealer_words(l.take),
        'ended', case when l.status = 'cancelled' then seller_lot_ended(l.id) end,
        'rating', dealer_rating(l, v_bench)) doc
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
      'Views (all time)', 'Watchers', 'Emails', 'Calls', 'Questions', 'Bidders', 'Offers', 'Photos and videos', 'Words in the description',
      'Covered by your dealer package', 'Against similar listings'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        r->>'id', coalesce(r->>'stock_ref', ''), r->>'title',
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
-- 2. Stock numbers: a listing's own number in its seller's stock, one open listing a number
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists stock_ref text;
alter table public.lots add column if not exists stock_photo_urls text[];
alter table public.lots add column if not exists stock_ended timestamptz;
alter table public.lots drop constraint if exists lots_stock_ref;
alter table public.lots add constraint lots_stock_ref check (
  stock_ref is null or (char_length(stock_ref) between 1 and 40 and stock_ref = btrim(stock_ref) and stock_ref !~ '[[:cntrl:]]'));
create unique index if not exists lots_stock_ref_open on public.lots (seller_id, lower(stock_ref))
  where stock_ref is not null and status in ('draft', 'scheduled', 'live');
create index if not exists lots_stock_ref_seller on public.lots (seller_id, lower(stock_ref)) where stock_ref is not null;
-- where a photo came from (a stock file's web address; null for one added by hand)
alter table public.lot_photos add column if not exists source_url text;

-- Listing one again (relist_core copies every column): it keeps its stock number unless another open listing has it now,
-- and it wasn't taken down by a file
create or replace function public.lot_stock_ref_relist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.relisted_from is not null then
    new.stock_ended := null;
    if new.stock_ref is not null and exists (select 1 from lots x where x.seller_id = new.seller_id and lower(x.stock_ref) = lower(new.stock_ref)
                                               and x.status in ('draft', 'scheduled', 'live') and x.id <> new.id) then
      new.stock_ref := null;
      new.stock_photo_urls := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lot_stock_ref_relist on public.lots;
create trigger lot_stock_ref_relist before insert on public.lots for each row execute function public.lot_stock_ref_relist();
revoke all on function public.lot_stock_ref_relist() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A business's stock settings and feed, its files as they're brought in, and the photos waiting to come in.
--    Server only (no policies): the API reads and writes them through the functions below.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.stock_feeds (
  store_id bigint primary key references public.stores(id) on delete cascade,
  -- where a row without a place is (the yard)
  suburb text check (suburb is null or char_length(suburb) between 2 and 60),
  state text check (state is null or state in ('QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT')),
  postcode text check (postcode is null or postcode ~ '^[0-9]{4}$'),
  -- registered for GST: its prices include GST
  gst boolean,
  -- a feed's listings that are no longer in it come down
  remove_missing boolean not null default true,
  -- the address its software keeps the file at (read each hour), and the key its software sends a file with (a hash)
  feed_url text check (feed_url is null or (feed_url ~ '^https://' and char_length(feed_url) <= 500)),
  key_hash text unique,
  key_hint text check (key_hint is null or char_length(key_hint) <= 8),
  key_made_at timestamptz,
  -- the stock declarations (DEALER_STOCK_ACKS), accepted once for every listing a file makes, at the seller terms' version
  acks text[],
  acks_version text,
  acks_at timestamptz,
  acks_by uuid,
  pulled_at timestamptz,
  pull_problem text check (pull_problem is null or char_length(pull_problem) <= 300),
  last_import bigint,
  updated_at timestamptz not null default now()
);
alter table public.stock_feeds enable row level security;

create table if not exists public.stock_imports (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  seller_id uuid not null,
  by_member uuid,
  source text not null check (source in ('upload', 'push', 'pull')),
  file_name text check (file_name is null or char_length(file_name) <= 200),
  remove_missing boolean not null default false,
  status text not null default 'running' check (status in ('running', 'done', 'stopped')),
  -- what the check decided, in order: [{ act: add | change | down, n (the file's row), ref, lot?, row?, photos?, sold? }]
  actions jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array'),
  total int not null default 0,
  next int not null default 0,
  claims int not null default 0,
  lease_until timestamptz,
  -- the check's counts, what bringing it in did, and each row that had a problem: [{ n, ref, title, why } | { lot, code }]
  checked jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  problems jsonb not null default '[]'::jsonb check (jsonb_typeof(problems) = 'array'),
  ip text,
  user_agent text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.stock_imports enable row level security;
-- one at a time for a business
create unique index if not exists stock_imports_running on public.stock_imports (store_id) where status = 'running';
create index if not exists stock_imports_seller on public.stock_imports (seller_id, id desc);

create table if not exists public.stock_photos (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots(id) on delete cascade,
  import_id bigint references public.stock_imports(id) on delete set null,
  url text not null check (url ~ '^https://' and char_length(url) <= 2000),
  sort int not null,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'failed', 'dropped')),
  why text check (why is null or why in ('not_image', 'too_big', 'address', 'unreachable', 'status', 'limit')),
  tries int not null default 0,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.stock_photos enable row level security;
create index if not exists stock_photos_waiting on public.stock_photos (id) where status = 'waiting';
create index if not exists stock_photos_lot on public.stock_photos (lot_id, status);
create index if not exists stock_photos_import on public.stock_photos (import_id, status);

revoke all on table public.stock_feeds, public.stock_imports, public.stock_photos from public, anon, authenticated;
grant select, insert, update, delete on table public.stock_feeds, public.stock_imports, public.stock_photos to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. What a file is compared with
-- ---------------------------------------------------------------------------------------------------------------------
-- The listing columns a stock file writes: List an item's (ListItem.ListingRow, src/lib/listItem.ts listingRow()), and
-- nothing else
create or replace function public.stock_row_columns() returns text[]
language sql immutable set search_path = public as $$
  select array['method', 'asking_price', 'near_offer', 'show_phone', 'category', 'kind', 'vehicle_type', 'backdrop', 'title', 'subtitle',
    'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg',
    'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'suburb', 'state', 'postcode', 'start_price',
    'buy_now_price', 'run_days', 'end_hour', 'pickup', 'shipping', 'ship_arrange', 'pay_methods', 'pay_note']
$$;

-- A member who loads stock: their store, its package and how many it covers now, their stock settings (never the key),
-- and what stops them, if anything: no store, no dealer package on show, an account that can't list, or settings to
-- finish (p_version: the seller terms' version the declarations must have been accepted at)
create or replace function public.stock_store(p_seller uuid, p_version text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s stores%rowtype; p store_private%rowtype; f stock_feeds%rowtype; pr profiles%rowtype; v_cant text; v_package boolean;
begin
  select * into s from stores where owner_id = p_seller;
  if not found then return jsonb_build_object('cant', 'no_store'); end if;
  select * into p from store_private where store_id = s.id;
  select * into f from stock_feeds where store_id = s.id;
  select * into pr from profiles where id = p_seller;
  v_package := coalesce(p.plan, 'store') <> 'store' and store_live(s);
  v_cant := case
    when not v_package then 'no_package'
    when coalesce(pr.suspended, false) then 'suspended'
    when pr.authenticated_at is null then 'not_authenticated'
    when (select coalesce(sum(amount), 0) from balance_entries where user_id = p_seller) < 0 then 'in_debt'
    when f.gst is null then 'gst'
    when f.acks is null or f.acks_version is distinct from p_version then 'acks' end;
  return jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'abn', s.abn, 'live', store_live(s), 'package', v_package,
    'tier', case when v_package then p.plan end, 'limit', case when v_package then p.listing_limit end, 'used', dealer_used(p_seller),
    'owner', coalesce(nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''), s.name),
    'cant', v_cant,
    'settings', jsonb_build_object('suburb', f.suburb, 'state', f.state, 'postcode', f.postcode, 'gst', f.gst, 'remove_missing', coalesce(f.remove_missing, true),
      'feed_url', f.feed_url, 'key_hint', f.key_hint, 'key_made_at', f.key_made_at, 'acks', to_jsonb(f.acks), 'acks_version', f.acks_version,
      'acks_at', f.acks_at, 'pulled_at', f.pulled_at, 'pull_problem', f.pull_problem, 'last_import', f.last_import));
end $$;

-- The member's open listings from their stock files, as the API compares a file with them: each listing's row, and how
-- many of its photos are still to come in
create or replace function public.stock_current(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'))
           order by l.id), '[]'::jsonb)
    from lots l where l.seller_id = p_seller and l.stock_ref is not null and l.status in ('draft', 'scheduled', 'live')
$$;

-- Stock numbers a file can't list again (for p_days after): the latest listing with each was taken down by hand or
-- marked sold on Tyrebiter, or by our team, and nothing open has the number now. (One a file took down, or one that
-- came down with the dealer package, can be listed again.)
create or replace function public.stock_ended(p_seller uuid, p_days int) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(x.ref, jsonb_build_object('lot', x.id, 'by', x.by, 'at', x.withdrawn_at)), '{}'::jsonb) from (
    select distinct on (lower(l.stock_ref)) lower(l.stock_ref) ref, l.id, l.withdrawn_at, l.stock_ended,
           case when p.withdrawn_by is null and p.withdrawn_reason like 'Dealer package: %' then 'package'
                when p.withdrawn_by is not distinct from l.seller_id then case when p.withdrawn_reason = 'Sold' then 'sold' else 'taken' end
                else 'staff' end by
      from lots l left join lot_private p on p.lot_id = l.id
     where l.seller_id = p_seller and l.stock_ref is not null and l.status = 'cancelled' and l.withdrawn_at is not null
       and l.withdrawn_at > now() - make_interval(days => greatest(coalesce(p_days, 30), 0))
     order by lower(l.stock_ref), l.withdrawn_at desc) x
   where x.stock_ended is null and x.by <> 'package'
     and not exists (select 1 from lots o where o.seller_id = p_seller and lower(o.stock_ref) = x.ref and o.status in ('draft', 'scheduled', 'live'))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The stock settings and the feed's key
-- ---------------------------------------------------------------------------------------------------------------------
-- Saved as the owner sends them (the API checks each first); the declarations only when they're sent, all of them
create or replace function public.stock_settings_save(p_seller uuid, p_suburb text, p_state text, p_postcode text, p_gst boolean,
  p_remove boolean, p_feed_url text, p_acks text[], p_version text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_store bigint; f stock_feeds%rowtype;
begin
  select id into v_store from stores where owner_id = p_seller;
  if v_store is null then raise exception 'no_store'; end if;
  insert into stock_feeds (store_id) values (v_store) on conflict (store_id) do nothing;
  select * into f from stock_feeds where store_id = v_store for update;
  update stock_feeds set suburb = nullif(btrim(p_suburb), ''), state = nullif(p_state, ''), postcode = nullif(btrim(p_postcode), ''),
         gst = p_gst, remove_missing = coalesce(p_remove, true), feed_url = nullif(btrim(p_feed_url), ''),
         -- a new address is read soon
         pulled_at = case when nullif(btrim(p_feed_url), '') is distinct from f.feed_url then null else pulled_at end,
         pull_problem = case when nullif(btrim(p_feed_url), '') is distinct from f.feed_url then null else pull_problem end,
         acks = case when p_acks is not null then p_acks else acks end,
         acks_version = case when p_acks is not null then p_version else acks_version end,
         acks_at = case when p_acks is not null then now() else acks_at end,
         acks_by = case when p_acks is not null then p_seller else acks_by end,
         updated_at = now()
   where store_id = v_store;
  return stock_store(p_seller, p_version);
end $$;

-- A new key for the feed (its hash and last characters), or none
create or replace function public.stock_feed_key(p_seller uuid, p_hash text, p_hint text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_store bigint;
begin
  select id into v_store from stores where owner_id = p_seller;
  if v_store is null then raise exception 'no_store'; end if;
  insert into stock_feeds (store_id) values (v_store) on conflict (store_id) do nothing;
  update stock_feeds set key_hash = p_hash, key_hint = case when p_hash is null then null else p_hint end,
         key_made_at = case when p_hash is null then null else now() end, updated_at = now()
   where store_id = v_store;
  return p_hash is not null;
end $$;

-- Whose feed a key is
create or replace function public.stock_feed_by_key(p_hash text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', f.store_id, 'seller', s.owner_id)
    from stock_feeds f join stores s on s.id = f.store_id where p_hash is not null and f.key_hash = p_hash
$$;

-- The feeds to read now: an address, not read for p_hours, nothing being brought in
create or replace function public.stock_feeds_due(p_hours numeric) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('store', f.store_id, 'seller', s.owner_id, 'url', f.feed_url) order by f.pulled_at nulls first), '[]'::jsonb)
    from stock_feeds f join stores s on s.id = f.store_id
   where f.feed_url is not null and (f.pulled_at is null or f.pulled_at < now() - make_interval(secs => coalesce(p_hours, 1) * 3600))
     and not exists (select 1 from stock_imports i where i.store_id = f.store_id and i.status = 'running')
$$;

create or replace function public.stock_feed_pulled(p_store bigint, p_problem text) returns void
language sql security definer set search_path = public as $$
  update stock_feeds set pulled_at = now(), pull_problem = left(p_problem, 300) where store_id = p_store
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Bringing a file in: started with what the check decided, claimed by whoever applies it (the request, else the
--    clock), recorded as it goes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_import_start(p_store bigint, p_seller uuid, p_by uuid, p_source text, p_name text, p_remove boolean,
  p_actions jsonb, p_checked jsonb, p_problems jsonb, p_ip text, p_agent text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  begin
    insert into stock_imports (store_id, seller_id, by_member, source, file_name, remove_missing, actions, total, checked, problems, ip, user_agent)
    values (p_store, p_seller, p_by, p_source, left(p_name, 200), coalesce(p_remove, false), coalesce(p_actions, '[]'::jsonb),
            jsonb_array_length(coalesce(p_actions, '[]'::jsonb)), coalesce(p_checked, '{}'::jsonb), coalesce(p_problems, '[]'::jsonb),
            left(p_ip, 100), left(p_agent, 300))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'stock_running';
  end;
  insert into stock_feeds (store_id) values (p_store) on conflict (store_id) do nothing;
  update stock_feeds set last_import = v_id where store_id = p_store;
  return v_id;
end $$;

-- A file to work on for the next two minutes, if nobody else is: what's left of it. One claimed 20 times stops.
create or replace function public.stock_import_claim(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i stock_imports%rowtype;
begin
  update stock_imports set lease_until = now() + interval '2 minutes', claims = claims + 1
   where id = p_id and status = 'running' and (lease_until is null or lease_until < now())
  returning * into i;
  if not found then return null; end if;
  if i.claims > 20 then
    update stock_imports set status = 'stopped', finished_at = now(), lease_until = null,
           problems = problems || jsonb_build_array(jsonb_build_object('code', 'stopped')) where id = p_id;
    return null;
  end if;
  return jsonb_build_object('id', i.id, 'store', i.store_id, 'seller', i.seller_id, 'source', i.source, 'remove', i.remove_missing,
    'next', i.next, 'actions', (select coalesce(jsonb_agg(a order by n), '[]'::jsonb) from jsonb_array_elements(i.actions) with ordinality e(a, n) where n > i.next));
end $$;

-- How far it's got: the next action, what was done (added to the counts), the problems met; done once there's no more
create or replace function public.stock_import_step(p_id bigint, p_next int, p_add jsonb, p_problems jsonb, p_done boolean) returns void
language sql security definer set search_path = public as $$
  update stock_imports set next = greatest(next, p_next),
    result = (select coalesce(jsonb_object_agg(k, coalesce((result->>k)::int, 0) + coalesce((p_add->>k)::int, 0)), '{}'::jsonb)
                from (select jsonb_object_keys(result) union select jsonb_object_keys(coalesce(p_add, '{}'::jsonb))) ks(k)),
    problems = problems || coalesce(p_problems, '[]'::jsonb),
    lease_until = case when p_done then null else now() + interval '2 minutes' end,
    status = case when p_done then 'done' else status end,
    finished_at = case when p_done then now() else finished_at end
  where id = p_id and status = 'running'
$$;

-- Given up (a request's time ran out): the clock carries on from where it got to
create or replace function public.stock_import_release(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update stock_imports set lease_until = null where id = p_id and status = 'running'
$$;

-- The files still being brought in that nobody is working on
create or replace function public.stock_imports_due() returns bigint[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(id order by id), '{}') from stock_imports where status = 'running' and (lease_until is null or lease_until < now())
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. A row's listing: added, changed or taken down. These run as their caller (the API, as the server), so a listing
--    goes live through every check a listing made by hand does.
-- ---------------------------------------------------------------------------------------------------------------------
-- Live, or left as a draft with why (recorded on the file)
create or replace function public.stock_publish(p_lot bigint, p_import bigint) returns text
language plpgsql set search_path = public as $$
begin
  update lots set status = 'live' where id = p_lot and status = 'draft';
  return 'live';
exception when raise_exception then
  update stock_imports set problems = problems || jsonb_build_array(jsonb_build_object('lot', p_lot, 'code', left(sqlerrm, 300))) where id = p_import;
  return 'draft';
end $$;

-- A new listing: made as List an item makes one (the row's columns only), the business's declarations recorded for it,
-- covered by its dealer package ('stock_full' when there's no room: nothing is kept), its photos queued; live straight
-- away if it has none
create or replace function public.stock_add(p_import bigint, p_seller uuid, p_ref text, p_row jsonb, p_photos text[]) returns jsonb
language plpgsql set search_path = public as $$
declare
  s stores%rowtype; f stock_feeds%rowtype; i stock_imports%rowtype; v_id bigint; v_cols text; v_name text; v_urls text[]; v_state text := 'photos';
begin
  select * into s from stores where owner_id = p_seller;
  if not found then raise exception 'no_store'; end if;
  select * into f from stock_feeds where store_id = s.id;
  if f.acks is null or f.gst is null then raise exception 'stock_settings'; end if;
  select * into i from stock_imports where id = p_import;
  -- one open listing a stock number, and the package's last place never taken twice
  perform pg_advisory_xact_lock(hashtext('dealer:' || p_seller::text));
  if exists (select 1 from lots where seller_id = p_seller and lower(stock_ref) = lower(p_ref) and status in ('draft', 'scheduled', 'live')) then
    raise exception 'stock_listed';
  end if;
  select string_agg(format('%I', k), ', ' order by k) into v_cols from jsonb_object_keys(p_row) k where k = any (stock_row_columns());
  if v_cols is null or p_row->>'method' is distinct from 'classified' then raise exception 'stock_row'; end if;
  execute format('insert into lots (%s, status, seller_id, stock_ref, disclosures, gst_status) select %s, %L, $2, $3, $4, $5 from jsonb_populate_record(null::lots, $1) returning id',
                 v_cols, v_cols, 'draft')
    into v_id using p_row, p_seller, p_ref, jsonb_build_object('business', 'yes'), case when f.gst then 'inc' else 'private' end;
  select coalesce(nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), ''), s.name) into v_name from profiles where id = p_seller;
  insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures, gst_registered, abn, owner_type, acknowledgements, ip, user_agent)
  values (v_id, p_seller, 'stock-' || f.acks_version, coalesce(v_name, s.name), jsonb_build_object('listing_fee', 0),
          jsonb_build_object('business', 'yes', 'stock_file', p_import, 'accepted_at', f.acks_at), coalesce(f.gst, false), s.abn, 'company',
          f.acks, i.ip, i.user_agent);
  begin
    perform apply_listing_plan(v_id, p_seller, null);
  exception when raise_exception then
    if sqlerrm like 'fee_due:%' then raise exception 'stock_full'; end if;
    raise;
  end;
  v_urls := array(select u from unnest(coalesce(p_photos, '{}'::text[])) with ordinality t(u, o) order by o limit lot_media_max(v_id));
  insert into stock_photos (lot_id, import_id, url, sort) select v_id, p_import, u, o - 1 from unnest(v_urls) with ordinality t(u, o);
  update lots set stock_photo_urls = coalesce(p_photos, '{}'::text[]) where id = v_id;
  if cardinality(v_urls) = 0 then v_state := stock_publish(v_id, p_import); end if;
  return jsonb_build_object('id', v_id, 'state', v_state);
end $$;

-- A listing's photos as its file now lists them: the file's first, in its order (as many as the listing can have beside
-- any added by hand); what the file no longer has goes (the stored files' paths come back to be removed); what's new is
-- queued
create or replace function public.stock_photos_set(p_import bigint, p_lot bigint, p_urls text[]) returns text[]
language plpgsql set search_path = public as $$
declare v_room int; v_urls text[]; v_gone text[];
begin
  v_room := lot_media_max(p_lot) - (lot_media_count(p_lot) - (select count(*) from lot_photos where lot_id = p_lot and source_url is not null)::int);
  v_urls := array(select u from unnest(coalesce(p_urls, '{}'::text[])) with ordinality t(u, o) order by o limit greatest(v_room, 0));
  with gone as (delete from lot_photos where lot_id = p_lot and source_url is not null and not (source_url = any (v_urls)) returning path)
  select coalesce(array_agg(path), '{}') into v_gone from gone;
  update stock_photos set status = 'dropped', done_at = now(), lease_until = null where lot_id = p_lot and status = 'waiting' and not (url = any (v_urls));
  update lot_photos p set sort = t.o - 1 from unnest(v_urls) with ordinality t(u, o) where p.lot_id = p_lot and p.source_url = t.u;
  update stock_photos q set sort = t.o - 1 from unnest(v_urls) with ordinality t(u, o) where q.lot_id = p_lot and q.status = 'waiting' and q.url = t.u;
  insert into stock_photos (lot_id, import_id, url, sort)
  select p_lot, p_import, t.u, t.o - 1 from unnest(v_urls) with ordinality t(u, o)
   where not exists (select 1 from lot_photos p where p.lot_id = p_lot and p.source_url = t.u)
     and not exists (select 1 from stock_photos q where q.lot_id = p_lot and q.status = 'waiting' and q.url = t.u);
  -- photos added by hand follow the file's
  update lot_photos p set sort = cardinality(v_urls) + x.n - 1
    from (select id, row_number() over (order by sort, id) n from lot_photos where lot_id = p_lot and source_url is null) x
   where p.id = x.id;
  -- the file's whole list, as it's compared next time
  update lots set stock_photo_urls = coalesce(p_urls, '{}'::text[]) where id = p_lot;
  return v_gone;
end $$;

-- A change from the file: a live listing through seller_edit_listing() (as a change made by hand: what it was listed
-- under stays, and a key fact changed is shown and told), one waiting for its photos as List an item saves a draft;
-- p_row null keeps its details, p_photos null its photos
create or replace function public.stock_change(p_import bigint, p_seller uuid, p_lot bigint, p_row jsonb, p_photos text[]) returns jsonb
language plpgsql set search_path = public as $$
declare l lots%rowtype; v_cols text; v_gone text[] := '{}'; v_state text;
begin
  select * into l from lots where id = p_lot and seller_id = p_seller and stock_ref is not null for update;
  if not found or l.status not in ('draft', 'scheduled', 'live') then raise exception 'stock_gone'; end if;
  if p_row is not null then
    if l.status = 'live' then
      perform seller_edit_listing(p_lot, p_seller, p_row, null, null);
    else
      select string_agg(format('%I', k), ', ' order by k) into v_cols from jsonb_object_keys(p_row) k
       where k = any (stock_row_columns()) and k not in ('method', 'category', 'state');
      if v_cols is not null then
        execute format('update lots set (%s) = (select %s from jsonb_populate_record(null::lots, $1)), updated_at = now() where id = $2', v_cols, v_cols)
          using p_row, p_lot;
      end if;
    end if;
  end if;
  if p_photos is not null then v_gone := stock_photos_set(p_import, p_lot, p_photos); end if;
  -- one waiting for its photos goes live once none are left to come in
  if l.status = 'draft' and not exists (select 1 from stock_photos where lot_id = p_lot and status = 'waiting') then
    v_state := stock_publish(p_lot, p_import);
  end if;
  return jsonb_build_object('ok', true, 'gone', to_jsonb(v_gone), 'state', v_state);
end $$;

-- Taken down by the file: marked sold in it, or no longer in it (a feed's, or a file the business chose that for). One
-- never listed goes as a deleted draft does, with its photos.
create or replace function public.stock_down(p_import bigint, p_seller uuid, p_lot bigint, p_sold boolean) returns jsonb
language plpgsql set search_path = public as $$
declare l lots%rowtype; v_gone text[] := '{}';
begin
  select * into l from lots where id = p_lot and seller_id = p_seller and stock_ref is not null for update;
  if not found or l.status not in ('draft', 'scheduled', 'live') then return jsonb_build_object('ok', false); end if;
  update stock_photos set status = 'dropped', done_at = now(), lease_until = null where lot_id = p_lot and status = 'waiting';
  if l.status = 'live' then
    update offers set status = 'lapsed', decided_at = now() where lot_id = p_lot and status = 'pending';
    update lots set status = 'cancelled', withdrawn_at = now(), ends_at = least(ends_at, now()), stock_ended = now(), updated_at = now() where id = p_lot;
    insert into lot_private (lot_id, withdrawn_by, withdrawn_reason)
    values (p_lot, p_seller, case when p_sold then 'Sold' else 'Not in the stock file' end)
    on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
  else
    with gone as (delete from lot_photos where lot_id = p_lot returning path) select coalesce(array_agg(path), '{}') into v_gone from gone;
    update lots set status = 'cancelled', stock_ended = now(), updated_at = now() where id = p_lot;
  end if;
  return jsonb_build_object('ok', true, 'gone', to_jsonb(v_gone));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Photos coming in: claimed by the API's clock, fetched, then recorded; a listing waiting for them goes live once
--    none are left
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_photo_claim(p_n int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  -- a listing that's closed or gone takes none
  update stock_photos q set status = 'dropped', done_at = now(), lease_until = null
    from lots l where l.id = q.lot_id and q.status = 'waiting' and l.status not in ('draft', 'scheduled', 'live');
  with c as (
    select q.id from stock_photos q where q.status = 'waiting' and (q.lease_until is null or q.lease_until < now())
     order by q.id limit greatest(least(coalesce(p_n, 20), 100), 1) for update skip locked),
  u as (
    update stock_photos q set lease_until = now() + interval '2 minutes', tries = tries + 1 from c where q.id = c.id
    returning q.id, q.lot_id, q.url, q.tries)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'lot', lot_id, 'url', url, 'tries', tries) order by id), '[]'::jsonb) into v from u;
  return v;
end $$;

-- One photo's answer: its stored path (kept as the listing's photo), or why not ('unreachable' and 'status' are tried
-- again, three times in all). What comes back: 'remove', a stored file nobody needs (the listing's limit, or the photo was
-- dropped meanwhile); 'state', a listing that went live (or stayed a draft)
create or replace function public.stock_photo_done(p_id bigint, p_path text, p_why text) returns jsonb
language plpgsql set search_path = public as $$
declare q stock_photos%rowtype; l lots%rowtype; v_remove text; v_state text;
begin
  select * into q from stock_photos where id = p_id for update;
  if not found or q.status <> 'waiting' then return jsonb_build_object('remove', p_path); end if;
  if p_path is not null then
    begin
      insert into lot_photos (lot_id, path, sort, source_url) values (q.lot_id, p_path, q.sort, q.url);
      update stock_photos set status = 'done', done_at = now(), lease_until = null where id = p_id;
    exception when raise_exception or foreign_key_violation then
      update stock_photos set status = 'failed', why = 'limit', done_at = now(), lease_until = null where id = p_id;
      v_remove := p_path;
    end;
  elsif p_why in ('unreachable', 'status') and q.tries < 3 then
    update stock_photos set lease_until = now() + interval '10 minutes' where id = p_id;
    return jsonb_build_object('retry', true);
  else
    update stock_photos set status = 'failed', why = case when p_why in ('not_image', 'too_big', 'address', 'unreachable', 'status', 'limit') then p_why else 'unreachable' end,
           done_at = now(), lease_until = null where id = p_id;
  end if;
  select * into l from lots where id = q.lot_id for update;
  if l.status = 'draft' and l.stock_ref is not null and not exists (select 1 from stock_photos where lot_id = l.id and status = 'waiting') then
    v_state := stock_publish(l.id, q.import_id);
  end if;
  return jsonb_build_object('lot', q.lot_id, 'state', v_state, 'remove', v_remove);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. What the owner sees: a file's progress and problems, and their latest files
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_import_view(p_seller uuid, p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', i.id, 'source', i.source, 'file', i.file_name, 'status', i.status, 'remove', i.remove_missing,
      'created_at', i.created_at, 'finished_at', i.finished_at, 'checked', i.checked, 'result', i.result, 'problems', i.problems,
      'total', i.total, 'next', i.next,
      'photos', jsonb_build_object(
        'waiting', (select count(*) from stock_photos q where q.import_id = i.id and q.status = 'waiting'),
        'done', (select count(*) from stock_photos q where q.import_id = i.id and q.status = 'done'),
        'listings', (select count(distinct q.lot_id) from stock_photos q where q.import_id = i.id and q.status = 'waiting'),
        'failed', (select coalesce(jsonb_agg(jsonb_build_object('lot', q.lot_id, 'title', l.title, 'ref', l.stock_ref, 'url', q.url, 'why', q.why) order by q.id), '[]'::jsonb)
                     from (select * from stock_photos x where x.import_id = i.id and x.status = 'failed' order by x.id limit 100) q join lots l on l.id = q.lot_id)),
      'lots', (select coalesce(jsonb_object_agg(l.id, jsonb_build_object('title', l.title, 'ref', l.stock_ref, 'status', l.status)), '{}'::jsonb)
                 from lots l where l.id in (select (x->>'lot')::bigint from jsonb_array_elements(i.problems) x where x ? 'lot')))
    from stock_imports i where i.id = p_id and i.seller_id = p_seller
$$;

create or replace function public.stock_imports_recent(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'source', i.source, 'file', i.file_name, 'status', i.status, 'created_at', i.created_at,
      'finished_at', i.finished_at, 'checked', i.checked, 'result', i.result, 'problems', jsonb_array_length(i.problems)) order by i.id desc), '[]'::jsonb)
    from (select * from stock_imports x where x.seller_id = p_seller order by x.id desc limit 10) i
$$;

-- Tidying, each day: finished files' actions after a week, files after 180 days (the latest 20 a business stay), photos'
-- records after 30
create or replace function public.stock_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int;
begin
  update stock_imports set actions = '[]'::jsonb where status <> 'running' and finished_at < now() - interval '7 days' and actions <> '[]'::jsonb;
  get diagnostics a = row_count;
  delete from stock_imports i where i.status <> 'running' and i.created_at < now() - interval '180 days'
     and i.id not in (select x.id from stock_imports x where x.store_id = i.store_id order by x.id desc limit 20);
  get diagnostics b = row_count;
  delete from stock_photos where status <> 'waiting' and coalesce(done_at, created_at) < now() - interval '30 days';
  get diagnostics c = row_count;
  return jsonb_build_object('emptied', a, 'files', b, 'photos', c);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. apply_listing_plan() as migration 75 left it, with the package's lock taken before the quote, so two listings
--     never both see its last place (the second would have been recorded as free)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.apply_listing_plan(p_lot bigint, p_seller uuid, p_plan jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; q jsonb; v_plan jsonb; v_covered jsonb;
begin
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from p_seller then raise exception 'not_seller'; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'already_listed'; end if;
  perform pg_advisory_xact_lock(hashtext('dealer:' || p_seller::text));
  q := listing_quote(p_lot, p_plan);
  if (q->>'due')::numeric > 0 then raise exception 'fee_due:%', q->>'due'; end if;
  v_plan := listing_plan_merge(p_lot, p_plan);
  if not exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid') then
    -- a dealer's package covers it (migration 75), or there's nothing to pay (every price set to nothing): recorded so
    -- it can go live
    v_covered := dealer_cover_apply(p_lot, v_plan);
    if v_covered is not null then
      v_plan := v_covered;
    else
      insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
      values (p_lot, p_seller, 'credit', 0, 0, 'Free listing', v_plan || jsonb_build_object('band', listing_lot_band(p_lot)));
    end if;
  end if;
  update lots set package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  return listing_quote(p_lot, null);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Who may run what: the server only
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.stock_row_columns()', 'public.stock_store(uuid, text)', 'public.stock_current(uuid)', 'public.stock_ended(uuid, int)',
    'public.stock_settings_save(uuid, text, text, text, boolean, boolean, text, text[], text)', 'public.stock_feed_key(uuid, text, text)',
    'public.stock_feed_by_key(text)', 'public.stock_feeds_due(numeric)', 'public.stock_feed_pulled(bigint, text)',
    'public.stock_import_start(bigint, uuid, uuid, text, text, boolean, jsonb, jsonb, jsonb, text, text)', 'public.stock_import_claim(bigint)',
    'public.stock_import_step(bigint, int, jsonb, jsonb, boolean)', 'public.stock_import_release(bigint)', 'public.stock_imports_due()', 'public.stock_publish(bigint, bigint)',
    'public.stock_add(bigint, uuid, text, jsonb, text[])', 'public.stock_photos_set(bigint, bigint, text[])',
    'public.stock_change(bigint, uuid, bigint, jsonb, text[])', 'public.stock_down(bigint, uuid, bigint, boolean)',
    'public.stock_photo_claim(int)', 'public.stock_photo_done(bigint, text, text)', 'public.stock_import_view(uuid, bigint)',
    'public.stock_imports_recent(uuid)', 'public.stock_prune()', 'public.dealer_numbers_fill(date)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.dealer_stock(int) from public, anon;
revoke all on function public.dealer_stock_csv(int) from public, anon;
grant execute on function public.dealer_stock(int) to authenticated, service_role;
grant execute on function public.dealer_stock_csv(int) to authenticated, service_role;
revoke all on function public.apply_listing_plan(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_listing_plan(bigint, uuid, jsonb) to service_role;
