-- Card payments Stripe blocked as too risky (migration 147; register section 96; docs/ecosystem-plan.md, stage 6). Rory
-- (26 December 2026 in Auckland, "Okay next" after video ads): the last Next note of the plan's Payments rows. Stripe
-- Radar blocks a card payment it rates as too risky before it reaches the bank (its default rule blocks the highest risk;
-- a business's own rules and block lists block others), and Trade Me holds a card payment it thinks someone other than
-- the cardholder made until they verify it. We hold no member's money and take card payments only for our own fees, so
-- nothing waits on a person: Stripe's block stands, and now it counts in the member's risk score, so our team looks at
-- the riskiest first. Nothing is decided by it.
--
--   1. card_blocks: each card payment to us Stripe Radar blocked (by its default rule, for the highest risk, or by one of
--      its rules), kept once by Stripe's charge (card_block(), the API's: from Stripe's message that the payment failed,
--      or matching with Stripe), with whose it was, what it was for, how much and when, the card tried (Stripe's code for
--      it, never the number; its brand, last four digits and country), why, and Radar's rating. Nothing else Stripe
--      blocks (Adaptive Acceptance's "unlikely to be authorised" isn't about fraud) and no decline by a bank.
--   2. Linked accounts (migration 99): a card tried on an account links it to the others the card was used or tried on.
--   3. The risk score (migration 100): the cards Stripe blocked a payment of theirs on in the last 90 days, each card once
--      (trying one card again isn't counted again): 30 points, 50 for two cards, 60 for three or more.
--   4. Staff: a member's page lists them (admin_member_card_blocks()).
--   5. Kept for 2 years (card_blocks_prune(), the clock), and deleted with the account unless we closed it first, as the
--      codes under Linked accounts are.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The card payments Stripe Radar blocked
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.card_blocks (
  id bigint generated always as identity primary key,
  charge text not null unique check (charge ~ '^ch_[A-Za-z0-9_]{3,250}$'),   -- Stripe's record of the attempt
  intent text check (intent is null or intent ~ '^pi_[A-Za-z0-9_]{3,250}$'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('topup', 'listing_fee', 'store', 'billing', 'other')),
  item bigint,                                   -- the top-up's, listing's, store's or monthly invoicing payment's id
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default 'aud' check (currency ~ '^[a-z]{3}$'),
  reason text not null check (reason in ('highest_risk_level', 'rule')),
  risk text check (risk is null or risk in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown')),
  risk_score smallint check (risk_score is null or risk_score between 0 and 100),
  fingerprint text check (fingerprint is null or fingerprint ~ '^[A-Za-z0-9]{8,64}$'),
  brand text check (brand is null or char_length(brand) <= 20),
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  blocked_at timestamptz not null,
  seen_at timestamptz not null default now()
);
create index if not exists card_blocks_user on public.card_blocks (user_id, blocked_at desc);
create index if not exists card_blocks_at on public.card_blocks (blocked_at);
alter table public.card_blocks enable row level security; -- no policies: the server and these functions only

-- How long a block is kept, and the reasons that are Radar's (its default rule, and its other rules and block lists)
create or replace function public.card_block_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"keepDays": 730, "reasons": ["highest_risk_level", "rule"]}'::jsonb
$$;

-- A card payment Stripe blocked, as the API read it from Stripe (p: its charge, payment intent and outcome type and
-- reason; what it was for as its metadata says, kind and item; the member it names, user; its Stripe customer; the
-- amount in cents and currency; Radar's rating and score; the card's code, brand, last four digits and country; when, in
-- seconds since 1970), kept once. Whose it was: what it was for (a top-up's member, a listing's seller, a store's owner,
-- a monthly invoicing payment's business), else the member it names, else whoever has its Stripe customer (a store's
-- month: its subscription's payments carry nothing of ours; a business's monthly invoicing; the member's own saved
-- cards). True when it's kept now; false for a block that isn't Radar's, one already kept, or one that isn't anyone's.
create or replace function public.card_block(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_charge text := p->>'charge';
  v_intent text := nullif(p->>'intent', '');
  v_kind text := lower(coalesce(p->>'kind', ''));
  v_item bigint := case when coalesce(p->>'item', '') ~ '^[0-9]{1,18}$' then (p->>'item')::bigint end;
  v_customer text := nullif(p->>'customer', '');
  v_user uuid;
  v_card boolean := coalesce(p->>'fingerprint', '') ~ '^[A-Za-z0-9]{8,64}$';
  v_risk text := case when lower(coalesce(p->>'risk', '')) in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown') then lower(p->>'risk') end;
  v_score int := case when coalesce(p->>'score', '') ~ '^[0-9]{1,3}$' and (p->>'score')::int <= 100 then (p->>'score')::int end;
  v_cents bigint := case when coalesce(p->>'amount', '') ~ '^[0-9]{1,12}$' then (p->>'amount')::bigint end;
  v_at timestamptz := case when coalesce(p->>'at', '') ~ '^[0-9]{9,11}$' then to_timestamp((p->>'at')::bigint) end;
begin
  if coalesce(p->>'type', '') <> 'blocked' or not (card_block_limits()->'reasons' ? coalesce(p->>'reason', '')) then return false; end if;
  if coalesce(v_charge, '') !~ '^ch_[A-Za-z0-9_]{3,250}$' or (v_intent is not null and v_intent !~ '^pi_[A-Za-z0-9_]{3,250}$')
     or v_cents is null or v_at is null or v_at > now() + interval '1 day' then
    return false;
  end if;
  if exists (select 1 from card_blocks where charge = v_charge) then return false; end if;

  if v_item is not null then
    if v_kind = 'topup' then select user_id into v_user from balance_topups where id = v_item;
    elsif v_kind = 'listing_fee' then select seller_id into v_user from lots where id = v_item;
    elsif v_kind = 'store' then select owner_id into v_user from stores where id = v_item;
    elsif v_kind = 'billing' then select a.user_id into v_user from billing_payments b join billing_accounts a on a.id = b.account_id where b.id = v_item;
    end if;
  end if;
  if v_user is null then
    v_item := null;
    if coalesce(p->>'user', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into v_user from profiles where id = (p->>'user')::uuid;
    end if;
  end if;
  if v_user is null and v_customer is not null then
    select s.owner_id, s.id into v_user, v_item from store_private sp join stores s on s.id = sp.store_id where sp.stripe_customer = v_customer limit 1;
    if v_user is not null then
      v_kind := 'store';
    else
      select user_id into v_user from billing_accounts where stripe_customer = v_customer limit 1;
      if v_user is not null then
        v_kind := 'billing';
      else
        select id into v_user from profiles where stripe_customer_id = v_customer limit 1;
      end if;
    end if;
  end if;
  if v_user is null or not exists (select 1 from profiles where id = v_user and deleted_at is null) then return false; end if;
  if v_kind not in ('topup', 'listing_fee', 'store', 'billing') then v_kind := 'other'; v_item := null; end if;

  insert into card_blocks (charge, intent, user_id, kind, item, amount, currency, reason, risk, risk_score, fingerprint, brand, last4, country, blocked_at)
  values (v_charge, v_intent, v_user, v_kind, v_item, round(v_cents / 100.0, 2),
    case when lower(coalesce(p->>'currency', '')) ~ '^[a-z]{3}$' then lower(p->>'currency') else 'aud' end,
    p->>'reason', v_risk, case when v_risk is not null then v_score end,
    case when v_card then p->>'fingerprint' end,
    case when v_card then left(nullif(lower(trim(coalesce(p->>'brand', ''))), ''), 20) end,
    case when v_card and coalesce(p->>'last4', '') ~ '^[0-9]{4}$' then p->>'last4' end,
    case when v_card and upper(coalesce(p->>'country', '')) ~ '^[A-Z]{2}$' then upper(p->>'country') end,
    v_at)
  on conflict (charge) do nothing;
  return found;
end $$;

-- Whether a charge is kept already (so Stripe isn't asked about it again)
create or replace function public.card_block_known(p_charge text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from card_blocks where charge = p_charge)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Linked accounts: the card tried, as a card paid with is (identity_keys_payment_card(), migration 130)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.identity_keys drop constraint if exists identity_keys_source_check;
alter table public.identity_keys add constraint identity_keys_source_check
  check (source in ('profile', 'delivery', 'cashout', 'seller_bank', 'topup', 'device', 'payment', 'saved', 'blocked'));

create or replace function public.identity_keys_card_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.fingerprint is not null then
      perform identity_key_put(new.user_id, 'card', new.fingerprint, 'blocked', new.blocked_at);
    end if;
  exception when others then
    raise warning 'card key for blocked payment % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_card_blocks_identity_keys on public.card_blocks;
create trigger zz_card_blocks_identity_keys after insert on public.card_blocks
  for each row execute function public.identity_keys_card_block();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The risk score: migration 100's limits with the cards Stripe blocked a payment on (each card once, for 90 days:
--    30 points, 50 for two cards, 60 for three or more), and migration 130's member_risk() with them added. Held to
--    those by unit cardblocks.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.risk_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"levels": {"elevated": 30, "high": 60}, "max": 99, "days": 365, "cardDays": 90, "cashoutDays": 30, "newDays": 30,
           "points": {"linked_closed": [40], "linked_bidder": [35], "shill_seller": [30], "bank_changed": [30], "bid_circle": [25],
                      "bid_shield": [25], "chargeback": [50], "card_highest": [40], "card_elevated": [20], "card_blocked": [30, 50, 60],
                      "unpaid": [20, 45], "not_sent": [15, 30], "disputes": [15, 30], "dispute_open": [10], "negative": [5, 10, 20],
                      "cashout_card": [20], "cashout_name": [15], "new": [10]}}'::jsonb
$$;

-- A member's risk as it is now (migration 130's, with the cards Stripe blocked a payment of theirs on)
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

  -- the cards Stripe blocked a card payment of theirs to us on as too risky in the last 90 days (migration 147): each
  -- card once, so trying one card again isn't counted again (a payment without Stripe's code for its card counts alone)
  select count(distinct coalesce(fingerprint, charge))::int, max(blocked_at), max(risk_score)::int into n, v_at, v_s1
    from card_blocks where user_id = p_user and blocked_at > now() - make_interval(days => (v->>'cardDays')::int);
  v_out := array_append(v_out, risk_reason('card_blocked', n, jsonb_build_object('at', v_at, 'score', v_s1)));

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

