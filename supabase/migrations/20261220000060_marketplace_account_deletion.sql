-- Deleting an account in the marketplace (Rory, 11 December 2026: exactly like Trade Me). What stops a member deleting
-- their account was still the agent model's (migration 38): a buyer's purchase blocked it until "collected", which a
-- sale paid straight to the seller never is, so anyone who had bought anything could never delete their account (the
-- App Store and Google Play require that they can); it said "a vehicle for sale with us"; and it ignored the balance,
-- while the website terms promise "what's left on your balance is paid back to you". In the marketplace a member can
-- delete their account once nothing is in progress: no bid on an open listing, offer or bid waiting on a seller, sale
-- they haven't finished (as buyer or seller), open listing, cash-out on its way, store still being paid for, or money
-- on their balance (paid back first: cashed out, or by us when it's under the cash-out minimum) or owed on it. The agent
-- model's list is unchanged.
create or replace function public.account_deletion_blockers(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with b as (
    select balance_of(p_user) bal,
           greatest(balance_setting('min_withdrawal', 10), balance_setting('withdrawal_fee', 4.10) + 1) least_out
  ), m as (
    select b.*,
           '$' || case when abs(b.bal) = trunc(abs(b.bal)) then to_char(abs(b.bal), 'FM999,999,990') else to_char(abs(b.bal), 'FM999,999,990.00') end bal_text,
           '$' || case when b.least_out = trunc(b.least_out) then to_char(b.least_out, 'FM999,999,990') else to_char(b.least_out, 'FM999,999,990.00') end least_text
    from b
  )
  select case when platform_mode() then array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on listings that are still open. Withdraw them, or wait until they close.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    -- a sale paid straight to the seller is finished once the seller confirms the money arrived (or it's cancelled)
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled'
                        and (i.status <> 'paid' or (i.pay_method is distinct from 'direct' and i.collected_at is null)))
      then 'You''ve bought something and the seller hasn''t confirmed your payment yet.' end,
    case when exists (select 1 from invoices i join lots l on l.id = i.lot_id
                      where l.seller_id = p_user and i.pay_method = 'direct' and i.status not in ('paid', 'cancelled'))
      then 'You''ve sold something and haven''t confirmed the buyer''s payment yet (or told us the sale fell through).' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('scheduled', 'live', 'referred', 'offers'))
      then 'You have a listing that''s still open.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end,
    case when exists (select 1 from balance_withdrawals w where w.user_id = p_user and w.status = 'requested')
      then 'Your cash-out is still on its way.' end,
    case when m.bal > 0
      then 'You have ' || m.bal_text || ' on your balance. Cash it out first, or if it''s less than ' || m.least_text || ', ask us and we''ll pay it back.' end,
    case when m.bal < 0
      then 'You owe ' || m.bal_text || ' in fees. Top up your balance to clear it first.' end,
    case when exists (select 1 from stores s join store_private p on p.store_id = s.id
                      where s.owner_id = p_user and p.stripe_subscription is not null and p.cancel_at is null)
      then 'Your store is still open. Stop it first, on Your store.' end
  ], null)
  else array_remove(array[
    case when exists (select 1 from max_bids x join lots l on l.id = x.lot_id where x.bidder_id = p_user and l.status = 'live')
      then 'You have bids on vehicles that are still live. Bids can''t be withdrawn, so wait until those auctions end.' end,
    case when exists (select 1 from lots l where l.leader_id = p_user and l.status = 'referred')
      then 'Your bid is with a seller for a decision.' end,
    case when exists (select 1 from offers o join lots l on l.id = o.lot_id where o.user_id = p_user and o.status = 'pending' and l.status = 'offers')
      then 'You have an offer waiting on a seller.' end,
    case when exists (select 1 from invoices i where i.buyer_id = p_user and i.status <> 'cancelled' and (i.status <> 'paid' or i.collected_at is null))
      then 'You have a purchase that isn''t fully paid for and collected yet.' end,
    case when exists (select 1 from claims c where c.buyer_id = p_user and c.status = 'open')
      then 'You have an open claim.' end,
    case when exists (select 1 from lots l where l.seller_id = p_user and l.status in ('draft', 'scheduled', 'live', 'referred', 'offers'))
      then 'You have a vehicle for sale with us.' end,
    case when exists (select 1 from seller_payouts s where s.seller_id = p_user and s.status not in ('paid', 'cancelled'))
      then 'You have a seller payout still to come.' end,
    case when exists (select 1 from bidder_deposits d where d.user_id = p_user and d.kind = 'withdrawal' and d.status = 'pending')
      then 'Your deposit refund is still on its way.' end,
    case when (select coalesce(sum(amount), 0) from bidder_deposits d where d.user_id = p_user and d.status <> 'cancelled') > 0
      then 'You have a bidding deposit with us. Withdraw it first (Account → Bidding deposit).' end,
    case when exists (select 1 from mechanic_inspections i where i.user_id = p_user
                        and (i.status in ('booked', 'paid') or (coalesce(i.refund_due, 0) > 0 and i.refunded_at is null)))
      then 'You have a mechanic inspection booked, or a refund for one still to come.' end
  ], null) end
  from m
