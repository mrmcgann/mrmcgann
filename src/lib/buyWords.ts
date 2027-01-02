// Buying on the marketplace (migrations 44 to 54), in words both websites share: the bid box and its states, confirming
// a bid, Buy Now, offers once a listing closes below its reserve, questions to the seller, the watchlist, and a
// purchase. The buyer pays the seller directly, with no buyer fees; a listing can be anything with tyres, so it's never
// "vehicle". Pure: no Next or Node imports.
import { LATE_BID_MINUTES, dateLong, money, moneyAuto } from "./format.ts";
import { dayKeyIn, enquiryDay, hasHours, hoursLine, zoneCity, type StoreHours } from "./enquiries.ts";
import { whenOn } from "./when.ts";
import { isLeading, isWinner } from "./livePrices.ts";
import { PRICE_WAYS } from "./priceWays.ts";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What's still needed before a member can bid, by joining's step, and the box that says so. */
export const BID_GATE = {
  title: "Get authenticated to bid.",
  line: "Every member checks their mobile once and gets authenticated by topping up their Tyrebiter balance with $10 or more. It's how we know every bidder is real. The money stays yours to spend on listing fees, or take back.",
  steps: { 2: "Your details", 3: "Verify mobile", 4: "Get authenticated: top up your balance with $10 or more" } as Record<number, string>,
};

// ---------------------------------------------------------------------------------------------------------------------
// An asking price (migration 64; register section 28), the reference site's way: no bidding here. Buyers ring the seller
// (signed-in members only, if the seller shows their number) or email them through Tyrebiter, and sort out the price,
// the payment and the pick-up between them, off the site.
// ---------------------------------------------------------------------------------------------------------------------
/** A business's offer to the members watching its listing (migration 84), on the listing for a member who got it
 *  (my_lot_state()'s watch_offer). */
export const WATCH_OFFER = {
  title: (store: string) => `Your offer from ${store}`,
  price: "Your price",
  off: (amount: string) => `${amount} off the asking price`,
  extra: "With it, at the asking price",
  /** on a listing with its price on application (migration 164): there's no price to say it's at */
  withIt: "With it",
  ends: (day: string, city: string) => `Until the end of ${day} (${city} time).`,
  note: "For the members watching this listing. It ends early if the listing comes down.",
  ask: "Ask about this offer",
  askText: (what: string) => `Hi, I'd like to take up your offer: ${what}. What's the next step?`,
} as const;

/** The member's own offer on a listing (lot_watch_offer(), on /api/lots/{id}/me as watch_offer): a discount's price, or
 *  what's included at the asking price, until the end of its last day on the listing's clock. */
export interface WatchOfferView {
  id: number; store: string; slug: string | null; kind: "discount" | "extra"; price: number | null; was: number | null; asking: number | null;
  extra: string | null; last_day: string; ends_at: string; state: string | null;
}

/** An offer's lines on the listing: the price and how much off the asking price it is now, or what's included; when it
 *  ends; and what "Ask about this offer" fills the email with. */
export function watchOfferLines(o: WatchOfferView): { title: string; price: string | null; off: string | null; extra: string | null; extraLabel: string; ends: string; ask: string } {
  const discount = o.kind === "discount" && o.price != null;
  const off = discount ? Number(o.asking) - Number(o.price) : 0;
  return {
    title: WATCH_OFFER.title(o.store),
    price: discount ? money(o.price) : null,
    off: discount && off > 0 ? WATCH_OFFER.off(money(off)) : null,
    extra: discount ? null : o.extra,
    extraLabel: o.asking == null ? WATCH_OFFER.withIt : WATCH_OFFER.extra,
    ends: WATCH_OFFER.ends(enquiryDay(o.last_day), zoneCity(o.state)),
    ask: WATCH_OFFER.askText(discount ? money(o.price) : `"${o.extra ?? ""}"`),
  };
}

