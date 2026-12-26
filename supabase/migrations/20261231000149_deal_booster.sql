-- Deal Booster, the Trade Me way (migration 149; register section 98; docs/ecosystem-plan.md, stage 6)
--
-- Rory (27 December 2026 in Auckland, after "I want to get all the functionality done first"): the plan's row 56, paid
-- places for dealers, the second half. His choices: "Trade Me's prices in AUD", and remarketing "Yes, like Trade Me", which
-- members can turn off. Trade Me's Deal Booster combines location targeting (by postcode and price bracket) with
-- remarketing (to users who viewed the dealer's listings or similar vehicles), on its app's home page and across Trade Me
-- (a 640 x 360 desktop ad among its examples), from NZ$1,500 + GST with a NZ$500 + GST a month minimum, booked through the
-- dealer's account manager. Ours: an ad campaign (migration 118) our team books for a business with its store on show,
-- by the thousand views, on the home page or in search results (between the results, the large place, a native ad), from
-- $1,230 + GST and at least $410 + GST a month (Trade Me's at 0.82). Aimed, as any campaign there can be, by the page's
-- category, state and price range, and by its audience: the postcodes it's for (the member's own postcode, or a search
-- near one), and the members who looked at the business's listings, or listings like them (the same category, make and
-- model as one of its live listings), in the last 30 days. Who's in an audience is worked out for the member's own browser
-- or app (ad_audience_mine(): the campaigns, never why or anything else), never told to the business, and only while the
-- member keeps "Show me ads based on what I look at" on (profiles.ads_personal, on by default; APP 7's simple way out).
-- The advertiser's reports are its campaigns' as before (totals only).
--
-- 1. The campaign: its business, postcodes and remarketing; the limits and spots
-- 2. Booking it: admin_ad_campaign_save() (migration 146's, with a Deal Booster's parts)
-- 3. What the site gets: ad_served() (migration 146's, with each banner's campaign and a Deal Booster's audience)
-- 4. Who's in an audience: profiles.ads_personal, ads_personal_set(), ad_audience_mine()
-- 5. What staff and the advertiser see: ad_campaign_doc() (migration 118's, with its business), ad_campaign_mine()
--    (migration 119's, with how it's aimed), and the business: dealer_promotions() (migration 148's, with its Deal Boosters)
-- 6. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The campaign: the business it's for (a Deal Booster), the postcodes it's for, and whether it goes to the members who
--    looked at the business's listings or listings like them. Only a campaign bought by the thousand views has either.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.ad_campaigns add column if not exists store_id bigint references public.stores(id) on delete set null;
alter table public.ad_campaigns add column if not exists postcodes text[] not null default '{}';
alter table public.ad_campaigns add column if not exists remarket boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_campaigns_audience') then
    -- (the business can go, if its account is deleted: its campaign keeps its audience and our team decides; only a
    -- Deal Booster is booked with one, as admin_ad_campaign_save() says)
    alter table public.ad_campaigns add constraint ad_campaigns_audience check (
      cardinality(postcodes) <= 200 and (buy = 'views' or (cardinality(postcodes) = 0 and not remarket)));
  end if;
end $$;
create index if not exists ad_campaigns_store on public.ad_campaigns (store_id) where store_id is not null;

-- BOOSTER_LIMITS in src/lib/adCampaigns.ts: the least it costs before GST, the least a month (a month being 365.25 / 12
-- days), how many postcodes, and how many days of looks count.
create or replace function public.booster_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"least": 1230, "monthly": 410, "month": 30.4375, "postcodes": 200, "lookDays": 30}'::jsonb
$$;
-- BOOSTER_SPOTS: where a Deal Booster runs: the home page (the apps' Discover), between search results, the large place in
-- them, and a native ad among them.
create or replace function public.booster_spots() returns text[] language sql immutable set search_path = public as $$
  select array['home', 'search', 'large', 'native']
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Booking it (migration 146's admin_ad_campaign_save(), with a Deal Booster's business, postcodes, remarketing and least)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_ad_campaign_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_old ad_campaigns;
  v_name text := btrim(coalesce(p->>'name', ''));
  v_adv text := btrim(coalesce(p->>'advertiser', ''));
  v_contact text := nullif(btrim(coalesce(p->>'contact', '')), '');
  v_spot text := p->>'spot';
  v_buy text := p->>'buy';
  v_from date := ad_day(p->>'starts_on');
  v_to date := ad_day(p->>'ends_on');
  v_views numeric;
  v_rate numeric;
  v_cats text[] := '{}';
  v_states text[] := '{}';
  v_min numeric;
  v_max numeric;
  v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_banners int := 0;
  v_shown bigint := 0;
  v_taken text;
  x jsonb;
  v_store bigint;
  v_owner uuid;
  v_pcs text[] := '{}';
  v_remarket boolean := false;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
  if jsonb_typeof(p->'id') = 'number' then
    if (p->>'id')::numeric <> trunc((p->>'id')::numeric) then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
    v_id := (p->>'id')::numeric;
    select * into v_old from ad_campaigns where id = v_id for update;
    if not found then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
    if v_old.status = 'cancelled' then raise exception 'ad_campaign:that campaign has been cancelled'; end if;
    select count(*) into v_banners from ad_banners where campaign_id = v_id;
    select coalesce(sum(s.views), 0) into v_shown from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = v_id;
  end if;

  -- a Deal Booster (migration 149): a business's own ads, for its store on show, its name and its owner's email unless given
  if p ? 'store' and jsonb_typeof(p->'store') not in ('number', 'null') then raise exception 'ad_campaign:choose the business'; end if;
  if jsonb_typeof(p->'store') = 'number' then
    if (p->>'store')::numeric <> trunc((p->>'store')::numeric) then raise exception 'ad_campaign:choose the business'; end if;
    select s.id, s.owner_id into v_store, v_owner from stores s where s.id = (p->>'store')::numeric and store_live(s);
    if v_store is null then raise exception 'ad_campaign:a Deal Booster is for a business with its store on show'; end if;
    if v_adv = '' then select s.name into v_adv from stores s where s.id = v_store; end if;
    if v_contact is null then select nullif(btrim(coalesce(pr.email, '')), '') into v_contact from profiles pr where pr.id = v_owner; end if;
  end if;
  if v_old.id is not null and v_banners > 0 and v_store is distinct from v_old.store_id then
    raise exception 'ad_campaign:a campaign''s business stays the same once it has a banner: book a new campaign instead';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then raise exception 'ad_campaign:give the campaign a name (only staff see it)'; end if;
  if char_length(v_adv) < 2 or char_length(v_adv) > 120 then raise exception 'ad_campaign:enter the advertiser''s name'; end if;
  if v_contact is not null and (char_length(v_contact) > 120 or v_contact !~* '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[a-z]{2,}$') then
    raise exception 'ad_campaign:check the advertiser''s email address';
  end if;
  if v_spot is null or not (v_spot = any (ad_spots())) then raise exception 'ad_campaign:choose one of our spots'; end if;
  if v_buy is null or v_buy not in ('day', 'week', 'views') then raise exception 'ad_campaign:choose how it''s bought: by the day, the week or the thousand views'; end if;
  -- a native ad, a large banner or a video, as Trade Me sells its own
  if v_spot = 'native' and v_buy <> 'views' then raise exception 'ad_campaign:a native ad is bought by the thousand views'; end if;
  if v_spot = 'large' and v_buy <> 'views' then raise exception 'ad_campaign:a large banner or video in search results is bought by the thousand views'; end if;
  if v_old.id is not null and v_banners > 0 and (v_spot <> v_old.spot or v_buy <> v_old.buy) then
    raise exception 'ad_campaign:a campaign''s spot and how it''s bought stay the same once it has a banner: book a new campaign instead';
  end if;
  if v_from is null or v_to is null or v_to < v_from then raise exception 'ad_campaign:choose its first and last day, the last on or after the first'; end if;
  if v_to - v_from > 365 then raise exception 'ad_campaign:a campaign runs for a year at most'; end if;
  if v_old.id is null and v_from < v_today then raise exception 'ad_campaign:a new campaign starts today or later'; end if;
  if v_old.id is not null and v_old.starts_on <= v_today and v_from <> v_old.starts_on then
    raise exception 'ad_campaign:a campaign''s first day stays the same once it''s started';
  end if;
  if v_old.id is not null and v_old.starts_on > v_today and v_from < v_today then raise exception 'ad_campaign:a new campaign starts today or later'; end if;
  if v_old.id is not null and v_to < v_today and v_to <> v_old.ends_on then raise exception 'ad_campaign:a campaign''s last day can''t be before today'; end if;
  if v_buy = 'week' and (v_to - v_from + 1) % 7 <> 0 then raise exception 'ad_campaign:a weekly booking is whole weeks: 7, 14 or 21 days, and so on'; end if;

  if v_buy = 'views' then
    v_views := case when jsonb_typeof(p->'views') = 'number' then (p->>'views')::numeric end;
    if v_views is null or v_views <> trunc(v_views) or v_views < 1000 or v_views > 10000000 or v_views % 1000 <> 0 then
      raise exception 'ad_campaign:book views in whole thousands, from 1,000 to 10,000,000';
    end if;
    if v_views < v_shown then raise exception 'ad_campaign:a campaign can''t book fewer views than it''s had already'; end if;
  end if;
  v_rate := case when jsonb_typeof(p->'rate') = 'number' then (p->>'rate')::numeric end;
  if v_rate is null or v_rate <= 0 or v_rate > 1000000 or v_rate <> round(v_rate, 2) then raise exception 'ad_campaign:enter the price agreed, before GST'; end if;

  -- what it's aimed at: categories we sell, states and territories, a price range in whole dollars
  if jsonb_typeof(p->'categories') = 'array' then
    for x in select * from jsonb_array_elements(p->'categories') loop
      if jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (selling_categories())) then raise exception 'ad_campaign:aim it at categories we sell'; end if;
      if not ((x #>> '{}') = any (v_cats)) then v_cats := v_cats || (x #>> '{}'); end if;
    end loop;
  elsif p ? 'categories' and jsonb_typeof(p->'categories') <> 'null' then
    raise exception 'ad_campaign:aim it at categories we sell';
  end if;
  if jsonb_typeof(p->'states') = 'array' then
    for x in select * from jsonb_array_elements(p->'states') loop
      if jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (array['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'])) then
        raise exception 'ad_campaign:aim it at Australian states and territories';
      end if;
      if not ((x #>> '{}') = any (v_states)) then v_states := v_states || (x #>> '{}'); end if;
    end loop;
  elsif p ? 'states' and jsonb_typeof(p->'states') <> 'null' then
    raise exception 'ad_campaign:aim it at Australian states and territories';
  end if;
  if (p ? 'price_min' and jsonb_typeof(p->'price_min') not in ('number', 'null')) or (p ? 'price_max' and jsonb_typeof(p->'price_max') not in ('number', 'null')) then
    raise exception 'ad_campaign:the price range is in whole dollars, the lower amount first';
  end if;
  v_min := case when jsonb_typeof(p->'price_min') = 'number' then (p->>'price_min')::numeric end;
  v_max := case when jsonb_typeof(p->'price_max') = 'number' then (p->>'price_max')::numeric end;
  if (v_min is not null and (v_min <> trunc(v_min) or v_min < 0 or v_min > 100000000)) or (v_max is not null and (v_max <> trunc(v_max) or v_max < 0 or v_max > 100000000))
    or (v_min is not null and v_max is not null and v_min > v_max) then
    raise exception 'ad_campaign:the price range is in whole dollars, the lower amount first';
  end if;
  if cardinality(v_cats) > 0 or cardinality(v_states) > 0 or v_min is not null or v_max is not null then
    if v_buy <> 'views' then raise exception 'ad_campaign:only a campaign bought by the thousand views can be aimed'; end if;
    if not (v_spot = any (ad_aim_spots())) then raise exception 'ad_campaign:the home page and watchlists show every kind of listing, so a campaign there can''t be aimed'; end if;
  end if;

  -- a Deal Booster's audience (migration 149): the postcodes of where people live (or search near), and the members who
  -- looked at the business's listings or listings like them; bought by the thousand views, on the home page or in search
  -- results, for at least its least and its monthly least before GST
  if p ? 'postcodes' and jsonb_typeof(p->'postcodes') not in ('array', 'null') then raise exception 'ad_campaign:list postcodes of 4 numbers, each one in Australia'; end if;
  if jsonb_typeof(p->'postcodes') = 'array' then
    for x in select * from jsonb_array_elements(p->'postcodes') loop
      if jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^[0-9]{4}$' or not exists (select 1 from places pl where pl.postcode = (x #>> '{}')) then
        raise exception 'ad_campaign:list postcodes of 4 numbers, each one in Australia';
      end if;
      if not ((x #>> '{}') = any (v_pcs)) then v_pcs := v_pcs || (x #>> '{}'); end if;
    end loop;
  end if;
  if cardinality(v_pcs) > (booster_limits()->>'postcodes')::int then raise exception 'ad_campaign:a Deal Booster can be aimed at up to 200 postcodes'; end if;
  if p ? 'remarket' and jsonb_typeof(p->'remarket') not in ('boolean', 'null') then
    raise exception 'ad_campaign:say whether it goes to members who looked at the business''s listings or listings like them';
  end if;
  v_remarket := coalesce((p->>'remarket')::boolean, false);
  if v_store is null and (cardinality(v_pcs) > 0 or v_remarket) then
    raise exception 'ad_campaign:only a Deal Booster can be aimed at where people live or what they looked at';
  end if;
  if v_store is not null then
    if v_buy <> 'views' then raise exception 'ad_campaign:a Deal Booster is bought by the thousand views'; end if;
    if not (v_spot = any (booster_spots())) then raise exception 'ad_campaign:a Deal Booster runs on the home page or in search results'; end if;
    if ad_campaign_price(v_buy, v_rate, v_from, v_to, v_views::int) < greatest((booster_limits()->>'least')::numeric,
         round((booster_limits()->>'monthly')::numeric * (v_to - v_from + 1) / (booster_limits()->>'month')::numeric, 2)) then
      raise exception 'ad_campaign:a Deal Booster is at least $1,230 before GST, and at least $410 a month before GST';
    end if;
  end if;

  -- a spot to one advertiser on each day: never two day or week bookings (or a banner from before campaigns) at once
  perform pg_advisory_xact_lock(hashtext('ad_spot:' || v_spot));
  if v_buy in ('day', 'week') and coalesce(v_old.status, 'booked') <> 'cancelled' then
    v_taken := ad_spot_taken(v_spot, v_from, v_to, v_old.id, null);
    if v_taken is not null then raise exception 'ad_campaign:that spot is already booked by the day or week on some of those days (%)', v_taken; end if;
  end if;

  if v_old.id is null then
    insert into ad_campaigns (name, advertiser, contact, spot, buy, starts_on, ends_on, views, rate, categories, states, price_min, price_max, note, created_by,
      store_id, postcodes, remarket)
    values (v_name, v_adv, v_contact, v_spot, v_buy, v_from, v_to, v_views, v_rate, v_cats, v_states, v_min, v_max, v_note, (select auth.uid()),
      v_store, v_pcs, v_remarket)
    returning id into v_id;
  else
    update ad_campaigns set name = v_name, advertiser = v_adv, contact = v_contact, spot = v_spot, buy = v_buy, starts_on = v_from, ends_on = v_to,
      views = v_views, rate = v_rate, categories = v_cats, states = v_states, price_min = v_min, price_max = v_max, note = v_note, updated_at = now(),
      store_id = v_store, postcodes = v_pcs, remarket = v_remarket
     where id = v_id;
    -- its banners follow its dates
    update ad_banners set starts_at = ad_campaign_from(v_from), ends_at = ad_campaign_from(v_to + 1), spots = array[v_spot], updated_at = now()
     where campaign_id = v_id and (starts_at, ends_at, spots) is distinct from (ad_campaign_from(v_from), ad_campaign_from(v_to + 1), array[v_spot]);
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What the site gets (migration 146's ad_served(), with each campaign banner's campaign, and a Deal Booster's audience:
--    "who" while it has one, with its postcodes). The page shows a Deal Booster with an audience only when the member's
--    own campaigns (ad_audience_mine()) include it, or the page searches near one of its postcodes. A Deal Booster runs
--    only while its business's store is on show.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_served() returns jsonb
language sql stable security definer set search_path = public as $$
  with n as (
    select (now() at time zone 'Australia/Brisbane')::date as today,
      extract(epoch from (now() at time zone 'Australia/Brisbane')::time) / 86400.0 as frac
  ), live as (
    select c.id, c.buy, c.views, c.ends_on, c.categories, c.states, c.price_min, c.price_max, c.store_id, c.postcodes, c.remarket,
      (select count(*) from ad_banners x where x.campaign_id = c.id and x.active) as banners
      from ad_campaigns c, n
     where c.status = 'booked' and c.starts_on <= n.today and c.ends_on >= n.today
       -- a Deal Booster only while its business's store is on show (its ads point there; a store our team took off show,
       -- or one deleted, stops its ads until our team decides)
       and ((c.store_id is null and cardinality(c.postcodes) = 0 and not c.remarket)
         or exists (select 1 from stores s where s.id = c.store_id and store_live(s)))
  ), done as (
    select l.id,
      coalesce((select sum(s.views) from ad_stats s join ad_banners x on x.id = s.banner_id where x.campaign_id = l.id), 0) as total,
      coalesce((select sum(s.views) from ad_stats s join ad_banners x on x.id = s.banner_id, n where x.campaign_id = l.id and s.day = n.today), 0) as today
      from live l where l.buy = 'views'
  ), pace as (
    select l.id, l.banners, l.views - d.total as left_over, d.today as shown_today, l.ends_on = n.today as last_day,
      ceil((l.views - (d.total - d.today))::numeric / (l.ends_on - n.today + 1)) as today_share, n.frac
      from live l join done d on d.id = l.id, n
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'alt', b.alt, 'spots', b.spots, 'images', b.images, 'external', b.external,
        'starts_at', b.starts_at, 'ends_at', b.ends_at)
      || case when b.native is null then '{}'::jsonb else jsonb_build_object('native', b.native) end
      || case when v.path is null then '{}'::jsonb else jsonb_build_object('video', jsonb_build_object('path', v.path, 'seconds', v.seconds,
           'width', v.width, 'height', v.height, 'audio', v.audio)) end
      || case when l.id is null then '{}'::jsonb else jsonb_build_object('buy', l.buy, 'campaign', l.id) end
      || case when p.id is null then '{}'::jsonb else jsonb_build_object(
           'weight', round(greatest(p.today_share - p.shown_today, 1)::numeric / greatest(p.banners, 1), 3),
           'aim', jsonb_build_object('cats', to_jsonb(l.categories), 'states', to_jsonb(l.states), 'min', l.price_min, 'max', l.price_max)
             || case when l.store_id is not null and (cardinality(l.postcodes) > 0 or l.remarket)
                  then jsonb_build_object('who', true, 'pcs', to_jsonb(l.postcodes)) else '{}'::jsonb end) end
      order by b.id), '[]'::jsonb)
    from ad_banners b
    left join ad_videos v on v.path = b.video
    left join live l on l.id = b.campaign_id
    left join pace p on p.id = b.campaign_id
   where b.active and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now())
     and (b.campaign_id is null
       or (l.id is not null and (l.buy <> 'views'
         or (p.left_over > 0 and (p.last_day or p.shown_today < greatest(ceil(p.today_share * p.frac), 1))))))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who's in an audience: the member's own campaigns, worked out when their browser or app asks, only while they keep
--    "Show me ads based on what I look at" on: a Deal Booster running today whose postcodes include their profile's, or
--    which goes to the members who looked at its business's listings, or listings like them (the same category, make
--    and model as one of its live listings), in the last 30 days (their Recently viewed): { on, place: [ids], looked:
--    [ids] }, each campaign once, by why (where they live first), so "About this ad" can say which. Nothing else about
--    them, and nothing kept.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.profiles add column if not exists ads_personal boolean not null default true;

create or replace function public.ads_personal_set(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  update profiles set ads_personal = coalesce(p_on, true) where id = v_uid and deleted_at is null;
  return coalesce(p_on, true);
end $$;

create or replace function public.ad_audience_mine() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.ads_personal, p.postcode from profiles p
     where p.id = (select auth.uid()) and p.deleted_at is null and not p.suspended
  ), today as (
    select (now() at time zone 'Australia/Brisbane')::date as d
  ), boost as (
    select c.id, c.postcodes, c.remarket, s.owner_id
      from ad_campaigns c join stores s on s.id = c.store_id, today
     where c.status = 'booked' and c.buy = 'views' and c.starts_on <= today.d and c.ends_on >= today.d
       and (cardinality(c.postcodes) > 0 or c.remarket) and store_live(s)
  ), looked as (
    select l.seller_id, l.category, market_key(l.make) as mk, market_key(l.model) as mo
      from recently_viewed r join lots l on l.id = r.lot_id, me
     where r.member = me.id and r.viewed_at > now() - make_interval(days => (booster_limits()->>'lookDays')::int)
  ), mine as (
    -- each of the member's campaigns once, by why: where they live first, else what they looked at
    select b.id,
      (me.postcode is not null and btrim(me.postcode) = any (b.postcodes)) as place,
      (b.remarket and exists (select 1 from looked k where k.seller_id = b.owner_id
         or (k.mk is not null and exists (select 1 from lots x where x.seller_id = b.owner_id and x.status = 'live'
               and x.category = k.category and market_key(x.make) = k.mk and market_key(x.model) is not distinct from k.mo)))) as looked
      from boost b, me
     where me.ads_personal
  )
  select jsonb_build_object('on', coalesce((select me.ads_personal from me), false),
    'place', coalesce((select jsonb_agg(m.id order by m.id) from mine m where m.place), '[]'::jsonb),
    'looked', coalesce((select jsonb_agg(m.id order by m.id) from mine m where m.looked and not m.place), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What staff and the advertiser see: a campaign's business (migration 118's ad_campaign_doc()), and how an advertiser's
--    Deal Booster is aimed (migration 119's ad_campaign_mine(): its postcodes and remarketing, never who's in it)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_campaign_doc(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(c) || jsonb_build_object(
    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'live', store_live(s)) from stores s where s.id = c.store_id),
    'ref', ad_campaign_ref(c.id),
    'price', ad_campaign_price(c.buy, c.rate, c.starts_on, c.ends_on, c.views),
    'banners', (select count(*) from ad_banners b where b.campaign_id = c.id),
    'running', (select count(*) from ad_banners b where b.campaign_id = c.id and b.active),
    'shown', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'clicks', coalesce((select sum(s.clicks) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'today', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id
                        where b.campaign_id = c.id and s.day = (now() at time zone 'Australia/Brisbane')::date), 0))
$$;

create or replace function public.ad_campaign_mine(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'ref', ad_campaign_ref(c.id), 'advertiser', c.advertiser, 'spot', c.spot, 'buy', c.buy,
    'starts_on', c.starts_on, 'ends_on', c.ends_on, 'views', c.views, 'rate', c.rate,
    'price', ad_campaign_price(c.buy, c.rate, c.starts_on, c.ends_on, c.views),
    'categories', to_jsonb(c.categories), 'states', to_jsonb(c.states), 'price_min', c.price_min, 'price_max', c.price_max,
    'booster', case when c.store_id is null then null else jsonb_build_object('postcodes', to_jsonb(c.postcodes), 'remarket', c.remarket) end,
    'status', c.status, 'cancelled_at', c.cancelled_at, 'cancelled_why', c.cancelled_why, 'reported_at', c.reported_at,
    'created_at', c.created_at,
    'banners', (select count(*) from ad_banners b where b.campaign_id = c.id),
    'running', (select count(*) from ad_banners b where b.campaign_id = c.id and b.active),
    'shown', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'clicks', coalesce((select sum(s.clicks) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'today', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id
                        where b.campaign_id = c.id and s.day = (now() at time zone 'Australia/Brisbane')::date), 0))
$$;

-- The business's own (migration 148's dealer_promotions(), with its Deal Boosters): those our team booked for it in the
-- last year, newest first, with how far along each is, for its Offers page. Never another business's, and never who
-- saw them.
create or replace function public.dealer_promotions(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a jsonb := dealer_need('leads');
  v_store bigint := (a->>'store')::bigint;
  v_days int := least(greatest(coalesce(p_days, 30), 7), 90);
  v_plan text;
begin
  select coalesce(p.plan, 'store') into v_plan from stores s left join store_private p on p.store_id = s.id where s.id = v_store;
  return jsonb_build_object('on', store_promotions(v_store), 'plan', coalesce(v_plan, 'store'), 'levels', to_jsonb(promotion_levels()), 'days', v_days,
    'first', coalesce((select sum(first) from promotion_days where store_id = v_store and day > (now() at time zone 'Australia/Brisbane')::date - v_days), 0),
    'discover', coalesce((select sum(discover) from promotion_days where store_id = v_store and day > (now() at time zone 'Australia/Brisbane')::date - v_days), 0),
    'booster', booster_limits(),
    'boosters', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'ref', ad_campaign_ref(c.id), 'spot', c.spot, 'status', c.status,
        'starts_on', c.starts_on, 'ends_on', c.ends_on, 'views', c.views,
        'shown', coalesce((select sum(t.views) from ad_stats t join ad_banners x on x.id = t.banner_id where x.campaign_id = c.id), 0),
        'postcodes', cardinality(c.postcodes), 'remarket', c.remarket) order by c.starts_on desc, c.id desc)
      from ad_campaigns c where c.store_id = v_store and c.ends_on > (now() at time zone 'Australia/Brisbane')::date - 365), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.ad_served() from public;
grant execute on function public.ad_served() to anon, authenticated, service_role;
revoke all on function public.booster_limits() from public;
grant execute on function public.booster_limits() to anon, authenticated, service_role;
revoke all on function public.booster_spots() from public;
grant execute on function public.booster_spots() to anon, authenticated, service_role;
revoke all on function public.ads_personal_set(boolean) from public, anon;
grant execute on function public.ads_personal_set(boolean) to authenticated, service_role;
revoke all on function public.ad_audience_mine() from public, anon;
grant execute on function public.ad_audience_mine() to authenticated, service_role;
revoke all on function public.admin_ad_campaign_save(jsonb) from public, anon;
grant execute on function public.admin_ad_campaign_save(jsonb) to authenticated, service_role;
revoke all on function public.ad_campaign_doc(public.ad_campaigns) from public, anon, authenticated;
grant execute on function public.ad_campaign_doc(public.ad_campaigns) to service_role;
revoke all on function public.ad_campaign_mine(public.ad_campaigns) from public, anon, authenticated;
grant execute on function public.ad_campaign_mine(public.ad_campaigns) to service_role;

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
