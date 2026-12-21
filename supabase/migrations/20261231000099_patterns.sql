-- Migration 99: patterns, the way Trade Me's Trust & Safety team works (register section 53; docs/ecosystem-plan.md,
-- stage 4). Rory (22 December 2026, "okay next" after the automatic checks): its shill bidding tools ("our shill bidding
-- tools alerted us"), eBay's rule that the people who know a seller can't bid on their auctions, and the fraud a
-- balance invites (a card topped up and cashed straight out to someone else's bank account; a seller's bank account
-- changed with buyers about to pay). Nothing here blocks a member or takes anything down: each pattern goes to the queue
-- (migration 97) for a person, who looks at the member's history and linked accounts and decides.
--
-- 1. Linked accounts: one-way codes (identity_hash(), migration 17, so never the details themselves) of what each member
--    has given us: their name with their date of birth, their checked mobile, their address and the addresses they've
--    had things delivered to, the bank accounts they cash out to or are paid into, the cards they top up with (Stripe's
--    code for each card, never its number), the phones they use the app on, and their ABN. Two members who share one are
--    linked, and so are the people on a business's team and its owner.
-- 2. Patterns: bids on a seller's auctions from an account linked to theirs (found as the bid's made); a member who bids
--    on one seller's auctions and almost nobody else's and never wins; bids withdrawn at the last minute (bid
--    shielding); an account linked to one we've closed; and a seller's bank account changed while buyers may be paying.
-- 3. Cash-outs: what to look at before paying one (card top-ups just before it, an account in another name or another
--    member's, a new account, a first cash-out there), and a hold while we look into it, telling the member why.
-- 4. A member's history for staff, with their linked accounts and patterns.

-- 0. The numbers (PATTERN_LIMITS in src/lib/patternWords.ts, held by unit patterns)
create or replace function public.pattern_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"days": 90, "circleMin": 3, "circleShare": 0.75, "shieldMin": 2, "shieldHours": 2, "cardDays": 30, "newDays": 30, "addressMax": 5, "keepDays": 730}'::jsonb
$$;

