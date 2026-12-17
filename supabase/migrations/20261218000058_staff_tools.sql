-- The staff tools' last pieces, the marketplace's way (Rory, 18 December 2026; register section 27), so the new stack
-- never writes to the database from a browser (docs/rebuild-plan.md, phase 1):
--  1. Taking down a listing, telling the seller why and the bidders that nothing was sold (the terms: "we take down a
--     listing that breaks these terms, telling the seller why"; the seller terms: "tell us at once so we can take it
--     down and tell the bidders"). A taken-down listing keeps its fee unless we refund it (3).
--  2. Correcting an open listing on the seller's word once it has bids (the seller terms: "if anything else changes
--     before it sells, tell us straight away and we correct the listing"): the details only, never its category, state,
--     prices or close, and the change is shown and sent to bidders and watchers as any change is (lot_corrections_log).
--  3. A refunded listing fee goes back on the seller's balance (the terms: "When we refund a fee, it goes back on your
--     balance"): admin_refund_listing_fee marked the fee refunded and credited nothing.
--  4. Staff removing a bidder's bids speaks of a listing in the marketplace (it said "this vehicle").
--  5. The data for the staff's pages, built here so the website and the API show the same: the admin home's numbers
--     (admin_today), finding listings (admin_listings) and one listing (admin_listing).
--  6. The spreadsheets: partner leads (admin_leads_csv) and a marketplace seller's own listings (my_listings_report:
--     the agent model's report spoke of payouts, a seller fee and paying a lender, none of which the marketplace has).
--  7. What the sitemap lists (sitemap_rows), for the website and for the new website's server through the API.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Taking down a listing
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.lots add column if not exists withdrawn_at timestamptz;
alter table public.lot_private add column if not exists withdrawn_by uuid references public.profiles(id) on delete set null;
alter table public.lot_private add column if not exists withdrawn_reason text check (char_length(withdrawn_reason) <= 500);

create or replace function public.admin_withdraw_listing(p_lot bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_bidders uuid[];
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_reason) < 5 then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status = 'sold' then raise exception 'listing_sold'; end if;
  if l.status = 'cancelled' then raise exception 'listing_withdrawn'; end if;
  select coalesce(array_agg(distinct bidder_id), '{}') into v_bidders from max_bids where lot_id = p_lot;
  -- nothing is sold: open offers lapse, and its bids stay only as a record
  update offers set status = 'lapsed', decided_at = now() where lot_id = p_lot and status = 'pending';
  update lots set status = 'cancelled', withdrawn_at = now(), updated_at = now() where id = p_lot;
  insert into lot_private (lot_id, withdrawn_by, withdrawn_reason) values (p_lot, auth.uid(), v_reason)
  on conflict (lot_id) do update set withdrawn_by = excluded.withdrawn_by, withdrawn_reason = excluded.withdrawn_reason;
  if l.seller_id is not null then
    perform queue_notice(l.seller_id, 'account', 'We''ve taken down your listing: ' || l.title,
      'We''ve taken down your listing #' || p_lot || '. Why: ' || v_reason || case when v_reason ~ '[.!?]$' then '' else '.' end
      || case when cardinality(v_bidders) > 0 then ' Its bids are cancelled and the bidders have been told.' else '' end
      || ' If you have a question about it, contact us.', '/sell/dashboard', 'withdrawn:' || p_lot);
  end if;
  if cardinality(v_bidders) > 0 then
    perform queue_notice_many(v_bidders, 'account', 'A listing you bid on was taken down: ' || l.title,
      'We''ve taken this listing down, so your bid is cancelled and nothing was sold.', '/lot/' || p_lot, 'withdrawn-bid:' || p_lot);
  end if;
  return jsonb_build_object('status', 'cancelled', 'was', l.status, 'bidders', cardinality(v_bidders));
end $$;
revoke all on function public.admin_withdraw_listing(bigint, text) from public, anon;
grant execute on function public.admin_withdraw_listing(bigint, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Correcting an open listing on the seller's word (its details only; the website and the API check them with List an
--    item's own rules first: stepProblem("details") and listingRow() in src/lib/listItem.ts)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_correct_listing(p_lot bigint, p_row jsonb, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_new lots%rowtype; v_fields jsonb; v_note text := btrim(coalesce(p_note, '')); v_ends timestamptz;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- the marketplace's own listings (the agent model's are changed in the listing editor)
  if coalesce(l.fees->>'pay_mode', '') <> 'direct' then raise exception 'not_market'; end if;
  if l.status not in ('live', 'referred', 'offers') then raise exception 'correct_closed'; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_fields from jsonb_each(coalesce(p_row, '{}'::jsonb))
   where key in ('title', 'subtitle', 'take', 'condition', 'make', 'model', 'variant', 'year', 'odometer', 'hours', 'transmission', 'fuel',
                 'colour', 'engine_cc', 'gvm_kg', 'berths', 'length_m', 'lams', 'registration', 'rego_plate', 'rego_state', 'rego_expiry',
                 'suburb', 'postcode');
  v_new := jsonb_populate_record(l, v_fields);
  -- a key fact that changes is shown on the listing, sent to bidders and watchers, and keeps 24 hours of bidding
  -- (lot_corrections_log)
  update lots set title = v_new.title, subtitle = v_new.subtitle, take = v_new.take, condition = v_new.condition, make = v_new.make,
      model = v_new.model, variant = v_new.variant, year = v_new.year, odometer = v_new.odometer, hours = v_new.hours,
      transmission = v_new.transmission, fuel = v_new.fuel, colour = v_new.colour, engine_cc = v_new.engine_cc, gvm_kg = v_new.gvm_kg,
      berths = v_new.berths, length_m = v_new.length_m, lams = v_new.lams, registration = v_new.registration, rego_plate = v_new.rego_plate,
      rego_state = v_new.rego_state, rego_expiry = v_new.rego_expiry, suburb = v_new.suburb, postcode = v_new.postcode, updated_at = now()
   where id = p_lot
   returning ends_at into v_ends;
  return jsonb_build_object('ok', true, 'ends_at', v_ends, 'extended', v_ends is distinct from l.ends_at);
end $$;
revoke all on function public.admin_correct_listing(bigint, jsonb, text) from public, anon;
grant execute on function public.admin_correct_listing(bigint, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A refunded listing fee goes back on the seller's balance, and they're told
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists public.admin_refund_listing_fee(bigint, text);
create function public.admin_refund_listing_fee(p_lot bigint, p_reason text) returns numeric
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_total numeric;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_reason) < 5 then raise exception 'reason_needed'; end if;
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  -- a listing that went live (and stayed up) had what it paid for
  if l.status not in ('draft', 'scheduled', 'cancelled') then raise exception 'refund_live'; end if;
  with r as (
    update listing_fees set status = 'refunded', refunded_at = now(), reason = v_reason
     where lot_id = p_lot and status = 'paid' and kind = 'fee' and amount > 0
    returning seller_id, amount
  ), e as (
    insert into balance_entries (user_id, kind, amount, lot_id, note, created_by)
    select seller_id, 'refund', amount, p_lot, left('Listing fee refunded: ' || l.title, 300), auth.uid() from r
    returning user_id, amount
  )
  select sum(amount) into v_total from e;
  if v_total is null then raise exception 'nothing_to_refund'; end if;
  perform queue_notice(l.seller_id, 'account', 'We''ve refunded your listing fee',
    'We''ve put $' || to_char(v_total, 'FM999,999,990.00') || ' back on your Tyrebiter balance for listing #' || p_lot || ' (' || l.title || '). Why: '
    || v_reason || case when v_reason ~ '[.!?]$' then '' else '.' end, '/account/balance', 'fee-refund:' || p_lot || ':' || floor(extract(epoch from now()))::bigint);
  return v_total;
end $$;
revoke all on function public.admin_refund_listing_fee(bigint, text) from public, anon;
grant execute on function public.admin_refund_listing_fee(bigint, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Removing a bidder's bids: a listing in the marketplace (migration 22's sum, unchanged)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.remove_bids_core(p_lot bigint, p_user uuid, p_reason text, p_by uuid, p_notify boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; pr lot_private%rowtype; v_max numeric; v_new numeric; v_old_leader uuid;
  v_top uuid; v_top_max numeric; v_top_at timestamptz; v_sec uuid; v_sec_max numeric;
begin
  select * into l from lots where id = p_lot for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status <> 'live' then raise exception 'not_live:bids can only be removed while bidding is open'; end if;
  select * into pr from lot_private where lot_id = p_lot for update;
  select max_amount into v_max from max_bids where lot_id = p_lot and bidder_id = p_user;
  if v_max is null and not exists (select 1 from bids where lot_id = p_lot and bidder_id = p_user) then raise exception 'no_bids'; end if;
  v_old_leader := l.leader_id;

  delete from bids where lot_id = p_lot and bidder_id = p_user;
  delete from max_bids where lot_id = p_lot and bidder_id = p_user;
  insert into bid_removals (lot_id, bidder_id, max_amount, reason, removed_by) values (p_lot, p_user, v_max, left(trim(p_reason), 500), p_by);

  select bidder_id, max_amount, first_set_at into v_top, v_top_max, v_top_at from max_bids where lot_id = p_lot
    order by max_amount desc, first_set_at asc limit 1;
  if v_top is not null then
    select bidder_id, max_amount into v_sec, v_sec_max from max_bids where lot_id = p_lot and bidder_id <> v_top
      order by max_amount desc, first_set_at asc limit 1;
  end if;
  if v_top is null then
    delete from bids where lot_id = p_lot;
    update lot_private set leader_max = null, leader_max_at = null where lot_id = p_lot;
    update lots set current_bid = 0, bid_count = 0, leader_id = null, reserve_met = (pr.reserve_price is null), updated_at = now() where id = p_lot;
    v_new := 0;
  else
    v_new := case when v_sec is null then l.start_price else least(v_top_max, v_sec_max + bid_increment(v_sec_max)) end;
    if pr.reserve_price is not null and v_top_max >= pr.reserve_price then v_new := greatest(v_new, pr.reserve_price); end if;
    v_new := least(v_new, v_top_max);
    -- bids placed in answer to the removed bidder go; the leader's bid at the new price stays
    delete from bids where lot_id = p_lot and amount > v_new;
    if not exists (select 1 from bids where lot_id = p_lot and bidder_id = v_top and amount = v_new) then
      insert into bids (lot_id, bidder_id, amount, is_auto) values (p_lot, v_top, v_new, true);
    end if;
    update lot_private set leader_max = v_top_max, leader_max_at = v_top_at where lot_id = p_lot;
    update lots set current_bid = v_new, bid_count = (select count(*) from bids where lot_id = p_lot), leader_id = v_top,
      reserve_met = (pr.reserve_price is null or v_new >= pr.reserve_price), updated_at = now() where id = p_lot;
  end if;

  if p_notify then
    perform queue_notice(p_user, 'account', 'Your bids on the ' || l.title || ' were cancelled',
      case when coalesce(l.fees->>'pay_mode', '') = 'direct' then 'We''ve cancelled your bids on this listing. Reason: '
           else 'We''ve cancelled your bids on this vehicle. Reason: ' end || left(trim(p_reason), 200),
      '/lot/' || p_lot, 'bid-removed:' || p_lot || ':' || p_user);
  end if;
  if v_top is not null and v_top is distinct from v_old_leader then
    perform queue_notice(v_top, 'account', 'You''re the highest bidder again on the ' || l.title,
      'Another bidder''s bids were withdrawn, so you''re in front at $' || to_char(v_new, 'FM999,999,990') || '.', '/lot/' || p_lot,
      'lead-restored:' || p_lot || ':' || v_top || ':' || floor(extract(epoch from now()))::bigint);
  end if;
  return jsonb_build_object('current_bid', v_new, 'leader_changed', v_top is distinct from v_old_leader);
end $$;
revoke execute on function public.remove_bids_core(bigint, uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.remove_bids_core(bigint, uuid, text, uuid, boolean) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The staff's pages
-- ---------------------------------------------------------------------------------------------------------------------
-- The admin home: what's waiting on the team, and the latest marketplace sales
create or replace function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'live', (select count(*) from lots where status = 'live'),
    'closing', (select count(*) from lots where status = 'live' and ends_at >= now() and ends_at <= now() + interval '24 hours'),
    'listed', (select count(*) from lots where published_at > now() - interval '24 hours'),
    'joined', (select count(*) from profiles where created_at > now() - interval '24 hours'),
    'topups', (select count(*) from balance_topups where status = 'pending' and method <> 'card' and created_at > now() - interval '14 days'),
    'withdrawals', (select count(*) from balance_withdrawals where status = 'requested'),
    'sales_problems', (select count(*) from sale_problems where status = 'open'),
    'reports', (select count(*) from reports where status = 'open'),
    'feedback', (select count(*) from member_feedback where reported_at is not null and report_done_at is null),
    'licences', (select count(*) from stores s join store_private p on p.store_id = s.id
                  where s.status <> 'suspended' and p.dealer_licence is not null and p.licence_checked_at is null),
    'messages', (select count(*) from contact_messages where status = 'new'),
    'leads', (select count(*) from partner_leads where status in ('new', 'sent')),
    'sales', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
        select i.id, i.ref, i.price, i.status, i.created_at, i.buyer_says_paid_at, i.seller_paid_at, i.lot_id, l.title
          from invoices i join lots l on l.id = i.lot_id
         where i.pay_method = 'direct' order by i.created_at desc, i.id desc limit 8) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_today() from public, anon;
grant execute on function public.admin_today() to authenticated, service_role;

-- Finding listings: by number ("10432" or "#10432"), words in the title, or the seller's member name or email; newest first
create or replace function public.admin_listings(p_q text default '', p_status text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_q text := left(btrim(coalesce(p_q, '')), 100); v_status text := coalesce(p_status, ''); v_id bigint; v_like text;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if v_q ~ '^#?[0-9]{1,15}$' then v_id := ltrim(v_q, '#')::bigint; end if;
  -- the words as typed: % and _ are themselves
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return jsonb_build_object('q', v_q, 'status', v_status, 'rows', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
    select l.id, l.title, l.category, l.kind, l.status, l.state, l.suburb, l.start_price, l.buy_now_price, l.current_bid, l.bid_count,
           l.has_reserve, l.reserve_met, l.ends_at, l.published_at, l.created_at, l.package, l.sold_price, l.withdrawn_at, l.seller_id, l.cover_path,
           (select n.name from member_names n where n.user_id = l.seller_id) seller_name,
           (select p.email from profiles p where p.id = l.seller_id) seller_email,
           (select count(*) from reports r where r.lot_id = l.id and r.status = 'open') reports_open
      from lots l
     where (v_status = '' or l.status = v_status)
       and (v_q = '' or l.id = v_id or l.title ilike v_like
            or l.seller_id in (select n.user_id from member_names n where n.name ilike v_like
                               union all select p.id from profiles p where p.email ilike v_like))
     order by l.created_at desc, l.id desc limit 200) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_listings(text, text) from public, anon;
grant execute on function public.admin_listings(text, text) to authenticated, service_role;

-- One listing as staff see it: the listing, its reserve and why it was taken down, the seller, its photos, the fees it
-- paid and what came off or went back on the balance for it, its bidders (and anyone removed), watchers, questions,
-- reports, the changes shown on it, and its sale (null: no such listing)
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
        'plan', f.plan, 'paid_at', f.paid_at, 'refunded_at', f.refunded_at,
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
        'decision_note', sp.decision_note) order by sp.created_at desc, sp.id desc) from sale_problems sp where sp.lot_id = p_lot), '[]'::jsonb));
