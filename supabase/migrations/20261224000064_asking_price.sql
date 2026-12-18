-- Asking-price listings, the Trade Me Motors way (Rory, 18 December 2026; register section 28).
--
-- A seller picks how they sell, as on Trade Me Motors: an auction (as before), or an asking price (a "classified"). An
-- asking-price listing is an advertisement, not a sale on Tyrebiter:
--  1. It shows the asking price ("or near offer" if the seller is flexible) and runs up to 90 days. Nobody bids, buys
--     or makes an offer on it here: buyers ring the seller (the seller's verified mobile, shown only to signed-in members
--     and only if the seller chose to show it) or email them through Tyrebiter (we send the message, the member's name
--     and their email address to the seller, who replies to them direct). The price, the payment and the pick-up are
--     sorted out between them, off the site, and the seller takes the listing down once it's sold.
--  2. It costs a listing fee by its asking price, $10 less than an auction's in each price band (Trade Me prices its
--     car classifieds below its auctions), and nothing when it sells. One that runs its 90 days can be renewed free on
--     Basic within 45 days of ending, for 30 more days (Standard or Premium for the difference): Trade Me's renewal.
--  3. Parts and accessories stay auctions (or Buy Now), as Trade Me's general items do.
--  4. A seller takes their own listing down from My listings: an asking price any time (it's sold, or no longer for
--     sale), an auction before its first bid (the seller terms always said so; until now only our team could).
-- Also: the listed notice and a classified's end notice speak the marketplace's words (the listed notice still had the
-- agent model's), watchers hear when an asking price drops, a favourite seller's new listing names its asking price,
-- watchlist reminders before a close are an auction's only, the ops facts' "closing with no bids" counts auctions only,
-- and a relist no longer copies when a listing was taken down. The terms of 18 December 2026 say all of it.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. On each listing: how it's sold, its asking price, and whether the seller's number shows
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots drop constraint if exists lots_method_check;
alter table public.lots add constraint lots_method_check check (method in ('auction', 'tender', 'classified'));
alter table public.lots
  add column if not exists asking_price numeric(12,2)
    check (asking_price is null or (asking_price >= 1 and asking_price <= 10000000 and asking_price = round(asking_price))),
  add column if not exists near_offer boolean not null default false,
  add column if not exists show_phone boolean not null default true;

-- An asking price, and no bidding: search sorts and filters on the asking price (the starting price mirrors it), and an
-- auction's own choices go. An asking price can't become an auction (or an auction one) once it's listed; a draft can.
create or replace function public.lot_classified_rules() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.method is distinct from old.method and 'classified' in (new.method, old.method)
     and old.status not in ('draft', 'cancelled') then
    raise exception 'method_locked:how it''s sold can''t change once it''s listed';
  end if;
  if new.method = 'classified' then
    if new.asking_price is not null then new.start_price := new.asking_price; end if;
    new.buy_now_price := null;
    new.has_reserve := false;
    new.reserve_met := true;
    new.run_days := null;
    new.end_hour := null;
  elsif new.asking_price is not null or new.near_offer then
    new.asking_price := null;
    new.near_offer := false;
  end if;
  return new;
end $$;
-- first of the checks (lot_01_market_listing reads the starting price)
drop trigger if exists lot_000_classified on public.lots;
create trigger lot_000_classified before insert or update of method, asking_price, near_offer, start_price, buy_now_price, has_reserve,
  reserve_met, run_days, end_hour, status on public.lots
  for each row execute function public.lot_classified_rules();

-- Nobody bids, buys or makes an offer on an asking-price listing (whichever way a bid or offer arrives)
create or replace function public.lot_no_bidding() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from lots where id = new.lot_id and method = 'classified') then
    raise exception 'classified_listing:it has an asking price, so there''s no bidding or offers. Contact the seller to buy it';
  end if;
  return new;
