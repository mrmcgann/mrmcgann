// Dispute reports, the reference site's way (migration 96; register section 50). When a buyer and a seller can't sort out a
// problem with a purchase (it hasn't arrived 7 days after paying, it isn't as described, it's faulty, shipping or a
// pick-up can't be arranged, a cancelled sale hasn't been refunded), the buyer files a dispute report within 30 days,
// saying what happened and what they've done, with pictures; the seller is told and gives their side on it; if it isn't
// sorted out between them, our team looks at it within 5 business days, writes to either side, and closes it with what
// happened. We never hold the money (buyers pay sellers directly), so we can't refund it ourselves. Pure: the new website
// and both apps use these words and rules (app.json's cases hold the apps to them); the database's notices say the same
// (dispute_reason_words(), dispute_outcome_words()).

import { enquiryDay } from "./enquiries.ts";
import { moneyAuto } from "./format.ts";
import { cancelledLine, trackingLine } from "./shipping.ts";

/** The limits (dispute_limits() in the database says the same). */
export const DISPUTE_LIMITS = {
  /** what the buyer says when they file it, and what anyone adds after */
  reportMin: 20, max: 2000, replyMin: 2,
  /** messages on a report at most */
  messages: 60,
  /** pictures with each message, and on a report in all, each up to 2 MB */
  pictures: 5, picturesAll: 20, pictureBytes: 2097152,
  /** days after buying (or after the sale's cancelled) to file one; days after paying before "it hasn't arrived" */
  days: 30, arriveDays: 7,
  /** business days for the seller to answer, and for our team to look at it */
  answerDays: 2, reviewDays: 5,
  /** years a closed report is kept */
  keepYears: 2,
} as const;

export type DisputeReason = "not_arrived" | "not_as_described" | "faulty" | "cant_arrange" | "no_refund" | "other";

/** Each reason: what the buyer picks, a line under it, and what the seller is told the buyer says
 *  (dispute_reason_words() in the database). */
export const DISPUTE_REASONS: readonly [key: DisputeReason, label: string, hint: string, said: string][] = [
  ["not_arrived", "It hasn't arrived", "You paid 7 or more days ago and it hasn't turned up. Check the address with the seller first.", "it hasn't arrived"],
  ["not_as_described", "It isn't as described", "It isn't what the listing said it was.", "it isn't as described"],
  ["faulty", "It's faulty", "It doesn't work, or stopped working soon after you got it.", "it's faulty"],
  ["cant_arrange", "I can't arrange shipping or pick-up", "The seller isn't answering about sending it, or a time to pick it up.", "they can't arrange shipping or pick-up with you"],
  ["no_refund", "I haven't been refunded", "The sale was cancelled after you paid, and the money isn't back.", "they haven't been refunded for the sale that was cancelled"],
  ["other", "Something else", "Any other problem with this purchase.", "there's a problem with the sale"],
];

export type DisputeOutcome = "sorted" | "refunded" | "sent" | "no_action" | "unresolved";

/** How a report ended: our team's choice, and what both are told (dispute_outcome_words() in the database). */
export const DISPUTE_OUTCOMES: readonly [key: DisputeOutcome, label: string, words: string][] = [
  ["sorted", "Sorted out between them", "It's been sorted out between the buyer and the seller."],
  ["refunded", "The seller refunded the buyer", "The seller has refunded the buyer."],
  ["sent", "The seller showed it was sent", "The seller has shown it was sent."],
  ["no_action", "Not taking it further", "We've looked at both sides, and we won't be taking it further."],
  ["unresolved", "Couldn't be sorted out", "We couldn't sort it out between you. Your state's fair trading office or civil and administrative tribunal can help from here."],
];

export const reasonLabel = (key: string | null | undefined): string => DISPUTE_REASONS.find((r) => r[0] === key)?.[1] ?? DISPUTE_REASONS[5][1];
export const reasonSaid = (key: string | null | undefined): string => DISPUTE_REASONS.find((r) => r[0] === key)?.[3] ?? DISPUTE_REASONS[5][3];
export const outcomeWords = (key: string | null | undefined): string => DISPUTE_OUTCOMES.find((o) => o[0] === key)?.[2] ?? "";

