-- A listing's video from stock files and dealer software, the Trade Me way (register section 72; docs/ecosystem-plan.md,
-- stage 5). Rory, 24 December 2026 ("Okay next please" after pick-up near me): migration 124's video, for a business's
-- stock. Trade Me's My Products import takes a YouTube video's key code (its youtube_video_key column: "6rPHrjJ1Hyo" or
-- "v=6rPHrjJ1Hyo"), and dealer software such as Motorcentral keeps each vehicle's YouTube video id and sends it to Trade
-- Me with its photos. So here a stock file's Video column, and the partner API's video field, carry one: its link or its
-- key, read as a link pasted in List an item is (Words/ListingVideo.cs), checked with YouTube as one added by hand is,
-- and kept as the listing's own video, one of its photos and videos. What the file says wins, as it does for each of its
-- columns; an empty cell takes off only a video a file put on (one added on Tyrebiter stays), and a video our team took
-- off never goes back on.
--
-- 1. lots.stock_youtube (the video a file last put on); lot_private.youtube_off (the one our team took off)
-- 2. stock_video(): a file's video put on, changed or taken off, its photos making room for it
-- 3. listing_video_set() and admin_listing_video_off(): migration 124's, with the video our team took off
-- 4. partner_stock_doc(): migration 91's, with the listing's video
-- 5. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The video a file last put on (as lots.stock_photo_urls is the photos it last listed), and the one our team took off
--    (staff only, beside the rest of what our team records about a listing)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists stock_youtube text;
do $$ begin
  alter table public.lots add constraint lots_stock_youtube check (stock_youtube ~ '^[A-Za-z0-9_-]{11}$');
exception when duplicate_object then null; end $$;
alter table public.lot_private add column if not exists youtube_off text;
do $$ begin
  alter table public.lot_private add constraint lot_private_youtube_off check (youtube_off ~ '^[A-Za-z0-9_-]{11}$');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A file's video (its id, as the API read the link or key; null when its cell is empty), under the listing's media
--    lock as a photo is added. Answers ok, or why not: 'off' (our team took that one off), 'had' (it has a video uploaded
--    on the first website), 'room' (the photos added on Tyrebiter fill it). A video it adds takes the place of the file's
--    last photo when there's no room beside them (as stock_photos_set() fits the file's photos beside what was added by
--    hand), and that photo comes back once the video's off. Runs as its caller (the API, as the server), as every row's
--    function does.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_video(p_import bigint, p_seller uuid, p_lot bigint, p_youtube text) returns jsonb
language plpgsql set search_path = public as $$
declare
  l lots%rowtype; v_id text := nullif(btrim(coalesce(p_youtube, '')), ''); v_gone text[] := '{}'; v_state text;
