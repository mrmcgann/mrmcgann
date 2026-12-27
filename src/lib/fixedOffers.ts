// Fixed Price Offers, the reference site's way (migration 131; register section 79): within 45 days of an auction or a Buy Now
// listing closing without selling, its seller sends one offer, at a price they choose, to the members who bid on it or
// watched it, for 1, 3 or 7 days. Whoever accepts first buys it, as Buy Now does (each of several chooses how many, while
// there are some left). A member who bid on it or watched it can ask the seller for one, without the seller learning who.
// The words are sentences with blanks ({price}, {when}, {n}...), filled here and by both apps the same way (shared.json
// "buy" → "fixedOffer" and "mine" → "fixedOffer", held by app.json's cases). Pure: no Next or Node imports.
import { money } from "./format.ts";
import { onClock } from "./listingPlans.ts";

/** fixed_offer_limits() in the database: within how many days of closing, how long it can run, how many of a Buy Now
 *  listing's, and the highest price. */
export const FIXED_OFFER_LIMITS = { withinDays: 45, days: [1, 3, 7], quantityMax: 1000, priceMax: 10_000_000 } as const;

/** A sentence's blanks filled: "{price}" → "$180". A blank with nothing to fill stays as it is. */
export const fillOffer = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (blank: string, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : blank));

/** The member's side, on the listing (and the watchlist's line): the offer sent to them, answering it, or asking for one. */
export const FIXED_OFFER_BUY = {
  title: "A Fixed Price Offer for you",
  line: "{seller} is offering it to you for {price}.",
  lineEach: "{seller} is offering them to you for {price} each, with {left} to sell.",
  theSeller: "The seller",
  until: "Until {when}.",
  first: "Whoever accepts it first buys it, as Buy Now does.",
  several: "Each member who accepts it chooses how many, while there are some left.",
  pay: "You pay the seller directly, with no buyer fees.",
  accept: "Accept for {price}",
  acceptTitle: "Buy it for {price}?",
  acceptLead: "Accepting it buys the {title}: you and the seller have a sale, as with Buy Now.",
  acceptYes: "Accept it",
  accepting: "Accepting…",
  howMany: "How many",
  decline: "No thanks",
  declineAsk: "Say no thanks? You can't accept it after.",
  declineYes: "No thanks",
  keep: "Keep it",
  accepted: "You accepted it, so you've bought it.",
  seePurchase: "See your purchase",
  declined: "You said no thanks to this offer.",
  sold: "It's sold: someone else accepted the offer first.",
  withdrawn: "The seller withdrew this offer.",
  ended: "This offer has ended.",
  ask: "Ask the seller for a Fixed Price Offer",
  askLine: "It closed without selling. Ask the seller to send you a Fixed Price Offer, or to list it again: they're told someone asked, never who.",
  asking: "Asking…",
  asked: "You've asked the seller. They're told someone asked, never who.",
  /** the watchlist's line for a listing with an offer open to the member */
  watchLine: "Fixed Price Offer for you: {price}, until {when}",
} as const;

/** The seller's side (My listings on the website, My listing in both apps): sending one, and how it's going. */
export const FIXED_OFFER_SEND = {
  title: "Send a Fixed Price Offer",
  lede: "Offer it at a price you choose to the members who bid on it or watched it. Whoever accepts first buys it, and pays you directly.",
  ledeEach: "Offer what's left at a price you choose to the members who bid on it or watched it. Each member who accepts chooses how many, and pays you directly.",
  open: "Send a Fixed Price Offer",
  until: "You can send one until {day}.",
  price: "Your price",
  priceEach: "Your price each",
  quantity: "How many",
  quantityHint: "Up to {left}: what's left unsold.",
  days: "How long they have to accept it",
  dayOne: "1 day",
  dayMany: "{n} days",
  who: "Who gets it",
  bidder: "Bid {top}",
  bidderHighest: "Bid {top}, the highest bid",
  watcherOne: "The member watching it",
  watcherMany: "The {n} members watching it",
  watchersHint: "You never see who's watching.",
  nobody: "Nobody bid on it or watched it, so there's nobody to send one to. List it again instead.",
  askOne: "1 member asked you for one.",
  askMany: "{n} members asked you for one.",
  check: "Check it",
  checking: "Checking…",
  preview: "What they'll get",
  sendOne: "Send it to 1 member",
  sendMany: "Send it to {n} members",
  sending: "Sending…",
  change: "Change it",
  rules: [
    "One a listing, within 45 days of when it closed.",
    "Once it's sent you can't change it, list it again or answer its questions while it's open. You can withdraw it until someone accepts it.",
    "Each member sees only their own offer, and you never see who's watching.",
  ],
  sentOne: "Sent to 1 member: {price}, until {when}.",
  sentMany: "Sent to {n} members: {price}, until {when}.",
  sentEachOne: "Sent to 1 member: {price} each for {quantity}, until {when}.",
  sentEachMany: "Sent to {n} members: {price} each for {quantity}, until {when}.",
  progressNone: "Nobody has answered yet.",
  accepted: "{n} accepted",
  declined: "{n} said no thanks",
  soldOne: "Accepted: it's sold. The buyer's details are with the sale.",
  soldSome: "{sold} of {quantity} sold.",
  withdrawn: "You withdrew it.",
  ended: "It has ended.",
  withdraw: "Withdraw it",
  withdrawAsk: "Withdraw your offer? Members who haven't accepted it can't any more.",
  withdrawYes: "Withdraw it",
  keep: "Keep it",
} as const;

