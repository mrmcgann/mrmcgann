// The dealer dashboard's words and sums (migration 76; the reference site's dealer tool): the new website's /dealer pages. The
// numbers are the database's (dealer_dashboard(), dealer_stock(), dealer_market(), each read as the business's owner
// through /api/dealer/*); this says them and lays them out. Pure: no Next, Node or Angular imports.
import { change, DEVICE_LABELS, SOURCE_LABELS } from "./metrics.ts";
import { CAT, STATE_NAMES } from "./vehicles.ts";
import { dealerName, isDealerTier } from "./dealers.ts";
import { dateTime, money } from "./format.ts";
import { enquiryWhen, tradeLines, type EnquiryKind, type TradeIn } from "./enquiries.ts";
import { SUBTITLE_MAX } from "./listingWords.ts";
import type { StockMarket } from "./marketInsights.ts";
import type { DealerAdsCampaign } from "./promotions.ts";
import type { MessageWarning } from "./scamWords.ts";

/** The periods the dashboard reads: the last 7, 14, 30 or 90 days (the database's dealer_days rule). */
export const DEALER_DAYS = [7, 14, 30, 90] as const;
export type DealerDays = (typeof DEALER_DAYS)[number];
export const dealerDays = (v: unknown): DealerDays => ((DEALER_DAYS as readonly number[]).includes(Number(v)) ? (Number(v) as DealerDays) : 30);

/** The kinds of lead the database counts, in the order they're shown (watchlist adds aren't leads: they're shown apart). */
export type LeadKind = "emails" | "chats" | "calls" | "questions" | "bidders" | "offers";
export const LEAD_KINDS: [LeadKind, string, string][] = [
  ["emails", "Emails", "Buyers who emailed you from a listing"],
  ["chats", "Chats", "Buyers who started a live chat from a listing"],
  ["calls", "Number shown", "Buyers shown your mobile number on a listing (once each a day)"],
  ["questions", "Questions", "Questions asked on your listings"],
  ["bidders", "Bidders", "Members who bid on your auctions"],
  ["offers", "Offers", "Offers made on your listings"],
];

export interface DealerTotals {
  views: number; watchers: number; emails: number; chats: number; calls: number; questions: number; bidders: number; offers: number;
  listed: number; sold: number; sold_value: number | string; store_views: number | null;
}
export interface DealerDay { day: string; views: number; watchers: number; emails: number; chats: number; calls: number; questions: number; bidders: number; offers: number }
export interface BandRange { lo: number; hi: number | null }
export interface DealerDashboard {
  period: { days: number; from: string; to: string };
  before: { from: string; to: string };
  store: { name: string; slug: string; live: boolean; plan: string; limit: number | null; used: number; next_plan: string | null; next_limit: number | null; next_from: string | null; paid_until: string | null };
  totals: DealerTotals;
  was: DealerTotals;
  daily: DealerDay[];
  stock: { live: number; drafts: number; aged: number; soon: number; aged_days: number; soon_days: number };
  audience: { views: number; visitors: number; regions: Record<string, number>; devices: Record<string, number>; sources: Record<string, number>; since: string };
}
export interface Rating { is: "above" | "about" | "below" | null; why?: "new" | "few"; mine?: number; similar?: number; listings?: number; photos?: number | null; words?: number | null; day?: string }
export interface StockRow {
  id: number; stock_ref?: string | null; title: string; category: string; make: string | null; model: string | null; year: number | null;
  status: string; method: string | null; package: string | null; covered: boolean; tier: string | null;
  price: number | null; was_price: number | null; bid_count: number | null; cover_url?: string | null;
  /** how an asking price shows (migration 164): asking, plus_gst (its price is the full one) or poa (none) */
  price_type?: string | null;
  published_at: string | null; ends_at: string | null; age: number | null; aged: "aged" | "soon" | null;
  views: number; views_total: number; watchers: number; emails: number; chats: number; calls: number; questions: number; bidders: number; offers: number;
  photos: number; words: number; ended: string | null; rating: Rating | null;
  /** against similar listings on the market (migration 141, MyListings): the latest night's, or when it came down */
  market?: StockMarket | null;
}
export interface DealerMarket {
  period: { days: number; from: string; to: string };
  categories: string[];
  bench_day: string | null;
  sell: { sold: number; days: number | null; rows: { category: string; band: number; range: BandRange; sold: number; days: number | null; market_sold: number; market_days: number | null }[] };
  searches: { term: string; n: number }[];
  makes: { category: string; make: string; model: string; views: number; watches: number }[];
  bands: { category: string; band: number; range: BandRange; views: number; watches: number }[];
}

/** The menu, in the dealer tool's order: the dashboard, the stock, then the reports. */
export const DEALER_NAV: [string, string][] = [
  ["/dealer", "Dashboard"], ["/dealer/inbox", "Inbox"], ["/dealer/chat", "Live chat"], ["/dealer/special-offers", "Special and finance offers"], ["/dealer/offers", "Watchlist offers"], ["/dealer/boosts", "Boosts"], ["/dealer/enquiry-forms", "Enquiry forms"], ["/dealer/listing-text", "Listing text"], ["/dealer/services", "Dealer services"], ["/dealer/locations", "Other locations"], ["/dealer/makes", "Authorised makes"], ["/dealer/stock", "Stock"], ["/dealer/top-picks", "Top picks"], ["/dealer/upload", "Stock upload"], ["/dealer/shop", "Online shop"], ["/dealer/spins", "360° spins"], ["/dealer/insights", "Market insights"], ["/dealer/leads", "Leads"], ["/dealer/aged", "Aged stock"],
  ["/dealer/popular", "Popular listings"], ["/dealer/time-to-sell", "Time to sell"], ["/dealer/audience", "Audience"],
  ["/dealer/searches", "What buyers want"], ["/dealer/team", "Team"], ["/dealer/software", "Software"],
];

