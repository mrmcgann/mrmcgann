// Make an offer, with counter-offers, the reference site's way (migration 150; register section 100): a private seller lets buyers
// offer less than the price on a listing that's still open (an auction until bidding meets its reserve, a Buy Now only
// listing, or an asking price). The seller accepts it, declines it or sends one counter-offer back; each runs 24 hours, or
// until the listing closes. A buyer makes up to seven on a listing, one at a time. Accepting is a sale like any other, and
// what it sold for stays between the two of them. The rules are the database's (price_offer_make(), price_offer_reply(),
// price_offer_answer()); these are the words, sentences with blanks ({price}, {when}...), filled here and by both apps the
// same way (shared.json "buy" → "makeOffer" and "mine" → "offers", held by app.json's cases). Pure: no Next or Node imports.
import { money, moneyAuto } from "./format.ts";
import { summaryLine, type FeedbackSummary } from "./feedback.ts";
import { fillOffer, fixedOfferWhen } from "./fixedOffers.ts";

/** price_offer_limits() in the database: how long each runs, how many a buyer can make on a listing, and the highest. */
export const OFFER_LIMITS = { hours: 24, most: 7, priceMax: 10_000_000 } as const;

/** The buyer's side, on the listing (and the watchlist's line). */
export const MAKE_OFFER = {
  title: "Make an offer",
  lead: "Offer the seller a price. They can accept it, decline it or send you a counter-offer.",
  /** on an auction, for everyone bidding on it */
  auction: "The seller's taking offers too, so it could sell before the auction closes.",
  open: "Make an offer",
  again: "Make another offer",
  amount: "Your offer",
  amountEach: "Your offer for each",
  whole: "Whole dollars.",
  wholeMax: "Whole dollars, up to {max}.",
  wholeMin: "Whole dollars, {min} or more.",
  wholeBoth: "Whole dollars, from {min} to {max}.",
  notWhole: "Give your offer in whole dollars.",
  tooLow: "Bidding is at {bid}, so offer {min} or more.",
  tooHigh: "Offer {max} or less.",
  pay: "You'd pay the seller",
  /** under the total for an asking price: there's no account to pay into, so the two of them agree it (saleArranged());
   *  anything else says how as Buy Now does */
  arrange: "No buyer fees. You and the seller agree how you'll pay and when you'll get it. Their name and number are on your purchase page.",
  rules: "The seller has 24 hours to answer, or until the listing closes if that's sooner. You can take your offer back until they do. You can make up to {most} offers on a listing.",
  /** the tick, with a link to the Terms in the middle */
  ack: ["I've read the listing. If the seller accepts my offer, I've bought it at this price under the ", "Terms", "."],
  send: "Send offer of {price}",
  sending: "Sending…",
  cancel: "Cancel",
  // where the member's latest is up to
  yours: "Your offer",
  forYou: "A counter-offer for you",
  sent: "You've offered {price}.",
  sentUntil: "The seller has until {when} to answer.",
  takeBack: "Take it back",
  takeBackAsk: "Take your offer back? It still counts toward your {most}.",
  takeBackYes: "Take it back",
  keep: "Keep it",
  counter: "The seller would take {counter}.",
  counterUntil: "You offered {price}. You have until {when} to answer.",
  /** making another offer while a counter-offer is waiting */
  replaces: "Sending this says no to the seller's counter-offer of {counter}.",
  accept: "Accept {counter}",
  acceptTitle: "Buy it for {counter}?",
  acceptLead: "Accepting the counter-offer buys the {title}: you and the seller have a sale, as with Buy Now.",
  acceptYes: "Accept it",
  accepting: "Accepting…",
  decline: "No thanks",
  declineAsk: "Say no to the counter-offer of {counter}?",
  declineYes: "Say no",
  accepted: "The seller accepted your offer of {price}, so you've bought it.",
  acceptedCounter: "You accepted the counter-offer of {counter}, so you've bought it.",
  seePurchase: "See your purchase",
  declined: "The seller declined your offer of {price}.",
  declinedCounter: "You said no to the counter-offer of {counter}.",
  withdrawn: "You took back your offer of {price}.",
  withdrawnCounter: "The seller took back their counter-offer of {counter}.",
  ended: "The seller didn't answer your offer of {price} in time.",
  endedCounter: "The counter-offer of {counter} ran out before you answered it.",
  closed: "Your offer of {price} has closed.",
  closedCounter: "The counter-offer of {counter} has closed.",
  left: "You can make another offer ({left} left).",
  most: "You've made {most} offers on it, which is the most.",
  /** the watchlist's lines */
  watchSent: "Your offer: {price}, with the seller until {when}",
  watchCounter: "Counter-offer: {counter}. Answer by {when}",
} as const;

