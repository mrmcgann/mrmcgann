// The queue (migration 97): everything members are waiting on our team for, most urgent first (Admin → Queue). The
// database works out what's waiting and when it's due (queue_items(), admin_queue()); these are the page's words, and
// how each item is put. Brisbane's clock, as every staff time is; fixed day and month names, so they never depend on a
// browser's own.

import { AD_REPORT_REASONS } from "./adOptions.ts";
import { LOCK_QUEUE, lockLine, lockTitle } from "./alarmWords.ts";
import { cashoutStaffLine } from "./cashout.ts";
import { CHAT_REPORT_REASONS } from "./chatWords.ts";
import { reasonLabel } from "./disputes.ts";
import { money } from "./format.ts";
import { FAILED_SALE_REASONS } from "./marketplace.ts";
import { CASHOUT_WORDS, PATTERN_KINDS, patternLabel, patternLine, riskSummary, type PatternKind } from "./patternWords.ts";
import { RISK_PAGE, riskReasonsLine, type RiskBrief } from "./riskWords.ts";
import type { PinnedNote } from "./noteWords.ts";
import { sampleTitle } from "./checkWords.ts";
import { SCREEN_PAGE, screenReasonsLine } from "./screenWords.ts";

export type QueueKind = "locked" | "report" | "check" | "background" | "pattern" | "risk" | "chat" | "dispute" | "feedback" | "sale" | "message" | "store" | "licence" | "make" | "lender" | "sample" | "campaign" | "adcomplaint" | "invoicing" | "cashout" | "apiapp" | "courier";

/** How long each kind may wait (queue_days(), latest in migration 184, held by unit queue): business days, but a feedback
 *  report's are calendar days; a sale that fell through comes to us only once our team's needed (migration 142). */
export const QUEUE_DAYS: Record<QueueKind, number> = { locked: 1, report: 1, check: 1, background: 1, pattern: 1, risk: 1, chat: 1, dispute: 5, feedback: 7, sale: 1, message: 1, courier: 1, store: 2, licence: 2, make: 2, lender: 2, sample: 5, campaign: 1, adcomplaint: 1, invoicing: 1, cashout: 1, apiapp: 2 };

