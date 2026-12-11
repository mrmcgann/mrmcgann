-- List an item, the Trade Me way (Rory, 11 December 2026; register section 27).
--
-- Members list their own things from the website and the app, with no staff in between:
--  1. Pick-up, shipping and payment, the way a Trade Me listing says them: whether the buyer can (or must) pick it up,
--     up to six shipping options with their prices (or shipping to arrange), and how the seller takes payment (bank
--     transfer, PayID, cash on pick-up, or another way they describe). Parts and stereos say whether they're new or used.
--  2. What a listing needs to go live on the marketplace, beyond the seller's side (migration 50): a title, where it is
--     (suburb, state, postcode), a starting price, and a way to get it to the buyer.
--  3. The seller's own listing: they create and change their drafts (the server writes them for them, checked here).

alter table public.lots add column if not exists pickup text not null default 'allowed' check (pickup in ('allowed', 'must', 'none'));
alter table public.lots add column if not exists shipping jsonb not null default '[]'::jsonb
  check (jsonb_typeof(shipping) = 'array' and jsonb_array_length(shipping) <= 6);
alter table public.lots add column if not exists ship_arrange boolean not null default false;
alter table public.lots add column if not exists pay_methods text[] not null default '{bank}'
  check (cardinality(pay_methods) between 1 and 4 and pay_methods <@ array['bank', 'payid', 'cash', 'other']::text[]);
alter table public.lots add column if not exists pay_note text check (char_length(pay_note) <= 200);
alter table public.lots add column if not exists condition text check (condition in ('new', 'used'));

-- Shipping options: [{ "label": "Brisbane metro", "cost": 25 }], a cost of 0 is free
create or replace function public.shipping_ok(p jsonb) returns boolean
language sql immutable as $$
  select coalesce(jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 6 and not exists (
    select 1 from jsonb_array_elements(p) e
     where jsonb_typeof(e) <> 'object' or char_length(trim(coalesce(e->>'label', ''))) not between 2 and 40
        or coalesce(jsonb_typeof(e->'cost'), '') <> 'number' or (e->>'cost')::numeric < 0 or (e->>'cost')::numeric > 20000), false)
$$;
alter table public.lots drop constraint if exists lots_shipping_ok;
alter table public.lots add constraint lots_shipping_ok check (shipping_ok(shipping));

-- What a marketplace listing needs to go live (after the seller's side in lot_00_market_rules)
create or replace function public.lot_market_listing() returns trigger
language plpgsql set search_path = public as $$
begin
  if platform_mode() and new.status in ('live', 'scheduled') and (tg_op = 'INSERT' or old.status = 'draft')
     and current_user in ('authenticated', 'service_role', 'anon') then
    if char_length(trim(coalesce(new.title, ''))) < 5 then
      raise exception 'not_ready:give it a title (at least 5 characters)';
    end if;
    if char_length(trim(coalesce(new.suburb, ''))) < 2 or coalesce(new.state, '') = '' or coalesce(new.postcode, '') !~ '^[0-9]{4}$' then
      raise exception 'not_ready:add the suburb, state and postcode where it is (the listing shows the suburb, never the street)';
    end if;
    if coalesce(new.start_price, 0) < 1 then
      raise exception 'not_ready:set a starting price of at least $1';
    end if;
    if new.pickup = 'none' and jsonb_array_length(new.shipping) = 0 and not new.ship_arrange then
      raise exception 'not_ready:with no pick-ups, offer shipping (a price, or shipping to arrange with the buyer)';
    end if;
    if new.category = any (parts_categories()) and new.condition is null then
      raise exception 'not_ready:say whether it''s new or used';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists lot_01_market_listing on public.lots;
create trigger lot_01_market_listing before insert or update of status on public.lots
  for each row execute function public.lot_market_listing();
revoke execute on function public.lot_market_listing() from public, anon, authenticated;
