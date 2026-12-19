-- The money engine, part 1: a double-entry ledger (stage 1 of the ecosystem plan, docs/ecosystem-plan.md).
--
-- Every dollar that moves through Tyrebiter's own books is posted twice, once to where it came from and once to where it
-- went, so the books always add up and an accountant can take them as they are. The fees work exactly as before: the
-- ledger reads what the money tables already record (top-ups, withdrawals, listing fees, store payments and the other
-- balance entries) through triggers, so no fee, price or rule changes. Each posting is kept once (by what it's from) and
-- never changed or deleted; a mistake is put right by a new posting, as an accountant would.
--
--  - Debits are positive and credits negative, and every journal's lines add up to nothing.
--  - Members' balances are one account with a line per member, so each member's ledger total is always their balance
--    (balance_of()); ledger_check() proves it, with every journal balanced and every money row posted. The clock runs
--    the check once a day (Site health shows it) and staff can run it from Admin → Money.
--  - The fees carry GST (each line's GST is the tax invoice's: a listing fee's and a store payment's own; one eleventh,
--    to the cent, for the fees the monthly GST receipts cover).
--  - Card payments wait in Stripe and bank transfers wait to be matched, each in an account of its own, until the
--    daily reconciliation with Stripe and the bank (part 2 of the money engine) moves them into the bank.
--  - Xero: ledger_xero() writes a month (or part of one) as Xero's manual journal import, a journal a day. Amounts are
--    GST exclusive with the tax rate on each line ("GST on Income" for our fees, "BAS Excluded" for the rest), the way
--    Xero imports journals: it works out the GST itself, so its BAS is right, and the cents between its GST and ours go
--    to rounding. Each account's Xero code is set on Admin → Money.
--  - The agent model's money (a buyer's premium, deposits, card holds, payouts, creators) isn't posted: it's switched
--    off. Posting it is part of switching it back on.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The accounts, the journals and their lines
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.ledger_accounts (
  code text primary key check (code ~ '^[0-9]{4}$'),
  name text not null,
  kind text not null check (kind in ('asset', 'liability', 'income', 'expense')),
  gst boolean not null default false,                                  -- income that carries GST ("GST on Income" in Xero)
  xero_code text check (xero_code ~ '^[A-Za-z0-9]{1,10}$'),            -- the account's code in Xero (null: the same as ours)
  about text not null default '',
  sort int not null default 0
);

insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort) values
  ('1110', 'Card payments (Stripe)', 'asset', false, null, 'Card payments Stripe holds for us until it pays them into the bank.', 10),
  ('1120', 'PayID and bank transfers', 'asset', false, null, 'PayID and bank top-ups in, and withdrawals paid out, until they''re matched to the bank statement.', 20),
  ('2110', 'Members'' balances', 'liability', false, null, 'What members have on their Tyrebiter balance: their money, held for them.', 30),
  ('2120', 'Withdrawals to pay', 'liability', false, null, 'Withdrawals members have asked for that we haven''t paid yet.', 40),
  ('2200', 'GST', 'liability', false, '820', 'The GST in our fees, owed to the tax office.', 50),
  ('4110', 'Listing fees and promotions', 'income', true, null, 'Listing fees, packages and extras, before GST.', 60),
  ('4120', 'Store fees', 'income', true, null, 'Stores'' monthly payments and setup, before GST.', 70),
  ('4130', 'Success fees', 'income', true, null, 'The success fee on parts and accessories, before GST.', 80),
  ('4140', 'Top-up fees', 'income', true, null, 'The top-up fee, before GST.', 90),
  ('4150', 'Withdrawal fees', 'income', true, null, 'The fee to withdraw a balance, before GST.', 100),
  ('6110', 'Balance adjustments', 'expense', false, null, 'Credits our team gives and corrections it makes to members'' balances.', 110),
  ('6190', 'Rounding', 'expense', false, '860', 'Only in the file for Xero: the cents between the GST Xero works out and ours.', 120)
on conflict (code) do nothing;

