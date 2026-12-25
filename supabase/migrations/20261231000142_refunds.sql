-- Migration 142: refunds, the Trade Me way (register section 91; docs/ecosystem-plan.md, stage 6).
--
-- Rory (26 December 2026 in Auckland, "Okay next please" after market insights): the plan's row 52. Trade Me refunds a
-- seller's success fee when a trade doesn't work out: the seller applies (the buyer hasn't answered in two business
-- days, hasn't paid in a week, or they agreed to cancel), Trade Me asks the buyer to confirm, and if the buyer doesn't
-- answer within 3 days the refund is made; it's credited to the seller's account, within 45 days of the listing closing.
-- And every fee we take is refunded one way: in part or in full, back the way it was paid (the balance, the card, or a
-- business's monthly invoice), posted in the books, with an adjustment note for a fee that had a tax invoice of its
-- own (A New Tax System (Goods and Services Tax) Act 1999 s 29-75; the Adjustment Note Information Requirements
-- Determination 2022).
--
-- 1. A sale that falls through: the seller applies, the buyer confirms (or 3 days pass); our team only when they don't
--    agree, or a paid sale they agreed to cancel isn't confirmed
-- 2. The seller's view and the queue
-- 3. One refund flow: every fee, in part or in full, back the way it was paid
-- 4. The books, the GST receipts and Stripe's record
-- 5. What members and our team see, and the adjustment note
-- 6. Who can call what
-- 7. The terms' version: 26 December 2026

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A sale that falls through
-- ---------------------------------------------------------------------------------------------------------------------
-- the limits (FELL_THROUGH_LIMITS in src/lib/fellThrough.ts says the same): the buyer's 3 days to answer, the two
-- business days without a word before "no answer" can be chosen, the 45 days after the sale to apply in, the notes
create or replace function public.failed_sale_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"answerDays": 3, "noContactDays": 2, "applyDays": 45, "noteMax": 1000, "answerMin": 5}'::jsonb
$$;

alter table public.sale_problems add column if not exists paid boolean not null default false;   -- the buyer had paid when it was applied for
alter table public.sale_problems add column if not exists auto_at timestamptz;                    -- cancelled then, if the buyer hasn't answered
alter table public.sale_problems add column if not exists answer text;
alter table public.sale_problems add column if not exists answer_note text;
alter table public.sale_problems add column if not exists answered_at timestamptz;
alter table public.sale_problems add column if not exists how text;                               -- how it ended
alter table public.sale_problems drop constraint if exists sale_problems_reason_check;
alter table public.sale_problems add constraint sale_problems_reason_check check (reason in ('no_pay', 'pulled_out', 'no_contact', 'agreed', 'other'));
alter table public.sale_problems drop constraint if exists sale_problems_status_check;
alter table public.sale_problems add constraint sale_problems_status_check check (status in ('open', 'approved', 'rejected', 'withdrawn'));
alter table public.sale_problems drop constraint if exists sale_problems_answer;
alter table public.sale_problems add constraint sale_problems_answer check (
  (answer is null and answer_note is null and answered_at is null)
  or (answer in ('agreed', 'going_ahead') and answered_at is not null and char_length(coalesce(answer_note, '')) <= 1000));
alter table public.sale_problems drop constraint if exists sale_problems_how;
alter table public.sale_problems add constraint sale_problems_how check (how is null or how in ('agreed', 'no_answer', 'closed', 'staff', 'withdrawn', 'paid'));
create index if not exists sale_problems_auto on public.sale_problems (auto_at) where status = 'open' and answer is null;

-- What the seller can choose now, and from when (Trade Me's: no answer for two business days, not paid on time, agreed
-- to cancel; and ours, pulled out or something else). Once it's paid, only a sale they've both agreed to cancel. Null
-- when there's nothing to apply for (cancelled, applied for, or not theirs).
-- Each reason as the seller chose it, word for word FAILED_SALE_REASONS (src/lib/marketplace.ts; unit refunds)
create or replace function public.failed_sale_reason_label(p_reason text) returns text
language sql immutable set search_path = public as $$
  select case p_reason when 'no_contact' then 'The buyer hasn''t answered me' when 'no_pay' then 'The buyer hasn''t paid'
    when 'pulled_out' then 'The buyer pulled out' when 'agreed' then 'We''ve both agreed to cancel' when 'other' then 'Something else' end
$$;

create or replace function public.failed_sale_options(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; v_until timestamptz; v_paid boolean; v_now timestamptz := now(); v_contact timestamptz;
begin
  select inv.id, inv.status, inv.pay_method, inv.created_at, inv.due_at, l.seller_id into i
    from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.pay_method is distinct from 'direct' or i.status = 'cancelled' then return null; end if;
  if i.seller_id is distinct from (select auth.uid()) and not is_admin() then return null; end if;
  if exists (select 1 from sale_problems where invoice_id = p_invoice and status = 'open') then return null; end if;
  v_until := i.created_at + make_interval(days => (failed_sale_limits()->>'applyDays')::int);
  v_paid := i.status = 'paid';
  v_contact := business_days_from(i.created_at, (failed_sale_limits()->>'noContactDays')::int);
  return jsonb_build_object('until', v_until, 'late', v_now >= v_until, 'paid', v_paid,
    'reasons', case when v_now >= v_until then '[]'::jsonb
      when v_paid then jsonb_build_array(jsonb_build_object('reason', 'agreed', 'from', null))
      else jsonb_build_array(
        jsonb_build_object('reason', 'no_contact', 'from', case when v_contact > v_now then v_contact end),
        jsonb_build_object('reason', 'no_pay', 'from', case when i.due_at > v_now then i.due_at end),
        jsonb_build_object('reason', 'pulled_out', 'from', null),
        jsonb_build_object('reason', 'agreed', 'from', null),
        jsonb_build_object('reason', 'other', 'from', null)) end);
end $$;

-- The latest application for a sale, for its buyer, its seller or our team (the buyer's own note is theirs and ours)
create or replace function public.failed_sale_view(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; sp sale_problems%rowtype; me uuid := (select auth.uid()); v_staff boolean := is_admin(); v_buyer boolean;
begin
  select inv.id, inv.buyer_id, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found then return null; end if;
  v_buyer := me is not null and me = i.buyer_id;
  if not v_buyer and me is distinct from i.seller_id and not v_staff then return null; end if;
  select * into sp from sale_problems where invoice_id = p_invoice order by created_at desc, id desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id', sp.id, 'reason', sp.reason, 'note', sp.note, 'status', sp.status, 'how', sp.how, 'at', sp.created_at,
    'paid', sp.paid, 'auto_at', sp.auto_at, 'answer', sp.answer, 'answered_at', sp.answered_at,
    'answer_note', case when v_buyer or v_staff then sp.answer_note end,
    -- a paid sale they agreed to cancel that the buyer hasn't confirmed goes to our team after the 3 days
    'staff_at', case when sp.status = 'open' and sp.answer is null and sp.auto_at is null
                     then sp.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int) end,
    'decided_at', sp.decided_at, 'decision_note', sp.decision_note, 'relist', sp.relist_lot_id);
end $$;

-- The seller applies (Trade Me's "If the sale falls through"): the buyer is asked to confirm. Before it's paid, it's
-- cancelled if they agree, or don't answer within 3 days; once it's paid, only a sale they've both agreed to cancel,
-- and only once the buyer confirms it. Within 45 days of the sale. A buyer whose account we've closed: cancelled now.
create or replace function public.seller_report_failed_sale(p_invoice uuid, p_reason text, p_note text) returns bigint
language plpgsql security definer set search_path = public as $$
declare i record; v_id bigint; v_note text := nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[\r\n\t ]+', ' ', 'g')), 1000), '');
  v_paid boolean; v_auto timestamptz; v_what text; v_closed boolean; v_contact timestamptz; v_until timestamptz;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or i.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if i.pay_method is distinct from 'direct' or i.status = 'cancelled' then raise exception 'not_awaiting_payment'; end if;
  if p_reason is null or p_reason not in ('no_pay', 'pulled_out', 'no_contact', 'agreed', 'other') then raise exception 'bad_reason'; end if;
  if exists (select 1 from sale_problems where invoice_id = p_invoice and status = 'open') then raise exception 'already_reported'; end if;
  v_until := i.created_at + make_interval(days => (failed_sale_limits()->>'applyDays')::int);
  if now() >= v_until then
    raise exception 'fell_through:it''s more than % days since the sale. Contact us and we''ll look at it', failed_sale_limits()->>'applyDays';
  end if;
  v_paid := i.status = 'paid';
  if v_paid and p_reason <> 'agreed' then
    raise exception 'fell_through:your buyer has paid, so it can only be cancelled if you''ve both agreed to. If something else has gone wrong, talk to your buyer, or contact us';
  end if;
  if i.status not in ('deposit_paid', 'payment_failed', 'paid') then raise exception 'not_awaiting_payment'; end if;
  if p_reason = 'no_pay' and i.due_at > now() then
    raise exception 'not_due:the buyer has until % to pay', to_char(i.due_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth');
  end if;
  v_contact := business_days_from(i.created_at, (failed_sale_limits()->>'noContactDays')::int);
  if p_reason = 'no_contact' and v_contact > now() then
    raise exception 'fell_through:give your buyer two business days to answer you, until %', to_char(v_contact at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth');
  end if;
  v_auto := case when v_paid then null else now() + make_interval(days => (failed_sale_limits()->>'answerDays')::int) end;
  insert into sale_problems (invoice_id, lot_id, reported_by, reason, note, paid, auto_at)
  values (p_invoice, i.lot_id, i.seller_id, p_reason, v_note, v_paid, v_auto)
  returning id into v_id;
  v_what := trade_what(i.title, i.quantity);
  select p.suspended_at is not null or p.deleted_at is not null into v_closed from profiles p where p.id = i.buyer_id;
  -- Trade Me's instant refund when the winning bidder's account is disabled: nobody's there to answer
  if coalesce(v_closed, true) then
    perform failed_sale_cancel(v_id, 'closed', null, null);
    return v_id;
  end if;
  perform queue_notice(i.buyer_id, 'account',
    case when p_reason = 'agreed' then 'The seller says you''ve agreed to cancel: ' || v_what
         else 'The seller says the ' || i.title || ' sale isn''t going ahead' end,
    case p_reason when 'no_pay' then 'The seller says your payment hasn''t arrived. '
                  when 'no_contact' then 'The seller says they haven''t heard from you. '
                  when 'pulled_out' then 'The seller says you''ve pulled out of the sale. '
                  when 'agreed' then 'The seller says you''ve both agreed to cancel the sale. '
                  else 'The seller says the sale isn''t going ahead. ' end
    || coalesce('They say: "' || v_note || case when v_note ~ '[.!?]$' then '' else '.' end || '" ', '')
    || case when v_paid then 'If that''s right, confirm it on your purchase page, and the seller refunds your '
              || billing_money(i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end)
              || ' to the account it came from. If you haven''t agreed, tell us there.'
            else 'If that''s right, you don''t need to do anything: the sale is cancelled at '
              || lower(to_char(v_auto at time zone 'Australia/Brisbane', 'FMHH12:MIam')) || ' on '
              || to_char(v_auto at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth') || ' (Brisbane time). If you still want it, tell us on your purchase page before then.' end,
    '/account/invoices/' || p_invoice, 'fell-through:' || v_id);
  return v_id;
end $$;

-- Cancels a sale that fell through (server only): the buyer agreed, didn't answer, their account was closed, or our
-- team decided. Before payment: an auction's or a single item's listing is listed again free (a draft for the seller),
-- a Buy Now only purchase's items go back on the listing; once paid, the seller refunds the buyer (trade_cancel_core()).
-- A success fee comes back by itself (parts_success_refund()). Both told.
create or replace function public.failed_sale_cancel(p_id bigint, p_how text, p_by uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record; v_new bigint; v_back boolean; v_paid boolean; v_what text; v_fee numeric; v_total numeric;
  v_seller text; v_buyer text; v_tail text; v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
begin
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if sp.status <> 'open' then return jsonb_build_object('status', sp.status); end if;
  select inv.*, l.title, l.seller_id, l.method, l.status lot_status into i
    from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id for update of inv;
  if i.status = 'cancelled' then
    -- cancelled some other way meanwhile (the buyer cancelled it, our team did): nothing more to do
    update sale_problems set status = 'approved', how = p_how, decided_by = p_by, decided_at = now(), decision_note = v_note where id = p_id;
    return jsonb_build_object('status', 'approved', 'how', p_how);
  end if;
  v_paid := i.status = 'paid';
  v_what := trade_what(i.title, i.quantity);
  v_total := i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end;
  -- what's left of the success fee it carried, to say it comes back
  v_fee := (select (fee_refund_of('success_fee', e.id)->>'left')::numeric from balance_entries e where e.invoice_id = i.id and e.kind = 'success_fee');
  if v_fee is null then
    v_fee := (select (fee_refund_of('billing', c.id)->>'left')::numeric from billing_charges c where c.sale_invoice = i.id and c.kind = 'success_fee');
  end if;
  if v_paid then
    perform trade_cancel_core(i.id, case when p_how in ('staff', 'closed') then 'staff' else 'seller' end,
      case when sp.reason = 'agreed' then 'agreed' else 'fell_through' end);
  else
    -- who cancelled it (migration 96's record, so both still see the sale): our team, or the seller's word went through
    update invoices set status = 'cancelled', cancelled_at = now(), cancelled_by = case when p_how in ('staff', 'closed') then 'staff' else 'seller' end,
           cancel_reason = case when sp.reason = 'agreed' then 'agreed' when sp.reason in ('no_pay', 'pulled_out', 'no_contact') then 'buyer_default' else 'fell_through' end
     where id = i.id;
    if i.method = 'buynow' then
      -- Buy Now only (migration 89): this purchase's items go back on the listing while it's live
      select status = 'live' into v_back from lots where id = sp.lot_id for update;
      update lots set quantity_sold = greatest(quantity_sold - i.quantity, 0),
          status = case when status = 'sold' and quantity_sold - i.quantity <= 0 then 'passed' else status end,
          notified_status = case when status = 'sold' and quantity_sold - i.quantity <= 0 then 'passed' else notified_status end,
          sold_price = case when status = 'sold' and quantity_sold - i.quantity <= 0 then null else sold_price end,
          sold_via = case when status = 'sold' and quantity_sold - i.quantity <= 0 then null else sold_via end, updated_at = now()
       where id = sp.lot_id;
    else
      update lots set status = 'passed', updated_at = now() where id = sp.lot_id;
    end if;
  end if;
  -- one item: listed again free, the package and extras it paid for kept (migration 47)
  if i.method is distinct from 'buynow' then
    begin
      v_new := relist_core(sp.lot_id);
      insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, created_by, plan)
      values (v_new, i.seller_id, 'credit', listing_paid_value(sp.lot_id), 0, 'Free relist: the sale of lot ' || sp.lot_id || ' fell through', p_by,
              (select plan from listing_fees where lot_id = sp.lot_id and status = 'paid' and plan is not null order by id desc limit 1));
    exception when others then
      v_new := null;   -- already relisted, or can't be: the seller relists it from My listings
    end;
  end if;
  update sale_problems set status = 'approved', how = p_how, decided_by = p_by, decided_at = now(), decision_note = v_note, relist_lot_id = v_new
   where id = p_id;

  v_seller := case p_how when 'agreed' then 'Your buyer has agreed, so the sale is cancelled. '
                         when 'no_answer' then 'Your buyer didn''t answer within ' || (failed_sale_limits()->>'answerDays') || ' days, so the sale is cancelled. '
                         when 'closed' then 'We''ve closed your buyer''s account, so the sale is cancelled. '
                         else 'We''ve looked into it and cancelled the sale' || coalesce(': ' || v_note || case when v_note ~ '[.!?]$' then ' ' else '. ' end, '. ') end;
  v_tail := case when v_paid then 'Refund your buyer the full ' || billing_money(v_total) || ' straight away, only to the account it came from, then tell them in My listings that you have. '
                 when i.method = 'buynow' and coalesce(v_back, false) then case when i.quantity = 1 then 'It''s back on your listing, for someone else to buy. ' else 'They''re back on your listing, for someone else to buy. ' end
                 when i.method = 'buynow' then case when i.quantity = 1 then 'You can relist it with anything else left, from My listings. ' else 'You can relist them with anything else left, from My listings. ' end
                 else '' end
            || case when v_new is not null then 'It''s ready to list again with no listing fee: check it in My listings, and list it when you''re ready. ' else '' end
            || case when v_fee > 0 then 'Its success fee of ' || billing_money(v_fee) || ' comes back to you.' else '' end;
  perform queue_seller_notice(sp.lot_id, 'The ' || sale_what(i.title, i.quantity) || ' sale is cancelled', btrim(v_seller || v_tail), '/sell/dashboard', 'fell-through-done:' || p_id);
  if p_how <> 'closed' then
    v_buyer := case p_how when 'agreed' then 'You''ve agreed with the seller, so the sale is cancelled.'
                          when 'no_answer' then 'The seller told us it wasn''t going ahead and you didn''t answer within ' || (failed_sale_limits()->>'answerDays') || ' days, so it''s cancelled.'
                          else 'We''ve looked into it and cancelled the sale' || coalesce(': ' || v_note || case when v_note ~ '[.!?]$' then '' else '.' end, '.') end
            || case when v_paid then ' The seller refunds your ' || billing_money(v_total) || ' straight away, to the account it came from. If it isn''t back with you within 2 business days, file a dispute report from your purchase page.'
                    else ' There''s nothing to pay.' end;
    perform queue_notice(i.buyer_id, 'account', 'The ' || sale_what(i.title, i.quantity) || ' sale is cancelled', v_buyer,
      '/account/invoices/' || sp.invoice_id, 'fell-through-cancelled:' || p_id);
  end if;
  return jsonb_build_object('status', 'approved', 'how', p_how, 'relist', v_new, 'back', v_back, 'paid', v_paid);
end $$;

-- The buyer answers: it's right (cancelled now), or the sale's going ahead (our team decides, within a business day)
create or replace function public.buyer_answer_failed_sale(p_id bigint, p_agree boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record; v_note text := nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[\r\n\t ]+', ' ', 'g')), 1000), '');
begin
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  select inv.*, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id;
  if i.buyer_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if sp.status <> 'open' then raise exception 'fell_through:that''s been settled already'; end if;
  if sp.answer is not null then raise exception 'fell_through:you''ve answered already. We''ll let you know what happens next'; end if;
  if coalesce(p_agree, false) then
    update sale_problems set answer = 'agreed', answer_note = v_note, answered_at = now() where id = p_id;
    return failed_sale_cancel(p_id, 'agreed', null, null);
  end if;
  if char_length(coalesce(v_note, '')) < (failed_sale_limits()->>'answerMin')::int then
    raise exception 'fell_through:tell us in a few words what''s happening (if you''ve paid, when and how)';
  end if;
  update sale_problems set answer = 'going_ahead', answer_note = v_note, answered_at = now() where id = p_id;
  perform queue_seller_notice(sp.lot_id, 'Your buyer says the ' || sale_what(i.title, i.quantity) || ' sale is going ahead',
    'They''ve told us they still want it. Our team looks at it within a business day and tells you both. If their payment arrives meanwhile, confirm it in My listings as usual.',
    '/sell/dashboard', 'fell-through-ahead:' || p_id);
  perform queue_staff_email(sp.lot_id, 'Sale that fell through, disputed: ' || i.title || ' (' || i.ref || ')',
    'The seller says the sale isn''t going ahead: ' || failed_sale_reason_label(sp.reason)
      || coalesce(' ("' || sp.note || '")', '') || '. The buyer says it is: "' || v_note || case when v_note ~ '[.!?]$' then '' else '.' end
      || '" Decide on Admin, in Sales that fell through.',
    '/admin/sales-problems?id=' || p_id, 'fell-through-staff:' || p_id);
  return jsonb_build_object('status', 'open', 'answer', 'going_ahead');
end $$;

-- The seller withdraws it (they've heard from the buyer, say): the sale goes ahead
create or replace function public.seller_withdraw_failed_sale(p_id bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record;
begin
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id;
  if i.seller_id is distinct from (select auth.uid()) and not is_admin() then raise exception 'not_found'; end if;
  if sp.status <> 'open' then return false; end if;
  update sale_problems set status = 'withdrawn', how = 'withdrawn', decided_at = now(), decided_by = (select auth.uid()) where id = p_id;
  perform queue_notice(i.buyer_id, 'account', 'The ' || sale_what(i.title, i.quantity) || ' sale is going ahead',
    'The seller has withdrawn what they told us, so the sale stands. ' || case when i.status = 'paid' then 'Nothing more to do.' else 'Pay as your purchase page says, if you haven''t already.' end,
    '/account/invoices/' || sp.invoice_id, 'fell-through-withdrawn:' || p_id);
  return true;
end $$;

-- The seller confirms the buyer's payment (migration 95's): what they told us is closed as paid (how 'paid'), so neither
-- side reads that our team looked into it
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
  update sale_problems set status = 'rejected', how = 'paid', decided_at = now(), decision_note = 'The seller confirmed the payment'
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

-- The clock: cancels those the buyer hasn't answered within the 3 days (unpaid, and the buyer hasn't said they've paid
-- since: that's taken as their answer, for our team), and those whose buyer's account we've closed. How many.
create or replace function public.failed_sales_due(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare x record; n int := 0;
begin
  for x in
    select sp.id, i.status inv_status, i.buyer_says_paid_at said, sp.created_at, sp.auto_at, sp.answer,
           (p.suspended_at is not null or p.deleted_at is not null) closed
      from sale_problems sp join invoices i on i.id = sp.invoice_id left join profiles p on p.id = i.buyer_id
     where sp.status = 'open'
       and ((sp.answer is null and sp.auto_at <= p_now) or p.suspended_at is not null or p.deleted_at is not null)
     order by sp.created_at, sp.id
     limit 200
  loop
    if x.closed then
      perform failed_sale_cancel(x.id, 'closed', null, null);
    elsif x.said is not null and x.said > x.created_at then
      update sale_problems set answer = 'going_ahead', answer_note = 'They said they''d paid, on ' || to_char(x.said at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth'), answered_at = p_now
       where id = x.id and answer is null;
    elsif x.inv_status in ('deposit_paid', 'payment_failed') then
      perform failed_sale_cancel(x.id, 'no_answer', null, null);
    else
      continue;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Our team decides (the buyer says it's going ahead, or a paid sale isn't confirmed): approved, it's cancelled (and a
-- buyer who didn't pay or pulled out may have their account closed); rejected, the sale stands. Both told.
create or replace function public.admin_failed_sale(p_id bigint, p_approve boolean, p_ban boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record; r jsonb; v_banned boolean := false;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if sp.status <> 'open' then raise exception 'decided'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id for update of inv;
  if not p_approve then
    update sale_problems set status = 'rejected', how = 'staff', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note) where id = p_id;
    perform queue_seller_notice(sp.lot_id, 'About the ' || sale_what(i.title, i.quantity) || ' sale', 'We''ve looked into it and the sale stands: ' || trim(p_note), '/sell/dashboard', 'sale-problem-no:' || p_id);
    perform queue_notice(i.buyer_id, 'account', 'About the ' || sale_what(i.title, i.quantity) || ' sale',
      'We''ve looked into it and the sale stands: ' || trim(p_note), '/account/invoices/' || sp.invoice_id, 'sale-problem-stands:' || p_id);
    return jsonb_build_object('status', 'rejected');
  end if;
  if i.status not in ('deposit_paid', 'payment_failed', 'paid') then raise exception 'not_awaiting_payment'; end if;
  if p_ban and sp.reason in ('no_pay', 'pulled_out') and not sp.paid then
    perform ban_member(i.buyer_id, 'Didn''t complete the purchase of lot ' || sp.lot_id || ' (' || i.ref || ')');
    v_banned := true;
  end if;
  r := failed_sale_cancel(p_id, case when v_banned then 'closed' else 'staff' end, (select auth.uid()), trim(p_note));
  update sale_problems set banned = v_banned, how = 'staff' where id = p_id;
  if v_banned then
    perform queue_notice(i.buyer_id, 'account', 'The ' || sale_what(i.title, i.quantity) || ' sale is cancelled',
      'The sale is cancelled: ' || trim(p_note) || ' Because the purchase wasn''t completed, your account is closed.',
      '/account', 'sale-cancelled:' || sp.invoice_id);
  end if;
  return r || jsonb_build_object('banned', v_banned);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The seller's view and the queue
-- ---------------------------------------------------------------------------------------------------------------------
-- the seller's side of a sale (migration 96's), with its application and what they can apply for now
create or replace function public.seller_lot_sale(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_inv uuid; v_said timestamptz;
begin
  if not exists (select 1 from lots where id = p_lot and (seller_id = (select auth.uid()) or is_admin())) then return null; end if;
  select id, buyer_says_paid_at into v_inv, v_said from invoices
   where lot_id = p_lot and pay_method = 'direct' and status <> 'cancelled' order by created_at desc limit 1;
  if v_inv is null then
    select id, buyer_says_paid_at into v_inv, v_said from invoices
     where lot_id = p_lot and pay_method = 'direct' and status = 'cancelled' and cancelled_by is not null order by created_at desc limit 1;
  end if;
  if v_inv is null then return null; end if;
  return sale_contacts(v_inv) || jsonb_build_object('buyer_says_paid_at', v_said, 'problem', failed_sale_view(v_inv), 'fall_through', failed_sale_options(v_inv));
end $$;

-- each purchase from a Buy Now only listing (migration 96's), the same
create or replace function public.seller_lot_sales(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from lots where id = p_lot and (seller_id = (select auth.uid()) or is_admin())) then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'invoice', i.id, 'ref', i.ref, 'quantity', i.quantity, 'price', i.price, 'status', i.status, 'at', i.created_at,
      'sale', case when i.status <> 'cancelled' or i.cancelled_by is not null then sale_contacts(i.id) || jsonb_build_object('buyer_says_paid_at', i.buyer_says_paid_at,
                'problem', failed_sale_view(i.id), 'fall_through', failed_sale_options(i.id)) end,
      'feedback', case when i.status in ('paid', 'cancelled') then jsonb_build_object('invoice', i.id, 'status', i.status, 'view', sale_feedback(i.id)) end)
      order by i.created_at desc, i.id), '[]'::jsonb)
    from invoices i where i.lot_id = p_lot and i.pay_method = 'direct');
end $$;

-- the queue (migration 140's), its sales that fell through only once our team is needed: the buyer says it's going
-- ahead (ready now), or a paid sale they agreed to cancel the buyer hasn't confirmed (ready after the 3 days)
create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (Community Watch): our own target, the next business day, or before the listing closes if sooner
  select 'report'::text, r.id::text, r.created_at, null::timestamptz,
         case when l.status = 'live' and l.ends_at > r.created_at
              then least(business_days_from(r.created_at, (d.j->>'report')::int), l.ends_at)
              else business_days_from(r.created_at, (d.j->>'report')::int) end,
         r.user_id,
         jsonb_build_object('type', r.type, 'details', left(r.details, 300), 'lot', r.lot_id, 'title', l.title,
                            'live', coalesce(l.status = 'live', false), 'ends_at', l.ends_at)
    from d, reports r left join lots l on l.id = r.lot_id
   where r.status = 'open'
  union all
  -- what the automatic checks flagged, or couldn't check (migration 98): the same target as a listing report; the member
  -- it's about is the seller, for a listing
  select 'check', c.id::text, c.checked_at, null,
         case when l.status = 'live' and l.ends_at > c.checked_at
              then least(business_days_from(c.checked_at, (d.j->>'check')::int), l.ends_at)
              else business_days_from(c.checked_at, (d.j->>'check')::int) end,
         case when c.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', c.kind, 'lot', c.lot_id, 'title', l.title, 'reasons', to_jsonb(c.reasons), 'note', c.note,
                            'photos', coalesce(cardinality(c.flagged_photos), 0), 'question', left(q.question, 200),
                            'qid', case when c.kind = 'question' then c.item end, 'failed', c.status = 'failed',
                            'live', l.status = 'live', 'ends_at', l.ends_at)
    from d, screen_checks c join lots l on l.id = c.lot_id
         left join lot_questions q on c.kind = 'question' and q.id::text = c.item
   where c.current and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null
     and case when c.kind = 'listing' then l.status in ('live', 'scheduled') else q.id is not null and q.status <> 'hidden' end
  union all
  -- patterns (migration 99): the same target as a listing report, or before the soonest live auction it's about closes;
  -- whose it is, and who the other member is
  select 'pattern', p.id::text, p.opened_at, null,
         case when (p.facts->>'ends_at')::timestamptz > p.opened_at
              then least(business_days_from(p.opened_at, (d.j->>'pattern')::int), (p.facts->>'ends_at')::timestamptz)
              else business_days_from(p.opened_at, (d.j->>'pattern')::int) end,
         p.user_id,
         jsonb_build_object('pattern', p.kind, 'facts', p.facts, 'member', p.user_id,
           'other', case when p.other_id is null then null else jsonb_build_object('id', p.other_id,
             'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''), 'member', (select n.name from member_names n where n.user_id = p.other_id)) end,
           'reopened', p.cleared_at is not null)
    from d, member_patterns p join profiles u on u.id = p.user_id left join profiles o on o.id = p.other_id
   where p.status = 'open' and u.deleted_at is null and not coalesce(u.suspended, false)
  union all
  -- a chat reported by its buyer or by the business's team (migration 137): the next business day; the member it's about
  -- is the other side (a buyer reported by the team, else the business's owner), with what each said
  select 'chat', x.chat_id::text, x.came, null, business_days_from(x.came, (d.j->>'chat')::int),
         case when x.by_team then ch.buyer_id else ch.seller_id end,
         jsonb_build_object('chat', ch.id, 'store', s.name, 'slug', s.slug, 'title', ch.title, 'lot', ch.lot_id, 'reports', x.n,
           'reasons', x.reasons, 'by', x.roles, 'note', x.note, 'status', ch.status)
    from d cross join (
      select r.chat_id, min(r.created_at) as came, count(*)::int as n, bool_or(r.by_role = 'team') as by_team,
             jsonb_agg(distinct r.reason) as reasons, jsonb_agg(distinct r.by_role) as roles,
             (select left(r2.note, 300) from chat_reports r2 where r2.chat_id = r.chat_id and r2.status = 'open' and r2.note is not null
               order by r2.created_at desc limit 1) as note
        from chat_reports r where r.status = 'open' group by r.chat_id) x
    join chats ch on ch.id = x.chat_id join stores s on s.id = ch.store_id
  union all
  -- dispute reports (migration 96): our team looks at both sides within 5 business days
  select 'dispute', t.id::text, t.created_at, null, business_days_from(t.created_at, (d.j->>'dispute')::int), t.buyer_id,
         jsonb_build_object('reason', t.reason, 'ref', i.ref, 'lot', t.lot_id, 'title', l.title,
           'answered', exists (select 1 from trade_dispute_messages m where m.dispute_id = t.id and m.role = 'seller'))
    from d, trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.status = 'open'
  union all
  -- feedback reports (migration 48): decided within 7 days (the marketplace terms, section 13); reported by the member
  -- the feedback is about
  select 'feedback', f.id::text, f.reported_at, null, f.reported_at + make_interval(days => (d.j->>'feedback')::int), f.to_id,
         jsonb_build_object('rating', f.rating, 'comment', f.comment, 'note', left(f.report_note, 300), 'lot', f.lot_id,
           'from', (select n.name from member_names n where n.user_id = f.from_id), 'from_role', f.from_role)
    from d, member_feedback f
   where f.reported_at is not null and f.report_done_at is null
  union all
  -- sales that fell through (migration 142, Trade Me's way): only once our team is needed. The buyer says it's going
  -- ahead (ready now), or a paid sale they agreed to cancel that the buyer hasn't confirmed (ready after the 3 days)
  select 'sale', p.id::text, p.created_at,
         coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)),
         business_days_from(coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)), (d.j->>'sale')::int),
         p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title,
                            'answer', p.answer, 'answer_note', left(p.answer_note, 300), 'paid', p.paid)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open' and (p.answer = 'going_ahead' or (p.answer is null and p.auto_at is null))
  union all
  -- messages through Contact us, which says we reply within 1 business day
  select 'message', c.id::text, c.created_at, null, business_days_from(c.created_at, (d.j->>'message')::int), c.user_id,
         jsonb_build_object('name', c.name, 'email', c.email, 'topic', c.topic, 'message', left(c.message, 300))
    from d, contact_messages c
   where c.status = 'new'
  union all
  -- stores asking to go live (migration 66): checked usually within two business days
  select 'store', s.id::text, coalesce(s.asked_at, s.updated_at), null,
         business_days_from(coalesce(s.asked_at, s.updated_at), (d.j->>'store')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence is not null)
    from d, stores s left join store_private p on p.store_id = s.id
   where s.approval = 'asked' and s.status <> 'suspended'
  union all
  -- a dealer's licence on a store that's approved, checked on the state's register as a new store is
  select 'licence', s.id::text, coalesce(p.licence_given_at, s.updated_at), null,
         business_days_from(coalesce(p.licence_given_at, s.updated_at), (d.j->>'licence')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence, 'state', p.dealer_licence_state)
    from d, stores s join store_private p on p.store_id = s.id
   where s.approval = 'approved' and s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null
  union all
  -- authorised makes (migration 111): a make a business asked us to show, checked on the maker's own dealer list within two
  -- business days, and each one shown, checked again a year after it was last checked
  select 'make', m.id::text, case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, null,
         business_days_from(case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, (d.j->>'make')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'make', m.make, 'category', m.category,
           'kind', dealer_make_kind(m.category), 'link', m.link, 'again', m.status = 'approved', 'checked_at', m.checked_at)
    from d, store_makes m join stores s on s.id = m.store_id join profiles u on u.id = s.owner_id
   where (m.status = 'asked' or (m.status = 'approved' and m.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
  union all
  -- ad campaigns (migration 119): one with no banner running two days before it starts, due by its start; one bought by
  -- the thousand views that's fallen behind, whose advertiser we talk to the next business day, before it ends (as Trade
  -- Me does); and one that finished short of its views in the last month, whose report told them we'd be in touch
  select 'campaign', c.id::text, w.came, null,
         case w.why when 'banners' then ad_campaign_from(c.starts_on)
                    when 'behind' then least(business_days_from(w.came, (d.j->>'campaign')::int), ad_campaign_from(c.ends_on))
                    else business_days_from(w.came, (d.j->>'campaign')::int) end,
         null::uuid,
         jsonb_build_object('why', w.why, 'ref', ad_campaign_ref(c.id), 'name', c.name, 'advertiser', c.advertiser, 'spot', c.spot,
           'buy', c.buy, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'started', c.starts_on <= n.today, 'views', c.views, 'shown', n.shown,
           'expected', case when w.why = 'behind' then n.expected end)
    from d cross join ad_campaigns c
    cross join lateral (
      select coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0)::bigint as shown,
             exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) as banner,
             (now() at time zone 'Australia/Brisbane')::date as today,
             case when c.views is null then null
                  else floor(c.views * least(1, greatest(0, extract(epoch from now() - ad_campaign_from(c.starts_on))
                         / extract(epoch from ad_campaign_from(c.ends_on + 1) - ad_campaign_from(c.starts_on)))))::bigint end as expected) n
    cross join lateral (
      select y.why, case y.why when 'banners' then greatest(c.created_at, ad_campaign_from(c.starts_on) - interval '2 days')
                               when 'behind' then c.behind_since
                               else ad_campaign_from(c.ends_on + 1) end as came
        from (select case when c.status = 'booked' and not n.banner and c.ends_on >= n.today and c.starts_on <= n.today + 2 then 'banners'
                          when c.status = 'booked' and n.banner and c.behind_since is not null and c.behind_noted_at is null
                               and c.ends_on >= n.today then 'behind'
                          when c.status = 'booked' and c.buy = 'views' and c.ends_on < n.today and c.ends_on >= n.today - 30
                               and n.shown < c.views and c.short_noted_at is null then 'short' end as why) y) w
   where w.why is not null and c.status = 'booked'
  union all
  -- an ad someone reported (migration 121), in the apps or on the website: our team looks the next business day (Apple's
  -- App Review Guideline 2.5.18 asks that people can report one). The reports about one ad are one item: how many, each
  -- reason with how many said it, and the latest note
  select 'adcomplaint', x.banner_id::text, x.came, null, business_days_from(x.came, (d.j->>'adcomplaint')::int), null::uuid,
         jsonb_build_object('banner', x.banner_id, 'name', p.name, 'advertiser', p.advertiser, 'alt', b.alt, 'kind', b.kind,
           'spots', to_jsonb(b.spots), 'active', b.active, 'reports', x.n, 'reasons', x.reasons, 'note', x.note)
    from d cross join (
      select r.banner_id, min(r.came) as came, sum(r.n)::int as n, jsonb_object_agg(r.reason, r.n) as reasons,
             (select left(c.note, 300) from ad_complaints c
               where c.banner_id = r.banner_id and c.status = 'open' and c.note is not null order by c.created_at desc limit 1) as note
        from (select c.banner_id, c.reason, min(c.created_at) as came, count(*)::int as n
                from ad_complaints c where c.status = 'open' group by c.banner_id, c.reason) r
       group by r.banner_id) x
    join ad_banners b on b.id = x.banner_id
    left join ad_banner_private p on p.banner_id = b.id
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day; with what to look at first (migration 99)
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount, 'held', w.held_at is not null, 'held_reason', w.held_reason,
           'risks', cashout_risks(w.id))
    from d, balance_withdrawals w
   where w.status = 'requested'
  union all
  -- a member at high risk (migration 100) with no pattern of theirs in the queue already: the next business day from when
  -- it went high, or from when it went up again after someone said it looked fine
  select 'risk', r.user_id::text, case when r.seen_at is null then r.high_since else r.rose_at end, null,
         business_days_from(case when r.seen_at is null then r.high_since else r.rose_at end, (d.j->>'risk')::int), r.user_id,
         jsonb_build_object('score', r.score, 'level', r.level, 'reasons', r.reasons, 'again', r.seen_at is not null)
    from d, member_risks r join profiles u on u.id = r.user_id
   where r.level = 'high' and (r.seen_at is null or r.score > r.seen_score)
     and u.deleted_at is null and not coalesce(u.suspended, false)
     and not exists (select 1 from member_patterns mp where mp.user_id = r.user_id and mp.status = 'open')
  union all
  -- an API application waiting for our team (migration 140): checked within two business days, by tech
  select 'apiapp', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'apiapp')::int), a.owner_id,
         jsonb_build_object('name', a.name, 'website', a.website, 'access', case when 'write' = any(a.scopes) then 'write' else 'read' end,
           'changed', a.approved_at is not null, 'members', (select count(*) from api_grants g where g.app_id = a.id))
    from d, api_apps a join profiles o on o.id = a.owner_id
   where a.status = 'waiting' and a.deleted_at is null and o.deleted_at is null and not coalesce(o.suspended, false)
$$;

-- what the insights engine says is waiting (migration 66's): a sale that fell through waits on our team only once the
-- buyer disagrees (or a paid one isn't confirmed); the rest wait on the buyer, and the clock settles them
create or replace function public.market_ops_facts(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cashouts', coalesce((select jsonb_agg(x.payout order by x.requested_at, x.id) from
        (select id, payout, requested_at from balance_withdrawals where status = 'requested' order by requested_at, id limit 1000) x), '[]'::jsonb),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card'
                and created_at > p_now - interval '14 days' and created_at <= p_now - interval '1 day'),
    'problems', (select count(*) from sale_problems where status = 'open'
                  and (answer = 'going_ahead' or (answer is null and auto_at is null
                       and created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int) <= p_now))),
    'problemsWaiting', (select count(*) from sale_problems where status = 'open'
                  and not (answer = 'going_ahead' or (answer is null and auto_at is null
                       and created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int) <= p_now))),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'feedbackDue', (select count(*) from member_feedback where reported_at is not null and report_done_at is null and reported_at <= p_now - interval '5 days'),
    'stores', (select count(*) from stores where approval = 'asked' and status <> 'suspended'),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'messages', (select count(*) from contact_messages where status = 'new' and created_at <= p_now - interval '1 day'),
    'sent', (select count(*) from outbox where status = 'sent' and created_at >= p_now - interval '24 hours'),
    'bad', (select count(*) from outbox where status = 'failed' and created_at >= p_now - interval '24 hours'),
    'ending', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title) order by e.ends_at, e.id) from
        (select id, title, ends_at from lots where status = 'live' and bid_count = 0 and method = 'auction' and ends_at < p_now + interval '48 hours'
          order by ends_at, id limit 50) e), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. One refund flow: every fee, in part or in full, back the way it was paid
