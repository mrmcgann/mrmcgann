-- Staff roles (migration 128; register section 75; docs/ecosystem-plan.md, stage 4). Rory (24 December 2026, "Okay
-- start on the staff roles"): until now everyone with admin access could do everything in the staff pages, from
-- refunding fees and paying cash-outs to banning members and giving others admin access. Now an owner gives each person
-- on the team the roles their job needs (src/lib/staffRoles.ts: Owner, Customer support, Trust & safety, Finance,
-- Sales, Marketing, Tech), so members' details and the money stay with the people who need them: the OAIC asks for
-- access to personal information on a need-to-know basis, and the ACSC's Essential Eight restricts administrative
-- privileges, pausing them after 45 days without use or 12 months without being checked again (Maturity Level Two).
--
-- How it holds: an owner's access is what admin access always was (is_admin() everywhere, both websites). Anyone else
-- has no admin powers in the database at all, except inside a request the API has checked against their roles: the
-- API sets tyrebiter.staff to their id for that one transaction (Data/Db.cs), which only code running SQL can do, and
-- is_admin() honours it. So a role's pages and actions work through the staff pages the API serves, and nowhere else:
-- not the first website's admin (admin_access() is an owner's), and not the database's public API.
--
--   1. The roles (staff_role_keys(), names, words) and who has which (staff_members: server only). Everyone with admin
--      access before today is an owner; anyone made an admin straight in the database still is.
--   2. When access pauses (staff_paused(), staff_pauses_at(): 45 days without opening the staff pages, or a year since an
--      owner gave or last confirmed it; never an owner's), the roles someone can use now (staff_roles_of()), is_admin(),
--      the API's door (staff_access()), the first website's (admin_access(): owners only) and "last used" (staff_seen()).
--   3. Admin access and the staff row kept in step, and the owners told (profile_role_alert()).
--   4. The queue: each kind waits on the roles that deal with it (staff_queue_roles()); admin_queue(), "I'm on it",
--      "Let it go" and the dashboard's counts keep to the caller's kinds.
--   5. Staff emails and alerts go to the staff who can open the page they link to (staff_page_roles(),
--      staff_can_open(); queue_staff_email() and queue_health_alert()).
--   6. The Staff page (owners): who's on the team (admin_staff()), adding someone (admin_staff_add()), their roles
--      (admin_staff_roles()), taking access away (admin_staff_remove()) and confirming it's still needed
--      (admin_staff_confirm()).
--   7. Site health: the team's owners, and access paused or about to pause (health_snapshot()'s staff counts).

-- ---------------------------------------------------------------------------
-- 1. The roles, and who on the team has which
-- ---------------------------------------------------------------------------
create or replace function public.staff_role_keys() returns text[]
language sql immutable set search_path = public as $$
  select array['owner', 'support', 'safety', 'finance', 'sales', 'marketing', 'tech']
$$;

create or replace function public.staff_role_name(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role when 'owner' then 'Owner' when 'support' then 'Customer support' when 'safety' then 'Trust & safety'
    when 'finance' then 'Finance' when 'sales' then 'Sales' when 'marketing' then 'Marketing' when 'tech' then 'Tech' end
$$;

-- The roles as they're kept: in the Staff page's order, each once, unknown ones left out (cleanRoles())
create or replace function public.staff_roles_clean(p_roles text[]) returns text[]
language sql immutable set search_path = public as $$
  select array(select k.k from unnest(staff_role_keys()) with ordinality k(k, i) where k.k = any(coalesce(p_roles, '{}')) order by k.i)
$$;

-- The roles in words: 'Owner', 'Finance and Sales', 'Customer support, Finance and Tech' (staffRolesLine())
create or replace function public.staff_roles_words(p_roles text[]) returns text
language sql immutable set search_path = public as $$
  select case when cardinality(x.a) = 0 then '' when cardinality(x.a) = 1 then x.a[1]
              else array_to_string(x.a[1:cardinality(x.a) - 1], ', ') || ' and ' || x.a[cardinality(x.a)] end
    from (select array(select staff_role_name(r) from unnest(staff_roles_clean(p_roles)) r) as a) x
$$;

-- When access pauses (STAFF_LIMITS): days without use, days since an owner gave or confirmed it, and the warning ahead
create or replace function public.staff_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"idleDays": 45, "checkDays": 365, "warnDays": 14}'::jsonb
$$;

