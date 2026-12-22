-- Advertisers' reports, the Trade Me way (migration 119; register section 67; docs/ecosystem-plan.md, stage 3, part 2).
--
-- Rory (23 December 2026, "Okay next please" after ad campaigns): the next part of stage 3, advertisers' own accounts
-- with their reports. Trade Me's Advertising FAQ says an advertiser's report gives the impressions served, the clicks and
-- the click-through rate, broken down by creative size and targeting layers, and comes within 3 working days of the
-- campaign ending; its ad server spreads a campaign evenly over its dates, and when one won't deliver in full, Trade Me
-- gets in touch before the end date to agree what to change. So:
--
--   1. Each view and click is counted by the banner's size and the category and state of the page it was on (what the
--      page is about, never who's looking: Privacy, "Advertising").
--   2. An advertiser sees their own campaigns, any time, when they log in with the email address they gave us for the
--      booking (the campaign's contact): what they booked, how it's going, and each day, banner, size and page, with the
--      report to download. Found by that email the way a business's team invitation is (migration 80), so nothing has to
--      be linked by hand, and the report goes only to someone who can read that inbox anyway.
--   3. Their report comes the morning after the campaign's last day (well within Trade Me's 3 working days): to their
--      Tyrebiter account, or by email to the contact address when no account has it.
--   4. Our team is shown, in the queue (migration 97), a campaign with no banner running by the day it starts, one bought
--      by the thousand views that's fallen behind (to talk to the advertiser before it ends) and one that finished short of
--      its views (its report says we'll be in touch). Staff note they've talked to them.
--   5. A cancelled campaign's advertiser is told why.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Counting by the banner's size and the page's category and state
-- ---------------------------------------------------------------------------------------------------------------------
-- '' where it isn't known: views counted before this, the first website's (it doesn't send them), or a page that isn't
-- about one category or state (the home page, a watchlist, a search of everything).
alter table public.ad_stats add column if not exists size text not null default '';
alter table public.ad_stats add column if not exists cat text not null default '';
alter table public.ad_stats add column if not exists state text not null default '';
alter table public.ad_stats drop constraint if exists ad_stats_pkey;
alter table public.ad_stats add constraint ad_stats_pkey primary key (day, banner_id, spot, size, cat, state);

-- A view or a click on a banner in a spot, added to the day's totals (Brisbane days), by the size it was shown at and the
-- page's category and state, each kept only when it's one there is (else ''). Server only.
drop function if exists public.ad_count(bigint, text, text);
create or replace function public.ad_count(p_banner bigint, p_spot text, p_what text, p_size text default null, p_cat text default null,
  p_state text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_size text := case when p_size = any(ad_spot_sizes(p_spot)) then p_size else '' end;
  v_cat text := case when p_cat = any(selling_categories()) then p_cat else '' end;
  v_state text := case when upper(p_state) = any(array['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA']) then upper(p_state) else '' end;
begin
  if p_what is null or p_what not in ('view', 'click') then return; end if;
  if not exists (select 1 from ad_banners b where b.id = p_banner and p_spot = any(b.spots)) then return; end if;
  insert into ad_stats (day, banner_id, spot, size, cat, state, views, clicks)
  values ((now() at time zone 'Australia/Brisbane')::date, p_banner, p_spot, coalesce(v_size, ''), coalesce(v_cat, ''), coalesce(v_state, ''),
          (p_what = 'view')::int, (p_what = 'click')::int)
  on conflict (day, banner_id, spot, size, cat, state)
  do update set views = ad_stats.views + excluded.views, clicks = ad_stats.clicks + excluded.clicks;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. What we keep about a campaign's report and its pace
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.ad_campaigns add column if not exists reported_at timestamptz;
alter table public.ad_campaigns add column if not exists behind_since timestamptz;
alter table public.ad_campaigns add column if not exists behind_noted_at timestamptz;
alter table public.ad_campaigns add column if not exists behind_noted_by uuid;
alter table public.ad_campaigns add column if not exists behind_note text;
alter table public.ad_campaigns add column if not exists short_noted_at timestamptz;
alter table public.ad_campaigns add column if not exists short_noted_by uuid;
alter table public.ad_campaigns add column if not exists short_note text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ad_campaigns_notes') then
    alter table public.ad_campaigns add constraint ad_campaigns_notes check (
      (behind_note is null or char_length(behind_note) between 5 and 300) and (short_note is null or char_length(short_note) between 5 and 300)
      and (behind_noted_at is null) = (behind_note is null) and (short_noted_at is null) = (short_note is null)
      and (behind_noted_at is null or behind_since is not null));
  end if;
end $$;
-- the advertiser's campaigns, found by the email they log in with
create index if not exists ad_campaigns_contact on public.ad_campaigns (lower(contact)) where contact is not null;
-- the ones still to report on
create index if not exists ad_campaigns_report on public.ad_campaigns (ends_on) where reported_at is null and status <> 'cancelled';

-- The words a report uses (AD_SPOT_WHERE, AD_SIZES' names in src/lib/adCampaigns.ts and src/lib/ads.ts)
create or replace function public.ad_spot_where(p_spot text) returns text
language sql immutable set search_path = public as $$
  select case p_spot when 'home' then 'on the home page' when 'search' then 'between search results' when 'rail' then 'beside search results'
                     when 'lot' then 'on listing pages' when 'watch' then 'on watchlists' else p_spot end
$$;
create or replace function public.ad_size_name(p_size text) returns text
language sql immutable set search_path = public as $$
  select case p_size when '970x250' then 'Billboard 970 × 250' when '728x90' then 'Leaderboard 728 × 90'
                     when '300x250' then 'Medium rectangle 300 × 250' when '300x600' then 'Half page 300 × 600' else 'Not recorded' end
$$;
-- a count as it's written in a report ("51,204") and a click-through rate ("0.8%"; none without views)
create or replace function public.ad_count_text(n bigint) returns text
language sql immutable set search_path = public as $$ select to_char(coalesce(n, 0), 'FM999,999,999,990') $$;
create or replace function public.ad_rate_text(p_views bigint, p_clicks bigint) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_views, 0) > 0
              then rtrim(rtrim(to_char(round(coalesce(p_clicks, 0) * 100.0 / p_views, 2), 'FM9990.00'), '0'), '.') || '%' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A campaign's report: as its advertiser and our team see it, totals only, never who
-- ---------------------------------------------------------------------------------------------------------------------
-- Each day it's run (with its views and clicks), and its views and clicks by the banner's size and the page's category
-- and state, the most seen first ('' last: not recorded, or a page not about one). by_*, so they never meet a campaign's
-- own categories and states (what it's aimed at).
create or replace function public.ad_campaign_report(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select x.day, x.size, x.cat, x.state, x.views, x.clicks from ad_stats x join ad_banners b on b.id = x.banner_id where b.campaign_id = c.id)
  select jsonb_build_object(
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d.day::date, 'views', coalesce(t.views, 0), 'clicks', coalesce(t.clicks, 0)) order by d.day)
      from generate_series(c.starts_on, least(c.ends_on, (now() at time zone 'Australia/Brisbane')::date), interval '1 day') as d(day)
      left join (select day, sum(views) views, sum(clicks) clicks from s group by day) t on t.day = d.day::date), '[]'::jsonb),
    'by_size', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'views', v, 'clicks', n) order by k = '', v desc, k)
      from (select size k, sum(views) v, sum(clicks) n from s group by size) g), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'views', v, 'clicks', n) order by k = '', v desc, k)
      from (select cat k, sum(views) v, sum(clicks) n from s group by cat) g), '[]'::jsonb),
    'by_state', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'views', v, 'clicks', n) order by k = '', v desc, k)
      from (select state k, sum(views) v, sum(clicks) n from s group by state) g), '[]'::jsonb))
