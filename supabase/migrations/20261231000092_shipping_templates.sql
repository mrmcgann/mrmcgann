-- Shipping templates, combined shipping and the success fee on shipping, the Trade Me way (migration 92; register
-- section 46; docs/ecosystem-plan.md, stage 2). Rory (21 December 2026, "Match Trademe and shipping templates yes - next"):
--
-- 1. A business's success fee is on the price and the shipping, as Trade Me's in-trade sellers' has been since 14 March
--    2018 ("the final sales value (the price of the item sold + shipping costs)"); a personal member's stays on the price
--    alone, as Trade Me's casual sellers' did. The shipping is the cost the buyer chose from the listing: shipping the
--    seller prices after the sale isn't in it (Trade Me's Ping takes that by transfer, outside the fee).
-- 2. Trade Me's Shipping Templates: a seller sets a listing's pick-up and shipping once, under a name, and uses it on as
--    many listings as they like (from List an item, the templates page, or a stock file's row). Changing a template
--    changes every listing on it that can still change (a draft, or one with no bid or sale yet); the others keep
--    theirs until they're relisted, when they take the template's as it is then (Trade Me: "changes don't show to
--    buyers until you update the live listing. Otherwise, they appear when the listing is relisted").
-- 3. Combined shipping, a template's: "Combine with another item you've paid shipping on", one price (each item's or
--    the order's, as the listing's other shipping costs are), $0 for free. Here a buyer chooses it for an item sent with
--    another they've bought from the same seller that isn't paid for yet (the seller sends only once it's paid), and it
--    goes to that purchase's address.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The success fee on one sale, once (it was taken as the purchase was made, migration 50). A business's waits for how
--    the buyer's getting it when the listing has a shipping cost to choose, and is taken when they choose, when the
--    seller confirms it's paid, or after a week (the clock: parts_success_due()), on the price and that shipping.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.parts_success_charge(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i invoices%rowtype; l lots%rowtype; v_ship numeric := 0; v_fee numeric; v_on boolean;
begin
  select * into i from invoices where id = p_invoice;
  if not found or i.pay_method <> 'direct' or i.status = 'cancelled' then return false; end if;
  select * into l from lots where id = i.lot_id;
  if l.seller_id is null or not (l.category = any (parts_categories())) then return false; end if;
  -- once a sale, whoever gets there first (the purchase, the choice, the payment or the clock)
  perform pg_advisory_xact_lock(hashtext('success-fee:' || p_invoice::text));
  if exists (select 1 from billing_charges where sale_invoice = i.id and kind = 'success_fee')
     or exists (select 1 from balance_entries where invoice_id = i.id and kind = 'success_fee') then
    return false;
  end if;
  -- a business: the price and the shipping the buyer chose from the listing (Trade Me's in-trade sellers)
  if l.seller_type = 'business' and i.delivery->>'kind' in ('ship', 'combine') then v_ship := coalesce(i.shipping, 0); end if;
  -- on each purchase's whole price: a Buy Now only listing's purchases are each a sale (migration 89)
  v_fee := success_fee_for(i.price + v_ship);
  if v_fee <= 0 then return false; end if;
  v_on := billing_on(l.seller_id);
  if v_on then
    perform billing_charge(l.seller_id, 'success_fee', v_fee, '4130', sale_what(l.title, i.quantity), p_lot => l.id, p_sale => i.id, p_force => true);
  else
    insert into balance_entries (user_id, kind, amount, lot_id, invoice_id, note)
    values (l.seller_id, 'success_fee', -v_fee, l.id, i.id, left('Success fee: ' || sale_what(l.title, i.quantity), 300))
    on conflict do nothing;
  end if;
  perform queue_seller_notice(l.id, 'Success fee: ' || l.title,
    'Your ' || sale_what(l.title, i.quantity) || ' sold for $' || to_char(i.price, 'FM9,999,999,990.00')
      || case when v_ship > 0 then ', plus $' || to_char(v_ship, 'FM9,999,999,990.00') || ' shipping' else '' end
      || '. The success fee of $' || to_char(v_fee, 'FM999,990.00') || case when v_ship > 0 then ' (on the price and the shipping)' else '' end
      || case when v_on then ' has gone on your account, for your next monthly invoice. If the sale falls through, tell us and it comes off.'
              else ' has come off your Tyrebiter balance. If the sale falls through, tell us and it comes back.' end,
    case when v_on then '/account/invoicing' else '/account/balance' end, 'success-fee:' || i.id);
  return true;
end $$;

-- as each purchase is made: taken now, unless a business's waits for how the buyer's getting it
create or replace function public.parts_success_fee() returns trigger
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype;
begin
  if new.pay_method <> 'direct' then return null; end if;
  select * into l from lots where id = new.lot_id;
  if l.seller_id is null or not (l.category = any (parts_categories())) then return null; end if;
  if new.delivery is null and l.seller_type = 'business' and exists (
       select 1 from jsonb_array_elements(lot_delivery_choices(l)) c
        where c->>'kind' in ('ship', 'combine') and coalesce((c->>'cost')::numeric, 0) > 0) then
    return null;
  end if;
  perform parts_success_charge(new.id);
  return null;
end $$;

-- the buyer chose how they're getting it, or the seller confirmed it's paid: the fee, if it's still to come
create or replace function public.parts_success_settle() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.pay_method = 'direct' and new.status <> 'cancelled'
     and ((old.delivery is null and new.delivery is not null) or (new.status = 'paid' and old.status is distinct from 'paid')) then
    perform parts_success_charge(new.id);
  end if;
  return null;
end $$;
drop trigger if exists parts_success_settle on public.invoices;
create trigger parts_success_settle after update of delivery, status on public.invoices for each row execute function public.parts_success_settle();

-- a week on with no choice: the fee on the price (the clock, once a day)
create or replace function public.parts_success_due(p_limit int default 200) returns int
language plpgsql security definer set search_path = public as $$
declare v uuid; n int := 0;
begin
  for v in select i.id from invoices i join lots l on l.id = i.lot_id
            where i.pay_method = 'direct' and i.status <> 'cancelled' and i.price > 1
              and i.created_at < now() - interval '7 days' and i.created_at > now() - interval '120 days'
              and l.seller_id is not null and l.category = any (parts_categories())
              and not exists (select 1 from balance_entries e where e.invoice_id = i.id and e.kind = 'success_fee')
              and not exists (select 1 from billing_charges c where c.sale_invoice = i.id and c.kind = 'success_fee')
            order by i.created_at limit p_limit loop
    if parts_success_charge(v) then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Shipping templates: a seller's pick-up and shipping under a name, as List an item's Shipping step takes them (the
--    API checks them with its words first: ListItem.StepProblem("delivery")), and combined shipping. Up to 20 a seller,
--    each name once. Server only: read and written through the functions below.
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.shipping_templates (
  id bigint generated always as identity primary key,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 40),
  pickup text not null default 'allowed' check (pickup in ('allowed', 'must', 'none')),
  ship_free boolean not null default false,
  shipping jsonb not null default '[]'::jsonb check (shipping_ok(shipping)),
  ship_arrange boolean not null default false,
  ship_per text not null default 'item' check (ship_per in ('item', 'order')),
  -- combined shipping: for an item sent with another bought from the seller (null: none)
  combine numeric(10, 2) check (combine is null or combine between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shipping_templates_free_alone check (not ship_free or (jsonb_array_length(shipping) = 0 and not ship_arrange)),
  constraint shipping_templates_must check (pickup <> 'must' or (not ship_free and not ship_arrange and jsonb_array_length(shipping) = 0)),
  constraint shipping_templates_some check (pickup <> 'none' or ship_free or ship_arrange or jsonb_array_length(shipping) > 0),
  constraint shipping_templates_combine check (combine is null or (jsonb_array_length(shipping) > 0 and pickup <> 'must' and not ship_free))
);
create unique index if not exists shipping_templates_name on public.shipping_templates (seller_id, lower(name));
alter table public.shipping_templates enable row level security;

-- the template a listing is on, and its combined shipping (a template's: copied from it as it's used)
alter table public.lots add column if not exists ship_template bigint references public.shipping_templates(id) on delete set null;
alter table public.lots add column if not exists ship_combine numeric(10, 2);
alter table public.lots drop constraint if exists lots_ship_combine_check;
alter table public.lots add constraint lots_ship_combine_check check (ship_combine is null or ship_combine between 0 and 1000);
create index if not exists lots_ship_template on public.lots (ship_template) where ship_template is not null;

-- a listing a template can still change: a draft, or scheduled or live before its first bid or sale (as its seller can
-- edit it: migration 57)
create or replace function public.ship_template_open(l public.lots) returns boolean
language sql stable set search_path = public as $$
  select l.status = 'draft'
      or (l.status in ('scheduled', 'live') and coalesce(l.bid_count, 0) = 0 and coalesce(l.quantity_sold, 0) = 0
          and l.withdrawn_at is null and (l.ends_at is null or l.ends_at > now()))
$$;

-- A listing on a template: put on it (or made on it: a new listing, a relist), it takes the template's pick-up and
-- shipping; its own shipping changed to anything else takes it off. Combined shipping comes only with a template, and a
-- listing keeps it until its shipping changes (a template that's deleted leaves its listings' shipping as it is).
create or replace function public.lot_ship_template() returns trigger
language plpgsql security definer set search_path = public as $$
declare t shipping_templates%rowtype;
begin
  if new.ship_template is not null and (tg_op = 'INSERT' or new.ship_template is distinct from old.ship_template) then
    select * into t from shipping_templates where id = new.ship_template;
    if not found or t.seller_id is distinct from new.seller_id then
      -- never another seller's: as it was
      if tg_op = 'UPDATE' then new.ship_template := old.ship_template; new.ship_combine := old.ship_combine;
      else new.ship_template := null; end if;
    else
      new.pickup := t.pickup; new.ship_free := t.ship_free; new.shipping := t.shipping; new.ship_arrange := t.ship_arrange;
      new.ship_per := t.ship_per; new.ship_combine := t.combine;
    end if;
  elsif tg_op = 'UPDATE' and (new.pickup, new.ship_free, new.shipping, new.ship_arrange, new.ship_per)
        is distinct from (old.pickup, old.ship_free, old.shipping, old.ship_arrange, old.ship_per) then
    if new.ship_template is not null then
      select * into t from shipping_templates where id = new.ship_template;
      if not found or (new.pickup, new.ship_free, new.shipping, new.ship_arrange, new.ship_per)
           is distinct from (t.pickup, t.ship_free, t.shipping, t.ship_arrange, t.ship_per) then
        new.ship_template := null; new.ship_combine := null;
      end if;
    else
      new.ship_combine := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.lot_ship_template() from public, anon, authenticated;
drop trigger if exists lot_00_ship_template on public.lots;
create trigger lot_00_ship_template before insert or update on public.lots for each row execute function public.lot_ship_template();

-- the seller's templates, each with how many of their listings are on it
create or replace function public.shipping_templates_of(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'pickup', t.pickup, 'ship_free', t.ship_free, 'shipping', t.shipping,
      'ship_arrange', t.ship_arrange, 'ship_per', t.ship_per, 'combine', t.combine, 'updated_at', t.updated_at,
      'listings', (select count(*) from lots l where l.ship_template = t.id and l.status in ('draft', 'scheduled', 'live')))
      order by lower(t.name)), '[]'::jsonb)
    from shipping_templates t where t.seller_id = p_seller
$$;

-- the seller's templates and, with p_listings, their open listings a template can go on (the newest 300)
create or replace function public.my_shipping_templates(p_listings boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object('max', 20, 'templates', shipping_templates_of(me),
    'listings', case when p_listings then (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'status', l.status,
        'method', l.method, 'category', l.category, 'stock_ref', l.stock_ref, 'template', l.ship_template, 'can', ship_template_open(l)) order by l.id desc), '[]'::jsonb)
      from (select * from lots where seller_id = me and status in ('draft', 'scheduled', 'live') order by id desc limit 300) l) end);
