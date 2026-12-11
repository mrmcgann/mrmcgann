-- Tyrebiter the Trade Me way (Rory, 11 December 2026; register section 27).
--
--  1. What we sell: the categories Trade Me Motors sells (Aircraft, Boats & marine, Buses, Car parts & accessories, Car
--     stereos, Caravans & motorhomes, Cars, Horse floats, Motorbikes, Specialist cars, Trailers, Trucks, Wrecked cars).
--     Utes and vans are kinds of car, as on Trade Me. The older keys stay valid for the agent model and old rows.
--  2. The Tyrebiter balance, like a Trade Me account balance: members top it up (at least $10, plus a top-up fee of 2.5%,
--     at least $1, the same however they pay: card surcharges are banned from 1 October 2026), and Tyrebiter takes its own
--     fees from it (listing fees, promotions, success fees). It never pays another member. What's left can be withdrawn to
--     the member's bank, less a $4.10 fee (Trade Me's NZ$5 balance refund fee, in Australian dollars).
--  3. Authentication, like Trade Me's: a member is authenticated by their first top-up of at least the minimum. Bidding,
--     Buy Now, offers, questions and listing need it; browsing, the watchlist and saved searches don't. The photo ID check
--     is no longer needed (the mobile check stays).
--  4. Listings go live straight away, without staff checks (selling.require_checks off): the seller's terms and
--     declarations, authentication, a balance that isn't in debt, and the listing fee paid are what's checked.
--  5. Car parts and car stereos: free to list, promotions at Trade Me's general-item prices in Australian dollars, and a
--     success fee of 9.9% (at most $409) from the seller's balance when it sells; refunded if the sale falls through.
--  6. Stores: $65 + GST a month and $327 + GST to set up (Trade Me's NZ$79 and NZ$399).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || jsonb_build_object(
    'require_checks', false,
    'store_price', 71.50,
    'store_setup', 359.70,
    'parts', jsonb_build_object(
      'categories', jsonb_build_array('car-parts', 'car-stereos'),
      'packages', jsonb_build_object('basic', 0, 'standard', 0.81, 'premium', 3.24),
      'extras', jsonb_build_object('subtitle', 0.45, 'highlight', 0.81, 'feature', 2.83),
      'success_rate', 0.099, 'success_cap', 409))
 where key = 'selling';

insert into public.settings (key, value) values ('balance', jsonb_build_object(
    'min_topup', 10, 'max_topup', 10000, 'topup_fee_rate', 0.025, 'topup_fee_min', 1,
    'withdrawal_fee', 4.10, 'min_withdrawal', 10))
