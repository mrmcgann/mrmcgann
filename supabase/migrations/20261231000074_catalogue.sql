-- The money engine, part 4: the catalogue (stage 1 of the ecosystem plan, docs/ecosystem-plan.md).
--
-- Every price Tyrebiter charges, kept as a product with its prices over time, so a price changes without rebuilding
-- the marketplace and only with the notice the Terms promise ("We tell members at least 14 days before a change takes
-- effect"; "at least 14 days' notice of a change that's not in your favour ... you can close your account before it
-- starts"):
--  - catalogue_products: what we sell (listing packages by price band, their extras, parts promotions and the parts
--    success fee, the top-up and cash-out fees, a store's month and setup), where the marketplace reads its price today
--    (a path in the settings, so nothing that charges changes), and which of our fee accounts it earns into.
--  - catalogue_prices: each product's prices with the day each starts, from the prices at launch (seeded from the
--    settings as they are). A change planned by staff starts on its day: the clock writes it into the settings just
--    after midnight, Brisbane time. One change waits at a time for each price.
--  - A rise is emailed to every member when it's planned, and can't start until 14 full days after (the day after
--    next fortnight's same day). A cut can start the next day, and nobody is emailed. Cancelling a rise members were
--    told about tells them it won't go ahead. A store's price is charged by Stripe each month, so it changes with
--    billing (the next part of the money engine), not here.
--  - The clock keeps a check that the settings hold the catalogue's prices (health_marks 'catalogue'), so a price
--    changed any other way shows on Site health; staff put the catalogue's prices back from Admin → Prices.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What we sell
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.catalogue_products (
  code text primary key check (code ~ '^[a-z]+\.[a-z]+$'),
  name text not null,                                  -- for staff: "Premium auction listing"
  phrase text not null,                                -- in members' sentences: "a Premium auction listing"
  settings_key text not null,                          -- where the marketplace reads its price today
  amount_path text[],                                  -- a price in dollars, GST included ('#' is the band)
  rate_path text[],                                    -- or a share of a price
  limit_path text[],                                   -- with its least or most, in dollars
  limit_kind text check (limit_kind in ('min', 'cap')),
  banded boolean not null default false,               -- priced by what the listing is worth (bands 0, 1, 2)
  account text not null references public.ledger_accounts(code),
  notice_days int not null default 14 check (notice_days between 1 and 90),
  plannable boolean not null default true,             -- a store's price changes with billing
  link text not null default '/sell',                  -- where members see it
  sort int not null default 0,
  check ((amount_path is null) <> (rate_path is null)),
  check ((rate_path is null) = (limit_path is null) and (limit_path is null) = (limit_kind is null))
);
alter table public.catalogue_products enable row level security;
revoke all on public.catalogue_products from anon, authenticated;

insert into public.catalogue_products (code, name, phrase, settings_key, amount_path, rate_path, limit_path, limit_kind, banded, account, notice_days, plannable, link, sort) values
  ('auction.basic', 'Basic auction listing', 'a Basic auction listing', 'selling', '{packages,basic,#}', null, null, null, true, '4110', 14, true, '/sell', 10),
  ('auction.standard', 'Standard auction listing', 'a Standard auction listing', 'selling', '{packages,standard,#}', null, null, null, true, '4110', 14, true, '/sell', 20),
  ('auction.premium', 'Premium auction listing', 'a Premium auction listing', 'selling', '{packages,premium,#}', null, null, null, true, '4110', 14, true, '/sell', 30),
  ('asking.basic', 'Basic asking-price listing', 'a Basic asking-price listing', 'selling', '{classified_packages,basic,#}', null, null, null, true, '4110', 14, true, '/sell', 40),
  ('asking.standard', 'Standard asking-price listing', 'a Standard asking-price listing', 'selling', '{classified_packages,standard,#}', null, null, null, true, '4110', 14, true, '/sell', 50),
  ('asking.premium', 'Premium asking-price listing', 'a Premium asking-price listing', 'selling', '{classified_packages,premium,#}', null, null, null, true, '4110', 14, true, '/sell', 60),
  ('extra.subtitle', 'Subtitle', 'a Subtitle', 'selling', '{extras,subtitle}', null, null, null, false, '4110', 14, true, '/sell', 70),
  ('extra.highlight', 'Highlight', 'a Highlight', 'selling', '{extras,highlight}', null, null, null, false, '4110', 14, true, '/sell', 80),
  ('extra.feature', 'Home page spot', 'a Home page spot', 'selling', '{extras,feature}', null, null, null, false, '4110', 14, true, '/sell', 90),
  ('parts.basic', 'Basic listing, parts and accessories', 'a Basic listing for parts and accessories', 'selling', '{parts,packages,basic}', null, null, null, false, '4110', 14, true, '/sell', 100),
  ('parts.standard', 'Standard listing, parts and accessories', 'a Standard listing for parts and accessories', 'selling', '{parts,packages,standard}', null, null, null, false, '4110', 14, true, '/sell', 110),
  ('parts.premium', 'Premium listing, parts and accessories', 'a Premium listing for parts and accessories', 'selling', '{parts,packages,premium}', null, null, null, false, '4110', 14, true, '/sell', 120),
  ('parts.subtitle', 'Subtitle, parts and accessories', 'a Subtitle for parts and accessories', 'selling', '{parts,extras,subtitle}', null, null, null, false, '4110', 14, true, '/sell', 130),
  ('parts.highlight', 'Highlight, parts and accessories', 'a Highlight for parts and accessories', 'selling', '{parts,extras,highlight}', null, null, null, false, '4110', 14, true, '/sell', 140),
  ('parts.feature', 'Home page spot, parts and accessories', 'a Home page spot for parts and accessories', 'selling', '{parts,extras,feature}', null, null, null, false, '4110', 14, true, '/sell', 150),
  ('parts.success', 'Success fee, parts and accessories', 'the success fee on parts and accessories', 'selling', null, '{parts,success_rate}', '{parts,success_cap}', 'cap', false, '4130', 14, true, '/sell', 160),
  ('topup.fee', 'Top-up fee', 'the top-up fee', 'balance', null, '{topup_fee_rate}', '{topup_fee_min}', 'min', false, '4140', 14, true, '/account/balance', 170),
  ('cashout.fee', 'Cash-out fee', 'the cash-out fee', 'balance', '{withdrawal_fee}', null, null, null, false, '4150', 14, true, '/account/balance', 180),
  ('store.month', 'Store, each month', 'a store each month', 'selling', '{store_price}', null, null, null, false, '4120', 30, false, '/account/store', 190),
  ('store.setup', 'Store setup', 'setting up a store', 'selling', '{store_setup}', null, null, null, false, '4120', 30, false, '/account/store', 200)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Their prices over time
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.catalogue_prices (
  id bigint generated always as identity primary key,
  product text not null references public.catalogue_products(code),
  band int check (band between 0 and 2),
  starts_on date not null,
  amount numeric(10,2) check (amount between 0 and 10000),
  rate numeric(6,4) check (rate between 0 and 0.5),
  lim numeric(10,2) check (lim between 0 and 10000),
  why text not null check (char_length(why) between 3 and 300),
  rise boolean not null default false,                 -- costs members more than the price before it
  planned_by uuid,                                     -- null: the price at launch
  planned_at timestamptz not null default now(),
  told_at timestamptz,                                 -- every member emailed about a rise
  told int not null default 0,
  applied_at timestamptz,                              -- written into the settings
  cancelled_at timestamptz,
  cancelled_by uuid,
  check ((amount is null) <> (rate is null)),
  check ((rate is null) = (lim is null))
);
create unique index if not exists catalogue_prices_one on public.catalogue_prices (product, coalesce(band, -1), starts_on) where cancelled_at is null;
create unique index if not exists catalogue_prices_waiting on public.catalogue_prices (product, coalesce(band, -1)) where applied_at is null and cancelled_at is null;
create index if not exists catalogue_prices_due on public.catalogue_prices (starts_on) where applied_at is null and cancelled_at is null;
alter table public.catalogue_prices enable row level security;
revoke all on public.catalogue_prices from anon, authenticated;
drop trigger if exists zz_audit_admin on public.catalogue_prices;
create trigger zz_audit_admin after insert or update or delete on public.catalogue_prices
  for each row execute function public.audit_admin_write('id');

-- A product's path in the settings, for its band
create or replace function public.catalogue_path(p_path text[], p_band int) returns text[]
language sql immutable set search_path = public as $$
  select array(select case when x = '#' then coalesce(p_band, 0)::text else x end from unnest(p_path) x)
$$;

-- A number the settings hold at a path, or null when it isn't one
create or replace function public.catalogue_number(p_value jsonb, p_path text[]) returns numeric
language sql immutable set search_path = public as $$
  select case when jsonb_typeof(p_value #> p_path) = 'number' then (p_value #>> p_path)::numeric end
$$;

-- The prices at launch: what the settings hold now
insert into public.catalogue_prices (product, band, starts_on, amount, rate, lim, why, applied_at)
select p.code, b.band, date '2026-01-01',
       case when p.amount_path is not null then catalogue_number(s.value, catalogue_path(p.amount_path, b.band)) end,
       case when p.rate_path is not null then catalogue_number(s.value, p.rate_path) end,
       case when p.limit_path is not null then catalogue_number(s.value, p.limit_path) end,
       'The price at launch', now()
  from public.catalogue_products p
  join public.settings s on s.key = p.settings_key
  cross join lateral (select unnest(case when p.banded then array[0, 1, 2] else array[null::int] end) band) b
 where (p.amount_path is not null and catalogue_number(s.value, catalogue_path(p.amount_path, b.band)) between 0 and 10000)
    or (p.rate_path is not null and catalogue_number(s.value, p.rate_path) between 0 and 0.5 and catalogue_number(s.value, p.limit_path) between 0 and 10000)
on conflict do nothing;

-- The price of a product in force on a day (null: none)
create or replace function public.catalogue_price(p_product text, p_band int, p_day date)
returns public.catalogue_prices language sql stable security definer set search_path = public as $$
  select * from catalogue_prices
   where product = p_product and band is not distinct from p_band and starts_on <= p_day and cancelled_at is null
   order by starts_on desc, id desc limit 1
$$;

-- "Under $5,000", "$5,000 to $19,999", "$20,000 and over": a band as members read it (bandLabel() in listingPlans.ts)
create or replace function public.catalogue_band_words(p_band int) returns text
language sql stable security definer set search_path = public as $$
  with b as (select coalesce((select catalogue_number(value, '{package_bands,0}') from settings where key = 'selling'), 5000) lo,
                    coalesce((select catalogue_number(value, '{package_bands,1}') from settings where key = 'selling'), 20000) hi)
  select case when p_band is null then null
              when p_band >= 2 then '$' || to_char(hi, 'FM999,999,990') || ' and over'
              when p_band = 1 then '$' || to_char(lo, 'FM999,999,990') || ' to $' || to_char(hi - 1, 'FM999,999,990')
              else 'Under $' || to_char(lo, 'FM999,999,990') end
    from b
$$;

-- "Basic auction listing, under $5,000": a product in a band, for staff
create or replace function public.catalogue_name(p_name text, p_band int) returns text
language sql stable security definer set search_path = public as $$
  select p_name || coalesce(', ' || lower(left(w, 1)) || substr(w, 2), '') from (select catalogue_band_words(p_band) w) x
$$;

-- Dollars as members read them: "$19", "$4.10"
create or replace function public.catalogue_dollars(p numeric) returns text
language sql immutable set search_path = public as $$
  select '$' || case when p = trunc(p) then to_char(p, 'FM999,999,990') else to_char(p, 'FM999,999,990.00') end
$$;

-- A price as members read it: "$149", "$4.10", "2.5% (at least $1)", "9.9% (at most $409)"
create or replace function public.catalogue_price_words(p_amount numeric, p_rate numeric, p_lim numeric, p_kind text) returns text
language sql immutable set search_path = public as $$
  select case when p_amount is not null then catalogue_dollars(p_amount)
              when p_rate is not null then rtrim(rtrim(to_char(p_rate * 100, 'FM990.99'), '0'), '.') || '%'
                || coalesce(' (' || case when p_kind = 'cap' then 'at most ' else 'at least ' end || catalogue_dollars(p_lim) || ')', '')
         end
$$;

-- What the settings hold for a product now
create or replace function public.catalogue_settings_value(p_product text, p_band int)
returns table (amount numeric, rate numeric, lim numeric) language sql stable security definer set search_path = public as $$
  select case when p.amount_path is not null then catalogue_number(s.value, catalogue_path(p.amount_path, p_band)) end,
         case when p.rate_path is not null then catalogue_number(s.value, p.rate_path) end,
         case when p.limit_path is not null then catalogue_number(s.value, p.limit_path) end
    from catalogue_products p join settings s on s.key = p.settings_key
   where p.code = p_product
$$;

-- A price written into the settings, where the marketplace reads it
create or replace function public.catalogue_write(p_product text, p_band int, p_amount numeric, p_rate numeric, p_lim numeric) returns void
language plpgsql security definer set search_path = public as $$
declare p catalogue_products%rowtype;
begin
  select * into p from catalogue_products where code = p_product;
  if not found then return; end if;
  if p.amount_path is not null then
    update settings set value = jsonb_set(value, catalogue_path(p.amount_path, p_band), to_jsonb(trim_scale(p_amount)), true)
     where key = p.settings_key;
  else
    update settings set value = jsonb_set(jsonb_set(value, p.rate_path, to_jsonb(trim_scale(p_rate)), true), p.limit_path, to_jsonb(trim_scale(p_lim)), true)
     where key = p.settings_key;
  end if;
end $$;

-- Every member who gets the Terms' notices: an account that isn't closed or suspended, with an email
create or replace function public.catalogue_members() returns table (id uuid, email text)
language sql stable security definer set search_path = public as $$
  select p.id, p.email from profiles p where p.deleted_at is null and not p.suspended and p.email is not null
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Planning a change (p_dry: what would happen, and what members would be told, without doing it), and cancelling one
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_price_plan(p_product text, p_band int, p_amount numeric, p_rate numeric, p_lim numeric, p_starts date,
  p_why text, p_dry boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p catalogue_products%rowtype; v_was catalogue_prices%rowtype; r catalogue_prices%rowtype;
  v_today date := (now() at time zone 'Australia/Brisbane')::date; v_why text := btrim(coalesce(p_why, ''));
  v_amount numeric := round(p_amount, 2); v_rate numeric := round(p_rate, 4); v_lim numeric := round(p_lim, 2);
  v_rise boolean; v_earliest date; v_title text; v_body text; v_told int := 0; v_members int;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into p from catalogue_products where code = p_product;
  if not found then raise exception 'price_product'; end if;
  if not p.plannable then raise exception 'price_store'; end if;
  if p.banded <> (p_band is not null) or (p_band is not null and p_band not between 0 and 2) then raise exception 'price_band'; end if;
  if (p.amount_path is not null and (v_amount is null or v_rate is not null or v_lim is not null or v_amount not between 0 and 10000))
     or (p.rate_path is not null and (v_amount is not null or v_rate is null or v_lim is null or v_rate not between 0 and 0.5 or v_lim not between 0 and 10000)) then
    raise exception 'price_value';
  end if;
  if p_starts is null or p_starts <= v_today or p_starts > v_today + 366 then raise exception 'price_date'; end if;
  if char_length(v_why) < 3 then raise exception 'price_why'; end if;
  if exists (select 1 from catalogue_prices where product = p.code and band is not distinct from p_band and applied_at is null and cancelled_at is null) then
    raise exception 'price_planned';
  end if;
  v_was := catalogue_price(p.code, p_band, p_starts - 1);
  if v_was.id is not null and v_was.amount is not distinct from v_amount and v_was.rate is not distinct from v_rate and v_was.lim is not distinct from v_lim then
    raise exception 'price_same';
  end if;
  -- a rise: anything that costs members more (a higher price, rate, least or most)
  v_rise := v_was.id is null or coalesce(v_amount > v_was.amount, false) or coalesce(v_rate > v_was.rate, false) or coalesce(v_lim > v_was.lim, false);
  -- the notice: 14 full days from now to the midnight it starts, so the day after the same day next fortnight
  v_earliest := v_today + case when v_rise then p.notice_days + 1 else 1 end;
  if p_starts < v_earliest then
    raise exception 'price_notice:members are told at least % days before a price rises, so the earliest this can start is %',
      p.notice_days, to_char(v_earliest, 'FMDay FMDD FMMonth YYYY');
  end if;
  if v_rise then
    v_title := 'Our fees are changing on ' || to_char(p_starts, 'FMDD FMMonth YYYY');
    v_body := 'From ' || to_char(p_starts, 'FMDay FMDD FMMonth YYYY') || ', '
      || p.phrase || coalesce(' (' || lower(left(catalogue_band_words(p_band), 1)) || substr(catalogue_band_words(p_band), 2) || ')', '')
      || case when p.rate_path is null then ' costs ' else ' is ' end || catalogue_price_words(v_amount, v_rate, v_lim, p.limit_kind)
      || coalesce(', up from ' || catalogue_price_words(v_was.amount, v_was.rate, v_was.lim, p.limit_kind), '')
      || '. Anything you''ve already paid for stays as it is. If you don''t accept the change, you can close your account before then.';
  end if;
  if p_dry then
    select count(*) into v_members from catalogue_members();
    return jsonb_build_object('dry', true, 'rise', v_rise, 'earliest', v_earliest, 'title', v_title, 'body', v_body,
      'members', case when v_rise then v_members else 0 end,
      'was', catalogue_price_words(v_was.amount, v_was.rate, v_was.lim, p.limit_kind),
      'price', catalogue_price_words(v_amount, v_rate, v_lim, p.limit_kind));
  end if;
  insert into catalogue_prices (product, band, starts_on, amount, rate, lim, why, rise, planned_by)
  values (p.code, p_band, p_starts, v_amount, v_rate, v_lim, left(v_why, 300), v_rise, auth.uid())
  returning * into r;
  if v_rise then
    -- every member, now, by email: the Terms' notice, whatever their alerts say (never a text or a push)
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select m.id, 'email', m.email, 'account', v_title, v_body, p.link, 'price:' || r.id || ':' || m.id || ':email', 9
      from catalogue_members() m
    on conflict (dedupe_key) do nothing;
    get diagnostics v_told = row_count;
    update catalogue_prices set told_at = now(), told = v_told where id = r.id returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'product', r.product, 'band', r.band, 'starts_on', r.starts_on, 'rise', r.rise, 'told', r.told,
    'price', catalogue_price_words(r.amount, r.rate, r.lim, p.limit_kind));
end $$;

create or replace function public.admin_price_cancel(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r catalogue_prices%rowtype; p catalogue_products%rowtype; v_stays catalogue_prices%rowtype; v_title text; v_body text; v_told int := 0;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  update catalogue_prices set cancelled_at = now(), cancelled_by = auth.uid()
   where id = p_id and applied_at is null and cancelled_at is null and starts_on > (now() at time zone 'Australia/Brisbane')::date
  returning * into r;
  if not found then raise exception 'price_started'; end if;
  select * into p from catalogue_products where code = r.product;
  if r.told_at is not null then
    -- the members we told: it won't go ahead, and what it stays
    v_stays := catalogue_price(r.product, r.band, r.starts_on);
    v_title := 'The change to our fees on ' || to_char(r.starts_on, 'FMDD FMMonth YYYY') || ' won''t go ahead';
    v_body := 'We told you that from ' || to_char(r.starts_on, 'FMDay FMDD FMMonth YYYY') || ', '
      || p.phrase || coalesce(' (' || lower(left(catalogue_band_words(r.band), 1)) || substr(catalogue_band_words(r.band), 2) || ')', '')
      || case when p.rate_path is null then ' would cost ' else ' would be ' end || catalogue_price_words(r.amount, r.rate, r.lim, p.limit_kind)
      || '. That change won''t go ahead' || coalesce(': it stays ' || catalogue_price_words(v_stays.amount, v_stays.rate, v_stays.lim, p.limit_kind), '') || '.';
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select m.id, 'email', m.email, 'account', v_title, v_body, p.link, 'price-cancel:' || r.id || ':' || m.id || ':email', 9
      from outbox o join catalogue_members() m on m.id = o.user_id
     where o.dedupe_key like 'price:' || r.id || ':%'
    on conflict (dedupe_key) do nothing;
    get diagnostics v_told = row_count;
  end if;
  return jsonb_build_object('id', r.id, 'cancelled_at', r.cancelled_at, 'told', v_told);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The clock: changes that start today written into the settings, and the settings held to the catalogue
-- ---------------------------------------------------------------------------------------------------------------------
-- Each price the settings hold that isn't the catalogue's today
create or replace function public.catalogue_check() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('product', p.code, 'band', b.band, 'name', catalogue_name(p.name, b.band),
      'catalogue', catalogue_price_words(c.amount, c.rate, c.lim, p.limit_kind),
      'settings', catalogue_price_words(v.amount, v.rate, case when v.rate is null then null else coalesce(v.lim, 0) end, p.limit_kind)) order by p.sort, b.band), '[]'::jsonb)
    from catalogue_products p
    cross join lateral (select unnest(case when p.banded then array[0, 1, 2] else array[null::int] end) band) b
    cross join lateral catalogue_price(p.code, b.band, (now() at time zone 'Australia/Brisbane')::date) c
    left join lateral catalogue_settings_value(p.code, b.band) v on true
   where c.id is not null
     and (c.amount is distinct from v.amount or c.rate is distinct from v.rate or c.lim is distinct from v.lim)
$$;

-- The check kept for Site health (health_marks 'catalogue'), with what was just done
create or replace function public.catalogue_mark(p_done jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_wrong jsonb := catalogue_check(); v jsonb;
begin
  v := coalesce(p_done, '{}'::jsonb) || jsonb_build_object('wrong', jsonb_array_length(v_wrong), 'products', v_wrong);
  insert into health_marks (key, at, value) values ('catalogue', now(), v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- Changes that start on a day (or before it, not yet written) go into the settings, oldest first; then the check
create or replace function public.catalogue_apply(p_day date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r catalogue_prices%rowtype; v_n int := 0;
begin
  for r in select * from catalogue_prices where applied_at is null and cancelled_at is null and starts_on <= p_day
            order by starts_on, id for update loop
    perform catalogue_write(r.product, r.band, r.amount, r.rate, r.lim);
    update catalogue_prices set applied_at = now() where id = r.id;
    v_n := v_n + 1;
  end loop;
  return catalogue_mark(jsonb_build_object('applied', v_n));
end $$;

-- Staff: the settings set back to the catalogue's prices (Admin → Prices), after starting anything due
create or replace function public.admin_prices_restore() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Australia/Brisbane')::date; v_applied int; x jsonb; c catalogue_prices%rowtype; v_n int := 0;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  v_applied := coalesce((catalogue_apply(v_today)->>'applied')::int, 0);
  for x in select jsonb_array_elements(catalogue_check()) loop
    c := catalogue_price(x->>'product', (x->>'band')::int, v_today);
    perform catalogue_write(c.product, c.band, c.amount, c.rate, c.lim);
    v_n := v_n + 1;
  end loop;
  return catalogue_mark(jsonb_build_object('applied', v_applied, 'restored', v_n));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. For staff (Admin → Prices): every price with its price now, what's planned, what changed, and the check
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.catalogue_now() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Australia/Brisbane')::date;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'today', v_today,
    'members', (select count(*) from catalogue_members()),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('code', p.code, 'band', b.band, 'name', catalogue_name(p.name, b.band),
        'kind', case when p.amount_path is not null then 'amount' else 'rate' end, 'limit', p.limit_kind,
        'plannable', p.plannable, 'notice', p.notice_days, 'earliest', v_today + p.notice_days + 1, 'account', p.account,
        'amount', c.amount, 'rate', c.rate, 'lim', c.lim, 'since', c.starts_on, 'launch', c.id is not null and c.planned_by is null,
        'words', catalogue_price_words(c.amount, c.rate, c.lim, p.limit_kind)) order by p.sort, b.band), '[]'::jsonb)
      from catalogue_products p
      cross join lateral (select unnest(case when p.banded then array[0, 1, 2] else array[null::int] end) band) b
      left join lateral catalogue_price(p.code, b.band, v_today) c on true),
    'planned', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'product', c.product, 'band', c.band, 'name', catalogue_name(p.name, c.band),
        'starts_on', c.starts_on, 'words', catalogue_price_words(c.amount, c.rate, c.lim, p.limit_kind), 'why', c.why, 'rise', c.rise,
        'told_at', c.told_at, 'told', c.told, 'planned_at', c.planned_at) order by c.starts_on, p.sort, c.band), '[]'::jsonb)
      from catalogue_prices c join catalogue_products p on p.code = c.product
      where c.applied_at is null and c.cancelled_at is null),
    'changed', (select coalesce(jsonb_agg(x order by (x->>'at') desc), '[]'::jsonb) from (
      select jsonb_build_object('id', c.id, 'name', catalogue_name(p.name, c.band), 'starts_on', c.starts_on,
        'words', catalogue_price_words(c.amount, c.rate, c.lim, p.limit_kind), 'why', c.why, 'rise', c.rise,
        'cancelled', c.cancelled_at is not null, 'at', coalesce(c.cancelled_at, c.applied_at)) x
      from catalogue_prices c join catalogue_products p on p.code = c.product
      where c.planned_by is not null and (c.applied_at is not null or c.cancelled_at is not null)
      order by coalesce(c.cancelled_at, c.applied_at) desc limit 50) y),
    'check', (select jsonb_build_object('at', h.at, 'value', h.value) from health_marks h where h.key = 'catalogue'));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.catalogue_path(text[], int) from public, anon, authenticated;