/** Each kind: its name on an item and its tab, its colour, and why it's due when it is (what we told members). */
export const QUEUE_KINDS: { key: QueueKind; label: string; tab: string; colour: string; basis: string }[] = [
  { key: "locked", label: LOCK_QUEUE.label, tab: LOCK_QUEUE.tab, colour: "coral", basis: LOCK_QUEUE.basis },
  { key: "report", label: "Listing report", tab: "Listing reports", colour: "coral", basis: "Our own target: the next business day, or before the listing closes if that's sooner." },
  { key: "check", label: "Automatic check", tab: "Automatic checks", colour: "tangerine", basis: "What Claude flagged, or couldn't check: as a listing report, the next business day, or before the listing closes if that's sooner." },
  { key: "background", label: "Background check", tab: "Background checks", colour: "coral", basis: "A listing recorded as stolen, or whose number plate or VIN is for something else: as a listing report, the next business day, or before the listing closes if that's sooner." },
  { key: "pattern", label: "Pattern to look at", tab: "Patterns", colour: "sky", basis: "Shill bidding or payment fraud the database spotted: as a listing report, the next business day, or before the auction it's about closes if that's sooner." },
  { key: "risk", label: "Member at high risk", tab: "High risk", colour: "coral", basis: "A member whose risk score is high, with no pattern of theirs here already: as a pattern, the next business day." },
  { key: "chat", label: "Chat reported", tab: "Chats reported", colour: "coral", basis: "A buyer or a business reported a live chat: we look the next business day, and every report about one chat is one item. Our team reads a chat only once it's reported." },
  { key: "dispute", label: "Dispute report", tab: "Dispute reports", colour: "berry", basis: "We tell members our team looks at both sides within 5 business days." },
  { key: "feedback", label: "Feedback report", tab: "Feedback reports", colour: "coral", basis: "The terms say we decide within 7 days." },
  { key: "sale", label: "Sale that fell through", tab: "Sales that fell through", colour: "berry", basis: "Only once our team's needed: the buyer says it's still going ahead (we tell them both the next business day), or a paid sale the seller says they both agreed to cancel isn't confirmed by the buyer within 3 days." },
  { key: "message", label: "Message", tab: "Messages", colour: "panel", basis: "Contact us says we reply within 1 business day." },
  { key: "courier", label: "Courier booking", tab: "Courier bookings", colour: "mint", basis: "The courier's had trouble with one, nobody came for it, or its member told us something's wrong: we look the next business day." },
  { key: "store", label: "Store to check", tab: "Stores to check", colour: "sun", basis: "We tell businesses we check a store within two business days." },
  { key: "licence", label: "Dealer licence to check", tab: "Dealer licences", colour: "sun", basis: "Checked on the state's register within two business days, as a new store's licence is." },
  { key: "make", label: "Make to check", tab: "Makes to check", colour: "sun", basis: "Checked on the maker's own dealer list within two business days, as a new store is, and each one shown again a year after its last check." },
  { key: "lender", label: "Lender to check", tab: "Lenders to check", colour: "sun", basis: "Checked on ASIC's register of credit licensees within two business days, before a business's finance offers with it show, and each one again a year after its last check." },
  { key: "sample", label: "One Claude passed, to check", tab: "Checking Claude", colour: "tangerine", basis: "Picked at random from what the automatic checks let through, to see how good they are: within 5 business days, as nobody's waiting to hear." },
  { key: "campaign", label: "Ad campaign to look at", tab: "Ad campaigns", colour: "mint", basis: "One with no banner showing two days before it starts, by its start; one bought by the thousand views that's fallen behind, the next business day and before it ends; and one that finished short of its views, the next business day, as its report says we'll be in touch." },
  { key: "adcomplaint", label: "Ad reported", tab: "Ads reported", colour: "mint", basis: "Someone reported an ad in the apps or on the website (Apple asks that an app with ads lets people report one): we look the next business day, and every report about one ad is one item." },
  { key: "invoicing", label: "Monthly invoicing to decide", tab: "Monthly invoicing", colour: "lilac", basis: "We tell businesses we check it within a business day." },
  { key: "cashout", label: "Cash-out to pay", tab: "Cash-outs", colour: "lilac", basis: "We tell members we usually pay it the next business day." },
  { key: "apiapp", label: "API application", tab: "API applications", colour: "sky", basis: "We tell businesses we check each application within two business days." },
];

