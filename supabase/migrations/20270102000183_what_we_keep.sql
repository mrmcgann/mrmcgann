-- 183: what we keep is no use to a thief (build 29; docs/legal-basis.md section 134; CLAUDE.md, "Security").
--
-- Somebody who walks off with a copy of the database (a backup, a dump, a log-in to it) walks off with what's in it. So what would hurt
-- people most isn't in it, or not in a way anybody else can read:
--   1. the accounts members are paid into, their PayIDs and their passwords are sealed by the API with a key the database never has
--      (Security/Vault.cs), and an account number's worn down to its last three digits once its cash-out's long paid;
--   2. a date of birth is asked for once, to see they're 18, and isn't kept: only a mark that says whether the same one's given again;
--   3. the codes that say two accounts share a mobile, an address or a bank account (migration 99), or that somebody's been closed before
--      (migration 17), are made with a key too: a list of every mobile in Australia can't be run through them;
--   4. and everything about a person that's needed for a while has an end to that while.
-- The list of all of it, and for how long, is docs/what-we-keep.md: the database's own test holds every table to it.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Sealed
-- ---------------------------------------------------------------------------------------------------------------------

-- As it's kept: "s:", a mark for that account whoever gives it, the number sealed, and its last three digits ("s:<mark>:<key>.<sealed>:678").
-- Once it's long paid: "x:<mark>::678". The API opens one where it has to be paid to, and nowhere else. Plain digits still go in (the version
-- before's), and the API's clock seals them.
-- safe: everything the version before writes still goes in
alter table public.seller_bank drop constraint if exists seller_bank_account_number_check, drop constraint if exists seller_bank_payid_check;
-- safe: a row a seller, and everything there is goes in
alter table public.seller_bank
  add constraint seller_bank_account_number_check check (account_number ~ '^([0-9]{5,10}|s:[0-9a-f]{32}:[0-9a-f]{8}[.][A-Za-z0-9_-]{40,80}:[0-9]{3})$'),
  add constraint seller_bank_payid_check check (payid is null or (payid !~ '^[sx]:' and char_length(payid) between 5 and 120) or (payid ~ '^s:[0-9a-f]{32}:[0-9a-f]{8}[.][A-Za-z0-9_-]{40,}:$' and char_length(payid) <= 760));
-- safe: everything the version before writes still goes in
alter table public.balance_withdrawals drop constraint if exists balance_withdrawals_account_number_check;
-- safe: a row a cash-out, and everything there is goes in
alter table public.balance_withdrawals
  add constraint balance_withdrawals_account_number_check check (account_number ~ '^([0-9]{5,10}|s:[0-9a-f]{32}:[0-9a-f]{8}[.][A-Za-z0-9_-]{40,80}:[0-9]{3}|x:[0-9a-f]{32}::[0-9]{3})$');

-- A password's bcrypt hash, sealed: "e:" to the email it was joined with, then "u:" to the account (the clock's).
-- safe: nothing's in this table until the data move, when our own sign-in takes over
alter table signin.accounts drop constraint if exists accounts_password_hash_check;
-- safe: nothing's in this table until the data move, and it takes everything the version before makes
alter table signin.accounts add constraint accounts_password_hash_check check (password_hash ~ '^(\$2[aby]\$\d\d\$|[ue]:[0-9a-f]{8}[.][A-Za-z0-9_-]{60,200}$)');
-- safe: nothing's in this table until the data move, when our own sign-in takes over
alter table signin.challenges drop constraint if exists challenges_hash_check;
-- safe: nothing's in this table until the data move, and it takes everything the version before makes
alter table signin.challenges add constraint challenges_hash_check check (hash ~ '^(\$2[aby]\$\d\d\$|[ue]:[0-9a-f]{8}[.][A-Za-z0-9_-]{60,200}$)');

