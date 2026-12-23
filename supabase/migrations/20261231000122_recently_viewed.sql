-- Recently viewed, the Trade Me way (register section 70; docs/ecosystem-plan.md, stage 5). Rory, 23 December 2026 ("do
-- the help part then next stage"): stage 5, the gaps buyers would notice, starts with Trade Me's Recently viewed. Trade
-- Me keeps the listings a member has looked at in My Trade Me (Buying, Recently viewed), with a switch, "Remember my
-- recent listings", that forgets them all when it's turned off, and shows the latest on its home page ("Look again").
-- Ours were kept in one browser only (the first website's home page); now we keep them for the member, so they're the
-- same on the website and in both apps, whichever they looked on.
--
-- 1. recently_viewed: the listings a member looked at while logged in (server only), and profiles.remember_viewed
-- 2. recent_view(): a look, recorded as the member (the API's view count calls it)
-- 3. my_recently_viewed(), recently_viewed_clear(), recently_viewed_remember(): the member's own
-- 4. Forgetting: the switch turned off, or the account deleted; and recently_viewed_prune() each day
-- 5. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. What's kept, and for how long (RECENT_LIMITS in src/lib/recentWords.ts)
-- ---------------------------------------------------------------------------------------------------------------------
-- The newest 50 listings a member looked at, each for 90 days from their latest look.
create or replace function public.recently_viewed_max() returns int language sql immutable set search_path = public as $$ select 50 $$;
create or replace function public.recently_viewed_days() returns int language sql immutable set search_path = public as $$ select 90 $$;

create table if not exists public.recently_viewed (
  member uuid not null references public.profiles(id) on delete cascade,
  lot_id bigint not null references public.lots(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (member, lot_id)
);
create index if not exists recently_viewed_newest on public.recently_viewed (member, viewed_at desc);
create index if not exists recently_viewed_at on public.recently_viewed (viewed_at);
alter table public.recently_viewed enable row level security;
-- no policies: only the database's own functions read or write it, and only ever a member's own
revoke all on public.recently_viewed from public, anon, authenticated;
grant all on public.recently_viewed to service_role;

-- Trade Me's switch: on unless the member turns it off. Off, nothing is kept.
alter table public.profiles add column if not exists remember_viewed boolean not null default true;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A look, recorded as the member: never a listing of their own, a draft or one that's gone, and never while the
--    switch is off. The newest 50 are kept.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.recent_view(p_lot bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null or p_lot is null then return false; end if;
  if not exists (select 1 from profiles where id = v_uid and remember_viewed and deleted_at is null) then return false; end if;
  if not exists (select 1 from lots where id = p_lot and status not in ('draft', 'cancelled') and seller_id is distinct from v_uid) then
    return false;
  end if;
  insert into recently_viewed (member, lot_id, viewed_at) values (v_uid, p_lot, now())
    on conflict (member, lot_id) do update set viewed_at = excluded.viewed_at;
  delete from recently_viewed r where r.member = v_uid and r.lot_id in (
    select x.lot_id from recently_viewed x where x.member = v_uid order by x.viewed_at desc, x.lot_id desc offset recently_viewed_max());
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The member's own: what's kept (newest first; `open` only those still for sale, at most `p_limit`), clearing them,
--    and the switch
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.my_recently_viewed(p_open boolean default false, p_limit int default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  return jsonb_build_object(
    'remember', coalesce((select remember_viewed from profiles where id = v_uid), true),
    'max', recently_viewed_max(), 'days', recently_viewed_days(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('lot', x.lot_id, 'at', x.viewed_at) order by x.viewed_at desc, x.lot_id desc)
      from (select r.lot_id, r.viewed_at from recently_viewed r join lots l on l.id = r.lot_id
            where r.member = v_uid and r.viewed_at > now() - make_interval(days => recently_viewed_days())
              and l.status not in ('draft', 'cancelled') and l.seller_id is distinct from v_uid
              and (not coalesce(p_open, false) or l.status = 'live')
            order by r.viewed_at desc, r.lot_id desc
            limit least(greatest(coalesce(p_limit, recently_viewed_max()), 1), recently_viewed_max())) x), '[]'::jsonb));
end $$;

create or replace function public.recently_viewed_clear() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  delete from recently_viewed where member = v_uid;
  get diagnostics n = row_count;
  return jsonb_build_object('cleared', n);
end $$;

-- Turned off, everything kept is forgotten at once (as Trade Me's switch does: the trigger below), and nothing more is
-- kept until it's turned on again.
create or replace function public.recently_viewed_remember(p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  update profiles set remember_viewed = coalesce(p_on, true) where id = v_uid and deleted_at is null;
  return my_recently_viewed();
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Forgetting: the switch turned off however it's changed, or the account deleted; each day, what's past 90 days
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.recently_viewed_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from recently_viewed where member = new.id;
  return null;
end $$;
drop trigger if exists zz_profile_recent_off on public.profiles;
create trigger zz_profile_recent_off after update of remember_viewed on public.profiles
  for each row when (new.remember_viewed is false and old.remember_viewed is distinct from false) execute function public.recently_viewed_forget();
drop trigger if exists zz_profile_recent_gone on public.profiles;
create trigger zz_profile_recent_gone after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.recently_viewed_forget();

create or replace function public.recently_viewed_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from recently_viewed where viewed_at < now() - make_interval(days => recently_viewed_days());
  get diagnostics n = row_count;
  return jsonb_build_object('removed', n);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- the server's own
  foreach f in array array['public.recently_viewed_forget()', 'public.recently_viewed_prune()']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- a member's own, as themselves
  foreach f in array array['public.recent_view(bigint)', 'public.my_recently_viewed(boolean, int)', 'public.recently_viewed_clear()',
    'public.recently_viewed_remember(boolean)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- the limits: anyone's (they say nothing about anyone)
revoke all on function public.recently_viewed_max() from public;
revoke all on function public.recently_viewed_days() from public;
grant execute on function public.recently_viewed_max() to anon, authenticated, service_role;
grant execute on function public.recently_viewed_days() to anon, authenticated, service_role;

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
