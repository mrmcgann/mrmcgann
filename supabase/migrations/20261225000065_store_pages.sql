-- A store's own pages, the way Trade Me Stores' help panel works (Rory, 18 December 2026: "look at Trademe carefully and
-- their stores"; register section 26): up to five short pages of the business's own words beside its contact details,
-- such as its opening hours, payment and pick-up, delivery, and warranty and returns. Plain text, shown as the business
-- wrote it: like everything else on a store, what the pages say is the business's own (Terms "Stores", website terms).

alter table public.stores add column if not exists pages jsonb not null default '[]'::jsonb;
alter table public.stores drop constraint if exists stores_pages_shape;
alter table public.stores add constraint stores_pages_shape check (jsonb_typeof(pages) = 'array' and jsonb_array_length(pages) <= 5);

-- The pages as given, checked and tidied (storeProblem() in src/lib/stores.ts checks them first): each a title of 2 to 40
-- characters and what it says, 1 to 3,000; at most five; no two with the same title.
create or replace function public.store_pages_clean(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare v jsonb := '[]'::jsonb; e jsonb; t text; b text; seen text[] := '{}';
begin
  if p is null or jsonb_typeof(p) = 'null' then return v; end if;
  if jsonb_typeof(p) <> 'array' then raise exception 'bad_pages:your store''s pages didn''t come through, so try again'; end if;
  if jsonb_array_length(p) > 5 then raise exception 'too_many_pages:a store has up to 5 pages'; end if;
  for e in select value from jsonb_array_elements(p) loop
    t := regexp_replace(case when jsonb_typeof(e->'title') = 'string' then e->>'title' else '' end, '^\s+|\s+$', '', 'g');
    b := regexp_replace(case when jsonb_typeof(e->'body') = 'string' then e->>'body' else '' end, '^\s+|\s+$', '', 'g');
    if char_length(t) < 2 or char_length(t) > 40 then raise exception 'bad_page_title:each page''s title is 2 to 40 characters'; end if;
    if char_length(b) < 1 or char_length(b) > 3000 then raise exception 'bad_page_body:each page says something, in up to 3,000 characters'; end if;
    if lower(t) = any(seen) then raise exception 'page_twice:two of your pages have the same title'; end if;
    seen := seen || lower(t);
    v := v || jsonb_build_array(jsonb_build_object('title', t, 'body', b));
  end loop;
  return v;
end $$;
revoke all on function public.store_pages_clean(jsonb) from public, anon, authenticated;
grant execute on function public.store_pages_clean(jsonb) to service_role;

-- store_save() (migration 49) keeps its rules and takes the pages too: given, they replace the store's; not given, they stay.
create or replace function public.store_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); pr record; v_id bigint; v_slug text := lower(trim(coalesce(p->>'slug', ''))); v_old stores%rowtype;
  v_name text := trim(coalesce(p->>'name', '')); v_lic text := nullif(trim(coalesce(p->>'dealer_licence', '')), '');
  v_lic_state text := nullif(upper(trim(coalesce(p->>'dealer_licence_state', ''))), '');
  v_pages jsonb;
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
  select * into v_old from stores where owner_id = v_uid;
  if found then
    if v_old.status = 'suspended' then raise exception 'store_suspended'; end if;
    if v_old.slug <> v_slug and v_old.paid_until is not null then raise exception 'slug_fixed:the web address can''t change once the store has gone live'; end if;
    if exists (select 1 from stores where slug = v_slug and id <> v_old.id) then raise exception 'slug_taken:that web address is taken'; end if;
    update stores set slug = v_slug, name = v_name, tagline = nullif(trim(coalesce(p->>'tagline', '')), ''), about = nullif(trim(coalesce(p->>'about', '')), ''),
           colour = coalesce(nullif(p->>'colour', ''), colour), phone = nullif(trim(coalesce(p->>'phone', '')), ''), website = nullif(trim(coalesce(p->>'website', '')), ''),
           suburb = nullif(trim(coalesce(p->>'suburb', '')), ''), state = nullif(upper(trim(coalesce(p->>'state', ''))), ''), abn = pr.abn,
           logo_path = case when p ? 'logo_path' then nullif(p->>'logo_path', '') else logo_path end,
           banner_path = case when p ? 'banner_path' then nullif(p->>'banner_path', '') else banner_path end,
           pages = coalesce(v_pages, pages), updated_at = now()
     where id = v_old.id returning id into v_id;
    -- a changed licence is checked again before it's shown
    if (select coalesce(dealer_licence, '') || coalesce(dealer_licence_state, '') from store_private where store_id = v_id) is distinct from coalesce(v_lic, '') || coalesce(v_lic_state, '') then
      update store_private set dealer_licence = v_lic, dealer_licence_state = v_lic_state, licence_checked_at = null, licence_checked_by = null where store_id = v_id;
      update stores set licence = null where id = v_id;
    end if;
  else
    if exists (select 1 from stores where slug = v_slug) then raise exception 'slug_taken:that web address is taken'; end if;
    insert into stores (owner_id, slug, name, tagline, about, colour, phone, website, suburb, state, abn, logo_path, banner_path, pages)
    values (v_uid, v_slug, v_name, nullif(trim(coalesce(p->>'tagline', '')), ''), nullif(trim(coalesce(p->>'about', '')), ''), coalesce(nullif(p->>'colour', ''), '#1D1D1F'),
            nullif(trim(coalesce(p->>'phone', '')), ''), nullif(trim(coalesce(p->>'website', '')), ''), nullif(trim(coalesce(p->>'suburb', '')), ''),
            nullif(upper(trim(coalesce(p->>'state', ''))), ''), pr.abn, nullif(p->>'logo_path', ''), nullif(p->>'banner_path', ''), coalesce(v_pages, '[]'::jsonb))
    returning id into v_id;
    insert into store_private (store_id, dealer_licence, dealer_licence_state) values (v_id, v_lic, v_lic_state);
  end if;
  return v_id;
end $$;
revoke all on function public.store_save(jsonb) from public, anon;
grant execute on function public.store_save(jsonb) to authenticated, service_role;
