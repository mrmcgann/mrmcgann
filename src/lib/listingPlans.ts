// How a marketplace listing runs and how it's shown (migration 47; register section 26), the way the reference site
// prices its listings: three packages priced by the vehicle's price band, extras paid for one by one, and the seller
// choosing when their auction closes. An asking-price listing (migration 64; register section 28) is priced by its
// asking price in bands 4 to 6, $10 less than an auction's, runs 90 days and is renewed free on Basic for 30. The
// database says the same (listing_price(), listing_band(), listing_included(), listing_close_at()); tests/unit/
// marketplace.test.mjs holds the two together. Pure: website, server and app.
//
// Never a number of extra views: each package and extra says what it does, not how many more people will see it.

import { PARTS_CATEGORIES, ROAD_VEHICLES } from "./categories.ts";
import { money, moneyAuto } from "./format.ts";
import { LISTING_WORDS, SUBTITLE_MAX, hasLongWord, hasSubtitleMarks } from "./listingWords.ts";

// a subtitle's most characters (the reference site's 50: migration 112), with List an item's other word rules in listingWords.ts
export { SUBTITLE_MAX };

export type PackageKey = "basic" | "standard" | "premium";
export type ExtraKey = "subtitle" | "highlight" | "feature" | "owing";
export interface ListingPlan { package: PackageKey; extras: ExtraKey[] }
export interface PlanChoice extends ListingPlan { run_days?: number | null; end_hour?: number | null; subtitle?: string | null }
export type SellingPrices = { package_bands?: unknown; packages?: unknown; extras?: unknown; free_relist_days?: unknown; parts?: unknown;
  classified_packages?: unknown; classified_days?: unknown; renew_days?: unknown; renew_window_days?: unknown } | null | undefined;

export const PACKAGE_KEYS: PackageKey[] = ["basic", "standard", "premium"];
export const EXTRA_KEYS: ExtraKey[] = ["subtitle", "highlight", "feature"];
/** The extra that isn't a promotion (migration 157; background.ts): whether money is owing on it, in a listing's background
 *  check. Standard and Premium include it, as the reference site's do; a Basic listing's seller can add it. Offered only on a
 *  road vehicle while the checks are on (background_offered()), so it's never in EXTRA_KEYS. */
export const CHECK_EXTRA: ExtraKey = "owing";
export const PLAN_EXTRAS: ExtraKey[] = [...EXTRA_KEYS, CHECK_EXTRA];
/** The extras a listing is offered: the promotions, and the money owing check where there is one. */
export const extrasFor = (category: string | null | undefined, checks: boolean): ExtraKey[] =>
  (checks && (ROAD_VEHICLES as string[]).includes(String(category || "")) ? PLAN_EXTRAS : EXTRA_KEYS);

/** What each package gives, in the order the seller sees them. */
export const PACKAGES: Record<PackageKey, { name: string; does: string[] }> = {
  basic: { name: "Basic", does: ["In search results and on your seller page", "Up to 10 photos and videos"] },
  standard: { name: "Standard", does: ["Shown above Basic listings in the default search order", "Up to 20 photos and videos", "A subtitle on the search card"] },
  premium: { name: "Premium", does: ["Shown above Standard and Basic listings in the default search order, marked Featured", "Up to 20 photos and videos", "A subtitle, a highlighted card and a spot on the home page"] },
};

/** The extras, one by one. */
export const EXTRAS: Record<ExtraKey, { name: string; does: string }> = {
  subtitle: { name: "Subtitle", does: `A second line under the title on the search card (up to ${SUBTITLE_MAX} characters).` },
  highlight: { name: "Highlight", does: "A coloured card with a bold title in search results." },
  feature: { name: "Home page", does: "A spot in the Featured row on the home page, taking turns with other featured listings." },
  owing: { name: "Money owing check", does: "Your listing's background check shows buyers whether any money owing is recorded on it, from the national register (the PPSR)." },
};

/** The extras a package already includes (listing_included()). */
export const INCLUDED: Record<PackageKey, ExtraKey[]> = { basic: [], standard: ["subtitle", "owing"], premium: ["subtitle", "highlight", "feature", "owing"] };

