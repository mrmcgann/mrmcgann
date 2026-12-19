-- The search engine, the way Trade Me runs search (its Search team: Elasticsearch/OpenSearch, .NET, event-driven).
--
-- The database stays the record and its rules stay the rules: every listing that changes is queued here, the API sends
-- what changed to the engine (Services/SearchIndexer.cs: each minute on the clock, and straight after a change it made),
-- and a search asks the engine which listings match and in what order, then reads those listings back through
-- search_lots_by_ids(), which applies search_where() again, so nothing the database wouldn't show is ever shown. With no
-- engine set up (Search:Url), search is the database's own, as before.

-- 1. what changed: one row a listing, however often it changes (a bid, a close, an edit)
create table if not exists public.search_queue (
  lot_id bigint primary key,
  queued_at timestamptz not null default now()
);
alter table public.search_queue enable row level security;
create index if not exists search_queue_at on public.search_queue (queued_at);

create or replace function public.search_queue_lot() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id bigint := case when tg_op = 'DELETE' then old.id else new.id end;
begin
  insert into search_queue (lot_id) values (v_id) on conflict (lot_id) do update set queued_at = excluded.queued_at;
  return null;
end $$;
revoke execute on function public.search_queue_lot() from public, anon, authenticated;

drop trigger if exists zz_lots_search_queue on public.lots;
create trigger zz_lots_search_queue after insert or update or delete on public.lots
  for each row execute function public.search_queue_lot();

-- 2. a listing as the engine keeps it: the values search_pred() and search_lots() read, nothing else (no seller, no
--    reserve amount); a value that's null is left out, so "missing" means what null means in the database
create or replace function public.search_doc(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', l.id, 'status', l.status, 'category', l.category, 'kind', l.kind,
    'make', l.make, 'make_lc', lower(l.make), 'model_lc', lower(l.model),
    'make_model', case when l.make is not null and l.model is not null then l.make || '|' || l.model end,
    'state', l.state, 'fuel_group', l.fuel_group, 'trans_group', l.trans_group, 'drive', l.drive, 'search', l.search,
    'price_live', greatest(l.current_bid, l.start_price),
    'price_shown', coalesce(l.sold_price, greatest(l.current_bid, l.start_price)),
    'year', l.year, 'odometer', l.odometer, 'hours', l.hours, 'usage', coalesce(l.odometer, l.hours),
    'engine_cc', l.engine_cc, 'berths', l.berths, 'length_m', l.length_m, 'sale_id', l.sale_id,
    'licence_rank', array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class),
    'lams', l.lams, 'has_reserve', l.has_reserve, 'reserve_met', l.reserve_met,
    'buy_now_price', l.buy_now_price, 'buy_now_open', (l.buy_now_price is not null and l.current_bid < l.buy_now_price),
    'registration', l.registration, 'runs', l.runs, 'inspected', l.inspected_at is not null,
    'write_off_status', l.write_off_status, 'method', l.method, 'live_state', l.live_state,
    'seller_type', l.seller_type, 'visual_grade', l.visual_grade,
    'ends_at', l.ends_at, 'published_at', l.published_at, 'promo_rank', l.promo_rank, 'bid_count', l.bid_count))
$$;

-- the documents for some listings: null for one that no search shows (a draft, a cancelled one, one deleted), which
-- the engine then drops
create or replace function public.search_docs(p_ids bigint[]) returns table (id bigint, doc jsonb)
language sql stable set search_path = public as $$
  select x.id, case when l.status in ('live', 'offers', 'sold', 'passed', 'referred') then search_doc(l) end
  from unnest(p_ids) x(id) left join lots l on l.id = x.id
$$;

-- 3. the indexer's queue: take the oldest changes (each is taken once), put them back when the engine didn't take them,
--    queue every listing (a new index), or empty it (no engine set up: nothing will read it)
create or replace function public.search_queue_take(p_limit int) returns bigint[]
language sql set search_path = public as $$
  with t as (
    select lot_id from search_queue order by queued_at, lot_id limit greatest(1, least(coalesce(p_limit, 500), 1000)) for update skip locked
  ), d as (
    delete from search_queue q using t where q.lot_id = t.lot_id returning q.lot_id
  )
  select coalesce(array_agg(lot_id order by lot_id), '{}') from d
$$;

create or replace function public.search_queue_put(p_ids bigint[]) returns int
language sql set search_path = public as $$
  with i as (
    insert into search_queue (lot_id) select distinct x from unnest(p_ids) x where x is not null
    on conflict (lot_id) do nothing returning 1
  )
  select count(*)::int from i
$$;

create or replace function public.search_queue_all() returns int
language sql set search_path = public as $$
  with i as (
    insert into search_queue (lot_id) select id from lots where status in ('live', 'offers', 'sold', 'passed', 'referred')
    on conflict (lot_id) do nothing returning 1
  )
  select count(*)::int from i
$$;

create or replace function public.search_queue_clear() returns int
language sql set search_path = public as $$
  with d as (delete from search_queue returning 1) select count(*)::int from d
$$;

-- what's waiting, for Site health and the clock: how many, and how long the oldest has waited
create or replace function public.search_queue_state() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('waiting', count(*), 'oldest_seconds', coalesce(extract(epoch from now() - min(queued_at))::int, 0)) from search_queue
$$;

revoke execute on function public.search_doc(public.lots) from public, anon, authenticated;
revoke execute on function public.search_docs(bigint[]) from public, anon, authenticated;
revoke execute on function public.search_queue_take(int) from public, anon, authenticated;
revoke execute on function public.search_queue_put(bigint[]) from public, anon, authenticated;
revoke execute on function public.search_queue_all() from public, anon, authenticated;
revoke execute on function public.search_queue_clear() from public, anon, authenticated;
revoke execute on function public.search_queue_state() from public, anon, authenticated;
grant execute on function public.search_doc(public.lots) to service_role;
grant execute on function public.search_docs(bigint[]) to service_role;
grant execute on function public.search_queue_take(int) to service_role;
grant execute on function public.search_queue_put(bigint[]) to service_role;
grant execute on function public.search_queue_all() to service_role;
grant execute on function public.search_queue_clear() to service_role;
grant execute on function public.search_queue_state() to service_role;

-- 4. the engine's answer read back: these listings, in the engine's order, each still matching the search by the
--    database's own rules (search_where()), read with the caller's rights like search_lots()
create or replace function public.search_lots_by_ids(f jsonb, p_ids bigint[])
returns setof public.lots
language plpgsql stable set search_path = public as $$
declare g jsonb := search_prep(f);
begin
  return query execute format('select l.* from lots l where l.id = any($2) and %s order by array_position($2, l.id)', search_where(g))
    using g, (coalesce(p_ids, '{}'::bigint[]))[1:100];
end $$;
grant execute on function public.search_lots_by_ids(jsonb, bigint[]) to anon, authenticated, service_role;
