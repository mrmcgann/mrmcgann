-- Migration 81: the partner API, the way Trade Me's Motors API takes a dealer's stock from its software (register
-- section 35; docs/ecosystem-plan.md, stage 2). A business connects its dealer software from the dealer dashboard: a
-- connection is a client ID and a secret (only its SHA-256 kept), for what the software may do (its scopes: "stock",
-- "leads"). The software trades them for an access token (OAuth 2.0's client credentials, RFC 6749 section 4.4) good
-- for an hour, kept as its SHA-256 too, and lists, changes and takes down the business's stock by its stock numbers, and
-- reads its leads, through the API. Everything a stock file does, the API does through the same functions (migration
-- 77), as an "api" stock import of one row, so every listing goes live through every check a listing made by hand does.
-- All of it is server only: the API checks who may connect (the stock settings' right, migration 80) before it asks.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Connections and their tokens
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.partner_clients (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  -- tbc_ and 32 characters: shown to the business, sent by its software with the secret
  client_id text not null unique check (client_id ~ '^tbc_[A-Za-z0-9_-]{16,64}$'),
  -- the secret's SHA-256 (the secret itself is shown once, when it's made) and its last 4 characters
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  secret_hint text not null check (char_length(secret_hint) between 1 and 8),
  -- what the business calls it (the software's name), and what it may do
  name text not null check (char_length(name) between 2 and 60),
  scopes text[] not null check (cardinality(scopes) >= 1 and scopes <@ array['stock', 'leads']),
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null
);
create index if not exists partner_clients_store on public.partner_clients (store_id) where revoked_at is null;
alter table public.partner_clients enable row level security;

create table if not exists public.partner_tokens (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  client bigint not null references public.partner_clients(id) on delete cascade,
  scopes text[] not null check (cardinality(scopes) >= 1 and scopes <@ array['stock', 'leads']),
  expires_at timestamptz not null,
  made_at timestamptz not null default now()
);
create index if not exists partner_tokens_client on public.partner_tokens (client, made_at);
create index if not exists partner_tokens_expires on public.partner_tokens (expires_at);
alter table public.partner_tokens enable row level security;

revoke all on public.partner_clients, public.partner_tokens from public, anon, authenticated;
grant all on public.partner_clients, public.partner_tokens to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The activity list: connecting and switching off software, and what's done through it (its name, from the claims
--    the API sets for a call it makes for the software: "via")
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect'));

create or replace function public.store_activity_add(p_store bigint, p_actor uuid, p_action text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into store_activity (store_id, actor, action, detail)
  values (p_store, p_actor, p_action, coalesce(p_detail, '{}'::jsonb)
    || coalesce((select jsonb_build_object('via', left(c->>'via', 60))
                   from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb c) x
                  where coalesce(c->>'via', '') <> ''), '{}'::jsonb));
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Connecting software, and switching it off (the dealer dashboard's Software page; the API checks the member's
--    right first)
-- ---------------------------------------------------------------------------------------------------------------------
-- A business's connections as the dashboard shows them: never a secret (only its last 4 characters)
create or replace function public.partner_clients_of(p_store bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'client_id', c.client_id, 'name', c.name, 'scopes', to_jsonb(c.scopes),
      'hint', c.secret_hint, 'made_at', c.made_at, 'made_by', dealer_person(c.made_by)->>'name', 'used_at', c.used_at) order by c.id), '[]'::jsonb)
    from partner_clients c where c.store_id = p_store and c.revoked_at is null
$$;

