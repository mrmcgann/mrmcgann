-- =====================================================================================================================
-- Migration 139: a business's own online shop, connected the Trade Me way (register section 88; docs/ecosystem-plan.md,
-- stage 6). Rory (25 December 2026, "okay next please" after log-in codes by WhatsApp): Trade Me's Trade Runner, the
-- free app that connects a seller's own e-commerce store to Trade Me. Its products are read, the business chooses which
-- to sell (and may block the rest), changes their price, title and category for Tyrebiter without changing its shop, and
-- their stock stays in step both ways: a sale on Tyrebiter goes back to the shop as an order for it to send, and a
-- product that sells out in the shop comes off Tyrebiter. Shopify and WooCommerce, the two most used in Australia.
--
-- A shop's products become car parts and car stereos, Buy Now only with how many are left (migrations 89 and 91), each a
-- listing made, changed and taken down through the stock files' own machinery (migration 77) as a "shop" import, so every
-- listing check, word rule and photo fetch is the one a file gets. Its stock number is SHOP-<item>, and lots.shop_item
-- says which product it is: stock files, feeds and dealer software never touch a shop's listings (stock_current()).
-- Tokens and keys are sealed by the API (AES-GCM, Shops:TokenKey) before they're kept here.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Its limits (src/lib/shopWords.ts SHOP_LIMITS; unit shops)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.shop_limits() returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('items', 5000, 'title', 80, 'body', 6000, 'photos', 20, 'adjust_min', -50, 'adjust_max', 100,
    'map', 200, 'sync_minutes', 60, 'stale_hours', 24, 'state_minutes', 15, 'order_tries', 8, 'keep_days', 30, 'orders_days', 365,
    'checks_an_hour', 6, 'page', 50)
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The connection, the shop's products and the orders sent to it. All server only: the business reaches them through
--    the functions below, as its own team (dealer_need()).
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.shop_links (
  id bigint generated always as identity primary key,
  store_id bigint not null references public.stores(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('shopify', 'woocommerce')),
  -- Shopify: name.myshopify.com; WooCommerce: the shop's address (https, its site's root or folder)
  shop text not null check (char_length(shop) between 8 and 200),
  shop_name text check (char_length(shop_name) <= 200),
  currency text check (currency ~ '^[A-Z]{3}$'),
  -- connecting (the business is approving it in its shop), checking (WooCommerce's keys came: we're checking them), on, off
  status text not null default 'connecting' check (status in ('connecting', 'checking', 'on', 'off')),
  state_hash text check (state_hash ~ '^[0-9a-f]{64}$'),
  state_until timestamptz,
  -- sealed by the API: Shopify's access and refresh tokens; WooCommerce's consumer key and secret, and its webhooks' secret
  token bytea,
  refresh bytea,
  token_until timestamptz,
  hook_secret bytea,
  hooks jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  -- the seller terms' version they agreed to (section 11, "Your online shop") when they connected it
  terms text not null check (char_length(terms) between 1 and 40),
  agreed_at timestamptz not null default now(),
  made_by uuid references public.profiles(id) on delete set null,
  made_at timestamptz not null default now(),
  on_at timestamptz,
  -- a sync wanted from then (connected, settings changed, "Check my shop now", a webhook), and whether it reads everything
  due_at timestamptz,
  full_due boolean not null default true,
  -- a full read under way: where it got to and when it began; the last that finished
  cursor text check (char_length(cursor) <= 2000),
  read_from timestamptz,
  read_at timestamptz,
  synced_at timestamptz,
  problem text check (char_length(problem) <= 600),
  failing_since timestamptz,
  -- how the last sync went: what held the shop's listings back (held), what stopped the business listing (cant), a read
  -- that saw far fewer products than before (fewer), and what it added, changed and took down
  sync jsonb,
  lease_until timestamptz,
  off_at timestamptz,
  off_why text check (off_why in ('owner', 'uninstalled', 'failed', 'account')),
  off_note text check (char_length(off_note) <= 600),
  off_by uuid references public.profiles(id) on delete set null,
  constraint shop_links_off check ((status = 'off') = (off_at is not null))
);
create unique index if not exists shop_links_one on public.shop_links (store_id) where status <> 'off';
create index if not exists shop_links_due on public.shop_links (due_at) where status in ('checking', 'on');
create index if not exists shop_links_shop on public.shop_links (platform, lower(shop));
alter table public.shop_links enable row level security;

create table if not exists public.shop_items (
  id bigint generated always as identity primary key,
  link_id bigint not null references public.shop_links(id) on delete cascade,
  -- the shop's own ids: its product, its variant ('' for one without options) and (Shopify) the variant's inventory item
  product text not null check (product ~ '^[0-9A-Za-z_-]{1,40}$'),
  variant text not null default '' check (variant ~ '^[0-9A-Za-z_-]{0,40}$'),
  inventory text check (inventory ~ '^[0-9A-Za-z_-]{1,40}$'),
  sku text check (char_length(sku) <= 100),
  title text not null check (char_length(title) between 1 and 300),
  options text check (char_length(options) <= 200),
  body text check (char_length(body) <= 20000),
  price numeric(12, 2) check (price >= 0),
  -- whether the shop counts its stock (one that doesn't can't be kept in step, so it isn't listed), and how many it has
  tracked boolean not null default true,
  stock int,
  photos text[] not null default '{}' check (cardinality(photos) <= 20),
  url text check (char_length(url) <= 600),
  type text check (char_length(type) <= 120),
  -- still for sale in the shop
  active boolean not null default true,
  -- on Tyrebiter (the business's choice; a new product follows its "List new products" setting), and since when (a
  -- listing taken down by hand on Tyrebiter after then takes it off; one taken down before then doesn't)
  listed boolean not null default false,
  listed_at timestamptz,
  -- the business's own words and choices for Tyrebiter, Trade Runner's way (null: what the shop and its settings say)
  my_title text check (char_length(my_title) between 5 and 80),
  my_body text check (char_length(my_body) between 20 and 6000),
  my_price int check (my_price between 1 and 5000000),
  my_category text check (my_category in ('car-parts', 'car-stereos')),
  my_kind text check (my_kind ~ '^[a-z0-9-]{2,30}$'),
  problem text check (char_length(problem) <= 600),
  check_due boolean not null default false,
  seen_at timestamptz,
  made_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  constraint shop_items_kind check ((my_category is null) = (my_kind is null)),
  unique (link_id, product, variant)
);
create index if not exists shop_items_inventory on public.shop_items (link_id, inventory) where inventory is not null;
create index if not exists shop_items_check on public.shop_items (link_id) where check_due;
alter table public.shop_items enable row level security;

-- the listing a shop's product is (set as stock_add() makes it, from its stock number SHOP-<item>)
alter table public.lots add column if not exists shop_item bigint references public.shop_items(id) on delete set null;
create index if not exists lots_shop_item on public.lots (shop_item) where shop_item is not null;

create table if not exists public.shop_orders (
  id bigint generated always as identity primary key,
  link_id bigint not null references public.shop_links(id) on delete cascade,
  item_id bigint references public.shop_items(id) on delete set null,
  invoice_id uuid not null unique references public.invoices(id) on delete cascade,
  quantity int not null check (quantity between 1 and 1000),
  -- waiting to go to the shop, sent, couldn't be sent, to be cancelled there, cancelled there, or not sent (the sale was
  -- cancelled before it went, or the shop was disconnected)
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'failed', 'cancel', 'cancelled', 'skipped')),
  shop_order text check (char_length(shop_order) <= 100),
  shop_number text check (char_length(shop_number) <= 100),
  tries int not null default 0,
  next_at timestamptz not null default now(),
  problem text check (char_length(problem) <= 600),
  made_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz,
  told_at timestamptz
);
create index if not exists shop_orders_due on public.shop_orders (link_id, next_at) where status in ('waiting', 'cancel');
alter table public.shop_orders enable row level security;

