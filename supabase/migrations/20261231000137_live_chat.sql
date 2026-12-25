-- =====================================================================================================================
-- Live chat, the Trade Me way (migration 137; register section 86; docs/ecosystem-plan.md, stage 6)
-- =====================================================================================================================
-- Rory (25 December 2026, "Okay next please" after the inside of a 360° spin): the live chat on a dealer's listings that
-- Trade Me Motors gives dealers through its Drive Chat integration (live chat on its listings, answered by the dealer's
-- own team or a managed service, the leads collected for the dealer). Built here rather than an outside service's script
-- on our pages: a buyer on a live listing of a business whose store is on show, with live chat on, chats with the people
-- on its team who answer its inbox (its owner, managers and sales), on the website and in both apps; the team answers
-- from the dealer dashboard. Nobody's a bot: each answer says who on the team wrote it. It's never a pop-up: a buyer
-- opens it. Each chat is a lead in the business's inbox (kind 'chat') and counted on its dashboard; a buyer's email and
-- mobile go to the business only when they share them; whoever's away hears about a message a minute after it's sent
-- (the API's clock); either side can report a chat to our team, who read a chat only when it's reported. Chats stay 12
-- months after their last message. Its words are src/lib/chatWords.ts's (tests/unit/chat.test.mjs holds them together).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. A business's live chat: on or off, and the line a buyer sees first. Its limits (CHAT_LIMITS, word for word)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists chat_on boolean not null default false;
alter table public.stores add column if not exists chat_greeting text;
alter table public.stores drop constraint if exists stores_chat_greeting;
alter table public.stores add constraint stores_chat_greeting check (chat_greeting is null or char_length(chat_greeting) between 1 and 200);

create or replace function public.chat_limits() returns jsonb
language sql immutable as $$
  select jsonb_build_object('message', 1000, 'greeting', 200, 'starts_a_day', 10, 'burst', 30, 'burst_minutes', 10, 'most', 500,
    'online_seconds', 90, 'here_seconds', 60, 'tell_after_seconds', 60, 'tell_every_minutes', 10, 'idle_days', 30, 'keep_days', 365,
    'note', 500, 'why', 300)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The chats, their messages, who on a team is answering now, the members a business has stopped chatting with it,
--    and the chats reported to our team. Server only: members reach them through the functions below.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.chats (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  -- the business's owner: whose listings, and whose leads
  seller_id uuid not null,
  lot_id bigint references public.lots(id) on delete set null,
  buyer_id uuid references public.profiles(id) on delete set null,
  -- the listing as it was then (it can change, close or go)
  title text not null default '' check (char_length(title) <= 200),
  stock_ref text check (stock_ref is null or char_length(stock_ref) <= 40),
  status text not null default 'open' check (status in ('open', 'closed')),
  started_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  -- who wrote last: the buyer (it's waiting on the team) or the team
  last_by text not null default 'buyer' check (last_by in ('buyer', 'team')),
  -- the last message each side has seen, when the buyer last had the chat open, and the last message each was told about
  buyer_read bigint not null default 0,
  team_read bigint not null default 0,
  buyer_seen_at timestamptz,
  buyer_told bigint not null default 0,
  buyer_told_at timestamptz,
  team_told bigint not null default 0,
  team_told_at timestamptz,
  -- who on the team answered first
  answered_by uuid,
  answered_at timestamptz,
  -- when the buyer shared their mobile and email with the business
  shared_at timestamptz,
  closed_at timestamptz,
  closed_by text check (closed_by is null or closed_by in ('buyer', 'team', 'staff', 'idle')),
  -- the buyer deleted their account: their words and details came out
  forgotten_at timestamptz,
  constraint chats_closed check ((status = 'closed') = (closed_at is not null and closed_by is not null))
);
-- one open chat a buyer and listing
create unique index if not exists chats_open on public.chats (buyer_id, lot_id) where status = 'open';
create index if not exists chats_store on public.chats (store_id, last_at desc, id desc);
create index if not exists chats_buyer on public.chats (buyer_id, last_at desc) where buyer_id is not null;
create index if not exists chats_lot on public.chats (lot_id, started_at) where lot_id is not null;
create index if not exists chats_open_last on public.chats (last_at) where status = 'open';
create index if not exists chats_seller on public.chats (seller_id);
alter table public.chats enable row level security;
revoke all on public.chats from public, anon, authenticated;
grant select, insert, update, delete on public.chats to service_role;

create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  chat_id bigint not null references public.chats(id) on delete cascade,
  -- the buyer, someone on the team, or a note of what happened (the buyer shared their details, the chat ended)
  author text not null check (author in ('buyer', 'team', 'note')),
  user_id uuid,
  -- a team member's first name as it was then: what the buyer sees beside their answer
  name text check (name is null or char_length(name) <= 60),
  body text not null check (char_length(body) between 1 and 1000),
  kind text not null default 'text' check (kind in ('text', 'shared', 'ended')),
  at timestamptz not null default now(),
  constraint chat_messages_kind check ((author = 'note') = (kind <> 'text'))
);
create index if not exists chat_messages_chat on public.chat_messages (chat_id, id);
create index if not exists chat_messages_user on public.chat_messages (user_id) where user_id is not null;
alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from public, anon, authenticated;
grant select, insert, update, delete on public.chat_messages to service_role;

-- whoever on a business's team has its Live chat page open and has said they're answering: online while they've been
-- seen in the last 90 seconds
create table if not exists public.chat_agents (
  store_id bigint not null references public.stores(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  available boolean not null default false,
  seen_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
alter table public.chat_agents enable row level security;
revoke all on public.chat_agents from public, anon, authenticated;
grant select, insert, update, delete on public.chat_agents to service_role;

create table if not exists public.chat_blocks (
  store_id bigint not null references public.stores(id) on delete cascade,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  chat_id bigint references public.chats(id) on delete set null,
  blocked_by uuid,
  why text check (why is null or char_length(why) <= 300),
  at timestamptz not null default now(),
  primary key (store_id, buyer_id)
);
alter table public.chat_blocks enable row level security;
revoke all on public.chat_blocks from public, anon, authenticated;
grant select, insert, update, delete on public.chat_blocks to service_role;

create table if not exists public.chat_reports (
  id bigint generated always as identity primary key,
  chat_id bigint not null references public.chats(id) on delete cascade,
  by_role text not null check (by_role in ('buyer', 'team')),
  by_user uuid,
  reason text not null check (reason in ('scam', 'abuse', 'spam', 'other')),
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'dealt')),
  outcome text check (outcome is null or outcome in ('fine', 'closed')),
  dealt_by uuid,
  dealt_at timestamptz,
  dealt_note text check (dealt_note is null or char_length(dealt_note) <= 300),
  constraint chat_reports_dealt check ((status = 'dealt') = (dealt_at is not null and outcome is not null))
);
-- one report waiting from each side of a chat
create unique index if not exists chat_reports_open on public.chat_reports (chat_id, by_role) where status = 'open';
create index if not exists chat_reports_status on public.chat_reports (status, created_at);
alter table public.chat_reports enable row level security;
revoke all on public.chat_reports from public, anon, authenticated;
grant select, insert, update, delete on public.chat_reports to service_role;
drop trigger if exists zz_audit_admin on public.chat_reports;
create trigger zz_audit_admin after insert or update or delete on public.chat_reports for each row execute function public.audit_admin_write('id');

-- the inbox (migrations 78 to 80): a chat is a lead of its own kind, with the chat to open
alter table public.dealer_leads add column if not exists chat_id bigint references public.chats(id) on delete set null;
create unique index if not exists dealer_leads_chat on public.dealer_leads (chat_id) where chat_id is not null;
alter table public.dealer_leads drop constraint if exists dealer_leads_kind;
alter table public.dealer_leads add constraint dealer_leads_kind check (kind in ('general', 'viewing', 'trade_in', 'chat'));

-- what the business's team did, in its activity list: live chat on or off, and stopping a member chatting with it
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks',
  'location_ask', 'location_cancel', 'location_answer', 'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision',
  'inside', 'inside_again', 'inside_remove', 'chat_settings', 'chat_block', 'chat_unblock'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The pieces: a message as it's kept (chatClean()), whether anyone on a team is answering now, who the caller is to a
--    chat, and a chat as each side sees it
-- ---------------------------------------------------------------------------------------------------------------------
-- A message tidied as chatClean() tidies it: each line break one \n, tabs as spaces, no other control characters, at
-- most one empty line in a row, and no spaces or empty lines at either end
create or replace function public.chat_clean(p text) returns text
language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(replace(regexp_replace(coalesce(p, ''), E'\r\n?', E'\n', 'g'), E'\t', ' '),
    '[\x01-\x08\x0B-\x1F\x7F]', '', 'g'), E'\n{3,}', E'\n\n', 'g'), E' \n')
$$;

create or replace function public.chat_body_check(p_body text) returns void
language plpgsql immutable as $$
begin
  if p_body is null or p_body = '' then raise exception 'live_chat:write a message first'; end if;
  if char_length(p_body) > (chat_limits()->>'message')::int then raise exception 'live_chat:a message is up to 1,000 characters'; end if;
end $$;

create or replace function public.store_chat_online(p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from chat_agents a where a.store_id = p_store and a.available
                   and a.seen_at > now() - make_interval(secs => (chat_limits()->>'online_seconds')::int))
