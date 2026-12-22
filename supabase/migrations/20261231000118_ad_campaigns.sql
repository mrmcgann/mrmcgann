-- Advertising, stage 3, part 1 (register section 66; docs/ecosystem-plan.md, stage 3): campaigns, the way Trade Me sells
-- its display ads. Rory (23 December 2026, "Yes please then go to the next stage"): the advertising stage starts with the
-- ad server. Trade Me's media kit (October 2025) sells each placement by the Daily Buy (the placement to yourself, its
-- whole share of voice, for each day booked), the Weekly Buy, or the CPM Buy (a number of impressions at a price per
-- thousand, "determined by our ratecard, your campaign objectives and the level of targeting applied"), aimed by
-- category, listing attribute and keyword among others; its standard terms take an Insertion Order for each campaign and
-- "a maximum of three (3) sets of Creatives per Placement". So here: staff book a campaign for an advertiser (still by
-- email, as now: "Booked direct with us"), in one of our five spots (migration 43):
--   day    the spot to the advertiser alone, every view it gets, on each day booked (a price a day)
--   week   the same, for whole weeks (a price a week)
--   views  a number of views, in whole thousands (a price a thousand), spread evenly over its dates day by day; in search,
--          beside it and on listing pages it can be aimed at the page it's on: the category and state being searched or
--          listed, and its price range. Never at the person: nothing about who's looking chooses an ad (Rory hasn't
--          decided on ads aimed with our own data: decision 4).
-- A spot never has two advertisers to itself on one day: a day or week booking can't overlap another, or a paid banner
-- booked before campaigns. Each campaign has up to three banners running at once, in its spot and on its dates.
-- What a spot shows (src/lib/ads.ts, candidates()): a banner bought by the day or week (or booked before campaigns),
-- else a campaign bought by the thousand views that's aimed at the page and still has views to show today, picked by
-- how many it still needs today, else one of our own, else the "Ad space" card. The site gets its banners only from
-- ad_served() (public), which leaves out the link, the advertiser and the price, and gives a views campaign's banners
-- their weight and aim; ad_banners itself is now read by staff alone.
-- Views and clicks are counted as before (ad_count(), daily totals, nothing about who). Staff see each campaign's
-- delivery and pace, and download its report by day and banner to send the advertiser.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Campaigns
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ad_campaigns (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 2 and 120),
  advertiser text not null check (char_length(advertiser) between 2 and 120),
  contact text check (contact is null or (char_length(contact) <= 120 and contact ~* '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[a-z]{2,}$')),
  spot text not null check (spot = any (array['home', 'search', 'rail', 'lot', 'watch'])),
  buy text not null check (buy in ('day', 'week', 'views')),
  starts_on date not null,
  ends_on date not null,
  views integer,
  rate numeric(12, 2) not null check (rate > 0 and rate <= 1000000),
  categories text[] not null default '{}',
  states text[] not null default '{}',
  price_min integer check (price_min is null or price_min between 0 and 100000000),
  price_max integer check (price_max is null or price_max between 0 and 100000000),
  status text not null default 'booked' check (status in ('booked', 'paused', 'cancelled')),
  note text check (note is null or char_length(note) <= 1000),
  cancelled_at timestamptz,
  cancelled_why text check (cancelled_why is null or char_length(cancelled_why) between 5 and 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ad_campaigns_dates check (ends_on >= starts_on and ends_on - starts_on <= 365),
  constraint ad_campaigns_week check (buy <> 'week' or (ends_on - starts_on + 1) % 7 = 0),
  constraint ad_campaigns_views check ((buy = 'views') = (views is not null) and (views is null or (views between 1000 and 10000000 and views % 1000 = 0))),
  constraint ad_campaigns_aim check (buy = 'views' or (cardinality(categories) = 0 and cardinality(states) = 0 and price_min is null and price_max is null)),
  constraint ad_campaigns_price check (price_min is null or price_max is null or price_min <= price_max),
  constraint ad_campaigns_cancelled check ((status = 'cancelled') = (cancelled_at is not null and cancelled_why is not null))
);
create index if not exists ad_campaigns_spot on public.ad_campaigns (spot, starts_on, ends_on) where status <> 'cancelled';

