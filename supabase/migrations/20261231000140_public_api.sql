-- Migration 140: Trade Me's API, for businesses and the software they choose (register section 89; docs/ecosystem-plan.md,
-- stage 6, rows 45 and 85). Rory (25 December 2026, "Okay next please" after a business's own online shop).
--
-- Trade Me's API is one API, for in-trade sellers to list and manage their own listings and get updates on them. Since
-- 10 April 2026 it registers Marketplace applications for in-trade sellers only; each describes what it's for (its
-- "approved purpose") and is approved by Trade Me before it's used on the live site; it never serves buyer tools, price
-- monitoring, casual sellers or scraping. Members allow an application through OAuth (read, write), see the ones they've
-- allowed in My Trade Me and stop any of them; a token unused for six months is deleted, and so is every token when the
-- member changes their password; each member can make 1,000 calls an hour through each application.
--
-- Here, the same, for our business members (migration 87's "in trade"):
--  - A business member registers an application: its name, what it does, its website, a contact email, the addresses
--    it comes back to (https), and whether it only reads or also writes; agreeing to the API terms. Our team approves or
--    declines it (the queue's "apiapp", two business days); until it's approved only its own business can allow it, to
--    build and test it on its own listings. A change to what it is (name, purpose, website, what it does) is checked
--    again; members who allowed it keep it meanwhile.
--  - A business member allows one on our own page (OAuth 2.0's authorisation code with PKCE: RFC 6749, RFC 7636),
--    agreeing for the listings it makes to the seller terms and the declarations they'd tick listing by hand. The
--    application trades the code for an access token (an hour) and a refresh token, traded each time it's used (RFC
--    9700): one used twice stops the chain. Only hashes are kept.
--  - Calls run as the member (the API's Caller with the application's name as "via"), through the same functions the
--    website uses, so a listing made through an application goes live through every check one made by hand does.
-- Everything here is the server's but the member's own pages (their applications, what they've allowed, the page that
-- asks them) and our team's (is_admin()).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Limits and what an application may do (API_LIMITS, API_SCOPES in src/lib/publicApi.ts)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_limits() returns jsonb
language sql immutable as $$
  select '{"apps": 5, "callbacks": 5, "name": [2, 40], "purpose": [40, 1000], "per_hour": 1000, "access_seconds": 3600,
    "code_seconds": 600, "idle_days": 182, "grace_seconds": 10, "page_size": 50, "max_page_size": 100, "updates": 100}'::jsonb
$$;

create or replace function public.api_scopes() returns text[]
language sql immutable as $$ select array['read', 'write'] $$;

-- An address an application comes back to: https, a web address with a dot in its name, an optional port and query,
-- never a fragment (RFC 6749 section 3.1.2), 300 characters at most (apiCallbackOk())
create or replace function public.api_callback_ok(p text) returns boolean
language sql immutable as $$
  select coalesce(char_length(p) <= 300
    and p ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(:[0-9]{2,5})?(/[A-Za-z0-9._~:/@!$&''()*+,;=%-]*)?(\?[A-Za-z0-9._~:/?@!$&''()*+,;=%-]*)?$', false)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Applications, what members allowed, the codes and the tokens
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.api_apps (
  id bigserial primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 40),
  purpose text not null check (char_length(purpose) between 40 and 1000),
  website text not null check (char_length(website) <= 200),
  contact text not null check (char_length(contact) between 6 and 254),
  callbacks text[] not null check (cardinality(callbacks) between 1 and 5),
  scopes text[] not null check (scopes in (array['read'], array['read', 'write'])),
  client_id text not null unique check (client_id ~ '^tba_[A-Za-z0-9_-]{20,60}$'),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  secret_hint text not null check (char_length(secret_hint) = 4),
  terms text not null,                     -- the API terms' version they agreed to
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'declined', 'suspended')),
  asked_at timestamptz not null default now(),
  approved_at timestamptz,                 -- the first time we approved it: members keep it while a change waits
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_note text check (decided_note is null or char_length(decided_note) between 5 and 300),
  made_at timestamptz not null default now(),
  changed_at timestamptz,
  deleted_at timestamptz
);
create index if not exists api_apps_owner on public.api_apps (owner_id) where deleted_at is null;
create index if not exists api_apps_waiting on public.api_apps (asked_at) where status = 'waiting' and deleted_at is null;
alter table public.api_apps enable row level security;

