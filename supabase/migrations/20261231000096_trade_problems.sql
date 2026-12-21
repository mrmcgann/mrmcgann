-- Problems with a trade: cancelling one that isn't sent, and dispute reports (migration 96; register section 50)
--
-- Rory (22 December 2026): "The cancel after a week of shipping do the same as Trademe and then do the dispute report".
-- Trade Me (Help, "Problems with a trade"): "If a seller doesn't ship an item within a week of receiving payment, the
-- buyer can cancel the trade"; when a trade isn't going ahead the seller refunds the full amount, back to where it came
-- from ("Trade issue FAQ", "Buyer refunds"). Its dispute report ("File a dispute report"): when a buyer and a seller
-- can't sort out a problem with a purchase (it hasn't arrived 7 days after paying, it isn't as described, it's faulty, a
-- refund hasn't come), the buyer files one within 30 days of the purchase, saying what happened and what they've done,
-- with photos and screenshots; the seller is emailed and gives their side; if they can't agree, Trade Me's team looks at
-- it within 5 days and works with both. Here, where buyers pay sellers directly and the money never comes to us:
--   1. the buyer cancels a shipped sale that isn't marked as sent a week (5 business days on the seller's clock) after
--      the seller confirmed the payment, or after the listing's own handling time when that's longer
--      (buyer_cancel_unsent()); the seller refunds the full amount straight away, to the account it came from, and says
--      so (seller_mark_refunded()); what was bought doesn't go back on sale (the seller hasn't shown they still have it),
--      the listing can be relisted, and any success fee comes back (parts_success_refund, as for any cancelled sale);
--   2. the dispute report: trade_disputes, what each side says (trade_dispute_messages) and the pictures sent with it
--      (trade_dispute_pictures: kept here, never in the public media bucket, and shown only to the two members and our
--      team), the buyer's within 30 days of the purchase (or of the sale being cancelled); the seller is told and
--      answers; our team looks at it within 5 business days if it isn't sorted, writes to either side, and closes it
--      with what happened (cancelling the sale, closing the seller's account); kept 2 years after it's closed.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Who cancelled a sale, and the seller's word that they've refunded it
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.invoices add column if not exists cancelled_by text;
alter table public.invoices add column if not exists seller_refunded_at timestamptz;
do $$ begin
  alter table public.invoices add constraint invoices_cancelled_by check (cancelled_by in ('buyer', 'seller', 'staff'));
exception when duplicate_object then null; end $$;

-- the first day (on the seller's clock) the buyer can cancel a shipped sale that isn't marked as sent: the day after a
-- week (5 business days) from the seller confirming the payment, or after the listing's handling time when that's later
create or replace function public.ship_cancel_from(p_send_by date, p_paid timestamptz, p_state text) returns date
language sql stable set search_path = public as $$
  select greatest(p_send_by, ship_sent_by(p_paid, ship_week_days(), null, p_state)) + 1
$$;

-- whether the buyer can cancel it now: paid, being sent, not marked as sent, and on or after that day
create or replace function public.ship_cancel_open(p_status text, p_kind text, p_sent_at timestamptz, p_from date, p_state text,
  p_now timestamptz default now()) returns boolean
language sql stable set search_path = public as $$
  select coalesce(p_status = 'paid' and coalesce(p_kind, 'pickup') in ('free', 'ship', 'combine', 'later') and p_sent_at is null
     and p_from is not null and (p_now at time zone state_tz(p_state))::date >= p_from, false)
$$;

-- what the sale was, in a sentence: "the Narva LED work light" or "2 × Narva LED work light"
create or replace function public.trade_what(p_title text, p_quantity int) returns text
language sql immutable set search_path = public as $$
  select case when coalesce(p_quantity, 1) > 1 then p_quantity || ' × ' || p_title else 'the ' || p_title end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Cancelling a sale: the sale, and what happens to the listing (server only)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.trade_cancel_core(p_invoice uuid, p_by text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i invoices%rowtype; l lots%rowtype; v_listing text;
begin
  select * into i from invoices where id = p_invoice for update;
  if not found then raise exception 'not_found'; end if;
  if i.status = 'cancelled' then return jsonb_build_object('cancelled', false); end if;
  select * into l from lots where id = i.lot_id for update;
  update invoices set status = 'cancelled', cancel_reason = p_reason, cancelled_at = now(), cancelled_by = p_by where id = p_invoice;
  if l.method = 'buynow' then
    if l.status = 'live' then
      -- still selling: what they bought comes off the listing, neither sold nor for sale (the seller hasn't shown they
      -- still have it); the rest stays as it was
      update lots set quantity = greatest(quantity - i.quantity, quantity_sold - i.quantity + 1, 1),
          quantity_sold = greatest(quantity_sold - i.quantity, 0), updated_at = now()
       where id = l.id;
      v_listing := 'live';
    else
      -- closed: it's left over, to relist with anything else left (admin_failed_sale()'s way)
      update lots set quantity_sold = greatest(quantity_sold - i.quantity, 0),
          status = case when status = 'sold' and quantity_sold - i.quantity <= 0 then 'passed' else status end,
          notified_status = case when status = 'sold' and quantity_sold - i.quantity <= 0 then 'passed' else notified_status end,
          sold_price = case when status = 'sold' and quantity_sold - i.quantity <= 0 then null else sold_price end,
          sold_via = case when status = 'sold' and quantity_sold - i.quantity <= 0 then null else sold_via end, updated_at = now()
       where id = l.id;
      v_listing := 'left';
    end if;
  elsif l.status = 'sold' then
    -- one item: it didn't sell after all, so it can be relisted (free within the first 90 days: seller_relist()); a
    -- passed listing with a sale gets no "passed in" notices (queue_status_notices())
    update lots set status = 'passed', updated_at = now() where id = l.id;
    v_listing := 'unsold';
  end if;
  return jsonb_build_object('cancelled', true, 'listing', v_listing);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The buyer cancels a sale that isn't sent, and the seller refunds it
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.buyer_cancel_unsent(p_invoice uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i record; v_from date; v_what text; v_money text; r jsonb;
begin
  select inv.*, l.title, l.seller_id, l.state lot_state into i
    from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or i.buyer_id is distinct from (select auth.uid()) or i.pay_method is distinct from 'direct' then raise exception 'not_found'; end if;
  if i.status = 'cancelled' then raise exception 'trade_cancel:this sale is already cancelled'; end if;
  if coalesce(i.delivery->>'kind', 'pickup') not in ('free', 'ship', 'combine', 'later') then
    raise exception 'trade_cancel:only something being sent to you can be cancelled here. For a pick-up, talk to the seller, or file a dispute report';
  end if;
  if i.status <> 'paid' then
    raise exception 'trade_cancel:the seller hasn''t confirmed your payment yet. If you''ve paid and they don''t, file a dispute report';
  end if;
  if i.sent_at is not null then
    raise exception 'trade_cancel:the seller has marked it as sent, so it can''t be cancelled. If it hasn''t arrived 7 days after you paid, file a dispute report';
  end if;
  v_from := ship_cancel_from(i.send_by, i.balance_paid_at, i.lot_state);
  if not ship_cancel_open(i.status, i.delivery->>'kind', i.sent_at, v_from, i.lot_state) then
    raise exception 'trade_cancel:you can cancel it from %, if it hasn''t been sent by then', to_char(v_from, 'FMDay FMDD FMMonth');
  end if;
  r := trade_cancel_core(p_invoice, 'buyer', 'not_sent');
  v_what := trade_what(i.title, i.quantity);
  v_money := billing_money(i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end);
  perform queue_seller_notice(i.lot_id, 'Your buyer cancelled: ' || v_what,
    'They cancelled the sale because it wasn''t marked as sent within a week of their payment. Refund them the full ' || v_money
    || ' straight away, only to the account it came from, then tell them in My listings that you have. If it was already on its way, '
    || 'contact your buyer and us straight away, with its tracking number.',
    '/sell/dashboard', 'trade-cancelled:' || p_invoice);
  perform queue_notice(i.buyer_id, 'account', 'You''ve cancelled: ' || v_what,
    'We''ve told the seller to refund your ' || v_money || ' straight away. If it isn''t back with you within 2 business days, '
    || 'file a dispute report from your purchase page and our team will step in.',
    '/account/invoices/' || p_invoice, 'trade-cancel-done:' || p_invoice);
  return r || jsonb_build_object('refund', v_money);
end $$;

create or replace function public.seller_mark_refunded(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) then raise exception 'not_found'; end if;
  if i.pay_method is distinct from 'direct' or i.status <> 'cancelled' or i.cancelled_by is null then
    raise exception 'trade_refund:only a sale that''s been cancelled is refunded here';
  end if;
  if i.balance_paid_at is null and i.buyer_says_paid_at is null then
    raise exception 'trade_refund:your buyer hadn''t paid for this one, so there''s nothing to refund';
  end if;
  if i.seller_refunded_at is not null then return false; end if;
  update invoices set seller_refunded_at = now() where id = p_invoice;
  perform queue_notice(i.buyer_id, 'account', 'The seller says they''ve refunded you: ' || trade_what(i.title, i.quantity),
    'They say they''ve sent back your ' || billing_money(i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end)
    || '. Check your bank account: if it isn''t there within 2 business days, file a dispute report from your purchase page.',
    '/account/invoices/' || p_invoice, 'trade-refunded:' || p_invoice);
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Dispute reports: the report, what each side says, and its pictures (all server only: read through the functions)
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.trade_disputes (
  id bigint generated always as identity primary key,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  lot_id bigint not null references public.lots(id) on delete cascade,
  buyer_id uuid not null,
  seller_id uuid not null,
  reason text not null check (reason in ('not_arrived', 'not_as_described', 'faulty', 'cant_arrange', 'no_refund', 'other')),
  status text not null default 'open' check (status in ('open', 'closed')),
  outcome text check (outcome in ('sorted', 'refunded', 'sent', 'no_action', 'unresolved')),
  outcome_note text,
  closed_by uuid,
  closed_at timestamptz,
  sale_cancelled boolean not null default false,
  account_closed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'open') = (closed_at is null))
);
create unique index if not exists trade_disputes_open on public.trade_disputes (invoice_id) where status = 'open';
create index if not exists trade_disputes_status on public.trade_disputes (status, created_at);
create index if not exists trade_disputes_buyer on public.trade_disputes (buyer_id);
create index if not exists trade_disputes_seller on public.trade_disputes (seller_id);
create index if not exists trade_disputes_invoice on public.trade_disputes (invoice_id);

create table if not exists public.trade_dispute_messages (
  id bigint generated always as identity primary key,
  dispute_id bigint not null references public.trade_disputes(id) on delete cascade,
  author uuid,
  role text not null check (role in ('buyer', 'seller', 'staff')),
  -- our team can write to one side only; the buyer and the seller write to both
  to_whom text not null default 'both' check (to_whom in ('both', 'buyer', 'seller')),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists trade_dispute_messages_dispute on public.trade_dispute_messages (dispute_id, id);

create table if not exists public.trade_dispute_pictures (
  id bigint generated always as identity primary key,
  dispute_id bigint not null references public.trade_disputes(id) on delete cascade,
  message_id bigint not null references public.trade_dispute_messages(id) on delete cascade,
  author uuid not null,
  bytes bytea not null check (octet_length(bytes) between 100 and 2097152),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  width int not null check (width between 50 and 10000),
  height int not null check (height between 50 and 10000),
  created_at timestamptz not null default now()
);
create index if not exists trade_dispute_pictures_message on public.trade_dispute_pictures (message_id, id);
create index if not exists trade_dispute_pictures_dispute on public.trade_dispute_pictures (dispute_id);

alter table public.trade_disputes enable row level security;
alter table public.trade_dispute_messages enable row level security;
alter table public.trade_dispute_pictures enable row level security;
revoke all on public.trade_disputes, public.trade_dispute_messages, public.trade_dispute_pictures from public, anon, authenticated;
grant all on public.trade_disputes, public.trade_dispute_messages, public.trade_dispute_pictures to service_role;

-- the limits (DISPUTE_LIMITS in src/lib/disputes.ts says the same): what's said, the pictures, the days to file one
create or replace function public.dispute_limits() returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('reportMin', 20, 'max', 2000, 'replyMin', 2, 'messages', 60, 'pictures', 5, 'picturesAll', 20,
    'pictureBytes', 2097152, 'days', 30, 'arriveDays', 7, 'answerDays', 2, 'reviewDays', 5, 'keepYears', 2)
$$;

-- what the buyer says is wrong, as the seller is told it (DISPUTE_REASONS' "said" in src/lib/disputes.ts)
create or replace function public.dispute_reason_words(p_reason text) returns text
language sql immutable set search_path = public as $$
  select case p_reason when 'not_arrived' then 'it hasn''t arrived'
                       when 'not_as_described' then 'it isn''t as described'
                       when 'faulty' then 'it''s faulty'
                       when 'cant_arrange' then 'they can''t arrange shipping or pick-up with you'
                       when 'no_refund' then 'they haven''t been refunded for the sale that was cancelled'
                       else 'there''s a problem with the sale' end
$$;

-- how a report ended, as both are told it (DISPUTE_OUTCOMES in src/lib/disputes.ts)
create or replace function public.dispute_outcome_words(p_outcome text) returns text
language sql immutable set search_path = public as $$
  select case p_outcome when 'sorted' then 'It''s been sorted out between the buyer and the seller.'
                        when 'refunded' then 'The seller has refunded the buyer.'
                        when 'sent' then 'The seller has shown it was sent.'
                        when 'no_action' then 'We''ve looked at both sides, and we won''t be taking it further.'
                        when 'unresolved' then 'We couldn''t sort it out between you. Your state''s fair trading office or civil and administrative tribunal can help from here.'
                        else '' end
$$;

-- whether the buyer can file a report about this purchase for this reason now: null if so, else why not (server only)
create or replace function public.dispute_problem(p_invoice uuid, p_reason text, p_now timestamptz default now()) returns text
language plpgsql stable security definer set search_path = public as $$
declare i record; v_today date; v_paid timestamptz; v_from date; v_shipped boolean; v_tz text;
begin
  select inv.*, l.state lot_state into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.pay_method is distinct from 'direct' then return 'we couldn''t find that purchase'; end if;
  if p_reason is null or p_reason not in ('not_arrived', 'not_as_described', 'faulty', 'cant_arrange', 'no_refund', 'other') then
    return 'choose what''s wrong';
  end if;
  if exists (select 1 from trade_disputes d where d.invoice_id = p_invoice and d.status = 'open') then
    return 'you''ve already filed a dispute report about this purchase: add to that one';
  end if;
  v_tz := state_tz(i.lot_state);
  v_today := (p_now at time zone v_tz)::date;
  v_paid := least(i.buyer_says_paid_at, i.balance_paid_at);
  v_shipped := coalesce(i.delivery->>'kind', 'pickup') in ('free', 'ship', 'combine', 'later');
  if p_reason = 'no_refund' then
    if i.status <> 'cancelled' or i.cancelled_by is null then return 'that''s for a sale that''s been cancelled'; end if;
    if v_paid is null then return 'you hadn''t paid for it, so there''s nothing to refund'; end if;
    if p_now > i.cancelled_at + interval '30 days' then return 'dispute reports are for the first 30 days after a sale is cancelled'; end if;
    v_from := ship_add_days((i.cancelled_at at time zone v_tz)::date, 2, i.lot_state);
    if v_today < v_from then return 'from ' || to_char(v_from, 'FMDay FMDD FMMonth') || ', if it isn''t back with you by then'; end if;
    return null;
  end if;
  if i.status = 'cancelled' then return 'this sale has been cancelled'; end if;
  if p_now > i.created_at + interval '30 days' then return 'dispute reports are for the first 30 days after you buy'; end if;
  if p_reason = 'not_arrived' then
    if not v_shipped then return 'this one''s being picked up, not sent'; end if;
    if v_paid is null then return 'once you''ve paid for it'; end if;
    if p_now < v_paid + interval '7 days' then
      return 'from ' || to_char(((v_paid + interval '7 days') at time zone v_tz)::date, 'FMDay FMDD FMMonth') || ', 7 days after you paid, if it hasn''t arrived';
    end if;
  elsif p_reason in ('not_as_described', 'faulty') then
    if v_paid is null then return 'once you''ve paid for it'; end if;
  elsif p_reason = 'cant_arrange' then
    v_from := ship_add_days((i.created_at at time zone v_tz)::date, 2, i.lot_state);
    if v_today < v_from then return 'from ' || to_char(v_from, 'FMDay FMDD FMMonth') || ', 2 business days after you bought it'; end if;
  end if;
  return null;
end $$;

-- the buyer's form: the purchase, a report already open, and each reason with why it can't be chosen yet
create or replace function public.dispute_reasons(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record;
begin
  select inv.id, inv.ref, inv.lot_id, inv.quantity, inv.created_at, inv.status, l.title into i
    from invoices inv join lots l on l.id = inv.lot_id
   where inv.id = p_invoice and inv.buyer_id = (select auth.uid()) and inv.pay_method = 'direct';
  if not found then return null; end if;
  return jsonb_build_object('invoice', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', i.title, 'quantity', i.quantity, 'status', i.status,
    'open', (select d.id from trade_disputes d where d.invoice_id = i.id and d.status = 'open'),
    'reasons', (select jsonb_agg(jsonb_build_object('key', k, 'problem', dispute_problem(i.id, k)) order by n)
                  from unnest(array['not_arrived', 'not_as_described', 'faulty', 'cant_arrange', 'no_refund', 'other']) with ordinality u(k, n)),
    'limits', dispute_limits());
end $$;

-- spaces tidied, the ends trimmed
create or replace function public.dispute_text(p text) returns text
language sql immutable set search_path = public as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[ \t]+', ' ', 'g'), '\n{3,}', E'\n\n', 'g'))
$$;

-- the buyer files a report: the seller hears straight away, and so do we
create or replace function public.dispute_open(p_invoice uuid, p_reason text, p_body text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i record; v_problem text; v_body text := dispute_text(p_body); v_id bigint; v_msg bigint; v_what text;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or i.buyer_id is distinct from (select auth.uid()) or i.pay_method is distinct from 'direct' then raise exception 'not_found'; end if;
  v_problem := dispute_problem(p_invoice, p_reason);
  if v_problem is not null then raise exception 'trade_dispute:%', v_problem; end if;
  if char_length(v_body) < 20 then
    raise exception 'trade_dispute:say what''s happened and what you''ve done to sort it out with the seller, in at least 20 characters';
  end if;
  if char_length(v_body) > 2000 then raise exception 'trade_dispute:keep it to 2,000 characters'; end if;
  insert into trade_disputes (invoice_id, lot_id, buyer_id, seller_id, reason)
  values (p_invoice, i.lot_id, i.buyer_id, i.seller_id, p_reason) returning id into v_id;
  insert into trade_dispute_messages (dispute_id, author, role, body) values (v_id, i.buyer_id, 'buyer', v_body) returning id into v_msg;
  v_what := trade_what(i.title, i.quantity);
  perform queue_seller_notice(i.lot_id, 'A dispute report about ' || v_what,
    'Your buyer says ' || dispute_reason_words(p_reason) || '. See what they''ve said, and give your side on the report within 2 business days. '
    || 'If it isn''t sorted out between you, our team looks at it within 5 business days.',
    '/account/disputes/' || v_id, 'dispute:' || v_id);
  perform queue_staff_email(i.lot_id, 'Dispute report: ' || i.title || ' (' || i.ref || ')',
    'The buyer says ' || replace(dispute_reason_words(p_reason), 'with you', 'with the seller') || '. The seller has been told, and has 2 business days to give their side. '
    || 'Look at it within 5 business days on Admin, Dispute reports.',
    '/admin/disputes?d=' || v_id, 'dispute-staff:' || v_id);
  return jsonb_build_object('id', v_id, 'message', v_msg);
end $$;

-- the buyer or the seller adds to an open report: the other side hears
create or replace function public.dispute_add(p_dispute bigint, p_body text) returns bigint
language plpgsql security definer set search_path = public as $$
declare d record; me uuid := (select auth.uid()); v_body text := dispute_text(p_body); v_role text; v_msg bigint; v_what text;
begin
  select t.*, i.quantity, l.title into d from trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.id = p_dispute for update of t;
  if not found or me is null or (me is distinct from d.buyer_id and me is distinct from d.seller_id) then raise exception 'not_found'; end if;
  if d.status <> 'open' then raise exception 'trade_dispute:this dispute report is closed'; end if;
  if char_length(v_body) < 2 then raise exception 'trade_dispute:write what you want to say'; end if;
  if char_length(v_body) > 2000 then raise exception 'trade_dispute:keep it to 2,000 characters'; end if;
  if (select count(*) from trade_dispute_messages m where m.dispute_id = d.id) >= 60 then
    raise exception 'trade_dispute:this report has as much as it can take: our team will be in touch';
  end if;
  v_role := case when me = d.buyer_id then 'buyer' else 'seller' end;
  insert into trade_dispute_messages (dispute_id, author, role, body) values (d.id, me, v_role, v_body) returning id into v_msg;
  update trade_disputes set updated_at = now() where id = d.id;
  v_what := trade_what(d.title, d.quantity);
  if v_role = 'buyer' then
    perform queue_seller_notice(d.lot_id, 'Your buyer has added to the dispute report about ' || v_what,
      'See what they''ve said on the report, and answer there.', '/account/disputes/' || d.id, 'dispute-msg:' || v_msg);
  else
    perform queue_notice(d.buyer_id, 'account', 'The seller has answered your dispute report about ' || v_what,
      'See what they''ve said on the report, and answer there. If it''s sorted out, close the report.', '/account/disputes/' || d.id, 'dispute-msg:' || v_msg);
  end if;
  return v_msg;
end $$;

-- a picture with what someone's just said (the API checks and cleans it first): up to 5 with each, 20 on a report
create or replace function public.dispute_picture_add(p_message bigint, p_bytes bytea, p_type text, p_width int, p_height int) returns bigint
language plpgsql security definer set search_path = public as $$
declare m record; v_id bigint;
begin
  select x.*, t.status into m from trade_dispute_messages x join trade_disputes t on t.id = x.dispute_id where x.id = p_message for update of t;
  if not found or m.author is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if m.status <> 'open' then raise exception 'trade_dispute:this dispute report is closed'; end if;
  if m.created_at < now() - interval '1 hour' then raise exception 'trade_dispute:add pictures with a new message'; end if;
  if p_type is null or p_type not in ('image/jpeg', 'image/png', 'image/webp') then raise exception 'trade_dispute:pictures must be JPEG, PNG or WebP'; end if;
  if p_bytes is null or octet_length(p_bytes) > 2097152 then raise exception 'trade_dispute:each picture can be up to 2 MB'; end if;
  if octet_length(p_bytes) < 100 or p_width is null or p_height is null or least(p_width, p_height) < 50 or greatest(p_width, p_height) > 10000 then
    raise exception 'trade_dispute:that picture can''t be read';
  end if;
  if (select count(*) from trade_dispute_pictures p where p.message_id = p_message) >= 5 then raise exception 'trade_dispute:up to 5 pictures with each message'; end if;
  if (select count(*) from trade_dispute_pictures p where p.dispute_id = m.dispute_id) >= 20 then raise exception 'trade_dispute:a dispute report can have up to 20 pictures'; end if;
  insert into trade_dispute_pictures (dispute_id, message_id, author, bytes, content_type, width, height)
  values (m.dispute_id, p_message, m.author, p_bytes, p_type, p_width, p_height) returning id into v_id;
  return v_id;
end $$;

-- the buyer says it's sorted out, and closes the report
create or replace function public.dispute_sorted(p_dispute bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select t.*, i.quantity, l.title into d from trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
   where t.id = p_dispute for update of t;
  if not found or d.buyer_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if d.status <> 'open' then return false; end if;
  update trade_disputes set status = 'closed', outcome = 'sorted', closed_by = d.buyer_id, closed_at = now(), updated_at = now() where id = d.id;
  perform queue_seller_notice(d.lot_id, 'The dispute report about ' || trade_what(d.title, d.quantity) || ' is closed',
    'Your buyer says it''s sorted out, and has closed the report.', '/account/disputes/' || d.id, 'dispute-sorted:' || d.id);
  return true;
end $$;

-- a member's details for the other side and our team
create or replace function public.trade_party(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'member', (select n.name from member_names n where n.user_id = p.id), 'mobile', p.mobile, 'email', u.email)
    from profiles p left join auth.users u on u.id = p.id where p.id = p_user
$$;

-- the report as the buyer, the seller or our team sees it (a message our team sends to one side only, that side)
create or replace function public.dispute_view(p_dispute bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d record; me uuid := (select auth.uid()); v_role text;
begin
  select t.*, i.ref, i.price, i.shipping, i.quantity, i.unit_price, i.delivery, i.status inv_status, i.sent_at, i.sent_courier, i.sent_number,
         i.send_by, i.balance_paid_at, i.buyer_says_paid_at, i.cancelled_at, i.cancelled_by, i.seller_refunded_at, i.created_at bought_at,
         l.title, l.state lot_state
    into d from trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id where t.id = p_dispute;
  if not found then return null; end if;
  v_role := case when me = d.buyer_id then 'buyer' when me = d.seller_id then 'seller' when is_admin() then 'staff' end;
  if v_role is null then return null; end if;
  return jsonb_build_object('id', d.id, 'invoice', d.invoice_id, 'ref', d.ref, 'lot', d.lot_id, 'title', d.title, 'quantity', d.quantity,
    'reason', d.reason, 'status', d.status, 'outcome', d.outcome, 'outcome_note', d.outcome_note, 'created_at', d.created_at,
    'closed_at', d.closed_at, 'closed_by', case when d.closed_by is null then null when d.closed_by = d.buyer_id then 'buyer' else 'staff' end,
    'sale_cancelled', d.sale_cancelled, 'account_closed', case when v_role = 'staff' then d.account_closed end,
    'role', v_role,
    'buyer', case when v_role in ('seller', 'staff') then trade_party(d.buyer_id) end,
    'seller', case when v_role in ('buyer', 'staff') then trade_party(d.seller_id) end,
    'sale', jsonb_build_object('price', d.price, 'unit_price', d.unit_price, 'shipping', d.shipping,
      'total', d.price + case when d.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(d.shipping, 0) else 0 end,
      'delivery', d.delivery->>'label', 'kind', d.delivery->>'kind', 'status', d.inv_status, 'bought_at', d.bought_at,
      'paid_at', d.balance_paid_at, 'buyer_says_paid_at', d.buyer_says_paid_at, 'send_by', d.send_by, 'sent_at', d.sent_at,
      'sent_courier', d.sent_courier, 'sent_number', d.sent_number, 'cancelled_at', d.cancelled_at, 'cancelled_by', d.cancelled_by,
      'seller_refunded_at', d.seller_refunded_at),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'to', m.to_whom, 'body', m.body, 'at', m.created_at,
                    'mine', m.author is not distinct from me,
                    'pictures', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'width', p.width, 'height', p.height) order by p.id), '[]'::jsonb)
                                   from trade_dispute_pictures p where p.message_id = m.id)) order by m.id), '[]'::jsonb)
                   from trade_dispute_messages m where m.dispute_id = d.id and (v_role = 'staff' or m.to_whom in ('both', v_role))),
    'can', jsonb_build_object('add', d.status = 'open' and v_role in ('buyer', 'seller'), 'sorted', d.status = 'open' and v_role = 'buyer'),
    'review_by', ship_add_days((d.created_at at time zone 'Australia/Brisbane')::date, 5, 'QLD'),
    'limits', dispute_limits());
