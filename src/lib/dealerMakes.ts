// Dealers by make (migration 111; register section 64): the reference site's "Dealers by Make" ("Nissan Dealers in NZ"), the
// one part of its dealer directory that says something about a business: that the maker authorised it. So here a business
// asks us to show a make it's an authorised dealer for, and for what (Isuzu's trucks and its utes are different dealer
// networks); our team checks the maker's own dealer list before it shows, and again every year. Then its store page says
// it's an authorised dealer for that make, and the directory lists it among that make's dealers. A make's name in words
// only, never a maker's logo. The words, choices and checks, pure: the website, the API (shared.json "stores"), both apps,
// and the database's own lists and refusals word for word (tests/unit/dealermakes.test.mjs).
import { CAT } from "./vehicles.ts";
import { marketMakeGroups } from "./makes.ts";
import { slugify } from "./seo.ts";
import { serviceLinkOk } from "./dealerServices.ts";
import { STORE_PAGE } from "./pageWords.ts";

/** What a make can be for (dealer_make_categories()): the marketplace's categories that have makes, in its own order. */
export const MAKE_CATEGORIES = ["cars", "motorbikes", "boats", "buses", "caravans", "trailers", "trucks"] as const;
export type MakeCategory = (typeof MAKE_CATEGORIES)[number];
export const isMakeCategory = (k: unknown): k is MakeCategory => typeof k === "string" && (MAKE_CATEGORIES as readonly string[]).includes(k);
/** Each as a sentence says it (dealer_make_kind()): "Toyota (cars and buses)". */
export const MAKE_KINDS: Record<MakeCategory, string> = {
  cars: "cars", motorbikes: "motorbikes", boats: "boats", buses: "buses", caravans: "caravans and motorhomes", trailers: "trailers", trucks: "trucks",
};
/** How many makes a store can show or have waiting (store_makes_max()). */
export const STORE_MAKES_MAX = 30;

/** A make's address (dealer_make_slug()): the makes pages' own, "Mercedes-Benz" is mercedes-benz. */
export const makeSlug = (make: string): string => slugify(make);

/** Each kind, and the makes our list has for it (the makes pages' groups: a ute's or van's make is a car's). */
export function makeChoices(): { key: MakeCategory; label: string; makes: string[] }[] {
  const groups = marketMakeGroups();
  return MAKE_CATEGORIES.map((key) => ({ key, label: CAT[key]?.label || key, makes: groups.find((g) => g.key === key)?.makes ?? [] }));
}
/** Every make a business can be checked for, A to Z. */
export const checkableMakes = (): string[] => [...new Set(makeChoices().flatMap((g) => g.makes))].sort((a, b) => a.localeCompare(b));

