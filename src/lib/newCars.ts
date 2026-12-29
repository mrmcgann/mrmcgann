// The New Car Showroom (migration 168; register section 122). The reference site's is a publisher's own site: every make and
// model on sale new, with its versions, prices and reviews. Ours is made from what's here: every new car and demonstrator a
// business lists (newOrUsed.ts), gathered by make and model, beside who's authorised to sell that make, what there is to
// read about it, and used ones. A data company's versions and drive-away prices go beside them once there's one. Or our
// team can point the menu at a partner's own showroom, as the reference site does.
// Pure: the pages' words and sums, the website's, the API's and both apps' (shared.json); tests/unit/newcars.test.mjs.

import { moneyAuto } from "./format.ts";

export const SHOWROOM = "/new-cars";
export const showroomHref = (make?: string | null, model?: string | null): string => [SHOWROOM, make, make && model].filter(Boolean).join("/");

export interface ShowroomMake { make: string; slug: string; models: number; new: number; demo: number }
/** `from`: the cheapest version's drive-away price in `state`; `here_from`: the least one listed here asks. */
export interface ShowroomModel { model: string; slug: string; kind?: string; year?: number; new: number; demo: number; here_from?: number; from?: number; state?: string; picture_url?: string | null }
/** A version of a model, as a data company has it: what it doesn't say isn't there. */
export interface NewCarVersion {
  name: string; price?: number; engine?: string; fuel?: string; trans?: string; drive?: string; power_kw?: number; torque_nm?: number;
  litres?: number; kwh?: number; co2?: number; range_km?: number; seats?: number; tow_kg?: number; warranty?: string;
}
export interface NewCarVersions { year: number; state?: string; source: string; at: string; rows: NewCarVersion[] }

export const SHOWROOM_PAGE = {
  title: "New Car Showroom",
  lede: "New cars, utes and vans for sale from businesses around Australia, and the demonstrators they've been lending out for test drives.",
  description: "New cars, utes and vans for sale in Australia, and dealers' demonstrators, by make and model.",
  makes: "Choose a make", latest: "Just listed", kinds: "New cars by type", allNew: "See every new car", allDemo: "See every demonstrator",
  /** a make's page, and a model's */
  makeTitle: "New {make}", makeLede: "Every new {make} and demonstrator for sale here, from businesses around Australia.",
  modelTitle: "New {name}", modelLede: "Every new {name} and demonstrator for sale here, from businesses around Australia.",
  models: "Models", forSale: "For sale now", none: "None for sale here right now.", noneLine: "Save the search and we'll tell you when one's listed.",
  save: "Tell me when one's listed", used: "Used {name} for sale", dealers: "Who's authorised to sell {make}", dealersNote: "Our team has checked each one with {make}.", dealersAll: "See every {make} dealer",
  /** what's here, on a card */
  isNew: "{n} new", isDemo: "{n} demonstrators", isDemoOne: "1 demonstrator", nothing: "None here right now",
  hereFrom: "From {price} here", from: "From {price} drive-away in {state}", oneModel: "1 model", manyModels: "{n} models",
  /** a data company's versions */
  versions: "Versions and prices", version: "Version", price: "Drive-away price", noPrice: "Ask the dealer",
  /** under them: the price is the whole price, for somebody somewhere, on a day; the dealer's is what's paid */
  priceNote: "Drive-away prices are for a private buyer in {place}, from {source} on {day}. They're the whole price there, on-road costs included. Yours depends on where you live and what you choose, and the dealer's price is the one you pay.",
  factsNote: "From {source}, {day}. The version for sale may differ, so check with the dealer.",
  /** from a make's or model's own page, to its place in the showroom */
  fromMakes: "New {name} and demonstrators",
  about: "What's a demonstrator?", aboutHref: "/help#h-new-cars",
  /** while the menus open a partner's showroom instead */
  partnerLede: "Our New Car Showroom is {name}'s, on their own website: every make and model on sale new, with their reviews.", partnerGo: "Open {name}'s showroom",
  partner: "Opens {name}'s website", missing: "There's nothing new of that make or model here right now.", missingBack: "See what's in the showroom",
};
const fill = (s: string, blanks: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k) => (k in blanks ? String(blanks[k]) : m));
export const fillShowroom = fill;

