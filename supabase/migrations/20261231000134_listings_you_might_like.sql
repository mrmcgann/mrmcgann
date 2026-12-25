-- Listings you might like, the Trade Me way (register section 83; docs/ecosystem-plan.md, stage 6). Rory, 25 December
-- 2026 ("Okay next please" after search by photo): Trade Me's home page stripe "Recommended for You" (October 2015:
-- listings picked from a member's activity on Trade Me, in the categories they're interested in), and a listing's similar
-- listings matched on make and model (Trade Me compares a car with similar cars by make, model, age, mileage, body type,
-- fuel type and price). Ours are worked out each time from what's already kept for the member (nothing new is kept),
-- shown only to them, never paid for, and called "Listings you might like", never "recommended": our terms say paid
-- placement, stores and ads aren't our recommendation. A logged-in member's suggestions are direct marketing under
-- APP 7 (the OAIC's guidelines: an ad shown to someone logged in, using their personal information), so a simple switch
-- turns them off (profiles.suggest_listings, on the Recently viewed page and screens).
--
-- 1. What's alike: suggest_limits(), lot_seed(), saved_search_seed(), lot_likeness()
-- 2. A listing's similar listings: lot_similar() (the listing bundle's "Other listings you might like")
-- 3. A member's suggestions: profiles.suggest_listings, my_suggestions(), suggestions_on()
-- 4. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What's alike
-- ---------------------------------------------------------------------------------------------------------------------
-- SUGGEST_LIMITS in src/lib/suggestWords.ts: how many the home page and Discover show, how many similar listings a
-- listing carries, the most a member can ask for, and how many of their interests are looked at (the strongest).
create or replace function public.suggest_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"home": 8, "similar": 8, "max": 24, "seeds": 12}'::jsonb
$$;

-- What a listing is, for likeness: its category, kind, make and model (lower case), year, kilometres, the price buyers
-- see now (the bid or start, the asking price or the Buy Now price, as search prices it), state, fuel and gearbox.
create or replace function public.lot_seed(l public.lots) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'cat', l.category, 'kind', nullif(l.kind, ''), 'make', nullif(lower(l.make), ''), 'model', nullif(lower(l.model), ''),
    'year', l.year, 'km', l.odometer, 'price', nullif(greatest(coalesce(l.current_bid, 0), coalesce(l.start_price, 0)), 0),
    'state', nullif(upper(l.state), ''), 'fuel', nullif(l.fuel_group, ''), 'trans', nullif(l.trans_group, '')))
$$;

-- What a saved search asks for, the same way: its category, kind and make, how its model starts (search matches a model
-- by how it starts), its years and prices as ranges, state, fuel and gearbox. Without a category it says too little.
create or replace function public.saved_search_seed(s public.saved_searches) returns jsonb
language sql immutable set search_path = public as $$
  select case when s.f_cat is null or s.f_cat = 'cheap' then null else jsonb_strip_nulls(jsonb_build_object(
    'cat', s.f_cat, 'kind', s.f_type, 'make', s.f_make, 'model', s.f_model, 'prefix', case when s.f_model is not null then true end,
    'ymin', s.f_ymin, 'ymax', s.f_ymax, 'pmin', s.f_min, 'pmax', s.f_max, 'state', nullif(upper(s.f_state), ''),
    'fuel', s.f_fuel, 'trans', s.f_trans)) end
$$;

-- How alike a listing is to what a member's after (a listing's seed, or a saved search's), the way Trade Me compares
-- similar cars: nothing in another category; then the make (30) or the make and model (60), the kind (12), the year
-- (10 for the same, 2 less a year apart, or 10 inside a saved search's years), the price buyers see (20 for the same,
-- nothing at double or half, or 20 inside a saved search's prices), the kilometres (6, nothing 100,000 apart), the fuel
-- (3), the gearbox (2) and the state (5). Never what anyone paid: a package changes nothing here.
create or replace function public.lot_likeness(s jsonb, c public.lots) returns numeric
language plpgsql immutable set search_path = public as $$
declare
  v numeric := 10;
  p numeric := nullif(greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)), 0);
  mk text := lower(c.make);
  md text := lower(c.model);