/** Why an offer closed by itself, word for word with price_offer_closed_text() in the database. */
export const OFFER_CLOSED: Record<string, string> = {
  sold: "It's sold.",
  bought: "You've bought it.",
  listing: "The listing has closed.",
  off: "The listing isn't taking offers any more.",
  seller: "The seller sells as a business now, so the listing doesn't take offers.",
  reserve: "Bidding has met the reserve, so the listing isn't taking offers any more. You can still bid on it.",
  bid: "Bidding has reached it. Offer more, or bid on it.",
  price: "The seller's price has come down to it, or below. Have another look.",
  quantity: "There aren't that many left.",
  changed: "The seller has changed the listing. See what's different, and offer again if you still want it.",
  account: "Their account has been closed.",
  // its background check, read again as the offer was accepted (migration 157)
  check: "When we checked it again, its background check had changed. See what's recorded now, and offer again if you still want it.",
  stolen: "When we checked it again, it was recorded as stolen, so it can't be sold here. Don't buy it.",
};

/** The seller's side: Start a listing's tick, My listings' offers and answering one. */
export const SELL_OFFERS = {
  // Start a listing, and changing a listing
  take: "Let buyers make you an offer",
  takeHint: "It's free. Nothing's sold unless you accept: you can also decline, or send a counter-offer.",
  takeAuction: "On an auction, buyers can make offers until bidding meets your reserve. Without a reserve, an offer has to be more than the bidding.",
  taking: "Taking offers",
  // My listings
  title: "Offers",
  toAnswer: "Offers to answer",
  toAnswerLead: "Each runs out at the time shown. Nothing's sold unless you accept.",
  toAnswerLine: "{price} from {name}. Answer by {when}.",
  someone: "A member",
  answerBy: "Answer by {when}.",
  accept: "Accept",
  acceptAsk: "Accept {price}? That's a sale at that price, and your listing closes.",
  acceptAskSome: "Accept {price}? That's a sale at that price, and the rest stay listed.",
  acceptYes: "Accept it",
  accepting: "Accepting…",
  decline: "Decline",
  declineAsk: "Decline {price}? They can make another offer while it's listed.",
  declineYes: "Decline it",
  counter: "Counter-offer",
  counterLabel: "Your counter-offer",
  counterLabelEach: "Your counter-offer for each",
  counterHint: "Whole dollars, more than {price}. They have 24 hours to answer, and you can send one for each offer.",
  counterHintMax: "Whole dollars, more than {price} and up to {max}. They have 24 hours to answer, and you can send one for each offer.",
  counterSend: "Send counter-offer",
  counterSending: "Sending…",
  notWhole: "Give your counter-offer in whole dollars.",
  tooLow: "Make it more than their offer of {price}.",
  tooHigh: "Make it {max} or less.",
  cancel: "Cancel",
  countered: "Your counter-offer: {counter}. They have until {when} to answer.",
  takeBack: "Take it back",
  takeBackAsk: "Take back your counter-offer of {counter}?",
  takeBackYes: "Take it back",
  keep: "Keep it",
  none: "No offers waiting.",
  on: "This listing takes offers.",
  off: "This listing doesn't take offers.",
  turnOn: "Take offers",
  turnOff: "Stop taking offers",
  offNote: "Offers you already have run their time.",
  earlier: "Earlier offers",
  // an earlier offer, in the seller's list: "Ava150 offered $250: you declined it"
  offered: "{name} offered {price}: {how}",
  how: {
    accepted: "you accepted it",
    acceptedCounter: "they accepted your counter-offer of {counter}",
    declined: "you declined it",
    declinedCounter: "they didn't take your counter-offer of {counter}",
    withdrawn: "they took it back",
    withdrawnCounter: "you took back your counter-offer of {counter}",
    ended: "it ran out",
    endedCounter: "your counter-offer of {counter} ran out",
    sold: "it closed when the listing sold",
    bought: "they bought it another way",
    listing: "it closed with the listing",
    off: "it closed when the listing stopped taking offers",
    seller: "it closed when you became a business member",
    reserve: "it closed when bidding met your reserve",
    bid: "it closed when bidding reached it",
    price: "it closed when your price came down to it",
    quantity: "it closed when there weren't that many left",
    changed: "it closed when you changed the listing",
    account: "their account was closed",
    check: "it closed when the background check changed",
    stolen: "it closed when it was recorded as stolen",
  },
} as const;

