-- Team log-ins, the DealerBase way (Rory, 20 December 2026, "Next" after the enquiry forms; register section 34;
-- docs/ecosystem-plan.md, stage 2). A business's staff work on its dealer dashboard with log-ins of their own, as
-- Trade Me's DealerBase users do (each with its privileges, such as "Manage Stock") and as eBay's Team access works:
-- the owner (or a manager) invites someone by email with a role, they accept with their own Tyrebiter account, and
-- every request checks what their role allows. Nobody shares the owner's password, and nothing here touches money:
-- the store page, the package and paying for it stay the owner's.
--
-- Roles: the owner (the store's own account: everything), a manager (everything on the dealer dashboard: the inbox,
-- stock uploads, the enquiry forms and the team), sales (the dashboard and reports, and the inbox) and stock (the
-- dashboard and reports, and stock uploads). What each did is kept in the business's activity list for 12 months.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The team and what it did (server only: read and changed through the functions below)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.store_team (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  -- the address it was sent to (an invitation is accepted by the account that logs in with it)
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  user_id uuid references public.profiles(id) on delete cascade,
  role text not null check (role in ('manager', 'sales', 'stock')),
  status text not null default 'invited' check (status in ('invited', 'active', 'declined', 'cancelled', 'removed', 'left', 'expired')),
  invited_by uuid references public.profiles(id) on delete set null,
  invited_at timestamptz not null default now(),
  sent_at timestamptz not null default now(),
  -- how many times it's been sent (each sending its own email)
  sends int not null default 1,
  expires_at timestamptz not null default now() + interval '14 days',
  joined_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (status <> 'active' or user_id is not null)
);
-- one open invitation or place for each address in a team; one team at a time for each member
create unique index if not exists store_team_open on public.store_team (store_id, email) where status in ('invited', 'active');
create unique index if not exists store_team_member on public.store_team (user_id) where status = 'active';
create index if not exists store_team_store on public.store_team (store_id, status);
create index if not exists store_team_invited on public.store_team (email) where status = 'invited';
alter table public.store_team enable row level security;

create table if not exists public.store_activity (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  actor uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('invite', 'invite_again', 'invite_cancel', 'join', 'decline', 'role', 'remove', 'leave',
    'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove')),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  at timestamptz not null default now()
);
create index if not exists store_activity_store on public.store_activity (store_id, id desc);
alter table public.store_activity enable row level security;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The roles, in words (word for word with TEAM_ROLES in src/lib/teamWords.ts: tests/unit/team.test.mjs)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_rights(p_role text) returns text[]
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then array['reports', 'leads', 'stock', 'settings', 'team', 'store']
    when 'manager' then array['reports', 'leads', 'stock', 'settings', 'team']
    when 'sales' then array['reports', 'leads']
    when 'stock' then array['reports', 'stock']
    else array[]::text[] end
$$;

create or replace function public.dealer_role_name(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role when 'owner' then 'Owner' when 'manager' then 'Manager' when 'sales' then 'Sales' when 'stock' then 'Stock' else '' end
$$;

create or replace function public.dealer_role_can(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then 'everything, with the store page, the package and paying for it'
    when 'manager' then 'everything on the dealer dashboard: the inbox, stock uploads, the enquiry forms and the team'
    when 'sales' then 'the dashboard and reports, and the inbox: the emails and questions buyers send'
    when 'stock' then 'the dashboard and reports, and stock uploads'
    else '' end
$$;

-- A member as the team sees them: their name, member name and the email they log in with
create or replace function public.dealer_person(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id,
    'name', coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), m.name, u.email, 'Someone'),
    'member', m.name, 'email', lower(u.email))
    from profiles p left join member_names m on m.user_id = p.id left join auth.users u on u.id = p.id
   where p.id = p_user
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who the caller is to a business: its owner, or someone on its team, with what their role allows
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s stores%rowtype; t store_team%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into s from stores where owner_id = v_uid;
  if found then
    return jsonb_build_object('store', s.id, 'slug', s.slug, 'name', s.name, 'owner', s.owner_id, 'role', 'owner',
      'rights', to_jsonb(dealer_rights('owner')), 'team', null);
  end if;
  -- on a team: while the business's owner still has their account, and theirs isn't suspended
  select tm.* into t from store_team tm join stores st on st.id = tm.store_id join profiles o on o.id = st.owner_id join profiles mp on mp.id = tm.user_id
   where tm.user_id = v_uid and tm.status = 'active' and o.deleted_at is null and mp.deleted_at is null and not mp.suspended;
  if found then
    select * into s from stores where id = t.store_id;
    return jsonb_build_object('store', s.id, 'slug', s.slug, 'name', s.name, 'owner', s.owner_id, 'role', t.role,
      'rights', to_jsonb(dealer_rights(t.role)), 'team', t.id);
  end if;
  raise exception 'no_store';
