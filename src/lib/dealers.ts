/**
 * Dealer packages (migration 75), the reference site's way: a level and how many listings it covers at once, by the month on a
 * business's store. The reference site's rates for each listing, in Australian dollars; each level's listings shown its own way and
 * placed in search by it; no listing fee up to the package's number. Both websites' words, and the API's through
 * shared.json "dealers". Never a number of views or enquiries (ACL s 4): what each level does, nothing it might bring.
 */
import { storePrice } from "./stores.ts";

export const DEALER_TIERS = ["lite", "standard", "enhanced", "premium", "ultimate"] as const;
export type DealerTier = (typeof DEALER_TIERS)[number];
/** A store's plan: the store on its own, or a dealer package's level. */
export type StorePlan = "store" | DealerTier;
export const isDealerTier = (x: unknown): x is DealerTier => typeof x === "string" && (DEALER_TIERS as readonly string[]).includes(x);
export const isStorePlan = (x: unknown): x is StorePlan => x === "store" || isDealerTier(x);

/** What a level lists each listing with (dealer_plan() in the database). */
export const DEALER_PLAN: Record<DealerTier, { package: "basic" | "standard" | "premium"; extras: string[] }> = {
  lite: { package: "basic", extras: [] },
  standard: { package: "standard", extras: [] },
  enhanced: { package: "standard", extras: ["highlight"] },
  premium: { package: "premium", extras: [] },
  ultimate: { package: "premium", extras: [] },
};

/** Each listing a month, GST included (settings selling.dealer_packages): the reference site's rates in Australian dollars. */
export const DEALER_DEFAULT_PRICES: Record<DealerTier, number> = { lite: 47.3, standard: 81.4, enhanced: 95.7, premium: 162.8, ultimate: 234.3 };
export const DEALER_DEFAULT_LIMITS = { min: 10, max: 500 };
const DEFAULT_PRICES = DEALER_DEFAULT_PRICES;
const DEFAULT_LIMITS = DEALER_DEFAULT_LIMITS;

type Selling = { dealer_packages?: unknown; dealer_limits?: unknown; store_price?: unknown } | null | undefined;

export function dealerPrices(selling: Selling): Record<DealerTier, number> {
  const p = (selling?.dealer_packages || {}) as Record<string, unknown>;
  return Object.fromEntries(DEALER_TIERS.map((t) => [t, Number(p[t]) > 0 ? Number(p[t]) : DEFAULT_PRICES[t]])) as Record<DealerTier, number>;
}

/** The fewest and most listings a package covers at once (settings selling.dealer_limits). */
export function dealerLimits(selling: Selling): { min: number; max: number } {
  const l = (selling?.dealer_limits || {}) as { min?: unknown; max?: unknown };
  const min = Number.isInteger(Number(l.min)) && Number(l.min) > 0 ? Number(l.min) : DEFAULT_LIMITS.min;
  const max = Number.isInteger(Number(l.max)) && Number(l.max) >= min ? Number(l.max) : Math.max(DEFAULT_LIMITS.max, min);
  return { min, max };
}

/** A plan by the month, GST included (store_plan_price()): the store on its own, or a level times its number of listings. */
export function planPrice(plan: StorePlan, limit: number | null | undefined, selling: Selling): number {
  if (plan === "store") return storePrice(selling as { store_price?: unknown });
  return Math.round(dealerPrices(selling)[plan] * Number(limit || 0) * 100) / 100;
}

const aud = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const exGst = (n: number) => Math.round((n / 1.1) * 100) / 100;
/** "$148 + GST": a business's price, as the store's is shown. */
export const plusGst = (n: number) => `${aud(exGst(n))} + GST`;

/** "Lite $47.30, Standard $81.40, Enhanced $95.70, Premium $162.80 and Ultimate $234.30": the legal copy's {{DEALER_PRICES}}. */
export function dealerPricesText(selling: Selling): string {
  const p = dealerPrices(selling);
  const each = DEALER_TIERS.map((t) => `${DEALER_LEVEL_NAMES[t]} ${aud(p[t])}`);
  return `${each.slice(0, -1).join(", ")} and ${each[each.length - 1]}`;
}