export const DEALER_HOME = {
  title: "Dealer dashboard",
  menu: "Dealer dashboard",
  navHead: "Your business",
  lede: "How your listings are doing: their views and leads, how they compare with similar listings on Tyrebiter, and what buyers are looking for.",
  period: (d: number) => `Last ${d} days`,
  checking: "Getting your numbers…",
  failed: "Your numbers didn't load.",
  again: "Try again",
  noStore: "The dealer dashboard comes with a store on Tyrebiter.",
  noStoreLink: "Set up your store",
  download: "Download as a spreadsheet",
  views: "Views",
  viewsHint: "How many times your listings were viewed (each person once a day, as each listing counts its views)",
  leads: "Leads",
  leadsHint: "Emails, chats, numbers shown, questions, bidders and offers",
  watchers: "Watchlist adds",
  watchersHint: "Times your listings were added to a watchlist",
  sold: "Sold",
  soldHint: "Auctions that sold, and asking-price listings you marked sold",
  listed: "New listings",
  listedHint: "Listings that went live",
  storeViews: "Store page views",
  storeViewsHint: "Views of your store's own page",
  viewsChart: "Views each day",
  leadsChart: "Leads each day",
  package: "Your package",
  storeOnly: "Your store on its own: each listing pays its own fee.",
  packageLine: (tier: string, used: number, limit: number | null) => `${dealerName(tier)} dealer package: ${used} of ${limit ?? 0} listings covered.`,
  packageNext: (tier: string, limit: number | null, from: string) => `Changing to ${dealerName(tier)} for ${limit ?? 0} listings from ${from}.`,
  packageLink: "Your store and package",
  stock: "Your stock",
  stockLink: "See your stock",
  live: "Live",
  drafts: "Drafts",
  aged: "Aged",
  soon: "Nearly aged",
  top: "Most viewed",
  topLink: "Popular listings",
  nothingYet: "Nothing yet: your numbers fill in as people look at your listings.",
  sellAgain: "Start a listing",
};

/** "Up 12% on the 30 days before", "Down 5%…", "The same as…", "New in these 30 days", or nothing to compare. */
export function dealerChange(now: number | null | undefined, was: number | null | undefined, days: number): { dir: "up" | "down" | "flat" | "new" | "none"; text: string } {
  const n = Number(now ?? 0), w = Number(was ?? 0);
  if (now == null || was == null) return { dir: "none", text: "" };
  if (w === 0) return n === 0 ? { dir: "none", text: `None in the ${days} days before either` } : { dir: "new", text: `None in the ${days} days before` };
  const c = change(n, w) ?? 0;
  const pct = Math.round(Math.abs(c) * 100);
  if (pct === 0) return { dir: "flat", text: `The same as the ${days} days before` };
  return { dir: c > 0 ? "up" : "down", text: `${c > 0 ? "Up" : "Down"} ${pct}% on the ${days} days before` };
}

/** Leads: emails, chats, numbers shown, questions, bidders and offers (a day's, a listing's or a period's). */
export const leadsOf = (t: Partial<Record<LeadKind, number | null>> | null | undefined) =>
  t ? LEAD_KINDS.reduce((a, [k]) => a + Number(t[k] ?? 0), 0) : 0;

/** Each day's value, for a chart: views, watchlist adds, one kind of lead, or all the leads. */
export function dayPoints(daily: DealerDay[], key: "views" | "watchers" | LeadKind | "leads"): { day: string; value: number }[] {
  return daily.map((d) => ({ day: d.day, value: key === "leads" ? leadsOf(d) : Number(d[key] ?? 0) }));
}

/** A price band in words: "Under $5,000", "$10,000 to $19,999", "$100,000 and over". */
export function bandWords(r: BandRange | null | undefined): string {
  if (!r) return "–";
  if (!r.lo) return `Under ${money((r.hi ?? 0) + 1)}`;
  if (r.hi == null) return `${money(r.lo)} and over`;
  return `${money(r.lo)} to ${money(r.hi)}`;
}

export const categoryName = (c: string) => CAT[c]?.label ?? c;

/** A listing's status in words (the spreadsheet's too: dealer_stock_csv() says the same). */
export const STOCK_STATUS: Record<string, string> = {
  draft: "Draft", scheduled: "Scheduled", live: "Live", referred: "Waiting on your decision", offers: "Taking offers", sold: "Sold", passed: "Didn't sell",
};
export const STOCK_ENDED: Record<string, string> = {
  sold: "Sold", package: "Came down with your dealer package", staff: "Taken down by Tyrebiter", taken: "Taken down",
};
export const stockStatus = (r: Pick<StockRow, "status" | "ended">) =>
  r.status === "cancelled" ? STOCK_ENDED[r.ended ?? ""] ?? "Ended" : STOCK_STATUS[r.status] ?? r.status;

/** Which of the stock page's tabs a listing is under. */
export type StockTab = "live" | "drafts" | "ended";
export const stockTab = (r: Pick<StockRow, "status">): StockTab =>
  r.status === "draft" || r.status === "scheduled" ? "drafts" : ["live", "referred", "offers"].includes(r.status) ? "live" : "ended";

export const STOCK_PAGE = {
  title: "Stock",
  lede: "Every listing of yours: what's live, waiting and ended in the last 90 days, each with its numbers for the period, and against the market: how its price sits with similar listings for sale, how many there are and how quickly similar ones sell.",
  tabs: { live: "Live", drafts: "Drafts", ended: "Ended" } as Record<StockTab, string>,
  find: "Find a listing by its title, number or stock number",
  columns: ["Listing", "Price", "Days listed", "Views", "Watchers", "Leads", "Against similar listings"],
  covered: "Covered by your package",
  stockRef: (ref: string) => `stock number ${ref}`,
  empty: { live: "Nothing live right now.", drafts: "No drafts.", ended: "Nothing ended in the last 90 days." } as Record<StockTab, string>,
  none: "Nothing matches that.",
  manage: "Manage in My listings",
  viewsTotal: (n: number) => `${n.toLocaleString("en-AU")} all time`,
  days: (n: number | null) => (n == null ? "–" : n === 1 ? "1 day" : `${n} days`),
};

/** How a listing is doing against similar ones (the database's rating: dealer_rating()), in words. */
export const RATING_WORDS = {
  above: "More views than similar listings",
  about: "About the same views as similar listings",
  below: "Fewer views than similar listings",
  new: "Too new to compare",
  few: "Not enough similar listings to compare",
};
export function ratingWords(r: Rating | null | undefined): { label: string; tone: "good" | "bad" | "flat" | "none"; note: string } {
  if (!r) return { label: "", tone: "none", note: "" };
  if (!r.is) return { label: r.why === "new" ? RATING_WORDS.new : RATING_WORDS.few, tone: "none", note: r.why === "new" ? "It's compared once it's been up 3 days." : "" };
  const note = `${(r.mine ?? 0).toFixed(1)} views a day, against ${(r.similar ?? 0).toFixed(1)} for the ${r.listings ?? 0} similar listings (the same category and price band) over the last 14 days.`;
  return { label: RATING_WORDS[r.is], tone: r.is === "above" ? "good" : r.is === "below" ? "bad" : "flat", note };
}

/** What might help a listing with fewer views: how its photos, words and price compare with similar listings', in fact
 *  only (the reference site's tips: more detail, more photos and video, priced in line with the market). */