$$;

-- The caller to a chat: its buyer, someone on its business's team whose role has the inbox (its owner, a manager or
-- sales, while the owner has their account and theirs isn't suspended), or nobody (null)
create or replace function public.chat_role(c public.chats) returns text
language sql stable security definer set search_path = public as $$
  select case when (select auth.uid()) is null or c.id is null then null
    when c.buyer_id = (select auth.uid()) then 'buyer'
    when exists (select 1 from stores s join profiles o on o.id = s.owner_id where s.id = c.store_id and s.owner_id = (select auth.uid()) and o.deleted_at is null) then 'team'
    when exists (select 1 from store_team t join stores s on s.id = t.store_id join profiles o on o.id = s.owner_id join profiles mp on mp.id = t.user_id
                  where t.store_id = c.store_id and t.user_id = (select auth.uid()) and t.status = 'active' and 'leads' = any(dealer_rights(t.role))
                    and o.deleted_at is null and mp.deleted_at is null and not mp.suspended) then 'team' end
$$;

-- Why a member can't start a chat about a listing (null: they can): not logged in, the listing isn't live, its seller has
-- no store on show or hasn't turned live chat on, it's their own business's, the business has stopped them, or their
-- account is suspended. CHAT_WHY words each one.
create or replace function public.chat_why_not(l public.lots, s public.stores, p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when p_uid is null then 'login'
    when l.id is null or s.id is null or not store_live(s) or not s.chat_on or coalesce(l.fees->>'pay_mode', '') <> 'direct' then 'off'
    when l.status <> 'live' then 'closed'
    when s.owner_id = p_uid or exists (select 1 from store_team t where t.store_id = s.id and t.user_id = p_uid and t.status = 'active') then 'own'
    when exists (select 1 from profiles p where p.id = p_uid and (p.suspended or p.deleted_at is not null)) then 'suspended'
    when exists (select 1 from chat_blocks b where b.store_id = s.id and b.buyer_id = p_uid) then 'blocked' end
$$;

create or replace function public.chat_why_words(p_why text) returns text
language sql immutable as $$
  select case p_why
    when 'login' then 'log in to chat'
    when 'off' then 'this business isn''t taking chats right now. You can email them from the listing'
    when 'closed' then 'you can chat with a business while its listing is live'
    when 'own' then 'that''s your own business''s listing'
    when 'suspended' then 'your account is suspended, so you can''t chat. Contact us'
    when 'blocked' then 'you can''t chat with this business. You can still email them from the listing'
    else 'that can''t be done right now' end
$$;

create or replace function public.chat_message_doc(m public.chat_messages, p_role text) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', m.id, 'from', m.author, 'name', case when m.author = 'team' then m.name end, 'body', m.body, 'kind', m.kind,
    'at', m.at, 'mine', m.author = p_role)
$$;

-- A chat as one side sees it, with its messages after p_after: the business (and whether anyone's answering now), the
-- listing as it is now (as it was, if it's gone), for the team the buyer (their first name and member name, never their
-- email or mobile unless they shared them in the chat) and whether they're in the chat now, and how far each side has read
create or replace function public.chat_doc(c public.chats, p_role text, p_after bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'role', p_role, 'status', c.status, 'started_at', c.started_at, 'last_at', c.last_at, 'last_by', c.last_by,
    'closed_at', c.closed_at, 'closed_by', c.closed_by, 'shared', c.shared_at is not null,
    'store', (select jsonb_build_object('name', s.name, 'slug', s.slug, 'logo_path', s.logo_path, 'colour', s.colour,
                'online', store_chat_online(s.id), 'greeting', s.chat_greeting, 'on', s.chat_on and store_live(s))
                from stores s where s.id = c.store_id),
    'listing', coalesce((select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'price', dealer_price_of(l),
                'cover_path', l.cover_path, 'stock_ref', l.stock_ref) from lots l where l.id = c.lot_id),
                jsonb_build_object('id', null, 'title', c.title, 'status', null, 'method', null, 'price', null, 'cover_path', null, 'stock_ref', c.stock_ref)),
    'buyer', case when p_role = 'team' then (select jsonb_build_object(
                'first_name', case when c.forgotten_at is null then nullif(btrim(p.first_name), '') end,
                'member', case when c.forgotten_at is null then n.name end,
                'here', coalesce(c.buyer_seen_at > now() - make_interval(secs => (chat_limits()->>'here_seconds')::int), false),
                'blocked', coalesce(exists (select 1 from chat_blocks b where b.store_id = c.store_id and b.buyer_id = c.buyer_id), false),
                'forgotten', c.forgotten_at is not null)
              from (select 1) one left join profiles p on p.id = c.buyer_id left join member_names n on n.user_id = c.buyer_id) end,
    'answered_by', case when p_role = 'team' and c.answered_by is not null then dealer_person(c.answered_by)->>'name' end,
    'lead', case when p_role = 'team' then (select d.id from dealer_leads d where d.chat_id = c.id) end,
    'read', jsonb_build_object('buyer', c.buyer_read, 'team', c.team_read),
    'reported', exists (select 1 from chat_reports r where r.chat_id = c.id and r.by_role = p_role and r.status = 'open'),
    'messages', coalesce((select jsonb_agg(chat_message_doc(m, p_role) order by m.id) from chat_messages m
                where m.chat_id = c.id and m.id > coalesce(p_after, 0)), '[]'::jsonb),
    'last', (select coalesce(max(m.id), 0) from chat_messages m where m.chat_id = c.id))
$$;

