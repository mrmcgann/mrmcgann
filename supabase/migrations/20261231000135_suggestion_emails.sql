-- Listings you might like by email, the Trade Me way (migration 135; register section 84; docs/ecosystem-plan.md, stage 6)
--
-- Rory (25 December 2026, "Okay next please" after listings you might like): Trade Me's vehicle recommendation emails.
-- Trade Me sends them to active buyers: when a buyer is searching for vehicles, an email of similar listings in the same
-- locations (its dealers can pay for the top of it: Recommendation Advantage). Ours, the Australian way:
--  - only to members who ask for it: the Spam Act 2003's express consent, a tick in their alert settings or on Recently
--    viewed, never on until they tick it (alert kind 'suggestions', email only), with a record of who said yes or no,
--    when and how (the ACMA asks senders to keep one): email_consents, for the newsletter's 'marketing' too;
--  - at most once a week, on Saturday from 9 am on the member's own clock (their profile's state, else Brisbane), only
--    while they're active (they looked at, watched or bid on something in the last 30 days) and Listings you might like
--    is on for them;
--  - up to 6 live listings new since the last one (or this week), worked out by the home page's own rules
--    (suggestions_for(), which my_suggestions() now runs on): vehicles in the state of what they looked at (Trade Me's
--    "same locations"; parts ship anywhere), none closing within 12 hours, and never fewer than 3 (a thin email isn't
--    sent at all);
--  - never paid for, and never anyone's but theirs: the outbox's sender adds our name, ABN and address, the manage link
--    and the one-click unsubscribe to every 'suggestions' email (OPTIONAL in src/lib/outboxWords.ts).
-- Nothing about what's in them is kept beyond the email itself (the outbox) and when we last looked and last sent one.
--
-- 1. The limits
-- 2. The home page's rules, shared: suggestions_for(), and my_suggestions() on it
-- 3. The consent record: email_consents, zz_profile_email_consent
-- 4. The weekly email: suggest_emails, suggest_emails_due(), suggest_email_pick(), queue_suggest_email(),
--    suggest_email_skip(), suggest_email_on(), suggest_emails_prune()
-- 5. Who can call what

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The limits (SUGGEST_EMAIL_LIMITS in src/lib/suggestEmails.ts): how many listings an email holds and the fewest worth
--    sending, how many days back a listing counts as new, how recently a member must have looked at, watched or bid on
--    something, the day (ISO: 6 is Saturday) and the hour on their clock it goes from, the hours a listing must still have
--    to run, and how long after an account is deleted its consent record is kept (days).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.suggest_email_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"items": 6, "least": 3, "fresh": 7, "active": 30, "weekday": 6, "hour": 9, "closing": 12, "keep": 730}'::jsonb
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The home page's rules (migration 134), for any member: live listings like the ones they've looked at (newer counts
--    more), watched and bid on in the last 90 days, and those their saved searches ask for; never one they've looked
--    at, watch, bid on or are selling; the strongest 12 interests, each one's best three first. The email asks for two
--    things more: only listings that went live since p_since, and (p_near) a vehicle only in its interest's state.
--    Server only: a member gets their own through my_suggestions().
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.suggestions_for(p_user uuid, p_limit int default 8, p_since timestamptz default null, p_near boolean default false)
returns bigint[] language plpgsql stable security definer set search_path = public as $$
declare
  v_lim int := least(greatest(coalesce(p_limit, 8), 0), (suggest_limits()->>'max')::int);
  v_days int := recently_viewed_days();
  v_parts text[] := parts_categories();
