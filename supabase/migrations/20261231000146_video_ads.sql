-- Video ads in search results, the Trade Me way (migration 146; register section 95; docs/ecosystem-plan.md, stage 6).
--
-- Rory (26 December 2026 in Auckland, "Okay next please" after price tests): the plan's next row, Display ads, to Trade
-- Me's standard. Trade Me's display ads are the 970x250, 728x90, 300x600, 300x250 and 160x600, "640x360 in-search",
-- "Video in-search" and native (its "Getting started with advertising"). Its video: "Our powerful, data-driven, video
-- placements are available in the search results on desktop" (its ad specifications), "in-search in the Motors,
-- Property, Jobs position 1 or 2" (its video best practices), an MP4 of 640x360 (16:9), 30 seconds or less, 64 MB or
-- less, sound mixed to -18 LKFS, 3,000 kbps recommended for the picture and 128 for the sound; it "autoplays with sound
-- off, sound on is user-initiated", and "Video is supplementary to the banner ads. In cases where the video cannot be
-- displayed, the banner ad will show in its place" (its Digital Letterbox Targeting); bought by the thousand views (its
-- media kit: "VIDEO CPM Buy, Search Results Property and Motors 640x360 (16:9) video"); its reports give viewability, the
-- completion rate and the average viewing time. So here:
--
--   1. A seventh spot, 'large': the first ad place in search results and on category pages, on a screen wide enough
--      for 640 x 360 (desktop and tablet), a banner of that size (Trade Me's "Large Desktop Banner") and, optionally,
--      its video, which plays in the banner's place and falls back to it. Bought by the thousand views, as Trade Me
--      sells its video, and aimed like search (ad_aim_spots()). It takes that place from the search spot's banner only
--      when the search spot isn't booked to one advertiser that day (the site decides: inSearchLarge() in src/lib).
--   2. The rail beside search results takes Trade Me's 160x600 skyscraper as well as its 300x600 half page, so it shows
--      on narrower desktop screens too.
--   3. A video the API has checked (ad_videos: its length, size, bitrate and whether it has sound, read from the file;
--      MP4, H.264 with AAC or no sound, 16:9 from 640 x 360 to 1920 x 1080, 1 to 30 seconds, 4,000 kbps at most: we
--      play it as it was sent, so we hold it to a little over Trade Me's recommended bitrate), on a banner in the large
--      spot alone; before it runs, its own checks too (ad_video_check_keys(): it makes sense with the sound off, nothing
--      flashes more than three times a second, its sound is mixed to -18 LKFS).
--   4. Counting its plays, how far through each got (a quarter, half, three quarters, the end) and the seconds watched,
--      by day, banner, size and page, totals only; its campaign's report, spreadsheet and email say so.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The spots, their sizes, their checks and their words (AD_SPOTS, AD_SIZES, AD_VIDEO_CHECKS, AD_SPOT_WHERE in src/lib)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_spots() returns text[]
language sql immutable set search_path = public as $$ select array['home', 'search', 'rail', 'lot', 'watch', 'native', 'large'] $$;

create or replace function public.ad_spot_sizes(p_spot text) returns text[]
language sql immutable set search_path = public as $$
  select case p_spot
    when 'home' then array['300x250', '728x90', '970x250']
    when 'search' then array['300x250', '728x90']
    when 'rail' then array['160x600', '300x600']
    when 'lot' then array['300x250', '728x90']
    when 'watch' then array['300x250', '728x90']
    when 'native' then array['200x200', '702x367']
    when 'large' then array['640x360']
  end
$$;

-- the spots a campaign can be aimed in: those on pages about one kind of listing
create or replace function public.ad_aim_spots() returns text[]
language sql immutable set search_path = public as $$ select array['search', 'rail', 'lot', 'native', 'large'] $$;

-- the spots bought by the thousand views only, as Trade Me sells its native ads and its video
create or replace function public.ad_views_spots() returns text[]
language sql immutable set search_path = public as $$ select array['native', 'large'] $$;

-- a video's own checks, as well as every banner's (ad_check_keys()), in AD_VIDEO_CHECKS' order
create or replace function public.ad_video_check_keys() returns text[]
language sql immutable set search_path = public as $$ select array['sound_off', 'flashing', 'loudness'] $$;

create or replace function public.ad_spot_where(p_spot text) returns text
language sql immutable set search_path = public as $$
  select case p_spot when 'home' then 'on the home page' when 'search' then 'between search results' when 'rail' then 'beside search results'
                     when 'lot' then 'on listing pages' when 'watch' then 'on watchlists' when 'native' then 'in search results, as a native ad'
                     when 'large' then 'in search results, as a large banner or video'
                     else p_spot end
$$;
create or replace function public.ad_size_name(p_size text) returns text
language sql immutable set search_path = public as $$
  select case p_size when '970x250' then 'Billboard 970 × 250' when '728x90' then 'Leaderboard 728 × 90'
                     when '300x250' then 'Medium rectangle 300 × 250' when '300x600' then 'Half page 300 × 600'
                     when '160x600' then 'Skyscraper 160 × 600' when '640x360' then 'In-search banner 640 × 360'
                     when '702x367' then 'Native ad 702 × 367' when '200x200' then 'Native ad logo 200 × 200' else 'Not recorded' end
$$;

-- the spot is on, and never shows the "Ad space" card (among the listings: AD_DEFAULTS says the same)
update public.settings set value = jsonb_set(jsonb_set(value, '{spots,large}', 'true'::jsonb, true), '{placeholder,large}', 'false'::jsonb, true)
 where key = 'ads' and jsonb_typeof(value->'spots') = 'object' and jsonb_typeof(value->'placeholder') = 'object' and not (value->'spots' ? 'large');

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The videos the API has checked: what it read from each file (server only)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ad_videos (
  path text primary key check (path ~ '^videos/[0-9a-f-]{36}\.mp4$'),
  -- 30 seconds or less, to the nearest second (an export's last frame or its sound can run a few hundredths over)
  seconds numeric(6, 3) not null check (seconds >= 1 and seconds < 30.5),
  width int not null check (width between 640 and 1920),
  height int not null check (height between 360 and 1080),
  bytes bigint not null check (bytes > 0 and bytes <= 67108864),
  kbps int not null check (kbps between 1 and 4000),
  audio boolean not null,
  uploaded_by uuid,
  uploaded_at timestamptz not null default now(),
  -- 16:9, within 1%
  constraint ad_videos_shape check (abs(width * 9 - height * 16) <= width * 9 / 100.0)
);
alter table public.ad_videos enable row level security;
revoke all on public.ad_videos from anon, authenticated;

-- A video the API has read (Mp4.Check: its length, picture size, bitrate and whether it has sound), kept so a banner
-- can use it and its reports can say how much of it was watched. Server only.
create or replace function public.ad_video_record(p_path text, p_seconds numeric, p_width int, p_height int, p_bytes bigint, p_kbps int,
  p_audio boolean, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v ad_videos;
begin
  insert into ad_videos (path, seconds, width, height, bytes, kbps, audio, uploaded_by)
  values (p_path, round(p_seconds, 3), p_width, p_height, p_bytes, p_kbps, coalesce(p_audio, false), p_by)
  returning * into v;
  return to_jsonb(v) - 'uploaded_by';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The seventh spot on the tables, and a banner's video
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.ad_banners add column if not exists video text references public.ad_videos (path);
alter table public.ad_banners drop constraint if exists ad_banners_spots_check;
alter table public.ad_banners add constraint ad_banners_spots_check
  check (cardinality(spots) between 1 and 7 and spots <@ array['home', 'search', 'rail', 'lot', 'watch', 'native', 'large']);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_banners_video') then
    alter table public.ad_banners add constraint ad_banners_video check (video is null or spots = array['large']);
  end if;
end $$;

-- a campaign can be in the large spot, bought by the thousand views
alter table public.ad_campaigns drop constraint if exists ad_campaigns_spot_check;
alter table public.ad_campaigns add constraint ad_campaigns_spot_check check (spot = any (array['home', 'search', 'rail', 'lot', 'watch', 'native', 'large']));
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_campaigns_large') then
    alter table public.ad_campaigns add constraint ad_campaigns_large check (spot <> 'large' or buy = 'views');
  end if;
end $$;

-- a report about an ad seen there
alter table public.ad_complaints drop constraint if exists ad_complaints_spot_check;
alter table public.ad_complaints add constraint ad_complaints_spot_check check (spot in ('home', 'search', 'rail', 'lot', 'watch', 'native', 'large'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A banner (migration 120's), with a video in the large spot: p_video is the path the API checked (ad_videos), ''
--    takes it off, null keeps what it has (the first website's form sends none)
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint, jsonb);
create or replace function public.admin_ad_save(p_id bigint, p_kind text, p_name text, p_advertiser text, p_link text, p_alt text,
  p_spots text[], p_images jsonb, p_starts timestamptz, p_ends timestamptz, p_active boolean, p_checks text[], p_deal text, p_note text,
  p_campaign bigint default null, p_native jsonb default null, p_video text default null)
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
  v_was_video text;
  v_cid bigint;
  v_adv text := nullif(btrim(coalesce(p_advertiser, '')), '');
  v_alt text := trim(coalesce(p_alt, ''));
  v_native jsonb;
  v_video text;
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
    select campaign_id, video into v_was, v_was_video from ad_banners where id = p_id for update;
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
  -- the large banner among the search results, with its video if it has one (one the API checked), sold as Trade Me sells
  -- its own: by the thousand views
  if 'large' = any(v_spots) and p_kind = 'paid' and v_cid is null then
    raise exception 'ad_campaign:a paid large banner or video goes in a campaign bought by the thousand views';
  end if;
  v_video := case when p_video is null then v_was_video else nullif(btrim(p_video), '') end;
  if v_video is not null then
    if v_spots <> array['large'] then raise exception 'ad_video_alone'; end if;
    if not exists (select 1 from ad_videos where path = v_video) then raise exception 'ad_video'; end if;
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
  -- it runs only once every check is made (a native ad's own, a video's own too); whoever saves it with them all ticked made them
  v_want := ad_check_keys() || case when v_native is not null then ad_native_check_keys() else '{}'::text[] end
    || case when v_video is not null then ad_video_check_keys() else '{}'::text[] end;
  select array_agg(distinct x order by x) into v_checks from unnest(coalesce(p_checks, '{}'::text[])) x where x = any(v_want);
  v_checks := coalesce(v_checks, '{}');
  v_all := v_checks @> v_want;
  if coalesce(p_active, true) and not v_all then raise exception 'ad_checks'; end if;

  if p_id is null then
    insert into ad_banners (kind, alt, spots, images, external, starts_at, ends_at, active, campaign_id, native, video)
    values (p_kind, v_alt, v_spots, v_images, p_link ~ '^https://', coalesce(v_starts, now()), v_ends, coalesce(p_active, true), v_cid, v_native, v_video)
    returning id into v_id;
    insert into ad_banner_private (banner_id, name, advertiser, link, deal, note, checks, checked_by, checked_at)
    values (v_id, trim(p_name), v_adv, p_link, nullif(trim(coalesce(p_deal, '')), ''),
      nullif(trim(coalesce(p_note, '')), ''), v_checks, case when v_all then (select auth.uid()) end, case when v_all then now() end);
  else
    update ad_banners set kind = p_kind, alt = v_alt, spots = v_spots, images = v_images, external = p_link ~ '^https://',
      starts_at = coalesce(v_starts, starts_at), ends_at = v_ends, active = coalesce(p_active, active), campaign_id = v_cid, native = v_native,
      video = v_video, updated_at = now()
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
-- 5. Booking one (migration 120's): in the large spot, bought by the thousand views, as Trade Me sells its video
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
-- 6. What the site shows (migration 120's), with a banner's video: its path (the API makes its address), its length,
--    its picture's size and whether it has sound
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
      || case when v.path is null then '{}'::jsonb else jsonb_build_object('video', jsonb_build_object('path', v.path, 'seconds', v.seconds,
           'width', v.width, 'height', v.height, 'audio', v.audio)) end
      || case when l.id is null then '{}'::jsonb else jsonb_build_object('buy', l.buy) end
      || case when p.id is null then '{}'::jsonb else jsonb_build_object(
           'weight', round(greatest(p.today_share - p.shown_today, 1)::numeric / greatest(p.banners, 1), 3),
           'aim', jsonb_build_object('cats', to_jsonb(l.categories), 'states', to_jsonb(l.states), 'min', l.price_min, 'max', l.price_max)) end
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
-- 7. Counting a video (migration 119's ad_count, with a video's events): it started playing, how far through it got (a
--    quarter, half, three quarters, the end) and the seconds watched, by the same day, banner, spot, size and page
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.ad_stats add column if not exists plays int not null default 0;
alter table public.ad_stats add column if not exists q25 int not null default 0;
alter table public.ad_stats add column if not exists q50 int not null default 0;
alter table public.ad_stats add column if not exists q75 int not null default 0;
alter table public.ad_stats add column if not exists done int not null default 0;
alter table public.ad_stats add column if not exists watched bigint not null default 0;

-- A view or a click on a banner in a spot, or one of its video's events in the large spot ('play', 'q25', 'q50', 'q75',
-- 'done', or 'watched' with its seconds, never more than the video's length), added to the day's totals (Brisbane
-- days), by the size it was shown at and the page's category and state, each kept only when it's one there is (else
-- ''). Server only.
drop function if exists public.ad_count(bigint, text, text, text, text, text);
create or replace function public.ad_count(p_banner bigint, p_spot text, p_what text, p_size text default null, p_cat text default null,
  p_state text default null, p_seconds numeric default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_size text := case when p_size = any(ad_spot_sizes(p_spot)) then p_size else '' end;
  v_cat text := case when p_cat = any(selling_categories()) then p_cat else '' end;
  v_state text := case when upper(p_state) = any(array['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA']) then upper(p_state) else '' end;
  v_len numeric;
  v_sec bigint := 0;
begin
  if p_what is null or p_what not in ('view', 'click', 'play', 'q25', 'q50', 'q75', 'done', 'watched') then return; end if;
  if p_what in ('view', 'click') then
    if not exists (select 1 from ad_banners b where b.id = p_banner and p_spot = any(b.spots)) then return; end if;
  else
    -- a video's events: only a banner with a video, in the large spot
    select v.seconds into v_len from ad_banners b join ad_videos v on v.path = b.video where b.id = p_banner and p_spot = 'large' and 'large' = any(b.spots);
    if not found then return; end if;
    if p_what = 'watched' then
      v_sec := least(greatest(coalesce(round(p_seconds), 0), 0), ceil(v_len))::bigint;
      if v_sec <= 0 then return; end if;
    end if;
  end if;
  insert into ad_stats (day, banner_id, spot, size, cat, state, views, clicks, plays, q25, q50, q75, done, watched)
  values ((now() at time zone 'Australia/Brisbane')::date, p_banner, p_spot, coalesce(v_size, ''), coalesce(v_cat, ''), coalesce(v_state, ''),
          (p_what = 'view')::int, (p_what = 'click')::int, (p_what = 'play')::int, (p_what = 'q25')::int, (p_what = 'q50')::int,
          (p_what = 'q75')::int, (p_what = 'done')::int, v_sec)
  on conflict (day, banner_id, spot, size, cat, state)
  do update set views = ad_stats.views + excluded.views, clicks = ad_stats.clicks + excluded.clicks, plays = ad_stats.plays + excluded.plays,
    q25 = ad_stats.q25 + excluded.q25, q50 = ad_stats.q50 + excluded.q50, q75 = ad_stats.q75 + excluded.q75, done = ad_stats.done + excluded.done,
    watched = ad_stats.watched + excluded.watched;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Its reports (migration 119's), with the video's numbers in the large spot: each day's plays and how many were
--    watched to the end, and the totals (plays, a quarter, half, three quarters, the end, seconds watched)
-- ---------------------------------------------------------------------------------------------------------------------
-- A seconds count as it's written ("7.4"): the seconds watched on average (none without a play).
create or replace function public.ad_seconds_text(p_seconds bigint, p_plays bigint) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_plays, 0) > 0 then to_char(round(coalesce(p_seconds, 0)::numeric / p_plays, 1), 'FM999,990.0') end
$$;

create or replace function public.ad_campaign_report(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select x.day, x.size, x.cat, x.state, x.views, x.clicks, x.plays, x.q25, x.q50, x.q75, x.done, x.watched
               from ad_stats x join ad_banners b on b.id = x.banner_id where b.campaign_id = c.id)
  select jsonb_build_object(
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day::date, 'views', coalesce(t.views, 0), 'clicks', coalesce(t.clicks, 0))
        || case when c.spot = 'large' then jsonb_build_object('plays', coalesce(t.plays, 0), 'done', coalesce(t.done, 0)) else '{}'::jsonb end order by d.day)
      from generate_series(c.starts_on, least(c.ends_on, (now() at time zone 'Australia/Brisbane')::date), interval '1 day') as d(day)
      left join (select day, sum(views) views, sum(clicks) clicks, sum(plays) plays, sum(done) done from s group by day) t on t.day = d.day::date), '[]'::jsonb),
    'by_size', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'views', v, 'clicks', n) order by k = '', v desc, k)
      from (select size k, sum(views) v, sum(clicks) n from s group by size) g), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'views', v, 'clicks', n) order by k = '', v desc, k)
      from (select cat k, sum(views) v, sum(clicks) n from s group by cat) g), '[]'::jsonb),
    'by_state', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'views', v, 'clicks', n) order by k = '', v desc, k)
      from (select state k, sum(views) v, sum(clicks) n from s group by state) g), '[]'::jsonb),
    'video', case when c.spot = 'large' then (select jsonb_build_object('plays', coalesce(sum(plays), 0), 'q25', coalesce(sum(q25), 0),
        'q50', coalesce(sum(q50), 0), 'q75', coalesce(sum(q75), 0), 'done', coalesce(sum(done), 0), 'watched', coalesce(sum(watched), 0)) from s) end)