-- A chat read by one side (the server's: chat_read() and the rest decide who): the messages after p_after; what they've
-- now seen is marked (the buyer's at most every 20 seconds while nothing's new, so a chat left open isn't a write every
-- time it's asked), and the lead in the inbox is read once the team has read the chat
create or replace function public.chat_read_core(p_chat bigint, p_role text, p_after bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c chats%rowtype; v_last bigint;
begin
  select * into c from chats where id = p_chat;
  if not found then raise exception 'live_chat:we couldn''t find that chat'; end if;
  select coalesce(max(id), 0) into v_last from chat_messages where chat_id = p_chat;
  if p_role = 'buyer' then
    if c.buyer_read < v_last or c.buyer_seen_at is null or c.buyer_seen_at < now() - interval '20 seconds' then
      update chats set buyer_read = greatest(buyer_read, v_last), buyer_seen_at = now() where id = p_chat returning * into c;
    end if;
  elsif p_role = 'team' then
    if c.team_read < v_last then
      update chats set team_read = v_last where id = p_chat returning * into c;
    end if;
    update dealer_leads set read_at = now() where chat_id = p_chat and read_at is null;
  end if;
  return chat_doc(c, p_role, p_after);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The buyer: a listing's chat (whether they can start one, and their open one), starting one, and their chats
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.chat_open(p_lot bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); l lots%rowtype; s stores%rowtype; v_chat bigint; v_why text;
begin
  select * into l from lots where id = p_lot and status not in ('draft', 'cancelled');
  if not found then raise exception 'live_chat:we couldn''t find that listing'; end if;
  select * into s from stores where owner_id = l.seller_id;
  v_why := chat_why_not(l, s, v_uid);
  if v_uid is not null then select id into v_chat from chats where buyer_id = v_uid and lot_id = p_lot and status = 'open'; end if;
  return jsonb_build_object('can', v_why is null, 'why', v_why,
    'store', case when s.id is not null and store_live(s) then jsonb_build_object('name', s.name, 'slug', s.slug, 'logo_path', s.logo_path, 'colour', s.colour,
               'online', store_chat_online(s.id), 'greeting', s.chat_greeting, 'on', s.chat_on) end,
    'chat', case when v_chat is not null then chat_read_core(v_chat, 'buyer', 0) end);
end $$;

-- Starting a chat about a live listing: one open a listing (another message about it goes into it), 10 started a day,
-- with its first message; the business's inbox gets it as a lead (kind 'chat'), without the buyer's email or mobile
create or replace function public.chat_start(p_lot bigint, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); l lots%rowtype; s stores%rowtype; v_chat bigint; v_why text; v_body text := chat_clean(p_body);
  v_lim jsonb := chat_limits(); c chats%rowtype; v_msg bigint; v_first text; v_handle text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  perform pg_advisory_xact_lock(hashtext('chat:' || v_uid::text || ':' || coalesce(p_lot, 0)::text));
  select * into l from lots where id = p_lot and status not in ('draft', 'cancelled');
  if not found then raise exception 'live_chat:we couldn''t find that listing'; end if;
  -- an open chat about it already: the message goes there
  select id into v_chat from chats where buyer_id = v_uid and lot_id = p_lot and status = 'open';
  if v_chat is not null then
    perform chat_send(v_chat, p_body, null);
    return chat_read_core(v_chat, 'buyer', 0);
  end if;
  select * into s from stores where owner_id = l.seller_id;
  v_why := chat_why_not(l, s, v_uid);
  if v_why = 'suspended' then raise exception 'account_suspended'; end if;
  if v_why is not null then raise exception 'live_chat:%', chat_why_words(v_why); end if;
  perform chat_body_check(v_body);
  if (select count(*) from chats where buyer_id = v_uid and started_at > now() - interval '1 day') >= (v_lim->>'starts_a_day')::int then
    raise exception 'live_chat:you''ve started % chats today. Try again tomorrow, or email the business from the listing', v_lim->>'starts_a_day';
  end if;
  insert into chats (store_id, seller_id, lot_id, buyer_id, title, stock_ref, last_by)
  values (s.id, s.owner_id, l.id, v_uid, left(coalesce(l.title, ''), 200), l.stock_ref, 'buyer') returning * into c;
  insert into chat_messages (chat_id, author, user_id, body) values (c.id, 'buyer', v_uid, v_body) returning id into v_msg;
  update chats set buyer_read = v_msg, buyer_seen_at = now() where id = c.id;
  select nullif(btrim(p.first_name), ''), n.name into v_first, v_handle from profiles p left join member_names n on n.user_id = p.id where p.id = v_uid;
  insert into dealer_leads (store_id, seller_id, lot_id, buyer_id, first_name, handle, message, title, stock_ref, kind, chat_id)
  values (s.id, s.owner_id, l.id, v_uid, left(v_first, 100), v_handle, left(v_body, 2000), left(coalesce(l.title, ''), 200), l.stock_ref, 'chat', c.id);
  return chat_read_core(c.id, 'buyer', 0);
end $$;

-- The member's chats, the most recent first (100 at most), each with the business, the listing, its last message and how
-- many of the team's messages they haven't seen; and how many those come to
create or replace function public.my_chats() returns jsonb
language sql stable security definer set search_path = public as $$
  with x as (
    select c.*, (select count(*) from chat_messages m where m.chat_id = c.id and m.author = 'team' and m.id > c.buyer_read) as unread
      from chats c where c.buyer_id = (select auth.uid()) order by c.last_at desc, c.id desc limit 100)
  select jsonb_build_object(
    'unread', coalesce((select sum(x.unread) from x), 0),
    'chats', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'lot', x.lot_id, 'title', coalesce(l.title, x.title),
        'cover_path', l.cover_path, 'started_at', x.started_at, 'last_at', x.last_at, 'last_by', x.last_by, 'unread', x.unread,
        'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'logo_path', s.logo_path, 'colour', s.colour),
        'last', (select jsonb_build_object('from', m.author, 'name', case when m.author = 'team' then m.name end,
                   'body', left(regexp_replace(m.body, '\s+', ' ', 'g'), 160), 'kind', m.kind, 'at', m.at)
                   from chat_messages m where m.chat_id = x.id order by m.id desc limit 1))
        order by x.last_at desc, x.id desc)
      from x join stores s on s.id = x.store_id left join lots l on l.id = x.lot_id), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Either side: reading a chat, writing in it, ending it, and reporting it to our team; the buyer sharing their mobile
--    and email with the business
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.chat_read(p_chat bigint, p_after bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c chats%rowtype; v_role text;
begin
  if (select auth.uid()) is null then raise exception 'not_signed_in'; end if;
  select * into c from chats where id = p_chat;
  v_role := chat_role(c);
  if v_role is null then raise exception 'live_chat:we couldn''t find that chat'; end if;
  return chat_read_core(p_chat, v_role, p_after);
end $$;

-- A message: up to 1,000 characters, 30 from one side in 10 minutes, 500 in a chat; the team's never saying its buyers
-- have no rights (as everything else a business writes to buyers: migrations 112 to 117), and each answer carrying the
-- first name of who on the team wrote it. The buyer's first message to it, if it's still new in the inbox, makes the
-- lead "contacted" once the team answers.
create or replace function public.chat_send(p_chat bigint, p_body text, p_after bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); c chats%rowtype; v_role text; v_body text := chat_clean(p_body); v_lim jsonb := chat_limits();
  v_msg bigint; v_name text; v_prev bigint;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into c from chats where id = p_chat for update;
  v_role := chat_role(c);
  if v_role is null then raise exception 'live_chat:we couldn''t find that chat'; end if;
  if (select suspended from profiles where id = v_uid) then raise exception 'account_suspended'; end if;
  if c.status <> 'open' then raise exception 'live_chat:this chat has ended. Start a new one from the listing'; end if;
  if v_role = 'buyer' and exists (select 1 from chat_blocks b where b.store_id = c.store_id and b.buyer_id = v_uid) then
    raise exception 'live_chat:%', chat_why_words('blocked');
  end if;
  perform chat_body_check(v_body);
  if v_role = 'team' and listing_text_excludes_rights(v_body) then raise exception 'live_chat:%', store_rights_words('your message'); end if;
  select coalesce(max(id), 0) into v_prev from chat_messages where chat_id = c.id;
  if (select count(*) from chat_messages where chat_id = c.id) >= (v_lim->>'most')::int then
    raise exception 'live_chat:this chat is full. End it, and start a new one from the listing';
  end if;
  if (select count(*) from chat_messages where chat_id = c.id and author = v_role
       and at > now() - make_interval(mins => (v_lim->>'burst_minutes')::int)) >= (v_lim->>'burst')::int then
    raise exception 'live_chat:slow down a little: wait a minute, then send it again';
  end if;
  if v_role = 'team' then select left(nullif(btrim(first_name), ''), 60) into v_name from profiles where id = v_uid; end if;
  insert into chat_messages (chat_id, author, user_id, name, body) values (c.id, v_role, v_uid, v_name, v_body) returning id into v_msg;
  if v_role = 'buyer' then
    update chats set last_at = now(), last_by = 'buyer', buyer_read = v_msg, buyer_seen_at = now() where id = c.id returning * into c;
  else
    update chats set last_at = now(), last_by = 'team', team_read = v_msg, answered_by = coalesce(answered_by, v_uid),
      answered_at = coalesce(answered_at, now()) where id = c.id returning * into c;
    update dealer_leads set status = 'contacted', contacted_at = coalesce(contacted_at, now()), status_at = now(), updated_at = now(),
      read_at = coalesce(read_at, now()) where chat_id = c.id and status = 'new';
  end if;
  return chat_doc(c, v_role, coalesce(p_after, v_prev));
end $$;

-- Ending a chat, by either side: nothing more can be written in it (the buyer can start another from the listing)
create or replace function public.chat_close(p_chat bigint, p_after bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); c chats%rowtype; v_role text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into c from chats where id = p_chat for update;
  v_role := chat_role(c);
  if v_role is null then raise exception 'live_chat:we couldn''t find that chat'; end if;
  if c.status = 'open' then
    update chats set status = 'closed', closed_at = now(), closed_by = v_role where id = c.id returning * into c;
    insert into chat_messages (chat_id, author, user_id, body, kind) values (c.id, 'note', v_uid, v_role, 'ended');
  end if;
  return chat_read_core(c.id, v_role, p_after);
end $$;

-- The buyer sharing their checked mobile and their email with the business, in the chat (once): the lead in the inbox
-- gets them too. Never shared any other way.
create or replace function public.chat_share(p_chat bigint, p_after bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); c chats%rowtype; p record; v_phone text; v_body text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into c from chats where id = p_chat for update;
  if chat_role(c) is distinct from 'buyer' then raise exception 'live_chat:we couldn''t find that chat'; end if;
  if c.status <> 'open' then raise exception 'live_chat:this chat has ended. Start a new one from the listing'; end if;
  if c.shared_at is not null then raise exception 'live_chat:you''ve shared your details in this chat already'; end if;
  select lower(coalesce(nullif(pr.email, ''), u.email)) email, pr.mobile, pr.mobile_verified into p
    from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  if coalesce(p.mobile, '') <> '' and coalesce(p.mobile_verified, false) then
    v_phone := regexp_replace(p.mobile, '^(04[0-9]{2})([0-9]{3})([0-9]{3})$', '\1 \2 \3');
  end if;
  v_body := concat_ws(E'\n', 'Mobile: ' || v_phone, 'Email: ' || p.email);
  if coalesce(v_body, '') = '' then raise exception 'live_chat:check your mobile number on your account first'; end if;
  insert into chat_messages (chat_id, author, user_id, body, kind) values (c.id, 'note', v_uid, v_body, 'shared');
  update chats set shared_at = now() where id = c.id;
  update dealer_leads set email = p.email, phone = v_phone, updated_at = now() where chat_id = c.id;
  return chat_read_core(c.id, 'buyer', p_after);
end $$;

-- Reporting a chat to our team, by either side: once until our team has looked (CHAT_REPORT_REASONS)
create or replace function public.chat_report(p_chat bigint, p_reason text, p_note text default null, p_after bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := (select auth.uid()); c chats%rowtype; v_role text; v_note text := nullif(chat_clean(p_note), '');
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into c from chats where id = p_chat;
  v_role := chat_role(c);
  if v_role is null then raise exception 'live_chat:we couldn''t find that chat'; end if;
  if p_reason is null or p_reason not in ('scam', 'abuse', 'spam', 'other') then raise exception 'live_chat:choose what''s wrong'; end if;
  if p_reason = 'other' and v_note is null then raise exception 'live_chat:say what''s wrong'; end if;
  if char_length(coalesce(v_note, '')) > (chat_limits()->>'note')::int then raise exception 'live_chat:keep it to 500 characters'; end if;
  if exists (select 1 from chat_reports where chat_id = c.id and by_role = v_role and status = 'open') then
    raise exception 'live_chat:you''ve reported this chat already. Our team will look at it';
  end if;
  insert into chat_reports (chat_id, by_role, by_user, reason, note) values (c.id, v_role, v_uid, p_reason, v_note);
  return chat_read_core(c.id, v_role, p_after);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The business's team: its chats, saying they're answering, stopping a member chatting with it, and (its owner and
--    managers) live chat on or off with its greeting
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_chat_line(c public.chats) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'status', c.status, 'title', c.title, 'lot', c.lot_id, 'started_at', c.started_at, 'last_at', c.last_at,
    'last_by', c.last_by, 'closed_by', c.closed_by,
    'buyer', jsonb_build_object('first_name', case when c.forgotten_at is null then nullif(btrim(p.first_name), '') end,
               'member', case when c.forgotten_at is null then n.name end, 'forgotten', c.forgotten_at is not null),
    'last', (select jsonb_build_object('from', m.author, 'name', case when m.author = 'team' then m.name end,
               'body', left(regexp_replace(m.body, '\s+', ' ', 'g'), 160), 'kind', m.kind, 'at', m.at)
               from chat_messages m where m.chat_id = c.id order by m.id desc limit 1),
    'unread', (select count(*) from chat_messages m where m.chat_id = c.id and m.author = 'buyer' and m.id > c.team_read),
    'here', coalesce(c.buyer_seen_at > now() - make_interval(secs => (chat_limits()->>'here_seconds')::int), false),
    'answered_by', case when c.answered_by is not null then dealer_person(c.answered_by)->>'name' end)
    from (select 1) one left join profiles p on p.id = c.buyer_id left join member_names n on n.user_id = c.buyer_id
$$;

-- The team's chats: waiting on an answer (the buyer wrote last), open, or ended; how many of each; who's answering now
-- (the caller too); live chat's settings; the members it's stopped chatting with it
create or replace function public.dealer_chats(p_show text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_store bigint := (a->>'store')::bigint; v_show text := coalesce(nullif(p_show, ''), 'open');
  v_online interval := make_interval(secs => (chat_limits()->>'online_seconds')::int);
begin
  if v_show not in ('waiting', 'open', 'closed') then raise exception 'live_chat:choose waiting, open or ended chats'; end if;
  return jsonb_build_object(
    'store', jsonb_build_object('id', v_store, 'name', a->>'name', 'slug', a->>'slug'),
    'settings', (select jsonb_build_object('on', s.chat_on, 'greeting', s.chat_greeting, 'live', store_live(s)) from stores s where s.id = v_store),
    'manage', (a->'rights') ? 'settings',
    'me', jsonb_build_object('available', coalesce((select g.available and g.seen_at > now() - v_online from chat_agents g
            where g.store_id = v_store and g.user_id = (select auth.uid())), false)),
    'online', coalesce((select jsonb_agg(dealer_person(g.user_id)->>'name' order by g.seen_at desc) from chat_agents g
            where g.store_id = v_store and g.available and g.seen_at > now() - v_online), '[]'::jsonb),
    'counts', (select jsonb_build_object('waiting', count(*) filter (where c.status = 'open' and c.last_by = 'buyer'),
            'open', count(*) filter (where c.status = 'open'), 'closed', count(*) filter (where c.status = 'closed'))
            from chats c where c.store_id = v_store),
    'chats', coalesce((select jsonb_agg(dealer_chat_line(x) order by x.last_at desc, x.id desc) from chats x where x.id in (
            select c.id from chats c where c.store_id = v_store
               and case v_show when 'waiting' then c.status = 'open' and c.last_by = 'buyer' when 'open' then c.status = 'open' else c.status = 'closed' end
             order by c.last_at desc, c.id desc limit 100)), '[]'::jsonb),
    'blocked', coalesce((select jsonb_agg(jsonb_build_object('chat', b.chat_id, 'first_name', nullif(btrim(p.first_name), ''), 'member', n.name, 'at', b.at, 'why', b.why)
            order by b.at desc) from chat_blocks b left join profiles p on p.id = b.buyer_id left join member_names n on n.user_id = b.buyer_id
            where b.store_id = v_store), '[]'::jsonb));
end $$;

-- Saying they're answering (or not): the team's Live chat page says it every 30 seconds while it's open, so someone who
-- shuts the page stops showing as online 90 seconds later
create or replace function public.dealer_chat_here(p_available boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_store bigint := (a->>'store')::bigint;
begin
  insert into chat_agents (store_id, user_id, available, seen_at) values (v_store, (select auth.uid()), coalesce(p_available, false), now())
  on conflict (store_id, user_id) do update set available = excluded.available, seen_at = excluded.seen_at;
  return jsonb_build_object('available', coalesce(p_available, false), 'online', store_chat_online(v_store),
    'waiting', (select count(*) from chats where store_id = v_store and status = 'open' and last_by = 'buyer'));
end $$;

-- Stopping a member chatting with the business (the chat ends; they can still email from a listing), or letting them again
create or replace function public.dealer_chat_block(p_chat bigint, p_block boolean, p_why text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_store bigint := (a->>'store')::bigint; c chats%rowtype; v_why text := nullif(chat_clean(p_why), '');
begin
  select * into c from chats where id = p_chat and store_id = v_store for update;
  if not found then raise exception 'live_chat:we couldn''t find that chat'; end if;
  if c.buyer_id is null then raise exception 'live_chat:that member deleted their account'; end if;
  if coalesce(p_block, false) then
    if char_length(coalesce(v_why, '')) > (chat_limits()->>'why')::int then raise exception 'live_chat:keep it to 300 characters'; end if;
    insert into chat_blocks (store_id, buyer_id, chat_id, blocked_by, why) values (v_store, c.buyer_id, c.id, (select auth.uid()), v_why)
    on conflict (store_id, buyer_id) do update set chat_id = excluded.chat_id, blocked_by = excluded.blocked_by, why = excluded.why, at = now();
    if c.status = 'open' then
      update chats set status = 'closed', closed_at = now(), closed_by = 'team' where id = c.id;
      insert into chat_messages (chat_id, author, user_id, body, kind) values (c.id, 'note', (select auth.uid()), 'team', 'ended');
    end if;
    perform store_activity_add(v_store, (select auth.uid()), 'chat_block', jsonb_build_object('title', c.title, 'chat', c.id));
  else
    delete from chat_blocks where store_id = v_store and buyer_id = c.buyer_id;
    perform store_activity_add(v_store, (select auth.uid()), 'chat_unblock', jsonb_build_object('title', c.title, 'chat', c.id));
  end if;
  return chat_read_core(c.id, 'team', 0);
end $$;

create or replace function public.dealer_chat_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('settings');
begin
  return (select jsonb_build_object('on', s.chat_on, 'greeting', s.chat_greeting, 'live', store_live(s), 'limits', chat_limits())
            from stores s where s.id = (a->>'store')::bigint);
end $$;

-- Live chat on or off, and the greeting: one line of up to 200 characters, no phone numbers, emails or websites (buyers
-- have them on the listing), and never saying its buyers have no rights
create or replace function public.dealer_chat_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v_store bigint := (a->>'store')::bigint; v_on boolean; v_greet text;
begin
  if p is null or jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'on') is distinct from 'boolean' then
    raise exception 'live_chat:that didn''t come through, so try again';
  end if;
  v_on := (p->>'on')::boolean;
  v_greet := nullif(btrim(regexp_replace(case when jsonb_typeof(p->'greeting') = 'string' then p->>'greeting' else '' end, '\s+', ' ', 'g')), '');
  if v_greet is not null and char_length(v_greet) > (chat_limits()->>'greeting')::int then raise exception 'live_chat:keep the greeting to 200 characters'; end if;
  if v_greet is not null and has_contact_details(v_greet) then
    raise exception 'live_chat:leave phone numbers, emails and websites out of the greeting: buyers have your details on the listing';
  end if;
  if v_greet is not null and listing_text_excludes_rights(v_greet) then raise exception 'live_chat:%', store_rights_words('your greeting'); end if;
  update stores set chat_on = v_on, chat_greeting = v_greet, updated_at = now() where id = v_store;
  perform store_activity_add(v_store, (select auth.uid()), 'chat_settings', jsonb_build_object('on', v_on));
  return dealer_chat_settings();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The inbox (migrations 78 to 80): a chat is a lead of its own kind, with the chat to open; the menu's number counts
--    the chats waiting on an answer
-- ---------------------------------------------------------------------------------------------------------------------
-- migration 79's, with the chat
create or replace function public.dealer_lead_line(d public.dealer_leads) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.id, 'lot', d.lot_id, 'title', d.title, 'stock_ref', d.stock_ref, 'first_name', d.first_name, 'handle', d.handle,
    'email', d.email, 'preview', left(btrim(regexp_replace(d.message, '\s+', ' ', 'g')), 160), 'status', d.status, 'read', d.read_at is not null,
    'noted', d.note is not null, 'deleted', d.deleted_at is not null, 'at', d.created_at,
    'kind', d.kind, 'viewing_at', d.viewing_at, 'viewing_state', d.viewing_state, 'trade_in', d.trade_in, 'chat', d.chat_id)
$$;

-- migration 79's dealer_inbox (migration 80's dealer_inbox_core), with chats
create or replace function public.dealer_inbox_core(p_status text default null, p_kind text default null, p_q text default null, p_before bigint default null,
  p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := lower(left(nullif(btrim(coalesce(p_q, '')), ''), 100)); v_rows jsonb; v_n int;
begin
  if p_status is not null and p_status not in ('new', 'contacted', 'sold', 'lost') then raise exception 'lead_status'; end if;
  if p_kind is not null and p_kind not in ('general', 'viewing', 'trade_in', 'chat') then raise exception 'inbox_kind'; end if;
  select id into v_store from stores where owner_id = v_uid;
  select coalesce(jsonb_agg(dealer_lead_line(f.d) order by (f.d).id desc), '[]'::jsonb), count(*) into v_rows, v_n
    from (select d from dealer_leads d
           where d.store_id = v_store and (p_status is null or d.status = p_status) and (p_kind is null or d.kind = p_kind)
             and (p_before is null or d.id < p_before)
             and (v_q is null or (v_q ~ '^[0-9]{1,15}$' and d.lot_id = v_q::bigint)
                  or position(v_q in lower(concat_ws(' ', d.first_name, d.handle, d.email, d.title, d.stock_ref, d.message,
                                                     d.trade_in->>'make', d.trade_in->>'model', d.trade_in->>'rego'))) > 0)
           order by d.id desc limit v_lim + 1) f;
  if v_n > v_lim then v_rows := v_rows - v_lim; end if;
  return jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'new', count(*) filter (where status = 'new'),
                 'contacted', count(*) filter (where status = 'contacted'), 'sold', count(*) filter (where status = 'sold'),
                 'lost', count(*) filter (where status = 'lost'))
                 from dealer_leads where store_id = v_store and (p_kind is null or kind = p_kind)),
    'kinds', (select jsonb_build_object('general', count(*) filter (where kind = 'general'), 'viewing', count(*) filter (where kind = 'viewing'),
                 'trade_in', count(*) filter (where kind = 'trade_in'), 'chat', count(*) filter (where kind = 'chat'))
                 from dealer_leads where store_id = v_store),
    'questions', (select count(*) from lot_questions q join lots l on l.id = q.lot_id where l.seller_id = v_uid and q.status = 'open'),
    'leads', v_rows, 'more', v_n > v_lim);
