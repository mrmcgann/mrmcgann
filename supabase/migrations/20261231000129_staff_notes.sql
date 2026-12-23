-- Staff notes on a member (migration 129; register section 76; docs/ecosystem-plan.md, stage 4). Rory (24 December
-- 2026, "Okay onto the next stage please" after staff roles): our team writes down what a member asked and what was done
-- about it, on the member's own page (Admin → Members → the member), as a support desk keeps notes about a customer
-- (Zendesk's notes on a user: Trade Me's help desk, decision 6). A note that everyone dealing with them should read first
-- is pinned: it shows at the top of their page and beside anything about them in the queue.
--
-- Notes are personal information about the member: only our team reads them (the roles that open a member's page:
-- customer support, trust & safety, finance, and owners), and members can ask for a copy of what we hold, notes included
-- (APP 12), and for anything wrong in it to be put right (APP 13). So a note is never edited: a mistake is removed, its
-- words gone straight away, with who removed it and why kept (only whoever wrote it, or an owner). A card number can't
-- be kept in one (PCI DSS: never the card number outside the payment provider). Notes go when the account is deleted,
-- unless we closed it first (as Linked accounts' codes do): then they're kept for 2 years after it's deleted, and a
-- removed note's record for 2 years after it was removed (APP 11.2).
--
--   1. The notes (member_notes: server only), their limits and the card-number check.
--   2. Reading them (admin_member_notes(): the member's page) and the pinned ones for the queue (member_notes_pinned()).
--   3. Writing one (admin_member_note()), pinning or unpinning it (admin_member_note_pin()) and removing it
--      (admin_member_note_remove()).
--   4. When they go (the account deleted: member_notes_forget(); the clock: member_notes_prune()).

-- ---------------------------------------------------------------------------
-- 1. The notes
-- ---------------------------------------------------------------------------
create or replace function public.member_note_limits() returns jsonb
language sql immutable set search_path = public as $$
  select '{"min": 2, "max": 2000, "pinned": 3, "whyMin": 5, "whyMax": 300, "keepYears": 2}'::jsonb
$$;

create table if not exists public.member_notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  pinned boolean not null default false,
  pinned_at timestamptz,
  pinned_by uuid references public.profiles(id) on delete set null,
  written_by uuid references public.profiles(id) on delete set null,
  written_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references public.profiles(id) on delete set null,
  removed_why text,
  -- a note's words while it's kept; once removed, none (and not pinned), with why
  constraint member_notes_body check (removed_at is not null or char_length(body) between 2 and 2000),
  constraint member_notes_removed check (
    (removed_at is null and removed_why is null)
    or (removed_at is not null and body = '' and not pinned and char_length(removed_why) between 5 and 300)),
  constraint member_notes_pin check (pinned = (pinned_at is not null))
);
create index if not exists member_notes_user on public.member_notes (user_id, written_at desc);
create index if not exists member_notes_pinned on public.member_notes (user_id) where pinned;
create index if not exists member_notes_removed on public.member_notes (removed_at) where removed_at is not null;
alter table public.member_notes enable row level security;
revoke all on public.member_notes from public, anon, authenticated;
grant select, insert, update, delete on public.member_notes to service_role;
-- what staff change is in the admin log too (which fields, never the words)
drop trigger if exists zz_audit_admin on public.member_notes;
create trigger zz_audit_admin after insert or update or delete on public.member_notes for each row execute function public.audit_admin_write('id');

-- Tidied as the page shows it: line breaks kept (at most one empty line in a row), tabs as spaces, other control
-- characters gone, no spaces at a line's end. src/lib/noteWords.ts noteClean().
create or replace function public.member_note_clean(p_text text) returns text
language sql immutable set search_path = public as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(
           replace(replace(replace(coalesce(p_text, ''), chr(13) || chr(10), chr(10)), chr(13), chr(10)), chr(9), ' '),
           '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g'),
           ' +' || chr(10), chr(10), 'g'),
           chr(10) || '{3,}', chr(10) || chr(10), 'g'), ' ' || chr(10))
$$;

-- The Luhn check every card number passes (ISO/IEC 7812): 13 to 19 digits.
create or replace function public.luhn_ok(p_digits text) returns boolean
language plpgsql immutable set search_path = public as $$
declare v_sum int := 0; v_d int; v_alt boolean := false; i int;
begin
  if coalesce(p_digits, '') !~ '^[0-9]{13,19}$' then return false; end if;
  for i in reverse char_length(p_digits)..1 loop
    v_d := substr(p_digits, i, 1)::int;
    if v_alt then v_d := v_d * 2; if v_d > 9 then v_d := v_d - 9; end if; end if;
    v_sum := v_sum + v_d;
    v_alt := not v_alt;
  end loop;
  return v_sum % 10 = 0;
end $$;

