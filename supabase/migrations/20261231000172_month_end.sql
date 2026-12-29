-- Month-end (docs/legal-basis.md section 126): what an accountant does with the books at the end of each month, on one page. What's left to
-- do before a month is done, its figures beside the month before's, the GST for the BAS, and closing it: from then on nothing's posted into it.
-- Anything that turns up later goes on the first open day, saying which day it's from, so what the accountant was given never changes.

create table public.month_closes (
  id bigint generated always as identity primary key,
  month date not null check (month = date_trunc('month', month)::date),
  closed_at timestamptz not null default now(),
  closed_by uuid references public.profiles(id) on delete set null,
  note text check (char_length(note) <= 500),
  -- the steps that weren't done when it was closed anyway (the note says why), and the figures as they were
  undone text[] not null default '{}',
  figures jsonb not null,
  reopened_at timestamptz,
  reopened_by uuid references public.profiles(id) on delete set null,
  reopened_why text check (char_length(reopened_why) between 5 and 500),
  constraint month_closes_reopened check ((reopened_at is null) = (reopened_why is null)),
  constraint month_closes_undone check (cardinality(undone) = 0 or char_length(note) >= 5)
);
create unique index month_closes_one on public.month_closes (month) where reopened_at is null;
alter table public.month_closes enable row level security;
revoke all on public.month_closes from anon, authenticated;
grant select, insert, update, delete on public.month_closes to service_role;

-- how often we give the tax office the GST, and on what basis (finance says, on the page)
insert into public.settings (key, value) values ('month_end', '{"every": "quarter", "basis": "accruals"}'::jsonb) on conflict (key) do nothing;

create or replace function public.month_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"remind": 15, "part": 50000, "latest": 40}'::jsonb
$$;

/** The last day that's closed: nothing's posted on it or before it. */
create or replace function public.month_closed_to() returns date
language sql stable security definer set search_path = public as $$
  select (max(month) + interval '1 month')::date - 1 from month_closes where reopened_at is null
$$;

