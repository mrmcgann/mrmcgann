-- =====================================================================================================================
-- Log-in codes by WhatsApp or text message, and the way asked for first, the Trade Me way (migration 138; register
-- section 87; docs/ecosystem-plan.md, stage 6)
-- =====================================================================================================================
-- Rory (25 December 2026, "Okay next please" after live chat): the gap left in our own sign-in (migration 70). Trade Me
-- sends a member's log-in code to their phone by WhatsApp ("If you don't have WhatsApp or prefer a SMS text message,
-- select Send an SMS instead"), lets a member with more than one second step choose which it asks for first ("Set as
-- default authentication method"), and lets them move their codes to a new number. So here:
--   * a phone code's channel: 'whatsapp' or 'sms', the way the member chose when they added it (a code at login can
--     still go the other way, once, when they ask);
--   * the step asked for first (signin.accounts.first_step): the member's choice of the second steps they have, else
--     the strongest (a passkey, then an authenticator app, then a code to their phone), as before;
--   * adding phone codes again (another way, or their new checked mobile) updates the one they have.
-- Twilio Verify sends both, through Tyrebiter's own WhatsApp sender (Meta's rule for log-in codes); the API decides
-- whether WhatsApp is on (Twilio:WhatsApp). Every call is still the API's alone (migration 70's grants).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The way a phone code goes, and the step asked for first
-- ---------------------------------------------------------------------------------------------------------------------
alter table signin.factors add column if not exists channel text check (channel in ('sms', 'whatsapp'));
update signin.factors set channel = 'sms' where kind = 'sms' and channel is null;
alter table signin.factors drop constraint if exists factors_channel;
alter table signin.factors add constraint factors_channel check ((kind = 'sms') = (channel is not null));

alter table signin.accounts add column if not exists first_step text check (first_step in ('passkey', 'totp', 'sms'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Logging in: the step asked for first comes back with the steps (migration 70's, with 'first')
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function signin.account_for_login(p_email text) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('user', a.user_id, 'email', a.email, 'hash', a.password_hash,
    'confirmed', a.email_confirmed_at is not null, 'locked', coalesce(a.locked_until > now(), false),
    'factors', coalesce((select jsonb_agg(distinct f.kind) from signin.factors f where f.user_id = a.user_id and f.verified_at is not null), '[]'),
    'recovery', exists (select 1 from signin.recovery_codes r where r.user_id = a.user_id and r.used_at is null),
    'admin', exists (select 1 from public.profiles p where p.id = a.user_id and p.role = 'admin'),
    'first', a.first_step)
  from signin.accounts a where a.email = lower(trim(p_email))
$$;

create or replace function signin.use_code(p_email text, p_purpose text, p_code bytea, p_max int) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare a signin.accounts; c signin.challenges;
begin
  if p_purpose not in ('join', 'reset') then raise exception 'signin_purpose'; end if;
  select * into a from signin.accounts where email = lower(trim(p_email));
  if not found then return jsonb_build_object('error', 'badCode'); end if;
  select * into c from signin.challenges where user_id = a.user_id and purpose = p_purpose and used_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if not found or c.attempts >= p_max then return jsonb_build_object('error', 'badCode'); end if;
  if c.code_hash is distinct from p_code then
    update signin.challenges set attempts = attempts + 1 where id = c.id;
    return jsonb_build_object('error', 'badCode');
  end if;
  update signin.challenges set used_at = now() where id = c.id;
  update signin.accounts set email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where user_id = a.user_id;
  return jsonb_build_object('user', a.user_id, 'email', a.email,
    'factors', coalesce((select jsonb_agg(distinct f.kind) from signin.factors f where f.user_id = a.user_id and f.verified_at is not null), '[]'),
    'recovery', exists (select 1 from signin.recovery_codes r where r.user_id = a.user_id and r.used_at is null),
    'first', a.first_step);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The security page: each step's channel, and the step asked for first (the member's choice, as kept)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function signin.factors_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object(
    'factors', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'name', f.name, 'verified', f.verified_at is not null,
      'created', f.created_at, 'used', f.last_used_at, 'phone', f.phone, 'channel', f.channel) order by f.created_at) from signin.factors f where f.user_id = p_user), '[]'),
    'recoveryLeft', (select count(*) from signin.recovery_codes r where r.user_id = p_user and r.used_at is null),
    'admin', exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin'),
    'first', (select a.first_step from signin.accounts a where a.user_id = p_user))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Codes to the member's checked mobile, by WhatsApp or text message, the code already passed by Twilio Verify.
