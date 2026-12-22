-- =====================================================================================================================
-- Migration 109: other locations (register section 62; docs/ecosystem-plan.md, stage 2)
--
-- Rory (22 December 2026, "Okay next" after top picks). This copies "Explore our ranges at other locations" on a Trade Me
-- Motors dealer's Micro-Site: each dealership in a dealer group has a page of its own, and each lists the group's other
-- dealerships by name, each a link to its page (Industry Motor Group's Penrose, Takanini and Hamilton yards each list the
-- other two, after their top picks). Here each location is a business's store of its own (one store to an account, as
-- each Trade Me dealership has a DealerBase account of its own), and stores link up as a group by agreement: the owner or
-- a manager of one asks another store, found by its page's address, and that store's owner or a manager accepts. A store
-- joins the group of the store it links with; two groups never merge. Each store's page then lists the group's others
-- that are on show, with where each is and how many listings it has live. A store leaves whenever it likes (and with the
-- account it's on), and our team can take one out, saying why. Nothing about any buyer, nothing charged.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. How many locations a group has at most: LOCATIONS_MAX in src/lib/dealerWords.ts (tests/unit/locations.test.mjs)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_group_max() returns int
language sql immutable as $$ select 20 $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The groups, who's in each, and the asks to link (all server only: read and changed through the functions below)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.store_groups (
  id bigint generated always as identity primary key,
  made_at timestamptz not null default now()
);
alter table public.store_groups enable row level security;

-- a store is in one group at a time
create table if not exists public.store_group_members (
  store_id bigint primary key references public.stores(id) on delete cascade,
  group_id bigint not null references public.store_groups(id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index if not exists store_group_members_group on public.store_group_members (group_id);
alter table public.store_group_members enable row level security;

-- an ask from one store to another: open for 14 days, then linked, declined, cancelled or expired
create table if not exists public.store_location_asks (
  id bigint generated always as identity primary key,
  from_store bigint not null references public.stores(id) on delete cascade,
  to_store bigint not null references public.stores(id) on delete cascade,
  status text not null default 'asked' check (status in ('asked', 'linked', 'declined', 'cancelled', 'expired')),
  asked_by uuid references public.profiles(id) on delete set null,
  asked_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  answered_by uuid references public.profiles(id) on delete set null,
  answered_at timestamptz,
  constraint store_location_asks_two check (from_store <> to_store)
);
-- one open ask between two stores, whichever asked
create unique index if not exists store_location_asks_open on public.store_location_asks (least(from_store, to_store), greatest(from_store, to_store))
  where status = 'asked';
create index if not exists store_location_asks_to on public.store_location_asks (to_store, status);
create index if not exists store_location_asks_from on public.store_location_asks (from_store, asked_at);
alter table public.store_location_asks enable row level security;

revoke all on public.store_groups, public.store_group_members, public.store_location_asks from public, anon, authenticated;
grant all on public.store_groups, public.store_group_members, public.store_location_asks to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What a store's page lists: the group's others that are on show, by name, each with its colours, logo, place and how
--    many listings it has live (server only: store_page() reads it)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_group_of(p_store bigint) returns bigint
language sql stable set search_path = public as $$ select group_id from store_group_members where store_id = p_store $$;

create or replace function public.store_locations_shown(p_store bigint) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', o.slug, 'name', o.name, 'logo_path', o.logo_path, 'colour', o.colour,
      'suburb', o.suburb, 'state', o.state,
      'listings', (select count(*) from lots l where l.seller_id = o.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'))
      order by lower(o.name), o.id), '[]'::jsonb)
    from store_group_members m
    join store_group_members g on g.group_id = m.group_id and g.store_id <> m.store_id
    join stores o on o.id = g.store_id
   where m.store_id = p_store and store_live(o)
$$;

-- A store's page: its other locations beside its top picks (migration 108's page otherwise unchanged)
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', (to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at' - 'approval' - 'asked_at' - 'decided_at' - 'stats_email' - 'top_picks')
        || jsonb_build_object('services', case when store_branded(s.id) then coalesce(s.services, '[]'::jsonb) else '[]'::jsonb end),
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb),
      'top_picks', to_jsonb(store_top_picks_live(s.id)),
      'locations', store_locations_shown(s.id))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The dealer dashboard's Other locations: read and changed by the business's owner and its managers (its settings),
