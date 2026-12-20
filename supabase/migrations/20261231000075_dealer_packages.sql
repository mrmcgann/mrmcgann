-- Dealer packages, the Trade Me way (stage 2 of the ecosystem plan, docs/ecosystem-plan.md; Rory, 20 December 2026:
-- "Base them on Trade Me's dealer packages exchanged in AUD").
--
-- Trade Me sells dealers a package by the month: a level (Lite, Standard, Enhanced, Premium, Ultimate) and how many
-- listings can be up at once, priced per listing a month. Every listing up to that number lists with no listing fee,
-- shown the way its level is (the higher the level, the higher in search), and an asking-price listing stays up while the
-- package does ("no need to relist"). Ours is the same, as a plan on the business's store:
--  - The prices (settings selling.dealer_packages, GST included, per listing a month; the catalogue's dealer.* products):
--    Trade Me's rates per listing from July 2024 as AutoTalk reported them (Enhanced NZ$96, Premium NZ$164, Ultimate
--    NZ$236, before GST), its 5% rise in July 2025 and the lowest of its 5 to 8% rises in October 2026, at A$0.82 to the
--    NZ dollar as the store prices were; Lite and Standard, which Trade Me doesn't publish, from Enhanced by Trade Me's own
--    engagement figures (Lite 1, Standard 1.7, Enhanced 2). A$43, 74, 87, 148 and 213 before GST.
--  - A store's plan (store_private.plan: 'store', the store on its own, or a level with its listing_limit, 10 to 500 by
--    selling.dealer_limits): chosen while no month is running (store_plan_set) and changed while paying
--    (store_plan_change, once Stripe has the new price): costing more starts now (Stripe charges the rest of the month),
--    costing less starts with the next month (next_plan, next_limit, next_from). A level is for a business our team has
--    cleared (its motor dealer licence checked, or dealer_ok with why). Every level includes the store page.
--  - What a level lists with (dealer_plan): Lite Basic, Standard Standard, Enhanced Standard with Highlight, Premium and
--    Ultimate Premium; lots.dealer_tier and the promotion rank put each level in its place in search (Ultimate 5,
--    Premium 4, Enhanced 3, Standard 2, Lite 1, a private seller's Basic 0; a private seller's Premium or Standard ranks
--    with the level that lists that way).
--  - Covered listings: listing_quote() counts the package as paid for (nothing due for the level's options, the
--    difference for more), and applying it or paying the difference records the package's credit (listing_fees.dealer,
--    "Covered by your Premium dealer package"). While a listing is covered, what the package paid for it is the level's
--    value (listing_paid_value), whatever the level is now. Parts aren't covered (they're free to list). Over the
--    package's number a listing pays its own fee, as anyone's does. Editing a covered listing into a higher price band
--    costs nothing for the level's part.
--  - The clock (dealer_sweep): a cheaper plan starts on its day (the listings over a lower number stop being covered: an
--    asking price comes down, an auction runs on as it was paid for); a covered asking price that's due to end runs on
--    while the package does; when a package ends, the asking prices it covered come down and its auctions run on.
--  - Each month paid is recorded with its plan (store_payments.plan, listing_limit, part for the rest of a month) and
--    posted to 4160 Dealer packages, not 4120 Store fees.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The prices
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings
   set value = value || jsonb_build_object(
     'dealer_packages', jsonb_build_object('lite', 47.3, 'standard', 81.4, 'enhanced', 95.7, 'premium', 162.8, 'ultimate', 234.3),
     'dealer_limits', jsonb_build_object('min', 10, 'max', 500))
 where key = 'selling' and not (value ? 'dealer_packages');

-- the Terms and the seller terms with dealer packages in them (MARKET_TERMS_VERSION 20 December 2026): members accept them again
update public.settings set value = value || '{"buyer_version": "2026-12-20", "seller_version": "2026-12-20"}' where key = 'terms';

insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort) values
  ('4160', 'Dealer packages', 'income', true, null, 'Dealers'' packages by the month, before GST.', 75)
on conflict (code) do nothing;

