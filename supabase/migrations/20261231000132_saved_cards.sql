-- Saved cards, the Trade Me way (migration 132; register section 80; docs/ecosystem-plan.md, stage 6, part 3). Rory (24
-- December 2026, "Okay next" after Fixed Price Offers): Trade Me's saved cards (My Trade Me, then Payment methods: add a
-- card, delete a card, on the website and both apps), topping up with one ("enter an amount and select your payment
-- method"), and the app's "Use Face ID or Touch ID to pay". The card itself stays with Stripe: we keep only what shows it
-- (its brand, last four digits and expiry), whether it's credit or debit, the country it was issued in, and Stripe's code
-- for it (never the number), the way Trade Me's Autobiller terms say it "doesn't store unencrypted card details". A saved
-- card is charged only when the member chooses to pay with it, for Tyrebiter's own fees (a top-up, a listing fee or
-- promotion): never automatically, never another member.
--
--   1. saved_cards: up to 5 a member; the same card saved again is the one already saved (Stripe's code for the card).
--      The server's alone: members read their own through my_saved_cards(), and the API (which talks to Stripe) adds,
--      uses and removes them through the functions here.
--   2. The member's Stripe customer (profiles.stripe_customer_id, the server's): made the first time they save a card.
--   3. A reminder 30 days before a saved card expires (Trade Me's Autobiller terms: "a reminder 30 days before expiry"),
--      once a card, from the API's clock; Stripe's card updater changes a saved card's expiry, and a card Stripe says is
--      gone goes here too.
--   4. Linked accounts (migration 99): two accounts saving one card are linked, as two paying with one are.
--   5. A deleted account's saved cards go with it (the API removes its Stripe customer too).
--   6. Staff see a member's saved cards (brand, last four, expiry, credit or debit, country), never Stripe's ids.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The cards
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.saved_cards (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  method text not null unique check (method ~ '^(pm|card|test)_[A-Za-z0-9_]{3,250}$'),    -- Stripe's payment method (test_ in test mode)
  fingerprint text check (fingerprint is null or fingerprint ~ '^[A-Za-z0-9]{8,64}$'),     -- Stripe's code for the card, never the number
  brand text not null default 'unknown' check (brand ~ '^[a-z_]{1,20}$'),
  last4 text not null check (last4 ~ '^[0-9]{4}$'),
  exp_month smallint not null check (exp_month between 1 and 12),
  exp_year smallint not null check (exp_year between 2000 and 2200),
  funding text not null default 'unknown' check (funding in ('credit', 'debit', 'prepaid', 'unknown')),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  added_at timestamptz not null default now(),
  used_at timestamptz,
  expiry_told_at timestamptz
);
-- one row a card a member: Stripe makes a new payment method each time a card's entered, so the card is found by its code
create unique index if not exists saved_cards_one_card on public.saved_cards (user_id, fingerprint) where fingerprint is not null;
create index if not exists saved_cards_user on public.saved_cards (user_id, added_at);
create index if not exists saved_cards_expiry on public.saved_cards (exp_year, exp_month) where expiry_told_at is null;
alter table public.saved_cards enable row level security; -- no policies: the server and these functions only
revoke all on public.saved_cards from public, anon, authenticated;

-- How many a member can save, and how long before a card expires it's "expiring soon" (and its reminder goes).
-- savedCardLimits in src/lib/savedCards.ts, held to this by unit cards.
create or replace function public.saved_card_limits() returns jsonb
language sql immutable set search_path = public as $$ select '{"max": 5, "soonDays": 30}'::jsonb $$;

-- The day a card stops working: the first day after its expiry month (a card works to the end of that month).
create or replace function public.saved_card_ends(p_month int, p_year int) returns date
language sql immutable set search_path = public as $$ select (make_date(p_year, p_month, 1) + interval '1 month')::date $$;

-- 'expired', 'expiring' (within 30 days of the end of its month) or 'ok', on a day (Brisbane's) = cardState().
create or replace function public.saved_card_state(p_month int, p_year int, p_today date) returns text
language sql immutable set search_path = public as $$
  select case when p_today >= saved_card_ends(p_month, p_year) then 'expired'
              when saved_card_ends(p_month, p_year) - p_today <= (saved_card_limits()->>'soonDays')::int then 'expiring'
              else 'ok' end
$$;

-- "Visa ending 4242" = cardName() (CARD_BRANDS: Stripe's names for the brands, as members know them).
create or replace function public.saved_card_name(p_brand text, p_last4 text) returns text
language sql immutable set search_path = public as $$
  select case lower(coalesce(p_brand, '')) when 'visa' then 'Visa' when 'mastercard' then 'Mastercard' when 'amex' then 'American Express'
           when 'diners' then 'Diners Club' when 'discover' then 'Discover' when 'jcb' then 'JCB' when 'unionpay' then 'UnionPay'
           when 'eftpos_au' then 'eftpos' else 'Card' end || ' ending ' || coalesce(p_last4, '')
$$;

-- A saved card as its member (and our team) sees it: never Stripe's ids or its code for the card.
create or replace function public.saved_card_doc(c public.saved_cards, p_today date default (now() at time zone 'Australia/Brisbane')::date) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', c.id, 'brand', c.brand, 'last4', c.last4, 'name', saved_card_name(c.brand, c.last4),
    'exp_month', c.exp_month, 'exp_year', c.exp_year, 'funding', c.funding, 'added_at', c.added_at, 'used_at', c.used_at,
    'state', saved_card_state(c.exp_month, c.exp_year, p_today))
$$;

-- The member's own saved cards: the one they used last first (what the top-up offers first), and how many they can save.
create or replace function public.my_saved_cards() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object('max', (saved_card_limits()->>'max')::int,
    'cards', coalesce((select jsonb_agg(saved_card_doc(c) order by coalesce(c.used_at, c.added_at) desc, c.id desc)
                         from saved_cards c where c.user_id = v_uid), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The member's Stripe customer: the one kept on their profile, kept the first time (a second one made at the same
--    moment is never kept: the API saves under whichever this answers).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.saved_card_customer(p_user uuid, p_customer text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v text; v_deleted timestamptz;
begin
  select stripe_customer_id, deleted_at into v, v_deleted from profiles where id = p_user for update;
  if not found or v_deleted is not null then raise exception 'saved_card:we couldn''t find your account'; end if;
  if v is null and coalesce(p_customer, '') ~ '^cus_[A-Za-z0-9_]{3,250}$' then
    update profiles set stripe_customer_id = p_customer where id = p_user;
    v := p_customer;
  end if;
  return v;
end $$;

-- A card Stripe has saved for the member (its page in setup mode, or the app's card sheet): kept, unless it's expired, the
-- account's closed, or they have 5 already. The same card again is the one already saved, with its new payment method and
-- expiry (the old payment method is answered as `replaced`, for the API to remove from Stripe).
create or replace function public.saved_card_add(p_user uuid, p_method text, p_fingerprint text, p_brand text, p_last4 text,
  p_exp_month int, p_exp_year int, p_funding text, p_country text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Australia/Brisbane')::date;
  v_fp text := case when coalesce(p_fingerprint, '') ~ '^[A-Za-z0-9]{8,64}$' then p_fingerprint end;
  v_brand text := coalesce(nullif(left(trim(both '_' from regexp_replace(lower(trim(coalesce(p_brand, ''))), '[^a-z]+', '_', 'g')), 20), ''), 'unknown');
  v_funding text := case when lower(coalesce(p_funding, '')) in ('credit', 'debit', 'prepaid') then lower(p_funding) else 'unknown' end;
  v_country text := case when upper(coalesce(p_country, '')) ~ '^[A-Z]{2}$' then upper(p_country) end;
  v_max int := (saved_card_limits()->>'max')::int;
  p public.profiles%rowtype; c public.saved_cards%rowtype; v_old text;
begin
  if coalesce(p_method, '') !~ '^(pm|card|test)_[A-Za-z0-9_]{3,250}$' or coalesce(p_last4, '') !~ '^[0-9]{4}$'
     or p_exp_month is null or p_exp_month not between 1 and 12 or p_exp_year is null or p_exp_year not between 2000 and 2200 then
    raise exception 'saved_card:Stripe didn''t give us that card''s details. Try again';
  end if;
  select * into p from profiles where id = p_user;
  if not found or p.deleted_at is not null then raise exception 'saved_card:we couldn''t find your account'; end if;
  if coalesce(p.suspended, false) then raise exception 'account_suspended'; end if;
  if v_today >= saved_card_ends(p_exp_month, p_exp_year) then raise exception 'saved_card:that card has expired. Save one that''s in date'; end if;
  perform pg_advisory_xact_lock(hashtext('saved_cards:' || p_user::text));
  -- kept already (the member's return and Stripe's message both record it)
  select * into c from saved_cards where method = p_method;
  if found then
    if c.user_id <> p_user then raise exception 'saved_card:that card is saved on another account'; end if;
    return jsonb_build_object('card', saved_card_doc(c, v_today), 'replaced', null);
  end if;
  -- the same card saved again: one row, with its newest payment method and expiry
  if v_fp is not null then
    select * into c from saved_cards where user_id = p_user and fingerprint = v_fp;
    if found then
      v_old := c.method;
      update saved_cards set method = p_method, brand = v_brand, last4 = p_last4, exp_month = p_exp_month, exp_year = p_exp_year,
             funding = v_funding, country = coalesce(v_country, country), added_at = now(),
             expiry_told_at = case when exp_month = p_exp_month and exp_year = p_exp_year then expiry_told_at end
       where id = c.id returning * into c;
      return jsonb_build_object('card', saved_card_doc(c, v_today), 'replaced', v_old);
    end if;
  end if;
  if (select count(*) from saved_cards where user_id = p_user) >= v_max then
    raise exception 'saved_card:you can save up to % cards. Remove one to save another', v_max;
  end if;
  insert into saved_cards (user_id, method, fingerprint, brand, last4, exp_month, exp_year, funding, country)
  values (p_user, p_method, v_fp, v_brand, p_last4, p_exp_month, p_exp_year, v_funding, v_country) returning * into c;
  return jsonb_build_object('card', saved_card_doc(c, v_today), 'replaced', null);
end $$;

-- Paying with a saved card (the API's, when the member chooses it): the customer and payment method to charge, if it's
-- theirs, in date, and their account isn't suspended.
create or replace function public.saved_card_pay(p_user uuid, p_card bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.saved_cards%rowtype; p public.profiles%rowtype;
begin
  select * into c from saved_cards where id = p_card and user_id = p_user;
  if not found then raise exception 'saved_card:we couldn''t find that card. Choose another way to pay'; end if;
  select * into p from profiles where id = p_user;
  if coalesce(p.suspended, false) then raise exception 'account_suspended'; end if;
  if saved_card_state(c.exp_month, c.exp_year, (now() at time zone 'Australia/Brisbane')::date) = 'expired' then
    raise exception 'saved_card:that card has expired. Save your new card, or choose another way to pay';
  end if;
  return jsonb_build_object('customer', p.stripe_customer_id, 'method', c.method, 'name', saved_card_name(c.brand, c.last4));
end $$;

-- A saved card was paid with: it's the one offered first next time.
create or replace function public.saved_card_used(p_method text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update saved_cards set used_at = now() where method = p_method;
  return found;
end $$;

-- Removing one (the API takes it off Stripe first, then here): its payment method while it's the member's, then gone.
create or replace function public.saved_card_method(p_user uuid, p_card bigint) returns text
language sql stable security definer set search_path = public as $$ select method from saved_cards where id = p_card and user_id = p_user $$;

create or replace function public.saved_card_remove(p_user uuid, p_card bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from saved_cards where id = p_card and user_id = p_user;
  return found;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Stripe's card updater (a new expiry or number from the bank), a card Stripe says is gone, and the reminder before one
--    expires
-- ---------------------------------------------------------------------------------------------------------------------
-- A new card number changes Stripe's code for the card too: kept, unless another of the member's cards has it already.
create or replace function public.saved_card_updated(p_method text, p_brand text, p_last4 text, p_exp_month int, p_exp_year int,
                                                     p_fingerprint text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_fp text := case when coalesce(p_fingerprint, '') ~ '^[A-Za-z0-9]{8,64}$' then p_fingerprint end;
begin
  if coalesce(p_last4, '') !~ '^[0-9]{4}$' or p_exp_month is null or p_exp_month not between 1 and 12
     or p_exp_year is null or p_exp_year not between 2000 and 2200 then return false; end if;
  update saved_cards s set last4 = p_last4, exp_month = p_exp_month, exp_year = p_exp_year,
         brand = coalesce(nullif(left(trim(both '_' from regexp_replace(lower(trim(coalesce(p_brand, ''))), '[^a-z]+', '_', 'g')), 20), ''), s.brand),
         fingerprint = case when v_fp is not null and not exists (select 1 from saved_cards o where o.user_id = s.user_id and o.fingerprint = v_fp and o.id <> s.id)
                            then v_fp else s.fingerprint end,
         expiry_told_at = case when s.exp_month = p_exp_month and s.exp_year = p_exp_year then s.expiry_told_at end
   where s.method = p_method;
  return found;
end $$;

create or replace function public.saved_card_gone(p_method text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from saved_cards where method = p_method;
  return found;
end $$;

-- Once a card, 30 days before its month ends (Trade Me's "a reminder 30 days before expiry"): the API's clock, daily.
create or replace function public.saved_cards_expiring(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare v_today date := (p_now at time zone 'Australia/Brisbane')::date; c record; n int := 0;
begin
  for c in select s.* from saved_cards s join profiles p on p.id = s.user_id
            where s.expiry_told_at is null and p.deleted_at is null
              and saved_card_state(s.exp_month, s.exp_year, v_today) = 'expiring'
            order by s.id limit 500 loop
    perform queue_notice(c.user_id, 'account', 'Your saved card is about to expire',
      'Your ' || saved_card_name(c.brand, c.last4) || ' saved on Tyrebiter expires at the end of '
        || to_char(make_date(c.exp_year, c.exp_month, 1), 'FMMonth YYYY')
        || '. When your new card arrives, save it in Saved cards and remove the old one.',
      '/account/cards', 'card-expiry:' || c.id || ':' || c.exp_year || '-' || c.exp_month);
    update saved_cards set expiry_told_at = p_now where id = c.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Linked accounts: a saved card's code, as a card paid with is (identity_keys_payment_card(), migration 130)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.identity_keys drop constraint if exists identity_keys_source_check;
alter table public.identity_keys add constraint identity_keys_source_check
  check (source in ('profile', 'delivery', 'cashout', 'seller_bank', 'topup', 'device', 'payment', 'saved'));

create or replace function public.identity_keys_saved_card() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.fingerprint is not null and (tg_op = 'INSERT' or old.fingerprint is distinct from new.fingerprint) then
      perform identity_key_put(new.user_id, 'card', new.fingerprint, 'saved', new.added_at);
    end if;
  exception when others then
    raise warning 'card key for saved card % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_saved_cards_identity_keys on public.saved_cards;
create trigger zz_saved_cards_identity_keys after insert or update of fingerprint on public.saved_cards
  for each row execute function public.identity_keys_saved_card();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. A deleted account's saved cards go with it
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.saved_cards_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from saved_cards where user_id = new.id;
  return new;
end $$;
drop trigger if exists zz_profile_saved_cards_forget on public.profiles;
create trigger zz_profile_saved_cards_forget after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.saved_cards_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Staff: a member's saved cards
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_member_saved_cards(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((select jsonb_agg(saved_card_doc(c) || jsonb_build_object('country', c.country) order by c.added_at desc, c.id desc)
                     from saved_cards c where c.user_id = p_user), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.saved_card_limits() from public, anon;
grant execute on function public.saved_card_limits() to authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'public.saved_card_ends(int, int)', 'public.saved_card_state(int, int, date)', 'public.saved_card_name(text, text)',
    'public.saved_card_doc(public.saved_cards, date)', 'public.saved_card_customer(uuid, text)',
    'public.saved_card_add(uuid, text, text, text, text, int, int, text, text)', 'public.saved_card_pay(uuid, bigint)',
    'public.saved_card_used(text)', 'public.saved_card_method(uuid, bigint)', 'public.saved_card_remove(uuid, bigint)',
    'public.saved_card_updated(text, text, text, int, int, text)', 'public.saved_card_gone(text)', 'public.saved_cards_expiring(timestamptz)',
    'public.identity_keys_saved_card()', 'public.saved_cards_forget()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.my_saved_cards() from public, anon;
grant execute on function public.my_saved_cards() to authenticated, service_role;
revoke all on function public.admin_member_saved_cards(uuid) from public, anon;
grant execute on function public.admin_member_saved_cards(uuid) to authenticated, service_role;
