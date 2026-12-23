-- A listing's video, the Trade Me way (register section 72; docs/ecosystem-plan.md, stage 5). Rory, 23 December 2026
-- ("Okay next please" after searching near a place): the plan's row 12, a video in Start a listing. Trade Me takes a
-- YouTube video's link, never the video itself ("You can't upload a video directly to your Trade Me listing. You need to
-- upload it to YouTube and get the link first"): on Trade Me Motors any seller adds one to a car listing, in its Photos &
-- video; in Marketplace only Top Sellers and Stores can. So here any seller adds one to a vehicle, boat or aircraft, and a
-- car part or car stereo's is a business's with a store on show. One a listing; it counts as one of its photos and videos
-- (the seller terms' "up to 10 photos and videos", 20 on Standard and Premium). Only the video's id is kept: every link
-- to it is written from that (src/lib/listingVideo.ts). It plays on the listing from YouTube's privacy-enhanced player
-- once a buyer presses Play, and the apps open it in YouTube.
--
-- 1. lots.youtube, and its rules (trigger lot_00_youtube): a car part or car stereo's is a store's
-- 2. lot_media_count(): the video counts as one of a listing's photos and videos
-- 3. listing_video_set(): the seller adds, changes or removes it, while the listing's open
-- 4. admin_listing_video_off(): our team takes one off, saying why
-- 5. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The video: its id on YouTube (VIDEO_RX.id). A relist copies it (relist_core() copies every column it doesn't skip).
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists youtube text;
do $$ begin
  alter table public.lots add constraint lots_youtube check (youtube ~ '^[A-Za-z0-9_-]{11}$');
exception when duplicate_object then null; end $$;

-- Trade Me's Marketplace gives video to Top Sellers and Stores only, so a car part or car stereo's video is a business's
-- with a store on show. Set on one without, it's refused; one copied to a new listing (a relist), or kept as its listing
-- moves to a category it doesn't fit, comes off. A video already on a part stays if its store later comes off show, as a
-- spin does (migration 88).
create or replace function public.lot_youtube_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.youtube is null or not platform_mode() then return new; end if;
  if tg_op = 'UPDATE' and new.youtube is not distinct from old.youtube and new.category is not distinct from old.category then return new; end if;
  if coalesce(new.category, '') <> all (parts_categories())
     or exists (select 1 from stores st where st.owner_id = new.seller_id and store_live(st)) then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.youtube is distinct from old.youtube then
    raise exception 'listing_video:only a business with a store can add a video to a car part or car stereo listing';
  end if;
  new.youtube := null;
  return new;
end $$;
revoke all on function public.lot_youtube_rules() from public, anon, authenticated;
drop trigger if exists lot_00_youtube on public.lots;
create trigger lot_00_youtube before insert or update of youtube, category on public.lots
  for each row execute function public.lot_youtube_rules();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A listing's photos and videos: its photos, a video uploaded on the first website (staff-approved, the agent model's
--    way) and its YouTube video. The photo limit (lot_photo_limit()) and listing_video_set() hold to lot_media_max().
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_media_count(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select ((select count(*) from lot_photos where lot_id = p_lot)
        + (select count(*) from lot_videos where lot_id = p_lot and status in ('pending', 'approved'))
        + (select count(*) from lots where id = p_lot and youtube is not null))::int
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The seller adds one (its id, as listingVideo.ts reads the link they pasted), changes it or takes it off (null), on a
--    draft, scheduled or live listing of theirs, whatever its bids: it's one of its photos and videos, which a seller
--    changes until it closes (the seller terms, section 3). Under the listing's media lock, as a photo is added.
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Our team takes a video off a listing that breaks the rules (the photo and video rules: the item itself, its faults,
--    no contact details or advertising, the seller's own), saying why; the seller is told, and can add another. Trade Me
--    "may remove the photos or videos from the listing".
-- ---------------------------------------------------------------------------------------------------------------------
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
  if l.seller_id is not null then
    perform queue_notice(l.seller_id, 'seller', 'We''ve taken the video off your listing',
      'We''ve taken the video off your listing' || coalesce(' "' || l.title || '"', '') || ': ' || rtrim(v_why, '.!? ')
        || '. Your photos are as they were. You can add another video that shows the item itself, without contact details or advertising.',
      '/sell/dashboard', 'video-off:' || p_lot || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return jsonb_build_object('lot', p_lot, 'youtube', null);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.listing_video_set(bigint, text) from public, anon;
grant execute on function public.listing_video_set(bigint, text) to authenticated, service_role;
revoke all on function public.admin_listing_video_off(bigint, text) from public, anon;
grant execute on function public.admin_listing_video_off(bigint, text) to authenticated, service_role;

-- The terms (version 23 December 2026) say a listing's photos and video can still change once there's a bid: members
-- accept them again before they bid, and sellers before they list.
update public.settings set value = value || '{"buyer_version": "2026-12-23", "seller_version": "2026-12-23"}' where key = 'terms';
