-- =====================================================================================================================
-- Migration 78: the leads inbox (register section 32; docs/ecosystem-plan.md, stage 2)
--
-- Rory (20 December 2026, "Next" after stock uploads): one place on the dealer dashboard where a business sees every
-- email a buyer sends it from a listing, and the questions asked on its listings, and keeps track of where each one is
-- up to. Trade Me sends a dealer the buyer's message and email address, and the dealer replies straight to them; its
-- DealerBase tracks the enquiries. So here:
--  - an email to a seller with a store is kept for its inbox as it was sent (the message, the buyer's first name, member
--    name and email: what the email already gives the seller), for 12 months;
--  - the business marks where each is up to (new, contacted, sold, no sale), keeps a private note, and replies from its
--    own email (Tyrebiter sends nothing on its behalf);
--  - questions stay as they are (answered on the listing, never who asked); the inbox counts the open ones;
--  - a buyer who deletes their account is taken out of every inbox; a business owner who deletes theirs loses its inbox.
-- Everything is read and written through the functions below, as the store's owner (dealer_owner()).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The inbox's emails
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.dealer_leads (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  seller_id uuid not null,
  lot_id bigint references public.lots(id) on delete set null,
  enquiry_id bigint unique references public.lot_enquiries(id) on delete set null,
  buyer_id uuid references public.profiles(id) on delete set null,
  -- as the seller's email had them
  first_name text check (first_name is null or char_length(first_name) <= 100),
  handle text check (handle is null or char_length(handle) <= 40),
  email text check (email is null or char_length(email) <= 254),
  message text not null default '' check (char_length(message) <= 2000),
  -- the listing as it was then (it can change, close or go)
  title text not null default '' check (char_length(title) <= 200),
  stock_ref text check (stock_ref is null or char_length(stock_ref) <= 40),
  -- where it's up to, the business's own
  status text not null default 'new' check (status in ('new', 'contacted', 'sold', 'lost')),
  note text check (note is null or char_length(note) <= 1000),
  read_at timestamptz,
  contacted_at timestamptz,
  status_at timestamptz,
  -- when the buyer deleted their account (their details and words taken out)
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dealer_leads_store on public.dealer_leads (store_id, id desc);
create index if not exists dealer_leads_store_status on public.dealer_leads (store_id, status, id desc);
create index if not exists dealer_leads_buyer on public.dealer_leads (buyer_id) where buyer_id is not null;
create index if not exists dealer_leads_seller on public.dealer_leads (seller_id);
create index if not exists dealer_leads_created on public.dealer_leads (created_at);
alter table public.dealer_leads enable row level security;
-- no policies: only the functions below read and write it
revoke all on public.dealer_leads from public, anon, authenticated;
grant select, insert, update, delete on public.dealer_leads to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. "Email the seller" (migration 64), now keeping the email for a business's inbox as it was sent
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.send_enquiry(p_lot bigint, p_message text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; p record; v_handle text; v_id bigint; v_store bigint;
  v_msg text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select coalesce(nullif(pr.email, ''), u.email) email, pr.first_name, pr.suspended into p
    from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  if not found or p.suspended then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' then
    raise exception 'enquiry_closed:it isn''t listed with an asking price now, so it can''t be emailed about';
  end if;
  if l.seller_id = v_uid then raise exception 'enquiry_own:it''s your own listing'; end if;
  if char_length(v_msg) < 10 then raise exception 'enquiry_short:write a little more (at least 10 characters)'; end if;
  if char_length(v_msg) > 2000 then raise exception 'enquiry_long:a message is up to 2,000 characters'; end if;
  if coalesce(p.email, '') = '' then raise exception 'enquiry_email:add your email address to your account first'; end if;
  if (select count(*) from lot_enquiries where lot_id = p_lot and buyer_id = v_uid and created_at > now() - interval '1 day') >= 3
     or not hit_rate_limit('enquiry:' || v_uid, 10, 3600) or not hit_rate_limit('enquiry-day:' || v_uid, 30, 86400) then
    raise exception 'enquiry_limit:that''s a lot of messages for now. Wait for the seller''s reply, or try again tomorrow';
  end if;
  insert into lot_enquiries (lot_id, buyer_id) values (p_lot, v_uid) returning id into v_id;
  select name into v_handle from member_names where user_id = v_uid;
  perform queue_notice(l.seller_id, 'seller', 'Message about your ' || l.title,
    enquiry_text(p.first_name, v_handle, p.email, l.title, l.id, v_msg),
    '/lot/' || l.id, 'enquiry:' || v_id, jsonb_build_object('reply_to', p.email));
  -- a business's inbox keeps it as the email has it (migration 78)
  select id into v_store from stores where owner_id = l.seller_id;
  if v_store is not null then
    insert into dealer_leads (store_id, seller_id, lot_id, enquiry_id, buyer_id, first_name, handle, email, message, title, stock_ref)
    values (v_store, l.seller_id, l.id, v_id, v_uid, left(nullif(btrim(coalesce(p.first_name, '')), ''), 100), left(v_handle, 40), left(p.email, 254),
            v_msg, left(l.title, 200), l.stock_ref);
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.send_enquiry(bigint, text) from public, anon;
grant execute on function public.send_enquiry(bigint, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The inbox, read and kept as its owner
-- ---------------------------------------------------------------------------------------------------------------------
-- One email in the list: who, which listing, the start of the message, where it's up to
create or replace function public.dealer_lead_line(d public.dealer_leads) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.id, 'lot', d.lot_id, 'title', d.title, 'stock_ref', d.stock_ref, 'first_name', d.first_name, 'handle', d.handle,
    'email', d.email, 'preview', left(btrim(regexp_replace(d.message, '\s+', ' ', 'g')), 160), 'status', d.status, 'read', d.read_at is not null,
    'noted', d.note is not null, 'deleted', d.deleted_at is not null, 'at', d.created_at)
$$;

-- How many emails are new, and how many questions are waiting for an answer (the dealer dashboard's menu)
create or replace function public.dealer_inbox_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint;
begin
  select id into v_store from stores where owner_id = v_uid;
  return jsonb_build_object(
    'new', (select count(*) from dealer_leads where store_id = v_store and status = 'new'),
    'questions', (select count(*) from lot_questions q join lots l on l.id = q.lot_id where l.seller_id = v_uid and q.status = 'open'));
end $$;

-- The emails, newest first: where they're up to (or all), found by a name, email, listing, stock number or words, 30 at
-- a time (p_before: the last one shown); with how many are at each step, and how many questions are waiting
create or replace function public.dealer_inbox(p_status text default null, p_q text default null, p_before bigint default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := lower(left(nullif(btrim(coalesce(p_q, '')), ''), 100)); v_rows jsonb; v_n int;
begin
  if p_status is not null and p_status not in ('new', 'contacted', 'sold', 'lost') then raise exception 'lead_status'; end if;
  select id into v_store from stores where owner_id = v_uid;
  select coalesce(jsonb_agg(dealer_lead_line(f.d) order by (f.d).id desc), '[]'::jsonb), count(*) into v_rows, v_n
    from (select d from dealer_leads d
           where d.store_id = v_store and (p_status is null or d.status = p_status) and (p_before is null or d.id < p_before)
             and (v_q is null or (v_q ~ '^[0-9]{1,15}$' and d.lot_id = v_q::bigint)
                  or position(v_q in lower(concat_ws(' ', d.first_name, d.handle, d.email, d.title, d.stock_ref, d.message))) > 0)
           order by d.id desc limit v_lim + 1) f;
  if v_n > v_lim then v_rows := v_rows - v_lim; end if;
  return jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'new', count(*) filter (where status = 'new'),
                 'contacted', count(*) filter (where status = 'contacted'), 'sold', count(*) filter (where status = 'sold'),
                 'lost', count(*) filter (where status = 'lost'))
                 from dealer_leads where store_id = v_store),
    'questions', (select count(*) from lot_questions q join lots l on l.id = q.lot_id where l.seller_id = v_uid and q.status = 'open'),
    'leads', v_rows, 'more', v_n > v_lim);
end $$;

-- One email in full, marked read: the message, the listing as it is now, and the same buyer's other emails to the business
create or replace function public.dealer_lead(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); d dealer_leads%rowtype;
begin
  select * into d from dealer_leads where id = p_id and seller_id = v_uid and store_id = (select id from stores where owner_id = v_uid);
  if not found then raise exception 'lead_gone'; end if;
  if d.read_at is null then update dealer_leads set read_at = now() where id = d.id returning * into d; end if;
  return dealer_lead_line(d) || jsonb_build_object('message', d.message, 'note', d.note, 'read_at', d.read_at, 'contacted_at', d.contacted_at,
    'status_at', d.status_at,
    'listing', (select jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'price', dealer_price_of(l),
                  'stock_ref', l.stock_ref, 'cover_path', l.cover_path)
                  from lots l where l.id = d.lot_id and l.seller_id = v_uid),
    'others', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'status', o.status, 'at', o.created_at) order by o.id desc)
                  from (select id, title, status, created_at from dealer_leads
                         where store_id = d.store_id and buyer_id = d.buyer_id and id <> d.id order by id desc limit 10) o), '[]'::jsonb));
