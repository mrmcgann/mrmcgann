-- Tyrebiter the Trade Me way: watchlist reminders and favourite sellers (migration 54; register section 27;
-- docs/trade-me-spec.md).
--
-- 1. Watchlist reminders, as Trade Me does them: each watched listing reminds 1, 12 or 24 hours before it closes, or not
--    at all, and the member's choice is kept for the next one they watch ("Always use this"). Every watched listing that
--    reminds also gets the hour-before alert (Trade Me's automatic push). Bidding still adds a listing to the watchlist.
-- 2. Favourite sellers: a member saves a seller (by their member name) and hears when that seller lists something new:
--    at most once a day per seller, so a store listing fifty things doesn't send fifty alerts.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Watchlist reminders
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.watchlist add column if not exists remind_hours smallint check (remind_hours in (1, 12, 24));
alter table public.watchlist add column if not exists reminded_early_at timestamptz;
update public.watchlist set remind_hours = 1 where remind_hours is null;
-- No defaults: a watch that doesn't say takes the member's own choice (the trigger below fills both before the NOT NULL
-- checks run), so the website, the app and a bid adding a listing to the watchlist all follow it.
alter table public.watchlist alter column remind_hours set not null;
alter table public.watchlist alter column remind drop default;
-- the member's choice for the next listing they watch (null: no reminder)
alter table public.profiles add column if not exists remind_default smallint default 1 check (remind_default in (1, 12, 24));

create index if not exists watchlist_remind_early on public.watchlist (lot_id) where remind and remind_hours > 1 and reminded_early_at is null;

create or replace function public.watchlist_remind_default() returns trigger
language plpgsql security definer set search_path = public as $$
declare d smallint;
begin
  if new.remind is null or new.remind_hours is null then
    select remind_default into d from profiles where id = new.user_id;
    if new.remind is null then new.remind := d is not null; end if;
    if new.remind_hours is null then new.remind_hours := coalesce(d, 1); end if;
  end if;
  return new;
end $$;
drop trigger if exists watchlist_remind_default on public.watchlist;
create trigger watchlist_remind_default before insert on public.watchlist for each row execute function public.watchlist_remind_default();

-- The reminder's title (word for word with reminderTitle() in src/lib/reminders.ts).
create or replace function public.reminder_title(p_hours int, p_title text) returns text
language sql immutable as $$
  select case p_hours when 24 then 'Closing within 24 hours: ' when 12 then 'Closing within 12 hours: ' else 'Closing within the hour: ' end || coalesce(p_title, '')
$$;

-- What it's at, for the reminder's body: "Current bid $1,250." or "Starting price $500."
create or replace function public.reminder_price(p_bids int, p_current numeric, p_start numeric) returns text
language sql immutable as $$
  select case when coalesce(p_bids, 0) > 0 then 'Current bid $' || to_char(p_current, 'FM999,999,990') || '.'
              else 'Starting price $' || to_char(greatest(coalesce(p_current, 0), coalesce(p_start, 0)), 'FM999,999,990') || '.' end
$$;

create or replace function public.queue_ending_reminders(p_limit int default 20000) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; r record;
begin
  -- 12 or 24 hours before (once), while there's more than two hours to go: the hour-before alert follows
  for r in
    with due as (
      select w.user_id, w.lot_id, w.remind_hours from watchlist w join lots l on l.id = w.lot_id
      where w.remind and w.remind_hours > 1 and w.reminded_early_at is null
        and l.status = 'live' and l.live_state is null
        and l.ends_at > now() + interval '2 hours' and l.ends_at <= now() + make_interval(hours => w.remind_hours)
      limit p_limit for update of w skip locked
    ), upd as (
      update watchlist w set reminded_early_at = now() from due where w.user_id = due.user_id and w.lot_id = due.lot_id returning due.*
    )
    select upd.lot_id, upd.remind_hours, array_agg(upd.user_id) users, max(l.title) title, max(l.ends_at) ends_at, max(l.state) state,
           max(l.bid_count) bids, max(l.current_bid) cur, max(l.start_price) start
    from upd join lots l on l.id = upd.lot_id
    group by upd.lot_id, upd.remind_hours
  loop
    n := n + queue_notice_many(r.users, 'ending', reminder_title(r.remind_hours, r.title),
      'It closes ' || local_when(r.ends_at, r.state) || '. ' || reminder_price(r.bids, r.cur, r.start),
      '/lot/' || r.lot_id, 'ending' || r.remind_hours || ':' || r.lot_id, r.ends_at);
  end loop;

  -- the hour before (every watched listing that reminds; the live room's own words for a vehicle in a live auction)
  for r in
    with due as (
      select w.user_id, w.lot_id, l.title from watchlist w join lots l on l.id = w.lot_id
      where l.status = 'live' and l.ends_at > now() and l.ends_at <= now() + interval '1 hour'
        and w.remind and w.reminded_at is null
      limit p_limit for update of w skip locked
    ), upd as (
      update watchlist w set reminded_at = now() from due where w.user_id = due.user_id and w.lot_id = due.lot_id returning due.*
    )
    select upd.lot_id, upd.title, array_agg(upd.user_id) users, max(l.ends_at) ends_at, max(l.live_state) live_state, max(s.slug) slug,
           max(l.state) state, max(l.bid_count) bids, max(l.current_bid) cur, max(l.start_price) start, max(l.fees ->> 'pay_mode') pay_mode
    from upd join lots l on l.id = upd.lot_id left join sales s on s.id = l.sale_id and s.mode = 'live'
    group by upd.lot_id, upd.title
  loop
    if r.live_state in ('waiting', 'open') and r.slug is not null then
      n := n + queue_notice_many(r.users, 'ending', 'Up in about an hour: ' || r.title,
        'A vehicle on your watchlist is due in the live auction in about an hour (an estimate: it depends on the vehicles before it). Join the live room to bid, or leave an early bid on the listing.',
        '/live/' || r.slug, 'ending:' || r.lot_id, r.ends_at + interval '1 hour');
    elsif r.pay_mode = 'direct' then
      n := n + queue_notice_many(r.users, 'ending', reminder_title(1, r.title),
        'It closes ' || local_when(r.ends_at, r.state) || '. ' || reminder_price(r.bids, r.cur, r.start),
        '/lot/' || r.lot_id, 'ending:' || r.lot_id, r.ends_at);
    else -- the agent model's words, unchanged
      n := n + queue_notice_many(r.users, 'ending', 'Ending within the hour: ' || r.title,
        'A vehicle on your watchlist ends within the hour.', '/lot/' || r.lot_id, 'ending:' || r.lot_id, r.ends_at);
    end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Favourite sellers
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.favourite_sellers (
  user_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, seller_id),
  check (user_id <> seller_id)
);
create index if not exists favourite_sellers_seller on public.favourite_sellers (seller_id);
alter table public.favourite_sellers enable row level security;
drop policy if exists favourite_sellers_own on public.favourite_sellers;
create policy favourite_sellers_own on public.favourite_sellers for select to authenticated using (user_id = (select auth.uid()));
-- written only through favourite_seller()

-- One alert a day per seller per member (server only: no policies)
create table if not exists public.favourite_seller_alerts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid not null,
  day date not null,
  primary key (user_id, seller_id, day)
);
alter table public.favourite_seller_alerts enable row level security;
create index if not exists favourite_seller_alerts_day on public.favourite_seller_alerts (day);

