-- Migration 163: special offers and finance offers on a business's listings (build 13; register section 117), as the
-- reference site's dealers have them: up to three of each, one of each on a listing, with a Premium or Ultimate dealer
-- package while the store's on show. A special offer is something extra for whoever buys it while it's on (a towbar, a
-- first service). A finance offer is a loan from one of the business's lenders, with what it comes to a week on that
-- listing's price, beside its rate and its comparison rate.
--
-- An ad for credit is the one kind of offer the law writes rules for (National Credit Code Parts 9 and 10): an amount to
-- repay needs its rate, a rate needs its comparison rate no less prominent, for the loan nearest to what's offered, and the
-- comparison rate needs its warning. So a finance offer is kept here as its figures, never as words; what buyers read is
-- made from them (src/lib/listingOffers.ts, and the API's Words/ListingOffers.cs), and the business can't leave any of it
-- out. Our team checks each lender's credit licence before its offers show. We arrange nothing, recommend nothing and are
-- paid nothing for it.
--
-- Refusals are listing_offer:<words> and store_lender:<words>, word for word with OFFER_ERRORS and LENDER_ERRORS
-- (tests/unit/listingoffers.test.mjs).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The limits, the packages, and what a comparison rate comes to
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_offer_limits() returns jsonb
language sql immutable as $$
  select '{"each": 3, "nameMin": 2, "nameMax": 40, "titleMin": 3, "titleMax": 50, "subtitleMin": 3, "subtitleMax": 70, "bodyMin": 20, "bodyMax": 1000,
    "conditions": 600, "days": 90, "warn": 3, "rate": 48, "setup": 2000, "monthly": 50, "deposit": 50, "balloon": 60, "least": 3000, "lenders": 5,
    "tolerance": 0.05, "versionsDays": 730}'::jsonb
$$;

create or replace function public.listing_offer_levels() returns text[]
language sql immutable as $$ select array['premium', 'ultimate'] $$;

-- how long a loan can run, in months
create or replace function public.listing_offer_terms() returns int[]
language sql immutable as $$ select array[12, 24, 36, 48, 60, 72, 84] $$;

-- what finance costs, said in words: an amount a week, a rate, a comparison rate, interest-free. The law wants more beside each
-- of those than a sentence has, so none is ever written in one: not in a special offer, nor in a finance offer's conditions
create or replace function public.listing_offer_finance_claim(p text) returns boolean
language sql immutable as $$
  select coalesce(p, '') ~* '[$] ?[0-9][0-9,.]*[*]? ?(a|per|/|p/?) ?(week|wk|w|fortnight|month|mth)([^a-z]|$)|[0-9] ?% ?(p[.]?a|per annum|a year|interest|finance|apr)([^a-z]|$)|rates? (of|from|as low as|starting at|starting from) ?[0-9]|rates? ?[0-9][0-9.]* ?%|comparison rate|interest[ -]free|(no|zero) interest'
$$;
-- finance talk a special offer leaves to a finance offer: those, and repayments at all
create or replace function public.listing_offer_finance_talk(p text) returns boolean
language sql immutable as $$ select listing_offer_finance_claim(p) or coalesce(p, '') ~* 'repayments?([^a-z]|$)' $$;

-- The comparison rate a rate and its fees come to (the National Consumer Credit Protection Regulations 2010's own sum, reg
-- 100), on the loan it's worked out on (reg 97): $30,000 over 5 years or $10,000 over 3, repaid monthly, with the monthly
-- fee in each repayment and the set-up fee as it starts. A lender's own can be higher (fees we aren't told about), never
-- lower. comparisonFor() in src/lib/listingOffers.ts is this, held together by the database test.
create or replace function public.comparison_rate_for(p_rate numeric, p_setup numeric, p_monthly numeric, p_basis int) returns numeric
language plpgsql immutable as $$
declare a float8 := p_basis; n int := case p_basis when 30000 then 60 else 36 end; r float8 := p_rate::float8 / 1200;
  pay float8; lo float8 := 0; hi float8 := 1; mid float8; worth float8;
begin
  pay := (case when r = 0 then a / n else (a * r) / (1 - power(1 + r, -n)) end) + p_monthly::float8;
  for i in 1..60 loop
    mid := (lo + hi) / 2;
    worth := case when mid = 0 then pay * n else (pay * (1 - power(1 + mid, -n))) / mid end;
    if worth > a - p_setup::float8 then lo := mid; else hi := mid; end if;
  end loop;
  return (floor(lo * 120000 + 0.5) / 100)::numeric(8, 2);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A business's lenders, its offers (and each as it was), and what a listing has chosen
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.store_lenders (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  -- its Australian credit licence: none for a lender to businesses only
  licence text check (licence is null or licence ~ '^[0-9]{5,6}$'),
  -- how the business is allowed to arrange its loans: helping buyers apply for what it sells itself (the regulations'
  -- point-of-sale exemption), its own credit licence, as a credit representative, or a lender to businesses only
  how text not null check (how in ('exempt', 'licence', 'rep', 'business')),
  own_no text check (own_no is null or own_no ~ '^[0-9]{5,6}$'),
  status text not null default 'asked' check (status in ('asked', 'approved', 'declined', 'cancelled', 'removed')),
  asked_by uuid, asked_at timestamptz not null default now(),
  checked_by uuid, checked_at timestamptz,
  -- how our team checked it: staff only
  note text check (note is null or char_length(note) <= 300),
  ended_at timestamptz, ended_by uuid, ended_by_us boolean not null default false,
  -- why our team said no or took it off, which the business sees
  why text check (why is null or char_length(why) <= 300),
  constraint store_lenders_numbers check ((how = 'business' or licence is not null) and (how not in ('licence', 'rep') or own_no is not null)),
  constraint store_lenders_checked check (status <> 'approved' or (checked_at is not null and note is not null))
);
create unique index if not exists store_lenders_open on public.store_lenders (store_id, lower(name)) where status in ('asked', 'approved');
create index if not exists store_lenders_waiting on public.store_lenders (asked_at) where status = 'asked';

create table if not exists public.listing_offers (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  kind text not null check (kind in ('special', 'finance')),
  -- the business's own name for it, which buyers never see
  name text not null check (char_length(name) between 2 and 40),
  title text not null check (char_length(title) between 3 and 50),
  subtitle text check (subtitle is null or char_length(subtitle) between 3 and 70),
  body text check (body is null or char_length(body) between 20 and 1000),
  link text check (link is null or public.dealer_service_link_ok(link)),
  picture text,
  -- its last day, on the store's own clock: it comes off by itself after it
  last_day date not null,
  -- on every listing it's for that hasn't chosen another, and which those are
  auto boolean not null default false,
  min_year int, min_price numeric(12, 0), max_price numeric(12, 0),
  -- a finance offer's figures: a fixed rate, the lender's own comparison rate and the loan it's worked out on
  lender_id bigint references public.store_lenders(id),
  business_only boolean not null default false,
  rate numeric(5, 2), comparison numeric(5, 2), basis int, secured boolean, deposit int, term int, balloon int, setup numeric(8, 2), monthly numeric(6, 2),
  conditions text check (conditions is null or char_length(conditions) <= 600),
  made_at timestamptz not null default now(), saved_at timestamptz not null default now(), saved_by uuid,
  -- the last day we've reminded the business about
  warned_for date,
  -- taken off by our team, and why
  off_at timestamptz, off_by uuid, off_why text check (off_why is null or char_length(off_why) <= 300),
  -- taken away by the business: kept for as long as each version of it is
  deleted_at timestamptz,
  constraint listing_offers_special check (kind <> 'special' or (body is not null and lender_id is null and rate is null)),
  constraint listing_offers_finance check (kind <> 'finance' or (body is null and picture is null and lender_id is not null and rate is not null and secured is not null
    and deposit is not null and term is not null and balloon is not null and setup is not null and monthly is not null
    -- a loan a consumer could take never goes without its comparison rate
    and (business_only or (comparison is not null and basis is not null)))),
  constraint listing_offers_basis check (basis is null or basis in (10000, 30000))
);
create index if not exists listing_offers_store on public.listing_offers (store_id, kind) where deleted_at is null;
create unique index if not exists listing_offers_name on public.listing_offers (store_id, kind, lower(name)) where deleted_at is null;
-- one of each kind on every listing
create unique index if not exists listing_offers_auto on public.listing_offers (store_id, kind) where auto and deleted_at is null;

-- each offer as it was every time it was saved: what buyers were told, and when
create table if not exists public.listing_offer_versions (
  id bigint generated always as identity primary key,
  offer_id bigint not null references public.listing_offers(id) on delete cascade,
  saved_at timestamptz not null default now(), saved_by uuid,
  doc jsonb not null
);
create index if not exists listing_offer_versions_offer on public.listing_offer_versions (offer_id, id desc);

-- what a listing has chosen of each kind: one offer, or none (offer_id null). No row: whichever is on every listing
create table if not exists public.lot_listing_offers (
  lot_id bigint not null references public.lots(id) on delete cascade,
  kind text not null check (kind in ('special', 'finance')),
  offer_id bigint references public.listing_offers(id) on delete cascade,
  primary key (lot_id, kind)
);
create index if not exists lot_listing_offers_offer on public.lot_listing_offers (offer_id) where offer_id is not null;

