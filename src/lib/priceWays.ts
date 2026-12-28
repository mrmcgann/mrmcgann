// How an asking price shows (build 14; migration 164; register section 118), as the reference site's dealers have it: with its
// GST in it (every listing's, unless its dealer says otherwise), plus GST, or on application for something new.
//
// A price plus GST never shows by itself. Wherever any part of a price is shown, the whole of it is too, just as big (the
// Australian Consumer Law, s 48). So the full price is what's kept (lots.asking_price), and the price before GST is only ever
// worked out from it. Pure, and it imports nothing but how money's written: the websites, the API (Words/PriceWays.cs) and
// both apps say the same.

import { money } from "./format.ts";

export const PRICE_TYPES = ["asking", "plus_gst", "poa"] as const;
export type PriceType = (typeof PRICE_TYPES)[number];

/** What sells each way (price_way_categories()): the reference site's truck dealers', and its truck and boat dealers'. */
export const PRICE_WAY_CATEGORIES: Record<Exclude<PriceType, "asking">, readonly string[]> = {
  plus_gst: ["trucks", "buses", "trailers"],
  poa: ["trucks", "buses", "trailers", "boats"],
};

/** The most an asking price can be. */
export const ASKING_MAX = 10_000_000;

/** Whether a category's listings can show their price this way. */
const sells = (type: string, category: string): boolean =>
  type === "asking" || ((type === "plus_gst" || type === "poa") && PRICE_WAY_CATEGORIES[type].includes(category));

/** The ways a listing's price can show: its category's, of those its seller has (seller_price_ways()). */
export const priceTypesFor = (category: string, ways?: readonly string[] | null): PriceType[] =>
  PRICE_TYPES.filter((t) => t === "asking" || (!!ways?.includes(t) && sells(t, category)));

/** The way a form's price shows, if its category can (one that can't shows the full price). */
export const priceTypeOf = (f: { category: string; price_type?: string | null }): PriceType =>
  (PRICE_TYPES.find((t) => t === f.price_type && sells(t, f.category)) ?? "asking");

/** The whole price of one before GST, in whole dollars (with_gst()): rounded up, so it's never less than the two together. */
export const withGst = (before: number): number => Math.ceil((before * 11) / 10);
/** The price before GST of a whole price (before_gst()): what "$45,000 + GST" is of $49,500. */
export const beforeGst = (full: number): number => Math.floor((full * 10) / 11);
/** The whole price a form's price before GST comes to. While that's still the one the kept price shows, the kept price stays,
 *  to the dollar. */
export const fullPrice = (before: number | null, kept: number | null): number | null =>
  before == null ? null : kept != null && beforeGst(kept) === before ? kept : withGst(before);

// ---------------------------------------------------------------------------------------------------------------------
// What buyers read
// ---------------------------------------------------------------------------------------------------------------------
export const PRICE_WAYS = {
  poa: "Price on application",
  /** under it on the listing */
  poaLead: "Contact the seller for the price.",
  /** the button that starts the email, what it writes, and what the box says while it's empty */
  poaAsk: "Ask for the price",
  poaAskText: "Hi, what's the price, what does it include, and when could I have it?",
  poaHint: "Ask for the price, what's included and when you could have it",
  plus: "{money} + GST",
  /** the full price's own label, beside the price before GST and just as big */
  includingLabel: "Including GST",
  including: "{money} including GST",
  both: "{plus} ({money} including GST)",
  nearOffer: "or near offer",
  /** under Payment options, from a seller registered for GST (gstLine()): an ordinary price's is LOT_WORDS.gstInc */
  gstPlus: "The seller is registered for GST: the full price includes it, and they give you a tax invoice.",
  gstPoa: "The seller is registered for GST: when you ask for the price, ask for the one with GST in it. They give you a tax invoice.",
} as const;

/** What a listing's price is read from: its card, its page or a row of a list. A list that has no price_type gives no price
 *  for one on application. */
export interface PricedLot {
  price_type?: string | null;
  asking_price?: number | string | null;
  start_price?: number | string | null;
  near_offer?: boolean | null;
}

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

/** An asking price as a listing shows it: the price before GST with the full price to show beside it, just as big (`full`),
 *  the one price, or that it's on application. */
export function askingView(l: PricedLot): { poa: boolean; price: string; full: string | null } {
  const full = Number(l.asking_price ?? l.start_price) || 0;
  if (l.price_type === "poa" || (l.price_type == null && !(full > 0))) return { poa: true, price: PRICE_WAYS.poa, full: null };
  if (l.price_type === "plus_gst") return { poa: false, price: fill(PRICE_WAYS.plus, { money: money(beforeGst(full)) }), full: money(full) };
  return { poa: false, price: money(full), full: null };
}