$$;

-- Its banners as the advertiser sees them (migration 119's), with each one's video (its length) and its plays.
create or replace function public.ad_campaign_banners(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'alt', b.alt, 'images', b.images, 'active', b.active,
      'starts_at', b.starts_at, 'ends_at', b.ends_at, 'link', p.link,
      'views', coalesce((select sum(s.views) from ad_stats s where s.banner_id = b.id), 0),
      'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0))
      || case when b.video is null then '{}'::jsonb else jsonb_build_object(
           'video', (select jsonb_build_object('path', v.path, 'seconds', v.seconds) from ad_videos v where v.path = b.video),
           'plays', coalesce((select sum(s.plays) from ad_stats s where s.banner_id = b.id), 0),
           'done', coalesce((select sum(s.done) from ad_stats s where s.banner_id = b.id), 0)) end order by b.id), '[]'::jsonb)
  from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.campaign_id = c.id
$$;

-- Its report as a spreadsheet (migration 119's), with the video's columns for a campaign in the large spot.
create or replace function public.ad_campaign_sheet(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', 'tyrebiter-' || lower(ad_campaign_ref(c.id)) || '-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Day', 'Booking', 'Banner', 'What it says', 'Size', 'Page''s category', 'Page''s state', 'Views', 'Clicks', 'Click-through rate')
      || case when c.spot = 'large' then jsonb_build_array('Video plays', 'Watched a quarter', 'Watched half', 'Watched three quarters',
           'Watched to the end', 'Seconds watched') else '[]'::jsonb end,
    'rows', coalesce((select jsonb_agg(jsonb_build_array(to_char(s.day, 'YYYY-MM-DD'), ad_campaign_ref(c.id), 'Banner ' || b.id, b.alt,
        ad_size_name(s.size), case when s.cat = '' then 'Not about one category' else screen_category_name(s.cat) end,
        case when s.state = '' then 'Not about one state' else s.state end,
        s.views, s.clicks, coalesce(ad_rate_text(s.views, s.clicks), ''))
        || case when c.spot = 'large' then jsonb_build_array(s.plays, s.q25, s.q50, s.q75, s.done, s.watched) else '[]'::jsonb end
        order by s.day, b.id, s.size, s.cat, s.state)
      from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), '[]'::jsonb))
$$;

-- Staff's view of a campaign (migration 119's), with each banner's video and its plays, and the video's numbers.
create or replace function public.admin_ad_campaign_view(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c ad_campaigns; r jsonb;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id;
  if not found then return null; end if;
  r := ad_campaign_report(c);
  return ad_campaign_doc(c) || jsonb_build_object(
    'creatives', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', p.name, 'alt', b.alt, 'images', b.images, 'active', b.active,
        'checked', p.checked_at is not null, 'link', p.link,
        'views', coalesce((select sum(s.views) from ad_stats s where s.banner_id = b.id), 0),
        'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0))
        || case when b.video is null then '{}'::jsonb else jsonb_build_object(
             'video', (select jsonb_build_object('path', v.path, 'seconds', v.seconds) from ad_videos v where v.path = b.video),
             'plays', coalesce((select sum(s.plays) from ad_stats s where s.banner_id = b.id), 0),
             'done', coalesce((select sum(s.done) from ad_stats s where s.banner_id = b.id), 0)) end order by b.id)
      from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.campaign_id = c.id), '[]'::jsonb),
    'days', r->'days', 'by_size', r->'by_size', 'by_category', r->'by_category', 'by_state', r->'by_state', 'video', r->'video',
    'account', (select jsonb_build_object('id', u.id, 'name', nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                  'member', (select n.name from member_names n where n.user_id = u.id))
                  from auth.users u join profiles pr on pr.id = u.id
                 where c.contact is not null and lower(u.email) = lower(c.contact) and pr.deleted_at is null limit 1),
    'behind_by', (select nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), '') from profiles pr where pr.id = c.behind_noted_by),
    'short_by', (select nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), '') from profiles pr where pr.id = c.short_noted_by),
    'taken', case when c.buy = 'views' then ad_spot_taken(c.spot, c.starts_on, c.ends_on, c.id, null) end);
