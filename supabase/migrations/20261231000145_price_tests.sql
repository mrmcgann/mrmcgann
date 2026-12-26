-- Price tests, the Trade Me way (register section 94; docs/ecosystem-plan.md, stage 6).
--
-- Trade Me's Motors fees page says that from time to time it tests new pricing on its fees, by raising a price or
-- offering a discount, for a limited time and for a particular category, promotional extra or way of listing, so some
-- members are offered a different price than others. Ours, for a listing's packages and promotions (never the success
-- fee, top-ups, cash-outs, stores or dealer packages, nor a listing a dealer package covers):
--  - Staff plan a test on Admin → Prices (admin_price_test_plan(), checked first with dry, which changes nothing): up to
--    12 prices (a package in a price band, or a promotion) and what each costs in the test, in every category those
--    prices are for or only some, for 1 to 8 weeks, with 1% to 50% of members in the test group. A member's group is
--    chosen at random from their account number alone (price_test_bucket()), and stays the same all through it. The
--    rest pay the usual prices, so the two can be compared. One price is in one test at a time.
--  - A test that costs anyone more than the usual price (a rise) is emailed, when it's planned, to the members in its
--    test group, and can't start until 14 full days later, as the Terms promise of a rise (admin_price_plan()): only
--    those members pay the higher price, and a member who joins after it's planned is in neither group. A test price
--    that ends up above the usual price any other way (the usual price cut while it runs) is never charged to a member
--    who wasn't told.
--  - The price a member sees is the price they pay: listing_quote(), a live listing's higher price band
--    (seller_edit_listing()), a free promotion's value (admin_give_listing()) and the plan picker's prices are the
--    member's own (listing_price_lot(): the usual prices with their test prices written in), and a free relist or
--    renewal stays free whatever the price is now (seller_relist()).
--  - Who saw a test's prices for one of their listings (the plan picker, both groups) is kept (price_test_seen), so
--    staff see side by side how many listed, what they bought and what we earned for each member who saw it
--    (price_test_results()). Stopping a test puts everyone back on the usual prices at once; the members told of a
--    rise are told. Who saw a test, and who was told of one, is kept 2 years after it ends (price_tests_prune()).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A plan's price from given prices (listing_price() is the usual prices', as before)
-- ---------------------------------------------------------------------------------------------------------------------
-- What a plan costs in a band, GST included, at the prices given: the selling settings (listing_price()), or a member's
-- own with their test prices written in (listing_price_lot()). Migration 64's listing_price(), with its prices given.
create or replace function public.listing_price_on(p_selling jsonb, p_plan jsonb, p_band int) returns numeric
language sql stable set search_path = public as $$
  with s as (select coalesce(p_selling, '{}'::jsonb) v),
       d as (select '{"basic": [19, 39, 49], "standard": [39, 69, 89], "premium": [69, 109, 149]}'::jsonb pk,
                    '{"basic": [9, 29, 39], "standard": [29, 59, 79], "premium": [59, 99, 139]}'::jsonb cpk,
                    '{"subtitle": 5, "highlight": 9, "feature": 29}'::jsonb ex,
                    '{"basic": 0, "standard": 0.81, "premium": 3.24}'::jsonb ppk,
                    '{"subtitle": 0.45, "highlight": 0.81, "feature": 2.83}'::jsonb pex),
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

-- The usual prices: as migration 64's
create or replace function public.listing_price(p_plan jsonb, p_band int) returns numeric
language sql stable set search_path = public as $$
  select listing_price_on((select value from public.settings where key = 'selling'), p_plan, p_band)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Tests, who was told of one, and who saw one
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.price_tests (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 3 and 60),   -- for staff: "Premium at $79"
  why text not null check (char_length(why) between 3 and 300),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 12),
                                                                   -- [{ product, band, amount }]: each price tried, GST included
  categories text[],                                               -- only listings in these (null: every one its prices are for)
  share int not null check (share between 1 and 50),               -- the share of members in the test group, in percent
  starts_on date not null,                                         -- Brisbane days, both included
  ends_on date not null,
  rise boolean not null,                                           -- a price above the usual one on its first day
  salt text not null default replace(gen_random_uuid()::text, '-', ''),
  planned_by uuid,
  planned_at timestamptz not null default now(),
  told_at timestamptz,                                             -- the test group emailed about a rise
  told int not null default 0,
  stopped_at timestamptz,
  stopped_by uuid,
  stop_why text check (char_length(stop_why) between 5 and 300),
  check (ends_on between starts_on + 6 and starts_on + 55),
  check ((stopped_at is null) = (stop_why is null))
);
create index if not exists price_tests_dates on public.price_tests (starts_on, ends_on) where stopped_at is null;
alter table public.price_tests enable row level security;
revoke all on public.price_tests from anon, authenticated;
drop trigger if exists zz_audit_admin on public.price_tests;
create trigger zz_audit_admin after insert or update or delete on public.price_tests
  for each row execute function public.audit_admin_write('id');

create table if not exists public.price_test_told (
  test_id bigint not null references public.price_tests(id) on delete cascade,
  user_id uuid not null,
  primary key (test_id, user_id)
);
alter table public.price_test_told enable row level security;
revoke all on public.price_test_told from anon, authenticated;