/** An asking price in one line: "$49,500 or near offer", "$45,000 + GST ($49,500 including GST)" or "Price on application". */
export function askingText(l: PricedLot, near = false): string {
  const v = askingView(l);
  const price = v.full ? fill(PRICE_WAYS.both, { plus: v.price, money: v.full }) : v.price;
  return near && !v.poa && l.near_offer ? `${price} ${PRICE_WAYS.nearOffer}` : price;
}

/** The price a list with room for one figure shows: always the full price, or that it's on application. */
export const askingShort = (l: PricedLot): string => { const v = askingView(l); return v.full ?? v.price; };

// ---------------------------------------------------------------------------------------------------------------------
// What the dealer reads
// ---------------------------------------------------------------------------------------------------------------------
export const PRICE_STEP = {
  title: "How the price shows",
  kinds: { asking: "The full price", plus_gst: "Plus GST", poa: "Price on application" } as Record<PriceType, string>,
  lines: {
    asking: "Buyers see one price, with any GST in it.",
    plus_gst: "You give the price before GST. Buyers see it with the full price beside it, just as big: the law asks for that wherever part of a price is shown.",
    poa: "Buyers see \"Price on application\" and contact you for it. Only for something new, like one that's made to order.",
  } as Record<PriceType, string>,
  /** for a business that hasn't said it's registered for GST */
  gstHint: "Registered for GST? Say so in your business details and your price can show plus GST.",
  gstLink: "Your business details",
  before: "Price before GST",
  beforeHint: "Whole dollars. We add the GST.",
  shows: "Buyers see {plus}, and {money} including GST.",
  isNew: "It's new: never registered and never used",
  isNewHint: "Something used, or a demonstrator, needs a price.",
  /** a sale price is the full price, whichever way the price shows */
  sale: "A sale price is the full price, including GST. Buyers would see {plus} beside it.",
} as const;

/** "Buyers see $45,000 + GST, and $49,500 including GST.", as the price before GST is typed. */
export function priceShows(before: number | null, kept: number | null = null): string | null {
  const full = before != null && before >= 1 ? fullPrice(before, kept) : null;
  return full == null || full > ASKING_MAX ? null : fill(PRICE_STEP.shows, { plus: fill(PRICE_WAYS.plus, { money: money(before!) }), money: money(full) });
}
/** What a sale price of `full` shows as on a listing whose price is plus GST. */
export const saleShows = (full: number | null): string | null =>
  full != null && full >= 1 ? fill(PRICE_STEP.sale, { plus: fill(PRICE_WAYS.plus, { money: money(beforeGst(full)) }) }) : null;

/** What's wrong with how a price shows: the first six are the database's own (price_way:<words>). */
export const PRICE_WAY_ERRORS = {
  package: "Prices plus GST and price on application come with a dealer package, while your store is on show.",
  gst: "A price plus GST is for a business registered for GST. Add it to your business details first.",
  plusFor: "Prices plus GST are for trucks, buses and trailers.",
  poaFor: "Price on application is for trucks, buses, trailers and boats.",
  registered: "Something that's been registered isn't new, so give it a price.",
  isNew: "Price on application is only for something new. Say it's new, or give it a price.",
  missing: "Set the price before GST.",
  check: "Check the price before GST.",
} as const;

const whole = (v: unknown): number | null => { const t = String(v ?? "").trim(), n = Number(t.replace(/[^0-9.]/g, "")); return t === "" || !Number.isFinite(n) ? null : Math.round(n); };

/** What's wrong with how a form's price shows, or null (the price step asks this first). `ways`: what its seller has
 *  (seller_price_ways(): a dealer package's while its store's on show, and plus GST once it's registered for it). */
export function priceWayProblem(f: { category: string; price_type?: string | null; condition?: string | null; registration?: string | null; price_before_gst?: string | number | null },
  ways?: readonly string[] | null): string | null {
  const E = PRICE_WAY_ERRORS, type = f.price_type;
  if (type !== "plus_gst" && type !== "poa") return null;
  if (!ways?.includes(type)) return ways?.includes("poa") ? E.gst : E.package;
  if (!sells(type, f.category)) return type === "poa" ? E.poaFor : E.plusFor;
  if (type === "poa") return f.registration === "registered" ? E.registered : f.condition === "new" ? null : E.isNew;
  const before = whole(f.price_before_gst);
  if (before == null || before < 1) return E.missing;
  return withGst(before) > ASKING_MAX ? E.check : null;
}