export const ASKING_WORDS = {
  label: "Asking price",
  nearOffer: "or near offer",
  contact: "Contact the seller",
  phone: "Show phone number",
  phoneSignIn: "Log in to see the phone number",
  phoneNote: "Only logged-in members see it.",
  emailOnly: "The seller would like you to email them.",
  email: "Email the seller",
  emailLead: "We send your message, your name and your email address to the seller, who replies to you direct.",
  emailHint: "Ask about it, or a time to see it",
  emailSignIn: "Log in to email the seller",
  send: "Send",
  sent: "Sent. The seller will reply to your email.",
  own: "This is your listing. Buyers ring or email you, and you take it down once it's sold.",
  /** the listing page's button to the box, and the changes section's line (nobody bids on it) */
  contactSeller: "Contact seller",
  changes: "Everyone watching it was told about each change.",
  safeTitle: "Buying safely.",
  closed: "This listing has ended.",
  buying: "There's no bidding on this listing. Agree the price with the seller, see it before you pay, and pay them and pick it up between you: Tyrebiter isn't part of the sale.",
  safety: [
    "See it, and check it's theirs to sell, before you pay anything: run a PPSR check on its VIN.",
    "Never pay a deposit to hold it unseen, or pay anyone but the seller.",
    "Meet somewhere safe, and take someone with you.",
  ],
} as const;

/** "$12,500" or "$12,500 or near offer". */
export const askingLine = (price: number, near: boolean) => `${money(price)}${near ? ` ${ASKING_WORDS.nearOffer}` : ""}`;

/**
 * A store's sale price on an asking-price listing (migration 67; the reference site's was/now prices): the price it was
 * (its asking price for the 28 days before the sale), how much off, rounded down and only from 5% (the reference site's), and when
 * the sale ends. Null while there's no sale on.
 */
export function saleOn(lot: { method?: string | null; asking_price?: number | string | null; was_price?: number | string | null; sale_ends_at?: string | null }, now = Date.now()): { was: number; off: number | null; ends: string } | null {
  const price = Number(lot?.asking_price), was = Number(lot?.was_price);
  const ends = new Date(String(lot?.sale_ends_at ?? "")).getTime();
  if (lot?.method !== "classified" || !(price > 0) || !(was > price) || !Number.isFinite(ends) || ends <= now) return null;
  const off = Math.floor(((was - price) * 100) / was);
  return { was, off: off >= 5 ? off : null, ends: String(lot.sale_ends_at) };
}
/** What a listing on sale shows beside its price: "Was $10,000", "10% off" (from 5%) and "Sale ends Saturday 3 January". One
 *  whose price is plus GST (migration 164) says which of its two prices that was: the full one. */
export function saleLines(lot: Parameters<typeof saleOn>[0] & { price_type?: string | null }, now = Date.now()): { was: string; off: string | null; ends: string } | null {
  const s = saleOn(lot, now);
  return s ? { was: `Was ${money(s.was)}${lot.price_type === "plus_gst" ? " including GST" : ""}`, off: s.off ? `${s.off}% off` : null, ends: `Sale ends ${dateLong(s.ends)}` } : null;
}
/** The card's mark for a listing on sale. */
export const ON_SALE = "On sale";

/** When an asking-price listing went up, as a card says it (the reference site: "Listed more than a month ago"), on Brisbane days. */
export function listedAgo(iso: string | null | undefined, now = Date.now()): string {
  const t = new Date(String(iso || "")).getTime();
  if (!Number.isFinite(t)) return "";
  const day = (ms: number) => Math.floor((ms + 10 * 3_600_000) / 86_400_000);   // Brisbane is UTC+10 all year
  const d = day(now) - day(t);
  if (d <= 0) return "Listed today";
  if (d === 1) return "Listed yesterday";
  if (d <= 30) return `Listed ${d} days ago`;
  return "Listed more than a month ago";
}

/** The seller's number as it's shown: "0477 000 013" (a mobile), else as it was given; and the number to ring. */
export const phoneShown = (raw: string) => {
  const d = String(raw || "").replace(/\D/g, "");
  const local = d.startsWith("61") && d.length === 11 ? `0${d.slice(2)}` : d;
  return local.length === 10 && local.startsWith("04") ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : String(raw || "").trim();
};
export const phoneTel = (raw: string) => {
  const d = String(raw || "").replace(/\D/g, "");
  return d.startsWith("61") ? `+${d}` : d.startsWith("0") ? `+61${d.slice(1)}` : d ? `+${d}` : "";
};

/** A late bid, as every bid box says it. */
export const LATE_BID_LINE = `A bid in the last ${LATE_BID_MINUTES} minutes adds ${LATE_BID_MINUTES} minutes.`;
/** What a maximum does while the reserve isn't met (bid_lands() in the database, migration 152), said before it's placed. */
export const RESERVE_BID = "The reserve isn't met yet, so a max up to the reserve goes in as your bid in full. If yours is higher, your bid goes to the reserve and we bid for you from there.";