begin
  if p_user is null or v_lim = 0 then return '{}'::bigint[]; end if;
  return coalesce((
      with seen as (
        select r.lot_id, 1.0 / (1 + extract(epoch from now() - r.viewed_at) / 1209600.0) w
          from recently_viewed r where r.member = p_user and r.viewed_at > now() - make_interval(days => v_days)
        union all
        select x.lot_id, 3.0 from watchlist x where x.user_id = p_user and x.created_at > now() - make_interval(days => v_days)
        union all
        select b.lot_id, 3.0 from max_bids b where b.bidder_id = p_user and b.updated_at > now() - make_interval(days => v_days)
      ),
      seen_lots as (select lot_id, sum(w) w from seen group by lot_id),
      seeds as (
        select lot_seed(l) s, sl.w from seen_lots sl join lots l on l.id = sl.lot_id
         where l.seller_id is distinct from p_user and l.status not in ('draft', 'cancelled')
        union all
        select saved_search_seed(ss), 2.0 from saved_searches ss where ss.user_id = p_user
      ),
      top as (
        select t.s, t.w, row_number() over (order by t.w desc, t.s::text) k
          from (select s, w from seeds where s ? 'cat' order by w desc, s::text limit (suggest_limits()->>'seeds')::int) t
      ),
      cand as (
        select t.k, t.s, t.w, c.id from top t cross join lateral (
          (select c.id from lots c where c.status = 'live' and t.s ? 'make' and lower(c.make) = t.s->>'make' and c.category = t.s->>'cat'
              and (p_since is null or c.published_at >= p_since)
              and (not p_near or not (t.s ? 'state') or c.category = any(v_parts) or upper(c.state) = t.s->>'state')
            order by (t.s ? 'model' and left(lower(c.model), length(t.s->>'model')) = t.s->>'model') desc, c.ends_at, c.id limit 60)
          union
          (select c.id from lots c where c.status = 'live' and c.category = t.s->>'cat' and (not (t.s ? 'kind') or c.kind = t.s->>'kind')
              and (p_since is null or c.published_at >= p_since)
              and (not p_near or not (t.s ? 'state') or c.category = any(v_parts) or upper(c.state) = t.s->>'state')
            order by c.ends_at, c.id limit 40)
          union
          (select c.id from lots c where c.status = 'live' and c.category = t.s->>'cat'
              and (p_since is null or c.published_at >= p_since)
              and (not p_near or not (t.s ? 'state') or c.category = any(v_parts) or upper(c.state) = t.s->>'state')
            order by c.ends_at, c.id limit 20)
        ) c
      ),
      pairs as (
        select cd.id, cd.k, lot_likeness(cd.s, l) * cd.w v, l.ends_at from cand cd join lots l on l.id = cd.id
         where l.status = 'live' and l.seller_id is distinct from p_user
           and not exists (select 1 from recently_viewed r where r.member = p_user and r.lot_id = l.id)
           and not exists (select 1 from watchlist x where x.user_id = p_user and x.lot_id = l.id)
           and not exists (select 1 from max_bids b where b.bidder_id = p_user and b.lot_id = l.id)
      ),
      best as (select distinct on (id) id, k, v, ends_at from pairs order by id, v desc, k),
      tot as (select id, sum(v) t from pairs group by id),
      ranked as (
        select b.id, b.ends_at, b.v + 0.2 * (t.t - b.v) score,
               row_number() over (partition by b.k order by b.v + 0.2 * (t.t - b.v) desc, b.ends_at, b.id) rn
          from best b join tot t using (id) where b.v > 0
      )
      select array_agg(x.id order by x.o)
        from (select id, row_number() over (order by rn > 3, score desc, ends_at, id) o from ranked) x where x.o <= v_lim), '{}'::bigint[]);
end $$;