-- a shop's stock imports run beside a file's (their listings are their own), one at a time for a business
alter table public.stock_imports drop constraint if exists stock_imports_source_check;
alter table public.stock_imports add constraint stock_imports_source_check check (source in ('upload', 'push', 'pull', 'api', 'shop'));
drop index if exists public.stock_imports_running;
create unique index if not exists stock_imports_running on public.stock_imports (store_id) where status = 'running' and source not in ('api', 'shop');
create unique index if not exists stock_imports_shop_running on public.stock_imports (store_id) where status = 'running' and source = 'shop';

-- the team's activity: connecting a shop, disconnecting it, and its settings
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer', 'listing_text', 'spin', 'spin_again', 'spin_remove', 'services', 'top_picks',
  'location_ask', 'location_cancel', 'location_answer', 'location_leave', 'make_ask', 'make_cancel', 'make_remove', 'make_decision',
  'inside', 'inside_again', 'inside_remove', 'chat_settings', 'chat_block', 'chat_unblock', 'shop_connect', 'shop_disconnect', 'shop_settings'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The pieces: a product's stock number, its title and price on Tyrebiter (shopPrice() in src/lib/shopWords.ts, to the
--    cent in whole numbers so both say the same), a business's settings as they're kept, and a connection as its page
--    shows it (never a token)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.shop_ref(p_item bigint) returns text
language sql immutable set search_path = public as $$ select 'SHOP-' || p_item $$;

-- the shop's title with its options ("Brake pads – Front / Ceramic"), cut at a word to 80 characters
create or replace function public.shop_title(p_title text, p_options text) returns text
language sql immutable set search_path = public as $$
  with t as (select btrim(regexp_replace(coalesce(p_title, '')
      || case when coalesce(btrim(p_options), '') <> '' then ' – ' || btrim(p_options) else '' end, '\s+', ' ', 'g')) s)
  select case when char_length(s) <= 80 then s
              else coalesce(nullif(btrim(substring(s from '^(.{1,80})(?=\s)')), ''), left(s, 80)) end from t
$$;

-- the shop's price on Tyrebiter in whole dollars: adjusted by a percentage, then rounded to the nearest dollar, up or down
create or replace function public.shop_price(p_price numeric, p_round text, p_adjust int) returns int
language sql immutable set search_path = public as $$
  select case when p_price is null or p_price <= 0 then null
    else greatest(1, least(5000000, (case coalesce(p_round, 'nearest')
      when 'up' then ceil(v / 10000) when 'down' then floor(v / 10000) else floor((v + 5000) / 10000) end)::int)) end
  from (select round(coalesce(p_price, 0) * 100) * (100 + coalesce(p_adjust, 0)) v) x
$$;

-- a business's settings, checked and kept as they are: its category and kind (the API checks the kind is one of the
-- category's), new or used, its shipping template (one of its own), whether new products list themselves, its prices'
-- rule, and a category for each of its shop's product types
create or replace function public.shop_settings_clean(p jsonb, p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_cat text := p->>'category'; v_kind text := p->>'kind'; v_cond text := coalesce(p->>'condition', 'new');
  v_template bigint; v_round text := coalesce(p->>'round', 'nearest'); v_adjust int; v_map jsonb := '{}'::jsonb; k text; v jsonb;
begin
  if v_cat is null or v_cat not in ('car-parts', 'car-stereos') then raise exception 'online_shop:choose a category: car parts or car stereos'; end if;
  if v_kind is null or v_kind !~ '^[a-z0-9-]{2,30}$' then raise exception 'online_shop:choose what kind of part they are'; end if;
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
      if char_length(k) not between 1 and 120 or jsonb_typeof(v) <> 'object' or v->>'category' not in ('car-parts', 'car-stereos')
         or coalesce(v->>'kind', '') !~ '^[a-z0-9-]{2,30}$' then
        raise exception 'online_shop:check the categories for your shop''s product types';
      end if;
      v_map := v_map || jsonb_build_object(k, jsonb_build_object('category', v->>'category', 'kind', v->>'kind'));
    end loop;
  end if;
  return jsonb_build_object('category', v_cat, 'kind', v_kind, 'condition', v_cond, 'template', v_template,
    'auto', coalesce((p->>'auto')::boolean, false), 'round', v_round, 'adjust', coalesce(v_adjust, 0), 'map', v_map);
end $$;

-- a connection as its business sees it: never a token, a key or a secret
create or replace function public.shop_link_doc(k shop_links) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', k.id, 'platform', k.platform, 'shop', k.shop, 'name', k.shop_name, 'currency', k.currency,
    'status', k.status, 'settings', k.settings, 'made_at', k.made_at, 'on_at', k.on_at, 'synced_at', k.synced_at, 'read_at', k.read_at,
    'reading', k.cursor is not null or (k.full_due and k.status = 'on'), 'problem', k.problem, 'failing_since', k.failing_since,
    'sync', k.sync, 'off_at', k.off_at, 'off_why', k.off_why, 'off_note', k.off_note,
    'made_by', (select dealer_person(k.made_by) - 'email'))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The listing a shop's product is: a new listing with its stock number takes the product, when it's the seller's own
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lots_shop_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.stock_ref ~ '^SHOP-[0-9]{1,18}$' then
    select i.id into new.shop_item from shop_items i join shop_links k on k.id = i.link_id
     where i.id = substr(new.stock_ref, 6)::bigint and k.owner_id = new.seller_id;
  else
    new.shop_item := null;
  end if;
  return new;
end $$;
-- after lot_stock_ref_relist (by name), so a relisted copy that lost its stock number loses its product too
drop trigger if exists lot_stock_ref_shop on public.lots;
create trigger lot_stock_ref_shop before insert on public.lots for each row execute function public.lots_shop_item();

-- a stock file's listings are its own: never a shop's (migration 77's, otherwise as it was)
create or replace function public.stock_current(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'))
           order by l.id), '[]'::jsonb)
    from lots l where l.seller_id = p_seller and l.stock_ref is not null and l.shop_item is null and l.status in ('draft', 'scheduled', 'live')
$$;

-- a connected shop's listings, in the same shape
create or replace function public.shop_current(p_link bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object('waiting', (select count(*) from stock_photos q where q.lot_id = l.id and q.status = 'waiting'))
           order by l.id), '[]'::jsonb)
    from lots l join shop_items i on i.id = l.shop_item
   where i.link_id = p_link and l.status in ('draft', 'scheduled', 'live')
$$;