end $$;

-- migration 78's dealer_inbox_counts (migration 80's _core), with the chats waiting on an answer
create or replace function public.dealer_inbox_counts_core() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint;
begin
  select id into v_store from stores where owner_id = v_uid;
  return jsonb_build_object(
    'new', (select count(*) from dealer_leads where store_id = v_store and status = 'new'),
    'questions', (select count(*) from lot_questions q join lots l on l.id = q.lot_id where l.seller_id = v_uid and q.status = 'open'),
    'chats', (select count(*) from chats where store_id = v_store and status = 'open' and last_by = 'buyer'));
end $$;

-- migration 79's dealer_leads_csv (migration 80's _core), a chat said as one
create or replace function public.dealer_leads_csv_core() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint;
begin
  select id into v_store from stores where owner_id = v_uid;
  return jsonb_build_object(
    'name', 'tyrebiter-leads-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Received', 'About', 'Listing', 'Stock number', 'Title', 'Name', 'Member name', 'Email', 'Mobile', 'Message',
                              'Viewing asked for', 'Trade-in', 'Status', 'Note'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        to_char(d.created_at at time zone 'Australia/Brisbane', 'YYYY-MM-DD HH24:MI'),
        case d.kind when 'viewing' then 'Viewing' when 'trade_in' then 'Trade-in' when 'chat' then 'Live chat' else 'Email' end,
        coalesce(d.lot_id::text, ''), coalesce(d.stock_ref, ''), d.title,
        case when d.deleted_at is not null then 'Deleted member' else coalesce(d.first_name, '') end, coalesce(d.handle, ''), coalesce(d.email, ''),
        coalesce(d.phone, ''), d.message,
        case when d.viewing_at is not null then to_char(d.viewing_at at time zone state_tz(d.viewing_state), 'YYYY-MM-DD HH24:MI') || ' '
          || state_zone_name(d.viewing_state) || ' time' else '' end,
        case when d.trade_in is not null then replace(enquiry_trade_lines(d.trade_in), E'\n', ', ') else '' end,
        case d.status when 'new' then 'New' when 'contacted' then 'Contacted' when 'sold' then 'Sold' else 'No sale' end, coalesce(d.note, ''))
        order by d.id desc) from dealer_leads d where d.store_id = v_store), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The dealer dashboard (migrations 76 and 77): chats are leads, counted by when they started, for a period, each day