export function ratingTips(row: Pick<StockRow, "photos" | "words" | "rating"> & Partial<Pick<StockRow, "price" | "market">>): string[] {
  const r = row.rating;
  if (!r || !r.is) return [];
  const tips: string[] = [];
  if (r.photos != null && row.photos < r.photos * 0.75) tips.push(`Similar listings have about ${r.photos} photos; this one has ${row.photos}.`);
  if (r.words != null && row.words < r.words * 0.75) tips.push(`Similar listings' descriptions run to about ${r.words} words; this one's is ${row.words}.`);
  const m = row.market, price = row.price;
  if (m?.now && m.asking && price && price > m.asking * 1.1) {
    tips.push(`It's ${Math.round((price / m.asking - 1) * 100)}% above the ${money(m.asking)} similar listings for sale ask on average.`);
  }
  return tips;
}

/** Views a day over the period, for ranking listings fairly however long each has been up. */
export const viewsPerDay = (r: Pick<StockRow, "views" | "age">, days: number) => r.views / Math.max(1, Math.min(days, (r.age ?? 0) + 1));
const perDay = viewsPerDay;

/** The most viewed live listings in the period. */
export const mostViewed = (rows: StockRow[], days: number, n = 10) =>
  rows.filter((r) => stockTab(r) === "live" && r.views > 0).sort((a, b) => perDay(b, days) - perDay(a, days) || b.views - a.views || a.id - b.id).slice(0, n);

/**
 * Live listings that need a hand: those with fewer views than similar listings first, then those up 3 days or more that
 * can't be compared yet, the fewest views a day first. A listing doing as well as similar ones, or better, isn't here.
 */
export const needAttention = (rows: StockRow[], days: number, n = 10) =>
  rows.filter((r) => stockTab(r) === "live" && (r.age ?? 0) >= 3 && r.rating?.is !== "above" && r.rating?.is !== "about")
    .sort((a, b) => Number(b.rating?.is === "below") - Number(a.rating?.is === "below") || perDay(a, days) - perDay(b, days) || a.id - b.id)
    .slice(0, n);

export const POPULAR_PAGE = {
  title: "Popular listings",
  lede: "Your listings with the most views a day in the period, and those that need a hand.",
  top: "Most viewed",
  attention: "Need attention",
  attentionNote: "Those with fewer views than similar listings, then those we can't compare yet; the fewest views a day first.",
  perDay: (v: number) => `${v.toFixed(1)} views a day`,
  none: "Nothing to show yet.",
};

export const LEADS_PAGE = {
  title: "Leads",
  lede: "How buyers got in touch about your listings: emails, chats, numbers shown, questions, bids and offers. Here you see how many. The emails, chats and questions themselves are in your inbox; who was shown your number, you never see.",
  chart: "Leads each day",
  byKind: "By kind",
  byListing: "By listing",
  columns: ["Listing", "Emails", "Chats", "Number shown", "Questions", "Bidders", "Offers", "Watchlist adds"],
  none: "No leads in this period yet.",
};

export const AGED_PAGE = {
  title: "Aged stock",
  lede: (aged: number, soon: number) => `Aged stock is a listing that's been up for ${aged} days or more; nearly aged, ${soon} to ${aged - 1} days. Most dealers draw the line about there, as a cue to look at the price, the photos and the words again.`,
  aged: "Aged",
  soon: "Nearly aged",
  none: "Nothing here.",
  columns: ["Listing", "Days listed", "Price", "Views", "Watchers", "Against similar listings"],
  ideas: "What you can do from My listings: change the price, put it on sale for a while (stores), or add photos and words.",
};

export const TIME_TO_SELL_PAGE = {
  title: "Time to sell",
  lede: "How many days your listings took to sell, from going live to sold, over the last year, against similar listings on Tyrebiter: the same category and price band. Theirs show once there are 5 sales or more.",
  yours: (days: number | null, n: number) => (n === 0 || days == null ? "You haven't sold anything here in the last year yet." : `Your listings took ${days.toFixed(1)} days to sell (the middle of your ${n} ${n === 1 ? "sale" : "sales"}).`),
  columns: ["Category", "Price band", "Your sales", "Your days to sell", "All sales", "Their days to sell"],
  none: "No sales to compare yet.",
  days: (d: number | null) => (d == null ? "–" : `${d.toFixed(1)} days`),
};

export const AUDIENCE_PAGE = {
  title: "Audience",
  lede: "Who looked at your listings: from which states, on what and from where. Counted from visits to your listings (we keep visits for 90 days), never who.",
  visitors: "People",
  visitorsHint: "Each person counted once a day",
  views: "Listing views",
  regions: "Where they are",
  devices: "What they used",
  sources: "Where they came from",
  none: "No visits in this period yet.",
};

