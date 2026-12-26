-- Promotions for dealers, the Trade Me way (migration 148; register section 97; docs/ecosystem-plan.md, stage 6)
--
-- Rory (27 December 2026 in Auckland, after "I want to get all the functionality done first"): the plan's row 56,
-- paid places for dealers. His choices: "Include both in Premium and Ultimate". Trade Me's Premium and Ultimate dealer
-- packages include Discover More Buyers (its "Promotions"), and Trade Me also gives dealers Recommendation Advantage:
--  - Recommendation Advantage: "your listings at the top of our recommendation emails". Trade Me emails active buyers
--    similar listings in the same locations as their searches, and this promotes a dealer's listing to the prime spot at
--    the top, only when it's similar and in the same locations. Ours: our weekly email of listings you might like
--    (migration 135), sent only to members who asked for it, shows first the most alike of the member's own matches from
--    a business whose package includes it, marked Sponsored, and says so; nobody pays for the rest of it.
--  - Discover More Buyers: "when buyers add a vehicle to their watchlist or view it more than three times", Trade Me
--    emails them about the dealership, sending them to its Microsite (its store page). Ours: once a member watches one of
--    the business's live listings, or looks at it a fourth time (at least 30 minutes apart, from Recently viewed), we
--    email them about the business: its other live listings (the most like the one they were looking at first), its own
--    words, who it's sent for, and a link to its store page. Email only, from 9 am to 8 pm on their own clock, at most one
--    a day and three a week, once a business every 30 days, never to its own team; their own alert row to turn them off
--    ('discover'), and the unsubscribe link on every one. The way the watchlist offers' are (register section 38): the
--    member's own conduct (watching it, or coming back to it again and again) and the email being about that business's
--    listings like it.
-- The business sees how many of each went out (promotion_days), never to whom.
--
-- 1. The limits, and whose packages include them
-- 2. The first place in the weekly email: suggest_email_pick() (migration 135's, with it)
-- 3. Looks counted: recently_viewed's views, recent_view() (migration 122's, with them)
-- 4. Discover More: discover_mores, discover_note(), the watchlist's trigger, discover_due(), discover_pick(),
--    queue_discover_email(), discover_skip()
-- 5. What the business sees: promotion_days, promotion_counted(), dealer_promotions()
-- 6. Tidying: promotions_prune()
-- 7. Who can call what
-- 8. The terms' version: 27 December 2026 (the promotions in section 14 of the terms and section 11 of the seller terms)

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The limits (PROMOTION_LIMITS in src/lib/promotions.ts): how deep into a member's matches the first place looks
--    (twice the email's own), the look that's "more than three times" (the 4th) and how many minutes apart looks count,
--    days between two emails about one business, at most a day and a week, minutes after the watch or the look before
--    it goes, the hours on the member's clock it goes between (from 9, before 20), how many of the business's other
--    listings it shows and the fewest worth sending, days one waits before it's dropped, and days a record is kept.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.promotion_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"depth": 24, "views": 4, "gap": 30, "storeDays": 30, "perDay": 1, "perWeek": 3, "wait": 60, "from": 9, "until": 20, "items": 4, "fewest": 1, "stale": 7, "keep": 90}'::jsonb
$$;

-- The dealer packages that include them, as Trade Me's Premium and Ultimate include its Promotions.
create or replace function public.promotion_levels() returns text[]
language sql immutable as $$ select array['premium', 'ultimate'] $$;

-- A store whose package includes them, while it's on show
create or replace function public.store_promotions(p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select store_live(s) and coalesce(p.plan, 'store') = any (promotion_levels())
                     from stores s left join store_private p on p.store_id = s.id where s.id = p_store), false)
$$;

