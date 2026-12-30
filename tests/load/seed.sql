-- A made-up Tyrebiter at full size, for the stress test (build.mjs runs it a step at a time, with the words in double
-- braces filled in there). Every name, number and price is invented. The rows are written as they'd be once their
-- triggers had run, with the triggers off, so hundreds of thousands of listings take minutes; everything the test does
-- afterwards goes through the real functions, triggers and rules.

--# quick writing, the same every time
set session_replication_role = replica;
set synchronous_commit = off;
select setseed(0.4242);

--# places: four thousand suburbs, about as many in each state as people live there
create temp table pl as
select (row_number() over (order by md5(name || postcode || state)) - 1)::int n, name, state, postcode, lat, lng, district from (
  select *, row_number() over (partition by state order by md5(postcode || name)) k from places where not po) x
 where k <= case state when 'NSW' then 1270 when 'VIC' then 1040 when 'QLD' then 830 when 'WA' then 430 when 'SA' then 270 when 'TAS' then 80 when 'ACT' then 50 else 30 end;
create index on pl (n);

--# members
insert into auth.users (id, email, email_confirmed_at, last_sign_in_at)
select md5('u' || i)::uuid, 'u' || i || '@load.test', now() - interval '1 day', now() - interval '1 day' from generate_series(1, {{USERS}}) i;

--# their profiles
insert into profiles (id, email, first_name, last_name, dob, mobile, mobile_verified, street, suburb, state, postcode, details_done,
  terms_accepted_at, terms_version, created_at, authenticated_at, membership, business_since, company_name, abn, deposit_ref, bpay_crn)
select md5('u' || i)::uuid, 'u' || i || '@load.test',
  (array['Amy','Ben','Chloe','Dan','Emma','Finn','Grace','Harry','Isla','Jack','Kate','Liam','Mia','Noah','Olive','Pete'])[1 + i % 16],
  (array['Smith','Jones','Williams','Brown','Wilson','Taylor','Nguyen','Kelly','Martin','White','Singh','Walker','Chen','Ryan'])[1 + (i / 16) % 14],
  date '1955-01-01' + (i % 18000), '04' || lpad((i % 100000000)::text, 8, '0'), i <= {{BUYERS}},
  (1 + i % 400) || ' Main St', pl.name, pl.state, pl.postcode, i <= {{BUYERS}},
  now() - (i % 700) * interval '1 day', {{TERMS}}, now() - (i % 700) * interval '1 day',
  case when i <= {{BUYERS}} then now() - (i % 700) * interval '1 day' end,
  case when i <= {{STORES}} then 'business' else 'personal' end, case when i <= {{STORES}} then now() - interval '300 days' end,
  case when i <= {{STORES}} then 'Load Motors ' || i end, case when i <= {{STORES}} then '51824753556' end,
  'LT' || lpad(i::text, 8, '0'), null
from generate_series(1, {{USERS}}) i join pl on pl.n = (i::bigint * 104729) % (select count(*) from pl);

--# the names members go by
insert into member_names (user_id, name) select md5('u' || i)::uuid, 'driver' || i from generate_series(1, {{USERS}}) i;

--# a $20 top-up each for those who can buy
insert into balance_topups (id, user_id, amount, fee, total, method, status, reference, provider_ref, created_at, paid_at) overriding system value
select 5000000 + i, md5('u' || i)::uuid, 20, 1, 21, 'card', 'paid', 'TU' || lpad((5000000 + i)::text, 7, '0'), 'pi_load_' || i,
  now() - (i % 700) * interval '1 day', now() - (i % 700) * interval '1 day' from generate_series(1, {{BUYERS}}) i;
insert into balance_entries (user_id, kind, amount, topup_id, created_at)
select user_id, 'topup', amount, id, paid_at from balance_topups where id > 5000000;

--# businesses with a store on show
insert into stores (id, owner_id, slug, name, tagline, colour, phone, street, suburb, state, postcode, abn, status, paid_until, approval, asked_at, decided_at, created_at, lat, lng) overriding system value
select 5000 + i, md5('u' || i)::uuid, 'load-motors-' || i, 'Load Motors ' || i, 'Good vehicles, fair prices', '#1D1D1F', '0730000000', (1 + i % 400) || ' Main St', pl.name, pl.state, pl.postcode,
  '51824753556', 'active', now() + interval '20 days', 'approved', now() - interval '300 days', now() - interval '299 days', now() - interval '300 days', pl.lat, pl.lng
