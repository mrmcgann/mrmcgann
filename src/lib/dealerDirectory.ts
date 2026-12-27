// The dealer directory (migration 110; register section 63): the reference site's Dealer Directory, the Tyrebiter way. Every
// business with a store on show, A to Z (nobody pays to be higher), under its state and its suburb, and among a kind of
// dealer while it has that kind for sale; and (migration 111, register section 64) among a make's dealers once our team
// has checked it's an authorised dealer for that make. Its addresses, titles and words, pure: the website, its server and
// the tests.
import { CAT } from "./vehicles.ts";
import { makeOfSlug } from "./dealerMakes.ts";
import { DISCOVER_ORDER, MARKET_CATEGORIES } from "./marketplace.ts";
import { STATE_PLACES } from "./stores.ts";
import { STORE_PAGE } from "./pageWords.ts";

/** How many dealers a page shows (the reference site's 24; dealer_directory_per()). */
export const DIRECTORY_PER = 24;
/** The states, A to Z by name (as the directory's lists and its "Where" box have them). */
export const DIRECTORY_STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"];
/** The states' names, as a list of places has them ("Northern Territory"). */
export const DIRECTORY_STATE_NAMES: Record<string, string> = { ACT: "Australian Capital Territory", NSW: "New South Wales", NT: "Northern Territory",
  QLD: "Queensland", SA: "South Australia", TAS: "Tasmania", VIC: "Victoria", WA: "Western Australia" };

/** Each kind of dealer, by what it has for sale (the reference site's "Dealer Types": "Boat Dealers", "Motorcycle Dealers"). */
export const DEALER_TYPES: Record<string, string> = {
  cars: "Car dealers", motorbikes: "Motorbike dealers", boats: "Boat dealers", "car-parts": "Car parts dealers", "motorbike-parts": "Motorbike parts dealers", "motorbike-gear": "Motorbike gear dealers", "boat-parts": "Boat parts dealers", aircraft: "Aircraft dealers",
  buses: "Bus dealers", "car-stereos": "Car stereo dealers", caravans: "Caravan & motorhome dealers", "horse-floats": "Horse float dealers",
  "specialist-cars": "Specialist car dealers", trailers: "Trailer dealers", trucks: "Truck dealers", "wrecked-cars": "Wrecked car dealers",
};
/** The kinds in the marketplace's own order (DISCOVER_ORDER). */
export const DEALER_TYPE_ORDER: string[] = DISCOVER_ORDER.filter((k) => MARKET_CATEGORIES.includes(k));
export const isDealerType = (k: string | null | undefined): boolean => !!k && Object.hasOwn(DEALER_TYPES, k) && MARKET_CATEGORIES.includes(k);
export const isDirectoryState = (s: string | null | undefined): boolean => !!s && DIRECTORY_STATES.includes(s.toUpperCase());

