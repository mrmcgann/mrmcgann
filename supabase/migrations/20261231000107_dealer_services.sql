-- =====================================================================================================================
-- Migration 107: dealer services (register section 60; docs/ecosystem-plan.md, stage 2)
--
-- Rory (22 December 2026, "Okay next" after a business's logo on its cards). This copies Trade Me Motors' Dealer
-- Services ("Show your parts & accessories store, servicing & workshop, and other dealer differentiators on all listings
-- and on your Micro-site", available with its top packages): a panel of tiles on the dealer's page, each a service it
-- offers. Trade Me's are Workshop & Servicing, Parts and Accessories, Trade ins, Finance, Warranties and Insurance; a tile
-- either links to the dealer's own page about it ("View") or invites the buyer to ask ("Enquire about Finance").
-- Here a business picks from the same six, in the same order, each with a link to its own page about it if it likes
-- (https, the way its website is). They show on its store page and on every one of its listings, in "About the dealer",
-- while its store is on show with an Enhanced, Premium or Ultimate dealer package (store_branded(): the levels its
-- branded listing pages come with, as Trade Me's come with the packages that have its Premium Listing Page). Without a
-- link, a buyer on an asking-price listing asks about it in their email to the business. Nothing new is collected about
-- anyone: a service is the business's own statement, like its store page. Set by its owner or a manager (the settings),
-- each change in its team's activity.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The services, in Trade Me's order, word for word with DEALER_SERVICES in src/lib/dealerServices.ts
--    (tests/unit/services.test.mjs)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_service_kinds() returns text[]
language sql immutable as $$ select array['workshop', 'parts', 'trade_ins', 'finance', 'warranties', 'insurance'] $$;

-- A service's link: the business's own page about it. https, a web address whose name has a dot in it (no port, no user
-- name), the characters a web address is written with, up to 200 in all: SERVICE_LINK in src/lib/dealerServices.ts
create or replace function public.dealer_service_link_ok(p text) returns boolean
language sql immutable as $$
  select coalesce(char_length(p) <= 200 and p ~ '^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}([/?#][A-Za-z0-9._~:/?#@!$&''()*+,;=%-]*)?$', false)
$$;

-- What a business chose, as kept: each service once, in Trade Me's order, its link or null. Refused in words
-- (dealer_services:…, a passthrough in errorWords.ts), word for word with servicesProblem()
create or replace function public.dealer_services_clean(p jsonb) returns jsonb
language plpgsql immutable as $$
declare e jsonb; k text; v_link text; v_seen text[] := '{}'; v_out jsonb := '[]'::jsonb;
begin
  if p is null or jsonb_typeof(p) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p) <> 'array' then raise exception 'dealer_services:your services didn''t come through, so try again'; end if;
  for e in select x from jsonb_array_elements(p) x loop
    if jsonb_typeof(e) <> 'object' then raise exception 'dealer_services:your services didn''t come through, so try again'; end if;
    k := e->>'kind';
    if k is null or not (k = any (dealer_service_kinds())) then raise exception 'dealer_services:choose from the services listed'; end if;
    if k = any (v_seen) then raise exception 'dealer_services:each service is listed once'; end if;
    v_seen := v_seen || k;
    v_link := nullif(btrim(coalesce(e->>'link', ''), E' \t\r\n'), '');
    if v_link is not null and char_length(v_link) > 200 then raise exception 'dealer_services:each link is up to 200 characters'; end if;
    if v_link is not null and not dealer_service_link_ok(v_link) then
      raise exception 'dealer_services:start each link with https://, to its page on your own website';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('kind', k, 'link', v_link));
  end loop;
  return (select coalesce(jsonb_agg(x order by array_position(dealer_service_kinds(), x->>'kind')), '[]'::jsonb) from jsonb_array_elements(v_out) x);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The business's services (public: its store page and listings show them while it's branded)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists services jsonb not null default '[]'::jsonb;
