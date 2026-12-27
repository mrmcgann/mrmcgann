// Campaigns, the staff side (migration 118; register section 66): how a spot is bought, what a campaign costs, what
// it's aimed at, how it's going, and the database's refusals word for word (admin_ad_campaign_save and friends). The
// way the reference site sells its display ads: by the Daily Buy, the Weekly Buy or the CPM Buy, booked for an advertiser by our
// team (an insertion order), with up to three banners. What a spot shows is ads.ts; staff's page words are ADS_PAGE in
// staffWords.ts. A Deal Booster (migration 149; register section 98) is a campaign for a business with its store on show,
// aimed at its audience too. Pure: the website and the tests share it.

import { AD_SIZES, AD_SPOTS, BOOSTER_LIMITS, BOOSTER_SPOTS, isSize, isSpot, type AdBuy, type AdSize, type AdSpot } from "./ads.ts";
import { money } from "./format.ts";
import { DISCOVER_ORDER } from "./marketplace.ts";
import { CATEGORIES, STATE_NAMES } from "./vehicles.ts";

/** How a spot is bought, in the order staff choose: by the day, the week or the thousand views. */
export const AD_BUY_KEYS: AdBuy[] = ["day", "week", "views"];
export const AD_BUYS: Record<AdBuy, { label: string; rate: string; hint: string }> = {
  day: { label: "By the day", rate: "a day", hint: "The spot to them alone, every time it shows, on each day booked. Two advertisers never have one spot to themselves on the same day." },
  week: { label: "By the week", rate: "a week", hint: "The same, for whole weeks: 7, 14 or 21 days, and so on." },
  views: { label: "By the thousand views", rate: "a thousand views", hint: "The views booked, spread evenly over its dates, sharing the spot with other campaigns bought this way. In, between and beside search results, and on listing pages, it can be aimed at the page's category, state and price range. A native ad, and a large banner or video in search results, are always bought this way." },
};
export const isBuy = (x: unknown): x is AdBuy => x === "day" || x === "week" || x === "views";

/** The database's limits (the ad_campaigns table's checks). */
export const CAMPAIGN_LIMITS = { viewsMin: 1000, viewsMax: 10_000_000, viewsStep: 1000, banners: 3, longest: 365, rateMax: 1_000_000, priceMax: 100_000_000, whyMin: 5, whyMax: 300 };
/** A campaign bought by the thousand views is behind when it's had under `behind` of the views an even spread would have
 *  given it by now, past its first `settleDays` days, and back on track at `onTrack` (ad_campaign_sweep(), migration 119). */
export const PACE = { behind: 0.9, onTrack: 0.95, settleDays: 2 };
/** The spots a campaign can be aimed in: those on pages about one kind of listing (ad_aim_spots()). */
export const AIM_SPOTS: AdSpot[] = ["search", "rail", "lot", "native", "large"];
/** The spots bought only by the thousand views (ad_views_spots()): a native ad among the listings (migration 120), and a
 *  large banner or video there (migration 146), as the reference site sells its own. */
export const VIEWS_ONLY_SPOTS: AdSpot[] = ["native", "large"];
export { BOOSTER_LIMITS, BOOSTER_SPOTS };
/** The states and territories a campaign can be aimed at, by their codes, A to Z. */
export const AIM_STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"];
/** The categories a campaign can be aimed at: the marketplace's, in the reference site's order. */
export const AIM_CATEGORIES = DISCOVER_ORDER;
export const categoryLabel = (key: string) => CATEGORIES.find((c) => c.key === key)?.label ?? key;

