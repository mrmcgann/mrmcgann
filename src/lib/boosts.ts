/**
 * Boosts for dealers (migration 165; register section 119), as the reference site has them:
 *
 * - the one that comes with a Premium or Ultimate dealer package: each listing it covers goes back to the top of its level
 *   every two weeks, by itself;
 * - and the one that's bought, for 7 days: everything the business has up but its cars, parts and gear comes before every
 *   listing that isn't boosted, in our default order only. For cars the package alone decides, as it has on the reference
 *   site since July 2024.
 *
 * (Its third, always on, is its dearest package now: our Ultimate.) Pure: the dealer dashboard's page and our team's. The
 * rules are the database's; its limits, levels and refusals are held to these by tests/unit/boosts.test.mjs.
 *
 * Never a promise of views or a sale (ACL s 29): what a boost does, and afterwards what its listings' numbers were.
 */
import { dealerName, plusGst, type DealerTier } from "./dealers.ts";
import { moneyAuto } from "./format.ts";
import type { ServiceSale } from "./services.ts";

/** boost_limits(): how many days one runs, how many until a listing goes back up with its package, and how many past ones and next ones are shown. */
export const BOOST_LIMITS = { days: 7, again: 14, past: 10, next: 3 } as const;
/** The dealer packages with boosts (boost_levels()). */
export const BOOST_LEVELS: DealerTier[] = ["premium", "ultimate"];
/** A car's categories, which one lifts only if our team sells it for cars too (boost_car_categories()). */
export const BOOST_CARS = ["cars", "specialist-cars", "wrecked-cars"];

/** Why one can't be bought now (boost_offer()). */
export type BoostWhy = "package" | "store" | "off" | "ahead" | "none";
/** What one would lift and cost the business now. */
export interface BoostOffer { days: number; each: number | null; cars: boolean; cars_up: number; listings: number; price: number | null; why: BoostWhy | null }
/** The views and leads of what one lifts, in the whole days it's had, and in as many days before it. Counts, never who. */
export interface BoostTally { views: number; leads: number }
export interface BoostResults { days: number; during: BoostTally; before: BoostTally }
/** One bought (boost_doc()): when it starts and ends in words, on the store's own clock. */
export interface Boost {
  id: number; ref: string; status: "waiting" | "running" | "ended" | "stopped"; listings: number; cars: boolean;
  starts_at: string; ends_at: string; starts: string; ends: string; results: BoostResults | null; sale: ServiceSale;
}
/** dealer_boosts(), at GET /api/dealer/boosts. */
export interface DealerBoosts {
  store: string; plan: string; live: boolean; levels: string[]; owner: boolean;
  again: { on: boolean; days: number; listings: number; next: { id: number; title: string; on: string }[] };
  offer: BoostOffer; running: Boost | null; waiting: Boost | null; past: Boost[];
}
/** admin_boosts(): our team's, on Admin → Stores. */
export interface AdminBoosts {
  on: boolean; cars: boolean; each: number | null;
  running: { store: number; name: string; listings: number; cars: boolean; ends: string; sale: number; owner: string }[];
  waiting: number; sold: { n: number; amount: number };
}

const listings = (n: number) => (n === 1 ? "1 listing" : `${n.toLocaleString("en-AU")} listings`);
const tally = (t: BoostTally) => `${t.views === 1 ? "1 view" : `${t.views.toLocaleString("en-AU")} views`} and ${t.leads === 1 ? "1 lead" : `${t.leads.toLocaleString("en-AU")} leads`}`;

/** What the database says when one can't be bought (boost_start()), as errorWords.ts says it. */
export const BOOST_ERRORS = {
  package: "Boosts come with a Premium or Ultimate dealer package.",
  store: "Your store has to be on show to boost its listings.",
  off: "Boosts aren't for sale right now. Try again later.",
  ahead: "You've lined up your next boost already. You can buy another once it starts.",
  none: "You have nothing up that a boost lifts.",
  /** the page was open while a listing went up or came down */
  price: (n: number, price: number) => `It lifts ${listings(n)} now, so the price has changed to ${moneyAuto(price)}. Check it, then pay.`,
};

/** "In its 5 full days your listings had 200 views and 4 leads, against 60 views and 1 lead in the 5 days before." (boost_results_words()) */
export function boostResultsLine(r: BoostResults | null | undefined): string {
  if (!r) return "";
  const days = r.days === 1 ? "day" : `${r.days} days`;
  return `In its ${r.days === 1 ? "full day" : `${r.days} full days`} your listings had ${tally(r.during)}, against ${tally(r.before)} in the ${days} before.`;
}