-- Only today's rows matter: the clock clears older ones (in batches, so a big day never holds a long lock).
create or replace function public.prune_favourite_alerts(p_limit int default 50000) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from favourite_seller_alerts where ctid in (
    select ctid from favourite_seller_alerts where day < (now() at time zone 'Australia/Brisbane')::date - 1 limit p_limit);
  get diagnostics n = row_count;
  return n;
end $$;

-- Save or forget a seller, by their member name (members never see each other's account ids).
create or replace function public.favourite_seller(p_name text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_seller uuid; v_name text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select m.user_id, m.name into v_seller, v_name from member_names m join profiles p on p.id = m.user_id
   where lower(m.name) = lower(trim(coalesce(p_name, ''))) and not p.suspended;
  if v_seller is null then raise exception 'no_such_member'; end if;
  if v_seller = v_uid then raise exception 'own_account'; end if;
  if coalesce(p_on, false) then
    if (select count(*) from favourite_sellers where user_id = v_uid) >= 500 then raise exception 'too_many_favourites'; end if;
    insert into favourite_sellers (user_id, seller_id) values (v_uid, v_seller) on conflict do nothing;
  else
    delete from favourite_sellers where user_id = v_uid and seller_id = v_seller;
  end if;
  return jsonb_build_object('name', v_name, 'on', coalesce(p_on, false));
end $$;

-- Whether the member has saved this seller (the button on a listing and a member's page), and whether it's themselves.
create or replace function public.favourite_seller_state(p_name text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', exists (select 1 from favourite_sellers f where f.user_id = auth.uid() and f.seller_id = m.user_id),
                            'self', m.user_id = auth.uid())
    from member_names m where lower(m.name) = lower(trim(coalesce(p_name, ''))) and auth.uid() is not null
$$;

-- The member's favourite sellers: their name, feedback, since when, and how many listings they have live.
create or replace function public.my_favourite_sellers() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', m.name, 'added', f.created_at, 'since', p.created_at,
           'summary', feedback_summary(f.seller_id),
           'live', (select count(*) from lots l where l.seller_id = f.seller_id and l.status = 'live'))
           order by f.created_at desc), '[]'::jsonb)
    from favourite_sellers f join member_names m on m.user_id = f.seller_id join profiles p on p.id = f.seller_id
   where f.user_id = auth.uid() and not p.suspended
