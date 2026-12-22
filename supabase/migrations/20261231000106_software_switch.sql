-- =====================================================================================================================
-- Switching off one business's software connection, without suspending its account (register section 35)
-- =====================================================================================================================
-- Rory (22 December 2026, "Okay next" after stopping one business's watchlist offers). Trade Me may revoke or restrict
-- an application's API access, and disable it when it's insecure or may pose a security risk (its API terms, clauses 4
-- and 11); our seller terms (section 11, "Your software") now say we can switch off a single connection, telling the
-- business why, if it's misused or its secret may be known to someone else. Until now the only way was to suspend the
-- whole account (migration 81's partner_token_issue() and partner_token_check() refuse a suspended owner's software).
-- Now staff switch off just that connection from Admin -> Stores, saying why (admin_partner_client_off()): as when the
-- business switches one off itself (partner_client_revoke()), its client ID and secret stop working at once, with every
-- token it has. The business's owner is told why, its Software page says so for 90 days (partner_clients_stopped()), and
-- its activity list says Tyrebiter did it. The business can connect its software again, with a new secret, once that's
-- sorted: a connection switched off doesn't count toward its 5.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Why: only our team gives one (the business switches its own off without saying), so a reason means it was us
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.partner_clients add column if not exists revoked_why text;
alter table public.partner_clients drop constraint if exists partner_clients_revoked_why;
alter table public.partner_clients add constraint partner_clients_revoked_why
  check (revoked_why is null or (revoked_at is not null and char_length(revoked_why) between 5 and 300));
create index if not exists partner_clients_stopped on public.partner_clients (store_id, revoked_at desc) where revoked_why is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Our team switches one off, saying why (5 to 300 characters: its owner sees it). Staff only (is_admin(): an admin
--    whose session passed two-step); the API's action software-off puts it in the admin log.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_partner_client_off(p_id bigint, p_why text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c partner_clients%rowtype; s stores%rowtype;
  v_why text := left(btrim(regexp_replace(coalesce(p_why, ''), '\s+', ' ', 'g')), 300);
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if char_length(v_why) < 5 then raise exception 'reason_needed'; end if;
  update partner_clients set revoked_at = now(), revoked_by = (select auth.uid()), revoked_why = v_why
   where id = p_id and revoked_at is null
  returning * into c;
  if not found then raise exception 'partner:that connection has already been switched off'; end if;
  delete from partner_tokens where client = c.id;
  select * into s from stores where id = c.store_id;
  -- the business's record: Tyrebiter did it (no member of its team)
  perform store_activity_add(c.store_id, null, 'api_disconnect', jsonb_build_object('name', c.name, 'tyrebiter', true));
  perform queue_notice(s.owner_id, 'seller', 'We''ve switched off one of your software connections',
    'We''ve switched off ' || c.name || ', software connected to ' || s.name || ' (its secret ends in ' || c.secret_hint || '): '
      || rtrim(v_why, '.!? ') || '. Its client ID and secret don''t work any more. Once that''s sorted, you can connect your software '
      || 'again, with a new secret, from the Software page of your dealer dashboard. Contact us if you''d like to talk about it.',
    '/dealer/software', 'software-off:' || c.id);
  return jsonb_build_object('id', c.id, 'name', c.name, 'store', c.store_id);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. What the business's Software page says: the connections our team switched off in the last 90 days, and why
--    (never a secret: only its last 4 characters)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.partner_clients_stopped(p_store bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'client_id', c.client_id, 'name', c.name, 'hint', c.secret_hint,
      'at', c.revoked_at, 'why', c.revoked_why) order by c.revoked_at desc, c.id desc), '[]'::jsonb)
    from partner_clients c
   where c.store_id = p_store and c.revoked_why is not null and c.revoked_at > now() - interval '90 days'
$$;

revoke all on function public.admin_partner_client_off(bigint, text) from public, anon;
grant execute on function public.admin_partner_client_off(bigint, text) to authenticated, service_role;
revoke all on function public.partner_clients_stopped(bigint) from public, anon, authenticated;
grant execute on function public.partner_clients_stopped(bigint) to service_role;
