-- Migration 91: bulk listings for parts sellers, the way Trade Me's My Products takes a seller's products (register
-- section 45; docs/ecosystem-plan.md, stage 2). A business's stock file (and its dealer software, through the partner
-- API) now lists car parts and car stereos too: each row a Buy Now only listing (migration 89) with how many there are,
-- its condition, pick-up and shipping (migration 90), matched by its stock number as a vehicle's is. Parts are free to
-- list (a success fee when each sells), so they need a store on show but no dealer package; anything else in a file
-- still comes with a package (migration 77). As Trade Me's listing tools keep a seller's stock levels, a file can change
-- how many are left on a listing that has sold some (never anything else about it: Trade Me's rule, migration 89), and a
-- quantity of 0 takes its listing down ("Out of stock"), so it can be listed again when the stock's back.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Who can load stock: a business whose store is on show (approved, active and paid for); a dealer package only for
--    what isn't parts (the API checks each row)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_store(p_seller uuid, p_version text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s stores%rowtype; p store_private%rowtype; f stock_feeds%rowtype; pr profiles%rowtype; v_cant text; v_package boolean;
begin
  select * into s from stores where owner_id = p_seller;
  if not found then return jsonb_build_object('cant', 'no_store'); end if;
  select * into p from store_private where store_id = s.id;
  select * into f from stock_feeds where store_id = s.id;
  select * into pr from profiles where id = p_seller;
  v_package := coalesce(p.plan, 'store') <> 'store' and store_live(s);
  v_cant := case
    when not store_live(s) then 'not_live'
    when coalesce(pr.suspended, false) then 'suspended'
    when pr.authenticated_at is null then 'not_authenticated'
    when (select coalesce(sum(amount), 0) from balance_entries where user_id = p_seller) < 0 then 'in_debt'
    when f.gst is null then 'gst'
    when f.acks is null or f.acks_version is distinct from p_version then 'acks' end;
  return jsonb_build_object('store', s.id, 'name', s.name, 'slug', s.slug, 'abn', s.abn, 'live', store_live(s), 'package', v_package,
    'tier', case when v_package then p.plan end, 'limit', case when v_package then p.listing_limit end, 'used', dealer_used(p_seller),
    'owner', coalesce(nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''), s.name),
    'cant', v_cant,
    'settings', jsonb_build_object('suburb', f.suburb, 'state', f.state, 'postcode', f.postcode, 'gst', f.gst, 'remove_missing', coalesce(f.remove_missing, true),
      'feed_url', f.feed_url, 'key_hint', f.key_hint, 'key_made_at', f.key_made_at, 'acks', to_jsonb(f.acks), 'acks_version', f.acks_version,
      'acks_at', f.acks_at, 'pulled_at', f.pulled_at, 'pull_problem', f.pull_problem, 'last_import', f.last_import));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A row listed: an asking price (covered by the package, or stock_full), or a car part or car stereo Buy Now only