-- A member's own (migration 134's, now on the shared rules: the same listings in the same order)
create or replace function public.my_suggestions(p_limit int default 8) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_on boolean;
  v_lim int := least(greatest(coalesce(p_limit, 8), 0), (suggest_limits()->>'max')::int);
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select p.suggest_listings into v_on from profiles p where p.id = v_uid and p.deleted_at is null;
  v_on := coalesce(v_on, false);
  return jsonb_build_object('on', v_on, 'items',
    case when v_on and v_lim > 0 then to_jsonb(suggestions_for(v_uid, v_lim)) else '[]'::jsonb end);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The consent record: each time a member says yes or no to an email of ours that promotes listings (the weekly
--    newsletter, 'marketing', and these, 'suggestions'), who, which, which way, when and how. Written by the profile's
--    own trigger, so every way it changes is recorded (the alert settings, Recently viewed, the unsubscribe link, the
--    account being deleted); the API says how through the transaction's tyrebiter.consent_how. Server only. Kept while
--    the account is open, and for 2 years after it's deleted (suggest_emails_prune()).
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.email_consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('marketing', 'suggestions')),
  given boolean not null,
  how text not null check (length(how) between 1 and 200),
  at timestamptz not null default now()
);
create index if not exists email_consents_user on public.email_consents (user_id, kind, at desc);
alter table public.email_consents enable row level security; -- no policies: server only
revoke all on public.email_consents from public, anon, authenticated;

create or replace function public.email_consent_kinds() returns text[] language sql immutable set search_path = public as $$
  select array['marketing', 'suggestions']
$$;

create or replace function public.profile_email_consent() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k text;
  was boolean;
  is_on boolean;
  how text := left(coalesce(nullif(btrim(current_setting('tyrebiter.consent_how', true)), ''), 'their alert settings'), 200);
begin
  if tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then how := 'their account was deleted'; end if;
  foreach k in array email_consent_kinds() loop
    was := tg_op = 'UPDATE' and coalesce(old.notify -> k ->> 'email', '') = 'true';
    is_on := coalesce(new.notify -> k ->> 'email', '') = 'true';
    if was <> is_on then
      insert into email_consents (user_id, kind, given, how) values (new.id, k, is_on, how);
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists zz_profile_email_consent on public.profiles;
create trigger zz_profile_email_consent after insert or update of notify on public.profiles
  for each row execute function public.profile_email_consent();

-- the newsletter's yeses from before the record began: said so, never a date we don't know
insert into public.email_consents (user_id, kind, given, how)
select p.id, 'marketing', true, 'it was on before this record began (migration 135)' from public.profiles p
 where p.deleted_at is null and coalesce(p.notify -> 'marketing' ->> 'email', '') = 'true'
   and not exists (select 1 from public.email_consents c where c.user_id = p.id and c.kind = 'marketing');

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The weekly email
-- ---------------------------------------------------------------------------------------------------------------------
-- when we last looked whether to send a member one, and when we last sent one (nothing about what was in it)
create table if not exists public.suggest_emails (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  checked_at timestamptz not null,
  sent_at timestamptz,
  sent int not null default 0
);
alter table public.suggest_emails enable row level security; -- no policies: server only
revoke all on public.suggest_emails from public, anon, authenticated;

-- the members who asked for them
create index if not exists profiles_suggest_email on public.profiles (id)
  where (notify -> 'suggestions' ->> 'email') = 'true' and deleted_at is null and not suspended;

-- Who's due now: asked for them, Listings you might like on, not closed or deleted, an email address; Saturday from
-- 9 am on their own clock, not looked at in the last 6 days, and active in the last 30. Nobody's Saturday morning yet,
-- nobody's looked at.
create or replace function public.suggest_emails_due(p_now timestamptz default now(), p_limit int default 200) returns uuid[]
language plpgsql stable security definer set search_path = public as $$
declare
  v_rules jsonb := suggest_email_limits();
  v_day int := (v_rules->>'weekday')::int;
  v_hour int := (v_rules->>'hour')::int;
  v_active interval := make_interval(days => (v_rules->>'active')::int);