export const QUEUE_PAGE = {
  title: "Queue",
  heading: "The queue.",
  lede: "Everything members are waiting on our team for, most urgent first, each by the time we told them. An item leaves the queue as soon as it's dealt with on its own page.",
  summary: (ready: number, overdue: number, mine: number) =>
    `${ready === 1 ? "1 waiting on the team" : `${ready} waiting on the team`}${overdue ? ` · ${overdue} overdue` : ""}${mine ? ` · ${mine} taken by you` : ""}`,
  all: "Everything",
  overdue: "Overdue",
  mine: "Taken by you",
  ready: "Ready now",
  waiting: "Waiting on a member",
  waitingLead: "Nothing to do yet: these come back to the team when the member's time is up.",
  none: "Nothing's waiting on the team.",
  noneHere: "Nothing here.",
  more: (shown: number, total: number) => `Showing the ${shown} most urgent of ${total}.`,
  waits: "How long members wait ›",
  open: "Open",
  take: "I'm on it",
  release: "Let it go",
  takeOver: "Take it over",
  takeOverAsk: (name: string) => `${name} is on it. Take it over?`,
  you: (when: string) => `You're on it (since ${when})`,
  on: (name: string, when: string) => `${name} is on it (since ${when})`,
  came: (when: string) => `Came in ${when}`,
  from: (who: string) => `From ${who}`,
  reportedBy: (who: string) => `Reported by ${who}`,
  listedBy: (who: string) => `Listed by ${who}`,
  about: (who: string) => `About ${who}`,
  riskiest: RISK_PAGE.riskiestFirst,
  riskiestLead: RISK_PAGE.riskiestFirstLead,
  riskAgain: "Back: it's gone up since someone said it looked fine",
  // a make a business asked us to show (migration 111), or one shown a year since it was last checked
  makeAsked: "Asking to show it: check the maker's own dealer list",
  makeAgain: "Back: a year since it was last checked on the maker's dealer list",
  makeLink: (link: string) => `Where they say the maker lists them: ${link}`,
  // a business's lender (migration 163), before its finance offers show
  lenderAsked: "Asking to show its finance offers: check the lender on ASIC's register",
  lenderAgain: "Back: a year since it was last checked on ASIC's register",
  lenderLicence: (n: string) => `Australian credit licence ${n}`,
  lenderBusiness: "Lends to businesses only",
  waitingLine: (when: string) => `Waiting for the buyer's side until ${when}`,
  // a vehicle's background check (migration 157): what the records say, and whether it's still for sale
  stolen: "Recorded as stolen. Nobody can bid on it or buy it until that's cleared up",
  stolenSold: "Recorded as stolen, and it's sold: talk to its buyer and its seller now",
  isPlate: (plate: string, is: string) => `Its number plate (${plate}) is for ${is}`,
  isVin: (vin: string, is: string) => `Its VIN (${vin}) is for ${is}`,
  isSold: "It's sold",
  // one the automatic checks let through (migration 170), picked at random
  sample: "Read what it read, look at the photos it saw, and say whether it was right",
  // an ad campaign (migration 119): why it's here
  campaignBanners: (starts: string, started: boolean) => (started ? `No banner showing since it started on ${starts}` : `No banner showing yet, and it starts on ${starts}`),
  campaignBehind: (shown: string, expected: string, ends: string) => `Behind: ${shown} of the ${expected} views it should have had by now. Talk to them before it ends on ${ends}`,
  campaignShort: (shown: string, views: string) => `Finished short: ${shown} of the ${views} views booked. Its report told them we'd be in touch`,
  // an ad someone reported (migration 121): how many, why, and whether it's still running
  adReports: (n: number) => (n === 1 ? "1 report" : `${n} reports`),
  adOff: "Already switched off",
  // a chat reported (migration 137): by whom, and whether it's ended already
  chatBy: (buyer: boolean, team: boolean) => (buyer && team ? "Reported by both sides" : team ? "Reported by the business" : "Reported by the buyer"),
  chatEnded: "The chat has ended",
  why: "Why each is due when it is",
  refresh: "Refresh",
  /** on a staff page opened from the queue: just that one */
  onlyOne: "Showing the one from the queue.",
  showAll: "Show everything",
  gone: "That's been dealt with, or isn't on this page any more.",
};

/** An item as admin_queue() sends it. */
export interface QueueItem {
  kind: QueueKind;
  id: string;
  came: string;
  ready: string | null;
  due: string;
  who: { id?: string | null; name: string | null; member: string | null } | null;
  /** the member's risk, while it's elevated or high (migration 100) */
  risk?: RiskBrief | null;
  /** the notes pinned to the top of the member's page (migration 129), for whoever deals with it */
  pinned?: PinnedNote[];
  facts: Record<string, unknown>;
  claim: { name: string; me: boolean; at: string } | null;
}