-- A card payment Stripe blocked: its member's risk worked out again (never stopping the block being kept: risk_touch())
create or replace function public.risk_on_card_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array[new.user_id]);
  return null;
end $$;
drop trigger if exists zzz_card_blocks_risk on public.card_blocks;
create trigger zzz_card_blocks_risk after insert on public.card_blocks
  for each row execute function public.risk_on_card_block();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Staff: a member's card payments Stripe blocked, the newest 20, each with what it was for, the card tried (its
--    brand, last four digits and country), why and Radar's rating
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_member_card_blocks(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'amount', b.amount, 'currency', b.currency, 'at', b.blocked_at,
             'what', case b.kind when 'topup' then t.reference when 'listing_fee' then l.title when 'store' then s.name end,
             'lot', case when b.kind = 'listing_fee' then l.id end,
             'brand', b.brand, 'last4', b.last4, 'country', b.country, 'reason', b.reason, 'risk', b.risk, 'score', b.risk_score::int)
             order by b.blocked_at desc, b.id desc)
      from (select * from card_blocks where user_id = p_user order by blocked_at desc, id desc limit 20) b
      left join balance_topups t on b.kind = 'topup' and t.id = b.item
      left join lots l on b.kind = 'listing_fee' and l.id = b.item
      left join stores s on b.kind = 'store' and s.id = b.item), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Kept for 2 years, and deleted with the account unless we closed it first (as identity_keys_forget(), migration 99)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.card_blocks_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from card_blocks where blocked_at < now() - make_interval(days => (card_block_limits()->>'keepDays')::int);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.card_blocks_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null and old.deleted_at is null and new.suspended_at is null then
    delete from card_blocks where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_card_blocks_forget on public.profiles;
create trigger zz_profile_card_blocks_forget after update of deleted_at on public.profiles
  for each row execute function public.card_blocks_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what: the table and keeping a block are the server's; staff's reading checks is_admin() itself
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on public.card_blocks from public, anon, authenticated;
grant select, insert, update, delete on public.card_blocks to service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'public.card_block_limits()', 'public.card_block(jsonb)', 'public.card_block_known(text)', 'public.identity_keys_card_block()',
    'public.member_risk(uuid)', 'public.risk_on_card_block()', 'public.card_blocks_prune()', 'public.card_blocks_forget()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.admin_member_card_blocks(uuid) from public, anon;
grant execute on function public.admin_member_card_blocks(uuid) to authenticated, service_role;
