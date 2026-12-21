-- Risk scores (migration 100; register section 54; docs/ecosystem-plan.md, stage 4): each member's risk, worked out
-- from what's on their account, with the reasons behind it, so our team looks at the riskiest first. Stripe Radar
-- scores each card payment this way (a risk level of normal, elevated or highest, with the insights behind it: 65 and 75
-- out of 99 by default), Trade Me's Trust & Safety team watches card payments around the clock and buyers who don't pay
-- "won't last very long", and eBay lets sellers block buyers with 2 unpaid items in 12 months. Nothing is decided by it:
-- it puts who to look at first at the top, and a person decides (Privacy "Risk scores" and "Decisions made with computer
-- programs": APP 1.7 and 1.8, in force from 10 December 2026).
--
--   1. Stripe's rating of each card top-up (Radar's risk level, and its score where the account has Radar for Fraud
--      Teams), kept with the card, once (topup_card()).
--   2. The score: risk_limits() (= RISK_LIMITS in src/lib/riskWords.ts), risk_reason(), member_risk(): each reason with
--      its points, the score (up to 99), elevated from 30 and high from 60.
--   3. member_risks: the members at elevated or high risk now, worked out again whenever something behind it changes
--      (risk_mark(), from the triggers below) and daily (risk_sweep(), the clocks), with when it went high and what our
--      team said about it.
--   4. The queue: a member at high risk with no pattern of theirs in it already (kind 'risk', the next business day),
--      until someone says it looks fine (it comes back only if it goes up); every item carries its member's risk.
--   5. Staff: admin_member_risk() (a member's page), admin_risk_seen() ("Looks fine", saying what was checked), the
--      members list's riskiest (the API) and Balances' cash-outs (balance_totals()).

-- 1. Stripe's rating of a card top-up
alter table public.balance_topups add column if not exists card_risk text
  check (card_risk is null or card_risk in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown'));
alter table public.balance_topups add column if not exists card_risk_score smallint
  check (card_risk_score is null or card_risk_score between 0 and 100);

-- What Stripe tells us about the card a top-up was paid with (migration 99), and now how risky its checks rated the
-- payment: each kept once, only for a paid card top-up. A card without a code still has its rating kept.
drop function if exists public.topup_card(bigint, text, text, text, text);
create or replace function public.topup_card(p_topup bigint, p_fingerprint text, p_brand text, p_last4 text, p_country text,
  p_risk text default null, p_risk_score int default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_card boolean := coalesce(p_fingerprint, '') ~ '^[A-Za-z0-9]{8,64}$';
  v_risk text := case when lower(coalesce(p_risk, '')) in ('normal', 'elevated', 'highest', 'not_assessed', 'unknown') then lower(p_risk) end;
  v_score int := case when p_risk_score between 0 and 100 then p_risk_score end;
begin
  if not v_card and v_risk is null then return false; end if;
  update balance_topups
     set card_fingerprint = case when v_card and card_fingerprint is null then p_fingerprint else card_fingerprint end,
         card_brand = case when v_card and card_fingerprint is null then left(nullif(lower(trim(coalesce(p_brand, ''))), ''), 20) else card_brand end,
         card_last4 = case when v_card and card_fingerprint is null then (case when p_last4 ~ '^[0-9]{4}$' then p_last4 end) else card_last4 end,
         card_country = case when v_card and card_fingerprint is null
                             then (case when upper(coalesce(p_country, '')) ~ '^[A-Z]{2}$' then upper(p_country) end) else card_country end,
         card_risk = coalesce(card_risk, v_risk),
         card_risk_score = case when card_risk is null and v_risk is not null then v_score else card_risk_score end
   where id = p_topup and method = 'card' and status = 'paid'
     and ((v_card and card_fingerprint is null) or (v_risk is not null and card_risk is null));
  return found;
end $$;

-- 2. The score
create or replace function public.risk_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"levels": {"elevated": 30, "high": 60}, "max": 99, "days": 365, "cardDays": 90, "cashoutDays": 30, "newDays": 30,
           "points": {"linked_closed": [40], "linked_bidder": [35], "shill_seller": [30], "bank_changed": [30], "bid_circle": [25],
                      "bid_shield": [25], "chargeback": [50], "card_highest": [40], "card_elevated": [20], "unpaid": [20, 45],
                      "not_sent": [15, 30], "disputes": [15, 30], "dispute_open": [10], "negative": [5, 10, 20],
                      "cashout_card": [20], "cashout_name": [15], "new": [10]}}'::jsonb
$$;

-- A reason with its points, for how many times it's there (the last number for that many or more); null when it isn't
create or replace function public.risk_reason(p_key text, p_count int, p_facts jsonb default '{}'::jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select case when coalesce(p_count, 0) < 1 or not (risk_limits()->'points' ? p_key) then null
    else jsonb_build_object('key', p_key, 'count', p_count,
      'points', (risk_limits()->'points'->p_key->>(least(p_count, jsonb_array_length(risk_limits()->'points'->p_key)) - 1))::int,
      'facts', jsonb_strip_nulls(coalesce(p_facts, '{}'::jsonb))) end
$$;

create index if not exists sale_problems_invoice on public.sale_problems (invoice_id);

-- A member's risk as it is now: each reason (the biggest first) with its points, the score and its level. Patterns
-- count while they're open; a disputed card payment, a sale that fell through or was cancelled, a dispute report and
-- negative feedback for a year; Stripe's rating of a card top-up for 90 days; a cash-out for 30; a new account for its
-- first 30 days. Null for someone who isn't a member.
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
  -- a listing fee, or a business's monthly invoice
  select count(distinct s.intent)::int, max(s.created) into n, v_at
    from (select t.provider_ref i from balance_topups t where t.user_id = p_user and t.method = 'card' and t.provider_ref is not null
          union select f.stripe_payment_intent from listing_fees f where f.seller_id = p_user and f.stripe_payment_intent is not null
          union select b.stripe_payment_intent from billing_payments b join billing_accounts a on a.id = b.account_id
                 where a.user_id = p_user and b.stripe_payment_intent is not null) m
    join stripe_lines s on s.intent = m.i
   where s.category = 'dispute' and s.amount < 0 and s.created > v_year
     and not exists (select 1 from stripe_lines x where x.intent = s.intent and x.category = 'dispute_reversal');
  v_out := array_append(v_out, risk_reason('chargeback', n, jsonb_build_object('at', v_at)));

  -- Stripe's rating of their card top-ups in the last 90 days: the worse of highest and elevated
  select count(*) filter (where card_risk = 'highest')::int, count(*) filter (where card_risk = 'elevated')::int,
         max(card_risk_score) filter (where card_risk = 'highest'), max(card_risk_score) filter (where card_risk = 'elevated'),
         max(paid_at) filter (where card_risk = 'highest'), max(paid_at) filter (where card_risk = 'elevated')
    into n, n2, v_s1, v_s2, v_at, v_at2
    from balance_topups
   where user_id = p_user and method = 'card' and status = 'paid' and card_risk in ('elevated', 'highest')
     and paid_at > now() - make_interval(days => (v->>'cardDays')::int);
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

-- 3. The members at elevated or high risk now (no row: normal), with when it went high, when it last went up, and what
--    our team said about it (seen_*, at the score it had then)
create table if not exists public.member_risks (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  score smallint not null check (score between 1 and 99),
  level text not null check (level in ('elevated', 'high')),
  reasons jsonb not null default '[]'::jsonb,
  worked_at timestamptz not null default now(),
  high_since timestamptz,
  rose_at timestamptz not null default now(),
  seen_at timestamptz,
  seen_by uuid references public.profiles(id) on delete set null,
  seen_note text check (seen_note is null or char_length(seen_note) <= 500),
  seen_score smallint,
  check ((level = 'high') = (high_since is not null)),
  check ((seen_at is null) = (seen_score is null))
);
create index if not exists member_risks_score on public.member_risks (score desc, worked_at);
create index if not exists member_risks_worked on public.member_risks (worked_at);
alter table public.member_risks enable row level security; -- no policies: the server and these functions only

-- Worked out again and kept: elevated or high is kept (what our team said stays with it), anything less (or a deleted
-- account) isn't. What it found.
create or replace function public.risk_mark(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; v_score int; v_level text;
begin
  if p_user is null then return null; end if;
  v := member_risk(p_user);
  v_score := coalesce((v->>'score')::int, 0);
  v_level := v->>'level';
  if v is null or v_level is distinct from 'elevated' and v_level is distinct from 'high'
     or exists (select 1 from profiles where id = p_user and deleted_at is not null) then
    delete from member_risks where user_id = p_user;
    return v;
  end if;
  insert into member_risks as m (user_id, score, level, reasons, worked_at, high_since, rose_at)
  values (p_user, v_score, v_level, v->'reasons', now(), case when v_level = 'high' then now() end, now())
  on conflict (user_id) do update set
    score = excluded.score, level = excluded.level, reasons = excluded.reasons, worked_at = now(),
    high_since = case when excluded.level <> 'high' then null when m.level = 'high' then m.high_since else now() end,
    rose_at = case when excluded.score > m.score then now() else m.rose_at end;
  return v;
end $$;

-- From a trigger: worked out again for each member, never stopping what changed it
create or replace function public.risk_touch(p_users uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  for u in select distinct x from unnest(coalesce(p_users, '{}'::uuid[])) x where x is not null loop
    begin
      perform risk_mark(u);
    exception when others then
      raise warning 'risk_mark %: %', u, sqlerrm;
    end;
  end loop;
end $$;

-- What's behind it changed: a pattern found or dealt with (its member, and a linked bidder's seller)
create or replace function public.risk_on_pattern() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array[new.user_id, case when new.kind = 'linked_bidder' then new.other_id end]);
  return null;
end $$;
drop trigger if exists zzz_member_patterns_risk on public.member_patterns;
create trigger zzz_member_patterns_risk after insert or update of status on public.member_patterns
  for each row execute function public.risk_on_pattern();

-- Stripe's rating of a card top-up
create or replace function public.risk_on_topup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array[new.user_id]);
  return null;
end $$;
drop trigger if exists zzz_topups_risk on public.balance_topups;
create trigger zzz_topups_risk after update of card_risk on public.balance_topups
  for each row when (new.card_risk is distinct from old.card_risk) execute function public.risk_on_topup();

-- A card payment disputed with the bank, or won back: whose payment it was
create or replace function public.risk_on_stripe_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.intent is not null then
    perform risk_touch(array(
      select t.user_id from balance_topups t where t.provider_ref = new.intent
      union select f.seller_id from listing_fees f where f.stripe_payment_intent = new.intent
      union select a.user_id from billing_payments b join billing_accounts a on a.id = b.account_id where b.stripe_payment_intent = new.intent));
  end if;
  return null;
end $$;
drop trigger if exists zzz_stripe_lines_risk on public.stripe_lines;
create trigger zzz_stripe_lines_risk after insert on public.stripe_lines
  for each row when (new.category in ('dispute', 'dispute_reversal')) execute function public.risk_on_stripe_line();

-- A sale that fell through, decided: its buyer
create or replace function public.risk_on_sale_problem() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array(select i.buyer_id from invoices i where i.id = new.invoice_id));
  return null;
end $$;
drop trigger if exists zzz_sale_problems_risk on public.sale_problems;
create trigger zzz_sale_problems_risk after update of status on public.sale_problems
  for each row when (new.status is distinct from old.status) execute function public.risk_on_sale_problem();

-- A sale cancelled because it wasn't sent in time: its seller
create or replace function public.risk_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array(select l.seller_id from lots l where l.id = new.lot_id));
  return null;