/** The dealer dashboard's page (/dealer/boosts): everyone on the business's team sees it, and its owner buys. */
export const BOOSTS_PAGE = {
  title: "Boosts",
  lede: "Two ways back to the top of search: one that comes with your package, and one you buy for 7 days.",
  loading: "Getting your boosts…",
  failed: "Your boosts didn't load.",
  again: "Try again",
  // the one that comes with the package
  fromPackage: "Every two weeks, with your package",
  packageOn: (plan: string) =>
    `Two weeks after it was last there, each listing your ${dealerName(plan)} package covers goes back to the top of the ${dealerName(plan)} listings. It happens by itself, and costs nothing more.`,
  packageOff: "With a Premium or Ultimate dealer package, each listing it covers goes back to the top of its level every two weeks. It happens by itself, and costs nothing more.",
  changePackage: "Change your package",
  covered: (n: number) => (n === 0 ? "Your package doesn't cover any listings yet." : `${listings(n)} ${n === 1 ? "has" : "have"} it.`),
  next: "Next back to the top",
  // the one that's bought
  bought: "7-day boost",
  does: "For 7 days, your listings come before every listing that isn't boosted in our default search order, “Featured first”. Any you put up in those 7 days are boosted too, at no extra cost.",
  lifts: (cars: boolean) => (cars ? "It lifts everything you have up but parts and gear." : "It lifts everything you have up but cars, parts and gear."),
  carsStay: (n: number) =>
    `${n === 1 ? "Your car stays" : `Your ${n.toLocaleString("en-AU")} cars stay`} where your package puts ${n === 1 ? "it" : "them"}: for cars, the package alone decides who comes first.`,
  fair: "Buyers see “Featured” on each one, and can choose another order, which a boost never changes. We can't promise more views or a sale.",
  each: (each: number) => `${plusGst(each)} for each listing it lifts when you buy it`,
  total: (n: number, price: number) => `${listings(n)}: ${plusGst(price)} (${moneyAuto(price)})`,
  go: (n: number) => (n === 1 ? "Boost my listing" : `Boost my ${n.toLocaleString("en-AU")} listings`),
  goNext: "Line up my next boost",
  startsNow: "It starts as soon as you've paid.",
  startsNext: (ends: string) => `It starts when this one ends, ${ends}.`,
  ownerOnly: "Only the business's owner can buy a boost.",
  openStore: "Go to your store",
  notNow: "Not now",
  started: "Your boost has started.",
  linedUp: "Your next boost is lined up.",
  /** paid for once it couldn't go ahead: two pages open, say */
  gaveBack: "That boost couldn't go ahead, so we've given you your money back. Your notifications say why.",
  // the ones they've bought
  running: "Running now",
  until: (ends: string) => `Until ${ends}.`,
  waiting: "Up next",
  from: (starts: string) => `Starts ${starts}.`,
  tooSoon: "After its first full day, your listings' views and leads show here, beside the days before it.",
  past: "Your last boosts",
  pastLede: "Views and leads change for lots of reasons, so a difference isn't always the boost.",
  pastNone: "You haven't had one yet.",
  pastRunning: "None have finished yet.",
  /** both on the same clock, so it's only named once */
  ran: (starts: string, ends: string) => {
    const clock = / \([^()]+\)$/.exec(starts)?.[0];
    return `${clock && ends.endsWith(clock) ? starts.slice(0, -clock.length) : starts} to ${ends}`;
  },
  stopped: "Stopped early",
  short: "It didn't have a full day.",
  invoice: "Tax invoice",
  onAccount: "On your monthly invoice",
  refunded: "Refunded",
} as const;

/** Why it can't be bought, and where to put that right. */
export function boostWhyNot(o: BoostOffer): { line: string; go: string | null; to: string | null } | null {
  if (!o.why) return null;
  return { line: BOOST_ERRORS[o.why], go: o.why === "package" ? BOOSTS_PAGE.changePackage : o.why === "store" ? BOOSTS_PAGE.openStore : null, to: o.why === "package" || o.why === "store" ? "/account/store" : null };
}

/** Our team's, on Admin → Stores. */
export const BOOSTS_STAFF = {
  title: "Dealer boosts",
  lede: "A Premium or Ultimate dealer can buy 7 days with their listings first in the default search order. Its price is on Prices.",
  state: (on: boolean, each: number | null) => (on ? `For sale${each ? ` at ${plusGst(each)} a listing` : ""}.` : "Not for sale."),
  turnOff: "Stop selling boosts",
  turnOn: "Sell boosts",
  offNote: "Any that are running or lined up carry on. To end one, refund it in full from the member's page.",
  cars: (cars: boolean) => (cars ? "New ones lift cars too." : "They don't lift cars: for cars, the package alone decides who comes first."),
  carsOn: "Lift cars too",
  carsOff: "Leave cars out",
  carsNote: "It changes boosts bought from now on. Dealers who pay for the dearest package may object to others buying their way above them, so cars are left out to start with.",
  running: "Boosted now",
  none: "Nobody's boosted now.",
  line: (n: number, ends: string) => `${listings(n)}, until ${ends}`,
  waiting: (n: number) => (n === 1 ? "1 more is lined up." : `${n} more are lined up.`),
  sold: (n: number, amount: number) => `${n === 1 ? "1 sold" : `${n} sold`} in the last 30 days: ${moneyAuto(amount)} before GST.`,
} as const;
