-- Tyrebiter, the marketplace (migration 44), continued: the new marketplace terms (src/content/marketplace.ts, version
-- 7 December 2026: members accept them again before they next bid), and the seller's view of a sale.

update public.settings set value = value || '{"buyer_version": "2026-12-07", "seller_version": "2026-12-07"}' where key = 'terms';

-- The seller's view of the sale of their vehicle: the buyer's details (sale_contacts), whether the buyer says they've
-- paid, and any problem they've reported. Only the vehicle's seller (or staff).
create or replace function public.seller_lot_sale(p_lot bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_inv uuid; v_said timestamptz; v_problem jsonb;
begin
  if not exists (select 1 from lots where id = p_lot and (seller_id = (select auth.uid()) or is_admin())) then return null; end if;
  select id, buyer_says_paid_at into v_inv, v_said from invoices
   where lot_id = p_lot and pay_method = 'direct' and status <> 'cancelled' order by created_at desc limit 1;
  if v_inv is null then return null; end if;
  select jsonb_build_object('id', id, 'reason', reason, 'status', status, 'at', created_at) into v_problem
    from sale_problems where invoice_id = v_inv order by created_at desc limit 1;
  return sale_contacts(v_inv) || jsonb_build_object('buyer_says_paid_at', v_said, 'problem', v_problem);
end $$;
revoke all on function public.seller_lot_sale(bigint) from public, anon;
grant execute on function public.seller_lot_sale(bigint) to authenticated, service_role;
