-- =====================================================================================================================
-- Make an offer, with counter-offers, the Trade Me way (migration 150; register section 100; build 2 of the comparison,
-- docs/ecosystem-plan.md, stage 6)
--
-- Rory (27 December 2026 in Auckland, "Okay next please" after build 1): Trade Me's Make an Offer. A private seller lets
-- buyers offer less than the price on a listing that's still open: an auction until bidding meets its reserve, a Buy Now
-- only listing (one or several the same), or an asking price. Free for both. The offer is between the two of them: it runs
-- 24 hours (or until the listing closes, if that's sooner), a buyer makes up to seven on a listing, one at a time, and says
-- how they'd get it as they offer. The seller accepts it, declines it or sends one counter-offer back, which the buyer
-- accepts, declines or answers with another offer. Accepting is a sale: an ordinary marketplace sale (create_invoice(),
-- sold_via 'offer'), so the buyer pays the seller directly, a car part's success fee is taken as for any sale, and
-- feedback, cancelling, sales that fall through and dispute reports work as they do for Buy Now.
--
-- Two things differ from Trade Me on purpose. An offer can be taken back until it's answered, and so can a counter-offer:
-- in Australian law an offer can be withdrawn any time before it's accepted unless something was given to keep it open
-- (Goldsbrough, Mort & Co Ltd v Quinn (1910) 10 CLR 674), and bids here have always worked that way. And an offer closes by
-- itself when the listing under it changes (a key fact, which its watchers are told of already), so nobody's held to an
-- offer on something else.
--
-- What it sold for stays between them: a listing sold by an offer has no sold_price (anyone can read a listing), only its
-- invoice has. Our figures use it in averages of five or more (lot_sold_for()).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Whether a listing takes offers: its seller's choice, a private seller's only (Trade Me's: "casual sellers", never a
--    business). Any listing with bids or none can have it turned on or off (price_offers_switch()).
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists takes_offers boolean not null default false;

create or replace function public.lot_offers_rules() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.takes_offers and (new.seller_type is distinct from 'private' or new.method not in ('auction', 'classified', 'buynow') or not platform_mode()) then
    new.takes_offers := false;
  end if;
  return new;
end $$;
-- after lot_a_seller_type, which says who's selling
drop trigger if exists lot_b_offers on public.lots;
create trigger lot_b_offers before insert or update of takes_offers, seller_type, seller_id, gst_status, disclosures, method on public.lots
  for each row execute function public.lot_offers_rules();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The offers. Server only: read and written through the functions below, as the buyer, the seller or our team.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.price_offers (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  -- which of the buyer's offers on this listing it is (up to 7)
  n int not null check (n between 1 and 7),
  -- what they'd pay, whole dollars (each, from a Buy Now only listing), and how many
  amount numeric(12, 2) not null check (amount >= 1 and amount <= 10000000 and amount = round(amount)),
  quantity int not null default 1 check (quantity between 1 and 1000),
  -- how they'd get it, as it was offered them (delivery_choose()), and where it would go: only while it can still be a sale
  delivery jsonb not null,
  ship_to jsonb,
  sent_at timestamptz not null default now(),
  ends_at timestamptz not null,
  -- open (with the seller), countered (with the buyer), accepted (sold), declined, withdrawn (taken back), ended (ran its
  -- time) or closed (by itself: why). A declined or withdrawn one with a counter-offer is the counter-offer's.
  status text not null default 'open' check (status in ('open', 'countered', 'accepted', 'declined', 'withdrawn', 'ended', 'closed')),
  why text check (why in ('sold', 'bought', 'listing', 'off', 'seller', 'reserve', 'bid', 'price', 'quantity', 'changed', 'account')),
  -- the seller's one counter-offer to it
  counter numeric(12, 2) check (counter >= 1 and counter <= 10000000 and counter = round(counter)),
  countered_at timestamptz,
  counter_ends_at timestamptz,
  decided_at timestamptz,
  invoice_id uuid references public.invoices(id) on delete set null,
  constraint price_offers_counter check ((counter is null) = (countered_at is null) and (counter is null) = (counter_ends_at is null)
    and (status <> 'countered' or counter is not null) and (status <> 'open' or counter is null)),
  constraint price_offers_closed check ((status = 'closed') = (why is not null))
);
-- one at a time from a buyer on a listing
create unique index if not exists price_offers_one_open on public.price_offers (lot_id, buyer_id) where status in ('open', 'countered');
create unique index if not exists price_offers_n on public.price_offers (lot_id, buyer_id, n);
create index if not exists price_offers_due on public.price_offers ((coalesce(counter_ends_at, ends_at))) where status in ('open', 'countered');
create index if not exists price_offers_buyer on public.price_offers (buyer_id);
create index if not exists price_offers_seller on public.price_offers (seller_id);

alter table public.price_offers enable row level security;
revoke all on public.price_offers from public, anon, authenticated;
grant all on public.price_offers to service_role;

-- once it's no longer an offer: when, and its address goes (a sale's is on the purchase)
create or replace function public.price_offers_tidy() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status not in ('open', 'countered') then
    new.decided_at := coalesce(new.decided_at, now());
    new.ship_to := null;
  end if;
  return new;
end $$;
drop trigger if exists price_offers_tidy on public.price_offers;
create trigger price_offers_tidy before update of status on public.price_offers
  for each row execute function public.price_offers_tidy();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The pieces: the limits (OFFER_LIMITS in src/lib/makeOffer.ts), what an offer has to be between, whether a listing can
--    take one now (and why not, in words), and where an offer's up to
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.price_offer_limits() returns jsonb
language sql immutable as $$
  select '{"hours": 24, "most": 7, "price_max": 10000000, "keep_days": 90}'::jsonb
$$;

-- the most an offer (or a counter-offer) can be: the asking price, or under the Buy Now price while it can be bought at it,
-- as Trade Me's is (null: any amount)
create or replace function public.price_offer_max(l public.lots) returns numeric
language sql immutable as $$
  select case when l.method = 'classified' then l.asking_price
              when l.method = 'buynow' then l.buy_now_price - 1
              when l.buy_now_price is not null and coalesce(l.current_bid, 0) < l.buy_now_price then l.buy_now_price - 1 end
$$;

-- and the least: a dollar more than the bidding, or a dollar
create or replace function public.price_offer_min(l public.lots) returns numeric
language sql immutable as $$
  select case when l.method = 'auction' and coalesce(l.bid_count, 0) > 0 then l.current_bid + 1 else 1 end
$$;

-- an offer as it is now: with the seller or the buyer only until its time's up
create or replace function public.price_offer_status(o public.price_offers) returns text
language sql stable as $$
  select case when (o.status = 'open' and o.ends_at <= now()) or (o.status = 'countered' and o.counter_ends_at <= now()) then 'ended' else o.status end
$$;

-- why a listing can't take an offer now (null: it can)
create or replace function public.price_offer_problem(l public.lots) returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if l.id is null or l.seller_id is null or not platform_mode() or coalesce(l.fees->>'pay_mode', '') <> 'direct'
     or l.seller_type is distinct from 'private' or l.method not in ('auction', 'classified', 'buynow')
     or coalesce((select suspended from profiles where id = l.seller_id), false) then
    return 'that listing doesn''t take offers';
  end if;
  if l.status <> 'live' or l.live_state is not null or l.ends_at is null or l.ends_at <= now() or (l.starts_at is not null and l.starts_at > now()) then
    return 'it isn''t listed now';
  end if;
  if not l.takes_offers then return 'the seller isn''t taking offers on it'; end if;
  if l.method = 'auction' and l.has_reserve and l.reserve_met then return 'bidding has met the reserve, so it isn''t taking offers any more'; end if;
  if l.method = 'buynow' and l.quantity - l.quantity_sold < 1 then return 'they''ve all sold'; end if;
  if price_offer_max(l) < price_offer_min(l) then return 'there''s no room for an offer under its price'; end if;
  return null;