--    and each listing, and in its spreadsheet
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_totals(p_seller uuid, p_slug text, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select id from lots where seller_id = p_seller and fees->>'pay_mode' = 'direct' and published_at is not null),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b),
  sold as (select s.price from market_sales((select a from span), (select b from span)) s where s.seller_id = p_seller)
  select jsonb_build_object(
    'views', (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id in (select id from mine) and d.day between p_from and p_to),
    'watchers', (select count(*) from watchlist w, span where w.lot_id in (select id from mine) and w.created_at >= span.a and w.created_at < span.b),
    'emails', (select count(*) from lot_enquiries e, span where e.lot_id in (select id from mine) and e.created_at >= span.a and e.created_at < span.b),
    'chats', (select count(*) from chats c, span where c.lot_id in (select id from mine) and c.started_at >= span.a and c.started_at < span.b),
    'calls', (select count(*) from lot_calls c where c.lot_id in (select id from mine) and c.day between p_from and p_to),
    'questions', (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'bidders', (select count(distinct (b.lot_id, b.bidder_id)) from bids b, span where b.lot_id in (select id from mine) and b.created_at >= span.a and b.created_at < span.b),
    'offers', (select count(*) from offers o, span where o.lot_id in (select id from mine) and o.created_at >= span.a and o.created_at < span.b),
    'listed', (select count(*) from lots l, span where l.seller_id = p_seller and l.fees->>'pay_mode' = 'direct' and l.published_at >= span.a and l.published_at < span.b),
    'sold', (select count(*) from sold),
    'sold_value', (select coalesce(sum(price), 0) from sold),
    -- the store's own page, from the visits kept (90 days)
    'store_views', case when p_from >= (now() at time zone 'Australia/Brisbane')::date - 89 then
      (select count(*) from web_events e, span where e.kind = 'view' and e.path = '/stores/' || p_slug and e.at >= span.a and e.at < span.b) end)
$$;

create or replace function public.dealer_daily(p_seller uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with mine as (select id from lots where seller_id = p_seller and fees->>'pay_mode' = 'direct' and published_at is not null),
  span as (select p_from::timestamp at time zone 'Australia/Brisbane' a, (p_to + 1)::timestamp at time zone 'Australia/Brisbane' b),
  days as (select generate_series(p_from, p_to, interval '1 day')::date d),
  v as (select day, sum(views) n from lot_daily where lot_id in (select id from mine) and day between p_from and p_to group by day),
  w as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from watchlist, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  e as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from lot_enquiries, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  ch as (select (started_at at time zone 'Australia/Brisbane')::date as day, count(*) n from chats, span
         where lot_id in (select id from mine) and started_at >= span.a and started_at < span.b group by 1),
  c as (select day, count(*) n from lot_calls where lot_id in (select id from mine) and day between p_from and p_to group by day),
  q as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from lot_questions, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  b as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(distinct (lot_id, bidder_id)) n from bids, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1),
  o as (select (created_at at time zone 'Australia/Brisbane')::date as day, count(*) n from offers, span
         where lot_id in (select id from mine) and created_at >= span.a and created_at < span.b group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', days.d, 'views', coalesce(v.n, 0), 'watchers', coalesce(w.n, 0),
      'emails', coalesce(e.n, 0), 'chats', coalesce(ch.n, 0), 'calls', coalesce(c.n, 0), 'questions', coalesce(q.n, 0), 'bidders', coalesce(b.n, 0),
      'offers', coalesce(o.n, 0)) order by days.d), '[]'::jsonb)
    from days left join v on v.day = days.d left join w on w.day = days.d left join e on e.day = days.d left join ch on ch.day = days.d
         left join c on c.day = days.d left join q on q.day = days.d left join b on b.day = days.d left join o on o.day = days.d
$$;