-- A seller's store, when its package includes them (else null)
create or replace function public.seller_promotions(p_seller uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select s.id from stores s left join store_private p on p.store_id = s.id
   where s.owner_id = p_seller and store_live(s) and coalesce(p.plan, 'store') = any (promotion_levels())
   order by s.id limit 1
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The weekly email's first place (migration 135's suggest_email_pick(), with it): the most alike of the member's own
--    matches (the first 24, so only one that's like what they've looked at, and in the same state for a vehicle) from a
--    business whose package includes it goes first, marked sponsored with its store; then the email's usual listings,
--    the first 12 as before. Nothing else changes: up to 6, new since the last one, none closing within 12 hours.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.suggest_email_pick(p_user uuid, p_now timestamptz default now(), p_photo text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rules jsonb := suggest_email_limits();
  v_items int := (v_rules->>'items')::int;
  v_since timestamptz := p_now - make_interval(days => (v_rules->>'fresh')::int);
  v_closing interval := make_interval(hours => (v_rules->>'closing')::int);
  v_ids bigint[];
  v_paid bigint;
  v_store bigint;
begin
  select greatest(v_since, coalesce(e.sent_at, v_since)) into v_since from suggest_emails e where e.user_id = p_user;
  v_since := coalesce(v_since, p_now - make_interval(days => (v_rules->>'fresh')::int));
  v_ids := suggestions_for(p_user, greatest(v_items * 2, (promotion_limits()->>'depth')::int), v_since, true);
  -- the first place: the most alike from a business whose package includes it
  select x.id, seller_promotions(l.seller_id) into v_paid, v_store
    from unnest(v_ids) with ordinality x(id, n) join lots l on l.id = x.id
   where l.status = 'live' and (l.ends_at is null or l.ends_at > p_now + v_closing) and seller_promotions(l.seller_id) is not null
   order by x.n limit 1;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'suburb', s.suburb, 'state', s.state, 'method', s.method,
        'current_bid', s.current_bid, 'start_price', s.start_price, 'bid_count', s.bid_count, 'buy_now_price', s.buy_now_price,
        'asking_price', s.asking_price, 'near_offer', s.near_offer, 'was_price', s.was_price, 'quantity', s.quantity, 'ends_at', s.ends_at,
        'photo', case when s.cover_path is null then null when s.cover_path ~ '^(https?:|/)' then s.cover_path
                      else coalesce(p_photo, '') || '/lot-photos/' || s.cover_path end)
        || case when s.paid then jsonb_build_object('sponsored', true, 'store', v_store) else '{}'::jsonb end
        order by s.paid desc, s.n)
      from (select l.id, l.title, l.suburb, l.state, l.method, l.current_bid, l.start_price, l.bid_count, l.buy_now_price, l.asking_price,
                   l.near_offer, l.was_price, l.quantity, l.ends_at, l.cover_path, x.n, l.id = v_paid as paid
              from unnest(v_ids) with ordinality x(id, n)
              join lots l on l.id = x.id
             where l.status = 'live' and (l.ends_at is null or l.ends_at > p_now + v_closing)
               and (x.n <= v_items * 2 or l.id = v_paid)
             order by l.id = v_paid desc, x.n limit v_items) s), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Looks counted (Recently viewed, migration 122): how many times the member has come back to a listing, a look
