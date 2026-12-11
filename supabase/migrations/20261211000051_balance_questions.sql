-- Tyrebiter the Trade Me way, part 2 (Rory, 11 December 2026; register section 27).
--
--  1. me() tells the website and the app the member's balance and whether they're authenticated; on the marketplace
--     "ready to bid" (payment_ok) means authenticated.
--  2. Questions go to the seller, the Trade Me way: an authenticated member asks on a live listing, the seller is told,
--     the seller answers, and the answer is public on the listing (the asker is told). No phone numbers, emails or
--     websites either way. Our team can still hide one. The agent model keeps its own way (questions to our team).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. me()
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'is_creator', exists (select 1 from creators c where c.user_id = p.id),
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
-- 2. Questions to the seller
-- ---------------------------------------------------------------------------------------------------------------------
create index if not exists questions_lot_all on public.lot_questions (lot_id, created_at);

-- the seller reads the questions on their own listings
drop policy if exists questions_read on public.lot_questions;
create policy questions_read on public.lot_questions for select using (
  (public and status = 'answered') or user_id = (select auth.uid()) or (select public.is_admin())
  or exists (select 1 from public.lots l where l.id = lot_id and l.seller_id = (select auth.uid())));

create or replace function public.ask_question(p_lot bigint, p_question text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; v_q text := left(trim(coalesce(p_question, '')), 600); v_id uuid;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status not in ('live', 'scheduled') then raise exception 'lot_not_found'; end if;
  if l.seller_id = v_uid then raise exception 'own_listing'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  if platform_mode() and not is_authenticated(v_uid) then raise exception 'not_authenticated'; end if;
  if char_length(v_q) < 8 then raise exception 'question_short'; end if;
  if platform_mode() and has_contact_details(v_q) then
    raise exception 'no_contact_details:a question can''t include a phone number, email or website';
  end if;
  if (select count(*) from lot_questions where user_id = v_uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'question_busy';
  end if;
  insert into lot_questions (lot_id, user_id, question) values (p_lot, v_uid, v_q) returning id into v_id;
  if platform_mode() and l.seller_id is not null then
    perform queue_notice(l.seller_id, 'question', 'New question: ' || left(l.title, 80), left(v_q, 280),
      '/sell/dashboard#questions', 'question:' || v_id);
  end if;
  return v_id;
end $$;

create or replace function public.seller_answer_question(p_id uuid, p_answer text) returns void
language plpgsql security definer set search_path = public as $$
declare q lot_questions%rowtype; l lots%rowtype; v_a text := left(trim(coalesce(p_answer, '')), 2000);
begin
  select * into q from lot_questions where id = p_id for update;
  if not found then raise exception 'question_not_found'; end if;
  select * into l from lots where id = q.lot_id;
  if l.seller_id is null or l.seller_id is distinct from auth.uid() then raise exception 'question_not_found'; end if;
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
end $$;

-- The seller's questions: open ones first, then the last 30 days' answers
create or replace function public.seller_questions() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'lot_id', q.lot_id, 'title', l.title, 'question', q.question,
           'answer', q.answer, 'status', q.status, 'at', q.created_at, 'answered_at', q.answered_at)
           order by (q.status = 'open') desc, q.created_at desc), '[]'::jsonb)
    from lot_questions q join lots l on l.id = q.lot_id
   where l.seller_id = auth.uid() and q.status <> 'hidden'
     and (q.status = 'open' or q.answered_at > now() - interval '30 days')
$$;

revoke execute on function public.ask_question(bigint, text) from public, anon;
revoke execute on function public.seller_answer_question(uuid, text) from public, anon;
revoke execute on function public.seller_questions() from public, anon;
grant execute on function public.ask_question(bigint, text) to authenticated, service_role;
grant execute on function public.seller_answer_question(uuid, text) to authenticated, service_role;
grant execute on function public.seller_questions() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Stores: the one-off setup fee on the first payment (Trade Me's NZ$399 setup, $327 + GST), shown on its own line
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_payments add column if not exists setup numeric(12,2) not null default 0 check (setup >= 0);
