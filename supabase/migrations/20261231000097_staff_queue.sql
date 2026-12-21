-- The queue (migration 97; register section 51; docs/ecosystem-plan.md, part 21).
-- Rory (22 December 2026, "Next" after dispute reports): one list of everything members are waiting on our team for,
-- most urgent first, the way Trade Me's Trust and Safety team works through what members report. Nothing is copied:
-- each item is read from its own table as it stands, so it leaves the queue the moment it's dealt with on its own staff
-- page. Each is due by the time we told members (Contact us, the terms, the store, invoicing and balance pages), or, for
-- a listing report, our own target. Staff say who's on one, so two people don't work the same thing.

-- 1. When a dealer's licence was given, so a licence waiting to be checked has a time it's due by. A changed licence is
--    checked again (store_save() clears licence_checked_at), so it's given again then.
alter table public.store_private add column if not exists licence_given_at timestamptz;

update public.store_private p set licence_given_at = coalesce(s.updated_at, s.created_at)
  from public.stores s
 where s.id = p.store_id and p.dealer_licence is not null and p.licence_given_at is null;

create or replace function public.store_licence_given() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.dealer_licence is null then
    new.licence_given_at := null;
  elsif tg_op = 'INSERT' or new.dealer_licence is distinct from old.dealer_licence
        or new.dealer_licence_state is distinct from old.dealer_licence_state then
    new.licence_given_at := now();
  end if;
  return new;
end $$;
drop trigger if exists store_private_licence_given on public.store_private;
create trigger store_private_licence_given before insert or update of dealer_licence, dealer_licence_state on public.store_private
  for each row execute function public.store_licence_given();

-- 2. How long each kind may wait (QUEUE_DAYS in src/lib/staffWords.ts, held by unit staff): business days on Brisbane's
--    clock (business_days_from()), but a feedback report's 7 are calendar days, as the terms say. A sale that fell
--    through first waits the buyer's 2 business days to give their side (the sale problem's own rule), then 1 more.
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "invoicing": 1, "cashout": 1}'::jsonb
$$;

-- 3. Everything waiting, as it stands (server only): each item's kind and number, when it came in, when it can be acted
--    on (a sale that fell through: once the buyer's 2 business days are up; null is now), when it's due, the member
--    waiting, and its facts for the staff page's words (staffWords.ts' queueTitle() and queueDetail()).
create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (Community Watch): our own target, the next business day, or before the listing closes if sooner
  select 'report'::text, r.id::text, r.created_at, null::timestamptz,
         case when l.status = 'live' and l.ends_at > r.created_at
              then least(business_days_from(r.created_at, (d.j->>'report')::int), l.ends_at)
              else business_days_from(r.created_at, (d.j->>'report')::int) end,
         r.user_id,
         jsonb_build_object('type', r.type, 'details', left(r.details, 300), 'lot', r.lot_id, 'title', l.title,
                            'live', coalesce(l.status = 'live', false), 'ends_at', l.ends_at)
    from d, reports r left join lots l on l.id = r.lot_id
   where r.status = 'open'
  union all
  -- dispute reports (migration 96): our team looks at both sides within 5 business days
  select 'dispute', t.id::text, t.created_at, null, business_days_from(t.created_at, (d.j->>'dispute')::int), t.buyer_id,
         jsonb_build_object('reason', t.reason, 'ref', i.ref, 'lot', t.lot_id, 'title', l.title,
           'answered', exists (select 1 from trade_dispute_messages m where m.dispute_id = t.id and m.role = 'seller'))
    from d, trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.status = 'open'
  union all
  -- feedback reports (migration 48): decided within 7 days (the marketplace terms, section 13); reported by the member
  -- the feedback is about
  select 'feedback', f.id::text, f.reported_at, null, f.reported_at + make_interval(days => (d.j->>'feedback')::int), f.to_id,
         jsonb_build_object('rating', f.rating, 'comment', f.comment, 'note', left(f.report_note, 300), 'lot', f.lot_id,
           'from', (select n.name from member_names n where n.user_id = f.from_id), 'from_role', f.from_role)
    from d, member_feedback f
   where f.reported_at is not null and f.report_done_at is null
  union all
  -- sales that fell through (migration 44): the buyer has 2 business days to give their side, then we decide
  select 'sale', p.id::text, p.created_at, business_days_from(p.created_at, 2),
         business_days_from(p.created_at, 2 + (d.j->>'sale')::int), p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open'
  union all
  -- messages through Contact us, which says we reply within 1 business day
  select 'message', c.id::text, c.created_at, null, business_days_from(c.created_at, (d.j->>'message')::int), c.user_id,
         jsonb_build_object('name', c.name, 'email', c.email, 'topic', c.topic, 'message', left(c.message, 300))
    from d, contact_messages c
   where c.status = 'new'
  union all
  -- stores asking to go live (migration 66): checked usually within two business days
  select 'store', s.id::text, coalesce(s.asked_at, s.updated_at), null,
         business_days_from(coalesce(s.asked_at, s.updated_at), (d.j->>'store')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence is not null)
    from d, stores s left join store_private p on p.store_id = s.id
   where s.approval = 'asked' and s.status <> 'suspended'
  union all
  -- a dealer's licence on a store that's approved, checked on the state's register as a new store is
  select 'licence', s.id::text, coalesce(p.licence_given_at, s.updated_at), null,
         business_days_from(coalesce(p.licence_given_at, s.updated_at), (d.j->>'licence')::int), s.owner_id,
         jsonb_build_object('name', s.name, 'slug', s.slug, 'licence', p.dealer_licence, 'state', p.dealer_licence_state)
    from d, stores s join store_private p on p.store_id = s.id
   where s.approval = 'approved' and s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount)
    from d, balance_withdrawals w
   where w.status = 'requested'
