// Safety and fuel ratings on a car's listing (migration 158; docs/legal-basis.md, section 112): what the reference site shows
// on every car (its safety rating out of five stars, fuel use, a yearly fuel cost and carbon emissions), from Australia's
// sources. Pure and import-free: both apps have the same words and rules through shared.json, held by exported cases.
//
//   * Safety: the Used Car Safety Ratings (Transport for NSW's open data, the 2021 update). A rating is one generation of a
//     model, so what's shown says which years it's for, and a car that could be either of two shows both.
//   * Fuel: the Green Vehicle Guide's figures, once it's connected; the yearly cost is ours, from our team's prices.

/** rating_limits() in the database: how far apart a model's fuel figures can be and still be shown, and what our team can set. */
export const RATING_LIMITS = { spread: 1.3, engine: 60, kmLow: 1000, kmHigh: 60000, priceHigh: 9.99, noteMin: 5, noteMax: 300, unrated: 20 } as const;
/** rating_grades() in the database: what a year's fuel is worked out on, each with our team's price. */
export const RATING_GRADES: [string, string][] = [["91", "Unleaded 91"], ["95", "Premium 95"], ["98", "Premium 98"], ["diesel", "Diesel"], ["lpg", "LPG"], ["electric", "Electricity"]];

/** One model a listing could be, as lot_ratings() gives it: stars from 1 to 5, or null where it isn't rated. */
export interface SafetyModel {
  name: string; series?: string | null; from: number; to: number; overall?: number | null; driver?: number | null; others?: number | null; avoid?: number | null; group?: string | null; pick?: boolean;
}
export interface CarSafety { edition: number; year: number; model?: string | null; models: SafetyModel[] }
/** Each from the least it could be to the most. */
export interface CarFuel {
  litres?: [number, number]; kwh?: [number, number]; co2?: [number, number]; range?: [number, number]; grade?: string; price?: number; km_year?: number; cost?: [number, number];
}
/** What a car's listing carries (lot_ratings()): null for anything that isn't a car. */
export interface CarRatings { safety?: CarSafety | null; fuel?: CarFuel | null }

export const CAR_RATINGS = {
  safety: "Safety rating", fuel: "Fuel use", both: "Safety and fuel",
  /** a listing's own words for what's rated, and for which years */
  of: "{name}, {from} to {to}",
  overall: "{n} out of 5 overall",
  driver: "{n} out of 5 for protecting its driver",
  others: "{n} out of 5 for protecting other people",
  avoid: "{n} out of 5 for avoiding a crash",
  avoidGroup: "{n} out of 5 for avoiding a crash, against other {group}",
  two: "More than one {model} was sold in {year}, and they're rated differently. Ask the seller which this one is.",
  pick: "The {edition} edition names it one of its Safer Picks.",
  foot: "Used Car Safety Ratings, {edition} edition: stars worked out from real crashes in Australia and New Zealand. They're for this model as it was built, not this car's condition.",
  /** not in the ratings: a car from ANCAP's years (it began in 1993) may have its rating from when it was new */
  none: "This one isn't in the Used Car Safety Ratings, {edition} edition. It may have an ANCAP safety rating from when it was new.",
  latest: "Check the latest ratings ›", latestHref: "https://howsafeisyourcar.com.au/",
  ancap: "Look it up at ANCAP ›", ancapHref: "https://www.ancap.com.au/safety-ratings", ancapFrom: 1993,
  about: "About these ratings ›", aboutHref: "/help#h-ratings",
  /** fuel */
  litres: "{n} litres every 100 km", kwh: "{n} kWh every 100 km",
  cost: "About {cost} of fuel a year", costElectric: "About {cost} of electricity a year",
  costWhy: "if it's driven {km} km a year, at {price} a litre", costWhyElectric: "if it's driven {km} km a year, at {price} a kWh",
  co2: "{n} g of CO2 a kilometre", range: "Up to {n} km on a full charge when it was new",
  fuelFoot: "From the Australian Government's Green Vehicle Guide, for this model when it was new. What it uses on the road depends on how and where it's driven.",
  to: "{a} to {b}",
  /** compare, side by side */
  outOf: "{n} out of 5", notRated: "Not rated",
} as const;

/** What each size of car is called, in "against other small cars". */
export const RATING_GROUPS: Record<string, string> = {
  Light: "light cars", Small: "small cars", Medium: "medium cars", Large: "large cars", "SUV - Small": "small SUVs", "SUV - Medium": "medium SUVs", "SUV - Large": "large SUVs",
  "People Mover": "people movers", "Commercial - Ute": "utes", "Commercial - Van": "vans",
};

const fill = (text: string, blanks: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (all, k: string) => (k in blanks ? String(blanks[k]) : all));
const num = (n: number, places = 0) => n.toLocaleString("en-AU", { minimumFractionDigits: places, maximumFractionDigits: places });
const between = (r: [number, number], show: (n: number) => string) => (show(r[0]) === show(r[1]) ? show(r[0]) : fill(CAR_RATINGS.to, { a: show(r[0]), b: show(r[1]) }));

/** A line of the safety rating: its stars, and what they're for. */
export interface StarLine { stars: number; line: string }
export interface SafetyView {
  /** which model and years it's for ("Toyota Corolla, 2007 to 2013"); null when there's more than one, or none */
  of: string | null;
  lead: string | null; lines: StarLine[]; pick: string | null; foot: string; link: string; href: string;
}
export interface FuelView { lines: string[]; foot: string }
export interface RatingsView { title: string; safety: SafetyView | null; fuel: FuelView | null }

