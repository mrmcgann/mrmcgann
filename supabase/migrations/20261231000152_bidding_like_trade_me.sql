-- =====================================================================================================================
-- Bidding, the last of Trade Me's rules (migration 152; register section 101)
--
-- Rory (27 December 2026): "The bids in the last 2 mins add 2 mins I want that not 10 way too long". With it, the rest of
-- how a Trade Me auction runs ("Place a bid" and "Listing types" in its Help). In the marketplace only: the agent model
-- keeps its own rules.
--   1. Late bids: a bid in an auction's last 2 minutes adds 2 minutes to its close, every time (late_bid_close(); it was
--      10 minutes from the bid, in the last 10). Withdrawing one then does too, so the others can answer the lower price.
--   2. A maximum at or below a reserve that isn't met yet goes in as the bid in full, and a higher one goes in at the
--      reserve (bid_lands(); we used to bid only the least needed until a maximum covered the reserve). So while a reserve
--      isn't met the highest bid is always its bidder's whole maximum, which is what the seller sees if it closes below it.
--      It holds as well when the leader raises their maximum, and when a bid is withdrawn or taken off.
--   3. A bid that equals the leader's maximum: the one set first keeps the lead, and it goes in as their bid, so the
--      history ends with the bid that's winning (it ended with the one that lost).
--   4. Buy Now goes from an auction once bidding meets the reserve, or, with no reserve, at the first bid (it stayed until
--      a bid reached the Buy Now price, though Start a listing told sellers otherwise). The price is kept aside
--      (lots.buy_now_was) and comes back if a withdrawal leaves the reserve unmet, or once the listing closes, for a
--      relist or a Fixed Price Offer. So nothing that shows a Buy Now price can offer one that's gone.
-- And two faults in how a page with a listing open kept up, found while testing it. A screen told an old copy of a listing
-- from a new one by its number of bids, so a withdrawal (fewer bids) never showed on a page that was already open, and
-- for a few seconds after a bid a copy from before it could say "Outbid" to the member who was leading. Now each listing
-- has a number that goes up by one every time it changes (lots.rev), every copy carries it (lot_live_payload(), and the
-- API's /api/lots/{id}/live), and a bid's or a withdrawal's answer carries the listing as it left it (live).
-- place_bid_for() is migration 20's, withdraw_bid() 47's, remove_bids_core() 58's, listing_basis() 64's and
-- lot_live_payload() 89's, each with only these changes: tests/unit/bidding.test.mjs holds them.
-- =====================================================================================================================

-- LATE_BID_MINUTES in src/lib/format.ts
create or replace function public.late_bid_minutes() returns int language sql immutable as $$ select 2 $$;
revoke all on function public.late_bid_minutes() from public, anon, authenticated;
grant execute on function public.late_bid_minutes() to service_role;

-- When an auction closes after a bid (or a withdrawal) now. The marketplace: in its last 2 minutes, 2 minutes later. A live
-- room's vehicle (p_seconds) or the agent model: at least that long from now.
create or replace function public.late_bid_close(p_ends timestamptz, p_seconds int default null) returns timestamptz
language sql stable set search_path = public as $$
  select case
    when p_seconds is not null then case when p_ends < now() + make_interval(secs => p_seconds) then now() + make_interval(secs => p_seconds) else p_ends end
    when platform_mode() then case when p_ends < now() + make_interval(mins => late_bid_minutes()) then p_ends + make_interval(mins => late_bid_minutes()) else p_ends end
    else (select case when p_ends < now() + x.late then now() + x.late else p_ends end
            from (select make_interval(mins => coalesce(setting_num('auction', 'extend_minutes'), 10)::int) late) x) end
$$;
revoke all on function public.late_bid_close(timestamptz, int) from public, anon, authenticated;
grant execute on function public.late_bid_close(timestamptz, int) to service_role;

-- Where a leading bid goes: the least it needs (p_bid), or, while there's a reserve it doesn't reach, the reserve when the
-- maximum covers it, and (the marketplace) the whole maximum when it doesn't
create or replace function public.bid_lands(p_bid numeric, p_max numeric, p_reserve numeric) returns numeric
language sql stable set search_path = public as $$
  select case when p_reserve is null or p_bid >= p_reserve then p_bid
              when p_max >= p_reserve then p_reserve
              when platform_mode() then greatest(p_bid, p_max)
              else p_bid end
$$;
revoke all on function public.bid_lands(numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.bid_lands(numeric, numeric, numeric) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Which copy of a listing is the newer one
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists rev bigint not null default 0;
comment on column public.lots.rev is 'Goes up by one every time the listing changes, so a screen can tell an older copy of it from a newer one (migration 152)';
create or replace function public.lot_rev() returns trigger language plpgsql set search_path = public as $$
begin
  new.rev := old.rev + 1;
  return new;
end $$;
revoke execute on function public.lot_rev() from public, anon, authenticated;
drop trigger if exists zzz_lot_rev on public.lots;
create trigger zzz_lot_rev before update on public.lots for each row execute function public.lot_rev();

create or replace function public.lot_live_payload(l public.lots) returns jsonb
language sql immutable as $$
  select jsonb_build_object('id', l.id, 'status', l.status, 'current_bid', l.current_bid, 'bid_count', l.bid_count,
    'ends_at', l.ends_at, 'reserve_met', l.reserve_met, 'reserve_near', l.reserve_near, 'has_reserve', l.has_reserve, 'leader_id', l.leader_id,
    'decision_by', l.decision_by, 'sold_price', l.sold_price, 'buy_now_price', l.buy_now_price,
    'method', l.method, 'live_state', l.live_state, 'tender_count', l.tender_count, 'quantity', l.quantity, 'quantity_sold', l.quantity_sold, 'rev', l.rev);
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Placing a bid
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.place_bid_for(p_user uuid, p_lot bigint, p_max numeric, p_source text default 'online')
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
  perform bid_guard(p_lot, p_user);

  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- a vehicle waiting for its turn in a live auction takes early bids (its closing time is only an estimate)
  if l.status <> 'live' or (l.ends_at <= now() and l.live_state is distinct from 'waiting')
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

  if l.leader_id = p_user then
    if p_max <= pr.leader_max then raise exception 'max_not_higher'; end if;
    update lot_private set leader_max = p_max where lot_id = p_lot;
    insert into max_bids (lot_id, bidder_id, max_amount) values (p_lot, p_user, p_max)
      on conflict (lot_id, bidder_id) do update set max_amount = excluded.max_amount, updated_at = clock_timestamp();
    -- raising their own maximum moves their bid only while the reserve isn't met: to it, or as far as they've gone
    v_new := bid_lands(l.current_bid, p_max, pr.reserve_price);
    if v_new > l.current_bid then
      v_ends := l.ends_at;
      update lots set current_bid = v_new, bid_count = bid_count + 1, reserve_met = v_new >= pr.reserve_price, updated_at = now()
        where id = p_lot;
      insert into bids (lot_id, bidder_id, amount, is_auto, source) values (p_lot, p_user, v_new, v_new < p_max, p_source);
      -- that's a bid like any other, so a late one has moved the close (bid_extends_auction())
      select * into l from lots where id = p_lot;
      v_extended := coalesce(l.ends_at > v_ends, false);
    end if;
    return jsonb_build_object('status','leading','current_bid', l.current_bid, 'max', p_max,
      'ends_at', l.ends_at, 'extended', v_extended, 'reserve_met', l.reserve_met, 'outbid_user', null, 'live', lot_live_payload(l));
  end if;

  v_min := case when l.bid_count = 0 then greatest(l.start_price, l.current_bid)
                else l.current_bid + bid_increment(l.current_bid) end;
  if p_max < v_min then raise exception 'too_low:%', v_min; end if;

  if l.leader_id is null then
    v_new := bid_lands(v_min, p_max, pr.reserve_price);
    insert into bids (lot_id, bidder_id, amount, source) values (p_lot, p_user, v_new, p_source);
    v_inserted := 1;
    l.leader_id := p_user;
    update lot_private set leader_max = p_max, leader_max_at = clock_timestamp() where lot_id = p_lot;
    v_status := 'leading';
  elsif p_max > pr.leader_max then
    v_new := bid_lands(least(p_max, pr.leader_max + bid_increment(pr.leader_max)), p_max, pr.reserve_price);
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

  insert into max_bids (lot_id, bidder_id, max_amount) values (p_lot, p_user, p_max)
    on conflict (lot_id, bidder_id) do update set max_amount = excluded.max_amount, updated_at = clock_timestamp();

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

  return jsonb_build_object('status', v_status, 'current_bid', v_new, 'max', p_max,
    'ends_at', l.ends_at, 'extended', v_extended, 'reserve_met', (pr.reserve_price is null or v_new >= pr.reserve_price),
    'outbid_user', v_outbid, 'previous_leader', v_prev_leader, 'live', (select lot_live_payload(x) from lots x where x.id = p_lot));
end $$;

-- A bid from any path moves a close it's late for; a vehicle waiting its turn and a tender never extend. (Placing a bid
-- can record two, the answer beside it: the first moves the close, and the second is no longer late.)
create or replace function public.bid_extends_auction() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update lots set ends_at = late_bid_close(ends_at, extend_seconds), updated_at = now()
   where id = new.lot_id and status = 'live' and method = 'auction' and live_state is distinct from 'waiting'
     and ends_at > now() and late_bid_close(ends_at, extend_seconds) > ends_at;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Withdrawing a bid, and taking a bidder's bids off
-- ---------------------------------------------------------------------------------------------------------------------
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
    if l.status <> 'live' or l.ends_at <= now() then
      raise exception 'withdraw_closed:bids can be withdrawn only until the auction closes';
    end if;
  elsif l.status <> 'live' or l.live_state is null or l.live_state not in ('waiting', 'open')
     or (l.live_state = 'open' and l.ends_at <= now()) then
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
      where id = p_lot and status = 'live' and ends_at > now() and late_bid_close(ends_at) > ends_at;
  end if;
  perform queue_notice(v_user, 'account', 'Your bid on the ' || l.title || ' was withdrawn',
    'You withdrew your bid, so you won''t buy it unless you bid again.', '/lot/' || p_lot,
    'bid-withdrawn:' || p_lot || ':' || v_user || ':' || floor(extract(epoch from now()))::bigint);
  return v_out || jsonb_build_object('live', (select lot_live_payload(x) from lots x where x.id = p_lot));
end $$;

create or replace function public.remove_bids_core(p_lot bigint, p_user uuid, p_reason text, p_by uuid, p_notify boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; pr lot_private%rowtype; v_max numeric; v_new numeric; v_old_leader uuid;
  v_top uuid; v_top_max numeric; v_top_at timestamptz; v_sec uuid; v_sec_max numeric;
begin
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status <> 'live' then raise exception 'not_live:bids can only be removed while bidding is open'; end if;
  select * into pr from lot_private where lot_id = p_lot for update;
  select max_amount into v_max from max_bids where lot_id = p_lot and bidder_id = p_user;
  if v_max is null and not exists (select 1 from bids where lot_id = p_lot and bidder_id = p_user) then raise exception 'no_bids'; end if;
  v_old_leader := l.leader_id;

  delete from bids where lot_id = p_lot and bidder_id = p_user;
  delete from max_bids where lot_id = p_lot and bidder_id = p_user;
  insert into bid_removals (lot_id, bidder_id, max_amount, reason, removed_by) values (p_lot, p_user, v_max, left(trim(p_reason), 500), p_by);

  select bidder_id, max_amount, first_set_at into v_top, v_top_max, v_top_at from max_bids where lot_id = p_lot
    order by max_amount desc, first_set_at asc limit 1;
  if v_top is not null then
    select bidder_id, max_amount into v_sec, v_sec_max from max_bids where lot_id = p_lot and bidder_id <> v_top
      order by max_amount desc, first_set_at asc limit 1;
  end if;
  if v_top is null then
    delete from bids where lot_id = p_lot;
    update lot_private set leader_max = null, leader_max_at = null where lot_id = p_lot;
    update lots set current_bid = 0, bid_count = 0, leader_id = null, reserve_met = (pr.reserve_price is null), updated_at = now() where id = p_lot;
    v_new := 0;
  else
    v_new := case when v_sec is null then l.start_price else least(v_top_max, v_sec_max + bid_increment(v_sec_max)) end;
    v_new := bid_lands(v_new, v_top_max, pr.reserve_price);
    v_new := least(v_new, v_top_max);
    -- bids placed in answer to the removed bidder go; the leader's bid at the new price stays
    delete from bids where lot_id = p_lot and amount > v_new;
    if not exists (select 1 from bids where lot_id = p_lot and bidder_id = v_top and amount = v_new) then
      insert into bids (lot_id, bidder_id, amount, is_auto) values (p_lot, v_top, v_new, true);
    end if;
    update lot_private set leader_max = v_top_max, leader_max_at = v_top_at where lot_id = p_lot;
    update lots set current_bid = v_new, bid_count = (select count(*) from bids where lot_id = p_lot), leader_id = v_top,
      reserve_met = (pr.reserve_price is null or v_new >= pr.reserve_price), updated_at = now() where id = p_lot;
  end if;

  if p_notify then
    perform queue_notice(p_user, 'account', 'Your bids on the ' || l.title || ' were cancelled',
      case when coalesce(l.fees->>'pay_mode', '') = 'direct' then 'We''ve cancelled your bids on this listing. Reason: '
           else 'We''ve cancelled your bids on this vehicle. Reason: ' end || left(trim(p_reason), 200),
      '/lot/' || p_lot, 'bid-removed:' || p_lot || ':' || p_user);
  end if;
  if v_top is not null and v_top is distinct from v_old_leader then
    perform queue_notice(v_top, 'account', 'You''re the highest bidder again on the ' || l.title,
      'Another bidder''s bids were withdrawn, so you''re in front at $' || to_char(v_new, 'FM999,999,990') || '.', '/lot/' || p_lot,
      'lead-restored:' || p_lot || ':' || v_top || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return jsonb_build_object('current_bid', v_new, 'leader_changed', v_top is distinct from v_old_leader);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Buy Now goes once bidding meets the reserve, or at the first bid without one
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists buy_now_was numeric;
comment on column public.lots.buy_now_was is 'An auction''s Buy Now price while it can''t be used: bidding has met the reserve, or, with no reserve, it has a bid (migration 152)';

create or replace function public.lot_buy_now_gone() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.method = 'auction' and new.status = 'live' and coalesce(new.fees->>'pay_mode', '') = 'direct'
     and (case when new.has_reserve then coalesce(new.reserve_met, false) else coalesce(new.bid_count, 0) > 0 end) then
    if new.buy_now_price is not null then
      new.buy_now_was := new.buy_now_price;
      new.buy_now_price := null;
    end if;
  elsif new.buy_now_was is not null then
    -- back while the reserve isn't met after all, and once it's closed (a relist and a Fixed Price Offer start from it)
    new.buy_now_price := coalesce(new.buy_now_price, new.buy_now_was);
    new.buy_now_was := null;
  end if;
  return new;
end $$;
revoke execute on function public.lot_buy_now_gone() from public, anon, authenticated;
drop trigger if exists lot_b_buy_now on public.lots;
create trigger lot_b_buy_now before insert or update of current_bid, bid_count, has_reserve, reserve_met, status, method on public.lots
  for each row execute function public.lot_buy_now_gone();

-- listings live now, by the same rule
update public.lots set bid_count = bid_count where status = 'live' and method = 'auction' and buy_now_price is not null;

-- What the band is worked out from: the asking price; else the reserve, else the Buy Now price (gone or not), else nothing
create or replace function public.listing_basis(p_lot bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select case when (select method from lots where id = p_lot) = 'classified' then coalesce((select asking_price from lots where id = p_lot), 0)
    else coalesce((select reserve_price from lot_private where lot_id = p_lot), (select coalesce(buy_now_price, buy_now_was) from lots where id = p_lot), 0) end
$$;