-- the server's alone: buyers read lot_listing_offers_shown(), the business dealer_listing_offers()
do $$
declare t text;
begin
  foreach t in array array['store_lenders', 'listing_offers', 'listing_offer_versions', 'lot_listing_offers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
drop trigger if exists zz_audit_admin on public.store_lenders;
create trigger zz_audit_admin after insert or update or delete on public.store_lenders for each row execute function public.audit_admin_write('id');
drop trigger if exists zz_audit_admin on public.listing_offers;
create trigger zz_audit_admin after insert or update or delete on public.listing_offers for each row execute function public.audit_admin_write('id');

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Which offer a listing shows
-- ---------------------------------------------------------------------------------------------------------------------
-- a store's own day
create or replace function public.store_day(p_state text) returns date
language sql stable set search_path = public as $$ select (now() at time zone state_tz(p_state))::date $$;

-- where an offer's up to: 'on'; 'off' (our team took it off); 'waiting' (its lender's being checked); 'lender' (its lender
-- isn't on the business's list any more); 'ended'
create or replace function public.listing_offer_state(o public.listing_offers, p_today date) returns text
language sql stable security definer set search_path = public as $$
  select case when o.off_at is not null then 'off'
    when o.kind = 'finance' and x.status is distinct from 'approved' then case when x.status = 'asked' then 'waiting' else 'lender' end
    when o.last_day < p_today then 'ended' else 'on' end
    from (select (select n.status from store_lenders n where n.id = o.lender_id) status) x
$$;

-- whether an offer's for something built then and priced so (offerFits()): a finance offer never on a small price
create or replace function public.listing_offer_fits(o public.listing_offers, p_year int, p_price numeric) returns boolean
language sql immutable set search_path = public as $$
  select (o.min_year is null or coalesce(p_year >= o.min_year, false)) and (o.min_price is null or coalesce(p_price >= o.min_price, false))
     and (o.max_price is null or coalesce(p_price <= o.max_price, false))
     and (o.kind = 'special' or coalesce(p_price >= (listing_offer_limits()->>'least')::numeric, false))
$$;

-- a business's offers show while its store's on show with a package that includes them
create or replace function public.listing_offers_on(p_store bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select store_live(s) and coalesce(p.plan, 'store') = any (listing_offer_levels())
                     from stores s left join store_private p on p.store_id = s.id where s.id = p_store), false)
$$;

-- the offer of a kind a listing shows, or null: the one it's chosen, else the one on every listing, while it's for a listing
-- like it; never on parts and gear
create or replace function public.listing_offer_for(p_lot bigint, p_kind text) returns bigint
language sql stable security definer set search_path = public as $$
  select o.id
    from lots l join stores s on s.owner_id = l.seller_id
    left join lot_listing_offers c on c.lot_id = l.id and c.kind = p_kind
    join listing_offers o on o.store_id = s.id and o.kind = p_kind and o.deleted_at is null
      and case when c.lot_id is null then o.auto else o.id = c.offer_id end
   where l.id = p_lot and not (l.category = any (parts_categories())) and listing_offers_on(s.id)
     and listing_offer_state(o, store_day(s.state)) = 'on' and listing_offer_fits(o, l.year, dealer_price_of(l))
   order by o.id limit 1
$$;

-- What a listing's buyers are shown, as the figures: the API makes its words and sums from them (specialView(),
-- financeView(), offerSums()). Whose it is, whose clock, whether the business can be emailed about it, and the price it's
-- worked out on: the asking price, the Buy Now price, or the price now. Null while the listing shows none.
create or replace function public.lot_listing_offers_shown(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when sp.id is null and fi.id is null then null else jsonb_build_object(
      'store', s.name, 'state', s.state, 'ask', l.method = 'classified',
      'on', case when l.method = 'classified' then 'asking' when l.buy_now_price is not null then 'buy' else 'now' end, 'price', dealer_price_of(l),
      'special', case when sp.id is not null then jsonb_build_object('id', sp.id, 'title', sp.title, 'subtitle', sp.subtitle, 'body', sp.body, 'link', sp.link,
        'last_day', sp.last_day, 'picture', sp.picture) end,
      'finance', case when fi.id is not null then jsonb_build_object('id', fi.id, 'title', fi.title, 'subtitle', fi.subtitle, 'link', fi.link, 'last_day', fi.last_day,
        'conditions', fi.conditions, 'business_only', fi.business_only, 'rate', fi.rate::float8, 'comparison', fi.comparison::float8, 'basis', fi.basis, 'secured', fi.secured,
        'deposit', fi.deposit, 'term', fi.term, 'balloon', fi.balloon, 'setup', fi.setup::float8, 'monthly', fi.monthly::float8,
        'lender', (select jsonb_build_object('name', n.name, 'licence', n.licence, 'how', n.how, 'own_no', n.own_no) from store_lenders n where n.id = fi.lender_id)) end) end
    from lots l join stores s on s.owner_id = l.seller_id
    left join listing_offers sp on sp.id = listing_offer_for(l.id, 'special')
    left join listing_offers fi on fi.id = listing_offer_for(l.id, 'finance')
   where l.id = p_lot and l.status = 'live' and l.fees->>'pay_mode' = 'direct'
$$;

-- a listing listed again keeps what it had chosen
create or replace function public.lot_listing_offers_relist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into lot_listing_offers (lot_id, kind, offer_id)
    select new.id, c.kind, c.offer_id from lot_listing_offers c join lots l on l.id = c.lot_id
     where c.lot_id = new.relisted_from and l.seller_id = new.seller_id
    on conflict do nothing;
  return null;
end $$;
drop trigger if exists zz_lots_listing_offers on public.lots;
create trigger zz_lots_listing_offers after insert on public.lots for each row when (new.relisted_from is not null)
  execute function public.lot_listing_offers_relist();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The business: its page, its offers, which listing shows which, and its lenders (the owner and its managers)
-- ---------------------------------------------------------------------------------------------------------------------
-- words tidied to one line, and longer ones with their line breaks kept (at most one empty line)
create or replace function public.offer_line(p text) returns text
language sql immutable as $$ select nullif(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), '') $$;
create or replace function public.offer_lines(p text) returns text
language sql immutable as $$
  select nullif(btrim(regexp_replace(regexp_replace(replace(coalesce(p, ''), E'\r', ''), '[ \t]+', ' ', 'g'), E'\n{3,}', E'\n\n', 'g'), E' \n\t'), '')
$$;
-- a number as it's typed ("$395", "7.99%", "30,000"), or null when it isn't one
create or replace function public.offer_number(p text) returns numeric
language sql immutable as $$
  select case when x ~ '^[0-9]{1,12}([.][0-9]{1,6})?$' then x::numeric end from (select regexp_replace(coalesce(p, ''), '[$,%\s]', '', 'g') x) t
$$;

-- one of a business's offers, as its page has it
create or replace function public.listing_offer_doc(o public.listing_offers, p_today date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'kind', o.kind, 'name', o.name, 'title', o.title, 'subtitle', o.subtitle, 'body', o.body, 'link', o.link, 'picture', o.picture,
    'last_day', o.last_day, 'auto', o.auto, 'min_year', o.min_year, 'min_price', o.min_price, 'max_price', o.max_price, 'lender', o.lender_id,
    'business_only', o.business_only, 'rate', o.rate::float8, 'comparison', o.comparison::float8, 'basis', o.basis, 'secured', o.secured, 'deposit', o.deposit,
    'term', o.term, 'balloon', o.balloon, 'setup', o.setup::float8, 'monthly', o.monthly::float8, 'conditions', o.conditions,
    'state', listing_offer_state(o, p_today), 'why', o.off_why, 'saved_at', o.saved_at,
    'by', (select nullif(btrim(coalesce(p.first_name, '')), '') from profiles p where p.id = o.saved_by))
$$;
-- one of its lenders (never how our team checked it)
create or replace function public.store_lender_doc(n public.store_lenders) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', n.id, 'name', n.name, 'licence', n.licence, 'how', n.how, 'own_no', n.own_no, 'status', n.status, 'why', n.why, 'ours', n.ended_by_us,
    'asked_at', n.asked_at, 'checked_at', n.checked_at, 'ended_at', n.ended_at)
$$;

-- the page: the store and whether its offers show, its offers, its lenders (those declined or taken off by our team for 90
-- days), and each listing with what it's chosen and what it shows
create or replace function public.dealer_listing_offers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; v_day date;
begin
  select * into s from stores where id = (a->>'store')::bigint;
  v_day := store_day(s.state);
  return jsonb_build_object(
    'store', jsonb_build_object('name', s.name, 'slug', s.slug, 'live', store_live(s), 'state', s.state, 'colour', s.colour),
    'plan', coalesce((select p.plan from store_private p where p.store_id = s.id), 'store'), 'levels', to_jsonb(listing_offer_levels()),
    'on', listing_offers_on(s.id), 'today', v_day, 'role', a->>'role',
    'offers', coalesce((select jsonb_agg(listing_offer_doc(o, v_day) || jsonb_build_object('showing', (select count(*) from lots l
                 where l.seller_id = s.owner_id and l.status = 'live' and listing_offer_for(l.id, o.kind) = o.id)) order by o.kind desc, o.id)
                 from listing_offers o where o.store_id = s.id and o.deleted_at is null), '[]'::jsonb),
    'lenders', coalesce((select jsonb_agg(store_lender_doc(n) order by n.id) from store_lenders n where n.store_id = s.id
                 and (n.status in ('asked', 'approved') or (n.ended_by_us and n.ended_at > now() - interval '90 days'))), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status, 'price', dealer_price_of(l), 'year', l.year,
                   'stock_ref', l.stock_ref, 'cover_path', l.cover_path,
                   'special', (select jsonb_build_object('pick', case when c.lot_id is null then to_jsonb('usual'::text) else coalesce(to_jsonb(c.offer_id), to_jsonb('none'::text)) end,
                                 'shows', listing_offer_for(l.id, 'special')) from (select 1) one left join lot_listing_offers c on c.lot_id = l.id and c.kind = 'special'),
                   'finance', (select jsonb_build_object('pick', case when c.lot_id is null then to_jsonb('usual'::text) else coalesce(to_jsonb(c.offer_id), to_jsonb('none'::text)) end,
                                 'shows', listing_offer_for(l.id, 'finance')) from (select 1) one left join lot_listing_offers c on c.lot_id = l.id and c.kind = 'finance'))
                   order by l.status = 'live' desc, l.id desc)
                 from lots l where l.seller_id = s.owner_id and l.status in ('draft', 'scheduled', 'live') and not (l.category = any (parts_categories()))
                   and (l.status = 'draft' or l.fees->>'pay_mode' = 'direct')), '[]'::jsonb));
