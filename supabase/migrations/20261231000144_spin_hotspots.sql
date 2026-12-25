-- =====================================================================================================================
-- Migration 144: hotspots on 360° spins, and the background blur (register section 93; docs/ecosystem-plan.md, stage 6)
--
-- Rory (26 December 2026, "Okay next please" after help writing a listing). This copies the rest of Trade Me Motors'
-- Dealer 360° (its vehicle presentation guide: "Highlight key selling points with feature hotspots"; its Dealer 360°
-- guide: hotspot colours are set by the hotspot's type and can't be changed, and the background blur is an optional add-on
-- that "automatically applies a blur to the background of all your exterior 360° Spins"):
--  - hotspots: a business that makes spins puts labelled spots on a listing's spin of the outside and on its 360° photo
--    of the inside, each a feature or wear and damage (the colour is the kind's), with what it shows, a little more about
--    it, and one of the listing's own photos of it or a YouTube video of it if it likes (Trade Me's carry a video: its
--    guide suggests video hotspots for a motorhome's rooms). On the outside a spot is placed on one picture and can be
--    followed round as the spin turns (up to 5 pictures, a quarter of the way round either side), drawn between them; on
--    the inside it's a point on the photo, where it always is. A spin made again, or taken off, takes its hotspots with it
--    (they were placed on its pictures); a relist keeps them. They're the business's own words about what it's selling,
--    so they follow the listing's rules (no contact details; never that buyers have no rights) and the automatic checks
--    read them with the rest of the listing; our team can take one down, saying why.
--  - the background blur: the dealer's device finds the vehicle in some of the spin's pictures (with Google Cloud
--    Vision's object localization, through the API: only small copies of those pictures go, and nothing is kept), blurs
--    everything round it, and sends the blurred pictures, kept beside the spin's own (lot_spins.blur_key), so the blur
--    can be taken off again. A business sets whether its new spins are blurred (store_private.spin_blur).
-- 1. Hotspots: the table, its limits and how each reads
-- 2. The dealer dashboard's side: a listing's hotspots, saving one, taking one off
-- 3. A spin made again or taken off takes its hotspots; a relist keeps them
-- 4. The blur: the blurred pictures beside the spin's own, the business's setting, taking it off
-- 5. The dealer dashboard's 360° spins page, with the blur and each listing's hotspots counted
-- 6. The automatic checks read the hotspots with the rest of the listing
-- 7. Our team takes a hotspot down, saying why
-- 8. Who can call what
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Hotspots: one a row, on a listing's spin of the outside (place 'outside': its picture, and the picture's share across
--    and down at each picture it's followed to) or on its 360° photo of the inside (place 'inside': degrees round from the
--    photo's middle, and up). Anyone sees them on a listing they can see; only the functions write.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.lot_spin_spots (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots(id) on delete cascade,
  place text not null,
  kind text not null,
  label text not null,
  note text,
  photo_id uuid references public.lot_photos(id) on delete set null,
  video text,
  frame smallint,
  track jsonb,
  yaw numeric(4,1),
  pitch numeric(3,1),
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  constraint lot_spin_spots_place check (place in ('outside', 'inside')),
  constraint lot_spin_spots_kind check (kind in ('feature', 'damage')),
  constraint lot_spin_spots_label check (char_length(label) between 2 and 60),
  constraint lot_spin_spots_note check (note is null or char_length(note) between 1 and 300),
  -- a YouTube video's id, as a listing's video is kept (migration 124): the API reads the link and asks YouTube first
  constraint lot_spin_spots_video check (video is null or video ~ '^[A-Za-z0-9_-]{11}$'),
  constraint lot_spin_spots_where check (case place
    when 'outside' then frame is not null and frame >= 0 and jsonb_typeof(track) = 'array' and yaw is null and pitch is null
    else frame is null and track is null and yaw >= 0 and yaw < 360 and pitch between -85 and 85 end)
);
create index if not exists lot_spin_spots_lot on public.lot_spin_spots (lot_id, place);

alter table public.lot_spin_spots enable row level security;
drop policy if exists lot_spin_spots_read on public.lot_spin_spots;
create policy lot_spin_spots_read on public.lot_spin_spots for select using (exists (select 1 from public.lots l where l.id = lot_spin_spots.lot_id));
revoke all on public.lot_spin_spots from public, anon, authenticated;
grant select (id, lot_id, place, kind, label, note, photo_id, video, frame, track, yaw, pitch) on public.lot_spin_spots to anon, authenticated;
grant all on public.lot_spin_spots to service_role;

-- The limits, word for word with SPOT_LIMITS in src/lib/spinSpots.ts (tests/unit/spinspots.test.mjs): 12 a spin and 12 on
-- the inside, what it shows in 2 to 60 characters and more about it in 300, followed round on 5 pictures at most, each
-- within a quarter of the way round of where it's placed, and on the inside no more than 85 degrees up or down
create or replace function public.spot_limits() returns jsonb
language sql immutable as $$
  select '{"max": 12, "label_min": 2, "label_max": 60, "note_max": 300, "points": 5, "reach": 0.25, "pitch_max": 85}'::jsonb
$$;

-- A hotspot as the functions answer it
create or replace function public.spot_doc(s public.lot_spin_spots) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', s.id, 'place', s.place, 'kind', s.kind, 'label', s.label, 'note', s.note, 'photo_id', s.photo_id,
    'video', s.video, 'frame', s.frame, 'track', s.track, 'yaw', s.yaw::float8, 'pitch', s.pitch::float8, 'made_at', s.made_at)
