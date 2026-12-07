-- Feedback on every account, Trade Me style (Rory's decision, 7 December 2026; register section 26).
--
-- After a marketplace sale (an invoice paid directly to the seller) the buyer and the seller each rate the other once:
-- positive, neutral or negative, with a short comment. The other person can reply once. Feedback can be changed by the
-- person who left it within 30 days, and left up to 60 days after the sale. Anyone can see a member's feedback on
-- their profile and beside their listings; the comments name the trade (the listing's title), never the people
-- beyond their member names, and a buyer's member name is masked as bidders' are.
--
-- We don't take feedback down because it's negative. We take it down when it breaks the feedback rules (contact or
-- personal details, abuse, threats or discrimination, nothing to do with the trade, left to pressure someone, or a
-- court or tribunal says so), and the person it's about can report it: a report reaches our team, who decide within
-- 7 days. That's the accessible complaints mechanism the digital intermediary defence needs (Defamation Act 2005 (Qld)
-- s 31A, inserted by the Defamation and Other Legislation Amendment Act 2025, the Stage 2 model provisions).
--
-- Member names: chosen by the member, shown on their listings, profile and feedback. Never their real name unless
-- they choose it; never a phone number, email or anything that looks like our own staff.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Member names
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.member_names (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  name text not null check (name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,19}$' and name !~ '^[0-9._-]+$'),
  changed_at timestamptz not null default now()
);
create unique index if not exists member_names_lower on public.member_names (lower(name));
alter table public.member_names enable row level security;
drop policy if exists member_names_own on public.member_names;
create policy member_names_own on public.member_names for select using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Sets (or changes, once every 30 days) the caller's member name
create or replace function public.set_member_name(p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v text := trim(coalesce(p_name, '')); v_old record;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if v !~ '^[A-Za-z0-9][A-Za-z0-9._-]{2,19}$' or v ~ '^[0-9._-]+$' then
    raise exception 'bad_name:a member name is 3 to 20 letters, numbers, dots, dashes or underscores, starting with a letter or number';
  end if;
  if lower(v) ~ '(tyrebiter|admin|staff|support|official|moderator|help)' then raise exception 'reserved_name:that name is kept for Tyrebiter''s own team'; end if;
  if regexp_replace(v, '[^0-9]', '', 'g') ~ '\d{6,}' then raise exception 'bad_name:a member name can''t include a phone number'; end if;
  select * into v_old from member_names where user_id = v_uid;
  if found then
    if v_old.name = v then return v; end if;
    if v_old.changed_at > now() - interval '30 days' then raise exception 'name_recent:you can change your member name once every 30 days'; end if;
  end if;
  if exists (select 1 from member_names where lower(name) = lower(v) and user_id <> v_uid) then raise exception 'name_taken:that member name is taken'; end if;
  insert into member_names (user_id, name) values (v_uid, v)
    on conflict (user_id) do update set name = excluded.name, changed_at = now();
  return v;
end $$;

-- "tr***y": a member name shown the way bidder names are, for a buyer in someone else's feedback
create or replace function public.mask_member_name(p text) returns text
language sql immutable as $$
  select case when p is null or char_length(p) < 3 then 'A member' else left(p, 2) || '***' || right(p, 1) end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Feedback
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.member_feedback (
  id bigint generated always as identity primary key,
  invoice_id uuid not null references public.invoices(id),
  lot_id bigint not null references public.lots(id),
  from_id uuid not null references public.profiles(id),
  to_id uuid not null references public.profiles(id),
  from_role text not null check (from_role in ('buyer', 'seller')),        -- who left it, in the trade
  rating text not null check (rating in ('positive', 'neutral', 'negative')),
  comment text not null check (char_length(comment) between 3 and 280),
  reply text check (char_length(reply) between 1 and 280),
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  reported_at timestamptz,
  report_note text check (char_length(report_note) <= 1000),
  report_done_at timestamptz,
  removed_at timestamptz,
  removed_reason text,
  removed_by uuid,
  unique (invoice_id, from_id)
);
create index if not exists member_feedback_to on public.member_feedback (to_id, created_at desc) where removed_at is null;
create index if not exists member_feedback_reported on public.member_feedback (reported_at) where reported_at is not null and report_done_at is null;
alter table public.member_feedback enable row level security;
drop policy if exists member_feedback_mine on public.member_feedback;
create policy member_feedback_mine on public.member_feedback for select
  using (from_id = (select auth.uid()) or to_id = (select auth.uid()) or (select public.is_admin()));
drop trigger if exists zz_audit_admin on public.member_feedback;
create trigger zz_audit_admin after insert or update or delete on public.member_feedback for each row execute function public.audit_admin_write('id');

-- Contact details stay out of everything members write in public (feedback, replies, subtitles)
create or replace function public.has_contact_details(p text) returns boolean
language sql immutable as $$
  select coalesce(p, '') ~* '(@|https?://|www\.|\.com\b|\.au\b)' or regexp_replace(coalesce(p, ''), '[\s().+-]', '', 'g') ~ '\d{8,}'
$$;

-- The buyer or the seller of a marketplace sale rates the other: once each, up to 60 days after the sale, and changes
-- it within 30 days of leaving it
create or replace function public.leave_feedback(p_invoice uuid, p_rating text, p_comment text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); i record; v_to uuid; v_role text; v_id bigint; v_old record;
  v_comment text := regexp_replace(trim(coalesce(p_comment, '')), '\s+', ' ', 'g');
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select inv.id, inv.buyer_id, inv.pay_method, inv.created_at, l.seller_id, l.id lot_id, l.title
    into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.pay_method <> 'direct' or v_uid not in (i.buyer_id, i.seller_id) then raise exception 'not_found'; end if;
  if v_uid = i.buyer_id then v_to := i.seller_id; v_role := 'buyer'; else v_to := i.buyer_id; v_role := 'seller'; end if;
  if p_rating not in ('positive', 'neutral', 'negative') then raise exception 'bad_rating'; end if;
  if char_length(v_comment) < 3 or char_length(v_comment) > 280 then raise exception 'bad_comment:say a few words about the trade (up to 280 characters)'; end if;
  if has_contact_details(v_comment) then raise exception 'no_contact_details:feedback can''t include a phone number, email or website'; end if;
  select * into v_old from member_feedback where invoice_id = p_invoice and from_id = v_uid;
  if found then
    if v_old.removed_at is not null then raise exception 'feedback_removed'; end if;
    if v_old.created_at < now() - interval '30 days' then raise exception 'feedback_final:feedback can be changed for 30 days after it''s left'; end if;
    update member_feedback set rating = p_rating, comment = v_comment, edited_at = now() where id = v_old.id;
    return v_old.id;
  end if;
  if i.created_at < now() - interval '60 days' then raise exception 'feedback_closed:feedback can be left for 60 days after the sale'; end if;
  insert into member_feedback (invoice_id, lot_id, from_id, to_id, from_role, rating, comment)
  values (p_invoice, i.lot_id, v_uid, v_to, v_role, p_rating, v_comment) returning id into v_id;
  perform queue_notice(v_to, 'account', 'New feedback from your ' || v_role,
    'Your ' || v_role || ' left ' || p_rating || ' feedback about the ' || i.title || '. You can reply once, and report it if it breaks the feedback rules.',
    case when v_role = 'buyer' then '/sell/dashboard?tab=sold' else '/account/invoices/' || p_invoice end, 'feedback:' || v_id);
  return v_id;
end $$;

-- The person it's about replies, once
create or replace function public.reply_feedback(p_id bigint, p_reply text) returns boolean
language plpgsql security definer set search_path = public as $$
declare f record; v text := regexp_replace(trim(coalesce(p_reply, '')), '\s+', ' ', 'g');
begin
  select * into f from member_feedback where id = p_id;
  if not found or f.to_id is distinct from (select auth.uid()) or f.removed_at is not null then raise exception 'not_found'; end if;
  if f.reply is not null then raise exception 'already_replied:you''ve replied to this feedback'; end if;
  if char_length(v) < 1 or char_length(v) > 280 then raise exception 'bad_reply:a reply is up to 280 characters'; end if;
  if has_contact_details(v) then raise exception 'no_contact_details:a reply can''t include a phone number, email or website'; end if;
  update member_feedback set reply = v, replied_at = now() where id = p_id;
  return true;
end $$;

-- The person it's about reports it: our team decides within 7 days
create or replace function public.report_feedback(p_id bigint, p_note text) returns boolean
language plpgsql security definer set search_path = public as $$
declare f record; v text := left(trim(coalesce(p_note, '')), 1000);
begin
  select * into f from member_feedback where id = p_id;
  if not found or f.to_id is distinct from (select auth.uid()) or f.removed_at is not null then raise exception 'not_found'; end if;
  if f.reported_at is not null then return true; end if;
  if char_length(v) < 10 then raise exception 'bad_note:tell us which rule it breaks, and why (at least a sentence)'; end if;
  update member_feedback set reported_at = now(), report_note = v where id = p_id;
  perform queue_staff_email(f.lot_id, 'Feedback reported (decide within 7 days)',
    'A member has reported feedback about them as breaking the feedback rules: "' || f.comment || '"' || chr(10) || chr(10) || 'Their report: ' || v,
    '/admin/feedback', 'feedback-report:' || p_id);
  return true;
end $$;

-- Our team: take it down (with the reason, which both people are told) or keep it (the report is answered either way)
create or replace function public.admin_feedback(p_id bigint, p_action text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare f record; v text := trim(coalesce(p_note, ''));
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select * into f from member_feedback where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if p_action = 'remove' then
    if char_length(v) < 5 then raise exception 'reason_needed:say which feedback rule it broke'; end if;
    update member_feedback set removed_at = now(), removed_reason = v, removed_by = (select auth.uid()), report_done_at = coalesce(report_done_at, now()) where id = p_id;
    perform queue_notice(f.from_id, 'account', 'We took down your feedback', 'We took down feedback you left because it broke our feedback rules: ' || v, '/help#h-feedback', 'feedback-removed-from:' || p_id);
    perform queue_notice(f.to_id, 'account', 'Feedback about you was taken down', 'We took down feedback about you because it broke our feedback rules: ' || v, '/help#h-feedback', 'feedback-removed-to:' || p_id);
  elsif p_action = 'keep' then
    update member_feedback set report_done_at = now() where id = p_id;
    if f.reported_at is not null then
      perform queue_notice(f.to_id, 'account', 'About the feedback you reported', 'We''ve looked at the feedback you reported and it stays up: it doesn''t break our feedback rules.'
        || case when v <> '' then ' ' || v else '' end || ' You can reply to it if you haven''t yet.', '/help#h-feedback', 'feedback-kept:' || p_id);
    end if;
  else raise exception 'bad_action';
  end if;
  return true;
end $$;

-- A member's record, in numbers: what anyone sees beside their name
create or replace function public.feedback_summary(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'positive', count(*) filter (where rating = 'positive'), 'neutral', count(*) filter (where rating = 'neutral'),
    'negative', count(*) filter (where rating = 'negative'), 'total', count(*),
    'percent', case when count(*) filter (where rating <> 'neutral') = 0 then null
                    else round(100.0 * count(*) filter (where rating = 'positive') / count(*) filter (where rating <> 'neutral'))::int end)
  from member_feedback where to_id = p_user and removed_at is null
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What anyone can see
-- ---------------------------------------------------------------------------------------------------------------------
-- A member's profile by their member name: since when, verified, their record, their feedback (newest first), and their
-- live listings. A buyer's name in feedback is masked.
create or replace function public.member_profile(p_name text, p_limit int default 20, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m record;
begin
  select n.user_id, n.name, p.created_at, p.id_status, p.mobile_verified, p.suspended into m
    from member_names n join profiles p on p.id = n.user_id where lower(n.name) = lower(trim(coalesce(p_name, '')));
  if not found then return null; end if;
  return jsonb_build_object(
    'name', m.name, 'since', m.created_at, 'id_verified', m.id_status = 'verified', 'mobile_verified', m.mobile_verified, 'suspended', m.suspended,
    'summary', feedback_summary(m.user_id),
    'feedback', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select f.id, f.rating, f.comment, f.reply, f.replied_at, f.created_at, f.edited_at, f.from_role, l.title lot_title,
               case when f.from_role = 'buyer' then mask_member_name(n2.name) else coalesce(n2.name, 'A member') end from_name
          from member_feedback f join lots l on l.id = f.lot_id left join member_names n2 on n2.user_id = f.from_id
         where f.to_id = m.user_id and f.removed_at is null
         order by f.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50) offset least(greatest(coalesce(p_offset, 0), 0), 5000)) x), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(l.id order by l.ends_at) from lots l
        where l.seller_id = m.user_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb));