begin
  perform pg_advisory_xact_lock(hashtext('lot-media:' || p_lot));
  select * into l from lots where id = p_lot and seller_id = p_seller and stock_ref is not null for update;
  if not found or l.status not in ('draft', 'scheduled', 'live') then raise exception 'stock_gone'; end if;
  if v_id is not null and v_id !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'stock_row'; end if;
  if v_id is null then
    -- an empty cell: the video a file put on comes off; one added on Tyrebiter stays
    if l.youtube is null or l.youtube is distinct from l.stock_youtube then
      update lots set stock_youtube = null where id = p_lot and stock_youtube is not null;
      return jsonb_build_object('ok', true, 'video', l.youtube);
    end if;
    update lots set youtube = null, stock_youtube = null where id = p_lot;
  elsif v_id is not distinct from l.youtube then
    -- the one it has already: the file's now
    update lots set stock_youtube = v_id where id = p_lot and stock_youtube is distinct from v_id;
    return jsonb_build_object('ok', true, 'video', v_id);
  else
    if v_id is not distinct from (select youtube_off from lot_private where lot_id = p_lot) then
      return jsonb_build_object('ok', false, 'why', 'off');
    end if;
    if l.youtube is null then
      -- one uploaded on the first website is its video already
      if exists (select 1 from lot_videos where lot_id = p_lot and status in ('pending', 'approved')) then
        return jsonb_build_object('ok', false, 'why', 'had');
      end if;
      -- room beside the photos added on Tyrebiter (the file's own make way for it)
      if (select count(*) from lot_photos where lot_id = p_lot and source_url is null) + 1 > lot_media_max(p_lot) then
        return jsonb_build_object('ok', false, 'why', 'room');
      end if;
    end if;
    update lots set youtube = v_id, stock_youtube = v_id where id = p_lot;
  end if;
  -- the file's photos, as many as there's room for now: the last makes way for a video, and comes back once it's off
  if (l.youtube is null or v_id is null) and coalesce(cardinality(l.stock_photo_urls), 0) > 0 then
    v_gone := stock_photos_set(p_import, p_lot, l.stock_photo_urls);
  end if;
  -- one waiting for its photos goes live once none are left to come in
  if l.status = 'draft' and not exists (select 1 from stock_photos where lot_id = p_lot and status = 'waiting') then
    v_state := stock_publish(p_lot, p_import);
  end if;
  return jsonb_build_object('ok', true, 'video', v_id, 'gone', to_jsonb(v_gone), 'state', v_state,
    'photos', exists (select 1 from stock_photos where lot_id = p_lot and status = 'waiting'));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Migration 124's, with the video our team took off: kept when it's taken off, and refused if it's added again (by
--    the seller, or by their stock file: stock_video() above)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_video_set(p_lot bigint, p_youtube text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); l lots%rowtype; v_id text := nullif(btrim(coalesce(p_youtube, '')), ''); v_max int;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if not platform_mode() then raise exception 'not_available'; end if;
  perform pg_advisory_xact_lock(hashtext('lot-media:' || p_lot));
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from v_uid then
    raise exception 'listing_video:we couldn''t find that listing in your account';
  end if;
  if l.status not in ('draft', 'scheduled', 'live') then
    raise exception 'listing_video:a video can only go on a listing that''s still open';
  end if;
  if v_id is not null and v_id !~ '^[A-Za-z0-9_-]{11}$' then
    raise exception 'listing_video:that isn''t a YouTube video';
  end if;
  if v_id is not distinct from l.youtube then
    return jsonb_build_object('youtube', l.youtube);
  end if;
  -- one our team took off never goes back on (migration 126): a stock file would put it back every time
  if v_id is not null and v_id is not distinct from (select youtube_off from lot_private where lot_id = p_lot) then
    raise exception 'listing_video:our team took that video off this listing: add a different one';
  end if;
  if v_id is not null and l.youtube is null then
    -- one video a listing: one uploaded on the first website is its video already
    if exists (select 1 from lot_videos where lot_id = p_lot and status in ('pending', 'approved')) then
      raise exception 'listing_video:this listing already has a video';
    end if;
    v_max := lot_media_max(p_lot);
    if lot_media_count(p_lot) >= v_max then
      raise exception 'listing_video:a listing can have % photos and videos in all: remove a photo to add a video', v_max;
    end if;
  end if;
  update lots set youtube = v_id where id = p_lot;
  return jsonb_build_object('youtube', v_id);
end $$;

