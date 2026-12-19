-- Stores, the Trade Me Stores way, continued (Rory, 19 December 2026: "We are building it on Trade Me's model"; register
-- section 26). Three of the extras Trade Me Stores have:
--   1. Our team approves a store before it goes live. Trade Me's Stores terms: a business asks for approval first, and
--      its Stores team reviews each application within two business days. Here the business sets its store up and saves
--      it, which asks; staff approve it (or decline it, saying why); then the business pays for its first month and it's
--      live straight away. Nobody pays for a store we haven't approved.
--   2. A carousel of up to five promotional banners on the store's page, each taking a buyer to the store's own listings
--      in a category or to a search of them (Trade Me: "a rotating carousel of up to five promotional banners", linking
--      "to a preferred category or keyword search results").
--   3. Stores among the search bar's suggestions ("Your Store name appears in autosuggest when members type relevant
--      keywords"): store_names(), the live stores with what each has live, read by both websites and the API.
-- Also: has_contact_details() reads a word's end the way the websites and the API do (Postgres's \b is a backspace).

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. The contact-details check, word ends as JavaScript reads them ("tia.com" has a web address in it)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.has_contact_details(p text) returns boolean
language sql immutable as $$
  select coalesce(p, '') ~* '(@|https?://|www\.|\.com\M|\.au\M)' or regexp_replace(coalesce(p, ''), '[\s().+-]', '', 'g') ~ '\d{8,}'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Approval: asked when the store is first saved (or saved again after it was declined), approved or declined by staff
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores
  add column if not exists approval text not null default 'asked' check (approval in ('asked', 'approved', 'declined')),
  add column if not exists asked_at timestamptz,
  add column if not exists decided_at timestamptz;
alter table public.store_private
  add column if not exists declined_why text check (char_length(declined_why) <= 500),
  add column if not exists decided_by uuid;
-- a store that has been paid for went live before approval was asked for: it stands approved; the rest are asking
update public.stores set approval = 'approved', decided_at = coalesce(decided_at, created_at) where paid_until is not null and approval = 'asked';
update public.stores set asked_at = coalesce(asked_at, updated_at) where approval = 'asked';
create index if not exists stores_asked on public.stores (asked_at) where approval = 'asked';

-- A store is on show: approved, active, and paid for
create or replace function public.store_live(s public.stores) returns boolean
language sql stable as $$ select s.status = 'active' and s.approval = 'approved' and s.paid_until is not null and s.paid_until > now() $$;

drop policy if exists stores_public on public.stores;
create policy stores_public on public.stores for select
  using ((status = 'active' and approval = 'approved' and paid_until > now()) or owner_id = (select auth.uid()) or (select public.is_admin()));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Promotional banners: up to five, each a picture the owner uploaded, what it says, and where it takes a buyer
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists promos jsonb not null default '[]'::jsonb;
alter table public.stores drop constraint if exists stores_promos_shape;
alter table public.stores add constraint stores_promos_shape check (jsonb_typeof(promos) = 'array' and jsonb_array_length(promos) <= 5);

