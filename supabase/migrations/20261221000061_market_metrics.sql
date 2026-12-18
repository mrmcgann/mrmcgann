-- The information machine's numbers in the marketplace (phase 2, part 7 of the rebuild; register section 27).
--
-- The daily metrics counted the agent model's money: the buyer's premium, admin and seller fees and kept deposits.
-- The marketplace has none of those, so Insights showed Tyrebiter's revenue as $0 however many listing fees came in,
-- and "verified to bid" counted photo ID checks the marketplace doesn't use (members are authenticated by their first
-- top-up instead). compute_daily_metrics() now adds the marketplace's own in platform mode:
--   listing_fees  listing fees and promotions paid that day, less those refunded that day
--   success_fees  success fees (parts and stereos) taken that day, less those given back that day
--   store_fees    stores' monthly payments and setups paid that day
--   balance_fees  top-up fees and cash-out fees paid that day
-- each ex GST (every fee includes it), and revenue as their sum; id_verified becomes the members authenticated that
-- day, and members_verified (today's) the authenticated members who aren't suspended. The agent model's lines are
-- untouched, and off the marketplace nothing changes.

alter function public.compute_daily_metrics(date, boolean) rename to compute_daily_metrics_core;
revoke execute on function public.compute_daily_metrics_core(date, boolean) from public, anon, authenticated;
grant execute on function public.compute_daily_metrics_core(date, boolean) to service_role;

-- Tyrebiter's own fees on one Brisbane day, ex GST, less refunds.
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
       - coalesce((select sum(e.amount) from balance_entries e, b where e.kind = 'refund' and e.invoice_id is not null and e.created_at >= b.f and e.created_at < b.t), 0)) / 1.1, 2)
  union all
  select 'store_fees', coalesce((select sum(sp.amount - sp.gst) from store_payments sp, b where sp.status = 'paid' and sp.paid_at >= b.f and sp.paid_at < b.t), 0)
  union all
  select 'balance_fees', round((
         coalesce((select sum(tp.fee) from balance_topups tp, b where tp.status = 'paid' and tp.paid_at >= b.f and tp.paid_at < b.t), 0)
       + coalesce((select sum(w.fee) from balance_withdrawals w, b where w.status = 'paid' and w.paid_at >= b.f and w.paid_at < b.t), 0)) / 1.1, 2)
$$;
revoke execute on function public.market_daily_money(date) from public, anon, authenticated;
grant execute on function public.market_daily_money(date) to service_role;

create or replace function public.compute_daily_metrics(p_day date, p_traffic boolean default true) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_from timestamptz := (p_day::timestamp at time zone 'Australia/Brisbane');
  v_to timestamptz := ((p_day + 1)::timestamp at time zone 'Australia/Brisbane');
  v_today boolean := p_day = (now() at time zone 'Australia/Brisbane')::date;
  v_rows int;
  v_more int;
begin
  v_rows := public.compute_daily_metrics_core(p_day, p_traffic);
  if not public.platform_mode() then return v_rows; end if;

  -- Tyrebiter's own fees, and revenue as their sum (the agent model's lines are nothing here)
  insert into metric_values (day, metric, dim, value)
    select p_day, m.metric, '', m.value from public.market_daily_money(p_day) m
    union all
    select p_day, 'revenue', '', coalesce(sum(m.value), 0) from public.market_daily_money(p_day) m
    on conflict (day, metric, dim) do update set value = excluded.value;
  get diagnostics v_more = row_count;
  v_rows := v_rows + v_more;

  -- authenticated that day (their first top-up), and the authenticated members who can bid now
  insert into metric_values (day, metric, dim, value)
    select p_day, 'id_verified', '', count(*) from profiles where authenticated_at >= v_from and authenticated_at < v_to
    on conflict (day, metric, dim) do update set value = excluded.value;
  if v_today then
    insert into metric_values (day, metric, dim, value)
      select p_day, 'members_verified', '', count(*) from profiles where authenticated_at is not null and not suspended
      on conflict (day, metric, dim) do update set value = excluded.value;
  end if;
  return v_rows;
end $$;
revoke execute on function public.compute_daily_metrics(date, boolean) from public, anon, authenticated;
grant execute on function public.compute_daily_metrics(date, boolean) to service_role;