export type OfferStatus = "open" | "countered" | "accepted" | "declined" | "withdrawn" | "ended" | "closed";

/** An offer, as the database gives it to its buyer or its seller (price_offer_doc()). */
export interface PriceOffer {
  id: number; n: number; amount: number; quantity: number;
  delivery?: { kind?: string | null; label?: string | null } | null; shipping?: number | null;
  sent_at: string; ends_at: string; status: OfferStatus; why?: string | null;
  counter?: number | null; counter_ends_at?: string | null; decided_at?: string | null; invoice_id?: string | null;
}

/** The member's side of a listing that takes offers (price_offer_mine(), on /api/lots/{id}/me as price_offer): whether
 *  they can make one now, what it has to be between, how many they've left, and their latest. */
export interface MyOffer {
  can: boolean; problem?: string | null; min: number; max: number | null; stock: number; used: number; left: number; offer: PriceOffer | null;
}

/** An offer in its seller's list (price_offer_seller_doc()): who it's from by their member name and feedback, no more. */
export interface SellerOffer extends PriceOffer { from: string | null; feedback?: FeedbackSummary | null }

/** The seller's side of a listing (price_offers_for(), on /api/seller/listings as price_offers). */
export interface SellerOffers { on: boolean; can: boolean; problem?: string | null; max: number | null; open: SellerOffer[]; earlier: SellerOffer[] }

/** "$250", or for several "$60 for 2 ($30 each)" (price_offer_money()). */
export const offerMoney = (amount: number, quantity = 1) =>
  quantity > 1 ? `${money(amount * quantity)} for ${quantity} (${money(amount)} each)` : money(amount);

type OfferLot = {
  status?: string | null; method?: string | null; takes_offers?: boolean | null; seller_type?: string | null; starts_at?: string | null; ends_at?: string | null;
  has_reserve?: boolean | null; reserve_met?: boolean | null; asking_price?: number | string | null; buy_now_price?: number | string | null;
  current_bid?: number | string | null; bid_count?: number | null; quantity?: number | null; quantity_sold?: number | null;
};

/** What an offer on a listing has to be between (price_offer_min() and price_offer_max()): a dollar more than the bidding,
 *  up to the asking price, or under the Buy Now price while it can be bought at it. No most: any amount. */
export function offerRange(l: OfferLot): { min: number; max: number | null } {
  const bid = Number(l.current_bid) || 0, bids = Number(l.bid_count) || 0, buy = Number(l.buy_now_price) || 0;
  const min = l.method === "auction" && bids > 0 ? bid + 1 : 1;
  const max = l.method === "classified" ? Number(l.asking_price) || 0 : l.method === "buynow" ? buy - 1 : buy > 0 && bid < buy ? buy - 1 : null;
  return { min, max };
}

/** Whether a listing takes offers now, from what anyone can see of it (price_offer_problem()'s rules). */
export function takesOffers(l: OfferLot, now = Date.now()): boolean {
  if (!l.takes_offers || l.seller_type !== "private" || l.status !== "live") return false;
  if (!l.ends_at || new Date(l.ends_at).getTime() <= now || (l.starts_at && new Date(l.starts_at).getTime() > now)) return false;
  if (l.method === "auction" && l.has_reserve && l.reserve_met) return false;
  if (l.method === "buynow" && (Number(l.quantity) || 1) - (Number(l.quantity_sold) || 0) < 1) return false;
  const { min, max } = offerRange(l);
  return max === null || max >= min;
}