-- The banners as given, checked and tidied (storeProblem() in src/lib/stores.ts checks them first): each a picture from
-- the owner's own upload (store-images/<owner>/promo-<id>), what it says in 2 to 100 characters (read out to anyone who
-- can't see it, and shown if it doesn't load), and at most one of a category the marketplace sells or a search of 2 to
-- 40 characters; no contact details in the words; no picture twice.
create or replace function public.store_promos_clean(p jsonb, p_owner uuid) returns jsonb
language plpgsql stable set search_path = public as $$
declare v jsonb := '[]'::jsonb; e jsonb; v_path text; v_alt text; v_cat text; v_q text; seen text[] := '{}'; o jsonb;
begin
  if p is null or jsonb_typeof(p) = 'null' then return v; end if;
  if jsonb_typeof(p) <> 'array' then raise exception 'bad_promos:your banners didn''t come through, so try again'; end if;
  if jsonb_array_length(p) > 5 then raise exception 'too_many_promos:a store has up to 5 banners'; end if;
  for e in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'object' then raise exception 'bad_promos:your banners didn''t come through, so try again'; end if;
    v_path := case when jsonb_typeof(e->'path') = 'string' then e->>'path' else '' end;
    if p_owner is null or v_path !~ ('^' || p_owner::text || '/promo-[0-9a-f-]{36}\.(jpg|png|webp)$') then
      raise exception 'bad_promo_picture:add the banner''s picture again';
    end if;
    v_alt := regexp_replace(case when jsonb_typeof(e->'alt') = 'string' then e->>'alt' else '' end, '^\s+|\s+$', '', 'g');
    if char_length(v_alt) < 2 or char_length(v_alt) > 100 then raise exception 'bad_promo_words:say what each banner says, in 2 to 100 characters'; end if;
    if has_contact_details(v_alt) then raise exception 'no_contact_details:put your phone number and website in their own boxes, not a banner''s words'; end if;
    v_cat := nullif(case when jsonb_typeof(e->'cat') = 'string' then e->>'cat' else '' end, '');
    v_q := nullif(regexp_replace(case when jsonb_typeof(e->'q') = 'string' then e->>'q' else '' end, '^\s+|\s+$', '', 'g'), '');
    if v_cat is not null and v_q is not null then raise exception 'promo_link:a banner takes buyers to a category or a search, not both'; end if;
    if v_cat is not null and not (v_cat = any(selling_categories())) then raise exception 'bad_promo_category:choose one of the categories'; end if;
    if v_q is not null and (char_length(v_q) < 2 or char_length(v_q) > 40) then raise exception 'bad_promo_search:a banner''s search is 2 to 40 characters'; end if;
    if v_q is not null and has_contact_details(v_q) then raise exception 'no_contact_details:put your phone number and website in their own boxes, not a banner''s words'; end if;
    if v_path = any(seen) then raise exception 'promo_twice:each banner is a different picture'; end if;
    seen := seen || v_path;
    o := jsonb_build_object('path', v_path, 'alt', v_alt);
    if v_cat is not null then o := o || jsonb_build_object('cat', v_cat); end if;
    if v_q is not null then o := o || jsonb_build_object('q', v_q); end if;
    v := v || jsonb_build_array(o);
  end loop;
  return v;
