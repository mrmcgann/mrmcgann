-- Entitlements (migration 83; register section 37; docs/ecosystem-plan.md, stage 1): what each purchase switches on,
-- in one place, and Trade Me's promotional credit as a free promotion staff give a listing.
--
-- The marketplace still reads each listing's own package and extras (lots.package, lots.extras: search's order, the
-- card's look, the home page, the photos allowed) and each store's paid_until, so nothing that shows changed. What a
-- listing HAS is worked out from what was paid for or given: its fees (from the balance, by card, on a business's
-- account), its credits (a free listing or relist, a dealer package's cover, a free promotion) and the level its dealer
-- package covers it at now (listing_has()). Each night the clock checks that nothing live shows more than it has, and no
-- store is on show past what's been paid for (entitlement_check(), kept for Site health as health_marks
-- 'entitlements'), so a listing promoted or a store kept up any other way shows straight away.
--
-- A free promotion: staff give a listing a package or extras with why (admin_give_listing()), as Trade Me gives a
-- member promotional credit for listing fees and promotional extras. It's a credit row (listing_fees.given_by, the
-- staff member), worth what it would have cost, so a later upgrade pays only the difference; the seller is told, it has
-- no cash value and lasts as long as the listing. No money moves, so the books post nothing (ledger_listing_fee() posts
-- fees only).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Who gave a free promotion
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.listing_fees add column if not exists given_by uuid references public.profiles(id) on delete set null;
alter table public.listing_fees drop constraint if exists listing_fees_given;
alter table public.listing_fees add constraint listing_fees_given check (given_by is null or (kind = 'credit' and dealer is null));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A plan in words, as planName() writes it ("Premium", "Basic + Highlight", "Standard + Home page")
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_plan_name(p jsonb) returns text
language sql immutable set search_path = public as $$
  select (case c->>'package' when 'premium' then 'Premium' when 'standard' then 'Standard' else 'Basic' end)
      || coalesce((select string_agg(' + ' || case e when 'subtitle' then 'Subtitle' when 'highlight' then 'Highlight' else 'Home page' end, '' order by e)
                     from jsonb_array_elements_text(c->'extras') e), '')
    from (select listing_plan_clean(coalesce(p, '{}'::jsonb)) c) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What a listing has: every plan paid for or given (fees and credits still standing) and the level its dealer
--    package covers it at now, together; null when nothing has been paid for or given
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_has(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb := null; f record; v_tier text;
begin
  for f in select plan from listing_fees where lot_id = p_lot and status = 'paid' order by id loop
    v := listing_plan_union(coalesce(v, '{"package": "basic", "extras": []}'::jsonb), coalesce(f.plan, '{"package": "basic", "extras": []}'::jsonb));
  end loop;
  select dealer_tier into v_tier from lots where id = p_lot;
  if v_tier is not null then v := listing_plan_union(coalesce(v, '{"package": "basic", "extras": []}'::jsonb), dealer_plan(v_tier)); end if;
  return v;
end $$;

-- What a listing shows, what it has, whether it shows more than it has (only once it's listed: a draft hasn't been paid
-- for yet), and the free promotions given it. Its seller's, staff's, or the server's.
create or replace function public.listing_entitled(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; v_has jsonb; v_shows jsonb;
begin
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  if auth.uid() is not null and auth.uid() is distinct from l.seller_id and not is_admin() then return null; end if;
  v_has := listing_has(p_lot);
  v_shows := listing_plan_clean(jsonb_build_object('package', l.package, 'extras', to_jsonb(coalesce(l.extras, '{}'::text[]))));
  return jsonb_build_object(
    'shows', v_shows, 'shows_name', listing_plan_name(v_shows),
    'has', v_has, 'has_name', case when v_has is not null then listing_plan_name(v_has) end,
    'beyond', l.status in ('scheduled', 'live') and (v_has is null
      or listing_plan_more(v_has->>'package', array(select jsonb_array_elements_text(v_has->'extras')), v_shows)),
    'given', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', listing_plan_name(f.plan), 'why', regexp_replace(coalesce(f.reason, ''), '^Given by Tyrebiter: ', ''),
        'value', f.amount, 'at', f.paid_at) order by f.id)
      from listing_fees f where f.lot_id = p_lot and f.given_by is not null and f.status = 'paid'), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The check: nothing live shows more than it has, and no store is on show past what's been paid for (its payments'