-- migration 77's, with each listing's chats
create or replace function public.dealer_stock(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_to date := (now() at time zone 'Australia/Brisbane')::date; v_from date; v_bench date;
  v_a timestamptz; v_b timestamptz; v_platform boolean := platform_mode();
begin
  if p_days is null or p_days not in (7, 14, 30, 90) then raise exception 'dealer_days'; end if;
  v_from := v_to - (p_days - 1);
  v_a := v_from::timestamp at time zone 'Australia/Brisbane';
  v_b := (v_to + 1)::timestamp at time zone 'Australia/Brisbane';
  select max(day) into v_bench from market_benchmarks;
  return coalesce((select jsonb_agg(r.doc order by r.is_open desc, r.since_at desc, r.id desc) from (
    select l.id, l.status in ('draft', 'scheduled', 'live', 'referred', 'offers') is_open, coalesce(l.published_at, l.created_at) since_at,
      jsonb_build_object(
        'id', l.id, 'stock_ref', l.stock_ref, 'title', l.title, 'category', l.category, 'make', l.make, 'model', l.model, 'year', l.year,
        'status', l.status, 'method', l.method, 'package', l.package, 'covered', l.dealer_tier is not null, 'tier', l.dealer_tier,
        'price', dealer_price_of(l), 'was_price', l.was_price, 'bid_count', l.bid_count, 'cover_path', l.cover_path,
        'published_at', l.published_at, 'ends_at', l.ends_at,
        'age', case when l.published_at is not null then v_to - (l.published_at at time zone 'Australia/Brisbane')::date end,
        'aged', case when l.status = 'live' and l.published_at is not null then
            case when v_to - (l.published_at at time zone 'Australia/Brisbane')::date >= 60 then 'aged'
                 when v_to - (l.published_at at time zone 'Australia/Brisbane')::date >= 45 then 'soon' end end,
        'views', (select coalesce(sum(d.views), 0) from lot_daily d where d.lot_id = l.id and d.day between v_from and v_to),
        'views_total', l.views,
        'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
        'emails', (select count(*) from lot_enquiries e where e.lot_id = l.id and e.created_at >= v_a and e.created_at < v_b),
        'chats', (select count(*) from chats ch where ch.lot_id = l.id and ch.started_at >= v_a and ch.started_at < v_b),
        'calls', (select count(*) from lot_calls c where c.lot_id = l.id and c.day between v_from and v_to),
        'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.created_at >= v_a and q.created_at < v_b),
        'bidders', (select count(distinct b.bidder_id) from bids b where b.lot_id = l.id and b.created_at >= v_a and b.created_at < v_b),
        'offers', (select count(*) from offers o where o.lot_id = l.id and o.created_at >= v_a and o.created_at < v_b),
        'photos', lot_media_count(l.id), 'words', dealer_words(l.take),
        'ended', case when l.status = 'cancelled' then seller_lot_ended(l.id) end,
        'rating', dealer_rating(l, v_bench)) doc
      from lots l
     where l.seller_id = v_uid and (l.fees->>'pay_mode' = 'direct' or (l.fees is null and v_platform))
       and not (l.status = 'cancelled' and (l.relisted_from is not null or l.starts_at is null))
       and (l.status in ('draft', 'scheduled', 'live', 'referred', 'offers')
            or coalesce(l.withdrawn_at, l.ends_at, l.updated_at) >= now() - interval '90 days')
     order by 2 desc, 3 desc, 1 desc limit 1000) r), '[]'::jsonb);
end $$;

create or replace function public.dealer_stock_csv(p_days int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rows jsonb := dealer_stock(p_days);
begin
  return jsonb_build_object(
    'name', 'tyrebiter-stock-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Listing', 'Stock number', 'Title', 'Status', 'How it''s sold', 'Price', 'Days listed', 'Views (last ' || p_days || ' days)',
      'Views (all time)', 'Watchers', 'Emails', 'Chats', 'Calls', 'Questions', 'Bidders', 'Offers', 'Photos and videos', 'Words in the description',
      'Covered by your dealer package', 'Against similar listings'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        r->>'id', coalesce(r->>'stock_ref', ''), r->>'title',
        case r->>'status' when 'draft' then 'Draft' when 'scheduled' then 'Scheduled' when 'live' then 'Live'
          when 'referred' then 'Waiting on your decision' when 'offers' then 'Taking offers' when 'sold' then 'Sold'
          when 'passed' then 'Didn''t sell'
          else case r->>'ended' when 'sold' then 'Sold' when 'package' then 'Came down with your dealer package'
                                when 'staff' then 'Taken down by Tyrebiter' when 'taken' then 'Taken down' else 'Ended' end end,
        case when r->>'method' = 'classified' then 'Asking price' else 'Auction' end,
        trim_scale((r->>'price')::numeric)::text, r->>'age', r->>'views', r->>'views_total', r->>'watchers', r->>'emails', r->>'chats', r->>'calls',
        r->>'questions', r->>'bidders', r->>'offers', r->>'photos', r->>'words',
        case when (r->>'covered')::boolean then 'Yes' else 'No' end,
        case r->'rating'->>'is' when 'above' then 'More views than similar listings' when 'about' then 'About the same views as similar listings'
          when 'below' then 'Fewer views than similar listings'
          else case r->'rating'->>'why' when 'new' then 'Too new to compare' when 'few' then 'Not enough similar listings to compare' end end)
        order by e.ord) from jsonb_array_elements(v_rows) with ordinality e(r, ord)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. A listing's seller (migration 107's lot_seller_card()): while the listing's live and its business has live chat on,
--    its chat: the greeting, and whether anyone on the team is answering now
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_seller_card(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when l.id is null or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null
              or l.status not in ('live', 'referred', 'offers', 'sold', 'passed') then null
    else jsonb_build_object('name', n.name, 'since', p.created_at, 'id_verified', p.id_status = 'verified', 'business', l.seller_type = 'business',
      'summary', feedback_summary(l.seller_id),
      'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'logo_path', s.logo_path, 'colour', s.colour, 'licence', s.licence,
                    'forms', case when l.status = 'live' and l.method = 'classified' and ((s.viewings and s.hours is not null) or s.trade_ins) then
                      jsonb_build_object('viewing', s.viewings and s.hours is not null, 'note', case when s.viewings then s.viewing_note end,
                        'trade_in', s.trade_ins, 'state', coalesce(s.state, l.state),
                        'days', case when s.viewings and s.hours is not null then store_viewing_days(s.hours, coalesce(s.state, l.state)) else '[]'::jsonb end)
                    end,
                    'chat', case when l.status = 'live' and s.chat_on then jsonb_build_object('greeting', s.chat_greeting, 'online', store_chat_online(s.id)) end,
                    'branded', b.branded, 'standard_text', s.standard_text)
                  || case when b.branded then jsonb_build_object('tagline', s.tagline, 'about', store_about_short(s.about),
                       'banner_path', nullif(s.banner_path, ''), 'website', s.website, 'suburb', s.suburb, 'state', s.state, 'hours', s.hours,
                       'promos', coalesce(s.promos, '[]'::jsonb),
                       'services', coalesce(s.services, '[]'::jsonb),
                       'listings', (select count(*) from lots o where o.seller_id = s.owner_id and o.status = 'live' and o.fees->>'pay_mode' = 'direct'))
                     else '{}'::jsonb end
                  from stores s cross join lateral (select store_branded(s.id) as branded) b
                  where s.owner_id = l.seller_id and store_live(s))) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Whoever's away hears about a message a minute after it's sent (the API's clock, every minute): the team about a
--     buyer's message nobody on it has read, the buyer about an answer while they're not in the chat; each at most once
--     every 10 minutes a chat, by the bell, a push and an email (they choose which: alert kind 'chat'). A chat nobody's
--     written in for 30 days ends by itself.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.notice_priority(p_kind text) returns int language sql immutable as $$
  select case when p_kind in ('account','won','outbid','seller','chat') then 1 when p_kind = 'ending' then 5 else 9 end;
$$;

create or replace function public.chat_notices(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_lim jsonb := chat_limits(); v_after interval := make_interval(secs => (v_lim->>'tell_after_seconds')::int);
  v_every interval := make_interval(mins => (v_lim->>'tell_every_minutes')::int); c record; v_team uuid[];
  n_team int := 0; n_buyer int := 0; n_idle int := 0;
begin
  for c in
    select ch.id, ch.store_id, ch.title, m.id as mid, m.body as mbody, nullif(btrim(p.first_name), '') as first_name, s.owner_id
      from chats ch join stores s on s.id = ch.store_id
      cross join lateral (select m.id, m.body, m.at from chat_messages m where m.chat_id = ch.id and m.author = 'buyer' order by m.id desc limit 1) m
      left join profiles p on p.id = ch.buyer_id
     where ch.status = 'open' and m.id > ch.team_read and m.id > ch.team_told and m.at <= p_now - v_after
       and (ch.team_told_at is null or ch.team_told_at <= p_now - v_every)
     order by ch.id limit 500
  loop
    select array_agg(x.u) into v_team from (
      select c.owner_id as u from profiles o where o.id = c.owner_id and o.deleted_at is null and not o.suspended
      union
      select t.user_id from store_team t join profiles mp on mp.id = t.user_id
       where t.store_id = c.store_id and t.status = 'active' and 'leads' = any(dealer_rights(t.role)) and mp.deleted_at is null and not mp.suspended) x;
    if v_team is not null then
      perform queue_notice_many(v_team, 'chat', 'Waiting in live chat: ' || left(c.title, 120),
        coalesce(c.first_name, 'A buyer') || ' wrote: "' || left(btrim(regexp_replace(c.mbody, '\s+', ' ', 'g')), 200) || '"',
        '/dealer/chat?c=' || c.id, 'chat-team:' || c.id || ':' || c.mid, p_now + interval '1 day');
    end if;
    update chats set team_told = c.mid, team_told_at = p_now where id = c.id;
    n_team := n_team + 1;
  end loop;

  for c in
    select ch.id, ch.buyer_id, ch.title, m.id as mid, m.body as mbody, m.name as mname, s.name as sname, s.owner_id
      from chats ch join stores s on s.id = ch.store_id
      cross join lateral (select m.id, m.body, m.name, m.at from chat_messages m where m.chat_id = ch.id and m.author = 'team' order by m.id desc limit 1) m
     where ch.status = 'open' and ch.buyer_id is not null and m.id > ch.buyer_read and m.id > ch.buyer_told and m.at <= p_now - v_after
       and (ch.buyer_seen_at is null or ch.buyer_seen_at <= p_now - v_after)
       and (ch.buyer_told_at is null or ch.buyer_told_at <= p_now - v_every)
     order by ch.id limit 500
  loop
    -- what the business wrote is sent for it: the email (never the push) names it, as its automatic reply does (migration 104)
    perform queue_notice(c.buyer_id, 'chat', c.sname || ' replied about the ' || left(c.title, 120),
      coalesce(c.mname || ' at ' || c.sname, c.sname) || ': "' || left(btrim(regexp_replace(c.mbody, '\s+', ' ', 'g')), 300) || '"',
      '/account/chats/' || c.id, 'chat-buyer:' || c.id || ':' || c.mid,
      jsonb_build_object('email_extra', store_sender_line(c.owner_id, c.sname)), p_now + interval '1 day');
    update chats set buyer_told = c.mid, buyer_told_at = p_now where id = c.id;
    n_buyer := n_buyer + 1;
  end loop;

  with idle as (
    update chats set status = 'closed', closed_at = p_now, closed_by = 'idle'
     where status = 'open' and last_at < p_now - make_interval(days => (v_lim->>'idle_days')::int) returning id)
  insert into chat_messages (chat_id, author, body, kind) select id, 'note', 'idle', 'ended' from idle;
  get diagnostics n_idle = row_count;
  return jsonb_build_object('team', n_team, 'buyers', n_buyer, 'ended', n_idle);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Our team: a chat either side reported waits in the queue the next business day (its reports one item), for trust
--     & safety; they read a chat only once it's reported (and 90 days after they dealt with it), and say it looks fine or
--     end it, saying why
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "make": 2, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1}'::jsonb
$$;

-- someone on our team can say they're on one ("I'm on it": migration 97's claims)
alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'make', 'campaign', 'adcomplaint', 'invoicing', 'cashout'));

