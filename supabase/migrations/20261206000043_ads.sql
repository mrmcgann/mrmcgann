-- Advertising we place ourselves (register section 24). Rory's decision (6 December 2026): private placements only to
-- start: no ad network, no outside scripts, no cookies. Banners go in five spots, where Trade Me puts its display ads:
--   home    the home page, under the search and the truck types (970x250 on a wide screen, 728x90, 300x250 on a phone)
--   search  between the trucks in search results and auction pages (728x90, or 300x250 on a phone)
--   rail    beside search results on wide screens (300x600)
--   lot     a truck's page, under its questions, well away from the bid box (728x90, or 300x250)
--   watch   the watchlist, under your trucks (728x90, or 300x250)
-- A spot shows a paid banner (an advertiser who pays us), else one of our own promotions, else, where staff have chosen
-- it, an "Ad space" card that links to /advertise; else nothing. Each banner is an image for every size its spots need
-- (stored in the public bucket ad-banners, metadata removed), a link, the words for screen readers and the dates it
-- runs. It goes live only once staff have made every check in ad_check_keys() (AD_CHECKS in src/lib/ads.ts): plainly
-- an ad, true, nothing we never run, the advertiser's to use, a working link, any licence the law needs.
-- Views (half the banner on screen for a second) and clicks are counted as daily totals per banner and spot, with
-- nothing about who saw or clicked them.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Settings: which spots are on, and which show the "Ad space" card when nothing's booked (public: the site reads it)
-- ---------------------------------------------------------------------------------------------------------------------
insert into public.settings (key, value) values ('ads', '{
  "spots": {"home": true, "search": true, "rail": true, "lot": true, "watch": true},
  "placeholder": {"home": true, "search": false, "rail": true, "lot": true, "watch": false},
  "contact": ""
}'::jsonb) on conflict (key) do nothing;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select
  using (key in ('fees', 'auction', 'selling', 'terms', 'finance', 'business', 'app', 'ads'));

-- The spots, the sizes each needs (AD_SPOTS in src/lib/ads.ts) and the checks before a banner runs (AD_CHECKS).
create or replace function public.ad_spots() returns text[]
language sql immutable set search_path = public as $$ select array['home', 'search', 'rail', 'lot', 'watch'] $$;

create or replace function public.ad_spot_sizes(p_spot text) returns text[]
language sql immutable set search_path = public as $$
  select case p_spot
    when 'home' then array['300x250', '728x90', '970x250']
    when 'search' then array['300x250', '728x90']
    when 'rail' then array['300x600']
    when 'lot' then array['300x250', '728x90']
    when 'watch' then array['300x250', '728x90']
  end
$$;

create or replace function public.ad_check_keys() returns text[]
language sql immutable set search_path = public as $$ select array['plain', 'true', 'allowed', 'rights', 'link', 'licensed'] $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Banners: what the site shows (public while running), and what only staff see
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ad_banners (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('paid', 'ours')),
  alt text not null check (char_length(alt) between 3 and 140),
  spots text[] not null check (cardinality(spots) between 1 and 5 and spots <@ array['home', 'search', 'rail', 'lot', 'watch']),
  images jsonb not null default '{}'::jsonb check (jsonb_typeof(images) = 'object'),
  external boolean not null default false,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ad_banners_dates check (ends_at is null or ends_at > starts_at)
);
create index if not exists ad_banners_running on public.ad_banners (active, ends_at);

create table if not exists public.ad_banner_private (
  banner_id bigint primary key references public.ad_banners(id) on delete cascade,
  name text not null,
  advertiser text,
  link text not null check (char_length(link) <= 500),
  deal text,
  note text,
  checks text[] not null default '{}',
  checked_by uuid,
  checked_at timestamptz
);

create table if not exists public.ad_stats (
  day date not null,
  banner_id bigint not null references public.ad_banners(id) on delete cascade,
  spot text not null,
  views integer not null default 0,
  clicks integer not null default 0,
  primary key (day, banner_id, spot)
);
create index if not exists ad_stats_banner on public.ad_stats (banner_id, day);

alter table public.ad_banners enable row level security;
alter table public.ad_banner_private enable row level security;
alter table public.ad_stats enable row level security;
-- Everyone sees a banner while it runs (the site shows it); staff see them all. The link, the advertiser, the deal and
-- who checked it stay with staff: the site sends clicks through /go/ad/<id>, which reads the link on the server.
drop policy if exists ad_banners_read on public.ad_banners;
create policy ad_banners_read on public.ad_banners for select
  using ((active and starts_at <= now() and (ends_at is null or ends_at > now())) or (select public.is_admin()));
drop policy if exists ad_banner_private_read on public.ad_banner_private;
create policy ad_banner_private_read on public.ad_banner_private for select using ((select public.is_admin()));
drop policy if exists ad_stats_read on public.ad_stats;
create policy ad_stats_read on public.ad_stats for select using ((select public.is_admin()));

do $$
declare t text; k text;
begin
  for t, k in select * from (values ('ad_banners', 'id'), ('ad_banner_private', 'banner_id')) v(t, k) loop
    execute format('drop trigger if exists zz_audit_admin on public.%I', t);
    execute format('create trigger zz_audit_admin after insert or update or delete on public.%I for each row execute function public.audit_admin_write(%L)', t, k);
  end loop;
end $$;

-- The banner images: public (the site shows them), images only, 300 KB each. No storage policies: only the server
-- uploads, after checking the file is the right size and removing its metadata (/api/admin/ad-image).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ad-banners', 'ad-banners', true, 307200, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Staff add, change and stop banners (Admin → Ads)
-- ---------------------------------------------------------------------------------------------------------------------
-- A link is our own page ("/sell") or a secure page elsewhere ("https://..."): never "//host", backslashes or spaces.
create or replace function public.ad_link_ok(p_link text) returns boolean
language sql immutable set search_path = public as $$
  select p_link is not null and char_length(p_link) <= 500
    and p_link ~ '^(https://[^[:space:]<>"\\]+|/([^/\\[:space:]<>"][^[:space:]<>"\\]*)?)$'