on conflict (key) do nothing;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select
  using (key in ('fees', 'auction', 'selling', 'terms', 'finance', 'business', 'app', 'ads', 'balance'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Categories
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots drop constraint if exists lots_category_check;
alter table public.lots add constraint lots_category_check
  check (category in ('cars','utes','vans','trucks','trailers','buses','motorbikes','caravans','boats','machinery',
                      'aircraft','horse-floats','specialist-cars','wrecked-cars','car-parts','car-stereos'));
alter table public.lots drop constraint if exists lots_vehicle_type_check;
alter table public.lots add constraint lots_vehicle_type_check
  check (vehicle_type in ('car','ute','truck','van','bus','bike','caravan','boat','trailer','tractor','plane','float','part','stereo','classic','wreck'));

-- Trade Me Motors' list, in its order (alphabetical by name)
create or replace function public.selling_categories() returns text[]
language sql stable set search_path = public as $$
  select case when platform_mode()
    then array['aircraft','boats','buses','car-parts','car-stereos','caravans','cars','horse-floats','motorbikes','specialist-cars','trailers','trucks','wrecked-cars']
    else coalesce((select array(select jsonb_array_elements_text(value->'categories')) from settings
                    where key = 'selling' and jsonb_typeof(value->'categories') = 'array'), array['trucks']) end;
$$;

-- Parts and accessories: not vehicles (no rego, no VIN), free to list, a success fee when they sell
create or replace function public.parts_categories() returns text[]
language sql stable set search_path = public as $$
  select coalesce((select array(select jsonb_array_elements_text(value->'parts'->'categories')) from settings
                    where key = 'selling' and jsonb_typeof(value->'parts'->'categories') = 'array'), array['car-parts','car-stereos']);
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Authentication
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.profiles add column if not exists authenticated_at timestamptz;

create or replace function public.protect_profile() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if new.role is distinct from old.role
      or new.mobile_verified is distinct from old.mobile_verified
      or new.id_status is distinct from old.id_status
      or new.id_session_id is distinct from old.id_session_id
      or new.payment_method_id is distinct from old.payment_method_id
      or new.stripe_customer_id is distinct from old.stripe_customer_id
      or new.card_brand is distinct from old.card_brand
      or new.card_last4 is distinct from old.card_last4
      or new.deposit_ref is distinct from old.deposit_ref
      or new.suspended is distinct from old.suspended
      or new.suspended_reason is distinct from old.suspended_reason
      or new.suspended_at is distinct from old.suspended_at
      or new.terms_version is distinct from old.terms_version
      or new.dealer_status is distinct from old.dealer_status
      or new.gst_registered is distinct from old.gst_registered
      or new.dealer_licence is distinct from old.dealer_licence
      or new.authenticated_at is distinct from old.authenticated_at then
      raise exception 'protected_field';
    end if;
    if old.id_status = 'verified' and (new.first_name is distinct from old.first_name
       or new.last_name is distinct from old.last_name or new.dob is distinct from old.dob) then
      new.id_status := 'none';
    end if;
    if new.mobile is distinct from old.mobile then
      new.mobile_verified := false;
    end if;
    -- an approved dealer who changes their business name or ABN is checked again
    if old.dealer_status = 'approved' and (new.company_name is distinct from old.company_name or new.abn is distinct from old.abn) then
      new.dealer_status := 'pending';
    end if;
  end if;
  return new;
end $$;

-- In the marketplace a bidder needs their details, a checked mobile and authentication (no photo ID, no card on file)
create or replace function public.can_bid(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user and p.details_done and p.mobile_verified and not p.suspended
      and case when platform_mode() then p.authenticated_at is not null
               else p.id_status = 'verified'
                    and case pay_mode() when 'deposit' then deposit_balance(p_user) >= deposit_for(1)
                                        when 'card' then p.payment_method_id is not null
                                        when 'hold' then card_ok(p)
                                        else true end end
  );
$$;

create or replace function public.bid_gate(p_user uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from profiles where id = p_user and suspended) then raise exception 'account_suspended'; end if;
  if platform_mode() and exists (select 1 from profiles where id = p_user and details_done and mobile_verified and authenticated_at is null) then
    raise exception 'not_authenticated';
  end if;
  if not can_bid(p_user) then raise exception 'not_verified'; end if;
end $$;

create or replace function public.is_authenticated(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = p_user and authenticated_at is not null and not suspended)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The balance
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.balance_topups (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  amount numeric(12,2) not null check (amount > 0),         -- what goes onto the balance
  fee numeric(12,2) not null check (fee >= 0),              -- the top-up fee (GST included)
  total numeric(12,2) not null check (total = amount + fee), -- what the member pays
  method text not null check (method in ('card', 'payid', 'bank')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'cancelled')),
  reference text unique,                                    -- quoted on a bank or PayID payment
  provider_ref text unique,                                 -- Stripe's payment, or the bank's reference
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists balance_topups_user on public.balance_topups (user_id, created_at desc);
create index if not exists balance_topups_pending on public.balance_topups (created_at) where status = 'pending';

create table if not exists public.balance_withdrawals (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  amount numeric(12,2) not null check (amount > 0),          -- taken off the balance
  fee numeric(12,2) not null check (fee >= 0),
  payout numeric(12,2) not null check (payout > 0 and payout = amount - fee),
  account_name text not null check (char_length(account_name) between 2 and 80),
  bsb text not null check (bsb ~ '^[0-9]{6}$'),
  account_number text not null check (account_number ~ '^[0-9]{5,10}$'),
  status text not null default 'requested' check (status in ('requested', 'paid', 'cancelled')),
  requested_at timestamptz not null default now(),
  paid_at timestamptz,
  paid_ref text check (char_length(paid_ref) <= 80),
  cancelled_reason text check (char_length(cancelled_reason) <= 300)
);
create index if not exists balance_withdrawals_user on public.balance_withdrawals (user_id, requested_at desc);
create index if not exists balance_withdrawals_open on public.balance_withdrawals (requested_at) where status = 'requested';
create unique index if not exists balance_withdrawals_one_open on public.balance_withdrawals (user_id) where status = 'requested';

create table if not exists public.balance_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('topup', 'listing_fee', 'success_fee', 'withdrawal', 'withdrawal_reversed', 'refund', 'adjustment')),
  amount numeric(12,2) not null check (amount <> 0),        -- signed: what it does to the balance
  lot_id bigint references public.lots(id),
  invoice_id uuid references public.invoices(id),
  topup_id bigint references public.balance_topups(id),
  withdrawal_id bigint references public.balance_withdrawals(id),
  note text check (char_length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists balance_entries_user on public.balance_entries (user_id, created_at desc);
create index if not exists balance_entries_lot on public.balance_entries (lot_id) where lot_id is not null;
create unique index if not exists balance_entries_topup_once on public.balance_entries (topup_id) where kind = 'topup';
create unique index if not exists balance_entries_success_once on public.balance_entries (invoice_id) where kind = 'success_fee';
create unique index if not exists balance_entries_refund_once on public.balance_entries (invoice_id) where kind = 'refund' and invoice_id is not null;

alter table public.balance_topups enable row level security;
alter table public.balance_withdrawals enable row level security;
alter table public.balance_entries enable row level security;
drop policy if exists balance_topups_read on public.balance_topups;
create policy balance_topups_read on public.balance_topups for select using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists balance_withdrawals_read on public.balance_withdrawals;
create policy balance_withdrawals_read on public.balance_withdrawals for select using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists balance_entries_read on public.balance_entries;
create policy balance_entries_read on public.balance_entries for select using (user_id = (select auth.uid()) or (select public.is_admin()));
revoke insert, update, delete on public.balance_topups, public.balance_withdrawals, public.balance_entries from anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['balance_topups', 'balance_withdrawals', 'balance_entries'] loop
    execute format('drop trigger if exists zz_audit_admin on public.%I', t);
    execute format('create trigger zz_audit_admin after insert or update or delete on public.%I for each row execute function public.audit_admin_write(%L)', t, 'id');
  end loop;
end $$;

create or replace function public.balance_setting(p_field text, p_default numeric) returns numeric
language sql stable set search_path = public as $$
  select coalesce((select (value->>p_field)::numeric from settings where key = 'balance'), p_default)
$$;

create or replace function public.balance_of(p_user uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from balance_entries where user_id = p_user
$$;

-- 2.5% of the top-up, at least $1, whatever the payment method (word for word with topUpFee in src/lib/balance.ts)
create or replace function public.topup_fee(p_amount numeric) returns numeric
language sql stable set search_path = public as $$
  select greatest(balance_setting('topup_fee_min', 1), round(coalesce(p_amount, 0) * balance_setting('topup_fee_rate', 0.025), 2))
$$;

create or replace function public.topup_start(p_amount numeric, p_method text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_amount numeric := round(coalesce(p_amount, 0), 2); v_fee numeric; t public.balance_topups%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  if p_method not in ('card', 'payid', 'bank') then raise exception 'bad_method'; end if;
  if v_amount < balance_setting('min_topup', 10) then raise exception 'topup_min:%', balance_setting('min_topup', 10); end if;
  if v_amount > balance_setting('max_topup', 10000) then raise exception 'topup_max:%', balance_setting('max_topup', 10000); end if;
  if (select count(*) from balance_topups where user_id = v_uid and status = 'pending' and created_at > now() - interval '1 day') >= 5 then
    raise exception 'topup_busy';
  end if;
  v_fee := topup_fee(v_amount);
  insert into balance_topups (user_id, amount, fee, total, method) values (v_uid, v_amount, v_fee, v_amount + v_fee, p_method)
  returning * into t;
  update balance_topups set reference = 'TU' || lpad(t.id::text, 7, '0') where id = t.id returning * into t;
  return jsonb_build_object('id', t.id, 'amount', t.amount, 'fee', t.fee, 'total', t.total, 'method', t.method, 'reference', t.reference);
end $$;

-- Server only: a top-up that has arrived (Stripe's webhook, or our team matching a bank payment). Counted once.
create or replace function public.record_topup(p_topup bigint, p_provider_ref text, p_received numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.balance_topups%rowtype; v_credit numeric; v_first boolean;
begin
  select * into t from balance_topups where id = p_topup for update;
  if not found then raise exception 'topup_not_found'; end if;
  if t.status = 'paid' then return jsonb_build_object('id', t.id, 'already', true); end if;
  if t.status <> 'pending' then raise exception 'topup_closed'; end if;
  -- a bank payment of a different amount: the fee comes off what arrived
  v_credit := case when p_received is null or p_received = t.total then t.amount else round(p_received - t.fee, 2) end;
  if v_credit <= 0 then raise exception 'topup_too_small'; end if;
  update balance_topups set status = 'paid', paid_at = now(), provider_ref = coalesce(p_provider_ref, provider_ref),
         amount = v_credit, total = v_credit + fee
   where id = t.id;
  insert into balance_entries (user_id, kind, amount, topup_id, note)
  values (t.user_id, 'topup', v_credit, t.id, 'Top-up ' || t.reference);
  v_first := v_credit >= balance_setting('min_topup', 10)
             and exists (select 1 from profiles where id = t.user_id and authenticated_at is null);
  if v_first then
    update profiles set authenticated_at = now() where id = t.user_id;
  end if;
  perform queue_notice(t.user_id, 'account',
    case when v_first then 'You''re authenticated' else 'Your balance is topped up' end,
    '$' || to_char(v_credit, 'FM999,990.00') || ' is on your Tyrebiter balance'
      || case when v_first then '. You can now bid, buy, make offers, ask questions and list.' else '.' end,
    '/account/balance', 'topup:' || t.id);
  return jsonb_build_object('id', t.id, 'credited', v_credit, 'authenticated', v_first);
end $$;

-- Our team, matching a bank or PayID payment to its reference
create or replace function public.admin_record_topup(p_reference text, p_received numeric, p_bank_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select id into v_id from balance_topups where reference = upper(trim(coalesce(p_reference, ''))) and method in ('payid', 'bank');
  if v_id is null then raise exception 'topup_not_found'; end if;
  if char_length(trim(coalesce(p_bank_ref, ''))) < 3 then raise exception 'bank_ref_needed'; end if;
  return record_topup(v_id, 'bank:' || trim(p_bank_ref), p_received);
end $$;

create or replace function public.cancel_topup(p_topup bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update balance_topups set status = 'cancelled' where id = p_topup and user_id = auth.uid() and status = 'pending';
end $$;

create or replace function public.request_withdrawal(p_amount numeric, p_name text, p_bsb text, p_account text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_amount numeric := round(coalesce(p_amount, 0), 2); v_fee numeric := balance_setting('withdrawal_fee', 4.10);
  v_bal numeric; w public.balance_withdrawals%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || v_uid::text));
  if exists (select 1 from balance_withdrawals where user_id = v_uid and status = 'requested') then raise exception 'withdrawal_open'; end if;
  if v_amount < greatest(balance_setting('min_withdrawal', 10), v_fee + 1) then
    raise exception 'withdrawal_min:%', greatest(balance_setting('min_withdrawal', 10), v_fee + 1);
  end if;
  v_bal := balance_of(v_uid);
  if v_amount > v_bal then raise exception 'withdrawal_over:%', v_bal; end if;
  insert into balance_withdrawals (user_id, amount, fee, payout, account_name, bsb, account_number)
  values (v_uid, v_amount, v_fee, v_amount - v_fee, trim(p_name), regexp_replace(coalesce(p_bsb, ''), '\D', '', 'g'),
          regexp_replace(coalesce(p_account, ''), '\D', '', 'g'))
  returning * into w;
  insert into balance_entries (user_id, kind, amount, withdrawal_id, note)
  values (v_uid, 'withdrawal', -v_amount, w.id, 'Withdrawal to your bank ($' || to_char(w.fee, 'FM990.00') || ' fee)');
  perform queue_staff_email(null::bigint, 'Withdrawal to pay: $' || to_char(w.payout, 'FM999,990.00'),
    'A member asked to withdraw $' || to_char(w.amount, 'FM999,990.00') || ' (pay them $' || to_char(w.payout, 'FM999,990.00')
      || ' after the fee). Pay it from Admin, Balances.', '/admin/balances', 'withdrawal:' || w.id);
  return jsonb_build_object('id', w.id, 'amount', w.amount, 'fee', w.fee, 'payout', w.payout);
end $$;

create or replace function public.withdrawal_reverse_core(p_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare w public.balance_withdrawals%rowtype;
begin
  select * into w from balance_withdrawals where id = p_id for update;
  if not found or w.status <> 'requested' then raise exception 'withdrawal_closed'; end if;
  update balance_withdrawals set status = 'cancelled', cancelled_reason = p_reason where id = p_id;
  insert into balance_entries (user_id, kind, amount, withdrawal_id, note)
  values (w.user_id, 'withdrawal_reversed', w.amount, w.id, left('Withdrawal cancelled: ' || coalesce(p_reason, ''), 300));
end $$;

create or replace function public.cancel_withdrawal(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from balance_withdrawals where id = p_id and user_id = auth.uid()) then raise exception 'withdrawal_closed'; end if;
  perform withdrawal_reverse_core(p_id, 'by you');
end $$;

create or replace function public.admin_withdrawal(p_id bigint, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare w public.balance_withdrawals%rowtype;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select * into w from balance_withdrawals where id = p_id for update;
  if not found or w.status <> 'requested' then raise exception 'withdrawal_closed'; end if;
  if p_action = 'paid' then
    if char_length(trim(coalesce(p_note, ''))) < 3 then raise exception 'bank_ref_needed'; end if;
    update balance_withdrawals set status = 'paid', paid_at = now(), paid_ref = trim(p_note) where id = p_id;
    perform queue_notice(w.user_id, 'account', 'Your withdrawal is on its way',
      '$' || to_char(w.payout, 'FM999,990.00') || ' has been paid to your bank account ending ' || right(w.account_number, 3) || '.',
      '/account/balance', 'withdrawal-paid:' || w.id);
  elsif p_action = 'cancel' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    perform withdrawal_reverse_core(p_id, trim(p_note));
    perform queue_notice(w.user_id, 'account', 'Your withdrawal was cancelled',
      'The $' || to_char(w.amount, 'FM999,990.00') || ' is back on your balance. ' || trim(p_note), '/account/balance', 'withdrawal-cancelled:' || w.id);
  else
    raise exception 'bad_action';
  end if;
end $$;

create or replace function public.admin_balance_adjust(p_user uuid, p_amount numeric, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  if coalesce(p_amount, 0) = 0 then raise exception 'amount_needed'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_needed'; end if;
  insert into balance_entries (user_id, kind, amount, note, created_by)
  values (p_user, 'adjustment', round(p_amount, 2), left(trim(p_reason), 300), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.my_balance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'balance', balance_of(auth.uid()),
    'authenticated_at', (select authenticated_at from profiles where id = auth.uid()),
    'settings', coalesce((select value from settings where key = 'balance'), '{}'::jsonb),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'note', e.note,
                          'lot_id', e.lot_id, 'at', e.created_at) order by e.created_at desc)
                         from (select * from balance_entries where user_id = auth.uid() order by created_at desc limit 50) e), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'amount', t.amount, 'fee', t.fee, 'total', t.total,
                          'method', t.method, 'reference', t.reference, 'at', t.created_at) order by t.created_at desc)
                         from balance_topups t where t.user_id = auth.uid() and t.status = 'pending' and t.method <> 'card'), '[]'::jsonb),
    'withdrawals', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'fee', w.fee, 'payout', w.payout,
                          'status', w.status, 'account', '•••' || right(w.account_number, 3), 'at', w.requested_at, 'paid_at', w.paid_at)
                          order by w.requested_at desc)
                         from (select * from balance_withdrawals where user_id = auth.uid() order by requested_at desc limit 10) w), '[]'::jsonb))
  where auth.uid() is not null