create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"]}'::jsonb
$$;

create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"],
    "reports": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "balances": ["finance"], "money": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "health": ["tech"], "site-status": ["tech"],
    "security": [], "staff": []}'::jsonb
$$;

-- migration 121's queue_items(), with the chats reported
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
  -- what the automatic checks flagged, or couldn't check (migration 98): the same target as a listing report; the member
  -- it's about is the seller, for a listing
  select 'check', c.id::text, c.checked_at, null,
         case when l.status = 'live' and l.ends_at > c.checked_at
              then least(business_days_from(c.checked_at, (d.j->>'check')::int), l.ends_at)
              else business_days_from(c.checked_at, (d.j->>'check')::int) end,
         case when c.kind = 'listing' then l.seller_id end,
         jsonb_build_object('what', c.kind, 'lot', c.lot_id, 'title', l.title, 'reasons', to_jsonb(c.reasons), 'note', c.note,
                            'photos', coalesce(cardinality(c.flagged_photos), 0), 'question', left(q.question, 200),
                            'qid', case when c.kind = 'question' then c.item end, 'failed', c.status = 'failed',
                            'live', l.status = 'live', 'ends_at', l.ends_at)
    from d, screen_checks c join lots l on l.id = c.lot_id
         left join lot_questions q on c.kind = 'question' and q.id::text = c.item
   where c.current and (c.status = 'done' and c.verdict = 'flag' or c.status = 'failed') and c.cleared_at is null
     and case when c.kind = 'listing' then l.status in ('live', 'scheduled') else q.id is not null and q.status <> 'hidden' end
  union all
  -- patterns (migration 99): the same target as a listing report, or before the soonest live auction it's about closes;
  -- whose it is, and who the other member is
  select 'pattern', p.id::text, p.opened_at, null,
         case when (p.facts->>'ends_at')::timestamptz > p.opened_at
              then least(business_days_from(p.opened_at, (d.j->>'pattern')::int), (p.facts->>'ends_at')::timestamptz)
              else business_days_from(p.opened_at, (d.j->>'pattern')::int) end,
         p.user_id,
         jsonb_build_object('pattern', p.kind, 'facts', p.facts, 'member', p.user_id,
           'other', case when p.other_id is null then null else jsonb_build_object('id', p.other_id,
             'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''), 'member', (select n.name from member_names n where n.user_id = p.other_id)) end,
           'reopened', p.cleared_at is not null)
    from d, member_patterns p join profiles u on u.id = p.user_id left join profiles o on o.id = p.other_id
   where p.status = 'open' and u.deleted_at is null and not coalesce(u.suspended, false)
  union all
  -- a chat reported by its buyer or by the business's team (migration 137): the next business day; the member it's about
  -- is the other side (a buyer reported by the team, else the business's owner), with what each said
  select 'chat', x.chat_id::text, x.came, null, business_days_from(x.came, (d.j->>'chat')::int),
         case when x.by_team then ch.buyer_id else ch.seller_id end,
         jsonb_build_object('chat', ch.id, 'store', s.name, 'slug', s.slug, 'title', ch.title, 'lot', ch.lot_id, 'reports', x.n,
           'reasons', x.reasons, 'by', x.roles, 'note', x.note, 'status', ch.status)
    from d cross join (
      select r.chat_id, min(r.created_at) as came, count(*)::int as n, bool_or(r.by_role = 'team') as by_team,
             jsonb_agg(distinct r.reason) as reasons, jsonb_agg(distinct r.by_role) as roles,
             (select left(r2.note, 300) from chat_reports r2 where r2.chat_id = r.chat_id and r2.status = 'open' and r2.note is not null
               order by r2.created_at desc limit 1) as note
        from chat_reports r where r.status = 'open' group by r.chat_id) x
    join chats ch on ch.id = x.chat_id join stores s on s.id = ch.store_id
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
  -- authorised makes (migration 111): a make a business asked us to show, checked on the maker's own dealer list within two
  -- business days, and each one shown, checked again a year after it was last checked
  select 'make', m.id::text, case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, null,
         business_days_from(case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, (d.j->>'make')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'make', m.make, 'category', m.category,
           'kind', dealer_make_kind(m.category), 'link', m.link, 'again', m.status = 'approved', 'checked_at', m.checked_at)
    from d, store_makes m join stores s on s.id = m.store_id join profiles u on u.id = s.owner_id
   where (m.status = 'asked' or (m.status = 'approved' and m.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
  union all
  -- ad campaigns (migration 119): one with no banner running two days before it starts, due by its start; one bought by
  -- the thousand views that's fallen behind, whose advertiser we talk to the next business day, before it ends (as Trade
  -- Me does); and one that finished short of its views in the last month, whose report told them we'd be in touch
  select 'campaign', c.id::text, w.came, null,
         case w.why when 'banners' then ad_campaign_from(c.starts_on)
                    when 'behind' then least(business_days_from(w.came, (d.j->>'campaign')::int), ad_campaign_from(c.ends_on))
                    else business_days_from(w.came, (d.j->>'campaign')::int) end,
         null::uuid,
         jsonb_build_object('why', w.why, 'ref', ad_campaign_ref(c.id), 'name', c.name, 'advertiser', c.advertiser, 'spot', c.spot,
           'buy', c.buy, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'started', c.starts_on <= n.today, 'views', c.views, 'shown', n.shown,
           'expected', case when w.why = 'behind' then n.expected end)
    from d cross join ad_campaigns c
    cross join lateral (
      select coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0)::bigint as shown,
             exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) as banner,
             (now() at time zone 'Australia/Brisbane')::date as today,
             case when c.views is null then null
                  else floor(c.views * least(1, greatest(0, extract(epoch from now() - ad_campaign_from(c.starts_on))
                         / extract(epoch from ad_campaign_from(c.ends_on + 1) - ad_campaign_from(c.starts_on)))))::bigint end as expected) n
    cross join lateral (
      select y.why, case y.why when 'banners' then greatest(c.created_at, ad_campaign_from(c.starts_on) - interval '2 days')
                               when 'behind' then c.behind_since
                               else ad_campaign_from(c.ends_on + 1) end as came
        from (select case when c.status = 'booked' and not n.banner and c.ends_on >= n.today and c.starts_on <= n.today + 2 then 'banners'
                          when c.status = 'booked' and n.banner and c.behind_since is not null and c.behind_noted_at is null
                               and c.ends_on >= n.today then 'behind'
                          when c.status = 'booked' and c.buy = 'views' and c.ends_on < n.today and c.ends_on >= n.today - 30
                               and n.shown < c.views and c.short_noted_at is null then 'short' end as why) y) w
   where w.why is not null and c.status = 'booked'
  union all
  -- an ad someone reported (migration 121), in the apps or on the website: our team looks the next business day (Apple's
  -- App Review Guideline 2.5.18 asks that people can report one). The reports about one ad are one item: how many, each
  -- reason with how many said it, and the latest note
  select 'adcomplaint', x.banner_id::text, x.came, null, business_days_from(x.came, (d.j->>'adcomplaint')::int), null::uuid,
         jsonb_build_object('banner', x.banner_id, 'name', p.name, 'advertiser', p.advertiser, 'alt', b.alt, 'kind', b.kind,
           'spots', to_jsonb(b.spots), 'active', b.active, 'reports', x.n, 'reasons', x.reasons, 'note', x.note)
    from d cross join (
      select r.banner_id, min(r.came) as came, sum(r.n)::int as n, jsonb_object_agg(r.reason, r.n) as reasons,
             (select left(c.note, 300) from ad_complaints c
               where c.banner_id = r.banner_id and c.status = 'open' and c.note is not null order by c.created_at desc limit 1) as note
        from (select c.banner_id, c.reason, min(c.created_at) as came, count(*)::int as n
                from ad_complaints c where c.status = 'open' group by c.banner_id, c.reason) r
       group by r.banner_id) x
    join ad_banners b on b.id = x.banner_id
    left join ad_banner_private p on p.banner_id = b.id
  union all
  -- monthly invoicing asked for (migration 82): checked usually within a business day
  select 'invoicing', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'invoicing')::int), a.user_id,
         jsonb_build_object('company', pr.company_name, 'abn', pr.abn, 'pay_by', a.pay_by)
    from d, billing_accounts a join profiles pr on pr.id = a.user_id
   where a.status = 'asked' and a.asked_at is not null
  union all
  -- cash-outs (migration 50): usually paid the next business day; with what to look at first (migration 99)
  select 'cashout', w.id::text, w.requested_at, null, business_days_from(w.requested_at, (d.j->>'cashout')::int), w.user_id,
         jsonb_build_object('payout', w.payout, 'amount', w.amount, 'held', w.held_at is not null, 'held_reason', w.held_reason,
           'risks', cashout_risks(w.id))
    from d, balance_withdrawals w
   where w.status = 'requested'
  union all
  -- a member at high risk (migration 100) with no pattern of theirs in the queue already: the next business day from when
  -- it went high, or from when it went up again after someone said it looked fine
  select 'risk', r.user_id::text, case when r.seen_at is null then r.high_since else r.rose_at end, null,
         business_days_from(case when r.seen_at is null then r.high_since else r.rose_at end, (d.j->>'risk')::int), r.user_id,
         jsonb_build_object('score', r.score, 'level', r.level, 'reasons', r.reasons, 'again', r.seen_at is not null)
    from d, member_risks r join profiles u on u.id = r.user_id
   where r.level = 'high' and (r.seen_at is null or r.score > r.seen_score)
     and u.deleted_at is null and not coalesce(u.suspended, false)
     and not exists (select 1 from member_patterns mp where mp.user_id = r.user_id and mp.status = 'open')