export interface QueuePageData {
  now: string;
  total: number;
  ready: number;
  overdue: number;
  mine: number;
  /** how many are about a member whose risk is elevated or high */
  risky?: number;
  counts: Record<QueueKind, { open: number; overdue: number }>;
  items: QueueItem[];
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BRISBANE = 10 * 3600_000; // Brisbane keeps no daylight saving

const local = (ms: number) => new Date(ms + BRISBANE);
const clock = (d: Date) => `${d.getUTCHours() % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${d.getUTCHours() < 12 ? "am" : "pm"}`;
const dayKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** A day ("2027-01-04") as staff read it: "Mon 4 Jan". */
const shortDay = (d: string) => { const x = new Date(Date.parse(`${d.slice(0, 10)}T00:00:00Z`)); return Number.isNaN(x.getTime()) ? d : `${DAYS[x.getUTCDay()]} ${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`; };

/** "Mon 11 Jan, 3:00 pm" on Brisbane's clock. */
export function queueWhen(iso: string): string {
  const d = local(Date.parse(iso));
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${clock(d)}`;
}

/** When it's due, against now: overdue (by how long), soon (within 2 hours), or later. */
export function queueDue(due: string, now: string | Date): { text: string; state: "late" | "soon" | "later" } {
  const at = Date.parse(due);
  const nowMs = typeof now === "string" ? Date.parse(now) : now.getTime();
  if (at <= nowMs) {
    const minutes = Math.max(1, Math.floor((nowMs - at) / 60_000));
    const late = minutes < 60 ? plural(minutes, "minute") : minutes < 1440 ? plural(Math.floor(minutes / 60), "hour") : plural(Math.floor(minutes / 1440), "day");
    return { text: `Overdue by ${late}`, state: "late" };
  }
  const d = local(at);
  const today = local(nowMs);
  const tomorrow = local(nowMs + 86_400_000);
  const day = dayKey(d) === dayKey(today) ? "today" : dayKey(d) === dayKey(tomorrow) ? "tomorrow" : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return { text: `Due ${day} by ${clock(d)}`, state: at - nowMs <= 2 * 3600_000 ? "soon" : "later" };
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const cut = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export const queueKind = (key: string) => QUEUE_KINDS.find((k) => k.key === key) ?? null;

/** What it's about, in a line. */
export function queueTitle(item: QueueItem): string {
  const f = item.facts;
  switch (item.kind) {
    case "locked": return lockTitle(f.why);
    case "report": return text(f.title) ?? (f.lot != null ? `Listing #${f.lot}` : "A listing");
    case "check": return f.what === "question" ? SCREEN_PAGE.questionOn(text(f.title) ?? `listing #${f.lot}`) : text(f.title) ?? `Listing #${f.lot}`;
    case "background": return text(f.title) ?? `Listing #${f.lot}`;
    case "sample": return sampleTitle(f.what === "question" ? "question" : "listing", text(f.title));
    case "pattern": return patternLabel(f.pattern);
    case "risk": return RISK_PAGE.queueTitle(Number(f.score ?? 0));
    case "chat": return `${text(f.store) ?? "A business"}: ${text(f.title) ?? "a listing"}`;
    case "dispute": case "sale": return text(f.title) ?? (text(f.ref) ?? "A sale");
    case "feedback": {
      const rating = text(f.rating);
      return `${rating ? rating[0].toUpperCase() + rating.slice(1) : "Some"} feedback${text(f.from) ? ` from ${text(f.from)}` : ""}`;
    }
    case "message": return `${text(f.name) ?? "Someone"}${text(f.topic) ? ` · ${text(f.topic)}` : ""}`;
    case "store": case "licence": return text(f.name) ?? "A store";
    case "lender": return `${text(f.lender) ?? "A lender"}: ${text(f.name) ?? "a store"}`;
    case "make": return `${text(f.make) ?? "A make"}${text(f.kind) ? ` (${text(f.kind)})` : ""}: ${text(f.name) ?? "a store"}`;
    case "campaign": return `${text(f.advertiser) ?? "An advertiser"}: ${text(f.name) ?? "a campaign"}${text(f.ref) ? ` (${text(f.ref)})` : ""}`;
    case "adcomplaint": return `${text(f.name) ?? text(f.alt) ?? "An ad"}${text(f.advertiser) ? ` (${text(f.advertiser)})` : f.kind === "ours" ? " (ours)" : ""}`;
    case "invoicing": return text(f.company) ?? "A business";
    case "cashout": return `${money(Number(f.payout ?? 0), true)} to pay out`;
    case "apiapp": return text(f.name) ?? "An application";
    case "courier": return `${text(f.ref) ?? "A courier"}: ${text(f.route) ?? ""}`;
  }
}