create or replace function public.partner_client_make(p_store bigint, p_by uuid, p_name text, p_scopes text[], p_client_id text,
  p_secret_hash text, p_hint text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_scopes text[];
begin
  if char_length(v_name) not between 2 and 60 or v_name ~ '[[:cntrl:]<>]' then
    raise exception 'partner:give it the name of the software, 2 to 60 characters';
  end if;
  v_scopes := array(select distinct x from unnest(coalesce(p_scopes, '{}'::text[])) x order by 1);
  if cardinality(v_scopes) = 0 or not (v_scopes <@ array['stock', 'leads']) then
    raise exception 'partner:choose what it can do: your stock, your leads, or both';
  end if;
  perform pg_advisory_xact_lock(hashtext('partner:' || p_store));
  if (select count(*) from partner_clients where store_id = p_store and revoked_at is null) >= 5 then
    raise exception 'partner:a business can connect up to 5 pieces of software. Switch one off first';
  end if;
  insert into partner_clients (store_id, client_id, secret_hash, secret_hint, name, scopes, made_by)
  values (p_store, p_client_id, p_secret_hash, p_hint, v_name, v_scopes, p_by);
  perform store_activity_add(p_store, p_by, 'api_connect', jsonb_build_object('name', v_name, 'scopes', to_jsonb(v_scopes)));
  return partner_clients_of(p_store);
end $$;

create or replace function public.partner_client_revoke(p_store bigint, p_by uuid, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c partner_clients%rowtype;
begin
  update partner_clients set revoked_at = now(), revoked_by = p_by
   where id = p_id and store_id = p_store and revoked_at is null
  returning * into c;
  if not found then raise exception 'partner:that connection has already been switched off'; end if;
  delete from partner_tokens where client = c.id;
  perform store_activity_add(p_store, p_by, 'api_disconnect', jsonb_build_object('name', c.name));
  return partner_clients_of(p_store);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Tokens: a connection's client ID and secret traded for an access token (an hour), and a token checked on each call
--    (with the connection's limit: p_max calls a minute)
-- ---------------------------------------------------------------------------------------------------------------------
-- A connection that's switched off, a secret that isn't its, or a business whose owner is suspended or gone: 'partner_client'
-- (the API's invalid_client); scopes asked for that it doesn't have: 'partner_scope' (invalid_scope)
create or replace function public.partner_token_issue(p_client_id text, p_secret_hash text, p_scopes text[], p_token_hash text, p_seconds int)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare c partner_clients%rowtype; o profiles%rowtype; v_scopes text[];
begin
  select * into c from partner_clients where client_id = p_client_id and revoked_at is null;
  if not found or c.secret_hash is distinct from p_secret_hash then raise exception 'partner_client'; end if;
  select p.* into o from profiles p join stores s on s.owner_id = p.id where s.id = c.store_id;
  if not found or o.deleted_at is not null or coalesce(o.suspended, false) then raise exception 'partner_client'; end if;
  if p_scopes is null or cardinality(p_scopes) = 0 then
    v_scopes := c.scopes;
  elsif not (p_scopes <@ c.scopes) then
    raise exception 'partner_scope';
  else
    v_scopes := array(select distinct x from unnest(p_scopes) x order by 1);
  end if;
  -- a connection keeps 20 tokens at most (software that asks for one each call is meant to keep its token)
  delete from partner_tokens where client = c.id and (expires_at <= now()
    or hash in (select t.hash from partner_tokens t where t.client = c.id order by t.made_at desc offset 19));
  insert into partner_tokens (hash, client, scopes, expires_at) values (p_token_hash, c.id, v_scopes, now() + make_interval(secs => p_seconds));
  update partner_clients set used_at = now() where id = c.id;
  return jsonb_build_object('scopes', to_jsonb(v_scopes), 'expires_in', p_seconds, 'store', c.store_id);
end $$;

-- Whose a token is, or null (run out, switched off, the owner suspended or gone); 'allowed' false past p_max calls a
-- minute for the connection
create or replace function public.partner_token_check(p_hash text, p_max int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t partner_tokens%rowtype; c partner_clients%rowtype; s stores%rowtype; o profiles%rowtype;
begin
  select * into t from partner_tokens where hash = p_hash;
  if not found or t.expires_at <= now() then return null; end if;
  select * into c from partner_clients where id = t.client;
  if not found or c.revoked_at is not null then return null; end if;
  select * into s from stores where id = c.store_id;
  select * into o from profiles where id = s.owner_id;
  if not found or o.deleted_at is not null or coalesce(o.suspended, false) then return null; end if;
  if c.used_at is null or c.used_at < now() - interval '1 minute' then update partner_clients set used_at = now() where id = c.id; end if;
  return jsonb_build_object('client', c.id, 'client_id', c.client_id, 'name', c.name, 'store', s.id, 'slug', s.slug, 'store_name', s.name,
    'owner', s.owner_id, 'scopes', to_jsonb(t.scopes), 'allowed', hit_rate_limit('partner:' || c.id, greatest(coalesce(p_max, 300), 1), 60));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Stock through the API: an "api" stock import of one row, as a file's (migration 77). Calls don't wait for each other
--    (only files are one at a time), but none starts while a file is being brought in; they stay out of the latest files
--    and are tidied after a week; a listing the software takes down says so.
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stock_imports drop constraint if exists stock_imports_source_check;
alter table public.stock_imports add constraint stock_imports_source_check check (source in ('upload', 'push', 'pull', 'api'));
drop index if exists public.stock_imports_running;
create unique index if not exists stock_imports_running on public.stock_imports (store_id) where status = 'running' and source <> 'api';

create or replace function public.stock_import_start(p_store bigint, p_seller uuid, p_by uuid, p_source text, p_name text, p_remove boolean,
  p_actions jsonb, p_checked jsonb, p_problems jsonb, p_ip text, p_agent text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_source = 'api' and exists (select 1 from stock_imports where store_id = p_store and status = 'running' and source <> 'api') then
    raise exception 'stock_running';
  end if;
  begin
    insert into stock_imports (store_id, seller_id, by_member, source, file_name, remove_missing, actions, total, checked, problems, ip, user_agent)
    values (p_store, p_seller, p_by, p_source, left(p_name, 200), coalesce(p_remove, false), coalesce(p_actions, '[]'::jsonb),
            jsonb_array_length(coalesce(p_actions, '[]'::jsonb)), coalesce(p_checked, '{}'::jsonb), coalesce(p_problems, '[]'::jsonb),
            left(p_ip, 100), left(p_agent, 300))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'stock_running';
  end;
  insert into stock_feeds (store_id) values (p_store) on conflict (store_id) do nothing;
  if p_source <> 'api' then update stock_feeds set last_import = v_id where store_id = p_store; end if;
  return v_id;
end $$;

create or replace function public.stock_imports_recent(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'source', i.source, 'file', i.file_name, 'status', i.status, 'created_at', i.created_at,
      'finished_at', i.finished_at, 'checked', i.checked, 'result', i.result, 'problems', jsonb_array_length(i.problems)) order by i.id desc), '[]'::jsonb)
    from (select * from stock_imports x where x.seller_id = p_seller and x.source <> 'api' order by x.id desc limit 10) i
$$;

create or replace function public.stock_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int;
begin
  update stock_imports set actions = '[]'::jsonb where status <> 'running' and finished_at < now() - interval '7 days' and actions <> '[]'::jsonb;
  get diagnostics a = row_count;
  delete from stock_imports i where i.status <> 'running' and i.source <> 'api' and i.created_at < now() - interval '180 days'
     and i.id not in (select x.id from stock_imports x where x.store_id = i.store_id and x.source <> 'api' order by x.id desc limit 20);
  get diagnostics b = row_count;
  -- the API's calls: a week
  delete from stock_imports where source = 'api' and status <> 'running' and created_at < now() - interval '7 days';
  get diagnostics d = row_count;
  delete from stock_photos where status <> 'waiting' and coalesce(done_at, created_at) < now() - interval '30 days';
  get diagnostics c = row_count;
  -- tokens run out after an hour
  delete from partner_tokens where expires_at < now() - interval '1 day';
  return jsonb_build_object('emptied', a, 'files', b + d, 'photos', c);
end $$;

-- Migration 77's, as it was but the reason a listing the software took down gives
create or replace function public.stock_down(p_import bigint, p_seller uuid, p_lot bigint, p_sold boolean) returns jsonb
language plpgsql set search_path = public as $$
declare l lots%rowtype; v_gone text[] := '{}'; v_source text;
begin
  select * into l from lots where id = p_lot and seller_id = p_seller and stock_ref is not null for update;
  if not found or l.status not in ('draft', 'scheduled', 'live') then return jsonb_build_object('ok', false); end if;
  select source into v_source from stock_imports where id = p_import;
  update stock_photos set status = 'dropped', done_at = now(), lease_until = null where lot_id = p_lot and status = 'waiting';
  if l.status = 'live' then
    update offers set status = 'lapsed', decided_at = now() where lot_id = p_lot and status = 'pending';
    update lots set status = 'cancelled', withdrawn_at = now(), ends_at = least(ends_at, now()), stock_ended = now(), updated_at = now() where id = p_lot;
    insert into lot_private (lot_id, withdrawn_by, withdrawn_reason)
    values (p_lot, p_seller, case when p_sold then 'Sold' when v_source = 'api' then 'Taken down by your software' else 'Not in the stock file' end)
    on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
  else
    with gone as (delete from lot_photos where lot_id = p_lot returning path) select coalesce(array_agg(path), '{}') into v_gone from gone;
    update lots set status = 'cancelled', stock_ended = now(), updated_at = now() where id = p_lot;
  end if;
  return jsonb_build_object('ok', true, 'gone', to_jsonb(v_gone));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. What the API answers: a business's stock (its listings with a stock number) and its leads
-- ---------------------------------------------------------------------------------------------------------------------
-- One listing as the API shows it: where it's up to ("live"; "waiting" for its photos; "draft" (left as one, with why:
-- the code of the check that refused it); "sold", "ended" (taken down: by the business, its software or its file, its
-- package, or our team) or "deleted" (never listed)), what it is, its price, its photos and its numbers
create or replace function public.partner_stock_doc(l lots, p_owner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'stock_number', l.stock_ref, 'listing_id', l.id,
    'status', case
       when l.status = 'live' then 'live'
       when l.status in ('draft', 'scheduled') and exists (select 1 from stock_photos q where q.lot_id = l.id and q.status = 'waiting') then 'waiting'
       when l.status in ('draft', 'scheduled') then 'draft'
       when l.status = 'cancelled' and l.withdrawn_at is null then 'deleted'
       when l.status = 'sold' or (l.status = 'cancelled' and p.withdrawn_reason = 'Sold' and p.withdrawn_by is not distinct from l.seller_id) then 'sold'
       else 'ended' end,
    'ended_by', case when l.status = 'cancelled' and l.withdrawn_at is not null then
       case when p.withdrawn_by is null and p.withdrawn_reason like 'Dealer package: %' then 'package'
            when p.withdrawn_by is not distinct from l.seller_id then
              case when p.withdrawn_reason = 'Sold' then 'sold' when p.withdrawn_reason = 'Taken down by your software' then 'software'
                   when p.withdrawn_reason = 'Not in the stock file' then 'file' else 'business' end
            else 'staff' end end,
    'problem', case when l.status in ('draft', 'scheduled') then
       (select x->>'code' from stock_imports i cross join lateral jsonb_array_elements(i.problems) x
         where i.seller_id = p_owner and i.created_at > now() - interval '30 days' and x ? 'code' and x->>'lot' = l.id::text
         order by i.id desc limit 1) end,
    'title', l.title, 'subtitle', l.subtitle, 'category', l.category, 'kind', l.kind, 'make', l.make, 'model', l.model, 'variant', l.variant,
    'year', l.year, 'odometer', l.odometer, 'price', l.asking_price, 'near_offer', l.near_offer, 'was_price', l.was_price, 'sale_ends_at', l.sale_ends_at,
    'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode, 'package', l.package, 'covered', l.dealer_tier is not null,
    'listed_at', l.published_at, 'ends_at', l.ends_at, 'updated_at', l.updated_at, 'path', '/lot/' || l.id,
    'photos', jsonb_build_object('count', lot_media_count(l.id),
       'waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'),
       'failed', (select coalesce(jsonb_agg(jsonb_build_object('url', q.url, 'why', q.why) order by q.id), '[]'::jsonb)
                    from (select * from stock_photos x where x.lot_id = l.id and x.status = 'failed' order by x.id desc limit 20) q)),
    'numbers', jsonb_build_object('views', coalesce(l.views, 0),
       'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
       'emails', (select count(*) from lot_enquiries e where e.lot_id = l.id),
       'calls', (select count(*) from lot_calls c where c.lot_id = l.id),
       'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.status <> 'hidden')))
    from (select 1) one left join lot_private p on p.lot_id = l.id
$$;

-- The business's stock: one listing by its stock number (the open one, else the latest), or a page of them (p_status "open":
-- for sale, waiting or left as drafts; "ended": taken down or sold in the last 90 days; "all"), newest first
create or replace function public.partner_stock(p_owner uuid, p_ref text, p_status text, p_page int, p_size int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_size int := least(greatest(coalesce(p_size, 100), 1), 200); v_page int := greatest(coalesce(p_page, 1), 1); v_total bigint;
  v_open text[] := array['draft', 'scheduled', 'live'];
begin
  if p_ref is not null then
    return (select partner_stock_doc(l, p_owner) from lots l
             where l.seller_id = p_owner and lower(l.stock_ref) = lower(p_ref)
             order by (l.status = any (v_open)) desc, l.id desc limit 1);
  end if;
  if coalesce(p_status, 'open') not in ('open', 'ended', 'all') then raise exception 'partner_status'; end if;
  select count(*) into v_total from lots l
   where l.seller_id = p_owner and l.stock_ref is not null
     and (coalesce(p_status, 'open') = 'all' or (coalesce(p_status, 'open') = 'open') = (l.status = any (v_open)))
     and (l.status = any (v_open) or coalesce(l.withdrawn_at, l.ends_at, l.updated_at) >= now() - interval '90 days');
  return jsonb_build_object('page', v_page, 'page_size', v_size, 'total', v_total,
    'listings', coalesce((select jsonb_agg(partner_stock_doc(x, p_owner) order by x.id desc) from (
       select l.* from lots l
        where l.seller_id = p_owner and l.stock_ref is not null
          and (coalesce(p_status, 'open') = 'all' or (coalesce(p_status, 'open') = 'open') = (l.status = any (v_open)))
          and (l.status = any (v_open) or coalesce(l.withdrawn_at, l.ends_at, l.updated_at) >= now() - interval '90 days')
        order by l.id desc limit v_size offset (v_page - 1) * v_size) x), '[]'::jsonb));
end $$;

-- The business's leads after p_after (the last id the software has), oldest first, 100 at most: each as its email had it
-- (a buyer who's since deleted their account comes as deleted, without their details or words), where it's up to, and
-- the id to ask after next
create or replace function public.partner_leads(p_owner uuid, p_after bigint, p_limit int) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('leads', coalesce(jsonb_agg(x.doc order by x.id), '[]'::jsonb), 'next', coalesce(max(x.id), greatest(coalesce(p_after, 0), 0)))
    from (select d.id, jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'received_at', d.created_at, 'status', d.status, 'note', d.note,
        'listing', jsonb_build_object('listing_id', d.lot_id, 'stock_number', d.stock_ref, 'title', d.title),
        'buyer', case when d.deleted_at is null then jsonb_build_object('first_name', d.first_name, 'member_name', d.handle, 'email', d.email,
                   'mobile', d.phone) end,
        'message', case when d.deleted_at is null then d.message else '' end,
        'viewing', case when d.viewing_at is not null and d.deleted_at is null then jsonb_build_object('at', d.viewing_at, 'state', d.viewing_state,
                   'local', to_char(d.viewing_at at time zone state_tz(d.viewing_state), 'YYYY-MM-DD"T"HH24:MI'),
                   'zone', state_zone_name(d.viewing_state)) end,
        'trade_in', case when d.deleted_at is null then d.trade_in end,
        'replied_at', d.replied_at, 'contacted_at', d.contacted_at, 'deleted', d.deleted_at is not null) doc
       from dealer_leads d join stores s on s.id = d.store_id
      where s.owner_id = p_owner and d.seller_id = p_owner and d.id > greatest(coalesce(p_after, 0), 0)
      order by d.id limit least(greatest(coalesce(p_limit, 100), 1), 100)) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Grants: all of it is the server's
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.partner_clients_of(bigint) from public, anon, authenticated;
revoke all on function public.partner_client_make(bigint, uuid, text, text[], text, text, text) from public, anon, authenticated;
revoke all on function public.partner_client_revoke(bigint, uuid, bigint) from public, anon, authenticated;
revoke all on function public.partner_token_issue(text, text, text[], text, int) from public, anon, authenticated;
revoke all on function public.partner_token_check(text, int) from public, anon, authenticated;
revoke all on function public.partner_stock_doc(lots, uuid) from public, anon, authenticated;
revoke all on function public.partner_stock(uuid, text, text, int, int) from public, anon, authenticated;
revoke all on function public.partner_leads(uuid, bigint, int) from public, anon, authenticated;
revoke all on function public.stock_import_start(bigint, uuid, uuid, text, text, boolean, jsonb, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.stock_imports_recent(uuid) from public, anon, authenticated;
revoke all on function public.stock_prune() from public, anon, authenticated;
revoke all on function public.stock_down(bigint, uuid, bigint, boolean) from public, anon, authenticated;
revoke all on function public.store_activity_add(bigint, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.partner_clients_of(bigint) to service_role;
grant execute on function public.partner_client_make(bigint, uuid, text, text[], text, text, text) to service_role;
grant execute on function public.partner_client_revoke(bigint, uuid, bigint) to service_role;
grant execute on function public.partner_token_issue(text, text, text[], text, int) to service_role;
grant execute on function public.partner_token_check(text, int) to service_role;
grant execute on function public.partner_stock_doc(lots, uuid) to service_role;
grant execute on function public.partner_stock(uuid, text, text, int, int) to service_role;
grant execute on function public.partner_leads(uuid, bigint, int) to service_role;
grant execute on function public.stock_import_start(bigint, uuid, uuid, text, text, boolean, jsonb, jsonb, jsonb, text, text) to service_role;
grant execute on function public.stock_imports_recent(uuid) to service_role;
grant execute on function public.stock_prune() to service_role;
grant execute on function public.stock_down(bigint, uuid, bigint, boolean) to service_role;
grant execute on function public.store_activity_add(bigint, uuid, text, jsonb) to service_role;