/** The bid box's words (bidding itself, a bid or an auto-bid, is BIDDING's: bidding.ts). */
export const BID_WORDS = {
  own: "This is your listing, so you can't bid on it.",
  suspended: "Your account can't bid at the moment. Call us if you think that's a mistake.",
  withdrawAsk: `Withdraw your bid? The price is worked out again without it. A withdrawal in the last ${LATE_BID_MINUTES} minutes adds ${LATE_BID_MINUTES} minutes to the close.`,
  withdrawn: "Your bid has been withdrawn. You won't buy it unless you bid again.",
  extended: `The auction has been extended by ${LATE_BID_MINUTES} minutes.`,
  termsTitle: "We've updated our terms.",
  termsLine: "Before you bid again, please read and accept the current Terms and Privacy policy.",
  termsThanks: "Thanks. You can bid now.",
  noFees: "No buyer fees.",
  history: "Bidder names are hidden for privacy. Times are in your time zone.",
  noBids: "No bids yet. Be the first.",
  // the bid box's labels, the same on the website, the cards and both apps (the reference site's)
  start: "Starting price",
  current: "Current bid",
  soldFor: "Sold for",
  placeBid: "Place bid",
  buyNow: "Buy Now",
} as const;

/** Whether bidding still has a reserve to meet. */
export const reserveOpen = (l: { has_reserve?: boolean | null; reserve_met?: boolean | null }) => !!l.has_reserve && !l.reserve_met;
/** A copy of a listing from before the one on screen (the edge keeps one for a second or two): never shown over it, so
 *  neither the price nor who leads goes backwards. A listing's rev goes up each time something a screen shows of it does (migration 177). */
export const olderCopy = (next: { rev?: number | null }, shown: { rev?: number | null }) => Number(next.rev ?? 0) < Number(shown.rev ?? 0);
/** What's said aloud as bids come in, for who can't see the price move: what it is now, how many bids, and where theirs stands (bidTag()). */
export const bidSaid = (l: { current_bid: number; bid_count: number }, tag: string | null): string =>
  `${BID_WORDS.current} ${money(l.current_bid)}, ${l.bid_count} ${l.bid_count === 1 ? "bid" : "bids"}.${tag ? ` ${tag.replace(" · ", ", ")}.` : ""}`;
/** When a bid was made, on the reader's own clock: to the second today (a close finish is seconds apart), else its day too. */
export const bidWhen = (iso: string | null | undefined, zone: string, now: number = Date.now()): string => whenOn(iso, zone, now, true);
export const bidHelp = (min: number, reserve = false) =>
  `Minimum ${money(min)}. ${reserve ? RESERVE_BID : "We bid for you, one increment at a time, up to your max."} ${LATE_BID_LINE}`;
export const bidUntilClose = (hasReserve: boolean) =>
  `You can withdraw your bid until the auction closes. At the close, the highest bid buys it${hasReserve ? " if it meets the reserve (if not, it goes to the seller to accept or decline)" : ""}.`;
/** After a leading bid: we bid for them up to their maximum, or it's all in (below a reserve, and at the very end of it). */
const theirMax = (bid: number, max: number, reserveMet: boolean) =>
  bid >= max ? `, your full maximum.${reserveMet ? "" : " The reserve isn't met yet."}` : `. We'll bid for you up to ${money(max)}.`;
export const bidLeading = (bid: number, max: number, extended = false, reserveMet = true) =>
  `You're the highest bidder at ${money(bid)}${theirMax(bid, max, reserveMet)}${extended ? ` ${BID_WORDS.extended}` : ""}`;
/** Outbid: by a higher maximum, or by the same one set first. */
export const bidOutbid = (bid: number, max = 0) =>
  (bid === max ? `Another bidder set the same maximum before you, so they're in front at ${money(bid)}. Try a higher maximum.`
    : `Another bidder's maximum is higher. The current bid is now ${money(bid)}. Try a higher maximum.`);
/** The ways a listing takes payment in a sentence: in lower case, but PayID, a name. */
const waysWords = (ways: string[]) => ways.map((w) => (w === "PayID" ? w : w.toLowerCase())).join(", ");
export const payWays = (ways: string[], gstInc: boolean) =>
  `${BID_WORDS.noFees} ${gstInc ? "The price includes GST. " : ""}Pay the seller directly: ${waysWords(ways)}.`;

/** Confirming a bid (nothing is placed until it's confirmed): the rest of its words are BIDDING's (bidding.ts); `lead` is the
 *  first website's and the first app's, which only set maximums. */