$$;

create or replace function public.admin_ad_save(p_id bigint, p_kind text, p_name text, p_advertiser text, p_link text, p_alt text,
  p_spots text[], p_images jsonb, p_starts timestamptz, p_ends timestamptz, p_active boolean, p_checks text[], p_deal text, p_note text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_spots text[];
  v_need text[] := '{}';
  v_images jsonb := '{}'::jsonb;
  v_checks text[];
  v_all boolean;
  v_path text;
  s text;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  if p_kind is null or p_kind not in ('paid', 'ours') then raise exception 'ad_kind'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'ad_name'; end if;
  if p_kind = 'paid' and char_length(trim(coalesce(p_advertiser, ''))) < 2 then raise exception 'ad_advertiser'; end if;
  if not ad_link_ok(p_link) then raise exception 'ad_link'; end if;
  if char_length(trim(coalesce(p_alt, ''))) < 3 or char_length(trim(p_alt)) > 140 then raise exception 'ad_alt'; end if;
  select array_agg(distinct x order by x) into v_spots from unnest(coalesce(p_spots, '{}'::text[])) x;
  if v_spots is null or not (v_spots <@ ad_spots()) then raise exception 'ad_spots'; end if;
  -- an image for every size the spots need, from our bucket (anything else sent is left out)
  foreach s in array v_spots loop v_need := v_need || ad_spot_sizes(s); end loop;
  foreach s in array (select array_agg(distinct x order by x) from unnest(v_need) x) loop
    v_path := p_images ->> s;
    if v_path is null or v_path !~ '^banners/[0-9a-f-]{36}\.(png|jpg|webp|gif)$' then raise exception 'ad_image:%', s; end if;
    v_images := v_images || jsonb_build_object(s, v_path);
  end loop;
  if p_ends is not null and p_ends <= coalesce(p_starts, now()) then raise exception 'ad_dates'; end if;
  -- it runs only once every check is made; whoever saves it with them all ticked is recorded as having made them
  select array_agg(distinct x order by x) into v_checks from unnest(coalesce(p_checks, '{}'::text[])) x where x = any(ad_check_keys());
  v_checks := coalesce(v_checks, '{}');
  v_all := v_checks @> ad_check_keys();
  if coalesce(p_active, true) and not v_all then raise exception 'ad_checks'; end if;

  if p_id is null then
    insert into ad_banners (kind, alt, spots, images, external, starts_at, ends_at, active)
    values (p_kind, trim(p_alt), v_spots, v_images, p_link ~ '^https://', coalesce(p_starts, now()), p_ends, coalesce(p_active, true))
    returning id into v_id;
    insert into ad_banner_private (banner_id, name, advertiser, link, deal, note, checks, checked_by, checked_at)
    values (v_id, trim(p_name), nullif(trim(coalesce(p_advertiser, '')), ''), p_link, nullif(trim(coalesce(p_deal, '')), ''),
      nullif(trim(coalesce(p_note, '')), ''), v_checks, case when v_all then (select auth.uid()) end, case when v_all then now() end);
  else
    perform 1 from ad_banners where id = p_id for update;
    if not found then raise exception 'ad_not_found'; end if;
    update ad_banners set kind = p_kind, alt = trim(p_alt), spots = v_spots, images = v_images, external = p_link ~ '^https://',
      starts_at = coalesce(p_starts, starts_at), ends_at = p_ends, active = coalesce(p_active, active), updated_at = now()
      where id = p_id;
    update ad_banner_private set name = trim(p_name), advertiser = nullif(trim(coalesce(p_advertiser, '')), ''), link = p_link,
      deal = nullif(trim(coalesce(p_deal, '')), ''), note = nullif(trim(coalesce(p_note, '')), ''), checks = v_checks,
      checked_by = case when v_all then (select auth.uid()) end, checked_at = case when v_all then now() end
      where banner_id = p_id;
    v_id := p_id;
  end if;
  return v_id;
end $$;

create or replace function public.admin_ad_stop(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  update ad_banners set active = false, updated_at = now() where id = p_id and active;
  if not found and not exists (select 1 from ad_banners where id = p_id) then raise exception 'ad_not_found'; end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Counting: a view or a click on a banner in a spot, added to the day's totals (Brisbane days). Server only.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_count(p_banner bigint, p_spot text, p_what text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_what is null or p_what not in ('view', 'click') then return; end if;
  if not exists (select 1 from ad_banners b where b.id = p_banner and p_spot = any(b.spots)) then return; end if;
  insert into ad_stats (day, banner_id, spot, views, clicks)
  values ((now() at time zone 'Australia/Brisbane')::date, p_banner, p_spot, (p_what = 'view')::int, (p_what = 'click')::int)
  on conflict (day, banner_id, spot) do update set views = ad_stats.views + excluded.views, clicks = ad_stats.clicks + excluded.clicks;
end $$;

revoke execute on function public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text) from public, anon;
revoke execute on function public.admin_ad_stop(bigint) from public, anon;
revoke execute on function public.ad_count(bigint, text, text) from public, anon, authenticated;
grant execute on function public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text) to authenticated, service_role;
grant execute on function public.admin_ad_stop(bigint) to authenticated, service_role;
grant execute on function public.ad_count(bigint, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Nothing new is open to the public
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    if not (f.proname = any(public.public_function_allowlist())) then
      execute format('revoke execute on function %s from public, anon', f.sig);
    end if;
  end loop;
end $$;
