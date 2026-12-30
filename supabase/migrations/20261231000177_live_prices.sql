-- Live prices, and auctions that close on the second (build 25 of the comparison; docs/ecosystem-plan.md, stage 7, part 3;
-- tests/load measures both with a crowd, and tests/breaks breaks them).
--
-- A bid used to show on everyone else's screen up to seven seconds later, as each of them asked again; and an auction closed
-- when the clock next came round, up to a minute after it said. Now:
--   1  a bid counts from when it reached us, so one that was here in time counts however long the ones before it took
--   2  an auction closes on the second it says: every server watches for the next one, and any of them closes it
--   3  a listing that changes says so, in the change's own transaction, and whoever made the change tells every screen that's
--      looking at it once it's done
--   4  what anyone's told of who's in front is the made-up name the bid history has, never a member's account number

-- 1. When what's being done reached us. The API says (tyrebiter.at, in thousandths of a second), from the edge nearest whoever
--    pressed. Never later than now, and never more than ten seconds ago, so a server whose clock has gone wrong can't hold an
--    auction open; and once a listing has closed it's closed, whenever the bid came.
create or replace function public.received_at() returns timestamptz
language plpgsql stable set search_path = public as $$
declare v text := current_setting('tyrebiter.at', true);
begin
  if v is null or v !~ '^[0-9]{13}$' then return now(); end if;
  return least(now(), greatest(to_timestamp(v::bigint / 1000.0::double precision), now() - interval '10 seconds'));
end $$;

