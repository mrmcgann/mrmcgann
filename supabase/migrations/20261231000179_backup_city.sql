-- The backup city (build 27 of the comparison; CLAUDE.md, "The backup city"; docs/ecosystem-plan.md, stage 7, part 5; tests/cities
-- rehearses it).
--
-- Tyrebiter runs in Sydney. With the backup city on (infra/cities.tf), Melbourne has the same servers, asleep, and a copy of this
-- database a moment behind. Everyone can be moved there with nothing lost (a planned move), or, when all of Sydney's gone and a person has
-- said so, with whatever was done in the last few seconds lost. Only one city's ever in charge: it alone takes bids, closes auctions,
-- sends anything or takes money. The moving is done from outside, by a job of its own (api/src/Tyrebiter.Api/Cities). What it keeps is here:
--   1  which city's in charge, as each server asks its own database every second
--   2  taking over with something lost: numbers given out again would be somebody else's, and screens have newer prices than we do
--   3  how far behind the copy is
--   4  each move, and what our team can do
--   5  every backup, and every one that's been put back and looked through
--   6  what the clock does: what's due, and tidying up
-- Nothing here does anything until there's a second city: without the setting 'city', this database is in charge.

create or replace function public.city_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"hold": 60, "asked": 60, "closing": 30, "check": 30, "copy": 30, "sealed": 30, "restored": 40, "behind": 30, "again": 20, "nudge": 10, "raise": 1000000, "keep": 730}'::jsonb
$$;

-- ---------- 1. which city's in charge ----------

-- What a server in p_here's to do, by its own database: 'here' it's in charge; 'hold' it is, but everyone's being moved, so nothing's
-- taken just now; 'copy' this database is the other city's copy; 'other' it's been let go of and nobody's said it's in charge yet. And the
-- turn: it goes up each time the city in charge changes, so what's left of a city that was in charge before can tell that it isn't.
-- A hold is only ever for a minute at a time: if whatever's moving everyone stops, it lapses by itself and this city carries on.
create or replace function public.city_now(p_here text default '') returns text
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if pg_is_in_recovery() then return 'copy'; end if;
  select value into v from settings where key = 'city';
  if v is null or coalesce(p_here, '') = '' then return 'here 0'; end if;
  return case when v ->> 'city' is distinct from p_here then 'other '
              when (v ->> 'hold')::timestamptz > clock_timestamp() then 'hold '
              else 'here ' end || coalesce(v ->> 'turn', '1');
end $$;

-- Said once, when a second city's first set up: this database's own city is the one in charge.
create or replace function public.city_start(p_city text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_city, '') !~ '^[a-z]{3,20}$' then raise exception 'city:that isn''t a city''s name'; end if;
  insert into settings (key, value) values ('city', jsonb_build_object('city', p_city, 'turn', 1, 'since', now())) on conflict (key) do nothing;
  return (select value from settings where key = 'city');
end $$;

-- Nothing's to be taken for the next so many seconds (0: it is again).
create or replace function public.city_hold(p_seconds integer) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  update settings set value = case when p_seconds > 0
      then value || jsonb_build_object('hold', clock_timestamp() + make_interval(secs => least(p_seconds, (city_limits() ->> 'hold')::int)))
      else value - 'hold' end
    where key = 'city';
  if not found then raise exception 'city:there''s only one city here'; end if;
  return (select value from settings where key = 'city');
end $$;