-- ---------------------------------------------------------------------------------------------------------------------
-- the limits (REFUND_LIMITS in src/lib/refunds.ts says the same): why, and the ATO's 28 days to issue an adjustment note
create or replace function public.fee_refund_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"whyMin": 5, "whyMax": 300, "noteDays": 28}'::jsonb
$$;

-- Each refund of a fee of ours: listing fees and promotions, success fees, a store's months, top-up and withdrawal fees,
-- and anything on a business's monthly invoice (given back as a credit on it). Back the way it was paid: to the
-- balance, the card (through Stripe: pending until Stripe says it's done), or the monthly invoice. Server only.
create table if not exists public.fee_refunds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('listing_fee', 'success_fee', 'store', 'topup_fee', 'cashout_fee', 'billing')),
  fee_id bigint not null,                         -- listing_fees, balance_entries (a success fee), store_payments,
                                                  -- balance_topups, balance_withdrawals or billing_charges
  lot_id bigint references public.lots(id) on delete set null,
  store_id bigint references public.stores(id) on delete set null,
  invoice_id uuid references public.invoices(id) on delete set null,   -- the sale a success fee was on
  what text not null check (char_length(what) <= 300),
  ref text check (char_length(ref) <= 40),        -- the fee's own tax invoice (LF-00012, ST-00034), or its monthly invoice
  fee_amount numeric(12,2) not null check (fee_amount > 0),
  fee_gst numeric(12,2) not null check (fee_gst >= 0),
  fee_at timestamptz,
  amount numeric(12,2) not null check (amount > 0),
  gst numeric(12,2) not null check (gst >= 0 and gst <= amount),
  to_where text not null check (to_where in ('balance', 'card', 'account')),
  why text not null check (char_length(why) between 5 and 300),
  by_staff uuid references public.profiles(id) on delete set null,      -- null: given back by itself (a sale cancelled)
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  intent text check (char_length(intent) <= 255), -- the card payment it goes back to
  stripe_refund text unique check (char_length(stripe_refund) <= 255),
  failure text check (char_length(failure) <= 300),
  tries int not null default 0,                   -- times the API asked Stripe without an answer
  asked_at timestamptz,                           -- when the clock last asked Stripe about it
  balance_entry bigint references public.balance_entries(id),
  billing_charge bigint references public.billing_charges(id),
  created_at timestamptz not null default now(),
  done_at timestamptz,
  check ((status = 'done') = (done_at is not null)),
  check ((to_where = 'card') = (intent is not null))
);
create index if not exists fee_refunds_fee on public.fee_refunds (kind, fee_id);
create index if not exists fee_refunds_user on public.fee_refunds (user_id, created_at desc);
create index if not exists fee_refunds_lot on public.fee_refunds (lot_id) where lot_id is not null;
create index if not exists fee_refunds_pending on public.fee_refunds (created_at) where status = 'pending';
alter table public.fee_refunds enable row level security;
revoke all on public.fee_refunds from public, anon, authenticated;
grant all on public.fee_refunds to service_role;
drop trigger if exists zz_audit_admin on public.fee_refunds;
create trigger zz_audit_admin after insert or update or delete on public.fee_refunds for each row execute function public.audit_admin_write('id');

