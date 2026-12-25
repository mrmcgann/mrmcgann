-- =====================================================================================================================
-- Migration 136: 360° spins of the inside (register section 85; docs/ecosystem-plan.md, stage 6)
--
-- Rory (25 December 2026, "Okay next please" after listings you might like by email). This copies the interior spin of
-- Trade Me Motors' Dealer 360° (its dealership products: "Take interior and exterior 360° spins"; its guide): one
-- interior and one exterior spin per vehicle, the interior from a 360° camera (Trade Me's needs a supported Ricoh camera
-- on a flexible tripod), shown with the exterior spin, which goes second in the listing's photos without counting
-- toward them. An interior can be taken without an exterior, but it shows on the listing only once there's an exterior
-- spin. Ours, the same way:
--  - one 360° photo of the inside a listing, from any 360° camera (the photo its own app saves, twice as wide as it is
--    tall), drawn afresh on the device at 4,096 by 2,048 pixels and at half that (for phones that can't take the
--    larger), so only the picture is sent to us, never the camera's own file or where it was taken; the API strips each
--    again, as photos are, and keeps them at lot-photos/insides/<key>/large.jpg and small.jpg;
--  - where the view starts facing (heading: 0 to 359 degrees round from the photo's middle), set by the business;
--  - by the businesses and teams that make spins (a dealer package with its store on show, the "spins" right), on the
--    listings that can have a spin (their own drafts, scheduled and live listings, never parts);
--  - shown inside the listing's 360° spin (Outside and Inside, in the same place in its photos), so only while the
--    listing shows a spin of the outside; kept with the listing and its relist, and tidied away 90 days after it ends.
-- Not copied yet: hotspots, an inside of each room (Trade Me suggests videos as hotspots for those), and spins through
-- stock files and dealer software.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The inside: one a listing, beside its spin (lot_spins). Its pictures are insides/<key>/large.jpg and small.jpg in
--    the listing photos' folder, so a relist keeps the same pictures (the same key), gone only when no listing has them
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.lot_spin_insides (
  lot_id bigint primary key references public.lots(id) on delete cascade,
  key uuid not null,
  width int not null,
  height int not null,
  heading smallint not null default 0,
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  constraint lot_spin_insides_size check (width between 2048 and 8192 and width = height * 2),
  constraint lot_spin_insides_heading check (heading between 0 and 359)
);
create index if not exists lot_spin_insides_key on public.lot_spin_insides (key);

-- Anyone can see the inside of a listing they can see (the listings' own rules decide, as a spin's), but not who on the
-- team took it: that's the business's (dealer_spins()). Only the functions below write.
alter table public.lot_spin_insides enable row level security;
drop policy if exists lot_spin_insides_read on public.lot_spin_insides;
create policy lot_spin_insides_read on public.lot_spin_insides for select using (exists (select 1 from public.lots l where l.id = lot_spin_insides.lot_id));
revoke all on public.lot_spin_insides from public, anon, authenticated;
grant select (lot_id, key, width, height, heading, made_at) on public.lot_spin_insides to anon, authenticated;
grant all on public.lot_spin_insides to service_role;

-- Each change is in the team's activity (activityLine() in src/lib/teamWords.ts words them)
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks',
  'location_ask', 'location_cancel', 'location_answer', 'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision',
  'inside', 'inside_again', 'inside_remove'));

-- The sizes, word for word with INSIDE_LIMITS in src/lib/insides.ts (tests/unit/insides.test.mjs)
create or replace function public.inside_limits() returns jsonb
language sql immutable as $$
  select jsonb_build_object('width', 4096, 'height', 2048, 'small_width', 2048, 'small_height', 1024, 'keep_days', 90)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The dealer dashboard's 360° spins page: the business's open listings, each with its spin and its inside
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
    'limits', spin_limits(), 'inside_limits', inside_limits(),
    'listings', (select coalesce(jsonb_agg(x order by x->>'status' = 'draft', x->>'title', (x->>'id')::bigint), '[]'::jsonb) from (
      select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'category', l.category, 'stock_ref', l.stock_ref,
          'cover_path', l.cover_path,
          'spin', (select jsonb_build_object('key', sp.key, 'frames', sp.frames, 'width', sp.width, 'height', sp.height, 'reverse', sp.reverse,
                      'source', sp.source, 'made_at', sp.made_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = sp.made_by))
                     from lot_spins sp where sp.lot_id = l.id),
          'inside', (select jsonb_build_object('key', i.key, 'width', i.width, 'height', i.height, 'heading', i.heading, 'made_at', i.made_at,
                      'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = i.made_by))
                     from lot_spin_insides i where i.lot_id = l.id)) x
        from lots l where l.seller_id = v_owner and l.status in ('draft', 'scheduled', 'live') and not (l.category = any (parts_categories()))
       order by l.id desc limit 500) q));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Saving the inside, as the member (the API has stored its pictures as insides/<key>/large.jpg and small.jpg), where
