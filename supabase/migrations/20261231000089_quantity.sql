-- =====================================================================================================================
-- Buy Now only listings, with a quantity: Trade Me's multiple-quantity listings (migration 89; register section 43;
-- docs/ecosystem-plan.md, stage 2)
-- =====================================================================================================================
-- Rory (21 December 2026, "Next" after 360° spins): the tools for parts sellers, starting with Trade Me's Buy Now only
-- listings and its multiple-quantity listings (MQL). A seller of parts and accessories can list at a Buy Now price with
-- no bidding ("specify a Buy Now price – but leave 'Start price' and 'Reserve' empty"), one item or several the same
-- ("Add a quantity to the listing", up to 1,000), and each buyer chooses how many. Every purchase is a sale of its own
-- (Trade Me: "Each individual sale now generates its own purchase reference number"): its own record, success fee,
-- payment to the seller and feedback. The listing closes once they've all sold ("The listing will close once all items
-- have been sold"), or when it runs its time, and what's left can be relisted. It can't be changed once something's sold
-- ("MQLs can't be edited after a sale has been made"), and a promotion is paid once for the listing, not per item.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. How many: on the listing, and on each purchase
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists quantity int not null default 1;
alter table public.lots add column if not exists quantity_sold int not null default 0;
alter table public.lots drop constraint if exists lots_method_check;
alter table public.lots add constraint lots_method_check check (method in ('auction', 'tender', 'classified', 'buynow'));
-- a quantity is a Buy Now only listing's (an auction or an asking price is one thing)
alter table public.lots add constraint lots_quantity_check
  check (quantity between 1 and 1000 and quantity_sold between 0 and quantity and (quantity = 1 or method = 'buynow'));
alter table public.invoices add column if not exists quantity int not null default 1;
alter table public.invoices add column if not exists unit_price numeric(12,2);
alter table public.invoices add constraint invoices_quantity_check check (quantity between 1 and 1000);

-- "3 × Bosch alternator", or the title alone for one (the words of a purchase; sale_what() in src/lib/buyWords.ts)
create or replace function public.sale_what(p_title text, p_quantity int) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_quantity, 1) > 1 then p_quantity || ' × ' || p_title else p_title end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A Buy Now only listing: its price is its Buy Now price, with no reserve and no bidding; parts and accessories only
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_buynow_rules() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.method is distinct from old.method and 'buynow' in (new.method, old.method)
     and old.status not in ('draft', 'cancelled') then
    raise exception 'method_locked:how it''s sold can''t change once it''s listed';
  end if;
  if new.method = 'buynow' then
    -- its price everywhere (search, the orders, the cards) is the Buy Now price
    if new.buy_now_price is not null then new.start_price := new.buy_now_price; end if;
    new.has_reserve := false;
    new.reserve_met := true;
  elsif new.quantity <> 1 and new.status in ('draft', 'cancelled') then
    -- a draft changed from Buy Now only back to an auction is one thing again
    new.quantity := 1;
  end if;
  return new;
end $$;
drop trigger if exists lot_000_buynow on public.lots;
create trigger lot_000_buynow before insert or update of method, start_price, buy_now_price, has_reserve, reserve_met, quantity, status
  on public.lots for each row execute function public.lot_buynow_rules();

-- no bids, no maximum bids and no offers on one (or on an asking price: migration 64)
create or replace function public.lot_no_bidding() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_method text;
begin
  select method into v_method from lots where id = new.lot_id;
  if v_method = 'classified' then
    raise exception 'classified_listing:it has an asking price, so there''s no bidding or offers. Contact the seller to buy it';
  end if;
  if v_method = 'buynow' then
    raise exception 'buy_now_only:it''s Buy Now only, so there''s no bidding or offers. Choose how many and buy it';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A purchase records how many, and the price each
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.create_invoice(bigint, uuid, numeric, text);
create or replace function public.create_invoice(p_lot bigint, p_buyer uuid, p_price numeric, p_via text, p_quantity int default 1) returns uuid
language plpgsql security definer set search_path = public as $$
declare b jsonb := lot_price_breakdown(p_lot, p_price); v_id uuid; v_gst_status text; v_direct boolean := pay_mode() = 'direct';
  v_bank boolean := pay_mode() in ('deposit', 'transfer', 'hold'); v_apply numeric := 0; v_sub numeric := (b->>'subtotal')::numeric;
  v_q int := greatest(coalesce(p_quantity, 1), 1); v_method text;
begin
  select gst_status, method into v_gst_status, v_method from lots where id = p_lot;
  if v_bank and (b->>'card_base')::numeric > 0 then
    perform pg_advisory_xact_lock(hashtext('deposit:' || p_buyer::text));
    v_apply := least((b->>'card_base')::numeric, greatest(deposit_balance(p_buyer), 0));
  end if;
  if v_direct then
    -- the marketplace: a record of the sale between buyer and seller. Nothing is added to the price, and the whole of
    -- it is paid to the seller (sale_contacts() gives the buyer the seller's account once it's won). From a Buy Now
    -- only listing (migration 89), how many and the price each.
    insert into invoices (lot_id, buyer_id, sold_via, price, premium, transport, gst, admin_fee, admin_gst, subtotal, mode,
      card_amount, surcharge, balance_due, total, due_at, vehicle_gst, terms_version, pay_method, deposit_applied, quantity, unit_price)
    values (p_lot, p_buyer, p_via, p_price, 0, 0, 0, 0, false, p_price, 'deposit', 0, 0, p_price, p_price,
      business_days_from(now(), setting_num('auction','payment_days')::int),
      case when v_gst_status = 'inc' then round(p_price / 11, 2) else 0 end,
      (select terms_version from profiles where id = p_buyer), 'direct', 0, v_q,
      case when v_method = 'buynow' then round(p_price / v_q, 2) end)
    returning id into v_id;
  else
    insert into invoices (lot_id, buyer_id, sold_via, price, premium, transport, gst, admin_fee, admin_gst, subtotal, mode,
      card_amount, surcharge, balance_due, total, due_at, vehicle_gst, terms_version, pay_method, deposit_applied)
    values (p_lot, p_buyer, p_via, p_price, (b->>'premium')::numeric, coalesce((b->>'transport')::numeric, 0), (b->>'gst')::numeric,
      (b->>'admin_fee')::numeric, coalesce((b->>'admin_gst')::boolean, false), v_sub, case when v_bank then 'deposit' else b->>'mode' end,
      case when v_bank then v_apply else (b->>'card_amount')::numeric end,
      case when v_bank then 0 else (b->>'surcharge')::numeric end,
      case when v_bank then v_sub - v_apply else (b->>'balance_due')::numeric end,
      case when v_bank then v_sub else (b->>'total')::numeric end,
      business_days_from(now(), setting_num('auction','payment_days')::int),
      case when v_gst_status = 'inc' then round(p_price / 11, 2) else 0 end,
      (select terms_version from profiles where id = p_buyer),
      case when v_bank then 'bank' else 'card' end, v_apply)
    returning id into v_id;
  end if;
  if v_apply > 0 then
    insert into bidder_deposits (user_id, kind, amount, invoice_id, note)
      values (p_buyer, 'applied', -v_apply, v_id, 'Deposit for the vehicle you won');
  end if;
  -- freeze the listing as it was sold (evidence for any misdescription claim)
  insert into lot_snapshots (lot_id, reason, data)
  select p_lot, 'sold', jsonb_build_object(
    'lot', to_jsonb(l), 'flaws', (select coalesce(jsonb_agg(to_jsonb(f) order by f.sort), '[]') from lot_flaws f where f.lot_id = p_lot),
    'photos', (select coalesce(jsonb_agg(ph.path order by ph.sort), '[]') from lot_photos ph where ph.lot_id = p_lot))
  from lots l where l.id = p_lot;
  return v_id;