end $$;
revoke all on function public.admin_listing(bigint) from public, anon;
grant execute on function public.admin_listing(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The spreadsheets (every cell as text, so both websites and the API write the same file; src/lib/csv.ts toCsv)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_leads_csv(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'name', 'tyrebiter-leads-' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD') || '.csv',
    'head', jsonb_build_array('ref', 'created_at', 'partner', 'kind', 'status', 'name', 'email', 'phone', 'postcode', 'lot_id', 'details', 'price', 'revenue', 'sent_at'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(x.ref, to_jsonb(x.created_at) #>> '{}', (select p.name from partners p where p.id = x.partner_id), x.kind, x.status,
        x.name, x.email, x.phone, x.postcode, x.lot_id::text, x.details::text, trim_scale(x.price)::text, trim_scale(x.revenue)::text, to_jsonb(x.sent_at) #>> '{}')
        order by x.created_at desc, x.id desc)
      from (select * from partner_leads where coalesce(p_kind, '') not in ('finance', 'insurance', 'inspection') or kind = p_kind
             order by created_at desc, id desc limit 10000) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_leads_csv(text) from public, anon;
grant execute on function public.admin_leads_csv(text) to authenticated, service_role;

-- A marketplace seller's own listings: how each went, on its own clock, and the fees it paid
create or replace function public.my_listings_report() returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object(
    'name', 'tyrebiter-my-listings.csv',
    'head', jsonb_build_array('Listing', 'Title', 'Status', 'Bids', 'Highest bid', 'Sold for', 'How it sold', 'Closes', 'Time zone', 'Views',
                              'Listing fees', 'Refunded', 'Success fee'),
    'rows', coalesce((select jsonb_agg(jsonb_build_array(
        l.id::text, l.title,
        case l.status when 'draft' then 'Draft' when 'scheduled' then 'Scheduled' when 'live' then 'Live' when 'referred' then 'Waiting on your decision'
          when 'offers' then 'Taking offers' when 'sold' then 'Sold' when 'passed' then 'Didn''t sell'
          else case when l.withdrawn_at is not null then 'Taken down' else 'Cancelled' end end,
        l.bid_count::text, case when l.bid_count > 0 then trim_scale(l.current_bid)::text end, trim_scale(l.sold_price)::text,
        case l.sold_via when 'auction' then 'Auction' when 'buy_now' then 'Buy Now' when 'offer' then 'Offer' when 'referral' then 'You accepted the highest bid'
          when 'after_auction' then 'After the auction' end,
        to_char(l.ends_at at time zone state_tz(l.state), 'YYYY-MM-DD HH24:MI'), split_part(state_tz(l.state), '/', 2), l.views::text,
        (select trim_scale(sum(f.amount))::text from listing_fees f where f.lot_id = l.id and f.kind = 'fee'),
        (select trim_scale(sum(f.amount))::text from listing_fees f where f.lot_id = l.id and f.kind = 'fee' and f.status = 'refunded'),
        (select trim_scale(-sum(e.amount))::text from balance_entries e
          where e.lot_id = l.id and e.user_id = v_uid and (e.kind = 'success_fee' or (e.kind = 'refund' and e.invoice_id is not null))))
        order by l.created_at desc, l.id desc)
      from lots l where l.seller_id = v_uid), '[]'::jsonb));
end $$;
revoke all on function public.my_listings_report() from public, anon;
grant execute on function public.my_listings_report() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. What the sitemap lists: every listing that's open or sold in the last p_sold_days (newest first, at most 45,000),
--    and every live store. Public data only, read as whoever asks (src/lib/sitemap.ts turns it into the sitemap).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.sitemap_rows(p_sold_days int default 548) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'updated_at', l.updated_at, 'status', l.status, 'category', l.category,
        'state', l.state, 'cover_path', l.cover_path) order by l.id desc)
      from (select id, updated_at, status, category, state, cover_path from lots
             where status in ('live', 'offers', 'referred') or (status = 'sold' and ends_at >= now() - make_interval(days => greatest(coalesce(p_sold_days, 548), 0)))
             order by id desc limit 45000) l), '[]'::jsonb),
    'stores', coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'updated_at', s.updated_at) order by s.slug)
      from stores s where store_live(s)), '[]'::jsonb))
$$;
revoke all on function public.sitemap_rows(int) from public;
grant execute on function public.sitemap_rows(int) to anon, authenticated, service_role;