end $$;
drop trigger if exists aa_no_bidding_classified on public.max_bids;
create trigger aa_no_bidding_classified before insert on public.max_bids for each row execute function public.lot_no_bidding();
drop trigger if exists aa_no_bidding_classified on public.bids;
create trigger aa_no_bidding_classified before insert on public.bids for each row execute function public.lot_no_bidding();
drop trigger if exists aa_no_bidding_classified on public.offers;
create trigger aa_no_bidding_classified before insert on public.offers for each row execute function public.lot_no_bidding();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The prices: an asking price's bands are 4 to 6 (the same price bands as an auction's 0 to 2, on the asking price),
--    each $10 less than an auction's; the extras cost the same. src/lib/listingPlans.ts says the same
--    (CLASSIFIED_BAND); tests/unit/marketplace.test.mjs holds the two together.
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || jsonb_build_object(
  'classified_packages', jsonb_build_object('basic', jsonb_build_array(9, 29, 39), 'standard', jsonb_build_array(29, 59, 79),
                                            'premium', jsonb_build_array(59, 99, 139)),
  'classified_days', 90, 'renew_days', 30, 'renew_window_days', 45)
 where key = 'selling' and not (value ? 'classified_packages');

create or replace function public.listing_price(p_plan jsonb, p_band int) returns numeric
language sql stable set search_path = public as $$
  with s as (select coalesce((select value from public.settings where key = 'selling'), '{}'::jsonb) v),
       d as (select '{"basic": [19, 39, 49], "standard": [39, 69, 89], "premium": [69, 109, 149]}'::jsonb pk,
                    '{"basic": [9, 29, 39], "standard": [29, 59, 79], "premium": [59, 99, 139]}'::jsonb cpk,
                    '{"subtitle": 5, "highlight": 9, "feature": 29}'::jsonb ex,
                    '{"basic": 0, "standard": 0.81, "premium": 3.24}'::jsonb ppk,
                    '{"subtitle": 0.45, "highlight": 0.81, "feature": 2.83}'::jsonb pex),
       p as (select listing_plan_clean(p_plan) j)
  select case when p_band = 3 then
      -- parts: band 3 (listing_lot_band)
      coalesce((coalesce(s.v->'parts'->'packages', d.ppk)->>(p.j->>'package'))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'parts'->'extras', d.pex)->>e)::numeric, (d.pex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0)
    when p_band between 4 and 6 then
      -- an asking price: bands 4 to 6
      coalesce((coalesce(s.v->'classified_packages'->(p.j->>'package'), d.cpk->(p.j->>'package'))->>(p_band - 4))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'extras', d.ex)->>e)::numeric, (d.ex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0)
    else
      coalesce((coalesce(s.v->'packages'->(p.j->>'package'), d.pk->(p.j->>'package'))->>least(greatest(coalesce(p_band, 0), 0), 2))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'extras', d.ex)->>e)::numeric, (d.ex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0) end
    from s, d, p
$$;

-- What the band is worked out from: the asking price; else the reserve, else the Buy Now price, else nothing
create or replace function public.listing_basis(p_lot bigint) returns numeric
language sql stable security definer set search_path = public as $$
  select case when (select method from lots where id = p_lot) = 'classified' then coalesce((select asking_price from lots where id = p_lot), 0)
    else coalesce((select reserve_price from lot_private where lot_id = p_lot), (select buy_now_price from lots where id = p_lot), 0) end
$$;

-- The band a listing is priced in: parts 3; an asking price 4 to 6, an auction 0 to 2 (the highest it was paid in, of its
-- own kind, else its band now)
create or replace function public.listing_lot_band(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when l.category = any (parts_categories()) then 3
      when l.method = 'classified' then coalesce((select max((f.plan->>'band')::int) from listing_fees f
                                                   where f.lot_id = p_lot and f.status = 'paid' and f.plan ? 'band' and (f.plan->>'band')::int between 4 and 6),
                                                 4 + listing_band(l.asking_price))
      else coalesce((select max((f.plan->>'band')::int) from listing_fees f
                      where f.lot_id = p_lot and f.status = 'paid' and f.plan ? 'band' and (f.plan->>'band')::int between 0 and 2),
                    listing_band(listing_basis(p_lot))) end
      from lots l where l.id = p_lot), 0)
$$;

-- A renewal: an asking-price listing that ran its time, put up again free (the credit says so)
create or replace function public.listing_is_renewal(p_lot bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid' and kind = 'credit' and coalesce((plan->>'renewal')::boolean, false))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Going live: an auction closes when its seller chose (as before); an asking price runs 90 days, or 30 when it's a
--    free renewal; parts are auctions. The rest of the check is unchanged.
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
        -- clock), paid for; or (migration 64) with an asking price, for 90 days (a free renewal 30), no parts
        if new.method is distinct from 'auction' and new.method is distinct from 'classified' then
          raise exception 'not_ready:owners sell by auction (with Buy Now and offers if they like) or with an asking price. Change it from a tender';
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