begin
  if not exists (select 1 from unnest(array['QLD', 'NSW', 'ACT', 'VIC', 'TAS', 'SA', 'NT', 'WA']) s
                  where extract(isodow from p_now at time zone state_tz(s)) = v_day
                    and extract(hour from p_now at time zone state_tz(s)) >= v_hour) then
    return '{}'::uuid[];
  end if;
  return coalesce((select array_agg(x.id order by x.id) from (
    select p.id from profiles p
     where (p.notify -> 'suggestions' ->> 'email') = 'true' and p.deleted_at is null and not p.suspended
       and p.suggest_listings and p.email is not null
       and extract(isodow from p_now at time zone state_tz(p.state)) = v_day
       and extract(hour from p_now at time zone state_tz(p.state)) >= v_hour
       and not exists (select 1 from suggest_emails e where e.user_id = p.id and e.checked_at > p_now - interval '6 days')
       and (exists (select 1 from recently_viewed r where r.member = p.id and r.viewed_at > p_now - v_active)
         or exists (select 1 from watchlist w where w.user_id = p.id and w.created_at > p_now - v_active)
         or exists (select 1 from max_bids b where b.bidder_id = p.id and b.updated_at > p_now - v_active))
     order by p.id limit greatest(coalesce(p_limit, 200), 1)) x), '{}'::uuid[]);
end $$;

-- What goes in a member's: up to 6 live listings new since the last one (or this week), the home page's rules with
-- vehicles in their interests' states, none closing within 12 hours; each as the email shows it, its photo's address
-- from the public photo store (p_photo, the API's Site:PhotoBase).
create or replace function public.suggest_email_pick(p_user uuid, p_now timestamptz default now(), p_photo text default '') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rules jsonb := suggest_email_limits();
  v_items int := (v_rules->>'items')::int;
  v_since timestamptz := p_now - make_interval(days => (v_rules->>'fresh')::int);
begin
  select greatest(v_since, coalesce(e.sent_at, v_since)) into v_since from suggest_emails e where e.user_id = p_user;
  v_since := coalesce(v_since, p_now - make_interval(days => (v_rules->>'fresh')::int));
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'suburb', s.suburb, 'state', s.state, 'method', s.method,
        'current_bid', s.current_bid, 'start_price', s.start_price, 'bid_count', s.bid_count, 'buy_now_price', s.buy_now_price,
        'asking_price', s.asking_price, 'near_offer', s.near_offer, 'was_price', s.was_price, 'quantity', s.quantity, 'ends_at', s.ends_at,
        'photo', case when s.cover_path is null then null when s.cover_path ~ '^(https?:|/)' then s.cover_path
                      else coalesce(p_photo, '') || '/lot-photos/' || s.cover_path end) order by s.n)
      from (select l.id, l.title, l.suburb, l.state, l.method, l.current_bid, l.start_price, l.bid_count, l.buy_now_price, l.asking_price,
                   l.near_offer, l.was_price, l.quantity, l.ends_at, l.cover_path, x.n
              from unnest(suggestions_for(p_user, v_items * 2, v_since, true)) with ordinality x(id, n)
              join lots l on l.id = x.id
             where l.status = 'live' and (l.ends_at is null or l.ends_at > p_now + make_interval(hours => (v_rules->>'closing')::int))
             order by x.n limit v_items) s), '[]'::jsonb);
end $$;

-- Queues a member's (title, body and cards from Words/SuggestEmails.cs = src/lib/suggestEmails.ts), once a day on
-- their clock, if they still want it; marks them looked at and sent. Answers the outbox row, or null.
create or replace function public.queue_suggest_email(p_user uuid, p_title text, p_body text, p_cards jsonb, p_now timestamptz default now()) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_state text;
  v_id bigint;
begin
  select p.email, p.state into v_email, v_state from profiles p
   where p.id = p_user and p.deleted_at is null and not p.suspended and p.suggest_listings
     and (p.notify -> 'suggestions' ->> 'email') = 'true';
  if v_email is null or jsonb_typeof(p_cards) is distinct from 'array' or jsonb_array_length(p_cards) = 0 then return null; end if;
  insert into outbox (user_id, channel, to_addr, kind, title, body, link, meta, dedupe_key, priority, expires_at)
  values (p_user, 'email', v_email, 'suggestions', left(p_title, 200), p_body, '/', jsonb_build_object('cards', p_cards),
          'suggestions:' || p_user || ':' || to_char(p_now at time zone state_tz(v_state), 'YYYY-MM-DD') || ':email', 9, p_now + interval '1 day')
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  insert into suggest_emails as e (user_id, checked_at, sent_at, sent)
  values (p_user, p_now, case when v_id is not null then p_now end, case when v_id is not null then 1 else 0 end)
  on conflict (user_id) do update set checked_at = excluded.checked_at, sent_at = coalesce(excluded.sent_at, e.sent_at), sent = e.sent + excluded.sent;
  return v_id;