end $$;
drop trigger if exists zzz_invoices_risk on public.invoices;
create trigger zzz_invoices_risk after update of status on public.invoices
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled' and new.cancel_reason is not distinct from 'not_sent')
  execute function public.risk_on_invoice();

-- A dispute report filed, or closed: its seller
create or replace function public.risk_on_dispute() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array[new.seller_id]);
  return null;
end $$;
drop trigger if exists zzz_trade_disputes_risk on public.trade_disputes;
create trigger zzz_trade_disputes_risk after insert or update of status, outcome, sale_cancelled on public.trade_disputes
  for each row execute function public.risk_on_dispute();

-- Negative feedback left, or taken down: who it's about
create or replace function public.risk_on_feedback() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.rating = 'negative' or (tg_op = 'UPDATE' and old.rating = 'negative') then
    perform risk_touch(array[new.to_id]);
  end if;
  return null;
end $$;
drop trigger if exists zzz_member_feedback_risk on public.member_feedback;
create trigger zzz_member_feedback_risk after insert or update of rating, removed_at on public.member_feedback
  for each row execute function public.risk_on_feedback();

-- A cash-out asked for
create or replace function public.risk_on_withdrawal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform risk_touch(array[new.user_id]);
  return null;
end $$;
drop trigger if exists zzz_withdrawals_risk on public.balance_withdrawals;
create trigger zzz_withdrawals_risk after insert on public.balance_withdrawals
  for each row execute function public.risk_on_withdrawal();