create table if not exists public.staff_members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  roles text[] not null,
  added_by uuid references public.profiles(id) on delete set null,
  added_at timestamptz not null default now(),
  confirmed_at timestamptz,                -- an owner said they still need it (or gave it)
  confirmed_by uuid references public.profiles(id) on delete set null,
  seen_at timestamptz,                     -- they last opened the staff pages (the API, at most every 10 minutes)
  constraint staff_members_roles check (cardinality(roles) >= 1 and roles <@ array['owner', 'support', 'safety', 'finance', 'sales', 'marketing', 'tech']::text[])
);
alter table public.staff_members enable row level security;
revoke all on public.staff_members from public, anon, authenticated;
grant all on public.staff_members to service_role;

-- everyone with admin access before today is an owner: what admin access always was
insert into public.staff_members (user_id, roles, added_at, confirmed_at)
select id, array['owner'], now(), now() from public.profiles where role = 'admin'
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Pausing, the roles someone can use now, and the doors
-- ---------------------------------------------------------------------------
-- Why someone's access is paused ('idle': 45 days without opening the staff pages; 'check': a year since an owner gave
-- or last confirmed it), or null. An owner's never pauses: the business always keeps its keys.
create or replace function public.staff_paused(p_roles text[], p_added timestamptz, p_seen timestamptz, p_confirmed timestamptz) returns text
language sql stable set search_path = public as $$
  select case when 'owner' = any(p_roles) then null
              when greatest(p_added, p_seen, p_confirmed) < now() - make_interval(days => (staff_limits() ->> 'idleDays')::int) then 'idle'
              when greatest(p_added, p_confirmed) < now() - make_interval(days => (staff_limits() ->> 'checkDays')::int) then 'check' end
$$;

-- When it pauses unless it's used or confirmed first (null for an owner)
create or replace function public.staff_pauses_at(p_roles text[], p_added timestamptz, p_seen timestamptz, p_confirmed timestamptz) returns timestamptz
language sql stable set search_path = public as $$
  select case when 'owner' = any(p_roles) then null
    else least(greatest(p_added, p_seen, p_confirmed) + make_interval(days => (staff_limits() ->> 'idleDays')::int),
               greatest(p_added, p_confirmed) + make_interval(days => (staff_limits() ->> 'checkDays')::int)) end
$$;

-- The roles someone can use right now: none unless they have admin access, aren't deleted or suspended, and aren't paused
create or replace function public.staff_roles_of(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select s.roles from staff_members s join profiles p on p.id = s.user_id
                    where s.user_id = p_user and p.role = 'admin' and p.deleted_at is null and not p.suspended
                      and staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at) is null), '{}'::text[])
$$;

-- Admin rights in the database: staff who passed two-step this session; an owner always, anyone else only inside a
-- request the API has checked against their roles (it sets tyrebiter.staff to their id for that one transaction)
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select cardinality(r.roles) > 0
       and (not public.admin_mfa_required() or coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2')
       and ('owner' = any(r.roles) or coalesce(current_setting('tyrebiter.staff', true), '') = (select auth.uid())::text)
      from (select public.staff_roles_of((select auth.uid())) as roles) r), false)
$$;

-- The API's door (GET /api/admin/access, and every staff page and action before it's done): 'no' (not staff),
-- 'paused' (and why), 'mfa' (staff who haven't passed two-step this session) or 'ok', with their roles
create or replace function public.staff_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    when s.user_id is null then jsonb_build_object('access', 'no', 'roles', '[]'::jsonb)
    when staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at) is not null
      then jsonb_build_object('access', 'paused', 'paused', staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at), 'roles', '[]'::jsonb)
    when admin_mfa_required() and coalesce((select auth.jwt()) ->> 'aal', '') <> 'aal2' then jsonb_build_object('access', 'mfa', 'roles', to_jsonb(s.roles))
    else jsonb_build_object('access', 'ok', 'roles', to_jsonb(s.roles)) end
    from (select (select auth.uid()) as uid) u
    left join profiles p on p.id = u.uid and p.role = 'admin' and p.deleted_at is null and not p.suspended
    left join staff_members s on s.user_id = p.id