create table if not exists public.price_test_seen (
  test_id bigint not null references public.price_tests(id) on delete cascade,
  user_id uuid not null,
  grp text not null check (grp in ('test', 'control')),
  lot_id bigint,                                                   -- the listing they first saw it for
  first_seen timestamptz not null default now(),
  primary key (test_id, user_id)
);
create index if not exists price_test_seen_user on public.price_test_seen (user_id);
alter table public.price_test_seen enable row level security;
revoke all on public.price_test_seen from anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who's in which group, and the prices a member pays
-- ---------------------------------------------------------------------------------------------------------------------
-- The limits, word for word with PRICE_TEST_LIMITS (src/lib/priceTests.ts)
create or replace function public.price_test_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"items": 12, "shareMin": 1, "shareMax": 50, "daysMin": 7, "daysMax": 56, "notice": 14, "least": 100, "keepDays": 730}'::jsonb
$$;

-- The prices a test can try: a listing's packages and promotions, and a part's (catalogue_products' codes)
create or replace function public.price_test_products() returns text[]
language sql immutable set search_path = public as $$
  select array['auction.basic', 'auction.standard', 'auction.premium', 'asking.basic', 'asking.standard', 'asking.premium',
               'extra.subtitle', 'extra.highlight', 'extra.feature', 'parts.basic', 'parts.standard', 'parts.premium',
               'parts.subtitle', 'parts.highlight', 'parts.feature']
$$;

-- A member's place in a test, 0 to 9,999, at random from their account number alone, the same all through it
create or replace function public.price_test_bucket(p_salt text, p_user uuid) returns int
language sql immutable set search_path = public as $$
  select (('x' || substr(md5(p_salt || ':' || p_user::text), 1, 7))::bit(28)::int) % 10000
$$;

-- A member's group in a test: 'test', 'control' or null (in neither: a rise's test group is only the members told,
-- and its control group only the members who were here when it was planned)
create or replace function public.price_test_group(p_test bigint, p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
      when p_user is null then null
      when price_test_bucket(t.salt, p_user) < t.share * 100 then
        case when not t.rise or exists (select 1 from price_test_told x where x.test_id = t.id and x.user_id = p_user) then 'test' end
      when not t.rise or exists (select 1 from profiles p where p.id = p_user and p.created_at <= t.planned_at) then 'control'
    end
    from price_tests t where t.id = p_test
$$;

-- A test is running from the start of its first day to the end of its last, Brisbane time, until it's stopped
create or replace function public.price_test_running(p_starts date, p_ends date, p_stopped timestamptz, p_at timestamptz default now()) returns boolean
language sql stable set search_path = public as $$
  select (p_at at time zone 'Australia/Brisbane')::date between p_starts and p_ends and (p_stopped is null or p_stopped > p_at)
$$;

-- A tested price prices a listing in this band: auction.* an auction (bands 0 to 2), asking.* an asking price (bands 4
-- to 6, its own bands 0 to 2), extra.* either's promotions, parts.* a part's (band 3)
create or replace function public.price_test_fits(p_product text, p_band int, p_lot_band int) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(case split_part(p_product, '.', 1)
      when 'auction' then p_lot_band between 0 and 2 and p_band = p_lot_band
      when 'asking' then p_lot_band between 4 and 6 and p_band = p_lot_band - 4
      when 'extra' then p_lot_band between 0 and 2 or p_lot_band between 4 and 6
      when 'parts' then p_lot_band = 3
    end, false)
$$;

-- A listing's plan has a tested price in it (a fee's plan, with its band): the package in its band, or the promotion
create or replace function public.price_test_has(p_item jsonb, p_plan jsonb) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(case split_part(p_item->>'product', '.', 1)
      when 'auction' then p_plan->>'package' = split_part(p_item->>'product', '.', 2) and (p_plan->>'band')::int = (p_item->>'band')::int
      when 'asking' then p_plan->>'package' = split_part(p_item->>'product', '.', 2) and (p_plan->>'band')::int = (p_item->>'band')::int + 4
      when 'extra' then (p_plan->'extras') ? split_part(p_item->>'product', '.', 2) and coalesce((p_plan->>'band')::int, 0) <> 3
      when 'parts' then (p_plan->>'band')::int = 3
        and case when split_part(p_item->>'product', '.', 2) in ('basic', 'standard', 'premium')
                 then p_plan->>'package' = split_part(p_item->>'product', '.', 2)
                 else (p_plan->'extras') ? split_part(p_item->>'product', '.', 2) end
    end, false)
$$;

-- What a member's running tests change for one of their listings: each tested price that fits it (its kind, its price
-- band, the test's categories), the member's group, the usual price there now, and whether they were told
create or replace function public.price_test_items(p_seller uuid, p_category text, p_band int)
returns table (test_id bigint, grp text, product text, band int, amount numeric, path text[], usual numeric, told boolean,
               rise boolean, ends_on date, told_at timestamptz)