$$;

-- A listing going live on the marketplace tells the members who saved its seller (once a day per seller).
create or replace function public.notify_favourite_followers() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_users uuid[];
begin
  if new.status <> 'live' or new.seller_id is null or (tg_op = 'UPDATE' and old.status = 'live') then return null; end if;
  if coalesce(new.fees ->> 'pay_mode', '') <> 'direct' then return null; end if;
  select m.name into v_name from member_names m join profiles p on p.id = m.user_id where m.user_id = new.seller_id and not p.suspended;
  if v_name is null then return null; end if;
  with sent as (
    insert into favourite_seller_alerts (user_id, seller_id, day)
    select f.user_id, f.seller_id, (now() at time zone 'Australia/Brisbane')::date from favourite_sellers f where f.seller_id = new.seller_id
    on conflict do nothing returning user_id
  ) select array_agg(user_id) into v_users from sent;
  if v_users is not null then
    perform queue_notice_many(v_users, 'favourites', v_name || ' listed something new',
      new.title || '. ' || reminder_price(new.bid_count, new.current_bid, new.start_price), '/lot/' || new.id, 'fav:' || new.id, new.ends_at);
  end if;
  return null;
end $$;
drop trigger if exists zz_lot_favourites on public.lots;
create trigger zz_lot_favourites after insert or update of status on public.lots for each row execute function public.notify_favourite_followers();

-- The member's own position on a listing, now with whether they've saved its seller.
create or replace function public.my_lot_state(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'my_max', (select max_amount from max_bids where lot_id = p_lot and bidder_id = auth.uid()),
    'is_leader', (select leader_id = auth.uid() from lots where id = p_lot),
    'is_seller', (select seller_id = auth.uid() from lots where id = p_lot),
    'watched', exists (select 1 from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'remind_hours', (select case when remind then remind_hours end from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'favourite_seller', exists (select 1 from favourite_sellers f join lots l on l.seller_id = f.seller_id where l.id = p_lot and f.user_id = auth.uid()),
    'invoice_id', (select id from invoices where lot_id = p_lot and buyer_id = auth.uid() and status <> 'cancelled' limit 1),
    'last_offer', (select jsonb_build_object('amount', amount, 'status', status) from offers where lot_id = p_lot and user_id = auth.uid() order by created_at desc limit 1),
    'inspection', (select jsonb_build_object('day', preferred_day, 'time', preferred_time, 'status', status) from inspections
                    where lot_id = p_lot and user_id = auth.uid() and status <> 'cancelled' limit 1),
    'questions', (select coalesce(jsonb_agg(jsonb_build_object('question', question, 'answer', answer, 'status', status) order by created_at), '[]')
                    from lot_questions where lot_id = p_lot and user_id = auth.uid()))
  where auth.uid() is not null;
$$;

-- The new alert kind 'favourites' (a saved seller listed something) pushes and emails unless the member turns it off:
-- push_wanted() and queue_notice_many() already treat a kind the member hasn't set that way; the Android channel is
-- 'updates' (src/lib/push.ts).

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.favourite_seller(text, boolean) from public, anon;
revoke execute on function public.my_favourite_sellers() from public, anon;
revoke execute on function public.favourite_seller_state(text) from public, anon;
revoke execute on function public.notify_favourite_followers() from public, anon;
revoke execute on function public.watchlist_remind_default() from public, anon;
revoke execute on function public.queue_ending_reminders(int) from public, anon, authenticated;
revoke execute on function public.prune_favourite_alerts(int) from public, anon, authenticated;
grant execute on function public.favourite_seller(text, boolean) to authenticated, service_role;
grant execute on function public.my_favourite_sellers() to authenticated, service_role;
grant execute on function public.favourite_seller_state(text) to authenticated, service_role;
grant execute on function public.queue_ending_reminders(int) to service_role;
grant execute on function public.prune_favourite_alerts(int) to service_role;
