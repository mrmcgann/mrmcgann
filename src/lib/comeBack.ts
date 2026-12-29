// Who comes back (migration 173; register section 127): Admin → Who comes back, for marketing. Whether the members who join
// stay (how many use Tyrebiter each week, how many of each month's joiners are still here months later), whether they get
// going, and whether buyers and sellers do it again. Totals only, worked out each night (member_groups_fill()); nothing's
// shown about a group of fewer than 20. Pure: tests/unit/comeback.test.mjs holds the limits and groups to the database's.
import { MONTH_NAMES, gstMonthName } from "./balance.ts";
import { SOURCE_LABELS } from "./metrics.ts";
import { STATE_PLACES } from "./stores.ts";

/** comeback_limits(): months a member's weeks are kept and months worked out, how many months on, a first 30 days, "again" within 90, the smallest group shown, weeks and months on the page. */
export const COMEBACK_LIMITS = { keep: 25, months: 24, on: 12, first: 30, again: 90, least: 20, weeks: 26, show: 13 } as const;

/** How many did, out of how many in the group then. */
export type Of = [number, number];
/** member_group_doc(): a month's joiners (or first-time buyers or sellers), or a week. Nothing but its date when it's fewer than 20. */
export interface ComeBackGroup { at: string; n: number | null; v: Record<string, unknown> | null }
/** GET /api/admin/customers?g= (admin_customers()). */
export interface ComeBackData {
  dim: string; at: string | null; since: string | null; dims: { dim: string; n: number }[];
  weeks: ComeBackGroup[]; joined: ComeBackGroup[]; bought: ComeBackGroup[]; listed: ComeBackGroup[];
}

const L = COMEBACK_LIMITS;
const of = (g: ComeBackGroup | undefined, key: string): Of | null => {
  const x = g?.v?.[key];
  return Array.isArray(x) && x.length === 2 && Number(x[1]) >= L.least ? [Number(x[0]) || 0, Number(x[1])] : null;
};
const num = (g: ComeBackGroup | undefined, key: string): number => Number(g?.v?.[key]) || 0;

/** A share as people read it: "none", "3%", "41%", "all"; never rounded up to all of them, or down to none. */
export function shareOf(x: Of | null): string {
  if (!x || !(x[1] > 0)) return COME_BACK.notYet;
  const p = (100 * x[0]) / x[1];
  return x[0] <= 0 ? "none" : x[0] >= x[1] ? "all" : p < 1 ? "under 1%" : `${Math.min(99, Math.round(p))}%`;
}
/** How deep a cell's colour is: none, then five steps (a tenth, a fifth, a third, a half). */
export const shade = (x: Of | null): number => {
  if (!x || !(x[1] > 0) || x[0] <= 0) return 0;
  const p = x[0] / x[1];
  return p < 0.1 ? 1 : p < 0.2 ? 2 : p < 1 / 3 ? 3 : p < 0.5 ? 4 : 5;
};
const count = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
export const comeBackMonth = (at: string): string => gstMonthName(at.slice(0, 7));
/** "2026-12-21" as "21 December". */
export function comeBackDay(at: string): string {
  const [, m, d] = at.slice(0, 10).split("-").map(Number);
  return MONTH_NAMES[m - 1] ? `${d} ${MONTH_NAMES[m - 1]}` : at;
}

/** A group's name: "Everyone", "Came from Google", "In Queensland", "Businesses". */
export function groupName(dim: string): string {
  const w = COME_BACK;
  if (!dim) return w.everyone;
  const [kind, ...rest] = dim.split(":"), of = rest.join(":");
  if (kind === "src") return of === "unknown" ? w.fromUnknown : of === "direct" ? w.fromDirect : w.from(SOURCE_LABELS[of] ?? of);
  if (kind === "state") return w.inState((STATE_PLACES as Record<string, string>)[of] ?? of);
  return of === "business" ? w.businesses : of === "personal" ? w.personal : of;
}
/** The groups to choose from, each kind together: everyone, personal or business, where they came from, where they are. */
export function groupChoices(dims: ComeBackData["dims"]): { label: string; options: { dim: string; name: string; n: number }[] }[] {
  const some = (kind: string) => dims.filter((d) => d.dim.startsWith(kind)).map((d) => ({ dim: d.dim, name: groupName(d.dim), n: d.n }));
  return [[COME_BACK.byKind, some("as:")], [COME_BACK.byFrom, some("src:")], [COME_BACK.byState, some("state:")]].map(([label, options]) => ({ label, options }) as { label: string; options: { dim: string; name: string; n: number }[] }).filter((g) => g.options.length);
}

