-- Stores, the Trade Me Stores way, the last two extras (Rory, 19 December 2026: "We are building it on Trade Me's model";
-- register section 26):
--   1. Was/now sale prices on a store's asking-price listings (Trade Me Stores' was/now prices, and Motors' sale prices
--      for dealers): the price it comes down from must have been its asking price for the 28 days before the sale, the
--      sale is at least 5% off and runs at most 28 days (and never past the listing's close), going lower during a sale
--      keeps the earlier price and the end, and when the sale ends the listing goes back to its price, which has to be
--      held another 28 days before the next sale. Any other change of the price ends a sale. A two-price claim is true by
--      construction.
--   2. The monthly stats email to each store on show (Trade Me: "key demographics on your buyers and information on your
--      top-selling products"): last month's views, where viewers looked from and on what, how they found the listings,
--      watchers, questions, emails, what sold and the most viewed listings. Counts only: nothing about any one person.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Was/now
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots
  add column if not exists was_price numeric(12,2),
  add column if not exists sale_ends_at timestamptz,
  add column if not exists price_since timestamptz;
alter table public.lots drop constraint if exists lots_was_price;
alter table public.lots add constraint lots_was_price
  check ((was_price is null) = (sale_ends_at is null) and (was_price is null or (asking_price is not null and was_price > asking_price)));
update public.lots set price_since = coalesce(published_at, created_at) where asking_price is not null and price_since is null;
create index if not exists lots_sale_ends on public.lots (sale_ends_at) where was_price is not null;

-- When the asking price started (the 28 days a sale needs first). A sale's own changes (seller_sale_price(), which marks
-- them) keep the sale; any other change of the price is a new price from now, and ends a sale.
create or replace function public.lot_price_since() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.asking_price is not null then new.price_since := coalesce(new.price_since, now()); end if;
    return new;
  end if;
  if new.asking_price is distinct from old.asking_price and coalesce(current_setting('tyrebiter.sale', true), '') <> '1' then
    new.price_since := now();
    new.was_price := null;
    new.sale_ends_at := null;
  end if;
  return new;
end $$;
drop trigger if exists lot_001_price_since on public.lots;
create trigger lot_001_price_since before insert or update of asking_price on public.lots for each row execute function public.lot_price_since();
revoke execute on function public.lot_price_since() from public, anon, authenticated;

-- When a store's asking-price listing can go on sale: once its price has been the same for 28 days since it went live
create or replace function public.lot_sale_from(l public.lots) returns timestamptz
language sql stable as $$
  select greatest(coalesce(l.price_since, l.published_at), l.published_at) + interval '28 days'
$$;

-- The seller puts it on sale (or lower during a sale) for 1 to 28 days: a store's own asking-price listing that's live
create or replace function public.seller_sale_price(p_lot bigint, p_price numeric, p_days int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype; v_from timestamptz; v_was numeric; v_ends timestamptz;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from v_uid then raise exception 'not_found'; end if;
  if l.method is distinct from 'classified' or l.status <> 'live' or l.asking_price is null or l.ends_at <= now() then
    raise exception 'sale_not_open:only an asking-price listing that''s live can go on sale';
  end if;
  if not exists (select 1 from stores s where s.owner_id = v_uid and store_live(s)) then raise exception 'sale_store:sale prices are for stores'; end if;
  if l.was_price is null then
    v_from := lot_sale_from(l);
    if v_from > now() then
      raise exception 'sale_too_soon:it can go on sale from %, once its price has been the same for 28 days',
        to_char(v_from at time zone 'Australia/Brisbane', 'FMDay FMDD FMMonth');
    end if;
    if p_days is null or p_days < 1 or p_days > 28 then raise exception 'sale_days:a sale runs 1 to 28 days'; end if;
    v_was := l.asking_price;
    v_ends := least(now() + make_interval(days => p_days), l.ends_at);
  else
    -- lower during a sale: the price before the sale stays, and so does the end
    v_was := l.was_price;
    v_ends := l.sale_ends_at;
    if p_price is not null and p_price >= l.asking_price then raise exception 'sale_lower:to change a sale price, go lower'; end if;
  end if;
  -- at least 5% off the price before the sale (Trade Me's discounted vehicle promotion policy: "as a minimum reductions
  -- should be greater than 5%"), in whole dollars
  if p_price is null or p_price <> trunc(p_price) or p_price < 1 or p_price > trunc(v_was * 95 / 100) then
    raise exception 'sale_price:a sale price is whole dollars, at least 5%% off the price before the sale';
  end if;
  perform set_config('tyrebiter.sale', '1', true);
  update lots set was_price = v_was, asking_price = p_price, sale_ends_at = v_ends, updated_at = now() where id = p_lot;
  perform set_config('tyrebiter.sale', '', true);
  return jsonb_build_object('price', p_price, 'was', v_was, 'ends_at', v_ends);
end $$;
revoke all on function public.seller_sale_price(bigint, numeric, int) from public, anon;
grant execute on function public.seller_sale_price(bigint, numeric, int) to authenticated, service_role;

-- The seller ends a sale early: back to its price (which starts its 28 days again)
create or replace function public.seller_sale_end(p_lot bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); l lots%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from v_uid then raise exception 'not_found'; end if;
  if l.was_price is null then return false; end if;
  update lots set asking_price = was_price, updated_at = now() where id = p_lot;
  return true;
end $$;
revoke all on function public.seller_sale_end(bigint) from public, anon;
grant execute on function public.seller_sale_end(bigint) to authenticated, service_role;

-- The clock: a sale past its end goes back to the price; a listing no longer live keeps the price it sold at (an
-- asking-price listing its seller marked sold), or goes back to its price (one that didn't sell)
create or replace function public.end_due_sales() returns int
language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  update lots l set asking_price = l.was_price, updated_at = now()
   where l.was_price is not null and (l.sale_ends_at <= now() or l.status <> 'live')
     and not (l.status <> 'live' and exists (select 1 from lot_private p where p.lot_id = l.id and p.withdrawn_reason = 'Sold' and p.withdrawn_by = l.seller_id));
  get diagnostics n = row_count;
  update lots l set was_price = null, sale_ends_at = null, updated_at = now()
   where l.was_price is not null and l.status <> 'live';
  get diagnostics m = row_count;
  return n + m;
end $$;
revoke all on function public.end_due_sales() from public, anon, authenticated;
grant execute on function public.end_due_sales() to service_role;

-- A relist starts afresh: no sale, and its own 28 days (migration 64's relist_core, three more of the listing's own)
create or replace function public.relist_core(p_lot bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new bigint; cols text;
  skip text[] := array['id','status','current_bid','bid_count','leader_id','starts_at','ends_at','decision_by','winner_id','sold_price',
    'sold_via','created_at','updated_at','featured','notified_status','published_at','views','relisted_from','corrected_at','reserve_met',
    'verified','verified_at','ppsr_checked_at','ppsr_cert_no','sale_id','sale_order','live_state','extend_seconds','fees','tender_count',
    'estimate_low','estimate_high','not_offered','withdrawn_at','was_price','sale_ends_at','price_since'];
begin
  select * into l from lots where id = p_lot;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status not in ('passed','cancelled') then raise exception 'not_relistable:only a vehicle that didn''t sell, or whose sale was cancelled, can be relisted'; end if;
  if exists (select 1 from lots where relisted_from = p_lot and status <> 'cancelled') then raise exception 'already_relisted:this vehicle has already been relisted'; end if;
  v_new := nextval('lot_number_seq');
  select string_agg(quote_ident(attname), ', ' order by attnum) into cols from pg_attribute
   where attrelid = 'public.lots'::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attname <> all (skip);
  execute format('insert into public.lots (id, status, relisted_from, reserve_met, %1$s) select $1, ''draft'', $2, not has_reserve, %1$s from public.lots where id = $2', cols)
    using v_new, p_lot;
  perform copy_lot_rows('lot_private', p_lot, v_new, array['seller_invite','leader_max','leader_max_at','estimate_basis','estimate_by','estimate_at','withdrawn_by','withdrawn_reason']);
  perform copy_lot_rows('lot_photos', p_lot, v_new, array['id','created_at']);
  perform copy_lot_rows('lot_flaws', p_lot, v_new, array['id']);
  perform copy_lot_rows('lot_videos', p_lot, v_new, array['id','created_at'], 'status = ''approved''');
  perform copy_lot_rows('seller_agreements', p_lot, v_new, array['id'], 'status = ''signed''');
  return v_new;
end $$;
revoke execute on function public.relist_core(bigint) from public, anon, authenticated;
grant execute on function public.relist_core(bigint) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The monthly stats email: on unless the store turns it off (store_save() takes stats_email)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.stores add column if not exists stats_email boolean not null default true;

-- store_save() (migrations 49, 65 and 66) keeps its rules and takes the monthly email's choice too, when it's given
create or replace function public.store_save(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); pr record; v_id bigint; v_slug text := lower(trim(coalesce(p->>'slug', ''))); v_old stores%rowtype;
  v_name text := trim(coalesce(p->>'name', '')); v_lic text := nullif(trim(coalesce(p->>'dealer_licence', '')), '');
  v_lic_state text := nullif(upper(trim(coalesce(p->>'dealer_licence_state', ''))), '');
  v_pages jsonb; v_promos jsonb; v_asked boolean := false;
  v_stats boolean := case when jsonb_typeof(p->'stats_email') = 'boolean' then (p->>'stats_email')::boolean end;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select id_status, company_name, abn, suspended into pr from profiles where id = v_uid;
  if pr.suspended then raise exception 'account_suspended'; end if;
  if pr.id_status is distinct from 'verified' then raise exception 'not_verified:verify your ID first'; end if;
  if coalesce(trim(pr.company_name), '') = '' or not abn_ok(pr.abn) then
    raise exception 'not_business:a store is for a business: add its name and ABN to your account first';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{2,39}$' then raise exception 'bad_slug:the web address is 3 to 40 lowercase letters, numbers or dashes'; end if;
  if v_slug ~ '(tyrebiter|admin|staff|support|official|help)' then raise exception 'reserved_slug:that web address is kept for Tyrebiter'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 60 then raise exception 'bad_name:the store''s name is 2 to 60 characters'; end if;
  if has_contact_details(coalesce(p->>'tagline', '')) then raise exception 'no_contact_details:put your phone number and website in their own boxes, not the tagline'; end if;
  if (v_lic is null) <> (v_lic_state is null) then raise exception 'bad_licence:give the licence number and the state that issued it, or neither'; end if;
  if p ? 'pages' then v_pages := store_pages_clean(p->'pages'); end if;
  if p ? 'promos' then v_promos := store_promos_clean(p->'promos', v_uid); end if;
  select * into v_old from stores where owner_id = v_uid;
  if found then
    if v_old.status = 'suspended' then raise exception 'store_suspended'; end if;
    if v_old.slug <> v_slug and v_old.paid_until is not null then raise exception 'slug_fixed:the web address can''t change once the store has gone live'; end if;
    if exists (select 1 from stores where slug = v_slug and id <> v_old.id) then raise exception 'slug_taken:that web address is taken'; end if;
    v_asked := v_old.approval = 'declined';
    update stores set slug = v_slug, name = v_name, tagline = nullif(trim(coalesce(p->>'tagline', '')), ''), about = nullif(trim(coalesce(p->>'about', '')), ''),
           colour = coalesce(nullif(p->>'colour', ''), colour), phone = nullif(trim(coalesce(p->>'phone', '')), ''), website = nullif(trim(coalesce(p->>'website', '')), ''),
           suburb = nullif(trim(coalesce(p->>'suburb', '')), ''), state = nullif(upper(trim(coalesce(p->>'state', ''))), ''), abn = pr.abn,
           logo_path = case when p ? 'logo_path' then nullif(p->>'logo_path', '') else logo_path end,
           banner_path = case when p ? 'banner_path' then nullif(p->>'banner_path', '') else banner_path end,
           pages = coalesce(v_pages, pages), promos = coalesce(v_promos, promos), stats_email = coalesce(v_stats, stats_email),
           approval = case when v_asked then 'asked' else approval end, asked_at = case when v_asked then now() else asked_at end,
           updated_at = now()
     where id = v_old.id returning id into v_id;
    -- a changed licence is checked again before it's shown
    if (select coalesce(dealer_licence, '') || coalesce(dealer_licence_state, '') from store_private where store_id = v_id) is distinct from coalesce(v_lic, '') || coalesce(v_lic_state, '') then
      update store_private set dealer_licence = v_lic, dealer_licence_state = v_lic_state, licence_checked_at = null, licence_checked_by = null where store_id = v_id;
      update stores set licence = null where id = v_id;
    end if;
  else
    if exists (select 1 from stores where slug = v_slug) then raise exception 'slug_taken:that web address is taken'; end if;
    insert into stores (owner_id, slug, name, tagline, about, colour, phone, website, suburb, state, abn, logo_path, banner_path, pages, promos, stats_email, approval, asked_at)
    values (v_uid, v_slug, v_name, nullif(trim(coalesce(p->>'tagline', '')), ''), nullif(trim(coalesce(p->>'about', '')), ''), coalesce(nullif(p->>'colour', ''), '#1D1D1F'),
            nullif(trim(coalesce(p->>'phone', '')), ''), nullif(trim(coalesce(p->>'website', '')), ''), nullif(trim(coalesce(p->>'suburb', '')), ''),
            nullif(upper(trim(coalesce(p->>'state', ''))), ''), pr.abn, nullif(p->>'logo_path', ''), nullif(p->>'banner_path', ''), coalesce(v_pages, '[]'::jsonb),
            coalesce(v_promos, '[]'::jsonb), coalesce(v_stats, true), 'asked', now())
    returning id into v_id;
    insert into store_private (store_id, dealer_licence, dealer_licence_state) values (v_id, v_lic, v_lic_state);
    v_asked := true;
  end if;
  if v_asked then
    perform queue_notice(v_uid, 'seller', 'We''ve got your store',
      'Thanks. Our team checks every store before it goes live, usually within two business days. We''ll let you know when it''s approved, then you pay for your first month and it goes live straight away.',
      '/account/store', 'store-asked:' || v_id || ':' || floor(extract(epoch from now())));
  end if;
  return v_id;
end $$;
revoke all on function public.store_save(jsonb) from public, anon;
grant execute on function public.store_save(jsonb) to authenticated, service_role;

-- A store's page never says how it's emailed
create or replace function public.store_page(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('store', to_jsonb(s) - 'owner_id' - 'status' - 'paid_until' - 'created_at' - 'updated_at' - 'approval' - 'asked_at' - 'decided_at' - 'stats_email',
      'member', n.name, 'id_verified', p.id_status = 'verified', 'since', p.created_at, 'summary', feedback_summary(s.owner_id),
      'listings', coalesce((select jsonb_agg(l.id order by l.promo_rank desc, l.ends_at) from lots l
                             where l.seller_id = s.owner_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb))
    from stores s join profiles p on p.id = s.owner_id left join member_names n on n.user_id = s.owner_id
   where s.slug = lower(trim(coalesce(p_slug, ''))) and store_live(s)
$$;
grant execute on function public.store_page(text) to anon, authenticated, service_role;

-- A store's month (Brisbane's calendar month starting p_month): its listings' views (each visitor counted again each
-- day, as the information machine counts them) and its page's, where they were viewed from, on what and how they were
-- found, new watchers, questions, emails, what sold and for how much, what went live, what's live now, and its three
-- most viewed listings. Counts only.
create or replace function public.store_month_stats(p_store bigint, p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select * from stores where id = p_store),
  span as (select (date_trunc('month', p_month::timestamp) at time zone 'Australia/Brisbane') a,
                  ((date_trunc('month', p_month::timestamp) + interval '1 month') at time zone 'Australia/Brisbane') b),
  mine as (select l.id, l.title, l.status, l.published_at, l.withdrawn_at, l.asking_price from lots l, s
            where l.seller_id = s.owner_id and l.fees->>'pay_mode' = 'direct'),
  ev as (select e.lot_id, e.visitor, e.region, e.device, e.source from web_events e, span
          where e.kind = 'view' and e.at >= span.a and e.at < span.b and e.lot_id in (select id from mine)),
  auction_sold as (select i.price from invoices i, span where i.lot_id in (select id from mine) and i.pay_method = 'direct'
                    and i.status <> 'cancelled' and i.created_at >= span.a and i.created_at < span.b),
  asking_sold as (select m.asking_price price from mine m join lot_private p on p.lot_id = m.id, span
                   where m.status = 'cancelled' and p.withdrawn_reason = 'Sold' and p.withdrawn_by = (select owner_id from s)
                     and m.withdrawn_at >= span.a and m.withdrawn_at < span.b)
  select case when not exists (select 1 from s) then null else jsonb_build_object(
    'views', (select count(*) from ev),
    'visitors', (select count(distinct visitor) from ev),
    'store_views', (select count(*) from web_events e, span, s where e.kind = 'view' and e.at >= span.a and e.at < span.b and e.path = '/stores/' || s.slug),
    'watchers', (select count(*) from watchlist w, span where w.lot_id in (select id from mine) and w.created_at >= span.a and w.created_at < span.b),
    'questions', (select count(*) from lot_questions q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'enquiries', (select count(*) from lot_enquiries q, span where q.lot_id in (select id from mine) and q.created_at >= span.a and q.created_at < span.b),
    'sold', (select count(*) from auction_sold) + (select count(*) from asking_sold),
    'sold_value', coalesce((select sum(price) from auction_sold), 0) + coalesce((select sum(price) from asking_sold), 0),
    'listed', (select count(*) from mine, span where mine.published_at >= span.a and mine.published_at < span.b),
    'live', (select count(*) from mine where status = 'live'),
    'regions', coalesce((select jsonb_object_agg(k, n) from (select coalesce(region, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'devices', coalesce((select jsonb_object_agg(k, n) from (select coalesce(device, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'sources', coalesce((select jsonb_object_agg(k, n) from (select coalesce(source, '') k, count(*) n from ev group by 1) x), '{}'::jsonb),
    'top', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'views', t.views, 'watchers', t.watchers) order by t.views desc, t.id) from (
        select m.id, m.title, count(*) views, (select count(*) from watchlist w where w.lot_id = m.id) watchers
          from ev join mine m on m.id = ev.lot_id group by m.id, m.title order by count(*) desc, m.id limit 3) t), '[]'::jsonb)) end
$$;
revoke all on function public.store_month_stats(bigint, date) from public, anon, authenticated;
grant execute on function public.store_month_stats(bigint, date) to service_role;

-- The stores to send a month's email to: on show now, emailed each month, owner's email known and not suspended, and not
-- sent this month's yet; each with its name and its month.
create or replace function public.store_stats_due(p_month date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug, 'stats', store_month_stats(s.id, p_month)) order by s.id), '[]'::jsonb)
    from stores s join profiles p on p.id = s.owner_id
   where store_live(s) and s.stats_email and p.email is not null and not p.suspended
     and not exists (select 1 from outbox o where o.dedupe_key = 'store-stats:' || s.id || ':' || to_char(p_month, 'YYYY-MM') || ':email')
$$;
revoke all on function public.store_stats_due(date) from public, anon, authenticated;
grant execute on function public.store_stats_due(date) to service_role;

-- One store's month, in the words the server wrote (src/lib/storeStats.ts), to its owner's email: once a month
create or replace function public.queue_store_stats(p_store bigint, p_month date, p_title text, p_body text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into outbox (user_id, channel, to_addr, kind, title, body, link, dedupe_key, priority)
  select p.id, 'email', p.email, 'store_stats', p_title, p_body, '/account/store', 'store-stats:' || s.id || ':' || to_char(p_month, 'YYYY-MM') || ':email', 8
    from stores s join profiles p on p.id = s.owner_id
   where s.id = p_store and store_live(s) and s.stats_email and p.email is not null and not p.suspended
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.queue_store_stats(bigint, date, text, text) from public, anon, authenticated;
grant execute on function public.queue_store_stats(bigint, date, text, text) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The marketplace terms of 19 December 2026 (stores: our team's approval, banners, sale prices and the monthly email):
--    members accept them again before they bid, and sellers with their next listing
-- ---------------------------------------------------------------------------------------------------------------------
update public.settings set value = value || '{"buyer_version": "2026-12-19", "seller_version": "2026-12-19"}' where key = 'terms';