end $$;

-- Too few new this week (or it couldn't be worked out): looked at, so not again until next Saturday
create or replace function public.suggest_email_skip(p_user uuid, p_now timestamptz default now()) returns void
language sql security definer set search_path = public as $$
  insert into suggest_emails as e (user_id, checked_at) values (p_user, p_now)
  on conflict (user_id) do update set checked_at = excluded.checked_at
$$;

-- The member's own tick on Recently viewed (the same as the 'suggestions' row of their alert settings), as themselves;
-- p_via is where they ticked it (the API's word: the website, the iPhone app or the Android app), for the record.
create or replace function public.suggest_email_on(p_on boolean, p_via text default 'website') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  perform set_config('tyrebiter.consent_how', 'Listings you might like on Recently viewed, ' ||
    case p_via when 'ios' then 'in the iPhone app' when 'android' then 'in the Android app' else 'on the website' end, true);
  update profiles
     set notify = jsonb_set(coalesce(notify, '{}'::jsonb), '{suggestions}',
                            coalesce(notify -> 'suggestions', '{}'::jsonb) || jsonb_build_object('email', coalesce(p_on, false), 'sms', false), true)
   where id = v_uid and deleted_at is null;
  return jsonb_build_object('email', coalesce((select (notify -> 'suggestions' ->> 'email') = 'true' from profiles where id = v_uid and deleted_at is null), false));
end $$;

-- Daily: what's no longer needed. When we looked at and sent a deleted account's, or one that hasn't asked for them for
-- 30 days; a deleted account's consent record 2 years after it was deleted.
create or replace function public.suggest_emails_prune(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int;
begin
  delete from suggest_emails e using profiles p
   where p.id = e.user_id and (p.deleted_at is not null
     or (coalesce(p.notify -> 'suggestions' ->> 'email', '') <> 'true' and e.checked_at < p_now - interval '30 days'));
  get diagnostics a = row_count;
  delete from email_consents c using profiles p
   where p.id = c.user_id and p.deleted_at < p_now - make_interval(days => (suggest_email_limits()->>'keep')::int);
  get diagnostics b = row_count;
  return jsonb_build_object('emails', a, 'consents', b);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.suggest_email_limits() from public;
grant execute on function public.suggest_email_limits() to authenticated, service_role;

-- the rules for anyone, and the weekly email's steps: the server's own
revoke all on function public.suggestions_for(uuid, int, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.email_consent_kinds() from public, anon, authenticated;
revoke all on function public.profile_email_consent() from public, anon, authenticated;
revoke all on function public.suggest_emails_due(timestamptz, int) from public, anon, authenticated;
revoke all on function public.suggest_email_pick(uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function public.queue_suggest_email(uuid, text, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.suggest_email_skip(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.suggest_emails_prune(timestamptz) from public, anon, authenticated;
grant execute on function public.suggestions_for(uuid, int, timestamptz, boolean) to service_role;
grant execute on function public.email_consent_kinds() to service_role;
grant execute on function public.suggest_emails_due(timestamptz, int) to service_role;
grant execute on function public.suggest_email_pick(uuid, timestamptz, text) to service_role;
grant execute on function public.queue_suggest_email(uuid, text, text, jsonb, timestamptz) to service_role;
grant execute on function public.suggest_email_skip(uuid, timestamptz) to service_role;
grant execute on function public.suggest_emails_prune(timestamptz) to service_role;

-- a member's own, as themselves
revoke all on function public.my_suggestions(int) from public, anon;
revoke all on function public.suggest_email_on(boolean, text) from public, anon;
grant execute on function public.my_suggestions(int) to authenticated, service_role;
grant execute on function public.suggest_email_on(boolean, text) to authenticated, service_role;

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