end $$;

-- An offer made, or changed ({ id }): the same checks in the same order as offerProblem(), which both the page and the API
-- run first. Each save keeps the offer as it was then. One our team took off goes back on only once it's changed.
create or replace function public.listing_offer_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; o listing_offers%rowtype; was listing_offers%rowtype; n store_lenders%rowtype;
  lim jsonb := listing_offer_limits(); v_day date; v_id bigint; v_text text; v_all text[]; v_least numeric; x numeric; v_new boolean;
begin
  if p is null or jsonb_typeof(p) <> 'object' or coalesce(p->>'kind', '') not in ('special', 'finance') then
    raise exception 'listing_offer:that offer didn''t come through, so try again';
  end if;
  select * into s from stores where id = (a->>'store')::bigint for update;
  v_day := store_day(s.state);
  v_new := coalesce(p->>'id', '') = '';
  if not v_new then
    if p->>'id' !~ '^[0-9]{1,15}$' then raise exception 'listing_offer:we couldn''t find that offer'; end if;
    select * into was from listing_offers where id = (p->>'id')::bigint and store_id = s.id and kind = p->>'kind' and deleted_at is null for update;
    if not found then raise exception 'listing_offer:we couldn''t find that offer'; end if;
  elsif (select count(*) from listing_offers where store_id = s.id and kind = p->>'kind' and deleted_at is null) >= (lim->>'each')::int then
    raise exception 'listing_offer:you can have 3 special offers and 3 finance offers at a time. Take one away first';
  end if;
  o.kind := p->>'kind';
  o.name := offer_line(p->>'name'); o.title := offer_line(p->>'title'); o.subtitle := offer_line(p->>'subtitle');
  o.body := case when o.kind = 'special' then offer_lines(p->>'body') end;
  o.conditions := case when o.kind = 'finance' then offer_lines(p->>'conditions') end;
  if char_length(coalesce(o.name, '')) not between 2 and 40 then
    raise exception 'listing_offer:give it a name of your own, 2 to 40 characters, so you can tell it from the others';
  end if;
  if char_length(coalesce(o.title, '')) not between 3 and 50 then raise exception 'listing_offer:give it a title for buyers, 3 to 50 characters'; end if;
  if o.subtitle is not null and char_length(o.subtitle) not between 3 and 70 then
    raise exception 'listing_offer:its second line is 3 to 70 characters, or leave it empty';
  end if;
  if o.kind = 'special' and char_length(coalesce(o.body, '')) not between 20 and 1000 then
    raise exception 'listing_offer:say what buyers get, and anything they have to do for it, in 20 to 1,000 characters';
  end if;
  if char_length(coalesce(o.conditions, '')) > 600 then raise exception 'listing_offer:its conditions are up to 600 characters'; end if;
  v_all := array[o.name, o.title, o.subtitle, o.body, o.conditions];
  if exists (select 1 from unnest(v_all) t where t ~ '[<>]') then raise exception 'listing_offer:leave < and > out of it'; end if;
  if exists (select 1 from unnest(v_all) t where has_contact_details(t)) then
    raise exception 'listing_offer:leave phone numbers, emails and web addresses out of it: a link has its own box, and buyers contact you from the listing';
  end if;
  if exists (select 1 from unnest(v_all) t where listing_text_excludes_rights(t)) then raise exception 'listing_offer:%', store_rights_words('your offer'); end if;
  if o.kind = 'special' and exists (select 1 from unnest(array[o.title, o.subtitle, o.body]) t where listing_offer_finance_talk(t)) then
    raise exception 'listing_offer:put a rate, repayments or interest-free finance in a finance offer, not a special offer: the law asks for more beside them';
  end if;
  if o.kind = 'finance' and concat(o.title, ' ', o.subtitle) ~ '[%$]' then
    raise exception 'listing_offer:leave rates and dollar amounts out of its title: buyers see them right beside it, with the comparison rate';
  end if;
  if o.kind = 'finance' and listing_offer_finance_claim(o.conditions) then
    raise exception 'listing_offer:leave rates and repayments out of its conditions: buyers see this offer''s own, with its comparison rate';
  end if;
  o.link := nullif(btrim(coalesce(p->>'link', '')), '');
  if o.link is not null and not dealer_service_link_ok(o.link) then
    raise exception 'listing_offer:start the link with https://, to a page on your own website, up to 200 characters';
  end if;
  begin
    o.last_day := case when p->>'last_day' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then (p->>'last_day')::date end;
  exception when others then o.last_day := null;
  end;
  if o.last_day is null or o.last_day < v_day or o.last_day > v_day + (lim->>'days')::int then
    raise exception 'listing_offer:choose its last day, from today to 90 days away';
  end if;
  v_text := offer_line(p->>'min_year');
  if v_text is not null then
    if v_text !~ '^[0-9]{4}$' or v_text::int not between 1950 and extract(year from v_day)::int + 1 then
      raise exception 'listing_offer:check the year it''s for: four numbers, like 2020';
    end if;
    o.min_year := v_text::int;
  end if;
  if offer_line(p->>'min_price') is not null then
    x := offer_number(p->>'min_price');
    if x is null or x <> trunc(x) or x not between 1 and 10000000 then raise exception 'listing_offer:check the prices it''s for: whole dollars, the lower one first'; end if;
    o.min_price := x;
  end if;
  if offer_line(p->>'max_price') is not null then
    x := offer_number(p->>'max_price');
    if x is null or x <> trunc(x) or x not between 1 and 10000000 or o.min_price > x then raise exception 'listing_offer:check the prices it''s for: whole dollars, the lower one first'; end if;
    o.max_price := x;
  end if;
  o.business_only := false;
  if o.kind = 'special' then
    o.picture := nullif(btrim(coalesce(p->>'picture', '')), '');
    -- only one the business sent us itself
    if o.picture is not null and o.picture !~ ('^' || s.owner_id || '/offer-[0-9a-f-]{32,36}[.](jpg|png|webp)$') then raise exception 'listing_offer:add its picture again'; end if;
  else
    if coalesce(p->>'lender', '') ~ '^[0-9]{1,15}$' then
      select * into n from store_lenders where id = (p->>'lender')::bigint and store_id = s.id and status in ('asked', 'approved');
    end if;
    if n.id is null then raise exception 'listing_offer:choose one of your lenders'; end if;
    o.lender_id := n.id;
    o.business_only := coalesce(p->'business_only' = 'true'::jsonb, false);
    if n.how = 'business' and not o.business_only then raise exception 'listing_offer:that lender only lends to businesses, so its offers are for business buyers'; end if;
    x := offer_number(p->>'rate');
    if x is null or x > (lim->>'rate')::numeric or x <> round(x, 2) then raise exception 'listing_offer:enter the interest rate, from 0 to 48%% a year'; end if;
    o.rate := x;
    x := offer_number(p->>'setup');
    if x is null or x > (lim->>'setup')::numeric or x <> round(x, 2) then raise exception 'listing_offer:enter the set-up fee, up to $2,000, or 0 if there isn''t one'; end if;
    o.setup := x;
    x := offer_number(p->>'monthly');
    if x is null or x > (lim->>'monthly')::numeric or x <> round(x, 2) then raise exception 'listing_offer:enter the monthly fee, up to $50, or 0 if there isn''t one'; end if;
    o.monthly := x;
    if not o.business_only then
      x := offer_number(p->>'comparison');
      if x is null or x > 100 or x <> round(x, 2) then raise exception 'listing_offer:enter your lender''s comparison rate, from 0 to 100%%'; end if;
      o.comparison := x;
      if coalesce(p->>'basis', '') not in ('10000', '30000') then raise exception 'listing_offer:choose the loan your comparison rate is worked out on'; end if;
      o.basis := (p->>'basis')::int;
      -- never lower than the rate and the fees come to: a comparison rate that low can't be right
      v_least := comparison_rate_for(o.rate, o.setup, o.monthly, o.basis);
      if o.comparison < v_least - (lim->>'tolerance')::numeric then
        raise exception 'listing_offer:with that rate and those fees, the comparison rate on % comes to about %. Check it with your lender',
          case o.basis when 30000 then '$30,000 over 5 years' else '$10,000 over 3 years' end, trim_scale(v_least) || '%';
      end if;
    end if;
    o.secured := coalesce(p->'secured' = 'true'::jsonb, false);
    x := offer_number(coalesce(nullif(p->>'deposit', ''), '0'));
    if x is null or x <> trunc(x) or x > (lim->>'deposit')::int then raise exception 'listing_offer:a deposit is a whole number from 0 to 50%%'; end if;
    o.deposit := x;
    if coalesce(p->>'term', '') !~ '^[0-9]{1,3}$' or not ((p->>'term')::int = any (listing_offer_terms())) then
      raise exception 'listing_offer:choose how long the loan runs, from 1 to 7 years';
    end if;
    o.term := (p->>'term')::int;
    x := offer_number(coalesce(nullif(p->>'balloon', ''), '0'));
    if x is null or x <> trunc(x) or x > (lim->>'balloon')::int then raise exception 'listing_offer:a final payment is a whole number from 0 to 60%% of the loan'; end if;
    o.balloon := x;
  end if;
  -- the business's word that it's true and that it'll be honoured: kept, with who gave it, in this version of it
  if p->'confirm' is distinct from 'true'::jsonb then raise exception 'listing_offer:tick to say it''s right first'; end if;
  o.auto := coalesce(p->'auto' = 'true'::jsonb, false);
  if exists (select 1 from listing_offers t where t.store_id = s.id and t.kind = o.kind and t.deleted_at is null and lower(t.name) = lower(o.name) and t.id is distinct from was.id) then
    raise exception 'listing_offer:you''ve an offer with that name already';
  end if;
  -- one our team took off: what it says has to change first
  if was.off_at is not null and (was.title, was.subtitle, was.body, was.link, was.picture, was.conditions, was.lender_id, was.rate, was.comparison, was.business_only, was.deposit, was.term,
       was.balloon, was.setup, was.monthly) is not distinct from (o.title, o.subtitle, o.body, o.link, o.picture, o.conditions, o.lender_id, o.rate, o.comparison, o.business_only, o.deposit, o.term,
       o.balloon, o.setup, o.monthly) then
    raise exception 'listing_offer:put right what our team told you first, then save it';
  end if;
  -- one of each kind on every listing: this one takes over from the last
  if o.auto then update listing_offers set auto = false where store_id = s.id and kind = o.kind and auto and deleted_at is null and id is distinct from was.id; end if;
  if v_new then
    insert into listing_offers (store_id, kind, name, title, subtitle, body, link, picture, last_day, auto, min_year, min_price, max_price, lender_id, business_only, rate, comparison,
                                basis, secured, deposit, term, balloon, setup, monthly, conditions, saved_by)
    values (s.id, o.kind, o.name, o.title, o.subtitle, o.body, o.link, o.picture, o.last_day, o.auto, o.min_year, o.min_price, o.max_price, o.lender_id, o.business_only, o.rate, o.comparison,
            o.basis, o.secured, o.deposit, o.term, o.balloon, o.setup, o.monthly, o.conditions, auth.uid())
    returning * into o;
  else
    update listing_offers set name = o.name, title = o.title, subtitle = o.subtitle, body = o.body, link = o.link, picture = o.picture, last_day = o.last_day, auto = o.auto,
        min_year = o.min_year, min_price = o.min_price, max_price = o.max_price, lender_id = o.lender_id, business_only = o.business_only, rate = o.rate, comparison = o.comparison,
        basis = o.basis, secured = o.secured, deposit = o.deposit, term = o.term, balloon = o.balloon, setup = o.setup, monthly = o.monthly, conditions = o.conditions,
        saved_by = auth.uid(), saved_at = now(), off_at = null, off_by = null, off_why = null
     where id = was.id returning * into o;
  end if;
  insert into listing_offer_versions (offer_id, saved_by, doc) values (o.id, auth.uid(), to_jsonb(o) - array['store_id', 'warned_for', 'off_at', 'off_by', 'off_why', 'deleted_at', 'saved_by']);
  perform store_activity_add(s.id, auth.uid(), 'listing_offer', jsonb_build_object('kind', o.kind, 'name', o.name, 'new', v_new));
  return jsonb_build_object('ok', true, 'id', o.id, 'state', listing_offer_state(o, v_day), 'on', listing_offers_on(s.id));
