-- Two names Australians know (register section 107). Paying what's owed in fees from a saved card each Thursday is
-- "AutoPay", as phone companies and banks here call it; and a business's own ads, aimed at the postcodes it chooses and at
-- who looked at its listings, are "Dealer Ads". They're the same things under new names: no rule, price or date changes.
--
-- The tables, functions, limits and answers that carried the old names take the new ones too, so the names in the
-- database, the API, the websites and the apps are one. Nothing is written out again here: each function keeps its own
-- body, its rights and its owner, with only the names changed.
do $$
declare
  -- each old word and its new one, in this order (scripts/renamed.mjs reads them from here)
  v_words text[][] := array[
    ['Autobiller', 'AutoPay'],
    ['autobiller', 'autopay'],
    ['a Deal Booster is at least', 'Dealer Ads cost at least'],
    ['a Deal Booster is', 'Dealer Ads are'],
    ['a Deal Booster runs', 'Dealer Ads run'],
    ['a Deal Booster''s', 'Dealer Ads'''],
    ['a Deal Booster', 'Dealer Ads'],
    ['Deal Booster', 'Dealer Ads'],
    ['''boosters''', '''dealer_ads_campaigns'''],
    ['''booster''', '''dealer_ads'''],
    ['booster_limits', 'dealer_ads_limits'],
    ['booster_spots', 'dealer_ads_spots']
  ];
  v_old constant text := 'autobiller|booster';
  r record; w text[]; d text; n text;
begin
  -- what's kept with them: a top-up AutoPay made says so
  alter table balance_topups drop constraint balance_topups_source;
  update balance_topups set source = 'autopay' where source = 'autobiller';
  alter table balance_topups add constraint balance_topups_source check (source in ('member', 'autopay'));
  update health_marks set key = 'autopay' where key = 'autobiller';

  -- the names of constraints (an index that's a constraint's goes with it), other indexes, sequences, triggers and tables
  for r in select c.conname, c.conrelid::regclass::text t from pg_constraint c join pg_namespace s on s.oid = c.connamespace
    where s.nspname = 'public' and c.conrelid <> 0 and c.conname ~* v_old loop
    execute format('alter table %s rename constraint %I to %I', r.t, r.conname, replace(r.conname, 'autobiller', 'autopay'));
  end loop;
  for r in select c.relname, c.relkind from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relname ~* v_old and c.relkind in ('i', 'S') loop
    execute format('alter %s %I rename to %I', case r.relkind when 'i' then 'index' else 'sequence' end, r.relname, replace(r.relname, 'autobiller', 'autopay'));
  end loop;
  for r in select t.tgname, t.tgrelid::regclass::text tbl from pg_trigger t where not t.tgisinternal and t.tgname ~* v_old loop
    execute format('alter trigger %I on %s rename to %I', r.tgname, r.tbl, replace(r.tgname, 'autobiller', 'autopay'));
  end loop;
  alter table autobiller rename to autopay;
  alter table autobiller_charges rename to autopay_charges;

  -- the functions: their own names first, so each body below names functions that are there
  for r in select p.oid::regprocedure::text f, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname ~* v_old loop
    n := r.proname;
    foreach w slice 1 in array v_words loop n := replace(n, w[1], w[2]); end loop;
    execute format('alter function %s rename to %I', r.f, n);
  end loop;
  for r in select p.oid, p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname in ('public', 'signin') and p.prosrc ~* v_old order by p.proname loop
    d := pg_get_functiondef(r.oid);
    foreach w slice 1 in array v_words loop d := replace(d, w[1], w[2]); end loop;
    execute d;
  end loop;

  -- and nothing says either old name any more
  select string_agg(x, ', ') into n from (
    select p.proname::text x from pg_proc p join pg_namespace s on s.oid = p.pronamespace
      where s.nspname in ('public', 'signin') and (p.proname ~* v_old or p.prosrc ~* v_old)
    union all select c.relname::text from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'signin') and c.relname ~* v_old
    union all select c.conname::text from pg_constraint c where c.conname ~* v_old or pg_get_constraintdef(c.oid) ~* v_old
    union all select t.tgname::text from pg_trigger t where not t.tgisinternal and t.tgname ~* v_old) q;
  if n is not null then raise exception 'plain names: still under an old name: %', n; end if;
end $$;
