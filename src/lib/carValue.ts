// Value my car (migration 161; register section 115), the way the reference site does it: what one's worth, as the lower,
// middle and higher prices of ones like it, whether you're selling yours or thinking of buying one, and what to do next.
// Ours is for a car, ute or van, a motorbike, a truck, a caravan or a boat, two ways:
//   * by make, model, year and kilometres, from what's sold on Tyrebiter in the last 12 months. The database works it out
//     (car_value(), which is Start a listing's own price guide, so the two always agree); never from fewer than 5 like it.
//   * by number plate, from an outside valuer, once one's connected and our team has said what each costs us and the most
//     to spend in a month (plate_value_start()): for members who are authenticated, a few each.
// These are its words and how the website and both apps say it (valueView() and plateView(), held to the apps by app.json's
// cases). Pure.
import { CAT } from "./categories.ts";
import { moneyAuto } from "./format.ts";
import { recordDay } from "./background.ts";
import { PRICE_GUIDE_LIMITS } from "./priceGuide.ts";
import { makesFor, modelsFor } from "./vehicles.ts";

/** The database's value_limits(), word for word: what the night's sums need (sales, models, perModel), how many models it
 *  prices before it's in the menus (shown), a member's number plates (plates) in so many days (plateDays), within how many
 *  kilometres an answer is said again (plateKm), how long the record of one is kept (keepDays), and how long the valuer has
 *  to answer (waitSeconds). */
export const VALUE_LIMITS = { sales: 60, models: 12, perModel: 3, shown: 20, plates: 3, plateDays: 30, plateKm: 5000, keepDays: 730, waitSeconds: 15 } as const;

/** What it prices (value_categories()): those whose make, model and year say most of what one's worth. */
export const VALUE_CATEGORIES = ["cars", "motorbikes", "trucks", "caravans", "boats"] as const;
export type ValueCategory = (typeof VALUE_CATEGORIES)[number];

export const VALUE_PAGE = {
  /** in the menus, and the apps' title */
  name: "Value my car",
  /** "What's your car worth?": the last word on its own, for the website's heading */
  title: "What's your {kind}",
  worth: "worth?",
  /** its title for search engines */
  meta: "Value my car: what's it worth?",
  /** for search engines (70 to 160 characters) */
  description: "What's your car, motorbike, truck, caravan or boat worth? See what ones like it have sold for, by make, model, year and kilometres. It's free.",
  lede: "See what ones like it have sold for on Tyrebiter. It's free, and you don't need to log in.",
  why: "Are you selling or buying?",
  selling: "I'm selling",
  buying: "I'm buying",
  what: "What is it?",
  /** each kind's name to choose from */
  kinds: { cars: "Car, ute or van", motorbikes: "Motorbike", trucks: "Truck", caravans: "Caravan or motorhome", boats: "Boat" } as Record<ValueCategory, string>,
  make: "Make",
  model: "Model",
  year: "Year",
  km: "Kilometres",
  kmHint: "A guess is fine. Leave it out if you don't know.",
  go: "See what it's worth",
  need: "Choose its make, model and year.",
  loading: "Looking at what's sold…",
  failed: "We couldn't work that out just now. Try again in a minute.",
  off: "Value my car isn't available right now.",

  // ---------- what it's worth ----------
  low: "Lower",
  mid: "Middle price",
  high: "Higher",
  half: "About half of those like it sold for between {low} and {high}.",
  /** where the figures come from: {n} sales, "Toyota HiLux", the years, and the kilometres */
  fromSold: "Worked out from {n} sold on Tyrebiter in the last 12 months: {what}, {from} to {to}{km}.",
  kmNear: ", with about the same kilometres",
  moved: { both: "Each price is adjusted to {year} and {km} km first, from how age and kilometres have changed prices in our own sales.", year: "Each price is adjusted to {year} first, from how age has changed prices in our own sales." },
  none: "None like it have sold on Tyrebiter in the last 12 months, so we can't say what it's worth yet.",
  one: "Only one like it has sold on Tyrebiter in the last 12 months. We say what it's worth once {least} have.",
  few: "Only {n} like it have sold on Tyrebiter in the last 12 months. We say what it's worth once {least} have.",
  forSale: "{n} like it are for sale now, about half of them for {low} to {high}.",
  asking: "That's what their sellers are asking, which is often more than one sells for.",

  // ---------- what changes it, and what it isn't ----------
  changes: "What changes it",
  more: "Worth more with",
  moreList: ["Its full service history", "Nothing that needs fixing", "Extras people look for", "Few owners"],
  less: "Worth less with",
  lessList: ["Damage, rust or faults", "Gaps in its service history", "A past write-off", "Registration that's about to run out"],
  isnt: "It's an estimate, not a valuation: it can't see its condition, its history, which version it is or what's been added. Don't rely on it for insurance, finance, tax or a settlement.",

  // ---------- what next ----------
  sellTitle: "Selling it",
  sellLine: "Start a listing with these details filled in. Run an auction with a secret reserve, or set an asking price.",
  sellGo: "Start a listing",
  fees: "What it costs to sell",
  buyTitle: "Buying one",
  buyLine: "See what's for sale, and have one checked before you pay for it.",
  buyGo: "See ones like it for sale",
  closed: "See what they sold for",
  inspect: "Book an inspection",
  report: "Buy a history report",
} as const;

