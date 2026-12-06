-- =====================================================================================================================
-- Creators (migration 42): their links and codes, the members who join through them, and half our buyer's premium on
-- what those members buy, paid monthly with a statement. The Super Trucker Creator Agreement, clauses 1, 6, 8, 10 and
-- 11; the register (docs/legal-basis.md) section 23.
--
-- * A creator has a code (bigrigdave) and a link (/c/bigrigdave). Someone whose first creator link is theirs, and who
--   opens an account within 30 days of using it, is their Referred Buyer (clause 6.2); a code typed when the account
--   is opened counts the same. Staff can attach or detach a member, with a reason. Never the creator's own account,
--   and never someone who was already a member (clause 1, "Referred Buyer").
-- * Every truck a Referred Buyer pays for earns the creator their rate (50%) of our buyer's premium on it, before GST
--   and without any transport (clause 1, "Buyer's Premium"). It's pending until the truck has been collected and the
--   claim window has passed with no claim open (clause 1, "Sale"), then earned. A sale cancelled before that earns
--   nothing; one cancelled after it is taken back on the next statement (clause 6.6), so a statement never changes
--   once it's issued.
-- * An agreement that has ended still pays on auctions that closed before it ended (clause 11.4).
-- * Statements are monthly, in Brisbane time: what was earned in a month is worked out on its last day. For a creator
--   registered for GST the statement is our recipient-created tax invoice (RCTI Determination 2023 ss 6(2), 7(b): we
--   work out the value, and issue it within 28 days of doing so). We pay by the 15th of the next month; under $50 rolls
--   over (clause 8.4); 47% is withheld for the ATO from a creator who hasn't quoted an ABN, on a payment over $75
--   before GST (clause 8.2).
-- * Creators see their own figures and statements, never a buyer's name or details (clauses 8.1, 10.1). Who joined
--   through whom is for our staff only.
-- =====================================================================================================================

insert into public.settings (key, value) values
  ('creators', '{"commission_rate": 0.5, "min_payout": 50, "no_abn_rate": 0.47, "no_abn_threshold": 75}')
on conflict (key) do nothing;

-- An Australian Business Number's check digits (the ATO's weighted sum), as src/lib/abn.ts checks them.
create or replace function public.abn_ok(p text) returns boolean
language sql immutable set search_path = public as $$
  select case when coalesce(p, '') ~ '^[1-9][0-9]{10}$' then
    ((substr(p, 1, 1)::int - 1) * 10 + substr(p, 2, 1)::int + substr(p, 3, 1)::int * 3 + substr(p, 4, 1)::int * 5
     + substr(p, 5, 1)::int * 7 + substr(p, 6, 1)::int * 9 + substr(p, 7, 1)::int * 11 + substr(p, 8, 1)::int * 13
     + substr(p, 9, 1)::int * 15 + substr(p, 10, 1)::int * 17 + substr(p, 11, 1)::int * 19) % 89 = 0
  else false end
$$;

-- The statement month something falls in: Brisbane's calendar month (the business runs on Brisbane time).
create or replace function public.brisbane_month(p_at timestamptz) returns date
language sql stable set search_path = public as $$
  select date_trunc('month', p_at at time zone 'Australia/Brisbane')::date
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The tables
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.creators (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$'),   -- src/lib/creators.ts CODE_RE
  name text not null check (length(btrim(name)) between 2 and 120),                -- who we pay (Schedule 1)
  handle text check (handle is null or length(handle) <= 120),                       -- their main account, e.g. @bigrigdave
  email text check (email is null or email ~ '^\S+@\S+\.\S+$'),
  user_id uuid unique references public.profiles(id) on delete set null,           -- their account, for their creator page
  status text not null default 'active' check (status in ('active', 'ended')),
  commission_rate numeric(5,4) not null default 0.5 check (commission_rate > 0 and commission_rate <= 1),
  abn text check (abn is null or abn ~ '^[0-9]{11}$'),
  business_name text check (business_name is null or length(business_name) <= 160),
  gst_registered boolean not null default false,
  no_abn_statement boolean not null default false,   -- the ATO's "Statement by a supplier" is on file: nothing withheld
  signed_on date,
  agreement_version text,
  note text check (note is null or length(note) <= 1000),                             -- staff only
  ended_at timestamptz,
  ended_reason text,
  statement_notice_month date,                        -- the last month we told them their statement was ready
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  constraint creators_gst_needs_abn check (not gst_registered or abn is not null),
  constraint creators_ended check ((status = 'ended') = (ended_at is not null))
);