-- Whether two are the same account (migration 99): a sealed one's mark, which is made from its BSB and number.
create or replace function public.bank_key(p_bsb text, p_account text) returns text
language sql immutable set search_path = public as $$
  select case when p_account ~ '^[sx]:[0-9a-f]{32}:' then substr(p_account, 3, 32)
    when length(regexp_replace(coalesce(p_bsb, ''), '\D', '', 'g')) = 6
               and length(ltrim(regexp_replace(coalesce(p_account, ''), '\D', '', 'g'), '0')) >= 4
    then regexp_replace(p_bsb, '\D', '', 'g') || ':' || ltrim(regexp_replace(p_account, '\D', '', 'g'), '0') end
$$;

-- safe: sealing an account isn't a seller changing it, and that's all that's different (migration 99's otherwise)
create or replace function public.seller_bank_pattern() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_open int; v_live int;
begin
  begin
    perform identity_key_put(new.seller_id, 'bank', bank_key(new.bsb, new.account_number), 'seller_bank');
    if tg_op = 'UPDATE' and platform_mode() and not only_sealing()
       and bank_key(old.bsb, old.account_number) is distinct from bank_key(new.bsb, new.account_number) then
      select count(*) into v_open from invoices i join lots l on l.id = i.lot_id
       where l.seller_id = new.seller_id and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled');
      select count(*) into v_live from lots where seller_id = new.seller_id and status = 'live';
      if v_open > 0 or v_live > 0 then
        perform pattern_put('bank_changed', new.seller_id, null, jsonb_build_object('open', v_open, 'live', v_live, 'changed_at', now()), now());
      end if;
    end if;
  exception when others then
    raise warning 'bank change not looked at for %: %', new.seller_id, sqlerrm;
  end;
  return new;
end $$;

-- safe: nor is sealing a password changing it (migration 140's otherwise)
create or replace function public.api_forget_own_password() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not only_sealing() and old.password_hash is not null and new.password_hash is distinct from old.password_hash then
    delete from public.api_grants where user_id = new.user_id;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Cash-outs: the account as the API gives it, and how long one waits said to whoever's waiting
-- ---------------------------------------------------------------------------------------------------------------------

-- Migration 50's request_withdrawal(), with the account number kept as it's given: sealed.
create or replace function public.cash_out(p_amount numeric, p_name text, p_bsb text, p_account text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_amount numeric := round(coalesce(p_amount, 0), 2); v_fee numeric := balance_setting('withdrawal_fee', 4.10);
  v_bal numeric; w public.balance_withdrawals%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if exists (select 1 from profiles where id = v_uid and suspended) then raise exception 'account_suspended'; end if;
  perform pg_advisory_xact_lock(hashtext('balance:' || v_uid::text));
  if exists (select 1 from balance_withdrawals where user_id = v_uid and status = 'requested') then raise exception 'withdrawal_open'; end if;
  if v_amount < greatest(balance_setting('min_withdrawal', 10), v_fee + 1) then
    raise exception 'withdrawal_min:%', greatest(balance_setting('min_withdrawal', 10), v_fee + 1);
  end if;
  v_bal := balance_of(v_uid);
  if v_amount > v_bal then raise exception 'withdrawal_over:%', v_bal; end if;
  insert into balance_withdrawals (user_id, amount, fee, payout, account_name, bsb, account_number)
  values (v_uid, v_amount, v_fee, v_amount - v_fee, trim(p_name), regexp_replace(coalesce(p_bsb, ''), '\D', '', 'g'),
          p_account)
  returning * into w;
  insert into balance_entries (user_id, kind, amount, withdrawal_id, note)
  values (v_uid, 'withdrawal', -v_amount, w.id, 'Withdrawal to your bank ($' || to_char(w.fee, 'FM990.00') || ' fee)');
  perform queue_staff_email(null::bigint, 'Withdrawal to pay: $' || to_char(w.payout, 'FM999,990.00'),
    'A member asked to withdraw $' || to_char(w.amount, 'FM999,990.00') || ' (pay them $' || to_char(w.payout, 'FM999,990.00')
      || ' after the fee). Pay it from Admin, Balances.', '/admin/balances', 'withdrawal:' || w.id);
  return jsonb_build_object('id', w.id, 'amount', w.amount, 'fee', w.fee, 'payout', w.payout);
end $$;

create or replace function public.request_withdrawal(p_amount numeric, p_name text, p_bsb text, p_account text) returns jsonb
language sql security definer set search_path = public as $$
  select cash_out(p_amount, p_name, p_bsb, regexp_replace(coalesce(p_account, ''), '\D', '', 'g'))
$$;

-- safe: a cash-out says how long it waits and why, and that's all that's different (migration 133's otherwise)
create or replace function public.my_balance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'balance', balance_of(auth.uid()),
    'authenticated_at', (select authenticated_at from profiles where id = auth.uid()),
    'settings', coalesce((select value from settings where key = 'balance'), '{}'::jsonb),
    -- AutoPay (migration 133): whether it's on, its card, and the week's charge
    'autopay', autopay_doc(auth.uid()),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'amount', e.amount, 'note', e.note,
                          'lot_id', e.lot_id, 'at', e.created_at) order by e.created_at desc)
                         from (select * from balance_entries where user_id = auth.uid() order by created_at desc limit 50) e), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'amount', t.amount, 'fee', t.fee, 'total', t.total,
                          'method', t.method, 'reference', t.reference, 'at', t.created_at) order by t.created_at desc)
                         from balance_topups t where t.user_id = auth.uid() and t.status = 'pending' and t.method <> 'card'), '[]'::jsonb),
    'withdrawals', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'fee', w.fee, 'payout', w.payout,
                          'status', w.status, 'account', '•••' || right(w.account_number, 3), 'at', w.requested_at, 'paid_at', w.paid_at,
                          'wait_until', case when w.status = 'requested' and w.wait_until > now() then w.wait_until end, 'wait_why', w.wait_why, 'held', w.status = 'requested' and w.held_at is not null)
                          order by w.requested_at desc)
                         from (select * from balance_withdrawals where user_id = auth.uid() order by requested_at desc limit 10) w), '[]'::jsonb))
  where auth.uid() is not null