-- migration 81's, with a shop's import beside a file's: one of each at a time for a business, and never the other's
create or replace function public.stock_import_start(p_store bigint, p_seller uuid, p_by uuid, p_source text, p_name text, p_remove boolean,
  p_actions jsonb, p_checked jsonb, p_problems jsonb, p_ip text, p_agent text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_source = 'api' and exists (select 1 from stock_imports where store_id = p_store and status = 'running' and source not in ('api', 'shop')) then
    raise exception 'stock_running';
  end if;
  begin
    insert into stock_imports (store_id, seller_id, by_member, source, file_name, remove_missing, actions, total, checked, problems, ip, user_agent)
    values (p_store, p_seller, p_by, p_source, left(p_name, 200), coalesce(p_remove, false), coalesce(p_actions, '[]'::jsonb),
            jsonb_array_length(coalesce(p_actions, '[]'::jsonb)), coalesce(p_checked, '{}'::jsonb), coalesce(p_problems, '[]'::jsonb),
            left(p_ip, 100), left(p_agent, 300))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'stock_running';
  end;
  insert into stock_feeds (store_id) values (p_store) on conflict (store_id) do nothing;
  if p_source not in ('api', 'shop') then update stock_feeds set last_import = v_id where store_id = p_store; end if;
  return v_id;
end $$;

-- migration 91's: the latest files are files, never the software's calls or the shop's syncs
create or replace function public.stock_imports_recent(p_seller uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'source', i.source, 'file', i.file_name, 'status', i.status, 'created_at', i.created_at,
      'finished_at', i.finished_at, 'checked', i.checked, 'result', i.result,
      'problems', (select count(*) from jsonb_array_elements(i.problems) x where not coalesce((x->>'note')::boolean, false))) order by i.id desc), '[]'::jsonb)
    from (select * from stock_imports x where x.seller_id = p_seller and x.source not in ('api', 'shop') order by x.id desc limit 10) i
$$;

-- migration 91's, with the reason a shop's listing came down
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
                                  when v_source = 'api' then 'Taken down by your software'
                                  when v_source = 'shop' then 'Taken down from your online shop' else 'Not in the stock file' end)
    on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
  else
    with gone as (delete from lot_photos where lot_id = p_lot returning path) select coalesce(array_agg(path), '{}') into v_gone from gone;
    update lots set status = 'cancelled', stock_ended = now(), updated_at = now() where id = p_lot;
  end if;
  return jsonb_build_object('ok', true, 'gone', to_jsonb(v_gone));
end $$;

-- migration 81's, with a shop's syncs kept a week as the software's calls are
create or replace function public.stock_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int;
begin
  update stock_imports set actions = '[]'::jsonb where status <> 'running' and finished_at < now() - interval '7 days' and actions <> '[]'::jsonb;
  get diagnostics a = row_count;
  delete from stock_imports i where i.status <> 'running' and i.source not in ('api', 'shop') and i.created_at < now() - interval '180 days'
     and i.id not in (select x.id from stock_imports x where x.store_id = i.store_id and x.source not in ('api', 'shop') order by x.id desc limit 20);
  get diagnostics b = row_count;
  -- the API's calls and the shops' syncs: a week
  delete from stock_imports where source in ('api', 'shop') and status <> 'running' and created_at < now() - interval '7 days';
  get diagnostics d = row_count;
  delete from stock_photos where status <> 'waiting' and coalesce(done_at, created_at) < now() - interval '30 days';
  get diagnostics c = row_count;
  -- tokens run out after an hour
  delete from partner_tokens where expires_at < now() - interval '1 day';
  return jsonb_build_object('emptied', a, 'files', b + d, 'photos', c);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The business: its connection, its products, its settings and choices (the stock right: its owner, managers and its
--    stock person); connecting and disconnecting are the owner's and managers' (the settings right)
-- ---------------------------------------------------------------------------------------------------------------------
-- what a product is on Tyrebiter now: on (live), waiting (its photos are coming), draft (left a draft: why), coming (listed:
-- the next sync lists it), out (none left), untracked (its shop doesn't count it), gone (not for sale in its shop any more),
-- problem (why it can't be listed), off (not listed)
create or replace function public.shop_item_state(i shop_items, l lots) returns text
language sql stable set search_path = public as $$
  select case
    when l.id is not null and l.status = 'live' then 'on'
    when l.id is not null and exists (select 1 from stock_photos q where q.lot_id = l.id and q.status = 'waiting') then 'waiting'
    when l.id is not null then 'draft'
    when not i.listed then 'off'
    when not i.active then 'gone'
    when not i.tracked then 'untracked'
    when coalesce(i.stock, 0) <= 0 then 'out'
    when i.problem is not null then 'problem'
    else 'coming' end
$$;

create or replace function public.shop_counts(p_link bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('all', count(*), 'listed', count(*) filter (where s in ('on', 'waiting', 'draft', 'coming')),
    'on', count(*) filter (where s = 'on'), 'off', count(*) filter (where s = 'off'),
    'problems', count(*) filter (where s in ('problem', 'draft', 'untracked')), 'out', count(*) filter (where s in ('out', 'gone')))
  from (select shop_item_state(i, l) s from shop_items i
          left join lateral (select * from lots x where x.shop_item = i.id and x.status in ('draft', 'scheduled', 'live') order by x.id desc limit 1) l on true
         where i.link_id = p_link) t
$$;

create or replace function public.shop_order_doc(o shop_orders) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'status', o.status, 'quantity', o.quantity, 'number', o.shop_number, 'problem', o.problem,
    'made_at', o.made_at, 'sent_at', o.sent_at, 'cancelled_at', o.cancelled_at, 'ref', v.ref, 'title', l.title, 'lot', l.id)
  from invoices v join lots l on l.id = v.lot_id where v.id = o.invoice_id
$$;

create or replace function public.dealer_shop() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); v_owner uuid := (a->>'owner')::uuid; v_store bigint := (a->>'store')::bigint; k shop_links%rowtype;
begin
  select * into k from shop_links where store_id = v_store order by (status <> 'off') desc, id desc limit 1;
  return jsonb_build_object(
    'access', jsonb_build_object('role', a->>'role', 'rights', a->'rights'),
    'link', case when k.id is not null then shop_link_doc(k) end,
    'counts', case when k.id is not null then shop_counts(k.id) end,
    -- the shop's product types, with how many of each, for a category each
    'types', case when k.id is not null then (select coalesce(jsonb_agg(jsonb_build_object('type', t.type, 'count', t.n) order by lower(t.type)), '[]'::jsonb)
       from (select i.type, count(*) n from shop_items i where i.link_id = k.id and i.type is not null and i.active group by i.type order by count(*) desc limit 200) t) end,
    'orders', case when k.id is not null then (select coalesce(jsonb_agg(shop_order_doc(o) order by o.id desc), '[]'::jsonb)
       from (select * from shop_orders x where x.link_id = k.id order by x.id desc limit 20) o) end,
    'templates', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by lower(t.name)), '[]'::jsonb)
       from shipping_templates t where t.seller_id = v_owner),
    'limits', shop_limits());
end $$;

-- a page of the shop's products, 50 at a time: all, listed, off, problems, or out of stock; found by title or SKU
create or replace function public.dealer_shop_items(p_show text, p_q text, p_page int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); k shop_links%rowtype; v_q text := nullif(lower(btrim(coalesce(p_q, ''))), '');
  v_per int := (shop_limits()->>'page')::int; v_page int := greatest(coalesce(p_page, 1), 1); v_show text := coalesce(p_show, 'all');