$$;

-- A campaign as its advertiser sees it: what they booked and how it's going (never our name for it, our team's note, who
-- booked it or the other bookings that had its spot).
create or replace function public.ad_campaign_mine(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'ref', ad_campaign_ref(c.id), 'advertiser', c.advertiser, 'spot', c.spot, 'buy', c.buy,
    'starts_on', c.starts_on, 'ends_on', c.ends_on, 'views', c.views, 'rate', c.rate,
    'price', ad_campaign_price(c.buy, c.rate, c.starts_on, c.ends_on, c.views),
    'categories', to_jsonb(c.categories), 'states', to_jsonb(c.states), 'price_min', c.price_min, 'price_max', c.price_max,
    'status', c.status, 'cancelled_at', c.cancelled_at, 'cancelled_why', c.cancelled_why, 'reported_at', c.reported_at,
    'created_at', c.created_at,
    'banners', (select count(*) from ad_banners b where b.campaign_id = c.id),
    'running', (select count(*) from ad_banners b where b.campaign_id = c.id and b.active),
    'shown', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'clicks', coalesce((select sum(s.clicks) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0),
    'today', coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id
                        where b.campaign_id = c.id and s.day = (now() at time zone 'Australia/Brisbane')::date), 0))
$$;

-- Its banners as the advertiser sees them: what each says, its pictures, its dates, its link (theirs) and its numbers.
create or replace function public.ad_campaign_banners(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'alt', b.alt, 'images', b.images, 'active', b.active,
      'starts_at', b.starts_at, 'ends_at', b.ends_at, 'link', p.link,
      'views', coalesce((select sum(s.views) from ad_stats s where s.banner_id = b.id), 0),
      'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0)) order by b.id), '[]'::jsonb)
  from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.campaign_id = c.id
$$;

-- Its report as a spreadsheet (the database's own cells, written by toCsv()): each day, banner, size and page, with its
-- views, clicks and click-through rate. The same one for the advertiser and for staff to send them.
create or replace function public.ad_campaign_sheet(c ad_campaigns) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', 'tyrebiter-' || lower(ad_campaign_ref(c.id)) || '-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Day', 'Booking', 'Banner', 'What it says', 'Size', 'Page''s category', 'Page''s state', 'Views', 'Clicks', 'Click-through rate'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(to_char(s.day, 'YYYY-MM-DD'), ad_campaign_ref(c.id), 'Banner ' || b.id, b.alt,
        ad_size_name(s.size), case when s.cat = '' then 'Not about one category' else screen_category_name(s.cat) end,
        case when s.state = '' then 'Not about one state' else s.state end,
        s.views, s.clicks, coalesce(ad_rate_text(s.views, s.clicks), ''))
        order by s.day, b.id, s.size, s.cat, s.state)
      from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), '[]'::jsonb))