begin
  if s is null or s->>'cat' is null or s->>'cat' is distinct from c.category then return 0; end if;
  if s ? 'make' and mk = s->>'make' then
    v := v + case when s ? 'model' and md is not null
                    and (md = s->>'model' or (s ? 'prefix' and left(md, length(s->>'model')) = s->>'model')) then 60 else 30 end;
  end if;
  if s ? 'kind' and c.kind = s->>'kind' then v := v + 12; end if;
  if c.year is not null then
    if s ? 'year' then
      v := v + greatest(0, 10 - 2 * abs((s->>'year')::int - c.year));
    elsif (s ? 'ymin' or s ? 'ymax') and c.year between coalesce((s->>'ymin')::int, 0) and coalesce((s->>'ymax')::int, 9999) then
      v := v + 10;
    end if;
  end if;
  if p is not null then
    if (s->>'price')::numeric > 0 then
      v := v + 20 * greatest(0, 1 - abs(ln(p / (s->>'price')::numeric)) / ln(2));
    elsif (s ? 'pmin' or s ? 'pmax') and p between coalesce((s->>'pmin')::numeric, 0) and coalesce((s->>'pmax')::numeric, 1e12) then
      v := v + 20;
    end if;
  end if;
  if c.odometer is not null and s ? 'km' then v := v + 6 * greatest(0, 1 - abs((s->>'km')::numeric - c.odometer) / 100000); end if;
  if s ? 'fuel' and c.fuel_group = s->>'fuel' then v := v + 3; end if;
  if s ? 'trans' and c.trans_group = s->>'trans' then v := v + 2; end if;
  if s ? 'state' and upper(c.state) = s->>'state' then v := v + 5; end if;
  return round(v, 3);
end $$;

-- a category's live listings of one kind, soonest closing first (the likeness candidates beside the make's)
create index if not exists lots_live_cat_kind on public.lots (category, kind, ends_at) where status = 'live';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A listing's similar listings: live ones in its category, the most alike first (the same make and model, then the
--    same make, kind, year and price), never the seller's own (they're under "More from" or the seller's other
--    listings). The same for everyone, so the listing's page (kept at the edge) carries them. Read as the caller.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_similar(p_lot bigint, p_limit int default 8) returns bigint[]
language sql stable set search_path = public as $$
  with me as (
    select l.id, l.seller_id, l.category, nullif(l.kind, '') kind, lower(l.make) mk, lower(l.model) md, lot_seed(l) s,
           greatest(coalesce(l.current_bid, 0), coalesce(l.start_price, 0)) price
      from lots l where l.id = p_lot
  ),
  ids as (
    -- the same make and model, nearest the price first; the same make; the same kind; then the category, soonest closing
    (select c.id from me, lots c where c.status = 'live' and me.mk is not null and me.md is not null
        and lower(c.make) = me.mk and lower(c.model) = me.md and c.category = me.category and c.id <> me.id
      order by abs(greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) - me.price), c.id limit 120)
    union
    (select c.id from me, lots c where c.status = 'live' and me.mk is not null and lower(c.make) = me.mk
        and c.category = me.category and c.id <> me.id
      order by abs(greatest(coalesce(c.current_bid, 0), coalesce(c.start_price, 0)) - me.price), c.id limit 120)
    union
    (select c.id from me, lots c where c.status = 'live' and me.kind is not null and c.category = me.category
        and c.kind = me.kind and c.id <> me.id
      order by c.ends_at, c.id limit 120)
    union
    (select c.id from me, lots c where c.status = 'live' and c.category = me.category and c.id <> me.id
      order by c.ends_at, c.id limit 60)
  )
  select coalesce(array_agg(x.id order by x.v desc, x.ends_at, x.id), '{}'::bigint[]) from (
    select c.id, c.ends_at, lot_likeness(me.s, c) v
      from me, ids join lots c on c.id = ids.id
     where c.status = 'live' and c.seller_id is distinct from me.seller_id
     order by v desc, c.ends_at, c.id
     limit least(greatest(coalesce(p_limit, 8), 1), (suggest_limits()->>'max')::int)) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A member's suggestions: live listings like the ones they've looked at (newer counts more), watched and bid on in the
--    last 90 days, and those their saved searches ask for; never one they've looked at, watch, bid on or are selling.
--    The strongest 12 interests are looked at (for each, the same make, the same kind, then the category's soonest
--    closing), and each one's best three come first, so one interest doesn't fill it.
--    On unless they turn it off; off, nothing's worked out (and nothing was ever kept for it).
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.profiles add column if not exists suggest_listings boolean not null default true;

