// Tyrebiter, the marketplace (migration 44; docs/legal-basis.md section 25). Owners sell their own vehicles; buyers pay
// the seller directly and pay us nothing; sellers pay a listing fee. Pure: shared by the website and the phone app.
// The sentences marked "word for word" are also sent by the database (migration 44): tests/unit/marketplace.test.mjs
// holds the two together.
import { money, dateLong } from "./format.ts";

export type SellingSettings = { model?: string; listing_fee?: number | string; private_limit?: number | string } | null | undefined;

// Trade Me Motors' categories, A to Z (word for word with selling_categories() in the marketplace, migration 50)
export const MARKET_CATEGORIES = ["aircraft", "boats", "buses", "car-parts", "car-stereos", "caravans", "cars", "horse-floats", "motorbikes", "specialist-cars", "trailers", "trucks", "wrecked-cars"];
export const MARKET_STATES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];
/** The categories in Trade Me Motors' own order, as its "All categories" lists them (Cars, Motorbikes, Boats & marine,
 *  Car parts & accessories, then the rest A to Z): every list of them on the website and in both apps. */
export const DISCOVER_ORDER = ["cars", "motorbikes", "boats", "car-parts", "aircraft", "buses", "car-stereos", "caravans", "horse-floats", "specialist-cars", "trailers", "trucks", "wrecked-cars"];
/** Trade Me Motors' six home tiles, in its order, then "All categories" (the home page and the apps' Discover). */
export const HOME_TILES = ["cars", "motorbikes", "caravans", "boats", "trucks", "car-parts"];
export const ALL_CATEGORIES = "All categories";
/** The tiles' and tabs' names, Trade Me's ("Boats", "Car parts"; "Caravans & motorhomes" in full). */
export const HOME_TILE_NAMES: Record<string, string> = { cars: "Cars", motorbikes: "Motorbikes", caravans: "Caravans & motorhomes", boats: "Boats", trucks: "Trucks", "car-parts": "Car parts" };
/** The home page's structured search, Trade Me's "Find your next car": a tab for each home tile and All categories,
 *  then the category's make and model, kind, where, year and price, and keywords. */
export const FINDER_WORDS = {
  heading: (one: string | null | undefined) => (one ? `Find your next ${one}` : "Find anything with tyres"),
  keywords: "Keywords",
  keywordsHint: "e.g. bull bar, one owner",
  tabs: "What you're after",
};
/** platform_fees() in the database: nothing added to any price, and the buyer pays the seller. */
export const MARKET_FEES = { premium_rate: 0, premium_rate_high: 0, premium_tier: 0, premium_min: 0, admin_fee: 0, admin_gst: false, transport: 0,
  pay_mode: "direct", seller_fee_rate: 0, seller_fee_min: 0, withdrawal_fee: 0 } as const;

type SettingsMap = Record<string, Record<string, unknown> | undefined>;
/** The public settings as the marketplace means them, the way platform_mode() changes the database's answers (the
 *  agent model's own values stay in the settings, for switching back). */
export function marketplaceSettings<T extends SettingsMap>(s: T): T {
  if (!isMarketplace(s?.selling as SellingSettings)) return s;
  return {
    ...s,
    fees: { ...(s.fees || {}), ...MARKET_FEES },
    // each listing is its own timed auction, closing when its seller chose (migration 47): no weekly or live auctions
    auction: { ...(s.auction || {}), live_only: false, format: "own" },
    selling: { ...(s.selling || {}), categories: MARKET_CATEGORIES, states: MARKET_STATES, unregistered_only: false, after_auction_states: [] },
  };
}

/** A listing sold on the marketplace: its locked fees say the buyer pays the seller directly (platform_fees()). */
export const isMarketLot = (lot: { fees?: unknown } | null | undefined) => (lot?.fees as { pay_mode?: string } | null | undefined)?.pay_mode === "direct";