$$;

-- The first website's door (requireAdmin(), adminApi()): its admin is an owner's; everyone else uses the staff pages the API serves
create or replace function public.admin_access() returns text
language sql stable security definer set search_path = public as $$
  select case
    when not ('owner' = any(public.staff_roles_of((select auth.uid())))) then 'no'
    when public.is_admin() then 'ok'
    else 'mfa' end
$$;

-- "Last used Admin": the API marks it as someone opens a staff page or does something there (at most every 10 minutes;
-- never while it's paused, so only an owner starts it again)
create or replace function public.staff_seen(p_user uuid) returns void
language sql security definer set search_path = public as $$
  update staff_members s set seen_at = now()
   where s.user_id = p_user and (s.seen_at is null or s.seen_at < now() - interval '10 minutes')
     and staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at) is null
$$;

-- ---------------------------------------------------------------------------
-- 3. Admin access and the staff row in step (migration 46's profile_role_alert(), with the roles), and the owners told
-- ---------------------------------------------------------------------------
create or replace function public.profile_role_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_roles text[];
begin
  if new.role is distinct from old.role and (new.role = 'admin' or old.role = 'admin') then
    -- made an admin straight in the database (or on the first website's Members page): an owner, what admin access
    -- always was. The Staff page gives someone their roles before this runs (admin_staff_add()).
    if new.role = 'admin' then
      insert into staff_members (user_id, roles, added_by, confirmed_at, confirmed_by)
      values (new.id, array['owner'], (select auth.uid()), now(), (select auth.uid())) on conflict (user_id) do nothing;
      select roles into v_roles from staff_members where user_id = new.id;
    else
      delete from staff_members where user_id = new.id;
    end if;
    insert into admin_audit (actor, actor_email, action, target, detail, outcome)
    values ((select auth.uid()), (select email from profiles where id = (select auth.uid())),
      case when new.role = 'admin' then 'admin added' else 'admin removed' end, 'profile:' || new.id,
      jsonb_build_object('email', new.email, 'from', old.role, 'to', new.role, 'roles', to_jsonb(v_roles)), 'ok');
    -- the owners are told (an alert goes to the staff who can open the page it links to: Admin → Security is theirs)
    perform queue_health_alert(
      case when new.role = 'admin' then 'New admin: ' || coalesce(new.email, new.id::text) else 'Admin removed: ' || coalesce(new.email, new.id::text) end,
      case when new.role = 'admin'
        then 'This account now has staff access to Tyrebiter: ' || staff_roles_words(v_roles) || '. If you didn''t expect this, take it away on Admin → Staff straight away and change your password.'
        else 'This account no longer has staff access.' end,
      '/admin/security', 'role:' || new.id || ':' || new.role || ':' || extract(epoch from now())::bigint, new.role = 'admin');
  end if;
  return new;
end $$;

-- An account made with admin access (never by joining: only straight in the database) is an owner too
create or replace function public.profile_staff_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'admin' then
    insert into staff_members (user_id, roles, confirmed_at) values (new.id, array['owner'], now()) on conflict (user_id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists profile_staff_insert on public.profiles;
create trigger profile_staff_insert after insert on public.profiles for each row execute function public.profile_staff_insert();

-- ---------------------------------------------------------------------------
-- 4. The queue: each kind waits on the roles that deal with it (QUEUE_ROLES in src/lib/staffRoles.ts, word for word)
-- ---------------------------------------------------------------------------
create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"]}'::jsonb
$$;

-- The kinds the caller deals with: every kind for an owner or the server, else their roles' kinds
create or replace function public.staff_queue_kinds() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(k.key order by k.key), '{}'::text[])
    from jsonb_each(staff_queue_roles()) k, (select public.staff_roles_of((select auth.uid())) as roles) r
   where (select auth.uid()) is null or 'owner' = any(r.roles) or r.roles && array(select jsonb_array_elements_text(k.value))
$$;

-- Migration 100's admin_queue(), with only the caller's kinds
create or replace function public.admin_queue(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_me uuid := (select auth.uid());
  v_kind text := nullif(trim(coalesce(p_kind, '')), '');
  v_kinds text[];
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_kinds := staff_queue_kinds();
  if v_kind is not null and not (queue_days() ? v_kind and v_kind = any(v_kinds)) then v_kind := null; end if;
  return (
    with x as (
      select q.kind, q.item, q.came, q.ready, q.due, q.who, q.facts, c.staff_id, c.taken_at,
             nullif(trim(concat_ws(' ', sp.first_name, sp.last_name)), '') as staff_name,
             nullif(trim(concat_ws(' ', wp.first_name, wp.last_name)), '') as who_name, mn.name as who_member,
             mr.score as risk_score, mr.level as risk_level
        from queue_items() q
        left join queue_claims c on c.kind = q.kind and c.item = q.item and c.taken_at >= q.came
        left join profiles sp on sp.id = c.staff_id
        left join profiles wp on wp.id = q.who
        left join member_names mn on mn.user_id = q.who
        left join member_risks mr on mr.user_id = q.who
       where q.kind = any(v_kinds))
    select jsonb_build_object(
      'now', v_now,
      'total', (select count(*) from x),
      'ready', (select count(*) from x where x.ready is null or x.ready <= v_now),
      'overdue', (select count(*) from x where x.due <= v_now),
      'mine', (select count(*) from x where x.staff_id = v_me),
      'risky', (select count(*) from x where x.risk_level is not null),
      'counts', (select jsonb_object_agg(k.key, jsonb_build_object(
                    'open', (select count(*) from x where x.kind = k.key),
                    'overdue', (select count(*) from x where x.kind = k.key and x.due <= v_now)))
                   from jsonb_each(queue_days()) k where k.key = any(v_kinds)),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
                    'kind', y.kind, 'id', y.item, 'came', y.came, 'ready', y.ready, 'due', y.due,
                    'who', case when y.who is null then null else jsonb_build_object('id', y.who, 'name', y.who_name, 'member', y.who_member) end,
                    'risk', case when y.risk_level is null then null else jsonb_build_object('score', y.risk_score, 'level', y.risk_level) end,
                    'facts', y.facts,
                    'claim', case when y.staff_id is null then null
                                  else jsonb_build_object('name', coalesce(y.staff_name, 'Staff'), 'me', y.staff_id = v_me, 'at', y.taken_at) end)
                  order by (y.ready is not null and y.ready > v_now), y.due, y.came, y.kind, y.item)
                 from (select * from x where v_kind is null or x.kind = v_kind
                        order by (x.ready is not null and x.ready > v_now), x.due, x.came, x.kind, x.item limit 300) y), '[]'::jsonb)));