-- This database's city is in charge from now on: the last step of a planned move, once this database is the one that can be written to.
create or replace function public.city_begin(p_city text, p_turn integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  select value into v from settings where key = 'city' for update;
  if v is null then raise exception 'city:there''s only one city here'; end if;
  if (v ->> 'turn')::int > p_turn or ((v ->> 'turn')::int = p_turn and v ->> 'city' <> p_city) then raise exception 'city:it''s been moved since'; end if;
  if (v ->> 'turn')::int < p_turn then
    v := jsonb_build_object('city', p_city, 'turn', p_turn, 'since', now());
    -- (every server's copy of what's for sale is read again, whole)
    insert into live_changes (id) values (0);
  else
    v := v - 'hold';
  end if;
  update settings set value = v where key = 'city';
  return v;
end $$;

-- ---------- 2. taking over with something lost ----------

-- Sydney's gone and this copy's been let go of: it's in charge now, and the last few seconds of what Sydney did aren't here. (Or, with no copy
-- kept there, this is a backup that's been put back, "backup" says which, and it's everything since that was taken.) Two things have to be
-- put right before anyone's let in, once:
--   Numbers. One given out in that time (a top-up's, a purchase's, a listing's) is somebody's, on Stripe's record or in an email, so it must
--   never be given to anybody else. For each hour of it, every counter goes on by a thousand, or a hundredth of all it's ever given out if
--   that's more.
--   Screens. One that's open has prices from that time, and never goes back to an older copy (olderCopy() in src/lib/buyWords.ts): so each
--   open listing's copy goes on by a million a turn (city_raise(), below: they're still going while people are let in, soonest closing first).
create or replace function public.city_take_over(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; s record; n integer := 0; v_turn integer := (p ->> 'turn')::int; v_city text := p ->> 'city'; v_move bigint; v_was text;
  v_hours bigint := least(1000, greatest(1, ceil(extract(epoch from coalesce((p ->> 'lost_to')::timestamptz, now()) - coalesce((p ->> 'lost_from')::timestamptz, now())) / 3600)));
begin
  if pg_is_in_recovery() then raise exception 'city:this database is still a copy'; end if;
  if coalesce(v_city, '') !~ '^[a-z]{3,20}$' or coalesce(v_turn, 0) < 2 then raise exception 'city:say which city, and its turn'; end if;
  if char_length(btrim(coalesce(p ->> 'why', ''))) < 5 then raise exception 'city:say why'; end if;
  perform pg_advisory_xact_lock(hashtext('tyrebiter.city'));
  select value into v from settings where key = 'city' for update;
  -- (asked twice, by one that was stopped before it had heard: it's been done)
  if (v ->> 'turn')::int = v_turn and v ->> 'city' = v_city then
    return v || jsonb_build_object('already', true, 'move', (select max(id) from city_moves where kind = 'lost' and turn = v_turn));
  end if;
  if (v ->> 'turn')::int >= v_turn then raise exception 'city:it''s been moved since'; end if;
  for s in select schemaname, sequencename, coalesce(last_value, 0) as at, max_value from pg_sequences where schemaname in ('public', 'signin') loop
    perform setval(format('%I.%I', s.schemaname, s.sequencename)::regclass, least(s.max_value, s.at + v_hours * greatest(1000, s.at / 100)), true);
    n := n + 1;
  end loop;
  -- what was half way there has nobody to finish it: a move that had been asked for or was going (this takes over from it), and a version that was
  -- going up (the servers here are only changed once one's all the way up, so everyone's on the one before it)
  v_was := initcap(coalesce(v ->> 'city', 'sydney'));
  update city_moves set status = 'stopped', ended_at = now(), words = v_was || ' went before it was finished.' where status in ('asked', 'going');
  with u as (update updates set status = case when state ? 'undoing' then 'undone' else 'stopped' end, share = 0, ended_at = now(), holder = null,
      why = coalesce(state ->> 'undoing', v_was || ' went while it was going up, so everyone''s on the version before. Send it up again once things have settled.') where status = 'going' returning id, why)
    insert into update_events (update_id, kind, words) select id, 'end', why from u;
  insert into city_moves (kind, from_city, to_city, turn, by_who, why, asked_at, began_at, open_at, status, lost_from, lost_to, facts)
    values ('lost', coalesce(v ->> 'city', 'sydney'), v_city, v_turn, left(p ->> 'by', 120), left(btrim(p ->> 'why'), 500), coalesce((p ->> 'asked')::timestamptz, now()),
      coalesce((p ->> 'began')::timestamptz, now()), now(), 'going', (p ->> 'lost_from')::timestamptz, (p ->> 'lost_to')::timestamptz, jsonb_strip_nulls(jsonb_build_object('counters', n, 'hours', v_hours, 'backup', p ->> 'backup')))
    returning id into v_move;
  v := jsonb_build_object('city', v_city, 'turn', v_turn, 'since', now(), 'raise', v_turn::bigint * (city_limits() ->> 'raise')::int);
  insert into settings (key, value) values ('city', v) on conflict (key) do update set value = excluded.value;
  insert into live_changes (id) values (0);
  return v || jsonb_build_object('move', v_move, 'counters', n);
end $$;

-- A listing's copy goes up by one with everything a screen shows of it changing (migration 177), and nothing else. While it's being raised
-- after a takeover (tyrebiter.raise: city_raise(), for its own transaction only), it goes to that turn's million, and whoever's looking is told.
create or replace function public.lot_rev() returns trigger
language plpgsql set search_path = public as $$
declare v text; v_raise text := coalesce(current_setting('tyrebiter.raise', true), '');
begin
  if v_raise = '' and (old.status, old.current_bid, old.start_price, old.bid_count, old.ends_at, old.reserve_met, old.reserve_near, old.has_reserve, old.leader_id, old.winner_id, old.decision_by, old.sold_price, old.sold_via,
      old.buy_now_price, old.method, old.live_state, old.tender_count, old.quantity, old.quantity_sold)
     is not distinct from
     (new.status, new.current_bid, new.start_price, new.bid_count, new.ends_at, new.reserve_met, new.reserve_near, new.has_reserve, new.leader_id, new.winner_id, new.decision_by, new.sold_price, new.sold_via,
      new.buy_now_price, new.method, new.live_state, new.tender_count, new.quantity, new.quantity_sold) then
    new.rev := old.rev;
    return new;
  end if;
  new.rev := case when v_raise = '' then old.rev + 1 else greatest(old.rev + 1, v_raise::bigint + old.rev % (city_limits() ->> 'raise')::int) end;
  if new.status <> 'draft' then
    v := coalesce(current_setting('tyrebiter.lots', true), '');
    -- (past a thousand in one go the rest are found by whoever's showing them, a moment later)
    if length(v) < 8000 then perform set_config('tyrebiter.lots', case when v = '' then new.id::text else v || ',' || new.id end, true); end if;
  end if;
  return new;
end $$;

-- Some of the listings that haven't been raised yet, the ones closing soonest first: how many, and whether that's all of them. One somebody's
-- bidding on just now is left for the next time round.
create or replace function public.city_raise(p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_raise bigint; n integer; v_left boolean;
begin
  select (value ->> 'raise')::bigint into v_raise from settings where key = 'city';
  if v_raise is null then return '{"raised": 0, "left": false}'::jsonb; end if;
  perform set_config('tyrebiter.raise', v_raise::text, true);
  update lots l set rev = l.rev
    from (select id from lots where status in ('live', 'scheduled') and rev < v_raise order by ends_at nulls last, id limit p_limit for no key update skip locked) x
    where l.id = x.id;
  get diagnostics n = row_count;
  perform set_config('tyrebiter.raise', '', true);
  v_left := exists (select 1 from lots where status in ('live', 'scheduled') and rev < v_raise);
  if not v_left then update settings set value = value - 'raise' where key = 'city'; end if;
  return jsonb_build_object('raised', n, 'left', v_left);
end $$;

-- A business's debit has a name of its own on Stripe's record: the account and the day it's for, never the payment's number, since the same
-- day's is made again here, with another number, when the first was made in the seconds that were lost. (Migration 82's, handing over "key".)
create or replace function public.billing_debits_due(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_today date := (p_now at time zone 'Australia/Brisbane')::date; v_due numeric; v_day date; v_id bigint;
  v_out jsonb := '[]'::jsonb;
begin
  for a in select * from billing_accounts where status in ('open', 'closed') and stripe_method is not null and pay_by is not null order by id loop
    v_due := (billing_numbers(a.id, p_now)->>'due')::numeric;
    continue when v_due <= 0;
    select max(due_on) into v_day from billing_invoices where account_id = a.id and due_on <= v_today and total > 0;
    continue when v_day is null;
    insert into billing_payments (account_id, user_id, amount, method, status, debit_key)
    values (a.id, a.user_id, v_due, a.pay_by, 'processing', 'auto:' || a.id || ':' || v_day)
    on conflict (debit_key) do nothing
    returning id into v_id;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'key', p.debit_key, 'amount', p.amount, 'method', p.method, 'user', p.user_id, 'customer', a2.stripe_customer,
           'payment_method', a2.stripe_method, 'mandate', a2.stripe_mandate) order by p.id), '[]'::jsonb)
    into v_out
    from billing_payments p join billing_accounts a2 on a2.id = p.account_id
   where p.status = 'processing' and p.stripe_payment_intent is null and p.debit_key is not null and p.method in ('direct_debit', 'card')
     and a2.stripe_method is not null and p.created_at > now() - interval '7 days';
  return v_out;
end $$;

create or replace function public.admin_billing_retry(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_due numeric; v_id bigint; v_key text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from billing_accounts where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if a.stripe_method is null or a.pay_by is null then raise exception 'billing_no_method'; end if;
  v_due := (billing_numbers(a.id)->>'due')::numeric;
  if v_due <= 0 then raise exception 'billing_nothing'; end if;
  insert into billing_payments (account_id, user_id, amount, method, status, debit_key, created_by)
  values (a.id, a.user_id, v_due, a.pay_by, 'processing', 'retry:' || a.id || ':' || floor(extract(epoch from now()))::bigint, auth.uid())
  returning id, debit_key into v_id, v_key;
  return jsonb_build_object('id', v_id, 'key', v_key, 'amount', v_due, 'method', a.pay_by, 'user', a.user_id, 'customer', a.stripe_customer,
    'payment_method', a.stripe_method, 'mandate', a.stripe_mandate);
end $$;

-- ---------- 3. how far behind the copy is ----------

-- A moment written down here, looked for in the copy until it's there (Cities/CityCheck.cs): the time between is how far behind it is, however
-- the database gets it across.
create or replace function public.city_beat() returns text
language plpgsql security definer set search_path = public as $$
declare v text := extract(epoch from clock_timestamp())::numeric(20, 6)::text;
begin
  insert into health_marks (key, at, value) values ('city_beat', now(), jsonb_build_object('beat', v)) on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

create or replace function public.city_beat_seen() returns text
language sql stable security definer set search_path = public as $$ select value ->> 'beat' from health_marks where key = 'city_beat' $$;

-- The last moment a copy has anything from: the last change that reached it, or failing that the last of anything that's written down all the time.
create or replace function public.city_last() returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
begin
  return greatest(case when pg_is_in_recovery() then pg_last_xact_replay_timestamp() end, (select max(at) from health_marks where at <= now()), (select max(created_at) from bids where created_at <= now()));
end $$;

-- Whatever's being done here for anybody (never this one asking): a planned move waits for it to be finished before it lets go of this database.
create or replace function public.city_busy() returns integer
language sql volatile security definer set search_path = public as $$
  select count(*)::int from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and state in ('active', 'idle in transaction', 'fastpath function call')
      and backend_xid is not null
$$;

-- How each look at the other city went (the job says so in the database that's in charge): Site health's to read.
create or replace function public.city_checked(p jsonb) returns void
language sql security definer set search_path = public as $$
  insert into health_marks (key, at, value) values ('city_check', now(), p) on conflict (key) do update set at = excluded.at, value = excluded.value
$$;

-- ---------- 4. each move ----------

create table if not exists public.city_moves (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('over', 'lost')),       -- a planned move, with nothing lost; or the other city's gone
  from_city text not null, to_city text not null check (to_city <> from_city),
  turn integer,
  asked_by uuid references public.profiles (id) on delete set null,
  by_who text,                                                -- in words: a name on GitHub, say
  why text not null check (char_length(why) between 5 and 500),
  asked_at timestamptz not null default now(),
  nudged_at timestamptz,                                      -- when a job was last sent for
  status text not null default 'asked' check (status in ('asked', 'going', 'done', 'stopped')),
  began_at timestamptz,
  held_at timestamptz,                                        -- when nothing more was taken
  open_at timestamptz,                                        -- and when it was again, in the other city
  ended_at timestamptz,
  lost_from timestamptz, lost_to timestamptz,                 -- what's lost was done between these
  words text,                                                 -- how it ended
  facts jsonb not null default '{}'
);
alter table public.city_moves enable row level security;
-- one at a time
create unique index if not exists city_moves_one on public.city_moves ((true)) where status in ('asked', 'going');

-- Why everyone can't be moved just now, or null: something's going up, a move's on its way, or auctions with bids on them are about to close
-- (nothing's taken for a minute or two in the middle of it).
create or replace function public.city_not_now(p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n integer;
begin
  if not exists (select 1 from settings where key = 'city') then return '{"why": "one"}'::jsonb; end if;
  if exists (select 1 from city_moves where status in ('asked', 'going')) then return '{"why": "going"}'::jsonb; end if;
  if exists (select 1 from updates where status = 'going' or (status = 'done' and undo_asked_at is not null)) then return '{"why": "update"}'::jsonb; end if;
  select count(*) into n from lots where status = 'live' and method = 'auction' and bid_count > 0 and ends_at between p_now - interval '5 minutes' and p_now + make_interval(mins => (city_limits() ->> 'closing')::int);
  if n > 0 then return jsonb_build_object('why', 'closing', 'n', n); end if;
  return null;
end $$;

create or replace function public.city_not_now_words(p jsonb) returns text
language sql immutable set search_path = public as $$
  select case p ->> 'why' when 'one' then 'there''s only one city here' when 'going' then 'everyone''s being moved already' when 'update' then 'a new version is going up: wait until it''s done'
    when 'closing' then case when (p ->> 'n')::int = 1 then 'an auction with bids on it closes' else (p ->> 'n') || ' auctions with bids on them close' end || ' in the next half hour: wait until '
      || case when (p ->> 'n')::int = 1 then 'it has' else 'they have' end end
$$;

-- One's to be made: by our team (admin_city_move()) or from GitHub (p_by, in words). p_anyway: even with auctions about to close.
create or replace function public.city_move_ask(p_to text, p_why text, p_user uuid, p_by text, p_anyway boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare v jsonb; no jsonb; v_id bigint;
begin
  -- (an update's taken under the same one: never both at once)
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  if char_length(btrim(coalesce(p_why, ''))) not between 5 and 500 then raise exception 'city:say why (5 to 500 characters): it''s kept with the move'; end if;
  select value into v from settings where key = 'city';
  no := city_not_now();
  if no is not null and not (p_anyway and no ->> 'why' = 'closing') then raise exception 'city:%', city_not_now_words(no); end if;
  if coalesce(p_to, '') !~ '^[a-z]{3,20}$' or p_to = v ->> 'city' then raise exception 'city:everyone''s there already'; end if;
  insert into city_moves (kind, from_city, to_city, asked_by, by_who, why) values ('over', v ->> 'city', p_to, p_user, left(p_by, 120), btrim(p_why)) returning id into v_id;
  return v_id;
end $$;

-- And no new version goes up, urgent or not, or is put back, while everyone's being moved: it'd be put up in the city they're leaving.
-- (Migration 178's, asking that first; and each update keeps which city it went up in.)
create or replace function public.update_when(p_urgent boolean default false, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_hold jsonb; k jsonb := update_limits(); v_day date; v_local timestamp := p_now at time zone 'Australia/Brisbane'; v_open timestamptz; n integer;
begin
  select value -> 'hold' into v_hold from settings where key = 'updates';
  if jsonb_typeof(v_hold) = 'object' then return jsonb_build_object('ok', false, 'why', 'hold', 'hold', v_hold); end if;
  if exists (select 1 from city_moves where status in ('asked', 'going')) then return '{"ok": false, "why": "moving"}'; end if;
  if p_urgent then return '{"ok": true}'; end if;
  v_day := v_local::date;
  for i in 0..20 loop
    if extract(isodow from v_day) <= (k ->> 'days')::integer and not exists (select 1 from public_holidays h where h.day = v_day and h.state in ('', 'QLD'))
       and (v_day > v_local::date or extract(hour from v_local) < (k ->> 'to')::integer) then
      v_open := (v_day + make_interval(hours => (k ->> 'from')::integer)) at time zone 'Australia/Brisbane';
      exit;
    end if;
    v_day := v_day + 1;
  end loop;
  if v_open is null or v_open > p_now then return jsonb_build_object('ok', false, 'why', 'hours', 'at', v_open); end if;
  if exists (select 1 from incidents where resolved_at is null) then return '{"ok": false, "why": "trouble"}'; end if;
  select count(*) into n from live_lots l where l.method = 'auction' and l.bid_count > 0 and l.ends_at between p_now and p_now + interval '1 hour';
  if n >= (k ->> 'closing')::integer then return jsonb_build_object('ok', false, 'why', 'closing', 'n', n); end if;
  return '{"ok": true}';
end $$;

create or replace function public.update_take(p_holder uuid, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype; w jsonb; v_free timestamptz := p_now - make_interval(secs => (update_limits() ->> 'lease')::integer);
begin
  perform pg_advisory_xact_lock(hashtext('tyrebiter.updates'));
  if exists (select 1 from city_moves where status in ('asked', 'going')) then return '{"do": null, "why": "moving"}'; end if;
  select * into u from updates where status = 'going';
  if not found then select * into u from updates where status = 'done' and undo_asked_at is not null order by ended_at desc, id desc limit 1; end if;
  if found then
    if u.holder is not null and u.holder <> p_holder and u.seen_at > v_free then return jsonb_build_object('do', null, 'why', 'taken'); end if;
    update updates set holder = p_holder, seen_at = p_now where id = u.id;
    return jsonb_build_object('do', case when u.undo_asked_at is not null then 'undo' else 'carry_on' end, 'update', to_jsonb(u));
  end if;
  select * into u from updates where status = 'waiting';
  if not found then return jsonb_build_object('do', null, 'why', 'nothing'); end if;
  w := update_when(u.urgent, p_now);
  if not (w ->> 'ok')::boolean then return jsonb_build_object('do', null, 'why', w ->> 'why', 'when', w); end if;
  update updates set status = 'going', started_at = p_now, holder = p_holder, seen_at = p_now, state = state || jsonb_strip_nulls(jsonb_build_object('city', (select value ->> 'city' from settings where key = 'city'))) where id = u.id returning * into u;
  return jsonb_build_object('do', 'go', 'update', to_jsonb(u));
end $$;

-- One can be put back wherever everyone is by then: the version before is put up there too (Updates/Updater.cs). But for settings: they're
-- Terraform's, each city has its own, and what they were isn't kept anywhere but in the one they went up in. (Migration 178's, with that.)
create or replace function public.update_undo_core(p_id bigint, p_by uuid, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare u updates%rowtype; v_city text;
begin
  select * into u from updates where id = p_id;
  if u.undo_asked_at is not null and u.status in ('going', 'done') then raise exception 'site_update:it''s being put back already'; end if;
  if u.status is distinct from 'going' and (u.status is distinct from 'done'
     or exists (select 1 from updates x where x.status in ('done', 'undone', 'going') and x.id <> u.id and coalesce(x.ended_at, now()) > u.ended_at)) then
    raise exception 'site_update:only the version everyone''s on now can be put back, and only to the one before it';
  end if;
  if u.status = 'done' and u.took_over is null then raise exception 'site_update:there''s no version before it to go back to'; end if;
  select value ->> 'city' into v_city from settings where key = 'city';
  if u.what = 'settings' and coalesce(u.state ->> 'city', v_city) is distinct from v_city then
    raise exception 'site_update:everyone''s been moved to the other city since those settings went up: change them back in Terraform instead';
  end if;
  update updates set undo_asked_at = now(), undo_by = p_by, undo_why = p_why, nudged_at = null where id = p_id;
  insert into update_events (update_id, kind, words) values (p_id, 'undo', 'Our team asked for it to be put back: ' || p_why);
end $$;

create or replace function public.city_move_doc(m public.city_moves) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(m) - 'asked_by' - 'nudged_at' || jsonb_build_object('by', coalesce((select coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email) from profiles p where p.id = m.asked_by), m.by_who))
$$;

-- The job says how it's going (p: any of status, turn, words, facts and the times), wherever the database that can be written to is.
create or replace function public.city_move_saw(p_id bigint, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update city_moves set status = coalesce(p ->> 'status', status), turn = coalesce((p ->> 'turn')::int, turn), words = coalesce(p ->> 'words', words), facts = facts || coalesce(p -> 'facts', '{}'::jsonb),
      began_at = coalesce(began_at, (p ->> 'began')::timestamptz), held_at = coalesce((p ->> 'held')::timestamptz, held_at), open_at = coalesce((p ->> 'open')::timestamptz, open_at),
      ended_at = case when p ->> 'status' in ('done', 'stopped') then coalesce(ended_at, now()) else ended_at end
    where id = p_id;
end $$;

-- After a takeover: everyone who can be is told what wasn't kept. The status page, for anybody; whoever may have done something then (in the
-- ten minutes before the last few seconds; or, carried on from a backup, anybody who'd done anything in the month before it was taken); and
-- our team, with what to look at. Said twice, it's told once.
create or replace function public.city_lost_tell(p_move bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m city_moves%rowtype; v_from timestamptz; v_when text; v_post bigint; v_people uuid[]; n integer := 0; v_backup boolean; v_since timestamptz; v_who text;
begin
  select * into m from city_moves where id = p_move and kind = 'lost' for update;
  if not found then raise exception 'city:there''s no such move'; end if;
  if m.facts ? 'told' then return m.facts -> 'told'; end if;
  v_from := coalesce(m.lost_from, m.began_at);
  v_when := status_when(v_from);
  v_backup := m.facts ? 'backup';
  v_since := v_from - case when v_backup then interval '30 days' else interval '10 minutes' end;
  insert into status_posts (kind, title, parts, impact, status, starts_at)
    values ('incident', 'We''ve switched to our backup', status_parts(), 'major', 'monitoring', v_from) returning id into v_post;
  insert into status_updates (post_id, status, body) values (v_post, 'monitoring', case when v_backup
    then 'Part of our system went down, so Tyrebiter is running from the backup we took on ' || v_when || ' (Brisbane time). Everything works, but whatever was done after that isn''t there. If you bid, bought, listed or paid for something since then, check it''s there and do it again if it isn''t. You may have to log in again. '
    else 'Part of our system went down on ' || v_when || ' (Brisbane time), so Tyrebiter is running from its backup. Everything works, but whatever was done in the last few seconds before that may not have been kept. If you bid, bought, listed or paid for something then, check it''s there. ' end
    || 'If a payment''s missing we''ll find it and put it right, and nobody pays twice.');
  select array_agg(distinct x.who) into v_people from (
    select bidder_id as who from bids where created_at between v_since and v_from + interval '1 minute'
    union select buyer_id from invoices where created_at between v_since and v_from + interval '1 minute'
    union select buyer_id from price_offers where sent_at between v_since and v_from + interval '1 minute'
    union select user_id from balance_topups where created_at between v_since and v_from + interval '1 minute'
    union select seller_id from lots where greatest(created_at, published_at) between v_since and v_from + interval '1 minute') x where x.who is not null;
  if v_people is not null then
    perform queue_notice_many(v_people, 'account', 'Check what you last did on Tyrebiter', case when v_backup
        then 'Part of our system went down, so we''re running from the backup we took on ' || v_when || ' (Brisbane time). Whatever was done after that isn''t there. If you bid, bought, listed or paid for something since then, check it''s there and do it again if it isn''t. '
        else 'Part of our system went down on ' || v_when || ' (Brisbane time), and the last few seconds before that may not have been kept. If you bid, bought, listed or paid for something just then, check it''s there and do it again if it isn''t. ' end
      || 'If you paid and it isn''t showing, we''ll find it and put it right: you won''t pay twice.', '/account', 'city-lost:' || m.id);
    n := cardinality(v_people);
  end if;
  v_who := case when v_backup then case when n = 1 then '1 member who''d done something' else n || ' members who''d done something' end || ' in the month before'
                else case when n = 1 then '1 member who''d just done something' else n || ' members who''d just done something' end end;
  perform queue_staff_email(null, initcap(m.from_city) || ' has gone, and we''re running from ' || initcap(m.to_city), 'Everyone was switched to ' || initcap(m.to_city) || ' because ' || rtrim(m.why, '. ') || '. '
    || case when v_backup then 'There was no copy of the database there, so it''s the backup taken on ' || v_when || ' (Brisbane time): nothing done after that is there. ' else 'The last thing kept from ' || initcap(m.from_city) || ' was on ' || v_when || ' (Brisbane time). ' end
    || case when n = 0 then 'There was nobody to tell to check what they last did.' else v_who || case when n = 1 then ' has' else ' have' end || ' been told to check it.' end
    || ' Look at Money for payments Stripe has that we don''t, and close the post on Site status once you''re happy. ' || initcap(m.from_city) || ' does nothing until it''s given a new copy.', '/admin/backup-city', 'city-lost:' || m.id);
  update city_moves set facts = facts || jsonb_build_object('told', jsonb_build_object('post', v_post, 'people', n)) where id = m.id;
  return jsonb_build_object('post', v_post, 'people', n);
end $$;

-- What Admin > Backup city shows: which city's in charge, the last look at the other one, every move, and the backups.
create or replace function public.admin_city() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'city', (select value from settings where key = 'city'),
    'not_now', city_not_now(),
    'check', (select value || jsonb_build_object('at', at) from health_marks where key = 'city_check'),
    'going', (select city_move_doc(m) from city_moves m where m.status in ('asked', 'going') limit 1),
    'moves', (select coalesce(jsonb_agg(city_move_doc(m) order by m.id desc), '[]'::jsonb) from (select * from city_moves where status in ('done', 'stopped') order by id desc limit 20) m),
    'backups', (select coalesce(jsonb_agg(to_jsonb(b) order by b.id desc), '[]'::jsonb) from (select * from backup_runs order by id desc limit 60) b),
    'last', (select coalesce(jsonb_object_agg(b.kind, to_jsonb(b)), '{}'::jsonb) from (select distinct on (kind) * from backup_runs where ok order by kind, ended_at desc) b),
    'limits', city_limits());
end $$;

-- An owner's to press: everyone's moved, with nothing lost.
create or replace function public.admin_city_move(p_to text, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform staff_owner_only();
  perform city_move_ask(p_to, p_why, auth.uid(), null);
  return admin_city();
end $$;

-- One that hasn't begun is let go of.
create or replace function public.admin_city_cancel() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform staff_owner_only();
  update city_moves set status = 'stopped', ended_at = now(), words = 'It was let go of before it began.' where status = 'asked' and began_at is null;
  if not found then raise exception 'city:it''s begun: it finishes by itself'; end if;
  return admin_city();
end $$;

-- ---------- 5. every backup ----------

create table if not exists public.backup_runs (
  id bigint generated always as identity primary key,
  -- copied: one of Google's, kept in the other city; sealed: everything, sealed and sent to another company; restored: Google's own backup put
  -- back somewhere apart and looked through; opened: the same of the sealed one
  kind text not null check (kind in ('copied', 'sealed', 'restored', 'opened')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  ok boolean,                                                 -- null while it's going
  name text,                                                  -- what it's called where it's kept
  taken_at timestamptz,                                       -- the moment it's of
  tables integer, row_count bigint, bytes bigint,
  seconds integer,                                            -- how long it took: for one put back, how long we'd be without it
  words text,
  facts jsonb not null default '{}'
);
alter table public.backup_runs enable row level security;
create index if not exists backup_runs_kind on public.backup_runs (kind, started_at desc);

create or replace function public.backup_began(p_kind text) returns bigint
language sql security definer set search_path = public as $$ insert into backup_runs (kind) values (p_kind) returning id $$;

create or replace function public.backup_ended(p_id bigint, p jsonb) returns void
language sql security definer set search_path = public as $$
  update backup_runs set ended_at = now(), ok = coalesce((p ->> 'ok')::boolean, false), name = left(p ->> 'name', 200), taken_at = (p ->> 'taken_at')::timestamptz, tables = (p ->> 'tables')::int,
      row_count = (p ->> 'rows')::bigint, bytes = (p ->> 'bytes')::bigint, seconds = extract(epoch from now() - started_at)::int, words = left(p ->> 'words', 1000), facts = coalesce(p -> 'facts', '{}'::jsonb)
    where id = p_id and ended_at is null
$$;

-- What one that's been put back is held to: what's in it, and what only a whole and sound one can say. Asked of the one put back (its own
-- functions came with it), and of this database for comparison.
create or replace function public.backup_look() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_newest timestamptz; v_ledger jsonb;
begin
  select max(created_at) into v_newest from bids;
  v_ledger := ledger_check();
  return jsonb_build_object('members', (select count(*) from profiles), 'listings', (select count(*) from lots), 'live', (select count(*) from lots where status = 'live'),
    'bids', (select count(*) from bids), 'sales', (select count(*) from invoices), 'newest_bid', v_newest, 'newest', (select max(at) from health_marks),
    'ledger', v_ledger, 'money', (select coalesce(sum(amount) filter (where amount > 0), 0) from ledger_lines));
end $$;

-- ---------- 6. what the clock does ----------

-- What there is to send a job for now, if anything (p says what's set up: "standby" the copy, "copies" Google's backups kept in the other
-- city, "sealed" the ones with another company). A move first; then the look at the other city, once a day while people are here; the nightly
-- backups; and one put back and looked through each month. One that went wrong is tried again the next day; one that's going is left alone.
create or replace function public.city_due(p jsonb, p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lim jsonb := city_limits(); m city_moves%rowtype; v_local timestamp := p_now at time zone 'Australia/Brisbane'; v_hour int := extract(hour from v_local); v_day int := extract(isodow from v_local);
  k text; v_due boolean; v_last timestamptz; v_tried timestamptz;
begin
  -- (auctions wait for a new version, and so does this)
  select * into m from city_moves where status in ('asked', 'going') and kind = 'over' order by id limit 1 for update skip locked;
  if m.id is not null then
    -- one nobody ever came for is let go of, rather than begun hours later
    if m.status = 'asked' and m.asked_at < p_now - make_interval(mins => (lim ->> 'asked')::int) then
      update city_moves set status = 'stopped', ended_at = p_now, words = 'Nothing came to do it within an hour, so it was let go of. Ask for it again.' where id = m.id;
    -- (one that's going was sent for, by us or from GitHub: again only when it's had time to be long over)
    elsif coalesce(greatest(m.nudged_at, m.began_at), '-infinity') < p_now - make_interval(mins => (lim ->> 'nudge')::int) then
      update city_moves set nudged_at = p_now where id = m.id;
      return jsonb_build_object('job', 'city', 'command', 'over', 'to', m.to_city, 'move', m.id);
    else
      return null;
    end if;
  end if;
  if exists (select 1 from updates where status = 'going') then return null; end if;
  if ((p ->> 'standby')::boolean or (p ->> 'copies')::boolean) and v_hour between 10 and 15 then
    select at into v_last from health_marks where key = 'city_check';
    select at into v_tried from health_marks where key = 'city_sent';
    if (v_last is null or v_last < p_now - make_interval(hours => (lim ->> 'again')::int)) and (v_tried is null or v_tried < p_now - interval '1 hour') then
      insert into health_marks (key, at, value) values ('city_sent', p_now, '{}') on conflict (key) do update set at = excluded.at;
      return '{"job": "city", "command": "check"}'::jsonb;
    end if;
  end if;
  foreach k in array array['copied', 'sealed', 'restored', 'opened'] loop
    continue when exists (select 1 from backup_runs where kind = k and started_at > p_now - make_interval(hours => (lim ->> 'again')::int));
    v_due := case k
      when 'copied' then (p ->> 'copies')::boolean and v_hour between 2 and 5
      when 'sealed' then (p ->> 'sealed')::boolean and v_hour between 3 and 5
      -- (while there's somebody here to hear that one couldn't be put back: a Tuesday to a Thursday)
      when 'restored' then (p ->> 'restores')::boolean and v_hour between 10 and 14 and v_day between 2 and 4
      else (p ->> 'sealed')::boolean and (p ->> 'restores')::boolean and v_hour between 11 and 14 and v_day between 2 and 4 and exists (select 1 from backup_runs where kind = 'sealed' and ok) end;
    if v_due and k in ('restored', 'opened') then
      v_due := not exists (select 1 from backup_runs where kind = k and ok and date_trunc('month', started_at at time zone 'Australia/Brisbane') = date_trunc('month', v_local));
    end if;
    if v_due then
      -- (written down as it begins, by whatever's sent; this only stops another being sent meanwhile)
      insert into health_marks (key, at, value) values ('backup_sent_' || k, p_now, '{}') on conflict (key) do update set at = excluded.at
        where health_marks.at < p_now - interval '1 hour';
      if found then return jsonb_build_object('job', 'backup', 'command', k); end if;
    end if;
  end loop;
  return null;
end $$;

-- It couldn't be sent for: whoever looks next tries again.
create or replace function public.city_unsent(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p ->> 'job' = 'backup' then delete from health_marks where key = 'backup_sent_' || (p ->> 'command');
  elsif p ->> 'command' = 'over' then update city_moves set nudged_at = null where id = (p ->> 'move')::bigint;
  else delete from health_marks where key = 'city_sent'; end if;
end $$;

create or replace function public.city_prune() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; m integer; v_from timestamptz := now() - make_interval(days => (city_limits() ->> 'keep')::int);
begin
  -- one whose job stopped without a word
  update backup_runs set ended_at = now(), ok = false, words = 'It stopped without a word.' where ended_at is null and started_at < now() - interval '1 day';
  delete from backup_runs where started_at < v_from; get diagnostics n = row_count;
  delete from city_moves where asked_at < v_from and status in ('done', 'stopped'); get diagnostics m = row_count;
  return n + m;
end $$;

-- Site health reads the moves and the backups from here (the marks it already reads: health_snapshot()).
create or replace function public.city_mark() returns void
language sql security definer set search_path = public as $$
  insert into health_marks (key, at, value) values ('city', now(), jsonb_build_object(
      'city', (select value from settings where key = 'city'),
      'move', (select to_jsonb(m) - 'facts' - 'asked_by' from city_moves m order by id desc limit 1),
      'backups', (select coalesce(jsonb_object_agg(k.kind, jsonb_build_object(
          'good', (select to_jsonb(b) - 'facts' from backup_runs b where b.kind = k.kind and b.ok order by b.ended_at desc limit 1),
          'last', (select to_jsonb(b) - 'facts' from backup_runs b where b.kind = k.kind and b.ended_at is not null order by b.ended_at desc limit 1))), '{}'::jsonb)
        from (select distinct kind from backup_runs) k)))
    on conflict (key) do update set at = excluded.at, value = excluded.value
$$;

-- ---------- who can use what ----------

-- (migration 178's, with "backup-city")
create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"], "couriers": ["support", "finance"],
    "reports": ["safety"], "checks": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "waits": ["support", "safety", "finance", "sales", "tech"],
    "balances": ["finance"], "money": ["finance"], "month-end": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "customers": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "articles": ["marketing"], "new-cars": ["marketing", "sales"],
    "health": ["tech"], "updates": ["tech"], "backup-city": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
$$;

drop trigger if exists zz_audit_admin on public.city_moves;
create trigger zz_audit_admin after insert or update or delete on public.city_moves for each row execute function public.audit_admin_write('id');

revoke all on function public.city_limits(), public.city_now(text), public.city_start(text), public.city_hold(integer), public.city_begin(text, integer), public.city_take_over(jsonb),
  public.city_raise(integer), public.city_beat(), public.city_beat_seen(), public.city_last(), public.city_busy(), public.city_checked(jsonb), public.city_lost_tell(bigint), public.city_not_now(timestamptz), public.city_not_now_words(jsonb),
  public.city_move_ask(text, text, uuid, text, boolean), public.city_move_doc(public.city_moves), public.city_move_saw(bigint, jsonb), public.admin_city(), public.admin_city_move(text, text), public.admin_city_cancel(),
  public.backup_began(text), public.backup_ended(bigint, jsonb), public.backup_look(), public.city_due(jsonb, timestamptz), public.city_unsent(jsonb), public.city_prune(), public.city_mark()
  from public, anon, authenticated;
grant execute on function public.city_limits(), public.city_now(text), public.city_start(text), public.city_hold(integer), public.city_begin(text, integer), public.city_take_over(jsonb),
  public.city_raise(integer), public.city_beat(), public.city_beat_seen(), public.city_last(), public.city_busy(), public.city_checked(jsonb), public.city_lost_tell(bigint), public.city_not_now(timestamptz), public.city_not_now_words(jsonb),
  public.city_move_ask(text, text, uuid, text, boolean), public.city_move_doc(public.city_moves), public.city_move_saw(bigint, jsonb),
  public.backup_began(text), public.backup_ended(bigint, jsonb), public.backup_look(), public.city_due(jsonb, timestamptz), public.city_unsent(jsonb), public.city_prune(), public.city_mark()
  to service_role;
grant execute on function public.admin_city(), public.admin_city_move(text, text), public.admin_city_cancel() to authenticated, service_role;