end $$;

-- A campaign's report, as its email says it (migration 119's): and, for its video, how many times it played, how many
-- were watched to the end (and the rate) and the seconds watched on average.
create or replace function public.ad_campaign_report_text(c ad_campaigns) returns text
language sql stable security definer set search_path = public as $$
  with t as (select coalesce(sum(s.views), 0)::bigint v, coalesce(sum(s.clicks), 0)::bigint k, coalesce(sum(s.plays), 0)::bigint p,
                    coalesce(sum(s.done), 0)::bigint d, coalesce(sum(s.watched), 0)::bigint w
               from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id)
  select 'It ran from ' || to_char(c.starts_on, 'FMDD FMMonth YYYY') || ' to ' || to_char(c.ends_on, 'FMDD FMMonth YYYY')
      || ', ' || ad_spot_where(c.spot) || '. Views: ' || ad_count_text(t.v)
      || case when c.buy = 'views' then ' of the ' || ad_count_text(c.views) || ' you booked' else '' end
      || '. Clicks: ' || ad_count_text(t.k) || coalesce(' (' || ad_rate_text(t.v, t.k) || ')', '') || '.'
      || case when t.p > 0 then ' Video plays: ' || ad_count_text(t.p) || '. Watched to the end: ' || ad_count_text(t.d)
           || coalesce(' (' || ad_rate_text(t.p, t.d) || ')', '') || '. Seconds watched on average: ' || ad_seconds_text(t.w, t.p) || '.' else '' end
      || case when c.buy = 'views' and t.v < c.views then ' It didn''t get all the views you booked: we''ll be in touch about the rest.' else '' end
      || ' Each banner, size and page, and the report to download, are on its page.'
  from t