create table if not exists public.creator_referrals (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.creators(id),
  via text not null check (via in ('link', 'code', 'staff')),
  used_at timestamptz,                                -- when they used the link (or typed the code)
  reason text,                                        -- staff: why
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  ended_at timestamptz,                               -- detached by staff (not a Referred Buyer after all)
  ended_reason text,
  ended_by uuid references public.profiles(id) on delete set null
);
create unique index if not exists creator_referrals_member on public.creator_referrals (member_id) where ended_at is null;
create index if not exists creator_referrals_creator on public.creator_referrals (creator_id, created_at desc) where ended_at is null;

create sequence if not exists public.creator_payment_seq;
create table if not exists public.creator_payments (
  id bigint generated always as identity primary key,
  number text not null unique default ('CP-' || lpad(nextval('public.creator_payment_seq')::text, 5, '0')),
  creator_id uuid not null references public.creators(id),
  through_month date not null,                        -- it paid everything earned up to the end of this month
  amount numeric(12,2) not null,                      -- the commission and its GST
  gst numeric(12,2) not null default 0,
  withheld numeric(12,2) not null default 0,          -- no ABN quoted: sent to the ATO
  paid numeric(12,2) not null,                        -- what went into their account
  ref text not null,
  paid_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null
);
create index if not exists creator_payments_creator on public.creator_payments (creator_id, paid_at desc);

create table if not exists public.creator_commissions (
  id bigint generated always as identity primary key,
  creator_id uuid not null references public.creators(id),
  invoice_id uuid references public.invoices(id),
  lot_id bigint references public.lots(id),
  kind text not null check (kind in ('commission', 'clawback', 'adjustment')),
  sale_at timestamptz,                                -- when the auction closed
  base numeric(12,2) not null default 0,              -- our buyer's premium on it: before GST, without transport
  rate numeric(5,4),
  amount numeric(12,2) not null,                      -- the creator's share (negative when it's taken back)
  gst numeric(12,2) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'earned', 'paid', 'void')),
  month date,                                         -- the statement it's on: the Brisbane month it was earned
  earned_at timestamptz,
  payment_id bigint references public.creator_payments(id),
  note text,                                          -- shown on the creator's statement
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  constraint creator_commissions_earned check (status not in ('earned', 'paid') or (earned_at is not null and month is not null)),
  constraint creator_commissions_paid check ((status = 'paid') = (payment_id is not null)),
  constraint creator_commissions_sale check (kind = 'adjustment' or invoice_id is not null)
);
create unique index if not exists creator_commissions_one on public.creator_commissions (invoice_id) where kind = 'commission';
create unique index if not exists creator_commissions_back on public.creator_commissions (invoice_id) where kind = 'clawback';
create index if not exists creator_commissions_month on public.creator_commissions (creator_id, month);
create index if not exists creator_commissions_pending on public.creator_commissions (invoice_id) where status = 'pending';
create index if not exists creator_commissions_due on public.creator_commissions (creator_id, month) where status = 'earned';
create index if not exists creator_commissions_payment on public.creator_commissions (payment_id) where payment_id is not null;
create index if not exists creator_commissions_recent on public.creator_commissions (creator_id, created_at desc);

-- Staff read everything (the admin pages use the server); creators read their own figures only through my_creator()
-- and creator_statement(), never these tables, and nobody writes them except through the functions below.
alter table public.creators enable row level security;
alter table public.creator_referrals enable row level security;
alter table public.creator_payments enable row level security;
alter table public.creator_commissions enable row level security;
drop policy if exists creators_read on public.creators;
create policy creators_read on public.creators for select using ((select public.is_admin()));
drop policy if exists creator_referrals_read on public.creator_referrals;
create policy creator_referrals_read on public.creator_referrals for select using ((select public.is_admin()));
drop policy if exists creator_payments_read on public.creator_payments;
create policy creator_payments_read on public.creator_payments for select using ((select public.is_admin()));
drop policy if exists creator_commissions_read on public.creator_commissions;
create policy creator_commissions_read on public.creator_commissions for select using ((select public.is_admin()));

