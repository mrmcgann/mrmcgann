-- Fraud checks on card payments (migration 130; register section 77; docs/ecosystem-plan.md, stage 4). Rory (24 December
-- 2026, "Okay next please" after staff notes): Stripe's rating of every card payment to us, not only a top-up's
-- (migration 100), the way Stripe Radar rates each card payment it takes and Trade Me's Trust & Safety team watches card
-- payments around the clock: a listing fee or promotion, a store's month, and a business's monthly invoicing paid by card.
-- Nothing is decided by it: it adds to the member's risk score, so our team looks at the riskiest first.
--
--   1. payment_cards: the card each of those payments was made with (Stripe's code for it, never the number; its brand,
--      last four digits and country) and Stripe Radar's rating of the payment, kept once (payment_card(), the API's, once
--      the payment's recorded and only while it isn't known: payment_card_due()). The server's alone.
--   2. Linked accounts (migration 99): two accounts paying us with one card are linked, as two topping up with one are.
--   3. The risk score (migration 100): Stripe's rating of any card payment to us counts for 90 days, and a store's month
--      disputed with the bank counts as the other card payments do.
--   4. Staff: a member's page lists their card payments to us, top-ups included, each with its card and Stripe's rating
--      (admin_member_cards()).
--   5. Nobody reads Stripe's rating of their own payment, or Stripe's code for their card: members read the rest of their
--      own top-ups, never those (a rating shown to whoever it rates helps them get round it).

-- 1. The card each card payment to us was made with, and Stripe's rating of it (a top-up's is kept with the top-up:
--    migrations 99 and 100)
create table if not exists public.payment_cards (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('listing_fee', 'store', 'billing')),
  item bigint not null,                          -- the listing fee's, store payment's or monthly invoicing payment's id
  user_id uuid not null references public.profiles(id) on delete cascade,
  intent text not null check (intent ~ '^pi_[A-Za-z0-9_]{3,250}$'),
  amount numeric(12,2) not null check (amount >= 0),
  paid_at timestamptz not null,
  fingerprint text check (fingerprint is null or fingerprint ~ '^[A-Za-z0-9]{8,64}$'),
  brand text check (brand is null or char_length(brand) <= 20),
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  risk text check (risk is null or risk in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown')),
  risk_score smallint check (risk_score is null or risk_score between 0 and 100),
  seen_at timestamptz not null default now(),
  unique (kind, item),
  check (fingerprint is not null or risk is not null)
);
create index if not exists payment_cards_user on public.payment_cards (user_id, paid_at desc);
create index if not exists payment_cards_intent on public.payment_cards (intent);
alter table public.payment_cards enable row level security; -- no policies: the server and these functions only