end $$;
revoke execute on function public.create_invoice(bigint, uuid, numeric, text, int) from public, anon, authenticated;
grant execute on function public.create_invoice(bigint, uuid, numeric, text, int) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Buying: how many, from what's left. Each purchase is its own sale, and the seller hears about each one (the email,
--    only, carries the buyer's name, mobile and email, as an auction's sale does: migration 64)
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.buy_now(bigint);
create or replace function public.buy_now(p_lot bigint, p_quantity int default 1) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_inv uuid; v_q int := coalesce(p_quantity, 1); v_left int; v_out boolean;
  v_total numeric;
begin
  if live_only() then raise exception 'buy_now_unavailable'; end if;
  -- an auction's Buy Now (one, and it closes the auction): as it always was
  if not exists (select 1 from lots where id = p_lot and method = 'buynow') then
    if v_q <> 1 then raise exception 'buy_now_quantity:there''s only one of these'; end if;
    return buy_now_core(p_lot);
  end if;
  if v_user is null then raise exception 'not_signed_in'; end if;
  perform bid_gate(v_user);
  perform bid_guard(p_lot, v_user);
  select * into l from lots where id = p_lot for update;
  v_left := l.quantity - l.quantity_sold;
  if l.status <> 'live' or l.ends_at <= now() or (l.starts_at is not null and l.starts_at > now()) or v_left < 1 then
    raise exception 'buy_now_closed:it''s sold out, or the listing has closed';
  end if;
  if v_q < 1 or v_q > 1000 then raise exception 'buy_now_quantity:choose how many, from 1 to %', v_left; end if;
  if v_q > v_left then
    raise exception 'buy_now_left:%', case when v_left = 1 then 'there''s only 1 left' else 'there are only ' || v_left || ' left' end;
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
  if l.seller_id is not null then
    -- soldFromListingLine() in src/lib/marketplace.ts
    perform queue_notice(l.seller_id, 'seller', 'Sold: ' || case when v_q > 1 then sale_what(l.title, v_q) else 'your ' || l.title end
        || ' for $' || to_char(v_total, 'FM9,999,999,990'),
      'Congratulations. The buyer pays you the $' || to_char(v_total, 'FM9,999,999,990') || ' directly, into the account in your seller dashboard, '
      || 'where you''ll also find their name and number to arrange the pick-up or delivery. Confirm there when the money is in your account, and '
      || 'hand it over or send it only once it is: never on a screenshot, an email or a call saying it''s been paid. '
      || case when v_out then 'That was the last one, so the listing has closed.'
              when v_left - v_q = 1 then 'It''s still listed, with 1 left.'
              else 'It''s still listed, with ' || (v_left - v_q) || ' left.' end,
      '/sell/dashboard?tab=' || case when v_out then 'sold' else 'selling' end, 'seller-sold:' || v_inv, sale_contact_meta(v_user, 'buyer'));
  end if;
  return v_inv;
end $$;
revoke execute on function public.buy_now(bigint, int) from public, anon;
grant execute on function public.buy_now(bigint, int) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Closing: when it runs its time, sold if any were bought, else unsold. The seller hears what's left to relist
--    (each purchase was its own notice, and the last one says it's closed)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_buynow_closed() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_left int := new.quantity - new.quantity_sold;
begin
  if new.method = 'buynow' and old.status = 'live' and new.status in ('sold', 'passed') then
    new.notified_status := new.status;
    if v_left > 0 then
      perform queue_seller_notice(new.id, 'Your listing has closed: ' || new.title,
        case when new.quantity_sold = 0 then 'Nobody bought it this time. ' else new.quantity_sold || ' of ' || new.quantity || ' sold. ' end
        || case when v_left = 1 then 'If you''ve still got it, relist it from My listings.'
                else 'If you''ve still got the ' || v_left || ', relist them from My listings.' end,
        '/sell/dashboard?tab=' || case when new.quantity_sold = 0 then 'unsold' else 'sold' end, 'buynow-closed:' || new.id);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lot_buynow_closed on public.lots;
create trigger lot_buynow_closed before update of status on public.lots for each row execute function public.lot_buynow_closed();

create or replace function public.close_one_lot(p_lot bigint) returns text
language plpgsql security definer set search_path = public as $$
declare l record; v_status text;
  v_days int := setting_num('auction','referral_days')::int;
  v_offer_days int := setting_num('auction','offer_days')::int;
  v_live_only boolean := live_only();
begin
  select lots.*, p.reserve_price into l from lots left join lot_private p on p.lot_id = lots.id where lots.id = p_lot for update of lots;
  if not found or l.status <> 'live' then return null; end if;
  if l.method = 'buynow' then
    -- Buy Now only (migration 89): its purchases are made already; it's sold if any were bought
    v_status := case when l.quantity_sold > 0 then 'sold' else 'passed' end;
    update lots set status = v_status, sold_price = case when v_status = 'sold' then buy_now_price end,
      sold_via = case when v_status = 'sold' then 'buy_now' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
    return v_status;
  end if;
  if l.leader_id is null then
    v_status := case when l.has_reserve and not v_live_only then 'offers' else 'passed' end;
    update lots set status = v_status, decision_by = case when v_status = 'offers' then business_days_from(now(), v_offer_days) end,
      live_state = case when live_state is not null then 'closed' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
  elsif l.reserve_price is null or l.current_bid >= l.reserve_price then
    v_status := 'sold';
    update lots set status = 'sold', winner_id = l.leader_id, sold_price = l.current_bid, sold_via = 'auction',
      live_state = case when live_state is not null then 'closed' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
    perform create_invoice(l.id, l.leader_id, l.current_bid, 'auction');
  elsif v_live_only then
    -- passed in: below the reserve, so no sale (the highest bidder owes nothing; it can go to a later auction)
    v_status := 'passed';
    update lots set status = 'passed', live_state = case when live_state is not null then 'closed' end,
      ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
  else
    v_status := 'referred';
    update lots set status = 'referred', decision_by = business_days_from(now(), v_days),
      live_state = case when live_state is not null then 'closed' end, ends_at = least(ends_at, now()), updated_at = now() where id = l.id;
  end if;
  return v_status;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. What the listing page knows: how many there are and how many are sold (kept current, as the price is), and the
--    member's own purchases from it
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_live_payload(l lots) returns jsonb
language sql immutable as $$
  select jsonb_build_object('id', l.id, 'status', l.status, 'current_bid', l.current_bid, 'bid_count', l.bid_count,
    'ends_at', l.ends_at, 'reserve_met', l.reserve_met, 'reserve_near', l.reserve_near, 'has_reserve', l.has_reserve, 'leader_id', l.leader_id,
    'decision_by', l.decision_by, 'sold_price', l.sold_price, 'buy_now_price', l.buy_now_price,
    'method', l.method, 'live_state', l.live_state, 'tender_count', l.tender_count, 'quantity', l.quantity, 'quantity_sold', l.quantity_sold);
$$;

create or replace function public.broadcast_lot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'draft' and (
     new.current_bid is distinct from old.current_bid or new.bid_count is distinct from old.bid_count
     or new.ends_at is distinct from old.ends_at or new.status is distinct from old.status
     or new.reserve_met is distinct from old.reserve_met or new.reserve_near is distinct from old.reserve_near
     or new.buy_now_price is distinct from old.buy_now_price
     or new.live_state is distinct from old.live_state or new.tender_count is distinct from old.tender_count
     or new.quantity is distinct from old.quantity or new.quantity_sold is distinct from old.quantity_sold) then
    perform realtime.send(public.lot_live_payload(new), 'lot', 'lot:' || new.id, false);
  end if;
  return null;
exception when others then
  return null; -- a live-update hiccup must never block a bid
end $$;

create or replace function public.my_lot_state(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'my_max', (select max_amount from max_bids where lot_id = p_lot and bidder_id = auth.uid()),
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
    'watch_offer', lot_watch_offer(p_lot))
  where auth.uid() is not null;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Each sale, with how many: the contacts both sides see, the seller's list of every purchase from a listing (each
--    with its payment, any problem and its feedback), and the success fee's notice
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, l.seller_id, l.id lot_id, l.title
    into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.pay_method <> 'direct' or i.status = 'cancelled' then return null; end if;
  if me is distinct from i.buyer_id and me is distinct from i.seller_id and not v_admin then return null; end if;
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_buyer from profiles p left join auth.users u on u.id = p.id where p.id = i.buyer_id;
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_seller from profiles p left join auth.users u on u.id = p.id where p.id = i.seller_id;
  select jsonb_build_object('account_name', b.account_name, 'bsb', b.bsb, 'account_number', b.account_number, 'payid', b.payid)
    into v_pay from seller_bank b where b.seller_id = i.seller_id;
  if i.status = 'paid' then
    select jsonb_build_object('address', pr.seller_address, 'notes', pr.pickup_notes) into v_pickup from lot_private pr where pr.lot_id = i.lot_id;
  end if;
  return jsonb_build_object('invoice', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', i.title, 'price', i.price, 'due_at', i.due_at, 'status', i.status,
    'quantity', i.quantity, 'unit_price', i.unit_price,
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' else 'staff' end,
    'buyer', case when me = i.seller_id or v_admin then v_buyer end,
    'seller', case when me = i.buyer_id or v_admin then v_seller end,
    'pay', case when me = i.buyer_id or v_admin then v_pay end,
    'pickup', case when me = i.buyer_id or v_admin then v_pickup end);
