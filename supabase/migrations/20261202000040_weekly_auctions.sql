-- Super Trucker, run the way Truck Dealers Australia runs its online auction, in Queensland (2 December 2026).
--
-- Rory's decision: mirror truckdealers.com.au, in Queensland only, selling owners' trucks for them (consignment):
--   * a weekly timed online auction: bidding opens Monday 11am and closes Thursday 8pm, Brisbane time; a late bid
--     extends that truck's close (bid_extends_auction, auction.extend_minutes);
--   * their buyer's premium: 13.5% of a winning bid up to and including $40,000, 9.9% of the whole bid above that,
--     plus a $300 admin fee per truck, with GST on the premium and the fee;
--   * a credit or debit card on file to bid, and a hold on it when you win: $1,000, or $5,000 from $100,000 (never more
--     than the invoice). The balance is paid by PayID or bank transfer within 3 business days; the hold is released when
--     it clears, taken (and taken off what's owed) if it still isn't paid when the hold is about to lapse (a hold we
--     place on a Visa card lasts 4 days 18 hours, most others 7 days: Stripe tells us when), and kept if the sale is
--     cancelled because the buyer didn't pay.
-- What stays, because the law or an earlier settled position needs it (register section 21):
--   * photo ID before anyone bids: the auctioneer may register a bidder only on satisfactory evidence of identity,
--     online auctions included (MDCA Regulation 2014 (Qld) s 28(4)(b));
--   * trucks are sold only under the hammer: no Buy Now, offers or sales after the auction (a goods vehicle carries the
--     consumer guarantees at any price outside an auction: register section 15). live_only() stays on and now means
--     "sold only under the hammer"; auction.format says how: 'weekly' (timed, this migration) or 'live' (the live
--     room of migrations 20 to 24, kept for special sales);
--   * the auctioneer's name shown for the whole auction (Reg s 12) and the premium's percentages stated (Reg s 6);
--   * no flat $5,000 cancellation fee like theirs: on a cheap truck that's a penalty, and an unfair term in a standard
--     form contract. The kept hold is the deposit a buyer who doesn't pay loses.
-- "Next bid meets reserve" (lots.reserve_near), as their listings show it, without ever showing the reserve.

-- ---------------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------------
-- The "cheaper than every competitor" check (migration 35) goes: we now charge what Truck Dealers Australia charges.
update public.settings set value = (coalesce(value, '{}'::jsonb) - 'benchmark') || jsonb_build_object(
    'premium_rate', 0.135, 'premium_rate_high', 0.099, 'premium_tier', 40000, 'premium_min', 0,
    'admin_fee', 300, 'admin_gst', true, 'pay_mode', 'hold',
    'hold_amount', 1000, 'hold_high', 5000, 'hold_high_from', 100000, 'hold_days', 6)
  where key = 'fees';
update public.settings set value = coalesce(value, '{}'::jsonb) || jsonb_build_object(
    'format', 'weekly', 'payment_days', 3, 'live_only', true,
    'weekly', jsonb_build_object('open_day', 1, 'open_time', '11:00', 'close_day', 4, 'close_time', '20:00',
                                 'weeks_ahead', 4, 'gap_seconds', 0, 'auctioneer', ''))
  where key = 'auction';
update public.settings set value = coalesce(value, '{}'::jsonb) || '{"buyer_version": "2026-12-02", "seller_version": "2026-12-02"}'::jsonb
  where key = 'terms';

create or replace function public.weekly_format() returns boolean
language sql stable set search_path = public as $$
  select coalesce((select value->>'format' from public.settings where key = 'auction'), 'live') = 'weekly'
$$;

-- ---------------------------------------------------------------------------
-- 2. The weekly auction
-- ---------------------------------------------------------------------------
alter table public.sales
  add column if not exists closes_at timestamptz,
  add column if not exists weekly boolean not null default false,
  add column if not exists gap_seconds int not null default 0;
alter table public.sales drop constraint if exists sales_closes_timed;
alter table public.sales add constraint sales_closes_timed check (closes_at is null or mode = 'timed');
alter table public.sales drop constraint if exists sales_closes_after_open;
alter table public.sales add constraint sales_closes_after_open check (closes_at is null or starts_at is null or closes_at > starts_at);
alter table public.sales drop constraint if exists sales_gap_seconds_check;
alter table public.sales add constraint sales_gap_seconds_check check (gap_seconds between 0 and 600);
create index if not exists sales_weekly_close on public.sales (closes_at) where weekly;

/* The next few weekly auctions, created ahead so a truck can be put into one: open Monday 11am, close Thursday 8pm
   (Brisbane; settings auction.weekly). Published, named after the day they close, with the auctioneer from settings
   (staff can change it per auction). Run by the clock; does nothing unless auction.format is 'weekly'. */
create or replace function public.ensure_weekly_sales(p_weeks int default null) returns int
language plpgsql security definer set search_path = public as $$
declare w jsonb := coalesce((select value->'weekly' from settings where key = 'auction'), '{}'::jsonb);
  v_tz constant text := 'Australia/Brisbane';
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_monday date;
  v_open_day int := least(greatest(coalesce((w->>'open_day')::int, 1), 1), 7);
  v_close_day int := least(greatest(coalesce((w->>'close_day')::int, 4), 1), 7);
  v_open_t time := coalesce(nullif(w->>'open_time', '')::time, time '11:00');
  v_close_t time := coalesce(nullif(w->>'close_time', '')::time, time '20:00');
  v_weeks int := least(greatest(coalesce(p_weeks, (w->>'weeks_ahead')::int, 4), 1), 12);
  v_auctioneer text := nullif(trim(coalesce(w->>'auctioneer', '')), '');
  v_open timestamptz; v_close timestamptz; v_oday date; v_cday date; n int := 0; k int; i int;
begin
  if not weekly_format() then return 0; end if;
  if v_close_day < v_open_day or (v_close_day = v_open_day and v_close_t <= v_open_t) then
    raise exception 'bad_week:the weekly auction must close after it opens, in the same week';
  end if;
  v_monday := v_today - (extract(isodow from v_today)::int - 1);
  for i in 0..v_weeks loop
    v_oday := v_monday + (7 * i) + (v_open_day - 1);
    v_cday := v_monday + (7 * i) + (v_close_day - 1);
    v_open := (v_oday + v_open_t) at time zone v_tz;
    v_close := (v_cday + v_close_t) at time zone v_tz;
    continue when v_close <= now();
    insert into sales (slug, title, intro, published, mode, starts_at, closes_at, weekly, auctioneer)
    values ('weekly-' || to_char(v_cday, 'YYYY-MM-DD'),
            'Weekly auction, closes ' || to_char(v_cday, 'FMDay FMDD FMMonth YYYY'),
            'Bidding opens ' || to_char(v_oday, 'FMDay FMDD FMMonth') || ' at ' || clock_text(v_open_t)
              || ' and closes ' || to_char(v_cday, 'FMDay FMDD FMMonth') || ' from ' || clock_text(v_close_t)
              || ', Brisbane time. A late bid extends the close.',
            true, 'timed', v_open, v_close, true, v_auctioneer)
    on conflict (slug) do nothing;
    get diagnostics k = row_count;
    n := n + k;
  end loop;
  return n;
end $$;

create or replace function public.clock_text(t time) returns text
language sql immutable as $$
  select lower(case when extract(minute from t) = 0 then to_char(t, 'FMHH12am') else to_char(t, 'FMHH12:MIam') end)
$$;

revoke execute on function public.ensure_weekly_sales(int) from public, anon, authenticated;
grant execute on function public.ensure_weekly_sales(int) to service_role;

/* A vehicle in a timed auction with a closing time (the weekly auction) takes its times from it: bidding opens when
   the auction opens, and it closes at the auction's close (plus gap_seconds for each place in the order, if staff
   stagger them). Live auctions keep their rule (migration 20). */
create or replace function public.lot_method_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare s sales%rowtype; v_rank int;
begin
  if new.method = 'tender' then
    new.buy_now_price := null;
    new.live_state := null;
  end if;
  if tg_op = 'UPDATE' and new.method is distinct from old.method and (old.bid_count > 0 or old.tender_count > 0) then
    raise exception 'method_locked:this vehicle already has bids or tenders, so how it''s sold can''t change';
  end if;
  if tg_op = 'INSERT' or new.sale_id is distinct from old.sale_id or new.method is distinct from old.method then
    select * into s from sales where id = new.sale_id;
    if found and s.mode = 'live' and new.method = 'auction' and new.status in ('draft','scheduled','live') then
      if tg_op = 'UPDATE' and old.status = 'live' and old.bid_count > 0 and old.live_state is null then
        raise exception 'sale_move_bids:this vehicle already has bids on a timed auction, so it can''t move into a live auction';
      end if;
      if s.live_status = 'ended' then raise exception 'sale_ended:that live auction has finished'; end if;
      new.live_state := 'waiting';
      new.extend_seconds := null;
      select count(*) + 1 into v_rank from lots where sale_id = s.id and live_state = 'waiting' and id <> new.id;
      new.ends_at := greatest(s.starts_at, now()) + make_interval(secs => v_rank * (s.lot_seconds + 20)) + interval '2 minutes';
      if new.sale_order is null then
        select coalesce(max(sale_order), 0) + 1 into new.sale_order from lots where sale_id = s.id;
      end if;
    elsif found and s.mode = 'timed' and s.closes_at is not null and new.method = 'auction' and new.status in ('draft','scheduled','live') then
      if tg_op = 'UPDATE' and coalesce(old.bid_count, 0) > 0 then
        raise exception 'sale_move_bids:this vehicle already has bids, so it can''t move to another auction';
      end if;
      if s.closes_at <= now() then raise exception 'sale_ended:that auction has closed. Choose a later one'; end if;
      new.live_state := null;
      new.extend_seconds := null;
      -- a place in the new auction's order, unless the same change gives it one
      if new.sale_order is null or (tg_op = 'UPDATE' and new.sale_id is distinct from old.sale_id and new.sale_order is not distinct from old.sale_order) then
        select coalesce(max(sale_order), 0) + 1 into new.sale_order from lots where sale_id = s.id and id <> new.id;
      end if;
      new.starts_at := s.starts_at;
      new.ends_at := s.closes_at + make_interval(secs => (greatest(coalesce(new.sale_order, 1), 1) - 1) * s.gap_seconds);
    elsif new.live_state = 'waiting' then
      new.live_state := null;
    end if;
  end if;
  return new;
end $$;

-- Staff moving a weekly auction's times move its vehicles with it: those without bids either way; those with bids
-- only later, never earlier, and only while bidding on them is still open (Terms s 17: after an outage the auctioneer
-- extends the close of the vehicles affected). A vehicle whose bidding has closed has had its hammer fall.
create or replace function public.sale_times_follow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.mode = 'timed' and new.closes_at is not null
     and (new.closes_at is distinct from old.closes_at or new.starts_at is distinct from old.starts_at or new.gap_seconds is distinct from old.gap_seconds) then
    if new.closes_at <= now() then raise exception 'sale_ended:choose a closing time in the future'; end if;
    update lots set starts_at = new.starts_at,
           ends_at = new.closes_at + make_interval(secs => (greatest(coalesce(sale_order, 1), 1) - 1) * new.gap_seconds),
           updated_at = now()
     where sale_id = new.id and method = 'auction' and status in ('draft','scheduled','live') and coalesce(bid_count, 0) = 0;
    if new.closes_at > old.closes_at then
      update lots set ends_at = greatest(ends_at, new.closes_at + make_interval(secs => (greatest(coalesce(sale_order, 1), 1) - 1) * new.gap_seconds)),
             updated_at = now()
       where sale_id = new.id and method = 'auction' and status = 'live' and coalesce(bid_count, 0) > 0 and ends_at > now();
    end if;
  end if;
  return null;
end $$;
revoke execute on function public.sale_times_follow() from public, anon, authenticated;
drop trigger if exists sale_times_follow on public.sales;
create trigger sale_times_follow after update of starts_at, closes_at, gap_seconds on public.sales
  for each row execute function public.sale_times_follow();

/* Publishing (migration 39's check, with the weekly auction). In the weekly format a vehicle goes into a weekly
   auction that hasn't closed, with at least a day of bidding left and its auctioneer named (Reg s 12: the name shows
   for the whole auction); the estimate is optional (shown when there is one). In the live format, as before. */
create or replace function public.lot_publish_check() returns trigger
language plpgsql set search_path = public as $$
declare v_req boolean; v_missing text[]; v_w jsonb; s public.sales%rowtype; v_basis text; v_cert text; v_day date; v_auth_end timestamptz; v_sale_at timestamptz;
  v_today date := (now() at time zone 'Australia/Brisbane')::date; v_exempt boolean; v_notice boolean; v_ag public.seller_agreements%rowtype;
begin
  if new.status in ('live','scheduled') and (tg_op = 'INSERT' or old.status = 'draft') then
    if current_user in ('authenticated','service_role','anon') then
      -- we never give a statutory warranty: a listing that would carry one isn't published. In the ACT a dealer's duty to
      -- repair applies even at auction, so a vehicle it could cover can't be listed there.
      if new.statutory_warranty is true then
        raise exception 'not_ready:we never give a statutory warranty, so a vehicle that would carry one can''t be listed. Choose "Doesn''t apply" only if none does';
      end if;
      if upper(coalesce(new.state, '')) = 'ACT' or upper(coalesce(new.rego_state, '')) = 'ACT' then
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
          raise exception 'not_ready:the seller hasn''t signed the agency agreement';
        end if;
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
        -- the appointment on the approved form (Form 9): signed by the seller, countersigned by us, and their copy sent,
        -- before we act on it (MDCA Act ss 81, 83, 84)
        select * into v_ag from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed' order by signed_at desc limit 1;
        if v_ag.appointment is null then
          raise exception 'not_ready:the seller hasn''t signed the appointment form (Form 9). Send them their agreement link to sign it';
        end if;
        if v_ag.countersigned_at is null then
          raise exception 'not_ready:countersign the seller''s appointment (Form 9) for Super Trucker, on this vehicle''s admin page';
        end if;
        if v_ag.copy_sent_at is null then
          raise exception 'not_ready:send the seller their signed copy of the appointment (Form 9) from this vehicle''s admin page. They must have it before we act';
        end if;
      end if;
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;

/* A vehicle passed in goes into the next auction as a draft straight away (migration 25): in the weekly format, the
   next weekly auction that opens at least 2 days from now and closes inside the seller's appointment. */
create or replace function public.relist_auto(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; v_end timestamptz; v_sale bigint; v_title text; v_at timestamptz;
begin
  if not live_only() then return null; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'passed' then return null; end if;
  -- a sale cancelled after the hammer also ends 'passed': staff decide what happens to those
  if exists (select 1 from invoices where lot_id = p_lot) then return null; end if;
  if exists (select 1 from lots where relisted_from = p_lot)
     or exists (select 1 from seller_decisions where lot_id = p_lot and action = 'decline_relist') then return null; end if;
  -- an appointment that has ended (or ends within 2 days) leaves nothing to relist under
  if exists (select 1 from seller_agreements where lot_id = p_lot and status = 'signed')
     and not exists (select 1 from seller_agreements where lot_id = p_lot and status = 'signed' and ends_at > now() + interval '2 days') then
    return null;
  end if;
  v_new := relist_core(p_lot);
  select max(coalesce(ends_at, signed_at + interval '90 days')) into v_end from seller_agreements where lot_id = v_new and status = 'signed';
  if weekly_format() then
    perform ensure_weekly_sales(null);
    select s.id, s.title, s.starts_at into v_sale, v_title, v_at from sales s
     where s.mode = 'timed' and s.weekly and s.published and s.closes_at is not null
       and s.starts_at >= now() + interval '2 days'
       and (coalesce(s.state, '') = '' or coalesce(l.state, '') = '' or upper(s.state) = upper(l.state))
       and (v_end is null or s.closes_at < v_end)
     order by s.closes_at limit 1;
  else
    select s.id, s.title, s.starts_at into v_sale, v_title, v_at from sales s
     where s.mode = 'live' and s.published and s.live_status = 'scheduled'
       and s.starts_at >= now() + interval '2 days'
       and (coalesce(s.state, '') = '' or coalesce(l.state, '') = '' or upper(s.state) = upper(l.state))   -- a sale for several states takes any
       and (v_end is null or s.starts_at < v_end)
     order by s.starts_at limit 1;
  end if;
  if v_sale is not null then update lots set sale_id = v_sale where id = v_new; end if;
  return jsonb_build_object('lot', v_new, 'sale_id', v_sale, 'sale', v_title, 'starts_at', v_at, 'authority_ends', v_end);
end $$;

/* What the seller is told when it goes back into an auction (migration 25), in the weekly format's words. Kept in step
   with relistSellerLine() in src/lib/relist.ts. */
create or replace function public.relist_seller_text(p jsonb) returns text
language sql stable set search_path = public as $$
  select case
    when p is null then 'We''ll call you about offering it again at a later auction, with or without a lower reserve.'
    else case when p->>'sale_id' is not null
           then case when weekly_format() then 'We''re offering it again in our weekly auction opening ' else 'We''re offering it again in our live auction on ' end
             || to_char((p->>'starts_at')::timestamptz at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') || ' (Brisbane time). '
           else case when weekly_format() then 'We''re offering it again in a coming weekly auction, and we''ll tell you the date. '
                     else 'We''re offering it again at our next live auction, and we''ll tell you the date. ' end end
      || 'Your consultant will call you to agree the reserve (you can lower it). Don''t want it offered again? Tell us from your seller dashboard before it''s listed: there''s no fee.'
  end
$$;

/* The calendar (migration 20), with each sale's close and its auctioneer. */
create or replace function public.auction_calendar(p_days int default 21) returns jsonb
language sql stable security definer set search_path = public as $$
  with d as (select least(greatest(coalesce(p_days, 21), 1), 60) n),
  x as (
    select (l.ends_at at time zone 'Australia/Brisbane')::date as day, l.method, l.category
      from lots l, d where l.status = 'live' and l.live_state is null and l.ends_at > now() and l.ends_at < now() + make_interval(days => d.n)
  ),
  per as (
    select day, count(*) filter (where method = 'auction') timed, count(*) filter (where method = 'tender') tenders from x group by day
  ),
  cats as (
    select day, jsonb_object_agg(category, k) cats from (select day, category, count(*) k from x group by 1, 2) y group by day
  ),
  sl as (
    select s.*, (select min(ends_at) from lots where sale_id = s.id and status = 'live') first_end,
      (select max(ends_at) from lots where sale_id = s.id and status = 'live') last_end,
      (select count(*) from lots where sale_id = s.id and status = 'live') cnt
    from sales s where s.published
  )
  select jsonb_build_object(
    'sales', coalesce((select jsonb_agg(jsonb_build_object('id', sl.id, 'slug', sl.slug, 'title', sl.title, 'mode', sl.mode, 'state', sl.state,
        'starts_at', sl.starts_at, 'closes_at', sl.closes_at, 'weekly', sl.weekly, 'auctioneer', sl.auctioneer,
        'live_status', sl.live_status, 'seller_label', sl.seller_label,
        'first_end', sl.first_end, 'last_end', sl.last_end, 'count', sl.cnt) order by coalesce(sl.starts_at, sl.first_end))
      from sl, d where (sl.mode = 'live' and sl.live_status <> 'ended' and sl.starts_at < now() + make_interval(days => d.n))
        or (sl.mode = 'timed' and sl.cnt > 0 and sl.first_end < now() + make_interval(days => d.n))), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', per.day, 'timed', per.timed, 'tenders', per.tenders, 'cats', cats.cats) order by per.day)
      from per left join cats on cats.day = per.day), '[]'::jsonb))
$$;

/* Withdrawing a bid (migration 22), in the weekly auction too. Until the hammer falls any bidder may retract a bid
   (Sale of Goods Act 1896 (Qld) s 59; register section 2), and in a timed auction the hammer is the close. A withdrawal
   in the last minutes extends the close the way a late bid does, so the other bidders can answer the lower price. Old
   timed listings outside a weekly auction keep migration 22's rule. */
create or replace function public.withdraw_bid(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_out jsonb; v_sale text; v_weekly boolean;
  v_extend interval := make_interval(mins => coalesce(setting_num('auction','extend_minutes'), 10)::int);
begin
  if v_user is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.method = 'tender' then return jsonb_build_object('tender_count', withdraw_tender(p_lot)); end if;
  v_weekly := l.method = 'auction' and l.live_state is null
              and exists (select 1 from sales where id = l.sale_id and mode = 'timed' and closes_at is not null);
  if v_weekly then
    if l.status <> 'live' or l.ends_at <= now() then
      raise exception 'withdraw_closed:bids can be withdrawn only until the auction closes';
    end if;
  elsif l.status <> 'live' or l.live_state is null or l.live_state not in ('waiting', 'open')
     or (l.live_state = 'open' and l.ends_at <= now()) then
    raise exception 'withdraw_closed:bids can be withdrawn only until the hammer falls in a live auction';
  end if;
  if l.live_state = 'open' then
    select live_status into v_sale from sales where id = l.sale_id;
    if v_sale = 'paused' then raise exception 'live_paused'; end if;
  end if;
  if not exists (select 1 from max_bids where lot_id = p_lot and bidder_id = v_user) then raise exception 'no_bids'; end if;
  v_out := remove_bids_core(p_lot, v_user,
    case when v_weekly then 'Bid withdrawn by the bidder before the auction closed'
         when l.live_state = 'waiting' then 'Early bid withdrawn by the bidder before the vehicle was offered'
         else 'Bid withdrawn by the bidder before the hammer fell' end, v_user, false);
  if l.live_state = 'open' then
    -- the room gets a moment to answer a lower price
    update lots set ends_at = greatest(ends_at, now() + make_interval(secs => coalesce(extend_seconds, 20))), updated_at = now()
      where id = p_lot and live_state = 'open' and status = 'live';
  elsif v_weekly then
    update lots set ends_at = now() + v_extend, updated_at = now()
      where id = p_lot and status = 'live' and ends_at > now() and ends_at < now() + v_extend;
  end if;
  perform queue_notice(v_user, 'account', 'Your bid on the ' || l.title || ' was withdrawn',
    'You withdrew your bid, so you won''t buy it unless you bid again.', '/lot/' || p_lot,
    'bid-withdrawn:' || p_lot || ':' || v_user || ':' || floor(extract(epoch from now()))::bigint);
  return v_out;
end $$;
revoke execute on function public.withdraw_bid(bigint) from public, anon;
grant execute on function public.withdraw_bid(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The buyer's premium, tiered, and the admin fee before GST
-- ---------------------------------------------------------------------------
/* One rate, or (from migration 40) a lower rate on the whole bid above the tier, as Truck Dealers Australia charges:
   13.5% of a bid up to and including $40,000, 9.9% of a higher bid. With admin_gst the admin fee is before GST and
   GST is added to it, like the premium; a listing locked before that carries no admin_gst and prices as it did.
   'hold' takes the money like 'transfer' (all of it by PayID or bank transfer): the hold on the card isn't a payment. */
create or replace function public.price_breakdown_with(p_price numeric, f jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  v_transport numeric := greatest(round(coalesce((f->>'transport')::numeric, 0), 2), 0);
  -- a tier is on only with a rate and a tier above nothing (an empty or 0 setting means one rate for every price)
  v_rate numeric := case when coalesce((f->>'premium_rate_high')::numeric, 0) > 0 and coalesce((f->>'premium_tier')::numeric, 0) > 0
                              and p_price > (f->>'premium_tier')::numeric
                         then (f->>'premium_rate_high')::numeric else coalesce((f->>'premium_rate')::numeric, 0) end;
  -- the floor applies to our own cut, before the tow is added
  v_premium numeric := greatest(round(p_price * v_rate, 2), coalesce((f->>'premium_min')::numeric, 0)) + v_transport;
  v_admin numeric := coalesce((f->>'admin_fee')::numeric, 0);
  v_admin_gst boolean := coalesce((f->>'admin_gst')::boolean, false);
  v_gst numeric := round((v_premium + case when v_admin_gst then v_admin else 0 end) * 0.10, 2);
  v_sub numeric; v_mode text; v_card numeric; v_sur numeric;
begin
  v_sub := p_price + v_premium + v_gst + v_admin;
  if coalesce(f->>'pay_mode', 'transfer') in ('transfer', 'hold') then
    v_mode := 'deposit'; v_card := 0; v_sur := 0;
  elsif f->>'pay_mode' = 'deposit' then
    v_mode := 'deposit'; v_card := least(deposit_for_with(p_price, f), v_sub); v_sur := 0;
  else
    if v_sub < coalesce((f->>'card_limit')::numeric, 0) then v_mode := 'card'; v_card := v_sub;
    else v_mode := 'deposit';
      v_card := case when v_sub < coalesce((f->>'nrd_split')::numeric, 0) then coalesce((f->>'nrd_low')::numeric, 0)
                     else coalesce((f->>'nrd_high')::numeric, 0) end;
    end if;
    v_sur := round(v_card * coalesce((f->>'surcharge_rate')::numeric, 0), 2);
  end if;
  return jsonb_build_object('price', p_price, 'rate', v_rate, 'premium', v_premium, 'transport', v_transport, 'gst', v_gst,
    'admin_fee', v_admin, 'admin_gst', v_admin_gst, 'subtotal', v_sub, 'mode', v_mode, 'card_base', v_card, 'surcharge', v_sur,
    'card_amount', v_card + v_sur, 'balance_due', v_sub - v_card, 'total', v_sub + v_sur);
end $$;

-- How money is taken (and how much is held) is the same for every vehicle; only the fees are locked per vehicle. A
-- listing locked before the tiers and the admin fee's GST prices as it did: those come only from its own fees.
create or replace function public.lot_price_breakdown(p_lot bigint, p_price numeric) returns jsonb
language sql stable security definer set search_path = public as $$
  select price_breakdown_with(p_price,
    (coalesce((select value from settings where key = 'fees'), '{}'::jsonb)
       - case when l.fees is not null then array['premium_rate_high', 'premium_tier', 'admin_gst'] else array[]::text[] end)
    || (coalesce(l.fees, '{}'::jsonb) - 'pay_mode' - 'deposit_rate' - 'deposit_min' - 'deposit_cap'
          - 'hold_amount' - 'hold_high' - 'hold_high_from' - 'hold_days')
    || jsonb_build_object('transport', case when l.fees is not null then coalesce((l.fees->>'transport')::numeric, 0)
                                            else coalesce(l.transport_fee, 0) end))
  from (select 1) one left join lots l on l.id = p_lot
$$;

-- ---------------------------------------------------------------------------
-- 4. A card on file to bid
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists card_funding text,
  add column if not exists card_exp_month int,
  add column if not exists card_exp_year int,
  add column if not exists card_added_at timestamptz;

create or replace function public.protect_profile_card() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() and (
       new.card_funding is distinct from old.card_funding or new.card_exp_month is distinct from old.card_exp_month
       or new.card_exp_year is distinct from old.card_exp_year or new.card_added_at is distinct from old.card_added_at) then
    raise exception 'protected_field';
  end if;
  return new;
end $$;
drop trigger if exists protect_profile_card on public.profiles;
create trigger protect_profile_card before update of card_funding, card_exp_month, card_exp_year, card_added_at on public.profiles
  for each row execute function public.protect_profile_card();

-- A card we can hold money on: saved, and not past its expiry month.
create or replace function public.card_ok(p public.profiles) returns boolean
language sql stable as $$
  select p.payment_method_id is not null
    and (p.card_exp_year is null or p.card_exp_month is null
         or make_date(p.card_exp_year, least(greatest(p.card_exp_month, 1), 12), 1) + interval '1 month' > now())
$$;

create or replace function public.can_bid(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user and p.details_done and p.mobile_verified and p.id_status = 'verified' and not p.suspended
      and case pay_mode() when 'deposit' then deposit_balance(p_user) >= deposit_for(1)
                          when 'card' then p.payment_method_id is not null
                          when 'hold' then card_ok(p)
                          else true end
  );
$$;

create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'terms_current', p.terms_version is not distinct from (select value->>'buyer_version' from settings where key = 'terms'),
    'pay_mode', pay_mode(),
    'payment_ok', case pay_mode() when 'deposit' then deposit_balance(p.id) >= deposit_for(1)
                                  when 'card' then p.payment_method_id is not null
                                  when 'hold' then card_ok(p)
                                  else true end,
    'card_expired', p.payment_method_id is not null and not card_ok(p),
    'deposit', case when pay_mode() = 'deposit' then deposit_summary(p.id) end)
  from profiles p where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- 5. The hold on the winner's card
-- ---------------------------------------------------------------------------
alter table public.invoices add column if not exists hold_taken numeric(12,2) not null default 0;

create table if not exists public.card_holds (
  id bigint generated always as identity primary key,
  invoice_id uuid not null unique references public.invoices(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending' check (status in
    ('pending','placing','held','failed','releasing','released','capturing','captured','refunding','refunded','cancelled')),
  stripe_pi text,
  failure text,
  attempts int not null default 0,
  claimed_at timestamptz,
  held_at timestamptz,
  -- when the card company lets the hold go (Stripe's capture_before), and when we take it if it's still unpaid
  expires_at timestamptz,
  capture_after timestamptz,
  captured_at timestamptz,
  released_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists card_holds_open on public.card_holds (status, capture_after)
  where status in ('pending','placing','held','releasing','capturing','refunding','captured');
create index if not exists card_holds_user on public.card_holds (user_id);
alter table public.card_holds enable row level security;
drop policy if exists card_holds_read on public.card_holds;
create policy card_holds_read on public.card_holds for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
grant select on public.card_holds to authenticated;
revoke insert, update, delete on public.card_holds from anon, authenticated;

/* How much is held for a win: $1,000, or $5,000 from $100,000 (settings fees.hold_*), never more than the invoice. */
create or replace function public.hold_for_with(p_price numeric, p_total numeric, f jsonb) returns numeric
language sql immutable as $$
  select greatest(least(coalesce(p_total, 0),
    case when p_price >= coalesce((f->>'hold_high_from')::numeric, 100000) then coalesce((f->>'hold_high')::numeric, 5000)
         else coalesce((f->>'hold_amount')::numeric, 1000) end), 0)
$$;

-- In the card-hold mode every win paid by transfer gets a hold to place (the clock places it: src/lib/holds.ts).
create or replace function public.invoice_card_hold() returns trigger
language plpgsql security definer set search_path = public as $$
declare f jsonb := coalesce((select value from settings where key = 'fees'), '{}'::jsonb); v_amt numeric;
begin
  if coalesce(f->>'pay_mode', 'transfer') <> 'hold' or new.pay_method <> 'bank' or new.status in ('cancelled', 'paid') then return null; end if;
  v_amt := hold_for_with(new.price, new.total, f);
  if v_amt > 0 then
    insert into card_holds (invoice_id, user_id, amount) values (new.id, new.buyer_id, v_amt) on conflict (invoice_id) do nothing;
  end if;
  return null;
end $$;
revoke execute on function public.invoice_card_hold() from public, anon, authenticated;
drop trigger if exists invoice_card_hold on public.invoices;
create trigger invoice_card_hold after insert on public.invoices for each row execute function public.invoice_card_hold();

-- Whether an invoice's admin fee is before GST (its GST is in invoices.gst, with the premium's) or includes it (older
-- invoices): the tax invoice works out its GST lines from it.
alter table public.invoices add column if not exists admin_gst boolean not null default false;

-- The win itself: 'hold' is paid like 'transfer' (migration 21's create_invoice, with the hold mode).
create or replace function public.create_invoice(p_lot bigint, p_buyer uuid, p_price numeric, p_via text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b jsonb := lot_price_breakdown(p_lot, p_price); v_id uuid; v_gst_status text;
  v_bank boolean := pay_mode() in ('deposit', 'transfer', 'hold'); v_apply numeric := 0; v_sub numeric := (b->>'subtotal')::numeric;
begin
  select gst_status into v_gst_status from lots where id = p_lot;
  if v_bank and (b->>'card_base')::numeric > 0 then
    perform pg_advisory_xact_lock(hashtext('deposit:' || p_buyer::text));
    v_apply := least((b->>'card_base')::numeric, greatest(deposit_balance(p_buyer), 0));
  end if;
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

/* The holds that need something done, claimed for 5 minutes so two clocks (or the clock and a staff action) never act
   on the same one. place: a new win. release: paid in full, or cancelled through no fault of the buyer. capture: the
   sale was cancelled because the buyer didn't pay, or it still isn't paid when the hold is about to lapse
   (capture_after). refund: a hold already taken, on a sale cancelled through no fault of the buyer. A cancelled sale with no
   reason recorded yet is left alone until it has one. */
create or replace function public.claim_card_holds(p_limit int default 20, p_invoice uuid default null)
returns table (hold_id bigint, action text, amount numeric, stripe_pi text, invoice_id uuid, invoice_ref text, user_id uuid,
  stripe_customer_id text, payment_method_id text, card_brand text, card_last4 text, title text, lot_id bigint, attempts int,
  balance_due numeric, due_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  -- nothing to hold any more: paid in full or cancelled before the hold was placed
  update card_holds h set status = 'cancelled', updated_at = now()
    from invoices i where i.id = h.invoice_id and h.status = 'pending' and i.status in ('paid', 'cancelled')
      and (p_invoice is null or h.invoice_id = p_invoice);
  return query
  with due as (
    select h.id as hid, case
        when h.status in ('pending', 'placing') then 'place'
        when h.status = 'releasing' then 'release'
        when h.status = 'capturing' then 'capture'
        when h.status = 'refunding' then 'refund'
        when h.status = 'held' and i.status = 'cancelled' and i.cancel_reason = 'buyer_default' then 'capture'
        when h.status = 'held' and i.status = 'cancelled' and coalesce(i.cancel_reason, '') like 'not_buyer_fault%' then 'release'
        when h.status = 'held' and i.status = 'paid' then 'release'
        when h.status = 'held' and i.status <> 'cancelled' and h.capture_after <= now() then 'capture'
        when h.status = 'captured' and i.status = 'cancelled' and coalesce(i.cancel_reason, '') like 'not_buyer_fault%' then 'refund'
      end as act
    from card_holds h join invoices i on i.id = h.invoice_id
    where (p_invoice is null or h.invoice_id = p_invoice)
      and (h.claimed_at is null or h.claimed_at < now() - interval '5 minutes')
      and h.attempts < 12
      -- a cancelled sale waits for its reason: kept if the buyer didn't pay, released or refunded if it wasn't their fault
      and (h.status in ('pending', 'placing', 'releasing', 'capturing', 'refunding')
           or (h.status = 'held' and (i.status = 'paid' or (i.status <> 'cancelled' and h.capture_after <= now())
                                      or (i.status = 'cancelled' and (i.cancel_reason = 'buyer_default' or coalesce(i.cancel_reason, '') like 'not_buyer_fault%'))))
           or (h.status = 'captured' and i.status = 'cancelled' and coalesce(i.cancel_reason, '') like 'not_buyer_fault%'))
    order by h.id
    limit greatest(coalesce(p_limit, 20), 1)
    for update of h skip locked
  ), upd as (
    update card_holds h set claimed_at = now(), attempts = h.attempts + 1, updated_at = now(),
      status = case due.act when 'place' then 'placing' when 'capture' then 'capturing' when 'release' then 'releasing'
                            when 'refund' then 'refunding' else h.status end
    from due where h.id = due.hid and due.act is not null
    returning h.id, due.act, h.amount, h.stripe_pi, h.invoice_id, h.user_id, h.attempts
  )
  select upd.id, upd.act, upd.amount, upd.stripe_pi, i.id, i.ref, upd.user_id, p.stripe_customer_id, p.payment_method_id,
    p.card_brand, p.card_last4, l.title, l.id, upd.attempts, i.balance_due, i.due_at
  from upd join invoices i on i.id = upd.invoice_id join profiles p on p.id = upd.user_id left join lots l on l.id = i.lot_id;
end $$;
revoke execute on function public.claim_card_holds(int, uuid) from public, anon, authenticated;
grant execute on function public.claim_card_holds(int, uuid) to service_role;

/* What happened at the card company. p_retry: unknown or temporary (Stripe busy), so it's tried again next minute with
   the same idempotency key. p_expires: when the card company lets a new hold go (Stripe's capture_before); unknown,
   it's taken as the shortest window, a Visa hold we place (4 days 18 hours). A hold still unpaid is taken 2 hours
   before then, or hold_days after it was placed if that's sooner. A capture taken while the invoice is unpaid comes off
   what's owed (paid in full if it covers it); one on a sale cancelled because the buyer didn't pay is kept. */
create or replace function public.card_hold_done(p_hold bigint, p_action text, p_ok boolean, p_pi text default null,
  p_failure text default null, p_retry boolean default false, p_expires timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h card_holds%rowtype; i invoices%rowtype; v_days int; v_left numeric; v_exp timestamptz;
begin
  select * into h from card_holds where id = p_hold for update;
  if not found then return null; end if;
  select * into i from invoices where id = h.invoice_id for update;
  if p_retry then
    update card_holds set claimed_at = null, failure = left(p_failure, 300), stripe_pi = coalesce(p_pi, stripe_pi), updated_at = now(),
      status = case p_action when 'place' then 'pending' when 'refund' then 'captured' else 'held' end
     where id = p_hold;
    return jsonb_build_object('status', 'retry');
  end if;
  if p_action = 'place' then
    if p_ok then
      v_days := least(greatest(coalesce((select (value->>'hold_days')::int from settings where key = 'fees'), 6), 1), 6);
      v_exp := coalesce(p_expires, now() + interval '4 days 18 hours');
      update card_holds set status = 'held', stripe_pi = p_pi, held_at = now(), expires_at = v_exp,
        capture_after = least(now() + make_interval(days => v_days), v_exp - interval '2 hours'),
        failure = null, claimed_at = null, updated_at = now() where id = p_hold;
      return jsonb_build_object('status', 'held');
    end if;
    update card_holds set status = 'failed', stripe_pi = coalesce(p_pi, stripe_pi), failure = left(p_failure, 300), claimed_at = null, updated_at = now()
     where id = p_hold;
    return jsonb_build_object('status', 'failed');
  elsif p_action = 'release' then
    if p_ok then
      update card_holds set status = 'released', released_at = now(), failure = null, claimed_at = null, updated_at = now() where id = p_hold;
      return jsonb_build_object('status', 'released');
    end if;
    -- the card company has no hold to release (it lapsed, or was already let go): nothing is held either way
    update card_holds set status = 'released', released_at = now(), failure = left(p_failure, 300), claimed_at = null, updated_at = now() where id = p_hold;
    return jsonb_build_object('status', 'released');
  elsif p_action = 'capture' then
    if not p_ok then
      update card_holds set status = 'failed', failure = left(p_failure, 300), claimed_at = null, updated_at = now() where id = p_hold;
      return jsonb_build_object('status', 'failed');
    end if;
    update card_holds set status = 'captured', captured_at = now(), failure = null, claimed_at = null, updated_at = now() where id = p_hold;
    if i.status in ('deposit_paid', 'payment_failed', 'pending_charge', 'charging') then
      v_left := greatest(i.balance_due - h.amount, 0);
      update invoices set hold_taken = hold_taken + h.amount, balance_due = v_left where id = i.id;
      if v_left = 0 and i.status = 'deposit_paid' then
        update invoices set status = 'paid', balance_paid_at = now() where id = i.id and status = 'deposit_paid';
      end if;
      return jsonb_build_object('status', 'captured', 'applied', true, 'balance_due', v_left, 'paid', v_left = 0);
    end if;
    update invoices set hold_taken = hold_taken + h.amount where id = i.id;
    return jsonb_build_object('status', 'captured', 'applied', false, 'kept', i.status = 'cancelled');
  elsif p_action = 'refund' then
    if p_ok then
      update card_holds set status = 'refunded', refunded_at = now(), failure = null, claimed_at = null, updated_at = now() where id = p_hold;
      update invoices set refunded_amount = coalesce(refunded_amount, 0) + h.amount, refunded_at = coalesce(refunded_at, now()) where id = i.id;
      return jsonb_build_object('status', 'refunded');
    end if;
    update card_holds set status = 'captured', failure = left(p_failure, 300), claimed_at = null, updated_at = now() where id = p_hold;
    return jsonb_build_object('status', 'refund_failed');
  end if;
  raise exception 'bad_action';
end $$;
revoke execute on function public.card_hold_done(bigint, text, boolean, text, text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.card_hold_done(bigint, text, boolean, text, text, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 6. "Next bid meets reserve", never the reserve itself
-- ---------------------------------------------------------------------------
alter table public.lots add column if not exists reserve_near boolean not null default false;

create or replace function public.lot_reserve_near() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_res numeric; v_next numeric;
begin
  if new.status <> 'live' or not coalesce(new.has_reserve, false) or coalesce(new.reserve_met, false) then
    new.reserve_near := false;
    return new;
  end if;
  select reserve_price into v_res from lot_private where lot_id = new.id;
  v_next := case when coalesce(new.bid_count, 0) = 0 then greatest(coalesce(new.start_price, 0), coalesce(new.current_bid, 0))
                 else new.current_bid + bid_increment(new.current_bid) end;
  new.reserve_near := v_res is not null and v_next >= v_res;
  return new;
end $$;
revoke execute on function public.lot_reserve_near() from public, anon, authenticated;
drop trigger if exists lot_reserve_near on public.lots;
create trigger lot_reserve_near before insert or update on public.lots for each row execute function public.lot_reserve_near();

-- a changed reserve (the seller lowering it, staff on the seller's instruction) recomputes the sign
create or replace function public.lot_private_reserve_near() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reserve_price is distinct from old.reserve_price then
    update lots set reserve_near = reserve_near where id = new.lot_id and status = 'live';
  end if;
  return null;
end $$;
revoke execute on function public.lot_private_reserve_near() from public, anon, authenticated;
drop trigger if exists lot_private_reserve_near on public.lot_private;
create trigger lot_private_reserve_near after update of reserve_price on public.lot_private
  for each row execute function public.lot_private_reserve_near();

create or replace function public.lot_live_payload(l public.lots) returns jsonb
language sql immutable as $$
  select jsonb_build_object('id', l.id, 'status', l.status, 'current_bid', l.current_bid, 'bid_count', l.bid_count,
    'ends_at', l.ends_at, 'reserve_met', l.reserve_met, 'reserve_near', l.reserve_near, 'has_reserve', l.has_reserve, 'leader_id', l.leader_id,
    'decision_by', l.decision_by, 'sold_price', l.sold_price, 'buy_now_price', l.buy_now_price,
    'method', l.method, 'live_state', l.live_state, 'tender_count', l.tender_count);
$$;

create or replace function public.broadcast_lot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status <> 'draft' and (
     new.current_bid is distinct from old.current_bid or new.bid_count is distinct from old.bid_count
     or new.ends_at is distinct from old.ends_at or new.status is distinct from old.status
     or new.reserve_met is distinct from old.reserve_met or new.reserve_near is distinct from old.reserve_near
     or new.buy_now_price is distinct from old.buy_now_price
     or new.live_state is distinct from old.live_state or new.tender_count is distinct from old.tender_count) then
    perform realtime.send(public.lot_live_payload(new), 'lot', 'lot:' || new.id, false);
  end if;
  return null;
exception when others then
  return null; -- a live-update hiccup must never block a bid
end $$;

-- ---------------------------------------------------------------------------
-- 7. The first weekly auctions
-- ---------------------------------------------------------------------------
select public.ensure_weekly_sales(null);