end $$;

-- The seller beside a marketplace listing: their member name and record (never on an agent listing, whose seller
-- stays private)
create or replace function public.lot_seller_card(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when l.id is null or coalesce(l.fees->>'pay_mode', '') <> 'direct' or l.seller_id is null
              or l.status not in ('live', 'referred', 'offers', 'sold', 'passed') then null
    else jsonb_build_object('name', n.name, 'since', p.created_at, 'id_verified', p.id_status = 'verified', 'business', l.seller_type = 'business',
      'summary', feedback_summary(l.seller_id)) end
  from lots l left join member_names n on n.user_id = l.seller_id left join profiles p on p.id = l.seller_id
  where l.id = p_lot
$$;

-- What a buyer or seller sees on their own sale: the feedback each has left the other
create or replace function public.sale_feedback(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid());
begin
  select inv.id, inv.buyer_id, inv.pay_method, inv.created_at, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.pay_method <> 'direct' or (me not in (i.buyer_id, i.seller_id) and not is_admin()) then return null; end if;
  return jsonb_build_object(
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' end,
    'open_until', i.created_at + interval '60 days', 'has_name', exists (select 1 from member_names where user_id = me),
    'mine', (select to_jsonb(f) - 'report_note' - 'removed_by' from member_feedback f where f.invoice_id = p_invoice and f.from_id = me),
    'theirs', (select to_jsonb(f) - 'report_note' - 'removed_by' from member_feedback f where f.invoice_id = p_invoice and f.to_id = me));
end $$;

-- The seller's side, from their dashboard: the latest sale of their listing (paid, or one that fell through) and its
-- feedback both ways
create or replace function public.seller_lot_feedback(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v record;
begin
  if not exists (select 1 from lots where id = p_lot and seller_id = (select auth.uid())) then return null; end if;
  select id, status into v from invoices where lot_id = p_lot and pay_method = 'direct' order by created_at desc limit 1;
  if not found or v.status not in ('paid', 'cancelled') then return null; end if;
  return jsonb_build_object('invoice', v.id, 'status', v.status, 'view', sale_feedback(v.id));
end $$;

-- After the seller confirms they've been paid, both are asked for feedback
create or replace function public.market_feedback_ask() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_seller uuid; v_title text;
begin
  if new.pay_method = 'direct' and new.status = 'paid' and old.status is distinct from 'paid' then
    select seller_id, title into v_seller, v_title from lots where id = new.lot_id;
    perform queue_notice(new.buyer_id, 'account', 'How did it go?', 'Leave feedback for the seller of the ' || v_title || ': it helps everyone who trades with them next.',
      '/account/invoices/' || new.id, 'feedback-ask-buyer:' || new.id);
    if v_seller is not null then
      perform queue_notice(v_seller, 'seller', 'How did it go?', 'Leave feedback for the buyer of the ' || v_title || ': it helps everyone who trades with them next.',
        '/sell/dashboard?tab=sold', 'feedback-ask-seller:' || new.id);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists market_feedback_ask on public.invoices;
create trigger market_feedback_ask after update of status on public.invoices for each row execute function public.market_feedback_ask();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who can call what (member_profile and lot_seller_card are public; add them to the allowlist)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card']
$$;
revoke all on function public.set_member_name(text) from public, anon;
grant execute on function public.set_member_name(text) to authenticated, service_role;
revoke all on function public.leave_feedback(uuid, text, text) from public, anon;
grant execute on function public.leave_feedback(uuid, text, text) to authenticated, service_role;
revoke all on function public.reply_feedback(bigint, text) from public, anon;
grant execute on function public.reply_feedback(bigint, text) to authenticated, service_role;
revoke all on function public.report_feedback(bigint, text) from public, anon;
grant execute on function public.report_feedback(bigint, text) to authenticated, service_role;
revoke all on function public.admin_feedback(bigint, text, text) from public, anon;
grant execute on function public.admin_feedback(bigint, text, text) to authenticated, service_role;
revoke all on function public.feedback_summary(uuid) from public, anon, authenticated;
grant execute on function public.feedback_summary(uuid) to service_role;
revoke all on function public.sale_feedback(uuid) from public, anon;
grant execute on function public.sale_feedback(uuid) to authenticated, service_role;
revoke all on function public.seller_lot_feedback(bigint) from public, anon;
grant execute on function public.seller_lot_feedback(bigint) to authenticated, service_role;
revoke all on function public.market_feedback_ask() from public, anon, authenticated;
grant execute on function public.member_profile(text, int, int) to anon, authenticated, service_role;
grant execute on function public.lot_seller_card(bigint) to anon, authenticated, service_role;
