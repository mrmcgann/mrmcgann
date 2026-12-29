-- Migration 165: boosts for dealers (build 15; register section 119), as the reference site has them.
--
--   * With a Premium or Ultimate dealer package, each listing the package covers goes back to the top of its level every two
--     weeks, by itself ("boost back up after two weeks"). So within a level that's paid for, the listings put at the top last
--     come first: lots.top_at is when that was (when it was listed, when it moved up to the level, or its last boost). Basic
--     listings still go by which closes soonest.
--   * A business with one of those packages can also buy a boost for 7 days: every listing it has up but its cars, parts and
--     gear comes before every listing that isn't boosted, in our default order only. For cars the package alone decides, as it
--     has on the reference site since July 2024, when its dealers on the dearest packages objected to others buying their way
--     above them. (Our team can sell it for cars too: settings boosts.cars.)
--   * The reference site's boost that's always on is its dearest package now: Ultimate, which we have.
--
-- It's paid for as everything a member buys on its own is (service_sales, migration 159), at a price for each listing it
-- lifts as it's bought; the ones put up in the 7 days are lifted too, at no more. The reference site doesn't publish its
-- price, so ours is a week's share of what it charges to go from its second dearest package to its dearest (register
-- section 119): four in a month come to what Ultimate costs over Premium, so neither undercuts the other.
--
-- Refusals are boost:<words> (a passthrough in src/lib/errorWords.ts), word for word with BOOST_ERRORS (src/lib/boosts.ts;
-- tests/unit/boosts.test.mjs).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The limits, and what a boost lifts
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.boost_limits() returns jsonb
language sql immutable as $$ select '{"days": 7, "again": 14, "past": 10, "next": 3}'::jsonb $$;

-- the dealer packages with boosts (BOOST_LEVELS)
create or replace function public.boost_levels() returns text[]
language sql immutable as $$ select array['premium', 'ultimate'] $$;

-- a car's categories, where the package alone decides who's first (BOOST_CARS)
create or replace function public.boost_car_categories() returns text[]
language sql immutable as $$ select array['cars', 'specialist-cars', 'wrecked-cars'] $$;

-- what a boost lifts: everything sold here but parts and gear, and cars unless it was sold with them
create or replace function public.boost_categories(p_cars boolean) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(c), '{}'::text[]) from unnest(selling_categories()) c
   where c <> all (parts_categories()) and (coalesce(p_cars, false) or c <> all (boost_car_categories()))
$$;

insert into public.settings (key, value) values ('boosts', '{"on": true, "cars": false}'::jsonb) on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Its price, its account and its name (service_sales' new kind)
-- ---------------------------------------------------------------------------------------------------------------------
insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort)
values ('4190', 'Dealer boosts', 'income', true, null, 'What businesses pay to have their listings come first for 7 days, before GST.', 80) on conflict (code) do nothing;

update public.settings set value = jsonb_set(value, '{services}', coalesce(value->'services', '{}'::jsonb) || '{"boost": 16.5}'::jsonb) where key = 'selling';

insert into public.catalogue_products (code, name, phrase, settings_key, amount_path, banded, account, notice_days, plannable, link, sort)
values ('boost.week', '7-day boost for a dealer, each listing', 'a 7-day boost (each listing)', 'selling', array['services', 'boost'], false, '4190', 14, true, '/dealer/boosts', 98)
on conflict (code) do nothing;
insert into public.catalogue_prices (product, band, starts_on, amount, why, applied_at)
select 'boost.week', null, date '2026-01-01', 16.5, 'The price at launch', now()
 where not exists (select 1 from catalogue_prices where product = 'boost.week');

alter table public.service_sales drop constraint if exists service_sales_kind_check;
alter table public.service_sales add constraint service_sales_kind_check check (kind in ('check', 'report', 'courier', 'courier_extra', 'boost'));

create or replace function public.service_name(p_kind text) returns text language sql immutable set search_path = public as $$
  select case p_kind when 'check' then 'Background check' when 'report' then 'Vehicle history report' when 'courier' then 'Courier booking' when 'courier_extra' then 'Extra courier charge'
    when 'boost' then '7-day boost' end
$$;
create or replace function public.service_account(p_kind text) returns text language sql immutable set search_path = public as $$
  select case when p_kind in ('courier', 'courier_extra') then '4180' when p_kind = 'boost' then '4190' else '4170' end
$$;