--    months, with the 3 days a card has to pay the next: record_store_payment()). How many of each, and the newest few.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.entitlement_check() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n_l int := 0; n_s int := 0; n_live int := 0; v_l jsonb := '[]'::jsonb; v_s jsonb := '[]'::jsonb;
begin
  if platform_mode() then
    with live as (
      select l.id, l.title, listing_entitled(l.id) e from lots l where l.seller_id is not null and l.status in ('scheduled', 'live')
    ), bad as (
      select live.*, row_number() over (order by id desc) rn from live where (e->>'beyond')::boolean
    )
    select (select count(*) from live), count(*),
           coalesce(jsonb_agg(jsonb_build_object('kind', 'listing', 'id', id, 'title', title, 'shows', e->>'shows_name', 'has', e->>'has_name') order by id desc) filter (where rn <= 5), '[]'::jsonb)
      into n_live, n_l, v_l from bad;
  end if;
  with paid as (
    select s.id, s.name, s.paid_until,
           (select max(coalesce(p.period_end, p.paid_at + interval '1 month')) + interval '3 days' from store_payments p where p.store_id = s.id and p.status = 'paid') covered
      from stores s where s.paid_until > now()
  ), bad as (
    select paid.*, row_number() over (order by id desc) rn from paid where covered is null or paid_until > covered + interval '1 minute'
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('kind', 'store', 'id', id, 'name', name, 'paid_until', paid_until, 'covered', covered) order by id desc) filter (where rn <= 5), '[]'::jsonb)
    into n_s, v_s from bad;
  return jsonb_build_object('listings', n_l, 'stores', n_s, 'live', n_live, 'examples', v_l || v_s);
end $$;

