-- =====================================================================================================================
-- Migration 85: branded listing pages (register section 39; docs/ecosystem-plan.md, stage 2)
--
-- Rory (20 December 2026, "Next" after watchlist offers). This copies Trade Me Motors' Premium Listing Page, which comes
-- with its top dealer packages:
--  - the dealership branding section on each of the dealer's listings: the dealer's photo banner, logo, words (450
--    characters at most) and a branded contact box with a link to the dealer's website;
--  - "Ad-Free": no other businesses' ads on the dealer's listings, the dealer's own banners in their place.
-- Every store's listings (any package, or the store on its own) also show more of its listings beside them, as Trade
-- Me's "dealer's other listings" stripe does (the listing API's own part, not this migration's).
-- Here a store on show with an Enhanced, Premium or Ultimate dealer package (the levels Trade Me's ad-free Premium
-- Listing Page comes with) has its listings branded: what they show is its store's own (its banner, logo, tagline, its
-- words cut to 450 characters, where it is, its opening hours, its website and its promotional banners), nothing new is
-- collected and nothing is shown that its store page doesn't already show.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Which dealer packages include it, and whether a store's listings are branded (on show, with one of those packages)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.branded_levels() returns text[]
language sql immutable as $$ select array['enhanced', 'premium', 'ultimate'] $$;

create or replace function public.store_branded(p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select store_live(s) and coalesce(p.plan, 'store') = any (branded_levels())
                     from stores s left join store_private p on p.store_id = s.id where s.id = p_store), false)
$$;

-- A store's words as its listings show them: 450 characters at most (Trade Me's limit for the branding section's words),
-- cut at a word and ending "…"; the whole of them on its page
create or replace function public.store_about_short(p text) returns text
language sql immutable as $$
  select case when p is null or btrim(p) = '' then null
              when char_length(btrim(p)) <= 450 then btrim(p)
              else rtrim(regexp_replace(left(btrim(p), 449), '\s+\S*$', ''), ' ,.;:-') || '…' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Beside a listing: the seller's store says whether its listings are branded, and when they are, what the branding
--    section shows (migration 79's card otherwise unchanged)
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
                    'branded', b.branded)
                  || case when b.branded then jsonb_build_object('tagline', s.tagline, 'about', store_about_short(s.about),
                       'banner_path', nullif(s.banner_path, ''), 'website', s.website, 'suburb', s.suburb, 'state', s.state, 'hours', s.hours,
                       'promos', coalesce(s.promos, '[]'::jsonb),
                       'listings', (select count(*) from lots o where o.seller_id = s.owner_id and o.status = 'live' and o.fees->>'pay_mode' = 'direct'))
                     else '{}'::jsonb end
                  from stores s cross join lateral (select store_branded(s.id) as branded) b
                  where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.store_branded(bigint) from public, anon, authenticated;
grant execute on function public.store_branded(bigint) to service_role;
grant execute on function public.branded_levels() to anon, authenticated, service_role;
grant execute on function public.store_about_short(text) to anon, authenticated, service_role;
grant execute on function public.lot_seller_card(bigint) to anon, authenticated, service_role;
