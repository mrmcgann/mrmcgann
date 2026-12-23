-- Native ads in search results, the Trade Me way (migration 120; register section 68; docs/ecosystem-plan.md, stage 3).
--
-- Rory (23 December 2026, "Booking for email now and next ads inside search results"): bookings stay by email, and the
-- next part of stage 3 is the ads that sit inside search results. Trade Me's: its native ads "sit between search results
-- and match our site fonts and layout" (its media kit: "Search results: Styled messaging to match our listings", a CPM
-- Buy). Its "Native ad specs": the advertiser's words are built into the ad, never on its picture: a headline of 30
-- characters at most, body copy of 90, a call to action of 25 and the advertiser's name of 25 (no full words in
-- capitals), a main picture of 702 x 367 with no text on it (the mobile list view shows a square from its middle) and a
-- logo of 200 x 200. So here:
--
--   1. A sixth spot, 'native': one native ad a page among the listings in search results (after the 7th) and on the
--      category pages (after the 12th, across the row), laid out like a listing in the site's own type and marked
--      "Advertisement" (or "From Tyrebiter" for ours), as the AANA Code of Ethics (cl 2.7) asks of any ad. Never the "Ad
--      space" card among the listings: a native spot shows an ad or nothing.
--   2. A native ad is a banner in that spot alone, with its picture and logo (Trade Me's sizes, as 702x367 and 200x200)
--      and its words (ad_banners.native: headline, body, cta, name, each tidied to one line and held to Trade Me's
--      limits by ad_native_clean()); what it says (alt) is its headline and its line. Before it runs, staff make every
--      banner's checks and its own (ad_native_check_keys(): no words on its picture, no words in capitals but names).
--   3. It's bought by the thousand views only, as Trade Me sells its own: a paid one is always in a campaign bought that
--      way, which can be aimed at the search's category, state and price range (ad_aim_spots()), and is spread over
--      its dates and reported on as any other (migrations 118 and 119; a click tagged utm_medium=native).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The spot, its sizes, its checks and its words (AD_SPOTS, AD_SIZES, AD_NATIVE_CHECKS, AD_SPOT_WHERE in src/lib)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_spots() returns text[]
language sql immutable set search_path = public as $$ select array['home', 'search', 'rail', 'lot', 'watch', 'native'] $$;

create or replace function public.ad_spot_sizes(p_spot text) returns text[]
language sql immutable set search_path = public as $$
  select case p_spot
    when 'home' then array['300x250', '728x90', '970x250']
    when 'search' then array['300x250', '728x90']
    when 'rail' then array['300x600']
    when 'lot' then array['300x250', '728x90']
    when 'watch' then array['300x250', '728x90']
    when 'native' then array['200x200', '702x367']
  end
$$;

-- the spots a campaign can be aimed in: those on pages about one kind of listing
create or replace function public.ad_aim_spots() returns text[]
language sql immutable set search_path = public as $$ select array['search', 'rail', 'lot', 'native'] $$;

-- a native ad's own checks, as well as every banner's (ad_check_keys())
create or replace function public.ad_native_check_keys() returns text[]
language sql immutable set search_path = public as $$ select array['native'] $$;

create or replace function public.ad_spot_where(p_spot text) returns text
language sql immutable set search_path = public as $$
  select case p_spot when 'home' then 'on the home page' when 'search' then 'between search results' when 'rail' then 'beside search results'
                     when 'lot' then 'on listing pages' when 'watch' then 'on watchlists' when 'native' then 'in search results, as a native ad'
                     else p_spot end
$$;
create or replace function public.ad_size_name(p_size text) returns text
language sql immutable set search_path = public as $$
  select case p_size when '970x250' then 'Billboard 970 × 250' when '728x90' then 'Leaderboard 728 × 90'
                     when '300x250' then 'Medium rectangle 300 × 250' when '300x600' then 'Half page 300 × 600'
                     when '702x367' then 'Native ad 702 × 367' when '200x200' then 'Native ad logo 200 × 200' else 'Not recorded' end
$$;

-- the spot is on, and never shows the "Ad space" card (the site's defaults say the same: AD_DEFAULTS)
update public.settings set value = jsonb_set(jsonb_set(value, '{spots,native}', 'true'::jsonb, true), '{placeholder,native}', 'false'::jsonb, true)
 where key = 'ads' and jsonb_typeof(value->'spots') = 'object' and jsonb_typeof(value->'placeholder') = 'object' and not (value->'spots' ? 'native');

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A native ad: a banner in the native spot alone, with its words
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.ad_banners add column if not exists native jsonb;
alter table public.ad_banners drop constraint if exists ad_banners_spots_check;
alter table public.ad_banners add constraint ad_banners_spots_check
  check (cardinality(spots) between 1 and 6 and spots <@ array['home', 'search', 'rail', 'lot', 'watch', 'native']);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_banners_native') then
    alter table public.ad_banners add constraint ad_banners_native check (
      (native is not null) = ('native' = any(spots)) and (native is null or (jsonb_typeof(native) = 'object' and spots = array['native'])));
  end if;
end $$;

-- a campaign can be in the native spot, bought by the thousand views
alter table public.ad_campaigns drop constraint if exists ad_campaigns_spot_check;
alter table public.ad_campaigns add constraint ad_campaigns_spot_check check (spot = any (array['home', 'search', 'rail', 'lot', 'watch', 'native']));
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_campaigns_native') then
    alter table public.ad_campaigns add constraint ad_campaigns_native check (spot <> 'native' or buy = 'views');
  end if;
end $$;

-- A native ad's words as staff sent them, each on one line with its spaces tidied and held to Trade Me's limits (its
-- headline 3 to 30 characters, its line 3 to 90, its button 2 to 25, the name it shows 2 to 25), or the refusal for the
-- first that isn't (nativeProblem() in src/lib/ads.ts says the same first).
create or replace function public.ad_native_clean(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  v jsonb := case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end;
  v_h text := btrim(regexp_replace(case when jsonb_typeof(v->'headline') = 'string' then v->>'headline' else '' end, '[[:space:]]+', ' ', 'g'));
  v_b text := btrim(regexp_replace(case when jsonb_typeof(v->'body') = 'string' then v->>'body' else '' end, '[[:space:]]+', ' ', 'g'));
  v_c text := btrim(regexp_replace(case when jsonb_typeof(v->'cta') = 'string' then v->>'cta' else '' end, '[[:space:]]+', ' ', 'g'));
  v_n text := btrim(regexp_replace(case when jsonb_typeof(v->'name') = 'string' then v->>'name' else '' end, '[[:space:]]+', ' ', 'g'));
begin
  if char_length(v_h) < 3 or char_length(v_h) > 30 then raise exception 'ad_headline'; end if;
  if char_length(v_b) < 3 or char_length(v_b) > 90 then raise exception 'ad_body'; end if;
  if char_length(v_c) < 2 or char_length(v_c) > 25 then raise exception 'ad_cta'; end if;
  if char_length(v_n) < 2 or char_length(v_n) > 25 then raise exception 'ad_sponsor'; end if;
  return jsonb_build_object('headline', v_h, 'body', v_b, 'cta', v_c, 'name', v_n);
end $$;

-- A banner (migration 118's), and now a native ad: in the native spot on its own (ad_alone), its words checked and kept,
-- what it says being its headline and its line, its own checks made as well as every banner's; a paid one always in a
-- campaign (bought by the thousand views: the campaign's own check).
drop function if exists public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint);
create or replace function public.admin_ad_save(p_id bigint, p_kind text, p_name text, p_advertiser text, p_link text, p_alt text,
  p_spots text[], p_images jsonb, p_starts timestamptz, p_ends timestamptz, p_active boolean, p_checks text[], p_deal text, p_note text,
  p_campaign bigint default null, p_native jsonb default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_spots text[];
  v_need text[] := '{}';
  v_images jsonb := '{}'::jsonb;
  v_checks text[];
  v_want text[];
  v_all boolean;
  v_path text;
  v_was bigint;
  v_cid bigint;
  v_adv text := nullif(btrim(coalesce(p_advertiser, '')), '');
  v_alt text := trim(coalesce(p_alt, ''));
  v_native jsonb;
  v_starts timestamptz := p_starts;
  v_ends timestamptz := p_ends;
  v_taken text;
  c ad_campaigns;
  s text;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  if p_kind is null or p_kind not in ('paid', 'ours') then raise exception 'ad_kind'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'ad_name'; end if;
  if p_id is not null then
    select campaign_id into v_was from ad_banners where id = p_id for update;
    if not found then raise exception 'ad_not_found'; end if;
    if v_was is not null and p_campaign is not null and p_campaign <> v_was then raise exception 'ad_campaign:a banner stays with its campaign'; end if;
  end if;
  v_cid := coalesce(p_campaign, v_was);
  if v_cid is not null then
    -- in a campaign: its spot, its dates and (unless another is given) its advertiser
    select * into c from ad_campaigns where id = v_cid for update;
    if not found then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
    if p_kind <> 'paid' then raise exception 'ad_campaign:our own banners aren''t part of a campaign'; end if;
    if c.status = 'cancelled' then raise exception 'ad_campaign:that campaign has been cancelled'; end if;
    v_adv := coalesce(v_adv, c.advertiser);
    v_spots := array[c.spot];
    v_starts := ad_campaign_from(c.starts_on);
    v_ends := ad_campaign_from(c.ends_on + 1);
    if coalesce(p_active, true) and (select count(*) from ad_banners where campaign_id = v_cid and active and id is distinct from p_id) >= 3 then
      raise exception 'ad_campaign:a campaign has three banners at most: stop one first';
    end if;
  else
    select array_agg(distinct x order by x) into v_spots from unnest(coalesce(p_spots, '{}'::text[])) x;
  end if;
  if p_kind = 'paid' and char_length(coalesce(v_adv, '')) < 2 then raise exception 'ad_advertiser'; end if;
  if not ad_link_ok(p_link) then raise exception 'ad_link'; end if;
  -- a native ad's words say what it says; a banner says it for screen readers
  if not ('native' = any(coalesce(v_spots, '{}'::text[]))) and (char_length(v_alt) < 3 or char_length(v_alt) > 140) then raise exception 'ad_alt'; end if;
  if v_spots is null or not (v_spots <@ ad_spots()) then raise exception 'ad_spots'; end if;
  if 'native' = any(v_spots) then
    if cardinality(v_spots) > 1 then raise exception 'ad_alone'; end if;
    if p_kind = 'paid' and v_cid is null then raise exception 'ad_campaign:a paid native ad goes in a campaign bought by the thousand views'; end if;
    v_native := ad_native_clean(p_native);
    v_alt := (v_native->>'headline') || ': ' || (v_native->>'body');
  end if;
  -- an image for every size the spots need, from our bucket (anything else sent is left out)
  foreach s in array v_spots loop v_need := v_need || ad_spot_sizes(s); end loop;
  foreach s in array (select array_agg(distinct x order by x) from unnest(v_need) x) loop
    v_path := p_images ->> s;
    if v_path is null or v_path !~ '^banners/[0-9a-f-]{36}\.(png|jpg|webp|gif)$' then raise exception 'ad_image:%', s; end if;
    v_images := v_images || jsonb_build_object(s, v_path);
  end loop;
  if v_ends is not null and v_ends <= coalesce(v_starts, now()) then raise exception 'ad_dates'; end if;
  -- a paid banner from before campaigns never takes a spot someone has booked to themselves
  if p_kind = 'paid' and v_cid is null and coalesce(p_active, true) then
    perform pg_advisory_xact_lock(hashtext('ad_spot:' || x)) from unnest(v_spots) x;
    foreach s in array v_spots loop
      select string_agg(ad_campaign_ref(k.id), ', ' order by k.id) into v_taken from ad_campaigns k
       where k.spot = s and k.buy in ('day', 'week') and k.status <> 'cancelled'
         and ad_campaign_from(k.ends_on + 1) > coalesce(v_starts, now()) and (v_ends is null or ad_campaign_from(k.starts_on) < v_ends);
      if v_taken is not null then raise exception 'ad_campaign:that spot is already booked by the day or week on some of those days (%)', v_taken; end if;
    end loop;
  end if;
  -- it runs only once every check is made (a native ad's own too); whoever saves it with them all ticked made them
  v_want := ad_check_keys() || case when v_native is not null then ad_native_check_keys() else '{}'::text[] end;
  select array_agg(distinct x order by x) into v_checks from unnest(coalesce(p_checks, '{}'::text[])) x where x = any(v_want);
  v_checks := coalesce(v_checks, '{}');
  v_all := v_checks @> v_want;
  if coalesce(p_active, true) and not v_all then raise exception 'ad_checks'; end if;

  if p_id is null then
    insert into ad_banners (kind, alt, spots, images, external, starts_at, ends_at, active, campaign_id, native)
    values (p_kind, v_alt, v_spots, v_images, p_link ~ '^https://', coalesce(v_starts, now()), v_ends, coalesce(p_active, true), v_cid, v_native)
    returning id into v_id;
    insert into ad_banner_private (banner_id, name, advertiser, link, deal, note, checks, checked_by, checked_at)
    values (v_id, trim(p_name), v_adv, p_link, nullif(trim(coalesce(p_deal, '')), ''),
      nullif(trim(coalesce(p_note, '')), ''), v_checks, case when v_all then (select auth.uid()) end, case when v_all then now() end);
  else
    update ad_banners set kind = p_kind, alt = v_alt, spots = v_spots, images = v_images, external = p_link ~ '^https://',
      starts_at = coalesce(v_starts, starts_at), ends_at = v_ends, active = coalesce(p_active, active), campaign_id = v_cid, native = v_native, updated_at = now()
      where id = p_id;
    update ad_banner_private set name = trim(p_name), advertiser = v_adv, link = p_link,
      deal = nullif(trim(coalesce(p_deal, '')), ''), note = nullif(trim(coalesce(p_note, '')), ''), checks = v_checks,
      checked_by = case when v_all then (select auth.uid()) end, checked_at = case when v_all then now() end
      where banner_id = p_id;
    v_id := p_id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Booking one: in the native spot, bought by the thousand views (migration 118's, with the sixth spot)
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

  if char_length(v_name) < 2 or char_length(v_name) > 120 then raise exception 'ad_campaign:give the campaign a name (only staff see it)'; end if;
  if char_length(v_adv) < 2 or char_length(v_adv) > 120 then raise exception 'ad_campaign:enter the advertiser''s name'; end if;
  if v_contact is not null and (char_length(v_contact) > 120 or v_contact !~* '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[a-z]{2,}$') then
    raise exception 'ad_campaign:check the advertiser''s email address';
  end if;
  if v_spot is null or not (v_spot = any (ad_spots())) then raise exception 'ad_campaign:choose one of our spots'; end if;
  if v_buy is null or v_buy not in ('day', 'week', 'views') then raise exception 'ad_campaign:choose how it''s bought: by the day, the week or the thousand views'; end if;
  -- a native ad, as Trade Me sells its own
  if v_spot = 'native' and v_buy <> 'views' then raise exception 'ad_campaign:a native ad is bought by the thousand views'; end if;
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

  -- a spot to one advertiser on each day: never two day or week bookings (or a banner from before campaigns) at once
  perform pg_advisory_xact_lock(hashtext('ad_spot:' || v_spot));
  if v_buy in ('day', 'week') and coalesce(v_old.status, 'booked') <> 'cancelled' then
    v_taken := ad_spot_taken(v_spot, v_from, v_to, v_old.id, null);
    if v_taken is not null then raise exception 'ad_campaign:that spot is already booked by the day or week on some of those days (%)', v_taken; end if;
  end if;

  if v_old.id is null then
    insert into ad_campaigns (name, advertiser, contact, spot, buy, starts_on, ends_on, views, rate, categories, states, price_min, price_max, note, created_by)
    values (v_name, v_adv, v_contact, v_spot, v_buy, v_from, v_to, v_views, v_rate, v_cats, v_states, v_min, v_max, v_note, (select auth.uid()))
    returning id into v_id;
  else
    update ad_campaigns set name = v_name, advertiser = v_adv, contact = v_contact, spot = v_spot, buy = v_buy, starts_on = v_from, ends_on = v_to,
      views = v_views, rate = v_rate, categories = v_cats, states = v_states, price_min = v_min, price_max = v_max, note = v_note, updated_at = now()
     where id = v_id;
    -- its banners follow its dates
    update ad_banners set starts_at = ad_campaign_from(v_from), ends_at = ad_campaign_from(v_to + 1), spots = array[v_spot], updated_at = now()
     where campaign_id = v_id and (starts_at, ends_at, spots) is distinct from (ad_campaign_from(v_from), ad_campaign_from(v_to + 1), array[v_spot]);
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. What the site shows (migration 118's), with a native ad's words
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_served() returns jsonb
language sql stable security definer set search_path = public as $$
  with n as (
    select (now() at time zone 'Australia/Brisbane')::date as today,
      extract(epoch from (now() at time zone 'Australia/Brisbane')::time) / 86400.0 as frac
  ), live as (
    select c.id, c.buy, c.views, c.ends_on, c.categories, c.states, c.price_min, c.price_max,
      (select count(*) from ad_banners x where x.campaign_id = c.id and x.active) as banners
      from ad_campaigns c, n
     where c.status = 'booked' and c.starts_on <= n.today and c.ends_on >= n.today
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
      || case when l.id is null then '{}'::jsonb else jsonb_build_object('buy', l.buy) end
      || case when p.id is null then '{}'::jsonb else jsonb_build_object(
           'weight', round(greatest(p.today_share - p.shown_today, 1)::numeric / greatest(p.banners, 1), 3),
           'aim', jsonb_build_object('cats', to_jsonb(l.categories), 'states', to_jsonb(l.states), 'min', l.price_min, 'max', l.price_max)) end
      order by b.id), '[]'::jsonb)
    from ad_banners b
    left join live l on l.id = b.campaign_id
    left join pace p on p.id = b.campaign_id
   where b.active and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now())
     and (b.campaign_id is null
       or (l.id is not null and (l.buy <> 'views'
         or (p.left_over > 0 and (p.last_day or p.shown_today < greatest(ceil(p.today_share * p.frac), 1))))))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint, jsonb) from public, anon;
grant execute on function public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint, jsonb) to authenticated, service_role;
revoke all on function public.ad_served() from public;
grant execute on function public.ad_served() to anon, authenticated, service_role;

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