insert into public.catalogue_products (code, name, phrase, settings_key, amount_path, rate_path, limit_path, limit_kind, banded, account, notice_days, plannable, link, sort) values
  ('dealer.lite', 'Lite dealer package, each listing a month', 'a Lite dealer package (each listing, a month)', 'selling', '{dealer_packages,lite}', null, null, null, false, '4160', 30, false, '/account/store', 210),
  ('dealer.standard', 'Standard dealer package, each listing a month', 'a Standard dealer package (each listing, a month)', 'selling', '{dealer_packages,standard}', null, null, null, false, '4160', 30, false, '/account/store', 220),
  ('dealer.enhanced', 'Enhanced dealer package, each listing a month', 'an Enhanced dealer package (each listing, a month)', 'selling', '{dealer_packages,enhanced}', null, null, null, false, '4160', 30, false, '/account/store', 230),
  ('dealer.premium', 'Premium dealer package, each listing a month', 'a Premium dealer package (each listing, a month)', 'selling', '{dealer_packages,premium}', null, null, null, false, '4160', 30, false, '/account/store', 240),
  ('dealer.ultimate', 'Ultimate dealer package, each listing a month', 'an Ultimate dealer package (each listing, a month)', 'selling', '{dealer_packages,ultimate}', null, null, null, false, '4160', 30, false, '/account/store', 250)
on conflict (code) do nothing;

insert into public.catalogue_prices (product, band, starts_on, amount, why, applied_at)
select p.code, null, date '2026-01-01', catalogue_number(s.value, p.amount_path), 'The price at launch', now()
  from public.catalogue_products p join public.settings s on s.key = p.settings_key
 where p.code like 'dealer.%' and catalogue_number(s.value, p.amount_path) between 0 and 10000
on conflict do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A store's plan, what it pays each month, the listings a package covers and its credits
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_tiers() returns text[]
language sql immutable as $$ select array['lite', 'standard', 'enhanced', 'premium', 'ultimate'] $$;

alter table public.store_private
  add column if not exists plan text not null default 'store',
  add column if not exists listing_limit int,
  add column if not exists next_plan text,
  add column if not exists next_limit int,
  add column if not exists next_from timestamptz,
  add column if not exists dealer_ok_at timestamptz,
  add column if not exists dealer_ok_by uuid,
  add column if not exists dealer_ok_why text;
alter table public.store_private drop constraint if exists store_private_plan;
alter table public.store_private add constraint store_private_plan check (
  plan in ('store', 'lite', 'standard', 'enhanced', 'premium', 'ultimate') and (plan = 'store') = (listing_limit is null)
  and (listing_limit is null or listing_limit between 1 and 1000)
  and (next_plan is null or next_plan in ('store', 'lite', 'standard', 'enhanced', 'premium', 'ultimate'))
  and (next_plan is null) = (next_from is null) and (next_plan is null or (next_plan = 'store') = (next_limit is null))
  and (next_limit is null or next_limit between 1 and 1000) and char_length(coalesce(dealer_ok_why, '')) <= 300);
create index if not exists store_private_next_from on public.store_private (next_from) where next_from is not null;

alter table public.store_payments
  add column if not exists plan text,
  add column if not exists listing_limit int,
  add column if not exists part boolean not null default false;

alter table public.listing_fees add column if not exists dealer text;
alter table public.listing_fees drop constraint if exists listing_fees_dealer;
alter table public.listing_fees add constraint listing_fees_dealer check (dealer is null or (kind = 'credit' and dealer in ('lite', 'standard', 'enhanced', 'premium', 'ultimate')));

alter table public.lots add column if not exists dealer_tier text;
alter table public.lots drop constraint if exists lots_dealer_tier;
alter table public.lots add constraint lots_dealer_tier check (dealer_tier in ('lite', 'standard', 'enhanced', 'premium', 'ultimate'));
create index if not exists lots_dealer_covered on public.lots (seller_id) where dealer_tier is not null;

-- The promotion rank, with each level in its place (search's "Featured first" and a store's own order use it)
drop index if exists public.lots_live_promo;
alter table public.lots drop column if exists promo_rank;
alter table public.lots add column promo_rank smallint generated always as (
  case when dealer_tier = 'ultimate' then 5 when package = 'premium' then 4 when dealer_tier = 'enhanced' then 3
       when package = 'standard' then 2 when dealer_tier = 'lite' then 1 else 0 end) stored;
create index if not exists lots_live_promo on public.lots (promo_rank desc, ends_at, id) where status = 'live';
-- the search engine holds the old ranks: every listing goes to it again
select public.search_queue_all();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What a level lists with, and what a plan costs
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_plan(p_tier text) returns jsonb
language sql immutable as $$
  select case p_tier when 'lite' then '{"package": "basic", "extras": []}'::jsonb
                     when 'standard' then '{"package": "standard", "extras": []}'::jsonb
                     when 'enhanced' then '{"package": "standard", "extras": ["highlight"]}'::jsonb
                     when 'premium' then '{"package": "premium", "extras": []}'::jsonb
                     when 'ultimate' then '{"package": "premium", "extras": []}'::jsonb end