-- 1. The cards members top up with (Stripe's code for each card, never its number), and cash-outs held while we look
--    into one (the buyer terms, s 3: "We can hold a withdrawal while we look into a fraud or a disputed top-up, telling
--    you why")
alter table public.balance_topups
  add column if not exists card_fingerprint text check (card_fingerprint is null or card_fingerprint ~ '^[A-Za-z0-9]{8,64}$'),
  add column if not exists card_brand text check (card_brand is null or char_length(card_brand) <= 20),
  add column if not exists card_last4 text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  add column if not exists card_country text check (card_country is null or card_country ~ '^[A-Z]{2}$');
alter table public.balance_withdrawals
  add column if not exists held_at timestamptz,
  add column if not exists held_reason text check (held_reason is null or char_length(held_reason) <= 300);

-- What Stripe says of a card top-up's card (the API, once the top-up is recorded); once.
create or replace function public.topup_card(p_topup bigint, p_fingerprint text, p_brand text, p_last4 text, p_country text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_fingerprint, '') !~ '^[A-Za-z0-9]{8,64}$' then return false; end if;
  update balance_topups
     set card_fingerprint = p_fingerprint, card_brand = left(nullif(lower(trim(coalesce(p_brand, ''))), ''), 20),
         card_last4 = case when p_last4 ~ '^[0-9]{4}$' then p_last4 end,
         card_country = case when upper(coalesce(p_country, '')) ~ '^[A-Z]{2}$' then upper(p_country) end
   where id = p_topup and method = 'card' and status = 'paid' and card_fingerprint is null;
  return found;
end $$;

-- 2. Linked accounts
create table if not exists public.identity_keys (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('person', 'mobile', 'address', 'bank', 'card', 'device', 'business')),
  hash text not null,
  source text not null check (source in ('profile', 'delivery', 'cashout', 'seller_bank', 'topup', 'device')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, kind, hash)
);
create index if not exists identity_keys_hash on public.identity_keys (kind, hash);
-- what the hourly look reads: the latest bids, withdrawals and closures
create index if not exists max_bids_first_set on public.max_bids (first_set_at);
create index if not exists bid_removals_bidder on public.bid_removals (bidder_id, created_at);
create index if not exists bid_removals_at on public.bid_removals (created_at);
create index if not exists profiles_suspended_at on public.profiles (suspended_at) where suspended_at is not null;
alter table public.identity_keys enable row level security; -- no policies: the server and these functions only

-- An address as one line: its words and numbers without punctuation or the words for a unit, each street type as
-- Australia Post abbreviates it, and the postcode, so "2/14 Smith St" and "Unit 2, 14 Smith Street" are the same place
-- (and "214 Smith St" isn't).
create or replace function public.address_key(p_street text, p_postcode text) returns text
language sql immutable set search_path = public as $$
  select case when char_length(trim(coalesce(p_street, ''))) < 3 or coalesce(trim(p_postcode), '') !~ '^[0-9]{4}$' then null else
    nullif((select string_agg(coalesce(m.short, w.word), ' ' order by w.n)
              from regexp_split_to_table(regexp_replace(lower(p_street), '[^a-z0-9]+', ' ', 'g'), ' ') with ordinality w(word, n)
              left join (values ('street', 'st'), ('road', 'rd'), ('avenue', 'ave'), ('drive', 'dr'), ('court', 'ct'), ('place', 'pl'),
                                ('crescent', 'cres'), ('parade', 'pde'), ('lane', 'ln'), ('terrace', 'tce'), ('highway', 'hwy'),
                                ('boulevard', 'bvd'), ('blvd', 'bvd'), ('close', 'cl'), ('circuit', 'cct'), ('grove', 'gr'),
                                ('esplanade', 'esp'), ('square', 'sq'), ('circle', 'cir')) m(long, short) on m.long = w.word
             where w.word <> '' and w.word not in ('unit', 'units', 'apartment', 'apt', 'flat', 'shop', 'suite', 'villa', 'townhouse')), '')
    || '|' || trim(p_postcode) end
$$;

-- A bank account as one line: the BSB's six digits and the account number without leading zeros.
create or replace function public.bank_key(p_bsb text, p_account text) returns text
language sql immutable set search_path = public as $$
  select case when length(regexp_replace(coalesce(p_bsb, ''), '\D', '', 'g')) = 6
               and length(ltrim(regexp_replace(coalesce(p_account, ''), '\D', '', 'g'), '0')) >= 4
    then regexp_replace(p_bsb, '\D', '', 'g') || ':' || ltrim(regexp_replace(p_account, '\D', '', 'g'), '0') end
$$;

-- Keep one (its one-way code only); seen again, when.
create or replace function public.identity_key_put(p_user uuid, p_kind text, p_value text, p_source text, p_at timestamptz default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_hash text := case when coalesce(p_value, '') = '' then null else identity_hash(p_kind, p_value) end;
begin
  if p_user is null or v_hash is null then return; end if;
  insert into identity_keys (user_id, kind, hash, source, first_seen, last_seen)
  values (p_user, p_kind, v_hash, p_source, coalesce(p_at, now()), coalesce(p_at, now()))
  on conflict (user_id, kind, hash) do update set last_seen = greatest(identity_keys.last_seen, excluded.last_seen);
end $$;

-- From a profile: the name with the date of birth (as a ban remembers it), the checked mobile's last 9 digits, the
-- address and the ABN.
create or replace function public.identity_keys_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.deleted_at is null then
      perform identity_key_put(new.id, 'person', case when coalesce(new.last_name, '') <> '' and new.dob is not null
        then lower(regexp_replace(coalesce(new.first_name, '') || coalesce(new.last_name, ''), '[^[:alpha:]]', '', 'g')) || '|' || new.dob::text end, 'profile');
      perform identity_key_put(new.id, 'mobile', case when coalesce(new.mobile_verified, false) and length(regexp_replace(coalesce(new.mobile, ''), '\D', '', 'g')) >= 9
        then right(regexp_replace(new.mobile, '\D', '', 'g'), 9) end, 'profile');
      perform identity_key_put(new.id, 'address', address_key(new.street, new.postcode), 'profile');
      perform identity_key_put(new.id, 'business', case when length(regexp_replace(coalesce(new.abn, ''), '\D', '', 'g')) = 11
        then regexp_replace(new.abn, '\D', '', 'g') end, 'profile');
    end if;
  exception when others then
    raise warning 'identity keys for % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_profile_identity_keys on public.profiles;
create trigger zz_profile_identity_keys after insert or update of first_name, last_name, dob, mobile, mobile_verified, street, postcode, abn
  on public.profiles for each row execute function public.identity_keys_profile();

-- A deleted account's go (it isn't anyone's any more), unless we closed it first: a closed account's are kept to see
-- another opened by the same person (the privacy policy says so). We closed it when it has a suspension time (a ban
-- or a staff suspension): deleting an account marks it suspended too, without one.
create or replace function public.identity_keys_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null and old.deleted_at is null and new.suspended_at is null then
    delete from identity_keys where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_identity_forget on public.profiles;
create trigger zz_profile_identity_forget after update of deleted_at on public.profiles
  for each row execute function public.identity_keys_forget();

-- Where something was delivered (a purchase's address), the bank account a cash-out goes to, a card's code, a phone
create or replace function public.identity_keys_delivery() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.ship_to is not null and jsonb_typeof(new.ship_to) = 'object' and new.buyer_id is not null then
      perform identity_key_put(new.buyer_id, 'address',
        address_key(concat_ws(' ', new.ship_to->>'line1', new.ship_to->>'line2'), new.ship_to->>'postcode'), 'delivery');
    end if;
  exception when others then
    raise warning 'delivery key for % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_invoices_identity_keys on public.invoices;
create trigger zz_invoices_identity_keys after insert or update of ship_to on public.invoices
  for each row execute function public.identity_keys_delivery();

create or replace function public.identity_keys_cashout() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform identity_key_put(new.user_id, 'bank', bank_key(new.bsb, new.account_number), 'cashout', new.requested_at);
  exception when others then
    raise warning 'cash-out key for % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_withdrawals_identity_keys on public.balance_withdrawals;
create trigger zz_withdrawals_identity_keys after insert on public.balance_withdrawals
  for each row execute function public.identity_keys_cashout();

create or replace function public.identity_keys_card() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if new.card_fingerprint is not null then
      perform identity_key_put(new.user_id, 'card', new.card_fingerprint, 'topup', coalesce(new.paid_at, now()));
    end if;
  exception when others then
    raise warning 'card key for % not kept: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_topups_identity_keys on public.balance_topups;
create trigger zz_topups_identity_keys after update of card_fingerprint on public.balance_topups
  for each row execute function public.identity_keys_card();

create or replace function public.identity_keys_device() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    perform identity_key_put(new.user_id, 'device', new.token, 'device', new.created_at);
  exception when others then
    raise warning 'device key not kept: %', sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_push_devices_identity_keys on public.push_devices;
create trigger zz_push_devices_identity_keys after insert or update of token, user_id on public.push_devices
  for each row execute function public.identity_keys_device();

-- Whether a shared detail links the members who share it: an address shared by more than a few accounts (a depot, a
-- post office, a business's yard) doesn't.
create or replace function public.identity_key_counts(p_kind text, p_hash text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_kind <> 'address' or (select count(*) from identity_keys z where z.kind = 'address' and z.hash = p_hash)
                                 <= (pattern_limits()->>'addressMax')::int
$$;

-- How two members are linked: the kinds of what they share, and "team" when one is on the other's business's team (or
-- both on one), now or in the last 90 days.
create or replace function public.member_link_kinds(p_a uuid, p_b uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct k order by k), '{}'::text[]) from (
    select a.kind k from identity_keys a join identity_keys b on b.kind = a.kind and b.hash = a.hash
     where a.user_id = p_a and b.user_id = p_b and p_a <> p_b and identity_key_counts(a.kind, a.hash)
    union all
    select 'team' where p_a <> p_b and (
      exists (select 1 from store_team t join stores s on s.id = t.store_id
               where t.user_id in (p_a, p_b) and s.owner_id in (p_a, p_b) and t.user_id <> s.owner_id
                 and (t.status = 'active' or t.ended_at > now() - interval '90 days'))
      or exists (select 1 from store_team t1 join store_team t2 on t2.store_id = t1.store_id
                  where t1.user_id = p_a and t2.user_id = p_b
                    and (t1.status = 'active' or t1.ended_at > now() - interval '90 days')
                    and (t2.status = 'active' or t2.ended_at > now() - interval '90 days')))
  ) x
$$;

-- Everyone a member is linked to, with how (never the details themselves), most links first.
create or replace function public.member_links(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with k as (
    select b.user_id other, a.kind, least(a.first_seen, b.first_seen) seen
      from identity_keys a join identity_keys b on b.kind = a.kind and b.hash = a.hash and b.user_id <> a.user_id
     where a.user_id = p_user and identity_key_counts(a.kind, a.hash)
    union all
    select case when t.user_id = p_user then s.owner_id else t.user_id end, 'team', coalesce(t.joined_at, t.invited_at)
      from store_team t join stores s on s.id = t.store_id
     where (t.user_id = p_user or s.owner_id = p_user) and t.user_id is not null and t.user_id <> s.owner_id
       and (t.status = 'active' or t.ended_at > now() - interval '90 days')
    union all
    select t2.user_id, 'team', coalesce(t2.joined_at, t2.invited_at)
      from store_team t1 join store_team t2 on t2.store_id = t1.store_id and t2.user_id <> t1.user_id
     where t1.user_id = p_user and t2.user_id is not null
       and (t1.status = 'active' or t1.ended_at > now() - interval '90 days')
       and (t2.status = 'active' or t2.ended_at > now() - interval '90 days')),
  g as (select other, array_agg(distinct kind order by kind) kinds, min(seen) seen from k where other is not null and other <> p_user group by other)
  select coalesce(jsonb_agg(jsonb_build_object('id', g.other, 'name', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
           'member_name', mn.name, 'kinds', to_jsonb(g.kinds), 'since', g.seen, 'suspended', coalesce(p.suspended, false),
           'deleted', p.deleted_at is not null) order by cardinality(g.kinds) desc, g.seen), '[]'::jsonb)
    from (select * from g order by cardinality(kinds) desc, seen limit 50) g
    join profiles p on p.id = g.other
    left join member_names mn on mn.user_id = g.other
$$;

-- 3. Patterns
create table if not exists public.member_patterns (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('linked_bidder', 'bid_circle', 'bid_shield', 'linked_closed', 'bank_changed')),
  user_id uuid not null references public.profiles(id) on delete cascade,   -- whose it is: the bidder, the new account, the seller
  other_id uuid references public.profiles(id) on delete cascade,           -- the seller they bid for; the closed account
  other_key uuid generated always as (coalesce(other_id, '00000000-0000-0000-0000-000000000000'::uuid)) stored,
  facts jsonb not null default '{}'::jsonb,
  evidence_at timestamptz not null,               -- the newest thing it rests on
  opened_at timestamptz not null default now(),   -- found, or found again after someone said it looks fine
  status text not null default 'open' check (status in ('open', 'cleared')),
  cleared_at timestamptz,
  cleared_by uuid references public.profiles(id) on delete set null,
  cleared_note text check (cleared_note is null or char_length(cleared_note) <= 500),
  updated_at timestamptz not null default now(),
  unique (kind, user_id, other_key)
);
create index if not exists member_patterns_open on public.member_patterns (opened_at) where status = 'open';
create index if not exists member_patterns_user on public.member_patterns (user_id);
create index if not exists member_patterns_other on public.member_patterns (other_id);
alter table public.member_patterns enable row level security; -- no policies: the server and these functions only

-- Found (again): what it rests on is kept up to date; one someone said looks fine comes back only for something newer.
create or replace function public.pattern_put(p_kind text, p_user uuid, p_other uuid, p_facts jsonb, p_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_user is null or p_at is null then return null; end if;
  insert into member_patterns (kind, user_id, other_id, facts, evidence_at)
  values (p_kind, p_user, p_other, coalesce(p_facts, '{}'::jsonb), p_at)
  on conflict (kind, user_id, other_key) do update
     set facts = excluded.facts,
         evidence_at = greatest(member_patterns.evidence_at, excluded.evidence_at),
         opened_at = case when member_patterns.status = 'cleared' and excluded.evidence_at > member_patterns.cleared_at then now() else member_patterns.opened_at end,
         status = case when member_patterns.status = 'cleared' and excluded.evidence_at > member_patterns.cleared_at then 'open' else member_patterns.status end,
         updated_at = now()
   where member_patterns.facts is distinct from excluded.facts or excluded.evidence_at > member_patterns.evidence_at
  returning id into v_id;
  return v_id;
end $$;

-- A seller's auctions bid on by an account linked to theirs (the people who know a seller can't bid on their auctions:
-- the terms). The listings, newest first, how they're linked, and the soonest a live one closes.
create or replace function public.pattern_linked_bidder(p_bidder uuid, p_seller uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_kinds text[]; v_days int := (pattern_limits()->>'days')::int; v_facts jsonb; v_at timestamptz; v_n int;
begin
  if p_bidder is null or p_seller is null or p_bidder = p_seller then return false; end if;
  v_kinds := member_link_kinds(p_bidder, p_seller);
  if cardinality(v_kinds) = 0 then return false; end if;
  -- the bids they have, and the ones taken off (their own withdrawal is something they did; our team's isn't)
  with x as (
    select m.lot_id, m.first_set_at at, false removed, true evidence from max_bids m where m.bidder_id = p_bidder
    union all
    select r.lot_id, r.created_at, true, r.removed_by is not distinct from r.bidder_id from bid_removals r where r.bidder_id = p_bidder),
  b as (
    select distinct on (l.id) l.id, l.title, l.status, l.ends_at, (l.winner_id = p_bidder and l.status = 'sold') won, x.at, x.removed, x.evidence
      from x join lots l on l.id = x.lot_id
     where l.seller_id = p_seller and l.method = 'auction' and x.at > now() - make_interval(days => v_days)
     order by l.id, x.removed, x.at desc)
  select jsonb_build_object('kinds', to_jsonb(v_kinds), 'count', count(*), 'won', count(*) filter (where won),
           'live', count(*) filter (where status = 'live' and not removed), 'ends_at', min(ends_at) filter (where status = 'live' and not removed),
           'lots', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'title', y.title, 'status', y.status, 'won', y.won, 'removed', y.removed) order by y.at desc)
                               from (select * from b order by at desc limit 10) y), '[]'::jsonb)),
         max(at) filter (where evidence), count(*)
    into v_facts, v_at, v_n from b;
  if v_n = 0 then return false; end if;
  if v_at is null then
    -- nothing they've done since: what it shows is kept up to date, and it isn't found again
    update member_patterns set facts = v_facts, updated_at = now()
     where kind = 'linked_bidder' and user_id = p_bidder and other_id = p_seller and facts is distinct from v_facts;
    return false;
  end if;
  return pattern_put('linked_bidder', p_bidder, p_seller, v_facts, v_at) is not null;
end $$;

-- As a bid's made (the first on a listing): bidding for someone they're linked to is found at once.
create or replace function public.max_bids_pattern() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    if platform_mode() then
      perform pattern_linked_bidder(new.bidder_id, (select seller_id from lots where id = new.lot_id));
    end if;
  exception when others then
    raise warning 'bidding pattern not looked at for %: %', new.lot_id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_max_bids_pattern on public.max_bids;
create trigger zz_max_bids_pattern after insert on public.max_bids for each row execute function public.max_bids_pattern();

-- An account linked to one we've closed (a ban or a staff suspension): by anything but an address, or by an address
-- only if it came after the other was closed (someone who lived there before isn't a sign of anything).
create or replace function public.pattern_linked_closed(p_user uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if p_user is null or exists (select 1 from profiles where id = p_user and (suspended or deleted_at is not null)) then return 0; end if;
  for r in
    select c.id closed, array_agg(distinct a.kind order by a.kind) kinds, max(greatest(a.first_seen, b.first_seen)) at, max(c.suspended_reason) reason
      from identity_keys a
      join identity_keys b on b.kind = a.kind and b.hash = a.hash and b.user_id <> a.user_id
      join profiles c on c.id = b.user_id and c.suspended and c.suspended_at is not null
     where a.user_id = p_user and identity_key_counts(a.kind, a.hash)
       and (a.kind <> 'address' or a.first_seen > c.suspended_at)
     group by c.id
  loop
    if pattern_put('linked_closed', p_user, r.closed, jsonb_build_object('kinds', to_jsonb(r.kinds), 'reason', left(r.reason, 200)), r.at) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- A new detail: accounts we've closed it links to, and bids either way between the members it links now (bids made while
-- they were linked are found as they're made).
create or replace function public.identity_keys_pattern() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  begin
    if platform_mode() then
      perform pattern_linked_closed(new.user_id);
      if identity_key_counts(new.kind, new.hash) then
        for r in select distinct user_id from identity_keys where kind = new.kind and hash = new.hash and user_id <> new.user_id loop
          perform pattern_linked_bidder(new.user_id, r.user_id);
          perform pattern_linked_bidder(r.user_id, new.user_id);
        end loop;
      end if;
    end if;
  exception when others then
    raise warning 'linked accounts not looked at for %: %', new.user_id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_identity_keys_pattern on public.identity_keys;
create trigger zz_identity_keys_pattern after insert on public.identity_keys for each row execute function public.identity_keys_pattern();

-- Someone joining a business's team: bids either way between them and its owner, or the rest of its team.
create or replace function public.store_team_pattern() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_owner uuid; r record;
begin
  begin
    if platform_mode() and new.user_id is not null and new.status = 'active' then
      select owner_id into v_owner from stores where id = new.store_id;
      for r in select v_owner u union select t.user_id from store_team t
                where t.store_id = new.store_id and t.status = 'active' and t.user_id is not null and t.user_id <> new.user_id loop
        perform pattern_linked_bidder(new.user_id, r.u);
        perform pattern_linked_bidder(r.u, new.user_id);
      end loop;
    end if;
  exception when others then
    raise warning 'team links not looked at for %: %', new.id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_store_team_pattern on public.store_team;
create trigger zz_store_team_pattern after insert or update of status, user_id on public.store_team
  for each row execute function public.store_team_pattern();

-- A seller's bank account (the one their buyers pay into) changed while buyers may be paying: a sale waiting for
-- payment, or a listing live. Its new one is kept as a link too.
create or replace function public.seller_bank_pattern() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_open int; v_live int;
begin
  begin
    perform identity_key_put(new.seller_id, 'bank', bank_key(new.bsb, new.account_number), 'seller_bank');
    if tg_op = 'UPDATE' and platform_mode()
       and bank_key(old.bsb, old.account_number) is distinct from bank_key(new.bsb, new.account_number) then
      select count(*) into v_open from invoices i join lots l on l.id = i.lot_id
       where l.seller_id = new.seller_id and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled');
      select count(*) into v_live from lots where seller_id = new.seller_id and status = 'live';
      if v_open > 0 or v_live > 0 then
        perform pattern_put('bank_changed', new.seller_id, null, jsonb_build_object('open', v_open, 'live', v_live, 'changed_at', now()), now());
      end if;
    end if;
  exception when others then
    raise warning 'bank change not looked at for %: %', new.seller_id, sqlerrm;
  end;
  return new;
end $$;
drop trigger if exists zz_seller_bank_pattern on public.seller_bank;
create trigger zz_seller_bank_pattern after insert or update of bsb, account_number on public.seller_bank
  for each row execute function public.seller_bank_pattern();

-- The rest, every hour on the API's clock, for what's happened lately (two days; the migration looks back 90): bids by
-- members linked to the seller (each is looked at as it's made, so this only catches one that wasn't), bidding circles,
-- bid shielding, and accounts linked to one we've closed since. How many it found or found again, and how many are open.
create or replace function public.pattern_sweep(p_since interval default interval '2 days') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v jsonb := pattern_limits(); v_days int := (v->>'days')::int; v_from timestamptz := now() - p_since; r record; n int := 0; v_facts jsonb;
begin
  if not platform_mode() then return jsonb_build_object('found', 0, 'open', (select count(*) from member_patterns where status = 'open')); end if;
  -- bids by a member linked to the seller
  for r in
    select distinct m.bidder_id b, l.seller_id s
      from max_bids m join lots l on l.id = m.lot_id
     where m.first_set_at > v_from and l.seller_id is not null and m.bidder_id <> l.seller_id and l.method = 'auction'
  loop
    if pattern_linked_bidder(r.b, r.s) then n := n + 1; end if;
  end loop;
  -- a bidding circle: several of one seller's auctions, nearly all the auctions they've bid on, and they've won none
  for r in
    with c as (select distinct bidder_id from max_bids where first_set_at > v_from),
    b as (
      select m.bidder_id, l.seller_id, l.id lot, l.status, l.ends_at, (l.winner_id = m.bidder_id and l.status = 'sold') won, m.first_set_at at
        from c join max_bids m on m.bidder_id = c.bidder_id join lots l on l.id = m.lot_id
       where m.first_set_at > now() - make_interval(days => v_days) and l.method = 'auction' and l.seller_id is not null and m.bidder_id <> l.seller_id),
    per as (select bidder_id, seller_id, count(*) n, count(*) filter (where won) wins, max(at) at,
                   count(*) filter (where status = 'live') live, min(ends_at) filter (where status = 'live') ends_at
              from b group by 1, 2),
    tot as (select bidder_id, count(*) n from b group by 1)
    select per.*, tot.n total from per join tot using (bidder_id)
     where per.n >= (v->>'circleMin')::int and per.n::numeric / tot.n >= (v->>'circleShare')::numeric and per.wins = 0
       and not exists (select 1 from member_patterns x where x.kind = 'linked_bidder' and x.user_id = per.bidder_id and x.other_id = per.seller_id)
  loop
    v_facts := jsonb_build_object('count', r.n, 'total', r.total, 'live', r.live, 'ends_at', r.ends_at,
      'lots', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'title', y.title, 'status', y.status) order by y.at desc)
                          from (select l.id, l.title, l.status, m.first_set_at at from max_bids m join lots l on l.id = m.lot_id
                                 where m.bidder_id = r.bidder_id and l.seller_id = r.seller_id and l.method = 'auction'
                                   and m.first_set_at > now() - make_interval(days => v_days)
                                 order by m.first_set_at desc limit 10) y), '[]'::jsonb));
    if pattern_put('bid_circle', r.bidder_id, r.seller_id, v_facts, r.at) is not null then n := n + 1; end if;
  end loop;
  -- bid shielding: their own bids withdrawn in an auction's last hours, on two of one seller's auctions, or on one that
  -- someone linked to them won
  for r in
    with c as (select distinct bidder_id from bid_removals where created_at > v_from and removed_by = bidder_id),
    w as (
      select r2.bidder_id, l.seller_id, l.id lot, l.title, l.status, r2.created_at at, r2.max_amount,
             (l.winner_id is not null and l.status = 'sold' and cardinality(member_link_kinds(r2.bidder_id, l.winner_id)) > 0) linked_won
        from c join bid_removals r2 on r2.bidder_id = c.bidder_id join lots l on l.id = r2.lot_id
       where r2.removed_by = r2.bidder_id and r2.created_at > now() - make_interval(days => v_days)
         and l.seller_id is not null and l.seller_id <> r2.bidder_id and l.ends_at > r2.created_at
         and l.ends_at - r2.created_at <= make_interval(hours => (v->>'shieldHours')::int))
    select bidder_id, seller_id, count(distinct lot) n, bool_or(linked_won) linked_won, max(at) at,
           jsonb_agg(jsonb_build_object('id', lot, 'title', title, 'status', status, 'withdrawn_at', at, 'max', max_amount, 'linked_won', linked_won) order by at desc) lots
      from w group by bidder_id, seller_id
    having count(distinct lot) >= (v->>'shieldMin')::int or bool_or(linked_won)
  loop
    if pattern_put('bid_shield', r.bidder_id, r.seller_id, jsonb_build_object('count', r.n, 'linked_won', r.linked_won, 'lots', r.lots), r.at) is not null then
      n := n + 1;
    end if;
  end loop;
  -- accounts linked to one we've closed since
  for r in
    select distinct a.user_id u
      from profiles c
      join identity_keys b on b.user_id = c.id
      join identity_keys a on a.kind = b.kind and a.hash = b.hash and a.user_id <> c.id
      join profiles p on p.id = a.user_id and not p.suspended and p.deleted_at is null
     where c.suspended and c.suspended_at > v_from
  loop
    n := n + pattern_linked_closed(r.u);
  end loop;
  return jsonb_build_object('found', n, 'open', (select count(*) from member_patterns where status = 'open'));