end $$;

-- Migration 97's "I'm on it", for the caller's kinds
create or replace function public.admin_queue_take(p_kind text, p_item text, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_came timestamptz; c record; v_name text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not (coalesce(p_kind, '') = any(staff_queue_kinds())) then raise exception 'queue:that isn''t part of your role'; end if;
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

-- Migration 97's "Let it go", for the caller's kinds
create or replace function public.admin_queue_release(p_kind text, p_item text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); c record;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not (coalesce(p_kind, '') = any(staff_queue_kinds())) then raise exception 'queue:that isn''t part of your role'; end if;
  perform pg_advisory_xact_lock(hashtext('queue:' || coalesce(p_kind, '') || ':' || coalesce(p_item, '')));
  select * into c from queue_claims where kind = p_kind and item = p_item;
  if not found then return jsonb_build_object('released', false); end if;
  if c.staff_id <> v_me then raise exception 'queue:only the person on it can let it go: take it over instead'; end if;
  delete from queue_claims where kind = p_kind and item = p_item;
  return jsonb_build_object('released', true);
end $$;

-- Migration 97's dashboard, with what's waiting on the caller's own roles
create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_ready bigint; v_late bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select count(*) filter (where q.ready is null or q.ready <= now()), count(*) filter (where q.due <= now())
    into v_ready, v_late from queue_items() q where q.kind = any(staff_queue_kinds());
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

-- ---------------------------------------------------------------------------
-- 5. Staff emails and alerts go to the staff who can open the page they link to (STAFF_PAGES, word for word)
-- ---------------------------------------------------------------------------
create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"],
    "reports": ["safety"], "questions": ["safety"], "feedback": ["safety"],
    "stores": ["sales", "safety"],
    "balances": ["finance"], "money": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "health": ["tech"], "site-status": ["tech"],
    "security": [], "staff": []}'::jsonb
