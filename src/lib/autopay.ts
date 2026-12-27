// AutoPay, the reference site's way (migration 133; register section 81): fees charged after the event, not topped up first. With
// it on, a fee can take the member's balance into debt (by up to $500 between charges), and each Thursday what's owed is
// charged to the saved card they chose, as a top-up with the usual top-up fee; we email the day before with the amount,
// and never charge more than that. It's turned on (the balance at $0.00 or more, and the card checked with the member's
// bank), changed and turned off on the website (/account/autopay), as the reference site's is; the balance shows it everywhere,
// the apps included. A charge that fails turns it off. The words are sentences with blanks ({card}, {day}, {total}...),
// filled here and by both apps the same way (shared.json "autopay", held by app.json's cases), and the API's
// (Words/AutoPay.cs).

import { fillCard, type SavedCard } from "./savedCards.ts";
import { money } from "./format.ts";

/** autopay_limits() in the database: the charge day (ISO weekday: Thursday), the hour (Brisbane) its email and its
 *  charges start, the most fees can take the balance below zero between charges, the least owed that's charged, how many
 *  times a charge is tried when Stripe doesn't answer, and how many days late it can still be charged. */
export const AUTOPAY_LIMITS = { day: 4, hour: 9, limit: 500, least: 1, tries: 6, late: 2 } as const;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const utc = (day: string) => new Date(`${String(day).slice(0, 10)}T00:00:00Z`);

/** The next charge day after a day ("YYYY-MM-DD", Brisbane's): next Thursday, never the day itself
 *  (autopay_next_day()). */
export function nextChargeDay(today: string): string {
  const d = utc(today);
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + 1);
  const isoDow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + ((AUTOPAY_LIMITS.day - isoDow + 7) % 7));
  return d.toISOString().slice(0, 10);
}

