// Market insights, the reference site's way (migration 141; register section 90; Rory, 26 December 2026): the reference site's market insights,
// AutoGrab's market module in its Ultimate dealer package (the market's supply, demand, competition and days to sell,
// tailored to the dealer's own stock: what's selling, what's sitting and where the gaps are; "Average Days Online",
// "Sales and TTS", "For Sale and Days Supply"), and MyListings (each listing against similar makes and models on the
// site), in our words. Every figure is from listings on Tyrebiter alone, by the definitions the reference site and AutoGrab publish
// with their Automotive Insights Report, and an average only from 5 listings or more. Pure: the dealer dashboard's pages
// draw what this works out (web/src/app/pages/dealer/insights.ts, and the stock page's market for each listing).
import { money } from "./format.ts";
import { DISCOVER_ORDER } from "./marketplace.ts";
import { CAT, FUELS, STATE_NAMES, kindLabel } from "./vehicles.ts";

/** insight_limits() (migration 141): an average needs 5; days supply reads 60 days of sales; views and watchlist adds are
 *  30 days'; 12 or 24 months a trend (25 kept); 10 a table; a gap sold 3 with 30 days supply or less; sitting has 5 for
 *  sale; up to 6 changes, each a move of 10 and a quarter, 5 days and 15%, or 5% in price; 90 days of a business's sales. */
export const INSIGHT_LIMITS = {
  least: 5, supplyDays: 60, viewsDays: 30, months: [12, 24], monthsKept: 25, top: 10, gapSold: 3, gapSupply: 30, sittingFor: 5,
  highlights: 6, moveCount: 10, moveShare: 0.25, moveDays: 5, moveDaysShare: 0.15, movePrice: 0.05, paceDays: 90,
} as const;

/** insight_levels(): the dealer packages with market insights (market insights is the reference site's Ultimate dealers'). */
export const INSIGHT_LEVELS = ["ultimate"];

/** market_age() and market_age_words(): each age group, by the year against the year now. */
export const AGE_GROUPS: [number, string][] = [
  [0, "Under 2 years old"], [1, "2 to 4 years old"], [2, "5 to 7 years old"], [3, "8 to 10 years old"], [4, "11 to 15 years old"], [5, "Over 15 years old"],
];

/** market_age(year, day): its age group (-1 without a year). */
export function ageGroup(year: number | null | undefined, on: string): number {
  if (year == null || !Number.isFinite(year) || year < 1900 || !/^\d{4}-/.test(on)) return -1;
  const a = Number(on.slice(0, 4)) - year;
  return a <= 1 ? 0 : a <= 4 ? 1 : a <= 7 ? 2 : a <= 10 ? 3 : a <= 15 ? 4 : 5;
}

export const ageWords = (a: number | null | undefined) => AGE_GROUPS.find(([k]) => k === a)?.[1] ?? "No year";

/** The states, as the filter offers them (all of Australia first). */
export const INSIGHT_STATES: [string, string][] = Object.entries(STATE_NAMES);
/** lots.fuel_group's kinds of fuel. */
export const INSIGHT_FUELS: [string, string][] = [...FUELS, ["other", "Other"]];
export const INSIGHT_SELLERS: [string, string][] = [["", "All sellers"], ["business", "Businesses"], ["private", "Private sellers"]];

export interface InsightFilters { cat: string; state: string; kind: string; make: string; model: string; age: number | null; fuel: string; seller: string; months: number }
export const INSIGHT_KEYS = ["cat", "state", "kind", "make", "model", "age", "fuel", "seller", "months"] as const;
export type InsightKey = (typeof INSIGHT_KEYS)[number];
/** What a group's tables are by: one model's age groups, models (across makes, or one make's), or kinds (parts). */
export type InsightBy = "model" | "age" | "kind";

