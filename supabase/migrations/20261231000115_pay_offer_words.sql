-- =====================================================================================================================
-- Migration 115: the last of what a business writes to buyers (register section 65; docs/ecosystem-plan.md, stage 2)
--
-- Rory (23 December 2026 in New Zealand, "okay next please", answering "the 'how to pay' note on a listing, and the
-- 'something extra' line in a watchlist offer"). They follow the rule its listings, answers and store already do
-- (migrations 112 to 114): never saying its buyers have no refunds, returns, warranty or guarantees, or that it's sold as
-- is ("no refunds for change of mind" is fine). Tyrebiter is nobody's agent, so a business selling its own goods here
-- gives every consumer guarantee (Australian Consumer Law ss 18, 29(1)(m), 64).
--
--  - A listing's note on how to pay (lots.pay_note, "Other (say how)", migration 52) shows under Payment options, the
--    listing's own words: a business's is checked as lots_listing_words() checks the rest (migration 112), when it
--    changes or as a draft goes live, in LISTING_WORDS.rights("other way to pay")'s words. A private seller's isn't.
--  - A watchlist offer's "something extra" (migration 84) is always a business's: watch_offer_send() checks it first, in
--    LISTING_WORDS.storeRights() at STORE_WORDS_WHERE.offer's place, whether the offer is checked (dry) or sent. The
--    function as it was (migration 105's) is kept as watch_offer_send_core(), server only, as migration 80 wrapped the
--    inbox's functions.
-- Words written before this stay as they are until they change.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The note on how to pay: the rule, anyone's (pure, as answer_words_problem() is), and every listing as it's written
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.pay_note_words_problem(p_note text, p_business boolean) returns text
language sql immutable as $$
  select case when p_business and public.listing_text_excludes_rights(p_note) then
    'leave out of the other way to pay anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: when you sell as a business, your buyers'' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine'
  end
$$;

-- after lot_000_listing_words (triggers fire in name order), so a listing's title, subtitle and description are said first,
-- as List an item's details step comes before its payment step
create or replace function public.lots_pay_note_words() returns trigger
language plpgsql set search_path = public as $$
declare v_problem text;
begin
  if tg_op = 'INSERT' then
    if new.status is null or new.status not in ('scheduled', 'live') then return new; end if;
  elsif not ((new.status in ('scheduled', 'live') and old.status = 'draft') or new.pay_note is distinct from old.pay_note) then
    return new;
  end if;
  if new.pay_note is null or not platform_mode() then return new; end if;
  v_problem := pay_note_words_problem(new.pay_note,
    coalesce((select p.membership = 'business' from profiles p where p.id = new.seller_id), new.seller_type = 'business', false));
  if v_problem is not null then raise exception 'listing_words:%', v_problem; end if;
  return new;
end $$;

drop trigger if exists lot_000_pay_note_words on public.lots;
create trigger lot_000_pay_note_words before insert or update of pay_note, status on public.lots
  for each row execute function public.lots_pay_note_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A watchlist offer's something extra: checked first, then the offer as it was (checked or sent)
-- ---------------------------------------------------------------------------------------------------------------------
alter function public.watch_offer_send(bigint, text, numeric, text, int, boolean) rename to watch_offer_send_core;

create or replace function public.watch_offer_send(p_lot bigint, p_kind text, p_amount numeric, p_extra text, p_days int,
  p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_kind = 'extra' and platform_mode() and listing_text_excludes_rights(p_extra) then
    raise exception 'listing_words:%', store_rights_words('the offer');
  end if;
  return watch_offer_send_core(p_lot, p_kind, p_amount, p_extra, p_days, p_dry);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who can call what: the rule is anyone's; the trigger's the table's own; the offer as before (the business's team
--    through the API), its core the server's alone
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.pay_note_words_problem(text, boolean) from public;
grant execute on function public.pay_note_words_problem(text, boolean) to anon, authenticated, service_role;
revoke all on function public.lots_pay_note_words() from public, anon, authenticated;
revoke all on function public.watch_offer_send_core(bigint, text, numeric, text, int, boolean) from public, anon, authenticated;
grant execute on function public.watch_offer_send_core(bigint, text, numeric, text, int, boolean) to service_role;
revoke all on function public.watch_offer_send(bigint, text, numeric, text, int, boolean) from public, anon;
grant execute on function public.watch_offer_send(bigint, text, numeric, text, int, boolean) to authenticated, service_role;