revoke execute on function public.catalogue_number(jsonb, text[]) from public, anon, authenticated;
revoke execute on function public.catalogue_price(text, int, date) from public, anon, authenticated;
revoke execute on function public.catalogue_band_words(int) from public, anon, authenticated;
revoke execute on function public.catalogue_name(text, int) from public, anon, authenticated;
revoke execute on function public.catalogue_dollars(numeric) from public, anon, authenticated;
revoke execute on function public.catalogue_price_words(numeric, numeric, numeric, text) from public, anon, authenticated;
revoke execute on function public.catalogue_settings_value(text, int) from public, anon, authenticated;
revoke execute on function public.catalogue_write(text, int, numeric, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.catalogue_members() from public, anon, authenticated;
revoke execute on function public.catalogue_check() from public, anon, authenticated;
revoke execute on function public.catalogue_mark(jsonb) from public, anon, authenticated;
revoke execute on function public.catalogue_apply(date) from public, anon, authenticated;
grant execute on function public.catalogue_price(text, int, date) to service_role;
grant execute on function public.catalogue_check() to service_role;
grant execute on function public.catalogue_apply(date) to service_role;
revoke execute on function public.admin_price_plan(text, int, numeric, numeric, numeric, date, text, boolean) from public, anon;
grant execute on function public.admin_price_plan(text, int, numeric, numeric, numeric, date, text, boolean) to authenticated, service_role;
revoke execute on function public.admin_price_cancel(bigint) from public, anon;
grant execute on function public.admin_price_cancel(bigint) to authenticated, service_role;
revoke execute on function public.admin_prices_restore() from public, anon;
grant execute on function public.admin_prices_restore() to authenticated, service_role;
revoke execute on function public.catalogue_now() from public, anon;
grant execute on function public.catalogue_now() to authenticated, service_role;