create or replace function public.admin_listing_video_off(p_lot bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_why text := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g'));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) < 5 or char_length(v_why) > 500 then raise exception 'reason_needed'; end if;
  perform pg_advisory_xact_lock(hashtext('lot-media:' || p_lot));
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'listing_video:we couldn''t find that listing'; end if;
  if l.youtube is null then raise exception 'listing_video:that listing has no video'; end if;
  update lots set youtube = null where id = p_lot;
  -- kept, so neither the seller nor their stock file puts it back on (migration 126)
  insert into lot_private (lot_id, youtube_off) values (p_lot, l.youtube)
  on conflict (lot_id) do update set youtube_off = excluded.youtube_off;
  if l.seller_id is not null then
    perform queue_notice(l.seller_id, 'seller', 'We''ve taken the video off your listing',
      'We''ve taken the video off your listing' || coalesce(' "' || l.title || '"', '') || ': ' || rtrim(v_why, '.!? ')
        || '. Your photos are as they were. You can add another video that shows the item itself, without contact details or advertising.',
      '/sell/dashboard', 'video-off:' || p_lot || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return jsonb_build_object('lot', p_lot, 'youtube', null);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The partner API's listing: migration 91's, with its video's page on YouTube (youtubeWatch()), or null
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.partner_stock_doc(l lots, p_owner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'stock_number', l.stock_ref, 'listing_id', l.id,
    'status', case
       when l.status = 'live' then 'live'
       when l.status in ('draft', 'scheduled') and exists (select 1 from stock_photos q where q.lot_id = l.id and q.status = 'waiting') then 'waiting'
       when l.status in ('draft', 'scheduled') then 'draft'
       when l.status = 'cancelled' and l.withdrawn_at is null then 'deleted'
       when l.status = 'sold' or (l.status = 'cancelled' and p.withdrawn_reason = 'Sold' and p.withdrawn_by is not distinct from l.seller_id) then 'sold'
       else 'ended' end,
    'ended_by', case when l.status = 'cancelled' and l.withdrawn_at is not null then
       case when p.withdrawn_by is null and p.withdrawn_reason like 'Dealer package: %' then 'package'
            when p.withdrawn_by is not distinct from l.seller_id then
              case when p.withdrawn_reason = 'Sold' then 'sold' when p.withdrawn_reason = 'Taken down by your software' then 'software'
                   when p.withdrawn_reason = 'Not in the stock file' then 'file' when p.withdrawn_reason = 'Out of stock' then 'stock' else 'business' end
            else 'staff' end end,
    'problem', case when l.status in ('draft', 'scheduled') then
       (select x->>'code' from stock_imports i cross join lateral jsonb_array_elements(i.problems) x
         where i.seller_id = p_owner and i.created_at > now() - interval '30 days' and x ? 'code' and x->>'lot' = l.id::text
         order by i.id desc limit 1) end,
    'title', l.title, 'subtitle', l.subtitle, 'category', l.category, 'kind', l.kind, 'make', l.make, 'model', l.model, 'variant', l.variant,
    'year', l.year, 'odometer', l.odometer,
    'how', case when l.method = 'buynow' then 'buy_now' else 'asking' end,
    'price', case when l.method = 'buynow' then l.buy_now_price else l.asking_price end,
    'quantity', case when l.method = 'buynow' then l.quantity - l.quantity_sold end,
    'sold_count', case when l.method = 'buynow' then l.quantity_sold end,
    'condition', l.condition,
    'video', case when l.youtube is not null then 'https://www.youtube.com/watch?v=' || l.youtube end,
    'near_offer', l.near_offer, 'was_price', l.was_price, 'sale_ends_at', l.sale_ends_at,
    'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode, 'package', l.package, 'covered', l.dealer_tier is not null,
    'listed_at', l.published_at, 'ends_at', l.ends_at, 'updated_at', l.updated_at, 'path', '/lot/' || l.id,
    'photos', jsonb_build_object('count', lot_media_count(l.id),
       'waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'),
       'failed', (select coalesce(jsonb_agg(jsonb_build_object('url', q.url, 'why', q.why) order by q.id), '[]'::jsonb)
                    from (select * from stock_photos x where x.lot_id = l.id and x.status = 'failed' order by x.id desc limit 20) q)),
    'numbers', jsonb_build_object('views', coalesce(l.views, 0),
       'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
       'emails', (select count(*) from lot_enquiries e where e.lot_id = l.id),
       'calls', (select count(*) from lot_calls c where c.lot_id = l.id),
       'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.status <> 'hidden')))
    from (select 1) one left join lot_private p on p.lot_id = l.id
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what: a file's video is the server's, as every stock function is; the seller's and our team's as before
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.stock_video(bigint, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.stock_video(bigint, uuid, bigint, text) to service_role;
revoke all on function public.partner_stock_doc(lots, uuid) from public, anon, authenticated;
grant execute on function public.partner_stock_doc(lots, uuid) to service_role;
revoke all on function public.listing_video_set(bigint, text) from public, anon;
grant execute on function public.listing_video_set(bigint, text) to authenticated, service_role;
revoke all on function public.admin_listing_video_off(bigint, text) from public, anon;
grant execute on function public.admin_listing_video_off(bigint, text) to authenticated, service_role;