end $$;

-- every purchase from one of the seller's listings, newest first: as seller_lot_sale() gives the latest (its contacts,
-- whether the buyer says they've paid, any problem reported), with its feedback both ways once it's paid or cancelled
create or replace function public.seller_lot_sales(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from lots where id = p_lot and (seller_id = (select auth.uid()) or is_admin())) then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'invoice', i.id, 'ref', i.ref, 'quantity', i.quantity, 'price', i.price, 'status', i.status, 'at', i.created_at,
      'sale', case when i.status <> 'cancelled' then sale_contacts(i.id) || jsonb_build_object('buyer_says_paid_at', i.buyer_says_paid_at,
                'problem', (select jsonb_build_object('id', sp.id, 'reason', sp.reason, 'status', sp.status, 'at', sp.created_at)
                              from sale_problems sp where sp.invoice_id = i.id order by sp.created_at desc limit 1)) end,
      'feedback', case when i.status in ('paid', 'cancelled') then jsonb_build_object('invoice', i.id, 'status', i.status, 'view', sale_feedback(i.id)) end)
      order by i.created_at desc, i.id), '[]'::jsonb)
    from invoices i where i.lot_id = p_lot and i.pay_method = 'direct');
end $$;
revoke all on function public.seller_lot_sales(bigint) from public, anon;
grant execute on function public.seller_lot_sales(bigint) to authenticated, service_role;

