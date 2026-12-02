-- Every truck is sold unregistered, the way Truck Dealers Australia sells (Rory's decision, 2 December 2026; register
-- section 22). In Queensland a seller needs a current inspection certificate (a certificate of inspection for a
-- vehicle over 4.5 t GVM, a safety certificate for a lighter one) to dispose of a registered vehicle or transfer its
-- registration, and none to sell one that's unregistered. So the owner cancels the registration and hands in the plates
-- before the listing goes live, the listing says how we know, and the buyer registers it in their own name (a new
-- registration, with its own inspection). Nothing is transferred after the sale, and no certificate is needed to sell.
--
-- Setting selling.unregistered_only (on). Off, listings can be registered again under the earlier rules (the plate,
-- state and expiry, the certificate, the transfer after payment), which stay built in for other states and sellers.

update public.settings set value = value || '{"unregistered_only": true}'::jsonb where key = 'selling';

create or replace function public.unregistered_only() returns boolean
language sql stable set search_path = public as $$
  select coalesce((select (value->>'unregistered_only')::boolean from public.settings where key = 'selling'), false)
$$;

-- A new listing starts as sold unregistered. It can't go live (or be switched) registered, and it can't go live without
-- saying how we know it has no registration: the registration cancelled and the plates handed in (the receipt, or the
-- state's free rego check), or never registered. That note shows on the listing as why it has no plates. The rule
-- applies to staff and members; the seed and migrations write as the database owner. Named to run before the other
-- checks on lots (lot_0_collect_rules, then this, then lot_publish_check), so staff see this first.
create or replace function public.lot_unregistered_rule() returns trigger
language plpgsql set search_path = public as $$
begin
  if not unregistered_only() then return new; end if;
  if tg_op = 'INSERT' and new.registration is null then
    new.registration := 'unregistered';
  end if;
  if current_user not in ('authenticated', 'service_role', 'anon') then return new; end if;
  if new.status <> 'draft' and new.registration is distinct from 'unregistered'
     and (tg_op = 'INSERT' or old.status = 'draft' or old.registration is distinct from new.registration) then
    raise exception 'not_ready:every truck is sold unregistered. The owner cancels the registration and hands in the plates before it goes live: change it to unregistered';
  end if;
  if new.status in ('live', 'scheduled') and (tg_op = 'INSERT' or old.status = 'draft')
     and char_length(trim(coalesce(new.plates_note, ''))) < 10 then
    raise exception 'not_ready:say how you know it''s unregistered (for example: registration cancelled 2 December 2026, plates handed in, receipt on file). It shows on the listing as why it has no plates';
  end if;
  return new;
end $$;

drop trigger if exists lot_0_unregistered on public.lots;
create trigger lot_0_unregistered before insert or update of status, registration on public.lots
  for each row execute function public.lot_unregistered_rule();