-- A card number in the words: 13 to 19 digits on their own (spaces or dashes between them allowed) that pass the Luhn
-- check. A longer run of digits (a tracking number) isn't one. src/lib/noteWords.ts hasCardNumber().
create or replace function public.member_note_card(p_text text) returns boolean
language sql immutable set search_path = public as $$
  select exists (
    select 1 from regexp_matches(coalesce(p_text, ''), '(?<![0-9])[0-9](?:[ -]?[0-9]){12,18}(?![ -]?[0-9])', 'g') m
     where luhn_ok(regexp_replace(m[1], '[ -]', '', 'g')))
$$;

-- What's wrong with a note's words (already tidied), in words: src/lib/noteWords.ts NOTE_ERRORS, word for word.
create or replace function public.member_note_problem(p_text text) returns text
language sql immutable set search_path = public as $$
  select case
    when char_length(coalesce(p_text, '')) < 2 then 'write the note first'
    when char_length(p_text) > 2000 then 'keep a note to 2,000 characters'
    when member_note_card(p_text) then 'a note can''t hold a card number: write only its last four digits'
  end
$$;

-- A note as the staff pages show it: who wrote it (their name), and once it's removed, who removed it, when and why.
create or replace function public.member_note_doc(n public.member_notes) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', n.id, 'user_id', n.user_id, 'text', n.body, 'pinned', n.pinned, 'pinned_at', n.pinned_at,
    'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = n.written_by),
    'at', n.written_at, 'mine', n.written_by is not distinct from (select auth.uid()) and n.written_by is not null,
    'removed', case when n.removed_at is not null then jsonb_build_object('at', n.removed_at, 'why', n.removed_why,
      'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = n.removed_by)) end)
$$;

-- ---------------------------------------------------------------------------
-- 2. Reading them
-- ---------------------------------------------------------------------------
-- The member's page: every note, pinned first, then the newest; a removed one as the record that it was removed.
create or replace function public.admin_member_notes(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_admin() then null else coalesce((
    select jsonb_agg(member_note_doc(n) order by (n.removed_at is null and n.pinned) desc, n.written_at desc, n.id desc)
      from member_notes n where n.user_id = p_user), '[]'::jsonb) end
$$;

-- The pinned notes of these members, for the queue (the API asks as the server, once the caller's roles are checked):
-- { "<member>": [{ id, text, by, at }] }, the latest pinned first.
create or replace function public.member_notes_pinned(p_users uuid[]) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(t.user_id::text, t.notes), '{}'::jsonb) from (
    select n.user_id, jsonb_agg(jsonb_build_object('id', n.id, 'text', n.body, 'at', n.written_at,
             'by', (select nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') from profiles p where p.id = n.written_by))
             order by n.pinned_at desc, n.id desc) as notes
      from member_notes n
     where n.pinned and n.removed_at is null and n.user_id = any(coalesce(p_users, '{}'::uuid[]))
     group by n.user_id) t
$$;

-- ---------------------------------------------------------------------------
-- 3. Writing, pinning and removing one
-- ---------------------------------------------------------------------------
create or replace function public.admin_member_note(p_user uuid, p_text text, p_pin boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_text text := member_note_clean(p_text); v_problem text; v_pin boolean := coalesce(p_pin, false); n member_notes;
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not exists (select 1 from profiles where id = p_user) then raise exception 'member_not_found'; end if;
  if exists (select 1 from profiles where id = p_user and deleted_at is not null) then
    raise exception 'member_note:their account has been deleted, so a note can''t be added';
  end if;
  v_problem := member_note_problem(v_text);
  if v_problem is not null then raise exception 'member_note:%', v_problem; end if;
  if v_pin then
    perform pg_advisory_xact_lock(hashtext('member_notes:' || p_user::text));
    if (select count(*) from member_notes where user_id = p_user and pinned) >= (member_note_limits() ->> 'pinned')::int then
      raise exception 'member_note:a member has 3 pinned notes at most: unpin one first';
    end if;
  end if;
  insert into member_notes (user_id, body, pinned, pinned_at, pinned_by, written_by)
  values (p_user, v_text, v_pin, case when v_pin then now() end, case when v_pin then (select auth.uid()) end, (select auth.uid()))
  returning * into n;
  return member_note_doc(n);
end $$;

-- Pinned to the top of their page (and shown beside anything about them in the queue), or unpinned. The member is named
-- too, so the admin log keeps whose note it was.
create or replace function public.admin_member_note_pin(p_note bigint, p_user uuid, p_pinned boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n member_notes; v_pin boolean := coalesce(p_pinned, false);
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  perform pg_advisory_xact_lock(hashtext('member_notes:' || p_user::text));
  select * into n from member_notes where id = p_note and user_id = p_user and removed_at is null for update;
  if not found then raise exception 'member_note:that note isn''t there any more'; end if;
  if n.pinned = v_pin then return member_note_doc(n); end if;
  if v_pin then
    if exists (select 1 from profiles where id = p_user and deleted_at is not null) then
      raise exception 'member_note:their account has been deleted, so a note can''t be pinned';
    end if;
    if (select count(*) from member_notes where user_id = p_user and pinned) >= (member_note_limits() ->> 'pinned')::int then
      raise exception 'member_note:a member has 3 pinned notes at most: unpin one first';
    end if;
  end if;
  update member_notes set pinned = v_pin, pinned_at = case when v_pin then now() end, pinned_by = case when v_pin then (select auth.uid()) end
   where id = n.id returning * into n;
  return member_note_doc(n);
end $$;

-- Removed, saying why: its words go straight away; who wrote it, who removed it, when and why stay (2 years). Only
-- whoever wrote it, or an owner.
create or replace function public.admin_member_note_remove(p_note bigint, p_user uuid, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n member_notes; v_why text := left(btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')), 300);
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  select * into n from member_notes where id = p_note and user_id = p_user and removed_at is null for update;
  if not found then raise exception 'member_note:that note isn''t there any more'; end if;
  if n.written_by is distinct from (select auth.uid()) and not ('owner' = any(staff_roles_of((select auth.uid())))) then
    raise exception 'member_note:only whoever wrote a note, or an owner, can remove it';
  end if;
  update member_notes set body = '', pinned = false, pinned_at = null, pinned_by = null,
         removed_at = now(), removed_by = (select auth.uid()), removed_why = v_why
   where id = n.id returning * into n;
  return member_note_doc(n);
end $$;

-- ---------------------------------------------------------------------------
-- 4. When they go
-- ---------------------------------------------------------------------------
-- A deleted account's notes go with it (they're no longer needed for anything), unless we closed it first (a ban or a
-- staff suspension: it has a suspension time; deleting an account marks it suspended without one): then they're kept
-- for 2 years, in case the same person comes back (the privacy policy says so).
create or replace function public.member_notes_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null and old.deleted_at is null and new.suspended_at is null then
    delete from member_notes where user_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_notes_forget on public.profiles;
create trigger zz_profile_notes_forget after update of deleted_at on public.profiles
  for each row execute function public.member_notes_forget();

-- The clock (daily): a closed account's notes 2 years after it was deleted (and any deleted account's we didn't close),
-- and a removed note's record 2 years after it was removed.
create or replace function public.member_notes_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_years int := (member_note_limits() ->> 'keepYears')::int; v_accounts int; v_removed int;
begin
  delete from member_notes n using profiles p
   where p.id = n.user_id and p.deleted_at is not null
     and (p.suspended_at is null or p.deleted_at < now() - make_interval(years => v_years));
  get diagnostics v_accounts = row_count;
  delete from member_notes where removed_at < now() - make_interval(years => v_years);
  get diagnostics v_removed = row_count;
  return jsonb_build_object('accounts', v_accounts, 'removed', v_removed);
end $$;

-- ---------------------------------------------------------------------------
-- Who can run what
-- ---------------------------------------------------------------------------
revoke all on function public.member_note_limits() from public, anon;
grant execute on function public.member_note_limits() to authenticated, service_role;
revoke all on function public.member_note_clean(text) from public, anon;
revoke all on function public.luhn_ok(text) from public, anon;
revoke all on function public.member_note_card(text) from public, anon;
revoke all on function public.member_note_problem(text) from public, anon;
grant execute on function public.member_note_clean(text) to authenticated, service_role;
grant execute on function public.luhn_ok(text) to authenticated, service_role;
grant execute on function public.member_note_card(text) to authenticated, service_role;
grant execute on function public.member_note_problem(text) to authenticated, service_role;
revoke all on function public.member_note_doc(public.member_notes) from public, anon, authenticated;
grant execute on function public.member_note_doc(public.member_notes) to service_role;
revoke all on function public.member_notes_pinned(uuid[]) from public, anon, authenticated;
grant execute on function public.member_notes_pinned(uuid[]) to service_role;
revoke all on function public.member_notes_forget() from public, anon, authenticated;
revoke all on function public.member_notes_prune() from public, anon, authenticated;
grant execute on function public.member_notes_prune() to service_role;
revoke all on function public.admin_member_notes(uuid) from public, anon;
revoke all on function public.admin_member_note(uuid, text, boolean) from public, anon;
revoke all on function public.admin_member_note_pin(bigint, uuid, boolean) from public, anon;
revoke all on function public.admin_member_note_remove(bigint, uuid, text) from public, anon;
grant execute on function public.admin_member_notes(uuid) to authenticated, service_role;
grant execute on function public.admin_member_note(uuid, text, boolean) to authenticated, service_role;
grant execute on function public.admin_member_note_pin(bigint, uuid, boolean) to authenticated, service_role;
grant execute on function public.admin_member_note_remove(bigint, uuid, text) to authenticated, service_role;