--    (free to list: List an item's own Basic, recorded so it can go live)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_add(p_import bigint, p_seller uuid, p_ref text, p_row jsonb, p_photos text[]) returns jsonb
language plpgsql set search_path = public as $$
declare
  s stores%rowtype; f stock_feeds%rowtype; i stock_imports%rowtype; v_id bigint; v_cols text; v_name text; v_urls text[]; v_state text := 'photos';
  v_method text := p_row->>'method';
begin
  select * into s from stores where owner_id = p_seller;
  if not found then raise exception 'no_store'; end if;
  select * into f from stock_feeds where store_id = s.id;
  if f.acks is null or f.gst is null then raise exception 'stock_settings'; end if;
  select * into i from stock_imports where id = p_import;
  -- one open listing a stock number, and the package's last place never taken twice
  perform pg_advisory_xact_lock(hashtext('dealer:' || p_seller::text));
  if exists (select 1 from lots where seller_id = p_seller and lower(stock_ref) = lower(p_ref) and status in ('draft', 'scheduled', 'live')) then
    raise exception 'stock_listed';
  end if;
  select string_agg(format('%I', k), ', ' order by k) into v_cols from jsonb_object_keys(p_row) k where k = any (stock_row_columns());
  -- an asking price, or Buy Now only for what's parts (never an auction from a file)
  if v_cols is null or v_method is null or v_method not in ('classified', 'buynow')
     or (v_method = 'buynow' and not coalesce(p_row->>'category' = any (parts_categories()), false)) then
    raise exception 'stock_row';
  end if;
  execute format('insert into lots (%s, status, seller_id, stock_ref, disclosures, gst_status) select %s, %L, $2, $3, $4, $5 from jsonb_populate_record(null::lots, $1) returning id',
                 v_cols, v_cols, 'draft')
    into v_id using p_row, p_seller, p_ref, jsonb_build_object('business', 'yes'), case when f.gst then 'inc' else 'private' end;
  select coalesce(nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), ''), s.name) into v_name from profiles where id = p_seller;
  insert into seller_agreements (lot_id, seller_id, version, signed_name, fees, disclosures, gst_registered, abn, owner_type, acknowledgements, ip, user_agent)
  values (v_id, p_seller, 'stock-' || f.acks_version, coalesce(v_name, s.name), jsonb_build_object('listing_fee', 0),
          jsonb_build_object('business', 'yes', 'stock_file', p_import, 'accepted_at', f.acks_at), coalesce(f.gst, false), s.abn, 'company',
          f.acks, i.ip, i.user_agent);
  begin
    perform apply_listing_plan(v_id, p_seller, null);
  exception when raise_exception then
    -- a vehicle's package has no room left; a part is free, so anything due is a real fault
    if sqlerrm like 'fee_due:%' and v_method = 'classified' then raise exception 'stock_full'; end if;
    raise;
  end;
  v_urls := array(select u from unnest(coalesce(p_photos, '{}'::text[])) with ordinality t(u, o) order by o limit lot_media_max(v_id));
  insert into stock_photos (lot_id, import_id, url, sort) select v_id, p_import, u, o - 1 from unnest(v_urls) with ordinality t(u, o);
  update lots set stock_photo_urls = coalesce(p_photos, '{}'::text[]) where id = v_id;
  if cardinality(v_urls) = 0 then v_state := stock_publish(v_id, p_import); end if;
  return jsonb_build_object('id', v_id, 'state', v_state);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A stock level: how many are left on a Buy Now only listing that has sold some (the file's quantity is what the
--    business has now). Nothing else about it changes once one has sold; at least one is left (0 takes it down).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_quantity(p_import bigint, p_seller uuid, p_lot bigint, p_left int) returns jsonb
language plpgsql set search_path = public as $$
declare l lots%rowtype;
begin
  select * into l from lots where id = p_lot and seller_id = p_seller and stock_ref is not null for update;
  if not found or l.status not in ('draft', 'scheduled', 'live') then raise exception 'stock_gone'; end if;
  if l.method is distinct from 'buynow' then raise exception 'stock_row'; end if;
  if p_left is null or p_left < 1 or l.quantity_sold + p_left > 1000 then
    raise exception 'buy_now_quantity:say how many you''ve got, so it comes to 1,000 at most with the % sold', l.quantity_sold;
  end if;
  if l.quantity - l.quantity_sold = p_left then return jsonb_build_object('ok', true, 'changed', false); end if;
  update lots set quantity = l.quantity_sold + p_left, updated_at = now() where id = p_lot;
  return jsonb_build_object('ok', true, 'changed', true, 'quantity', l.quantity_sold + p_left);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Taken down: sold, no longer in the file (or by the software), or out of stock (a quantity of 0). A file can list
