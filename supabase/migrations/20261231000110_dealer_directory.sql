-- The dealer directory, the Trade Me way (Rory, 22 December 2026, "Okay next" after other locations; register section 63;
-- docs/ecosystem-plan.md, stage 2): Trade Me Motors' Dealer Directory ("Vehicle Dealer Directory", "Car Dealers in Te
-- Rapa"): every dealer by region and town, each with its name, address, phone numbers and how many it has in stock, A to
-- Z, 24 a page, searched by region and by name; and its "Dealer Types" (boat dealers, motorcycle dealers). Here every
-- business with a store on show is listed by name (nobody pays to be higher), under its state and its suburb, and among a
-- kind of dealer while it has that kind for sale (a business with a boat live is among the boat dealers).
--
-- A store's address was its suburb and state. Its owner can add its street address and postcode on Your store now (both
-- optional, shown on its store page and in the directory: a business run from home leaves them out). A suburb is written
-- in letters (and as a name: "yatala" is Yatala), so each one makes one page of the directory.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A store's street address and postcode
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists street text, add column if not exists postcode text;
alter table public.stores drop constraint if exists stores_street;
alter table public.stores add constraint stores_street
  check (street is null or (char_length(street) between 3 and 100 and street ~ '^[A-Za-z0-9][A-Za-z0-9 ,.''’/&#-]*$'));
alter table public.stores drop constraint if exists stores_postcode;
alter table public.stores add constraint stores_postcode check (postcode is null or postcode ~ '^[0-9]{4}$');

-- Which postcodes are in which state: Australia Post's prescribed ranges (post office boxes and large users included),
-- and the border postcodes it shares across a state line (a locality sent through a post office over the border: Barooga
-- NSW is 3644, Alpurrurulam NT 4825, Tharwa ACT 2620). postcodeFits() and POSTCODE_RANGES, POSTCODE_ALSO in
-- src/lib/stores.ts, held to these by unit directory.
create or replace function public.postcode_state_ok(p_postcode text, p_state text) returns boolean
language plpgsql immutable as $$
declare v int; s text := upper(btrim(coalesce(p_state, '')));
begin
  if coalesce(p_postcode, '') !~ '^[0-9]{4}$' then return false; end if;
  if (p_postcode, s) in (('0872', 'SA'), ('0872', 'WA'), ('2406', 'QLD'), ('2611', 'NSW'), ('2618', 'NSW'), ('2620', 'ACT'), ('3500', 'NSW'),
      ('3585', 'NSW'), ('3586', 'NSW'), ('3644', 'NSW'), ('3691', 'NSW'), ('3707', 'NSW'), ('4377', 'NSW'), ('4380', 'NSW'), ('4383', 'NSW'),
      ('4385', 'NSW'), ('4825', 'NT'), ('6743', 'NT')) then
    return true;
  end if;
  v := p_postcode::int;
  return coalesce(case s
    when 'NSW' then v between 1000 and 2599 or v between 2619 and 2899 or v between 2921 and 2999
    when 'ACT' then v between 200 and 299 or v between 2600 and 2618 or v between 2900 and 2920
    when 'VIC' then v between 3000 and 3999 or v between 8000 and 8999
    when 'QLD' then v between 4000 and 4999 or v between 9000 and 9999
    when 'SA' then v between 5000 and 5999
    when 'WA' then v between 6000 and 6999
    when 'TAS' then v between 7000 and 7999
    when 'NT' then v between 800 and 999
  end, false);
end $$;

-- A suburb as the directory's address has it: "Mount Gravatt East" is mount-gravatt-east, "O'Connor" oconnor. townSlug()
-- in src/lib/dealerDirectory.ts says the same.
create or replace function public.dealer_town_slug(p text) returns text
language sql immutable as $$
  select nullif(btrim(regexp_replace(regexp_replace(lower(coalesce(p, '')), '[''’]', '', 'g'), '[^a-z0-9]+', '-', 'g'), '-'), '')
$$;