/** Valuing by number plate. */
export const VALUE_PLATE = {
  /** the two ways, beside each other */
  byDetails: "Make and model",
  byPlate: "Number plate",
  /** in place of the page's own lede while it's chosen: this way needs a member, and its prices aren't ours */
  lede: "Find out what it is and what it's worth, from prices across Australia. It's free for members who are authenticated.",
  plate: "Number plate",
  state: "State it's registered in",
  go: "Value this number plate",
  loading: "Looking it up…",
  logIn: "Log in to value it by its number plate",
  topUp: "Valuing by number plate is for members who are authenticated: top up your balance with {min} or more first.",
  topUpGo: "Get authenticated",
  few: "You can value {plates} number plates in {days} days.",
  kept: "We look the plate up to find out what it is and what it's worth, and delete it after {days} days.",
  /** where the figures come from */
  from: "Worked out from prices across Australia{km}.",
  km: ", for one with {km} km",
  said: "We looked it up on {day}.",
  isnt: "It's an estimate, not a valuation: it can't see its condition, its history or what's been added. Don't rely on it for insurance, finance, tax or a settlement.",
} as const;

/** What the API answers when a plate can't be valued (the database's own refusals, 'car_value:', come through in its words). */
export const VALUE_SAID = {
  unknown: "We couldn't find that number plate. Check it and its state, or use its make and model.",
  failed: "The records didn't answer just now, and it hasn't used one of yours. Try again in a few minutes, or use its make and model.",
  many: "You've tried a lot of number plates. Try again in an hour.",
} as const;

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);
const count = (n: number) => Math.round(n).toLocaleString("en-AU");

/** One to value: the kind of thing, and its make, model, year and kilometres as they were chosen or typed ("" until they are). */
export interface ValueAsk { cat: ValueCategory; make: string; model: string; year: string; km: string; buying: boolean }
export const VALUE_BLANK: ValueAsk = { cat: "cars", make: "", model: "", year: "", km: "", buying: false };

/** The makes offered for a kind, A to Z (a ute and a van are cars), and a make's models in the order it's known for. */
export const valueMakes = (cat: ValueCategory): string[] => [...(cat === "cars" ? new Set([...makesFor("cars"), ...makesFor("utes"), ...makesFor("vans")]) : makesFor(cat))].sort((a, b) => a.localeCompare(b, "en"));
export const valueModels = (make: string, cat: ValueCategory): string[] => {
  if (!make || !valueMakes(cat).includes(make)) return [];
  return [...new Set((cat === "cars" ? ["cars", "utes", "vans"] : [cat]).flatMap((c) => (makesFor(c).includes(make) ? modelsFor(make, c) : [])))];
};
/** The years offered: next year's (a new one, already sold as it) back to 1960. */
export const valueYears = (now: number = new Date().getFullYear()): number[] => Array.from({ length: now + 1 - 1960 + 1 }, (_, i) => now + 1 - i);
/** Whether a kind is measured in kilometres (a caravan and a boat aren't). */
export const valueHasKm = (cat: ValueCategory): boolean => CAT[cat].usage === "km";