/** The marketplace is on (settings selling.model 'platform'); 'agent' is the Tyrebiter model it replaced. */
export const isMarketplace = (selling: SellingSettings) => selling?.model === "platform";
export const listingFee = (selling: SellingSettings) => Number(selling?.listing_fee ?? 49) || 0;
export const privateLimit = (selling: SellingSettings) => Number(selling?.private_limit ?? 3) || 3;

/** Beside every price: the price is what the buyer pays. */
export const NO_BUYER_FEES = "No buyer fees: the price is what you pay.";
export const NO_BUYER_FEES_SHORT = "No buyer fees";

/** The listing fee, as the sell page and the seller's dashboard say it. */
export const listingFeeLine = (fee: number) =>
  `From ${money(fee)} to list, including GST, depending on the package and the price. It covers the auction (2 to 30 days, closing when you choose), with Buy Now and offers if you like, and listing it again free within 90 days if it doesn't sell. Nothing comes off the price when it sells.`;

/** Beside the bid box on a marketplace listing (web and app): buying safely, the Trade Me way. */
export const MARKET_SAFE_LINE =
  "Ask the seller anything before you bid, on the listing. See it before you pay if you can, and pay only into the account on your purchase page: if the details come by email or text, or change, don't pay. Tyrebiter never asks you to pay us for someone's item.";

/** Below the reserve, beside the reserve sign (web and app). */
export const MARKET_RESERVE_NOTE =
  "If bidding doesn't reach the reserve, the highest bid goes to the seller to accept or decline, and it stays binding until they decide.";

/** Word for word with passed_in_top_text() in the marketplace, after "Bidding reached $X. ". */
export const MARKET_PASSED_IN_TOP =
  "That's below the seller's reserve, so it's passed in: it isn't sold, and you don't owe anything. If the seller lists it again, we'll let you know.";
export const marketPassedInTop = (highest?: number | null) =>
  (highest ? `Bidding reached ${money(highest)}. ${MARKET_PASSED_IN_TOP}` : MARKET_PASSED_IN_TOP);

/** A category's landing page ("Cars for sale in New South Wales"), the marketplace's words: what's on it now, and how
 *  buying here works (no auction estimates, checks or consultants: the owner sells). */
export const marketForSaleLede = (count: number, one: string, many: string, where: string) =>
  count
    ? `${count}${count > 48 ? "+" : ""} ${count === 1 ? one : many} for sale on Tyrebiter in ${where} right now.`
    : `No ${many} for sale on Tyrebiter in ${where} right now. Save a search and we'll tell you when one is listed.`;
export const MARKET_FOR_SALE_NOTE =
  "Every listing is sold by its owner, who sets the price and answers questions on the listing. Bid on an auction (or Buy Now where the seller offers it), or call or email the seller about an asking price, and pay the seller directly: there are no buyer fees.";
export const MARKET_SOLD_NOTE = "What each sold for. Past prices don't predict what anything will sell for.";
export const marketForSaleDescription = (label: string, where: string) =>
  `${label} for sale in ${where} on Tyrebiter: auctions, Buy Now and asking prices from owners and stores. No buyer fees.`;
/** A category's page (/for-sale/[cat], and by state): "Utes & 4x4 for sale in Queensland". */
export const forSaleTitle = (label: string, stateName?: string | null) => `${label} for sale in ${stateName || "Australia"}`;
/** The words around a category page's listings. */
export const MARKET_FOR_SALE = {
  eyebrow: (place: string) => `For sale · ${place}`,
  searchAll: (many: string) => `Search all ${many} with filters`,
  searchSave: "Search and save alerts",
  sold: (where?: string | null) => `Recently sold${where ? ` in ${where}` : ""}.`,
  byState: "By state.",
};

/** Word for word with relist_seller_text() in the marketplace. */
export const MARKET_RELIST_LINE = "You can list it again from your seller dashboard, free within 90 days of when it first went live, and change the reserve if you like.";

