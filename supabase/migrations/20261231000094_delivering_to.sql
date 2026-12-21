-- Shipping by destination, and delivery estimates in search, the Trade Me way (migration 94; register section 48)
--
-- Rory (21 December 2026, "Next" after delivery times): Trade Me's search results show "shipping costs and expected
-- delivery times to your preferred delivery location". A Shipping Template's options each have a destination ("Shipping
-- costs by destination": "Destinations are based on a location tree/hierarchy. Buyers will see the shipping rates relevant
-- to their location when they search - it is a good idea to have one nationwide option"), and the buyer's delivery
-- location comes from their account address, or the location they choose under Refine, then Shipping. Its search cards
-- say "$9.99 shipping nationwide" and "Expected delivery in 3-5 business days", "Free shipping", or, where it doesn't know
-- where the buyer is, "Shipping from $7.99". Here:
--   1. each shipping option on a template may have a destination: Australia-wide ('AU') or one state or territory, the
--      level of Trade Me's tree that fits Australia; a template with delivery times names one for every option;
--   2. a listing carries its template's destinations inside its shipping (as it carries the costs), and a form that
--      sends its options back unchanged without them (the apps' List an item has none) keeps them;
--   3. each way a buyer can get it says where it delivers to, and buying with an option for one state needs a delivery
--      address in that state.
-- The cards' lines are worked out where they're shown, from what every card already carries (src/lib/shipping.ts:
-- cardShipping()), for the state of the member's address or the one chosen under Refine: nothing about where a buyer is
-- reaches the database or the edge's cache.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Destinations
-- ---------------------------------------------------------------------------------------------------------------------
-- where a shipping option delivers to: anywhere in Australia, or one state or territory
create or replace function public.ship_dest_ok(p text) returns boolean
language sql immutable as $$
  select p in ('AU', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')
$$;

-- a destination in words, as a sentence says it (shipPlace() in src/lib/shipping.ts says the same)
create or replace function public.ship_place(p text) returns text
language sql immutable as $$
  select case upper(btrim(coalesce(p, '')))
    when 'AU' then 'Australia-wide' when 'ACT' then 'the Australian Capital Territory' when 'NSW' then 'New South Wales'
    when 'NT' then 'the Northern Territory' when 'QLD' then 'Queensland' when 'SA' then 'South Australia'
    when 'TAS' then 'Tasmania' when 'VIC' then 'Victoria' when 'WA' then 'Western Australia' end
$$;

-- a listing's or a template's shipping costs: up to ten, each with its words and price, and where it delivers to if it
-- says (a destination, as ship_dest_ok() takes them: written out here, since the tables' checks call this one)
create or replace function public.shipping_ok(p jsonb) returns boolean
language sql immutable as $$
  select coalesce(jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 10 and not exists (
    select 1 from jsonb_array_elements(p) e
     where jsonb_typeof(e) <> 'object' or char_length(trim(coalesce(e->>'label', ''))) not between 2 and 40
        or coalesce(jsonb_typeof(e->'cost'), '') <> 'number' or (e->>'cost')::numeric < 0 or (e->>'cost')::numeric > 20000
        or (e ? 'to' and not (jsonb_typeof(e->'to') = 'string'
            and e->>'to' in ('AU', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA')))), false)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A listing keeps its destinations
-- ---------------------------------------------------------------------------------------------------------------------
-- shipping options sent without destinations, given back the ones they had: each with the same words and price as one
-- before it that had a destination takes that destination (in order, each once). Options that changed have none.
create or replace function public.ship_keep_to(p_new jsonb, p_old jsonb) returns jsonb
language plpgsql immutable as $$
declare v_out jsonb := '[]'::jsonb; e jsonb; o jsonb; v_used int[] := '{}'; i int; v_found int;
begin
  if jsonb_typeof(p_new) is distinct from 'array' or jsonb_typeof(p_old) is distinct from 'array' then return p_new; end if;
  for e in select x from jsonb_array_elements(p_new) x loop
    if jsonb_typeof(e) = 'object' and not (e ? 'to') then
      v_found := null;
      for i in 0 .. jsonb_array_length(p_old) - 1 loop
        o := p_old->i;
        if not (i = any(v_used)) and jsonb_typeof(o) = 'object' and o ? 'to'
           and btrim(coalesce(o->>'label', '')) = btrim(coalesce(e->>'label', '')) and o->'cost' = e->'cost' then
          v_found := i;
          exit;
        end if;
      end loop;
      if v_found is not null then
        v_used := v_used || v_found;
        e := e || jsonb_build_object('to', p_old->v_found->'to');
      end if;
    end if;
    v_out := v_out || jsonb_build_array(e);
  end loop;
  return v_out;
end $$;

-- the listing's template (migration 92, with its delivery times: migration 93), now keeping the destinations a form sent
-- back without them first, so a listing whose shipping didn't change stays on its template
create or replace function public.lot_ship_template() returns trigger
language plpgsql security definer set search_path = public as $$
declare t shipping_templates%rowtype;
begin
  if tg_op = 'UPDATE' and new.shipping is distinct from old.shipping then
    new.shipping := ship_keep_to(new.shipping, old.shipping);
  end if;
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

-- a template's shipping options take a destination each; one with delivery times names one for every option (Trade Me's
-- template: "Select the shipping destination")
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
    if exists (select 1 from jsonb_array_elements(v_sent) e where jsonb_typeof(e) = 'object' and e ? 'to'
                and not (jsonb_typeof(e->'to') = 'string' and ship_dest_ok(e->>'to'))) then
      raise exception 'ship_template:choose where each shipping option delivers to';
    end if;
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
    select coalesce(jsonb_agg(jsonb_build_object('label', btrim(e->>'label'), 'cost', e->'cost')
             || case when e ? 'to' then jsonb_build_object('to', e->'to') else '{}'::jsonb end order by n), '[]'::jsonb)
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
    -- and where each shipping cost delivers to (free shipping is Australia-wide)
    if exists (select 1 from jsonb_array_elements(v_ship) e where not (e ? 'to')) then
      raise exception 'ship_template:choose where each shipping option delivers to';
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
-- 3. The ways a buyer can get it say where they deliver to, and buying checks it
-- ---------------------------------------------------------------------------------------------------------------------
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
             'per', case when l.method = 'buynow' and l.quantity > 1 then l.ship_per end)
             || case when e.v ? 'to' then jsonb_build_object('to', e.v->'to') else '{}'::jsonb end || ship_eta(l, (e.n - 1)::int)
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

-- a shipping option for one state goes only to an address in it (reachProblem() in src/lib/shipping.ts says the same)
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
    if v_choice->>'kind' = 'ship' and coalesce(v_choice->>'to', 'AU') <> 'AU' and v_to->>'state' is distinct from v_choice->>'to' then
      raise exception 'delivery_pick:that shipping option only delivers to %', ship_place(v_choice->>'to');
    end if;
  end if;
  return jsonb_build_object('choice', v_choice, 'ship_to', v_to);
end $$;
