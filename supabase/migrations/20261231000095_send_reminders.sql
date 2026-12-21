-- Sending it on time (migration 95; register section 49)
--
-- Rory (21 December 2026, "Next" after shipping by destination): a reminder to sellers on the day an item's due to be
-- sent. Trade Me asks its sellers to ship "within a week of receiving payment and the delivery address, unless the listing
-- says otherwise" (Help, "Problems with a trade"), its professional sellers "no later than three days after receiving
-- payment" and, with Ping, "within three working days of notification of payment" (Ping terms 10.1); "If there's a delay
-- with shipping, let the buyer know right away" ("Payment, shipping and pick up"); and if a seller doesn't ship within a
-- week of being paid, the buyer can cancel the trade. Its sold items are filtered by where they're up to ("Payment
-- received", "Goods shipped"), and eBay gives every order a "send-by date". Here (Trade Me's rules, our own reminders):
--   1. every shipped sale has a day it's to be sent by once the seller confirms the payment: the listing's handling time
--      (migration 93), or, where it gives none, a week: 5 business days on the seller's clock (ship_week_days());
--   2. where it's up to (sent, due, due today or late) is worked out on the seller's clock and given to both sides with
--      the sale (sale_contacts()' send_state), for My listings, the purchase page and both apps;
--   3. the seller is reminded at 8 am on the day it's due (unless they confirmed the payment that day), and told at 8 am
--      the next business day if it still isn't marked as sent, once each: ship_send_reminders(), on the clock.
-- The buyer isn't sent anything: their purchase page says when it's late and what to do (ask the seller first, then tell
-- us), as the terms already said.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A week, in business days, and the reminders' marks
-- ---------------------------------------------------------------------------------------------------------------------
-- a listing without a handling time is sent within a week of being paid: 5 business days (SEND_WEEK_DAYS in
-- src/lib/shipping.ts says the same)
create or replace function public.ship_week_days() returns int
language sql immutable as $$ select 5 $$;

alter table public.invoices add column if not exists send_reminded_at timestamptz;
alter table public.invoices add column if not exists send_late_at timestamptz;
-- what's still to be sent, by the day it's due (the clock reads only these)
create index if not exists invoices_send_due on public.invoices (send_by)
  where pay_method = 'direct' and status = 'paid' and sent_at is null and send_by is not null and send_late_at is null;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Where sending it is up to, on the seller's clock
-- ---------------------------------------------------------------------------------------------------------------------
-- 'sent', 'due', 'today' or 'late' for a paid sale that's being sent; null for anything else (a pick-up, a sale not yet
-- paid, or one paid before a day was set)
create or replace function public.ship_send_state(p_status text, p_kind text, p_send_by date, p_sent_at timestamptz, p_state text,
  p_now timestamptz default now()) returns text
language sql stable set search_path = public as $$
  select case when p_status is distinct from 'paid' or coalesce(p_kind, 'pickup') not in ('free', 'ship', 'combine', 'later') then null
              when p_sent_at is not null then 'sent'
              when p_send_by is null then null
              when p_send_by < (p_now at time zone state_tz(p_state))::date then 'late'
              when p_send_by = (p_now at time zone state_tz(p_state))::date then 'today'
              else 'due' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Confirming the payment sets the day, with or without a handling time
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.seller_confirm_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record; v_send date;
begin
  select inv.*, l.title, l.seller_id, l.ship_handling, l.ship_cutoff, l.state lot_state into i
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
  update sale_problems set status = 'rejected', decided_at = now(), decision_note = 'The seller confirmed the payment'
   where invoice_id = p_invoice and status = 'open';
  perform queue_notice(i.buyer_id, 'account', 'Paid: the ' || i.title || ' is yours',
    'The seller has confirmed your payment of ' || billing_money(i.price + coalesce(i.shipping, 0)) || '. '
    || case when i.delivery->>'kind' = 'combine' then 'They send it with your other purchase, to the address you gave'
            when i.delivery->>'kind' in ('free', 'ship', 'later') then 'They send it to the address you gave'
            else 'The pickup address is on your purchase page: arrange a time with the seller, and bring your licence.' end
    || case when i.delivery->>'kind' in ('free', 'ship', 'combine', 'later') then
         coalesce(', by ' || to_char(v_send, 'FMDay FMDD FMMonth'), '') || '.' else '' end,
    '/account/invoices/' || p_invoice, 'direct-paid:' || p_invoice);
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Both sides see where it's up to
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb; v_combine jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, inv.send_by, inv.sent_at, inv.sent_courier, inv.sent_number,
         l.seller_id, l.id lot_id, l.title, l.ship_combine, l.state lot_state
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
    if i.ship_combine is not null then v_combine := ship_combine_with(i.buyer_id, i.seller_id, i.id); end if;
  end if;
  return jsonb_build_object('invoice', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', i.title, 'price', i.price, 'due_at', i.due_at, 'status', i.status,
    'quantity', i.quantity, 'unit_price', i.unit_price,
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' else 'staff' end,
    'buyer', case when me = i.seller_id or v_admin then v_buyer end,
    'seller', case when me = i.buyer_id or v_admin then v_seller end,
    'pay', case when me = i.buyer_id or v_admin then v_pay end,
    'pickup', case when me = i.buyer_id or v_admin then v_pickup end,
    -- how they're getting it (migration 90), and combined shipping (migration 92)
    'delivery', i.delivery, 'delivery_at', i.delivery_at, 'shipping', i.shipping, 'ship_note', i.ship_note, 'ship_sent_at', i.ship_sent_at,
    'total', i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end,
    'ship_to', i.ship_to, 'choices', v_choices, 'ship_to_last', v_last, 'combine', v_combine,
    -- the day it's to be sent by, and when it was sent, with what (migration 93)
    'send_by', i.send_by, 'sent_at', i.sent_at, 'sent_courier', i.sent_courier, 'sent_number', i.sent_number,
    -- where sending it is up to, on the seller's clock (migration 95): sent, due, due today or late
    'send_state', ship_send_state(i.status, i.delivery->>'kind', i.send_by, i.sent_at, i.lot_state));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The reminders: at 8 am on the seller's clock on the day it's due, and the next business day if it's late
