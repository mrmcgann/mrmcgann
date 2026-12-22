-- =====================================================================================================================
-- Migration 114: store words (register section 65; docs/ecosystem-plan.md, stage 2)
--
-- Rory (23 December 2026 in New Zealand, "Okay sweet as continue as we were", after asking whether Australian law needs
-- the rule at all: it does here, since Tyrebiter is nobody's agent, so a business selling its own goods on it gives every
-- consumer guarantee, as on eBay; the auction exception covers only an auction run by the seller's agent). What else a
-- business writes to buyers follows its listings' rule (migrations 112 and 113): its store page (the tagline, About your
-- business, its own pages, its banners' words) and its enquiry forms (the viewing form's line, migration 79, and its
-- automatic reply, which we email for it) never say its buyers have no refunds, returns, warranty or guarantees, or that
-- it's sold as is ("no refunds for change of mind" is fine). Trade Me asks the same of policies "on your listings and Store
-- pages"; the regulators say a "no refunds" sign is unlawful, and that goes for an online store's returns policy too
-- (Australian Consumer Law ss 18, 29(1)(m), 64). Every store is a business's (store_save() asks for its name and ABN).
--
-- Stores are saved by store_save() (migration 110's) and the forms by store_forms_save() (migrations 79 and 80); each
-- checks its own rules first, then these check what changes, in words ('listing_words:', a passthrough: the website's
-- LISTING_WORDS.storeRights() at STORE_WORDS_WHERE's place in src/lib/listingWords.ts, word for word:
-- tests/unit/listingwords.test.mjs). Words written before this stay as they are until they change, so nothing else about
-- a store (its payments, its approval, its hours) is ever stopped by them.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The words, anyone's (pure, as answer_words_problem() is): where, named as its box is
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_rights_words(p_where text) returns text
language sql immutable as $$
  select 'leave out of ' || p_where || ' anything saying buyers have no refunds, returns, warranty or guarantees, or that it''s sold as is: your buyers'' rights under the Australian Consumer Law apply whatever you write. "No refunds for change of mind" is fine'
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A store's page as it's made or changed, whoever changes it: each part that changes, read as
--    listing_text_excludes_rights() reads a listing's words. A page is named by its title; pages and banners are checked
--    together when any of them changes (each is saved with the rest).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.stores_listing_words() returns trigger
language plpgsql set search_path = public as $$
declare e jsonb;
begin
  if not platform_mode() then return new; end if;
  if (tg_op = 'INSERT' or new.tagline is distinct from old.tagline) and listing_text_excludes_rights(new.tagline) then
    raise exception 'listing_words:%', store_rights_words('the tagline');
  end if;
  if (tg_op = 'INSERT' or new.about is distinct from old.about) and listing_text_excludes_rights(new.about) then
    raise exception 'listing_words:%', store_rights_words('About your business');
  end if;
  if (tg_op = 'INSERT' or new.pages is distinct from old.pages) and jsonb_typeof(new.pages) = 'array' then
    for e in select value from jsonb_array_elements(new.pages) loop
      if listing_text_excludes_rights(e->>'title') or listing_text_excludes_rights(e->>'body') then
        raise exception 'listing_words:%', store_rights_words(format('your page "%s"', e->>'title'));
      end if;
    end loop;
  end if;
  if (tg_op = 'INSERT' or new.promos is distinct from old.promos) and jsonb_typeof(new.promos) = 'array' then
    for e in select value from jsonb_array_elements(new.promos) loop
      if listing_text_excludes_rights(e->>'alt') then raise exception 'listing_words:%', store_rights_words('a banner''s words'); end if;
    end loop;
  end if;
  if (tg_op = 'INSERT' or new.viewing_note is distinct from old.viewing_note) and listing_text_excludes_rights(new.viewing_note) then
    raise exception 'listing_words:%', store_rights_words('what buyers see on the viewing form');
  end if;
  return new;
end $$;

drop trigger if exists aa_stores_listing_words on public.stores;
create trigger aa_stores_listing_words before insert or update of tagline, about, pages, promos, viewing_note on public.stores
  for each row execute function public.stores_listing_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Its automatic reply (store_private: its subject, and its messages for when it's open and when it's closed), as
--    it's changed. store_forms_save() saves it with an upsert, whose insert finds the row there (store_save() made it):
--    the update that follows checks what changes.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.store_private_reply_words() returns trigger
language plpgsql set search_path = public as $$
begin
  if not platform_mode() then return new; end if;
  if tg_op = 'INSERT' and exists (select 1 from store_private x where x.store_id = new.store_id) then return new; end if;
  if ((tg_op = 'INSERT' or new.reply_subject is distinct from old.reply_subject) and listing_text_excludes_rights(new.reply_subject))
     or ((tg_op = 'INSERT' or new.reply_open is distinct from old.reply_open) and listing_text_excludes_rights(new.reply_open))
     or ((tg_op = 'INSERT' or new.reply_closed is distinct from old.reply_closed) and listing_text_excludes_rights(new.reply_closed)) then
    raise exception 'listing_words:%', store_rights_words('your automatic reply');
  end if;
  return new;
end $$;

drop trigger if exists aa_store_private_reply_words on public.store_private;
create trigger aa_store_private_reply_words before insert or update of reply_subject, reply_open, reply_closed on public.store_private
  for each row execute function public.store_private_reply_words();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Who can call what: the words are anyone's; the triggers' are the tables' own
-- ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.store_rights_words(text) from public;
grant execute on function public.store_rights_words(text) to anon, authenticated, service_role;
revoke all on function public.stores_listing_words() from public, anon, authenticated;
revoke all on function public.store_private_reply_words() from public, anon, authenticated;