$$;

-- 4. Who's on what: one claim an item. A claim from before the item came in (a store that asked again, say) counts as
--    nobody's. Only the functions read or write it.
create table if not exists public.queue_claims (
  kind text not null check (kind in ('report', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'invoicing', 'cashout')),
  item text not null check (char_length(item) between 1 and 60),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  taken_at timestamptz not null default now(),
  primary key (kind, item)
);
alter table public.queue_claims enable row level security;
revoke all on public.queue_claims from public, anon, authenticated;
grant select, insert, update, delete on public.queue_claims to service_role;

-- 5. The queue as staff see it (Admin → Queue, GET /api/admin/queue?kind=): what's ready first, then what's waiting on a
--    member, each by when it's due; the counts for each kind; who's on each. At most 300 items a page; the counts are all.
create or replace function public.admin_queue(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_me uuid := (select auth.uid());
  v_kind text := nullif(trim(coalesce(p_kind, '')), '');
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_kind is not null and not (queue_days() ? v_kind) then v_kind := null; end if;
  return (
    with x as (
      select q.kind, q.item, q.came, q.ready, q.due, q.who, q.facts, c.staff_id, c.taken_at,
             nullif(trim(concat_ws(' ', sp.first_name, sp.last_name)), '') as staff_name,
             nullif(trim(concat_ws(' ', wp.first_name, wp.last_name)), '') as who_name, mn.name as who_member
        from queue_items() q
        left join queue_claims c on c.kind = q.kind and c.item = q.item and c.taken_at >= q.came
        left join profiles sp on sp.id = c.staff_id
        left join profiles wp on wp.id = q.who
        left join member_names mn on mn.user_id = q.who)
    select jsonb_build_object(
      'now', v_now,
      'total', (select count(*) from x),
      'ready', (select count(*) from x where x.ready is null or x.ready <= v_now),
      'overdue', (select count(*) from x where x.due <= v_now),
      'mine', (select count(*) from x where x.staff_id = v_me),
      'counts', (select jsonb_object_agg(k.key, jsonb_build_object(
                    'open', (select count(*) from x where x.kind = k.key),
                    'overdue', (select count(*) from x where x.kind = k.key and x.due <= v_now)))
                   from jsonb_each(queue_days()) k),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
                    'kind', y.kind, 'id', y.item, 'came', y.came, 'ready', y.ready, 'due', y.due,
                    'who', case when y.who is null then null else jsonb_build_object('name', y.who_name, 'member', y.who_member) end,
                    'facts', y.facts,
                    'claim', case when y.staff_id is null then null
                                  else jsonb_build_object('name', coalesce(y.staff_name, 'Staff'), 'me', y.staff_id = v_me, 'at', y.taken_at) end)
                  order by (y.ready is not null and y.ready > v_now), y.due, y.came, y.kind, y.item)
                 from (select * from x where v_kind is null or x.kind = v_kind
                        order by (x.ready is not null and x.ready > v_now), x.due, x.came, x.kind, x.item limit 300) y), '[]'::jsonb)));
end $$;