/** What an offer can be, under the amount. */
export function offerHint(min: number, max: number | null): string {
  const W = MAKE_OFFER;
  return min > 1 ? (max === null ? fillOffer(W.wholeMin, { min: money(min) }) : fillOffer(W.wholeBoth, { min: money(min), max: money(max) }))
    : max === null ? W.whole : fillOffer(W.wholeMax, { max: money(max) });
}

/** An amount as it's typed ("$1,250"), or null when it isn't one in whole dollars. */
export function offerAmount(text: string | number): number | null {
  const t = String(text).replace(/[$,\s]/g, "");
  const n = Number(t);
  return t !== "" && Number.isInteger(n) && n >= 1 && n <= OFFER_LIMITS.priceMax ? n : null;
}

/** What's wrong with an offer before it's sent (the database checks it again), or null. */
export function offerProblem(text: string | number, min: number, max: number | null): string | null {
  const W = MAKE_OFFER, n = offerAmount(text);
  if (n === null) return W.notWhole;
  if (n < min) return fillOffer(W.tooLow, { bid: money(min - 1), min: money(min) });
  return max !== null && n > max ? fillOffer(W.tooHigh, { max: money(max) }) : null;
}

/** What's wrong with a counter-offer before it's sent, or null: more than the offer, up to the listing's price. */
export function counterProblem(text: string | number, amount: number, max: number | null): string | null {
  const W = SELL_OFFERS, n = offerAmount(text);
  if (n === null) return W.notWhole;
  if (n <= amount) return fillOffer(W.tooLow, { price: money(amount) });
  return max !== null && n > max ? fillOffer(W.tooHigh, { max: money(max) }) : null;
}
/** What a counter-offer can be, under the amount. */
export const counterHint = (amount: number, max: number | null) =>
  max === null ? fillOffer(SELL_OFFERS.counterHint, { price: money(amount) }) : fillOffer(SELL_OFFERS.counterHintMax, { price: money(amount), max: money(max) });

const filled = (text: string, o: PriceOffer, state?: string | null) => fillOffer(text, {
  price: offerMoney(o.amount, o.quantity), counter: o.counter ? offerMoney(o.counter, o.quantity) : "", most: OFFER_LIMITS.most,
  when: fixedOfferWhen(o.status === "countered" ? o.counter_ends_at ?? o.ends_at : o.ends_at, state),
});

/** Where the member's latest offer is up to: its heading and lines, what they can do about it (take their offer back, or
 *  answer a counter-offer), and whether another can be made. */
export function myOfferLines(m: MyOffer, state: string | null | undefined): { title: string; line: string; until: string | null; act: "takeBack" | "answer" | null; again: string | null } | null {
  const W = MAKE_OFFER, o = m.offer;
  if (!o) return null;
  const countered = !!o.counter;
  if (o.status === "open") return { title: W.yours, line: filled(W.sent, o, state), until: filled(W.sentUntil, o, state), act: "takeBack", again: null };
  const again = m.can ? fillOffer(W.left, { left: m.left }) : !m.problem && m.left <= 0 && o.status !== "accepted" ? fillOffer(W.most, { most: OFFER_LIMITS.most }) : null;
  if (o.status === "countered") return { title: W.forYou, line: filled(W.counter, o, state), until: filled(W.counterUntil, o, state), act: "answer", again };
  const text = {
    accepted: countered ? W.acceptedCounter : W.accepted, declined: countered ? W.declinedCounter : W.declined,
    withdrawn: countered ? W.withdrawnCounter : W.withdrawn, ended: countered ? W.endedCounter : W.ended, closed: countered ? W.closedCounter : W.closed,
  }[o.status];
  const why = o.status === "closed" ? OFFER_CLOSED[o.why ?? ""] : null;
  return { title: W.yours, line: `${filled(text, o, state)}${why ? ` ${why}` : ""}`, until: null, act: null, again };
}

/** The watchlist's line for an offer still going, or null. */
export const offerWatchLine = (o: PriceOffer | null | undefined, state: string | null | undefined): string | null =>
  o?.status === "open" ? filled(MAKE_OFFER.watchSent, o, state) : o?.status === "countered" ? filled(MAKE_OFFER.watchCounter, o, state) : null;