export const CONFIRM_BID = {
  lead: (title: string, max: number, reserve = false) => (reserve
    ? `${title}. The reserve isn't met yet. If ${money(max)} is at or below it, your bid goes in at the full ${money(max)}. If it's more, your bid goes to the reserve, and we bid for you from there, only as far as needed to keep you in front.`
    : `${title}. We'll bid for you, one increment at a time, only as far as needed to keep you in front, up to ${money(max)}.`),
  binding: "It's binding unless you withdraw it before the auction closes.",
  payNote: "No buyer fees. Shipping is extra if you choose it. You pay the seller directly, the way the listing says.",
  ack: ["I've read the listing and asked any questions I have. If I win, I'll pay the seller and arrange pick-up or shipping with them, under the ", "terms", "."] as const,
};

/** Buy Now: the auction ends straight away. */
export const BUY_NOW = {
  label: "Buy Now",
  title: (price: number) => `Buy Now for ${money(price)}?`,
  lead: (title: string) => `${title}. The auction ends straight away and it's yours.`,
  pay: "You pay the seller",
  note: (ways: string[]) => `No buyer fees. Shipping is extra if you choose it. Pay the seller directly: ${waysWords(ways)}. Their details are on your purchase page.`,
  ack: ["I've read the listing and accept the ", "terms", "."] as const,
};

// ---------------------------------------------------------------------------------------------------------------------
// Buy Now only, with a quantity (migration 89; register section 43): the reference site's multiple-quantity listings, for parts and
// accessories. No bidding: the buyer chooses how many (as many as are left) and buys them at the Buy Now price. Each
// purchase is a sale of its own, paid to the seller directly; the listing closes once they've all sold.
// ---------------------------------------------------------------------------------------------------------------------
const count = (n: number) => n.toLocaleString("en-AU");
/** "3 × Bosch alternator", or the title alone for one: a purchase (sale_what() in the database). */
export const saleWhat = (title: string, quantity: number) => (quantity > 1 ? `${quantity} × ${title}` : title);
/** The box on a Buy Now only listing, its confirming step, the card and the watchlist (both apps the same). */
export const BUY_ONLY = {
  label: "Buy Now",
  each: "each",
  quantity: "Quantity",
  fewer: "One fewer",
  more: "One more",
  buy: "Buy Now",
  title: (quantity: number, total: number) => (quantity > 1 ? `Buy ${quantity} for ${money(total)}?` : `Buy Now for ${money(total)}?`),
  lead: (title: string, quantity: number) => `${saleWhat(title, quantity)}. ${quantity > 1 ? "They're" : "It's"} yours straight away: there's no bidding.`,
  pay: "You pay the seller",
  confirm: "Confirm purchase",
  buying: "Buying…",
  soldOut: "Sold out.",
  soldOutLine: "They've all sold.",
  closed: "This listing has closed.",
  closedLine: "It's no longer for sale here.",
  seeAll: "See your purchases",
  own: "This is your listing, so you can't buy it.",
  termsThanks: "Thanks. You can buy now.",
  type: "Buy Now only",
  ranTime: "Its listing ran its time",
} as const;
/** "12 available", as the reference site says beside the quantity. */
export const availableLine = (left: number) => `${count(left)} available`;
/** "7 sold" from a listing. */
export const soldCountLine = (sold: number) => `${count(sold)} sold`;
/** What a member has bought from the listing so far (their purchases from it). */
export const boughtLine = (quantity: number) => (quantity === 1 ? "You've bought 1 from this listing." : `You've bought ${count(quantity)} from this listing.`);
/** How many can still be bought: what's left of it. */
export const leftOf = (l: { quantity?: number | null; quantity_sold?: number | null }) => Math.max((Number(l.quantity) || 1) - (Number(l.quantity_sold) || 0), 0);

/** After the close: what the bid box says. */
export const soldLine = (mine: boolean, price: number | null | undefined) => (mine ? "You bought it." : price ? `Sold for ${money(price)}.` : `${SOLD_BY_OFFER.title}. ${SOLD_BY_OFFER.line}`);
/** A listing sold by an offer (migration 150): what it sold for stays between the seller and the buyer, so it has no price. */
export const SOLD_BY_OFFER = {
  title: "Sold",
  /** over "Sold", where a card has its price */
  card: "Offer accepted",
  line: "The seller accepted an offer. What it sold for is between them and the buyer.",
  short: "Sold: the seller accepted an offer",
  mine: "You bought it with an offer",
} as const;
export const SEE_PURCHASE = "See your purchase";
export const referredLine = (leading: boolean, bid: number, decisionBy: string | null | undefined) =>
  leading
    ? `Bidding ended below the reserve. Your bid of ${money(bid)} has gone to the seller, who has until ${dateLong(decisionBy)} to accept or decline. Your bid stays binding until then.`
    : "Bidding ended below the reserve and the highest bid is with the seller. If they decline, offers will open here.";