/** Every posting to the books goes through here: as it was (migration 71), and never into a month that's closed. */
create or replace function public.ledger_post(p_source text, p_ref text, p_event text, p_at timestamptz, p_member uuid,
  p_lot bigint, p_memo text, p_lines jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_sum numeric; v_at timestamptz := coalesce(p_at, now());
  v_day date := (v_at at time zone 'Australia/Brisbane')::date; v_closed date;
begin
  select coalesce(sum(round((l->>'amount')::numeric, 2)), 0) into v_sum from jsonb_array_elements(p_lines) l;
  if v_sum <> 0 then raise exception 'The ledger didn''t add up: % % % is out by %', p_source, p_ref, p_event, v_sum; end if;
  if not exists (select 1 from jsonb_array_elements(p_lines) l where round((l->>'amount')::numeric, 2) <> 0) then return null; end if;
  -- a month that's closed takes nothing more (migration 172): what turns up late goes on the first open day, saying which day it's from
  perform pg_advisory_xact_lock_shared(hashtext('ledger.close'));
  v_closed := month_closed_to();
  if v_day <= v_closed then
    p_memo := concat_ws(' ', nullif(left(coalesce(p_memo, ''), 260), ''), '(from ' || to_char(v_day, 'FMDD FMMonth YYYY') || ')');
    v_day := v_closed + 1;
  end if;
  insert into ledger_journals (at, day, source, ref, event, member, lot_id, memo)
  values (v_at, v_day, p_source, p_ref, p_event, p_member, p_lot, left(coalesce(p_memo, ''), 300))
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

/**
 * The figures for a month (or any run of days), each account as the books have it: at the start, what moved, and at the end; how many of each thing there were;
 * what belongs to earlier days but came in after they were closed; whose balances we hold and who owes us; and what businesses owe on their accounts.
 */
create or replace function public.month_figures(p_from date, p_to date, p_whole boolean default true) returns jsonb
language sql stable security definer set search_path = public as $$
  with m as (
    select a.code, a.sort, coalesce(o.amt, 0) as opening, coalesce(x.dr, 0) as debit, coalesce(x.cr, 0) as credit
      from ledger_accounts a
      left join (select l.account, sum(l.amount) as amt from ledger_lines l join ledger_journals j on j.id = l.journal_id where j.day < p_from group by 1) o on o.account = a.code
      left join (select l.account, sum(greatest(l.amount, 0)) as dr, sum(greatest(-l.amount, 0)) as cr from ledger_lines l join ledger_journals j on j.id = l.journal_id
                  where j.day between p_from and p_to group by 1) x on x.account = a.code)
  select jsonb_build_object(
    'accounts', (select jsonb_agg(jsonb_build_object('code', code, 'opening', opening, 'debit', debit, 'credit', credit, 'closing', opening + debit - credit) order by sort) from m),
    'journals', (select count(*) from ledger_journals where day between p_from and p_to),
    'counts', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select source || '.' || event as k, count(*) as n from ledger_journals where day between p_from and p_to group by 1) c),
    'late', (select jsonb_build_object('n', count(*), 'from', min((at at time zone 'Australia/Brisbane')::date)) from ledger_journals where day between p_from and p_to and day > (at at time zone 'Australia/Brisbane')::date))
  || case when not p_whole then '{}'::jsonb else jsonb_build_object(
    -- members' balances at the end, one by one: what we hold for them, and what some of them owe us (AutoPay, or a fee that took them below nothing)
    'members', (select jsonb_build_object('held', coalesce(sum(b) filter (where b > 0), 0), 'holding', count(*) filter (where b > 0), 'owed', coalesce(-sum(b) filter (where b < 0), 0), 'owing', count(*) filter (where b < 0))
                  from (select -sum(l.amount) as b from ledger_lines l join ledger_journals j on j.id = l.journal_id where l.account = '2110' and l.member is not null and j.day <= p_to group by l.member) x),
    'businesses', (select jsonb_build_object('owed', coalesce(sum(b) filter (where b > 0), 0), 'owing', count(*) filter (where b > 0), 'credit', coalesce(-sum(b) filter (where b < 0), 0))
                  from (select sum(l.amount) as b from ledger_lines l join ledger_journals j on j.id = l.journal_id where l.account = '1130' and l.member is not null and j.day <= p_to group by l.member) x)) end
$$;

/** What members and businesses owed us for our fees at the end of a day, GST and all: on a cash basis it isn't sales yet. */
create or replace function public.month_owed_us(p_day date) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(greatest(b, 0)) from (select sum(l.amount) as b from ledger_lines l join ledger_journals j on j.id = l.journal_id
                     where l.account in ('1130', '2110') and l.member is not null and j.day <= p_day group by l.account, l.member) x), 0)
$$;

/**
 * The GST for a run of days, for the BAS: as the books have it (accruals: each fee when it's charged), and on a cash basis (when it's paid: the same, less what we
 * were still owed at the end and plus what we'd been owed at the start). Every fee of ours has GST in it, an eleventh.
 */