-- The check kept for Site health (health_marks 'entitlements'): the clock runs it each night
create or replace function public.entitlement_check_mark() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb := entitlement_check();
begin
  insert into health_marks (key, at, value) values ('entitlements', now(), v)
  on conflict (key) do update set at = excluded.at, value = excluded.value;
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. A free promotion: staff give a listing that isn't sold or taken down a package or extras on top of what it has (never
--    less than it shows), saying why. Worth what it would have cost on top of what's been paid for, so it's recorded as a
--    credit of that value and a later upgrade pays only the difference. A draft given one lists free. The seller is told.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_give_listing(p_lot bigint, p_plan jsonb, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_why text := left(btrim(coalesce(p_why, '')), 300); v_plan jsonb; v_band int; v_value numeric; v_id bigint;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'not_found'; end if;
  if not platform_mode() or l.seller_id is null or l.status not in ('draft', 'scheduled', 'live') then raise exception 'give_listing'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  -- the same lock a payment takes, so a dealer package's cover and a payment can't cross it
  perform pg_advisory_xact_lock(hashtext('dealer:' || l.seller_id::text));
  v_plan := listing_plan_union(listing_plan_union(coalesce(listing_has(p_lot), '{"package": "basic", "extras": []}'::jsonb),
              jsonb_build_object('package', l.package, 'extras', to_jsonb(coalesce(l.extras, '{}'::text[])))),
            listing_plan_clean(coalesce(p_plan, '{}'::jsonb)));
  v_band := listing_lot_band(p_lot);
  v_value := round(listing_price(v_plan, v_band) - listing_paid_value(p_lot), 2);
  if v_value <= 0 then raise exception 'give_nothing'; end if;
  insert into listing_fees (lot_id, seller_id, kind, amount, gst, reason, plan, given_by, created_by)
  values (p_lot, l.seller_id, 'credit', v_value, 0, 'Given by Tyrebiter: ' || v_why, v_plan || jsonb_build_object('band', v_band, 'given', true), auth.uid(), auth.uid())
  returning id into v_id;
  update lots set package = v_plan->>'package', extras = array(select jsonb_array_elements_text(v_plan->'extras')), updated_at = now()
   where id = p_lot;
  perform queue_notice(l.seller_id, 'account', 'A free promotion for your listing',
    'We''ve given your listing "' || l.title || '" ' || listing_plan_name(v_plan) || ', free: ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end
    || ' It has no cash value, and it lasts as long as the listing does.', '/sell/dashboard', 'given:' || v_id);
  return jsonb_build_object('ok', true, 'id', v_id, 'plan', v_plan, 'name', listing_plan_name(v_plan), 'value', v_value);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Staff's view of a listing (migration 58) with what it has: each fee row says whether it's a dealer package's cover
--    or a free promotion (and who gave it), and 'has' is listing_entitled()
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_listing(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l lots%rowtype; pr lot_private%rowtype;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  select * into l from lots where id = p_lot;
  if not found then return null; end if;
  select * into pr from lot_private where lot_id = p_lot;
  return jsonb_build_object(
    'lot', to_jsonb(l) - 'search',
    'private', jsonb_build_object('reserve_price', pr.reserve_price, 'withdrawn_reason', pr.withdrawn_reason,
      'withdrawn_by', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name) from profiles p where p.id = pr.withdrawn_by)),
    'seller', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
        'member_name', (select n.name from member_names n where n.user_id = p.id), 'authenticated_at', p.authenticated_at, 'suspended', p.suspended,
        'balance', (select coalesce(sum(e.amount), 0) from balance_entries e where e.user_id = p.id),
        'store', (select jsonb_build_object('slug', s.slug, 'name', s.name, 'status', s.status) from stores s where s.owner_id = p.id order by s.created_at desc limit 1),
        'listed_year', (select count(*) from lots x where x.seller_id = p.id and x.published_at > now() - interval '12 months'))
      from profiles p where p.id = l.seller_id),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', ph.id, 'path', ph.path, 'sort', ph.sort) order by ph.sort, ph.id) from lot_photos ph where ph.lot_id = p_lot), '[]'::jsonb),
    'fees', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'amount', f.amount, 'gst', f.gst, 'status', f.status, 'reason', f.reason,
        'plan', f.plan, 'paid_at', f.paid_at, 'refunded_at', f.refunded_at, 'dealer', f.dealer, 'given', f.given_by is not null,
        'given_by', (select jsonb_build_object('first_name', p.first_name, 'last_name', p.last_name) from profiles p where p.id = f.given_by),
        'paid_by', case when f.stripe_payment_intent like 'balance:%' then 'balance' when f.stripe_payment_intent is not null then 'card' end) order by f.paid_at, f.id)
      from listing_fees f where f.lot_id = p_lot), '[]'::jsonb),
    'balance', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'note', e.note, 'created_at', e.created_at) order by e.created_at, e.id)
      from balance_entries e where e.lot_id = p_lot), '[]'::jsonb),
    'bidders', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.bidder_id, 'max', m.max_amount, 'first_set_at', m.first_set_at,
        'first_name', p.first_name, 'last_name', p.last_name, 'mobile', p.mobile, 'email', p.email,
        'member_name', (select n.name from member_names n where n.user_id = m.bidder_id), 'leading', m.bidder_id = l.leader_id) order by m.max_amount desc, m.first_set_at)
      from max_bids m left join profiles p on p.id = m.bidder_id where m.lot_id = p_lot), '[]'::jsonb),
    'removed', coalesce((select jsonb_agg(jsonb_build_object('bidder', (select n.name from member_names n where n.user_id = r.bidder_id),
        'first_name', p.first_name, 'last_name', p.last_name, 'max', r.max_amount, 'reason', r.reason, 'created_at', r.created_at) order by r.created_at desc)
      from bid_removals r left join profiles p on p.id = r.bidder_id where r.lot_id = p_lot), '[]'::jsonb),
    'watchers', (select count(*) from watchlist w where w.lot_id = p_lot),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'question', q.question, 'answer', q.answer, 'status', q.status,
        'created_at', q.created_at, 'answered_at', q.answered_at, 'asker', (select n.name from member_names n where n.user_id = q.user_id)) order by q.created_at desc, q.id desc)
      from lot_questions q where q.lot_id = p_lot), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'type', r.type, 'details', r.details, 'status', r.status, 'created_at', r.created_at,
        'email', (select p.email from profiles p where p.id = r.user_id)) order by r.created_at desc, r.id desc)
      from reports r where r.lot_id = p_lot), '[]'::jsonb),
    'corrections', coalesce((select jsonb_agg(jsonb_build_object('label', c.label, 'before', c.before, 'after', c.after, 'created_at', c.created_at) order by c.created_at desc, c.id desc)
      from lot_corrections c where c.lot_id = p_lot), '[]'::jsonb),
    'sale', (select jsonb_build_object('id', i.id, 'ref', i.ref, 'status', i.status, 'price', i.price, 'sold_via', i.sold_via, 'created_at', i.created_at,
        'buyer_says_paid_at', i.buyer_says_paid_at, 'seller_paid_at', i.seller_paid_at,
        'buyer', (select jsonb_build_object('id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'email', p.email, 'mobile', p.mobile,
          'member_name', (select n.name from member_names n where n.user_id = p.id)) from profiles p where p.id = i.buyer_id))
      from invoices i where i.lot_id = p_lot order by i.created_at desc, i.id desc limit 1),
    'problems', coalesce((select jsonb_agg(jsonb_build_object('id', sp.id, 'reason', sp.reason, 'note', sp.note, 'status', sp.status, 'created_at', sp.created_at,
        'decision_note', sp.decision_note) order by sp.created_at desc, sp.id desc) from sale_problems sp where sp.lot_id = p_lot), '[]'::jsonb),
    -- what it has, against what it shows, and the free promotions given it (migration 83)
    'has', listing_entitled(p_lot));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.listing_plan_name(jsonb) from public, anon;
revoke all on function public.listing_has(bigint) from public, anon, authenticated;
revoke all on function public.listing_entitled(bigint) from public, anon;
revoke all on function public.entitlement_check() from public, anon, authenticated;
revoke all on function public.entitlement_check_mark() from public, anon, authenticated;
revoke all on function public.admin_give_listing(bigint, jsonb, text) from public, anon;
revoke all on function public.admin_listing(bigint) from public, anon;
grant execute on function public.listing_plan_name(jsonb) to authenticated, service_role;
grant execute on function public.listing_has(bigint) to service_role;
grant execute on function public.listing_entitled(bigint) to authenticated, service_role;
grant execute on function public.entitlement_check() to service_role;
grant execute on function public.entitlement_check_mark() to service_role;
grant execute on function public.admin_give_listing(bigint, jsonb, text) to authenticated, service_role;
grant execute on function public.admin_listing(bigint) to authenticated, service_role;
