-- Typed searches (docs/legal-basis.md section 123). What someone types is read into filters by the API ("hilux under 30k in
-- Toowoomba"), and the words it couldn't place come back in quotes, so they're never read again as something else; so do
-- words somebody put in quotes themselves. The database looks for the words without them, straight or curly (phones type
-- the curly ones).

create or replace function public.search_words(q text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(w), '{}') from (
    select regexp_replace(w, '[%_\\"“”]', '', 'g') w
    from regexp_split_to_table(btrim(regexp_replace(left(lower(trim(coalesce(q, ''))), 82), '["“”]', ' ', 'g')), '\s+') w limit 6) x
  where w <> ''
$$;