$$;

-- safe: the account's last three digits in place of all of it, and how long it waits (migration 100's otherwise): our team asks for the rest, one at a time, and that's kept
create or replace function public.balance_totals() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not is_admin() then null else jsonb_build_object(
    'held', (select coalesce(sum(amount), 0) from balance_entries),
    'members', (select count(distinct user_id) from balance_entries),
    'in_debt', (select count(*) from (select user_id from balance_entries group by 1 having sum(amount) < 0) x),
    'topup_fees_30d', (select coalesce(sum(fee), 0) from balance_topups where status = 'paid' and paid_at > now() - interval '30 days'),
    'withdrawal_fees_30d', (select coalesce(sum(fee), 0) from balance_withdrawals where status = 'paid' and paid_at > now() - interval '30 days'),
    'withdrawals_open', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'user_id', w.user_id, 'amount', w.amount, 'payout', w.payout,
                          'name', w.account_name, 'bsb', w.bsb, 'account', '•••' || right(w.account_number, 3), 'at', w.requested_at,
                          'wait_until', case when w.wait_until > now() then w.wait_until end, 'wait_why', w.wait_why,
                          'held_at', w.held_at, 'held_reason', w.held_reason, 'risks', cashout_risks(w.id),
                          'risk', (select jsonb_build_object('score', r.score, 'level', r.level) from member_risks r where r.user_id = w.user_id))
                          order by w.requested_at), '[]'::jsonb)
                          from balance_withdrawals w where w.status = 'requested'),
    'topups_waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'reference', t.reference, 'total', t.total,
                          'method', t.method, 'at', t.created_at) order by t.created_at), '[]'::jsonb)
                          from balance_topups t where t.status = 'pending' and t.method <> 'card' and t.created_at > now() - interval '14 days')) end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Marks made with a key