language sql stable security definer set search_path = public as $$
  select t.id, g.grp, i->>'product', (i->>'band')::int, (i->>'amount')::numeric,
         catalogue_path(c.amount_path, (i->>'band')::int), v.amount,
         exists (select 1 from price_test_told x where x.test_id = t.id and x.user_id = p_seller), t.rise, t.ends_on, t.told_at
    from price_tests t
    cross join lateral (select price_test_group(t.id, p_seller) grp) g
    cross join lateral jsonb_array_elements(t.items) i
    join catalogue_products c on c.code = i->>'product'
    left join lateral catalogue_settings_value(c.code, (i->>'band')::int) v on true
   where p_seller is not null and price_test_running(t.starts_on, t.ends_on, t.stopped_at) and g.grp is not null
     and (t.categories is null or p_category = any (t.categories))
     and price_test_fits(i->>'product', (i->>'band')::int, p_band)
$$;

-- The selling settings with a member's test prices written in, for one of their listings: a test price only for the
-- test group, and above the usual price only for a member who was told
create or replace function public.listing_selling_for(p_seller uuid, p_category text, p_band int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb := coalesce((select value from settings where key = 'selling'), '{}'::jsonb); r record;
begin
  for r in select x.path, x.amount from price_test_items(p_seller, p_category, p_band) x
            where x.grp = 'test' and x.usual is not null and (x.amount <= x.usual or x.told) loop
    v := jsonb_set(v, r.path, to_jsonb(trim_scale(r.amount)), true);
  end loop;
  return v;
end $$;

-- What a plan costs on one of a seller's listings: listing_price(), with their test prices written in. A listing a dealer
-- package covers, or would cover now, is never in a test: its package pays for its level (migration 75)
create or replace function public.listing_price_lot(p_lot bigint, p_plan jsonb, p_band int) returns numeric
language sql stable security definer set search_path = public as $$
  select case when l.dealer_tier is not null or dealer_cover(l.id) is not null then listing_price(p_plan, p_band)
              else listing_price_on(listing_selling_for(l.seller_id, l.category, p_band), p_plan, p_band) end
    from lots l where l.id = p_lot
$$;

-- The plan picker (the API, as the server): the member saw their prices for one of their listings, so each running test
-- whose prices fit it counts them in their group, once. Answers what the picker says of their test prices, or null: some
-- lower than usual, some higher (only after they were told, until the test's last day)
create or replace function public.price_test_saw(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_band int; v jsonb;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is null or l.dealer_tier is not null or dealer_cover(p_lot) is not null then return null; end if;
  v_band := listing_lot_band(p_lot);
  insert into price_test_seen (test_id, user_id, grp, lot_id)
  select distinct x.test_id, l.seller_id, x.grp, p_lot from price_test_items(l.seller_id, l.category, v_band) x
  on conflict (test_id, user_id) do nothing;
  select jsonb_build_object(
      'lower', coalesce(bool_or(x.amount < x.usual), false),
      'higher', coalesce(bool_or(x.amount > x.usual), false),
      'until', max(x.ends_on) filter (where x.amount > x.usual),
      'untilWords', to_char(max(x.ends_on) filter (where x.amount > x.usual), 'FMDay FMDD FMMonth YYYY'),
      'told', (max(x.told_at) filter (where x.amount > x.usual) at time zone 'Australia/Brisbane')::date,
      'toldWords', to_char(max(x.told_at) filter (where x.amount > x.usual) at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth YYYY'))
    into v
    from price_test_items(l.seller_id, l.category, v_band) x
   where x.grp = 'test' and x.usual is not null and (x.amount <= x.usual or x.told);
  return case when (v->>'lower')::boolean or (v->>'higher')::boolean then v end;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. What a member pays: their own prices (each as before, with listing_price_lot() for the plan's price)
-- ---------------------------------------------------------------------------------------------------------------------
-- Migration 75's listing_quote(), with the member's own prices for the plan (a dealer package's part stays the usual
-- price, as it was paid for)
create or replace function public.listing_quote(p_lot bigint, p_plan jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_plan jsonb; v_band int; v_price numeric; v_paid numeric; v_cover jsonb; v_pkg jsonb;
begin
  select * into l from lots where id = p_lot;
  -- the seller, our team, or the server (the service role, or the database itself with no request at all)
  if not found or not (auth.role() is null or auth.role() = 'service_role' or l.seller_id = (select auth.uid()) or is_admin()) then
    raise exception 'not_found';
  end if;
  v_plan := listing_plan_merge(p_lot, p_plan);
  v_band := listing_lot_band(p_lot);
  v_paid := listing_paid_value(p_lot);
  -- a dealer's package pays for its level's options on a listing it covers (migration 75)
  v_cover := dealer_cover(p_lot);
  if v_cover is not null then
    v_plan := listing_plan_union(v_plan, v_cover->'plan');
    v_paid := v_paid + listing_price(v_cover->'plan', v_band);
    v_pkg := v_cover || jsonb_build_object('now', true);
  elsif l.dealer_tier is not null then
    v_pkg := coalesce(dealer_package_of(l.seller_id), '{}'::jsonb) || jsonb_build_object('tier', l.dealer_tier, 'now', false);
  end if;
  v_price := listing_price_lot(p_lot, v_plan, v_band);
  return jsonb_build_object('package', v_plan->'package', 'extras', v_plan->'extras', 'band', v_band, 'price', v_price, 'paid', v_paid,
    'due', greatest(v_price - v_paid, 0), 'has_paid', exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid'),
    'more', listing_plan_more(l.package, l.extras, v_plan), 'status', l.status,
    'current', case when v_cover is null then jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras))
                    else listing_plan_union(jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras)), v_cover->'plan') end,
    'covered', case when v_pkg is not null then jsonb_build_object('tier', v_pkg->'tier', 'used', v_pkg->'used', 'limit', v_pkg->'limit', 'now', v_pkg->'now') end);
end $$;

-- Migration 133's seller_edit_listing(), with the member's own price for the higher band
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
  -- Buy Now only (migration 89): as Trade Me's, it can't change once something from it has sold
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
      -- with Autobiller on (migration 133), the fee can take the balance into debt, within its limit
      v_room := autobiller_room(p_seller);
      if v_bal + v_room < v_due then
        if v_room > 0 then raise exception 'autobiller_over:%:%:%', trim_scale(v_due), trim_scale(v_bal), trim_scale(v_room); end if;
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
                 'rego_state', 'rego_expiry', 'suburb', 'postcode', 'start_price', 'buy_now_price', 'pickup', 'shipping',
                 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone', 'quantity');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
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

-- Migration 89's seller_relist(): a free renewal or relist stays free whatever the member's price is now (the usual
-- price changed, or a test began or ended): its credit is at least that
create or replace function public.seller_relist(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; v_days int := coalesce(setting_num('selling', 'free_relist_days')::int, 90); v_first timestamptz;
  v_window int := coalesce(setting_num('selling', 'renew_window_days')::int, 45); v_band int;
begin
  if not platform_mode() then raise exception 'not_available'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.method = 'buynow' then
    -- Buy Now only (migration 89): what's left once it's closed, whatever was bought
    if l.status not in ('passed', 'sold') or l.quantity_sold >= l.quantity then
      raise exception 'not_relistable:only a listing that closed with some left can be listed again';
    end if;
  else
    if l.status <> 'passed' then raise exception 'not_relistable:only a vehicle that didn''t sell can be listed again'; end if;
    if exists (select 1 from invoices where lot_id = p_lot and status <> 'cancelled') then raise exception 'not_relistable:this vehicle has a sale'; end if;
  end if;
  if l.method = 'classified' then
    v_new := relist_core(p_lot);
    if l.ends_at > now() - make_interval(days => v_window) and listing_fee_ok(p_lot) then
      v_band := listing_lot_band(p_lot);
      update lots set package = 'basic', extras = '{}' where id = v_new;
      insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
      values (v_new, l.seller_id, 'credit', listing_price_lot(v_new, '{"package":"basic"}'::jsonb, v_band), 0,
              'Free renewal within ' || v_window || ' days of ending (lot ' || p_lot || ')',
              jsonb_build_object('package', 'basic', 'extras', '[]'::jsonb, 'band', v_band, 'renewal', true));
    end if;
    return v_new;
  end if;
  v_first := listing_first_live(p_lot);
  v_new := relist_core(p_lot);
  if v_first is not null and v_first > now() - make_interval(days => v_days) and listing_fee_ok(p_lot) then
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
    values (v_new, l.seller_id, 'credit', greatest(listing_paid_value(p_lot), coalesce(listing_price_lot(v_new,
              (select plan from listing_fees where lot_id = p_lot and status = 'paid' and plan is not null order by id desc limit 1),
              listing_lot_band(v_new)), 0)), 0,
            'Free relist within ' || v_days || ' days of first going live (lot ' || p_lot || ')',
            (select plan from listing_fees where lot_id = p_lot and status = 'paid' and plan is not null order by id desc limit 1));
  end if;
  return v_new;
end $$;

-- Migration 83's admin_give_listing(), its value at the member's own prices
create or replace function public.admin_give_listing(p_lot bigint, p_plan jsonb, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_why text := left(btrim(coalesce(p_why, '')), 300); v_plan jsonb; v_band int; v_value numeric; v_id bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'not_found'; end if;
  if not platform_mode() or l.seller_id is null or l.status not in ('draft', 'scheduled', 'live') then raise exception 'give_listing'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  -- the same lock a payment takes, so a dealer package's cover and a payment can't cross it
  perform pg_advisory_xact_lock(hashtext('dealer:' || l.seller_id::text));
  v_plan := listing_plan_union(listing_plan_union(coalesce(listing_has(p_lot), '{"package": "basic", "extras": []}'::jsonb),
              jsonb_build_object('package', l.package, 'extras', to_jsonb(coalesce(l.extras, '{}'::text[])))),
            listing_plan_clean(coalesce(p_plan, '{}'::jsonb)));
  v_band := listing_lot_band(p_lot);
  v_value := round(listing_price_lot(p_lot, v_plan, v_band) - listing_paid_value(p_lot), 2);
  if v_value <= 0 then raise exception 'give_nothing'; end if;
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, given_by, created_by)
  values (p_lot, l.seller_id, 'credit', v_value, 0, 'Given by Tyrebiter: ' || v_why, v_plan || jsonb_build_object('band', v_band, 'given', true), auth.uid(), auth.uid())
  returning id into v_id;
  update lots set package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  perform queue_notice(l.seller_id, 'account', 'A free promotion for your listing',
    'We''ve given your listing "' || l.title || '" ' || listing_plan_name(v_plan) || ', free: ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end
    || ' It has no cash value, and it lasts as long as the listing does.', '/sell/dashboard', 'given:' || v_id);
  return jsonb_build_object('ok', true, 'id', v_id, 'plan', v_plan, 'name', listing_plan_name(v_plan), 'value', v_value);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Planning a test (p_dry: what would happen, and what its test group would be told, without doing it), and stopping one
-- ---------------------------------------------------------------------------------------------------------------------
-- A tried price in members' words: "a Premium auction listing (under $5,000) costs $79, up from $69"
create or replace function public.price_test_line(p_product text, p_band int, p_amount numeric, p_usual numeric, p_verb text default 'costs') returns text
language sql stable security definer set search_path = public as $$
  select c.phrase || coalesce(' (' || lower(left(catalogue_band_words(p_band), 1)) || substr(catalogue_band_words(p_band), 2) || ')', '')
      || ' ' || p_verb || ' ' || catalogue_dollars(p_amount)
      || case when p_usual is null or p_usual = p_amount then ''
              when p_amount > p_usual then ', up from ' || catalogue_dollars(p_usual)
              else ', down from ' || catalogue_dollars(p_usual) end
    from catalogue_products c where c.code = p_product
$$;

-- Where a test is up to: planned, running, ended, stopped (while it ran) or cancelled (stopped before it started)
create or replace function public.price_test_state(p_starts date, p_ends date, p_stopped timestamptz) returns text
language sql stable set search_path = public as $$
  select case
      when p_stopped is not null and (p_stopped at time zone 'Australia/Brisbane')::date < p_starts then 'cancelled'
      when p_stopped is not null then 'stopped'
      when (now() at time zone 'Australia/Brisbane')::date < p_starts then 'planned'
      when (now() at time zone 'Australia/Brisbane')::date <= p_ends then 'running'
      else 'ended' end
$$;

-- A test for staff: its prices with the usual ones now, where it's up to, who planned or stopped it, and who's seen it
create or replace function public.price_test_doc(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', t.id, 'name', t.name, 'why', t.why, 'state', price_test_state(t.starts_on, t.ends_on, t.stopped_at),
      'starts_on', t.starts_on, 'ends_on', t.ends_on, 'share', t.share, 'rise', t.rise, 'categories', to_jsonb(t.categories),
      'told', t.told, 'told_at', t.told_at, 'planned_at', t.planned_at,
      'planned_by', (select nullif(btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') from profiles p where p.id = t.planned_by),
      'stopped_at', t.stopped_at, 'stop_why', t.stop_why,
      'stopped_by', (select nullif(btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') from profiles p where p.id = t.stopped_by),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('product', x->>'product', 'band', (x->>'band')::int,
          'name', catalogue_name(c.name, (x->>'band')::int), 'amount', (x->>'amount')::numeric, 'words', catalogue_dollars((x->>'amount')::numeric),
          'usual', v.amount, 'usualWords', catalogue_dollars(v.amount)) order by y.n), '[]'::jsonb)
        from jsonb_array_elements(t.items) with ordinality y(x, n)
        join catalogue_products c on c.code = y.x->>'product'
        left join lateral catalogue_settings_value(c.code, (y.x->>'band')::int) v on true),
      'seen', jsonb_build_object('test', (select count(*) from price_test_seen s where s.test_id = t.id and s.grp = 'test'),
                                 'control', (select count(*) from price_test_seen s where s.test_id = t.id and s.grp = 'control')))
    from price_tests t where t.id = p_id
$$;

create or replace function public.admin_price_test_plan(p jsonb, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_name text := btrim(coalesce(p->>'name', '')); v_why text := btrim(coalesce(p->>'why', ''));
  v_items jsonb := '[]'::jsonb; v_shown jsonb := '[]'::jsonb; v_lines text[] := '{}'; v_keys text[] := '{}'; v_cats text[];
  v_share int; v_starts date; v_ends date; v_rise boolean := false; v_earliest date; v_salt text; v_group int;
  i jsonb; c catalogue_products%rowtype; v_band int; v_amount numeric; v_was catalogue_prices%rowtype;
  v_title text; v_body text; r price_tests%rowtype; v_told int := 0;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_name) not between 3 and 60 then raise exception 'price_test:give the test a name of 3 to 60 characters'; end if;
  if char_length(v_why) not between 3 and 300 then raise exception 'price_test:say why you''re trying it, in 3 to 300 characters'; end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'price_test:choose a price to try';
  end if;
  if jsonb_array_length(p->'items') > 12 then raise exception 'price_test:a test tries 12 prices at most'; end if;
  v_share := case when jsonb_typeof(p->'share') = 'number' and (p->>'share')::numeric between 1 and 50
                   and (p->>'share')::numeric = trunc((p->>'share')::numeric) then (p->>'share')::int end;
  if v_share is null then raise exception 'price_test:the test group is 1%% to 50%% of members, in whole percent'; end if;
  begin
    v_starts := (p->>'starts_on')::date;
    v_ends := (p->>'ends_on')::date;
  exception when others then
    v_starts := null;
  end;
  if v_starts is null or v_ends is null then raise exception 'price_test:choose the days it starts and ends'; end if;
  if v_starts <= v_today or v_starts > v_today + 366 then raise exception 'price_test:a test starts from tomorrow, and within a year'; end if;
  if v_ends < v_starts + 6 or v_ends > v_starts + 55 then raise exception 'price_test:a test runs for 1 to 8 weeks'; end if;
  for i in select * from jsonb_array_elements(p->'items') loop
    select * into c from catalogue_products where code = i->>'product';
    if not found or not (c.code = any (price_test_products())) then
      raise exception 'price_test:only a listing''s package or promotion can be tried';
    end if;
    v_band := case when jsonb_typeof(i->'band') = 'number' and (i->>'band')::numeric = trunc((i->>'band')::numeric)
                    and (i->>'band')::numeric between 0 and 2 then (i->>'band')::int end;
    if c.banded <> (v_band is not null) or (not c.banded and i->'band' is not null and jsonb_typeof(i->'band') <> 'null') then
      raise exception 'price_test:choose a price band for each package, and none for a promotion';
    end if;
    v_amount := case when jsonb_typeof(i->'amount') = 'number' then round((i->>'amount')::numeric, 2) end;
    if v_amount is null or v_amount not between 0 and 10000 then raise exception 'price_test:give each test price in dollars, from $0 to $10,000'; end if;
    if (c.code || ':' || coalesce(v_band, -1)) = any (v_keys) then raise exception 'price_test:each price is in a test once'; end if;
    v_keys := v_keys || (c.code || ':' || coalesce(v_band, -1));
    -- what it costs everyone else on the test's first day
    v_was := catalogue_price(c.code, v_band, v_starts);
    if v_was.id is null or v_was.amount is null then
      raise exception 'price_test:% has no usual price to try another against', catalogue_name(c.name, v_band);
    end if;
    if v_was.amount = v_amount then
      raise exception 'price_test:% costs % then anyway: choose a different price', catalogue_name(c.name, v_band), catalogue_dollars(v_amount);
    end if;
    if v_amount > v_was.amount then v_rise := true; end if;
    -- one price in one test at a time
    if exists (select 1 from price_tests t cross join lateral jsonb_array_elements(t.items) x
                where t.stopped_at is null and t.starts_on <= v_ends and t.ends_on >= v_starts
                  and x->>'product' = c.code and (x->>'band')::int is not distinct from v_band) then
      raise exception 'price_test:% is already in a test then', catalogue_name(c.name, v_band);
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object('product', c.code, 'band', v_band, 'amount', v_amount));
    v_lines := v_lines || price_test_line(c.code, v_band, v_amount, v_was.amount);
    v_shown := v_shown || jsonb_build_array(jsonb_build_object('product', c.code, 'band', v_band, 'name', catalogue_name(c.name, v_band),
      'amount', v_amount, 'words', catalogue_dollars(v_amount), 'usual', v_was.amount, 'usualWords', catalogue_dollars(v_was.amount),
      'rise', v_amount > v_was.amount));
  end loop;
  -- only some categories: each one we sell, and priced by at least one of its prices (a part's by parts.*, the rest by
  -- the others)
  if jsonb_typeof(p->'categories') = 'array' and jsonb_array_length(p->'categories') > 0 then
    if exists (select 1 from jsonb_array_elements(p->'categories') e where jsonb_typeof(e) <> 'string') then
      raise exception 'price_test:choose categories we sell';
    end if;
    v_cats := array(select distinct x from jsonb_array_elements_text(p->'categories') x order by x);
    if exists (select 1 from unnest(v_cats) x where not (x = any (selling_categories()))) then
      raise exception 'price_test:choose categories we sell';
    end if;
    if exists (select 1 from unnest(v_cats) x
                where not exists (select 1 from jsonb_array_elements(v_items) it
                                   where (split_part(it->>'product', '.', 1) = 'parts') = (x = any (parts_categories())))) then
      raise exception 'price_test:a category chosen has none of the prices being tried';
    end if;
  end if;
  -- a rise: the test group is told 14 full days before it starts, as the Terms promise of a rise (admin_price_plan())
  v_earliest := v_today + case when v_rise then (price_test_limits()->>'notice')::int + 1 else 1 end;
  if v_starts < v_earliest then
    raise exception 'price_notice:members are told at least 14 days before a price they pay rises, so the earliest this can start is %',
      to_char(v_earliest, 'FMDay FMDD FMMonth YYYY');
  end if;
  if v_rise then
    v_title := 'A price we''re trying with you from ' || to_char(v_starts, 'FMDD FMMonth YYYY');
    v_body := 'We''re trying some different prices with members chosen at random, and you''re one of them. From '
      || to_char(v_starts, 'FMDay FMDD FMMonth YYYY') || ' to ' || to_char(v_ends, 'FMDay FMDD FMMonth YYYY') || ', '
      || array_to_string(v_lines, '; ') || '. You''ll see your price before you pay, and anything you''ve already paid for '
      || 'stays as it is. If you don''t accept it, you can close your account before then.';
  end if;
  v_salt := replace(gen_random_uuid()::text, '-', '');
  select count(*) into v_group from catalogue_members() m where price_test_bucket(v_salt, m.id) < v_share * 100;
  if p_dry then
    return jsonb_build_object('dry', true, 'rise', v_rise, 'earliest', v_earliest, 'items', v_shown, 'categories', to_jsonb(v_cats),
      'share', v_share, 'starts_on', v_starts, 'ends_on', v_ends, 'members', (select count(*) from catalogue_members()),
      'group', v_group, 'title', v_title, 'body', v_body);
  end if;
  insert into price_tests (name, why, items, categories, share, starts_on, ends_on, rise, salt, planned_by)
  values (v_name, v_why, v_items, v_cats, v_share, v_starts, v_ends, v_rise, v_salt, auth.uid())
  returning * into r;
  if v_rise then
    -- the members in its test group, now, by email: the Terms' notice of a rise, whatever their alerts say
    insert into price_test_told (test_id, user_id)
    select r.id, m.id from catalogue_members() m where price_test_bucket(r.salt, m.id) < r.share * 100;
    get diagnostics v_told = row_count;
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select m.id, 'email', m.email, 'account', v_title, v_body, '/sell', 'price-test:' || r.id || ':' || m.id || ':email', 9
      from catalogue_members() m join price_test_told x on x.test_id = r.id and x.user_id = m.id
    on conflict (dedupe_key) do nothing;
    update price_tests set told_at = now(), told = v_told where id = r.id;
  end if;
  return price_test_doc(r.id);
end $$;

-- Stopping a test: before it starts, it's cancelled; while it runs, it ends now and everyone pays the usual prices at
-- once. Either way the members told of a rise are told. Never once it's over.
create or replace function public.admin_price_test_stop(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t price_tests%rowtype; v_why text := btrim(coalesce(p_why, '')); v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_lines text[]; v_title text; v_body text; v_told int := 0;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) not between 5 and 300 then raise exception 'reason_needed'; end if;
  update price_tests set stopped_at = now(), stopped_by = auth.uid(), stop_why = v_why
   where id = p_id and stopped_at is null and ends_on >= v_today
  returning * into t;
  if not found then raise exception 'price_test:that test has already ended'; end if;
  if t.told > 0 then
    v_lines := array(select price_test_line(y.x->>'product', (y.x->>'band')::int, (y.x->>'amount')::numeric, null, 'would cost')
                       from jsonb_array_elements(t.items) with ordinality y(x, n) order by y.n);
    if v_today >= t.starts_on then
      v_title := 'The price we were trying with you has ended early';
      v_body := 'We told you that until ' || to_char(t.ends_on, 'FMDay FMDD FMMonth YYYY') || ', ' || array_to_string(v_lines, '; ')
        || '. That test has ended early: from now, you pay the usual prices.';
    else
      v_title := 'The price we were going to try with you won''t go ahead';
      v_body := 'We told you that from ' || to_char(t.starts_on, 'FMDay FMDD FMMonth YYYY') || ' to ' || to_char(t.ends_on, 'FMDay FMDD FMMonth YYYY')
        || ', ' || array_to_string(v_lines, '; ') || '. That test won''t go ahead: you''ll pay the usual prices.';
    end if;
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select m.id, 'email', m.email, 'account', v_title, v_body, '/sell', 'price-test-stop:' || t.id || ':' || m.id || ':email', 9
      from price_test_told x join catalogue_members() m on m.id = x.user_id
     where x.test_id = t.id
    on conflict (dedupe_key) do nothing;
    get diagnostics v_told = row_count;
  end if;
  return price_test_doc(t.id) || jsonb_build_object('stoppedTold', v_told);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. For staff (Admin → Prices): the tests, one test with what came of it, and a member's tests
-- ---------------------------------------------------------------------------------------------------------------------
-- What came of a test, for each group: the members who saw it, how many listed (a fee or a credit for a listing its prices
-- are for, after they first saw it, while it ran), our fees from those listings and their squares (for the spread), and
-- for each price tried, how many bought it. The words and the sums are priceTestView() (src/lib/priceTests.ts).
create or replace function public.price_test_results(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  with w as (select t.*, least(coalesce(t.stopped_at, 'infinity'::timestamptz), ((t.ends_on + 1)::timestamp at time zone 'Australia/Brisbane')) ends
               from price_tests t where t.id = p_id),
       s as (select x.user_id, x.grp, x.first_seen from price_test_seen x where x.test_id = p_id),
       f as (select s.user_id, f.lot_id, f.kind, f.amount, f.plan
               from s join listing_fees f on f.seller_id = s.user_id
               join lots l on l.id = f.lot_id
               cross join w
              where f.status = 'paid' and f.created_at >= s.first_seen and f.created_at < w.ends
                and (w.categories is null or l.category = any (w.categories))
                and exists (select 1 from jsonb_array_elements(w.items) i
                             where price_test_fits(i->>'product', (i->>'band')::int, coalesce((f.plan->>'band')::int, listing_lot_band(l.id))))),
       per as (select s.user_id, s.grp, coalesce(sum(f.amount) filter (where f.kind = 'fee'), 0) money, count(distinct f.lot_id) listed
                 from s left join f on f.user_id = s.user_id group by s.user_id, s.grp),
       g as (select per.grp, count(*) n, count(*) filter (where per.listed > 0) listed, coalesce(sum(per.money), 0) money,
                    coalesce(sum(per.money * per.money), 0) money_sq
               from per group by per.grp),
       b as (select s.grp, i.n, count(distinct f.user_id) bought
               from w cross join lateral jsonb_array_elements(w.items) with ordinality i(item, n)
               join f on f.kind = 'fee' and price_test_has(i.item, f.plan || jsonb_build_object('band', coalesce((f.plan->>'band')::int, listing_lot_band(f.lot_id))))
               join s on s.user_id = f.user_id
              group by s.grp, i.n)
  select jsonb_build_object(
      'test', coalesce((select jsonb_build_object('n', g.n, 'listed', g.listed, 'money', g.money, 'moneySq', g.money_sq) from g where g.grp = 'test'),
                       '{"n": 0, "listed": 0, "money": 0, "moneySq": 0}'::jsonb),
      'control', coalesce((select jsonb_build_object('n', g.n, 'listed', g.listed, 'money', g.money, 'moneySq', g.money_sq) from g where g.grp = 'control'),
                          '{"n": 0, "listed": 0, "money": 0, "moneySq": 0}'::jsonb),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('product', i.item->>'product', 'band', (i.item->>'band')::int,
          'test', coalesce((select b.bought from b where b.grp = 'test' and b.n = i.n), 0),
          'control', coalesce((select b.bought from b where b.grp = 'control' and b.n = i.n), 0)) order by i.n), '[]'::jsonb)
        from w cross join lateral jsonb_array_elements(w.items) with ordinality i(item, n)),
      'least', (price_test_limits()->>'least')::int)
$$;

create or replace function public.admin_price_tests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return (select coalesce(jsonb_agg(price_test_doc(t.id) order by t.starts_on desc, t.id desc), '[]'::jsonb)
            from (select id, starts_on from price_tests order by starts_on desc, id desc limit 50) t);
end $$;

create or replace function public.admin_price_test(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not exists (select 1 from price_tests where id = p_id) then raise exception 'price_test:we couldn''t find that test'; end if;
  return price_test_doc(p_id) || jsonb_build_object('results', price_test_results(p_id));
end $$;

-- A member's tests (their staff page): those they saw or were told of, and those running or planned they're in
create or replace function public.admin_member_price_tests(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'state', price_test_state(t.starts_on, t.ends_on, t.stopped_at),
      'starts_on', t.starts_on, 'ends_on', t.ends_on, 'grp', coalesce(s.grp, price_test_group(t.id, p_user)), 'seen', s.first_seen,
      'told', exists (select 1 from price_test_told x where x.test_id = t.id and x.user_id = p_user)) order by t.starts_on desc, t.id desc), '[]'::jsonb)
    from price_tests t
    left join price_test_seen s on s.test_id = t.id and s.user_id = p_user
   where s.user_id is not null
      or exists (select 1 from price_test_told x where x.test_id = t.id and x.user_id = p_user)
      or (price_test_state(t.starts_on, t.ends_on, t.stopped_at) in ('planned', 'running') and price_test_group(t.id, p_user) is not null));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Tidying up: who saw a test, and who was told of one, 2 years after it ends (the tests themselves stay)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.price_tests_prune() returns int
