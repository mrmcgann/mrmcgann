// A message that reads like a known scam (migration 186; build 30). The database reads each message as it's written, by rules of our own
// (scam_signs()): nothing's sent anywhere, and nothing's stopped. Only whoever it was written to is told, with what to do about it; whoever
// wrote it never is. Somebody who says a message is fine isn't told about the same thing from the same person again, and one they report goes
// to our team, a person, who decides. The emails' words are the database's (scam_line(), scam_warning()), held to these by unit scamwarning.

/** What each one is, and what to do about it. The order is which matters most: at most two are said. */
export const SCAM_SIGNS = {
  payid: "PayID is free, and it never needs an upgrade or a business account. Nobody has to send anything extra for you to be paid. If the money isn't in your own bank's app, it hasn't been sent.",
  code: "Never tell anybody a code that's been sent to you: it opens one of your own accounts. Nobody needs it to check you're real.",
  link: "You never need a link, a QR code or your card number to be paid. Don't open it.",
  us: "Tyrebiter never holds the money for a sale, and we never write to you as a buyer or a seller. Anything from us is in your notifications.",
  overpaid: "Paying too much and wanting some of it back, or passed on, is a trick: their payment turns out not to be real. Ask your bank before you send any of it on.",
  courier: "A courier doesn't bring the money, and you never pay one so that you can be paid.",
  paidmail: "An email or a screenshot doesn't show that you've been paid: they're easily made up. Look in your own bank's app before you hand anything over.",
  giftcard: "Money sent by gift card, crypto, Western Union or an overseas cheque can't be got back. Keep to the ways to pay that are on the listing.",
  details: "Never send anybody your card number, your bank log-in or a photo of your licence or passport. Your PayID, or a BSB and account number, is all anyone needs to pay you.",
  held: "Nobody here holds the money until you're happy, and made-up services that say they do are a common trick. Pay the seller yourself, once you've seen what you're buying.",
  deposit: "Don't pay anything for it until you've seen it, or somebody you trust has. A good seller will wait.",
  unseen: "Somebody who'll buy it without seeing it, and sends an agent or a courier for it, is how many scams begin. Keep hold of it until the money's in your own bank's app.",
  elsewhere: "Scammers ask you to carry on in WhatsApp, Telegram or by email, where we can't help. Keep to Tyrebiter's messages until you've met.",
} as const;

export type ScamSign = keyof typeof SCAM_SIGNS;

/** What a screen says with it. */
export const SCAM_WORDS = {
  head: "Careful: this reads like a known scam.",
  report: "Report it",
  fine: "It's fine",
  /** under it, once they've said */
  reported: "Thanks for telling us. Our team will look at it. Don't send them anything.",
  /** the line under the buttons */
  why: "Only you can see this. It goes by the words alone, so it can be wrong.",
  /** its own page, from an email */
  title: "A message that reads like a known scam",
  about: "From {from}, about your {title}.",
  aboutOther: "From {from}, about the {title}.",
  someone: "a member",
  saidFine: "You said this one's fine, so we won't say it about them again.",
  gone: "That message isn't here any more.",
  advice: "Read our safe buying advice ›",
} as const;

/** What's said about a message: a line for each thing it reads like, the two that matter most. */
export function scamLines(signs: unknown): string[] {
  if (!Array.isArray(signs)) return [];
  return (Object.keys(SCAM_SIGNS) as ScamSign[]).filter((k) => signs.includes(k)).slice(0, 2).map((k) => SCAM_SIGNS[k]);
}

/** A message's warning as the API gives it: only ever to whoever the message was written to. */
export interface MessageWarning { id: number; signs: string[]; reported?: boolean }

/** When somebody's messages go to our team (scam_limits() in the database, held by unit scamwarning): in this many days, to this many people for what
 *  asks for money, a code or a card, this many for the rest; and how long which message it was is kept. */
export const SCAM_LIMITS = { days: 30, people: 2, anyPeople: 3, keepDays: 365 } as const;

/** Where our team sees them: on the member's own page, and in the queue. */
export const SCAM_STAFF = {
  title: "Messages that read like a scam",
  lead: "Found by the words alone. What they wrote is shown once somebody's reported one, or several people have had one.",
  hidden: "Nobody's reported it, so its words aren't shown.",
  lost: "Its words have gone.",
  to: (name: string) => `To ${name}`,
  state: { fine: "They said it's fine", reported: "They reported it", none: "" },
  from: { question: "A question", answer: "An answer", email: "An email to a seller", chat: "Live chat", dispute: "A dispute report", note: "A note about shipping" } as Record<string, string>,
  sign: {
    payid: "PayID \"upgrade\"", code: "Asks for a code", link: "A link to be paid", us: "Says it's us", overpaid: "Paid too much", courier: "Courier to be paid", paidmail: "\"Look in your email\"",
    giftcard: "Gift cards or crypto", details: "Asks for card or ID", held: "Holds the money", deposit: "Pay before seeing it", unseen: "Buys it unseen", elsewhere: "Talk somewhere else",
  } as Record<ScamSign, string>,
};

/** What they read like, in a few words each: `PayID "upgrade", a link to be paid`. */
export function scamSignsLine(signs: unknown): string {
  const list = Array.isArray(signs) ? (Object.keys(SCAM_SIGNS) as ScamSign[]).filter((k) => signs.includes(k)).map((k) => SCAM_STAFF.sign[k]) : [];
  return list.map((w, i) => (i && !/^(PayID)/.test(w) ? w[0].toLowerCase() + w.slice(1) : w)).join(", ");
}
