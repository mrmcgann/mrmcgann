-- =====================================================================================================================
-- Two faults found while testing Make an offer (migration 151; register section 100)
--
-- 1. When a marketplace seller confirmed they'd been paid, the agent model's notices still went out beside the right one:
--    the seller was told "the buyer has paid us… we pay you", the buyer to wait for our address and release code and that
--    storage applies, and our team to agree a collection time. None of it is true of a marketplace sale (pay_method
--    'direct'): the buyer pays the seller, and the two of them arrange the rest. Nothing of the kind is made for one now.
--    Migration 36's function otherwise (tests/unit/makeoffer.test.mjs holds it).
-- 2. The steps bidding goes up by were a truck auction's ($100 under $5,000, then $250 and $500), so after a $10 bid on a car
--    part the next had to be $110. In the marketplace they're Trade Me's now, in whole dollars as our bids are: $1 up to
--    $200, $5 to $1,000, $10 to $5,000, $50 to $25,000, then $100 (its 50 cents up to $20 is $1 here). The agent model keeps
--    its own.
-- =====================================================================================================================

create or replace function public.start_ownership_transfer() returns trigger
language plpgsql security definer set search_path = public as $$
declare l record; v_reg text; n int; d record; v_where text; v_job text; v_admins uuid[];
begin
  -- a marketplace sale is between the two of them (migration 151): seller_confirm_paid() has said what happens next, and we
  -- never hold the money, book the pick-up or send a release code
  if new.pay_method = 'direct' then return null; end if;
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    select title, registration, rego_plate, rego_state, state, suburb, depot_id, collect_from into l from lots where id = new.lot_id;
    v_reg := coalesce(l.registration, case when coalesce(l.rego_plate, '') <> '' then 'registered' else 'unregistered' end);
    insert into ownership_transfers (invoice_id, lot_id, buyer_id, registration, rego_state)
      values (new.id, new.lot_id, new.buyer_id, v_reg, coalesce(l.rego_state, l.state))
      on conflict (invoice_id) do nothing;
    get diagnostics n = row_count;
    select array_agg(id) into v_admins from profiles where role = 'admin';

    if l.collect_from = 'seller' then
      -- No tow and no depot: the buyer books a time and collects it where it is.
      v_where := coalesce(nullif(l.suburb, '') || ', ' || l.state, 'where it is kept');
      if n > 0 then
        perform queue_notice(new.buyer_id, 'account', 'Paid in full. Here''s what happens next',
          case when v_reg = 'registered'
            then 'Book a time on your invoice to collect the ' || l.title || ' from the seller in ' || v_where || '. Your invoice also has the steps to put it in your name in ' || coalesce(l.rego_state, l.state) || '.'
            else 'The ' || l.title || ' is sold unregistered: say on your invoice how you''ll move it (a carrier, your own float or trailer, or a permit), then book a time to collect it from the seller in ' || v_where || '.' end
          || ' We confirm the time with the seller, then send you the address and your release code.',
          '/account/invoices/' || new.id, 'transfer-start:' || new.id);
        perform queue_seller_notice(new.lot_id, 'Paid in full. Next: the handover',
          'The buyer has paid us for the ' || l.title || '. They''ll book a time to collect it from you, and we''ll agree it with you first. '
            || 'Keep it as it was listed, with all the keys. Hand it over only to the person whose release code works on the handover link we send you, and never take money from anyone: we pay you.'
            || case when v_reg = 'registered' then ' We lodge the notice of disposal for you.' else '' end,
          '/sell/dashboard', 'transfer-seller:' || new.id);
        if v_admins is not null then
          perform queue_notice_many(v_admins, 'staff', 'Paid in full: ' || l.title,
            case when v_reg = 'registered' then 'Lodge the owner''s notice of disposal (Admin → Transfers): the buyer can book a collection once it''s lodged. ' else '' end
              || 'When the buyer asks for a time, agree it with the seller and confirm it in Admin → Collections.',
            case when v_reg = 'registered' then '/admin/transfers' else '/admin/collections' end, 'paid-seller-collect:' || new.id);
        end if;
      end if;
      perform collection_ready(new.id);
      return null;
    end if;

    insert into transport_jobs (invoice_id, lot_id, buyer_id, depot_id) values (new.id, new.lot_id, new.buyer_id, l.depot_id)
      on conflict (invoice_id) do nothing returning ref into v_job;
    select name, suburb, state into d from depots where id = l.depot_id;
    v_where := case when d.suburb is not null then 'our depot in ' || d.suburb || ', ' || d.state else 'our depot' end;
    if n > 0 then
      perform queue_notice(new.buyer_id, 'account', 'Paid in full. Here''s what happens next',
        case when v_reg = 'registered'
          then 'Transfer the registration of the ' || l.title || ' into your name (your invoice has the steps for ' || coalesce(l.rego_state, l.state) || '). Meanwhile our transport partner picks it up and takes it to ' || v_where || '. Once both are done, you book a time to collect it there.'
          else 'The ' || l.title || ' is sold unregistered: confirm the certificate of sale and how you''ll move it. Meanwhile our transport partner picks it up and takes it to ' || v_where || ', where you collect it.' end,
        '/account/invoices/' || new.id, 'transfer-start:' || new.id);
      perform queue_seller_notice(new.lot_id, 'Paid in full. Next: the pickup',
        'The buyer has paid for the ' || l.title || '. Our transport partner will call you to book a time to pick it up'
          || case when v_reg = 'registered' then '. Also lodge your part of the registration transfer in ' || coalesce(l.rego_state, l.state) || ': the steps are in your seller dashboard' else '' end
          || '. Keep it as it was listed, with all the keys. If anyone else contacts you about it, don''t deal with them: tell us.',
        '/sell/dashboard', 'transfer-seller:' || new.id);
    end if;
    if v_job is not null and v_admins is not null then
      perform queue_notice_many(v_admins, 'staff', 'Book a pickup: ' || l.title,
        v_job || ' is paid in full. Book our transport partner to pick it up from the seller and take it to ' || coalesce(d.name, 'a depot (choose one first)') || '. Admin → Transport.',
        '/admin/transport', 'transport-new:' || v_job);
    end if;
  end if;
  return null;
end $$;

-- what was made for marketplace sales before this
delete from public.ownership_transfers t using public.invoices i where i.id = t.invoice_id and i.pay_method = 'direct';
delete from public.transport_jobs t using public.invoices i where i.id = t.invoice_id and i.pay_method = 'direct';

-- BID_STEPS and bidIncrement() in src/lib/format.ts
create or replace function public.bid_increment(p_amount numeric) returns numeric
language sql stable set search_path = public as $$
  select case when platform_mode()
    then case when p_amount < 200 then 1 when p_amount < 1000 then 5 when p_amount < 5000 then 10 when p_amount < 25000 then 50 else 100 end
    else case when p_amount < 5000 then 100 when p_amount < 20000 then 250 else 500 end end::numeric
$$;