$$;

-- Two plans together: the better package and every extra of either
create or replace function public.listing_plan_union(a jsonb, b jsonb) returns jsonb
language sql stable set search_path = public as $$
  select listing_plan_clean(jsonb_build_object(
    'package', case when listing_package_rank(b->>'package') > listing_package_rank(coalesce(a->>'package', 'basic')) then b->>'package'
                    else coalesce(a->>'package', 'basic') end,
    'extras', (select coalesce(jsonb_agg(distinct e), '[]'::jsonb) from (
                 select jsonb_array_elements_text(coalesce(a->'extras', '[]'::jsonb)) e
                 union select jsonb_array_elements_text(coalesce(b->'extras', '[]'::jsonb))) x)))
$$;

-- A plan by the month, GST included: the store on its own, or a level for its number of listings
create or replace function public.store_plan_price(p_plan text, p_limit int) returns numeric
language sql stable security definer set search_path = public as $$
  select case when p_plan = 'store' then coalesce(catalogue_number(value, '{store_price}'), 71.5)
              when p_plan = any (dealer_tiers()) and p_limit > 0 then round(catalogue_number(value, array['dealer_packages', p_plan]) * p_limit, 2) end
    from settings where key = 'selling'
$$;

-- The fewest and most listings a package can have up at once
create or replace function public.dealer_limits() returns int[]
language sql stable security definer set search_path = public as $$
  select array[coalesce(catalogue_number(value, '{dealer_limits,min}')::int, 10), coalesce(catalogue_number(value, '{dealer_limits,max}')::int, 500)]
    from settings where key = 'selling'
$$;

-- How many of a seller's listings their package covers now (up, or finished and about to go up)
create or replace function public.dealer_used(p_seller uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from lots where seller_id = p_seller and dealer_tier is not null and status in ('draft', 'scheduled', 'live')
$$;

-- A seller's package while their store is on show: its store, level, number and how many it covers now
create or replace function public.dealer_package_of(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', s.id, 'tier', p.plan, 'limit', p.listing_limit, 'used', dealer_used(p_seller))
    from stores s join store_private p on p.store_id = s.id
   where s.owner_id = p_seller and p.plan <> 'store' and store_live(s)
$$;

-- The package covering a listing nobody has paid for, if its seller's package has room (never parts: they're free).
-- p_except: a payment being recorded for it right now, which doesn't count as paid yet.
create or replace function public.dealer_cover(p_lot bigint, p_except bigint default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v jsonb;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is null or l.status not in ('draft', 'scheduled') or l.category = any (parts_categories()) then return null; end if;
  if exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid' and id is distinct from p_except) then return null; end if;
  v := dealer_package_of(l.seller_id);
  if v is null or (v->>'used')::int >= (v->>'limit')::int then return null; end if;
  return v || jsonb_build_object('plan', dealer_plan(v->>'tier'));
end $$;

-- What's been paid for a listing: its fees and credits, and while a package covers it, the value of the package's level
-- (its own credits are what it was worth when it was covered, and count for nothing once it isn't)
create or replace function public.listing_paid_value(p_lot bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(amount) from listing_fees where lot_id = p_lot and status = 'paid' and dealer is null), 0)
       + coalesce((select listing_price(dealer_plan(l.dealer_tier), listing_lot_band(p_lot)) from lots l where l.id = p_lot and l.dealer_tier is not null), 0)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Covered listings: the quote counts the package as paid, applying it or paying the rest records its credit
-- ---------------------------------------------------------------------------------------------------------------------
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
  v_price := listing_price(v_plan, v_band);
  return jsonb_build_object('package', v_plan->'package', 'extras', v_plan->'extras', 'band', v_band, 'price', v_price, 'paid', v_paid,
    'due', greatest(v_price - v_paid, 0), 'has_paid', exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid'),
    'more', listing_plan_more(l.package, l.extras, v_plan), 'status', l.status,
    'current', case when v_cover is null then jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras))
                    else listing_plan_union(jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras)), v_cover->'plan') end,
    'covered', case when v_pkg is not null then jsonb_build_object('tier', v_pkg->'tier', 'used', v_pkg->'used', 'limit', v_pkg->'limit', 'now', v_pkg->'now') end);
end $$;