end $$;

-- one picture, for someone who can see the message it's with
create or replace function public.dispute_picture(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p record; me uuid := (select auth.uid()); v_role text;
begin
  select x.bytes, x.content_type, m.to_whom, t.buyer_id, t.seller_id into p
    from trade_dispute_pictures x join trade_dispute_messages m on m.id = x.message_id join trade_disputes t on t.id = x.dispute_id where x.id = p_id;
  if not found then return null; end if;
  v_role := case when me = p.buyer_id then 'buyer' when me = p.seller_id then 'seller' when is_admin() then 'staff' end;
  if v_role is null or (v_role <> 'staff' and p.to_whom not in ('both', v_role)) then return null; end if;
  return jsonb_build_object('type', p.content_type, 'data', encode(p.bytes, 'base64'));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Our team: the reports, a message to either side, and closing one with what happened
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_disputes(p_status text default 'open') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by case when x.status = 'open' then x.created_at end, x.closed_at desc nulls last, x.id desc), '[]'::jsonb)
    from (select t.id, t.reason, t.status, t.outcome, t.created_at, t.closed_at, t.invoice_id, t.lot_id, i.ref, l.title,
                 trade_party(t.buyer_id) buyer, trade_party(t.seller_id) seller,
                 (select m.role from trade_dispute_messages m where m.dispute_id = t.id order by m.id desc limit 1) last_role,
                 (select max(m.created_at) from trade_dispute_messages m where m.dispute_id = t.id) last_at,
                 (select count(*) from trade_dispute_messages m where m.dispute_id = t.id) messages,
                 ship_add_days((t.created_at at time zone 'Australia/Brisbane')::date, 5, 'QLD') review_by
            from trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id
           where t.status = case when p_status = 'closed' then 'closed' else 'open' end
           order by t.id desc limit 200) x);