end $$;

-- Patterns dealt with go 2 years after; so do the details of a deleted account we didn't close (they're gone already,
-- as it's deleted: this is in case one was missed).
create or replace function public.patterns_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  delete from member_patterns where status = 'cleared' and cleared_at < now() - make_interval(days => (pattern_limits()->>'keepDays')::int);
  get diagnostics n = row_count;
  delete from identity_keys k using profiles p where p.id = k.user_id and p.deleted_at is not null and p.suspended_at is null;
  get diagnostics m = row_count;
  return n + m;
end $$;

-- 4. Cash-outs: what to look at before paying one (the words are PATTERN_WORDS.risks)
create or replace function public.name_in_account(p_account text, p_last text, p_company text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(
    (char_length(regexp_replace(lower(coalesce(p_last, '')), '[^a-z]', '', 'g')) >= 2
      and position(regexp_replace(lower(p_last), '[^a-z]', '', 'g') in regexp_replace(lower(coalesce(p_account, '')), '[^a-z]', '', 'g')) > 0)
    or (char_length(regexp_replace(lower(coalesce(p_company, '')), '[^a-z]', '', 'g')) >= 3
      and position(left(regexp_replace(lower(p_company), '[^a-z]', '', 'g'), 10) in regexp_replace(lower(coalesce(p_account, '')), '[^a-z]', '', 'g')) > 0),
    false)
$$;

create or replace function public.cashout_risks(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare w balance_withdrawals%rowtype; p profiles%rowtype; v jsonb := pattern_limits(); v_out jsonb := '[]'::jsonb;
  v_card numeric; v_cards int; v_key text; v_others int; v_open int;
begin
  select * into w from balance_withdrawals where id = p_id;
  if not found then return '[]'::jsonb; end if;
  select * into p from profiles where id = w.user_id;
  select coalesce(sum(amount), 0), count(*) into v_card, v_cards from balance_topups
   where user_id = w.user_id and method = 'card' and status = 'paid'
     and paid_at > w.requested_at - make_interval(days => (v->>'cardDays')::int) and paid_at <= w.requested_at;
  if v_cards > 0 then v_out := v_out || jsonb_build_object('key', 'card', 'amount', v_card, 'count', v_cards); end if;
  if not name_in_account(w.account_name, p.last_name, p.company_name) then v_out := v_out || jsonb_build_object('key', 'name'); end if;
  v_key := identity_hash('bank', bank_key(w.bsb, w.account_number));
  select count(distinct k.user_id) into v_others from identity_keys k where k.kind = 'bank' and k.hash = v_key and k.user_id <> w.user_id;
  if v_others > 0 then v_out := v_out || jsonb_build_object('key', 'linked', 'count', v_others); end if;
  if p.created_at > w.requested_at - make_interval(days => (v->>'newDays')::int) then v_out := v_out || jsonb_build_object('key', 'new'); end if;
  if not exists (select 1 from balance_withdrawals w2 where w2.user_id = w.user_id and w2.status = 'paid' and w2.id <> w.id
                   and bank_key(w2.bsb, w2.account_number) = bank_key(w.bsb, w.account_number)) then
    v_out := v_out || jsonb_build_object('key', 'first');
  end if;
  select count(*) into v_open from member_patterns where user_id = w.user_id and status = 'open';
  if v_open > 0 then v_out := v_out || jsonb_build_object('key', 'patterns', 'count', v_open); end if;
  return v_out;
end $$;

-- Balances (migration 50), each cash-out with what to look at, and whether it's held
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
                          'held_at', w.held_at, 'held_reason', w.held_reason, 'risks', cashout_risks(w.id)) order by w.requested_at), '[]'::jsonb)
                          from balance_withdrawals w where w.status = 'requested'),
    'topups_waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'reference', t.reference, 'total', t.total,
                          'method', t.method, 'at', t.created_at) order by t.created_at), '[]'::jsonb)
                          from balance_topups t where t.status = 'pending' and t.method <> 'card' and t.created_at > now() - interval '14 days')) end