-- The credit a package gives a listing it covers: the value of its level's options, no money moved. With the seller's
-- lock, so two listings never take the last place.
create or replace function public.dealer_cover_apply(p_lot bigint, p_plan jsonb, p_except bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_cover jsonb; v_plan jsonb; v_band int;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('dealer:' || l.seller_id::text));
  v_cover := dealer_cover(p_lot, p_except);
  if v_cover is null then return null; end if;
  v_band := listing_lot_band(p_lot);
  v_plan := listing_plan_union(coalesce(p_plan, jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras))), v_cover->'plan');
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, dealer)
  values (p_lot, l.seller_id, 'credit', listing_price(v_cover->'plan', v_band), 0,
          'Covered by your ' || initcap(v_cover->>'tier') || ' dealer package', v_plan || jsonb_build_object('band', v_band), v_cover->>'tier');
  update lots set dealer_tier = v_cover->>'tier', updated_at = now() where id = p_lot;
  return v_plan;
end $$;

create or replace function public.apply_listing_plan(p_lot bigint, p_seller uuid, p_plan jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; q jsonb; v_plan jsonb; v_covered jsonb;
begin
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from p_seller then raise exception 'not_seller'; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'already_listed'; end if;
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

-- A payment for a listing (record_listing_fee, migration 47): on one a package covers, the payment is for more than its
-- level gives, so the level's options go with it and its credit is recorded beside it
create or replace function public.record_listing_fee(p_lot bigint, p_seller uuid, p_amount numeric, p_intent text, p_plan jsonb default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_id bigint; v_plan jsonb; v_paid boolean; v_cover jsonb;
begin
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.seller_id is distinct from p_seller then raise exception 'not_seller'; end if;
  select id into v_id from listing_fees where stripe_payment_intent = p_intent;
  if v_id is not null then return v_id; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'already_listed'; end if;
  v_paid := exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid');
  v_plan := listing_plan_merge(p_lot, p_plan);
  if not v_paid then
    perform pg_advisory_xact_lock(hashtext('dealer:' || p_seller::text));
    v_cover := dealer_cover(p_lot);
    if v_cover is not null then v_plan := listing_plan_union(v_plan, v_cover->'plan'); end if;
  end if;
  if (v_paid or l.status = 'live') and not listing_plan_more(l.package, l.extras, v_plan) then raise exception 'already_paid'; end if;
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
  values (p_lot, p_seller, 'fee', p_amount, round(p_amount / 11, 2), p_intent, v_plan || jsonb_build_object('band', listing_lot_band(p_lot)))
  returning id into v_id;
  if v_cover is not null then perform dealer_cover_apply(p_lot, v_plan, v_id); end if;
  update lots set package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Choosing and changing a plan
-- ---------------------------------------------------------------------------------------------------------------------
-- Our team has cleared the business for a dealer package (its motor dealer licence checked, or cleared without one)
create or replace function public.dealer_cleared(p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select licence_checked_at is not null or dealer_ok_at is not null from store_private where store_id = p_store), false)
$$;

create or replace function public.store_plan_check(p_store bigint, p_plan text, p_limit int) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_lim int[] := dealer_limits();
begin
  if p_plan is null or not (p_plan = 'store' or p_plan = any (dealer_tiers())) then raise exception 'plan_unknown'; end if;
  if p_plan <> 'store' then
    if not dealer_cleared(p_store) then raise exception 'plan_dealer'; end if;
    if p_limit is null or p_limit < v_lim[1] or p_limit > v_lim[2] then
      raise exception 'plan_limit:a package covers from % to % listings at once', v_lim[1], v_lim[2];
    end if;
  end if;
end $$;

-- The owner, while no month is running: the plan their next payment is for
create or replace function public.store_plan_set(p_plan text, p_limit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v_limit int := case when p_plan = 'store' then null else p_limit end;
begin
  select * into s from stores where owner_id = (select auth.uid()) for update;
  if not found then raise exception 'no_store'; end if;
  if s.paid_until is not null and s.paid_until > now() then raise exception 'plan_paying'; end if;
  perform store_plan_check(s.id, p_plan, p_limit);
  update store_private set plan = p_plan, listing_limit = v_limit, next_plan = null, next_limit = null, next_from = null where store_id = s.id;
  return jsonb_build_object('plan', p_plan, 'limit', v_limit, 'price', store_plan_price(p_plan, v_limit));
end $$;

-- The listings a package covers, shown its level's way: the level's options with whatever was paid for on top
create or replace function public.dealer_relevel(p_store bigint) returns int
language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_tier text; v_live boolean; r record; v_plan jsonb; f record; n int := 0;
begin
  select s.owner_id, p.plan, store_live(s) into v_owner, v_tier, v_live from stores s join store_private p on p.store_id = s.id where s.id = p_store;
  if v_owner is null or v_tier = 'store' or not v_live then return 0; end if;
  for r in select id from lots where seller_id = v_owner and dealer_tier is not null and status in ('draft', 'scheduled', 'live') order by id for update loop
    v_plan := dealer_plan(v_tier);
    for f in select plan from listing_fees where lot_id = r.id and kind = 'fee' and status = 'paid' loop
      v_plan := listing_plan_union(v_plan, f.plan);
    end loop;
    update lots set dealer_tier = v_tier, package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')),
           updated_at = now()
     where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- A listing a package stops covering: an asking price comes down, an auction runs on as it was paid for, and one that
-- isn't up yet is Basic again, its credit counting for nothing (anything paid on top still counts towards what it takes)
create or replace function public.dealer_uncover(p_lot bigint, p_why text) returns text
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_plan jsonb := '{"package": "basic", "extras": []}'::jsonb; f record;
begin
  select * into l from lots where id = p_lot for update;
  if not found or l.dealer_tier is null then return null; end if;
  if l.method = 'classified' and l.status = 'live' then
    update lots set status = 'cancelled', withdrawn_at = now(), ends_at = least(ends_at, now()), dealer_tier = null, updated_at = now() where id = p_lot;
    insert into lot_private (lot_id, withdrawn_by, withdrawn_reason) values (p_lot, null, left('Dealer package: ' || p_why, 200))
    on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
    return 'down';
  end if;
  if l.status in ('draft', 'scheduled') then
    update listing_fees set status = 'refunded', refunded_at = now() where lot_id = p_lot and dealer is not null and status = 'paid';
  else
    for f in select plan from listing_fees where lot_id = p_lot and kind = 'fee' and status = 'paid' loop
      v_plan := listing_plan_union(v_plan, f.plan);
    end loop;
  end if;
  update lots set dealer_tier = null, package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  return 'kept';
end $$;

-- Over a package's number (or with none): the listings past it stop being covered, those not up yet first, then the newest
-- (the package keeps the ones that have been up longest)
create or replace function public.dealer_trim(p_store bigint, p_why text) returns int
language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_limit int; v_tier text; v_live boolean; r record; n int := 0;
begin
  select s.owner_id, p.listing_limit, p.plan, store_live(s) into v_owner, v_limit, v_tier, v_live
    from stores s join store_private p on p.store_id = s.id where s.id = p_store;
  if v_owner is null then return 0; end if;
  if v_tier = 'store' or not v_live then v_limit := 0; end if;
  for r in select id from lots where seller_id = v_owner and dealer_tier is not null and status in ('draft', 'scheduled', 'live')
            order by status = 'live' desc, coalesce(published_at, created_at), id offset coalesce(v_limit, 0) loop
    if dealer_uncover(r.id, p_why) = 'down' then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- A cheaper plan starts on its day: the plan, then the listings it covers
create or replace function public.dealer_plan_due(p_store bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pv store_private%rowtype; s stores%rowtype; v_down int;
begin
  select * into pv from store_private where store_id = p_store for update;
  if not found or pv.next_plan is null then return null; end if;
  select * into s from stores where id = p_store;
  update store_private set plan = pv.next_plan, listing_limit = pv.next_limit, next_plan = null, next_limit = null, next_from = null
   where store_id = p_store;
  v_down := dealer_trim(p_store, 'over its new number of listings');
  perform dealer_relevel(p_store);
  if v_down > 0 then
    perform queue_notice(s.owner_id, 'seller', 'Your dealer package has changed',
      case when pv.next_plan = 'store' then 'Your store has no dealer package now, so '
           else 'Your ' || initcap(pv.next_plan) || ' dealer package covers ' || pv.next_limit || ' listings at once now, so ' end
      || v_down || case when v_down = 1 then ' asking-price listing' else ' asking-price listings' end
      || ' it covered came down. Your auctions run on until they close.', '/sell/dashboard',
      'dealer-change:' || p_store || ':' || floor(extract(epoch from now())));
  end if;
  return jsonb_build_object('plan', pv.next_plan, 'limit', pv.next_limit, 'down', v_down);
end $$;

-- The server, once Stripe has the new price: costing more starts now, costing less with the next month, the plan it has
-- already takes back a change that's waiting. p_dry says which, changing nothing.
create or replace function public.store_plan_change(p_store bigint, p_plan text, p_limit int, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype; v_old numeric; v_new numeric; v_limit int := case when p_plan = 'store' then null else p_limit end;
  v_until timestamptz; v_when text; v_down int := 0; v_used int;
begin
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'no_store'; end if;
  select * into pv from store_private where store_id = p_store for update;
  if pv.stripe_subscription is null or s.paid_until is null or s.paid_until <= now() then raise exception 'plan_not_paying'; end if;
  if pv.cancel_at is not null then raise exception 'plan_cancelled'; end if;
  perform store_plan_check(p_store, p_plan, p_limit);
  v_old := store_plan_price(pv.plan, pv.listing_limit);
  v_new := store_plan_price(p_plan, v_limit);
  v_until := s.paid_until - interval '3 days';
  v_when := case when p_plan = pv.plan and v_limit is not distinct from pv.listing_limit then case when pv.next_plan is null then 'same' else 'kept' end
                 when v_new > v_old then 'now' else 'next' end;
  if v_when = 'same' then raise exception 'plan_same'; end if;
  if p_dry then
    v_used := dealer_used(s.owner_id);
    return jsonb_build_object('when', v_when, 'from_price', v_old, 'price', v_new, 'until', v_until, 'used', v_used,
      'over', greatest(v_used - coalesce(v_limit, 0), 0));
  end if;
  if v_when = 'now' then
    update store_private set plan = p_plan, listing_limit = v_limit, next_plan = null, next_limit = null, next_from = null where store_id = p_store;
    v_down := dealer_trim(p_store, 'over its new number of listings');
    perform dealer_relevel(p_store);
  elsif v_when = 'kept' then
    update store_private set next_plan = null, next_limit = null, next_from = null where store_id = p_store;
  else
    update store_private set next_plan = p_plan, next_limit = v_limit, next_from = v_until where store_id = p_store;
  end if;
  return jsonb_build_object('when', v_when, 'from_price', v_old, 'price', v_new, 'until', v_until, 'down', v_down);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. A month paid, with its plan; the books by plan
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.record_store_payment(bigint, numeric, text, timestamptz, timestamptz, text, text);
create or replace function public.record_store_payment(p_store bigint, p_amount numeric, p_invoice text, p_start timestamptz, p_end timestamptz,
  p_customer text default null, p_subscription text default null, p_part boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; s stores%rowtype; pv store_private%rowtype;
begin
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select id into v_id from store_payments where stripe_invoice = p_invoice;
  if v_id is not null then return v_id; end if;
  -- a cheaper plan waiting for this month starts with its payment
  select * into pv from store_private where store_id = p_store;
  if pv.next_from is not null and not coalesce(p_part, false) and p_start >= pv.next_from - interval '1 hour' then
    perform dealer_plan_due(p_store);
    select * into pv from store_private where store_id = p_store;
  end if;
  insert into store_payments (store_id, amount, gst, period_start, period_end, stripe_invoice, plan, listing_limit, part)
  values (p_store, p_amount, round(p_amount / 11, 2), p_start, p_end, p_invoice, coalesce(pv.plan, 'store'), pv.listing_limit, coalesce(p_part, false))
  returning id into v_id;
  -- a few days' grace past the month, for the next payment to come through
  update stores set status = case when status = 'suspended' then status else 'active' end,
         paid_until = greatest(coalesce(paid_until, now()), coalesce(p_end, now() + interval '1 month') + interval '3 days'), updated_at = now()
   where id = p_store;
  update store_private set stripe_customer = coalesce(p_customer, stripe_customer), stripe_subscription = coalesce(p_subscription, stripe_subscription), cancel_at = null
   where store_id = p_store;
  if s.paid_until is null then
    perform queue_notice(s.owner_id, 'seller', 'Your store is live', 'Your store, ' || s.name || ', is live at tyrebiter.com.au/stores/' || s.slug
      || case when coalesce(pv.plan, 'store') <> 'store' then '. Your ' || initcap(pv.plan) || ' dealer package covers ' || pv.listing_limit
              || ' listings at once, with no listing fee' else '' end
      || '. Your listings show there, with your branding. Your tax invoice is on your store page.', '/stores/' || s.slug, 'store-live:' || p_store);
  end if;
  return v_id;
end $$;

create or replace function public.ledger_store_payment(p public.store_payments, p_event text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_owner uuid := (select owner_id from stores where id = p.store_id); v_ref text := 'ST-' || lpad(p.id::text, 5, '0');
  v_dealer boolean := coalesce(p.plan = any (dealer_tiers()), false);
  v_acct text := case when coalesce(p.plan = any (dealer_tiers()), false) then '4160' else '4120' end;
begin
  if p.amount <= 0 then return null; end if;
  if p_event = 'paid' then
    return ledger_post('store_payment', p.id::text, 'paid', p_at, v_owner, null,
      case when v_dealer then 'Dealer package ' else 'Store payment ' end || v_ref,
      jsonb_build_array(ledger_line('1110', p.amount), ledger_line(v_acct, -(p.amount - p.gst)), ledger_line('2200', -p.gst)));
  elsif p_event = 'refunded' then
    return ledger_post('store_payment', p.id::text, 'refunded', p_at, v_owner, null,
      case when v_dealer then 'Dealer package refunded ' else 'Store payment refunded ' end || v_ref,
      jsonb_build_array(ledger_line(v_acct, p.amount - p.gst), ledger_line('2200', p.gst), ledger_line('1110', -p.amount)));
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The clock: cheaper plans on their day, packages that ended, covered asking prices kept up
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_sweep() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; v_changed int := 0; v_renewed int := 0; v_down int := 0; v_kept int := 0; v_days int; x bigint; n int;
begin
  -- a cheaper plan, on its day
  for r in select store_id from store_private where next_from is not null and next_from <= now() loop
    perform dealer_plan_due(r.store_id);
    v_changed := v_changed + 1;
  end loop;
  -- a package that ended (the store's off show, or has no package now): what it covered isn't covered any more
  for r in select l.seller_id, array_agg(l.id order by l.id) ids from lots l
            where l.dealer_tier is not null and l.status in ('draft', 'scheduled', 'live')
            group by l.seller_id having dealer_package_of(l.seller_id) is null loop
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
end $$;

-- What My listings says of a listing that came down (migration 64): its seller marked it sold ('sold') or took it down
-- ('taken'), our team did ('staff', and the seller was told why), or their dealer package stopped covering it ('package')
create or replace function public.seller_lot_ended(p_lot bigint) returns text
language sql stable security definer set search_path = public as $$
  select case when p.withdrawn_by is null and p.withdrawn_reason like 'Dealer package: %' then 'package'
              when p.withdrawn_by is not distinct from l.seller_id then case when p.withdrawn_reason = 'Sold' then 'sold' else 'taken' end
              else 'staff' end
    from lots l left join lot_private p on p.lot_id = l.id
   where l.id = p_lot and l.seller_id = (select auth.uid()) and l.status = 'cancelled' and l.withdrawn_at is not null
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Editing a covered listing into a higher price band costs nothing for the level's part (seller_edit_listing,
--    migration 64, as it was but that)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.seller_edit_listing(p_lot bigint, p_seller uuid, p_row jsonb, p_reserve numeric, p_pay numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l lots%rowtype; v_new lots%rowtype;
  v_fields jsonb; v_band int; v_new_band int; v_plan jsonb; v_due numeric := 0; v_bal numeric; v_entry bigint; v_ends timestamptz;
  v_cover jsonb; v_covered numeric := 0;
begin
  select * into l from lots where id = p_lot for update;
  if not found or p_seller is null or l.seller_id is distinct from p_seller then raise exception 'edit_not_yours'; end if;
  -- the marketplace's own listings (the agent model's are corrected by our team)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'edit_not_yours'; end if;
  if l.status <> 'live' or l.live_state is not null or l.ends_at is null or l.ends_at <= now() then raise exception 'edit_closed'; end if;
  if l.bid_count > 0 then raise exception 'edit_bids'; end if;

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
      v_due := round(greatest(listing_price(v_plan, v_new_band) - listing_paid_value(p_lot) - v_covered, 0), 2);
    end if;
  end if;
  if v_due > 0 then
    if p_pay is null or p_pay < v_due then raise exception 'edit_fee:%', trim_scale(v_due); end if;
    if not is_authenticated(p_seller) then raise exception 'not_authenticated'; end if;
    perform pg_advisory_xact_lock(hashtext('balance:' || p_seller::text));
    v_bal := balance_of(p_seller);
    if v_bal < v_due then raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal); end if;
    insert into balance_entries (user_id, kind, amount, lot_id, note)
    values (p_seller, 'listing_fee', -v_due, p_lot, left('Listing fee, higher price band: ' || l.title, 300)) returning id into v_entry;
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
    values (p_lot, p_seller, 'fee', v_due, round(v_due / 11, 2), 'balance:' || v_entry,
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
                 'ship_arrange', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Our team: a business cleared for a dealer package without a motor dealer licence (a boat or trailer dealer, say)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store(p_store bigint, p_action text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select * into pv from store_private where store_id = p_store;
  if p_action = 'approve' then
    if s.approval = 'approved' then return true; end if;
    update stores set approval = 'approved', decided_at = now(), updated_at = now() where id = p_store;
    update store_private set declined_why = null, decided_by = (select auth.uid()) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store is approved', 'Your store, ' || s.name
      || ', is approved. Pay for your first month on Your store and it goes live straight away.', '/account/store', 'store-approved:' || p_store);
  elsif p_action = 'decline' then
    if s.approval = 'approved' then raise exception 'store_approved:that store is approved already: suspend it if it breaks the rules'; end if;
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update stores set approval = 'declined', decided_at = now(), updated_at = now() where id = p_store;
    update store_private set declined_why = left(trim(p_note), 500), decided_by = (select auth.uid()) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store isn''t approved yet', 'We can''t approve your store, ' || s.name || ', yet: '
      || rtrim(left(trim(p_note), 500), '.!? ') || '. Change it on Your store and save it, and we''ll look again.', '/account/store',
      'store-declined:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'licence_ok' then
    if pv.dealer_licence is null then raise exception 'no_licence'; end if;
    update store_private set licence_checked_at = now(), licence_checked_by = (select auth.uid()) where store_id = p_store;
    update stores set licence = pv.dealer_licence_state || ' motor dealer licence ' || pv.dealer_licence, updated_at = now() where id = p_store;
  elsif p_action = 'licence_clear' then
    update store_private set licence_checked_at = null, licence_checked_by = null where store_id = p_store;
    update stores set licence = null, updated_at = now() where id = p_store;
  elsif p_action = 'dealer_ok' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update store_private set dealer_ok_at = now(), dealer_ok_by = (select auth.uid()), dealer_ok_why = left(trim(p_note), 300) where store_id = p_store;
  elsif p_action = 'dealer_clear' then
    update store_private set dealer_ok_at = null, dealer_ok_by = null, dealer_ok_why = null where store_id = p_store;
  elsif p_action = 'suspend' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update stores set status = 'suspended', updated_at = now() where id = p_store;
    update store_private set note = trim(p_note) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store is suspended', 'We''ve taken your store page down: ' || trim(p_note) || ' Call us to sort it out.', '/account/store', 'store-suspended:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'reinstate' then
    update stores set status = case when paid_until is null then 'draft' else 'active' end, updated_at = now() where id = p_store;
  else raise exception 'bad_action';
  end if;
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.dealer_tiers() from public, anon, authenticated;
revoke execute on function public.dealer_plan(text) from public, anon, authenticated;
revoke execute on function public.listing_plan_union(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.store_plan_price(text, int) from public, anon, authenticated;
revoke execute on function public.dealer_limits() from public, anon, authenticated;
revoke execute on function public.dealer_used(uuid) from public, anon, authenticated;
revoke execute on function public.dealer_package_of(uuid) from public, anon, authenticated;
revoke execute on function public.dealer_cover(bigint, bigint) from public, anon, authenticated;
revoke execute on function public.dealer_cover_apply(bigint, jsonb, bigint) from public, anon, authenticated;
revoke execute on function public.dealer_cleared(bigint) from public, anon, authenticated;
revoke execute on function public.store_plan_check(bigint, text, int) from public, anon, authenticated;
revoke execute on function public.dealer_relevel(bigint) from public, anon, authenticated;
revoke execute on function public.dealer_uncover(bigint, text) from public, anon, authenticated;
revoke execute on function public.dealer_trim(bigint, text) from public, anon, authenticated;
revoke execute on function public.dealer_plan_due(bigint) from public, anon, authenticated;
revoke execute on function public.store_plan_change(bigint, text, int, boolean) from public, anon, authenticated;
revoke execute on function public.dealer_sweep() from public, anon, authenticated;
grant execute on function public.store_plan_price(text, int) to service_role;
grant execute on function public.dealer_limits() to service_role;
grant execute on function public.dealer_used(uuid) to service_role;
grant execute on function public.dealer_package_of(uuid) to service_role;
grant execute on function public.dealer_cover(bigint, bigint) to service_role;
grant execute on function public.dealer_cleared(bigint) to service_role;
grant execute on function public.dealer_relevel(bigint) to service_role;
grant execute on function public.dealer_plan_due(bigint) to service_role;
grant execute on function public.store_plan_change(bigint, text, int, boolean) to service_role;
grant execute on function public.dealer_sweep() to service_role;
revoke execute on function public.store_plan_set(text, int) from public, anon;
grant execute on function public.store_plan_set(text, int) to authenticated, service_role;
revoke all on function public.record_store_payment(bigint, numeric, text, timestamptz, timestamptz, text, text, boolean) from public, anon, authenticated;
grant execute on function public.record_store_payment(bigint, numeric, text, timestamptz, timestamptz, text, text, boolean) to service_role;