-- who's told when a price goes up: every member, but only businesses with a store for one that only they can buy
create or replace function public.catalogue_members(p_product text) returns table (id uuid, email text)
language sql stable security definer set search_path = public as $$
  select m.id, m.email from catalogue_members() m
   where p_product is distinct from 'boost.week' or exists (select 1 from stores s where s.owner_id = m.id)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Where a listing is placed
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column top_at timestamptz;
alter table public.lots add column boosted boolean not null default false;

-- a listing's level (lots.promo_rank, which a trigger that runs before it's written can't read; the database test holds the two together)
create or replace function public.lot_level(p_package text, p_tier text) returns int
language sql immutable as $$
  select case when p_tier = 'ultimate' then 5 when p_package = 'premium' then 4 when p_tier = 'enhanced' then 3
              when p_package = 'standard' then 2 when p_tier = 'lite' then 1 else 0 end
$$;

-- the boosts businesses have bought: one running and one lined up behind it at a time
create table public.boosts (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  sale_id bigint not null unique references public.service_sales (id) on delete cascade,
  listings int not null check (listings > 0),
  -- whether it was sold to lift cars too
  cars boolean not null default false,
  status text not null default 'unpaid' check (status in ('unpaid', 'waiting', 'running', 'ended', 'stopped')),
  starts_at timestamptz,
  ends_at timestamptz,
  made_at timestamptz not null default now(),
  stopped_at timestamptz,
  check ((status = 'unpaid') = (starts_at is null) or status = 'stopped'),
  check ((starts_at is null) = (ends_at is null)),
  check ((status = 'stopped') = (stopped_at is not null))
);
create unique index boosts_one_running on public.boosts (store_id) where status = 'running';
create unique index boosts_one_waiting on public.boosts (store_id) where status = 'waiting';
create index boosts_store on public.boosts (store_id, id desc);
create index boosts_owner on public.boosts (owner_id) where status = 'running';
alter table public.boosts enable row level security;
revoke all on public.boosts from anon, authenticated;