$$;

-- Paying, cancelling, and (new) holding a cash-out while we look into it, telling the member why. A held one can still be
-- paid or cancelled.
create or replace function public.admin_withdrawal(p_id bigint, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare w public.balance_withdrawals%rowtype;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select * into w from balance_withdrawals where id = p_id for update;
  if not found or w.status <> 'requested' then raise exception 'withdrawal_closed'; end if;
  if p_action = 'paid' then
    if char_length(trim(coalesce(p_note, ''))) < 3 then raise exception 'bank_ref_needed'; end if;
    update balance_withdrawals set status = 'paid', paid_at = now(), paid_ref = trim(p_note) where id = p_id;
    perform queue_notice(w.user_id, 'account', 'Your withdrawal is on its way',
      '$' || to_char(w.payout, 'FM999,990.00') || ' has been paid to your bank account ending ' || right(w.account_number, 3) || '.',
      '/account/balance', 'withdrawal-paid:' || w.id);
  elsif p_action = 'cancel' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    perform withdrawal_reverse_core(p_id, trim(p_note));
    perform queue_notice(w.user_id, 'account', 'Your withdrawal was cancelled',
      'The $' || to_char(w.amount, 'FM999,990.00') || ' is back on your balance. ' || trim(p_note), '/account/balance', 'withdrawal-cancelled:' || w.id);
  elsif p_action = 'hold' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    if w.held_at is not null then raise exception 'withdrawal_held'; end if;
    update balance_withdrawals set held_at = now(), held_reason = left(trim(p_note), 300) where id = p_id;
    perform queue_notice(w.user_id, 'account', 'We''re checking your withdrawal',
      'Before we pay the $' || to_char(w.payout, 'FM999,990.00') || ' to your bank account ending ' || right(w.account_number, 3)
        || ', we''re looking into it: ' || left(trim(p_note), 300) || ' We''ll be in touch.',
      '/account/balance', 'withdrawal-held:' || w.id);
  else
    raise exception 'bad_action';
  end if;
end $$;

-- 5. Staff: "Looks fine" (saying what they checked), and taking a bidder's bids off the seller's live auctions
create or replace function public.admin_pattern(p_id bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p member_patterns%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
  select * into p from member_patterns where id = p_id for update;
  if not found or p.status <> 'open' then raise exception 'pattern:that pattern isn''t waiting on anyone any more'; end if;
  update member_patterns set status = 'cleared', cleared_at = now(), cleared_by = (select auth.uid()),
         cleared_note = left(trim(p_note), 500), updated_at = now()
   where id = p_id;
  return jsonb_build_object('cleared', true, 'id', p_id);
end $$;

create or replace function public.admin_pattern_remove_bids(p_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p member_patterns%rowtype; r record; v_lots jsonb := '[]'::jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_needed'; end if;
  select * into p from member_patterns where id = p_id;
  if not found then raise exception 'pattern:that pattern isn''t there any more'; end if;
  if p.kind not in ('linked_bidder', 'bid_circle', 'bid_shield') or p.other_id is null then
    raise exception 'pattern:only a bidding pattern''s bids can be taken off';
  end if;
  for r in select l.id, l.title from max_bids m join lots l on l.id = m.lot_id
            where m.bidder_id = p.user_id and l.seller_id = p.other_id and l.status = 'live' and l.method = 'auction' order by l.ends_at
  loop
    perform admin_remove_bidder(r.id, p.user_id, trim(p_reason));
    v_lots := v_lots || jsonb_build_object('id', r.id, 'title', r.title);
  end loop;
  if jsonb_array_length(v_lots) = 0 then raise exception 'pattern:they have no bids on that seller''s live auctions'; end if;
  return jsonb_build_object('removed', jsonb_array_length(v_lots), 'lots', v_lots);
end $$;

-- A member's history for staff: who they are, their linked accounts and patterns, and what they've bought, sold, bid on,
-- topped up, cashed out, reported and been reported for (the latest of each), and what staff have done about them.
create or replace function public.admin_member(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare p profiles%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into p from profiles where id = p_user;
  if not found then raise exception 'member_not_found'; end if;
  return jsonb_build_object(
    'profile', jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
      'mobile_verified', p.mobile_verified, 'member_name', (select name from member_names where user_id = p.id),
      'membership', p.membership, 'company_name', p.company_name, 'abn', p.abn, 'suburb', p.suburb, 'state', p.state,
      'created_at', p.created_at, 'authenticated_at', p.authenticated_at, 'role', p.role, 'suspended', coalesce(p.suspended, false),
      'suspended_reason', p.suspended_reason, 'suspended_at', p.suspended_at, 'deleted_at', p.deleted_at, 'balance', balance_of(p.id),
      'banned', exists (select 1 from banned_identities where user_id = p.id)),
    'links', member_links(p.id),
    'patterns', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'status', x.status, 'as', case when x.user_id = p.id then 'member' else 'other' end,
                  'member', case when x.user_id = p.id then null else jsonb_build_object('id', x.user_id, 'name', nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''),
                    'member_name', (select name from member_names where user_id = x.user_id)) end,
                  'other', case when x.other_id is null or x.other_id = p.id then null else jsonb_build_object('id', x.other_id, 'name', nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''),
                    'member_name', (select name from member_names where user_id = x.other_id)) end,
                  'facts', x.facts, 'opened_at', x.opened_at, 'evidence_at', x.evidence_at, 'cleared_at', x.cleared_at,
                  'cleared_by', nullif(trim(concat_ws(' ', cb.first_name, cb.last_name)), ''), 'cleared_note', x.cleared_note)
                  order by (x.status = 'open') desc, x.opened_at desc)
                from member_patterns x join profiles u on u.id = x.user_id left join profiles o on o.id = x.other_id left join profiles cb on cb.id = x.cleared_by
               where x.user_id = p.id or x.other_id = p.id), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'method', l.method, 'created_at', l.created_at,
                  'ends_at', l.ends_at, 'bids', l.bid_count,
                  'price', coalesce(case when l.status = 'sold' then l.sold_price end, case l.method when 'classified' then l.asking_price when 'buynow' then l.buy_now_price end,
                                    nullif(l.current_bid, 0), l.start_price)) order by l.created_at desc)
                from (select * from lots where seller_id = p.id order by created_at desc limit 20) l), '[]'::jsonb),
    'bids', coalesce((select jsonb_agg(jsonb_build_object('lot', l.id, 'title', l.title, 'status', l.status, 'max', b.max_amount, 'at', b.at, 'removed', b.removed,
                  'won', l.winner_id = p.id and l.status = 'sold',
                  'seller', jsonb_build_object('id', l.seller_id, 'name', nullif(trim(concat_ws(' ', s.first_name, s.last_name)), ''),
                    'member_name', (select name from member_names where user_id = l.seller_id))) order by b.at desc)
                from (select lot_id, max_amount, first_set_at at, false removed from max_bids where bidder_id = p.id
                      union all
                      select lot_id, max_amount, created_at, true from bid_removals where bidder_id = p.id
                      order by 3 desc limit 20) b
                join lots l on l.id = b.lot_id left join profiles s on s.id = l.seller_id), '[]'::jsonb),
    'purchases', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', l.title, 'price', i.price, 'status', i.status,
                  'created_at', i.created_at) order by i.created_at desc)
                from (select * from invoices where buyer_id = p.id order by created_at desc limit 20) i join lots l on l.id = i.lot_id), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'lot', i.lot_id, 'title', l.title, 'price', i.price, 'status', i.status,
                  'created_at', i.created_at) order by i.created_at desc)
                from (select i2.* from invoices i2 join lots l2 on l2.id = i2.lot_id where l2.seller_id = p.id order by i2.created_at desc limit 20) i
                join lots l on l.id = i.lot_id), '[]'::jsonb),
    'topups', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'amount', t.amount, 'method', t.method, 'status', t.status, 'at', coalesce(t.paid_at, t.created_at),
                  'card_brand', t.card_brand, 'card_last4', t.card_last4, 'card_country', t.card_country) order by t.created_at desc)
                from (select * from balance_topups where user_id = p.id order by created_at desc limit 10) t), '[]'::jsonb),
    'cashouts', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'payout', w.payout, 'status', w.status, 'at', w.requested_at,
                  'paid_at', w.paid_at, 'held_at', w.held_at, 'held_reason', w.held_reason, 'account_name', w.account_name, 'account_end', right(w.account_number, 3),
                  'risks', case when w.status = 'requested' then cashout_risks(w.id) else '[]'::jsonb end) order by w.requested_at desc)
                from (select * from balance_withdrawals where user_id = p.id order by requested_at desc limit 10) w), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'lot', r.lot_id, 'title', l.title, 'type', r.type, 'status', r.status, 'at', r.created_at,
                  'by_them', r.user_id = p.id) order by r.created_at desc)
                from (select r2.* from reports r2 left join lots l2 on l2.id = r2.lot_id
                       where r2.user_id = p.id or l2.seller_id = p.id order by r2.created_at desc limit 20) r
                left join lots l on l.id = r.lot_id), '[]'::jsonb),
    'disputes', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'lot', d.lot_id, 'reason', d.reason, 'status', d.status, 'outcome', d.outcome,
                  'as', case when d.buyer_id = p.id then 'buyer' else 'seller' end, 'at', d.created_at) order by d.created_at desc)
                from (select * from trade_disputes where buyer_id = p.id or seller_id = p.id order by created_at desc limit 10) d), '[]'::jsonb),
    'feedback', (select jsonb_build_object('positive', count(*) filter (where rating = 'positive'), 'neutral', count(*) filter (where rating = 'neutral'),
                  'negative', count(*) filter (where rating = 'negative'))
                   from member_feedback where to_id = p.id and removed_at is null),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'outcome', a.outcome, 'at', a.at, 'by', a.actor_email) order by a.at desc)
                from (select * from admin_audit where target = 'userId:' || p.id::text order by at desc limit 15) a), '[]'::jsonb));