create or replace function public.place_bid_for(p_user uuid, p_lot bigint, p_max numeric, p_source text default 'online', p_auto boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l public.lots%rowtype;
  pr public.lot_private%rowtype;
  v_min numeric;
  v_new numeric;
  v_prev_leader uuid;
  v_outbid uuid;
  v_status text;
  v_ends timestamptz;
  v_extended boolean := false;
  v_inserted int := 0;
  v_sale_status text;
  v_n int;
begin
  if p_user is null then raise exception 'not_signed_in'; end if;
  if p_source not in ('online','floor') then raise exception 'invalid_source'; end if;
  perform bid_gate(p_user);
  if p_max is null or p_max <= 0 or p_max <> round(p_max) then raise exception 'invalid_amount'; end if;
  if p_max > 10000000 then raise exception 'invalid_amount'; end if;
  -- the agent model has auto-bids only
  p_auto := coalesce(p_auto, true) or not platform_mode();
  perform bid_guard(p_lot, p_user);

  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- a vehicle waiting for its turn in a live auction takes early bids (its closing time is only an estimate)
  if l.status <> 'live' or (l.ends_at <= received_at() and l.live_state is distinct from 'waiting')
     or (l.starts_at is not null and l.starts_at > now()) then
    raise exception 'auction_closed';
  end if;
  if l.live_state is not null then
    select live_status into v_sale_status from sales where id = l.sale_id;
    if v_sale_status = 'paused' and l.live_state = 'open' then raise exception 'live_paused'; end if;
  end if;

  -- a tender: one sealed amount per bidder, nobody else sees it, nothing on the public price until it closes
  if l.method = 'tender' then
    if p_source <> 'online' then raise exception 'tender_online_only'; end if;
    if p_max < greatest(l.start_price, 1) then raise exception 'too_low:%', greatest(l.start_price, 1); end if;
    perform deposit_check(p_user, p_lot, p_max);
    insert into max_bids (lot_id, bidder_id, max_amount) values (p_lot, p_user, p_max)
      on conflict (lot_id, bidder_id) do update set max_amount = excluded.max_amount, updated_at = clock_timestamp();
    select count(*) into v_n from max_bids where lot_id = p_lot;
    update lots set tender_count = v_n, updated_at = now() where id = p_lot;
    insert into watchlist (user_id, lot_id) values (p_user, p_lot) on conflict do nothing;
    return jsonb_build_object('status', 'tendered', 'max', p_max, 'tender_count', v_n, 'ends_at', l.ends_at,
      'current_bid', l.current_bid, 'extended', false, 'outbid_user', null);
  end if;

  -- the bidding deposit must cover this maximum (as well as everything else they're winning)
  perform deposit_check(p_user, p_lot, p_max);
  select * into pr from lot_private where lot_id = p_lot for update;
  if not found then insert into lot_private (lot_id) values (p_lot) returning * into pr; end if;

  v_prev_leader := l.leader_id;

  -- a plain bid goes in in full, so it can't be far above the price now (a zero too many), or what Buy Now asks or more
  if not p_auto then
    v_min := case when l.bid_count = 0 then greatest(l.start_price, l.current_bid) else l.current_bid end;
    if p_max > bid_limit(v_min) then
      raise exception 'bid_rule:the most you can bid right now is $%. To go higher, set an auto-bid', to_char(bid_limit(v_min), 'FM999,999,990');
    end if;
    if l.buy_now_price > l.current_bid and p_max >= l.buy_now_price then
      -- once the next bid is what Buy Now asks or more, there's no bidding less
      if (case when l.bid_count = 0 then v_min else v_min + bid_increment(v_min) end) >= l.buy_now_price then
        raise exception 'bid_rule:Buy Now is $%, so buy it now for that', to_char(l.buy_now_price, 'FM999,999,990');
      end if;
      raise exception 'bid_rule:Buy Now is $%, so buy it now for that, or bid less', to_char(l.buy_now_price, 'FM999,999,990');
    end if;
  end if;

  if l.leader_id = p_user then
    if not p_auto then
      -- bidding again while they lead: only to meet a reserve (otherwise they'd just be raising their own price)
      if pr.reserve_price is null or l.current_bid >= pr.reserve_price then
        raise exception 'bid_rule:you''re already in front. To stay there, set an auto-bid';
      end if;
      v_min := l.current_bid + bid_increment(l.current_bid);
      if p_max < v_min then raise exception 'too_low:%', v_min; end if;
    elsif platform_mode() then
      -- an auto-bid goes up or down while they lead, never below what they've bid already
      if p_max = pr.leader_max then
        raise exception 'bid_rule:your bid goes up to $% already. Enter a different amount to change it', to_char(pr.leader_max, 'FM999,999,990');
      end if;
      if p_max < l.current_bid then
        raise exception 'bid_rule:you''ve bid $% already, so your maximum can''t be lower than that', to_char(l.current_bid, 'FM999,999,990');
      end if;
    elsif p_max <= pr.leader_max then raise exception 'max_not_higher'; end if;
    update lot_private set leader_max = p_max where lot_id = p_lot;
    insert into max_bids (lot_id, bidder_id, max_amount, plain_amount) values (p_lot, p_user, p_max, case when not p_auto then p_max end)
      on conflict (lot_id, bidder_id) do update set max_amount = excluded.max_amount, plain_amount = coalesce(excluded.plain_amount, max_bids.plain_amount), updated_at = clock_timestamp();
    -- raising their own maximum moves their bid only while the reserve isn't met: to it, or as far as they've gone
    v_new := case when p_auto then bid_lands(l.current_bid, p_max, pr.reserve_price) else p_max end;
    if v_new > l.current_bid then
      v_ends := l.ends_at;
      update lots set current_bid = v_new, bid_count = bid_count + 1, reserve_met = v_new >= pr.reserve_price, updated_at = now()
        where id = p_lot;
      insert into bids (lot_id, bidder_id, amount, is_auto, source) values (p_lot, p_user, v_new, v_new < p_max, p_source);
      -- that's a bid like any other, so a late one has moved the close (bid_extends_auction())
      select * into l from lots where id = p_lot;
      v_extended := coalesce(l.ends_at > v_ends, false);
    end if;
    return jsonb_build_object('status','leading','current_bid', l.current_bid, 'max', p_max, 'auto', p_auto,
      'ends_at', l.ends_at, 'extended', v_extended, 'reserve_met', l.reserve_met, 'outbid_user', null, 'live', lot_live_payload(l));
  end if;

  v_min := case when l.bid_count = 0 then greatest(l.start_price, l.current_bid)
                else l.current_bid + bid_increment(l.current_bid) end;
  if p_max < v_min then raise exception 'too_low:%', v_min; end if;

  if l.leader_id is null then
    v_new := case when p_auto then bid_lands(v_min, p_max, pr.reserve_price) else p_max end;
    insert into bids (lot_id, bidder_id, amount, source) values (p_lot, p_user, v_new, p_source);
    v_inserted := 1;
    l.leader_id := p_user;
    update lot_private set leader_max = p_max, leader_max_at = clock_timestamp() where lot_id = p_lot;
    v_status := 'leading';
  elsif p_max > pr.leader_max then
    v_new := case when p_auto then bid_lands(least(p_max, pr.leader_max + bid_increment(pr.leader_max)), p_max, pr.reserve_price) else p_max end;
    if pr.leader_max > l.current_bid then
      insert into bids (lot_id, bidder_id, amount, is_auto) values (p_lot, l.leader_id, pr.leader_max, true);
      v_inserted := v_inserted + 1;
    end if;
    insert into bids (lot_id, bidder_id, amount, source) values (p_lot, p_user, v_new, p_source);
    v_inserted := v_inserted + 1;
    v_outbid := l.leader_id;
    l.leader_id := p_user;
    update lot_private set leader_max = p_max, leader_max_at = clock_timestamp() where lot_id = p_lot;
    v_status := 'leading';
  else
    insert into bids (lot_id, bidder_id, amount, source) values (p_lot, p_user, p_max, p_source);
    v_new := bid_lands(least(pr.leader_max, p_max + bid_increment(p_max)), pr.leader_max, pr.reserve_price);
    -- the leader's maximum answers it; when the two are the same, theirs was first, so it goes in as their bid too
    if v_new > p_max or platform_mode() then
      insert into bids (lot_id, bidder_id, amount, is_auto) values (p_lot, l.leader_id, v_new, true);
      v_inserted := 2;
    else
      v_new := p_max;
      v_inserted := 1;
    end if;
    v_outbid := p_user;
    v_status := 'outbid';
  end if;

  insert into max_bids (lot_id, bidder_id, max_amount, plain_amount) values (p_lot, p_user, p_max, case when not p_auto then p_max end)
    on conflict (lot_id, bidder_id) do update set max_amount = excluded.max_amount, plain_amount = coalesce(excluded.plain_amount, max_bids.plain_amount), updated_at = clock_timestamp();

  -- a bid in the closing moments gives everyone time to answer (not while a live vehicle waits its turn)
  if l.live_state is distinct from 'waiting' then
    v_ends := late_bid_close(l.ends_at, case when l.live_state is not null then l.extend_seconds end);
    v_extended := coalesce(v_ends > l.ends_at, false);
    l.ends_at := v_ends;
  end if;

  update lots set
    current_bid = v_new,
    bid_count = bid_count + v_inserted,
    leader_id = l.leader_id,
    ends_at = l.ends_at,
    reserve_met = (pr.reserve_price is null or v_new >= pr.reserve_price),
    updated_at = now()
  where id = p_lot;

  insert into watchlist (user_id, lot_id) values (p_user, p_lot) on conflict do nothing;

  -- Tell whoever lost the lead (never the person bidding right now)
  if v_outbid is not null and v_outbid <> p_user then
    perform queue_outbid(v_outbid, p_lot, v_new);
  end if;

  return jsonb_build_object('status', v_status, 'current_bid', v_new, 'max', p_max, 'auto', p_auto,
    'ends_at', l.ends_at, 'extended', v_extended, 'reserve_met', (pr.reserve_price is null or v_new >= pr.reserve_price),
    'outbid_user', v_outbid, 'previous_leader', v_prev_leader, 'live', (select lot_live_payload(x) from lots x where x.id = p_lot));
end $$;
create or replace function public.bid_extends_auction() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lots set ends_at = late_bid_close(ends_at, extend_seconds), updated_at = now()
   where id = new.lot_id and status = 'live' and method = 'auction' and live_state is distinct from 'waiting'
     and ends_at > received_at() and late_bid_close(ends_at, extend_seconds) > ends_at;
  return new;
end $$;
create or replace function public.withdraw_bid(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_out jsonb; v_sale text; v_weekly boolean;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.method = 'tender' then return jsonb_build_object('tender_count', withdraw_tender(p_lot)); end if;
  -- a weekly auction, or (the marketplace, migration 47) any listing's own timed auction: withdrawable until it closes
  v_weekly := l.method = 'auction' and l.live_state is null
              and (platform_mode() or exists (select 1 from sales where id = l.sale_id and mode = 'timed' and closes_at is not null));
  if v_weekly then
    if l.status <> 'live' or l.ends_at <= received_at() then
      raise exception 'withdraw_closed:bids can be withdrawn only until the auction closes';
    end if;
  elsif l.status <> 'live' or l.live_state is null or l.live_state not in ('waiting', 'open')
     or (l.live_state = 'open' and l.ends_at <= received_at()) then
    raise exception 'withdraw_closed:bids can be withdrawn only until the hammer falls in a live auction';
  end if;
  if l.live_state = 'open' then
    select live_status into v_sale from sales where id = l.sale_id;
    if v_sale = 'paused' then raise exception 'live_paused'; end if;
  end if;
  if not exists (select 1 from max_bids where lot_id = p_lot and bidder_id = v_user) then raise exception 'no_bids'; end if;
  v_out := remove_bids_core(p_lot, v_user,
    case when v_weekly then 'Bid withdrawn by the bidder before the auction closed'
         when l.live_state = 'waiting' then 'Early bid withdrawn by the bidder before the vehicle was offered'
         else 'Bid withdrawn by the bidder before the hammer fell' end, v_user, false);
  if l.live_state = 'open' then
    -- the room gets a moment to answer a lower price
    update lots set ends_at = greatest(ends_at, now() + make_interval(secs => coalesce(extend_seconds, 20))), updated_at = now()
      where id = p_lot and live_state = 'open' and status = 'live';
  elsif v_weekly then
    update lots set ends_at = late_bid_close(ends_at), updated_at = now()
      where id = p_lot and status = 'live' and ends_at > received_at() and late_bid_close(ends_at) > ends_at;
  end if;
  perform queue_notice(v_user, 'account', 'Your bid on the ' || l.title || ' was withdrawn',
    'You withdrew your bid, so you won''t buy it unless you bid again.', '/lot/' || p_lot,
    'bid-withdrawn:' || p_lot || ':' || v_user || ':' || floor(extract(epoch from now()))::bigint);
  return v_out || jsonb_build_object('live', (select lot_live_payload(x) from lots x where x.id = p_lot));
end $$;
create or replace function public.buy_now(p_lot bigint, p_quantity int default 1, p_delivery text default null, p_ship_to jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_inv uuid; v_q int := coalesce(p_quantity, 1); v_left int; v_out boolean;
  v_total numeric; v_pick jsonb; v_choice jsonb; v_to jsonb; v_d jsonb; v_ship numeric;
begin
  if live_only() then raise exception 'buy_now_unavailable'; end if;
  -- an auction's Buy Now (one, and it closes the auction): as it always was, with how they'll get it
  if not exists (select 1 from lots where id = p_lot and method = 'buynow') then
    if v_q <> 1 then raise exception 'buy_now_quantity:there''s only one of these'; end if;
    if p_delivery is not null then
      if v_user is null then raise exception 'not_signed_in'; end if;
      select * into l from lots where id = p_lot;
      if found then
        v_pick := delivery_choose(v_user, l, p_delivery, 1, p_ship_to);
        v_choice := v_pick->'choice'; v_to := v_pick->'ship_to';
      end if;
    end if;
    v_inv := buy_now_core(p_lot);
    if v_choice is not null and v_inv is not null then perform invoice_delivery_set(v_inv, v_choice, v_to); end if;
    return v_inv;
  end if;
  if v_user is null then raise exception 'not_signed_in'; end if;
  perform bid_gate(v_user);
  perform bid_guard(p_lot, v_user);
  select * into l from lots where id = p_lot for update;
  v_left := l.quantity - l.quantity_sold;
  if l.status <> 'live' or l.ends_at <= received_at() or (l.starts_at is not null and l.starts_at > now()) or v_left < 1 then
    raise exception 'buy_now_closed:it''s sold out, or the listing has closed';
  end if;
  if v_q < 1 or v_q > 1000 then raise exception 'buy_now_quantity:choose how many, from 1 to %', v_left; end if;
  if v_q > v_left then
    raise exception 'buy_now_left:%', case when v_left = 1 then 'there''s only 1 left' else 'there are only ' || v_left || ' left' end;
  end if;
  if p_delivery is not null then
    v_pick := delivery_choose(v_user, l, p_delivery, v_q, p_ship_to);
    v_choice := v_pick->'choice'; v_to := v_pick->'ship_to';
  end if;
  v_total := l.buy_now_price * v_q;
  perform deposit_check(v_user, p_lot, v_total);
  -- the last of them closes it, sold
  v_out := v_q = v_left;
  update lots set quantity_sold = quantity_sold + v_q,
      status = case when v_out then 'sold' else status end,
      winner_id = case when v_out then v_user else winner_id end,
      sold_price = case when v_out then buy_now_price else sold_price end,
      sold_via = case when v_out then 'buy_now' else sold_via end,
      ends_at = case when v_out then now() else ends_at end, updated_at = now()
   where id = p_lot;
  v_inv := create_invoice(p_lot, v_user, v_total, 'buy_now', v_q);
  if v_choice is not null then perform invoice_delivery_set(v_inv, v_choice, v_to); end if;
  select delivery, shipping into v_d, v_ship from invoices where id = v_inv;
  if l.seller_id is not null then
    -- soldFromListingLine() in src/lib/shipping.ts
    perform queue_notice(l.seller_id, 'seller', 'Sold: ' || case when v_q > 1 then sale_what(l.title, v_q) else 'your ' || l.title end
        || ' for $' || to_char(v_total, 'FM9,999,999,990'),
      'Congratulations. ' || sale_seller_text(v_total, v_d, v_ship) || ' '
      || case when v_out then 'That was the last one, so the listing has closed.'
              when v_left - v_q = 1 then 'It''s still listed, with 1 left.'
              else 'It''s still listed, with ' || (v_left - v_q) || ' left.' end,
      '/sell/dashboard?tab=' || case when v_out then 'sold' else 'selling' end, 'seller-sold:' || v_inv, sale_contact_meta(v_user, 'buyer'));
  end if;
  return v_inv;
end $$;
-- (An auction's Buy Now, as migration 22 left it.)
create or replace function public.buy_now_core(p_lot bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l public.lots%rowtype; v_inv uuid;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  perform bid_gate(v_user);
  perform bid_guard(p_lot, v_user);
  select * into l from lots where id = p_lot for update;
  if l.status <> 'live' or l.ends_at <= received_at() or (l.starts_at is not null and l.starts_at > now()) then raise exception 'auction_closed'; end if;
  if l.method = 'tender' or l.live_state = 'open' then raise exception 'buy_now_unavailable'; end if;
  if l.buy_now_price is null or l.current_bid >= l.buy_now_price then raise exception 'buy_now_unavailable'; end if;
  perform deposit_check(v_user, p_lot, l.buy_now_price);
  insert into bids (lot_id, bidder_id, amount) values (p_lot, v_user, l.buy_now_price);
  update lots set status = 'sold', current_bid = buy_now_price, bid_count = bid_count + 1,
    leader_id = v_user, winner_id = v_user, sold_price = buy_now_price, sold_via = 'buy_now',
    reserve_met = true, ends_at = now(), live_state = case when live_state is not null then 'closed' end, updated_at = now()
  where id = p_lot;
  insert into watchlist (user_id, lot_id) values (v_user, p_lot) on conflict do nothing;
  v_inv := create_invoice(p_lot, v_user, l.buy_now_price, 'buy_now');
  return v_inv;
end $$;

-- 2. Closing. A moment after the second it says, so a bid that was here in time but still being worked out is in first (one that
--    is moves the close, like any late bid); nothing that reaches us at or after that second counts. The ones with bids on
--    them first, since somebody's waiting to hear.
create or replace function public.close_pause() returns interval language sql immutable as $$ select interval '1 second' $$;

-- What couldn't be done for a listing as it closed. They were closed together, and everyone told together, so a fault in one
-- left every auction on the site open, or nobody told how theirs went; now it's only ever its own. It's tried again, a little
-- later each time up to every minute, and Site health hears of it each time.
create table if not exists public.lot_failures (
  what text not null check (what in ('close', 'notices')),
  lot_id bigint not null references public.lots(id) on delete cascade,
  tries int not null default 1,
  error text not null,
  first_at timestamptz not null default now(),
  again_at timestamptz not null,
  primary key (what, lot_id)
);
alter table public.lot_failures enable row level security;
revoke all on public.lot_failures from public, anon, authenticated;
grant select, insert, update, delete on public.lot_failures to service_role;
comment on table public.lot_failures is 'Listings that couldn''t be closed, or whose people couldn''t be told how it went: why, and when it''s tried again (lot_failed(), migration 177). Server only.';

create or replace function public.lot_failed(p_what text, p_lot bigint, p_state text, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare v_tries int;
begin
  insert into lot_failures (what, lot_id, error, again_at) values (p_what, p_lot, left(p_state || ': ' || p_why, 500), now() + interval '2 seconds')
    on conflict (what, lot_id) do update set tries = lot_failures.tries + 1, error = excluded.error,
      again_at = now() + make_interval(secs => least(60, 2 ^ least(lot_failures.tries + 1, 6))) returning tries into v_tries;
  perform record_error('lot:' || p_what || ':' || md5(p_state || regexp_replace(p_why, '[0-9]+', 'N', 'g')), 'clock',
    case p_what when 'close' then 'A listing couldn''t be closed' else 'Nobody could be told how a listing went' end, 'Listing ' || p_lot || ': ' || p_why, null,
    '/api/cron/process', case p_what when 'close' then 'clock: close auctions' else 'clock: status alerts' end, null, jsonb_build_object('lot', p_lot, 'tries', v_tries));
end $$;

create or replace function public.close_or_note(p_lot bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform close_one_lot(p_lot);
  delete from lot_failures where what = 'close' and lot_id = p_lot;
  return true;
exception when others then
  perform lot_failed('close', p_lot, sqlstate, sqlerrm);
  return false;
end $$;

create or replace function public.close_due_lots(p_limit int default 500) returns int
language plpgsql security definer set search_path = public as $$
declare l record; n int := 0;
  v_offer_days int := setting_num('auction','offer_days')::int;
begin
  -- (the marketplace takes none, and looking for them goes through everything that's due)
  if not platform_mode() then perform reveal_tenders(p_limit); end if;
  for l in select lots.id from lots
           where status = 'live' and ends_at <= now() and (ends_at <= now() - close_pause() or live_state is not null or method = 'tender')
             and live_state is distinct from 'waiting' and not exists (select 1 from lot_failures f where f.what = 'close' and f.lot_id = lots.id and f.again_at > now())
           order by (bid_count > 0) desc, ends_at limit p_limit
           for update of lots skip locked loop
    if close_or_note(l.id) then n := n + 1; end if;
  end loop;
  -- Seller didn't answer a referral in time: that counts as a decline, and offers open.
  update lots set status = 'offers', decision_by = business_days_from(now(), v_offer_days), updated_at = now()
    where status = 'referred' and decision_by <= now();
  update offers set status = 'lapsed', decided_at = now()
    where status = 'pending' and lot_id in (select id from lots where status = 'offers' and decision_by <= now());
  update lots set status = 'passed', updated_at = now() where status = 'offers' and decision_by <= now();
  return n;
end $$;

-- An auction moved later (an outage, or planned maintenance: outage_move(), admin_extend_closing()) closes on a whole minute too,
-- the one its page says: it moved to an hour from that moment, to the thousandth of a second.
create or replace function public.extend_by(p_from timestamptz, p_hours int, p_made timestamptz) returns interval language sql immutable as $$
  select greatest(make_interval(hours => p_hours), date_trunc('minute', p_made + interval '1 hour' - p_from + interval '59.999999 seconds'))
$$;

-- How long until the next one's due to close, in thousandths of a second by the database's own clock: a minute at most, less
-- than nothing when it's late already, and null when nothing's for sale. Every API server asks, and is there as it closes.
create or replace function public.close_wait() returns int
language plpgsql stable security definer set search_path = public as $$
declare v_next timestamptz; v_again timestamptz;
begin
  select l.ends_at + close_pause() into v_next from lots l where l.status = 'live' and l.live_state is distinct from 'waiting'
      and not exists (select 1 from lot_failures f where f.what = 'close' and f.lot_id = l.id) order by l.ends_at limit 1;
  select min(greatest(f.again_at, l.ends_at + close_pause())) into v_again from lot_failures f join lots l on l.id = f.lot_id where f.what = 'close' and l.status = 'live';
  v_next := least(v_next, v_again);
  if v_next is null then return null; end if;
  return greatest(-86400000, least(60000, ceil(extract(epoch from v_next - clock_timestamp()) * 1000)))::int;
end $$;

-- Some of the auctions that are due, closed: how many, or -1 when enough servers are closing them already. On the hour there can
-- be thousands: three at a time from every server together, a few in each transaction, so whoever's bidding elsewhere never waits
-- and each one is on its bidders' screens as soon as it's done.
create or replace function public.close_ended(p_limit int default 20) returns int
language plpgsql security definer set search_path = public as $$
begin
  for i in 1..3 loop
    if pg_try_advisory_xact_lock(hashtext('tyrebiter.close'), i) then return close_due_lots(p_limit); end if;
  end loop;
  return -1;
end $$;

-- Everyone told how it went: the bidders, the watchers and the seller.
create or replace function public.queue_status_notices(p_limit int default 200) returns int
language plpgsql security definer set search_path = public as $$
declare l record; n int := 0; v_users uuid[]; v_when text; v_plan jsonb; v_platform boolean := platform_mode(); v_d jsonb; v_ship numeric;
begin
  for l in select * from lots where status in ('referred','offers','sold','passed') and notified_status is distinct from status
             and not exists (select 1 from lot_failures f where f.what = 'notices' and f.lot_id = lots.id and f.again_at > now())
           order by id limit p_limit for update skip locked loop
    begin
    v_when := to_char(l.decision_by at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am');
    if l.status = 'referred' and l.leader_id is not null then
      perform queue_notice(l.leader_id, 'account', 'Your bid on the ' || l.title || ' is with the seller',
        'Bidding ended below the reserve. Your bid of $' || to_char(l.current_bid, 'FM999,999,990') ||
        ' has gone to the seller, who has until ' || v_when || ' (Brisbane time) to accept. Your bid stays binding until then.',
        '/lot/' || l.id, 'referred:' || l.id);
      perform queue_seller_notice(l.id, 'Decision needed: $' || to_char(l.current_bid, 'FM999,999,990') || ' for your ' || l.title,
        'Bidding ended below your reserve. The highest bid is $' || to_char(l.current_bid, 'FM999,999,990') ||
        '. Accept or decline in your seller dashboard by ' || v_when || ' (Brisbane time). If you don''t respond, it counts as a decline and offers open.',
        '/sell/dashboard', 'seller-referred:' || l.id);
    elsif l.status = 'offers' then
      select array_agg(user_id) into v_users from watchlist where lot_id = l.id;
      if v_users is not null then
        perform queue_notice_many(v_users, 'ending', 'Make an offer on the ' || l.title,
          'The auction closed below the reserve. You can make an offer until ' || v_when || '.', '/lot/' || l.id, 'offers:' || l.id);
      end if;
      perform queue_seller_notice(l.id, 'Offers are open on your ' || l.title,
        'We''ll send you each offer as it arrives. Accept or decline in your seller dashboard.', '/sell/dashboard', 'seller-offers:' || l.id);
    elsif l.status = 'sold' then
      select array_agg(bidder_id) into v_users from max_bids where lot_id = l.id and bidder_id is distinct from l.winner_id;
      if v_users is not null then
        perform queue_notice_many(v_users, 'outbid', 'The ' || l.title || ' has sold',
          'Thanks for bidding. This one went to another bidder for $' || to_char(l.sold_price, 'FM999,999,990') ||
          case when l.sold_via = 'after_auction' then ', after the auction' else '' end || '. Similar vehicles are listed every week.',
          '/auctions?cat=' || l.category, 'lost:' || l.id);
      end if;
      if v_platform then
        -- sellerSoldLine() in src/lib/marketplace.ts; the email (only) carries the buyer's name, mobile and email, and a reply
        -- goes straight to them (migration 64: the reference site's sale emails); how the buyer's getting it from their purchase
        -- (migration 90: chosen at Buy Now, or on their purchase page after an auction)
        if l.seller_id is not null then
          v_d := null; v_ship := null;
          select i.delivery, i.shipping into v_d, v_ship from invoices i
           where i.lot_id = l.id and i.buyer_id = l.winner_id and i.status <> 'cancelled' order by i.created_at desc limit 1;
          perform queue_notice(l.seller_id, 'seller', 'Sold: your ' || l.title || ' for $' || to_char(l.sold_price, 'FM999,999,990'),
            'Congratulations. ' || sale_seller_text(l.sold_price, v_d, v_ship),
            '/sell/dashboard', 'seller-sold:' || l.id, sale_contact_meta(l.winner_id, 'buyer'));
        end if;
      else
        perform queue_seller_notice(l.id, 'Sold: your ' || l.title || ' for $' || to_char(l.sold_price, 'FM999,999,990'),
          case when l.sold_via = 'after_auction' then 'It''s sold after the auction, at the price you agreed. ' else 'Congratulations. ' end ||
          case when l.collect_from = 'seller'
            then 'The buyer pays us first. Once it''s paid they book a time to collect it from you, which we agree with you. Hand it over only on the release code, and never take money from anyone: if someone contacts you about it, tell us.'
            else 'The buyer pays us first. Once it''s paid, our transport partner will call you to book the pickup. Never hand it to anyone else or take money from anyone: if someone contacts you about it, tell us.' end,
          '/sell/dashboard', 'seller-sold:' || l.id);
      end if;
    elsif l.status = 'passed' and not exists (select 1 from invoices where lot_id = l.id) then
      -- into the next auction first, so the seller hears when (a failure here leaves it for staff to relist by hand)
      begin
        v_plan := relist_auto(l.id);
      exception when others then
        v_plan := null;
      end;
      if l.leader_id is not null and l.bid_count > 0 then
        -- word for word with passedInTop() in src/lib/estimate.ts, after the amount
        perform queue_notice(l.leader_id, 'account', 'You were the highest bidder on the ' || l.title,
          'Bidding reached $' || to_char(l.current_bid, 'FM999,999,990') || '. ' || passed_in_top_text(), '/lot/' || l.id, 'passed-top:' || l.id);
      end if;
      if live_only() or (l.leader_id is not null and l.bid_count > 0) then perform queue_passed_followup(l.id, 'passed'); end if;
      select array_agg(bidder_id) into v_users from max_bids where lot_id = l.id and bidder_id is distinct from l.leader_id;
      if v_users is not null and l.bid_count > 0 then
        perform queue_notice_many(v_users, 'outbid', 'The ' || l.title || ' was passed in',
          'Bidding didn''t reach the seller''s reserve, so it wasn''t sold and nobody owes anything. If it''s offered again, it''ll be in a later auction: we''ll let you know.',
          '/lot/' || l.id, 'passed:' || l.id);
      end if;
      perform queue_seller_notice(l.id, 'Your ' || l.title || ' didn''t sell this time',
        case when l.bid_count > 0 then 'It was passed in at $' || to_char(l.current_bid, 'FM999,999,990') || ', below your reserve. ' else 'Nobody bid this time. ' end ||
        relist_seller_text(v_plan) || case when v_platform then '' else after_seller_text(l.id) end, '/sell/dashboard', 'seller-passed:' || l.id);
    end if;
    update lots set notified_status = l.status where id = l.id;
    n := n + 1;
    exception when others then
      perform lot_failed('notices', l.id, sqlstate, sqlerrm);
    end;
  end loop;
  if exists (select 1 from lot_failures where what = 'notices') then
    delete from lot_failures f using lots x where f.what = 'notices' and x.id = f.lot_id and x.notified_status is not distinct from x.status;
  end if;
  return n;
end $$;

-- 3. A listing that changes says so. The number is left in a setting of the change's own transaction (tyrebiter.lots), which the
--    API reads back with its answer: so whatever changed it, from a bid to our team, is told once it's certain, and nothing is
--    if it's undone. (Telling everyone from inside the transaction would have every bid on the site wait for the one before it
--    to be written down: Postgres sends what's told in order.) Only what a screen shows as it changes counts, and a listing's
--    number (rev, migration 152) goes up for that alone now: so everyone with the same prices has the same number, whenever they
--    opened the page, and asks the same thing.
create or replace function public.lot_rev() returns trigger
language plpgsql set search_path = public as $$
declare v text;
begin
  if (old.status, old.current_bid, old.start_price, old.bid_count, old.ends_at, old.reserve_met, old.reserve_near, old.has_reserve, old.leader_id, old.winner_id, old.decision_by, old.sold_price, old.sold_via,
      old.buy_now_price, old.method, old.live_state, old.tender_count, old.quantity, old.quantity_sold)
     is not distinct from
     (new.status, new.current_bid, new.start_price, new.bid_count, new.ends_at, new.reserve_met, new.reserve_near, new.has_reserve, new.leader_id, new.winner_id, new.decision_by, new.sold_price, new.sold_via,
      new.buy_now_price, new.method, new.live_state, new.tender_count, new.quantity, new.quantity_sold) then
    new.rev := old.rev;
    return new;
  end if;
  new.rev := old.rev + 1;
  if new.status <> 'draft' then
    v := coalesce(current_setting('tyrebiter.lots', true), '');
    -- (past a thousand in one go the rest are found by whoever's showing them, a moment later)
    if length(v) < 8000 then perform set_config('tyrebiter.lots', case when v = '' then new.id::text else v || ',' || new.id end, true); end if;
  end if;
  return new;
end $$;
comment on column public.lots.rev is 'Goes up by one when something a screen shows of the listing as it changes does (its price, its bids, when it closes, where it''s up to), so a screen can tell an older copy of it from a newer one (migrations 152 and 177). Someone looking at it, or a new description, isn''t one.';

-- The made-up names some members' bids go by on a listing: bidder_mask()'s, all of them at once.
create or replace function public.bidder_names(p_lot bigint, p_who uuid[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return (select coalesce(jsonb_object_agg(w, initcap(translate(substr(h, 1, 4 + get_byte(decode(h, 'hex'), 0) % 4), '0123456789abcdef', 'aeiourstnlmkdbch'))
      || ' ' || initcap(translate(substr(h, 9, 5 + get_byte(decode(h, 'hex'), 1) % 4), '0123456789abcdef', 'naeltroiskmhduvy'))), '{}'::jsonb)
    from (select w, md5(s.value || ':' || w::text || ':' || p_lot::text) h from unnest(p_who) w, app_secrets s where s.key = 'bidder_salt' and w is not null) x);
end $$;

-- What a screen shows of a listing as it changes, and its last ten bids. Who's in front, and who won, are the made-up names the
-- bid history has for them on this listing (a member's own is my_mask()): an account number would be the same on every listing
-- they bid on, and on the ones they sell. One sold by an offer says nothing of who to: that's between its buyer and its seller.
create or replace function public.lot_live_doc(l public.lots) returns text
language plpgsql stable security definer set search_path = public as $$
declare b record; v_names jsonb; v_out text;
begin
  select array_agg(x.bidder_id) as who, array_agg(x.amount) as amount, array_agg(x.created_at) as at, array_agg(x.is_auto) as auto into b
    from (select bidder_id, amount, created_at, is_auto from bids where lot_id = l.id order by created_at desc, id desc limit 10) x;
  v_names := bidder_names(l.id, array[l.leader_id, l.winner_id] || b.who);
  select row_to_json(x)::text into v_out from (
    select l.id, l.rev, l.status, l.current_bid, l.start_price, l.bid_count, l.ends_at, l.reserve_met, l.reserve_near, l.has_reserve,
      v_names ->> l.leader_id::text as leader, case when l.sold_via in ('auction', 'buy_now') then v_names ->> l.winner_id::text end as winner,
      l.decision_by, l.sold_price, l.sold_via, l.buy_now_price, l.method, l.live_state, l.tender_count, l.quantity, l.quantity_sold,
      -- the last thing in it, always: who only wants the prices is given it without (LiveHub.cs)
      coalesce((select json_agg(row_to_json((select y from (select u.amount, u.at as created_at, u.auto as is_auto, v_names ->> u.who::text as bidder_mask) y)) order by u.n)
        from unnest(b.who, b.amount, b.at, b.auto) with ordinality u(who, amount, at, auto, n)), '[]') as bids) x;
  return v_out;
end $$;

-- The listings asked for, as anyone can see them; with what the asker has of each (its rev), only the ones that have changed
-- since. One taken down says so. (A draft, and one deleted before it was ever listed, isn't anybody's to see.)
create or replace function public.live_docs(p_ids bigint[], p_revs bigint[] default null) returns setof text
language plpgsql stable security definer set search_path = public as $$
begin
  return query select lot_live_doc(l) from unnest(p_ids[1:1000], p_revs[1:1000]) w(id, rev) join lots l on l.id = w.id
    where (w.rev is null or l.rev > w.rev) and l.status not in ('draft', 'scheduled') and (l.status <> 'cancelled' or l.published_at is not null);
end $$;

-- Every screen that's looking is told what these are now (they've just changed): the live service hears it (LISTEN tyrebiter_live)
-- and answers whoever's waiting. A few to a message, since one holds under 8,000 bytes; and nobody waits for it to be on disk.
create or replace function public.live_tell(p_ids bigint[]) returns int
language plpgsql security definer set search_path = public as $$
declare v_doc text; v_some text := ''; n int := 0;
begin
  perform set_config('synchronous_commit', 'off', true);
  for v_doc in select live_docs(p_ids) loop
    if v_some <> '' and octet_length(v_some) + octet_length(v_doc) > 7900 then
      perform pg_notify('tyrebiter_live', '[' || v_some || ']');
      v_some := '';
    end if;
    v_some := v_some || case when v_some = '' then '' else ',' end || v_doc;
    n := n + 1;
  end loop;
  if v_some <> '' then perform pg_notify('tyrebiter_live', '[' || v_some || ']'); end if;
  return n;
end $$;

-- The name a member's own bids go by on a listing, so their screen knows when it's them in front; and with it who's in front and
-- who won, for the listings in a list of their own.
create or replace function public.my_mask(p_lot bigint) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  return bidder_names(p_lot, array[auth.uid()]) ->> auth.uid()::text;
end $$;

-- Who's in front and who won, by those names, on a listing's page and in a member's own lists; and the member's own name on it.
create or replace function public.lot_names(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_leader uuid; v_winner uuid; v_me uuid := auth.uid(); v_names jsonb := '{}';
begin
  select leader_id, case when sold_via in ('auction', 'buy_now') then winner_id end into v_leader, v_winner from lots where id = p_lot;
  if coalesce(v_leader, v_winner, v_me) is not null then v_names := bidder_names(p_lot, array[v_leader, v_winner, v_me]); end if;
  return jsonb_build_object('leader', v_names ->> v_leader::text, 'winner', v_names ->> v_winner::text)
    || case when v_me is null then '{}' else jsonb_build_object('mask', v_names ->> v_me::text) end;
end $$;

-- A bid, and a bid withdrawn, answered with the listing as it left it, as everyone's told of it. (told: somebody else was
-- outbid, so there's an alert to send; mask: the name the member's own bids go by on it.)
create or replace function public.bid_live(p_key text, p_lot bigint, p_max numeric, p_auto boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb;
begin
  if p_key is null then a := place_bid(p_lot, p_max, p_auto); else a := bid_once(p_key, p_lot, p_max, p_auto); end if;
  return a - 'outbid_user' - 'previous_leader' - 'live'
    || jsonb_build_object('told', coalesce((a ->> 'outbid_user')::uuid <> auth.uid(), false), 'mask', my_mask(p_lot), 'live', (select d::jsonb from live_docs(array[p_lot]) d));
end $$;

create or replace function public.withdraw_live(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := withdraw_bid(p_lot);
begin
  return a - 'live' || jsonb_build_object('live', (select d::jsonb from live_docs(array[p_lot]) d));
end $$;

revoke all on function public.received_at(), public.close_pause(), public.lot_failed(text, bigint, text, text), public.close_or_note(bigint), public.close_wait(), public.close_ended(int), public.bidder_names(bigint, uuid[]), public.lot_live_doc(public.lots),
  public.live_docs(bigint[], bigint[]), public.live_tell(bigint[]), public.my_mask(bigint), public.lot_names(bigint), public.bid_live(text, bigint, numeric, boolean), public.withdraw_live(bigint) from public, anon, authenticated;
grant execute on function public.received_at(), public.close_pause(), public.lot_failed(text, bigint, text, text), public.close_or_note(bigint), public.close_wait(), public.close_ended(int), public.bidder_names(bigint, uuid[]), public.lot_live_doc(public.lots),
  public.live_docs(bigint[], bigint[]), public.live_tell(bigint[]) to service_role;
grant execute on function public.live_docs(bigint[], bigint[]), public.lot_names(bigint) to anon, authenticated, service_role;
grant execute on function public.my_mask(bigint), public.bid_live(text, bigint, numeric, boolean), public.withdraw_live(bigint) to authenticated, service_role;

-- What the public may call without logging in, reviewed: the listings as they change are what anyone looking at them sees.
create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page', 'ad_served', 'lot_background', 'lot_ratings', 'lot_report',
    'lot_listing_offers_shown', 'live_docs', 'lot_names']
$$;