--    counting again only 30 minutes after the last one counted (so reloading the page isn't more looks). Kept only while
--    they keep Recently viewed, as the listings themselves are.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.recently_viewed add column if not exists views int not null default 1;
alter table public.recently_viewed add column if not exists counted_at timestamptz not null default now();

-- migration 122's, counting the look, and the 4th (more than three times) noted for Discover More
create or replace function public.recent_view(p_lot bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_gap interval := make_interval(mins => (promotion_limits()->>'gap')::int);
  v_views int;
  v_counted boolean;
begin
  if v_uid is null or p_lot is null then return false; end if;
  if not exists (select 1 from profiles where id = v_uid and remember_viewed and deleted_at is null) then return false; end if;
  if not exists (select 1 from lots where id = p_lot and status not in ('draft', 'cancelled') and seller_id is distinct from v_uid) then
    return false;
  end if;
  insert into recently_viewed as r (member, lot_id, viewed_at, views, counted_at) values (v_uid, p_lot, now(), 1, now())
    on conflict (member, lot_id) do update set viewed_at = excluded.viewed_at,
      views = case when r.counted_at <= now() - v_gap then r.views + 1 else r.views end,
      counted_at = case when r.counted_at <= now() - v_gap then now() else r.counted_at end
    returning r.views, r.counted_at = now() into v_views, v_counted;
  delete from recently_viewed r where r.member = v_uid and r.lot_id in (
    select x.lot_id from recently_viewed x where x.member = v_uid order by x.viewed_at desc, x.lot_id desc offset recently_viewed_max());
  -- Discover More Buyers: the look that makes it more than three times, as it's counted (never stopping the look being kept)
  if v_counted and v_views = (promotion_limits()->>'views')::int then
    begin
      perform discover_note(v_uid, p_lot, 'views');
    exception when others then
      raise warning 'discover_note: %', sqlerrm;
    end;
  end if;
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Discover More Buyers: one waiting a member and business, sent once its time comes (or dropped), and what's kept of
--    it: who, which business, which listing started it and why, and when. Server only.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.discover_mores (
  id bigint generated always as identity primary key,
  member uuid not null references public.profiles(id) on delete cascade,
  store_id bigint not null references public.stores(id) on delete cascade,
  lot_id bigint references public.lots(id) on delete set null,
  why text not null check (why in ('watch', 'views')),
  came_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'skipped')),
  done_at timestamptz,
  skipped text check (skipped is null or skipped ~ '^[a-z_]{1,30}$'),
  outbox_id bigint,
  constraint discover_mores_done check ((status = 'waiting') = (done_at is null)),
  constraint discover_mores_skipped check ((status = 'skipped') = (skipped is not null))
);
create unique index if not exists discover_mores_waiting on public.discover_mores (member, store_id) where status = 'waiting';
create index if not exists discover_mores_due on public.discover_mores (came_at) where status = 'waiting';
create index if not exists discover_mores_member on public.discover_mores (member, done_at desc) where status = 'sent';
create index if not exists discover_mores_store on public.discover_mores (store_id, done_at) where status = 'sent';
alter table public.discover_mores enable row level security; -- no policies: server only
revoke all on public.discover_mores from public, anon, authenticated;
grant all on public.discover_mores to service_role;

-- Whether a member is someone the business's emails can go to: an open account with an email address, the alert not
-- turned off, and never on the business's own team.
create or replace function public.discover_member_ok(p_member uuid, p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = p_member and not p.suspended and p.deleted_at is null and p.email is not null
                    and coalesce((p.notify -> 'discover' ->> 'email')::boolean, true))
     and not exists (select 1 from stores s where s.id = p_store and s.owner_id = p_member)
     and not exists (select 1 from store_team t where t.store_id = p_store and t.user_id = p_member and t.status = 'active')
$$;