$$;

-- The staff page a link is on: its first part after /admin/ ('' for the dashboard), or null (not a staff page)
create or replace function public.staff_page_of(p_link text) returns text
language sql immutable set search_path = public as $$
  select case when x.p in ('/admin', '/admin/') then '' when x.p like '/admin/%' then split_part(substr(x.p, 8), '/', 1) end
    from (select split_part(split_part(coalesce(p_link, ''), '#', 1), '?', 1) as p) x
$$;

-- Whether someone on the team can open the page a link goes to: an owner, every staff page; anyone else by their roles
create or replace function public.staff_can_open(p_user uuid, p_link text) returns boolean
language sql stable security definer set search_path = public as $$
  select cardinality(r.roles) > 0 and ('owner' = any(r.roles)
      or (staff_page_of(p_link) is not null and r.roles && array(select jsonb_array_elements_text(staff_page_roles() -> staff_page_of(p_link)))))
    from (select staff_roles_of(p_user) as roles) r
$$;

-- Migration 25's email to the listing's consultant, or (with none) up to 10 of the staff who can open its page
create or replace function public.queue_staff_email(p_lot bigint, p_title text, p_body text, p_link text, p_dedupe text) returns int
language plpgsql security definer set search_path = public as $$
declare l record; v_to text; a record; n int := 0;
begin
  select id, consultant_id into l from lots where id = p_lot;
  select nullif(trim(email), '') into v_to from consultants
   where active and (id = l.consultant_id or (l.consultant_id is null and is_default)) order by (id = l.consultant_id) desc limit 1;
  if v_to is not null then
    insert into outbox (channel, to_addr, kind, title, body, link, dedupe_key, priority)
      values ('email', v_to, 'staff', p_title, p_body, p_link, p_dedupe, 2) on conflict (dedupe_key) do nothing;
    return 1;
  end if;
  for a in select id, email from profiles where role = 'admin' and email is not null and staff_can_open(id, p_link) order by id limit 10 loop
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      values (a.id, 'email', a.email, 'staff', p_title, p_body, p_link, p_dedupe || ':' || a.id, 2) on conflict (dedupe_key) do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Migration 15's alerts (email and app always; SMS too when it's urgent and SMS alerts are on), to the staff who can open its page
create or replace function public.queue_health_alert(p_title text, p_body text, p_link text, p_dedupe text, p_urgent boolean)
returns int language plpgsql security definer set search_path = public as $$
declare a record; s jsonb; v_sms boolean; n int := 0;
begin
  select value into s from settings where key = 'health';
  if coalesce((s ->> 'alerts')::boolean, true) = false then return 0; end if;
  for a in select id, email, mobile, mobile_verified from profiles where role = 'admin' and staff_can_open(id, p_link) order by id limit 20 loop
    if exists (select 1 from outbox where dedupe_key in (p_dedupe || ':' || a.id || ':email', p_dedupe || ':' || a.id || ':sms')) then continue; end if;
    v_sms := p_urgent and coalesce((s ->> 'sms')::boolean, true) and a.mobile is not null and a.mobile_verified;
    insert into notifications (user_id, kind, title, body, link, channels)
      values (a.id, 'health', p_title, p_body, p_link, array_remove(array[case when v_sms then 'sms' end, case when a.email is not null then 'email' end], null));
    if a.email is not null then
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
        values (a.id, 'email', a.email, 'health', p_title, p_body, p_link, p_dedupe || ':' || a.id || ':email', 1) on conflict (dedupe_key) do nothing;
    end if;
    if v_sms then
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
        values (a.id, 'sms', a.mobile, 'health', p_title, p_body, p_link, p_dedupe || ':' || a.id || ':sms', 1) on conflict (dedupe_key) do nothing;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- 6. The Staff page (owners only)