$$;

-- Staff's view of a campaign (migration 118's), with the report's breakdowns, whose Tyrebiter account its contact email
-- is (if anyone's), and what's been said about its pace.
create or replace function public.admin_ad_campaign_view(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c ad_campaigns; r jsonb;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id;
  if not found then return null; end if;
  r := ad_campaign_report(c);
  return ad_campaign_doc(c) || jsonb_build_object(
    'creatives', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', p.name, 'alt', b.alt, 'images', b.images, 'active', b.active,
        'checked', p.checked_at is not null, 'link', p.link,
        'views', coalesce((select sum(s.views) from ad_stats s where s.banner_id = b.id), 0),
        'clicks', coalesce((select sum(s.clicks) from ad_stats s where s.banner_id = b.id), 0)) order by b.id)
      from ad_banners b left join ad_banner_private p on p.banner_id = b.id where b.campaign_id = c.id), '[]'::jsonb),
    'days', r->'days', 'by_size', r->'by_size', 'by_category', r->'by_category', 'by_state', r->'by_state',
    'account', (select jsonb_build_object('id', u.id, 'name', nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                  'member', (select n.name from member_names n where n.user_id = u.id))
                  from auth.users u join profiles pr on pr.id = u.id
                 where c.contact is not null and lower(u.email) = lower(c.contact) and pr.deleted_at is null limit 1),
    'behind_by', (select nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), '') from profiles pr where pr.id = c.behind_noted_by),
    'short_by', (select nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), '') from profiles pr where pr.id = c.short_noted_by),
    'taken', case when c.buy = 'views' then ad_spot_taken(c.spot, c.starts_on, c.ends_on, c.id, null) end);
end $$;

-- Staff's download of the report (migration 118's), now the advertiser's own sheet.
create or replace function public.admin_ad_campaign_csv(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c ad_campaigns;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id;
  if not found then return null; end if;
  return ad_campaign_sheet(c);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The advertiser's own: their campaigns, found by the email they log in with
-- ---------------------------------------------------------------------------------------------------------------------
-- The caller's login email, lower case (null for a visitor, or an account we've deleted).
create or replace function public.ad_advertiser_email() returns text
language sql stable security definer set search_path = public as $$
  select lower(u.email) from auth.users u join profiles p on p.id = u.id
   where u.id = (select auth.uid()) and p.deleted_at is null and u.email is not null
$$;

-- Their campaigns, latest first (200 at most).
create or replace function public.my_ad_campaigns() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(ad_campaign_mine(c) order by c.starts_on desc, c.id desc), '[]'::jsonb)
    from (select * from ad_campaigns x where x.contact is not null and lower(x.contact) = ad_advertiser_email()
          order by x.starts_on desc, x.id desc limit 200) c
$$;

