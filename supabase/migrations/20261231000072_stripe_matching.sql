-- The money engine, part 2: matching with Stripe (stage 1 of the ecosystem plan, docs/ecosystem-plan.md).
--
-- Every hour the API's clock reads Stripe's own record of our account and holds the ledger to it:
--  - A card payment Stripe took that we haven't recorded (a webhook that never arrived) is recorded the way its webhook
--    would have recorded it, from Stripe's events of the last three days (the API does that; nothing here changes).
--  - Each of Stripe's balance transactions is kept once (stripe_lines) and posted where it moves our money: Stripe's
--    fee on a payment and its fees on their own (the fee, the GST in it, out of Card payments (Stripe): GST applies to
--    every Stripe fee for an Australian account, so where Stripe doesn't show it, it's a tenth of the fee with it, as a
--    GST-inclusive price's is) and its payouts to the bank. A card
--    payment is matched to what we recorded for it (a top-up, a listing fee, a store's month), amount for amount;
--    one we haven't recorded, one that doesn't match, a refund of something we recorded, a dispute or anything else
--    Stripe did is left for staff, with why (Admin → Money), until someone deals with it and says how.
--  - A payment given straight back (a second payment for a listing already paid for: the API refunds it) matches its
--    refund, and nothing of it is in the books.
-- Card payments (Stripe) then holds what Stripe holds for us, and Stripe's fees are a cost with their GST claimed back.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The bank, Stripe's fees and the GST we pay
-- ---------------------------------------------------------------------------------------------------------------------
insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort) values
  ('1100', 'Bank account', 'asset', false, null, 'Tyrebiter''s bank account: Stripe''s payouts arrive here.', 5),
  ('2210', 'GST on our costs', 'liability', false, '820', 'The GST in what we pay others (Stripe''s fees), claimed back from the tax office.', 55),
  ('6120', 'Stripe fees', 'expense', true, null, 'What Stripe charges us for card payments, before GST.', 115)
on conflict (code) do nothing;

-- Stripe's own postings: a fee and a payout
alter table public.ledger_journals drop constraint if exists ledger_journals_source_check;
alter table public.ledger_journals add constraint ledger_journals_source_check
  check (source in ('topup', 'withdrawal', 'listing_fee', 'store_payment', 'balance_entry', 'stripe'));
alter table public.ledger_journals drop constraint if exists ledger_journals_event_check;
alter table public.ledger_journals add constraint ledger_journals_event_check
  check (event in ('paid', 'requested', 'cancelled', 'refunded', 'posted', 'fee', 'payout'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Stripe's balance transactions, each kept once
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.stripe_lines (
  id text primary key check (id ~ '^[A-Za-z0-9_]{3,255}$'),    -- Stripe's balance transaction (txn_…)
  created timestamptz not null,
  type text not null,                                          -- charge, payment, refund, payout, adjustment, …
  category text not null default '',                           -- Stripe's reporting category
  amount numeric(14,2) not null,                               -- what it moved before fees (a refund or payout below nothing)
  fee numeric(14,2) not null default 0,                        -- Stripe's fee on it, GST included
  fee_gst numeric(14,2) not null default 0,                    -- the GST in that fee
  net numeric(14,2) not null,
  currency text not null default 'aud',
  source text,                                                 -- what it's from: a charge, refund or payout
  intent text,                                                 -- the card payment it's for (pi_…)
  invoice text,                                                -- the Stripe invoice that payment paid (a store's month)
  description text check (char_length(description) <= 500),
  matched text,                                                -- what of ours it is: topup:12, listing_fee:34, store_payment:5
  problem text check (char_length(problem) <= 300),            -- why a person needs to look (null: nothing to do)
  resolved_at timestamptz,
  resolved_by uuid,
  resolved_note text check (char_length(resolved_note) <= 500),
  seen_at timestamptz not null default now()
);
create index if not exists stripe_lines_created on public.stripe_lines (created);
create index if not exists stripe_lines_intent on public.stripe_lines (intent) where intent is not null;
create index if not exists stripe_lines_open on public.stripe_lines (created) where problem is not null and resolved_at is null;
alter table public.stripe_lines enable row level security;
revoke all on public.stripe_lines from anon, authenticated;
drop trigger if exists zz_audit_admin on public.stripe_lines;
create trigger zz_audit_admin after insert or update or delete on public.stripe_lines
  for each row execute function public.audit_admin_write('id');

-- What of ours a card payment is (null when we haven't recorded it), and what we recorded for it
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
  ) x limit 1
$$;

-- Why a line needs a person, or null: a card payment matched amount for amount, a refund of a payment never recorded
-- (given straight back), a fee and a payout (posted) need nobody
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
    select * into m from stripe_payment_of(l.intent, l.invoice);
    if m.matched is null then return null; end if;
    if m.refunded and m.matched like 'store_payment:%' then return null; end if;
    return 'A card refund of something we recorded as paid';
  elsif l.category in ('fee', 'payout', 'payout_reversal') or l.type in ('payout', 'payout_failure', 'stripe_fee', 'stripe_fx_fee') then
    return null;
  end if;
  return 'Stripe did something we don''t post (' || l.type || coalesce(', ' || nullif(l.category, ''), '') || ')';
end $$;

-- One of Stripe's balance transactions, as the API reads it ({ id, created (Unix seconds), type, category, amount,
-- fee, fee_gst, net (cents), currency, source, intent, invoice, description }): kept once, its fee and its payout
-- posted, and matched to what we recorded. Seen again, a line that still needs a person is matched again (its
-- payment may have been recorded since); the rest stay as they are. What it is now.
create or replace function public.stripe_line(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l stripe_lines%rowtype; v_new boolean := false; v_m record;
  v_id text := left(coalesce(p->>'id', ''), 255);
  c numeric := 100;
  v_fee numeric; v_fee_gst numeric;
begin
  if v_id !~ '^[A-Za-z0-9_]{3,255}$' then raise exception 'stripe_line'; end if;
  select * into l from stripe_lines where id = v_id for update;
  if not found then
    v_fee := round(coalesce((p->>'fee')::numeric, 0) / c, 2);
    -- the GST in Stripe's fee: what Stripe shows of it, else a tenth of the fee with it
    v_fee_gst := case when coalesce((p->>'fee_gst')::numeric, 0) <> 0 then round((p->>'fee_gst')::numeric / c, 2) else round(v_fee / 11, 2) end;
    insert into stripe_lines (id, created, type, category, amount, fee, fee_gst, net, currency, source, intent, invoice, description)
    values (v_id, to_timestamp(coalesce((p->>'created')::bigint, extract(epoch from now())::bigint)),
            left(coalesce(p->>'type', ''), 60), left(coalesce(p->>'category', ''), 60),
            round(coalesce((p->>'amount')::numeric, 0) / c, 2), v_fee, v_fee_gst, round(coalesce((p->>'net')::numeric, 0) / c, 2),
            lower(left(coalesce(p->>'currency', 'aud'), 3)), left(p->>'source', 255), left(p->>'intent', 255), left(p->>'invoice', 255),
            left(p->>'description', 500))
    on conflict (id) do nothing
    returning * into l;
    -- kept by another run at the same moment (the clock, and staff pressing Match now): that one posts it
    if found then v_new := true; else select * into l from stripe_lines where id = v_id for update; end if;
  end if;
  if not v_new and l.invoice is null and p->>'invoice' is not null then
    update stripe_lines set invoice = left(p->>'invoice', 255) where id = v_id returning * into l;
  end if;

  if v_new and l.currency = 'aud' then
    -- Stripe's fee on it, and a fee of Stripe's on its own (Radar, Billing, currency conversion: the amount is the fee):
    -- a cost to us, the GST in it claimed back
    v_fee := l.fee; v_fee_gst := l.fee_gst;
    if (l.category = 'fee' or l.type in ('stripe_fee', 'stripe_fx_fee')) and l.amount < 0 then
      v_fee := v_fee - l.amount; v_fee_gst := v_fee_gst + round(-l.amount / 11, 2);
    end if;
    if v_fee <> 0 then
      perform ledger_post('stripe', l.id, 'fee', l.created, null, null, left('Stripe fee: ' || coalesce(l.description, l.type), 300),
        jsonb_build_array(ledger_line('6120', v_fee - v_fee_gst), ledger_line('2210', v_fee_gst), ledger_line('1110', -v_fee)));
    end if;
    -- a payout to the bank (and one that came back)
    if l.category in ('payout', 'payout_reversal') or l.type in ('payout', 'payout_failure') then
      perform ledger_post('stripe', l.id, 'payout', l.created, null, null, left('Stripe payout: ' || coalesce(l.description, l.id), 300),
        jsonb_build_array(ledger_line('1100', -l.amount), ledger_line('1110', l.amount)));
    end if;
  end if;

  if v_new or (l.problem is not null and l.resolved_at is null) then
    select * into v_m from stripe_payment_of(l.intent, l.invoice);
    update stripe_lines set matched = v_m.matched, problem = stripe_line_problem(l) where id = v_id returning * into l;
    -- a refund of a payment never recorded: its payment needs nobody either
    if (l.category = 'refund' or l.type = 'refund') and v_m.matched is null and l.intent is not null then
      update stripe_lines s set problem = null
       where s.intent = l.intent and s.id <> l.id and (s.category = 'charge' or s.type in ('charge', 'payment')) and s.amount = -l.amount
         and s.problem is not null and s.resolved_at is null;
    end if;
  end if;
  return jsonb_build_object('id', l.id, 'new', v_new, 'matched', l.matched, 'problem', l.problem);
end $$;

-- What staff see, and Site health: when the clock last matched, how many lines, and how many still need a person
-- (health_marks 'stripe', with what the run says it did: payments recorded late, lines read)
create or replace function public.stripe_mark(p_run jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_old jsonb := (select value from health_marks where key = 'stripe');
begin
  v := coalesce(v_old, '{}'::jsonb) || coalesce(p_run, '{}'::jsonb) || jsonb_build_object(
    'problems', (select count(*) from stripe_lines where problem is not null and resolved_at is null),
    'lines', (select count(*) from stripe_lines),
    'last', (select max(created) from stripe_lines));
  insert into health_marks (key, at, value) values ('stripe', case when p_run is null then coalesce((select at from health_marks where key = 'stripe'), now()) else now() end, v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- Staff dealing with a line that needed a person, and saying how (the mark is counted again)
create or replace function public.admin_stripe_resolve(p_id text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_note text := left(btrim(coalesce(p_note, '')), 500); l stripe_lines%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) < 5 then raise exception 'stripe_note'; end if;
  update stripe_lines set resolved_at = now(), resolved_by = auth.uid(), resolved_note = v_note
   where id = p_id and problem is not null and resolved_at is null returning * into l;
  if not found then raise exception 'stripe_line_closed'; end if;
  perform stripe_mark(null);
  return jsonb_build_object('id', l.id, 'resolved_at', l.resolved_at);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. For staff and for Xero: costs with GST, and what Stripe left for a person
-- ---------------------------------------------------------------------------------------------------------------------
-- The file for Xero as before, now with costs: a cost that carries GST without its GST and marked "GST on Expenses"
-- (Xero works it out, so its BAS claims it), and neither GST account (Xero posts both). Stripe's payouts aren't in it:
-- Xero can't take a manual journal to a bank account, and gets each payout from its bank feed, coded to Card payments
-- (Stripe) when it's reconciled (each payout's journal balances on its own, so every day still does)
create or replace function public.ledger_xero_lines(p_from date, p_to date)
returns table (day date, sort int, code text, xero text, name text, tax text, amount numeric)
language sql stable security definer set search_path = public as $$
  with m as (
    select j.day, l.account, sum(l.amount) amt
      from ledger_journals j join ledger_lines l on l.journal_id = j.id
     where j.day between p_from and p_to and not (j.source = 'stripe' and j.event = 'payout')
     group by 1, 2
  ), lines as (
    select m.day, a.sort, a.code, coalesce(a.xero_code, a.code) xero, a.name,
           case when a.gst and a.kind = 'income' then 'GST on Income' when a.gst and a.kind = 'expense' then 'GST on Expenses' else 'BAS Excluded' end tax,
           m.amt amount
      from m join ledger_accounts a on a.code = m.account
     where m.account not in ('2200', '2210') and m.amt <> 0
  ), r as (
    select d.day, coalesce((select sum(m.amt) from m where m.day = d.day and m.account in ('2200', '2210')), 0)
             - coalesce((select sum(round(x.amount * 0.1, 2)) from lines x where x.day = d.day and x.tax <> 'BAS Excluded'), 0) amt
      from (select distinct m.day from m) d
  )
  select l.day, l.sort, l.code, l.xero, l.name, l.tax, l.amount from lines l
  union all
  select r.day, a.sort, a.code, coalesce(a.xero_code, a.code), a.name, 'BAS Excluded', r.amt
    from r join ledger_accounts a on a.code = '6190'
   where r.amt <> 0
$$;

-- A month of the books as before, with what Stripe left for a person (oldest first) and the latest match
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
    'check', (select jsonb_build_object('at', h.at, 'value', h.value) from health_marks h where h.key = 'ledger'),
    'stripe', jsonb_build_object(
      'mark', (select jsonb_build_object('at', h.at, 'value', h.value) from health_marks h where h.key = 'stripe'),
      'open', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'created', s.created, 'type', s.type, 'amount', s.amount,
          'description', s.description, 'problem', s.problem, 'intent', s.intent) order by s.created, s.id)
        from (select * from stripe_lines where problem is not null and resolved_at is null order by created, id limit 200) s), '[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.stripe_payment_of(text, text) from public, anon, authenticated;
grant execute on function public.stripe_payment_of(text, text) to service_role;
revoke execute on function public.stripe_line_problem(public.stripe_lines) from public, anon, authenticated;
revoke execute on function public.stripe_line(jsonb) from public, anon, authenticated;
revoke execute on function public.stripe_mark(jsonb) from public, anon, authenticated;
grant execute on function public.stripe_line(jsonb) to service_role;
grant execute on function public.stripe_mark(jsonb) to service_role;
revoke execute on function public.admin_stripe_resolve(text, text) from public, anon;
grant execute on function public.admin_stripe_resolve(text, text) to authenticated, service_role;
revoke execute on function public.ledger_xero_lines(date, date) from public, anon, authenticated;
grant execute on function public.ledger_xero_lines(date, date) to service_role;
revoke execute on function public.ledger_month(text) from public, anon;
grant execute on function public.ledger_month(text) to authenticated, service_role;
