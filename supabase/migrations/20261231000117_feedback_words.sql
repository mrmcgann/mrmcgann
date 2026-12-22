-- =====================================================================================================================
-- Migration 117: a business's feedback words (register section 65; docs/ecosystem-plan.md, stage 2)
--
-- Rory (23 December 2026 in New Zealand, "Yes please", answering the plan to check a business's reply to feedback, and
-- the feedback it leaves for its buyer, for "no refunds" and "sold as is"). Feedback and its reply show on the member's
-- public page (member_profile(), migration 48), so a business's are something it tells every buyer who looks. They
-- follow the rule the rest of what a business writes to buyers already does (migrations 112 to 116): never saying its
-- buyers have no refunds, returns, warranty or guarantees, or that it's sold as is ("no refunds for change of mind" is
-- fine). Tyrebiter is nobody's agent, so a business selling its own goods here gives every consumer guarantee
-- (Australian Consumer Law ss 18, 29(1)(m), 64).
--
--  - Checked only where the business was the seller in that trade (the listing's own seller type, as migration 116 reads
--    a sale): the feedback it leaves for its buyer (from_role 'seller') and its reply to its buyer's feedback (from_role
--    'buyer'). A buyer's feedback is never checked, and we still never take feedback down for being negative.
--  - Each as it's written or changed, after leave_feedback()'s and reply_feedback()'s own checks (its length and contact
--    details), at STORE_WORDS_WHERE.feedback's and .feedbackReply's places. Replies can't be changed, so those already
--    posted stay as they are; feedback written before this stays until it's changed.
-- =====================================================================================================================

create or replace function public.member_feedback_words() returns trigger
language plpgsql set search_path = public as $$
declare v_comment boolean; v_reply boolean;
begin
  v_comment := new.from_role = 'seller' and new.comment is not null and (tg_op = 'INSERT' or new.comment is distinct from old.comment);
  v_reply := new.from_role = 'buyer' and new.reply is not null and (tg_op = 'INSERT' or new.reply is distinct from old.reply);
  if not (v_comment or v_reply) or not platform_mode() then return new; end if;
  if not coalesce((select l.seller_type = 'business' from lots l where l.id = new.lot_id), false) then return new; end if;
  if v_comment and listing_text_excludes_rights(new.comment) then
    raise exception 'listing_words:%', store_rights_words('your feedback');
  end if;
  if v_reply and listing_text_excludes_rights(new.reply) then
    raise exception 'listing_words:%', store_rights_words('your reply');
  end if;
  return new;
end $$;

drop trigger if exists aa_member_feedback_words on public.member_feedback;
create trigger aa_member_feedback_words before insert or update of comment, reply on public.member_feedback
  for each row execute function public.member_feedback_words();

revoke all on function public.member_feedback_words() from public, anon, authenticated;