from generate_series(1, {{STORES}}) i join pl on pl.n = (i * 37) % (select count(*) from pl);
insert into store_private (store_id, plan, listing_limit, stripe_subscription)
select 5000 + i, plan, case when plan <> 'store' then 500 end, 'sub_load_' || i
  from (select i, (array['lite','standard','enhanced','premium','ultimate','store'])[1 + i % 6] plan from generate_series(1, {{STORES}}) i) x;

--# listings, before they're written: what each one is, whose, where and when
create temp table gen as
with g as materialized (
  select n, n <= {{LIVE}} live, random() r1, random() r2, random() r3, random() r4, random() r5, random() r6, random() r7, random() r8, random() r9
    from generate_series(1, {{LIVE}} + {{PAST}}) n)
select g.*, c.cat, c.silhouette, c.backdrop, c.sample, c.can_ask, c.usage, mk.make, mk.model, mk.kind, pl.name suburb, pl.state, pl.postcode, pl.lat, pl.lng, pl.district,
  g.r4 < case when c.can_ask then 0.45 else 0.35 end dealer,
  (2005 + floor(21 * sqrt(g.r9)))::int y,
  p.price, case when g.r4 < case when c.can_ask then 0.45 else 0.35 end then 1 + floor({{STORES}} * g.r5 ^ 1.5)::int
    else {{STORES}} + 1 + ((g.n::bigint * 7919) % ({{BUYERS}} - {{STORES}}))::int end seller_n
from g join cats c on g.r1 >= c.lo and g.r1 < c.hi
join mk on mk.cat = c.cat and mk.n = floor(c.makes * g.r2 * g.r2)::int
join pl on pl.n = (g.n::bigint * 611953) % (select count(*) from pl)
cross join lateral (select c.price_lo * (c.price_hi / c.price_lo) ^ g.r3 x) x
cross join lateral (select greatest(1, round(x.x / s.s) * s.s)::numeric price from (select case when x.x < 100 then 1 when x.x < 1000 then 10 when x.x < 10000 then 50 else 500 end s) s) p;

--# how each is sold, when, and how far the bidding's got
create temp table gen2 as
select a.*, md5('u' || seller_n)::uuid seller, {{LOT0}} + n id, title.title,
  case when live then 'live' when method = 'classified' then case when r7 < 0.7 then 'cancelled' else 'passed' end when r7 < 0.65 then 'sold' else 'passed' end status,
  t.published, t.ends, bid_increment(price) inc
from (select g.*, case when can_ask then case when dealer then case when r8 < 0.9 then 'classified' else 'auction' end when r8 < 0.45 then 'classified' else 'auction' end
             when r8 < 0.5 then 'buynow' else 'auction' end method,
        case when dealer and can_ask and seller_n % 6 < 5 then (array['lite','standard','enhanced','premium','ultimate'])[1 + seller_n % 6] end tier from gen g) a
cross join lateral (select case when usage = 'none' then make || ' ' || model || ', good used' else y || ' ' || make || ' ' || model end title) title
cross join lateral (select case when method = 'classified' then 90 else 2 + floor(13 * r7)::int end run) r
cross join lateral (select case when live then now() - r6 * r.run * 0.97 * interval '1 day' else now() - (r6 * 700 + r.run + 0.1) * interval '1 day' end published) q
cross join lateral (select q.published, q.published + r.run * interval '1 day' ends) t;
drop table gen;
create temp table bidding as
select id, seller_n, nb, price + greatest(nb - 1, 0) * inc now_at, inc, published, ends, reserve,
  {{STORES}} + 1 + ((id * 31 + nb * 7919) % ({{BUYERS}} - {{STORES}}))::int leader_n, (id % 3) * inc room
from (select g.*, case when method <> 'auction' then 0 when live then case when r8 > 0.72 then 0 else 1 + floor(14 * r9 * r9)::int end when status = 'sold' then 1 + floor(24 * r9)::int else 0 end nb,
         case when method = 'auction' and n % 2 = 0 then round(price * (1 + r5 * 0.6)) end reserve from gen2 g) x;
create unique index on bidding (id);

--# the listings themselves, each copied from a sample one of its kind
insert into lots ({{LOT_COLUMNS}})
select {{LOT_VALUES}}
from gen2 g join bidding b on b.id = g.id join lots t on t.id = g.sample;

