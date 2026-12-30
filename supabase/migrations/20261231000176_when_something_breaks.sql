-- When something breaks (build 24 of the comparison; docs/ecosystem-plan.md, stage 7, part 2; tests/breaks breaks each part on
-- purpose and says what still works).
--
-- Every company we ask things of, and every part of our own, will be slow, stuck or gone at some time. What each of them
-- costs a member when that happens was tried, one at a time, and this is the database's side of what was wrong:
--   1  a press that's tried again, because its answer never came back, is done once
--   2  a log-in is never lost because an answer was
--   3  a card payment Stripe didn't answer about is found out about, never guessed at; one that arrives always counts
--   4  auctions due to close while nobody could bid get more time by themselves, and nothing closes in the dark
--   5  which companies aren't answering: for the pages, our team and the status page

-- 1. A press, done once. The website and both apps give each press a name of its own (Idempotency-Key) and send it again
--    themselves when no answer comes, as happens on a phone that's going in and out of range. The answer to a press is
--    kept for a day, so the second try gets the first one's. What the press makes is named after it too, in the same
--    transaction (once_claims): so if we stopped between doing it and keeping the answer, it still isn't done again.
create table if not exists public.once_answers (
  who text not null check (char_length(who) between 1 and 80),
  key text not null check (key ~ '^[A-Za-z0-9_-]{8,64}$'),
  -- what was asked (a fingerprint of the address and what was sent): one name is one thing
  what text not null check (char_length(what) between 1 and 80),
  started_at timestamptz not null default clock_timestamp(),
  status int check (status between 200 and 499),
  body text check (octet_length(body) <= 262144),
  primary key (who, key)
);
create index if not exists once_answers_started on public.once_answers (started_at);
alter table public.once_answers enable row level security;
revoke all on public.once_answers from anon, authenticated;
grant select, insert, update, delete on public.once_answers to service_role;

create table if not exists public.once_claims (
  key text not null,
  what text not null,
  xact xid8 not null default pg_current_xact_id(),
  at timestamptz not null default now(),
  answer jsonb,
  primary key (key, what)
);
create index if not exists once_claims_at on public.once_claims (at);
alter table public.once_claims enable row level security;
revoke all on public.once_claims from anon, authenticated;
grant select, insert, update, delete on public.once_claims to service_role;