/** A group: a model, an age group or a kind, with the market's figures and how many of the business's own are for sale. */
export interface InsightGroup {
  key: string; make: string | null; model: string | null; make_name: string | null; model_name: string | null; age: number | null; kind: string | null;
  for_sale: number; online: number | null; sold: number; days: number | null; supply: number | null; asking: number | null; price: number | null;
  views: number; watches: number; yours: number;
}
/** A breakdown's row: a state, kind or fuel. */
export interface InsightPart { key: string; for_sale: number; online: number | null; sold: number; days: number | null; supply: number | null; price: number | null; yours: number }
export interface InsightNow {
  for_sale: number; online: number | null; sold: number; days: number | null; supply: number | null; asking: number | null; price: number | null;
  listed: number; sold_month: number; views: number; watches: number; business_for_sale: number | null; business_sold: number | null;
}
export interface InsightYou { for_sale: number; online: number | null; sold: number; days: number | null; price: number | null }
export interface InsightPace { sold: number; yours: number | null; market: number | null; of: number }
export interface InsightMonth {
  month: string; day: string; partial: boolean; for_sale: number; online: number | null; sold: number; days: number | null; supply: number | null;
  asking: number | null; price: number | null; listed: number; you_sold: number; you_days: number | null;
}
export interface Highlight {
  what: "sales" | "speed" | "supply" | "price"; dir: "up" | "down"; key: string; make_name: string | null; model_name: string | null;
  age: number | null; kind: string | null; now: number; was: number;
}
export interface InsightChoice { key: string | number; name?: string | null; n: number }
export interface MarketInsights {
  can: boolean; plan: string; live: boolean; levels: string[];
  as_of?: string | null; month?: string; complete?: string | null; previous?: string | null;
  filters?: InsightFilters; mine?: string[]; store_state?: string | null; by?: InsightBy;
  choices?: { cats: InsightChoice[]; kinds: InsightChoice[]; makes: InsightChoice[]; models: InsightChoice[]; fuels: InsightChoice[]; ages: InsightChoice[]; states: InsightChoice[] };
  now?: InsightNow; you?: InsightYou; pace?: InsightPace; months?: InsightMonth[];
  selling?: InsightGroup[]; sitting?: InsightGroup[]; gaps?: InsightGroup[];
  states?: InsightPart[]; kinds?: InsightPart[]; fuels?: InsightPart[]; highlights?: Highlight[];
}

/** A listing's market on the stock page (dealer_stock_market(): MyListings), by the latest night's figures, or the
 *  month it came down's (now false). */
