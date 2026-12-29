-- Migration 166: a map on each business's page and its listings (build 16; register section 120), as the reference site's
-- dealers have: the business drops a pin where it is, and buyers see it on a map with a way to get directions.
--
--   * The pin is the business's own to place, on Your store beside its street address (stores.lat, stores.lng): nothing
--     guesses where a business is and shows it to buyers. The API finds the street to start from; the business says where.
--   * It goes with the address. Without a street address there's no pin (a sole trader who works from home can leave both
--     out), and when the address changes the pin goes with it until the business puts it on the new one.
--   * The map itself is ours: drawn by our own API from OpenStreetMap's data, so a page never loads anything from a map
--     company and nobody's told who's looking (api/src/Tyrebiter.Api/Maps). The database keeps only where the pin is.
--
-- Refusals are bad_pin:<words> from store_save() (storeError() in src/lib/stores.ts says the words) and store_pin:<words>
-- for our team (a passthrough in src/lib/errorWords.ts), word for word with PIN_ERRORS (src/lib/storeMap.ts;
-- tests/unit/storemap.test.mjs).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Where a business is
-- ---------------------------------------------------------------------------------------------------------------------
-- five decimal places are about a metre
alter table public.stores add column if not exists lat numeric(7, 5), add column if not exists lng numeric(8, 5);
alter table public.stores drop constraint if exists stores_pin;
alter table public.stores add constraint stores_pin check (
  (lat is null and lng is null)
  or (lat is not null and lng is not null and lat between -44 and -9 and lng between 96 and 169
      and street is not null and suburb is not null and state is not null and postcode is not null));

-- how far from the middle of its suburb a pin can be, in kilometres (PIN_LIMITS): far enough for the biggest country
-- localities a business is in, near enough that a pin left somewhere by mistake is noticed
create or replace function public.store_pin_limits() returns jsonb
language sql immutable as $$ select '{"km": 100}'::jsonb $$;

-- A store's pin put where its owner says, or taken off (null). Only from store_save(), once the address is saved.
create or replace function public.store_pin_put(p_store bigint, p_pin jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v_lat numeric; v_lng numeric; v_middle numeric[];
begin
  select * into s from stores where id = p_store for update;
  if p_pin is null or jsonb_typeof(p_pin) = 'null' then
    update stores set lat = null, lng = null where id = p_store and lat is not null;
    return;
  end if;
  if jsonb_typeof(p_pin) <> 'object' or jsonb_typeof(p_pin->'lat') is distinct from 'number' or jsonb_typeof(p_pin->'lng') is distinct from 'number' then
    raise exception 'bad_pin:your pin didn''t come through, so put it on the map again';
  end if;
  if s.street is null or s.suburb is null or s.state is null or s.postcode is null then
    raise exception 'bad_pin:add your street address, suburb, state and postcode, then put your pin on the map';
  end if;
  v_lat := round((p_pin->>'lat')::numeric, 5);
  v_lng := round((p_pin->>'lng')::numeric, 5);
  v_middle := place_point(s.suburb || ', ' || s.state || ' ' || s.postcode);
  if v_lat not between -44 and -9 or v_lng not between 96 and 169
     or (v_middle is not null and earth_km(v_middle[1], v_middle[2], v_lat, v_lng) > (store_pin_limits()->>'km')::numeric) then
    raise exception 'bad_pin:your pin is a long way from %, so move it to where your business is', s.suburb;
  end if;
  update stores set lat = v_lat, lng = v_lng where id = p_store and (lat, lng) is distinct from (v_lat, v_lng);
end $$;

-- The pin goes with the address: a different street, suburb, state or postcode takes it off (typed another way, "Road" for
-- "Rd", it's the same place), and store_save() puts it back when the form sent one for the new address.
create or replace function public.stores_pin_follows() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.lat is not null and (new.lat, new.lng) is not distinct from (old.lat, old.lng)
     and (address_key(new.street, new.postcode) is distinct from address_key(old.street, old.postcode)
          or lower(coalesce(new.suburb, '')) <> lower(coalesce(old.suburb, '')) or new.state is distinct from old.state) then
    new.lat := null;
    new.lng := null;
  end if;
  return new;
end $$;
drop trigger if exists aa_stores_pin on public.stores;
create trigger aa_stores_pin before update of street, suburb, state, postcode on public.stores for each row execute function public.stores_pin_follows();

-- A pin with the address it's for, as a listing carries it (lot_seller_card(): the store's own page has both already).
create or replace function public.store_pin(s public.stores) returns jsonb
language sql stable set search_path = public as $$
  select case when s.lat is not null then
    jsonb_build_object('lat', s.lat, 'lng', s.lng, 'street', s.street, 'suburb', s.suburb, 'state', s.state, 'postcode', s.postcode) end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Our team takes a pin off that isn't where the business is (Admin → Stores)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store_pin_off(p_store bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; v_why text := left(btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')), 300);
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  if s.lat is null then raise exception 'store_pin:that business has no pin on the map'; end if;
  update stores set lat = null, lng = null where id = p_store;
  perform store_activity_add(p_store, null, 'pin_off', jsonb_build_object('tyrebiter', true, 'why', v_why));
  perform queue_notice(s.owner_id, 'seller', 'We''ve taken your pin off the map',
    'Buyers don''t see a map with ' || s.name || ' on it any more: ' || rtrim(v_why, '.!? ')
      || '. Your address still shows. You can put the pin where your business is on Your store.',
    '/account/store', 'store-pin-off:' || p_store || ':' || floor(extract(epoch from now())));
  return jsonb_build_object('ok', true, 'slug', s.slug);
end $$;

alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in (
  'invite', 'invite_again', 'invite_cancel', 'join', 'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks', 'location_ask', 'location_cancel', 'location_answer',
  'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision', 'inside', 'inside_again', 'inside_remove', 'chat_settings', 'chat_block', 'chat_unblock', 'shop_connect',
  'shop_disconnect', 'shop_settings', 'spot', 'spot_remove', 'spin_blur', 'spin_blur_off', 'spin_blur_setting',
  'listing_offer', 'listing_offer_remove', 'listing_offer_off', 'lender_ask', 'lender_off', 'lender_decision', 'pin_off'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Functions changed only here
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare was text; w text[]; n int;
begin
  foreach w slice 1 in array array[
    -- a store's saved with its pin, when the form sends one (a form that doesn't, keeps it while the address is the same)
    ['public.store_save(jsonb)', '  if v_asked then
    perform queue_notice(v_uid, ''seller'', ''We''''ve got your store'',', '  if p ? ''pin'' then perform store_pin_put(v_id, p->''pin''); end if;
  if v_asked then
    perform queue_notice(v_uid, ''seller'', ''We''''ve got your store'','],
    -- a business's listings say where it is on the map
    ['public.lot_seller_card(bigint)', '''branded'', b.branded, ''standard_text'', s.standard_text)', '''branded'', b.branded, ''standard_text'', s.standard_text, ''pin'', store_pin(s))']
  ] loop
    was := pg_get_functiondef(w[1]::regprocedure);
    n := (length(was) - length(replace(was, w[2], ''))) / length(w[2]);
    if n <> 1 then raise exception '% says "%" % times, not once', w[1], w[2], n; end if;
    execute replace(was, w[2], w[3]);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who can use what: our team's, and the API's alone
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['store_pin_limits()', 'store_pin_put(bigint, jsonb)', 'stores_pin_follows()', 'store_pin(stores)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  revoke all on function public.admin_store_pin_off(bigint, text) from public, anon;
  grant execute on function public.admin_store_pin_off(bigint, text) to authenticated, service_role;
end $$;