$$;

create or replace function public.admin_chat(p_chat bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c chats%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into c from chats where id = p_chat;
  if not found or not exists (select 1 from chat_reports r where r.chat_id = c.id and (r.status = 'open' or r.dealt_at > now() - interval '90 days')) then
    raise exception 'live_chat:our team reads a chat only when someone''s reported it';
  end if;
  return jsonb_build_object('id', c.id, 'status', c.status, 'started_at', c.started_at, 'last_at', c.last_at, 'closed_at', c.closed_at,
    'closed_by', c.closed_by, 'title', c.title, 'lot', c.lot_id, 'shared', c.shared_at is not null, 'forgotten', c.forgotten_at is not null,
    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'owner', s.owner_id) from stores s where s.id = c.store_id),
    'buyer', case when c.buyer_id is not null then dealer_person(c.buyer_id) - 'email' end,
    'blocked', coalesce(exists (select 1 from chat_blocks b where b.store_id = c.store_id and b.buyer_id = c.buyer_id), false),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'from', m.author,
        'name', case when m.author = 'team' then coalesce(dealer_person(m.user_id)->>'name', m.name) end,
        'body', m.body, 'kind', m.kind, 'at', m.at) order by m.id) from chat_messages m where m.chat_id = c.id), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'by', r.by_role, 'reason', r.reason, 'note', r.note, 'at', r.created_at,
        'status', r.status, 'outcome', r.outcome, 'dealt_at', r.dealt_at, 'dealt_note', r.dealt_note,
        'dealt_by', case when r.dealt_by is not null then dealer_person(r.dealt_by)->>'name' end) order by r.id)
        from chat_reports r where r.chat_id = c.id), '[]'::jsonb));
end $$;

-- "Looks fine" or "End the chat", saying what was checked or why (5 to 300 characters): every report waiting on it closes
create or replace function public.admin_chat_close(p_chat bigint, p_do text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c chats%rowtype; v_note text := btrim(coalesce(p_note, '')); n int;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if p_do is null or p_do not in ('fine', 'close') then raise exception 'live_chat:choose looks fine or end the chat'; end if;
  if char_length(v_note) < 5 or char_length(v_note) > 300 then raise exception 'reason_needed'; end if;
  select * into c from chats where id = p_chat for update;
  if not found then raise exception 'live_chat:we couldn''t find that chat'; end if;
  update chat_reports set status = 'dealt', outcome = case when p_do = 'close' then 'closed' else 'fine' end, dealt_by = (select auth.uid()),
    dealt_at = now(), dealt_note = v_note where chat_id = c.id and status = 'open';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'live_chat:nothing''s waiting on that chat'; end if;
  if p_do = 'close' and c.status = 'open' then
    update chats set status = 'closed', closed_at = now(), closed_by = 'staff' where id = c.id;
    insert into chat_messages (chat_id, author, user_id, body, kind) values (c.id, 'note', (select auth.uid()), 'staff', 'ended');
  end if;
  return admin_chat(c.id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 12. What each role on a business's team includes, in words (migration 108's dealer_role_can(), with live chat)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_role_can(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then 'everything, with the store page, the package and paying for it'
    when 'manager' then 'everything on the dealer dashboard: the inbox, live chat, watchlist offers, stock uploads, top picks, 360° spins, the enquiry forms and the team'
    when 'sales' then 'the dashboard and reports, the inbox and live chat (the emails, chats and questions buyers send), watchlist offers and 360° spins'
    when 'stock' then 'the dashboard and reports, stock uploads, top picks and 360° spins'
    else '' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 13. Forgetting: a buyer who deletes their account has their words and details taken out of every chat (each ends; the
--     team's own words stay with the business, as its inbox keeps a deleted buyer's lead); a business's owner who deletes
--     theirs takes its chats with it. Chats go 12 months after their last message, unless a report on one is still waiting.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.chats_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from chat_messages m using chats c where c.id = m.chat_id and c.buyer_id = new.id and (m.author = 'buyer' or m.kind = 'shared');
  update chats set status = 'closed', closed_at = coalesce(closed_at, now()), closed_by = coalesce(closed_by, 'buyer'), forgotten_at = now(),
    buyer_id = null where buyer_id = new.id;
  delete from chat_blocks where buyer_id = new.id;
  delete from chats where seller_id = new.id;
  delete from chat_agents where user_id = new.id;
  return new;
end $$;
drop trigger if exists zz_profile_chats_forget on public.profiles;
create trigger zz_profile_chats_forget after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.chats_forget();

create or replace function public.chats_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from chats c where c.last_at < now() - make_interval(days => (chat_limits()->>'keep_days')::int)
     and not exists (select 1 from chat_reports r where r.chat_id = c.id and r.status = 'open');
  get diagnostics n = row_count;
  delete from chat_agents where seen_at < now() - interval '30 days';
  return jsonb_build_object('removed', n);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 14. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- the server's own
  foreach f in array array['public.store_chat_online(bigint)', 'public.chat_role(public.chats)', 'public.chat_why_not(public.lots, public.stores, uuid)',
    'public.chat_doc(public.chats, text, bigint)', 'public.chat_read_core(bigint, text, bigint)', 'public.dealer_chat_line(public.chats)',
    'public.chat_notices(timestamptz)', 'public.chats_forget()', 'public.chats_prune()', 'public.queue_items()',
    'public.dealer_inbox_core(text, text, text, bigint, int)', 'public.dealer_inbox_counts_core()', 'public.dealer_leads_csv_core()',
    'public.dealer_lead_line(public.dealer_leads)', 'public.dealer_totals(uuid, text, date, date)', 'public.dealer_daily(uuid, date, date)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- members', checked inside (who they are to the chat, their role on the business's team, our team)
  foreach f in array array['public.chat_open(bigint)', 'public.chat_start(bigint, text)', 'public.my_chats()', 'public.chat_read(bigint, bigint)',
    'public.chat_send(bigint, text, bigint)', 'public.chat_close(bigint, bigint)', 'public.chat_share(bigint, bigint)',
    'public.chat_report(bigint, text, text, bigint)', 'public.dealer_chats(text)', 'public.dealer_chat_here(boolean)',
    'public.dealer_chat_block(bigint, boolean, text)', 'public.dealer_chat_settings()', 'public.dealer_chat_save(jsonb)',
    'public.dealer_stock(int)', 'public.dealer_stock_csv(int)', 'public.admin_chat(bigint)', 'public.admin_chat_close(bigint, text, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- the limits, the words for why not, and a message as it's kept: anyone's (they say nothing about anyone)
revoke all on function public.chat_limits() from public;
grant execute on function public.chat_limits() to anon, authenticated, service_role;
revoke all on function public.chat_why_words(text) from public;
grant execute on function public.chat_why_words(text) to anon, authenticated, service_role;
revoke all on function public.chat_clean(text) from public;
grant execute on function public.chat_clean(text) to anon, authenticated, service_role;
revoke all on function public.chat_body_check(text) from public;
grant execute on function public.chat_body_check(text) to authenticated, service_role;
revoke all on function public.chat_message_doc(public.chat_messages, text) from public, anon;
grant execute on function public.chat_message_doc(public.chat_messages, text) to authenticated, service_role;

-- Nothing else new is open to the public
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    if not (f.proname = any(public.public_function_allowlist())) then
      execute format('revoke execute on function %s from public, anon', f.sig);
    end if;
  end loop;
end $$;
