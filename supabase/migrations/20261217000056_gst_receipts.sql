-- Monthly GST receipts (Rory, 17 December 2026: the Trade Me way). Trade Me gives a GST receipt for each month's
-- charges on a member's account, from My Trade Me's account statement. Ours are for the fees charged to a member that
-- have no tax invoice of their own: the top-up fee, the cash-out fee and the success fee on parts (a success fee given
-- back when the sale falls through is taken off, in the month it's given back). Listing fees and promotions, and store
-- payments, keep their own tax invoices, so nothing is invoiced twice. Months are Brisbane's, and a month's receipt is
-- ready once the month has ended, so it never changes after it's issued.

-- every fee for one member between two moments (server only: the members' own come through the two functions below)
create or replace function public.gst_receipt_rows(p_user uuid, p_from timestamptz, p_to timestamptz)
returns table (at timestamptz, kind text, amount numeric, ref text, base numeric, lot_id bigint, title text)
language sql stable security definer set search_path = public as $$
  select t.paid_at, 'topup_fee', t.fee, t.reference, t.amount, null::bigint, null::text
    from balance_topups t
    where t.user_id = p_user and t.status = 'paid' and t.fee > 0 and t.paid_at >= p_from and t.paid_at < p_to
  union all
  select w.paid_at, 'cashout_fee', w.fee, null, w.amount, null, null
    from balance_withdrawals w
    where w.user_id = p_user and w.status = 'paid' and w.fee > 0 and w.paid_at >= p_from and w.paid_at < p_to
  union all
  select e.created_at, case when e.kind = 'success_fee' then 'success_fee' else 'success_refund' end, -e.amount, null, null, e.lot_id, l.title
    from balance_entries e left join lots l on l.id = e.lot_id
    where e.user_id = p_user and e.created_at >= p_from and e.created_at < p_to
      and (e.kind = 'success_fee' or (e.kind = 'refund' and e.invoice_id is not null))
$$;
revoke execute on function public.gst_receipt_rows(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.gst_receipt_rows(uuid, timestamptz, timestamptz) to service_role;

-- the member's months with a receipt ready, newest first: the month, its total and how many fees (seven years back,
-- the time the tax office asks records to be kept)
create or replace function public.my_gst_receipts() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'total', x.total, 'lines', x.lines) order by x.month desc), '[]'::jsonb)
  from (
    select to_char(brisbane_month(r.at), 'YYYY-MM') as month, sum(r.amount) as total, count(*)::int as lines
    from gst_receipt_rows((select auth.uid()), now() - interval '7 years',
      (date_trunc('month', now() at time zone 'Australia/Brisbane')) at time zone 'Australia/Brisbane') r
    group by 1
  ) x
$$;
revoke execute on function public.my_gst_receipts() from public, anon;
grant execute on function public.my_gst_receipts() to authenticated, service_role;

-- one month's receipt for the member: every fee in it, and who it's made out to (null when the month isn't over, has no
-- fees, or isn't a month)
create or replace function public.my_gst_receipt(p_month text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_user uuid := auth.uid(); v_from timestamptz; v_to timestamptz;
begin
  if v_user is null or p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then return null; end if;
  v_from := (p_month || '-01')::timestamp at time zone 'Australia/Brisbane';
  v_to := ((p_month || '-01')::date + interval '1 month')::timestamp at time zone 'Australia/Brisbane';
  if v_to > now() then return null; end if;
  return (
    select jsonb_build_object(
      'month', p_month,
      'lines', jsonb_agg(jsonb_build_object('at', r.at, 'kind', r.kind, 'amount', r.amount, 'ref', r.ref, 'base', r.base, 'lot_id', r.lot_id, 'title', r.title)
                 order by r.at, r.kind),
      'who', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email,
                'company_name', p.company_name, 'abn', p.abn) from profiles p where p.id = v_user))
    from gst_receipt_rows(v_user, v_from, v_to) r
    having count(*) > 0);
end $$;
revoke execute on function public.my_gst_receipt(text) from public, anon;
grant execute on function public.my_gst_receipt(text) to authenticated, service_role;