export const CLOSED_WORDS = {
  referredMine: "Your bid is with the seller.",
  referred: "Referred to the seller.",
  passed: "Passed in.",
  passedBids: "Bidding didn't reach the seller's reserve, so it wasn't sold and nobody owes anything.",
  passedNone: "It wasn't sold.",
  relisted: "The seller has listed it again.",
  seeNew: "See the new listing",
  working: ["Bidding has closed.", "Working out the result…"] as const,
  withdrawn: ["This listing has been withdrawn.", "Nothing was sold. Save a search to hear about similar listings."] as const,
  ended: ["This auction has ended.", "Save a search to hear about similar listings."] as const,
};

/** Offers, once a listing closes below its reserve and the seller declines the highest bid. */
export const OFFER = {
  title: "Reserve not met. Make an offer.",
  line: (decisionBy: string | null | undefined) => `The auction closed below the seller's reserve. Offer an amount before ${dateLong(decisionBy)}. Offers are binding if accepted, and you can raise yours while the offer period is open.`,
  last: (amount: number, status: string) => `Your last offer: ${money(amount)} (${status === "pending" ? "with the seller" : status})`,
  ask: (amount: number) => `Offer ${money(amount)}? No buyer fees. If the seller accepts, it's binding and you pay the seller directly, as for a win.`,
  sent: "Offer sent to the seller. If they accept, you pay the seller directly, as for a win.",
  send: "Make offer",
};

/** Questions to the seller (migration 51). */
export const QUESTION = {
  label: "Ask a question",
  hint: "The seller's answer shows here for everyone. Questions and answers can't include phone numbers, emails or websites.",
  placeholder: "e.g. Has the timing belt been done? Is there a spare key?",
  sent: "Sent to the seller. We'll tell you when they answer: the answer shows here for everyone.",
  closed: "Questions are closed for this listing.",
  waiting: "Waiting for the seller",
  mine: "Your questions",
  none: "No questions have been asked!",
  noneAsking: "No questions have been asked!",
  authenticate: "Get authenticated to ask questions.",
};

/** The watchlist: each listing's state for this member, and its result once it's closed. */
export type WatchState = "winning" | "outbid" | "watch" | "won" | "lost" | "sold" | "referred" | "offers" | "passed" | "ended";
export type WatchLot = {
  status: string; ends_at: string | null; my_max: number | null; current_bid: number; sold_price: number | null;
  /** who's in front and who won, by the made-up names the bid history has for them there, and the member's own (`mask`: src/lib/livePrices.ts) */
  leader?: string | null; winner?: string | null; mask?: string | null;
  /** their purchase of it, when it's theirs */
  invoice_id?: string | null;
  /** an asking price (migration 64): nobody bids, so it's listed, then it ends or its seller takes it down */
  method?: string | null;
};
export function watchState(i: WatchLot, now: number): { k: WatchState; t: string; tone: string } {
  if (i.method === "buynow") {
    const listed = i.status === "live" && (!i.ends_at || new Date(i.ends_at).getTime() > now);
    return listed ? { k: "watch", t: BUY_ONLY.label, tone: "#FFFFFF" }
      : { k: i.status === "sold" ? "sold" : "passed", t: i.status === "sold" ? "Sold" : i.status === "cancelled" ? "Taken down" : "Ended", tone: "var(--panel2)" };
  }
  if (i.method === "classified") {
    const listed = i.status === "live" && (!i.ends_at || new Date(i.ends_at).getTime() > now);
    // an asking price sells here only by an offer (migration 150)
    if (i.status === "sold") return isWinner(i) ? { k: "won", t: "You bought it", tone: "var(--mint)" } : { k: "sold", t: "Sold", tone: "var(--panel2)" };
    return listed ? { k: "watch", t: ASKING_WORDS.label, tone: "#FFFFFF" } : { k: "passed", t: i.status === "cancelled" ? "Taken down" : "Ended", tone: "var(--panel2)" };
  }
  const bid = i.my_max != null;
  if (i.status === "sold") return isWinner(i) ? { k: "won", t: i.sold_price ? "You won" : "You bought it", tone: "var(--mint)" } : { k: bid ? "lost" : "sold", t: bid ? "Didn't win" : "Sold", tone: "var(--panel2)" };
  if (i.status === "referred") return isLeading(i) ? { k: "referred", t: "Your bid is with the seller", tone: "var(--sun)" } : { k: bid ? "lost" : "referred", t: "Referred to the seller", tone: "var(--panel2)" };
  if (i.status === "offers") return { k: "offers", t: "Offers open", tone: "var(--sun)" };
  if (i.status === "passed" || i.status === "cancelled") return { k: bid ? "lost" : "passed", t: i.status === "cancelled" ? "Withdrawn" : "Passed in", tone: "var(--panel2)" };
  const live = i.status === "live" && (!i.ends_at || new Date(i.ends_at).getTime() > now);
  if (!live) return { k: "ended", t: "Closing", tone: "var(--panel2)" };
  if (!bid) return { k: "watch", t: "Not bid yet", tone: "#FFFFFF" };
  return isLeading(i) ? { k: "winning", t: "You're winning", tone: "var(--mint)" } : { k: "outbid", t: "Outbid", tone: "var(--berry)" };
}
export const watchResult = (i: WatchLot, k: WatchState) =>
  i.method === "buynow" ? (i.status === "cancelled" ? "Its seller took it down" : i.status === "live" ? BUY_ONLY.type : i.status === "sold" ? "It sold" : BUY_ONLY.ranTime)
    : i.status === "sold" && !i.sold_price ? (k === "won" ? SOLD_BY_OFFER.mine : SOLD_BY_OFFER.short)
    : i.method === "classified" ? (i.status === "cancelled" ? "Its seller took it down" : i.status === "live" ? "Listed with an asking price" : "Its listing ran its time")
    : k === "won" ? `You won it for ${money(i.sold_price || 0)}`
    : i.status === "sold" ? `Sold for ${money(i.sold_price || 0)}`
    : i.status === "referred" ? `Highest bid ${money(i.current_bid)}, with the seller`
    : i.status === "offers" ? `Highest bid ${money(i.current_bid)}. Offers are open`
    : i.status === "passed" ? `Passed in at ${money(i.current_bid)}`
    : i.status === "cancelled" ? "Withdrawn: nothing was sold"
    : `Closed at ${money(i.current_bid)}. Working out the result`;
