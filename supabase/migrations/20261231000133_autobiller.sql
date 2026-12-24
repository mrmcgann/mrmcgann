-- Autobiller, the Trade Me way (migration 133; register section 81; docs/ecosystem-plan.md, stage 6, part 4). Rory (25
-- December 2026, "Okay next" after saved cards): Trade Me's Autobiller, "a post-paid option for your Trade Me account".
-- With it on, a fee can take the member's balance into debt, and any outstanding balance is charged weekly to the card
-- they chose; Trade Me emails the day before with the amount, and they can still top up themselves. It needs the balance
-- at $0.00 or more to turn on (any fees owed paid first), it's turned on and off on the website, and a charge that fails
-- turns it off (what's owed is paid before it goes back on). Trade Me's weekly charge is on Thursdays.
--
--   1. autobiller: one a member: on or off, the saved card it charges, when they agreed and to which terms, and why it
--      last went off. Turning it on, or changing its card, has the member's bank check the card for later charges first
--      (the API's SetupIntent, off session, the member there): it's on once that passes.
--   2. autobiller_charges: each week's charge. Wednesday from 9 am Brisbane time, what each member with it on owes is
--      emailed to them (never more is charged: anything owed after that waits for the next week). Thursday from 9 am it's
--      charged as a top-up of what's still owed, at most what they were told, with the usual top-up fee (the same however
--      a member pays: migration 50). Paid, it's on the balance like any top-up; declined, Autobiller goes off and the
--      member's told what they owe. Never charged more than two days late: the clock being down waits for next week.
--   3. While it's on, fees can take the balance into debt by up to $500 between charges: a listing fee or promotion paid
--      from the balance, a higher price band, and listing while something's owed (autobiller_room()).
--   4. In debt, a top-up of exactly what's owed is allowed below the minimum (Trade Me: "when your Trade Me account
--      balance is in debt there is no minimum top up").
--   5. Removing the card it charges, a card Stripe says is gone, a suspended account and a deleted one turn it off.
--   6. Staff see it on a member's page and can turn it off, saying why (Trade Me's terms: it can end an authority and ask
--      for top-ups another way). Site health watches the weekly charges.
--   7. The terms' version: 25 December 2026.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The rules, and the day
-- ---------------------------------------------------------------------------------------------------------------------
-- The charge day (ISO weekday: Thursday), the hour (Brisbane) its notice and its charges start, the most fees can take the
-- balance below zero between charges, the least owed that's charged (less waits a week), how many times a charge is tried
-- when Stripe doesn't answer, and how many days late it can still be charged. AUTOBILLER_LIMITS in src/lib/autobiller.ts,
-- held to this by unit autobiller.
create or replace function public.autobiller_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"day": 4, "hour": 9, "limit": 500, "least": 1, "tries": 6, "late": 2}'::jsonb
$$;

-- The next charge day after a day (Brisbane's): next Thursday, never the day itself. = nextChargeDay().
create or replace function public.autobiller_next_day(p_today date) returns date
language sql immutable set search_path = public as $$
  select p_today + 1 + ((((autobiller_limits()->>'day')::int - extract(isodow from p_today + 1)::int) + 7) % 7)
$$;

-- "$1,234.50" for the notices
create or replace function public.autobiller_money(p numeric) returns text
language sql immutable set search_path = public as $$ select '$' || to_char(coalesce(p, 0), 'FM999,999,990.00') $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The tables: the server's alone (members read their own through my_autobiller() and my_balance(), staff through
--    admin_member_autobiller())
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.autobiller (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  status text not null default 'off' check (status in ('off', 'on')),
  card_id bigint,                                     -- the saved card it charges (no key: removing it turns this off, below)
  terms text check (terms is null or char_length(terms) <= 40),   -- the terms' version they agreed to
  agreed_at timestamptz,
  on_at timestamptz,                                  -- on since
  -- a card being checked with the member's bank for later charges, to turn it on or change its card
  check_card bigint,
  check_intent text check (check_intent is null or check_intent ~ '^(seti|test)_[A-Za-z0-9_]{3,250}$'),
  check_terms text check (check_terms is null or char_length(check_terms) <= 40),
  check_at timestamptz,
  -- why it last went off: the member, a charge that failed, its card removed or expired, our team, the account suspended or closed
  off_at timestamptz,
  off_why text check (off_why is null or off_why in ('member', 'failed', 'card', 'expired', 'staff', 'suspended', 'closed')),
  off_note text check (off_note is null or char_length(off_note) <= 300),
  off_by uuid,
  constraint autobiller_on check (status = 'off' or (card_id is not null and agreed_at is not null and on_at is not null))
);

create table if not exists public.autobiller_charges (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  card_id bigint,
  card_name text not null check (char_length(card_name) between 3 and 60),   -- "Visa ending 4242", as the member was told
  due_on date not null,                                                        -- its Thursday (Brisbane)
  owed numeric(12,2) not null check (owed > 0),                                -- what they owed when they were told: never more is charged
  fee numeric(12,2) not null check (fee >= 0),
  total numeric(12,2) not null check (total = owed + fee),
  status text not null default 'told' check (status in ('told', 'charging', 'paid', 'failed', 'cancelled')),
  -- why one was never charged: paid already, Autobiller turned off, its card gone, the account suspended or closed, too late
  why text check (why is null or why in ('paid', 'off', 'card', 'suspended', 'closed', 'late')),
  topup_id bigint references public.balance_topups(id),
  charged numeric(12,2) check (charged is null or charged > 0),                -- what was charged (the top-up and its fee)
  intent text check (intent is null or intent ~ '^(pi|test)_[A-Za-z0-9_]{3,250}$'),
  failure text check (failure is null or char_length(failure) <= 300),          -- the bank's words, when it was declined
  tries int not null default 0,
  lease_until timestamptz,
  told_at timestamptz not null default now(),
  charged_at timestamptz,
  done_at timestamptz,
  unique (user_id, due_on)
);
create index if not exists autobiller_charges_open on public.autobiller_charges (due_on) where status in ('told', 'charging');
create index if not exists autobiller_charges_user on public.autobiller_charges (user_id, due_on desc);
create index if not exists autobiller_charges_topup on public.autobiller_charges (topup_id) where topup_id is not null;
create index if not exists autobiller_on on public.autobiller (user_id) where status = 'on';

alter table public.autobiller enable row level security;          -- no policies: the server and these functions only
alter table public.autobiller_charges enable row level security;
revoke all on public.autobiller, public.autobiller_charges from public, anon, authenticated;
drop trigger if exists zz_audit_admin on public.autobiller;
create trigger zz_audit_admin after insert or update or delete on public.autobiller
  for each row execute function public.audit_admin_write('user_id');

