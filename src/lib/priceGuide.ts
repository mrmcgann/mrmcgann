// A price guide in Start a listing (register section 92; docs/ecosystem-plan.md, stage 6), the way the reference site's Price
// Suggester (it looks at similar auctions and suggests the start price that worked) and its Motors price guide (the
// range similar listings are at, "not designed to give a direct recommendation") work: what similar listings sold for
// on Tyrebiter in the last 12 months, how many similar auctions sold and what those that sold started at, and what
// similar listings are for sale for now, each only once there are 5 to go on, with a button to use the middle price.
// The database works it out (price_guide(), migration 143) from sales anyone could see on the site, never who sold or
// bought, and the API adds the searches to look at them (POST /api/listings/price-guide). Value my car (carValue.ts) asks
// the same guide, so the two agree; since migration 161 a vehicle's figures are adjusted to its year and kilometres first,
// once there are enough sales to say how, and never count one recorded as written off. These are its words and how
// the website and both apps say it (priceGuideView(), held to the apps by app.json's cases). Pure.
import { moneyAuto } from "./format.ts";
import type { SaleKind } from "./listItem.ts";

/**
 * A figure needs 5 listings (least); sales of the last 365 days (days); a vehicle is first set against the same make and
 * model within 2 years and 40% of its kilometres, then within 4 years, then any year; a part against the same kind (and
 * the make it suits) sharing words in their titles, the first 3 of which make the search to look at them; a member asks
 * 120 times an hour. The database's price_guide_limits(), word for word.
 */
export const PRICE_GUIDE_LIMITS = { least: 5, days: 365, yearsNear: 2, yearsWide: 4, kmShare: 0.4, words: 3, hour: 120 } as const;

/** Words that say nothing about what a part is (the database's price_guide_stop()). */
export const PRICE_GUIDE_STOP = ["and", "for", "the", "with", "set", "pair", "new", "used", "genuine", "suit", "suits", "fits", "fit", "from", "only", "each",
  "one", "two", "three", "four", "very", "good", "great", "condition", "brand", "sale"] as const;

/** How similar listings were found: a vehicle near its year and kilometres, within more years, or any year; a part by
 *  its kind, the make it suits and its title words, or its kind and title words. */
export type GuideHow = "near" | "model" | "any" | "words_make" | "words";

/** What the API answers (price_guide(), with the searches to look at them). */
export interface PriceGuide {
  /** why there's none: not a category sold here, or the details it needs aren't in yet */
  why?: "category" | "details" | null;
  parts?: boolean;
  how?: GuideHow | null;
  /** whether each price was adjusted first (migration 161): to this one's year, or its year and kilometres */
  moved?: "both" | "year" | null;
  /** what similar listings sold for in the last 12 months: how many, the middle half's ends and the middle price */
  sold?: { n: number; low: number; mid: number; high: number } | null;
  /** similar auctions that closed: how many, how many sold, and what those that sold started at (the middle) */
  auctions?: { closed: number; sold: number; start: number | null } | null;
  /** similar listings for sale now: how many, and the middle half's asking or Buy Now prices */
  for_sale?: { n: number; low: number; high: number } | null;
  /** the searches to look at them, for sale and closed */
  search?: string | null;
  closed?: string | null;
}

/** What the guide says: sentences with their blanks ({n}, {low}, {mid}, {high}, {sold}, {closed}, {start}, {near},
 *  {wide}, {money}), filled by priceGuideView(). */