create table if not exists public.api_grants (
  id bigserial primary key,
  app_id bigint not null references public.api_apps(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  scopes text[] not null check (scopes in (array['read'], array['read', 'write'])),
  terms text,                              -- the seller terms' version they agreed to for the listings it makes
  acks text[],                             -- and the declarations they ticked
  granted_at timestamptz not null default now(),
  used_at timestamptz,
  hour_start timestamptz,                  -- its calls this hour (1,000 an hour: Trade Me's, counted by the clock's hour)
  hour_calls int not null default 0,
  ip text,
  user_agent text,
  unique (app_id, user_id),
  constraint api_grants_terms check (not ('write' = any(scopes)) or (terms is not null and cardinality(acks) >= 1))
);
create index if not exists api_grants_user on public.api_grants (user_id);
alter table public.api_grants enable row level security;

create table if not exists public.api_codes (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  grant_id bigint not null references public.api_grants(id) on delete cascade,
  redirect_uri text not null,
  challenge text not null check (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  scopes text[] not null,
  family uuid not null,                    -- the tokens it gives, and every one traded from them
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists api_codes_grant on public.api_codes (grant_id);
alter table public.api_codes enable row level security;

create table if not exists public.api_tokens (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  grant_id bigint not null references public.api_grants(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  scopes text[] not null,
  family uuid not null,
  made_at timestamptz not null default now(),
  expires_at timestamptz,                  -- an access token's hour; a refresh token lasts until it's traded or idle
  used_at timestamptz,
  replaced_at timestamptz                  -- a refresh token traded
);
create index if not exists api_tokens_grant on public.api_tokens (grant_id);
create index if not exists api_tokens_family on public.api_tokens (family);
alter table public.api_tokens enable row level security;

revoke all on public.api_apps, public.api_grants, public.api_codes, public.api_tokens from public, anon, authenticated;
grant all on public.api_apps, public.api_grants, public.api_codes, public.api_tokens to service_role;
grant usage, select on sequence public.api_apps_id_seq, public.api_grants_id_seq to service_role;

drop trigger if exists zz_audit_admin on public.api_apps;
create trigger zz_audit_admin after insert or update or delete on public.api_apps for each row execute function public.audit_admin_write('id');

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who may: a business member who isn't suspended or gone; an application that isn't suspended or gone, whose own
--    business still may, and that's approved (or, for its own business, still waiting: to build and test it)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_member_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.membership = 'business' and p.deleted_at is null and not coalesce(p.suspended, false)
                     from profiles p where p.id = p_user), false)
$$;

-- whether a member's access through it works now: approved, or approved before and a change is waiting, or its own business
create or replace function public.api_app_usable(a api_apps, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select a.id is not null and a.deleted_at is null and a.status <> 'suspended' and api_member_ok(a.owner_id)
     and (a.status = 'approved' or (a.status = 'waiting' and a.approved_at is not null) or a.owner_id = p_user)
$$;

create or replace function public.api_app_owner(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'company', p.company_name, 'member_name', (select n.name from member_names n where n.user_id = p.id),
    'email', p.email, 'membership', p.membership, 'suspended', coalesce(p.suspended, false), 'deleted', p.deleted_at is not null)
    from profiles p where p.id = p_user
$$;

-- An application as its business sees it (never its secret: only the last four characters of it)
create or replace function public.api_app_doc(a api_apps) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'name', a.name, 'purpose', a.purpose, 'website', a.website, 'contact', a.contact,
    'callbacks', to_jsonb(a.callbacks), 'access', case when 'write' = any(a.scopes) then 'write' else 'read' end,
    'scopes', to_jsonb(a.scopes), 'client_id', a.client_id, 'secret_hint', a.secret_hint, 'terms', a.terms,
    'status', a.status, 'approved', a.approved_at is not null, 'asked_at', a.asked_at, 'decided_at', a.decided_at,
    'note', case when a.status in ('declined', 'suspended') then a.decided_note end,
    'made_at', a.made_at, 'changed_at', a.changed_at,
    'members', (select count(*) from api_grants g where g.app_id = a.id),
    'used_at', (select max(g.used_at) from api_grants g where g.app_id = a.id))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The member's own page: their applications, and the ones they've allowed
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.my_api() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid()); p profiles%rowtype; v_apps int;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where id = u;
  select count(*) into v_apps from api_apps where owner_id = u and deleted_at is null;
  return jsonb_build_object(
    'business', coalesce(p.membership = 'business', false),
    'can_register', coalesce(p.membership = 'business', false) and not coalesce(p.suspended, false) and v_apps < (api_limits()->>'apps')::int,
    'limits', api_limits(),
    'apps', coalesce((select jsonb_agg(api_app_doc(a) order by a.made_at) from api_apps a where a.owner_id = u and a.deleted_at is null), '[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'app', a.name, 'business', o.company_name, 'website', a.website,
        'access', case when 'write' = any(g.scopes) then 'write' else 'read' end, 'granted_at', g.granted_at, 'used_at', g.used_at,
        'working', api_app_usable(a, u), 'mine', a.owner_id = u) order by g.granted_at desc)
      from api_grants g join api_apps a on a.id = g.app_id join profiles o on o.id = a.owner_id where g.user_id = u), '[]'::jsonb));
end $$;

