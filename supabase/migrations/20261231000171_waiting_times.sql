-- How long members wait for our team (docs/legal-basis.md section 124). The queue (migration 97) says what's waiting now; nothing kept
-- how long anything waited once it was dealt with. This does, and only that: what kind of thing it was, when it came in, when it was
-- ours to start, when it was due by what we'd told them, and when it left. Never who it was about, or who on our team dealt with it:
-- it's for seeing whether there are enough of us, not for marking anybody. Once a thing has been gone 90 days its number goes too.

create table public.queue_waits (
  id bigint generated always as identity primary key,
  kind text not null,
  item text,
  came timestamptz not null,
  ready timestamptz,
  due timestamptz not null,
  left_at timestamptz,
  dealt boolean,
  constraint queue_waits_left check ((left_at is null) = (dealt is null)),
  constraint queue_waits_item check (item is not null or left_at is not null)
);
create unique index queue_waits_once on public.queue_waits (kind, item, came) where item is not null;
create index queue_waits_open on public.queue_waits (kind) where left_at is null;
create index queue_waits_gone on public.queue_waits (left_at) where left_at is not null;
alter table public.queue_waits enable row level security;
revoke all on public.queue_waits from anon, authenticated;
grant select, insert, update, delete on public.queue_waits to service_role;

create or replace function public.wait_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"months": 25, "itemDays": 90, "periods": [28, 91, 364]}'::jsonb
$$;

/** The kinds a member is waiting to hear back about; the rest are checks of our own. QUEUE_KINDS' `asked` (src/lib/queueWords.ts). */
create or replace function public.queue_asked_kinds() returns text[]
language sql immutable set search_path = public as $$
  select array['report', 'chat', 'dispute', 'feedback', 'sale', 'message', 'courier', 'store', 'licence', 'make', 'lender', 'adcomplaint', 'invoicing', 'cashout', 'apiapp']
$$;

/** Each kind's name, as the queue says it (QUEUE_KINDS), for the spreadsheet. */
create or replace function public.queue_kind_name(p_kind text) returns text
language sql immutable set search_path = public as $$
  select case p_kind when 'report' then 'Listing report' when 'check' then 'Automatic check' when 'background' then 'Background check' when 'pattern' then 'Pattern to look at'
    when 'risk' then 'Member at high risk' when 'chat' then 'Chat reported' when 'dispute' then 'Dispute report' when 'feedback' then 'Feedback report' when 'sale' then 'Sale that fell through'
    when 'message' then 'Message' when 'courier' then 'Courier booking' when 'store' then 'Store to check' when 'licence' then 'Dealer licence to check' when 'make' then 'Make to check'
    when 'lender' then 'Lender to check' when 'sample' then 'One Claude passed, to check' when 'campaign' then 'Ad campaign to look at' when 'adcomplaint' then 'Ad reported' when 'invoicing' then 'Monthly invoicing to decide'
    when 'cashout' then 'Cash-out to pay' when 'apiapp' then 'API application' else p_kind end
$$;

/**
 * When our team dealt with something that's left the queue, or null when it went by itself (a listing that ended before its check was looked at, a
 * dispute the buyer said was sorted out, a member whose risk came down). Read from the thing's own table, where each kind keeps what was done.
 */