--# what only their sellers and our team see
insert into lot_private (lot_id, reserve_price, leader_max, leader_max_at, seller_name, seller_phone, seller_address, withdrawn_by, withdrawn_reason)
select g.id, b.reserve, case when b.nb > 0 then b.now_at + b.room end, case when b.nb > 0 then b.published + (least(b.ends, now()) - b.published) * 0.5 end,
  'Load Seller', '0400000000', '1 Main St, ' || g.suburb || ' ' || g.state || ' ' || g.postcode,
  case when g.status = 'cancelled' then g.seller end, case when g.status = 'cancelled' then 'Sold' end
from gen2 g join bidding b on b.id = g.id;

--# photos: six for a live listing, three for a past one
insert into lot_photos (lot_id, path, sort) select g.id, 'lots/' || g.id || '/' || s || '.jpg', s from gen2 g cross join lateral generate_series(0, case when g.live then 5 else 2 end) s;

--# the fee each was listed with
insert into listing_fees (lot_id, seller_id, kind, amount, gst, status, reason, paid_at, created_at, plan, dealer)
select l.id, l.seller_id, case when l.dealer_tier is not null then 'credit' else 'fee' end, case when l.dealer_tier is not null then 49 else 39 end, case when l.dealer_tier is not null then 0 else 3.55 end,
  'paid', case when l.dealer_tier is not null then 'Covered by your dealer package' end, l.published_at, l.published_at,
  jsonb_build_object('package', l.package, 'extras', to_jsonb(l.extras)), l.dealer_tier
from lots l join gen2 g on g.id = l.id;

--# every bid that got them there
insert into bids (lot_id, bidder_id, amount, is_auto, created_at)
select b.id, md5('u' || ({{STORES}} + 1 + ((b.id * 31 + k * 7919) % ({{BUYERS}} - {{STORES}}))))::uuid, b.now_at - (b.nb - k) * b.inc, k % 3 = 0,
  b.published + (least(b.ends, now()) - b.published) * (0.05 + 0.45 * k / b.nb) from bidding b cross join lateral generate_series(1, b.nb) k where b.nb > 0;

--# and each bidder's most
insert into max_bids (lot_id, bidder_id, max_amount, first_set_at, updated_at, plain_amount)
select x.lot_id, x.bidder_id, max(x.amount) + case when x.bidder_id = l.leader_id then max(b.room) else 0 end, min(x.created_at), max(x.created_at), max(x.amount)
  from bids x join bidding b on b.id = x.lot_id join lots l on l.id = x.lot_id group by x.lot_id, x.bidder_id, l.leader_id;

--# the sales behind the ones that sold
insert into invoices (lot_id, buyer_id, sold_via, price, premium, gst, admin_fee, subtotal, mode, card_amount, surcharge, balance_due, total, status, pay_method, created_at, paid_at, balance_paid_at)
select id, winner_id, 'auction', sold_price, 0, 0, 0, sold_price, 'deposit', 0, 0, sold_price, sold_price, 'paid', 'direct', ends_at, ends_at + interval '2 days', ends_at + interval '2 days'
  from lots where id > {{LOT0}} and status = 'sold';

--# and the feedback on them
insert into member_feedback (invoice_id, lot_id, from_id, to_id, from_role, rating, comment, created_at)
select i.id, i.lot_id, i.buyer_id, l.seller_id, 'buyer', case when l.id % 25 = 0 then 'negative' else 'positive' end, 'Good trade, thanks.', i.created_at + interval '5 days'
  from invoices i join lots l on l.id = i.lot_id where l.id > {{LOT0}} and l.id % 10 < 7;

--# watchlists
insert into watchlist (user_id, lot_id, remind, remind_hours, created_at)
select md5('u' || (1 + floor({{BUYERS}} * random())::int))::uuid, {{LOT0}} + 1 + floor({{LIVE}} * random() ^ 2)::bigint, true, 1, now() - random() * interval '30 days'
  from generate_series(1, {{WATCH}}) on conflict do nothing;

--# what members have looked at
insert into recently_viewed (member, lot_id, viewed_at, counted_at)
select md5('u' || (1 + floor({{BUYERS}} * random())::int))::uuid, {{LOT0}} + 1 + floor({{LIVE}} * random() ^ 2)::bigint, now() - random() * interval '60 days', now() - interval '1 day'
  from generate_series(1, {{VIEWED}}) on conflict do nothing;