-- Which of our card payments a reference is: a listing fee or a monthly invoicing payment by its payment intent, a store's
-- month by its Stripe invoice. Its row, whose it is, how much and when; nothing for anything else (a fee paid from the
-- balance or on the business's account, a test one, a direct debit).
create or replace function public.payment_card_of(p_kind text, p_ref text)
returns table (item bigint, user_id uuid, amount numeric, paid_at timestamptz)
language sql stable security definer set search_path = public as $$
  select f.id, f.seller_id, f.amount, f.paid_at from listing_fees f
   where p_kind = 'listing_fee' and p_ref ~ '^pi_' and f.stripe_payment_intent = p_ref and f.kind = 'fee'
  union all
  select sp.id, s.owner_id, sp.amount, sp.paid_at from store_payments sp join stores s on s.id = sp.store_id
   where p_kind = 'store' and p_ref ~ '^in_' and sp.stripe_invoice = p_ref
  union all
  select b.id, b.user_id, b.amount, coalesce(b.paid_at, b.created_at) from billing_payments b
   where p_kind = 'billing' and p_ref ~ '^pi_' and b.stripe_payment_intent = p_ref and b.method = 'card' and b.status = 'paid'
$$;

-- Whether to ask Stripe about a payment's card: it's one of ours by card, and its card or its rating isn't known yet
create or replace function public.payment_card_due(p_kind text, p_ref text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from payment_card_of(p_kind, p_ref) p
                  where not exists (select 1 from payment_cards c where c.kind = p_kind and c.item = p.item
                                       and c.fingerprint is not null and c.risk is not null))
$$;

-- What Stripe says of the card a payment was made with (its code for the card, its brand, last four digits and country)
-- and how risky Stripe Radar rated the payment (normal, elevated, highest, not_assessed or unknown, and its score with
-- Radar for Fraud Teams): each kept once, as topup_card() keeps a top-up's. The intent is the payment's own (a store's
-- month: the one that paid its invoice). A card without a code still has its rating kept.
create or replace function public.payment_card(p_kind text, p_ref text, p_intent text, p_fingerprint text, p_brand text, p_last4 text,
  p_country text, p_risk text default null, p_risk_score int default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_card boolean := coalesce(p_fingerprint, '') ~ '^[A-Za-z0-9]{8,64}$';
  v_risk text := case when lower(coalesce(p_risk, '')) in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown') then lower(p_risk) end;
  v_score int := case when p_risk_score between 0 and 100 then p_risk_score end;
  p record;
begin
  if not v_card and v_risk is null then return false; end if;
  if coalesce(p_intent, '') !~ '^pi_[A-Za-z0-9_]{3,250}$' or (p_kind <> 'store' and p_intent is distinct from p_ref) then return false; end if;
  select * into p from payment_card_of(p_kind, p_ref) limit 1;
  if not found then return false; end if;
  insert into payment_cards as c (kind, item, user_id, intent, amount, paid_at, fingerprint, brand, last4, country, risk, risk_score)
  values (p_kind, p.item, p.user_id, p_intent, p.amount, p.paid_at,
    case when v_card then p_fingerprint end,
    case when v_card then left(nullif(lower(trim(coalesce(p_brand, ''))), ''), 20) end,
    case when v_card and p_last4 ~ '^[0-9]{4}$' then p_last4 end,
    case when v_card and upper(coalesce(p_country, '')) ~ '^[A-Z]{2}$' then upper(p_country) end,
    v_risk, case when v_risk is not null then v_score end)
  on conflict (kind, item) do update set
    fingerprint = coalesce(c.fingerprint, excluded.fingerprint),
    brand = case when c.fingerprint is null then excluded.brand else c.brand end,
    last4 = case when c.fingerprint is null then excluded.last4 else c.last4 end,
    country = case when c.fingerprint is null then excluded.country else c.country end,
    risk = coalesce(c.risk, excluded.risk),
    risk_score = case when c.risk is null then excluded.risk_score else c.risk_score end,
    seen_at = now()
  where (c.fingerprint is null and excluded.fingerprint is not null) or (c.risk is null and excluded.risk is not null);
  return found;
end $$;

-- 2. Linked accounts: the card a payment to us was made with, as a top-up's card is (identity_keys_card(), migration 99)
alter table public.identity_keys drop constraint if exists identity_keys_source_check;
alter table public.identity_keys add constraint identity_keys_source_check
  check (source in ('profile', 'delivery', 'cashout', 'seller_bank', 'topup', 'device', 'payment'));

create or replace function public.identity_keys_payment_card() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.fingerprint is not null and (tg_op = 'INSERT' or old.fingerprint is distinct from new.fingerprint) then
      perform identity_key_put(new.user_id, 'card', new.fingerprint, 'payment', new.paid_at);
    end if;
  exception when others then
    raise warning 'card key for payment % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_payment_cards_identity_keys on public.payment_cards;
create trigger zz_payment_cards_identity_keys after insert or update of fingerprint on public.payment_cards
  for each row execute function public.identity_keys_payment_card();

-- 3. The risk score: migration 100's member_risk(), with every card payment to us in its card reasons (Stripe's rating of
--    a listing fee, a store's month or a business's monthly invoicing paid by card counts as a top-up's does, for 90 days)
--    and a store's month disputed with the bank counted as the other card payments are. Held to migration 100's by unit
--    paymentcards.
create or replace function public.member_risk(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb := risk_limits();
  v_year timestamptz := now() - make_interval(days => (v->>'days')::int);
  p profiles%rowtype;
  v_out jsonb[] := '{}';
  r record;
  n int; n2 int; v_at timestamptz; v_at2 timestamptz; v_s1 int; v_s2 int;
  v_reasons jsonb; v_score int;
begin
  select * into p from profiles where id = p_user;
  if not found then return null; end if;

  -- patterns of theirs waiting on our team (migration 99), each kind once
  for r in select kind, count(*)::int c, max(opened_at) at from member_patterns where user_id = p_user and status = 'open' group by kind loop
    v_out := array_append(v_out, risk_reason(r.kind, r.c, jsonb_build_object('at', r.at)));
  end loop;
  -- the seller's side of a bid from someone linked to them
  select count(*)::int, max(opened_at) into n, v_at from member_patterns where other_id = p_user and kind = 'linked_bidder' and status = 'open';
  v_out := array_append(v_out, risk_reason('shill_seller', n, jsonb_build_object('at', v_at)));

  -- a card payment of theirs to us disputed with their bank (a chargeback) in the last year, and not won back: a top-up,
  -- a listing fee, a store's month, or a business's monthly invoice
  select count(distinct s.intent)::int, max(s.created) into n, v_at
    from (select t.provider_ref i from balance_topups t where t.user_id = p_user and t.method = 'card' and t.provider_ref is not null
          union select f.stripe_payment_intent from listing_fees f where f.seller_id = p_user and f.stripe_payment_intent is not null
          union select b.stripe_payment_intent from billing_payments b join billing_accounts a on a.id = b.account_id
                 where a.user_id = p_user and b.stripe_payment_intent is not null
          union select c.intent from payment_cards c where c.user_id = p_user) m
    join stripe_lines s on s.intent = m.i
   where s.category = 'dispute' and s.amount < 0 and s.created > v_year
     and not exists (select 1 from stripe_lines x where x.intent = s.intent and x.category = 'dispute_reversal');
  v_out := array_append(v_out, risk_reason('chargeback', n, jsonb_build_object('at', v_at)));

  -- Stripe's rating of their card payments to us in the last 90 days (a top-up, a listing fee, a store's month or a
  -- business's monthly invoice): the worse of highest and elevated
  select count(*) filter (where x.r = 'highest')::int, count(*) filter (where x.r = 'elevated')::int,
         max(x.s) filter (where x.r = 'highest'), max(x.s) filter (where x.r = 'elevated'),
         max(x.at) filter (where x.r = 'highest'), max(x.at) filter (where x.r = 'elevated')
    into n, n2, v_s1, v_s2, v_at, v_at2
    from (select card_risk r, card_risk_score s, paid_at at from balance_topups
           where user_id = p_user and method = 'card' and status = 'paid' and card_risk in ('elevated', 'highest')
          union all
          select risk, risk_score, paid_at from payment_cards where user_id = p_user and risk in ('elevated', 'highest')) x
   where x.at > now() - make_interval(days => (v->>'cardDays')::int);
  if n > 0 then
    v_out := array_append(v_out, risk_reason('card_highest', n, jsonb_build_object('at', v_at, 'score', v_s1)));
  else
    v_out := array_append(v_out, risk_reason('card_elevated', n2, jsonb_build_object('at', v_at2, 'score', v_s2)));
  end if;

  -- sales that fell through because they didn't pay, pulled out or couldn't be reached (our team agreed), the last year
  select count(*)::int, max(sp.decided_at) into n, v_at
    from invoices i join sale_problems sp on sp.invoice_id = i.id
   where i.buyer_id = p_user and sp.status = 'approved' and sp.reason in ('no_pay', 'pulled_out', 'no_contact') and sp.decided_at > v_year;
  v_out := array_append(v_out, risk_reason('unpaid', n, jsonb_build_object('at', v_at)));

  -- sales their buyers cancelled because they weren't sent in time (migration 96), the last year
  select count(*)::int, max(i.cancelled_at) into n, v_at
    from lots l join invoices i on i.lot_id = l.id
   where l.seller_id = p_user and i.status = 'cancelled' and i.cancel_reason = 'not_sent' and i.cancelled_at > v_year;
  v_out := array_append(v_out, risk_reason('not_sent', n, jsonb_build_object('at', v_at)));

  -- dispute reports about their sales: ended in a refund or a cancelled sale in the last year, and open now
  select count(*) filter (where status = 'closed' and (sale_cancelled or outcome = 'refunded') and closed_at > v_year)::int,
         count(*) filter (where status = 'open')::int,
         max(closed_at) filter (where status = 'closed' and (sale_cancelled or outcome = 'refunded') and closed_at > v_year),
         max(created_at) filter (where status = 'open')
    into n, n2, v_at, v_at2
    from trade_disputes where seller_id = p_user;
  v_out := array_append(v_out, risk_reason('disputes', n, jsonb_build_object('at', v_at)));
  v_out := array_append(v_out, risk_reason('dispute_open', n2, jsonb_build_object('at', v_at2)));

  -- negative feedback that stands, from how many members, the last year
  select count(distinct from_id)::int, max(created_at) into n, v_at
    from member_feedback where to_id = p_user and rating = 'negative' and removed_at is null and created_at > v_year;
  v_out := array_append(v_out, risk_reason('negative', n, jsonb_build_object('at', v_at)));

  -- cash-outs asked for in the last 30 days of money topped up by card just before, or to an account in another name
  -- (cashout_risks(), migration 99), whatever became of them
  select count(*) filter (where e.k @> '[{"key": "card"}]')::int, count(*) filter (where e.k @> '[{"key": "name"}]')::int,
         max(e.requested_at) filter (where e.k @> '[{"key": "card"}]'), max(e.requested_at) filter (where e.k @> '[{"key": "name"}]')
    into n, n2, v_at, v_at2
    from (select w.requested_at, cashout_risks(w.id) k from balance_withdrawals w
           where w.user_id = p_user and w.requested_at > now() - make_interval(days => (v->>'cashoutDays')::int)) e;
  v_out := array_append(v_out, risk_reason('cashout_card', n, jsonb_build_object('at', v_at)));
  v_out := array_append(v_out, risk_reason('cashout_name', n2, jsonb_build_object('at', v_at2)));

  -- a new account
  if p.created_at > now() - make_interval(days => (v->>'newDays')::int) then
    v_out := array_append(v_out, risk_reason('new', 1, jsonb_build_object('at', p.created_at)));
  end if;

  select coalesce(jsonb_agg(x order by (x->>'points')::int desc, x->>'key'), '[]'::jsonb), least((v->>'max')::int, coalesce(sum((x->>'points')::int), 0))
    into v_reasons, v_score
    from unnest(v_out) x where x is not null;
  return jsonb_build_object('score', v_score,
    'level', case when v_score >= (v->'levels'->>'high')::int then 'high' when v_score >= (v->'levels'->>'elevated')::int then 'elevated' else 'normal' end,
    'reasons', v_reasons);
end $$;

-- A card payment disputed with the bank, or won back: whose payment it was (migration 100's, with a store's month)
create or replace function public.risk_on_stripe_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.intent is not null then
    perform risk_touch(array(
      select t.user_id from balance_topups t where t.provider_ref = new.intent
      union select f.seller_id from listing_fees f where f.stripe_payment_intent = new.intent
      union select a.user_id from billing_payments b join billing_accounts a on a.id = b.account_id where b.stripe_payment_intent = new.intent
      union select c.user_id from payment_cards c where c.intent = new.intent));
  end if;
  return null;
end $$;

-- Stripe's rating of a card payment that adds to the risk: worked out again (never stopping what changed it: risk_touch())
create or replace function public.risk_on_payment_card() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array[new.user_id]);
  return null;
end $$;
drop trigger if exists zzz_payment_cards_risk on public.payment_cards;
create trigger zzz_payment_cards_risk after insert or update of risk on public.payment_cards
  for each row when (new.risk in ('elevated', 'highest')) execute function public.risk_on_payment_card();

-- 4. Staff: a member's card payments to us, top-ups included, the newest 20, each with what it paid for, the card's brand,
--    last four digits and country, and Stripe's rating. Only those whose card or rating Stripe told us.
create or replace function public.admin_member_cards(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('kind', y.kind, 'id', y.id, 'amount', y.amount, 'at', y.at, 'what', y.what, 'lot', y.lot,
             'brand', y.brand, 'last4', y.last4, 'country', y.country, 'risk', y.risk, 'score', y.score) order by y.at desc, y.kind, y.id)
      from (select * from (
              select 'topup'::text kind, t.id, t.total amount, t.paid_at at, t.reference what, null::bigint lot,
                     t.card_brand brand, t.card_last4 last4, t.card_country country, t.card_risk risk, t.card_risk_score::int score
                from balance_topups t
               where t.user_id = p_user and t.method = 'card' and t.status = 'paid' and (t.card_fingerprint is not null or t.card_risk is not null)
              union all
              select c.kind, c.item, c.amount, c.paid_at, case c.kind when 'listing_fee' then l.title when 'store' then s.name end, f.lot_id,
                     c.brand, c.last4, c.country, c.risk, c.risk_score::int
                from payment_cards c
                left join listing_fees f on c.kind = 'listing_fee' and f.id = c.item left join lots l on l.id = f.lot_id
                left join store_payments sp on c.kind = 'store' and sp.id = c.item left join stores s on s.id = sp.store_id
               where c.user_id = p_user) z
            order by z.at desc, z.kind, z.id limit 20) y), '[]'::jsonb);
end $$;

-- 5. Members read their own top-ups (migration 50's policy), but never Stripe's code for the card or its rating of the
--    payment: those are our team's. Column grants, so a column added later is the server's until it's granted.
revoke select on public.balance_topups from anon, authenticated;
grant select (id, user_id, amount, fee, total, method, status, reference, provider_ref, created_at, paid_at, card_brand, card_last4, card_country)
  on public.balance_topups to authenticated;

-- Who can use what: the table and the recording are the server's; staff's check is_admin() themselves
revoke all on public.payment_cards from public, anon, authenticated;
grant select, insert, update, delete on public.payment_cards to service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'public.payment_card_of(text, text)', 'public.payment_card_due(text, text)',
    'public.payment_card(text, text, text, text, text, text, text, text, int)', 'public.identity_keys_payment_card()',
    'public.member_risk(uuid)', 'public.risk_on_stripe_line()', 'public.risk_on_payment_card()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.admin_member_cards(uuid) from public, anon;
grant execute on function public.admin_member_cards(uuid) to authenticated, service_role;