/** A suburb as the directory's address has it (dealer_town_slug()): "Mount Gravatt East" is mount-gravatt-east. */
export function townSlug(suburb: string | null | undefined): string | null {
  const s = String(suburb ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s || null;
}
const TOWN_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Which page of the directory an address is (/dealers, /dealers/qld, /dealers/qld/yatala, /dealers/boats,
 *  /dealers/qld/boats; a make's, /dealers/make/toyota and /dealers/make/toyota/qld), or null for one there isn't. A kind
 *  wins over a suburb of the same name; a make has its own part of the address, so it never meets one. */
export interface DirectoryPlace { state: string | null; town: string | null; type: string | null; make?: string | null }
export function directoryPlace(a?: string | null, b?: string | null, make?: string | null, makeState?: string | null): DirectoryPlace | null {
  if (make != null) {
    const m = String(make).toLowerCase(), st = String(makeState ?? "").toLowerCase();
    if (!makeOfSlug(m) || (st && !isDirectoryState(st))) return null;
    return { state: st ? st.toUpperCase() : null, town: null, type: null, make: m };
  }
  const x = String(a ?? "").toLowerCase(), y = String(b ?? "").toLowerCase();
  if (!x) return y ? null : { state: null, town: null, type: null };
  if (isDirectoryState(x)) {
    if (!y) return { state: x.toUpperCase(), town: null, type: null };
    if (isDealerType(y)) return { state: x.toUpperCase(), town: null, type: y };
    return TOWN_SLUG.test(y) && y.length <= 60 ? { state: x.toUpperCase(), town: y, type: null } : null;
  }
  if (isDealerType(x) && !y) return { state: null, town: null, type: x };
  return null;
}

/** A page's address: its place, then a search and a page past the first. */
export function directoryHref(p: Partial<DirectoryPlace> & { q?: string | null; page?: number | null }): string {
  const state = p.state && isDirectoryState(p.state) ? p.state.toLowerCase() : null;
  const path = p.make ? ["/dealers/make", p.make.toLowerCase(), state].filter(Boolean).join("/")
    : ["/dealers", state, state && p.town ? p.town : null, p.type && isDealerType(p.type) && !(state && p.town) ? p.type : null].filter(Boolean).join("/");
  const q = new URLSearchParams();
  const words = String(p.q ?? "").replace(/\s+/g, " ").trim();
  if (words) q.set("q", words);
  if (p.page && p.page > 1) q.set("page", String(Math.floor(p.page)));
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** A state in a sentence: "Queensland", "the Northern Territory"; Australia for none. */
export const placeIn = (state: string | null | undefined): string => (state ? STATE_PLACES[state.toUpperCase()] || state : "Australia");

/** A make's name from its address ("mercedes-benz" is Mercedes-Benz). */
const makeName = (slug: string | null | undefined): string => makeOfSlug(slug) || String(slug ?? "");
/** A make's dealers in a place: "Toyota dealers in Queensland", "Toyota dealers in Australia". */
export const makeIn = (slug: string, state?: string | null): string => `${makeName(slug)} dealers in ${placeIn(state)}`;

/** The page's heading: "Dealer directory", "Dealers in Queensland", "Dealers in Yatala, Queensland", "Boat dealers in
 *  Australia", "Boat dealers in Queensland", "Toyota dealers in Queensland". */
export function directoryTitle(p: DirectoryPlace, townName?: string | null): string {
  if (p.make) return makeIn(p.make, p.state);
  if (p.town && p.state) return `Dealers in ${townName || p.town}, ${DIRECTORY_STATE_NAMES[p.state] || p.state}`;
  if (p.type) return `${DEALER_TYPES[p.type] || "Dealers"} in ${placeIn(p.state)}`;
  if (p.state) return `Dealers in ${placeIn(p.state)}`;
  return DIRECTORY_WORDS.title;
}
const where = (p: DirectoryPlace, townName?: string | null) => (p.town && p.state ? `${townName || p.town}, ${DIRECTORY_STATE_NAMES[p.state] || p.state}` : placeIn(p.state));
const forSale = (type: string) => (CAT[type]?.label || type).toLowerCase();

/** What the page is for, under its heading. */
export function directoryLede(p: DirectoryPlace, townName?: string | null): string {
  if (p.make) {
    const name = makeName(p.make);
    return `Authorised ${name} dealers in ${placeIn(p.state)} selling on Tyrebiter, A to Z. We check each one is on ${name}'s own dealer list before it shows here, and again every year.`;
  }
  if (p.type) return `Businesses in ${placeIn(p.state)} with ${forSale(p.type)} for sale on Tyrebiter now, A to Z. See where each one is and get in touch.`;
  if (p.state) return `Find dealers in ${where(p, townName)} on Tyrebiter. See what each one has for sale and get in touch, or look in other places.`;
  return "Every business with a store on Tyrebiter, A to Z. See where each one is, call them, or look at what they have for sale.";
}

/** For search engines: 70 to 160 characters (what the nightly audit asks: seoChecks.ts). */
export function directoryDescription(p: DirectoryPlace, townName?: string | null): string {
  if (p.make) {
    const name = makeName(p.make);
    const full = `Find authorised ${name} dealers in ${placeIn(p.state)} on Tyrebiter, A to Z, with their addresses, phone numbers and what they have for sale.`;
    return full.length <= 160 ? full : `Find authorised ${name} dealers in ${placeIn(p.state)} on Tyrebiter: addresses, phone numbers and what they sell.`;
  }
  if (p.type) return `Find ${(DEALER_TYPES[p.type] || "dealers").toLowerCase()} in ${placeIn(p.state)} on Tyrebiter, A to Z, with their addresses, phone numbers and what they have for sale.`;
  if (p.state) {
    const full = `Find dealers in ${where(p, townName)} on Tyrebiter: their addresses, phone numbers and what they have for sale, A to Z.`;
    return full.length <= 160 ? full : `Find dealers in ${townName || p.town} on Tyrebiter: addresses, phone numbers and what they have for sale.`;
  }
  return "Find dealers all over Australia on Tyrebiter: each business's address, phone number and what it has for sale, A to Z by state and suburb.";
}

/** "1 dealer found", "18 dealers found" (the reference site's "18 Dealers found"). */
export const foundLine = (n: number): string => (n === 0 ? "No dealers found" : n === 1 ? "1 dealer found" : `${n.toLocaleString("en-AU")} dealers found`);
/** How many listings a dealer has live: the store page's own words ("12 listings"). */
export const listingsLine = (n: number): string => STORE_PAGE.locationCount(n);

/** A phone number to ring from a link: its numbers, and a + it starts with. */
export const phoneHref = (phone: string): string => `tel:${String(phone).trim().replace(/(?!^\+)[^0-9]/g, "")}`;

/** One kind with its place: "Boat dealers in Queensland". */
export const typeIn = (type: string, state?: string | null): string => `${DEALER_TYPES[type] || "Dealers"} in ${placeIn(state)}`;

export const DIRECTORY_WORDS = {
  title: "Dealer directory",
  categories: "All dealer categories",
  categoriesLede: "Every place, make and kind of dealer in the directory, each with how many there are.",
  categoriesDescription: "Every place, make and kind of dealer on Tyrebiter: dealers by state and suburb, by make, and car, boat, motorbike and truck dealers, A to Z.",
  allDealers: "All dealers",
  dealerTypes: "Dealer types",
  where: "State (optional)",
  everywhere: "All of Australia",
  search: "Search for a dealer (optional)",
  searchHint: "Name, suburb or postcode",
  go: "Search",
  note: "Listed by name, A to Z: nobody pays to be higher. Each is a business with a store on Tyrebiter.",
  byState: "Dealers by state",
  bySuburb: "Dealers by suburb",
  suburbsIn: (place: string) => `Suburbs in ${place}`,
  otherSuburbs: (place: string) => `Other suburbs in ${place}`,
  typesIn: (place: string) => `Dealer types in ${place}`,
  typesBy: (kind: string) => `${kind} by state`,
  count: (name: string, n: number) => `${name} (${n})`,
  empty: "No dealers yet.",
  emptyHere: (who: string, place: string) => `No ${who} in ${place} yet.`,
  openStore: "Open a store for your business ›",
  noMatch: "No dealers match that.",
  showAll: "Show every dealer",
  pageOf: (n: number, of: number) => `Page ${n} of ${of}`,
  prev: "Previous",
  next: "Next",
  pages: "Pages",
  directory: "Dealer directory ›",
  // a store's page: more of them where it is
  moreIn: (town: string) => `More dealers in ${town} ›`,
  // dealers by make (migration 111): each checked on the maker's own dealer list
  byMake: "Dealers by make",
  makesIn: (place: string) => `Dealers by make in ${place}`,
  makeBy: (make: string) => `${make} dealers by state`,
  makeDealers: (make: string) => `${make} dealers`,
  authorised: (make: string, kinds: string) => (kinds ? `Authorised ${make} dealer: ${kinds}` : `Authorised ${make} dealer`),
  failed: "The directory didn't load. Try again in a moment.",
};

/** The directory's pages for the sitemap (from dealer_directory_index()): each state, suburb and kind with a dealer, each
 *  kind in each state, and each make with a checked dealer, in Australia and in each state. A suburb that a kind's address
 *  would hide is left out. */
export interface DirectoryIndex {
  total?: number;
  states?: { state: string; dealers: number }[];
  towns?: { state: string; slug: string; name: string; dealers: number }[];
  types?: { type: string; dealers: number }[];
  state_types?: { state: string; type: string; dealers: number }[];
  /** each make with a checked dealer, and each make in each state (migration 111) */
  makes?: { slug: string; name: string; dealers: number }[];
  make_states?: { slug: string; name: string; state: string; dealers: number }[];
}
export function directoryPaths(index: DirectoryIndex | null | undefined): string[] {
  const out = new Set<string>();
  for (const s of index?.states || []) if (isDirectoryState(s.state) && s.dealers > 0) out.add(directoryHref({ state: s.state }));
  for (const t of index?.towns || []) {
    if (isDirectoryState(t.state) && TOWN_SLUG.test(String(t.slug)) && !isDealerType(t.slug) && t.dealers > 0) out.add(directoryHref({ state: t.state, town: t.slug }));
  }
  for (const t of index?.types || []) if (isDealerType(t.type) && t.dealers > 0) out.add(directoryHref({ type: t.type }));
  for (const t of index?.state_types || []) if (isDirectoryState(t.state) && isDealerType(t.type) && t.dealers > 0) out.add(directoryHref({ state: t.state, type: t.type }));
  for (const m of index?.makes || []) if (makeOfSlug(m.slug) && m.dealers > 0) out.add(directoryHref({ make: m.slug }));
  for (const m of index?.make_states || []) if (makeOfSlug(m.slug) && isDirectoryState(m.state) && m.dealers > 0) out.add(directoryHref({ make: m.slug, state: m.state }));
  return [...out];
}
