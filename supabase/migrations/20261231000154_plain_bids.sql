-- =====================================================================================================================
-- Plain bids beside auto-bids, with a limit (migration 154; register section 103)
--
-- Rory (27 December 2026): "Both if someone clicks autobid then it just bids up to the amount you have autobidded but also
-- there has to be a limit too the plain bid - the auction can't be at $500 and someone bids $50000". Until now every bid
-- was a maximum. In the marketplace a member now chooses:
--   * an auto-bid (p_auto, as before, and what a caller that doesn't say gets): the most they'd pay, and we bid for them
--     only as far as it takes to keep them in front;
--   * a plain bid (p_auto false): all of it goes in, whatever anyone else has bid. If another member's auto-bid is higher
--     (or the same, set first), it answers, as it always has.
-- A plain bid is held back in three ways, each before anything changes:
--   1. never more than bid_limit() of the price now: ten times it, so one zero too many is always refused, or $1,000 while
--      the price is lower than $100. An auto-bid has no such limit: it only goes as far as it needs to.
--   2. never at or above a Buy Now price that's still on offer: they can buy it for that.
--   3. never from the member who's leading, but to meet a reserve: they'd only be raising their own price. (To stay in
--      front, they set an auto-bid.)
-- An auto-bid can go down as well as up while its member leads, never below what they've bid.
-- What a member bid in full is kept (max_bids.plain_amount), so it stands when another bidder's bids come off, and so
-- their own side of a listing says whether it's their bid or their maximum (my_lot_state()'s my_auto).
-- The refusals are bid_rule:<words>, word for word BIDDING.problems (src/lib/bidding.ts), which every bid box says first.
-- place_bid_for() and remove_bids_core() are migration 152's, place_bid() 24's, my_lot_state() 92's and queue_outbid() 4's,
-- each with only these changes: tests/unit/plainbids.test.mjs holds them.
-- =====================================================================================================================

-- BID_LIMIT and bidLimit() in src/lib/format.ts
create or replace function public.bid_limit(p_price numeric) returns numeric language sql immutable as $$ select greatest(10 * coalesce(p_price, 0), 1000) $$;
revoke all on function public.bid_limit(numeric) from public, anon, authenticated;
grant execute on function public.bid_limit(numeric) to service_role;

alter table public.max_bids add column if not exists plain_amount numeric(12,2);
comment on column public.max_bids.plain_amount is 'The most they''ve bid in full themselves (null: auto-bids only); max_amount is above it when they have an auto-bid with more to go (migration 154)';

-- ---------------------------------------------------------------------------------------------------------------------
-- Placing a bid
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.place_bid_for(uuid, bigint, numeric, text);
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
revoke all on function public.place_bid_for(uuid, bigint, numeric, text, boolean) from public, anon, authenticated;
grant execute on function public.place_bid_for(uuid, bigint, numeric, text, boolean) to service_role;

drop function if exists public.place_bid(bigint, numeric);
create or replace function public.place_bid(p_lot bigint, p_max numeric, p_auto boolean default true)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_sale bigint;
begin
  select l.sale_id into v_sale from lots l join sales s on s.id = l.sale_id
   where l.id = p_lot and l.live_state = 'open' and s.mode = 'live';
  if v_sale is not null and not exists (select 1 from sale_entries where sale_id = v_sale and user_id = (select auth.uid())) then
    raise exception 'enter_first:read and accept the auction conditions in the live room before you bid there';
  end if;
  return place_bid_for(auth.uid(), p_lot, p_max, 'online', p_auto);
end $$;
revoke all on function public.place_bid(bigint, numeric, boolean) from public, anon;
grant execute on function public.place_bid(bigint, numeric, boolean) to authenticated, service_role;

-- what a member who's been outbid does next: a bid, or an auto-bid
create or replace function public.queue_outbid(p_user uuid, p_lot bigint, p_amount numeric)
returns void language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  if p_user is null then return; end if;
  select title into v_title from lots where id = p_lot;
  perform queue_notice(p_user, 'outbid', 'You''ve been outbid on the ' || v_title,
    'The current bid is $' || to_char(p_amount, 'FM999,999,990') || '. Bid again to get back in front.',
    '/lot/' || p_lot, 'outbid:' || p_lot || ':' || p_user || ':' || floor(extract(epoch from now()) / 120)::bigint);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Taking a bidder's bids off: what the next one bid in full stands
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.remove_bids_core(p_lot bigint, p_user uuid, p_reason text, p_by uuid, p_notify boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; pr lot_private%rowtype; v_max numeric; v_new numeric; v_old_leader uuid;
  v_top uuid; v_top_max numeric; v_top_plain numeric; v_top_at timestamptz; v_sec uuid; v_sec_max numeric;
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

  select bidder_id, max_amount, plain_amount, first_set_at into v_top, v_top_max, v_top_plain, v_top_at from max_bids where lot_id = p_lot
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
    -- what they bid in full stands, whoever else has gone
    v_new := greatest(v_new, coalesce(v_top_plain, 0));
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
-- A member's own side of a listing: their bid, or their maximum
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.my_lot_state(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'my_max', (select max_amount from max_bids where lot_id = p_lot and bidder_id = auth.uid()),
    -- whether that's an auto-bid with more to go than the bid they placed in full themselves (migration 154)
    'my_auto', (select max_amount > coalesce(plain_amount, 0) from max_bids where lot_id = p_lot and bidder_id = auth.uid()),
    'is_leader', (select leader_id = auth.uid() from lots where id = p_lot),
    'is_seller', (select seller_id = auth.uid() from lots where id = p_lot),
    'watched', exists (select 1 from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'remind_hours', (select case when remind then remind_hours end from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'favourite_seller', exists (select 1 from favourite_sellers f join lots l on l.seller_id = f.seller_id where l.id = p_lot and f.user_id = auth.uid()),
    'invoice_id', (select id from invoices where lot_id = p_lot and buyer_id = auth.uid() and status <> 'cancelled' order by created_at desc limit 1),
    -- what they've bought from a Buy Now only listing, each its own purchase (migration 89)
    'purchases', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'quantity', quantity, 'price', price, 'created_at', created_at) order by created_at), '[]')
                    from invoices where lot_id = p_lot and buyer_id = auth.uid() and status <> 'cancelled'),
    'last_offer', (select jsonb_build_object('amount', amount, 'status', status) from offers where lot_id = p_lot and user_id = auth.uid() order by created_at desc limit 1),
    'inspection', (select jsonb_build_object('day', preferred_day, 'time', preferred_time, 'status', status) from inspections
                    where lot_id = p_lot and user_id = auth.uid() and status <> 'cancelled' limit 1),
    'questions', (select coalesce(jsonb_agg(jsonb_build_object('question', question, 'answer', answer, 'status', status) order by created_at), '[]')
                    from lot_questions where lot_id = p_lot and user_id = auth.uid()),
    -- a business's offer to the members watching it (migration 84)
    'watch_offer', lot_watch_offer(p_lot),
    -- the address they last had something sent to (migration 90), to fill in how they'll get this one
    'ship_to', (select ship_to from invoices where buyer_id = auth.uid() and ship_to is not null order by created_at desc limit 1),
    -- their other purchase from this seller that combined shipping would go with (migration 92)
    'combine', (select ship_combine_with(auth.uid(), l.seller_id) from lots l where l.id = p_lot and l.ship_combine is not null))
  where auth.uid() is not null;
$$;