end $$;

-- Where it's up to (p_status, or null to leave it) and the private note (p_note: '' takes it away, null leaves it)
create or replace function public.dealer_lead_update(p_id bigint, p_status text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); d dealer_leads%rowtype; v_note text := btrim(p_note);
begin
  select * into d from dealer_leads where id = p_id and seller_id = v_uid and store_id = (select id from stores where owner_id = v_uid) for update;
  if not found then raise exception 'lead_gone'; end if;
  if p_status is not null and p_status not in ('new', 'contacted', 'sold', 'lost') then raise exception 'lead_status'; end if;
  if v_note is not null and char_length(v_note) > 1000 then raise exception 'lead_note'; end if;
  update dealer_leads set
    status = coalesce(p_status, status),
    status_at = case when p_status is not null and p_status <> status then now() else status_at end,
    -- the first time it's moved on from new
    contacted_at = case when p_status is not null and p_status <> 'new' and contacted_at is null then now() else contacted_at end,
    note = case when p_note is null then note else nullif(v_note, '') end,
    read_at = coalesce(read_at, now()),
    updated_at = now()
  where id = d.id;
  return dealer_lead(d.id);
end $$;

-- The inbox as a spreadsheet (the database's own cells, as every spreadsheet here is), newest first
create or replace function public.dealer_leads_csv() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint;
begin
  select id into v_store from stores where owner_id = v_uid;
  return jsonb_build_object(
    'name', 'tyrebiter-leads-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Received', 'Listing', 'Stock number', 'Title', 'Name', 'Member name', 'Email', 'Message', 'Status', 'Note'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        to_char(d.created_at at time zone 'Australia/Brisbane', 'YYYY-MM-DD HH24:MI'), coalesce(d.lot_id::text, ''), coalesce(d.stock_ref, ''), d.title,
        case when d.deleted_at is not null then 'Deleted member' else coalesce(d.first_name, '') end, coalesce(d.handle, ''), coalesce(d.email, ''), d.message,
        case d.status when 'new' then 'New' when 'contacted' then 'Contacted' when 'sold' then 'Sold' else 'No sale' end, coalesce(d.note, ''))
        order by d.id desc) from dealer_leads d where d.store_id = v_store), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Kept for 12 months; a deleted account taken out
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_leads_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from dealer_leads where created_at < now() - interval '12 months';
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.dealer_leads_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- a buyer who deleted their account: their details and words come out of every inbox (the business keeps where it was up to)
  update dealer_leads set first_name = null, handle = null, email = null, message = '', deleted_at = now(), updated_at = now()
   where buyer_id = new.id and deleted_at is null;
  -- a business owner who deleted theirs: its inbox goes
  delete from dealer_leads where seller_id = new.id;
  return null;