$$;
revoke execute on function public.account_deletion_blockers(uuid) from public, anon, authenticated;
grant execute on function public.account_deletion_blockers(uuid) to service_role;

-- What goes when an account is deleted, now with the marketplace's own: the sellers they saved and the members who saved
-- them (no more alerts either way), a listing they never finished (with the address they gave for it), their store
-- (taken down; its payments and tax invoices stay), and in the marketplace the account their buyers paid them into (we
-- never pay a seller there, so it isn't a record of a payment of ours). Records of sales, fees and the balance stay
-- for as long as tax law needs them, as before; feedback stays under the member name.
create or replace function public.delete_account(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b text[] := account_deletion_blockers(p_user);
begin
  if not exists (select 1 from profiles where id = p_user and deleted_at is null) then
    return jsonb_build_object('ok', false, 'blockers', jsonb_build_array('This account has already been deleted.'));
  end if;
  if cardinality(b) > 0 then return jsonb_build_object('ok', false, 'blockers', to_jsonb(b)); end if;
  delete from watchlist where user_id = p_user;
  delete from saved_searches where user_id = p_user;
  delete from push_devices where user_id = p_user;
  delete from notifications where user_id = p_user;
  delete from outbox where user_id = p_user and status in ('queued', 'sending');
  delete from favourite_sellers where user_id = p_user or seller_id = p_user;
  update lot_videos set status = 'removed' where submitted_by = p_user and status = 'pending';
  update lot_private set seller_address = null, pickup_notes = null
   where lot_id in (select id from lots where seller_id = p_user and status = 'draft');
  update lots set status = 'cancelled' where seller_id = p_user and status = 'draft';
  update stores set status = 'draft', updated_at = now() where owner_id = p_user and status <> 'draft';
  if platform_mode() then delete from seller_bank where seller_id = p_user; end if;
  update partner_leads set name = 'Deleted member', email = '', phone = '', postcode = null, details = '{}'::jsonb,
    status = case when status in ('new','sent','contacted','booked') then 'withdrawn' else status end, updated_at = now()
  where user_id = p_user;
  update profiles set
    email = null, first_name = null, last_name = null, dob = null, mobile = null, mobile_verified = false,
    street = null, suburb = null, postcode = null, company_name = null, abn = null,
    payment_method_id = null, card_brand = null, card_last4 = null, id_session_id = null,
    notify = '{}'::jsonb, suspended = true, deleted_at = now()
  where id = p_user;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.delete_account(uuid) to service_role;

-- The sitemap's rows carry each listing's make, model and sale price, so the make and model pages are listed while
-- something is open or has sold there lately (the pages' own rule: marketSitemap() in src/lib/sitemap.ts).
create or replace function public.sitemap_rows(p_sold_days int default 548) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'listings', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'updated_at', l.updated_at, 'status', l.status, 'category', l.category,
        'state', l.state, 'cover_path', l.cover_path, 'make', l.make, 'model', l.model, 'sold_price', l.sold_price) order by l.id desc)
      from (select id, updated_at, status, category, state, cover_path, make, model, sold_price from lots
             where status in ('live', 'offers', 'referred') or (status = 'sold' and ends_at >= now() - make_interval(days => greatest(coalesce(p_sold_days, 548), 0)))
             order by id desc limit 45000) l), '[]'::jsonb),
    'stores', coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'updated_at', s.updated_at) order by s.slug)
      from stores s where store_live(s)), '[]'::jsonb))
$$;
revoke all on function public.sitemap_rows(int) from public;
grant execute on function public.sitemap_rows(int) to anon, authenticated, service_role;