create or replace function public.queue_dealt(p_kind text, p_item text, p_came timestamptz, p_now timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare v timestamptz;
begin
  case p_kind
    when 'report' then select p_now into v from reports where id = p_item::uuid and status = 'reviewed';
    when 'message' then select p_now into v from contact_messages where id = p_item::uuid and status = 'done';
    when 'check' then
      select coalesce(c.cleared_at, case when l.withdrawn_at >= p_came then l.withdrawn_at end, case when q.status = 'hidden' then p_now end) into v
        from screen_checks c join lots l on l.id = c.lot_id left join lot_questions q on c.kind = 'question' and q.id::text = c.item where c.id = p_item::bigint;
    when 'background' then
      select coalesce(c.dealt_at, case when l.withdrawn_at >= p_came then l.withdrawn_at end) into v
        from background_checks c join lots l on l.id = c.lot_id where c.id = p_item::bigint;
    when 'sample' then select done_at into v from screen_samples where id = p_item::bigint and status in ('right', 'missed');
    when 'pattern' then
      select coalesce(case when p.cleared_by is not null then p.cleared_at end, case when u.suspended then p_now end) into v
        from member_patterns p join profiles u on u.id = p.user_id where p.id = p_item::bigint;
    when 'risk' then
      select coalesce(r.seen_at, case when u.suspended then p_now end) into v from profiles u left join member_risks r on r.user_id = u.id and r.seen_at >= p_came where u.id = p_item::uuid;
    when 'chat' then select max(dealt_at) into v from chat_reports where chat_id = p_item::bigint and created_at >= p_came;
    when 'adcomplaint' then select max(dealt_at) into v from ad_complaints where banner_id = p_item::bigint and created_at >= p_came;
    when 'dispute' then select closed_at into v from trade_disputes where id = p_item::bigint and outcome <> 'sorted';
    when 'feedback' then select report_done_at into v from member_feedback where id = p_item::bigint;
    when 'sale' then select decided_at into v from sale_problems where id = p_item::bigint and how in ('staff', 'closed');
    when 'store' then
      select case when approval in ('approved', 'declined') then decided_at when status = 'suspended' then p_now end into v from stores where id = p_item::bigint;
    when 'licence' then select licence_checked_at into v from store_private where store_id = p_item::bigint;
    when 'make' then select case when ended_by_us then ended_at when status = 'approved' then checked_at end into v from store_makes where id = p_item::bigint;
    when 'lender' then select case when ended_by_us then ended_at when status = 'approved' then checked_at end into v from store_lenders where id = p_item::bigint;
    when 'campaign' then
      select coalesce(case when behind_noted_at >= p_came then behind_noted_at end, case when short_noted_at >= p_came then short_noted_at end, case when cancelled_at >= p_came then cancelled_at end,
               case when p_came < ad_campaign_from(starts_on) and exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) then p_now end) into v
        from ad_campaigns c where c.id = p_item::bigint;
    when 'invoicing' then select decided_at into v from billing_accounts where id = p_item::bigint and status <> 'asked';
    when 'cashout' then select case status when 'paid' then paid_at when 'cancelled' then p_now end into v from balance_withdrawals where id = p_item::bigint;
    when 'courier' then select dealt_at into v from courier_bookings where id = p_item::bigint;
    when 'apiapp' then select decided_at into v from api_apps where id = p_item::bigint and deleted_at is null and status <> 'waiting';
    else v := null;
  end case;
  -- (never before it came in, nor after now)
  return case when v >= p_came then least(v, p_now) end;
end $$;

/**
 * Every minute, on the API's clock: what's come into the queue since is noted, and what's left it gets the time it did. A thing's own times are kept
 * up to date while it waits (a listing that closes sooner is due sooner); one that comes back, not long gone, carries on where it was.
 */