end $$;
revoke all on function public.store_promos_clean(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.store_promos_clean(jsonb, uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Saving a store (migrations 49 and 65): the first save asks for approval, and so does saving one we declined; the
--    banners, like the pages, replace the store's when given and stay when not
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); pr record; v_id bigint; v_slug text := lower(trim(coalesce(p->>'slug', ''))); v_old stores%rowtype;
  v_name text := trim(coalesce(p->>'name', '')); v_lic text := nullif(trim(coalesce(p->>'dealer_licence', '')), '');
  v_lic_state text := nullif(upper(trim(coalesce(p->>'dealer_licence_state', ''))), '');
  v_pages jsonb; v_promos jsonb; v_asked boolean := false;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select id_status, company_name, abn, suspended into pr from profiles where id = v_uid;
  if pr.suspended then raise exception 'account_suspended'; end if;
  if pr.id_status is distinct from 'verified' then raise exception 'not_verified:verify your ID first'; end if;
  if coalesce(trim(pr.company_name), '') = '' or not abn_ok(pr.abn) then
    raise exception 'not_business:a store is for a business: add its name and ABN to your account first';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{2,39}$' then raise exception 'bad_slug:the web address is 3 to 40 lowercase letters, numbers or dashes'; end if;
  if v_slug ~ '(tyrebiter|admin|staff|support|official|help)' then raise exception 'reserved_slug:that web address is kept for Tyrebiter'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 60 then raise exception 'bad_name:the store''s name is 2 to 60 characters'; end if;
  if has_contact_details(coalesce(p->>'tagline', '')) then raise exception 'no_contact_details:put your phone number and website in their own boxes, not the tagline'; end if;
  if (v_lic is null) <> (v_lic_state is null) then raise exception 'bad_licence:give the licence number and the state that issued it, or neither'; end if;
  if p ? 'pages' then v_pages := store_pages_clean(p->'pages'); end if;
  if p ? 'promos' then v_promos := store_promos_clean(p->'promos', v_uid); end if;
  select * into v_old from stores where owner_id = v_uid;
  if found then
    if v_old.status = 'suspended' then raise exception 'store_suspended'; end if;
    if v_old.slug <> v_slug and v_old.paid_until is not null then raise exception 'slug_fixed:the web address can''t change once the store has gone live'; end if;
    if exists (select 1 from stores where slug = v_slug and id <> v_old.id) then raise exception 'slug_taken:that web address is taken'; end if;
    v_asked := v_old.approval = 'declined';
    update stores set slug = v_slug, name = v_name, tagline = nullif(trim(coalesce(p->>'tagline', '')), ''), about = nullif(trim(coalesce(p->>'about', '')), ''),
           colour = coalesce(nullif(p->>'colour', ''), colour), phone = nullif(trim(coalesce(p->>'phone', '')), ''), website = nullif(trim(coalesce(p->>'website', '')), ''),
           suburb = nullif(trim(coalesce(p->>'suburb', '')), ''), state = nullif(upper(trim(coalesce(p->>'state', ''))), ''), abn = pr.abn,
           logo_path = case when p ? 'logo_path' then nullif(p->>'logo_path', '') else logo_path end,
           banner_path = case when p ? 'banner_path' then nullif(p->>'banner_path', '') else banner_path end,
           pages = coalesce(v_pages, pages), promos = coalesce(v_promos, promos),
           approval = case when v_asked then 'asked' else approval end, asked_at = case when v_asked then now() else asked_at end,
           updated_at = now()
     where id = v_old.id returning id into v_id;
    -- a changed licence is checked again before it's shown
    if (select coalesce(dealer_licence, '') || coalesce(dealer_licence_state, '') from store_private where store_id = v_id) is distinct from coalesce(v_lic, '') || coalesce(v_lic_state, '') then
      update store_private set dealer_licence = v_lic, dealer_licence_state = v_lic_state, licence_checked_at = null, licence_checked_by = null where store_id = v_id;
      update stores set licence = null where id = v_id;
    end if;
  else
    if exists (select 1 from stores where slug = v_slug) then raise exception 'slug_taken:that web address is taken'; end if;
    insert into stores (owner_id, slug, name, tagline, about, colour, phone, website, suburb, state, abn, logo_path, banner_path, pages, promos, approval, asked_at)
    values (v_uid, v_slug, v_name, nullif(trim(coalesce(p->>'tagline', '')), ''), nullif(trim(coalesce(p->>'about', '')), ''), coalesce(nullif(p->>'colour', ''), '#1D1D1F'),
            nullif(trim(coalesce(p->>'phone', '')), ''), nullif(trim(coalesce(p->>'website', '')), ''), nullif(trim(coalesce(p->>'suburb', '')), ''),
            nullif(upper(trim(coalesce(p->>'state', ''))), ''), pr.abn, nullif(p->>'logo_path', ''), nullif(p->>'banner_path', ''), coalesce(v_pages, '[]'::jsonb),
            coalesce(v_promos, '[]'::jsonb), 'asked', now())
    returning id into v_id;
    insert into store_private (store_id, dealer_licence, dealer_licence_state) values (v_id, v_lic, v_lic_state);
    v_asked := true;
  end if;
  if v_asked then
    perform queue_notice(v_uid, 'seller', 'We''ve got your store',
      'Thanks. Our team checks every store before it goes live, usually within two business days. We''ll let you know when it''s approved, then you pay for your first month and it goes live straight away.',
      '/account/store', 'store-asked:' || v_id || ':' || floor(extract(epoch from now())));
  end if;
  return v_id;
end $$;
revoke all on function public.store_save(jsonb) from public, anon;
grant execute on function public.store_save(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Our team (migration 49's admin_store): approve a store, or decline it saying why and what to change; check a
--    dealer's licence; suspend or reinstate
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store(p_store bigint, p_action text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select * into pv from store_private where store_id = p_store;
  if p_action = 'approve' then
    if s.approval = 'approved' then return true; end if;
    update stores set approval = 'approved', decided_at = now(), updated_at = now() where id = p_store;
    update store_private set declined_why = null, decided_by = (select auth.uid()) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store is approved', 'Your store, ' || s.name
      || ', is approved. Pay for your first month on Your store and it goes live straight away.', '/account/store', 'store-approved:' || p_store);
  elsif p_action = 'decline' then
    if s.approval = 'approved' then raise exception 'store_approved:that store is approved already: suspend it if it breaks the rules'; end if;
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update stores set approval = 'declined', decided_at = now(), updated_at = now() where id = p_store;
    update store_private set declined_why = left(trim(p_note), 500), decided_by = (select auth.uid()) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store isn''t approved yet', 'We can''t approve your store, ' || s.name || ', yet: '
      || rtrim(left(trim(p_note), 500), '.!? ') || '. Change it on Your store and save it, and we''ll look again.', '/account/store',
      'store-declined:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'licence_ok' then
    if pv.dealer_licence is null then raise exception 'no_licence'; end if;
    update store_private set licence_checked_at = now(), licence_checked_by = (select auth.uid()) where store_id = p_store;
    update stores set licence = pv.dealer_licence_state || ' motor dealer licence ' || pv.dealer_licence, updated_at = now() where id = p_store;
  elsif p_action = 'licence_clear' then
    update store_private set licence_checked_at = null, licence_checked_by = null where store_id = p_store;
    update stores set licence = null, updated_at = now() where id = p_store;
  elsif p_action = 'suspend' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update stores set status = 'suspended', updated_at = now() where id = p_store;
    update store_private set note = trim(p_note) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store is suspended', 'We''ve taken your store page down: ' || trim(p_note) || ' Call us to sort it out.', '/account/store', 'store-suspended:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'reinstate' then
    update stores set status = case when paid_until is null then 'draft' else 'active' end, updated_at = now() where id = p_store;
  else raise exception 'bad_action';
  end if;
  return true;
end $$;
revoke all on function public.admin_store(bigint, text, text) from public, anon;
grant execute on function public.admin_store(bigint, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. A store's page (migration 49): never how our decision went (it's on show, so it was approved); the banners come with
--    it, as the store keeps them
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at' - 'approval' - 'asked_at' - 'decided_at',
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;
grant execute on function public.store_page(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The stores on show, by name, with how many listings each has live (the search bar's suggestions). Read with the
--    caller's own rights: the stores and listings anyone can see.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_names() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', x.slug, 'name', x.name, 'n', x.n) order by x.n desc, x.name, x.slug), '[]'::jsonb)
    from (select s.slug, s.name, (select count(*) from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct')::int n
            from stores s where store_live(s) order by s.created_at, s.id limit 500) x
$$;
revoke all on function public.store_names() from public;
grant execute on function public.store_names() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. What's waiting on the team: stores to approve (the insights' to-do list and the staff home's tile, "Stores to check":
--    applications and dealers' licences together)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.market_ops_facts(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cashouts', coalesce((select jsonb_agg(x.payout order by x.requested_at, x.id) from
        (select id, payout, requested_at from balance_withdrawals where status = 'requested' order by requested_at, id limit 1000) x), '[]'::jsonb),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card'
                and created_at > p_now - interval '14 days' and created_at <= p_now - interval '1 day'),
    'problems', (select count(*) from sale_problems where status = 'open' and business_days_from(created_at, 2) <= p_now),
    'problemsWaiting', (select count(*) from sale_problems where status = 'open' and business_days_from(created_at, 2) > p_now),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'feedbackDue', (select count(*) from member_feedback where reported_at is not null and report_done_at is null and reported_at <= p_now - interval '5 days'),
    'stores', (select count(*) from stores where approval = 'asked' and status <> 'suspended'),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'messages', (select count(*) from contact_messages where status = 'new' and created_at <= p_now - interval '1 day'),
    'sent', (select count(*) from outbox where status = 'sent' and created_at >= p_now - interval '24 hours'),
    'bad', (select count(*) from outbox where status = 'failed' and created_at >= p_now - interval '24 hours'),
    'ending', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title) order by e.ends_at, e.id) from
        (select id, title, ends_at from lots where status = 'live' and bid_count = 0 and method = 'auction' and ends_at < p_now + interval '48 hours'
          order by ends_at, id limit 50) e), '[]'::jsonb))