--# saved searches
insert into saved_searches (user_id, label, query, last_notified_at, created_at)
select md5('u' || (1 + floor({{USERS}} * random())::int))::uuid, 'Search ' || g,
  jsonb_strip_nulls(jsonb_build_object('cat', (array['cars','cars','cars','motorbikes','trucks','boats','car-parts','caravans'])[1 + g % 8], 'make', case when g % 8 < 3 and g % 5 < 4 then mk.make end,
    'model', case when g % 8 < 3 and g % 5 < 3 then mk.model end, 'state', case when g % 3 = 0 then (array['QLD','NSW','VIC','SA','WA'])[1 + g % 5] end, 'max', case when g % 2 = 0 then (3000 + (g % 60) * 1000)::text end)),
  now() - interval '20 minutes', now() - random() * interval '300 days'
from generate_series(1, {{SEARCHES}}) g join mk on mk.cat = 'cars' and mk.n = g % (select count(*) from mk where cat = 'cars');

--# notifications
insert into notifications (user_id, kind, title, body, link, channels, read_at, created_at)
select md5('u' || (1 + floor({{BUYERS}} * random())::int))::uuid, 'outbid', 'You''ve been outbid', 'Someone bid more.', '/lot/' || ({{LOT0}} + 1 + g % {{LIVE}}), '{email}', case when g % 3 > 0 then now() end,
  now() - random() * interval '200 days' from generate_series(1, {{NOTICES}}) g;

--# questions on listings, most of them answered
insert into lot_questions (lot_id, user_id, question, answer, public, status, created_at, answered_at)
select {{LOT0}} + 1 + (g * 13) % {{LIVE}}, md5('u' || ({{STORES}} + 1 + g % ({{BUYERS}} - {{STORES}})))::uuid, 'Does it have a service history?', case when g % 5 > 0 then 'Yes, full books.' end, g % 5 > 0,
  case when g % 5 > 0 then 'answered' else 'open' end, now() - interval '2 days', case when g % 5 > 0 then now() - interval '1 day' end from generate_series(1, {{LIVE}} / 2) g;

--# views by the day, and calls to sellers
insert into lot_daily (lot_id, day, views)
select {{LOT0}} + g, (now() at time zone 'Australia/Brisbane')::date - d, 1 + (g * 7 + d * 3) % 40 from generate_series(1, {{LIVE}}) g cross join generate_series(0, 7) d;
insert into lot_calls (lot_id, member, day, created_at)
select {{LOT0}} + 1 + g % {{LIVE}}, md5('u' || ({{STORES}} + 1 + (g * 31) % ({{BUYERS}} - {{STORES}})))::uuid, (now() at time zone 'Australia/Brisbane')::date - g % 20, now() from generate_series(1, {{LIVE}}) g on conflict do nothing;

--# emails buyers sent to businesses, in their inboxes
insert into dealer_leads (store_id, seller_id, lot_id, buyer_id, first_name, handle, email, message, title, status, created_at)
select 5000 + s, md5('u' || s)::uuid, null, md5('u' || b)::uuid, 'Amy', 'driver' || b, 'u' || b || '@load.test', 'Is this still available?', 'A vehicle', case when g % 4 = 0 then 'new' else 'contacted' end, now() - random() * interval '300 days'
  from generate_series(1, {{LIVE}} / 2) g cross join lateral (select 1 + g % {{STORES}} s, {{STORES}} + 1 + (g * 17) % ({{BUYERS}} - {{STORES}}) b) x;

--# visits
insert into web_events (at, kind, path, page, lot_id, visitor, source, device, region, member)
select now() - random() * interval '30 days', 'view', '/lot/' || ({{LOT0}} + 1 + g % {{LIVE}}), 'lot', {{LOT0}} + 1 + g % {{LIVE}}, md5('v' || g % 90000), 'direct', 'phone', 'QLD', g % 3 = 0 from generate_series(1, {{EVENTS}}) g;

--# nobody's told again about what's already over, and new listings carry on from here
update lots set notified_status = status where id > {{LOT0}} and status in ('sold', 'passed');
select setval(pg_get_serial_sequence('stores', 'id'), 5000 + {{STORES}} + 1), setval(pg_get_serial_sequence('balance_topups', 'id'), 5000000 + {{BUYERS}} + 1), setval('lot_number_seq', {{LOT0}} + {{LIVE}} + {{PAST}} + 1);
delete from search_queue;
set session_replication_role = origin;

--# counted, so the database knows its own size
vacuum analyze;
