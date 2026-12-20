-- =====================================================================================================================
-- Migration 88: 360° spins (register section 42; docs/ecosystem-plan.md, stage 2)
--
-- Rory (21 December 2026, "Next" after personal and business memberships). This copies Trade Me Motors' Dealer 360°
-- (its dealership products: "Take interior and exterior 360° spins of your vehicles to put buyers in the driver's
-- seat", and its guide): a dealer walks around a vehicle with their phone, and the spin shows in second place in the
-- listing's photos ("pushing the second photo to third"), without counting toward its photos, with a 360° tag on the
-- listing. One spin a listing. Ours is the exterior spin, from a walk-around video or photos taken around it:
--  - made on our website (on the phone in the dealer's hand, or a computer), where the video is turned into still
--    pictures on the device: only those pictures are sent to us, never the video or its sound;
--  - a spin is 12 to 72 pictures of the same size, kept with the listing's photos (lot-photos/spins/<key>/00.jpg …),
--    each stripped of everything but the picture by the API, as photos are;
--  - by a business with a dealer package and its store on show (Trade Me's is an add-on to a dealer package; it doesn't
--    publish the price, so ours is included for now), and anyone on its team (Trade Me's roles with the Dealer 360° app
--    are Administrator, Decision Maker, Stock Manager and Sales: a new right, "spins", for every role);
--  - shown while the business's store is on show (Trade Me: what's there stays on the listings after a downgrade, until
--    the end of its billing cycle; ours stays on the listing it was made for, and its relist, while the store is on show);
--  - kept with the listing, and tidied away 90 days after it ends (Trade Me: stored "until your listing expires").
-- Not copied yet: interior spins (Trade Me's need a Ricoh 360° camera), hotspots, a video, the background blur.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The team's new right: every role takes spins, as each of Trade Me's roles with the Dealer 360° app does
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_rights(p_role text) returns text[]
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then array['reports', 'leads', 'stock', 'spins', 'settings', 'team', 'store']
    when 'manager' then array['reports', 'leads', 'stock', 'spins', 'settings', 'team']
    when 'sales' then array['reports', 'leads', 'spins']
    when 'stock' then array['reports', 'stock', 'spins']
    else array[]::text[] end
$$;

create or replace function public.dealer_role_can(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then 'everything, with the store page, the package and paying for it'
    when 'manager' then 'everything on the dealer dashboard: the inbox, watchlist offers, stock uploads, 360° spins, the enquiry forms and the team'
    when 'sales' then 'the dashboard and reports, the inbox (the emails and questions buyers send), watchlist offers and 360° spins'
    when 'stock' then 'the dashboard and reports, stock uploads and 360° spins'
    else '' end
$$;

create or replace function public.dealer_need(p_right text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_access();
begin
  if not (a->'rights') ? p_right then
    raise exception 'dealer_right:%', case p_right
      when 'leads' then 'your role on this business''s team doesn''t include the inbox. Ask its owner or a manager'
      when 'stock' then 'your role on this business''s team doesn''t include stock uploads. Ask its owner or a manager'
      when 'spins' then 'your role on this business''s team doesn''t include 360° spins. Ask its owner or a manager'
      when 'settings' then 'only the business''s owner or a manager can change its settings'
      when 'team' then 'only the business''s owner or a manager can change its team'
      else 'only the business''s owner can do that' end;
  end if;
  return a;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The spins: one a listing. Its pictures are spins/<key>/00.jpg to spins/<key>/<frames - 1>.jpg in the listing
--    photos' folder, so a relist keeps the same pictures (the same key) and they go only when no listing has them
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.lot_spins (
  lot_id bigint primary key references public.lots(id) on delete cascade,
  key uuid not null,
  frames smallint not null,
  width int not null,
  height int not null,
  reverse boolean not null default false,
  source text not null,
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  constraint lot_spins_frames check (frames between 12 and 72),
  constraint lot_spins_size check (width between 320 and 2400 and height between 240 and 2400),
  constraint lot_spins_source check (source in ('video', 'photos'))
);
create index if not exists lot_spins_key on public.lot_spins (key);

-- Anyone can see a spin on a listing they can see (the listings' own rules decide), but not who on the team made it or
-- how: those are the business's (dealer_spins()). Only the functions below write.
alter table public.lot_spins enable row level security;
drop policy if exists lot_spins_read on public.lot_spins;
create policy lot_spins_read on public.lot_spins for select using (exists (select 1 from public.lots l where l.id = lot_spins.lot_id));
revoke all on public.lot_spins from public, anon, authenticated;
grant select (lot_id, key, frames, width, height, reverse, made_at) on public.lot_spins to anon, authenticated;
grant all on public.lot_spins to service_role;

-- Each change is in the team's activity (activityLine() in src/lib/teamWords.ts words them)
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove'));

-- The limits, word for word with SPIN_LIMITS in src/lib/spins.ts (tests/unit/spins.test.mjs)
create or replace function public.spin_limits() returns jsonb
language sql immutable as $$
  select jsonb_build_object('min_frames', 12, 'max_frames', 72, 'min_width', 320, 'max_width', 2400, 'min_height', 240, 'max_height', 2400, 'keep_days', 90)
$$;

-- Whether a business can make spins: a dealer package, and its store on show
create or replace function public.store_spins(p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select store_live(s) and coalesce(p.plan, 'store') = any (dealer_tiers())
                     from stores s left join store_private p on p.store_id = s.id where s.id = p_store), false)
$$;

-- Whether a listing shows its spin (and its card the 360° tag): it has one and its seller's store is on show. Read with
-- the caller's rights, as lot_subtitle() is: a listing or store they can't see shows nothing.
create or replace function public.lot_spin_shown(p_lot bigint, p_seller uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from lot_spins s where s.lot_id = p_lot)
     and exists (select 1 from stores st where st.owner_id = p_seller and store_live(st))
$$;

-- The business's listing a spin goes on (in words when it can't): its own, open (a draft, scheduled or live), not parts
create or replace function public.spin_lot(p_lot bigint, p_owner uuid) returns public.lots
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from p_owner then raise exception 'spin:we couldn''t find that listing in your business''s listings'; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'spin:that listing has ended, so it can''t have a new spin'; end if;
  if l.category = any (parts_categories()) then raise exception 'spin:parts listings don''t have 360° spins'; end if;
  return l;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The dealer dashboard's page: the business's open listings, each with its spin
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
    'limits', spin_limits(),
    'listings', (select coalesce(jsonb_agg(x order by x->>'status' = 'draft', x->>'title', (x->>'id')::bigint), '[]'::jsonb) from (
      select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'category', l.category, 'stock_ref', l.stock_ref,
          'cover_path', l.cover_path,
          'spin', (select jsonb_build_object('key', sp.key, 'frames', sp.frames, 'width', sp.width, 'height', sp.height, 'reverse', sp.reverse,
                      'source', sp.source, 'made_at', sp.made_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = sp.made_by))
                     from lot_spins sp where sp.lot_id = l.id)) x
        from lots l where l.seller_id = v_owner and l.status in ('draft', 'scheduled', 'live') and not (l.category = any (parts_categories()))
       order by l.id desc limit 500) q));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Saving a spin, as the member (the API has stored its pictures as spins/<key>/00.jpg …), and taking one off. Each