/** The reserve, as the watchlist's chip says it. */
export const reserveTag = (i: { has_reserve: boolean; reserve_met: boolean }) =>
  !i.has_reserve ? { t: "No reserve", tone: "var(--lilac)" } : i.reserve_met ? { t: "Reserve met", tone: "var(--mint)" } : { t: "Reserve not met", tone: "var(--sun)" };
/** Bidding from the watchlist without leaving it. */
export const quickBidHint = (floor: number, amount: number, reserve = false) =>
  `Minimum ${money(floor)}. ${reserve ? RESERVE_BID : "We bid for you, one increment at a time, only as far as needed."} If you win at ${money(amount)} you pay the seller ${money(amount)}: no buyer fees.`;
export const quickBidResult = (title: string, leading: boolean, bid: number, max: number, extended = false, reserveMet = true) =>
  leading
    ? `You're winning ${title} at ${money(bid)}${theirMax(bid, max, reserveMet)}${extended ? ` ${BID_WORDS.extended}` : ""}`
    : `${bid === max ? "Another bidder set the same maximum before you, so they're in front." : "Another bidder's maximum is higher."} The bid on ${title} is now ${money(bid)}.`;
export const WATCH_TOAST = {
  removed: (title: string) => `Removed ${title} from your watchlist.`,
  back: "Back on your watchlist.",
  failed: "Couldn't remove it. Try again.",
};
export const WATCH_TABS: [string, string][] = [["all", "All"], ["soon", "Ending today"], ["winning", "Winning"], ["outbid", "Outbid"], ["won", "Won"], ["lost", "Didn't win"]];
export const WATCH_SORTS: [string, string][] = [["ending", "Ending soonest"], ["added", "Recently added"], ["low", "Lowest price"], ["high", "Highest price"]];
export function watchSummary(c: { total: number; live: number; soon: number; winning: number; outbid: number }, noun = "listing"): string {
  const s = [
    c.total ? `${plural(c.total, noun)}, ${c.live} still live` : "",
    c.soon ? `${c.soon} ending today` : "",
    c.winning ? `you're winning ${c.winning}` : "",
    c.outbid ? `outbid on ${c.outbid}` : "",
  ].filter(Boolean).join(", ");
  return s ? `${s[0].toUpperCase()}${s.slice(1)}.` : "Nothing yet.";
}
export const outbidOn = (n: number, noun = "listing") => `You've been outbid on ${plural(n, noun)}.`;
export const WATCH_EMPTY = ["Your watchlist is empty.", "Tap the heart on any listing to follow it here. Its price and time left update as bids come in."] as const;
export const SEARCHES_EMPTY = "No saved searches yet. Search or filter the listings, then tap Save this search.";
export const SELLERS_EMPTY = "No favourite sellers yet. On a listing, go to About the seller and tap Add to Favourite Sellers.";
export const NOTE_HINT = { idle: "Only you can see this.", saving: "Saving…", saved: "Saved. Only you can see this.", error: "Couldn't save the note." } as const;
export const NOTE_ADD = "Add a private note";
export const NOTE_PLACEHOLDER = "Only you can see this, e.g. ask about the tow bar";