const headline = (m: SafetyModel) => m.overall ?? m.driver ?? 0;
const headLine = (m: SafetyModel) => fill(m.overall ? CAR_RATINGS.overall : CAR_RATINGS.driver, { n: headline(m) });
const nameOf = (m: SafetyModel) => (m.series ? `${m.name} ${m.series}` : m.name);
const ofModel = (m: SafetyModel) => fill(CAR_RATINGS.of, { name: nameOf(m), from: m.from, to: m.to });

/** Generations with the same stars are one answer ("Mitsubishi Lancer CE/CG/CH, 1996 to 2007"): from the first year of any to
 *  the last, with only what they share. */
function together(models: SafetyModel[]): SafetyModel | null {
  const [a, ...rest] = models;
  if (!a || rest.some((m) => headline(m) !== headline(a) || !!m.overall !== !!a.overall)) return null;
  const same = <K extends "driver" | "others" | "avoid" | "group">(k: K) => (rest.every((m) => (m[k] ?? null) === (a[k] ?? null)) ? a[k] ?? null : null);
  const one = rest.every((m) => m.name === a.name);
  return {
    name: one ? a.name : [...new Set(models.map(nameOf))].join(" / "),
    series: one && models.every((m) => m.series) ? [...new Set(models.map((m) => m.series))].join("/") : null,
    from: Math.min(...models.map((m) => m.from)), to: Math.max(...models.map((m) => m.to)), overall: a.overall ?? null,
    driver: same("driver"), others: same("others"), avoid: same("avoid"), group: same("group"), pick: models.every((m) => m.pick === true),
  };
}

export function safetyView(s: CarSafety | null | undefined): SafetyView | null {
  if (!s) return null;
  const foot = fill(CAR_RATINGS.foot, { edition: s.edition });
  if (!s.models.length) {
    return s.year >= CAR_RATINGS.ancapFrom ? { of: null, lead: fill(CAR_RATINGS.none, { edition: s.edition }), lines: [], pick: null, foot: "", link: CAR_RATINGS.ancap, href: CAR_RATINGS.ancapHref } : null;
  }
  const one = together(s.models);
  if (!one) {
    return {
      of: null, lead: fill(CAR_RATINGS.two, { model: s.model || s.models[0].name, year: s.year }),
      lines: s.models.map((m) => ({ stars: headline(m), line: `${ofModel(m)}: ${headLine(m)}` })), pick: null, foot, link: CAR_RATINGS.latest, href: CAR_RATINGS.latestHref,
    };
  }
  const lines: StarLine[] = [{ stars: headline(one), line: headLine(one) }];
  if (one.overall && one.driver) lines.push({ stars: one.driver, line: fill(CAR_RATINGS.driver, { n: one.driver }) });
  if (one.others) lines.push({ stars: one.others, line: fill(CAR_RATINGS.others, { n: one.others }) });
  if (one.avoid) {
    const group = RATING_GROUPS[one.group || ""];
    lines.push({ stars: one.avoid, line: fill(group ? CAR_RATINGS.avoidGroup : CAR_RATINGS.avoid, { n: one.avoid, group: group || "" }) });
  }
  return { of: ofModel(one), lead: null, lines, pick: one.pick ? fill(CAR_RATINGS.pick, { edition: s.edition }) : null, foot, link: CAR_RATINGS.latest, href: CAR_RATINGS.latestHref };
}

export function fuelView(f: CarFuel | null | undefined): FuelView | null {
  if (!f || (!f.litres && !f.kwh)) return null;
  const lines: string[] = [];
  if (f.litres) lines.push(fill(CAR_RATINGS.litres, { n: between(f.litres, (n) => num(n, 1)) }));
  if (f.kwh) lines.push(fill(CAR_RATINGS.kwh, { n: between(f.kwh, (n) => num(n, 1)) }));
  if (f.cost && f.price && f.km_year) {
    const electric = !f.litres;
    lines.push(`${fill(electric ? CAR_RATINGS.costElectric : CAR_RATINGS.cost, { cost: between(f.cost, (n) => `$${num(n)}`) })}, ${
      fill(electric ? CAR_RATINGS.costWhyElectric : CAR_RATINGS.costWhy, { km: num(f.km_year), price: `$${num(f.price, 2)}` })}`);
  }
  if (f.co2) lines.push(fill(CAR_RATINGS.co2, { n: between(f.co2, (n) => num(n)) }));
  if (f.range) lines.push(fill(CAR_RATINGS.range, { n: num(f.range[1]) }));
  return { lines, foot: CAR_RATINGS.fuelFoot };
}

/** A car's ratings as its listing shows them, or null when there's nothing to say. */
export function ratingsView(r: CarRatings | null | undefined): RatingsView | null {
  const safety = safetyView(r?.safety);
  const fuel = fuelView(r?.fuel);
  if (!safety && !fuel) return null;
  return { title: safety && fuel ? CAR_RATINGS.both : safety ? CAR_RATINGS.safety : CAR_RATINGS.fuel, safety, fuel };
}

/** A listing's safety rating in words, side by side with others (Compare): "3 out of 5", "2 to 4 out of 5" or "Not rated". */
export function safetyCell(l: { safety?: number | null; safety_top?: number | null }): string {
  if (!l.safety) return CAR_RATINGS.notRated;
  return fill(CAR_RATINGS.outOf, { n: between([l.safety, l.safety_top || l.safety], (n) => num(n)) });
}