/** How the buyer would get it, in the seller's list and their notice (price_offer_delivery() in the database). */
export function offerDeliveryLine(d: PriceOffer["delivery"], shipping?: number | null): string {
  const ship = Number(shipping) || 0;
  switch (d?.kind) {
    case "free": return "They'd have it sent, with your free shipping.";
    case "ship": return `They'd have it sent: ${d.label}, ${ship > 0 ? `${moneyAuto(ship)} on top.` : "free."}`;
    case "combine": return `They'd have it sent with their other purchase from you${ship > 0 ? `, ${moneyAuto(ship)} on top.` : "."}`;
    case "later": return "They'd like it sent, with the shipping cost arranged after the sale.";
    default: return "They'd pick it up.";
  }
}

/** An offer in the seller's list: who, how much, how they'd get it, and until when it can be answered (or that a
 *  counter-offer is with them). */
export function sellerOfferLines(o: SellerOffer, state: string | null | undefined): { who: string; feedback: string; price: string; how: string; until: string } {
  const W = SELL_OFFERS;
  return { who: o.from || W.someone, feedback: summaryLine(o.feedback), price: offerMoney(o.amount, o.quantity), how: offerDeliveryLine(o.delivery, o.shipping),
    until: filled(o.status === "countered" ? W.countered : W.answerBy, o, state) };
}

/** Whether the listing takes offers now, for its seller: on, off, or why it can't take one now (the database's words). */
export function offersNowLine(v: Pick<SellerOffers, "on" | "problem">): string {
  if (!v.on) return SELL_OFFERS.off;
  return v.problem ? `${v.problem.charAt(0).toUpperCase()}${v.problem.slice(1)}.` : SELL_OFFERS.on;
}

/** Accepting one, asked first: the listing closes, or (some of a Buy Now only listing's) the rest stay listed. */
export const acceptAskLine = (o: PriceOffer, left = 1) =>
  fillOffer(left > o.quantity ? SELL_OFFERS.acceptAskSome : SELL_OFFERS.acceptAsk, { price: offerMoney(o.amount, o.quantity) });

/** An earlier offer in the seller's list: "Ava150 offered $250: you declined it". */
export function earlierOfferLine(o: SellerOffer): string {
  const W = SELL_OFFERS, H = W.how, countered = !!o.counter;
  const how = o.status === "closed" ? (H as Record<string, string>)[o.why ?? ""] ?? H.listing
    : { accepted: countered ? H.acceptedCounter : H.accepted, declined: countered ? H.declinedCounter : H.declined,
        withdrawn: countered ? H.withdrawnCounter : H.withdrawn, ended: countered ? H.endedCounter : H.ended }[o.status as "accepted" | "declined" | "withdrawn" | "ended"] ?? H.ended;
  return fillOffer(W.offered, { name: o.from || W.someone, price: offerMoney(o.amount, o.quantity), how: filled(how, o) });
}

/** One of a seller's offers still to answer, for My listings' box, and its line: "$150 from Ava150. Answer by …". */
export interface OfferToAnswer { lot: number; title: string; line: string; offer: SellerOffer }
/** Every offer waiting on the seller, from their listings as My listings gets them: the one that runs out soonest first. */
export function offersToAnswer(rows: readonly { id: number; title: string; state?: string | null; price_offers?: SellerOffers | null }[]): OfferToAnswer[] {
  const line = (o: SellerOffer, state?: string | null) => fillOffer(SELL_OFFERS.toAnswerLine, { price: offerMoney(o.amount, o.quantity), name: o.from || SELL_OFFERS.someone, when: fixedOfferWhen(o.ends_at, state) });
  return rows.flatMap((l) => (l.price_offers?.open ?? []).filter((o) => o.status === "open").map((offer) => ({ lot: l.id, title: l.title, line: line(offer, l.state), offer })))
    .sort((a, b) => (a.offer.ends_at < b.offer.ends_at ? -1 : a.offer.ends_at > b.offer.ends_at ? 1 : a.offer.id - b.offer.id));
}