end $$;

-- The same, refused in words when their role doesn't include what they asked for
create or replace function public.dealer_need(p_right text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_access();
begin
  if not (a->'rights') ? p_right then
    raise exception 'dealer_right:%', case p_right
      when 'leads' then 'your role on this business''s team doesn''t include the inbox. Ask its owner or a manager'
      when 'stock' then 'your role on this business''s team doesn''t include stock uploads. Ask its owner or a manager'
      when 'settings' then 'only the business''s owner or a manager can change its settings'
      when 'team' then 'only the business''s owner or a manager can change its team'
      else 'only the business''s owner can do that' end;
  end if;
  return a;
end $$;

-- Migration 76's: the member whose listings and numbers these are. The owner's, for its owner and everyone on its
-- team: the dashboard, the stock and the reports are every role's; what needs more is checked before (section 5).
create or replace function public.dealer_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  return (dealer_access()->>'owner')::uuid;
end $$;

-- What a team member did, for the business's activity list (also the API's: stock settings and the feed key)
create or replace function public.store_activity_add(p_store bigint, p_actor uuid, p_action text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into store_activity (store_id, actor, action, detail) values (p_store, p_actor, p_action, coalesce(p_detail, '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The team: who's on it, inviting, roles, removing, leaving
-- ---------------------------------------------------------------------------------------------------------------------
-- The team as its people see it: everyone on it, and (for its owner and managers) the invitations waiting, everyone's
-- email and the activity list
create or replace function public.dealer_team() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_access(); v_store bigint := (a->>'store')::bigint; v_manage boolean := (a->'rights') ? 'team';
begin
  return jsonb_build_object(
    'store', jsonb_build_object('id', v_store, 'name', a->>'name', 'slug', a->>'slug'),
    'role', a->>'role', 'rights', a->'rights', 'manage', v_manage, 'limit', 30,
    'owner', (select case when v_manage then dealer_person(s.owner_id) else dealer_person(s.owner_id) - 'email' end
                from stores s where s.id = v_store),
    'members', coalesce((select jsonb_agg((case when v_manage then dealer_person(t.user_id) else dealer_person(t.user_id) - 'email' end)
                  || jsonb_build_object('team', t.id, 'role', t.role, 'joined_at', t.joined_at, 'you', t.user_id = auth.uid()) order by t.joined_at, t.id)
                  from store_team t where t.store_id = v_store and t.status = 'active'), '[]'::jsonb),
    'invites', case when v_manage then coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'email', t.email, 'role', t.role,
                  'invited_at', t.invited_at, 'sent_at', t.sent_at, 'expires_at', t.expires_at, 'by', dealer_person(t.invited_by)->>'name')
                  order by t.invited_at desc, t.id desc)
                  from store_team t where t.store_id = v_store and t.status = 'invited' and t.expires_at > now()), '[]'::jsonb) end,
    'activity', case when v_manage then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'action', x.action, 'detail', x.detail,
                  'who', coalesce(dealer_person(x.actor)->>'name', 'Someone')) order by x.id desc)
                  from (select * from store_activity where store_id = v_store order by id desc limit 100) x), '[]'::jsonb) end);
end $$;