-- ---------------------------------------------------------------------------------------------------------------------

-- The API gives each call the key for as long as it takes (tyrebiter.marks: Data/Db.cs), and it's never written down here. Without one
-- (anything that isn't the API) a mark's made as it always was, and the clock puts it right.
create or replace function public.identity_marked(p_hash text) returns text
language sql stable set search_path = public as $$
  select case when p_hash is null or p_hash ~ '^k' or coalesce(current_setting('tyrebiter.marks', true), '') !~ '^[0-9a-f]{64}$' then p_hash
    else 'k' || encode(sha256(decode(current_setting('tyrebiter.marks', true), 'hex') || decode(p_hash, 'hex') || decode(current_setting('tyrebiter.marks', true), 'hex')), 'hex') end
$$;

create or replace function public.identity_hash(p_kind text, p_value text) returns text
language sql stable security definer set search_path = public as $$
  select case when coalesce(p_value, '') = '' then null else
    identity_marked(encode(sha256(convert_to((select value from app_secrets where key = 'identity_salt') || ':' || p_kind || ':' || p_value, 'UTF8')), 'hex')) end
$$;

-- safe: a few rows a member, and this is to find the ones that are left: there are none once it's been round
create index identity_keys_unmarked on public.identity_keys (user_id) where hash !~ '^k';

-- Any that were made without it, made with it (they can be: it's the mark that's marked).
create or replace function public.identity_marks_keyed() returns int
language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  if coalesce(current_setting('tyrebiter.marks', true), '') !~ '^[0-9a-f]{64}$' then return 0; end if;
  delete from identity_keys k where k.hash !~ '^k' and exists (select 1 from identity_keys o where o.user_id = k.user_id and o.kind = k.kind and o.hash = identity_marked(k.hash));
  update identity_keys set hash = identity_marked(hash) where hash !~ '^k';
  get diagnostics n = row_count;
  delete from banned_identities b where b.hash !~ '^k' and exists (select 1 from banned_identities o where o.kind = b.kind and o.hash = identity_marked(b.hash));
  update banned_identities set hash = identity_marked(hash) where hash !~ '^k';
  get diagnostics m = row_count;
  return n + m;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A date of birth, asked for and not kept
-- ---------------------------------------------------------------------------------------------------------------------

-- That they've told us they're 18, when, and a mark of the day they gave: enough to see it's the same one on the ID of somebody opening a
-- store, or when somebody changes their name, and no use to anybody who hasn't the key (Vault.Birthday()).
create table public.member_ages (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  mark text not null check (mark ~ '^[0-9a-f]{32}$'),
  told_at timestamptz not null default now()
);
alter table public.member_ages enable row level security;
revoke all on public.member_ages from public, anon, authenticated;

-- 'ok' once it's kept; 'other' when it isn't the one they gave before. The name with it goes into the code that says somebody's been here
-- before (migration 99's "person"), as it always has.
create or replace function public.member_age(p_user uuid, p_mark text, p_day date, p_first text, p_last text) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  select mark into v from member_ages where user_id = p_user for update;
  if found and v <> p_mark then return 'other'; end if;
  insert into member_ages (user_id, mark) values (p_user, p_mark) on conflict (user_id) do nothing;
  perform identity_key_put(p_user, 'person', case when coalesce(p_last, '') <> ''
    then lower(regexp_replace(coalesce(p_first, '') || coalesce(p_last, ''), '[^[:alpha:]]', '', 'g')) || '|' || p_day::text end, 'profile');
  return 'ok';
end $$;

-- safe: the code they already have goes on the list too, since the day it was made from isn't kept (migration 17's otherwise)
create or replace function public.ban_member(p_user uuid, p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare p profiles%rowtype; r record; v_removed int := 0;
begin
  if not is_admin() and coalesce(auth.role(), '') <> 'service_role' then raise exception 'forbidden'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'reason_required'; end if;
  select * into p from profiles where id = p_user for update;
  if not found then raise exception 'member_not_found'; end if;
  update profiles set suspended = true, suspended_reason = left(p_reason, 300), suspended_at = now() where id = p_user;
  insert into banned_identities (kind, hash, user_id, reason, created_by)
    select h.kind, h.hash, p_user, left(p_reason, 300), auth.uid() from (select * from identity_hashes(p.first_name, p.last_name, p.dob, p.mobile, p.email)
      union select k.kind, k.hash from identity_keys k where k.user_id = p_user and k.kind = 'person') h
    on conflict (kind, hash) do nothing;
  for r in select m.lot_id from max_bids m join lots l on l.id = m.lot_id where m.bidder_id = p_user and l.status = 'live' loop
    begin
      perform admin_remove_bidder(r.lot_id, p_user, 'Account closed: ' || left(p_reason, 200));
      v_removed := v_removed + 1;
    exception when others then null; -- the ban still stands; staff can remove that bid by hand
    end;
  end loop;
  update offers set status = 'lapsed' where user_id = p_user and status = 'pending';
  return v_removed;
end $$;

-- safe: and it's what somebody whose ID's been checked is held to (migration 17's otherwise)
create or replace function public.profile_ban_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_reason text;
begin
  if new.suspended then return new; end if;
  if tg_op = 'UPDATE' and not ((new.id_status = 'verified' and old.id_status is distinct from 'verified')
      or (new.mobile_verified and not old.mobile_verified) or new.email is distinct from old.email
      or (new.id_status = 'verified' and (new.first_name, new.last_name, new.dob) is distinct from (old.first_name, old.last_name, old.dob))) then
    return new;
  end if;
  select b.reason into v_reason from banned_identities b
    join (select * from identity_hashes(case when new.id_status = 'verified' then new.first_name end, case when new.id_status = 'verified' then new.last_name end,
      case when new.id_status = 'verified' then new.dob end, case when new.mobile_verified then new.mobile end, new.email)
      union select k.kind, k.hash from identity_keys k where k.user_id = new.id and k.kind = 'person' and new.id_status = 'verified') h
      on h.kind = b.kind and h.hash = b.hash
   where b.user_id is distinct from new.id limit 1;
  if v_reason is not null then
    new.suspended := true; new.suspended_at := now();
    new.suspended_reason := 'Matches an account closed for: ' || left(v_reason, 240);
  end if;
  return new;
end $$;

create or replace function public.member_ages_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from member_ages where user_id = new.id;
  return new;
end $$;
create trigger zz_profile_ages_forget after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.member_ages_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The clock: whatever isn't sealed yet, sealed
-- ---------------------------------------------------------------------------------------------------------------------

-- safe: these find the few that are left, and there are none once it's been round
create index seller_bank_plain on public.seller_bank (seller_id) where account_number ~ '^[0-9]' or payid !~ '^s:';
-- safe: these find the few that are left, and there are none once it's been round
create index withdrawals_plain on public.balance_withdrawals (id) where account_number ~ '^[0-9]';
-- safe: these find the few that are left, and there are none once it's been round
create index profiles_dob on public.profiles (id) where dob is not null;
-- safe: nothing's in this table until the data move, when our own sign-in takes over
create index accounts_password_plain on signin.accounts (user_id) where password_hash !~ '^u:';

-- What's plain; and once a day, given the name of the key everything's sealed with now, whatever an older one sealed too: so changing the key
-- is one thing done once, and everything's been sealed again with it by the next morning.
create or replace function public.kept_to_seal(p_limit int, p_key text default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'banks', coalesce((select jsonb_agg(to_jsonb(x)) from (select seller_id as id, seller_id as whose, bsb, account_number as account, payid from seller_bank
      where account_number ~ '^[0-9]' or payid !~ '^s:'
        or (p_key is not null and (split_part(account_number, ':', 3) not like p_key || '.%' or split_part(payid, ':', 3) not like p_key || '.%')) limit p_limit) x), '[]'::jsonb),
    'was', coalesce((select jsonb_agg(to_jsonb(x)) from (select id, seller_id as whose, bsb, account_number as account, payid from seller_bank_was
      where account_number ~ '^[0-9]' or payid !~ '^s:'
        or (p_key is not null and (split_part(account_number, ':', 3) not like p_key || '.%' or split_part(payid, ':', 3) not like p_key || '.%')) limit p_limit) x), '[]'::jsonb),
    'cashouts', coalesce((select jsonb_agg(to_jsonb(x)) from (select id, user_id as whose, bsb, account_number as account from balance_withdrawals
      where account_number ~ '^[0-9]' or (p_key is not null and account_number ~ '^s:' and split_part(account_number, ':', 3) not like p_key || '.%') limit p_limit) x), '[]'::jsonb),
    'passwords', coalesce((select jsonb_agg(to_jsonb(x)) from (select user_id as whose, email, password_hash as hash from signin.accounts
      where password_hash !~ '^u:' or (p_key is not null and password_hash not like 'u:' || p_key || '.%') limit p_limit) x), '[]'::jsonb),
    'birthdays', coalesce((select jsonb_agg(to_jsonb(x)) from (select id as whose, dob as day from profiles where dob is not null limit p_limit) x), '[]'::jsonb))
$$;

-- What the API sealed of them, each only if it's still what it was.
create or replace function public.kept_seal(p jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int; v_all int := 0; w record;
begin
  perform set_config('tyrebiter.sealing', 'on', true);
  update seller_bank t set account_number = x.account, payid = x.payid
    from jsonb_to_recordset(coalesce(p->'banks', '[]')) x(id uuid, was text, payid_was text, account text, payid text)
   where t.seller_id = x.id and t.account_number = x.was and t.payid is not distinct from x.payid_was;
  get diagnostics n = row_count; v_all := v_all + n;
  update seller_bank_was t set account_number = x.account, payid = x.payid
    from jsonb_to_recordset(coalesce(p->'was', '[]')) x(id bigint, was text, payid_was text, account text, payid text)
   where t.id = x.id and t.account_number is not distinct from x.was and t.payid is not distinct from x.payid_was;
  get diagnostics n = row_count; v_all := v_all + n;
  for w in update balance_withdrawals t set account_number = x.account
      from jsonb_to_recordset(coalesce(p->'cashouts', '[]')) x(id bigint, was text, account text)
     where t.id = x.id and t.account_number = x.was returning t.user_id, t.bsb, t.account_number, t.requested_at loop
    perform identity_key_put(w.user_id, 'bank', bank_key(w.bsb, w.account_number), 'cashout', w.requested_at);
    v_all := v_all + 1;
  end loop;
  update signin.accounts t set password_hash = x.hash
    from jsonb_to_recordset(coalesce(p->'passwords', '[]')) x(whose uuid, was text, hash text)
   where t.user_id = x.whose and t.password_hash = x.was;
  get diagnostics n = row_count; v_all := v_all + n;
  insert into member_ages (user_id, mark)
    select t.id, x.mark from jsonb_to_recordset(coalesce(p->'birthdays', '[]')) x(whose uuid, day date, mark text) join profiles t on t.id = x.whose and t.dob = x.day and t.deleted_at is null
    on conflict (user_id) do nothing;
  update profiles t set dob = null from jsonb_to_recordset(coalesce(p->'birthdays', '[]')) x(whose uuid, day date, mark text) where t.id = x.whose and t.dob = x.day;
  get diagnostics n = row_count; v_all := v_all + n;
  perform set_config('tyrebiter.sealing', '', true);
  return v_all;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Nothing longer than it's needed (daily; the rest is each table's own, all of it in docs/what-we-keep.md)
-- ---------------------------------------------------------------------------------------------------------------------

-- safe: nothing's live yet, so there's next to nothing in it; and once a message's words are gone, so is it from here
create index outbox_words on public.outbox (created_at) where body <> '' or title <> '' or to_addr <> '';
-- safe: nothing's live yet, so there's next to nothing in it; it's a few pages however many there are
create index notifications_old on public.notifications using brin (created_at);
-- safe: nothing's live yet, so there's next to nothing in it; it's a few pages however many there are
create index lot_calls_old on public.lot_calls using brin (created_at);
-- safe: nothing's live yet, so there's next to nothing in it; it's a few pages however many there are
create index lot_enquiries_old on public.lot_enquiries using brin (created_at);

create or replace function public.keep_limits() returns jsonb language sql immutable set search_path = public as $$
  select '{"cashoutDays": 90, "messageDays": 90, "noticeMonths": 12, "contactMonths": 12, "addressMonths": 12, "writtenMonths": 24, "lockMonths": 24, "saleYears": 7}'::jsonb
$$;

-- (fifty thousand messages and alerts at a time: the clock goes round again while there are more.)
-- (staff can't take anything out of their own record: migration 18. Only what's older than the law asks us to keep goes, and only from here.)
create or replace function public.admin_audit_append_only() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' and old.at < now() - make_interval(years => (public.keep_limits()->>'saleYears')::int) then return old; end if;
  raise exception 'admin_audit_is_append_only';
end $$;

create or replace function public.kept_prune(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare l jsonb := keep_limits(); n int; v jsonb := '{}';
begin
  perform set_config('tyrebiter.sealing', 'on', true);
  -- where a cash-out went, once it's long paid: the bank has it, and we've its last three digits
  update balance_withdrawals set account_number = 'x:' || bank_key(bsb, account_number) || '::' || right(account_number, 3)
   where account_number ~ '^s:' and status <> 'requested' and coalesce(paid_at, requested_at) < p_now - make_interval(days => (l->>'cashoutDays')::int);
  get diagnostics n = row_count; v := v || jsonb_build_object('cashouts', n);
  perform set_config('tyrebiter.sealing', '', true);
  -- what an email or an alert said, and who to: that it went stays, so it never goes twice
  update outbox set to_addr = '', title = '', body = '', link = null, meta = '{}'
   where id in (select id from outbox where status in ('sent', 'failed', 'skipped') and created_at < p_now - make_interval(days => (l->>'messageDays')::int) and (body <> '' or title <> '' or to_addr <> '') limit 50000);
  get diagnostics n = row_count; v := v || jsonb_build_object('messages', n);
  delete from notifications where id in (select id from notifications where created_at < p_now - make_interval(months => (l->>'noticeMonths')::int) limit 50000);
  get diagnostics n = row_count; v := v || jsonb_build_object('notices', n);
  -- who was shown a seller's number, and who emailed one
  delete from lot_calls where created_at < p_now - make_interval(months => (l->>'contactMonths')::int);
  get diagnostics n = row_count; v := v || jsonb_build_object('calls', n);
  delete from lot_enquiries where created_at < p_now - make_interval(months => (l->>'contactMonths')::int);
  get diagnostics n = row_count; v := v || jsonb_build_object('enquiries', n);
  delete from partner_clicks where created_at < p_now - make_interval(months => (l->>'contactMonths')::int);
  -- where something was kept, once its listing's long over
  with old as (
    update lot_private p set seller_address = null, pickup_notes = null, seller_name = null, seller_phone = null, seller_email = null
      from lots t where t.id = p.lot_id and t.status in ('sold', 'passed', 'cancelled') and coalesce(t.ends_at, t.created_at) < p_now - make_interval(months => (l->>'addressMonths')::int)
       and (p.seller_address is not null or p.pickup_notes is not null or p.seller_name is not null or p.seller_phone is not null or p.seller_email is not null)
    returning p.lot_id)
  -- (and if it's ever listed again, its last step's done again, with where it is)
  update seller_agreements a set status = 'superseded' from old where a.lot_id = old.lot_id and a.status = 'signed' and platform_mode();
  get diagnostics n = row_count; v := v || jsonb_build_object('addresses', n);
  -- what people wrote to us, reported, or asked one of our partners to ring them about, once it's been dealt with
  delete from contact_messages where status <> 'new' and created_at < p_now - make_interval(months => (l->>'writtenMonths')::int);
  get diagnostics n = row_count; v := v || jsonb_build_object('written', n);
  delete from reports where status <> 'open' and created_at < p_now - make_interval(months => (l->>'writtenMonths')::int);
  update partner_leads set name = '', email = '', phone = '', postcode = null, details = '{}', admin_note = null
   where created_at < p_now - make_interval(months => (l->>'writtenMonths')::int) and (name <> '' or email <> '' or phone <> '');
  delete from account_locks where at < p_now - make_interval(months => (l->>'lockMonths')::int);
  -- where something was sent, or who picked it up, once the sale's long over (never while a report about it is still open)
  update invoices i set ship_to = null, ship_note = null, collector_name = null, collector_mobile = null
   where i.created_at < p_now - make_interval(months => (l->>'addressMonths')::int) and i.status in ('paid', 'cancelled')
     and (i.ship_to is not null or i.ship_note is not null or i.collector_name is not null or i.collector_mobile is not null)
     and not exists (select 1 from trade_disputes d where d.invoice_id = i.id and d.status = 'open');
  get diagnostics n = row_count; v := v || jsonb_build_object('deliveries', n);
  -- and the sale itself, as long as the law asks for it
  update seller_agreements set ip = null, user_agent = null where signed_at < p_now - make_interval(years => (l->>'saleYears')::int) and (ip is not null or user_agent is not null);
  delete from admin_audit where at < least(p_now, now()) - make_interval(years => (l->>'saleYears')::int);
  get diagnostics n = row_count; v := v || jsonb_build_object('audit', n);
  -- (how many times an address has asked for something: never longer than the longest we count over)
  delete from rate_limits where window_start < p_now - interval '8 days';
  return v;
end $$;

-- An account that's deleted takes with it, there and then, what the rest would only have gone by and by: where things were kept and sent, how
-- to ring its store, what we'd written to it, and the account it had been paid into before.
create or replace function public.kept_forget() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from seller_bank_was where seller_id = new.id;
  update lot_private set seller_address = null, pickup_notes = null, seller_name = null, seller_phone = null, seller_email = null
   where lot_id in (select id from lots where seller_id = new.id) and (seller_address is not null or pickup_notes is not null or seller_name is not null or seller_phone is not null or seller_email is not null);
  update invoices set ship_to = null, ship_note = null, collector_name = null, collector_mobile = null
   where buyer_id = new.id and status in ('paid', 'cancelled') and (ship_to is not null or ship_note is not null or collector_name is not null or collector_mobile is not null);
  update stores set phone = null, website = null, street = null, postcode = null, lat = null, lng = null where owner_id = new.id;
  update outbox set to_addr = '', title = '', body = '', link = null, meta = '{}' where user_id = new.id and status in ('sent', 'failed', 'skipped');
  return new;
end $$;
create trigger zz_profile_kept_forget after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.kept_forget();

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Who may ask for any of it
-- ---------------------------------------------------------------------------------------------------------------------

revoke execute on function public.cash_out(numeric, text, text, text) from public, anon;
grant execute on function public.cash_out(numeric, text, text, text) to authenticated, service_role;
revoke execute on function public.identity_marked(text), public.identity_marks_keyed(), public.member_age(uuid, text, date, text, text), public.member_ages_forget(), public.kept_forget(),
  public.kept_to_seal(int, text), public.kept_seal(jsonb), public.kept_prune(timestamptz), public.keep_limits() from public, anon, authenticated;
grant execute on function public.identity_marked(text), public.identity_marks_keyed(), public.member_age(uuid, text, date, text, text),
  public.kept_to_seal(int, text), public.kept_seal(jsonb), public.kept_prune(timestamptz), public.keep_limits() to service_role;
