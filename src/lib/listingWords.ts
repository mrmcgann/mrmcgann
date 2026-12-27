// What a seller writes in their own listing, checked the way the reference site checks it (migration 112; register section 65).
// The reference site's dealer listing rules: a word in a title or subtitle is up to 20 characters, a subtitle up to 50 with no "<"
// or "@" (an "@" is a contact detail here anyway, and we leave out ">" too), and nothing in a listing "that shows that
// you're trying to opt-out" of the consumer guarantees: an in-trade seller "should not be using 'as is, where is' at all".
// Ours: a business never says its buyers have no refunds, returns, warranty or guarantees, or that it's sold as is (the
// Australian Consumer Law's guarantees apply whatever a listing says: ss 18, 29(1)(m), 64), and "no refunds for change
// of mind" is fine, as the ACCC says. A private seller isn't in trade, so may sell as is.
//
// Pure, with no imports: List an item and the plan picker on both websites, the API (ListItem.cs, Plans.cs, Stock.cs,
// through shared.json "listItem", with JavaScript's meaning) and the database (migration 112: listing_long_word(),
// listing_text_excludes_rights(), listing_words_problem(), each pattern word for word) say the same. A business's answers
// to buyers' questions follow the same rights rule, since everyone sees them on the listing (migration 113:
// answer_words_problem(), LISTING_WORDS.rights("answer"), whoever writes the answer: the seller, their team or their
// dealer software), and so does what else a business writes to buyers (migration 114: store_rights_words(),
// LISTING_WORDS.storeRights() at STORE_WORDS_WHERE's place): its store page, checked by storeProblem() in stores.ts, and
// its enquiry forms (the viewing form's line and its automatic reply), by formsRightsProblem(); a business's listing note
// on how to pay (migration 115: pay_note_words_problem(), stepProblem("delivery"), LISTING_WORDS.rights("other way to
// pay")) and a watchlist offer's something extra (watch_offer_send(), at STORE_WORDS_WHERE.offer's place); and its
// shipping words (migration 116): a listing's or a shipping template's shipping options (shipping_words_problem(),
// stepProblem("delivery"), templateProblem(), LISTING_WORDS.rights("shipping options")), and what it tells its buyer after
// a sale, the note with a shipping cost and the courier's name (invoices_ship_words(), at STORE_WORDS_WHERE.shipNote's
// and .courier's places); and, last (migration 117), the feedback it leaves for its buyer and its reply to its buyer's
// feedback, both on its public page (member_feedback_words(), at STORE_WORDS_WHERE.feedback's and .feedbackReply's).

/** A subtitle's most characters (the reference site's 50). */
export const SUBTITLE_MAX = 50;
/** A word's most characters, in a title or a subtitle (the reference site's 20). */
export const WORD_MAX = 20;

/** A word longer than WORD_MAX: that many characters and one more with no space between them. */
export const LONG_WORD = `[^ \\t\\r\\n\\u00a0]{${WORD_MAX + 1}}`;
/** What a subtitle leaves out. */
export const SUBTITLE_MARKS = "[<>]";

// The rights check reads words: letters and numbers in lower case, everything else between them one space, with a
// space at each end, so " sold as is " is the phrase wherever it's written ("Sold AS-IS!").
/** What isn't a letter or number (each run of it becomes one space). */
export const RIGHTS_SPLIT = "[^A-Za-z0-9]+";
const REFUND = "(refund|refunds|return|returns|exchange|exchanges)";
/** What the law allows, taken out before the check: "no refunds for change of mind", "no returns if you change your
 *  mind", "change of mind: no refunds or exchanges" (each one replaced by " |", so no phrase reaches across it). */
export const RIGHTS_LAWFUL = [
  ` (no|without) ${REFUND}( (or|and|nor) ${REFUND})*( (for|on|if|upon|after|with|due to|because of))?( (a|any|simple|simply|just|you|your|their|the))* (change|changes|changing|changed) (of|your|their) mind(?= )`,
  ` (change|changes) of mind (no|without) ${REFUND}( (or|and|nor) ${REFUND})*(?= )`,
];
/** What a business can't say: no refunds, returns, warranty or guarantees, as is where is, sold as is. */
export const RIGHTS_EXCLUDED = " (no|without) (refund|refunds|return|returns|warranty|warranties|guarantee|guarantees) | as is where is | sold as is ";

/** Where in a listing the words are (an answer to a buyer's question shows on the listing too: migration 113; its note on
 *  how to pay, "Other (say how)", shows under Payment options: migration 115; its shipping options' words show under
 *  Shipping & pick-up options and as the buyer chooses: migration 116). */
export type ListingPart = "title" | "subtitle" | "description" | "answer" | "other way to pay" | "shipping options";