do $$
declare t text;
begin
  foreach t in array array['creators', 'creator_referrals', 'creator_payments', 'creator_commissions'] loop
    execute format('drop trigger if exists zz_audit_admin on public.%I', t);
    execute format('create trigger zz_audit_admin after insert or update or delete on public.%I for each row execute function public.audit_admin_write(%L)', t, 'id');
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Who is a Referred Buyer (clause 6.2)
-- ---------------------------------------------------------------------------------------------------------------------
-- 'link' and 'code': a new account, opened no earlier than the link was used (5 minutes' grace for clocks) and within
-- 30 days of it; the account was opened in the last 2 days (this runs as they join). 'staff': anyone who joined after
-- the creator's link existed, with a reason. Never the creator's own account, never someone already attached.
create or replace function public.creator_attach_core(p_member uuid, p_creator uuid, p_via text, p_used_at timestamptz,
  p_reason text, p_by uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c creators%rowtype; v_joined timestamptz;
begin
  select * into c from creators where id = p_creator;
  if not found or c.status <> 'active' then return 'creator_not_active'; end if;
  select created_at into v_joined from profiles where id = p_member;
  if v_joined is null then return 'member_not_found'; end if;
  if c.user_id = p_member then return 'creator_own_account'; end if;
  perform pg_advisory_xact_lock(hashtext('creator-ref:' || p_member::text));
  if exists (select 1 from creator_referrals where member_id = p_member and ended_at is null) then return 'creator_already'; end if;
  if p_via in ('link', 'code') then
    if p_used_at is null or v_joined < p_used_at - interval '5 minutes' or v_joined < now() - interval '2 days' then
      return 'creator_member_older';
    end if;
    if v_joined > p_used_at + interval '30 days' then return 'creator_link_expired'; end if;
  elsif v_joined < c.created_at then
    return 'creator_member_older';
  end if;
  insert into creator_referrals (member_id, creator_id, via, used_at, reason, created_by)
    values (p_member, p_creator, p_via, p_used_at, nullif(btrim(coalesce(p_reason, '')), ''), p_by);
  -- anything they've already paid for (a member attached by staff after buying)
  perform creator_accrue(i.id) from invoices i where i.buyer_id = p_member and i.status = 'paid';
  return 'attached';
end $$;

-- As someone joins (the server, after checking the link's signature): the link they used first, or else the code they
-- typed on the sign-up form (kept with their sign-in as creator_code).
create or replace function public.creator_claim(p_member uuid, p_code text, p_used_at timestamptz) returns text
language plpgsql security definer set search_path = public as $$
declare v_res text := 'none'; v_creator uuid; v_typed text; v_joined timestamptz;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if p_code is not null then
    select id into v_creator from creators where code = lower(btrim(p_code));
    if v_creator is not null then
      v_res := creator_attach_core(p_member, v_creator, 'link', p_used_at, null, null);
      if v_res in ('attached', 'creator_already', 'creator_member_older', 'creator_own_account') then return v_res; end if;
    end if;
  end if;
  select lower(btrim(raw_user_meta_data ->> 'creator_code')) into v_typed from auth.users where id = p_member;
  v_typed := regexp_replace(coalesce(v_typed, ''), '^@', '');
  if v_typed = '' then return v_res; end if;
  select id into v_creator from creators where code = v_typed;
  if v_creator is null then return 'creator_unknown'; end if;
  select created_at into v_joined from profiles where id = p_member;
  return creator_attach_core(p_member, v_creator, 'code', v_joined, null, null);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The commission on a sale (clauses 1, 6 and 11.4)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.creator_accrue(p_invoice uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare i record; c record; v_close timestamptz; v_base numeric; v_amt numeric; v_id bigint;
begin
  select inv.id, inv.lot_id, inv.buyer_id, inv.status, inv.premium, inv.transport, inv.created_at, l.ends_at
    into i from invoices inv left join lots l on l.id = inv.lot_id where inv.id = p_invoice;
  if not found or i.status <> 'paid' then return false; end if;
  select cr.* into c from creator_referrals r join creators cr on cr.id = r.creator_id
   where r.member_id = i.buyer_id and r.ended_at is null;
  if not found then return false; end if;
  -- when the auction closed (never later than the sale's invoice); after the agreement ends, only earlier auctions
  v_close := least(coalesce(i.ends_at, i.created_at), i.created_at);
  if c.status <> 'active' and not (c.ended_at is not null and v_close < c.ended_at) then return false; end if;
  -- never the creator's own purchases, or their business's (clause 6.5(a))
  if i.buyer_id = c.user_id then return false; end if;
  if c.abn is not null and exists (select 1 from profiles p where p.id = i.buyer_id and regexp_replace(coalesce(p.abn, ''), '\D', '', 'g') = c.abn) then
    return false;
  end if;
  v_base := greatest(coalesce(i.premium, 0) - coalesce(i.transport, 0), 0);
  v_amt := round(v_base * c.commission_rate, 2);
  insert into creator_commissions (creator_id, invoice_id, lot_id, kind, sale_at, base, rate, amount, gst, status)
  values (c.id, i.id, i.lot_id, 'commission', v_close, v_base, c.commission_rate, v_amt,
          case when c.gst_registered then round(v_amt * 0.10, 2) else 0 end, 'pending')
  on conflict (invoice_id) where kind = 'commission' do nothing
  returning id into v_id;
  return v_id is not null;
end $$;

-- A sale cancelled, or a member who wasn't a Referred Buyer after all: nothing for a commission still pending; one
-- already earned (on an issued statement) or paid is taken back on the next statement (clause 6.6).
create or replace function public.creator_take_back(p_invoice uuid, p_why text) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; m int := 0;
begin
  update creator_commissions set status = 'void', note = coalesce(note, p_why)
   where invoice_id = p_invoice and kind = 'commission' and status = 'pending';
  get diagnostics n = row_count;
  insert into creator_commissions (creator_id, invoice_id, lot_id, kind, sale_at, base, rate, amount, gst, status, month, earned_at, note, created_by)
  select x.creator_id, x.invoice_id, x.lot_id, 'clawback', x.sale_at, x.base, x.rate, -x.amount, -x.gst, 'earned',
         brisbane_month(now()), now(), p_why, (select auth.uid())
    from creator_commissions x
   where x.invoice_id = p_invoice and x.kind = 'commission' and x.status in ('earned', 'paid')
  on conflict (invoice_id) where kind = 'clawback' do nothing;
  get diagnostics m = row_count;
  return n + m;
end $$;

-- Paid in full: the commission starts (pending). Cancelled: taken back.
create or replace function public.creator_invoice_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status is distinct from 'paid') then
    perform creator_accrue(new.id);
  elsif new.status = 'cancelled' and tg_op = 'UPDATE' and old.status is distinct from 'cancelled' then
    perform creator_take_back(new.id, 'Sale cancelled (clause 6.6)');
  end if;
  return null;
end $$;
drop trigger if exists creator_invoice_status on public.invoices;
create trigger creator_invoice_status after insert or update of status on public.invoices
  for each row when (new.status in ('paid', 'cancelled')) execute function public.creator_invoice_status();

-- The clock: a Sale is complete once the truck has been collected and the claim window has passed with no claim open
-- (the same test as a seller's payout, release_payouts()). In the first week of a month, each creator with a statement
-- for the month just ended is told it's ready.
create or replace function public.creator_commission_sweep() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; v_last date := (brisbane_month(now()) - interval '1 month')::date; c record;
  v_label text := to_char((brisbane_month(now()) - interval '1 month')::date, 'FMMonth YYYY');
begin
  update creator_commissions x set status = 'earned', earned_at = now(), month = brisbane_month(now())
    from invoices i
   where x.status = 'pending' and x.kind = 'commission' and i.id = x.invoice_id and i.status = 'paid'
     and i.collected_at is not null and i.claim_until is not null and i.claim_until <= now()
     and not exists (select 1 from claims cl where cl.invoice_id = i.id and cl.status = 'open');
  get diagnostics n = row_count;
  if extract(day from now() at time zone 'Australia/Brisbane') <= 7 then
    for c in
      select cr.id, cr.user_id from creators cr
       where cr.user_id is not null and cr.statement_notice_month is distinct from v_last
         and exists (select 1 from creator_commissions x where x.creator_id = cr.id and x.month = v_last and x.status in ('earned', 'paid'))
       limit 500
    loop
      perform queue_notice(c.user_id, 'creator', 'Your ' || v_label || ' creator statement is ready',
        'See what you earned in ' || v_label || ' on your creator page. We pay by the 15th, once what''s due reaches $'
          || to_char(coalesce(setting_num('creators', 'min_payout'), 50), 'FM999,990') || '.',
        '/account/creator?m=' || to_char(v_last, 'YYYY-MM'), 'creator-statement:' || c.id || ':' || to_char(v_last, 'YYYY-MM'));
      update creators set statement_notice_month = v_last where id = c.id;
      n := n + 1;
    end loop;
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Staff: creators, members, adjustments, payments (two-step admins; the server records each in the admin log)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_creator_save(p_id uuid, p_code text, p_name text, p_handle text, p_email text,
  p_abn text, p_business text, p_gst boolean, p_no_abn_statement boolean, p_rate numeric, p_signed_on date,
  p_version text, p_note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_code text := regexp_replace(lower(btrim(coalesce(p_code, ''))), '^@', '');
  v_abn text := nullif(regexp_replace(coalesce(p_abn, ''), '[\s-]', '', 'g'), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_rate numeric := coalesce(p_rate, setting_num('creators', 'commission_rate'), 0.5);
  v_user uuid; v_id uuid := p_id; v_old creators%rowtype;
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if v_code !~ '^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$' then raise exception 'creator_code_bad'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'creator_name_needed'; end if;
  if v_abn is not null and not abn_ok(v_abn) then raise exception 'creator_abn_bad'; end if;
  if coalesce(p_gst, false) and v_abn is null then raise exception 'creator_gst_needs_abn'; end if;
  if v_rate <= 0 or v_rate > 1 then raise exception 'creator_rate_bad'; end if;
  if v_email is not null and v_email !~ '^\S+@\S+\.\S+$' then raise exception 'creator_email_bad'; end if;
  if exists (select 1 from creators where code = v_code and id is distinct from p_id) then raise exception 'creator_code_taken'; end if;
  -- their account, for their creator page: the member with that email, unless it's another creator's
  if v_email is not null then
    select id into v_user from profiles where lower(email) = v_email order by created_at limit 1;
    if v_user is not null and exists (select 1 from creators where user_id = v_user and id is distinct from p_id) then
      raise exception 'creator_account_taken';
    end if;
  end if;
  if p_id is null then
    insert into creators (code, name, handle, email, user_id, commission_rate, abn, business_name, gst_registered,
      no_abn_statement, signed_on, agreement_version, note, created_by)
    values (v_code, btrim(p_name), nullif(btrim(coalesce(p_handle, '')), ''), v_email, v_user, v_rate, v_abn,
      nullif(btrim(coalesce(p_business, '')), ''), coalesce(p_gst, false), coalesce(p_no_abn_statement, false) and v_abn is null,
      p_signed_on, nullif(btrim(coalesce(p_version, '')), ''), nullif(btrim(coalesce(p_note, '')), ''), (select auth.uid()))
    returning id into v_id;
  else
    select * into v_old from creators where id = p_id for update;
    if not found then raise exception 'not_found'; end if;
    -- the code is on their posts: it can't change once anyone has joined with it or it has earned anything
    if v_code <> v_old.code and (exists (select 1 from creator_referrals where creator_id = p_id)
                               or exists (select 1 from creator_commissions where creator_id = p_id)) then
      raise exception 'creator_code_locked';
    end if;
    update creators set code = v_code, name = btrim(p_name), handle = nullif(btrim(coalesce(p_handle, '')), ''), email = v_email,
      user_id = coalesce(user_id, v_user), commission_rate = v_rate, abn = v_abn, business_name = nullif(btrim(coalesce(p_business, '')), ''),
      gst_registered = coalesce(p_gst, false), no_abn_statement = coalesce(p_no_abn_statement, false) and v_abn is null,
      signed_on = p_signed_on, agreement_version = nullif(btrim(coalesce(p_version, '')), ''), note = nullif(btrim(coalesce(p_note, '')), '')
    where id = p_id;
  end if;
  return v_id;
end $$;

-- The agreement ended (clause 11): the link stops counting new members; auctions already closed still pay (11.4).
create or replace function public.admin_creator_end(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'creator_reason_needed'; end if;
  update creators set status = 'ended', ended_at = now(), ended_reason = btrim(p_reason) where id = p_id and status = 'active';
  if not found then raise exception 'creator_not_active'; end if;
end $$;

-- Ended by mistake: active again, and anything their members paid for in the meantime counts.
create or replace function public.admin_creator_reinstate(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  update creators set status = 'active', ended_at = null, ended_reason = null where id = p_id and status = 'ended';
  if not found then raise exception 'creator_not_ended'; end if;
  perform creator_accrue(i.id)
     from creator_referrals r join invoices i on i.buyer_id = r.member_id and i.status = 'paid'
    where r.creator_id = p_id and r.ended_at is null;
end $$;

create or replace function public.admin_creator_attach(p_member uuid, p_creator uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_res text;
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'creator_reason_needed'; end if;
  v_res := creator_attach_core(p_member, p_creator, 'staff', null, p_reason, (select auth.uid()));
  if v_res <> 'attached' then raise exception '%', v_res; end if;
end $$;

-- Not a Referred Buyer after all (their household or business, or our records were wrong): what they've bought stops
-- counting. The reason stays with our records; the statement says only that it doesn't count.
create or replace function public.admin_creator_detach(p_member uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare r creator_referrals%rowtype;
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'creator_reason_needed'; end if;
  select * into r from creator_referrals where member_id = p_member and ended_at is null for update;
  if not found then raise exception 'creator_not_attached'; end if;
  update creator_referrals set ended_at = now(), ended_reason = btrim(p_reason), ended_by = (select auth.uid()) where id = r.id;
  perform creator_take_back(x.invoice_id, 'Not one of your Referred Buyers (clause 6.5)')
     from creator_commissions x join invoices i on i.id = x.invoice_id
    where x.creator_id = r.creator_id and x.kind = 'commission' and i.buyer_id = p_member;
end $$;

-- A correction on the next statement, before GST (GST is added for a creator registered for it). The reason is shown
-- on their statement.
create or replace function public.admin_creator_adjust(p_creator uuid, p_amount numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare c creators%rowtype;
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000 then raise exception 'creator_amount_bad'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'creator_reason_needed'; end if;
  select * into c from creators where id = p_creator;
  if not found then raise exception 'not_found'; end if;
  insert into creator_commissions (creator_id, kind, amount, gst, status, month, earned_at, note, created_by)
  values (p_creator, 'adjustment', round(p_amount, 2), case when c.gst_registered then round(round(p_amount, 2) * 0.10, 2) else 0 end,
          'earned', brisbane_month(now()), now(), btrim(p_reason), (select auth.uid()));
end $$;

-- What each creator is owed for the months that have ended (paid by the 15th; under the minimum rolls over).
create or replace function public.creator_payments_due()
returns table (creator_id uuid, code text, name text, email text, abn text, gst_registered boolean, lines int,
  amount numeric, gst numeric, withheld numeric, to_pay numeric, below_minimum boolean, through_month date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare v_min numeric := coalesce(setting_num('creators', 'min_payout'), 50);
  v_rate numeric := coalesce(setting_num('creators', 'no_abn_rate'), 0.47);
  v_floor numeric := coalesce(setting_num('creators', 'no_abn_threshold'), 75);
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  return query
  with t as (
    select x.creator_id cid, count(*)::int n, sum(x.amount) a, sum(x.gst) g, max(x.month) m
      from creator_commissions x where x.status = 'earned' and x.month < brisbane_month(now())
     group by x.creator_id
  ), w as (
    select t.*, c.code c_code, c.name c_name, c.email c_email, c.abn c_abn, c.gst_registered c_gst,
      case when c.abn is null and not c.no_abn_statement and t.a > v_floor then round((t.a + t.g) * v_rate, 2) else 0 end wh
      from t join creators c on c.id = t.cid
  )
  select w.cid, w.c_code, w.c_name, w.c_email, w.c_abn, w.c_gst, w.n, w.a, w.g, w.wh, w.a + w.g - w.wh, w.a + w.g < v_min, w.m
    from w order by w.a + w.g desc;
end $$;

-- Each creator at a glance (Admin → Creators): members counted for them, and their money waiting, owed and paid.
create or replace function public.creator_overview()
returns table (creator_id uuid, joined int, joined_30d int, pending numeric, unpaid numeric, paid numeric, last_joined timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  return query
  select c.id,
    (select count(*)::int from creator_referrals r where r.creator_id = c.id and r.ended_at is null),
    (select count(*)::int from creator_referrals r where r.creator_id = c.id and r.ended_at is null and r.created_at > now() - interval '30 days'),
    (select coalesce(sum(x.amount + x.gst), 0) from creator_commissions x where x.creator_id = c.id and x.status = 'pending'),
    (select coalesce(sum(x.amount + x.gst), 0) from creator_commissions x where x.creator_id = c.id and x.status = 'earned'),
    (select coalesce(sum(p.amount), 0) from creator_payments p where p.creator_id = c.id),
    (select max(r.created_at) from creator_referrals r where r.creator_id = c.id and r.ended_at is null)
  from creators c;
end $$;

-- Paid: everything earned in the months that have ended, in one transfer (clause 8). 47% withheld for the ATO from a
-- creator who hasn't quoted an ABN (and hasn't given us the ATO's statement that none is needed), on a payment over
-- $75 before GST.
create or replace function public.admin_creator_pay(p_creator uuid, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c creators%rowtype; v_this date := brisbane_month(now()); v_amount numeric; v_gst numeric; v_lines int; v_through date;
  v_withheld numeric := 0; v_id bigint; v_no text;
begin
  if not is_admin() and coalesce((select auth.role()), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if length(btrim(coalesce(p_ref, ''))) < 3 then raise exception 'creator_ref_needed'; end if;
  select * into c from creators where id = p_creator for update;
  if not found then raise exception 'not_found'; end if;
  perform 1 from creator_commissions where creator_id = p_creator and status = 'earned' and month < v_this for update;
  select coalesce(sum(amount), 0), coalesce(sum(gst), 0), count(*), max(month) into v_amount, v_gst, v_lines, v_through
    from creator_commissions where creator_id = p_creator and status = 'earned' and month < v_this;
  if v_lines = 0 then raise exception 'creator_nothing_due'; end if;
  if v_amount + v_gst < coalesce(setting_num('creators', 'min_payout'), 50) then raise exception 'creator_below_minimum'; end if;
  if c.abn is null and not c.no_abn_statement and v_amount > coalesce(setting_num('creators', 'no_abn_threshold'), 75) then
    v_withheld := round((v_amount + v_gst) * coalesce(setting_num('creators', 'no_abn_rate'), 0.47), 2);
  end if;
  insert into creator_payments (creator_id, through_month, amount, gst, withheld, paid, ref, created_by)
    values (p_creator, v_through, v_amount + v_gst, v_gst, v_withheld, v_amount + v_gst - v_withheld, btrim(p_ref), (select auth.uid()))
    returning id, number into v_id, v_no;
  update creator_commissions set status = 'paid', payment_id = v_id
   where creator_id = p_creator and status = 'earned' and month < v_this;
  return jsonb_build_object('id', v_id, 'number', v_no, 'amount', v_amount + v_gst, 'gst', v_gst, 'withheld', v_withheld,
    'paid', v_amount + v_gst - v_withheld, 'lines', v_lines);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. What a creator sees: their page and their monthly statements (and staff, for any creator)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.creator_statement(p_creator uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c creators%rowtype; v_month date := date_trunc('month', p_month)::date; v_lines jsonb; v_amount numeric; v_gst numeric;
  v_unpaid numeric; v_pays jsonb;
begin
  select * into c from creators where id = p_creator;
  if not found then raise exception 'not_found'; end if;
  if not (is_admin() or coalesce((select auth.role()), '') = 'service_role' or c.user_id = (select auth.uid())) then
    raise exception 'forbidden';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', l.title, 'lot', x.lot_id, 'sale_at', x.sale_at,
      'earned_at', x.earned_at, 'base', x.base, 'rate', x.rate, 'amount', x.amount, 'gst', x.gst, 'status', x.status, 'note', x.note,
      'payment', p.number) order by x.earned_at, x.id), '[]'::jsonb),
    coalesce(sum(x.amount), 0), coalesce(sum(x.gst), 0)
    into v_lines, v_amount, v_gst
    from creator_commissions x left join lots l on l.id = x.lot_id left join creator_payments p on p.id = x.payment_id
   where x.creator_id = p_creator and x.month = v_month and x.status in ('earned', 'paid');
  -- still owed for this month and any before it (under the minimum rolls over)
  select coalesce(sum(amount + gst), 0) into v_unpaid from creator_commissions
   where creator_id = p_creator and status = 'earned' and month <= v_month;
  select coalesce(jsonb_agg(jsonb_build_object('number', p.number, 'paid_at', p.paid_at, 'amount', p.amount, 'gst', p.gst,
      'withheld', p.withheld, 'paid', p.paid, 'ref', p.ref) order by p.paid_at), '[]'::jsonb)
    into v_pays from creator_payments p
   where p.creator_id = p_creator and exists (select 1 from creator_commissions x where x.payment_id = p.id and x.month = v_month);
  return jsonb_build_object(
    'creator', jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'business_name', c.business_name, 'abn', c.abn,
      'gst_registered', c.gst_registered, 'no_abn_statement', c.no_abn_statement, 'status', c.status, 'email', c.email),
    'month', v_month, 'closed', v_month < brisbane_month(now()), 'lines', v_lines, 'amount', v_amount, 'gst', v_gst,
    'total', v_amount + v_gst, 'unpaid', v_unpaid, 'payments', v_pays,
    'min_payout', coalesce(setting_num('creators', 'min_payout'), 50),
    'no_abn_rate', coalesce(setting_num('creators', 'no_abn_rate'), 0.47),
    'no_abn_threshold', coalesce(setting_num('creators', 'no_abn_threshold'), 75));
end $$;

create or replace function public.my_creator() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c creators%rowtype; v_this date := brisbane_month(now());
begin
  select * into c from creators where user_id = (select auth.uid());
  if not found then return null; end if;
  return jsonb_build_object(
    'id', c.id, 'code', c.code, 'name', c.name, 'status', c.status, 'rate', c.commission_rate, 'gst_registered', c.gst_registered,
    'abn', c.abn is not null, 'no_abn_statement', c.no_abn_statement, 'ended_at', c.ended_at, 'signed_on', c.signed_on,
    'joined', (select count(*) from creator_referrals r where r.creator_id = c.id and r.ended_at is null),
    'pending', (select coalesce(sum(amount + gst), 0) from creator_commissions where creator_id = c.id and status = 'pending'),
    'pending_count', (select count(*) from creator_commissions where creator_id = c.id and status = 'pending'),
    'unpaid', (select coalesce(sum(amount + gst), 0) from creator_commissions where creator_id = c.id and status = 'earned'),
    'due', (select coalesce(sum(amount + gst), 0) from creator_commissions where creator_id = c.id and status = 'earned' and month < v_this),
    'paid', (select coalesce(sum(paid), 0) from creator_payments where creator_id = c.id),
    'withheld', (select coalesce(sum(withheld), 0) from creator_payments where creator_id = c.id),
    'min_payout', coalesce(setting_num('creators', 'min_payout'), 50),
    'months', (select coalesce(jsonb_agg(t.m order by t.m desc), '[]'::jsonb)
                 from (select distinct month m from creator_commissions where creator_id = c.id and status in ('earned', 'paid')) t),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', l.title, 'sale_at', x.sale_at,
                'base', x.base, 'rate', x.rate, 'amount', x.amount, 'gst', x.gst, 'status', x.status, 'month', x.month, 'note', x.note)
                order by x.created_at desc, x.id desc), '[]'::jsonb)
                from (select * from creator_commissions where creator_id = c.id order by created_at desc, id desc limit 100) x
                left join lots l on l.id = x.lot_id),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('number', p.number, 'paid_at', p.paid_at, 'amount', p.amount,
                   'withheld', p.withheld, 'paid', p.paid) order by p.paid_at desc), '[]'::jsonb)
                   from (select * from creator_payments where creator_id = c.id order by paid_at desc limit 24) p));
end $$;

-- The member's own record: now also whether they're a creator (their creator page in the account menu).
create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) || jsonb_build_object(
    'watch_count', (select count(*) from watchlist w where w.user_id = p.id),
    'unread', (select count(*) from notifications n where n.user_id = p.id and n.read_at is null),
    'is_seller', exists (select 1 from lots l where l.seller_id = p.id),
    'is_creator', exists (select 1 from creators c where c.user_id = p.id),
    'terms_current', p.terms_version is not distinct from (select value->>'buyer_version' from settings where key = 'terms'),
    'pay_mode', pay_mode(),
    'payment_ok', case pay_mode() when 'deposit' then deposit_balance(p.id) >= deposit_for(1)
                                  when 'card' then p.payment_method_id is not null
                                  when 'hold' then card_ok(p)
                                  else true end,
    'card_expired', p.payment_method_id is not null and not card_ok(p),
    'deposit', case when pay_mode() = 'deposit' then deposit_summary(p.id) end)
  from profiles p where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke execute on function public.creator_attach_core(uuid, uuid, text, timestamptz, text, uuid) from public, anon, authenticated;
revoke execute on function public.creator_accrue(uuid) from public, anon, authenticated;
revoke execute on function public.creator_take_back(uuid, text) from public, anon, authenticated;
revoke execute on function public.creator_invoice_status() from public, anon, authenticated;
revoke execute on function public.creator_claim(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.creator_commission_sweep() from public, anon, authenticated;
grant execute on function public.creator_claim(uuid, text, timestamptz) to service_role;
grant execute on function public.creator_commission_sweep() to service_role;

revoke execute on function public.admin_creator_save(uuid, text, text, text, text, text, text, boolean, boolean, numeric, date, text, text) from public, anon;
revoke execute on function public.admin_creator_end(uuid, text) from public, anon;
revoke execute on function public.admin_creator_reinstate(uuid) from public, anon;
revoke execute on function public.admin_creator_attach(uuid, uuid, text) from public, anon;
revoke execute on function public.admin_creator_detach(uuid, text) from public, anon;
revoke execute on function public.admin_creator_adjust(uuid, numeric, text) from public, anon;
revoke execute on function public.admin_creator_pay(uuid, text) from public, anon;
revoke execute on function public.creator_payments_due() from public, anon;
revoke execute on function public.creator_overview() from public, anon;
grant execute on function public.creator_overview() to authenticated, service_role;
revoke execute on function public.creator_statement(uuid, date) from public, anon;
revoke execute on function public.my_creator() from public, anon;
grant execute on function public.admin_creator_save(uuid, text, text, text, text, text, text, boolean, boolean, numeric, date, text, text) to authenticated, service_role;
grant execute on function public.admin_creator_end(uuid, text) to authenticated, service_role;
grant execute on function public.admin_creator_reinstate(uuid) to authenticated, service_role;
grant execute on function public.admin_creator_attach(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.admin_creator_detach(uuid, text) to authenticated, service_role;
grant execute on function public.admin_creator_adjust(uuid, numeric, text) to authenticated, service_role;
grant execute on function public.admin_creator_pay(uuid, text) to authenticated, service_role;
grant execute on function public.creator_payments_due() to authenticated, service_role;
grant execute on function public.creator_statement(uuid, date) to authenticated, service_role;
grant execute on function public.my_creator() to authenticated, service_role;