-- ---------------------------------------------------------------------------
create or replace function public.staff_owner_only() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not ('owner' = any(staff_roles_of((select auth.uid())))) then raise exception 'staff:only an owner can change who''s on the team'; end if;
end $$;

-- Who's on the team: each with their roles, two-step, when they last signed in and used Admin, who added and last
-- confirmed them, and whether (or when) their access pauses; and the latest 50 changes to the team from the admin log
create or replace function public.admin_staff() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform staff_owner_only();
  return jsonb_build_object(
    'me', (select auth.uid()),
    'limits', staff_limits(),
    'staff', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), 'email', p.email,
        'roles', to_jsonb(s.roles),
        'two_step', exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status::text = 'verified'),
        'last_sign_in', (select u.last_sign_in_at from auth.users u where u.id = p.id),
        'seen_at', s.seen_at, 'added_at', s.added_at, 'added_by', staff_label(s.added_by),
        'confirmed_at', s.confirmed_at, 'confirmed_by', staff_label(s.confirmed_by),
        'paused', staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at),
        'pauses_at', staff_pauses_at(s.roles, s.added_at, s.seen_at, s.confirmed_at),
        'suspended', p.suspended) order by ('owner' = any(s.roles)) desc, s.added_at, p.id)
      from staff_members s join profiles p on p.id = s.user_id where p.role = 'admin' and p.deleted_at is null), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'by', a.actor_email, 'action', a.action, 'target', a.target,
          'detail', a.detail, 'outcome', a.outcome) order by a.at desc, a.id desc)
        from (select * from admin_audit where action in ('staff-add', 'staff-roles', 'staff-remove', 'staff-confirm', 'admin added', 'admin removed')
               order by at desc, id desc limit 50) a), '[]'::jsonb));
end $$;