$$;

create or replace function public.balance_totals() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_admin() then null else jsonb_build_object(
    'held', (select coalesce(sum(amount), 0) from balance_entries),
    'members', (select count(distinct user_id) from balance_entries),
    'in_debt', (select count(*) from (select user_id from balance_entries group by 1 having sum(amount) < 0) x),
    'topup_fees_30d', (select coalesce(sum(fee), 0) from balance_topups where status = 'paid' and paid_at > now() - interval '30 days'),
    'withdrawal_fees_30d', (select coalesce(sum(fee), 0) from balance_withdrawals where status = 'paid' and paid_at > now() - interval '30 days'),
    'withdrawals_open', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'user_id', w.user_id, 'amount', w.amount, 'payout', w.payout,
                          'name', w.account_name, 'bsb', w.bsb, 'account', w.account_number, 'at', w.requested_at) order by w.requested_at), '[]'::jsonb)
                          from balance_withdrawals w where w.status = 'requested'),
    'topups_waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'reference', t.reference, 'total', t.total,
                          'method', t.method, 'at', t.created_at) order by t.created_at), '[]'::jsonb)
                          from balance_topups t where t.status = 'pending' and t.method <> 'card' and t.created_at > now() - interval '14 days')) end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Listing fees from the balance, parts priced as Trade Me's general items
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_price(p_plan jsonb, p_band int) returns numeric
language sql stable set search_path = public as $$
  with s as (select coalesce((select value from public.settings where key = 'selling'), '{}'::jsonb) v),
       d as (select '{"basic": [19, 39, 49], "standard": [39, 69, 89], "premium": [69, 109, 149]}'::jsonb pk,
                    '{"subtitle": 5, "highlight": 9, "feature": 29}'::jsonb ex,
                    '{"basic": 0, "standard": 0.81, "premium": 3.24}'::jsonb ppk,
                    '{"subtitle": 0.45, "highlight": 0.81, "feature": 2.83}'::jsonb pex),
       p as (select listing_plan_clean(p_plan) j)
  select case when p_band = 3 then
      -- parts: band 3 (listing_lot_band)
      coalesce((coalesce(s.v->'parts'->'packages', d.ppk)->>(p.j->>'package'))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'parts'->'extras', d.pex)->>e)::numeric, (d.pex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0)
    else
      coalesce((coalesce(s.v->'packages'->(p.j->>'package'), d.pk->(p.j->>'package'))->>least(greatest(coalesce(p_band, 0), 0), 2))::numeric, 0)
      + coalesce((select sum(coalesce((coalesce(s.v->'extras', d.ex)->>e)::numeric, (d.ex->>e)::numeric, 0))
                    from jsonb_array_elements_text(p.j->'extras') e), 0) end
    from s, d, p