end $$;

-- 6. The queue (migration 97): patterns waiting on a person, due as a listing report is (the next business day, or
--    before the soonest live auction it's about closes)
create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "pattern": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "store": 2, "licence": 2, "invoicing": 1, "cashout": 1}'::jsonb
$$;

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'pattern', 'dispute', 'feedback', 'sale', 'message', 'store', 'licence', 'invoicing', 'cashout'));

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
$$;


-- 7. The terms say who can't bid (the people who live or work with a seller) and how we look for shill bidding:
--    members accept them again before they bid, and sellers before they list.
update public.settings set value = value || '{"buyer_version": "2026-12-22", "seller_version": "2026-12-22"}' where key = 'terms';

-- 8. What members have given us already, as links
do $$
declare r record;
begin
  for r in select * from profiles where deleted_at is null loop
    perform identity_key_put(r.id, 'person', case when coalesce(r.last_name, '') <> '' and r.dob is not null
      then lower(regexp_replace(coalesce(r.first_name, '') || coalesce(r.last_name, ''), '[^[:alpha:]]', '', 'g')) || '|' || r.dob::text end, 'profile', r.created_at);
    perform identity_key_put(r.id, 'mobile', case when coalesce(r.mobile_verified, false) and length(regexp_replace(coalesce(r.mobile, ''), '\D', '', 'g')) >= 9
      then right(regexp_replace(r.mobile, '\D', '', 'g'), 9) end, 'profile', r.created_at);
    perform identity_key_put(r.id, 'address', address_key(r.street, r.postcode), 'profile', r.created_at);
    perform identity_key_put(r.id, 'business', case when length(regexp_replace(coalesce(r.abn, ''), '\D', '', 'g')) = 11
      then regexp_replace(r.abn, '\D', '', 'g') end, 'profile', r.created_at);
  end loop;
  for r in select * from balance_withdrawals loop
    perform identity_key_put(r.user_id, 'bank', bank_key(r.bsb, r.account_number), 'cashout', r.requested_at);
  end loop;
  for r in select * from seller_bank loop
    perform identity_key_put(r.seller_id, 'bank', bank_key(r.bsb, r.account_number), 'seller_bank', r.updated_at);
  end loop;
  for r in select * from invoices where ship_to is not null and jsonb_typeof(ship_to) = 'object' and buyer_id is not null loop
    perform identity_key_put(r.buyer_id, 'address', address_key(concat_ws(' ', r.ship_to->>'line1', r.ship_to->>'line2'), r.ship_to->>'postcode'), 'delivery', r.created_at);
  end loop;
  for r in select * from push_devices where user_id is not null loop
    perform identity_key_put(r.user_id, 'device', r.token, 'device', r.created_at);
  end loop;