-- Registered, or changed: checked here in the words the page shows (api_app:…, a passthrough in errorWords.ts, word for
-- word with apiAppProblem()). A new one needs its client ID and its secret's hash (made by the API) and the API terms'
-- version agreed. A change to its name, what it does, its website or what it may do goes back to our team.
create or replace function public.api_app_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := (select auth.uid()); me profiles%rowtype; a api_apps%rowtype; v_id bigint; v_lim jsonb := api_limits();
  v_name text := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  v_purpose text := btrim(coalesce(p->>'purpose', ''));
  v_site text := btrim(coalesce(p->>'website', ''));
  v_contact text := lower(btrim(coalesce(p->>'contact', '')));
  v_scopes text[]; v_callbacks text[]; v_review boolean;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select * into me from profiles where id = u;
  if not found or me.deleted_at is not null then raise exception 'not_signed_in'; end if;
  if coalesce(me.suspended, false) then raise exception 'account_suspended'; end if;
  if me.membership is distinct from 'business' then
    raise exception 'api_app:only business members can register an application: switch to a business membership on My Tyrebiter first';
  end if;
  if p ? 'id' and nullif(p->>'id', '') is not null then
    if (p->>'id') !~ '^[0-9]{1,18}$' then raise exception 'api_app:we couldn''t find that application'; end if;
    v_id := (p->>'id')::bigint;
  end if;
  if char_length(v_name) < (v_lim->'name'->>0)::int or char_length(v_name) > (v_lim->'name'->>1)::int then
    raise exception 'api_app:its name is 2 to 40 characters';
  end if;
  if v_name ~ '[<>]' or v_name ~* 'tyre ?biter' then raise exception 'api_app:its name can''t say Tyrebiter or use < or >'; end if;
  if char_length(v_purpose) < (v_lim->'purpose'->>0)::int or char_length(v_purpose) > (v_lim->'purpose'->>1)::int then
    raise exception 'api_app:say what it does and who uses it in 40 to 1,000 characters';
  end if;
  if not dealer_service_link_ok(v_site) then raise exception 'api_app:its website is an address starting https://'; end if;
  if v_contact !~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$' or char_length(v_contact) > 254 then raise exception 'api_app:the contact is an email address'; end if;
  v_scopes := case p->>'access' when 'read' then array['read'] when 'write' then array['read', 'write'] end;
  if v_scopes is null then raise exception 'api_app:choose what it does: reads your listings, or lists and manages them too'; end if;
  if jsonb_typeof(p->'callbacks') is distinct from 'array' then raise exception 'api_app:add the addresses it comes back to after a member allows it'; end if;
  select coalesce(array_agg(x order by n), '{}') into v_callbacks
    from (select btrim(c) x, min(o) n from jsonb_array_elements_text(p->'callbacks') with ordinality t(c, o) where btrim(c) <> '' group by btrim(c)) s;
  if cardinality(v_callbacks) < 1 or cardinality(v_callbacks) > (v_lim->>'callbacks')::int then
    raise exception 'api_app:add 1 to 5 addresses it comes back to';
  end if;
  if exists (select 1 from unnest(v_callbacks) c where not api_callback_ok(c)) then
    raise exception 'api_app:each address it comes back to starts https:// and has no # part';
  end if;
  if v_id is null then
    if (select count(*) from api_apps where owner_id = u and deleted_at is null) >= (v_lim->>'apps')::int then
      raise exception 'api_app:a business can have 5 applications: delete one first';
    end if;
    if coalesce(p->>'terms', '') = '' then raise exception 'api_app:agree to the API terms'; end if;
    insert into api_apps (owner_id, name, purpose, website, contact, callbacks, scopes, client_id, secret_hash, secret_hint, terms)
      values (u, v_name, v_purpose, v_site, v_contact, v_callbacks, v_scopes, p->>'client_id', p->>'secret_hash', p->>'secret_hint', p->>'terms')
      returning * into a;
  else
    select * into a from api_apps where id = v_id and owner_id = u and deleted_at is null for update;
    if not found then raise exception 'api_app:we couldn''t find that application'; end if;
    if a.status = 'suspended' then raise exception 'api_app:that application is suspended: contact us about it'; end if;
    v_review := a.status = 'declined' or a.name is distinct from v_name or a.purpose is distinct from v_purpose
      or a.website is distinct from v_site or a.scopes is distinct from v_scopes;
    if v_review and coalesce(p->>'terms', '') = '' then raise exception 'api_app:agree to the API terms'; end if;
    update api_apps set name = v_name, purpose = v_purpose, website = v_site, contact = v_contact, callbacks = v_callbacks, scopes = v_scopes,
        terms = case when v_review then p->>'terms' else terms end, changed_at = now(),
        status = case when v_review then 'waiting' else status end,
        asked_at = case when v_review then now() else asked_at end,
        decided_at = case when v_review then null else decided_at end,
        decided_by = case when v_review then null else decided_by end,
        decided_note = case when v_review then null else decided_note end
      where id = a.id returning * into a;
    -- a member who allowed it to write keeps writing only while it may
    if not ('write' = any(a.scopes)) then
      update api_grants set scopes = array['read'], terms = null, acks = null where app_id = a.id and scopes <> array['read'];
    end if;
  end if;
  return my_api() || jsonb_build_object('saved', a.id);
end $$;