$$;

create or replace function public.listing_lot_band(p_lot bigint) returns int
language sql stable security definer set search_path = public as $$
  select case when (select category from lots where id = p_lot) = any (parts_categories()) then 3
    else coalesce((select (plan->>'band')::int from listing_fees where lot_id = p_lot and status = 'paid' and plan ? 'band' order by id limit 1),
                  listing_band(listing_basis(p_lot))) end
$$;

create or replace function public.pay_listing_from_balance(p_lot bigint, p_plan jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; q jsonb; v_due numeric; v_bal numeric; v_entry bigint;
begin
  select * into l from lots where id = p_lot for update;
  if not found or v_uid is null or l.seller_id is distinct from v_uid then raise exception 'not_seller'; end if;
  if not is_authenticated(v_uid) then raise exception 'not_authenticated'; end if;
  q := listing_quote(p_lot, p_plan);
  v_due := (q->>'due')::numeric;
  if v_due <= 0 then return apply_listing_plan(p_lot, v_uid, p_plan); end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || v_uid::text));
  v_bal := balance_of(v_uid);
  if v_bal < v_due then raise exception 'balance_short:%:%', v_due, v_bal; end if;
  insert into balance_entries (user_id, kind, amount, lot_id, note)
  values (v_uid, 'listing_fee', -v_due, p_lot, left('Listing fee: ' || l.title, 300)) returning id into v_entry;
  perform record_listing_fee(p_lot, v_uid, v_due, 'balance:' || v_entry, p_plan);
  return listing_quote(p_lot, null);
