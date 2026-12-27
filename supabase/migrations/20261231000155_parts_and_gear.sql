-- =====================================================================================================================
-- Parts and gear: motorbike parts, motorbike helmets and clothing, and boat parts (migration 155; register section 106)
--
-- Rory (27 December 2026): "Yes seperate catergories". Until now a motorbike's exhaust and an outboard had only Car parts
-- & accessories to go in, and a helmet nowhere. Three more categories, treated exactly as car parts and car stereos are
-- (migrations 50, 89 to 92): free to list, a success fee when they sell, by auction or Buy Now only (one or several the
-- same), never with an asking price, with their condition and their shipping:
--   * motorbike-parts (Motorbike parts & accessories): what it suits is its make and model, as a car's part is;
--   * motorbike-gear (Motorbike helmets & clothing): its make is its own brand, its variant its size;
--   * boat-parts (Boat parts & accessories, outboards and a jet ski's parts too): its own brand and model.
-- Everything that asks parts_categories() already follows: the success fee, quantities, a business's fee on shipping,
-- spins, price tests, the price guide and suggestions. What names the categories one by one is here. Their names, kinds
-- and words are src/lib/categories.ts and vehicles.ts (tests/unit/partsgear.test.mjs holds the two together).
-- "Parts and gear" is what members read for all five.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- The categories, and their pictures
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots drop constraint if exists lots_category_check;
alter table public.lots add constraint lots_category_check
  check (category in ('cars','utes','vans','trucks','trailers','buses','motorbikes','caravans','boats','machinery',
                      'aircraft','horse-floats','specialist-cars','wrecked-cars','car-parts','car-stereos',
                      'motorbike-parts','motorbike-gear','boat-parts'));
alter table public.lots drop constraint if exists lots_vehicle_type_check;
alter table public.lots add constraint lots_vehicle_type_check
  check (vehicle_type in ('car','ute','truck','van','bus','bike','caravan','boat','trailer','tractor','plane','float','part','stereo','classic','wreck',
                          'sprocket','helmet','propeller'));

-- MARKET_CATEGORIES in src/lib/marketplace.ts, A to Z
create or replace function public.selling_categories() returns text[]
language sql stable set search_path = public as $$
  select case when platform_mode()
    then array['aircraft','boat-parts','boats','buses','car-parts','car-stereos','caravans','cars','horse-floats','motorbike-gear','motorbike-parts','motorbikes',
               'specialist-cars','trailers','trucks','wrecked-cars']
    else coalesce((select array(select jsonb_array_elements_text(value->'categories')) from settings
                    where key = 'selling' and jsonb_typeof(value->'categories') = 'array'), array['trucks']) end;
$$;

-- PARTS_CATEGORIES in src/lib/categories.ts, in its order
create or replace function public.parts_categories() returns text[]
language sql stable set search_path = public as $$
  select coalesce((select array(select jsonb_array_elements_text(value->'parts'->'categories')) from settings
                    where key = 'selling' and jsonb_typeof(value->'parts'->'categories') = 'array'),
                  array['car-parts','motorbike-parts','motorbike-gear','boat-parts','car-stereos']);
$$;
update public.settings set value = jsonb_set(value, '{parts,categories}', '["car-parts", "motorbike-parts", "motorbike-gear", "boat-parts", "car-stereos"]'::jsonb)
 where key = 'selling' and jsonb_typeof(value->'parts'->'categories') = 'array';

-- certNeeded() in src/lib/transfer.ts: nothing to inspect on a part
create or replace function public.roadworthy_needed(p_state text, p_year integer, p_category text, p_gvm integer) returns text
language sql stable set search_path = public as $$
select case
    when p_category in ('boats', 'machinery', 'aircraft', 'car-parts', 'motorbike-parts', 'motorbike-gear', 'boat-parts', 'car-stereos') then null
    when upper(coalesce(p_state, '')) = 'QLD' and (p_category in ('cars', 'utes', 'vans', 'motorbikes')
         or (p_category in ('caravans', 'trailers') and coalesce(p_gvm, 750) between 750 and 4500)
         or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4500) <= 4500)) then 'safety certificate'
    when upper(coalesce(p_state, '')) = 'QLD' and (p_category in ('trucks', 'buses')
         or (p_category in ('caravans', 'trailers') and coalesce(p_gvm, 0) > 4500)) then 'certificate of inspection'
    when upper(coalesce(p_state, '')) = 'NSW' then 'inspection report'
    when upper(coalesce(p_state, '')) = 'VIC' and (p_category in ('cars', 'utes', 'vans', 'motorbikes', 'trucks', 'buses')
         or (p_category in ('caravans', 'trailers') and coalesce(p_gvm, 0) > 4500)) then 'roadworthy certificate'
    when upper(coalesce(p_state, '')) = 'ACT' and coalesce(extract(year from current_date)::int - p_year, 99) >= 6
         and (p_category in ('cars', 'utes', 'vans', 'motorbikes', 'caravans', 'trailers')
              or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4500) <= 4500)) then 'roadworthy inspection'
    when upper(coalesce(p_state, '')) = 'NT' and coalesce(extract(year from current_date)::int - p_year, 99) >= 7
         and (p_category in ('cars', 'utes', 'vans', 'motorbikes')
              or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4500) <= 4500)) then 'roadworthy inspection'
    when upper(coalesce(p_state, '')) = 'SA' and coalesce(extract(year from current_date)::int - p_year, 99) >= 3
         and (p_category in ('caravans', 'trailers') or (p_category in ('trucks', 'buses') and coalesce(p_gvm, 4501) > 4500)) then 'inspection'
  end
  from (select case p_category when 'horse-floats' then 'trailers' when 'specialist-cars' then 'cars' when 'wrecked-cars' then 'cars' else p_category end as p_category) n
