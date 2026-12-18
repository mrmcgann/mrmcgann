-- The insights engine's own words in the marketplace (phase 2 of the rebuild; register section 27).
--
-- What's waiting on the team was counted from the agent model's tables (balances owed by bank transfer, declined winning
-- cards, appraisals, ownership transfers, seller payouts, claims), none of which the marketplace has, and "members who
-- don't finish verifying" counted photo ID checks it doesn't use. Now:
--   market_ops_facts(now)  what staff have waiting in the marketplace, the same things Admin's dashboard counts
--                          (admin_today()): cash-outs to pay, PayID and bank top-ups to match, sales that fell through
--                          (and whether the buyer's 2 business days to answer are up), listing and feedback reports,
--                          dealers' licences to check, contact messages, messages that failed, and listings closing with
--                          no bids. Both insights runners read it (src/lib/insights.ts, the API's Insights.cs).
--   signups_verified       in platform mode, the members who joined that day and have been authenticated (a first
--                          top-up), so the drop-off insight asks about the step that lets them bid.

create or replace function public.market_ops_facts(p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cashouts', coalesce((select jsonb_agg(x.payout order by x.requested_at, x.id) from
        (select id, payout, requested_at from balance_withdrawals where status = 'requested' order by requested_at, id limit 1000) x), '[]'::jsonb),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card'
                and created_at > p_now - interval '14 days' and created_at <= p_now - interval '1 day'),
    'problems', (select count(*) from sale_problems where status = 'open' and business_days_from(created_at, 2) <= p_now),
    'problemsWaiting', (select count(*) from sale_problems where status = 'open' and business_days_from(created_at, 2) > p_now),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'feedbackDue', (select count(*) from member_feedback where reported_at is not null and report_done_at is null and reported_at <= p_now - interval '5 days'),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'messages', (select count(*) from contact_messages where status = 'new' and created_at <= p_now - interval '1 day'),
    'sent', (select count(*) from outbox where status = 'sent' and created_at >= p_now - interval '24 hours'),
    'bad', (select count(*) from outbox where status = 'failed' and created_at >= p_now - interval '24 hours'),
    'ending', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title) order by e.ends_at, e.id) from
        (select id, title, ends_at from lots where status = 'live' and bid_count = 0 and ends_at < p_now + interval '48 hours' order by ends_at, id limit 50) e), '[]'::jsonb))
$$;
revoke execute on function public.market_ops_facts(timestamptz) from public, anon, authenticated;
grant execute on function public.market_ops_facts(timestamptz) to service_role;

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

  -- authenticated that day (their first top-up), the members who joined that day and are authenticated now, and the
  -- authenticated members who can bid now
  insert into metric_values (day, metric, dim, value)
    select p_day, 'id_verified', '', count(*) from profiles where authenticated_at >= v_from and authenticated_at < v_to
    union all
    select p_day, 'signups_verified', '', count(*) from profiles where created_at >= v_from and created_at < v_to and authenticated_at is not null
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
