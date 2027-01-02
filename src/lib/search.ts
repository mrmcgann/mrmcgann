// Search for the whole site: filter names, the plain-English query parser
// ("hilux under 30k in qld diesel"), typeahead suggestions and labels.
// Used in the browser (search bar, filters) and on the server (search API),
// and mirrored by public.lots_matching() in the database.
import { CATEGORIES, CAT, GOES_WITH, MAKES, MAKE_ALIASES, OWN_BRAND, PARTS_CATEGORIES, STATE_WORDS, STATE_NAMES, FUELS, TRANS, LICENCES, kindLabel, categoryOf, makesFor, modelsFor, type CategoryKey } from "./vehicles.ts";
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { NEAR_SORT, NEAR_WITHIN, cleanDistrict, cleanNear, nearLine } from "./places.ts";
import { CONDITIONS, conditionWord, saysCondition } from "./newOrUsed.ts";

export const FILTER_KEYS = ["q", "cat", "type", "make", "model", "ymin", "ymax", "min", "max", "km", "hrs", "ccmin", "ccmax", "lams", "lic", "berths", "lenmin", "lenmax",
  "fuel", "trans", "drive", "state", "district", "near", "within", "pickup", "seller", "cond", "rego", "runs", "inspected", "wo", "safety", "how", "nores", "buynow", "free", "ending", "grade", "sale", "sort", "view"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type SearchFilters = Partial<Record<FilterKey, string>>;

// "featured" is the default order: in the marketplace, a dealer's boosted listings (migration 165), then by what was paid (Premium,
// Standard…), the ones put at the top of their level last first, then Basic ones closing soonest first; everywhere else every
// listing is Basic, so it's simply closing soonest.
export const SORTS: [string, string][] = [["featured", "Featured first"], ["price", "Lowest price"], ["price_desc", "Highest price"],
  ["buynow", "Lowest Buy Now"], ["buynow_desc", "Highest Buy Now"], ["year_asc", "Oldest vehicles"], ["year", "Newest vehicles"],
  ["km", "Lowest kms"], ["km_desc", "Highest kms"], ["newest", "Latest listings"], ["ending", "Closing soon"], NEAR_SORT];
/** The orders only a vehicle has (its year, and its kilometres or hours): the reference site's list, as its Sort shows it. */
export const VEHICLE_SORTS = ["year_asc", "year", "km", "km_desc"];
/** The orders a category offers: every one for vehicles, none of a vehicle's own for parts, stereos, caravans and trailers;
 *  "Nearest first" only while the search is near a place (migration 123). */
export function sortsFor(cat?: string | null, near = false): [string, string][] {
  const c = cat && cat !== "cheap" ? CAT[cat as CategoryKey] : null;
  const list = c && c.usage === "none" ? SORTS.filter((x) => !VEHICLE_SORTS.includes(x[0])) : SORTS;
  return near ? list : list.filter((x) => x[0] !== NEAR_SORT[0]);
}
/** Whether results are in the default order, the only one sellers can pay to be higher in: they say so (FILTER_WORDS.paid). */
export const paidOrder = (f: SearchFilters): boolean => (!f.sort || f.sort === SORTS[0][0] || (f.sort === NEAR_SORT[0] && !f.near)) && f.view !== "closed";
/** Write-off history: never written off, or repairable / statutory write-offs and salvage. */
export const WRITE_OFFS: [string, string][] = [["clear", "Never written off"], ["writeoff", "Write-offs and salvage"]];
/** The fewest safety stars to show (migration 158): only cars in the Used Car Safety Ratings, by the lower when one could be either of two. */
export const SAFETY_RATINGS: [string, string][] = [["3", "3 stars or more"], ["4", "4 stars or more"], ["5", "5 stars"]];
/** New, a demonstrator or used (migration 168; newOrUsed.ts), as a search says it: one that doesn't say counts as used. */
export const CONDITION_FILTERS: [string, string][] = [["new", "New"], ["demo", "Demonstrators"], ["used", "Used"]];
/** How it's sold: a timed online auction, a live auction event (one vehicle at a time with an auctioneer), or a tender. */
export const HOW_SOLD: [string, string][] = [["auction", "Auctions"], ["classified", "Classifieds"], ["timed", "Timed online auction"], ["live", "Live auction"], ["tender", "Tender"]];
/** Listing type, as the reference site's Refine has it: an auction, or a classified with an asking price (the marketplace's two). */
export const LISTING_TYPES: [string, string][] = HOW_SOLD.slice(0, 2);
export const ENDINGS: [string, string][] = [["1h", "Within the hour"], ["today", "Within 24 hours"], ["3d", "Within 3 days"]];

const DIGITS = /^\d{1,9}$/;
const VALID: Partial<Record<FilterKey, (v: string) => string | null>> = {
  cat: (v) => (v === "cheap" || CAT[v] ? v : null),
  type: (v) => (/^[a-z0-9-]{1,30}$/.test(v) ? v : null),
  state: (v) => (STATE_NAMES[v.toUpperCase()] ? v.toUpperCase() : null),
  district: (v) => cleanDistrict(v),
  near: (v) => cleanNear(v),
  within: (v) => (NEAR_WITHIN.some(([k]) => k === v) ? v : null),
  fuel: (v) => (FUELS.some((f) => f[0] === v.toLowerCase()) ? v.toLowerCase() : null),
  trans: (v) => (/^auto/i.test(v) ? "auto" : /^manual/i.test(v) ? "manual" : null),
  drive: (v) => (/^(2WD|4WD|AWD)$/i.test(v) ? v.toUpperCase() : null),
  lic: (v) => (LICENCES.some((l) => l[0] === v.toUpperCase()) ? v.toUpperCase() : null),
  seller: (v) => (v === "private" || v === "business" ? v : null),
  rego: (v) => (v === "registered" || v === "unregistered" ? v : null),
  runs: (v) => (v === "drives" ? v : null),
  wo: (v) => (v === "clear" || v === "writeoff" ? v : null),
  safety: (v) => (SAFETY_RATINGS.some((s) => s[0] === v) ? v : null),
  cond: (v) => (CONDITIONS.some((c) => c[0] === v) ? v : null),
  how: (v) => (HOW_SOLD.some((h) => h[0] === v) ? v : null),
  ending: (v) => (["1h", "today", "3d"].includes(v) ? v : null),
  grade: (v) => (/^[A-E]$/i.test(v) ? v.toUpperCase() : null),
  sort: (v) => (SORTS.some((s) => s[0] === v) ? v : null),
  view: (v) => (v === "offers" || v === "closed" ? v : null),
  lams: (v) => (v === "1" ? v : null), nores: (v) => (v === "1" ? v : null), buynow: (v) => (v === "1" ? v : null), inspected: (v) => (v === "1" ? v : null),
  free: (v) => (v === "1" ? v : null), pickup: (v) => (v === "1" ? v : null),
  make: (v) => v.trim().slice(0, 40) || null, model: (v) => v.trim().slice(0, 40) || null, q: (v) => v.replace(/\s+/g, " ").trim().slice(0, 80) || null,
};
for (const k of ["ymin", "ymax", "min", "max", "km", "hrs", "ccmin", "ccmax", "berths", "sale"] as const) VALID[k] = (v) => (DIGITS.test(v) ? v : null);
for (const k of ["lenmin", "lenmax"] as const) VALID[k] = (v) => (/^\d{1,2}(\.\d)?$/.test(v) ? v : null);

/** Keep only known filters with sane values (from a URL, a form or a saved search). */
export function cleanFilters(input: Record<string, unknown>): SearchFilters {
  const out: SearchFilters = {};
  for (const k of FILTER_KEYS) {
    const raw = input[k];
    if (raw == null || raw === "") continue;
    const v = VALID[k]!(String(raw));
    if (v != null) out[k] = v;
  }
  // older links: ?body=Tipper and ?trans=Auto still work
  if (!out.q && typeof input.body === "string" && input.body) out.q = String(input.body).slice(0, 40);
  if (out.sort === "featured") delete out.sort;
  // a distance means nothing without a place to be near, nor a district without its state (migration 127)
  if (!out.near) delete out.within;
  if (!out.state) delete out.district;
  return out;
}
// Words in quotes are searched for just as they're written, never read into filters: mini is the make, "mini" anything that says
// mini. The address, a saved search and the search bar's last line keep them that way, and so do the words the reader didn't
// place, so a search read once is never read again as something else. (Phones type curly quotes; the database's
// search_words() drops either kind.)
const QUOTES = '"“”';
/** Whether they're in quotes, with something in them. */
export const isAsTyped = (q: string): boolean => { const t = q.trim(); return t.length > 2 && QUOTES.includes(t[0]) && QUOTES.includes(t[t.length - 1]); };
/** The words without their quotes, as they're said back. */
export const plainWords = (q: string): string => (isAsTyped(q) ? q.trim().slice(1, -1).trim() : q);
/** The words in quotes, as the address keeps them. */
export const asTyped = (words: string): string => `"${words.replace(/["“”]/g, " ").replace(/\s+/g, " ").trim().slice(0, 78).trim()}"`;

/** Filters from a URL. Plain-English keywords ("hilux under 30k qld") are understood; filters set explicitly win. */
export function filtersFromParams(sp: URLSearchParams): SearchFilters {
  const raw = cleanFilters(Object.fromEntries(sp.entries()));
  if (!raw.q) return raw;
  const parsed = parseQuery(raw.q).f;
  const { q: _q, ...explicit } = raw;
  return cleanFilters({ ...parsed, ...explicit, q: parsed.q });
}
export function toQueryString(f: SearchFilters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f[k]) p.set(k, f[k]!);
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return p.toString();
}
export const searchHref = (f: SearchFilters) => { const s = toQueryString(f); return `/auctions${s ? `?${s}` : ""}`; };

