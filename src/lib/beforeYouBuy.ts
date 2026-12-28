// Before you buy (migration 160; register section 114): a pre-purchase inspection to book and Find a mechanic, the way the
// reference site links to companies that do them, beside a listing's background check and its vehicle history report
// (vehicleReport.ts). An inspection or a mechanic is booked and paid for on the company's own site (/go/<partner>, with the
// listing's details where it takes them); Tyrebiter may be paid a commission, which each says. Find a mechanic has the
// businesses here that offer servicing too (their dealer services), near a place, with the repairer's licence number a
// workshop in New South Wales, Western Australia or the ACT has to show. Pure: the website's words, and both apps'
// (shared.json's words.beforeYouBuy).
import { recordPlace } from "./background.ts";
import { INSPECTION_FEATURES } from "./finance.ts";
import { moneyAuto } from "./format.ts";
import type { Partner } from "./types.ts";

/** The two rows under a listing's background check. */
export const BEFORE_YOU_BUY = {
  /** over them, on a listing that shows no background check */
  title: "Have it checked first",
  inspection: "Pre-purchase inspection",
  inspectionLine: "An independent mechanic looks it over, where it is.",
  inspectionGo: "Book now ›",
  report: "Vehicle history report",
  reportLine: "Every write-off, the kilometres over time, and money owing with a PPSR certificate.",
  reportGo: "Buy now, {price} ›",
} as const;

export const INSPECTIONS_PAGE = {
  title: "Pre-purchase inspection",
  /** for search engines (70 to 160 characters) */
  description: "Have a car, ute, motorbike, caravan or truck looked over by an independent mechanic before you buy it. See who does inspections in your state.",
  lede: "An independent mechanic looks it over where it is, before you buy it, and sends you a report.",
  forListing: "For {title}, in {place}",
  steps: [
    { title: "Ask the seller first", text: "Find out when it can be looked at, and where. Most inspections are done at the seller's home or work." },
    { title: "Book it", text: "Choose who looks at it. You book and pay on their own site." },
    { title: "Read their report", text: "Then bid, buy it or make your offer knowing what you're getting." },
  ],
  ask: "Ask the seller ›",
  auction: "It's an auction, so have it looked at before you bid: a winning bid is a purchase.",
  where: "Where is it?",
  whereAll: "Anywhere in Australia",
  who: "Who can look at it",
  none: "Nobody we work with covers {place} yet.",
  noneAny: "Any mechanic you trust can do one: ask the seller if they can come and look at it.",
  off: "We don't have a company to book with yet.",
  report: "What's been recorded about it is a different check: whether it's stolen, written off or has money owing on it.",
  reportGo: "Vehicle history report ›",
  mechanic: "Find a mechanic ›",
} as const;

export const MECHANICS_PAGE = {
  title: "Find a mechanic",
  description: "Find a mechanic near you for a service, a repair or a check before you buy: businesses on Tyrebiter with a workshop, nearest first.",
  lede: "For a service, a repair, or someone to look at it before you buy: businesses on Tyrebiter with a workshop near you.",
  ledePartner: "For a service, a repair, or someone to look at it before you buy.",
  where: "Suburb or postcode",
  find: "Find a mechanic",
  online: "Book online",
  onTyrebiter: "On Tyrebiter",
  found: "{n} within {km} km of {place}",
  none: "No businesses on Tyrebiter have a workshop within {km} km of {place} yet.",
  // a link with a place there isn't
  unknown: "We don't know that place. Start typing your suburb or postcode, then pick it from the list.",
  licence: "Repairer licence {number}",
  away: "{km} km away",
  near: "Under 1 km away",
  store: "See their store ›",
  workshop: "Their workshop ›",
  off: "Find a mechanic isn't available yet.",
  note: "Each one is a separate business that sets its own prices and is responsible for its own work.",
} as const;

