-- Tyrebiter, Trade Me style (Rory's decision, 7 December 2026; register section 26).
--
-- No weekly auctions in the marketplace: each listing is its own timed auction, closing when its seller chose (2 to 30
-- days after it goes live, at the hour they picked on the vehicle's own clock; 14 days at 7pm unless they choose). A
-- late bid still extends the close, and a bid can still be withdrawn until it closes. A listing that doesn't sell goes
-- up again free within 90 days of when it first went live.
--
-- What a seller pays depends on how they want it shown, the way Trade Me Motors prices its listings: three packages
-- (Basic, Standard, Premium) priced by the vehicle's price band (the reserve, else the Buy Now price), plus extras paid
-- for one by one (a subtitle on the search card, a highlighted card, a spot on the home page). Standard and Premium
-- come higher in the default search order ("Featured first", labelled on the card), carry 20 photos and videos (Basic
-- 10) and include some extras. A seller can promote a live listing later and pays only the difference. Nothing here
-- claims a number of extra views: we say what each one does, never a multiple, until our own figures show it.
--
-- Only the marketplace changes (platform_mode()); the agent model's weekly and live auctions stay as they were.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The settings: prices by band, the extras, the free relist window
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || jsonb_build_object(
  'package_bands', jsonb_build_array(5000, 20000),
  'packages', jsonb_build_object('basic', jsonb_build_array(19, 39, 49), 'standard', jsonb_build_array(39, 69, 89), 'premium', jsonb_build_array(69, 109, 149)),
  'extras', jsonb_build_object('subtitle', 5, 'highlight', 9, 'feature', 29),
  'free_relist_days', 90)
 where key = 'selling' and not (value ? 'packages');

-- The marketplace has no weekly auctions (each listing closes when its seller chose); the agent model keeps its own
create or replace function public.weekly_format() returns boolean
language sql stable set search_path = public as $$
  select not platform_mode() and coalesce((select value->>'format' from public.settings where key = 'auction'), 'live') = 'weekly'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. On each listing: how long it runs and how it's shown
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots
  add column if not exists run_days smallint check (run_days between 2 and 30),          -- null: 14
  add column if not exists end_hour smallint check (end_hour between 0 and 23),          -- null: 19 (7pm), the vehicle's own clock
  add column if not exists package text not null default 'basic' check (package in ('basic', 'standard', 'premium')),
  add column if not exists extras text[] not null default '{}' check (extras <@ array['subtitle', 'highlight', 'feature']::text[]);
-- what the package and extras do, worked out once so search can sort and index on them
alter table public.lots
  add column if not exists promo_rank smallint generated always as (case package when 'premium' then 2 when 'standard' then 1 else 0 end) stored,
  add column if not exists highlighted boolean generated always as (package = 'premium' or 'highlight' = any(extras)) stored,
  add column if not exists home_feature boolean generated always as (package = 'premium' or 'feature' = any(extras)) stored,
  add column if not exists card_subtitle boolean generated always as (package in ('standard', 'premium') or 'subtitle' = any(extras)) stored;
create index if not exists lots_live_promo on public.lots (promo_rank desc, ends_at, id) where status = 'live';
create index if not exists lots_live_home_feature on public.lots (ends_at) where status = 'live' and home_feature;

-- When a listing closes: the day it goes live plus the days chosen, at the hour chosen on the vehicle's own clock
create or replace function public.listing_close_at(p_start timestamptz, p_days int, p_hour int, p_state text) returns timestamptz
language plpgsql stable set search_path = public as $$
declare v_tz text := state_tz(p_state);
  v_days int := least(greatest(coalesce(p_days, 14), 2), 30);
  v_hour int := least(greatest(coalesce(p_hour, 19), 0), 23);
  v_end timestamptz;
begin
  v_end := (((coalesce(p_start, now()) at time zone v_tz)::date + v_days) + make_time(v_hour, 0, 0)) at time zone v_tz;
  if v_end < coalesce(p_start, now()) + interval '24 hours' then v_end := v_end + interval '1 day'; end if;
  return v_end;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The prices (src/lib/listingPlans.ts says the same: tests/unit/marketplace.test.mjs holds them together)
-- ---------------------------------------------------------------------------------------------------------------------
-- each payment records the plan it bought (an upgrade is a second payment, so a listing can have several)
drop index if exists public.listing_fees_one;
alter table public.listing_fees add column if not exists plan jsonb;

-- The extras a package already includes
create or replace function public.listing_included(p_package text) returns text[]
language sql immutable as $$
  select case p_package when 'premium' then array['subtitle', 'highlight', 'feature']
                        when 'standard' then array['subtitle'] else array[]::text[] end
$$;

create or replace function public.listing_package_rank(p_package text) returns int
language sql immutable as $$
  select case p_package when 'premium' then 2 when 'standard' then 1 else 0 end
$$;

-- A plan, tidied: a known package, and only the extras it doesn't already include, once each, in order
create or replace function public.listing_plan_clean(p jsonb) returns jsonb
language sql immutable as $$
  select jsonb_build_object('package', y.pk, 'extras', coalesce((
    select jsonb_agg(e order by e) from (
      select distinct e from jsonb_array_elements_text(case when jsonb_typeof(p->'extras') = 'array' then p->'extras' else '[]'::jsonb end) e
       where e in ('subtitle', 'highlight', 'feature') and not (e = any(listing_included(y.pk)))) x), '[]'::jsonb))
  from (select case when p->>'package' in ('basic', 'standard', 'premium') then p->>'package' else 'basic' end pk) y
$$;

-- The price band: 0 under $5,000 (or no reserve and no Buy Now price), 1 to $19,999, 2 from $20,000
create or replace function public.listing_band(p_basis numeric) returns int
language sql stable set search_path = public as $$
  select case when coalesce(p_basis, 0) >= coalesce((b->>1)::numeric, 20000) then 2
              when coalesce(p_basis, 0) >= coalesce((b->>0)::numeric, 5000) then 1 else 0 end
    from (select coalesce((select value->'package_bands' from public.settings where key = 'selling' and jsonb_typeof(value->'package_bands') = 'array'),
                          '[5000, 20000]'::jsonb) b) x
$$;

-- What a plan costs in a band, GST included
create or replace function public.listing_price(p_plan jsonb, p_band int) returns numeric
language sql stable set search_path = public as $$
  with s as (select coalesce((select value from public.settings where key = 'selling'), '{}'::jsonb) v),
       d as (select '{"basic": [19, 39, 49], "standard": [39, 69, 89], "premium": [69, 109, 149]}'::jsonb pk,
                    '{"subtitle": 5, "highlight": 9, "feature": 29}'::jsonb ex),
       p as (select listing_plan_clean(p_plan) j)
  select coalesce((coalesce(s.v->'packages'->(p.j->>'package'), d.pk->(p.j->>'package'))->>least(greatest(coalesce(p_band, 0), 0), 2))::numeric, 0)
       + coalesce((select sum(coalesce((coalesce(s.v->'extras', d.ex)->>e)::numeric, (d.ex->>e)::numeric, 0))
                     from jsonb_array_elements_text(p.j->'extras') e), 0)
    from s, d, p
$$;

-- What the band is worked out from: the reserve, else the Buy Now price, else nothing (the lowest band)
create or replace function public.listing_basis(p_lot bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select reserve_price from lot_private where lot_id = p_lot), (select buy_now_price from lots where id = p_lot), 0)
$$;

-- What's been paid towards a listing (fees and credits), GST included
create or replace function public.listing_paid_value(p_lot bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from listing_fees where lot_id = p_lot and status = 'paid'
$$;

-- The band a listing was first paid in (an upgrade is priced in the same band), else its band now
create or replace function public.listing_lot_band(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (plan->>'band')::int from listing_fees where lot_id = p_lot and status = 'paid' and plan ? 'band' order by id limit 1),
                  listing_band(listing_basis(p_lot)))
$$;

-- Does a plan give more than the listing has (a better package, or an extra it doesn't have yet)?
create or replace function public.listing_plan_more(p_package text, p_extras text[], p_plan jsonb) returns boolean
language sql immutable as $$
  select listing_package_rank(p_plan->>'package') > listing_package_rank(p_package)
      or exists (select 1 from jsonb_array_elements_text(p_plan->'extras') e
                  where not (e = any(coalesce(p_extras, '{}') || listing_included(p_package)))
                    and not (e = any(listing_included(p_plan->>'package'))))
$$;

-- The plan a payment buys: what was asked for, and never less than a listing already has once it's paid for or live
create or replace function public.listing_plan_merge(p_lot bigint, p_plan jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v jsonb := listing_plan_clean(coalesce(p_plan, '{}'::jsonb)); v_pk text; v_ex text[];
begin
  select * into l from lots where id = p_lot;
  if not found then return v; end if;
  if p_plan is null then return listing_plan_clean(jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras))); end if;
  if l.status in ('draft', 'scheduled') and not exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid') then return v; end if;
  v_pk := case when listing_package_rank(v->>'package') >= listing_package_rank(l.package) then v->>'package' else l.package end;
  select array(select distinct e from (select jsonb_array_elements_text(v->'extras') e union select unnest(l.extras)) x) into v_ex;
  return listing_plan_clean(jsonb_build_object('package', v_pk, 'extras', to_jsonb(v_ex)));
end $$;

-- What the seller (or our team, or the server) sees before paying: the plan, its price in the listing's band, what's
-- been paid and what's due
create or replace function public.listing_quote(p_lot bigint, p_plan jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_plan jsonb; v_band int; v_price numeric; v_paid numeric;
begin
  select * into l from lots where id = p_lot;
  -- the seller, our team, or the server (the service role, or the database itself with no request at all)
  if not found or not (auth.role() is null or auth.role() = 'service_role' or l.seller_id = (select auth.uid()) or is_admin()) then
    raise exception 'not_found';
  end if;
  v_plan := listing_plan_merge(p_lot, p_plan);
  v_band := listing_lot_band(p_lot);
  v_price := listing_price(v_plan, v_band);
  v_paid := listing_paid_value(p_lot);
  return jsonb_build_object('package', v_plan->'package', 'extras', v_plan->'extras', 'band', v_band, 'price', v_price, 'paid', v_paid,
    'due', greatest(v_price - v_paid, 0), 'has_paid', exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid'),
    'more', listing_plan_more(l.package, l.extras, v_plan), 'status', l.status,
    'current', jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras)));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Paying: a fee row per payment (an upgrade is a second payment), each with the plan it bought
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.record_listing_fee(bigint, uuid, numeric, text);
create or replace function public.record_listing_fee(p_lot bigint, p_seller uuid, p_amount numeric, p_intent text, p_plan jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_id bigint; v_plan jsonb; v_paid boolean;
begin
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.seller_id is distinct from p_seller then raise exception 'not_seller'; end if;
  select id into v_id from listing_fees where stripe_payment_intent = p_intent;
  if v_id is not null then return v_id; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'already_listed'; end if;
  v_paid := exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid');
  v_plan := listing_plan_merge(p_lot, p_plan);
  if (v_paid or l.status = 'live') and not listing_plan_more(l.package, l.extras, v_plan) then raise exception 'already_paid'; end if;
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
  values (p_lot, p_seller, 'fee', p_amount, round(p_amount / 11, 2), p_intent, v_plan || jsonb_build_object('band', listing_lot_band(p_lot)))
  returning id into v_id;
  update lots set package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  return v_id;
end $$;

-- A plan the money already paid covers (a free relist, a change before it goes live): no payment needed
create or replace function public.apply_listing_plan(p_lot bigint, p_seller uuid, p_plan jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; q jsonb; v_plan jsonb;
begin
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from p_seller then raise exception 'not_seller'; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'already_listed'; end if;
  q := listing_quote(p_lot, p_plan);
  if (q->>'due')::numeric > 0 then raise exception 'fee_due:%', q->>'due'; end if;
  v_plan := listing_plan_merge(p_lot, p_plan);
  if not exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid') then
    -- nothing to pay (every price set to nothing): recorded as a free listing so it can go live
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
    values (p_lot, p_seller, 'credit', 0, 0, 'Free listing', v_plan || jsonb_build_object('band', listing_lot_band(p_lot)));
  end if;
  update lots set package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  return listing_quote(p_lot, null);
end $$;

-- The seller's own choices: how long it runs and when it closes (before it goes live), and the subtitle (any time;
-- never contact details, which stay off every listing)
create or replace function public.seller_listing_options(p_lot bigint, p_days int, p_hour int, p_subtitle text) returns boolean
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_sub text := nullif(regexp_replace(trim(coalesce(p_subtitle, '')), '\s+', ' ', 'g'), '');
begin
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.status = 'live' then
    -- once it's live, how long it runs stays; only the subtitle can change
    if (p_days is not null and p_days is distinct from l.run_days) or (p_hour is not null and p_hour is distinct from l.end_hour) then
      raise exception 'already_listed';
    end if;
  elsif l.status not in ('draft', 'scheduled') then raise exception 'already_listed';
  end if;
  if p_days is not null and (p_days < 2 or p_days > 30) then raise exception 'bad_days:an auction runs from 2 to 30 days'; end if;
  if p_hour is not null and (p_hour < 0 or p_hour > 23) then raise exception 'bad_hour'; end if;
  if char_length(coalesce(v_sub, '')) > 70 then raise exception 'subtitle_long:a subtitle is up to 70 characters'; end if;
  if v_sub ~* '(@|https?://|www\.|\.com\b|\.au\b)' or regexp_replace(coalesce(v_sub, ''), '[\s().+-]', '', 'g') ~ '\d{8,}' then
    raise exception 'no_contact_details:a subtitle can''t include a phone number, email or website. Buyers contact you through Tyrebiter';
  end if;
  update lots set run_days = case when l.status = 'live' then run_days else p_days end, end_hour = case when l.status = 'live' then end_hour else p_hour end,
         subtitle = case when p_subtitle is null then subtitle else v_sub end, updated_at = now()
   where id = p_lot;
  return true;
end $$;

-- The first time this vehicle's listing went live (a relist chain shares it: the free relist window counts from it)
create or replace function public.listing_first_live(p_lot bigint) returns timestamptz
language sql stable security definer set search_path = public as $$
  with recursive chain (id, relisted_from, published_at, depth) as (
    select id, relisted_from, published_at, 0 from lots where id = p_lot
    union all
    select l.id, l.relisted_from, l.published_at, c.depth + 1 from lots l join chain c on l.id = c.relisted_from where c.depth < 50)
  select min(published_at) from chain
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Photos and videos: 10 on Basic, 20 on Standard and Premium
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_media_max(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select case when (select package from lots where id = p_lot) in ('standard', 'premium') then 20 else 10 end
$$;

create or replace function public.lot_photo_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_max int := lot_media_max(new.lot_id);
begin
  perform pg_advisory_xact_lock(hashtext('lot-media:' || new.lot_id));
  if lot_media_count(new.lot_id) >= v_max then
    raise exception 'media_limit:A listing can have % photos and videos in total. Remove one first.', v_max;
  end if;
  return new;
end $$;

create or replace function public.request_lot_video(p_lot bigint, p_path text, p_title text, p_size bigint, p_mime text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l record; v_id uuid; v_max int := lot_media_max(p_lot);
begin
  if v_uid is null then raise exception 'Sign in first.'; end if;
  select id, seller_id, status into l from lots where id = p_lot;
  if not found then raise exception 'That vehicle wasn''t found.'; end if;
  if l.seller_id is distinct from v_uid and not is_admin() then raise exception 'Only the seller can add a video to this listing.'; end if;
  if l.status not in ('draft','scheduled','live','referred','offers') then raise exception 'Videos can only be added while the vehicle is listed.'; end if;
  if split_part(coalesce(p_path, ''), '/', 1) <> v_uid::text or p_path !~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$' then raise exception 'Upload the video first.'; end if;
  if exists (select 1 from lot_videos where upload_path = p_path) then raise exception 'That video has already been added.'; end if;
  if coalesce(p_mime, '') not in ('video/mp4','video/quicktime','video/webm','video/x-m4v') then raise exception 'Use an MP4, MOV or WebM video.'; end if;
  if coalesce(p_size, 0) > 262144000 then raise exception 'Videos can be up to 250 MB.'; end if;
  -- One video per listing, inside the listing's photos and videos (10, or 20 on Standard and Premium).
  perform pg_advisory_xact_lock(hashtext('lot-media:' || p_lot));
  if exists (select 1 from lot_videos where lot_id = p_lot and status in ('pending','approved')) then
    raise exception 'A listing can have one video. Remove the current one first.';
  end if;
  if lot_media_count(p_lot) >= v_max then
    raise exception 'A listing can have % photos and videos in total. Remove a photo first.', v_max;
  end if;
  if (select count(*) from lot_videos where submitted_by = v_uid and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Too many videos today. Please call us.';
  end if;
  insert into lot_videos (lot_id, submitted_by, upload_path, title, size_bytes, mime)
    values (p_lot, v_uid, p_path, left(coalesce(nullif(trim(p_title), ''), 'Walkaround'), 60), p_size, p_mime)
    returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Search: "Featured first" (Premium, then Standard, then the rest, each closing soonest first) is the default order;
--    "ending" is closing soonest whatever the package. In the agent model every listing is Basic, so nothing moves.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.search_lots(f jsonb, p_limit int default 49, p_offset int default 0)
returns setof public.lots
language plpgsql stable set search_path = public as $$
declare g jsonb := search_prep(f); p text := search_price(g); ord text;
begin
  ord := case g->>'sort'
    when 'price' then p || ' asc'
    when 'price_desc' then p || ' desc'
    when 'newest' then 'l.published_at desc nulls last'
    when 'km' then 'coalesce(l.odometer, l.hours) asc nulls last'
    when 'year' then 'l.year desc nulls last'
    when 'bids' then 'l.bid_count desc'
    when 'ending' then case when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.ends_at asc' end
    else case when g->>'view' = 'closed' then 'l.ends_at desc' else 'l.promo_rank desc, l.ends_at asc' end end;
  return query execute format('select l.* from lots l where %s order by %s, l.id limit $2 offset $3', search_where(g), ord)
    using g, least(greatest(coalesce(p_limit, 49), 1), 100), least(greatest(coalesce(p_offset, 0), 0), 5000);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Going live: the close the seller chose, no weekly auction (the rest of the check is unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_publish_check() returns trigger
language plpgsql set search_path = public as $$
declare v_req boolean; v_missing text[]; v_w jsonb; s public.sales%rowtype; v_basis text; v_cert text; v_day date; v_auth_end timestamptz; v_sale_at timestamptz;
  v_today date := (now() at time zone 'Australia/Brisbane')::date; v_exempt boolean; v_notice boolean; v_ag public.seller_agreements%rowtype;
  v_platform boolean := platform_mode();
begin
  if new.status in ('live','scheduled') and (tg_op = 'INSERT' or old.status = 'draft') then
    if current_user in ('authenticated','service_role','anon') then
      -- we never give a statutory warranty: a listing that would carry one isn't published. In the ACT a dealer's duty to
      -- repair applies even at auction, so a vehicle it could cover can't be listed there. (In the marketplace the owner
      -- sells, and a private or business owner gives no dealer's warranty: the ACT rule is the agent's.)
      if new.statutory_warranty is true then
        raise exception 'not_ready:we never give a statutory warranty, so a vehicle that would carry one can''t be listed. Choose "Doesn''t apply" only if none does';
      end if;
      if not v_platform and (upper(coalesce(new.state, '')) = 'ACT' or upper(coalesce(new.rego_state, '')) = 'ACT') then
        v_w := warranty_free_for('ACT', new.year, new.odometer, new.category, new.gvm_kg);
        if v_w->>'free' is null then
          raise exception 'not_ready:%', v_w->>'why';
        elsif not (v_w->>'free')::boolean then
          raise exception 'not_ready:%. In the ACT it applies even at auction, and we never give a statutory warranty, so it can''t be listed', v_w->>'why';
        end if;
      end if;
      if new.relisted_from is not null and exists (select 1 from public.second_chance_offers
           where lot_id = new.relisted_from and status in ('pending','cooling_off')) then
        raise exception 'not_ready:the last listing (lot %) has an open offer to sell it after the auction. Wait for the answer (or withdraw the offer) before this goes live', new.relisted_from;
      end if;
      if v_platform then
        -- the marketplace, Trade Me style (migration 47): an owner's own vehicle, by auction (with Buy Now and offers),
        -- closing when its seller chose (2 to 30 days after it goes live, at the hour they picked, on the vehicle's own
        -- clock), paid for
        if new.method is distinct from 'auction' then
          raise exception 'not_ready:owners sell by auction (with Buy Now and offers if they like). Change it from a tender to an auction';
        end if;
        if new.sale_id is not null then
          raise exception 'not_ready:each listing closes when its seller chose, so it isn''t part of an auction event. Take it out of the auction first';
        end if;
        new.live_state := null;
        if new.status = 'live' or new.starts_at is null or new.starts_at < now() then new.starts_at := now(); end if;
        new.ends_at := listing_close_at(new.starts_at, new.run_days, new.end_hour, new.state);
        if new.estimate_low is not null or new.estimate_high is not null then
          raise exception 'not_ready:owners set their own prices, so a listing shows no auction estimate. Remove it';
        end if;
        if new.seller_id is null or not listing_fee_ok(new.id) then
          raise exception 'not_ready:the seller hasn''t paid the listing fee';
        end if;
        perform platform_listing_limit(new.id);
      end if;
      if live_only() then
        if new.method is distinct from 'auction' then
          raise exception 'not_ready:every vehicle is sold at auction. Change it from a tender to an auction';
        end if;
        if new.buy_now_price is not null then
          raise exception 'not_ready:every vehicle is sold at auction. Remove the Buy Now price';
        end if;
        select * into s from sales where id = new.sale_id;
        if weekly_format() then
          if not found or s.mode <> 'timed' or s.closes_at is null then
            raise exception 'not_ready:choose the weekly auction it will be offered in';
          end if;
          -- its times are the auction's, whatever the form sent: bidding opens when the auction opens
          new.live_state := null;
          new.starts_at := s.starts_at;
          new.ends_at := s.closes_at + make_interval(secs => (greatest(coalesce(new.sale_order, 1), 1) - 1) * s.gap_seconds);
          if s.closes_at <= now() + interval '24 hours' or new.ends_at <= now() + interval '24 hours' then
            raise exception 'not_ready:that auction closes within a day, which is too little time to bid. Choose a later week';
          end if;
          if char_length(trim(coalesce(s.auctioneer, ''))) < 3 then
            raise exception 'not_ready:name the auctioneer for that auction (Admin, Sales): their name shows on every listing in it while bidding is open';
          end if;
          -- the estimate is optional here, but one that's shown has both ends and its grounds on file (Terms s 3)
          if new.estimate_low is not null or new.estimate_high is not null then
            if new.estimate_low is null or new.estimate_high is null then
              raise exception 'not_ready:give the estimate''s low and high ends, or leave both empty';
            end if;
            select estimate_basis into v_basis from lot_private where lot_id = new.id;
            if char_length(trim(coalesce(v_basis, ''))) < 20 then
              raise exception 'not_ready:write down what the estimate is based on (recent sales of similar vehicles, a price guide). It''s kept on file, not shown';
            end if;
          end if;
        else
          if not found or s.mode <> 'live' then
            raise exception 'not_ready:choose the live auction it will be offered in';
          end if;
          if s.live_status = 'ended' then
            raise exception 'not_ready:that live auction has finished. Choose a later one';
          end if;
          if new.estimate_low is null or new.estimate_high is null then
            raise exception 'not_ready:add the auction estimate (low and high)';
          end if;
          select estimate_basis into v_basis from lot_private where lot_id = new.id;
          if char_length(trim(coalesce(v_basis, ''))) < 20 then
            raise exception 'not_ready:write down what the estimate is based on (recent sales of similar vehicles, a price guide). It''s kept on file, not shown';
          end if;
        end if;
      end if;
      select coalesce((value->>'require_checks')::boolean, true) into v_req from settings where key = 'selling';
      if coalesce(v_req, true) then
        if new.seller_id is null or not exists (select 1 from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed') then
          if v_platform then
            raise exception 'not_ready:the seller hasn''t confirmed the listing and accepted the seller terms';
          end if;
          raise exception 'not_ready:the seller hasn''t signed the agency agreement';
        end if;
        if not v_platform then
          -- the appointment is the seller's written authority to sell: 90 days from signing, or 30 days after either side
          -- gives notice (seller agreement ss 1, 8). The auction must fall inside it, relisted or not.
          select max(coalesce(ends_at, signed_at + interval '90 days')), bool_or(notice_at is not null) into v_auth_end, v_notice
            from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed';
          v_sale_at := coalesce((select starts_at from sales where id = new.sale_id and mode = 'live'), new.ends_at);
          if v_auth_end is not null and v_sale_at is not null and v_sale_at >= v_auth_end then
            if coalesce(v_notice, false) then
              raise exception 'not_ready:the seller''s appointment ends on % (after 30 days'' notice), before this auction on %. Choose an earlier auction, or don''t list it',
                to_char(v_auth_end at time zone 'Australia/Brisbane', 'FMDD Mon YYYY'), to_char(v_sale_at at time zone 'Australia/Brisbane', 'FMDD Mon YYYY');
            end if;
            raise exception 'not_ready:the seller''s authority to sell ends on % (90 days after they signed), before this auction on %. Ask them to sign the agreement again',
              to_char(v_auth_end at time zone 'Australia/Brisbane', 'FMDD Mon YYYY'), to_char(v_sale_at at time zone 'Australia/Brisbane', 'FMDD Mon YYYY');
          end if;
        end if;
        if not exists (select 1 from profiles where id = new.seller_id and id_status = 'verified') then
          raise exception 'not_ready:the seller hasn''t verified their ID';
        end if;
        if (select ownership_checked_at from lot_private where lot_id = new.id) is null then
          raise exception 'not_ready:ownership papers haven''t been checked';
        end if;
        if coalesce(new.vin, '') = '' or new.ppsr_checked_at is null then
          raise exception 'not_ready:add the VIN and the PPSR search result';
        end if;
        if new.write_off_status = 'unknown' then
          raise exception 'not_ready:record the written-off check result (from the PPSR search)';
        end if;
        if new.registration is null then
          raise exception 'not_ready:say whether the vehicle is registered or unregistered';
        end if;
        if new.registration = 'registered' and new.write_off_status = 'statutory' then
          raise exception 'not_ready:a statutory write-off can never be registered. List it as unregistered (parts or recycling only)';
        end if;
        if new.registration = 'registered' and (coalesce(new.rego_plate, '') = '' or new.rego_state is null or new.rego_expiry is null) then
          raise exception 'not_ready:add the rego plate, state and expiry date';
        end if;
        if new.registration = 'registered' and new.rego_expiry < current_date then
          raise exception 'not_ready:the registration has expired. Renew it, or list the vehicle as unregistered';
        end if;
        if new.runs is null then
          raise exception 'not_ready:say whether it starts and drives (or that it wasn''t tested)';
        end if;
        -- a truck's GVM decides the licence its buyer needs and the certificate its state asks for
        if new.category in ('trucks', 'buses') and new.gvm_kg is null then
          raise exception 'not_ready:add the GVM (gross vehicle mass, from the compliance plate). It decides the licence a buyer needs to drive it away and the certificate the state asks for';
        end if;
        if new.collect_from = 'seller' then
          if coalesce(new.suburb, '') = '' or coalesce(new.postcode, '') = '' then
            raise exception 'not_ready:add the suburb and postcode where it is kept (the listing shows the suburb, never the street)';
          end if;
          if coalesce((select seller_address from lot_private where lot_id = new.id), '') = '' then
            raise exception 'not_ready:add the address where it is kept (given only to a buyer with a confirmed viewing or collection)';
          end if;
        else
          if new.depot_id is null or not exists (select 1 from depots where id = new.depot_id and active) then
            raise exception 'not_ready:choose the depot the buyer collects it from';
          end if;
          if new.transport_fee is null then
            raise exception 'not_ready:enter the transport amount (the pickup from the seller to the depot, from the transport quote)';
          end if;
          if coalesce((select seller_address from lot_private where lot_id = new.id), '') = '' then
            raise exception 'not_ready:add the pickup address (where our transport partner collects it)';
          end if;
        end if;
        if new.statutory_warranty is null then
          raise exception 'not_ready:say whether a statutory warranty applies (it must be stated before bidding opens)';
        end if;
        select array_agg(k) into v_missing from unnest(listing_check_keys()) k where not (k = any(new.verified));
        if v_missing is not null then
          raise exception 'not_ready:tick every listing check against the seller''s photos, video and records (still to do: %)', array_to_string(v_missing, ', ');
        end if;
        if new.stolen_clear is false then
          raise exception 'not_ready:the PPSR shows this vehicle as stolen. Do not list it; contact the police';
        end if;
        -- the day it's sold: a live auction's day, a timed auction's close
        v_day := coalesce((select ((case when mode = 'timed' and closes_at is not null then closes_at else starts_at end) at time zone 'Australia/Brisbane')::date
                             from sales where id = new.sale_id),
                          (new.ends_at at time zone 'Australia/Brisbane')::date, v_today);
        v_exempt := coalesce(new.roadworthy_note, '') ~* '^\s*exempt';
        -- New South Wales: sold without plates, the reason is shown with it
        if upper(coalesce(new.state, '')) = 'NSW' and new.registration = 'unregistered'
           and char_length(trim(coalesce(new.plates_note, ''))) < 10 then
          raise exception 'not_ready:in New South Wales a vehicle sold without number plates needs the reason shown with it. Say why it has none (for example: registration expired in March, plates handed in, receipt on file)';
        end if;
        -- the certificate the state needs: to transfer the registration, or (New South Wales) to auction it with plates on
        if new.registration = 'registered' then
          v_cert := roadworthy_needed(case when upper(coalesce(new.state, '')) = 'NSW' then 'NSW' else coalesce(new.rego_state, new.state) end,
                                      new.year, new.category, new.gvm_kg);
          if v_cert = 'inspection report' and new.roadworthy_issued_on is null and not v_exempt then
            raise exception 'not_ready:in New South Wales a vehicle can''t be auctioned with its plates on unless a current inspection report is shown with it. Record the report''s date and add a photo of the report to the listing; or start the roadworthy note with "Exempt" if the registration was first issued or renewed within 90 days of the auction; or list it without plates (unregistered)';
          end if;
          if v_cert is not null and new.roadworthy_issued_on is null and not v_exempt then
            raise exception 'not_ready:a vehicle registered in % needs a current % before the registration can be transferred. Record the date on the seller''s certificate, start the roadworthy note with "Exempt" and say why, or list it as unregistered',
              coalesce(new.rego_state, new.state), v_cert;
          end if;
          if new.roadworthy_issued_on is not null then
            if new.roadworthy_issued_on > v_today then
              raise exception 'not_ready:the certificate date is in the future';
            end if;
            if v_cert = 'roadworthy certificate' and new.roadworthy_issued_on <= v_day - 30 then
              raise exception 'not_ready:a Victorian roadworthy certificate must be issued less than 30 days before the sale (the auction is on %). Ask the seller for a new one',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
            if v_cert = 'safety certificate' and new.roadworthy_issued_on < (v_day - interval '2 months')::date then
              raise exception 'not_ready:a Queensland safety certificate from a private seller lasts 2 months, so this one won''t be current at the auction on %. Ask the seller for a new one',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
            if v_cert = 'certificate of inspection' and new.roadworthy_issued_on < (v_day - interval '12 months')::date then
              raise exception 'not_ready:a Queensland certificate of inspection lasts 12 months, so this one won''t be current at the auction on %. Ask the seller for a new one',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
            if v_cert = 'inspection report' and new.roadworthy_issued_on < v_day - 42 then
              raise exception 'not_ready:a New South Wales inspection report must be issued within 42 days before the auction (it is on %). Ask the seller for a new one, or list it without plates',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
          end if;
        end if;
        if not v_platform then
          -- the appointment on the approved form (Form 9): signed by the seller, countersigned by us, and their copy sent,
          -- before we act on it (MDCA Act ss 81, 83, 84)
          select * into v_ag from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed' order by signed_at desc limit 1;
          if v_ag.appointment is null then
            raise exception 'not_ready:the seller hasn''t signed the appointment form (Form 9). Send them their agreement link to sign it';
          end if;
          if v_ag.countersigned_at is null then
            raise exception 'not_ready:countersign the seller''s appointment (Form 9) for Tyrebiter, on this vehicle''s admin page';
          end if;
          if v_ag.copy_sent_at is null then
            raise exception 'not_ready:send the seller their signed copy of the appointment (Form 9) from this vehicle''s admin page. They must have it before we act';
          end if;
        end if;
      end if;
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;

-- A bid on a marketplace listing can be withdrawn until it closes, as in the weekly auction (a late withdrawal extends
-- the close like a late bid)
create or replace function public.withdraw_bid(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_out jsonb; v_sale text; v_weekly boolean;
  v_extend interval := make_interval(mins => coalesce(setting_num('auction','extend_minutes'), 10)::int);
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.method = 'tender' then return jsonb_build_object('tender_count', withdraw_tender(p_lot)); end if;
  -- a weekly auction, or (the marketplace, migration 47) any listing's own timed auction: withdrawable until it closes
  v_weekly := l.method = 'auction' and l.live_state is null
              and (platform_mode() or exists (select 1 from sales where id = l.sale_id and mode = 'timed' and closes_at is not null));
  if v_weekly then
    if l.status <> 'live' or l.ends_at <= now() then
      raise exception 'withdraw_closed:bids can be withdrawn only until the auction closes';
    end if;
  elsif l.status <> 'live' or l.live_state is null or l.live_state not in ('waiting', 'open')
     or (l.live_state = 'open' and l.ends_at <= now()) then
    raise exception 'withdraw_closed:bids can be withdrawn only until the hammer falls in a live auction';
  end if;
  if l.live_state = 'open' then
    select live_status into v_sale from sales where id = l.sale_id;
    if v_sale = 'paused' then raise exception 'live_paused'; end if;
  end if;
  if not exists (select 1 from max_bids where lot_id = p_lot and bidder_id = v_user) then raise exception 'no_bids'; end if;
  v_out := remove_bids_core(p_lot, v_user,
    case when v_weekly then 'Bid withdrawn by the bidder before the auction closed'
         when l.live_state = 'waiting' then 'Early bid withdrawn by the bidder before the vehicle was offered'
         else 'Bid withdrawn by the bidder before the hammer fell' end, v_user, false);
  if l.live_state = 'open' then
    -- the room gets a moment to answer a lower price
    update lots set ends_at = greatest(ends_at, now() + make_interval(secs => coalesce(extend_seconds, 20))), updated_at = now()
      where id = p_lot and live_state = 'open' and status = 'live';
  elsif v_weekly then
    update lots set ends_at = now() + v_extend, updated_at = now()
      where id = p_lot and status = 'live' and ends_at > now() and ends_at < now() + v_extend;
  end if;
  perform queue_notice(v_user, 'account', 'Your bid on the ' || l.title || ' was withdrawn',
    'You withdrew your bid, so you won''t buy it unless you bid again.', '/lot/' || p_lot,
    'bid-withdrawn:' || p_lot || ':' || v_user || ':' || floor(extract(epoch from now()))::bigint);
  return v_out;
end $$;

-- A sale that fell through: the free relist keeps what was paid for
create or replace function public.admin_failed_sale(p_id bigint, p_approve boolean, p_ban boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record; v_new bigint; v_banned boolean := false;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if sp.status <> 'open' then raise exception 'decided'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id for update of inv;
  if not p_approve then
    update sale_problems set status = 'rejected', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note) where id = p_id;
    perform queue_seller_notice(sp.lot_id, 'About the ' || i.title || ' sale', 'We''ve looked into it and the sale stands: ' || trim(p_note), '/sell/dashboard', 'sale-problem-no:' || p_id);
    return jsonb_build_object('status', 'rejected');
  end if;
  if i.status not in ('deposit_paid', 'payment_failed') then raise exception 'not_awaiting_payment'; end if;
  update invoices set status = 'cancelled', cancel_reason = 'buyer_default' where id = sp.invoice_id;
  update lots set status = 'passed', updated_at = now() where id = sp.lot_id;
  v_new := relist_core(sp.lot_id);
  -- the relist keeps the package and extras it had, already paid for (migration 47)
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, created_by, plan)
  values (v_new, i.seller_id, 'credit', listing_paid_value(sp.lot_id), 0, 'Free relist: the sale of lot ' || sp.lot_id || ' fell through', (select auth.uid()),
          (select plan from listing_fees where lot_id = sp.lot_id and status = 'paid' and plan is not null order by id desc limit 1));
  if p_ban and sp.reason in ('no_pay', 'pulled_out') then
    perform ban_member(i.buyer_id, 'Didn''t complete the purchase of lot ' || sp.lot_id || ' (' || i.ref || ')');
    v_banned := true;
  end if;
  update sale_problems set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note),
    banned = v_banned, relist_lot_id = v_new where id = p_id;
  perform queue_notice(i.buyer_id, 'account', 'The ' || i.title || ' sale is cancelled',
    'The sale is cancelled: ' || trim(p_note) || case when v_banned then ' Because the purchase wasn''t completed, your account is closed.' else '' end,
    '/account', 'sale-cancelled:' || sp.invoice_id);
  perform queue_seller_notice(sp.lot_id, 'Your ' || i.title || ' can go back on, free',
    'We''ve cancelled the sale. Your listing is ready to go again with no listing fee: check the reserve and the details in your seller dashboard, and we''ll put it back up once we''ve checked it again.',
    '/sell/dashboard', 'sale-problem-yes:' || p_id);
  return jsonb_build_object('status', 'approved', 'relist', v_new, 'banned', v_banned);
end $$;

-- Didn't sell: listed again free within the window (90 days from when it first went live), with the same package and
-- extras; after that, a new listing fee. Our team checks it again before it goes back up (a fresh PPSR search).
create or replace function public.seller_relist(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; v_days int := coalesce(setting_num('selling', 'free_relist_days')::int, 90); v_first timestamptz;
begin
  if not platform_mode() then raise exception 'not_available'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.status <> 'passed' then raise exception 'not_relistable:only a vehicle that didn''t sell can be listed again'; end if;
  if exists (select 1 from invoices where lot_id = p_lot and status <> 'cancelled') then raise exception 'not_relistable:this vehicle has a sale'; end if;
  v_first := listing_first_live(p_lot);
  v_new := relist_core(p_lot);
  if v_first is not null and v_first > now() - make_interval(days => v_days) and listing_fee_ok(p_lot) then
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
    values (v_new, l.seller_id, 'credit', listing_paid_value(p_lot), 0,
            'Free relist within ' || v_days || ' days of first going live (lot ' || p_lot || ')',
            (select plan from listing_fees where lot_id = p_lot and status = 'paid' and plan is not null order by id desc limit 1));
  end if;
  return v_new;
end $$;

-- Word for word with MARKET_RELIST_LINE (src/lib/marketplace.ts)
create or replace function public.relist_seller_text(p jsonb) returns text
language sql stable set search_path = public as $$
  select case
    when platform_mode() then 'You can list it again from your seller dashboard, free within 90 days of when it first went live, and change the reserve if you like.'
    when p is null then 'We''ll call you about offering it again at a later auction, with or without a lower reserve.'
    else case when p->>'sale_id' is not null
           then case when weekly_format() then 'We''re offering it again in our weekly auction opening ' else 'We''re offering it again in our live auction on ' end
             || to_char((p->>'starts_at')::timestamptz at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') || ' (Brisbane time). '
           else case when weekly_format() then 'We''re offering it again in a coming weekly auction, and we''ll tell you the date. '
                     else 'We''re offering it again at our next live auction, and we''ll tell you the date. ' end end
      || 'Your consultant will call you to agree the reserve (you can lower it). Don''t want it offered again? Tell us from your seller dashboard before it''s listed: there''s no fee.'
  end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.record_listing_fee(bigint, uuid, numeric, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_listing_fee(bigint, uuid, numeric, text, jsonb) to service_role;
revoke all on function public.apply_listing_plan(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_listing_plan(bigint, uuid, jsonb) to service_role;
revoke all on function public.listing_quote(bigint, jsonb) from public, anon;
grant execute on function public.listing_quote(bigint, jsonb) to authenticated, service_role;
revoke all on function public.seller_listing_options(bigint, int, int, text) from public, anon;
grant execute on function public.seller_listing_options(bigint, int, int, text) to authenticated, service_role;
revoke all on function public.listing_plan_merge(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.listing_plan_merge(bigint, jsonb) to service_role;
revoke all on function public.listing_basis(bigint) from public, anon, authenticated;
grant execute on function public.listing_basis(bigint) to service_role;
revoke all on function public.listing_paid_value(bigint) from public, anon, authenticated;
grant execute on function public.listing_paid_value(bigint) to service_role;
revoke all on function public.listing_lot_band(bigint) from public, anon, authenticated;
grant execute on function public.listing_lot_band(bigint) to service_role;
revoke all on function public.listing_first_live(bigint) from public, anon, authenticated;
grant execute on function public.listing_first_live(bigint) to service_role;
revoke all on function public.lot_media_max(bigint) from public, anon;
grant execute on function public.lot_media_max(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. The weekly auctions made before the marketplace, with nothing in them, go (the clock makes them again if the
--    agent model's weekly format is switched back on)
-- ---------------------------------------------------------------------------------------------------------------------
delete from public.sales s
 where platform_mode() and s.weekly
   and not exists (select 1 from public.lots where sale_id = s.id)
   and not exists (select 1 from public.sale_entries where sale_id = s.id);