/** The database's refusals (ad_campaign:<words>), word for word: errorWords passes them through as sentences. */
export const CAMPAIGN_ERRORS = {
  notFound: "we couldn't find that campaign",
  cancelled: "that campaign has been cancelled",
  name: "give the campaign a name (only staff see it)",
  advertiser: "enter the advertiser's name",
  contact: "check the advertiser's email address",
  spot: "choose one of our spots",
  buy: "choose how it's bought: by the day, the week or the thousand views",
  // migration 120: a native ad, as the reference site sells its own; migration 146: a large banner or video
  native: "a native ad is bought by the thousand views",
  large: "a large banner or video in search results is bought by the thousand views",
  locked: "a campaign's spot and how it's bought stay the same once it has a banner: book a new campaign instead",
  dates: "choose its first and last day, the last on or after the first",
  long: "a campaign runs for a year at most",
  past: "a new campaign starts today or later",
  started: "a campaign's first day stays the same once it's started",
  ended: "a campaign's last day can't be before today",
  week: "a weekly booking is whole weeks: 7, 14 or 21 days, and so on",
  views: "book views in whole thousands, from 1,000 to 10,000,000",
  fewer: "a campaign can't book fewer views than it's had already",
  rate: "enter the price agreed, before GST",
  cats: "aim it at categories we sell",
  states: "aim it at Australian states and territories",
  price: "the price range is in whole dollars, the lower amount first",
  aimBuy: "only a campaign bought by the thousand views can be aimed",
  aimSpot: "the home page and watchlists show every kind of listing, so a campaign there can't be aimed",
  taken: (refs: string) => `that spot is already booked by the day or week on some of those days (${refs})`,
  pause: "only a booked campaign that hasn't finished can be paused",
  resume: "only a paused campaign can go again",
  action: "choose pause, go again or cancel",
  move: "a banner stays with its campaign",
  ours: "our own banners aren't part of a campaign",
  banners: "a campaign has three banners at most: stop one first",
  // migration 119: "We've talked to them" (admin_ad_campaign_noted())
  noted: "that campaign isn't behind or short of its views",
  // migration 149: a Deal Booster (a business's own ads, aimed at its audience too)
  store: "choose the business",
  storeLive: "a Deal Booster is for a business with its store on show",
  storeLocked: "a campaign's business stays the same once it has a banner: book a new campaign instead",
  postcodes: "list postcodes of 4 numbers, each one in Australia",
  postcodesMany: "a Deal Booster can be aimed at up to 200 postcodes",
  remarket: "say whether it goes to members who looked at the business's listings or listings like them",
  audience: "only a Deal Booster can be aimed at where people live or what they looked at",
  boosterBuy: "a Deal Booster is bought by the thousand views",
  boosterSpot: "a Deal Booster runs on the home page or in search results",
  boosterLeast: "a Deal Booster is at least $1,230 before GST, and at least $410 a month before GST",
};
/** A refusal as the member reads it: its first letter a capital, ending with a full stop (errorWords' pass-through). */
export const sentence = (w: string) => `${w[0].toUpperCase()}${w.slice(1)}${/[.!?]$/.test(w) ? "" : "."}`;

