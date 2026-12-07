// How our auctions run (settings auction.format, migration 40): "weekly", a timed online auction like Truck Dealers
// Australia's (bidding opens Monday 11am and closes Thursday 8pm, Brisbane time), or "live", the live room (migrations
// 20 to 24). Either way every vehicle is sold only under the hammer (auction.live_only). Pure: website, server and app.

// The marketplace (migration 47) adds "own": each listing is its own timed auction, closing when its seller chose.
export type AuctionFormat = "weekly" | "live" | "own";

export interface WeeklySchedule { open_day?: number; open_time?: string; close_day?: number; close_time?: string; auctioneer?: string }
type AuctionSettings = { format?: unknown; weekly?: WeeklySchedule | null } | null | undefined;

export const auctionFormat = (a: AuctionSettings): AuctionFormat => (a?.format === "live" ? "live" : a?.format === "own" ? "own" : "weekly");

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "11am", "8pm", "8:30pm" from "20:30". */
export function clockText(hhmm: string | undefined, fallback: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || "") || /^(\d{1,2}):(\d{2})/.exec(fallback);
  if (!m) return fallback;
  const h = Number(m[1]), min = Number(m[2]);
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}${min ? `:${String(min).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

/** When the week's auction opens and closes, in words: { opens: "Monday at 11am", closes: "Thursday from 8pm" }. */
export function weeklyTimes(a: AuctionSettings): { opens: string; closes: string } {
  const w = a?.weekly || {};
  const od = DAYS[(Number(w.open_day) || 1) - 1] || "Monday", cd = DAYS[(Number(w.close_day) || 4) - 1] || "Thursday";
  return { opens: `${od} at ${clockText(w.open_time, "11:00")}`, closes: `${cd} from ${clockText(w.close_time, "20:00")}` };
}

/** The week, in words: "Bidding opens Monday 11am and closes Thursday from 8pm (Brisbane time)". */
export function weeklyLine(a: AuctionSettings): string {
  const t = weeklyTimes(a);
  return `Bidding opens ${t.opens.replace(" at ", " ")} and closes ${t.closes} (Brisbane time)`;
}

/** "weekly online auction" or "live online auction", for sentences like "sold in our …". */
export const auctionWords = (f: AuctionFormat) => (f === "live" ? "live online auction" : f === "own" ? "online auction" : "weekly online auction");

const BNE = "Australia/Brisbane";
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-AU", { timeZone: BNE, ...o }).format(new Date(iso));
const hm = (iso: string) => fmt(iso, { hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s/g, "").replace(":00", "").toLowerCase();

/** "Monday 7 December, 11am" (Brisbane time, where the truck is). */
export const whenBrisbane = (iso: string) => `${fmt(iso, { weekday: "long", day: "numeric", month: "long" })}, ${hm(iso)}`;

/** The weekly auction a truck is in, as its listing says it: when bidding opens (if it hasn't), when it closes. */
export function weeklySaleLine(s: { starts_at?: string | null; closes_at?: string | null }, now = Date.now()): string | null {
  if (!s.closes_at) return null;
  const close = `closes ${whenBrisbane(s.closes_at)} (Brisbane time). A late bid extends the close.`;
  if (s.starts_at && new Date(s.starts_at).getTime() > now) return `Bidding opens ${whenBrisbane(s.starts_at)} and ${close}`;
  return `Bidding is open and ${close}`;
}