/** Word for word with viewing_ack_text() in the marketplace: no introduction fee (the owner sells). */
export const MARKET_VIEWING_ACK =
  "I'm asking Tyrebiter to arrange a time for me to look at this vehicle where it's kept. The address is for this viewing only and I won't share it. "
  + "Tyrebiter gives the owner my name so they know who's coming. Tyrebiter won't be there: I follow the owner's site rules and take care around the vehicle. "
  + "Looking it over and hearing it run only, no road test. Any deal I make with the owner is between us, and anything they tell me that isn't in the listing isn't part of it unless they add it.";

/** Word for word with inspection_ack_text(fee) in the marketplace. */
export const marketInspectionAck = (fee: number) =>
  `I'm asking Tyrebiter's mobile mechanic to inspect this vehicle where it's kept, for $${Math.round(fee).toLocaleString("en-AU")} including GST. `
  + "Tyrebiter agrees a time with the owner, then I pay by bank transfer before the mechanic goes: if it isn't paid in time, the booking lapses. "
  + "It's a look over and a run of the engine, with no road test and nothing taken apart, so it can't find every fault. The report is the mechanic's "
  + "opinion on the day, and it comes to me. The owner pays Tyrebiter to list the vehicle: the owner is told what the mechanic finds, and any fault is "
  + "added to the listing for every bidder. I can cancel for a full refund until 24 hours before the booked time.";

/** Word for word with the seller's "Sold" notice in the marketplace (queue_status_notices), after "Congratulations. ". */
export const sellerSoldLine = (price: number) =>
  `The buyer pays you the ${money(price)} directly, into the account in your seller dashboard, where you'll also find their name and number to arrange the pickup. `
  + "Confirm there when the money is in your account, and hand the vehicle over only once it is: never on a screenshot, an email or a call saying it's been paid.";

/** Word for word with the seller's notice for each purchase from a Buy Now only listing (buy_now(), migration 89), after
 *  "Congratulations. ": what's left, or that the last one closed it. */
export const soldFromListingLine = (total: number, left: number) =>
  `The buyer pays you the ${money(total)} directly, into the account in your seller dashboard, where you'll also find their name and number to arrange the pick-up or delivery. `
  + "Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call saying it's been paid. "
  + (left <= 0 ? "That was the last one, so the listing has closed." : left === 1 ? "It's still listed, with 1 left." : `It's still listed, with ${left} left.`);

/** What a buyer is told of a purchase from a Buy Now only listing (the notice): "the Bosch alternator", or "2 × …". */
export const buyerBoughtDirectLine = (title: string, quantity: number, price: number, dueAt?: string | null) =>
  `You've bought ${quantity > 1 ? `${quantity} × ${title}` : `the ${title}`}. Pay the seller ${money(price)} directly by bank transfer${dueAt ? ` by ${dateLong(dueAt)}` : " within 3 business days"}. `
  + "Their name, number and account are on your purchase page, and only there: Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else. "
  + "Check the account name matches the seller's name before you pay. Once the seller confirms the money has arrived, you get the pick-up address, or they send it if you're having it shipped.";

/** What the winner is told (the notice, the purchase page). */
export const buyerWonDirectLine = (title: string, price: number, dueAt?: string | null) =>
  `You've won the ${title}. Pay the seller ${money(price)} directly by bank transfer${dueAt ? ` by ${dateLong(dueAt)}` : " within 3 business days"}. `
  + "Their name, number and account are on your purchase page, and only there: Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else. "
  + "Check the account name matches the seller's name before you pay. Once the seller confirms the money has arrived, you get the pickup address.";

/** Beside the seller's account details on the purchase page (web and app). */
export const PAY_SELLER_WARNING =
  "Pay only into the account shown here, in the seller's name. If anyone asks you to pay somewhere else, or sends new bank details by email, text or phone, "
  + "don't pay: it's a scam. Tell us straight away.";

/** The steps on the purchase page. */
export const PAY_SELLER_STEPS = [
  "Pay the seller the full price by bank transfer (or PayID) into the account shown here, quoting the reference.",
  "Tap \"I've paid the seller\" so they know to check their account.",
  "The seller confirms the money has arrived. You then get the pickup address.",
  "Arrange a time with the seller and collect it (or they send it, if they offered shipping). Check it's what you bought before you take it away.",
];