end $$;

-- An offer taken away: off every listing at once, and off any that chose it (kept as it was for 2 years, for our records)
create or replace function public.listing_offer_remove(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); o listing_offers%rowtype;
begin
  update listing_offers set deleted_at = now(), auto = false where id = p_id and store_id = (a->>'store')::bigint and deleted_at is null returning * into o;
  if not found then raise exception 'listing_offer:we couldn''t find that offer'; end if;
  delete from lot_listing_offers where offer_id = o.id;
  perform store_activity_add(o.store_id, auth.uid(), 'listing_offer_remove', jsonb_build_object('kind', o.kind, 'name', o.name));
  return jsonb_build_object('ok', true);
end $$;

-- What listings show of a kind ({ lots, kind, pick }): 'usual' (whichever is on every listing), 'none', or one offer
create or replace function public.listing_offer_pick(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v_store bigint := (a->>'store')::bigint; v_owner uuid; v_kind text := coalesce(p->>'kind', ''); v_pick text := coalesce(p->>'pick', '');
  v_offer bigint; v_lots bigint[]; v_mine bigint[];
begin
  if v_kind not in ('special', 'finance') or jsonb_typeof(p->'lots') is distinct from 'array' or jsonb_array_length(p->'lots') not between 1 and 500
     or exists (select 1 from jsonb_array_elements_text(p->'lots') t where t !~ '^[0-9]{1,15}$') then
    raise exception 'listing_offer:that didn''t come through, so try again';
  end if;
  if v_pick ~ '^[0-9]{1,15}$' then
    select id into v_offer from listing_offers where id = v_pick::bigint and store_id = v_store and kind = v_kind and deleted_at is null;
    if v_offer is null then raise exception 'listing_offer:we couldn''t find that offer'; end if;
  elsif v_pick not in ('usual', 'none') then raise exception 'listing_offer:choose an offer, as usual, or none';
  end if;
  select owner_id into v_owner from stores where id = v_store;
  select array_agg(distinct t::bigint) into v_lots from jsonb_array_elements_text(p->'lots') t;
  select array_agg(l.id) into v_mine from lots l where l.id = any (v_lots) and l.seller_id = v_owner and l.status in ('draft', 'scheduled', 'live')
    and not (l.category = any (parts_categories()));
  if coalesce(array_length(v_mine, 1), 0) <> array_length(v_lots, 1) then raise exception 'listing_offer:choose your own open listings. Parts and gear don''t have offers'; end if;
  if v_pick = 'usual' then
    delete from lot_listing_offers where lot_id = any (v_mine) and kind = v_kind;
  else
    insert into lot_listing_offers (lot_id, kind, offer_id) select t, v_kind, v_offer from unnest(v_mine) t
      on conflict (lot_id, kind) do update set offer_id = excluded.offer_id;
  end if;
  return jsonb_build_object('ok', true, 'lots', to_jsonb(v_mine), 'shows', coalesce((select jsonb_object_agg(t::text, listing_offer_for(t, v_kind)) from unnest(v_mine) t), '{}'::jsonb));
end $$;

-- A lender, for our team to check before its offers show: { name, licence, how, own_no }
create or replace function public.store_lender_ask(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); s stores%rowtype; v_name text := offer_line(p->>'name'); v_how text := coalesce(p->>'how', '');
  v_licence text := nullif(regexp_replace(coalesce(p->>'licence', ''), '\s', '', 'g'), ''); v_own text := nullif(regexp_replace(coalesce(p->>'own_no', ''), '\s', '', 'g'), ''); n store_lenders%rowtype;
begin
  if char_length(coalesce(v_name, '')) not between 2 and 60 or v_name ~ '[<>]' or has_contact_details(v_name) then
    raise exception 'store_lender:enter your lender''s name as its licence has it, 2 to 60 characters';
  end if;
  if v_how not in ('exempt', 'licence', 'rep', 'business') then raise exception 'store_lender:choose how you''re allowed to arrange its loans'; end if;
  if v_how <> 'business' and coalesce(v_licence, '') !~ '^[0-9]{5,6}$' then
    raise exception 'store_lender:enter your lender''s Australian credit licence number: 5 or 6 digits, on its website and its paperwork';
  end if;
  if v_how = 'licence' and coalesce(v_own, '') !~ '^[0-9]{5,6}$' then raise exception 'store_lender:enter your own Australian credit licence number: 5 or 6 digits'; end if;
  if v_how = 'rep' and coalesce(v_own, '') !~ '^[0-9]{5,6}$' then raise exception 'store_lender:enter your credit representative number: 5 or 6 digits'; end if;
  select * into s from stores where id = (a->>'store')::bigint for update;
  if exists (select 1 from store_lenders where store_id = s.id and lower(name) = lower(v_name) and status in ('asked', 'approved')) then
    raise exception 'store_lender:that lender''s on your list already';
  end if;
  if (select count(*) from store_lenders where store_id = s.id and status in ('asked', 'approved')) >= (listing_offer_limits()->>'lenders')::int then
    raise exception 'store_lender:you can have up to 5 lenders at a time. Take one off first';
  end if;
  if (select count(*) from store_lenders where store_id = s.id and asked_at > now() - interval '1 day') >= 10 then
    raise exception 'store_lender:that''s a lot of lenders for one day. Try again tomorrow';
  end if;
  insert into store_lenders (store_id, name, licence, how, own_no, asked_by)
  values (s.id, v_name, case when v_how <> 'business' then v_licence end, v_how, case when v_how in ('licence', 'rep') then v_own end, auth.uid()) returning * into n;
  perform store_activity_add(s.id, auth.uid(), 'lender_ask', jsonb_build_object('name', n.name));
  return jsonb_build_object('ok', true, 'id', n.id);
end $$;

-- A lender the business takes off: one waiting to be checked, or one it doesn't use any more. Its offers stop showing.
create or replace function public.store_lender_off(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); n store_lenders%rowtype;
begin
  update store_lenders set status = case when status = 'asked' then 'cancelled' else 'removed' end, ended_at = now(), ended_by = auth.uid()
   where id = p_id and store_id = (a->>'store')::bigint and status in ('asked', 'approved') returning * into n;
  if not found then raise exception 'store_lender:that lender isn''t on your list'; end if;
  perform store_activity_add(n.store_id, auth.uid(), 'lender_off', jsonb_build_object('name', n.name));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Our team: checking a lender (and again each year), and taking an offer off, saying why
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store_lender(p_id bigint, p_action text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n store_lenders%rowtype; s stores%rowtype; v_do text := lower(btrim(coalesce(p_action, ''))); v_note text := left(offer_line(p_note), 300);
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if v_do not in ('approve', 'decline', 'confirm', 'remove') then raise exception 'store_lender:approve, decline, confirm or take it off'; end if;
  if char_length(coalesce(v_note, '')) < 5 then raise exception 'reason_needed'; end if;
  select * into n from store_lenders where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if v_do in ('approve', 'decline') and n.status <> 'asked' then raise exception 'store_lender:that lender isn''t waiting to be checked'; end if;
  if v_do in ('confirm', 'remove') and n.status <> 'approved' then raise exception 'store_lender:that lender isn''t on the business''s list'; end if;
  select * into s from stores where id = n.store_id;
  if v_do in ('approve', 'confirm') then
    update store_lenders set status = 'approved', checked_at = now(), checked_by = auth.uid(), note = v_note where id = n.id;
    if v_do = 'approve' then
      perform queue_notice(s.owner_id, 'seller', left('We''ve checked ' || n.name || ', so its offers can show', 200),
        n.name || '''s finance offers now show on ' || s.name || '''s listings. Keep each one''s rate, comparison rate and fees right every day it''s on, and take it off as soon as any of '
          || 'them changes. If ' || n.name || ' stops lending through you, take it off your list.',
        '/dealer/special-offers', 'lender-approved:' || n.id);
    end if;
  elsif v_do = 'decline' then
    update store_lenders set status = 'declined', ended_at = now(), ended_by = auth.uid(), ended_by_us = true, why = v_note where id = n.id;
    perform queue_notice(s.owner_id, 'seller', left('We couldn''t add ' || n.name || ' to your lenders', 200),
      'We couldn''t confirm ' || n.name || ' for ' || s.name || ': ' || rtrim(v_note, '.!? ') || '. You can put it right and send it again, or contact us.',
      '/dealer/special-offers', 'lender-declined:' || n.id);
  else
    update store_lenders set status = 'removed', ended_at = now(), ended_by = auth.uid(), ended_by_us = true, why = v_note where id = n.id;
    perform queue_notice(s.owner_id, 'seller', left('We''ve taken ' || n.name || ' off your lenders', 200),
      n.name || '''s finance offers no longer show on ' || s.name || '''s listings: ' || rtrim(v_note, '.!? ') || '. Contact us if you''d like to talk about it.',
      '/dealer/special-offers', 'lender-removed:' || n.id);
  end if;
  if v_do <> 'confirm' then
    perform store_activity_add(n.store_id, null, 'lender_decision', jsonb_build_object('tyrebiter', true, 'decision', v_do, 'name', n.name));
  end if;
  return jsonb_build_object('ok', true, 'status', (select status from store_lenders where id = n.id));
end $$;

create or replace function public.admin_listing_offer_off(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o listing_offers%rowtype; s stores%rowtype; v_why text := left(offer_line(p_why), 300);
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if char_length(coalesce(v_why, '')) < 5 then raise exception 'reason_needed'; end if;
  update listing_offers set off_at = now(), off_by = auth.uid(), off_why = v_why where id = p_id and deleted_at is null and off_at is null returning * into o;
  if not found then raise exception 'listing_offer:that offer''s off already'; end if;
  select * into s from stores where id = o.store_id;
  perform queue_notice(s.owner_id, 'seller', left('We''ve taken your offer "' || o.title || '" off your listings', 200),
    'It broke our rules: ' || rtrim(v_why, '.!? ') || '. Put it right on your Special and finance offers page and save it, and it goes back on. Contact us if you''d like to talk about it.',
    '/dealer/special-offers', 'listing-offer-off:' || o.id || ':' || extract(epoch from o.off_at)::bigint);
  perform store_activity_add(o.store_id, null, 'listing_offer_off', jsonb_build_object('tyrebiter', true, 'kind', o.kind, 'name', o.name));
  return jsonb_build_object('ok', true);
end $$;

-- a store's lenders and offers for Admin → Stores (the API's, behind the staff door): the lenders waiting first, with how
-- each was checked, and those that ended in the last 90 days; the offers with how many times each has been saved. Null for
-- a store that's never had either.
create or replace function public.store_offers_staff(p_store bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('on', listing_offers_on(s.id),
      'lenders', coalesce((select jsonb_agg(store_lender_doc(n) || jsonb_build_object('note', n.note, 'due', case when n.status = 'approved' then n.checked_at + interval '1 year' end)
                    order by case n.status when 'asked' then 0 when 'approved' then 1 else 2 end, n.id) from store_lenders n where n.store_id = s.id
                    and (n.status in ('asked', 'approved') or (n.status in ('declined', 'removed') and n.ended_at > now() - interval '90 days'))), '[]'::jsonb),
      'offers', coalesce((select jsonb_agg(listing_offer_doc(o, store_day(s.state)) || jsonb_build_object('lender_name', (select n.name from store_lenders n where n.id = o.lender_id),
                    'versions', (select count(*) from listing_offer_versions v where v.offer_id = o.id)) order by o.kind desc, o.id)
                    from listing_offers o where o.store_id = s.id and o.deleted_at is null), '[]'::jsonb))
    from stores s where s.id = p_store and (exists (select 1 from store_lenders n where n.store_id = s.id) or exists (select 1 from listing_offers o where o.store_id = s.id and o.deleted_at is null))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The clock: a reminder three days before an offer's last day, and tidying up
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_offers_remind(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0;
begin
  for r in select o.id, o.kind, o.name, o.last_day, s.owner_id
             from listing_offers o join stores s on s.id = o.store_id
            where o.deleted_at is null and o.warned_for is distinct from o.last_day and listing_offers_on(s.id)
              and (p_now at time zone state_tz(s.state))::date between o.last_day - (listing_offer_limits()->>'warn')::int and o.last_day
              and extract(hour from p_now at time zone state_tz(s.state)) >= 9 and listing_offer_state(o, (p_now at time zone state_tz(s.state))::date) = 'on'
            order by o.id limit 200 for update of o skip locked
  loop
    update listing_offers set warned_for = r.last_day where id = r.id;
    perform queue_notice(r.owner_id, 'seller', left('Your ' || r.kind || ' offer "' || r.name || '" ends on ' || to_char(r.last_day, 'FMDay FMDD FMMonth'), 200),
      'It comes off your listings after that day. ' || case when r.kind = 'finance' then 'Check its rate, comparison rate and fees with your lender. ' else '' end
        || 'If it''s still right, choose a new last day to keep it going. If it isn''t, change it or take it away.',
      '/dealer/special-offers', 'listing-offer-ends:' || r.id || ':' || r.last_day);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- An offer taken away, each earlier version, and a lender that's off the list go after 2 years. The answer's `pictures`
-- are those nothing has any more, for the API to take out of storage.
create or replace function public.listing_offers_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_since timestamptz := now() - make_interval(days => (listing_offer_limits()->>'versionsDays')::int); v_had text[]; v_offers int; v_lenders int;
begin
  select array_agg(distinct x.p) into v_had from (
    select o.picture p from listing_offers o where o.deleted_at < v_since
    union select v.doc->>'picture' from listing_offer_versions v where v.saved_at < v_since) x where x.p is not null;
  delete from listing_offers where deleted_at < v_since;
  get diagnostics v_offers = row_count;
  -- the one it is now stays, however old
  delete from listing_offer_versions v where v.saved_at < v_since and exists (select 1 from listing_offer_versions w where w.offer_id = v.offer_id and w.id > v.id);
  delete from store_lenders n where n.status in ('declined', 'cancelled', 'removed') and n.ended_at < v_since and not exists (select 1 from listing_offers o where o.lender_id = n.id);
  get diagnostics v_lenders = row_count;
  return jsonb_build_object('offers', v_offers, 'lenders', v_lenders, 'pictures', coalesce((select jsonb_agg(p) from unnest(v_had) p
    where not exists (select 1 from listing_offers o where o.picture = p) and not exists (select 1 from listing_offer_versions v where v.doc->>'picture' = p)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. A finance enquiry: an email of its own kind, for the business's inbox to tell apart, with the offer the buyer saw
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lot_enquiries drop constraint if exists lot_enquiries_kind;
alter table public.lot_enquiries drop constraint if exists lot_enquiries_kind_check;
alter table public.lot_enquiries add constraint lot_enquiries_kind check (kind in ('general', 'viewing', 'trade_in', 'finance'));
alter table public.dealer_leads drop constraint if exists dealer_leads_kind;
alter table public.dealer_leads drop constraint if exists dealer_leads_kind_check;
alter table public.dealer_leads add constraint dealer_leads_kind check (kind in ('general', 'viewing', 'trade_in', 'finance', 'chat'));
alter table public.dealer_leads add column if not exists offer text check (offer is null or char_length(offer) <= 200);

-- the offer in a line, for the business alone: "Low-rate finance (7.99% p.a. over 5 years, Saltbush Motor Finance)"
create or replace function public.listing_offer_line(p_offer bigint) returns text
language sql stable security definer set search_path = public as $$
  select left(o.title || ' (' || trim_scale(o.rate) || '% p.a. over ' || case o.term when 12 then '1 year' else (o.term / 12) || ' years' end || ', ' || n.name || ')', 200)
    from listing_offers o join store_lenders n on n.id = o.lender_id where o.id = p_offer
$$;
drop function if exists public.enquiry_mail(text, text, text, text, text, text, bigint, text, text, jsonb);

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The functions written out again, with only what offers and finance enquiries change
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.enquiry_mail(p_kind text, p_first text, p_handle text, p_email text, p_phone text, p_title text, p_lot bigint,
  p_message text, p_when text, p_trade jsonb, p_offer text default null) returns text
language sql immutable set search_path = public as $$
  select coalesce(nullif(trim(p_first), ''), 'A member') || case when coalesce(p_handle, '') <> '' then ' (' || p_handle || ')' else '' end
    || case p_kind
         when 'viewing' then ' would like to see your ' || p_title || ' (listing ' || p_lot || ') on ' || p_when || '. It isn''t booked until you reply to confirm the time, or suggest another.'
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         when 'trade_in' then ' would like to trade in something for your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || enquiry_trade_lines(p_trade)
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         when 'finance' then ' would like to know more about finance on your ' || p_title || ' (listing ' || p_lot || ').'
           || case when coalesce(p_offer, '') <> '' then ' The offer it showed: ' || p_offer || '.' else '' end
           || case when coalesce(p_message, '') <> '' then E'\n\n' || p_message else '' end
         else ' sent you a message about your ' || p_title || ' (listing ' || p_lot || '):' || E'\n\n' || p_message end
    || case when coalesce(p_phone, '') <> '' then E'\n\n' || 'Their mobile: ' || p_phone else '' end
    || E'\n\n' || 'Reply to this email to answer: it goes straight to ' || p_email || ', and Tyrebiter doesn''t see it. '
    || 'Meet somewhere safe to show it, and hand it over only once the money is in your account.'
$$;

create or replace function public.enquiry_title(p_kind text, p_title text) returns text
language sql immutable as $$
  select case p_kind when 'viewing' then 'Viewing request: ' when 'trade_in' then 'Trade-in enquiry: ' when 'finance' then 'Finance enquiry: ' else 'Message about your ' end || p_title
$$;

create or replace function public.send_enquiry(p_lot bigint, p_message text, p_kind text default 'general', p_viewing jsonb default null,
  p_trade jsonb default null, p_phone boolean default false, p_copy boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; p record; v_handle text; v_id bigint; s stores%rowtype; sp store_private%rowtype;
  v_kind text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'general');
  v_msg text := btrim(regexp_replace(replace(coalesce(p_message, ''), E'\r', ''), E'\n{3,}', E'\n\n', 'g'));
  v_state text; v_at timestamptz; v_when text; v_trade jsonb; v_phone text; v_lead bigint; v_reply_to text; v_vars jsonb; v_n int;
  v_watched boolean := false; v_replied boolean := false; v_live boolean := false; v_offer text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select coalesce(nullif(pr.email, ''), u.email) email, pr.first_name, pr.suspended, pr.mobile, pr.mobile_verified, pr.notify into p
    from profiles pr left join auth.users u on u.id = pr.id where pr.id = v_uid;
  if not found or p.suspended then raise exception 'account_suspended'; end if;
  select * into l from lots where id = p_lot;
  if not found or l.status <> 'live' or l.method is distinct from 'classified' then
    raise exception 'enquiry_closed:it isn''t listed with an asking price now, so it can''t be emailed about';
  end if;
  if l.seller_id = v_uid then raise exception 'enquiry_own:it''s your own listing'; end if;
  if v_kind not in ('general', 'viewing', 'trade_in', 'finance') then raise exception 'enquiry_kind:choose what your email is about'; end if;
  -- the seller's store: its inbox, whether it's on show or not; its forms and its automatic reply only while it is
  select st.* into s from stores st where st.owner_id = l.seller_id;
  v_live := s.id is not null and store_live(s);
  v_state := coalesce(s.state, l.state);
  if v_kind = 'viewing' then
    if not v_live or not s.viewings or s.hours is null then
      raise exception 'enquiry_form:the seller doesn''t take viewing requests here. Email them instead';
    end if;
    v_at := store_viewing_at(s.hours, v_state, p_viewing->>'day', p_viewing->>'time');
    if v_at is null then raise exception 'enquiry_time:that time isn''t one they offer now. Choose another'; end if;
    v_when := enquiry_when(v_at, v_state);
  elsif v_kind = 'trade_in' then
    if not v_live or not s.trade_ins then raise exception 'enquiry_form:the seller doesn''t take trade-ins here. Email them instead'; end if;
    v_trade := enquiry_trade_clean(p_trade);
  -- finance (migration 163): only while its listing shows a finance offer, which goes with it
  elsif v_kind = 'finance' then
    v_offer := listing_offer_line(listing_offer_for(l.id, 'finance'));
    if v_offer is null then raise exception 'enquiry_form:the seller doesn''t have a finance offer on this now. Email them instead'; end if;
  elsif char_length(v_msg) < 10 then raise exception 'enquiry_short:write a little more (at least 10 characters)';
  end if;
  if char_length(v_msg) > 2000 then raise exception 'enquiry_long:a message is up to 2,000 characters'; end if;
  if coalesce(p.email, '') = '' then raise exception 'enquiry_email:add your email address to your account first'; end if;
  if coalesce(p_phone, false) then
    if coalesce(p.mobile, '') = '' or not coalesce(p.mobile_verified, false) then
      raise exception 'enquiry_phone:check your mobile number on your account first, or send it without your number';
    end if;
    v_phone := regexp_replace(p.mobile, '^(04[0-9]{2})([0-9]{3})([0-9]{3})$', '\1 \2 \3');
  end if;
  if (select count(*) from lot_enquiries where lot_id = p_lot and buyer_id = v_uid and created_at > now() - interval '1 day') >= 3
     or not hit_rate_limit('enquiry:' || v_uid, 10, 3600) or not hit_rate_limit('enquiry-day:' || v_uid, 30, 86400) then
    raise exception 'enquiry_limit:that''s a lot of messages for now. Wait for the seller''s reply, or try again tomorrow';
  end if;
  insert into lot_enquiries (lot_id, buyer_id, kind) values (p_lot, v_uid, v_kind) returning id into v_id;
  select name into v_handle from member_names where user_id = v_uid;
  perform queue_notice(l.seller_id, 'seller', enquiry_title(v_kind, l.title),
    enquiry_mail(v_kind, p.first_name, v_handle, p.email, v_phone, l.title, l.id, v_msg, v_when, v_trade, v_offer),
    '/lot/' || l.id, 'enquiry:' || v_id, jsonb_build_object('reply_to', p.email));
  -- a business's inbox keeps it as the email has it (migration 78), with what it's about
  if s.id is not null then
    insert into dealer_leads (store_id, seller_id, lot_id, enquiry_id, buyer_id, first_name, handle, email, message, title, stock_ref,
                              kind, viewing_at, viewing_state, trade_in, phone, offer)
    values (s.id, l.seller_id, l.id, v_id, v_uid, left(nullif(btrim(coalesce(p.first_name, '')), ''), 100), left(v_handle, 40), left(p.email, 254),
            v_msg, left(l.title, 200), l.stock_ref, v_kind, v_at, case when v_at is not null then v_state end, v_trade, v_phone, v_offer)
    returning id into v_lead;
    -- its automatic reply, while its store is on show: by email only, at most one a day to each buyer, unless they've turned these off
    select * into sp from store_private where store_id = s.id;
    if v_live and coalesce(sp.reply_on, false) and coalesce(sp.reply_subject, '') <> '' and coalesce(sp.reply_open, '') <> ''
       and coalesce((p.notify->'dealer_reply'->>'email')::boolean, true) then
      select coalesce(nullif(sp.reply_email, ''), nullif(pr.email, ''), u.email) into v_reply_to
        from profiles pr left join auth.users u on u.id = pr.id where pr.id = l.seller_id;
      v_vars := jsonb_build_object('first_name', coalesce(nullif(btrim(coalesce(p.first_name, '')), ''), 'there'), 'listing', l.title,
        'year', coalesce(l.year::text, ''), 'make', coalesce(l.make, ''), 'model', coalesce(l.model, ''), 'dealer', s.name);
      insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority, meta)
      values (v_uid, 'email', p.email, 'dealer_reply', left(dealer_reply_fill(sp.reply_subject, v_vars), 200),
        dealer_reply_body(dealer_reply_fill(case when not store_open_now(s.hours, v_state) and coalesce(sp.reply_closed, '') <> '' then sp.reply_closed
                                                 else sp.reply_open end, v_vars),
                          sp.reply_name, s.name, s.phone, s.suburb, s.state, s.website, l.title, store_sender_line(l.seller_id, s.name)),
        '/lot/' || l.id,
        'dealer-reply:' || s.id || ':' || v_uid || ':' || to_char(now() at time zone 'Australia/Brisbane', 'YYYY-MM-DD') || ':email', 5,
        jsonb_strip_nulls(jsonb_build_object('reply_to', v_reply_to, 'from_name', s.name)))
      on conflict (dedupe_key) do nothing;
      get diagnostics v_n = row_count;
      if v_n > 0 then
        update dealer_leads set replied_at = now() where id = v_lead;
        v_replied := true;
      end if;
    end if;
  end if;
  -- a copy to the member, when they asked for one (only by email: it's theirs)
  if coalesce(p_copy, false) then
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    values (v_uid, 'email', p.email, 'account', 'Your email about the ' || l.title,
      'A copy of what you sent ' || coalesce(case when v_live then s.name end, 'the seller') || ' about the ' || l.title || ' (listing ' || l.id || '):' || E'\n\n'
        || case v_kind when 'viewing' then 'You asked to see it on ' || v_when || '. It isn''t booked until they reply to confirm.' || E'\n\n'
                       when 'trade_in' then 'You asked about trading in:' || E'\n' || enquiry_trade_lines(v_trade) || E'\n\n'
                       when 'finance' then 'You asked about finance on it.' || E'\n\n' else '' end
        || case when v_msg <> '' then v_msg || E'\n\n' else '' end
        || case when v_phone is not null then 'Your mobile went with it: ' || v_phone || E'\n\n' else '' end
        || 'They reply to your email. Tyrebiter doesn''t see their reply.',
      '/lot/' || l.id, 'enquiry-copy:' || v_id || ':email', 1);
  end if;
  -- on the member's watchlist, as the reference site does
  insert into watchlist (user_id, lot_id) values (v_uid, l.id) on conflict do nothing;
  get diagnostics v_n = row_count;
  v_watched := v_n > 0;
  return jsonb_build_object('ok', true, 'watched', v_watched, 'replied', v_replied);
end $$;

create or replace function public.dealer_lead_line(d public.dealer_leads) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', d.id, 'lot', d.lot_id, 'title', d.title, 'stock_ref', d.stock_ref, 'first_name', d.first_name, 'handle', d.handle,
    'email', d.email, 'preview', left(btrim(regexp_replace(d.message, '\s+', ' ', 'g')), 160), 'status', d.status, 'read', d.read_at is not null,
    'noted', d.note is not null, 'deleted', d.deleted_at is not null, 'at', d.created_at,
    'kind', d.kind, 'viewing_at', d.viewing_at, 'viewing_state', d.viewing_state, 'trade_in', d.trade_in, 'offer', d.offer, 'chat', d.chat_id)
$$;

create or replace function public.dealer_inbox_core(p_status text default null, p_kind text default null, p_q text default null, p_before bigint default null,
  p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint; v_lim int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_q text := lower(left(nullif(btrim(coalesce(p_q, '')), ''), 100)); v_rows jsonb; v_n int;
begin
  if p_status is not null and p_status not in ('new', 'contacted', 'sold', 'lost') then raise exception 'lead_status'; end if;
  if p_kind is not null and p_kind not in ('general', 'viewing', 'trade_in', 'finance', 'chat') then raise exception 'inbox_kind'; end if;
  select id into v_store from stores where owner_id = v_uid;
  select coalesce(jsonb_agg(dealer_lead_line(f.d) order by (f.d).id desc), '[]'::jsonb), count(*) into v_rows, v_n
    from (select d from dealer_leads d
           where d.store_id = v_store and (p_status is null or d.status = p_status) and (p_kind is null or d.kind = p_kind)
             and (p_before is null or d.id < p_before)
             and (v_q is null or (v_q ~ '^[0-9]{1,15}$' and d.lot_id = v_q::bigint)
                  or position(v_q in lower(concat_ws(' ', d.first_name, d.handle, d.email, d.title, d.stock_ref, d.message,
                                                     d.trade_in->>'make', d.trade_in->>'model', d.trade_in->>'rego'))) > 0)
           order by d.id desc limit v_lim + 1) f;
  if v_n > v_lim then v_rows := v_rows - v_lim; end if;
  return jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'new', count(*) filter (where status = 'new'),
                 'contacted', count(*) filter (where status = 'contacted'), 'sold', count(*) filter (where status = 'sold'),
                 'lost', count(*) filter (where status = 'lost'))
                 from dealer_leads where store_id = v_store and (p_kind is null or kind = p_kind)),
    'kinds', (select jsonb_build_object('general', count(*) filter (where kind = 'general'), 'viewing', count(*) filter (where kind = 'viewing'),
                 'trade_in', count(*) filter (where kind = 'trade_in'), 'finance', count(*) filter (where kind = 'finance'), 'chat', count(*) filter (where kind = 'chat'))
                 from dealer_leads where store_id = v_store),
    'questions', (select count(*) from lot_questions q join lots l on l.id = q.lot_id where l.seller_id = v_uid and q.status = 'open'),
    'leads', v_rows, 'more', v_n > v_lim);
end $$;

create or replace function public.dealer_leads_csv_core() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := dealer_owner(); v_store bigint;
begin
  select id into v_store from stores where owner_id = v_uid;
  return jsonb_build_object(
    'name', 'tyrebiter-leads-' || to_char((now() at time zone 'Australia/Brisbane')::date, 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('Received', 'About', 'Listing', 'Stock number', 'Title', 'Name', 'Member name', 'Email', 'Mobile', 'Message',
                              'Viewing asked for', 'Trade-in', 'Finance offer', 'Status', 'Note'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        to_char(d.created_at at time zone 'Australia/Brisbane', 'YYYY-MM-DD HH24:MI'),
        case d.kind when 'viewing' then 'Viewing' when 'trade_in' then 'Trade-in' when 'finance' then 'Finance' when 'chat' then 'Live chat' else 'Email' end,
        coalesce(d.lot_id::text, ''), coalesce(d.stock_ref, ''), d.title,
        case when d.deleted_at is not null then 'Deleted member' else coalesce(d.first_name, '') end, coalesce(d.handle, ''), coalesce(d.email, ''),
        coalesce(d.phone, ''), d.message,
        case when d.viewing_at is not null then to_char(d.viewing_at at time zone state_tz(d.viewing_state), 'YYYY-MM-DD HH24:MI') || ' '
          || state_zone_name(d.viewing_state) || ' time' else '' end,
        case when d.trade_in is not null then replace(enquiry_trade_lines(d.trade_in), E'\n', ', ') else '' end,
        coalesce(d.offer, ''),
        case d.status when 'new' then 'New' when 'contacted' then 'Contacted' when 'sold' then 'Sold' else 'No sale' end, coalesce(d.note, ''))
        order by d.id desc) from dealer_leads d where d.store_id = v_store), '[]'::jsonb));
end $$;

create or replace function public.partner_leads(p_owner uuid, p_after bigint, p_limit int) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('leads', coalesce(jsonb_agg(x.doc order by x.id), '[]'::jsonb), 'next', coalesce(max(x.id), greatest(coalesce(p_after, 0), 0)))
    from (select d.id, jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'received_at', d.created_at, 'status', d.status, 'note', d.note,
        'listing', jsonb_build_object('listing_id', d.lot_id, 'stock_number', d.stock_ref, 'title', d.title),
        'buyer', case when d.deleted_at is null then jsonb_build_object('first_name', d.first_name, 'member_name', d.handle, 'email', d.email,
                   'mobile', d.phone) end,
        'message', case when d.deleted_at is null then d.message else '' end,
        'viewing', case when d.viewing_at is not null and d.deleted_at is null then jsonb_build_object('at', d.viewing_at, 'state', d.viewing_state,
                   'local', to_char(d.viewing_at at time zone state_tz(d.viewing_state), 'YYYY-MM-DD"T"HH24:MI'),
                   'zone', state_zone_name(d.viewing_state)) end,
        'trade_in', case when d.deleted_at is null then d.trade_in end, 'finance_offer', d.offer,
        'replied_at', d.replied_at, 'contacted_at', d.contacted_at, 'deleted', d.deleted_at is not null) doc
       from dealer_leads d join stores s on s.id = d.store_id
      where s.owner_id = p_owner and d.seller_id = p_owner and d.id > greatest(coalesce(p_after, 0), 0)
      order by d.id limit least(greatest(coalesce(p_limit, 100), 1), 100)) x
$$;

create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "background": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "courier": 1, "store": 2, "licence": 2, "make": 2, "lender": 2, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1, "apiapp": 2}'::jsonb
$$;

