-- The money engine, part 3: matching the bank statement (stage 1 of the ecosystem plan, docs/ecosystem-plan.md).
--
-- Staff upload the bank's statement on Admin → Money (the CSV their internet banking exports); the API reads its lines
-- (each bank's own columns) and hands them here, where each is kept once, however often the same days are uploaded, and
-- matched:
--  - A deposit naming a top-up's reference (TU0000123) records that PayID or bank top-up straight away, the way staff do
--    on Balances (the member is told and, from $10, authenticated). One already recorded by hand is matched to it.
--  - A payment out of a cash-out's payout, within a week of staff marking it paid, is matched to that cash-out.
--  - A deposit of one of Stripe's payouts, within the week a payout takes, is matched to it.
--  - Everything else (a deposit without a reference, an amount that doesn't fit, a bank fee, interest) waits on Money
--    for a person, who puts it right and says how.
-- A matched top-up or cash-out moves its money from PayID and bank transfers (in transit) into or out of the bank
-- account in the books, so the bank account follows the statement; Stripe's payouts are posted there already
-- (migration 72). The file for Xero leaves these out: Xero has the bank account from its own bank feed.

alter table public.ledger_journals drop constraint if exists ledger_journals_source_check;
alter table public.ledger_journals add constraint ledger_journals_source_check
  check (source in ('topup', 'withdrawal', 'listing_fee', 'store_payment', 'balance_entry', 'stripe', 'bank'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Statements and their lines
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.bank_files (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 200),
  uploaded_by uuid,
  uploaded_at timestamptz not null default now(),
  lines int not null default 0,
  added int not null default 0,
  first_day date,
  last_day date
);
alter table public.bank_files enable row level security;
revoke all on public.bank_files from anon, authenticated;

create table if not exists public.bank_lines (
  id bigint generated always as identity primary key,
  file_id bigint references public.bank_files(id),
  fingerprint text not null unique,                            -- the day, amount, words and balance (and which of identical lines)
  day date not null,
  amount numeric(14,2) not null check (amount <> 0),           -- in positive, out negative
  description text not null check (char_length(description) <= 500),
  balance numeric(14,2),                                       -- the balance after it, where the bank shows one
  matched text,                                                -- what of ours it is: topup:12, withdrawal:5, stripe:txn_…
  problem text check (char_length(problem) <= 300),            -- why a person needs to look (null: nothing to do)
  resolved_at timestamptz,
  resolved_by uuid,
  resolved_note text check (char_length(resolved_note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists bank_lines_day on public.bank_lines (day);
create unique index if not exists bank_lines_matched on public.bank_lines (matched) where matched is not null;
create index if not exists bank_lines_open on public.bank_lines (day) where problem is not null and resolved_at is null;
alter table public.bank_lines enable row level security;
revoke all on public.bank_lines from anon, authenticated;
-- (no row-by-row admin log: the upload and each line dealt with are staff actions, which the API logs once each)

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Matching a line: 'recorded' (a top-up recorded from it now), 'matched', or 'problem'
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.bank_line_match(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare l bank_lines%rowtype; t balance_topups%rowtype; w balance_withdrawals%rowtype; s stripe_lines%rowtype;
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
  if v_matched like 'topup:%' or v_matched like 'withdrawal:%' then
    perform ledger_post('bank', l.id::text, 'posted', (l.day::timestamp + interval '12 hours') at time zone 'Australia/Brisbane', null, null,
      left('Bank statement: ' || l.description, 300), jsonb_build_array(ledger_line('1100', l.amount), ledger_line('1120', -l.amount)));
  end if;
  return case when v_problem is not null then 'problem' else v_out end;
end $$;

-- What staff see, and Site health: the latest statement, how many lines, and how many still need a person
-- (health_marks 'bank', with what the upload did)
create or replace function public.bank_mark(p_run jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := coalesce((select value from health_marks where key = 'bank'), '{}'::jsonb) || coalesce(p_run, '{}'::jsonb) || jsonb_build_object(
    'problems', (select count(*) from bank_lines where problem is not null and resolved_at is null),
    'lines', (select count(*) from bank_lines),
    'last_day', (select max(day) from bank_lines));
begin
  insert into health_marks (key, at, value) values ('bank', case when p_run is null then coalesce((select at from health_marks where key = 'bank'), now()) else now() end, v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- A statement uploaded by staff: its lines as the API read them ([{ day: 'YYYY-MM-DD', amount, description, balance }],
-- in the file's order), each kept once, the new ones matched oldest first, then those still waiting for a person
-- matched again (their top-up may have been recorded since). What it did.
create or replace function public.bank_statement(p_name text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_file bigint; x jsonb; v_seen jsonb := '{}'::jsonb; v_key text; v_n int; v_id bigint; v_new bigint[] := '{}';
  v_day date; v_amount numeric; v_desc text; v_balance numeric; v_out text; i bigint;
  v_recorded int := 0; v_matched int := 0; v_problems int := 0;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'bank_empty'; end if;
  if jsonb_array_length(p_lines) > 5000 then raise exception 'bank_too_many'; end if;
  insert into bank_files (name, uploaded_by, lines) values (left(coalesce(nullif(btrim(p_name), ''), 'statement.csv'), 200), auth.uid(), jsonb_array_length(p_lines))
  returning id into v_file;
  for x in select value from jsonb_array_elements(p_lines) loop
    begin
      v_day := (x->>'day')::date; v_amount := round((x->>'amount')::numeric, 2); v_balance := round((x->>'balance')::numeric, 2);
    exception when others then raise exception 'bank_line';
    end;
    v_desc := left(regexp_replace(btrim(coalesce(x->>'description', '')), '\s+', ' ', 'g'), 500);
    if v_day is null or v_amount is null or v_amount = 0 or v_day > current_date + 1 or v_day < date '2020-01-01' then raise exception 'bank_line'; end if;
    -- identical lines in one file (two $4.50 coffees on a day) are told apart by their count, so the same days uploaded
    -- again add nothing
    v_key := v_day || '|' || v_amount || '|' || v_desc || '|' || coalesce(v_balance::text, '');
    v_n := coalesce((v_seen->>v_key)::int, 0) + 1;
    v_seen := v_seen || jsonb_build_object(v_key, v_n);
    v_id := null;
    insert into bank_lines (file_id, fingerprint, day, amount, description, balance)
    values (v_file, md5(v_key || '|' || v_n), v_day, v_amount, v_desc, v_balance)
    on conflict (fingerprint) do nothing
    returning id into v_id;
    if v_id is not null then v_new := v_new || v_id; end if;
  end loop;
  update bank_files f set added = cardinality(v_new),
         first_day = (select min((e->>'day')::date) from jsonb_array_elements(p_lines) e),
         last_day = (select max((e->>'day')::date) from jsonb_array_elements(p_lines) e)
   where f.id = v_file;
  for i in select b.id from bank_lines b where b.id = any(v_new) or (b.problem is not null and b.resolved_at is null) order by b.day, b.id loop
    v_out := bank_line_match(i);
    if v_out = 'recorded' then v_recorded := v_recorded + 1;
    elsif v_out = 'matched' then v_matched := v_matched + 1;
    elsif v_out = 'problem' then v_problems := v_problems + 1; end if;
  end loop;
  return bank_mark(jsonb_build_object('file', (select name from bank_files where id = v_file), 'read', jsonb_array_length(p_lines),
    'added', cardinality(v_new), 'recorded', v_recorded, 'matched_now', v_matched));
end $$;

-- Staff dealing with a line that needed a person, and saying how (the mark is counted again)
create or replace function public.admin_bank_resolve(p_id bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_note text := left(btrim(coalesce(p_note, '')), 500); l bank_lines%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) < 5 then raise exception 'bank_note'; end if;
  update bank_lines set resolved_at = now(), resolved_by = auth.uid(), resolved_note = v_note
   where id = p_id and problem is not null and resolved_at is null returning * into l;
  if not found then raise exception 'bank_line_closed'; end if;
  perform bank_mark(null);
  return jsonb_build_object('id', l.id, 'resolved_at', l.resolved_at);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. For staff and for Xero
-- ---------------------------------------------------------------------------------------------------------------------
-- The file for Xero as before, without the bank account's journals (Stripe's payouts, and what the statement matched):
-- Xero has the bank account from its own bank feed, and can't take a manual journal to it
create or replace function public.ledger_xero_lines(p_from date, p_to date)
returns table (day date, sort int, code text, xero text, name text, tax text, amount numeric)
language sql stable security definer set search_path = public as $$
  with m as (
    select j.day, l.account, sum(l.amount) amt
      from ledger_journals j join ledger_lines l on l.journal_id = j.id
     where j.day between p_from and p_to and not (j.source = 'stripe' and j.event = 'payout') and j.source <> 'bank'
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

-- A month of the books as before, with the bank statement's lines left for a person (oldest first) and its mark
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
        from (select * from stripe_lines where problem is not null and resolved_at is null order by created, id limit 200) s), '[]'::jsonb)),
    'bank', jsonb_build_object(
      'mark', (select jsonb_build_object('at', h.at, 'value', h.value) from health_marks h where h.key = 'bank'),
      'open', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'day', b.day, 'amount', b.amount, 'description', b.description,
          'balance', b.balance, 'problem', b.problem) order by b.day, b.id)
        from (select * from bank_lines where problem is not null and resolved_at is null order by day, id limit 200) b), '[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.bank_line_match(bigint) from public, anon, authenticated;
revoke execute on function public.bank_mark(jsonb) from public, anon, authenticated;
grant execute on function public.bank_mark(jsonb) to service_role;
revoke execute on function public.bank_statement(text, jsonb) from public, anon;
grant execute on function public.bank_statement(text, jsonb) to authenticated, service_role;
revoke execute on function public.admin_bank_resolve(bigint, text) from public, anon;
grant execute on function public.admin_bank_resolve(bigint, text) to authenticated, service_role;
revoke execute on function public.ledger_xero_lines(date, date) from public, anon, authenticated;
grant execute on function public.ledger_xero_lines(date, date) to service_role;
revoke execute on function public.ledger_month(text) from public, anon;
grant execute on function public.ledger_month(text) to authenticated, service_role;