/** What's here of a make or model: "3 new, 1 demonstrator". */
export function hereLine(x: { new: number; demo: number }): string {
  const W = SHOWROOM_PAGE;
  const bits = [x.new > 0 && fill(W.isNew, { n: x.new.toLocaleString("en-AU") }), x.demo > 0 && (x.demo === 1 ? W.isDemoOne : fill(W.isDemo, { n: x.demo.toLocaleString("en-AU") }))].filter(Boolean);
  return bits.length ? bits.join(", ") : W.nothing;
}
/** The price on a model's card: what one here asks first, else a data company's cheapest, with where it's for. Never one
 *  without the other thing it needs said. */
export function fromLine(x: { here_from?: number | null; from?: number | null; state?: string | null }): string | null {
  if (Number(x.here_from) > 0) return fill(SHOWROOM_PAGE.hereFrom, { price: moneyAuto(Number(x.here_from)) });
  return Number(x.from) > 0 && x.state ? fill(SHOWROOM_PAGE.from, { price: moneyAuto(Number(x.from)), state: x.state }) : null;
}
export const modelCount = (n: number): string => (n === 1 ? SHOWROOM_PAGE.oneModel : fill(SHOWROOM_PAGE.manyModels, { n: n.toLocaleString("en-AU") }));

const n = (v: number) => v.toLocaleString("en-AU");
/** Each thing a version can say, in order, and how. */
export const VERSION_FACTS: [keyof NewCarVersion, string, string][] = [
  ["engine", "Engine", "{v}"], ["fuel", "Fuel", "{v}"], ["trans", "Transmission", "{v}"], ["drive", "Drive", "{v}"], ["power_kw", "Power", "{v} kW"], ["torque_nm", "Torque", "{v} Nm"],
  ["litres", "Fuel use", "{v} L/100 km"], ["kwh", "Energy use", "{v} kWh/100 km"], ["co2", "CO₂", "{v} g/km"], ["range_km", "Range", "{v} km"], ["seats", "Seats", "{v}"],
  ["tow_kg", "Towing, braked", "{v} kg"], ["warranty", "Warranty", "{v}"],
];
/** A model's versions as a table: a row for each thing at least one of them says, a column for each version, the price first
 *  when any has one. The whole price, or "Ask the dealer": never a part of it. */
export function versionRows(v: Pick<NewCarVersions, "rows">): { label: string; key: string; cells: (string | null)[] }[] {
  const rows = v.rows.map((x) => x);
  const priced = rows.some((x) => Number(x.price) > 0);
  return [
    ...(priced ? [{ label: SHOWROOM_PAGE.price, key: "price", cells: rows.map((x) => (Number(x.price) > 0 ? moneyAuto(Number(x.price)) : SHOWROOM_PAGE.noPrice)) }] : []),
    ...VERSION_FACTS.filter(([k]) => rows.some((x) => x[k] != null && x[k] !== "")).map(([k, label, say]) => ({
      label, key: String(k), cells: rows.map((x) => (x[k] == null || x[k] === "" ? null : fill(say, { v: typeof x[k] === "number" ? n(x[k] as number) : String(x[k]) }))) })),
  ];
}
/** What's said under them: where and when the prices are for, or only where the facts are from. */
export function versionNote(v: NewCarVersions, day: string, place: string | null): string {
  const priced = v.rows.some((x) => Number(x.price) > 0);
  return priced && place ? fill(SHOWROOM_PAGE.priceNote, { place, source: v.source, day }) : fill(SHOWROOM_PAGE.factsNote, { source: v.source, day });
}

/** Our team's settings for it: what the menu opens. */
export const SHOWROOM_SHOW: [string, string, string][] = [
  ["auto", "Show it once there's a new car in it", "It appears by itself when a business lists a new car or a demonstrator, or a data company's cars are loaded, and goes when there are none."],
  ["on", "Always show it", "Even while it's empty."],
  ["off", "Don't show it", "The menus leave it out."],
  ["partner", "Send people to a partner's showroom", "The menus open their website instead of ours."],
];
export const SHOWROOM_ERRORS = { show: "Choose what the menu opens.", partner: "Give the partner's name, and the full https:// address of their showroom." };