-- A top-up Autobiller made is said to be Autobiller's (its notice says what it paid)
alter table public.balance_topups add column if not exists source text not null default 'member';
alter table public.balance_topups drop constraint if exists balance_topups_source;
alter table public.balance_topups add constraint balance_topups_source check (source in ('member', 'autobiller'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. How far fees can take the balance below zero: Autobiller's limit while it's on, else nothing. Asked by the member
--    themselves, our team or the server (the publish check runs as whoever publishes); nobody else learns it.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.autobiller_room(p_user uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select case when p_user is not null
                and ((select auth.uid()) is null or (select auth.uid()) = p_user or (select is_admin()))
                and exists (select 1 from autobiller a join profiles p on p.id = a.user_id
                             where a.user_id = p_user and a.status = 'on' and not coalesce(p.suspended, false) and p.deleted_at is null)
              then (autobiller_limits()->>'limit')::numeric else 0 end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. What the member (and our team) sees: on or off, the card, the week's charge, why it went off; never Stripe's ids
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.autobiller_charge_doc(x public.autobiller_charges) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', x.id, 'due_on', x.due_on, 'owed', x.owed, 'fee', x.fee, 'total', x.total, 'charged', x.charged,
    'status', x.status, 'why', x.why, 'failure', x.failure, 'card', x.card_name, 'told_at', x.told_at, 'done_at', x.done_at)
$$;

create or replace function public.autobiller_doc(p_user uuid, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := (p_now at time zone 'Australia/Brisbane')::date;
  a public.autobiller%rowtype; c public.saved_cards%rowtype; x public.autobiller_charges%rowtype; v_bal numeric := balance_of(p_user);
  v_on boolean;
begin
  select * into a from autobiller where user_id = p_user;
  v_on := coalesce(a.status, 'off') = 'on';
  if v_on then select * into c from saved_cards where id = a.card_id and user_id = p_user; end if;
  select * into x from autobiller_charges where user_id = p_user and status in ('told', 'charging') order by due_on, id limit 1;
  return jsonb_build_object(
    'on', v_on,
    'card', case when c.id is not null then saved_card_doc(c, v_today) end,
    'since', case when v_on then a.on_at end,
    'agreed_at', case when v_on then a.agreed_at end,
    'terms', case when v_on then a.terms end,
    'checking', a.check_intent is not null,
    'off', case when not v_on and a.off_at is not null then jsonb_build_object('at', a.off_at, 'why', a.off_why,
             'note', case when a.off_why in ('failed', 'staff') then a.off_note end) end,
    'balance', v_bal, 'owe', greatest(-v_bal, 0),
    'next_on', case when v_on then coalesce(x.due_on, autobiller_next_day(v_today)) end,
    'charge', case when x.id is not null then autobiller_charge_doc(x) end,
    'limits', autobiller_limits());
end $$;

-- The member's own: the above, the cards they can choose (in date), the charges so far, and the terms' version to agree to
create or replace function public.my_autobiller() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := (now() at time zone 'Australia/Brisbane')::date; p public.profiles%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where id = v_uid;
  return autobiller_doc(v_uid) || jsonb_build_object(
    'authenticated', p.authenticated_at is not null,
    'version', (select value->>'buyer_version' from settings where key = 'terms'),
    'cards', coalesce((select jsonb_agg(saved_card_doc(c, v_today) order by coalesce(c.used_at, c.added_at) desc, c.id desc)
                         from saved_cards c where c.user_id = v_uid and saved_card_state(c.exp_month, c.exp_year, v_today) <> 'expired'), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(autobiller_charge_doc(x) order by x.due_on desc, x.id desc)
                           from (select * from autobiller_charges where user_id = v_uid order by due_on desc, id desc limit 12) x), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Turning it on, or changing its card: the member's card checked with their bank first (the API's part), then on
-- ---------------------------------------------------------------------------------------------------------------------
-- The member's choice, checked and kept while their bank checks the card: the customer and payment method for the API.
create or replace function public.autobiller_check_start(p_user uuid, p_card bigint, p_terms text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  p public.profiles%rowtype; c public.saved_cards%rowtype; a public.autobiller%rowtype; v_bal numeric;
begin
  select * into p from profiles where id = p_user;
  if not found or p.deleted_at is not null then raise exception 'autobiller:we couldn''t find your account'; end if;
  if coalesce(p.suspended, false) then raise exception 'account_suspended'; end if;
  if p.authenticated_at is null then raise exception 'not_authenticated'; end if;
  if coalesce(p_terms, '') is distinct from coalesce((select value->>'buyer_version' from settings where key = 'terms'), '') then
    raise exception 'autobiller:the terms have changed since you opened this page. Read them again, then tick to agree';
  end if;
  select * into c from saved_cards where id = p_card and user_id = p_user;
  if not found then raise exception 'autobiller:we couldn''t find that card. Choose one of your saved cards'; end if;
  if saved_card_state(c.exp_month, c.exp_year, v_today) = 'expired' then
    raise exception 'autobiller:that card has expired. Save your new card, then choose it';
  end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || p_user::text));
  select * into a from autobiller where user_id = p_user for update;
  -- turning it on needs the balance at $0.00 or more (what's owed paid first); changing its card needs nothing more
  if coalesce(a.status, 'off') = 'off' then
    v_bal := balance_of(p_user);
    if v_bal < 0 then raise exception 'autobiller_owe:%', trim_scale(-v_bal); end if;
  elsif a.card_id = p_card then
    raise exception 'autobiller:Autobiller already charges that card';
  end if;
  insert into autobiller (user_id) values (p_user) on conflict (user_id) do nothing;
  update autobiller set check_card = p_card, check_terms = p_terms, check_at = now(), check_intent = null where user_id = p_user;
  return jsonb_build_object('customer', p.stripe_customer_id, 'method', c.method, 'name', saved_card_name(c.brand, c.last4));
end $$;

-- The bank's check under way: the setup intent it belongs to (the member's return and Stripe's message finish it by this)
create or replace function public.autobiller_check_intent(p_user uuid, p_intent text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_intent, '') !~ '^(seti|test)_[A-Za-z0-9_]{3,250}$' then return false; end if;
  update autobiller set check_intent = p_intent where user_id = p_user and check_card is not null;
  return found;
end $$;

-- The bank said no, or the member gave up: the check ends, and Autobiller stays as it was
create or replace function public.autobiller_check_failed(p_user uuid, p_intent text default null) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update autobiller set check_card = null, check_intent = null, check_terms = null, check_at = null
   where user_id = p_user and check_card is not null and (p_intent is null or check_intent is not distinct from p_intent);
  return found;
end $$;

-- The bank checked the card: Autobiller's on with it (or now charges it), the agreement kept, the member told. Once:
-- the member's return and Stripe's message both finish it, whichever comes first.
create or replace function public.autobiller_check_done(p_user uuid, p_intent text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  a public.autobiller%rowtype; c public.saved_cards%rowtype; p public.profiles%rowtype; v_was text; v_name text;
begin
  select * into a from autobiller where user_id = p_user for update;
  if not found or a.check_card is null or a.check_intent is distinct from p_intent then
    -- finished already
    if found and a.status = 'on' and a.check_card is null then return autobiller_doc(p_user); end if;
    raise exception 'autobiller:that card check isn''t one we''re waiting for. Try again';
  end if;
  select * into p from profiles where id = p_user;
  select * into c from saved_cards where id = a.check_card and user_id = p_user;
  if not found or p.deleted_at is not null or coalesce(p.suspended, false)
     or saved_card_state(c.exp_month, c.exp_year, v_today) = 'expired' then
    perform autobiller_check_failed(p_user, p_intent);
    raise exception 'autobiller:that card can''t be used for Autobiller now. Choose another';
  end if;
  v_was := a.status;
  v_name := saved_card_name(c.brand, c.last4);
  update autobiller set status = 'on', card_id = c.id, terms = a.check_terms, agreed_at = a.check_at,
         on_at = case when a.status = 'on' then a.on_at else now() end,
         check_card = null, check_intent = null, check_terms = null, check_at = null,
         off_at = null, off_why = null, off_note = null, off_by = null
   where user_id = p_user;
  -- a charge it has already told them about goes to the card they've chosen now
  update autobiller_charges set card_id = c.id, card_name = v_name where user_id = p_user and status = 'told';
  if v_was = 'on' then
    perform queue_notice(p_user, 'account', 'Autobiller now charges your ' || v_name,
      'From now on, Autobiller charges your ' || v_name || ' each Thursday for what you owe in Tyrebiter fees.'
        || case when exists (select 1 from autobiller_charges where user_id = p_user and status = 'told')
                then ' The charge we told you about goes to it too.' else '' end,
      '/account/autobiller', 'autobiller-card:' || p_user || ':' || (extract(epoch from clock_timestamp()) * 1000)::bigint);
  else
    perform queue_notice(p_user, 'account', 'Autobiller is on',
      'Each Thursday we''ll charge your ' || v_name || ' what you owe in Tyrebiter fees, plus the top-up fee, and we''ll email you '
        || 'the day before with the amount. Fees can take your balance below zero by up to '
        || '$' || to_char((autobiller_limits()->>'limit')::numeric, 'FM999,999,990') || ' between charges. You can turn it off at any time in '
        || 'My Tyrebiter, then Autobiller.',
      '/account/autobiller', 'autobiller-on:' || p_user || ':' || (extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  return autobiller_doc(p_user);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Turning it off: the member (any time), our team (saying why), a charge that failed, its card gone or expired, the
--    account suspended or closed. A charge already told about but not yet taken is never taken.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.autobiller_stop(p_user uuid, p_why text, p_note text default null, p_by uuid default null,
                                                  p_tell boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare a public.autobiller%rowtype; p public.profiles%rowtype; v_owe numeric; v_name text; v_tail text;
begin
  select * into a from autobiller where user_id = p_user for update;
  if not found then return false; end if;
  -- a card check under way ends too
  update autobiller set check_card = null, check_intent = null, check_terms = null, check_at = null where user_id = p_user and check_card is not null;
  if a.status <> 'on' then return false; end if;
  select saved_card_name(brand, last4) into v_name from saved_cards where id = a.card_id;
  update autobiller set status = 'off', off_at = now(), off_why = p_why, off_note = left(nullif(btrim(coalesce(p_note, '')), ''), 300), off_by = p_by
   where user_id = p_user;
  update autobiller_charges set status = 'cancelled', done_at = now(),
         why = case when p_why in ('card', 'expired') then 'card' when p_why in ('suspended', 'closed') then p_why else 'off' end
   where user_id = p_user and status = 'told';
  select * into p from profiles where id = p_user;
  if p_tell and p.deleted_at is null and not coalesce(p.suspended, false) then
    v_owe := greatest(-balance_of(p_user), 0);
    v_tail := case when v_owe > 0 then ' You owe ' || autobiller_money(v_owe) || ' in fees: top up your balance to clear it before you list again.' else '' end;
    perform queue_notice(p_user, 'account',
      case p_why when 'card' then 'Autobiller is off: its card isn''t saved any more'
                 when 'expired' then 'Autobiller is off: its card has expired'
                 else 'Autobiller is off' end,
      case p_why
        when 'card' then 'The card Autobiller charged isn''t saved on Tyrebiter any more, so it''s off. Choose another saved card to turn it back on.'
        when 'expired' then 'Your ' || coalesce(v_name, 'card') || ' has expired, so Autobiller is off. Save your new card, then turn Autobiller back on with it.'
        when 'staff' then 'Our team turned Autobiller off on your account: ' || coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'ask us why') || '. We won''t charge your card for your fees.'
        else 'We won''t charge your card for your fees any more.' end || v_tail,
      '/account/autobiller', 'autobiller-off:' || p_user || ':' || p_why || ':' || (extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  return true;
end $$;

-- The member turns it off
create or replace function public.autobiller_off() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || v_uid::text));
  if not autobiller_stop(v_uid, 'member') then raise exception 'autobiller:Autobiller is already off'; end if;
  return my_autobiller();
end $$;

-- Our team turns it off, saying why (the member is told)
create or replace function public.admin_autobiller_off(p_user uuid, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_why text := btrim(coalesce(p_why, ''));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) < 5 or char_length(v_why) > 300 then raise exception 'reason_needed'; end if;
  if not exists (select 1 from profiles where id = p_user) then raise exception 'member_not_found'; end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || p_user::text));
  if not autobiller_stop(p_user, 'staff', v_why, auth.uid()) then raise exception 'autobiller:Autobiller is already off on that account'; end if;
  return admin_member_autobiller(p_user);
end $$;

-- A member's Autobiller, for our team: as the member sees it, the charges so far, and who turned it off
create or replace function public.admin_member_autobiller(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.autobiller%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into a from autobiller where user_id = p_user;
  return autobiller_doc(p_user) || jsonb_build_object(
    'set_up', found,
    'off_by', case when a.status = 'off' and a.off_by is not null then (select coalesce(nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), ''), 'Our team') from profiles where id = a.off_by) end,
    'charges', coalesce((select jsonb_agg(autobiller_charge_doc(x) order by x.due_on desc, x.id desc)
                           from (select * from autobiller_charges where user_id = p_user order by due_on desc, id desc limit 20) x), '[]'::jsonb));
end $$;

-- Removing the card it charges (the member, or Stripe saying it's gone) turns it off; a card being checked stops there
create or replace function public.autobiller_card_removed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if exists (select 1 from autobiller where user_id = old.user_id and status = 'on' and card_id = old.id) then
      perform autobiller_stop(old.user_id, 'card');
    end if;
    update autobiller set check_card = null, check_intent = null, check_terms = null, check_at = null where user_id = old.user_id and check_card = old.id;
    update autobiller set card_id = null where user_id = old.user_id and status = 'off' and card_id = old.id;
  exception when others then
    raise warning 'Autobiller for % not changed after a card went: %', old.user_id, sqlerrm;
  end;
  return old;
end $$;
drop trigger if exists zz_saved_cards_autobiller on public.saved_cards;
create trigger zz_saved_cards_autobiller after delete on public.saved_cards
  for each row execute function public.autobiller_card_removed();

-- A suspended or closed account's goes off (before its saved cards go, for a closed one: no card notice)
create or replace function public.autobiller_profile_stopped() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.deleted_at is not null and old.deleted_at is null then
      perform autobiller_stop(new.id, 'closed', p_tell => false);
    elsif coalesce(new.suspended, false) and not coalesce(old.suspended, false) then
      perform autobiller_stop(new.id, 'suspended', p_tell => false);
    end if;
  exception when others then
    raise warning 'Autobiller for % not turned off: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_profile_autobiller on public.profiles;
create trigger zz_profile_autobiller after update of suspended, deleted_at on public.profiles
  for each row execute function public.autobiller_profile_stopped();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The weekly charge: the email the day before, then the charge (the API's clock talks to Stripe)
-- ---------------------------------------------------------------------------------------------------------------------
-- The day before the charge day, from its hour: each member with it on who owes at least the least is told exactly what
-- will be charged, and to which card. Once a member a week; a card that won't last till the day turns it off instead.
create or replace function public.autobiller_notices(p_now timestamptz default now(), p_limit int default 500) returns int
language plpgsql security definer set search_path = public as $$
declare
  L jsonb := autobiller_limits();
  v_b timestamp := p_now at time zone 'Australia/Brisbane';
  v_due date := v_b::date + 1;
  r record; c public.saved_cards%rowtype; v_owed numeric; v_fee numeric; v_id bigint; v_name text; n int := 0;
begin
  if extract(isodow from v_due)::int <> (L->>'day')::int or extract(hour from v_b)::int < (L->>'hour')::int then return 0; end if;
  for r in select a.user_id, a.card_id from autobiller a join profiles p on p.id = a.user_id
            where a.status = 'on' and not coalesce(p.suspended, false) and p.deleted_at is null
              and not exists (select 1 from autobiller_charges x where x.user_id = a.user_id and x.due_on = v_due)
              and (select coalesce(sum(e.amount), 0) from balance_entries e where e.user_id = a.user_id) <= -(L->>'least')::numeric
            order by a.user_id limit p_limit loop
    perform pg_advisory_xact_lock(hashtext('balance:' || r.user_id::text));
    v_owed := round(least(-balance_of(r.user_id), balance_setting('max_topup', 10000)), 2);
    continue when v_owed < (L->>'least')::numeric;
    select * into c from saved_cards where id = r.card_id and user_id = r.user_id;
    if not found then perform autobiller_stop(r.user_id, 'card'); continue; end if;
    if saved_card_state(c.exp_month, c.exp_year, v_due) = 'expired' then perform autobiller_stop(r.user_id, 'expired'); continue; end if;
    v_fee := topup_fee(v_owed);
    v_name := saved_card_name(c.brand, c.last4);
    v_id := null;
    insert into autobiller_charges (user_id, card_id, card_name, due_on, owed, fee, total, told_at)
    values (r.user_id, c.id, v_name, v_due, v_owed, v_fee, v_owed + v_fee, p_now)
    on conflict (user_id, due_on) do nothing returning id into v_id;
    continue when v_id is null;
    perform queue_notice(r.user_id, 'account', 'Autobiller charges ' || autobiller_money(v_owed + v_fee) || ' tomorrow',
      'Tomorrow, ' || to_char(v_due, 'FMDay FMDD FMMonth') || ', we''ll charge your ' || v_name || ' ' || autobiller_money(v_owed + v_fee)
        || ': the ' || autobiller_money(v_owed) || ' you owe in Tyrebiter fees, and the ' || autobiller_money(v_fee)
        || ' top-up fee (GST included). It goes onto your balance as a top-up. Fees after today wait for next week''s charge. '
        || 'To pay it yourself instead, top up your balance before then.',
      '/account/autobiller', 'autobiller-told:' || v_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- A charge that won't be taken
create or replace function public.autobiller_cancel(p_charge bigint, p_why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update autobiller_charges set status = 'cancelled', why = p_why, done_at = now(), lease_until = null where id = p_charge and status in ('told', 'charging');
  update balance_topups t set status = 'cancelled' from autobiller_charges x
   where x.id = p_charge and t.id = x.topup_id and t.status = 'pending';
end $$;

-- On the charge day, from its hour: each charge to take (or to try again, when Stripe didn't answer), for the API, with a
-- top-up of what's still owed (at most what the member was told) made the first time. A charge not yet started for an
-- account suspended or closed since, with Autobiller off since, paid already, or more than two days late is never taken.
create or replace function public.autobiller_take(p_now timestamptz default now(), p_limit int default 20) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  L jsonb := autobiller_limits();
  v_b timestamp := p_now at time zone 'Australia/Brisbane';
  v_today date := v_b::date;
  x public.autobiller_charges%rowtype; a public.autobiller%rowtype; c public.saved_cards%rowtype; p public.profiles%rowtype;
  t public.balance_topups%rowtype; v_amt numeric; v_fee numeric; v_out jsonb := '[]'::jsonb;
begin
  for x in select * from autobiller_charges
            where (status = 'told' and (due_on < v_today or (due_on = v_today and extract(hour from v_b)::int >= (L->>'hour')::int)))
               or (status = 'charging' and lease_until < p_now)
            order by due_on, id limit p_limit for update skip locked loop
    select * into p from profiles where id = x.user_id;
    select * into a from autobiller where user_id = x.user_id;
    if x.status = 'told' then
      if p.deleted_at is not null then perform autobiller_cancel(x.id, 'closed'); continue; end if;
      if coalesce(p.suspended, false) then perform autobiller_cancel(x.id, 'suspended'); continue; end if;
      -- the clock was down for days: never charged late, the next week's email says it again
      if x.due_on < v_today - (L->>'late')::int then perform autobiller_cancel(x.id, 'late'); continue; end if;
      if coalesce(a.status, 'off') <> 'on' then perform autobiller_cancel(x.id, 'off'); continue; end if;
      perform pg_advisory_xact_lock(hashtext('balance:' || x.user_id::text));
      v_amt := round(least(x.owed, -balance_of(x.user_id)), 2);
      if v_amt < (L->>'least')::numeric then perform autobiller_cancel(x.id, 'paid'); continue; end if;
      -- the card Autobiller charges now (the member may have changed it since they were told)
      select * into c from saved_cards where id = a.card_id and user_id = x.user_id;
      if not found then perform autobiller_cancel(x.id, 'card'); perform autobiller_stop(x.user_id, 'card'); continue; end if;
      if saved_card_state(c.exp_month, c.exp_year, v_today) = 'expired' then
        perform autobiller_cancel(x.id, 'card'); perform autobiller_stop(x.user_id, 'expired'); continue;
      end if;
      v_fee := topup_fee(v_amt);
      insert into balance_topups (user_id, amount, fee, total, method, source) values (x.user_id, v_amt, v_fee, v_amt + v_fee, 'card', 'autobiller')
      returning * into t;
      update balance_topups set reference = 'TU' || lpad(t.id::text, 7, '0') where id = t.id returning * into t;
      update autobiller_charges set status = 'charging', topup_id = t.id, card_id = c.id, card_name = saved_card_name(c.brand, c.last4),
             charged = t.total, charged_at = p_now, tries = 1, lease_until = p_now + interval '20 minutes'
       where id = x.id returning * into x;
    else
      -- tried before and Stripe didn't say how it went: tried again (the same payment: its key, so never charged twice),
      -- up to its tries, whatever's happened to the account since (it may have been taken already)
      if x.tries >= (L->>'tries')::int then
        perform autobiller_result(x.id, 'failed', x.intent, 'Our payment provider didn''t answer');
        continue;
      end if;
      select * into t from balance_topups where id = x.topup_id;
      select * into c from saved_cards where id = x.card_id and user_id = x.user_id;
      if not found then perform autobiller_result(x.id, 'failed', x.intent, 'The card isn''t saved any more'); continue; end if;
      update autobiller_charges set tries = tries + 1, lease_until = p_now + interval '20 minutes' where id = x.id returning * into x;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', x.id, 'user', x.user_id, 'topup', t.id, 'reference', t.reference,
      'amount', t.amount, 'fee', t.fee, 'total', t.total, 'tries', x.tries, 'customer', p.stripe_customer_id, 'method', c.method,
      'card', x.card_name));
  end loop;
  return v_out;
end $$;

-- How taking one went (the API, or Stripe's message): paid (the top-up recorded, once), failed (Autobiller off, the
-- member told what they owe), processing (asked again later), or Stripe didn't answer (tried again soon).
create or replace function public.autobiller_result(p_charge bigint, p_status text, p_intent text default null, p_failure text default null) returns text
language plpgsql security definer set search_path = public as $$
declare
  x public.autobiller_charges%rowtype; v_fail text := left(nullif(btrim(coalesce(p_failure, '')), ''), 300);
  v_intent text := case when coalesce(p_intent, '') ~ '^(pi|test)_[A-Za-z0-9_]{3,250}$' then p_intent end; v_owe numeric;
begin
  select * into x from autobiller_charges where id = p_charge for update;
  if not found then raise exception 'autobiller:we couldn''t find that charge'; end if;
  if x.status in ('paid', 'failed', 'cancelled') then return x.status; end if;
  if x.status <> 'charging' or x.topup_id is null then raise exception 'autobiller:that charge isn''t being taken'; end if;
  if p_status = 'paid' then
    perform record_topup(x.topup_id, coalesce(v_intent, x.intent, 'autobiller:' || x.id), (select total from balance_topups where id = x.topup_id));
    update autobiller_charges set status = 'paid', intent = coalesce(v_intent, intent), done_at = now(), lease_until = null where id = x.id;
    update saved_cards set used_at = now() where id = x.card_id;
    return 'paid';
  elsif p_status = 'failed' then
    update balance_topups set status = 'failed' where id = x.topup_id and status = 'pending';
    update autobiller_charges set status = 'failed', intent = coalesce(v_intent, intent), failure = coalesce(v_fail, 'Declined'), done_at = now(), lease_until = null
     where id = x.id;
    perform autobiller_stop(x.user_id, 'failed', coalesce(v_fail, 'Declined'), p_tell => false);
    v_owe := greatest(-balance_of(x.user_id), 0);
    perform queue_notice(x.user_id, 'account', 'Your Autobiller charge didn''t go through',
      'We couldn''t charge your ' || x.card_name || ' ' || autobiller_money(x.charged) || ' for your Tyrebiter fees'
        || case when v_fail is not null then ' (' || rtrim(v_fail, '.') || ')' else '' end || ', so Autobiller is off now.'
        || case when v_owe > 0 then ' You owe ' || autobiller_money(v_owe) || ': top up your balance to clear it before you list again.' else '' end
        || ' You can turn Autobiller back on once nothing''s owed.',
      '/account/autobiller', 'autobiller-failed:' || x.id);
    return 'failed';
  elsif p_status = 'processing' then
    update autobiller_charges set intent = coalesce(v_intent, intent), lease_until = now() + interval '1 hour' where id = x.id;
    return 'charging';
  end if;
  -- Stripe didn't answer: tried again in five minutes (autobiller_take(), its tries counted)
  update autobiller_charges set intent = coalesce(v_intent, intent), lease_until = now() + interval '5 minutes' where id = x.id;
  return 'charging';
end $$;

-- Site health's mark: how many have it on, charges told and overdue (not taken three hours after the charge hour, or
-- cancelled as too late in the last week: the clock wasn't running), and the last week's paid and failed
create or replace function public.autobiller_mark(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare L jsonb := autobiller_limits(); v_b timestamp := p_now at time zone 'Australia/Brisbane'; v_today date := v_b::date; v jsonb;
begin
  v := jsonb_build_object(
    'on', (select count(*) from autobiller where status = 'on'),
    'told', (select count(*) from autobiller_charges where status = 'told'),
    'overdue', (select count(*) from autobiller_charges where status in ('told', 'charging')
                 and (due_on < v_today or (due_on = v_today and extract(hour from v_b)::int >= (L->>'hour')::int + 3))),
    'late', (select count(*) from autobiller_charges where status = 'cancelled' and why = 'late' and done_at > p_now - interval '7 days'),
    'paid', (select count(*) from autobiller_charges where status = 'paid' and done_at > p_now - interval '7 days'),
    'failed', (select count(*) from autobiller_charges where status = 'failed' and done_at > p_now - interval '7 days'));
  insert into health_marks (key, at, value) values ('autobiller', p_now, v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The balance: a top-up of exactly what's owed, Autobiller's notice when it pays, my_balance() saying it's on, and fees
--    that can take the balance into debt while it's on (copies of migrations 50, 90 and 91's, held to them by unit
--    autobiller)
-- ---------------------------------------------------------------------------------------------------------------------
-- A top-up: in debt, at least what's owed rather than the minimum
create or replace function public.topup_start(p_amount numeric, p_method text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_amount numeric := round(coalesce(p_amount, 0), 2); v_fee numeric; t public.balance_topups%rowtype;
  v_bal numeric; v_min numeric;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  if p_method not in ('card', 'payid', 'bank') then raise exception 'bad_method'; end if;
  -- in debt, the least is what's owed, so it can be paid exactly (migration 133; Trade Me: "when your Trade Me account
  -- balance is in debt there is no minimum top up")
  v_bal := balance_of(v_uid);
  v_min := case when v_bal < 0 then least(balance_setting('min_topup', 10), -v_bal) else balance_setting('min_topup', 10) end;
  if v_amount < v_min then raise exception 'topup_min:%', trim_scale(v_min); end if;
  if v_amount > balance_setting('max_topup', 10000) then raise exception 'topup_max:%', balance_setting('max_topup', 10000); end if;
  if (select count(*) from balance_topups where user_id = v_uid and status = 'pending' and created_at > now() - interval '1 day') >= 5 then
    raise exception 'topup_busy';
  end if;
  v_fee := topup_fee(v_amount);
  insert into balance_topups (user_id, amount, fee, total, method) values (v_uid, v_amount, v_fee, v_amount + v_fee, p_method)
  returning * into t;
  update balance_topups set reference = 'TU' || lpad(t.id::text, 7, '0') where id = t.id returning * into t;
  return jsonb_build_object('id', t.id, 'amount', t.amount, 'fee', t.fee, 'total', t.total, 'method', t.method, 'reference', t.reference);
end $$;

-- A top-up that's arrived: Autobiller's says what it paid
create or replace function public.record_topup(p_topup bigint, p_provider_ref text, p_received numeric default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.balance_topups%rowtype; v_credit numeric; v_first boolean;
begin
  select * into t from balance_topups where id = p_topup for update;
  if not found then raise exception 'topup_not_found'; end if;
  if t.status = 'paid' then return jsonb_build_object('id', t.id, 'already', true); end if;
  if t.status <> 'pending' then raise exception 'topup_closed'; end if;
  -- a bank payment of a different amount: the fee comes off what arrived
  v_credit := case when p_received is null or p_received = t.total then t.amount else round(p_received - t.fee, 2) end;
  if v_credit <= 0 then raise exception 'topup_too_small'; end if;
  update balance_topups set status = 'paid', paid_at = now(), provider_ref = coalesce(p_provider_ref, provider_ref),
         amount = v_credit, total = v_credit + fee
   where id = t.id;
  insert into balance_entries (user_id, kind, amount, topup_id, note)
  values (t.user_id, 'topup', v_credit, t.id, 'Top-up ' || t.reference);
  v_first := v_credit >= balance_setting('min_topup', 10)
             and exists (select 1 from profiles where id = t.user_id and authenticated_at is null);
  if v_first then
    update profiles set authenticated_at = now() where id = t.user_id;
  end if;
  if t.source = 'autobiller' then
    -- Autobiller's weekly charge (migration 133): what it paid, and from which card
    perform queue_notice(t.user_id, 'account', 'Autobiller paid your fees',
      'We charged your ' || coalesce((select card_name from autobiller_charges where topup_id = t.id), 'card') || ' '
        || autobiller_money(v_credit + t.fee) || ': ' || autobiller_money(v_credit) || ' for the Tyrebiter fees you owed, and the '
        || autobiller_money(t.fee) || ' top-up fee (GST included). It''s on your balance as a top-up.',
      '/account/autobiller', 'topup:' || t.id);
  else
    perform queue_notice(t.user_id, 'account',
      case when v_first then 'You''re authenticated' else 'Your balance is topped up' end,
      '$' || to_char(v_credit, 'FM999,990.00') || ' is on your Tyrebiter balance'
        || case when v_first then '. You can now bid, buy, make offers, ask questions and list.' else '.' end,
      '/account/balance', 'topup:' || t.id);
  end if;
  return jsonb_build_object('id', t.id, 'credited', v_credit, 'authenticated', v_first);
end $$;

-- The member's balance: and their Autobiller
create or replace function public.my_balance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'balance', balance_of(auth.uid()),
    'authenticated_at', (select authenticated_at from profiles where id = auth.uid()),
    'settings', coalesce((select value from settings where key = 'balance'), '{}'::jsonb),
    -- Autobiller (migration 133): whether it's on, its card, and the week's charge
    'autobiller', autobiller_doc(auth.uid()),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'note', e.note,
                          'lot_id', e.lot_id, 'at', e.created_at) order by e.created_at desc)
                         from (select * from balance_entries where user_id = auth.uid() order by created_at desc limit 50) e), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'amount', t.amount, 'fee', t.fee, 'total', t.total,
                          'method', t.method, 'reference', t.reference, 'at', t.created_at) order by t.created_at desc)
                         from balance_topups t where t.user_id = auth.uid() and t.status = 'pending' and t.method <> 'card'), '[]'::jsonb),
    'withdrawals', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'fee', w.fee, 'payout', w.payout,
                          'status', w.status, 'account', '•••' || right(w.account_number, 3), 'at', w.requested_at, 'paid_at', w.paid_at)
                          order by w.requested_at desc)
                         from (select * from balance_withdrawals where user_id = auth.uid() order by requested_at desc limit 10) w), '[]'::jsonb))
  where auth.uid() is not null
