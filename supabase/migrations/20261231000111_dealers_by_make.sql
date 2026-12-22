-- =====================================================================================================================
-- Migration 111: dealers by make (register section 64; docs/ecosystem-plan.md, stage 2)
--
-- Rory (22 December 2026, "Okay next" after the dealer directory). This copies Trade Me Motors' "Dealers by Make" ("Nissan
-- Dealers in NZ", "Volkswagen Dealers in Waikato", gathered on "All Vehicle Dealer Categories"), the one part of its dealer
-- directory migration 110 left out: listing a business among a make's dealers says the maker authorised it (Australian
-- Consumer Law ss 18, 29(1)(g) and (h)), so here nothing shows until our team has checked it. A business asks us to show a
-- make it's an authorised dealer for, and for what (Isuzu's trucks and its utes are different dealer networks), with the
-- page on the maker's website that lists it if it likes. Our team checks the maker's own dealer list within two business
-- days (the queue), and checks each one again a year later. Once checked, the store's page says it's an authorised dealer
-- for that make, and the directory lists it among that make's dealers, in Australia and in its state. The business takes
-- one off whenever it likes (and has to, when it stops being an authorised dealer); our team takes one off, saying why.
-- A make is written as our makes list has it (the API checks it there: MAKES in src/lib/vehicles.ts); here, its form and
-- what it's for. The make's name in words only, never a maker's logo. Nothing about any buyer, nothing charged.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What a make can be for (the marketplace's categories that have makes, in its own order), each as a sentence says
--    it, a make's address (the makes pages' slugify(), for the names our list has), and how many makes a store can show:
--    MAKE_CATEGORIES, MAKE_KINDS, makeSlug() and STORE_MAKES_MAX in src/lib/dealerMakes.ts (tests/unit/dealermakes.test.mjs)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_make_categories() returns text[]
language sql immutable as $$ select array['cars', 'motorbikes', 'boats', 'buses', 'caravans', 'trailers', 'trucks'] $$;

create or replace function public.dealer_make_kind(p_category text) returns text
language sql immutable as $$
  select case p_category when 'cars' then 'cars' when 'motorbikes' then 'motorbikes' when 'boats' then 'boats' when 'buses' then 'buses'
    when 'caravans' then 'caravans and motorhomes' when 'trailers' then 'trailers' when 'trucks' then 'trucks' end
$$;

create or replace function public.dealer_make_slug(p text) returns text
language sql immutable as $$
  select nullif(regexp_replace(regexp_replace(lower(btrim(coalesce(p, ''))), '[^a-z0-9 -]+', '', 'g'), '[ -]+', '-', 'g'), '')
$$;

create or replace function public.store_makes_max() returns int language sql immutable as $$ select 30 $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A store's makes: each asked for, then checked (shown), declined, taken back or taken off. Anyone reads the makes
--    shown on stores on show (what, never who asked or how we checked: column grants), for the directory; the rest only
--    through the functions below.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.store_makes (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores (id) on delete cascade,
  category text not null,
  make text not null,
  make_slug text generated always as (public.dealer_make_slug(make)) stored,
  -- the page on the maker's website that lists the business, if it gave one (to help our team check)
  link text,
  status text not null default 'asked',
  asked_at timestamptz not null default now(),
  asked_by uuid,
  -- our team's last check on the maker's own dealer list, and how (staff only)
  checked_at timestamptz,
  checked_by uuid,
  note text,
  -- declined, taken back or taken off: when, by whom, whether by our team, and why (our team's words, which the business sees)
  ended_at timestamptz,
  ended_by uuid,
  ended_by_us boolean not null default false,
  why text,
  constraint store_makes_status check (status in ('asked', 'approved', 'declined', 'cancelled', 'removed')),
  constraint store_makes_category check (category = any (public.dealer_make_categories())),
  constraint store_makes_make check (make ~ '^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$'),
  constraint store_makes_link check (link is null or public.dealer_service_link_ok(link)),
  constraint store_makes_checked check (status <> 'approved' or (checked_at is not null and char_length(coalesce(note, '')) between 5 and 300)),
  constraint store_makes_why check (not ended_by_us or char_length(coalesce(why, '')) between 5 and 300)
);
create unique index if not exists store_makes_open on public.store_makes (store_id, category, lower(make)) where status in ('asked', 'approved');
create index if not exists store_makes_store on public.store_makes (store_id, status);
create index if not exists store_makes_shown on public.store_makes (make_slug) where status = 'approved';
alter table public.store_makes enable row level security;
drop policy if exists store_makes_read on public.store_makes;
create policy store_makes_read on public.store_makes for select
  using (status = 'approved' and exists (select 1 from public.stores s where s.id = store_makes.store_id and public.store_live(s)));
revoke all on public.store_makes from public, anon, authenticated;
grant select (store_id, category, make, make_slug, status) on public.store_makes to anon, authenticated;
grant all on public.store_makes to service_role;
drop trigger if exists zz_audit_admin on public.store_makes;
create trigger zz_audit_admin after insert or update or delete on public.store_makes for each row execute function public.audit_admin_write('id');

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What a store's page shows: each make it's checked for, with what for, in the marketplace's order (server only:
--    store_page() reads it)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_makes_shown(p_store bigint) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('make', z.make, 'slug', z.slug, 'categories', z.cats) order by lower(z.make), z.slug), '[]'::jsonb)
    from (select m.make_slug slug, min(m.make) make, jsonb_agg(m.category order by array_position(dealer_make_categories(), m.category)) cats
            from store_makes m where m.store_id = p_store and m.status = 'approved' group by m.make_slug) z