-- ---------------------------------------------------------------------------------------------------------------------
-- Run by the clock (every 5 minutes; p_now is the clock's time). Each sale is reminded once on its day (not when the
-- payment was confirmed that same day: it was just set) and told once that it's late; marking it as sent ends both.
-- Sydney's day is never behind another state's, so it bounds what can be due anywhere.
create or replace function public.ship_send_reminders(p_now timestamptz default now(), p_limit int default 2000) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_at timestamp; v_today date; v_day text; v_what text;
begin
  for r in
    select i.id, i.lot_id, i.quantity, i.send_by, i.send_reminded_at, i.balance_paid_at, l.title, l.state
      from invoices i join lots l on l.id = i.lot_id
     where i.pay_method = 'direct' and i.status = 'paid' and i.sent_at is null and i.send_by is not null and i.send_late_at is null
       and i.delivery->>'kind' in ('free', 'ship', 'combine', 'later')
       and i.send_by <= (p_now at time zone 'Australia/Sydney')::date
       and (i.send_reminded_at is null or i.send_by < (p_now at time zone 'Australia/Sydney')::date)
     order by i.send_by, i.id
     limit greatest(coalesce(p_limit, 2000), 1)
     for update of i skip locked
  loop
    v_at := p_now at time zone state_tz(r.state);
    v_today := v_at::date;
    continue when v_at::time < time '08:00';
    v_day := to_char(r.send_by, 'FMDay FMDD FMMonth');
    v_what := case when coalesce(r.quantity, 1) > 1 then r.quantity || ' × ' || r.title else 'the ' || r.title end;
    if r.send_by = v_today then
      if r.send_reminded_at is null then
        if r.balance_paid_at is not null and (r.balance_paid_at at time zone state_tz(r.state))::date < v_today then
          perform queue_seller_notice(r.lot_id, 'Send it today: ' || v_what,
            'You''ve confirmed your buyer''s payment, so it''s due to be sent today, ' || v_day || '. Send it to the address they gave, '
            || 'then mark it as sent in My listings, with its courier and tracking number if it has them: we''ll tell your buyer. '
            || 'If something''s holding it up, let them know straight away.',
            '/sell/dashboard', 'ship-due:' || r.id);
          n := n + 1;
        end if;
        update invoices set send_reminded_at = p_now where id = r.id;
      end if;
    elsif r.send_by < v_today and ship_business_day(v_today, r.state) then
      perform queue_seller_notice(r.lot_id, 'Late: send ' || v_what,
        'It was due to be sent by ' || v_day || ' and isn''t marked as sent yet. Send it as soon as you can and mark it as sent '
        || 'in My listings (if it''s already on its way, mark it now so your buyer knows), or tell your buyer what''s holding it up.',
        '/sell/dashboard', 'ship-late:' || r.id);
      update invoices set send_reminded_at = coalesce(send_reminded_at, p_now), send_late_at = p_now where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
-- the reminders are the clock's alone; where it's up to is worked out inside sale_contacts(), as whoever's looking
revoke execute on function public.ship_send_reminders(timestamptz, int) from public, anon, authenticated;
grant execute on function public.ship_send_reminders(timestamptz, int) to service_role;
