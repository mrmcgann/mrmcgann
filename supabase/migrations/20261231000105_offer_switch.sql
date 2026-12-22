-- =====================================================================================================================
-- Stopping one business's watchlist offers, without suspending its account (register section 38)
-- =====================================================================================================================
-- Rory (22 December 2026, "Okay next" after the automatic reply's sender line). Trade Me says a dealer sending excessive
-- offers through its Watchlist Activator may have its access restricted, and our seller terms (section 11) say "If
-- offers are misused, we can stop your business sending them, telling you why." Until now the only way was to suspend
-- the whole account. Now staff stop just the offers, saying why, from Admin -> Stores (admin_store 'offers_stop'), and
-- let them back on ('offers_resume'); the business's owner is told each time. No new offer goes while they're stopped
-- (watch_offer_send()'s watch_offer_stopped); the Offers page says so (dealer_offers()'s stopped). Offers already sent
-- run to their end: the members who got one were promised it, and the seller terms ask the business to honour it.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The stop, on the store's private row (its owner reads it; only these functions write it)
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.store_private
  add column if not exists offers_stopped_at timestamptz,
  add column if not exists offers_stopped_by uuid,
  add column if not exists offers_stopped_why text;
alter table public.store_private drop constraint if exists store_private_offers_stopped;
alter table public.store_private add constraint store_private_offers_stopped
  check ((offers_stopped_at is null) = (offers_stopped_why is null) and char_length(coalesce(offers_stopped_why, '')) <= 300);

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Staff: migration 75's admin_store(), with 'offers_stop' (why, 5 characters or more; the owner told it, and that
--    what's already sent runs on) and 'offers_resume' (the owner told). Each is in the admin log through the API's
--    action "store".
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_store(p_store bigint, p_action text, p_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare s stores%rowtype; pv store_private%rowtype;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select * into s from stores where id = p_store for update;
  if not found then raise exception 'not_found'; end if;
  select * into pv from store_private where store_id = p_store;
  if p_action = 'approve' then
    if s.approval = 'approved' then return true; end if;
    update stores set approval = 'approved', decided_at = now(), updated_at = now() where id = p_store;
    update store_private set declined_why = null, decided_by = (select auth.uid()) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store is approved', 'Your store, ' || s.name
      || ', is approved. Pay for your first month on Your store and it goes live straight away.', '/account/store', 'store-approved:' || p_store);
  elsif p_action = 'decline' then
    if s.approval = 'approved' then raise exception 'store_approved:that store is approved already: suspend it if it breaks the rules'; end if;
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update stores set approval = 'declined', decided_at = now(), updated_at = now() where id = p_store;
    update store_private set declined_why = left(trim(p_note), 500), decided_by = (select auth.uid()) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store isn''t approved yet', 'We can''t approve your store, ' || s.name || ', yet: '
      || rtrim(left(trim(p_note), 500), '.!? ') || '. Change it on Your store and save it, and we''ll look again.', '/account/store',
      'store-declined:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'licence_ok' then
    if pv.dealer_licence is null then raise exception 'no_licence'; end if;
    update store_private set licence_checked_at = now(), licence_checked_by = (select auth.uid()) where store_id = p_store;
    update stores set licence = pv.dealer_licence_state || ' motor dealer licence ' || pv.dealer_licence, updated_at = now() where id = p_store;
  elsif p_action = 'licence_clear' then
    update store_private set licence_checked_at = null, licence_checked_by = null where store_id = p_store;
    update stores set licence = null, updated_at = now() where id = p_store;
  elsif p_action = 'dealer_ok' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update store_private set dealer_ok_at = now(), dealer_ok_by = (select auth.uid()), dealer_ok_why = left(trim(p_note), 300) where store_id = p_store;
  elsif p_action = 'dealer_clear' then
    update store_private set dealer_ok_at = null, dealer_ok_by = null, dealer_ok_why = null where store_id = p_store;
  elsif p_action = 'suspend' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    update stores set status = 'suspended', updated_at = now() where id = p_store;
    update store_private set note = trim(p_note) where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your store is suspended', 'We''ve taken your store page down: ' || trim(p_note) || ' Call us to sort it out.', '/account/store', 'store-suspended:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'reinstate' then
    update stores set status = case when paid_until is null then 'draft' else 'active' end, updated_at = now() where id = p_store;
  -- a business's watchlist offers stopped without suspending its account (migration 105): the seller terms' "If offers
  -- are misused, we can stop your business sending them, telling you why". What it sent already runs to its end.
  elsif p_action = 'offers_stop' then
    if char_length(trim(coalesce(p_note, ''))) < 5 then raise exception 'reason_needed'; end if;
    if pv.offers_stopped_at is not null then return true; end if;
    insert into store_private (store_id, offers_stopped_at, offers_stopped_by, offers_stopped_why)
    values (p_store, now(), (select auth.uid()), left(trim(p_note), 300))
    on conflict (store_id) do update set offers_stopped_at = excluded.offers_stopped_at, offers_stopped_by = excluded.offers_stopped_by,
      offers_stopped_why = excluded.offers_stopped_why;
    perform queue_notice(s.owner_id, 'seller', 'Your watchlist offers are stopped', 'We''ve stopped ' || s.name || ' sending watchlist offers: '
      || rtrim(left(trim(p_note), 300), '.!? ') || '. Offers you''ve already sent run to their end: honour them for any member who takes one up. '
      || 'Contact us if you''d like to talk about it.', '/dealer/offers', 'offers-stopped:' || p_store || ':' || floor(extract(epoch from now())));
  elsif p_action = 'offers_resume' then
    if pv.offers_stopped_at is null then return true; end if;
    update store_private set offers_stopped_at = null, offers_stopped_by = null, offers_stopped_why = null where store_id = p_store;
    perform queue_notice(s.owner_id, 'seller', 'Your watchlist offers are back on', s.name
      || ' can send watchlist offers again, from the Offers page of your dealer dashboard.', '/dealer/offers',
      'offers-resumed:' || p_store || ':' || floor(extract(epoch from now())));
  else raise exception 'bad_action';
  end if;
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Sending one: migration 84's, refused while our team has stopped the business's offers (checked first, so a check
--    with dry says so too)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.watch_offer_send(p_lot bigint, p_kind text, p_amount numeric, p_extra text, p_days int,
  p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  s stores%rowtype; p store_private%rowtype; l lots%rowtype; v_last timestamptz; v_users uuid[]; v_price numeric;
  v_amount int; v_extra text; v_day date; v_ends timestamptz; v_words jsonb; v_title text; v_body text; v_id bigint; v_legal text;
begin
  select * into s from stores where id = v_store;
  select * into p from store_private where store_id = v_store;
  if not (coalesce(p.plan, 'store') = any (watch_offer_levels()) and store_live(s)) then raise exception 'watch_offer_package'; end if;
  if coalesce((select suspended from profiles where id = v_owner), false) then raise exception 'watch_offer_suspended'; end if;
  -- stopped by our team (migration 105): no new offer goes until it's let back on
  if p.offers_stopped_at is not null then raise exception 'watch_offer_stopped'; end if;
  -- the listing, locked so two offers can't both pass the 7 days' check
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from v_owner or l.status <> 'live' or l.method <> 'classified' or l.asking_price is null then
    raise exception 'watch_offer_listing';
  end if;
  if p_kind is null or p_kind not in ('discount', 'extra') then raise exception 'watch_offer_kind'; end if;
  if p_days is null or p_days not between 1 and 7 then raise exception 'watch_offer_days'; end if;
  if p_kind = 'discount' then
    if p_amount is null or p_amount <> trunc(p_amount) or p_amount < 1 or p_amount >= l.asking_price then raise exception 'watch_offer_amount'; end if;
    v_amount := p_amount::int;
    v_price := l.asking_price - v_amount;
  else
    v_extra := btrim(regexp_replace(coalesce(p_extra, ''), '\s+', ' ', 'g'));
    if char_length(v_extra) not between 3 and 50 or has_contact_details(v_extra) or v_extra ~ '["<>]' then raise exception 'watch_offer_extra'; end if;
  end if;
  select max(sent_at) into v_last from watch_offers where lot_id = p_lot;
  if v_last is not null and v_last + interval '7 days' > now() then
    raise exception 'watch_offer_soon:one offer a listing every 7 days: the next can go from %', enquiry_when(v_last + interval '7 days', l.state);
  end if;
  v_users := watch_offer_audience(p_lot);
  if cardinality(v_users) = 0 then raise exception 'watch_offer_watchers'; end if;
  -- the rest of today and p_days more, on the listing's own clock
  v_day := (now() at time zone state_tz(l.state))::date + p_days;
  v_ends := (v_day + 1)::timestamp at time zone state_tz(l.state);
  v_words := watch_offer_text(s.name, p_kind, v_price, l.asking_price, v_extra, v_day, l.state);
  v_title := left('An offer on the ' || l.title || ' you''re watching', 200);
  -- signed by the business, and naming who sent it for whom: us, for the business by its legal name and ABN (the Spam Act's
  -- sender, as the ACMA asks of a message sent on a business's behalf)
  select 'Sent by Tyrebiter for ' || coalesce(nullif(btrim(coalesce(pr.company_name, '')), ''), s.name)
      || coalesce(', ABN ' || regexp_replace(nullif(regexp_replace(coalesce(pr.abn, ''), '\D', '', 'g'), ''), '^(\d{2})(\d{3})(\d{3})(\d{3})$', '\1 \2 \3 \4'), '') || '.'
    into v_legal from profiles pr where pr.id = v_owner;
  v_body := (v_words->>'body') || E'\n\n' || s.name || coalesce(' · ' || nullif(btrim(coalesce(s.suburb, '') || ' ' || coalesce(s.state, '')), ''), '')
    || coalesce(' · ' || s.phone, '') || coalesce(E'\n' || v_legal, '');
  if coalesce(p_dry, false) then
    return jsonb_build_object('dry', true, 'watchers', cardinality(v_users), 'title', v_title, 'body', v_body, 'what', v_words->>'what',
      'price', v_price, 'was', l.asking_price, 'last_day', v_day, 'ends_at', v_ends, 'state', l.state);
  end if;
  insert into watch_offers (lot_id, store_id, kind, amount, price, was, extra, last_day, ends_at, state, sent_by, sent_to)
  values (p_lot, v_store, p_kind, v_amount, v_price, l.asking_price, v_extra, v_day, v_ends, l.state, auth.uid(), cardinality(v_users))
  returning id into v_id;
  insert into watch_offer_recipients (offer_id, user_id) select v_id, u from unnest(v_users) u;
  perform queue_notice_many(v_users, 'watch_offer', v_title, v_body, '/lot/' || p_lot, 'watch-offer:' || v_id, v_ends);
  perform store_activity_add(v_store, auth.uid(), 'offer', jsonb_build_object('title', l.title, 'lot', p_lot, 'n', cardinality(v_users),
    'what', v_words->>'what'));
  return jsonb_build_object('ok', true, 'id', v_id, 'sent', cardinality(v_users), 'what', v_words->>'what', 'last_day', v_day,
    'ends_at', v_ends, 'state', l.state);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The business's Offers page: migration 84's, with the stop (when and why), and nothing to send while it's on
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.dealer_offers() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a jsonb := dealer_need('leads'); v_store bigint := (a->>'store')::bigint; v_owner uuid := (a->>'owner')::uuid;
  s stores%rowtype; p store_private%rowtype;
begin
  select * into s from stores where id = v_store;
  select * into p from store_private where store_id = v_store;
  return jsonb_build_object(
    'store', s.name, 'plan', coalesce(p.plan, 'store'), 'live', store_live(s), 'role', a->>'role',
    'can', coalesce(p.plan, 'store') = any (watch_offer_levels()) and store_live(s) and p.offers_stopped_at is null,
    -- stopped by our team (migration 105): when, and why (the business was told)
    'stopped', case when p.offers_stopped_at is not null then jsonb_build_object('at', p.offers_stopped_at, 'why', p.offers_stopped_why) end,
    'listings', (select coalesce(jsonb_agg(x order by x->>'title', (x->>'id')::bigint), '[]'::jsonb) from (
      select jsonb_build_object('id', l.id, 'title', l.title, 'asking_price', l.asking_price, 'state', l.state, 'stock_ref', l.stock_ref,
          'cover_path', l.cover_path,
          'watchers', cardinality(watch_offer_audience(l.id)),
          'running', (select jsonb_build_object('id', o.id, 'kind', o.kind, 'amount', o.amount, 'price', o.price, 'was', o.was, 'extra', o.extra,
                         'last_day', o.last_day, 'ends_at', o.ends_at, 'sent_to', o.sent_to)
                        from watch_offers o where o.lot_id = l.id and o.ends_at > now() order by o.sent_at desc limit 1),
          'next_at', (select max(o.sent_at) + interval '7 days' from watch_offers o where o.lot_id = l.id having max(o.sent_at) + interval '7 days' > now())) x
        from lots l where l.seller_id = v_owner and l.status = 'live' and l.method = 'classified') q),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'lot_id', o.lot_id, 'title', l.title, 'kind', o.kind, 'amount', o.amount,
          'price', o.price, 'was', o.was, 'extra', o.extra, 'last_day', o.last_day, 'ends_at', o.ends_at, 'state', o.state, 'sent_at', o.sent_at,
          'sent_to', o.sent_to,
          'by', (select nullif(btrim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), '') from profiles pr where pr.id = o.sent_by),
          'status', case when o.ends_at > now() and l.status = 'live' then 'running'
                         when l.status = 'sold' or (l.status = 'cancelled' and lp.withdrawn_reason = 'Sold') then 'sold'
                         when l.status <> 'live' and coalesce(l.withdrawn_at, l.ends_at, now()) < o.ends_at then 'down'
                         else 'ended' end,
          'emails', (select count(*) from dealer_leads d where d.store_id = o.store_id and d.lot_id = o.lot_id
                      and d.created_at >= o.sent_at and d.created_at < least(o.ends_at, now())),
          'calls', (select count(*) from lot_calls c where c.lot_id = o.lot_id and c.created_at >= o.sent_at and c.created_at < least(o.ends_at, now())))
        order by o.sent_at desc), '[]'::jsonb)
      from watch_offers o join lots l on l.id = o.lot_id left join lot_private lp on lp.lot_id = l.id
     where o.store_id = v_store and o.sent_at > now() - interval '90 days'));
end $$;