/** The few words for a purchase's or a sale's report, on the website and in both apps. */
export const DISPUTE_WORDS = {
  file: "File a dispute report",
  fileLead: "Something wrong that you and the seller can't sort out? Our team can help.",
  see: "See the report",
  answer: "See it and give your side",
  heading: "Dispute report",
  // the form
  formTitle: "File a dispute report",
  formLead: "Try sorting it out with the seller first: most problems are. If you can't, tell us here and we'll tell the seller, who gives their side on the report. If it isn't sorted out between you, our team looks at it within 5 business days.",
  what: "What's wrong?",
  chooseReason: "Choose what's wrong.",
  tell: "What's happened, and what have you done to sort it out with the seller?",
  tellHint: "Say when you paid, how you've contacted the seller and what they said. At least 20 characters.",
  pictures: "Photos or screenshots",
  picturesHint: "Up to 5: the item, the parcel, your messages with the seller. Optional, but they help.",
  addPictures: "Add pictures",
  remove: "Remove",
  send: "Send the report",
  sending: "Sending…",
  until: (day: string) => `You can file one until ${day}.`,
  openAlready: "You've already filed a dispute report about this purchase.",
  noMoney: "You pay the seller directly, so we don't hold the money and can't refund it ourselves. We work with you both, and we can close the account of a seller who doesn't do what they agreed.",
  // the report
  back: "Back to the purchase",
  home: "Back to My Tyrebiter",
  picturesFailed: "Your report is filed, but not every picture could be added. Add them again below.",
  backSale: "Back to My listings",
  filedOn: (day: string) => `Filed on ${day}`,
  reviewBy: (day: string) => `If it isn't sorted out between you, our team looks at it by ${day}.`,
  you: "You",
  buyer: "The buyer",
  seller: "The seller",
  us: "Tyrebiter",
  toBuyer: "to the buyer only",
  toSeller: "to the seller only",
  add: "Add to the report",
  addLead: "Anything that shows what happened helps: a tracking number, photos, what was said.",
  addSend: "Add it",
  sorted: "It's sorted out: close the report",
  sortedConfirm: "Close the report? Do this once you and the seller have sorted it out.",
  sortedYes: "Yes, close it",
  sortedNo: "Keep it open",
  closed: "This report is closed.",
  picture: (n: number) => `Picture ${n}`,
  sale: "The sale",
  paid: "Paid",
  sent: "Sent",
  notSent: "Not marked as sent",
  cancelled: "Cancelled",
  refunded: "Refunded",
  total: "Total",
};

/** A reason as the buyer said it, in a sentence: "it hasn't arrived", "you can't arrange shipping or pick-up". */
const yours = (label: string) => (label.charAt(0).toLowerCase() + label.slice(1)).replace(/^i /, "you ");

/** Where a purchase's or a sale's latest report is up to (its days on the seller's clock): to the buyer or the seller. */
export function disputeLine(d: { status?: string | null; reason?: string | null; outcome?: string | null; day?: string | null; closed_day?: string | null } | null | undefined,
  seller: boolean): string | null {
  if (!d) return null;
  const on = enquiryDay(String(d.day ?? ""));
  if (d.status === "closed") {
    const off = enquiryDay(String(d.closed_day ?? ""));
    return `The dispute report was closed${off ? ` on ${off}` : ""}. ${outcomeWords(d.outcome)}`.trim();
  }
  return seller
    ? `Your buyer filed a dispute report${on ? ` on ${on}` : ""}: they say ${reasonSaid(d.reason)}. Give your side on the report within 2 business days.`
    : `You filed a dispute report${on ? ` on ${on}` : ""}: ${yours(reasonLabel(d.reason))}.`;
}

/** Why a reason can't be chosen yet, as a sentence (the database says it from the middle of one: dispute_problem()). */
export const reasonWhy = (problem: string | null | undefined): string => {
  const p = String(problem ?? "").trim();
  return p ? p.charAt(0).toUpperCase() + p.slice(1) + (/[.!?]$/.test(p) ? "" : ".") : "";
};