create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "background": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"], "courier": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "lender": ["sales", "safety"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"], "apiapp": ["tech"]}'::jsonb
$$;

create or replace function public.queue_items()
returns table (kind text, item text, came timestamptz, ready timestamptz, due timestamptz, who uuid, facts jsonb)
language sql stable security definer set search_path = public as $$
  with d as (select queue_days() j)
  -- listing reports (the community watch): our own target, the next business day, or before the listing closes if sooner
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
  -- background checks (migration 157): recorded as stolen, or its plate or VIN is for something else; the same target as a
  -- listing report, and before it closes. One that sold in the last month stays until our team has dealt with it.
  select 'background', c.id::text, c.records_at, null,
         case when l.status = 'live' and l.ends_at > c.records_at
              then least(business_days_from(c.records_at, (d.j->>'background')::int), l.ends_at)
              else business_days_from(c.records_at, (d.j->>'background')::int) end,
         l.seller_id,
         jsonb_build_object('lot', l.id, 'title', l.title, 'stolen', coalesce(c.stolen, false), 'matched', c.matched, 'is', c.found_is,
                            'plate', c.plate, 'vin', c.vin, 'sold', l.status = 'sold', 'ends_at', l.ends_at)
    from d, background_checks c join lots l on l.id = c.lot_id
   where c.dealt_at is null and (c.stolen or c.matched = false) and c.records_at is not null and (c.stolen or c.found_is is not null)
     and (l.status in ('live', 'scheduled') or (l.status = 'sold' and c.records_at > now() - interval '30 days'))
     and c.key = background_key(background_identity(l)) and (background_result(l.id)->>'id')::bigint = c.id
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
  -- a chat reported by its buyer or by the business's team (migration 137): the next business day; the member it's about
  -- is the other side (a buyer reported by the team, else the business's owner), with what each said
  select 'chat', x.chat_id::text, x.came, null, business_days_from(x.came, (d.j->>'chat')::int),
         case when x.by_team then ch.buyer_id else ch.seller_id end,
         jsonb_build_object('chat', ch.id, 'store', s.name, 'slug', s.slug, 'title', ch.title, 'lot', ch.lot_id, 'reports', x.n,
           'reasons', x.reasons, 'by', x.roles, 'note', x.note, 'status', ch.status)
    from d cross join (
      select r.chat_id, min(r.created_at) as came, count(*)::int as n, bool_or(r.by_role = 'team') as by_team,
             jsonb_agg(distinct r.reason) as reasons, jsonb_agg(distinct r.by_role) as roles,
             (select left(r2.note, 300) from chat_reports r2 where r2.chat_id = r.chat_id and r2.status = 'open' and r2.note is not null
               order by r2.created_at desc limit 1) as note
        from chat_reports r where r.status = 'open' group by r.chat_id) x
    join chats ch on ch.id = x.chat_id join stores s on s.id = ch.store_id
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
  -- sales that fell through (migration 142, the reference site's way): only once our team is needed. The buyer says it's going
  -- ahead (ready now), or a paid sale they agreed to cancel that the buyer hasn't confirmed (ready after the 3 days)
  select 'sale', p.id::text, p.created_at,
         coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)),
         business_days_from(coalesce(p.answered_at, p.created_at + make_interval(days => (failed_sale_limits()->>'answerDays')::int)), (d.j->>'sale')::int),
         p.reported_by,
         jsonb_build_object('reason', p.reason, 'note', left(p.note, 300), 'ref', i.ref, 'lot', p.lot_id, 'title', l.title,
                            'answer', p.answer, 'answer_note', left(p.answer_note, 300), 'paid', p.paid)
    from d, sale_problems p join invoices i on i.id = p.invoice_id join lots l on l.id = p.lot_id
   where p.status = 'open' and (p.answer = 'going_ahead' or (p.answer is null and p.auto_at is null))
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
  -- authorised makes (migration 111): a make a business asked us to show, checked on the maker's own dealer list within two
  -- business days, and each one shown, checked again a year after it was last checked
  select 'make', m.id::text, case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, null,
         business_days_from(case when m.status = 'asked' then m.asked_at else m.checked_at + interval '1 year' end, (d.j->>'make')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'make', m.make, 'category', m.category,
           'kind', dealer_make_kind(m.category), 'link', m.link, 'again', m.status = 'approved', 'checked_at', m.checked_at)
    from d, store_makes m join stores s on s.id = m.store_id join profiles u on u.id = s.owner_id
   where (m.status = 'asked' or (m.status = 'approved' and m.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
  union all
  -- ad campaigns (migration 119): one with no banner running two days before it starts, due by its start; one bought by
  -- the thousand views that's fallen behind, whose advertiser we talk to the next business day, before it ends (as Trade
  -- Me does); and one that finished short of its views in the last month, whose report told them we'd be in touch
  select 'campaign', c.id::text, w.came, null,
         case w.why when 'banners' then ad_campaign_from(c.starts_on)
                    when 'behind' then least(business_days_from(w.came, (d.j->>'campaign')::int), ad_campaign_from(c.ends_on))
                    else business_days_from(w.came, (d.j->>'campaign')::int) end,
         null::uuid,
         jsonb_build_object('why', w.why, 'ref', ad_campaign_ref(c.id), 'name', c.name, 'advertiser', c.advertiser, 'spot', c.spot,
           'buy', c.buy, 'starts_on', c.starts_on, 'ends_on', c.ends_on, 'started', c.starts_on <= n.today, 'views', c.views, 'shown', n.shown,
           'expected', case when w.why = 'behind' then n.expected end)
    from d cross join ad_campaigns c
    cross join lateral (
      select coalesce((select sum(s.views) from ad_stats s join ad_banners b on b.id = s.banner_id where b.campaign_id = c.id), 0)::bigint as shown,
             exists (select 1 from ad_banners b where b.campaign_id = c.id and b.active) as banner,
             (now() at time zone 'Australia/Brisbane')::date as today,
             case when c.views is null then null
                  else floor(c.views * least(1, greatest(0, extract(epoch from now() - ad_campaign_from(c.starts_on))
                         / extract(epoch from ad_campaign_from(c.ends_on + 1) - ad_campaign_from(c.starts_on)))))::bigint end as expected) n
    cross join lateral (
      select y.why, case y.why when 'banners' then greatest(c.created_at, ad_campaign_from(c.starts_on) - interval '2 days')
                               when 'behind' then c.behind_since
                               else ad_campaign_from(c.ends_on + 1) end as came
        from (select case when c.status = 'booked' and not n.banner and c.ends_on >= n.today and c.starts_on <= n.today + 2 then 'banners'
                          when c.status = 'booked' and n.banner and c.behind_since is not null and c.behind_noted_at is null
                               and c.ends_on >= n.today then 'behind'
                          when c.status = 'booked' and c.buy = 'views' and c.ends_on < n.today and c.ends_on >= n.today - 30
                               and n.shown < c.views and c.short_noted_at is null then 'short' end as why) y) w
   where w.why is not null and c.status = 'booked'
  union all
  -- an ad someone reported (migration 121), in the apps or on the website: our team looks the next business day (Apple's
  -- App Review Guideline 2.5.18 asks that people can report one). The reports about one ad are one item: how many, each
  -- reason with how many said it, and the latest note
  select 'adcomplaint', x.banner_id::text, x.came, null, business_days_from(x.came, (d.j->>'adcomplaint')::int), null::uuid,
         jsonb_build_object('banner', x.banner_id, 'name', p.name, 'advertiser', p.advertiser, 'alt', b.alt, 'kind', b.kind,
           'spots', to_jsonb(b.spots), 'active', b.active, 'reports', x.n, 'reasons', x.reasons, 'note', x.note)
    from d cross join (
      select r.banner_id, min(r.came) as came, sum(r.n)::int as n, jsonb_object_agg(r.reason, r.n) as reasons,
             (select left(c.note, 300) from ad_complaints c
               where c.banner_id = r.banner_id and c.status = 'open' and c.note is not null order by c.created_at desc limit 1) as note
        from (select c.banner_id, c.reason, min(c.created_at) as came, count(*)::int as n
                from ad_complaints c where c.status = 'open' group by c.banner_id, c.reason) r
       group by r.banner_id) x
    join ad_banners b on b.id = x.banner_id
    left join ad_banner_private p on p.banner_id = b.id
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
  union all
  -- an API application waiting for our team (migration 140): checked within two business days, by tech
  select 'apiapp', a.id::text, a.asked_at, null, business_days_from(a.asked_at, (d.j->>'apiapp')::int), a.owner_id,
         jsonb_build_object('name', a.name, 'website', a.website, 'access', case when 'write' = any(a.scopes) then 'write' else 'read' end,
           'changed', a.approved_at is not null, 'members', (select count(*) from api_grants g where g.app_id = a.id))
    from d, api_apps a join profiles o on o.id = a.owner_id
   where a.status = 'waiting' and a.deleted_at is null and o.deleted_at is null and not coalesce(o.suspended, false)
  union all
  -- a courier booking that needs a hand (migration 162): the courier's trouble with it, a charge to look at, or what its member told us
  select 'courier', k.id::text, k.trouble_at, null, business_days_from(k.trouble_at, (d.j->>'courier')::int), k.user_id,
         jsonb_build_object('ref', courier_ref(k.id), 'what', k.trouble, 'note', k.trouble_note, 'carrier', k.carrier, 'route', k.route)
    from d, courier_bookings k
   where k.trouble is not null and k.dealt_at is null
  union all
  -- a business's lender to check before its finance offers show, or to check again a year on (migration 163)
  select 'lender', n.id::text, case when n.status = 'asked' then n.asked_at else n.checked_at + interval '1 year' end, null,
         business_days_from(case when n.status = 'asked' then n.asked_at else n.checked_at + interval '1 year' end, (d.j->>'lender')::int), s.owner_id,
         jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'lender', n.name, 'licence', n.licence, 'how', n.how, 'again', n.status = 'approved', 'checked_at', n.checked_at)
    from d, store_lenders n join stores s on s.id = n.store_id join profiles u on u.id = s.owner_id
   where (n.status = 'asked' or (n.status = 'approved' and n.checked_at <= now() - interval '1 year'))
     and s.status <> 'suspended' and u.deleted_at is null
