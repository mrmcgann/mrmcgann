-- Editing a live listing, the Trade Me way (the Trade Me spec, "Still to build" 1; register section 27).
--
-- Until the first bid, the seller changes their own live listing: its details, photos, price and pick-up and payment.
-- What it was listed under stays (its category, its state, whose clock it closes on, and how long it runs), a Buy Now
-- price can be changed or taken off but not added, and once it has been live 7 days a vehicle's make, model, year and
-- kind stay too (Trade Me's rules for a car). Once there's a bid, the details stay as bidders saw them: the seller can
-- still lower the reserve, change the photos and answer questions, and anything else is corrected by us.
--
-- A change to a key fact is logged on the listing, everyone watching (or bidding) is told, and a listing closing within
-- 24 hours stays open 24 hours after it (lot_corrections_log, unchanged). Raising the reserve (or, with no reserve, the
-- Buy Now price) into a higher price band costs the difference, from the seller's balance, once they've agreed to it
-- (Trade Me: "if the asking price of a live listing is increased, this may increase your listing fee"); lowering it
-- refunds nothing.
--
-- The server checks the form with the website's own rules (src/lib/listItem.ts, Words/ListItem.cs) and then calls this
-- for the signed-in seller, the way it writes their drafts: members never call it themselves.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The band a listing is priced in: the highest it was paid in (after a raise, the new one), else its band now
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_lot_band(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select case when (select category from lots where id = p_lot) = any (parts_categories()) then 3
    else coalesce((select max((plan->>'band')::int) from listing_fees where lot_id = p_lot and status = 'paid' and plan ? 'band'),
                  listing_band(listing_basis(p_lot))) end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The seller's change to their live listing
-- ---------------------------------------------------------------------------------------------------------------------
-- p_row: the listing as the seller's form makes it (listingRow()); only the columns a seller writes are taken from it.
-- p_reserve: the reserve, or null for none. p_pay: what the seller agreed to pay for a higher price band (the first try
-- without it is refused with edit_fee:<amount>, so they see the amount before anything is taken).
create or replace function public.seller_edit_listing(p_lot bigint, p_seller uuid, p_row jsonb, p_reserve numeric, p_pay numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l lots%rowtype; v_new lots%rowtype;
  v_fields jsonb; v_band int; v_new_band int; v_plan jsonb; v_due numeric := 0; v_bal numeric; v_entry bigint; v_ends timestamptz;
begin
  select * into l from lots where id = p_lot for update;
  if not found or p_seller is null or l.seller_id is distinct from p_seller then raise exception 'edit_not_yours'; end if;
  -- the marketplace's own listings (the agent model's are corrected by our team)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'edit_not_yours'; end if;
  if l.status <> 'live' or l.live_state is not null or l.ends_at is null or l.ends_at <= now() then raise exception 'edit_closed'; end if;
  if l.bid_count > 0 then raise exception 'edit_bids'; end if;

  -- what it was listed under stays
  v_new := jsonb_populate_record(l, coalesce(p_row, '{}'::jsonb));
  if v_new.category is distinct from l.category then raise exception 'edit_category'; end if;
  if v_new.state is distinct from l.state then raise exception 'edit_state'; end if;
  if v_new.run_days is distinct from l.run_days or v_new.end_hour is distinct from l.end_hour then raise exception 'edit_close'; end if;
  if l.buy_now_price is null and v_new.buy_now_price is not null then raise exception 'edit_buy_now'; end if;
  if not (l.category = any (parts_categories())) and coalesce(l.published_at, l.starts_at, now()) <= now() - interval '7 days'
     and (v_new.kind, v_new.make, v_new.model, v_new.year) is distinct from (l.kind, l.make, l.model, l.year) then
    raise exception 'edit_vehicle';
  end if;

  -- the prices, whole dollars: the reserve at least the start, a Buy Now above the start and at least the reserve
  if v_new.start_price is null or v_new.start_price < 1 or v_new.start_price <> round(v_new.start_price) or v_new.start_price > 5000000
     or (p_reserve is not null and (p_reserve <> round(p_reserve) or p_reserve < v_new.start_price or p_reserve > 10000000))
     or (v_new.buy_now_price is not null and (v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price <= v_new.start_price
         or (p_reserve is not null and v_new.buy_now_price < p_reserve))) then
    raise exception 'invalid_amount';
  end if;

  -- a higher price band costs the difference (never for parts, whose band is their category)
  if not (l.category = any (parts_categories())) then
    v_band := listing_lot_band(p_lot);
    v_new_band := listing_band(coalesce(p_reserve, v_new.buy_now_price, 0));
    if v_new_band > v_band then
      v_plan := listing_plan_merge(p_lot, null);
      v_due := round(greatest(listing_price(v_plan, v_new_band) - listing_paid_value(p_lot), 0), 2);
    end if;
  end if;
  if v_due > 0 then
    if p_pay is null or p_pay < v_due then raise exception 'edit_fee:%', trim_scale(v_due); end if;
    if not is_authenticated(p_seller) then raise exception 'not_authenticated'; end if;
    perform pg_advisory_xact_lock(hashtext('balance:' || p_seller::text));
    v_bal := balance_of(p_seller);
    if v_bal < v_due then raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal); end if;
    insert into balance_entries (user_id, kind, amount, lot_id, note)
    values (p_seller, 'listing_fee', -v_due, p_lot, left('Listing fee, higher price band: ' || l.title, 300)) returning id into v_entry;
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
    values (p_lot, p_seller, 'fee', v_due, round(v_due / 11, 2), 'balance:' || v_entry,
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
  end if;

  -- the seller's own columns, nothing else (the category, state, close, status and money columns never come from here)
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_fields from jsonb_each(coalesce(p_row, '{}'::jsonb))
   where key in ('kind', 'title', 'subtitle', 'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours',
                 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg', 'berths', 'length_m', 'lams', 'registration', 'rego_plate',
                 'rego_state', 'rego_expiry', 'suburb', 'postcode', 'start_price', 'buy_now_price', 'pickup', 'shipping',
                 'ship_arrange', 'pay_methods', 'pay_note');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, pay_methods = v_new.pay_methods, pay_note = v_new.pay_note, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;
revoke all on function public.seller_edit_listing(bigint, uuid, jsonb, numeric, numeric) from public, anon, authenticated;
grant execute on function public.seller_edit_listing(bigint, uuid, jsonb, numeric, numeric) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Telling watchers and bidders, in the marketplace's words: the listing changed (the seller's own edit, or our
--    correction), on the listing's own clock; a bidder can withdraw until it closes (Terms s 4)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_correction_notice(p_lot bigint, p_title text, p_status text, p_ends timestamptz, p_changes text[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_bidders uuid[]; v_users uuid[]; v_body text; v_waiting boolean; v_market boolean; v_state text;
  v_tag text := floor(extract(epoch from clock_timestamp()))::bigint::text || ':' || left(md5(array_to_string(p_changes, '|')), 8);
begin
  select live_state = 'waiting', coalesce(fees->>'pay_mode', '') = 'direct', state into v_waiting, v_market, v_state from lots where id = p_lot;
  select array_agg(distinct bidder_id) into v_bidders from bids where lot_id = p_lot;
  select array_agg(distinct user_id) into v_users from watchlist where lot_id = p_lot and not (user_id = any(coalesce(v_bidders, '{}')));
  if coalesce(v_market, false) then
    v_body := 'This listing has changed: ' || array_to_string(p_changes[1:6], '; ') || case when cardinality(p_changes) > 6 then '; and more' else '' end || '.'
      || case when p_status = 'live' and p_ends is not null then ' It closes ' || local_when(p_ends, v_state) || '.' else '' end;
    if v_bidders is not null then
      perform queue_notice_many(v_bidders, 'account', 'A listing you bid on has changed: ' || p_title,
        v_body || case when p_status = 'live' then ' If this changes your mind, you can withdraw your bid on the listing until it closes.' else '' end,
        '/lot/' || p_lot || '#changes', 'correction:' || p_lot || ':' || v_tag);
    end if;
    if v_users is not null then
      perform queue_notice_many(v_users, 'ending', 'A listing you''re watching has changed: ' || p_title, v_body,
        '/lot/' || p_lot || '#changes', 'correction-w:' || p_lot || ':' || v_tag);
    end if;
    return;
  end if;
  -- the agent model's words, as they were (migration 22)
  v_body := 'We''ve corrected this listing: ' || array_to_string(p_changes[1:6], '; ') || case when cardinality(p_changes) > 6 then '; and more' else '' end || '.'
    || case when p_status = 'live' and coalesce(v_waiting, false)
              then ' It won''t be offered until at least 24 hours after this change.'
            when p_status = 'live'
              then ' Bidding now ends no earlier than ' || to_char(p_ends at time zone 'Australia/Brisbane', 'FMDy DD Mon, FMHH12:MI am') || ' (Brisbane time).'
            else '' end;
  if v_bidders is not null then
    perform queue_notice_many(v_bidders, 'account', 'Correction to a vehicle you bid on: ' || p_title,
      v_body || case when p_status = 'live' and coalesce(v_waiting, false)
        then ' If this changes your mind, withdraw your early bid on the listing: you can until the hammer falls.'
        when p_status = 'live'
        then ' If this changes your mind, call the consultant on the listing before bidding ends and we''ll cancel your bids.'
        else ' If this changes your mind, call the consultant on the listing before the seller accepts, and we''ll release you from your bid or offer.' end,
      '/lot/' || p_lot || '#changes', 'correction:' || p_lot || ':' || v_tag);
  end if;
  if v_users is not null then
    perform queue_notice_many(v_users, 'ending', 'Correction to a vehicle you''re watching: ' || p_title, v_body,
      '/lot/' || p_lot || '#changes', 'correction-w:' || p_lot || ':' || v_tag);
  end if;
end $$;
revoke execute on function public.lot_correction_notice(bigint, text, text, timestamptz, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The marketplace terms of 17 December 2026 (sellers edit their own listing until the first bid; a higher price band
--    costs the difference): members accept them again before they bid, and sellers with their next listing
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-17", "seller_version": "2026-12-17"}' where key = 'terms';