/** A purchase: the buyer pays the seller directly (it's a record, not our tax invoice). */
export const PURCHASE = {
  back: "Your purchases",
  record: (ref: string) => `Purchase ${ref}`,
  bought: (who: string, price: number) => `You bought it from ${who} for ${money(price)}. No buyer fees: that's the whole price, paid to the seller.`,
  /** from a Buy Now only listing (migration 89): how many, and the price each */
  boughtSome: (who: string, quantity: number, each: number, price: number) =>
    `You bought ${quantity} from ${who} for ${money(price)} (${money(each)} each). No buyer fees: that's the whole price, paid to the seller.`,
  gst: (inc: boolean) => (inc ? "The seller is GST-registered: the price includes GST, and they give you their tax invoice." : "A private sale: no GST on the price."),
  /** the total to pay (migration 90: with any shipping, so dollars and cents when there are cents) */
  pay: (who: string, price: number, by: string | null | undefined) => `Pay ${who} ${moneyAuto(price)}${by ? ` by ${dateLong(by)}` : ""}.`,
  /** the account's changed since they bought it, or we've put back one a thief changed (migration 181: sale_contacts()'s changed_day and
   *  put_back) */
  changed: "The seller gave us this account on {day}, after you bought it. Before you pay, read it back to them over the phone, on a number you've already spoken to them on. If you can't, contact us first.",
  putBack: "Somebody who'd got into the seller's account changed where you pay, and we've put it back. If you've paid a different account, ring your bank now, then contact us.",
  /** the account's there, and it doesn't open (Security/Vault.cs): nobody's shown a guess */
  gone: "We can't show the seller's account just now, and our team's looking into it. Wait until it's here to pay, and don't pay an account anybody sends you.",
  saidPaid: "You told the seller you've paid. They confirm once it's in their account.",
  iPaid: "I've paid the seller",
  noAccount: "The seller's account details aren't ready yet. We'll let you know when they are. Don't pay anyone in the meantime.",
  seller: "The seller",
  paid: "Paid. It's yours.",
  pickup: (address: string, notes: string | null | undefined) =>
    `Pick it up from ${address}${notes ? ` (${notes})` : ""}. Agree a time with the seller, bring your licence, and check it's what you bought before you take it away.`,
  rego: "If it's registered, transfer the registration into your name within your state's time limit. If it's sold unregistered, register it (or use a permit) before it's driven on a road.",
  cancelled: (buyerDefault: boolean) => `This sale has been cancelled${buyerDefault ? " because it wasn't paid for" : ""}. If you think that's wrong, contact us.`,
};

/** What to say above the account a buyer pays into, when it isn't the one they were first shown: null, for nearly all of them. */
export function accountNote(pay: { changed_day?: string | null; put_back?: boolean | null; gone?: boolean | null } | null | undefined): string | null {
  if (!pay) return null;
  if (pay.gone) return PURCHASE.gone;
  if (pay.put_back) return PURCHASE.putBack;
  return pay.changed_day ? PURCHASE.changed.replace("{day}", enquiryDay(pay.changed_day)) : null;
}