-- A member watched one of a business's live listings, or looked at it a 4th time: one waiting, when the business's
-- package includes it, the member can be emailed, and they haven't had one about it in the last 30 days (or have one
-- waiting). Answers whether one was noted. Server only (the watchlist's trigger and recent_view()).
create or replace function public.discover_note(p_member uuid, p_lot bigint, p_why text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  l lots;
  v_store bigint;
  v_id bigint;
begin
  if p_member is null or p_lot is null or p_why is null or p_why not in ('watch', 'views') then return false; end if;
  if not platform_mode() then return false; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.seller_id is null or l.seller_id = p_member then return false; end if;
  v_store := seller_promotions(l.seller_id);
  if v_store is null or not discover_member_ok(p_member, v_store) then return false; end if;
  if exists (select 1 from discover_mores d where d.member = p_member and d.store_id = v_store and d.status = 'sent'
              and d.done_at > now() - make_interval(days => (promotion_limits()->>'storeDays')::int)) then
    return false;
  end if;
  insert into discover_mores (member, store_id, lot_id, why) values (p_member, v_store, p_lot, p_why)
    on conflict do nothing
    returning id into v_id;
  return v_id is not null;
end $$;

-- Watching one: noted for Discover More, never stopping the watch
create or replace function public.watchlist_discover() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform discover_note(new.user_id, new.lot_id, 'watch');
  exception when others then
    raise warning 'discover_note: %', sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_watchlist_discover on public.watchlist;
create trigger zz_watchlist_discover after insert on public.watchlist for each row execute function public.watchlist_discover();

-- Those due now: waiting an hour since the watch or the look, from 9 am to 8 pm on the member's own clock, and within
-- their day's and week's (more go on later days). Server only (the API's clock).
create or replace function public.discover_due(p_now timestamptz default now(), p_limit int default 100) returns bigint[]
language sql stable security definer set search_path = public as $$
  with r as (select promotion_limits() v)
  select coalesce(array_agg(x.id order by x.came_at, x.id), '{}') from (
    select d.id, d.came_at from discover_mores d join profiles p on p.id = d.member, r
     where d.status = 'waiting' and d.came_at <= p_now - make_interval(mins => (r.v->>'wait')::int)
       and extract(hour from p_now at time zone state_tz(p.state)) >= (r.v->>'from')::int
       and extract(hour from p_now at time zone state_tz(p.state)) < (r.v->>'until')::int
       and (select count(*) from discover_mores s where s.member = d.member and s.status = 'sent' and s.done_at > p_now - interval '1 day') < (r.v->>'perDay')::int
       and (select count(*) from discover_mores s where s.member = d.member and s.status = 'sent' and s.done_at > p_now - interval '7 days') < (r.v->>'perWeek')::int
     order by d.came_at, d.id limit greatest(coalesce(p_limit, 100), 1)) x
$$;

-- What goes in one (the API writes its words: Words/DiscoverEmails.cs = src/lib/promotions.ts): the business (name,
-- page, place, its own words), the listing that started it, who it's sent for (store_sender_line(), migration 104), and
-- up to 4 of the business's other live listings, the most like that one first, none closing within 12 hours, each as
-- the weekly email shows a listing (its photo's address from p_photo). { skip } instead when it shouldn't go: the
-- package or store is gone (package), the member can't be emailed (member), or the business has nothing else (nothing).
create or replace function public.discover_pick(p_id bigint, p_now timestamptz default now(), p_photo text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  d discover_mores;
  s stores;
  l lots;
  v_rules jsonb := promotion_limits();
  v_seed jsonb;
  v_lots jsonb;
begin
  select * into d from discover_mores where id = p_id and status = 'waiting';
  if not found then return null; end if;
  select * into s from stores where id = d.store_id;
  if not found or not store_promotions(s.id) then return jsonb_build_object('skip', 'package'); end if;
  if not discover_member_ok(d.member, s.id) then return jsonb_build_object('skip', 'member'); end if;
  select * into l from lots where id = d.lot_id;
  if found then v_seed := lot_seed(l); end if;
  select coalesce(jsonb_agg(c.card order by c.o), '[]'::jsonb) into v_lots from (
    select jsonb_build_object('id', x.id, 'title', x.title, 'suburb', x.suburb, 'state', x.state, 'method', x.method,
        'current_bid', x.current_bid, 'start_price', x.start_price, 'bid_count', x.bid_count, 'buy_now_price', x.buy_now_price,
        'asking_price', x.asking_price, 'near_offer', x.near_offer, 'was_price', x.was_price, 'quantity', x.quantity, 'ends_at', x.ends_at,
        'photo', case when x.cover_path is null then null when x.cover_path ~ '^(https?:|/)' then x.cover_path
                      else coalesce(p_photo, '') || '/lot-photos/' || x.cover_path end) card,
      row_number() over (order by lot_likeness(v_seed, x) desc, x.promo_rank desc, x.published_at desc nulls last, x.id) o
      from lots x
     where x.seller_id = s.owner_id and x.status = 'live' and x.id is distinct from d.lot_id
       and (x.ends_at is null or x.ends_at > p_now + make_interval(hours => (suggest_email_limits()->>'closing')::int))
     order by lot_likeness(v_seed, x) desc, x.promo_rank desc, x.published_at desc nulls last, x.id
     limit (v_rules->>'items')::int) c;
  if jsonb_array_length(v_lots) < (v_rules->>'fewest')::int then return jsonb_build_object('skip', 'nothing'); end if;
  return jsonb_build_object('id', d.id, 'why', d.why,
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'suburb', s.suburb, 'state', s.state, 'tagline', s.tagline),
    'lot', case when l.id is null then null else jsonb_build_object('id', l.id, 'title', l.title) end,
    'sender', store_sender_line(s.owner_id, s.name),
    'lots', v_lots);
end $$;

-- Queues one (title, body and cards from Words/DiscoverEmails.cs), by email only, if it can still go: the member and the
-- business still can, and the member's day and week still have room (else it stays waiting). Answers the outbox row, or
-- null. Server only.
create or replace function public.queue_discover_email(p_id bigint, p_title text, p_body text, p_cards jsonb, p_now timestamptz default now()) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  d discover_mores;
  v_rules jsonb := promotion_limits();
  v_email text;
  v_slug text;
  v_id bigint;
begin
  select * into d from discover_mores where id = p_id and status = 'waiting' for update;
  if not found then return null; end if;
  -- one member at a time, so two businesses' never both take its last place in a day
  perform pg_advisory_xact_lock(hashtext('discover:' || d.member));
  if (select count(*) from discover_mores s where s.member = d.member and s.status = 'sent' and s.done_at > p_now - interval '1 day') >= (v_rules->>'perDay')::int
     or (select count(*) from discover_mores s where s.member = d.member and s.status = 'sent' and s.done_at > p_now - interval '7 days') >= (v_rules->>'perWeek')::int then
    return null;
  end if;
  select p.email into v_email from profiles p where p.id = d.member;
  select st.slug into v_slug from stores st where st.id = d.store_id;
  if v_email is null or v_slug is null or not store_promotions(d.store_id) or not discover_member_ok(d.member, d.store_id)
     or jsonb_typeof(p_cards) is distinct from 'array' or jsonb_array_length(p_cards) = 0 or coalesce(btrim(p_title), '') = '' then
    update discover_mores set status = 'skipped', done_at = p_now, skipped = 'gone' where id = p_id;
    return null;
  end if;
  insert into outbox (user_id, channel, to_addr, kind, title, body, link, meta, dedupe_key, priority, expires_at)
  values (d.member, 'email', v_email, 'discover', left(p_title, 200), p_body, '/stores/' || v_slug, jsonb_build_object('cards', p_cards),
          'discover:' || d.id || ':email', 9, p_now + interval '1 day')
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  update discover_mores set status = 'sent', done_at = p_now, outbox_id = v_id where id = p_id;
  if v_id is not null then perform promotion_counted(d.store_id, 'discover', p_now); end if;
  return v_id;
end $$;

-- Dropped, saying why (discover_pick()'s skip, or the API couldn't write it)
create or replace function public.discover_skip(p_id bigint, p_why text, p_now timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  update discover_mores set status = 'skipped', done_at = p_now,
         skipped = case when p_why ~ '^[a-z_]{1,30}$' then p_why else 'other' end
   where id = p_id and status = 'waiting'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What the business sees: how many weekly emails had one of its listings first, and how many Discover More emails
--    went out about it, each day (Brisbane's). Never to whom. Server only, but for the business's own team below.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.promotion_days (
  day date not null,
  store_id bigint not null references public.stores(id) on delete cascade,
  first int not null default 0,
  discover int not null default 0,
  primary key (day, store_id)
);
alter table public.promotion_days enable row level security; -- no policies: server only
revoke all on public.promotion_days from public, anon, authenticated;
grant all on public.promotion_days to service_role;

-- One more ('first': a weekly email went with its listing first; 'discover': a Discover More email went)
create or replace function public.promotion_counted(p_store bigint, p_kind text, p_now timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  insert into promotion_days (day, store_id, first, discover)
  select (p_now at time zone 'Australia/Brisbane')::date, p_store, (p_kind = 'first')::int, (p_kind = 'discover')::int
   where p_store is not null and p_kind in ('first', 'discover')
  on conflict (day, store_id) do update set first = promotion_days.first + excluded.first, discover = promotion_days.discover + excluded.discover
$$;

-- The business's own (the owner, or its team with the inbox's right, as the Offers page is): whether its package
-- includes them now, the packages that do, and over the last p_days (30, or 7 to 90) how many of each went out.
create or replace function public.dealer_promotions(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  a jsonb := dealer_need('leads');
  v_store bigint := (a->>'store')::bigint;
  v_days int := least(greatest(coalesce(p_days, 30), 7), 90);
  v_plan text;
begin
  select coalesce(p.plan, 'store') into v_plan from stores s left join store_private p on p.store_id = s.id where s.id = v_store;
  return jsonb_build_object('on', store_promotions(v_store), 'plan', coalesce(v_plan, 'store'), 'levels', to_jsonb(promotion_levels()), 'days', v_days,
    'first', coalesce((select sum(first) from promotion_days where store_id = v_store and day > (now() at time zone 'Australia/Brisbane')::date - v_days), 0),
    'discover', coalesce((select sum(discover) from promotion_days where store_id = v_store and day > (now() at time zone 'Australia/Brisbane')::date - v_days), 0));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Tidying (the API's clock, daily): one still waiting after 7 days is dropped (stale), what's done goes 90 days after,
--    and the counts after 2 years.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.promotions_prune(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int;
begin
  update discover_mores set status = 'skipped', done_at = p_now, skipped = 'stale'
   where status = 'waiting' and came_at < p_now - make_interval(days => (promotion_limits()->>'stale')::int);
  get diagnostics a = row_count;
  delete from discover_mores where status <> 'waiting' and done_at < p_now - make_interval(days => (promotion_limits()->>'keep')::int);
  get diagnostics b = row_count;
  delete from promotion_days where day < (p_now at time zone 'Australia/Brisbane')::date - 730;
  get diagnostics c = row_count;
  return jsonb_build_object('stale', a, 'gone', b, 'days', c);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Who can call what: the server's own, but for the business's counts and the limits
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.promotion_limits() from public;
grant execute on function public.promotion_limits() to authenticated, service_role;
revoke all on function public.promotion_levels() from public;
grant execute on function public.promotion_levels() to authenticated, service_role;
revoke all on function public.store_promotions(bigint) from public, anon, authenticated;
revoke all on function public.seller_promotions(uuid) from public, anon, authenticated;
revoke all on function public.suggest_email_pick(uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.recent_view(bigint) from public, anon;
revoke all on function public.discover_member_ok(uuid, bigint) from public, anon, authenticated;
revoke all on function public.discover_note(uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.watchlist_discover() from public, anon, authenticated;
revoke all on function public.discover_due(timestamptz, int) from public, anon, authenticated;
revoke all on function public.discover_pick(bigint, timestamptz, text) from public, anon, authenticated;
revoke all on function public.queue_discover_email(bigint, text, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.discover_skip(bigint, text, timestamptz) from public, anon, authenticated;
revoke all on function public.promotion_counted(bigint, text, timestamptz) from public, anon, authenticated;
revoke all on function public.dealer_promotions(int) from public, anon;
revoke all on function public.promotions_prune(timestamptz) from public, anon, authenticated;
grant execute on function public.store_promotions(bigint) to service_role;
grant execute on function public.seller_promotions(uuid) to service_role;
grant execute on function public.suggest_email_pick(uuid, timestamptz, text) to service_role;
grant execute on function public.recent_view(bigint) to authenticated, service_role;
grant execute on function public.discover_member_ok(uuid, bigint) to service_role;
grant execute on function public.discover_note(uuid, bigint, text) to service_role;
grant execute on function public.discover_due(timestamptz, int) to service_role;
grant execute on function public.discover_pick(bigint, timestamptz, text) to service_role;
grant execute on function public.queue_discover_email(bigint, text, text, jsonb, timestamptz) to service_role;
grant execute on function public.discover_skip(bigint, text, timestamptz) to service_role;
grant execute on function public.promotion_counted(bigint, text, timestamptz) to service_role;
grant execute on function public.dealer_promotions(int) to authenticated, service_role;
grant execute on function public.promotions_prune(timestamptz) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The terms' version: 27 December 2026 (the promotions in section 14 of the terms and section 11 of the seller
--    terms): members accept them again before they bid, and sellers before they list
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-27", "seller_version": "2026-12-27"}' where key = 'terms';