/** What they said, or what's to decide. */
export function queueDetail(item: QueueItem): string | null {
  const f = item.facts;
  switch (item.kind) {
    case "locked": return [f.opened === true ? LOCK_QUEUE.opened : LOCK_QUEUE.notOpened, lockLine(f)].filter(Boolean).join(" · ");
    case "report": return text(f.details) ? `${text(f.type) ?? "Report"}: ${cut(text(f.details)!)}` : text(f.type);
    case "check": return queueCheckLine(f);
    case "sample": return [QUEUE_PAGE.sample, f.what === "question" && text(f.question) ? `"${cut(text(f.question)!, 120)}"` : null].filter(Boolean).join(" · ");
    case "background": {
      if (f.stolen === true) return f.sold === true ? QUEUE_PAGE.stolenSold : QUEUE_PAGE.stolen;
      const is = text(f.is) ?? "something else", plate = text(f.plate);
      return [plate ? QUEUE_PAGE.isPlate(plate, is) : QUEUE_PAGE.isVin(text(f.vin) ?? "", is), f.sold === true ? QUEUE_PAGE.isSold : null].filter(Boolean).join(" · ");
    }
    case "pattern": return queuePatternLine(f);
    case "risk": return [f.again === true ? QUEUE_PAGE.riskAgain : null, riskReasonsLine(f.reasons) || null].filter(Boolean).join(" · ") || null;
    case "chat": {
      // what's wrong, in the order members choose it, who reported it, and the latest note
      const said = Array.isArray(f.reasons) ? (f.reasons as unknown[]) : [];
      const by = Array.isArray(f.by) ? (f.by as unknown[]) : [];
      const reasons = CHAT_REPORT_REASONS.filter(([k]) => said.includes(k)).map(([, label]) => label).join(", ");
      return [reasons || null, QUEUE_PAGE.chatBy(by.includes("buyer"), by.includes("team")), text(f.note) ? `"${cut(text(f.note)!, 120)}"` : null,
        f.status === "closed" ? QUEUE_PAGE.chatEnded : null].filter(Boolean).join(" · ") || null;
    }
    case "dispute":
      return `${text(f.ref) ? `${text(f.ref)} · ` : ""}${reasonLabel(text(f.reason))} · ${f.answered ? "The seller has answered" : "The seller hasn't answered yet"}`;
    case "feedback": return `"${cut(text(f.comment) ?? "")}"${text(f.note) ? ` · Their report: ${cut(text(f.note)!)}` : ""}`;
    case "sale": {
      const reason = FAILED_SALE_REASONS.find(([k]) => k === f.reason)?.[1] ?? text(f.reason) ?? "";
      const said = `${text(f.ref) ? `${text(f.ref)} · ` : ""}${reason}${text(f.note) ? `: ${cut(text(f.note)!)}` : ""}`;
      // what the buyer answered (migration 142): still going ahead, in their words; or a paid one they haven't confirmed
      if (f.answer === "going_ahead") return `${said} · The buyer says it's going ahead${text(f.answer_note) ? `: ${cut(text(f.answer_note)!)}` : ""}`;
      return f.paid ? `${said} · Paid, and the buyer hasn't confirmed` : said;
    }
    case "message": return text(f.message) ? cut(text(f.message)!) : null;
    case "store": return f.licence ? "Asking to go live, with a dealer's licence to check" : "Asking to go live";
    case "licence": return `${text(f.state) ?? ""} dealer's licence ${text(f.licence) ?? ""}`.trim();
    case "lender": return [f.again === true ? QUEUE_PAGE.lenderAgain : QUEUE_PAGE.lenderAsked, text(f.licence) ? QUEUE_PAGE.lenderLicence(text(f.licence)!) : QUEUE_PAGE.lenderBusiness].join(" · ");
    case "make": return [f.again === true ? QUEUE_PAGE.makeAgain : QUEUE_PAGE.makeAsked, text(f.link) ? QUEUE_PAGE.makeLink(text(f.link)!) : null].filter(Boolean).join(" · ");
    case "campaign": {
      const n = (x: unknown) => Number(x ?? 0).toLocaleString("en-AU");
      const starts = text(f.starts_on) ?? "", ends = text(f.ends_on) ?? "";
      if (f.why === "banners") return QUEUE_PAGE.campaignBanners(shortDay(starts), f.started === true);
      if (f.why === "behind") return QUEUE_PAGE.campaignBehind(n(f.shown), n(f.expected), shortDay(ends));
      return QUEUE_PAGE.campaignShort(n(f.shown), n(f.views));
    }
    case "adcomplaint": {
      // each reason with how many said it, in the apps' order, then the latest note
      const said = f.reasons && typeof f.reasons === "object" ? (f.reasons as Record<string, unknown>) : {};
      const reasons = AD_REPORT_REASONS.filter(([k]) => Number(said[k] ?? 0) > 0).map(([k, label]) => `${label}${Number(said[k]) > 1 ? ` (${Number(said[k])})` : ""}`);
      return [QUEUE_PAGE.adReports(Number(f.reports ?? 0)), reasons.join(", ") || null, text(f.note) ? `"${cut(text(f.note)!, 120)}"` : null,
        f.active === false ? QUEUE_PAGE.adOff : null].filter(Boolean).join(" · ");
    }
    case "invoicing":
      return [text(f.abn) ? `ABN ${text(f.abn)}` : null, f.pay_by === "direct_debit" ? "Pays by direct debit" : f.pay_by === "card" ? "Pays by card" : null].filter(Boolean).join(" · ") || null;
    case "cashout":
      // (one that has to wait says until when, and why: migration 181)
      return [`${money(Number(f.amount ?? 0), true)} off their balance, less the fee`, cashoutStaffLine({ wait_until: text(f.wait_until), wait_why: text(f.wait_why) }) || null, f.held === true ? CASHOUT_WORDS.heldLine(text(f.held_reason)) : null,
        riskSummary(f.risks)].filter(Boolean).join(" · ");
    case "apiapp":
      return [f.access === "write" ? "Reads and writes" : "Reads only", f.changed === true ? "A change to an approved application" : "New",
        text(f.website)].filter(Boolean).join(" · ");
    case "courier": return [text(f.carrier), text(f.note) ? cut(text(f.note)!) : null].filter(Boolean).join(" · ") || null;
  }
}