-- An account deleted: its risk goes with it
create or replace function public.risk_on_profile_gone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from member_risks where user_id = new.id;
  return null;
end $$;
drop trigger if exists zzz_profile_risk_gone on public.profiles;
create trigger zzz_profile_risk_gone after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null) execute function public.risk_on_profile_gone();

-- Daily (the clocks): each one kept, worked out again, so what's run its time (a year, 90 days, a new account's first
-- 30) comes off. How many, and how many are high and elevated now.
create or replace function public.risk_sweep(p_limit int default 5000) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid; n int := 0;
begin
  for u in select user_id from member_risks where worked_at < now() - interval '20 hours' order by worked_at limit greatest(coalesce(p_limit, 5000), 1) loop
    perform risk_mark(u);
    n := n + 1;
  end loop;
  return jsonb_build_object('worked', n, 'high', (select count(*) from member_risks where level = 'high'),
    'elevated', (select count(*) from member_risks where level = 'elevated'));
end $$;

-- 4. The queue
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "risk": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "invoicing": 1, "cashout": 1}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'risk', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'invoicing', 'cashout'));

-- Everything members are waiting on our team for (migration 99's), and now members at high risk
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

-- Everything in the queue, as migration 97 had it, with each item's member's id and risk, and how many are about a member
-- at elevated or high risk
create or replace function public.admin_queue(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_me uuid := (select auth.uid());
  v_kind text := nullif(trim(coalesce(p_kind, '')), '');
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_kind is not null and not (queue_days() ? v_kind) then v_kind := null; end if;
  return (
    with x as (
      select q.kind, q.item, q.came, q.ready, q.due, q.who, q.facts, c.staff_id, c.taken_at,
             nullif(trim(concat_ws(' ', sp.first_name, sp.last_name)), '') as staff_name,
             nullif(trim(concat_ws(' ', wp.first_name, wp.last_name)), '') as who_name, mn.name as who_member,
             mr.score as risk_score, mr.level as risk_level
        from queue_items() q
        left join queue_claims c on c.kind = q.kind and c.item = q.item and c.taken_at >= q.came
        left join profiles sp on sp.id = c.staff_id
        left join profiles wp on wp.id = q.who
        left join member_names mn on mn.user_id = q.who
        left join member_risks mr on mr.user_id = q.who)
    select jsonb_build_object(
      'now', v_now,
      'total', (select count(*) from x),
      'ready', (select count(*) from x where x.ready is null or x.ready <= v_now),
      'overdue', (select count(*) from x where x.due <= v_now),
      'mine', (select count(*) from x where x.staff_id = v_me),
      'risky', (select count(*) from x where x.risk_level is not null),
      'counts', (select jsonb_object_agg(k.key, jsonb_build_object(
                    'open', (select count(*) from x where x.kind = k.key),
                    'overdue', (select count(*) from x where x.kind = k.key and x.due <= v_now)))
                   from jsonb_each(queue_days()) k),
      'items', coalesce((select jsonb_agg(jsonb_build_object(
                    'kind', y.kind, 'id', y.item, 'came', y.came, 'ready', y.ready, 'due', y.due,
                    'who', case when y.who is null then null else jsonb_build_object('id', y.who, 'name', y.who_name, 'member', y.who_member) end,
                    'risk', case when y.risk_level is null then null else jsonb_build_object('score', y.risk_score, 'level', y.risk_level) end,
                    'facts', y.facts,
                    'claim', case when y.staff_id is null then null
                                  else jsonb_build_object('name', coalesce(y.staff_name, 'Staff'), 'me', y.staff_id = v_me, 'at', y.taken_at) end)
                  order by (y.ready is not null and y.ready > v_now), y.due, y.came, y.kind, y.item)
                 from (select * from x where v_kind is null or x.kind = v_kind
                        order by (x.ready is not null and x.ready > v_now), x.due, x.came, x.kind, x.item limit 300) y), '[]'::jsonb)));
end $$;

-- 5. Staff
-- A member's risk on their page: worked out again now, with when it went high and what our team said about it
create or replace function public.admin_member_risk(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; m record;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v := risk_mark(p_user);
  if v is null then raise exception 'member_not_found'; end if;
  select r.high_since, r.seen_at, r.seen_note, r.seen_score, nullif(trim(concat_ws(' ', s.first_name, s.last_name)), '') seen_name
    into m from member_risks r left join profiles s on s.id = r.seen_by where r.user_id = p_user;
  return v || jsonb_build_object('worked_at', now(), 'high_since', m.high_since,
    'seen', case when m.seen_at is null then null else jsonb_build_object('at', m.seen_at, 'by', m.seen_name, 'note', m.seen_note, 'score', m.seen_score) end);
end $$;

-- "Looks fine", saying what was checked: a member at high risk leaves the queue until their risk goes up
create or replace function public.admin_risk_seen(p_user uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_note text := left(btrim(coalesce(p_note, '')), 500); v_score int;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_needed'; end if;
  perform risk_mark(p_user);
  update member_risks set seen_at = now(), seen_by = (select auth.uid()), seen_note = v_note, seen_score = score
   where user_id = p_user returning score into v_score;
  if not found then raise exception 'risk:their risk isn''t elevated or high now'; end if;
  return jsonb_build_object('seen', true, 'score', v_score);
end $$;

-- Balances (migration 99), with each cash-out's member's risk
create or replace function public.balance_totals() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_admin() then null else jsonb_build_object(
    'held', (select coalesce(sum(amount), 0) from balance_entries),
    'members', (select count(distinct user_id) from balance_entries),
    'in_debt', (select count(*) from (select user_id from balance_entries group by 1 having sum(amount) < 0) x),
    'topup_fees_30d', (select coalesce(sum(fee), 0) from balance_topups where status = 'paid' and paid_at > now() - interval '30 days'),
    'withdrawal_fees_30d', (select coalesce(sum(fee), 0) from balance_withdrawals where status = 'paid' and paid_at > now() - interval '30 days'),
    'withdrawals_open', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'user_id', w.user_id, 'amount', w.amount, 'payout', w.payout,
                          'name', w.account_name, 'bsb', w.bsb, 'account', w.account_number, 'at', w.requested_at,
                          'held_at', w.held_at, 'held_reason', w.held_reason, 'risks', cashout_risks(w.id),
                          'risk', (select jsonb_build_object('score', r.score, 'level', r.level) from member_risks r where r.user_id = w.user_id))
                          order by w.requested_at), '[]'::jsonb)
                          from balance_withdrawals w where w.status = 'requested'),
    'topups_waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'reference', t.reference, 'total', t.total,
                          'method', t.method, 'at', t.created_at) order by t.created_at), '[]'::jsonb)
                          from balance_topups t where t.status = 'pending' and t.method <> 'card' and t.created_at > now() - interval '14 days')) end