-- 6. "I'm on it": staff take an item that's still waiting; someone else's only when they say to take it over. One at a
--    time an item (an advisory lock), so two people pressing together can't both have it.
create or replace function public.admin_queue_take(p_kind text, p_item text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_came timestamptz; c record; v_name text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  perform pg_advisory_xact_lock(hashtext('queue:' || coalesce(p_kind, '') || ':' || coalesce(p_item, '')));
  select q.came into v_came from queue_items() q where q.kind = p_kind and q.item = p_item;
  if not found then raise exception 'queue:that''s been dealt with, or isn''t waiting any more'; end if;
  select * into c from queue_claims where kind = p_kind and item = p_item;
  if found and c.staff_id <> v_me and c.taken_at >= v_came and not coalesce(p_force, false) then
    select nullif(trim(concat_ws(' ', first_name, last_name)), '') into v_name from profiles where id = c.staff_id;
    raise exception 'queue:% is on it already', coalesce(v_name, 'Someone else');
  end if;
  insert into queue_claims (kind, item, staff_id, taken_at) values (p_kind, p_item, v_me, now())
  on conflict (kind, item) do update set staff_id = excluded.staff_id, taken_at = excluded.taken_at;
  return jsonb_build_object('taken', true, 'kind', p_kind, 'id', p_item);
end $$;

-- 7. "Let it go": only the person on it (someone else takes it over instead).
create or replace function public.admin_queue_release(p_kind text, p_item text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); c record;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  perform pg_advisory_xact_lock(hashtext('queue:' || coalesce(p_kind, '') || ':' || coalesce(p_item, '')));
  select * into c from queue_claims where kind = p_kind and item = p_item;
  if not found then return jsonb_build_object('released', false); end if;
  if c.staff_id <> v_me then raise exception 'queue:only the person on it can let it go: take it over instead'; end if;
  delete from queue_claims where kind = p_kind and item = p_item;
  return jsonb_build_object('released', true);
end $$;

-- 8. Claims on items that aren't waiting any more go (the API's clock, daily).
create or replace function public.queue_claims_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with q as materialized (select kind, item, came from queue_items())
  delete from queue_claims c
   where not exists (select 1 from q where q.kind = c.kind and q.item = c.item and c.taken_at >= q.came);
  get diagnostics n = row_count;
  return n;
end $$;

-- 9. The dashboard (migration 96's admin_today(), with the queue: what's ready for the team, and what's overdue).
create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_ready bigint; v_late bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select count(*) filter (where q.ready is null or q.ready <= now()), count(*) filter (where q.due <= now())
    into v_ready, v_late from queue_items() q;
  return jsonb_build_object(
    -- the queue (migration 97)
    'queue', v_ready,
    'queue_overdue', v_late,
    'live', (select count(*) from lots where status = 'live'),
    'closing', (select count(*) from lots where status = 'live' and ends_at >= now() and ends_at <= now() + interval '24 hours'),
    'listed', (select count(*) from lots where published_at > now() - interval '24 hours'),
    'joined', (select count(*) from profiles where created_at > now() - interval '24 hours'),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card' and created_at > now() - interval '14 days'),
    'withdrawals', (select count(*) from balance_withdrawals where status = 'requested'),
    'sales_problems', (select count(*) from sale_problems where status = 'open'),
    -- dispute reports (migration 96)
    'disputes', (select count(*) from trade_disputes where status = 'open'),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'stores', (select count(*) from stores where approval = 'asked' and status <> 'suspended')
              + (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'invoicing', (select count(*) from billing_accounts where status = 'asked' or (hold is not null and status = 'open')),
    'messages', (select count(*) from contact_messages where status = 'new'),
    'leads', (select count(*) from partner_leads where status in ('new', 'sent')),
    'sales', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
        select i.id, i.ref, i.price, i.status, i.created_at, i.buyer_says_paid_at, i.seller_paid_at, i.lot_id, l.title
          from invoices i join lots l on l.id = i.lot_id
         where i.pay_method = 'direct' order by i.created_at desc, i.id desc limit 8) x), '[]'::jsonb));
end $$;

revoke all on function public.store_licence_given() from public, anon, authenticated;
revoke all on function public.queue_items() from public, anon, authenticated;
revoke all on function public.queue_claims_prune() from public, anon, authenticated;
grant execute on function public.queue_items() to service_role;
grant execute on function public.queue_claims_prune() to service_role;
revoke all on function public.admin_queue(text) from public, anon;
revoke all on function public.admin_queue_take(text, text, boolean) from public, anon;
revoke all on function public.admin_queue_release(text, text) from public, anon;
grant execute on function public.admin_queue(text) to authenticated, service_role;
grant execute on function public.admin_queue_take(text, text, boolean) to authenticated, service_role;
grant execute on function public.admin_queue_release(text, text) to authenticated, service_role;
grant execute on function public.queue_days() to anon, authenticated, service_role;
