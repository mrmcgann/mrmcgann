-- =====================================================================================================================
-- Migration 108: top picks (register section 61; docs/ecosystem-plan.md, stage 2)
--
-- Rory (22 December 2026, "Okay next" after dealer services). This copies the "Top picks" on a Trade Me Motors dealer's
-- Micro-Site: the dealer selects the vehicles it wants to feature, based on its business needs, and they show near the
-- top of its page, while every vehicle it has still shows under "Our listings". DealerBase chooses them, and so does
-- dealer software that talks to it; every Micro-Site has them, whatever its package. Here every business with a store
-- chooses up to 10 of its own live listings, in its own order, on the dealer dashboard (its owner, or anyone on its team
-- with the stock: a manager or its stock person). Its store's page shows the ones still live first, as its top picks,
-- and every listing still shows under "Selling now". One that ends drops off by itself. The choice is the business's own,
-- on its own page: nothing about any buyer, nothing ranked by us, nothing charged.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. How many: TOP_PICKS_MAX in src/lib/dealerWords.ts (tests/unit/dealers.test.mjs)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.top_picks_max() returns int
language sql immutable as $$ select 10 $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The business's picks, in its order (public, as its store's page is: listings' numbers and nothing else)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists top_picks bigint[] not null default '{}';
alter table public.stores drop constraint if exists stores_top_picks;
alter table public.stores add constraint stores_top_picks check (cardinality(top_picks) <= 10 and array_position(top_picks, null) is null);

-- The ones that show: the business's own live listings among them, in its order (a pick that has ended, or was never
-- its own, is left out). Server only: the store's page and the dashboard read it.
create or replace function public.store_top_picks_live(p_store bigint) returns bigint[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(t.id order by t.n), '{}')
    from stores s cross join lateral unnest(s.top_picks) with ordinality t(id, n)
    join lots l on l.id = t.id
   where s.id = p_store and l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A store's page: its top picks (the ones still live, in its order) beside every listing it has live; the column
--    itself isn't passed on (migration 107's page otherwise unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', (to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at' - 'approval' - 'asked_at' - 'decided_at' - 'stats_email' - 'top_picks')
        || jsonb_build_object('services', case when store_branded(s.id) then coalesce(s.services, '[]'::jsonb) else '[]'::jsonb end),
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb),
      'top_picks', to_jsonb(store_top_picks_live(s.id)))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The dealer dashboard's Top picks: read and saved by the business's owner and anyone on its team with the stock (a
--    manager or its stock person), each change in its team's activity
-- ---------------------------------------------------------------------------------------------------------------------
-- What each role on the team can use, with top picks where they're included (migration 88's words otherwise; TEAM_ROLES
-- in src/lib/teamWords.ts, tests/unit/team.test.mjs)
create or replace function public.dealer_role_can(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then 'everything, with the store page, the package and paying for it'
    when 'manager' then 'everything on the dealer dashboard: the inbox, watchlist offers, stock uploads, top picks, 360° spins, the enquiry forms and the team'
    when 'sales' then 'the dashboard and reports, the inbox (the emails and questions buyers send), watchlist offers and 360° spins'
    when 'stock' then 'the dashboard and reports, stock uploads, top picks and 360° spins'
    else '' end
$$;

alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks'));

-- What the page shows: the store (whether it's on show), how many it can pick, its picks that show, and every listing it
-- has live to choose from (best placed first, as its store's page has them), each with what it's priced at
create or replace function public.store_top_picks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); s stores%rowtype;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s), 'colour', s.colour),
    'max', top_picks_max(),
    'picks', to_jsonb(store_top_picks_live(s.id)),
    'listings', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'method', l.method, 'price', dealer_price_of(l),
                    'state', l.state, 'stock_ref', l.stock_ref, 'cover_path', l.cover_path, 'ends_at', l.ends_at)
                   order by l.promo_rank desc, l.ends_at, l.id), '[]'::jsonb)
                   from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'));
end $$;

-- Saved together: { picks: [listing numbers, in order] }; none takes them all away. Refused in words (top_picks:…, a
-- passthrough in errorWords.ts), word for word with topPicksProblem() and TOP_PICK_ERRORS: a list of whole numbers, each
-- once, up to 10, each one of the business's own live listings
create or replace function public.store_top_picks_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); s stores%rowtype; e jsonb; n numeric; v bigint[] := '{}';
begin
  if p is null or jsonb_typeof(p->'picks') is distinct from 'array' then
    raise exception 'top_picks:your top picks didn''t come through, so try again';
  end if;
  for e in select x from jsonb_array_elements(p->'picks') x loop
    if jsonb_typeof(e) <> 'number' then raise exception 'top_picks:your top picks didn''t come through, so try again'; end if;
    n := (e #>> '{}')::numeric;
    if n <> trunc(n) or n < 1 or n > 9223372036854775807 then raise exception 'top_picks:your top picks didn''t come through, so try again'; end if;
    if n::bigint = any (v) then raise exception 'top_picks:each listing is picked once'; end if;
    v := v || n::bigint;
  end loop;
  if cardinality(v) > top_picks_max() then raise exception 'top_picks:choose up to % listings', top_picks_max(); end if;
  select * into s from stores where id = (a->>'store')::bigint for update;
  if exists (select 1 from unnest(v) t(id) where not exists (select 1 from lots l where l.id = t.id and l.seller_id = s.owner_id
               and l.status = 'live' and l.fees->>'pay_mode' = 'direct')) then
    raise exception 'top_picks:choose from your live listings';
  end if;
  -- the same picks showing: nothing to tell the team (any that ended are let go quietly)
  if store_top_picks_live(s.id) = v then
    if s.top_picks <> v then update stores set top_picks = v where id = s.id; end if;
    return store_top_picks();
  end if;
  update stores set top_picks = v, updated_at = now() where id = s.id;
  perform store_activity_add(s.id, auth.uid(), 'top_picks', jsonb_build_object('count', cardinality(v)));
  return store_top_picks();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
grant execute on function public.top_picks_max() to anon, authenticated, service_role;
revoke all on function public.store_top_picks_live(bigint) from public, anon, authenticated;
grant execute on function public.store_top_picks_live(bigint) to service_role;
grant execute on function public.store_page(text) to anon, authenticated, service_role;
revoke all on function public.dealer_role_can(text) from public, anon;
grant execute on function public.dealer_role_can(text) to authenticated, service_role;
revoke all on function public.store_top_picks() from public, anon;
grant execute on function public.store_top_picks() to authenticated, service_role;
revoke all on function public.store_top_picks_save(jsonb) from public, anon;
grant execute on function public.store_top_picks_save(jsonb) to authenticated, service_role;
