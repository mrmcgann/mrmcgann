-- The marketplace terms for the Trade Me way (Rory, 11 December 2026; register section 27): getting authenticated with a
-- top-up, the Tyrebiter balance, listings that go live without a staff check, parts and stereos with a success fee,
-- questions to the seller, pick-up, shipping and the ways a seller takes payment. Members accept the new version before
-- they next bid (bid_guard), and sellers agree to it when they list.
update public.settings set value = value || '{"buyer_version": "2026-12-11", "seller_version": "2026-12-11"}' where key = 'terms';