-- Server only: staff read and change campaigns through the functions below, which check they're staff.
alter table public.ad_campaigns enable row level security;
revoke all on table public.ad_campaigns from public, anon, authenticated;
grant all on table public.ad_campaigns to service_role;
drop trigger if exists zz_audit_admin on public.ad_campaigns;
create trigger zz_audit_admin after insert or update or delete on public.ad_campaigns for each row execute function public.audit_admin_write('id');

-- A paid banner belongs to a campaign (one booked before campaigns has none, and still runs as it did); ours never do.
alter table public.ad_banners add column if not exists campaign_id bigint references public.ad_campaigns(id);
create index if not exists ad_banners_campaign on public.ad_banners (campaign_id) where campaign_id is not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_banners_campaign_paid') then
    alter table public.ad_banners add constraint ad_banners_campaign_paid check (campaign_id is null or kind = 'paid');
  end if;
end $$;

-- The site reads banners only through ad_served() (below): the rows themselves are for staff.
drop policy if exists ad_banners_read on public.ad_banners;
create policy ad_banners_read on public.ad_banners for select using ((select public.is_admin()));

-- "AD-00012": a campaign's booking number, the way staff and the advertiser refer to it.
create or replace function public.ad_campaign_ref(p_id bigint) returns text
language sql immutable set search_path = public as $$ select 'AD-' || lpad(p_id::text, 5, '0') $$;

-- The spots a campaign can be aimed in: those on pages about one kind of listing (search, beside it, a listing's page).
create or replace function public.ad_aim_spots() returns text[]
language sql immutable set search_path = public as $$ select array['search', 'rail', 'lot'] $$;

-- What a campaign costs before GST: each day, each week, or each thousand views at its rate.
create or replace function public.ad_campaign_price(p_buy text, p_rate numeric, p_starts date, p_ends date, p_views integer) returns numeric
language sql immutable set search_path = public as $$
  select round(case p_buy
    when 'day' then p_rate * (p_ends - p_starts + 1)
    when 'week' then p_rate * ((p_ends - p_starts + 1) / 7)
    when 'views' then p_rate * p_views / 1000.0
  end, 2)
$$;

-- A campaign's first and last moments: Brisbane's midnight at the start of its first day and after its last.
create or replace function public.ad_campaign_from(p_day date) returns timestamptz
language sql immutable set search_path = public as $$ select p_day::timestamp at time zone 'Australia/Brisbane' $$;

-- A day as staff typed it ("2027-01-04"), or null when it isn't one.
create or replace function public.ad_day(p text) returns date
language plpgsql immutable set search_path = public as $$
begin
  if p is null or p !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
  return p::date;
exception when others then
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. What the site shows (public): the banners running now, a views campaign's with its weight and aim
-- ---------------------------------------------------------------------------------------------------------------------
-- A views campaign runs while it has views left, spread evenly over its days: each day's share is what's left at the
-- start of the day over the days left, shown through the day as the day goes (a little of it from midnight, all of it by
-- the day's end), so it never shows the whole day's share in the first hour; on its last day it shows until it's done.
-- Its weight is how many views it still needs today (shared by its banners): the site picks among the campaigns aimed
-- at a page by that, so the furthest behind shows most. The list is kept for a minute (here and at the edge).
create or replace function public.ad_served() returns jsonb
language sql stable security definer set search_path = public as $$
  with n as (
    select (now() at time zone 'Australia/Brisbane')::date as today,
      extract(epoch from (now() at time zone 'Australia/Brisbane')::time) / 86400.0 as frac
  ), live as (
    select c.id, c.buy, c.views, c.ends_on, c.categories, c.states, c.price_min, c.price_max,
      (select count(*) from ad_banners x where x.campaign_id = c.id and x.active) as banners
      from ad_campaigns c, n
     where c.status = 'booked' and c.starts_on <= n.today and c.ends_on >= n.today
  ), done as (
    select l.id,
      coalesce((select sum(s.views) from ad_stats s join ad_banners x on x.id = s.banner_id where x.campaign_id = l.id), 0) as total,
      coalesce((select sum(s.views) from ad_stats s join ad_banners x on x.id = s.banner_id, n where x.campaign_id = l.id and s.day = n.today), 0) as today
      from live l where l.buy = 'views'
  ), pace as (
    select l.id, l.banners, l.views - d.total as left_over, d.today as shown_today, l.ends_on = n.today as last_day,
      ceil((l.views - (d.total - d.today))::numeric / (l.ends_on - n.today + 1)) as today_share, n.frac
      from live l join done d on d.id = l.id, n
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'alt', b.alt, 'spots', b.spots, 'images', b.images, 'external', b.external,
        'starts_at', b.starts_at, 'ends_at', b.ends_at)
      || case when l.id is null then '{}'::jsonb else jsonb_build_object('buy', l.buy) end
      || case when p.id is null then '{}'::jsonb else jsonb_build_object(
           'weight', round(greatest(p.today_share - p.shown_today, 1)::numeric / greatest(p.banners, 1), 3),
           'aim', jsonb_build_object('cats', to_jsonb(l.categories), 'states', to_jsonb(l.states), 'min', l.price_min, 'max', l.price_max)) end
      order by b.id), '[]'::jsonb)
    from ad_banners b
    left join live l on l.id = b.campaign_id
    left join pace p on p.id = b.campaign_id
   where b.active and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now())
     and (b.campaign_id is null
       or (l.id is not null and (l.buy <> 'views'
         or (p.left_over > 0 and (p.last_day or p.shown_today < greatest(ceil(p.today_share * p.frac), 1))))))