-- Someone with a Tyrebiter account joins the team with the roles given (their row first, so profile_role_alert() tells
-- the owners which roles); they're told, and asked to set up two-step sign-in
create or replace function public.admin_staff_add(p_email text, p_roles text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_roles text[] := staff_roles_clean(p_roles); p record;
begin
  perform staff_owner_only();
  if cardinality(v_roles) = 0 then raise exception 'staff:choose at least one role'; end if;
  select id, role, suspended into p from profiles
   where lower(email) = lower(trim(coalesce(p_email, ''))) and trim(coalesce(p_email, '')) <> '' and deleted_at is null
   order by created_at limit 1;
  if not found then raise exception 'staff:nobody has a Tyrebiter account with that email address: they need to join first'; end if;
  if p.role = 'admin' then raise exception 'staff:they''re on the team already: change their roles instead'; end if;
  if p.suspended then raise exception 'staff:that account is suspended'; end if;
  perform pg_advisory_xact_lock(hashtext('staff:' || p.id));
  insert into staff_members (user_id, roles, added_by, added_at, confirmed_at, confirmed_by, seen_at)
  values (p.id, v_roles, v_me, now(), now(), v_me, null)
  on conflict (user_id) do update set roles = excluded.roles, added_by = excluded.added_by, added_at = excluded.added_at,
    confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by, seen_at = null;
  update profiles set role = 'admin' where id = p.id;
  perform queue_notice(p.id, 'account', 'You''re on Tyrebiter''s team',
    'An owner gave you staff access: ' || staff_roles_words(v_roles) || '. Open Admin from My Tyrebiter. The first time, you''ll set up two-step sign-in: a code from your phone as well as your password.',
    '/admin', 'staff-added:' || p.id || ':' || extract(epoch from now())::bigint);
  return jsonb_build_object('id', p.id, 'name', staff_label(p.id), 'roles', to_jsonb(v_roles));
end $$;

-- Someone's roles changed (never your own: another owner does that); they're told, and so are the owners
create or replace function public.admin_staff_roles(p_user uuid, p_roles text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_roles text[] := staff_roles_clean(p_roles); v_old text[]; v_email text;
begin
  perform staff_owner_only();
  if p_user = v_me then raise exception 'staff:another owner changes your own roles'; end if;
  if cardinality(v_roles) = 0 then raise exception 'staff:choose at least one role (or take away their access)'; end if;
  perform pg_advisory_xact_lock(hashtext('staff:' || p_user));
  select s.roles, p.email into v_old, v_email from staff_members s join profiles p on p.id = s.user_id
   where s.user_id = p_user and p.role = 'admin' and p.deleted_at is null;
  if not found then raise exception 'staff:they''re not on the team'; end if;
  if v_old = v_roles then return jsonb_build_object('id', p_user, 'roles', to_jsonb(v_roles), 'changed', false); end if;
  update staff_members set roles = v_roles where user_id = p_user;
  perform queue_notice(p_user, 'account', 'Your staff roles changed', 'You now have: ' || staff_roles_words(v_roles) || '.',
    '/admin', 'staff-roles:' || p_user || ':' || extract(epoch from clock_timestamp())::bigint);
  perform queue_health_alert('Staff roles changed: ' || coalesce(v_email, p_user::text),
    'Now: ' || staff_roles_words(v_roles) || ' (was: ' || staff_roles_words(v_old) || '). If you didn''t expect this, check it on Admin → Staff.',
    '/admin/security', 'staff-roles:' || p_user || ':' || extract(epoch from clock_timestamp())::bigint, false);
  return jsonb_build_object('id', p_user, 'roles', to_jsonb(v_roles), 'changed', true);
end $$;

-- Someone leaves the team (never yourself: another owner does that), saying why: their claims in the queue and their
-- on-call shifts go, they're told why, and they keep their account as a member
create or replace function public.admin_staff_remove(p_user uuid, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_me uuid := (select auth.uid()); v_why text := btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g'));
begin
  perform staff_owner_only();
  if p_user = v_me then raise exception 'staff:another owner takes away your own access'; end if;
  if length(v_why) < 5 or length(v_why) > 300 then raise exception 'reason_needed'; end if;
  perform pg_advisory_xact_lock(hashtext('staff:' || p_user));
  if not exists (select 1 from staff_members s join profiles p on p.id = s.user_id where s.user_id = p_user and p.role = 'admin' and p.deleted_at is null) then
    raise exception 'staff:they''re not on the team';
  end if;
  update profiles set role = 'buyer' where id = p_user;
  delete from queue_claims where staff_id = p_user;
  delete from oncall_shifts where staff_id = p_user and starts_at > now();
  update oncall_shifts set ends_at = now() where staff_id = p_user and starts_at <= now() and ends_at > now();
  perform queue_notice(p_user, 'account', 'Your staff access has ended',
    'An owner took away your staff access to Tyrebiter: ' || v_why || '. Your Tyrebiter account is just as it was.',
    '/account', 'staff-removed:' || p_user || ':' || extract(epoch from now())::bigint);
  return jsonb_build_object('id', p_user, 'removed', true);
end $$;

-- "Still needs it": an owner confirms someone's access, which starts both clocks again (and ends a pause)
create or replace function public.admin_staff_confirm(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform staff_owner_only();
  update staff_members s set confirmed_at = now(), confirmed_by = (select auth.uid())
    from profiles p where s.user_id = p_user and p.id = s.user_id and p.role = 'admin' and p.deleted_at is null;
  if not found then raise exception 'staff:they''re not on the team'; end if;
  return jsonb_build_object('id', p_user, 'confirmed', true);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Site health: the team (migration 18's health_snapshot(), with the staff counts)
-- ---------------------------------------------------------------------------
alter function public.health_snapshot() rename to health_snapshot_security;
revoke execute on function public.health_snapshot_security() from public, anon, authenticated;

create or replace function public.health_snapshot()
returns jsonb language sql stable security definer set search_path = public, pg_catalog as $$
  select public.health_snapshot_security() || (
    select jsonb_build_object(
      'staff', count(*),
      'staff_owners', count(*) filter (where 'owner' = any(s.roles)),
      'staff_paused', count(*) filter (where public.staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at) is not null),
      'staff_pausing', count(*) filter (where public.staff_paused(s.roles, s.added_at, s.seen_at, s.confirmed_at) is null
        and public.staff_pauses_at(s.roles, s.added_at, s.seen_at, s.confirmed_at) < now() + make_interval(days => (public.staff_limits() ->> 'warnDays')::int)),
      'staff_owners_idle', count(*) filter (where 'owner' = any(s.roles)
        and greatest(s.added_at, s.seen_at, s.confirmed_at) < now() - make_interval(days => (public.staff_limits() ->> 'idleDays')::int)))
      from public.staff_members s join public.profiles p on p.id = s.user_id
     where p.role = 'admin' and p.deleted_at is null and not p.suspended)
$$;

-- ---------------------------------------------------------------------------
-- Who can run what
-- ---------------------------------------------------------------------------
revoke execute on function public.staff_paused(text[], timestamptz, timestamptz, timestamptz) from public, anon;
revoke execute on function public.staff_pauses_at(text[], timestamptz, timestamptz, timestamptz) from public, anon;
revoke all on function public.staff_roles_of(uuid) from public, anon, authenticated;
revoke all on function public.staff_seen(uuid) from public, anon, authenticated;
revoke all on function public.profile_role_alert() from public, anon, authenticated;
revoke all on function public.profile_staff_insert() from public, anon, authenticated;
revoke all on function public.staff_queue_kinds() from public, anon, authenticated;
revoke all on function public.staff_can_open(uuid, text) from public, anon, authenticated;
revoke all on function public.queue_staff_email(bigint, text, text, text, text) from public, anon, authenticated;
revoke all on function public.queue_health_alert(text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.staff_owner_only() from public, anon, authenticated;
revoke all on function public.health_snapshot() from public, anon, authenticated;
revoke all on function public.staff_access() from public, anon;
revoke all on function public.admin_access() from public, anon;
revoke all on function public.admin_queue(text) from public, anon;
revoke all on function public.admin_queue_take(text, text, boolean) from public, anon;
revoke all on function public.admin_queue_release(text, text) from public, anon;
revoke all on function public.admin_today() from public, anon;
revoke all on function public.admin_staff() from public, anon;
revoke all on function public.admin_staff_add(text, text[]) from public, anon;
revoke all on function public.admin_staff_roles(uuid, text[]) from public, anon;
revoke all on function public.admin_staff_remove(uuid, text) from public, anon;
revoke all on function public.admin_staff_confirm(uuid) from public, anon;
grant execute on function public.staff_roles_of(uuid) to service_role;
grant execute on function public.staff_seen(uuid) to service_role;
grant execute on function public.staff_queue_kinds() to service_role;
grant execute on function public.staff_can_open(uuid, text) to service_role;
grant execute on function public.queue_staff_email(bigint, text, text, text, text) to service_role;
grant execute on function public.queue_health_alert(text, text, text, text, boolean) to service_role;
grant execute on function public.staff_owner_only() to service_role;
grant execute on function public.health_snapshot() to service_role;
grant execute on function public.staff_access() to authenticated, service_role;
grant execute on function public.admin_access() to authenticated, service_role;
grant execute on function public.admin_queue(text) to authenticated, service_role;
grant execute on function public.admin_queue_take(text, text, boolean) to authenticated, service_role;
grant execute on function public.admin_queue_release(text, text) to authenticated, service_role;
grant execute on function public.admin_today() to authenticated, service_role;
grant execute on function public.admin_staff() to authenticated, service_role;
grant execute on function public.admin_staff_add(text, text[]) to authenticated, service_role;
grant execute on function public.admin_staff_roles(uuid, text[]) to authenticated, service_role;
grant execute on function public.admin_staff_remove(uuid, text) to authenticated, service_role;
grant execute on function public.admin_staff_confirm(uuid) to authenticated, service_role;