/** Who said something on a report, to the person reading it: "You", "The seller"; and which side our team wrote to, when it
 *  was only one: "Tyrebiter (to the buyer only)", or to whoever on our team wrote it, "You (to the buyer only)". */
export function disputeFrom(m: { role: string; to?: string | null; mine?: boolean }): string {
  const w = DISPUTE_WORDS;
  const who = m.mine ? w.you : m.role === "buyer" ? w.buyer : m.role === "seller" ? w.seller : w.us;
  const only = m.role !== "staff" ? "" : m.to === "buyer" ? w.toBuyer : m.to === "seller" ? w.toSeller : "";
  return only ? `${who} (${only})` : who;
}

/** The other person on a report: their business with their name, or their name. */
export const partyName = (p: { name?: string | null; company?: string | null } | null | undefined): string =>
  !p ? "" : p.company ? `${p.company}${p.name ? ` (${p.name})` : ""}` : p.name || "";

/** The sale as a report shows it: what it came to and how it's got, when it was paid and sent, and a cancelled one's
 *  refund. Each a label and what it says ("–" for what hasn't happened). */
export function disputeFacts(sale: {
  total: number; delivery?: string | null; kind?: string | null; status?: string | null; paid_at?: string | null; buyer_says_paid_at?: string | null;
  sent_at?: string | null; sent_courier?: string | null; sent_number?: string | null; cancelled_by?: string | null; seller_refunded_at?: string | null;
}, seller: boolean): [label: string, says: string][] {
  const w = DISPUTE_WORDS, none = "–";
  const when = (iso: string | null | undefined) => (iso ? disputeWhen(iso) : "") || none;
  const out: [string, string][] = [
    [w.total, `${moneyAuto(sale.total)}${sale.delivery ? ` · ${sale.delivery}` : ""}`],
    [w.paid, when(sale.paid_at || sale.buyer_says_paid_at)],
  ];
  if (sale.kind && sale.kind !== "pickup") {
    const how = trackingLine(sale.sent_courier, sale.sent_number);
    out.push([w.sent, sale.sent_at ? `${when(sale.sent_at)}${how ? ` · ${how}` : ""}` : w.notSent]);
  }
  if (sale.status === "cancelled") out.push([w.cancelled, cancelledLine(null, sale.cancelled_by, seller)], [w.refunded, when(sale.seller_refunded_at)]);
  return out;
}

/** What the API says before the database does (Words/Disputes.cs reads them through shared.json "disputes"). */
export const DISPUTE_ERRORS = {
  logIn: "Log in first.",
  noPurchase: "We couldn't find that purchase.",
  notFound: "We couldn't find that dispute report.",
  pictureType: "Pictures must be JPEG, PNG or WebP.",
  pictureBig: "Each picture can be up to 2 MB.",
  pictureCount: "Up to 5 pictures with each message.",
  tooBig: "That's too much to send at once. Try fewer or smaller pictures.",
  tooMany: "That's a lot in an hour. Try again soon.",
  choose: "Choose what to do.",
};

/** What's wrong with what someone's about to send (null when it's fine): the database refuses with the same words. */
export function disputeTextProblem(text: string, first: boolean): string | null {
  const t = text.replace(/[ \t]+/g, " ").trim();
  if (first && t.length < DISPUTE_LIMITS.reportMin) return "Say what's happened and what you've done to sort it out with the seller, in at least 20 characters.";
  if (!first && t.length < DISPUTE_LIMITS.replyMin) return "Write what you want to say.";
  if (t.length > DISPUTE_LIMITS.max) return "Keep it to 2,000 characters.";
  return null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** When something was said on a report, in Brisbane's time: "22 December, 9:14 am". */
export function disputeWhen(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Brisbane", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(t).reduce<Record<string, string>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: x.value }), {});
  const h = Number(p.hour) % 24;
  return `${Number(p.day)} ${MONTHS[Number(p.month) - 1]}, ${h % 12 || 12}:${p.minute} ${h < 12 ? "am" : "pm"}`;
}