end $$;

create or replace function public.admin_dispute(p_id bigint, p_action text, p_to text, p_body text, p_outcome text,
  p_cancel boolean default false, p_close_account boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d record; me uuid := (select auth.uid()); v_body text := dispute_text(p_body); v_msg bigint; v_what text; v_link text;
  v_cancelled boolean := false; v_closed boolean := false; v_line text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select t.*, i.quantity, i.status inv_status, i.ref, l.title into d
    from trade_disputes t join invoices i on i.id = t.invoice_id join lots l on l.id = t.lot_id where t.id = p_id for update of t;
  if not found then raise exception 'not_found'; end if;
  v_what := trade_what(d.title, d.quantity);
  v_link := '/account/disputes/' || d.id;
  if p_action = 'message' then
    if d.status <> 'open' then raise exception 'trade_dispute:this dispute report is closed'; end if;
    if p_to is null or p_to not in ('both', 'buyer', 'seller') then raise exception 'trade_dispute:choose who it''s for'; end if;
    if char_length(v_body) < 2 then raise exception 'trade_dispute:write what you want to say'; end if;
    if char_length(v_body) > 2000 then raise exception 'trade_dispute:keep it to 2,000 characters'; end if;
    insert into trade_dispute_messages (dispute_id, author, role, to_whom, body) values (d.id, me, 'staff', p_to, v_body) returning id into v_msg;
    update trade_disputes set updated_at = now() where id = d.id;
    if p_to in ('both', 'buyer') then
      perform queue_notice(d.buyer_id, 'account', 'A message from our team about your dispute report',
        'About ' || v_what || '. See it on the report, and answer there.', v_link, 'dispute-msg:' || v_msg || ':buyer');
    end if;
    if p_to in ('both', 'seller') then
      perform queue_seller_notice(d.lot_id, 'A message from our team about a dispute report',
        'About ' || v_what || '. See it on the report, and answer there.', v_link, 'dispute-msg:' || v_msg || ':seller');
    end if;
    return jsonb_build_object('message', v_msg);
  elsif p_action = 'close' then
    if d.status <> 'open' then raise exception 'trade_dispute:this dispute report is closed already'; end if;
    if p_outcome is null or p_outcome not in ('sorted', 'refunded', 'sent', 'no_action', 'unresolved') then raise exception 'trade_dispute:choose how it ended'; end if;
    if char_length(v_body) < 5 then raise exception 'reason_needed'; end if;
    if char_length(v_body) > 2000 then raise exception 'trade_dispute:keep it to 2,000 characters'; end if;
    if coalesce(p_cancel, false) and d.inv_status <> 'cancelled' then
      perform trade_cancel_core(d.invoice_id, 'staff', 'dispute');
      v_cancelled := true;
    end if;
    if coalesce(p_close_account, false) then
      perform ban_member(d.seller_id, 'Dispute report ' || d.id || ' about ' || d.ref || ': ' || v_body);
      v_closed := true;
    end if;
    update trade_disputes set status = 'closed', outcome = p_outcome, outcome_note = v_body, closed_by = me, closed_at = now(),
      sale_cancelled = v_cancelled, account_closed = v_closed, updated_at = now() where id = d.id;
    -- refunded: a cancelled sale's refund is done, as our team has seen
    if p_outcome = 'refunded' then
      update invoices set seller_refunded_at = now() where id = d.invoice_id and status = 'cancelled' and seller_refunded_at is null;
    end if;
    v_line := dispute_outcome_words(p_outcome) || ' ' || v_body
      || case when v_cancelled then ' We''ve cancelled the sale on Tyrebiter.' else '' end;
    perform queue_notice(d.buyer_id, 'account', 'Your dispute report is closed: ' || v_what, v_line
      || case when v_cancelled and p_outcome <> 'refunded' then ' The seller must refund what you paid for it, to the account it came from.' else '' end,
      v_link, 'dispute-closed:' || d.id || ':buyer');
    perform queue_seller_notice(d.lot_id, 'The dispute report about ' || v_what || ' is closed', v_line
      || case when v_cancelled and p_outcome <> 'refunded' then ' Refund what your buyer paid straight away, to the account it came from, then tell them in My listings that you have.' else '' end,
      v_link, 'dispute-closed:' || d.id || ':seller');
    return jsonb_build_object('closed', true, 'cancelled', v_cancelled, 'account_closed', v_closed);
  end if;
  raise exception 'trade_dispute:choose what to do';
end $$;

-- 2 years after it's closed, a report goes, with what was said and its pictures (the clock, daily)
create or replace function public.disputes_prune(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from trade_disputes where status = 'closed' and closed_at < p_now - interval '2 years';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The sale as both sides see it: whether the buyer can cancel, a cancelled sale's refund, and its dispute report
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb; v_combine jsonb; v_off boolean; v_from date; v_paid timestamptz; v_dispute jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, inv.send_by, inv.sent_at, inv.sent_courier, inv.sent_number,
         inv.balance_paid_at, inv.buyer_says_paid_at, inv.cancelled_at, inv.cancelled_by, inv.cancel_reason, inv.seller_refunded_at, inv.created_at,
         l.seller_id, l.id lot_id, l.title, l.ship_combine, l.state lot_state
    into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  -- a sale cancelled before this migration's ways (one that was never paid for) shows nothing, as before
  if not found or i.pay_method <> 'direct' or (i.status = 'cancelled' and i.cancelled_by is null) then return null; end if;
  if me is distinct from i.buyer_id and me is distinct from i.seller_id and not v_admin then return null; end if;
  v_off := i.status = 'cancelled';
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_buyer from profiles p left join auth.users u on u.id = p.id where p.id = i.buyer_id;
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_seller from profiles p left join auth.users u on u.id = p.id where p.id = i.seller_id;
  if not v_off then
    select jsonb_build_object('account_name', b.account_name, 'bsb', b.bsb, 'account_number', b.account_number, 'payid', b.payid)
      into v_pay from seller_bank b where b.seller_id = i.seller_id;
  end if;
  if i.status = 'paid' and coalesce(i.delivery->>'kind', 'pickup') = 'pickup' then
    select jsonb_build_object('address', pr.seller_address, 'notes', pr.pickup_notes) into v_pickup from lot_private pr where pr.lot_id = i.lot_id;
  end if;
  if i.delivery is null and me = i.buyer_id and i.status not in ('paid', 'cancelled') then
    select lot_delivery_choices(l) into v_choices from lots l where l.id = i.lot_id;
    select x.ship_to into v_last from invoices x where x.buyer_id = i.buyer_id and x.ship_to is not null order by x.created_at desc limit 1;
    if i.ship_combine is not null then v_combine := ship_combine_with(i.buyer_id, i.seller_id, i.id); end if;
  end if;
  -- cancelling one that isn't sent (migration 96): from a week after the payment, or the listing's handling time if later
  if i.status = 'paid' and coalesce(i.delivery->>'kind', 'pickup') in ('free', 'ship', 'combine', 'later') and i.sent_at is null then
    v_from := ship_cancel_from(i.send_by, i.balance_paid_at, i.lot_state);
  end if;
  v_paid := least(i.buyer_says_paid_at, i.balance_paid_at);
  select jsonb_build_object('id', d.id, 'status', d.status, 'reason', d.reason, 'outcome', d.outcome, 'created_at', d.created_at, 'closed_at', d.closed_at,
           'day', (d.created_at at time zone state_tz(i.lot_state))::date, 'closed_day', (d.closed_at at time zone state_tz(i.lot_state))::date)
    into v_dispute from trade_disputes d where d.invoice_id = i.id order by d.id desc limit 1;
  return jsonb_build_object('invoice', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', i.title, 'price', i.price, 'due_at', i.due_at, 'status', i.status,
    'quantity', i.quantity, 'unit_price', i.unit_price,
    'role', case when me = i.buyer_id then 'buyer' when me = i.seller_id then 'seller' else 'staff' end,
    'buyer', case when me = i.seller_id or v_admin then v_buyer end,
    'seller', case when me = i.buyer_id or v_admin then v_seller end,
    'pay', case when me = i.buyer_id or v_admin then v_pay end,
    'pickup', case when me = i.buyer_id or v_admin then v_pickup end,
    -- how they're getting it (migration 90), and combined shipping (migration 92)
    'delivery', i.delivery, 'delivery_at', i.delivery_at, 'shipping', i.shipping, 'ship_note', i.ship_note, 'ship_sent_at', i.ship_sent_at,
    'total', i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end,
    'ship_to', case when v_off and me = i.seller_id then null else i.ship_to end,
    'choices', v_choices, 'ship_to_last', v_last, 'combine', v_combine,
    -- the day it's to be sent by, and when it was sent, with what (migration 93)
    'send_by', i.send_by, 'sent_at', i.sent_at, 'sent_courier', i.sent_courier, 'sent_number', i.sent_number,
    -- where sending it is up to, on the seller's clock (migration 95): sent, due, due today or late
    'send_state', ship_send_state(i.status, i.delivery->>'kind', i.send_by, i.sent_at, i.lot_state),
    -- the buyer can cancel it from this day if it isn't marked as sent (migration 96), and whether they can now
    'cancel_from', v_from,
    'can_cancel', ship_cancel_open(i.status, i.delivery->>'kind', i.sent_at, v_from, i.lot_state),
    'paid_at', i.balance_paid_at, 'buyer_says_paid_at', i.buyer_says_paid_at,
    -- a cancelled sale: who and when, and the refund the seller owes once it was paid for
    'cancelled_at', i.cancelled_at, 'cancelled_by', i.cancelled_by, 'cancel_reason', i.cancel_reason,
    'cancelled_day', (i.cancelled_at at time zone state_tz(i.lot_state))::date, 'refunded_day', (i.seller_refunded_at at time zone state_tz(i.lot_state))::date,
    'refund_due', case when v_off and v_paid is not null then i.price + case when i.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(i.shipping, 0) else 0 end end,
    'seller_refunded_at', i.seller_refunded_at,
    -- its dispute report (the latest), and the last moment the buyer can file one
    'dispute', v_dispute,
    'dispute_until', greatest(i.created_at, coalesce(i.cancelled_at, i.created_at)) + interval '30 days');
end $$;

-- the seller's sale on a listing that sold: the latest that isn't cancelled, else one the buyer or our team cancelled
-- (so the seller sees what they owe)
create or replace function public.seller_lot_sale(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_inv uuid; v_said timestamptz; v_problem jsonb;
begin
  if not exists (select 1 from lots where id = p_lot and (seller_id = (select auth.uid()) or is_admin())) then return null; end if;
  select id, buyer_says_paid_at into v_inv, v_said from invoices
   where lot_id = p_lot and pay_method = 'direct' and status <> 'cancelled' order by created_at desc limit 1;
  if v_inv is null then
    select id, buyer_says_paid_at into v_inv, v_said from invoices
     where lot_id = p_lot and pay_method = 'direct' and status = 'cancelled' and cancelled_by is not null order by created_at desc limit 1;
  end if;
  if v_inv is null then return null; end if;
  select jsonb_build_object('id', id, 'reason', reason, 'status', status, 'at', created_at) into v_problem
    from sale_problems where invoice_id = v_inv order by created_at desc limit 1;
  return sale_contacts(v_inv) || jsonb_build_object('buyer_says_paid_at', v_said, 'problem', v_problem);
end $$;

-- each purchase from a Buy Now only listing (migration 89), with one the buyer or our team cancelled as well
create or replace function public.seller_lot_sales(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from lots where id = p_lot and (seller_id = (select auth.uid()) or is_admin())) then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'invoice', i.id, 'ref', i.ref, 'quantity', i.quantity, 'price', i.price, 'status', i.status, 'at', i.created_at,
      'sale', case when i.status <> 'cancelled' or i.cancelled_by is not null then sale_contacts(i.id) || jsonb_build_object('buyer_says_paid_at', i.buyer_says_paid_at,
                'problem', (select jsonb_build_object('id', sp.id, 'reason', sp.reason, 'status', sp.status, 'at', sp.created_at)
                              from sale_problems sp where sp.invoice_id = i.id order by sp.created_at desc limit 1)) end,
      'feedback', case when i.status in ('paid', 'cancelled') then jsonb_build_object('invoice', i.id, 'status', i.status, 'view', sale_feedback(i.id)) end)
      order by i.created_at desc, i.id), '[]'::jsonb)
    from invoices i where i.lot_id = p_lot and i.pay_method = 'direct');
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Our team's dashboard counts the reports waiting, and an account isn't deleted with one open or a refund owed
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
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