create or replace function public.month_bas(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (
    select coalesce(-sum(l.amount) filter (where a.kind = 'income'), 0) as fees, coalesce(-sum(l.amount) filter (where l.account = '2200'), 0) as gst,
           coalesce(sum(l.amount) filter (where a.kind = 'expense' and a.gst), 0) as costs, coalesce(sum(l.amount) filter (where l.account = '2210'), 0) as gst_costs
      from ledger_lines l join ledger_journals j on j.id = l.journal_id join ledger_accounts a on a.code = l.account where j.day between p_from and p_to),
  o as (select month_owed_us(p_from - 1) as before, month_owed_us(p_to) as after)
  select jsonb_build_object('from', p_from, 'to', p_to, 'sales', fees + gst, 'gst_sales', gst, 'purchases', costs + gst_costs, 'gst_purchases', gst_costs, 'net', gst - gst_costs,
    'owed_before', o.before, 'owed_after', o.after,
    'cash', jsonb_build_object('sales', fees + gst - (o.after - o.before), 'gst_sales', gst - round((o.after - o.before) / 11, 2), 'net', gst - round((o.after - o.before) / 11, 2) - gst_costs))
  from t, o
$$;

/** When a BAS is due: the 28th after a quarter ends (February's for October to December), or the 21st after a month does; the next business day if that isn't one. */
create or replace function public.bas_due(p_to date, p_every text) returns date
language plpgsql stable security definer set search_path = public as $$
declare d date;
begin
  d := (date_trunc('month', p_to) + interval '1 month')::date + case when p_every = 'month' then 20 else 27 end;
  if p_every <> 'month' and extract(month from p_to) = 12 then d := (d + interval '1 month')::date; end if;
  while extract(isodow from d) > 5 or exists (select 1 from public_holidays h where h.day = d and h.state = '') loop d := d + 1; end loop;
  return d;
end $$;

/**
 * What there is to do before a month's done, in order, each done or not, with what the page needs to say it. The ones a month can't be closed without: it's
 * ended, the ones before it are closed, and the books add up. The rest can be left, saying why.
 */
create or replace function public.month_steps(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_to date := (p_month + interval '1 month')::date; v_last date := v_to - 1;
  v_end timestamptz := v_to::timestamp at time zone 'Australia/Brisbane';
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_open date; s jsonb := '[]'::jsonb; m record; n int; a numeric; v jsonb; v_moved boolean;
begin
  s := s || jsonb_build_object('key', 'ended', 'must', true, 'done', v_to <= v_today, 'on', v_to);
  -- any month before it with something in it that isn't closed
  select min(date_trunc('month', j.day)::date) into v_open from ledger_journals j
   where j.day < p_month and not exists (select 1 from month_closes c where c.reopened_at is null and c.month = date_trunc('month', j.day)::date);
  s := s || jsonb_build_object('key', 'earlier', 'must', true, 'done', v_open is null, 'month', to_char(v_open, 'YYYY-MM'));
  select at, value into m from health_marks where key = 'ledger';
  v := m.value;
  s := s || jsonb_build_object('key', 'books', 'must', true, 'at', m.at,
    'done', m.at >= v_end and coalesce((v->>'total')::numeric, 1) = 0 and (v->>'unbalanced')::int = 0 and (v->>'members_off')::int = 0 and (v->>'unposted')::int = 0,
    'off', m.at is not null and (coalesce((v->>'total')::numeric, 0) <> 0 or (v->>'unbalanced')::int > 0 or (v->>'members_off')::int > 0 or (v->>'unposted')::int > 0));
  -- Stripe: read since the month ended, and nothing of the month's waiting for a person
  select at, value into m from health_marks where key = 'stripe';
  select count(*) into n from stripe_lines where problem is not null and resolved_at is null and created < v_end;
  select exists (select 1 from ledger_lines l join ledger_journals j on j.id = l.journal_id where l.account = '1110' and j.day between p_month and v_last) into v_moved;
  s := s || jsonb_build_object('key', 'stripe', 'must', false, 'done', (m.at >= v_end + interval '10 minutes' and n = 0) or (m.at is null and not v_moved), 'at', m.at, 'open', n, 'none', m.at is null and not v_moved);
  -- the bank: a statement that covers the month's last day, and nothing of the month's waiting for a person
  select at, value into m from health_marks where key = 'bank';
  select count(*) into n from bank_lines where problem is not null and resolved_at is null and day <= v_last;
  select exists (select 1 from ledger_lines l join ledger_journals j on j.id = l.journal_id where l.account in ('1100', '1120') and j.day between p_month and v_last) into v_moved;
  s := s || jsonb_build_object('key', 'bank', 'must', false, 'done', n = 0 and (not v_moved or coalesce((m.value->>'last_day')::date >= v_last, false)), 'last_day', m.value->>'last_day', 'open', n, 'none', not v_moved);
  -- the month's invoices to businesses, sent on the 1st
  select count(distinct account_id) into n from billing_charges where invoice_id is null and charged_at < v_end;
  s := s || jsonb_build_object('key', 'invoices', 'must', false, 'done', n = 0, 'open', n, 'sent', (select count(*) from billing_invoices i where i.month = p_month),
    'none', n = 0 and not exists (select 1 from billing_invoices i where i.month = p_month));
  -- to look at: what our team changed by hand, and cash-outs asked for by then and still to pay
  select count(*), coalesce(sum(abs(amount)), 0) into n, a from month_by_hand(p_month, v_last);
  s := s || jsonb_build_object('key', 'hand', 'must', false, 'look', true, 'done', n = 0, 'open', n, 'amount', a);
  select count(*), coalesce(sum(w.payout), 0) into n, a from balance_withdrawals w where w.requested_at < v_end and (w.status = 'requested' or w.paid_at >= v_end);
  s := s || jsonb_build_object('key', 'cashouts', 'must', false, 'look', true, 'done', n = 0, 'open', n, 'amount', a);
  return s;
end $$;

/** What our team did by hand in a run of days: balances put up or down, and our fees given back. Each with why, and who. */
create or replace function public.month_by_hand(p_from date, p_to date) returns table(at timestamptz, kind text, what text, amount numeric, why text, by_id uuid, member uuid)
language sql stable security definer set search_path = public as $$
  select e.created_at, 'adjustment', null::text, e.amount, e.note, e.created_by, e.user_id from balance_entries e
   where e.kind = 'adjustment' and e.created_at >= p_from::timestamp at time zone 'Australia/Brisbane' and e.created_at < (p_to + 1)::timestamp at time zone 'Australia/Brisbane'
  union all
  select r.done_at, 'refund', r.what, -r.amount, r.why, r.by_staff, r.user_id from fee_refunds r
   where r.status = 'done' and r.by_staff is not null and r.done_at >= p_from::timestamp at time zone 'Australia/Brisbane' and r.done_at < (p_to + 1)::timestamp at time zone 'Australia/Brisbane'
$$;

create or replace function public.month_of(p_month text) returns date
language sql immutable set search_path = public as $$
  select case when coalesce(p_month, '') ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then (p_month || '-01')::date end
$$;

/** Admin → Month-end: a month (the earliest that's ended and isn't closed, unless one's asked for), what's left to do, its figures, the GST, and what's been closed. */
create or replace function public.admin_month_end(p_month text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Australia/Brisbane')::date; v_this date := date_trunc('month', v_today)::date;
  v_first date := (select date_trunc('month', min(day))::date from ledger_journals);
  v_month date := month_of(p_month); v_last date; c month_closes%rowtype; v_set jsonb; v_from date; v_to date; v_steps jsonb; l jsonb := month_limits();
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_month is null then
    select min(date_trunc('month', j.day)::date) into v_month from ledger_journals j
     where j.day < v_this and not exists (select 1 from month_closes x where x.reopened_at is null and x.month = date_trunc('month', j.day)::date);
    v_month := coalesce(v_month, (v_this - interval '1 month')::date);
  end if;
  v_last := (v_month + interval '1 month')::date - 1;
  select * into c from month_closes x where x.month = v_month and x.reopened_at is null;
  v_steps := month_steps(v_month);
  v_set := coalesce((select value from settings where key = 'month_end'), '{}'::jsonb);
  -- the BAS this month's part of
  v_from := case when v_set->>'every' = 'month' then v_month else date_trunc('quarter', v_month)::date end;
  v_to := (v_from + case when v_set->>'every' = 'month' then interval '1 month' else interval '3 months' end)::date - 1;
  return jsonb_build_object(
    'month', to_char(v_month, 'YYYY-MM'), 'from', v_month, 'to', v_last, 'ended', v_last < v_today, 'first', to_char(v_first, 'YYYY-MM'), 'last', to_char(v_this, 'YYYY-MM'),
    'closed', case when c.id is null then null else jsonb_build_object('id', c.id, 'at', c.closed_at, 'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = c.closed_by),
                'note', c.note, 'undone', to_jsonb(c.undone), 'latest', c.month = (select max(x.month) from month_closes x where x.reopened_at is null)) end,
    'steps', v_steps,
    -- a month that's closed is shown as it was closed
    'figures', coalesce(c.figures, month_figures(v_month, v_last)),
    'before', case when v_month > v_first then coalesce((select x.figures from month_closes x where x.month = (v_month - interval '1 month')::date and x.reopened_at is null), month_figures((v_month - interval '1 month')::date, v_month - 1, false)) end,
    'names', (select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'kind', a.kind, 'gst', a.gst, 'xero', coalesce(a.xero_code, a.code)) order by a.sort) from ledger_accounts a),
    'hand', coalesce((select jsonb_agg(jsonb_build_object('at', h.at, 'kind', h.kind, 'what', h.what, 'amount', h.amount, 'why', h.why, 'member', h.member, 'name', (select n.name from member_names n where n.user_id = h.member),
                'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = h.by_id)) order by h.at desc) from (select * from month_by_hand(v_month, v_last) order by at desc limit (l->>'latest')::int) h), '[]'::jsonb),
    'bas', month_bas(v_from, v_to) || jsonb_build_object('every', coalesce(v_set->>'every', 'quarter'), 'basis', coalesce(v_set->>'basis', 'accruals'), 'due', bas_due(v_to, coalesce(v_set->>'every', 'quarter')), 'ended', v_to < v_today,
             'closed', not exists (select 1 from generate_series(v_from, v_to, interval '1 month') g where exists (select 1 from ledger_journals j where j.day >= g::date and j.day < (g + interval '1 month')::date)
                                     and not exists (select 1 from month_closes x where x.month = g::date and x.reopened_at is null)) and v_to < v_today),
    -- the file for Xero: when it was last downloaded for the whole month (or both its halves), and whether that was after anything was last posted in it
    'xero', (select jsonb_build_object('at', x.at, 'after', x.at >= greatest((select max(j.created_at) from ledger_journals j where j.day between v_month and v_last), c.closed_at)) from (
        select greatest(max(e.at) filter (where e.f <= v_month and e.t >= v_last),
                        case when bool_or(e.f <= v_month and e.t >= v_month + 14) and bool_or(e.f <= v_month + 15 and e.t >= v_last)
                             then least(max(e.at) filter (where e.f <= v_month and e.t >= v_month + 14), max(e.at) filter (where e.f <= v_month + 15 and e.t >= v_last)) end) as at
          from (select t.at, (t.detail->>'from')::date as f, (t.detail->>'to')::date as t from admin_audit t
                 where t.action = 'export ledger' and t.outcome = 'ok' and t.at >= v_month and t.detail->>'from' ~ '^\d{4}-\d\d-\d\d$' and t.detail->>'to' ~ '^\d{4}-\d\d-\d\d$') e) x),
    'parts', (select greatest(1, ceil(count(*)::numeric / (l->>'part')::int))::int from ledger_lines x join ledger_journals j on j.id = x.journal_id where j.day between v_month and v_last),
    'settings', v_set,
    'log', coalesce((select jsonb_agg(z.x order by z.at desc) from (
        select e.at, jsonb_build_object('month', to_char(e.month, 'YYYY-MM'), 'what', e.what, 'at', e.at, 'why', e.why, 'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = e.who)) as x from (
          select month, 'closed' as what, closed_at as at, note as why, closed_by as who from month_closes union all select month, 'reopened', reopened_at, reopened_why, reopened_by from month_closes where reopened_at is not null) e order by e.at desc limit 20) z), '[]'::jsonb));
end $$;

/**
 * Closing a month: from now on nothing's posted into it. Everything it must have is done; anything else that isn't can be left, saying why. The figures are kept as
 * they are now, with every posting held until they are (ledger_post() waits its turn).
 */
create or replace function public.admin_month_close(p_month text, p_note text default null, p_anyway boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_month date := month_of(p_month); v_note text := nullif(left(trim(coalesce(p_note, '')), 500), ''); v_steps jsonb; v_left text[]; v_id bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_month is null then raise exception 'month_end:that isn''t a month'; end if;
  perform pg_advisory_xact_lock(hashtext('ledger.close'));
  if exists (select 1 from month_closes where month = v_month and reopened_at is null) then raise exception 'month_end:that month''s closed already'; end if;
  if v_month < (select date_trunc('month', min(day)) from ledger_journals) or not exists (select 1 from ledger_journals) then raise exception 'month_end:there''s nothing in the books for that month'; end if;
  perform ledger_check_mark();
  v_steps := month_steps(v_month);
  if not (v_steps->0->>'done')::boolean then raise exception 'month_end:it hasn''t ended yet'; end if;
  if not (v_steps->1->>'done')::boolean then raise exception 'month_end:close % first', to_char((v_steps->1->>'month' || '-01')::date, 'FMMonth YYYY'); end if;
  if not (v_steps->2->>'done')::boolean then raise exception 'month_end:the books don''t add up, so it can''t be closed until they do'; end if;
  select coalesce(array_agg(x->>'key' order by o), '{}') into v_left from jsonb_array_elements(v_steps) with ordinality t(x, o) where not (x->>'done')::boolean and not coalesce((x->>'look')::boolean, false);
  if cardinality(v_left) > 0 and not coalesce(p_anyway, false) then raise exception 'month_end:there''s something left to do first'; end if;
  if cardinality(v_left) > 0 and char_length(coalesce(v_note, '')) < 5 then raise exception 'month_end:say why you''re closing it with that left to do'; end if;
  insert into month_closes (month, closed_by, note, undone, figures) values (v_month, (select auth.uid()), v_note, v_left, month_figures(v_month, (v_month + interval '1 month')::date - 1)) returning id into v_id;
  perform month_end_mark();
  return jsonb_build_object('id', v_id, 'month', p_month, 'undone', to_jsonb(v_left));
end $$;

/** An owner opens the last one closed again, saying why. What was put on the first open day since stays there. */
create or replace function public.admin_month_reopen(p_month text, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_month date := month_of(p_month); v_why text := nullif(left(trim(coalesce(p_why, '')), 500), ''); c month_closes%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not ('owner' = any(staff_roles_of((select auth.uid())))) then raise exception 'month_end:only an owner can open a month again'; end if;
  perform pg_advisory_xact_lock(hashtext('ledger.close'));
  select * into c from month_closes where month = v_month and reopened_at is null for update;
  if not found then raise exception 'month_end:that month isn''t closed'; end if;
  if exists (select 1 from month_closes where month > v_month and reopened_at is null) then raise exception 'month_end:open the month after it first'; end if;
  if char_length(coalesce(v_why, '')) < 5 then raise exception 'reason_needed'; end if;
  update month_closes set reopened_at = now(), reopened_by = (select auth.uid()), reopened_why = v_why where id = c.id;
  perform month_end_mark();
  return jsonb_build_object('month', p_month, 'open', true);
end $$;

create or replace function public.admin_month_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := coalesce((select value from settings where key = 'month_end'), '{}'::jsonb);
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p ? 'every' and coalesce(p->>'every', '') not in ('month', 'quarter') then raise exception 'month_end:say whether it''s each month or each quarter'; end if;
  if p ? 'basis' and coalesce(p->>'basis', '') not in ('accruals', 'cash') then raise exception 'month_end:say whether it''s accruals or cash'; end if;
  if not (p ? 'every' or p ? 'basis') then raise exception 'month_end:there''s nothing to change'; end if;
  v := v || jsonb_strip_nulls(jsonb_build_object('every', p->'every', 'basis', p->'basis'));
  insert into settings (key, value) values ('month_end', v) on conflict (key) do update set value = excluded.value;
  return v;
end $$;

/**
 * A month as a spreadsheet: 'accounts' (each account at the start and end), 'journals' (every line posted, 50,000 to a file), 'balances' (each member's, by member name),
 * 'businesses' (what each owes on its account, and since when) or 'hand' (what our team changed). Amounts are the books' own: debits up, credits down.
 */
create or replace function public.admin_month_sheet(p_month text, p_what text, p_part integer default 1) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_month date := month_of(p_month); v_last date; v_head jsonb; v_rows jsonb; v_part int := greatest(1, coalesce(p_part, 1)); v_size int := (month_limits()->>'part')::int;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_month is null then raise exception 'month_end:that isn''t a month'; end if;
  v_last := (v_month + interval '1 month')::date - 1;
  if p_what = 'accounts' then
    v_head := '["Code", "Account", "Code in Xero", "At the start", "Debits", "Credits", "At the end"]';
    select jsonb_agg(jsonb_build_array(a.code, a.name, coalesce(a.xero_code, a.code), f.x->'opening', f.x->'debit', f.x->'credit', f.x->'closing') order by a.sort) into v_rows
      from jsonb_array_elements(coalesce((select figures from month_closes where month = v_month and reopened_at is null), month_figures(v_month, v_last, false))->'accounts') f(x) join ledger_accounts a on a.code = f.x->>'code';
  elsif p_what = 'journals' then
    v_head := '["Day", "Happened", "What", "Reference", "Listing", "Member", "Account", "Name", "Debit", "Credit", "Note"]';
    select jsonb_agg(jsonb_build_array(x.day, to_char(x.at at time zone 'Australia/Brisbane', 'YYYY-MM-DD HH24:MI'), replace(x.source, '_', ' ') || ' ' || replace(x.event, '_', ' '), x.ref, x.lot_id, x.name, x.account, x.account_name,
             case when x.amount > 0 then x.amount end, case when x.amount < 0 then -x.amount end, x.memo) order by x.journal, x.line) into v_rows
      from (select j.day, j.at, j.source, j.event, j.ref, j.lot_id, j.memo, n.name, l.account, a.name as account_name, l.amount, j.id as journal, l.id as line
              from ledger_journals j join ledger_lines l on l.journal_id = j.id join ledger_accounts a on a.code = l.account left join member_names n on n.user_id = coalesce(l.member, j.member)
             where j.day between v_month and v_last order by j.id, l.id offset (v_part - 1) * v_size limit v_size) x;
  elsif p_what = 'balances' then
    v_head := '["Member", "Balance"]';
    select jsonb_agg(jsonb_build_array(coalesce(n.name, 'No member name (' || left(x.member::text, 8) || ')'), x.b) order by x.b desc, x.member) into v_rows
      from (select l.member, -sum(l.amount) as b from ledger_lines l join ledger_journals j on j.id = l.journal_id where l.account = '2110' and l.member is not null and j.day <= v_last group by 1 having sum(l.amount) <> 0) x
      left join member_names n on n.user_id = x.member;
  elsif p_what = 'businesses' then
    v_head := '["Business", "ABN", "Owed", "Of that, past due", "Oldest due"]';
    -- what's past due at the month's end: its invoices due by then, less everything it's paid, the oldest first
    select jsonb_agg(jsonb_build_array(p.company_name, p.abn, x.owed, greatest(0, least(x.owed, d.due - y.paid)), (select min(i.due_on) from (select i.due_on, sum(i.total) over (order by i.due_on, i.id) as run from billing_invoices i where i.user_id = x.member and i.due_on <= v_last) i where i.run > y.paid))
             order by x.owed desc, x.member) into v_rows
      from (select l.member, sum(l.amount) as owed from ledger_lines l join ledger_journals j on j.id = l.journal_id where l.account = '1130' and l.member is not null and j.day <= v_last group by 1 having sum(l.amount) <> 0) x
      join profiles p on p.id = x.member
      cross join lateral (select coalesce(sum(i.total), 0) as due from billing_invoices i where i.user_id = x.member and i.due_on <= v_last) d
      cross join lateral (select coalesce(sum(b.amount), 0) as paid from billing_payments b where b.user_id = x.member and b.status = 'paid' and (b.paid_at at time zone 'Australia/Brisbane')::date <= v_last) y;
  elsif p_what = 'hand' then
    v_head := '["When", "What", "Amount", "Why", "Member", "By"]';
    select jsonb_agg(jsonb_build_array(to_char(h.at at time zone 'Australia/Brisbane', 'YYYY-MM-DD HH24:MI'), case h.kind when 'adjustment' then 'Balance adjusted' else 'Refund: ' || coalesce(h.what, 'a fee') end, h.amount, h.why,
             (select n.name from member_names n where n.user_id = h.member), (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = h.by_id)) order by h.at) into v_rows from month_by_hand(v_month, v_last) h;
  else raise exception 'month_end:choose which spreadsheet';
  end if;
  return jsonb_build_object('name', 'tyrebiter-' || p_month || '-' || p_what || case when p_what = 'journals' and v_part > 1 then '-' || v_part else '' end || '.csv', 'head', v_head, 'rows', coalesce(v_rows, '[]'::jsonb));
end $$;

/**
 * For Site health, daily and as a month's closed or opened: the earliest month that's ended and isn't closed, and any closed month the books no longer agree with (nothing
 * we have can change one, so that's a fault). Nothing's said until the first month has been closed.
 */
create or replace function public.month_end_mark(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_today date := (p_now at time zone 'Australia/Brisbane')::date; v_open date;
begin
  select min(date_trunc('month', j.day)::date) into v_open from ledger_journals j
   where j.day < date_trunc('month', v_today) and not exists (select 1 from month_closes c where c.reopened_at is null and c.month = date_trunc('month', j.day)::date);
  v := jsonb_build_object('used', exists (select 1 from month_closes), 'open', to_char(v_open, 'YYYY-MM'), 'days', v_today - ((v_open + interval '1 month')::date),
    -- what moved in each of the last closed months, account by account, against what had moved when it was closed
    'changed', coalesce((select jsonb_agg(to_char(c.month, 'YYYY-MM') order by c.month) from month_closes c
       where c.reopened_at is null and c.month >= (v_today - interval '15 months') and exists (
         select 1 from (select x->>'code' as code, (x->>'debit')::numeric as dr, (x->>'credit')::numeric as cr from jsonb_array_elements(c.figures->'accounts') x) a
           full join (select l.account as code, sum(greatest(l.amount, 0)) as dr, sum(greatest(-l.amount, 0)) as cr from ledger_lines l join ledger_journals j on j.id = l.journal_id
                       where j.day >= c.month and j.day < (c.month + interval '1 month')::date group by 1) b on b.code = a.code
          where coalesce(a.dr, 0) <> coalesce(b.dr, 0) or coalesce(a.cr, 0) <> coalesce(b.cr, 0))), '[]'::jsonb));
  insert into health_marks (key, at, value) values ('month_end', p_now, v) on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

revoke all on function public.month_limits(), public.month_closed_to(), public.month_figures(date, date, boolean), public.month_owed_us(date), public.month_bas(date, date), public.bas_due(date, text), public.month_steps(date),
  public.month_by_hand(date, date), public.month_of(text), public.admin_month_end(text), public.admin_month_close(text, text, boolean), public.admin_month_reopen(text, text), public.admin_month_settings(jsonb),
  public.admin_month_sheet(text, text, integer), public.month_end_mark(timestamptz) from public, anon, authenticated;
grant execute on function public.month_limits(), public.month_closed_to(), public.month_figures(date, date, boolean), public.month_owed_us(date), public.month_bas(date, date), public.bas_due(date, text), public.month_steps(date),
  public.month_by_hand(date, date), public.month_of(text), public.month_end_mark(timestamptz) to service_role;
grant execute on function public.admin_month_end(text), public.admin_month_close(text, text, boolean), public.admin_month_reopen(text, text), public.admin_month_settings(jsonb), public.admin_month_sheet(text, text, integer) to authenticated, service_role;
