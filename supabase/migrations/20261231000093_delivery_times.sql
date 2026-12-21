-- Delivery times, sending it and the Free shipping filter, the Trade Me way (migration 93; register section 47)
--
-- Rory (21 December 2026, "Next" after shipping templates): Trade Me's Shipping Templates carry delivery times: a
-- handling time in business days ("the time between when the buyer places the order until you hand the order over to
-- your carrier"), an order cut-off ("when an order needs to be placed for processing to begin on the same day") and, for
-- each shipping option, how long the courier takes; buyers see estimated delivery (handling time plus transit time) as a
-- guide, not a guarantee. A seller marks a sale as sent with its tracking number, and buyers can search for free
-- shipping. Here:
--   1. business days on the seller's own clock (weekends and the national and their state's public holidays aren't
--      counted), the day something paid at a moment is sent by, and the delivery times a seller can choose;
--   2. a template's handling time, cut-off and each option's delivery time, copied to the listings on it (as its
--      shipping is), and taken off with the template;
--   3. each way a buyer can get it carries its delivery time and the estimated delivery if it's paid now; the choice
--      recorded keeps the delivery time, never a date that would go stale;
--   4. the seller confirming the payment sets the day it's to be sent by, and the seller marks it as sent, with the
--      courier and tracking number if they like: the buyer is told;
--   5. search: free=1 finds listings with free shipping (search_pred(), the alert sweep, and the engine's document).
-- Since our buyers pay sellers directly, the handling time counts from the payment reaching the seller.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Business days, the day it's sent by, and the delivery times a seller chooses from
-- ---------------------------------------------------------------------------------------------------------------------
-- a business day in a state: not a weekend, nor a national public holiday or that state's (the table is public)
create or replace function public.ship_business_day(p_day date, p_state text) returns boolean
language sql stable set search_path = public as $$
  select extract(isodow from p_day) < 6
     and not exists (select 1 from public_holidays h where h.day = p_day and (h.state = '' or h.state = upper(btrim(coalesce(p_state, '')))))
$$;

-- the day p_n business days after p_day (0: p_day itself)
create or replace function public.ship_add_days(p_day date, p_n int, p_state text) returns date
language plpgsql stable set search_path = public as $$
declare d date := p_day; n int := least(greatest(coalesce(p_n, 0), 0), 60);
begin
  if d is null then return null; end if;
  while n > 0 loop
    d := d + 1;
    if ship_business_day(d, p_state) then n := n - 1; end if;
  end loop;
  return d;
end $$;

-- the day something paid at p_at is sent by, on the seller's clock: paid on a business day before the cut-off counts as
-- that day, otherwise the next business day; then the handling time (0: that same day). Null without a handling time.
create or replace function public.ship_sent_by(p_at timestamptz, p_handling int, p_cutoff text, p_state text) returns date
language plpgsql stable set search_path = public as $$
declare t timestamp; d date;
begin
  if p_at is null or p_handling is null then return null; end if;
  t := p_at at time zone state_tz(p_state);
  d := t::date;
  if not ship_business_day(d, p_state) or (coalesce(p_cutoff, '') ~ '^\d{2}:\d{2}$' and t::time >= p_cutoff::time) then
    d := ship_add_days(d, 1, p_state);
  end if;
  return ship_add_days(d, p_handling, p_state);
end $$;

-- how long delivery takes, in business days once it's sent (SHIP_TIMES in src/lib/shipping.ts: the same keys)
create or replace function public.ship_time_keys() returns text[]
language sql immutable as $$ select array['1', '1-2', '1-3', '2-5', '3-7', '5-10', '7-15'] $$;

create or replace function public.ship_time_days(p_key text) returns int[]
language sql immutable set search_path = public as $$
  select case when p_key = any(ship_time_keys()) then
    case when position('-' in p_key) > 0 then array[split_part(p_key, '-', 1)::int, split_part(p_key, '-', 2)::int] else array[p_key::int, p_key::int] end end
$$;

-- delivery times as kept: one key for each shipping option, in their order (free shipping's alone)
create or replace function public.ship_times_ok(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select p is null or (jsonb_typeof(p) = 'array' and jsonb_array_length(p) between 1 and 10
    and not exists (select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) <> 'string' or not ((e #>> '{}') = any(ship_time_keys()))))
$$;

-- a tracking line, as the buyer reads it (trackingLine() in src/lib/shipping.ts says the same)
create or replace function public.ship_tracking_line(p_courier text, p_number text) returns text
language sql immutable set search_path = public as $$
  select case when nullif(p_number, '') is not null then 'Tracking number: ' || p_number || coalesce(' (' || nullif(p_courier, '') || ')', '') || '.'
              when nullif(p_courier, '') is not null then 'Sent with ' || p_courier || '.' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A template's delivery times, and the listings on it
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.shipping_templates add column if not exists handling smallint;
alter table public.shipping_templates add column if not exists cutoff text;
alter table public.shipping_templates add column if not exists times jsonb;
alter table public.shipping_templates drop constraint if exists shipping_templates_times;
alter table public.shipping_templates add constraint shipping_templates_times check (
  (handling is null and cutoff is null and times is null)
  or (handling between 0 and 10 and cutoff ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ship_times_ok(times) and times is not null
      and jsonb_array_length(times) = case when ship_free then 1 else jsonb_array_length(shipping) end and pickup <> 'must'));

alter table public.lots add column if not exists ship_handling smallint;
alter table public.lots add column if not exists ship_cutoff text;
alter table public.lots add column if not exists ship_times jsonb;
alter table public.lots drop constraint if exists lots_ship_times;
alter table public.lots add constraint lots_ship_times check (
  (ship_handling is null or ship_handling between 0 and 10)
  and (ship_cutoff is null or ship_cutoff ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and ship_times_ok(ship_times));

-- the day it's to be sent by (set as the seller confirms the payment), and when they said it's sent, with what
alter table public.invoices add column if not exists send_by date;
alter table public.invoices add column if not exists sent_at timestamptz;
alter table public.invoices add column if not exists sent_courier text;
alter table public.invoices add column if not exists sent_number text;
alter table public.invoices drop constraint if exists invoices_sent_words;
alter table public.invoices add constraint invoices_sent_words check (
  (sent_courier is null or char_length(sent_courier) between 1 and 40) and (sent_number is null or char_length(sent_number) between 1 and 40));

-- A listing on a template takes its delivery times with its shipping, and loses them with it (migration 92's trigger,
-- with the times): its own shipping changed takes them off; a template deleted leaves them, as it leaves its shipping
create or replace function public.lot_ship_template() returns trigger
language plpgsql security definer set search_path = public as $$
declare t shipping_templates%rowtype;
begin
  if new.ship_template is not null and (tg_op = 'INSERT' or new.ship_template is distinct from old.ship_template) then
    select * into t from shipping_templates where id = new.ship_template;
    if not found or t.seller_id is distinct from new.seller_id then
      -- never another seller's: as it was
      if tg_op = 'UPDATE' then
        new.ship_template := old.ship_template; new.ship_combine := old.ship_combine;
        new.ship_handling := old.ship_handling; new.ship_cutoff := old.ship_cutoff; new.ship_times := old.ship_times;
      else
        new.ship_template := null; new.ship_combine := null; new.ship_handling := null; new.ship_cutoff := null; new.ship_times := null;
      end if;
    else
      new.pickup := t.pickup; new.ship_free := t.ship_free; new.shipping := t.shipping; new.ship_arrange := t.ship_arrange;
      new.ship_per := t.ship_per; new.ship_combine := t.combine;
      new.ship_handling := t.handling; new.ship_cutoff := t.cutoff; new.ship_times := t.times;
    end if;
  elsif tg_op = 'UPDATE' and (new.pickup, new.ship_free, new.shipping, new.ship_arrange, new.ship_per)
        is distinct from (old.pickup, old.ship_free, old.shipping, old.ship_arrange, old.ship_per) then
    if new.ship_template is not null then
      select * into t from shipping_templates where id = new.ship_template;
      if not found or (new.pickup, new.ship_free, new.shipping, new.ship_arrange, new.ship_per)
           is distinct from (t.pickup, t.ship_free, t.shipping, t.ship_arrange, t.ship_per) then
        new.ship_template := null; new.ship_combine := null; new.ship_handling := null; new.ship_cutoff := null; new.ship_times := null;
      end if;
    else
      new.ship_combine := null; new.ship_handling := null; new.ship_cutoff := null; new.ship_times := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.lot_ship_template() from public, anon, authenticated;

create or replace function public.shipping_templates_of(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'pickup', t.pickup, 'ship_free', t.ship_free, 'shipping', t.shipping,
      'ship_arrange', t.ship_arrange, 'ship_per', t.ship_per, 'combine', t.combine, 'handling', t.handling, 'cutoff', t.cutoff, 'times', t.times,
      'updated_at', t.updated_at,
      'listings', (select count(*) from lots l where l.ship_template = t.id and l.status in ('draft', 'scheduled', 'live')))
      order by lower(t.name)), '[]'::jsonb)
    from shipping_templates t where t.seller_id = p_seller
$$;

create or replace function public.shipping_template_link(p_seller uuid, p_lot bigint, p_template bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if p_template is null then
    update lots l set ship_template = null, ship_combine = null, ship_handling = null, ship_cutoff = null, ship_times = null, updated_at = now()
     where l.id = p_lot and l.seller_id = p_seller and l.ship_template is not null and ship_template_open(l);
    return found;
  end if;
  update lots l set ship_template = t.id, pickup = t.pickup, ship_free = t.ship_free, shipping = t.shipping, ship_arrange = t.ship_arrange,
         ship_per = t.ship_per, ship_combine = t.combine, ship_handling = t.handling, ship_cutoff = t.cutoff, ship_times = t.times, updated_at = now()
    from shipping_templates t
   where t.id = p_template and t.seller_id = p_seller and l.id = p_lot and l.seller_id = p_seller and ship_template_open(l);
  return found;
end $$;

-- saving one, as migration 92's, with its delivery times: a handling time of 0 to 10 business days, an order cut-off
-- and, for each shipping option (free shipping's alone), how long delivery takes. Given together or not at all (the
-- website asks for them; a template without them shows no times), and only for a template that ships.
create or replace function public.shipping_template_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v_id bigint; v_name text; v_pickup text; v_free boolean; v_arrange boolean; v_per text;
  v_sent jsonb; v_ship jsonb := '[]'::jsonb; v_combine numeric; t shipping_templates%rowtype; v_changed int := 0; v_kept int := 0;
  v_handling int; v_cutoff text; v_times jsonb; v_given boolean;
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
  -- its delivery times (Trade Me's handling time, order cut-off and each option's delivery time), when it ships
  v_given := coalesce(jsonb_typeof(p->'handling'), 'null') <> 'null' or coalesce(p->>'cutoff', '') <> ''
          or coalesce(jsonb_typeof(p->'times'), 'null') <> 'null';
  if v_given and (v_free or jsonb_array_length(v_ship) > 0) then
    if coalesce(jsonb_typeof(p->'handling'), 'null') <> 'number' or (p->>'handling')::numeric not in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10) then
      raise exception 'ship_template:choose how many business days you take to send it, from 0 to 10';
    end if;
    v_handling := (p->>'handling')::int;
    v_cutoff := btrim(coalesce(p->>'cutoff', ''));
    if v_cutoff !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'ship_template:choose your order cut-off time'; end if;
    v_times := p->'times';
    if not coalesce(jsonb_typeof(v_times) = 'array' and ship_times_ok(v_times)
                    and jsonb_array_length(v_times) = case when v_free then 1 else jsonb_array_length(v_ship) end, false) then
      raise exception 'ship_template:choose how long delivery takes for each shipping option';
    end if;
  end if;
  if v_id is null then
    insert into shipping_templates (seller_id, name, pickup, ship_free, shipping, ship_arrange, ship_per, combine, handling, cutoff, times)
    values (me, v_name, v_pickup, v_free, v_ship, v_arrange, v_per, v_combine, v_handling, v_cutoff, v_times) returning * into t;
  else
    update shipping_templates set name = v_name, pickup = v_pickup, ship_free = v_free, shipping = v_ship, ship_arrange = v_arrange,
        ship_per = v_per, combine = v_combine, handling = v_handling, cutoff = v_cutoff, times = v_times, updated_at = now()
     where id = v_id returning * into t;
    -- every listing on it that can still change, changes with it
    update lots l set pickup = t.pickup, ship_free = t.ship_free, shipping = t.shipping, ship_arrange = t.ship_arrange, ship_per = t.ship_per,
        ship_combine = t.combine, ship_handling = t.handling, ship_cutoff = t.cutoff, ship_times = t.times, updated_at = now()
     where l.ship_template = t.id and l.seller_id = me and ship_template_open(l)
       and (l.pickup, l.ship_free, l.shipping, l.ship_arrange, l.ship_per, l.ship_combine, l.ship_handling, l.ship_cutoff, l.ship_times)
           is distinct from (t.pickup, t.ship_free, t.shipping, t.ship_arrange, t.ship_per, t.combine, t.handling, t.cutoff, t.times);
    get diagnostics v_changed = row_count;
    select count(*) into v_kept from lots l where l.ship_template = t.id and l.status in ('scheduled', 'live') and not ship_template_open(l);
  end if;
  return jsonb_build_object('id', t.id, 'changed', v_changed, 'kept', v_kept, 'templates', shipping_templates_of(me));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The ways a buyer can get it, each shipped one with its delivery time and the estimated delivery if it's paid now
--    (the days on the seller's clock); the choice recorded keeps the delivery time, never the date
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.ship_eta(l public.lots, p_i int) returns jsonb
language sql stable set search_path = public as $$
  select case when l.ship_handling is not null and x.days is not null then
    jsonb_build_object('days', to_jsonb(x.days), 'arrive', jsonb_build_array(
      to_char(ship_add_days(x.sent, x.days[1], l.state), 'YYYY-MM-DD'), to_char(ship_add_days(x.sent, x.days[2], l.state), 'YYYY-MM-DD')))
    else '{}'::jsonb end
    from (select ship_time_days(l.ship_times->>p_i) days, ship_sent_by(now(), l.ship_handling, l.ship_cutoff, l.state) sent) x
$$;

create or replace function public.lot_delivery_choices(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x.c order by x.o), '[]'::jsonb) from (
    select 0 o, jsonb_build_object('key', 'pickup', 'kind', 'pickup',
             'label', 'Pick-up from ' || coalesce(nullif(concat_ws(', ', nullif(btrim(l.suburb), ''), nullif(l.state, '')), ''), 'the seller'), 'cost', 0) c
     where l.pickup <> 'none'
    union all
    select 1, jsonb_build_object('key', 'free', 'kind', 'free', 'label', 'Free shipping Australia-wide', 'cost', 0) || ship_eta(l, 0)
     where l.ship_free and l.pickup <> 'must'
    union all
    select 1 + e.n, jsonb_build_object('key', 'ship:' || (e.n - 1), 'kind', 'ship', 'label', btrim(e.v->>'label'), 'cost', (e.v->>'cost')::numeric,
             'per', case when l.method = 'buynow' and l.quantity > 1 then l.ship_per end) || ship_eta(l, (e.n - 1)::int)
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

create or replace function public.lot_delivery_pick(l public.lots, p_key text, p_quantity int) returns jsonb
language plpgsql stable set search_path = public as $$
declare v jsonb; v_q int := greatest(coalesce(p_quantity, 1), 1);
begin
  select e.c into v from jsonb_array_elements(lot_delivery_choices(l)) e(c) where e.c->>'key' = p_key;
  if v is null then raise exception 'delivery_pick:choose how you''ll get it, from the seller''s options'; end if;
  return (v - 'arrive') || jsonb_build_object('shipping', case when v->>'kind' = 'later' then null
    when v->>'per' = 'item' then round((v->>'cost')::numeric * v_q, 2) else round((v->>'cost')::numeric, 2) end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The day it's to be sent by, and sending it
-- ---------------------------------------------------------------------------------------------------------------------
-- migration 92's, setting the day it's to be sent by from the listing's handling time (the payment's in now)
create or replace function public.seller_confirm_paid(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record; v_send date;
begin
  select inv.*, l.title, l.seller_id, l.ship_handling, l.ship_cutoff, l.state lot_state into i
    from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) then raise exception 'not_found'; end if;
  if i.pay_method <> 'direct' then raise exception 'not_direct'; end if;
  if i.status = 'paid' then return false; end if;
  if i.status <> 'deposit_paid' then raise exception 'not_awaiting_payment'; end if;
  if i.delivery->>'kind' in ('free', 'ship', 'combine', 'later') then v_send := ship_sent_by(now(), i.ship_handling, i.ship_cutoff, i.lot_state); end if;
  update invoices set status = 'paid', balance_paid_at = now(), send_by = v_send where id = p_invoice;
  update sale_problems set status = 'rejected', decided_at = now(), decision_note = 'The seller confirmed the payment'
   where invoice_id = p_invoice and status = 'open';
  perform queue_notice(i.buyer_id, 'account', 'Paid: the ' || i.title || ' is yours',
    'The seller has confirmed your payment of ' || billing_money(i.price + coalesce(i.shipping, 0)) || '. '
    || case when i.delivery->>'kind' = 'combine' then 'They send it with your other purchase, to the address you gave'
            when i.delivery->>'kind' in ('free', 'ship', 'later') then 'They send it to the address you gave'
            else 'The pickup address is on your purchase page: arrange a time with the seller, and bring your licence.' end
    || case when i.delivery->>'kind' in ('free', 'ship', 'combine', 'later') then
         coalesce(', by ' || to_char(v_send, 'FMDay FMDD FMMonth'), '') || '.' else '' end,
    '/account/invoices/' || p_invoice, 'direct-paid:' || p_invoice);
  return true;
end $$;

-- the seller says it's sent (Trade Me's sold page: shipped, with its tracking), once it's paid: the buyer is told, and
-- told again when a tracking number is added or changed
create or replace function public.seller_mark_sent(p_invoice uuid, p_courier text default null, p_number text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i record; v_courier text := nullif(btrim(regexp_replace(coalesce(p_courier, ''), '\s+', ' ', 'g')), '');
  v_number text := nullif(regexp_replace(coalesce(p_number, ''), '\s+', '', 'g'), ''); v_first boolean;
begin
  select inv.*, l.title, l.seller_id into i from invoices inv join lots l on l.id = inv.lot_id where inv.id = p_invoice for update of inv;
  if not found or (i.seller_id is distinct from (select auth.uid()) and not is_admin()) or i.pay_method <> 'direct' then raise exception 'not_found'; end if;
  if i.status = 'cancelled' then raise exception 'ship_sent:this sale has been cancelled'; end if;
  if i.status <> 'paid' then raise exception 'ship_sent:confirm the payment''s in your account first, and send it only once it is'; end if;
  if coalesce(i.delivery->>'kind', 'pickup') not in ('free', 'ship', 'combine', 'later') then raise exception 'ship_sent:this one''s being picked up, not sent'; end if;
  if v_courier is not null and (char_length(v_courier) > 40 or v_courier !~ '^[A-Za-z0-9 &''.()-]+$' or has_contact_details(v_courier)) then
    raise exception 'ship_sent:give the courier''s name in up to 40 letters and numbers';
  end if;
  if v_number is not null and (char_length(v_number) > 40 or v_number !~ '^[A-Za-z0-9-]+$') then
    raise exception 'ship_sent:give the tracking number in up to 40 letters and numbers';
  end if;
  v_first := i.sent_at is null;
  if not v_first and i.sent_courier is not distinct from v_courier and i.sent_number is not distinct from v_number then return sale_contacts(p_invoice); end if;
  update invoices set sent_at = coalesce(sent_at, now()), sent_courier = v_courier, sent_number = v_number where id = p_invoice;
  if v_first or (v_number is not null and v_number is distinct from i.sent_number) then
    perform queue_notice(i.buyer_id, 'account', case when v_first then 'Sent: the ' || i.title else 'Tracking for the ' || i.title end,
      case when v_first then 'The seller has sent it to the address you gave.' else 'The seller has added how to track it.' end
      || coalesce(' ' || ship_tracking_line(v_courier, v_number), ''),
      '/account/invoices/' || p_invoice, 'ship-sent:' || p_invoice || ':' || coalesce(v_number, '-'));
  end if;
  return sale_contacts(p_invoice);
end $$;

-- what each side sees of a sale: migration 92's, with the day it's to be sent by and how it was sent
create or replace function public.sale_contacts(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i record; me uuid := (select auth.uid()); v_buyer jsonb; v_seller jsonb; v_pay jsonb; v_pickup jsonb; v_admin boolean := is_admin();
  v_choices jsonb; v_last jsonb; v_combine jsonb;
begin
  select inv.id, inv.status, inv.pay_method, inv.buyer_id, inv.price, inv.due_at, inv.ref, inv.quantity, inv.unit_price, inv.delivery, inv.delivery_at,
         inv.shipping, inv.ship_to, inv.ship_note, inv.ship_sent_at, inv.send_by, inv.sent_at, inv.sent_courier, inv.sent_number,
         l.seller_id, l.id lot_id, l.title, l.ship_combine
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
    'ship_to', i.ship_to, 'choices', v_choices, 'ship_to_last', v_last, 'combine', v_combine,
    -- the day it's to be sent by, and when it was sent, with what (migration 93)
    'send_by', i.send_by, 'sent_at', i.sent_at, 'sent_courier', i.sent_courier, 'sent_number', i.sent_number);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Search: free=1, listings with free shipping (Trade Me's Free shipping filter): migration 68's search_pred() and
--    alert sweep with it, and the engine's document with ship_free (the API's index takes the field: EngineQuery)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.search_pred(f jsonb, part text) returns text
language plpgsql immutable set search_path = public as $$
declare w text[] := '{}'; p text := search_price(f); n int;
begin
  case part
  when 'view' then
    return case coalesce(nullif(f->>'view', ''), 'live')
      when 'offers' then $s$l.status = 'offers'$s$
      when 'closed' then $s$(l.status in ('sold','passed','offers','referred') and l.ends_at > now() - interval '60 days')$s$
      else $s$l.status = 'live'$s$ end;
  when 'cat' then
    if f->>'cat' = 'cheap' then w := array_append(w, (p || ' < 5000')::text);
    elsif coalesce(f->>'cat', '') <> '' then w := array_append(w, $s$l.category = ($1->>'cat')$s$::text); end if;
    if coalesce(f->>'type', '') <> '' then w := array_append(w, $s$l.kind = ($1->>'type')$s$::text); end if;
  when 'make' then
    if coalesce(trim(f->>'make'), '') <> '' then w := array_append(w, $s$lower(l.make) = lower(trim($1->>'make'))$s$::text); end if;
    if coalesce(trim(f->>'model'), '') <> '' then
      w := array_append(w, $s$lower(l.model) like (replace(replace(replace(lower(trim($1->>'model')), '\', ''), '%', ''), '_', '') || '%')$s$::text);
    end if;
  when 'state' then if coalesce(f->>'state', '') <> '' then w := array_append(w, $s$l.state = upper($1->>'state')$s$::text); end if;
  when 'fuel' then if coalesce(f->>'fuel', '') <> '' then w := array_append(w, $s$l.fuel_group = lower($1->>'fuel')$s$::text); end if;
  when 'trans' then if coalesce(f->>'trans', '') <> '' then w := array_append(w, $s$l.trans_group = lower($1->>'trans')$s$::text); end if;
  when 'drive' then if coalesce(f->>'drive', '') <> '' then w := array_append(w, $s$l.drive = upper($1->>'drive')$s$::text); end if;
  when 'rest' then
    if f ? '_lot' then w := array_append(w, $s$l.id = ($1->>'_lot')::bigint$s$::text); end if;
    n := coalesce(jsonb_array_length(case when jsonb_typeof(f->'_w') = 'array' then f->'_w' end), 0);
    for i in 0 .. least(n, 6) - 1 loop
      w := array_append(w, format($s$l.search like ('%%' || ($1->'_w'->>%s) || '%%')$s$, i)::text);
    end loop;
    if f_num(f->>'min') is not null then w := array_append(w, (p || $s$ >= f_num($1->>'min')$s$)::text); end if;
    if f_num(f->>'max') is not null then w := array_append(w, (p || $s$ <= f_num($1->>'max')$s$)::text); end if;
    if f_num(f->>'ymin') is not null then w := array_append(w, $s$l.year >= f_num($1->>'ymin')$s$::text); end if;
    if f_num(f->>'ymax') is not null then w := array_append(w, $s$l.year <= f_num($1->>'ymax')$s$::text); end if;
    if f_num(f->>'km') is not null then w := array_append(w, $s$l.odometer <= f_num($1->>'km')$s$::text); end if;
    if f_num(f->>'hrs') is not null then w := array_append(w, $s$l.hours <= f_num($1->>'hrs')$s$::text); end if;
    if f_num(f->>'ccmin') is not null then w := array_append(w, $s$l.engine_cc >= f_num($1->>'ccmin')$s$::text); end if;
    if f_num(f->>'ccmax') is not null then w := array_append(w, $s$l.engine_cc <= f_num($1->>'ccmax')$s$::text); end if;
    if f_num(f->>'berths') is not null then w := array_append(w, $s$l.berths >= f_num($1->>'berths')$s$::text); end if;
    if f_num(f->>'lenmin') is not null then w := array_append(w, $s$l.length_m >= f_num($1->>'lenmin')$s$::text); end if;
    if f_num(f->>'lenmax') is not null then w := array_append(w, $s$l.length_m <= f_num($1->>'lenmax')$s$::text); end if;
    if f_num(f->>'sale') is not null then w := array_append(w, $s$l.sale_id = f_num($1->>'sale')$s$::text); end if;
    if upper(f->>'lic') in ('C','LR','MR','HR','HC','MC') then
      w := array_append(w, $s$array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class) <= array_position(array['C','LR','MR','HR','HC','MC'], upper($1->>'lic'))$s$::text);
    end if;
    if f->>'lams' = '1' then w := array_append(w, 'l.lams'::text); end if;
    if f->>'nores' = '1' then w := array_append(w, '(not l.has_reserve or l.reserve_met)'::text); end if;
    if f->>'buynow' = '1' then w := array_append(w, '(l.buy_now_price is not null and l.current_bid < l.buy_now_price)'::text); end if;
    if f->>'free' = '1' then w := array_append(w, 'l.ship_free'::text); end if;
    if f->>'rego' in ('registered','unregistered') then w := array_append(w, $s$l.registration = ($1->>'rego')$s$::text); end if;
    if f->>'runs' = 'drives' then w := array_append(w, $s$l.runs = 'drives'$s$::text); end if;
    if f->>'inspected' = '1' then w := array_append(w, 'l.inspected_at is not null'::text); end if;
    if f->>'wo' = 'clear' then w := array_append(w, $s$l.write_off_status = 'none'$s$::text); end if;
    if f->>'wo' = 'writeoff' then w := array_append(w, $s$l.write_off_status in ('repairable','inspected','statutory')$s$::text); end if;
    if f->>'how' = 'timed' then w := array_append(w, $s$(l.method = 'auction' and l.live_state is null)$s$::text); end if;
    if f->>'how' = 'live' then w := array_append(w, 'l.live_state is not null'::text); end if;
    if f->>'how' = 'tender' then w := array_append(w, $s$l.method = 'tender'$s$::text); end if;
    if f->>'how' = 'auction' then w := array_append(w, $s$l.method = 'auction'$s$::text); end if;
    if f->>'how' = 'classified' then w := array_append(w, $s$l.method = 'classified'$s$::text); end if;
    if f->>'seller' in ('private','business') then w := array_append(w, $s$l.seller_type = ($1->>'seller')$s$::text); end if;
    if upper(f->>'grade') in ('A','B','C','D','E') then w := array_append(w, $s$l.visual_grade <= upper($1->>'grade')$s$::text); end if;
    if f->>'ending' = '1h' then w := array_append(w, $s$l.ends_at <= now() + interval '1 hour'$s$::text); end if;
    if f->>'ending' = 'today' then w := array_append(w, $s$l.ends_at <= now() + interval '24 hours'$s$::text); end if;
    if f->>'ending' = '3d' then w := array_append(w, $s$l.ends_at <= now() + interval '3 days'$s$::text); end if;
  else return null;
  end case;
  return case when cardinality(w) = 0 then null else '(' || array_to_string(w, ' and ') || ')' end;
end $$;

create or replace function public.queue_search_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare n int; v_minute bigint := floor(extract(epoch from now()) / 60)::bigint;
begin
  with fresh as (
    select * from lots where status = 'live' and published_at > now() - interval '1 day'
  ), m as (
    select s.id, s.user_id, s.label, count(*) cnt,
      string_agg(l.title || ' · ' || case when l.method = 'tender' then 'tender' else '$' || to_char(greatest(l.current_bid, l.start_price), 'FM999,999,990') end,
        E'\n' order by l.ends_at) items
    from saved_searches s join fresh l on l.published_at > coalesce(s.last_notified_at, s.created_at)
      and (s.f_cat is null or s.f_cat = l.category or (s.f_cat = 'cheap' and greatest(l.current_bid, l.start_price) < 5000))
      and (s.f_type is null or s.f_type = l.kind)
      and (s.f_state is null or s.f_state = l.state)
      and (s.f_make is null or lower(l.make) = s.f_make)
      and (s.f_model is null or lower(l.model) like s.f_model || '%')
      and (s.f_min is null or greatest(l.current_bid, l.start_price) >= s.f_min)
      and (s.f_max is null or greatest(l.current_bid, l.start_price) <= s.f_max)
      and (s.f_ymin is null or l.year >= s.f_ymin)
      and (s.f_ymax is null or l.year <= s.f_ymax)
      and (s.f_km is null or l.odometer <= s.f_km)
      and (s.f_fuel is null or l.fuel_group = s.f_fuel)
      and (s.f_trans is null or l.trans_group = s.f_trans)
      and (s.f_drive is null or l.drive = s.f_drive)
      and (s.query->>'rego' is null or l.registration = s.query->>'rego')
      and (s.query->>'runs' is null or l.runs = s.query->>'runs')
      and ((s.query->>'inspected') is distinct from '1' or l.inspected_at is not null)
      and ((s.query->>'wo') is distinct from 'clear' or l.write_off_status = 'none')
      and ((s.query->>'wo') is distinct from 'writeoff' or l.write_off_status in ('repairable','inspected','statutory'))
      and ((s.query->>'how') is distinct from 'timed' or (l.method = 'auction' and l.live_state is null))
      and ((s.query->>'how') is distinct from 'live' or l.live_state is not null)
      and ((s.query->>'how') is distinct from 'tender' or l.method = 'tender')
      and ((s.query->>'how') is distinct from 'auction' or l.method = 'auction')
      and ((s.query->>'how') is distinct from 'classified' or l.method = 'classified')
      and ((s.query->>'free') is distinct from '1' or l.ship_free)
      and (f_num(s.query->>'sale') is null or l.sale_id = f_num(s.query->>'sale'))
      and (s.f_words = '{}' or not exists (select 1 from unnest(s.f_words) w where l.search not like '%' || w || '%'))
      and (not s.f_extra or (
            ((s.query->>'lams') is distinct from '1' or l.lams)
        and ((s.query->>'nores') is distinct from '1' or not l.has_reserve or l.reserve_met)
        and (s.query->>'lic' is null or array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class) <= array_position(array['C','LR','MR','HR','HC','MC'], upper(s.query->>'lic')))
        and (f_num(s.query->>'berths') is null or l.berths >= f_num(s.query->>'berths'))
        and (f_num(s.query->>'hrs') is null or l.hours <= f_num(s.query->>'hrs'))
        and (f_num(s.query->>'ccmin') is null or l.engine_cc >= f_num(s.query->>'ccmin'))
        and (f_num(s.query->>'ccmax') is null or l.engine_cc <= f_num(s.query->>'ccmax'))
        and (f_num(s.query->>'lenmin') is null or l.length_m >= f_num(s.query->>'lenmin'))
        and (f_num(s.query->>'lenmax') is null or l.length_m <= f_num(s.query->>'lenmax'))
        and (s.query->>'seller' is null or l.seller_type = s.query->>'seller')
        and (s.query->>'grade' is null or l.visual_grade <= upper(s.query->>'grade'))))
    group by s.id, s.user_id, s.label
  ), upd as (
    update saved_searches s set last_notified_at = now() from m where s.id = m.id returning m.*
  ), t as (
    select u.id sid, u.user_id, u.items,
      u.cnt || ' new match' || case when u.cnt > 1 then 'es' else '' end || ' for “' || u.label || '”' as title,
      p.email, p.mobile, p.mobile_verified, coalesce(p.notify -> 'searches', '{"sms":false,"email":true}'::jsonb) prefs
    from upd u join profiles p on p.id = u.user_id where not p.suspended
  ), app as (
    insert into notifications (user_id, kind, title, body, link, channels)
    select user_id, 'searches', title, items, '/watchlist#searches',
      array_remove(array[case when (prefs->>'sms')::boolean and mobile_verified then 'sms' end,
                         case when (prefs->>'email')::boolean and email is not null then 'email' end], null)
    from t returning 1
  ), sms as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select user_id, 'sms', mobile, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':sms', 9
    from t where (prefs->>'sms')::boolean and mobile is not null and mobile_verified
    on conflict (dedupe_key) do nothing returning 1
  ), em as (
    insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
    select user_id, 'email', email, 'searches', title, items, '/watchlist#searches', 'search:' || sid || ':' || v_minute || ':email', 9
    from t where (prefs->>'email')::boolean and email is not null
    on conflict (dedupe_key) do nothing returning 1
  )
  select (select count(*) from app) into n;
  return n;
end $$;
revoke execute on function public.queue_search_alerts() from public, anon, authenticated;
grant execute on function public.queue_search_alerts() to service_role;

create or replace function public.search_doc(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', l.id, 'status', l.status, 'category', l.category, 'kind', l.kind,
    'make', l.make, 'make_lc', lower(l.make), 'model_lc', lower(l.model),
    'make_model', case when l.make is not null and l.model is not null then l.make || '|' || l.model end,
    'state', l.state, 'fuel_group', l.fuel_group, 'trans_group', l.trans_group, 'drive', l.drive, 'search', l.search,
    'price_live', greatest(l.current_bid, l.start_price),
    'price_shown', coalesce(l.sold_price, greatest(l.current_bid, l.start_price)),
    'year', l.year, 'odometer', l.odometer, 'hours', l.hours, 'usage', coalesce(l.odometer, l.hours),
    'engine_cc', l.engine_cc, 'berths', l.berths, 'length_m', l.length_m, 'sale_id', l.sale_id,
    'licence_rank', array_position(array['C','LR','MR','HR','HC','MC'], l.licence_class),
    'lams', l.lams, 'has_reserve', l.has_reserve, 'reserve_met', l.reserve_met,
    'buy_now_price', l.buy_now_price, 'buy_now_open', (l.buy_now_price is not null and l.current_bid < l.buy_now_price),
    'registration', l.registration, 'runs', l.runs, 'inspected', l.inspected_at is not null,
    'write_off_status', l.write_off_status, 'method', l.method, 'live_state', l.live_state,
    'seller_type', l.seller_type, 'visual_grade', l.visual_grade, 'ship_free', l.ship_free,
    'ends_at', l.ends_at, 'published_at', l.published_at, 'promo_rank', l.promo_rank, 'bid_count', l.bid_count))
$$;
-- (a listing whose shipping changes is sent to the engine again by the queue's trigger; the API's indexer adds ship_free to
-- an index made before it and sends every listing again: SearchEngine.EnsureIndexAsync)

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who may run what
-- ---------------------------------------------------------------------------------------------------------------------
-- a listing's estimated delivery is worked out as whoever's looking at it, signed in or not: the state's time zone is a
-- fixed list, so anyone may read it (migration 26 kept it from visitors; only ship_sent_by() needs it for them)
grant execute on function public.state_tz(text) to anon;
revoke execute on function public.seller_mark_sent(uuid, text, text) from public, anon;
grant execute on function public.seller_mark_sent(uuid, text, text) to authenticated, service_role;