export const PRICE_GUIDE = {
  title: "Price guide",
  loading: "Looking at similar listings…",
  failed: "The price guide isn't available just now.",
  many: "You've looked at a lot of price guides. Try again in an hour.",
  sold: "Similar listings sold for {low} to {high} on Tyrebiter in the last 12 months (the middle half of {n} sales), and the middle price was {mid}.",
  few: "There aren't enough similar sales on Tyrebiter yet to guide your price.",
  details: "Add the make and model to see what similar listings sold for.",
  detailsParts: "Add a title that says what it is to see what similar listings sold for.",
  auctions: "{sold} of {closed} similar auctions in the last 12 months sold.",
  started: "Those that sold started at about {start}.",
  forSale: "{n} similar listings are for sale now, the middle half priced {low} to {high}.",
  how: {
    near: "Similar means the same make and model, within {near} years of yours and with about the same kilometres.",
    model: "Similar means the same make and model, within {wide} years of yours.",
    any: "Similar means the same make and model, of any year.",
    words_make: "Similar means the same kind of part, for the same make, with words in common in their titles.",
    words: "Similar means the same kind of part, with words in common in their titles.",
  } as Record<GuideHow, string>,
  moved: { both: "Each price is adjusted to your year and kilometres first.", year: "Each price is adjusted to your year first." },
  note: "It's a guide from what's sold on Tyrebiter, not a valuation: it can't see your item's condition, history or extras, and the price is up to you.",
  use: {
    start_price: "Use {money} as my starting price",
    asking_price: "Use {money} as my asking price",
    buy_now: "Use {money} as my Buy Now price",
  },
  forSaleLink: "See similar listings for sale",
  closedLink: "See similar listings that have closed",
};

/** A sentence's blanks filled ("{low}" with "$19,000"). */
export const fillGuide = (s: string, blanks: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/** The field a suggestion fills, and how much. */
export interface GuideUse { key: "start_price" | "asking_price" | "buy_now"; amount: number; label: string }

/**
 * What the guide says for the way it's being sold, line by line, and the price it suggests: an auction's starting price
 * (the middle start of similar auctions that sold), an asking price or a Buy Now price (the middle price similar listings
 * sold for). Nothing for a category that isn't sold here; what to add when its details aren't in yet; and when there's
 * too little to go on, it says so and suggests nothing.
 */
export function priceGuideView(g: PriceGuide | null | undefined, sale: SaleKind): { lines: string[]; use: GuideUse | null } {
  if (!g || g.why === "category") return { lines: [], use: null };
  if (g.why === "details") return { lines: [g.parts ? PRICE_GUIDE.detailsParts : PRICE_GUIDE.details], use: null };
  const m = (n: number) => moneyAuto(n);
  const n = (x: number) => x.toLocaleString("en-AU");
  const lines: string[] = [];
  lines.push(g.sold ? fillGuide(PRICE_GUIDE.sold, { low: m(g.sold.low), high: m(g.sold.high), n: n(g.sold.n), mid: m(g.sold.mid) }) : PRICE_GUIDE.few);
  const auctions = sale === "auction" && g.auctions && g.auctions.closed >= PRICE_GUIDE_LIMITS.least ? g.auctions : null;
  if (auctions) {
    const said = fillGuide(PRICE_GUIDE.auctions, { sold: n(auctions.sold), closed: n(auctions.closed) });
    lines.push(auctions.start != null ? `${said} ${fillGuide(PRICE_GUIDE.started, { start: m(auctions.start) })}` : said);
  }
  if (g.for_sale) lines.push(fillGuide(PRICE_GUIDE.forSale, { n: n(g.for_sale.n), low: m(g.for_sale.low), high: m(g.for_sale.high) }));
  if ((g.sold || auctions || g.for_sale) && g.how) {
    lines.push(fillGuide(PRICE_GUIDE.how[g.how], { near: String(PRICE_GUIDE_LIMITS.yearsNear), wide: String(PRICE_GUIDE_LIMITS.yearsWide) }) + (g.sold && g.moved ? ` ${PRICE_GUIDE.moved[g.moved]}` : ""));
    lines.push(PRICE_GUIDE.note);
  }
  const key: GuideUse["key"] = sale === "auction" ? "start_price" : sale === "classified" ? "asking_price" : "buy_now";
  const amount = sale === "auction" ? auctions?.start ?? null : g.sold?.mid ?? null;
  return { lines, use: amount != null && amount > 0 ? { key, amount, label: fillGuide(PRICE_GUIDE.use[key], { money: m(amount) }) } : null };
}