create or replace function public.queue_waits_sweep(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare v_new integer; v_left integer;
begin
  create temp table if not exists queue_now (kind text, item text, came timestamptz, ready timestamptz, due timestamptz) on commit drop;
  truncate queue_now;
  insert into queue_now select q.kind, q.item, q.came, q.ready, coalesce(q.due, q.came) from queue_items() q where q.came is not null and q.came <= p_now;
  insert into queue_waits as w (kind, item, came, ready, due) select distinct on (kind, item, came) kind, item, came, ready, due from queue_now
    on conflict (kind, item, came) where item is not null do update set ready = excluded.ready, due = excluded.due, left_at = null, dealt = null
      where (w.ready, w.due, w.left_at) is distinct from (excluded.ready, excluded.due, null::timestamptz);
  get diagnostics v_new = row_count;
  update queue_waits w set left_at = coalesce(d.at, p_now), dealt = d.at is not null
    from (select o.id, queue_dealt(o.kind, o.item, o.came, p_now) as at from queue_waits o
           where o.left_at is null and not exists (select 1 from queue_now n where n.kind = o.kind and n.item = o.item and n.came = o.came)) d
   where w.id = d.id;
  get diagnostics v_left = row_count;
  -- the day we began: before it there's nothing to say
  insert into health_marks (key, at, value) values ('queue_waits', p_now, jsonb_build_object('since', to_char(p_now at time zone 'Australia/Brisbane', 'YYYY-MM-DD')))
    on conflict (key) do nothing;
  return v_new + v_left;
end $$;

/** Daily: a thing's number goes 90 days after it left, and the rest 25 months after. */
create or replace function public.queue_waits_prune() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; l jsonb := wait_limits();
begin
  update queue_waits set item = null where item is not null and left_at < now() - make_interval(days => (l->>'itemDays')::int);
  delete from queue_waits where left_at < now() - make_interval(months => (l->>'months')::int);
  get diagnostics n = row_count;
  return n;
end $$;

/**
 * What left the queue between two times, with how it went: dealt with on time or late; missed (it went by itself once it was already due); or gone
 * (by itself, in time, so nobody was kept waiting). Its wait is from when it was ours to start: a sale that fell through waits on its buyer first, and one
 * that never came to us isn't here at all. What's still waiting counts as overdue when it is, so putting off the hard ones never looks good.
 */
create or replace function public.wait_rows(p_from timestamptz, p_to timestamptz, p_now timestamptz)
returns table(kind text, left_at timestamptz, hours numeric, went text)
language sql stable security definer set search_path = public as $$
  select w.kind, w.left_at, (extract(epoch from w.left_at - s.start) / 3600)::numeric,
         case when w.dealt and w.left_at <= w.due then 'on_time' when w.dealt then 'late' when w.left_at >= w.due then 'missed' else 'gone' end
    from queue_waits w cross join lateral (select greatest(w.came, w.ready) as start) s
   where w.left_at >= p_from and w.left_at < p_to and w.left_at >= s.start
  union all
  select w.kind, null, (extract(epoch from p_now - s.start) / 3600)::numeric, case when w.due < p_now then 'overdue' else 'waiting' end
    from queue_waits w cross join lateral (select greatest(w.came, w.ready) as start) s
   where w.left_at is null and s.start <= p_now and p_to >= p_now
$$;

-- a set of those rows in numbers: how many we dealt with, how many on time and not, how long the middle one waited, nine in ten, and the longest (hours)
create or replace function public.wait_sum(p_rows jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'done', count(*) filter (where went in ('on_time', 'late')), 'on_time', count(*) filter (where went = 'on_time'),
    'late', count(*) filter (where went in ('late', 'missed', 'overdue')), 'missed', count(*) filter (where went = 'missed'), 'gone', count(*) filter (where went = 'gone'),
    'waiting', count(*) filter (where went in ('waiting', 'overdue')), 'overdue', count(*) filter (where went = 'overdue'),
    'middle', round((percentile_cont(0.5) within group (order by hours) filter (where went in ('on_time', 'late')))::numeric, 2),
    'most', round((percentile_cont(0.9) within group (order by hours) filter (where went in ('on_time', 'late')))::numeric, 2),
    'longest', round(max(hours) filter (where went in ('on_time', 'late')), 2), 'oldest', round(max(hours) filter (where went in ('waiting', 'overdue')), 2))
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(hours numeric, went text)
$$;

/** Admin → Waiting times: the kinds this person's roles include, over the last 4 weeks, 3 months or year, beside the same time before. */
create or replace function public.admin_waits(p_days integer default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_days integer := case when wait_limits()->'periods' @> to_jsonb(coalesce(p_days, 0)) then p_days else 28 end;
  v_kinds text[]; v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_from timestamptz; v_unit text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_kinds := staff_queue_kinds();
  -- whole days, weeks from their Monday, or months from their first, Brisbane's, with this one so far; and the same length of time before it
  v_unit := case v_days when 28 then 'day' when 91 then 'week' else 'month' end;
  v_from := (case v_days when 28 then v_today - 27 when 91 then date_trunc('week', v_today::timestamp) - interval '12 weeks'
                         else date_trunc('month', v_today::timestamp) - interval '11 months' end)::timestamp at time zone 'Australia/Brisbane';
  return (
    with r as materialized (select w.*, w.kind = any(queue_asked_kinds()) as asked from wait_rows(v_from, v_now, v_now) w where w.kind = any(v_kinds)),
    b as materialized (select w.*, w.kind = any(queue_asked_kinds()) as asked from wait_rows(v_from - (v_now - v_from), v_from, v_now) w where w.kind = any(v_kinds))
    select jsonb_build_object(
      'days', v_days, 'unit', v_unit, 'from', to_char(v_from at time zone 'Australia/Brisbane', 'YYYY-MM-DD'), 'to', to_char(v_today, 'YYYY-MM-DD'),
      'since', (select value->>'since' from health_marks where key = 'queue_waits'),
      'members', (select wait_sum(jsonb_agg(jsonb_build_object('hours', hours, 'went', went))) from r where asked),
      'before', (select wait_sum(jsonb_agg(jsonb_build_object('hours', hours, 'went', went))) from b where asked),
      'kinds', (select jsonb_agg(jsonb_build_object('kind', k, 'asked', k = any(queue_asked_kinds()))
                         || (select wait_sum(jsonb_agg(jsonb_build_object('hours', hours, 'went', went))) from r where r.kind = k)
                         || jsonb_build_object('before', (select wait_sum(jsonb_agg(jsonb_build_object('hours', hours, 'went', went))) from b where b.kind = k)) order by k)
                  from unnest(v_kinds) k),
      -- each day, week or month: how many members we answered, the share on time and the middle wait
      'over', (select jsonb_agg(jsonb_build_object('at', to_char(x.d, 'YYYY-MM-DD'))
                         || (select wait_sum(jsonb_agg(jsonb_build_object('hours', hours, 'went', went))) from r
                              where asked and r.left_at is not null and date_trunc(v_unit, r.left_at at time zone 'Australia/Brisbane')::date = x.d) order by x.d)
                 from (select generate_series(date_trunc(v_unit, v_from at time zone 'Australia/Brisbane'), date_trunc(v_unit, v_today::timestamp), ('1 ' || v_unit)::interval)::date as d) x),
      -- when they come in, Monday first: for deciding when to have people on
      'came', (select jsonb_agg(coalesce(c.n, 0) order by d.n) from generate_series(1, 7) d(n)
                 left join (select extract(isodow from w.came at time zone 'Australia/Brisbane')::int as dow, count(*) as n from queue_waits w
                             where w.kind = any(v_kinds) and w.kind = any(queue_asked_kinds()) and w.came >= v_from group by 1) c on c.dow = d.n)));
end $$;

/** The same as a spreadsheet: each month's, kind by kind, for as long as we keep them. */
create or replace function public.admin_waits_csv() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_kinds text[];
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_kinds := staff_queue_kinds();
  return jsonb_build_object('name', 'tyrebiter-waiting-times-' || to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Month', 'What', 'Dealt with', 'On time', 'Late', 'Went by itself in time', 'Middle wait (hours)', 'Nine in ten within (hours)', 'Longest wait (hours)'),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_array(to_char(x.month, 'YYYY-MM'), queue_kind_name(x.kind), x.s->'done', x.s->'on_time', x.s->'late', x.s->'gone', x.s->'middle', x.s->'most', x.s->'longest')
                       order by x.month desc, queue_kind_name(x.kind))
        from (select date_trunc('month', r.left_at at time zone 'Australia/Brisbane')::date as month, r.kind, wait_sum(jsonb_agg(jsonb_build_object('hours', r.hours, 'went', r.went))) as s
                from wait_rows('-infinity', now(), now()) r where r.kind = any(v_kinds) and r.left_at is not null group by 1, 2) x), '[]'::jsonb));
end $$;

revoke all on function public.queue_dealt(text, text, timestamptz, timestamptz), public.queue_waits_sweep(timestamptz), public.queue_waits_prune(),
  public.wait_rows(timestamptz, timestamptz, timestamptz), public.wait_sum(jsonb), public.admin_waits(integer), public.admin_waits_csv(), public.wait_limits(),
  public.queue_asked_kinds(), public.queue_kind_name(text) from public, anon, authenticated;
grant execute on function public.queue_dealt(text, text, timestamptz, timestamptz), public.queue_waits_sweep(timestamptz), public.queue_waits_prune(),
  public.wait_rows(timestamptz, timestamptz, timestamptz), public.wait_sum(jsonb), public.wait_limits(), public.queue_asked_kinds(), public.queue_kind_name(text) to service_role;
grant execute on function public.admin_waits(integer), public.admin_waits_csv() to authenticated, service_role;