/** "AD-00012": a campaign's booking number (ad_campaign_ref()). */
export const campaignRef = (id: number) => `AD-${String(id).padStart(5, "0")}`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real day "YYYY-MM-DD" (ad_day()), or null. */
export function dayOf(s: unknown): string | null {
  if (typeof s !== "string" || !DAY.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}
const dayNumber = (s: string) => Math.round(new Date(`${s}T00:00:00Z`).getTime() / 86_400_000);
/** How many days from the first to the last, both counted. */
export const campaignDays = (from: string, to: string) => dayNumber(to) - dayNumber(from) + 1;
/** Today in Brisbane, "YYYY-MM-DD". */
export const brisbaneToday = (now = Date.now()) => new Date(now + 10 * 3_600_000).toISOString().slice(0, 10);
/** Brisbane's midnight at the start of a day. */
export const brisbaneMidnight = (day: string) => Date.parse(`${day}T00:00:00+10:00`);

const cents = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
/** What a campaign costs before GST (ad_campaign_price()): each day, each week, or each thousand views at its rate. */
export function campaignPrice(c: { buy: AdBuy; rate: number; starts_on: string; ends_on: string; views: number | null }): number {
  const days = campaignDays(c.starts_on, c.ends_on);
  if (c.buy === "day") return cents(c.rate * days);
  if (c.buy === "week") return cents(c.rate * Math.floor(days / 7));
  return cents((c.rate * (c.views ?? 0)) / 1000);
}
/** GST on it, to the cent (a tenth: advertising here is a taxable supply). */
export const campaignGst = (exGst: number) => cents(exGst / 10);
/** The least a Deal Booster on these dates costs before GST: its least, or its monthly least for that many days if more
 *  (round(monthly × days / month, 2), as the database works it out). */
export const boosterLeast = (from: string, to: string) =>
  Math.max(BOOSTER_LIMITS.least, cents((BOOSTER_LIMITS.monthly * campaignDays(from, to)) / BOOSTER_LIMITS.month));
/** A postcode a Deal Booster can name: 4 numbers (the database also checks it's one in Australia). */
export const POSTCODE = /^[0-9]{4}$/;
/** The postcodes typed into staff's box, as the API reads them (campaignInput()): split at spaces, commas and semicolons. */
export const postcodesOf = (t: string) => t.split(/[ \t\r\n,;]+/).filter((x) => x.length > 0);

/** What a campaign is aimed at, in words: "Cars and Boats & marine · Queensland · $10,000 to $50,000", or every page. */
export function aimLine(c: { categories?: string[] | null; states?: string[] | null; price_min?: number | null; price_max?: number | null }): string {
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const parts: string[] = [];
  const cats = (c.categories ?? []).map(categoryLabel);
  const states = (c.states ?? []).map((s) => STATE_NAMES[s] ?? s);
  if (cats.length) parts.push(list(cats));
  if (states.length) parts.push(list(states));
  const lo = c.price_min ?? null, hi = c.price_max ?? null;
  if (lo !== null && hi !== null) parts.push(`${money(lo)} to ${money(hi)}`);
  else if (lo !== null) parts.push(`from ${money(lo)}`);
  else if (hi !== null) parts.push(`up to ${money(hi)}`);
  return parts.length ? parts.join(" · ") : "Every page it's on";
}

export type CampaignRow = {
  id: number; ref: string; name: string; advertiser: string; contact: string | null; spot: string; buy: AdBuy; starts_on: string; ends_on: string;
  views: number | null; rate: number; categories: string[]; states: string[]; price_min: number | null; price_max: number | null;
  status: "booked" | "paused" | "cancelled"; note: string | null; cancelled_why: string | null; price: number; banners: number; running: number;
  shown: number; clicks: number; today: number;
  /** a Deal Booster's business (migration 149) and audience: its postcodes, and whether it goes to members who looked at
   *  the business's listings or ones like them */
  store_id?: number | null; store?: { id: number; name: string; slug: string; live?: boolean } | null; postcodes?: string[]; remarket?: boolean;
};

/** Where a campaign is up to, for staff, and the colour of its pill: booked (not started), running, on track or behind
 *  (by the thousand views: under nine tenths of what an even spread would have shown by now is behind), delivered,
 *  finished (short, when its views weren't all shown), paused or cancelled. */
export function campaignState(c: Pick<CampaignRow, "status" | "buy" | "starts_on" | "ends_on" | "views" | "shown">, now = Date.now()):
  { label: string; tone: "run" | "booked" | "warn" | "off" } {
  const today = brisbaneToday(now);
  if (c.status === "cancelled") return { label: "Cancelled", tone: "off" };
  if (c.buy === "views" && c.views !== null && c.shown >= c.views) return { label: "Delivered", tone: "off" };
  if (c.status === "paused") return { label: "Paused", tone: "warn" };
  if (c.starts_on > today) return { label: "Booked", tone: "booked" };
  if (c.ends_on < today) return c.buy === "views" ? { label: "Finished short", tone: "warn" } : { label: "Finished", tone: "off" };
  if (c.buy !== "views" || c.views === null) return { label: "Running", tone: "run" };
  const from = brisbaneMidnight(c.starts_on), to = brisbaneMidnight(c.ends_on) + 86_400_000;
  const expected = c.views * Math.min(1, Math.max(0, (now - from) / (to - from)));
  return c.shown >= expected * PACE.behind ? { label: "On track", tone: "run" } : { label: "Behind", tone: "warn" };
}

const count = (n: number) => Math.round(n).toLocaleString("en-AU");
/** A click-through rate: "0.15%" (none without views; ad_rate_text()'s). */
export const clickRate = (views: number, clicks: number) => (views > 0 ? `${(Math.round((clicks / views) * 10000) / 100).toLocaleString("en-AU")}%` : "");
/** "18 clicks (0.15%)", "1 click"; no rate without views. */
export const clicksLine = (views: number, clicks: number) => `${count(clicks)} ${clicks === 1 ? "click" : "clicks"}${views > 0 ? ` (${clickRate(views, clicks)})` : ""}`;
/** How it's going: "12,340 of 50,000 views (25%) · 18 clicks (0.15%)", or by the day or week "12,340 views · 18 clicks (0.15%)". */
export function deliveryLine(c: Pick<CampaignRow, "buy" | "views" | "shown" | "clicks">): string {
  const clicks = clicksLine(c.shown, c.clicks);
  if (c.buy === "views" && c.views) return `${count(c.shown)} of ${count(c.views)} views (${Math.min(100, Math.floor((c.shown / c.views) * 100))}%) · ${clicks}`;
  return `${count(c.shown)} ${c.shown === 1 ? "view" : "views"} · ${clicks}`;
}
/** What it costs: "$1,250.00 + GST ($25.00 a thousand views)". */
export const priceLine = (c: Pick<CampaignRow, "buy" | "price" | "rate">) => `${money(c.price, true)} + GST (${money(c.rate, true)} ${AD_BUYS[c.buy].rate})`;
/** How it's bought and where: "By the thousand views, Listing pages". */
export const boughtLine = (c: Pick<CampaignRow, "buy" | "spot">) => `${AD_BUYS[c.buy].label}, ${isSpot(c.spot) ? AD_SPOTS[c.spot].label : c.spot}`;

export type CampaignFields = {
  id: number | null; name: string; advertiser: string; contact: string; spot: string; buy: string; starts_on: string; ends_on: string;
  views: number | null; rate: number | null; categories: string[]; states: string[]; price_min: number | null; price_max: number | null; note: string;
  /** a Deal Booster's business (null: any other advertiser), its postcodes and remarketing (migration 149) */
  store?: number | null; postcodes?: string[]; remarket?: boolean;
};

/** What's wrong with a campaign before it's sent: the database's own checks (admin_ad_campaign_save), in its words.
 *  `was` is the campaign as saved, when it's a change; `today` is Brisbane's. A Deal Booster's advertiser and email are its
 *  business's when they're left empty, and whether its store is on show (and each postcode is one in Australia) is the
 *  database's to say. */
export function campaignProblem(f: CampaignFields, today: string, was?: Pick<CampaignRow, "starts_on" | "ends_on" | "spot" | "buy" | "banners" | "shown"> & { store_id?: number | null } | null): string | null {
  const e = CAMPAIGN_ERRORS;
  const say = (w: string) => sentence(w);
  const name = f.name.trim(), adv = f.advertiser.trim(), contact = f.contact.trim();
  const store = f.store ?? null, pcs = f.postcodes ?? [], remarket = f.remarket === true;
  if (store !== null && !(Number.isSafeInteger(store) && store > 0)) return say(e.store);
  if (was && was.banners > 0 && store !== (was.store_id ?? null)) return say(e.storeLocked);
  if (name.length < 2 || name.length > 120) return say(e.name);
  if (!(store !== null && adv === "") && (adv.length < 2 || adv.length > 120)) return say(e.advertiser);
  if (contact && (contact.length > 120 || !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(contact))) return say(e.contact);
  if (!isSpot(f.spot)) return say(e.spot);
  if (!isBuy(f.buy)) return say(e.buy);
  if (VIEWS_ONLY_SPOTS.includes(f.spot as AdSpot) && f.buy !== "views") return say(f.spot === "large" ? e.large : e.native);
  if (was && was.banners > 0 && (f.spot !== was.spot || f.buy !== was.buy)) return say(e.locked);
  const from = dayOf(f.starts_on), to = dayOf(f.ends_on);
  if (!from || !to || to < from) return say(e.dates);
  if (campaignDays(from, to) - 1 > CAMPAIGN_LIMITS.longest) return say(e.long);
  if (!was && from < today) return say(e.past);
  if (was && was.starts_on <= today && from !== was.starts_on) return say(e.started);
  if (was && was.starts_on > today && from < today) return say(e.past);
  if (was && to < today && to !== was.ends_on) return say(e.ended);
  if (f.buy === "week" && campaignDays(from, to) % 7 !== 0) return say(e.week);
  if (f.buy === "views") {
    const v = f.views;
    if (v === null || !Number.isInteger(v) || v < CAMPAIGN_LIMITS.viewsMin || v > CAMPAIGN_LIMITS.viewsMax || v % CAMPAIGN_LIMITS.viewsStep !== 0) return say(e.views);
    if (was && v < was.shown) return say(e.fewer);
  }
  const r = f.rate;
  if (r === null || !(r > 0) || r > CAMPAIGN_LIMITS.rateMax || cents(r) !== r) return say(e.rate);
  if (f.categories.some((c) => !AIM_CATEGORIES.includes(c))) return say(e.cats);
  if (f.states.some((s) => !AIM_STATES.includes(s))) return say(e.states);
  const whole = (x: number | null) => x === null || (Number.isInteger(x) && x >= 0 && x <= CAMPAIGN_LIMITS.priceMax);
  if (!whole(f.price_min) || !whole(f.price_max) || (f.price_min !== null && f.price_max !== null && f.price_min > f.price_max)) return say(e.price);
  if (f.categories.length || f.states.length || f.price_min !== null || f.price_max !== null) {
    if (f.buy !== "views") return say(e.aimBuy);
    if (!AIM_SPOTS.includes(f.spot as AdSpot)) return say(e.aimSpot);
  }
  if (pcs.some((p) => !POSTCODE.test(p))) return say(e.postcodes);
  if (new Set(pcs).size > BOOSTER_LIMITS.postcodes) return say(e.postcodesMany);
  if (store === null && (pcs.length > 0 || remarket)) return say(e.audience);
  if (store !== null) {
    if (f.buy !== "views") return say(e.boosterBuy);
    if (!BOOSTER_SPOTS.includes(f.spot as AdSpot)) return say(e.boosterSpot);
    if (campaignPrice({ buy: "views", rate: r, starts_on: from, ends_on: to, views: f.views }) < boosterLeast(from, to)) return say(e.boosterLeast);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The advertiser's own (migration 119; register section 67): their campaigns and each one's report, found by the email
// they log in with (the campaign's contact), the way the reference site reports to its advertisers: the views shown (of those
// booked), the clicks and the click-through rate, by banner size and by what each page was about, and the report when it
// ends. Totals only, never who.
// ---------------------------------------------------------------------------------------------------------------------

/** A campaign as its advertiser sees it (ad_campaign_mine()): never our name for it, our team's note or the other
 *  bookings of its spot. */
export type MyCampaign = Pick<CampaignRow, "id" | "ref" | "advertiser" | "spot" | "buy" | "starts_on" | "ends_on" | "views" | "rate"
  | "categories" | "states" | "price_min" | "price_max" | "status" | "cancelled_why" | "price" | "banners" | "running" | "shown" | "clicks" | "today">
  & { cancelled_at: string | null; reported_at: string | null; created_at: string;
    /** a Deal Booster's audience (migration 149): never who's in it */
    booster?: { postcodes: string[]; remarket: boolean } | null };
/** One part of a report: a size, a category or a state ('' when it wasn't recorded, or the page wasn't about one). */
export type ReportPart = { key: string; views: number; clicks: number };
/** One of its banners, as its advertiser sees it: what it says, its pictures, its dates, its link (theirs), its numbers,
 *  and (migration 146) its video with how many times it played and was watched to the end. */
export type MyBanner = {
  id: number; alt: string; images: Partial<Record<AdSize, string>>; active: boolean; starts_at: string; ends_at: string | null; link: string | null;
  views: number; clicks: number; video?: { path: string; seconds: number } | null; plays?: number; done?: number;
};
/** A video's totals in a campaign's report (migration 146): its plays, how many got a quarter, half, three quarters and
 *  all the way through, and the seconds watched in all. */
export type VideoTotals = { plays: number; q25: number; q50: number; q75: number; done: number; watched: number };
/** A campaign's report (my_ad_campaign()). A large banner's has each day's plays and how many were watched to the end,
 *  and the video's totals (none elsewhere). */
export type MyCampaignReport = MyCampaign & {
  days: { day: string; views: number; clicks: number; plays?: number; done?: number }[]; by_size: ReportPart[]; by_category: ReportPart[]; by_state: ReportPart[];
  creatives: MyBanner[]; video?: VideoTotals | null;
};

/** Where each spot is, as a report's email says it (ad_spot_where()). */
export const AD_SPOT_WHERE: Record<AdSpot, string> = {
  home: "on the home page", search: "between search results", rail: "beside search results", lot: "on listing pages", watch: "on watchlists",
  native: "in search results, as a native ad", large: "in search results, as a large banner or video",
};
/** What a report calls a part it hasn't got (ad_size_name(), ad_campaign_sheet()). */
export const REPORT_WORDS = { notRecorded: "Not recorded", noCategory: "Not about one category", noState: "Not about one state" };
/** A size as a report names it (ad_size_name()): "Leaderboard 728 × 90". */
export const sizeName = (k: string) => (isSize(k) ? `${AD_SIZES[k].name} ${AD_SIZES[k].w} × ${AD_SIZES[k].h}` : REPORT_WORDS.notRecorded);
/** The page's category in a report: its name, or not about one. */
export const pageCategory = (k: string) => (k ? categoryLabel(k) : REPORT_WORDS.noCategory);
/** The page's state in a report: its name ("Queensland"), or not about one. */
export const pageState = (k: string) => (k ? STATE_NAMES[k] ?? k : REPORT_WORDS.noState);
/** A video's numbers as a report says them (ad_campaign_report_text(), migration 146): its plays, how many were watched to
 *  the end and the rate ("1 of 2: 50%"), the seconds watched on average to a tenth ("17.0"), and how far through each
 *  quarter got, as rows of a bar list. Nothing when it hasn't played. */
export function videoReport(v: VideoTotals | null | undefined): { plays: string; done: string; rate: string; average: string; marks: { label: string; value: number; sub: string }[] } | null {
  if (!v || !(Number(v.plays) > 0)) return null;
  const plays = Number(v.plays), share = (n: number) => clickRate(plays, Number(n) || 0);
  return {
    plays: count(plays), done: count(Number(v.done) || 0), rate: share(v.done),
    average: (Math.round(((Number(v.watched) || 0) / plays) * 10) / 10).toLocaleString("en-AU", { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    marks: ([["q25", 0], ["q50", 1], ["q75", 2], ["done", 3]] as const).map(([k, i]) => ({ label: ADVERTISING_PAGE.video.marks[i], value: Number(v[k]) || 0, sub: share(v[k]) })),
  };
}
/** A breakdown as a bar list's rows: each part's views, with its clicks and their rate. */
export function reportRows(parts: readonly ReportPart[] | null | undefined, label: (k: string) => string): { label: string; value: number; sub: string }[] {
  return (parts ?? []).map((p) => { const v = Number(p.views) || 0; return { label: label(p.key), value: v, sub: clicksLine(v, Number(p.clicks) || 0) }; });
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A day ("2027-01-04") as a report writes it: "4 January 2027" (ad_campaign_report_text()'s; fixed month names). */
export function reportDay(d: string): string {
  const [y, m, n] = d.slice(0, 10).split("-").map(Number);
  return m >= 1 && m <= 12 ? `${n} ${MONTHS[m - 1]} ${y}` : d;
}
/** A moment as a report writes it, on Brisbane's day: "4 January 2027". */
export const reportWhen = (iso: string) => reportDay(brisbaneToday(Date.parse(iso)));
/** What's happening with it, for its advertiser, and what we'll do: none when there's nothing to say. */
export function myCampaignNote(c: Pick<MyCampaign, "status" | "buy" | "starts_on" | "ends_on" | "views" | "shown" | "running" | "cancelled_why" | "reported_at">, now = Date.now()): string | null {
  const w = ADVERTISING_PAGE.notes, today = brisbaneToday(now), label = campaignState(c, now).label;
  if (c.status === "cancelled") return w.cancelled(c.cancelled_why ?? "");
  if (label === "Finished short") return w.short;
  if (label === "Finished" || label === "Delivered") return c.reported_at ? w.reported(reportWhen(c.reported_at)) : null;
  if (c.status === "paused") return w.paused;
  if (c.running === 0 && c.ends_on >= today) return w.noBanner;
  if (label === "Behind") return w.behind;
  return null;
}

/** The advertiser's page (/account/advertising), in My Tyrebiter while a campaign is booked with the email they log in with. */
export const ADVERTISING_PAGE = {
  title: "Advertising",
  heading: "Your advertising",
  lede: "Your ad campaigns on Tyrebiter and how each is going: its views, clicks and click-through rate by day, banner, size and page. Totals only: we never know or say who saw or clicked.",
  none: "There's no ad campaign booked with the email address you log in with.",
  noneHow: "A campaign shows here once it's booked with that address. If yours was booked with another one, ask us to change it.",
  advertise: "Advertise with us",
  contact: "Contact us",
  open: "See its report",
  back: "Back to your campaigns",
  dates: (from: string, to: string) => `${reportDay(from)} to ${reportDay(to)}`,
  facts: { booking: "Booking", advertiser: "Advertiser", where: "Where", bought: "How it's bought", dates: "Dates", aim: "Aimed at", price: "Price", audience: "Who it's for" },
  /** a Deal Booster (migration 149): its line beside the booking */
  booster: "Deal Booster",
  boosterNote: "It's shown to the people above on the pages it's aimed at. We never know or say who they are: members can turn off ads based on what they look at, and the totals here are all we keep.",
  tiles: { booked: "Views booked", days: "Days", shown: "Views", clicks: "Clicks", rate: "Click-through rate" },
  today: (n: number) => `${count(n)} today`,
  notes: {
    noBanner: "No banner is showing yet: send us your banners and link, and we'll check them and set them going.",
    paused: "Paused: its banners aren't showing for now.",
    behind: "It's had fewer views than an even spread would have given it by now: we'll be in touch before it ends.",
    short: "It didn't get all the views you booked: we'll be in touch about the rest.",
    cancelled: (why: string) => `Cancelled${why ? `: ${why}` : "."}`,
    reported: (day: string) => `Its report was sent on ${day}.`,
  },
  daysTitle: "Each day",
  daysChart: "Views each day",
  daysEmpty: "Nothing yet: its first day is still to come.",
  daysColumns: ["Day", "Views", "Clicks", "Click-through rate"],
  bannersTitle: "Each banner",
  noBanners: "No banners yet.",
  banner: (id: number) => `Banner ${id}`,
  showing: "Showing",
  notShowing: "Not showing",
  goesTo: (host: string) => `Goes to ${host}`,
  sizesTitle: "By size",
  catsTitle: "By what the page was about",
  statesTitle: "By the page's state",
  report: "Download the report",
  reportNote: "A spreadsheet of each day, banner, size and page, with its views, clicks and click-through rate (and a video's plays, how far through people watched and the seconds watched).",
  // migration 146: a video's numbers
  video: {
    title: "The video",
    tiles: { plays: "Plays", done: "Watched to the end", rate: "Completion rate", average: "Seconds watched, on average" },
    marksTitle: "How far through people watched",
    marks: ["A quarter of the way", "Halfway", "Three quarters of the way", "To the end"] as const,
    banner: (plays: number, done: number) => `Video: ${count(plays)} ${plays === 1 ? "play" : "plays"}, ${count(done)} watched to the end`,
    length: (seconds: number) => `${Math.round(seconds)}-second video`,
    none: "The video hasn't played yet.",
    daysColumns: ["Plays", "Watched to the end"],
  },
  howTitle: "How we count",
  how: [
    "A view is counted once at least half your banner has been on screen for a second, and a click when someone follows it.",
    "Search engines and other robots aren't counted, and nor are views from browsers that ask not to be tracked, or more than 30 views or 5 clicks an hour on one banner from one network.",
    "A page's category and state are what it was about (the search, or the listing being looked at), never who was looking.",
    "Clicks to your own website carry utm_source=tyrebiter and utm_medium=display (native for a native ad), with the spot as utm_campaign, so you can see those visits in your own analytics.",
    "A video starts with the sound off once half of it is on screen. We count a play when it starts, each quarter it gets through, the end and the seconds watched. It waits for people who've asked their device to reduce motion or save data to press play, and nothing about it is counted for browsers that ask not to be tracked.",
  ],
  notFound: "We couldn't find that campaign.",
  loading: "Loading…",
  failed: "Your advertising didn't load.",
  again: "Try again",
};