--    it starts facing, and taking it off. Who can is spin_ready()'s (migration 88): a dealer package with the store on
--    show, the "spins" right, the business's own open listing, not parts. Each answer says which pictures no listing
--    has any more (gone), for the API to remove from storage.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.inside_gone(p_key uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p_key is null or exists (select 1 from lot_spin_insides where key = p_key) then null
              else jsonb_build_object('key', p_key) end
$$;

create or replace function public.inside_save(p_lot bigint, p_key uuid, p_width int, p_height int, p_heading int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := spin_ready(p_lot); v_store bigint := (r->>'store')::bigint;
  old lot_spin_insides%rowtype; v_lim jsonb := inside_limits();
begin
  if p_key is null then raise exception 'spin:the photo of the inside didn''t come through, so try again'; end if;
  if p_width is distinct from (v_lim->>'width')::int or p_height is distinct from (v_lim->>'height')::int then
    raise exception 'spin:the photo of the inside is an odd size, so add it again';
  end if;
  if p_heading is null or p_heading < 0 or p_heading > 359 then raise exception 'spin:say which way the inside starts facing (0 to 359 degrees round)'; end if;
  if exists (select 1 from lot_spin_insides where key = p_key) then raise exception 'spin:that photo of the inside has been saved already'; end if;
  select * into old from lot_spin_insides where lot_id = p_lot;
  insert into lot_spin_insides (lot_id, key, width, height, heading, made_by, made_at)
  values (p_lot, p_key, p_width, p_height, p_heading, auth.uid(), now())
  on conflict (lot_id) do update set key = excluded.key, width = excluded.width, height = excluded.height, heading = excluded.heading,
    made_by = excluded.made_by, made_at = excluded.made_at;
  perform store_activity_add(v_store, auth.uid(), case when old.lot_id is null then 'inside' else 'inside_again' end,
    jsonb_build_object('lot', p_lot, 'title', r->>'title'));
  return jsonb_build_object('ok', true, 'lot', p_lot,
    'inside', jsonb_build_object('key', p_key, 'width', p_width, 'height', p_height, 'heading', p_heading),
    'gone', inside_gone(old.key));
end $$;

-- Where it starts facing, without taking it again
create or replace function public.inside_turn(p_lot bigint, p_heading int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_owner uuid := (a->>'owner')::uuid; n int;
begin
  if p_heading is null or p_heading < 0 or p_heading > 359 then raise exception 'spin:say which way the inside starts facing (0 to 359 degrees round)'; end if;
  update lot_spin_insides i set heading = p_heading from lots l
   where i.lot_id = p_lot and l.id = i.lot_id and l.seller_id = v_owner;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'spin:that listing has no 360° photo of the inside'; end if;
  return jsonb_build_object('ok', true, 'lot', p_lot, 'heading', p_heading);
end $$;

create or replace function public.inside_remove(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('spins'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  l lots%rowtype; old lot_spin_insides%rowtype;
begin
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from v_owner then raise exception 'spin:we couldn''t find that listing in your business''s listings'; end if;
  delete from lot_spin_insides where lot_id = p_lot returning * into old;
  if old.lot_id is null then raise exception 'spin:that listing has no 360° photo of the inside'; end if;
  perform store_activity_add(v_store, auth.uid(), 'inside_remove', jsonb_build_object('lot', p_lot, 'title', l.title));
  return jsonb_build_object('ok', true, 'lot', p_lot, 'gone', inside_gone(old.key));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A relist keeps its inside, as it keeps its spin (migration 89's relist_core(), with the inside copied too)
-- ---------------------------------------------------------------------------------------------------------------------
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
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Tidying away, as spins_prune() does: 90 days after a listing ends (sold, didn't sell or taken down), its inside goes;
--    the pictures go when no listing has them any more (the API removes them from storage). The API's clock, once a day.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.insides_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_days int := (inside_limits()->>'keep_days')::int;
begin
  with gone as (
    delete from lot_spin_insides i using lots l
     where l.id = i.lot_id and l.status not in ('draft', 'scheduled', 'live', 'offers', 'referred')
       and coalesce(l.ends_at, l.updated_at, l.created_at) < now() - make_interval(days => v_days)
    returning i.key)
  select coalesce(jsonb_agg(distinct jsonb_build_object('key', key)), '[]'::jsonb) into v from gone;
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v from jsonb_array_elements(v) e
   where not exists (select 1 from lot_spin_insides o where o.key = (e->>'key')::uuid);
  return jsonb_build_object('gone', v);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
grant execute on function public.inside_limits() to anon, authenticated, service_role;
revoke all on function public.dealer_spins() from public, anon;
grant execute on function public.dealer_spins() to authenticated, service_role;
revoke all on function public.inside_gone(uuid) from public, anon, authenticated;
grant execute on function public.inside_gone(uuid) to service_role;
revoke all on function public.inside_save(bigint, uuid, int, int, int) from public, anon;
grant execute on function public.inside_save(bigint, uuid, int, int, int) to authenticated, service_role;
revoke all on function public.inside_turn(bigint, int) from public, anon;
grant execute on function public.inside_turn(bigint, int) to authenticated, service_role;
revoke all on function public.inside_remove(bigint) from public, anon;
grant execute on function public.inside_remove(bigint) to authenticated, service_role;
revoke all on function public.relist_core(bigint) from public, anon, authenticated;
grant execute on function public.relist_core(bigint) to service_role;
revoke all on function public.insides_prune() from public, anon, authenticated;
grant execute on function public.insides_prune() to service_role;
