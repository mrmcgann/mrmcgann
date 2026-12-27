// The monthly stats email to a store (migration 67; register section 26; the reference site: "an email every month featuring
// key demographics on your buyers and information on your top-selling products"): last month's numbers for its listings,
// in words. Counts and shares only, never anything about one person. Pure: both clocks (the API's Words/StoreStats.cs,
// held to these by exported cases).
import { money } from "./format.ts";
import { STATE_NAMES } from "./vehicles.ts";

/** A store's month, as store_month_stats() counts it. */
export interface StoreMonth {
  views: number; visitors: number; store_views: number; watchers: number; questions: number; enquiries: number;
  sold: number; sold_value: number; listed: number; live: number;
  regions: Record<string, number>; devices: Record<string, number>; sources: Record<string, number>;
  top: { id: number; title: string; views: number; watchers: number }[];
}

/** Under this many views in a month (or views we could place), where people looked from, on what and how they found the
 *  listings isn't shown as shares. */
export const STATS_SHARES_FROM = 20;
/** How the ways people found the listings are put together (traffic.ts' SOURCES). */
export const STATS_SOURCES: [label: string, sources: string[]][] = [
  ["search engines", ["google", "bing", "other-search"]],
  ["social media", ["facebook", "instagram", "tiktok", "youtube", "linkedin", "reddit", "x"]],
  ["Tyrebiter itself", ["direct", "app"]],
  ["email", ["email", "sms", "newsletter"]],
  ["other websites", ["referral"]],
];
/** What they looked on (traffic.ts' deviceOf()). */
export const STATS_DEVICES: [label: string, devices: string[]][] = [
  ["a phone", ["mobile"]], ["a computer", ["desktop"]], ["a tablet", ["tablet"]], ["our app", ["ios-app", "android-app"]],
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const num = (x: unknown) => { const v = Number(x); return Number.isFinite(v) && v > 0 ? v : 0; };
const whole = (x: number) => x.toLocaleString("en-AU", { maximumFractionDigits: 0 });
const plural = (x: number, one: string, many = `${one}s`) => `${whole(x)} ${x === 1 ? one : many}`;
/** "a, b and c" */
const and = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/** The month a store's email reports, from when it's sent: the Brisbane month before ("2026-11" all through December). */
export function statsMonthFor(now: Date | string | number): string {
  const b = new Date(new Date(now).getTime() + 10 * 3_600_000);   // Brisbane is UTC+10 all year
  const y = b.getUTCFullYear(), m = b.getUTCMonth();               // this month, 0-based: the one before is m
  return m === 0 ? `${y - 1}-12` : `${y}-${String(m).padStart(2, "0")}`;
}
/** "2026-11" as "November 2026". */
export function statsMonthName(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m && +m[2] >= 1 && +m[2] <= 12 ? `${MONTHS[+m[2] - 1]} ${m[1]}` : month;
}
export const storeStatsTitle = (month: string) => `Your store in ${statsMonthName(month)}`;

/** Each count's whole share of their total, adding up to 100: rounded down, then the largest remainders round up (ties
 *  in the list's order). */
function percents(counts: number[]): number[] {
  const total = counts.reduce((a, c) => a + c, 0);
  const exact = counts.map((c) => (c * 100) / total);
  const out = exact.map((e) => Math.floor(e));
  let left = 100 - out.reduce((a, c) => a + c, 0);
  for (const i of exact.map((_, i) => i).sort((a, b) => (exact[b] - out[b]) - (exact[a] - out[a]))) {
    if (left <= 0) break;
    out[i]++;
    left--;
  }
  return out;
}

/** "Queensland 46%, New South Wales 28%, Victoria 12% and the rest 14%": shares of the views we could place, the three
 *  biggest (ties in the list's order) that come to 1% or more, then the rest. Nothing under STATS_SHARES_FROM placed. */
function shares(parts: [string, number][]): string {
  const placed = parts.filter(([, c]) => c > 0);
  if (placed.reduce((a, [, c]) => a + c, 0) < STATS_SHARES_FROM) return "";
  const pct = percents(placed.map(([, c]) => c));
  const shown: string[] = [];
  let used = 0;
  for (const i of placed.map((_, i) => i).sort((a, b) => placed[b][1] - placed[a][1])) {
    if (shown.length === 3 || pct[i] < 1) break;
    shown.push(`${placed[i][0]} ${pct[i]}%`);
    used += pct[i];
  }
  if (shown.length && used < 100) shown.push(`the rest ${100 - used}%`);
  return and(shown);
}
const grouped = (bag: Record<string, number>, groups: [string, string[]][]): [string, number][] =>
  groups.map(([label, keys]) => [label, keys.reduce((a, k) => a + num(bag?.[k]), 0)]);

/** The email's words, a line each (the mailer makes each line a paragraph). */
export function storeStatsBody(s: StoreMonth, month: string): string {
  const views = num(s?.views), storeViews = num(s?.store_views);
  const lines = [`Here's how your store did in ${statsMonthName(month)}.`];
  lines.push(views ? `Your listings were viewed ${plural(views, "time")}${storeViews ? `, and your store's page ${plural(storeViews, "time")}` : ""}.`
    : storeViews ? `Nobody viewed your listings, but your store's page was viewed ${plural(storeViews, "time")}.` : "Nobody viewed your listings this month.");
  const busy = [num(s?.watchers) ? plural(num(s.watchers), "new watcher") : "", num(s?.questions) ? plural(num(s.questions), "question") : "",
    num(s?.enquiries) ? plural(num(s.enquiries), "email from a buyer", "emails from buyers") : ""].filter(Boolean);
  if (busy.length) lines.push(`${and(busy)}.`.replace(/^./, (c) => c.toUpperCase()));
  if (num(s?.sold)) lines.push(`You sold ${plural(num(s.sold), "listing")} for ${money(num(s.sold_value))} in all.`);
  const listed = num(s?.listed), live = num(s?.live);
  lines.push(listed ? `${plural(listed, "new listing")} went live, and you have ${whole(live)} live now.` : `You have ${plural(live, "listing")} live now.`);
  if (views >= STATS_SHARES_FROM) {
    const regions: [string, number][] = [...Object.entries(STATE_NAMES).map(([k, name]): [string, number] => [name, num(s?.regions?.[k])]), ["overseas", num(s?.regions?.overseas)]];
    const where = shares(regions), on = shares(grouped(s?.devices || {}, STATS_DEVICES)), how = shares(grouped(s?.sources || {}, STATS_SOURCES));
    if (where) lines.push(`Where they looked from: ${where}.`);
    if (on) lines.push(`What they looked on: ${on}.`);
    if (how) lines.push(`How they found your listings: ${how}.`);
  }
  const top = (Array.isArray(s?.top) ? s.top : []).filter((t) => t && typeof t.title === "string" && num(t.views)).slice(0, 3);
  if (top.length) {
    lines.push(top.length === 1 ? "Your most viewed listing:" : `Your ${top.length} most viewed listings:`);
    top.forEach((t, i) => lines.push(`${i + 1}. ${t.title.trim()}: ${plural(num(t.views), "view")}${num(t.watchers) ? `, ${whole(num(t.watchers))} watching` : ""}`));
  }
  lines.push("A visitor counts once a day, and nothing here says who anyone is. Turn these emails off on Your store.");
  return lines.join("\n");
}
