-- =====================================================================================================================
-- Migration 116: a business's shipping words (register section 65; docs/ecosystem-plan.md, stage 2)
--
-- Rory (23 December 2026 in New Zealand, "Okay next please", answering "the name it gives each shipping option, and the
-- short note it can send with a shipping cost after a sale"). They follow the rule the rest of what a business writes to
-- buyers already does (migrations 112 to 115): never saying its buyers have no refunds, returns, warranty or guarantees,
-- or that it's sold as is ("no refunds for change of mind" is fine). Tyrebiter is nobody's agent, so a business selling
-- its own goods here gives every consumer guarantee (Australian Consumer Law ss 18, 29(1)(m), 64).
--
--  - A listing's shipping options (lots.shipping, migration 90: each one's words, like "Courier Australia-wide") show
--    under its Shipping & pick-up options and as the buyer chooses: a business's are checked as its listing's other
--    words are (migration 112): each option whose words are new as they change, every one as a draft goes live, in
--    LISTING_WORDS.rights("shipping options")'s words. The check runs after lot_00_ship_template, so it reads a
--    template's options as the listing takes them.
--  - A shipping template's options (migration 92) are checked the same way as it's saved, since its listings show them.
--  - What a business tells its buyer after a sale (migrations 90 and 93): the note with a shipping cost it arranged, and
--    the courier's name as it marks it sent, at STORE_WORDS_WHERE.shipNote's and .courier's places. By the listing's own
--    seller type: a sale a private seller made stays a private sale.
-- Words written before this stay as they are until they change.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Shipping options: the rule, anyone's (pure, as pay_note_words_problem() is). Only the options whose words are new
--    are read (p_old null reads every one), so options written before this never stop the rest changing.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.shipping_words_problem(p_new jsonb, p_old jsonb, p_business boolean) returns text
language sql immutable as $$
  select case when p_business and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_new) = 'array' then p_new else '[]'::jsonb end) e
     where jsonb_typeof(e) = 'object' and public.listing_text_excludes_rights(e->>'label')
       and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_old) = 'array' then p_old else '[]'::jsonb end) o
                        where jsonb_typeof(o) = 'object' and btrim(coalesce(o->>'label', '')) = btrim(coalesce(e->>'label', ''))))
  then 'leave out of the shipping options anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: when you sell as a business, your buyers'' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine'
  end
$$;

-- every listing as it's written: on insert as scheduled or live, as a draft goes live (every option), or as its options
-- change (the new ones), by the seller's membership as lots_listing_words() reads it. After lot_00_ship_template
-- (triggers fire in name order), so a template's options are read as the listing takes them, and with ship_template in
-- its columns, since putting a listing on a template changes its options.
create or replace function public.lots_shipping_words() returns trigger
language plpgsql set search_path = public as $$
declare v_old jsonb; v_problem text;
begin
  if tg_op = 'INSERT' then
    if new.status is null or new.status not in ('scheduled', 'live') then return new; end if;
  elsif new.status in ('scheduled', 'live') and old.status = 'draft' then
    v_old := null;
  elsif new.shipping is distinct from old.shipping then
    v_old := old.shipping;
  else
    return new;
  end if;
  if not platform_mode() then return new; end if;
  v_problem := shipping_words_problem(new.shipping, v_old,
    coalesce((select p.membership = 'business' from profiles p where p.id = new.seller_id), new.seller_type = 'business', false));
  if v_problem is not null then raise exception 'listing_words:%', v_problem; end if;
  return new;
end $$;

drop trigger if exists lot_00_ship_words on public.lots;
create trigger lot_00_ship_words before insert or update of shipping, ship_template, status on public.lots
  for each row execute function public.lots_shipping_words();

-- a shipping template as it's made (every option) or changed (the new ones): a business member's
create or replace function public.shipping_templates_words() returns trigger
language plpgsql set search_path = public as $$
declare v_old jsonb; v_problem text;
begin
  if tg_op = 'UPDATE' then
    if new.shipping is not distinct from old.shipping then return new; end if;
    v_old := old.shipping;
  end if;
  if not platform_mode() then return new; end if;
  v_problem := shipping_words_problem(new.shipping, v_old,
    coalesce((select p.membership = 'business' from profiles p where p.id = new.seller_id), false));
  if v_problem is not null then raise exception 'listing_words:%', v_problem; end if;
  return new;
end $$;

drop trigger if exists aa_shipping_templates_words on public.shipping_templates;
create trigger aa_shipping_templates_words before insert or update of shipping on public.shipping_templates
  for each row execute function public.shipping_templates_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. After the sale: the note with a shipping cost (seller_send_shipping()) and the courier's name (seller_mark_sent()),
--    each as it changes, after their own checks (its length and contact details), when the listing was a business's
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.invoices_ship_words() returns trigger
language plpgsql set search_path = public as $$
declare v_note boolean; v_courier boolean;
begin
  v_note := new.ship_note is not null and (tg_op = 'INSERT' or new.ship_note is distinct from old.ship_note);
  v_courier := new.sent_courier is not null and (tg_op = 'INSERT' or new.sent_courier is distinct from old.sent_courier);
  if not (v_note or v_courier) or not platform_mode() then return new; end if;
  if not coalesce((select l.seller_type = 'business' from lots l where l.id = new.lot_id), false) then return new; end if;
  if v_note and listing_text_excludes_rights(new.ship_note) then
    raise exception 'listing_words:%', store_rights_words('the note on how you''ll send it');
  end if;
  if v_courier and listing_text_excludes_rights(new.sent_courier) then
    raise exception 'listing_words:%', store_rights_words('the courier''s name');
  end if;
  return new;
end $$;

drop trigger if exists aa_invoices_ship_words on public.invoices;
create trigger aa_invoices_ship_words before insert or update of ship_note, sent_courier on public.invoices
  for each row execute function public.invoices_ship_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who can call what: the rule is anyone's; the triggers are their tables' own
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.shipping_words_problem(jsonb, jsonb, boolean) from public;
grant execute on function public.shipping_words_problem(jsonb, jsonb, boolean) to anon, authenticated, service_role;
revoke all on function public.lots_shipping_words() from public, anon, authenticated;
revoke all on function public.shipping_templates_words() from public, anon, authenticated;
revoke all on function public.invoices_ship_words() from public, anon, authenticated;
