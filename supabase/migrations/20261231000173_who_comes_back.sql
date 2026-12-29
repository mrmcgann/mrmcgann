-- Who comes back (docs/legal-basis.md section 127): whether the members who join stay, a month's joiners at a time, and whether buyers
-- and sellers do it again. The only new thing kept about a member is which days of a week they used Tyrebiter while logged in, and
-- whether on the website or in an app: never a page, a search or a time. It goes with their account, and after 25 months. What our team
-- sees is totals, worked out each night, and nothing about a group of fewer than 20.

create or replace function public.comeback_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"keep": 25, "months": 24, "on": 12, "first": 30, "again": 90, "least": 20, "weeks": 26, "show": 13}'::jsonb
$$;

create table public.member_weeks (
  member uuid not null references public.profiles(id) on delete cascade,
  week date not null check (extract(isodow from week) = 1),
  -- which days, Monday's bit first, and where: 1 the website, 2 the iPhone or iPad app, 4 the Android app
  days smallint not null check (days between 1 and 127),
  via smallint not null check (via between 1 and 7),
  primary key (member, week)
);
create index member_weeks_week on public.member_weeks (week);
alter table public.member_weeks enable row level security;
revoke all on public.member_weeks from anon, authenticated;
grant select, insert, update, delete on public.member_weeks to service_role;

create table public.member_groups (
  -- the members who joined in a month, bought first or listed first in one, or used Tyrebiter in a week
  kind text not null check (kind in ('joined', 'bought', 'listed', 'week')),
  at date not null,
  -- everyone (''), or those from one place, in one state, or of one membership ('src:google', 'state:QLD', 'as:business')
  dim text not null check (char_length(dim) <= 80),
  n integer not null check (n >= 0),
  -- its numbers, each worked out once, when everyone in it has had the time (their fees so far are worked out again each night)
  v jsonb not null default '{}'::jsonb,
  primary key (kind, at, dim)
);
alter table public.member_groups enable row level security;
revoke all on public.member_groups from anon, authenticated;
grant select, insert, update, delete on public.member_groups to service_role;