$$;

create or replace function public.public_function_allowlist() returns text[]
language sql immutable set search_path = public as $$
  select array['auction_calendar', 'bid_history', 'deposit_for', 'is_admin', 'lot_facets', 'lot_videos_public', 'lot_watchers', 'pay_mode',
    'price_estimate', 'sale_stats', 'search_lots', 'member_profile', 'lot_seller_card', 'store_page', 'status_page', 'ad_served', 'lot_background', 'lot_ratings', 'lot_report',
    'lot_listing_offers_shown']
$$;

-- what a team did with them, for its activity list
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in (
  'invite', 'invite_again', 'invite_cancel', 'join', 'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks', 'location_ask', 'location_cancel', 'location_answer',
  'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision', 'inside', 'inside_again', 'inside_remove', 'chat_settings', 'chat_block', 'chat_unblock', 'shop_connect',
  'shop_disconnect', 'shop_settings', 'spot', 'spot_remove', 'spin_blur', 'spin_blur_off', 'spin_blur_setting',
  'listing_offer', 'listing_offer_remove', 'listing_offer_off', 'lender_ask', 'lender_off', 'lender_decision'));
-- a lender can be taken in the queue like anything else ("I'm on it")
alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'background', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'courier', 'store', 'licence', 'make', 'lender', 'campaign', 'adcomplaint', 'invoicing', 'cashout', 'apiapp'));

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['store_day(text)', 'listing_offer_state(listing_offers, date)', 'listing_offer_fits(listing_offers, int, numeric)', 'listing_offers_on(bigint)', 'listing_offer_for(bigint, text)',
      'lot_listing_offers_shown(bigint)', 'lot_listing_offers_relist()', 'listing_offer_doc(listing_offers, date)', 'store_lender_doc(store_lenders)', 'dealer_listing_offers()',
      'listing_offer_save(jsonb)', 'listing_offer_remove(bigint)', 'listing_offer_pick(jsonb)', 'store_lender_ask(jsonb)', 'store_lender_off(bigint)',
      'admin_store_lender(bigint, text, text)', 'admin_listing_offer_off(bigint, text)', 'store_offers_staff(bigint)', 'listing_offers_remind(timestamptz)', 'listing_offers_prune()',
      'listing_offer_line(bigint)', 'enquiry_mail(text, text, text, text, text, text, bigint, text, text, jsonb, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- a business's own (its owner and managers) and our team's, each checked inside
  foreach f in array array['dealer_listing_offers()', 'listing_offer_save(jsonb)', 'listing_offer_remove(bigint)', 'listing_offer_pick(jsonb)', 'store_lender_ask(jsonb)', 'store_lender_off(bigint)',
      'admin_store_lender(bigint, text, text)', 'admin_listing_offer_off(bigint, text)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
-- what a listing's buyers are shown
grant execute on function public.lot_listing_offers_shown(bigint) to anon, authenticated;
