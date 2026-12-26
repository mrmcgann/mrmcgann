-- =====================================================================================================================
-- Saved searches that say how many listings are new (migration 153; register section 102)
--
-- Rory (27 December 2026): "… then build 3". Trade Me's app counts, on each of a member's saved searches, the listings
-- that are new since their last visit (its saved search counter, March 2025). Ours does on the website and in both apps:
-- the count beside each saved search, and the new ones marked once it's opened.
--   1. saved_searches.seen_at: when the member last opened that search (from when it was saved), and seen_before: the look
--      before this visit, which is what its results count from while they're looking at them.
--   2. search_count_since(filters, since, most): how many live listings match and went live after a time, by the search's
--      own rules (search_prep(), search_where()), so a count is always what its results show. It stops counting once
--      there are more than the pages show ("99+").
--   3. saved_search_seen(id): the member opened it. Opening it again within half an hour is the same visit, so the "New"
--      marks stay through a reload or a look at a listing and back.
-- Saved searches are deleted with the account (delete_account()), and these times with them.
-- =====================================================================================================================

-- SAVED_SEARCH_LIMITS in src/lib/savedSearches.ts: the most a count shows ("99+" past it), how long a visit to a saved
-- search lasts, how far back a look is taken to be (results are kept for up to a minute or so on their way, so one listed
-- as they looked is counted next time, never missed), and how many the home page shows
create or replace function public.saved_search_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"most": 99, "gapMinutes": 30, "graceSeconds": 90, "home": 6}'::jsonb
$$;

alter table public.saved_searches add column if not exists seen_at timestamptz not null default now();
alter table public.saved_searches add column if not exists seen_before timestamptz;
comment on column public.saved_searches.seen_at is 'When the member last opened this search (from when it was saved): what''s listed after it is new';
comment on column public.saved_searches.seen_before is 'The look before this visit: what its results mark as new, while they''re looking';

-- How many live listings match a search and went live after p_since, counting no further than p_most.
create or replace function public.search_count_since(f jsonb, p_since timestamptz, p_most int) returns int
language plpgsql stable set search_path = public as $$
declare g jsonb := search_prep(case when jsonb_typeof(f) = 'object' then f - 'view' - 'sort' else '{}'::jsonb end); n int;
begin
  execute format('select count(*) from (select 1 from lots l where l.published_at > $2 and %s limit $3) x', search_where(g))
    into n using g, p_since, greatest(coalesce(p_most, 0), 0);
  return n;
end $$;

-- The member opened one of their saved searches: null when it isn't one of theirs. `since` is when they looked before.
create or replace function public.saved_search_seen(p_id uuid) returns jsonb
language plpgsql set search_path = public as $$
declare v_limits jsonb := saved_search_limits(); v_out jsonb;
begin
  update saved_searches s set
      seen_before = case when s.seen_at < now() - make_interval(mins => (v_limits->>'gapMinutes')::int) then s.seen_at else coalesce(s.seen_before, s.seen_at) end,
      seen_at = greatest(s.seen_at, now() - make_interval(secs => (v_limits->>'graceSeconds')::int))
   where s.id = p_id and s.user_id = (select auth.uid())
  returning jsonb_build_object('id', s.id, 'label', s.label, 'query', s.query, 'since', s.seen_before) into v_out;
  return v_out;
end $$;

-- Who can call what: counting is as public as searching; opening a saved search is the member's own
revoke all on function public.saved_search_limits() from public;
grant execute on function public.saved_search_limits() to anon, authenticated, service_role;
revoke all on function public.search_count_since(jsonb, timestamptz, int) from public;
grant execute on function public.search_count_since(jsonb, timestamptz, int) to anon, authenticated, service_role;
revoke all on function public.saved_search_seen(uuid) from public, anon;
grant execute on function public.saved_search_seen(uuid) to authenticated, service_role;