-- 4. The seller's change to their live listing (migration 57): an asking-price listing has no bids, so its seller can

--    change it while it's listed (not how it's sold); a higher asking-price band costs the difference.

-- ---------------------------------------------------------------------------------------------------------------------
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
  elsif v_new.start_price is null or v_new.start_price < 1 or v_new.start_price <> round(v_new.start_price) or v_new.start_price > 5000000
     or (p_reserve is not null and (p_reserve <> round(p_reserve) or p_reserve < v_new.start_price or p_reserve > 10000000))
     or (v_new.buy_now_price is not null and (v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price <= v_new.start_price
         or (p_reserve is not null and v_new.buy_now_price < p_reserve))) then
    raise exception 'invalid_amount';
  end if;

  -- a higher price band costs the difference (never for parts, whose band is their category)
  if not (l.category = any (parts_categories())) then
    v_band := listing_lot_band(p_lot);
    v_new_band := case when l.method = 'classified' then 4 + listing_band(v_new.asking_price) else listing_band(coalesce(p_reserve, v_new.buy_now_price, 0)) end;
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
                 'ship_arrange', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), updated_at = now()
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
-- 5. The seller takes their listing down (the seller terms, s 9): an asking price at any time (once it's sold, or if
--    they're no longer selling it), an auction before its first bid. Once an auction has a bid it stays up until bidding
--    closes, unless it's sold elsewhere, damaged or stolen: our team takes it down then and tells the bidders.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.seller_end_listing(p_lot bigint, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_uid uuid := auth.uid();
begin
  if coalesce(p_reason, '') not in ('sold', 'not_selling') then raise exception 'end_reason'; end if;
  select * into l from lots where id = p_lot for update;
  if not found or v_uid is null or l.seller_id is distinct from v_uid then raise exception 'not_found'; end if;
  if l.status <> 'live' then raise exception 'end_closed:it isn''t listed now'; end if;
  if l.method is distinct from 'classified' and (l.bid_count > 0 or exists (select 1 from max_bids where lot_id = p_lot)) then
    raise exception 'end_bids:it has bids, so it stays up until bidding closes. If it''s been sold elsewhere, damaged or stolen, contact us';
  end if;
  update offers set status = 'lapsed', decided_at = now() where lot_id = p_lot and status = 'pending';
  update lots set status = 'cancelled', withdrawn_at = now(), ends_at = least(ends_at, now()), updated_at = now() where id = p_lot;
  insert into lot_private (lot_id, withdrawn_by, withdrawn_reason)
  values (p_lot, v_uid, case p_reason when 'sold' then 'Sold' else 'No longer for sale' end)
  on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
  return true;
end $$;

-- What My listings says of a listing that came down: its seller marked it sold ('sold') or took it down ('taken'), or our
-- team did ('staff', and the seller was told why)
create or replace function public.seller_lot_ended(p_lot bigint) returns text
language sql stable security definer set search_path = public as $$
  select case when p.withdrawn_by is not distinct from l.seller_id then case when p.withdrawn_reason = 'Sold' then 'sold' else 'taken' end else 'staff' end
    from lots l left join lot_private p on p.lot_id = l.id
   where l.id = p_lot and l.seller_id = (select auth.uid()) and l.status = 'cancelled' and l.withdrawn_at is not null
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Listing it again: an auction that didn't sell, free within 90 days of when it first went live (as before); an
--    asking price that ran its 90 days, renewed free on Basic within 45 days of ending (it runs 30 days; Standard or
--    Premium for the difference). After that, a new listing fee.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.seller_relist(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; v_days int := coalesce(setting_num('selling', 'free_relist_days')::int, 90); v_first timestamptz;
  v_window int := coalesce(setting_num('selling', 'renew_window_days')::int, 45); v_band int;
begin
  if not platform_mode() then raise exception 'not_available'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.status <> 'passed' then raise exception 'not_relistable:only a vehicle that didn''t sell can be listed again'; end if;
  if exists (select 1 from invoices where lot_id = p_lot and status <> 'cancelled') then raise exception 'not_relistable:this vehicle has a sale'; end if;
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

-- A relist copies the listing as it was, except what's its own: since migration 58 that includes when it was taken down
create or replace function public.relist_core(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; cols text;
  skip text[] := array['id','status','current_bid','bid_count','leader_id','starts_at','ends_at','decision_by','winner_id','sold_price',
    'sold_via','created_at','updated_at','featured','notified_status','published_at','views','relisted_from','corrected_at','reserve_met',
    'verified','verified_at','ppsr_checked_at','ppsr_cert_no','sale_id','sale_order','live_state','extend_seconds','fees','tender_count',
    'estimate_low','estimate_high','not_offered','withdrawn_at'];
begin
  select * into l from lots where id = p_lot;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status not in ('passed','cancelled') then raise exception 'not_relistable:only a vehicle that didn''t sell, or whose sale was cancelled, can be relisted'; end if;
  if exists (select 1 from lots where relisted_from = p_lot and status <> 'cancelled') then raise exception 'already_relisted:this vehicle has already been relisted'; end if;
  v_new := nextval('lot_number_seq');
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
   where attrelid = 'public.lots'::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attname <> all (skip);
  execute format('insert into public.lots (id, status, relisted_from, reserve_met, %1$s) select $1, ''draft'', $2, not has_reserve, %1$s from public.lots where id = $2', cols)
    using v_new, p_lot;
  perform copy_lot_rows('lot_private', p_lot, v_new, array['seller_invite','leader_max','leader_max_at','estimate_basis','estimate_by','estimate_at','withdrawn_by','withdrawn_reason']);
  perform copy_lot_rows('lot_photos', p_lot, v_new, array['id','created_at']);
  perform copy_lot_rows('lot_flaws', p_lot, v_new, array['id']);
  perform copy_lot_rows('lot_videos', p_lot, v_new, array['id','created_at'], 'status = ''approved''');
  perform copy_lot_rows('seller_agreements', p_lot, v_new, array['id'], 'status = ''signed''');
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Contacting the seller of an asking-price listing: their number (signed-in members only, if they chose to show it)
--    and "Email the seller" (the message, the member's name and email address go to the seller, who replies direct)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_phone(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; v_mobile text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' or not l.show_phone then
    raise exception 'phone_hidden:the seller''s number isn''t shown on this listing. Email them instead';
  end if;
  if not hit_rate_limit('phone:' || v_uid, 30, 3600) or not hit_rate_limit('phone-day:' || v_uid, 100, 86400) then
    raise exception 'phone_limit:that''s a lot of numbers for now. Try again later, or email the seller';
  end if;
  select mobile into v_mobile from profiles where id = l.seller_id and mobile_verified and not suspended;
  if coalesce(v_mobile, '') = '' then
    raise exception 'phone_hidden:the seller''s number isn''t shown on this listing. Email them instead';
  end if;
  return jsonb_build_object('phone', v_mobile);
end $$;

-- Who has emailed which seller, and when (for the limits; the message itself is only in the email)
create table if not exists public.lot_enquiries (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists lot_enquiries_buyer on public.lot_enquiries (buyer_id, created_at desc);
create index if not exists lot_enquiries_lot on public.lot_enquiries (lot_id, buyer_id, created_at desc);
alter table public.lot_enquiries enable row level security;
-- no policies: only send_enquiry() writes it, and only the server and our team read it

-- What the seller is sent (the email, and the notification in the app)
create or replace function public.enquiry_text(p_first text, p_handle text, p_email text, p_title text, p_lot bigint, p_message text) returns text
language sql immutable as $$
  select coalesce(nullif(trim(p_first), ''), 'A member') || case when coalesce(p_handle, '') <> '' then ' (' || p_handle || ')' else '' end
    || ' sent you a message about your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || p_message || E'\n\n'
    || 'Reply to this email to answer: it goes straight to ' || p_email || ', and Tyrebiter doesn''t see it. '
    || 'Meet somewhere safe to show it, and hand it over only once the money is in your account.'
$$;

create or replace function public.send_enquiry(p_lot bigint, p_message text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; p record; v_handle text; v_id bigint;
  v_msg text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select coalesce(nullif(pr.email, ''), u.email) email, pr.first_name, pr.suspended into p
    from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  if not found or p.suspended then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' then
    raise exception 'enquiry_closed:it isn''t listed with an asking price now, so it can''t be emailed about';
  end if;
  if l.seller_id = v_uid then raise exception 'enquiry_own:it''s your own listing'; end if;
  if char_length(v_msg) < 10 then raise exception 'enquiry_short:write a little more (at least 10 characters)'; end if;
  if char_length(v_msg) > 2000 then raise exception 'enquiry_long:a message is up to 2,000 characters'; end if;
  if coalesce(p.email, '') = '' then raise exception 'enquiry_email:add your email address to your account first'; end if;
  if (select count(*) from lot_enquiries where lot_id = p_lot and buyer_id = v_uid and created_at > now() - interval '1 day') >= 3
     or not hit_rate_limit('enquiry:' || v_uid, 10, 3600) or not hit_rate_limit('enquiry-day:' || v_uid, 30, 86400) then
    raise exception 'enquiry_limit:that''s a lot of messages for now. Wait for the seller''s reply, or try again tomorrow';
  end if;
  insert into lot_enquiries (lot_id, buyer_id) values (p_lot, v_uid) returning id into v_id;
  select name into v_handle from member_names where user_id = v_uid;
  perform queue_notice(l.seller_id, 'seller', 'Message about your ' || l.title,
    enquiry_text(p.first_name, v_handle, p.email, l.title, l.id, v_msg),
    '/lot/' || l.id, 'enquiry:' || v_id, jsonb_build_object('reply_to', p.email));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7b. After an auction sale, the Trade Me way: each side's email carries the other's name, mobile and email to sort out the
--     payment and the pick-up, and a reply goes straight to them. Only in the email (meta.email_extra: never a push or a
--     text, which show on a locked phone), and never bank details: the account stays on the purchase page.
-- ---------------------------------------------------------------------------------------------------------------------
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
    'email_extra', case when p_role = 'buyer' then 'Your buyer' else 'The seller' end || ', to sort out the payment and the pick-up:'
      || E'\n' || coalesce(v_name, 'Their name isn''t on their account') || case when coalesce(p.company_name, '') <> '' then ' (' || p.company_name || ')' else '' end
      || case when v_mobile is not null then E'\n' || 'Mobile: ' || v_mobile else '' end
      || case when v_email is not null then E'\n' || 'Email: ' || v_email || E'\n' || 'Reply to this email and it goes straight to them.' else '' end,
    'reply_to', v_email));
end $$;
revoke all on function public.sale_contact_meta(uuid, text) from public, anon, authenticated;
grant execute on function public.sale_contact_meta(uuid, text) to service_role;

-- queue_status_notices() as migration 44 left it, the seller's sold email now with the buyer's details
create or replace function public.queue_status_notices(p_limit int default 200) returns int
language plpgsql security definer set search_path = public as $$
declare l record; n int := 0; v_users uuid[]; v_when text; v_plan jsonb; v_platform boolean := platform_mode();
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
        -- goes straight to them (migration 64: Trade Me's sale emails)
        if l.seller_id is not null then
          perform queue_notice(l.seller_id, 'seller', 'Sold: your ' || l.title || ' for $' || to_char(l.sold_price, 'FM999,999,990'),
            'Congratulations. The buyer pays you the $' || to_char(l.sold_price, 'FM999,999,990') || ' directly, into the account in your seller dashboard, '
            || 'where you''ll also find their name and number to arrange the pickup. Confirm there when the money is in your account, and hand the '
            || 'vehicle over only once it is: never on a screenshot, an email or a call saying it''s been paid.',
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
-- 8. What sellers and watchers hear
-- ---------------------------------------------------------------------------------------------------------------------
-- A listing goes live: the marketplace's words (they were still the agent model's), the agent model's unchanged
create or replace function public.notify_seller_live() returns trigger
language plpgsql security definer set search_path = public as $$
declare s sales%rowtype;
begin
  if new.status = 'live' and old.status is distinct from 'live' then
    if platform_mode() then
      perform queue_seller_notice(new.id, 'Your ' || new.title || ' is live',
        case when new.method = 'classified'
          then 'It''s listed at $' || to_char(new.asking_price, 'FM999,999,990') || case when new.near_offer then ' or near offer' else '' end
            || ' until ' || local_when(new.ends_at, new.state) || '. Buyers ' || case when new.show_phone then 'can ring you, or ' else '' end
            || 'email you through Tyrebiter: their messages come to your email, and you reply to them direct. Once it''s sold, take it down from My listings.'
          else 'Bidding closes ' || local_when(new.ends_at, new.state) || '. Answer buyers'' questions from My listings. When it sells, you and the buyer '
            || 'each get the other''s details by email to sort out the payment and the pick-up.' end,
        '/sell/dashboard', 'live:' || new.id);
      return null;
    end if;
    select * into s from sales where id = new.sale_id and mode = 'live';
    perform queue_seller_notice(new.id, 'Your ' || new.title || ' is listed',
      case when s.id is not null
        then 'It''s in our live auction on ' || to_char(s.starts_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') ||
             ' (Brisbane time), and buyers can leave early bids now. You can lower your reserve from your seller dashboard until the hammer falls (or call us during the auction). '
        else 'Bidding is open until ' || to_char(new.ends_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') || ' (Brisbane time). ' end ||
      case when new.collect_from = 'seller'
        then 'Keep it at your place, insured and in the same condition, until the buyer has paid us and collected it. The listing shows your suburb only. '
          || 'A buyer can ask to view it: we agree a time with you first, tell you their name, and only then give them the address. '
          || 'Every sale goes through us: if anyone asks to buy it direct, say no and tell us. Follow the bids from your seller dashboard.'
        else 'Keep it at your place, insured and in the same condition, until our transport partner picks it up after the buyer has paid. Buyers never visit and are never told your name or address. If a bidder orders a mechanical inspection, our partner mechanic will call you to arrange a time. Follow the bids from your seller dashboard.' end,
      '/sell/dashboard', 'live:' || new.id);
  end if;
  return null;
end $$;

-- An asking-price listing ran its time: the seller hears how to renew it (and the closing notices skip it: no bidder)
create or replace function public.lot_classified_ended() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.method = 'classified' and new.status = 'passed' and old.status = 'live' then
    new.notified_status := 'passed';
    perform queue_seller_notice(new.id, 'Your listing has ended: ' || new.title,
      'It''s run its time. If it''s still for sale, renew it from My listings within '
        || coalesce(setting_num('selling', 'renew_window_days')::int, 45) || ' days: it''s free on Basic, and runs another '
        || coalesce(setting_num('selling', 'renew_days')::int, 30) || ' days. If it''s sold, there''s nothing more to do.',
      '/sell/dashboard', 'classified-ended:' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists lot_classified_ended on public.lots;
create trigger lot_classified_ended before update of status on public.lots
  for each row execute function public.lot_classified_ended();

-- A lower asking price: everyone watching hears (as a lower Buy Now price does)
create or replace function public.lot_asking_drop() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_users uuid[];
begin
  if new.status = 'live' and new.method = 'classified' and old.asking_price is not null and new.asking_price is not null
     and new.asking_price < old.asking_price then
    select array_agg(user_id) into v_users from watchlist where lot_id = new.id;
    if v_users is not null then
      perform queue_notice_many(v_users, 'price_drop', 'Price drop: ' || new.title,
        'The asking price is down to $' || to_char(new.asking_price, 'FM999,999,990') || ', from $' || to_char(old.asking_price, 'FM999,999,990') || '.',
        '/lot/' || new.id, 'askdrop:' || new.id || ':' || new.asking_price::bigint);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists lot_asking_drop on public.lots;
create trigger lot_asking_drop after update of asking_price on public.lots for each row execute function public.lot_asking_drop();

-- A listing's price in a line: "Asking price $9,500 or near offer.", or the auction's (reminder_price())
create or replace function public.lot_price_line(p_method text, p_asking numeric, p_near boolean, p_bids int, p_current numeric, p_start numeric) returns text
language sql immutable as $$
  select case when p_method = 'classified' and p_asking is not null
    then 'Asking price $' || to_char(p_asking, 'FM999,999,990') || case when p_near then ' or near offer' else '' end || '.'
    else reminder_price(p_bids, p_current, p_start) end
$$;

-- A favourite seller's new listing names its price, an asking price as one
create or replace function public.notify_favourite_followers() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text; v_users uuid[];
begin
  if new.status <> 'live' or new.seller_id is null or (tg_op = 'UPDATE' and old.status = 'live') then return null; end if;
  if coalesce(new.fees ->> 'pay_mode', '') <> 'direct' then return null; end if;
  select m.name into v_name from member_names m join profiles p on p.id = m.user_id where m.user_id = new.seller_id and not p.suspended;
  if v_name is null then return null; end if;
  with sent as (
    insert into favourite_seller_alerts (user_id, seller_id, day)
    select f.user_id, f.seller_id, (now() at time zone 'Australia/Brisbane')::date from favourite_sellers f where f.seller_id = new.seller_id
    on conflict do nothing returning user_id
  ) select array_agg(user_id) into v_users from sent;
  if v_users is not null then
    perform queue_notice_many(v_users, 'favourites', v_name || ' listed something new',
      new.title || '. ' || lot_price_line(new.method, new.asking_price, new.near_offer, new.bid_count, new.current_bid, new.start_price),
      '/lot/' || new.id, 'fav:' || new.id, new.ends_at);
  end if;
  return null;
end $$;

-- Reminders before a close are an auction's: watching an asking-price listing never reminds (it just runs out)
create or replace function public.watchlist_classified() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from lots where id = new.lot_id and method = 'classified') then new.remind := false; end if;
  return new;
end $$;
drop trigger if exists watchlist_zz_classified on public.watchlist;
create trigger watchlist_zz_classified before insert or update of remind, remind_hours, lot_id on public.watchlist
  for each row execute function public.watchlist_classified();

-- What's waiting on the team: "closing with no bids" is an auction's (an asking price never has bids)
create or replace function public.market_ops_facts(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cashouts', coalesce((select jsonb_agg(x.payout order by x.requested_at, x.id) from
        (select id, payout, requested_at from balance_withdrawals where status = 'requested' order by requested_at, id limit 1000) x), '[]'::jsonb),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card'
                and created_at > p_now - interval '14 days' and created_at <= p_now - interval '1 day'),
    'problems', (select count(*) from sale_problems where status = 'open' and business_days_from(created_at, 2) <= p_now),
    'problemsWaiting', (select count(*) from sale_problems where status = 'open' and business_days_from(created_at, 2) > p_now),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'feedbackDue', (select count(*) from member_feedback where reported_at is not null and report_done_at is null and reported_at <= p_now - interval '5 days'),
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
-- 9. The marketplace terms of 18 December 2026 (asking-price listings): members accept them again before they bid, and
--    sellers with their next listing
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-18", "seller_version": "2026-12-18"}' where key = 'terms';

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.lot_classified_rules() from public, anon, authenticated;
revoke execute on function public.lot_no_bidding() from public, anon, authenticated;
revoke execute on function public.lot_classified_ended() from public, anon, authenticated;
revoke execute on function public.lot_asking_drop() from public, anon, authenticated;
revoke execute on function public.watchlist_classified() from public, anon, authenticated;
revoke execute on function public.notify_favourite_followers() from public, anon;
revoke execute on function public.notify_seller_live() from public, anon, authenticated;
revoke all on function public.listing_basis(bigint) from public, anon, authenticated;
grant execute on function public.listing_basis(bigint) to service_role;
revoke all on function public.listing_lot_band(bigint) from public, anon, authenticated;
grant execute on function public.listing_lot_band(bigint) to service_role;
revoke all on function public.listing_is_renewal(bigint) from public, anon;
grant execute on function public.listing_is_renewal(bigint) to authenticated, service_role;  -- the publish check runs as whoever publishes
revoke all on function public.seller_relist(bigint) from public, anon;
grant execute on function public.seller_relist(bigint) to authenticated, service_role;
revoke execute on function public.relist_core(bigint) from public, anon, authenticated;
grant execute on function public.relist_core(bigint) to service_role;
revoke all on function public.seller_end_listing(bigint, text) from public, anon;
grant execute on function public.seller_end_listing(bigint, text) to authenticated, service_role;
revoke all on function public.seller_lot_ended(bigint) from public, anon;
grant execute on function public.seller_lot_ended(bigint) to authenticated, service_role;
revoke all on function public.lot_phone(bigint) from public, anon;
grant execute on function public.lot_phone(bigint) to authenticated, service_role;
revoke all on function public.send_enquiry(bigint, text) from public, anon;
grant execute on function public.send_enquiry(bigint, text) to authenticated, service_role;
revoke execute on function public.market_ops_facts(timestamptz) from public, anon, authenticated;
grant execute on function public.market_ops_facts(timestamptz) to service_role;