-- a fee can be given back in parts now, so more than one refund (or credit) for one sale or charge
drop index if exists public.balance_entries_refund_once;
drop index if exists public.billing_charges_credit_once;
create index if not exists balance_entries_invoice_refund on public.balance_entries (invoice_id) where kind = 'refund' and invoice_id is not null;
create index if not exists billing_charges_credits on public.billing_charges (credits) where credits is not null;

-- What's been paid and given back of a fee, and how it was paid (server only). A fee on a business's monthly invoice is
-- its charge ('billing'); the rest, their own. Null when it isn't a fee of ours that was paid.
create or replace function public.fee_refund_of(p_kind text, p_fee bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f listing_fees%rowtype; e balance_entries%rowtype; s store_payments%rowtype; t balance_topups%rowtype;
  w balance_withdrawals%rowtype; c billing_charges%rowtype; v_kind text := p_kind; v_id bigint := p_fee;
  v_user uuid; v_amount numeric; v_gst numeric; v_how text; v_intent text; v_lot bigint; v_store bigint; v_sale uuid;
  v_what text; v_at timestamptz; v_ref text; v_done numeric := 0; v_done_gst numeric := 0; v_old boolean := false;
begin
  if p_kind is null or p_fee is null then return null; end if;
  if v_kind = 'listing_fee' then
    select * into f from listing_fees where id = v_id;
    if not found or f.kind <> 'fee' or f.amount <= 0 then return null; end if;
    if coalesce(f.stripe_payment_intent, '') like 'account:%' then
      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(f.stripe_payment_intent, 9), '[^0-9]', '', 'g'), '')::bigint;
    end if;
  elsif v_kind = 'store' then
    select * into s from store_payments where id = v_id;
    if not found or s.amount <= 0 then return null; end if;
    if coalesce(s.stripe_invoice, '') like 'account:%' then
      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(s.stripe_invoice, 9), '[^0-9]', '', 'g'), '')::bigint;
    end if;
  end if;

  if v_kind = 'listing_fee' then
    v_user := f.seller_id; v_amount := f.amount; v_gst := f.gst; v_lot := f.lot_id; v_at := f.paid_at;
    v_how := case when coalesce(f.stripe_payment_intent, '') like 'balance:%' then 'balance' else 'card' end;
    v_intent := case when v_how = 'card' then f.stripe_payment_intent end;
    v_ref := 'LF-' || lpad(f.id::text, 5, '0');
    v_what := case when f.plan->>'raised' = 'true' then 'Listing fee, in a higher price band' when f.plan is not null and exists (
                     select 1 from listing_fees x where x.lot_id = f.lot_id and x.id < f.id and x.kind = 'fee') then 'Listing upgrade' else 'Listing fee' end
              || ': #' || f.lot_id || coalesce(' ' || (select title from lots where id = f.lot_id), '');
    -- refunded in full before migration 142 (admin_refund_listing_fee()'s first way)
    v_old := f.status = 'refunded' and not exists (select 1 from fee_refunds r where r.kind = 'listing_fee' and r.fee_id = f.id);
  elsif v_kind = 'success_fee' then
    select * into e from balance_entries where id = v_id and kind = 'success_fee';
    if not found or e.amount >= 0 then return null; end if;
    v_user := e.user_id; v_amount := -e.amount; v_gst := round(-e.amount / 11, 2); v_lot := e.lot_id; v_sale := e.invoice_id;
    v_at := e.created_at; v_how := 'balance';
    v_what := 'Success fee: ' || coalesce((select sale_what(l.title, i.quantity) || ' (' || i.ref || ')' from invoices i join lots l on l.id = i.lot_id where i.id = e.invoice_id),
                                          (select title from lots where id = e.lot_id), 'a sale');
    -- every refund of it, here or before (migration 50's own)
    select coalesce(sum(x.amount), 0), coalesce(sum(round(x.amount / 11, 2)), 0) into v_done, v_done_gst
      from balance_entries x where x.invoice_id = e.invoice_id and x.kind = 'refund' and x.amount > 0;
  elsif v_kind = 'store' then
    v_user := (select owner_id from stores where id = s.store_id); v_amount := s.amount; v_gst := s.gst; v_store := s.store_id; v_at := s.paid_at;
    v_how := 'card'; v_intent := s.stripe_invoice; v_ref := 'ST-' || lpad(s.id::text, 5, '0');
    v_what := case when coalesce(s.plan = any (dealer_tiers()), false) then initcap(s.plan) || ' dealer package' else 'Store' end
              || coalesce(', ' || (select name from stores where id = s.store_id), '')
              || coalesce(': ' || to_char(s.period_start at time zone 'Australia/Brisbane', 'FMDD FMMonth YYYY') || ' to '
                               || to_char(s.period_end at time zone 'Australia/Brisbane', 'FMDD FMMonth YYYY'), '');
    v_old := s.status = 'refunded' and not exists (select 1 from fee_refunds r where r.kind = 'store' and r.fee_id = s.id);
  elsif v_kind = 'topup_fee' then
    select * into t from balance_topups where id = v_id;
    if not found or t.status <> 'paid' or t.fee <= 0 then return null; end if;
    v_user := t.user_id; v_amount := t.fee; v_gst := round(t.fee / 11, 2); v_at := t.paid_at;
    v_how := case when t.method = 'card' then 'card' else 'bank' end;
    v_intent := case when t.method = 'card' then t.provider_ref end;
    v_what := 'Top-up fee on ' || billing_money(t.amount) || coalesce(' (' || t.reference || ')', '');
  elsif v_kind = 'cashout_fee' then
    select * into w from balance_withdrawals where id = v_id;
    if not found or w.status <> 'paid' or w.fee <= 0 then return null; end if;
    v_user := w.user_id; v_amount := w.fee; v_gst := round(w.fee / 11, 2); v_at := w.paid_at; v_how := 'balance';
    v_what := 'Withdrawal fee on ' || billing_money(w.amount);
  elsif v_kind = 'billing' then
    select * into c from billing_charges where id = v_id;
    if not found or c.kind = 'credit' or c.amount <= 0 then return null; end if;
    v_user := c.user_id; v_amount := c.amount; v_gst := c.gst; v_lot := c.lot_id; v_store := c.store_id; v_sale := c.sale_invoice;
    v_at := c.charged_at; v_how := 'account';
    v_ref := case when c.invoice_id is not null then billing_number(c.invoice_id) end;
    v_what := case c.kind when 'listing' then 'Listing fee' when 'upgrade' then 'Listing upgrade' when 'raised' then 'Listing fee, in a higher price band'
                          when 'success_fee' then 'Success fee' when 'store' then 'Store month' when 'store_part' then 'Store, the rest of a month'
                          else 'Store setup' end
              || coalesce(case when c.lot_id is not null then ': #' || c.lot_id || ' ' else ': ' end || c.note, '');
    select coalesce(-sum(x.amount), 0), coalesce(-sum(x.gst), 0) into v_done, v_done_gst from billing_charges x where x.credits = c.id;
  else
    return null;
  end if;
  if v_kind in ('listing_fee', 'store', 'topup_fee', 'cashout_fee') then
    select coalesce(sum(r.amount), 0), coalesce(sum(r.gst), 0) into v_done, v_done_gst
      from fee_refunds r where r.kind = v_kind and r.fee_id = v_id and r.status in ('pending', 'done');
    if v_old then v_done := v_amount; v_done_gst := v_gst; end if;
  end if;
  return jsonb_build_object('kind', v_kind, 'fee', v_id, 'user', v_user, 'amount', v_amount, 'gst', v_gst,
    'refunded', v_done, 'refunded_gst', v_done_gst, 'left', greatest(v_amount - v_done, 0), 'how', v_how, 'intent', v_intent,
    'lot', v_lot, 'store', v_store, 'sale', v_sale, 'what', left(v_what, 300), 'at', v_at, 'ref', v_ref,
    -- an adjustment note of its own: a fee with a tax invoice of its own (a monthly invoice's credits are on it; the
    -- rest are on the monthly GST receipt)
    'note', v_kind in ('listing_fee', 'store'),
    'pending', exists (select 1 from fee_refunds r where r.kind = v_kind and r.fee_id = v_id and r.status = 'pending'));
end $$;

-- Gives a charge back on a business's monthly invoice (migration 82's), in part or the rest of it: a credit for the
-- same fee, as many as it takes; the last of it takes the rest of its GST, so the credits add up to the charge
create or replace function public.billing_credit(p_charge bigint, p_why text, p_amount numeric default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare c billing_charges%rowtype; v_id bigint; v_amount numeric; v_left numeric; v_left_gst numeric; v_gst numeric;
begin
  select * into c from billing_charges where id = p_charge;
  if not found or c.kind = 'credit' then raise exception 'billing_no_charge'; end if;
  perform 1 from billing_accounts where id = c.account_id for update;
  select c.amount + coalesce(sum(x.amount), 0), c.gst + coalesce(sum(x.gst), 0) into v_left, v_left_gst
    from billing_charges x where x.credits = p_charge;
  if v_left <= 0 then
    select id into v_id from billing_charges where credits = p_charge order by id desc limit 1;
    return v_id;
  end if;
  v_amount := least(coalesce(p_amount, v_left), v_left);
  if v_amount <= 0 or v_amount <> round(v_amount, 2) then raise exception 'invalid_amount'; end if;
  v_gst := case when v_amount = v_left then v_left_gst else round(v_amount / 11, 2) end;
  insert into billing_charges (account_id, user_id, kind, amount, gst, fee_account, lot_id, store_id, sale_invoice, plan, credits, note, created_by)
  values (c.account_id, c.user_id, 'credit', -v_amount, -v_gst, c.fee_account, c.lot_id, c.store_id, null, c.plan, c.id,
          left(nullif(btrim(coalesce(p_why, '')), ''), 300), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- Gives part or all of a fee back (server only): by our team (p_by), or by itself when a sale is cancelled. Back the way
-- it was paid: the balance and the monthly invoice at once, a card through Stripe (pending: the API asks Stripe, then
-- fee_refund_card_done()). A card payment can come back to the balance instead, if the member would rather. p_dry: what
-- it would do, changing nothing.
create or replace function public.fee_refund_core(p_kind text, p_fee bigint, p_amount numeric, p_why text, p_to text, p_by uuid,
  p_dry boolean default false, p_tell boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_kind text; v_fee bigint; v_amount numeric; v_gst numeric; v_left numeric; v_to text; v_id bigint; v_entry bigint; v_charge bigint;
  v_why text := left(btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')), 300);
begin
  if p_kind is null or p_fee is null then raise exception 'fee_refund:we couldn''t find that fee'; end if;
  perform pg_advisory_xact_lock(hashtext('fee_refund:' || p_kind || ':' || p_fee));
  v := fee_refund_of(p_kind, p_fee);
  if v is null then raise exception 'fee_refund:we couldn''t find that fee, or it wasn''t paid'; end if;
  v_kind := v->>'kind'; v_fee := (v->>'fee')::bigint;
  if v_kind <> p_kind or v_fee <> p_fee then
    -- a fee on the monthly invoice: its charge's own lock, then read again under it
    perform pg_advisory_xact_lock(hashtext('fee_refund:' || v_kind || ':' || v_fee));
    v := fee_refund_of(v_kind, v_fee);
  end if;
  if char_length(v_why) < (fee_refund_limits()->>'whyMin')::int then raise exception 'reason_needed'; end if;
  v_left := (v->>'left')::numeric;
  if v_left <= 0 then raise exception 'fee_refund:it''s been refunded in full already'; end if;
  v_amount := coalesce(p_amount, v_left);
  if v_amount <= 0 or v_amount <> round(v_amount, 2) then raise exception 'fee_refund:give the amount in dollars and cents, more than nothing'; end if;
  if v_amount > v_left then raise exception 'fee_refund:that''s more than is left of it to refund (%)', billing_money(v_left); end if;
  if p_to is not null and p_to not in ('card', 'balance', 'account') then raise exception 'fee_refund:refund it to the card, the balance or the monthly invoice'; end if;
  if v->>'how' = 'account' then
    if coalesce(p_to, 'account') <> 'account' then raise exception 'fee_refund:it''s on the monthly invoice, so it comes off that'; end if;
    v_to := 'account';
  elsif v->>'how' = 'card' then
    v_to := coalesce(p_to, 'card');
    if v_to = 'account' then raise exception 'fee_refund:it was paid by card, so it goes back to the card (or the balance)'; end if;
    if v_to = 'card' and v->>'intent' is null then raise exception 'fee_refund:we don''t have the card payment to refund it to. Refund it to their balance'; end if;
  else
    if coalesce(p_to, 'balance') <> 'balance' then raise exception 'fee_refund:it wasn''t paid by card, so it goes back to their balance'; end if;
    v_to := 'balance';
  end if;
  -- the GST in it: a share of the fee's (the last of it takes the rest, so it adds up to the tax invoice's); a success
  -- fee's and a monthly charge's as they're posted (one eleventh)
  v_gst := case when v_kind in ('success_fee') then round(v_amount / 11, 2)
                when v_amount = v_left then greatest((v->>'gst')::numeric - (v->>'refunded_gst')::numeric, 0)
                when v_kind = 'billing' then round(v_amount / 11, 2)
                else round(v_amount * (v->>'gst')::numeric / (v->>'amount')::numeric, 2) end;
  v_gst := least(v_gst, v_amount);
  if coalesce(p_dry, false) then
    return jsonb_build_object('ok', true, 'dry', true, 'kind', v_kind, 'fee', v_fee, 'amount', v_amount, 'gst', v_gst, 'to', v_to,
      'left', v_left - v_amount, 'what', v->>'what', 'how', v->>'how', 'note', (v->>'note')::boolean,
      'intent', case when v_to = 'card' then v->>'intent' end);
  end if;
  insert into fee_refunds (user_id, kind, fee_id, lot_id, store_id, invoice_id, what, ref, fee_amount, fee_gst, fee_at, amount, gst, to_where, why, by_staff,
                           status, intent, done_at)
  values ((v->>'user')::uuid, v_kind, v_fee, (v->>'lot')::bigint, (v->>'store')::bigint, (v->>'sale')::uuid, v->>'what', v->>'ref',
          (v->>'amount')::numeric, (v->>'gst')::numeric, (v->>'at')::timestamptz, v_amount, v_gst, v_to, v_why, p_by,
          case when v_to = 'card' then 'pending' else 'done' end, case when v_to = 'card' then v->>'intent' end,
          case when v_to = 'card' then null else now() end)
  returning id into v_id;
  if v_to = 'balance' then
    insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, topup_id, withdrawal_id, note, created_by)
    values ((v->>'user')::uuid, 'refund', v_amount, (v->>'lot')::bigint, case when v_kind = 'success_fee' then (v->>'sale')::uuid end,
            case when v_kind = 'topup_fee' then v_fee end, case when v_kind = 'cashout_fee' then v_fee end,
            left('Refunded: ' || (v->>'what'), 300), p_by)
    returning id into v_entry;
    update fee_refunds set balance_entry = v_entry where id = v_id;
  elsif v_to = 'account' then
    v_charge := billing_credit(v_fee, v_why, v_amount);
    update fee_refunds set billing_charge = v_charge where id = v_id;
  end if;
  if v_to <> 'card' then perform fee_refund_after(v_id, p_tell); end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'kind', v_kind, 'fee', v_fee, 'amount', v_amount, 'gst', v_gst, 'to', v_to,
    'status', case when v_to = 'card' then 'pending' else 'done' end, 'intent', case when v_to = 'card' then v->>'intent' end,
    'left', v_left - v_amount, 'note', case when (v->>'note')::boolean and v_to = 'balance' then 'AN-' || lpad(v_id::text, 5, '0') end);
end $$;

-- Once a refund is done (server only): a listing fee given back in full no longer counts as paid (a live listing keeps
-- what it shows, given free, saying why); a monthly charge for a listing the same; and the member is told.
create or replace function public.fee_refund_after(p_id bigint, p_tell boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare r fee_refunds%rowtype; v jsonb; f listing_fees%rowtype; l lots%rowtype; v_card text;
begin
  select * into r from fee_refunds where id = p_id;
  if not found or r.status <> 'done' then return; end if;
  v := fee_refund_of(r.kind, r.fee_id);
  -- the listing fee behind it, given back in full
  if (v->>'left')::numeric <= 0 then
    if r.kind = 'listing_fee' then
      select * into f from listing_fees where id = r.fee_id;
    elsif r.kind = 'billing' then
      select * into f from listing_fees where stripe_payment_intent = 'account:' || r.fee_id and kind = 'fee';
    end if;
    if f.id is not null and f.status = 'paid' then
      update listing_fees set status = 'refunded', refunded_at = now() where id = f.id;
      select * into l from lots where id = f.lot_id;
      if l.status = 'live' and f.plan is not null and r.by_staff is not null then
        insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, given_by, created_by)
        values (f.lot_id, f.seller_id, 'credit', f.amount, 0, left('Given by Tyrebiter: ' || r.why, 500), f.plan, r.by_staff, r.by_staff);
      end if;
    end if;
  end if;
  if not coalesce(p_tell, true) then return; end if;
  if r.to_where = 'card' then
    v_card := coalesce((select ' ending ' || c.last4 from payment_cards c where c.kind = r.kind and c.item = r.fee_id and c.last4 is not null),
                       (select ' ending ' || t.card_last4 from balance_topups t where r.kind = 'topup_fee' and t.id = r.fee_id and t.card_last4 is not null), '');
  end if;
  perform queue_notice(r.user_id, 'account', 'We''ve refunded ' || billing_money(r.amount),
    r.what || '. ' || case r.to_where
      when 'card' then 'It''s going back to your card' || v_card || ': it usually shows within 5 to 14 business days, depending on your bank.'
      when 'account' then 'It comes off your next monthly invoice.'
      else 'It''s back on your Tyrebiter balance.' end
    || ' Why: ' || r.why || case when r.why ~ '[.!?]$' then '' else '.' end
    || case when r.kind in ('listing_fee', 'store') and r.to_where <> 'account' then ' Your adjustment note AN-' || lpad(r.id::text, 5, '0') || ' is on your Balance page.' else '' end,
    case when r.to_where = 'account' then '/account/invoicing' else '/account/balance#refunds' end, 'fee-refund:' || r.id);
end $$;

-- Our team gives part or all of a fee back (Admin: a member's or a listing's fees)
create or replace function public.admin_fee_refund(p_kind text, p_fee bigint, p_amount numeric, p_why text, p_to text, p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return fee_refund_core(p_kind, p_fee, p_amount, p_why, p_to, auth.uid(), p_dry, true);
end $$;

-- What Stripe said (server only): the refund is made (once; the member told), or it couldn't be (nothing moved)
create or replace function public.fee_refund_card_done(p_id bigint, p_refund text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r fee_refunds%rowtype;
begin
  select * into r from fee_refunds where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if r.status = 'done' then return jsonb_build_object('status', 'done', 'note', case when r.kind in ('listing_fee', 'store') then 'AN-' || lpad(r.id::text, 5, '0') end); end if;
  if r.status <> 'pending' then raise exception 'fee_refund:that refund didn''t go through'; end if;
  update fee_refunds set status = 'done', done_at = now(), stripe_refund = left(nullif(btrim(coalesce(p_refund, '')), ''), 255), failure = null where id = p_id;
  perform fee_refund_after(p_id, true);
  return jsonb_build_object('status', 'done', 'note', case when r.kind in ('listing_fee', 'store') then 'AN-' || lpad(r.id::text, 5, '0') end);
end $$;

create or replace function public.fee_refund_card_failed(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r fee_refunds%rowtype;
begin
  select * into r from fee_refunds where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if r.status <> 'pending' then return jsonb_build_object('status', r.status); end if;
  update fee_refunds set status = 'failed', failure = left(coalesce(nullif(btrim(p_why), ''), 'Stripe didn''t make the refund'), 300) where id = p_id;
  return jsonb_build_object('status', 'failed');
end $$;

-- Stripe answered with a refund that isn't finished yet (a bank that takes its time): kept with Stripe's id, and the clock
-- asks Stripe about it every hour until it says (server only)
create or replace function public.fee_refund_card_waiting(p_id bigint, p_refund text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r fee_refunds%rowtype;
begin
  select * into r from fee_refunds where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if r.status <> 'pending' then return jsonb_build_object('status', r.status); end if;
  update fee_refunds set stripe_refund = coalesce(stripe_refund, left(nullif(btrim(coalesce(p_refund, '')), ''), 255)), asked_at = now() where id = p_id;
  return jsonb_build_object('status', 'pending');
end $$;

-- A card refund that didn't go through (Stripe said no, or never answered after six tries): the member's Balance page
-- says our team's on it, so our team is told, to give it back another way (onto their balance, from the member's staff
-- page) and tell them (server only)
create or replace function public.fee_refund_failed_tell() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'failed' and old.status is distinct from 'failed' then
    perform queue_staff_email(new.lot_id, 'A card refund didn''t go through: ' || billing_money(new.amount) || ' (' || left(new.what, 120) || ')',
      'We couldn''t refund ' || billing_money(new.amount) || ' to their card' || coalesce(' (Stripe: ' || new.failure || ')', '')
        || '. Their Balance page says our team''s on it: give it back onto their balance from their staff page (Fees and refunds), and tell them.',
      '/admin/users/' || new.user_id, 'fee-refund-failed:' || new.id);
  end if;
  return null;
end $$;

drop trigger if exists zz_fee_refund_failed on public.fee_refunds;
create trigger zz_fee_refund_failed after update of status on public.fee_refunds
  for each row execute function public.fee_refund_failed_tell();

-- card refunds still waiting on Stripe, for the clock (server only): one whose call never got an answer, a couple of
-- minutes on, to make again with the same key (Stripe answers with the same refund, never a second one: up to six
-- tries, all within minutes of the first, well inside the day Stripe keeps a key); and one Stripe's said is on its
-- way, to ask about each hour
create or replace function public.fee_refunds_pending(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  with x as (
    update fee_refunds set tries = tries + case when stripe_refund is null then 1 else 0 end, asked_at = p_now
     where id in (select id from fee_refunds where status = 'pending'
                     and ((stripe_refund is null and created_at < p_now - interval '2 minutes' and tries < 6)
                       or (stripe_refund is not null and coalesce(asked_at, created_at) < p_now - interval '1 hour'))
                   order by id limit 20)
    returning id, intent, amount, tries, stripe_refund)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'intent', intent, 'amount', amount, 'tries', tries, 'refund', stripe_refund) order by id), '[]'::jsonb)
    into v from x;
  -- asked six times without an answer: it didn't go through, and our team sees it
  update fee_refunds set status = 'failed', failure = 'Stripe didn''t answer after six tries'
   where status = 'pending' and stripe_refund is null and tries >= 6 and created_at < p_now - interval '2 minutes';
  return v;
end $$;

-- A success fee comes back when its sale is cancelled (migration 82's), whatever's left of it after any given back in
-- part: on the balance, or a credit on the monthly invoice. Recorded as a refund; the seller's told with the sale.
create or replace function public.parts_success_refund() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_charge bigint; v_entry bigint; v jsonb;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    select id into v_charge from billing_charges where sale_invoice = new.id and kind = 'success_fee';
    if v_charge is not null then
      v := fee_refund_of('billing', v_charge);
      if (v->>'left')::numeric > 0 then perform fee_refund_core('billing', v_charge, null, 'The sale was cancelled', null, null, false, false); end if;
      return null;
    end if;
    select id into v_entry from balance_entries where invoice_id = new.id and kind = 'success_fee';
    if v_entry is not null then
      v := fee_refund_of('success_fee', v_entry);
      if (v->>'left')::numeric > 0 then perform fee_refund_core('success_fee', v_entry, null, 'The sale was cancelled', null, null, false, false); end if;
    end if;
  end if;
  return null;
end $$;

-- A listing's fees given back by our team (migration 82's, for a listing that didn't go live or was taken down): now
-- through the one refund flow, each to where it was paid from but a card payment, which comes back to the balance as
-- it always did here. How much.
create or replace function public.admin_refund_listing_fee(p_lot bigint, p_reason text) returns numeric
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_reason text := left(btrim(coalesce(p_reason, '')), 300); v_total numeric := 0; f record; v jsonb; r jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_reason) < 5 then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- a listing that went live (and stayed up) had what it paid for
  if l.status not in ('draft', 'scheduled', 'cancelled') then raise exception 'refund_live'; end if;
  for f in select id from listing_fees where lot_id = p_lot and status = 'paid' and kind = 'fee' and amount > 0 order by id loop
    v := fee_refund_of('listing_fee', f.id);
    continue when v is null or (v->>'left')::numeric <= 0 or (v->>'pending')::boolean;
    r := fee_refund_core('listing_fee', f.id, null, v_reason, case when v->>'how' = 'card' then 'balance' end, auth.uid(), false, true);
    v_total := v_total + (r->>'amount')::numeric;
  end loop;
  if v_total = 0 then raise exception 'nothing_to_refund'; end if;
  return v_total;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The books, the GST receipts and Stripe's record
-- ---------------------------------------------------------------------------------------------------------------------
-- A refund posted (once it's done): the fee and its GST back, out of the card account or onto the member's balance. A
-- success fee's is posted from its balance entry (migration 71), and a monthly charge's from its credit (migration 82).
alter table public.ledger_journals drop constraint if exists ledger_journals_source_check;
alter table public.ledger_journals add constraint ledger_journals_source_check
  check (source in ('topup', 'withdrawal', 'listing_fee', 'store_payment', 'balance_entry', 'stripe', 'bank', 'billing_charge', 'billing_payment', 'fee_refund'));

create or replace function public.ledger_fee_refund(r public.fee_refunds) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_acct text;
begin
  if r.status <> 'done' or r.kind not in ('listing_fee', 'store', 'topup_fee', 'cashout_fee') then return null; end if;
  v_acct := case r.kind when 'listing_fee' then '4110' when 'topup_fee' then '4140' when 'cashout_fee' then '4150'
            else case when coalesce((select plan = any (dealer_tiers()) from store_payments where id = r.fee_id), false) then '4160' else '4120' end end;
  return ledger_post('fee_refund', r.id::text, 'refunded', r.done_at, r.user_id, r.lot_id,
    left('Refunded ' || case r.kind when 'listing_fee' then 'a listing fee' when 'store' then 'a store payment' when 'topup_fee' then 'a top-up fee' else 'a withdrawal fee' end
      || case when r.to_where = 'card' then ' to the card' else ' to the balance' end || coalesce(', listing ' || r.lot_id, '')
      || case when r.kind in ('listing_fee', 'store') then ' (AN-' || lpad(r.id::text, 5, '0') || ')' else '' end, 300),
    jsonb_build_array(ledger_line(v_acct, r.amount - r.gst), ledger_line('2200', r.gst),
      case when r.to_where = 'card' then ledger_line('1110', -r.amount) else ledger_line('2110', -r.amount, r.user_id) end));
end $$;

create or replace function public.ledger_on_fee_refund() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then perform ledger_fee_refund(new); end if;
  return null;
end $$;
drop trigger if exists zz_ledger on public.fee_refunds;
create trigger zz_ledger after insert or update of status on public.fee_refunds for each row execute function public.ledger_on_fee_refund();

-- a listing fee (migration 82's): one given back through the refund flow is posted from its refunds, never again here
create or replace function public.ledger_listing_fee(f public.listing_fees, p_event text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_balance boolean := coalesce(f.stripe_payment_intent, '') like 'balance:%';
begin
  if f.kind <> 'fee' or f.amount <= 0 then return null; end if;
  -- on a business's account (migration 82): posted as its charge, and given back as its credit
  if coalesce(f.stripe_payment_intent, '') like 'account:%' then return null; end if;
  if p_event = 'paid' then
    return ledger_post('listing_fee', f.id::text, 'paid', p_at, f.seller_id, f.lot_id,
      'Listing fee, listing ' || f.lot_id || case when v_balance then ' (from the balance)' else ' (card)' end,
      jsonb_build_array(
        case when v_balance then ledger_line('2110', f.amount, f.seller_id) else ledger_line('1110', f.amount) end,
        ledger_line('4110', -(f.amount - f.gst)), ledger_line('2200', -f.gst)));
  elsif p_event = 'refunded' then
    if exists (select 1 from fee_refunds r where r.kind = 'listing_fee' and r.fee_id = f.id) then return null; end if;
    return ledger_post('listing_fee', f.id::text, 'refunded', p_at, f.seller_id, f.lot_id, 'Listing fee refunded to the balance, listing ' || f.lot_id,
      jsonb_build_array(ledger_line('4110', f.amount - f.gst), ledger_line('2200', f.gst), ledger_line('2110', -f.amount, f.seller_id)));
  end if;
  return null;
end $$;

-- the daily money check (migration 82's): refunds through the refund flow posted from their own rows
create or replace function public.ledger_check() returns jsonb
language sql stable security definer set search_path = public as $$
  with mem as (
    select coalesce(a.u, b.u) u, coalesce(a.s, 0) ledger, coalesce(b.s, 0) balance
      from (select member u, -sum(amount) s from ledger_lines where account = '2110' group by 1) a
      full join (select user_id u, sum(amount) s from balance_entries group by 1) b on b.u = a.u
    union all
    -- what each business owes on its account (migration 82): its charges less its payments
    select coalesce(a.u, b.u), coalesce(a.s, 0), coalesce(b.s, 0)
      from (select member u, sum(amount) s from ledger_lines where account = '1130' group by 1) a
      full join (select u, sum(s) s from (select user_id u, amount s from billing_charges
                                          union all select user_id, -amount from billing_payments where status = 'paid') x group by 1) b on b.u = a.u
  )
  select jsonb_build_object(
    'total', (select coalesce(sum(amount), 0) from ledger_lines),
    'unbalanced', (select count(*) from (select journal_id from ledger_lines group by 1 having sum(amount) <> 0) x),
    'members_off', (select count(*) from mem where ledger <> balance),
    'members_gap', (select coalesce(sum(abs(ledger - balance)), 0) from mem),
    'unposted', (
        (select count(*) from balance_topups t where t.status = 'paid'
           and not exists (select 1 from ledger_journals j where j.source = 'topup' and j.ref = t.id::text and j.event = 'paid'))
      + (select count(*) from balance_withdrawals w
           where not exists (select 1 from ledger_journals j where j.source = 'withdrawal' and j.ref = w.id::text and j.event = 'requested')
              or (w.status in ('paid', 'cancelled') and not exists (select 1 from ledger_journals j where j.source = 'withdrawal' and j.ref = w.id::text and j.event = w.status)))
      + (select count(*) from listing_fees f where f.kind = 'fee' and f.amount > 0 and coalesce(f.stripe_payment_intent, '') not like 'account:%'
           and (not exists (select 1 from ledger_journals j where j.source = 'listing_fee' and j.ref = f.id::text and j.event = 'paid')
                or (f.status = 'refunded' and not exists (select 1 from ledger_journals j where j.source = 'listing_fee' and j.ref = f.id::text and j.event = 'refunded')
                    and not exists (select 1 from fee_refunds r where r.kind = 'listing_fee' and r.fee_id = f.id))))
      + (select count(*) from store_payments p where p.amount > 0 and coalesce(p.stripe_invoice, '') not like 'account:%'
           and (not exists (select 1 from ledger_journals j where j.source = 'store_payment' and j.ref = p.id::text and j.event = 'paid')
                or (p.status = 'refunded' and not exists (select 1 from ledger_journals j where j.source = 'store_payment' and j.ref = p.id::text and j.event = 'refunded'))))
      + (select count(*) from balance_entries e
           where (e.kind in ('success_fee', 'adjustment') or (e.kind = 'refund' and e.invoice_id is not null))
             and not exists (select 1 from ledger_journals j where j.source = 'balance_entry' and j.ref = e.id::text and j.event = 'posted'))
      + (select count(*) from billing_charges c
           where not exists (select 1 from ledger_journals j where j.source = 'billing_charge' and j.ref = c.id::text and j.event = 'posted'))
      + (select count(*) from billing_payments x where x.status = 'paid'
           and not exists (select 1 from ledger_journals j where j.source = 'billing_payment' and j.ref = x.id::text and j.event = 'paid'))
      -- refunds through the refund flow (migration 142)
      + (select count(*) from fee_refunds r where r.status = 'done' and r.kind in ('listing_fee', 'store', 'topup_fee', 'cashout_fee')
           and not exists (select 1 from ledger_journals j where j.source = 'fee_refund' and j.ref = r.id::text and j.event = 'refunded'))),
    'journals', (select count(*) from ledger_journals),
    'held', (select coalesce(sum(amount), 0) from balance_entries))
$$;

-- the monthly GST receipt's lines (migration 56's): a top-up or withdrawal fee given back comes off the month it's
-- given back in, as a success fee does
create or replace function public.gst_receipt_rows(p_user uuid, p_from timestamptz, p_to timestamptz)
returns table (at timestamptz, kind text, amount numeric, ref text, base numeric, lot_id bigint, title text)
language sql stable security definer set search_path = public as $$
  select t.paid_at, 'topup_fee', t.fee, t.reference, t.amount, null::bigint, null::text
    from balance_topups t
    where t.user_id = p_user and t.status = 'paid' and t.fee > 0 and t.paid_at >= p_from and t.paid_at < p_to
  union all
  select w.paid_at, 'cashout_fee', w.fee, null, w.amount, null, null
    from balance_withdrawals w
    where w.user_id = p_user and w.status = 'paid' and w.fee > 0 and w.paid_at >= p_from and w.paid_at < p_to
  union all
  select e.created_at, case when e.kind = 'success_fee' then 'success_fee' else 'success_refund' end, -e.amount, null, null, e.lot_id, l.title
    from balance_entries e left join lots l on l.id = e.lot_id
    where e.user_id = p_user and e.created_at >= p_from and e.created_at < p_to
      and (e.kind = 'success_fee' or (e.kind = 'refund' and e.invoice_id is not null))
  union all
  select r.done_at, r.kind || '_refund', -r.amount, t.reference, coalesce(t.amount, w.amount), null, null
    from fee_refunds r left join balance_topups t on r.kind = 'topup_fee' and t.id = r.fee_id
         left join balance_withdrawals w on r.kind = 'cashout_fee' and w.id = r.fee_id
    where r.user_id = p_user and r.status = 'done' and r.kind in ('topup_fee', 'cashout_fee') and r.done_at >= p_from and r.done_at < p_to
$$;

-- Stripe's record (migration 72's): a refund we made to a card is ours, matched by Stripe's own id for it
create or replace function public.stripe_line_problem(l public.stripe_lines) returns text
language plpgsql stable security definer set search_path = public as $$
declare m record;
begin
  if l.currency <> 'aud' then return 'Not in Australian dollars (' || upper(l.currency) || ')'; end if;
  if l.category = 'charge' or l.type in ('charge', 'payment') then
    select * into m from stripe_payment_of(l.intent, l.invoice);
    if m.matched is null then
      -- given straight back (a second payment for something already paid): nothing of it is ours
      if exists (select 1 from stripe_lines r where r.intent = l.intent and r.id <> l.id and (r.category = 'refund' or r.type = 'refund') and r.amount = -l.amount) then
        return null;
      end if;
      return 'A card payment we haven''t recorded';
    end if;
    if m.amount <> l.amount then
      return 'Stripe took $' || to_char(l.amount, 'FM999,999,990.00') || '; we recorded $' || to_char(m.amount, 'FM999,999,990.00');
    end if;
    return null;
  elsif l.category = 'refund' or l.type = 'refund' then
    -- a fee we gave back to the card it was paid with (migration 142)
    if exists (select 1 from fee_refunds r where r.stripe_refund = l.source and r.status in ('pending', 'done') and r.amount = -l.amount) then return null; end if;
    if exists (select 1 from fee_refunds r where r.stripe_refund = l.source) then
      return 'Stripe refunded $' || to_char(-l.amount, 'FM999,999,990.00') || '; our refund was for a different amount';
    end if;
    select * into m from stripe_payment_of(l.intent, l.invoice);
    if m.matched is null then return null; end if;
    if m.refunded and m.matched like 'store_payment:%' then return null; end if;
    return 'A card refund of something we recorded as paid';
  elsif l.category in ('fee', 'payout', 'payout_reversal') or l.type in ('payout', 'payout_failure', 'stripe_fee', 'stripe_fx_fee') then
    return null;
  end if;
  return 'Stripe did something we don''t post (' || l.type || coalesce(', ' || nullif(l.category, ''), '') || ')';
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What members and our team see, and the adjustment note
-- ---------------------------------------------------------------------------------------------------------------------
-- one refund, as members and our team see it
create or replace function public.fee_refund_doc(r public.fee_refunds) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'fee', r.fee_id, 'what', r.what, 'ref', r.ref, 'amount', r.amount, 'gst', r.gst,
    'to', r.to_where, 'why', r.why, 'status', r.status, 'at', coalesce(r.done_at, r.created_at), 'lot', r.lot_id,
    -- where it's written down: an adjustment note of its own, the month's GST receipt, or the monthly invoice
    'note', case when r.kind in ('listing_fee', 'store') and r.to_where <> 'account' and r.status = 'done' then 'AN-' || lpad(r.id::text, 5, '0') end,
    'receipt', case when r.kind in ('success_fee', 'topup_fee', 'cashout_fee') and r.status = 'done' then to_char(brisbane_month(r.done_at), 'YYYY-MM') end,
    'invoice', (select billing_number(c.invoice_id) from billing_charges c where c.id = r.billing_charge and c.invoice_id is not null))
$$;

-- a member's own refunds, newest first
create or replace function public.my_refunds() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(fee_refund_doc(r) order by r.done_at desc, r.id desc), '[]'::jsonb)
    from fee_refunds r
   where r.id in (select x.id from fee_refunds x where x.user_id = (select auth.uid()) and x.status = 'done' order by x.done_at desc, x.id desc limit 200)
$$;

-- An adjustment note (the member's own, or our team's): everything the 2022 determination asks of one. It says it's an
-- adjustment note and that the price went down; who we are and our ABN; who it's for (their business's name and ABN
-- when they have them); the day; why; the GST in the decrease; and the price before and after.
create or replace function public.fee_refund_note(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r fee_refunds%rowtype; v_before numeric; v_card jsonb;
begin
  select * into r from fee_refunds where id = p_id;
  if not found or r.status <> 'done' or r.kind not in ('listing_fee', 'store') or r.to_where = 'account' then return null; end if;
  if r.user_id is distinct from (select auth.uid()) and not is_admin() then return null; end if;
  -- what was left of the price before this refund: the fee less those done before it
  select r.fee_amount - coalesce(sum(x.amount), 0) into v_before from fee_refunds x
   where x.kind = r.kind and x.fee_id = r.fee_id and x.status = 'done' and (x.done_at < r.done_at or (x.done_at = r.done_at and x.id < r.id));
  if r.to_where = 'card' then
    select jsonb_build_object('brand', c.brand, 'last4', c.last4) into v_card from payment_cards c where c.kind = r.kind and c.item = r.fee_id;
  end if;
  return jsonb_build_object('id', r.id, 'number', 'AN-' || lpad(r.id::text, 5, '0'), 'issued', r.done_at, 'kind', r.kind,
    'ref', r.ref, 'fee_at', r.fee_at, 'what', r.what, 'fee', r.fee_amount, 'fee_gst', r.fee_gst,
    'before', v_before, 'amount', r.amount, 'gst', r.gst, 'after', v_before - r.amount, 'why', r.why, 'to', r.to_where, 'card', v_card,
    'store', (select jsonb_build_object('name', s.name, 'slug', s.slug, 'abn', s.abn) from stores s where s.id = r.store_id),
    'who', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'company_name', p.company_name, 'abn', p.abn)
              from profiles p where p.id = r.user_id));
end $$;

-- A member's or a listing's fees, each with what's been given back of it and what's left, and their refunds (our team)
create or replace function public.admin_fees(p_user uuid, p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_fees jsonb := '[]'::jsonb; v_refunds jsonb; x record; v jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_user is null and p_lot is null then return null; end if;
  for x in
    select * from (
      (select 'listing_fee'::text k, f.id, f.paid_at at from listing_fees f
        where f.kind = 'fee' and f.amount > 0 and (f.lot_id = p_lot or (p_lot is null and f.seller_id = p_user)) order by f.paid_at desc limit 100)
      union all
      (select 'success_fee', e.id, e.created_at from balance_entries e
        where e.kind = 'success_fee' and e.amount < 0 and (e.lot_id = p_lot or (p_lot is null and e.user_id = p_user)) order by e.created_at desc limit 100)
      union all
      (select 'billing', c.id, c.charged_at from billing_charges c
        where c.kind = 'success_fee' and (c.lot_id = p_lot or (p_lot is null and c.user_id = p_user)) order by c.charged_at desc limit 100)
      union all
      (select 'store', s.id, s.paid_at from store_payments s join stores st on st.id = s.store_id
        where p_lot is null and st.owner_id = p_user and s.amount > 0 order by s.paid_at desc limit 50)
      union all
      (select 'billing', c.id, c.charged_at from billing_charges c
        where p_lot is null and c.user_id = p_user and c.kind = 'store_setup' order by c.charged_at desc limit 20)
      union all
      (select 'topup_fee', t.id, t.paid_at from balance_topups t
        where p_lot is null and t.user_id = p_user and t.status = 'paid' and t.fee > 0 order by t.paid_at desc limit 50)
      union all
      (select 'cashout_fee', w.id, w.paid_at from balance_withdrawals w
        where p_lot is null and w.user_id = p_user and w.status = 'paid' and w.fee > 0 order by w.paid_at desc limit 50)
    ) q order by q.at desc nulls last
  loop
    v := fee_refund_of(x.k, x.id);
    continue when v is null;
    -- what our team presses: the fee as it's listed (a listing fee or a store's month, even on the monthly invoice)
    v_fees := v_fees || jsonb_build_array(v || jsonb_build_object('item', x.k, 'item_id', x.id));
  end loop;
  select coalesce(jsonb_agg(fee_refund_doc(r) order by r.created_at desc, r.id desc), '[]'::jsonb) into v_refunds
    from fee_refunds r
   where r.id in (select y.id from fee_refunds y
                   where (p_lot is not null and y.lot_id = p_lot) or (p_lot is null and y.user_id = p_user)
                   order by y.created_at desc, y.id desc limit 100);
  return jsonb_build_object('fees', v_fees, 'refunds', v_refunds);
end $$;

-- Their sales through the API for businesses (migration 140's): each with where telling us it fell through is up to, and
-- what they can tell us now
create or replace function public.api_sales(p_since timestamptz, p_limit int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object('sales', coalesce((
    select jsonb_agg(s.doc order by s.created_at desc)
      from (select i.created_at, jsonb_build_object('id', i.id, 'ref', i.ref, 'listing_id', i.lot_id, 'title', l.title, 'created_at', i.created_at,
                     'sold_via', i.sold_via, 'quantity', i.quantity, 'price', i.price) || coalesce(sale_contacts(i.id), '{}'::jsonb)
                     || jsonb_build_object('problem', failed_sale_view(i.id), 'fall_through', failed_sale_options(i.id)) as doc
              from invoices i join lots l on l.id = i.lot_id
             where l.seller_id = u and i.pay_method = 'direct' and not (i.status = 'cancelled' and i.cancelled_by is null)
               and (p_since is null or greatest(i.created_at, coalesce(i.delivery_at, i.created_at), coalesce(i.balance_paid_at, i.created_at),
                      coalesce(i.buyer_says_paid_at, i.created_at), coalesce(i.sent_at, i.created_at), coalesce(i.cancelled_at, i.created_at),
                      coalesce((select max(greatest(sp.created_at, coalesce(sp.answered_at, sp.created_at), coalesce(sp.decided_at, sp.created_at)))
                                  from sale_problems sp where sp.invoice_id = i.id), i.created_at)) > p_since)
             order by i.created_at desc limit greatest(least(coalesce(p_limit, 50), 100), 1)) s), '[]'::jsonb));
end $$;

-- One of their sales through the API for businesses, as api_sales() gives each (the same doc): what answers a change to
-- it (sales/{id}/paid, sent, shipping, refunded, problem and its withdrawal). A seller reads their buyers' invoices only
-- through these (invoices_own is the buyer's), so the answer is never empty.
create or replace function public.api_sale(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'not_signed_in'; end if;
  return (select jsonb_build_object('id', i.id, 'ref', i.ref, 'listing_id', i.lot_id, 'title', l.title, 'created_at', i.created_at,
                     'sold_via', i.sold_via, 'quantity', i.quantity, 'price', i.price) || coalesce(sale_contacts(i.id), '{}'::jsonb)
                     || jsonb_build_object('problem', failed_sale_view(i.id), 'fall_through', failed_sale_options(i.id))
            from invoices i join lots l on l.id = i.lot_id
           where i.id = p_invoice and l.seller_id = u and i.pay_method = 'direct');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.failed_sale_reason_label(text) from public, anon;
grant execute on function public.failed_sale_reason_label(text) to authenticated, service_role;
revoke all on function public.failed_sale_options(uuid) from public, anon;
grant execute on function public.failed_sale_options(uuid) to authenticated, service_role;
revoke all on function public.failed_sale_view(uuid) from public, anon;
grant execute on function public.failed_sale_view(uuid) to authenticated, service_role;
revoke all on function public.seller_report_failed_sale(uuid, text, text) from public, anon;
grant execute on function public.seller_report_failed_sale(uuid, text, text) to authenticated, service_role;
revoke all on function public.failed_sale_cancel(bigint, text, uuid, text) from public, anon, authenticated;
grant execute on function public.failed_sale_cancel(bigint, text, uuid, text) to service_role;
revoke all on function public.buyer_answer_failed_sale(bigint, boolean, text) from public, anon;
grant execute on function public.buyer_answer_failed_sale(bigint, boolean, text) to authenticated, service_role;
revoke all on function public.seller_withdraw_failed_sale(bigint) from public, anon;
grant execute on function public.seller_withdraw_failed_sale(bigint) to authenticated, service_role;
revoke all on function public.failed_sales_due(timestamptz) from public, anon, authenticated;
grant execute on function public.failed_sales_due(timestamptz) to service_role;
revoke all on function public.admin_failed_sale(bigint, boolean, boolean, text) from public, anon;
grant execute on function public.admin_failed_sale(bigint, boolean, boolean, text) to authenticated, service_role;
revoke all on function public.seller_lot_sale(bigint) from public, anon;
grant execute on function public.seller_lot_sale(bigint) to authenticated, service_role;
revoke all on function public.seller_lot_sales(bigint) from public, anon;
grant execute on function public.seller_lot_sales(bigint) to authenticated, service_role;
revoke all on function public.queue_items() from public, anon, authenticated;
grant execute on function public.queue_items() to service_role;
revoke all on function public.market_ops_facts(timestamptz) from public, anon, authenticated;
grant execute on function public.market_ops_facts(timestamptz) to service_role;
revoke all on function public.fee_refund_of(text, bigint) from public, anon, authenticated;
grant execute on function public.fee_refund_of(text, bigint) to service_role;
revoke all on function public.billing_credit(bigint, text, numeric) from public, anon, authenticated;
grant execute on function public.billing_credit(bigint, text, numeric) to service_role;
revoke all on function public.fee_refund_core(text, bigint, numeric, text, text, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.fee_refund_core(text, bigint, numeric, text, text, uuid, boolean, boolean) to service_role;
revoke all on function public.fee_refund_after(bigint, boolean) from public, anon, authenticated;
grant execute on function public.fee_refund_after(bigint, boolean) to service_role;
revoke all on function public.admin_fee_refund(text, bigint, numeric, text, text, boolean) from public, anon;
grant execute on function public.admin_fee_refund(text, bigint, numeric, text, text, boolean) to authenticated, service_role;
revoke all on function public.fee_refund_card_done(bigint, text) from public, anon, authenticated;
grant execute on function public.fee_refund_card_done(bigint, text) to service_role;
revoke all on function public.fee_refund_card_failed(bigint, text) from public, anon, authenticated;
grant execute on function public.fee_refund_card_failed(bigint, text) to service_role;
revoke all on function public.fee_refund_card_waiting(bigint, text) from public, anon, authenticated;
grant execute on function public.fee_refund_card_waiting(bigint, text) to service_role;
revoke all on function public.fee_refund_failed_tell() from public, anon, authenticated;
revoke all on function public.fee_refunds_pending(timestamptz) from public, anon, authenticated;
grant execute on function public.fee_refunds_pending(timestamptz) to service_role;
revoke all on function public.parts_success_refund() from public, anon, authenticated;
revoke all on function public.admin_refund_listing_fee(bigint, text) from public, anon;
grant execute on function public.admin_refund_listing_fee(bigint, text) to authenticated, service_role;
revoke all on function public.ledger_fee_refund(public.fee_refunds) from public, anon, authenticated;
grant execute on function public.ledger_fee_refund(public.fee_refunds) to service_role;
revoke all on function public.ledger_on_fee_refund() from public, anon, authenticated;
revoke all on function public.ledger_listing_fee(public.listing_fees, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ledger_listing_fee(public.listing_fees, text, timestamptz) to service_role;
revoke all on function public.ledger_check() from public, anon, authenticated;
grant execute on function public.ledger_check() to service_role;
revoke all on function public.gst_receipt_rows(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.gst_receipt_rows(uuid, timestamptz, timestamptz) to service_role;
revoke all on function public.stripe_line_problem(public.stripe_lines) from public, anon, authenticated;
grant execute on function public.stripe_line_problem(public.stripe_lines) to service_role;
revoke all on function public.fee_refund_doc(public.fee_refunds) from public, anon, authenticated;
grant execute on function public.fee_refund_doc(public.fee_refunds) to service_role;
revoke all on function public.my_refunds() from public, anon;
grant execute on function public.my_refunds() to authenticated, service_role;
revoke all on function public.fee_refund_note(bigint) from public, anon;
grant execute on function public.fee_refund_note(bigint) to authenticated, service_role;
revoke all on function public.api_sales(timestamptz, int) from public, anon;
grant execute on function public.api_sales(timestamptz, int) to authenticated, service_role;
revoke all on function public.api_sale(uuid) from public, anon;
grant execute on function public.api_sale(uuid) to authenticated, service_role;
revoke all on function public.admin_fees(uuid, bigint) from public, anon;
grant execute on function public.admin_fees(uuid, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The terms' version: 26 December 2026 (a sale that falls through, Trade Me's way, in section 8 of the terms and
--    section 6 of the seller terms; a refund of our fees back the way it was paid, in section 3 and section 4). Members
--    agree to them again before they next bid, buy or list
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-26", "seller_version": "2026-12-26"}' where key = 'terms';