$$;

-- each category's name, for the automatic checks and advertisers' reports (CATEGORIES in src/lib/categories.ts)
create or replace function public.screen_category_name(p text) returns text
language sql immutable set search_path = public as $$
  select coalesce('{"aircraft": "Aircraft", "boat-parts": "Boat parts & accessories", "boats": "Boats & marine", "buses": "Buses", "car-parts": "Car parts & accessories", "car-stereos": "Car stereos", "caravans": "Caravans & motorhomes", "cars": "Cars", "horse-floats": "Horse floats", "motorbike-gear": "Motorbike helmets & clothing", "motorbike-parts": "Motorbike parts & accessories", "motorbikes": "Motorbikes", "specialist-cars": "Specialist cars", "trailers": "Trailers", "trucks": "Trucks", "wrecked-cars": "Wrecked cars"}'::jsonb ->> p, p)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The rules that name them: a listing's video (migration 124), an online shop's products (139), and going live
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_youtube_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.youtube is null or not platform_mode() then return new; end if;
  if tg_op = 'UPDATE' and new.youtube is not distinct from old.youtube and new.category is not distinct from old.category then return new; end if;
  if coalesce(new.category, '') <> all (parts_categories())
     or exists (select 1 from stores st where st.owner_id = new.seller_id and store_live(st)) then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.youtube is distinct from old.youtube then
    raise exception 'listing_video:only a business with a store can add a video to parts and gear';
  end if;
  new.youtube := null;
  return new;
end $$;

alter table public.shop_items drop constraint if exists shop_items_my_category_check;
alter table public.shop_items add constraint shop_items_my_category_check
  check (my_category in ('car-parts', 'motorbike-parts', 'motorbike-gear', 'boat-parts', 'car-stereos'));