create table if not exists public.ledger_journals (
  id bigint generated always as identity primary key,
  at timestamptz not null,                                             -- when the money moved
  day date not null,                                                   -- the day it moved, in Brisbane
  source text not null check (source in ('topup', 'withdrawal', 'listing_fee', 'store_payment', 'balance_entry')),
  ref text not null,                                                   -- the row it's from
  event text not null check (event in ('paid', 'requested', 'cancelled', 'refunded', 'posted')),
  member uuid,                                                         -- the member it was about
  lot_id bigint,
  memo text not null default '' check (char_length(memo) <= 300),
  created_at timestamptz not null default now(),
  unique (source, ref, event)
);
create index if not exists ledger_journals_day on public.ledger_journals (day);
create index if not exists ledger_journals_member on public.ledger_journals (member) where member is not null;

create table if not exists public.ledger_lines (
  id bigint generated always as identity primary key,
  journal_id bigint not null references public.ledger_journals(id),
  account text not null references public.ledger_accounts(code),
  amount numeric(14,2) not null check (amount <> 0),                   -- a debit positive, a credit negative
  member uuid,                                                         -- whose balance it is (Members' balances only)
  check ((account = '2110') = (member is not null))
);
create index if not exists ledger_lines_journal on public.ledger_lines (journal_id);
create index if not exists ledger_lines_account on public.ledger_lines (account, journal_id);
create index if not exists ledger_lines_member on public.ledger_lines (member) where member is not null;

-- server only: staff read it through ledger_month() and ledger_xero(), which check they're an admin
alter table public.ledger_accounts enable row level security;
alter table public.ledger_journals enable row level security;
alter table public.ledger_lines enable row level security;
revoke all on public.ledger_accounts, public.ledger_journals, public.ledger_lines from anon, authenticated;

-- never changed, never deleted: a mistake is put right by a new posting
create or replace function public.ledger_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  -- worded as a fault, not one of the engine's answers, so Site health records whatever tried it
  raise exception 'The ledger is never changed: a posting is put right by a new one';
end $$;
revoke execute on function public.ledger_append_only() from public, anon, authenticated;
drop trigger if exists ledger_journals_append_only on public.ledger_journals;
create trigger ledger_journals_append_only before update or delete on public.ledger_journals
  for each row execute function public.ledger_append_only();
drop trigger if exists ledger_journals_no_truncate on public.ledger_journals;
create trigger ledger_journals_no_truncate before truncate on public.ledger_journals
  for each statement execute function public.ledger_append_only();
drop trigger if exists ledger_lines_append_only on public.ledger_lines;
create trigger ledger_lines_append_only before update or delete on public.ledger_lines
  for each row execute function public.ledger_append_only();
drop trigger if exists ledger_lines_no_truncate on public.ledger_lines;
create trigger ledger_lines_no_truncate before truncate on public.ledger_lines
  for each statement execute function public.ledger_append_only();

-- every journal adds up to nothing, checked when the transaction commits (ledger_post() checks first; this catches
-- anything written another way). Both are faults, never the engine's answers: the money it was for isn't recorded
-- either, and Site health shows the error.
create or replace function public.ledger_balanced() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select coalesce(sum(amount), 0) from ledger_lines where journal_id = new.journal_id) <> 0 then
    raise exception 'The ledger didn''t add up: journal %', new.journal_id;
  end if;
  return null;
end $$;
revoke execute on function public.ledger_balanced() from public, anon, authenticated;
drop trigger if exists ledger_lines_balanced on public.ledger_lines;
create constraint trigger ledger_lines_balanced after insert on public.ledger_lines
  deferrable initially deferred for each row execute function public.ledger_balanced();

-- staff changing an account's Xero code go in the admin log
drop trigger if exists zz_audit_admin on public.ledger_accounts;
create trigger zz_audit_admin after insert or update or delete on public.ledger_accounts
  for each row execute function public.audit_admin_write('code');

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Posting
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ledger_line(p_account text, p_amount numeric, p_member uuid default null) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('account', p_account, 'amount', p_amount, 'member', p_member)
$$;