export interface StockMarket {
  now: boolean; month: string; day: string; similar: number; asking: number | null; sold: number; days: number | null; price: number | null; supply: number | null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "2026-12-25": "Friday 25 December 2026" (fixed names, the day as it's written). */
export function longDay(d: string): string {
  const [y, m, day] = d.slice(0, 10).split("-").map(Number);
  if (!y || !m || !day) return d;
  return `${DAYS[new Date(Date.UTC(y, m - 1, day)).getUTCDay()]} ${day} ${MONTHS[m - 1]} ${y}`;
}
/** "2026-11-01": "November 2026", or "November" (short). */
export function monthName(m: string, short = false): string {
  const [y, mo] = m.slice(0, 7).split("-").map(Number);
  if (!y || !mo) return m;
  return short ? MONTHS[mo - 1] : `${MONTHS[mo - 1]} ${y}`;
}

const n = (v: number) => Math.round(v).toLocaleString("en-AU");
const plural = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;

/** Days, as the tables say them: "21 days", "1 day" (one decimal when it has one). */
export function daysText(d: number | null | undefined): string {
  if (d == null || !Number.isFinite(d)) return "–";
  const r = Math.round(d * 10) / 10;
  return `${r.toLocaleString("en-AU")} ${r === 1 ? "day" : "days"}`;
}
/** Days supply: how many days, none for sale, or no sales in the 60 days to compare with. */
export function supplyText(supply: number | null | undefined, forSale: number): string {
  if (supply != null && Number.isFinite(supply)) return daysText(supply);
  return forSale > 0 ? MARKET_PAGE.noSales : "–";
}
/** A share: "24%". */
export const shareText = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "–" : `${Math.round(x * 100)}%`);
export const priceText = (p: number | null | undefined) => (p == null || !Number.isFinite(p) ? "–" : money(p));
export const countText = (c: number | null | undefined) => (c == null || !Number.isFinite(c) ? "–" : n(c));

/** A category's name (the API's key), and the categories in the reference site's order, the business's own marked. */
export const insightCategory = (c: string) => CAT[c]?.label ?? c;
export function insightCategories(cats: string[], mine: string[] = []): [string, string][] {
  return DISCOVER_ORDER.filter((c) => cats.includes(c)).map((c) => [c, mine.includes(c) ? `${insightCategory(c)} ${MARKET_PAGE.yoursMark}` : insightCategory(c)]);
}
export const insightState = (s: string) => STATE_NAMES[s] ?? s;
export const insightFuel = (f: string) => INSIGHT_FUELS.find(([k]) => k === f)?.[1] ?? f;
export const insightKind = (cat: string, k: string) => kindLabel(cat, k) ?? k;

/** A group's name: "Toyota HiLux", "2 to 4 years old", or the kind's ("Engine"). */
export function groupName(g: Partial<Pick<InsightGroup, "make" | "model">> & Pick<InsightGroup, "make_name" | "model_name" | "age" | "kind">, by: InsightBy, cat: string): string {
  if (by === "age") return ageWords(g.age);
  if (by === "kind") return insightKind(cat, g.kind ?? "");
  return [g.make_name ?? g.make, g.model_name ?? g.model].filter((x) => !!x).join(" ");
}

/** The filters as the address and the API take them: each one that's set; the state "all" for all of Australia when the
 *  store has a state of its own (else the store's own state is what's shown without asking). */
export function insightQuery(f: Partial<InsightFilters>, storeState?: string | null): Record<string, string> {
  const q: Record<string, string> = {};
  if (f.cat) q["cat"] = f.cat;
  if (f.state) { if (f.state !== (storeState ?? "")) q["state"] = f.state; }
  else if (storeState) q["state"] = "all";
  for (const k of ["kind", "make", "model", "fuel", "seller"] as const) if (f[k]) q[k] = String(f[k]);
  if (f.age != null && f.age >= 0) q["age"] = String(f.age);
  if (f.months && f.months !== INSIGHT_LIMITS.months[0]) q["months"] = String(f.months);
  return q;
}

/** What changing one filter leaves: a category starts afresh; a kind clears the make and model; a make, its model. */
export function changeFilter(f: InsightFilters, key: InsightKey, value: string): InsightFilters {
  const next: InsightFilters = { ...f };
  if (key === "age") next.age = value === "" ? null : Number(value);
  else if (key === "months") next.months = Number(value) === 24 ? 24 : 12;
  else next[key] = value;
  if (key === "cat") Object.assign(next, { kind: "", make: "", model: "", age: null, fuel: "" });
  if (key === "kind") Object.assign(next, { make: "", model: "" });
  if (key === "make") next.model = "";
  return next;
}

/** How a listing's price sits against similar listings' asking prices: 5% either way is in line. */
export function pricePosition(price: number | null | undefined, asking: number | null | undefined): { dir: "above" | "below" | "about"; pct: number } | null {
  if (price == null || asking == null || !(asking > 0) || !(price > 0)) return null;
  const pct = Math.round((price / asking - 1) * 100);
  return { dir: pct > 5 ? "above" : pct < -5 ? "below" : "about", pct };
}

/** A listing's market on the stock page (MyListings): how its price sits, how many similar are for sale and the days
 *  supply, and how quickly similar ones sold; for one that came down, the market when it did. Facts only. */
export function marketCell(m: StockMarket | null | undefined, price: number | null | undefined): { lines: string[]; dir: "above" | "below" | "about" | null } {
  const w = MARKET_PAGE.stock;
  if (!m) return { lines: [w.none], dir: null };
  const sold = m.days != null ? w.soldIn(m.days, m.price) : null;
  if (!m.now) {
    return { lines: [w.then(monthName(m.month)), w.supply(m.similar, m.supply), ...(sold ? [sold] : [])], dir: null };
  }
  const pos = pricePosition(price, m.asking);
  const head = pos ? (pos.dir === "about" ? w.about(priceText(m.asking)) : w.off(pos.dir, Math.abs(pos.pct), priceText(m.asking))) : w.fewToPrice;
  return { lines: [head, w.supply(m.similar, m.supply), ...(sold ? [sold] : [])], dir: pos?.dir ?? null };
}

/** How quickly the business sells against the market, in a sentence. */
export function paceLine(p: InsightPace | null | undefined): string {
  const w = MARKET_PAGE.pace;
  if (!p || !p.of) return w.none;
  if (!p.sold || p.yours == null || p.market == null) return w.few(p.of);
  const diff = Math.round((p.market - p.yours) * 10) / 10;
  const how = Math.abs(diff) < 0.5 ? w.same : w.by(Math.abs(diff), diff > 0);
  return w.line(p.sold, daysText(p.yours), daysText(p.market), how);
}

/** What changed, in a sentence (the last two full months'). */
export function highlightLine(h: Highlight, by: InsightBy, cat: string, m1: string, m2: string): string {
  const name = groupName(h, by, cat);
  const now = monthName(m1, true), before = monthName(m2, true);
  const pct = h.was > 0 ? Math.round((Math.abs(h.now - h.was) / h.was) * 100) : null;
  const w = MARKET_PAGE.changes;
  switch (h.what) {
    case "sales": return pct == null ? w.salesNew(name, h.now, now, before) : w.sales(name, h.now, now, h.dir, pct, before);
    case "speed": return w.speed(name, h.dir === "down", now, daysText(h.now), daysText(h.was));
    case "supply": return pct == null ? w.supplyNew(name, h.now, now, before) : w.supply(name, h.now, now, h.dir, pct, before);
    default: return w.price(name, money(h.now), now, h.dir, pct ?? 0, before);
  }
}

/** The month a trend's point is for, as the chart says it ("Dec so far" for the month going). */
export const pointLabel = (m: InsightMonth) => (m.partial ? MARKET_PAGE.soFar(monthName(m.month, true)) : monthName(m.month, true));

export const MARKET_PAGE = {
  title: "Market insights",
  lede: "What's selling, what's sitting and where the gaps are, from every listing on Tyrebiter: how many are for sale, how many sold and how quickly, and how your stock compares.",
  gate: "Market insights come with the Ultimate dealer package, while your store's on show.",
  gateOff: "Market insights come with your Ultimate dealer package while your store's on show, and it isn't at the moment.",
  gatePoints: [
    "What's selling: the makes and models that sold most in the last 60 days, and how quickly",
    "What's sitting: the most for sale against how many are selling",
    "Where the gaps are: what's selling with little left for sale, that you don't have",
    "Each month's for sale, sales, days to sell and prices, for any part of the market, beside your own",
  ],
  changePackage: "Change your package",
  loading: "Getting the market's figures…",
  failed: "The market's figures didn't load.",
  again: "Try again",
  noFigures: "The first figures come in overnight.",
  asOf: (day: string) => `From every listing on Tyrebiter, to the night of ${longDay(day)}.`,
  // the filters
  filtersLabel: "What to look at",
  cat: "Category", state: "State", kind: "Type", make: "Make", model: "Model", age: "Age", fuel: "Fuel", seller: "Sold by", months: "Months",
  allStates: "All of Australia", anyKind: "Any type", anyMake: "Any make", anyModel: "Any model", anyAge: "Any age", anyFuel: "Any fuel",
  monthsOf: (k: number) => `Last ${k} months`,
  yoursMark: "(you sell these)",
  // the market now
  nowTitle: "The market now",
  forSale: "For sale",
  forSaleHint: "Listings live on Tyrebiter at the end of the night",
  sold: "Sold in the last 60 days",
  soldHint: "Each sale: an auction that sold, each Buy Now purchase, and each asking price marked sold",
  days: "Average days to sell",
  daysHint: "From when each first went live to when it sold, over the last 60 days",
  supply: "Days supply",
  supplyHint: "How long what's for sale would take to sell at the last 60 days' pace. More days, more for sale than buyers are taking",
  online: "Average days online",
  onlineHint: "How long what's for sale has been up",
  price: "Average price sold",
  priceHint: "What they sold for, over the last 60 days",
  business: "Sold by businesses",
  businessHint: "Businesses' share of the sales in the last 60 days",
  yours: (s: string) => `Yours: ${s}`,
  yoursOf: (k: string, share: string) => `Yours: ${k}, ${share} of them`,
  noSales: "No sales in 60 days",
  // how quickly the business sells
  paceTitle: "How quickly you sell",
  pace: {
    none: "You've no sales in the last 90 days that fit what's chosen here.",
    few: (k: number) => `${k === 1 ? "Your sale" : `Your ${n(k)} sales`} in the last 90 days ${k === 1 ? "has" : "have"} too few similar sales across the market to compare with (it takes 5).`,
    same: "about the same",
    by: (d: number, faster: boolean) => `${daysText(d)} ${faster ? "faster" : "slower"}`,
    line: (k: number, yours: string, market: string, how: string) =>
      `${k === 1 ? "Your sale" : `Your ${n(k)} sales`} in the last 90 days sold in ${yours} on average; similar listings across the market took ${market} (${how}).`,
  },
  // what changed
  changesTitle: "What's changed",
  changesWait: "Once there are two full months of figures, what's changed between them shows here.",
  changesNone: "Nothing has moved much between the last two full months.",
  changes: {
    sales: (name: string, k: number, m: string, dir: "up" | "down", pct: number, before: string) => `${name}: ${plural(k, "sold", "sold")} in ${m}, ${dir} ${pct}% on ${before}.`,
    salesNew: (name: string, k: number, m: string, before: string) => `${name}: ${plural(k, "sold", "sold")} in ${m}, against none in ${before}.`,
    speed: (name: string, faster: boolean, m: string, now: string, was: string) => `${name} sold ${faster ? "faster" : "slower"} in ${m}: ${now} on average, ${faster ? "down" : "up"} from ${was}.`,
    supply: (name: string, k: number, m: string, dir: "up" | "down", pct: number, before: string) => `${dir === "up" ? "More" : "Fewer"} for sale: ${name}, ${n(k)} at the end of ${m}, ${dir} ${pct}% on ${before}.`,
    supplyNew: (name: string, k: number, m: string, before: string) => `More for sale: ${name}, ${n(k)} at the end of ${m}, against none in ${before}.`,
    price: (name: string, amount: string, m: string, dir: "up" | "down", pct: number, before: string) => `${name} sold for ${amount} on average in ${m}, ${dir} ${pct}% on ${before}.`,
  },
  // the tables
  tabsLabel: "The market by",
  tabs: { selling: "What's selling", sitting: "What's sitting", gaps: "Where the gaps are" } as Record<"selling" | "sitting" | "gaps", string>,
  tabLedes: {
    selling: "The most sold in the last 60 days, and how quickly.",
    sitting: "The most for sale against how many are selling: the longest days supply (5 or more for sale).",
    gaps: "Selling with 30 days supply or less (3 or more sold in the last 60 days), and none of them yours for sale.",
  } as Record<"selling" | "sitting" | "gaps", string>,
  tabNone: {
    selling: "Nothing that fits sold in the last 60 days.",
    sitting: "Nothing that fits has 5 or more for sale.",
    gaps: "No gaps that fit: what's selling quickly, you have, or there's plenty for sale.",
  } as Record<"selling" | "sitting" | "gaps", string>,
  heads: { model: "Make and model", age: "Age", kind: "Type", forSale: "For sale", sold: "Sold (60 days)", days: "Days to sell", supply: "Days supply", online: "Days online", price: "Average price", yours: "Yours" },
  drill: (name: string) => `See ${name} by age`,
  // each month
  monthsTitle: "Each month",
  soFar: (m: string) => `${m} so far`,
  partial: (m: string) => `${m}'s figures are the month so far, to last night.`,
  charts: {
    forSale: "For sale at each month's end",
    supply: "Days supply",
    sold: "Sold each month",
    days: "Average days to sell",
    online: "Average days online",
    price: "Average price sold",
    yours: "Your sales each month",
  },
  chartsEmpty: "Each month's figures show here as they come in.",
  // the breakdowns
  statesTitle: "By state",
  kindsTitle: "By type",
  fuelsTitle: "By fuel",
  partHeads: { forSale: "For sale", sold: "Sold (60 days)", supply: "Days supply", days: "Days to sell", price: "Average price", yours: "Yours" },
  partNone: "Nothing that fits.",
  // how they're worked out
  howTitle: "How these are worked out",
  how: [
    ["Only Tyrebiter", "Every figure is from listings on Tyrebiter: what's for sale and sold here, not across all of Australia. They're a guide to the market, not a valuation."],
    ["For sale", "Listings live at the end of the night (for a month, at the end of its last night). A Buy Now listing of several counts each one left."],
    ["Sold", "Each sale: an auction that sold (at auction, by Buy Now, an accepted offer or a Fixed Price Offer), each purchase from a Buy Now listing, and each asking-price listing its seller marked sold. A sale that fell through isn't counted."],
    ["Days to sell", "From when a listing first went live to when it sold."],
    ["Days supply", "How long what's for sale would take to sell at the pace of the last 60 days: for sale, divided by the sales of those 60 days, a day. More days means more for sale than buyers are taking."],
    ["Days online", "How long what's for sale has been up."],
    ["Average price", "What they sold for: the winning bid, the Buy Now or offer price, or the asking price of one marked sold."],
    ["Similar", "The same category, make, model and age group (for one without a make, the same type and age group), in any state."],
    ["Age", "By its year, against this year."],
    ["Averages", "An average is only shown when it's from 5 listings or more, so it never points to anyone's own listing or sale. Who listed or bought what is never shown."],
  ] as [string, string][],
  download: "Download as a spreadsheet",
  // the stock page's market for each listing (MyListings)
  stock: {
    head: "Market",
    none: "No market figures yet",
    fewToPrice: "Too few similar listings for sale to compare its price",
    about: (asking: string) => `In line with similar listings (${asking} on average)`,
    off: (dir: "above" | "below", pct: number, asking: string) => `${pct}% ${dir} similar listings (${asking} on average)`,
    supply: (k: number, supply: number | null) => (k === 0 ? "No similar listings for sale" : supply == null ? `${n(k)} similar for sale, no sales in 60 days` : `${n(k)} similar for sale, ${daysText(supply)} supply`),
    soldIn: (d: number, p: number | null) => `Similar ones sold in ${daysText(d)} on average${p != null ? `, for ${money(p)}` : ""}`,
    then: (m: string) => `When it came down (${m}):`,
  },
};
