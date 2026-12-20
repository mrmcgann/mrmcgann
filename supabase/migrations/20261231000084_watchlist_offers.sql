-- =====================================================================================================================
-- Migration 84: watchlist offers (register section 38; docs/ecosystem-plan.md, stage 2)
--
-- Rory (21 December 2026, "Next" after entitlements): Trade Me Motors' Watchlist Activator, which comes with its Premium
-- and Ultimate dealer packages. A dealer sends everyone watching one of its vehicles a time-limited offer, by email: a
-- dollar-off discount, or something extra (up to 50 characters: "Free WOF and a full tank of petrol"). Once it's sent it
-- can't be changed or taken back; it has to be honoured as described; it has no links, email addresses or phone
-- numbers, and its buyers take it up through the listing's own enquiry button. So here:
--  - a business with a Premium or Ultimate dealer package, its store on show, sends an offer on one of its live
--    asking-price listings to the members watching it (never the business's own team), for the rest of today and 1 to 7
--    more days on the listing's own clock; one a listing every 7 days;
--  - it's an alert the member can turn off (kind watch_offer, email only, with the unsubscribe link), and it shows on
--    the listing to the members who got it until it ends, or the listing comes down, or the asking price goes below it;
--  - the business sees how many it went to and the leads while it ran, never who; who got one is kept only to show it
--    to them, and taken out 30 days after it ends.
-- Everything is read and written through the functions below, as a member of the business with the inbox's right.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The offers, and who got each
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.watch_offers (
  id bigint generated always as identity primary key,
  lot_id bigint not null references public.lots(id) on delete cascade,
  store_id bigint not null references public.stores(id) on delete cascade,
  kind text not null check (kind in ('discount', 'extra')),
  amount integer check (amount is null or amount > 0),          -- dollars off (a discount)
  price numeric(12, 2),                                          -- what it's offered for (a discount)
  was numeric(12, 2) not null,                                   -- the asking price when it was sent
  extra text check (extra is null or char_length(extra) between 3 and 50),
  last_day date not null,                                        -- on the listing's own clock
  ends_at timestamptz not null,                                  -- the start of the day after its last day there
  state text,
  sent_at timestamptz not null default now(),
  sent_by uuid references public.profiles(id) on delete set null,
  sent_to integer not null default 0,
  constraint watch_offers_what check ((kind = 'discount' and amount is not null and price is not null and extra is null)
    or (kind = 'extra' and amount is null and price is null and extra is not null))
);
create index if not exists watch_offers_lot on public.watch_offers (lot_id, sent_at desc);
create index if not exists watch_offers_store on public.watch_offers (store_id, sent_at desc);
alter table public.watch_offers enable row level security;
-- no policies: only the functions below read and write it
revoke all on public.watch_offers from public, anon, authenticated;
grant select, insert, update, delete on public.watch_offers to service_role;

create table if not exists public.watch_offer_recipients (
  offer_id bigint not null references public.watch_offers(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (offer_id, user_id)
);
create index if not exists watch_offer_recipients_user on public.watch_offer_recipients (user_id);
alter table public.watch_offer_recipients enable row level security;
revoke all on public.watch_offer_recipients from public, anon, authenticated;
grant select, insert, update, delete on public.watch_offer_recipients to service_role;

-- What the business's team did, now with an offer sent
alter table public.store_activity drop constraint if exists store_activity_action_check;
alter table public.store_activity add constraint store_activity_action_check check (action in ('invite', 'invite_again', 'invite_cancel', 'join',
  'decline', 'role', 'remove', 'leave', 'lead', 'answer', 'forms', 'stock_file', 'stock_settings', 'feed_key', 'feed_key_remove',
  'api_connect', 'api_disconnect', 'offer'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The pieces: who an offer goes to, the package that includes it, and an offer in words
-- ---------------------------------------------------------------------------------------------------------------------
-- The members watching a listing who'd get an offer on it: never its seller or their business's team, nor an account
-- that's suspended or deleted.
create or replace function public.watch_offer_audience(p_lot bigint) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(w.user_id order by w.created_at, w.user_id), '{}')
    from watchlist w join lots l on l.id = w.lot_id join profiles pr on pr.id = w.user_id
   where w.lot_id = p_lot and w.user_id is distinct from l.seller_id and not pr.suspended and pr.deleted_at is null
     and not exists (select 1 from stores s join store_team t on t.store_id = s.id
                      where s.owner_id = l.seller_id and t.user_id = w.user_id and t.status = 'active')
$$;

-- The dealer packages that include watchlist offers, as Trade Me's Premium and Ultimate include its Watchlist Activator.
create or replace function public.watch_offer_levels() returns text[]
language sql immutable as $$ select array['premium', 'ultimate'] $$;

-- An offer in words, as the email and the notification say it.
create or replace function public.watch_offer_text(p_store text, p_kind text, p_price numeric, p_was numeric, p_extra text,
  p_last_day date, p_state text) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'what', case when p_kind = 'discount' then '$' || to_char(p_was - p_price, 'FM999,999,990') || ' off'
                 else '"' || p_extra || '"' end,
    'body', case when p_kind = 'discount'
        then p_store || ' is offering it to you for $' || to_char(p_price, 'FM999,999,990') || ', $' || to_char(p_was - p_price, 'FM999,999,990')
          || ' off its asking price of $' || to_char(p_was, 'FM999,999,990') || ', until the end of ' || to_char(p_last_day, 'FMDay FMDD FMMonth')
          || ' (' || state_zone_name(p_state) || ' time).'
        else p_store || ' is offering you something extra with it, at its asking price of $' || to_char(p_was, 'FM999,999,990') || ': "' || p_extra
          || '". It''s on until the end of ' || to_char(p_last_day, 'FMDay FMDD FMMonth') || ' (' || state_zone_name(p_state) || ' time).' end
      || ' It''s for the members watching this listing, and it ends early if the listing comes down. To take it up, contact '
      || p_store || ' from the listing before then.')
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Sending one: checked first with p_dry (nothing changes; what it would say, and to how many), then sent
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
-- 4. The business's page: its live asking-price listings (how many are watching, an offer running, when the next can
--    go) and the offers it sent in the last 90 days (how many each went to and the leads while it ran, never who)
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
    'can', coalesce(p.plan, 'store') = any (watch_offer_levels()) and store_live(s),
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. A member's own offer on a listing: while it runs and the listing is live, and (a discount) still below the asking
--    price; on the listing's member side (my_lot_state()) as watch_offer
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_watch_offer(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'store', s.name, 'slug', s.slug, 'kind', o.kind, 'price', o.price, 'was', o.was,
      'asking', l.asking_price, 'extra', o.extra, 'last_day', o.last_day, 'ends_at', o.ends_at, 'state', o.state)
    from watch_offer_recipients r join watch_offers o on o.id = r.offer_id join lots l on l.id = o.lot_id join stores s on s.id = o.store_id
   where r.user_id = auth.uid() and o.lot_id = p_lot and o.ends_at > now() and l.status = 'live'
     and (o.kind = 'extra' or o.price < l.asking_price)
   order by o.sent_at desc
   limit 1
$$;

create or replace function public.my_lot_state(p_lot bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'my_max', (select max_amount from max_bids where lot_id = p_lot and bidder_id = auth.uid()),
    'is_leader', (select leader_id = auth.uid() from lots where id = p_lot),
    'is_seller', (select seller_id = auth.uid() from lots where id = p_lot),
    'watched', exists (select 1 from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'remind_hours', (select case when remind then remind_hours end from watchlist where user_id = auth.uid() and lot_id = p_lot),
    'favourite_seller', exists (select 1 from favourite_sellers f join lots l on l.seller_id = f.seller_id where l.id = p_lot and f.user_id = auth.uid()),
    'invoice_id', (select id from invoices where lot_id = p_lot and buyer_id = auth.uid() and status <> 'cancelled' limit 1),
    'last_offer', (select jsonb_build_object('amount', amount, 'status', status) from offers where lot_id = p_lot and user_id = auth.uid() order by created_at desc limit 1),
    'inspection', (select jsonb_build_object('day', preferred_day, 'time', preferred_time, 'status', status) from inspections
                    where lot_id = p_lot and user_id = auth.uid() and status <> 'cancelled' limit 1),
    'questions', (select coalesce(jsonb_agg(jsonb_build_object('question', question, 'answer', answer, 'status', status) order by created_at), '[]')
                    from lot_questions where lot_id = p_lot and user_id = auth.uid()),
    -- a business's offer to the members watching it (migration 84)
    'watch_offer', lot_watch_offer(p_lot))
  where auth.uid() is not null;
$$;

-- What each role can use (dealer_role_can(), word for word with TEAM_ROLES in src/lib/teamWords.ts): a sales member and
-- a manager send the offers, as they answer the inbox
create or replace function public.dealer_role_can(p_role text) returns text
language sql immutable set search_path = public as $$
  select case p_role
    when 'owner' then 'everything, with the store page, the package and paying for it'
    when 'manager' then 'everything on the dealer dashboard: the inbox, watchlist offers, stock uploads, the enquiry forms and the team'
    when 'sales' then 'the dashboard and reports, the inbox (the emails and questions buyers send) and watchlist offers'
    when 'stock' then 'the dashboard and reports, and stock uploads'
    else '' end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. An offer comes by email only, the way Trade Me sends them: never a push
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.push_wanted(p_notify jsonb, p_kind text) returns boolean
language sql immutable as $$
  select case when p_kind in ('account', 'won', 'seller') then true
              when p_kind = 'watch_offer' then false
              when p_kind in ('marketing', 'insights') then coalesce((p_notify -> p_kind ->> 'push')::boolean, false)
              else coalesce((p_notify -> p_kind ->> 'push')::boolean, true) end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Tidying: who got an offer is kept only to show it to them, so it goes 30 days after the offer ends; the offers
--    themselves (counts only) after a year. The API's clock runs it each night.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.watch_offers_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_r int; n_o int;
begin
  delete from watch_offer_recipients r using watch_offers o where o.id = r.offer_id and o.ends_at < now() - interval '30 days';
  get diagnostics n_r = row_count;
  delete from watch_offers where sent_at < now() - interval '12 months';
  get diagnostics n_o = row_count;
  return jsonb_build_object('recipients', n_r, 'offers', n_o);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.watch_offer_audience(bigint) from public, anon, authenticated;
revoke all on function public.watch_offer_levels() from public, anon;
revoke all on function public.watch_offer_text(text, text, numeric, numeric, text, date, text) from public, anon, authenticated;
revoke all on function public.watch_offer_send(bigint, text, numeric, text, int, boolean) from public, anon;
revoke all on function public.dealer_offers() from public, anon;
revoke all on function public.lot_watch_offer(bigint) from public, anon;
revoke all on function public.my_lot_state(bigint) from public, anon;
revoke all on function public.watch_offers_prune() from public, anon, authenticated;
grant execute on function public.watch_offer_audience(bigint) to service_role;
grant execute on function public.watch_offer_levels() to authenticated, service_role;
grant execute on function public.watch_offer_text(text, text, numeric, numeric, text, date, text) to service_role;
grant execute on function public.watch_offer_send(bigint, text, numeric, text, int, boolean) to authenticated, service_role;
grant execute on function public.dealer_offers() to authenticated, service_role;
grant execute on function public.lot_watch_offer(bigint) to authenticated, service_role;
grant execute on function public.my_lot_state(bigint) to authenticated, service_role;
grant execute on function public.watch_offers_prune() to service_role;