end $$;

-- A private seller's vehicle limit (in trade above it) doesn't count parts and accessories
create or replace function public.platform_listing_limit(p_lot bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_max int := coalesce(setting_num('selling', 'private_limit')::int, 3); n int;
begin
  select * into l from lots where id = p_lot;
  if l.relisted_from is not null or coalesce(l.seller_type, 'private') = 'business' or l.seller_id is null
     or l.category = any (parts_categories()) then return; end if;
  select count(*) into n from lots
   where seller_id = l.seller_id and id <> p_lot and relisted_from is null and published_at > now() - interval '12 months'
     and not (category = any (parts_categories()));
  if n >= v_max then
    raise exception 'not_ready:a private seller can list % vehicles in 12 months, and this seller has listed % (every state treats more as dealing, which needs a licence)', v_max, n;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Going live straight away: what's checked in the marketplace (before the rest of the publish rules)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_market_rules() returns trigger
language plpgsql set search_path = public as $$
begin
  if platform_mode() and new.status in ('live', 'scheduled') and (tg_op = 'INSERT' or old.status = 'draft')
     and current_user in ('authenticated', 'service_role', 'anon') then
    if new.seller_id is null then
      raise exception 'not_ready:every listing belongs to the member selling it';
    end if;
    if not exists (select 1 from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed') then
      raise exception 'not_ready:the seller hasn''t confirmed the listing and accepted the seller terms';
    end if;
    -- (inline, not is_authenticated() or balance_of(): this runs as whoever publishes, our team or the server)
    if not exists (select 1 from profiles where id = new.seller_id and authenticated_at is not null and not suspended) then
      raise exception 'not_ready:the seller isn''t authenticated. Top up your Tyrebiter balance with at least $% first', balance_setting('min_topup', 10);
    end if;
    if (select coalesce(sum(amount), 0) from balance_entries where user_id = new.seller_id) < 0 then
      raise exception 'not_ready:the seller''s Tyrebiter balance is in debt. Top up to clear it first';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lot_00_market_rules on public.lots;
create trigger lot_00_market_rules before insert or update of status on public.lots
  for each row execute function public.lot_market_rules();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The success fee on parts, from the seller's balance; refunded if the sale falls through
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.success_fee_for(p_price numeric) returns numeric
language sql stable set search_path = public as $$
  select case when coalesce(p_price, 0) <= 1 then 0
    else least(coalesce((select (value->'parts'->>'success_cap')::numeric from settings where key = 'selling'), 409),
               round(p_price * coalesce((select (value->'parts'->>'success_rate')::numeric from settings where key = 'selling'), 0.099), 2)) end
$$;

create or replace function public.parts_success_fee() returns trigger
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_fee numeric;
begin
  if new.pay_method <> 'direct' then return null; end if;
  select * into l from lots where id = new.lot_id;
  if l.seller_id is null or not (l.category = any (parts_categories())) then return null; end if;
  v_fee := success_fee_for(new.price);
  if v_fee <= 0 then return null; end if;
  insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, note)
  values (l.seller_id, 'success_fee', -v_fee, l.id, new.id, left('Success fee: ' || l.title, 300))
  on conflict do nothing;
  perform queue_seller_notice(l.id, 'Success fee: ' || l.title,
    'Your ' || l.title || ' sold for $' || to_char(new.price, 'FM999,990.00') || '. The success fee of $' || to_char(v_fee, 'FM999,990.00')
      || ' has come off your Tyrebiter balance. If the sale falls through, tell us and it comes back.',
    '/account/balance', 'success-fee:' || new.id);
  return null;
end $$;
drop trigger if exists parts_success_fee on public.invoices;
create trigger parts_success_fee after insert on public.invoices
  for each row execute function public.parts_success_fee();

create or replace function public.parts_success_refund() returns trigger
language plpgsql security definer set search_path = public as $$
declare e balance_entries%rowtype;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    select * into e from balance_entries where invoice_id = new.id and kind = 'success_fee';
    if found then
      insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, note)
      values (e.user_id, 'refund', -e.amount, e.lot_id, e.invoice_id, 'Success fee refunded: the sale fell through')
      on conflict do nothing;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists parts_success_refund on public.invoices;
