-- Help writing a listing, the Trade Me way (register section 92; docs/ecosystem-plan.md, stage 6). Rory, 26 December 2026
-- ("Okay next on the plan"): the plan's "A suggested price and an AI-written description" in Start a listing. Trade Me's
-- Price Suggester looks at similar auctions and suggests the start price that worked; its Motors price guide gives the
-- range similar listings are at ("not designed to give a direct recommendation"); its AI description tool writes a
-- description from what the seller picks, for them to check. The description is written by Claude through the API, which
-- keeps nothing (so there's no table here). This is the price guide: what similar listings sold for on Tyrebiter in the
-- last 12 months, how many similar auctions sold and what those that sold started at, and what similar listings are for
-- sale for now, each only from 5 or more and rounded, never who sold or bought, from sales anyone could see on the site.
--
-- 1. The pieces: price_guide_limits(), price_guide_round(), price_guide_stop(), price_guide_words(), price_guide_match(),
--    price_guide_sold()
-- 2. price_guide(form): the guide for a listing's details as List an item has them
-- 3. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The pieces
-- ---------------------------------------------------------------------------------------------------------------------
-- PRICE_GUIDE_LIMITS in src/lib/priceGuide.ts: a figure needs 5 listings (least); sales of the last 365 days (days); a
-- vehicle first against the same make and model within 2 years and 40% of its kilometres, then within 4 years, then any
-- year; a part against the same kind (and the make it suits) sharing title words; the search to look at them uses the
-- first 3 of those words; a member asks 120 times an hour (the API's limit)
create or replace function public.price_guide_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"least": 5, "days": 365, "yearsNear": 2, "yearsWide": 4, "kmShare": 0.4, "words": 3, "hour": 120}'::jsonb
$$;

-- A guide's figure, rounded to two significant figures (so it reads as a guide: $8,567 is $8,600, $12,400 is $12,000);
-- under $10, to the dollar
create or replace function public.price_guide_round(p numeric) returns bigint language sql immutable as $$
  select case when p is null or p <= 0 then null when p < 10 then round(p)::bigint
    else round(p, (1 - floor(log(p)))::int)::bigint end
$$;

-- Words that say nothing about what a part is (PRICE_GUIDE_STOP)
create or replace function public.price_guide_stop() returns text[] language sql immutable as $$
  select array['and', 'for', 'the', 'with', 'set', 'pair', 'new', 'used', 'genuine', 'suit', 'suits', 'fits', 'fit', 'from', 'only', 'each',
    'one', 'two', 'three', 'four', 'very', 'good', 'great', 'condition', 'brand', 'sale']
$$;

-- A title's words that say what it is: letters and numbers in lower case, 3 or more long, each once, in the order they
-- come
create or replace function public.price_guide_words(p text) returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(w order by o), '{}')
    from (select w, min(o) o from regexp_split_to_table(lower(coalesce(p, '')), '[^a-z0-9]+') with ordinality t(w, o)
           where length(w) >= 3 and not (w = any(price_guide_stop())) group by w) x
$$;

-- Whether a listing is like the one being listed, the way p_how says: 'near' (the same make and model, within 2 years and
-- about the same kilometres), 'model' (within 4 years), 'any' (any year); a part 'words_make' (the same kind for the
-- same make, sharing 2 title words, or its one) or 'words' (the same kind, sharing them)
create or replace function public.price_guide_match(l public.lots, p_how text, p_kind text, p_make text, p_model text,
  p_year int, p_km int, p_words text[]) returns boolean language sql stable set search_path = public as $$
  select case
    when p_how in ('words_make', 'words') then
      (p_kind is null or l.kind = p_kind)
      and (p_how = 'words' or market_key(l.make) = p_make)
      and (select count(*) from unnest(price_guide_words(l.title)) w where w = any(p_words)) >= least(2, cardinality(p_words))
    else
      market_key(l.make) = p_make and market_key(l.model) = p_model
      and (p_how = 'any' or p_year is null or (l.year is not null and abs(l.year - p_year)
        <= (price_guide_limits()->>(case when p_how = 'near' then 'yearsNear' else 'yearsWide' end))::int))
      and (p_how <> 'near' or p_km is null or l.odometer is null
        or abs(l.odometer - p_km) <= greatest(p_km, 1) * (price_guide_limits()->>'kmShare')::numeric)
  end