$$;

-- A listing fee or promotion from the balance: into debt while Autobiller's on, within its limit
create or replace function public.pay_listing_from_balance(p_lot bigint, p_plan jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; q jsonb; v_due numeric; v_bal numeric; v_entry bigint; v_room numeric;
begin
  select * into l from lots where id = p_lot for update;
  if not found or v_uid is null or l.seller_id is distinct from v_uid then raise exception 'not_seller'; end if;
  if not is_authenticated(v_uid) then raise exception 'not_authenticated'; end if;
  q := listing_quote(p_lot, p_plan);
  v_due := (q->>'due')::numeric;
  if v_due <= 0 then return apply_listing_plan(p_lot, v_uid, p_plan); end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || v_uid::text));
  v_bal := balance_of(v_uid);
  -- with Autobiller on (migration 133), the fee can take the balance into debt, within its limit
  v_room := autobiller_room(v_uid);
  if v_bal + v_room < v_due then
    if v_room > 0 then raise exception 'autobiller_over:%:%:%', trim_scale(v_due), trim_scale(v_bal), trim_scale(v_room); end if;
    raise exception 'balance_short:%:%', v_due, v_bal;
  end if;
  insert into balance_entries (user_id, kind, amount, lot_id, note)
  values (v_uid, 'listing_fee', -v_due, p_lot, left('Listing fee: ' || l.title, 300)) returning id into v_entry;
  perform record_listing_fee(p_lot, v_uid, v_due, 'balance:' || v_entry, p_plan);
  return listing_quote(p_lot, null);