begin
  if v_show not in ('all', 'listed', 'off', 'problems', 'out') then raise exception 'online_shop:choose which products to show'; end if;
  select * into k from shop_links where store_id = (a->>'store')::bigint order by (status <> 'off') desc, id desc limit 1;
  if not found then raise exception 'online_shop:connect your shop first'; end if;
  return (with x as (
      select i, l, shop_item_state(i, l) s from shop_items i
        left join lateral (select * from lots z where z.shop_item = i.id and z.status in ('draft', 'scheduled', 'live') order by z.id desc limit 1) l on true
       where i.link_id = k.id
         and (v_q is null or position(v_q in lower(i.title || ' ' || coalesce(i.options, '') || ' ' || coalesce(i.sku, '') || ' ' || coalesce(i.my_title, ''))) > 0)),
    y as (select * from x where v_show = 'all' or (v_show = 'listed' and s in ('on', 'waiting', 'draft', 'coming')) or (v_show = 'off' and s = 'off')
      or (v_show = 'problems' and s in ('problem', 'draft', 'untracked')) or (v_show = 'out' and s in ('out', 'gone')))
    select jsonb_build_object('total', (select count(*) from y), 'page', v_page, 'per', v_per, 'counts', shop_counts(k.id),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', (y.i).id, 'title', (y.i).title, 'options', (y.i).options, 'sku', (y.i).sku,
          'price', (y.i).price, 'stock', (y.i).stock, 'tracked', (y.i).tracked, 'active', (y.i).active, 'listed', (y.i).listed,
          'photo', (y.i).photos[1], 'url', (y.i).url, 'type', (y.i).type, 'body', left((y.i).body, 300),
          'my_title', (y.i).my_title, 'my_body', (y.i).my_body, 'my_price', (y.i).my_price, 'my_category', (y.i).my_category, 'my_kind', (y.i).my_kind,
          -- as it is (or will be) on Tyrebiter
          'title_here', coalesce((y.i).my_title, shop_title((y.i).title, (y.i).options)),
          'price_here', coalesce((y.i).my_price, shop_price((y.i).price, k.settings->>'round', coalesce((k.settings->>'adjust')::int, 0))),
          'category_here', coalesce((y.i).my_category, k.settings->'map'->(y.i).type->>'category', k.settings->>'category'),
          'kind_here', coalesce((y.i).my_kind, k.settings->'map'->(y.i).type->>'kind', k.settings->>'kind'),
          'state', y.s, 'problem', (y.i).problem, 'lot', (y.l).id, 'lot_status', (y.l).status, 'sold', (y.l).quantity_sold)
        order by lower((y.i).title), (y.i).options, (y.i).id)
        from (select * from y order by lower((y.i).title), (y.i).options, (y.i).id offset (v_page - 1) * v_per limit v_per) y), '[]'::jsonb)));
end $$;

-- the business's settings: saved, and a sync soon so its listings follow them
create or replace function public.dealer_shop_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); k shop_links%rowtype;
begin
  select * into k from shop_links where store_id = (a->>'store')::bigint and status <> 'off' for update;
  if not found then raise exception 'online_shop:connect your shop first'; end if;
  update shop_links set settings = shop_settings_clean(p, k.owner_id), due_at = now() where id = k.id returning * into k;
  perform store_activity_add(k.store_id, auth.uid(), 'shop_settings', '{}'::jsonb);
  return shop_link_doc(k);
end $$;

-- one product: on Tyrebiter or not, and the business's own title, description, price and category for it (null: the shop's)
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
    elsif p->>'category' not in ('car-parts', 'car-stereos') or coalesce(p->>'kind', '') !~ '^[a-z0-9-]{2,30}$' then
      raise exception 'online_shop:choose its category and what kind of part it is';
    else i.my_category := p->>'category'; i.my_kind := p->>'kind'; end if;
  end if;
  update shop_items set listed = i.listed, listed_at = i.listed_at, my_title = i.my_title, my_body = i.my_body, my_price = i.my_price, my_category = i.my_category,
         my_kind = i.my_kind, problem = null, changed_at = now() where id = i.id;
  update shop_links set due_at = now() where id = k.id;
  return jsonb_build_object('ok', true, 'id', i.id);
end $$;