/** What the database found, and who the other member is (the seller they bid for, the account we closed). */
function queuePatternLine(f: Record<string, unknown>): string {
  const kind = text(f.pattern) as PatternKind | null;
  const other = f.other && typeof f.other === "object" ? (f.other as Record<string, unknown>) : null;
  const role = kind && Object.hasOwn(PATTERN_KINDS, kind) ? PATTERN_KINDS[kind].other : null;
  const otherName = other ? text(other.name) ?? text(other.member) : null;
  return [role && otherName ? `${role}: ${otherName}` : null, patternLine(kind ?? "", f.facts)].filter(Boolean).join(" · ");
}

/** What the automatic checks found (or why it couldn't check), with the question it's about. */
function queueCheckLine(f: Record<string, unknown>): string {
  const reasons = Array.isArray(f.reasons) ? (f.reasons as string[]) : [];
  const found = f.failed ? SCREEN_PAGE.failed(text(f.note) ?? "") : `${screenReasonsLine(reasons) || SCREEN_PAGE.flagged}${text(f.note) ? `: ${cut(text(f.note)!)}` : ""}`;
  const photos = Number(f.photos ?? 0);
  return [found, photos ? SCREEN_PAGE.photosPointed(photos) : null, f.what === "question" && text(f.question) ? `"${cut(text(f.question)!, 120)}"` : null].filter(Boolean).join(" · ");
}