--    each change in its team's activity. Refused in words (store_locations:…, a passthrough in errorWords.ts), word for
--    word with LOCATION_ERRORS in src/lib/dealerWords.ts.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks',
  'location_ask', 'location_cancel', 'location_answer', 'location_leave'));

-- What the page shows: the store (whether it's on show), how many locations a group has at most, every store in its group
-- (this one first), the asks it sent that are open (and who on its team sent each), the asks waiting for it (with the
-- stores the asking store is linked with already), and, for 90 days, why our team took it out of its group
create or replace function public.store_locations() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; v_group bigint;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  v_group := store_group_of(s.id);
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s)),
    'max', store_group_max(),
    'group', coalesce((select jsonb_agg(jsonb_build_object('slug', o.slug, 'name', o.name, 'suburb', o.suburb, 'state', o.state,
                  'live', store_live(o), 'joined_at', m.joined_at, 'you', o.id = s.id) order by o.id <> s.id, lower(o.name), o.id)
                  from store_group_members m join stores o on o.id = m.store_id where m.group_id = v_group), '[]'::jsonb),
    'asked', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'slug', o.slug, 'name', o.name, 'suburb', o.suburb, 'state', o.state,
                  'asked_at', k.asked_at, 'expires_at', k.expires_at, 'by', dealer_person(k.asked_by)->>'name') order by k.asked_at desc, k.id desc)
                  from store_location_asks k join stores o on o.id = k.to_store
                 where k.from_store = s.id and k.status = 'asked' and k.expires_at > now()), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'slug', o.slug, 'name', o.name, 'suburb', o.suburb, 'state', o.state,
                  'live', store_live(o), 'asked_at', k.asked_at, 'expires_at', k.expires_at,
                  'with', coalesce((select jsonb_agg(x.name order by lower(x.name), x.id) from store_group_members gm
                                      join store_group_members g2 on g2.group_id = gm.group_id and g2.store_id <> gm.store_id
                                      join stores x on x.id = g2.store_id where gm.store_id = o.id), '[]'::jsonb))
                  order by k.asked_at, k.id)
                  from store_location_asks k join stores o on o.id = k.from_store
                 where k.to_store = s.id and k.status = 'asked' and k.expires_at > now()), '[]'::jsonb),
    'removed', (select jsonb_build_object('at', x.at, 'why', x.detail->>'why') from store_activity x
                 where v_group is null and x.store_id = s.id and x.action = 'location_leave' and x.detail->>'tyrebiter' = 'true'
                   and x.at > now() - interval '90 days' order by x.id desc limit 1));
end $$;

-- A store's place, as a notice names it (" (Wacol QLD)", or nothing)
create or replace function public.store_place_words(s public.stores) returns text
language sql stable as $$ select coalesce(' (' || nullif(btrim(coalesce(s.suburb, '') || ' ' || coalesce(s.state, '')), '') || ')', '') $$;

