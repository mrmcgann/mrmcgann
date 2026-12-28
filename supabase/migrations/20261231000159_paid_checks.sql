-- =====================================================================================================================
-- Every vehicle check is paid for (migration 159; register section 113)
--
-- Rory, 28 December 2026: "The checks are going to be built into the listing prices never free automatic". Migration 157
-- read the records for nothing as a listing was put up again, as its number plate changed, when its seller asked and every
-- time an offer was accepted. Now a supplier is only asked when something has paid for it:
--   * background_credits is what's been paid for. A listing's price pays for one check as it's listed and one more as an
--     offer on it is accepted (money owing too, where its package has it). So does each listing a dealer package covers, up
--     to twice the package's number of listings in 30 days, and each our team gives a free promotion (a person decided). A
--     free relist, a free renewal or a failed sale's relist pays for nothing: it keeps the check it had, with its day, for
--     90 days, and whatever was paid for and never used.
--   * another check is $6.60 (service.check), read straight away, and given back in full if the records can't be read.
--   * vehicle_cover() holds each price to what its checks cost us, which our team types in: until every price covers them,
--     nothing's asked, sold or shown, and a price can't be planned or tested below it.
-- service_sales is what a member buys on its own (another check here; a vehicle history report from migration 160), paid
-- from the balance, on a business's account or by card, in the books, on its own tax invoice and through the one refund flow.
--
-- The functions written out again at the end are the newest ones with only these changes: tests/unit/paidchecks.test.mjs.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- What each costs, in the catalogue and the books
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"services": {"check": 6.6, "report": 24.95}}'::jsonb where key = 'selling' and not (value ? 'services');
insert into public.settings (key, value) values ('vehicle_costs', '{}'::jsonb) on conflict (key) do nothing;
insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort)
values ('4170', 'Vehicle checks and reports', 'income', true, null, 'Background checks and vehicle history reports bought on their own, before GST.', 78) on conflict (code) do nothing;
insert into public.catalogue_products (code, name, phrase, settings_key, amount_path, banded, account, notice_days, plannable, link, sort)
values ('service.check', 'Another background check', 'another background check', 'selling', array['services', 'check'], false, '4170', 14, true, '/sell', 96),
       ('service.report', 'Vehicle history report', 'a vehicle history report', 'selling', array['services', 'report'], false, '4170', 14, true, '/history-report', 97)
on conflict (code) do nothing;
insert into public.catalogue_prices (product, band, starts_on, amount, why, applied_at)
select p.code, null, date '2026-01-01', p.amount, 'The price at launch', now() from (values ('service.check', 6.6), ('service.report', 24.95)) p(code, amount)
 where not exists (select 1 from public.catalogue_prices c where c.product = p.code);

-- where the money can come from, and go back to
alter table public.balance_entries drop constraint if exists balance_entries_kind_check;
alter table public.balance_entries add constraint balance_entries_kind_check
  check (kind in ('topup', 'listing_fee', 'success_fee', 'service', 'withdrawal', 'withdrawal_reversed', 'refund', 'adjustment'));
alter table public.fee_refunds drop constraint if exists fee_refunds_kind_check;
alter table public.fee_refunds add constraint fee_refunds_kind_check
  check (kind in ('listing_fee', 'success_fee', 'store', 'service', 'topup_fee', 'cashout_fee', 'billing'));
alter table public.payment_cards drop constraint if exists payment_cards_kind_check;
alter table public.payment_cards add constraint payment_cards_kind_check check (kind in ('listing_fee', 'store', 'service', 'billing'));
alter table public.card_blocks drop constraint if exists card_blocks_kind_check;
alter table public.card_blocks add constraint card_blocks_kind_check check (kind in ('topup', 'listing_fee', 'store', 'service', 'billing', 'other'));
alter table public.billing_charges drop constraint if exists billing_charges_kind_check;
alter table public.billing_charges add constraint billing_charges_kind_check
  check (kind in ('listing', 'upgrade', 'raised', 'success_fee', 'service', 'store', 'store_part', 'store_setup', 'credit'));
alter table public.ledger_journals drop constraint if exists ledger_journals_source_check;
alter table public.ledger_journals add constraint ledger_journals_source_check
  check (source in ('topup', 'withdrawal', 'listing_fee', 'service', 'store_payment', 'balance_entry', 'stripe', 'bank', 'billing_charge', 'billing_payment', 'fee_refund'));

-- ---------------------------------------------------------------------------------------------------------------------
-- What a member buys on its own
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.service_sales (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('check', 'report')),
  user_id uuid not null references public.profiles (id),
  lot_id bigint references public.lots (id) on delete set null,
  what text not null check (char_length(what) between 1 and 200),                -- what it's for, as it was: "2015 Mazda CX-5"
  amount numeric(10,2) not null check (amount > 0),
  gst numeric(10,2) not null check (gst >= 0 and gst <= amount),
  status text not null default 'started' check (status in ('started', 'paid', 'refunded')),
  payment text unique check (char_length(payment) <= 255),                      -- balance:<entry>, account:<charge>, Stripe's pi_…, or test_…
  started_at timestamptz not null default now(),
  paid_at timestamptz,
  refunded_at timestamptz,
  constraint service_sales_paid check ((status = 'started') = (payment is null) and (payment is null) = (paid_at is null))
);
comment on table public.service_sales is 'What a member buys on its own: another background check, or a vehicle history report (migration 159). Server only';
create index if not exists service_sales_user on public.service_sales (user_id, started_at desc);
create index if not exists service_sales_lot on public.service_sales (lot_id) where lot_id is not null;
create index if not exists service_sales_paid_at on public.service_sales (paid_at) where paid_at is not null;
create index if not exists service_sales_started on public.service_sales (started_at) where status = 'started';
alter table public.service_sales enable row level security;
revoke all on public.service_sales from anon, authenticated;
grant select, insert, update, delete on public.service_sales to service_role;

-- SERVICES in src/lib/services.ts
create or replace function public.service_name(p_kind text) returns text language sql immutable set search_path = public as $$
  select case p_kind when 'check' then 'Background check' when 'report' then 'Vehicle history report' end
$$;
create or replace function public.service_ref(p_id bigint) returns text language sql immutable set search_path = public as $$
  select 'VS-' || lpad(p_id::text, 5, '0')