/** A breakdown in words, biggest first: the states (Overseas, Unknown), the devices or where visits came from. */
export function audienceRows(kind: "regions" | "devices" | "sources", counts: Record<string, number> | null | undefined): { label: string; value: number }[] {
  const name = (k: string) => kind === "regions" ? (k === "overseas" ? "Overseas" : STATE_NAMES[k] ?? "Not known")
    : kind === "devices" ? DEVICE_LABELS[k] ?? "Not known" : SOURCE_LABELS[k] ?? (k ? k : "Not known");
  return Object.entries(counts ?? {}).map(([k, v]) => ({ label: name(k), value: Number(v) })).filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

export const WANT_PAGE = {
  title: "What buyers want",
  lede: "What buyers searched for on Tyrebiter, and what they looked at most in your categories, over the period.",
  searches: "What they searched for",
  searchesNote: "The filters they used (never the words they typed), 3 searches or more",
  makes: "Most viewed makes and models",
  makesNote: "In your categories",
  bands: "Price bands viewed",
  bandsNote: "Views in your categories, by price",
  none: "Nothing yet.",
  makeLabel: (m: { category: string; make: string; model: string }) => `${m.make}${m.model ? ` ${m.model}` : ""} (${categoryName(m.category)})`,
  watches: (n: number) => (n === 1 ? "1 watchlist add" : `${n} watchlist adds`),
};

/** The package line on the dashboard, or the store on its own. */
export function packageWords(s: DealerDashboard["store"]): string {
  if (!isDealerTier(s.plan)) return DEALER_HOME.storeOnly;
  return DEALER_HOME.packageLine(s.plan, s.used, s.limit);
}

/** "Thu 12 Dec": a day of the period in words (Brisbane's days, as the database counts them). */
export const dayWords = (day: string) => new Date(`${day}T00:00:00+10:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Brisbane" });

// ---------------------------------------------------------------------------------------------------------------------
// The leads inbox (migration 78): the emails buyers send a business from its listings, kept 12 months, with where each
// is up to (dealer_inbox(), dealer_lead(), dealer_lead_update() through /api/dealer/inbox), and the questions on its
// listings (/api/seller/questions). Replies go from the business's own email.
// ---------------------------------------------------------------------------------------------------------------------
export type LeadStatus = "new" | "contacted" | "sold" | "lost";
/** Where an email is up to, in order (the database's steps; the spreadsheet's words are the same). */
export const LEAD_STATUS: [LeadStatus, string][] = [["new", "New"], ["contacted", "Contacted"], ["sold", "Sold"], ["lost", "No sale"]];
export const leadStatusName = (s: string) => LEAD_STATUS.find(([k]) => k === s)?.[1] ?? s;

/** dealer_lead_line(): one email in the list, with what it's about (migration 79): a viewing asked for, or a trade-in. */
export interface InboxLead {
  id: number; lot: number | null; title: string; stock_ref: string | null; first_name: string | null; handle: string | null; email: string | null;
  preview: string; status: LeadStatus; read: boolean; noted: boolean; deleted: boolean; at: string;
  kind?: InboxKind; viewing_at?: string | null; viewing_state?: string | null; trade_in?: TradeIn | null;
  /** a finance enquiry's (migration 163): the offer its listing showed */
  offer?: string | null;
  /** a live chat's (migration 137): the chat to open */
  chat?: number | null;
}
/** What a lead is: an email (with what it's about: migration 79), or a live chat (migration 137). */
export type InboxKind = EnquiryKind | "chat";
/** dealer_inbox(): a page of emails, how many are at each step (of the kind shown), how many of each kind, and how many
 *  questions wait. */
export interface InboxList { counts: Record<LeadStatus | "all", number>; kinds?: Record<InboxKind, number>; questions: number; leads: InboxLead[]; more: boolean }
/** dealer_inbox_counts(): the menu's numbers (and the chats waiting on an answer: migration 137). */
export interface InboxCounts { new: number; questions: number; chats?: number }
/** dealer_lead(): one email in full, the listing as it is now, the same buyer's other emails to the business. */
export interface LeadView extends InboxLead {
  /** the email reads like a known scam (migration 186) */
  warning?: MessageWarning | null;
  message: string; note: string | null; read_at: string | null; contacted_at: string | null; status_at: string | null;
  /** the buyer's mobile, when they chose to send it; when the business's automatic reply went to them */
  phone?: string | null; replied_at?: string | null;
  listing: { id: number; title: string; status: string; method: string | null; price: number | string | null; stock_ref: string | null; cover_url?: string | null } | null;
  others: { id: number; title: string; status: LeadStatus; kind?: InboxKind; at: string }[];
}

/** What each email is about, as the inbox shows and finds them (the spreadsheet says Email, Viewing, Trade-in, Finance). */
export const INBOX_KINDS: [InboxKind, string][] = [["general", "Emails"], ["viewing", "Viewing requests"], ["trade_in", "Trade-ins"], ["finance", "Finance enquiries"], ["chat", "Live chats"]];
export const LEAD_KIND_TAG: Record<InboxKind, string> = { general: "Email", viewing: "Viewing", trade_in: "Trade-in", finance: "Finance", chat: "Live chat" };

export const INBOX_PAGE = {
  title: "Inbox",
  lede: "The emails buyers send you from your listings, and the questions they ask on them, in one place. Reply from your own email, then mark where each one is up to.",
  emails: "Emails",
  questions: "Questions",
  all: "All",
  find: "Find by name, email, listing or stock number",
  findPlaceholder: "Search your inbox",
  findButton: "Find",
  clear: "Clear",
  none: "No emails yet. When a buyer emails you from one of your listings, it's here as well as in your email.",
  noneStatus: (s: string) => `No emails marked ${s.toLowerCase()}.`,
  noneFound: "Nothing matches that.",
  more: "Show more",
  loading: "Getting your inbox…",
  failed: "Your inbox didn't load.",
  again: "Try again",
  pick: "Choose an email to read it.",
  someone: "A member",
  deletedName: "Deleted member",
  deleted: "This member has deleted their account, so their details and message have been taken out.",
  unread: "Unread",
  received: (when: string) => `Received ${when}`,
  stock: (ref: string) => `Stock number ${ref}`,
  listingGone: "This listing has been removed.",
  openListing: "View listing",
  reply: "Reply by email",
  replyHint: "Your reply goes from your own email, straight to them.",
  copy: "Copy email address",
  copied: "Copied",
  replySubject: (title: string) => `Your enquiry about the ${title}`,
  quoteHead: (first: string | null, at: string) => `On ${dateTime(at)}, ${(first || "").trim() || "you"} wrote:`,
  statusHead: "Where it's up to",
  marked: (s: string) => `Marked ${s.toLowerCase()}.`,
  note: "Private note",
  noteHint: "Only you and your team see this.",
  saveNote: "Save note",
  noteSaved: "Note saved.",
  others: "Their other emails to you",
  keep: "Emails stay in your inbox for 12 months.",
  download: "Download as a spreadsheet",
  back: "Back to your inbox",
  questionsLede: "Questions buyers ask on your listings. Your answer shows on the listing for everyone to see, and nobody sees who asked.",
  waiting: (n: number) => (n === 1 ? "1 waiting" : `${n} waiting`),
  waitingLine: (emails: number, questions: number) => {
    const e = emails > 0 ? (emails === 1 ? "1 new email" : `${emails} new emails`) : "";
    const q = questions > 0 ? (questions === 1 ? "1 question" : `${questions} questions`) : "";
    return `${[e, q].filter(Boolean).join(" and ")} waiting in your inbox.`;
  },
  openInbox: "Open your inbox",
  // what each is about (migration 79)
  kindLabel: "Showing",
  kindAll: "Everything",
  noneKind: (k: string) => `No ${k.toLowerCase()} yet.`,
  viewingAsked: (when: string) => `Asked to see it on ${when}.`,
  viewingHint: "It isn't booked until you confirm: reply to agree the time, or suggest another.",
  tradeHead: "What they'd trade in",
  // a finance enquiry (migration 163): the offer its listing showed, as it was then
  financeHead: "The finance offer it showed",
  financeAsked: "Asked about finance.",
  phone: "Their mobile",
  call: "Call them",
  replied: "Your automatic reply went to them.",
  tradeShort: (t: TradeIn | null | undefined) => tradeLines(t)[0] ?? "",
  // live chat (migration 137): a chat is answered in the chat, never by email
  openChat: "Open the chat",
  chatHint: "Answer them in the chat. Their email and mobile show here only once they share them there.",
  chatsWaiting: (n: number) => (n === 1 ? "1 chat waiting" : `${n} chats waiting`),
};

/** Who an email is from, as the inbox names them: their first name and member name, or "A member". */
export function leadFrom(l: Pick<InboxLead, "first_name" | "handle" | "deleted">): string {
  if (l.deleted) return INBOX_PAGE.deletedName;
  const first = (l.first_name || "").trim();
  const handle = (l.handle || "").trim();
  return first && handle ? `${first} (${handle})` : first || handle || INBOX_PAGE.someone;
}

/** What the buyer sent, as the email to the business has it: a viewing's time, a trade-in's details, that it's about
 *  finance, then their words. */
export function leadSaid(l: Partial<Pick<LeadView, "kind" | "viewing_at" | "viewing_state" | "trade_in" | "message">>): string {
  const head = l.kind === "viewing" && l.viewing_at ? [INBOX_PAGE.viewingAsked(enquiryWhen(l.viewing_at, l.viewing_state))]
    : l.kind === "trade_in" ? tradeLines(l.trade_in) : l.kind === "finance" ? [INBOX_PAGE.financeAsked] : [];
  return [head.join("\n"), (l.message || "").trim()].filter(Boolean).join("\n\n");
}

/** The menu's number: new emails and questions waiting for an answer. */
export const inboxWaiting = (c: InboxCounts | null | undefined) =>
  c ? Math.max(0, Math.floor(Number(c.new) || 0)) + Math.max(0, Math.floor(Number(c.questions) || 0)) : 0;

/** "Reply by email": the business's own email app, to the buyer, about the listing, their message quoted under it (its
 *  first 1,000 characters, so the link stays short enough for every email app). Null without an address to reply to. */
export function leadReplyHref(l: Pick<LeadView, "email" | "title" | "message" | "first_name" | "at"> & Partial<Pick<LeadView, "kind" | "viewing_at" | "viewing_state" | "trade_in">>): string | null {
  const to = (l.email || "").trim();
  if (!/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(to)) return null;
  const quote = leadSaid(l).slice(0, 1000).split("\n").map((s) => `> ${s}`).join("\r\n");
  const body = `\r\n\r\n${INBOX_PAGE.quoteHead(l.first_name, l.at)}\r\n${quote}`;
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}?subject=${encodeURIComponent(INBOX_PAGE.replySubject(l.title))}&body=${encodeURIComponent(body)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Enquiry forms (migration 79): a business's opening hours, its "Arrange a viewing" and trade-in forms, and its automatic
// reply (store_forms(), store_forms_save() through /api/dealer/forms). The new website's /dealer/enquiry-forms.
// ---------------------------------------------------------------------------------------------------------------------
/** store_forms(): the business's settings as they're saved. */
export interface StoreForms {
  store: { name: string; slug: string; state: string | null; live: boolean; phone: string | null; suburb: string | null; website: string | null };
  hours: Partial<Record<string, [string, string] | null>> | null; viewings: boolean; viewing_note: string | null; trade_ins: boolean;
  reply: { on: boolean; name: string | null; email: string | null; subject: string | null; open: string | null; closed: string | null };
  /** the account's email, where replies go unless another is given */
  email: string | null;
  /** the line its automatic reply (and its watchlist offers) end with, naming the business by the name and ABN on its
   *  account: "Sent by Tyrebiter for Stella Motors Pty Ltd, ABN 51 824 753 556." (store_sender_line(), migration 104) */
  sender: string | null;
}

/** Watchlist offers (migration 84), the reference site's watchlist offers: the dealer packages that include them
 *  (watch_offer_levels()), how long one runs and how often. */
export const OFFER_LEVELS: readonly string[] = ["premium", "ultimate"];
export const OFFER_LIMITS = { daysMin: 1, daysMax: 7, gapDays: 7, extraMin: 3, extraMax: 50, defaultDays: 3 } as const;

export interface DealerOffer {
  id: number; lot_id: number; title: string; kind: "discount" | "extra"; amount: number | null; price: number | null; was: number; extra: string | null;
  last_day: string; ends_at: string; state: string | null; sent_at: string; sent_to: number; by: string | null; status: "running" | "ended" | "sold" | "down";
  emails: number; calls: number;
}
export interface OfferListing {
  id: number; title: string; asking_price: number | null; price_type?: string | null; state: string | null; stock_ref: string | null; cover_path: string | null; cover_url?: string | null; watchers: number;
  running: { id: number; kind: "discount" | "extra"; amount: number | null; price: number | null; was: number; extra: string | null; last_day: string; ends_at: string; sent_to: number } | null;
  next_at: string | null;
}
/** GET /api/dealer/offers (dealer_offers()). `stopped`: our team has stopped the business's offers, when and why (migration 105). */
export interface DealerOffers {
  store: string; plan: string; live: boolean; role: string; can: boolean; stopped: { at: string; why: string } | null; listings: OfferListing[]; offers: DealerOffer[];
  /** its other promotions (migration 148, dealer_promotions()): whether its package includes them now, and how many of
   *  each went out over the last `days`, never to whom */
  promotions?: { on: boolean; plan: string; levels: string[]; days: number; first: number; discover: number;
    /** migration 149: Dealer Ads' limits, and those booked for it in the last year */
    dealer_ads?: { least: number; monthly: number }; dealer_ads_campaigns?: DealerAdsCampaign[] } | null;
}

/** An offer in a few words, as watch_offer_text() says it: "$2,000 off", or what's included in quote marks. */
export function offerWhat(o: { kind: string; price?: number | null; was?: number | null; amount?: number | null; extra?: string | null }): string {
  if (o.kind === "discount") {
    const off = o.amount ?? (o.was != null && o.price != null ? Number(o.was) - Number(o.price) : null);
    return off != null ? `${money(off)} off` : "A lower price";
  }
  return o.extra ? `"${o.extra}"` : "Something extra";
}

export const OFFERS_PAGE = {
  title: "Watchlist offers",
  lede: "Send the members watching one of your asking-price listings an offer by email: a lower price, or something extra, for a few days. They take it up by contacting you from the listing.",
  rules: [
    "It goes by email to everyone watching the listing when you send it, never to your own team.",
    "It runs for the rest of today and the days you choose, on the listing's own clock, and ends early if the listing comes down.",
    "One offer a listing every 7 days. Once it's sent, it can't be changed or taken back.",
    "Honour it while it runs and the listing is up. No phone numbers, emails or websites in it: buyers contact you from the listing.",
  ],
  noPackage: "Watchlist offers come with a Premium or Ultimate dealer package.",
  changePackage: "Change your package",
  notLive: "Your store isn't on show, so offers can't go yet.",
  // our team has stopped the business's offers (migration 105): why, and what happens to those already sent
  stopped: (why: string) =>
    `Our team has stopped your business sending watchlist offers: ${String(why ?? "").trim().replace(/[.!? ]+$/, "")}. Offers you've already sent run to their end, so honour them for any member who takes one up.`,
  contact: "Contact us",
  listings: "Your asking-price listings",
  /** (its price, or that it's on application: migration 164) */
  listing: (id: number, asking: string | null, ref: string | null) => `Listing ${id}${ref ? `, stock number ${ref}` : ""}, ${asking ? `asking ${asking}` : "price on application"}`,
  none: "No live asking-price listings yet. Offers go on an asking-price listing.",
  watching: (n: number) => (n === 1 ? "1 member watching" : `${n} members watching`),
  nobody: "Nobody's watching it yet.",
  running: (what: string, day: string) => `Offer running: ${what}, until the end of ${day}.`,
  nextFrom: (when: string) => `The next offer can go from ${when}.`,
  send: "Send an offer",
  kindLabel: "The offer",
  kinds: [["discount", "A lower price"], ["extra", "Something extra"]] as [string, string][],
  amount: "How much off",
  amountHint: (asking: string) => `In whole dollars, off its asking price of ${asking}.`,
  /** one with no price to take anything off (migration 164) */
  extraOnly: "Its price is on application, so an offer on it is something extra.",
  extra: "What's included",
  extraHint: "Up to 50 characters, like: Free rego transfer and a full tank.",
  days: "How long it runs",
  daysChoice: (n: number) => (n === 1 ? "Today and tomorrow" : `Today and ${n} more days`),
  check: "Check it",
  checking: "Checking…",
  preview: (n: number) => (n === 1 ? "The email the member watching it will get:" : `The email the ${n} members watching it will get:`),
  sendGo: (n: number) => (n === 1 ? "Send it to 1 member" : `Send it to ${n} members`),
  sending: "Sending…",
  sent: (n: number) => (n === 1 ? "Sent to the 1 member watching it." : `Sent to the ${n} members watching it.`),
  final: "Once it's sent, it can't be changed or taken back.",
  cancel: "Cancel",
  sentTitle: "Offers sent",
  sentLede: "The last 90 days. How many each went to, and the emails and calls while it ran. Who got one isn't shown.",
  sentNone: "No offers sent in the last 90 days.",
  sentColumns: ["Listing", "Offer", "Sent", "Went to", "While it ran", "Now"],
  sentOn: (when: string, who: string | null) => (who ? `${when} by ${who}` : when),
  members: (n: number) => (n === 1 ? "1 member" : `${n} members`),
  leads: (emails: number, calls: number) => `${emails === 1 ? "1 email" : `${emails} emails`}, ${calls === 1 ? "1 call" : `${calls} calls`}`,
  status: { running: "Running", ended: "Ended", sold: "Sold", down: "Listing came down" } as Record<string, string>,
  until: (day: string) => `Until the end of ${day}`,
  loading: "Getting your offers…",
  failed: "Your offers didn't load.",
  again: "Try again",
} as const;

export const FORMS_PAGE = {
  title: "Enquiry forms",
  lede: "How buyers get in touch from your listings: asking for a viewing at a time that suits them, offering a trade-in, and the automatic reply they get the moment they email you.",
  hoursTitle: "Opening hours",
  hoursLede: (city: string) => `Shown on your store's page. Buyers choose viewing times from them, and they decide which automatic reply goes. They're ${city} time, your store's clock.`,
  open: "Open",
  opens: "Opens",
  closes: "Closes",
  closed: "Closed",
  sameWeek: "Use Monday's hours Monday to Friday",
  viewingTitle: "Arrange a viewing",
  viewingOn: "Show the Arrange a viewing form on my listings",
  viewingLede: "Buyers choose a day and time in your opening hours over the next two weeks. Their request comes to you by email and in your inbox. It isn't booked until you reply to confirm.",
  viewingNote: "What buyers see on the form (optional)",
  viewingNoteHint: "Up to 300 characters, like: Test drives welcome 7 days. Ask us about finance.",
  needsHours: "Add your opening hours first: buyers choose a time from them.",
  tradeTitle: "Trade-ins",
  tradeOn: "Show the trade-in form on my listings",
  tradeLede: "Buyers tell you the year, make and model of what they'd trade in, and its kilometres and rego. You reply with what you'd give for it. Your store's page says you take trade-ins.",
  replyTitle: "Automatic reply",
  replyOn: "Send an automatic reply when a buyer emails me",
  replyLede: "Sent by email the moment a buyer emails you from a listing (at most once a day to each buyer), signed with your store's details. The law asks that an email sent for a business names it, so it ends with your business's name and ABN. When they reply, it comes to you. Buyers can turn these replies off.",
  replyName: "Signed by (optional)",
  replyNameHint: "Your name or your sales team's. Your store's name goes under it.",
  replyEmail: "Replies go to",
  replyEmailHint: (email: string | null) => (email ? `Leave it empty and they go to ${email}, your account's email.` : "Leave it empty and they go to your account's email."),
  subject: "Subject",
  openMsg: "While you're open",
  closedMsg: "While you're closed (optional)",
  closedHint: "Without one, the same message goes at any time.",
  words: "Words we fill in",
  preview: "How it looks",
  previewFor: (title: string) => `To a buyer called Alex, about your ${title}`,
  previewTitle: "2019 Toyota HiLux SR5",
  save: "Save",
  saving: "Saving…",
  saved: "Saved.",
  notLive: "Your store isn't on show yet, so buyers won't see these until it is.",
  loading: "Getting your settings…",
  failed: "Your settings didn't load.",
  again: "Try again",
};

/** A business's services, as GET /api/dealer/services gives them (store_services(), migration 107): its store, whether
 *  they show now (on show, with a package that includes them), its package and the ones that do, and the services. */
export interface ServicesData {
  store: { name: string; slug: string; live: boolean; colour: string; /** where it is: a workshop's licence (migration 160) */ state?: string | null };
  branded: boolean; plan: string; levels: string[];
  services: import("./dealerServices").DealerService[];
}

/** The dealer dashboard's Dealer services page (/dealer/services, migration 107): the reference site's Dealer Services, the services
 *  the business offers, on its store's page and every one of its listings. */
export const SERVICES_PAGE = {
  title: "Dealer services",
  lede: "Show buyers what else your business does: your workshop, parts, trade-ins, finance, warranties and insurance, on your store's page and every one of your listings.",
  pick: "What your business offers",
  pickHint: "Tick each one you offer. They show in this order on every listing.",
  link: "Its page on your website (optional)",
  linkHint: "Buyers tap View to open it. Without one, buyers on your asking-price listings tap to ask you about it, in their email to you.",
  licence: "Your motor vehicle repairer licence number",
  licenceOptional: "(if you have one)",
  licenceHint: "It shows with your workshop. In New South Wales, Western Australia and the ACT, a repairer's ads have to have it.",
  mechanics: "With your workshop on show, people looking for a mechanic near you find you on Find a mechanic.",
  rules: "Show only what your business really offers. Finance, insurance and some warranties need a licence, or to act for a licensed lender or insurer: show them only if you're allowed to arrange them. Each link goes to its page on your own website.",
  preview: "How buyers see them",
  previewNone: "Tick what your business offers and it shows here.",
  save: "Save dealer services",
  saving: "Saving…",
  saved: "Saved. Your store's page and listings show them now.",
  savedLater: "Saved. They show once your store is on show with an Enhanced, Premium or Ultimate dealer package.",
  notBranded: "Your store's page and listings show these with an Enhanced, Premium or Ultimate dealer package.",
  changePackage: "Change your package",
  notLive: "Your store isn't on show yet, so buyers won't see these until it is.",
  loading: "Getting your dealer services…",
  failed: "Your dealer services didn't load.",
  again: "Try again",
};

/**
 * Top picks (migration 108, the "Top picks" on a reference-site dealer's store page): up to TOP_PICKS_MAX of the
 * business's own live listings, in its own order, shown first on its store's page, every listing still under "Selling
 * now". Word for word with store_top_picks_save()'s refusals and top_picks_max() (tests/unit/toppicks.test.mjs).
 */
export const TOP_PICKS_MAX = 10;
export const TOP_PICK_ERRORS = {
  shape: "Your top picks didn't come through, so try again.",
  once: "Each listing is picked once.",
  many: `Choose up to ${TOP_PICKS_MAX} listings.`,
  live: "Choose from your live listings.",
};
/** What store_top_picks_save() would refuse, in its words and its order (null: nothing). */
export function topPicksProblem(picks: readonly number[], live: readonly number[]): string | null {
  if (picks.some((id) => !Number.isSafeInteger(id) || id < 1)) return TOP_PICK_ERRORS.shape;
  if (new Set(picks).size !== picks.length) return TOP_PICK_ERRORS.once;
  if (picks.length > TOP_PICKS_MAX) return TOP_PICK_ERRORS.many;
  if (picks.some((id) => !live.includes(id))) return TOP_PICK_ERRORS.live;
  return null;
}
/** One of the business's live listings to choose from, as GET /api/dealer/top-picks gives it. */
export interface TopPickListing {
  id: number; title: string; method: string | null; price: number | string | null; state: string | null; stock_ref: string | null;
  cover_url?: string | null; ends_at: string | null;
}
/** The business's top picks, as GET /api/dealer/top-picks gives them (store_top_picks()): the ones that show, in order. */
export interface TopPicksData {
  store: { name: string; slug: string; live: boolean; colour: string | null };
  max: number;
  picks: number[];
  listings: TopPickListing[];
}
/** How many of the business's listings the page lists at once before asking them to search. */
export const TOP_PICKS_SHOWN = 30;
export const TOP_PICKS_PAGE = {
  title: "Top picks",
  lede: `Choose up to ${TOP_PICKS_MAX} of your live listings to show first on your store's page, in the order you put them. Every listing still shows under Selling now.`,
  picks: (n: number, max: number) => `Your top picks (${n} of ${max})`,
  none: "None yet. Add them from your live listings below.",
  up: "Move up",
  down: "Move down",
  remove: "Remove",
  upLabel: (title: string) => `Move up: ${title}`,
  downLabel: (title: string) => `Move down: ${title}`,
  removeLabel: (title: string) => `Remove ${title} from your top picks`,
  listings: "Your live listings",
  search: "Find a listing",
  searchHint: "By its title, stock number or listing number.",
  add: "Add",
  addLabel: (title: string) => `Add ${title} to your top picks`,
  picked: "Picked",
  full: (max: number) => `You've chosen ${max}. Remove one to add another.`,
  nothingLive: "Nothing live right now. Your top picks are chosen from your live listings.",
  noMatch: "None of your live listings match that.",
  more: (shown: number, n: number) => `Showing ${shown} of ${n}. Search to find the rest.`,
  listing: (id: number, ref: string | null, price: string | null) => [`Listing ${id}`, ref ? `stock number ${ref}` : null].filter(Boolean).join(", ") + (price ? ` · ${price}` : ""),
  ended: "A listing that ends comes off your top picks by itself.",
  // dealer software chooses them too, by their stock numbers (the partner API's top-picks: as dealer software does for the reference site)
  software: "Connected dealer software can choose them for you too, by their stock numbers.",
  save: "Save top picks",
  saving: "Saving…",
  saved: "Saved. Your store's page shows them first.",
  savedLater: "Saved. They show once your store is on show.",
  notLive: "Your store isn't on show yet, so buyers won't see these until it is.",
  storeLink: "See your store's page",
  loading: "Getting your listings…",
  failed: "Your top picks didn't load.",
  again: "Try again",
};
/** Finding one of the business's listings by its title, stock number or listing number (any case). */
export function topPickMatches(l: Pick<TopPickListing, "id" | "title" | "stock_ref">, text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return true;
  return l.title.toLowerCase().includes(t) || (l.stock_ref ?? "").toLowerCase().includes(t) || String(l.id) === t.replace(/^#/, "");
}

/**
 * Other locations (migration 109, "Explore our ranges at other locations" on a reference-site dealer's store page): a
 * business with more than one location, each a store of its own, links them as a group by agreement (one store asks
 * another by its page's address, and that store's owner or a manager accepts), and each store's page lists the group's
 * others on show. Word for word with store_locations_*()'s refusals and store_group_max() (tests/unit/locations.test.mjs).
 */
export const LOCATIONS_MAX = 20;
export const LOCATION_ERRORS = {
  address: "Enter the address of the other store's page.",
  none: "There's no store on show at that address.",
  own: "That's your own store.",
  notLive: "Your store needs to be on show to link it with your other locations.",
  theyGone: "That store isn't on show any more, so it can't be linked.",
  already: "That store is already one of your other locations.",
  both: "That store is linked with other locations already, and so is yours. One of you leaves your group first.",
  many: `A group has up to ${LOCATIONS_MAX} locations.`,
  asked: "You've already asked that store. It has 14 days to answer.",
  askedYou: "That store has already asked to link with yours. Answer it under Asking you.",
  today: "You've asked 20 stores today. Try again tomorrow.",
  closed: "That ask isn't open any more.",
  answer: "Accept or decline it.",
  notLinked: "Your store isn't linked with other locations.",
  // our team's (Admin -> Stores)
  staffNotLinked: "That store isn't linked with other locations.",
};
/** The other store's page name from its address as copied (https://…/stores/its-name, or the name alone), the way
 *  store_locations_ask() reads it; null when it isn't one, which the page says before asking. */
export function locationSlug(text: string): string | null {
  let v = text.trim().toLowerCase();
  if (/(^|\/)stores\//.test(v)) v = /(?:^|\/)stores\/([^/?#\s]*)/.exec(v)?.[1] ?? "";
  return /^[a-z0-9][a-z0-9-]{2,39}$/.test(v) ? v : null;
}
/** A store in the business's group, an ask it sent, and one waiting for it, as GET /api/dealer/locations gives them. */
export interface LocationStore { slug: string; name: string; suburb: string | null; state: string | null; live: boolean; joined_at: string; you: boolean }
export interface LocationAsked { id: number; slug: string; name: string; suburb: string | null; state: string | null; asked_at: string; expires_at: string; by: string | null }
export interface LocationWaiting {
  id: number; slug: string; name: string; suburb: string | null; state: string | null; live: boolean; asked_at: string; expires_at: string;
  /** the stores the asking store is linked with already */
  with: string[];
}
/** The business's other locations, as GET /api/dealer/locations gives them (store_locations()). */
export interface LocationsData {
  store: { name: string; slug: string; live: boolean };
  max: number;
  group: LocationStore[];
  asked: LocationAsked[];
  waiting: LocationWaiting[];
  /** our team took its store out of a group (in the last 90 days), and why */
  removed: { at: string; why: string | null } | null;
}
/** Where a store is, as the page says it ("Wacol QLD"). */
export const locationPlace = (s: { suburb?: string | null; state?: string | null }) => [s.suburb, s.state].filter(Boolean).join(" ");
/** A list of names as a sentence says it ("A", "A and B", "A, B and C"). */
export function nameList(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
export const LOCATIONS_PAGE = {
  title: "Other locations",
  lede: "If your business has more than one location, each with a store of its own on Tyrebiter, link them. Each store's page then lists the others, with a link to each.",
  notLive: "Your store isn't on show yet. Once it is, you can link it with your other locations.",
  removed: (day: string, why: string | null) => `Tyrebiter took your store out of its group on ${day}${why ? `: ${why.replace(/[.!?\s]+$/, "")}` : ""}.`,
  contact: "Contact us",
  group: "Your locations",
  none: "Your store isn't linked with any other locations yet.",
  thisStore: "This store",
  notShown: "Not on show, so it isn't listed",
  leave: "Unlink this store",
  leaveAsk: (name: string) => `Unlink ${name} from your other locations? Its page stops listing them, and theirs stop listing it.`,
  leaveYes: "Unlink it",
  leaveNo: "Keep it linked",
  left: "Unlinked. Your store's page doesn't list your other locations any more.",
  waiting: "Asking you",
  asks: (name: string, place: string) => `${name}${place ? ` (${place})` : ""} would like to link its store with yours.`,
  joinsThem: (names: readonly string[]) => `It's linked with ${nameList(names)} already: accept, and your store joins them.`,
  joinsYou: "Accept, and it joins your other locations.",
  bothGrouped: "It's linked with other locations already, and so is your store, so it can't be accepted. One of you unlinks first.",
  openUntil: (day: string) => `Open until ${day}.`,
  accept: "Accept",
  acceptLabel: (name: string) => `Accept ${name}'s ask to link your stores`,
  decline: "Decline",
  declineLabel: (name: string) => `Decline ${name}'s ask to link your stores`,
  accepted: (name: string) => `Linked. Your store's page lists ${name} with your other locations.`,
  declined: (name: string) => `Declined. We've told ${name}.`,
  add: "Link another location",
  address: "Its store page's address",
  addressHint: (site: string) => `Copy it from its page, like ${site}/stores/its-name. Its owner or a manager accepts it on their dealer dashboard within 14 days.`,
  ask: "Ask to link",
  asking: "Asking…",
  askedNote: (name: string) => `Asked. We've told ${name}, and it has 14 days to accept.`,
  sent: "Waiting for an answer",
  sentLine: (by: string | null, day: string) => `Asked${by ? ` by ${by}` : ""}, open until ${day}.`,
  cancel: "Cancel",
  cancelLabel: (name: string) => `Cancel the ask to ${name}`,
  cancelled: "Cancelled.",
  rules: `Link only your own business's locations, or those of businesses in your group. A store is in one group at a time, of up to ${LOCATIONS_MAX} locations, and can unlink whenever you like.`,
  storeLink: "See your store's page",
  loading: "Getting your locations…",
  failed: "Your locations didn't load.",
  again: "Try again",
};

/** A business's standard subtitle and text, as GET /api/dealer/listing-text gives them (store_listing_text(), migration 86). */
export interface ListingText {
  store: { name: string; slug: string; live: boolean };
  subtitle: string | null; text: string | null;
  /** its live listings, and how many of them have a subtitle of their own (which they keep) */
  listings: number; own_subtitles: number;
}
/** Their limits (store_listing_text_save(): a listing's own subtitle's, SUBTITLE_MAX, 50 since migration 112; the text's). */
export const LISTING_TEXT_MAX = { subtitle: SUBTITLE_MAX, text: 1000 };

/** The dealer dashboard's Listing text page (/dealer/listing-text, migration 86): the dealer tool's standard vehicle text and
 *  default subtitle, the business's own words for every listing at once. */
export const LISTING_TEXT_PAGE = {
  title: "Listing text",
  lede: "Words for all your listings at once: a standard subtitle for listings that don't have their own, and standard text at the end of every listing's description.",
  subtitle: "Standard subtitle",
  subtitleHint: "Shown under the title of each listing that doesn't have its own subtitle, and on its search card when its package includes a subtitle (every dealer package from Standard up). A listing's own subtitle always comes first.",
  text: "Standard text",
  textHint: "Added to the end of the description on every one of your listings. Most businesses say who they are and what every buyer gets: finance, delivery, trade-ins.",
  rules: "No phone numbers, emails or websites (buyers contact you through Tyrebiter), and nothing saying buyers have no refunds, returns, warranty or guarantees, or that it's sold as is: their rights under the Australian Consumer Law apply whatever a listing says (\"no refunds for change of mind\" is fine). The subtitle is up to 50 characters, its words up to 20 each, with no angle brackets. Keep it true for every listing it shows on.",
  count: (n: number, max: number) => `${n.toLocaleString("en-AU")} of ${max.toLocaleString("en-AU")}`,
  own: (n: number, all: number) => (n > 0 ? `${n} of your ${all} live listings ${n === 1 ? "has its own subtitle, which it keeps" : "have their own subtitles, which they keep"}.` : ""),
  preview: "How your listings show it",
  previewDesc: "Each listing's own description comes first.",
  previewTitle: "Your listing's title",
  save: "Save listing text",
  saving: "Saving…",
  saved: "Saved. Your listings show it now.",
  notLive: "Your listings show it once your store is on show.",
  loading: "Getting your listing text…",
  failed: "Your listing text didn't load.",
  again: "Try again",
};