-- Asking another store, by its page's address as given (https://…/stores/its-name, or its name alone): it must be on
-- show, and so must this one; not already in its group; not when both are in a group already (groups never merge); not
-- past the group's size; one open ask between two stores; 20 asks a day from a store. Its owner is told, by email too.
create or replace function public.store_locations_ask(p_store text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; o stores%rowtype; v_slug text := lower(btrim(coalesce(p_store, '')));
  v_ga bigint; v_gb bigint; v_id bigint;
begin
  if v_slug ~ '(^|/)stores/' then v_slug := substring(v_slug from '(?:^|/)stores/([^/?#[:space:]]*)'); end if;
  v_slug := coalesce(v_slug, '');
  if v_slug !~ '^[a-z0-9][a-z0-9-]{2,39}$' then raise exception 'store_locations:enter the address of the other store''s page'; end if;
  select * into s from stores where id = (a->>'store')::bigint for update;
  if not store_live(s) then raise exception 'store_locations:your store needs to be on show to link it with your other locations'; end if;
  select * into o from stores where slug = v_slug;
  if not found or not store_live(o) then raise exception 'store_locations:there''s no store on show at that address'; end if;
  if o.id = s.id then raise exception 'store_locations:that''s your own store'; end if;
  v_ga := store_group_of(s.id);
  v_gb := store_group_of(o.id);
  if v_ga is not null and v_ga = v_gb then raise exception 'store_locations:that store is already one of your other locations'; end if;
  if v_ga is not null and v_gb is not null then
    raise exception 'store_locations:that store is linked with other locations already, and so is yours. One of you leaves your group first';
  end if;
  if (case when v_ga is null then 1 else (select count(*) from store_group_members where group_id = v_ga) end)
     + (case when v_gb is null then 1 else (select count(*) from store_group_members where group_id = v_gb) end) > store_group_max() then
    raise exception 'store_locations:a group has up to % locations', store_group_max();
  end if;
  -- an ask that ran out is over
  update store_location_asks set status = 'expired'
   where status = 'asked' and expires_at <= now() and least(from_store, to_store) = least(s.id, o.id) and greatest(from_store, to_store) = greatest(s.id, o.id);
  if exists (select 1 from store_location_asks where status = 'asked' and from_store = s.id and to_store = o.id) then
    raise exception 'store_locations:you''ve already asked that store. It has 14 days to answer';
  end if;
  if exists (select 1 from store_location_asks where status = 'asked' and from_store = o.id and to_store = s.id) then
    raise exception 'store_locations:that store has already asked to link with yours. Answer it under Asking you';
  end if;
  if (select count(*) from store_location_asks where from_store = s.id and asked_at > now() - interval '1 day') >= 20 then
    raise exception 'store_locations:you''ve asked 20 stores today. Try again tomorrow';
  end if;
  insert into store_location_asks (from_store, to_store, asked_by) values (s.id, o.id, auth.uid()) returning id into v_id;
  perform queue_notice(o.owner_id, 'seller', left(s.name || ' would like to link your stores', 200),
    s.name || store_place_words(s) || ' has asked to link its store with yours on Tyrebiter, as locations of the same business: '
      || 'each store''s page then lists the others. If it''s one of your business''s locations, accept it on the Other locations page '
      || 'of your dealer dashboard. If it isn''t, decline it. It''s open for 14 days.',
    '/dealer/locations', 'location-ask:' || v_id);
  perform store_activity_add(s.id, auth.uid(), 'location_ask', jsonb_build_object('store', o.name));
  return store_locations();
end $$;

-- An ask this store sent, taken back while it's open
create or replace function public.store_locations_cancel(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); k store_location_asks%rowtype;
begin
  select * into k from store_location_asks where id = p_id and from_store = (a->>'store')::bigint for update;
  if not found or k.status <> 'asked' or k.expires_at <= now() then raise exception 'store_locations:that ask isn''t open any more'; end if;
  update store_location_asks set status = 'cancelled', answered_by = auth.uid(), answered_at = now() where id = k.id;
  perform store_activity_add(k.from_store, auth.uid(), 'location_cancel', jsonb_build_object('store', (select name from stores where id = k.to_store)));
  return store_locations();
end $$;

-- An ask waiting for this store, answered. Accepted: checked again as asking is (both on show, groups never merge, the
-- group's size), then the store that isn't in a group joins the other's (or the two make one). The store that asked is
-- told, and so is every other store already in the group. Declined: the store that asked is told.
create or replace function public.store_locations_answer(p_id bigint, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); k store_location_asks%rowtype; s stores%rowtype; o stores%rowtype;
  v_ga bigint; v_gb bigint; v_g bigint; n stores%rowtype; v_with stores%rowtype; r record;
begin
  if p_accept is null then raise exception 'store_locations:accept or decline it'; end if;
  perform pg_advisory_xact_lock(hashtext('store_groups'));
  select * into k from store_location_asks where id = p_id and to_store = (a->>'store')::bigint for update;
  if not found or k.status <> 'asked' or k.expires_at <= now() then raise exception 'store_locations:that ask isn''t open any more'; end if;
  select * into s from stores where id = k.to_store;
  select * into o from stores where id = k.from_store;
  if not p_accept then
    update store_location_asks set status = 'declined', answered_by = auth.uid(), answered_at = now() where id = k.id;
    perform store_activity_add(s.id, auth.uid(), 'location_answer', jsonb_build_object('store', o.name, 'accept', false));
    perform queue_notice(o.owner_id, 'seller', left(s.name || ' declined linking your stores', 200),
      s.name || ' declined your ask to link your stores on Tyrebiter.', '/dealer/locations', 'location-declined:' || k.id);
    return store_locations();
  end if;
  if not store_live(s) then raise exception 'store_locations:your store needs to be on show to link it with your other locations'; end if;
  if not store_live(o) then raise exception 'store_locations:that store isn''t on show any more, so it can''t be linked'; end if;
  v_ga := store_group_of(o.id);
  v_gb := store_group_of(s.id);
  if v_ga is not null and v_ga = v_gb then
    -- linked already, through another store of the group: nothing more to do
    update store_location_asks set status = 'linked', answered_by = auth.uid(), answered_at = now() where id = k.id;
    return store_locations();
  end if;
  if v_ga is not null and v_gb is not null then
    raise exception 'store_locations:that store is linked with other locations already, and so is yours. One of you leaves your group first';
  end if;
  if (case when v_ga is null then 1 else (select count(*) from store_group_members where group_id = v_ga) end)
     + (case when v_gb is null then 1 else (select count(*) from store_group_members where group_id = v_gb) end) > store_group_max() then
    raise exception 'store_locations:a group has up to % locations', store_group_max();
  end if;
  v_g := coalesce(v_ga, v_gb);
  if v_g is null then insert into store_groups default values returning id into v_g; end if;
  insert into store_group_members (store_id, group_id) values (o.id, v_g), (s.id, v_g) on conflict (store_id) do nothing;
  update store_location_asks set status = 'linked', answered_by = auth.uid(), answered_at = now() where id = k.id;
  perform store_activity_add(s.id, auth.uid(), 'location_answer', jsonb_build_object('store', o.name, 'accept', true));
  perform queue_notice(o.owner_id, 'seller', left(s.name || ' linked with your store', 200),
    s.name || ' accepted your ask: your store''s page now lists it with your other locations, and its page lists yours.',
    '/dealer/locations', 'location-linked:' || k.id);
  -- the store that's new to the group, and the one it linked with: every other store already in it is told
  if v_ga is null then n := o; v_with := s; else n := s; v_with := o; end if;
  for r in select x.id, x.owner_id from store_group_members m join stores x on x.id = m.store_id
            where m.group_id = v_g and x.id not in (s.id, o.id) loop
    perform queue_notice(r.owner_id, 'seller', left(n.name || ' is one of your other locations now', 200),
      n.name || store_place_words(n) || ' has linked with ' || v_with.name || ' on Tyrebiter, so your store''s page now lists it with your '
        || 'other locations. If it isn''t one of your business''s locations, unlink your store on the Other locations page of your dealer '
        || 'dashboard, and contact us.',
      '/dealer/locations', 'location-joined:' || k.id || ':' || r.id);
  end loop;
  return store_locations();
end $$;

-- A store out of its group (server only: leaving, our team, an account deleted). The others are told; a group left with
-- one store isn't a group. The stores whose pages change, by their addresses.
create or replace function public.store_location_out(p_store bigint) returns jsonb
language plpgsql set search_path = public as $$
declare s stores%rowtype; v_g bigint := store_group_of(p_store); v_slugs jsonb; r record; v_at bigint := floor(extract(epoch from now()));
begin
  if v_g is null then return '[]'::jsonb; end if;
  select * into s from stores where id = p_store;
  select jsonb_agg(o.slug order by o.id) into v_slugs from store_group_members m join stores o on o.id = m.store_id where m.group_id = v_g;
  delete from store_group_members where store_id = p_store;
  for r in select x.id, x.owner_id from store_group_members m join stores x on x.id = m.store_id where m.group_id = v_g loop
    perform queue_notice(r.owner_id, 'seller', left(s.name || ' is no longer one of your other locations', 200),
      s.name || ' is no longer linked with your other locations on Tyrebiter, so your store''s page doesn''t list it any more.',
      '/dealer/locations', 'location-out:' || p_store || ':' || v_at || ':' || r.id);
  end loop;
  if (select count(*) from store_group_members where group_id = v_g) < 2 then delete from store_groups where id = v_g; end if;
  return coalesce(v_slugs, '[]'::jsonb);
end $$;

-- This store leaving its group: its page stops listing the others, and theirs stop listing it
create or replace function public.store_locations_leave() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v_store bigint := (a->>'store')::bigint;
begin
  perform pg_advisory_xact_lock(hashtext('store_groups'));
  if store_group_of(v_store) is null then raise exception 'store_locations:your store isn''t linked with other locations'; end if;
  perform store_location_out(v_store);
  perform store_activity_add(v_store, auth.uid(), 'location_leave', '{}'::jsonb);
  return store_locations();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Our team takes a store out of its group (one that isn't the group's, say), saying why (5 to 300 characters): its
--    owner is told why, and its dashboard shows it for 90 days; the group's others are told it's gone. In the admin log
--    through the API's action "location-out". The stores whose pages change, by their addresses.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store_location_out(p_store bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v jsonb; v_why text := left(btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')), 300);
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  perform pg_advisory_xact_lock(hashtext('store_groups'));
  select * into s from stores where id = p_store;
  if not found then raise exception 'not_found'; end if;
  if store_group_of(p_store) is null then raise exception 'store_locations:that store isn''t linked with other locations'; end if;
  v := store_location_out(p_store);
  perform store_activity_add(p_store, null, 'location_leave', jsonb_build_object('tyrebiter', true, 'why', v_why));
  perform queue_notice(s.owner_id, 'seller', 'Your store is no longer linked with your other locations',
    'We''ve taken ' || s.name || ' out of its group of locations on Tyrebiter: ' || rtrim(v_why, '.!? ')
      || '. Its page doesn''t list them any more, and theirs don''t list it. Contact us if you''d like to talk about it.',
    '/dealer/locations', 'location-removed:' || p_store || ':' || floor(extract(epoch from now())));
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. An account deleted: its store leaves its group, and its open asks end
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_locations_account_gone() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_store bigint;
begin
  select id into v_store from stores where owner_id = new.id;
  if v_store is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('store_groups'));
  perform store_location_out(v_store);
  update store_location_asks set status = 'cancelled', answered_at = now()
   where status = 'asked' and (from_store = v_store or to_store = v_store);
  return null;