end $$;

-- money and names as the notices say them
create or replace function public.price_offer_money(p_amount numeric, p_quantity int) returns text
language sql immutable as $$
  select case when p_quantity > 1 then '$' || to_char(p_amount * p_quantity, 'FM999,999,990') || ' for ' || p_quantity || ' ($' || to_char(p_amount, 'FM999,999,990') || ' each)'
              else '$' || to_char(p_amount, 'FM999,999,990') end
$$;
create or replace function public.price_offer_name(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select name from member_names where user_id = p_user), 'A member')
$$;

-- how the buyer would get it, as the seller's notice says it (offerDeliveryLine() in src/lib/makeOffer.ts)
create or replace function public.price_offer_delivery(p jsonb) returns text
language sql immutable as $$
  select case p->>'kind'
    when 'free' then 'They''d have it sent, with your free shipping.'
    when 'ship' then 'They''d have it sent: ' || (p->>'label') || case when coalesce((p->>'shipping')::numeric, 0) > 0 then ', ' || billing_money((p->>'shipping')::numeric) || ' on top.' else ', free.' end
    when 'combine' then 'They''d have it sent with their other purchase from you' || case when coalesce((p->>'shipping')::numeric, 0) > 0 then ', ' || billing_money((p->>'shipping')::numeric) || ' on top.' else '.' end
    when 'later' then 'They''d like it sent, with the shipping cost arranged after the sale.'
    else 'They''d pick it up.' end
$$;

-- an offer as its buyer sees it, and as its seller does (who it's from, by their member name and feedback)
create or replace function public.price_offer_doc(o public.price_offers) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'n', o.n, 'amount', o.amount, 'quantity', o.quantity, 'delivery', o.delivery - 'shipping',
    'shipping', (o.delivery->>'shipping')::numeric, 'sent_at', o.sent_at, 'ends_at', o.ends_at, 'status', price_offer_status(o), 'why', o.why,
    'counter', o.counter, 'counter_ends_at', o.counter_ends_at, 'decided_at', o.decided_at)
$$;
create or replace function public.price_offer_seller_doc(o public.price_offers) returns jsonb
language sql stable security definer set search_path = public as $$
  select price_offer_doc(o) || jsonb_build_object('from', (select name from member_names where user_id = o.buyer_id), 'feedback', feedback_summary(o.buyer_id))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The buyer's side: whether they can make one now, their latest, making one, taking it back, and answering a counter-offer
-- ---------------------------------------------------------------------------------------------------------------------
-- null for the seller, for anyone logged out, and for a listing that isn't taking offers and never had one of theirs
create or replace function public.price_offer_mine(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; o price_offers%rowtype; v_used int; v_problem text; v_most int := (price_offer_limits()->>'most')::int; v_live boolean;
begin
  if v_user is null then return null; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is not distinct from v_user then return null; end if;
  select * into o from price_offers where lot_id = p_lot and buyer_id = v_user order by n desc limit 1;
  v_problem := price_offer_problem(l);
  if o.id is null and v_problem is not null then return null; end if;
  select count(*) into v_used from price_offers where lot_id = p_lot and buyer_id = v_user;
  v_live := o.id is not null and price_offer_status(o) = 'open';
  return jsonb_build_object('can', v_problem is null and v_used < v_most and not v_live, 'problem', v_problem,
    'min', price_offer_min(l), 'max', price_offer_max(l), 'stock', case when l.method = 'buynow' then l.quantity - l.quantity_sold else 1 end,
    'used', v_used, 'left', greatest(v_most - v_used, 0),
    'offer', case when o.id is not null then price_offer_doc(o) || jsonb_build_object('invoice_id',
      (select i.id from invoices i where i.id = o.invoice_id and i.buyer_id = v_user)) end);
end $$;

-- the member's offers still going, for their watchlist: with the seller, or a counter-offer to answer
create or replace function public.price_offers_waiting() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(price_offer_doc(o) || jsonb_build_object('lot_id', o.lot_id) order by coalesce(o.counter_ends_at, o.ends_at), o.id), '[]'::jsonb)
    from price_offers o where o.buyer_id = auth.uid() and o.status in ('open', 'countered') and price_offer_status(o) <> 'ended'
$$;

create or replace function public.price_offer_make(p_lot bigint, p_amount numeric, p_quantity int default 1, p_delivery text default null, p_ship_to jsonb default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; o price_offers%rowtype; v_problem text; v_max numeric; v_q int := coalesce(p_quantity, 1);
  v_left int; v_used int; v_pick jsonb; v_id bigint; v_ends timestamptz; v_after numeric; v_name text; v_f jsonb;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from lots where id = p_lot and seller_id = v_user) then raise exception 'price_offer:this is your listing, so you can''t make an offer on it'; end if;
  perform bid_gate(v_user);
  perform bid_guard(p_lot, v_user);
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'price_offer:that listing doesn''t take offers'; end if;
  v_problem := price_offer_problem(l);
  if v_problem is not null then raise exception 'price_offer:%', v_problem; end if;
  -- one at a time: a counter-offer they haven't answered is answered by this one
  select * into o from price_offers where lot_id = p_lot and buyer_id = v_user and status in ('open', 'countered') for update;
  if o.id is not null then
    if price_offer_status(o) = 'open' then raise exception 'price_offer:the seller has your offer already. Take it back first if you''d like to change it'; end if;
    if price_offer_status(o) = 'countered' then v_after := o.counter; end if;
  end if;
  select count(*) into v_used from price_offers where lot_id = p_lot and buyer_id = v_user;
  if v_used >= (price_offer_limits()->>'most')::int then
    raise exception 'price_offer:you''ve made % offers on this listing, which is the most', v_used;
  end if;
  if p_amount is null or p_amount < 1 or p_amount <> round(p_amount) or p_amount > (price_offer_limits()->>'price_max')::numeric then
    raise exception 'price_offer:offer an amount in whole dollars';
  end if;
  if p_amount < price_offer_min(l) then raise exception 'price_offer:bidding is at $%, so offer more than that', to_char(l.current_bid, 'FM999,999,990'); end if;
  v_max := price_offer_max(l);
  if p_amount > v_max then
    if l.method = 'classified' then raise exception 'price_offer:offer the asking price of $% or less', to_char(v_max, 'FM999,999,990'); end if;
    raise exception 'price_offer:offer less than the Buy Now price of $%, or buy it now', to_char(v_max + 1, 'FM999,999,990');
  end if;
  if l.method = 'buynow' then
    v_left := l.quantity - l.quantity_sold;
    if v_q < 1 or v_q > v_left then raise exception 'price_offer:choose how many, from 1 to %', v_left; end if;
  elsif v_q <> 1 then
    raise exception 'price_offer:there''s only one of these';
  end if;
  if p_delivery is null then raise exception 'price_offer:choose how you''d get it'; end if;
  v_pick := delivery_choose(v_user, l, p_delivery, v_q, p_ship_to);
  if o.id is not null then
    update price_offers set status = case when v_after is null then 'ended' else 'declined' end where id = o.id;
  end if;
  v_ends := least(date_trunc('minute', now()) + make_interval(hours => (price_offer_limits()->>'hours')::int), l.ends_at);
  insert into price_offers (lot_id, buyer_id, seller_id, n, amount, quantity, delivery, ship_to, ends_at)
  values (p_lot, v_user, l.seller_id, v_used + 1, p_amount, v_q, v_pick->'choice', v_pick->'ship_to', v_ends) returning id into v_id;
  -- it goes on their watchlist and stays there, as Trade Me's does
  insert into watchlist (user_id, lot_id) values (v_user, p_lot) on conflict do nothing;
  v_name := price_offer_name(v_user); v_f := feedback_summary(v_user);
  perform queue_notice(l.seller_id, 'seller', 'An offer of ' || price_offer_money(p_amount, v_q) || ' on your ' || l.title,
    v_name || ', ' || case when (v_f->>'total')::int = 0 then 'with no feedback yet' when v_f->>'percent' is null then 'with ' || (v_f->>'total') || ' feedback'
                           else (v_f->>'percent') || '% positive feedback (' || (v_f->>'total') || ')' end
      || ', offers you ' || price_offer_money(p_amount, v_q) || case when v_after is not null then ', after your counter-offer of $' || to_char(v_after, 'FM999,999,990') else '' end
      || '. ' || price_offer_delivery(v_pick->'choice') || ' Accept it, decline it or send a counter-offer from My listings by ' || fixed_offer_when(v_ends, l.state)
      || ': after that it runs out. If you accept it, it''s sold to them at that price.',
    '/sell/dashboard?tab=active', 'price-offer:' || v_id, '{}'::jsonb, v_ends);
  return price_offer_mine(p_lot);
