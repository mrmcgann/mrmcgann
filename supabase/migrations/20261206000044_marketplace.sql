-- Tyrebiter, the marketplace (Rory's decision, 6 December 2026; register section 25).
--
-- Owners list and sell their own vehicles (every kind, every state and territory) by the weekly timed online auction,
-- Buy Now or offers. Tyrebiter runs the site, the checks and the record, and never buys, sells or negotiates for anyone:
-- the contract is the buyer's and the seller's. Sellers pay a listing fee; buyers pay Tyrebiter nothing and pay the
-- seller directly; a sale that falls through for a reason staff accept relists free and the buyer who didn't pay is
-- banned. Private sellers list up to 3 vehicles in 12 months (every state treats more as dealing).
--
-- One switch, settings selling.model: 'platform' (from now) or 'agent' (the Super Trucker agent model of migrations 1
-- to 43, whose settings are all kept). platform_mode() reads it, and the functions below change only when it's on, so
-- switching back restores the agent model exactly (the database test runs both).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The switch and what it decides
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || jsonb_build_object('model', 'platform', 'listing_fee', 49, 'private_limit', 3)
 where key = 'selling';

create or replace function public.platform_mode() returns boolean
language sql stable set search_path = public as $$
  select coalesce((select value->>'model' from public.settings where key = 'selling'), 'agent') = 'platform'
$$;

-- Everything Tyrebiter lists, everywhere (the agent model's own lists stay in settings for when it's switched back)
create or replace function public.selling_categories() returns text[]
language sql stable set search_path = public as $$
  select case when platform_mode()
    then array['cars','utes','vans','trucks','buses','motorbikes','caravans','trailers','boats','machinery']
    else coalesce((select array(select jsonb_array_elements_text(value->'categories')) from settings
                    where key = 'selling' and jsonb_typeof(value->'categories') = 'array'), array['trucks']) end;
$$;

create or replace function public.selling_states() returns text[]
language sql stable set search_path = public as $$
  select case when platform_mode()
    then array['QLD','NSW','VIC','WA','SA','TAS','ACT','NT']
    else coalesce((select array(select upper(jsonb_array_elements_text(value->'states'))) from settings
                    where key = 'selling' and jsonb_typeof(value->'states') = 'array'), array['QLD']) end;
$$;

-- Owners sell registered or unregistered, as they choose (the "every truck unregistered" rule was the agent's)
create or replace function public.unregistered_only() returns boolean
language sql stable set search_path = public as $$
  select not platform_mode() and coalesce((select (value->>'unregistered_only')::boolean from public.settings where key = 'selling'), false)
$$;

-- Sold by auction, Buy Now or an accepted offer: "live only" (sold only under the hammer) was the agent's rule
create or replace function public.live_only() returns boolean
language sql stable set search_path = public as $$
  select not platform_mode() and coalesce((select (value->>'live_only')::boolean from public.settings where key = 'auction'), false)
$$;

-- A dealer's private-treaty sale after the auction doesn't exist here: owners accept bids and offers themselves
create or replace function public.after_auction_states() returns text[]
language plpgsql stable set search_path = public as $$
declare v jsonb;
begin
  if platform_mode() then return array[]::text[]; end if;
  select value->'after_auction_states' into v from settings where key = 'selling';
  if v is null or jsonb_typeof(v) <> 'array' then return array['QLD','NSW','WA','SA','ACT']; end if;
  return array(select distinct upper(trim(x)) from jsonb_array_elements_text(v) x
                where upper(trim(x)) in ('QLD','NSW','WA','SA','TAS','ACT','NT'));
end $$;

-- The buyer pays the seller directly: no deposit, no card, no hold
create or replace function public.pay_mode() returns text
language sql stable security definer set search_path = public as $$
  select case when platform_mode() then 'direct'
              else coalesce((select value->>'pay_mode' from settings where key = 'fees'), 'transfer') end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. No buyer fees: every price is what the buyer pays
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.platform_fees() returns jsonb
language sql stable set search_path = public as $$
  select coalesce((select value from settings where key = 'fees'), '{}'::jsonb)
    || '{"premium_rate": 0, "premium_rate_high": 0, "premium_tier": 0, "premium_min": 0, "admin_fee": 0, "admin_gst": false,
         "transport": 0, "pay_mode": "direct", "seller_fee_rate": 0, "seller_fee_min": 0, "withdrawal_fee": 0}'::jsonb
$$;

create or replace function public.price_breakdown(p_price numeric) returns jsonb
language sql stable security definer set search_path = public as $$
  select price_breakdown_with(p_price, case when platform_mode() then platform_fees()
                                            else coalesce((select value from settings where key = 'fees'), '{}'::jsonb) end)
$$;

create or replace function public.lot_price_breakdown(p_lot bigint, p_price numeric) returns jsonb
language sql stable security definer set search_path = public as $$
  select price_breakdown_with(p_price,
    (case when platform_mode() then platform_fees() else coalesce((select value from settings where key = 'fees'), '{}'::jsonb) end
       - case when l.fees is not null then array['premium_rate_high', 'premium_tier', 'admin_gst'] else array[]::text[] end)
    || (coalesce(l.fees, '{}'::jsonb) - 'pay_mode' - 'deposit_rate' - 'deposit_min' - 'deposit_cap'
          - 'hold_amount' - 'hold_high' - 'hold_high_from' - 'hold_days')
    || jsonb_build_object('transport', case when l.fees is not null then coalesce((l.fees->>'transport')::numeric, 0)
                                            else coalesce(l.transport_fee, 0) end))
  from (select 1) one left join lots l on l.id = p_lot
$$;

-- The fees locked into a listing when bidding opens: none, in the marketplace
create or replace function public.lot_fees_snapshot() returns trigger language plpgsql set search_path = public as $$
declare v_at numeric;
begin
  if new.status = 'draft' then new.fees := null;
  elsif new.status in ('scheduled','live') and new.fees is null then
    if platform_mode() then
      new.fees := platform_fees();
      return new;
    end if;
    select value || jsonb_build_object('transport', coalesce(new.transport_fee, 0)) into new.fees from settings where key = 'fees';
    v_at := coalesce(new.estimate_low, new.buy_now_price);
    if v_at is not null and not beats_market(v_at, new.fees, new.category) then
      if coalesce(new.transport_fee, 0) > 0 then
        raise exception 'over_market:the all-in would cost a buyer more than they would pay elsewhere at %, mostly because of the % transport. Lower the transport amount or price it lower.',
          v_at, new.transport_fee;
      end if;
      raise exception 'over_market:at % our buyer''s premium would be more than a buyer pays elsewhere (the minimum premium is the reason). It is too cheap to list.', v_at;
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The sale record: the buyer pays the seller directly (pay_method 'direct')
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.invoices drop constraint if exists invoices_pay_method_check;
alter table public.invoices add constraint invoices_pay_method_check check (pay_method in ('card', 'bank', 'direct'));
-- the buyer says they've sent it (the seller still confirms it arrived)
alter table public.invoices add column if not exists buyer_says_paid_at timestamptz;
-- how the buyer pays the seller: their bank account (already here for agent payouts) or a PayID
alter table public.seller_bank add column if not exists payid text;
alter table public.seller_bank drop constraint if exists seller_bank_payid_check;
alter table public.seller_bank add constraint seller_bank_payid_check check (payid is null or char_length(payid) between 5 and 120);

create or replace function public.create_invoice(p_lot bigint, p_buyer uuid, p_price numeric, p_via text) returns uuid
language plpgsql security definer set search_path = public as $$
declare b jsonb := lot_price_breakdown(p_lot, p_price); v_id uuid; v_gst_status text; v_direct boolean := pay_mode() = 'direct';
  v_bank boolean := pay_mode() in ('deposit', 'transfer', 'hold'); v_apply numeric := 0; v_sub numeric := (b->>'subtotal')::numeric;
begin
  select gst_status into v_gst_status from lots where id = p_lot;
  if v_bank and (b->>'card_base')::numeric > 0 then
    perform pg_advisory_xact_lock(hashtext('deposit:' || p_buyer::text));
    v_apply := least((b->>'card_base')::numeric, greatest(deposit_balance(p_buyer), 0));
  end if;
  if v_direct then
    -- the marketplace: a record of the sale between buyer and seller. Nothing is added to the price, and the whole of
    -- it is paid to the seller (sale_contacts() gives the buyer the seller's account once it's won)
    insert into invoices (lot_id, buyer_id, sold_via, price, premium, transport, gst, admin_fee, admin_gst, subtotal, mode,
      card_amount, surcharge, balance_due, total, due_at, vehicle_gst, terms_version, pay_method, deposit_applied)
    values (p_lot, p_buyer, p_via, p_price, 0, 0, 0, 0, false, p_price, 'deposit', 0, 0, p_price, p_price,
      business_days_from(now(), setting_num('auction','payment_days')::int),
      case when v_gst_status = 'inc' then round(p_price / 11, 2) else 0 end,
      (select terms_version from profiles where id = p_buyer), 'direct', 0)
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

-- Paid to the seller directly, so nothing is paid out by us
create or replace function public.on_invoice_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare l public.lots%rowtype; pr public.lot_private%rowtype; v_fee numeric; v_rate numeric; v_min numeric; v_signed jsonb; v_extra numeric;
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.pay_method is distinct from 'direct' then
    select * into l from lots where id = new.lot_id;
    select * into pr from lot_private where lot_id = new.lot_id;
    select fees into v_signed from seller_agreements where lot_id = new.lot_id and status = 'signed' order by signed_at desc nulls last limit 1;
    v_rate := coalesce((v_signed->>'seller_fee_rate')::numeric, setting_num('fees','seller_fee_rate'), 0);
    v_min := coalesce((v_signed->>'seller_fee_min')::numeric, setting_num('fees','seller_fee_min'), 0);
    v_fee := greatest(v_min, round(new.price * v_rate, 2));
    -- the inspection before listing, if the seller chose it (GST included), comes out of the proceeds
    v_extra := greatest(coalesce((v_signed->>'pre_inspection_fee')::numeric, 0), 0);
    insert into seller_payouts (lot_id, invoice_id, seller_id, sale_price, seller_fee, fee_gst, lender_payout, lender_name, lender_ref, net_amount, status, hold_reason, other_deductions, deductions_note)
    select new.lot_id, new.id, l.seller_id, new.price, v_fee, round(v_fee * 0.10, 2), coalesce(pr.finance_owing, 0), pr.lender_name, pr.lender_ref, x.net,
      case when x.net < 0 then 'on_hold' else 'pending' end,
      case when x.net < 0 then 'Finance owing is more than the sale price: the seller must pay the lender the shortfall before we settle' end,
      v_extra, case when v_extra > 0 then 'Inspection before listing' end
    from (select new.price - v_fee - round(v_fee * 0.10, 2) - coalesce(pr.finance_owing, 0) - v_extra as net) x
    on conflict (invoice_id) do nothing;
  end if;
  return new;
end $$;

-- Creators earn from our premium: a sale between buyer and seller carries none (listing fees: a later change)
create or replace function public.creator_invoice_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pay_method = 'direct' then return null; end if;
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    perform creator_accrue(new.id);
  elsif new.status = 'cancelled' and tg_op = 'UPDATE' and old.status is distinct from 'cancelled' then
    perform creator_take_back(new.id, 'Sale cancelled (clause 6.6)');
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The listing fee
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.listing_fees (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots(id) on delete cascade,
  seller_id uuid not null references public.profiles(id),
  kind text not null default 'fee' check (kind in ('fee', 'credit')),   -- credit: a free relist after a failed sale
  amount numeric(10,2) not null default 0 check (amount >= 0),          -- what the seller paid, GST included
  gst numeric(10,2) not null default 0,
  status text not null default 'paid' check (status in ('paid', 'refunded')),
  reason text,
  stripe_payment_intent text unique,
  paid_at timestamptz not null default now(),
  refunded_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists listing_fees_one on public.listing_fees (lot_id) where status = 'paid';
create index if not exists listing_fees_seller on public.listing_fees (seller_id, created_at desc);
alter table public.listing_fees enable row level security;
drop policy if exists listing_fees_read on public.listing_fees;
create policy listing_fees_read on public.listing_fees for select to authenticated
  using (seller_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.listing_fee_amount() returns numeric
language sql stable set search_path = public as $$
  select coalesce((select (value->>'listing_fee')::numeric from settings where key = 'selling'), 49)
$$;

create or replace function public.listing_fee_ok(p_lot bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid')
$$;

-- The server records a fee once Stripe has taken it (or test mode pretends to); the same payment counts once.
create or replace function public.record_listing_fee(p_lot bigint, p_seller uuid, p_amount numeric, p_intent text)
returns bigint language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_id bigint;
begin
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.seller_id is distinct from p_seller then raise exception 'not_seller'; end if;
  if l.status not in ('draft', 'scheduled') then raise exception 'already_listed'; end if;
  select id into v_id from listing_fees where stripe_payment_intent = p_intent;
  if v_id is not null then return v_id; end if;
  if exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid') then raise exception 'already_paid'; end if;
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent)
  values (p_lot, p_seller, 'fee', p_amount, round(p_amount / 11, 2), p_intent)
  returning id into v_id;
  return v_id;
end $$;

-- Refunded when we don't publish the listing (staff; the Stripe refund is made by the server first)
create or replace function public.admin_refund_listing_fee(p_lot bigint, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_needed'; end if;
  if exists (select 1 from lots where id = p_lot and status not in ('draft', 'scheduled', 'cancelled')) then
    raise exception 'listed:a listing that has gone live keeps its fee';
  end if;
  update listing_fees set status = 'refunded', refunded_at = now(), reason = trim(p_reason)
   where lot_id = p_lot and status = 'paid' and kind = 'fee';
  return found;
end $$;

-- Private sellers: at most selling.private_limit vehicles (3) in any 12 months. A relist of the same vehicle doesn't
-- count again; a business selling vehicles from its own business isn't capped (it declares it isn't trading).
create or replace function public.platform_listing_limit(p_lot bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_max int := coalesce(setting_num('selling', 'private_limit')::int, 3); n int;
begin
  select * into l from lots where id = p_lot;
  if l.relisted_from is not null or coalesce(l.seller_type, 'private') = 'business' or l.seller_id is null then return; end if;
  select count(*) into n from lots
   where seller_id = l.seller_id and id <> p_lot and relisted_from is null and published_at > now() - interval '12 months';
  if n >= v_max then
    raise exception 'not_ready:a private seller can list % vehicles in 12 months, and this seller has listed % (every state treats more as dealing, which needs a licence)', v_max, n;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Publishing a listing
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
        -- the marketplace: an owner's own vehicle, by auction (with Buy Now and offers), listing fee paid
        if new.method is distinct from 'auction' then
          raise exception 'not_ready:owners sell by auction (with Buy Now and offers if they like). Change it from a tender to an auction';
        end if;
        if weekly_format() then
          select * into s from sales where id = new.sale_id;
          if not found or s.mode <> 'timed' or s.closes_at is null then
            raise exception 'not_ready:choose the weekly auction it will be offered in';
          end if;
          new.live_state := null;
          new.starts_at := s.starts_at;
          new.ends_at := s.closes_at + make_interval(secs => (greatest(coalesce(new.sale_order, 1), 1) - 1) * s.gap_seconds);
          if s.closes_at <= now() + interval '24 hours' or new.ends_at <= now() + interval '24 hours' then
            raise exception 'not_ready:that auction closes within a day, which is too little time to bid. Choose a later week';
          end if;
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
            raise exception 'not_ready:countersign the seller''s appointment (Form 9) for Super Trucker, on this vehicle''s admin page';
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
-- 6. The words that change (each mirrored word for word in TypeScript: the database test holds them together)
-- ---------------------------------------------------------------------------------------------------------------------
-- passedInTop() in src/lib/estimate.ts
create or replace function public.passed_in_top_text() returns text
language sql stable set search_path = public as $$
  select 'That''s below the seller''s reserve, so it''s passed in: it isn''t sold, and you don''t owe anything. '
    || case when platform_mode() then 'If the seller lists it again, we''ll let you know.'
            else 'One of our sales consultants will be in touch about it, including whether it''ll be offered at a later auction.' end;
$$;

-- relistSellerLine() in src/lib/relist.ts
create or replace function public.relist_seller_text(p jsonb) returns text
language sql stable set search_path = public as $$
  select case
    when platform_mode() then 'You can list it again from your seller dashboard, with a new listing fee, and change the reserve if you like.'
    when p is null then 'We''ll call you about offering it again at a later auction, with or without a lower reserve.'
    else case when p->>'sale_id' is not null
           then case when weekly_format() then 'We''re offering it again in our weekly auction opening ' else 'We''re offering it again in our live auction on ' end
             || to_char((p->>'starts_at')::timestamptz at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth, FMHH12:MI am') || ' (Brisbane time). '
           else case when weekly_format() then 'We''re offering it again in a coming weekly auction, and we''ll tell you the date. '
                     else 'We''re offering it again at our next live auction, and we''ll tell you the date. ' end end
      || 'Your consultant will call you to agree the reserve (you can lower it). Don''t want it offered again? Tell us from your seller dashboard before it''s listed: there''s no fee.'
  end
$$;

-- viewingAck in src/lib/viewings.ts: no introduction fee in the marketplace (the owner sells; nothing to protect)
create or replace function public.viewing_ack_text() returns text
language sql stable set search_path = public as $$
  select case when platform_mode() then
    'I''m asking Tyrebiter to arrange a time for me to look at this vehicle where it''s kept. The address is for this viewing only and I won''t share it. '
    || 'Tyrebiter gives the owner my name so they know who''s coming. Tyrebiter won''t be there: I follow the owner''s site rules and take care around the vehicle. '
    || 'Looking it over and hearing it run only, no road test. Any deal I make with the owner is between us, and anything they tell me that isn''t in the listing isn''t part of it unless they add it.'
  else
    'I''m asking Super Trucker to introduce me to this vehicle and its owner. If I buy it from the owner other than through Super Trucker, while it''s listed or within '
    || exclusivity_days() || ' days after, I''ll pay Super Trucker the buyer''s premium on the price I pay. I won''t make the owner an offer or ask them to deal direct. '
    || 'The address is for this viewing only and I won''t share it. Super Trucker gives the owner my name so they know who''s coming. '
    || 'Super Trucker won''t be there: I follow the owner''s site rules and take care around the vehicle. Looking it over and hearing it run only, no road test.'
  end;
$$;

-- inspectionAck(fee) in src/lib/inspections.ts
create or replace function public.inspection_ack_text(p_fee numeric) returns text
language sql stable set search_path = public as $$
  select 'I''m asking ' || case when platform_mode() then 'Tyrebiter' else 'Super Trucker' end || '''s mobile mechanic to inspect this vehicle where it''s kept, for $'
    || to_char(round(p_fee), 'FM999,999,990') || ' including GST. ' || case when platform_mode() then 'Tyrebiter' else 'Super Trucker' end
    || ' agrees a time with the owner, then I pay by bank '
    || 'transfer before the mechanic goes: if it isn''t paid in time, the booking lapses. It''s a look over and a run of the engine, '
    || 'with no road test and nothing taken apart, so it can''t find every fault. The report is the mechanic''s opinion on the day, '
    || 'and it comes to me. '
    || case when platform_mode() then 'The owner pays Tyrebiter to list the vehicle: the owner is told what the mechanic finds, and '
            else 'Super Trucker sells the vehicle as the owner''s agent: the owner is told what the mechanic finds, and ' end
    || 'any fault is added to the listing for every bidder. I can cancel for a full refund until 24 hours before the booked time.';
$$;

-- No consultants in the marketplace: nobody calls the highest bidder or the seller about a vehicle that didn't sell
alter function public.queue_passed_followup(bigint, text) rename to queue_passed_followup_agent;
create or replace function public.queue_passed_followup(p_lot bigint, p_why text default 'passed') returns int
language plpgsql security definer set search_path = public as $$
begin
  if platform_mode() then return 0; end if;
  return queue_passed_followup_agent(p_lot, p_why);
end $$;
revoke all on function public.queue_passed_followup(bigint, text) from public, anon, authenticated;
grant execute on function public.queue_passed_followup(bigint, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The notices when an auction ends
-- ---------------------------------------------------------------------------------------------------------------------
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
        -- sellerSoldLine() in src/lib/marketplace.ts
        perform queue_seller_notice(l.id, 'Sold: your ' || l.title || ' for $' || to_char(l.sold_price, 'FM999,999,990'),
          'Congratulations. The buyer pays you the $' || to_char(l.sold_price, 'FM999,999,990') || ' directly, into the account in your seller dashboard, '
          || 'where you''ll also find their name and number to arrange the pickup. Confirm there when the money is in your account, and hand the '
          || 'vehicle over only once it is: never on a screenshot, an email or a call saying it''s been paid.',
          '/sell/dashboard', 'seller-sold:' || l.id);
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
-- 8. After the sale: each other's details, paying the seller, and a sale that falls through
-- ---------------------------------------------------------------------------------------------------------------------
-- The buyer gets the seller's name, mobile, email and account (and, once the seller confirms payment, the pickup
-- address); the seller gets the buyer's name, mobile and email. Nobody else, except staff.
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, l.seller_id, l.id lot_id, l.title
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
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' else 'staff' end,
    'buyer', case when me = i.seller_id or v_admin then v_buyer end,
    'seller', case when me = i.buyer_id or v_admin then v_seller end,
    'pay', case when me = i.buyer_id or v_admin then v_pay end,
    'pickup', case when me = i.buyer_id or v_admin then v_pickup end);
end $$;

-- The buyer says they've sent it: the seller is asked to check their account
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
    'They say they''ve sent the $' || to_char(i.price, 'FM999,999,990') || ' (reference ' || i.ref || '). Check your bank account: once the money '
    || 'is there (not just a screenshot or an email), confirm it in your seller dashboard and arrange the pickup.',
    '/sell/dashboard', 'buyer-says-paid:' || p_invoice);
  return true;
end $$;

-- The seller confirms the money is in their account: the sale is paid, and the buyer gets the pickup address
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
    'The seller has confirmed your payment of $' || to_char(i.price, 'FM999,999,990') || '. The pickup address is on your purchase page: '
    || 'arrange a time with the seller, and bring your licence.', '/account/invoices/' || p_invoice, 'direct-paid:' || p_invoice);
  return true;
end $$;

-- A sale that falls through: the seller reports it, the buyer hears and can answer, staff decide
create table if not exists public.sale_problems (
  id bigint generated always as identity primary key,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  lot_id bigint not null references public.lots(id),
  reported_by uuid not null references public.profiles(id),
  reason text not null check (reason in ('no_pay', 'pulled_out', 'no_contact', 'other')),
  note text check (note is null or char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'approved', 'rejected')),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  banned boolean not null default false,
  relist_lot_id bigint references public.lots(id),
  created_at timestamptz not null default now()
);
create unique index if not exists sale_problems_open on public.sale_problems (invoice_id) where status = 'open';
create index if not exists sale_problems_status on public.sale_problems (status, created_at);
alter table public.sale_problems enable row level security;
drop policy if exists sale_problems_read on public.sale_problems;
create policy sale_problems_read on public.sale_problems for select to authenticated
  using (reported_by = (select auth.uid()) or (select public.is_admin()));

create or replace function public.seller_report_failed_sale(p_invoice uuid, p_reason text, p_note text) returns bigint
language plpgsql security definer set search_path = public as $$
declare i record; v_id bigint;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or i.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' or i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  if p_reason not in ('no_pay', 'pulled_out', 'no_contact', 'other') then raise exception 'bad_reason'; end if;
  if p_reason = 'no_pay' and i.due_at > now() then
    raise exception 'not_due:the buyer has until % to pay', to_char(i.due_at at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth');
  end if;
  if exists (select 1 from sale_problems where invoice_id = p_invoice and status = 'open') then raise exception 'already_reported'; end if;
  insert into sale_problems (invoice_id, lot_id, reported_by, reason, note)
  values (p_invoice, i.lot_id, i.seller_id, p_reason, nullif(left(trim(coalesce(p_note, '')), 1000), ''))
  returning id into v_id;
  perform queue_notice(i.buyer_id, 'account', 'The seller says the ' || i.title || ' sale has fallen through',
    case p_reason when 'no_pay' then 'The seller says your payment hasn''t arrived. ' when 'pulled_out' then 'The seller says you''ve pulled out of the sale. '
                  when 'no_contact' then 'The seller says they can''t reach you. ' else 'The seller has reported a problem with the sale. ' end
    || 'If that''s not right, reply within 2 business days with your side (for a payment, the receipt from your bank). If the sale is cancelled because you didn''t pay or pulled out, your account is closed.',
    '/account/invoices/' || p_invoice, 'sale-problem:' || v_id);
  perform queue_staff_email(i.lot_id, 'Failed sale reported: ' || i.title || ' (' || i.ref || ')',
    'The seller reports: ' || p_reason || coalesce('. Their note: ' || nullif(trim(coalesce(p_note, '')), ''), '') || '. The buyer has been told and can answer within 2 business days. Decide on Admin, Failed sales.',
    '/admin/sales-problems', 'sale-problem-staff:' || v_id);
  return v_id;
end $$;

-- Staff decide. Approved: the sale is cancelled, the vehicle goes back as a free relist (a draft for the seller to
-- confirm), and a buyer who didn't pay or pulled out is banned. Rejected: the sale stands.
create or replace function public.admin_failed_sale(p_id bigint, p_approve boolean, p_ban boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sp sale_problems%rowtype; i record; v_new bigint; v_banned boolean := false;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into sp from sale_problems where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if sp.status <> 'open' then raise exception 'decided'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = sp.invoice_id for update of inv;
  if not p_approve then
    update sale_problems set status = 'rejected', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note) where id = p_id;
    perform queue_seller_notice(sp.lot_id, 'About the ' || i.title || ' sale', 'We''ve looked into it and the sale stands: ' || trim(p_note), '/sell/dashboard', 'sale-problem-no:' || p_id);
    return jsonb_build_object('status', 'rejected');
  end if;
  if i.status not in ('deposit_paid', 'payment_failed') then raise exception 'not_awaiting_payment'; end if;
  update invoices set status = 'cancelled', cancel_reason = 'buyer_default' where id = sp.invoice_id;
  update lots set status = 'passed', updated_at = now() where id = sp.lot_id;
  v_new := relist_core(sp.lot_id);
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, created_by)
  values (v_new, i.seller_id, 'credit', 0, 0, 'Free relist: the sale of lot ' || sp.lot_id || ' fell through', (select auth.uid()));
  if p_ban and sp.reason in ('no_pay', 'pulled_out') then
    perform ban_member(i.buyer_id, 'Didn''t complete the purchase of lot ' || sp.lot_id || ' (' || i.ref || ')');
    v_banned := true;
  end if;
  update sale_problems set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_note = trim(p_note),
    banned = v_banned, relist_lot_id = v_new where id = p_id;
  perform queue_notice(i.buyer_id, 'account', 'The ' || i.title || ' sale is cancelled',
    'The sale is cancelled: ' || trim(p_note) || case when v_banned then ' Because the purchase wasn''t completed, your account is closed.' else '' end,
    '/account', 'sale-cancelled:' || sp.invoice_id);
  perform queue_seller_notice(sp.lot_id, 'Your ' || i.title || ' can go back on, free',
    'We''ve cancelled the sale. Your listing is ready to go again with no listing fee: check the reserve and the details in your seller dashboard, and we''ll put it in the next auction.',
    '/sell/dashboard', 'sale-problem-yes:' || p_id);
  return jsonb_build_object('status', 'approved', 'relist', v_new, 'banned', v_banned);
end $$;

-- The seller lists a vehicle again after it didn't sell (a new listing fee, unless a free relist is owed)
create or replace function public.seller_relist(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; v_sale bigint;
begin
  if not platform_mode() then raise exception 'not_available'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.status <> 'passed' then raise exception 'not_relistable:only a vehicle that didn''t sell can be listed again'; end if;
  if exists (select 1 from invoices where lot_id = p_lot and status <> 'cancelled') then raise exception 'not_relistable:this vehicle has a sale'; end if;
  v_new := relist_core(p_lot);
  if weekly_format() then
    perform ensure_weekly_sales(null);
    select s.id into v_sale from sales s
     where s.mode = 'timed' and s.weekly and s.published and s.closes_at is not null and s.starts_at >= now() + interval '2 days'
     order by s.closes_at limit 1;
    if v_sale is not null then update lots set sale_id = v_sale where id = v_new; end if;
  end if;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.listing_fee_ok(bigint) from public, anon;
grant execute on function public.listing_fee_ok(bigint) to authenticated, service_role;
revoke all on function public.record_listing_fee(bigint, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.record_listing_fee(bigint, uuid, numeric, text) to service_role;
revoke all on function public.admin_refund_listing_fee(bigint, text) from public, anon;
grant execute on function public.admin_refund_listing_fee(bigint, text) to authenticated, service_role;
-- called by the publish check, which runs as whoever publishes (staff)
revoke all on function public.platform_listing_limit(bigint) from public, anon;
grant execute on function public.platform_listing_limit(bigint) to authenticated, service_role;
revoke all on function public.sale_contacts(uuid) from public, anon;
grant execute on function public.sale_contacts(uuid) to authenticated, service_role;
revoke all on function public.buyer_says_paid(uuid) from public, anon;
grant execute on function public.buyer_says_paid(uuid) to authenticated, service_role;
revoke all on function public.seller_confirm_paid(uuid) from public, anon;
grant execute on function public.seller_confirm_paid(uuid) to authenticated, service_role;
revoke all on function public.seller_report_failed_sale(uuid, text, text) from public, anon;
grant execute on function public.seller_report_failed_sale(uuid, text, text) to authenticated, service_role;
revoke all on function public.admin_failed_sale(bigint, boolean, boolean, text) from public, anon;
grant execute on function public.admin_failed_sale(bigint, boolean, boolean, text) to authenticated, service_role;
revoke all on function public.seller_relist(bigint) from public, anon;
grant execute on function public.seller_relist(bigint) to authenticated, service_role;

do $$
declare t text; k text;
begin
  for t, k in select * from (values ('listing_fees', 'id'), ('sale_problems', 'id')) v(t, k) loop
    execute format('drop trigger if exists zz_audit_admin on public.%I', t);
    execute format('create trigger zz_audit_admin after insert or update or delete on public.%I for each row execute function public.audit_admin_write(%L)', t, k);
  end loop;
end $$;