-- An invitation sent (again): to the member who logs in with that email, as a notice, or to the address itself
create or replace function public.store_team_send(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t store_team%rowtype; v_store text; v_by text; v_user uuid; v_title text; v_body text; v_key text;
begin
  select * into t from store_team where id = p_id;
  select name into v_store from stores where id = t.store_id;
  v_by := coalesce(nullif(dealer_person(t.invited_by)->>'name', 'Someone'), 'Someone at ' || v_store);
  select u.id into v_user from auth.users u join profiles p on p.id = u.id where lower(u.email) = t.email and p.deleted_at is null limit 1;
  v_title := 'Join the ' || v_store || ' team on Tyrebiter';
  v_body := v_by || ' has invited you to join the ' || v_store || ' team on Tyrebiter, as ' || dealer_role_name(t.role) || ': '
    || dealer_role_can(t.role) || '. ';
  v_key := 'team-invite:' || t.id || ':' || t.sends;
  if v_user is not null then
    perform queue_notice(v_user, 'account', v_title, v_body || 'Accept or decline it in My Tyrebiter, under Business teams. It''s open for 14 days.',
      '/account/teams', v_key);
  else
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
      values (null, 'email', t.email, 'account', v_title,
        v_body || 'To accept, sign up on Tyrebiter with this email address (' || t.email || '), then open Business teams in My Tyrebiter. '
          || 'It''s open for 14 days. If you weren''t expecting it, you can ignore this email.',
        '/account/teams', v_key || ':email', notice_priority('account'))
      on conflict (dedupe_key) do nothing;
  end if;
end $$;

create or replace function public.dealer_team_invite(p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('team'); v_store bigint := (a->>'store')::bigint; v_email text := lower(btrim(coalesce(p_email, ''))); v_id bigint; v_open int;
begin
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'store_team:enter the email address they log in with, or will sign up with';
  end if;
  if p_role is null or p_role not in ('manager', 'sales', 'stock') then raise exception 'store_team:choose Manager, Sales or Stock'; end if;
  if exists (select 1 from stores s join auth.users u on u.id = s.owner_id where s.id = v_store and lower(u.email) = v_email) then
    raise exception 'store_team:that''s the email of the business''s own account';
  end if;
  if exists (select 1 from store_team t join auth.users u on u.id = t.user_id where t.store_id = v_store and t.status = 'active' and lower(u.email) = v_email) then
    raise exception 'store_team:they''re already on your team';
  end if;
  -- one that's run out is over; one still open is sent again from the list instead
  update store_team set status = 'expired', ended_at = now(), updated_at = now()
   where store_id = v_store and email = v_email and status = 'invited' and expires_at <= now();
  if exists (select 1 from store_team where store_id = v_store and email = v_email and status = 'invited') then
    raise exception 'store_team:you''ve already invited them. Send it again from Invitations waiting';
  end if;
  perform pg_advisory_xact_lock(hashtext('store_team:' || v_store));
  -- never a flood of invitations to one address: 3 a day from a business, counting those sent again
  if (select count(*) from store_team where store_id = v_store and email = v_email and sent_at > now() - interval '1 day') >= 3 then
    raise exception 'store_team:you''ve invited them 3 times today. Try again tomorrow';
  end if;
  select count(*) into v_open from store_team where store_id = v_store and (status = 'active' or (status = 'invited' and expires_at > now()));
  if v_open >= 30 then raise exception 'store_team:a team has up to 30 people, counting the invitations waiting'; end if;
  insert into store_team (store_id, email, role, invited_by) values (v_store, v_email, p_role, auth.uid()) returning id into v_id;
  perform store_team_send(v_id);
  perform store_activity_add(v_store, auth.uid(), 'invite', jsonb_build_object('email', v_email, 'role', p_role));
  return dealer_team();
end $$;

-- A change to someone on the team (op "role" with p_role, or "remove") or to an invitation ("again", "cancel")
create or replace function public.dealer_team_change(p_id bigint, p_op text, p_role text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('team'); v_store bigint := (a->>'store')::bigint; t store_team%rowtype; v_name text; v_sname text := a->>'name';
begin
  select * into t from store_team where id = p_id and store_id = v_store for update;
  if not found then raise exception 'store_team:they''re not on your team any more'; end if;
  if p_op = 'role' then
    if t.status <> 'active' then raise exception 'store_team:they''re not on your team any more'; end if;
    if p_role is null or p_role not in ('manager', 'sales', 'stock') then raise exception 'store_team:choose Manager, Sales or Stock'; end if;
    if p_role <> t.role then
      update store_team set role = p_role, updated_at = now() where id = t.id;
      perform store_activity_add(v_store, auth.uid(), 'role', jsonb_build_object('name', dealer_person(t.user_id)->>'name', 'role', p_role, 'was', t.role));
      perform queue_notice(t.user_id, 'account', 'Your role on the ' || v_sname || ' team is now ' || dealer_role_name(p_role),
        'You can now use ' || dealer_role_can(p_role) || '.', '/dealer', 'team-role:' || t.id || ':' || p_role || ':' || floor(extract(epoch from now()))::bigint);
    end if;
  elsif p_op = 'remove' then
    if t.status <> 'active' then raise exception 'store_team:they''re not on your team any more'; end if;
    v_name := dealer_person(t.user_id)->>'name';
    update store_team set status = 'removed', ended_at = now(), ended_by = auth.uid(), updated_at = now() where id = t.id;
    perform store_activity_add(v_store, auth.uid(), 'remove', jsonb_build_object('name', v_name, 'role', t.role));
    if t.user_id is distinct from auth.uid() then
      perform queue_notice(t.user_id, 'account', 'You''re no longer on the ' || v_sname || ' team',
        'You can''t use its dealer dashboard any more. If that''s a mistake, ask its owner or a manager to invite you again.', '/account/teams',
        'team-removed:' || t.id);
    end if;
  elsif p_op = 'again' then
    if t.status <> 'invited' then raise exception 'store_team:that invitation has been answered'; end if;
    if t.sent_at > now() - interval '1 day' then raise exception 'store_team:you sent it in the last day. Give them a little longer'; end if;
    update store_team set sent_at = now(), sends = sends + 1, expires_at = now() + interval '14 days', updated_at = now() where id = t.id;
    perform store_team_send(t.id);
    perform store_activity_add(v_store, auth.uid(), 'invite_again', jsonb_build_object('email', t.email, 'role', t.role));
  elsif p_op = 'cancel' then
    if t.status <> 'invited' then raise exception 'store_team:that invitation has been answered'; end if;
    update store_team set status = 'cancelled', ended_at = now(), ended_by = auth.uid(), updated_at = now() where id = t.id;
    perform store_activity_add(v_store, auth.uid(), 'invite_cancel', jsonb_build_object('email', t.email, 'role', t.role));
  else
    raise exception 'store_team:that isn''t something we can change';
  end if;
  return dealer_team();
end $$;

-- The member's own: the invitations sent to the email they log in with, and the team they're on
create or replace function public.team_invites() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_email text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select lower(email) into v_email from auth.users where id = v_uid;
  return jsonb_build_object(
    'invites', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'role', t.role, 'can', dealer_role_can(t.role), 'invited_at', t.invited_at,
                 'expires_at', t.expires_at, 'by', dealer_person(t.invited_by)->>'name',
                 'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'logo_path', s.logo_path, 'suburb', s.suburb, 'state', s.state))
                 order by t.invited_at desc, t.id desc)
                 from store_team t join stores s on s.id = t.store_id join profiles o on o.id = s.owner_id
                where t.email = v_email and t.status = 'invited' and t.expires_at > now() and o.deleted_at is null), '[]'::jsonb),
    'team', (select jsonb_build_object('id', t.id, 'role', t.role, 'can', dealer_role_can(t.role), 'joined_at', t.joined_at,
               'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'logo_path', s.logo_path))
               from store_team t join stores s on s.id = t.store_id where t.user_id = v_uid and t.status = 'active'),
    'owner', exists (select 1 from stores where owner_id = v_uid));
end $$;

create or replace function public.team_invite_answer(p_id bigint, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_email text; t store_team%rowtype; s stores%rowtype; v_name text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select lower(email) into v_email from auth.users where id = v_uid;
  select * into t from store_team where id = p_id and email = v_email for update;
  if not found or t.status <> 'invited' then raise exception 'store_team:we couldn''t find that invitation. It may have been cancelled'; end if;
  if t.expires_at <= now() then raise exception 'store_team:that invitation has run out. Ask them to send it again'; end if;
  select * into s from stores where id = t.store_id;
  if not p_accept then
    update store_team set status = 'declined', user_id = v_uid, ended_at = now(), ended_by = v_uid, updated_at = now() where id = t.id;
    perform store_activity_add(t.store_id, v_uid, 'decline', jsonb_build_object('email', t.email, 'role', t.role));
    return team_invites();
  end if;
  if exists (select 1 from stores where owner_id = v_uid) then
    raise exception 'store_team:you have a store of your own, so you can''t join another business''s team with this account';
  end if;
  if exists (select 1 from store_team where user_id = v_uid and status = 'active') then
    raise exception 'store_team:you''re on another business''s team. Leave it first, from Business teams';
  end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  update store_team set status = 'active', user_id = v_uid, joined_at = now(), updated_at = now() where id = t.id;
  v_name := dealer_person(v_uid)->>'name';
  perform store_activity_add(t.store_id, v_uid, 'join', jsonb_build_object('role', t.role));
  perform queue_notice(s.owner_id, 'account', v_name || ' joined your team',
    v_name || ' accepted your invitation to the ' || s.name || ' team, as ' || dealer_role_name(t.role) || '.', '/dealer/team', 'team-joined:' || t.id);
  if t.invited_by is not null and t.invited_by <> s.owner_id
     and exists (select 1 from store_team m where m.user_id = t.invited_by and m.store_id = t.store_id and m.status = 'active') then
    perform queue_notice(t.invited_by, 'account', v_name || ' joined your team',
      v_name || ' accepted your invitation to the ' || s.name || ' team, as ' || dealer_role_name(t.role) || '.', '/dealer/team', 'team-joined-by:' || t.id);
  end if;
  return team_invites();
end $$;

-- Leaving the team they're on
create or replace function public.dealer_team_leave() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); t store_team%rowtype; s stores%rowtype; v_name text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into t from store_team where user_id = v_uid and status = 'active' for update;
  if not found then raise exception 'store_team:you''re not on a business''s team'; end if;
  select * into s from stores where id = t.store_id;
  update store_team set status = 'left', ended_at = now(), ended_by = v_uid, updated_at = now() where id = t.id;
  v_name := dealer_person(v_uid)->>'name';
  perform store_activity_add(t.store_id, v_uid, 'leave', jsonb_build_object('role', t.role));
  perform queue_notice(s.owner_id, 'account', v_name || ' left your team', v_name || ' is no longer on the ' || s.name || ' team.', '/dealer/team',
    'team-left:' || t.id);
  return team_invites();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What each role may do: the inbox (leads) and the business's settings, checked before migrations 78 and 79's own
-- ---------------------------------------------------------------------------------------------------------------------
alter function public.dealer_inbox(text, text, text, bigint, int) rename to dealer_inbox_core;
alter function public.dealer_inbox_counts() rename to dealer_inbox_counts_core;
alter function public.dealer_lead(bigint) rename to dealer_lead_core;
alter function public.dealer_lead_update(bigint, text, text) rename to dealer_lead_update_core;
alter function public.dealer_leads_csv() rename to dealer_leads_csv_core;
alter function public.store_forms() rename to store_forms_core;
alter function public.store_forms_save(jsonb) rename to store_forms_save_core;

create or replace function public.dealer_inbox(p_status text default null, p_kind text default null, p_q text default null, p_before bigint default null,
  p_limit int default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform dealer_need('leads');
  return dealer_inbox_core(p_status, p_kind, p_q, p_before, p_limit);
end $$;

create or replace function public.dealer_inbox_counts() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform dealer_need('leads');
  return dealer_inbox_counts_core();
end $$;

create or replace function public.dealer_lead(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform dealer_need('leads');
  return dealer_lead_core(p_id);
end $$;

create or replace function public.dealer_lead_update(p_id bigint, p_status text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v jsonb;
begin
  v := dealer_lead_update_core(p_id, p_status, p_note);
  if p_status is not null or p_note is not null then
    perform store_activity_add((a->>'store')::bigint, auth.uid(), 'lead', jsonb_build_object('lead', p_id,
      'title', (select title from dealer_leads where id = p_id), 'status', p_status, 'note', p_note is not null));
  end if;
  return v;
end $$;

create or replace function public.dealer_leads_csv() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform dealer_need('leads');
  return dealer_leads_csv_core();
end $$;

create or replace function public.store_forms() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform dealer_need('settings');
  return store_forms_core();
end $$;

create or replace function public.store_forms_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v jsonb;
begin
  v := store_forms_save_core(p);
  perform store_activity_add((a->>'store')::bigint, auth.uid(), 'forms', '{}'::jsonb);
  return v;
end $$;

-- The questions on the business's listings, and answering them for it (the inbox's Questions: migration 51's own,
-- for the business's owner and everyone whose role has the inbox). The answer is the business's, as its owner's is.
create or replace function public.dealer_questions() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_owner uuid := (dealer_need('leads')->>'owner')::uuid;
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'lot_id', q.lot_id, 'title', l.title, 'question', q.question,
           'answer', q.answer, 'status', q.status, 'at', q.created_at, 'answered_at', q.answered_at)
           order by (q.status = 'open') desc, q.created_at desc), '[]'::jsonb)
    from lot_questions q join lots l on l.id = q.lot_id
   where l.seller_id = v_owner and q.status <> 'hidden'
     and (q.status = 'open' or q.answered_at > now() - interval '30 days'));