/** The listing page's own lines about getting it home and paying for it (both websites and every app). */
export const LOT_WORDS = {
  unregistered: "It's unregistered, so it can't be driven on the road until it's registered: bring a trailer or a carrier, or get a permit.",
  noFees: "No buyer fees. If you win, you pay the seller directly, and their details are on your purchase page.",
  noFeesBuy: "No buyer fees. You pay the seller directly, and their details are on your purchase page.",
  noFeesAsking: "No buyer fees. You pay the seller directly, the way you agree with them.",
  gstInc: "The seller is registered for GST: the price includes it, and they give you a tax invoice.",
  // the page's headings and links, the reference site's (the audit's wording table, 19 December 2026)
  // (the box with the price and what to do about it, for a screen reader: whoever can see it knows what it is)
  price: "Price and bidding",
  priceAsking: "Price, and contacting the seller",
  priceBuy: "Price and Buy Now",
  located: "Seller located in",
  view: "view",
  views: "views",
  other: "other",
  others: "others",
  watchlisted: "watchlisted",
  details: "Details",
  description: "Description",
  shipping: "Shipping & pick-up options",
  payment: "Payment options",
  accepts: "Seller accepts",
  seller: "About the seller",
  sellerOther: "View seller's other listings ›",
  questions: "Questions & Answers",
  watch: "Add to Watchlist",
  watching: "Watching",
  favourite: "Add to Favourite Sellers",
  favouriteOn: "In your Favourite Sellers",
  safe: "Read our safe buying advice ›",
  similar: "Other listings you might like",
  // a business's listing (migration 85): the reference site's "about the dealer" section on a dealer's branded listing page, and
  // more of a store's listings under each of its listings
  dealer: "About the dealer",
  dealerOther: "View dealer's other listings ›",
  website: "Visit the dealer's website ›",
  openToday: "Open today",
  closedToday: "Closed today",
  moreFrom: "More from",
  seeAll: "See all",
  listing: "listing",
  listings: "listings",
  /** above a dealer's own banners on its listing, in the site's ad spot: "From Westside Trucks" */
  from: "From",
};
/** No buyer fees, by how it's sold: an auction is won, a Buy Now only listing is bought, an asking price is agreed. */
export const noFeesLine = (method: string | null | undefined): string =>
  method === "classified" ? LOT_WORDS.noFeesAsking : method === "buynow" ? LOT_WORDS.noFeesBuy : LOT_WORDS.noFees;

/** From a seller registered for GST, how the price on the listing includes it: a dealer's plus GST gives the full one too, and one
 *  on application has none (migration 164). */
export const gstLine = (l: { gst_status?: string | null; price_type?: string | null }): string =>
  l.gst_status !== "inc" ? "" : l.price_type === "plus_gst" ? PRICE_WAYS.gstPlus : l.price_type === "poa" ? PRICE_WAYS.gstPoa : LOT_WORDS.gstInc;

/** "18 others watchlisted" (the reference site's): everyone watching it but the member looking, none when nobody else is. */
export const watchedLine = (watchers: number | null | undefined, mine: boolean) => {
  const n = Math.max(0, (Number(watchers) || 0) - (mine ? 1 : 0));
  return n ? `${n} ${n === 1 ? LOT_WORDS.other : LOT_WORDS.others} ${LOT_WORDS.watchlisted}` : "";
};

/** "More from Westside Trucks": a store's other live listings, under each of its listings (migration 85). */
export const moreFromLine = (store: string) => `${LOT_WORDS.moreFrom} ${store}`;

/** "See all 8 listings ›": every listing a store has live. */
export const seeAllLine = (n: number | null | undefined) => {
  const k = Math.max(0, Math.floor(Number(n) || 0));
  return `${LOT_WORDS.seeAll} ${k} ${k === 1 ? LOT_WORDS.listing : LOT_WORDS.listings} ›`;
};

/** A business's hours today, on its own clock: "Open today 8:30 am to 5:30 pm (Brisbane time)", "Closed today", or nothing
 *  when it hasn't set its hours (a dealer's branded listing, migration 85). */
export function todayLine(hours: StoreHours, state: string | null | undefined, now: Date = new Date()): string {
  if (!hasHours(hours)) return "";
  const day = dayKeyIn(state, now);
  const h = hours?.[day];
  return Array.isArray(h) && h.length === 2 ? `${LOT_WORDS.openToday} ${hoursLine(hours, day)} (${zoneCity(state)} time)` : LOT_WORDS.closedToday;
}

/** "Seller located in Dandenong, VIC · 40 views", the reference site's line above a listing. */
export const locatedLine = (where: string, views: number | null | undefined) =>
  [where ? `${LOT_WORDS.located} ${where}` : "", `${Number(views) || 0} ${Number(views) === 1 ? LOT_WORDS.view : LOT_WORDS.views}`].filter(Boolean).join(" · ");

/** Reporting a concern about a listing to our team (/api/reports). */
export const REPORT = {
  link: "Report this listing ›",
  title: "Report a concern.",
  line: "We review every report. Sellers, and people they know, aren't allowed to bid on their own listings.",
  kinds: ["Suspicious bidding", "Listing is inaccurate", "Seller contacted me off the site", "Something else"],
  sent: "Thanks. Our team will review your report.",
};