-- How many dealers a page of the directory shows (Trade Me's 24; DIRECTORY_PER)
create or replace function public.dealer_directory_per() returns int language sql immutable as $$ select 24 $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Saving a store: its suburb in words, and its street address and postcode, each checked
-- ---------------------------------------------------------------------------------------------------------------------
-- Migration 67's store_save(), with the address. The street address needs the suburb and state, and the postcode the
-- state it's in. A form that doesn't send them (the first website's) keeps the ones saved while the suburb and state it
-- sends are the same (a new suburb or state drops them, rather than show a wrong address).
create or replace function public.store_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); pr record; v_id bigint; v_slug text := lower(trim(coalesce(p->>'slug', ''))); v_old stores%rowtype;
  v_name text := trim(coalesce(p->>'name', '')); v_lic text := nullif(trim(coalesce(p->>'dealer_licence', '')), '');
  v_lic_state text := nullif(upper(trim(coalesce(p->>'dealer_licence_state', ''))), '');
  v_pages jsonb; v_promos jsonb; v_asked boolean := false;
  v_stats boolean := case when jsonb_typeof(p->'stats_email') = 'boolean' then (p->>'stats_email')::boolean end;
  v_suburb text := nullif(btrim(regexp_replace(coalesce(p->>'suburb', ''), '\s+', ' ', 'g')), '');
  v_state text := nullif(upper(trim(coalesce(p->>'state', ''))), '');
  v_street text := nullif(btrim(regexp_replace(coalesce(p->>'street', ''), '\s+', ' ', 'g')), '');
  v_postcode text := nullif(regexp_replace(coalesce(p->>'postcode', ''), '\s', '', 'g'), '');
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
  -- where it is (the directory's address): the suburb in words, the street with its suburb and state, the postcode in its state
  if v_suburb is not null and v_suburb !~ '^[A-Za-z][A-Za-z ''’.-]{1,59}$' then
    raise exception 'bad_suburb:check the suburb: letters, spaces, apostrophes and dashes only';
  end if;
  -- one typed all in small letters or all in capitals is written as a name ("yatala" and "YATALA" are Yatala)
  if v_suburb in (lower(v_suburb), upper(v_suburb)) then v_suburb := initcap(v_suburb); end if;
  if p ? 'street' and v_street is not null then
    if char_length(v_street) < 3 or char_length(v_street) > 100 then raise exception 'bad_street:the street address is 3 to 100 characters'; end if;
    if has_contact_details(v_street) then raise exception 'no_contact_details:put your phone number and website in their own boxes, not the street address'; end if;
    if v_street !~ '^[A-Za-z0-9][A-Za-z0-9 ,.''’/&#-]*$' then
      raise exception 'bad_street:check the street address: letters, numbers, spaces and , . '' / & # - only';
    end if;
    if v_suburb is null or v_state is null then raise exception 'bad_street:add the suburb and state with the street address'; end if;
  end if;
  if p ? 'postcode' and v_postcode is not null then
    if v_postcode !~ '^[0-9]{4}$' then raise exception 'bad_postcode:the postcode is 4 numbers'; end if;
    if v_state is null then raise exception 'bad_postcode:choose the state with the postcode'; end if;
    if not postcode_state_ok(v_postcode, v_state) then raise exception 'bad_postcode:that postcode isn''t in %', ship_place(v_state); end if;
  end if;
  if p ? 'pages' then v_pages := store_pages_clean(p->'pages'); end if;
  if p ? 'promos' then v_promos := store_promos_clean(p->'promos', v_uid); end if;
  select * into v_old from stores where owner_id = v_uid;
  if found then
    if v_old.status = 'suspended' then raise exception 'store_suspended'; end if;
    if v_old.slug <> v_slug and v_old.paid_until is not null then raise exception 'slug_fixed:the web address can''t change once the store has gone live'; end if;
    if exists (select 1 from stores where slug = v_slug and id <> v_old.id) then raise exception 'slug_taken:that web address is taken'; end if;
    -- the street address and postcode it keeps when the form doesn't send them, while its suburb and state stay the same
    if not p ? 'street' then
      v_street := case when v_suburb is not null and lower(v_suburb) = lower(coalesce(v_old.suburb, '')) and v_state = v_old.state then v_old.street end;
    end if;
    if not p ? 'postcode' then
      v_postcode := case when v_suburb is not null and lower(v_suburb) = lower(coalesce(v_old.suburb, '')) and v_state = v_old.state
                          and postcode_state_ok(v_old.postcode, v_state) then v_old.postcode end;
    end if;
    v_asked := v_old.approval = 'declined';
    update stores set slug = v_slug, name = v_name, tagline = nullif(trim(coalesce(p->>'tagline', '')), ''), about = nullif(trim(coalesce(p->>'about', '')), ''),
           colour = coalesce(nullif(p->>'colour', ''), colour), phone = nullif(trim(coalesce(p->>'phone', '')), ''), website = nullif(trim(coalesce(p->>'website', '')), ''),
           suburb = v_suburb, state = v_state, street = v_street, postcode = v_postcode, abn = pr.abn,
           logo_path = case when p ? 'logo_path' then nullif(p->>'logo_path', '') else logo_path end,
           banner_path = case when p ? 'banner_path' then nullif(p->>'banner_path', '') else banner_path end,
           pages = coalesce(v_pages, pages), promos = coalesce(v_promos, promos), stats_email = coalesce(v_stats, stats_email),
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
    insert into stores (owner_id, slug, name, tagline, about, colour, phone, website, suburb, state, street, postcode, abn, logo_path, banner_path, pages, promos,
                        stats_email, approval, asked_at)
    values (v_uid, v_slug, v_name, nullif(trim(coalesce(p->>'tagline', '')), ''), nullif(trim(coalesce(p->>'about', '')), ''), coalesce(nullif(p->>'colour', ''), '#1D1D1F'),
            nullif(trim(coalesce(p->>'phone', '')), ''), nullif(trim(coalesce(p->>'website', '')), ''), v_suburb, v_state,
            case when p ? 'street' then v_street end, case when p ? 'postcode' then v_postcode end,
            pr.abn, nullif(p->>'logo_path', ''), nullif(p->>'banner_path', ''), coalesce(v_pages, '[]'::jsonb),
            coalesce(v_promos, '[]'::jsonb), coalesce(v_stats, true), 'asked', now())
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
-- 3. The directory: every store on show, A to Z, by state, suburb and kind, searched by its name or where it is
-- ---------------------------------------------------------------------------------------------------------------------
-- One page of it (p_page, 24 a page): each dealer's name, logo, colour, address, phone and how many listings it has live,
-- how many in all, and to narrow it the states (each with how many, of the kind asked), the suburbs in the state asked
-- and the kinds there. The suburb asked for comes back by name (as most of its stores write it), or null when no store on
-- show is there. Null for a state or kind there isn't, or a suburb without its state. Read as whoever asks (the public:
-- only stores on show are counted).
create or replace function public.dealer_directory(p_state text default null, p_town text default null, p_type text default null,
  p_q text default null, p_page int default 1) returns jsonb
language sql stable set search_path = public as $$
  with arg as (
    select nullif(upper(btrim(coalesce(p_state, ''))), '') st, nullif(lower(btrim(coalesce(p_town, ''))), '') tw,
           nullif(lower(btrim(coalesce(p_type, ''))), '') ty,
           nullif(left(lower(regexp_replace(btrim(coalesce(p_q, '')), '\s+', ' ', 'g')), 60), '') q,
           greatest(coalesce(p_page, 1), 1) pg, dealer_directory_per() per
  ),
  ok as (
    select * from arg
     where (st is null or st = any (array['QLD','NSW','VIC','WA','SA','TAS','ACT','NT']))
       and (ty is null or ty = any (selling_categories())) and (tw is null or st is not null)
  ),
  d as (
    select s.id, s.slug, s.name, s.logo_path, s.colour, s.street, s.suburb, s.state, s.postcode, s.phone, dealer_town_slug(s.suburb) town, x.n, x.types
      from stores s
      cross join lateral (select count(*)::int n, coalesce(array_agg(distinct l.category) filter (where l.category is not null), '{}'::text[]) types
                            from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct') x
     where store_live(s)
  ),
  f as (
    select d.* from d, ok
     where (ok.st is null or d.state = ok.st) and (ok.tw is null or d.town = ok.tw) and (ok.ty is null or ok.ty = any (d.types))
       and (ok.q is null or position(ok.q in lower(concat_ws(' ', d.name, d.street, d.suburb, d.state, d.postcode))) > 0)
  )
  select case when not exists (select 1 from ok) then null else jsonb_build_object(
    'total', (select count(*) from f),
    'page', (select pg from ok),
    'per', (select per from ok),
    'pages', greatest(ceil((select count(*) from f)::numeric / (select per from ok))::int, 1),
    'dealers', coalesce((select jsonb_agg(jsonb_build_object('slug', y.slug, 'name', y.name, 'logo_path', y.logo_path, 'colour', y.colour,
          'street', y.street, 'suburb', y.suburb, 'state', y.state, 'postcode', y.postcode, 'phone', y.phone, 'listings', y.n) order by lower(y.name), y.id)
        from (select f.* from f order by lower(f.name), f.id offset ((select pg from ok) - 1) * (select per from ok) limit (select per from ok)) y), '[]'::jsonb),
    'states', coalesce((select jsonb_agg(jsonb_build_object('state', z.state, 'dealers', z.n) order by z.state)
        from (select d.state, count(*) n from d, ok where d.state is not null and (ok.ty is null or ok.ty = any (d.types)) group by d.state) z), '[]'::jsonb),
    'towns', coalesce((select jsonb_agg(jsonb_build_object('slug', z.town, 'name', z.name, 'dealers', z.n) order by lower(z.name), z.town)
        from (select d.town, mode() within group (order by d.suburb) name, count(*) n from d, ok
               where ok.st is not null and d.state = ok.st and d.town is not null group by d.town) z), '[]'::jsonb),
    'types', coalesce((select jsonb_agg(jsonb_build_object('type', z.t, 'dealers', z.n) order by z.t)
        from (select t, count(*) n from d, ok, unnest(d.types) t where ok.st is null or d.state = ok.st group by t) z), '[]'::jsonb),
    'town', (select jsonb_build_object('slug', min(d.town), 'name', mode() within group (order by d.suburb), 'dealers', count(*))
               from d, ok where ok.tw is not null and d.state = ok.st and d.town = ok.tw having count(*) > 0)
  ) end
$$;

-- The whole directory in one: how many, each state, each suburb (in its state), each kind, and each kind in each state,
-- each with how many dealers. For the "All dealer categories" page and the sitemap.
create or replace function public.dealer_directory_index() returns jsonb
language sql stable set search_path = public as $$
  with d as (
    select s.state, dealer_town_slug(s.suburb) town, s.suburb, x.types
      from stores s
      cross join lateral (select coalesce(array_agg(distinct l.category) filter (where l.category is not null), '{}'::text[]) types
                            from lots l where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct') x
     where store_live(s)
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
        from (select state, t, count(*) n from d, unnest(d.types) t where state is not null group by state, t) z), '[]'::jsonb))
$$;

-- The sitemap's rows (migration 60's) with the directory's pages
create or replace function public.sitemap_rows(p_sold_days int default 548) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'updated_at', l.updated_at, 'status', l.status, 'category', l.category,
        'state', l.state, 'cover_path', l.cover_path, 'make', l.make, 'model', l.model, 'sold_price', l.sold_price) order by l.id desc)
      from (select id, updated_at, status, category, state, cover_path, make, model, sold_price from lots
             where status in ('live', 'offers', 'referred') or (status = 'sold' and ends_at >= now() - make_interval(days => greatest(coalesce(p_sold_days, 548), 0)))
             order by id desc limit 45000) l), '[]'::jsonb),
    'stores', coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'updated_at', s.updated_at) order by s.slug)
      from stores s where store_live(s)), '[]'::jsonb),
    'directory', dealer_directory_index())
$$;

do $$
declare f text;
begin
  -- anyone's: the directory is public, read with the caller's rights (only stores on show), and its helpers are words
  foreach f in array array['public.postcode_state_ok(text, text)', 'public.dealer_town_slug(text)', 'public.dealer_directory_per()',
    'public.dealer_directory(text, text, text, text, int)', 'public.dealer_directory_index()', 'public.sitemap_rows(int)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
end $$;
