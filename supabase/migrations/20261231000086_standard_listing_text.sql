-- =====================================================================================================================
-- Migration 86: standard listing text (register section 40; docs/ecosystem-plan.md, stage 2)
--
-- Rory (21 December 2026, "Next" after branded listing pages). This copies Trade Me DealerBase's words for every
-- listing at once ("Add and edit standard vehicle and listing subtitle text without having to apply it to each vehicle
-- individually"):
--  - Standard Vehicle Text: "pre-written text" added to all of a dealer's listings, which most dealers use to say who
--    they are and what they offer. Ours: a business's standard text, shown at the end of the description on every one
--    of its listings.
--  - the default subtitle (DealerBase's "Edit Vehicle Subtitle"): a subtitle for every listing, which a listing's own
--    subtitle overrides. Ours: a business's standard subtitle, shown on each of its listings that has no subtitle of its
--    own (under its title, and on its search card when its package shows a subtitle).
-- Any business with a store on show. Neither is copied into its listings: each is read with them (lot_subtitle(), and
-- lot_seller_card()'s store.standard_text), so changing it never changes a listing's own words, logs a correction or
-- tells anyone watching. The rules are a listing's own: no phone numbers, emails or websites (buyers contact the business
-- through Tyrebiter), and, as Trade Me's description rules say, nothing that tells buyers they have no refunds,
-- warranty or guarantees.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The business's standard subtitle and text (public: its listings show them)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists standard_subtitle text, add column if not exists standard_text text;
alter table public.stores drop constraint if exists stores_standard_subtitle;
alter table public.stores add constraint stores_standard_subtitle check (standard_subtitle is null or char_length(standard_subtitle) between 1 and 70);
alter table public.stores drop constraint if exists stores_standard_text;
alter table public.stores add constraint stores_standard_text check (standard_text is null or char_length(standard_text) between 1 and 1000);

-- What a business can't say in words added to every listing: that buyers have no refunds, warranty or guarantees, or
-- that it's sold "as is" (their rights under the Australian Consumer Law apply whatever a listing says: ss 29(1)(m), 64)
create or replace function public.listing_text_excludes_rights(p text) returns boolean
language sql immutable as $$
  select coalesce(p, '') ~* '\m(no|without)\s+(refunds?|returns?|warrant(y|ies)|guarantees?)\M'
      or coalesce(p, '') ~* '\mas[\s-]+is[\s,-]+where[\s-]+is\M'
      or coalesce(p, '') ~* '\msold\s+as[\s-]+is\M'
$$;

-- What's wrong with a standard subtitle or text (null when it's fine): the listing's own rules (subtitle_max 70, its
-- description's no contact details), up to 1,000 characters of text, and no words that take away a buyer's rights
create or replace function public.listing_text_problem(p_subtitle text, p_text text) returns text
language sql immutable as $$
  select case
    when char_length(coalesce(p_subtitle, '')) > 70 then 'the standard subtitle is up to 70 characters'
    when p_subtitle ~ '[\n\r]' then 'the standard subtitle is one line'
    when char_length(coalesce(p_text, '')) > 1000 then 'the standard text is up to 1,000 characters'
    when has_contact_details(p_subtitle) or has_contact_details(p_text) then
      'leave phone numbers, emails and websites out of it: buyers contact you through Tyrebiter'
    when listing_text_excludes_rights(p_subtitle) or listing_text_excludes_rights(p_text) then
      'leave out anything that says buyers have no refunds, warranty or guarantees: their rights under the Australian Consumer Law apply whatever a listing says'
  end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A listing's subtitle: its own, else its business's standard one while its store is on show. Read with the caller's
--    rights (a store not on show can't be seen, so it adds nothing)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_subtitle(p_subtitle text, p_seller uuid) returns text
language sql stable set search_path = public as $$
  select coalesce(nullif(btrim(coalesce(p_subtitle, '')), ''),
                  (select s.standard_subtitle from stores s where s.owner_id = p_seller and store_live(s)))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Beside a listing: the seller's store gains its standard text (migration 85's card otherwise unchanged)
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
                       'listings', (select count(*) from lots o where o.seller_id = s.owner_id and o.status = 'live' and o.fees->>'pay_mode' = 'direct'))
                     else '{}'::jsonb end
                  from stores s cross join lateral (select store_branded(s.id) as branded) b
                  where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The business's own page of it (the dealer dashboard's Listing text): read and saved by its owner and anyone on its
--    team with the settings (a manager), each change in its team's activity
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text'));

create or replace function public.store_listing_text() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype;
begin
  perform dealer_need('settings');
  select * into s from stores where owner_id = dealer_owner();
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s)),
    'subtitle', s.standard_subtitle, 'text', s.standard_text,
    'listings', (select count(*) from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'),
    'own_subtitles', (select count(*) from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'
                        and coalesce(btrim(l.subtitle), '') <> ''));
end $$;

-- Saved together: { subtitle, text }; either left empty takes it away
create or replace function public.store_listing_text_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype;
  v_sub text := nullif(btrim(regexp_replace(coalesce(p->>'subtitle', ''), '\s+', ' ', 'g')), '');
  v_text text := nullif(btrim(replace(coalesce(p->>'text', ''), E'\r', ''), E' \t\n'), '');
  v_bad text;
begin
  v_text := regexp_replace(v_text, '\n{3,}', E'\n\n', 'g');
  v_bad := listing_text_problem(v_sub, v_text);
  if v_bad is not null then raise exception 'listing_text:%', v_bad; end if;
  select * into s from stores where owner_id = dealer_owner() for update;
  if s.standard_subtitle is not distinct from v_sub and s.standard_text is not distinct from v_text then return store_listing_text(); end if;
  update stores set standard_subtitle = v_sub, standard_text = v_text, updated_at = now() where id = s.id;
  perform store_activity_add(s.id, auth.uid(), 'listing_text', '{}'::jsonb);
  return store_listing_text();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The seller terms say so (section 11, "Listing text"): new terms, version 21 December 2026, which members accept
--    again before they bid or list
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-21", "seller_version": "2026-12-21"}' where key = 'terms';

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
grant execute on function public.listing_text_excludes_rights(text) to anon, authenticated, service_role;
grant execute on function public.listing_text_problem(text, text) to anon, authenticated, service_role;
grant execute on function public.lot_subtitle(text, uuid) to anon, authenticated, service_role;
grant execute on function public.lot_seller_card(bigint) to anon, authenticated, service_role;
revoke all on function public.store_listing_text() from public, anon;
grant execute on function public.store_listing_text() to authenticated, service_role;
revoke all on function public.store_listing_text_save(jsonb) from public, anon;
grant execute on function public.store_listing_text_save(jsonb) to authenticated, service_role;