/** The member's own offer on a listing (fixed_offer_mine(), on /api/lots/{id}/me as fixed_offer). */
export interface FixedOfferView {
  price: number; left: number; quantity: number; buy_only: boolean; ends_at: string;
  status: "open" | "sold" | "withdrawn" | "ended"; mine: "sent" | "accepted" | "declined";
  bought?: number | null; invoice_id?: string | null; state?: string | null; seller?: string | null;
}

/** Whether the member can ask the seller for one (fixed_offer_ask_state(), on /api/lots/{id}/me as fixed_ask). */
export interface FixedAsk { can: boolean; asked: boolean }

/** The seller's offer as they see it (fixed_offer_doc()). */
export interface FixedOfferDoc {
  id: number; price: number; quantity: number; sold: number; days: number; sent_to: number; sent_at: string; ends_at: string;
  status: "open" | "sold" | "withdrawn" | "ended"; closed_at?: string | null; accepted: number; declined: number;
}

/** When it ends, as the listing's close is said: "Fri 18th Dec, 7:00pm Brisbane time" (fixed_offer_when()). */
export const fixedOfferWhen = (iso: string, state: string | null | undefined) => onClock(iso, state);

/** "1 day", "3 days" */
export const offerDays = (n: number) => (n === 1 ? FIXED_OFFER_SEND.dayOne : fillOffer(FIXED_OFFER_SEND.dayMany, { n }));

/** The member's offer in lines: what it is, until when, how it works, and (once it's answered, sold, withdrawn or ended)
 *  where it's up to; `open` says it can still be accepted. */
export function fixedOfferLines(o: FixedOfferView): { line: string; until: string; note: string; done: string | null; open: boolean } {
  const W = FIXED_OFFER_BUY;
  const seller = o.seller || W.theSeller;
  const line = o.buy_only ? fillOffer(W.lineEach, { seller, price: money(o.price), left: o.left }) : fillOffer(W.line, { seller, price: money(o.price) });
  const open = o.status === "open" && o.mine === "sent";
  const done = o.mine === "accepted" ? W.accepted
    : o.mine === "declined" && o.status === "open" ? W.declined
    : o.status === "sold" ? W.sold : o.status === "withdrawn" ? W.withdrawn : o.status === "ended" ? W.ended
    : o.mine === "declined" ? W.declined : null;
  return { line, until: fillOffer(W.until, { when: fixedOfferWhen(o.ends_at, o.state) }), note: `${o.buy_only && o.quantity > 1 ? W.several : W.first} ${W.pay}`, done, open };
}

/** The watchlist's line for an offer still open to the member, or nothing. */
export const fixedOfferWatchLine = (o: FixedOfferView | null | undefined) =>
  o && o.status === "open" && o.mine === "sent" ? fillOffer(FIXED_OFFER_BUY.watchLine, { price: money(o.price), when: fixedOfferWhen(o.ends_at, o.state) }) : null;

/** The seller's offer in lines: who it went to, at what and until when; how it's going. */
export function fixedOfferSentLines(o: FixedOfferDoc, state: string | null | undefined, buyOnly: boolean): { sent: string; progress: string } {
  const W = FIXED_OFFER_SEND;
  const v = { n: o.sent_to, price: money(o.price), quantity: o.quantity, when: fixedOfferWhen(o.ends_at, state) };
  const sent = fillOffer(buyOnly ? (o.sent_to === 1 ? W.sentEachOne : W.sentEachMany) : o.sent_to === 1 ? W.sentOne : W.sentMany, v);
  const answers = o.accepted || o.declined
    ? [o.accepted ? fillOffer(W.accepted, { n: o.accepted }) : null, o.declined ? fillOffer(W.declined, { n: o.declined }) : null].filter(Boolean).join(", ") + "."
    : W.progressNone;
  const some = fillOffer(W.soldSome, { sold: o.sold, quantity: o.quantity });
  const progress = o.status === "sold" ? (buyOnly && o.quantity > 1 ? some : W.soldOne)
    : [buyOnly && o.sold > 0 ? some : null, o.status === "withdrawn" ? W.withdrawn : o.status === "ended" ? W.ended : null, answers].filter(Boolean).join(" ");
  return { sent, progress };
}

/** A price for the offer, as the seller types it: whole dollars, $1 to $10,000,000 (fixed_offer_send()'s rule). */
export function fixedPriceProblem(price: string | number): string | null {
  const n = typeof price === "number" ? price : Number(String(price).replace(/[$,\s]/g, ""));
  return String(price).trim() !== "" && Number.isInteger(n) && n >= 1 && n <= FIXED_OFFER_LIMITS.priceMax ? null : "Give your price in whole dollars, from $1.";
}