const DEALER_LEVEL_NAMES: Record<DealerTier, string> = { lite: "Lite", standard: "Standard", enhanced: "Enhanced", premium: "Premium", ultimate: "Ultimate" };

/** Each level: its name, where its listings are placed and how they're shown. In order, Lite to Ultimate. */
/** Each level: its name, where its listings are placed, how they're shown, and what else it includes (the reference site's: the
 *  branded listing page's branding and ad-free spots from Enhanced (migration 85), with its Dealer Services (migration
 *  107), the watchlist offers from Premium (migration 84), and its special and finance offers (migration 163,
 *  LISTING_OFFER_LEVELS in src/lib/listingOffers.ts), and from Premium its promotions: paid first place
 *  and emails about a dealer (migration 148, PROMOTION_LEVELS in src/lib/promotions.ts), and its boosts (migration 165, BOOST_LEVELS in
 *  src/lib/boosts.ts)). */
const BRANDED = "Branded listing pages: your store's banner, logo and words on each listing, your dealer services, and your own banners in place of ads";
const BRANDED_OFFERS = "Branded listing pages with your dealer services, special offers and your own finance offers on your listings, offers to the members watching them, your listings first in our weekly email of listings members might like, emails about your business to members who watch or keep looking at your listings, and 7-day boosts you can buy for everything but cars, parts and gear";
/** Ultimate's: the reference site's Ultimate dealers have market insights too (migration 141, INSIGHT_LEVELS in src/lib/marketInsights.ts). */
const BRANDED_OFFERS_INSIGHTS = "Branded listing pages with your dealer services, special offers and your own finance offers on your listings, offers to the members watching them, your listings first in our weekly email of listings members might like, emails about your business to members who watch or keep looking at your listings, 7-day boosts you can buy for everything but cars, parts and gear, and market insights: what's selling, what's sitting and where the gaps are";
export const DEALER_LEVELS: Record<DealerTier, { name: string; place: string; shown: string; extras: string }> = {
  lite: { name: DEALER_LEVEL_NAMES.lite, place: "Placed above private sellers' Basic listings in the default search order", shown: "Each listing on Basic", extras: "" },
  standard: { name: DEALER_LEVEL_NAMES.standard, place: "Placed above Lite, with Standard listings", shown: "Each listing on Standard: up to 20 photos and videos, and a subtitle on the search card", extras: "" },
  enhanced: { name: DEALER_LEVEL_NAMES.enhanced, place: "Placed above Standard", shown: "Each listing on Standard with Highlight: a coloured card with a bold title", extras: BRANDED },
  premium: { name: DEALER_LEVEL_NAMES.premium, place: "Placed above Enhanced, with Premium listings, and back at the top of them every two weeks", shown: "Each listing on Premium: a larger card with three photos in search, highlighted, a subtitle and a spot on the home page", extras: BRANDED_OFFERS },
  ultimate: { name: DEALER_LEVEL_NAMES.ultimate, place: "Placed above every other package, and back at the top of the Ultimate listings every two weeks", shown: "Each listing on Premium", extras: BRANDED_OFFERS_INSIGHTS },
};
/** The levels whose listings carry the business's branding (branded_levels(), migration 85). */
export const BRANDED_LEVELS: DealerTier[] = ["enhanced", "premium", "ultimate"];
export const dealerName = (t: string | null | undefined) => (isDealerTier(t) ? DEALER_LEVELS[t].name : "");

/** What every level has. */
export const DEALER_PERKS: string[] = [
  "No listing fee for each listing up to your package's number at once",
  "Asking-price listings stay up while your package does: no relisting",
  "Your store page, included",
  "Trucks, buses and trailers priced plus GST, and price on application for new ones and new boats",
  "Change it whenever you like: more starts straight away, less with your next month",
];