$$;

-- A store's page: the makes it's an authorised dealer for beside its other locations (migration 109's page otherwise
-- unchanged)
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', (to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at' - 'approval' - 'asked_at' - 'decided_at' - 'stats_email' - 'top_picks')
        || jsonb_build_object('services', case when store_branded(s.id) then coalesce(s.services, '[]'::jsonb) else '[]'::jsonb end),
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb),
      'top_picks', to_jsonb(store_top_picks_live(s.id)),
      'locations', store_locations_shown(s.id),
      'makes', store_makes_shown(s.id))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The dealer dashboard's Authorised makes: read and changed by the business's owner and its managers (its settings),
--    each change in its team's activity. Refused in words (store_makes:…, a passthrough in errorWords.ts), word for word
--    with MAKE_ERRORS in src/lib/dealerMakes.ts where the page checks first.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks',
  'location_ask', 'location_cancel', 'location_answer', 'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision'));

-- What the page shows: the store (its state, and whether it's on show), how many makes a store can show, and its makes:
-- those shown and waiting, then those declined or taken off in the last 90 days (with our team's why)
create or replace function public.store_makes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'state', s.state, 'live', store_live(s)),
    'max', store_makes_max(),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'category', m.category, 'make', m.make, 'slug', m.make_slug,
                  'status', m.status, 'link', m.link, 'asked_at', m.asked_at, 'by', dealer_person(m.asked_by)->>'name', 'checked_at', m.checked_at,
                  'ended_at', m.ended_at, 'ours', m.ended_by_us, 'why', case when m.ended_by_us then m.why end)
                  order by case m.status when 'approved' then 0 when 'asked' then 1 else 2 end, lower(m.make),
                    array_position(dealer_make_categories(), m.category), m.id desc)
                  from store_makes m
                 where m.store_id = s.id
                   and (m.status in ('asked', 'approved') or (m.status in ('declined', 'removed') and m.ended_at > now() - interval '90 days'))), '[]'::jsonb));
end $$;