end $$;

create or replace function public.dealer_answer_question(p_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_owner uuid := (a->>'owner')::uuid; q lot_questions%rowtype; l lots%rowtype;
  v_a text := left(trim(coalesce(p_answer, '')), 2000);
begin
  select * into q from lot_questions where id = p_id for update;
  if not found then raise exception 'question_not_found'; end if;
  select * into l from lots where id = q.lot_id;
  if l.seller_id is null or l.seller_id is distinct from v_owner then raise exception 'question_not_found'; end if;
  if q.status = 'hidden' then raise exception 'question_hidden'; end if;
  if q.status = 'answered' then raise exception 'question_answered'; end if;
  if char_length(v_a) < 2 then raise exception 'answer_short'; end if;
  if has_contact_details(v_a) then
    raise exception 'no_contact_details:an answer can''t include a phone number, email or website. Buyers contact you through Tyrebiter';
  end if;
  update lot_questions set answer = v_a, public = true, status = 'answered', answered_at = now() where id = p_id;
  if q.user_id is not null then
    perform queue_notice(q.user_id, 'question', 'Your question was answered', left(l.title, 80) || ': ' || left(v_a, 200),
      '/lot/' || l.id || '#questions', 'answered:' || p_id);
  end if;
  perform store_activity_add((a->>'store')::bigint, auth.uid(), 'answer', jsonb_build_object('lot', l.id, 'title', l.title));
end $$;

-- A stock file someone brought in (an upload: a feed's file has nobody behind it), in the activity list
create or replace function public.stock_import_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.by_member is not null then
    perform store_activity_add(new.store_id, new.by_member, 'stock_file', jsonb_build_object('name', new.file_name, 'source', new.source));
  end if;
  return null;
end $$;
drop trigger if exists zz_stock_import_activity on public.stock_imports;
create trigger zz_stock_import_activity after insert on public.stock_imports for each row execute function public.stock_import_activity();

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. When an account goes, or a team member opens a store of their own
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_team_account_gone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- their own place on a team
  update store_team set status = 'left', ended_at = now(), ended_by = new.id, updated_at = now() where user_id = new.id and status = 'active';
  -- the team of the business they owned, and its invitations
  update store_team set status = case status when 'active' then 'removed' else 'cancelled' end, ended_at = now(), updated_at = now()
   where store_id in (select id from stores where owner_id = new.id) and status in ('invited', 'active');
  return null;
end $$;
drop trigger if exists zz_profile_team_gone on public.profiles;
create trigger zz_profile_team_gone after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.store_team_account_gone();

create or replace function public.store_team_owner_now() returns trigger
language plpgsql security definer set search_path = public as $$
declare t store_team%rowtype; s stores%rowtype; v_name text;
begin
  select * into t from store_team where user_id = new.owner_id and status = 'active' for update;
  if found then
    select * into s from stores where id = t.store_id;
    update store_team set status = 'left', ended_at = now(), ended_by = new.owner_id, updated_at = now() where id = t.id;
    v_name := dealer_person(new.owner_id)->>'name';
    perform store_activity_add(t.store_id, new.owner_id, 'leave', jsonb_build_object('role', t.role, 'own_store', true));
    perform queue_notice(s.owner_id, 'account', v_name || ' left your team',
      v_name || ' opened a store of their own, so they''re no longer on the ' || s.name || ' team.', '/dealer/team', 'team-left:' || t.id);
  end if;
  return null;
end $$;
drop trigger if exists zz_store_team_owner on public.stores;
create trigger zz_store_team_owner after insert on public.stores for each row execute function public.store_team_owner_now();

-- Migration 78's tidy-up, now with the team's: invitations that ran out, and what's over 12 months old
create or replace function public.dealer_leads_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from dealer_leads where created_at < now() - interval '12 months';
  get diagnostics n = row_count;
  update store_team set status = 'expired', ended_at = now(), updated_at = now() where status = 'invited' and expires_at <= now();
  delete from store_team where status not in ('invited', 'active') and coalesce(ended_at, updated_at) < now() - interval '12 months';
  delete from store_activity where at < now() - interval '12 months';
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. me(): the business they work for (as its owner or on its team), and the invitations waiting for them
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'is_creator', exists (select 1 from creators c where c.user_id = p.id),
    'has_store', exists (select 1 from stores s where s.owner_id = p.id),
    'dealer', coalesce(
      (select jsonb_build_object('role', 'owner', 'store', s.name, 'slug', s.slug) from stores s where s.owner_id = p.id),
      (select jsonb_build_object('role', t.role, 'store', s.name, 'slug', s.slug)
         from store_team t join stores s on s.id = t.store_id join profiles o on o.id = s.owner_id
        where t.user_id = p.id and t.status = 'active' and o.deleted_at is null and not p.suspended)),
    'team_invites', (select count(*) from store_team t join auth.users u on lower(u.email) = t.email
                      where u.id = p.id and t.status = 'invited' and t.expires_at > now()),
    'terms_current', p.terms_version is not distinct from (select value->>'buyer_version' from settings where key = 'terms'),
    'pay_mode', pay_mode(),
    'marketplace', platform_mode(),
    'authenticated', p.authenticated_at is not null,
    'balance', balance_of(p.id),
    'payment_ok', case pay_mode() when 'deposit' then deposit_balance(p.id) >= deposit_for(1)
                                  when 'card' then p.payment_method_id is not null
                                  when 'hold' then card_ok(p)
                                  when 'direct' then p.authenticated_at is not null
                                  else true end,
    'card_expired', p.payment_method_id is not null and not card_ok(p),
    'deposit', case when pay_mode() = 'deposit' then deposit_summary(p.id) end)
  from profiles p where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- the server's and the functions' own
  foreach f in array array[
    'public.dealer_inbox_core(text, text, text, bigint, int)', 'public.dealer_inbox_counts_core()', 'public.dealer_lead_core(bigint)',
    'public.dealer_lead_update_core(bigint, text, text)', 'public.dealer_leads_csv_core()', 'public.store_forms_core()', 'public.store_forms_save_core(jsonb)',
    'public.dealer_person(uuid)', 'public.dealer_access()', 'public.dealer_need(text)', 'public.store_activity_add(bigint, uuid, text, jsonb)',
    'public.store_team_send(bigint)', 'public.stock_import_activity()', 'public.store_team_account_gone()', 'public.store_team_owner_now()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- a member's own, each checked inside
  foreach f in array array[
    'public.dealer_rights(text)', 'public.dealer_role_name(text)', 'public.dealer_role_can(text)',
    'public.dealer_team()', 'public.dealer_team_invite(text, text)', 'public.dealer_team_change(bigint, text, text)', 'public.dealer_team_leave()',
    'public.team_invites()', 'public.team_invite_answer(bigint, boolean)',
    'public.dealer_inbox(text, text, text, bigint, int)', 'public.dealer_inbox_counts()', 'public.dealer_lead(bigint)',
    'public.dealer_lead_update(bigint, text, text)', 'public.dealer_leads_csv()', 'public.store_forms()', 'public.store_forms_save(jsonb)',
    'public.dealer_questions()', 'public.dealer_answer_question(uuid, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
-- the API's: who they are to a business, and whether their role allows a part of it (the database checks again in
-- each function), for its pages and the stock uploads
grant execute on function public.dealer_access() to authenticated;
grant execute on function public.dealer_need(text) to authenticated;