$$;

-- Our team's look at the reports about an ad (migration 121's), with its video, so they can watch what was reported.
create or replace function public.admin_ad_complaints(p_banner bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b ad_banners;
  p ad_banner_private;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into b from ad_banners where id = p_banner;
  if not found then raise exception 'ad_not_found'; end if;
  select * into p from ad_banner_private where banner_id = p_banner;
  return jsonb_build_object(
    'banner', jsonb_build_object('id', b.id, 'kind', b.kind, 'alt', b.alt, 'spots', to_jsonb(b.spots), 'images', b.images, 'native', b.native,
      'active', b.active, 'runs', ad_banner_runs(b.id), 'starts_at', b.starts_at, 'ends_at', b.ends_at, 'campaign_id', b.campaign_id,
      'ref', case when b.campaign_id is not null then ad_campaign_ref(b.campaign_id) end,
      'name', p.name, 'advertiser', p.advertiser, 'link', p.link, 'video', b.video),
    'open', coalesce((select jsonb_agg(ad_complaint_doc(c) order by c.created_at) from ad_complaints c where c.banner_id = p_banner and c.status = 'open'), '[]'::jsonb),
    'dealt', coalesce((select jsonb_agg(ad_complaint_doc(x) order by x.dealt_at desc) from (
      select * from ad_complaints c where c.banner_id = p_banner and c.status <> 'open' order by c.dealt_at desc limit 20) x), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint, jsonb, text) from public, anon;
grant execute on function public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint, jsonb, text) to authenticated, service_role;
revoke all on function public.ad_served() from public;
grant execute on function public.ad_served() to anon, authenticated, service_role;
do $$
declare f text;
begin
  -- the server's own
  foreach f in array array['public.ad_count(bigint, text, text, text, text, text, numeric)',
    'public.ad_video_record(text, numeric, int, int, bigint, int, boolean, uuid)', 'public.ad_campaign_report(public.ad_campaigns)',
    'public.ad_campaign_banners(public.ad_campaigns)', 'public.ad_campaign_sheet(public.ad_campaigns)', 'public.ad_campaign_report_text(public.ad_campaigns)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- our team's, checked inside
  foreach f in array array['public.admin_ad_campaign_save(jsonb)', 'public.admin_ad_campaign_view(bigint)', 'public.admin_ad_complaints(bigint)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- the words: anyone's (they say nothing about anyone)
  foreach f in array array['public.ad_spots()', 'public.ad_spot_sizes(text)', 'public.ad_aim_spots()', 'public.ad_views_spots()',
    'public.ad_video_check_keys()', 'public.ad_spot_where(text)', 'public.ad_size_name(text)', 'public.ad_seconds_text(bigint, bigint)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;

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