$$;

-- An outside hotspot's places, as sent: each picture it's on, as how many pictures on from the one it's placed on (d,
-- that one 0), and its share across (x) and down (y), within a quarter of the way round either side. Kept in order.
create or replace function public.spot_track_clean(p_track jsonb, p_frames int) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_lim jsonb := spot_limits(); v_reach int := floor(p_frames * (spot_limits()->>'reach')::numeric);
  e jsonb; v jsonb := '[]'::jsonb; ds int[] := '{}'; v_d numeric; v_x numeric; v_y numeric;
begin
  if p_track is null or jsonb_typeof(p_track) <> 'array' or jsonb_array_length(p_track) < 1 then
    raise exception 'spin:tap the spin where the hotspot is';
  end if;
  if jsonb_array_length(p_track) > (v_lim->>'points')::int then
    raise exception 'spin:a hotspot follows the spin round on % pictures at most', v_lim->>'points';
  end if;
  for e in select x from jsonb_array_elements(p_track) x loop
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'d') is distinct from 'number' or jsonb_typeof(e->'x') is distinct from 'number'
       or jsonb_typeof(e->'y') is distinct from 'number' then
      raise exception 'spin:the hotspot''s place didn''t come through, so place it again';
    end if;
    v_d := (e->>'d')::numeric; v_x := (e->>'x')::numeric; v_y := (e->>'y')::numeric;
    if v_d <> trunc(v_d) or v_x < 0 or v_x > 1 or v_y < 0 or v_y > 1 or v_d::int = any (ds) then
      raise exception 'spin:the hotspot''s place didn''t come through, so place it again';
    end if;
    if abs(v_d) > v_reach then
      raise exception 'spin:a hotspot follows the spin a quarter of the way round either side of where it''s placed, so place it again';
    end if;
    ds := ds || v_d::int;
    v := v || jsonb_build_object('d', v_d::int, 'x', round(v_x, 4)::float8, 'y', round(v_y, 4)::float8);
  end loop;
  if not 0 = any (ds) then raise exception 'spin:tap the spin where the hotspot is'; end if;
  return (select jsonb_agg(x order by (x->>'d')::int) from jsonb_array_elements(v) x);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The dealer dashboard's side, as the member (the "spins" right, as for a spin: every role on the team)
-- ---------------------------------------------------------------------------------------------------------------------
-- Each change is in the team's activity (activityLine() in src/lib/teamWords.ts words them)
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks',
  'location_ask', 'location_cancel', 'location_answer', 'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision',
  'inside', 'inside_again', 'inside_remove', 'chat_settings', 'chat_block', 'chat_unblock', 'shop_connect', 'shop_disconnect', 'shop_settings',
  'spot', 'spot_remove', 'spin_blur', 'spin_blur_off', 'spin_blur_setting'));

-- A listing's hotspots to change: its spin's and its inside's (the API adds the pictures' addresses), and its photos to
-- choose one from. Its own open listing, not parts (spin_lot()).
create or replace function public.dealer_spin_spots(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); l lots%rowtype; sp lot_spins%rowtype; i lot_spin_insides%rowtype;
begin
  l := spin_lot(p_lot, (a->>'owner')::uuid);
  select * into sp from lot_spins where lot_id = p_lot;
  select * into i from lot_spin_insides where lot_id = p_lot;
  return jsonb_build_object('lot', l.id, 'title', l.title, 'limits', spot_limits(), 'can', store_spins((a->>'store')::bigint),
    'spin', case when sp.lot_id is null then null else jsonb_build_object('key', sp.key, 'blur_key', sp.blur_key, 'frames', sp.frames,
              'width', sp.width, 'height', sp.height, 'reverse', sp.reverse) end,
    'inside', case when i.lot_id is null then null else jsonb_build_object('key', i.key, 'heading', i.heading) end,
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.path, 'angle', p.angle) order by p.sort, p.id)
                          from lot_photos p where p.lot_id = p_lot), '[]'::jsonb),
    'spots', coalesce((select jsonb_agg(spot_doc(s) order by s.place desc, s.id) from lot_spin_spots s where s.lot_id = p_lot), '[]'::jsonb));
end $$;