language plpgsql security definer set search_path = public as $$
declare v_cut date := (now() at time zone 'Australia/Brisbane')::date - (price_test_limits()->>'keepDays')::int; n int; m int;
begin
  delete from price_test_seen x using price_tests t
   where t.id = x.test_id and least(t.ends_on, coalesce((t.stopped_at at time zone 'Australia/Brisbane')::date, t.ends_on)) < v_cut;
  get diagnostics n = row_count;
  delete from price_test_told x using price_tests t
   where t.id = x.test_id and least(t.ends_on, coalesce((t.stopped_at at time zone 'Australia/Brisbane')::date, t.ends_on)) < v_cut;
  get diagnostics m = row_count;
  return n + m;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.price_test_group(bigint, uuid) from public, anon, authenticated;
revoke all on function public.price_test_items(uuid, text, int) from public, anon, authenticated;
revoke all on function public.listing_selling_for(uuid, text, int) from public, anon, authenticated;
revoke all on function public.listing_price_lot(bigint, jsonb, int) from public, anon, authenticated;
revoke all on function public.price_test_saw(bigint) from public, anon, authenticated;
revoke all on function public.price_test_line(text, int, numeric, numeric, text) from public, anon, authenticated;
revoke all on function public.price_test_doc(bigint) from public, anon, authenticated;
revoke all on function public.price_test_results(bigint) from public, anon, authenticated;
revoke all on function public.price_tests_prune() from public, anon, authenticated;
revoke all on function public.admin_price_test_plan(jsonb, boolean) from public, anon;
revoke all on function public.admin_price_test_stop(bigint, text) from public, anon;
revoke all on function public.admin_price_tests() from public, anon;
revoke all on function public.admin_price_test(bigint) from public, anon;
revoke all on function public.admin_member_price_tests(uuid) from public, anon;
grant execute on function public.listing_price_lot(bigint, jsonb, int) to service_role;
grant execute on function public.listing_selling_for(uuid, text, int) to service_role;
grant execute on function public.price_test_saw(bigint) to service_role;
grant execute on function public.price_tests_prune() to service_role;
grant execute on function public.admin_price_test_plan(jsonb, boolean) to authenticated, service_role;
grant execute on function public.admin_price_test_stop(bigint, text) to authenticated, service_role;
grant execute on function public.admin_price_tests() to authenticated, service_role;
grant execute on function public.admin_price_test(bigint) to authenticated, service_role;
grant execute on function public.admin_member_price_tests(uuid) to authenticated, service_role;
