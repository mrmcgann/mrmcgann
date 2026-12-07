-- Store pages for businesses (Rory's decision, 7 December 2026; register section 26): a business can pay for its own
-- branded page on Tyrebiter (its name, logo, banner, colour, about, contact details and every listing it has live), by
-- the month ($199 including GST unless settings say otherwise; selling.store_price). Listings in a store pay their
-- listing fees like anyone's. A licensed motor dealer can have a store: its licence is shown only once our team has
-- checked it on the state's public register.
--
-- The store is the business's own advertising: what it says is its responsibility, and a store changes nothing about
-- how buying works (the buyer still pays the seller directly; the seller is the business).

update public.settings set value = value || jsonb_build_object('store_price', 199) where key = 'selling' and not (value ? 'store_price');

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Stores (public while paid for) and what only the owner and our team see
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.stores (
  id bigint generated always as identity primary key,
  owner_id uuid not null unique references public.profiles(id),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  name text not null check (char_length(name) between 2 and 60),
  tagline text check (char_length(tagline) <= 90),
  about text check (char_length(about) <= 2000),
  logo_path text,
  banner_path text,
  colour text not null default '#1D1D1F' check (colour ~ '^#[0-9A-Fa-f]{6}$'),
  phone text check (phone ~ '^[0-9 +()]{8,20}$'),
  website text check (website ~ '^https://[^\s]{4,200}$'),
  suburb text check (char_length(suburb) <= 60),
  state text check (state in ('QLD','NSW','VIC','WA','SA','TAS','ACT','NT')),
  abn text,
  licence text,                       -- shown only once our team has checked it on the state's register
  status text not null default 'draft' check (status in ('draft', 'active', 'suspended')),
  paid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stores_live on public.stores (paid_until) where status = 'active';
alter table public.stores enable row level security;
drop policy if exists stores_public on public.stores;
create policy stores_public on public.stores for select
  using ((status = 'active' and paid_until > now()) or owner_id = (select auth.uid()) or (select public.is_admin()));

create table if not exists public.store_private (
  store_id bigint primary key references public.stores(id) on delete cascade,
  dealer_licence text check (char_length(dealer_licence) <= 40),
  dealer_licence_state text check (dealer_licence_state in ('QLD','NSW','VIC','WA','SA','TAS','ACT','NT')),
  licence_checked_at timestamptz,
  licence_checked_by uuid,
  stripe_customer text,
  stripe_subscription text unique,
  cancel_at timestamptz,
  note text
);
alter table public.store_private enable row level security;
drop policy if exists store_private_own on public.store_private;
create policy store_private_own on public.store_private for select
  using (exists (select 1 from public.stores s where s.id = store_id and s.owner_id = (select auth.uid())) or (select public.is_admin()));

create table if not exists public.store_payments (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id),
  amount numeric(12,2) not null check (amount >= 0),
  gst numeric(12,2) not null,
  period_start timestamptz,
  period_end timestamptz,
  stripe_invoice text unique,
  status text not null default 'paid' check (status in ('paid', 'refunded')),
  paid_at timestamptz not null default now()
);
create index if not exists store_payments_store on public.store_payments (store_id, paid_at desc);
alter table public.store_payments enable row level security;
drop policy if exists store_payments_own on public.store_payments;
create policy store_payments_own on public.store_payments for select
  using (exists (select 1 from public.stores s where s.id = store_id and s.owner_id = (select auth.uid())) or (select public.is_admin()));

do $$
declare t text; k text;
begin
  for t, k in select * from (values ('stores', 'id'), ('store_private', 'store_id'), ('store_payments', 'id')) v(t, k) loop
    execute format('drop trigger if exists zz_audit_admin on public.%I', t);
    execute format('create trigger zz_audit_admin after insert or update or delete on public.%I for each row execute function public.audit_admin_write(%L)', t, k);
  end loop;
end $$;

-- Public images: logos and banners, metadata removed by the server before they're stored
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('store-images', 'store-images', true, 1048576, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

-- A store is on show: active, and paid for
create or replace function public.store_live(s public.stores) returns boolean
language sql stable as $$ select s.status = 'active' and s.paid_until is not null and s.paid_until > now() $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The owner sets it up: a business (an ABN and its name on the account) with a verified ID
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); pr record; v_id bigint; v_slug text := lower(trim(coalesce(p->>'slug', ''))); v_old stores%rowtype;
  v_name text := trim(coalesce(p->>'name', '')); v_lic text := nullif(trim(coalesce(p->>'dealer_licence', '')), '');
  v_lic_state text := nullif(upper(trim(coalesce(p->>'dealer_licence_state', ''))), '');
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
  select * into v_old from stores where owner_id = v_uid;
  if found then
    if v_old.status = 'suspended' then raise exception 'store_suspended'; end if;
    if v_old.slug <> v_slug and v_old.paid_until is not null then raise exception 'slug_fixed:the web address can''t change once the store has gone live'; end if;
    if exists (select 1 from stores where slug = v_slug and id <> v_old.id) then raise exception 'slug_taken:that web address is taken'; end if;
    update stores set slug = v_slug, name = v_name, tagline = nullif(trim(coalesce(p->>'tagline', '')), ''), about = nullif(trim(coalesce(p->>'about', '')), ''),
           colour = coalesce(nullif(p->>'colour', ''), colour), phone = nullif(trim(coalesce(p->>'phone', '')), ''), website = nullif(trim(coalesce(p->>'website', '')), ''),
           suburb = nullif(trim(coalesce(p->>'suburb', '')), ''), state = nullif(upper(trim(coalesce(p->>'state', ''))), ''), abn = pr.abn,
           logo_path = case when p ? 'logo_path' then nullif(p->>'logo_path', '') else logo_path end,
           banner_path = case when p ? 'banner_path' then nullif(p->>'banner_path', '') else banner_path end, updated_at = now()
     where id = v_old.id returning id into v_id;
    -- a changed licence is checked again before it's shown
    if (select coalesce(dealer_licence, '') || coalesce(dealer_licence_state, '') from store_private where store_id = v_id) is distinct from coalesce(v_lic, '') || coalesce(v_lic_state, '') then
      update store_private set dealer_licence = v_lic, dealer_licence_state = v_lic_state, licence_checked_at = null, licence_checked_by = null where store_id = v_id;
      update stores set licence = null where id = v_id;
    end if;
  else
    if exists (select 1 from stores where slug = v_slug) then raise exception 'slug_taken:that web address is taken'; end if;
    insert into stores (owner_id, slug, name, tagline, about, colour, phone, website, suburb, state, abn, logo_path, banner_path)
    values (v_uid, v_slug, v_name, nullif(trim(coalesce(p->>'tagline', '')), ''), nullif(trim(coalesce(p->>'about', '')), ''), coalesce(nullif(p->>'colour', ''), '#1D1D1F'),
            nullif(trim(coalesce(p->>'phone', '')), ''), nullif(trim(coalesce(p->>'website', '')), ''), nullif(trim(coalesce(p->>'suburb', '')), ''),
            nullif(upper(trim(coalesce(p->>'state', ''))), ''), pr.abn, nullif(p->>'logo_path', ''), nullif(p->>'banner_path', ''))
    returning id into v_id;
    insert into store_private (store_id, dealer_licence, dealer_licence_state) values (v_id, v_lic, v_lic_state);
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Paying by the month (Stripe's subscriptions; the server records what Stripe says)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.record_store_payment(p_store bigint, p_amount numeric, p_invoice text, p_start timestamptz, p_end timestamptz,
  p_customer text default null, p_subscription text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; s stores%rowtype;
begin
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select id into v_id from store_payments where stripe_invoice = p_invoice;
  if v_id is not null then return v_id; end if;
  insert into store_payments (store_id, amount, gst, period_start, period_end, stripe_invoice)
  values (p_store, p_amount, round(p_amount / 11, 2), p_start, p_end, p_invoice) returning id into v_id;
  -- a few days' grace past the month, for the next payment to come through
  update stores set status = case when status = 'suspended' then status else 'active' end,
         paid_until = greatest(coalesce(paid_until, now()), coalesce(p_end, now() + interval '1 month') + interval '3 days'), updated_at = now()
   where id = p_store;
  update store_private set stripe_customer = coalesce(p_customer, stripe_customer), stripe_subscription = coalesce(p_subscription, stripe_subscription), cancel_at = null
   where store_id = p_store;
  if s.paid_until is null then
    perform queue_notice(s.owner_id, 'seller', 'Your store is live', 'Your store, ' || s.name || ', is live at tyrebiter.com.au/stores/' || s.slug
      || '. Your listings show there, with your branding. Your tax invoice is on your store page.', '/stores/' || s.slug, 'store-live:' || p_store);
  end if;
  return v_id;
end $$;

-- The owner stopped paying (or cancelled): it stays up until the end of what's paid for
create or replace function public.store_cancelled(p_subscription text, p_until timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_store bigint;
begin
  select store_id into v_store from store_private where stripe_subscription = p_subscription;
  if v_store is null then return false; end if;
  update store_private set cancel_at = coalesce(p_until, now()) where store_id = v_store;
  update stores set paid_until = least(coalesce(paid_until, now()), coalesce(p_until, now()) + interval '3 days'), updated_at = now() where id = v_store;
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Our team: check a dealer's licence on the state's register (then it's shown), suspend or reinstate
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store(p_store bigint, p_action text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select * into pv from store_private where store_id = p_store;
  if p_action = 'licence_ok' then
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Beside a listing: the seller's store, when they have one on show (lot_seller_card gains it), and on a profile
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_seller_card(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when l.id is null or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null
              or l.status not in ('live', 'referred', 'offers', 'sold', 'passed') then null
    else jsonb_build_object('name', n.name, 'since', p.created_at, 'id_verified', p.id_status = 'verified', 'business', l.seller_type = 'business',
      'summary', feedback_summary(l.seller_id),
      'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'logo_path', s.logo_path, 'colour', s.colour, 'licence', s.licence)
                  from stores s where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- A store's page: the store, the owner's record, their live listings
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at',
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what (lot_seller_card and store_page are public; the allowlist gains store_page)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page']
$$;
revoke all on function public.store_save(jsonb) from public, anon;
grant execute on function public.store_save(jsonb) to authenticated, service_role;
revoke all on function public.record_store_payment(bigint, numeric, text, timestamptz, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.record_store_payment(bigint, numeric, text, timestamptz, timestamptz, text, text) to service_role;
revoke all on function public.store_cancelled(text, timestamptz) from public, anon, authenticated;
grant execute on function public.store_cancelled(text, timestamptz) to service_role;
revoke all on function public.admin_store(bigint, text, text) from public, anon;
grant execute on function public.admin_store(bigint, text, text) to authenticated, service_role;
grant execute on function public.lot_seller_card(bigint) to anon, authenticated, service_role;
grant execute on function public.store_page(text) to anon, authenticated, service_role;