-- whether a seller's listing in a category is lifted now
create or replace function public.boost_lifts(p_seller uuid, p_category text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_seller is not null and exists (
    select 1 from boosts b join stores s on s.id = b.store_id
     where b.owner_id = p_seller and b.status = 'running' and b.ends_at > now() and store_live(s) and p_category = any (boost_categories(b.cars)))
$$;

-- a listing goes to the top of its level when it goes up, and when it moves up to a higher one; one that goes up while its
-- business is boosted is lifted too
create or replace function public.lot_place_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_up boolean := tg_op = 'INSERT' or old.status is distinct from 'live';
begin
  if new.status <> 'live' then
    new.boosted := false;
    if new.status in ('draft', 'scheduled') then new.top_at := null; end if;
    return new;
  end if;
  if v_up or lot_level(new.package, new.dealer_tier) > lot_level(old.package, old.dealer_tier) then new.top_at := now(); end if;
  if v_up or new.category is distinct from old.category then new.boosted := boost_lifts(new.seller_id, new.category); end if;
  return new;
end $$;
create trigger zz_lot_place_rules before insert or update of status, package, dealer_tier, category on public.lots
  for each row execute function public.lot_place_rules();

update public.lots set top_at = coalesce(published_at, starts_at, created_at) where status <> 'draft' and top_at is null;

-- our default order, "Featured first": boosted, then by level, the ones put at the top of it last first (Basic by which closes soonest)
drop index if exists public.lots_live_promo;
create index lots_live_place on public.lots (boosted desc, promo_rank desc, (case when promo_rank > 0 then top_at end) desc nulls last, ends_at, id) where status = 'live';
create index lots_top_due on public.lots (top_at) where status = 'live' and dealer_tier is not null;

-- (migration 164's, with that order; and nearest first is by distance alone, so nobody pays to be higher in any order but the default)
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
    -- nearest first (migration 123): only with a place to be near, then the soonest to close for listings the same distance away
    when 'near' then case when jsonb_typeof(g->'_o') = 'array' then
      $o$earth_km(l.lat, l.lng, ($1->'_o'->>0)::numeric, ($1->'_o'->>1)::numeric) asc nulls last, l.ends_at asc$o$ end
    else null end;
  ord := coalesce(ord, case when g->>'view' = 'closed' then 'l.ends_at desc'
    else 'l.boosted desc, l.promo_rank desc, case when l.promo_rank > 0 then l.top_at end desc nulls last, l.ends_at asc' end);
  return query execute format('select l.* from lots l where %s order by %s, l.id limit $2 offset $3', search_where(g), ord)
    using g, least(greatest(coalesce(p_limit, 49), 1), 100), least(greatest(coalesce(p_offset, 0), 0), 5000);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Buying one
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.boost_ref(p_id bigint) returns text
language sql immutable as $$ select 'BO-' || lpad(p_id::text, 5, '0') $$;

create or replace function public.boost_count(p_owner uuid, p_cars boolean) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from lots where seller_id = p_owner and status = 'live' and category = any (boost_categories(p_cars))
$$;

-- what one would lift and cost a business now, and why it can't be bought (null when it can)
create or replace function public.boost_offer(p_store bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  with b as (select coalesce((value->>'on')::boolean, false) as is_on, coalesce((value->>'cars')::boolean, false) as cars from settings where key = 'boosts'),
  x as (
    select s.owner_id, store_live(s) as live, coalesce(p.plan, 'store') as plan, b.is_on and platform_mode() as is_on, b.cars, service_price('boost') as each,
           boost_count(s.owner_id, b.cars) as n,
           (select count(*)::int from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.category = any (boost_car_categories())) as cars_up,
           exists (select 1 from boosts w where w.store_id = s.id and w.status = 'waiting') as waiting
      from stores s left join store_private p on p.store_id = s.id cross join b where s.id = p_store)
  select jsonb_build_object('days', (boost_limits()->>'days')::int, 'each', each, 'cars', cars, 'cars_up', cars_up, 'listings', n, 'price', round(each * n, 2),
    'why', case when not (plan = any (boost_levels())) then 'package' when not live then 'store' when not is_on or each is null then 'off'
                when waiting then 'ahead' when n = 0 then 'none' end)
    from x
$$;

-- the owner's: at the price for the listings the page said it lifts, or it says the new one
create or replace function public.boost_start(p_listings int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('store'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid; o jsonb; n int; s service_sales%rowtype; b boosts%rowtype;
begin
  if exists (select 1 from profiles where id = v_owner and (suspended or deleted_at is not null)) then raise exception 'account_suspended'; end if;
  perform pg_advisory_xact_lock(hashtext('boost:' || v_store));
  o := boost_offer(v_store); n := (o->>'listings')::int;
  case o->>'why'
    when 'package' then raise exception 'boost:boosts come with a Premium or Ultimate dealer package';
    when 'store' then raise exception 'boost:your store has to be on show to boost its listings';
    when 'off' then raise exception 'boost:boosts aren''t for sale right now. Try again later';
    when 'ahead' then raise exception 'boost:you''ve lined up your next boost already. You can buy another once it starts';
    when 'none' then raise exception 'boost:you have nothing up that a boost lifts';
    else null;
  end case;
  if p_listings is distinct from n then
    raise exception 'boost:it lifts % now, so the price has changed to %. Check it, then pay', case when n = 1 then '1 listing' else n || ' listings' end, catalogue_dollars((o->>'price')::numeric);
  end if;
  insert into service_sales (kind, user_id, what, amount, gst)
  values ('boost', v_owner, case when n = 1 then '1 listing' else n || ' listings' end, (o->>'price')::numeric, round((o->>'price')::numeric / 11, 2)) returning * into s;
  insert into boosts (store_id, owner_id, sale_id, listings, cars) values (v_store, v_owner, s.id, n, (o->>'cars')::boolean) returning * into b;
  return service_doc(s) || jsonb_build_object('boost', b.id);
end $$;

-- on its way: everything it lifts goes to the top, for 7 days from now
create or replace function public.boost_begin(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b boosts%rowtype; v_state text; n int;
begin
  update boosts set status = 'running', starts_at = now(), ends_at = now() + make_interval(days => (boost_limits()->>'days')::int) where id = p_id returning * into b;
  select state into v_state from stores where id = b.store_id;
  update lots set boosted = true, top_at = now() where seller_id = b.owner_id and status = 'live' and category = any (boost_categories(b.cars));
  get diagnostics n = row_count;
  perform queue_notice(b.owner_id, 'seller', 'Your boost has started',
    case n when 0 then 'Listings you put up come' when 1 then 'Your listing comes' else 'Your ' || n || ' listings come' end || ' before every listing that isn''t boosted, in our default search order, until '
      || local_when(b.ends_at, v_state) || '.' || case when n > 0 then ' Any you put up before then are boosted too.' else '' end, '/dealer/boosts', 'boost-start:' || b.id);
end $$;

-- paid for: it starts now, or when the one that's running ends
create or replace function public.boost_paid(p_sale bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b boosts%rowtype; r boosts%rowtype; o jsonb;
begin
  select * into b from boosts where sale_id = p_sale and status = 'unpaid';
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtext('boost:' || b.store_id));
  select * into b from boosts where id = b.id for update;
  if b.status <> 'unpaid' then return; end if;
  o := boost_offer(b.store_id);
  -- two pages open, say, or the package or store gone while they paid: given straight back
  if o->>'why' in ('ahead', 'package', 'store') then
    update boosts set status = 'stopped', stopped_at = now() where id = b.id;
    perform service_refund(p_sale, case o->>'why' when 'ahead' then 'You had your next boost lined up already' else 'Boosts need a Premium or Ultimate dealer package, with your store on show' end);
    return;
  end if;
  select * into r from boosts where store_id = b.store_id and status = 'running';
  if found then
    update boosts set status = 'waiting', starts_at = r.ends_at, ends_at = r.ends_at + make_interval(days => (boost_limits()->>'days')::int) where id = b.id;
  else
    perform boost_begin(b.id);
  end if;
end $$;

create or replace function public.service_deliver(s public.service_sales) returns void
language plpgsql security definer set search_path = public as $$
begin
  if s.kind = 'check' then perform background_bought(s.id); end if;
  if s.kind = 'courier' then perform courier_paid(s.id); end if;
  if s.kind = 'boost' then perform boost_paid(s.id); end if;
  if s.kind = 'report' then update vehicle_reports set status = 'waiting', next_at = now() where sale_id = s.id and status = 'unpaid'; end if;
end $$;

-- given back in full by our team (the one refund flow, migration 142): it stops
create or replace function public.boost_given_back() returns trigger
language plpgsql security definer set search_path = public as $$
declare b boosts%rowtype;
begin
  update boosts set status = 'stopped', stopped_at = now() where sale_id = new.id and status in ('waiting', 'running') returning * into b;
  if found then perform boost_flags(b.owner_id); end if;
  return null;
end $$;
create trigger zz_service_sales_boost after update of status on public.service_sales
  for each row when (new.kind = 'boost' and new.status = 'refunded' and old.status <> 'refunded') execute function public.boost_given_back();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The clock: every minute
-- ---------------------------------------------------------------------------------------------------------------------
-- which of a business's listings are lifted (everyone's, with no one named): a boost that's over, or a store that's come off show or back on
create or replace function public.boost_flags(p_owner uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update lots l set boosted = x.want
    from (select c.id, boost_lifts(c.seller_id, c.category) as want
            from (select id, seller_id, category from lots where status = 'live' and boosted and (p_owner is null or seller_id = p_owner)
                  union
                  select l2.id, l2.seller_id, l2.category from boosts b join lots l2 on l2.seller_id = b.owner_id and l2.status = 'live'
                   where b.status = 'running' and (p_owner is null or b.owner_id = p_owner)) c) x
   where l.id = x.id and l.boosted is distinct from x.want;
  get diagnostics n = row_count;
  return n;
end $$;

-- what a boost did: the views and leads of the listings it lifts in the whole days it's had (never the day it started, or the
-- one it ended), beside the same number of days before it. Null in its first two days.
create or replace function public.boost_counts(p_owner uuid, p_cars boolean, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select id from lots where seller_id = p_owner and published_at is not null and category = any (boost_categories(p_cars))),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b)
  select jsonb_build_object(
    'views', (select coalesce(sum(d.views), 0)::int from lot_daily d where d.lot_id in (select id from mine) and d.day between p_from and p_to),
    'leads', (select count(*) from lot_enquiries e, span where e.lot_id in (select id from mine) and e.created_at >= span.a and e.created_at < span.b)
      + (select count(*) from chats c, span where c.lot_id in (select id from mine) and c.started_at >= span.a and c.started_at < span.b)
      + (select count(*) from lot_calls c where c.lot_id in (select id from mine) and c.day between p_from and p_to)
      + (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b)
      + (select count(distinct (b.lot_id, b.bidder_id)) from bids b, span where b.lot_id in (select id from mine) and b.created_at >= span.a and b.created_at < span.b))
$$;
create or replace function public.boost_results(b public.boosts, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with d as (select (b.starts_at at time zone 'Australia/Brisbane')::date as on_day, (least(b.ends_at, coalesce(b.stopped_at, b.ends_at), p_now) at time zone 'Australia/Brisbane')::date as off_day),
  n as (select on_day, off_day, off_day - on_day - 1 as days from d)
  select case when b.status in ('running', 'ended', 'stopped') and n.days >= 1 then jsonb_build_object('days', n.days,
    'during', boost_counts(b.owner_id, b.cars, n.on_day + 1, n.off_day - 1), 'before', boost_counts(b.owner_id, b.cars, n.on_day - n.days, n.on_day - 1)) end from n
$$;
create or replace function public.boost_tally(p jsonb) returns text
language sql immutable set search_path = public as $$
  select case when (p->>'views')::int = 1 then '1 view' else to_char((p->>'views')::int, 'FM999,999,990') || ' views' end || ' and '
      || case when (p->>'leads')::int = 1 then '1 lead' else to_char((p->>'leads')::int, 'FM999,999,990') || ' leads' end
$$;
create or replace function public.boost_results_words(p jsonb) returns text
language sql immutable set search_path = public as $$
  select case when p is null then '' else ' In its ' || case when (p->>'days')::int = 1 then 'full day' else (p->>'days') || ' full days' end || ' your listings had '
    || w.a || ', against ' || w.b || ' in the ' || case when (p->>'days')::int = 1 then 'day' else (p->>'days') || ' days' end || ' before.' end
    from (select boost_tally(p->'during') a, boost_tally(p->'before') b) w
$$;

create or replace function public.boost_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b boosts%rowtype; v_ended int := 0; v_started int := 0; v_flags int; v_again int;
begin
  for b in update boosts set status = 'ended' where status = 'running' and ends_at <= p_now returning * loop
    v_ended := v_ended + 1;
    perform queue_notice(b.owner_id, 'seller', 'Your boost has ended', 'Your 7-day boost has ended.' || boost_results_words(boost_results(b, p_now))
      || case when exists (select 1 from boosts w where w.store_id = b.store_id and w.status = 'waiting') then ' Your next one starts now.' else '' end, '/dealer/boosts', 'boost-end:' || b.id);
  end loop;
  -- the next one, as soon as its business's last one has ended (once its store's on show, if it isn't)
  for b in select w.* from boosts w join stores s on s.id = w.store_id
            where w.status = 'waiting' and w.starts_at <= p_now and store_live(s) and not exists (select 1 from boosts r where r.store_id = w.store_id and r.status = 'running') order by w.id loop
    perform boost_begin(b.id);
    v_started := v_started + 1;
  end loop;
  v_flags := boost_flags();
  -- two weeks since a Premium or Ultimate dealer's listing was at the top of its level: back there
  update lots set top_at = p_now
   where status = 'live' and dealer_tier = any (boost_levels()) and top_at <= p_now - make_interval(days => (boost_limits()->>'again')::int);
  get diagnostics v_again = row_count;
  return jsonb_build_object('ended', v_ended, 'started', v_started, 'changed', v_flags, 'again', v_again);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The dealer dashboard's Boosts page, and our team's
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.boost_doc(b public.boosts) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'ref', boost_ref(b.id), 'status', b.status, 'listings', b.listings, 'cars', b.cars, 'starts_at', b.starts_at, 'ends_at', b.ends_at,
    'starts', local_when(b.starts_at, (select state from stores where id = b.store_id)), 'ends', local_when(coalesce(b.stopped_at, b.ends_at), (select state from stores where id = b.store_id)),
    'results', boost_results(b), 'sale', (select service_doc(s) from service_sales s where s.id = b.sale_id))
$$;

-- everyone on the business's team sees it; its owner buys (the store right)
create or replace function public.dealer_boosts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('reports'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid; v_state text; v_plan text; v_live boolean; v_mine boolean := (a->'rights') ? 'store';
begin
  select s.state, coalesce(p.plan, 'store'), store_live(s) into v_state, v_plan, v_live from stores s left join store_private p on p.store_id = s.id where s.id = v_store;
  return jsonb_build_object('store', a->>'name', 'plan', v_plan, 'live', v_live, 'levels', to_jsonb(boost_levels()), 'owner', v_mine,
    -- the boost that comes with the package: how many listings have it, and the next to go back up
    'again', jsonb_build_object('on', v_live and v_plan = any (boost_levels()), 'days', (boost_limits()->>'again')::int,
      'listings', (select count(*) from lots l where l.seller_id = v_owner and l.status = 'live' and l.dealer_tier = any (boost_levels())),
      'next', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'on', to_char(greatest(x.top_at + make_interval(days => (boost_limits()->>'again')::int), now()) at time zone state_tz(v_state), 'FMDay FMDD FMMonth')) order by x.top_at, x.id)
        from (select l.id, l.title, l.top_at from lots l where l.seller_id = v_owner and l.status = 'live' and l.dealer_tier = any (boost_levels()) order by l.top_at, l.id limit (boost_limits()->>'next')::int) x), '[]'::jsonb)),
    'offer', boost_offer(v_store),
    'running', (select boost_doc(b) from boosts b where b.store_id = v_store and b.status = 'running'),
    'waiting', (select boost_doc(b) from boosts b where b.store_id = v_store and b.status = 'waiting'),
    'past', coalesce((select jsonb_agg(boost_doc(b) order by b.id desc) from (select * from boosts p where p.store_id = v_store and p.status in ('ended', 'stopped') and p.starts_at is not null order by p.id desc limit (boost_limits()->>'past')::int) b), '[]'::jsonb));
end $$;

-- our team's, on Admin → Stores: whether they're for sale, and for cars too; and who's boosted
create or replace function public.boosts_staff() returns jsonb
language sql stable security definer set search_path = public as $$
  select (select value from settings where key = 'boosts') || jsonb_build_object('each', service_price('boost'),
    'running', coalesce((select jsonb_agg(jsonb_build_object('store', b.store_id, 'name', s.name, 'listings', b.listings, 'cars', b.cars, 'ends', local_when(b.ends_at, s.state), 'sale', b.sale_id, 'owner', b.owner_id) order by b.ends_at, b.id)
      from boosts b join stores s on s.id = b.store_id where b.status = 'running'), '[]'::jsonb),
    'waiting', (select count(*) from boosts where status = 'waiting'),
    'sold', (select jsonb_build_object('n', count(*), 'amount', coalesce(sum(v.amount - v.gst), 0)) from service_sales v where v.kind = 'boost' and v.status = 'paid' and v.paid_at > now() - interval '30 days'))
$$;

create or replace function public.admin_boosts_set(p_on boolean, p_cars boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  update settings set value = value || jsonb_strip_nulls(jsonb_build_object('on', p_on, 'cars', p_cars)) where key = 'boosts';
  return boosts_staff();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Functions changed only here
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare d text; was text; w text[]; n int;
begin
  foreach w slice 1 in array array[
    -- the search engine's copy of a listing has where it's placed: when it was last put at the top, in microseconds (an engine
    -- can't always sort dates that some listings haven't got)
    ['public.search_doc(public.lots)', '''promo_rank'', l.promo_rank,', '''promo_rank'', l.promo_rank, ''boosted'', l.boosted, ''top_at'', case when l.promo_rank > 0 then (extract(epoch from l.top_at) * 1000000)::bigint end,', '1'],
    -- a boost on a monthly invoice, in the books and given back
    ['public.fee_refund_of(text, bigint)', 'case c.fee_account when ''4180'' then ''Courier'' else', 'case c.fee_account when ''4180'' then ''Courier'' when ''4190'' then ''Boost'' else', '1'],
    ['public.ledger_billing_charge(public.billing_charges)', 'case c.fee_account when ''4180'' then ''courier'' else', 'case c.fee_account when ''4180'' then ''courier'' when ''4190'' then ''boost'' else', '1'],
    ['public.ledger_fee_refund(public.fee_refunds)', 'then ''a courier booking'' else', 'then ''a courier booking'' when kind = ''boost'' then ''a boost'' else', '1'],
    -- who's told about its price going up
    ['public.admin_price_plan(text, int, numeric, numeric, numeric, date, text, boolean)', 'catalogue_members()', 'catalogue_members(p.code)', '2']
  ] loop
    was := pg_get_functiondef(w[1]::regprocedure);
    n := (length(was) - length(replace(was, w[2], ''))) / length(w[2]);
    if n <> w[4]::int then raise exception '% says "%" % times, not %', w[1], w[2], n, w[4]; end if;
    d := replace(was, w[2], w[3]);
    execute d;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what: the business's owner and team, our team, and the API's alone
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['boost_categories(boolean)', 'catalogue_members(text)', 'boost_lifts(uuid, text)', 'lot_place_rules()', 'boost_count(uuid, boolean)', 'boost_offer(bigint)', 'boost_begin(bigint)',
      'boost_paid(bigint)', 'boost_given_back()', 'boost_flags(uuid)', 'boost_counts(uuid, boolean, date, date)', 'boost_results(boosts, timestamptz)', 'boost_sweep(timestamptz)', 'boost_doc(boosts)', 'boosts_staff()',
      'service_deliver(service_sales)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['boost_start(int)', 'dealer_boosts()', 'admin_boosts_set(boolean, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