$$;

-- Whether a banner runs now (a click on it goes on to the advertiser): switched on, on its dates, and its campaign booked
-- (not paused or cancelled). Server only (/go/ad).
create or replace function public.ad_banner_runs(p_banner bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select b.active and b.starts_at <= now() and (b.ends_at is null or b.ends_at > now())
      and (b.campaign_id is null or exists (select 1 from ad_campaigns c where c.id = b.campaign_id and c.status = 'booked'))
    from ad_banners b where b.id = p_banner), false)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Staff book, change, pause and cancel campaigns (Admin → Ads)
-- ---------------------------------------------------------------------------------------------------------------------
-- What else has a spot to itself on any of these days: day and week campaigns (not cancelled), and paid banners booked
-- before campaigns, by their booking numbers ("AD-00012", "banner 7"). Null when nothing does.
create or replace function public.ad_spot_taken(p_spot text, p_from date, p_to date, p_campaign bigint, p_banner bigint) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(x.ref, ', ' order by x.o, x.id) from (
    select c.id, 1 as o, ad_campaign_ref(c.id) as ref from ad_campaigns c
     where c.spot = p_spot and c.buy in ('day', 'week') and c.status <> 'cancelled' and c.id is distinct from p_campaign
       and c.starts_on <= p_to and c.ends_on >= p_from
    union all
    select b.id, 2, 'banner ' || b.id from ad_banners b
     where b.kind = 'paid' and b.campaign_id is null and b.active and p_spot = any(b.spots) and b.id is distinct from p_banner
       and b.starts_at < ad_campaign_from(p_to + 1) and (b.ends_at is null or b.ends_at > ad_campaign_from(p_from))
  ) x
$$;