$$;
-- What it costs now; nothing (so it isn't for sale) without a price: it's never free.
create or replace function public.service_price(p_kind text) returns numeric
language sql stable security definer set search_path = public as $$
  select nullif(greatest(round((value #>> array['services', p_kind])::numeric, 2), 0), 0) from settings where key = 'selling'
$$;
create or replace function public.service_doc(s public.service_sales) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', s.id, 'ref', service_ref(s.id), 'kind', s.kind, 'name', service_name(s.kind), 'what', s.what, 'lot', s.lot_id,
    'amount', s.amount, 'gst', s.gst, 'status', s.status, 'at', coalesce(s.paid_at, s.started_at),
    'how', case when s.payment like 'balance:%' then 'balance' when s.payment like 'account:%' then 'account' when s.payment is not null then 'card' end)
$$;
create or replace function public.my_service(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select service_doc(s) from service_sales s where s.id = p_id and (s.user_id = (select auth.uid()) or auth.role() = 'service_role')
$$;

-- One about to be bought, at today's price: nothing happens until it's paid for.
create or replace function public.service_start(p_user uuid, p_kind text, p_lot bigint, p_what text) returns public.service_sales
language plpgsql security definer set search_path = public as $$
declare s service_sales%rowtype; v_price numeric := service_price(p_kind);
begin
  if p_user is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = p_user and (suspended or deleted_at is not null)) then raise exception 'account_suspended'; end if;
  if v_price is null then raise exception 'service:that isn''t for sale right now. Try again later'; end if;
  insert into service_sales (kind, user_id, lot_id, what, amount, gst)
  values (p_kind, p_user, p_lot, left(trim(p_what), 200), v_price, round(v_price / 11, 2)) returning * into s;
  return s;
end $$;

-- Paid for: once, however many times we're told (the page coming back, and Stripe). A second payment for the same one is
-- 'service_twice', which the API gives straight back.
create or replace function public.service_paid(p_id bigint, p_payment text, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s service_sales%rowtype;
begin
  select * into s from service_sales where id = p_id for update;
  if not found then raise exception 'service_gone'; end if;
  if s.status <> 'started' then
    if s.payment is distinct from p_payment then raise exception 'service_twice'; end if;
    return service_doc(s);
  end if;
  if coalesce(p_payment, '') = '' or p_amount is distinct from s.amount then raise exception 'service_amount'; end if;
  update service_sales set status = 'paid', payment = p_payment, paid_at = now() where id = p_id returning * into s;
  perform service_deliver(s);
  select * into s from service_sales where id = p_id;
  return service_doc(s);
end $$;

-- From the balance (into debt within AutoPay's limit, as a listing's fee can be), and on a business's monthly account.
create or replace function public.pay_service_from_balance(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s service_sales%rowtype; v_bal numeric; v_room numeric; v_entry bigint;
begin
  select * into s from service_sales where id = p_id and user_id = v_uid for update;
  if v_uid is null or not found then raise exception 'service_gone'; end if;
  if s.status <> 'started' then raise exception 'service_twice'; end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || v_uid::text));
  v_bal := balance_of(v_uid);
  v_room := autopay_room(v_uid);
  if v_bal + v_room < s.amount then
    if v_room > 0 then raise exception 'autopay_over:%:%:%', trim_scale(s.amount), trim_scale(v_bal), trim_scale(v_room); end if;
    raise exception 'balance_short:%:%', s.amount, v_bal;
  end if;
  insert into balance_entries (user_id, kind, amount, lot_id, note)
  values (v_uid, 'service', -s.amount, s.lot_id, left(service_name(s.kind) || ': ' || s.what, 300)) returning id into v_entry;
  return service_paid(p_id, 'balance:' || v_entry, s.amount);
end $$;
create or replace function public.pay_service_on_account(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s service_sales%rowtype; v_charge bigint;
begin
  select * into s from service_sales where id = p_id and user_id = v_uid for update;
  if v_uid is null or not found then raise exception 'service_gone'; end if;
  if s.status <> 'started' then raise exception 'service_twice'; end if;
  v_charge := billing_charge(v_uid, 'service', s.amount, '4170', service_name(s.kind) || ': ' || s.what, p_lot => s.lot_id);
  return service_paid(p_id, 'account:' || v_charge, s.amount);
end $$;

-- Given back in full by itself, the way it was paid (what was bought couldn't be done). Null when there's nothing left of it.
create or replace function public.service_refund(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := fee_refund_of('service', p_id);
begin
  if v is null or (v->>'left')::numeric <= 0 then return null; end if;
  return fee_refund_core('service', p_id, null, p_why, null, null);
end $$;

-- In the books as it's paid (on a business's account it's posted as its charge).
create or replace function public.ledger_service(s public.service_sales) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_balance boolean := coalesce(s.payment, '') like 'balance:%';
begin
  if s.status = 'started' or coalesce(s.payment, '') like 'account:%' then return null; end if;
  return ledger_post('service', s.id::text, 'paid', s.paid_at, s.user_id, s.lot_id,
    service_name(s.kind) || ' ' || service_ref(s.id) || case when v_balance then ' (from the balance)' else ' (card)' end,
    jsonb_build_array(case when v_balance then ledger_line('2110', s.amount, s.user_id) else ledger_line('1110', s.amount) end,
      ledger_line('4170', -(s.amount - s.gst)), ledger_line('2200', -s.gst)));
end $$;
create or replace function public.ledger_on_service() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform ledger_service(new);
  return null;
end $$;
drop trigger if exists zz_ledger on public.service_sales;
create trigger zz_ledger after update of status on public.service_sales for each row when (old.status = 'started' and new.status = 'paid') execute function ledger_on_service();

-- What its tax invoice says (the buyer's own, or our team's). One on a business's account is on its monthly invoice.
create or replace function public.service_invoice_doc(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s service_sales%rowtype;
begin
  select * into s from service_sales where id = p_id;
  if not found or s.status = 'started' or not (s.user_id = (select auth.uid()) or is_admin()) then return null; end if;
  return service_doc(s) || jsonb_build_object('paid_at', s.paid_at, 'refunded_at', s.refunded_at,
    'account', case when s.payment like 'account:%' then substr(s.payment, 9)::bigint end,
    'card', (select jsonb_build_object('brand', c.brand, 'last4', c.last4) from payment_cards c where c.kind = 'service' and c.item = s.id),
    'who', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'company_name', p.company_name, 'abn', p.abn) from profiles p where p.id = s.user_id));
end $$;

-- Ones started and never paid for go after 30 days.
create or replace function public.services_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from service_sales where status = 'started' and started_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Whether each price covers what its checks cost us
-- ---------------------------------------------------------------------------------------------------------------------

-- BACKGROUND_LIMITS in src/lib/background.ts. shownDays: how long a check is shown, and kept for a free relist.
-- packageTimes: how many listings' checks a dealer package pays for in packageDays, for each listing it's for.
create or replace function public.background_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"freshDays": 14, "shownDays": 90, "packageTimes": 2, "packageDays": 30, "tries": 5, "saleSeconds": 8, "keepDays": 365, "noteMin": 5, "noteMax": 300}'::jsonb
$$;

-- What the checks a price pays for cost us before GST, from what our team has typed in (settings 'vehicle_costs':
-- { records, owing, report }); null when that isn't known, or the price pays for none. A listing's price pays for the
-- records twice (as it's listed, and as an offer's accepted) and money owing once, or twice where the package has it.
create or replace function public.vehicle_needs(p_product text) returns numeric
language sql stable security definer set search_path = public as $$
  select case
      when p_product ~ '^(auction|asking)\.basic$' then 2 * c.r + c.o
      when p_product ~ '^(auction|asking)\.(standard|premium)$' then 2 * c.r + 2 * c.o
      when p_product = 'extra.owing' then c.o
      when p_product = 'service.check' then c.r + c.o
      when p_product = 'service.report' then c.p
      when p_product = 'dealer.lite' then c.t * (2 * c.r + c.o)
      when p_product ~ '^dealer\.' then c.t * (2 * c.r + 2 * c.o) end
    from (select (value->>'records')::numeric as r, (value->>'owing')::numeric as o, (value->>'report')::numeric as p, (background_limits()->>'packageTimes')::int as t
            from settings where key = 'vehicle_costs') c
$$;

-- Every price that pays for checks (and the history report's), what they cost us and what's left of it before GST, with
-- each price being tested on some members, or about to be.
create or replace function public.vehicle_cover() returns table (product text, band int, name text, amount numeric, needs numeric, spare numeric, test text)
language sql stable security definer set search_path = public as $$
  with s as (select value as v from settings where key = 'selling'),
  p as (
    select c.code, case when c.banded then b.n end as band, c.name, c.sort,
           (s.v #>> array_replace(c.amount_path, '#', b.n::text))::numeric as amount, null::text as test
      from catalogue_products c cross join s cross join lateral generate_series(0, case when c.banded then 2 else 0 end) b(n)
     where c.code ~ '^(auction|asking|dealer)\.' or c.code in ('extra.owing', 'service.check', 'service.report')
    union all
    select c.code, case when c.banded then (x.v->>'band')::int end, c.name, c.sort, (x.v->>'amount')::numeric, t.name
      from price_tests t cross join lateral jsonb_array_elements(t.items) x(v) join catalogue_products c on c.code = x.v->>'product'
     where t.stopped_at is null and t.ends_on >= (now() at time zone 'Australia/Brisbane')::date
       and (c.code ~ '^(auction|asking)\.' or c.code = 'extra.owing')
  )
  select p.code, p.band, p.name, p.amount, vehicle_needs(p.code), round(p.amount / 1.1 - vehicle_needs(p.code), 2), p.test
    from p order by p.sort, p.band nulls first, p.test nulls first
$$;
-- Whether every price that pays for them covers them: 'checks' (every price but the report's) or 'report'.
create or replace function public.vehicle_covered(p_what text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(bool_and(coalesce(c.amount / 1.1 >= c.needs, false)), false) from vehicle_cover() c where (c.product = 'service.report') = (p_what = 'report')
$$;

-- A price can't be planned, or tested on some members, below what its checks cost us, while they're wanted.
create or replace function public.vehicle_price_ok(p_product text, p_amount numeric) returns void
language plpgsql stable security definer set search_path = public as $$
declare v_needs numeric := vehicle_needs(p_product);
begin
  if v_needs is null or p_amount is null or p_amount / 1.1 >= v_needs
     or not coalesce((select (value->>'on')::boolean from settings where key = case when p_product = 'service.report' then 'vehicle_reports' else 'background' end), true) then return; end if;
  raise exception 'price_cost:the checks it pays for cost us % with GST, so it can''t be less than that', billing_money(ceil(v_needs * 110) / 100);
end $$;
create or replace function public.catalogue_price_covers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.applied_at is null and new.cancelled_at is null then perform vehicle_price_ok(new.product, new.amount); end if;
  return new;
end $$;
drop trigger if exists aa_catalogue_prices_cover on public.catalogue_prices;
create trigger aa_catalogue_prices_cover before insert on public.catalogue_prices for each row execute function catalogue_price_covers();
create or replace function public.price_test_covers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform vehicle_price_ok(x->>'product', (x->>'amount')::numeric) from jsonb_array_elements(new.items) x;
  return new;
end $$;
drop trigger if exists aa_price_tests_cover on public.price_tests;
create trigger aa_price_tests_cover before insert on public.price_tests for each row execute function price_test_covers();

-- Whether the records can be read at all: the marketplace's, a supplier connected (the API says so each time its clock runs)
-- and not turned off by our team. What's been paid for is still asked for while this is so, whether or not a price has
-- stopped covering new ones.
create or replace function public.background_asks() returns boolean
language sql stable security definer set search_path = public as $$
  select platform_mode() and coalesce((select (value->>'ready')::boolean from health_marks where key = 'background'), false)
     and coalesce((select (value->>'on')::boolean from settings where key = 'background'), true)
$$;
-- Whether they're on: that, and every price that pays for them covering what they cost. 'owing' is whether money owing can be
-- read too.
create or replace function public.background_state() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', x.ready, 'owing', x.ready and coalesce((select (value->>'owing')::boolean from health_marks where key = 'background'), false))
    from (select case when background_asks() then vehicle_covered('checks') else false end as ready) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- What's been paid for
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.background_credits (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots (id) on delete cascade,
  seller_id uuid references public.profiles (id) on delete set null,
  why text not null check (why in ('price', 'package', 'given', 'bought')),
  fee_id bigint unique references public.listing_fees (id) on delete cascade,
  sale_id bigint unique references public.service_sales (id) on delete cascade,
  -- what it pays for: the vehicle and police records once, money owing once, and both again as an offer on it is accepted
  records boolean not null, owing boolean not null, at_sale boolean not null,
  made_at timestamptz not null default now(),
  constraint background_credits_paid check ((why = 'bought') = (sale_id is not null) and (why <> 'bought') = (fee_id is not null)),
  constraint background_credits_for check (records or owing or at_sale)
);
comment on table public.background_credits is 'What has been paid for of a listing''s background checks (migration 159): its price, its dealer package, a free promotion our team gave, or another check bought. Server only';
create index if not exists background_credits_lot on public.background_credits (lot_id, id);
create index if not exists background_credits_package on public.background_credits (seller_id, made_at) where why = 'package';
create index if not exists background_credits_bought on public.background_credits (id) where why = 'bought';
alter table public.background_credits enable row level security;
revoke all on public.background_credits from anon, authenticated;
grant select, insert, update, delete on public.background_credits to service_role;

alter table public.background_checks add column if not exists credit_id bigint references public.background_credits (id) on delete set null;
create index if not exists background_checks_credit on public.background_checks (credit_id) where credit_id is not null;
-- The rule, whatever asks: a check is paid for, is one we've read already, or is one a person on our team asked for.
create or replace function public.background_checks_paid() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.credit_id is null and new.copied_from is null and new.why <> 'staff' then raise exception 'background_unpaid'; end if;
  return new;
end $$;
drop trigger if exists aa_background_checks_paid on public.background_checks;
create trigger aa_background_checks_paid before insert on public.background_checks for each row execute function background_checks_paid();

-- How many more listings' checks a dealer package pays for: twice its number of listings in any 30 days.
create or replace function public.background_package_left(p_seller uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((dealer_package_of(p_seller)->>'limit')::int, 0) * (background_limits()->>'packageTimes')::int
       - (select count(*)::int from background_credits where seller_id = p_seller and why = 'package' and records
             and made_at > now() - make_interval(days => (background_limits()->>'packageDays')::int))
$$;
-- What a listing's fee pays for, as it's paid: by its seller, by their dealer package (up to twice its number of listings in
-- 30 days, so a listing put up and taken down over and over isn't read each time), or by our team giving it a promotion. Its
-- first row pays for the check as it's listed and the one as an offer's accepted; a later one only for money owing, when
-- that's what it adds. A free relist, a free renewal and a listing with nothing to pay pay for nothing. Never stops a payment.
create or replace function public.background_paid_for() returns trigger
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_state jsonb; v_why text; v_first boolean; v_owing boolean;
begin
  begin
    v_why := case when new.status <> 'paid' then null when new.kind = 'fee' and new.amount > 0 then 'price' when new.dealer is not null then 'package' when new.given_by is not null then 'given' end;
    if v_why is null then return null; end if;
    select * into l from lots where id = new.lot_id;
    v_state := background_state();
    if not (l.category = any (background_categories())) or not (v_state->>'on')::boolean then return null; end if;
    v_first := not exists (select 1 from listing_fees where lot_id = new.lot_id and id <> new.id);
    v_owing := (v_state->>'owing')::boolean and (coalesce(new.plan->>'package' in ('standard', 'premium'), false) or coalesce(new.plan->'extras' ? 'owing', false))
      and not exists (select 1 from background_credits where lot_id = new.lot_id and owing);
    if not v_first and not v_owing then return null; end if;
    if v_first and v_why = 'package' and background_package_left(new.seller_id) <= 0 then return null; end if;
    insert into background_credits (lot_id, seller_id, why, fee_id, records, owing, at_sale) values (new.lot_id, new.seller_id, v_why, new.id, v_first, v_owing, v_first);
  exception when others then
    raise warning 'background_paid_for %: %', new.id, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists zz_listing_fees_background on public.listing_fees;
create trigger zz_listing_fees_background after insert on public.listing_fees for each row execute function background_paid_for();

-- Whether what paid for it still stands: its listing's fee, or what was bought, hasn't been given back.
create or replace function public.background_credit_ok(c public.background_credits) returns boolean
language sql stable security definer set search_path = public as $$
  select case when c.sale_id is not null
    then exists (select 1 from service_sales s where s.id = c.sale_id and s.status = 'paid')
         and not exists (select 1 from fee_refunds r where r.kind = 'service' and r.fee_id = c.sale_id and r.status in ('pending', 'done'))
    else exists (select 1 from listing_fees f where f.id = c.fee_id and f.status = 'paid') end
$$;
-- What pays for one more look at a listing: its own, or what an earlier listing of it by the same seller never used (a
-- relist). 'records', 'owing' or 'sale' (both again, as an offer's accepted); the oldest first, null when nothing does. One
-- that came back with no answer hasn't been used.
create or replace function public.background_credit(p_lot bigint, p_part text) returns bigint
language sql stable security definer set search_path = public as $$
  with recursive chain as (
    select id, relisted_from, seller_id, 0 as n from lots where id = p_lot
    union all
    select l.id, l.relisted_from, l.seller_id, c.n + 1 from chain c join lots l on l.id = c.relisted_from and l.seller_id = c.seller_id where c.n < 30
  )
  select c.id from background_credits c join chain x on x.id = c.lot_id
   where case p_part when 'records' then c.records when 'owing' then c.owing when 'sale' then c.at_sale else false end
     and not exists (select 1 from background_checks k where k.credit_id = c.id
           and case p_part when 'sale' then k.why = 'sale' and (k.status = 'waiting' or k.records_at is not null or k.owing_at is not null)
                           when 'records' then k.why <> 'sale' and k.want_records and (k.status = 'waiting' or k.records_at is not null)
                           else k.why <> 'sale' and k.want_owing and (k.status = 'waiting' or k.owing_at is not null) end)
     and background_credit_ok(c)
   order by c.id limit 1
$$;

-- What a listing's price does about its check, for the plan picker: whether it pays for a new one, or the listing keeps the
-- last one read for it (and when). Null for a kind of listing that has none, or while they're off.
create or replace function public.background_plan(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_state jsonb := background_state(); v_at timestamptz; v_new boolean;
begin
  select * into l from lots where id = p_lot;
  if not found or not (auth.role() is null or auth.role() = 'service_role' or l.seller_id = (select auth.uid()) or is_admin()) then return null; end if;
  if not (v_state->>'on')::boolean or not (l.category = any (background_categories())) then return null; end if;
  -- one that's listed already (being promoted): its check isn't what's being chosen
  if l.status not in ('draft', 'cancelled') then return jsonb_build_object('owing', (v_state->>'owing')::boolean, 'pays', null, 'at', null); end if;
  -- nothing recorded for it yet: what it's about to pay (or its package) pays for one
  v_new := background_credit(p_lot, 'records') is not null
    or (not exists (select 1 from listing_fees where lot_id = p_lot and status = 'paid') and (dealer_cover(p_lot) is null or background_package_left(l.seller_id) > 0));
  select max(records_at) into v_at from background_checks where key = background_key(background_identity(l)) and seller_id = l.seller_id and status = 'done'
     and matched is not false and records_at > now() - make_interval(days => (background_limits()->>'shownDays')::int);
  return jsonb_build_object('owing', (v_state->>'owing')::boolean, 'pays', v_new, 'at', case when not v_new then v_at end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- What buyers and sellers see
-- ---------------------------------------------------------------------------------------------------------------------

-- What buyers see on a listing (Background in src/lib/background.ts): null while there's nothing to say. A check is shown
-- for 90 days (one that says it's stolen for as long as it's listed); 'recheck' is whether another's been paid for, to read
-- it again as an offer's accepted.
create or replace function public.lot_background(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; b jsonb; v_open boolean;
begin
  select * into l from lots where id = p_lot;
  if not found or l.status in ('draft', 'cancelled') or not (l.category = any (background_categories())) then return null; end if;
  v_open := l.status in ('live', 'scheduled');
  if background_identity(l) is null then
    if not v_open or not (background_state()->>'on')::boolean then return null; end if;
    return jsonb_build_object('state', 'none', 'need', case when l.registration = 'registered' then 'plate' else 'vin' end);
  end if;
  b := background_result(p_lot);
  if b->>'at' is null then
    return case when (b->>'waiting')::boolean then '{"state": "waiting"}'::jsonb when (b->>'failed')::boolean then '{"state": "failed"}'::jsonb
                when v_open and (background_state()->>'on')::boolean then '{"state": "none", "need": "check"}'::jsonb end;
  end if;
  if not coalesce((b->>'matched')::boolean, true) then return '{"state": "unmatched"}'::jsonb; end if;
  if v_open and not coalesce((b->>'stolen')::boolean, false) and (b->>'at')::timestamptz < now() - make_interval(days => (background_limits()->>'shownDays')::int) then
    return case when (b->>'waiting_records')::boolean then '{"state": "waiting"}'::jsonb else jsonb_build_object('state', 'old', 'at', b->'at') end;
  end if;
  return jsonb_build_object('state', 'done', 'at', b->'at', 'owing_at', b->'owing_at', 'vin_end', right(b->>'vin', 6),
    'stolen', b->'stolen', 'written_off', b->'written_off', 'written_state', b->'written_state', 'written_on', b->'written_on',
    'registered', b->'registered', 'rego_state', b->'rego_state', 'rego_until', b->'rego_until',
    'owing', b->'owing', 'owing_waiting', b->'waiting_owing',
    'recheck', l.status = 'live' and (background_state()->>'on')::boolean and background_credit(p_lot, 'sale') is not null);
end $$;

-- What its seller sees besides (SellerBackground): what the records say it is, who's owed, and what another check costs.
create or replace function public.seller_background(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v jsonb; b jsonb; v_open boolean; v_band int; v_price numeric;
begin
  select * into l from lots where id = p_lot;
  if not found or not (auth.role() is null or auth.role() = 'service_role' or l.seller_id = (select auth.uid()) or is_admin()) then return null; end if;
  v := lot_background(p_lot);
  if v is null then return null; end if;
  b := background_result(p_lot);
  v_open := l.status in ('live', 'scheduled') and (background_state()->>'on')::boolean;
  if v->>'state' = 'done' and b->>'owing' is null and l.status in ('live', 'scheduled') and not background_owing(l) and background_offered(l.category) then
    v_band := listing_lot_band(p_lot);
    v_price := listing_price_lot(p_lot, '{"package": "basic", "extras": ["owing"]}'::jsonb, v_band) - listing_price_lot(p_lot, '{"package": "basic"}'::jsonb, v_band);
  end if;
  return v || jsonb_build_object('plate', background_identity(l)->>'plate', 'plate_state', background_identity(l)->>'state', 'vin', background_identity(l)->>'vin',
    'is', case when v->>'state' = 'unmatched' then b->>'is' end, 'holders', case when (b->>'owing')::boolean then b->'holders' end,
    'says_registered', l.registration = 'registered', 'can_edit', l.status in ('draft', 'scheduled') or (l.status = 'live' and l.bid_count = 0),
    'owing_price', nullif(v_price, 0), 'checking', coalesce((b->>'waiting')::boolean, false), 'open', v_open,
    -- another check: the records and money owing, read now (nothing to buy until it says what to look up)
    'check_price', case when v_open and background_identity(l) is not null then service_price('check') end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Asking
-- ---------------------------------------------------------------------------------------------------------------------

-- What a listing needs that it hasn't got, or isn't being asked about already: its records, and money owing when it has that
-- check. Something that's been paid for asks (background_credit()), unless the same seller's listing of the same one had an
-- answer in the last 14 days; with nothing to pay for a new one, an answer up to 90 days old is kept, with its day. Says
-- how many were added.
create or replace function public.background_queue(p_lot bigint, p_why text) returns int
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; j jsonb; k text; v_state jsonb := background_state(); v_records boolean; v_owing boolean; v_rc bigint; v_oc bigint; c background_checks%rowtype; v_id bigint; n int := 0;
  v_fresh interval := make_interval(days => (background_limits()->>'freshDays')::int); v_shown interval := make_interval(days => (background_limits()->>'shownDays')::int);
begin
  select * into l from lots where id = p_lot;
  if not found or l.status not in ('live', 'scheduled') or not (v_state->>'on')::boolean then return 0; end if;
  j := background_identity(l);
  k := background_key(j);
  perform pg_advisory_xact_lock(hashtext('background:' || p_lot));
  -- what it doesn't say any more isn't asked about (so it hasn't been used)
  update background_checks set status = 'skipped', lease_until = null where lot_id = p_lot and status = 'waiting' and why <> 'sale' and key is distinct from k;
  if k is null then return 0; end if;
  v_records := not exists (select 1 from background_checks where lot_id = p_lot and key = k
    and (records_at is not null or (status = 'waiting' and want_records) or (status = 'failed' and want_records and queued_at > now() - interval '1 day')));
  v_owing := background_owing(l) and (v_state->>'owing')::boolean and not exists (select 1 from background_checks where lot_id = p_lot and key = k
    and (owing_at is not null or (status = 'waiting' and want_owing) or (status = 'failed' and want_owing and queued_at > now() - interval '1 day')));
  if v_records then
    -- what an earlier plate or VIN's records said isn't this one's
    update lots set write_off_status = 'unknown' where id = p_lot and write_off_status <> 'unknown';
    v_rc := background_credit(p_lot, 'records');
    select * into c from background_checks where key = k and seller_id = l.seller_id and lot_id <> p_lot and status = 'done'
       and records_at > now() - case when v_rc is null then v_shown else v_fresh end and matched is not false order by records_at desc, id desc limit 1;
    if found then
      insert into background_checks (lot_id, seller_id, why, copied_from, key, plate, plate_state, vin, want_records, want_owing, status, done_at, supplier, reference,
        records_at, matched, found_is, found_vin, stolen, written_off, written_state, written_on, registered, rego_state, rego_until)
      values (p_lot, l.seller_id, p_why, c.id, k, c.plate, c.plate_state, c.vin, true, false, 'done', now(), c.supplier, c.reference,
        c.records_at, c.matched, c.found_is, c.found_vin, c.stolen, c.written_off, c.written_state, c.written_on, c.registered, c.rego_state, c.rego_until)
      returning id into v_id;
      perform background_settle(v_id, null);
      v_rc := null; n := n + 1;
    end if;
  end if;
  if v_owing then
    v_oc := background_credit(p_lot, 'owing');
    select * into c from background_checks where key = k and seller_id = l.seller_id and lot_id <> p_lot and status = 'done'
       and owing_at > now() - case when v_oc is null then v_shown else v_fresh end order by owing_at desc, id desc limit 1;
    if found then
      insert into background_checks (lot_id, seller_id, why, copied_from, key, plate, plate_state, vin, want_records, want_owing, status, done_at, supplier, reference,
        owing_at, owing, holders)
      values (p_lot, l.seller_id, p_why, c.id, k, c.plate, c.plate_state, c.vin, false, true, 'done', now(), c.supplier, c.reference, c.owing_at, c.owing, c.holders)
      returning id into v_id;
      perform background_settle(v_id, null);
      v_oc := null; n := n + 1;
    end if;
  end if;
  if v_rc is not null then
    insert into background_checks (lot_id, seller_id, why, key, plate, plate_state, vin, want_records, want_owing, credit_id)
    values (p_lot, l.seller_id, p_why, k, j->>'plate', j->>'state', j->>'vin', true, coalesce(v_oc = v_rc, false), v_rc);
    n := n + 1;
  end if;
  if v_oc is not null and v_oc is distinct from v_rc then
    insert into background_checks (lot_id, seller_id, why, key, plate, plate_state, vin, want_records, want_owing, credit_id)
    values (p_lot, l.seller_id, p_why, k, j->>'plate', j->>'state', j->>'vin', false, true, v_oc);
    n := n + 1;
  end if;
  return n;
end $$;

-- One more ask for a listing as it is now, whatever it has already: what its seller bought, our team, or an offer being
-- accepted. Null when there's nothing to ask, or one's waiting already; an offer's own is always asked.
drop function if exists public.background_ask(bigint, text, uuid, boolean, boolean, bigint);
create or replace function public.background_ask(p_lot bigint, p_why text, p_by uuid, p_records boolean, p_owing boolean, p_offer bigint default null, p_credit bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; j jsonb; k text; v_id bigint; v_state jsonb := background_state();
begin
  select * into l from lots where id = p_lot;
  j := background_identity(l);
  k := background_key(j);
  if k is null or not (v_state->>'on')::boolean then return null; end if;
  perform pg_advisory_xact_lock(hashtext('background:' || p_lot));
  if p_why <> 'sale' and exists (select 1 from background_checks where lot_id = p_lot and key = k and status = 'waiting') then return null; end if;
  insert into background_checks (lot_id, seller_id, why, asked_by, offer_id, key, plate, plate_state, vin, want_records, want_owing, credit_id)
  values (p_lot, l.seller_id, p_why, p_by, p_offer, k, j->>'plate', j->>'state', j->>'vin', p_records or not (v_state->>'owing')::boolean, p_owing and (v_state->>'owing')::boolean, p_credit)
  returning id into v_id;
  return v_id;
end $$;

-- Its seller buys another check: what's looked up is what the listing says now. Paid for by service_paid().
drop function if exists public.background_again(bigint);
create or replace function public.background_buy(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.seller_id is distinct from v_uid then raise exception 'background:we couldn''t find that listing in your account'; end if;
  if not (l.category = any (background_categories())) then raise exception 'background:that kind of listing doesn''t have a background check'; end if;
  if l.status not in ('live', 'scheduled') then raise exception 'background:it isn''t listed now, so there''s nothing to check'; end if;
  if not (background_state()->>'on')::boolean then raise exception 'background:background checks aren''t available right now. Try again later'; end if;
  if background_identity(l) is null then raise exception 'background:add its number plate or VIN first'; end if;
  if (background_result(p_lot)->>'waiting')::boolean then raise exception 'background:it''s being checked now. Have another look in a few minutes'; end if;
  return service_doc(service_start(v_uid, 'check', p_lot, l.title));
end $$;
-- Bought: read as soon as the API can. A listing that ended, or can't be looked up, while its seller was paying: given back.
create or replace function public.background_bought(p_sale bigint) returns void
language plpgsql security definer set search_path = public as $$
declare s service_sales%rowtype; l lots%rowtype; v_credit bigint;
begin
  select * into s from service_sales where id = p_sale;
  select * into l from lots where id = s.lot_id;
  insert into background_credits (lot_id, seller_id, why, sale_id, records, owing, at_sale) values (s.lot_id, s.user_id, 'bought', s.id, true, true, false) returning id into v_credit;
  if l.status not in ('live', 'scheduled') or background_identity(l) is null or not (background_state()->>'on')::boolean then
    perform service_refund(s.id, 'It couldn''t be checked, because it isn''t listed any more');
    return;
  end if;
  perform background_ask(l.id, 'again', s.user_id, true, true, null, v_credit);
end $$;
create or replace function public.service_deliver(s public.service_sales) returns void
language plpgsql security definer set search_path = public as $$
begin
  if s.kind = 'check' then perform background_bought(s.id); end if;
end $$;

-- Listings with something paid for and nobody asked yet (given a plate while they were off, say, or one the records couldn't
-- be read for yesterday), a few at a time; and another check that was bought and never read: asked now, or given back once
-- its listing has ended, or when the records haven't been there to read for a day.
create or replace function public.background_sweep(p_limit int default 20) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_state jsonb := background_state(); v_asks boolean := background_asks(); l lots%rowtype;
begin
  for r in
    select c.* from background_credits c
     where c.why = 'bought' and c.made_at < now() - interval '5 minutes' and background_credit_ok(c)
       and not exists (select 1 from background_checks k where k.credit_id = c.id and (k.records_at is not null or k.owing_at is not null
                         or (k.status = 'waiting' and (v_asks or c.made_at > now() - interval '1 day'))))
     order by c.id limit greatest(1, least(coalesce(p_limit, 20), 200))
  loop
    select * into l from lots where id = r.lot_id;
    if l.status not in ('live', 'scheduled') then
      perform service_refund(r.sale_id, 'It couldn''t be checked, because it isn''t listed any more');
    elsif not v_asks and r.made_at < now() - interval '1 day' then
      update background_checks set status = 'skipped', lease_until = null where credit_id = r.id and status = 'waiting';
      perform service_refund(r.sale_id, 'The national records couldn''t be read');
    elsif (v_state->>'on')::boolean and background_ask(l.id, 'again', r.seller_id, true, true, null, r.id) is not null then
      n := n + 1;
    end if;
  end loop;
  if not (v_state->>'on')::boolean then return n; end if;
  for r in
    select x.id from (select l2.id, l2.published_at, background_key(background_identity(l2)) as k, background_owing(l2) and (v_state->>'owing')::boolean as owing
                        from lots l2 where l2.status in ('live', 'scheduled') and l2.category = any (background_categories())) x
     where x.k is not null
       and ((not exists (select 1 from background_checks c where c.lot_id = x.id and c.key = x.k and (c.records_at is not null or (c.want_records
                          and (c.status = 'waiting' or (c.status = 'failed' and c.queued_at > now() - interval '1 day')))))
             and background_credit(x.id, 'records') is not null)
            or (x.owing and not exists (select 1 from background_checks c where c.lot_id = x.id and c.key = x.k and (c.owing_at is not null or (c.want_owing
                          and (c.status = 'waiting' or (c.status = 'failed' and c.queued_at > now() - interval '1 day')))))
                and background_credit(x.id, 'owing') is not null))
     order by x.published_at nulls last, x.id
     limit greatest(1, least(coalesce(p_limit, 20), 200))
  loop
    n := n + background_queue(r.id, 'listed');
  end loop;
  return n;
end $$;

-- An offer about to be accepted (its seller, or its buyer taking the counter-offer): what the API asks first, or null when
-- there's nothing to ask (the accept itself says so if it can't go ahead). The one its price paid for: once it's been used,
-- what its listing shows is what a sale goes ahead on.
create or replace function public.background_sale_start(p_user uuid, p_lot bigint, p_offer bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x price_offers%rowtype; l lots%rowtype; v_id bigint; c background_checks%rowtype; v_credit bigint;
begin
  if p_user is null or not (background_state()->>'on')::boolean then return null; end if;
  if p_offer is not null then
    select * into x from price_offers where id = p_offer and seller_id = p_user;
    if x.id is null or price_offer_status(x) <> 'open' then return null; end if;
  else
    select * into x from price_offers where lot_id = p_lot and buyer_id = p_user order by n desc limit 1;
    if x.id is null or price_offer_status(x) <> 'countered' then return null; end if;
  end if;
  select * into l from lots where id = x.lot_id;
  if l.status <> 'live' or l.ends_at <= now() or background_identity(l) is null then return null; end if;
  perform pg_advisory_xact_lock(hashtext('background:' || l.id));
  v_credit := background_credit(l.id, 'sale');
  if v_credit is null then return null; end if;
  v_id := background_ask(l.id, 'sale', p_user, true, true, x.id, v_credit);
  if v_id is null then return null; end if;
  update background_checks set tries = 1, lease_until = now() + interval '1 minute' where id = v_id returning * into c;
  return background_ask_doc(c);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Our team, the clock and Site health
-- ---------------------------------------------------------------------------------------------------------------------

-- What's being said about why nothing's asked: no supplier, turned off by our team, what they cost us not typed in, or a
-- price that doesn't cover it (the first few of them).
create or replace function public.background_why_off() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when not platform_mode() or not coalesce((m.value->>'ready')::boolean, false) then '{"why": "supplier"}'::jsonb
    when not coalesce((select (value->>'on')::boolean from settings where key = 'background'), true) then '{"why": "team"}'::jsonb
    when vehicle_needs('service.check') is null then '{"why": "costs"}'::jsonb
    when not vehicle_covered('checks') then jsonb_build_object('why', 'price', 'prices', (select jsonb_agg(x.name order by x.n) from (
      select c.name || case when c.test is not null then ' (being tested)' else '' end as name, row_number() over () as n from (
        select distinct on (v.product, v.test) v.name, v.test from vehicle_cover() v where v.product <> 'service.report' and v.amount / 1.1 < v.needs) c limit 5) x)) end
    from (select 1) one left join health_marks m on m.key = 'background'
$$;
create or replace function public.background_mark(p_ready boolean, p_owing boolean, p_supplier text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  v := jsonb_build_object('ready', coalesce(p_ready, false), 'owing', coalesce(p_owing, false), 'supplier', p_supplier,
    'off', not coalesce((select (value->>'on')::boolean from settings where key = 'background'), true),
    'waiting', (select count(*) from background_checks where status = 'waiting'),
    'oldest', coalesce((select floor(extract(epoch from now() - min(queued_at)))::bigint from background_checks where status = 'waiting'), 0),
    'done', (select count(*) from background_checks where done_at > now() - interval '24 hours' and copied_from is null),
    'failed', (select count(*) from background_checks where status = 'failed' and queued_at > now() - interval '24 hours'),
    'problem', (select problem from background_checks where problem is not null and queued_at > now() - interval '24 hours' order by id desc limit 1));
  insert into health_marks (key, at, value) values ('background', now(), v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  -- read once the mark's in: whether they can be on at all, and the first few prices that don't cover them
  v := v || jsonb_build_object('why_off', background_why_off());
  update health_marks set value = v where key = 'background';
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The newest functions, each with only what this changes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.background_take(p_limit int default 5) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c background_checks%rowtype; l lots%rowtype; v_out jsonb := '[]'::jsonb;
begin
  -- (what's been paid for, even once a price has stopped covering new ones)
  if not background_asks() then return v_out; end if;
  for c in select * from background_checks where status = 'waiting' and next_at <= now() and (lease_until is null or lease_until < now())
            order by next_at, id limit greatest(1, least(coalesce(p_limit, 5), 50)) for update skip locked
  loop
    select * into l from lots where id = c.lot_id;
    if c.why <> 'sale' and (l.status not in ('live', 'scheduled') or c.key is distinct from background_key(background_identity(l))) then
      update background_checks set status = 'skipped', lease_until = null where id = c.id;
      continue;
    end if;
    update background_checks set tries = tries + 1, lease_until = now() + interval '3 minutes' where id = c.id;
    v_out := v_out || jsonb_build_array(background_ask_doc(c));
  end loop;
  return v_out;
end $$;

create or replace function public.background_record(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c background_checks%rowtype; l lots%rowtype; v_before jsonb; b jsonb; r jsonb; o jsonb; v_status text; v_news text[] := '{}'; v_why text;
  v_said text; v_inv record; v_lim jsonb := background_limits();
begin
  -- the listing first, as everything else locks it
  select * into l from lots where id = (select lot_id from background_checks where id = p_id) for update;
  select * into c from background_checks where id = p_id for update;
  if c.id is null or c.status <> 'waiting' then return null; end if;
  v_before := background_result(l.id);
  r := case when jsonb_typeof(p->'records') = 'object' then p->'records' end;
  o := case when jsonb_typeof(p->'owing') = 'object' then p->'owing' end;
  if r is not null then
    update background_checks set records_at = now(), matched = coalesce((r->>'matched')::boolean, false), found_is = nullif(left(trim(r->>'is'), 120), ''),
        found_vin = nullif(left(upper(regexp_replace(coalesce(r->>'vin', ''), '[^A-Za-z0-9]', '', 'g')), 20), ''),
        stolen = (r->>'stolen')::boolean,
        written_off = case when r->>'written_off' in ('none', 'repairable', 'statutory', 'inspected', 'other') then r->>'written_off' end,
        written_state = case when upper(r->>'written_state') = any (array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT']) then upper(r->>'written_state') end,
        written_on = (r->>'written_on')::date,
        registered = case when r->>'registered' in ('registered', 'unregistered', 'suspended') then r->>'registered' end,
        rego_state = case when upper(r->>'rego_state') = any (array['QLD', 'NSW', 'VIC', 'WA', 'SA', 'TAS', 'ACT', 'NT']) then upper(r->>'rego_state') end,
        rego_until = (r->>'rego_until')::date
     where id = p_id;
  end if;
  if o is not null then
    update background_checks set owing_at = now(), owing = coalesce((o->>'any')::boolean, false),
        holders = coalesce((select array_agg(h order by n) from (select left(trim(e), 120) as h, min(i) as n from jsonb_array_elements_text(
          case when jsonb_typeof(o->'holders') = 'array' then o->'holders' else '[]'::jsonb end) with ordinality t(e, i) where trim(e) <> '' group by 1 order by 2 limit 10) y), '{}')
     where id = p_id;
  end if;
  select * into c from background_checks where id = p_id;
  v_status := case when (not c.want_records or c.records_at is not null) and (not c.want_owing or c.owing_at is not null) then 'done'
                   when c.tries >= (v_lim->>'tries')::int then 'failed' else 'waiting' end;
  update background_checks set status = v_status, supplier = coalesce(nullif(left(p->>'supplier', 60), ''), supplier), reference = coalesce(nullif(left(p->>'reference', 120), ''), reference),
      problem = case when v_status = 'done' then null else coalesce(nullif(left(p->>'problem', 300), ''), 'No answer') end,
      done_at = case when v_status = 'done' then now() end, lease_until = null,
      -- a minute, 5, 20, then an hour later
      next_at = case when v_status = 'waiting' then now() + make_interval(mins => (array[1, 5, 20, 60, 60])[least(greatest(c.tries, 1), 5)]) else next_at end
   where id = p_id;
  -- another check its seller bought, and the records couldn't be read: given back
  if v_status = 'failed' then
    perform service_refund(x.sale_id, 'The national records couldn''t be read') from background_credits x where x.id = c.credit_id and x.why = 'bought';
  end if;
  if r is null and o is null then return jsonb_build_object('status', v_status, 'news', '[]'::jsonb); end if;
  b := background_result(l.id);
  if c.why = 'sale' then v_news := background_news(v_before, b); end if;
  if cardinality(v_news) > 0 and l.status = 'live' then
    -- the sale doesn't go ahead: background_settle() closes the offer
    v_why := case when 'stolen' = any (v_news) then 'stolen' else 'check' end;
    perform queue_notice(l.seller_id, 'seller', 'The sale of your ' || l.title || ' didn''t go ahead',
      'We checked it again as the offer was accepted, and ' || background_against(b) || '. Buyers can see that on your listing now. '
        || case when v_why = 'stolen' then 'If it''s been found, or the record''s wrong, ask the police to update it, then check it again.'
                else 'Put it right if it''s wrong, or tell buyers about it, and they can offer again.' end,
      '/sell/dashboard?tab=active', 'background-sale:' || c.id);
  end if;
  perform background_settle(p_id, v_before);
  if (b->>'stolen')::boolean and not coalesce((v_before->>'stolen')::boolean, false) then
    perform queue_staff_email(l.id, 'Recorded as stolen: ' || l.title, 'The national records say it''s stolen' || case when coalesce((b->>'matched')::boolean, true) then '. Nobody can bid on it or buy it while they do.'
      else ', but they''re for something else (' || coalesce(b->>'is', 'not known') || '), so check its number plate or VIN.' end, '/admin/listings/' || l.id, 'background-stolen:' || c.id);
  end if;
  -- sold while the records were slow: told before it's paid for
  if cardinality(v_news) > 0 and l.status <> 'live' then
    select i.id, i.buyer_id, i.status into v_inv from price_offers y join invoices i on i.id = y.invoice_id where y.id = c.offer_id and i.status <> 'cancelled';
    if v_inv.id is not null then
      v_said := 'We checked it again as it sold, and the records took a while. They say ' || background_against(b) || '.';
      perform queue_notice(v_inv.buyer_id, 'account', 'Read this before you pay for the ' || l.title,
        v_said || case when 'stolen' = any (v_news) then ' Don''t pay for it.' else ' Sort it out with the seller before you pay.' end || ' Its background check is on your purchase.',
        '/account/invoices/' || v_inv.id, 'background-sold:' || c.id);
      perform queue_notice(l.seller_id, 'seller', 'Your buyer has been told about the ' || l.title, v_said || ' They can see it on their purchase, so talk to them about it.',
        '/sell/dashboard?tab=sold', 'background-sold-seller:' || c.id);
    end if;
  end if;
  return jsonb_build_object('status', v_status, 'news', to_jsonb(v_news), 'why', v_why);
end $$;

create or replace function public.admin_background(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not exists (select 1 from lots l where l.id = p_lot and l.category = any (background_categories())) then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'why', c.why, 'status', c.status, 'at', coalesce(c.done_at, c.queued_at), 'plate', c.plate, 'plate_state', c.plate_state, 'vin', coalesce(c.found_vin, c.vin),
      'records_at', c.records_at, 'matched', c.matched, 'is', c.found_is, 'stolen', c.stolen, 'written_off', c.written_off, 'registered', c.registered,
      'owing_at', c.owing_at, 'owing', c.owing, 'holders', to_jsonb(c.holders), 'supplier', c.supplier, 'reference', c.reference, 'problem', c.problem, 'tries', c.tries, 'copied', c.copied_from is not null,
      'paid', (select jsonb_build_object('why', x.why, 'lot', x.lot_id, 'ref', case when x.sale_id is not null then service_ref(x.sale_id) else 'LF-' || lpad(x.fee_id::text, 5, '0') end) from background_credits x where x.id = c.credit_id),
      'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = c.asked_by),
      'dealt', case when c.dealt_at is not null then jsonb_build_object('at', c.dealt_at, 'note', c.dealt_note,
        'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = c.dealt_by)) end) order by c.id desc), '[]'::jsonb) into v
    from (select * from background_checks where lot_id = p_lot order by id desc limit 12) c;
  return jsonb_build_object('now', seller_background(p_lot), 'checks', v, 'state', background_state());
end $$;

create or replace function public.background_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int; v_before timestamptz := now() - make_interval(days => (background_limits()->>'keepDays')::int);
begin
  delete from background_checks c using lots l
   where l.id = c.lot_id and l.status not in ('live', 'scheduled', 'draft')
     and greatest(coalesce(l.ends_at, l.updated_at), c.queued_at) < v_before;
  get diagnostics n = row_count;
  -- and what paid for it, so nothing that's been used looks as if it hasn't
  delete from background_credits c using lots l
   where l.id = c.lot_id and l.status not in ('live', 'scheduled', 'draft') and greatest(coalesce(l.ends_at, l.updated_at), c.made_at) < v_before;
  return n;
end $$;

create or replace function public.fee_refund_of(p_kind text, p_fee bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f listing_fees%rowtype; e balance_entries%rowtype; s store_payments%rowtype; t balance_topups%rowtype;
  w balance_withdrawals%rowtype; c billing_charges%rowtype; sv service_sales%rowtype; v_kind text := p_kind; v_id bigint := p_fee;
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
  elsif v_kind = 'service' then
    select * into sv from service_sales where id = v_id;
    if not found or sv.status = 'started' then return null; end if;
    if sv.payment like 'account:%' then
      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(sv.payment, 9), '[^0-9]', '', 'g'), '')::bigint;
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
  elsif v_kind = 'service' then
    v_user := sv.user_id; v_amount := sv.amount; v_gst := sv.gst; v_lot := sv.lot_id; v_at := sv.paid_at; v_ref := service_ref(sv.id);
    v_how := case when sv.payment like 'balance:%' then 'balance' else 'card' end;
    v_intent := case when v_how = 'card' then sv.payment end;
    v_what := service_name(sv.kind) || ': ' || sv.what;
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
                          when 'success_fee' then 'Success fee' when 'service' then 'Vehicle check or report' when 'store' then 'Store month' when 'store_part' then 'Store, the rest of a month'
                          else 'Store setup' end
              || coalesce(case when c.lot_id is not null then ': #' || c.lot_id || ' ' else ': ' end || c.note, '');
    select coalesce(-sum(x.amount), 0), coalesce(-sum(x.gst), 0) into v_done, v_done_gst from billing_charges x where x.credits = c.id;
  else
    return null;
  end if;
  if v_kind in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee') then
    select coalesce(sum(r.amount), 0), coalesce(sum(r.gst), 0) into v_done, v_done_gst
      from fee_refunds r where r.kind = v_kind and r.fee_id = v_id and r.status in ('pending', 'done');
    if v_old then v_done := v_amount; v_done_gst := v_gst; end if;
  end if;
  return jsonb_build_object('kind', v_kind, 'fee', v_id, 'user', v_user, 'amount', v_amount, 'gst', v_gst,
    'refunded', v_done, 'refunded_gst', v_done_gst, 'left', greatest(v_amount - v_done, 0), 'how', v_how, 'intent', v_intent,
    'lot', v_lot, 'store', v_store, 'sale', v_sale, 'what', left(v_what, 300), 'at', v_at, 'ref', v_ref,
    -- an adjustment note of its own: a fee with a tax invoice of its own (a monthly invoice's credits are on it; the
    -- rest are on the monthly GST receipt)
    'note', v_kind in ('listing_fee', 'store', 'service'),
    'pending', exists (select 1 from fee_refunds r where r.kind = v_kind and r.fee_id = v_id and r.status = 'pending'));
end $$;

create or replace function public.fee_refund_after(p_id bigint, p_tell boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare r fee_refunds%rowtype; v jsonb; f listing_fees%rowtype; l lots%rowtype; v_card text;
begin
  select * into r from fee_refunds where id = p_id;
  if not found or r.status <> 'done' then return; end if;
  v := fee_refund_of(r.kind, r.fee_id);
  -- the listing fee behind it, given back in full
  if (v->>'left')::numeric <= 0 then
    -- or what was bought on its own (migration 159)
    update service_sales set status = 'refunded', refunded_at = now()
     where status = 'paid' and ((r.kind = 'service' and id = r.fee_id) or (r.kind = 'billing' and payment = 'account:' || r.fee_id));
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
    || case when r.kind in ('listing_fee', 'store', 'service') and r.to_where <> 'account' then ' Your adjustment note AN-' || lpad(r.id::text, 5, '0') || ' is on your Balance page.' else '' end,
    case when r.to_where = 'account' then '/account/invoicing' else '/account/balance#refunds' end, 'fee-refund:' || r.id);
end $$;

create or replace function public.fee_refund_doc(r public.fee_refunds) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'fee', r.fee_id, 'what', r.what, 'ref', r.ref, 'amount', r.amount, 'gst', r.gst,
    'to', r.to_where, 'why', r.why, 'status', r.status, 'at', coalesce(r.done_at, r.created_at), 'lot', r.lot_id,
    -- where it's written down: an adjustment note of its own, the month's GST receipt, or the monthly invoice
    'note', case when r.kind in ('listing_fee', 'store', 'service') and r.to_where <> 'account' and r.status = 'done' then 'AN-' || lpad(r.id::text, 5, '0') end,
    'receipt', case when r.kind in ('success_fee', 'topup_fee', 'cashout_fee') and r.status = 'done' then to_char(brisbane_month(r.done_at), 'YYYY-MM') end,
    'invoice', (select billing_number(c.invoice_id) from billing_charges c where c.id = r.billing_charge and c.invoice_id is not null))
$$;

create or replace function public.fee_refund_note(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r fee_refunds%rowtype; v_before numeric; v_card jsonb;
begin
  select * into r from fee_refunds where id = p_id;
  if not found or r.status <> 'done' or r.kind not in ('listing_fee', 'store', 'service') or r.to_where = 'account' then return null; end if;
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

create or replace function public.ledger_fee_refund(r public.fee_refunds) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_acct text;
begin
  if r.status <> 'done' or r.kind not in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee') then return null; end if;
  v_acct := case r.kind when 'listing_fee' then '4110' when 'topup_fee' then '4140' when 'cashout_fee' then '4150' when 'service' then '4170'
            else case when coalesce((select plan = any (dealer_tiers()) from store_payments where id = r.fee_id), false) then '4160' else '4120' end end;
  return ledger_post('fee_refund', r.id::text, 'refunded', r.done_at, r.user_id, r.lot_id,
    left('Refunded ' || case r.kind when 'listing_fee' then 'a listing fee' when 'store' then 'a store payment' when 'service' then 'a vehicle check or report' when 'topup_fee' then 'a top-up fee' else 'a withdrawal fee' end
      || case when r.to_where = 'card' then ' to the card' else ' to the balance' end || coalesce(', listing ' || r.lot_id, '')
      || case when r.kind in ('listing_fee', 'store', 'service') then ' (AN-' || lpad(r.id::text, 5, '0') || ')' else '' end, 300),
    jsonb_build_array(ledger_line(v_acct, r.amount - r.gst), ledger_line('2200', r.gst),
      case when r.to_where = 'card' then ledger_line('1110', -r.amount) else ledger_line('2110', -r.amount, r.user_id) end));
end $$;

create or replace function public.ledger_billing_charge(c public.billing_charges) returns bigint
language plpgsql security definer set search_path = public as $$
begin
  return ledger_post('billing_charge', c.id::text, 'posted', c.charged_at, c.user_id, c.lot_id,
    left('On account: ' || case c.kind when 'listing' then 'listing fee' when 'upgrade' then 'listing upgrade' when 'raised' then 'higher price band'
      when 'success_fee' then 'success fee' when 'service' then 'vehicle check or report' when 'store' then 'store month' when 'store_part' then 'store, the rest of the month'
      when 'store_setup' then 'store setup' else 'given back' end
      || coalesce(', listing ' || c.lot_id, '') || coalesce(', store ' || c.store_id, ''), 300),
    jsonb_build_array(ledger_line('1130', c.amount, c.user_id), ledger_line(c.fee_account, -(c.amount - c.gst)), ledger_line('2200', -c.gst)));
end $$;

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
      -- what's bought on its own (migration 159)
      + (select count(*) from service_sales v where v.status <> 'started' and v.payment not like 'account:%'
           and not exists (select 1 from ledger_journals j where j.source = 'service' and j.ref = v.id::text and j.event = 'paid'))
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
      + (select count(*) from fee_refunds r where r.status = 'done' and r.kind in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee')
           and not exists (select 1 from ledger_journals j where j.source = 'fee_refund' and j.ref = r.id::text and j.event = 'refunded'))),
    'journals', (select count(*) from ledger_journals),
    'held', (select coalesce(sum(amount), 0) from balance_entries))
$$;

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
      (select 'service', sv.id, sv.paid_at from service_sales sv
        where sv.status <> 'started' and (sv.lot_id = p_lot or (p_lot is null and sv.user_id = p_user)) order by sv.paid_at desc limit 50)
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

create or replace function public.stripe_payment_of(p_intent text, p_invoice text) returns table (matched text, amount numeric, refunded boolean)
language sql stable security definer set search_path = public as $$
  select * from (
    select 'topup:' || t.id, t.total, false from balance_topups t
     where p_intent is not null and t.provider_ref = p_intent and t.status = 'paid'
    union all
    select 'listing_fee:' || f.id, f.amount, f.status = 'refunded' from listing_fees f
     where p_intent is not null and f.stripe_payment_intent = p_intent and f.kind = 'fee'
    union all
    select 'service:' || v.id, v.amount, v.status = 'refunded' from service_sales v
     where p_intent is not null and v.payment = p_intent
    union all
    select 'store_payment:' || p.id, p.amount, p.status = 'refunded' from store_payments p
     where p_invoice is not null and p.stripe_invoice = p_invoice
    union all
    -- a business's account paid by direct debit or card (migration 82)
    select 'billing_payment:' || b.id, b.amount, false from billing_payments b
     where p_intent is not null and b.stripe_payment_intent = p_intent and b.status = 'paid'
  ) x limit 1
$$;

create or replace function public.payment_card_of(p_kind text, p_ref text)
returns table (item bigint, user_id uuid, amount numeric, paid_at timestamptz)
language sql stable security definer set search_path = public as $$
  select f.id, f.seller_id, f.amount, f.paid_at from listing_fees f
   where p_kind = 'listing_fee' and p_ref ~ '^pi_' and f.stripe_payment_intent = p_ref and f.kind = 'fee'
  union all
  select v.id, v.user_id, v.amount, v.paid_at from service_sales v
   where p_kind = 'service' and p_ref ~ '^pi_' and v.payment = p_ref
  union all
  select sp.id, s.owner_id, sp.amount, sp.paid_at from store_payments sp join stores s on s.id = sp.store_id
   where p_kind = 'store' and p_ref ~ '^in_' and sp.stripe_invoice = p_ref
  union all
  select b.id, b.user_id, b.amount, coalesce(b.paid_at, b.created_at) from billing_payments b
   where p_kind = 'billing' and p_ref ~ '^pi_' and b.stripe_payment_intent = p_ref and b.method = 'card' and b.status = 'paid'
$$;

create or replace function public.admin_member_cards(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('kind', y.kind, 'id', y.id, 'amount', y.amount, 'at', y.at, 'what', y.what, 'lot', y.lot,
             'brand', y.brand, 'last4', y.last4, 'country', y.country, 'risk', y.risk, 'score', y.score) order by y.at desc, y.kind, y.id)
      from (select * from (
              select 'topup'::text kind, t.id, t.total amount, t.paid_at at, t.reference what, null::bigint lot,
                     t.card_brand brand, t.card_last4 last4, t.card_country country, t.card_risk risk, t.card_risk_score::int score
                from balance_topups t
               where t.user_id = p_user and t.method = 'card' and t.status = 'paid' and (t.card_fingerprint is not null or t.card_risk is not null)
              union all
              select c.kind, c.item, c.amount, c.paid_at, case c.kind when 'listing_fee' then l.title when 'service' then service_name(v.kind) || ': ' || v.what when 'store' then s.name end, coalesce(f.lot_id, v.lot_id),
                     c.brand, c.last4, c.country, c.risk, c.risk_score::int
                from payment_cards c
                left join listing_fees f on c.kind = 'listing_fee' and f.id = c.item left join lots l on l.id = f.lot_id
                left join service_sales v on c.kind = 'service' and v.id = c.item
                left join store_payments sp on c.kind = 'store' and sp.id = c.item left join stores s on s.id = sp.store_id
               where c.user_id = p_user) z
            order by z.at desc, z.kind, z.id limit 20) y), '[]'::jsonb);
end $$;

create or replace function public.card_block(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_charge text := p->>'charge';
  v_intent text := nullif(p->>'intent', '');
  v_kind text := lower(coalesce(p->>'kind', ''));
  v_item bigint := case when coalesce(p->>'item', '') ~ '^[0-9]{1,18}$' then (p->>'item')::bigint end;
  v_customer text := nullif(p->>'customer', '');
  v_user uuid;
  v_card boolean := coalesce(p->>'fingerprint', '') ~ '^[A-Za-z0-9]{8,64}$';
  v_risk text := case when lower(coalesce(p->>'risk', '')) in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown') then lower(p->>'risk') end;
  v_score int := case when coalesce(p->>'score', '') ~ '^[0-9]{1,3}$' and (p->>'score')::int <= 100 then (p->>'score')::int end;
  v_cents bigint := case when coalesce(p->>'amount', '') ~ '^[0-9]{1,12}$' then (p->>'amount')::bigint end;
  v_at timestamptz := case when coalesce(p->>'at', '') ~ '^[0-9]{9,11}$' then to_timestamp((p->>'at')::bigint) end;
begin
  if coalesce(p->>'type', '') <> 'blocked' or not (card_block_limits()->'reasons' ? coalesce(p->>'reason', '')) then return false; end if;
  if coalesce(v_charge, '') !~ '^ch_[A-Za-z0-9_]{3,250}$' or (v_intent is not null and v_intent !~ '^pi_[A-Za-z0-9_]{3,250}$')
     or v_cents is null or v_at is null or v_at > now() + interval '1 day' then
    return false;
  end if;
  if exists (select 1 from card_blocks where charge = v_charge) then return false; end if;

  if v_item is not null then
    if v_kind = 'topup' then select user_id into v_user from balance_topups where id = v_item;
    elsif v_kind = 'listing_fee' then select seller_id into v_user from lots where id = v_item;
    elsif v_kind = 'service' then select user_id into v_user from service_sales where id = v_item;
    elsif v_kind = 'store' then select owner_id into v_user from stores where id = v_item;
    elsif v_kind = 'billing' then select a.user_id into v_user from billing_payments b join billing_accounts a on a.id = b.account_id where b.id = v_item;
    end if;
  end if;
  if v_user is null then
    v_item := null;
    if coalesce(p->>'user', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into v_user from profiles where id = (p->>'user')::uuid;
    end if;
  end if;
  if v_user is null and v_customer is not null then
    select s.owner_id, s.id into v_user, v_item from store_private sp join stores s on s.id = sp.store_id where sp.stripe_customer = v_customer limit 1;
    if v_user is not null then
      v_kind := 'store';
    else
      select user_id into v_user from billing_accounts where stripe_customer = v_customer limit 1;
      if v_user is not null then
        v_kind := 'billing';
      else
        select id into v_user from profiles where stripe_customer_id = v_customer limit 1;
      end if;
    end if;
  end if;
  if v_user is null or not exists (select 1 from profiles where id = v_user and deleted_at is null) then return false; end if;
  if v_kind not in ('topup', 'listing_fee', 'store', 'service', 'billing') then v_kind := 'other'; v_item := null; end if;

  insert into card_blocks (charge, intent, user_id, kind, item, amount, currency, reason, risk, risk_score, fingerprint, brand, last4, country, blocked_at)
  values (v_charge, v_intent, v_user, v_kind, v_item, round(v_cents / 100.0, 2),
    case when lower(coalesce(p->>'currency', '')) ~ '^[a-z]{3}$' then lower(p->>'currency') else 'aud' end,
    p->>'reason', v_risk, case when v_risk is not null then v_score end,
    case when v_card then p->>'fingerprint' end,
    case when v_card then left(nullif(lower(trim(coalesce(p->>'brand', ''))), ''), 20) end,
    case when v_card and coalesce(p->>'last4', '') ~ '^[0-9]{4}$' then p->>'last4' end,
    case when v_card and upper(coalesce(p->>'country', '')) ~ '^[A-Z]{2}$' then upper(p->>'country') end,
    v_at)
  on conflict (charge) do nothing;
  return found;
end $$;

create or replace function public.admin_member_card_blocks(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'amount', b.amount, 'currency', b.currency, 'at', b.blocked_at,
             'what', case b.kind when 'topup' then t.reference when 'listing_fee' then l.title when 'service' then service_name(v.kind) || ': ' || v.what when 'store' then s.name end,
             'lot', case when b.kind = 'listing_fee' then l.id when b.kind = 'service' then v.lot_id end,
             'brand', b.brand, 'last4', b.last4, 'country', b.country, 'reason', b.reason, 'risk', b.risk, 'score', b.risk_score::int)
             order by b.blocked_at desc, b.id desc)
      from (select * from card_blocks where user_id = p_user order by blocked_at desc, id desc limit 20) b
      left join balance_topups t on b.kind = 'topup' and t.id = b.item
      left join lots l on b.kind = 'listing_fee' and l.id = b.item
      left join service_sales v on b.kind = 'service' and v.id = b.item
      left join stores s on b.kind = 'store' and s.id = b.item), '[]'::jsonb);
end $$;

create or replace function public.market_daily_money(p_day date)
returns table (metric text, value numeric)
language sql stable security definer set search_path = public as $$
  with b as (select (p_day::timestamp at time zone 'Australia/Brisbane') f, ((p_day + 1)::timestamp at time zone 'Australia/Brisbane') t)
  select 'listing_fees'::text,
         coalesce((select sum(lf.amount - lf.gst) from listing_fees lf, b where lf.kind = 'fee' and lf.paid_at >= b.f and lf.paid_at < b.t), 0)
       - coalesce((select sum(lf.amount - lf.gst) from listing_fees lf, b where lf.kind = 'fee' and lf.status = 'refunded' and lf.refunded_at >= b.f and lf.refunded_at < b.t), 0)
  union all
  -- another background check, or a vehicle history report (migration 159), less any given back
  select 'service_fees', coalesce((select sum(v.amount - v.gst) from service_sales v, b where v.status <> 'started' and v.paid_at >= b.f and v.paid_at < b.t), 0)
       - coalesce((select sum(v.amount - v.gst) from service_sales v, b where v.status = 'refunded' and v.refunded_at >= b.f and v.refunded_at < b.t), 0)
  union all
  select 'success_fees', round((
         coalesce((select -sum(e.amount) from balance_entries e, b where e.kind = 'success_fee' and e.created_at >= b.f and e.created_at < b.t), 0)
       - coalesce((select sum(e.amount) from balance_entries e, b where e.kind = 'refund' and e.invoice_id is not null and e.created_at >= b.f and e.created_at < b.t), 0)
       -- on a business's account (migration 82): the fee, less any given back
       + coalesce((select sum(c.amount) from billing_charges c, b where c.charged_at >= b.f and c.charged_at < b.t
                     and (c.kind = 'success_fee' or (c.kind = 'credit' and exists (select 1 from billing_charges o where o.id = c.credits and o.kind = 'success_fee')))), 0)) / 1.1, 2)
  union all
  select 'store_fees', coalesce((select sum(sp.amount - sp.gst) from store_payments sp, b where sp.status = 'paid' and sp.paid_at >= b.f and sp.paid_at < b.t), 0)
  union all
  select 'balance_fees', round((
         coalesce((select sum(tp.fee) from balance_topups tp, b where tp.status = 'paid' and tp.paid_at >= b.f and tp.paid_at < b.t), 0)
       + coalesce((select sum(w.fee) from balance_withdrawals w, b where w.status = 'paid' and w.paid_at >= b.f and w.paid_at < b.t), 0)) / 1.1, 2)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['service_name(text)', 'service_ref(bigint)', 'service_price(text)', 'service_doc(service_sales)', 'my_service(bigint)', 'service_start(uuid, text, bigint, text)',
      'service_paid(bigint, text, numeric)', 'pay_service_from_balance(bigint)', 'pay_service_on_account(bigint)', 'service_refund(bigint, text)', 'ledger_service(service_sales)', 'ledger_on_service()',
      'service_invoice_doc(bigint)', 'services_prune()', 'service_deliver(service_sales)',
      'background_limits()', 'vehicle_needs(text)', 'vehicle_cover()', 'vehicle_covered(text)', 'vehicle_price_ok(text, numeric)', 'catalogue_price_covers()', 'price_test_covers()', 'background_asks()', 'background_state()',
      'background_checks_paid()', 'background_paid_for()', 'background_package_left(uuid)', 'background_credit_ok(background_credits)', 'background_credit(bigint, text)', 'background_plan(bigint)',
      'lot_background(bigint)', 'seller_background(bigint)', 'background_queue(bigint, text)', 'background_ask(bigint, text, uuid, boolean, boolean, bigint, bigint)', 'background_buy(bigint)', 'background_bought(bigint)',
      'background_sweep(int)', 'background_sale_start(uuid, bigint, bigint)', 'background_why_off()', 'background_mark(boolean, boolean, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  grant execute on function public.lot_background(bigint) to anon, authenticated;
  -- the member's own, checked inside
  foreach f in array array['my_service(bigint)', 'pay_service_from_balance(bigint)', 'pay_service_on_account(bigint)', 'service_invoice_doc(bigint)', 'background_plan(bigint)', 'seller_background(bigint)', 'background_buy(bigint)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