-- many products on Tyrebiter, or off it, at once (up to a page's worth)
create or replace function public.dealer_shop_items_list(p_ids bigint[], p_listed boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); k shop_links%rowtype; n int;
begin
  if cardinality(coalesce(p_ids, '{}')) not between 1 and 500 or p_listed is null then raise exception 'online_shop:choose the products'; end if;
  select * into k from shop_links where store_id = (a->>'store')::bigint and status <> 'off';
  if not found then raise exception 'online_shop:connect your shop first'; end if;
  update shop_items set listed = p_listed, listed_at = case when p_listed then now() else listed_at end, problem = null, changed_at = now()
   where link_id = k.id and id = any (p_ids) and listed is distinct from p_listed;
  get diagnostics n = row_count;
  update shop_links set due_at = now() where id = k.id;
  return jsonb_build_object('ok', true, 'changed', n);
end $$;

-- "Check my shop now": every product read again soon
create or replace function public.dealer_shop_check() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('stock'); k shop_links%rowtype;
begin
  select * into k from shop_links where store_id = (a->>'store')::bigint and status in ('checking', 'on');
  if not found then raise exception 'online_shop:connect your shop first'; end if;
  update shop_links set due_at = now(), full_due = true where id = k.id returning * into k;
  return shop_link_doc(k);
end $$;

-- connecting: a connection waiting for the business to approve it in its shop (the API makes the one-time token and keeps
-- only its hash); one at a time, and never while one is connected
create or replace function public.dealer_shop_connect(p_platform text, p_shop text, p_state_hash text, p_terms text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); v_store bigint := (a->>'store')::bigint; k shop_links%rowtype;
begin
  if p_platform not in ('shopify', 'woocommerce') then raise exception 'online_shop:choose Shopify or WooCommerce'; end if;
  if p_shop is null or char_length(p_shop) not between 8 and 200 then raise exception 'online_shop:check your shop''s address'; end if;
  if p_state_hash !~ '^[0-9a-f]{64}$' or coalesce(p_terms, '') = '' then raise exception 'online_shop:that didn''t come through. Try again'; end if;
  if exists (select 1 from shop_links where store_id = v_store and status in ('checking', 'on')) then
    raise exception 'online_shop:your shop is connected already: disconnect it first to connect another';
  end if;
  delete from shop_links where store_id = v_store and status = 'connecting';
  insert into shop_links (store_id, owner_id, platform, shop, status, state_hash, state_until, terms, made_by, settings)
  values (v_store, (a->>'owner')::uuid, p_platform, p_shop, 'connecting', p_state_hash, now() + make_interval(mins => (shop_limits()->>'state_minutes')::int),
          p_terms, auth.uid(), '{}'::jsonb)
  returning * into k;
  return shop_link_doc(k);
end $$;

-- disconnecting: off, its tokens and keys forgotten; its listings come down on the clock (shop_work()), and orders not
-- yet sent aren't
create or replace function public.dealer_shop_disconnect() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('settings'); k shop_links%rowtype; v_hooks jsonb;
begin
  select * into k from shop_links where store_id = (a->>'store')::bigint and status <> 'off' for update;
  if not found then raise exception 'online_shop:your shop isn''t connected'; end if;
  v_hooks := k.hooks;
  perform shop_link_off(k.id, 'owner', null, auth.uid());
  perform store_activity_add(k.store_id, auth.uid(), 'shop_disconnect', jsonb_build_object('shop', coalesce(k.shop_name, k.shop)));
  select * into k from shop_links where id = k.id;
  -- what the API tidies in the shop (WooCommerce's webhooks), while it still has the keys to (it reads them first)
  return shop_link_doc(k) || jsonb_build_object('hooks', v_hooks);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The server: a connection approved in the shop, its tokens kept and refreshed, its products read, its listings
--    worked out, its orders sent. Every one of these is the API's alone.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.shop_link_by_state(p_hash text) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(k) - 'token' - 'refresh' - 'hook_secret' from shop_links k
   where k.state_hash = p_hash and k.status = 'connecting' and k.state_until > now()
$$;

-- the shop said yes: its tokens (or keys) kept, sealed; Shopify's checked already ("on"), WooCommerce's to check ("checking")
create or replace function public.shop_link_keys(p_link bigint, p_status text, p_token bytea, p_refresh bytea, p_until timestamptz,
  p_name text, p_currency text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype;
begin
  if p_status not in ('checking', 'on') then raise exception 'online_shop:that didn''t come through. Try again'; end if;
  update shop_links set status = p_status, token = p_token, refresh = p_refresh, token_until = p_until, state_hash = null, state_until = null,
         shop_name = coalesce(left(nullif(btrim(p_name), ''), 200), shop_name), currency = coalesce(p_currency, currency),
         on_at = case when p_status = 'on' then now() end, due_at = now(), full_due = true, problem = null, failing_since = null
   where id = p_link and status = 'connecting'
  returning * into k;
  if not found then raise exception 'online_shop:that connection has run out. Start again from Tyrebiter'; end if;
  if p_status = 'on' then
    perform store_activity_add(k.store_id, k.made_by, 'shop_connect', jsonb_build_object('shop', coalesce(k.shop_name, k.shop), 'platform', k.platform));
  end if;
  return shop_link_doc(k);
end $$;

-- WooCommerce's keys checked: on, with its name, currency and webhooks (their secret sealed)
create or replace function public.shop_link_checked(p_link bigint, p_name text, p_currency text, p_hook_secret bytea, p_hooks jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype;
begin
  update shop_links set status = 'on', on_at = now(), shop_name = coalesce(left(nullif(btrim(p_name), ''), 200), shop_name),
         currency = coalesce(p_currency, currency), hook_secret = p_hook_secret, hooks = coalesce(p_hooks, '[]'::jsonb), due_at = now(), full_due = true
   where id = p_link and status = 'checking'
  returning * into k;
  if not found then return null; end if;
  perform store_activity_add(k.store_id, k.made_by, 'shop_connect', jsonb_build_object('shop', coalesce(k.shop_name, k.shop), 'platform', k.platform));
  return shop_link_doc(k);
end $$;

-- Shopify's tokens after a refresh (each refresh gives a new pair; the old one stops working)
create or replace function public.shop_link_tokens(p_link bigint, p_token bytea, p_refresh bytea, p_until timestamptz) returns void
language sql security definer set search_path = public as $$
  update shop_links set token = p_token, refresh = coalesce(p_refresh, refresh), token_until = p_until where id = p_link and status <> 'off'
$$;

-- Shopify's webhooks, as they were made
create or replace function public.shop_link_hooks(p_link bigint, p_hooks jsonb) returns void
language sql security definer set search_path = public as $$
  update shop_links set hooks = coalesce(p_hooks, '[]'::jsonb) where id = p_link
$$;

-- off: why, and whoever; tokens, keys and webhooks' secret forgotten; orders not sent never will be; the business told
-- when it wasn't their own doing
create or replace function public.shop_link_off(p_link bigint, p_why text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype;
begin
  update shop_links set status = 'off', off_at = now(), off_why = p_why, off_note = left(p_note, 600), off_by = p_by,
         token = null, refresh = null, token_until = null, hook_secret = null, state_hash = null, state_until = null, lease_until = null,
         cursor = null, read_from = null, due_at = now()
   where id = p_link and status <> 'off'
  returning * into k;
  if not found then return; end if;
  update shop_orders set status = 'skipped', problem = 'Your shop was disconnected before it went' where link_id = p_link and status in ('waiting', 'cancel');
  if p_why in ('uninstalled', 'failed') and k.on_at is not null then
    perform queue_notice(k.owner_id, 'seller', 'Your online shop isn''t connected any more',
      case p_why when 'uninstalled' then 'Tyrebiter was removed from your shop, so its listings on Tyrebiter are coming down. Connect it again from your dealer dashboard to list them again.'
        else 'We couldn''t reach your shop with the access it gave us (' || coalesce(p_note, 'it was refused') || '), so its listings on Tyrebiter are coming down. Connect it again from your dealer dashboard.' end,
      '/dealer/shop', 'shop-off:' || p_link);
  end if;
end $$;

-- the clock: connections that want a sync (or have orders to send, or listings to take down), each leased for 3 minutes,
-- with its tokens as they're kept (sealed)
create or replace function public.shop_link_lease(k shop_links) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(k) - 'token' - 'refresh' - 'hook_secret' - 'state_hash'
    || jsonb_build_object('token', encode(k.token, 'base64'), 'refresh', encode(k.refresh, 'base64'), 'hook_secret', encode(k.hook_secret, 'base64'))
$$;

create or replace function public.shop_links_claim(p_limit int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  with due as (
    select k.id from shop_links k
     where (k.lease_until is null or k.lease_until < now())
       and ((k.status in ('checking', 'on') and (k.due_at <= now() or k.synced_at is null
              or k.synced_at < now() - make_interval(mins => (shop_limits()->>'sync_minutes')::int)
              or exists (select 1 from shop_orders o where o.link_id = k.id and o.status in ('waiting', 'cancel') and o.next_at <= now())))
         -- one that's off with listings still up
         or (k.status = 'off' and exists (select 1 from lots l join shop_items i on i.id = l.shop_item where i.link_id = k.id and l.status in ('draft', 'scheduled', 'live'))))
     order by coalesce(k.due_at, k.synced_at, k.made_at)
     limit greatest(coalesce(p_limit, 3), 1)
     for update skip locked),
  up as (update shop_links k set lease_until = now() + interval '3 minutes' from due where k.id = due.id returning k.*)
  select coalesce(jsonb_agg(shop_link_lease(up::shop_links) order by up.id), '[]'::jsonb) into v from up;
  return v;
end $$;

-- one connection straight away (just connected), unless the clock has it
create or replace function public.shop_link_claim_one(p_link bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype;
begin
  update shop_links set lease_until = now() + interval '3 minutes'
   where id = p_link and status in ('checking', 'on') and (lease_until is null or lease_until < now())
  returning * into k;
  return case when found then shop_link_lease(k) end;
end $$;

-- a connection's lease let go, with how the sync went: done (a read still under way carries on next minute), failed
-- (tried again in 10 minutes), or neither (the shop asked us to slow down, or there was no time: next minute)
create or replace function public.shop_link_release(p_link bigint, p_ok boolean, p_problem text, p_sync jsonb) returns void
language sql security definer set search_path = public as $$
  update shop_links set lease_until = null,
    synced_at = case when p_ok then now() else synced_at end,
    due_at = case when p_ok is null then now() + interval '1 minute'
                  when not p_ok then now() + interval '10 minutes'
                  when status in ('checking', 'on') and (cursor is not null or full_due) then now()
                  when due_at <= now() then null else due_at end,
    problem = case when p_ok is null then problem when p_ok then null else left(p_problem, 600) end,
    failing_since = case when p_ok is null then failing_since when p_ok then null else coalesce(failing_since, now()) end,
    sync = coalesce(p_sync, sync)
  where id = p_link
$$;

-- WooCommerce's webhooks' secret (sealed), to check one that comes
create or replace function public.shop_link_secret(p_link bigint) returns text
language sql stable security definer set search_path = public as $$
  select encode(hook_secret, 'base64') from shop_links where id = p_link and platform = 'woocommerce' and status in ('checking', 'on')
$$;

-- a full read: where it got to (a cursor, or a page), carried on next time
create or replace function public.shop_read_step(p_link bigint, p_cursor text, p_started timestamptz) returns void
language sql security definer set search_path = public as $$
  update shop_links set cursor = left(p_cursor, 2000), read_from = coalesce(read_from, p_started) where id = p_link
$$;

-- the shop's products as they came: kept, each new one listed when its business says new products list themselves (a
-- product's own words and choices for Tyrebiter stay as they were)
create or replace function public.shop_items_save(p_link bigint, p_items jsonb, p_whole text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype; x jsonb; v_new int := 0; v_changed int := 0; v_id bigint; v_was shop_items%rowtype; v_max int := (shop_limits()->>'items')::int;
  v_count int; v_skipped int := 0;
begin
  select * into k from shop_links where id = p_link;
  if not found or k.status = 'off' then return jsonb_build_object('ok', false); end if;
  select count(*) into v_count from shop_items where link_id = p_link;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select * into v_was from shop_items where link_id = p_link and product = x->>'product' and variant = coalesce(x->>'variant', '');
    if v_was.id is null and v_count >= v_max then v_skipped := v_skipped + 1; continue; end if;
    insert into shop_items (link_id, product, variant, inventory, sku, title, options, body, price, tracked, stock, photos, url, type, active, listed, listed_at, seen_at, check_due)
    values (p_link, x->>'product', coalesce(x->>'variant', ''), nullif(x->>'inventory', ''), left(nullif(btrim(x->>'sku'), ''), 100),
            left(coalesce(nullif(btrim(x->>'title'), ''), 'Product ' || (x->>'product')), 300), left(nullif(btrim(x->>'options'), ''), 200),
            left(x->>'body', 20000), (x->>'price')::numeric, coalesce((x->>'tracked')::boolean, false), (x->>'stock')::int,
            coalesce((select array_agg(left(e, 2000)) from (select jsonb_array_elements_text(coalesce(x->'photos', '[]'::jsonb)) e limit 20) p), '{}'),
            left(nullif(x->>'url', ''), 600), left(nullif(btrim(x->>'type'), ''), 120), coalesce((x->>'active')::boolean, true),
            coalesce((k.settings->>'auto')::boolean, false), case when coalesce((k.settings->>'auto')::boolean, false) then now() end, now(), false)
    on conflict (link_id, product, variant) do update set inventory = excluded.inventory, sku = excluded.sku, title = excluded.title,
       options = excluded.options, body = excluded.body, price = excluded.price, tracked = excluded.tracked, stock = excluded.stock,
       photos = excluded.photos, url = excluded.url, type = excluded.type, active = excluded.active, seen_at = now(), check_due = false,
       changed_at = case when (shop_items.title, shop_items.options, shop_items.body, shop_items.price, shop_items.tracked, shop_items.stock,
                                shop_items.photos, shop_items.type, shop_items.active)
                           is distinct from (excluded.title, excluded.options, excluded.body, excluded.price, excluded.tracked, excluded.stock,
                                excluded.photos, excluded.type, excluded.active) then now() else shop_items.changed_at end
    returning id into v_id;
    if v_was.id is null then v_new := v_new + 1; v_count := v_count + 1; else v_changed := v_changed + 1; end if;
  end loop;
  -- products read again whole (a webhook asked): their options it didn't see are no longer for sale
  if p_whole is not null then
    update shop_items i set active = false, check_due = false, changed_at = now()
     where i.link_id = p_link and i.product = any (p_whole) and i.active
       and not exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e(v)
                        where e.v->>'product' = i.product and coalesce(e.v->>'variant', '') = i.variant);
    update shop_items set check_due = false where link_id = p_link and product = any (p_whole);
  end if;
  return jsonb_build_object('ok', true, 'new', v_new, 'seen', v_changed, 'skipped', v_skipped);
end $$;

-- a full read finished: products it didn't see are no longer for sale in the shop, unless it saw far fewer than were
-- for sale (fewer than half of more than 10): then nothing's marked, and the business is told on its page
create or replace function public.shop_read_done(p_link bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype; v_seen int; v_was int; v_gone int := 0;
begin
  select * into k from shop_links where id = p_link for update;
  if not found or k.read_from is null then
    update shop_links set cursor = null, read_from = null, full_due = false, read_at = now() where id = p_link;
    return jsonb_build_object('ok', true, 'gone', 0);
  end if;
  select count(*) filter (where seen_at >= k.read_from), count(*) filter (where active) into v_seen, v_was from shop_items where link_id = p_link;
  if v_was > 10 and v_seen * 2 < v_was then
    update shop_links set cursor = null, read_from = null, full_due = false, read_at = now() where id = p_link;
    return jsonb_build_object('ok', false, 'seen', v_seen, 'was', v_was);
  end if;
  update shop_items set active = false, changed_at = now() where link_id = p_link and active and (seen_at is null or seen_at < k.read_from);
  get diagnostics v_gone = row_count;
  update shop_links set cursor = null, read_from = null, full_due = false, read_at = now() where id = p_link;
  return jsonb_build_object('ok', true, 'gone', v_gone, 'seen', v_seen);
end $$;

-- products a webhook asked about that the shop no longer has (or no longer sells)
create or replace function public.shop_items_gone(p_link bigint, p_products text[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update shop_items set active = false, check_due = false, changed_at = now() where link_id = p_link and product = any (coalesce(p_products, '{}')) and active;
  get diagnostics n = row_count;
  update shop_items set check_due = false where link_id = p_link and product = any (coalesce(p_products, '{}'));
  return n;
end $$;

-- the products a webhook asked about (their shop's product ids), up to 50 at a time
create or replace function public.shop_items_to_check(p_link bigint) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct product), '{}') from (select product from shop_items where link_id = p_link and check_due limit 50) x
$$;

-- a webhook: what changed in a shop (its products by id, or a stock item's), checked again soon; the shop's own
-- "uninstalled" turns it off. Shopify's are found by the shop's address, WooCommerce's by its connection's number.
create or replace function public.shop_webhook(p_platform text, p_shop text, p_link bigint, p_topic text, p_products text[], p_inventory text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype; n int := 0; m int := 0;
begin
  select * into k from shop_links where platform = p_platform and status in ('checking', 'on')
     and ((p_link is not null and id = p_link) or (p_link is null and lower(shop) = lower(p_shop)))
   order by id desc limit 1;
  if not found then return jsonb_build_object('ok', false); end if;
  if p_topic = 'uninstalled' then
    perform shop_link_off(k.id, 'uninstalled', null, null);
    return jsonb_build_object('ok', true, 'off', true);
  end if;
  update shop_items set check_due = true where link_id = k.id and (product = any (coalesce(p_products, '{}')) or inventory = any (coalesce(p_inventory, '{}')));
  get diagnostics n = row_count;
  -- one it hasn't got yet: a new product, read with the rest soon
  if cardinality(coalesce(p_products, '{}')) > 0 and exists (select 1 from unnest(p_products) p
       where not exists (select 1 from shop_items i where i.link_id = k.id and i.product = p)) then
    m := 1;
    update shop_links set full_due = true where id = k.id;
  end if;
  update shop_links set due_at = least(coalesce(due_at, now() + interval '1 minute'), now() + interval '1 minute') where id = k.id;
  return jsonb_build_object('ok', true, 'link', k.id, 'marked', n, 'new', m);
end $$;

-- what a connection's listings should be, for the API to bring in as a "shop" import: each product that's listed as a
-- row (its title, description, price, how many are left, category and kind, condition, shipping template and photos),
-- and each listing that should come down. A product its business took down by hand on Tyrebiter (or our team did) is
-- no longer listed, and says so. Nothing is listed while the shop's stock hasn't been checked for a day, or without a
-- shipping template.
create or replace function public.shop_rows(p_link bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k shop_links%rowtype; v_rows jsonb := '[]'::jsonb; v_downs jsonb := '[]'::jsonb; r record; v_template text; v_stale boolean;
  v_left int; v_pending int; v_last lots%rowtype; v_by uuid; v_reason text; v_held text;
begin
  select * into k from shop_links where id = p_link;
  if not found then return null; end if;
  select t.name into v_template from shipping_templates t where t.id = (k.settings->>'template')::bigint and t.seller_id = k.owner_id;
  v_stale := k.status = 'on' and (k.read_at is null or k.read_at < now() - make_interval(hours => (shop_limits()->>'stale_hours')::int));
  v_held := case when k.status <> 'on' then 'off' when v_stale then 'stale' when k.settings->>'category' is null then 'settings'
                 when v_template is null then 'template' when coalesce(k.currency, 'AUD') <> 'AUD' then 'currency' end;
  for r in select i.*, l.id lot_id, l.status lot_status, l.title lot_title, l.quantity_sold from shop_items i
             left join lateral (select * from lots z where z.shop_item = i.id and z.status in ('draft', 'scheduled', 'live') order by z.id desc limit 1) l on true
            where i.link_id = p_link order by i.id loop
    -- one taken down by hand on Tyrebiter, or by our team, since it was listed: off, and why
    if r.lot_id is null and r.listed then
      select * into v_last from lots z where z.shop_item = r.id order by z.id desc limit 1;
      if v_last.id is not null and v_last.status = 'cancelled' and v_last.stock_ended is null
         and coalesce(v_last.withdrawn_at, v_last.updated_at) > coalesce(r.listed_at, '-infinity'::timestamptz) then
        select withdrawn_by, withdrawn_reason into v_by, v_reason from lot_private where lot_id = v_last.id;
        update shop_items set listed = false, problem = case when v_by is null or v_by = k.owner_id
            or exists (select 1 from store_team t where t.store_id = k.store_id and t.user_id = v_by and t.status = 'active')
          then 'You took it off Tyrebiter. List it again here when you''re ready.'
          else 'Our team took it off Tyrebiter' || coalesce(': ' || nullif(regexp_replace(btrim(v_reason), '[.!?]+$', ''), ''), '') || '.' end, changed_at = now()
         where id = r.id;
        continue;
      end if;
    end if;
    if not r.listed or not r.active or not r.tracked or v_held is not null then
      if r.lot_id is not null then
        v_downs := v_downs || jsonb_build_array(jsonb_build_object('lot', r.lot_id, 'ref', shop_ref(r.id), 'title', coalesce(r.lot_title, r.title),
          'why', case when v_held is not null then v_held when not r.listed then 'unlisted' when not r.active then 'gone' else 'untracked' end));
      end if;
      continue;
    end if;
    -- how many are left: the shop's stock (to 1,000) less what Tyrebiter sold that hasn't reached the shop yet
    select coalesce(sum(o.quantity), 0) into v_pending from shop_orders o where o.item_id = r.id and o.status = 'waiting';
    v_left := greatest(least(coalesce(r.stock, 0), 1000) - v_pending, 0);
    v_rows := v_rows || jsonb_build_array(jsonb_build_object('item', r.id, 'ref', shop_ref(r.id),
      'title', coalesce(r.my_title, shop_title(r.title, r.options)),
      'description', coalesce(r.my_body, nullif(btrim(r.body), ''), ''),
      'price', coalesce(r.my_price, shop_price(r.price, k.settings->>'round', coalesce((k.settings->>'adjust')::int, 0))),
      'quantity', v_left,
      'category', coalesce(r.my_category, k.settings->'map'->r.type->>'category', k.settings->>'category'),
      'kind', coalesce(r.my_kind, k.settings->'map'->r.type->>'kind', k.settings->>'kind'),
      'condition', coalesce(k.settings->>'condition', 'new'), 'template', v_template, 'photos', to_jsonb(r.photos), 'lot', r.lot_id));
  end loop;
  return jsonb_build_object('link', k.id, 'owner', k.owner_id, 'store', k.store_id, 'name', coalesce(k.shop_name, k.shop), 'held', v_held,
    'rows', v_rows, 'downs', v_downs);
end $$;

-- what a sync found wrong with each product (Decide()'s and the import's words, by stock number), and the others cleared
create or replace function public.shop_items_problems(p_link bigint, p_problems jsonb, p_items bigint[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  update shop_items i set problem = left(p.why, 600) from (
      select (substr(x->>'ref', 6))::bigint id, string_agg(distinct x->>'why', ' ') why from jsonb_array_elements(coalesce(p_problems, '[]'::jsonb)) x
       where x->>'ref' ~ '^SHOP-[0-9]{1,18}$' group by 1) p
   where i.id = p.id and i.link_id = p_link;
  update shop_items set problem = null where link_id = p_link and id = any (coalesce(p_items, '{}'))
     and not exists (select 1 from jsonb_array_elements(coalesce(p_problems, '[]'::jsonb)) x where x->>'ref' = shop_ref(shop_items.id));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Orders: a sale of a shop's listing goes to the shop for it to send (Trade Runner's way); a sale cancelled before it
--    went never does, and one cancelled after is cancelled there too, its stock put back
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.shop_invoice_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_item bigint; v_link bigint;
begin
  select i.id, i.link_id into v_item, v_link from lots l join shop_items i on i.id = l.shop_item join shop_links k on k.id = i.link_id
   where l.id = new.lot_id and k.status = 'on';
  if v_item is not null then
    insert into shop_orders (link_id, item_id, invoice_id, quantity) values (v_link, v_item, new.id, greatest(coalesce(new.quantity, 1), 1))
    on conflict (invoice_id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists zz_invoices_shop_order on public.invoices;
create trigger zz_invoices_shop_order after insert on public.invoices for each row execute function public.shop_invoice_order();

create or replace function public.shop_invoice_cancelled() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update shop_orders set status = case when status = 'waiting' then 'skipped' else 'cancel' end,
           problem = case when status = 'waiting' then 'The sale was cancelled before it went to your shop' else problem end,
           next_at = now(), tries = 0
     where invoice_id = new.id and status in ('waiting', 'sent');
  end if;
  return new;
end $$;
drop trigger if exists zz_invoices_shop_cancel on public.invoices;
create trigger zz_invoices_shop_cancel after update of status on public.invoices for each row execute function public.shop_invoice_cancelled();

-- the orders a connection has to send or cancel, with what each needs: the shop's product, how many at what price, how
-- it's getting to the buyer (and what that costs), the buyer's name, email, mobile and address, and our reference
create or replace function public.shop_orders_due(p_link bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'tries', o.tries, 'shop_order', o.shop_order,
      'quantity', o.quantity, 'product', i.product, 'variant', i.variant, 'sku', i.sku, 'item_title', i.title,
      'ref', v.ref, 'title', l.title, 'unit_price', coalesce(v.unit_price, v.price / greatest(coalesce(v.quantity, 1), 1)), 'price', v.price,
      'delivery', v.delivery, 'shipping', case when v.delivery->>'kind' in ('ship', 'later', 'combine') then coalesce(v.shipping, 0) else 0 end,
      'ship_to', v.ship_to, 'gst', l.gst_status,
      'buyer', (select jsonb_build_object('first', p.first_name, 'last', p.last_name, 'mobile', mobile_e164(p.mobile), 'email', u.email)
                  from profiles p left join auth.users u on u.id = p.id where p.id = v.buyer_id)) order by o.id), '[]'::jsonb)
  from shop_orders o join invoices v on v.id = o.invoice_id join lots l on l.id = v.lot_id left join shop_items i on i.id = o.item_id
  where o.link_id = p_link and o.status in ('waiting', 'cancel') and o.next_at <= now()
$$;

-- how sending (or cancelling) went: sent with the shop's order, cancelled there, or tried again later (and after its
-- last try, failed, its business told to add it in its shop themselves); the shop's stock follows straight away, until
-- the shop's own count comes back
create or replace function public.shop_order_done(p_order bigint, p_ok boolean, p_shop_order text, p_number text, p_problem text, p_final boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o shop_orders%rowtype; k shop_links%rowtype; v invoices%rowtype; l lots%rowtype;
begin
  select * into o from shop_orders where id = p_order for update;
  if not found then return; end if;
  if p_ok and o.status = 'waiting' then
    update shop_orders set status = 'sent', shop_order = left(p_shop_order, 100), shop_number = left(p_number, 100), sent_at = now(), problem = null where id = o.id;
    update shop_items set stock = greatest(coalesce(stock, 0) - o.quantity, 0) where id = o.item_id;
  elsif p_ok and o.status = 'cancel' then
    update shop_orders set status = 'cancelled', cancelled_at = now(), problem = null where id = o.id;
    update shop_items set stock = coalesce(stock, 0) + o.quantity where id = o.item_id;
  elsif p_final or o.tries + 1 >= (shop_limits()->>'order_tries')::int then
    update shop_orders set status = 'failed', tries = tries + 1, problem = left(p_problem, 600) where id = o.id;
    if o.told_at is null then
      select * into k from shop_links where id = o.link_id;
      select * into v from invoices where id = o.invoice_id;
      select * into l from lots where id = v.lot_id;
      update shop_orders set told_at = now() where id = o.id;
      perform queue_notice(k.owner_id, 'seller',
        case when o.status = 'cancel' then 'Cancel the order in your shop: ' else 'Add the order to your shop: ' end || o.quantity || ' × ' || coalesce(l.title, 'your listing'),
        case when o.status = 'cancel'
          then 'The sale ' || v.ref || ' was cancelled on Tyrebiter, but we couldn''t cancel its order in your shop (' || coalesce(p_problem, 'it was refused') || '). Cancel it there yourself, so its stock goes back.'
          else 'We couldn''t send the sale ' || v.ref || ' to your shop (' || coalesce(p_problem, 'it was refused') || '). Add it there yourself, so you don''t sell it twice.' end,
        '/dealer/shop', 'shop-order:' || o.id);
    end if;
  else
    update shop_orders set tries = tries + 1, problem = left(p_problem, 600),
           next_at = now() + make_interval(mins => least(power(2, o.tries + 1)::int, 60)) where id = o.id;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Shopify's own requests (its compliance webhooks): a shop's data removed 48 hours after it removed Tyrebiter; an
--    account deleted takes its connection off; and the tidy-up
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.shop_redact(p_shop text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update shop_links set status = 'off', off_at = coalesce(off_at, now()), off_why = coalesce(off_why, 'uninstalled'),
         token = null, refresh = null, hook_secret = null where platform = 'shopify' and lower(shop) = lower(p_shop) and status <> 'off';
  delete from shop_items i using shop_links k where k.id = i.link_id and k.platform = 'shopify' and lower(k.shop) = lower(p_shop)
     and not exists (select 1 from lots l where l.shop_item = i.id and l.status in ('draft', 'scheduled', 'live'));
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.shop_profile_gone() returns trigger
language plpgsql security definer set search_path = public as $$
declare k record;
begin
  if new.deleted_at is not null and old.deleted_at is null then
    for k in select id from shop_links where owner_id = new.id and status <> 'off' loop
      perform shop_link_off(k.id, 'account', null, null);
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_shop_gone on public.profiles;
create trigger zz_profile_shop_gone after update of deleted_at on public.profiles for each row execute function public.shop_profile_gone();

-- a connection off for 30 days: its products go (none of its listings is still up); the connection itself goes once the
-- record of the last sale sent to it, kept a year, has gone too; one still connecting that ran out
create or replace function public.shops_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int;
begin
  delete from shop_orders where made_at < now() - make_interval(days => (shop_limits()->>'orders_days')::int) and status not in ('waiting', 'cancel');
  get diagnostics a = row_count;
  delete from shop_items i using shop_links k
   where k.id = i.link_id and k.status = 'off' and k.off_at < now() - make_interval(days => (shop_limits()->>'keep_days')::int)
     and not exists (select 1 from lots l where l.shop_item = i.id and l.status in ('draft', 'scheduled', 'live'));
  get diagnostics d = row_count;
  delete from shop_links k where k.status = 'off' and k.off_at < now() - make_interval(days => (shop_limits()->>'keep_days')::int)
     and not exists (select 1 from shop_items i where i.link_id = k.id)
     and not exists (select 1 from shop_orders o where o.link_id = k.id);
  get diagnostics b = row_count;
  delete from shop_links where status = 'connecting' and state_until < now() - interval '1 day';
  get diagnostics c = row_count;
  return jsonb_build_object('orders', a, 'products', d, 'links', b, 'connecting', c);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. What each role on a business's team includes, in words (migration 137's dealer_role_can(), with the online shop:
--    its owner and managers connect it, its stock person chooses its products)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_role_can(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then 'everything, with the store page, the package and paying for it'
    when 'manager' then 'everything on the dealer dashboard: the inbox, live chat, watchlist offers, stock uploads, the online shop, top picks, 360° spins, the enquiry forms and the team'
    when 'sales' then 'the dashboard and reports, the inbox and live chat (the emails, chats and questions buyers send), watchlist offers and 360° spins'
    when 'stock' then 'the dashboard and reports, stock uploads, the online shop, top picks and 360° spins'
    else '' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Who can call what: the business's functions as its team (each checks the right itself); everything else the API's
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.shop_limits() from public, anon;
grant execute on function public.shop_limits() to authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array['dealer_shop()', 'dealer_shop_items(text, text, int)', 'dealer_shop_settings(jsonb)', 'dealer_shop_item(bigint, jsonb)',
    'dealer_shop_items_list(bigint[], boolean)', 'dealer_shop_check()', 'dealer_shop_connect(text, text, text, text)', 'dealer_shop_disconnect()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array['shop_ref(bigint)', 'shop_title(text, text)', 'shop_price(numeric, text, int)', 'shop_settings_clean(jsonb, uuid)',
    'shop_link_doc(shop_links)', 'lots_shop_item()', 'shop_current(bigint)', 'shop_link_lease(shop_links)', 'shop_link_claim_one(bigint)',
    'shop_link_secret(bigint)', 'shop_item_state(shop_items, lots)', 'shop_counts(bigint)',
    'shop_order_doc(shop_orders)', 'shop_link_by_state(text)', 'shop_link_keys(bigint, text, bytea, bytea, timestamptz, text, text)',
    'shop_link_checked(bigint, text, text, bytea, jsonb)', 'shop_link_tokens(bigint, bytea, bytea, timestamptz)', 'shop_link_hooks(bigint, jsonb)',
    'shop_link_off(bigint, text, text, uuid)', 'shop_links_claim(int)', 'shop_link_release(bigint, boolean, text, jsonb)',
    'shop_read_step(bigint, text, timestamptz)', 'shop_items_save(bigint, jsonb, text[])', 'shop_read_done(bigint)', 'shop_items_gone(bigint, text[])',
    'shop_items_to_check(bigint)', 'shop_webhook(text, text, bigint, text, text[], text[])', 'shop_rows(bigint)',
    'shop_items_problems(bigint, jsonb, bigint[])', 'shop_invoice_order()', 'shop_invoice_cancelled()', 'shop_orders_due(bigint)',
    'shop_order_done(bigint, boolean, text, text, text, boolean)', 'shop_redact(text)', 'shop_profile_gone()', 'shops_prune()',
    'stock_current(uuid)', 'stock_import_start(bigint, uuid, uuid, text, text, boolean, jsonb, jsonb, jsonb, text, text)',
    'stock_imports_recent(uuid)', 'stock_down(bigint, uuid, bigint, boolean, text)', 'stock_prune()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