-- One of theirs, with its report (null: not theirs, or none).
create or replace function public.my_ad_campaign(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select ad_campaign_mine(c) || ad_campaign_report(c) || jsonb_build_object('creatives', ad_campaign_banners(c))
    from ad_campaigns c where c.id = p_id and c.contact is not null and lower(c.contact) = ad_advertiser_email()
$$;

-- Its report to download (null: not theirs).
create or replace function public.my_ad_campaign_csv(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select ad_campaign_sheet(c) from ad_campaigns c where c.id = p_id and c.contact is not null and lower(c.contact) = ad_advertiser_email()
$$;

-- What the member is (migration 82's), and whether they're an advertiser: a campaign booked with the email they log in
-- with (My Tyrebiter shows Advertising).
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'is_creator', exists (select 1 from creators c where c.user_id = p.id),
    'has_store', exists (select 1 from stores s where s.owner_id = p.id),
    'dealer', coalesce(
      (select jsonb_build_object('role', 'owner', 'store', s.name, 'slug', s.slug) from stores s where s.owner_id = p.id),
      (select jsonb_build_object('role', t.role, 'store', s.name, 'slug', s.slug)
         from store_team t join stores s on s.id = t.store_id join profiles o on o.id = s.owner_id
        where t.user_id = p.id and t.status = 'active' and o.deleted_at is null and not p.suspended)),
    'team_invites', (select count(*) from store_team t join auth.users u on lower(u.email) = t.email
                      where u.id = p.id and t.status = 'invited' and t.expires_at > now()),
    'invoicing', (select jsonb_build_object('status', b.status, 'hold', b.hold) from billing_accounts b where b.user_id = p.id),
    'advertiser', exists (select 1 from ad_campaigns c join auth.users u on u.email is not null and lower(u.email) = lower(c.contact)
                           where u.id = p.id and c.contact is not null),
    'terms_current', p.terms_version is not distinct from (select value->>'buyer_version' from settings where key = 'terms'),
    'pay_mode', pay_mode(),
    'marketplace', platform_mode(),
    'authenticated', p.authenticated_at is not null,
    'balance', balance_of(p.id),
    'payment_ok', case pay_mode() when 'deposit' then deposit_balance(p.id) >= deposit_for(1)
                                  when 'card' then p.payment_method_id is not null
                                  when 'hold' then card_ok(p)
                                  when 'direct' then p.authenticated_at is not null
                                  else true end,
    'card_expired', p.payment_method_id is not null and not card_ok(p),
    'deposit', case when pay_mode() = 'deposit' then deposit_summary(p.id) end)
  from profiles p where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Telling the advertiser: their account if one logs in with the contact email (the bell, and email), else an email to
--    that address. Kind 'account': it's about the service they bought.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ad_campaign_tell(c ad_campaigns, p_title text, p_body text, p_key text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if c.contact is null then return false; end if;
  select u.id into v_user from auth.users u join profiles p on p.id = u.id
   where lower(u.email) = lower(c.contact) and p.deleted_at is null limit 1;
  if v_user is not null then
    perform queue_notice(v_user, 'account', p_title, p_body || ' It''s in My Tyrebiter, under Advertising.',
      '/account/advertising?c=' || c.id, p_key);
  else
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    values (null, 'email', c.contact, 'account', p_title,
      p_body || ' To see it on Tyrebiter, log in with this email address (or sign up with it), then open Advertising in My Tyrebiter.',
      '/account/advertising?c=' || c.id, p_key || ':email', notice_priority('account'))
    on conflict (dedupe_key) do nothing;
  end if;
  return true;
end $$;

-- A campaign's report, as its email says it: when and where it ran, its views (of those booked), its clicks and their rate.
create or replace function public.ad_campaign_report_text(c ad_campaigns) returns text
language sql stable security definer set search_path = public as $$
  with t as (select coalesce(sum(s.views), 0)::bigint v, coalesce(sum(s.clicks), 0)::bigint k
               from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id)
  select 'It ran from ' || to_char(c.starts_on, 'FMDD FMMonth YYYY') || ' to ' || to_char(c.ends_on, 'FMDD FMMonth YYYY')
      || ', ' || ad_spot_where(c.spot) || '. Views: ' || ad_count_text(t.v)
      || case when c.buy = 'views' then ' of the ' || ad_count_text(c.views) || ' you booked' else '' end
      || '. Clicks: ' || ad_count_text(t.k) || coalesce(' (' || ad_rate_text(t.v, t.k) || ')', '') || '.'
      || case when c.buy = 'views' and t.v < c.views then ' It didn''t get all the views you booked: we''ll be in touch about the rest.' else '' end
      || ' Each banner, size and page, and the report to download, are on its page.'
  from t
$$;

-- A cancelled campaign: its advertiser told why (whoever cancelled it, however: the staff page says they're told).
create or replace function public.ad_campaign_cancel_told() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_why text := btrim(coalesce(new.cancelled_why, ''));
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    perform ad_campaign_tell(new, 'Your ad campaign ' || ad_campaign_ref(new.id) || ' was cancelled',
      'We''ve cancelled it. ' || upper(left(v_why, 1)) || substr(v_why, 2) || case when v_why ~ '[.!?]$' then '' else '.' end,
      'ad-cancelled:' || new.id);
  end if;
  return null;
end $$;
drop trigger if exists zz_ad_campaign_cancel_told on public.ad_campaigns;
create trigger zz_ad_campaign_cancel_told after update of status on public.ad_campaigns
  for each row execute function public.ad_campaign_cancel_told();

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The clock (the API's, every five minutes): each campaign bought by the thousand views measured against its pace,
--    and the report sent the morning after a campaign's last day.
-- ---------------------------------------------------------------------------------------------------------------------
-- Behind: past its first 2 days, with a banner running and a day still to go after today, it's had under 90% of the
-- views an even spread would have given it by now (what campaignState() calls Behind); back on track at 95% (so it
-- doesn't come and go), when it stops running or on its last day. Once it's back, what our team said about it goes too.
create or replace function public.ad_campaign_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (p_now at time zone 'Australia/Brisbane')::date;
  c ad_campaigns;
  v_shown bigint;
  v_from timestamptz;
  v_to timestamptz;
  v_expected numeric;
  v_running boolean;
  n_behind int := 0;
  n_back int := 0;
  n_reports int := 0;
begin
  for c in select * from ad_campaigns
            where buy = 'views' and (behind_since is not null or (status = 'booked' and starts_on <= v_today and ends_on >= v_today))
            for update skip locked loop
    v_shown := coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0);
    v_from := ad_campaign_from(c.starts_on);
    v_to := ad_campaign_from(c.ends_on + 1);
    v_expected := c.views * least(1, greatest(0, extract(epoch from p_now - v_from) / extract(epoch from v_to - v_from)));
    v_running := c.status = 'booked' and c.starts_on <= v_today and c.ends_on > v_today
                 and exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active);
    if c.behind_since is null and v_running and p_now - v_from >= interval '2 days' and v_shown < v_expected * 0.9 then
      update ad_campaigns set behind_since = p_now where id = c.id;
      n_behind := n_behind + 1;
    elsif c.behind_since is not null and (not v_running or v_shown >= v_expected * 0.95) then
      update ad_campaigns set behind_since = null, behind_noted_at = null, behind_noted_by = null, behind_note = null where id = c.id;
      n_back := n_back + 1;
    end if;
  end loop;

  -- the report, from 9 am Brisbane the day after the last day (a fortnight back at most, so a clock that was stopped never
  -- sends old ones); marked sent whether or not there's anyone to send it to
  if extract(hour from p_now at time zone 'Australia/Brisbane') >= 9 then
    for c in select * from ad_campaigns
              where reported_at is null and status <> 'cancelled' and ends_on < v_today and ends_on >= v_today - 14
              order by ends_on, id for update skip locked loop
      perform ad_campaign_tell(c, 'Your ad campaign ' || ad_campaign_ref(c.id) || ' has finished', ad_campaign_report_text(c), 'ad-report:' || c.id);
      update ad_campaigns set reported_at = p_now where id = c.id;
      n_reports := n_reports + 1;
    end loop;
  end if;
  return jsonb_build_object('behind', n_behind, 'back', n_back, 'reports', n_reports);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Our team: "We've talked to them", about a campaign that's behind or finished short, saying what was agreed
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_ad_campaign_noted(p_id bigint, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  c ad_campaigns;
  v_note text := btrim(coalesce(p_note, ''));
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_shown bigint;
begin
  if not (select public.is_admin()) then raise exception 'not_admin'; end if;
  select * into c from ad_campaigns where id = p_id for update;
  if not found then raise exception 'ad_campaign:we couldn''t find that campaign'; end if;
  if char_length(v_note) < 5 or char_length(v_note) > 300 then raise exception 'reason_needed'; end if;
  if c.behind_since is not null and c.behind_noted_at is null then
    update ad_campaigns set behind_noted_at = now(), behind_noted_by = (select auth.uid()), behind_note = v_note where id = p_id;
    return 'behind';
  end if;
  v_shown := coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0);
  if c.buy = 'views' and c.status <> 'cancelled' and c.ends_on < v_today and v_shown < c.views and c.short_noted_at is null then
    update ad_campaigns set short_noted_at = now(), short_noted_by = (select auth.uid()), short_note = v_note where id = p_id;
    return 'short';
  end if;
  raise exception 'ad_campaign:that campaign isn''t behind or short of its views';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The queue (migration 97): an ad campaign to look at
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "risk": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "make": 2, "campaign": 1, "invoicing": 1, "cashout": 1}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'risk', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'make', 'campaign', 'invoicing', 'cashout'));