create or replace function public.shop_settings_clean(p jsonb, p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_cat text := p->>'category'; v_kind text := p->>'kind'; v_cond text := coalesce(p->>'condition', 'new');
  v_template bigint; v_round text := coalesce(p->>'round', 'nearest'); v_adjust int; v_map jsonb := '{}'::jsonb; k text; v jsonb;
begin
  if v_cat is null or v_cat <> all (parts_categories()) then raise exception 'online_shop:choose a category for your parts and gear'; end if;
  if v_kind is null or v_kind !~ '^[a-z0-9-]{2,30}$' then raise exception 'online_shop:choose what kind of parts or gear they are'; end if;
  if v_cond not in ('new', 'used') then raise exception 'online_shop:say whether they''re new or used'; end if;
  if p->'template' is not null and jsonb_typeof(p->'template') <> 'null' then
    if jsonb_typeof(p->'template') <> 'number' then raise exception 'online_shop:choose one of your shipping templates'; end if;
    v_template := (p->>'template')::bigint;
    if not exists (select 1 from shipping_templates t where t.id = v_template and t.seller_id = p_owner) then
      raise exception 'online_shop:choose one of your shipping templates';
    end if;
  end if;
  if v_round not in ('nearest', 'up', 'down') then raise exception 'online_shop:choose how prices are rounded'; end if;
  if p->'adjust' is not null and jsonb_typeof(p->'adjust') <> 'null' then
    if jsonb_typeof(p->'adjust') <> 'number' or (p->>'adjust')::numeric <> trunc((p->>'adjust')::numeric)
       or (p->>'adjust')::numeric not between (shop_limits()->>'adjust_min')::int and (shop_limits()->>'adjust_max')::int then
      raise exception 'online_shop:change prices by a whole percentage from % to %', shop_limits()->>'adjust_min', shop_limits()->>'adjust_max';
    end if;
    v_adjust := (p->>'adjust')::int;
  end if;
  if p->'map' is not null and jsonb_typeof(p->'map') <> 'null' then
    if jsonb_typeof(p->'map') <> 'object' then raise exception 'online_shop:check the categories for your shop''s product types'; end if;
    if (select count(*) from jsonb_object_keys(p->'map')) > (shop_limits()->>'map')::int then
      raise exception 'online_shop:that''s more product types than we can keep (% at most)', shop_limits()->>'map';
    end if;
    for k, v in select * from jsonb_each(p->'map') loop
      if char_length(k) not between 1 and 120 or jsonb_typeof(v) <> 'object' or coalesce(v->>'category', '') <> all (parts_categories())
         or coalesce(v->>'kind', '') !~ '^[a-z0-9-]{2,30}$' then
        raise exception 'online_shop:check the categories for your shop''s product types';
      end if;
      v_map := v_map || jsonb_build_object(k, jsonb_build_object('category', v->>'category', 'kind', v->>'kind'));
    end loop;
  end if;
  return jsonb_build_object('category', v_cat, 'kind', v_kind, 'condition', v_cond, 'template', v_template,
    'auto', coalesce((p->>'auto')::boolean, false), 'round', v_round, 'adjust', coalesce(v_adjust, 0), 'map', v_map);
end $$;

create or replace function public.dealer_shop_item(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); i shop_items%rowtype; k shop_links%rowtype; v text;
begin
  select * into i from shop_items where id = p_id for update;
  if not found then raise exception 'online_shop:we couldn''t find that product'; end if;
  select * into k from shop_links where id = i.link_id;
  if k.store_id is distinct from (a->>'store')::bigint or k.status = 'off' then raise exception 'online_shop:we couldn''t find that product'; end if;
  if p ? 'listed' then
    if coalesce((p->>'listed')::boolean, false) and not i.listed then i.listed_at := now(); end if;
    i.listed := coalesce((p->>'listed')::boolean, false);
  end if;
  if p ? 'title' then
    v := nullif(btrim(regexp_replace(coalesce(p->>'title', ''), '\s+', ' ', 'g')), '');
    if v is not null and char_length(v) not between 5 and 80 then raise exception 'online_shop:the title is 5 to 80 characters'; end if;
    i.my_title := v;
  end if;
  if p ? 'body' then
    v := nullif(btrim(coalesce(p->>'body', '')), '');
    if v is not null and char_length(v) not between 20 and 6000 then raise exception 'online_shop:the description is 20 to 6,000 characters'; end if;
    i.my_body := v;
  end if;
  if p ? 'price' then
    if p->'price' is null or jsonb_typeof(p->'price') = 'null' then i.my_price := null;
    elsif jsonb_typeof(p->'price') <> 'number' or (p->>'price')::numeric <> trunc((p->>'price')::numeric) or (p->>'price')::numeric not between 1 and 5000000 then
      raise exception 'online_shop:set the price in whole dollars, from $1';
    else i.my_price := (p->>'price')::int; end if;
  end if;
  if p ? 'category' then
    if coalesce(p->>'category', '') = '' then i.my_category := null; i.my_kind := null;
    elsif p->>'category' <> all (parts_categories()) or coalesce(p->>'kind', '') !~ '^[a-z0-9-]{2,30}$' then
      raise exception 'online_shop:choose its category and its type';
    else i.my_category := p->>'category'; i.my_kind := p->>'kind'; end if;
  end if;
  update shop_items set listed = i.listed, listed_at = i.listed_at, my_title = i.my_title, my_body = i.my_body, my_price = i.my_price, my_category = i.my_category,
         my_kind = i.my_kind, problem = null, changed_at = now() where id = i.id;
  update shop_links set due_at = now() where id = k.id;
  return jsonb_build_object('ok', true, 'id', i.id);
end $$;

-- lot_publish_check() as it is (migration 89's), with "parts and gear" in the three things it says about them: the words
-- alone are changed in the function the database has, so nothing else in it can be
do $$
declare d text := pg_get_functiondef('public.lot_publish_check()'::regprocedure); was text; n int := 0; w text[];
begin
  foreach w slice 1 in array array[
    ['Buy Now only (parts and accessories) or with an asking price', 'Buy Now only (parts and gear) or with an asking price'],
    ['not_ready:Buy Now only is for parts and accessories.', 'not_ready:Buy Now only is for parts and gear.'],
    ['not_ready:parts and accessories are sold by auction', 'not_ready:parts and gear are sold by auction']
  ] loop
    was := d;
    d := replace(d, w[1], w[2]);
    if d = was then raise exception 'lot_publish_check() doesn''t say "%"', w[1]; end if;
  end loop;
  execute d;
end $$;

-- the catalogue's names for them (migration 74): Prices, a price change's email, a price test
update public.catalogue_products set name = replace(name, 'parts and accessories', 'parts and gear'), phrase = replace(phrase, 'parts and accessories', 'parts and gear')
 where code like 'parts.%';