create or replace function public.admin_ad_campaign_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_old ad_campaigns;
  v_name text := btrim(coalesce(p->>'name', ''));
  v_adv text := btrim(coalesce(p->>'advertiser', ''));
  v_contact text := nullif(btrim(coalesce(p->>'contact', '')), '');
  v_spot text := p->>'spot';
  v_buy text := p->>'buy';
  v_from date := ad_day(p->>'starts_on');
  v_to date := ad_day(p->>'ends_on');
  v_views numeric;
  v_rate numeric;
  v_cats text[] := '{}';
  v_states text[] := '{}';
  v_min numeric;
  v_max numeric;
  v_note text := nullif(btrim(coalesce(p->>'note', '')), '');
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_banners int := 0;
  v_shown bigint := 0;
  v_taken text;
  x jsonb;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
  if jsonb_typeof(p->'id') = 'number' then
    if (p->>'id')::numeric <> trunc((p->>'id')::numeric) then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
    v_id := (p->>'id')::numeric;
    select * into v_old from ad_campaigns where id = v_id for update;
    if not found then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
    if v_old.status = 'cancelled' then raise exception 'ad_campaign:that campaign has been cancelled'; end if;
    select count(*) into v_banners from ad_banners where campaign_id = v_id;
    select coalesce(sum(s.views), 0) into v_shown from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = v_id;
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 120 then raise exception 'ad_campaign:give the campaign a name (only staff see it)'; end if;
  if char_length(v_adv) < 2 or char_length(v_adv) > 120 then raise exception 'ad_campaign:enter the advertiser''s name'; end if;
  if v_contact is not null and (char_length(v_contact) > 120 or v_contact !~* '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[a-z]{2,}$') then
    raise exception 'ad_campaign:check the advertiser''s email address';
  end if;
  if v_spot is null or not (v_spot = any (ad_spots())) then raise exception 'ad_campaign:choose one of our five spots'; end if;
  if v_buy is null or v_buy not in ('day', 'week', 'views') then raise exception 'ad_campaign:choose how it''s bought: by the day, the week or the thousand views'; end if;
  if v_old.id is not null and v_banners > 0 and (v_spot <> v_old.spot or v_buy <> v_old.buy) then
    raise exception 'ad_campaign:a campaign''s spot and how it''s bought stay the same once it has a banner: book a new campaign instead';
  end if;
  if v_from is null or v_to is null or v_to < v_from then raise exception 'ad_campaign:choose its first and last day, the last on or after the first'; end if;
  if v_to - v_from > 365 then raise exception 'ad_campaign:a campaign runs for a year at most'; end if;
  if v_old.id is null and v_from < v_today then raise exception 'ad_campaign:a new campaign starts today or later'; end if;
  if v_old.id is not null and v_old.starts_on <= v_today and v_from <> v_old.starts_on then
    raise exception 'ad_campaign:a campaign''s first day stays the same once it''s started';
  end if;
  if v_old.id is not null and v_old.starts_on > v_today and v_from < v_today then raise exception 'ad_campaign:a new campaign starts today or later'; end if;
  if v_old.id is not null and v_to < v_today and v_to <> v_old.ends_on then raise exception 'ad_campaign:a campaign''s last day can''t be before today'; end if;
  if v_buy = 'week' and (v_to - v_from + 1) % 7 <> 0 then raise exception 'ad_campaign:a weekly booking is whole weeks: 7, 14 or 21 days, and so on'; end if;

  if v_buy = 'views' then
    v_views := case when jsonb_typeof(p->'views') = 'number' then (p->>'views')::numeric end;
    if v_views is null or v_views <> trunc(v_views) or v_views < 1000 or v_views > 10000000 or v_views % 1000 <> 0 then
      raise exception 'ad_campaign:book views in whole thousands, from 1,000 to 10,000,000';
    end if;
    if v_views < v_shown then raise exception 'ad_campaign:a campaign can''t book fewer views than it''s had already'; end if;
  end if;
  v_rate := case when jsonb_typeof(p->'rate') = 'number' then (p->>'rate')::numeric end;
  if v_rate is null or v_rate <= 0 or v_rate > 1000000 or v_rate <> round(v_rate, 2) then raise exception 'ad_campaign:enter the price agreed, before GST'; end if;

  -- what it's aimed at: categories we sell, states and territories, a price range in whole dollars
  if jsonb_typeof(p->'categories') = 'array' then
    for x in select * from jsonb_array_elements(p->'categories') loop
      if jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (selling_categories())) then raise exception 'ad_campaign:aim it at categories we sell'; end if;
      if not ((x #>> '{}') = any (v_cats)) then v_cats := v_cats || (x #>> '{}'); end if;
    end loop;
  elsif p ? 'categories' and jsonb_typeof(p->'categories') <> 'null' then
    raise exception 'ad_campaign:aim it at categories we sell';
  end if;
  if jsonb_typeof(p->'states') = 'array' then
    for x in select * from jsonb_array_elements(p->'states') loop
      if jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (array['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'])) then
        raise exception 'ad_campaign:aim it at Australian states and territories';
      end if;
      if not ((x #>> '{}') = any (v_states)) then v_states := v_states || (x #>> '{}'); end if;
    end loop;
  elsif p ? 'states' and jsonb_typeof(p->'states') <> 'null' then
    raise exception 'ad_campaign:aim it at Australian states and territories';
  end if;
  if (p ? 'price_min' and jsonb_typeof(p->'price_min') not in ('number', 'null')) or (p ? 'price_max' and jsonb_typeof(p->'price_max') not in ('number', 'null')) then
    raise exception 'ad_campaign:the price range is in whole dollars, the lower amount first';
  end if;
  v_min := case when jsonb_typeof(p->'price_min') = 'number' then (p->>'price_min')::numeric end;
  v_max := case when jsonb_typeof(p->'price_max') = 'number' then (p->>'price_max')::numeric end;
  if (v_min is not null and (v_min <> trunc(v_min) or v_min < 0 or v_min > 100000000)) or (v_max is not null and (v_max <> trunc(v_max) or v_max < 0 or v_max > 100000000))
    or (v_min is not null and v_max is not null and v_min > v_max) then
    raise exception 'ad_campaign:the price range is in whole dollars, the lower amount first';
  end if;
  if cardinality(v_cats) > 0 or cardinality(v_states) > 0 or v_min is not null or v_max is not null then
    if v_buy <> 'views' then raise exception 'ad_campaign:only a campaign bought by the thousand views can be aimed'; end if;
    if not (v_spot = any (ad_aim_spots())) then raise exception 'ad_campaign:the home page and watchlists show every kind of listing, so a campaign there can''t be aimed'; end if;
  end if;

  -- a spot to one advertiser on each day: never two day or week bookings (or a banner from before campaigns) at once
  perform pg_advisory_xact_lock(hashtext('ad_spot:' || v_spot));
  if v_buy in ('day', 'week') and coalesce(v_old.status, 'booked') <> 'cancelled' then
    v_taken := ad_spot_taken(v_spot, v_from, v_to, v_old.id, null);
    if v_taken is not null then raise exception 'ad_campaign:that spot is already booked by the day or week on some of those days (%)', v_taken; end if;
  end if;

  if v_old.id is null then
    insert into ad_campaigns (name, advertiser, contact, spot, buy, starts_on, ends_on, views, rate, categories, states, price_min, price_max, note, created_by)
    values (v_name, v_adv, v_contact, v_spot, v_buy, v_from, v_to, v_views, v_rate, v_cats, v_states, v_min, v_max, v_note, (select auth.uid()))
    returning id into v_id;
  else
    update ad_campaigns set name = v_name, advertiser = v_adv, contact = v_contact, spot = v_spot, buy = v_buy, starts_on = v_from, ends_on = v_to,
      views = v_views, rate = v_rate, categories = v_cats, states = v_states, price_min = v_min, price_max = v_max, note = v_note, updated_at = now()
     where id = v_id;
    -- its banners follow its dates
    update ad_banners set starts_at = ad_campaign_from(v_from), ends_at = ad_campaign_from(v_to + 1), spots = array[v_spot], updated_at = now()
     where campaign_id = v_id and (starts_at, ends_at, spots) is distinct from (ad_campaign_from(v_from), ad_campaign_from(v_to + 1), array[v_spot]);
  end if;
  return v_id;
end $$;

-- Pause one (it stops showing; a views campaign spreads what's left over the days left once it's going again), go
-- again, or cancel it (saying why: its banners come down, and the advertiser is dealt with as agreed).
create or replace function public.admin_ad_campaign(p_id bigint, p_action text, p_why text) returns text
language plpgsql security definer set search_path = public as $$
declare
  c ad_campaigns;
  v_why text := btrim(coalesce(p_why, ''));
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id for update;
  if not found then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
  if c.status = 'cancelled' then raise exception 'ad_campaign:that campaign has been cancelled'; end if;
  if p_action = 'pause' then
    if c.status <> 'booked' or c.ends_on < v_today then raise exception 'ad_campaign:only a booked campaign that hasn''t finished can be paused'; end if;
    update ad_campaigns set status = 'paused', updated_at = now() where id = p_id;
  elsif p_action = 'resume' then
    if c.status <> 'paused' then raise exception 'ad_campaign:only a paused campaign can go again'; end if;
    update ad_campaigns set status = 'booked', updated_at = now() where id = p_id;
  elsif p_action = 'cancel' then
    if char_length(v_why) < 5 or char_length(v_why) > 300 then raise exception 'reason_needed'; end if;
    update ad_campaigns set status = 'cancelled', cancelled_at = now(), cancelled_why = v_why, updated_at = now() where id = p_id;
    update ad_banners set active = false, updated_at = now() where campaign_id = p_id and active;
  else
    raise exception 'ad_campaign:choose pause, go again or cancel';
  end if;
  return (select status from ad_campaigns where id = p_id);
end $$;

-- A campaign as staff see it: its booking, price, views and clicks so far, today's and what it's had of its days.
create or replace function public.ad_campaign_doc(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(c) || jsonb_build_object(
    'ref', ad_campaign_ref(c.id),
    'price', ad_campaign_price(c.buy, c.rate, c.starts_on, c.ends_on, c.views),
    'banners', (select count(*) from ad_banners b where b.campaign_id = c.id),
    'running', (select count(*) from ad_banners b where b.campaign_id = c.id and b.active),
    'shown', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'clicks', coalesce((select sum(s.clicks) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'today', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id
                        where b.campaign_id = c.id and s.day = (now() at time zone 'Australia/Brisbane')::date), 0))
$$;

-- Every campaign (the latest 300, booked first by when they start).
create or replace function public.admin_ad_campaigns() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(ad_campaign_doc(c) order by c.created_at desc, c.id desc)
    from (select * from ad_campaigns order by created_at desc, id desc limit 300) c), '[]'::jsonb);
end $$;

-- One campaign: it, its banners with their views and clicks, each day it's run (with its views and clicks), and for a
-- views campaign the days some other booking had its spot to itself.
create or replace function public.admin_ad_campaign_view(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c ad_campaigns; v_today date := (now() at time zone 'Australia/Brisbane')::date;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id;
  if not found then return null; end if;
  return ad_campaign_doc(c) || jsonb_build_object(
    'creatives', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', p.name, 'alt', b.alt, 'images', b.images, 'active', b.active,
        'checked', p.checked_at is not null, 'link', p.link,
        'views', coalesce((select sum(s.views) from ad_stats s where s.banner_id = b.id), 0),
        'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0)) order by b.id)
      from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.campaign_id = c.id), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day::date, 'views', coalesce(t.views, 0), 'clicks', coalesce(t.clicks, 0)) order by d.day)
      from generate_series(c.starts_on, least(c.ends_on, v_today), interval '1 day') as d(day)
      left join (select s.day, sum(s.views) views, sum(s.clicks) clicks from ad_stats s join ad_banners b on b.id = s.banner_id
                  where b.campaign_id = c.id group by s.day) t on t.day = d.day::date), '[]'::jsonb),
    'taken', case when c.buy = 'views' then ad_spot_taken(c.spot, c.starts_on, c.ends_on, c.id, null) end);