create or replace function public.my_suggestions(p_limit int default 8) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_on boolean;
  v_lim int := least(greatest(coalesce(p_limit, 8), 0), (suggest_limits()->>'max')::int);
  v_days int := recently_viewed_days();
  v_items jsonb := '[]'::jsonb;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select p.suggest_listings into v_on from profiles p where p.id = v_uid and p.deleted_at is null;
  v_on := coalesce(v_on, false);
  if v_on and v_lim > 0 then
    v_items := coalesce((
      with seen as (
        select r.lot_id, 1.0 / (1 + extract(epoch from now() - r.viewed_at) / 1209600.0) w
          from recently_viewed r where r.member = v_uid and r.viewed_at > now() - make_interval(days => v_days)
        union all
        select x.lot_id, 3.0 from watchlist x where x.user_id = v_uid and x.created_at > now() - make_interval(days => v_days)
        union all
        select b.lot_id, 3.0 from max_bids b where b.bidder_id = v_uid and b.updated_at > now() - make_interval(days => v_days)
      ),
      seen_lots as (select lot_id, sum(w) w from seen group by lot_id),
      seeds as (
        select lot_seed(l) s, sl.w from seen_lots sl join lots l on l.id = sl.lot_id
         where l.seller_id is distinct from v_uid and l.status not in ('draft', 'cancelled')
        union all
        select saved_search_seed(ss), 2.0 from saved_searches ss where ss.user_id = v_uid
      ),
      top as (
        select t.s, t.w, row_number() over (order by t.w desc, t.s::text) k
          from (select s, w from seeds where s ? 'cat' order by w desc, s::text limit (suggest_limits()->>'seeds')::int) t
      ),
      cand as (
        select t.k, t.s, t.w, c.id from top t cross join lateral (
          (select c.id from lots c where c.status = 'live' and t.s ? 'make' and lower(c.make) = t.s->>'make' and c.category = t.s->>'cat'
            order by (t.s ? 'model' and left(lower(c.model), length(t.s->>'model')) = t.s->>'model') desc, c.ends_at, c.id limit 60)
          union
          (select c.id from lots c where c.status = 'live' and c.category = t.s->>'cat' and (not (t.s ? 'kind') or c.kind = t.s->>'kind')
            order by c.ends_at, c.id limit 40)
          union
          (select c.id from lots c where c.status = 'live' and c.category = t.s->>'cat' order by c.ends_at, c.id limit 20)
        ) c
      ),
      pairs as (
        select cd.id, cd.k, lot_likeness(cd.s, l) * cd.w v, l.ends_at from cand cd join lots l on l.id = cd.id
         where l.status = 'live' and l.seller_id is distinct from v_uid
           and not exists (select 1 from recently_viewed r where r.member = v_uid and r.lot_id = l.id)
           and not exists (select 1 from watchlist x where x.user_id = v_uid and x.lot_id = l.id)
           and not exists (select 1 from max_bids b where b.bidder_id = v_uid and b.lot_id = l.id)
      ),
      best as (select distinct on (id) id, k, v, ends_at from pairs order by id, v desc, k),
      tot as (select id, sum(v) t from pairs group by id),
      ranked as (
        select b.id, b.ends_at, b.v + 0.2 * (t.t - b.v) score,
               row_number() over (partition by b.k order by b.v + 0.2 * (t.t - b.v) desc, b.ends_at, b.id) rn
          from best b join tot t using (id) where b.v > 0
      )
      select jsonb_agg(x.id order by x.o)
        from (select id, row_number() over (order by rn > 3, score desc, ends_at, id) o from ranked) x where x.o <= v_lim), '[]'::jsonb);
  end if;
  return jsonb_build_object('on', v_on, 'items', v_items);
end $$;

create or replace function public.suggestions_on(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  update profiles set suggest_listings = coalesce(p_on, true) where id = v_uid and deleted_at is null;
  return jsonb_build_object('on', coalesce((select suggest_listings from profiles where id = v_uid and deleted_at is null), false));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
-- what's alike, and a listing's similar listings: anyone's (read as the caller, so only what they can see)
revoke all on function public.suggest_limits() from public;
revoke all on function public.lot_seed(public.lots) from public;
revoke all on function public.lot_likeness(jsonb, public.lots) from public;
revoke all on function public.lot_similar(bigint, int) from public;
grant execute on function public.suggest_limits() to anon, authenticated, service_role;
grant execute on function public.lot_seed(public.lots) to anon, authenticated, service_role;
grant execute on function public.lot_likeness(jsonb, public.lots) to anon, authenticated, service_role;
grant execute on function public.lot_similar(bigint, int) to anon, authenticated, service_role;

-- a saved search's: the server's own
revoke all on function public.saved_search_seed(public.saved_searches) from public, anon, authenticated;
grant execute on function public.saved_search_seed(public.saved_searches) to service_role;

-- a member's own, as themselves
revoke all on function public.my_suggestions(int) from public, anon;
revoke all on function public.suggestions_on(boolean) from public, anon;
grant execute on function public.my_suggestions(int) to authenticated, service_role;
grant execute on function public.suggestions_on(boolean) to authenticated, service_role;

-- Nothing else new is open to the public
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef loop
    if not (f.proname = any(public.public_function_allowlist())) then
      execute format('revoke execute on function %s from public, anon', f.sig);
    end if;
  end loop;
end $$;