-- One journal, once: what it's from (source, ref, event) is kept once, so posting the same thing again does nothing.
-- Lines of nothing are left out, and the lines have to add up to nothing. Its id, or null when it was already posted.
create or replace function public.ledger_post(p_source text, p_ref text, p_event text, p_at timestamptz, p_member uuid,
  p_lot bigint, p_memo text, p_lines jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_sum numeric; v_at timestamptz := coalesce(p_at, now());
begin
  select coalesce(sum(round((l->>'amount')::numeric, 2)), 0) into v_sum from jsonb_array_elements(p_lines) l;
  if v_sum <> 0 then raise exception 'The ledger didn''t add up: % % % is out by %', p_source, p_ref, p_event, v_sum; end if;
  if not exists (select 1 from jsonb_array_elements(p_lines) l where round((l->>'amount')::numeric, 2) <> 0) then return null; end if;
  insert into ledger_journals (at, day, source, ref, event, member, lot_id, memo)
  values (v_at, (v_at at time zone 'Australia/Brisbane')::date, p_source, p_ref, p_event, p_member, p_lot, left(coalesce(p_memo, ''), 300))
  on conflict (source, ref, event) do nothing
  returning id into v_id;
  if v_id is null then return null; end if;
  insert into ledger_lines (journal_id, account, amount, member)
  select v_id, l->>'account', round((l->>'amount')::numeric, 2), nullif(l->>'member', '')::uuid
    from jsonb_array_elements(p_lines) with ordinality as x(l, n)
   where round((l->>'amount')::numeric, 2) <> 0
   order by n;
  return v_id;
end $$;

-- A top-up that arrived: the card or bank payment in, the member's balance up, the top-up fee and its GST ours
create or replace function public.ledger_topup(t public.balance_topups) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_gst numeric := round(t.fee / 11, 2);
begin
  if t.status <> 'paid' then return null; end if;
  return ledger_post('topup', t.id::text, 'paid', coalesce(t.paid_at, now()), t.user_id, null,
    'Top-up ' || coalesce(t.reference, '#' || t.id) || ' (' || t.method || ')',
    jsonb_build_array(
      ledger_line(case when t.method = 'card' then '1110' else '1120' end, t.total),
      ledger_line('2110', -t.amount, t.user_id),
      ledger_line('4140', -(t.fee - v_gst)),
      ledger_line('2200', -v_gst)));
end $$;

-- A withdrawal: asked for (off the balance, waiting to be paid), paid (to the member's bank, our fee and its GST kept)
-- or cancelled (back on the balance, no fee)
create or replace function public.ledger_withdrawal(w public.balance_withdrawals, p_event text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_gst numeric := round(w.fee / 11, 2);
begin
  if p_event = 'requested' then
    return ledger_post('withdrawal', w.id::text, 'requested', p_at, w.user_id, null, 'Withdrawal asked for',
      jsonb_build_array(ledger_line('2110', w.amount, w.user_id), ledger_line('2120', -w.amount)));
  elsif p_event = 'paid' then
    return ledger_post('withdrawal', w.id::text, 'paid', p_at, w.user_id, null, left('Withdrawal paid' || coalesce(' (' || w.paid_ref || ')', ''), 300),
      jsonb_build_array(ledger_line('2120', w.amount), ledger_line('1120', -w.payout), ledger_line('4150', -(w.fee - v_gst)), ledger_line('2200', -v_gst)));
  elsif p_event = 'cancelled' then
    return ledger_post('withdrawal', w.id::text, 'cancelled', p_at, w.user_id, null, 'Withdrawal cancelled',
      jsonb_build_array(ledger_line('2120', w.amount), ledger_line('2110', -w.amount, w.user_id)));
  end if;
  return null;
end $$;

-- A listing fee (or an upgrade): paid from the balance or by card; refunded to the balance. A credit (a free relist or
-- renewal) moves no money.
create or replace function public.ledger_listing_fee(f public.listing_fees, p_event text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_balance boolean := coalesce(f.stripe_payment_intent, '') like 'balance:%';
begin
  if f.kind <> 'fee' or f.amount <= 0 then return null; end if;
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

-- A store's payment by card (a month, and the setup with the first), and a refund back to the card
create or replace function public.ledger_store_payment(p public.store_payments, p_event text, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_owner uuid := (select owner_id from stores where id = p.store_id); v_ref text := 'ST-' || lpad(p.id::text, 5, '0');
begin
  if p.amount <= 0 then return null; end if;
  if p_event = 'paid' then
    return ledger_post('store_payment', p.id::text, 'paid', p_at, v_owner, null, 'Store payment ' || v_ref,
      jsonb_build_array(ledger_line('1110', p.amount), ledger_line('4120', -(p.amount - p.gst)), ledger_line('2200', -p.gst)));
  elsif p_event = 'refunded' then
    return ledger_post('store_payment', p.id::text, 'refunded', p_at, v_owner, null, 'Store payment refunded ' || v_ref,
      jsonb_build_array(ledger_line('4120', p.amount - p.gst), ledger_line('2200', p.gst), ledger_line('1110', -p.amount)));
  end if;
  return null;
end $$;

-- The balance's other movements: a success fee (and giving it back when the sale falls through) and staff corrections.
-- The rest are posted from their own rows: top-ups, withdrawals, listing fees and their refunds.
create or replace function public.ledger_balance_entry(e public.balance_entries) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_fee numeric := abs(e.amount); v_gst numeric := round(abs(e.amount) / 11, 2);
begin
  if e.kind = 'success_fee' and e.amount < 0 then
    return ledger_post('balance_entry', e.id::text, 'posted', e.created_at, e.user_id, e.lot_id, 'Success fee, listing ' || coalesce(e.lot_id::text, '?'),
      jsonb_build_array(ledger_line('2110', v_fee, e.user_id), ledger_line('4130', -(v_fee - v_gst)), ledger_line('2200', -v_gst)));
  elsif e.kind = 'refund' and e.invoice_id is not null and e.amount > 0 then
    return ledger_post('balance_entry', e.id::text, 'posted', e.created_at, e.user_id, e.lot_id, 'Success fee given back, listing ' || coalesce(e.lot_id::text, '?'),
      jsonb_build_array(ledger_line('4130', v_fee - v_gst), ledger_line('2200', v_gst), ledger_line('2110', -v_fee, e.user_id)));
  elsif e.kind = 'adjustment' then
    return ledger_post('balance_entry', e.id::text, 'posted', e.created_at, e.user_id, e.lot_id, left('Balance adjustment: ' || coalesce(e.note, ''), 300),
      jsonb_build_array(ledger_line('6110', e.amount), ledger_line('2110', -e.amount, e.user_id)));
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Posted as it happens: after each money row is written (in the same transaction, so money never moves unposted)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ledger_on_topup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then perform ledger_topup(new); end if;
  return null;
end $$;
drop trigger if exists zz_ledger on public.balance_topups;
create trigger zz_ledger after insert or update of status on public.balance_topups
  for each row execute function public.ledger_on_topup();

create or replace function public.ledger_on_withdrawal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then perform ledger_withdrawal(new, 'requested', new.requested_at); end if;
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then perform ledger_withdrawal(new, 'paid', coalesce(new.paid_at, now())); end if;
  if new.status = 'cancelled' and (tg_op = 'INSERT' or old.status is distinct from 'cancelled') then perform ledger_withdrawal(new, 'cancelled', now()); end if;
  return null;
end $$;
drop trigger if exists zz_ledger on public.balance_withdrawals;
create trigger zz_ledger after insert or update of status on public.balance_withdrawals
  for each row execute function public.ledger_on_withdrawal();

create or replace function public.ledger_on_listing_fee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then perform ledger_listing_fee(new, 'paid', new.paid_at); end if;
  if new.status = 'refunded' and (tg_op = 'INSERT' or old.status is distinct from 'refunded') then
    perform ledger_listing_fee(new, 'refunded', coalesce(new.refunded_at, now()));
  end if;
  return null;
end $$;
drop trigger if exists zz_ledger on public.listing_fees;
create trigger zz_ledger after insert or update of status on public.listing_fees
  for each row execute function public.ledger_on_listing_fee();

create or replace function public.ledger_on_store_payment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then perform ledger_store_payment(new, 'paid', new.paid_at); end if;
  if new.status = 'refunded' and (tg_op = 'INSERT' or old.status is distinct from 'refunded') then perform ledger_store_payment(new, 'refunded', now()); end if;
  return null;
end $$;
drop trigger if exists zz_ledger on public.store_payments;
create trigger zz_ledger after insert or update of status on public.store_payments
  for each row execute function public.ledger_on_store_payment();

create or replace function public.ledger_on_balance_entry() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform ledger_balance_entry(new);
  return null;
end $$;
drop trigger if exists zz_ledger on public.balance_entries;
create trigger zz_ledger after insert on public.balance_entries
  for each row execute function public.ledger_on_balance_entry();

-- Everything already recorded, posted in the order it happened (once: posting again does nothing). How many journals.
create or replace function public.ledger_backfill() returns int
language plpgsql security definer set search_path = public as $$
declare x record; v_t balance_topups%rowtype; v_w balance_withdrawals%rowtype; v_f listing_fees%rowtype; v_p store_payments%rowtype;
  v_e balance_entries%rowtype; v_id bigint; n int := 0;
begin
  for x in
    select * from (
      select t.paid_at as at, 'topup' as src, t.id, 'paid' as ev from balance_topups t where t.status = 'paid'
      union all select w.requested_at, 'withdrawal', w.id, 'requested' from balance_withdrawals w
      union all select coalesce(w.paid_at, w.requested_at), 'withdrawal', w.id, 'paid' from balance_withdrawals w where w.status = 'paid'
      union all select coalesce((select min(e.created_at) from balance_entries e where e.withdrawal_id = w.id and e.kind = 'withdrawal_reversed'), w.requested_at),
                       'withdrawal', w.id, 'cancelled' from balance_withdrawals w where w.status = 'cancelled'
      union all select f.paid_at, 'listing_fee', f.id, 'paid' from listing_fees f where f.kind = 'fee' and f.amount > 0
      union all select coalesce(f.refunded_at, f.paid_at), 'listing_fee', f.id, 'refunded' from listing_fees f where f.kind = 'fee' and f.amount > 0 and f.status = 'refunded'
      union all select p.paid_at, 'store_payment', p.id, 'paid' from store_payments p
      union all select p.paid_at, 'store_payment', p.id, 'refunded' from store_payments p where p.status = 'refunded'
      union all select e.created_at, 'balance_entry', e.id, 'posted' from balance_entries e
       where e.kind in ('success_fee', 'adjustment') or (e.kind = 'refund' and e.invoice_id is not null)
    ) q order by q.at, q.src, q.id, q.ev = 'requested' desc, q.ev = 'paid' desc
  loop
    v_id := null;
    if x.src = 'topup' then
      select * into v_t from balance_topups where id = x.id; v_id := ledger_topup(v_t);
    elsif x.src = 'withdrawal' then
      select * into v_w from balance_withdrawals where id = x.id; v_id := ledger_withdrawal(v_w, x.ev, x.at);
    elsif x.src = 'listing_fee' then
      select * into v_f from listing_fees where id = x.id; v_id := ledger_listing_fee(v_f, x.ev, x.at);
    elsif x.src = 'store_payment' then
      select * into v_p from store_payments where id = x.id; v_id := ledger_store_payment(v_p, x.ev, x.at);
    else
      select * into v_e from balance_entries where id = x.id; v_id := ledger_balance_entry(v_e);
    end if;
    if v_id is not null then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The check: the books add up, each member's ledger is their balance, and every money row is posted
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ledger_check() returns jsonb
language sql stable security definer set search_path = public as $$
  with mem as (
    select coalesce(a.u, b.u) u, coalesce(a.s, 0) ledger, coalesce(b.s, 0) balance
      from (select member u, -sum(amount) s from ledger_lines where account = '2110' group by 1) a
      full join (select user_id u, sum(amount) s from balance_entries group by 1) b on b.u = a.u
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
      + (select count(*) from listing_fees f where f.kind = 'fee' and f.amount > 0
           and (not exists (select 1 from ledger_journals j where j.source = 'listing_fee' and j.ref = f.id::text and j.event = 'paid')
                or (f.status = 'refunded' and not exists (select 1 from ledger_journals j where j.source = 'listing_fee' and j.ref = f.id::text and j.event = 'refunded'))))
      + (select count(*) from store_payments p where p.amount > 0
           and (not exists (select 1 from ledger_journals j where j.source = 'store_payment' and j.ref = p.id::text and j.event = 'paid')
                or (p.status = 'refunded' and not exists (select 1 from ledger_journals j where j.source = 'store_payment' and j.ref = p.id::text and j.event = 'refunded'))))
      + (select count(*) from balance_entries e
           where (e.kind in ('success_fee', 'adjustment') or (e.kind = 'refund' and e.invoice_id is not null))
             and not exists (select 1 from ledger_journals j where j.source = 'balance_entry' and j.ref = e.id::text and j.event = 'posted'))),
    'journals', (select count(*) from ledger_journals),
    'held', (select coalesce(sum(amount), 0) from balance_entries))
$$;

-- The check, kept for Site health (health_marks 'ledger'): the clock runs it once a day, staff from Admin → Money
create or replace function public.ledger_check_mark() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := ledger_check();
begin
  insert into health_marks (key, at, value) values ('ledger', now(), v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. For staff: a month of the books, Xero's journals, and each account's Xero code
-- ---------------------------------------------------------------------------------------------------------------------
-- What Xero is given for some days: each day's movement on each account, as a journal for the day. Our fees without
-- their GST and marked "GST on Income" (Xero works the GST out itself, so its BAS is right); everything else "BAS
-- Excluded"; nothing on the GST account (Xero posts it); and the cents between Xero's GST (rounded line by line) and
-- ours on the rounding account.
create or replace function public.ledger_xero_lines(p_from date, p_to date)
returns table (day date, sort int, code text, xero text, name text, tax text, amount numeric)
language sql stable security definer set search_path = public as $$
  with m as (
    select j.day, l.account, sum(l.amount) amt
      from ledger_journals j join ledger_lines l on l.journal_id = j.id
     where j.day between p_from and p_to
     group by 1, 2
  ), lines as (
    select m.day, a.sort, a.code, coalesce(a.xero_code, a.code) xero, a.name,
           case when a.gst then 'GST on Income' else 'BAS Excluded' end tax, m.amt amount
      from m join ledger_accounts a on a.code = m.account
     where m.account <> '2200' and m.amt <> 0
  ), r as (
    select d.day, coalesce((select m.amt from m where m.day = d.day and m.account = '2200'), 0)
             - coalesce((select sum(round(x.amount * 0.1, 2)) from lines x where x.day = d.day and x.tax = 'GST on Income'), 0) amt
      from (select distinct m.day from m) d
  )
  select l.day, l.sort, l.code, l.xero, l.name, l.tax, l.amount from lines l
  union all
  select r.day, a.sort, a.code, coalesce(a.xero_code, a.code), a.name, 'BAS Excluded', r.amt
    from r join ledger_accounts a on a.code = '6190'
   where r.amt <> 0
$$;

-- The file for Xero's manual journal import (Accounting → Manual journals → Import), for up to 31 days: every cell as
-- text, written by toCsv() (src/lib/csv.ts) on both websites and the API
create or replace function public.ledger_xero(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then raise exception 'ledger_range'; end if;
  return jsonb_build_object(
    'name', 'tyrebiter-xero-' || to_char(p_from, 'YYYY-MM-DD') || '-to-' || to_char(p_to, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('*Narration', '*Date', 'Description', '*AccountCode', '*TaxRate', '*Amount',
                              'TrackingName1', 'TrackingOption1', 'TrackingName2', 'TrackingOption2'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        'Tyrebiter marketplace, ' || to_char(x.day, 'FMDD FMMonth YYYY'), to_char(x.day, 'DD/MM/YYYY'), x.name, x.xero, x.tax,
        to_char(x.amount, 'FM999999999990.00'), '', '', '', '') order by x.day, x.sort)
      from ledger_xero_lines(p_from, p_to) x), '[]'::jsonb));
end $$;

-- A month of the books (Brisbane's months; this month when it isn't given): each account's balance at the start, the
-- month's debits and credits, and its balance at the end; the month's fees and the GST in them; how many lines the file
-- for Xero has (Xero imports up to 300 at a time); and the latest check
create or replace function public.ledger_month(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_from date; v_to date; v_today date := (now() at time zone 'Australia/Brisbane')::date;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_from := case when coalesce(p_month, '') ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then (p_month || '-01')::date else date_trunc('month', v_today)::date end;
  v_to := (v_from + interval '1 month')::date;
  return jsonb_build_object(
    'month', to_char(v_from, 'YYYY-MM'),
    'from', v_from,
    'to', v_to - 1,
    'ended', v_to <= v_today,
    'first', (select to_char(min(day), 'YYYY-MM') from ledger_journals),
    'accounts', (select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'kind', a.kind, 'gst', a.gst,
        'xero', coalesce(a.xero_code, a.code), 'about', a.about, 'opening', coalesce(o.amt, 0), 'debit', coalesce(m.dr, 0),
        'credit', coalesce(m.cr, 0), 'closing', coalesce(o.amt, 0) + coalesce(m.dr, 0) - coalesce(m.cr, 0)) order by a.sort)
      from ledger_accounts a
      left join (select l.account, sum(l.amount) amt from ledger_lines l join ledger_journals j on j.id = l.journal_id
                  where j.day < v_from group by 1) o on o.account = a.code
      left join (select l.account, sum(greatest(l.amount, 0)) dr, sum(greatest(-l.amount, 0)) cr
                   from ledger_lines l join ledger_journals j on j.id = l.journal_id
                  where j.day >= v_from and j.day < v_to group by 1) m on m.account = a.code),
    'journals', (select count(*) from ledger_journals where day >= v_from and day < v_to),
    'xero_lines', (select count(*) from ledger_xero_lines(v_from, v_to - 1)),
    'xero_first_half', (select count(*) from ledger_xero_lines(v_from, v_from + 14)),
    'check', (select jsonb_build_object('at', h.at, 'value', h.value) from health_marks h where h.key = 'ledger'));
end $$;

-- An account's code in Xero (empty: the same as ours), as staff set it on Admin → Money
create or replace function public.admin_ledger_account(p_code text, p_xero text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_xero text := nullif(btrim(coalesce(p_xero, '')), ''); a ledger_accounts%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_xero is not null and v_xero !~ '^[A-Za-z0-9]{1,10}$' then raise exception 'xero_code'; end if;
  update ledger_accounts set xero_code = v_xero where code = btrim(coalesce(p_code, '')) returning * into a;
  if not found then raise exception 'no_ledger_account'; end if;
  return jsonb_build_object('code', a.code, 'xero', coalesce(a.xero_code, a.code));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.ledger_line(text, numeric, uuid) from public, anon, authenticated;
revoke execute on function public.ledger_post(text, text, text, timestamptz, uuid, bigint, text, jsonb) from public, anon, authenticated;
revoke execute on function public.ledger_topup(public.balance_topups) from public, anon, authenticated;
revoke execute on function public.ledger_withdrawal(public.balance_withdrawals, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.ledger_listing_fee(public.listing_fees, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.ledger_store_payment(public.store_payments, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.ledger_balance_entry(public.balance_entries) from public, anon, authenticated;
revoke execute on function public.ledger_on_topup() from public, anon, authenticated;
revoke execute on function public.ledger_on_withdrawal() from public, anon, authenticated;
revoke execute on function public.ledger_on_listing_fee() from public, anon, authenticated;
revoke execute on function public.ledger_on_store_payment() from public, anon, authenticated;
revoke execute on function public.ledger_on_balance_entry() from public, anon, authenticated;
revoke execute on function public.ledger_backfill() from public, anon, authenticated;
revoke execute on function public.ledger_check() from public, anon, authenticated;
revoke execute on function public.ledger_check_mark() from public, anon, authenticated;
revoke execute on function public.ledger_xero_lines(date, date) from public, anon, authenticated;
grant execute on function public.ledger_backfill() to service_role;
grant execute on function public.ledger_check() to service_role;
grant execute on function public.ledger_check_mark() to service_role;
grant execute on function public.ledger_xero_lines(date, date) to service_role;
revoke execute on function public.ledger_xero(date, date) from public, anon;
grant execute on function public.ledger_xero(date, date) to authenticated, service_role;
revoke execute on function public.ledger_month(text) from public, anon;
grant execute on function public.ledger_month(text) to authenticated, service_role;
revoke execute on function public.admin_ledger_account(text, text) from public, anon;
grant execute on function public.admin_ledger_account(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Everything recorded before today, posted now
-- ---------------------------------------------------------------------------------------------------------------------
select public.ledger_backfill();