-- A new secret: the old one stops at once (tokens already given keep working until they run out)
create or replace function public.api_app_secret(p_id bigint, p_hash text, p_hint text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := (select auth.uid()); a api_apps%rowtype;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select * into a from api_apps where id = p_id and owner_id = u and deleted_at is null for update;
  if not found then raise exception 'api_app:we couldn''t find that application'; end if;
  if a.status = 'suspended' then raise exception 'api_app:that application is suspended: contact us about it'; end if;
  update api_apps set secret_hash = p_hash, secret_hint = p_hint, changed_at = now() where id = a.id;
  return my_api();
end $$;

-- Deleted: every member's access through it goes at once (the record stays two years, for our team)
create or replace function public.api_app_delete(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := (select auth.uid()); a api_apps%rowtype;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select * into a from api_apps where id = p_id and owner_id = u and deleted_at is null for update;
  if not found then raise exception 'api_app:we couldn''t find that application'; end if;
  update api_apps set deleted_at = now() where id = a.id;
  delete from api_grants where app_id = a.id;
  return my_api();
end $$;

-- An application the member allowed, stopped: its tokens go at once
create or replace function public.api_grant_revoke(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'not_signed_in'; end if;
  delete from api_grants where id = p_id and user_id = u;
  if not found then raise exception 'api_app:we couldn''t find that application on your account'; end if;
  return my_api();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Allowing one: what the page shows (an unknown application or an address it doesn't come back to is never sent
--    anywhere: RFC 6749 section 4.1.2.1), then the member's yes, which makes a code for ten minutes
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_authorise_view(p_client text, p_redirect text, p_access text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid()); a api_apps%rowtype; o profiles%rowtype; me profiles%rowtype; g api_grants%rowtype;
  v_scopes text[]; v_why text;
begin
  select * into a from api_apps where client_id = p_client and deleted_at is null;
  if not found then raise exception 'api_oauth:bad_client'; end if;
  if p_redirect is null or not (p_redirect = any(a.callbacks)) then raise exception 'api_oauth:bad_redirect'; end if;
  v_scopes := case coalesce(p_access, '') when '' then a.scopes when 'read' then array['read'] when 'write' then array['read', 'write'] end;
  if v_scopes is null or not (v_scopes <@ a.scopes) then return jsonb_build_object('error', 'invalid_scope'); end if;
  select * into o from profiles where id = a.owner_id;
  if u is not null then
    select * into me from profiles where id = u;
    select * into g from api_grants where app_id = a.id and user_id = u;
  end if;
  v_why := case
    when a.status = 'suspended' or not api_member_ok(a.owner_id) then 'unavailable'
    when u is null then 'login'
    when coalesce(me.suspended, false) or me.deleted_at is not null then 'suspended'
    when me.membership is distinct from 'business' then 'personal'
    when a.status <> 'approved' and a.owner_id <> u then 'not_approved' end;
  return jsonb_build_object(
    'app', jsonb_build_object('name', a.name, 'business', o.company_name, 'purpose', a.purpose, 'website', a.website,
      'approved', a.status = 'approved', 'mine', a.owner_id = u),
    'access', case when 'write' = any(v_scopes) then 'write' else 'read' end, 'scopes', to_jsonb(v_scopes),
    'can', v_why is null, 'why', v_why,
    'allowed', case when g.id is not null then jsonb_build_object('access', case when 'write' = any(g.scopes) then 'write' else 'read' end, 'at', g.granted_at) end);
end $$;

create or replace function public.api_authorise(p_client text, p_redirect text, p_access text, p_challenge text, p_code_hash text,
  p_terms text, p_acks text[], p_ip text, p_ua text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := (select auth.uid()); v jsonb; a api_apps%rowtype; g api_grants%rowtype; v_scopes text[]; v_write boolean;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  v := api_authorise_view(p_client, p_redirect, p_access);
  if v ? 'error' then raise exception 'api_oauth:invalid_scope'; end if;
  if not (v->>'can')::boolean then raise exception 'api_oauth:%', v->>'why'; end if;
  select * into a from api_apps where client_id = p_client and deleted_at is null;
  v_scopes := array(select jsonb_array_elements_text(v->'scopes'));
  v_write := 'write' = any(v_scopes);
  if v_write and (coalesce(p_terms, '') = '' or coalesce(cardinality(p_acks), 0) = 0) then raise exception 'api_oauth:terms'; end if;
  if coalesce(p_challenge, '') !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'api_oauth:challenge'; end if;
  if coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'api_oauth:challenge'; end if;
  insert into api_grants (app_id, user_id, scopes, terms, acks, granted_at, ip, user_agent)
    values (a.id, u, v_scopes, case when v_write then p_terms end, case when v_write then p_acks end, now(), left(p_ip, 64), left(p_ua, 300))
    on conflict (app_id, user_id) do update set scopes = excluded.scopes, terms = excluded.terms, acks = excluded.acks,
      granted_at = now(), ip = excluded.ip, user_agent = excluded.user_agent
    returning * into g;
  delete from api_codes where grant_id = g.id and (used_at is not null or expires_at < now());
  insert into api_codes (hash, grant_id, redirect_uri, challenge, scopes, family, expires_at)
    values (p_code_hash, g.id, p_redirect, p_challenge, v_scopes, gen_random_uuid(), now() + make_interval(secs => (api_limits()->>'code_seconds')::int));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The token endpoint's (the server's only). OAuth's errors come back as { error } rather than raised, so what they
--    take back (a code used twice, a refresh token traded twice) stays taken back.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_code_redeem(p_client text, p_secret_hash text, p_code_hash text, p_redirect text, p_challenge text,
  p_access_hash text, p_refresh_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a api_apps%rowtype; c api_codes%rowtype; g api_grants%rowtype; v_secs int := (api_limits()->>'access_seconds')::int;
begin
  select * into a from api_apps where client_id = p_client and deleted_at is null;
  if not found or a.secret_hash is distinct from p_secret_hash then return jsonb_build_object('error', 'invalid_client'); end if;
  select * into c from api_codes where hash = p_code_hash for update;
  if not found then return jsonb_build_object('error', 'invalid_grant'); end if;
  select * into g from api_grants where id = c.grant_id;
  if g.app_id is distinct from a.id then return jsonb_build_object('error', 'invalid_grant'); end if;
  if c.used_at is not null then
    -- a code used twice: everything it gave is taken back (RFC 6749 section 4.1.2)
    delete from api_tokens where family = c.family;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  update api_codes set used_at = now() where hash = c.hash;
  if c.expires_at <= now() or c.redirect_uri is distinct from p_redirect or c.challenge is distinct from p_challenge
     or not api_app_usable(a, g.user_id) or not api_member_ok(g.user_id) then
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  insert into api_tokens (hash, grant_id, kind, scopes, family, expires_at) values
    (p_access_hash, g.id, 'access', c.scopes, c.family, now() + make_interval(secs => v_secs)),
    (p_refresh_hash, g.id, 'refresh', c.scopes, c.family, null);
  update api_grants set used_at = now() where id = g.id;
  return jsonb_build_object('scopes', to_jsonb(c.scopes), 'expires_in', v_secs);
end $$;

create or replace function public.api_token_refresh(p_client text, p_secret_hash text, p_refresh_hash text, p_access text,
  p_access_hash text, p_new_refresh_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a api_apps%rowtype; t api_tokens%rowtype; g api_grants%rowtype; v_lim jsonb := api_limits(); v_scopes text[];
begin
  select * into a from api_apps where client_id = p_client and deleted_at is null;
  if not found or a.secret_hash is distinct from p_secret_hash then return jsonb_build_object('error', 'invalid_client'); end if;
  select * into t from api_tokens where hash = p_refresh_hash and kind = 'refresh' for update;
  if not found then return jsonb_build_object('error', 'invalid_grant'); end if;
  select * into g from api_grants where id = t.grant_id;
  if g.app_id is distinct from a.id then return jsonb_build_object('error', 'invalid_grant'); end if;
  if t.replaced_at is not null and t.replaced_at < now() - make_interval(secs => (v_lim->>'grace_seconds')::int) then
    -- traded already, and not a moment ago: someone else has it, so the whole chain stops (RFC 9700 section 4.14.2)
    delete from api_tokens where family = t.family;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  if coalesce(t.used_at, t.made_at) < now() - make_interval(days => (v_lim->>'idle_days')::int) then
    delete from api_tokens where hash = t.hash;
    return jsonb_build_object('error', 'invalid_grant');
  end if;
  if not api_app_usable(a, g.user_id) or not api_member_ok(g.user_id) then return jsonb_build_object('error', 'invalid_grant'); end if;
  -- what it may do now: what it was given, as the member still allows it (asking for less is fine)
  v_scopes := array(select x from unnest(t.scopes) x where x = any(g.scopes) order by array_position(api_scopes(), x));
  if coalesce(p_access, '') <> '' then
    if p_access not in ('read', 'write') or (p_access = 'write' and not ('write' = any(v_scopes))) then return jsonb_build_object('error', 'invalid_scope'); end if;
    if p_access = 'read' then v_scopes := array['read']; end if;
  end if;
  if cardinality(v_scopes) = 0 then return jsonb_build_object('error', 'invalid_grant'); end if;
  update api_tokens set replaced_at = coalesce(replaced_at, now()), used_at = now() where hash = t.hash;
  insert into api_tokens (hash, grant_id, kind, scopes, family, expires_at) values
    (p_access_hash, g.id, 'access', v_scopes, t.family, now() + make_interval(secs => (v_lim->>'access_seconds')::int)),
    (p_new_refresh_hash, g.id, 'refresh', v_scopes, t.family, null);
  update api_grants set used_at = now() where id = g.id;
  return jsonb_build_object('scopes', to_jsonb(v_scopes), 'expires_in', (v_lim->>'access_seconds')::int);
end $$;

-- A token the application gives back (RFC 7009): a refresh token takes its whole chain with it. Always answered the same.
create or replace function public.api_token_revoke(p_client text, p_secret_hash text, p_token_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
declare a api_apps%rowtype; t api_tokens%rowtype;
begin
  select * into a from api_apps where client_id = p_client and deleted_at is null;
  if not found or a.secret_hash is distinct from p_secret_hash then return false; end if;
  select k.* into t from api_tokens k join api_grants g on g.id = k.grant_id where k.hash = p_token_hash and g.app_id = a.id;
  if found then
    if t.kind = 'refresh' then delete from api_tokens where family = t.family; else delete from api_tokens where hash = t.hash; end if;
  end if;
  return true;
end $$;

-- Whose an access token is and what it may do, or null (run out, stopped, the member or the application's business no
-- longer able to); with its calls this hour (Trade Me's 1,000 an hour for each member through each application, counted
-- by the clock's hour): 'allowed' false past them
create or replace function public.api_token_check(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t api_tokens%rowtype; g api_grants%rowtype; a api_apps%rowtype; v_lim int := (api_limits()->>'per_hour')::int;
  v_hour timestamptz := date_trunc('hour', now()); v_calls int;
begin
  select * into t from api_tokens where hash = p_hash and kind = 'access';
  if not found or t.expires_at <= now() then return null; end if;
  select * into g from api_grants where id = t.grant_id;
  select * into a from api_apps where id = g.app_id;
  if not api_app_usable(a, g.user_id) or not api_member_ok(g.user_id) then return null; end if;
  update api_grants set hour_calls = case when hour_start = v_hour then hour_calls + 1 else 1 end, hour_start = v_hour,
      used_at = case when used_at is null or used_at < now() - interval '1 minute' then now() else used_at end
    where id = g.id returning hour_calls into v_calls;
  update api_tokens set used_at = now() where hash = t.hash and (used_at is null or used_at < now() - interval '1 minute');
  return jsonb_build_object('user', g.user_id, 'grant', g.id, 'app', a.id, 'client_id', a.client_id, 'name', a.name,
    'scopes', to_jsonb(array(select x from unnest(t.scopes) x where x = any(g.scopes) order by array_position(api_scopes(), x))),
    'terms', g.terms, 'acks', to_jsonb(g.acks),
    'limit', v_lim, 'remaining', greatest(v_lim - v_calls, 0), 'reset', v_hour + interval '1 hour', 'allowed', v_calls <= v_lim);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. What the API answers about a member's own listings, sales and updates (as them: auth.uid())
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_listing_doc(l lots) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'path', '/lot/' || l.id,
    'status', case when l.status in ('draft', 'scheduled', 'live', 'referred', 'offers', 'sold') then l.status
                   when l.status = 'passed' then 'unsold'
                   when l.status = 'cancelled' and l.withdrawn_at is not null then 'withdrawn'
                   else 'deleted' end,
    'title', l.title, 'subtitle', l.subtitle, 'category', l.category, 'kind', l.kind, 'condition', l.condition,
    'make', l.make, 'model', l.model, 'variant', l.variant, 'year', l.year, 'odometer', l.odometer,
    'how', case l.method when 'classified' then 'asking' when 'buynow' then 'buy_now' else 'auction' end,
    'start_price', case when l.method = 'auction' then l.start_price end,
    'reserve', case when l.method = 'auction' then p.reserve_price end,
    'reserve_met', case when l.method = 'auction' then coalesce(l.reserve_met, false) end,
    'buy_now', case when l.method <> 'classified' then l.buy_now_price end,
    'asking_price', case when l.method = 'classified' then l.asking_price end,
    'near_offer', case when l.method = 'classified' then l.near_offer end,
    'was_price', l.was_price, 'sale_ends_at', l.sale_ends_at,
    'current_bid', case when l.method = 'auction' and coalesce(l.bid_count, 0) > 0 then l.current_bid end,
    'bids', case when l.method = 'auction' then coalesce(l.bid_count, 0) end,
    'quantity', case when l.method = 'buynow' then l.quantity end,
    'sold_count', case when l.method = 'buynow' then l.quantity_sold end,
    'run_days', l.run_days, 'end_hour', l.end_hour,
    'package', l.package, 'extras', coalesce(to_jsonb(l.extras), '[]'::jsonb), 'stock_number', l.stock_ref, 'ship_template', l.ship_template,
    'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode,
    'video', case when l.youtube is not null then 'https://www.youtube.com/watch?v=' || l.youtube end,
    'listed_at', l.published_at, 'closes_at', l.ends_at, 'created_at', l.created_at, 'updated_at', l.updated_at,
    'relisted_from', l.relisted_from,
    'numbers', jsonb_build_object('views', coalesce(l.views, 0),
       'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
       'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.status <> 'hidden'),
       'unanswered', (select count(*) from lot_questions q where q.lot_id = l.id and q.status = 'open')))
    from (select 1) one left join lot_private p on p.lot_id = l.id
$$;

-- The member's listings, newest first, a page at a time: selling (scheduled or live, or waiting on the seller's decision),
-- drafts, sold, unsold, withdrawn, or all (a draft they deleted is never listed)
create or replace function public.api_listings(p_status text, p_page int, p_size int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid()); v_total int; v_list jsonb;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  if coalesce(p_status, '') not in ('selling', 'drafts', 'sold', 'unsold', 'withdrawn', 'all') then raise exception 'api_listings:status'; end if;
  with mine as (
    select l.* from lots l
     where l.seller_id = u and not (l.status = 'cancelled' and l.withdrawn_at is null)
       and case p_status
             when 'selling' then l.status in ('scheduled', 'live', 'referred', 'offers')
             when 'drafts' then l.status = 'draft'
             when 'sold' then l.status = 'sold'
             when 'unsold' then l.status = 'passed'
             when 'withdrawn' then l.status = 'cancelled'
             else true end)
  select (select count(*) from mine),
         coalesce((select jsonb_agg(api_listing_doc(m) order by m.created_at desc, m.id desc)
                     from (select * from mine order by created_at desc, id desc offset (p_page - 1) * p_size limit p_size) m), '[]'::jsonb)
    into v_total, v_list;
  return jsonb_build_object('total', v_total, 'page', p_page, 'page_size', p_size, 'listings', v_list);
end $$;

-- One of their listings, with its photos (each address from the photo base) and its sales; null when it isn't theirs
create or replace function public.api_listing(p_id bigint, p_photo_base text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid()); l lots%rowtype;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_id and seller_id = u and not (status = 'cancelled' and withdrawn_at is null);
  if not found then return null; end if;
  return api_listing_doc(l) || jsonb_build_object(
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'position', ph.sort,
        'url', case when ph.path ~ '^(https?:|/)' then ph.path else p_photo_base || '/lot-photos/' || ph.path end) order by ph.sort)
      from lot_photos ph where ph.lot_id = l.id), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(i.id order by i.created_at) from invoices i where i.lot_id = l.id and i.pay_method = 'direct'), '[]'::jsonb));
end $$;

-- Their sales (each as the seller sees it on My listings: sale_contacts()), newest first; changed since a time
create or replace function public.api_sales(p_since timestamptz, p_limit int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object('sales', coalesce((
    select jsonb_agg(s.doc order by s.created_at desc)
      from (select i.created_at, jsonb_build_object('id', i.id, 'ref', i.ref, 'listing_id', i.lot_id, 'title', l.title, 'created_at', i.created_at,
                     'sold_via', i.sold_via, 'quantity', i.quantity, 'price', i.price) || coalesce(sale_contacts(i.id), '{}'::jsonb) as doc
              from invoices i join lots l on l.id = i.lot_id
             where l.seller_id = u and i.pay_method = 'direct' and not (i.status = 'cancelled' and i.cancelled_by is null)
               and (p_since is null or greatest(i.created_at, coalesce(i.delivery_at, i.created_at), coalesce(i.balance_paid_at, i.created_at),
                      coalesce(i.buyer_says_paid_at, i.created_at), coalesce(i.sent_at, i.created_at), coalesce(i.cancelled_at, i.created_at)) > p_since)
             order by i.created_at desc limit greatest(least(coalesce(p_limit, 50), 100), 1)) s), '[]'::jsonb));
end $$;

-- What's happened to their listings and sales, oldest first, after the last one the application has (the member's own
-- notifications about selling: those to My listings or the dealer dashboard, the seller's own kind, or about a listing
-- of theirs), a hundred at a time
create or replace function public.api_updates(p_after_at timestamptz, p_after_id uuid, p_limit int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u uuid := (select auth.uid()); v_list jsonb;
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'kind', x.kind, 'title', x.title, 'body', x.body,
           'link', x.link, 'listing_id', x.lot) order by x.created_at, x.id), '[]'::jsonb)
    into v_list
    from (select n.*, case when n.link ~ '^/lot/[0-9]{1,18}' then substring(n.link from '^/lot/([0-9]{1,18})')::bigint end as lot
            from notifications n
           where n.user_id = u
             and (p_after_at is null or (n.created_at, n.id) > (p_after_at, coalesce(p_after_id, '00000000-0000-0000-0000-000000000000'::uuid)))
           order by n.created_at, n.id) x
   where x.kind = 'seller' or x.link like '/sell/%' or x.link like '/dealer/%'
      or (x.lot is not null and exists (select 1 from lots l where l.id = x.lot and l.seller_id = u))
   limit greatest(least(coalesce(p_limit, 100), 100), 1);
  return jsonb_build_object('updates', v_list);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Our team: an application waiting is checked within two business days (the queue's "apiapp", for tech); approved,
--    declined, suspended or set going again, saying why, the business told
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_api_apps(p_status text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'apps', coalesce((select jsonb_agg(api_app_doc(a) || jsonb_build_object('owner', api_app_owner(a.owner_id))
        order by (a.status = 'waiting') desc, a.asked_at)
      from api_apps a where a.deleted_at is null and (coalesce(p_status, '') = '' or a.status = p_status)), '[]'::jsonb),
    'counts', coalesce((select jsonb_object_agg(s, n) from (select status s, count(*) n from api_apps where deleted_at is null group by status) x), '{}'::jsonb));
end $$;

create or replace function public.admin_api_app(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a api_apps%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from api_apps where id = p_id;
  if not found then raise exception 'api_app:we couldn''t find that application'; end if;
  return api_app_doc(a) || jsonb_build_object('owner', api_app_owner(a.owner_id), 'deleted', a.deleted_at is not null,
    'decided_note', a.decided_note,
    'decider', case when a.decided_by is not null then dealer_person(a.decided_by)->>'name' end,
    'writers', (select count(*) from api_grants g where g.app_id = a.id and 'write' = any(g.scopes)),
    'calls_hour', coalesce((select sum(g.hour_calls) from api_grants g where g.app_id = a.id and g.hour_start = date_trunc('hour', now())), 0));
end $$;

create or replace function public.admin_api_app_decide(p_id bigint, p_do text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a api_apps%rowtype; v_note text := btrim(coalesce(p_note, '')); v_title text; v_body text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) < 5 or char_length(v_note) > 300 then raise exception 'reason_needed'; end if;
  select * into a from api_apps where id = p_id and deleted_at is null for update;
  if not found then raise exception 'api_app:we couldn''t find that application'; end if;
  if p_do = 'approve' then
    if a.status <> 'waiting' then raise exception 'api_app:only an application waiting for us can be approved'; end if;
    update api_apps set status = 'approved', approved_at = coalesce(approved_at, now()), decided_at = now(), decided_by = (select auth.uid()),
      decided_note = v_note where id = a.id;
    v_title := 'Your API application is approved: ' || a.name;
    v_body := a.name || ' is approved. Business members can allow it now, from the address it sends them to.';
  elsif p_do = 'decline' then
    if a.status <> 'waiting' then raise exception 'api_app:only an application waiting for us can be declined'; end if;
    update api_apps set status = 'declined', decided_at = now(), decided_by = (select auth.uid()), decided_note = v_note where id = a.id;
    v_title := 'Your API application wasn''t approved: ' || a.name;
    v_body := 'We didn''t approve ' || a.name || ': ' || v_note || case when a.approved_at is not null
      then ' Members who allowed it before can''t use it until a change is approved.' else '' end
      || ' You can change it and send it to us again from API applications on My Tyrebiter.';
  elsif p_do = 'suspend' then
    if a.status = 'suspended' then raise exception 'api_app:that application is suspended already'; end if;
    update api_apps set status = 'suspended', decided_at = now(), decided_by = (select auth.uid()), decided_note = v_note where id = a.id;
    delete from api_grants where app_id = a.id;
    v_title := 'We''ve suspended your API application: ' || a.name;
    v_body := 'We''ve suspended ' || a.name || ': ' || v_note || ' Every member''s access through it has stopped. Contact us about it.';
  elsif p_do = 'reinstate' then
    if a.status <> 'suspended' then raise exception 'api_app:only a suspended application can be set going again'; end if;
    update api_apps set status = case when approved_at is not null then 'approved' else 'waiting' end, decided_at = now(),
      decided_by = (select auth.uid()), decided_note = v_note where id = a.id;
    v_title := 'Your API application can be used again: ' || a.name;
    v_body := a.name || ' isn''t suspended any more. Members who used it need to allow it again.';
  else
    raise exception 'api_app:choose approve, decline, suspend or set it going again';
  end if;
  perform queue_notice(a.owner_id, 'account', v_title, v_body, '/account/api', 'api-app:' || a.id || ':' || p_do || ':' || extract(epoch from now())::bigint);
  return admin_api_app(a.id);
end $$;

-- the queue (migration 137's, with API applications): kinds, roles and claims
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "make": 2, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1, "apiapp": 2}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'make', 'campaign', 'adcomplaint', 'invoicing', 'cashout', 'apiapp'));