end $$;

-- the buyer's answers: take their own offer back until the seller answers it; accept the seller's counter-offer, or decline it
create or replace function public.price_offer_reply(p_lot bigint, p_do text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; o price_offers%rowtype; v_now text; v_inv uuid;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  if coalesce(p_do, '') not in ('withdraw', 'accept', 'decline') then raise exception 'price_offer:that didn''t work. Try again'; end if;
  if p_do = 'accept' then
    perform bid_gate(v_user);
    perform bid_guard(p_lot, v_user);
  end if;
  select * into l from lots where id = p_lot for update;
  select * into o from price_offers where lot_id = p_lot and buyer_id = v_user order by n desc limit 1 for update;
  if o.id is null then raise exception 'price_offer:you haven''t made an offer on that listing'; end if;
  v_now := price_offer_status(o);
  if p_do = 'withdraw' then
    if v_now <> 'open' then raise exception 'price_offer:%', price_offer_gone(o, 'buyer'); end if;
    update price_offers set status = 'withdrawn' where id = o.id;
    perform queue_notice(o.seller_id, 'seller', 'An offer on your ' || l.title || ' has been taken back',
      price_offer_name(v_user) || ' took back their offer of ' || price_offer_money(o.amount, o.quantity) || '. There''s nothing you need to do.',
      '/sell/dashboard?tab=active', 'price-offer-back:' || o.id);
    return price_offer_mine(p_lot);
  end if;
  if v_now <> 'countered' then
    raise exception 'price_offer:%', case when v_now = 'open' then 'the seller hasn''t answered your offer yet' else price_offer_gone(o, 'buyer') end;
  end if;
  if p_do = 'decline' then
    update price_offers set status = 'declined' where id = o.id;
    perform queue_notice(o.seller_id, 'seller', 'Your counter-offer on your ' || l.title || ' wasn''t accepted',
      price_offer_name(v_user) || ' declined your counter-offer of ' || price_offer_money(o.counter, o.quantity) || '. They can still make another offer while it''s listed.',
      '/sell/dashboard?tab=active', 'price-offer-no:' || o.id);
    return price_offer_mine(p_lot);
  end if;
  v_inv := price_offer_sell(l, o, o.counter);
  return price_offer_mine(p_lot) || jsonb_build_object('invoice_id', v_inv);
end $$;

-- why an offer can't be answered now, in words, to its buyer or its seller
create or replace function public.price_offer_gone(o public.price_offers, p_role text) returns text
language sql stable set search_path = public as $$
  select case price_offer_status(o)
    when 'ended' then case when o.counter is null then 'that offer has run out' else 'that counter-offer has run out' end
    when 'accepted' then 'that offer has been accepted already'
    when 'declined' then case when o.counter is null then case p_role when 'buyer' then 'the seller has declined that offer' else 'you''ve declined that offer already' end
                              else case p_role when 'buyer' then 'you''ve declined that counter-offer already' else 'they''ve declined your counter-offer' end end
    when 'withdrawn' then case when o.counter is null then case p_role when 'buyer' then 'you''ve taken that offer back already' else 'they''ve taken that offer back' end
                               else case p_role when 'buyer' then 'the seller has taken that counter-offer back' else 'you''ve taken that counter-offer back already' end end
    when 'countered' then case p_role when 'buyer' then 'the seller has sent you a counter-offer: accept it or decline it' else 'you''ve sent a counter-offer: they can accept it, decline it or make another offer' end
    when 'closed' then 'that offer has closed'
    else 'that offer is still open' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The seller's side: taking offers or not, the offers on a listing, and answering one
-- ---------------------------------------------------------------------------------------------------------------------
-- null unless it's theirs (or our team asks) and it takes offers, could, or has had one
create or replace function public.price_offers_for(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_any boolean; v_can boolean;
begin
  select * into l from lots where id = p_lot;
  if not found or (l.seller_id is distinct from auth.uid() and not is_admin()) then return null; end if;
  v_any := exists (select 1 from price_offers where lot_id = p_lot);
  v_can := platform_mode() and l.seller_type = 'private' and l.method in ('auction', 'classified', 'buynow') and l.status in ('scheduled', 'live')
    and not (l.status = 'live' and (l.live_state is not null or coalesce(l.ends_at, now()) <= now()));
  if not v_any and not v_can then return null; end if;
  return jsonb_build_object('on', l.takes_offers, 'can', v_can, 'problem', case when l.takes_offers and l.status = 'live' then price_offer_problem(l) end,
    'max', price_offer_max(l),
    'open', (select coalesce(jsonb_agg(price_offer_seller_doc(o) order by (o.status = 'open') desc, coalesce(o.counter_ends_at, o.ends_at), o.id), '[]'::jsonb)
               from price_offers o where o.lot_id = p_lot and o.status in ('open', 'countered') and price_offer_status(o) <> 'ended'),
    'earlier', (select coalesce(jsonb_agg(price_offer_seller_doc(x) order by coalesce(x.decided_at, x.counter_ends_at, x.ends_at) desc, x.id desc), '[]'::jsonb)
                  from (select * from price_offers o where o.lot_id = p_lot and price_offer_status(o) not in ('open', 'countered')
                         order by coalesce(o.decided_at, o.counter_ends_at, o.ends_at) desc, o.id desc limit 20) x));
end $$;

create or replace function public.price_offers_switch(p_lot bigint, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from auth.uid() then raise exception 'price_offer:we couldn''t find that listing in your account'; end if;
  if coalesce(p_on, false) and l.seller_type is distinct from 'private' then raise exception 'price_offer:offers are for private sellers'' listings'; end if;
  if l.status not in ('draft', 'scheduled', 'live') then raise exception 'price_offer:it isn''t listed now'; end if;
  -- turning it off stops new ones: those already sent run their time
  update lots set takes_offers = coalesce(p_on, false), updated_at = now() where id = p_lot and takes_offers is distinct from coalesce(p_on, false);
  return price_offers_for(p_lot);
end $$;

create or replace function public.price_offer_answer(p_offer bigint, p_do text, p_amount numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); v_lot bigint; l lots%rowtype; o price_offers%rowtype; v_now text; v_inv uuid; v_max numeric; v_ends timestamptz; v_left int;
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  if coalesce(p_do, '') not in ('accept', 'decline', 'counter', 'take_back') then raise exception 'price_offer:that didn''t work. Try again'; end if;
  -- the listing first, then the offer, as everything else locks them
  select lot_id into v_lot from price_offers where id = p_offer and seller_id = v_user;
  if v_lot is null then raise exception 'price_offer:we couldn''t find that offer'; end if;
  select * into l from lots where id = v_lot for update;
  select * into o from price_offers where id = p_offer for update;
  if l.seller_id is distinct from v_user then raise exception 'price_offer:we couldn''t find that offer'; end if;
  v_now := price_offer_status(o);
  if p_do = 'take_back' then
    if v_now <> 'countered' then raise exception 'price_offer:%', price_offer_gone(o, 'seller'); end if;
    update price_offers set status = 'withdrawn' where id = o.id;
    perform queue_notice(o.buyer_id, 'account', 'The seller took back their counter-offer on the ' || l.title,
      'It was ' || price_offer_money(o.counter, o.quantity) || '. ' || price_offer_again(l, o.buyer_id), '/lot/' || v_lot, 'price-counter-back:' || o.id);
    return price_offers_for(v_lot);
  end if;
  if v_now <> 'open' then raise exception 'price_offer:%', price_offer_gone(o, 'seller'); end if;
  if p_do = 'decline' then
    update price_offers set status = 'declined' where id = o.id;
    perform queue_notice(o.buyer_id, 'account', 'Your offer on the ' || l.title || ' wasn''t accepted',
      'The seller declined your offer of ' || price_offer_money(o.amount, o.quantity) || '. ' || price_offer_again(l, o.buyer_id), '/lot/' || v_lot, 'price-offer-no:' || o.id);
    return price_offers_for(v_lot);
  end if;
  if p_do = 'counter' then
    if p_amount is null or p_amount < 1 or p_amount <> round(p_amount) or p_amount > (price_offer_limits()->>'price_max')::numeric then
      raise exception 'price_offer:give your counter-offer in whole dollars';
    end if;
    if p_amount <= o.amount then raise exception 'price_offer:a counter-offer is more than their offer of $%', to_char(o.amount, 'FM999,999,990'); end if;
    v_max := price_offer_max(l);
    if p_amount > v_max then
      if l.method = 'classified' then raise exception 'price_offer:a counter-offer is your asking price of $% or less', to_char(v_max, 'FM999,999,990'); end if;
      raise exception 'price_offer:a counter-offer is less than your Buy Now price of $%', to_char(v_max + 1, 'FM999,999,990');
    end if;
    if l.status <> 'live' or l.ends_at <= now() then raise exception 'price_offer:it isn''t listed now'; end if;
    v_ends := least(date_trunc('minute', now()) + make_interval(hours => (price_offer_limits()->>'hours')::int), l.ends_at);
    update price_offers set status = 'countered', counter = p_amount, countered_at = now(), counter_ends_at = v_ends where id = o.id;
    v_left := greatest((price_offer_limits()->>'most')::int - (select count(*) from price_offers where lot_id = v_lot and buyer_id = o.buyer_id), 0);
    perform queue_notice(o.buyer_id, 'account', 'A counter-offer on the ' || l.title || ': ' || price_offer_money(p_amount, o.quantity),
      'You offered ' || price_offer_money(o.amount, o.quantity) || ', and the seller would take ' || price_offer_money(p_amount, o.quantity) || '. Accept it, decline it'
        || case when v_left > 0 then ' or make another offer' else '' end || ' on the listing by ' || fixed_offer_when(v_ends, l.state)
        || ': after that it runs out. If you accept it, you''re buying it at that price.',
      '/lot/' || v_lot, 'price-counter:' || o.id, '{}'::jsonb, v_ends);
    return price_offers_for(v_lot);
  end if;
  v_inv := price_offer_sell(l, o, o.amount);
  return coalesce(price_offers_for(v_lot), '{}'::jsonb) || jsonb_build_object('invoice_id', v_inv);
end $$;

-- "You can make another offer while it's still listed (3 left).", or why not
create or replace function public.price_offer_again(l public.lots, p_buyer uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when price_offer_problem(l) is not null then 'It isn''t taking offers now.'
              when x.left <= 0 then 'You''ve made ' || (price_offer_limits()->>'most') || ' offers on it, which is the most.'
              else 'You can make another offer while it''s still listed (' || x.left || ' left).' end
    from (select (price_offer_limits()->>'most')::int - (select count(*) from price_offers where lot_id = l.id and buyer_id = p_buyer)::int as left) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The sale: the offer (or the counter-offer) is the price. The listing and the offer are locked by whoever calls it.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.price_offer_sell(l public.lots, o public.price_offers, p_price numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_total numeric := p_price * o.quantity; v_out boolean := true; v_left int; v_inv uuid; v_d jsonb; v_ship numeric; v_users uuid[];
begin
  if l.status <> 'live' or l.live_state is not null or l.ends_at <= now() then raise exception 'price_offer:it isn''t listed now'; end if;
  if exists (select 1 from profiles where id = o.buyer_id and (suspended or deleted_at is not null)) then raise exception 'price_offer:their account has been closed, so there''s no sale to make'; end if;
  if l.method = 'buynow' then
    v_left := l.quantity - l.quantity_sold;
    if o.quantity > v_left then raise exception 'price_offer:there aren''t that many left'; end if;
    v_out := o.quantity = v_left;
  end if;
  perform deposit_check(o.buyer_id, l.id, v_total);
  update price_offers set status = 'accepted' where id = o.id;
  -- what it sold for is on the invoice alone: a listing can be read by anyone. The notices are this function's own, so the
  -- status notices are marked done.
  if l.method = 'buynow' then
    update lots set quantity_sold = quantity_sold + o.quantity,
        status = case when v_out then 'sold' else status end, notified_status = case when v_out then 'sold' else notified_status end,
        winner_id = case when v_out then o.buyer_id else winner_id end, sold_via = case when v_out then 'offer' else sold_via end,
        ends_at = case when v_out then now() else ends_at end, updated_at = now()
     where id = l.id;
  else
    update lots set status = 'sold', winner_id = o.buyer_id, sold_price = null, sold_via = 'offer', ends_at = now(), notified_status = 'sold', updated_at = now()
     where id = l.id;
  end if;
  v_inv := create_invoice(l.id, o.buyer_id, v_total, 'offer', o.quantity);
  perform invoice_delivery_set(v_inv, o.delivery, o.ship_to);
  update price_offers set invoice_id = v_inv where id = o.id;
  insert into watchlist (user_id, lot_id) values (o.buyer_id, l.id) on conflict do nothing;
  select delivery, shipping into v_d, v_ship from invoices where id = v_inv;
  -- the seller, whichever of them accepted; the email (only) carries the buyer's name, mobile and email (migration 64)
  perform queue_notice(l.seller_id, 'seller', 'Sold: ' || case when o.quantity > 1 then sale_what(l.title, o.quantity) else 'your ' || l.title end
      || ' for $' || to_char(v_total, 'FM9,999,999,990'),
    case when o.counter is null then 'You accepted an offer. ' else 'Your counter-offer was accepted. ' end
      || case when sale_arranged(l) then sale_arrange_text(v_total, v_d, v_ship) else sale_seller_text(v_total, v_d, v_ship) end
      || case when l.method <> 'buynow' then '' when v_out then ' That was the last one, so the listing has closed.'
              when v_left - o.quantity = 1 then ' It''s still listed, with 1 left.'
              else ' It''s still listed, with ' || (v_left - o.quantity) || ' left.' end,
    '/sell/dashboard?tab=' || case when v_out then 'sold' else 'active' end, 'seller-sold:' || v_inv, sale_contact_meta(o.buyer_id, 'buyer'));
  -- everyone who bid on an auction that sold this way
  if l.method = 'auction' then
    select array_agg(bidder_id) into v_users from max_bids where lot_id = l.id and bidder_id is distinct from o.buyer_id;
    if v_users is not null then
      perform queue_notice_many(v_users, 'outbid', 'The ' || l.title || ' has sold',
        'The seller was taking offers and accepted one, so the auction has closed and your bid is no longer on it. Thanks for bidding.',
        '/auctions?cat=' || l.category, 'lost:' || l.id);
    end if;
  end if;
  return v_inv;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. An offer closes by itself, and its buyer hears why: the listing sold or came down, its seller became a business,
--    bidding met the reserve or passed the offer, its price dropped to the offer, there aren't that many left, or a key fact
--    changed. And when the buyer's or the seller's account is closed.
-- ---------------------------------------------------------------------------------------------------------------------
-- why, in words (OFFER_CLOSED in src/lib/makeOffer.ts)
create or replace function public.price_offer_closed_text(p_why text) returns text
language sql immutable as $$
  select case p_why
    when 'sold' then 'It''s sold.'
    when 'bought' then 'You''ve bought it.'
    when 'listing' then 'The listing has closed.'
    when 'off' then 'The listing isn''t taking offers any more.'
    when 'seller' then 'The seller sells as a business now, so the listing doesn''t take offers.'
    when 'reserve' then 'Bidding has met the reserve, so the listing isn''t taking offers any more. You can still bid on it.'
    when 'bid' then 'Bidding has reached it. Offer more, or bid on it.'
    when 'price' then 'The seller''s price has come down to it, or below. Have another look.'
    when 'quantity' then 'There aren''t that many left.'
    when 'changed' then 'The seller has changed the listing. See what''s different, and offer again if you still want it.'
    when 'account' then 'Their account has been closed.' end
$$;

create or replace function public.price_offer_close(o public.price_offers, p_why text, p_title text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update price_offers set status = 'closed', why = p_why where id = o.id;
  if p_why not in ('account', 'bought') and not exists (select 1 from lots where id = o.lot_id and status = 'sold' and winner_id = o.buyer_id) then
    perform queue_notice(o.buyer_id, 'account', case when o.status = 'countered' then 'The seller''s counter-offer on the ' else 'Your offer on the ' end || p_title || ' has closed',
      case when o.status = 'countered' then 'It was ' || price_offer_money(o.counter, o.quantity) else 'You offered ' || price_offer_money(o.amount, o.quantity) end
        || '. ' || price_offer_closed_text(p_why), '/lot/' || o.lot_id || case when p_why = 'changed' then '#changes' else '' end, 'price-offer-closed:' || o.id);
  end if;
end $$;

create or replace function public.price_offers_lot_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare o price_offers%rowtype; v_why text; v_price numeric; v_max numeric := price_offer_max(new);
begin
  for o in select * from price_offers where lot_id = new.id and status in ('open', 'countered') order by id for update loop
    if price_offer_status(o) = 'ended' then continue; end if;   -- the clock says so
    v_price := coalesce(o.counter, o.amount);
    v_why := case
      when new.status = 'sold' then 'sold'
      when new.status <> 'live' then 'listing'
      when new.seller_type is distinct from 'private' then 'seller'
      when new.method = 'auction' and new.has_reserve and new.reserve_met then 'reserve'
      when new.method = 'auction' and new.bid_count > 0 and v_price <= new.current_bid then 'bid'
      when v_price > v_max then 'price'
      when new.method = 'buynow' and new.quantity - new.quantity_sold < o.quantity then 'quantity'
      when new.corrected_at is distinct from old.corrected_at then 'changed' end;
    if v_why is not null then perform price_offer_close(o, v_why, new.title); end if;
  end loop;
  return null;
end $$;
drop trigger if exists zz_lots_price_offers on public.lots;
create trigger zz_lots_price_offers after update on public.lots
  for each row when (old.status = 'live' and (new.status is distinct from old.status or new.current_bid is distinct from old.current_bid
    or new.bid_count is distinct from old.bid_count or new.has_reserve is distinct from old.has_reserve or new.reserve_met is distinct from old.reserve_met
    or new.asking_price is distinct from old.asking_price or new.buy_now_price is distinct from old.buy_now_price or new.quantity is distinct from old.quantity
    or new.quantity_sold is distinct from old.quantity_sold or new.seller_type is distinct from old.seller_type or new.corrected_at is distinct from old.corrected_at))
  execute function public.price_offers_lot_changed();

-- a buyer who buys it another way (Buy Now, a bid) while an offer of theirs is waiting: it can't sell to them twice
create or replace function public.price_offers_bought() returns trigger
language plpgsql security definer set search_path = public as $$
declare o price_offers%rowtype;
begin
  for o in select * from price_offers where lot_id = new.lot_id and buyer_id = new.buyer_id and status in ('open', 'countered') for update loop
    perform price_offer_close(o, 'bought', '');
  end loop;
  return null;
end $$;
drop trigger if exists zz_invoices_price_offers on public.invoices;
create trigger zz_invoices_price_offers after insert on public.invoices
  for each row execute function public.price_offers_bought();

-- a closed account's offers, and the offers on its listings. One another change holds is left to that change, or the clock.
create or replace function public.price_offers_account_closed() returns trigger
language plpgsql security definer set search_path = public as $$
declare o price_offers%rowtype;
begin
  for o in select * from price_offers where (buyer_id = new.id or seller_id = new.id) and status in ('open', 'countered') order by id for update skip locked loop
    perform price_offer_close(o, case when o.buyer_id = new.id then 'account' else 'off' end, coalesce((select title from lots where id = o.lot_id), 'listing'));
  end loop;
  return null;
end $$;
drop trigger if exists zz_profile_price_offers on public.profiles;
create trigger zz_profile_price_offers after update of suspended, deleted_at on public.profiles
  for each row when ((coalesce(new.suspended, false) and not coalesce(old.suspended, false)) or (new.deleted_at is not null and old.deleted_at is null))
  execute function public.price_offers_account_closed();

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The clock: an offer nobody answered runs out (its buyer hears), and a counter-offer (its seller does), every minute;
--    offers that didn't become a sale go 90 days after they closed, and a sale's record of how it was offered with them
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.price_offers_sweep(p_limit int default 200) returns int
language plpgsql security definer set search_path = public as $$
declare o price_offers%rowtype; l lots%rowtype; n int := 0;
begin
  for o in select x.* from price_offers x
            where x.status in ('open', 'countered') and coalesce(x.counter_ends_at, x.ends_at) <= now()
            order by coalesce(x.counter_ends_at, x.ends_at) limit p_limit for update of x skip locked loop
    select * into l from lots where id = o.lot_id;
    update price_offers set status = 'ended', decided_at = coalesce(o.counter_ends_at, o.ends_at) where id = o.id;
    if o.status = 'open' then
      perform queue_notice(o.buyer_id, 'account', 'Your offer on the ' || l.title || ' has run out',
        'The seller didn''t answer your offer of ' || price_offer_money(o.amount, o.quantity) || ' in time. ' || price_offer_again(l, o.buyer_id), '/lot/' || o.lot_id, 'price-offer-ended:' || o.id);
    else
      perform queue_notice(o.seller_id, 'seller', 'Your counter-offer on your ' || l.title || ' has run out',
        price_offer_name(o.buyer_id) || ' didn''t answer it in time. It was ' || price_offer_money(o.counter, o.quantity) || '.',
        '/sell/dashboard?tab=active', 'price-counter-ended:' || o.id);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.price_offers_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from price_offers o using lots l
   where l.id = o.lot_id and l.status <> 'live' and o.status not in ('open', 'countered')
     and coalesce(o.decided_at, o.counter_ends_at, o.ends_at) < now() - make_interval(days => (price_offer_limits()->>'keep_days')::int);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. A sale the two arrange between them: an asking price (its seller never gives us an account or a street address), or a
--    listing that takes neither a bank transfer nor PayID. The buyer's told to get in touch, not to wait for an account.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sale_arranged(l public.lots) returns boolean
language sql immutable as $$
  select l.method = 'classified' or not (coalesce(l.pay_methods, '{bank}'::text[]) && array['bank', 'payid'])
$$;

-- the seller's notice for one (sellerArrangeLine() in src/lib/shipping.ts)
create or replace function public.sale_arrange_text(p_price numeric, p_delivery jsonb, p_shipping numeric) returns text
language sql immutable set search_path = public as $$
  select 'The buyer pays you the ' || billing_money(p_price + case when p_delivery->>'kind' in ('ship', 'combine') then coalesce(p_shipping, 0) else 0 end) || ' directly'
    || case when p_delivery->>'kind' in ('ship', 'combine') and coalesce(p_shipping, 0) > 0
            then ' (' || billing_money(p_price) || ' plus ' || billing_money(p_shipping) || ' shipping)' else '' end
    || ', the way you agree with them. Their name and number are in your seller dashboard: get in touch to arrange it. ' || delivery_seller_said(p_delivery)
    || ' Confirm there when you have the money, and hand it over or send it only once you do: never on a screenshot, an email or a call saying it''s been paid.'
$$;

-- What changes for them: both sides of a sale (migration 96's), and saying or confirming it's paid (migrations 90's and
-- 142's). Each function from here to section 11 is held to the one it replaces by tests/unit/makeoffer.test.mjs.

-- (one they arrange says so, and never shows an account its seller gave for another listing)
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb; v_combine jsonb; v_off boolean; v_from date; v_paid timestamptz; v_dispute jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, inv.send_by, inv.sent_at, inv.sent_courier, inv.sent_number,
         inv.balance_paid_at, inv.buyer_says_paid_at, inv.cancelled_at, inv.cancelled_by, inv.cancel_reason, inv.seller_refunded_at, inv.created_at,
         l.seller_id, l.id lot_id, l.title, l.ship_combine, l.state lot_state, sale_arranged(l) arranged
    into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  -- a sale cancelled before this migration's ways (one that was never paid for) shows nothing, as before
  if not found or i.pay_method <> 'direct' or (i.status = 'cancelled' and i.cancelled_by is null) then return null; end if;
  if me is distinct from i.buyer_id and me is distinct from i.seller_id and not v_admin then return null; end if;
  v_off := i.status = 'cancelled';
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_buyer from profiles p left join auth.users u on u.id = p.id where p.id = i.buyer_id;
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_seller from profiles p left join auth.users u on u.id = p.id where p.id = i.seller_id;
  if not v_off and not i.arranged then
    select jsonb_build_object('account_name', b.account_name, 'bsb', b.bsb, 'account_number', b.account_number, 'payid', b.payid)
      into v_pay from seller_bank b where b.seller_id = i.seller_id;
  end if;
  if i.status = 'paid' and coalesce(i.delivery->>'kind', 'pickup') = 'pickup' then
    select jsonb_build_object('address', pr.seller_address, 'notes', pr.pickup_notes) into v_pickup from lot_private pr where pr.lot_id = i.lot_id;
  end if;
  if i.delivery is null and me = i.buyer_id and i.status not in ('paid', 'cancelled') then
    select lot_delivery_choices(l) into v_choices from lots l where l.id = i.lot_id;
    select x.ship_to into v_last from invoices x where x.buyer_id = i.buyer_id and x.ship_to is not null order by x.created_at desc limit 1;
    if i.ship_combine is not null then v_combine := ship_combine_with(i.buyer_id, i.seller_id, i.id); end if;
  end if;
  -- cancelling one that isn't sent (migration 96): from a week after the payment, or the listing's handling time if later
  if i.status = 'paid' and coalesce(i.delivery->>'kind', 'pickup') in ('free', 'ship', 'combine', 'later') and i.sent_at is null then
    v_from := ship_cancel_from(i.send_by, i.balance_paid_at, i.lot_state);
  end if;
  v_paid := least(i.buyer_says_paid_at, i.balance_paid_at);
  select jsonb_build_object('id', d.id, 'status', d.status, 'reason', d.reason, 'outcome', d.outcome, 'created_at', d.created_at, 'closed_at', d.closed_at,
           'day', (d.created_at at time zone state_tz(i.lot_state))::date, 'closed_day', (d.closed_at at time zone state_tz(i.lot_state))::date)
    into v_dispute from trade_disputes d where d.invoice_id = i.id order by d.id desc limit 1;
  return jsonb_build_object('invoice', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', i.title, 'price', i.price, 'due_at', i.due_at, 'status', i.status,
    'quantity', i.quantity, 'unit_price', i.unit_price,
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' else 'staff' end,
    'buyer', case when me = i.seller_id or v_admin then v_buyer end,
    'seller', case when me = i.buyer_id or v_admin then v_seller end,
    'pay', case when me = i.buyer_id or v_admin then v_pay end,
    'pickup', case when me = i.buyer_id or v_admin then v_pickup end,
    -- one they arrange between them (migration 150)
    'arrange', i.arranged,
    -- how they're getting it (migration 90), and combined shipping (migration 92)
    'delivery', i.delivery, 'delivery_at', i.delivery_at, 'shipping', i.shipping, 'ship_note', i.ship_note, 'ship_sent_at', i.ship_sent_at,
    'total', i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end,
    'ship_to', case when v_off and me = i.seller_id then null else i.ship_to end,
    'choices', v_choices, 'ship_to_last', v_last, 'combine', v_combine,
    -- the day it's to be sent by, and when it was sent, with what (migration 93)
    'send_by', i.send_by, 'sent_at', i.sent_at, 'sent_courier', i.sent_courier, 'sent_number', i.sent_number,
    -- where sending it is up to, on the seller's clock (migration 95): sent, due, due today or late
    'send_state', ship_send_state(i.status, i.delivery->>'kind', i.send_by, i.sent_at, i.lot_state),
    -- the buyer can cancel it from this day if it isn't marked as sent (migration 96), and whether they can now
    'cancel_from', v_from,
    'can_cancel', ship_cancel_open(i.status, i.delivery->>'kind', i.sent_at, v_from, i.lot_state),
    'paid_at', i.balance_paid_at, 'buyer_says_paid_at', i.buyer_says_paid_at,
    -- a cancelled sale: who and when, and the refund the seller owes once it was paid for
    'cancelled_at', i.cancelled_at, 'cancelled_by', i.cancelled_by, 'cancel_reason', i.cancel_reason,
    'cancelled_day', (i.cancelled_at at time zone state_tz(i.lot_state))::date, 'refunded_day', (i.seller_refunded_at at time zone state_tz(i.lot_state))::date,
    'refund_due', case when v_off and v_paid is not null then i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end end,
    'seller_refunded_at', i.seller_refunded_at,
    -- its dispute report (the latest), and the last moment the buyer can file one
    'dispute', v_dispute,
    'dispute_until', greatest(i.created_at, coalesce(i.cancelled_at, i.created_at)) + interval '30 days');
end $$;

create or replace function public.buyer_says_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  select inv.*, l.title, l.id lot, sale_arranged(l) arranged into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or i.buyer_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' or i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  if i.buyer_says_paid_at is not null then return false; end if;
  update invoices set buyer_says_paid_at = now() where id = p_invoice;
  perform queue_seller_notice(i.lot, 'The buyer says they''ve paid for the ' || i.title,
    case when i.arranged then 'They say they''ve paid you the ' || billing_money(i.price + coalesce(i.shipping, 0)) || ' (reference ' || i.ref || '). Once you have the money '
           || '(not just a screenshot or an email), confirm it in your seller dashboard, and hand it over or send it.'
      else 'They say they''ve sent the ' || billing_money(i.price + coalesce(i.shipping, 0)) || ' (reference ' || i.ref || '). Check your bank account: once the money '
    || 'is there (not just a screenshot or an email), confirm it in your seller dashboard and arrange the pick-up or send it.' end,
    '/sell/dashboard', 'buyer-says-paid:' || p_invoice);
  return true;
end $$;

create or replace function public.seller_confirm_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record; v_send date;
begin
  select inv.*, l.title, l.seller_id, l.ship_handling, l.ship_cutoff, l.state lot_state, l.method into i
    from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' then raise exception 'not_direct'; end if;
  if i.status = 'paid' then return false; end if;
  if i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  -- the listing's handling time from its cut-off, or a week (5 business days) from the day it's paid
  if i.delivery->>'kind' in ('free', 'ship', 'combine', 'later') then
    v_send := case when i.ship_handling is not null then ship_sent_by(now(), i.ship_handling, i.ship_cutoff, i.lot_state)
                   else ship_sent_by(now(), ship_week_days(), null, i.lot_state) end;
  end if;
  update invoices set status = 'paid', balance_paid_at = now(), send_by = v_send where id = p_invoice;
  update sale_problems set status = 'rejected', how = 'paid', decided_at = now(), decision_note = 'The seller confirmed the payment'
   where invoice_id = p_invoice and status = 'open';
  perform queue_notice(i.buyer_id, 'account', 'Paid: the ' || i.title || ' is yours',
    'The seller has confirmed your payment of ' || billing_money(i.price + coalesce(i.shipping, 0)) || '. '
    || case when i.delivery->>'kind' = 'combine' then 'They send it with your other purchase, to the address you gave'
            when i.delivery->>'kind' in ('free', 'ship', 'later') then 'They send it to the address you gave'
            when i.method = 'classified' then 'Arrange a time and a place to pick it up with the seller if you haven''t yet, and bring your licence.'
            else 'The pickup address is on your purchase page: arrange a time with the seller, and bring your licence.' end
    || case when i.delivery->>'kind' in ('free', 'ship', 'combine', 'later') then
         coalesce(', by ' || to_char(v_send, 'FMDay FMDD FMMonth'), '') || '.' else '' end,
    '/account/invoices/' || p_invoice, 'direct-paid:' || p_invoice);
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. What a listing sold for, for our own figures: an offer's price is on its invoice alone. Only in the figures below, an
--     average or a price guide of five or more, and the seller's own spreadsheet; never on a listing.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_sold_for(l public.lots) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(l.sold_price, case when l.sold_via = 'offer'
    then (select i.price from invoices i where i.lot_id = l.id and i.status <> 'cancelled' order by i.created_at desc limit 1) else l.current_bid end)
$$;

-- (migration 141's)
create or replace function public.market_sold(p_from timestamptz, p_to timestamptz)
returns table (lot_id bigint, units int, price numeric, published_at timestamptz, sold_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, 1, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at)
    from lots l
   where l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
  union all
  select l.id, 1, l.asking_price, l.published_at, l.withdrawn_at
    from lots l join lot_private p on p.lot_id = l.id
   where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id
     and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
  union all
  select l.id, greatest(coalesce(i.quantity, 1), 1), coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1)), l.published_at, i.created_at
    from invoices i join lots l on l.id = i.lot_id
   where l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null and coalesce(i.status, '') <> 'cancelled'
     and i.created_at >= p_from and i.created_at < p_to
$$;

-- (migration 76's)
create or replace function public.market_sales(p_from timestamptz, p_to timestamptz)
returns table (id bigint, seller_id uuid, category text, price numeric, published_at timestamptz, sold_at timestamptz)
language sql stable security definer set search_path = public as $$
  select l.id, l.seller_id, l.category, lot_sold_for(l), l.published_at, coalesce(l.ends_at, l.updated_at)
    from lots l
   where l.status = 'sold' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(l.ends_at, l.updated_at) >= p_from and coalesce(l.ends_at, l.updated_at) < p_to
  union all
  select l.id, l.seller_id, l.category, l.asking_price, l.published_at, l.withdrawn_at
    from lots l join lot_private p on p.lot_id = l.id
   where l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id
     and l.withdrawn_at >= p_from and l.withdrawn_at < p_to
$$;

-- (migration 143's)
create or replace function public.price_guide_sold(p_cat text, p_from timestamptz, p_how text, p_kind text, p_make text,
  p_model text, p_year int, p_km int, p_words text[]) returns table (lot_id bigint, price numeric)
language sql stable set search_path = public as $$
  select l.id, lot_sold_for(l)::numeric
    from lots l
   where l.category = p_cat and l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct'
     and l.published_at is not null and coalesce(l.ends_at, l.updated_at) >= p_from
     and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
  union all
  select l.id, l.asking_price::numeric
    from lots l join lot_private pr on pr.lot_id = l.id
   where l.category = p_cat and l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and pr.withdrawn_reason = 'Sold' and pr.withdrawn_by = l.seller_id and l.withdrawn_at >= p_from
     and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
  union all
  select l.id, coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1))::numeric
    from invoices i join lots l on l.id = i.lot_id
   where l.category = p_cat and l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(i.status, '') <> 'cancelled' and i.created_at >= p_from
     and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
$$;

-- (migration 76's: one that sold by an offer before its seller became a business shows no price, never the last bid)
create or replace function public.dealer_price_of(l public.lots) returns numeric
language sql immutable as $$
  select case when l.status = 'sold' then coalesce(l.sold_price, case when l.sold_via is distinct from 'offer' then l.current_bid end)
              when l.method = 'classified' then l.asking_price
              else coalesce(l.buy_now_price, nullif(greatest(coalesce(l.current_bid, 0), coalesce(l.start_price, 0)), 0)) end
$$;

-- (migration 131's: the seller's own sale)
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
        l.bid_count::text, case when l.bid_count > 0 then trim_scale(l.current_bid)::text end, trim_scale(coalesce(l.sold_price, case when l.status = 'sold' and l.sold_via = 'offer' and l.method <> 'buynow' then (seller_lot_sale(l.id)->>'price')::numeric end))::text,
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
-- 11. The rest that knows about offers: an account with one waiting isn't deleted yet (migration 96's), a listing's columns
--     as the API writes them (migration 90's), and a listing's Fixed Price Offer read only by its own seller, whoever's
--     named in the row it's asked with (migration 131's)
-- ---------------------------------------------------------------------------------------------------------------------

create or replace function public.account_deletion_blockers(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with b as (
    select balance_of(p_user) bal,
           greatest(balance_setting('min_withdrawal', 10), balance_setting('withdrawal_fee', 4.10) + 1) least_out
  ), m as (
    select b.*,
           '$' || case when abs(b.bal) = trunc(abs(b.bal)) then to_char(abs(b.bal), 'FM999,999,990') else to_char(abs(b.bal), 'FM999,999,990.00') end bal_text,
           '$' || case when b.least_out = trunc(b.least_out) then to_char(b.least_out, 'FM999,999,990') else to_char(b.least_out, 'FM999,999,990.00') end least_text
    from b
  )
  select case when platform_mode() then array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on listings that are still open. Withdraw them, or wait until they close.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    -- an offer on a listing that's still open (migration 150): it could be accepted
    case when exists (select 1 from price_offers o where o.buyer_id = p_user and o.status in ('open', 'countered') and price_offer_status(o) <> 'ended')
      then 'You have an offer on a listing, or a counter-offer to answer. Take it back or answer it first.' end,
    -- a sale paid straight to the seller is finished once the seller confirms the money arrived (or it's cancelled)
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled'
                        and (i.status <> 'paid' or (i.pay_method is distinct from 'direct' and i.collected_at is null)))
      then 'You''ve bought something and the seller hasn''t confirmed your payment yet.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled'))
      then 'You''ve sold something and haven''t confirmed the buyer''s payment yet (or told us the sale fell through).' end,
    -- problems with a trade (migration 96): a dispute report still open, either side, and a cancelled sale's refund owed
    case when exists (select 1 from trade_disputes d where d.status = 'open' and (d.buyer_id = p_user or d.seller_id = p_user))
      then 'You have a dispute report that''s still open.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status = 'cancelled' and i.cancelled_by is not null
                        and i.seller_refunded_at is null and (i.balance_paid_at is not null or i.buyer_says_paid_at is not null))
      then 'You owe a buyer a refund for a sale that was cancelled. Refund them, then say so in My listings.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('scheduled', 'live', 'referred', 'offers'))
      then 'You have a listing that''s still open.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end,
    case when exists (select 1 from balance_withdrawals w where w.user_id = p_user and w.status = 'requested')
      then 'Your cash-out is still on its way.' end,
    case when m.bal > 0
      then 'You have ' || m.bal_text || ' on your balance. Cash it out first, or if it''s less than ' || m.least_text || ', ask us and we''ll pay it back.' end,
    case when m.bal < 0
      then 'You owe ' || m.bal_text || ' in fees. Top up your balance to clear it first.' end,
    case when exists (select 1 from stores s join store_private p on p.store_id = s.id
                      where s.owner_id = p_user and p.stripe_subscription is not null and p.cancel_at is null)
      then 'Your store is still open. Stop it first, on Your store.' end,
    -- monthly invoicing (migration 82)
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and a.status in ('asked', 'open'))
      then 'Monthly invoicing is still on. Turn it off first, on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric > 0)
      then 'You owe ' || (select billing_money((billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' on your monthly invoicing. It''s taken on its due day, or pay it sooner on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric < 0)
      then 'We owe you ' || (select billing_money(-(billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' from your monthly invoicing. Ask us and we''ll pay it back.' end,
    case when exists (select 1 from billing_payments x where x.user_id = p_user and x.status = 'processing')
      then 'A payment for your monthly invoicing is still on its way.' end
  ], null)
  else array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on vehicles that are still live. Bids can''t be withdrawn, so wait until those auctions end.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled' and (i.status <> 'paid' or i.collected_at is null))
      then 'You have a purchase that isn''t fully paid for and collected yet.' end,
    case when exists (select 1 from claims c where c.buyer_id = p_user and c.status = 'open')
      then 'You have an open claim.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('draft', 'scheduled', 'live', 'referred', 'offers'))
      then 'You have a vehicle for sale with us.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from bidder_deposits d where d.user_id = p_user and d.kind = 'withdrawal' and d.status = 'pending')
      then 'Your deposit refund is still on its way.' end,
    case when (select coalesce(sum(amount), 0) from bidder_deposits d where d.user_id = p_user and d.status <> 'cancelled') > 0
      then 'You have a bidding deposit with us. Withdraw it first (Account → Bidding deposit).' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end
  ], null) end
  from m
$$;

create or replace function public.stock_row_columns() returns text[]
language sql immutable set search_path = public as $$
  select array['method', 'asking_price', 'near_offer', 'show_phone', 'takes_offers', 'category', 'kind', 'vehicle_type', 'backdrop', 'title', 'subtitle',
    'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg',
    'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'suburb', 'state', 'postcode', 'start_price',
    'buy_now_price', 'quantity', 'run_days', 'end_hour', 'pickup', 'shipping', 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note']
$$;

create or replace function public.fixed_offer_brief(l public.lots) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_problem text;
begin
  if l.id is null or (not exists (select 1 from lots x where x.id = l.id and x.seller_id = auth.uid()) and not is_admin()) or l.status not in ('passed', 'sold')
     or l.method not in ('auction', 'buynow') or coalesce(l.fees->>'pay_mode', '') <> 'direct' then
    return null;
  end if;
  v_problem := fixed_offer_problem(l);
  return jsonb_build_object('can', v_problem is null,
    'reach', case when v_problem is null then (select count(*) from fixed_offer_audience(l.id)) end,
    'asks', (select count(*) from fixed_offer_asks a where a.lot_id = l.id),
    'offer', (select fixed_offer_doc(o) from fixed_offers o where o.lot_id = l.id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 12. Our team: every offer on a listing, with who made it (the staff page of a listing)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_price_offers(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(price_offer_doc(o) || jsonb_build_object('invoice_id', o.invoice_id, 'buyer', jsonb_build_object('id', p.id,
      'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'member_name', (select name from member_names n where n.user_id = p.id)))
      order by o.sent_at desc, o.id desc)
    from price_offers o left join profiles p on p.id = o.buyer_id where o.lot_id = p_lot), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 13. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.price_offer_limits() from public, anon;
grant execute on function public.price_offer_limits() to authenticated, service_role;
revoke all on function public.lot_offers_rules(), public.price_offers_tidy(), public.price_offers_lot_changed(), public.price_offers_account_closed(),
  public.price_offers_bought() from public, anon, authenticated;
revoke all on function public.price_offer_max(public.lots), public.price_offer_min(public.lots), public.price_offer_status(public.price_offers),
  public.price_offer_problem(public.lots), public.price_offer_money(numeric, int), public.price_offer_name(uuid), public.price_offer_delivery(jsonb),
  public.price_offer_doc(public.price_offers), public.price_offer_seller_doc(public.price_offers), public.price_offer_gone(public.price_offers, text),
  public.price_offer_again(public.lots, uuid), public.price_offer_sell(public.lots, public.price_offers, numeric), public.price_offer_closed_text(text),
  public.price_offer_close(public.price_offers, text, text), public.price_offers_sweep(int), public.price_offers_prune(), public.sale_arranged(public.lots),
  public.sale_arrange_text(numeric, jsonb, numeric), public.lot_sold_for(public.lots) from public, anon, authenticated;
grant execute on function public.price_offer_max(public.lots), public.price_offer_min(public.lots), public.price_offer_status(public.price_offers),
  public.price_offer_problem(public.lots), public.price_offer_money(numeric, int), public.price_offer_name(uuid), public.price_offer_delivery(jsonb),
  public.price_offer_doc(public.price_offers), public.price_offer_seller_doc(public.price_offers), public.price_offer_gone(public.price_offers, text),
  public.price_offer_again(public.lots, uuid), public.price_offer_closed_text(text), public.price_offers_sweep(int), public.price_offers_prune(),
  public.sale_arranged(public.lots), public.sale_arrange_text(numeric, jsonb, numeric), public.lot_sold_for(public.lots) to service_role;
revoke all on function public.price_offer_mine(bigint), public.price_offer_make(bigint, numeric, int, text, jsonb), public.price_offer_reply(bigint, text),
  public.price_offers_for(bigint), public.price_offers_switch(bigint, boolean), public.price_offer_answer(bigint, text, numeric),
  public.admin_price_offers(bigint), public.price_offers_waiting() from public, anon;
grant execute on function public.price_offer_mine(bigint), public.price_offer_make(bigint, numeric, int, text, jsonb), public.price_offer_reply(bigint, text),
  public.price_offers_for(bigint), public.price_offers_switch(bigint, boolean), public.price_offer_answer(bigint, text, numeric),
  public.admin_price_offers(bigint), public.price_offers_waiting() to authenticated, service_role;