-- Everything members are waiting on our team for (migration 111's), and now ad campaigns to look at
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
  -- ad campaigns (migration 119): one with no banner running two days before it starts, due by its start; one bought by
  -- the thousand views that's fallen behind, whose advertiser we talk to the next business day, before it ends (as Trade
  -- Me does); and one that finished short of its views in the last month, whose report told them we'd be in touch
  select 'campaign', c.id::text, w.came, null,
         case w.why when 'banners' then ad_campaign_from(c.starts_on)
                    when 'behind' then least(business_days_from(w.came, (d.j->>'campaign')::int), ad_campaign_from(c.ends_on))
                    else business_days_from(w.came, (d.j->>'campaign')::int) end,
         null::uuid,
         jsonb_build_object('why', w.why, 'ref', ad_campaign_ref(c.id), 'name', c.name, 'advertiser', c.advertiser, 'spot', c.spot,
           'buy', c.buy, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'started', c.starts_on <= n.today, 'views', c.views, 'shown', n.shown,
           'expected', case when w.why = 'behind' then n.expected end)
    from d cross join ad_campaigns c
    cross join lateral (
      select coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0)::bigint as shown,
             exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) as banner,
             (now() at time zone 'Australia/Brisbane')::date as today,
             case when c.views is null then null
                  else floor(c.views * least(1, greatest(0, extract(epoch from now() - ad_campaign_from(c.starts_on))
                         / extract(epoch from ad_campaign_from(c.ends_on + 1) - ad_campaign_from(c.starts_on)))))::bigint end as expected) n
    cross join lateral (
      select y.why, case y.why when 'banners' then greatest(c.created_at, ad_campaign_from(c.starts_on) - interval '2 days')
                               when 'behind' then c.behind_since
                               else ad_campaign_from(c.ends_on + 1) end as came
        from (select case when c.status = 'booked' and not n.banner and c.ends_on >= n.today and c.starts_on <= n.today + 2 then 'banners'
                          when c.status = 'booked' and n.banner and c.behind_since is not null and c.behind_noted_at is null
                               and c.ends_on >= n.today then 'behind'
                          when c.status = 'booked' and c.buy = 'views' and c.ends_on < n.today and c.ends_on >= n.today - 30
                               and n.shown < c.views and c.short_noted_at is null then 'short' end as why) y) w
   where w.why is not null and c.status = 'booked'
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
  -- the server's own
  foreach f in array array['public.ad_count(bigint, text, text, text, text, text)', 'public.ad_campaign_report(public.ad_campaigns)',
    'public.ad_campaign_mine(public.ad_campaigns)', 'public.ad_campaign_banners(public.ad_campaigns)', 'public.ad_campaign_sheet(public.ad_campaigns)',
    'public.ad_campaign_tell(public.ad_campaigns, text, text, text)', 'public.ad_campaign_report_text(public.ad_campaigns)',
    'public.ad_campaign_cancel_told()', 'public.ad_campaign_sweep(timestamptz)', 'public.ad_advertiser_email()', 'public.queue_items()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- a member's own (their campaigns, by the email they log in with), and our team's, each checked inside
  foreach f in array array['public.my_ad_campaigns()', 'public.my_ad_campaign(bigint)', 'public.my_ad_campaign_csv(bigint)',
    'public.admin_ad_campaign_noted(bigint, text)', 'public.admin_ad_campaign_view(bigint)', 'public.admin_ad_campaign_csv(bigint)', 'public.me()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- the words: anyone's (they say nothing about anyone)
do $$
declare f text;
begin
  foreach f in array array['public.ad_spot_where(text)', 'public.ad_size_name(text)', 'public.ad_count_text(bigint)', 'public.ad_rate_text(bigint, bigint)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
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