/** What an inspection or mechanic partner's card says. */
export const PARTNER_CARD = {
  from: "From {price}",
  // the facts it's compared by: what it costs, how soon its report comes, then what it says it checks (INSPECTION_FEATURES)
  price: "Price",
  report: "Report",
  everywhere: "All of Australia",
  covers: "Covers {places}",
  book: "Book now",
  find: "Find one near you",
  leaving: "Opens their site",
  example: "Example",
  sponsored: "Sponsored",
} as const;

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/** Whether a partner works in a state and looks at that kind of listing (one that gives neither works everywhere, on any);
 *  a state or category that isn't known rules nobody out. */
export function partnerCovers(p: Pick<Partner, "states" | "categories">, state: string | null | undefined, category?: string | null): boolean {
  const st = p.states ?? [], cats = p.categories ?? [];
  return (!st.length || !state || st.includes(state.toUpperCase())) && (!cats.length || !category || cats.includes(category));
}
/** The partners of a kind that cover it, in their own order (sort, then name), as we're given them. */
export const partnersFor = (all: Partner[] | null | undefined, kind: "inspection" | "mechanic", state?: string | null, category?: string | null): Partner[] =>
  (all || []).filter((p) => p.kind === kind && p.active !== false && !!p.referral_url && partnerCovers(p, state, category));

/** Where one works: "All of Australia", or "Covers Queensland and New South Wales". */
export function partnerPlaces(p: Pick<Partner, "states">): string {
  const names = (p.states ?? []).map((s) => recordPlace(s)).filter(Boolean);
  if (!names.length || names.length >= 8) return PARTNER_CARD.everywhere;
  return fill(PARTNER_CARD.covers, { places: names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] });
}
/** "From $289", or nothing when they haven't said. */
export const partnerFrom = (p: Pick<Partner, "price_from">): string | null => (Number(p.price_from) > 0 ? fill(PARTNER_CARD.from, { price: moneyAuto(Number(p.price_from)) }) : null);
/** What an inspector's compared by, label by label: its price, how soon its report comes, and what it says it checks (only
 *  what it gives us). */
export function inspectorFacts(p: Pick<Partner, "price_from" | "turnaround" | "features">): { label: string; value: string }[] {
  const from = partnerFrom(p);
  return [
    ...(from ? [{ label: PARTNER_CARD.price, value: from }] : []),
    ...(p.turnaround ? [{ label: PARTNER_CARD.report, value: p.turnaround }] : []),
    ...INSPECTION_FEATURES.flatMap(([key, label]) => { const v = p.features?.[key]; return v ? [{ label, value: String(v) }] : []; }),
  ];
}
/** The state a place is in ("Toowoomba, QLD 4350"), or none for a postcode on its own: which companies cover it. */
export const nearState = (near: string | null | undefined): string | null => /, ([A-Z]{2,3}) \d{4}$/.exec(near || "")?.[1] ?? null;
/** The row's link: "Buy now, $24.95 ›". */
export const reportGo = (price: number): string => fill(BEFORE_YOU_BUY.reportGo, { price: moneyAuto(price) });

/** A business's workshop near a place (workshops_near()). */
export interface Workshop {
  slug: string; name: string; logo_url?: string | null; colour?: string | null; street?: string | null; suburb?: string | null; state?: string | null; postcode?: string | null;
  phone?: string | null; link?: string | null; licence?: string | null; distance: number;
}
/** How far one is: "12 km away". */
export const workshopAway = (km: number): string => (km < 1 ? MECHANICS_PAGE.near : fill(MECHANICS_PAGE.away, { km: String(Math.round(km)) }));
/** What was found: "4 within 50 km of Toowoomba", or that nobody was (`near` as it's looked up: "Toowoomba, QLD 4350", or a
 *  postcode). */
export const workshopsFound = (n: number, km: number, near: string): string =>
  fill(n ? MECHANICS_PAGE.found : MECHANICS_PAGE.none, { n: String(n), km: String(km), place: near.replace(/, [A-Z]{2,3} \d{4}$/, "") });