$$;

-- What's there already, worked out once: everyone something adds to the risk of (a new account alone never makes it
-- elevated, so it isn't looked for)
do $$
declare u uuid;
begin
  for u in
    select user_id from member_patterns where status = 'open'
    union select other_id from member_patterns where status = 'open' and kind = 'linked_bidder'
    union select user_id from balance_topups where card_risk in ('elevated', 'highest')
    union select i.buyer_id from sale_problems sp join invoices i on i.id = sp.invoice_id where sp.status = 'approved'
    union select l.seller_id from invoices i join lots l on l.id = i.lot_id where i.status = 'cancelled' and i.cancel_reason = 'not_sent'
    union select seller_id from trade_disputes
    union select to_id from member_feedback where rating = 'negative' and removed_at is null
    union select user_id from balance_withdrawals where requested_at > now() - interval '30 days'
    union select t.user_id from stripe_lines s join balance_topups t on t.provider_ref = s.intent where s.category = 'dispute'
    union select f.seller_id from stripe_lines s join listing_fees f on f.stripe_payment_intent = s.intent where s.category = 'dispute'
  loop
    if u is not null then perform risk_mark(u); end if;
  end loop;
end $$;

-- 6. Who can use what: the score, the clock's and the triggers' functions are the server's; staff's check is_admin()
--    themselves
revoke all on function public.risk_limits() from public, anon;
grant execute on function public.risk_limits() to authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'public.topup_card(bigint, text, text, text, text, text, int)', 'public.risk_reason(text, int, jsonb)', 'public.member_risk(uuid)',
    'public.risk_mark(uuid)', 'public.risk_touch(uuid[])', 'public.risk_on_pattern()', 'public.risk_on_topup()', 'public.risk_on_stripe_line()',
    'public.risk_on_sale_problem()', 'public.risk_on_invoice()', 'public.risk_on_dispute()', 'public.risk_on_feedback()',
    'public.risk_on_withdrawal()', 'public.risk_on_profile_gone()', 'public.risk_sweep(int)', 'public.queue_items()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.admin_member_risk(uuid) from public, anon;
revoke all on function public.admin_risk_seen(uuid, text) from public, anon;
revoke all on function public.admin_queue(text) from public, anon;
revoke all on function public.balance_totals() from public, anon;
grant execute on function public.admin_member_risk(uuid) to authenticated, service_role;
grant execute on function public.admin_risk_seen(uuid, text) to authenticated, service_role;
grant execute on function public.admin_queue(text) to authenticated, service_role;
grant execute on function public.balance_totals() to authenticated, service_role;
revoke all on public.member_risks from anon, authenticated;
grant select, insert, update, delete on public.member_risks to service_role;