/** What an address asks for (?cat=&make=&model=&year=&km=&for=buying), each only when it's one we know: any case, and
 *  kilometres however they're written. */
export function askFrom(get: (key: string) => string | null | undefined, now?: number): ValueAsk {
  const cat = VALUE_CATEGORIES.find((c) => c === get("cat")) ?? "cars";
  const same = (list: string[], v: string | null | undefined) => list.find((x) => x.toLowerCase() === String(v ?? "").trim().toLowerCase()) ?? "";
  const make = same(valueMakes(cat), get("make")), year = String(get("year") ?? "").trim();
  return {
    cat, make, model: make ? same(valueModels(make, cat), get("model")) : "", year: /^\d{4}$/.test(year) && valueYears(now).includes(Number(year)) ? year : "",
    km: valueHasKm(cat) ? cleanKm(get("km")) : "", buying: get("for") === "buying",
  };
}
/** Kilometres as they're sent: the numbers alone, up to six of them ("84,000 km" is 84000). */
export const cleanKm = (v: string | null | undefined): string => { const d = String(v ?? "").replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""); return d.length <= 6 ? d : ""; };
/** The address for valuing one of a make and model (their own page links to it): null for one it doesn't price. */
export function valueParamsFor(make: string, model: string): Record<string, string> | null {
  const cat = VALUE_CATEGORIES.find((c) => valueModels(make, c).includes(model));
  return cat ? askParams({ ...VALUE_BLANK, cat, make, model }) : null;
}
/** Whether it says enough to be valued. */
export const askReady = (a: ValueAsk): boolean => !!(a.make && a.model && a.year);
/** The address for it, only what's been given. */
export function askParams(a: ValueAsk): Record<string, string> {
  const out: Record<string, string> = {};
  if (a.cat !== "cars") out.cat = a.cat;
  for (const k of ["make", "model", "year", "km"] as const) if (a[k]) out[k] = a[k];
  if (a.buying) out.for = "buying";
  return out;
}
/** What's being sold, to start a listing with: its make, model, year and kilometres, and its version when a number plate said. */
export interface ValueStart { make: string; model: string; year: string; km: string; variant?: string | null }
/** Start a listing with its details filled in (/sell/new?title=2018+Toyota+HiLux&make=…): its title says which category it could
 *  go in (register section 105), which the seller still chooses. */
export function startParams(a: ValueStart): Record<string, string> {
  const title = [a.year, a.make, a.model, a.variant].filter(Boolean).join(" ").slice(0, 80);
  return { title, ...Object.fromEntries((["make", "model", "variant", "year", "km"] as const).filter((k) => a[k]).map((k) => [k, String(a[k])])) };
}
/** Those details as Start a listing's form has them, from its address: typed text like any other, so each is checked as it's saved.
 *  Null when the address has none. */
export function startForm(get: (key: string) => string | null | undefined): { title: string; make: string; model: string; variant: string; year: string; odometer: string } | null {
  const text = (k: string, most: number) => String(get(k) ?? "").replace(/\s+/g, " ").trim().slice(0, most), year = text("year", 4);
  const f = { title: text("title", 80), make: text("make", 40), model: text("model", 60), variant: text("variant", 60), year: /^\d{4}$/.test(year) ? year : "", odometer: cleanKm(get("km")) };
  return f.title || f.make ? f : null;
}
/** "What's your motorbike", for the heading. */
export const valueTitle = (cat: ValueCategory): string => fill(VALUE_PAGE.title, { kind: CAT[cat].one });
/** What's being valued: "2018 Toyota HiLux, 84,000 km". */
export const valueWhat = (a: Pick<ValueAsk, "make" | "model" | "year" | "km">): string => [a.year, a.make, a.model].filter(Boolean).join(" ") + (a.km ? `, ${count(Number(a.km))} km` : "");

