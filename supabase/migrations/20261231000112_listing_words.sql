-- =====================================================================================================================
-- Migration 112: listing words (register section 65; docs/ecosystem-plan.md, stage 2)
--
-- Rory (23 December 2026 in New Zealand, "Okay next please", answering "check what sellers write in their own listings,
-- the way Trade Me does"). This copies Trade Me's dealer listing rules for what a seller writes:
--  - its title and subtitle: no word longer than 20 characters, a subtitle up to 50 characters (ours was 70), and no "<"
--    or "@" in a subtitle (an "@" is already a contact detail here, and we leave out ">" too);
--  - its description: nothing "that shows that you're trying to opt-out of the Consumers Guarantee Act" (Trade Me's
--    listing rules), and an in-trade seller "should not be using 'as is, where is' at all". Ours: a business never says
--    its buyers have no refunds, returns, warranty or guarantees, or that it's sold as is, in its title, subtitle or
--    description (the consumer guarantees apply whatever a listing says: Australian Consumer Law ss 18, 29(1)(m), 64), and
--    "no refunds for change of mind" is fine (the ACCC's own example of a lawful sign). A private seller isn't in trade,
--    so may still sell as is.
-- The same rules in src/lib/listingWords.ts (List an item and the plan picker on both websites) and the API (ListItem.cs,
-- Plans.cs, and Stock.cs for stock files and dealer software, which are always a business's), each pattern word for word
-- (tests/unit/listingwords.test.mjs). Here they hold every listing in the marketplace as it changes: only the words that
-- change, and all of them as a draft goes live, so a listing written before them never stops anything else changing it.
-- A business's standard subtitle (migration 86) follows the subtitle's rules, and "change of mind" is fine there too.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The rules: a word longer than 20 characters (no space, tab, line break or non-breaking space in 21 of them), and a
--    business's buyers' rights, read as words (letters and numbers in lower case, everything else one space, a space at
--    each end) with what the law allows ("no refunds for change of mind" and its kind) taken out first: LONG_WORD,
--    RIGHTS_SPLIT, RIGHTS_LAWFUL and RIGHTS_EXCLUDED in src/lib/listingWords.ts
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_long_word(p text) returns boolean
language sql immutable as $$
  select coalesce(p, '') ~ '[^ \t\r\n\u00a0]{21}'
$$;

create or replace function public.listing_text_excludes_rights(p text) returns boolean
language sql immutable as $$
  select regexp_replace(regexp_replace(' ' || lower(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]+', ' ', 'g')) || ' ',
           ' (no|without) (refund|refunds|return|returns|exchange|exchanges)( (or|and|nor) (refund|refunds|return|returns|exchange|exchanges))*( (for|on|if|upon|after|with|due to|because of))?( (a|any|simple|simply|just|you|your|their|the))* (change|changes|changing|changed) (of|your|their) mind(?= )',
           ' |', 'g'),
           ' (change|changes) of mind (no|without) (refund|refunds|return|returns|exchange|exchanges)( (or|and|nor) (refund|refunds|return|returns|exchange|exchanges))*(?= )',
           ' |', 'g')
       ~ ' (no|without) (refund|refunds|return|returns|warranty|warranties|guarantee|guarantees) | as is where is | sold as is '
$$;

-- What's wrong with a listing's title, subtitle and description by these rules (null when nothing is, and a part left
-- null isn't checked): the subtitle's length, a long word in the title or subtitle, the subtitle's marks, and for a
-- business anything taking away its buyers' rights. LISTING_WORDS and listingWordsProblem() say the same.
create or replace function public.listing_words_problem(p_title text, p_subtitle text, p_take text, p_business boolean) returns text
language sql immutable as $$
  select case
    when char_length(p_subtitle) > 50 then 'the subtitle is up to 50 characters'
    when public.listing_long_word(p_title) then 'words in the title are up to 20 characters each: put spaces between them'
    when public.listing_long_word(p_subtitle) then 'words in the subtitle are up to 20 characters each: put spaces between them'
    when p_subtitle ~ '[<>]' then 'leave "<" and ">" out of the subtitle'
    when p_business and public.listing_text_excludes_rights(p_title) then
      'leave out of the title anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: when you sell as a business, your buyers'' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine'
    when p_business and public.listing_text_excludes_rights(p_subtitle) then
      'leave out of the subtitle anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: when you sell as a business, your buyers'' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine'
    when p_business and public.listing_text_excludes_rights(p_take) then
      'leave out of the description anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: when you sell as a business, your buyers'' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine'
  end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Every listing in the marketplace, as it changes: the words that changed, or all of them as a draft goes live (or one
--    is made live), refused in words ('listing_words:'). A business's listing is one whose seller has a business
--    membership (migration 87: what lot_a_seller_type writes into it), read here as this runs first of the checks as a
--    listing goes live (triggers fire in name order), so its words are what a seller hears about first. A listing's
--    status changing anywhere else (closing, going live on its day) checks nothing.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lots_listing_words() returns trigger
language plpgsql set search_path = public as $$
declare v_publish boolean; v_title boolean; v_sub boolean; v_take boolean; v_business boolean; v_problem text;
begin
  if tg_op = 'INSERT' then
    if new.status is null or new.status not in ('scheduled', 'live') then return new; end if;
    v_title := true; v_sub := true; v_take := true;
  else
    v_publish := new.status in ('scheduled', 'live') and old.status = 'draft';
    v_title := v_publish or new.title is distinct from old.title;
    v_sub := v_publish or new.subtitle is distinct from old.subtitle;
    v_take := v_publish or new.take is distinct from old.take;
    if not (v_title or v_sub or v_take) then return new; end if;
  end if;
  if not platform_mode() then return new; end if;
  v_business := coalesce((select p.membership = 'business' from profiles p where p.id = new.seller_id), new.seller_type = 'business');
  v_problem := listing_words_problem(case when v_title then new.title end, case when v_sub then new.subtitle end,
                                     case when v_take then new.take end, v_business);
  if v_problem is not null then raise exception 'listing_words:%', v_problem; end if;
  return new;
end $$;

drop trigger if exists lot_000_listing_words on public.lots;
create trigger lot_000_listing_words before insert or update of title, subtitle, take, status on public.lots
  for each row execute function public.lots_listing_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The seller's own choices (migration 47's, the subtitle up to 50 characters now; its words and marks are the
--    listing's own rules, above)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.seller_listing_options(p_lot bigint, p_days int, p_hour int, p_subtitle text) returns boolean
language plpgsql security definer set search_path = public as $$
declare l lots%rowtype; v_sub text := nullif(regexp_replace(trim(coalesce(p_subtitle, '')), '\s+', ' ', 'g'), '');
begin
  select * into l from lots where id = p_lot for update;
  if not found or l.seller_id is distinct from (select auth.uid()) then raise exception 'not_found'; end if;
  if l.status = 'live' then
    -- once it's live, how long it runs stays; only the subtitle can change
    if (p_days is not null and p_days is distinct from l.run_days) or (p_hour is not null and p_hour is distinct from l.end_hour) then
      raise exception 'already_listed';
    end if;
  elsif l.status not in ('draft', 'scheduled') then raise exception 'already_listed';
  end if;
  if p_days is not null and (p_days < 2 or p_days > 30) then raise exception 'bad_days:an auction runs from 2 to 30 days'; end if;
  if p_hour is not null and (p_hour < 0 or p_hour > 23) then raise exception 'bad_hour'; end if;
  if char_length(coalesce(v_sub, '')) > 50 then raise exception 'subtitle_long:a subtitle is up to 50 characters'; end if;
  if v_sub ~* '(@|https?://|www\.|\.com\b|\.au\b)' or regexp_replace(coalesce(v_sub, ''), '[\s().+-]', '', 'g') ~ '\d{8,}' then
    raise exception 'no_contact_details:a subtitle can''t include a phone number, email or website. Buyers contact you through Tyrebiter';
  end if;
  update lots set run_days = case when l.status = 'live' then run_days else p_days end, end_hour = case when l.status = 'live' then end_hour else p_hour end,
         subtitle = case when p_subtitle is null then subtitle else v_sub end, updated_at = now()
   where id = p_lot;
  return true;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. A business's standard subtitle and text (migration 86's, its subtitle by a listing's rules now: up to 50 characters,
--    no word over 20, no "<" or ">"; "no refunds for change of mind" is fine)
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.listing_text_problem(p_subtitle text, p_text text) returns text
language sql immutable as $$
  select case
    when char_length(coalesce(p_subtitle, '')) > 50 then 'the standard subtitle is up to 50 characters'
    when p_subtitle ~ '[\n\r]' then 'the standard subtitle is one line'
    when public.listing_long_word(p_subtitle) then 'words in the standard subtitle are up to 20 characters each: put spaces between them'
    when p_subtitle ~ '[<>]' then 'leave "<" and ">" out of the standard subtitle'
    when char_length(coalesce(p_text, '')) > 1000 then 'the standard text is up to 1,000 characters'
    when public.has_contact_details(p_subtitle) or public.has_contact_details(p_text) then
      'leave phone numbers, emails and websites out of it: buyers contact you through Tyrebiter'
    when public.listing_text_excludes_rights(p_subtitle) or public.listing_text_excludes_rights(p_text) then
      'leave out anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: your buyers'' rights under the Australian Consumer Law apply whatever a listing says. "No refunds for change of mind" is fine'
  end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Who can call what: the rules are anyone's (pure words, as migration 86's are); the trigger's is the table's own
-- ---------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.listing_long_word(text)', 'public.listing_text_excludes_rights(text)', 'public.listing_words_problem(text, text, text, boolean)',
    'public.listing_text_problem(text, text)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
  execute 'revoke all on function public.lots_listing_words() from public, anon, authenticated';
  revoke all on function public.seller_listing_options(bigint, int, int, text) from public, anon;
  grant execute on function public.seller_listing_options(bigint, int, int, text) to authenticated, service_role;
end $$;