end $$;

-- a listing put on a template, or taken off it (p_template null: its shipping stays, without combined shipping), while
-- the listing can still change; false when it can't (or isn't theirs, or the template isn't)
create or replace function public.shipping_template_link(p_seller uuid, p_lot bigint, p_template bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_template is null then
    update lots l set ship_template = null, ship_combine = null, updated_at = now()
     where l.id = p_lot and l.seller_id = p_seller and l.ship_template is not null and ship_template_open(l);
    return found;
  end if;
  update lots l set ship_template = t.id, pickup = t.pickup, ship_free = t.ship_free, shipping = t.shipping, ship_arrange = t.ship_arrange,
         ship_per = t.ship_per, ship_combine = t.combine, updated_at = now()
    from shipping_templates t
   where t.id = p_template and t.seller_id = p_seller and l.id = p_lot and l.seller_id = p_seller and ship_template_open(l);
  return found;
end $$;

-- saving one (a new one without an id): checked, then every listing on it that can still change takes it; the answer
-- says how many changed and how many kept theirs (a bid or a sale), until they're relisted
create or replace function public.shipping_template_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_id bigint; v_name text; v_pickup text; v_free boolean; v_arrange boolean; v_per text;
  v_sent jsonb; v_ship jsonb := '[]'::jsonb; v_combine numeric; t shipping_templates%rowtype; v_changed int := 0; v_kept int := 0;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'ship_template:give it a name of 2 to 40 letters, numbers and spaces'; end if;
  perform pg_advisory_xact_lock(hashtext('ship-templates:' || me::text));
  if coalesce(p->>'id', '') ~ '^[0-9]{1,18}$' then v_id := (p->>'id')::bigint; end if;
  -- its name: letters, numbers and spaces (Trade Me's: "Can be alphabetical or numbers, no special characters")
  v_name := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  if v_name !~ '^[A-Za-z0-9 ]{2,40}$' then raise exception 'ship_template:give it a name of 2 to 40 letters, numbers and spaces'; end if;
  if v_id is not null and not exists (select 1 from shipping_templates where id = v_id and seller_id = me) then
    raise exception 'ship_template:we couldn''t find that template';
  end if;
  if exists (select 1 from shipping_templates where seller_id = me and lower(name) = lower(v_name) and id is distinct from v_id) then
    raise exception 'ship_template:you already have a template called that';
  end if;
  if v_id is null and (select count(*) from shipping_templates where seller_id = me) >= 20 then
    raise exception 'ship_template:you can have up to 20 shipping templates';
  end if;
  -- its pick-up and shipping, as List an item's Shipping step takes them (the same words: stepProblem("delivery"))
  v_pickup := coalesce(nullif(p->>'pickup', ''), 'allowed');
  if v_pickup not in ('allowed', 'must', 'none') then v_pickup := 'allowed'; end if;
  v_free := coalesce(jsonb_typeof(p->'ship_free') = 'boolean' and (p->>'ship_free')::boolean, false);
  v_arrange := coalesce(jsonb_typeof(p->'ship_arrange') = 'boolean' and (p->>'ship_arrange')::boolean, false);
  v_per := case when p->>'ship_per' = 'order' then 'order' else 'item' end;
  v_sent := case when jsonb_typeof(p->'shipping') = 'array' then p->'shipping' else '[]'::jsonb end;
  if v_pickup <> 'must' then
    if jsonb_array_length(v_sent) > 10 then raise exception 'ship_template:offer up to 10 shipping options'; end if;
    if not shipping_ok(v_sent) then
      raise exception 'ship_template:each shipping option needs a description (like "Sydney metro") and a price ($0 for free)';
    end if;
    if exists (select 1 from jsonb_array_elements(v_sent) e where (e->>'cost')::numeric <> round((e->>'cost')::numeric, 2)) then
      raise exception 'ship_template:each shipping option needs a description (like "Sydney metro") and a price ($0 for free)';
    end if;
    if v_free and (jsonb_array_length(v_sent) > 0 or v_arrange) then
      raise exception 'ship_template:choose one: free shipping, your shipping costs, or shipping you''ll arrange later';
    end if;
    if v_pickup = 'none' and jsonb_array_length(v_sent) = 0 and not v_arrange and not v_free then
      raise exception 'ship_template:with no pick-ups, offer shipping: free, your shipping costs, or shipping you''ll arrange later';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('label', btrim(e->>'label'), 'cost', e->'cost') order by n), '[]'::jsonb)
      into v_ship from jsonb_array_elements(v_sent) with ordinality x(e, n);
  else
    v_free := false; v_arrange := false;
  end if;
  -- combined shipping: a price for an item sent with another, $0 for free, beside the template's shipping costs
  if p ? 'combine' and jsonb_typeof(p->'combine') <> 'null' and coalesce(p->>'combine', '') <> '' then
    if jsonb_typeof(p->'combine') <> 'number' or (p->>'combine')::numeric < 0 or (p->>'combine')::numeric > 1000
       or (p->>'combine')::numeric <> round((p->>'combine')::numeric, 2) then
      raise exception 'ship_template:enter the combined shipping cost, from $0 to $1,000';
    end if;
    if jsonb_array_length(v_ship) = 0 then raise exception 'ship_template:combined shipping goes with your shipping costs: add one first'; end if;
    v_combine := round((p->>'combine')::numeric, 2);
  end if;
  if v_id is null then
    insert into shipping_templates (seller_id, name, pickup, ship_free, shipping, ship_arrange, ship_per, combine)
    values (me, v_name, v_pickup, v_free, v_ship, v_arrange, v_per, v_combine) returning * into t;
  else
    update shipping_templates set name = v_name, pickup = v_pickup, ship_free = v_free, shipping = v_ship, ship_arrange = v_arrange,
        ship_per = v_per, combine = v_combine, updated_at = now()
     where id = v_id returning * into t;
    -- every listing on it that can still change, changes with it
    update lots l set pickup = t.pickup, ship_free = t.ship_free, shipping = t.shipping, ship_arrange = t.ship_arrange, ship_per = t.ship_per,
        ship_combine = t.combine, updated_at = now()
     where l.ship_template = t.id and l.seller_id = me and ship_template_open(l)
       and (l.pickup, l.ship_free, l.shipping, l.ship_arrange, l.ship_per, l.ship_combine)
           is distinct from (t.pickup, t.ship_free, t.shipping, t.ship_arrange, t.ship_per, t.combine);
    get diagnostics v_changed = row_count;
    select count(*) into v_kept from lots l where l.ship_template = t.id and l.status in ('scheduled', 'live') and not ship_template_open(l);
  end if;
  return jsonb_build_object('id', t.id, 'changed', v_changed, 'kept', v_kept, 'templates', shipping_templates_of(me));