/** Each refusal, in the database's words too. */
export const LISTING_WORDS = {
  subtitleLong: `The subtitle is up to ${SUBTITLE_MAX} characters.`,
  titleWord: `Words in the title are up to ${WORD_MAX} characters each: put spaces between them.`,
  subtitleWord: `Words in the subtitle are up to ${WORD_MAX} characters each: put spaces between them.`,
  subtitleMarks: `Leave "<" and ">" out of the subtitle.`,
  rights: (where: ListingPart) => `Leave out of the ${where} anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: when you sell as a business, your buyers' rights under the Australian Consumer Law apply whatever the listing says. "No refunds for change of mind" is fine.`,
  /** A business's store page, or what its enquiry forms say (migration 114): every store is a business's. */
  storeRights: (where: string) => `Leave out of ${where} anything saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: your buyers' rights under the Australian Consumer Law apply whatever you write. "No refunds for change of mind" is fine.`,
};

/** Where on a business's store page, in its enquiry forms, in a watchlist offer, in what it tells its buyer after a sale
 *  or in its feedback the words are (migrations 114 to 117: store_rights_words()'s places), each named as its box is. */
export const STORE_WORDS_WHERE = {
  tagline: "the tagline",
  about: "About your business",
  page: (title: string) => `your page "${title}"`,
  banner: "a banner's words",
  viewing: "what buyers see on the viewing form",
  reply: "your automatic reply",
  offer: "the offer",
  /** the note with a shipping cost it arranged after the sale ("How you'll send it", migration 90) */
  shipNote: "the note on how you'll send it",
  /** the courier's name as it marks it sent (migration 93) */
  courier: "the courier's name",
  /** the feedback it leaves for its buyer, and its reply to its buyer's feedback (migrations 48 and 117) */
  feedback: "your feedback",
  feedbackReply: "your reply",
  /** what its team writes in a live chat, and the greeting a buyer sees first in one (migration 137) */
  chat: "your message",
  chatGreeting: "your greeting",
  /** a hotspot on a listing's 360° spin or its inside: what it shows and more about it (migration 144) */
  spot: "a hotspot",
};

/** Whether the words have one longer than WORD_MAX. */
export const hasLongWord = (s: unknown) => new RegExp(LONG_WORD).test(String(s ?? ""));
/** Whether a subtitle has what it leaves out. */
export const hasSubtitleMarks = (s: unknown) => new RegExp(SUBTITLE_MARKS).test(String(s ?? ""));

/** Whether the words tell buyers they have no rights the consumer guarantees give them (listing_text_excludes_rights()). */
export function excludesRights(s: unknown): boolean {
  let t = ` ${String(s ?? "").replace(new RegExp(RIGHTS_SPLIT, "g"), " ").toLowerCase()} `;
  for (const lawful of RIGHTS_LAWFUL) t = t.replace(new RegExp(lawful, "g"), " |");
  return new RegExp(RIGHTS_EXCLUDED).test(t);
}

/** What a business's enquiry forms say taking away its buyers' rights (migration 114), as store_forms_save() saves them:
 *  the viewing form's line, then its automatic reply's subject and messages (null if none). */
export function formsRightsProblem(f: { note?: unknown; subject?: unknown; open?: unknown; closed?: unknown }): string | null {
  if (excludesRights(f.note)) return LISTING_WORDS.storeRights(STORE_WORDS_WHERE.viewing);
  if ([f.subject, f.open, f.closed].some((t) => excludesRights(t))) return LISTING_WORDS.storeRights(STORE_WORDS_WHERE.reply);
  return null;
}

/** A business's title, subtitle or description taking away its buyers' rights, the first that does (null if none). */
export function rightsProblem(title: string | null, subtitle: string | null, description: string | null): string | null {
  for (const [where, text] of [["title", title], ["subtitle", subtitle], ["description", description]] as const) {
    if (text != null && excludesRights(text)) return LISTING_WORDS.rights(where);
  }
  return null;
}

/** What's wrong with a title, subtitle and description by these rules (null when nothing is): the subtitle's length,
 *  then a long word in the title or subtitle, the subtitle's marks, and for a business anything taking away its buyers'
 *  rights. A part left null isn't checked (the database checks only what changed: listing_words_problem()). */
export function listingWordsProblem(title: string | null, subtitle: string | null, description: string | null, business: boolean): string | null {
  if (subtitle != null && subtitle.length > SUBTITLE_MAX) return LISTING_WORDS.subtitleLong;
  if (title != null && hasLongWord(title)) return LISTING_WORDS.titleWord;
  if (subtitle != null && hasLongWord(subtitle)) return LISTING_WORDS.subtitleWord;
  if (subtitle != null && hasSubtitleMarks(subtitle)) return LISTING_WORDS.subtitleMarks;
  return business ? rightsProblem(title, subtitle, description) : null;
}