end $$;
drop trigger if exists zz_profile_locations_gone on public.profiles;
create trigger zz_profile_locations_gone after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.store_locations_account_gone();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Tidying (the API's clock, daily): asks that ran out are marked so, and an ask is deleted 12 months after it was
--    answered or ran out
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_locations_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_expired int; v_gone int;
begin
  update store_location_asks set status = 'expired' where status = 'asked' and expires_at <= now();
  get diagnostics v_expired = row_count;
  delete from store_location_asks where status <> 'asked' and coalesce(answered_at, expires_at) < now() - interval '12 months';
  get diagnostics v_gone = row_count;
  return jsonb_build_object('expired', v_expired, 'asks', v_gone);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
grant execute on function public.store_group_max() to anon, authenticated, service_role;
grant execute on function public.store_page(text) to anon, authenticated, service_role;
do $$
declare f text;
begin
  -- the server's own
  foreach f in array array['public.store_group_of(bigint)', 'public.store_locations_shown(bigint)', 'public.store_place_words(public.stores)',
    'public.store_location_out(bigint)', 'public.store_locations_account_gone()', 'public.store_locations_prune()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- a member's own (the business's owner and managers), and our team's, each checked inside
  foreach f in array array['public.store_locations()', 'public.store_locations_ask(text)', 'public.store_locations_cancel(bigint)',
    'public.store_locations_answer(bigint, boolean)', 'public.store_locations_leave()', 'public.admin_store_location_out(bigint, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