--    answer says which pictures no listing has any more (gone), for the API to remove from storage.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.spin_gone(p_key uuid, p_frames int) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p_key is null or exists (select 1 from lot_spins where key = p_key) then null
              else jsonb_build_object('key', p_key, 'frames', p_frames) end
$$;

-- Whether the member can make a spin of this listing (asked by the API before it keeps any picture, and again by
-- spin_save()): on the business's team with the right, a dealer package with its store on show, and the listing
create or replace function public.spin_ready(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; l lots%rowtype;
begin
  if not store_spins(v_store) then
    raise exception 'spin:360° spins come with a dealer package, while your store is on show';
  end if;
  l := spin_lot(p_lot, (a->>'owner')::uuid);
  return jsonb_build_object('store', v_store, 'owner', a->>'owner', 'lot', l.id, 'title', l.title);
end $$;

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
  if exists (select 1 from lot_spins where key = p_key) then raise exception 'spin:that spin has been saved already'; end if;
  select * into old from lot_spins where lot_id = p_lot;
  insert into lot_spins (lot_id, key, frames, width, height, reverse, source, made_by, made_at)
  values (p_lot, p_key, p_frames, p_width, p_height, coalesce(p_reverse, false), p_source, auth.uid(), now())
  on conflict (lot_id) do update set key = excluded.key, frames = excluded.frames, width = excluded.width, height = excluded.height,
    reverse = excluded.reverse, source = excluded.source, made_by = excluded.made_by, made_at = excluded.made_at;
  perform store_activity_add(v_store, auth.uid(), case when old.lot_id is null then 'spin' else 'spin_again' end,
    jsonb_build_object('lot', p_lot, 'title', r->>'title', 'frames', p_frames));
  return jsonb_build_object('ok', true, 'lot', p_lot,
    'spin', jsonb_build_object('key', p_key, 'frames', p_frames, 'width', p_width, 'height', p_height, 'reverse', coalesce(p_reverse, false), 'source', p_source),
    'gone', spin_gone(old.key, old.frames));
end $$;

-- Turning it the other way round, without making it again
create or replace function public.spin_turn(p_lot bigint, p_reverse boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_owner uuid := (a->>'owner')::uuid; n int;
begin
  update lot_spins sp set reverse = coalesce(p_reverse, false) from lots l
   where sp.lot_id = p_lot and l.id = sp.lot_id and l.seller_id = v_owner;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'spin:that listing has no spin'; end if;
  return jsonb_build_object('ok', true, 'lot', p_lot, 'reverse', coalesce(p_reverse, false));
end $$;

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
  return jsonb_build_object('ok', true, 'lot', p_lot, 'gone', spin_gone(old.key, old.frames));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. A relist keeps its spin (the same vehicle: an asking price's free renewal is a relist)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.relist_core(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; cols text;
  skip text[] := array['id','status','current_bid','bid_count','leader_id','starts_at','ends_at','decision_by','winner_id','sold_price',
    'sold_via','created_at','updated_at','featured','notified_status','published_at','views','relisted_from','corrected_at','reserve_met',
    'verified','verified_at','ppsr_checked_at','ppsr_cert_no','sale_id','sale_order','live_state','extend_seconds','fees','tender_count',
    'estimate_low','estimate_high','not_offered','withdrawn_at','was_price','sale_ends_at','price_since'];
begin
  select * into l from lots where id = p_lot;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status not in ('passed','cancelled') then raise exception 'not_relistable:only a vehicle that didn''t sell, or whose sale was cancelled, can be relisted'; end if;
  if exists (select 1 from lots where relisted_from = p_lot and status <> 'cancelled') then raise exception 'already_relisted:this vehicle has already been relisted'; end if;
  v_new := nextval('lot_number_seq');
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
   where attrelid = 'public.lots'::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attname <> all (skip);
  execute format('insert into public.lots (id, status, relisted_from, reserve_met, %1$s) select $1, ''draft'', $2, not has_reserve, %1$s from public.lots where id = $2', cols)
    using v_new, p_lot;
  perform copy_lot_rows('lot_private', p_lot, v_new, array['seller_invite','leader_max','leader_max_at','estimate_basis','estimate_by','estimate_at','withdrawn_by','withdrawn_reason']);
  perform copy_lot_rows('lot_photos', p_lot, v_new, array['id','created_at']);
  perform copy_lot_rows('lot_flaws', p_lot, v_new, array['id']);
  perform copy_lot_rows('lot_videos', p_lot, v_new, array['id','created_at'], 'status = ''approved''');
  perform copy_lot_rows('seller_agreements', p_lot, v_new, array['id'], 'status = ''signed''');
  perform copy_lot_rows('lot_spins', p_lot, v_new, array[]::text[]);
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Tidying away: 90 days after a listing ends (sold, didn't sell or taken down), its spin goes; the pictures go when no
--    listing has them any more (the API removes them from storage). The API's clock, once a day.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.spins_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_days int := (spin_limits()->>'keep_days')::int;
begin
  with gone as (
    delete from lot_spins sp using lots l
     where l.id = sp.lot_id and l.status not in ('draft', 'scheduled', 'live', 'offers', 'referred')
       and coalesce(l.ends_at, l.updated_at, l.created_at) < now() - make_interval(days => v_days)
    returning sp.key, sp.frames)
  select coalesce(jsonb_agg(distinct jsonb_build_object('key', key, 'frames', frames)), '[]'::jsonb) into v from gone;
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v from jsonb_array_elements(v) e
   where not exists (select 1 from lot_spins o where o.key = (e->>'key')::uuid);
  return jsonb_build_object('gone', v);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.dealer_rights(text) from public, anon;
grant execute on function public.dealer_rights(text) to authenticated, service_role;
revoke all on function public.dealer_role_can(text) from public, anon;
grant execute on function public.dealer_role_can(text) to authenticated, service_role;
grant execute on function public.spin_limits() to anon, authenticated, service_role;
grant execute on function public.lot_spin_shown(bigint, uuid) to anon, authenticated, service_role;
revoke all on function public.dealer_need(text) from public, anon;
grant execute on function public.dealer_need(text) to authenticated, service_role;
revoke all on function public.store_spins(bigint) from public, anon, authenticated;
grant execute on function public.store_spins(bigint) to service_role;
revoke all on function public.spin_lot(bigint, uuid) from public, anon, authenticated;
grant execute on function public.spin_lot(bigint, uuid) to service_role;
revoke all on function public.spin_gone(uuid, int) from public, anon, authenticated;
grant execute on function public.spin_gone(uuid, int) to service_role;
revoke all on function public.dealer_spins() from public, anon;
grant execute on function public.dealer_spins() to authenticated, service_role;
revoke all on function public.spin_ready(bigint) from public, anon;
grant execute on function public.spin_ready(bigint) to authenticated, service_role;
revoke all on function public.spin_save(bigint, uuid, int, int, int, boolean, text) from public, anon;
grant execute on function public.spin_save(bigint, uuid, int, int, int, boolean, text) to authenticated, service_role;
revoke all on function public.spin_turn(bigint, boolean) from public, anon;
grant execute on function public.spin_turn(bigint, boolean) to authenticated, service_role;
revoke all on function public.spin_remove(bigint) from public, anon;
grant execute on function public.spin_remove(bigint) to authenticated, service_role;
revoke all on function public.relist_core(bigint) from public, anon, authenticated;
grant execute on function public.relist_core(bigint) to service_role;
revoke all on function public.spins_prune() from public, anon, authenticated;
grant execute on function public.spins_prune() to service_role;