export const DEFAULT_BANDS = [5000, 20000];
const DEFAULT_PRICES: Record<PackageKey, number[]> = { basic: [19, 39, 49], standard: [39, 69, 89], premium: [69, 109, 149] };
// An asking price (migration 64): $10 less than an auction in each band, as the reference site prices its car classifieds below its
// auctions; bands 4 to 6 are the same price bands, on the asking price
export const CLASSIFIED_BAND = 4;
const DEFAULT_CLASSIFIED_PRICES: Record<PackageKey, number[]> = { basic: [9, 29, 39], standard: [29, 59, 79], premium: [59, 99, 139] };
/** Is this band an asking price's (4 to 6)? */
export const isClassifiedBand = (band: number) => band >= CLASSIFIED_BAND && band <= CLASSIFIED_BAND + 2;
// the money owing check is the reference site's NZ$4 at about A$0.82
const DEFAULT_EXTRAS: Record<ExtraKey, number> = { subtitle: 5, highlight: 9, feature: 29, owing: 3.3 };
// Parts and gear (migrations 50 and 155): free to list, promotions at the reference site's general-item prices in Australian
// dollars (Gallery NZ$0.99, Feature Combo NZ$3.95, Subtitle NZ$0.55, Feature NZ$3.45 at about A$0.82 each)
export const PARTS_BAND = 3;
const DEFAULT_PARTS_CATEGORIES: readonly string[] = PARTS_CATEGORIES;
const DEFAULT_PARTS_PRICES: Record<PackageKey, number> = { basic: 0, standard: 0.81, premium: 3.24 };
const DEFAULT_PARTS_EXTRAS: Record<ExtraKey, number> = { subtitle: 0.45, highlight: 0.81, feature: 2.83, owing: 0 };
type PartsSettings = { categories?: unknown; packages?: Record<string, unknown>; extras?: Record<string, unknown> } | undefined;
const partsOf = (s?: SellingPrices) => (s?.parts && typeof s.parts === "object" ? (s.parts as PartsSettings) : undefined);

/** Parts and gear are priced as parts (parts_categories()). */
export function isParts(category: string | null | undefined, s?: SellingPrices): boolean {
  const c = partsOf(s)?.categories;
  return (Array.isArray(c) ? c.map(String) : DEFAULT_PARTS_CATEGORIES).includes(String(category || ""));
}

export const RUN_DAYS_MIN = 2;
export const RUN_DAYS_MAX = 30;
export const DEFAULT_RUN_DAYS = 14;
export const DEFAULT_END_HOUR = 19;
/** The run lengths and closing hours the apps offer as chips (the websites list every one; the seller's own stays offered too). */
export const RUN_DAY_CHIPS = [3, 5, 7, 10, 14, 21, 30];
export const END_HOUR_CHIPS = [9, 12, 17, 18, 19, 20, 21];
export const freeRelistDays = (s: SellingPrices) => Number(s?.free_relist_days) > 0 ? Number(s?.free_relist_days) : 90;
/** How long an asking-price listing runs (90 days), a free renewal (30), and how long after it ends it can be renewed (45). */
export const classifiedDays = (s?: SellingPrices) => Number(s?.classified_days) > 0 ? Number(s?.classified_days) : 90;
export const renewDays = (s?: SellingPrices) => Number(s?.renew_days) > 0 ? Number(s?.renew_days) : 30;
export const renewWindowDays = (s?: SellingPrices) => Number(s?.renew_window_days) > 0 ? Number(s?.renew_window_days) : 45;

const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d);

/** The band boundaries: [5000, 20000] unless settings say otherwise. */
export function bands(s: SellingPrices): [number, number] {
  const b = Array.isArray(s?.package_bands) ? (s?.package_bands as unknown[]) : [];
  return [num(b[0], DEFAULT_BANDS[0]), num(b[1], DEFAULT_BANDS[1])];
}

