-- =====================================================================================================================
-- Shipping estimates and Book a courier (migration 162; register section 116)
--
-- Rory, 29 December 2026 in Auckland: "Okay build 12". A seller of parts and gear says what they'll send it in (a bag or a box, its
-- size and weight) and sees what a courier would cost to each state as they list it; once it's sold and paid for they book
-- one from My listings. A buyer who's picking something up can send a courier for it, and any member can send anything else.
--   * Nothing here is ever free, or done by itself. A booking is paid for first, at what the courier charges us and a little
--     on top (settings 'couriers': our team's to change, never less than a card payment costs us), and it's never made for more
--     than was paid: a price that's gone up since is given back in full. Asking for prices costs nothing, and is limited.
--   * service_sales takes the money (kind 'courier'), so a booking has a tax invoice, is in the books and goes back through the one
--     refund flow, as another background check does (migration 159).
--   * courier_take() says what to do next with each booking (book it, see where it's got to, cancel it); the API does it
--     through its courier company (ICourier) and courier_record() keeps the answer: the sale's marked as sent when the
--     courier picks it up, and both sides see where it is.
--   * Off until a courier company is connected. Nobody's email address is ever given to one.
--
-- The functions written out again at the end are the newest ones with only these changes: tests/unit/courier.test.mjs.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The money: what a booking is in the books, and what goes on top of the courier's price
-- ---------------------------------------------------------------------------------------------------------------------
insert into public.settings (key, value) values ('couriers', '{"on": true, "percent": 10, "least": 1.5}'::jsonb) on conflict (key) do nothing;
insert into public.ledger_accounts (code, name, kind, gst, xero_code, about, sort)
values ('4180', 'Courier bookings', 'income', true, null, 'Couriers booked through Tyrebiter, before GST. What the courier company charges us is on its own bills.', 79) on conflict (code) do nothing;
alter table public.service_sales drop constraint if exists service_sales_kind_check;
alter table public.service_sales add constraint service_sales_kind_check check (kind in ('check', 'report', 'courier', 'courier_extra'));

-- SERVICE_NAMES in src/lib/services.ts
create or replace function public.service_name(p_kind text) returns text language sql immutable set search_path = public as $$
  select case p_kind when 'check' then 'Background check' when 'report' then 'Vehicle history report' when 'courier' then 'Courier booking' when 'courier_extra' then 'Extra courier charge' end
$$;
-- The account its income goes to in the books.
create or replace function public.service_account(p_kind text) returns text language sql immutable set search_path = public as $$
  select case when p_kind in ('courier', 'courier_extra') then '4180' else '4170' end
$$;

-- COURIER_LIMITS in src/lib/courier.ts. quoteMinutes: how long a price stands; estimateDays: how long an estimate is kept for the
-- next seller with the same parcel; extraMost: the most a courier's extra charge can take by itself (a person looks at more).
create or replace function public.courier_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"quoteMinutes": 60, "estimateDays": 7, "estimatesHour": 20, "quotesHour": 40, "quotesDay": 120, "siteDay": 20000, "bookingsDay": 60,
    "contents": 80, "note": 100, "tries": 5, "extraMost": 50, "keepMonths": 12, "percentLeast": 7, "percentMost": 50, "leastLeast": 1, "leastMost": 20}'::jsonb
$$;
-- PARCEL_LIMITS: what a courier takes from someone's door. Each side in centimetres, how big in litres, how heavy in kilograms.
create or replace function public.parcel_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"count": 10, "bag": {"side": 45, "litres": 20, "kg": 5}, "box": {"side": 150, "litres": 250, "kg": 25}}'::jsonb
$$;