-- Saving one (a new one, or one by its id): what it is and where, checked as the listing's own words are. Who can is
-- spin_ready()'s (migration 88): a dealer package with the store on show, the "spins" right, the business's own open
-- listing, not parts.
create or replace function public.spin_spot_save(p_lot bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := spin_ready(p_lot); v_store bigint := (r->>'store')::bigint; v_lim jsonb := spot_limits();
  v_place text; v_kind text; v_label text; v_note text; v_photo uuid; v_video text; v_frame int; v_track jsonb; v_yaw numeric; v_pitch numeric;
  sp lot_spins%rowtype; old lot_spin_spots%rowtype; s lot_spin_spots%rowtype;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'spin:the hotspot didn''t come through, so try again'; end if;
  perform pg_advisory_xact_lock(hashtext('spots:' || p_lot));
  if jsonb_typeof(p->'id') = 'number' then
    select * into old from lot_spin_spots where id = (p->>'id')::numeric and lot_id = p_lot for update;
    if not found then raise exception 'spin:we couldn''t find that hotspot on the listing'; end if;
  elsif coalesce(jsonb_typeof(p->'id'), 'null') <> 'null' then
    raise exception 'spin:we couldn''t find that hotspot on the listing';
  end if;
  v_place := case when jsonb_typeof(p->'place') = 'string' then p->>'place' end;
  if v_place is null or v_place not in ('outside', 'inside') then raise exception 'spin:say whether the hotspot is on the spin or the inside'; end if;
  if old.id is not null and old.place <> v_place then raise exception 'spin:a hotspot stays on the spin or the inside it was put on'; end if;
  v_kind := case when jsonb_typeof(p->'kind') = 'string' then p->>'kind' end;
  if v_kind is null or v_kind not in ('feature', 'damage') then raise exception 'spin:say whether it shows a feature, or wear or damage'; end if;
  v_label := nullif(btrim(regexp_replace(case when jsonb_typeof(p->'label') = 'string' then p->>'label' else '' end, '\s+', ' ', 'g')), '');
  if v_label is null or char_length(v_label) < (v_lim->>'label_min')::int then raise exception 'spin:say what the hotspot shows'; end if;
  if char_length(v_label) > (v_lim->>'label_max')::int then raise exception 'spin:keep what the hotspot shows to % characters', v_lim->>'label_max'; end if;
  v_note := nullif(btrim(regexp_replace(case when jsonb_typeof(p->'note') = 'string' then p->>'note' else '' end, '\s+', ' ', 'g')), '');
  if char_length(v_note) > (v_lim->>'note_max')::int then raise exception 'spin:keep more about it to % characters', v_lim->>'note_max'; end if;
  if has_contact_details(concat_ws(' ', v_label, v_note)) then
    raise exception 'spin:leave phone numbers, emails and websites out of a hotspot: buyers have your details on the listing';
  end if;
  -- every spin is a business's (a dealer package), so its buyers' rights stay whatever it writes (register section 65)
  if listing_text_excludes_rights(concat_ws(' ', v_label, v_note)) then raise exception 'spin:%', store_rights_words('a hotspot'); end if;
  if jsonb_typeof(p->'photo') = 'string' then
    begin
      v_photo := (p->>'photo')::uuid;
    exception when invalid_text_representation then
      v_photo := null;
    end;
    if v_photo is null or not exists (select 1 from lot_photos where id = v_photo and lot_id = p_lot) then
      raise exception 'spin:choose one of the listing''s own photos for the hotspot';
    end if;
  elsif coalesce(jsonb_typeof(p->'photo'), 'null') <> 'null' then
    raise exception 'spin:choose one of the listing''s own photos for the hotspot';
  end if;
  -- its video: a YouTube video's id (the API reads the link the business pasted, and asks YouTube it plays elsewhere)
  if jsonb_typeof(p->'video') = 'string' then
    v_video := nullif(btrim(p->>'video'), '');
  elsif coalesce(jsonb_typeof(p->'video'), 'null') <> 'null' then
    raise exception 'spin:that isn''t a YouTube video';
  end if;
  if v_video is not null and v_video !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'spin:that isn''t a YouTube video'; end if;
  if v_place = 'outside' then
    select * into sp from lot_spins where lot_id = p_lot;
    if not found then raise exception 'spin:that listing has no spin'; end if;
    if jsonb_typeof(p->'frame') is distinct from 'number' or (p->>'frame')::numeric <> trunc((p->>'frame')::numeric)
       or (p->>'frame')::numeric < 0 or (p->>'frame')::numeric >= sp.frames then
      raise exception 'spin:tap the spin where the hotspot is';
    end if;
    v_frame := (p->>'frame')::int;
    v_track := spot_track_clean(p->'track', sp.frames);
  else
    if not exists (select 1 from lot_spin_insides where lot_id = p_lot) then raise exception 'spin:that listing has no 360° photo of the inside'; end if;
    if jsonb_typeof(p->'yaw') is distinct from 'number' or jsonb_typeof(p->'pitch') is distinct from 'number' then
      raise exception 'spin:tap the inside where the hotspot is';
    end if;
    v_yaw := round(mod(mod((p->>'yaw')::numeric, 360) + 360, 360), 1);
    if v_yaw >= 360 then v_yaw := 0; end if;
    v_pitch := round((p->>'pitch')::numeric, 1);
    if abs(v_pitch) > (v_lim->>'pitch_max')::numeric then
      raise exception 'spin:a hotspot on the inside is no more than % degrees up or down', v_lim->>'pitch_max';
    end if;
  end if;
  if old.id is null and (select count(*) from lot_spin_spots where lot_id = p_lot and place = v_place) >= (v_lim->>'max')::int then
    raise exception 'spin:% has % hotspots at most', case v_place when 'outside' then 'a spin' else 'the inside' end, v_lim->>'max';
  end if;
  if old.id is null then
    insert into lot_spin_spots (lot_id, place, kind, label, note, photo_id, video, frame, track, yaw, pitch, made_by)
    values (p_lot, v_place, v_kind, v_label, v_note, v_photo, v_video, v_frame, v_track, v_yaw, v_pitch, auth.uid()) returning * into s;
  else
    update lot_spin_spots set kind = v_kind, label = v_label, note = v_note, photo_id = v_photo, video = v_video, frame = v_frame, track = v_track,
      yaw = v_yaw, pitch = v_pitch where id = old.id returning * into s;
  end if;
  perform store_activity_add(v_store, auth.uid(), 'spot', jsonb_build_object('lot', p_lot, 'title', r->>'title', 'label', v_label,
    'place', v_place, 'op', case when old.id is null then 'add' else 'change' end));
  return jsonb_build_object('ok', true, 'lot', p_lot, 'spot', spot_doc(s));
end $$;

-- Taking one off: the business's own listing, whatever it has now (a business without a package can still tidy up)
create or replace function public.spin_spot_remove(p_lot bigint, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  l lots%rowtype; s lot_spin_spots%rowtype;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from v_owner then raise exception 'spin:we couldn''t find that listing in your business''s listings'; end if;
  delete from lot_spin_spots where id = p_id and lot_id = p_lot returning * into s;
  if s.id is null then raise exception 'spin:we couldn''t find that hotspot on the listing'; end if;
  perform store_activity_add(v_store, auth.uid(), 'spot_remove', jsonb_build_object('lot', p_lot, 'title', l.title, 'label', s.label, 'place', s.place));
  return jsonb_build_object('ok', true, 'lot', p_lot, 'id', p_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A spin made again (new pictures) or taken off takes its hotspots (they were placed on its pictures), and so does a
--    360° photo of the inside taken again or off; turning either (the other way round, or where the inside starts) or
--    blurring a spin's background keeps them. A relist keeps them (relist_core(), with each hotspot's photo the relist's
--    copy of it).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_spins_spots_gone() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_place text := case tg_table_name when 'lot_spins' then 'outside' else 'inside' end;
begin
  if tg_op = 'DELETE' then
    delete from lot_spin_spots where lot_id = old.lot_id and place = v_place;
  elsif new.key is distinct from old.key then
    delete from lot_spin_spots where lot_id = old.lot_id and place = v_place;
  end if;
  return null;
end $$;
drop trigger if exists zz_lot_spins_spots on public.lot_spins;
create trigger zz_lot_spins_spots after update of key or delete on public.lot_spins for each row execute function public.lot_spins_spots_gone();
drop trigger if exists zz_lot_spin_insides_spots on public.lot_spin_insides;
create trigger zz_lot_spin_insides_spots after update of key or delete on public.lot_spin_insides for each row execute function public.lot_spins_spots_gone();

-- migration 136's relist_core(), with the hotspots copied too
create or replace function public.relist_core(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; cols text;
  skip text[] := array['id','status','current_bid','bid_count','leader_id','starts_at','ends_at','decision_by','winner_id','sold_price',
    'sold_via','created_at','updated_at','featured','notified_status','published_at','views','relisted_from','corrected_at','reserve_met',
    'verified','verified_at','ppsr_checked_at','ppsr_cert_no','sale_id','sale_order','live_state','extend_seconds','fees','tender_count',
    'estimate_low','estimate_high','not_offered','withdrawn_at','was_price','sale_ends_at','price_since','quantity_sold'];
begin
  select * into l from lots where id = p_lot;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status not in ('passed','cancelled') and not (l.method = 'buynow' and l.status = 'sold' and l.quantity_sold < l.quantity) then
    raise exception 'not_relistable:only a vehicle that didn''t sell, or whose sale was cancelled, can be relisted';
  end if;
  if exists (select 1 from lots where relisted_from = p_lot and status <> 'cancelled') then raise exception 'already_relisted:this vehicle has already been relisted'; end if;
  v_new := nextval('lot_number_seq');
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
   where attrelid = 'public.lots'::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attname <> all (skip);
  execute format('insert into public.lots (id, status, relisted_from, reserve_met, %1$s) select $1, ''draft'', $2, not has_reserve, %1$s from public.lots where id = $2', cols)
    using v_new, p_lot;
  -- what's left of a Buy Now only listing (migration 89)
  if l.method = 'buynow' then
    update lots set quantity = greatest(l.quantity - l.quantity_sold, 1) where id = v_new;
  end if;
  perform copy_lot_rows('lot_private', p_lot, v_new, array['seller_invite','leader_max','leader_max_at','estimate_basis','estimate_by','estimate_at','withdrawn_by','withdrawn_reason']);
  perform copy_lot_rows('lot_photos', p_lot, v_new, array['id','created_at']);
  perform copy_lot_rows('lot_flaws', p_lot, v_new, array['id']);
  perform copy_lot_rows('lot_videos', p_lot, v_new, array['id','created_at'], 'status = ''approved''');
  perform copy_lot_rows('seller_agreements', p_lot, v_new, array['id'], 'status = ''signed''');
  perform copy_lot_rows('lot_spins', p_lot, v_new, array[]::text[]);
  perform copy_lot_rows('lot_spin_insides', p_lot, v_new, array[]::text[]);
  insert into lot_spin_spots (lot_id, place, kind, label, note, photo_id, video, frame, track, yaw, pitch, made_by, made_at)
  select v_new, s.place, s.kind, s.label, s.note,
         (select np.id from lot_photos op join lot_photos np on np.lot_id = v_new and np.path = op.path where op.id = s.photo_id order by np.sort, np.id limit 1),
         s.video, s.frame, s.track, s.yaw, s.pitch, s.made_by, s.made_at
    from lot_spin_spots s where s.lot_id = p_lot order by s.id;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The blur: the blurred pictures, made on the dealer's device, kept beside the spin's own (spins/<blur_key>/00.jpg …,
--    the same number and size), and shown in their place while there are some. A relist shares them, as it shares the
--    spin's own; the pictures go only when no listing has them as either.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lot_spins add column if not exists blur_key uuid;
alter table public.lot_spins add column if not exists blurred_at timestamptz;
alter table public.lot_spins add column if not exists blurred_by uuid references public.profiles(id) on delete set null;
create index if not exists lot_spins_blur_key on public.lot_spins (blur_key) where blur_key is not null;
grant select (blur_key) on public.lot_spins to anon, authenticated;

-- whether the business's new spins are blurred (Trade Me's add-on blurs "all your exterior 360° Spins"); the business's
-- own, never on its store's page
alter table public.store_private add column if not exists spin_blur boolean not null default false;

-- migration 88's spin_gone(): pictures go only when no listing has them as its spin's own or as its blurred ones
create or replace function public.spin_gone(p_key uuid, p_frames int) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p_key is null or exists (select 1 from lot_spins where key = p_key or blur_key = p_key) then null
              else jsonb_build_object('key', p_key, 'frames', p_frames) end
$$;

-- migration 88's spin_save(): a spin made again starts unblurred, and its old blurred pictures are named to go too
create or replace function public.spin_save(p_lot bigint, p_key uuid, p_frames int, p_width int, p_height int, p_reverse boolean, p_source text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := spin_ready(p_lot); v_store bigint := (r->>'store')::bigint;
  old lot_spins%rowtype; v_lim jsonb := spin_limits();
begin
  if p_key is null then raise exception 'spin:the spin''s pictures didn''t come through, so try again'; end if;
  if p_frames is null or p_frames < (v_lim->>'min_frames')::int or p_frames > (v_lim->>'max_frames')::int then
    raise exception 'spin:a spin is % to % pictures', v_lim->>'min_frames', v_lim->>'max_frames';
  end if;
  if p_width is null or p_height is null or p_width < (v_lim->>'min_width')::int or p_width > (v_lim->>'max_width')::int
     or p_height < (v_lim->>'min_height')::int or p_height > (v_lim->>'max_height')::int then
    raise exception 'spin:the spin''s pictures are an odd size, so make it again';
  end if;
  if coalesce(p_source, '') not in ('video', 'photos') then raise exception 'spin:say whether the spin was made from a video or photos'; end if;
  if exists (select 1 from lot_spins where key = p_key or blur_key = p_key) then raise exception 'spin:that spin has been saved already'; end if;
  select * into old from lot_spins where lot_id = p_lot;
  insert into lot_spins (lot_id, key, frames, width, height, reverse, source, made_by, made_at)
  values (p_lot, p_key, p_frames, p_width, p_height, coalesce(p_reverse, false), p_source, auth.uid(), now())
  on conflict (lot_id) do update set key = excluded.key, frames = excluded.frames, width = excluded.width, height = excluded.height,
    reverse = excluded.reverse, source = excluded.source, made_by = excluded.made_by, made_at = excluded.made_at,
    blur_key = null, blurred_at = null, blurred_by = null;
  perform store_activity_add(v_store, auth.uid(), case when old.lot_id is null then 'spin' else 'spin_again' end,
    jsonb_build_object('lot', p_lot, 'title', r->>'title', 'frames', p_frames));
  return jsonb_build_object('ok', true, 'lot', p_lot,
    'spin', jsonb_build_object('key', p_key, 'frames', p_frames, 'width', p_width, 'height', p_height, 'reverse', coalesce(p_reverse, false), 'source', p_source),
    'gone', spin_gone(old.key, old.frames), 'blur_gone', spin_gone(old.blur_key, old.frames));
end $$;

-- migration 88's spin_remove(): its blurred pictures are named to go too
create or replace function public.spin_remove(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  l lots%rowtype; old lot_spins%rowtype;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from v_owner then raise exception 'spin:we couldn''t find that listing in your business''s listings'; end if;
  delete from lot_spins where lot_id = p_lot returning * into old;
  if old.lot_id is null then raise exception 'spin:that listing has no spin'; end if;
  perform store_activity_add(v_store, auth.uid(), 'spin_remove', jsonb_build_object('lot', p_lot, 'title', l.title));
  return jsonb_build_object('ok', true, 'lot', p_lot, 'gone', spin_gone(old.key, old.frames), 'blur_gone', spin_gone(old.blur_key, old.frames));
end $$;

-- The blurred pictures, as the member (the API has stored them as spins/<key>/00.jpg …): the same number and size as the
-- spin's own. Blurred again, the earlier blurred pictures are named to go.
create or replace function public.spin_blur_save(p_lot bigint, p_key uuid, p_frames int, p_width int, p_height int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := spin_ready(p_lot); v_store bigint := (r->>'store')::bigint; s lot_spins%rowtype;
begin
  if p_key is null then raise exception 'spin:the blurred pictures didn''t come through, so try again'; end if;
  select * into s from lot_spins where lot_id = p_lot for update;
  if not found then raise exception 'spin:that listing has no spin'; end if;
  if p_frames is distinct from s.frames::int or p_width is distinct from s.width or p_height is distinct from s.height then
    raise exception 'spin:the blurred pictures aren''t the spin''s, so blur it again';
  end if;
  if exists (select 1 from lot_spins where key = p_key or blur_key = p_key) then raise exception 'spin:those pictures have been saved already'; end if;
  update lot_spins set blur_key = p_key, blurred_at = now(), blurred_by = auth.uid() where lot_id = p_lot;
  perform store_activity_add(v_store, auth.uid(), 'spin_blur', jsonb_build_object('lot', p_lot, 'title', r->>'title'));
  return jsonb_build_object('ok', true, 'lot', p_lot, 'blur_key', p_key, 'gone', spin_gone(s.blur_key, s.frames));
end $$;

-- Taking the blur off: the spin's own pictures show again, and the blurred ones are named to go
create or replace function public.spin_blur_off(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  l lots%rowtype; s lot_spins%rowtype;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from v_owner then raise exception 'spin:we couldn''t find that listing in your business''s listings'; end if;
  select * into s from lot_spins where lot_id = p_lot for update;
  if not found then raise exception 'spin:that listing has no spin'; end if;
  if s.blur_key is null then raise exception 'spin:that spin''s background isn''t blurred'; end if;
  update lot_spins set blur_key = null, blurred_at = null, blurred_by = null where lot_id = p_lot;
  perform store_activity_add(v_store, auth.uid(), 'spin_blur_off', jsonb_build_object('lot', p_lot, 'title', l.title));
  return jsonb_build_object('ok', true, 'lot', p_lot, 'gone', spin_gone(s.blur_key, s.frames));
end $$;

-- Whether the business's new spins are blurred: its owner's or a manager's to set (the "settings" right)
create or replace function public.spin_blur_default(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v_store bigint := (a->>'store')::bigint;
begin
  if p_on is null then raise exception 'spin:say whether new spins are blurred'; end if;
  insert into store_private (store_id, spin_blur) values (v_store, p_on)
  on conflict (store_id) do update set spin_blur = excluded.spin_blur;
  perform store_activity_add(v_store, auth.uid(), 'spin_blur_setting', jsonb_build_object('on', p_on));
  return jsonb_build_object('ok', true, 'on', p_on);
end $$;

-- migration 88's spins_prune(): the blurred pictures go with the spin's own once no listing has either
create or replace function public.spins_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_days int := (spin_limits()->>'keep_days')::int;
begin
  with gone as (
    delete from lot_spins sp using lots l
     where l.id = sp.lot_id and l.status not in ('draft', 'scheduled', 'live', 'offers', 'referred')
       and coalesce(l.ends_at, l.updated_at, l.created_at) < now() - make_interval(days => v_days)
    returning sp.key, sp.blur_key, sp.frames)
  select coalesce(jsonb_agg(distinct x), '[]'::jsonb) into v from (
    select jsonb_build_object('key', key, 'frames', frames) x from gone
    union all
    select jsonb_build_object('key', blur_key, 'frames', frames) from gone where blur_key is not null) q;
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v from jsonb_array_elements(v) e
   where not exists (select 1 from lot_spins o where o.key = (e->>'key')::uuid or o.blur_key = (e->>'key')::uuid);
  return jsonb_build_object('gone', v);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. migration 136's dealer_spins(), with the business's blur setting, whether each spin is blurred, and each listing's
--    hotspots counted
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_spins() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  s stores%rowtype; p store_private%rowtype;
begin
  select * into s from stores where id = v_store;
  select * into p from store_private where store_id = v_store;
  return jsonb_build_object(
    'store', s.name, 'plan', coalesce(p.plan, 'store'), 'live', store_live(s), 'role', a->>'role', 'can', store_spins(v_store),
    'limits', spin_limits(), 'inside_limits', inside_limits(), 'spot_limits', spot_limits(),
    'blur', jsonb_build_object('on', coalesce(p.spin_blur, false), 'set', coalesce((a->'rights') ? 'settings', false)),
    'listings', (select coalesce(jsonb_agg(x order by x->>'status' = 'draft', x->>'title', (x->>'id')::bigint), '[]'::jsonb) from (
      select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'category', l.category, 'stock_ref', l.stock_ref,
          'cover_path', l.cover_path,
          'spin', (select jsonb_build_object('key', sp.key, 'frames', sp.frames, 'width', sp.width, 'height', sp.height, 'reverse', sp.reverse,
                      'source', sp.source, 'made_at', sp.made_at, 'blur_key', sp.blur_key, 'blurred_at', sp.blurred_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = sp.made_by))
                     from lot_spins sp where sp.lot_id = l.id),
          'inside', (select jsonb_build_object('key', i.key, 'width', i.width, 'height', i.height, 'heading', i.heading, 'made_at', i.made_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = i.made_by))
                     from lot_spin_insides i where i.lot_id = l.id),
          'spots', jsonb_build_object(
            'outside', (select count(*) from lot_spin_spots t where t.lot_id = l.id and t.place = 'outside'),
            'inside', (select count(*) from lot_spin_spots t where t.lot_id = l.id and t.place = 'inside'))) x
        from lots l where l.seller_id = v_owner and l.status in ('draft', 'scheduled', 'live') and not (l.category = any (parts_categories()))
       order by l.id desc limit 500) q));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The automatic checks (migration 98) read a listing's hotspots with the rest of it (they're the business's own words
--    on it): migration 98's screen_listing_doc(), with a line of them before its description, and a listing checked again
--    when one changes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.screen_listing_doc(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_text text;
begin
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  v_text := concat_ws(E'\n',
    'Category: ' || screen_category_name(l.category) || coalesce(' (' || screen_text(l.kind, 40) || ')', ''),
    'Seller: ' || case when l.seller_type = 'business' then 'a business' else 'a private seller' end,
    'Title: ' || screen_text(l.title, 200),
    'Subtitle: ' || screen_text(l.subtitle, 200),
    'Make and model: ' || nullif(trim(concat_ws(' ', screen_text(l.make, 60), screen_text(l.model, 60), screen_text(l.variant, 60),
                                                case when l.year is not null then '(' || l.year || ')' end)), ''),
    'Condition: ' || screen_text(l.condition, 40),
    'How it''s sold: ' || case l.method
        when 'classified' then 'an asking price of $' || screen_money(l.asking_price) || case when l.near_offer then ', or near offer' else '' end
        when 'buynow' then 'Buy Now only, $' || screen_money(l.buy_now_price) || ' each, ' || coalesce(l.quantity, 1) || ' available'
        else 'an auction starting at $' || screen_money(l.start_price) || coalesce(', or Buy Now for $' || screen_money(l.buy_now_price), '') end,
    'Ways to pay: ' || nullif(concat_ws('; ', nullif(array_to_string(l.pay_methods, ', '), ''), screen_text(l.pay_note, 200)), ''),
    'Shipping: ' || nullif((select string_agg(coalesce(screen_text(s->>'label', 80), 'Shipping')
                                              || coalesce(' ($' || screen_money(case when jsonb_typeof(s->'cost') = 'number' then (s->>'cost')::numeric end) || ')', ''), '; ')
                              from jsonb_array_elements(case when jsonb_typeof(l.shipping) = 'array' then l.shipping else '[]'::jsonb end) s
                             where jsonb_typeof(s) = 'object'), ''),
    'Hotspots on its 360° spin: ' || nullif((select string_agg(case h.kind when 'damage' then 'wear or damage' else 'feature' end || ', '
                                              || screen_text(h.label, 80) || coalesce(': ' || screen_text(h.note, 300), ''), '; ' order by h.place desc, h.id)
                                         from lot_spin_spots h where h.lot_id = p_lot), ''),
    'Description:' || E'\n' || coalesce(screen_text(l.take, 8000), '(none)'));
  return jsonb_build_object(
    'text', v_text,
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.path) order by p.sort, p.id)
                          from lot_photos p where p.lot_id = p_lot and p.path !~ '^(https?:|/)'), '[]'::jsonb),
    'print', md5(v_text || '|' || coalesce((select string_agg(p.path, ',' order by p.path) from lot_photos p
                                             where p.lot_id = p_lot and p.path !~ '^(https?:|/)'), '')));