/** A listing's band: parts are band 3, an asking price 4 to 6 by the asking price, anything else by its reserve or Buy Now
 *  price (listing_lot_band()). */
export function lotBand(category: string | null | undefined, basis: number | null | undefined, s?: SellingPrices, method?: string | null): number {
  if (isParts(category, s)) return PARTS_BAND;
  return method === "classified" ? CLASSIFIED_BAND + bandFor(basis, s) : bandFor(basis, s);
}

/** The price band from the reserve (else the Buy Now price, else nothing): 0, 1 or 2 (listing_band()). */
export function bandFor(basis: number | null | undefined, s?: SellingPrices): number {
  const [lo, hi] = bands(s);
  const v = Number(basis) || 0;
  return v >= hi ? 2 : v >= lo ? 1 : 0;
}

/** "Under $5,000", "$5,000 to $19,999", "$20,000 and over" (an asking price's bands say the same). */
export function bandLabel(band: number, s?: SellingPrices): string {
  const [lo, hi] = bands(s);
  if (band === PARTS_BAND) return "Parts and gear";
  const b = isClassifiedBand(band) ? band - CLASSIFIED_BAND : band;
  return b >= 2 ? `${money(hi)} and over` : b === 1 ? `${money(lo)} to ${money(hi - 1)}` : `Under ${money(lo)}`;
}

/** A package's price in a band, GST included. */
export function packagePrice(pkg: PackageKey, band: number, s?: SellingPrices): number {
  if (band === PARTS_BAND) return num(partsOf(s)?.packages?.[pkg], DEFAULT_PARTS_PRICES[pkg]);
  if (isClassifiedBand(band)) {
    const c = (s?.classified_packages as Record<string, unknown[]> | undefined)?.[pkg];
    return num(Array.isArray(c) ? c[band - CLASSIFIED_BAND] : undefined, DEFAULT_CLASSIFIED_PRICES[pkg][band - CLASSIFIED_BAND]);
  }
  const p = (s?.packages as Record<string, unknown[]> | undefined)?.[pkg];
  const b = Math.min(Math.max(Math.trunc(band) || 0, 0), 2);
  return num(Array.isArray(p) ? p[b] : undefined, DEFAULT_PRICES[pkg][b]);
}

/** An extra's price, GST included. */
export const extraPrice = (e: ExtraKey, s?: SellingPrices, band?: number) => (band === PARTS_BAND
  ? num(partsOf(s)?.extras?.[e], DEFAULT_PARTS_EXTRAS[e])
  : num((s?.extras as Record<string, unknown> | undefined)?.[e], DEFAULT_EXTRAS[e]));

/** A listing's own prices for the apps' plan picker: each package and each extra in its band (listing_price()), so an app
 *  adds them up without the price rules. Both APIs send them with the plan view. */
export function bandPrices(band: number, s?: SellingPrices, extras: ExtraKey[] = EXTRA_KEYS): { packagePrices: Record<PackageKey, number>; extraPrices: Partial<Record<ExtraKey, number>> } {
  return {
    packagePrices: Object.fromEntries(PACKAGE_KEYS.map((k) => [k, packagePrice(k, band, s)])) as Record<PackageKey, number>,
    extraPrices: Object.fromEntries(extras.map((e) => [e, extraPrice(e, s, band)])) as Partial<Record<ExtraKey, number>>,
  };
}

/** A plan, tidied: a known package, and only the extras it doesn't already include, once each, in order (listing_plan_clean()). */
export function cleanPlan(p: { package?: unknown; extras?: unknown } | null | undefined): ListingPlan {
  const pkg = (PACKAGE_KEYS as string[]).includes(String(p?.package)) ? (p!.package as PackageKey) : "basic";
  const want = Array.isArray(p?.extras) ? (p!.extras as unknown[]).map(String) : [];
  const extras = [...new Set(want)].filter((e): e is ExtraKey => (PLAN_EXTRAS as string[]).includes(e) && !INCLUDED[pkg].includes(e as ExtraKey)).sort();
  return { package: pkg, extras };
}