end $$;
drop trigger if exists zz_profile_forget_leads on public.profiles;
create trigger zz_profile_forget_leads after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.dealer_leads_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who may run what: the owner their own inbox (as themselves), the server the tidy-up
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.dealer_lead_line(public.dealer_leads) from public, anon, authenticated;
revoke all on function public.dealer_leads_prune() from public, anon, authenticated;
revoke all on function public.dealer_leads_forget() from public, anon, authenticated;
grant execute on function public.dealer_lead_line(public.dealer_leads) to service_role;
grant execute on function public.dealer_leads_prune() to service_role;
revoke all on function public.dealer_inbox_counts() from public, anon;
revoke all on function public.dealer_inbox(text, text, bigint, int) from public, anon;
revoke all on function public.dealer_lead(bigint) from public, anon;
revoke all on function public.dealer_lead_update(bigint, text, text) from public, anon;
revoke all on function public.dealer_leads_csv() from public, anon;
grant execute on function public.dealer_inbox_counts() to authenticated, service_role;
grant execute on function public.dealer_inbox(text, text, bigint, int) to authenticated, service_role;
grant execute on function public.dealer_lead(bigint) to authenticated, service_role;
grant execute on function public.dealer_lead_update(bigint, text, text) to authenticated, service_role;
grant execute on function public.dealer_leads_csv() to authenticated, service_role;