--    it again: stock_ended() never holds back what a file or the software took down.
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.stock_down(bigint, uuid, bigint, boolean);
create or replace function public.stock_down(p_import bigint, p_seller uuid, p_lot bigint, p_sold boolean, p_why text default null) returns jsonb
language plpgsql set search_path = public as $$
declare l lots%rowtype; v_gone text[] := '{}'; v_source text;
begin
  select * into l from lots where id = p_lot and seller_id = p_seller and stock_ref is not null for update;
  if not found or l.status not in ('draft', 'scheduled', 'live') then return jsonb_build_object('ok', false); end if;
  select source into v_source from stock_imports where id = p_import;
  update stock_photos set status = 'dropped', done_at = now(), lease_until = null where lot_id = p_lot and status = 'waiting';
  if l.status = 'live' then
    update offers set status = 'lapsed', decided_at = now() where lot_id = p_lot and status = 'pending';
    update lots set status = 'cancelled', withdrawn_at = now(), ends_at = least(ends_at, now()), stock_ended = now(), updated_at = now() where id = p_lot;
    insert into lot_private (lot_id, withdrawn_by, withdrawn_reason)
    values (p_lot, p_seller, case when p_sold then 'Sold' when p_why = 'stock' then 'Out of stock'
                                  when v_source = 'api' then 'Taken down by your software' else 'Not in the stock file' end)
    on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
  else
    with gone as (delete from lot_photos where lot_id = p_lot returning path) select coalesce(array_agg(path), '{}') into v_gone from gone;
    update lots set status = 'cancelled', stock_ended = now(), updated_at = now() where id = p_lot;
  end if;
  return jsonb_build_object('ok', true, 'gone', to_jsonb(v_gone));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The partner API's listing: a part's Buy Now price, how many are left and how many sold; taken down as out of stock
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.partner_stock_doc(l lots, p_owner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'stock_number', l.stock_ref, 'listing_id', l.id,
    'status', case
       when l.status = 'live' then 'live'
       when l.status in ('draft', 'scheduled') and exists (select 1 from stock_photos q where q.lot_id = l.id and q.status = 'waiting') then 'waiting'
       when l.status in ('draft', 'scheduled') then 'draft'
       when l.status = 'cancelled' and l.withdrawn_at is null then 'deleted'
       when l.status = 'sold' or (l.status = 'cancelled' and p.withdrawn_reason = 'Sold' and p.withdrawn_by is not distinct from l.seller_id) then 'sold'
       else 'ended' end,
    'ended_by', case when l.status = 'cancelled' and l.withdrawn_at is not null then
       case when p.withdrawn_by is null and p.withdrawn_reason like 'Dealer package: %' then 'package'
            when p.withdrawn_by is not distinct from l.seller_id then
              case when p.withdrawn_reason = 'Sold' then 'sold' when p.withdrawn_reason = 'Taken down by your software' then 'software'
                   when p.withdrawn_reason = 'Not in the stock file' then 'file' when p.withdrawn_reason = 'Out of stock' then 'stock' else 'business' end
            else 'staff' end end,
    'problem', case when l.status in ('draft', 'scheduled') then
       (select x->>'code' from stock_imports i cross join lateral jsonb_array_elements(i.problems) x
         where i.seller_id = p_owner and i.created_at > now() - interval '30 days' and x ? 'code' and x->>'lot' = l.id::text
         order by i.id desc limit 1) end,
    'title', l.title, 'subtitle', l.subtitle, 'category', l.category, 'kind', l.kind, 'make', l.make, 'model', l.model, 'variant', l.variant,
    'year', l.year, 'odometer', l.odometer,
    'how', case when l.method = 'buynow' then 'buy_now' else 'asking' end,
    'price', case when l.method = 'buynow' then l.buy_now_price else l.asking_price end,
    'quantity', case when l.method = 'buynow' then l.quantity - l.quantity_sold end,
    'sold_count', case when l.method = 'buynow' then l.quantity_sold end,
    'condition', l.condition,
    'near_offer', l.near_offer, 'was_price', l.was_price, 'sale_ends_at', l.sale_ends_at,
    'suburb', l.suburb, 'state', l.state, 'postcode', l.postcode, 'package', l.package, 'covered', l.dealer_tier is not null,
    'listed_at', l.published_at, 'ends_at', l.ends_at, 'updated_at', l.updated_at, 'path', '/lot/' || l.id,
    'photos', jsonb_build_object('count', lot_media_count(l.id),
       'waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'),
       'failed', (select coalesce(jsonb_agg(jsonb_build_object('url', q.url, 'why', q.why) order by q.id), '[]'::jsonb)
                    from (select * from stock_photos x where x.lot_id = l.id and x.status = 'failed' order by x.id desc limit 20) q)),
    'numbers', jsonb_build_object('views', coalesce(l.views, 0),
       'watchers', (select count(*) from watchlist w where w.lot_id = l.id),
       'emails', (select count(*) from lot_enquiries e where e.lot_id = l.id),
       'calls', (select count(*) from lot_calls c where c.lot_id = l.id),
       'questions', (select count(*) from lot_questions q where q.lot_id = l.id and q.status <> 'hidden')))
    from (select 1) one left join lot_private p on p.lot_id = l.id
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The latest files count the rows left out, never a note (a listing that has sold some, its stock level changed)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stock_imports_recent(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'source', i.source, 'file', i.file_name, 'status', i.status, 'created_at', i.created_at,
      'finished_at', i.finished_at, 'checked', i.checked, 'result', i.result,
      'problems', (select count(*) from jsonb_array_elements(i.problems) x where not coalesce((x->>'note')::boolean, false))) order by i.id desc), '[]'::jsonb)
    from (select * from stock_imports x where x.seller_id = p_seller and x.source <> 'api' order by x.id desc limit 10) i
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Server only, as every stock function is
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.stock_store(uuid, text) from public, anon, authenticated;
revoke all on function public.stock_add(bigint, uuid, text, jsonb, text[]) from public, anon, authenticated;
revoke all on function public.stock_quantity(bigint, uuid, bigint, int) from public, anon, authenticated;
revoke all on function public.stock_down(bigint, uuid, bigint, boolean, text) from public, anon, authenticated;
revoke all on function public.partner_stock_doc(lots, uuid) from public, anon, authenticated;
revoke all on function public.stock_imports_recent(uuid) from public, anon, authenticated;
grant execute on function public.stock_store(uuid, text) to service_role;
grant execute on function public.stock_add(bigint, uuid, text, jsonb, text[]) to service_role;
grant execute on function public.stock_quantity(bigint, uuid, bigint, int) to service_role;
grant execute on function public.stock_down(bigint, uuid, bigint, boolean, text) to service_role;
grant execute on function public.partner_stock_doc(lots, uuid) to service_role;
grant execute on function public.stock_imports_recent(uuid) to service_role;