create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"], "apiapp": ["tech"]}'::jsonb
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
    "health": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "security": [], "staff": []}'::jsonb
$$;

-- migration 137's queue_items(), with the API applications waiting for our team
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
  union all
  -- an API application waiting for our team (migration 140): checked within two business days, by tech
  select 'apiapp', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'apiapp')::int), a.owner_id,
         jsonb_build_object('name', a.name, 'website', a.website, 'access', case when 'write' = any(a.scopes) then 'write' else 'read' end,
           'changed', a.approved_at is not null, 'members', (select count(*) from api_grants g where g.app_id = a.id))
    from d, api_apps a join profiles o on o.id = a.owner_id
   where a.status = 'waiting' and a.deleted_at is null and o.deleted_at is null and not coalesce(o.suspended, false)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Access stops, as Trade Me's does: when the member changes their password, when their account is suspended or
--    deleted, or when they're no longer a business member; a deleted account's applications go too
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_forget_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.deleted_at is not null and old.deleted_at is null)
     or (coalesce(new.suspended, false) and not coalesce(old.suspended, false))
     or (new.membership is distinct from old.membership and new.membership is distinct from 'business') then
    delete from api_grants where user_id = new.id;
  end if;
  if new.deleted_at is not null and old.deleted_at is null then
    update api_apps set deleted_at = now() where owner_id = new.id and deleted_at is null;
    delete from api_grants where app_id in (select id from api_apps where owner_id = new.id);
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_api_forget on public.profiles;
create trigger zz_profile_api_forget after update of deleted_at, suspended, membership on public.profiles
  for each row execute function public.api_forget_member();