create trigger parts_success_refund after update of status on public.invoices
  for each row execute function public.parts_success_refund();

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Certificates: none for aircraft (CASA, not the state), parts or stereos; horse floats are trailers, specialist and
--    wrecked cars are cars (certNeeded in src/lib/transfer.ts does the same)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.roadworthy_needed(p_state text, p_year int, p_category text, p_gvm int) returns text
language sql stable set search_path = public as $$
select case
    when p_category in ('boats', 'machinery', 'aircraft', 'car-parts', 'car-stereos') then null
    when upper(coalesce(p_state, '')) = 'QLD' and (p_category in ('cars', 'utes', 'vans', 'motorbikes')
         or (p_category in ('caravans', 'trailers') and coalesce(p_gvm, 750) between 750 and 4500)
         or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4500) <= 4500)) then 'safety certificate'
    when upper(coalesce(p_state, '')) = 'QLD' and (p_category in ('trucks', 'buses')
         or (p_category in ('caravans', 'trailers') and coalesce(p_gvm, 0) > 4500)) then 'certificate of inspection'
    when upper(coalesce(p_state, '')) = 'NSW' then 'inspection report'
    when upper(coalesce(p_state, '')) = 'VIC' and (p_category in ('cars', 'utes', 'vans', 'motorbikes', 'trucks', 'buses')
         or (p_category in ('caravans', 'trailers') and coalesce(p_gvm, 0) > 4500)) then 'roadworthy certificate'
    when upper(coalesce(p_state, '')) = 'ACT' and coalesce(extract(year from current_date)::int - p_year, 99) >= 6
         and (p_category in ('cars', 'utes', 'vans', 'motorbikes', 'caravans', 'trailers')
              or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4500) <= 4500)) then 'roadworthy inspection'
    when upper(coalesce(p_state, '')) = 'NT' and coalesce(extract(year from current_date)::int - p_year, 99) >= 7
         and (p_category in ('cars', 'utes', 'vans', 'motorbikes')
              or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4500) <= 4500)) then 'roadworthy inspection'
    when upper(coalesce(p_state, '')) = 'SA' and coalesce(extract(year from current_date)::int - p_year, 99) >= 3
         and (p_category in ('caravans', 'trailers') or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4501) > 4500)) then 'inspection'
  end
  from (select case p_category when 'horse-floats' then 'trailers' when 'specialist-cars' then 'cars' when 'wrecked-cars' then 'cars' else p_category end as p_category) n
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.record_topup(bigint, text, numeric) from public, anon, authenticated;
revoke execute on function public.withdrawal_reverse_core(bigint, text) from public, anon, authenticated;
revoke execute on function public.parts_success_fee() from public, anon, authenticated;
revoke execute on function public.parts_success_refund() from public, anon, authenticated;
revoke execute on function public.lot_market_rules() from public, anon, authenticated;
revoke execute on function public.balance_of(uuid) from public, anon, authenticated;
revoke execute on function public.is_authenticated(uuid) from public, anon, authenticated;
revoke execute on function public.topup_start(numeric, text) from public, anon;
revoke execute on function public.cancel_topup(bigint) from public, anon;
revoke execute on function public.request_withdrawal(numeric, text, text, text) from public, anon;
revoke execute on function public.cancel_withdrawal(bigint) from public, anon;
revoke execute on function public.my_balance() from public, anon;
revoke execute on function public.pay_listing_from_balance(bigint, jsonb) from public, anon;
revoke execute on function public.admin_record_topup(text, numeric, text) from public, anon;
revoke execute on function public.admin_withdrawal(bigint, text, text) from public, anon;
revoke execute on function public.admin_balance_adjust(uuid, numeric, text) from public, anon;
revoke execute on function public.balance_totals() from public, anon;
grant execute on function public.topup_start(numeric, text), public.cancel_topup(bigint), public.request_withdrawal(numeric, text, text, text),
  public.cancel_withdrawal(bigint), public.my_balance(), public.pay_listing_from_balance(bigint, jsonb), public.admin_record_topup(text, numeric, text),
  public.admin_withdrawal(bigint, text, text), public.admin_balance_adjust(uuid, numeric, text), public.balance_totals() to authenticated;
grant execute on function public.record_topup(bigint, text, numeric), public.balance_of(uuid), public.is_authenticated(uuid) to service_role;
