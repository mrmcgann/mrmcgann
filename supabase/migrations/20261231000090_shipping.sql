-- Shipping, the Trade Me way (Rory, 21 December 2026: "Shipping like Trademes"; register section 44).
--
--  1. A listing's shipping, as Trade Me's sell process sets it: free shipping Australia-wide, up to ten shipping costs the
--     seller names (it was six), or "I'll arrange shipping later"; and on a Buy Now only listing of more than one, whether
--     a shipping cost is charged for each item or once for the order (Trade Me's "Charge per item" or "Charge per order").
--     A buyer who must pick it up has no shipping to choose.
--  2. The buyer chooses how they'll get it when they buy, as Trade Me asks at Buy Now: pick-up, or one of the seller's
--     shipping options, with the address to send it to. An auction's winner (and an accepted offer's buyer) chooses on
--     their purchase page straight after, Trade Me's way for a sale paid off site. A listing whose only way is pick-up is
--     recorded as pick-up. Once chosen it doesn't change.
--  3. The purchase keeps the choice, the shipping and so the total to pay the seller. A seller who arranges shipping later
--     sends the buyer the cost from My listings (Trade Me's "Send shipping costs"). Only the seller sees the buyer's
--     address (and our team, if something goes wrong); the seller's own street address goes to a buyer picking it up.
--  4. The sale's notices say how it's getting to the buyer and the total (sale_seller_text() = sellerPayLine() in
--     src/lib/shipping.ts).
-- Nothing changes what Tyrebiter charges: the success fee on parts is on the price, as it was.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The listing
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists ship_free boolean not null default false;
alter table public.lots add column if not exists ship_per text not null default 'item';
alter table public.lots drop constraint if exists lots_ship_per_check;
alter table public.lots add constraint lots_ship_per_check check (ship_per in ('item', 'order'));
-- up to ten shipping costs (Trade Me's), each named and priced
alter table public.lots drop constraint if exists lots_shipping_check;
alter table public.lots add constraint lots_shipping_check check (jsonb_typeof(shipping) = 'array' and jsonb_array_length(shipping) <= 10);
create or replace function public.shipping_ok(p jsonb) returns boolean
language sql immutable as $$
  select coalesce(jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 10 and not exists (
    select 1 from jsonb_array_elements(p) e
     where jsonb_typeof(e) <> 'object' or char_length(trim(coalesce(e->>'label', ''))) not between 2 and 40
        or coalesce(jsonb_typeof(e->'cost'), '') <> 'number' or (e->>'cost')::numeric < 0 or (e->>'cost')::numeric > 20000), false)
$$;
-- free shipping is one way on its own (Trade Me's choice of one): no costs, nothing to arrange
alter table public.lots drop constraint if exists lots_ship_free_alone;
alter table public.lots add constraint lots_ship_free_alone check (not ship_free or (jsonb_array_length(shipping) = 0 and not ship_arrange));

-- what a marketplace listing needs to go live: with no pick-ups, a way to ship it
create or replace function public.lot_market_listing() returns trigger
language plpgsql set search_path = public as $$
begin
  if platform_mode() and new.status in ('live', 'scheduled') and (tg_op = 'INSERT' or old.status = 'draft')
     and current_user in ('authenticated', 'service_role', 'anon') then
    if char_length(trim(coalesce(new.title, ''))) < 5 then
      raise exception 'not_ready:give it a title (at least 5 characters)';
    end if;
    if char_length(trim(coalesce(new.suburb, ''))) < 2 or coalesce(new.state, '') = '' or coalesce(new.postcode, '') !~ '^[0-9]{4}$' then
      raise exception 'not_ready:add the suburb, state and postcode where it is (the listing shows the suburb, never the street)';
    end if;
    if coalesce(new.start_price, 0) < 1 then
      raise exception 'not_ready:set a starting price of at least $1';
    end if;
    if new.pickup = 'none' and jsonb_array_length(new.shipping) = 0 and not new.ship_arrange and not new.ship_free then
      raise exception 'not_ready:with no pick-ups, offer shipping (free, your shipping costs, or shipping you''ll arrange later)';
    end if;
    if new.category = any (parts_categories()) and new.condition is null then
      raise exception 'not_ready:say whether it''s new or used';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.lot_market_listing() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The ways a buyer can get it, as the listing offers them, in its order: pick-up, free shipping, each shipping cost,
--    then shipping the seller prices after the sale. Each has its key (what a buyer sends), its kind, its words (the
--    same as src/lib/shipping.ts: pickupFrom(), SHIP_WORDS), its cost (null for later) and, on a Buy Now only listing of
--    more than one, whether that cost is each item's or the order's. Public: what the listing already says, read with
--    the caller's own rights.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_delivery_choices(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x.c order by x.o), '[]'::jsonb) from (
    select 0 o, jsonb_build_object('key', 'pickup', 'kind', 'pickup',
             'label', 'Pick-up from ' || coalesce(nullif(concat_ws(', ', nullif(btrim(l.suburb), ''), nullif(l.state, '')), ''), 'the seller'), 'cost', 0) c
     where l.pickup <> 'none'
    union all
    select 1, jsonb_build_object('key', 'free', 'kind', 'free', 'label', 'Free shipping Australia-wide', 'cost', 0)
     where l.ship_free and l.pickup <> 'must'
    union all
    select 1 + e.n, jsonb_build_object('key', 'ship:' || (e.n - 1), 'kind', 'ship', 'label', btrim(e.v->>'label'), 'cost', (e.v->>'cost')::numeric,
             'per', case when l.method = 'buynow' and l.quantity > 1 then l.ship_per end)
      from jsonb_array_elements(case when l.pickup = 'must' or l.ship_free then '[]'::jsonb else coalesce(l.shipping, '[]'::jsonb) end) with ordinality e(v, n)
    union all
    select 100, jsonb_build_object('key', 'later', 'kind', 'later', 'label', 'Shipping arranged after the sale', 'cost', null)
     where l.ship_arrange and not l.ship_free and l.pickup <> 'must'
  ) x
$$;

-- one of them, chosen, with what its shipping comes to for how many (shipTotal() in src/lib/shipping.ts): each item's,
-- once for the order, nothing for pick-up or free shipping, or null while the seller is to send it
create or replace function public.lot_delivery_pick(l public.lots, p_key text, p_quantity int) returns jsonb
language plpgsql stable set search_path = public as $$
declare v jsonb; v_q int := greatest(coalesce(p_quantity, 1), 1);
begin
  select e.c into v from jsonb_array_elements(lot_delivery_choices(l)) e(c) where e.c->>'key' = p_key;
  if v is null then raise exception 'delivery_pick:choose how you''ll get it, from the seller''s options'; end if;
  return v || jsonb_build_object('shipping', case when v->>'kind' = 'later' then null
    when v->>'per' = 'item' then round((v->>'cost')::numeric * v_q, 2) else round((v->>'cost')::numeric, 2) end);
end $$;

-- the address to send it to, tidied and checked (shipToProblem() and cleanShipTo() in src/lib/shipping.ts say the same)
create or replace function public.ship_to_clean(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare v_name text; v_line1 text; v_line2 text; v_suburb text; v_state text; v_post text;
  t constant text := '\s+';
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'ship_to:add the name to send it to'; end if;
  v_name := left(btrim(regexp_replace(coalesce(p->>'name', ''), t, ' ', 'g')), 80);
  v_line1 := left(btrim(regexp_replace(coalesce(p->>'line1', ''), t, ' ', 'g')), 120);
  v_line2 := left(btrim(regexp_replace(coalesce(p->>'line2', ''), t, ' ', 'g')), 120);
  v_suburb := left(btrim(regexp_replace(coalesce(p->>'suburb', ''), t, ' ', 'g')), 60);
  v_state := upper(btrim(coalesce(p->>'state', '')));
  v_post := btrim(coalesce(p->>'postcode', ''));
  if char_length(v_name) < 2 then raise exception 'ship_to:add the name to send it to'; end if;
  if char_length(v_line1) < 3 then raise exception 'ship_to:add the street address'; end if;
  if char_length(v_suburb) < 2 then raise exception 'ship_to:add the suburb'; end if;
  if v_state not in ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA') then raise exception 'ship_to:choose the state'; end if;
  if v_post !~ '^[0-9]{4}$' then raise exception 'ship_to:add the 4-digit postcode'; end if;
  return jsonb_strip_nulls(jsonb_build_object('name', v_name, 'line1', v_line1, 'line2', nullif(v_line2, ''), 'suburb', v_suburb,
    'state', v_state, 'postcode', v_post));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The purchase keeps how the buyer's getting it: the choice as it was (its words and cost), the shipping it comes to
--    (null until known: shipping the seller is to price), where to send it, and the seller's cost and note when they
--    send one. The buyer reads their own row; the seller sees them through sale_contacts().
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.invoices add column if not exists delivery jsonb;
alter table public.invoices add column if not exists delivery_at timestamptz;
alter table public.invoices add column if not exists shipping numeric(10, 2);
alter table public.invoices drop constraint if exists invoices_shipping_check;
alter table public.invoices add constraint invoices_shipping_check check (shipping is null or shipping between 0 and 200000);
alter table public.invoices add column if not exists ship_to jsonb;
alter table public.invoices add column if not exists ship_note text;
alter table public.invoices drop constraint if exists invoices_ship_note_check;
alter table public.invoices add constraint invoices_ship_note_check check (ship_note is null or char_length(ship_note) <= 120);
alter table public.invoices add column if not exists ship_sent_at timestamptz;
-- the buyer's last address, to fill in their next purchase
create index if not exists invoices_buyer_ship_to on public.invoices (buyer_id, created_at desc) where ship_to is not null;

create or replace function public.invoice_delivery_set(p_invoice uuid, p_choice jsonb, p_ship_to jsonb) returns void
language sql security definer set search_path = public as $$
  update invoices set delivery = p_choice - 'shipping', shipping = (p_choice->>'shipping')::numeric,
      ship_to = case when p_choice->>'kind' = 'pickup' then null else p_ship_to end, delivery_at = now()
   where id = p_invoice
$$;

-- a sale from a listing whose only way is pick-up is a pick-up: nothing to choose
create or replace function public.invoice_delivery_default() returns trigger
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if new.pay_method = 'direct' and new.delivery is null then
    select lot_delivery_choices(l) into v from lots l where l.id = new.lot_id;
    if jsonb_array_length(coalesce(v, '[]'::jsonb)) = 1 and v->0->>'kind' = 'pickup' then
      new.delivery := v->0; new.shipping := 0; new.delivery_at := now();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists invoice_delivery_default on public.invoices;
create trigger invoice_delivery_default before insert on public.invoices for each row execute function public.invoice_delivery_default();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The sale's words: how the buyer's getting it, in the seller's notices (sellerDeliverySaid() and sellerPayLine() in
--    src/lib/shipping.ts say the same)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.delivery_seller_said(p_delivery jsonb) returns text
language sql immutable set search_path = public as $$
  select case p_delivery->>'kind'
    when 'pickup' then 'They''ll pick it up from you.'
    when 'free' then 'They chose free shipping. Their address is in your seller dashboard.'
    when 'ship' then 'They chose shipping: ' || (p_delivery->>'label') || '. Their address is in your seller dashboard.'
    when 'later' then 'They want it shipped: send them the cost from your seller dashboard, where you''ll find their address.'
    else 'They''ll choose on their purchase page how they get it, pick-up or your shipping, and we''ll tell you.' end
$$;

create or replace function public.sale_seller_text(p_price numeric, p_delivery jsonb, p_shipping numeric) returns text
language sql immutable set search_path = public as $$
  select 'The buyer pays you the ' || billing_money(p_price + case when p_delivery->>'kind' = 'ship' then coalesce(p_shipping, 0) else 0 end) || ' directly'
    || case when p_delivery->>'kind' = 'ship' and coalesce(p_shipping, 0) > 0
            then ' (' || billing_money(p_price) || ' plus ' || billing_money(p_shipping) || ' shipping)' else '' end
    || ', into the account in your seller dashboard, where you''ll also find their name and number. ' || delivery_seller_said(p_delivery)
    || ' Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call '
    || 'saying it''s been paid.'
$$;

-- the buyer's email (only) carries the seller's details, and the seller's the buyer's: for the pick-up or the delivery
create or replace function public.sale_contact_meta(p_user uuid, p_role text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p record; v_name text; v_mobile text; v_email text;
begin
  select pr.first_name, pr.last_name, pr.company_name, case when pr.mobile_verified then pr.mobile end mobile, coalesce(nullif(pr.email, ''), u.email) email
    into p from profiles pr left join auth.users u on u.id = pr.id where pr.id = p_user;
  if not found then return '{}'::jsonb; end if;
  v_name := nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '');
  v_mobile := nullif(regexp_replace(coalesce(p.mobile, ''), '^(04[0-9]{2})([0-9]{3})([0-9]{3})$', '\1 \2 \3'), '');
  v_email := nullif(trim(coalesce(p.email, '')), '');
  return jsonb_strip_nulls(jsonb_build_object(
    'email_extra', case when p_role = 'buyer' then 'Your buyer' else 'The seller' end || ', to sort out the payment and the pick-up or delivery:'
      || E'\n' || coalesce(v_name, 'Their name isn''t on their account') || case when coalesce(p.company_name, '') <> '' then ' (' || p.company_name || ')' else '' end
      || case when v_mobile is not null then E'\n' || 'Mobile: ' || v_mobile else '' end
      || case when v_email is not null then E'\n' || 'Email: ' || v_email || E'\n' || 'Reply to this email and it goes straight to them.' else '' end,
    'reply_to', v_email));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Buying, with how they'll get it: checked before anything's bought (one of the listing's ways, and an address to
--    send it to unless it's picked up). A client that doesn't send it (the first website, the Expo app) buys as before,
--    and the buyer chooses on their purchase page.
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.buy_now(bigint, int);
create or replace function public.buy_now(p_lot bigint, p_quantity int default 1, p_delivery text default null, p_ship_to jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_inv uuid; v_q int := coalesce(p_quantity, 1); v_left int; v_out boolean;
  v_total numeric; v_choice jsonb; v_to jsonb; v_d jsonb; v_ship numeric;
begin
  if live_only() then raise exception 'buy_now_unavailable'; end if;
  -- an auction's Buy Now (one, and it closes the auction): as it always was, with how they'll get it
  if not exists (select 1 from lots where id = p_lot and method = 'buynow') then
    if v_q <> 1 then raise exception 'buy_now_quantity:there''s only one of these'; end if;
    if p_delivery is not null then
      select * into l from lots where id = p_lot;
      if found then
        v_choice := lot_delivery_pick(l, p_delivery, 1);
        if v_choice->>'kind' <> 'pickup' then v_to := ship_to_clean(p_ship_to); end if;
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
  if l.status <> 'live' or l.ends_at <= now() or (l.starts_at is not null and l.starts_at > now()) or v_left < 1 then
    raise exception 'buy_now_closed:it''s sold out, or the listing has closed';
  end if;
  if v_q < 1 or v_q > 1000 then raise exception 'buy_now_quantity:choose how many, from 1 to %', v_left; end if;
  if v_q > v_left then
    raise exception 'buy_now_left:%', case when v_left = 1 then 'there''s only 1 left' else 'there are only ' || v_left || ' left' end;
  end if;
  if p_delivery is not null then
    v_choice := lot_delivery_pick(l, p_delivery, v_q);
    if v_choice->>'kind' <> 'pickup' then v_to := ship_to_clean(p_ship_to); end if;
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
    -- soldFromListingLine() in src/lib/marketplace.ts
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
revoke execute on function public.buy_now(bigint, int, text, jsonb) from public, anon;
grant execute on function public.buy_now(bigint, int, text, jsonb) to authenticated, service_role;

-- the buyer chooses on their purchase page: an auction's winner, an accepted offer's buyer, or a purchase made without a
-- choice. Once; the seller hears how, and the total.
create or replace function public.purchase_delivery(p_invoice uuid, p_delivery text, p_ship_to jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i record; l lots%rowtype; v_choice jsonb; v_to jsonb; v_ship numeric;
begin
  select inv.* into i from invoices inv where inv.id = p_invoice for update;
  if not found or i.buyer_id is distinct from (select auth.uid()) or i.pay_method <> 'direct' then raise exception 'not_found'; end if;
  if i.status = 'cancelled' then raise exception 'delivery_pick:this sale has been cancelled'; end if;
  if i.status = 'paid' then raise exception 'delivery_pick:it''s already paid for: sort out how you get it with the seller'; end if;
  if i.delivery is not null then raise exception 'delivery_pick:you''ve already chosen how you''ll get it: ask the seller if it needs to change'; end if;
  select * into l from lots where id = i.lot_id;
  v_choice := lot_delivery_pick(l, p_delivery, i.quantity);
  if v_choice->>'kind' <> 'pickup' then v_to := ship_to_clean(p_ship_to); end if;
  perform invoice_delivery_set(p_invoice, v_choice, v_to);
  v_ship := (v_choice->>'shipping')::numeric;
  if l.seller_id is not null then
    perform queue_notice(l.seller_id, 'seller', 'How your buyer''s getting the ' || l.title,
      delivery_seller_said(v_choice) || ' They pay you ' || billing_money(i.price + case when v_choice->>'kind' = 'ship' then coalesce(v_ship, 0) else 0 end)
      || case when v_choice->>'kind' = 'ship' and coalesce(v_ship, 0) > 0
              then ' (' || billing_money(i.price) || ' plus ' || billing_money(v_ship) || ' shipping)' else '' end || '.',
      '/sell/dashboard', 'delivery:' || p_invoice);
  end if;
  return sale_contacts(p_invoice);
end $$;
revoke execute on function public.purchase_delivery(uuid, text, jsonb) from public, anon;
grant execute on function public.purchase_delivery(uuid, text, jsonb) to authenticated, service_role;

-- the seller sends the shipping cost for shipping they arrange after the sale (Trade Me's "Send shipping costs"), and can
-- change it until the sale's paid; the buyer hears each one
create or replace function public.seller_send_shipping(p_invoice uuid, p_amount numeric, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i record; v_note text := nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), 200), '');
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) or i.pay_method <> 'direct' then raise exception 'not_found'; end if;
  if i.status = 'cancelled' then raise exception 'ship_cost:this sale has been cancelled'; end if;
  if i.status = 'paid' then raise exception 'ship_cost:this sale''s already paid'; end if;
  if coalesce(i.delivery->>'kind', '') <> 'later' then raise exception 'ship_cost:you send a shipping cost only when the buyer asked you to arrange shipping'; end if;
  if p_amount is null or p_amount < 0 or p_amount > 20000 or p_amount <> round(p_amount, 2) then
    raise exception 'ship_cost:enter the shipping cost, from $0 to $20,000';
  end if;
  if char_length(coalesce(v_note, '')) > 120 or has_contact_details(coalesce(v_note, '')) then
    raise exception 'ship_cost:keep the note to 120 characters, with no phone numbers, emails or websites';
  end if;
  if i.shipping is not distinct from p_amount and i.ship_note is not distinct from v_note then return sale_contacts(p_invoice); end if;
  update invoices set shipping = p_amount, ship_note = v_note, ship_sent_at = now() where id = p_invoice;
  perform queue_notice(i.buyer_id, 'account', 'Shipping for the ' || i.title || ': ' || billing_money(p_amount),
    'The seller has sent the shipping cost: ' || billing_money(p_amount) || coalesce(' (' || v_note || ')', '') || '. With the price, that''s '
    || billing_money(i.price + p_amount) || ' in all: pay them into the account on your purchase page.',
    '/account/invoices/' || p_invoice, 'ship-cost:' || p_invoice || ':' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  return sale_contacts(p_invoice);
end $$;
revoke execute on function public.seller_send_shipping(uuid, numeric, text) from public, anon;
grant execute on function public.seller_send_shipping(uuid, numeric, text) to authenticated, service_role;

-- paying: the total is the price and any shipping that's known
create or replace function public.buyer_says_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  select inv.*, l.title, l.id lot into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or i.buyer_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' or i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  if i.buyer_says_paid_at is not null then return false; end if;
  update invoices set buyer_says_paid_at = now() where id = p_invoice;
  perform queue_seller_notice(i.lot, 'The buyer says they''ve paid for the ' || i.title,
    'They say they''ve sent the ' || billing_money(i.price + coalesce(i.shipping, 0)) || ' (reference ' || i.ref || '). Check your bank account: once the money '
    || 'is there (not just a screenshot or an email), confirm it in your seller dashboard and arrange the pick-up or send it.',
    '/sell/dashboard', 'buyer-says-paid:' || p_invoice);
  return true;
end $$;

create or replace function public.seller_confirm_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' then raise exception 'not_direct'; end if;
  if i.status = 'paid' then return false; end if;
  if i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  update invoices set status = 'paid', balance_paid_at = now() where id = p_invoice;
  update sale_problems set status = 'rejected', decided_at = now(), decision_note = 'The seller confirmed the payment'
   where invoice_id = p_invoice and status = 'open';
  perform queue_notice(i.buyer_id, 'account', 'Paid: the ' || i.title || ' is yours',
    'The seller has confirmed your payment of ' || billing_money(i.price + coalesce(i.shipping, 0)) || '. '
    || case when i.delivery->>'kind' in ('free', 'ship', 'later') then 'They send it to the address you gave.'
            else 'The pickup address is on your purchase page: arrange a time with the seller, and bring your licence.' end,
    '/account/invoices/' || p_invoice, 'direct-paid:' || p_invoice);
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. What each side sees of a sale: how the buyer's getting it, the shipping, the total, where to send it (the seller,
--    the buyer's own, staff); the ways to choose from while the buyer hasn't, with their last address to fill in; and the
--    seller's street address only for a buyer picking it up, once it's paid
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, l.seller_id, l.id lot_id, l.title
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
  if i.status = 'paid' and coalesce(i.delivery->>'kind', 'pickup') = 'pickup' then
    select jsonb_build_object('address', pr.seller_address, 'notes', pr.pickup_notes) into v_pickup from lot_private pr where pr.lot_id = i.lot_id;
  end if;
  if i.delivery is null and me = i.buyer_id and i.status <> 'paid' then
    select lot_delivery_choices(l) into v_choices from lots l where l.id = i.lot_id;
    select x.ship_to into v_last from invoices x where x.buyer_id = i.buyer_id and x.ship_to is not null order by x.created_at desc limit 1;
  end if;
  return jsonb_build_object('invoice', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', i.title, 'price', i.price, 'due_at', i.due_at, 'status', i.status,
    'quantity', i.quantity, 'unit_price', i.unit_price,
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' else 'staff' end,
    'buyer', case when me = i.seller_id or v_admin then v_buyer end,
    'seller', case when me = i.buyer_id or v_admin then v_seller end,
    'pay', case when me = i.buyer_id or v_admin then v_pay end,
    'pickup', case when me = i.buyer_id or v_admin then v_pickup end,
    -- how they're getting it (migration 90)
    'delivery', i.delivery, 'delivery_at', i.delivery_at, 'shipping', i.shipping, 'ship_note', i.ship_note, 'ship_sent_at', i.ship_sent_at,
    'total', i.price + case when i.delivery->>'kind' in ('ship', 'later') then coalesce(i.shipping, 0) else 0 end,
    'ship_to', i.ship_to, 'choices', v_choices, 'ship_to_last', v_last);
end $$;

-- the member's side of a listing: their last delivery address, to fill in Buy Now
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
    'watch_offer', lot_watch_offer(p_lot),
    -- the address they last had something sent to (migration 90), to fill in how they'll get this one
    'ship_to', (select ship_to from invoices where buyer_id = auth.uid() and ship_to is not null order by created_at desc limit 1))
  where auth.uid() is not null;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The seller's "Sold" notice for an auction, its Buy Now or an accepted offer: the price and any shipping, and how
--    the buyer's getting it (sellerSoldLine() in src/lib/marketplace.ts)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.queue_status_notices(p_limit int default 200) returns int
language plpgsql security definer set search_path = public as $$
declare l record; n int := 0; v_users uuid[]; v_when text; v_plan jsonb; v_platform boolean := platform_mode(); v_d jsonb; v_ship numeric;
begin
  for l in select * from lots where status in ('referred','offers','sold','passed') and notified_status is distinct from status
           order by id limit p_limit for update skip locked loop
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
        -- goes straight to them (migration 64: Trade Me's sale emails); how the buyer's getting it from their purchase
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
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The seller's own columns: free shipping, and each item's or the order's (editing a live listing until the first
--    bid or sale; a stock file's row)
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
                 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone', 'quantity');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, ship_free = coalesce(v_new.ship_free, false), ship_per = coalesce(v_new.ship_per, 'item'),
      pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), quantity = case when l.method = 'buynow' then v_new.quantity else quantity end, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

-- the columns a stock file's row writes are List an item's (ListItem.ListingRow's keys, held by the API's test): free
-- shipping and each item's or the order's are two of them now
create or replace function public.stock_row_columns() returns text[]
language sql immutable set search_path = public as $$
  select array['method', 'asking_price', 'near_offer', 'show_phone', 'category', 'kind', 'vehicle_type', 'backdrop', 'title', 'subtitle',
    'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg',
    'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry', 'suburb', 'state', 'postcode', 'start_price',
    'buy_now_price', 'quantity', 'run_days', 'end_hour', 'pickup', 'shipping', 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note']
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.lot_delivery_pick(public.lots, text, int) from public, anon, authenticated;
revoke execute on function public.ship_to_clean(jsonb) from public, anon, authenticated;
revoke execute on function public.invoice_delivery_set(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.invoice_delivery_default() from public, anon, authenticated;
revoke execute on function public.delivery_seller_said(jsonb) from public, anon, authenticated;
revoke execute on function public.sale_seller_text(numeric, jsonb, numeric) from public, anon, authenticated;