create or replace function public.account_deletion_blockers(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with b as (
    select balance_of(p_user) bal,
           greatest(balance_setting('min_withdrawal', 10), balance_setting('withdrawal_fee', 4.10) + 1) least_out
  ), m as (
    select b.*,
           '$' || case when abs(b.bal) = trunc(abs(b.bal)) then to_char(abs(b.bal), 'FM999,999,990') else to_char(abs(b.bal), 'FM999,999,990.00') end bal_text,
           '$' || case when b.least_out = trunc(b.least_out) then to_char(b.least_out, 'FM999,999,990') else to_char(b.least_out, 'FM999,999,990.00') end least_text
    from b
  )
  select case when platform_mode() then array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on listings that are still open. Withdraw them, or wait until they close.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    -- a sale paid straight to the seller is finished once the seller confirms the money arrived (or it's cancelled)
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled'
                        and (i.status <> 'paid' or (i.pay_method is distinct from 'direct' and i.collected_at is null)))
      then 'You''ve bought something and the seller hasn''t confirmed your payment yet.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled'))
      then 'You''ve sold something and haven''t confirmed the buyer''s payment yet (or told us the sale fell through).' end,
    -- problems with a trade (migration 96): a dispute report still open, either side, and a cancelled sale's refund owed
    case when exists (select 1 from trade_disputes d where d.status = 'open' and (d.buyer_id = p_user or d.seller_id = p_user))
      then 'You have a dispute report that''s still open.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status = 'cancelled' and i.cancelled_by is not null
                        and i.seller_refunded_at is null and (i.balance_paid_at is not null or i.buyer_says_paid_at is not null))
      then 'You owe a buyer a refund for a sale that was cancelled. Refund them, then say so in My listings.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('scheduled', 'live', 'referred', 'offers'))
      then 'You have a listing that''s still open.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end,
    case when exists (select 1 from balance_withdrawals w where w.user_id = p_user and w.status = 'requested')
      then 'Your cash-out is still on its way.' end,
    case when m.bal > 0
      then 'You have ' || m.bal_text || ' on your balance. Cash it out first, or if it''s less than ' || m.least_text || ', ask us and we''ll pay it back.' end,
    case when m.bal < 0
      then 'You owe ' || m.bal_text || ' in fees. Top up your balance to clear it first.' end,
    case when exists (select 1 from stores s join store_private p on p.store_id = s.id
                      where s.owner_id = p_user and p.stripe_subscription is not null and p.cancel_at is null)
      then 'Your store is still open. Stop it first, on Your store.' end,
    -- monthly invoicing (migration 82)
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and a.status in ('asked', 'open'))
      then 'Monthly invoicing is still on. Turn it off first, on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric > 0)
      then 'You owe ' || (select billing_money((billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' on your monthly invoicing. It''s taken on its due day, or pay it sooner on Monthly invoicing.' end,
    case when exists (select 1 from billing_accounts a where a.user_id = p_user and (billing_numbers(a.id)->>'exposure')::numeric < 0)
      then 'We owe you ' || (select billing_money(-(billing_numbers(a.id)->>'exposure')::numeric) from billing_accounts a where a.user_id = p_user)
           || ' from your monthly invoicing. Ask us and we''ll pay it back.' end,
    case when exists (select 1 from billing_payments x where x.user_id = p_user and x.status = 'processing')
      then 'A payment for your monthly invoicing is still on its way.' end
  ], null)
  else array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on vehicles that are still live. Bids can''t be withdrawn, so wait until those auctions end.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled' and (i.status <> 'paid' or i.collected_at is null))
      then 'You have a purchase that isn''t fully paid for and collected yet.' end,
    case when exists (select 1 from claims c where c.buyer_id = p_user and c.status = 'open')
      then 'You have an open claim.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('draft', 'scheduled', 'live', 'referred', 'offers'))
      then 'You have a vehicle for sale with us.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from bidder_deposits d where d.user_id = p_user and d.kind = 'withdrawal' and d.status = 'pending')
      then 'Your deposit refund is still on its way.' end,
    case when (select coalesce(sum(amount), 0) from bidder_deposits d where d.user_id = p_user and d.status <> 'cancelled') > 0
      then 'You have a bidding deposit with us. Withdraw it first (Account → Bidding deposit).' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end
  ], null) end
  from m
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who can run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.trade_cancel_core(uuid, text, text) from public, anon, authenticated;
grant execute on function public.trade_cancel_core(uuid, text, text) to service_role;
revoke all on function public.dispute_problem(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.dispute_problem(uuid, text, timestamptz) to service_role;
revoke all on function public.disputes_prune(timestamptz) from public, anon, authenticated;
grant execute on function public.disputes_prune(timestamptz) to service_role;
revoke all on function public.trade_party(uuid) from public, anon, authenticated;
grant execute on function public.trade_party(uuid) to service_role;
revoke all on function public.buyer_cancel_unsent(uuid) from public, anon;
grant execute on function public.buyer_cancel_unsent(uuid) to authenticated, service_role;
revoke all on function public.seller_mark_refunded(uuid) from public, anon;
grant execute on function public.seller_mark_refunded(uuid) to authenticated, service_role;
revoke all on function public.dispute_reasons(uuid) from public, anon;
grant execute on function public.dispute_reasons(uuid) to authenticated, service_role;
revoke all on function public.dispute_open(uuid, text, text) from public, anon;
grant execute on function public.dispute_open(uuid, text, text) to authenticated, service_role;
revoke all on function public.dispute_add(bigint, text) from public, anon;
grant execute on function public.dispute_add(bigint, text) to authenticated, service_role;
revoke all on function public.dispute_picture_add(bigint, bytea, text, int, int) from public, anon;
grant execute on function public.dispute_picture_add(bigint, bytea, text, int, int) to authenticated, service_role;
revoke all on function public.dispute_sorted(bigint) from public, anon;
grant execute on function public.dispute_sorted(bigint) to authenticated, service_role;
revoke all on function public.dispute_view(bigint) from public, anon;
grant execute on function public.dispute_view(bigint) to authenticated, service_role;
revoke all on function public.dispute_picture(bigint) from public, anon;
grant execute on function public.dispute_picture(bigint) to authenticated, service_role;
revoke all on function public.admin_disputes(text) from public, anon;
grant execute on function public.admin_disputes(text) to authenticated, service_role;
revoke all on function public.admin_dispute(bigint, text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.admin_dispute(bigint, text, text, text, text, boolean, boolean) to authenticated, service_role;
grant execute on function public.ship_cancel_from(date, timestamptz, text) to anon, authenticated, service_role;
grant execute on function public.ship_cancel_open(text, text, timestamptz, date, text, timestamptz) to anon, authenticated, service_role;
grant execute on function public.trade_what(text, int) to anon, authenticated, service_role;
grant execute on function public.dispute_limits() to anon, authenticated, service_role;
grant execute on function public.dispute_reason_words(text) to anon, authenticated, service_role;
grant execute on function public.dispute_outcome_words(text) to anon, authenticated, service_role;
grant execute on function public.dispute_text(text) to anon, authenticated, service_role;
