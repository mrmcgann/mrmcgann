-- =====================================================================================================================
-- Migration 87: personal and business memberships (register section 41; docs/ecosystem-plan.md, stage 2)
--
-- Rory (21 December 2026, "Next" after standard listing text). This copies Trade Me's two kinds of membership, chosen
-- at sign-up ("Register", then "Personal use" or a business membership):
--  - a personal membership: for buying, and for selling your own things. Its listings are a private seller's.
--  - a business membership ("in trade"): its business's name, and (optional, as Trade Me's NZBN and GST number are) its
--    ABN and whether it's registered for GST. Every one of its listings shows it's a business. It can't be changed back
--    to personal (Trade Me since 9 November 2017: buyers need to know a seller "is, and always will be, in trade").
-- A personal member can switch to business at any time (Trade Me's "In-trade status" setting), and our team can make a
-- membership a business one where it's clear the member is selling in trade, as Trade Me does. Business details belong
-- to a business membership: whoever writes a business name, the membership is a business one.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The membership
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.profiles add column if not exists membership text not null default 'personal',
  add column if not exists business_since timestamptz;
alter table public.profiles drop constraint if exists profiles_membership;
alter table public.profiles add constraint profiles_membership check (membership in ('personal', 'business'));

-- In the marketplace a business name means a business membership, from whoever wrote it (a member switching, our
-- team); a business membership keeps when it began, and a personal one has none
create or replace function public.profile_membership() returns trigger
language plpgsql as $$
begin
  if new.membership = 'personal' and nullif(btrim(coalesce(new.company_name, '')), '') is not null and public.platform_mode() then
    new.membership := 'business';
  end if;
  if new.membership = 'business' then new.business_since := coalesce(new.business_since, now());
  else new.business_since := null; end if;
  return new;
end $$;
drop trigger if exists zz_profile_membership on public.profiles;
create trigger zz_profile_membership before insert or update of company_name, membership, business_since on public.profiles
  for each row execute function public.profile_membership();

-- Members can't change their own membership, and in the marketplace their business details change only through
-- profile_business() below (so a business name is never written without the membership that goes with it)
create or replace function public.protect_profile() returns trigger
language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if new.role is distinct from old.role
      or new.mobile_verified is distinct from old.mobile_verified
      or new.id_status is distinct from old.id_status
      or new.id_session_id is distinct from old.id_session_id
      or new.payment_method_id is distinct from old.payment_method_id
      or new.stripe_customer_id is distinct from old.stripe_customer_id
      or new.card_brand is distinct from old.card_brand
      or new.card_last4 is distinct from old.card_last4
      or new.deposit_ref is distinct from old.deposit_ref
      or new.suspended is distinct from old.suspended
      or new.suspended_reason is distinct from old.suspended_reason
      or new.suspended_at is distinct from old.suspended_at
      or new.terms_version is distinct from old.terms_version
      or new.dealer_status is distinct from old.dealer_status
      or new.gst_registered is distinct from old.gst_registered
      or new.dealer_licence is distinct from old.dealer_licence
      or new.authenticated_at is distinct from old.authenticated_at
      or new.membership is distinct from old.membership
      or new.business_since is distinct from old.business_since
      or (public.platform_mode() and (new.company_name is distinct from old.company_name or new.abn is distinct from old.abn)) then
      raise exception 'protected_field';
    end if;
    if old.id_status = 'verified' and (new.first_name is distinct from old.first_name
       or new.last_name is distinct from old.last_name or new.dob is distinct from old.dob) then
      new.id_status := 'none';
    end if;
    if new.mobile is distinct from old.mobile then
      new.mobile_verified := false;
    end if;
    -- an approved dealer who changes their business name or ABN is checked again
    if old.dealer_status = 'approved' and (new.company_name is distinct from old.company_name or new.abn is distinct from old.abn) then
      new.dealer_status := 'pending';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A listing's seller: in the marketplace, a business's when its seller's membership is a business one, whatever the
--    listing says; a personal membership's listings are a private seller's, and a private sale has no GST. (The agent
--    model, as before: GST-registered sellers and those who said they sell in business.)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lots_seller_type() returns trigger
language plpgsql set search_path = public as $$
declare v_membership text;
begin
  if platform_mode() and new.seller_id is not null then
    select membership into v_membership from profiles where id = new.seller_id;
    if found then
      new.seller_type := case when v_membership = 'business' then 'business' else 'private' end;
      if new.seller_type = 'private' then new.gst_status := 'private'; end if;
      return new;
    end if;
  end if;
  if tg_op = 'INSERT' then
    if new.gst_status = 'inc' or new.disclosures->>'business' = 'yes' then new.seller_type := 'business'; end if;
  elsif new.disclosures ? 'business' or new.gst_status is distinct from old.gst_status then
    new.seller_type := case when new.gst_status = 'inc' or new.disclosures->>'business' = 'yes' then 'business' else 'private' end;
  end if;
  return new;
end $$;
-- (named so it runs before the correction log: triggers fire in name order)
drop trigger if exists lot_a_seller_type on public.lots;
create trigger lot_a_seller_type before insert or update of gst_status, disclosures, seller_id on public.lots
  for each row execute function public.lots_seller_type();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A member's business: joining as one, switching to one, and its details. { company, abn, gst, switch }: its name
--    (2 to 120 characters), an ABN if it has one (the ATO's check digits), whether it's registered for GST (which needs
--    an ABN), and, from a personal membership, the member's word that they know it can't be changed back.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.profile_business(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); pr profiles%rowtype;
  v_name text := nullif(btrim(regexp_replace(coalesce(p->>'company', ''), '\s+', ' ', 'g')), '');
  v_abn text := nullif(regexp_replace(coalesce(p->>'abn', ''), '[\s-]', '', 'g'), '');
  v_gst boolean := coalesce(p->'gst' = 'true'::jsonb, false);
  v_switch boolean := coalesce(p->'switch' = 'true'::jsonb, false);
begin
  if u is null then raise exception 'not_signed_in'; end if;
  select * into pr from profiles where id = u for update;
  if not found then raise exception 'not_signed_in'; end if;
  if pr.membership = 'personal' and not v_switch then
    -- nothing asked of a personal membership (an empty form saved) changes nothing
    if v_name is null and v_abn is null and not v_gst then
      return jsonb_build_object('membership', pr.membership, 'business_since', pr.business_since, 'company_name', pr.company_name, 'abn', pr.abn,
        'gst_registered', pr.gst_registered);
    end if;
    raise exception 'membership:tick the box to switch: a business membership can''t be changed back to personal';
  end if;
  if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 120 then raise exception 'membership:enter your business''s name'; end if;
  if v_abn is not null and not abn_ok(v_abn) then
    raise exception 'membership:that ABN doesn''t look right. Check the 11 digits against the ABN Lookup site';
  end if;
  if v_gst and v_abn is null then raise exception 'membership:add your ABN: a business registered for GST has one'; end if;
  update profiles set company_name = v_name, abn = v_abn, gst_registered = v_gst, membership = 'business' where id = u;
  -- switching: its listings that are open show it's a business now (a key fact, so anyone bidding or watching is told)
  if pr.membership = 'personal' then
    update lots set seller_type = 'business' where seller_id = u and status in ('draft', 'scheduled', 'live') and seller_type is distinct from 'business';
  end if;
  return (select jsonb_build_object('membership', membership, 'business_since', business_since, 'company_name', company_name, 'abn', abn,
            'gst_registered', gst_registered) from profiles where id = u);
end $$;

-- Our team: a membership made a business one where it's clear the member sells in trade (Trade Me's discretion), or
-- back to personal when it was chosen by mistake and nothing has been sold as a business. Why, in their words to the member.
create or replace function public.admin_membership(p_user uuid, p_to text, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pr profiles%rowtype; v_why text := left(btrim(coalesce(p_why, '')), 300);
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if coalesce(p_to, '') not in ('personal', 'business') then raise exception 'membership:a membership is personal or business'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  select * into pr from profiles where id = p_user for update;
  if not found then raise exception 'member_not_found'; end if;
  if pr.membership = p_to then raise exception 'membership:it''s a % membership already', p_to; end if;
  if p_to = 'business' then
    update profiles set membership = 'business' where id = p_user;
    update lots set seller_type = 'business' where seller_id = p_user and status in ('draft', 'scheduled', 'live') and seller_type is distinct from 'business';
    perform queue_notice(p_user, 'account', 'Your membership is now a business membership',
      'Our team has made your membership a business membership: ' || v_why || '. Your listings show you''re a business. '
      || 'Add your business''s name, and its ABN if it has one, under Membership in My Tyrebiter. If you think that''s a mistake, contact us.',
      '/account#business', 'membership:' || p_user || ':' || to_char(now(), 'YYYYMMDDHH24MISS'));
  else
    if exists (select 1 from lots where seller_id = p_user and seller_type = 'business' and published_at is not null)
       or exists (select 1 from stores where owner_id = p_user) or exists (select 1 from billing_accounts where user_id = p_user and status <> 'new') then
      raise exception 'membership:they''ve sold as a business, so their membership stays a business membership';
    end if;
    update profiles set membership = 'personal', company_name = null, abn = null, gst_registered = false where id = p_user;
    update lots set seller_type = 'private', gst_status = 'private' where seller_id = p_user and status = 'draft';
    perform queue_notice(p_user, 'account', 'Your membership is now a personal membership',
      'Our team has changed your membership to a personal membership: ' || v_why || '. Your listings show you''re a private seller.',
      '/account#business', 'membership:' || p_user || ':' || to_char(now(), 'YYYYMMDDHH24MISS'));
  end if;
  return jsonb_build_object('membership', p_to);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A personal membership lists 3 vehicles in 12 months (every state treats more as dealing): the refusal says so, and
--    that a business selling vehicles from its own business can switch
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.platform_listing_limit(p_lot bigint) returns void
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_max int := coalesce(setting_num('selling', 'private_limit')::int, 3); n int;
begin
  select * into l from lots where id = p_lot;
  if l.relisted_from is not null or coalesce(l.seller_type, 'private') = 'business' or l.seller_id is null
     or l.category = any (parts_categories()) then return; end if;
  select count(*) into n from lots
   where seller_id = l.seller_id and id <> p_lot and relisted_from is null and published_at > now() - interval '12 months'
     and not (category = any (parts_categories()));
  if n >= v_max then
    raise exception 'not_ready:a personal membership can list % vehicles in 12 months, and this one has listed % (every state treats more as dealing, which needs a licence). A business selling vehicles from its own business can switch to a business membership on its account page', v_max, n;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. A member's public page says when they're a business (Trade Me's in-trade label on the profile)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.member_profile(p_name text, p_limit int default 20, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m record;
begin
  select n.user_id, n.name, p.created_at, p.id_status, p.mobile_verified, p.suspended, p.membership into m
    from member_names n join profiles p on p.id = n.user_id where lower(n.name) = lower(trim(coalesce(p_name, '')));
  if not found then return null; end if;
  return jsonb_build_object(
    'name', m.name, 'since', m.created_at, 'id_verified', m.id_status = 'verified', 'mobile_verified', m.mobile_verified, 'suspended', m.suspended,
    'business', m.membership = 'business',
    'summary', feedback_summary(m.user_id),
    'feedback', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select f.id, f.rating, f.comment, f.reply, f.replied_at, f.created_at, f.edited_at, f.from_role, l.title lot_title,
               case when f.from_role = 'buyer' then mask_member_name(n2.name) else coalesce(n2.name, 'A member') end from_name
          from member_feedback f join lots l on l.id = f.lot_id left join member_names n2 on n2.user_id = f.from_id
         where f.to_id = m.user_id and f.removed_at is null
         order by f.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50) offset least(greatest(coalesce(p_offset, 0), 0), 5000)) x), '[]'::jsonb),
    'listings', coalesce((select jsonb_agg(l.id order by l.ends_at) from lots l
        where l.seller_id = m.user_id and l.status = 'live' and l.fees->>'pay_mode' = 'direct'), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Members already here: those with a business name, a store or a listing as a business are business members, and
--    their open listings show it
-- ---------------------------------------------------------------------------------------------------------------------
update public.profiles p set membership = 'business'
 where p.membership = 'personal' and (nullif(btrim(coalesce(p.company_name, '')), '') is not null
    or exists (select 1 from public.stores s where s.owner_id = p.id)
    or exists (select 1 from public.lots l where l.seller_id = p.id and l.seller_type = 'business'));
update public.lots l set seller_type = 'business'
  from public.profiles p
 where public.platform_mode() and p.id = l.seller_id and p.membership = 'business' and l.seller_type = 'private' and l.status in ('draft', 'scheduled', 'live');

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Who can call what
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.profile_business(jsonb) from public, anon;
grant execute on function public.profile_business(jsonb) to authenticated, service_role;
revoke all on function public.admin_membership(uuid, text, text) from public, anon;
grant execute on function public.admin_membership(uuid, text, text) to authenticated, service_role;
grant execute on function public.member_profile(text, int, int) to anon, authenticated, service_role;