create or replace function public.parts_success_fee() returns trigger
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_fee numeric; v_on boolean;
begin
  if new.pay_method <> 'direct' then return null; end if;
  select * into l from lots where id = new.lot_id;
  if l.seller_id is null or not (l.category = any (parts_categories())) then return null; end if;
  -- on each purchase's whole price: a Buy Now only listing's purchases are each a sale (migration 89)
  v_fee := success_fee_for(new.price);
  if v_fee <= 0 then return null; end if;
  v_on := billing_on(l.seller_id);
  if v_on then
    if exists (select 1 from billing_charges where sale_invoice = new.id and kind = 'success_fee') then return null; end if;
    perform billing_charge(l.seller_id, 'success_fee', v_fee, '4130', sale_what(l.title, new.quantity), p_lot => l.id, p_sale => new.id, p_force => true);
  else
    insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, note)
    values (l.seller_id, 'success_fee', -v_fee, l.id, new.id, left('Success fee: ' || sale_what(l.title, new.quantity), 300))
    on conflict do nothing;
  end if;
  perform queue_seller_notice(l.id, 'Success fee: ' || l.title,
    'Your ' || sale_what(l.title, new.quantity) || ' sold for $' || to_char(new.price, 'FM9,999,999,990.00') || '. The success fee of $' || to_char(v_fee, 'FM999,990.00')
      || case when v_on then ' has gone on your account, for your next monthly invoice. If the sale falls through, tell us and it comes off.'
              else ' has come off your Tyrebiter balance. If the sale falls through, tell us and it comes back.' end,
    case when v_on then '/account/invoicing' else '/account/balance' end, 'success-fee:' || new.id);
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. A purchase that fell through: its items go back on the listing while it's listed, or count as unsold once it's
--    closed, for the seller to relist with the rest (never a whole relist: the other purchases stand)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_failed_sale(p_id bigint, p_approve boolean, p_ban boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record; v_new bigint; v_banned boolean := false; v_many boolean; v_back boolean;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if sp.status <> 'open' then raise exception 'decided'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
  select inv.*, l.title, l.seller_id, l.method into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id for update of inv;
  if not p_approve then
    update sale_problems set status = 'rejected', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note) where id = p_id;
    perform queue_seller_notice(sp.lot_id, 'About the ' || i.title || ' sale', 'We''ve looked into it and the sale stands: ' || trim(p_note), '/sell/dashboard', 'sale-problem-no:' || p_id);
    return jsonb_build_object('status', 'rejected');
  end if;
  if i.status not in ('deposit_paid', 'payment_failed') then raise exception 'not_awaiting_payment'; end if;
  update invoices set status = 'cancelled', cancel_reason = 'buyer_default' where id = sp.invoice_id;
  v_many := i.method = 'buynow';
  if v_many then
    -- Buy Now only (migration 89): this purchase's items come back; if none of it is sold now, it didn't sell
    select status = 'live' into v_back from lots where id = sp.lot_id for update;
    update lots set quantity_sold = greatest(quantity_sold - i.quantity, 0),
        status = case when status = 'sold' and quantity_sold - i.quantity <= 0 then 'passed' else status end,
        notified_status = case when status = 'sold' and quantity_sold - i.quantity <= 0 then 'passed' else notified_status end,
        sold_price = case when status = 'sold' and quantity_sold - i.quantity <= 0 then null else sold_price end,
        sold_via = case when status = 'sold' and quantity_sold - i.quantity <= 0 then null else sold_via end, updated_at = now()
     where id = sp.lot_id;
  else
    update lots set status = 'passed', updated_at = now() where id = sp.lot_id;
    v_new := relist_core(sp.lot_id);
    -- the relist keeps the package and extras it had, already paid for (migration 47)
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, created_by, plan)
    values (v_new, i.seller_id, 'credit', listing_paid_value(sp.lot_id), 0, 'Free relist: the sale of lot ' || sp.lot_id || ' fell through', (select auth.uid()),
            (select plan from listing_fees where lot_id = sp.lot_id and status = 'paid' and plan is not null order by id desc limit 1));
  end if;
  if p_ban and sp.reason in ('no_pay', 'pulled_out') then
    perform ban_member(i.buyer_id, 'Didn''t complete the purchase of lot ' || sp.lot_id || ' (' || i.ref || ')');
    v_banned := true;
  end if;
  update sale_problems set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note),
    banned = v_banned, relist_lot_id = v_new where id = p_id;
  perform queue_notice(i.buyer_id, 'account', 'The ' || i.title || ' sale is cancelled',
    'The sale is cancelled: ' || trim(p_note) || case when v_banned then ' Because the purchase wasn''t completed, your account is closed.' else '' end,
    '/account', 'sale-cancelled:' || sp.invoice_id);
  if v_many then
    perform queue_seller_notice(sp.lot_id, 'The sale of ' || sale_what(i.title, i.quantity) || ' is cancelled',
      'We''ve cancelled it. ' || case when v_back then case when i.quantity = 1 then 'It''s back on your listing, for someone else to buy.'
                                                       else 'They''re back on your listing, for someone else to buy.' end
                                     else case when i.quantity = 1 then 'You can relist it with anything else left, from My listings.'
                                               else 'You can relist them with anything else left, from My listings.' end end,
      '/sell/dashboard', 'sale-problem-yes:' || p_id);
  else
    perform queue_seller_notice(sp.lot_id, 'Your ' || i.title || ' can go back on, free',
      'We''ve cancelled the sale. Your listing is ready to go again with no listing fee: check the reserve and the details in your seller dashboard, and we''ll put it back up once we''ve checked it again.',
      '/sell/dashboard', 'sale-problem-yes:' || p_id);
  end if;
  return jsonb_build_object('status', 'approved', 'relist', v_new, 'banned', v_banned, 'back', v_back);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Relisting what's left: a Buy Now only listing that closed with some still unsold is relisted with that many
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.relist_core(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; cols text;
  skip text[] := array['id','status','current_bid','bid_count','leader_id','starts_at','ends_at','decision_by','winner_id','sold_price',
    'sold_via','created_at','updated_at','featured','notified_status','published_at','views','relisted_from','corrected_at','reserve_met',
    'verified','verified_at','ppsr_checked_at','ppsr_cert_no','sale_id','sale_order','live_state','extend_seconds','fees','tender_count',
    'estimate_low','estimate_high','not_offered','withdrawn_at','was_price','sale_ends_at','price_since','quantity_sold'];
begin
  select * into l from lots where id = p_lot;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status not in ('passed','cancelled') and not (l.method = 'buynow' and l.status = 'sold' and l.quantity_sold < l.quantity) then
    raise exception 'not_relistable:only a vehicle that didn''t sell, or whose sale was cancelled, can be relisted';
  end if;
  if exists (select 1 from lots where relisted_from = p_lot and status <> 'cancelled') then raise exception 'already_relisted:this vehicle has already been relisted'; end if;
  v_new := nextval('lot_number_seq');
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
   where attrelid = 'public.lots'::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attname <> all (skip);
  execute format('insert into public.lots (id, status, relisted_from, reserve_met, %1$s) select $1, ''draft'', $2, not has_reserve, %1$s from public.lots where id = $2', cols)
    using v_new, p_lot;
  -- what's left of a Buy Now only listing (migration 89)
  if l.method = 'buynow' then
    update lots set quantity = greatest(l.quantity - l.quantity_sold, 1) where id = v_new;
  end if;
  perform copy_lot_rows('lot_private', p_lot, v_new, array['seller_invite','leader_max','leader_max_at','estimate_basis','estimate_by','estimate_at','withdrawn_by','withdrawn_reason']);
  perform copy_lot_rows('lot_photos', p_lot, v_new, array['id','created_at']);
  perform copy_lot_rows('lot_flaws', p_lot, v_new, array['id']);
  perform copy_lot_rows('lot_videos', p_lot, v_new, array['id','created_at'], 'status = ''approved''');
  perform copy_lot_rows('seller_agreements', p_lot, v_new, array['id'], 'status = ''signed''');
  perform copy_lot_rows('lot_spins', p_lot, v_new, array[]::text[]);
  return v_new;
end $$;

create or replace function public.seller_relist(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; v_days int := coalesce(setting_num('selling', 'free_relist_days')::int, 90); v_first timestamptz;
  v_window int := coalesce(setting_num('selling', 'renew_window_days')::int, 45); v_band int;
begin
  if not platform_mode() then raise exception 'not_available'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.method = 'buynow' then
    -- Buy Now only (migration 89): what's left once it's closed, whatever was bought
    if l.status not in ('passed', 'sold') or l.quantity_sold >= l.quantity then
      raise exception 'not_relistable:only a listing that closed with some left can be listed again';
    end if;
  else
    if l.status <> 'passed' then raise exception 'not_relistable:only a vehicle that didn''t sell can be listed again'; end if;
    if exists (select 1 from invoices where lot_id = p_lot and status <> 'cancelled') then raise exception 'not_relistable:this vehicle has a sale'; end if;
  end if;
  if l.method = 'classified' then
    v_new := relist_core(p_lot);
    if l.ends_at > now() - make_interval(days => v_window) and listing_fee_ok(p_lot) then
      v_band := listing_lot_band(p_lot);
      update lots set package = 'basic', extras = '{}' where id = v_new;
      insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
      values (v_new, l.seller_id, 'credit', listing_price('{"package":"basic"}'::jsonb, v_band), 0,
              'Free renewal within ' || v_window || ' days of ending (lot ' || p_lot || ')',
              jsonb_build_object('package', 'basic', 'extras', '[]'::jsonb, 'band', v_band, 'renewal', true));
    end if;
    return v_new;
  end if;
  v_first := listing_first_live(p_lot);
  v_new := relist_core(p_lot);
  if v_first is not null and v_first > now() - make_interval(days => v_days) and listing_fee_ok(p_lot) then
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan)
    values (v_new, l.seller_id, 'credit', listing_paid_value(p_lot), 0,
            'Free relist within ' || v_days || ' days of first going live (lot ' || p_lot || ')',
            (select plan from listing_fees where lot_id = p_lot and status = 'paid' and plan is not null order by id desc limit 1));
  end if;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Changing a live Buy Now only listing: its price and how many, until the first purchase
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.seller_edit_listing(p_lot bigint, p_seller uuid, p_row jsonb, p_reserve numeric, p_pay numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l lots%rowtype; v_new lots%rowtype;
  v_fields jsonb; v_band int; v_new_band int; v_plan jsonb; v_due numeric := 0; v_bal numeric; v_entry bigint; v_ends timestamptz;
  v_cover jsonb; v_covered numeric := 0; v_marker text;
begin
  select * into l from lots where id = p_lot for update;
  if not found or p_seller is null or l.seller_id is distinct from p_seller then raise exception 'edit_not_yours'; end if;
  -- the marketplace's own listings (the agent model's are corrected by our team)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'edit_not_yours'; end if;
  if l.status <> 'live' or l.live_state is not null or l.ends_at is null or l.ends_at <= now() then raise exception 'edit_closed'; end if;
  if l.bid_count > 0 then raise exception 'edit_bids'; end if;
  -- Buy Now only (migration 89): as Trade Me's, it can't change once something from it has sold
  if l.method = 'buynow' and l.quantity_sold > 0 then raise exception 'edit_sold'; end if;

  -- what it was listed under stays
  v_new := jsonb_populate_record(l, coalesce(p_row, '{}'::jsonb));
  if v_new.category is distinct from l.category then raise exception 'edit_category'; end if;
  if v_new.state is distinct from l.state then raise exception 'edit_state'; end if;
  if v_new.method is distinct from l.method then raise exception 'edit_method'; end if;
  if l.method <> 'classified' and (v_new.run_days is distinct from l.run_days or v_new.end_hour is distinct from l.end_hour) then raise exception 'edit_close'; end if;
  if l.method <> 'classified' and l.buy_now_price is null and v_new.buy_now_price is not null then raise exception 'edit_buy_now'; end if;
  if not (l.category = any (parts_categories())) and coalesce(l.published_at, l.starts_at, now()) <= now() - interval '7 days'
     and (v_new.kind, v_new.make, v_new.model, v_new.year) is distinct from (l.kind, l.make, l.model, l.year) then
    raise exception 'edit_vehicle';
  end if;

  -- the prices, whole dollars: an asking price (migration 64) and nothing else; or the reserve at least the start, a Buy
  -- Now above the start and at least the reserve
  if l.method = 'classified' then
    if v_new.asking_price is null or v_new.asking_price < 1 or v_new.asking_price <> round(v_new.asking_price) or v_new.asking_price > 10000000 then
      raise exception 'invalid_amount';
    end if;
    p_reserve := null;
  elsif l.method = 'buynow' then
    -- its Buy Now price (each, whole dollars) and how many, 1 to 1,000; never a reserve
    if v_new.buy_now_price is null or v_new.buy_now_price < 1 or v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price > 5000000
       or v_new.quantity is null or v_new.quantity < 1 or v_new.quantity > 1000 then
      raise exception 'invalid_amount';
    end if;
    p_reserve := null;
  elsif v_new.start_price is null or v_new.start_price < 1 or v_new.start_price <> round(v_new.start_price) or v_new.start_price > 5000000
     or (p_reserve is not null and (p_reserve <> round(p_reserve) or p_reserve < v_new.start_price or p_reserve > 10000000))
     or (v_new.buy_now_price is not null and (v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price <= v_new.start_price
         or (p_reserve is not null and v_new.buy_now_price < p_reserve))) then
    raise exception 'invalid_amount';
  end if;

  -- a higher price band costs the difference (never for parts, whose band is their category); a dealer's package covers
  -- its level's part of it (migration 75)
  if not (l.category = any (parts_categories())) then
    v_band := listing_lot_band(p_lot);
    v_new_band := case when l.method = 'classified' then 4 + listing_band(v_new.asking_price) else listing_band(coalesce(p_reserve, v_new.buy_now_price, 0)) end;
    if v_new_band > v_band then
      v_plan := listing_plan_merge(p_lot, null);
      v_cover := case when l.dealer_tier is not null and dealer_package_of(l.seller_id) is not null then dealer_plan(l.dealer_tier) end;
      v_covered := case when v_cover is not null then greatest(listing_price(v_cover, v_new_band) - listing_price(v_cover, v_band), 0) else 0 end;
      v_due := round(greatest(listing_price(v_plan, v_new_band) - listing_paid_value(p_lot) - v_covered, 0), 2);
    end if;
  end if;
  if v_due > 0 then
    if p_pay is null or p_pay < v_due then raise exception 'edit_fee:%', trim_scale(v_due); end if;
    if not is_authenticated(p_seller) then raise exception 'not_authenticated'; end if;
    -- on the business's account while monthly invoicing is on (migration 82), else from the balance
    if billing_on(p_seller) then
      v_marker := 'account:' || billing_charge(p_seller, 'raised', v_due, '4110', l.title, p_lot => p_lot,
        p_plan => v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
    else
      perform pg_advisory_xact_lock(hashtext('balance:' || p_seller::text));
      v_bal := balance_of(p_seller);
      if v_bal < v_due then raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal); end if;
      insert into balance_entries (user_id, kind, amount, lot_id, note)
      values (p_seller, 'listing_fee', -v_due, p_lot, left('Listing fee, higher price band: ' || l.title, 300)) returning id into v_entry;
      v_marker := 'balance:' || v_entry;
    end if;
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
    values (p_lot, p_seller, 'fee', v_due, round(v_due / 11, 2), v_marker,
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
  end if;
  if v_cover is not null then
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, dealer)
    values (p_lot, p_seller, 'credit', v_covered, 0, 'Covered by your ' || initcap(l.dealer_tier) || ' dealer package, in a higher price band',
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true), l.dealer_tier);
  end if;

  -- the seller's own columns, nothing else (the category, state, close, status and money columns never come from here)
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_fields from jsonb_each(coalesce(p_row, '{}'::jsonb))
   where key in ('kind', 'title', 'subtitle', 'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours',
                 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg', 'berths', 'length_m', 'lams', 'registration', 'rego_plate',
                 'rego_state', 'rego_expiry', 'suburb', 'postcode', 'start_price', 'buy_now_price', 'pickup', 'shipping',
                 'ship_arrange', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone', 'quantity');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), quantity = case when l.method = 'buynow' then v_new.quantity else quantity end, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Going live: Buy Now only for parts and accessories, with its price
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_publish_check() returns trigger
language plpgsql set search_path = public as $$
declare v_req boolean; v_missing text[]; v_w jsonb; s public.sales%rowtype; v_basis text; v_cert text; v_day date; v_auth_end timestamptz; v_sale_at timestamptz;
  v_today date := (now() at time zone 'Australia/Brisbane')::date; v_exempt boolean; v_notice boolean; v_ag public.seller_agreements%rowtype;
  v_platform boolean := platform_mode();
begin
  if new.status in ('live','scheduled') and (tg_op = 'INSERT' or old.status = 'draft') then
    if current_user in ('authenticated','service_role','anon') then
      -- we never give a statutory warranty: a listing that would carry one isn't published. In the ACT a dealer's duty to
      -- repair applies even at auction, so a vehicle it could cover can't be listed there. (In the marketplace the owner
      -- sells, and a private or business owner gives no dealer's warranty: the ACT rule is the agent's.)
      if new.statutory_warranty is true then
        raise exception 'not_ready:we never give a statutory warranty, so a vehicle that would carry one can''t be listed. Choose "Doesn''t apply" only if none does';
      end if;
      if not v_platform and (upper(coalesce(new.state, '')) = 'ACT' or upper(coalesce(new.rego_state, '')) = 'ACT') then
        v_w := warranty_free_for('ACT', new.year, new.odometer, new.category, new.gvm_kg);
        if v_w->>'free' is null then
          raise exception 'not_ready:%', v_w->>'why';
        elsif not (v_w->>'free')::boolean then
          raise exception 'not_ready:%. In the ACT it applies even at auction, and we never give a statutory warranty, so it can''t be listed', v_w->>'why';
        end if;
      end if;
      if new.relisted_from is not null and exists (select 1 from public.second_chance_offers
           where lot_id = new.relisted_from and status in ('pending','cooling_off')) then
        raise exception 'not_ready:the last listing (lot %) has an open offer to sell it after the auction. Wait for the answer (or withdraw the offer) before this goes live', new.relisted_from;
      end if;
      if v_platform then
        -- the marketplace, Trade Me style (migration 47): an owner's own vehicle, by auction (with Buy Now and offers),
        -- closing when its seller chose (2 to 30 days after it goes live, at the hour they picked, on the vehicle's own
        -- clock), paid for; or (migration 64) with an asking price, for 90 days (a free renewal 30), no parts; or (migration
        -- 89) parts and accessories Buy Now only, one or several the same, closing as an auction does
        if new.method is distinct from 'auction' and new.method is distinct from 'classified' and new.method is distinct from 'buynow' then
          raise exception 'not_ready:owners sell by auction (with Buy Now and offers if they like), Buy Now only (parts and accessories) or with an asking price. Change it from a tender';
        end if;
        if new.method = 'buynow' then
          if not (new.category = any (parts_categories())) then
            raise exception 'not_ready:Buy Now only is for parts and accessories. Choose an auction or an asking price';
          end if;
          if coalesce(new.buy_now_price, 0) < 1 then
            raise exception 'not_ready:set the Buy Now price';
          end if;
        end if;
        if new.sale_id is not null then
          raise exception 'not_ready:each listing closes when its seller chose, so it isn''t part of an auction event. Take it out of the auction first';
        end if;
        new.live_state := null;
        if new.status = 'live' or new.starts_at is null or new.starts_at < now() then new.starts_at := now(); end if;
        if new.method = 'classified' then
          if new.category = any (parts_categories()) then
            raise exception 'not_ready:parts and accessories are sold by auction or Buy Now, not with an asking price. Choose an auction';
          end if;
          if coalesce(new.asking_price, 0) < 1 then
            raise exception 'not_ready:set the asking price';
          end if;
          new.ends_at := new.starts_at + make_interval(days => case when listing_is_renewal(new.id)
            then coalesce(setting_num('selling', 'renew_days')::int, 30) else coalesce(setting_num('selling', 'classified_days')::int, 90) end);
        else
          new.ends_at := listing_close_at(new.starts_at, new.run_days, new.end_hour, new.state);
        end if;
        if new.estimate_low is not null or new.estimate_high is not null then
          raise exception 'not_ready:owners set their own prices, so a listing shows no auction estimate. Remove it';
        end if;
        if new.seller_id is null or not listing_fee_ok(new.id) then
          raise exception 'not_ready:the seller hasn''t paid the listing fee';
        end if;
        perform platform_listing_limit(new.id);
      end if;
      if live_only() then
        if new.method is distinct from 'auction' then
          raise exception 'not_ready:every vehicle is sold at auction. Change it from a tender to an auction';
        end if;
        if new.buy_now_price is not null then
          raise exception 'not_ready:every vehicle is sold at auction. Remove the Buy Now price';
        end if;
        select * into s from sales where id = new.sale_id;
        if weekly_format() then
          if not found or s.mode <> 'timed' or s.closes_at is null then
            raise exception 'not_ready:choose the weekly auction it will be offered in';
          end if;
          -- its times are the auction's, whatever the form sent: bidding opens when the auction opens
          new.live_state := null;
          new.starts_at := s.starts_at;
          new.ends_at := s.closes_at + make_interval(secs => (greatest(coalesce(new.sale_order, 1), 1) - 1) * s.gap_seconds);
          if s.closes_at <= now() + interval '24 hours' or new.ends_at <= now() + interval '24 hours' then
            raise exception 'not_ready:that auction closes within a day, which is too little time to bid. Choose a later week';
          end if;
          if char_length(trim(coalesce(s.auctioneer, ''))) < 3 then
            raise exception 'not_ready:name the auctioneer for that auction (Admin, Sales): their name shows on every listing in it while bidding is open';
          end if;
          -- the estimate is optional here, but one that's shown has both ends and its grounds on file (Terms s 3)
          if new.estimate_low is not null or new.estimate_high is not null then
            if new.estimate_low is null or new.estimate_high is null then
              raise exception 'not_ready:give the estimate''s low and high ends, or leave both empty';
            end if;
            select estimate_basis into v_basis from lot_private where lot_id = new.id;
            if char_length(trim(coalesce(v_basis, ''))) < 20 then
              raise exception 'not_ready:write down what the estimate is based on (recent sales of similar vehicles, a price guide). It''s kept on file, not shown';
            end if;
          end if;
        else
          if not found or s.mode <> 'live' then
            raise exception 'not_ready:choose the live auction it will be offered in';
          end if;
          if s.live_status = 'ended' then
            raise exception 'not_ready:that live auction has finished. Choose a later one';
          end if;
          if new.estimate_low is null or new.estimate_high is null then
            raise exception 'not_ready:add the auction estimate (low and high)';
          end if;
          select estimate_basis into v_basis from lot_private where lot_id = new.id;
          if char_length(trim(coalesce(v_basis, ''))) < 20 then
            raise exception 'not_ready:write down what the estimate is based on (recent sales of similar vehicles, a price guide). It''s kept on file, not shown';
          end if;
        end if;
      end if;
      select coalesce((value->>'require_checks')::boolean, true) into v_req from settings where key = 'selling';
      if coalesce(v_req, true) then
        if new.seller_id is null or not exists (select 1 from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed') then
          if v_platform then
            raise exception 'not_ready:the seller hasn''t confirmed the listing and accepted the seller terms';
          end if;
          raise exception 'not_ready:the seller hasn''t signed the agency agreement';
        end if;
        if not v_platform then
          -- the appointment is the seller's written authority to sell: 90 days from signing, or 30 days after either side
          -- gives notice (seller agreement ss 1, 8). The auction must fall inside it, relisted or not.
          select max(coalesce(ends_at, signed_at + interval '90 days')), bool_or(notice_at is not null) into v_auth_end, v_notice
            from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed';
          v_sale_at := coalesce((select starts_at from sales where id = new.sale_id and mode = 'live'), new.ends_at);
          if v_auth_end is not null and v_sale_at is not null and v_sale_at >= v_auth_end then
            if coalesce(v_notice, false) then
              raise exception 'not_ready:the seller''s appointment ends on % (after 30 days'' notice), before this auction on %. Choose an earlier auction, or don''t list it',
                to_char(v_auth_end at time zone 'Australia/Brisbane', 'FMDD Mon YYYY'), to_char(v_sale_at at time zone 'Australia/Brisbane', 'FMDD Mon YYYY');
            end if;
            raise exception 'not_ready:the seller''s authority to sell ends on % (90 days after they signed), before this auction on %. Ask them to sign the agreement again',
              to_char(v_auth_end at time zone 'Australia/Brisbane', 'FMDD Mon YYYY'), to_char(v_sale_at at time zone 'Australia/Brisbane', 'FMDD Mon YYYY');
          end if;
        end if;
        if not exists (select 1 from profiles where id = new.seller_id and id_status = 'verified') then
          raise exception 'not_ready:the seller hasn''t verified their ID';
        end if;
        if (select ownership_checked_at from lot_private where lot_id = new.id) is null then
          raise exception 'not_ready:ownership papers haven''t been checked';
        end if;
        if coalesce(new.vin, '') = '' or new.ppsr_checked_at is null then
          raise exception 'not_ready:add the VIN and the PPSR search result';
        end if;
        if new.write_off_status = 'unknown' then
          raise exception 'not_ready:record the written-off check result (from the PPSR search)';
        end if;
        if new.registration is null then
          raise exception 'not_ready:say whether the vehicle is registered or unregistered';
        end if;
        if new.registration = 'registered' and new.write_off_status = 'statutory' then
          raise exception 'not_ready:a statutory write-off can never be registered. List it as unregistered (parts or recycling only)';
        end if;
        if new.registration = 'registered' and (coalesce(new.rego_plate, '') = '' or new.rego_state is null or new.rego_expiry is null) then
          raise exception 'not_ready:add the rego plate, state and expiry date';
        end if;
        if new.registration = 'registered' and new.rego_expiry < current_date then
          raise exception 'not_ready:the registration has expired. Renew it, or list the vehicle as unregistered';
        end if;
        if new.runs is null then
          raise exception 'not_ready:say whether it starts and drives (or that it wasn''t tested)';
        end if;
        -- a truck's GVM decides the licence its buyer needs and the certificate its state asks for
        if new.category in ('trucks', 'buses') and new.gvm_kg is null then
          raise exception 'not_ready:add the GVM (gross vehicle mass, from the compliance plate). It decides the licence a buyer needs to drive it away and the certificate the state asks for';
        end if;
        if new.collect_from = 'seller' then
          if coalesce(new.suburb, '') = '' or coalesce(new.postcode, '') = '' then
            raise exception 'not_ready:add the suburb and postcode where it is kept (the listing shows the suburb, never the street)';
          end if;
          if coalesce((select seller_address from lot_private where lot_id = new.id), '') = '' then
            raise exception 'not_ready:add the address where it is kept (given only to a buyer with a confirmed viewing or collection)';
          end if;
        else
          if new.depot_id is null or not exists (select 1 from depots where id = new.depot_id and active) then
            raise exception 'not_ready:choose the depot the buyer collects it from';
          end if;
          if new.transport_fee is null then
            raise exception 'not_ready:enter the transport amount (the pickup from the seller to the depot, from the transport quote)';
          end if;
          if coalesce((select seller_address from lot_private where lot_id = new.id), '') = '' then
            raise exception 'not_ready:add the pickup address (where our transport partner collects it)';
          end if;
        end if;
        if new.statutory_warranty is null then
          raise exception 'not_ready:say whether a statutory warranty applies (it must be stated before bidding opens)';
        end if;
        select array_agg(k) into v_missing from unnest(listing_check_keys()) k where not (k = any(new.verified));
        if v_missing is not null then
          raise exception 'not_ready:tick every listing check against the seller''s photos, video and records (still to do: %)', array_to_string(v_missing, ', ');
        end if;
        if new.stolen_clear is false then
          raise exception 'not_ready:the PPSR shows this vehicle as stolen. Do not list it; contact the police';
        end if;
        -- the day it's sold: a live auction's day, a timed auction's close
        v_day := coalesce((select ((case when mode = 'timed' and closes_at is not null then closes_at else starts_at end) at time zone 'Australia/Brisbane')::date
                             from sales where id = new.sale_id),
                          (new.ends_at at time zone 'Australia/Brisbane')::date, v_today);
        v_exempt := coalesce(new.roadworthy_note, '') ~* '^\s*exempt';
        -- New South Wales: sold without plates, the reason is shown with it
        if upper(coalesce(new.state, '')) = 'NSW' and new.registration = 'unregistered'
           and char_length(trim(coalesce(new.plates_note, ''))) < 10 then
          raise exception 'not_ready:in New South Wales a vehicle sold without number plates needs the reason shown with it. Say why it has none (for example: registration expired in March, plates handed in, receipt on file)';
        end if;
        -- the certificate the state needs: to transfer the registration, or (New South Wales) to auction it with plates on
        if new.registration = 'registered' then
          v_cert := roadworthy_needed(case when upper(coalesce(new.state, '')) = 'NSW' then 'NSW' else coalesce(new.rego_state, new.state) end,
                                      new.year, new.category, new.gvm_kg);
          if v_cert = 'inspection report' and new.roadworthy_issued_on is null and not v_exempt then
            raise exception 'not_ready:in New South Wales a vehicle can''t be auctioned with its plates on unless a current inspection report is shown with it. Record the report''s date and add a photo of the report to the listing; or start the roadworthy note with "Exempt" if the registration was first issued or renewed within 90 days of the auction; or list it without plates (unregistered)';
          end if;
          if v_cert is not null and new.roadworthy_issued_on is null and not v_exempt then
            raise exception 'not_ready:a vehicle registered in % needs a current % before the registration can be transferred. Record the date on the seller''s certificate, start the roadworthy note with "Exempt" and say why, or list it as unregistered',
              coalesce(new.rego_state, new.state), v_cert;
          end if;
          if new.roadworthy_issued_on is not null then
            if new.roadworthy_issued_on > v_today then
              raise exception 'not_ready:the certificate date is in the future';
            end if;
            if v_cert = 'roadworthy certificate' and new.roadworthy_issued_on <= v_day - 30 then
              raise exception 'not_ready:a Victorian roadworthy certificate must be issued less than 30 days before the sale (the auction is on %). Ask the seller for a new one',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
            if v_cert = 'safety certificate' and new.roadworthy_issued_on < (v_day - interval '2 months')::date then
              raise exception 'not_ready:a Queensland safety certificate from a private seller lasts 2 months, so this one won''t be current at the auction on %. Ask the seller for a new one',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
            if v_cert = 'certificate of inspection' and new.roadworthy_issued_on < (v_day - interval '12 months')::date then
              raise exception 'not_ready:a Queensland certificate of inspection lasts 12 months, so this one won''t be current at the auction on %. Ask the seller for a new one',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
            if v_cert = 'inspection report' and new.roadworthy_issued_on < v_day - 42 then
              raise exception 'not_ready:a New South Wales inspection report must be issued within 42 days before the auction (it is on %). Ask the seller for a new one, or list it without plates',
                to_char(v_day, 'FMDD Mon YYYY');
            end if;
          end if;
        end if;
        if not v_platform then
          -- the appointment on the approved form (Form 9): signed by the seller, countersigned by us, and their copy sent,
          -- before we act on it (MDCA Act ss 81, 83, 84)
          select * into v_ag from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed' order by signed_at desc limit 1;
          if v_ag.appointment is null then
            raise exception 'not_ready:the seller hasn''t signed the appointment form (Form 9). Send them their agreement link to sign it';
          end if;
          if v_ag.countersigned_at is null then
            raise exception 'not_ready:countersign the seller''s appointment (Form 9) for Tyrebiter, on this vehicle''s admin page';
          end if;
          if v_ag.copy_sent_at is null then
            raise exception 'not_ready:send the seller their signed copy of the appointment (Form 9) from this vehicle''s admin page. They must have it before we act';
          end if;
        end if;
      end if;
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 12. Our team's view of a listing: every purchase from it
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_listing(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; pr lot_private%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  select * into pr from lot_private where lot_id = p_lot;
  return jsonb_build_object(
    'lot', to_jsonb(l) - 'search',
    'private', jsonb_build_object('reserve_price', pr.reserve_price, 'withdrawn_reason', pr.withdrawn_reason,
      'withdrawn_by', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name) from profiles p where p.id = pr.withdrawn_by)),
    'seller', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
        'member_name', (select n.name from member_names n where n.user_id = p.id), 'authenticated_at', p.authenticated_at, 'suspended', p.suspended,
        'balance', (select coalesce(sum(e.amount), 0) from balance_entries e where e.user_id = p.id),
        'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'status', s.status) from stores s where s.owner_id = p.id order by s.created_at desc limit 1),
        'listed_year', (select count(*) from lots x where x.seller_id = p.id and x.published_at > now() - interval '12 months'))
      from profiles p where p.id = l.seller_id),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.path, 'sort', ph.sort) order by ph.sort, ph.id) from lot_photos ph where ph.lot_id = p_lot), '[]'::jsonb),
    'fees', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'amount', f.amount, 'gst', f.gst, 'status', f.status, 'reason', f.reason,
        'plan', f.plan, 'paid_at', f.paid_at, 'refunded_at', f.refunded_at, 'dealer', f.dealer, 'given', f.given_by is not null,
        'given_by', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name) from profiles p where p.id = f.given_by),
        'paid_by', case when f.stripe_payment_intent like 'balance:%' then 'balance' when f.stripe_payment_intent is not null then 'card' end) order by f.paid_at, f.id)
      from listing_fees f where f.lot_id = p_lot), '[]'::jsonb),
    'balance', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'note', e.note, 'created_at', e.created_at) order by e.created_at, e.id)
      from balance_entries e where e.lot_id = p_lot), '[]'::jsonb),
    'bidders', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.bidder_id, 'max', m.max_amount, 'first_set_at', m.first_set_at,
        'first_name', p.first_name, 'last_name', p.last_name, 'mobile', p.mobile, 'email', p.email,
        'member_name', (select n.name from member_names n where n.user_id = m.bidder_id), 'leading', m.bidder_id = l.leader_id) order by m.max_amount desc, m.first_set_at)
      from max_bids m left join profiles p on p.id = m.bidder_id where m.lot_id = p_lot), '[]'::jsonb),
    'removed', coalesce((select jsonb_agg(jsonb_build_object('bidder', (select n.name from member_names n where n.user_id = r.bidder_id),
        'first_name', p.first_name, 'last_name', p.last_name, 'max', r.max_amount, 'reason', r.reason, 'created_at', r.created_at) order by r.created_at desc)
      from bid_removals r left join profiles p on p.id = r.bidder_id where r.lot_id = p_lot), '[]'::jsonb),
    'watchers', (select count(*) from watchlist w where w.lot_id = p_lot),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'answer', q.answer, 'status', q.status,
        'created_at', q.created_at, 'answered_at', q.answered_at, 'asker', (select n.name from member_names n where n.user_id = q.user_id)) order by q.created_at desc, q.id desc)
      from lot_questions q where q.lot_id = p_lot), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'details', r.details, 'status', r.status, 'created_at', r.created_at,
        'email', (select p.email from profiles p where p.id = r.user_id)) order by r.created_at desc, r.id desc)
      from reports r where r.lot_id = p_lot), '[]'::jsonb),
    'corrections', coalesce((select jsonb_agg(jsonb_build_object('label', c.label, 'before', c.before, 'after', c.after, 'created_at', c.created_at) order by c.created_at desc, c.id desc)
      from lot_corrections c where c.lot_id = p_lot), '[]'::jsonb),
    'sale', (select jsonb_build_object('id', i.id, 'ref', i.ref, 'status', i.status, 'price', i.price, 'quantity', i.quantity, 'sold_via', i.sold_via, 'created_at', i.created_at,
        'buyer_says_paid_at', i.buyer_says_paid_at, 'seller_paid_at', i.seller_paid_at,
        'buyer', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
          'member_name', (select n.name from member_names n where n.user_id = p.id)) from profiles p where p.id = i.buyer_id))
      from invoices i where i.lot_id = p_lot order by i.created_at desc, i.id desc limit 1),
    -- every purchase from a Buy Now only listing (migration 89), newest first, as the sale above is the latest
    'sales', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'status', i.status, 'price', i.price, 'quantity', i.quantity,
        'created_at', i.created_at, 'buyer_says_paid_at', i.buyer_says_paid_at,
        'buyer', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
          'member_name', (select n.name from member_names n where n.user_id = p.id)) from profiles p where p.id = i.buyer_id)) order by i.created_at desc, i.id desc)
      from invoices i where i.lot_id = p_lot), '[]'::jsonb),
    'problems', coalesce((select jsonb_agg(jsonb_build_object('id', sp.id, 'reason', sp.reason, 'note', sp.note, 'status', sp.status, 'created_at', sp.created_at,
        'decision_note', sp.decision_note) order by sp.created_at desc, sp.id desc) from sale_problems sp where sp.lot_id = p_lot), '[]'::jsonb),
    -- what it has, against what it shows, and the free promotions given it (migration 83)
    'has', listing_entitled(p_lot));
end $$;

-- the columns a stock file's row writes are List an item's (ListItem.ListingRow's keys, held by the API's test): how many
-- is one of them now (always one from a stock file: an asking price is one thing)
create or replace function public.stock_row_columns() returns text[]
language sql immutable set search_path = public as $$
  select array['method', 'asking_price', 'near_offer', 'show_phone', 'category', 'kind', 'vehicle_type', 'backdrop', 'title', 'subtitle',
    'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg',
    'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'suburb', 'state', 'postcode', 'start_price',
    'buy_now_price', 'quantity', 'run_days', 'end_hour', 'pickup', 'shipping', 'ship_arrange', 'pay_methods', 'pay_note']
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 13. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.lot_buynow_closed() from public, anon, authenticated;
revoke execute on function public.lot_buynow_rules() from public, anon, authenticated;