/** A make as our list writes it, for what it's for ("toyota" for cars is Toyota), or null for one it hasn't. */
export function makeFor(category: string, make: string): string | null {
  const t = String(make ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return makeChoices().find((g) => g.key === category)?.makes.find((m) => m.toLowerCase() === t) ?? null;
}
/** The make a page's address is for ("mercedes-benz" is Mercedes-Benz), or null for one there isn't. */
export function makeOfSlug(slug: string | null | undefined): string | null {
  const s = String(slug ?? "").toLowerCase();
  return s ? checkableMakes().find((m) => makeSlug(m) === s) ?? null : null;
}

/** "a", "a and b", "a, b and c". */
export function andList(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
/** What a make is checked for, in a sentence, in the marketplace's order: "cars and buses". */
export function kindsLine(categories: readonly string[] | null | undefined): string {
  return andList(MAKE_CATEGORIES.filter((k) => (categories || []).includes(k)).map((k) => MAKE_KINDS[k]));
}
/** A make with what it's for: "Toyota (cars)". */
export const makeWhat = (make: string, category: string): string => `${make} (${MAKE_KINDS[category as MakeCategory] ?? category})`;

/** A make a store shows (store_makes_shown(), and each dealer's in the directory). */
export interface ShownMake { make: string; slug: string; categories: string[] }
/** The makes a store is an authorised dealer for, in a sentence: "Toyota (cars and buses) and Isuzu (trucks)". */
export function authorisedLine(makes: readonly ShownMake[] | null | undefined): string {
  return andList((makes || []).filter((m) => m && m.make).map((m) => (kindsLine(m.categories) ? `${m.make} (${kindsLine(m.categories)})` : m.make)));
}

/** The same as a sentence, as the apps show it on a store's page: "Authorised dealer for Toyota (cars and buses)." */
export function authorisedSentence(makes: readonly ShownMake[] | null | undefined): string {
  const line = authorisedLine(makes);
  return line ? `${STORE_PAGE.authorised} ${line}.` : "";
}

/** The database's refusals that the page can see first, word for word. */
export const MAKE_ERRORS = {
  category: "Choose what you sell.",
  make: "Choose a make.",
  link: "The link needs to start https:// and be the address of a page on the maker's website.",
};
/** What's wrong with an ask before it's sent, or null. */
export function makeProblem(f: { category?: string | null; make?: string | null; link?: string | null }): string | null {
  if (!isMakeCategory(f.category)) return MAKE_ERRORS.category;
  if (!makeFor(f.category, String(f.make ?? ""))) return MAKE_ERRORS.make;
  const link = String(f.link ?? "").trim();
  if (link && !serviceLinkOk(link)) return MAKE_ERRORS.link;
  return null;
}

/** One of a store's makes on the dealer dashboard (store_makes()). */
export interface StoreMakeRow {
  id: number; category: string; make: string; slug: string; status: "asked" | "approved" | "declined" | "removed";
  link: string | null; asked_at: string; by: string | null; checked_at: string | null; ended_at: string | null; ours: boolean; why: string | null;
}
export interface StoreMakesData { store: { name: string; slug: string; state: string | null; live: boolean }; max: number; makes: StoreMakeRow[] }

/** The dealer dashboard's Authorised makes page (/dealer/makes). */
export const MAKES_PAGE = {
  title: "Authorised makes",
  lede: "If your business is an authorised dealer for a make, such as Toyota or Yamaha, ask us to show it. We check the maker's own dealer list, then your store page says you're an authorised dealer, and our dealer directory lists you among that make's dealers.",
  notLive: "Your store isn't on show at the moment: your makes show once it is.",
  yours: "Your makes",
  none: "None yet. Ask us to check one below.",
  shown: (day: string) => `Checked ${day}: on your store page and in the dealer directory`,
  waiting: (day: string, by: string | null) => `Waiting for us to check it (asked ${day}${by ? ` by ${by}` : ""})`,
  declined: (day: string, why: string) => `We couldn't add it (${day}): ${why}`,
  removedByUs: (day: string, why: string) => `Taken off by Tyrebiter (${day}): ${why}`,
  removed: (day: string) => `Taken off ${day}`,
  see: "See it in the directory",
  cancel: "Cancel",
  cancelLabel: (what: string) => `Cancel the ask to check ${what}`,
  remove: "Take it off",
  removeLabel: (what: string) => `Take ${what} off your store`,
  removeAsk: (what: string) => `Take ${what} off your store? It stops showing straight away.`,
  removeYes: "Yes, take it off",
  keep: "Keep it",
  add: "Ask us to check a make",
  category: "What you sell",
  pick: "Choose…",
  make: "Make",
  link: "Where the maker lists you (optional)",
  linkHint: "The page on the maker's own website that lists your business as a dealer, to help us check.",
  ask: "Ask us to check it",
  asking: "Asking…",
  asked: (what: string) => `We'll check ${what} on the maker's own dealer list, usually within two business days.`,
  cancelled: "Your ask is cancelled.",
  removedNote: (what: string) => `${what} no longer shows on your store.`,
  count: (n: number, max: number) => `${n} of ${max} makes`,
  rules: "Ask only for makes your business is authorised to sell by the maker, or by its Australian distributor. We check each one on the maker's own dealer list before it shows, and again every year. If your business stops being an authorised dealer for a make, take it off straight away.",
  contact: "Contact us",
  loading: "Getting your makes…",
  failed: "Your makes didn't load.",
  again: "Try again",
};