end $$;

-- Its report, for the advertiser: each day and banner with its views and clicks (totals only, never who).
create or replace function public.admin_ad_campaign_csv(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c ad_campaigns;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'name', 'tyrebiter-' || lower(ad_campaign_ref(c.id)) || '-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Day', 'Booking', 'Banner', 'Views', 'Clicks', 'Click-through rate'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(to_char(s.day, 'YYYY-MM-DD'), ad_campaign_ref(c.id), coalesce(p.name, 'Banner ' || b.id),
        s.views, s.clicks, case when s.views > 0 then to_char(round(s.clicks * 100.0 / s.views, 2), 'FM990.00') || '%' else '' end)
        order by s.day, b.id)
      from ad_stats s join ad_banners b on b.id = s.banner_id left join ad_banner_private p on p.banner_id = b.id
     where b.campaign_id = c.id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A banner in a campaign: a paid ad, in its campaign's spot and on its dates, three at most running at once
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text);
create or replace function public.admin_ad_save(p_id bigint, p_kind text, p_name text, p_advertiser text, p_link text, p_alt text,
  p_spots text[], p_images jsonb, p_starts timestamptz, p_ends timestamptz, p_active boolean, p_checks text[], p_deal text, p_note text,
  p_campaign bigint default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_spots text[];
  v_need text[] := '{}';
  v_images jsonb := '{}'::jsonb;
  v_checks text[];
  v_all boolean;
  v_path text;
  v_was bigint;
  v_cid bigint;
  v_adv text := nullif(btrim(coalesce(p_advertiser, '')), '');
  v_starts timestamptz := p_starts;
  v_ends timestamptz := p_ends;
  v_taken text;
  c ad_campaigns;
  s text;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  if p_kind is null or p_kind not in ('paid', 'ours') then raise exception 'ad_kind'; end if;
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'ad_name'; end if;
  if p_id is not null then
    select campaign_id into v_was from ad_banners where id = p_id for update;
    if not found then raise exception 'ad_not_found'; end if;
    if v_was is not null and p_campaign is not null and p_campaign <> v_was then raise exception 'ad_campaign:a banner stays with its campaign'; end if;
  end if;
  v_cid := coalesce(p_campaign, v_was);
  if v_cid is not null then
    -- in a campaign: its spot, its dates and (unless another is given) its advertiser
    select * into c from ad_campaigns where id = v_cid for update;
    if not found then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
    if p_kind <> 'paid' then raise exception 'ad_campaign:our own banners aren''t part of a campaign'; end if;
    if c.status = 'cancelled' then raise exception 'ad_campaign:that campaign has been cancelled'; end if;
    v_adv := coalesce(v_adv, c.advertiser);
    v_spots := array[c.spot];
    v_starts := ad_campaign_from(c.starts_on);
    v_ends := ad_campaign_from(c.ends_on + 1);
    if coalesce(p_active, true) and (select count(*) from ad_banners where campaign_id = v_cid and active and id is distinct from p_id) >= 3 then
      raise exception 'ad_campaign:a campaign has three banners at most: stop one first';
    end if;
  else
    select array_agg(distinct x order by x) into v_spots from unnest(coalesce(p_spots, '{}'::text[])) x;
  end if;
  if p_kind = 'paid' and char_length(coalesce(v_adv, '')) < 2 then raise exception 'ad_advertiser'; end if;
  if not ad_link_ok(p_link) then raise exception 'ad_link'; end if;
  if char_length(trim(coalesce(p_alt, ''))) < 3 or char_length(trim(p_alt)) > 140 then raise exception 'ad_alt'; end if;
  if v_spots is null or not (v_spots <@ ad_spots()) then raise exception 'ad_spots'; end if;
  -- an image for every size the spots need, from our bucket (anything else sent is left out)
  foreach s in array v_spots loop v_need := v_need || ad_spot_sizes(s); end loop;
  foreach s in array (select array_agg(distinct x order by x) from unnest(v_need) x) loop
    v_path := p_images ->> s;
    if v_path is null or v_path !~ '^banners/[0-9a-f-]{36}\.(png|jpg|webp|gif)$' then raise exception 'ad_image:%', s; end if;
    v_images := v_images || jsonb_build_object(s, v_path);
  end loop;
  if v_ends is not null and v_ends <= coalesce(v_starts, now()) then raise exception 'ad_dates'; end if;
  -- a paid banner from before campaigns never takes a spot someone has booked to themselves
  if p_kind = 'paid' and v_cid is null and coalesce(p_active, true) then
    perform pg_advisory_xact_lock(hashtext('ad_spot:' || x)) from unnest(v_spots) x;
    foreach s in array v_spots loop
      select string_agg(ad_campaign_ref(k.id), ', ' order by k.id) into v_taken from ad_campaigns k
       where k.spot = s and k.buy in ('day', 'week') and k.status <> 'cancelled'
         and ad_campaign_from(k.ends_on + 1) > coalesce(v_starts, now()) and (v_ends is null or ad_campaign_from(k.starts_on) < v_ends);
      if v_taken is not null then raise exception 'ad_campaign:that spot is already booked by the day or week on some of those days (%)', v_taken; end if;
    end loop;
  end if;
  -- it runs only once every check is made; whoever saves it with them all ticked is recorded as having made them
  select array_agg(distinct x order by x) into v_checks from unnest(coalesce(p_checks, '{}'::text[])) x where x = any(ad_check_keys());
  v_checks := coalesce(v_checks, '{}');
  v_all := v_checks @> ad_check_keys();
  if coalesce(p_active, true) and not v_all then raise exception 'ad_checks'; end if;

  if p_id is null then
    insert into ad_banners (kind, alt, spots, images, external, starts_at, ends_at, active, campaign_id)
    values (p_kind, trim(p_alt), v_spots, v_images, p_link ~ '^https://', coalesce(v_starts, now()), v_ends, coalesce(p_active, true), v_cid)
    returning id into v_id;
    insert into ad_banner_private (banner_id, name, advertiser, link, deal, note, checks, checked_by, checked_at)
    values (v_id, trim(p_name), v_adv, p_link, nullif(trim(coalesce(p_deal, '')), ''),
      nullif(trim(coalesce(p_note, '')), ''), v_checks, case when v_all then (select auth.uid()) end, case when v_all then now() end);
  else
    update ad_banners set kind = p_kind, alt = trim(p_alt), spots = v_spots, images = v_images, external = p_link ~ '^https://',
      starts_at = coalesce(v_starts, starts_at), ends_at = v_ends, active = coalesce(p_active, active), campaign_id = v_cid, updated_at = now()
      where id = p_id;
    update ad_banner_private set name = trim(p_name), advertiser = v_adv, link = p_link,
      deal = nullif(trim(coalesce(p_deal, '')), ''), note = nullif(trim(coalesce(p_note, '')), ''), checks = v_checks,
      checked_by = case when v_all then (select auth.uid()) end, checked_at = case when v_all then now() end
      where banner_id = p_id;
    v_id := p_id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page', 'ad_served']
$$;
revoke all on function public.ad_served() from public;
grant execute on function public.ad_served() to anon, authenticated, service_role;

do $$
declare f text;
begin
  foreach f in array array['public.ad_banner_runs(bigint)', 'public.ad_spot_taken(text, date, date, bigint, bigint)', 'public.ad_campaign_doc(public.ad_campaigns)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array[
    'public.admin_ad_campaign_save(jsonb)', 'public.admin_ad_campaign(bigint, text, text)', 'public.admin_ad_campaigns()',
    'public.admin_ad_campaign_view(bigint)', 'public.admin_ad_campaign_csv(bigint)',
    'public.admin_ad_save(bigint, text, text, text, text, text, text[], jsonb, timestamptz, timestamptz, boolean, text[], text, text, bigint)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- Nothing else new is open to the public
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