/** "Thursday 31 December" (the emails' own words: fixed names, no year). */
export function chargeDay(day: string | null | undefined): string {
  const d = utc(String(day ?? ""));
  return Number.isNaN(d.getTime()) ? "" : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** An amount with its cents, as the emails write it: "$50.23", "$500.00". */
const cents = (n: number | string | null | undefined) => money(Number(n) || 0, true);

/** A week's charge as the API gives it (autopay_charge_doc()). */
export interface AutoPayCharge {
  id: number; due_on: string; owed: number; fee: number; total: number; charged?: number | null;
  status: "told" | "charging" | "paid" | "failed" | "cancelled"; why?: string | null; failure?: string | null; card: string;
  told_at?: string; done_at?: string | null;
}

/** A saved card as AutoPay shows it (saved_card_doc()'s parts). */
export type AutoPayCard = Pick<SavedCard, "id" | "name" | "brand" | "last4" | "exp_month" | "exp_year" | "state">;

/** A member's AutoPay (autopay_doc(), in my_balance() and my_autopay()): never Stripe's ids. */
export interface AutoPayState {
  on: boolean;
  card?: AutoPayCard | null;
  since?: string | null; agreed_at?: string | null; terms?: string | null; checking?: boolean;
  off?: { at: string; why: string | null; note?: string | null } | null;
  balance: number; owe: number; next_on?: string | null; charge?: AutoPayCharge | null;
  limits?: Partial<typeof AUTOPAY_LIMITS>;
}

/** The member's page (my_autopay()): the above, the cards they can choose, the charges so far, the terms' version. */
export interface MyAutoPay extends AutoPayState {
  authenticated: boolean; version: string;
  cards: AutoPayCard[];
  charges: AutoPayCharge[];
}

/** The AutoPay page (the website's /account/autopay, in My Tyrebiter). */
export const AUTOPAY_PAGE = {
  title: "AutoPay.",
  menu: "AutoPay",
  lede: "Pay your Tyrebiter fees automatically. With AutoPay on, a fee can take your balance below zero, and each Thursday we charge what you owe to a card you've saved. We email you the day before with the amount.",
  on: "AutoPay is on.",
  onLine: "Each Thursday we charge your {card} what you owe in Tyrebiter fees, plus the top-up fee.",
  since: "On since {day}.",
  off: "AutoPay is off.",
  /** why it last went off, when it wasn't the member's own choice */
  offWhy: {
    failed: "Your last AutoPay charge didn't go through, so we turned it off.",
    card: "It went off because the card it charged isn't saved any more.",
    expired: "It went off because its card expired.",
    staff: "Our team turned it off: {note}.",
  } as Record<string, string>,
  /** the bank's words, after a charge that didn't go through */
  bankSaid: "Your bank said: {note}",
  next: "Next charge: {day}, {total} ({owed} in fees and the {fee} top-up fee).",
  charging: "Being charged now: {total}.",
  owesNext: "You owe {owed}. We'll email you the day before we charge it on {day}.",
  nothingOwed: "Nothing's owed. On {day} we'll charge only if you owe something by then.",
  notAuthenticated: "Get authenticated first: top up your balance with at least {min}.",
  owe: "You owe {owed} in fees. Pay it first, then turn AutoPay on.",
  payOwed: "Pay what you owe",
  noCards: "Save a card first, then choose it here.",
  saveCard: "Save a card",
  saveAnother: "Save another card",
  choose: "The card to charge",
  terms: "How it works",
  points: [
    "Each Thursday, we charge the card you choose for what you owe in Tyrebiter fees, as a top-up with the usual top-up fee.",
    "We email you the day before with the amount. We never charge more than that: fees after it wait for the next week.",
    "While it's on, your fees can take your balance below zero by up to {limit} between charges.",
    "The card must be in your name. Your bank may ask you to confirm it when you turn AutoPay on.",
    "You can turn it off here at any time. A charge we've emailed you about isn't taken once it's off.",
    "If a charge doesn't go through, AutoPay turns off, and you pay what you owe before you list again.",
  ],
  agree: "I agree to AutoPay as section 3 of the Terms sets out, and authorise Tyrebiter to charge this card each Thursday for what I owe in fees.",
  readTerms: "Read the Terms",
  turnOn: "Turn on AutoPay",
  turningOn: "Checking your card…",
  bankCheck: "Your bank may ask you to confirm the card. You'll come straight back here.",
  change: "Use another card",
  changeGo: "Charge this card instead",
  keepCard: "Keep this card",
  turnOff: "Turn off AutoPay",
  turnOffAsk: "Turn off AutoPay? We won't charge your card for your fees.",
  turnOffCharge: "The {total} charge on {day} won't be taken.",
  turnOffOwe: "You owe {owed}: top up to clear it before you list again.",
  turnOffYes: "Turn it off",
  keepOn: "Keep it on",
  turnedOn: "AutoPay is on. We've emailed you what it does.",
  changed: "AutoPay now charges your {card}.",
  turnedOff: "AutoPay is off.",
  history: "Charges.",
  none: "No charges yet.",
  loading: "Loading AutoPay…",
} as const;

/** A charge's line on the page (and staff's): what happened to it. */
export function chargeLine(c: AutoPayCharge): string {
  const day = chargeDay(c.due_on);
  switch (c.status) {
    case "told": return `${day}: ${cents(c.total)} to charge`;
    case "charging": return `${day}: ${cents(c.charged ?? c.total)} being charged`;
    case "paid": return `${day}: charged ${cents(c.charged ?? c.total)}`;
    case "failed": return `${day}: ${cents(c.charged ?? c.total)} didn't go through${c.failure ? ` (${String(c.failure).replace(/\.$/, "")})` : ""}`;
    default: return `${day}: not charged${CANCELLED_WHY[c.why ?? ""] ? `: ${CANCELLED_WHY[c.why ?? ""]}` : ""}`;
  }
}

/** Why a week's charge wasn't taken (autopay_charges.why). */
export const CANCELLED_WHY: Readonly<Record<string, string>> = {
  paid: "you'd paid it yourself",
  off: "AutoPay was turned off",
  card: "its card wasn't there any more",
  suspended: "the account was suspended",
  closed: "the account was closed",
  late: "it waits for the next week",
};

/** The balance's line (the website's balance page and both apps): on or off, and the way to it. */
export const AUTOPAY_BALANCE = {
  on: "AutoPay is on: each Thursday we charge your {card} what you owe in fees.",
  off: "Have what you owe in Tyrebiter fees charged to a saved card each Thursday, with an email the day before.",
  manage: "AutoPay",
  setUp: "Set up AutoPay",
  /** the apps: it's managed on the website, as the reference site's is */
  onWebsite: "Manage it on the website",
  /** in debt, under the balance */
  owesCharge: "AutoPay charges {total} on {day}.",
  owesNext: "AutoPay charges what you owe on {day}.",
} as const;

/** The balance's line for a member's AutoPay. */
export function balanceLine(a: AutoPayState | null | undefined): string {
  if (!a?.on) return AUTOPAY_BALANCE.off;
  return fillCard(AUTOPAY_BALANCE.on, { card: a.card?.name ?? "card" });
}

/** Under the balance when it's below zero and AutoPay's on: when it's charged (null when AutoPay's off). */
export function owesLine(a: AutoPayState | null | undefined): string | null {
  if (!a?.on || !(Number(a.owe) > 0)) return null;
  const c = a.charge;
  if (c && (c.status === "told" || c.status === "charging")) return fillCard(AUTOPAY_BALANCE.owesCharge, { total: cents(c.charged ?? c.total), day: chargeDay(c.due_on) });
  return a.next_on ? fillCard(AUTOPAY_BALANCE.owesNext, { day: chargeDay(a.next_on) }) : null;
}

/** The status line on the page, filled. */
export function nextLine(a: AutoPayState): string {
  const c = a.charge;
  if (c?.status === "charging") return fillCard(AUTOPAY_PAGE.charging, { total: cents(c.charged ?? c.total) });
  if (c?.status === "told") return fillCard(AUTOPAY_PAGE.next, { day: chargeDay(c.due_on), total: cents(c.total), owed: cents(c.owed), fee: cents(c.fee) });
  const day = chargeDay(a.next_on);
  return Number(a.owe) > 0 ? fillCard(AUTOPAY_PAGE.owesNext, { owed: cents(a.owe), day }) : fillCard(AUTOPAY_PAGE.nothingOwed, { day });
}

/** Why it's off, in words (nothing when the member turned it off themselves). */
export function offLine(a: AutoPayState): string | null {
  const why = a.off?.why ?? "";
  const words = AUTOPAY_PAGE.offWhy[why];
  return words ? fillCard(words, { note: String(a.off?.note ?? "ask us why").replace(/\.$/, "") }) : null;
}

/** The points under How it works, filled. */
export const termsPoints = () => AUTOPAY_PAGE.points.map((p) => fillCard(p, { limit: money(AUTOPAY_LIMITS.limit) }));

/** The API's own words (Words/AutoPay.cs, through shared.json "autopay"). */
export const AUTOPAY_SAID = {
  off: "AutoPay isn't set up yet.",
  agree: "Tick to agree to AutoPay's terms first.",
  notStarted: "We couldn't start checking your card. Try again.",
  declined: "Your bank didn't approve this card for AutoPay{why}. Choose another card, or try again.",
  notChecked: "We couldn't finish turning AutoPay on. Try again.",
} as const;

/** A member's AutoPay on our team's page of them (admin_member_autopay()): as they see it, the charges so far, whether
 *  it was ever set up and who on our team turned it off. */
export interface StaffAutoPay extends AutoPayState { set_up: boolean; off_by?: string | null; charges: AutoPayCharge[] }

/** Our team's words for it (the staff member page). */
export const AUTOPAY_STAFF = {
  title: "AutoPay",
  lead: "What they owe in fees, charged to a saved card of theirs each Thursday. They're emailed the day before with the amount.",
  never: "Never set up.",
  on: "On since {day}: it charges their {card}.",
  off: "Off since {day}: {why}.",
  why: {
    member: "they turned it off",
    failed: "a charge didn't go through ({note})",
    card: "its card was removed",
    expired: "its card expired",
    staff: "{by} turned it off ({note})",
    suspended: "the account was suspended",
    closed: "the account was closed",
  } as Record<string, string>,
  turnOff: "Turn off AutoPay",
  turnOffWhy: "Why (they're told)",
} as const;

/** Our team's line for a member's AutoPay. */
export function staffAutoPayLine(a: StaffAutoPay | null | undefined, day: (iso: string) => string): string {
  if (!a?.set_up) return AUTOPAY_STAFF.never;
  if (a.on) return fillCard(AUTOPAY_STAFF.on, { day: a.since ? day(a.since) : "", card: a.card?.name ?? "card" });
  const why = fillCard(AUTOPAY_STAFF.why[a.off?.why ?? ""] ?? AUTOPAY_STAFF.why.member, {
    note: String(a.off?.note ?? "").replace(/\.$/, "") || "no reason given", by: a.off_by || "Our team",
  });
  return fillCard(AUTOPAY_STAFF.off, { day: a.off?.at ? day(a.off.at) : "", why });
}

/** The plan picker: paying from the balance while AutoPay can take it below zero. */
export const PAY_AUTOPAY = {
  covers: "With AutoPay on, this can take your balance below zero: we charge what you owe on Thursday.",
} as const;