/** The plan a payment was for, from its metadata (anything else counts as the listing's plan as it is). */
export function planFromMeta(raw: string | undefined | null): ListingPlan | null {
  if (!raw) return null;
  try { return cleanPlan(JSON.parse(raw)); } catch { return null; }
}

/** What a plan costs in a band, GST included (listing_price()). */
export function planPrice(plan: { package?: unknown; extras?: unknown }, band: number, s?: SellingPrices): number {
  const p = cleanPlan(plan);
  return Math.round((packagePrice(p.package, band, s) + p.extras.reduce((t, e) => t + extraPrice(e, s, band), 0)) * 100) / 100;
}

/** Everything a plan gives: its package's own extras and the ones paid for. */
export const planHas = (plan: { package?: unknown; extras?: unknown }, e: ExtraKey) => {
  const p = cleanPlan(plan);
  return INCLUDED[p.package].includes(e) || p.extras.includes(e);
};

const rank = (k: PackageKey) => PACKAGE_KEYS.indexOf(k);

/** Does a plan give more than a listing has (a better package, or an extra it doesn't have)? (listing_plan_more()) */
export function planMore(current: { package?: unknown; extras?: unknown }, next: { package?: unknown; extras?: unknown }): boolean {
  const c = cleanPlan(current), n = cleanPlan(next);
  return rank(n.package) > rank(c.package) || n.extras.some((e) => !planHas(c, e) && !INCLUDED[n.package].includes(e));
}

/** A live or paid-for listing is never moved down: what's asked for, plus everything it already has. */
export function mergePlan(current: { package?: unknown; extras?: unknown }, next: { package?: unknown; extras?: unknown }): ListingPlan {
  const c = cleanPlan(current), n = cleanPlan(next);
  const pkg = rank(n.package) >= rank(c.package) ? n.package : c.package;
  return cleanPlan({ package: pkg, extras: [...n.extras, ...c.extras] });
}

/** Photos and videos a listing can have (lot_media_max()). */
export const mediaMax = (pkg: unknown) => (pkg === "standard" || pkg === "premium" ? 20 : 10);

/** On a search card: the paid look. Featured: its seller paid for it to come before other listings in the default order, with
 *  Premium or a dealer's boost (migration 165, lots.boosted). */
export const cardLook = (lot: { package?: unknown; extras?: unknown; boosted?: unknown } | null | undefined) => ({
  featured: lot?.package === "premium" || lot?.boosted === true,
  highlighted: planHas(lot || {}, "highlight"),
  subtitle: planHas(lot || {}, "subtitle"),
});

/** Paid placement is always labelled (register section 26). */
export const FEATURED_LABEL = "Featured";
/** The label's tooltip. (Results in the default order say it in words too, FILTER_WORDS.paid: nobody can hover on a phone.) */
export const FEATURED_WHY = "The seller paid for this listing to come before others in the default order";
export const FEATURED_NOTE = "Featured listings are ones whose sellers paid for Premium, so they come before others in the default order.";

/** "7pm", "12am", "12pm". */
export function hourLabel(h: number): string {
  const v = ((Math.trunc(h) % 24) + 24) % 24;
  return `${((v + 11) % 12) + 1}${v < 12 ? "am" : "pm"}`;
}

/** Each state's clock (a listing closes on its own state's time) and the name we give it ("Perth time"). */
export const TZ: Record<string, string> = { QLD: "Australia/Brisbane", NSW: "Australia/Sydney", ACT: "Australia/Sydney", VIC: "Australia/Melbourne",
  TAS: "Australia/Hobart", SA: "Australia/Adelaide", NT: "Australia/Darwin", WA: "Australia/Perth" };
export const ZONE: Record<string, string> = { QLD: "Brisbane", NSW: "Sydney", ACT: "Canberra", VIC: "Melbourne", TAS: "Hobart", SA: "Adelaide", NT: "Darwin", WA: "Perth" };
const tzOf = (state: string | null | undefined) => TZ[String(state || "").toUpperCase()] || TZ.QLD;
const zoneOf = (state: string | null | undefined) => ZONE[String(state || "").toUpperCase()] || ZONE.QLD;