--    Adding them again (the other way, or a new checked mobile) changes the one they have: 'was' says what it was.
-- ---------------------------------------------------------------------------------------------------------------------
drop function if exists signin.sms_add(uuid, text);
create or replace function signin.sms_add(p_user uuid, p_phone text, p_channel text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_id uuid; v_was jsonb;
begin
  if p_channel is null or p_channel not in ('sms', 'whatsapp') then return jsonb_build_object('error', 'checkMethod'); end if;
  select jsonb_build_object('phone', f.phone, 'channel', f.channel) into v_was
  from signin.factors f where f.user_id = p_user and f.kind = 'sms' and f.verified_at is not null for update;
  insert into signin.factors (user_id, kind, name, phone, channel, verified_at)
  values (p_user, 'sms', case when p_channel = 'whatsapp' then 'WhatsApp' else 'Text message' end, p_phone, p_channel, now())
  on conflict (user_id) where kind = 'sms' do update set phone = excluded.phone, channel = excluded.channel, name = excluded.name, verified_at = now()
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'was', v_was);
end $$;

-- The member's phone codes: where they go and which way ({ phone, channel }), or nothing.
create or replace function signin.phone_code(p_user uuid) returns jsonb
language sql stable security definer set search_path = signin, pg_temp as $$
  select jsonb_build_object('phone', f.phone, 'channel', f.channel)
  from signin.factors f where f.user_id = p_user and f.kind = 'sms' and f.verified_at is not null
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The step asked for first: one of the member's own (Trade Me's "Set as default authentication method")
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function signin.first_step_set(p_user uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
begin
  if p_kind is null or not exists (select 1 from signin.factors f where f.user_id = p_user and f.kind = p_kind and f.verified_at is not null) then
    return jsonb_build_object('error', 'checkMethod');
  end if;
  update signin.accounts set first_step = p_kind, updated_at = now() where user_id = p_user;
  return jsonb_build_object('first', p_kind);
end $$;

-- A second step removed (migration 70's), and with the last of its kind, the choice to ask for it first. Its channel comes
-- back with its kind, so the email saying it was removed names it.
create or replace function signin.factor_remove(p_user uuid, p_factor uuid) returns jsonb
language plpgsql security definer set search_path = signin, pg_temp as $$
declare v_kind text; v_channel text; v_left int;
begin
  select kind, channel into v_kind, v_channel from signin.factors where id = p_factor and user_id = p_user for update;
  if not found then return jsonb_build_object('error', 'factorGone'); end if;
  if v_kind in ('totp', 'passkey') and exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin')
     and not exists (select 1 from signin.factors f where f.user_id = p_user and f.id <> p_factor and f.kind in ('totp', 'passkey') and f.verified_at is not null) then
    return jsonb_build_object('error', 'adminNeedsStep');
  end if;
  delete from signin.factors where id = p_factor;
  if not exists (select 1 from signin.factors f where f.user_id = p_user and f.kind = v_kind and f.verified_at is not null) then
    update signin.accounts set first_step = null where user_id = p_user and first_step = v_kind;
  end if;
  select count(*) into v_left from signin.factors where user_id = p_user and verified_at is not null;
  if v_left = 0 then delete from signin.recovery_codes where user_id = p_user; end if;
  return jsonb_build_object('kind', v_kind, 'channel', v_channel, 'left', v_left);
end $$;

revoke all on all functions in schema signin from public, anon, authenticated;
grant execute on all functions in schema signin to service_role;
