-- =====================================================================================================================
-- Migration 113: answer words (register section 65; docs/ecosystem-plan.md, stage 2)
--
-- Rory (23 December 2026 in New Zealand, "Okay next please", answering "check businesses' answers to buyers' questions
-- for the same 'no refunds' or 'sold as is' wording we now block in their listings"). On Trade Me, once a seller answers
-- a question "everyone can see it on the listing", and an in-trade seller "should not be using 'as is, where is' at all";
-- so a business's answer follows its listing's rule (migration 112): it never says its buyers have no refunds, returns,
-- warranty or guarantees, or that it's sold as is ("no refunds for change of mind" is fine). The consumer guarantees
-- apply whatever an answer says (Australian Consumer Law ss 18, 29(1)(m), 64). A private seller's answer isn't checked:
-- they aren't in trade, so may sell as is.
--
-- Answers are written by seller_answer_question() (migration 51: the seller's own, on My listings and in both apps) and
-- dealer_answer_question() (migration 80: the business's team in its leads inbox, and its dealer software); each checks
-- contact details first, then this checks what it writes, in words ('listing_words:', a passthrough: the website's
-- LISTING_WORDS.rights("answer") in src/lib/listingWords.ts, word for word: tests/unit/listingwords.test.mjs). An answer
-- written before this stays as it is, and staff hiding one changes nothing else.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The rule, anyone's to check (pure words, as listing_words_problem() is): what's wrong with an answer, null if
--    nothing is. A business's buyers' rights, read as listing_text_excludes_rights() reads a listing's words.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.answer_words_problem(p_answer text, p_business boolean) returns text
language sql immutable as $$
  select case when p_business and public.listing_text_excludes_rights(p_answer) then
    'leave out of the answer anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: when you sell as a business, your buyers'' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine'
  end
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Every answer in the marketplace as it's written (or changed), whoever writes it: a business's answer is one on a
--    listing whose seller has a business membership (migration 87), read here as lots_listing_words() reads it
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.lot_questions_answer_words() returns trigger
language plpgsql set search_path = public as $$
declare v_business boolean; v_problem text;
begin
  if new.answer is null or (tg_op = 'UPDATE' and new.answer is not distinct from old.answer) then return new; end if;
  if not platform_mode() then return new; end if;
  select coalesce((select p.membership = 'business' from profiles p where p.id = l.seller_id), l.seller_type = 'business')
    into v_business from lots l where l.id = new.lot_id;
  v_problem := answer_words_problem(new.answer, coalesce(v_business, false));
  if v_problem is not null then raise exception 'listing_words:%', v_problem; end if;
  return new;
end $$;

drop trigger if exists aa_lot_questions_answer_words on public.lot_questions;
create trigger aa_lot_questions_answer_words before insert or update of answer on public.lot_questions
  for each row execute function public.lot_questions_answer_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who can call what: the rule is anyone's; the trigger's is the table's own
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.answer_words_problem(text, boolean) from public;
grant execute on function public.answer_words_problem(text, boolean) to anon, authenticated, service_role;
revoke all on function public.lot_questions_answer_words() from public, anon, authenticated;