end $$;

-- deleting one: its listings keep their shipping as it is, off the template
create or replace function public.shipping_template_delete(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_on int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select count(*) into v_on from lots where ship_template = p_id and seller_id = me and status in ('draft', 'scheduled', 'live');
  delete from shipping_templates where id = p_id and seller_id = me;
  if not found then raise exception 'ship_template:we couldn''t find that template'; end if;
  return jsonb_build_object('listings', v_on, 'templates', shipping_templates_of(me));
end $$;

-- putting it on listings (up to 300 at a time): those that can still change take it; the rest are counted as kept
create or replace function public.shipping_template_apply(p_id bigint, p_lots bigint[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_lot bigint; v_applied int := 0; v_kept int := 0;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not exists (select 1 from shipping_templates where id = p_id and seller_id = me) then raise exception 'ship_template:we couldn''t find that template'; end if;
  if coalesce(cardinality(p_lots), 0) = 0 then raise exception 'ship_template:choose the listings to use it on'; end if;
  for v_lot in select distinct x from unnest(p_lots[1:300]) x loop
    if shipping_template_link(me, v_lot, p_id) then v_applied := v_applied + 1; else v_kept := v_kept + 1; end if;
  end loop;
  return jsonb_build_object('applied', v_applied, 'kept', v_kept, 'templates', shipping_templates_of(me));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The ways a buyer can get it, with combined shipping (a template's) after the listing's shipping costs, and its
--    words: lot_delivery_choices() as migration 90's, plus that choice
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_delivery_choices(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x.c order by x.o), '[]'::jsonb) from (
    select 0 o, jsonb_build_object('key', 'pickup', 'kind', 'pickup',
             'label', 'Pick-up from ' || coalesce(nullif(concat_ws(', ', nullif(btrim(l.suburb), ''), nullif(l.state, '')), ''), 'the seller'), 'cost', 0) c
     where l.pickup <> 'none'
    union all
    select 1, jsonb_build_object('key', 'free', 'kind', 'free', 'label', 'Free shipping Australia-wide', 'cost', 0)
     where l.ship_free and l.pickup <> 'must'
    union all
    select 1 + e.n, jsonb_build_object('key', 'ship:' || (e.n - 1), 'kind', 'ship', 'label', btrim(e.v->>'label'), 'cost', (e.v->>'cost')::numeric,
             'per', case when l.method = 'buynow' and l.quantity > 1 then l.ship_per end)
      from jsonb_array_elements(case when l.pickup = 'must' or l.ship_free then '[]'::jsonb else coalesce(l.shipping, '[]'::jsonb) end) with ordinality e(v, n)
    union all
    select 50, jsonb_build_object('key', 'combine', 'kind', 'combine', 'label', 'Combine with another item you''ve bought from this seller',
             'cost', l.ship_combine, 'per', case when l.method = 'buynow' and l.quantity > 1 then l.ship_per end)
     where l.ship_combine is not null and l.pickup <> 'must' and not l.ship_free and jsonb_array_length(coalesce(l.shipping, '[]'::jsonb)) > 0
    union all
    select 100, jsonb_build_object('key', 'later', 'kind', 'later', 'label', 'Shipping arranged after the sale', 'cost', null)
     where l.ship_arrange and not l.ship_free and l.pickup <> 'must'
  ) x
$$;

-- the buyer's other purchase from this seller a combined shipping choice goes with: being sent to them and not paid for
-- yet (a seller sends only once it's paid), the latest; null when there's none
create or replace function public.ship_combine_with(p_buyer uuid, p_seller uuid, p_not uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('invoice', i.id, 'ref', i.ref, 'title', l.title, 'ship_to', i.ship_to)
    from invoices i join lots l on l.id = i.lot_id
   where p_buyer is not null and i.buyer_id = p_buyer and l.seller_id = p_seller and i.pay_method = 'direct'
     and i.status not in ('cancelled', 'paid') and i.delivery->>'kind' in ('free', 'ship', 'later', 'combine') and i.ship_to is not null
     and i.id is distinct from p_not
   order by i.created_at desc limit 1
$$;

-- a choice of how to get it, checked: one of the listing's ways, combined shipping only with another purchase to send it
-- with (and to its address), and an address unless it's picked up
create or replace function public.delivery_choose(p_buyer uuid, l public.lots, p_key text, p_quantity int, p_ship_to jsonb, p_not uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_choice jsonb; v_with jsonb; v_to jsonb;
begin
  v_choice := lot_delivery_pick(l, p_key, p_quantity);
  if v_choice->>'kind' = 'combine' then
    v_with := ship_combine_with(p_buyer, l.seller_id, p_not);
    if v_with is null then
      raise exception 'delivery_pick:combined shipping is only for an item sent with another you''ve bought from this seller and haven''t paid for yet';
    end if;
    v_choice := v_choice || jsonb_build_object('with', v_with->>'ref', 'with_title', v_with->>'title');
    v_to := v_with->'ship_to';
  elsif v_choice->>'kind' <> 'pickup' then
    v_to := ship_to_clean(p_ship_to);
  end if;
  return jsonb_build_object('choice', v_choice, 'ship_to', v_to);
end $$;

-- how the buyer's getting it, in the seller's notices (sellerDeliverySaid() in src/lib/shipping.ts says the same)
create or replace function public.delivery_seller_said(p_delivery jsonb) returns text
language sql immutable set search_path = public as $$
  select case p_delivery->>'kind'
    when 'pickup' then 'They''ll pick it up from you.'
    when 'free' then 'They chose free shipping. Their address is in your seller dashboard.'
    when 'ship' then 'They chose shipping: ' || (p_delivery->>'label') || '. Their address is in your seller dashboard.'
    when 'combine' then 'They chose combined shipping: send it with their other purchase from you'
      || coalesce(' (' || nullif(p_delivery->>'with', '') || ')', '') || '. Their address is in your seller dashboard.'
    when 'later' then 'They want it shipped: send them the cost from your seller dashboard, where you''ll find their address.'
    else 'They''ll choose on their purchase page how they get it, pick-up or your shipping, and we''ll tell you.' end
$$;

-- sellerPayLine(): the price and any shipping chosen with it (a shipping cost, or combined shipping)
create or replace function public.sale_seller_text(p_price numeric, p_delivery jsonb, p_shipping numeric) returns text
language sql immutable set search_path = public as $$
  select 'The buyer pays you the ' || billing_money(p_price + case when p_delivery->>'kind' in ('ship', 'combine') then coalesce(p_shipping, 0) else 0 end) || ' directly'
    || case when p_delivery->>'kind' in ('ship', 'combine') and coalesce(p_shipping, 0) > 0
            then ' (' || billing_money(p_price) || ' plus ' || billing_money(p_shipping) || ' shipping)' else '' end
    || ', into the account in your seller dashboard, where you''ll also find their name and number. ' || delivery_seller_said(p_delivery)
    || ' Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call '
    || 'saying it''s been paid.'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Buying and choosing, with combined shipping: buy_now() and purchase_delivery() as migration 90's, choosing through
--    delivery_choose()
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.buy_now(p_lot bigint, p_quantity int default 1, p_delivery text default null, p_ship_to jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); l lots%rowtype; v_inv uuid; v_q int := coalesce(p_quantity, 1); v_left int; v_out boolean;
  v_total numeric; v_pick jsonb; v_choice jsonb; v_to jsonb; v_d jsonb; v_ship numeric;
begin
  if live_only() then raise exception 'buy_now_unavailable'; end if;
  -- an auction's Buy Now (one, and it closes the auction): as it always was, with how they'll get it
  if not exists (select 1 from lots where id = p_lot and method = 'buynow') then
    if v_q <> 1 then raise exception 'buy_now_quantity:there''s only one of these'; end if;
    if p_delivery is not null then
      if v_user is null then raise exception 'not_signed_in'; end if;
      select * into l from lots where id = p_lot;
      if found then
        v_pick := delivery_choose(v_user, l, p_delivery, 1, p_ship_to);
        v_choice := v_pick->'choice'; v_to := v_pick->'ship_to';
      end if;
    end if;
    v_inv := buy_now_core(p_lot);
    if v_choice is not null and v_inv is not null then perform invoice_delivery_set(v_inv, v_choice, v_to); end if;
    return v_inv;
  end if;
  if v_user is null then raise exception 'not_signed_in'; end if;
  perform bid_gate(v_user);
  perform bid_guard(p_lot, v_user);
  select * into l from lots where id = p_lot for update;
  v_left := l.quantity - l.quantity_sold;
  if l.status <> 'live' or l.ends_at <= now() or (l.starts_at is not null and l.starts_at > now()) or v_left < 1 then
    raise exception 'buy_now_closed:it''s sold out, or the listing has closed';
  end if;
  if v_q < 1 or v_q > 1000 then raise exception 'buy_now_quantity:choose how many, from 1 to %', v_left; end if;
  if v_q > v_left then
    raise exception 'buy_now_left:%', case when v_left = 1 then 'there''s only 1 left' else 'there are only ' || v_left || ' left' end;
  end if;
  if p_delivery is not null then
    v_pick := delivery_choose(v_user, l, p_delivery, v_q, p_ship_to);
    v_choice := v_pick->'choice'; v_to := v_pick->'ship_to';
  end if;
  v_total := l.buy_now_price * v_q;
  perform deposit_check(v_user, p_lot, v_total);
  -- the last of them closes it, sold
  v_out := v_q = v_left;
  update lots set quantity_sold = quantity_sold + v_q,
      status = case when v_out then 'sold' else status end,
      winner_id = case when v_out then v_user else winner_id end,
      sold_price = case when v_out then buy_now_price else sold_price end,
      sold_via = case when v_out then 'buy_now' else sold_via end,
      ends_at = case when v_out then now() else ends_at end, updated_at = now()
   where id = p_lot;
  v_inv := create_invoice(p_lot, v_user, v_total, 'buy_now', v_q);
  if v_choice is not null then perform invoice_delivery_set(v_inv, v_choice, v_to); end if;
  select delivery, shipping into v_d, v_ship from invoices where id = v_inv;
  if l.seller_id is not null then
    -- soldFromListingLine() in src/lib/shipping.ts
    perform queue_notice(l.seller_id, 'seller', 'Sold: ' || case when v_q > 1 then sale_what(l.title, v_q) else 'your ' || l.title end
        || ' for $' || to_char(v_total, 'FM9,999,999,990'),
      'Congratulations. ' || sale_seller_text(v_total, v_d, v_ship) || ' '
      || case when v_out then 'That was the last one, so the listing has closed.'
              when v_left - v_q = 1 then 'It''s still listed, with 1 left.'
              else 'It''s still listed, with ' || (v_left - v_q) || ' left.' end,
      '/sell/dashboard?tab=' || case when v_out then 'sold' else 'selling' end, 'seller-sold:' || v_inv, sale_contact_meta(v_user, 'buyer'));
  end if;
  return v_inv;
end $$;
revoke execute on function public.buy_now(bigint, int, text, jsonb) from public, anon;
grant execute on function public.buy_now(bigint, int, text, jsonb) to authenticated, service_role;

create or replace function public.purchase_delivery(p_invoice uuid, p_delivery text, p_ship_to jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i record; l lots%rowtype; v_pick jsonb; v_choice jsonb; v_to jsonb; v_ship numeric;
begin
  select inv.* into i from invoices inv where inv.id = p_invoice for update;
  if not found or i.buyer_id is distinct from (select auth.uid()) or i.pay_method <> 'direct' then raise exception 'not_found'; end if;
  if i.status = 'cancelled' then raise exception 'delivery_pick:this sale has been cancelled'; end if;
  if i.status = 'paid' then raise exception 'delivery_pick:it''s already paid for: sort out how you get it with the seller'; end if;
  if i.delivery is not null then raise exception 'delivery_pick:you''ve already chosen how you''ll get it: ask the seller if it needs to change'; end if;
  select * into l from lots where id = i.lot_id;
  v_pick := delivery_choose(i.buyer_id, l, p_delivery, i.quantity, p_ship_to, p_invoice);
  v_choice := v_pick->'choice'; v_to := v_pick->'ship_to';
  perform invoice_delivery_set(p_invoice, v_choice, v_to);
  v_ship := (v_choice->>'shipping')::numeric;
  if l.seller_id is not null then
    perform queue_notice(l.seller_id, 'seller', 'How your buyer''s getting the ' || l.title,
      delivery_seller_said(v_choice) || ' They pay you ' || billing_money(i.price + case when v_choice->>'kind' in ('ship', 'combine') then coalesce(v_ship, 0) else 0 end)
      || case when v_choice->>'kind' in ('ship', 'combine') and coalesce(v_ship, 0) > 0
              then ' (' || billing_money(i.price) || ' plus ' || billing_money(v_ship) || ' shipping)' else '' end || '.',
      '/sell/dashboard', 'delivery:' || p_invoice);
  end if;
  return sale_contacts(p_invoice);
end $$;
revoke execute on function public.purchase_delivery(uuid, text, jsonb) from public, anon;
grant execute on function public.purchase_delivery(uuid, text, jsonb) to authenticated, service_role;

-- the buyer's notice when the seller confirms the money's in: combined shipping goes with their other purchase
create or replace function public.seller_confirm_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' then raise exception 'not_direct'; end if;
  if i.status = 'paid' then return false; end if;
  if i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  update invoices set status = 'paid', balance_paid_at = now() where id = p_invoice;
  update sale_problems set status = 'rejected', decided_at = now(), decision_note = 'The seller confirmed the payment'
   where invoice_id = p_invoice and status = 'open';
  perform queue_notice(i.buyer_id, 'account', 'Paid: the ' || i.title || ' is yours',
    'The seller has confirmed your payment of ' || billing_money(i.price + coalesce(i.shipping, 0)) || '. '
    || case when i.delivery->>'kind' = 'combine' then 'They send it with your other purchase, to the address you gave.'
            when i.delivery->>'kind' in ('free', 'ship', 'later') then 'They send it to the address you gave.'
            else 'The pickup address is on your purchase page: arrange a time with the seller, and bring your licence.' end,
    '/account/invoices/' || p_invoice, 'direct-paid:' || p_invoice);
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What each side sees: the member's own side of a listing (the purchase a combined shipping choice would go with),
--    and a sale's (the same while the buyer's still to choose, and the total with combined shipping)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.my_lot_state(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'my_max', (select max_amount from max_bids where lot_id = p_lot and bidder_id = auth.uid()),
    'is_leader', (select leader_id = auth.uid() from lots where id = p_lot),
    'is_seller', (select seller_id = auth.uid() from lots where id = p_lot),
    'watched', exists (select 1 from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'remind_hours', (select case when remind then remind_hours end from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'favourite_seller', exists (select 1 from favourite_sellers f join lots l on l.seller_id = f.seller_id where l.id = p_lot and f.user_id = auth.uid()),
    'invoice_id', (select id from invoices where lot_id = p_lot and buyer_id = auth.uid() and status <> 'cancelled' order by created_at desc limit 1),
    -- what they've bought from a Buy Now only listing, each its own purchase (migration 89)
    'purchases', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'quantity', quantity, 'price', price, 'created_at', created_at) order by created_at), '[]')
                    from invoices where lot_id = p_lot and buyer_id = auth.uid() and status <> 'cancelled'),
    'last_offer', (select jsonb_build_object('amount', amount, 'status', status) from offers where lot_id = p_lot and user_id = auth.uid() order by created_at desc limit 1),
    'inspection', (select jsonb_build_object('day', preferred_day, 'time', preferred_time, 'status', status) from inspections
                    where lot_id = p_lot and user_id = auth.uid() and status <> 'cancelled' limit 1),
    'questions', (select coalesce(jsonb_agg(jsonb_build_object('question', question, 'answer', answer, 'status', status) order by created_at), '[]')
                    from lot_questions where lot_id = p_lot and user_id = auth.uid()),
    -- a business's offer to the members watching it (migration 84)
    'watch_offer', lot_watch_offer(p_lot),
    -- the address they last had something sent to (migration 90), to fill in how they'll get this one
    'ship_to', (select ship_to from invoices where buyer_id = auth.uid() and ship_to is not null order by created_at desc limit 1),
    -- their other purchase from this seller that combined shipping would go with (migration 92)
    'combine', (select ship_combine_with(auth.uid(), l.seller_id) from lots l where l.id = p_lot and l.ship_combine is not null))
  where auth.uid() is not null;
$$;

create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb; v_combine jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, l.seller_id, l.id lot_id, l.title, l.ship_combine
    into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.pay_method <> 'direct' or i.status = 'cancelled' then return null; end if;
  if me is distinct from i.buyer_id and me is distinct from i.seller_id and not v_admin then return null; end if;
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_buyer from profiles p left join auth.users u on u.id = p.id where p.id = i.buyer_id;
  select jsonb_build_object('name', trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), 'company', p.company_name,
           'mobile', p.mobile, 'email', u.email)
    into v_seller from profiles p left join auth.users u on u.id = p.id where p.id = i.seller_id;
  select jsonb_build_object('account_name', b.account_name, 'bsb', b.bsb, 'account_number', b.account_number, 'payid', b.payid)
    into v_pay from seller_bank b where b.seller_id = i.seller_id;
  if i.status = 'paid' and coalesce(i.delivery->>'kind', 'pickup') = 'pickup' then
    select jsonb_build_object('address', pr.seller_address, 'notes', pr.pickup_notes) into v_pickup from lot_private pr where pr.lot_id = i.lot_id;
  end if;
  if i.delivery is null and me = i.buyer_id and i.status <> 'paid' then
    select lot_delivery_choices(l) into v_choices from lots l where l.id = i.lot_id;
    select x.ship_to into v_last from invoices x where x.buyer_id = i.buyer_id and x.ship_to is not null order by x.created_at desc limit 1;
    if i.ship_combine is not null then v_combine := ship_combine_with(i.buyer_id, i.seller_id, i.id); end if;
  end if;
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
    'ship_to', i.ship_to, 'choices', v_choices, 'ship_to_last', v_last, 'combine', v_combine);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.parts_success_charge(uuid) from public, anon, authenticated;
grant execute on function public.parts_success_charge(uuid) to service_role;
revoke execute on function public.parts_success_fee() from public, anon, authenticated;
revoke execute on function public.parts_success_settle() from public, anon, authenticated;
revoke execute on function public.parts_success_due(int) from public, anon, authenticated;
grant execute on function public.parts_success_due(int) to service_role;
revoke execute on function public.shipping_templates_of(uuid) from public, anon, authenticated;
grant execute on function public.shipping_templates_of(uuid) to service_role;
revoke execute on function public.shipping_template_link(uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.shipping_template_link(uuid, bigint, bigint) to service_role;
revoke execute on function public.ship_combine_with(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.ship_combine_with(uuid, uuid, uuid) to service_role;
revoke execute on function public.delivery_choose(uuid, public.lots, text, int, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.delivery_choose(uuid, public.lots, text, int, jsonb, uuid) to service_role;
revoke execute on function public.my_shipping_templates(boolean) from public, anon;
grant execute on function public.my_shipping_templates(boolean) to authenticated, service_role;
revoke execute on function public.shipping_template_save(jsonb) from public, anon;
grant execute on function public.shipping_template_save(jsonb) to authenticated, service_role;
revoke execute on function public.shipping_template_delete(bigint) from public, anon;
grant execute on function public.shipping_template_delete(bigint) to authenticated, service_role;
revoke execute on function public.shipping_template_apply(bigint, bigint[]) from public, anon;
grant execute on function public.shipping_template_apply(bigint, bigint[]) to authenticated, service_role;