/** What the API answers (car_value(), with the searches to look at them). */
export interface CarValue {
  /** why there's none: not one of the kinds it prices, or its make, model or year is missing */
  why?: "category" | "details" | null;
  /** how ones like it were found: near its year and kilometres, or within more years */
  how?: "near" | "model" | null;
  /** how many had sold, even when that's too few for a price */
  found?: number;
  /** whether each price was moved to its year first, or its year and kilometres */
  moved?: "both" | "year" | null;
  sold?: { n: number; low: number; mid: number; high: number } | null;
  for_sale?: { n: number; low: number; high: number } | null;
  search?: string | null;
  closed?: string | null;
}
/** The three prices, and what's said under them; or why there's no price. */
export interface ValueView { prices: { low: string; mid: string; high: string } | null; lines: string[] }

/**
 * What it says it's worth: the three prices with where they come from, or how many have sold when that's too few; and
 * what ones like it are for sale for now. `now` is the year (a price for a new one says "to 2026", not later).
 */
export function valueView(v: CarValue, ask: ValueAsk, now: number = new Date().getFullYear()): ValueView {
  const lines: string[] = [];
  if (v.sold) {
    const years = v.how === "near" ? PRICE_GUIDE_LIMITS.yearsNear : PRICE_GUIDE_LIMITS.yearsWide, year = Number(ask.year);
    lines.push(fill(VALUE_PAGE.half, { low: moneyAuto(v.sold.low), high: moneyAuto(v.sold.high) }));
    lines.push(fill(VALUE_PAGE.fromSold, { n: count(v.sold.n), what: `${ask.make} ${ask.model}`, from: String(year - years), to: String(Math.max(year, Math.min(year + years, now))), km: v.how === "near" && ask.km ? VALUE_PAGE.kmNear : "" }));
    if (v.moved && (v.moved === "year" || ask.km)) lines.push(fill(VALUE_PAGE.moved[v.moved], { year: ask.year, km: count(Number(ask.km)) }));
  } else {
    const n = v.found ?? 0;
    lines.push(n === 0 ? VALUE_PAGE.none : fill(n === 1 ? VALUE_PAGE.one : VALUE_PAGE.few, { n: count(n), least: String(PRICE_GUIDE_LIMITS.least) }));
  }
  if (v.for_sale) {
    lines.push(fill(VALUE_PAGE.forSale, { n: count(v.for_sale.n), low: moneyAuto(v.for_sale.low), high: moneyAuto(v.for_sale.high) }) + (v.sold ? "" : ` ${VALUE_PAGE.asking}`));
  }
  return { prices: v.sold ? { low: moneyAuto(v.sold.low), mid: moneyAuto(v.sold.mid), high: moneyAuto(v.sold.high) } : null, lines };
}
/** Where the middle price sits between the lower and the higher, from 0 to 100, for the line they're drawn on (never right at an
 *  end, where it couldn't be seen). */
export const valueMark = (p: { low: number; mid: number; high: number }): number => (p.high > p.low ? Math.min(92, Math.max(8, Math.round(((p.mid - p.low) / (p.high - p.low)) * 100))) : 50);

/** A number plate's answer (plate_value_doc(), with how our own lists name it, for Start a listing). */
export interface PlateValue {
  id: string; at: string; km: number | null; again?: boolean;
  make: string; model: string; variant?: string | null; year?: number | null; low: number; mid: number; high: number;
  list?: { cat: string; make: string | null; model: string | null } | null;
}
/** "2018 Toyota HiLux SR5", its three prices, and where they come from. */
export function plateView(v: PlateValue): ValueView & { what: string } {
  return {
    what: [v.year, v.make, v.model, v.variant].filter(Boolean).join(" "),
    prices: { low: moneyAuto(v.low), mid: moneyAuto(v.mid), high: moneyAuto(v.high) },
    lines: [fill(VALUE_PLATE.from, { km: v.km != null ? fill(VALUE_PLATE.km, { km: count(v.km) }) : "" }) + (v.again ? ` ${fill(VALUE_PLATE.said, { day: recordDay(v.at) })}` : "")],
  };
}
/** What a member's told before they type one: how many they have, and what we do with it. */
export const plateNotes = (): string[] => [fill(VALUE_PLATE.few, { plates: String(VALUE_LIMITS.plates), days: String(VALUE_LIMITS.plateDays) }), fill(VALUE_PLATE.kept, { days: String(VALUE_LIMITS.plateDays) })];
export const plateTopUp = (min: number): string => fill(VALUE_PLATE.topUp, { min: moneyAuto(min) });