/** The seller's steps on their dashboard once it's sold. */
export const SELLER_PAID_STEPS = [
  "The buyer pays you directly into the account in your dashboard.",
  "Check your bank: confirm here only once the money is in your account (not on a screenshot, an email or a call).",
  "Arrange the pickup with the buyer, and hand over the keys and papers.",
  "Lodge your notice of disposal with your state's transport department within the time it allows.",
];

/** What a seller agrees to when they confirm a listing (seller_agreements.acknowledgements; web and app). "owner" is
 *  what keeps every sale an owner's own (Motor Dealers and Chattel Auctioneers Act 2014 (Qld) s 13(2): register s 25). */
export const MARKET_SELLER_ACKS: [key: string, text: string][] = [
  ["owner", "It's mine to sell (or my business's, or every co-owner has agreed), I'm selling it for myself, not someone else's, and if it's a vehicle I didn't buy it to resell."],
  ["handover", "I'll hand it over or send it only once the buyer's payment is in my account (or paid in cash at pick-up), and for a registered vehicle I'll then lodge the notice of disposal."],
  ["viewings", "I'll answer buyers' questions through Tyrebiter, honestly, and agree any viewing myself: I won't use questions to arrange a sale of an auction off Tyrebiter."],
  ["true", "What I say about it is true, including the faults I know about. If anything changes before it sells, I'll correct the listing straight away (once an auction has a bid, I'll tell Tyrebiter, and Tyrebiter corrects it)."],
];

/** Why a sale fell through, as the seller reports it (sale_problems.reason). */
export const FAILED_SALE_REASONS: [key: "no_pay" | "pulled_out" | "no_contact" | "other", label: string][] = [
  ["no_pay", "The buyer hasn't paid"],
  ["pulled_out", "The buyer pulled out"],
  ["no_contact", "I can't reach the buyer"],
  ["other", "Something else"],
];

/** A private seller's limit, as the sell page and the refusal say it. */
export const privateLimitLine = (limit: number) =>
  `Private sellers can list ${limit} vehicles in any 12 months: every state treats more as dealing, which needs a dealer's licence. A business selling vehicles from its own business isn't capped.`;

/** The friendly words for the marketplace's database errors (used by friendly()). */
export function marketplaceError(code: string): string | null {
  if (code.startsWith("not_due")) return code.split(":").slice(1).join(":").replace(/^the/, "The") + ". Report it after that.";
  switch (code) {
    case "already_paid": return "This listing is already paid for.";
    case "not_seller": return "Only the vehicle's seller can pay for its listing.";
    case "already_listed": return "This listing has already gone live.";
    case "not_awaiting_payment": return "This sale isn't waiting for payment.";
    case "already_reported": return "You've already reported this sale. We'll be in touch.";
    case "bad_reason": return "Choose why the sale fell through.";
    case "not_relistable": return "Only a vehicle that didn't sell can be listed again.";
    case "not_direct": return "This sale isn't paid to the seller directly.";
    default: return null;
  }
}

/** The first thing a keyboard reaches on every page, as on Trade Me's: straight past the header to the page itself
 *  (here beside the header's own lists, so the page shell loads nothing more for it). */
export const SKIP_TO_CONTENT = "Skip to main content";

/** The header's words, Trade Me's: a search box on every page, then Categories, Watchlist, Favourites, Start a listing,
 *  Sign up and Log in (signed in: Notifications and My Tyrebiter, and Log out in its menu). The apps' signing in and out
 *  use the same words (shared.json "header"). */
export const HEADER_WORDS = {
  search: "Search all of Tyrebiter",
  searchShort: "Search",
  categories: "Categories",
  watchlist: "Watchlist",
  favourites: "Favourites",
  list: "Start a listing",
  signUp: "Sign up",
  logIn: "Log in",
  loggingIn: "Logging in…",
  logOut: "Log out",
  loggingOut: "Logging out…",
  loggedInAs: "Logged in as",
  notifications: "Notifications",
  mine: "My Tyrebiter",
  menu: "Menu",
  backToLogIn: "Back to log in",
} as const;