/** Your store's dealer package (/account/store) and the sell page, both websites' words. */
export const DEALER_WORDS = {
  title: "Dealer packages",
  lede: "For dealers listing more than 10 at a time: one price by the month for how many listings you have up at once, each of them listed with no listing fee and shown your package's way.",
  // the sell page's table of the levels
  levelHead: "Package",
  priceHead: "Each listing, a month",
  shownHead: "How its listings are shown",
  open: "Set up your store",
  each: (price: number) => `${plusGst(price)} each listing a month`,
  eachShort: (price: number) => `${plusGst(price)} each`,
  howMany: "How many listings at once",
  howManyHint: (min: number, max: number) => `From ${min} to ${max}. A listing over your number pays its own listing fee.`,
  month: (price: number) => `${plusGst(price)} a month (${aud(price)})`,
  storeOnly: "Just the store",
  storeOnlyLine: (price: number) => `Your store page on its own, ${plusGst(price)} a month. Each listing pays its own listing fee.`,
  needsClearing: "Dealer packages are for licensed motor dealers. Add your licence number to your store and save it: once we've checked it on your state's register, choose a package here. Not a motor dealer, but listing more than 10 at a time (boats or trailers, say)? Call us.",
  choose: "Choose this",
  chosen: "Chosen",
  save: "Save my package",
  saved: "Saved. Your next payment is for this package.",
  current: (name: string, limit: number) => `Your ${name} dealer package covers ${limit} listings at once.`,
  storeCurrent: "Your store has no dealer package.",
  inUse: (used: number, limit: number) => `${used} of ${limit} in use now.`,
  waiting: (name: string | null, limit: number | null, from: string) =>
    name ? `From ${from}, your ${name} dealer package covers ${limit} listings at once.` : `From ${from}, your store has no dealer package.`,
  keepWaiting: "Keep it as it is",
  change: "Change my package",
  check: "See what it costs",
  changeNow: (price: number, until: string) =>
    `${plusGst(price)} a month from now. We charge the difference for the rest of this month to your card straight away, and the new package starts straight away. Your month still ends ${until}.`,
  changeNext: (price: number, from: string) => `${plusGst(price)} a month from ${from}, when your next month starts. Until then you keep what you have.`,
  changeKept: "That's the package you have: the change you'd asked for won't happen.",
  over: (n: number) => `${n === 1 ? "1 listing" : `${n} listings`} over its number will stop being covered: an asking price comes down, an auction runs on until it closes, and one you haven't listed yet needs paying for.`,
  confirm: "Change it",
  back: "Not now",
  /** the plan picker's line for what the package pays */
  byPackage: (name: string) => `Your ${name} dealer package`,
  changing: "One moment…",
  changedNow: "Changed. Your new package starts now.",
  changedNext: (from: string) => `Done. Your new package starts on ${from}.`,
  declined: "Your card didn't go through, so your package hasn't changed. Check your card with your bank, then try again.",
  cancelled: "You've stopped paying for your store, so its package can't change. Once it's ended, choose a package and pay again.",
};

/** Your store's line about paying, for a dealer package (STORE_PAY_LINE is the store's on its own). */
export const dealerPayLine = (tier: string, limit: number, price: number) =>
  `${dealerName(tier)} dealer package for ${limit} listings at once: ${plusGst(price)} a month (${aud(price)}), by card. Cancel any time: your store and its package stay until the end of the month you've paid for. Each listing up to ${limit} at once lists with no listing fee.`;

/** The plan picker on a listing a package covers (listing_quote()'s covered). */
export const coveredLine = (tier: string | null | undefined, used: number | null | undefined, limit: number | null | undefined, now: boolean) =>
  now
    ? `Covered by your ${dealerName(tier)} dealer package (${Number(used) || 0} of ${Number(limit) || 0} in use): its options cost nothing. Choose more and you pay just the difference.`
    : `Covered by your ${dealerName(tier)} dealer package.`;

/** Words the API uses (shared.json "dealers"): Stripe's lines for a plan by the month, and why a change didn't happen.
 *  {store}, {name} and {limit} are filled in by fillWords(). */
export const DEALER_SERVER_WORDS = {
  storeLine: "Tyrebiter store: {store}",
  dealerLine: "Tyrebiter {name} dealer package: {store}",
  storeAbout: "Your store page on Tyrebiter, by the month. Includes GST.",
  dealerAbout: "Up to {limit} listings at once with no listing fee, and your store page, by the month. Includes GST.",
  declined: DEALER_WORDS.declined,
  noCards: "Card payments aren't set up yet. Call us and we'll change your package.",
  stripeFailed: "Stripe didn't change it, so your package hasn't changed. Try again, or call us.",
};
export const fillWords = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