-- Asking us to check a make: what it's for (one of dealer_make_categories()), the make as our list writes it (the API
-- checks the list), and the page on the maker's website that lists the business, if it likes. Once a make and what for;
-- up to store_makes_max() shown or waiting; 20 asks a day from a store.
create or replace function public.store_makes_ask(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v_store bigint := (a->>'store')::bigint;
  v_cat text; v_make text; v_link text; v_what text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'store_makes:choose a make'; end if;
  v_cat := lower(btrim(coalesce(p->>'category', '')));
  v_make := btrim(regexp_replace(coalesce(p->>'make', ''), '\s+', ' ', 'g'));
  v_link := nullif(btrim(coalesce(p->>'link', '')), '');
  if not (v_cat = any (dealer_make_categories())) then raise exception 'store_makes:choose what you sell'; end if;
  if v_make !~ '^[A-Za-z0-9][A-Za-z0-9 -]{0,29}$' then raise exception 'store_makes:choose a make'; end if;
  if v_link is not null and not dealer_service_link_ok(v_link) then
    raise exception 'store_makes:the link needs to start https:// and be the address of a page on the maker''s website';
  end if;
  perform 1 from stores where id = v_store for update;
  v_what := v_make || ' (' || dealer_make_kind(v_cat) || ')';
  if exists (select 1 from store_makes where store_id = v_store and category = v_cat and lower(make) = lower(v_make) and status = 'approved') then
    raise exception 'store_makes:% is on your store already', v_what;
  end if;
  if exists (select 1 from store_makes where store_id = v_store and category = v_cat and lower(make) = lower(v_make) and status = 'asked') then
    raise exception 'store_makes:you''ve already asked us to check %', v_what;
  end if;
  if (select count(*) from store_makes where store_id = v_store and status in ('asked', 'approved')) >= store_makes_max() then
    raise exception 'store_makes:a store can show up to % makes', store_makes_max();
  end if;
  if (select count(*) from store_makes where store_id = v_store and asked_at > now() - interval '1 day') >= 20 then
    raise exception 'store_makes:you''ve asked us to check 20 makes today. Try again tomorrow';
  end if;
  insert into store_makes (store_id, category, make, link, asked_by) values (v_store, v_cat, v_make, v_link, auth.uid());
  perform store_activity_add(v_store, auth.uid(), 'make_ask', jsonb_build_object('make', v_make, 'kind', dealer_make_kind(v_cat)));
  return store_makes();
end $$;

-- An ask taken back while it's waiting
create or replace function public.store_makes_cancel(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); m store_makes%rowtype;
begin
  select * into m from store_makes where id = p_id and store_id = (a->>'store')::bigint for update;
  if not found or m.status <> 'asked' then raise exception 'store_makes:that ask isn''t waiting any more'; end if;
  update store_makes set status = 'cancelled', ended_at = now(), ended_by = auth.uid() where id = m.id;
  perform store_activity_add(m.store_id, auth.uid(), 'make_cancel', jsonb_build_object('make', m.make, 'kind', dealer_make_kind(m.category)));
  return store_makes();
end $$;

-- A make the business takes off (it has to, when it stops being an authorised dealer): it stops showing straight away
create or replace function public.store_makes_remove(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); m store_makes%rowtype;
begin
  select * into m from store_makes where id = p_id and store_id = (a->>'store')::bigint for update;
  if not found or m.status <> 'approved' then raise exception 'store_makes:that make isn''t on your store'; end if;
  update store_makes set status = 'removed', ended_at = now(), ended_by = auth.uid() where id = m.id;
  perform store_activity_add(m.store_id, auth.uid(), 'make_remove', jsonb_build_object('make', m.make, 'kind', dealer_make_kind(m.category)));
  return store_makes();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Our team, on the maker's own dealer list (Admin → Stores, from the queue; in the admin log through the API's action
--    "store-make"), with 5 to 300 characters each time: approve (how it was checked: staff only), decline (why: the
--    business is told), confirm a year on (how it was checked again) or take one off (why: the business is told). The
--    store's address, for the pages that change.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store_make(p_id bigint, p_action text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m store_makes%rowtype; s stores%rowtype; v_do text := lower(btrim(coalesce(p_action, '')));
  v_note text := left(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), 300); v_kind text;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if v_do not in ('approve', 'decline', 'confirm', 'remove') then raise exception 'store_makes:approve, decline, confirm or take it off'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_needed'; end if;
  select * into m from store_makes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if v_do in ('approve', 'decline') and m.status <> 'asked' then raise exception 'store_makes:that make isn''t waiting to be checked'; end if;
  if v_do in ('confirm', 'remove') and m.status <> 'approved' then raise exception 'store_makes:that make isn''t on the store'; end if;
  select * into s from stores where id = m.store_id;
  v_kind := dealer_make_kind(m.category);
  if v_do = 'approve' then
    update store_makes set status = 'approved', checked_at = now(), checked_by = auth.uid(), note = v_note where id = m.id;
    perform queue_notice(s.owner_id, 'seller', left(m.make || ' is on your store', 200),
      'We''ve checked ' || m.make || '''s own dealer list: ' || s.name || ' now shows as an authorised ' || m.make || ' dealer (' || v_kind
        || ') on its store page and in our dealer directory. If it stops being one, take it off on the Authorised makes page of your '
        || 'dealer dashboard straight away.',
      '/dealer/makes', 'make-approved:' || m.id);
  elsif v_do = 'confirm' then
    update store_makes set checked_at = now(), checked_by = auth.uid(), note = v_note where id = m.id;
  elsif v_do = 'decline' then
    update store_makes set status = 'declined', ended_at = now(), ended_by = auth.uid(), ended_by_us = true, why = v_note where id = m.id;
    perform queue_notice(s.owner_id, 'seller', left('We couldn''t add ' || m.make || ' to your store', 200),
      'We couldn''t confirm ' || s.name || ' is an authorised ' || m.make || ' dealer (' || v_kind || '): ' || rtrim(v_note, '.!? ')
        || '. You can ask again with the page on ' || m.make || '''s website that lists your business, or contact us.',
      '/dealer/makes', 'make-declined:' || m.id);
  else
    update store_makes set status = 'removed', ended_at = now(), ended_by = auth.uid(), ended_by_us = true, why = v_note where id = m.id;
    perform queue_notice(s.owner_id, 'seller', left(m.make || ' is no longer shown on your store', 200),
      'We''ve taken ' || m.make || ' (' || v_kind || ') off ' || s.name || ': ' || rtrim(v_note, '.!? ') || '. It no longer shows as an '
        || 'authorised ' || m.make || ' dealer on its store page or in our dealer directory. Contact us if you''d like to talk about it.',
      '/dealer/makes', 'make-removed:' || m.id);
  end if;
  if v_do <> 'confirm' then
    perform store_activity_add(m.store_id, null, 'make_decision', jsonb_build_object('tyrebiter', true, 'decision', v_do, 'make', m.make, 'kind', v_kind));
  end if;
  return jsonb_build_object('slug', s.slug, 'status', (select status from store_makes where id = m.id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Tidying (the API's clock, daily): a make declined, taken back or taken off is deleted 12 months after
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_makes_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from store_makes where status in ('declined', 'cancelled', 'removed') and ended_at < now() - interval '12 months';
  get diagnostics n = row_count;
  return jsonb_build_object('makes', n);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The directory by make: a make's dealers, in Australia or in a state (migration 110's directory otherwise unchanged).
--    p_make is the make's address (dealer_make_slug()); with it, no suburb or kind. Each dealer comes with the makes it's
--    checked for; the page with the makes in its place (each with how many dealers), and the make asked for (null when
--    no store on show is checked for it: not found).
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.dealer_directory(text, text, text, text, int);
create or replace function public.dealer_directory(p_state text default null, p_town text default null, p_type text default null,
  p_q text default null, p_page int default 1, p_make text default null) returns jsonb
language sql stable set search_path = public as $$
  with arg as (
    select nullif(upper(btrim(coalesce(p_state, ''))), '') st, nullif(lower(btrim(coalesce(p_town, ''))), '') tw,
           nullif(lower(btrim(coalesce(p_type, ''))), '') ty, nullif(lower(btrim(coalesce(p_make, ''))), '') mk,
           nullif(left(lower(regexp_replace(btrim(coalesce(p_q, '')), '\s+', ' ', 'g')), 60), '') q,
           greatest(coalesce(p_page, 1), 1) pg, dealer_directory_per() per
  ),
  ok as (
    select * from arg
     where (st is null or st = any (array['QLD','NSW','VIC','WA','SA','TAS','ACT','NT']))
       and (ty is null or ty = any (selling_categories())) and (tw is null or st is not null)
       and (mk is null or (tw is null and ty is null and char_length(mk) <= 40 and mk ~ '^[a-z0-9]+(-[a-z0-9]+)*$'))
  ),
  d as (
    select s.id, s.slug, s.name, s.logo_path, s.colour, s.street, s.suburb, s.state, s.postcode, s.phone, dealer_town_slug(s.suburb) town, x.n, x.types,
           coalesce((select array_agg(distinct m.make_slug) from store_makes m where m.store_id = s.id and m.status = 'approved'), '{}'::text[]) makes
      from stores s
      cross join lateral (select count(*)::int n, coalesce(array_agg(distinct l.category) filter (where l.category is not null), '{}'::text[]) types
                            from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct') x
     where store_live(s)
  ),
  f as (
    select d.* from d, ok
     where (ok.st is null or d.state = ok.st) and (ok.tw is null or d.town = ok.tw) and (ok.ty is null or ok.ty = any (d.types))
       and (ok.mk is null or ok.mk = any (d.makes))
       and (ok.q is null or position(ok.q in lower(concat_ws(' ', d.name, d.street, d.suburb, d.state, d.postcode))) > 0)
  ),
  -- the makes checked on the stores on show (read as whoever asks: only those are seen)
  mm as (
    select m.store_id, m.make_slug slug, m.make, m.category, d.state from store_makes m join d on d.id = m.store_id where m.status = 'approved'
  )
  select case when not exists (select 1 from ok) then null else jsonb_build_object(
    'total', (select count(*) from f),
    'page', (select pg from ok),
    'per', (select per from ok),
    'pages', greatest(ceil((select count(*) from f)::numeric / (select per from ok))::int, 1),
    'dealers', coalesce((select jsonb_agg(jsonb_build_object('slug', y.slug, 'name', y.name, 'logo_path', y.logo_path, 'colour', y.colour,
          'street', y.street, 'suburb', y.suburb, 'state', y.state, 'postcode', y.postcode, 'phone', y.phone, 'listings', y.n,
          'makes', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'make', z.make, 'categories', z.cats) order by lower(z.make), z.slug)
                               from (select mm.slug, min(mm.make) make, jsonb_agg(mm.category order by array_position(dealer_make_categories(), mm.category)) cats
                                       from mm where mm.store_id = y.id group by mm.slug) z), '[]'::jsonb))
          order by lower(y.name), y.id)
        from (select f.* from f order by lower(f.name), f.id offset ((select pg from ok) - 1) * (select per from ok) limit (select per from ok)) y), '[]'::jsonb),
    'states', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'dealers', z.n) order by z.state)
        from (select d.state, count(*) n from d, ok where d.state is not null and (ok.ty is null or ok.ty = any (d.types))
                and (ok.mk is null or ok.mk = any (d.makes)) group by d.state) z), '[]'::jsonb),
    'towns', coalesce((select jsonb_agg(jsonb_build_object('slug', z.town, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.town)
        from (select d.town, mode() within group (order by d.suburb) name, count(*) n from d, ok
               where ok.st is not null and ok.mk is null and d.state = ok.st and d.town is not null group by d.town) z), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', z.t, 'dealers', z.n) order by z.t)
        from (select t, count(*) n from d, ok, unnest(d.types) t where ok.mk is null and (ok.st is null or d.state = ok.st) group by t) z), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.slug)
        from (select mm.slug, min(mm.make) name, count(distinct mm.store_id) n from mm, ok
               where ok.tw is null and ok.ty is null and (ok.st is null or mm.state = ok.st) group by mm.slug) z), '[]'::jsonb),
    'town', (select jsonb_build_object('slug', min(d.town), 'name', mode() within group (order by d.suburb), 'dealers', count(*))
               from d, ok where ok.tw is not null and d.state = ok.st and d.town = ok.tw having count(*) > 0),
    'make', (select jsonb_build_object('slug', min(mm.slug), 'name', min(mm.make), 'dealers', count(distinct mm.store_id))
               from mm, ok where ok.mk is not null and mm.slug = ok.mk having count(*) > 0)
  ) end