/** Last week's members, beside the week before's: how many, who's new, who's back from the week before, and who's back after longer. */
export interface WeekView { at: string; n: string; note: string; back: string; backNote: string; split: { label: string; value: number }[]; where: { label: string; value: number }[]; days: string }
export function weekView(weeks: ComeBackGroup[]): WeekView | null {
  const w = COME_BACK, last = weeks.at(-1), before = weeks.at(-2);
  if (!last || last.n === null) return null;
  // the week before, only when it was the week before (a week nobody used it isn't kept)
  const next = before && before.n !== null && new Date(`${last.at}T00:00:00Z`).getTime() - new Date(`${before.at}T00:00:00Z`).getTime() === 7 * 864e5 ? before : null;
  const fresh = num(last, "new"), back = num(last, "back");
  return {
    at: last.at, n: count(last.n), note: next ? w.weekBefore(count(next.n!)) : w.weekFrom(comeBackDay(last.at)),
    back: next ? shareOf([Math.min(back, next.n!), next.n!]) : w.notYet, backNote: next ? w.backNote(count(back), count(next.n!)) : w.backNone,
    split: [{ label: w.splitNew, value: fresh }, { label: w.splitBack, value: back }, { label: w.splitLonger, value: Math.max(0, last.n - fresh - back) }],
    where: [{ label: w.onWeb, value: num(last, "web") }, { label: w.onIos, value: num(last, "ios") }, { label: w.onAndroid, value: num(last, "android") }],
    days: w.days((num(last, "days") / Math.max(1, last.n)).toFixed(1).replace(/\.0$/, "")),
  };
}

/** Each month's joiners: how many, and the share still using Tyrebiter 1 to 12 months on (a cell that isn't over yet is empty). */
export interface KeptRow { at: string; month: string; n: string; small: boolean; cells: { share: string | null; shade: number; said: string }[] }
export function keptRows(joined: ComeBackGroup[]): KeptRow[] {
  return joined.map((g) => ({
    at: g.at, month: comeBackMonth(g.at), n: g.n === null ? COME_BACK.few : count(g.n), small: g.n === null,
    cells: Array.from({ length: L.on }, (_, i) => {
      const x = of(g, `p${i + 1}`);
      return { share: x ? shareOf(x) : null, shade: shade(x), said: x ? COME_BACK.cell(count(x[0]), count(x[1]), i + 1) : "" };
    }),
  }));
}

/** What each month's joiners did in their first 30 days, and what each has paid us so far. */
export const FIRST_STEPS = ["topped", "watched", "bid", "bought", "listed", "sold"] as const;
export interface FirstRow { at: string; month: string; n: string; shares: string[]; fees: string }
export function firstRows(joined: ComeBackGroup[]): FirstRow[] {
  return joined.filter((g) => g.n !== null).map((g) => {
    const f = of(g, "fees");
    return { at: g.at, month: comeBackMonth(g.at), n: count(g.n!), shares: FIRST_STEPS.map((k) => shareOf(of(g, k))), fees: f ? `$${(f[0] / f[1]).toFixed(2)}` : COME_BACK.notYet };
  });
}

/** The members who first bought (or listed) in each month, and how many did it again within 90 days, on another day. */
export function againRows(groups: ComeBackGroup[]): { at: string; month: string; n: string; again: string }[] {
  return groups.filter((g) => g.n !== null).map((g) => ({ at: g.at, month: comeBackMonth(g.at), n: count(g.n!), again: shareOf(of(g, "again")) }));
}

/** The latest month whose number's been worked out, beside the one before it: "41%", "of the 220 who joined in October 2026", "It was 38% for September 2026's." */
export interface LatestView { value: string; note: string; was: string | null }
export function latest(groups: ComeBackGroup[], key: string, say: (n: string, month: string) => string): LatestView | null {
  const all = groups.filter((g) => of(g, key));
  if (!all.length) return null;
  const [a, b] = all, x = of(a, key)!;
  return { value: shareOf(x), note: say(count(x[1]), comeBackMonth(a.at)), was: b ? COME_BACK.was(shareOf(of(b, key)), comeBackMonth(b.at)) : null };
}