-- a new password (Supabase's sign-in, then our own: migration 70) stops every application the member allowed
create or replace function public.api_forget_password() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.encrypted_password is not null and new.encrypted_password is distinct from old.encrypted_password then
    delete from public.api_grants where user_id = new.id;
  end if;
  return new;
end $$;
-- (on any update, the function asking: a trigger naming the column would stop Supabase's own changes to its type)
drop trigger if exists zz_auth_users_api_forget on auth.users;
create trigger zz_auth_users_api_forget after update on auth.users
  for each row execute function public.api_forget_password();

create or replace function public.api_forget_own_password() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.password_hash is not null and new.password_hash is distinct from old.password_hash then
    delete from public.api_grants where user_id = new.user_id;
  end if;
  return new;
end $$;
drop trigger if exists zz_signin_api_forget on signin.accounts;
create trigger zz_signin_api_forget after update of password_hash on signin.accounts
  for each row execute function public.api_forget_own_password();

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Tidy-up (the API's clock, daily): codes and tokens that ran out, access unused for six months (Trade Me's), and a
--     deleted application's record two years on
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.api_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_idle interval := make_interval(days => (api_limits()->>'idle_days')::int); n_codes int; n_tokens int; n_grants int; n_apps int;
begin
  delete from api_codes where expires_at < now() - interval '1 day';
  get diagnostics n_codes = row_count;
  delete from api_tokens where (kind = 'access' and expires_at < now() - interval '1 day')
    or (kind = 'refresh' and (replaced_at < now() - interval '1 day' or coalesce(used_at, made_at) < now() - v_idle));
  get diagnostics n_tokens = row_count;
  delete from api_grants where coalesce(used_at, granted_at) < now() - v_idle;
  get diagnostics n_grants = row_count;
  delete from api_apps where deleted_at < now() - interval '2 years';
  get diagnostics n_apps = row_count;
  return jsonb_build_object('codes', n_codes, 'tokens', n_tokens, 'grants', n_grants, 'apps', n_apps);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Who can call what: the member's own pages, and our team's (each checks is_admin()); everything else the server's
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.api_limits() from public;
revoke all on function public.api_scopes() from public;
revoke all on function public.api_callback_ok(text) from public;
revoke all on function public.api_member_ok(uuid) from public, anon, authenticated;
revoke all on function public.api_app_usable(api_apps, uuid) from public, anon, authenticated;
revoke all on function public.api_app_owner(uuid) from public, anon, authenticated;
revoke all on function public.api_app_doc(api_apps) from public, anon, authenticated;
revoke all on function public.my_api() from public, anon;
revoke all on function public.api_app_save(jsonb) from public, anon;
revoke all on function public.api_app_secret(bigint, text, text) from public, anon;
revoke all on function public.api_app_delete(bigint) from public, anon;
revoke all on function public.api_grant_revoke(bigint) from public, anon;
revoke all on function public.api_authorise_view(text, text, text) from public, anon;
revoke all on function public.api_authorise(text, text, text, text, text, text, text[], text, text) from public, anon;
revoke all on function public.api_code_redeem(text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.api_token_refresh(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.api_token_revoke(text, text, text) from public, anon, authenticated;
revoke all on function public.api_token_check(text) from public, anon, authenticated;
revoke all on function public.api_listing_doc(lots) from public, anon, authenticated;
revoke all on function public.api_listings(text, int, int) from public, anon;
revoke all on function public.api_listing(bigint, text) from public, anon;
revoke all on function public.api_sales(timestamptz, int) from public, anon;
revoke all on function public.api_updates(timestamptz, uuid, int) from public, anon;
revoke all on function public.admin_api_apps(text) from public, anon;
revoke all on function public.admin_api_app(bigint) from public, anon;
revoke all on function public.admin_api_app_decide(bigint, text, text) from public, anon;
revoke all on function public.api_forget_member() from public, anon, authenticated;
revoke all on function public.api_forget_password() from public, anon, authenticated;
revoke all on function public.api_forget_own_password() from public, anon, authenticated;
revoke all on function public.api_prune() from public, anon, authenticated;
grant execute on function public.api_limits(), public.api_scopes(), public.api_callback_ok(text) to anon, authenticated, service_role;
grant execute on function public.my_api(), public.api_app_save(jsonb), public.api_app_secret(bigint, text, text), public.api_app_delete(bigint),
  public.api_grant_revoke(bigint), public.api_authorise_view(text, text, text), public.api_authorise(text, text, text, text, text, text, text[], text, text),
  public.api_listings(text, int, int), public.api_listing(bigint, text), public.api_sales(timestamptz, int), public.api_updates(timestamptz, uuid, int),
  public.admin_api_apps(text), public.admin_api_app(bigint), public.admin_api_app_decide(bigint, text, text) to authenticated, service_role;
grant execute on function public.api_member_ok(uuid), public.api_app_usable(api_apps, uuid), public.api_app_owner(uuid), public.api_app_doc(api_apps),
  public.api_code_redeem(text, text, text, text, text, text, text), public.api_token_refresh(text, text, text, text, text, text),
  public.api_token_revoke(text, text, text), public.api_token_check(text), public.api_listing_doc(lots), public.api_prune() to service_role;