alter table public.stores drop constraint if exists stores_services;
alter table public.stores add constraint stores_services check (jsonb_typeof(services) = 'array' and jsonb_array_length(services) <= 6);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Beside a listing: a branded store's card carries its services (migration 86's card otherwise unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_seller_card(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when l.id is null or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null
              or l.status not in ('live', 'referred', 'offers', 'sold', 'passed') then null
    else jsonb_build_object('name', n.name, 'since', p.created_at, 'id_verified', p.id_status = 'verified', 'business', l.seller_type = 'business',
      'summary', feedback_summary(l.seller_id),
      'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'logo_path', s.logo_path, 'colour', s.colour, 'licence', s.licence,
                    'forms', case when l.status = 'live' and l.method = 'classified' and ((s.viewings and s.hours is not null) or s.trade_ins) then
                      jsonb_build_object('viewing', s.viewings and s.hours is not null, 'note', case when s.viewings then s.viewing_note end,
                        'trade_in', s.trade_ins, 'state', coalesce(s.state, l.state),
                        'days', case when s.viewings and s.hours is not null then store_viewing_days(s.hours, coalesce(s.state, l.state)) else '[]'::jsonb end)
                    end,
                    'branded', b.branded, 'standard_text', s.standard_text)
                  || case when b.branded then jsonb_build_object('tagline', s.tagline, 'about', store_about_short(s.about),
                       'banner_path', nullif(s.banner_path, ''), 'website', s.website, 'suburb', s.suburb, 'state', s.state, 'hours', s.hours,
                       'promos', coalesce(s.promos, '[]'::jsonb),
                       'services', coalesce(s.services, '[]'::jsonb),
                       'listings', (select count(*) from lots o where o.seller_id = s.owner_id and o.status = 'live' and o.fees->>'pay_mode' = 'direct'))
                     else '{}'::jsonb end
                  from stores s cross join lateral (select store_branded(s.id) as branded) b
                  where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A store's page: its services while it's branded, none otherwise (migration 67's page otherwise unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', (to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at' - 'approval' - 'asked_at' - 'decided_at' - 'stats_email')
        || jsonb_build_object('services', case when store_branded(s.id) then coalesce(s.services, '[]'::jsonb) else '[]'::jsonb end),
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The business's own page of them (the dealer dashboard's Dealer services): read and saved by its owner and anyone on
--    its team with the settings (a manager), each change in its team's activity
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services'));

-- What the page shows: the store, whether its services show now (on show with a package that includes them), its
-- package (the owner's link to change it), and the services as kept
create or replace function public.store_services() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v_plan text;
begin
  perform dealer_need('settings');
  select * into s from stores where owner_id = dealer_owner();
  select coalesce(p.plan, 'store') into v_plan from store_private p where p.store_id = s.id;
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s), 'colour', s.colour),
    'branded', store_branded(s.id), 'plan', coalesce(v_plan, 'store'), 'levels', to_jsonb(branded_levels()),
    'services', coalesce(s.services, '[]'::jsonb));
end $$;

-- Saved together: { services: [{ kind, link }] }; none takes them all away
create or replace function public.store_services_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; v jsonb;
begin
  v := dealer_services_clean(p->'services');
  select * into s from stores where owner_id = dealer_owner() for update;
  if coalesce(s.services, '[]'::jsonb) = v then return store_services(); end if;
  update stores set services = v, updated_at = now() where id = s.id;
  perform store_activity_add(s.id, auth.uid(), 'services', jsonb_build_object('count', jsonb_array_length(v)));
  return store_services();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
grant execute on function public.dealer_service_kinds() to anon, authenticated, service_role;
grant execute on function public.dealer_service_link_ok(text) to anon, authenticated, service_role;
grant execute on function public.dealer_services_clean(jsonb) to anon, authenticated, service_role;
grant execute on function public.lot_seller_card(bigint) to anon, authenticated, service_role;
grant execute on function public.store_page(text) to anon, authenticated, service_role;
revoke all on function public.store_services() from public, anon;
grant execute on function public.store_services() to authenticated, service_role;
revoke all on function public.store_services_save(jsonb) from public, anon;
grant execute on function public.store_services_save(jsonb) to authenticated, service_role;