$$;

-- The similar listings sold since a moment, a row a sale, as market_sold() counts them (migration 141): an auction that
-- sold (at auction, by Buy Now, an accepted offer or a Fixed Price Offer), an asking price its seller marked sold, and
-- each purchase from a Buy Now only listing that wasn't cancelled (each item's price); a sale that fell through isn't one
create or replace function public.price_guide_sold(p_cat text, p_from timestamptz, p_how text, p_kind text, p_make text,
  p_model text, p_year int, p_km int, p_words text[]) returns table (lot_id bigint, price numeric)
language sql stable set search_path = public as $$
  select l.id, coalesce(l.sold_price, l.current_bid)::numeric
    from lots l
   where l.category = p_cat and l.status = 'sold' and l.method is distinct from 'buynow' and l.fees->>'pay_mode' = 'direct'
     and l.published_at is not null and coalesce(l.ends_at, l.updated_at) >= p_from
     and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
  union all
  select l.id, l.asking_price::numeric
    from lots l join lot_private pr on pr.lot_id = l.id
   where l.category = p_cat and l.status = 'cancelled' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and pr.withdrawn_reason = 'Sold' and pr.withdrawn_by = l.seller_id and l.withdrawn_at >= p_from
     and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
  union all
  select l.id, coalesce(i.unit_price, i.price / greatest(coalesce(i.quantity, 1), 1))::numeric
    from invoices i join lots l on l.id = i.lot_id
   where l.category = p_cat and l.method = 'buynow' and l.fees->>'pay_mode' = 'direct' and l.published_at is not null
     and coalesce(i.status, '') <> 'cancelled' and i.created_at >= p_from
     and price_guide_match(l, p_how, p_kind, p_make, p_model, p_year, p_km, p_words)
$$;

-- what's like a vehicle is found by its category, make and model
create index if not exists lots_guide_key on public.lots (category, public.market_key(make), public.market_key(model))
  where fees->>'pay_mode' = 'direct';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The guide