-- A press starts: go; or the answer it had; or it's still being done; or that name was something else's. One whose server
-- stopped part-way can be tried again after a minute (longer than any press takes).
create or replace function public.once_start(p_who text, p_key text, p_what text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a once_answers%rowtype;
begin
  perform set_config('synchronous_commit', 'off', true);
  insert into once_answers (who, key, what) values (p_who, p_key, p_what) on conflict do nothing;
  if found then return '{"go": true}'::jsonb; end if;
  select * into a from once_answers where who = p_who and key = p_key for update;
  if not found then return '{"running": true}'::jsonb; end if;
  if a.what <> p_what then return '{"other": true}'::jsonb; end if;
  if a.status is not null then return jsonb_build_object('status', a.status, 'body', a.body); end if;
  if a.started_at > clock_timestamp() - interval '1 minute' then return '{"running": true}'::jsonb; end if;
  update once_answers set started_at = clock_timestamp() where who = p_who and key = p_key;
  return '{"go": true, "again": true}'::jsonb;
end $$;

-- What it was answered with (null: nothing was done, so the next try does it).
create or replace function public.once_done(p_who text, p_key text, p_status int, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('synchronous_commit', 'off', true);
  if p_status is null then
    delete from once_answers where who = p_who and key = p_key;
  else
    update once_answers set status = p_status, body = p_body where who = p_who and key = p_key;
  end if;
end $$;

-- What a press makes is named after it (the API says which press this is: tyrebiter.once), so making it twice is refused.
create or replace function public.once_claim() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into once_claims as c (key, what) values (current_setting('tyrebiter.once', true), tg_table_name)
    on conflict (key, what) do update set at = c.at where c.xact = pg_current_xact_id();
  if not found then raise exception 'once_done'; end if;
  return new;
end $$;

do $$
declare t text;
begin
  -- a purchase, a cash-out, a top-up, something bought on its own, an offer, a question, a message, an email to a seller, a dispute's message
  foreach t in array array['invoices', 'balance_withdrawals', 'balance_topups', 'service_sales', 'price_offers', 'lot_questions', 'chat_messages', 'lot_enquiries', 'trade_dispute_messages'] loop
    execute format('drop trigger if exists aaa_once on public.%I', t);
    execute format('create trigger aaa_once before insert on public.%I for each row when (coalesce(current_setting(''tyrebiter.once'', true), '''') <> '''') execute function public.once_claim()', t);
  end loop;
end $$;

-- A bid, once: its answer is kept in the bid's own transaction, so a try sent again is told what the first one did.
create or replace function public.bid_once(p_key text, p_lot bigint, p_max numeric, p_auto boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_key text := auth.uid()::text || ':' || p_key; v_answer jsonb;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  insert into once_claims (key, what) values (v_key, 'bid') on conflict do nothing;
  if not found then
    select answer into v_answer from once_claims where key = v_key and what = 'bid';
    return v_answer;
  end if;
  v_answer := place_bid(p_lot, p_max, p_auto);
  update once_claims set answer = v_answer where key = v_key and what = 'bid';
  return v_answer;
end $$;

-- A day is long enough for any phone to try again.
create or replace function public.once_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  delete from once_answers where started_at < now() - interval '1 day';
  get diagnostics n = row_count;
  delete from once_claims where at < now() - interval '1 day';
  get diagnostics m = row_count;
  return n + m;
end $$;

revoke all on function public.once_start(text, text, text), public.once_done(text, text, int, text), public.once_claim(), public.once_prune(),
  public.bid_once(text, bigint, numeric, boolean) from public, anon, authenticated;
grant execute on function public.once_start(text, text, text), public.once_done(text, text, int, text), public.once_prune() to service_role;
grant execute on function public.bid_once(text, bigint, numeric, boolean) to authenticated, service_role;

-- 2. A log-in kept (our own sign-in, migration 70). A refresh token is traded for a new one each time, and one used again
--    later ended the session, as it can mean somebody copied it. But it's also what a phone does when the answer with the
--    new one never reached it. So: used again, on the same device, while the one it was traded for has never been used, it's
--    traded again and that one's dropped. If the dropped one turns up after all, two are holding the session, and it ends.
alter table signin.refresh_tokens add column if not exists parent bytea, add column if not exists dropped_at timestamptz;
create index if not exists refresh_tokens_parent on signin.refresh_tokens (parent) where parent is not null;
drop function if exists signin.refresh(bytea, bytea, int);
create or replace function signin.refresh(p_old bytea, p_new bytea, p_grace int, p_device bytea default null) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare t signin.refresh_tokens; s signin.sessions; a signin.accounts;
begin
  select * into t from signin.refresh_tokens where token_hash = p_old for update;
  if not found then return jsonb_build_object('error', 'signInAgain'); end if;
  select * into s from signin.sessions where id = t.session_id for update;
  select * into a from signin.accounts where user_id = s.user_id;
  if s.ended_at is not null or s.ends_at <= now() or a.stamp <> s.stamp then return jsonb_build_object('error', 'signInAgain'); end if;
  if t.dropped_at is not null or (t.used_at is not null and t.used_at < now() - make_interval(secs => p_grace) and (
       not exists (select 1 from signin.refresh_tokens c where c.parent = p_old)
       or exists (select 1 from signin.refresh_tokens c where c.parent = p_old and c.used_at is not null)
       or (s.device_id is not null and not exists (select 1 from signin.devices d where d.id = s.device_id and d.key_hash = p_device)))) then
    update signin.sessions set ended_at = now(), ended_why = 'reused' where id = s.id;
    return jsonb_build_object('error', 'signInAgain');
  end if;
  if t.used_at < now() - make_interval(secs => p_grace) then
    update signin.refresh_tokens set dropped_at = now() where parent = p_old and dropped_at is null;
  end if;
  update signin.refresh_tokens set used_at = coalesce(used_at, now()) where token_hash = p_old;
  insert into signin.refresh_tokens (token_hash, session_id, parent) values (p_new, s.id, p_old);
  update signin.sessions set refreshed_at = now() where id = s.id;
  return jsonb_build_object('session', s.id, 'user', s.user_id, 'email', a.email, 'aal', s.aal, 'amr', s.amr);
end $$;
revoke all on function signin.refresh(bytea, bytea, int, bytea) from public, anon, authenticated;
grant execute on function signin.refresh(bytea, bytea, int, bytea) to service_role;
-- 3. Card payments Stripe didn't answer about. A saved card is charged by one call to Stripe, and when its answer doesn't
--    come nobody knows yet whether the card was charged: Stripe's told us so a moment later, or never got the call. Saying
--    "it didn't start" was a guess, and a wrong one charged somebody for nothing. So it's kept here, the member's told we're
--    finding out, and the clock asks Stripe (Services/PaymentWaits.cs): it went through, and it's recorded as any other
--    payment is; or it didn't, and they're told their card wasn't charged.
create table if not exists public.payment_waits (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('topup', 'listing_fee', 'service')),
  -- the top-up, the listing or the sale it's for
  item bigint not null,
  -- what it's for in words ("$50.00 onto your balance"), and where they'd try again
  what text not null check (char_length(what) between 1 and 200),
  link text not null check (link like '/%' and char_length(link) <= 200),
  customer text not null,
  cents bigint not null check (cents > 0),
  -- our own name for this try, which the payment carries if Stripe has it
  key text not null unique,
  started_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'paid', 'not_taken')),
  next_at timestamptz not null default now() + interval '20 seconds',
  tries int not null default 0,
  intent text,
  closed_at timestamptz,
  constraint payment_waits_closed check ((status = 'waiting') = (closed_at is null))
);
create index if not exists payment_waits_due on public.payment_waits (next_at) where status = 'waiting';
create index if not exists payment_waits_user on public.payment_waits (user_id, kind) where status = 'waiting';
alter table public.payment_waits enable row level security;
revoke all on public.payment_waits from anon, authenticated;
grant select, insert, update, delete on public.payment_waits to service_role;

create or replace function public.payment_wait_start(p_user uuid, p_kind text, p_item bigint, p_what text, p_link text, p_customer text, p_cents bigint, p_key text) returns bigint
language sql security definer set search_path = public as $$
  insert into payment_waits (user_id, kind, item, what, link, customer, cents, key) values (p_user, p_kind, p_item, p_what, p_link, p_customer, p_cents, p_key)
  on conflict (key) do update set next_at = least(payment_waits.next_at, excluded.next_at)
  returning id
$$;