const months = (n: number) => `${n} ${n === 1 ? "month" : "months"}`;
export const COME_BACK = {
  title: "Who comes back",
  heading: "Who comes back.",
  lede: "Whether the members who join stay: how many use Tyrebiter each week, how many of each month's are still here months later, and whether buyers and sellers do it again. Totals only, worked out each night.",
  who: "Show",
  everyone: "Everyone",
  byKind: "Personal or business",
  byFrom: "Where they came from",
  byState: "Where they are",
  from: (name: string) => `Came from ${name}`,
  fromUnknown: "We don't know where from",
  fromDirect: "Came straight to us",
  inState: (name: string) => `In ${name}`,
  businesses: "Businesses",
  personal: "Personal members",
  notYet: "–",
  few: "Under 20",
  notEnough: "Nobody's had the time yet, or there are too few to say",
  none: "Nothing yet. A week's members are counted the night after it ends, and a month's joiners once they've all had the time.",
  updated: (when: string) => `Worked out ${when}.`,
  week: "Members last week",
  weekBefore: (n: string) => `${n} the week before`,
  weekFrom: (day: string) => `in the week from Monday ${day}`,
  back: "Back from the week before",
  backNote: (n: string, was: string) => `${n} of the ${was} who used it then`,
  backNone: "Nothing to compare it with yet",
  month: "Still here a month on",
  monthNote: (n: string, month: string) => `of the ${n} who joined in ${month}`,
  buyers: "Buyers who buy again",
  buyersNote: (n: string, month: string) => `of the ${n} who first bought in ${month}, within 90 days`,
  was: (share: string, month: string) => `It was ${share} for ${month}'s.`,
  weeks: "Members each week",
  split: "Who they were last week",
  splitNew: "Joined that week",
  splitBack: "Back from the week before",
  splitLonger: "Back after longer",
  where: "Where they used it",
  whereNote: "Someone who used more than one is in each.",
  onWeb: "The website",
  onIos: "The iPhone or iPad app",
  onAndroid: "The Android app",
  days: (n: string) => `${n} days each, on average.`,
  kept: "Still here, months later",
  keptLede: "Of the members who joined each month, how many were back later. Each box is four weeks: the first starts four weeks after they joined, the next eight weeks after, and so on.",
  joinedIn: "Joined in",
  joined: "Members",
  on: (n: number) => (n === 1 ? "1 month on" : `${n} months on`),
  cell: (n: string, all: string, on: number) => `${n} of ${all}, ${months(on)} on`,
  keptNote: "An empty box isn't over yet for everyone who joined that month, or there are too few of them to say.",
  first: "What they do in their first 30 days",
  firstLede: "The share of each month's joiners who did each, and what they've paid us each so far, before GST.",
  steps: { topped: "Topped up", watched: "Watched", bid: "Bid", bought: "Bought", listed: "Listed", sold: "Sold" } as Record<(typeof FIRST_STEPS)[number], string>,
  fees: "Paid us each",
  again: "Do they do it again?",
  againBuy: "First bought in",
  againBuyers: "Buyers",
  againBought: "Bought again",
  againSell: "First listed in",
  againSellers: "Sellers",
  againListed: "Listed again",
  againNote: "Within 90 days of the first, on another day. Listing the same thing again doesn't count.",
  how: "How these are worked out",
  howLines: [
    "Someone's used Tyrebiter on a day if they were logged in on the website or in an app that day. We keep which days of the week, and which of the three, and never what they looked at.",
    "People who aren't logged in can't be followed from day to day, so they're not in any of this. They're in Insights' visits.",
    "A browser that asks not to be tracked is left out, so the real numbers are a little higher.",
    "Each number is worked out once, when everyone in the group has had the time, so it never changes afterwards.",
    `Nothing's shown about fewer than ${COMEBACK_LIMITS.least} members, and our own team isn't counted.`,
    `A member's weeks go with their account, and after ${COMEBACK_LIMITS.keep} months.`,
  ],
  download: "Download it all as a spreadsheet",
  since: (day: string) => `We began keeping these in the week from ${day}.`,
  insights: "Visits, searches and sign-ups are in Insights",
};