/** A member used Tyrebiter today, on the website or in an app: the API says so once a day for each. Never our own team. */
create or replace function public.member_seen(p_member uuid, p_via text, p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path = public as $$
declare d date := (p_now at time zone 'Australia/Brisbane')::date; v_via smallint := case p_via when 'ios' then 2 when 'android' then 4 else 1 end; n int;
begin
  insert into member_weeks as w (member, week, days, via)
  select p.id, date_trunc('week', d)::date, (1 << (extract(isodow from d)::int - 1))::smallint, v_via from profiles p
   where p.id = p_member and p.role <> 'admin' and p.deleted_at is null
  on conflict (member, week) do update set days = w.days | excluded.days, via = w.via | excluded.via
   where (w.days & excluded.days) = 0 or (w.via & excluded.via) = 0;
  get diagnostics n = row_count;
  return n > 0;
end $$;

/** An account that's deleted takes its weeks with it. */
create or replace function public.member_weeks_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then delete from member_weeks where member = new.id; end if;
  return null;
end $$;
create trigger zz_profile_weeks_forget after update of deleted_at on public.profiles for each row execute function public.member_weeks_forget();

create or replace function public.member_weeks_prune(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from member_weeks where week < (p_now at time zone 'Australia/Brisbane')::date - make_interval(months => (comeback_limits()->>'keep')::int);
  get diagnostics n = row_count;
  return n;
end $$;

/** The groups a member's in: everyone, where they came from, their state, and personal or business. */
create or replace function public.member_dims(p public.profiles) returns text[]
language sql stable security definer set search_path = public as $$
  select array_remove(array['', 'src:' || left(coalesce((select a.source from member_attribution a where a.user_id = p.id), 'unknown'), 60), 'state:' || nullif(p.state, ''), 'as:' || p.membership], null)
$$;

/**
 * Each night: the week that's just ended; the members who joined, first bought and first listed in each month; what each month's joiners did in their first
 * 30 days, and how many were back in each four weeks after; and how many first-time buyers and sellers did it again within 90 days, on another day. Each number is
 * worked out once, as soon as everyone in the group has had the time, so an account deleted later never changes what's been said. It's kept as how many did, and
 * out of how many in the group then ([41, 100]): a member who's moved state since is counted where they are, in both.
 */
create or replace function public.member_groups_fill(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l jsonb := comeback_limits(); v_today date := (p_now at time zone 'Australia/Brisbane')::date; v_this date := date_trunc('month', v_today)::date;
  v_first interval := make_interval(days => (l->>'first')::int); v_again interval := make_interval(days => (l->>'again')::int);
  v_start date := (v_this - make_interval(months => (l->>'months')::int))::date; v_m date; w date; k int; v_last date; v_done jsonb; v_weeks int := 0; v_new int := 0; v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('member_groups'));
  -- the weeks that are over and aren't kept yet
  for w in select g::date from generate_series(date_trunc('week', v_today) - make_interval(weeks => (l->>'weeks')::int), date_trunc('week', v_today) - interval '1 week', interval '1 week') g
           where not exists (select 1 from member_groups x where x.kind = 'week' and x.at = g::date) and exists (select 1 from member_weeks y where y.week = g::date) loop
    insert into member_groups (kind, at, dim, n, v)
    select 'week', w, d.dim, count(*), jsonb_build_object('new', count(*) filter (where u.fresh), 'back', count(*) filter (where u.back and not u.fresh),
             'days', sum(u.days), 'web', count(*) filter (where u.via & 1 > 0), 'ios', count(*) filter (where u.via & 2 > 0), 'android', count(*) filter (where u.via & 4 > 0))
      from (select member_dims(p) as dims, p.created_at >= w::timestamp at time zone 'Australia/Brisbane' as fresh, x.via,
                   exists (select 1 from member_weeks b where b.member = x.member and b.week = w - 7) as back,
                   length(replace(x.days::int::bit(7)::text, '0', '')) as days
              from member_weeks x join profiles p on p.id = x.member where x.week = w) u, unnest(u.dims) as d(dim)
     group by 1, 2, 3 on conflict do nothing;
    v_weeks := v_weeks + 1;
  end loop;

  -- everyone who joined, first bought, or first listed something of their own (never a relist) in those months, once
  create temp table if not exists _groups (kind text, id uuid, at timestamptz, m date, dims text[]) on commit drop;
  truncate _groups;
  insert into _groups
  select f.kind, f.id, f.at, date_trunc('month', f.at at time zone 'Australia/Brisbane')::date, member_dims(p) from (
      select 'joined' as kind, id, created_at as at from profiles
      union all select 'bought', buyer_id, min(created_at) from invoices where status is distinct from 'cancelled' and pay_method = 'direct' group by buyer_id
      union all select 'listed', seller_id, min(published_at) from lots where published_at is not null and relisted_from is null and seller_id is not null group by seller_id) f
    join profiles p on p.id = f.id where p.role <> 'admin' and f.at >= v_start::timestamp at time zone 'Australia/Brisbane' and f.at <= p_now;
  create index if not exists _groups_m on _groups (kind, m);
  analyze _groups;

  for v_m in select g::date from generate_series(v_start, v_this, interval '1 month') g loop
    v_last := (v_m + interval '1 month')::date - 1;
    -- how many, until the month's over
    insert into member_groups as g (kind, at, dim, n, v)
    select x.kind, v_m, d.dim, count(*), case when v_today > v_last then '{"whole": true}'::jsonb else '{}'::jsonb end from _groups x, unnest(x.dims) as d(dim) where x.m = v_m
       and not exists (select 1 from member_groups y where y.kind = x.kind and y.at = v_m and y.dim = '' and y.v ? 'whole') group by 1, 3
    on conflict (kind, at, dim) do update set n = excluded.n, v = g.v || excluded.v;

    select x.v into v_done from member_groups x where x.kind = 'joined' and x.at = v_m and x.dim = '';
    if v_done is not null and v_today > v_last + (l->>'first')::int and not v_done ? 'topped' then
      -- what they did in their first 30 days
      update member_groups g set v = g.v || s.v from (
        select d.dim, jsonb_build_object('topped', jsonb_build_array(count(*) filter (where u.topped), count(*)), 'watched', jsonb_build_array(count(*) filter (where u.watched), count(*)),
                 'bid', jsonb_build_array(count(*) filter (where u.bid), count(*)), 'bought', jsonb_build_array(count(*) filter (where u.bought), count(*)),
                 'listed', jsonb_build_array(count(*) filter (where u.listed), count(*)), 'sold', jsonb_build_array(count(*) filter (where u.sold), count(*))) as v
          from (select x.dims, exists (select 1 from profiles y where y.id = x.id and y.authenticated_at < x.at + v_first) as topped,
                       exists (select 1 from watchlist y where y.user_id = x.id and y.created_at < x.at + v_first) as watched, exists (select 1 from bids y where y.bidder_id = x.id and y.created_at < x.at + v_first) as bid,
                       exists (select 1 from invoices y where y.buyer_id = x.id and y.created_at < x.at + v_first and y.status is distinct from 'cancelled') as bought,
                       exists (select 1 from lots y where y.seller_id = x.id and y.published_at < x.at + v_first) as listed,
                       exists (select 1 from lots y left join lot_private z on z.lot_id = y.id where y.seller_id = x.id and y.published_at < x.at + v_first
                                 and ((y.status = 'sold' and coalesce(y.ends_at, y.updated_at) < x.at + v_first) or (y.status = 'cancelled' and z.withdrawn_reason = 'Sold' and z.withdrawn_by = x.id and y.withdrawn_at < x.at + v_first)
                                      or exists (select 1 from invoices i where i.lot_id = y.id and i.created_at < x.at + v_first and i.status is distinct from 'cancelled'))) as sold
                  from _groups x where x.kind = 'joined' and x.m = v_m) u, unnest(u.dims) as d(dim)
         group by 1) s where g.kind = 'joined' and g.at = v_m and g.dim = s.dim;
    end if;

    -- how many were back in the four weeks that start 4, 8, 12… weeks after the week each joined, once they're over for the last of them
    for k in 1..(l->>'on')::int loop
      exit when v_done is null or v_today < date_trunc('week', v_last)::date + 28 * (k + 1);
      -- (nothing's said of a time before these were kept)
      continue when v_done ? ('p' || k) or not exists (select 1 from member_weeks x where x.week <= date_trunc('week', v_m)::date + 28 * k);
      update member_groups g set v = g.v || jsonb_build_object('p' || k, jsonb_build_array(s.n, s.o)) from (
        select d.dim, count(*) filter (where u.back) as n, count(*) as o from (
          select x.dims, exists (select 1 from member_weeks y where y.member = x.id and y.week >= t.j + 28 * k and y.week < t.j + 28 * (k + 1)) as back
            from _groups x, lateral (select date_trunc('week', x.at at time zone 'Australia/Brisbane')::date as j) t where x.kind = 'joined' and x.m = v_m) u, unnest(u.dims) as d(dim)
         group by 1) s where g.kind = 'joined' and g.at = v_m and g.dim = s.dim;
    end loop;

    -- how many bought, or listed something else, again within 90 days, on another day
    continue when v_today <= v_last + (l->>'again')::int;
    update member_groups g set v = g.v || jsonb_build_object('again', jsonb_build_array(s.n, s.o)) from (
      select u.kind, d.dim, count(*) filter (where u.again) as n, count(*) as o from (
        select x.kind, x.dims, case x.kind
                 when 'bought' then exists (select 1 from invoices y where y.buyer_id = x.id and y.status is distinct from 'cancelled' and y.pay_method = 'direct' and y.created_at < x.at + v_again
                                              and (y.created_at at time zone 'Australia/Brisbane')::date > (x.at at time zone 'Australia/Brisbane')::date)
                 else exists (select 1 from lots y where y.seller_id = x.id and y.relisted_from is null and y.published_at < x.at + v_again
                                and (y.published_at at time zone 'Australia/Brisbane')::date > (x.at at time zone 'Australia/Brisbane')::date) end as again
          from _groups x where x.kind in ('bought', 'listed') and x.m = v_m
           and not exists (select 1 from member_groups y where y.kind = x.kind and y.at = v_m and y.dim = '' and y.v ? 'again')) u, unnest(u.dims) as d(dim)
       group by 1, 2) s where g.kind = s.kind and g.at = v_m and g.dim = s.dim;
    get diagnostics v_n = row_count;
    v_new := v_new + v_n;
  end loop;

  -- what each month's joiners have paid us so far, before GST (from the books)
  update member_groups g set v = g.v || jsonb_build_object('fees', jsonb_build_array(s.fees, s.o)) from (
    select x.m, d.dim, sum(coalesce(f.fees, 0)) as fees, count(*) as o from _groups x
      left join (select j.member as id, -sum(y.amount) as fees from ledger_journals j join ledger_lines y on y.journal_id = j.id join ledger_accounts a on a.code = y.account and a.kind = 'income'
                  where j.member is not null group by 1) f on f.id = x.id, unnest(x.dims) as d(dim)
     where x.kind = 'joined' group by 1, 2) s where g.kind = 'joined' and g.at = s.m and g.dim = s.dim;

  insert into health_marks (key, at, value) values ('member_groups', p_now, jsonb_build_object('weeks', v_weeks, 'again', v_new)) on conflict (key) do update set at = excluded.at, value = excluded.value;
  return jsonb_build_object('weeks', v_weeks, 'again', v_new);
end $$;

/** A group's numbers as our team may see them: how many are in it, and nothing else about one of fewer than 20. */
create or replace function public.member_group_doc(g public.member_groups) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('at', g.at, 'n', case when g.n >= (comeback_limits()->>'least')::int then g.n end, 'v', case when g.n >= (comeback_limits()->>'least')::int then g.v end)
$$;

/** Admin → Who comes back: everyone, or one group ('src:google', 'state:QLD', 'as:business'). */
create or replace function public.admin_customers(p_dim text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l jsonb := comeback_limits(); v_dim text := coalesce(p_dim, '');
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_dim <> '' and not exists (select 1 from member_groups where kind = 'joined' and dim = v_dim) then v_dim := ''; end if;
  return jsonb_build_object('dim', v_dim, 'at', (select at from health_marks where key = 'member_groups'), 'since', (select min(at) from member_groups where kind = 'week' and dim = ''),
    -- the groups with enough members in them to say anything about
    'dims', coalesce((select jsonb_agg(jsonb_build_object('dim', x.dim, 'n', x.n) order by x.n desc, x.dim) from (
        select dim, sum(n) as n from member_groups where kind = 'joined' and dim <> '' and at > (select max(at) from member_groups where kind = 'joined') - make_interval(months => (l->>'show')::int) group by 1 having sum(n) >= (l->>'least')::int) x), '[]'::jsonb),
    'weeks', coalesce((select jsonb_agg(member_group_doc(g) order by g.at) from (select * from member_groups where kind = 'week' and dim = v_dim order by at desc limit (l->>'weeks')::int) g), '[]'::jsonb),
    'joined', coalesce((select jsonb_agg(member_group_doc(g) order by g.at desc) from (select * from member_groups where kind = 'joined' and dim = v_dim order by at desc limit (l->>'show')::int + 1) g), '[]'::jsonb),
    'bought', coalesce((select jsonb_agg(member_group_doc(g) order by g.at desc) from (select * from member_groups where kind = 'bought' and dim = v_dim order by at desc limit (l->>'show')::int + 1) g), '[]'::jsonb),
    'listed', coalesce((select jsonb_agg(member_group_doc(g) order by g.at desc) from (select * from member_groups where kind = 'listed' and dim = v_dim order by at desc limit (l->>'show')::int + 1) g), '[]'::jsonb));
end $$;

/** The same as a spreadsheet: a row for each number, in every group and month or week we have; nothing about a group of fewer than 20. */
create or replace function public.admin_customers_csv() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_least int := (comeback_limits()->>'least')::int;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object('name', 'tyrebiter-who-comes-back-' || (now() at time zone 'Australia/Brisbane')::date || '.csv', 'head', '["Members who", "In", "Group", "What", "How many", "Out of"]'::jsonb,
    'rows', coalesce((select jsonb_agg(jsonb_build_array(case x.kind when 'joined' then 'joined' when 'bought' then 'first bought' when 'listed' then 'first listed' else 'used it in the week from' end, x.at, coalesce(nullif(x.dim, ''), 'everyone'), x.what, x.a, x.b)
        order by x.kind, x.dim, x.at, x.sort) from (
      select g.kind, g.at, g.dim, 0 as sort, 'All of them' as what, to_jsonb(g.n) as a, null::jsonb as b from member_groups g where g.n >= v_least
      union all
      select g.kind, g.at, g.dim, t.o::int, t.name, case jsonb_typeof(g.v->t.k) when 'array' then g.v->t.k->0 else g.v->t.k end, case jsonb_typeof(g.v->t.k) when 'array' then g.v->t.k->1 else to_jsonb(g.n) end
        from member_groups g, unnest(array['topped', 'watched', 'bid', 'bought', 'listed', 'sold', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11', 'p12', 'again', 'fees', 'new', 'back', 'days', 'web', 'ios', 'android'],
               array['Topped up in their first 30 days', 'Watched a listing in their first 30 days', 'Bid in their first 30 days', 'Bought in their first 30 days', 'Listed something in their first 30 days', 'Sold something in their first 30 days',
                 'Back 1 month on', 'Back 2 months on', 'Back 3 months on', 'Back 4 months on', 'Back 5 months on', 'Back 6 months on', 'Back 7 months on', 'Back 8 months on', 'Back 9 months on', 'Back 10 months on', 'Back 11 months on', 'Back 12 months on',
                 'Did it again within 90 days', 'Our fees from them so far, before GST', 'Joined that week', 'Back from the week before', 'Days they used it, added up', 'On the website', 'In the iPhone or iPad app', 'In the Android app']) with ordinality as t(k, name, o)
       where g.n >= v_least and g.v ? t.k and (jsonb_typeof(g.v->t.k) <> 'array' or (g.v->t.k->>1)::int >= v_least)) x), '[]'::jsonb));
end $$;

revoke all on function public.comeback_limits(), public.member_seen(uuid, text, timestamptz), public.member_weeks_forget(), public.member_weeks_prune(timestamptz), public.member_dims(public.profiles), public.member_groups_fill(timestamptz),
  public.member_group_doc(public.member_groups), public.admin_customers(text), public.admin_customers_csv() from public, anon, authenticated;
grant execute on function public.comeback_limits(), public.member_seen(uuid, text, timestamptz), public.member_weeks_prune(timestamptz), public.member_dims(public.profiles), public.member_groups_fill(timestamptz), public.member_group_doc(public.member_groups) to service_role;
grant execute on function public.admin_customers(text), public.admin_customers_csv() to authenticated, service_role;
