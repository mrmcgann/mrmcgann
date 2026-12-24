-- =====================================================================================================================
-- Fixed Price Offers, the Trade Me way (migration 131; register section 79; docs/ecosystem-plan.md, stage 6)
--
-- Rory (24 December 2026, "Yes onto the next stage ... Next please": every row to Trade Me's standard before launch in
-- May 2027). Trade Me's Fixed Price Offer: within 45 days of an auction or a Buy Now listing closing without selling, its
-- seller sends one offer, at a price they choose, to the members who bid on it or watched it, for 1, 3 or 7 days (a Buy
-- Now listing's for as many as are left, up to 1,000). Whoever accepts first buys it, as Buy Now does (each of several
-- chooses how many, while there are some left); members can decline it; the seller hears when someone accepts and can
-- withdraw it until then. One a listing, and while it's open the listing isn't listed again and its questions aren't
-- answered (the members it went to have the listing as it was). A member who bid on it or watched it can ask the seller
-- for one, or to list it again, without the seller learning who asked.
--
-- The seller chooses its bidders by the made-up names bid history shows them by (bidder_mask()), and whether the members
-- watching it get it: they never learn who's watching. It goes as an alert of its own (kind fixed_offer: email and push,
-- with an unsubscribe), never to the seller's own team or a suspended or deleted account. A sale made by one is an
-- ordinary marketplace sale (create_invoice(), sold_via 'fixed_offer'): the buyer pays the seller directly and chooses
-- pick-up or the seller's shipping, a car part's success fee is taken as for any sale, and feedback, cancelling and
-- dispute reports work as they do for Buy Now.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. How a listing sold: by a Fixed Price Offer too
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots drop constraint if exists lots_sold_via_check;
alter table public.lots add constraint lots_sold_via_check
  check (sold_via in ('auction', 'buy_now', 'offer', 'referral', 'after_auction', 'fixed_offer'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The offers, who each went to and how they answered, and the members who asked for one. Server only: read and
--    written through the functions below, as the seller or the member.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.fixed_offers (
  id bigint generated always as identity primary key,
  -- one a listing, as Trade Me's
  lot_id bigint not null unique references public.lots(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  -- the price, whole dollars (each, from a Buy Now listing)
  price numeric(12, 2) not null check (price >= 1 and price <= 10000000 and price = round(price)),
  -- how many it offers (one, unless it's a Buy Now listing's), and how many have been bought
  quantity int not null default 1 check (quantity between 1 and 1000),
  sold int not null default 0,
  days int not null check (days in (1, 3, 7)),
  sent_to int not null default 0,
  sent_at timestamptz not null default now(),
  ends_at timestamptz not null,
  -- open (until ends_at), sold (all of it), withdrawn by the seller, or ended (ran its time)
  status text not null default 'open' check (status in ('open', 'sold', 'withdrawn', 'ended')),
  closed_at timestamptz,
  -- the seller was told it ended (the clock: fixed_offers_sweep())
  told_at timestamptz,
  constraint fixed_offers_sold check (sold between 0 and quantity)
);
create index if not exists fixed_offers_open on public.fixed_offers (ends_at) where status = 'open';
create index if not exists fixed_offers_seller on public.fixed_offers (seller_id);

create table if not exists public.fixed_offer_members (
  offer_id bigint not null references public.fixed_offers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  -- why they got it: they bid on the listing, or watched it without bidding
  role text not null check (role in ('bidder', 'watcher')),
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined')),
  answered_at timestamptz,
  -- what they bought, once they accept
  quantity int,
  invoice_id uuid references public.invoices(id) on delete set null,
  primary key (offer_id, user_id)
);
create index if not exists fixed_offer_members_user on public.fixed_offer_members (user_id);

create table if not exists public.fixed_offer_asks (
  lot_id bigint not null references public.lots(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  asked_at timestamptz not null default now(),
  primary key (lot_id, user_id)
);
create index if not exists fixed_offer_asks_at on public.fixed_offer_asks (asked_at);

alter table public.fixed_offers enable row level security;
alter table public.fixed_offer_members enable row level security;
alter table public.fixed_offer_asks enable row level security;
revoke all on public.fixed_offers, public.fixed_offer_members, public.fixed_offer_asks from public, anon, authenticated;
grant all on public.fixed_offers, public.fixed_offer_members, public.fixed_offer_asks to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The pieces: the limits (FIXED_OFFER_LIMITS in src/lib/fixedOffers.ts), how many a listing can offer, whether it can
--    have one now (and why not, in words), who it would go to, where an offer's up to, and when it ends in words
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.fixed_offer_limits() returns jsonb
language sql immutable as $$
  select '{"within_days": 45, "days": [1, 3, 7], "quantity_max": 1000, "price_max": 10000000}'::jsonb
$$;

-- one, or what's left of a Buy Now listing that closed with some unsold
create or replace function public.fixed_offer_left(l public.lots) returns int
language sql stable as $$
  select case when l.method = 'buynow' then greatest(coalesce(l.quantity, 1) - coalesce(l.quantity_sold, 0), 0) else 1 end
$$;

-- an offer's state as it is now: open only until it ends
create or replace function public.fixed_offer_status(o public.fixed_offers) returns text
language sql stable as $$
  select case when o.status = 'open' and o.ends_at <= now() then 'ended' else o.status end
$$;

-- when it ends, on the listing's own clock, as closesLine() says a close: "Fri 18th Dec, 7:00pm Brisbane time"
-- (onClock() in src/lib/listingPlans.ts)
create or replace function public.fixed_offer_when(p_at timestamptz, p_state text) returns text
language sql stable set search_path = public as $$
  select to_char(p_at at time zone state_tz(p_state), 'Dy FMDDth Mon, FMHH12:MIam') || ' ' || state_zone_name(p_state) || ' time'
$$;

-- why a listing can't have its Fixed Price Offer now (null: it can). The marketplace's own auctions and Buy Now listings,
-- within 45 days of closing without selling (or with some of a Buy Now listing's left), once a listing, never once it's
-- been listed again, and never from a suspended account.
create or replace function public.fixed_offer_problem(l public.lots) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if l.id is null or not platform_mode() or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null then
    return 'that listing can''t have a Fixed Price Offer';
  end if;
  if exists (select 1 from fixed_offers where lot_id = l.id) then
    return 'you''ve sent this listing''s Fixed Price Offer: there''s one a listing';
  end if;
  if l.method not in ('auction', 'buynow') then
    return 'a Fixed Price Offer is for an auction or a Buy Now listing: an asking-price listing is renewed instead';
  end if;
  if l.status = 'referred' then
    return 'decide on the highest bid first: a Fixed Price Offer can go once it''s closed without a sale';
  end if;
  if l.status = 'offers' then
    return 'offers are open on it until ' || fixed_offer_when(l.decision_by, l.state) || ': a Fixed Price Offer can go once they close';
  end if;
  if l.status = 'cancelled' then return 'it was taken down'; end if;
  if l.status = 'sold' and l.method <> 'buynow' then return 'it''s sold'; end if;
  if l.status not in ('passed', 'sold') or coalesce(l.ends_at, now()) > now() then
    return 'you can send one once the listing closes without selling';
  end if;
  if fixed_offer_left(l) < 1 then return 'they''ve all sold'; end if;
  if l.ends_at + make_interval(days => (fixed_offer_limits()->>'within_days')::int) <= now() then
    return 'it closed more than 45 days ago: list it again instead';
  end if;
  if exists (select 1 from lots x where x.relisted_from = l.id and x.status <> 'cancelled') then
    return 'you''ve listed it again';
  end if;
  if coalesce((select suspended from profiles where id = l.seller_id), false) then
    return 'your account is suspended';
  end if;
  return null;
end $$;

-- who it would go to: its bidders (each by the made-up name bid history shows them by, with the highest bid they placed,
-- and whether it was the highest) and the members watching it who didn't bid. Never its seller or their business's team,
-- nor an account that's suspended or deleted.
create or replace function public.fixed_offer_audience(p_lot bigint)
returns table (user_id uuid, role text, mask text, top numeric, highest boolean)
language sql stable security definer set search_path = public as $$
  with l as (select id, seller_id, leader_id from lots where id = p_lot),
  b as (select bd.bidder_id u, max(bd.amount) top from bids bd where bd.lot_id = p_lot group by bd.bidder_id),
  w as (select wl.user_id u from watchlist wl where wl.lot_id = p_lot and not exists (select 1 from b where b.u = wl.user_id)),
  everyone as (select b.u, 'bidder'::text r, b.top from b union all select w.u, 'watcher'::text, null::numeric from w)
  select e.u, e.r, case when e.r = 'bidder' then bidder_mask(e.u, p_lot) end, e.top, e.r = 'bidder' and e.u = l.leader_id
    from everyone e join profiles pr on pr.id = e.u cross join l
   where not pr.suspended and pr.deleted_at is null and e.u is distinct from l.seller_id
     and not exists (select 1 from stores s join store_team t on t.store_id = s.id
                      where s.owner_id = l.seller_id and t.user_id = e.u and t.status = 'active')
$$;

-- an offer as its seller (and our team) see it: how it's going, never who it went to
create or replace function public.fixed_offer_doc(o public.fixed_offers) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'price', o.price, 'quantity', o.quantity, 'sold', o.sold, 'days', o.days,
    'sent_to', o.sent_to, 'sent_at', o.sent_at, 'ends_at', o.ends_at, 'status', fixed_offer_status(o), 'closed_at', o.closed_at,
    'accepted', (select count(*) from fixed_offer_members m where m.offer_id = o.id and m.status = 'accepted'),
    'declined', (select count(*) from fixed_offer_members m where m.offer_id = o.id and m.status = 'declined'))
$$;

-- the offer in words, as the email and the notification say it. A business is named by its legal name and ABN, as a
-- message sent for a business is (store_sender_line(), as its watchlist offers and automatic reply are); a private seller
-- by their member name.
create or replace function public.fixed_offer_text(l public.lots, p_price numeric, p_quantity int, p_ends timestamptz) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'title', 'A Fixed Price Offer on the ' || l.title,
    'body', coalesce(mn.name, 'The seller') || ' is offering you the ' || l.title || ' for $' || to_char(p_price, 'FM9,999,999,990')
      || case when l.method = 'buynow' then ' each (' || p_quantity || ' to sell)' else '' end
      || ', until ' || fixed_offer_when(p_ends, l.state) || '. '
      || case when l.method = 'buynow' and p_quantity > 1 then 'Each member who accepts chooses how many, while there are some left. '
              else 'The first member to accept it buys it. ' end
      || 'Accept or decline it on the listing. You pay the seller directly, with no buyer fees. '
      || 'You got it because you bid on this listing or watched it. '
      || case when l.seller_type = 'business' then store_sender_line(l.seller_id, coalesce(mn.name, 'the seller'))
              else 'Sent by Tyrebiter for the seller, ' || coalesce(mn.name, 'a private seller') || '.' end)
  from (select 1) x left join member_names mn on mn.user_id = l.seller_id
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The seller's side: what they can do (My listings has the short of it on every closed listing), sending one
--    (checked first with p_dry: what it would say, and to how many, changing nothing) and withdrawing it
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.fixed_offer_view(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; o fixed_offers%rowtype; v_problem text;
begin
  select * into l from lots where id = p_lot;
  if not found or (l.seller_id is distinct from auth.uid() and not is_admin()) then raise exception 'not_found'; end if;
  select * into o from fixed_offers where lot_id = p_lot;
  v_problem := fixed_offer_problem(l);
  return jsonb_build_object('lot', l.id, 'title', l.title, 'state', l.state, 'method', l.method,
    'can', v_problem is null, 'problem', v_problem,
    'until', l.ends_at + make_interval(days => (fixed_offer_limits()->>'within_days')::int),
    'left', fixed_offer_left(l),
    'prices', jsonb_build_object('highest_bid', case when l.bid_count > 0 then l.current_bid end, 'buy_now', l.buy_now_price, 'start', l.start_price),
    'bidders', case when o.id is null then (select coalesce(jsonb_agg(jsonb_build_object('key', a.mask, 'top', a.top, 'highest', a.highest)
                     order by a.top desc nulls last, a.mask), '[]'::jsonb) from fixed_offer_audience(p_lot) a where a.role = 'bidder') end,
    'watchers', case when o.id is null then (select count(*) from fixed_offer_audience(p_lot) a where a.role = 'watcher') end,
    'asks', (select count(*) from fixed_offer_asks a where a.lot_id = p_lot),
    'limits', fixed_offer_limits(),
    'offer', case when o.id is not null then fixed_offer_doc(o) end);
end $$;

-- the short of it, for each of the seller's closed listings (My listings): whether one can go, to how many, how many
-- asked, and the offer once it's sent
create or replace function public.fixed_offer_brief(l public.lots) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_problem text;
begin
  if l.id is null or (l.seller_id is distinct from auth.uid() and not is_admin()) or l.status not in ('passed', 'sold')
     or l.method not in ('auction', 'buynow') or coalesce(l.fees->>'pay_mode', '') <> 'direct' then
    return null;
  end if;
  v_problem := fixed_offer_problem(l);
  return jsonb_build_object('can', v_problem is null,
    'reach', case when v_problem is null then (select count(*) from fixed_offer_audience(l.id)) end,
    'asks', (select count(*) from fixed_offer_asks a where a.lot_id = l.id),
    'offer', (select fixed_offer_doc(o) from fixed_offers o where o.lot_id = l.id));
end $$;

create or replace function public.fixed_offer_send(p_lot bigint, p_price numeric, p_days int, p_quantity int default 1,
  p_bidders text[] default '{}', p_watchers boolean default true, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_problem text; v_left int; v_q int := coalesce(p_quantity, 1);
  v_n int; v_users uuid[]; v_ends timestamptz; v_words jsonb; v_id bigint;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  -- one at a time: the listing's lock, so two sends can't both find it hasn't had one
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from v_user then raise exception 'fixed_offer:we couldn''t find that listing in your account'; end if;
  v_problem := fixed_offer_problem(l);
  if v_problem is not null then raise exception 'fixed_offer:%', v_problem; end if;
  if p_price is null or p_price < 1 or p_price > 10000000 or p_price <> round(p_price) then
    raise exception 'fixed_offer:give your price in whole dollars, from $1';
  end if;
  if p_days is null or not (p_days = any (array[1, 3, 7])) then raise exception 'fixed_offer:choose 1, 3 or 7 days'; end if;
  v_left := fixed_offer_left(l);
  if l.method <> 'buynow' then
    v_q := 1;
  elsif v_q < 1 or v_q > v_left then
    raise exception 'fixed_offer:choose how many, from 1 to %', v_left;
  end if;
  select count(*) into v_n from fixed_offer_audience(p_lot) a
   where (a.role = 'bidder' and a.mask = any (coalesce(p_bidders, '{}'::text[]))) or (a.role = 'watcher' and coalesce(p_watchers, false));
  if v_n = 0 then raise exception 'fixed_offer:choose who to send it to'; end if;
  v_ends := date_trunc('minute', now()) + make_interval(days => p_days);
  v_words := fixed_offer_text(l, p_price, v_q, v_ends);
  if coalesce(p_dry, false) then
    return jsonb_build_object('ok', true, 'dry', true, 'to', v_n, 'title', v_words->>'title', 'body', v_words->>'body', 'ends_at', v_ends);
  end if;
  insert into fixed_offers (lot_id, seller_id, price, quantity, days, sent_to, ends_at)
    values (p_lot, v_user, p_price, v_q, p_days, v_n, v_ends) returning id into v_id;
  insert into fixed_offer_members (offer_id, user_id, role)
    select v_id, a.user_id, a.role from fixed_offer_audience(p_lot) a
     where (a.role = 'bidder' and a.mask = any (coalesce(p_bidders, '{}'::text[]))) or (a.role = 'watcher' and coalesce(p_watchers, false));
  select array_agg(user_id) into v_users from fixed_offer_members where offer_id = v_id;
  -- its alerts go no later than it ends
  perform queue_notice_many(v_users, 'fixed_offer', v_words->>'title', v_words->>'body', '/lot/' || p_lot, 'fixed-offer:' || v_id, v_ends);
  return fixed_offer_view(p_lot);
end $$;

create or replace function public.fixed_offer_withdraw(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o fixed_offers%rowtype;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select f.* into o from fixed_offers f join lots l on l.id = f.lot_id where f.lot_id = p_lot and l.seller_id = auth.uid() for update of f;
  if not found then raise exception 'fixed_offer:there''s no Fixed Price Offer on that listing'; end if;
  if fixed_offer_status(o) <> 'open' then raise exception 'fixed_offer:it isn''t open any more'; end if;
  update fixed_offers set status = 'withdrawn', closed_at = now(), told_at = now() where id = o.id;
  return fixed_offer_view(p_lot);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The member's side: the offer they were sent (or asking the seller for one), and answering it. Accepting is a
--    purchase, as Buy Now is: the gates and the guard, how many (a Buy Now listing's), how they'll get it, the sale.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.fixed_offer_mine(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('price', o.price, 'left', o.quantity - o.sold, 'quantity', o.quantity, 'buy_only', l.method = 'buynow',
      'ends_at', o.ends_at, 'status', fixed_offer_status(o), 'mine', m.status, 'bought', m.quantity, 'invoice_id', m.invoice_id,
      'state', l.state, 'seller', mn.name)
    from lots l join fixed_offers o on o.lot_id = l.id
    join fixed_offer_members m on m.offer_id = o.id and m.user_id = auth.uid()
    left join member_names mn on mn.user_id = l.seller_id
   where l.id = p_lot
$$;

-- whether the member can ask its seller for one: a listing they bid on or watched that closed without selling (or with
-- some of a Buy Now listing left), and whether they already have
create or replace function public.fixed_offer_ask_state(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('can', fixed_offer_problem(l) is null,
      'asked', exists (select 1 from fixed_offer_asks a where a.lot_id = l.id and a.user_id = auth.uid()))
    from lots l
   where l.id = p_lot and auth.uid() is not null and l.seller_id is distinct from auth.uid()
     and coalesce(l.fees->>'pay_mode', '') = 'direct' and l.method in ('auction', 'buynow')
     and (l.status = 'passed' or (l.status = 'sold' and l.method = 'buynow')) and fixed_offer_left(l) > 0
     and coalesce(l.ends_at, now()) <= now()
     and not exists (select 1 from fixed_offers o join fixed_offer_members m on m.offer_id = o.id and m.user_id = auth.uid() where o.lot_id = l.id)
     and (exists (select 1 from bids b where b.lot_id = l.id and b.bidder_id = auth.uid())
          or exists (select 1 from watchlist w where w.lot_id = l.id and w.user_id = auth.uid()))
$$;

create or replace function public.fixed_offer_ask(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); s jsonb; l lots%rowtype;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  s := fixed_offer_ask_state(p_lot);
  if s is null then raise exception 'fixed_offer:you can ask once a listing you bid on or watched closes without selling'; end if;
  if (s->>'asked')::boolean then raise exception 'fixed_offer:you''ve asked the seller already'; end if;
  if not (s->>'can')::boolean then raise exception 'fixed_offer:it''s too late to ask: the seller has sent its Fixed Price Offer or listed it again, or it closed more than 45 days ago'; end if;
  select * into l from lots where id = p_lot;
  insert into fixed_offer_asks (lot_id, user_id) values (p_lot, v_user) on conflict do nothing;
  -- the seller hears once a day for a listing, however many ask, and never who
  perform queue_seller_notice(p_lot, 'A member asked about your ' || l.title,
    'Someone who bid on it or watched it would like you to send them a Fixed Price Offer, or to list it again. You can do either from My listings until '
    || to_char((l.ends_at + make_interval(days => (fixed_offer_limits()->>'within_days')::int)) at time zone state_tz(l.state), 'FMDay FMDD FMMonth') || '.',
    '/sell/dashboard?tab=' || case when l.status = 'sold' then 'sold' else 'unsold' end,
    'fixed-ask:' || p_lot || ':' || to_char(now() at time zone 'Australia/Brisbane', 'YYYYMMDD'));
  return jsonb_build_object('can', true, 'asked', true);
end $$;

create or replace function public.fixed_offer_answer(p_lot bigint, p_accept boolean, p_quantity int default 1,
  p_delivery text default null, p_ship_to jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; o fixed_offers%rowtype; m fixed_offer_members%rowtype;
  v_q int := coalesce(p_quantity, 1); v_left int; v_total numeric; v_pick jsonb; v_choice jsonb; v_to jsonb; v_inv uuid;
  v_d jsonb; v_ship numeric; v_out boolean;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  select * into o from fixed_offers where lot_id = p_lot for update;
  if o.id is null then raise exception 'fixed_offer:there''s no Fixed Price Offer on that listing'; end if;
  select * into m from fixed_offer_members where offer_id = o.id and user_id = v_user for update;
  if m.offer_id is null then raise exception 'fixed_offer:that offer wasn''t sent to you'; end if;
  if m.status <> 'sent' then raise exception 'fixed_offer:you''ve answered this offer already'; end if;
  if o.status = 'withdrawn' then raise exception 'fixed_offer:the seller has withdrawn this offer'; end if;
  if o.status = 'sold' then raise exception 'fixed_offer:it''s sold: someone else accepted it first'; end if;
  if fixed_offer_status(o) <> 'open' then raise exception 'fixed_offer:this offer has ended'; end if;
  if not coalesce(p_accept, false) then
    update fixed_offer_members set status = 'declined', answered_at = now() where offer_id = o.id and user_id = v_user;
    return fixed_offer_mine(p_lot);
  end if;
  perform bid_gate(v_user);
  perform bid_guard(p_lot, v_user);
  v_left := o.quantity - o.sold;
  if l.method <> 'buynow' then
    if v_q <> 1 then raise exception 'buy_now_quantity:there''s only one of these'; end if;
  elsif v_q < 1 or v_q > 1000 then
    raise exception 'buy_now_quantity:choose how many, from 1 to %', v_left;
  elsif v_q > v_left then
    raise exception 'buy_now_left:%', case when v_left = 1 then 'there''s only 1 left' else 'there are only ' || v_left || ' left' end;
  end if;
  if p_delivery is not null then
    v_pick := delivery_choose(v_user, l, p_delivery, v_q, p_ship_to);
    v_choice := v_pick->'choice'; v_to := v_pick->'ship_to';
  end if;
  v_total := o.price * v_q;
  perform deposit_check(v_user, p_lot, v_total);
  v_out := o.sold + v_q >= o.quantity;
  update fixed_offers set sold = sold + v_q, status = case when v_out then 'sold' else status end,
      closed_at = case when v_out then now() else closed_at end, told_at = case when v_out then now() else told_at end
   where id = o.id;
  -- the listing: sold (a Buy Now listing's count goes up, and it's sold once any of it has). The notices are this
  -- function's own, so the status notices are marked done.
  if l.method = 'buynow' then
    update lots set quantity_sold = quantity_sold + v_q, status = 'sold',
        sold_price = case when l.status = 'sold' then sold_price else o.price end,
        sold_via = case when l.status = 'sold' then sold_via else 'fixed_offer' end,
        winner_id = case when l.status = 'sold' then winner_id else v_user end,
        notified_status = 'sold', updated_at = now()
     where id = p_lot;
  else
    update lots set status = 'sold', winner_id = v_user, sold_price = o.price, sold_via = 'fixed_offer', notified_status = 'sold', updated_at = now()
     where id = p_lot;
  end if;
  v_inv := create_invoice(p_lot, v_user, v_total, 'fixed_offer', v_q);
  if v_choice is not null then perform invoice_delivery_set(v_inv, v_choice, v_to); end if;
  update fixed_offer_members set status = 'accepted', answered_at = now(), quantity = v_q, invoice_id = v_inv
   where offer_id = o.id and user_id = v_user;
  insert into watchlist (user_id, lot_id) values (v_user, p_lot) on conflict do nothing;
  select delivery, shipping into v_d, v_ship from invoices where id = v_inv;
  -- soldByOfferLine() in src/lib/fixedOffers.ts; the email (only) carries the buyer's name, mobile and email (migration 64)
  perform queue_notice(l.seller_id, 'seller', 'Sold by Fixed Price Offer: ' || case when v_q > 1 then sale_what(l.title, v_q) else 'your ' || l.title end
      || ' for $' || to_char(v_total, 'FM9,999,999,990'),
    'Congratulations. ' || sale_seller_text(v_total, v_d, v_ship)
      || case when l.method <> 'buynow' then ''
              when v_out then ' That was the last of your offer.'
              when v_left - v_q = 1 then ' Your offer has 1 left.'
              else ' Your offer has ' || (v_left - v_q) || ' left.' end,
    '/sell/dashboard?tab=sold', 'seller-sold:' || v_inv, sale_contact_meta(v_user, 'buyer'));
  return jsonb_build_object('invoice_id', v_inv) || coalesce(fixed_offer_mine(p_lot), '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. While one is open, the listing stays as the members it went to have it: it isn't listed again, and its questions
--    aren't answered (Trade Me's rules)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.fixed_offer_no_relist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.relisted_from is not null and exists (select 1 from fixed_offers o where o.lot_id = new.relisted_from and fixed_offer_status(o) = 'open') then
    raise exception 'fixed_offer_open:its Fixed Price Offer is still open: withdraw it first, or list it again once it ends';
  end if;
  return new;
end $$;
drop trigger if exists aa_lots_fixed_offer on public.lots;
create trigger aa_lots_fixed_offer before insert or update of relisted_from on public.lots
  for each row when (new.relisted_from is not null) execute function public.fixed_offer_no_relist();

create or replace function public.fixed_offer_no_answer() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.answer is distinct from old.answer and exists (select 1 from fixed_offers o where o.lot_id = new.lot_id and fixed_offer_status(o) = 'open') then
    raise exception 'fixed_offer_open:you can''t answer questions while its Fixed Price Offer is open, as the members it went to have the listing as it was';
  end if;
  return new;
end $$;
drop trigger if exists ab_lot_questions_fixed_offer on public.lot_questions;
create trigger ab_lot_questions_fixed_offer before update of answer on public.lot_questions
  for each row execute function public.fixed_offer_no_answer();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The clock: an offer that has run its time ends, and its seller hears (every minute); who an offer went to goes 90
--    days after it closes, and the members who asked for one 90 days after they asked (each night)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.fixed_offers_sweep(p_limit int default 200) returns int
language plpgsql security definer set search_path = public as $$
declare o record; n int := 0;
begin
  for o in select f.*, l.title from fixed_offers f join lots l on l.id = f.lot_id
            where f.status = 'open' and f.ends_at <= now() order by f.ends_at limit p_limit for update of f skip locked loop
    update fixed_offers set status = 'ended', closed_at = coalesce(closed_at, o.ends_at), told_at = now() where id = o.id;
    perform queue_seller_notice(o.lot_id, 'Your Fixed Price Offer has ended: ' || o.title,
      case when o.sold = 0 then 'Nobody accepted it. ' else o.sold || ' of ' || o.quantity || ' sold. ' end
      || 'You can list it again from My listings.',
      '/sell/dashboard?tab=' || case when o.sold > 0 then 'sold' else 'unsold' end, 'fixed-ended:' || o.id);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.fixed_offers_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_members int; v_asks int;
begin
  delete from fixed_offer_members x using fixed_offers o
   where o.id = x.offer_id and o.status <> 'open' and coalesce(o.closed_at, o.ends_at) < now() - interval '90 days';
  get diagnostics v_members = row_count;
  delete from fixed_offer_asks where asked_at < now() - interval '90 days';
  get diagnostics v_asks = row_count;
  return jsonb_build_object('members', v_members, 'asks', v_asks);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Words that change with it: the seller's "didn't sell" notice (MARKET_RELIST_LINE in src/lib/marketplace.ts), and the
--    seller's spreadsheet saying how each listing sold
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.relist_seller_text(p jsonb) returns text
language sql stable set search_path = public as $$
  select case
    when platform_mode() then 'Send the members who bid on it or watched it a Fixed Price Offer within 45 days, or list it again from your seller dashboard, free within 90 days of when it first went live, and change the reserve if you like.'
    when p is null then 'We''ll call you about offering it again at a later auction, with or without a lower reserve.'
    else case when p->>'sale_id' is not null
           then case when weekly_format() then 'We''re offering it again in our weekly auction opening ' else 'We''re offering it again in our live auction on ' end
             || to_char((p->>'starts_at')::timestamptz at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') || ' (Brisbane time). '
           else case when weekly_format() then 'We''re offering it again in a coming weekly auction, and we''ll tell you the date. '
                     else 'We''re offering it again at our next live auction, and we''ll tell you the date. ' end end
      || 'Your consultant will call you to agree the reserve (you can lower it). Don''t want it offered again? Tell us from your seller dashboard before it''s listed: there''s no fee.'
  end
$$;

create or replace function public.my_listings_report() returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object(
    'name', 'tyrebiter-my-listings.csv',
    'head', jsonb_build_array('Listing', 'Title', 'Status', 'Bids', 'Highest bid', 'Sold for', 'How it sold', 'Closes', 'Time zone', 'Views',
                              'Listing fees', 'Refunded', 'Success fee'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        l.id::text, l.title,
        case l.status when 'draft' then 'Draft' when 'scheduled' then 'Scheduled' when 'live' then 'Live' when 'referred' then 'Waiting on your decision'
          when 'offers' then 'Taking offers' when 'sold' then 'Sold' when 'passed' then 'Didn''t sell'
          else case when l.withdrawn_at is not null then 'Taken down' else 'Cancelled' end end,
        l.bid_count::text, case when l.bid_count > 0 then trim_scale(l.current_bid)::text end, trim_scale(l.sold_price)::text,
        case l.sold_via when 'auction' then 'Auction' when 'buy_now' then 'Buy Now' when 'offer' then 'Offer' when 'referral' then 'You accepted the highest bid'
          when 'after_auction' then 'After the auction' when 'fixed_offer' then 'Fixed Price Offer' end,
        to_char(l.ends_at at time zone state_tz(l.state), 'YYYY-MM-DD HH24:MI'), split_part(state_tz(l.state), '/', 2), l.views::text,
        (select trim_scale(sum(f.amount))::text from listing_fees f where f.lot_id = l.id and f.kind = 'fee'),
        (select trim_scale(sum(f.amount))::text from listing_fees f where f.lot_id = l.id and f.kind = 'fee' and f.status = 'refunded'),
        (select trim_scale(-sum(e.amount))::text from balance_entries e
          where e.lot_id = l.id and e.user_id = v_uid and (e.kind = 'success_fee' or (e.kind = 'refund' and e.invoice_id is not null))))
        order by l.created_at desc, l.id desc)
      from lots l where l.seller_id = v_uid), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.fixed_offer_limits() from public, anon;
grant execute on function public.fixed_offer_limits() to authenticated, service_role;
revoke all on function public.fixed_offer_left(public.lots) from public, anon, authenticated;
revoke all on function public.fixed_offer_status(public.fixed_offers) from public, anon, authenticated;
revoke all on function public.fixed_offer_when(timestamptz, text) from public, anon, authenticated;
revoke all on function public.fixed_offer_problem(public.lots) from public, anon, authenticated;
revoke all on function public.fixed_offer_audience(bigint) from public, anon, authenticated;
revoke all on function public.fixed_offer_doc(public.fixed_offers) from public, anon, authenticated;
revoke all on function public.fixed_offer_text(public.lots, numeric, int, timestamptz) from public, anon, authenticated;
revoke all on function public.fixed_offer_no_relist() from public, anon, authenticated;
revoke all on function public.fixed_offer_no_answer() from public, anon, authenticated;
revoke all on function public.fixed_offers_sweep(int) from public, anon, authenticated;
revoke all on function public.fixed_offers_prune() from public, anon, authenticated;
grant execute on function public.fixed_offer_left(public.lots), public.fixed_offer_status(public.fixed_offers), public.fixed_offer_when(timestamptz, text),
  public.fixed_offer_problem(public.lots), public.fixed_offer_audience(bigint), public.fixed_offer_doc(public.fixed_offers),
  public.fixed_offer_text(public.lots, numeric, int, timestamptz), public.fixed_offers_sweep(int), public.fixed_offers_prune() to service_role;
revoke all on function public.fixed_offer_view(bigint) from public, anon;
revoke all on function public.fixed_offer_brief(public.lots) from public, anon;
revoke all on function public.fixed_offer_send(bigint, numeric, int, int, text[], boolean, boolean) from public, anon;
revoke all on function public.fixed_offer_withdraw(bigint) from public, anon;
revoke all on function public.fixed_offer_mine(bigint) from public, anon;
revoke all on function public.fixed_offer_ask_state(bigint) from public, anon;
revoke all on function public.fixed_offer_ask(bigint) from public, anon;
revoke all on function public.fixed_offer_answer(bigint, boolean, int, text, jsonb) from public, anon;
grant execute on function public.fixed_offer_view(bigint), public.fixed_offer_brief(public.lots),
  public.fixed_offer_send(bigint, numeric, int, int, text[], boolean, boolean), public.fixed_offer_withdraw(bigint),
  public.fixed_offer_mine(bigint), public.fixed_offer_ask_state(bigint), public.fixed_offer_ask(bigint),
  public.fixed_offer_answer(bigint, boolean, int, text, jsonb) to authenticated, service_role;

-- The terms (version 24 December 2026) say how a Fixed Price Offer works: members accept them again before they bid, and
-- sellers before they list.
update public.settings set value = value || '{"buyer_version": "2026-12-24", "seller_version": "2026-12-24"}' where key = 'terms';