$$;
revoke execute on function public.market_ops_facts(timestamptz) from public, anon, authenticated;
grant execute on function public.market_ops_facts(timestamptz) to service_role;

create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'live', (select count(*) from lots where status = 'live'),
    'closing', (select count(*) from lots where status = 'live' and ends_at >= now() and ends_at <= now() + interval '24 hours'),
    'listed', (select count(*) from lots where published_at > now() - interval '24 hours'),
    'joined', (select count(*) from profiles where created_at > now() - interval '24 hours'),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card' and created_at > now() - interval '14 days'),
    'withdrawals', (select count(*) from balance_withdrawals where status = 'requested'),
    'sales_problems', (select count(*) from sale_problems where status = 'open'),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'stores', (select count(*) from stores where approval = 'asked' and status <> 'suspended')
              + (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'messages', (select count(*) from contact_messages where status = 'new'),
    'leads', (select count(*) from partner_leads where status in ('new', 'sent')),
    'sales', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
        select i.id, i.ref, i.price, i.status, i.created_at, i.buyer_says_paid_at, i.seller_paid_at, i.lot_id, l.title
          from invoices i join lots l on l.id = i.lot_id
         where i.pay_method = 'direct' order by i.created_at desc, i.id desc limit 8) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_today() from public, anon;
grant execute on function public.admin_today() to authenticated, service_role;