end $$;

create or replace function public.screen_spots_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform screen_listing_queue(coalesce(new.lot_id, old.lot_id));
  exception when others then
    raise warning 'screen_spots_changed: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists zz_lot_spin_spots_screen on public.lot_spin_spots;
create trigger zz_lot_spin_spots_screen after insert or delete or update on public.lot_spin_spots
  for each row execute function public.screen_spots_changed();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Our team takes a hotspot down (from the listing's staff page), saying why: 5 to 500 characters, and its business is
--    told, as a listing's video is (migration 124)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_spin_spot_off(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s lot_spin_spots%rowtype; l lots%rowtype; v_why text := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g'));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) < 5 or char_length(v_why) > 500 then raise exception 'reason_needed'; end if;
  delete from lot_spin_spots where id = p_id returning * into s;
  if s.id is null then raise exception 'spin:we couldn''t find that hotspot'; end if;
  select * into l from lots where id = s.lot_id;
  if l.seller_id is not null then
    perform queue_notice(l.seller_id, 'seller', 'We''ve taken a hotspot off your 360° spin',
      'We''ve taken the hotspot "' || s.label || '" off the 360° spin of your listing' || coalesce(' "' || l.title || '"', '') || ': '
        || rtrim(v_why, '.!? ') || '. Its other hotspots are as they were. A hotspot shows only what''s there, in your own words, without contact details.',
      '/dealer/spins', 'spot-off:' || p_id);
  end if;
  return jsonb_build_object('ok', true, 'lot', s.lot_id, 'id', p_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
grant execute on function public.spot_limits() to anon, authenticated, service_role;
revoke all on function public.spot_doc(public.lot_spin_spots) from public, anon, authenticated;
grant execute on function public.spot_doc(public.lot_spin_spots) to service_role;
revoke all on function public.spot_track_clean(jsonb, int) from public, anon, authenticated;
grant execute on function public.spot_track_clean(jsonb, int) to service_role;
revoke all on function public.dealer_spin_spots(bigint) from public, anon;
grant execute on function public.dealer_spin_spots(bigint) to authenticated, service_role;
revoke all on function public.spin_spot_save(bigint, jsonb) from public, anon;
grant execute on function public.spin_spot_save(bigint, jsonb) to authenticated, service_role;
revoke all on function public.spin_spot_remove(bigint, bigint) from public, anon;
grant execute on function public.spin_spot_remove(bigint, bigint) to authenticated, service_role;
revoke all on function public.lot_spins_spots_gone() from public, anon, authenticated;
revoke all on function public.relist_core(bigint) from public, anon, authenticated;
grant execute on function public.relist_core(bigint) to service_role;
revoke all on function public.spin_gone(uuid, int) from public, anon, authenticated;
grant execute on function public.spin_gone(uuid, int) to service_role;
revoke all on function public.spin_save(bigint, uuid, int, int, int, boolean, text) from public, anon;
grant execute on function public.spin_save(bigint, uuid, int, int, int, boolean, text) to authenticated, service_role;
revoke all on function public.spin_remove(bigint) from public, anon;
grant execute on function public.spin_remove(bigint) to authenticated, service_role;
revoke all on function public.spin_blur_save(bigint, uuid, int, int, int) from public, anon;
grant execute on function public.spin_blur_save(bigint, uuid, int, int, int) to authenticated, service_role;
revoke all on function public.spin_blur_off(bigint) from public, anon;
grant execute on function public.spin_blur_off(bigint) to authenticated, service_role;
revoke all on function public.spin_blur_default(boolean) from public, anon;
grant execute on function public.spin_blur_default(boolean) to authenticated, service_role;
revoke all on function public.spins_prune() from public, anon, authenticated;
grant execute on function public.spins_prune() to service_role;
revoke all on function public.dealer_spins() from public, anon;
grant execute on function public.dealer_spins() to authenticated, service_role;
revoke all on function public.screen_listing_doc(bigint) from public, anon, authenticated;
grant execute on function public.screen_listing_doc(bigint) to service_role;
revoke all on function public.screen_spots_changed() from public, anon, authenticated;
revoke all on function public.admin_spin_spot_off(bigint, text) from public, anon;
grant execute on function public.admin_spin_spot_off(bigint, text) to authenticated, service_role;