/** The day of a date in a time zone, as YYYY-MM-DD. */
function dayIn(d: Date, tz: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return p.slice(0, 10);
}

/** When a listing closes if it goes live at `start` (listing_close_at(), to the minute). */
export function closeAt(start: Date, days: number | null | undefined, hour: number | null | undefined, state: string | null | undefined): Date {
  const tz = tzOf(state);
  const d = Math.min(Math.max(Math.trunc(Number(days ?? DEFAULT_RUN_DAYS)) || DEFAULT_RUN_DAYS, RUN_DAYS_MIN), RUN_DAYS_MAX);
  const h = Math.min(Math.max(Math.trunc(Number(hour ?? DEFAULT_END_HOUR)), 0), 23);
  const [y, m, dd] = dayIn(start, tz).split("-").map(Number);
  // the wall-clock time we want, then the zone's offset at that moment (twice, for a daylight-saving change)
  const want = Date.UTC(y, m - 1, dd + d, h, 0, 0);
  const offset = (t: number) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(t)).reduce<Record<string, number>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: Number(x.value) }), {});
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  let t = want - offset(want);
  t = want - offset(t);
  if (t < start.getTime() + 24 * 3600 * 1000) t += 24 * 3600 * 1000;
  return new Date(t);
}

/** "Monday 21 December at 7pm Brisbane time": when it closes, on the vehicle's own clock. */
export function closeLabel(when: Date | string, state: string | null | undefined): string {
  const d = typeof when === "string" ? new Date(when) : when;
  const tz = tzOf(state);
  const day = new Intl.DateTimeFormat("en-AU", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(d).replace(",", "");
  const t = new Intl.DateTimeFormat("en-AU", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(d).replace(":00", "").replace(" ", "").toLowerCase();
  return `${day} at ${t} ${zoneOf(state)} time`;
}

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ordinal = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

/** A moment on the listing's own clock, the way the reference site's listing says its close: "Fri 18th Dec, 7:00pm Brisbane time".
 *  The names are fixed, never the system's (no "Sept"). A Fixed Price Offer's end is said the same way (migration 131:
 *  fixed_offer_when() in the database). */
export function onClock(when: Date | string, state: string | null | undefined): string {
  const d = typeof when === "string" ? new Date(when) : when;
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tzOf(state), hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
    .formatToParts(d).reduce<Record<string, number>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: Number(x.value) }), {});
  const h = p.hour % 24;
  const weekday = DAY_SHORT[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()];
  return `${weekday} ${p.day}${ordinal(p.day)} ${MONTH_SHORT[p.month - 1]}, ${((h + 11) % 12) + 1}:${String(p.minute).padStart(2, "0")}${h < 12 ? "am" : "pm"} ${zoneOf(state)} time`;
}

/** When it closes, the way the reference site's listing says it ("Closes: Sat 2nd Jan, 9:19pm"), on the listing's own clock:
 *  "Closes: Fri 18th Dec, 7:00pm Brisbane time". */
export const closesLine = (when: Date | string, state: string | null | undefined): string => `Closes: ${onClock(when, state)}`;

/** The seller's choice, in a line: "Runs 14 days, closing at 7pm". */
export const runLine = (days: number | null | undefined, hour: number | null | undefined) =>
  `Runs ${Number(days) || DEFAULT_RUN_DAYS} days, closing at ${hourLabel(hour ?? DEFAULT_END_HOUR)}`;

/** What a plan is, in a line for receipts and the dashboard: "Premium", "Basic + Highlight + Home page". */
export function planName(plan: { package?: unknown; extras?: unknown }): string {
  const p = cleanPlan(plan);
  return [PACKAGES[p.package].name, ...p.extras.map((e) => EXTRAS[e].name)].join(" + ");
}

/** The free relist, and an asking price's own run and renewal, as the seller is told them (relist_seller_text() and
 *  lot_classified_ended() in the database say the same); the apps fill the blanks. */