$$;

-- The whole directory in one (migration 110's), with each make (and each make in each state) and how many dealers
create or replace function public.dealer_directory_index() returns jsonb
language sql stable set search_path = public as $$
  with d as (
    select s.id, s.state, dealer_town_slug(s.suburb) town, s.suburb, x.types
      from stores s
      cross join lateral (select coalesce(array_agg(distinct l.category) filter (where l.category is not null), '{}'::text[]) types
                            from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct') x
     where store_live(s)
  ),
  mm as (
    select m.store_id, m.make_slug slug, m.make, d.state from store_makes m join d on d.id = m.store_id where m.status = 'approved'
  )
  select jsonb_build_object(
    'total', (select count(*) from d),
    'states', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'dealers', z.n) order by z.state)
        from (select state, count(*) n from d where state is not null group by state) z), '[]'::jsonb),
    'towns', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'slug', z.town, 'name', z.name, 'dealers', z.n) order by z.state, lower(z.name), z.town)
        from (select state, town, mode() within group (order by suburb) name, count(*) n from d where state is not null and town is not null group by state, town) z), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', z.t, 'dealers', z.n) order by z.t)
        from (select t, count(*) n from d, unnest(d.types) t group by t) z), '[]'::jsonb),
    'state_types', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'type', z.t, 'dealers', z.n) order by z.state, z.t)
        from (select state, t, count(*) n from d, unnest(d.types) t where state is not null group by state, t) z), '[]'::jsonb),
    'makes', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.slug)
        from (select slug, min(make) name, count(distinct store_id) n from mm group by slug) z), '[]'::jsonb),
    'make_states', coalesce((select jsonb_agg(jsonb_build_object('slug', z.slug, 'name', z.name, 'state', z.state, 'dealers', z.n)
                               order by lower(z.name), z.slug, z.state)
        from (select slug, state, min(make) name, count(distinct store_id) n from mm where state is not null group by slug, state) z), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The queue (migration 97): a make to check, within two business days of being asked for, and each one shown, a year
--    after it was last checked; while the store isn't suspended and its owner's account isn't deleted
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "risk": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "make": 2, "invoicing": 1, "cashout": 1}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'risk', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'make', 'invoicing', 'cashout'));