end $$;

-- What's there already, looked at once (in the marketplace)
select public.pattern_sweep(interval '90 days');

-- 9. Who can use what: the clock's and the triggers' functions are the server's; staff's check is_admin() themselves
revoke all on function public.pattern_limits() from public, anon;
grant execute on function public.pattern_limits() to authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'public.topup_card(bigint, text, text, text, text)', 'public.address_key(text, text)', 'public.bank_key(text, text)',
    'public.identity_key_put(uuid, text, text, text, timestamptz)', 'public.identity_keys_profile()', 'public.identity_keys_forget()',
    'public.identity_keys_delivery()', 'public.identity_keys_cashout()', 'public.identity_keys_card()', 'public.identity_keys_device()',
    'public.identity_key_counts(text, text)', 'public.store_team_pattern()', 'public.member_link_kinds(uuid, uuid)', 'public.member_links(uuid)', 'public.pattern_put(text, uuid, uuid, jsonb, timestamptz)',
    'public.pattern_linked_bidder(uuid, uuid)', 'public.max_bids_pattern()', 'public.pattern_linked_closed(uuid)', 'public.identity_keys_pattern()',
    'public.seller_bank_pattern()', 'public.pattern_sweep(interval)', 'public.patterns_prune()', 'public.name_in_account(text, text, text)',
    'public.cashout_risks(bigint)', 'public.queue_items()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function public.admin_pattern(bigint, text) from public, anon;
revoke all on function public.admin_pattern_remove_bids(bigint, text) from public, anon;
revoke all on function public.admin_member(uuid) from public, anon;
revoke all on function public.admin_withdrawal(bigint, text, text) from public, anon;
revoke all on function public.balance_totals() from public, anon;
grant execute on function public.admin_pattern(bigint, text) to authenticated, service_role;
grant execute on function public.admin_pattern_remove_bids(bigint, text) to authenticated, service_role;
grant execute on function public.admin_member(uuid) to authenticated, service_role;
grant execute on function public.admin_withdrawal(bigint, text, text) to authenticated, service_role;
grant execute on function public.balance_totals() to authenticated, service_role;
revoke all on public.identity_keys, public.member_patterns from anon, authenticated;
grant select, insert, update, delete on public.identity_keys, public.member_patterns to service_role;