/** Who's waiting: a member's name (or member name), or the name a message came with. */
export function queueWho(item: QueueItem): string | null {
  return text(item.who?.name) ?? text(item.who?.member) ?? (item.kind === "message" ? text(item.facts.name) : null);
}

/** "From …"; for feedback, "Reported by …" (the member it's about); for an automatic or a background check, or one Claude passed, "Listed by …" (the seller); for
 *  a pattern, a member at high risk or a chat reported, "About …" (whose it is; a chat's other side). */
export function queueFromLine(item: QueueItem): string | null {
  const who = queueWho(item);
  return who
    ? (item.kind === "feedback" ? QUEUE_PAGE.reportedBy(who) : item.kind === "check" || item.kind === "background" || item.kind === "sample" ? QUEUE_PAGE.listedBy(who)
      : item.kind === "pattern" || item.kind === "risk" || item.kind === "chat" ? QUEUE_PAGE.about(who) : QUEUE_PAGE.from(who))
    : null;
}

/** Where it's dealt with: its own staff page, showing just that one. */
export function queueLink(item: QueueItem): { path: string; query: Record<string, string> } {
  switch (item.kind) {
    case "locked": return { path: `/admin/users/${text(item.who?.id) ?? ""}`, query: { lock: item.id } };
    case "report": return { path: "/admin/reports", query: { id: item.id } };
    case "check": return item.facts.what === "question" && text(item.facts.qid)
      ? { path: "/admin/questions", query: { id: text(item.facts.qid)! } }
      : { path: `/admin/listings/${Number(item.facts.lot)}`, query: {} };
    case "background": return { path: `/admin/listings/${Number(item.facts.lot)}`, query: {} };
    case "sample": return { path: "/admin/checks", query: { s: item.id } };
    case "pattern": return { path: `/admin/users/${text(item.facts.member) ?? ""}`, query: { pattern: item.id } };
    case "risk": return { path: `/admin/users/${item.id}`, query: {} };
    case "chat": return { path: `/admin/chats/${item.id}`, query: {} };
    case "dispute": return { path: "/admin/disputes", query: { d: item.id } };
    case "feedback": return { path: "/admin/feedback", query: { id: item.id } };
    case "sale": return { path: "/admin/sales-problems", query: { id: item.id } };
    case "message": return { path: "/admin/messages", query: { id: item.id } };
    case "store": case "licence": return { path: "/admin/stores", query: { id: item.id } };
    case "make": case "lender": return { path: "/admin/stores", query: { id: String(Number(item.facts.store)) } };
    case "campaign": return { path: "/admin/ads", query: { c: item.id } };
    case "adcomplaint": return { path: "/admin/ads", query: { r: item.id } };
    case "invoicing": return { path: "/admin/invoicing", query: { a: item.id } };
    case "cashout": return { path: "/admin/balances", query: { id: item.id } };
    case "apiapp": return { path: "/admin/api-apps", query: { a: item.id } };
    case "courier": return { path: "/admin/couriers", query: { id: item.id } };
  }
}

/** Who's on it, if anyone. */
export function queueClaimLine(claim: QueueItem["claim"]): string | null {
  if (!claim) return null;
  return claim.me ? QUEUE_PAGE.you(queueWhen(claim.at)) : QUEUE_PAGE.on(claim.name, queueWhen(claim.at));
}

/** Whether it's waiting on a member (a sale that fell through, in the buyer's 2 business days). */
export const queueWaiting = (item: QueueItem, now: string) => item.ready !== null && Date.parse(item.ready) > Date.parse(now);
