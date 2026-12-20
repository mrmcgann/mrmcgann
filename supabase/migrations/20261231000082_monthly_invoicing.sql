-- Monthly invoicing for businesses, the Trade Me way (Rory, 20 December 2026, "Next" after the partner API; register
-- section 36; docs/ecosystem-plan.md, stage 1: the money engine's billing). Trade Me invoices its dealers and business
-- sellers once a month, due on the 20th, and takes it by direct debit; so here. A business adds a way to pay (a bank
-- account for direct debit, on the Direct Debit Request it agrees to with Stripe, or a card) and asks; our team says
-- yes with a limit. From then on its store's months, the success fee on parts it sells and any higher price band it
-- moves a listing into go on its account, and so can the listing fees and promotions it chooses to put there. On the 1st
-- we issue one tax invoice for the month before (an adjustment note when credits outweigh it), due on the 20th; on the
-- 20th we take what's owing from its bank account or card, unless it's paid sooner (by card, or by bank transfer with the
-- invoice's number as the reference, matched from the bank statement). Still owing three days after it was due, the
-- account is on hold: nothing new goes on it and its store doesn't renew, until it's paid.
--
-- The books (migration 71): each charge is posted when it's made (1130 Business accounts against the fee and its GST),
-- each payment when it's in (Stripe 1110, or PayID and bank transfers 1120, against 1130), so the listing fee or store
-- payment a charge records isn't posted a second time. Each charge is shown to the business as it's made (its
-- Monthly invoicing page, and what it bought), and the month's tax invoice lists them.

insert into public.settings (key, value) values ('billing', '{"limit": 3000, "due_day": 20, "hold_days": 3}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The books: what businesses owe us, member by member
-- ---------------------------------------------------------------------------------------------------------------------
insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort) values
  ('1130', 'Business accounts', 'asset', false, null,
   'What businesses on monthly invoicing owe us: charged when they buy, paid when they pay their invoice. In Xero, a current asset of its own (not Accounts Receivable, which manual journals can''t use).', 25)
on conflict (code) do nothing;

alter table public.ledger_lines drop constraint if exists ledger_lines_check;
alter table public.ledger_lines drop constraint if exists ledger_lines_member;
alter table public.ledger_lines add constraint ledger_lines_member check ((account in ('2110', '1130')) = (member is not null));
create index if not exists ledger_lines_account_member on public.ledger_lines (account, member) where member is not null;

alter table public.ledger_journals drop constraint if exists ledger_journals_source_check;
alter table public.ledger_journals add constraint ledger_journals_source_check
  check (source in ('topup', 'withdrawal', 'listing_fee', 'store_payment', 'balance_entry', 'stripe', 'bank', 'billing_charge', 'billing_payment'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Accounts, charges, invoices and payments (server only: members and staff read them through the functions below)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.billing_accounts (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references public.profiles(id),
  -- new: a way to pay saved, not asked yet; asked: waiting for our team; open: on; declined; closed
  status text not null default 'new' check (status in ('new', 'asked', 'open', 'declined', 'closed')),
  hold text check (hold in ('overdue', 'staff')),           -- on hold: nothing new goes on it, and its store doesn't renew
  hold_why text check (char_length(hold_why) <= 500),
  held_at timestamptz,
  credit_limit numeric(12,2) check (credit_limit between 0 and 1000000),
  pay_by text check (pay_by in ('direct_debit', 'card')),
  stripe_customer text check (stripe_customer ~ '^[A-Za-z0-9_]{3,255}$'),
  stripe_method text check (stripe_method ~ '^[A-Za-z0-9_]{3,255}$'),
  stripe_mandate text check (stripe_mandate ~ '^[A-Za-z0-9_]{3,255}$'),
  mandate_url text check (char_length(mandate_url) <= 500 and mandate_url ~ '^https://[^\s]{4,}$'),
  method_brand text check (char_length(method_brand) <= 40),  -- a card's brand (visa, mastercard, amex …)
  method_last4 text check (method_last4 ~ '^[0-9]{2,4}$'),
  method_at timestamptz,
  terms_version text check (char_length(terms_version) <= 20),
  asked_at timestamptz,
  opened_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  declined_why text check (char_length(declined_why) <= 500),
  closed_at timestamptz,
  closed_why text check (char_length(closed_why) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists billing_accounts_status on public.billing_accounts (status, asked_at);

create table if not exists public.billing_invoices (
  id bigint generated always as identity primary key,
  account_id bigint not null references public.billing_accounts(id),
  user_id uuid not null references public.profiles(id),
  month date not null check (extract(day from month) = 1),   -- the month it covers
  issued_at timestamptz not null default now(),
  issued_on date not null,                                    -- Brisbane's day it was issued: the 1st
  due_on date not null,                                       -- the 20th (an adjustment note: the day it's issued)
  total numeric(12,2) not null,                               -- GST included; below nothing, an adjustment note
  gst numeric(12,2) not null,
  billed_to jsonb not null default '{}'::jsonb,               -- the business's name, ABN and email as they were
  unique (account_id, month)
);
create index if not exists billing_invoices_user on public.billing_invoices (user_id, id desc);

create table if not exists public.billing_charges (
  id bigint generated always as identity primary key,
  account_id bigint not null references public.billing_accounts(id),
  user_id uuid not null references public.profiles(id),
  -- listing: a listing's fee; upgrade: promoting it later; raised: a higher price band; success_fee: parts sold;
  -- store / store_part / store_setup: a store's month, the rest of a month on a dearer plan, its setup; credit: given back
  kind text not null check (kind in ('listing', 'upgrade', 'raised', 'success_fee', 'store', 'store_part', 'store_setup', 'credit')),
  amount numeric(12,2) not null check (amount <> 0),          -- GST included; a credit below nothing
  gst numeric(12,2) not null,
  fee_account text not null references public.ledger_accounts(code),
  lot_id bigint references public.lots(id) on delete set null,
  store_id bigint references public.stores(id),
  sale_invoice uuid,                                          -- the sale a success fee is for
  plan jsonb,                                                 -- a listing's package and extras; a store's plan and number
  period_start timestamptz,
  period_end timestamptz,
  credits bigint references public.billing_charges(id),      -- a credit: the charge it gives back
  note text check (char_length(note) <= 300),                 -- the listing's title then; a credit's why
  invoice_id bigint references public.billing_invoices(id),
  charged_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  check ((kind = 'credit') = (amount < 0)),
  check ((kind = 'credit') = (credits is not null))
);
create index if not exists billing_charges_account on public.billing_charges (account_id, charged_at) where invoice_id is null;
create index if not exists billing_charges_invoice on public.billing_charges (invoice_id);
create unique index if not exists billing_charges_credit_once on public.billing_charges (credits) where credits is not null;
create unique index if not exists billing_charges_sale_once on public.billing_charges (sale_invoice) where kind = 'success_fee';

create table if not exists public.billing_payments (
  id bigint generated always as identity primary key,
  account_id bigint not null references public.billing_accounts(id),
  user_id uuid not null references public.profiles(id),
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('direct_debit', 'card', 'transfer')),
  status text not null default 'processing' check (status in ('processing', 'paid', 'failed')),
  debit_key text unique,                                      -- auto:<account>:<due day>, or retry:<account>:<when>
  stripe_payment_intent text unique check (stripe_payment_intent ~ '^[A-Za-z0-9_]{3,255}$'),
  bank_line bigint unique references public.bank_lines(id),
  note text check (char_length(note) <= 300),
  failure text check (char_length(failure) <= 300),
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  failed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null
);
create index if not exists billing_payments_account on public.billing_payments (account_id, status);

alter table public.billing_accounts enable row level security;
alter table public.billing_invoices enable row level security;
alter table public.billing_charges enable row level security;
alter table public.billing_payments enable row level security;
revoke all on public.billing_accounts, public.billing_invoices, public.billing_charges, public.billing_payments from anon, authenticated;

-- staff's decisions and the payments they record go in the admin log
do $$
declare t text;
begin
  foreach t in array array['billing_accounts', 'billing_payments'] loop
    execute format('drop trigger if exists zz_audit_admin on public.%I', t);
    execute format('create trigger zz_audit_admin after insert or update or delete on public.%I for each row execute function public.audit_admin_write(%L)', t, 'id');
  end loop;
end $$;

-- a store paid for on the account (its months renewed by the clock) or by card (Stripe's subscription)
alter table public.store_private add column if not exists billing text not null default 'card' check (billing in ('card', 'account'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Small helpers
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.billing_setting(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>p_key)::numeric from settings where key = 'billing'), p_default)
$$;

-- "$1,234.50", or "$1,234" when it's whole dollars
create or replace function public.billing_money(p numeric) returns text
language sql immutable set search_path = public as $$
  select case when p < 0 then '-' else '' end || '$' || case when abs(p) = trunc(abs(p)) then to_char(abs(p), 'FM999,999,990') else to_char(abs(p), 'FM999,999,990.00') end
$$;

create or replace function public.billing_number(p_id bigint) returns text
language sql immutable set search_path = public as $$ select 'INV-' || lpad(p_id::text, 5, '0') $$;

-- how the account pays, in a sentence: "your bank account ending 3456", "your Visa ending 4242" (methodWords() in
-- src/lib/billing.ts says the same)
create or replace function public.billing_method_words(a public.billing_accounts) returns text
language sql immutable set search_path = public as $$
  select case when a.pay_by = 'direct_debit' then 'your bank account' || coalesce(' ending ' || a.method_last4, '')
              when a.pay_by = 'card' then 'your ' || case lower(coalesce(a.method_brand, '')) when 'amex' then 'American Express' when 'mastercard' then 'Mastercard'
                when 'visa' then 'Visa' when 'diners' then 'Diners Club' when 'jcb' then 'JCB' when 'unionpay' then 'UnionPay' else 'card' end
                || coalesce(' ending ' || a.method_last4, '')
              else 'your account' end
$$;

-- Where an account stands (each invoice and payment as it is now): what's been invoiced, paid, on its way and not yet
-- invoiced; what's owing on invoices; what's due now (invoices due today or before, less what's paid or on its way);
-- what's overdue (due more than hold_days ago); and how much more can go on it before its limit.
create or replace function public.billing_numbers(p_account bigint, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with a as (select * from billing_accounts where id = p_account),
  d as (select (p_now at time zone 'Australia/Brisbane')::date today, billing_setting('hold_days', 3)::int hold),
  n as (
    select coalesce((select sum(i.total) from billing_invoices i where i.account_id = p_account), 0) invoiced,
           coalesce((select sum(i.total) from billing_invoices i, d where i.account_id = p_account and i.due_on <= d.today), 0) due,
           coalesce((select sum(i.total) from billing_invoices i, d where i.account_id = p_account and (i.total < 0 or i.due_on < d.today - d.hold)), 0) late,
           coalesce((select sum(p.amount) from billing_payments p where p.account_id = p_account and p.status = 'paid'), 0) paid,
           coalesce((select sum(p.amount) from billing_payments p where p.account_id = p_account and p.status = 'processing'), 0) pending,
           coalesce((select sum(c.amount) from billing_charges c where c.account_id = p_account and c.invoice_id is null), 0) unbilled
  )
  select jsonb_build_object('invoiced', n.invoiced, 'paid', n.paid, 'pending', n.pending, 'unbilled', n.unbilled,
    'owing', n.invoiced - n.paid, 'due', greatest(n.due - n.paid - n.pending, 0), 'overdue', greatest(n.late - n.paid - n.pending, 0),
    'exposure', n.invoiced - n.paid + n.unbilled, 'limit', a.credit_limit,
    'room', case when a.credit_limit is null then null else a.credit_limit - (n.invoiced - n.paid + n.unbilled) end)
  from n, a
$$;

-- monthly invoicing is on for this member: what they buy can go on their account
create or replace function public.billing_on(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from billing_accounts where user_id = p_user and status = 'open')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Charging the account, and giving a charge back
-- ---------------------------------------------------------------------------------------------------------------------
-- Whether this much more can go on a member's account now: open, not on hold, within its limit. The account's id.
create or replace function public.billing_check(p_user uuid, p_amount numeric) returns bigint
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_room numeric;
begin
  select * into a from billing_accounts where user_id = p_user for update;
  if not found or a.status <> 'open' then raise exception 'billing_off'; end if;
  if a.hold is not null then raise exception 'billing_hold'; end if;
  v_room := (billing_numbers(a.id)->>'room')::numeric;
  if v_room is not null and p_amount > v_room then
    raise exception 'billing:That would take your account over its limit of %. Pay what''s owing first, or call us about a higher limit.', billing_money(a.credit_limit);
  end if;
  return a.id;
end $$;

-- A charge on an open account. Refused on hold, or over its limit, unless it's for something already agreed (forced: a
-- store's next month, the success fee on a sale). Its GST is a tenth of it, to the cent; the ledger posts it at once.
create or replace function public.billing_charge(p_user uuid, p_kind text, p_amount numeric, p_fee_account text, p_note text,
  p_lot bigint default null, p_store bigint default null, p_plan jsonb default null, p_sale uuid default null,
  p_start timestamptz default null, p_end timestamptz default null, p_force boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_id bigint;
begin
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then raise exception 'invalid_amount'; end if;
  if not coalesce(p_force, false) then perform billing_check(p_user, p_amount); end if;
  select * into a from billing_accounts where user_id = p_user for update;
  if not found or a.status <> 'open' then raise exception 'billing_off'; end if;
  insert into billing_charges (account_id, user_id, kind, amount, gst, fee_account, lot_id, store_id, sale_invoice, plan, period_start, period_end, note)
  values (a.id, p_user, p_kind, p_amount, round(p_amount / 11, 2), p_fee_account, p_lot, p_store, p_sale, p_plan, p_start, p_end, left(p_note, 300))
  returning id into v_id;
  return v_id;
end $$;

-- Gives a charge back (once), whole or part: a credit on the same account, for the same fee. On the account's next
-- invoice, or an adjustment note of its own when credits outweigh the month.
create or replace function public.billing_credit(p_charge bigint, p_why text, p_amount numeric default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare c billing_charges%rowtype; v_id bigint; v_amount numeric;
begin
  select * into c from billing_charges where id = p_charge;
  if not found or c.kind = 'credit' then raise exception 'billing_no_charge'; end if;
  perform 1 from billing_accounts where id = c.account_id for update;
  select id into v_id from billing_charges where credits = p_charge;
  if v_id is not null then return v_id; end if;
  v_amount := least(coalesce(p_amount, c.amount), c.amount);
  if v_amount <= 0 then raise exception 'invalid_amount'; end if;
  insert into billing_charges (account_id, user_id, kind, amount, gst, fee_account, lot_id, store_id, sale_invoice, plan, credits, note, created_by)
  values (c.account_id, c.user_id, 'credit', -v_amount, -round(v_amount / 11, 2), c.fee_account, c.lot_id, c.store_id, null, c.plan, c.id,
          left(nullif(btrim(coalesce(p_why, '')), ''), 300), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The books: a charge when it's made, a payment when it's in; the listing fee or store payment a charge records isn't
--    posted again
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ledger_billing_charge(c public.billing_charges) returns bigint
language plpgsql security definer set search_path = public as $$
begin
  return ledger_post('billing_charge', c.id::text, 'posted', c.charged_at, c.user_id, c.lot_id,
    left('On account: ' || case c.kind when 'listing' then 'listing fee' when 'upgrade' then 'listing upgrade' when 'raised' then 'higher price band'
      when 'success_fee' then 'success fee' when 'store' then 'store month' when 'store_part' then 'store, the rest of the month'
      when 'store_setup' then 'store setup' else 'given back' end
      || coalesce(', listing ' || c.lot_id, '') || coalesce(', store ' || c.store_id, ''), 300),
    jsonb_build_array(ledger_line('1130', c.amount, c.user_id), ledger_line(c.fee_account, -(c.amount - c.gst)), ledger_line('2200', -c.gst)));
end $$;

create or replace function public.ledger_billing_payment(p public.billing_payments) returns bigint
language plpgsql security definer set search_path = public as $$
begin
  if p.status <> 'paid' then return null; end if;
  return ledger_post('billing_payment', p.id::text, 'paid', coalesce(p.paid_at, now()), p.user_id, null,
    'Account paid ' || case p.method when 'direct_debit' then 'by direct debit' when 'card' then 'by card' else 'by bank transfer' end,
    jsonb_build_array(ledger_line(case when p.method = 'transfer' then '1120' else '1110' end, p.amount), ledger_line('1130', -p.amount, p.user_id)));
end $$;

create or replace function public.ledger_on_billing_charge() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform ledger_billing_charge(new);
  return null;
end $$;
drop trigger if exists zz_ledger on public.billing_charges;
create trigger zz_ledger after insert on public.billing_charges for each row execute function public.ledger_on_billing_charge();

create or replace function public.ledger_on_billing_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then perform ledger_billing_payment(new); end if;
  return null;
end $$;
drop trigger if exists zz_ledger on public.billing_payments;
create trigger zz_ledger after insert or update of status on public.billing_payments for each row execute function public.ledger_on_billing_payment();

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
    return ledger_post('listing_fee', f.id::text, 'refunded', p_at, f.seller_id, f.lot_id, 'Listing fee refunded to the balance, listing ' || f.lot_id,
      jsonb_build_array(ledger_line('4110', f.amount - f.gst), ledger_line('2200', f.gst), ledger_line('2110', -f.amount, f.seller_id)));
  end if;
  return null;
end $$;

create or replace function public.ledger_store_payment(p public.store_payments, p_event text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_owner uuid := (select owner_id from stores where id = p.store_id); v_ref text := 'ST-' || lpad(p.id::text, 5, '0');
  v_dealer boolean := coalesce(p.plan = any (dealer_tiers()), false);
  v_acct text := case when coalesce(p.plan = any (dealer_tiers()), false) then '4160' else '4120' end;
begin
  if p.amount <= 0 then return null; end if;
  -- on a business's account (migration 82): posted as its charges
  if coalesce(p.stripe_invoice, '') like 'account:%' then return null; end if;
  if p_event = 'paid' then
    return ledger_post('store_payment', p.id::text, 'paid', p_at, v_owner, null,
      case when v_dealer then 'Dealer package ' else 'Store payment ' end || v_ref,
      jsonb_build_array(ledger_line('1110', p.amount), ledger_line(v_acct, -(p.amount - p.gst)), ledger_line('2200', -p.gst)));
  elsif p_event = 'refunded' then
    return ledger_post('store_payment', p.id::text, 'refunded', p_at, v_owner, null,
      case when v_dealer then 'Dealer package refunded ' else 'Store payment refunded ' end || v_ref,
      jsonb_build_array(ledger_line(v_acct, p.amount - p.gst), ledger_line('2200', p.gst), ledger_line('1110', -p.amount)));
  end if;
  return null;
end $$;

-- the daily money check (migration 71's): businesses' accounts are held to their charges and payments, as balances are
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
                or (f.status = 'refunded' and not exists (select 1 from ledger_journals j where j.source = 'listing_fee' and j.ref = f.id::text and j.event = 'refunded'))))
      + (select count(*) from store_payments p where p.amount > 0 and coalesce(p.stripe_invoice, '') not like 'account:%'
           and (not exists (select 1 from ledger_journals j where j.source = 'store_payment' and j.ref = p.id::text and j.event = 'paid')
                or (p.status = 'refunded' and not exists (select 1 from ledger_journals j where j.source = 'store_payment' and j.ref = p.id::text and j.event = 'refunded'))))
      + (select count(*) from balance_entries e
           where (e.kind in ('success_fee', 'adjustment') or (e.kind = 'refund' and e.invoice_id is not null))
             and not exists (select 1 from ledger_journals j where j.source = 'balance_entry' and j.ref = e.id::text and j.event = 'posted'))
      + (select count(*) from billing_charges c
           where not exists (select 1 from ledger_journals j where j.source = 'billing_charge' and j.ref = c.id::text and j.event = 'posted'))
      + (select count(*) from billing_payments x where x.status = 'paid'
           and not exists (select 1 from ledger_journals j where j.source = 'billing_payment' and j.ref = x.id::text and j.event = 'paid'))),
    'journals', (select count(*) from ledger_journals),
    'held', (select coalesce(sum(amount), 0) from balance_entries))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. What goes on the account: listing fees and promotions (the business's choice), a higher price band, the success
--    fee on parts
-- ---------------------------------------------------------------------------------------------------------------------
-- pay_listing_from_balance()'s twin: what's due for the plan goes on the seller's account
create or replace function public.pay_listing_on_account(p_lot bigint, p_plan jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; q jsonb; v_due numeric; v_charge bigint;
begin
  select * into l from lots where id = p_lot for update;
  if not found or v_uid is null or l.seller_id is distinct from v_uid then raise exception 'not_seller'; end if;
  if not is_authenticated(v_uid) then raise exception 'not_authenticated'; end if;
  q := listing_quote(p_lot, p_plan);
  v_due := (q->>'due')::numeric;
  if v_due <= 0 then return apply_listing_plan(p_lot, v_uid, p_plan); end if;
  v_charge := billing_charge(v_uid, case when coalesce((q->>'has_paid')::boolean, false) then 'upgrade' else 'listing' end, v_due, '4110', l.title,
    p_lot => p_lot, p_plan => listing_plan_merge(p_lot, p_plan) || jsonb_build_object('band', listing_lot_band(p_lot)));
  perform record_listing_fee(p_lot, v_uid, v_due, 'account:' || v_charge, p_plan);
  return listing_quote(p_lot, null);
end $$;

-- a higher price band (migration 75's, unchanged but where it's paid from): on the account while monthly invoicing is on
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

-- the success fee on parts sold (migration 50): on the seller's account while monthly invoicing is on, else the balance
create or replace function public.parts_success_fee() returns trigger
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_fee numeric; v_on boolean;
begin
  if new.pay_method <> 'direct' then return null; end if;
  select * into l from lots where id = new.lot_id;
  if l.seller_id is null or not (l.category = any (parts_categories())) then return null; end if;
  v_fee := success_fee_for(new.price);
  if v_fee <= 0 then return null; end if;
  v_on := billing_on(l.seller_id);
  if v_on then
    if exists (select 1 from billing_charges where sale_invoice = new.id and kind = 'success_fee') then return null; end if;
    perform billing_charge(l.seller_id, 'success_fee', v_fee, '4130', l.title, p_lot => l.id, p_sale => new.id, p_force => true);
  else
    insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, note)
    values (l.seller_id, 'success_fee', -v_fee, l.id, new.id, left('Success fee: ' || l.title, 300))
    on conflict do nothing;
  end if;
  perform queue_seller_notice(l.id, 'Success fee: ' || l.title,
    'Your ' || l.title || ' sold for $' || to_char(new.price, 'FM999,990.00') || '. The success fee of $' || to_char(v_fee, 'FM999,990.00')
      || case when v_on then ' has gone on your account, for your next monthly invoice. If the sale falls through, tell us and it comes off.'
              else ' has come off your Tyrebiter balance. If the sale falls through, tell us and it comes back.' end,
    case when v_on then '/account/invoicing' else '/account/balance' end, 'success-fee:' || new.id);
  return null;
end $$;

create or replace function public.parts_success_refund() returns trigger
language plpgsql security definer set search_path = public as $$
declare e balance_entries%rowtype; v_charge bigint;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    select id into v_charge from billing_charges where sale_invoice = new.id and kind = 'success_fee';
    if v_charge is not null then
      perform billing_credit(v_charge, 'the sale fell through');
      return null;
    end if;
    select * into e from balance_entries where invoice_id = new.id and kind = 'success_fee';
    if found then
      insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, note)
      values (e.user_id, 'refund', -e.amount, e.lot_id, e.invoice_id, 'Success fee refunded: the sale fell through')
      on conflict do nothing;
    end if;
  end if;
  return null;
end $$;

-- a refunded listing fee (migration 58): back on the balance, or (on the account) off it
create or replace function public.admin_refund_listing_fee(p_lot bigint, p_reason text) returns numeric
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_balance numeric := 0; v_account numeric := 0; f record;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_reason) < 5 then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- a listing that went live (and stayed up) had what it paid for
  if l.status not in ('draft', 'scheduled', 'cancelled') then raise exception 'refund_live'; end if;
  for f in update listing_fees set status = 'refunded', refunded_at = now(), reason = v_reason
            where lot_id = p_lot and status = 'paid' and kind = 'fee' and amount > 0
           returning seller_id, amount, stripe_payment_intent
  loop
    if coalesce(f.stripe_payment_intent, '') like 'account:%' then
      perform billing_credit(substr(f.stripe_payment_intent, 9)::bigint, v_reason);
      v_account := v_account + f.amount;
    else
      insert into balance_entries (user_id, kind, amount, lot_id, note, created_by)
      values (f.seller_id, 'refund', f.amount, p_lot, left('Listing fee refunded: ' || l.title, 300), auth.uid());
      v_balance := v_balance + f.amount;
    end if;
  end loop;
  if v_balance + v_account = 0 then raise exception 'nothing_to_refund'; end if;
  perform queue_notice(l.seller_id, 'account', 'We''ve refunded your listing fee',
    case when v_balance > 0 then 'We''ve put $' || to_char(v_balance, 'FM999,999,990.00') || ' back on your Tyrebiter balance' else '' end
    || case when v_balance > 0 and v_account > 0 then ', and taken ' else case when v_account > 0 then 'We''ve taken ' else '' end end
    || case when v_account > 0 then '$' || to_char(v_account, 'FM999,999,990.00') || ' off your account' else '' end
    || ' for listing #' || p_lot || ' (' || l.title || '). Why: '
    || v_reason || case when v_reason ~ '[.!?]$' then '' else '.' end,
    case when v_account > 0 and v_balance = 0 then '/account/invoicing' else '/account/balance' end,
    'fee-refund:' || p_lot || ':' || floor(extract(epoch from now()))::bigint);
  return v_balance + v_account;
end $$;
revoke all on function public.admin_refund_listing_fee(bigint, text) from public, anon;
grant execute on function public.admin_refund_listing_fee(bigint, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. A store's months on the account: started, renewed by the clock, a dearer plan's rest of the month, moved off
--    Stripe's subscription when the account opens, and ended when it closes
-- ---------------------------------------------------------------------------------------------------------------------
-- a store's month recorded (migration 75's): one on the account says it's on the monthly invoice (migration 82)
create or replace function public.record_store_payment(p_store bigint, p_amount numeric, p_invoice text, p_start timestamptz, p_end timestamptz,
  p_customer text default null, p_subscription text default null, p_part boolean default false) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; s stores%rowtype; pv store_private%rowtype;
begin
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select id into v_id from store_payments where stripe_invoice = p_invoice;
  if v_id is not null then return v_id; end if;
  -- a cheaper plan waiting for this month starts with its payment
  select * into pv from store_private where store_id = p_store;
  if pv.next_from is not null and not coalesce(p_part, false) and p_start >= pv.next_from - interval '1 hour' then
    perform dealer_plan_due(p_store);
    select * into pv from store_private where store_id = p_store;
  end if;
  insert into store_payments (store_id, amount, gst, period_start, period_end, stripe_invoice, plan, listing_limit, part)
  values (p_store, p_amount, round(p_amount / 11, 2), p_start, p_end, p_invoice, coalesce(pv.plan, 'store'), pv.listing_limit, coalesce(p_part, false))
  returning id into v_id;
  -- a few days' grace past the month, for the next payment to come through
  update stores set status = case when status = 'suspended' then status else 'active' end,
         paid_until = greatest(coalesce(paid_until, now()), coalesce(p_end, now() + interval '1 month') + interval '3 days'), updated_at = now()
   where id = p_store;
  update store_private set stripe_customer = coalesce(p_customer, stripe_customer), stripe_subscription = coalesce(p_subscription, stripe_subscription), cancel_at = null,
         billing = case when p_invoice like 'account:%' then 'account' else 'card' end
   where store_id = p_store;
  if s.paid_until is null then
    perform queue_notice(s.owner_id, 'seller', 'Your store is live', 'Your store, ' || s.name || ', is live at tyrebiter.com.au/stores/' || s.slug
      || case when coalesce(pv.plan, 'store') <> 'store' then '. Your ' || initcap(pv.plan) || ' dealer package covers ' || pv.listing_limit
              || ' listings at once, with no listing fee' else '' end
      || '. Your listings show there, with your branding. '
      || case when p_invoice like 'account:%' then 'It''s on your account, for your next monthly invoice.' else 'Your tax invoice is on your store page.' end,
      '/stores/' || s.slug, 'store-live:' || p_store);
  end if;
  return v_id;
end $$;

-- Starts a store's months on the owner's account: the first month (and a store on its own pays its setup with it) goes
-- on, and the store is live. A store already paid for that was cancelled carries on instead, with nothing charged.
create or replace function public.billing_store_start(p_store bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype; v_plan text; v_limit int; v_price numeric; v_setup numeric := 0;
  v_month bigint; v_now timestamptz := now(); v_end timestamptz := now() + interval '1 month'; v_pay bigint;
begin
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'no_store'; end if;
  if s.status = 'suspended' then raise exception 'store_suspended'; end if;
  if s.approval is distinct from 'approved' then raise exception 'store_not_approved'; end if;
  select * into pv from store_private where store_id = p_store for update;
  if pv.billing = 'account' and s.paid_until > now() then
    update store_private set cancel_at = null where store_id = p_store;
    return jsonb_build_object('live', true, 'charged', 0);
  end if;
  v_plan := case when pv.plan = any (dealer_tiers()) then pv.plan else 'store' end;
  v_limit := case when v_plan = 'store' then null else pv.listing_limit end;
  v_price := store_plan_price(v_plan, v_limit);
  if v_plan = 'store' and not exists (select 1 from store_payments where store_id = p_store) then
    v_setup := coalesce((select (value->>'store_setup')::numeric from settings where key = 'selling'), 0);
  end if;
  perform billing_check(s.owner_id, v_price + v_setup);
  v_month := billing_charge(s.owner_id, 'store', v_price, case when v_plan = 'store' then '4120' else '4160' end, s.name,
    p_store => p_store, p_plan => jsonb_build_object('plan', v_plan, 'limit', v_limit), p_start => v_now, p_end => v_end, p_force => true);
  if v_setup > 0 then
    perform billing_charge(s.owner_id, 'store_setup', v_setup, '4120', s.name, p_store => p_store, p_force => true);
  end if;
  update store_private set billing = 'account' where store_id = p_store;
  v_pay := record_store_payment(p_store, v_price + v_setup, 'account:' || v_month, v_now, v_end, null, 'account:' || p_store, false);
  if v_setup > 0 then update store_payments set setup = v_setup where id = v_pay; end if;
  return jsonb_build_object('live', true, 'charged', v_price + v_setup);
end $$;

-- A dearer plan while a month runs, on the account: the rest of the month goes on first (refused on hold or over the
-- limit, so nothing changes), then the plan (store_plan_change()), then the payment's record. Cheaper, or keeping the
-- plan it has: the plan only, as store_plan_change() does it.
create or replace function public.billing_store_change(p_store bigint, p_plan text, p_limit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype; d jsonb; r jsonb; v_until timestamptz; v_share numeric; v_amount numeric; v_charge bigint;
  v_lim int := case when p_plan = 'store' then null else p_limit end;
begin
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'no_store'; end if;
  select * into pv from store_private where store_id = p_store for update;
  if pv.billing <> 'account' then raise exception 'plan_not_paying'; end if;
  d := store_plan_change(p_store, p_plan, v_lim, true);
  if d->>'when' = 'now' then
    v_until := (d->>'until')::timestamptz;
    v_share := least(greatest(extract(epoch from (v_until - now())) / (30 * 86400), 0), 1);
    v_amount := round(((d->>'price')::numeric - (d->>'from_price')::numeric) * v_share, 2);
    if v_amount > 0 then
      v_charge := billing_charge(s.owner_id, 'store_part', v_amount, case when p_plan = 'store' then '4120' else '4160' end, s.name,
        p_store => p_store, p_plan => jsonb_build_object('plan', p_plan, 'limit', v_lim), p_start => now(), p_end => v_until);
    end if;
  end if;
  r := store_plan_change(p_store, p_plan, v_lim, false);
  if v_charge is not null then
    perform record_store_payment(p_store, v_amount, 'account:' || v_charge, now(), v_until, null, 'account:' || p_store, true);
  end if;
  return r || jsonb_build_object('charged', coalesce(v_amount, 0));
end $$;

-- A store paid by card moves onto the account: Stripe's subscription has been told to stop when its month ends, and
-- the clock renews it on the account from then.
create or replace function public.billing_store_move(p_store bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update store_private set billing = 'account', stripe_subscription = 'account:' || p_store, cancel_at = null
   where store_id = p_store and billing = 'card';
  return found;
end $$;

-- The account closed or was declined: its store isn't renewed on it; it stays up to the end of the month paid for.
create or replace function public.billing_store_stop(p_user uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_store bigint; v_until timestamptz;
begin
  select s.id, greatest(coalesce(s.paid_until, now()) - interval '3 days', now()) into v_store, v_until
    from stores s join store_private p on p.store_id = s.id
   where s.owner_id = p_user and p.billing = 'account' and p.cancel_at is null;
  if v_store is null then return false; end if;
  return store_cancelled('account:' || v_store, v_until);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The month's invoice: on the 1st, one for each account, of its charges up to then (a straggler that was still being
--    made as the invoice was issued goes on the next); due on the 20th, or (an adjustment note) straight away
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.billing_issue(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare v_start date := date_trunc('month', p_now at time zone 'Australia/Brisbane')::date;
  v_month date := (date_trunc('month', p_now at time zone 'Australia/Brisbane') - interval '1 month')::date;
  v_cut timestamptz := v_start::timestamp at time zone 'Australia/Brisbane';
  v_due date; a billing_accounts%rowtype; p profiles%rowtype; v_id bigint; v_total numeric; v_gst numeric; v_n int := 0; v_no text;
begin
  v_due := v_start + (least(greatest(billing_setting('due_day', 20)::int, 2), 28) - 1);
  for a in select x.* from billing_accounts x
            where exists (select 1 from billing_charges c where c.account_id = x.id and c.invoice_id is null and c.charged_at < v_cut)
              and not exists (select 1 from billing_invoices i where i.account_id = x.id and i.month = v_month)
            order by x.id
  loop
    select * into a from billing_accounts where id = a.id for update;
    continue when exists (select 1 from billing_invoices i where i.account_id = a.id and i.month = v_month);
    select * into p from profiles where id = a.user_id;
    insert into billing_invoices (account_id, user_id, month, issued_on, due_on, total, gst, billed_to)
    values (a.id, a.user_id, v_month, v_start, v_due, 0, 0,
            jsonb_strip_nulls(jsonb_build_object('company_name', p.company_name, 'first_name', p.first_name, 'last_name', p.last_name, 'abn', p.abn, 'email', p.email)))
    returning id into v_id;
    update billing_charges set invoice_id = v_id where account_id = a.id and invoice_id is null and charged_at < v_cut;
    select coalesce(sum(amount), 0), coalesce(sum(gst), 0) into v_total, v_gst from billing_charges where invoice_id = v_id;
    update billing_invoices set total = v_total, gst = v_gst, due_on = case when v_total < 0 then v_start else v_due end where id = v_id;
    v_no := billing_number(v_id);
    perform queue_notice(a.user_id, 'account',
      case when v_total < 0 then 'Your Tyrebiter adjustment note for ' else 'Your Tyrebiter invoice for ' end || trim(to_char(v_month, 'FMMonth YYYY')),
      case when v_total > 0 then
        'Your invoice ' || v_no || ' for ' || trim(to_char(v_month, 'FMMonth YYYY')) || ' is ' || billing_money(v_total) || ' (including GST), due on '
        || trim(to_char(v_due, 'FMDay FMDD FMMonth')) || '. We''ll take it from ' || billing_method_words(a) || ' that day, unless it''s paid before then. '
        || 'To pay it sooner, pay by card on Monthly invoicing, or by bank transfer with ' || v_no || ' as the reference.'
      when v_total < 0 then
        'Your adjustment note ' || v_no || ' for ' || trim(to_char(v_month, 'FMMonth YYYY')) || ' takes ' || billing_money(-v_total)
        || ' (including GST) off what you owe. It comes off your next invoice.'
      else
        'Your invoice ' || v_no || ' for ' || trim(to_char(v_month, 'FMMonth YYYY')) || ' comes to nothing, so there''s nothing to pay.' end
      || ' It''s on your Monthly invoicing page.',
      '/account/invoicing', 'billing-invoice:' || v_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Paying it: the direct debit or card on the due day, a payment by card or bank transfer, and one that didn't go
--    through
-- ---------------------------------------------------------------------------------------------------------------------
-- The debits to make (from 9 am on the due day, as the API's clock asks): each account owing on invoices due by today,
-- once a due day, with what's on its way counted; and any made here whose call to Stripe never finished (its key makes
-- the call again the same payment).
create or replace function public.billing_debits_due(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_today date := (p_now at time zone 'Australia/Brisbane')::date; v_due numeric; v_day date; v_id bigint;
  v_out jsonb := '[]'::jsonb;
begin
  for a in select * from billing_accounts where status in ('open', 'closed') and stripe_method is not null and pay_by is not null order by id loop
    v_due := (billing_numbers(a.id, p_now)->>'due')::numeric;
    continue when v_due <= 0;
    select max(due_on) into v_day from billing_invoices where account_id = a.id and due_on <= v_today and total > 0;
    continue when v_day is null;
    insert into billing_payments (account_id, user_id, amount, method, status, debit_key)
    values (a.id, a.user_id, v_due, a.pay_by, 'processing', 'auto:' || a.id || ':' || v_day)
    on conflict (debit_key) do nothing
    returning id into v_id;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount, 'method', p.method, 'user', p.user_id, 'customer', a2.stripe_customer,
           'payment_method', a2.stripe_method, 'mandate', a2.stripe_mandate) order by p.id), '[]'::jsonb)
    into v_out
    from billing_payments p join billing_accounts a2 on a2.id = p.account_id
   where p.status = 'processing' and p.stripe_payment_intent is null and p.debit_key is not null and p.method in ('direct_debit', 'card')
     and a2.stripe_method is not null and p.created_at > now() - interval '7 days';
  return v_out;
end $$;

-- What Stripe said to a debit: paid (a card), on its way (a direct debit: up to two business days), or not
create or replace function public.billing_debit_result(p_payment bigint, p_intent text, p_status text, p_failure text default null) returns text
language plpgsql security definer set search_path = public as $$
declare p billing_payments%rowtype;
begin
  select * into p from billing_payments where id = p_payment for update;
  if not found then raise exception 'not_found'; end if;
  if p.status <> 'processing' then return p.status; end if;
  if p_intent is not null then update billing_payments set stripe_payment_intent = p_intent where id = p_payment; end if;
  if p_status = 'paid' then return billing_payment_paid(p_payment);
  elsif p_status = 'failed' then return billing_payment_failed(p_payment, p_failure);
  end if;
  return 'processing';
end $$;

-- A payment that's in: recorded once, the business told; a hold for being overdue comes off once nothing is
create or replace function public.billing_payment_paid(p_payment bigint) returns text
language plpgsql security definer set search_path = public as $$
declare p billing_payments%rowtype; a billing_accounts%rowtype;
begin
  select * into p from billing_payments where id = p_payment for update;
  if not found then raise exception 'not_found'; end if;
  if p.status = 'paid' then return 'paid'; end if;
  update billing_payments set status = 'paid', paid_at = now(), failed_at = null, failure = null where id = p_payment;
  select * into a from billing_accounts where id = p.account_id for update;
  perform queue_notice(p.user_id, 'account', 'Thanks: we''ve received your payment',
    'We''ve received ' || billing_money(p.amount) || ' for your Tyrebiter account' || case p.method when 'direct_debit' then ' by direct debit'
      when 'card' then ' by card' else ' by bank transfer' end || '. Thanks.', '/account/invoicing', 'billing-paid:' || p.id);
  perform billing_release(a.id);
  return 'paid';
end $$;

create or replace function public.billing_payment_failed(p_payment bigint, p_failure text) returns text
language plpgsql security definer set search_path = public as $$
declare p billing_payments%rowtype; v_hold date;
begin
  select * into p from billing_payments where id = p_payment for update;
  if not found then raise exception 'not_found'; end if;
  if p.status <> 'processing' then return p.status; end if;
  update billing_payments set status = 'failed', failed_at = now(), failure = left(coalesce(nullif(btrim(p_failure), ''), 'Declined'), 300) where id = p_payment;
  v_hold := (now() at time zone 'Australia/Brisbane')::date + billing_setting('hold_days', 3)::int;
  perform queue_notice(p.user_id, 'account', 'Your payment didn''t go through',
    'Your payment of ' || billing_money(p.amount) || ' for your Tyrebiter account ' || case p.method when 'direct_debit' then 'by direct debit' else 'by card' end
    || ' didn''t go through. Pay it by card on Monthly invoicing, or by bank transfer with your invoice''s number as the reference. '
    || 'If it''s still owing after ' || trim(to_char(v_hold, 'FMDay FMDD FMMonth')) || ', your account goes on hold until it''s paid.',
    '/account/invoicing', 'billing-failed:' || p.id);
  return 'failed';
end $$;

-- A card payment on Stripe's own page (Pay now), or one whose webhook never came: recorded once by its payment intent
create or replace function public.billing_stripe_paid(p_intent text, p_user uuid, p_amount numeric, p_method text default 'card') returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_account bigint;
begin
  select id into v_id from billing_payments where stripe_payment_intent = p_intent;
  if v_id is null then
    select id into v_account from billing_accounts where user_id = p_user;
    if v_account is null then raise exception 'billing_off'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'invalid_amount'; end if;
    insert into billing_payments (account_id, user_id, amount, method, status, stripe_payment_intent)
    values (v_account, p_user, round(p_amount, 2), case when p_method = 'direct_debit' then 'direct_debit' else 'card' end, 'processing', p_intent)
    on conflict (stripe_payment_intent) do nothing
    returning id into v_id;
    if v_id is null then select id into v_id from billing_payments where stripe_payment_intent = p_intent; end if;
  end if;
  perform billing_payment_paid(v_id);
  return v_id;
end $$;

-- A debit Stripe says failed (its webhook, or the clock asking after one still on its way)
create or replace function public.billing_stripe_failed(p_intent text, p_failure text) returns text
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  select id into v_id from billing_payments where stripe_payment_intent = p_intent;
  if v_id is null then return null; end if;
  return billing_payment_failed(v_id, p_failure);
end $$;

-- debits still on their way after five days, for the clock to ask Stripe about
create or replace function public.billing_processing_stale(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'intent', stripe_payment_intent) order by id), '[]'::jsonb)
    from billing_payments where status = 'processing' and stripe_payment_intent is not null and created_at < p_now - interval '5 days'
$$;

-- the hold for being overdue comes off once nothing's overdue
create or replace function public.billing_release(p_account bigint, p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype;
begin
  select * into a from billing_accounts where id = p_account for update;
  if a.hold is distinct from 'overdue' or (billing_numbers(a.id, p_now)->>'overdue')::numeric > 0 then return false; end if;
  update billing_accounts set hold = null, hold_why = null, held_at = null, updated_at = now() where id = a.id;
  if a.status = 'open' then
    perform queue_notice(a.user_id, 'account', 'Monthly invoicing is back on',
      'Thanks: what was owing is paid, and your account is off hold. What you buy can go on it again.', '/account/invoicing',
      'billing-released:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. The clock's sweep: overdue accounts on hold, holds off once paid, and stores' months renewed on the account
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.billing_sweep(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_held int := 0; v_freed int := 0; v_renewed int := 0; v_waiting int := 0; v_over numeric;
  st record; v_start timestamptz; v_end timestamptz; v_plan text; v_limit int; v_price numeric; v_charge bigint; ok boolean;
begin
  -- on hold once something's overdue (due more than hold_days ago, nothing on its way)
  for a in select * from billing_accounts where status in ('open', 'closed') and hold is null order by id loop
    v_over := (billing_numbers(a.id, p_now)->>'overdue')::numeric;
    continue when v_over <= 0;
    update billing_accounts set hold = 'overdue', hold_why = null, held_at = p_now, updated_at = now() where id = a.id and hold is null;
    perform queue_notice(a.user_id, 'account', 'Your account is on hold',
      billing_money(v_over) || ' on your Tyrebiter account is overdue. Until it''s paid, nothing new can go on your account'
      || case when exists (select 1 from stores s join store_private p on p.store_id = s.id where s.owner_id = a.user_id and p.billing = 'account')
              then ' and your store won''t renew' else '' end
      || '. Pay it by card on Monthly invoicing, or by bank transfer with your invoice''s number as the reference.',
      '/account/invoicing', 'billing-held:' || a.id || ':' || floor(extract(epoch from p_now))::bigint);
    v_held := v_held + 1;
  end loop;
  for a in select * from billing_accounts where hold = 'overdue' order by id loop
    if billing_release(a.id, p_now) then v_freed := v_freed + 1; end if;
  end loop;

  -- each store on the account whose month has ended: the next month goes on (a cheaper plan waiting starts with it)
  for st in select s.id, s.owner_id, s.name, s.paid_until from stores s join store_private p on p.store_id = s.id
             where p.billing = 'account' and p.cancel_at is null and s.status = 'active' and s.approval = 'approved'
               and s.paid_until is not null and s.paid_until - interval '3 days' <= p_now
             order by s.id
  loop
    -- within its few days' grace the months follow on; one that lapsed starts its new month now
    v_start := case when st.paid_until > p_now then st.paid_until - interval '3 days' else p_now end;
    v_end := v_start + interval '1 month';
    select billing_on(st.owner_id) and hold is null into ok from billing_accounts where user_id = st.owner_id;
    if not coalesce(ok, false) then
      perform queue_notice(st.owner_id, 'account', 'Your store hasn''t renewed',
        'Your store, ' || st.name || ', couldn''t renew on your account'
        || case when exists (select 1 from billing_accounts where user_id = st.owner_id and hold is not null) then ' while it''s on hold. Pay what''s owing' else '. Call us' end
        || ' and it renews straight away; it stays on show until ' || trim(to_char(st.paid_until at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth')) || '.',
        '/account/invoicing', 'billing-store-waiting:' || st.id || ':' || to_char(v_start at time zone 'Australia/Brisbane', 'YYYY-MM-DD'));
      v_waiting := v_waiting + 1;
      continue;
    end if;
    perform 1 from stores where id = st.id for update;
    -- a cheaper plan waiting for this month starts with it
    if exists (select 1 from store_private where store_id = st.id and next_from is not null and v_start >= next_from - interval '1 hour') then
      perform dealer_plan_due(st.id);
    end if;
    select case when plan = any (dealer_tiers()) then plan else 'store' end, listing_limit into v_plan, v_limit from store_private where store_id = st.id;
    v_limit := case when v_plan = 'store' then null else v_limit end;
    v_price := store_plan_price(v_plan, v_limit);
    v_charge := billing_charge(st.owner_id, 'store', v_price, case when v_plan = 'store' then '4120' else '4160' end, st.name,
      p_store => st.id, p_plan => jsonb_build_object('plan', v_plan, 'limit', v_limit), p_start => v_start, p_end => v_end, p_force => true);
    perform record_store_payment(st.id, v_price, 'account:' || v_charge, v_start, v_end, null, 'account:' || st.id, false);
    v_renewed := v_renewed + 1;
  end loop;
  return jsonb_build_object('held', v_held, 'freed', v_freed, 'renewed', v_renewed, 'waiting', v_waiting);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. The business's side: its page, a way to pay, asking, turning it off
-- ---------------------------------------------------------------------------------------------------------------------
-- each invoice's state, oldest first: payments and adjustment notes pay the oldest invoices first
create or replace function public.billing_invoice_rows(p_account bigint, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with paid as (
    select coalesce((select sum(amount) from billing_payments where account_id = p_account and status = 'paid'), 0)
         + coalesce((select -sum(total) from billing_invoices where account_id = p_account and total < 0), 0) s),
  inv as (
    select i.*, sum(greatest(i.total, 0)) over (order by i.id) cum,
           coalesce(sum(greatest(i.total, 0)) over (order by i.id rows between unbounded preceding and 1 preceding), 0) before
      from billing_invoices i where i.account_id = p_account
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', inv.id, 'number', billing_number(inv.id), 'month', to_char(inv.month, 'YYYY-MM'),
           'issued_on', inv.issued_on, 'due_on', inv.due_on, 'total', inv.total, 'gst', inv.gst,
           'status', case when inv.total < 0 then 'credit' when inv.total = 0 or paid.s >= inv.cum then 'paid' when paid.s > inv.before then 'part'
                          when inv.due_on < (p_now at time zone 'Australia/Brisbane')::date then 'overdue' else 'open' end,
           'owing', case when inv.total <= 0 then 0 else least(greatest(inv.cum - paid.s, 0), inv.total) end) order by inv.id desc), '[]'::jsonb)
    from inv, paid
$$;

-- a charge as the business's page, the invoice and the staff page show it: what it was and when
create or replace function public.billing_charge_row(c public.billing_charges) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'kind', c.kind, 'amount', c.amount, 'gst', c.gst, 'at', c.charged_at, 'lot_id', c.lot_id,
    'title', coalesce((select l.title from lots l where l.id = c.lot_id), c.note), 'store', (select s.name from stores s where s.id = c.store_id),
    'plan', c.plan, 'start', c.period_start, 'end', c.period_end, 'note', c.note,
    'of', case when c.credits is not null then (select jsonb_build_object('kind', o.kind, 'title', coalesce((select l.title from lots l where l.id = o.lot_id), o.note),
            'lot_id', o.lot_id, 'plan', o.plan, 'at', o.charged_at, 'store', (select s.name from stores s where s.id = o.store_id)) from billing_charges o where o.id = c.credits) end)
$$;

create or replace function public.my_invoicing() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); p profiles%rowtype; a billing_accounts%rowtype; v_store jsonb;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where id = v_uid;
  select * into a from billing_accounts where user_id = v_uid;
  select jsonb_build_object('name', s.name, 'billing', pv.billing, 'live', store_live(s), 'paid_until', s.paid_until, 'stopping', pv.cancel_at is not null)
    into v_store from stores s join store_private pv on pv.store_id = s.id where s.owner_id = v_uid;
  return jsonb_build_object(
    'business', p.company_name is not null and btrim(p.company_name) <> '' and abn_ok(p.abn),
    'company_name', p.company_name, 'abn', p.abn, 'authenticated', p.authenticated_at is not null,
    'limit_default', billing_setting('limit', 3000), 'due_day', billing_setting('due_day', 20), 'hold_days', billing_setting('hold_days', 3),
    'store', v_store,
    'account', case when a.id is null then null else jsonb_build_object('status', a.status, 'hold', a.hold, 'hold_why', a.hold_why,
      'limit', a.credit_limit, 'pay_by', a.pay_by, 'brand', a.method_brand, 'last4', a.method_last4, 'mandate_url', a.mandate_url,
      'method_at', a.method_at, 'asked_at', a.asked_at, 'opened_at', a.opened_at, 'declined_why', a.declined_why, 'closed_at', a.closed_at,
      'closed_why', a.closed_why) end,
    'numbers', case when a.id is null then null else billing_numbers(a.id) end,
    'unbilled', coalesce((select jsonb_agg(billing_charge_row(c) order by c.charged_at desc, c.id desc) from billing_charges c
                           where c.account_id = a.id and c.invoice_id is null), '[]'::jsonb),
    'invoices', case when a.id is null then '[]'::jsonb else billing_invoice_rows(a.id) end,
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'method', x.method, 'status', x.status,
                           'at', coalesce(x.paid_at, x.failed_at, x.created_at), 'failure', x.failure) order by x.id desc)
                           from (select * from billing_payments where account_id = a.id order by id desc limit 24) x), '[]'::jsonb));
end $$;

-- the API, after Stripe has saved a way to pay (its own page: a bank account with the Direct Debit Request, or a card)
create or replace function public.billing_method_saved(p_user uuid, p_pay_by text, p_customer text, p_method text, p_mandate text,
  p_mandate_url text, p_brand text, p_last4 text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_changed boolean;
begin
  if p_pay_by not in ('direct_debit', 'card') then raise exception 'billing_no_method'; end if;
  insert into billing_accounts (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into a from billing_accounts where user_id = p_user for update;
  v_changed := a.stripe_method is not null and a.stripe_method is distinct from p_method;
  update billing_accounts set pay_by = p_pay_by, stripe_customer = p_customer, stripe_method = p_method, stripe_mandate = nullif(p_mandate, ''),
         mandate_url = nullif(p_mandate_url, ''), method_brand = nullif(left(p_brand, 40), ''), method_last4 = nullif(p_last4, ''), method_at = now(),
         updated_at = now()
   where id = a.id
  returning * into a;
  if v_changed and a.status = 'open' then
    perform queue_notice(p_user, 'account', 'How your invoices are paid has changed',
      'From now, your monthly invoices are taken from ' || billing_method_words(a) || ' on the day they''re due.', '/account/invoicing',
      'billing-method:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return jsonb_build_object('ok', true, 'status', a.status);
end $$;

-- the Stripe customer a member's way to pay is saved under, once made
create or replace function public.billing_customer_of(p_user uuid) returns text
language sql stable security definer set search_path = public as $$ select stripe_customer from billing_accounts where user_id = p_user $$;

-- a business asks: its business details (a name and a valid ABN), authenticated, a way to pay saved, the terms agreed
create or replace function public.billing_ask(p_version text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); p profiles%rowtype; a billing_accounts%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where id = v_uid;
  if p.suspended or p.deleted_at is not null then raise exception 'account_suspended'; end if;
  if p.company_name is null or btrim(p.company_name) = '' or not abn_ok(p.abn) then raise exception 'billing_business'; end if;
  if p.authenticated_at is null then raise exception 'not_authenticated'; end if;
  if p_version is null or char_length(p_version) > 20 or p_version !~ '^[0-9-]{8,20}$' then raise exception 'terms_outdated'; end if;
  select * into a from billing_accounts where user_id = v_uid for update;
  if not found or a.stripe_method is null then raise exception 'billing_no_method'; end if;
  if a.status = 'asked' then raise exception 'billing_asked'; end if;
  if a.status = 'open' then raise exception 'billing_open'; end if;
  update billing_accounts set status = 'asked', asked_at = now(), terms_version = p_version, declined_why = null, closed_why = null, updated_at = now()
   where id = a.id;
  perform queue_notice(v_uid, 'account', 'We''ve got your request for monthly invoicing',
    'Thanks: our team will check it and let you know, usually within a business day. Until then, pay for things as you do now.',
    '/account/invoicing', 'billing-asked:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  return jsonb_build_object('ok', true, 'status', 'asked');
end $$;

-- the business turns it off: nothing new goes on it; what's on it is invoiced as usual, and its store isn't renewed on it
create or replace function public.billing_close() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); a billing_accounts%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into a from billing_accounts where user_id = v_uid for update;
  if not found or a.status not in ('asked', 'open') then raise exception 'billing_off'; end if;
  update billing_accounts set status = 'closed', closed_at = now(), closed_why = null, updated_at = now() where id = a.id;
  perform billing_store_stop(v_uid);
  perform queue_notice(v_uid, 'account', 'Monthly invoicing is off',
    'You''ve turned monthly invoicing off. Anything already on your account goes on your next invoice, and is taken on its due day as usual. '
    || 'From now, pay for things from your balance or by card.', '/account/invoicing', 'billing-closed:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  return jsonb_build_object('ok', true, 'status', 'closed');
end $$;

-- The monthly invoice something put on the account is on (its number, once it's issued), for the business that put it
-- there: a listing fee's or a store payment's marker ("account:<charge>")
create or replace function public.billing_invoice_of(p_marker text) returns text
language sql stable security definer set search_path = public as $$
  select billing_number(c.invoice_id) from billing_charges c
   where c.id = case when p_marker ~ '^account:[0-9]{1,18}$' then substr(p_marker, 9)::bigint end
     and c.user_id = auth.uid() and c.invoice_id is not null
$$;

-- An invoice as its PDF shows it: its own business's, or any for staff
create or replace function public.billing_invoice_doc(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i billing_invoices%rowtype; a billing_accounts%rowtype;
begin
  select * into i from billing_invoices where id = p_id;
  if not found or (i.user_id is distinct from auth.uid() and not is_admin()) then raise exception 'not_found'; end if;
  select * into a from billing_accounts where id = i.account_id;
  return jsonb_build_object('id', i.id, 'number', billing_number(i.id), 'month', to_char(i.month, 'YYYY-MM'), 'issued_on', i.issued_on, 'due_on', i.due_on,
    'total', i.total, 'gst', i.gst, 'billed_to', i.billed_to, 'pay_by', a.pay_by, 'brand', a.method_brand, 'last4', a.method_last4,
    'status', (select x->>'status' from jsonb_array_elements(billing_invoice_rows(i.account_id)) x where (x->>'id')::bigint = i.id),
    'lines', coalesce((select jsonb_agg(billing_charge_row(c) order by c.charged_at, c.id) from billing_charges c where c.invoice_id = i.id), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 12. Staff: the accounts, deciding, limits, holds, closing, and a payment that came another way
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_billing_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(x order by x->>'rank', x->>'asked_at', (x->>'id')::bigint) from (
    select jsonb_build_object('id', a.id, 'status', a.status, 'hold', a.hold, 'limit', a.credit_limit, 'pay_by', a.pay_by, 'last4', a.method_last4,
      'brand', a.method_brand, 'asked_at', a.asked_at, 'opened_at', a.opened_at, 'member', (select m.name from member_names m where m.user_id = p.id), 'name', btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
      'company_name', p.company_name, 'abn', p.abn, 'email', p.email, 'user_id', a.user_id, 'numbers', billing_numbers(a.id),
      'rank', case when a.status = 'asked' then '1' when a.hold is not null then '2' when a.status = 'open' then '3' else '4' end) x
      from billing_accounts a join profiles p on p.id = a.user_id
     where a.status <> 'new') y(x)), '[]'::jsonb);
end $$;

create or replace function public.admin_billing_account(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a billing_accounts%rowtype; p profiles%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from billing_accounts where id = p_id;
  if not found then raise exception 'not_found'; end if;
  select * into p from profiles where id = a.user_id;
  return jsonb_build_object('account', to_jsonb(a) - 'stripe_customer' - 'stripe_method' - 'stripe_mandate',
    'member', jsonb_build_object('id', p.id, 'member_name', (select m.name from member_names m where m.user_id = p.id), 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email,
      'company_name', p.company_name, 'abn', p.abn, 'authenticated', p.authenticated_at is not null, 'suspended', p.suspended, 'joined', p.created_at,
      'balance', balance_of(p.id)),
    'numbers', billing_numbers(a.id), 'invoices', billing_invoice_rows(a.id),
    'unbilled', coalesce((select jsonb_agg(billing_charge_row(c) order by c.charged_at desc, c.id desc) from billing_charges c where c.account_id = a.id and c.invoice_id is null), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'method', x.method, 'status', x.status, 'note', x.note,
      'at', coalesce(x.paid_at, x.failed_at, x.created_at), 'failure', x.failure) order by x.id desc) from billing_payments x where x.account_id = a.id), '[]'::jsonb),
    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'billing', pv.billing, 'plan', pv.plan, 'listing_limit', pv.listing_limit,
      'paid_until', s.paid_until, 'stopping', pv.cancel_at is not null, 'card', pv.billing = 'card' and pv.stripe_subscription is not null and pv.stripe_subscription not like 'test_%')
      from stores s join store_private pv on pv.store_id = s.id where s.owner_id = a.user_id));
end $$;

-- approve (with a limit), decline (why), change the limit, hold (why), release, close (why). Approving says whether the
-- business has a store paid by card for the API to move onto the account.
create or replace function public.admin_billing(p_id bigint, p_action text, p_limit numeric default null, p_why text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_why text := left(btrim(coalesce(p_why, '')), 500); v_store bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from billing_accounts where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_action in ('approve', 'limit') and (p_limit is null or p_limit < 100 or p_limit > 100000 or p_limit <> round(p_limit)) then raise exception 'billing_limit_value'; end if;
  if p_action in ('decline', 'hold', 'close') and char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  if p_action = 'approve' then
    if a.status <> 'asked' then raise exception 'billing_status'; end if;
    update billing_accounts set status = 'open', credit_limit = p_limit, opened_at = now(), decided_at = now(), decided_by = auth.uid(), declined_why = null,
           closed_at = null, closed_why = null, updated_at = now() where id = a.id;
    perform queue_notice(a.user_id, 'account', 'Monthly invoicing is on',
      'Your business can now be invoiced monthly. Your store''s months, the success fee on parts you sell and any higher price band go on your account, '
      || 'and you can put listing fees and promotions on it when you pay for them. Your limit is ' || billing_money(p_limit)
      || '. We''ll invoice you on the 1st for the month before, due on the 20th, and take it from ' || billing_method_words(a) || ' that day.',
      '/account/invoicing', 'billing-open:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
    select s.id into v_store from stores s join store_private pv on pv.store_id = s.id
     where s.owner_id = a.user_id and pv.billing = 'card' and pv.stripe_subscription is not null and pv.cancel_at is null and s.paid_until > now();
  elsif p_action = 'decline' then
    if a.status <> 'asked' then raise exception 'billing_status'; end if;
    update billing_accounts set status = 'declined', declined_why = v_why, decided_at = now(), decided_by = auth.uid(), updated_at = now() where id = a.id;
    perform queue_notice(a.user_id, 'account', 'About monthly invoicing',
      'We can''t offer your business monthly invoicing at the moment. Why: ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end
      || ' You can keep paying from your balance or by card, and ask again later.', '/account/invoicing',
      'billing-declined:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  elsif p_action = 'limit' then
    if a.status <> 'open' then raise exception 'billing_status'; end if;
    update billing_accounts set credit_limit = p_limit, updated_at = now() where id = a.id;
    perform queue_notice(a.user_id, 'account', 'Your monthly invoicing limit has changed',
      'Your limit is now ' || billing_money(p_limit) || ': how much can be owing on your account at once, invoiced or not.', '/account/invoicing',
      'billing-limit:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  elsif p_action = 'hold' then
    if a.status <> 'open' or a.hold is not null then raise exception 'billing_status'; end if;
    update billing_accounts set hold = 'staff', hold_why = v_why, held_at = now(), updated_at = now() where id = a.id;
    perform queue_notice(a.user_id, 'account', 'Your account is on hold',
      'We''ve put your monthly invoicing on hold: ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end
      || ' Nothing new can go on your account until it''s off hold. Call us to sort it out.', '/account/invoicing',
      'billing-staff-hold:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  elsif p_action = 'release' then
    if a.hold is null then raise exception 'billing_status'; end if;
    if (billing_numbers(a.id)->>'overdue')::numeric > 0 then raise exception 'billing_overdue'; end if;
    update billing_accounts set hold = null, hold_why = null, held_at = null, updated_at = now() where id = a.id;
    perform queue_notice(a.user_id, 'account', 'Monthly invoicing is back on', 'Your account is off hold. What you buy can go on it again.',
      '/account/invoicing', 'billing-released:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  elsif p_action = 'close' then
    if a.status not in ('open', 'asked') then raise exception 'billing_status'; end if;
    update billing_accounts set status = 'closed', closed_at = now(), closed_why = v_why, updated_at = now() where id = a.id;
    perform billing_store_stop(a.user_id);
    perform queue_notice(a.user_id, 'account', 'Monthly invoicing is off',
      'We''ve turned monthly invoicing off for your business: ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end
      || ' Anything already on your account goes on your next invoice, and is taken on its due day as usual. From now, pay for things from your balance or by card.',
      '/account/invoicing', 'billing-closed:' || a.id || ':' || floor(extract(epoch from now()))::bigint);
  else
    raise exception 'billing_status';
  end if;
  select * into a from billing_accounts where id = p_id;
  return jsonb_build_object('ok', true, 'status', a.status, 'hold', a.hold, 'move_store', v_store);
end $$;

-- money that came another way (a bank transfer the statement didn't match, a cheque): recorded by staff with a note
create or replace function public.admin_billing_payment(p_id bigint, p_amount numeric, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_note text := left(btrim(coalesce(p_note, '')), 300); v_pay bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from billing_accounts where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 or p_amount <> round(p_amount, 2) then raise exception 'invalid_amount'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_needed'; end if;
  insert into billing_payments (account_id, user_id, amount, method, status, note, created_by)
  values (a.id, a.user_id, p_amount, 'transfer', 'processing', v_note, auth.uid()) returning id into v_pay;
  perform billing_payment_paid(v_pay);
  return jsonb_build_object('ok', true, 'payment', v_pay, 'numbers', billing_numbers(a.id));
end $$;

-- staff try the direct debit (or card) again, once the business has said to: a debit for what's due now
create or replace function public.admin_billing_retry(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a billing_accounts%rowtype; v_due numeric; v_id bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from billing_accounts where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if a.stripe_method is null or a.pay_by is null then raise exception 'billing_no_method'; end if;
  v_due := (billing_numbers(a.id)->>'due')::numeric;
  if v_due <= 0 then raise exception 'billing_nothing'; end if;
  insert into billing_payments (account_id, user_id, amount, method, status, debit_key, created_by)
  values (a.id, a.user_id, v_due, a.pay_by, 'processing', 'retry:' || a.id || ':' || floor(extract(epoch from now()))::bigint, auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'amount', v_due, 'method', a.pay_by, 'user', a.user_id, 'customer', a.stripe_customer,
    'payment_method', a.stripe_method, 'mandate', a.stripe_mandate);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 13. Matching: a bank transfer naming an invoice, and a payment Stripe took for one
-- ---------------------------------------------------------------------------------------------------------------------
-- the bank statement (migration 73's, with invoices): money in naming INV-00012 pays that business's account
create or replace function public.bank_line_match(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare l bank_lines%rowtype; t balance_topups%rowtype; w balance_withdrawals%rowtype; s stripe_lines%rowtype; i billing_invoices%rowtype; v_pay bigint; v_inv text;
  v_digits text; v_ref text; v_matched text; v_problem text; v_out text := 'matched';
  m text := 'FM999,999,990.00';
begin
  select * into l from bank_lines where id = p_id for update;
  if not found or l.matched is not null or l.resolved_at is not null then return null; end if;
  if l.amount > 0 then
    v_digits := substring(upper(l.description) from '(?:^|[^A-Z0-9])TU[ -]?([0-9]{1,7})(?:[^0-9]|$)');
    if v_digits is not null then
      v_ref := 'TU' || lpad(coalesce(nullif(ltrim(v_digits, '0'), ''), '0'), 7, '0');
      select * into t from balance_topups where reference = v_ref and method in ('payid', 'bank') for update;
      if not found then
        v_problem := 'A payment in naming ' || v_ref || ', which isn''t a PayID or bank top-up';
      elsif exists (select 1 from bank_lines x where x.matched = 'topup:' || t.id) then
        v_problem := 'A second payment in for top-up ' || v_ref;
      elsif t.status = 'pending' then
        begin
          perform record_topup(t.id, 'bank:statement line ' || l.id, l.amount);
          v_matched := 'topup:' || t.id; v_out := 'recorded';
        exception when others then
          v_problem := case when sqlerrm like '%topup_too_small%'
            then 'A payment in for top-up ' || v_ref || ' smaller than its $' || to_char(t.fee, m) || ' fee'
            else 'A payment in for top-up ' || v_ref || ' we couldn''t record' end;
        end;
      elsif t.status = 'paid' and t.total = l.amount then
        v_matched := 'topup:' || t.id;
      elsif t.status = 'paid' then
        v_problem := 'Top-up ' || v_ref || ' was recorded as $' || to_char(t.total, m) || '; this payment in is $' || to_char(l.amount, m);
      else
        v_problem := 'A payment in for top-up ' || v_ref || ', which was cancelled';
      end if;
    elsif substring(upper(l.description) from '(?:^|[^A-Z0-9])INV[ -]?([0-9]{1,7})(?:[^0-9]|$)') is not null then
      -- a business paying its monthly invoice by bank transfer, with the invoice's number as the reference (migration 82)
      v_inv := substring(upper(l.description) from '(?:^|[^A-Z0-9])INV[ -]?([0-9]{1,7})(?:[^0-9]|$)');
      select * into i from billing_invoices where id = v_inv::bigint;
      if not found then
        v_problem := 'A payment in naming ' || billing_number(v_inv::bigint) || ', which isn''t one of our invoices';
      else
        insert into billing_payments (account_id, user_id, amount, method, status, bank_line, note)
        values (i.account_id, i.user_id, l.amount, 'transfer', 'processing', l.id, left('Bank transfer naming ' || billing_number(i.id), 300))
        returning id into v_pay;
        perform billing_payment_paid(v_pay);
        v_matched := 'billing:' || v_pay; v_out := 'recorded';
      end if;
    else
      -- one of Stripe's payouts, in the bank within a week of Stripe sending it
      select x.* into s from stripe_lines x
       where (x.category = 'payout' or x.type = 'payout') and x.amount = -l.amount
         and (x.created at time zone 'Australia/Brisbane')::date between l.day - 7 and l.day
         and not exists (select 1 from bank_lines b where b.matched = 'stripe:' || x.id)
       order by l.day - (x.created at time zone 'Australia/Brisbane')::date, x.created
       limit 1;
      if found then v_matched := 'stripe:' || s.id;
      else v_problem := 'A payment in we can''t match: it names no top-up'; end if;
    end if;
  else
    -- a cash-out we paid: its payout, within a week of being marked paid
    select x.* into w from balance_withdrawals x
     where x.status = 'paid' and x.payout = -l.amount
       and (x.paid_at at time zone 'Australia/Brisbane')::date between l.day - 7 and l.day + 7
       and not exists (select 1 from bank_lines b where b.matched = 'withdrawal:' || x.id)
     order by abs(l.day - (x.paid_at at time zone 'Australia/Brisbane')::date), x.paid_at
     limit 1;
    if found then v_matched := 'withdrawal:' || w.id;
    else v_problem := 'A payment out we can''t match to a cash-out'; end if;
  end if;

  update bank_lines set matched = v_matched, problem = v_problem where id = l.id;
  -- the money moves between PayID and bank transfers (on its way) and the bank account
  if v_matched like 'topup:%' or v_matched like 'withdrawal:%' or v_matched like 'billing:%' then
    perform ledger_post('bank', l.id::text, 'posted', (l.day::timestamp + interval '12 hours') at time zone 'Australia/Brisbane', null, null,
      left('Bank statement: ' || l.description, 300), jsonb_build_array(ledger_line('1100', l.amount), ledger_line('1120', -l.amount)));
  end if;
  return case when v_problem is not null then 'problem' else v_out end;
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
    select 'store_payment:' || p.id, p.amount, p.status = 'refunded' from store_payments p
     where p_invoice is not null and p.stripe_invoice = p_invoice
    union all
    -- a business's account paid by direct debit or card (migration 82)
    select 'billing_payment:' || b.id, b.amount, false from billing_payments b
     where p_intent is not null and b.stripe_payment_intent = p_intent and b.status = 'paid'
  ) x limit 1
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 14. Everywhere else that needs to know: me(), deleting an account, the staff dashboard, the day's money
-- ---------------------------------------------------------------------------------------------------------------------
-- me() (migration 80's) with monthly invoicing's status (migration 82)
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'is_creator', exists (select 1 from creators c where c.user_id = p.id),
    'has_store', exists (select 1 from stores s where s.owner_id = p.id),
    'dealer', coalesce(
      (select jsonb_build_object('role', 'owner', 'store', s.name, 'slug', s.slug) from stores s where s.owner_id = p.id),
      (select jsonb_build_object('role', t.role, 'store', s.name, 'slug', s.slug)
         from store_team t join stores s on s.id = t.store_id join profiles o on o.id = s.owner_id
        where t.user_id = p.id and t.status = 'active' and o.deleted_at is null and not p.suspended)),
    'team_invites', (select count(*) from store_team t join auth.users u on lower(u.email) = t.email
                      where u.id = p.id and t.status = 'invited' and t.expires_at > now()),
    'invoicing', (select jsonb_build_object('status', b.status, 'hold', b.hold) from billing_accounts b where b.user_id = p.id),
    'terms_current', p.terms_version is not distinct from (select value->>'buyer_version' from settings where key = 'terms'),
    'pay_mode', pay_mode(),
    'marketplace', platform_mode(),
    'authenticated', p.authenticated_at is not null,
    'balance', balance_of(p.id),
    'payment_ok', case pay_mode() when 'deposit' then deposit_balance(p.id) >= deposit_for(1)
                                  when 'card' then p.payment_method_id is not null
                                  when 'hold' then card_ok(p)
                                  when 'direct' then p.authenticated_at is not null
                                  else true end,
    'card_expired', p.payment_method_id is not null and not card_ok(p),
    'deposit', case when pay_mode() = 'deposit' then deposit_summary(p.id) end)
  from profiles p where p.id = auth.uid();
$$;

-- what stops an account being deleted (migration 60's), with monthly invoicing (migration 82)
create or replace function public.account_deletion_blockers(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with b as (
    select balance_of(p_user) bal,
           greatest(balance_setting('min_withdrawal', 10), balance_setting('withdrawal_fee', 4.10) + 1) least_out
  ), m as (
    select b.*,
           '$' || case when abs(b.bal) = trunc(abs(b.bal)) then to_char(abs(b.bal), 'FM999,999,990') else to_char(abs(b.bal), 'FM999,999,990.00') end bal_text,
           '$' || case when b.least_out = trunc(b.least_out) then to_char(b.least_out, 'FM999,999,990') else to_char(b.least_out, 'FM999,999,990.00') end least_text
    from b
  )
  select case when platform_mode() then array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on listings that are still open. Withdraw them, or wait until they close.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    -- a sale paid straight to the seller is finished once the seller confirms the money arrived (or it's cancelled)
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled'
                        and (i.status <> 'paid' or (i.pay_method is distinct from 'direct' and i.collected_at is null)))
      then 'You''ve bought something and the seller hasn''t confirmed your payment yet.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled'))
      then 'You''ve sold something and haven''t confirmed the buyer''s payment yet (or told us the sale fell through).' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('scheduled', 'live', 'referred', 'offers'))
      then 'You have a listing that''s still open.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end,
    case when exists (select 1 from balance_withdrawals w where w.user_id = p_user and w.status = 'requested')
      then 'Your cash-out is still on its way.' end,
    case when m.bal > 0
      then 'You have ' || m.bal_text || ' on your balance. Cash it out first, or if it''s less than ' || m.least_text || ', ask us and we''ll pay it back.' end,
    case when m.bal < 0
      then 'You owe ' || m.bal_text || ' in fees. Top up your balance to clear it first.' end,
    case when exists (select 1 from stores s join store_private p on p.store_id = s.id
                      where s.owner_id = p_user and p.stripe_subscription is not null and p.cancel_at is null)
      then 'Your store is still open. Stop it first, on Your store.' end,
    -- monthly invoicing (migration 82)
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and a.status in ('asked', 'open'))
      then 'Monthly invoicing is still on. Turn it off first, on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric > 0)
      then 'You owe ' || (select billing_money((billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' on your monthly invoicing. It''s taken on its due day, or pay it sooner on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric < 0)
      then 'We owe you ' || (select billing_money(-(billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' from your monthly invoicing. Ask us and we''ll pay it back.' end,
    case when exists (select 1 from billing_payments x where x.user_id = p_user and x.status = 'processing')
      then 'A payment for your monthly invoicing is still on its way.' end
  ], null)
  else array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on vehicles that are still live. Bids can''t be withdrawn, so wait until those auctions end.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled' and (i.status <> 'paid' or i.collected_at is null))
      then 'You have a purchase that isn''t fully paid for and collected yet.' end,
    case when exists (select 1 from claims c where c.buyer_id = p_user and c.status = 'open')
      then 'You have an open claim.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('draft', 'scheduled', 'live', 'referred', 'offers'))
      then 'You have a vehicle for sale with us.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from bidder_deposits d where d.user_id = p_user and d.kind = 'withdrawal' and d.status = 'pending')
      then 'Your deposit refund is still on its way.' end,
    case when (select coalesce(sum(amount), 0) from bidder_deposits d where d.user_id = p_user and d.status <> 'cancelled') > 0
      then 'You have a bidding deposit with us. Withdraw it first (Account → Bidding deposit).' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end
  ], null) end
  from m
$$;

-- the staff dashboard (migration 66's), with monthly invoicing to decide and accounts on hold (migration 82)
create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'live', (select count(*) from lots where status = 'live'),
    'closing', (select count(*) from lots where status = 'live' and ends_at >= now() and ends_at <= now() + interval '24 hours'),
    'listed', (select count(*) from lots where published_at > now() - interval '24 hours'),
    'joined', (select count(*) from profiles where created_at > now() - interval '24 hours'),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card' and created_at > now() - interval '14 days'),
    'withdrawals', (select count(*) from balance_withdrawals where status = 'requested'),
    'sales_problems', (select count(*) from sale_problems where status = 'open'),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'stores', (select count(*) from stores where approval = 'asked' and status <> 'suspended')
              + (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'invoicing', (select count(*) from billing_accounts where status = 'asked' or (hold is not null and status = 'open')),
    'messages', (select count(*) from contact_messages where status = 'new'),
    'leads', (select count(*) from partner_leads where status in ('new', 'sent')),
    'sales', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
        select i.id, i.ref, i.price, i.status, i.created_at, i.buyer_says_paid_at, i.seller_paid_at, i.lot_id, l.title
          from invoices i join lots l on l.id = i.lot_id
         where i.pay_method = 'direct' order by i.created_at desc, i.id desc limit 8) x), '[]'::jsonb));
end $$;

-- the day's fees (migration 61's), with success fees on businesses' accounts (migration 82)
create or replace function public.market_daily_money(p_day date)
returns table (metric text, value numeric)
language sql stable security definer set search_path = public as $$
  with b as (select (p_day::timestamp at time zone 'Australia/Brisbane') f, ((p_day + 1)::timestamp at time zone 'Australia/Brisbane') t)
  select 'listing_fees'::text,
         coalesce((select sum(lf.amount - lf.gst) from listing_fees lf, b where lf.kind = 'fee' and lf.paid_at >= b.f and lf.paid_at < b.t), 0)
       - coalesce((select sum(lf.amount - lf.gst) from listing_fees lf, b where lf.kind = 'fee' and lf.status = 'refunded' and lf.refunded_at >= b.f and lf.refunded_at < b.t), 0)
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
-- 15. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- server only
  foreach f in array array[
    'billing_setting(text, numeric)', 'billing_numbers(bigint, timestamptz)', 'billing_on(uuid)', 'billing_check(uuid, numeric)',
    'billing_charge(uuid, text, numeric, text, text, bigint, bigint, jsonb, uuid, timestamptz, timestamptz, boolean)', 'billing_credit(bigint, text, numeric)',
    'ledger_billing_charge(public.billing_charges)', 'ledger_billing_payment(public.billing_payments)', 'ledger_on_billing_charge()', 'ledger_on_billing_payment()',
    'billing_store_start(bigint)', 'billing_store_change(bigint, text, int)', 'billing_store_move(bigint)', 'billing_store_stop(uuid)',
    'billing_issue(timestamptz)', 'billing_debits_due(timestamptz)', 'billing_debit_result(bigint, text, text, text)', 'billing_payment_paid(bigint)',
    'billing_payment_failed(bigint, text)', 'billing_stripe_paid(text, uuid, numeric, text)', 'billing_stripe_failed(text, text)',
    'billing_processing_stale(timestamptz)', 'billing_release(bigint, timestamptz)', 'billing_sweep(timestamptz)', 'billing_invoice_rows(bigint, timestamptz)',
    'billing_charge_row(public.billing_charges)', 'billing_method_saved(uuid, text, text, text, text, text, text, text)', 'billing_customer_of(uuid)',
    'billing_method_words(public.billing_accounts)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- the member's own, and staff's (each checks who's asking)
  foreach f in array array['pay_listing_on_account(bigint, jsonb)', 'my_invoicing()', 'billing_ask(text)', 'billing_close()', 'billing_invoice_doc(bigint)',
    'billing_invoice_of(text)',
    'admin_billing_list()', 'admin_billing_account(bigint)', 'admin_billing(bigint, text, numeric, text)', 'admin_billing_payment(bigint, numeric, text)',
    'admin_billing_retry(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;