end $$;

-- Editing a live listing into a higher price band, from the balance: the same
create or replace function public.seller_edit_listing(p_lot bigint, p_seller uuid, p_row jsonb, p_reserve numeric, p_pay numeric default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  l lots%rowtype; v_new lots%rowtype;
  v_fields jsonb; v_band int; v_new_band int; v_plan jsonb; v_due numeric := 0; v_bal numeric; v_entry bigint; v_ends timestamptz;
  v_cover jsonb; v_covered numeric := 0; v_marker text; v_room numeric;
begin
  select * into l from lots where id = p_lot for update;
  if not found or p_seller is null or l.seller_id is distinct from p_seller then raise exception 'edit_not_yours'; end if;
  -- the marketplace's own listings (the agent model's are corrected by our team)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'edit_not_yours'; end if;
  if l.status <> 'live' or l.live_state is not null or l.ends_at is null or l.ends_at <= now() then raise exception 'edit_closed'; end if;
  if l.bid_count > 0 then raise exception 'edit_bids'; end if;
  -- Buy Now only (migration 89): as Trade Me's, it can't change once something from it has sold
  if l.method = 'buynow' and l.quantity_sold > 0 then raise exception 'edit_sold'; end if;

  -- what it was listed under stays
  v_new := jsonb_populate_record(l, coalesce(p_row, '{}'::jsonb));
  if v_new.category is distinct from l.category then raise exception 'edit_category'; end if;
  if v_new.state is distinct from l.state then raise exception 'edit_state'; end if;
  if v_new.method is distinct from l.method then raise exception 'edit_method'; end if;
  if l.method <> 'classified' and (v_new.run_days is distinct from l.run_days or v_new.end_hour is distinct from l.end_hour) then raise exception 'edit_close'; end if;
  if l.method <> 'classified' and l.buy_now_price is null and v_new.buy_now_price is not null then raise exception 'edit_buy_now'; end if;
  if not (l.category = any (parts_categories())) and coalesce(l.published_at, l.starts_at, now()) <= now() - interval '7 days'
     and (v_new.kind, v_new.make, v_new.model, v_new.year) is distinct from (l.kind, l.make, l.model, l.year) then
    raise exception 'edit_vehicle';
  end if;

  -- the prices, whole dollars: an asking price (migration 64) and nothing else; or the reserve at least the start, a Buy
  -- Now above the start and at least the reserve
  if l.method = 'classified' then
    if v_new.asking_price is null or v_new.asking_price < 1 or v_new.asking_price <> round(v_new.asking_price) or v_new.asking_price > 10000000 then
      raise exception 'invalid_amount';
    end if;
    p_reserve := null;
  elsif l.method = 'buynow' then
    -- its Buy Now price (each, whole dollars) and how many, 1 to 1,000; never a reserve
    if v_new.buy_now_price is null or v_new.buy_now_price < 1 or v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price > 5000000
       or v_new.quantity is null or v_new.quantity < 1 or v_new.quantity > 1000 then
      raise exception 'invalid_amount';
    end if;
    p_reserve := null;
  elsif v_new.start_price is null or v_new.start_price < 1 or v_new.start_price <> round(v_new.start_price) or v_new.start_price > 5000000
     or (p_reserve is not null and (p_reserve <> round(p_reserve) or p_reserve < v_new.start_price or p_reserve > 10000000))
     or (v_new.buy_now_price is not null and (v_new.buy_now_price <> round(v_new.buy_now_price) or v_new.buy_now_price <= v_new.start_price
         or (p_reserve is not null and v_new.buy_now_price < p_reserve))) then
    raise exception 'invalid_amount';
  end if;

  -- a higher price band costs the difference (never for parts, whose band is their category); a dealer's package covers
  -- its level's part of it (migration 75)
  if not (l.category = any (parts_categories())) then
    v_band := listing_lot_band(p_lot);
    v_new_band := case when l.method = 'classified' then 4 + listing_band(v_new.asking_price) else listing_band(coalesce(p_reserve, v_new.buy_now_price, 0)) end;
    if v_new_band > v_band then
      v_plan := listing_plan_merge(p_lot, null);
      v_cover := case when l.dealer_tier is not null and dealer_package_of(l.seller_id) is not null then dealer_plan(l.dealer_tier) end;
      v_covered := case when v_cover is not null then greatest(listing_price(v_cover, v_new_band) - listing_price(v_cover, v_band), 0) else 0 end;
      v_due := round(greatest(listing_price(v_plan, v_new_band) - listing_paid_value(p_lot) - v_covered, 0), 2);
    end if;
  end if;
  if v_due > 0 then
    if p_pay is null or p_pay < v_due then raise exception 'edit_fee:%', trim_scale(v_due); end if;
    if not is_authenticated(p_seller) then raise exception 'not_authenticated'; end if;
    -- on the business's account while monthly invoicing is on (migration 82), else from the balance
    if billing_on(p_seller) then
      v_marker := 'account:' || billing_charge(p_seller, 'raised', v_due, '4110', l.title, p_lot => p_lot,
        p_plan => v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
    else
      perform pg_advisory_xact_lock(hashtext('balance:' || p_seller::text));
      v_bal := balance_of(p_seller);
      -- with Autobiller on (migration 133), the fee can take the balance into debt, within its limit
      v_room := autobiller_room(p_seller);
      if v_bal + v_room < v_due then
        if v_room > 0 then raise exception 'autobiller_over:%:%:%', trim_scale(v_due), trim_scale(v_bal), trim_scale(v_room); end if;
        raise exception 'balance_short:%:%', trim_scale(v_due), trim_scale(v_bal);
      end if;
      insert into balance_entries (user_id, kind, amount, lot_id, note)
      values (p_seller, 'listing_fee', -v_due, p_lot, left('Listing fee, higher price band: ' || l.title, 300)) returning id into v_entry;
      v_marker := 'balance:' || v_entry;
    end if;
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, stripe_payment_intent, plan)
    values (p_lot, p_seller, 'fee', v_due, round(v_due / 11, 2), v_marker,
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true));
  end if;
  if v_cover is not null then
    insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, dealer)
    values (p_lot, p_seller, 'credit', v_covered, 0, 'Covered by your ' || initcap(l.dealer_tier) || ' dealer package, in a higher price band',
            v_plan || jsonb_build_object('band', v_new_band, 'raised', true), l.dealer_tier);
  end if;

  -- the seller's own columns, nothing else (the category, state, close, status and money columns never come from here)
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_fields from jsonb_each(coalesce(p_row, '{}'::jsonb))
   where key in ('kind', 'title', 'subtitle', 'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours',
                 'transmission', 'fuel', 'colour', 'engine_cc', 'gvm_kg', 'berths', 'length_m', 'lams', 'registration', 'rego_plate',
                 'rego_state', 'rego_expiry', 'suburb', 'postcode', 'start_price', 'buy_now_price', 'pickup', 'shipping',
                 'ship_arrange', 'ship_free', 'ship_per', 'pay_methods', 'pay_note', 'asking_price', 'near_offer', 'show_phone', 'quantity');
  v_new := jsonb_populate_record(l, v_fields);
  update lots set kind = v_new.kind, title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition,
      make = v_new.make, model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode,
      start_price = v_new.start_price, buy_now_price = v_new.buy_now_price, pickup = v_new.pickup, shipping = v_new.shipping,
      ship_arrange = v_new.ship_arrange, ship_free = coalesce(v_new.ship_free, false), ship_per = coalesce(v_new.ship_per, 'item'),
      pay_methods = v_new.pay_methods, pay_note = v_new.pay_note,
      asking_price = case when l.method = 'classified' then v_new.asking_price end, near_offer = l.method = 'classified' and coalesce(v_new.near_offer, false),
      show_phone = coalesce(v_new.show_phone, true), quantity = case when l.method = 'buynow' then v_new.quantity else quantity end, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  -- the reserve stays private: buyers see only whether there is one and whether it's met
  insert into lot_private (lot_id, reserve_price) values (p_lot, p_reserve)
  on conflict (lot_id) do update set reserve_price = excluded.reserve_price;

  return jsonb_build_object('ok', true, 'paid', trim_scale(v_due), 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;

-- Going live: a balance in debt doesn't stop it while Autobiller covers what's owed
create or replace function public.lot_market_rules() returns trigger
language plpgsql set search_path = public as $$
begin
  if platform_mode() and new.status in ('live', 'scheduled') and (tg_op = 'INSERT' or old.status = 'draft')
     and current_user in ('authenticated', 'service_role', 'anon') then
    if new.seller_id is null then
      raise exception 'not_ready:every listing belongs to the member selling it';
    end if;
    if not exists (select 1 from seller_agreements where lot_id = new.id and seller_id = new.seller_id and status = 'signed') then
      raise exception 'not_ready:the seller hasn''t confirmed the listing and accepted the seller terms';
    end if;
    -- (inline, not is_authenticated() or balance_of(): this runs as whoever publishes, our team or the server)
    if not exists (select 1 from profiles where id = new.seller_id and authenticated_at is not null and not suspended) then
      raise exception 'not_ready:the seller isn''t authenticated. Top up your Tyrebiter balance with at least $% first', balance_setting('min_topup', 10);
    end if;
    -- in debt: not while Autobiller is on and what's owed is within its limit (migration 133)
    if (select coalesce(sum(amount), 0) from balance_entries where user_id = new.seller_id) + autobiller_room(new.seller_id) < 0 then
      raise exception 'not_ready:the seller''s Tyrebiter balance is in debt%. Top up to clear it first',
        case when autobiller_room(new.seller_id) > 0 then ' by more than Autobiller covers' else '' end;
    end if;
  end if;
  return new;
end $$;

-- Stock files and dealer software (migration 91's): nor there
create or replace function public.stock_store(p_seller uuid, p_version text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s stores%rowtype; p store_private%rowtype; f stock_feeds%rowtype; pr profiles%rowtype; v_cant text; v_package boolean;
begin
  select * into s from stores where owner_id = p_seller;
  if not found then return jsonb_build_object('cant', 'no_store'); end if;
  select * into p from store_private where store_id = s.id;
  select * into f from stock_feeds where store_id = s.id;
  select * into pr from profiles where id = p_seller;
  v_package := coalesce(p.plan, 'store') <> 'store' and store_live(s);
  v_cant := case
    when not store_live(s) then 'not_live'
    when coalesce(pr.suspended, false) then 'suspended'
    when pr.authenticated_at is null then 'not_authenticated'
    when (select coalesce(sum(amount), 0) from balance_entries where user_id = p_seller) + autobiller_room(p_seller) < 0 then 'in_debt'
    when f.gst is null then 'gst'
    when f.acks is null or f.acks_version is distinct from p_version then 'acks' end;
  return jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'abn', s.abn, 'live', store_live(s), 'package', v_package,
    'tier', case when v_package then p.plan end, 'limit', case when v_package then p.listing_limit end, 'used', dealer_used(p_seller),
    'owner', coalesce(nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''), s.name),
    'cant', v_cant,
    'settings', jsonb_build_object('suburb', f.suburb, 'state', f.state, 'postcode', f.postcode, 'gst', f.gst, 'remove_missing', coalesce(f.remove_missing, true),
      'feed_url', f.feed_url, 'key_hint', f.key_hint, 'key_made_at', f.key_made_at, 'acks', to_jsonb(f.acks), 'acks_version', f.acks_version,
      'acks_at', f.acks_at, 'pulled_at', f.pulled_at, 'pull_problem', f.pull_problem, 'last_import', f.last_import));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. The terms' version: 25 December 2026 (Autobiller in section 3 of the terms; members agree again before they next bid)
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-25", "seller_version": "2026-12-25"}' where key = 'terms';

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.autobiller_limits() from public, anon;
grant execute on function public.autobiller_limits() to authenticated, service_role;
-- asked by the publish check as whoever publishes (it answers only for the member themselves, our team or the server)
revoke all on function public.autobiller_room(uuid) from public, anon;
grant execute on function public.autobiller_room(uuid) to authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'public.autobiller_next_day(date)', 'public.autobiller_money(numeric)', 'public.autobiller_charge_doc(public.autobiller_charges)',
    'public.autobiller_doc(uuid, timestamptz)', 'public.autobiller_check_start(uuid, bigint, text)', 'public.autobiller_check_intent(uuid, text)',
    'public.autobiller_check_failed(uuid, text)', 'public.autobiller_check_done(uuid, text)', 'public.autobiller_stop(uuid, text, text, uuid, boolean)',
    'public.autobiller_card_removed()', 'public.autobiller_profile_stopped()', 'public.autobiller_notices(timestamptz, int)',
    'public.autobiller_cancel(bigint, text)', 'public.autobiller_take(timestamptz, int)', 'public.autobiller_result(bigint, text, text, text)',
    'public.autobiller_mark(timestamptz)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.my_autobiller() from public, anon;
grant execute on function public.my_autobiller() to authenticated, service_role;
revoke all on function public.autobiller_off() from public, anon;
grant execute on function public.autobiller_off() to authenticated, service_role;
revoke all on function public.admin_member_autobiller(uuid) from public, anon;
grant execute on function public.admin_member_autobiller(uuid) to authenticated, service_role;
revoke all on function public.admin_autobiller_off(uuid, text) from public, anon;
grant execute on function public.admin_autobiller_off(uuid, text) to authenticated, service_role;