-- Everything members are waiting on our team for (migration 100's), and now authorised makes to check
create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (Community Watch): our own target, the next business day, or before the listing closes if sooner
  select 'report'::text, r.id::text, r.created_at, null::timestamptz,
         case when l.status = 'live' and l.ends_at > r.created_at
              then least(business_days_from(r.created_at, (d.j->>'report')::int), l.ends_at)
              else business_days_from(r.created_at, (d.j->>'report')::int) end,
         r.user_id,
         jsonb_build_object('type', r.type, 'details', left(r.details, 300), 'lot', r.lot_id, 'title', l.title,
                            'live', coalesce(l.status = 'live', false), 'ends_at', l.ends_at)
    from d, reports r left join lots l on l.id = r.lot_id
   where r.status = 'open'
  union all
  -- what the automatic checks flagged, or couldn't check (migration 98): the same target as a listing report; the member
  -- it's about is the seller, for a listing
  select 'check', c.id::text, c.checked_at, null,
         case when l.status = 'live' and l.ends_at > c.checked_at
              then least(business_days_from(c.checked_at, (d.j->>'check')::int), l.ends_at)
              else business_days_from(c.checked_at, (d.j->>'check')::int) end,
         case when c.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', c.kind, 'lot', c.lot_id, 'title', l.title, 'reasons', to_jsonb(c.reasons), 'note', c.note,
                            'photos', coalesce(cardinality(c.flagged_photos), 0), 'question', left(q.question, 200),
                            'qid', case when c.kind = 'question' then c.item end, 'failed', c.status = 'failed',
                            'live', l.status = 'live', 'ends_at', l.ends_at)
    from d, screen_checks c join lots l on l.id = c.lot_id
         left join lot_questions q on c.kind = 'question' and q.id::text = c.item
   where c.current and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null
     and case when c.kind = 'listing' then l.status in ('live', 'scheduled') else q.id is not null and q.status <> 'hidden' end
  union all
  -- patterns (migration 99): the same target as a listing report, or before the soonest live auction it's about closes;
  -- whose it is, and who the other member is
  select 'pattern', p.id::text, p.opened_at, null,
         case when (p.facts->>'ends_at')::timestamptz > p.opened_at
              then least(business_days_from(p.opened_at, (d.j->>'pattern')::int), (p.facts->>'ends_at')::timestamptz)
              else business_days_from(p.opened_at, (d.j->>'pattern')::int) end,
         p.user_id,
         jsonb_build_object('pattern', p.kind, 'facts', p.facts, 'member', p.user_id,
           'other', case when p.other_id is null then null else jsonb_build_object('id', p.other_id,
             'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''), 'member', (select n.name from member_names n where n.user_id = p.other_id)) end,
           'reopened', p.cleared_at is not null)
    from d, member_patterns p join profiles u on u.id = p.user_id left join profiles o on o.id = p.other_id
   where p.status = 'open' and u.deleted_at is null and not coalesce(u.suspended, false)
  union all
  -- dispute reports (migration 96): our team looks at both sides within 5 business days
  select 'dispute', t.id::text, t.created_at, null, business_days_from(t.created_at, (d.j->>'dispute')::int), t.buyer_id,
         jsonb_build_object('reason', t.reason, 'ref', i.ref, 'lot', t.lot_id, 'title', l.title,
           'answered', exists (select 1 from trade_dispute_messages m where m.dispute_id = t.id and m.role = 'seller'))
    from d, trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.status = 'open'
  union all
  -- feedback reports (migration 48): decided within 7 days (the marketplace terms, section 13); reported by the member
  -- the feedback is about
  select 'feedback', f.id::text, f.reported_at, null, f.reported_at + make_interval(days => (d.j->>'feedback')::int), f.to_id,
         jsonb_build_object('rating', f.rating, 'comment', f.comment, 'note', left(f.report_note, 300), 'lot', f.lot_id,
           'from', (select n.name from member_names n where n.user_id = f.from_id), 'from_role', f.from_role)
    from d, member_feedback f
   where f.reported_at is not null and f.report_done_at is null
  union all
  -- sales that fell through (migration 44): the buyer has 2 business days to give their side, then we decide
  select 'sale', p.id::text, p.created_at, business_days_from(p.created_at, 2),
         business_days_from(p.created_at, 2 + (d.j->>'sale')::int), p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open'
  union all
  -- messages through Contact us, which says we reply within 1 business day
  select 'message', c.id::text, c.created_at, null, business_days_from(c.created_at, (d.j->>'message')::int), c.user_id,
         jsonb_build_object('name', c.name, 'email', c.email, 'topic', c.topic, 'message', left(c.message, 300))
    from d, contact_messages c
   where c.status = 'new'
  union all
  -- stores asking to go live (migration 66): checked usually within two business days
  select 'store', s.id::text, coalesce(s.asked_at, s.updated_at), null,
         business_days_from(coalesce(s.asked_at, s.updated_at), (d.j->>'store')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence is not null)
    from d, stores s left join store_private p on p.store_id = s.id
   where s.approval = 'asked' and s.status <> 'suspended'
  union all
  -- a dealer's licence on a store that's approved, checked on the state's register as a new store is
  select 'licence', s.id::text, coalesce(p.licence_given_at, s.updated_at), null,
         business_days_from(coalesce(p.licence_given_at, s.updated_at), (d.j->>'licence')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence, 'state', p.dealer_licence_state)
    from d, stores s join store_private p on p.store_id = s.id
   where s.approval = 'approved' and s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null
  union all
  -- authorised makes (migration 111): a make a business asked us to show, checked on the maker's own dealer list within two
  -- business days, and each one shown, checked again a year after it was last checked
  select 'make', m.id::text, case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, null,
         business_days_from(case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, (d.j->>'make')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'make', m.make, 'category', m.category,
           'kind', dealer_make_kind(m.category), 'link', m.link, 'again', m.status = 'approved', 'checked_at', m.checked_at)
    from d, store_makes m join stores s on s.id = m.store_id join profiles u on u.id = s.owner_id
   where (m.status = 'asked' or (m.status = 'approved' and m.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day; with what to look at first (migration 99)
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount, 'held', w.held_at is not null, 'held_reason', w.held_reason,
           'risks', cashout_risks(w.id))
    from d, balance_withdrawals w
   where w.status = 'requested'
  union all
  -- a member at high risk (migration 100) with no pattern of theirs in the queue already: the next business day from when
  -- it went high, or from when it went up again after someone said it looked fine
  select 'risk', r.user_id::text, case when r.seen_at is null then r.high_since else r.rose_at end, null,
         business_days_from(case when r.seen_at is null then r.high_since else r.rose_at end, (d.j->>'risk')::int), r.user_id,
         jsonb_build_object('score', r.score, 'level', r.level, 'reasons', r.reasons, 'again', r.seen_at is not null)
    from d, member_risks r join profiles u on u.id = r.user_id
   where r.level = 'high' and (r.seen_at is null or r.score > r.seen_score)
     and u.deleted_at is null and not coalesce(u.suspended, false)
     and not exists (select 1 from member_patterns mp where mp.user_id = r.user_id and mp.status = 'open')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- anyone's: the words, and the directory (read with the caller's rights: only stores on show) and a store's page
  foreach f in array array['public.dealer_make_categories()', 'public.dealer_make_kind(text)', 'public.dealer_make_slug(text)', 'public.store_makes_max()',
    'public.dealer_directory(text, text, text, text, int, text)', 'public.dealer_directory_index()', 'public.store_page(text)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
  -- the server's own
  foreach f in array array['public.store_makes_shown(bigint)', 'public.store_makes_prune()', 'public.queue_items()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- a member's own (the business's owner and managers), and our team's, each checked inside
  foreach f in array array['public.store_makes()', 'public.store_makes_ask(jsonb)', 'public.store_makes_cancel(bigint)',
    'public.store_makes_remove(bigint)', 'public.admin_store_make(bigint, text, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