// ---------------------------------------------------------------------------
// Plain-English parser
// ---------------------------------------------------------------------------
// The reader's patterns as written (exported for the API, which runs them with JavaScript's meaning: Search/Reader.cs)
export const READER_RX = {
  quotes: /[’']/g,
  thousands: /(\d),(?=\d)/g,
  joined: /(\d?)([a-z])[-.](?=[a-z0-9])/g,
  numberDash: /(\d)-(?=[a-z])/g,
  fourByFour: /\b4\s*x\s*4\b/g,
  junk: /[^a-z0-9$.+<>#\s-]/g,
  spaces: /\s+/g,
  compress: /[\s\-.]/g,
  camel: /([a-z])([A-Z])/g,
  spaceOrDash: /[\s-]/,
  lotNumber: /\s(?:lot\s*#?|#)\s*(\d{5,7})(?=\s)/g,
  onlyLotNumber: /^\s*\d{5,7}\s*$/,
  lowKm: /\slow\s*(?:km|kms|kilometres|kilometers|k)(?=\s)/g,
  km: /\s(?:(?:under|below|less than|max|maximum|up to|<)\s*)?(\d+(?:\.\d+)?)\s*(k)?\s*(?:km|kms|kilometres|kilometers|klms)(?=\s)/g,
  hours: /\s(?:(?:under|below|less than|max|up to|<)\s*)?(\d{1,6})\s*(?:hrs|hours|hr)(?=\s)/g,
  cc: /\s(?:(under|below|up to|max|<|over|above|min|>)\s*)?(\d{2,4})\s*cc(?=\s)/g,
  ccMost: /under|below|up|max|</,
  berths: /\s(?:sleeps\s*(\d{1,2})|(\d{1,2})\s*(?:berth|berths|sleeper))(?=\s)/g,
  length: /\s(?:(under|up to|max|less than|below)\s*)?(\d{1,2}(?:\.\d)?)\s*(m|metre|metres|meter|meters|ft|foot|feet)(?=\s)/g,
  feet: /^f/,
  yearRange: /\s(19[5-9]\d|20[0-4]\d)\s*(?:-|to)\s*(19[5-9]\d|20[0-4]\d)(?=\s)/g,
  yearFrom: /\s(?:after|from|since|newer than|post|>)\s*(19[5-9]\d|20[0-4]\d)(?=\s)/g,
  yearOnwards: /\s(19[5-9]\d|20[0-4]\d)\s*(?:\+|onwards|or newer|and newer|or later)(?=\s)/g,
  yearBefore: /\s(?:before|older than|pre|until|<)\s*(19[5-9]\d|20[0-4]\d)(?=\s)/g,
  priceRange: /\s\$?(\d+(?:\.\d+)?)\s*(k|m)?\s*(?:-|to)\s*\$?(\d+(?:\.\d+)?)\s*(k|m)?(?=\s)/g,
  priceUnder: /\s(?:under|below|less than|max|maximum|up to|cheaper than|budget|<=?)\s*\$?(\d+(?:\.\d+)?)\s*(k|m)?(?=\s)/g,
  priceOver: /\s(?:over|above|more than|min|minimum|at least|from|>=?)\s*\$?(\d+(?:\.\d+)?)\s*(k|m)?(?=\s)/g,
  priceDollars: /\s\$(\d+(?:\.\d+)?)\s*(k|m)?(?=\s)/g,
  priceAround: /\s(?:around|about|approx|approximately|roughly)\s*(\$)?(\d+(?:\.\d+)?)\s*(k|m)?(?=\s)/g,
  priceThousands: /\s(\d+(?:\.\d+)?)(k)(?=\s)/g,
  year: /\s(19[5-9]\d|20[0-4]\d)(?=\s)/g,
  digits: /^\d+$/,
  shortName: /^[a-z]{1,2}$/i,
  symbols: /^[$<>+#-]+$/,
  // the search bar's suggestions (suggest())
  typedListing: /^#?\d{5,7}$/,
  oneDigit: /^\d$/,
  anyDigit: /\d/,
};

export type Action = Partial<SearchFilters> & { _make?: string; _model?: string; _rank?: number; _keep?: boolean };
export interface Phrase { words: string[]; act: Action }

const money = (n: number) => "$" + Math.round(n).toLocaleString("en-AU");
export const norm = (s: string) => s.toLowerCase()
  .replace(READER_RX.quotes, "")
  .replace(READER_RX.thousands, "$1")
  .replace(READER_RX.joined, (m, d, c) => (d ? m : `${c} `))
  .replace(READER_RX.numberDash, "$1 ")
  .replace(READER_RX.fourByFour, "4x4")
  .replace(READER_RX.junk, " ")
  .replace(READER_RX.spaces, " ").trim();
const compress = (s: string) => s.toLowerCase().replace(READER_RX.compress, "");
const spaced = (s: string) => norm(s.replace(READER_RX.camel, "$1 $2"));

export const KIND_WORDS: [string, CategoryKey, string?][] = [
  ["car", "cars"], ["cars", "cars"], ["sedan", "cars", "sedan"], ["hatch", "cars", "hatch"], ["hatchback", "cars", "hatch"], ["wagon", "cars", "wagon"], ["station wagon", "cars", "wagon"],
  ["suv", "cars", "suv"], ["coupe", "cars", "coupe"], ["convertible", "cars", "convertible"], ["cabriolet", "cars", "convertible"], ["people mover", "cars", "people-mover"],
  ["7 seater", "cars", "people-mover"], ["seven seater", "cars", "people-mover"], ["classic", "specialist-cars", "classic"], ["classic car", "specialist-cars", "classic"], ["vintage", "specialist-cars", "vintage"], ["collectable", "specialist-cars", "classic"],
  ["ute", "cars", "ute"], ["utes", "cars", "ute"], ["pickup", "cars", "ute"], ["pick up", "cars", "ute"], ["dual cab", "cars", "ute"], ["double cab", "cars", "ute"], ["crew cab", "cars", "ute"],
  ["single cab", "cars", "ute"], ["extra cab", "cars", "ute"], ["space cab", "cars", "ute"], ["king cab", "cars", "ute"], ["super cab", "cars", "ute"],
  ["cab chassis", "cars", "ute"], ["tray back", "cars", "ute"], ["trayback", "cars", "ute"], ["4wd wagon", "cars", "suv"], ["4x4 wagon", "cars", "suv"],
  ["van", "cars", "van"], ["vans", "cars", "van"], ["panel van", "cars", "van"], ["crew van", "cars", "van"], ["refrigerated van", "cars", "van"], ["fridge van", "cars", "van"], ["reefer van", "cars", "van"], ["high roof", "cars", "van"],
  ["truck", "trucks"], ["trucks", "trucks"], ["lorry", "trucks"], ["light truck", "trucks", "light"], ["tipper", "trucks", "tipper"], ["tip truck", "trucks", "tipper"], ["tray truck", "trucks", "tray"],
  ["tabletop", "trucks", "tray"], ["table top", "trucks", "tray"], ["flatbed", "trucks", "tray"], ["flat deck", "trucks", "tray"], ["pantech", "trucks", "pantech"], ["refrigerated truck", "trucks", "refrigerated"],
  ["fridge truck", "trucks", "refrigerated"], ["reefer truck", "trucks", "refrigerated"], ["tilt tray", "trucks", "tilt-tray"], ["tilt slide", "trucks", "tilt-tray"], ["tow truck", "trucks", "tilt-tray"],
  ["crane truck", "trucks", "crane"], ["hiab", "trucks", "crane"], ["tanker", "trucks", "tanker"], ["water truck", "trucks", "tanker"], ["fuel truck", "trucks", "tanker"], ["rigid", "trucks", "rigid"],
  ["prime mover", "trucks", "prime-mover"], ["primemover", "trucks", "prime-mover"], ["semi truck", "trucks", "prime-mover"], ["tractor unit", "trucks", "prime-mover"],
  ["curtainsider", "trucks", "curtainsider"], ["curtain sider", "trucks", "curtainsider"], ["tautliner", "trucks", "curtainsider"], ["taughtliner", "trucks", "curtainsider"],
  ["cab chassis truck", "trucks", "cab-chassis"], ["beavertail", "trucks", "beavertail"], ["beaver tail", "trucks", "beavertail"],
  ["agitator", "trucks", "agitator"], ["concrete truck", "trucks", "agitator"], ["mixer truck", "trucks", "agitator"], ["hook lift", "trucks", "hook-lift"], ["hooklift", "trucks", "hook-lift"],
  ["skip truck", "trucks", "hook-lift"], ["skip bin truck", "trucks", "hook-lift"], ["garbage truck", "trucks", "waste"], ["rubbish truck", "trucks", "waste"], ["compactor", "trucks", "waste"],
  ["vacuum truck", "trucks", "vacuum"], ["vac truck", "trucks", "vacuum"], ["sucker truck", "trucks", "vacuum"], ["service truck", "trucks", "service"], ["service body", "trucks", "service"],
  ["livestock truck", "trucks", "livestock"], ["cattle truck", "trucks", "livestock"], ["stock crate", "trucks", "livestock"], ["car carrier", "trucks", "car-carrier"], ["car transporter", "trucks", "car-carrier"],
  ["trailer", "trailers"], ["trailers", "trailers"], ["box trailer", "trailers", "box"], ["car trailer", "trailers", "car"], ["car carrier", "trailers", "car"], ["car transporter", "trailers", "car"],
  ["plant trailer", "trailers", "plant"], ["machinery trailer", "trailers", "plant"], ["tag trailer", "trailers", "plant"], ["tipping trailer", "trailers", "tipping"], ["tipper trailer", "trailers", "tipping"],
  ["flat top", "trailers", "flat-top"], ["flat top trailer", "trailers", "flat-top"], ["semi trailer", "trailers", "semi"], ["semi", "trailers", "semi"], ["b double", "trailers", "semi"],
  ["horse float", "horse-floats"], ["horse floats", "horse-floats"], ["float", "horse-floats"], ["horse trailer", "horse-floats"], ["gooseneck float", "horse-floats", "gooseneck"], ["horse truck", "horse-floats", "horse-truck"], ["boat trailer", "trailers", "boat"],
  ["bus", "buses"], ["buses", "buses"], ["minibus", "buses", "minibus"], ["mini bus", "buses", "minibus"], ["coach", "buses", "coach"], ["coaches", "buses", "coach"], ["school bus", "buses", "bus"],
  ["motorbike", "motorbikes"], ["motorbikes", "motorbikes"], ["motorcycle", "motorbikes"], ["motorcycles", "motorbikes"], ["motor bike", "motorbikes"], ["bike", "motorbikes"], ["bikes", "motorbikes"],
  ["road bike", "motorbikes", "road"], ["sports bike", "motorbikes", "sport"], ["sport bike", "motorbikes", "sport"], ["sportsbike", "motorbikes", "sport"], ["cruiser", "motorbikes", "cruiser"],
  ["adventure bike", "motorbikes", "adventure"], ["adv", "motorbikes", "adventure"], ["dirt bike", "motorbikes", "dirt"], ["dirtbike", "motorbikes", "dirt"], ["trail bike", "motorbikes", "dirt"], ["enduro", "motorbikes", "dirt"],
  ["motocross", "motorbikes", "dirt"], ["scooter", "motorbikes", "scooter"], ["moped", "motorbikes", "scooter"], ["quad", "motorbikes", "atv"], ["quad bike", "motorbikes", "atv"], ["atv", "motorbikes", "atv"],
  ["side by side", "motorbikes", "utv"], ["utv", "motorbikes", "utv"], ["buggy", "motorbikes", "utv"],
  ["caravan", "caravans"], ["caravans", "caravans"], ["rv", "caravans"], ["pop top", "caravans", "pop-top"], ["poptop", "caravans", "pop-top"], ["camper", "caravans", "camper"], ["campers", "caravans", "camper"],
  ["camper trailer", "caravans", "camper"], ["motorhome", "caravans", "motorhome"], ["motorhomes", "caravans", "motorhome"], ["motor home", "caravans", "motorhome"], ["campervan", "caravans", "campervan"],
  ["camper van", "caravans", "campervan"], ["fifth wheeler", "caravans", "fifth-wheeler"], ["5th wheeler", "caravans", "fifth-wheeler"], ["fifth wheel", "caravans", "fifth-wheeler"],
  ["boat", "boats"], ["boats", "boats"], ["marine", "boats"], ["runabout", "boats", "runabout"], ["tinny", "boats", "tinny"], ["tinnie", "boats", "tinny"], ["tin boat", "boats", "tinny"], ["aluminium boat", "boats", "tinny"],
  ["fishing boat", "boats", "fishing"], ["centre console", "boats", "fishing"], ["center console", "boats", "fishing"], ["cabin cruiser", "boats", "cabin"], ["half cabin", "boats", "cabin"],
  ["jet ski", "boats", "jet-ski"], ["jetski", "boats", "jet-ski"], ["jet skis", "boats", "jet-ski"], ["pwc", "boats", "jet-ski"], ["waverunner", "boats", "jet-ski"], ["yacht", "boats", "yacht"], ["sailboat", "boats", "yacht"], ["pontoon", "boats", "pontoon"],
  ["machinery", "machinery"], ["machine", "machinery"], ["plant", "machinery"], ["earthmoving", "machinery"], ["earth moving", "machinery"], ["farm", "machinery"], ["farm machinery", "machinery"],
  ["tractor", "machinery", "tractor"], ["tractors", "machinery", "tractor"], ["excavator", "machinery", "excavator"], ["excavators", "machinery", "excavator"], ["digger", "machinery", "excavator"],
  ["mini excavator", "machinery", "excavator"], ["mini digger", "machinery", "excavator"], ["skid steer", "machinery", "skid-steer"], ["skidsteer", "machinery", "skid-steer"], ["posi track", "machinery", "skid-steer"],
  ["track loader", "machinery", "skid-steer"], ["loader", "machinery", "loader"], ["wheel loader", "machinery", "loader"], ["front end loader", "machinery", "loader"], ["backhoe", "machinery", "backhoe"],
  ["forklift", "machinery", "forklift"], ["forklifts", "machinery", "forklift"], ["fork lift", "machinery", "forklift"], ["telehandler", "machinery", "telehandler"],
  ["ride on mower", "machinery", "mower"], ["ride on", "machinery", "mower"], ["zero turn", "machinery", "mower"], ["mower", "machinery", "mower"],
  ["aircraft", "aircraft"], ["plane", "aircraft", "aeroplane"], ["planes", "aircraft", "aeroplane"], ["aeroplane", "aircraft", "aeroplane"], ["airplane", "aircraft", "aeroplane"],
  ["helicopter", "aircraft", "helicopter"], ["chopper", "aircraft", "helicopter"], ["glider", "aircraft", "glider"], ["microlight", "aircraft", "microlight"], ["gyrocopter", "aircraft", "microlight"],
  ["car parts", "car-parts"], ["parts", "car-parts"], ["accessories", "car-parts", "accessories"], ["rims", "car-parts", "wheels-tyres"], ["mag wheels", "car-parts", "wheels-tyres"],
  ["mags", "car-parts", "wheels-tyres"], ["tyres", "car-parts", "wheels-tyres"], ["bull bar", "car-parts", "exterior"], ["bullbar", "car-parts", "exterior"], ["roof racks", "car-parts", "towing"],
  ["roof rack", "car-parts", "towing"], ["light bar", "car-parts", "lighting"], ["headlights", "car-parts", "lighting"],
  ["motorbike parts", "motorbike-parts"], ["motorcycle parts", "motorbike-parts"], ["bike parts", "motorbike-parts"], ["dirt bike parts", "motorbike-parts"], ["motorbike accessories", "motorbike-parts"],
  ["motorcycle accessories", "motorbike-parts"], ["motorbike tyres", "motorbike-parts", "wheels-tyres"], ["motorcycle tyres", "motorbike-parts", "wheels-tyres"], ["panniers", "motorbike-parts", "luggage"],
  ["saddlebags", "motorbike-parts", "luggage"], ["saddle bags", "motorbike-parts", "luggage"], ["fairings", "motorbike-parts", "fairings"], ["fairing", "motorbike-parts", "fairings"],
  ["handlebars", "motorbike-parts", "handlebars"], ["sprockets", "motorbike-parts", "chains"], ["chain and sprocket kit", "motorbike-parts", "chains"],
  ["motorbike gear", "motorbike-gear"], ["motorcycle gear", "motorbike-gear"], ["riding gear", "motorbike-gear"], ["motorbike clothing", "motorbike-gear"], ["motorcycle clothing", "motorbike-gear"],
  ["helmet", "motorbike-gear", "helmets"], ["helmets", "motorbike-gear", "helmets"], ["motorbike helmet", "motorbike-gear", "helmets"], ["motorbike helmets", "motorbike-gear", "helmets"],
  ["motorcycle helmet", "motorbike-gear", "helmets"], ["motorcycle helmets", "motorbike-gear", "helmets"], ["full face helmet", "motorbike-gear", "helmets"],
  ["motorbike jacket", "motorbike-gear", "jackets"], ["motorbike jackets", "motorbike-gear", "jackets"], ["motorcycle jacket", "motorbike-gear", "jackets"],
  ["motorcycle jackets", "motorbike-gear", "jackets"], ["riding jacket", "motorbike-gear", "jackets"], ["motorbike pants", "motorbike-gear", "pants"], ["motorcycle pants", "motorbike-gear", "pants"],
  ["riding pants", "motorbike-gear", "pants"], ["riding jeans", "motorbike-gear", "pants"], ["kevlar jeans", "motorbike-gear", "pants"], ["motorbike boots", "motorbike-gear", "boots"],
  ["motorcycle boots", "motorbike-gear", "boots"], ["riding boots", "motorbike-gear", "boots"], ["mx boots", "motorbike-gear", "boots"], ["motorbike gloves", "motorbike-gear", "gloves"],
  ["motorcycle gloves", "motorbike-gear", "gloves"], ["riding gloves", "motorbike-gear", "gloves"], ["goggles", "motorbike-gear", "goggles"],
  ["boat parts", "boat-parts"], ["marine parts", "boat-parts"], ["boat accessories", "boat-parts"], ["marine accessories", "boat-parts"], ["outboard", "boat-parts", "outboards"],
  ["outboards", "boat-parts", "outboards"], ["outboard motor", "boat-parts", "outboards"], ["outboard motors", "boat-parts", "outboards"], ["boat motor", "boat-parts", "outboards"],
  ["boat motors", "boat-parts", "outboards"], ["trolling motor", "boat-parts", "outboards"], ["fish finder", "boat-parts", "fish-finders"], ["fish finders", "boat-parts", "fish-finders"],
  ["fishfinder", "boat-parts", "fish-finders"], ["propeller", "boat-parts", "propellers"], ["propellers", "boat-parts", "propellers"], ["boat propeller", "boat-parts", "propellers"],
  ["life jacket", "boat-parts", "safety"], ["life jackets", "boat-parts", "safety"], ["jet ski parts", "boat-parts", "jet-ski"], ["bimini", "boat-parts", "seats-covers"],
  ["boat cover", "boat-parts", "seats-covers"], ["boat covers", "boat-parts", "seats-covers"], ["boat seats", "boat-parts", "seats-covers"], ["anchor", "boat-parts", "anchors"],
  ["anchors", "boat-parts", "anchors"], ["anchor winch", "boat-parts", "winches"],
  ["car stereo", "car-stereos"], ["car stereos", "car-stereos"], ["stereo", "car-stereos"], ["head unit", "car-stereos", "head-unit"], ["carplay", "car-stereos", "head-unit"],
  ["subwoofer", "car-stereos", "subwoofers"], ["sub woofer", "car-stereos", "subwoofers"], ["amplifier", "car-stereos", "amplifiers"], ["car speakers", "car-stereos", "speakers"],
  // "write off", "repairable" and "salvage" stay the write-off filter (wo), so they find write-offs in every category
  ["wrecked", "wrecked-cars"], ["wrecked car", "wrecked-cars"], ["wrecked cars", "wrecked-cars"], ["wrecking", "wrecked-cars", "parts"],
  ["for parts", "wrecked-cars", "parts"], ["parts car", "wrecked-cars", "parts"],
  ["muscle car", "specialist-cars", "muscle"], ["hot rod", "specialist-cars", "hot-rod"], ["race car", "specialist-cars", "race"], ["rally car", "specialist-cars", "race"],
  ["kit car", "specialist-cars", "kit"], ["replica", "specialist-cars", "kit"],
];
export const FLAG_WORDS: [string, Action][] = [
  ["diesel", { fuel: "diesel" }], ["petrol", { fuel: "petrol" }], ["unleaded", { fuel: "petrol" }], ["ulp", { fuel: "petrol" }], ["hybrid", { fuel: "hybrid" }], ["plug in hybrid", { fuel: "hybrid" }], ["phev", { fuel: "hybrid" }],
  ["electric", { fuel: "electric" }], ["ev", { fuel: "electric" }], ["lpg", { fuel: "lpg" }], ["gas", { fuel: "lpg" }],
  ["auto", { trans: "auto" }], ["automatic", { trans: "auto" }], ["cvt", { trans: "auto" }], ["dsg", { trans: "auto" }], ["manual", { trans: "manual" }], ["stick shift", { trans: "manual" }],
  ["4x4", { drive: "4WD" }], ["4wd", { drive: "4WD" }], ["four wheel drive", { drive: "4WD" }], ["4 wheel drive", { drive: "4WD" }], ["awd", { drive: "AWD" }], ["all wheel drive", { drive: "AWD" }],
  ["2wd", { drive: "2WD" }], ["two wheel drive", { drive: "2WD" }], ["rwd", { drive: "2WD" }], ["fwd", { drive: "2WD" }],
  ["lams", { lams: "1", cat: "motorbikes" }], ["lams approved", { lams: "1", cat: "motorbikes" }], ["learner", { lams: "1", cat: "motorbikes" }], ["learner approved", { lams: "1", cat: "motorbikes" }],
  ["car licence", { lic: "C" }], ["car license", { lic: "C" }], ["lr licence", { lic: "LR" }], ["light rigid", { lic: "LR" }], ["mr licence", { lic: "MR" }], ["medium rigid", { lic: "MR" }],
  ["hr licence", { lic: "HR" }], ["heavy rigid", { lic: "HR" }], ["hc licence", { lic: "HC" }], ["heavy combination", { lic: "HC" }], ["mc licence", { lic: "MC" }], ["multi combination", { lic: "MC" }],
  ["unregistered", { rego: "unregistered" }], ["unreg", { rego: "unregistered" }], ["no rego", { rego: "unregistered" }], ["without rego", { rego: "unregistered" }], ["not registered", { rego: "unregistered" }],
  ["registered", { rego: "registered" }], ["with rego", { rego: "registered" }], ["regod", { rego: "registered" }], ["road registered", { rego: "registered" }], ["current rego", { rego: "registered" }],
  ["mechanically inspected", { inspected: "1" }], ["inspected", { inspected: "1" }], ["mechanic inspected", { inspected: "1" }], ["with inspection report", { inspected: "1" }],
  ["write off", { wo: "writeoff" }], ["write offs", { wo: "writeoff" }], ["written off", { wo: "writeoff" }], ["repairable write off", { wo: "writeoff" }], ["salvage", { wo: "writeoff" }],
  // the safety filter: only when safety's said ("5 star mags" are wheels)
  ...[["5", "five"], ["4", "four"], ["3", "three"]].flatMap(([n, word]) => [n, word].flatMap((x): [string, Action][] =>
    ["", " rating", " rated"].map((end) => [`${x} star safety${end}`, { cat: "cars", safety: n }]))),
  // new or used (migration 168): "near new" and its kind say nothing either way, and "new listings" is the order (above)
  ["new", { cond: "new" }], ["brand new", { cond: "new" }], ["near new", {}], ["as new", {}], ["like new", {}], ["demo", { cond: "demo" }], ["demos", { cond: "demo" }], ["ex demo", { cond: "demo" }],
  ["demonstrator", { cond: "demo" }], ["demonstrators", { cond: "demo" }], ["used", { cond: "used" }], ["second hand", { cond: "used" }], ["secondhand", { cond: "used" }], ["pre owned", { cond: "used" }],
  ["preowned", { cond: "used" }], ["pre loved", { cond: "used" }],
  ["wovr", { wo: "writeoff" }], ["repairable", { wo: "writeoff" }], ["never written off", { wo: "clear" }], ["not written off", { wo: "clear" }], ["no write off", { wo: "clear" }],
  ["tender", { how: "tender" }], ["tenders", { how: "tender" }], ["by tender", { how: "tender" }], ["live auction", { how: "live" }], ["live auctions", { how: "live" }], ["live sale", { how: "live" }],
  ["simulcast", { how: "live" }], ["timed auction", { how: "timed" }], ["online auction", { how: "timed" }],
  ["runs and drives", { runs: "drives" }], ["starts and drives", { runs: "drives" }], ["runner", { runs: "drives" }], ["drivable", { runs: "drives" }], ["driveable", { runs: "drives" }],
  ["no reserve", { nores: "1" }], ["without reserve", { nores: "1" }], ["buy now", { buynow: "1" }], ["buy it now", { buynow: "1" }],
  ["free shipping", { free: "1" }], ["free postage", { free: "1" }], ["free delivery", { free: "1" }],
  ["ending today", { ending: "today" }], ["closing today", { ending: "today" }], ["ends today", { ending: "today" }], ["ending soon", { ending: "1h" }], ["closing soon", { ending: "1h" }], ["ending this week", { ending: "3d" }],
  ["newest", { sort: "newest" }], ["latest", { sort: "newest" }], ["just listed", { sort: "newest" }], ["new listings", { sort: "newest" }], ["cheapest", { sort: "price" }], ["cheap", { sort: "price" }],
  ["bargain", { sort: "price" }], ["most bids", { sort: "bids" }], ["popular", { sort: "bids" }],
  ["excellent condition", { grade: "A" }], ["grade a", { grade: "A" }], ["a grade", { grade: "A" }], ["immaculate", { grade: "A" }], ["mint condition", { grade: "A" }],
  ["good condition", { grade: "B" }], ["grade b", { grade: "B" }], ["b grade", { grade: "B" }], ["tidy", { grade: "B" }],
  ["private", { seller: "private" }], ["private seller", { seller: "private" }], ["private sale", { seller: "private" }], ["business", { seller: "business" }], ["dealer", { seller: "business" }],
  ["ex fleet", { seller: "business" }], ["fleet", { seller: "business" }], ["gst", { seller: "business" }],
];
export const STOP = new Set(["a", "an", "the", "in", "at", "on", "near", "around", "with", "for", "and", "or", "of", "to", "from", "any", "my", "me", "i", "want", "looking", "buy", "find", "show", "please", "some", "is", "under", "over", "below", "above", "less", "than", "more", "up", "km", "kms", "k", "$", "-", "+", "#", "lot", "listing", "listings", "sale", "auction", "auctions", "condition", "australia", "aus"]);
// Model names that are everyday words: only matched when the make is in the query too.
export const GENERIC_MODELS = new Set(["ute", "box", "plant", "flat top", "drop deck", "forklift", "car carrier", "switch", "getaway", "sprint", "daily", "rapid", "journey", "conquest", "element", "excel", "explorer", "pinnacle", "outsider", "city", "master", "partner", "expert", "express", "spirit", "freighter", "seal", "liberty", "defender", "ranger", "chief", "scout", "monster", "bonneville"]);
// Makes that are everyday words: ignored when the query also names a category ("mini excavator", "case loader").
export const GENERIC_MAKES = new Set(["Mini", "Case", "Indian", "International", "Supreme", "Savage", "Crusader", "Lotus", "Windsor", "Ram", "RAM", "MAN"]);
// Nicknames people use for models
export const MODEL_NICKNAMES: [string, string, string, string?][] = [
  ["prado", "Toyota", "LandCruiser Prado"], ["70 series", "Toyota", "LandCruiser 70"], ["79 series", "Toyota", "LandCruiser 70"], ["76 series", "Toyota", "LandCruiser 70"], ["200 series", "Toyota", "LandCruiser"],
  ["300 series landcruiser", "Toyota", "LandCruiser"], ["cruiser 70", "Toyota", "LandCruiser 70"], ["gu", "Nissan", "Patrol"], ["gq", "Nissan", "Patrol"], ["np300", "Nissan", "Navara"], ["d22", "Nissan", "Navara"],
  ["vf", "Holden", "Commodore"], ["ve", "Holden", "Commodore"], ["vz", "Holden", "Commodore"], ["xr6", "Ford", "Falcon", "keep"], ["xr8", "Ford", "Falcon", "keep"], ["fg", "Ford", "Falcon"], ["ba falcon", "Ford", "Falcon"],
  ["hiace", "Toyota", "HiAce"], ["wrx", "Subaru", "WRX"], ["gti", "Volkswagen", "Golf", "keep"], ["model y", "Tesla", "Model Y"], ["model 3", "Tesla", "Model 3"],
  ["mazda 2", "Mazda", "Mazda2"], ["mazda 3", "Mazda", "Mazda3"], ["mazda 6", "Mazda", "Mazda6"], ["mazda2", "Mazda", "Mazda2"], ["mazda3", "Mazda", "Mazda3"], ["mazda6", "Mazda", "Mazda6"],
  ["gs", "BMW", "R 1250 GS"], ["fatboy", "Harley-Davidson", "Fat Boy"], ["tenere", "Yamaha", "Ténéré 700"], ["t7", "Yamaha", "Ténéré 700"],
];

/** Where a motorbike's and a boat's parts are, with the kinds a car's part has there too. */
export const PARTS_FOR: Record<string, { cat: string; kinds: Record<string, string> }> = {
  motorbikes: { cat: "motorbike-parts", kinds: { "wheels-tyres": "wheels-tyres", exterior: "fairings", lighting: "lights" } },
  boats: { cat: "boat-parts", kinds: { lighting: "lights" } },
};

/** More than one of a kind, as people type it. */
const manyOf = (one: string): string => (one.endsWith("s") ? one : /[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(?:x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`);

let PHRASES: Phrase[] | null = null;
/** Every word and phrase the reader knows, longest first (a listing's title is read with them too: titleCategory.ts). */
export function readerPhrases(): Phrase[] {
  if (PHRASES) return PHRASES;
  const list: Phrase[] = [];
  const add = (text: string, act: Action) => { const w = norm(text).split(" ").filter(Boolean); if (w.length) list.push({ words: w, act }); };
  Object.entries(STATE_WORDS).forEach(([w, st]) => add(w, { state: st }));
  // (and more than one of them: "tippers", "tinnies")
  const listed = new Set(KIND_WORDS.map(([w]) => w));
  KIND_WORDS.forEach(([w, cat, type]) => {
    const act = type ? { cat, type } : { cat };
    add(w, act);
    if (!listed.has(manyOf(w))) add(manyOf(w), act);
  });
  FLAG_WORDS.forEach(([w, act]) => add(w, act));
  Object.keys(MAKES).forEach((m, i) => {
    add(m, { _make: m, _rank: i });
    if (READER_RX.spaceOrDash.test(m)) add(compress(m), { _make: m, _rank: i });
  });
  Object.entries(MAKE_ALIASES).forEach(([w, m]) => add(w, { _make: m, _rank: 50 }));
  Object.entries(MAKES).forEach(([make, cats], i) => {
    for (const models of Object.values(cats)) for (const model of models!) {
      const act = { _make: make, _model: model, _rank: i };
      const variants = new Set([norm(model), compress(model), spaced(model)]);
      variants.forEach((v) => add(v, act));
    }
  });
  MODEL_NICKNAMES.forEach(([w, make, model, keep]) => add(w, { _make: make, _model: model, _rank: 0, _keep: !!keep }));
  // longest phrases first; among equal length, popular makes first
  // (states, categories and options win over a make or model spelt the same, e.g. "ute", "forklift")
  list.sort((a, b) => b.words.length - a.words.length || (a.act._rank ?? -1) - (b.act._rank ?? -1));
  PHRASES = list;
  return list;
}

export interface Parsed { f: SearchFilters; parts: string[]; rest: string }

/** Turns what someone types into filters. Unknown words stay as keywords, and words in quotes are left as they are. */
export function parseQuery(input: string): Parsed {
  const f: SearchFilters = {};
  const quoted = isAsTyped(input || "") ? plainWords(input) : "";
  if (quoted) { const q: SearchFilters = { q: asTyped(quoted) }; return { f: q, parts: describeParts(q), rest: quoted }; }
  let s = " " + norm(input || "") + " ";
  const num = (v: string, unit?: string) => { let n = parseFloat(v); if (unit === "k") n *= 1000; if (unit === "m") n *= 1000000; return n; };
  const year = (v: string) => { const y = Number(v); return y >= 1950 && y <= new Date().getFullYear() + 1 ? y : null; };
  const price = (v: string, unit?: string) => { let n = num(v, unit); if (!unit && n < 1000) n *= 1000; return Math.round(n); };
  const take = (re: RegExp, fn: (...m: string[]) => boolean | void) => { s = s.replace(re, (...m) => (fn(...(m as string[])) === false ? m[0] : " ")); };
  let catHint: string | undefined;

  // lot number
  take(READER_RX.lotNumber, (_, n) => { f.q = n; });
  if (READER_RX.onlyLotNumber.test(s)) { f.q = s.trim(); s = " "; }
  // kilometres and hours
  take(READER_RX.lowKm, () => { f.km = "100000"; });
  take(READER_RX.km, (_, v, u) => { f.km = String(Math.round(num(v, u))); });
  take(READER_RX.hours, (_, v) => { f.hrs = v; });
  // engine size
  take(READER_RX.cc, (_, cmp, v) => {
    const n = Number(v);
    if (cmp && READER_RX.ccMost.test(cmp)) f.ccmax = v; else if (cmp) f.ccmin = v;
    else { f.ccmin = String(Math.floor(n * 0.9)); f.ccmax = String(Math.ceil(n * 1.1)); }
    catHint = "motorbikes";
  });
  // berths and length
  take(READER_RX.berths, (_, a, b) => { f.berths = a || b; catHint = "caravans"; });
  take(READER_RX.length, (_, cmp, v, unit) => {
    const m = READER_RX.feet.test(unit) ? Number(v) * 0.3048 : Number(v);
    const r = (x: number) => String(Math.round(x * 10) / 10);
    if (cmp) f.lenmax = r(m); else { f.lenmin = r(m * 0.85); f.lenmax = r(m * 1.15); }
  });
  // years
  take(READER_RX.yearRange, (_, a, b) => { if (!year(a) || !year(b)) return false; f.ymin = String(Math.min(+a, +b)); f.ymax = String(Math.max(+a, +b)); });
  take(READER_RX.yearFrom, (_, y) => { if (!year(y)) return false; f.ymin = y; });
  take(READER_RX.yearOnwards, (_, y) => { if (!year(y)) return false; f.ymin = y; });
  take(READER_RX.yearBefore, (_, y) => { if (!year(y)) return false; f.ymax = y; });
  // prices
  take(READER_RX.priceRange, (_, a, ua, b, ub) => {
    const lo = price(a, ua || ub), hi = price(b, ub);
    if (!(hi > lo)) return false;
    f.min = String(lo); f.max = String(hi);
  });
  take(READER_RX.priceUnder, (_, v, u) => { f.max = String(price(v, u)); });
  take(READER_RX.priceOver, (_, v, u) => { f.min = String(price(v, u)); });
  // "around 15k": a fifth either side ("around 2015" is a year, and "about 6 tonne" says nothing about its price)
  take(READER_RX.priceAround, (_, dollars, v, u) => {
    if (!dollars && !u && (Number(v) < 500 || year(v))) return false;
    const about = price(v, u);
    f.min = String(Math.round(about * 0.8)); f.max = String(Math.round(about * 1.2));
  });
  take(READER_RX.priceDollars, (_, v, u) => { f.max = String(price(v, u)); });
  take(READER_RX.priceThousands, (_, v, u) => { f.max = String(price(v, u)); });
  // a single year
  take(READER_RX.year, (_, y) => { if (!year(y)) return false; f.ymin = y; f.ymax = y; });

  // words and phrases (longest first)
  const tokens = s.trim().split(" ").filter(Boolean);
  const used = new Array(tokens.length).fill(false);
  const list = readerPhrases();
  let make: string | undefined, model: string | undefined, kindFound = false;
  const pending: { i: number; len: number; act: Action }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    for (const p of list) {
      const n = p.words.length;
      if (i + n > tokens.length) continue;
      let hit = true;
      for (let j = 0; j < n; j++) if (used[i + j] || tokens[i + j] !== p.words[j]) { hit = false; break; }
      if (!hit) continue;
      pending.push({ i, len: n, act: p.act });
      for (let j = 0; j < n; j++) used[i + j] = true;
      if (p.act.cat) kindFound = true;
      break;
    }
  }
  // resolve makes and models: explicit makes first, then models (restricted to that make)
  const makeHits = pending.filter((p) => p.act._make && !p.act._model);
  const strongMakes = makeHits.filter((p) => !(GENERIC_MAKES.has(p.act._make!) && kindFound));
  if (strongMakes.length) make = strongMakes[0].act._make;
  for (const p of pending) {
    const a = p.act;
    if (a._make && !a._model) {
      if (a._make !== make) for (let j = 0; j < p.len; j++) used[p.i + j] = false; // left as a keyword
      continue;
    }
    if (a._model) {
      const generic = GENERIC_MODELS.has(a._model.toLowerCase()) || READER_RX.digits.test(a._model) || READER_RX.shortName.test(a._model);
      const keep = () => { if (a._keep) for (let j = 0; j < p.len; j++) used[p.i + j] = false; };
      // a more specific model of the same make wins ("land cruiser 79 series")
      if (model && a._make === make && a._model !== model && a._model.toLowerCase().startsWith(model.toLowerCase())) { model = a._model; keep(); continue; }
      if (model && a._make === make && a._model === model) { for (let j = 0; j < p.len; j++) used[p.i + j] = !a._keep; continue; }
      if ((make && a._make !== make) || (!make && generic) || model) {
        // a model of another make: try the same words as a model of the named make
        const alt = make && !model ? Object.values(MAKES[make] || {}).flat().find((m) => norm(m) === tokens.slice(p.i, p.i + p.len).join(" ") || compress(m) === tokens.slice(p.i, p.i + p.len).join("")) : undefined;
        if (alt) { model = alt; continue; }
        for (let j = 0; j < p.len; j++) used[p.i + j] = false;
        continue;
      }
      make = a._make; model = a._model; keep();
      continue;
    }
    for (const [k, v] of Object.entries(a)) if (!k.startsWith("_") && v != null && !(f as Record<string, string>)[k]) (f as Record<string, string>)[k] = v as string;
  }
  // numeric or short models need their make, e.g. "toyota 86", "porsche 911", "lexus is"
  if (make && !model) {
    for (let i = 0; i < tokens.length; i++) {
      if (used[i]) continue;
      const hit = Object.values(MAKES[make] || {}).flat().find((m) => compress(m) === tokens[i] || norm(m) === tokens[i]);
      if (hit) { model = hit; used[i] = true; break; }
    }
  }
  if (make) f.make = make;
  if (model) f.model = model;
  // utes and vans are kinds of car on the marketplace (the reference site lists a HiLux under Cars)
  // (not with the write-off filter: a written-off HiLux may be listed in Cars or in Wrecked cars)
  if (!f.cat && make && f.wo !== "writeoff") { const c = categoryOf(make, model); if (c) f.cat = c === "utes" || c === "vans" ? "cars" : c; }
  // a part for a motorbike or a boat is in its own category ("Harley parts", "MT-07 tyres"), its kind there when it has one
  const theirs = f.cat === "car-parts" && make ? PARTS_FOR[categoryOf(make, model) ?? ""] : undefined;
  if (theirs) { f.cat = theirs.cat; if (f.type) { const kind = theirs.kinds[f.type]; if (kind) f.type = kind; else delete f.type; } }
  if (!f.cat && catHint) f.cat = catHint;
  if (f.type && !f.cat) delete f.type;

  const rest = tokens.filter((t, i) => !used[i] && !STOP.has(t) && !READER_RX.symbols.test(t)).join(" ");
  if (rest && !f.q) f.q = rest; else if (rest && f.q) f.q = `${f.q} ${rest}`;
  const clean = cleanFilters(f as Record<string, unknown>);
  return { f: clean, parts: describeParts(clean), rest };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------
export function describeParts(f: SearchFilters): string[] {
  const p: string[] = [];
  const n = (v?: string) => Number(v).toLocaleString("en-AU");
  if (f.make || f.model) p.push([f.make, f.model].filter(Boolean).join(" "));
  if (f.cat === "cheap") p.push("Under $5,000");
  else if (f.type) p.push(kindLabel(f.cat, f.type) || f.type);
  else if (f.cat && !(f.make && f.model)) p.push(CAT[f.cat]?.label || f.cat);
  if (f.ymin && f.ymin === f.ymax) p.push(f.ymin);
  else if (f.ymin && f.ymax) p.push(`${f.ymin}–${f.ymax}`);
  else if (f.ymin) p.push(`${f.ymin} or newer`);
  else if (f.ymax) p.push(`${f.ymax} or older`);
  if (f.min && f.max) p.push(`${money(+f.min)}–${money(+f.max)}`);
  else if (f.max) p.push(`Under ${money(+f.max)}`);
  else if (f.min) p.push(`Over ${money(+f.min)}`);
  if (f.km) p.push(`Under ${n(f.km)} km`);
  if (f.hrs) p.push(`Under ${n(f.hrs)} hours`);
  if (f.ccmin && f.ccmax) p.push(`${f.ccmin}–${f.ccmax} cc`); else if (f.ccmax) p.push(`Up to ${f.ccmax} cc`); else if (f.ccmin) p.push(`${f.ccmin} cc+`);
  if (f.lams) p.push("LAMS approved");
  if (f.lic) p.push(f.lic === "C" ? "Car licence" : `${f.lic} licence or below`);
  if (f.berths) p.push(`Sleeps ${f.berths}+`);
  if (f.lenmin && f.lenmax) p.push(`${f.lenmin}–${f.lenmax} m`); else if (f.lenmax) p.push(`Up to ${f.lenmax} m`); else if (f.lenmin) p.push(`${f.lenmin} m+`);
  if (f.fuel) p.push(FUELS.find((x) => x[0] === f.fuel)?.[1] || f.fuel);
  if (f.trans) p.push(TRANS.find((x) => x[0] === f.trans)?.[1] || f.trans);
  if (f.drive) p.push(f.drive);
  if (f.state) p.push(f.state);
  if (f.district) p.push(f.district);
  if (f.near) p.push(nearLine(f.near, f.within));
  if (f.pickup) p.push(FILTER_WORDS.pickup);
  if (f.seller) p.push(f.seller === "private" ? "Private sellers" : "Business sellers");
  if (f.cond) p.push(CONDITION_FILTERS.find((x) => x[0] === f.cond)?.[1] || f.cond);
  if (f.rego) p.push(f.rego === "registered" ? "Registered" : "Unregistered");
  if (f.runs) p.push("Starts and drives");
  if (f.inspected) p.push("Inspected by a mechanic");
  if (f.wo) p.push(WRITE_OFFS.find((x) => x[0] === f.wo)?.[1] || "");
  if (f.safety) p.push(`${FILTER_WORDS.safety}: ${SAFETY_RATINGS.find((x) => x[0] === f.safety)?.[1] || f.safety}`);
  if (f.how) p.push(HOW_SOLD.find((x) => x[0] === f.how)?.[1] || "");
  if (f.sale) p.push("In one sale");
  if (f.nores) p.push("No reserve");
  if (f.buynow) p.push("Buy Now");
  if (f.free) p.push("Free shipping");
  if (f.ending) p.push(ENDINGS.find((e) => e[0] === f.ending)?.[1] || "Ending soon");
  if (f.grade) p.push(f.grade === "A" ? "Grade A" : `Grade ${f.grade} or better`);
  if (f.q) p.push(`“${plainWords(f.q)}”`);
  return p;
}

/**
 * What a search is counted as, for Insights and the dealer dashboard (both websites): the filters in words, never the
 * words typed or the place someone searched near (migration 123: where someone searches from is theirs, not a count's).
 */
export function countedSearch(f: SearchFilters): string {
  return describeParts({ ...f, q: undefined, near: undefined, within: undefined }).join(" ");
}
export const describe = (f: SearchFilters) => describeParts(f).join(" · ");
// ---------------------------------------------------------------------------
// The results page's heading and its filters as chips (the new website's, and both apps' from the API's answer: each
// page of results carries its `heading` and `chips`)
// ---------------------------------------------------------------------------
/** The heading, the way the reference site words it ("Toyota Hilux for sale", "Trucks for sale"): the make and model, else the
 *  words searched for, else the category, else what the order shows. Only new, demonstrators or used says so first: "New cars
 *  for sale", "Used Toyota HiLux for sale" (migration 168). */
export function searchHeading(f: SearchFilters): string {
  const c = f.cat ? CAT[f.cat as CategoryKey] : null;
  const mm = [f.make, f.model].filter(Boolean).join(" ");
  const cond = conditionWord(f.cond);
  if (mm) return `${cond ? `${cond} ` : ""}${mm} for sale`;
  if (f.q) return `Results for “${plainWords(f.q)}”`;
  if (c) return `${cond ? `${cond} ${c.label[0].toLowerCase()}${c.label.slice(1)}` : c.label} for sale`;
  return f.sort === "ending" ? "Closing soon" : f.sort === "newest" ? "Just listed" : "Everything for sale";
}
/** The filters someone chose, as chips to take off one at a time: never the category (it has its own row), the order,
 *  what's shown or the words typed (the search box has them). */
export function searchChips(f: SearchFilters): [FilterKey, string][] {
  return FILTER_KEYS.filter((k) => f[k] && !["cat", "sort", "view", "q", "within"].includes(k))
    .map((k): [FilterKey, string] => [k, describeParts((k === "near" ? { near: f.near, within: f.within } : { [k]: f[k] }) as SearchFilters)[0] || String(f[k])])
    .filter(([, l]) => !!l);
}

// ---------------------------------------------------------------------------
// The filters' choices and words (both websites' filter panels, and both apps' filter sheets through shared.json)
// ---------------------------------------------------------------------------
const en = (n: number) => n.toLocaleString("en-AU");
export const FILTER_PRICES: [string, string][] = [1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000, 100000, 150000, 250000]
  .map((p) => [String(p), `$${en(p)}`]);
export const FILTER_KMS: [string, string][] = [10000, 30000, 50000, 75000, 100000, 150000, 200000, 300000, 500000].map((k) => [String(k), `Under ${en(k)} km`]);
/** Trucks and buses: a million kilometres is ordinary. */
export const FILTER_BIG_KMS: [string, string][] = [100000, 200000, 300000, 500000, 750000, 1000000, 1500000].map((k) => [String(k), `Under ${en(k)} km`]);
export const BIG_KM_CATEGORIES = ["trucks", "buses"];
export const FILTER_HOURS: [string, string][] = [100, 250, 500, 1000, 2000, 5000, 10000].map((h) => [String(h), `Under ${en(h)} hrs`]);
export const FILTER_CCS: [string, string][] = [50, 125, 250, 300, 400, 500, 650, 750, 900, 1000, 1200, 1800].map((c) => [String(c), `${c} cc`]);
export const FILTER_LENGTHS: [string, string][] = [3, 4, 5, 6, 7, 8, 10, 12, 15].map((l) => [String(l), `${l} m`]);
export const FILTER_BERTHS: [string, string][] = [1, 2, 3, 4, 5, 6, 8].map((b) => [String(b), `${b}+`]);
export const FILTER_STATES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];
export const FILTER_SELLERS: [string, string][] = [["private", "Private"], ["business", "Business"]];
export const FILTER_REGOS: [string, string][] = [["registered", "Registered"], ["unregistered", "Unregistered"]];
/** Years to pick from: next year, then back this many. */
export const FILTER_YEAR_SPAN = 45;
export const filterYears = (year = new Date().getFullYear()): [string, string][] =>
  Array.from({ length: FILTER_YEAR_SPAN }, (_, i) => String(year + 1 - i)).map((y) => [y, y]);
/** Categories with nothing to fuel (no fuel filter). */
export const NO_FUEL_CATEGORIES = ["trailers", "caravans", "horse-floats"];
export const FILTER_WORDS = {
  title: "Refine", refineSearch: "Refine search",
  /** the heading over the listings found, for a screen reader to go straight to */
  results: "Results",
  category: "Category", everything: "Everything", anyType: (one: string) => `Any ${one} type`,
  type: "Type", bodyStyle: "Body style", style: "Style",
  makeModel: "Make", anyMake: "Any make", anyModel: "Any model",
  /** parts and gear: what a car's or motorbike's part suits, or a helmet's, an outboard's or a stereo's own brand (migration 155) */
  suitsMake: "Suits make", brand: "Brand", anyBrand: "Any brand",
  /** beside Refine, for a category with more kinds than the row shows */
  allTypes: (n: number) => `All ${n} types`,
  price: "Price", noMin: "No min", noMax: "No max",
  year: "Year", from: "From", to: "To",
  kms: "Odometer", anyKms: "Any", hours: "Engine hours", anyHours: "Any hours",
  engineSize: "Engine size (cc)", lams: "LAMS approved",
  licence: "Licence you hold", anyLicence: "Any licence", licenceHint: "Shows what you can drive on that licence.",
  sleeps: "Berths", any: "Any", length: "Length",
  trans: "Transmission", fuel: "Fuel type", drive: "Drive",
  location: "Location", allAustralia: "All locations",
  /** a state's council areas, as the reference site's Refine has its districts (migration 127) */
  district: "District", allDistricts: "All districts",
  /** the reference site's filter (migration 125): only listings the seller lets you pick up; the apps' Pick-up near me turns it on */
  pickup: "Pick-up available",
  seller: "Seller type", listingType: "Listing type", rego: "Registration", writeOff: "Write-off history",
  safety: "Safety rating", safetyHint: "Shows only cars in the Used Car Safety Ratings.",
  condition: "New or used",
  auction: "Buy Now and reserve", nores: "No reserve, or reserve met", buynow: "Buy Now", anyClose: "Closing any time", closing: "Closing",
  shipping: "Shipping", free: "Free shipping",
  sort: "Sort", clear: "Clear all refinements", remove: "Remove", all: "All", searchAll: "Search expired listings",
  show: (n: number | null) => (n == null ? "View results" : `View ${en(n)} ${n === 1 ? "result" : "results"}`),
  count: (n: number) => `Showing ${en(n)} ${n === 1 ? "result" : "results"}`,
  /** over results in the default order, which sellers can pay to be higher in (paidOrder(); register section 119) */
  paid: "Sellers can pay to be higher in this order. Featured ones come first.", paidHow: "How results are ordered",
  /** the search box on a category's results, as the reference site words it */
  searchWithin: (label: string) => `Search within ${label}`,
  searching: "Searching…",
  none: "Nothing matches that yet.", noneLine: "Remove a filter, or try different words.",
  placeholder: "Search cars, boats, bikes, parts…",
};
/** What changing the category clears: its own kinds and the filters only some categories have. */
export const CATEGORY_CLEARS: FilterKey[] = ["type", "cond", "safety", "lams", "lic", "berths", "ccmin", "ccmax", "lenmin", "lenmax", "hrs", "km"];
/** What taking a chip off takes with it (a make takes its model, a state its district); any other chip is just itself. */
export const CHIP_TAKES: Partial<Record<FilterKey, FilterKey[]>> = { make: ["make", "model"], state: ["state", "district"], near: ["near", "within"] };
export const chipTakes = (k: string): string[] => CHIP_TAKES[k as FilterKey] || [k];

/** The groups of filters a category shows, in the order the reference site's Refine lists them: where it is, then a car's make,
 *  year, price and body style, or another category's type first; the rest, then who sells it and how; then ours that
 *  the reference site hasn't (registration, write-off history) and the Buy Now and reserve switches. */
export type FilterGroup = "category" | "state" | "type" | "make" | "cc" | "year" | "length" | "berths" | "price" | "kms" | "hours" | "fuel" | "trans"
  | "lic" | "drive" | "safety" | "cond" | "seller" | "how" | "rego" | "wo" | "shipping" | "auction";
/** Categories without a gearbox to choose (boats, aircraft and what's towed). */
export const NO_TRANS_CATEGORIES = ["boats", "aircraft", "caravans", "trailers", "horse-floats"];
/** Categories whose listings are sent more than picked up: Refine has their Shipping (the reference site's Free shipping filter), and so
 *  does a search across every category. */
export const SHIP_FILTER_CATEGORIES: string[] = [...PARTS_CATEGORIES];
/** Categories with no write-off history (it's a road vehicle's record). */
export const NO_WRITE_OFF_CATEGORIES = ["boats", "aircraft"];
export function filterGroups(cat?: string | null): FilterGroup[] {
  const c = cat && cat !== "cheap" ? CAT[cat as CategoryKey] || null : null;
  const usage = c?.usage || "km";
  const extras: string[] = c?.extras || [];
  const vehicle = usage !== "none";
  const car = !c || cat === "cars";
  const parts = PARTS_CATEGORIES.includes(cat as CategoryKey);
  const g: (FilterGroup | false)[] = [
    "category", "state", !car && "type", (vehicle || parts) && "make", extras.includes("cc") && "cc", vehicle && "year",
    !car && extras.includes("length") && "length", !car && extras.includes("berths") && "berths", "price", car && !!c && "type",
    (!c || saysCondition(cat || "")) && "cond",
    vehicle && !NO_FUEL_CATEGORIES.includes(cat || "") && "fuel", usage === "km" && "kms", (usage === "hours" || extras.includes("hours")) && "hours",
    vehicle && !NO_TRANS_CATEGORIES.includes(cat || "") && "trans", extras.includes("lic") && "lic", vehicle && (!c || extras.includes("drive")) && "drive",
    cat === "cars" && "safety", "seller", "how", vehicle && "rego", vehicle && !NO_WRITE_OFF_CATEGORIES.includes(cat || "") && "wo",
    (!c || SHIP_FILTER_CATEGORIES.includes(cat || "")) && "shipping", "auction",
  ];
  return g.filter((x): x is FilterGroup => !!x);
}
/** The filters each group sets (their keys in the address): what its line in Refine shows, and what clearing it takes. */
export const GROUP_KEYS: Record<FilterGroup, FilterKey[]> = {
  category: ["cat"], state: ["state", "district", "near", "within", "pickup"], type: ["type"], make: ["make", "model"], cc: ["ccmin", "ccmax", "lams"], year: ["ymin", "ymax"],
  length: ["lenmin", "lenmax"], berths: ["berths"], price: ["min", "max"], kms: ["km"], hours: ["hrs"], fuel: ["fuel"], trans: ["trans"],
  lic: ["lic"], drive: ["drive"], safety: ["safety"], cond: ["cond"], seller: ["seller"], how: ["how"], rego: ["rego"], wo: ["wo"], shipping: ["free"], auction: ["nores", "buynow", "ending"],
};
const RANGES: FilterGroup[] = ["year", "price", "kms", "hours", "length", "cc", "berths"];
/** What a group's line says: what's chosen there, else the reference site's "All" (or "Any" for a range, "All locations"). */
export function groupValue(g: FilterGroup, f: SearchFilters): string {
  if (g === "category") return f.cat === "cheap" ? "Under $5,000" : (f.cat && CAT[f.cat as CategoryKey]?.label) || FILTER_WORDS.all;
  if (g === "type") return f.type ? kindLabel(f.cat, f.type) || f.type : FILTER_WORDS.all;
  if (g === "state") {
    const where = f.near ? nearLine(f.near, f.within) : f.state ? [f.district, STATE_NAMES[f.state] || f.state].filter(Boolean).join(", ") : "";
    return [where, f.pickup ? FILTER_WORDS.pickup : ""].filter(Boolean).join(", ") || FILTER_WORDS.allAustralia;
  }
  if (g === "safety") return SAFETY_RATINGS.find((x) => x[0] === f.safety)?.[1] || FILTER_WORDS.any;
  const chosen = Object.fromEntries(GROUP_KEYS[g].filter((k) => f[k]).map((k) => [k, f[k]])) as SearchFilters;
  const parts = describeParts(chosen);
  return parts.length ? parts.join(", ") : RANGES.includes(g) ? FILTER_WORDS.any : FILTER_WORDS.all;
}
const GROUP_TITLES: Record<Exclude<FilterGroup, "type" | "make">, keyof typeof FILTER_WORDS> = {
  category: "category", state: "location", cc: "engineSize", year: "year", length: "length", berths: "sleeps", price: "price",
  kms: "kms", hours: "hours", fuel: "fuel", trans: "trans", lic: "licence", drive: "drive", safety: "safety", cond: "condition", seller: "seller", how: "listingType", rego: "rego",
  wo: "writeOff", shipping: "shipping", auction: "auction",
};
/** A group's name in Refine and on its chip. */
export const groupTitle = (g: FilterGroup, cat?: string | null): string =>
  g === "type" ? filterTypeTitle(cat) : g === "make" ? filterMakeTitle(cat) : String(FILTER_WORDS[GROUP_TITLES[g]]);
/** The most kinds shown beside Refine: a category with more (a motorbike part's 24) has a chip that opens the rest. */
export const QUICK_KINDS = 10;
/** The kinds beside Refine, in the category's own order: all of them, or for a category with a lot of them those with the
 *  most listed (then its first), the one chosen always there; and how many there are when some are left out. */
export function quickKinds(f: SearchFilters, counts: Record<string, number> | null | undefined): { kinds: [string, string][]; all: number | null } {
  const c = f.cat && f.cat !== "cheap" && f.cat !== "cars" ? CAT[f.cat as CategoryKey] : undefined;
  if (!c) return { kinds: [], all: null };
  if (c.kinds.length <= QUICK_KINDS + 2) return { kinds: c.kinds, all: null };
  const rank = (k: string) => (k === f.type ? Infinity : counts?.[k] || 0);
  const top = [...c.kinds].sort((a, b) => rank(b[0]) - rank(a[0])).slice(0, QUICK_KINDS).map(([k]) => k);
  return { kinds: c.kinds.filter(([k]) => top.includes(k)), all: c.kinds.length };
}
/** The filters the reference site puts beside Refine as chips ("Make: All", "Year: Any"), for each kind of category. */
export function quickGroups(cat?: string | null): FilterGroup[] {
  const shown = filterGroups(cat);
  const c = cat || "";
  const want: FilterGroup[] = !c || c === "cheap" || c === "cars" ? ["category", "state", "make", "year", "price", "kms"]
    : c === "motorbikes" ? ["category", "state", "make", "cc", "year", "price"]
    : ["trucks", "buses"].includes(c) ? ["category", "state", "year", "price"]
    : ["boats", "caravans", "trailers"].includes(c) ? ["category", "state", "length", "price"]
    : SHIP_FILTER_CATEGORIES.includes(c) ? ["category", "state", "make", "price"]
    : ["category", "state"];
  return want.filter((g) => shown.includes(g));
}
/** What the type group is called: a car's "Body style", a motorbike's "Style", anything else's "Type" (the reference site's words). */
export const filterTypeTitle = (cat?: string | null): string =>
  cat === "cars" ? FILTER_WORDS.bodyStyle : cat === "motorbikes" ? FILTER_WORDS.style : FILTER_WORDS.type;
/** What the make group is called: a part's "Suits make", a helmet's or an outboard's "Brand", anything else's "Make". */
export const filterMakeTitle = (cat?: string | null): string =>
  OWN_BRAND.includes(cat as CategoryKey) ? FILTER_WORDS.brand : PARTS_CATEGORIES.includes(cat as CategoryKey) ? FILTER_WORDS.suitsMake : FILTER_WORDS.makeModel;
export const filterAnyMake = (cat?: string | null): string => (OWN_BRAND.includes(cat as CategoryKey) ? FILTER_WORDS.anyBrand : FILTER_WORDS.anyMake);
/** What goes with the category being searched ("Also see"), each a search of its own: a motorbike's parts keep its make and
 *  model, since that's what a part suits; a helmet's or an outboard's brand is its own, so those start fresh. */
export function alsoSee(f: SearchFilters): { label: string; f: SearchFilters }[] {
  const own = (c?: string) => OWN_BRAND.includes(c as CategoryKey);
  return (GOES_WITH[f.cat as CategoryKey] ?? []).map((cat) => ({
    label: CAT[cat].label, f: { cat, ...(f.make && !own(f.cat) && !own(cat) ? { make: f.make, ...(f.model ? { model: f.model } : {}) } : {}) },
  }));
}
const byCount = (counts: Record<string, number> | null | undefined) =>
  Object.entries(counts || {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
/** The makes to pick from: those with listings first (most first, then A to Z), then the rest of the category's A to Z;
 *  the one chosen is always there. */
export function filterMakes(f: SearchFilters, facets: Pick<Facets, "makes"> | null): string[] {
  const cat = f.cat && f.cat !== "cheap" && CAT[f.cat as CategoryKey] ? f.cat : undefined;
  const live = byCount(facets?.makes).map(([m]) => m);
  const all = [...live, ...makesFor(cat).filter((m) => !live.includes(m)).sort()];
  if (f.make && !all.includes(f.make)) all.unshift(f.make);
  return all;
}
/** The chosen make's models: those with listings first (most first, then A to Z), then the rest it's known for; the one
 *  chosen is always there. */
export function filterModels(f: SearchFilters, facets: Pick<Facets, "models"> | null): string[] {
  if (!f.make) return [];
  const cat = f.cat && f.cat !== "cheap" && CAT[f.cat as CategoryKey] ? f.cat : undefined;
  const lead = f.make.toLowerCase() + "|";
  const live = byCount(Object.fromEntries(Object.entries(facets?.models || {}).filter(([k]) => k.toLowerCase().startsWith(lead)))).map(([k]) => k.split("|")[1]);
  const all = [...live, ...modelsFor(f.make, cat).filter((m) => !live.some((x) => x.toLowerCase() === m.toLowerCase()))];
  if (f.model && !all.some((m) => m.toLowerCase() === f.model!.toLowerCase())) all.unshift(f.model);
  return all;
}
/** A state's districts to pick from in Refine (migration 127): its council areas A to Z, as the caller gives them (the
 *  website's search filters pass DISTRICTS[state] from districts.ts, the apps shared.json's, so this module never carries
 *  the list); none for a state with only one, or before a state is chosen; the one chosen is always there. */
export function filterDistricts(list: readonly string[] | null | undefined, f: SearchFilters): string[] {
  if (!f.state) return [];
  const all = list && list.length > 1 ? [...list] : [];
  if (f.district && !all.includes(f.district)) all.unshift(f.district);
  return all;
}
/** A count beside a choice: " (1,234)", or nothing before the counts are in. */
export const filterCount = (n: number | null | undefined) => (n == null ? "" : ` (${en(n)})`);

/** Saving a search, for an alert when something new matches (the first website's words). */
export const SAVE_SEARCH = { save: "Save this search", category: "Save this category", saving: "Saving…", saved: "Saved. We’ll alert you to new matches" };
/** the reference site's words for saving: "Save this category" while only a category (and its order) is chosen, else "Save this search". */
export const saveLabel = (f: SearchFilters): string =>
  Object.keys(f).every((k) => ["cat", "sort", "view"].includes(k)) && !!f.cat ? SAVE_SEARCH.category : SAVE_SEARCH.save;

export function heading(f: SearchFilters) {
  if (f.view === "offers") return "Make an offer.";
  if (f.view === "closed") return "Recently closed.";
  if (f.make && f.model) return `${f.make} ${f.model}.`;
  if (f.make) return `${f.make}.`;
  if (f.type) return `${kindLabel(f.cat, f.type)}s.`.replace(/ss\.$/, "s.");
  if (f.cat === "cheap") return "Under $5,000.";
  if (f.cat && CAT[f.cat]) return `${CAT[f.cat].label}.`;
  if (f.q) return "Search results.";
  return "Auctions.";
}

// ---------------------------------------------------------------------------
// Typeahead
// ---------------------------------------------------------------------------
export interface Facets {
  total?: number; cats?: Record<string, number>; cheap?: number; makes?: Record<string, number>; models?: Record<string, number>; states?: Record<string, number>; types?: Record<string, number>;
  /** each of the chosen state's districts with what's live there (migration 127); none without a state */
  districts?: Record<string, number>;
  fuels?: Record<string, number>; trans?: Record<string, number>; drives?: Record<string, number>;
  /** the stores on show with what each has live (store_names(), migration 66), for the search bar's suggestions */
  stores?: { slug: string; name: string; n: number }[];
}
/** One line under the search bar. "district" and "near" are the API's alone: it has the list of towns (Search/PlaceReader.cs). */
export interface Suggestion { kind: "smart" | "model" | "make" | "category" | "type" | "state" | "district" | "near" | "store" | "lot" | "keyword"; label: string; sub?: string; f: SearchFilters; count?: number; href: string }
/** At most this many stores among the suggestions (the reference site: "your Store name appears in autosuggest"). */
export const STORE_SUGGESTIONS = 2;

interface Candidate { label: string; sub: string; keys: string[]; f: SearchFilters; kind: Suggestion["kind"]; count?: number; weight: number }
let CANDIDATES: Candidate[] | null = null;
// only what the marketplace sells is suggested (the reference site's categories): utes and vans are kinds of car, as the
// reader reads them, and a make with nothing for sale here isn't suggested at all
const SOLD = new Set<string>(MARKET_CATEGORIES);
const soldAs = (cat: string) => (cat === "utes" || cat === "vans" ? "cars" : cat);
function candidates(): Candidate[] {
  if (CANDIDATES) return CANDIDATES;
  const out: Candidate[] = [];
  CATEGORIES.forEach((c) => {
    if (!SOLD.has(c.key)) return;
    out.push({ label: c.label, sub: "Category", keys: [norm(c.label), norm(c.short), ...KIND_WORDS.filter((k) => k[1] === c.key && !k[2]).map((k) => norm(k[0]))], f: { cat: c.key }, kind: "category", weight: 40 });
    c.kinds.forEach(([k, label]) => out.push({ label, sub: c.short, keys: [norm(label), ...KIND_WORDS.filter((w) => w[1] === c.key && w[2] === k).map((w) => norm(w[0]))], f: { cat: c.key, type: k }, kind: "type", weight: 30 }));
  });
  Object.entries(MAKES).forEach(([make, cats], i) => {
    const catKeys = [...new Set(Object.keys(cats).map(soldAs))].filter((k) => SOLD.has(k)) as CategoryKey[];
    if (!catKeys.length) return;
    out.push({ label: make, sub: catKeys.length === 1 ? CAT[catKeys[0]].short : "All models", keys: [norm(make), compress(make)], f: { make }, kind: "make", weight: 35 - Math.min(i, 30) * 0.3 });
    for (const [listed, models] of Object.entries(cats)) {
      const cat = soldAs(listed) as CategoryKey;
      if (!SOLD.has(cat)) continue;
      for (const model of models!) {
        out.push({ label: `${make} ${model}`, sub: CAT[cat].short, keys: [norm(model), compress(model), spaced(model), norm(`${make} ${model}`), compress(make + model)], f: { make, model, cat }, kind: "model", weight: 25 - Math.min(i, 30) * 0.3 });
      }
    }
  });
  Object.entries(STATE_NAMES).forEach(([st, name]) => out.push({ label: name, sub: "Location", keys: [norm(name), st.toLowerCase()], f: { state: st }, kind: "state", weight: 20 }));
  CANDIDATES = out;
  return out;
}

/** Suggestions for the search bar as someone types. Runs in the browser, no server round trip. */
export function suggest(input: string, facets?: Facets | null, limit = 8): Suggestion[] {
  const text = norm(input || "");
  const out: Suggestion[] = [];
  if (!text) return out;
  if (READER_RX.typedListing.test(text)) out.push({ kind: "lot", label: `Go to listing #${text.replace("#", "")}`, sub: "Listing number", f: {}, href: `/lot/${encodeURIComponent(text.replace("#", ""))}` });
  const parsed = parseQuery(input);
  const structured = Object.keys(parsed.f).some((k) => k !== "q");
  // the words before the one being typed
  const tokens = text.split(" ");
  const frags = [tokens.slice(-3).join(" "), tokens.slice(-2).join(" "), tokens.slice(-1).join(" ")].filter((x, i, a) => x && a.indexOf(x) === i);
  const countOf = (c: Candidate) => {
    if (!facets) return undefined;
    if (c.kind === "category") return facets.cats?.[c.f.cat!] ?? 0;
    if (c.kind === "make") return facets.makes?.[c.f.make!] ?? 0;
    if (c.kind === "model") return facets.models?.[`${c.f.make}|${c.f.model}`] ?? 0;
    if (c.kind === "state") return facets.states?.[c.f.state!] ?? 0;
    return undefined;
  };
  const scored: { c: Candidate; score: number; frag: string }[] = [];
  for (const c of candidates()) {
    let best = 0, bestFrag = "";
    for (const frag of frags) {
      if (frag.length < 2 && !READER_RX.oneDigit.test(frag)) continue;
      for (const k of c.keys) {
        let sc = 0;
        if (k === frag) sc = 100; else if (k.startsWith(frag)) sc = 70 - Math.min(k.length - frag.length, 20); else if (k.split(" ").some((w) => w.startsWith(frag) && frag.length >= 3)) sc = 45;
        if (sc) { sc += frag.split(" ").length * 8; if (sc > best) { best = sc; bestFrag = frag; } }
      }
    }
    if (!best) continue;
    const cnt = countOf(c);
    // the make already chosen narrows model suggestions
    if (parsed.f.make && c.kind === "model" && c.f.make !== parsed.f.make && !bestFrag.includes(" ")) continue;
    scored.push({ c, score: best + c.weight + (cnt ? Math.min(Math.log2(cnt + 1) * 4, 20) : 0), frag: bestFrag });
  }
  scored.sort((a, b) => b.score - a.score);
  // stores by name (migration 66), scored the same way: the best that match go after the rest, before the keyword search
  const shops: { slug: string; name: string; n: number; score: number }[] = [];
  for (const st of facets?.stores || []) {
    if (!st || typeof st.name !== "string" || typeof st.slug !== "string") continue;
    const keys = [norm(st.name), compress(st.name)];
    let best = 0;
    for (const frag of frags) {
      if (frag.length < 2) continue;
      for (const k of keys) {
        let sc = 0;
        if (k === frag) sc = 100; else if (k.startsWith(frag)) sc = 70 - Math.min(k.length - frag.length, 20); else if (frag.length >= 3 && k.split(" ").some((w) => w.startsWith(frag))) sc = 45;
        if (sc) { sc += frag.split(" ").length * 8; if (sc > best) best = sc; }
      }
    }
    if (best) shops.push({ slug: st.slug, name: st.name, n: Number(st.n) || 0, score: best });
  }
  shops.sort((a, b) => b.score - a.score);
  // (a short list keeps a place for the rest: no store under a list of 3)
  const stores = shops.slice(0, Math.min(STORE_SUGGESTIONS, Math.max(0, limit - 2)));
  const seen = new Set<string>();
  for (const { c, frag } of scored) {
    if (out.length >= limit - 1 - stores.length) break;
    if (seen.has(c.label)) continue;
    seen.add(c.label);
    // keep whatever else was typed ("under 30k qld ...") and add this choice
    const before = text.endsWith(frag) ? text.slice(0, text.length - frag.length) : text;
    const base = parseQuery(before).f;
    const f = cleanFilters({ ...base, ...c.f, ...(c.f.make && base.make && base.make !== c.f.make ? { model: c.f.model } : {}) });
    if (c.kind === "make" && !c.f.model) delete f.model;
    if (f.q) f.q = asTyped(f.q);
    const cnt = countOf(c);
    out.push({ kind: c.kind, label: c.label, sub: c.sub, f, count: cnt, href: searchHref(f) });
  }
  for (const st of stores) out.push({ kind: "store", label: st.name, sub: "Store", f: {}, count: st.n, href: `/stores/${st.slug}` });
  if (structured) {
    const lbl = parsed.parts.join(" · ");
    const f: SearchFilters = parsed.f.q ? { ...parsed.f, q: asTyped(parsed.f.q) } : parsed.f;
    if (!out.some((o) => o.label === lbl)) out.unshift({ kind: "smart", label: lbl, sub: "Search", f, href: searchHref(f) });
  }
  // the words just as they're typed, when they could be a title's: "supreme" is a caravan's make, and a polish
  if (!structured || parsed.rest || !READER_RX.anyDigit.test(text)) {
    const said = plainWords(input.trim());
    const f: SearchFilters = structured ? { q: asTyped(said) } : parsed.f;
    out.push({ kind: "keyword", label: `Search all listings for “${said}”`, f, href: searchHref(f) });
  }
  return out.slice(0, limit + 1);
}