-- Whether we're still finding out about one of theirs (for this listing or sale; any top-up of theirs for a top-up), so
-- nobody pays twice while they wait to hear.
create or replace function public.payment_wait_open(p_user uuid, p_kind text, p_item bigint default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from payment_waits where user_id = p_user and kind = p_kind and (p_item is null or item = p_item) and status = 'waiting')
$$;

-- The ones to ask Stripe about now, each ours for two minutes; then less and less often, for as long as it takes.
create or replace function public.payment_waits_due(p_limit int default 20) returns setof public.payment_waits
language sql security definer set search_path = public as $$
  update payment_waits w set tries = w.tries + 1, next_at = now() + make_interval(mins => least(60, 2 * greatest(1, w.tries)))
  from (select id from payment_waits where status = 'waiting' and next_at <= now() order by next_at limit p_limit for update skip locked) d
  where w.id = d.id returning w.*
$$;

-- What became of it. One that never went through: the top-up isn't left waiting, and they're told their card wasn't charged.
create or replace function public.payment_wait_close(p_id bigint, p_status text, p_intent text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare w payment_waits%rowtype;
begin
  update payment_waits set status = p_status, intent = coalesce(p_intent, intent), closed_at = now() where id = p_id and status = 'waiting' returning * into w;
  if not found then return false; end if;
  if p_status = 'not_taken' then
    if w.kind = 'topup' then update balance_topups set status = 'cancelled' where id = w.item and status = 'pending'; end if;
    perform queue_notice(w.user_id, 'account', 'Your card wasn''t charged',
      'Stripe, who take our card payments, didn''t answer when you paid $' || to_char(w.cents / 100.0, 'FM999,990.00') || ' for ' || w.what
        || ', so we checked with them: it never went through, and your card wasn''t charged. Try again when you''re ready.',
      w.link, 'payment-wait:' || w.id);
  end if;
  return true;
end $$;

create or replace function public.payment_waits_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from payment_waits where closed_at < now() - interval '90 days';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.payment_wait_start(uuid, text, bigint, text, text, text, bigint, text), public.payment_wait_open(uuid, text, bigint), public.payment_waits_due(int),
  public.payment_wait_close(bigint, text, text), public.payment_waits_prune() from public, anon, authenticated;
grant execute on function public.payment_wait_start(uuid, text, bigint, text, text, text, bigint, text), public.payment_wait_open(uuid, text, bigint), public.payment_waits_due(int),
  public.payment_wait_close(bigint, text, text), public.payment_waits_prune() to service_role;

-- Money that arrives by card is put on the balance whenever it arrives. (A bank payment for one that's closed is still our
-- team's to look at: migration 73.)
create or replace function public.record_topup(p_topup bigint, p_provider_ref text, p_received numeric default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.balance_topups%rowtype; v_credit numeric; v_first boolean;
begin
  select * into t from balance_topups where id = p_topup for update;
  if not found then raise exception 'topup_not_found'; end if;
  if t.status = 'paid' then return jsonb_build_object('id', t.id, 'already', true); end if;
  -- a card that was charged always counts, even if we'd given up on it (or they had): the money's theirs
  if t.status <> 'pending' and not (t.method = 'card' and t.status in ('cancelled', 'failed')) then raise exception 'topup_closed'; end if;
  -- a bank payment of a different amount: the fee comes off what arrived
  v_credit := case when p_received is null or p_received = t.total then t.amount else round(p_received - t.fee, 2) end;
  if v_credit <= 0 then raise exception 'topup_too_small'; end if;
  update balance_topups set status = 'paid', paid_at = now(), provider_ref = coalesce(p_provider_ref, provider_ref),
         amount = v_credit, total = v_credit + fee
   where id = t.id;
  insert into balance_entries (user_id, kind, amount, topup_id, note)
  values (t.user_id, 'topup', v_credit, t.id, 'Top-up ' || t.reference);
  v_first := v_credit >= balance_setting('min_topup', 10)
             and exists (select 1 from profiles where id = t.user_id and authenticated_at is null);
  if v_first then
    update profiles set authenticated_at = now() where id = t.user_id;
  end if;
  if t.source = 'autopay' then
    -- AutoPay's weekly charge (migration 133): what it paid, and from which card
    perform queue_notice(t.user_id, 'account', 'AutoPay paid your fees',
      'We charged your ' || coalesce((select card_name from autopay_charges where topup_id = t.id), 'card') || ' '
        || autopay_money(v_credit + t.fee) || ': ' || autopay_money(v_credit) || ' for the Tyrebiter fees you owed, and the '
        || autopay_money(t.fee) || ' top-up fee (GST included). It''s on your balance as a top-up.',
      '/account/autopay', 'topup:' || t.id);
  else
    perform queue_notice(t.user_id, 'account',
      case when v_first then 'You''re authenticated' else 'Your balance is topped up' end,
      '$' || to_char(v_credit, 'FM999,990.00') || ' is on your Tyrebiter balance'
        || case when v_first then '. You can now bid, buy, make offers, ask questions and list.' else '.' end,
      '/account/balance', 'topup:' || t.id);
  end if;
  return jsonb_build_object('id', t.id, 'credited', v_credit, 'authenticated', v_first);
end $$;

-- 4. Auctions, when nobody could bid. Whether people could is kept minute by minute: each API server says how many of its own
--    looks at the database were answered (one a second) and how many bids were, and Site health says whether the front door
--    opened. While the database is away the servers remember, and write it down once it's back. After two minutes or more
--    of it, the auctions that were due to close then, or in the half hour after, close later by themselves: an hour for a
--    short one, a day for a long one. Until that's done nothing closes. Our team can still move more by hand (migration
--    101), or turn this off (settings `outages`).
create table if not exists public.site_minutes (
  minute timestamptz primary key check (minute = date_trunc('minute', minute)),
  looks int not null default 0,
  missed int not null default 0,
  bids int not null default 0,
  bids_failed int not null default 0,
  -- how many people's requests were answered, whatever they asked for
  asked int not null default 0,
  -- the site's own pages, asked for from outside (Site health): they came, or they didn't
  door boolean
);
alter table public.site_minutes enable row level security;
revoke all on public.site_minutes from anon, authenticated;
grant select, insert, update, delete on public.site_minutes to service_role;

create table if not exists public.outages (
  id bigint generated always as identity primary key,
  from_at timestamptz not null unique,
  to_at timestamptz not null check (to_at > from_at),
  minutes int not null check (minutes > 0),
  hours int not null check (hours between 1 and 24),
  extension_id bigint references public.closing_extensions(id) on delete set null,
  post_id bigint references public.status_posts(id) on delete set null,
  noticed_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists outages_undone on public.outages (id) where done_at is null;
alter table public.outages enable row level security;
revoke all on public.outages from anon, authenticated;
grant select, insert, update, delete on public.outages to service_role;

insert into public.settings (key, value) values ('outages', '{"on": true}') on conflict (key) do nothing;

-- least: minutes in a row that count; after: how long after it's over closing times still move; say: from how many minutes the
-- status page says so even when nothing had to move; keep: days of minutes kept.
create or replace function public.outage_limits() returns jsonb language sql immutable as $$
  select '{"least": 2, "after": 30, "say": 10, "keep": 35}'::jsonb
$$;

-- How much later, in hours: the reference site's own practice (an hour for ten minutes, two for forty, four for an hour and
-- a half), and a day for two hours or more, as eBay does.
create or replace function public.outage_hours(p_minutes int) returns int language sql immutable as $$
  select case when p_minutes < 30 then 1 when p_minutes < 60 then 2 when p_minutes < 120 then 4 else 24 end
$$;

-- [["2026-12-30T07:15:00Z", looks, missed, bids, bids that failed, people's requests], …] from one server.
create or replace function public.site_minutes_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('synchronous_commit', 'off', true);
  insert into site_minutes as m (minute, looks, missed, bids, bids_failed, asked)
    select date_trunc('minute', (e ->> 0)::timestamptz), sum((e ->> 1)::int), sum((e ->> 2)::int), sum((e ->> 3)::int), sum((e ->> 4)::int), sum((e ->> 5)::int)
    from jsonb_array_elements(p) e group by 1 order by 1
    on conflict (minute) do update set looks = m.looks + excluded.looks, missed = m.missed + excluded.missed, bids = m.bids + excluded.bids,
      bids_failed = m.bids_failed + excluded.bids_failed, asked = m.asked + excluded.asked;
end $$;

create or replace function public.site_door(p_open boolean, p_at timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  insert into site_minutes as m (minute, door) values (date_trunc('minute', p_at), p_open)
  on conflict (minute) do update set door = coalesce(m.door, true) and excluded.door
$$;

-- Whether people could bid in a minute. With no word from any server they couldn't, unless our own clock ran in it (then it's
-- only the record that's missing). A front door that didn't open counts when far fewer people than usual got in, since the
-- look from outside can fail by itself.
create or replace function public.site_minute_worked(p_minute timestamptz) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare m site_minutes%rowtype; v_usual numeric;
begin
  select * into m from site_minutes where minute = p_minute;
  if not found or m.looks + m.missed + m.bids + m.bids_failed = 0 then
    return exists (select 1 from clock_runs where started_at >= p_minute and started_at < p_minute + interval '1 minute');
  end if;
  if m.looks < m.missed then return false; end if;
  if m.bids_failed > m.bids and m.bids + m.bids_failed >= 5 then return false; end if;
  if m.door is distinct from false then return true; end if;
  select avg(x.asked) into v_usual from (select asked from site_minutes where minute < p_minute and door order by minute desc limit 30) x;
  return m.asked >= coalesce(v_usual, 0) / 3;
end $$;

-- Before anything closes, each minute: whether to hold off (nobody could bid in the last minute, or auctions are still being
-- moved), having noticed any outage since the last look. Nothing's held until there's a record of it working to go by.
create or replace function public.outage_check(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lim jsonb := outage_limits(); v_now timestamptz := date_trunc('minute', p_now); v_at timestamptz; v_good timestamptz; v_bad int := 0; v_noticed int := 0;
begin
  if (select count(*) from (select 1 from site_minutes where looks > 0 limit 10) x) < 10 then return '{"hold": false, "moving": false}'::jsonb; end if;
  perform pg_advisory_xact_lock(hashtext('outages'));
  -- on from the last minute we know it worked. Turned off, nothing's looked for, and it starts afresh when it's back on
  select (value ->> 'worked')::timestamptz into v_good from health_marks where key = 'site_minutes';
  if (select value -> 'on' from settings where key = 'outages') = 'false'::jsonb then v_good := v_now - interval '1 minute'; end if;
  v_good := coalesce(v_good, greatest((select min(minute) from site_minutes where looks > 0), v_now - interval '15 minutes'));
  v_at := v_good + interval '1 minute';
  while v_at < v_now loop
    if site_minute_worked(v_at) then
      if v_bad >= (lim ->> 'least')::int then
        insert into outages (from_at, to_at, minutes, hours) values (v_good, v_at, v_bad, outage_hours(v_bad)) on conflict (from_at) do nothing;
        v_noticed := v_noticed + 1;
      end if;
      v_bad := 0;
      v_good := v_at;
    else
      v_bad := v_bad + 1;
    end if;
    v_at := v_at + interval '1 minute';
  end loop;
  insert into health_marks (key, at, value) values ('site_minutes', now(), jsonb_build_object('worked', v_good, 'bad', v_bad))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return jsonb_build_object('hold', v_bad > 0, 'bad', v_bad, 'noticed', v_noticed, 'moving', exists (select 1 from outages where done_at is null));
end $$;

-- An automatic one can be for an outage longer than a day (nothing closed in it either).
alter table public.closing_extensions drop constraint if exists closing_extensions_window;
alter table public.closing_extensions add constraint closing_extensions_window check (to_at > from_at and (made_by is null or to_at <= from_at + interval '24 hours'));

-- The auctions due to close in a window that haven't been moved for one that meets it (migration 101's, found by what's live).
create or replace function public.extend_targets(p_from timestamptz, p_to timestamptz) returns table (id bigint)
language sql stable security definer set search_path = public as $$
  select x.id from (
    select l.id, l.ends_at from live_lots l where l.method = 'auction' and l.sale_id is null and l.ends_at between p_from and p_to
    union all
    select l.id, l.ends_at from lots l where l.status = 'scheduled' and l.method = 'auction' and l.sale_id is null and l.ends_at between p_from and p_to) x
  where not exists (select 1 from closing_extension_lots cl join closing_extensions ce on ce.id = cl.extension_id
                    where cl.lot_id = x.id and ce.from_at <= p_to and ce.to_at >= p_from)
  order by x.ends_at, x.id
$$;

-- How much later everything in a window closes: the hours chosen, and enough that each has at least an hour from when they were
-- moved. The same for each, so none of them end up closing on top of one another.
create or replace function public.extend_by(p_from timestamptz, p_hours int, p_made timestamptz) returns interval language sql immutable as $$
  select greatest(make_interval(hours => p_hours), p_made + interval '1 hour' - p_from)
$$;

-- "2 hours", or "at least 1 hour" when it's more than that.
create or replace function public.extend_words(p_hours int, p_by interval) returns text language sql immutable as $$
  select case when p_by > make_interval(hours => p_hours) then 'at least ' else '' end || p_hours || case when p_hours = 1 then ' hour' else ' hours' end
$$;

-- "19 minutes", "2 hours", "3 hours 20 minutes".
create or replace function public.minutes_words(p_minutes int) returns text language sql immutable as $$
  select case when p_minutes < 60 then p_minutes || case when p_minutes = 1 then ' minute' else ' minutes' end
    else (p_minutes / 60) || case when p_minutes / 60 = 1 then ' hour' else ' hours' end
      || case when p_minutes % 60 = 0 then '' else ' ' || (p_minutes % 60) || case when p_minutes % 60 = 1 then ' minute' else ' minutes' end end end
$$;

-- One auction moved later, and everyone it matters to told (for the staff's own tool and for an outage).
create or replace function public.extend_closing_lot(p_ext bigint, p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e closing_extensions%rowtype; l record; v_new timestamptz; v_because text; v_bidders uuid[]; v_watchers uuid[];
begin
  select * into e from closing_extensions where id = p_ext;
  select id, title, state, ends_at, status into l from lots where id = p_lot for update;
  -- closed (or moved) while we got to it
  if l.status not in ('scheduled', 'live') or l.ends_at not between e.from_at and e.to_at then return null; end if;
  v_new := l.ends_at + extend_by(e.from_at, e.hours, e.made_at);
  v_because := case e.reason when 'outage' then 'Tyrebiter wasn''t working properly around when it was due to close'
                             else 'of planned maintenance on Tyrebiter around when it was due to close' end;
  update lots set ends_at = v_new, updated_at = now() where id = l.id;
  insert into closing_extension_lots (extension_id, lot_id, was_at, new_at) values (e.id, l.id, l.ends_at, v_new);
  select array_agg(distinct b.bidder_id) into v_bidders from bids b where b.lot_id = l.id;
  select array_agg(distinct w.user_id) into v_watchers from watchlist w where w.lot_id = l.id and not (w.user_id = any(coalesce(v_bidders, '{}'::uuid[])));
  if v_bidders is not null then
    perform queue_notice_many(v_bidders, 'account', 'More time to bid: ' || l.title,
      'We''ve moved the close of an auction you bid on later, because ' || v_because || '. It now closes ' || local_when(v_new, l.state) || '.',
      '/lot/' || l.id, 'extended:' || e.id || ':' || l.id, v_new);
  end if;
  if v_watchers is not null then
    perform queue_notice_many(v_watchers, 'ending', 'An auction you''re watching closes later: ' || l.title,
      'We''ve moved its close later, because ' || v_because || '. It now closes ' || local_when(v_new, l.state) || '.',
      '/lot/' || l.id, 'extended-w:' || e.id || ':' || l.id, v_new);
  end if;
  perform queue_seller_notice(l.id, 'Your auction closes later: ' || l.title,
    'We''ve moved the close of your auction later, because ' || v_because || ', so bidders get a fair chance. It now closes ' || local_when(v_new, l.state) || '.',
    '/sell/dashboard', 'extended:' || e.id || ':' || l.id);
  return jsonb_build_object('id', l.id, 'title', l.title, 'was', l.ends_at, 'new', v_new);
end $$;

-- What's left of putting an outage right: some auctions at a time (a busy evening has thousands, and nobody can bid on the ones
-- being moved until they have been: fifty are a third of a second), then the offers whose time ran out in it, a word on the
-- status page, and one to our team.
create or replace function public.outage_move(p_limit int default 50) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o outages%rowtype; e closing_extensions%rowtype; v_to timestamptz; v_by interval; t record; v_n int := 0; v_seen int := 0; v_words text; v_post bigint; v_status text;
begin
  select * into o from outages where done_at is null order by id limit 1 for update;
  if not found then return '{"moved": 0, "done": true}'::jsonb; end if;
  v_to := o.to_at + make_interval(mins => (outage_limits() ->> 'after')::int);
  if o.extension_id is null then
    insert into closing_extensions (from_at, to_at, hours, reason, why)
      values (o.from_at, v_to, o.hours, 'outage', 'Tyrebiter wasn''t working for ' || minutes_words(o.minutes) || '. Moved by itself.') returning id into o.extension_id;
    update outages set extension_id = o.extension_id where id = o.id;
  end if;
  for t in select x.id from extend_targets(o.from_at, v_to) x limit p_limit loop
    v_seen := v_seen + 1;
    if extend_closing_lot(o.extension_id, t.id) is not null then v_n := v_n + 1; end if;
  end loop;
  update closing_extensions set listings = listings + v_n where id = o.extension_id returning * into e;
  if v_seen = p_limit then return jsonb_build_object('moved', v_n, 'done', false); end if;
  v_by := extend_by(e.from_at, e.hours, e.made_at);
  -- an offer or a counter-offer waiting for an answer, and a Fixed Price Offer: as much longer, never past the listing's own close
  update price_offers p set ends_at = greatest(p.ends_at, least(p.ends_at + v_by, l.ends_at)) from lots l
    where l.id = p.lot_id and l.status = 'live' and p.status = 'open' and p.ends_at between o.from_at and v_to;
  update price_offers p set counter_ends_at = greatest(p.counter_ends_at, least(p.counter_ends_at + v_by, l.ends_at)) from lots l
    where l.id = p.lot_id and l.status = 'live' and p.status = 'countered' and p.counter_ends_at between o.from_at and v_to;
  update fixed_offers set ends_at = ends_at + v_by where status = 'open' and ends_at between o.from_at and v_to;
  if e.listings > 0 or o.minutes >= (outage_limits() ->> 'say')::int then
    v_words := 'Tyrebiter wasn''t working properly for ' || minutes_words(o.minutes) || ', from ' || status_when(o.from_at + interval '1 minute') || ' (Brisbane time). It''s working again.'
      || case when e.listings = 0 then '' else ' We''ve moved the close of ' || e.listings || case when e.listings = 1 then ' auction that was' else ' auctions that were' end
           || ' due to close then, or soon after, later by ' || extend_words(e.hours, v_by) || ', so everyone gets a fair chance to bid.' end;
    -- our team's own post about it, if they've put one up; else one of its own that says it's over
    select id, status into v_post, v_status from status_posts where kind = 'incident' and resolved_at is null and starts_at >= o.from_at - interval '15 minutes' order by id desc limit 1;
    if v_post is null then
      v_status := 'resolved';
      insert into status_posts (kind, title, parts, impact, status, starts_at, resolved_at)
        values ('incident', 'Tyrebiter wasn''t working', status_parts(), 'major', v_status, o.from_at + interval '1 minute', now()) returning id into v_post;
    end if;
    insert into status_updates (post_id, status, body) values (v_post, v_status, v_words);
    update status_posts set updated_at = now() where id = v_post;
    update closing_extensions set post_id = v_post where id = e.id;
    perform queue_staff_email(null, 'Tyrebiter wasn''t working for ' || minutes_words(o.minutes), v_words || ' That was done by itself, and Site status says so.', '/admin/site-status', 'outage:' || o.id);
  end if;
  update outages set done_at = now(), post_id = v_post where id = o.id;
  return jsonb_build_object('moved', v_n, 'listings', e.listings, 'minutes', o.minutes, 'done', not exists (select 1 from outages where done_at is null));
end $$;

create or replace function public.site_minutes_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from site_minutes where minute < now() - make_interval(days => (outage_limits() ->> 'keep')::int);
  get diagnostics n = row_count;
  delete from outages where noticed_at < now() - interval '2 years';
  return n;
end $$;

revoke all on function public.site_minutes_save(jsonb), public.site_door(boolean, timestamptz), public.site_minute_worked(timestamptz), public.outage_check(timestamptz), public.outage_move(int),
  public.extend_closing_lot(bigint, bigint), public.site_minutes_prune() from public, anon, authenticated;
grant execute on function public.site_minutes_save(jsonb), public.site_door(boolean, timestamptz), public.site_minute_worked(timestamptz), public.outage_check(timestamptz), public.outage_move(int),
  public.extend_closing_lot(bigint, bigint), public.site_minutes_prune() to service_role;

-- The staff's own tool (migration 101), moving each one with the same function, by the same time for every one of them.
create or replace function public.admin_extend_closing(p_from timestamptz, p_to timestamptz, p_hours int, p_reason text, p_why text, p_post bigint default null, p_dry boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); lim jsonb := extend_limits(); v_why text; v_ext bigint; v_post status_posts%rowtype; t record;
  v_n int := 0; v_first jsonb := '[]'::jsonb; v_by interval; v_moved jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'extend_closing:choose when the window starts and ends'; end if;
  if p_to > p_from + make_interval(hours => (lim ->> 'window')::int) then raise exception 'extend_closing:a window can be 24 hours at most'; end if;
  if p_from < now() - make_interval(days => (lim ->> 'backDays')::int) then raise exception 'extend_closing:the window can start up to 2 days ago'; end if;
  if p_to > now() + make_interval(days => (lim ->> 'aheadDays')::int) then raise exception 'extend_closing:the window can end up to 30 days ahead'; end if;
  if p_hours is null or p_hours < 1 or p_hours > (lim ->> 'hours')::int then raise exception 'extend_closing:choose 1 to 24 hours'; end if;
  if p_reason is null or p_reason not in ('outage', 'maintenance') then raise exception 'extend_closing:choose why'; end if;
  v_why := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g'));
  if char_length(v_why) < 5 or char_length(v_why) > 300 then raise exception 'extend_closing:say what happened (5 to 300 characters): it''s kept with the change'; end if;
  if p_post is not null then
    select * into v_post from status_posts where id = p_post;
    if not found then raise exception 'extend_closing:we couldn''t find that post'; end if;
  end if;
  v_by := extend_by(p_from, p_hours, now());
  perform pg_advisory_xact_lock(hashtext('closing_extensions'));
  if coalesce(p_dry, true) then
    for t in select l2.id, l2.title, l2.ends_at, l2.state from extend_targets(p_from, p_to) x join lots l2 on l2.id = x.id loop
      v_n := v_n + 1;
      if v_n <= (lim ->> 'first')::int then
        v_first := v_first || jsonb_build_object('id', t.id, 'title', t.title, 'was', t.ends_at,
          'new', t.ends_at + v_by);
      end if;
    end loop;
    return jsonb_build_object('dry', true, 'listings', v_n, 'first', v_first);
  end if;
  insert into closing_extensions (from_at, to_at, hours, reason, why, post_id, made_by) values (p_from, p_to, p_hours, p_reason, v_why, p_post, me) returning id into v_ext;
  for t in select x.id from extend_targets(p_from, p_to) x loop
    v_moved := extend_closing_lot(v_ext, t.id);
    if v_moved is null then continue; end if;
    v_n := v_n + 1;
    if v_n <= (lim ->> 'first')::int then v_first := v_first || v_moved; end if;
  end loop;
  if v_n = 0 then raise exception 'extend_closing:no auctions are due to close then (or they''ve been moved already)'; end if;
  update closing_extensions set listings = v_n where id = v_ext;
  if p_post is not null then
    insert into status_updates (post_id, status, body, made_by) values (p_post, v_post.status,
      'We''ve moved the close of ' || v_n || case when v_n = 1 then ' auction that was' else ' auctions that were' end || ' due to close between '
        || status_when(p_from) || ' and ' || status_when(p_to) || ' (Brisbane time) later by ' || extend_words(p_hours, v_by)
        || ', so everyone gets a fair chance to bid.', me);
    update status_posts set updated_at = now() where id = p_post;
  end if;
  return jsonb_build_object('dry', false, 'extension', v_ext, 'listings', v_n, 'first', v_first);
end $$;

-- 5. The companies we ask things of. Each server stops asking one that isn't answering and tries it again every little while
--    (Services/Outside.cs), and says so here, so every server, Site health, the pages and the status page know. One that goes
--    again within five minutes of coming back is the same spell.
create table if not exists public.outside_spells (
  id bigint generated always as identity primary key,
  company text not null check (company ~ '^[a-z][a-z0-9-]{1,29}$'),
  from_at timestamptz not null default now(),
  -- the last time it didn't answer, and how often it hasn't
  seen_at timestamptz not null default now(),
  calls int not null default 0,
  why text check (char_length(why) <= 200),
  to_at timestamptz,
  post_id bigint references public.status_posts(id) on delete set null,
  closed_at timestamptz
);
create unique index if not exists outside_spells_open on public.outside_spells (company) where to_at is null;
create index if not exists outside_spells_from on public.outside_spells (from_at desc);
alter table public.outside_spells enable row level security;
revoke all on public.outside_spells from anon, authenticated;
grant select, insert, update, delete on public.outside_spells to service_role;

-- Who isn't answering now, the longest first (quiet: nobody's asked it anything for a minute and a half, so it may be back).
create or replace function public.outside_now() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('company', company, 'from', from_at, 'seen', seen_at, 'calls', calls, 'why', why, 'quiet', seen_at < now() - interval '90 seconds') order by from_at, id), '[]'::jsonb)
  from outside_spells where to_at is null
$$;

-- [{"company": "stripe", "down": true, "calls": 3, "why": "no answer in 20 seconds"}, …] from one server, and who isn't answering now.
create or replace function public.outside_say(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e record; v_id bigint; v_now jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('outside_spells'));
  for e in select * from jsonb_to_recordset(p) as x(company text, down boolean, calls int, why text) loop
    if e.down then
      select id into v_id from outside_spells where company = e.company and (to_at is null or to_at > now() - interval '5 minutes') order by from_at desc limit 1;
      if found then
        update outside_spells set to_at = null, seen_at = case when e.calls > 0 then now() else seen_at end, calls = calls + coalesce(e.calls, 0), why = coalesce(left(e.why, 200), why) where id = v_id;
      else
        insert into outside_spells (company, calls, why) values (e.company, coalesce(e.calls, 0), left(e.why, 200));
      end if;
    else
      update outside_spells set to_at = now() where company = e.company and to_at is null;
    end if;
  end loop;
  v_now := outside_now();
  insert into health_marks (key, at, value) values ('outside', now(), jsonb_build_object('down', v_now))
    on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v_now;
end $$;

-- What members can't do because of one of them, on the status page by itself once it's gone on for five minutes, and taken off
-- once it's been back for five: {"stripe": {"title": …, "parts": ["payments"], "body": …, "over": …}, …}. Never over one of
-- our team's own about the same part, and never closing one they've added to.
create or replace function public.outside_tell(p_words jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare s outside_spells%rowtype; w jsonb; v_parts text[]; v_post bigint; n int := 0;
begin
  for s in select * from outside_spells where to_at is null and post_id is null and from_at <= now() - interval '5 minutes' and p_words ? company order by id for update loop
    w := p_words -> s.company;
    v_parts := array(select jsonb_array_elements_text(w -> 'parts'));
    select id into v_post from status_posts where kind = 'incident' and resolved_at is null and parts && v_parts order by id desc limit 1;
    if v_post is null then
      insert into status_posts (kind, title, parts, impact, status, starts_at) values ('incident', w ->> 'title', v_parts, 'minor', 'identified', s.from_at) returning id into v_post;
      insert into status_updates (post_id, status, body) values (v_post, 'identified', w ->> 'body');
      n := n + 1;
    end if;
    update outside_spells set post_id = v_post where id = s.id;
  end loop;
  for s in select * from outside_spells where to_at <= now() - interval '5 minutes' and closed_at is null order by id for update loop
    if s.post_id is not null and not exists (select 1 from outside_spells o where o.post_id = s.post_id and o.to_at is null) then
      update status_posts p set status = 'resolved', resolved_at = now(), updated_at = now()
        where p.id = s.post_id and p.created_by is null and p.resolved_at is null and not exists (select 1 from status_updates u where u.post_id = p.id and u.made_by is not null);
      if found then
        insert into status_updates (post_id, status, body) values (s.post_id, 'resolved', coalesce(p_words -> s.company ->> 'over', 'This is working again.'));
        n := n + 1;
      end if;
    end if;
    update outside_spells set closed_at = now() where id = s.id;
  end loop;
  return n;
end $$;

create or replace function public.outside_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from outside_spells where to_at < now() - interval '1 year';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.outside_now(), public.outside_say(jsonb), public.outside_tell(jsonb), public.outside_prune() from public, anon, authenticated;
grant execute on function public.outside_now(), public.outside_say(jsonb), public.outside_tell(jsonb), public.outside_prune() to service_role;

-- What's queued to send, but for the ways that aren't going just now (p_not: 'email', 'sms', 'push'): what's waiting on one
-- company never keeps the rest from going.
drop function if exists public.claim_outbox(int, bigint[]);
create or replace function public.claim_outbox(p_limit int default 200, p_ids bigint[] default null, p_not text[] default null)
returns setof outbox language plpgsql security definer set search_path = public as $$
begin
  -- rescue anything a crashed sender left half-done
  update outbox set status = case when attempts >= 5 then 'failed' else 'queued' end, locked_at = null,
    last_error = case when attempts >= 5 then 'sender stopped mid-send 5 times' else last_error end
    where status = 'sending' and locked_at < now() - interval '5 minutes';
  -- too late to be useful: mark skipped instead of sending
  update outbox set status = 'skipped', last_error = 'expired'
    where id in (select id from outbox where status = 'queued' and expires_at < now() limit 5000);
  return query
  update outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1
  where o.id in (
    select id from outbox
    where status = 'queued' and run_after <= now() and (p_ids is null or id = any(p_ids))
      and (expires_at is null or expires_at > now()) and (p_not is null or channel <> all(p_not))
    order by priority, run_after, id limit p_limit
    for update skip locked)
  returning o.*;
end $$;
revoke execute on function public.claim_outbox(int, bigint[], text[]) from public, anon, authenticated;
grant execute on function public.claim_outbox(int, bigint[], text[]) to service_role;

-- 6. Our team (Admin -> Site status): whether auctions get more time by themselves, the times they have, and who isn't answering.
create or replace function public.admin_outages() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'on', (select value -> 'on' from settings where key = 'outages') is distinct from 'false'::jsonb,
    'least', outage_limits() -> 'least', 'after', outage_limits() -> 'after',
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'from', o.from_at, 'to', o.to_at, 'minutes', o.minutes, 'hours', o.hours, 'listings', coalesce(o.listings, 0), 'done', o.done_at is not null)
                                 order by o.from_at desc), '[]'::jsonb)
               from (select x.*, e.listings from outages x left join closing_extensions e on e.id = x.extension_id where x.from_at > now() - interval '90 days' order by x.from_at desc limit 30) o),
    'away', outside_now());
end $$;

create or replace function public.admin_outages_set(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  insert into settings (key, value) values ('outages', jsonb_build_object('on', coalesce(p_on, true)))
    on conflict (key) do update set value = settings.value || excluded.value;
end $$;
revoke all on function public.admin_outages(), public.admin_outages_set(boolean) from public, anon;
grant execute on function public.admin_outages(), public.admin_outages_set(boolean) to authenticated, service_role;