export const RELIST_WORDS = {
  free: "If it doesn't sell, list it again free within {days} days of when it first went live.",
  renew: "It runs {run} days. If it's still for sale after that, renew it free on Basic within {window} days: it runs another {days} days.",
};
export const freeRelistLine = (days: number) => RELIST_WORDS.free.replace("{days}", String(days));

/** The cheapest way to list a vehicle: Basic, in the lowest price band, by auction or with an asking price. */
export const listingFrom = (s?: SellingPrices) => Math.min(packagePrice("basic", 0, s), packagePrice("basic", CLASSIFIED_BAND, s));

export const renewLine = (s?: SellingPrices) =>
  RELIST_WORDS.renew.replace("{run}", String(classifiedDays(s))).replace("{window}", String(renewWindowDays(s))).replace("{days}", String(renewDays(s)));

/** Checks the seller's own choices before they're sent (seller_listing_options() checks them again). */
export function optionsProblem(o: { run_days?: unknown; end_hour?: unknown; subtitle?: unknown }): string | null {
  const d = o.run_days == null || o.run_days === "" ? null : Number(o.run_days);
  if (d != null && (!Number.isInteger(d) || d < RUN_DAYS_MIN || d > RUN_DAYS_MAX)) return `An auction runs from ${RUN_DAYS_MIN} to ${RUN_DAYS_MAX} days.`;
  const h = o.end_hour == null || o.end_hour === "" ? null : Number(o.end_hour);
  if (h != null && (!Number.isInteger(h) || h < 0 || h > 23)) return "Choose the hour it closes.";
  const sub = String(o.subtitle ?? "").replace(/\s+/g, " ").trim();
  if (sub.length > SUBTITLE_MAX) return `A subtitle is up to ${SUBTITLE_MAX} characters.`;
  if (/(@|https?:\/\/|www\.|\.com\b|\.au\b)/i.test(sub) || /\d{8,}/.test(sub.replace(/[\s().+-]/g, ""))) {
    return "A subtitle can't include a phone number, email or website. Buyers contact you through Tyrebiter.";
  }
  // the reference site's word rules (migration 112): no word over 20 characters, no "<" or ">"
  if (hasLongWord(sub)) return LISTING_WORDS.subtitleWord;
  if (hasSubtitleMarks(sub)) return LISTING_WORDS.subtitleMarks;
  return null;
}

/** The prices in words, for the terms and Help: "Basic $19, $39 or $49; Standard …; Premium …" (a price with cents shows them). */
export function pricesText(s?: SellingPrices): string {
  const list = (k: PackageKey) => { const p = [0, 1, 2].map((b) => moneyAuto(packagePrice(k, b, s))); return `${p[0]}, ${p[1]} or ${p[2]}`; };
  const [lo, hi] = bands(s);
  return `Basic ${list("basic")}; Standard ${list("standard")}; Premium ${list("premium")} (for a vehicle under ${money(lo)}, from ${money(lo)} to ${money(hi - 1)}, and from ${money(hi)}, going by the reserve, or the Buy Now price if there's no reserve)`;
}

/** An asking price's prices in words: "Basic $9, $29 or $39; Standard …; Premium …" (by the asking price). */
export function askingPricesText(s?: SellingPrices): string {
  const list = (k: PackageKey) => { const p = [0, 1, 2].map((b) => moneyAuto(packagePrice(k, CLASSIFIED_BAND + b, s))); return `${p[0]}, ${p[1]} or ${p[2]}`; };
  const [lo, hi] = bands(s);
  return `Basic ${list("basic")}; Standard ${list("standard")}; Premium ${list("premium")} (for an asking price under ${money(lo)}, from ${money(lo)} to ${money(hi - 1)}, and from ${money(hi)})`;
}

/** The extras in words: "a subtitle on the search card $5, a highlighted card $9 and a spot on the home page $29". */
export function extrasText(s?: SellingPrices): string {
  return `a subtitle on the search card ${moneyAuto(extraPrice("subtitle", s))}, a highlighted card ${moneyAuto(extraPrice("highlight", s))} and a spot on the home page ${moneyAuto(extraPrice("feature", s))}`;
}