-- What a member pays for what a courier charges us (GST included both ways). Null while our team's numbers aren't right.
create or replace function public.courier_price(p_cost numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select case when p_cost > 0 and x.percent >= (l.j->>'percentLeast')::numeric and x.least >= (l.j->>'leastLeast')::numeric
              then round(p_cost + greatest(p_cost * x.percent / 100, x.least), 2) end
    from (select courier_limits() j) l,
         (select (value->>'percent')::numeric percent, (value->>'least')::numeric least from settings where key = 'couriers') x
$$;
-- An estimate is a price for a place nobody's bought from yet, so it's never to the cent: up to the next 50 cents.
create or replace function public.courier_estimate_price(p_cost numeric) returns numeric
language sql stable security definer set search_path = public as $$ select round(ceil(courier_price(p_cost) * 2) / 2, 2) $$;

-- Whether couriers can be booked, and why not: { why: supplier | practice | team | price }.
create or replace function public.courier_why_off() returns jsonb
language sql stable security definer set search_path = public as $$
  select case
    -- (its practice mode never takes real money, and says so: TransdirectCourier.Ready)
    when not platform_mode() or not coalesce((select (value->>'ready')::boolean from health_marks where key = 'courier'), false) then
      case when (select value->>'supplier' from health_marks where key = 'courier') like '%(practice)' then '{"why": "practice"}'::jsonb else '{"why": "supplier"}'::jsonb end
    when not coalesce((select (value->>'on')::boolean from settings where key = 'couriers'), true) then '{"why": "team"}'::jsonb
    when courier_price(10) is null then '{"why": "price"}'::jsonb end
$$;
create or replace function public.courier_state() returns jsonb
language sql stable security definer set search_path = public as $$ select jsonb_build_object('on', courier_why_off() is null) $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The parcel: on a listing (its seller's, for the estimate and then the booking) and on a shipping template
-- ---------------------------------------------------------------------------------------------------------------------
-- What's wrong with a parcel, in parcelProblem()'s words (src/lib/courier.ts); null when it's fine.
create or replace function public.parcel_problem(p jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare v_lim jsonb := parcel_limits(); k text; j jsonb; l numeric; w numeric; h numeric; kg numeric; n numeric;
begin
  if p is null or jsonb_typeof(p) <> 'object' or coalesce(p->>'kind', '') not in ('bag', 'box') then return 'choose a bag or a box'; end if;
  k := p->>'kind'; j := v_lim->k;
  if coalesce(jsonb_typeof(p->'length'), '') <> 'number' or coalesce(jsonb_typeof(p->'width'), '') <> 'number' or coalesce(jsonb_typeof(p->'height'), '') <> 'number' then
    return 'enter its length, width and height in whole centimetres';
  end if;
  l := (p->>'length')::numeric; w := (p->>'width')::numeric; h := (p->>'height')::numeric;
  if least(l, w, h) < 1 or l <> trunc(l) or w <> trunc(w) or h <> trunc(h) then return 'enter its length, width and height in whole centimetres'; end if;
  if greatest(l, w, h) > (j->>'side')::numeric or l * w * h / 1000 > (j->>'litres')::numeric then
    return case k when 'bag' then 'a bag goes up to 45 cm a side and 20 litres. Choose a box for anything bigger'
                  else 'couriers take a box of up to 150 cm a side and 250 litres (about 63 cm each way). Ask a freight company about anything bigger' end;
  end if;
  if coalesce(jsonb_typeof(p->'weight'), '') <> 'number' then return 'enter its weight in kilograms'; end if;
  kg := (p->>'weight')::numeric;
  if kg < 0.1 or kg <> round(kg, 1) then return 'enter its weight in kilograms, to one decimal place'; end if;
  if kg > (j->>'kg')::numeric then
    return case k when 'bag' then 'a bag goes up to 5 kg. Choose a box for anything heavier'
                  else 'couriers take a box of up to 25 kg. Pack it in more than one, or ask a freight company' end;
  end if;
  if p ? 'count' and jsonb_typeof(p->'count') <> 'null' then
    if jsonb_typeof(p->'count') <> 'number' then return 'send from 1 to 10 parcels at a time'; end if;
    n := (p->>'count')::numeric;
    if n <> trunc(n) or n < 1 or n > (v_lim->>'count')::numeric then return 'send from 1 to 10 parcels at a time'; end if;
  end if;
  return null;
end $$;
-- As it's kept: only what it is, and how many there are.
create or replace function public.parcel_clean(p jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare v text := parcel_problem(p);
begin
  if v is not null then raise exception 'courier:%', v; end if;
  return jsonb_build_object('kind', p->>'kind', 'length', (p->>'length')::int, 'width', (p->>'width')::int, 'height', (p->>'height')::int,
    'weight', trim_scale((p->>'weight')::numeric), 'count', coalesce((p->>'count')::int, 1));
end $$;
create or replace function public.parcel_ok(p jsonb) returns boolean
language sql immutable set search_path = public as $$ select p is null or parcel_problem(p) is null $$;

alter table public.lots add column if not exists parcel jsonb;
alter table public.lots drop constraint if exists lots_parcel_check;
alter table public.lots add constraint lots_parcel_check check (parcel_ok(parcel));
alter table public.shipping_templates add column if not exists parcel jsonb;
alter table public.shipping_templates drop constraint if exists shipping_templates_parcel_check;
alter table public.shipping_templates add constraint shipping_templates_parcel_check check (parcel_ok(parcel));

-- What the seller says it goes in: one of their own listings (any time: it's packed after it's sold) or templates (and every listing on
-- it that can still change). Null takes it away.
create or replace function public.parcel_set(p_what text, p_id bigint, p_parcel jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  v := case when p_parcel is null or jsonb_typeof(p_parcel) = 'null' then null else parcel_clean(p_parcel) end;
  if p_what = 'template' then
    update shipping_templates set parcel = v where id = p_id and seller_id = me;
    if not found then raise exception 'ship_template:we couldn''t find that template'; end if;
    if v is not null then
      update lots l set parcel = v where l.ship_template = p_id and l.seller_id = me and ship_template_open(l) and l.parcel is distinct from v;
    end if;
  else
    update lots set parcel = v where id = p_id and seller_id = me and status <> 'cancelled' and parcel is distinct from v;
    if not found and not exists (select 1 from lots where id = p_id and seller_id = me and status <> 'cancelled') then raise exception 'courier:we couldn''t find that listing'; end if;
  end if;
  return v;
end $$;
-- A listing put on a template takes its parcel too, when it has one.
create or replace function public.lot_template_parcel() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ship_template is not null and (tg_op = 'INSERT' or new.ship_template is distinct from old.ship_template) then
    new.parcel := coalesce((select t.parcel from shipping_templates t where t.id = new.ship_template and t.seller_id = new.seller_id), new.parcel);
  end if;
  return new;
end $$;
drop trigger if exists lot_01_template_parcel on public.lots;
create trigger lot_01_template_parcel before insert or update of ship_template on public.lots for each row execute function lot_template_parcel();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Prices: an estimate to each state, and the prices of one booking
-- ---------------------------------------------------------------------------------------------------------------------
-- What the courier charges us from a postcode to each state's main city and one of its regional ones, for a parcel: kept for the
-- next seller who asks the same. Never who asked.
create table if not exists public.courier_estimates (
  key text primary key check (char_length(key) <= 200),
  costs jsonb not null check (jsonb_typeof(costs) = 'array'),       -- [{ "state", "city": { "cost", "days": [1, 3] } | null, "region": … | null }]
  made_at timestamptz not null default now()
);
comment on table public.courier_estimates is 'What a courier charges us from a postcode to each state, for a parcel (migration 162): kept a week. Server only';
alter table public.courier_estimates enable row level security;
revoke all on public.courier_estimates from anon, authenticated;
grant select, insert, update, delete on public.courier_estimates to service_role;

-- The estimate for a key: kept first when it's given, then as members see it, at our prices (null: ask the courier company).
create or replace function public.courier_estimate(p_key text, p_costs jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e courier_estimates%rowtype;
begin
  if p_costs is not null then
    insert into courier_estimates (key, costs) values (p_key, p_costs) on conflict (key) do update set costs = excluded.costs, made_at = now();
  end if;
  select * into e from courier_estimates where key = p_key and made_at > now() - make_interval(days => (courier_limits()->>'estimateDays')::int);
  if not found then return null; end if;
  return jsonb_build_object('at', e.made_at, 'states', (select coalesce(jsonb_agg(jsonb_build_object('state', x->>'state',
      'city', case when x#>>'{city,cost}' is not null then jsonb_build_object('price', courier_estimate_price((x#>>'{city,cost}')::numeric), 'days', x#>'{city,days}') end,
      'region', case when x#>>'{region,cost}' is not null then jsonb_build_object('price', courier_estimate_price((x#>>'{region,cost}')::numeric), 'days', x#>'{region,days}') end) order by n), '[]'::jsonb)
    from jsonb_array_elements(e.costs) with ordinality q(x, n)));
end $$;

-- What a member was offered for one booking: only one of these can be booked, at its own price, within the hour.
create table if not exists public.courier_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  invoice_id uuid references public.invoices (id) on delete cascade,
  role text not null check (role in ('seller', 'buyer', 'other')),
  from_place jsonb not null,                                          -- { suburb, state, postcode, business }
  to_place jsonb not null,
  parcel jsonb not null check (parcel_ok(parcel)),
  options jsonb not null check (jsonb_typeof(options) = 'array'),     -- [{ key, carrier, service, cost, price, days, pickup, from, to, signed, print }]
  made_at timestamptz not null default now()
);
comment on table public.courier_quotes is 'The prices a member was offered for one courier booking (migration 162): an hour, then tidied up. Server only';
create index if not exists courier_quotes_made on public.courier_quotes (made_at);
alter table public.courier_quotes enable row level security;
revoke all on public.courier_quotes from anon, authenticated;
grant select, insert, update, delete on public.courier_quotes to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A booking
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.courier_bookings (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id),
  sale_id bigint unique references public.service_sales (id) on delete cascade,
  invoice_id uuid references public.invoices (id) on delete set null,
  lot_id bigint references public.lots (id) on delete set null,
  role text not null check (role in ('seller', 'buyer', 'other')),    -- who they are to the sale it's for
  send_from jsonb,                                                    -- { name, company, line1, line2, suburb, state, postcode, phone, business }: emptied a year on
  send_to jsonb,
  route text not null,                                                -- "Yatala QLD to Toowoomba QLD", kept
  parcel jsonb not null check (parcel_ok(parcel)),
  contents text not null check (char_length(contents) between 3 and 80),
  note text check (char_length(note) <= 100),
  option_key text not null check (char_length(option_key) <= 200),
  carrier text not null check (char_length(carrier) between 2 and 60),
  service text check (char_length(service) <= 80),
  signed boolean not null default false,
  print boolean not null default true,                                -- whether there's a label to print
  cost numeric(10,2) not null check (cost > 0),                       -- what the courier charges us
  price numeric(10,2) not null check (price >= cost),
  day date not null,                                                  -- the day it's picked up, on the clock where it is
  day_from text check (day_from ~ '^\d{2}:\d{2}$'),
  day_to text check (day_to ~ '^\d{2}:\d{2}$'),
  days_min int, days_max int,                                         -- business days on the way
  status text not null default 'unpaid' check (status in ('unpaid', 'waiting', 'booked', 'collected', 'delivered', 'cancelled', 'failed')),
  supplier text check (char_length(supplier) <= 60),
  reference text check (char_length(reference) <= 120),               -- the courier company's own
  number text check (char_length(number) <= 60),                      -- its tracking number
  state text not null default 'booked' check (state in ('booked', 'collected', 'moving', 'out', 'delivered', 'problem')),
  said text check (char_length(said) <= 300),
  events jsonb not null default '[]'::jsonb,                          -- [{ at, what }], newest first
  problem text check (char_length(problem) <= 300),
  tries int not null default 0,
  next_at timestamptz,
  lease_until timestamptz,
  extra numeric(10,2) not null default 0,                             -- what the courier has charged us on top so far
  extra_said numeric(10,2) not null default 0,                        -- of it, what's been passed on (or looked at by a person)
  trouble text check (trouble in ('problem', 'cancel', 'extra', 'missed', 'help')),  -- what our team's needed for
  trouble_at timestamptz,
  trouble_note text check (char_length(trouble_note) <= 500),
  dealt_at timestamptz,
  dealt_by uuid references public.profiles (id),
  dealt_note text check (char_length(dealt_note) <= 300),
  made_at timestamptz not null default now(),
  booked_at timestamptz,
  collected_at timestamptz,
  delivered_at timestamptz,
  cancel_asked_at timestamptz,
  cancel_why text check (char_length(cancel_why) <= 120),             -- why it's being cancelled, when it wasn't them (the sale was)
  cancel_sent_at timestamptz,                                         -- when the courier company said they'd look at it
  cancelled_at timestamptz,
  checked_at timestamptz,
  reminded_at timestamptz,                                            -- the morning it's picked up
  forgotten_at timestamptz
);
comment on table public.courier_bookings is 'A courier a member booked: where from and to, what in, who by, and where it is now (migration 162). Server only';
create index if not exists courier_bookings_user on public.courier_bookings (user_id, made_at desc);
create index if not exists courier_bookings_invoice on public.courier_bookings (invoice_id) where invoice_id is not null;
create index if not exists courier_bookings_next on public.courier_bookings (next_at) where next_at is not null;
create index if not exists courier_bookings_day on public.courier_bookings (day) where status = 'booked' and reminded_at is null;
create index if not exists courier_bookings_trouble on public.courier_bookings (trouble_at) where trouble is not null and dealt_at is null;
-- one on its way for a sale at a time
create unique index if not exists courier_bookings_one on public.courier_bookings (invoice_id) where invoice_id is not null and status in ('waiting', 'booked', 'collected');
alter table public.courier_bookings enable row level security;
revoke all on public.courier_bookings from anon, authenticated;
grant select, insert, update, delete on public.courier_bookings to service_role;

create or replace function public.courier_ref(p_id bigint) returns text language sql immutable set search_path = public as $$ select 'CB-' || lpad(p_id::text, 5, '0') $$;

-- Where something's picked up or goes, as a price is worked out by: a suburb that's in its postcode, never a post office box's.
create or replace function public.courier_place(p jsonb, p_side text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_suburb text := btrim(regexp_replace(coalesce(p->>'suburb', ''), '\s+', ' ', 'g')); v_state text := upper(btrim(coalesce(p->>'state', ''))); v_post text := btrim(coalesce(p->>'postcode', ''));
  v_for text := case p_side when 'from' then 'pick-up' else 'delivery' end; x places%rowtype;
begin
  if char_length(v_suburb) < 2 or v_post !~ '^[0-9]{4}$' or v_state not in ('ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA') then
    raise exception 'courier:add the suburb, state and postcode for the %', v_for;
  end if;
  select * into x from places where postcode = v_post and state = v_state and key = place_key(v_suburb) order by po limit 1;
  if not found then raise exception 'courier:check the suburb and postcode for the %: we couldn''t find % in % %', v_for, left(v_suburb, 40), v_state, v_post; end if;
  if not exists (select 1 from places where postcode = v_post and not po) then raise exception 'courier:% is for post office boxes: couriers need a street address for the %', v_post, v_for; end if;
  return jsonb_build_object('suburb', x.name, 'state', v_state, 'postcode', v_post, 'business', coalesce(p->>'business' = 'true', false));
end $$;
-- The street part of an address a seller gave for a listing, without its own suburb, state and postcode at the end.
create or replace function public.courier_street(p_address text, p_suburb text) returns text
language sql immutable set search_path = public as $$
  select btrim(regexp_replace(btrim(coalesce(p_address, '')), '[\s,]+' || regexp_replace(btrim(coalesce(p_suburb, '')), '([^A-Za-z0-9 ])', '\\\1', 'g') || '([\s,]+(ACT|NSW|NT|QLD|SA|TAS|VIC|WA))?([\s,]+[0-9]{4})?\s*$', '', 'i'), ' ,')
$$;
-- Who and where the courier picks it up from, or takes it to. Never an email address.
create or replace function public.courier_party(p jsonb, p_place jsonb, p_side text) returns jsonb
language plpgsql immutable set search_path = public as $$
declare v_for text := case p_side when 'from' then 'pick-up' else 'delivery' end; t constant text := '\s+'; v_name text; v_company text; v_1 text; v_2 text; v_phone text;
begin
  v_name := btrim(regexp_replace(translate(coalesce(p->>'name', ''), '<>', ''), t, ' ', 'g')); v_company := btrim(regexp_replace(translate(coalesce(p->>'company', ''), '<>', ''), t, ' ', 'g'));
  v_1 := btrim(regexp_replace(translate(coalesce(p->>'line1', ''), '<>', ''), t, ' ', 'g')); v_2 := btrim(regexp_replace(translate(coalesce(p->>'line2', ''), '<>', ''), t, ' ', 'g'));
  v_phone := regexp_replace(coalesce(p->>'phone', ''), '[^0-9+]', '', 'g');
  if char_length(v_name) < 2 or char_length(v_name) > 60 then raise exception 'courier:add the name for the %, up to 60 letters', v_for; end if;
  if char_length(v_company) > 60 then raise exception 'courier:keep the business name for the % to 60 letters', v_for; end if;
  if char_length(v_1) < 3 or char_length(v_1) > 100 or char_length(v_2) > 60 then raise exception 'courier:add the street address for the %', v_for; end if;
  if (v_1 || ' ' || v_2) ~* '(^|[^a-z])((g\.?\s*)?p\.?\s*o\.?\s*box|post\s+office\s+box|locked\s+bag|private\s+bag|parcel\s+locker|parcel\s+collect)([^a-z]|$)' then
    raise exception 'courier:couriers need a street address for the %, not a post office box or parcel locker', v_for;
  end if;
  if v_phone !~ '^(\+?61|0)[2-478][0-9]{8}$' and v_phone !~ '^1[38]00[0-9]{6}$' and v_phone !~ '^13[0-9]{4}$' then
    raise exception 'courier:add an Australian phone number for the %, in case the driver needs to call', v_for;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('name', v_name, 'company', nullif(v_company, ''), 'line1', v_1, 'line2', nullif(v_2, ''), 'phone', v_phone)) || p_place;
end $$;

-- What a member wants priced: { invoice, from, to, parcel }, checked, with whose sale it's for and which side they are. A seller sends
-- it where their buyer said; a buyer has it picked up from where the seller said.
create or replace function public.courier_ask(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); i record; v_role text := 'other'; v_from jsonb := p->'from'; v_to jsonb := p->'to'; v_lot bigint; v_kind text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not (courier_state()->>'on')::boolean then raise exception 'courier:couriers can''t be booked right now. Try again later'; end if;
  if exists (select 1 from profiles where id = me and (suspended or deleted_at is not null)) then raise exception 'account_suspended'; end if;
  if coalesce(p->>'invoice', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.delivery, inv.ship_to, l.seller_id, l.id lot_id, l.suburb, l.state, l.postcode into i
      from invoices inv join lots l on l.id = inv.lot_id where inv.id = (p->>'invoice')::uuid;
    if not found or i.pay_method <> 'direct' or me not in (i.seller_id, i.buyer_id) then raise exception 'courier:we couldn''t find that sale'; end if;
    if i.status = 'cancelled' then raise exception 'courier:this sale has been cancelled'; end if;
    v_kind := coalesce(i.delivery->>'kind', 'pickup'); v_lot := i.lot_id;
    if me = i.seller_id then
      if i.ship_to is null or v_kind not in ('free', 'ship', 'combine', 'later') then raise exception 'courier:your buyer hasn''t given an address to send it to'; end if;
      v_role := 'seller'; v_to := i.ship_to || jsonb_build_object('business', coalesce(p#>>'{to,business}' = 'true', false));
    else
      if v_kind <> 'pickup' then raise exception 'courier:the seller''s sending this one to you'; end if;
      if i.status <> 'paid' then raise exception 'courier:you can send a courier once the seller has confirmed your payment'; end if;
      v_role := 'buyer'; v_from := jsonb_build_object('suburb', i.suburb, 'state', i.state, 'postcode', i.postcode, 'business', coalesce(p#>>'{from,business}' = 'true', false));
    end if;
  end if;
  return jsonb_build_object('role', v_role, 'invoice', case when v_role <> 'other' then p->>'invoice' end, 'lot', v_lot,
    'from', courier_place(coalesce(v_from, '{}'::jsonb), 'from'), 'to', courier_place(coalesce(v_to, '{}'::jsonb), 'to'), 'parcel', parcel_clean(p->'parcel'));
end $$;

-- What the courier company said it costs, kept, and as the member sees it: at our prices, never what we're charged.
create or replace function public.courier_quote_put(p_user uuid, p_ask jsonb, p_options jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q courier_quotes%rowtype; v jsonb;
begin
  select coalesce(jsonb_agg(x.o || jsonb_build_object('price', x.price) order by x.price, x.o->>'carrier', x.o->>'service'), '[]'::jsonb) into v
    from (select o, courier_price((o->>'cost')::numeric) price from jsonb_array_elements(p_options) o where (o->>'cost')::numeric > 0) x where x.price is not null;
  insert into courier_quotes (user_id, invoice_id, role, from_place, to_place, parcel, options)
  values (p_user, nullif(p_ask->>'invoice', '')::uuid, p_ask->>'role', p_ask->'from', p_ask->'to', p_ask->'parcel', v) returning * into q;
  return jsonb_build_object('quote', q.id, 'role', q.role, 'from', q.from_place, 'to', q.to_place, 'parcel', q.parcel,
    'until', q.made_at + make_interval(mins => (courier_limits()->>'quoteMinutes')::int),
    'options', (select coalesce(jsonb_agg(o - 'cost' order by n), '[]'::jsonb) from jsonb_array_elements(v) with ordinality x(o, n)));
end $$;

-- What the booking form starts with: for a sale, both addresses and what's known of the parcel; else where the member is.
-- `why`: what has to happen before it can be booked (prices can be asked for before then).
create or replace function public.courier_form(p_invoice uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); i record; p profiles%rowtype; o profiles%rowtype; v_me jsonb; v_kind text; v_last jsonb; v_role text; v_open bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where id = me;
  v_me := jsonb_strip_nulls(jsonb_build_object('name', nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), 'company', case when p.membership = 'business' then p.company_name end,
    'line1', nullif(p.street, ''), 'suburb', nullif(p.suburb, ''), 'state', nullif(p.state, ''), 'postcode', nullif(p.postcode, ''), 'phone', nullif(p.mobile, ''))) || jsonb_build_object('business', p.membership = 'business');
  if p_invoice is null then return jsonb_build_object('role', 'other', 'from', v_me, 'to', null, 'parcel', null, 'authenticated', p.authenticated_at is not null); end if;
  select inv.id, inv.ref, inv.status, inv.pay_method, inv.buyer_id, inv.delivery, inv.ship_to, inv.shipping, inv.quantity, inv.sent_at, l.seller_id, l.id lot_id, l.title, l.suburb, l.state, l.postcode, l.parcel, l.category,
         pr.seller_address into i
    from invoices inv join lots l on l.id = inv.lot_id left join lot_private pr on pr.lot_id = l.id where inv.id = p_invoice;
  if not found or i.pay_method <> 'direct' or i.status = 'cancelled' or me not in (i.seller_id, i.buyer_id) then raise exception 'courier:we couldn''t find that sale'; end if;
  v_kind := coalesce(i.delivery->>'kind', 'pickup'); v_role := case when me = i.seller_id then 'seller' else 'buyer' end;
  select * into o from profiles where id = case when v_role = 'seller' then i.buyer_id else i.seller_id end;
  -- the one that's on its way for this sale already: there's one at a time
  select b.id into v_open from courier_bookings b where b.invoice_id = i.id and b.status in ('waiting', 'booked', 'collected') order by b.made_at desc limit 1;
  if v_role = 'seller' then
    if i.ship_to is null or v_kind not in ('free', 'ship', 'combine', 'later') then raise exception 'courier:your buyer hasn''t given an address to send it to'; end if;
    -- from where the listing said it is; the street address is the one they gave us for it, or their own when that's where it is
    v_me := v_me || jsonb_build_object('suburb', i.suburb, 'state', i.state, 'postcode', i.postcode)
      || case when coalesce(i.seller_address, '') <> '' then jsonb_build_object('line1', courier_street(i.seller_address, i.suburb)) when p.postcode is distinct from i.postcode then jsonb_build_object('line1', '') else '{}'::jsonb end;
    return jsonb_build_object('role', v_role, 'invoice', i.id, 'ref', i.ref, 'title', i.title, 'lot', i.lot_id, 'parts', i.category = any (parts_categories()), 'authenticated', p.authenticated_at is not null,
      'from', v_me, 'to', i.ship_to || jsonb_build_object('phone', o.mobile, 'business', false), 'parcel', i.parcel, 'contents', left(i.title, 80),
      'paid', case when v_kind in ('ship', 'combine', 'later') then i.shipping end, 'free', v_kind = 'free', 'later', v_kind = 'later' and i.status <> 'paid',
      'why', case when i.status <> 'paid' then 'unpaid' when v_open is not null then 'booked' when i.sent_at is not null then 'sent' end, 'booking', v_open);
  end if;
  if v_kind <> 'pickup' then raise exception 'courier:the seller''s sending this one to you'; end if;
  if i.status <> 'paid' then raise exception 'courier:you can send a courier once the seller has confirmed your payment'; end if;
  select x.ship_to into v_last from invoices x where x.buyer_id = me and x.ship_to is not null order by x.created_at desc limit 1;
  return jsonb_build_object('role', v_role, 'invoice', i.id, 'ref', i.ref, 'title', i.title, 'lot', i.lot_id, 'parts', i.category = any (parts_categories()), 'authenticated', p.authenticated_at is not null,
    'from', jsonb_build_object('name', coalesce(nullif(trim(coalesce(o.first_name, '') || ' ' || coalesce(o.last_name, '')), ''), o.company_name), 'company', case when o.membership = 'business' then o.company_name end,
      'line1', courier_street(i.seller_address, i.suburb), 'suburb', i.suburb, 'state', i.state, 'postcode', i.postcode, 'phone', o.mobile, 'business', o.membership = 'business'),
    'to', case when v_last is not null then v_me || v_last else v_me end, 'parcel', i.parcel, 'contents', left(i.title, 80),
    'why', case when v_open is not null then 'booked' end, 'booking', v_open);
end $$;

-- One about to be booked: a price they were offered in the last hour, a day it can be picked up, who and where, and what's in it. Nothing's
-- booked until it's paid for (service_paid()).
create or replace function public.courier_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); q courier_quotes%rowtype; o jsonb; b courier_bookings%rowtype; s service_sales%rowtype; i record; v_from jsonb; v_to jsonb; v_day date; v_what text; v_note text; v_lot bigint; f profiles%rowtype; w profiles%rowtype;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not (courier_state()->>'on')::boolean then raise exception 'courier:couriers can''t be booked right now. Try again later'; end if;
  select * into f from profiles where id = me;
  if f.suspended or f.deleted_at is not null then raise exception 'account_suspended'; end if;
  if f.authenticated_at is null then raise exception 'not_authenticated'; end if;
  if coalesce(p->>'quote', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into q from courier_quotes where id = (p->>'quote')::uuid and user_id = me and made_at > now() - make_interval(mins => (courier_limits()->>'quoteMinutes')::int);
  end if;
  if q.id is null then raise exception 'courier:those prices have run out. Get today''s prices again'; end if;
  select x into o from jsonb_array_elements(q.options) x where x->>'key' = p->>'option';
  if o is null then raise exception 'courier:choose a courier'; end if;
  if coalesce(p->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$' or not coalesce(o->'pickup' ? (p->>'day'), false) then raise exception 'courier:choose the day it''s picked up'; end if;
  v_day := (p->>'day')::date;
  if v_day < (now() at time zone state_tz(q.from_place->>'state'))::date then raise exception 'courier:choose the day it''s picked up'; end if;
  v_what := btrim(regexp_replace(translate(coalesce(p->>'contents', ''), '<>', ''), '\s+', ' ', 'g'));
  if char_length(v_what) < 3 or char_length(v_what) > 80 then raise exception 'courier:say what''s in it, in 3 to 80 letters (like "Brake calipers")'; end if;
  v_note := nullif(btrim(regexp_replace(translate(coalesce(p->>'note', ''), '<>', ''), '\s+', ' ', 'g')), '');
  if char_length(v_note) > 100 then raise exception 'courier:keep the note to the driver to 100 letters'; end if;
  v_from := coalesce(p->'from', '{}'::jsonb); v_to := coalesce(p->'to', '{}'::jsonb);
  if q.invoice_id is not null then
    select inv.status, inv.ship_to, inv.buyer_id, inv.delivery, l.id lot_id, l.seller_id, l.suburb, pr.seller_address into i
      from invoices inv join lots l on l.id = inv.lot_id left join lot_private pr on pr.lot_id = l.id where inv.id = q.invoice_id for update of inv;
    if not found or i.status = 'cancelled' then raise exception 'courier:this sale has been cancelled'; end if;
    if i.status <> 'paid' then raise exception 'courier:confirm the payment''s in your account first, and send it only once it is'; end if;
    if exists (select 1 from courier_bookings x where x.invoice_id = q.invoice_id and x.status in ('waiting', 'booked', 'collected')) then raise exception 'courier:a courier''s already booked for this sale'; end if;
    v_lot := i.lot_id;
    if q.role = 'seller' then
      select * into w from profiles where id = i.buyer_id;
      v_to := i.ship_to || jsonb_build_object('phone', coalesce(nullif(w.mobile, ''), v_to->>'phone'));
    else
      select * into w from profiles where id = i.seller_id;
      v_from := jsonb_build_object('name', coalesce(nullif(trim(coalesce(w.first_name, '') || ' ' || coalesce(w.last_name, '')), ''), w.company_name), 'company', case when w.membership = 'business' then w.company_name end,
        'line1', coalesce(nullif(courier_street(i.seller_address, i.suburb), ''), v_from->>'line1'), 'phone', coalesce(nullif(w.mobile, ''), v_from->>'phone'));
    end if;
  end if;
  v_from := courier_party(v_from, q.from_place, 'from'); v_to := courier_party(v_to, q.to_place, 'to');
  if coalesce(p->>'agree', '') <> 'true' then raise exception 'courier:tick that its size and weight are right, and that nothing couriers won''t carry is in it'; end if;
  if (select count(*) from courier_bookings where user_id = me and made_at > now() - interval '1 day') >= (courier_limits()->>'bookingsDay')::int then
    raise exception 'courier:that''s a lot of couriers for one day. Try again tomorrow, or contact us';
  end if;
  insert into courier_bookings (user_id, invoice_id, lot_id, role, send_from, send_to, route, parcel, contents, note, option_key, carrier, service, signed, print, cost, price, day, day_from, day_to, days_min, days_max)
  values (me, q.invoice_id, v_lot, q.role, v_from, v_to, (q.from_place->>'suburb') || ' ' || (q.from_place->>'state') || ' to ' || (q.to_place->>'suburb') || ' ' || (q.to_place->>'state'),
    q.parcel, v_what, v_note, o->>'key', o->>'carrier', nullif(o->>'service', ''), coalesce((o->>'signed')::boolean, false), coalesce((o->>'print')::boolean, true),
    (o->>'cost')::numeric, (o->>'price')::numeric, v_day, o->>'from', o->>'to', (o#>>'{days,0}')::int, (o#>>'{days,1}')::int) returning * into b;
  insert into service_sales (kind, user_id, lot_id, what, amount, gst)
  values ('courier', me, b.lot_id, left(b.route || ', with ' || b.carrier || ' (' || courier_ref(b.id) || ')', 200), b.price, round(b.price / 11, 2)) returning * into s;
  update courier_bookings set sale_id = s.id where id = b.id;
  return service_doc(s) || jsonb_build_object('booking', b.id, 'invoice', b.invoice_id);
end $$;

-- Paid for: it's booked straight away (the API's told to), or given back when the sale already has one.
create or replace function public.courier_paid(p_sale bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype;
begin
  select * into b from courier_bookings where sale_id = p_sale and status = 'unpaid' for update;
  if not found then return; end if;
  if b.invoice_id is not null and exists (select 1 from courier_bookings x where x.invoice_id = b.invoice_id and x.id <> b.id and x.status in ('waiting', 'booked', 'collected')) then
    update courier_bookings set status = 'failed', problem = 'A courier was already booked for this sale' where id = b.id;
    perform service_refund(p_sale, 'A courier was already booked for this sale');
    return;
  end if;
  update courier_bookings set status = 'waiting', next_at = now(), lease_until = null where id = b.id;
end $$;

-- What to do next, for the API to do through the courier company: book it, cancel it, or see where it's got to. Each leased for 3
-- minutes. p_id: only that one (its member's waiting).
create or replace function public.courier_take(p_limit int default 5, p_id bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; v_do text; v_out jsonb := '[]'::jsonb;
begin
  for b in select * from courier_bookings where next_at <= now() and status in ('waiting', 'booked', 'collected', 'delivered') and (lease_until is null or lease_until < now()) and (p_id is null or id = p_id)
            order by (status <> 'waiting'), next_at, id limit greatest(1, least(coalesce(p_limit, 5), 50)) for update skip locked
  loop
    v_do := case when b.status = 'waiting' then 'book' when b.status = 'booked' and b.cancel_asked_at is not null then 'cancel' else 'check' end;
    update courier_bookings set tries = tries + case when v_do = 'book' then 1 else 0 end, lease_until = now() + interval '3 minutes' where id = b.id;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', b.id, 'ref', courier_ref(b.id), 'do', v_do, 'reference', b.reference, 'key', b.option_key, 'day', b.day, 'day_from', b.day_from, 'day_to', b.day_to,
      'from', b.send_from, 'to', b.send_to, 'parcel', b.parcel, 'contents', b.contents, 'note', b.note, 'signed', b.signed, 'again', b.cancel_sent_at is not null, 'cancel', b.cancel_asked_at is not null));
  end loop;
  return v_out;
end $$;

-- "9am", "5:30pm"; "Tuesday 5 January, between 9am and 5pm".
create or replace function public.courier_hour(p text) returns text language sql immutable set search_path = public as $$
  select case when p ~ '^\d{2}:\d{2}$' then ((split_part(p, ':', 1)::int + 11) % 12 + 1) || case when split_part(p, ':', 2) = '00' then '' else ':' || split_part(p, ':', 2) end || case when split_part(p, ':', 1)::int < 12 then 'am' else 'pm' end end
$$;
create or replace function public.courier_when(b public.courier_bookings) returns text language sql stable set search_path = public as $$
  select to_char(b.day, 'FMDay FMDD FMMonth') || coalesce(', between ' || courier_hour(b.day_from) || ' and ' || courier_hour(b.day_to), '')
$$;

-- Not booked after all, and given back in full.
create or replace function public.courier_failed(p_id bigint, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype;
begin
  update courier_bookings set status = 'failed', problem = left(p_why, 300), next_at = null, lease_until = null where id = p_id and status = 'waiting' returning * into b;
  if found then perform service_refund(b.sale_id, 'We couldn''t book the courier. ' || p_why); end if;
end $$;
-- Cancelled before it was picked up, and given back in full. A seller who was told their buyer's courier was coming is told it isn't, so
-- nothing's left out for a courier who never comes.
create or replace function public.courier_cancelled(p_id bigint, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; i record;
begin
  update courier_bookings set status = 'cancelled', cancelled_at = now(), next_at = null, lease_until = null, problem = left(p_why, 300),
      trouble = case when trouble = 'cancel' then null else trouble end where id = p_id and status in ('waiting', 'booked') returning * into b;
  if not found then return; end if;
  perform service_refund(b.sale_id, p_why);
  if b.role = 'buyer' and b.booked_at is not null then
    select l.seller_id, l.title, inv.status into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id;
    perform queue_notice(i.seller_id, 'account', 'No courier''s coming for the ' || i.title, 'The one your buyer booked for ' || to_char(b.day, 'FMDay FMDD FMMonth') || ' has been cancelled, so don''t leave it out.'
      || case when i.status = 'cancelled' then '' else ' They can send another, or pick it up.' end, '/sell/dashboard', 'courier-not-coming:' || b.id);
  end if;
end $$;

-- The courier company has it ready to book, for this much now: never for more than was paid.
create or replace function public.courier_prepared(p_id bigint, p_reference text, p_cost numeric) returns text
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype;
begin
  select * into b from courier_bookings where id = p_id for update;
  if not found or b.status <> 'waiting' then return 'gone'; end if;
  if p_cost is null or p_cost <= 0 or p_cost > b.price then
    perform courier_failed(p_id, 'Its price has gone up since you paid. Get today''s prices, and book it again');
    return 'dearer';
  end if;
  update courier_bookings set reference = left(p_reference, 120), cost = p_cost where id = p_id;
  return 'ok';
end $$;

-- When the courier says it happened: the first time it scanned it since the morning it was due to be picked up, or the last (once it's
-- there), never ahead of now. It's asked every hour or two, so without this a pick-up late in the day could be said to be the next day's.
create or replace function public.courier_scanned(b public.courier_bookings, p_last boolean) returns timestamptz
language sql stable set search_path = public as $$
  select coalesce((select case when p_last then max(z.t) else min(z.t) end
      from (select (e->>'at')::timestamptz t from jsonb_array_elements(coalesce(b.events, '[]'::jsonb)) e where e->>'at' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d') z
     where z.t <= now() and z.t >= case when p_last then b.collected_at else b.day::timestamp at time zone state_tz(b.send_from->>'state') end), now())
$$;

-- The courier has it: a sale it's for is marked as sent, with its tracking number, and the buyer's told (as seller_mark_sent() does).
create or replace function public.courier_collected(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; i record; v_by text;
begin
  update courier_bookings c set status = 'collected', collected_at = courier_scanned(c, false), cancel_asked_at = null, trouble = case when trouble in ('missed', 'cancel') and dealt_at is null then null else trouble end
   where id = p_id and status = 'booked' returning * into b;
  if not found or b.invoice_id is null or b.role = 'other' then return; end if;
  select inv.id, inv.buyer_id, inv.status, inv.sent_at, inv.sent_number, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id for update of inv;
  v_by := left(regexp_replace(b.carrier, '[^A-Za-z0-9 &''.()-]', '', 'g'), 40);
  -- one a buyer sent for something they'd have picked up: nobody marks that as sent
  if b.role = 'buyer' then
    perform queue_notice(b.user_id, 'account', 'Picked up: the ' || i.title, 'Your courier has it, and it''s on its way to you.' || coalesce(' ' || ship_tracking_line(v_by, regexp_replace(b.number, '[^A-Za-z0-9-]', '', 'g')), ''), '/account/invoices/' || i.id, 'courier-has:' || b.id);
    return;
  end if;
  if i.status <> 'paid' then return; end if;
  update invoices set sent_at = coalesce(sent_at, b.collected_at), sent_courier = v_by, sent_number = coalesce(regexp_replace(b.number, '[^A-Za-z0-9-]', '', 'g'), sent_number) where id = i.id;
  if i.sent_at is null then
    perform queue_notice(i.buyer_id, 'account', 'Sent: the ' || i.title, 'The courier has picked it up, and it''s on its way to the address you gave.' || coalesce(' ' || ship_tracking_line(v_by, regexp_replace(b.number, '[^A-Za-z0-9-]', '', 'g')), ''),
      '/account/invoices/' || i.id, 'ship-sent:' || i.id || ':' || coalesce(b.number, '-'));
  end if;
end $$;

-- What the courier's charged on top (the parcel was bigger or heavier than they said, or wasn't there to pick up), passed on at exactly
-- that: off their balance, or on their business's account. More than extraMost, or for an account that's gone, a person looks first.
create or replace function public.courier_extra(p_id bigint, p_total numeric, p_why text) returns void
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; s service_sales%rowtype; v_more numeric; v_entry bigint; v_pay text; v_why text := coalesce(nullif(btrim(p_why), ''), 'The courier found it was bigger or heavier than you said');
begin
  select * into b from courier_bookings where id = p_id for update;
  if not found or p_total is null or p_total <= b.extra then return; end if;
  update courier_bookings set extra = round(p_total, 2) where id = p_id;
  v_more := round(p_total, 2) - b.extra_said;
  if v_more > (courier_limits()->>'extraMost')::numeric or exists (select 1 from profiles where id = b.user_id and deleted_at is not null) then
    perform courier_trouble(p_id, 'extra', 'The courier has charged ' || billing_money(v_more) || ' more. ' || v_why);
    return;
  end if;
  insert into service_sales (kind, user_id, lot_id, what, amount, gst) values ('courier_extra', b.user_id, b.lot_id, left(b.route || ', with ' || b.carrier || ' (' || courier_ref(b.id) || ')', 200), v_more, round(v_more / 11, 2)) returning * into s;
  if exists (select 1 from service_sales x join billing_accounts a on a.user_id = x.user_id and a.status = 'open' where x.id = b.sale_id and x.payment like 'account:%') then
    v_pay := 'account:' || billing_charge(b.user_id, 'service', v_more, '4180', service_name('courier_extra') || ': ' || s.what, p_lot => b.lot_id, p_force => true);
  else
    perform pg_advisory_xact_lock(hashtext('balance:' || b.user_id::text));
    insert into balance_entries (user_id, kind, amount, lot_id, note) values (b.user_id, 'service', -v_more, b.lot_id, left(service_name('courier_extra') || ': ' || s.what, 300)) returning id into v_entry;
    v_pay := 'balance:' || v_entry;
  end if;
  perform service_paid(s.id, v_pay, v_more);
  update courier_bookings set extra_said = round(p_total, 2) where id = p_id;
  perform queue_notice(b.user_id, 'account', 'The courier charged ' || billing_money(v_more) || ' more', courier_ref(b.id) || ', ' || b.route || ': ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end
    || ' It''s what the courier charged us, and it''s ' || case when v_pay like 'account:%' then 'on your next monthly invoice.' else 'come off your balance.' end || ' If you don''t think it''s right, tell us on the booking and we''ll check it with them.',
    '/account/couriers/' || b.id, 'courier-extra:' || s.id);
end $$;

-- Something a person has to look at: in the queue once, until it's dealt with.
create or replace function public.courier_trouble(p_id bigint, p_what text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update courier_bookings set trouble = p_what, trouble_at = now(), trouble_note = left(p_note, 500), dealt_at = null, dealt_by = null, dealt_note = null
   where id = p_id and (trouble is null or dealt_at is not null or trouble_note is distinct from left(p_note, 500));
end $$;

-- When to look at it again: for its number, from the morning it's picked up, on its way, and for a while after it's there (a courier can
-- charge more weeks later).
create or replace function public.courier_next(b public.courier_bookings) returns timestamptz
language sql stable set search_path = public as $$
  select case b.status
    when 'booked' then case
      when b.number is null and b.booked_at > now() - interval '6 hours' then now() + interval '10 minutes'
      when b.cancel_asked_at is not null then now() + interval '30 minutes'
      else greatest(now() + interval '1 hour', (b.day + coalesce(b.day_from, '08:00')::time) at time zone state_tz(b.send_from->>'state')) end
    when 'collected' then case when b.collected_at < now() - interval '45 days' then null else now() + case when b.state = 'out' then interval '1 hour' else interval '2 hours' end end
    when 'delivered' then case when b.delivered_at > now() - interval '3 days' then b.delivered_at + interval '3 days 1 minute' when b.delivered_at > now() - interval '14 days' then b.delivered_at + interval '14 days 1 minute'
                               when b.delivered_at > now() - interval '40 days' then b.delivered_at + interval '40 days 1 minute' end end
$$;

-- What the courier company answered. { booked: true, number }; { draft: true } (it isn't booked, and they've asked to cancel it since: given
-- back); { refused: words } (it can't take it: given back); { problem: words } (no
-- answer: tried again); { cancelled: true | false | null } (done, too late, or they're looking at it); or { progress: { state, number, said,
-- events, extra, extra_why } }.
create or replace function public.courier_record(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; g jsonb := case when jsonb_typeof(p->'progress') = 'object' then p->'progress' end; v_state text; v_words text; v_lim jsonb := courier_limits(); i record;
begin
  select * into b from courier_bookings where id = p_id for update;
  if not found or b.status not in ('waiting', 'booked', 'collected', 'delivered') then return null; end if;
  update courier_bookings set lease_until = null, checked_at = now(), supplier = coalesce(nullif(left(p->>'supplier', 60), ''), supplier) where id = p_id;
  if b.status = 'waiting' then
    if (p->>'booked')::boolean then
      update courier_bookings set status = 'booked', booked_at = now(), number = coalesce(nullif(left(btrim(p->>'number'), 60), ''), number), problem = null, state = 'booked', tries = 0 where id = p_id returning * into b;
      -- asked to cancel it while it was being booked: straight on to that
      update courier_bookings set next_at = case when b.cancel_asked_at is not null then now() else courier_next(b) end where id = p_id;
      perform queue_notice(b.user_id, 'account', 'Courier booked for ' || to_char(b.day, 'FMDay FMDD FMMonth'), b.carrier || ' picks it up from ' || (b.send_from->>'line1') || ', ' || (b.send_from->>'suburb') || ' on ' || courier_when(b) || '. '
        || case when b.role = 'buyer' then 'We''ve told the seller, and given them its label.' when b.print then 'Print its label, stick it on, and leave it where the driver can find it.' else 'Write ' || coalesce(b.number, courier_ref(b.id)) || ' on it, and leave it where the driver can find it.' end,
        '/account/couriers/' || b.id, 'courier-booked:' || b.id);
      if b.role = 'buyer' then
        select l.seller_id, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id;
        perform queue_notice(i.seller_id, 'account', 'Your buyer''s sending a courier for the ' || i.title, b.carrier || ' picks it up on ' || courier_when(b) || '. Have it packed and where the driver can find it, with its label on: the label''s with the sale, in My listings.',
          '/sell/dashboard', 'courier-coming:' || b.id);
      end if;
    elsif coalesce(p->>'refused', '') <> '' then
      perform courier_failed(p_id, left(p->>'refused', 240));
    elsif b.cancel_asked_at is not null and (b.reference is null or (p->>'draft')::boolean) then
      perform courier_cancelled(p_id, coalesce(b.cancel_why, 'You cancelled it before it was booked'));
    elsif b.tries >= (v_lim->>'tries')::int then
      perform courier_failed(p_id, 'The courier company didn''t answer');
      -- it might have been booked all the same: a person asks them
      if b.reference is not null then perform courier_trouble(p_id, 'problem', 'The courier company never answered when we booked it. Check with them that it isn''t booked (' || b.reference || ').'); end if;
    else
      update courier_bookings set problem = coalesce(nullif(left(p->>'problem', 300), ''), 'No answer'), next_at = now() + make_interval(mins => (array[1, 3, 10, 20])[least(greatest(b.tries, 1), 4)]) where id = p_id;
    end if;
  elsif p ? 'cancelled' then
    if (p->>'cancelled')::boolean then perform courier_cancelled(p_id, coalesce(b.cancel_why, 'You cancelled the courier'));
    elsif jsonb_typeof(p->'cancelled') = 'boolean' then
      update courier_bookings set cancel_asked_at = null, cancel_sent_at = null, problem = 'It was too late to cancel it' where id = p_id returning * into b;
      update courier_bookings set next_at = courier_next(b) where id = p_id;
      perform queue_notice(b.user_id, 'account', 'It was too late to cancel the courier', courier_ref(b.id) || ', ' || b.route || ': ' || b.carrier || ' says it''s already on its way to pick it up.' || case when b.cancel_why = 'The sale was cancelled' and b.role = 'seller' then ' The sale was cancelled, so don''t hand it over.' else '' end,
        '/account/couriers/' || b.id, 'courier-kept:' || b.id);
      if b.role = 'buyer' and b.cancel_why = 'The sale was cancelled' then
        select l.seller_id, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id;
        perform queue_notice(i.seller_id, 'account', 'A courier may still come for the ' || i.title, 'The sale was cancelled, and it was too late to cancel the courier your buyer booked for ' || to_char(b.day, 'FMDay FMDD FMMonth') || '. Don''t hand it over.', '/sell/dashboard', 'courier-refuse:' || b.id);
      end if;
    else
      -- they're looking at it: asked again in a while, and a person after a day
      update courier_bookings set cancel_sent_at = coalesce(cancel_sent_at, now()), next_at = now() + interval '2 hours' where id = p_id;
      if b.cancel_asked_at < now() - interval '1 day' then perform courier_trouble(p_id, 'cancel', 'They asked to cancel it, and the courier company hasn''t said whether it is.'); end if;
    end if;
  elsif g is not null then
    v_state := g->>'state'; v_words := nullif(left(btrim(coalesce(g->>'said', '')), 300), '');
    if v_state = 'cancelled' then
      if b.status = 'booked' then perform courier_cancelled(p_id, case when b.cancel_asked_at is not null then coalesce(b.cancel_why, 'You cancelled the courier') else 'The courier company cancelled it' end); end if;
      return jsonb_build_object('status', (select status from courier_bookings where id = p_id));
    end if;
    update courier_bookings set number = coalesce(nullif(left(btrim(g->>'number'), 60), ''), number), said = coalesce(v_words, said), problem = null,
        events = case when jsonb_typeof(g->'events') = 'array' then (select coalesce(jsonb_agg(jsonb_build_object('at', e->>'at', 'what', left(e->>'what', 200)) order by e->>'at' desc nulls last), '[]'::jsonb)
                   from (select e from jsonb_array_elements(g->'events') e where coalesce(e->>'what', '') <> '' order by e->>'at' desc nulls last limit 30) z) else events end,
        state = case when v_state in ('booked', 'collected', 'moving', 'out', 'delivered', 'problem') then v_state else state end where id = p_id returning * into b;
    if b.status = 'booked' and v_state in ('collected', 'moving', 'out', 'delivered') then perform courier_collected(p_id); end if;
    if v_state = 'delivered' then
      update courier_bookings c set status = 'delivered', delivered_at = courier_scanned(c, true) where id = p_id and status = 'collected' returning * into b;
      if found then
        perform queue_notice(b.user_id, 'account', 'Delivered: ' || b.contents, courier_ref(b.id) || ', ' || b.route || ': ' || b.carrier || ' says it''s been delivered.', '/account/couriers/' || b.id, 'courier-delivered:' || b.id);
        if b.role = 'seller' then
          select inv.buyer_id, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id;
          perform queue_notice(i.buyer_id, 'account', 'Delivered: the ' || i.title, b.carrier || ' says it''s been delivered to the address you gave. If you can''t find it, check with whoever''s home, then ask the seller.', '/account/invoices/' || b.invoice_id, 'courier-arrived:' || b.id);
        end if;
      end if;
    elsif v_state = 'problem' and (b.trouble is distinct from 'problem' or b.trouble_note is distinct from coalesce(v_words, 'The courier has reported a problem')) then
      perform courier_trouble(p_id, 'problem', coalesce(v_words, 'The courier has reported a problem'));
      perform queue_notice(b.user_id, 'account', 'The courier''s had a problem', courier_ref(b.id) || ', ' || b.route || ': ' || coalesce(v_words, b.carrier || ' has reported a problem') || case when coalesce(v_words, '') ~ '[.!?]$' then '' else '.' end || ' We''re looking into it, and we''ll be in touch if there''s something you can do.',
        '/account/couriers/' || b.id, 'courier-problem:' || b.id || ':' || md5(coalesce(v_words, '')));
    end if;
    if jsonb_typeof(g->'extra') = 'number' then perform courier_extra(p_id, (g->>'extra')::numeric, g->>'extra_why'); end if;
    select * into b from courier_bookings where id = p_id;
    -- nobody's scanned it by the end of the business day after it was due: they may never have come
    if b.status = 'booked' and b.trouble is null and now() > ((ship_add_days(b.day, 1, b.send_from->>'state') + time '18:00') at time zone state_tz(b.send_from->>'state')) then
      perform courier_trouble(p_id, 'missed', 'The courier hasn''t scanned it since it was due to be picked up on ' || to_char(b.day, 'FMDay FMDD FMMonth') || '.');
      perform queue_notice(b.user_id, 'account', 'Has the courier been?', courier_ref(b.id) || ', ' || b.route || ': ' || b.carrier || ' hasn''t scanned it since it was due to be picked up on ' || to_char(b.day, 'FMDay FMDD FMMonth') || case when b.role = 'buyer' then '. Ask the seller if it''s still there, and if it is, tell us on the booking.' else '. If it''s still with you, tell us on the booking.' end, '/account/couriers/' || b.id, 'courier-missed:' || b.id);
    end if;
    if b.status = 'collected' and b.collected_at < now() - interval '45 days' and b.trouble is null then perform courier_trouble(p_id, 'problem', 'No news of it for 45 days.'); end if;
    update courier_bookings set next_at = courier_next(b) where id = p_id;
  else
    update courier_bookings set problem = coalesce(nullif(left(p->>'problem', 300), ''), 'No answer'), next_at = now() + interval '30 minutes' where id = p_id;
  end if;
  return jsonb_build_object('status', (select status from courier_bookings where id = p_id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What each side sees, and what they can do
-- ---------------------------------------------------------------------------------------------------------------------
-- Its day has gone by, and nobody's scanned it.
create or replace function public.courier_missed(b public.courier_bookings) returns boolean language sql stable set search_path = public as $$
  select b.status = 'booked' and b.day < (now() at time zone state_tz(b.send_from->>'state'))::date
$$;
-- Where it is, in words: { title, line, tone (wait | good | bad | off) }. Said here once, for the website, both apps and either side.
create or replace function public.courier_said(b public.courier_bookings, p_mine boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_title text; v_line text; v_tone text := 'wait'; v_a date; v_z date; v_due text; v_ends text := '[.!?]$';
begin
  if b.days_min is not null then
    v_a := ship_add_days(b.day, b.days_min, b.send_to->>'state'); v_z := ship_add_days(b.day, coalesce(b.days_max, b.days_min), b.send_to->>'state');
    v_due := case when v_a = v_z then ' It should arrive on ' || to_char(v_a, 'FMDay FMDD FMMonth') || '.' else ' It should arrive between ' || to_char(v_a, 'FMDay FMDD FMMonth') || ' and ' || to_char(v_z, 'FMDay FMDD FMMonth') || '.' end;
  end if;
  if b.status = 'waiting' then
    v_title := case when b.cancel_asked_at is null then 'Booking your courier' else 'Cancelling' end; v_line := case when b.cancel_asked_at is null then 'We''re booking it with ' || b.carrier || ' now.' else 'It''s being cancelled.' end;
  elsif b.status = 'booked' then
    v_title := case when b.cancel_asked_at is null or not p_mine then 'Courier booked' else 'Cancelling' end;
    v_line := case when b.cancel_asked_at is not null and p_mine then 'We''ve asked ' || b.carrier || ' to cancel it. ' || case when exists (select 1 from service_sales s where s.id = b.sale_id and s.status = 'refunded') then 'What you paid is going back the way you paid it.' else 'Your money comes back once they have.' end 
              when courier_missed(b) then b.carrier || ' was due to pick it up on ' || to_char(b.day, 'FMDay FMDD FMMonth') || ', and hasn''t scanned it yet.' else b.carrier || ' picks it up on ' || courier_when(b) || '.' || coalesce(v_due, '') end;
  elsif b.status = 'collected' then
    v_title := case b.state when 'out' then 'Out for delivery' when 'problem' then 'The courier''s had a problem' else 'On its way' end;
    v_line := case b.state when 'out' then b.carrier || ' is out delivering it now.' when 'problem' then coalesce(b.said, b.carrier || ' has reported a problem') || case when coalesce(b.said, '') ~ v_ends then '' else '.' end || ' We''re looking into it.'
              else b.carrier || ' picked it up on ' || to_char(b.collected_at at time zone state_tz(b.send_from->>'state'), 'FMDay FMDD FMMonth') || '.' || coalesce(v_due, '') end;
    v_tone := case b.state when 'problem' then 'bad' else 'good' end;
  elsif b.status = 'delivered' then
    v_title := 'Delivered'; v_tone := 'good'; v_line := b.carrier || ' delivered it on ' || to_char(b.delivered_at at time zone state_tz(b.send_to->>'state'), 'FMDay FMDD FMMonth') || '.';
  elsif b.status = 'cancelled' then
    v_title := 'Cancelled'; v_tone := 'off'; v_line := coalesce(b.problem, 'It was cancelled') || case when coalesce(b.problem, '') ~ v_ends then '' else '.' end || ' What you paid is going back the way you paid it.';
  else
    v_title := 'Not booked'; v_tone := 'bad'; v_line := coalesce(b.problem, 'We couldn''t book it') || case when coalesce(b.problem, '') ~ v_ends then '' else '.' end || ' What you paid is going back the way you paid it.';
  end if;
  return jsonb_build_object('title', v_title, 'line', v_line, 'tone', v_tone);
end $$;

-- One, as the member who booked it sees it (all of it), or the other side of the sale it's for (where it is, never what it cost).
create or replace function public.courier_doc(b public.courier_bookings, p_mine boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb; i record;
begin
  v := courier_said(b, p_mine) || jsonb_build_object('id', b.id, 'ref', courier_ref(b.id), 'mine', p_mine, 'role', b.role, 'status', b.status, 'state', b.state, 'said', b.said, 'events', b.events, 'carrier', b.carrier, 'service', b.service, 'signed', b.signed,
    'number', b.number, 'day', b.day, 'day_from', b.day_from, 'day_to', b.day_to, 'route', b.route, 'contents', b.contents, 'parcel', b.parcel, 'print', b.print,
    'arrive', case when b.days_min is not null then jsonb_build_array(ship_add_days(b.day, b.days_min, b.send_to->>'state'), ship_add_days(b.day, coalesce(b.days_max, b.days_min), b.send_to->>'state')) end,
    'collected_day', (b.collected_at at time zone state_tz(b.send_from->>'state'))::date, 'delivered_day', (b.delivered_at at time zone state_tz(b.send_to->>'state'))::date,
    -- its label, for whoever's handing it over, until the courier has it
    'label', b.print and b.status = 'booked' and (p_mine or b.role = 'buyer'), 'missed', courier_missed(b));
  if not p_mine then return v; end if;
  select inv.id, inv.ref, l.id lot, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id;
  return v || jsonb_build_object('from', b.send_from, 'to', b.send_to, 'note', b.note, 'price', b.price, 'extra', b.extra_said, 'problem', b.problem, 'made_at', b.made_at,
    'sale', (select service_doc(s) from service_sales s where s.id = b.sale_id), 'invoice', i.id, 'invoice_ref', i.ref, 'lot', i.lot, 'listing', i.title,
    'can_cancel', b.status in ('waiting', 'booked') and b.cancel_asked_at is null, 'cancelling', b.cancel_asked_at is not null and b.status in ('waiting', 'booked'),
    'asked', case when b.trouble = 'help' and b.dealt_at is null then b.trouble_note end, 'answer', case when b.trouble is not null then b.dealt_note end,
    -- what they can say is wrong with it
    'can_ask', b.status in ('booked', 'collected', 'delivered') and not coalesce(b.trouble = 'help' and b.dealt_at is null, false) and coalesce(b.delivered_at, now()) > now() - interval '60 days');
end $$;

create or replace function public.my_couriers() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(courier_doc(b, true) order by b.made_at desc, b.id desc), '[]'::jsonb)
    from (select * from courier_bookings where user_id = (select auth.uid()) and status <> 'unpaid' order by made_at desc, id desc limit 100) b
$$;
-- Whether they've ever booked one: My Tyrebiter's menu has them for good once they have.
create or replace function public.my_couriers_any() returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from courier_bookings where user_id = (select auth.uid()) and status <> 'unpaid') $$;
create or replace function public.my_courier(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b courier_bookings%rowtype; me uuid := (select auth.uid());
begin
  select * into b from courier_bookings where id = p_id and status <> 'unpaid';
  if not found then return null; end if;
  if b.user_id = me or auth.role() = 'service_role' then return courier_doc(b, true); end if;
  if b.status in ('waiting', 'cancelled', 'failed') or not exists (select 1 from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id and me in (inv.buyer_id, l.seller_id)) then return null; end if;
  return courier_doc(b, false);
end $$;
-- The one a sale's side sees with it (sale_contacts()): the newest; the other side's only once it's booked.
create or replace function public.courier_on_sale(p_invoice uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select courier_doc(b, b.user_id is not distinct from (select auth.uid()))
    from courier_bookings b where b.invoice_id = p_invoice and b.status <> 'unpaid' and (b.user_id = (select auth.uid()) or b.status in ('booked', 'collected', 'delivered'))
   order by b.made_at desc, b.id desc limit 1
$$;
-- What a courier can do for a sale now, for whoever's looking at it: 'book' (its seller sends it, or its buyer has it picked up, for a
-- month), 'price' (a seller who's still to say what shipping costs), or nothing. Parts and gear only: no courier carries a car.
create or replace function public.courier_can(p_invoice uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
      when inv.pay_method <> 'direct' or inv.status = 'cancelled' or not (l.category = any (parts_categories())) or courier_why_off() is not null then null
      when exists (select 1 from courier_bookings b where b.invoice_id = inv.id and b.status in ('waiting', 'booked', 'collected')) then null
      when l.seller_id = (select auth.uid()) and inv.ship_to is not null and inv.delivery->>'kind' in ('free', 'ship', 'combine', 'later') then
        case when inv.status = 'paid' and inv.sent_at is null then 'book' when inv.status <> 'paid' and inv.delivery->>'kind' = 'later' then 'price' end
      when inv.buyer_id = (select auth.uid()) and inv.status = 'paid' and coalesce(inv.delivery->>'kind', 'pickup') = 'pickup' and inv.balance_paid_at > now() - interval '30 days'
        and not exists (select 1 from courier_bookings b where b.invoice_id = inv.id and b.status = 'delivered') then 'book' end
    from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice
$$;
-- Whose label they can have: the courier company's reference, for the member who booked it or a seller whose buyer did.
create or replace function public.courier_label(p_id bigint) returns text
language sql stable security definer set search_path = public as $$
  select b.reference from courier_bookings b where b.id = p_id and b.status = 'booked' and b.print and b.reference is not null
     and (b.user_id = (select auth.uid()) or (b.role = 'buyer' and exists (select 1 from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id and l.seller_id = (select auth.uid()))))
$$;

-- Until the courier has it: done here at once while it isn't booked yet, else asked of the courier company (the API's told to).
create or replace function public.courier_cancel(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype;
begin
  select * into b from courier_bookings where id = p_id and user_id = auth.uid() and status <> 'unpaid' for update;
  if auth.uid() is null or not found then raise exception 'courier:we couldn''t find that booking'; end if;
  if b.status in ('collected', 'delivered') then raise exception 'courier:the courier already has it, so it can''t be cancelled'; end if;
  if b.status in ('cancelled', 'failed') then return courier_doc(b, true); end if;
  if b.status = 'waiting' and b.reference is null and (b.lease_until is null or b.lease_until < now()) then
    perform courier_cancelled(p_id, 'You cancelled it before it was booked');
  elsif b.cancel_asked_at is null then
    update courier_bookings set cancel_asked_at = now(), next_at = least(next_at, now()) where id = p_id;
  end if;
  select * into b from courier_bookings where id = p_id;
  return courier_doc(b, true);
end $$;

-- The sale it's for was cancelled before the courier had it: the courier is too, and given back in full. Whoever booked it's told.
create or replace function public.courier_sale_cancelled() returns trigger
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; v_title text; v_why text := 'The sale was cancelled';
begin
  select title into v_title from lots where id = new.lot_id;
  for b in select * from courier_bookings where invoice_id = new.id and status in ('waiting', 'booked') and cancel_asked_at is null order by id for update loop
    update courier_bookings set cancel_why = v_why where id = b.id;
    if b.status = 'waiting' and b.reference is null and (b.lease_until is null or b.lease_until < now()) then perform courier_cancelled(b.id, v_why);
    else update courier_bookings set cancel_asked_at = now(), next_at = least(next_at, now()) where id = b.id; end if;
    perform queue_notice(b.user_id, 'account', 'We''re cancelling your courier', courier_ref(b.id) || ', ' || b.route || ': the sale of the ' || v_title || ' was cancelled, so its courier is too. What you paid for it goes back the way you paid it.',
      '/account/couriers/' || b.id, 'courier-sale-off:' || b.id);
  end loop;
  return null;
end $$;
drop trigger if exists zz_invoices_courier on public.invoices;
create trigger zz_invoices_courier after update of status on public.invoices for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled') execute function courier_sale_cancelled();

-- The morning it's picked up, to whoever's handing it over, when it was booked before then: a courier who finds nothing there can charge for
-- the trip. From 7 am on the clock where it is, once.
create or replace function public.courier_reminders(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; n int := 0; v_at timestamp; i record;
begin
  for b in select * from courier_bookings where status = 'booked' and reminded_at is null and day <= (p_now at time zone 'Australia/Sydney')::date order by day, id limit 500 for update skip locked loop
    v_at := p_now at time zone state_tz(b.send_from->>'state');
    continue when b.day > v_at::date or (b.day = v_at::date and v_at::time < time '07:00');
    update courier_bookings set reminded_at = p_now where id = b.id;
    continue when b.day < v_at::date or b.cancel_asked_at is not null or (b.booked_at at time zone state_tz(b.send_from->>'state'))::date >= b.day;
    select l.seller_id, l.title into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = b.invoice_id;
    perform queue_notice(case when b.role = 'buyer' then i.seller_id else b.user_id end, 'account', 'The courier comes today: ' || coalesce(i.title, b.contents),
      b.carrier || ' picks it up ' || coalesce('between ' || courier_hour(b.day_from) || ' and ' || courier_hour(b.day_to), 'today') || '. Have it packed and where the driver can find it, '
        || case when b.print then 'with its label on' else 'with ' || coalesce(b.number, courier_ref(b.id)) || ' written on it' end || '. '
        || case when b.role = 'buyer' then 'If it isn''t there, your buyer can be charged for the trip.' else 'If it isn''t there, the courier can charge for the trip, and that comes off your balance.' end,
      case when b.role = 'buyer' then '/sell/dashboard' else '/account/couriers/' || b.id end, 'courier-today:' || b.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Something's wrong with it: to our team, who ask the courier. COURIER_HELP in src/lib/courier.ts.
create or replace function public.courier_help(p_id bigint, p_reason text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; v text := btrim(regexp_replace(translate(coalesce(p_note, ''), '<>', ''), '\s+', ' ', 'g'));
begin
  select * into b from courier_bookings where id = p_id and user_id = auth.uid() and status <> 'unpaid' for update;
  if auth.uid() is null or not found then raise exception 'courier:we couldn''t find that booking'; end if;
  if b.status not in ('booked', 'collected', 'delivered') or coalesce(b.delivered_at, now()) < now() - interval '60 days' then raise exception 'courier:contact us about this one'; end if;
  if b.trouble = 'help' and b.dealt_at is null then raise exception 'courier:you''ve told us already, and we''re looking into it'; end if;
  if coalesce(p_reason, '') not in ('missed', 'late', 'damaged', 'price', 'other') then raise exception 'courier:choose what''s wrong'; end if;
  if char_length(v) > 400 or (p_reason in ('damaged', 'price', 'other') and char_length(v) < 5) then raise exception 'courier:say what''s happened, in 5 to 400 letters'; end if;
  update courier_bookings set trouble = 'help', trouble_at = now(), dealt_at = null, dealt_by = null, dealt_note = null,
      trouble_note = case p_reason when 'missed' then 'The courier didn''t come' when 'late' then 'It hasn''t arrived' when 'damaged' then 'It arrived damaged' when 'price' then 'I don''t agree with an extra charge' else 'Something else' end
        || case when v <> '' then ': ' || v else '' end where id = p_id returning * into b;
  perform queue_staff_email(b.lot_id, 'A courier booking needs a hand: ' || courier_ref(b.id), b.route || ', with ' || b.carrier || '. ' || b.trouble_note, '/admin/couriers?id=' || b.id, 'courier-help:' || b.id || ':' || extract(epoch from now())::bigint);
  return courier_doc(b, true);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Our team: what goes on top, how it's going, and the ones that need a hand
-- ---------------------------------------------------------------------------------------------------------------------
-- What a courier that charges us $10, $20 and $50 costs a member, and what's left of it after GST and Stripe's fee on a card.
create or replace function public.admin_couriers(p_show text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_set jsonb; v_mark jsonb;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select value into v_set from settings where key = 'couriers';
  select value || jsonb_build_object('at', at) into v_mark from health_marks where key = 'courier';
  return jsonb_build_object('on', courier_why_off() is null, 'why_off', courier_why_off(), 'wanted', coalesce((v_set->>'on')::boolean, true), 'percent', v_set->'percent', 'least', v_set->'least', 'limits', courier_limits(),
    'mark', v_mark, 'examples', (select jsonb_agg(jsonb_build_object('cost', c, 'price', courier_price(c)) order by c) from unnest(array[10, 20, 50]::numeric[]) c),
    'months', (select jsonb_agg(jsonb_build_object('month', to_char(m.f at time zone 'Australia/Brisbane', 'YYYY-MM'), 'n', x.n, 'paid', x.paid, 'cost', x.cost, 'back', x.back) order by m.f desc)
      from (select (brisbane_month(now()) - make_interval(months => g))::date::timestamp at time zone 'Australia/Brisbane' f, (brisbane_month(now()) - make_interval(months => g - 1))::date::timestamp at time zone 'Australia/Brisbane' t from generate_series(0, 2) g) m,
           lateral (select count(*) filter (where b.status in ('booked', 'collected', 'delivered')) n, coalesce(sum(b.price) filter (where b.status in ('booked', 'collected', 'delivered')), 0) paid,
                      coalesce(sum(b.cost) filter (where b.status in ('booked', 'collected', 'delivered')), 0) cost, count(*) filter (where b.status in ('failed', 'cancelled')) back
                      from courier_bookings b join service_sales s on s.id = b.sale_id where s.paid_at >= m.f and s.paid_at < m.t) x),
    'counts', (select jsonb_build_object('trouble', count(*) filter (where trouble is not null and dealt_at is null), 'waiting', count(*) filter (where status = 'waiting'), 'way', count(*) filter (where status in ('booked', 'collected')), 'all', count(*) filter (where status <> 'unpaid')) from courier_bookings),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'ref', courier_ref(b.id), 'route', b.route, 'contents', b.contents, 'carrier', b.carrier, 'status', b.status, 'state', b.state, 'day', b.day, 'price', b.price, 'cost', b.cost,
          'trouble', case when b.dealt_at is null then b.trouble end, 'trouble_note', case when b.dealt_at is null then b.trouble_note end, 'problem', b.problem, 'at', b.made_at, 'user', b.user_id, 'who', nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '')) order by b.trouble_at nulls last, b.made_at desc), '[]'::jsonb)
      from (select * from courier_bookings where status <> 'unpaid' and case p_show when 'trouble' then trouble is not null and dealt_at is null when 'way' then status in ('waiting', 'booked', 'collected') else true end
             order by (trouble is null or dealt_at is not null), made_at desc limit 60) b join profiles p on p.id = b.user_id));
end $$;
create or replace function public.admin_courier(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b courier_bookings%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into b from courier_bookings where id = p_id and status <> 'unpaid';
  if not found then return null; end if;
  return courier_doc(b, true) || jsonb_build_object('user', b.user_id, 'who', (select nullif(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '') from profiles where id = b.user_id), 'cost', b.cost, 'charged', b.extra, 'supplier', b.supplier, 'reference', b.reference,
    'checked_at', b.checked_at, 'next_at', b.next_at, 'trouble', b.trouble, 'trouble_note', b.trouble_note, 'trouble_at', b.trouble_at, 'dealt_at', b.dealt_at, 'dealt_note', b.dealt_note, 'dealt_by', (select first_name from profiles where id = b.dealt_by),
    'refund', fee_refund_of('service', b.sale_id));
end $$;
-- Whether they're on, and what goes on top: never so little that a card payment costs us more than we made.
create or replace function public.admin_courier_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; l jsonb := courier_limits();
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select value into v from settings where key = 'couriers' for update;
  if p ? 'on' then
    if jsonb_typeof(p->'on') <> 'boolean' then raise exception 'courier:say whether couriers are on or off'; end if;
    v := v || jsonb_build_object('on', p->'on');
  end if;
  if p ? 'percent' then
    if jsonb_typeof(p->'percent') <> 'number' or (p->>'percent')::numeric < (l->>'percentLeast')::numeric or (p->>'percent')::numeric > (l->>'percentMost')::numeric or (p->>'percent')::numeric <> round((p->>'percent')::numeric, 1) then
      raise exception 'courier:enter from 7 to 50 per cent: any less, and a card payment can cost us more than we make';
    end if;
    v := v || jsonb_build_object('percent', trim_scale((p->>'percent')::numeric));
  end if;
  if p ? 'least' then
    if jsonb_typeof(p->'least') <> 'number' or (p->>'least')::numeric < (l->>'leastLeast')::numeric or (p->>'least')::numeric > (l->>'leastMost')::numeric or (p->>'least')::numeric <> round((p->>'least')::numeric, 2) then
      raise exception 'courier:enter from $1 to $20: any less, and a card payment can cost us more than we make';
    end if;
    v := v || jsonb_build_object('least', trim_scale((p->>'least')::numeric));
  end if;
  update settings set value = v where key = 'couriers';
  return admin_couriers(null);
end $$;
-- 'dealt' with what was done (the member sees it with their booking); 'refund' gives back what's left of what they paid; 'extra' passes on
-- a charge that was held for a person to look at, 'waive' doesn't.
create or replace function public.admin_courier_do(p_id bigint, p_do text, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b courier_bookings%rowtype; v text := btrim(coalesce(p_note, '')); v_more numeric; s service_sales%rowtype; v_entry bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v) < 5 or char_length(v) > 300 then raise exception 'reason_needed'; end if;
  select * into b from courier_bookings where id = p_id and status <> 'unpaid' for update;
  if not found then raise exception 'courier:we couldn''t find that booking'; end if;
  v_more := b.extra - b.extra_said;
  if p_do = 'refund' then
    if service_refund(b.sale_id, v) is null then raise exception 'courier:there''s nothing left of it to give back'; end if;
    -- one the courier never had is cancelled with it, so another can be booked
    if b.status = 'waiting' and b.reference is null and (b.lease_until is null or b.lease_until < now()) then perform courier_cancelled(p_id, v);
    elsif b.status in ('waiting', 'booked') then update courier_bookings set cancel_asked_at = coalesce(cancel_asked_at, now()), cancel_why = left(v, 120), next_at = least(next_at, now()) where id = p_id; end if;
  elsif p_do in ('extra', 'waive') then
    if v_more <= 0 then raise exception 'courier:there''s no charge waiting on this one'; end if;
    if p_do = 'extra' then
      insert into service_sales (kind, user_id, lot_id, what, amount, gst) values ('courier_extra', b.user_id, b.lot_id, left(b.route || ', with ' || b.carrier || ' (' || courier_ref(b.id) || ')', 200), v_more, round(v_more / 11, 2)) returning * into s;
      perform pg_advisory_xact_lock(hashtext('balance:' || b.user_id::text));
      insert into balance_entries (user_id, kind, amount, lot_id, note) values (b.user_id, 'service', -v_more, b.lot_id, left(service_name('courier_extra') || ': ' || s.what, 300)) returning id into v_entry;
      perform service_paid(s.id, 'balance:' || v_entry, v_more);
      perform queue_notice(b.user_id, 'account', 'The courier charged ' || billing_money(v_more) || ' more', courier_ref(b.id) || ', ' || b.route || ': ' || v || case when v ~ '[.!?]$' then '' else '.' end || ' It''s what the courier charged us, and it''s come off your balance.', '/account/couriers/' || b.id, 'courier-extra:' || s.id);
    end if;
    update courier_bookings set extra_said = extra where id = p_id;
  elsif p_do <> 'dealt' then
    raise exception 'courier:choose what to do';
  elsif b.trouble is null or b.dealt_at is not null then
    raise exception 'courier:that one''s been dealt with already';
  end if;
  update courier_bookings set dealt_at = now(), dealt_by = auth.uid(), dealt_note = v where id = p_id and trouble is not null and dealt_at is null;
  if found and b.trouble = 'help' then
    perform queue_notice(b.user_id, 'account', 'About your courier booking ' || courier_ref(b.id), v || case when v ~ '[.!?]$' then '' else '.' end, '/account/couriers/' || b.id, 'courier-dealt:' || b.id || ':' || extract(epoch from now())::bigint);
  end if;
  return admin_courier(p_id);
end $$;

-- What of a sale here is ours: all of a check or report before GST; of a courier, only what's on top of the courier's own price (its
-- extra charges are passed on as they are).
create or replace function public.service_income(s public.service_sales) returns numeric
language sql stable security definer set search_path = public as $$
  select case s.kind when 'courier' then coalesce((select round((b.price - b.cost) / 1.1, 2) from courier_bookings b where b.sale_id = s.id), 0) when 'courier_extra' then 0 else s.amount - s.gst end
$$;

-- The API's clock says whether a courier company's connected, and Site health reads how it's going. With none, one that's been paid for a
-- day and never booked is given back.
create or replace function public.courier_mark(p_ready boolean, p_supplier text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb; late record;
begin
  if not coalesce(p_ready, false) then
    for late in select id from courier_bookings where status = 'waiting' and made_at < now() - interval '1 day' order by id limit 20 loop
      perform courier_failed(late.id, 'No courier company was connected');
    end loop;
  end if;
  v := jsonb_build_object('ready', coalesce(p_ready, false), 'supplier', p_supplier, 'waiting', (select count(*) from courier_bookings where status = 'waiting'),
    'oldest', coalesce((select floor(extract(epoch from now() - min(s.paid_at)))::bigint from courier_bookings b join service_sales s on s.id = b.sale_id where b.status = 'waiting'), 0),
    'late', (select count(*) from courier_bookings where status in ('booked', 'collected') and next_at < now() - interval '3 hours'),
    'done', (select count(*) from courier_bookings where booked_at > now() - interval '24 hours'),
    'failed', (select count(*) from courier_bookings b join service_sales s on s.id = b.sale_id where b.status = 'failed' and s.paid_at > now() - interval '24 hours'),
    'problem', (select problem from courier_bookings where problem is not null and status in ('waiting', 'failed') and made_at > now() - interval '24 hours' order by made_at desc limit 1));
  insert into health_marks (key, at, value) values ('courier', now(), v) on conflict (key) do update set at = excluded.at, value = excluded.value;
  v := v || jsonb_build_object('why_off', courier_why_off());
  update health_marks set value = v where key = 'courier';
  return v;
end $$;

-- Prices go after a day and estimates after a month; a booking's names, addresses and numbers a year after it's over; and the booking itself
-- after 7 years, as its payment's record does.
create or replace function public.courier_prune() returns int
language plpgsql security definer set search_path = public as $$
declare n int; v_all int := 0;
begin
  delete from courier_quotes where made_at < now() - interval '1 day'; get diagnostics n = row_count; v_all := v_all + n;
  delete from courier_estimates where made_at < now() - interval '30 days'; get diagnostics n = row_count; v_all := v_all + n;
  update courier_bookings set send_from = send_from - 'name' - 'company' - 'line1' - 'line2' - 'phone', send_to = send_to - 'name' - 'company' - 'line1' - 'line2' - 'phone', note = null, forgotten_at = now()
   where forgotten_at is null and next_at is null and status in ('delivered', 'cancelled', 'failed', 'collected') and coalesce(delivered_at, cancelled_at, collected_at, made_at) < now() - make_interval(months => (courier_limits()->>'keepMonths')::int);
  get diagnostics n = row_count; v_all := v_all + n;
  delete from courier_bookings b using service_sales s where s.id = b.sale_id and s.paid_at < now() - interval '7 years'; get diagnostics n = row_count; v_all := v_all + n;
  return v_all;
end $$;
-- An account that's deleted: its prices, and the names and addresses of what's over (nobody can delete one with a courier on its way).
create or replace function public.courier_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from courier_quotes where user_id = new.id;
  update courier_bookings set send_from = send_from - 'name' - 'company' - 'line1' - 'line2' - 'phone', send_to = send_to - 'name' - 'company' - 'line1' - 'line2' - 'phone', note = null, forgotten_at = now(), next_at = null
   where user_id = new.id and forgotten_at is null and status in ('delivered', 'cancelled', 'failed');
  return null;
end $$;
drop trigger if exists zz_profile_courier_forget on public.profiles;
create trigger zz_profile_courier_forget after update of deleted_at on public.profiles for each row when (old.deleted_at is null and new.deleted_at is not null) execute function courier_forget();

alter table public.queue_claims drop constraint if exists queue_claims_kind_check;
alter table public.queue_claims add constraint queue_claims_kind_check
  check (kind in ('report', 'check', 'background', 'pattern', 'risk', 'chat', 'dispute', 'feedback', 'sale', 'message', 'courier', 'store', 'licence', 'make', 'campaign', 'adcomplaint', 'invoicing', 'cashout', 'apiapp'));

-- The terms say how a booking works (the marketplace terms, section 7; the seller terms, section 6): version 29 December 2026.
update public.settings set value = value || jsonb_build_object('buyer_version', '2026-12-29', 'seller_version', '2026-12-29') where key = 'terms';

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The functions written out again, with only what couriers change
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.pay_service_on_account(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s service_sales%rowtype; v_charge bigint;
begin
  select * into s from service_sales where id = p_id and user_id = v_uid for update;
  if v_uid is null or not found then raise exception 'service_gone'; end if;
  if s.status <> 'started' then raise exception 'service_twice'; end if;
  v_charge := billing_charge(v_uid, 'service', s.amount, service_account(s.kind), service_name(s.kind) || ': ' || s.what, p_lot => s.lot_id);
  return service_paid(p_id, 'account:' || v_charge, s.amount);
end $$;

create or replace function public.ledger_service(s public.service_sales) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_balance boolean := coalesce(s.payment, '') like 'balance:%';
begin
  if s.status = 'started' or coalesce(s.payment, '') like 'account:%' then return null; end if;
  return ledger_post('service', s.id::text, 'paid', s.paid_at, s.user_id, s.lot_id,
    service_name(s.kind) || ' ' || service_ref(s.id) || case when v_balance then ' (from the balance)' else ' (card)' end,
    jsonb_build_array(case when v_balance then ledger_line('2110', s.amount, s.user_id) else ledger_line('1110', s.amount) end,
      ledger_line(service_account(s.kind), -(s.amount - s.gst)), ledger_line('2200', -s.gst)));
end $$;

create or replace function public.service_deliver(s public.service_sales) returns void
language plpgsql security definer set search_path = public as $$
begin
  if s.kind = 'check' then perform background_bought(s.id); end if;
  if s.kind = 'courier' then perform courier_paid(s.id); end if;
  if s.kind = 'report' then update vehicle_reports set status = 'waiting', next_at = now() where sale_id = s.id and status = 'unpaid'; end if;
end $$;

create or replace function public.fee_refund_of(p_kind text, p_fee bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f listing_fees%rowtype; e balance_entries%rowtype; s store_payments%rowtype; t balance_topups%rowtype;
  w balance_withdrawals%rowtype; c billing_charges%rowtype; sv service_sales%rowtype; v_kind text := p_kind; v_id bigint := p_fee;
  v_user uuid; v_amount numeric; v_gst numeric; v_how text; v_intent text; v_lot bigint; v_store bigint; v_sale uuid;
  v_what text; v_at timestamptz; v_ref text; v_done numeric := 0; v_done_gst numeric := 0; v_old boolean := false;
begin
  if p_kind is null or p_fee is null then return null; end if;
  if v_kind = 'listing_fee' then
    select * into f from listing_fees where id = v_id;
    if not found or f.kind <> 'fee' or f.amount <= 0 then return null; end if;
    if coalesce(f.stripe_payment_intent, '') like 'account:%' then
      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(f.stripe_payment_intent, 9), '[^0-9]', '', 'g'), '')::bigint;
    end if;
  elsif v_kind = 'service' then
    select * into sv from service_sales where id = v_id;
    if not found or sv.status = 'started' then return null; end if;
    if sv.payment like 'account:%' then
      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(sv.payment, 9), '[^0-9]', '', 'g'), '')::bigint;
    end if;
  elsif v_kind = 'store' then
    select * into s from store_payments where id = v_id;
    if not found or s.amount <= 0 then return null; end if;
    if coalesce(s.stripe_invoice, '') like 'account:%' then
      v_kind := 'billing'; v_id := nullif(regexp_replace(substr(s.stripe_invoice, 9), '[^0-9]', '', 'g'), '')::bigint;
    end if;
  end if;

  if v_kind = 'listing_fee' then
    v_user := f.seller_id; v_amount := f.amount; v_gst := f.gst; v_lot := f.lot_id; v_at := f.paid_at;
    v_how := case when coalesce(f.stripe_payment_intent, '') like 'balance:%' then 'balance' else 'card' end;
    v_intent := case when v_how = 'card' then f.stripe_payment_intent end;
    v_ref := 'LF-' || lpad(f.id::text, 5, '0');
    v_what := case when f.plan->>'raised' = 'true' then 'Listing fee, in a higher price band' when f.plan is not null and exists (
                     select 1 from listing_fees x where x.lot_id = f.lot_id and x.id < f.id and x.kind = 'fee') then 'Listing upgrade' else 'Listing fee' end
              || ': #' || f.lot_id || coalesce(' ' || (select title from lots where id = f.lot_id), '');
    -- refunded in full before migration 142 (admin_refund_listing_fee()'s first way)
    v_old := f.status = 'refunded' and not exists (select 1 from fee_refunds r where r.kind = 'listing_fee' and r.fee_id = f.id);
  elsif v_kind = 'service' then
    v_user := sv.user_id; v_amount := sv.amount; v_gst := sv.gst; v_lot := sv.lot_id; v_at := sv.paid_at; v_ref := service_ref(sv.id);
    v_how := case when sv.payment like 'balance:%' then 'balance' else 'card' end;
    v_intent := case when v_how = 'card' then sv.payment end;
    v_what := service_name(sv.kind) || ': ' || sv.what;
  elsif v_kind = 'success_fee' then
    select * into e from balance_entries where id = v_id and kind = 'success_fee';
    if not found or e.amount >= 0 then return null; end if;
    v_user := e.user_id; v_amount := -e.amount; v_gst := round(-e.amount / 11, 2); v_lot := e.lot_id; v_sale := e.invoice_id;
    v_at := e.created_at; v_how := 'balance';
    v_what := 'Success fee: ' || coalesce((select sale_what(l.title, i.quantity) || ' (' || i.ref || ')' from invoices i join lots l on l.id = i.lot_id where i.id = e.invoice_id),
                                          (select title from lots where id = e.lot_id), 'a sale');
    -- every refund of it, here or before (migration 50's own)
    select coalesce(sum(x.amount), 0), coalesce(sum(round(x.amount / 11, 2)), 0) into v_done, v_done_gst
      from balance_entries x where x.invoice_id = e.invoice_id and x.kind = 'refund' and x.amount > 0;
  elsif v_kind = 'store' then
    v_user := (select owner_id from stores where id = s.store_id); v_amount := s.amount; v_gst := s.gst; v_store := s.store_id; v_at := s.paid_at;
    v_how := 'card'; v_intent := s.stripe_invoice; v_ref := 'ST-' || lpad(s.id::text, 5, '0');
    v_what := case when coalesce(s.plan = any (dealer_tiers()), false) then initcap(s.plan) || ' dealer package' else 'Store' end
              || coalesce(', ' || (select name from stores where id = s.store_id), '')
              || coalesce(': ' || to_char(s.period_start at time zone 'Australia/Brisbane', 'FMDD FMMonth YYYY') || ' to '
                               || to_char(s.period_end at time zone 'Australia/Brisbane', 'FMDD FMMonth YYYY'), '');
    v_old := s.status = 'refunded' and not exists (select 1 from fee_refunds r where r.kind = 'store' and r.fee_id = s.id);
  elsif v_kind = 'topup_fee' then
    select * into t from balance_topups where id = v_id;
    if not found or t.status <> 'paid' or t.fee <= 0 then return null; end if;
    v_user := t.user_id; v_amount := t.fee; v_gst := round(t.fee / 11, 2); v_at := t.paid_at;
    v_how := case when t.method = 'card' then 'card' else 'bank' end;
    v_intent := case when t.method = 'card' then t.provider_ref end;
    v_what := 'Top-up fee on ' || billing_money(t.amount) || coalesce(' (' || t.reference || ')', '');
  elsif v_kind = 'cashout_fee' then
    select * into w from balance_withdrawals where id = v_id;
    if not found or w.status <> 'paid' or w.fee <= 0 then return null; end if;
    v_user := w.user_id; v_amount := w.fee; v_gst := round(w.fee / 11, 2); v_at := w.paid_at; v_how := 'balance';
    v_what := 'Withdrawal fee on ' || billing_money(w.amount);
  elsif v_kind = 'billing' then
    select * into c from billing_charges where id = v_id;
    if not found or c.kind = 'credit' or c.amount <= 0 then return null; end if;
    v_user := c.user_id; v_amount := c.amount; v_gst := c.gst; v_lot := c.lot_id; v_store := c.store_id; v_sale := c.sale_invoice;
    v_at := c.charged_at; v_how := 'account';
    v_ref := case when c.invoice_id is not null then billing_number(c.invoice_id) end;
    v_what := case c.kind when 'listing' then 'Listing fee' when 'upgrade' then 'Listing upgrade' when 'raised' then 'Listing fee, in a higher price band'
                          when 'success_fee' then 'Success fee' when 'service' then case c.fee_account when '4180' then 'Courier' else 'Vehicle check or report' end when 'store' then 'Store month' when 'store_part' then 'Store, the rest of a month'
                          else 'Store setup' end
              || coalesce(case when c.lot_id is not null then ': #' || c.lot_id || ' ' else ': ' end || c.note, '');
    select coalesce(-sum(x.amount), 0), coalesce(-sum(x.gst), 0) into v_done, v_done_gst from billing_charges x where x.credits = c.id;
  else
    return null;
  end if;
  if v_kind in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee') then
    select coalesce(sum(r.amount), 0), coalesce(sum(r.gst), 0) into v_done, v_done_gst
      from fee_refunds r where r.kind = v_kind and r.fee_id = v_id and r.status in ('pending', 'done');
    if v_old then v_done := v_amount; v_done_gst := v_gst; end if;
  end if;
  return jsonb_build_object('kind', v_kind, 'fee', v_id, 'user', v_user, 'amount', v_amount, 'gst', v_gst,
    'refunded', v_done, 'refunded_gst', v_done_gst, 'left', greatest(v_amount - v_done, 0), 'how', v_how, 'intent', v_intent,
    'lot', v_lot, 'store', v_store, 'sale', v_sale, 'what', left(v_what, 300), 'at', v_at, 'ref', v_ref,
    -- an adjustment note of its own: a fee with a tax invoice of its own (a monthly invoice's credits are on it; the
    -- rest are on the monthly GST receipt)
    'note', v_kind in ('listing_fee', 'store', 'service'),
    'pending', exists (select 1 from fee_refunds r where r.kind = v_kind and r.fee_id = v_id and r.status = 'pending'));
end $$;

create or replace function public.ledger_fee_refund(r public.fee_refunds) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_acct text;
begin
  if r.status <> 'done' or r.kind not in ('listing_fee', 'store', 'service', 'topup_fee', 'cashout_fee') then return null; end if;
  v_acct := case r.kind when 'listing_fee' then '4110' when 'topup_fee' then '4140' when 'cashout_fee' then '4150' when 'service' then (select service_account(kind) from service_sales where id = r.fee_id)
            else case when coalesce((select plan = any (dealer_tiers()) from store_payments where id = r.fee_id), false) then '4160' else '4120' end end;
  return ledger_post('fee_refund', r.id::text, 'refunded', r.done_at, r.user_id, r.lot_id,
    left('Refunded ' || case r.kind when 'listing_fee' then 'a listing fee' when 'store' then 'a store payment' when 'service' then (select case when kind in ('courier', 'courier_extra') then 'a courier booking' else 'a vehicle check or report' end from service_sales where id = r.fee_id) when 'topup_fee' then 'a top-up fee' else 'a withdrawal fee' end
      || case when r.to_where = 'card' then ' to the card' else ' to the balance' end || coalesce(', listing ' || r.lot_id, '')
      || case when r.kind in ('listing_fee', 'store', 'service') then ' (AN-' || lpad(r.id::text, 5, '0') || ')' else '' end, 300),
    jsonb_build_array(ledger_line(v_acct, r.amount - r.gst), ledger_line('2200', r.gst),
      case when r.to_where = 'card' then ledger_line('1110', -r.amount) else ledger_line('2110', -r.amount, r.user_id) end));
end $$;

create or replace function public.ledger_billing_charge(c public.billing_charges) returns bigint
language plpgsql security definer set search_path = public as $$
begin
  return ledger_post('billing_charge', c.id::text, 'posted', c.charged_at, c.user_id, c.lot_id,
    left('On account: ' || case c.kind when 'listing' then 'listing fee' when 'upgrade' then 'listing upgrade' when 'raised' then 'higher price band'
      when 'success_fee' then 'success fee' when 'service' then case c.fee_account when '4180' then 'courier' else 'vehicle check or report' end when 'store' then 'store month' when 'store_part' then 'store, the rest of the month'
      when 'store_setup' then 'store setup' else 'given back' end
      || coalesce(', listing ' || c.lot_id, '') || coalesce(', store ' || c.store_id, ''), 300),
    jsonb_build_array(ledger_line('1130', c.amount, c.user_id), ledger_line(c.fee_account, -(c.amount - c.gst)), ledger_line('2200', -c.gst)));
end $$;

create or replace function public.market_daily_money(p_day date)
returns table (metric text, value numeric)
language sql stable security definer set search_path = public as $$
  with b as (select (p_day::timestamp at time zone 'Australia/Brisbane') f, ((p_day + 1)::timestamp at time zone 'Australia/Brisbane') t)
  select 'listing_fees'::text,
         coalesce((select sum(lf.amount - lf.gst) from listing_fees lf, b where lf.kind = 'fee' and lf.paid_at >= b.f and lf.paid_at < b.t), 0)
       - coalesce((select sum(lf.amount - lf.gst) from listing_fees lf, b where lf.kind = 'fee' and lf.status = 'refunded' and lf.refunded_at >= b.f and lf.refunded_at < b.t), 0)
  union all
  -- another background check, or a vehicle history report (migration 159), and what's ours of a courier (migration 162), less any given back
  select 'service_fees', coalesce((select sum(service_income(v)) from service_sales v, b where v.status <> 'started' and v.paid_at >= b.f and v.paid_at < b.t), 0)
       - coalesce((select sum(service_income(v)) from service_sales v, b where v.status = 'refunded' and v.refunded_at >= b.f and v.refunded_at < b.t), 0)
  union all
  select 'success_fees', round((
         coalesce((select -sum(e.amount) from balance_entries e, b where e.kind = 'success_fee' and e.created_at >= b.f and e.created_at < b.t), 0)
       - coalesce((select sum(e.amount) from balance_entries e, b where e.kind = 'refund' and e.invoice_id is not null and e.created_at >= b.f and e.created_at < b.t), 0)
       -- on a business's account (migration 82): the fee, less any given back
       + coalesce((select sum(c.amount) from billing_charges c, b where c.charged_at >= b.f and c.charged_at < b.t
                     and (c.kind = 'success_fee' or (c.kind = 'credit' and exists (select 1 from billing_charges o where o.id = c.credits and o.kind = 'success_fee')))), 0)) / 1.1, 2)
  union all
  select 'store_fees', coalesce((select sum(sp.amount - sp.gst) from store_payments sp, b where sp.status = 'paid' and sp.paid_at >= b.f and sp.paid_at < b.t), 0)
  union all
  select 'balance_fees', round((
         coalesce((select sum(tp.fee) from balance_topups tp, b where tp.status = 'paid' and tp.paid_at >= b.f and tp.paid_at < b.t), 0)
       + coalesce((select sum(w.fee) from balance_withdrawals w, b where w.status = 'paid' and w.paid_at >= b.f and w.paid_at < b.t), 0)) / 1.1, 2)
$$;

create or replace function public.shipping_templates_of(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'pickup', t.pickup, 'ship_free', t.ship_free, 'shipping', t.shipping,
      'ship_arrange', t.ship_arrange, 'ship_per', t.ship_per, 'combine', t.combine, 'handling', t.handling, 'cutoff', t.cutoff, 'times', t.times, 'parcel', t.parcel,
      'updated_at', t.updated_at,
      'listings', (select count(*) from lots l where l.ship_template = t.id and l.status in ('draft', 'scheduled', 'live')))
      order by lower(t.name)), '[]'::jsonb)
    from shipping_templates t where t.seller_id = p_seller
$$;

create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb; v_combine jsonb; v_off boolean; v_from date; v_paid timestamptz; v_dispute jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, inv.send_by, inv.sent_at, inv.sent_courier, inv.sent_number,
         inv.balance_paid_at, inv.buyer_says_paid_at, inv.cancelled_at, inv.cancelled_by, inv.cancel_reason, inv.seller_refunded_at, inv.created_at,
         l.seller_id, l.id lot_id, l.title, l.ship_combine, l.state lot_state, sale_arranged(l) arranged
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
  if not v_off and not i.arranged then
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
    -- one they arrange between them (migration 150)
    'arrange', i.arranged,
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
    -- the courier either of them has booked for it (migration 162), and where it is now; and what one can do for whoever's looking
    'courier', courier_on_sale(i.id), 'courier_can', courier_can(i.id),
    -- its dispute report (the latest), and the last moment the buyer can file one
    'dispute', v_dispute,
    'dispute_until', greatest(i.created_at, coalesce(i.cancelled_at, i.created_at)) + interval '30 days');
end $$;

create or replace function public.ship_send_reminders(p_now timestamptz default now(), p_limit int default 2000) returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; v_at timestamp; v_today date; v_day text; v_what text;
begin
  for r in
    select i.id, i.lot_id, i.quantity, i.send_by, i.send_reminded_at, i.balance_paid_at, l.title, l.state
      from invoices i join lots l on l.id = i.lot_id
     where i.pay_method = 'direct' and i.status = 'paid' and i.sent_at is null and i.send_by is not null and i.send_late_at is null
       and i.delivery->>'kind' in ('free', 'ship', 'combine', 'later')
       and i.send_by <= (p_now at time zone 'Australia/Sydney')::date
       -- a courier's coming for it (migration 162): they're reminded of that instead
       and not exists (select 1 from courier_bookings c where c.invoice_id = i.id and c.status in ('waiting', 'booked') and c.day >= (p_now at time zone state_tz(l.state))::date)
       and (i.send_reminded_at is null or i.send_by < (p_now at time zone 'Australia/Sydney')::date)
     order by i.send_by, i.id
     limit greatest(coalesce(p_limit, 2000), 1)
     for update of i skip locked
  loop
    v_at := p_now at time zone state_tz(r.state);
    v_today := v_at::date;
    continue when v_at::time < time '08:00';
    v_day := to_char(r.send_by, 'FMDay FMDD FMMonth');
    v_what := case when coalesce(r.quantity, 1) > 1 then r.quantity || ' × ' || r.title else 'the ' || r.title end;
    if r.send_by = v_today then
      if r.send_reminded_at is null then
        if r.balance_paid_at is not null and (r.balance_paid_at at time zone state_tz(r.state))::date < v_today then
          perform queue_seller_notice(r.lot_id, 'Send it today: ' || v_what,
            'You''ve confirmed your buyer''s payment, so it''s due to be sent today, ' || v_day || '. Send it to the address they gave, '
            || 'then mark it as sent in My listings, with its courier and tracking number if it has them: we''ll tell your buyer. '
            || 'If something''s holding it up, let them know straight away.',
            '/sell/dashboard', 'ship-due:' || r.id);
          n := n + 1;
        end if;
        update invoices set send_reminded_at = p_now where id = r.id;
      end if;
    elsif r.send_by < v_today and ship_business_day(v_today, r.state) then
      perform queue_seller_notice(r.lot_id, 'Late: send ' || v_what,
        'It was due to be sent by ' || v_day || ' and isn''t marked as sent yet. Send it as soon as you can and mark it as sent '
        || 'in My listings (if it''s already on its way, mark it now so your buyer knows), or tell your buyer what''s holding it up.',
        '/sell/dashboard', 'ship-late:' || r.id);
      update invoices set send_reminded_at = coalesce(send_reminded_at, p_now), send_late_at = p_now where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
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
    -- an offer on a listing that's still open (migration 150): it could be accepted
    case when exists (select 1 from price_offers o where o.buyer_id = p_user and o.status in ('open', 'countered') and price_offer_status(o) <> 'ended')
      then 'You have an offer on a listing, or a counter-offer to answer. Take it back or answer it first.' end,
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
    -- a courier they've booked (migration 162): it could still be cancelled, or charged for
    case when exists (select 1 from courier_bookings k where k.user_id = p_user and k.status in ('waiting', 'booked', 'collected'))
      then 'A courier you booked hasn''t delivered yet.' end,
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

create or replace function public.queue_days() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": 1, "check": 1, "background": 1, "pattern": 1, "risk": 1, "chat": 1, "dispute": 5, "feedback": 7, "sale": 1, "message": 1, "courier": 1, "store": 2, "licence": 2, "make": 2, "campaign": 1, "adcomplaint": 1, "invoicing": 1, "cashout": 1, "apiapp": 2}'::jsonb
$$;

create or replace function public.staff_queue_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"report": ["safety"], "check": ["safety"], "background": ["safety"], "pattern": ["safety"], "risk": ["safety"], "feedback": ["safety"], "chat": ["safety"],
    "dispute": ["support"], "sale": ["support"], "message": ["support"], "courier": ["support"],
    "store": ["sales", "safety"], "licence": ["sales", "safety"], "make": ["sales"], "campaign": ["sales"], "adcomplaint": ["sales"],
    "invoicing": ["finance"], "cashout": ["finance"], "apiapp": ["tech"]}'::jsonb
$$;

create or replace function public.staff_page_roles() returns jsonb
language sql immutable set search_path = public as $$
  select '{"": ["support", "safety", "finance", "sales", "marketing", "tech"], "queue": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "on-call": ["support", "safety", "finance", "sales", "marketing", "tech"], "settings": ["support", "safety", "finance", "sales", "marketing", "tech"],
    "listings": ["support", "safety", "finance", "sales"], "users": ["support", "safety", "finance"],
    "sales-problems": ["support"], "disputes": ["support"], "messages": ["support"], "couriers": ["support", "finance"],
    "reports": ["safety"], "questions": ["safety"], "feedback": ["safety"], "chats": ["safety"],
    "stores": ["sales", "safety"],
    "balances": ["finance"], "money": ["finance"], "prices": ["finance"], "invoicing": ["finance"],
    "creators": ["sales", "finance"],
    "ads": ["sales"], "partners": ["sales"], "leads": ["sales"],
    "insights": ["marketing"], "seo": ["marketing"], "newsletter": ["marketing"],
    "health": ["tech"], "site-status": ["tech"], "api-apps": ["tech"],
    "car-ratings": ["support"], "vehicle-checks": ["finance", "support"],
    "security": [], "staff": []}'::jsonb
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
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['service_name(text)', 'service_account(text)', 'courier_limits()', 'courier_price(numeric)', 'courier_estimate_price(numeric)', 'courier_why_off()', 'courier_state()',
      'parcel_set(text, bigint, jsonb)', 'lot_template_parcel()', 'courier_estimate(text, jsonb)', 'courier_ref(bigint)', 'courier_place(jsonb, text)', 'courier_street(text, text)',
      'courier_party(jsonb, jsonb, text)', 'courier_ask(jsonb)', 'courier_quote_put(uuid, jsonb, jsonb)', 'courier_form(uuid)', 'courier_start(jsonb)', 'courier_paid(bigint)',
      'courier_take(int, bigint)', 'courier_hour(text)', 'courier_when(courier_bookings)', 'courier_failed(bigint, text)', 'courier_cancelled(bigint, text)',
      'courier_prepared(bigint, text, numeric)', 'courier_scanned(courier_bookings, boolean)', 'courier_collected(bigint)', 'courier_extra(bigint, numeric, text)',
      'courier_trouble(bigint, text, text)', 'courier_next(courier_bookings)', 'courier_record(bigint, jsonb)', 'courier_missed(courier_bookings)', 'courier_said(courier_bookings, boolean)',
      'courier_doc(courier_bookings, boolean)', 'my_couriers()', 'my_couriers_any()', 'my_courier(bigint)', 'courier_on_sale(uuid)', 'courier_can(uuid)', 'courier_label(bigint)',
      'courier_cancel(bigint)', 'courier_sale_cancelled()', 'courier_reminders(timestamptz)', 'courier_help(bigint, text, text)', 'admin_couriers(text)', 'admin_courier(bigint)',
      'admin_courier_settings(jsonb)', 'admin_courier_do(bigint, text, text)', 'service_income(service_sales)', 'courier_mark(boolean, text)', 'courier_prune()', 'courier_forget()',
      'service_deliver(service_sales)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  -- whether they're on, a place that's checked, and a member's own or our team's, checked inside (what a parcel has to be is left open:
  -- a table's own check is made as whoever writes to it)
  foreach f in array array['courier_state()', 'parcel_set(text, bigint, jsonb)', 'courier_place(jsonb, text)', 'courier_ask(jsonb)', 'courier_form(uuid)', 'courier_start(jsonb)', 'my_couriers()', 'my_couriers_any()',
      'my_courier(bigint)', 'courier_label(bigint)', 'courier_cancel(bigint)', 'courier_help(bigint, text, text)', 'admin_couriers(text)', 'admin_courier(bigint)', 'admin_courier_settings(jsonb)',
      'admin_courier_do(bigint, text, text)'] loop
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