-- ---------------------------------------------------------------------------------------------------------------------
-- The guide for a listing's details as List an item has them ({ id, category, kind, make, model, year, odometer, title }):
-- why there's none ('category': not one sold here; 'details': a vehicle without its make and model, or a part whose
-- title says nothing about what it is); else how similar listings were found (the narrowest way with 5 sales, else the
-- widest), and, each only from 5 listings: what they sold for in the last 12 months (the middle half's ends and the
-- middle price), how many similar auctions closed and sold and what those that sold started at (the middle start), and
-- what similar listings are for sale for now (asking and Buy Now prices; never this listing itself), each rounded; and a
-- part's title words, for the search to look at them. Totals only, never who: anyone signed in can ask.
create or replace function public.price_guide(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_lim jsonb := price_guide_limits();
  v_least int := (v_lim->>'least')::int;
  v_from timestamptz := now() - make_interval(days => (v_lim->>'days')::int);
  v_cat text := nullif(btrim(coalesce(p->>'category', '')), '');
  v_kind text := nullif(btrim(coalesce(p->>'kind', '')), '');
  v_make text := nullif(market_key(p->>'make'), '');
  v_model text := nullif(market_key(p->>'model'), '');
  v_year int := case when btrim(coalesce(p->>'year', '')) ~ '^\d{4}$' then btrim(p->>'year')::int end;
  v_kmt text := regexp_replace(coalesce(p->>'odometer', ''), '[^0-9]', '', 'g');
  v_km int := case when v_kmt ~ '^\d{1,7}$' then v_kmt::int end;
  v_id bigint := case when coalesce(p->>'id', '') ~ '^\d{1,18}$' then (p->>'id')::bigint end;
  v_parts boolean;
  v_words text[] := '{}';
  v_tiers text[];
  v_how text;
  v_n int := 0;
  v_q float8[];
  a_closed int := 0;
  a_sold int := 0;
  a_start float8;
  f_n int := 0;
  f_q float8[];
begin
  if not platform_mode() then return null; end if;
  if v_cat is null or not (v_cat = any(selling_categories())) then return jsonb_build_object('why', 'category'); end if;
  v_parts := v_cat = any(parts_categories());
  if v_parts then
    v_words := price_guide_words(p->>'title');
    if cardinality(v_words) = 0 then return jsonb_build_object('why', 'details', 'parts', true); end if;
    v_tiers := case when v_make is null then array['words'] else array['words_make', 'words'] end;
  else
    if v_make is null or v_model is null then return jsonb_build_object('why', 'details', 'parts', false); end if;
    v_tiers := array['near', 'model', 'any'];
  end if;

  -- what they sold for: the narrowest way of finding them with 5 sales, else the widest
  foreach v_how in array v_tiers loop
    select count(*)::int, percentile_cont(array[0.25, 0.5, 0.75]) within group (order by s.price)
      into v_n, v_q
      from price_guide_sold(v_cat, v_from, v_how, v_kind, v_make, v_model, v_year, v_km, v_words) s
     where s.price > 0;
    exit when v_n >= v_least;
  end loop;

  -- similar auctions that closed: how many sold, and what those that sold started at
  select count(*)::int, (count(*) filter (where l.status = 'sold'))::int,
         percentile_cont(0.5) within group (order by l.start_price) filter (where l.status = 'sold')
    into a_closed, a_sold, a_start
    from lots l
   where l.category = v_cat and l.method = 'auction' and l.status in ('sold', 'passed') and l.fees->>'pay_mode' = 'direct'
     and l.published_at is not null and l.ends_at >= v_from and l.ends_at <= now()
     and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words);

  -- what similar listings are for sale for now: an asking price, or a Buy Now price (never this one)
  select count(*)::int, percentile_cont(array[0.25, 0.75]) within group (order by x.price)
    into f_n, f_q
    from (select (case when l.method = 'classified' then l.asking_price else l.buy_now_price end)::numeric price
            from lots l
           where l.category = v_cat and l.status = 'live' and l.fees->>'pay_mode' = 'direct' and l.id is distinct from v_id
             and price_guide_match(l, v_how, v_kind, v_make, v_model, v_year, v_km, v_words)) x
   where x.price > 0;

  return jsonb_build_object(
    'why', null, 'parts', v_parts, 'how', v_how, 'days', (v_lim->>'days')::int, 'least', v_least,
    'words', to_jsonb(v_words[1:(v_lim->>'words')::int]),
    'sold', case when v_n >= v_least then jsonb_build_object('n', v_n, 'low', price_guide_round(v_q[1]::numeric),
      'mid', price_guide_round(v_q[2]::numeric), 'high', price_guide_round(v_q[3]::numeric)) end,
    'auctions', case when a_closed >= v_least then jsonb_build_object('closed', a_closed, 'sold', a_sold,
      'start', case when a_sold >= v_least then price_guide_round(a_start::numeric) end) end,
    'for_sale', case when f_n >= v_least then jsonb_build_object('n', f_n, 'low', price_guide_round(f_q[1]::numeric),
      'high', price_guide_round(f_q[2]::numeric)) end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.price_guide_limits() from public, anon;
revoke all on function public.price_guide_round(numeric) from public, anon;
revoke all on function public.price_guide_stop() from public, anon;
revoke all on function public.price_guide_words(text) from public, anon;
revoke all on function public.price_guide_match(public.lots, text, text, text, text, int, int, text[]) from public, anon, authenticated;
revoke all on function public.price_guide_sold(text, timestamptz, text, text, text, text, int, int, text[]) from public, anon, authenticated;
revoke all on function public.price_guide(jsonb) from public, anon;
grant execute on function public.price_guide_limits() to authenticated, service_role;
grant execute on function public.price_guide_round(numeric) to authenticated, service_role;
grant execute on function public.price_guide_stop() to authenticated, service_role;
grant execute on function public.price_guide_words(text) to authenticated, service_role;
grant execute on function public.price_guide_match(public.lots, text, text, text, text, int, int, text[]) to service_role;
grant execute on function public.price_guide_sold(text, timestamptz, text, text, text, text, int, int, text[]) to service_role;
grant execute on function public.price_guide(jsonb) to authenticated, service_role;
