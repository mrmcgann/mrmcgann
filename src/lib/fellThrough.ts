// A sale that falls through, the reference site's way (migration 142; register section 91). The seller tells us the sale isn't
// going ahead (their buyer hasn't answered for two business days, hasn't paid by the day it was due, pulled out, or they
// both agreed to cancel), we ask the buyer to confirm, and before it's paid it's cancelled if they don't answer within
// 3 days. Once it's paid, only a sale they both agreed to cancel, and only with the buyer's yes. Our team steps in only
// when the buyer says it's going ahead. Pure: the website, the API's exported cases and both apps (shared.json
// "fellThrough": its sentences with their blanks, {when}, {days}, {money}, {max} and {note}, filled as fill() fills them).
import { enquiryDay } from "./enquiries.ts";
import { moneyAuto } from "./format.ts";

/** failed_sale_limits() in the database says the same (unit refunds): the buyer's 3 days to answer, the two business
 *  days without a word before "no answer" can be chosen, the 45 days after the sale to tell us in, and the notes. */
export const FELL_THROUGH_LIMITS = { answerDays: 3, noContactDays: 2, applyDays: 45, noteMax: 1000, answerMin: 5 } as const;

export type FellThroughReason = "no_contact" | "no_pay" | "pulled_out" | "agreed" | "other";

/** failed_sale_options(): what the seller can tell us now, each with the moment it can be chosen from (null: now). Null
 *  itself when there's nothing to tell us (cancelled, or told already). */
export type FellThroughOptions = { until: string; late: boolean; paid: boolean; reasons: { reason: FellThroughReason; from: string | null }[] };

/** failed_sale_view(): the latest time the seller told us, for the seller, the buyer and our team (the buyer's own note
 *  is theirs and ours). */
export type FellThroughView = {
  id: number; reason: FellThroughReason; note: string | null; status: "open" | "approved" | "rejected" | "withdrawn"; how: string | null;
  at: string; paid: boolean; auto_at: string | null; answer: "agreed" | "going_ahead" | null; answered_at: string | null;
  answer_note?: string | null; staff_at: string | null; decided_at: string | null; decision_note: string | null; relist: number | null;
};

/** A sentence's blanks filled ("{when}" with its words); a blank with nothing to fill it stays as it is. */
export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (blank: string, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : blank));

/** Someone's words ending a sentence: as they wrote them, with a full stop if they didn't end with one. */
export const ended = (note: string) => `${note}${/[.!?]$/.test(note) ? "" : "."}`;

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** A moment as the database's notices say it: "1:27am on Tuesday 29 December" (Brisbane's clock, which has no daylight
 *  saving: to_char(… at time zone 'Australia/Brisbane', 'FMHH12:MIam') and 'FMDay FMDD FMMonth'). "" for nothing. */
export function brisbaneWhen(iso: string | null | undefined): string {
  const t = Date.parse(String(iso ?? ""));
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 10 * 3600 * 1000);
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  const day = enquiryDay(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"} on ${day || DAY[d.getUTCDay()]}`;
}

/** The seller's side: telling us, and where it's up to. */
export const FELL_THROUGH = {
  button: "The sale has fallen through",
  title: "The sale has fallen through",
  lead: "Tell us if your buyer hasn't answered you for 2 business days, hasn't paid by the day it was due, or you've both agreed to cancel. We ask your buyer to confirm, and if they don't answer within 3 days, the sale is cancelled.",
  leadPaid: "Your buyer has paid, so the sale can only be cancelled if you've both agreed to. We ask your buyer to confirm it, then you refund them.",
  why: "Why isn't it going ahead?",
  /** a reason that can't be chosen yet */
  from: "From {when}",
  note: "Anything to add? Your buyer sees this.",
  send: "Tell us",
  sending: "Sending…",
  late: "It's more than {days} days since the sale. If it's fallen through, tell us and we'll look at it.",
  contact: "Contact us",
  hint: "If the sale's cancelled, its success fee comes back to you, and you can list it again free.",
  hintSome: "If the sale's cancelled, its success fee comes back to you, and the items go back on your listing (or you relist them with the rest).",
  /** where it's up to */
  waiting: "We've asked your buyer to confirm. If they don't answer, the sale is cancelled at {when} (Brisbane time).",
  waitingPaid: "We've asked your buyer to confirm. Once they do, the sale is cancelled and you refund them.",
  goingAhead: "Your buyer says the sale is going ahead. Our team looks at it within a business day and tells you both.",
  staff: "Your buyer hasn't confirmed, so our team is looking at it. We'll tell you both what happens.",
  withdraw: "It's going ahead after all",
  withdrawing: "Saving…",
  withdrawn: "You told us it's going ahead after all, so the sale stands.",
  /** our team's answer, then their words (ended()) */
  stands: "Our team looked into it and the sale stands",
  relisted: "It's ready to list again with no listing fee: check it, and list it when you're ready.",
  relistOpen: "Open the relisted draft",
  /** how it was cancelled ({on}: " on Tuesday 29 December", or nothing; {days}: the buyer's days to answer) */
  doneAgreed: "You told us the sale wasn't going ahead and your buyer agreed, so it was cancelled{on}.",
  doneNoAnswer: "You told us the sale wasn't going ahead and your buyer didn't answer within {days} days, so it was cancelled{on}.",
  doneClosed: "We closed your buyer's account, so the sale was cancelled{on}.",
  /** then our team's words (ended()), or a full stop */
  doneStaff: "Our team looked into it and cancelled the sale{on}",
} as const;

/** The buyer's side: what the seller says, and their answer. */
export const FELL_THROUGH_BUYER = {
  title: "The seller says this sale isn't going ahead",
  titleAgreed: "The seller says you've agreed to cancel",
  /** word for word with the buyer's notice in seller_report_failed_sale() (unit refunds) */
  said: {
    no_pay: "The seller says your payment hasn't arrived.",
    no_contact: "The seller says they haven't heard from you.",
    pulled_out: "The seller says you've pulled out of the sale.",
    agreed: "The seller says you've both agreed to cancel the sale.",
    other: "The seller says the sale isn't going ahead.",
  } satisfies Record<FellThroughReason, string>,
  theySay: "They say: \"{note}\"",
  unpaid: "If that's right, you don't need to do anything: the sale is cancelled at {when} (Brisbane time). If you still want it, tell us before then.",
  paid: "If that's right, confirm it, and the seller refunds your {money} to the account it came from. If you haven't agreed, tell us.",
  agree: "That's right, cancel it",
  /** agreeing, asked on the page first */
  agreeTitle: "Cancel the sale?",
  agreeLead: "It's cancelled straight away, and you can't undo it.",
  agreeYes: "Yes, cancel it",
  stillWant: "I still want it",
  notAgreed: "I haven't agreed",
  noteLabel: "Tell us what's happening (if you've paid, when and how)",
  send: "Send to Tyrebiter",
  sending: "Sending…",
  back: "Back",
  answered: "You've told us you still want it. Our team looks at it within a business day and tells you both.",
  staff: "You haven't confirmed it, so our team is looking at it. We'll tell you both what happens.",
  withdrawn: "The seller has told us it's going ahead after all, so the sale stands.",
  stands: "We've looked into it and the sale stands",
  /** how it was cancelled, as FELL_THROUGH's (the buyer's account closed is ours to say) */
  doneAgreed: "You agreed the sale wasn't going ahead, so it was cancelled{on}.",
  doneNoAnswer: "The seller told us the sale wasn't going ahead and you didn't answer within {days} days, so it was cancelled{on}.",
  doneStaff: "We looked into it and cancelled the sale{on}",
  /** the buyer's own answer is short, or too long */
  short: "Tell us in a few words what's happening (if you've paid, when and how).",
  long: "Keep it under {max} characters.",
} as const;

/** Our team's answer, with what they said (or a full stop). */
const standsLine = (lead: string, note: string | null | undefined) => (note ? `${lead}: ${ended(note)}` : `${lead}.`);

/** The seller's line for where it's up to (null once it's cancelled: the cancelled sale says how; and once the seller
 *  confirmed the payment, how 'paid': the paid sale says so). */
export function fellThroughSellerLine(v: FellThroughView | null | undefined, now = Date.now()): string | null {
  if (!v || v.how === "paid") return null;
  if (v.status === "rejected") return standsLine(FELL_THROUGH.stands, v.decision_note);
  if (v.status === "withdrawn") return FELL_THROUGH.withdrawn;
  if (v.status !== "open") return null;
  if (v.answer === "going_ahead") return FELL_THROUGH.goingAhead;
  if (v.auto_at) return fill(FELL_THROUGH.waiting, { when: brisbaneWhen(v.auto_at) });
  return v.staff_at && Date.parse(v.staff_at) <= now ? FELL_THROUGH.staff : FELL_THROUGH.waitingPaid;
}

/** The buyer's lines: what the seller says and what happens next, while it's waiting on them (ask: their answer is
 *  wanted); or how it ended. Null once it's cancelled (the cancelled purchase says how), or once the seller confirmed
 *  their payment (the paid purchase says so). */
export function fellThroughBuyerLines(v: FellThroughView | null | undefined, total: number, now = Date.now()): { title: string; lines: string[]; ask: boolean } | null {
  if (!v || v.how === "paid") return null;
  const title = v.reason === "agreed" ? FELL_THROUGH_BUYER.titleAgreed : FELL_THROUGH_BUYER.title;
  if (v.status === "rejected") return { title, lines: [standsLine(FELL_THROUGH_BUYER.stands, v.decision_note)], ask: false };
  if (v.status === "withdrawn") return { title, lines: [FELL_THROUGH_BUYER.withdrawn], ask: false };
  if (v.status !== "open") return null;
  if (v.answer === "going_ahead") return { title, lines: [FELL_THROUGH_BUYER.answered], ask: false };
  const lines: string[] = [FELL_THROUGH_BUYER.said[v.reason] ?? FELL_THROUGH_BUYER.said.other];
  if (v.note) lines.push(fill(FELL_THROUGH_BUYER.theySay, { note: ended(v.note) }));
  if (v.paid) {
    lines.push(fill(FELL_THROUGH_BUYER.paid, { money: moneyAuto(total) }));
    if (v.staff_at && Date.parse(v.staff_at) <= now) lines.push(FELL_THROUGH_BUYER.staff);
  } else lines.push(fill(FELL_THROUGH_BUYER.unpaid, { when: brisbaneWhen(v.auto_at) }));
  return { title, lines, ask: true };
}

/** How a sale that fell through was cancelled, on its day (as the cancelled sale shows it: enquiryDay()), to the seller
 *  or the buyer. Null when it wasn't cancelled this way (cancelledLine() in shipping.ts says the rest). */
export function fellThroughCancelledLine(v: FellThroughView | null | undefined, day: string | null | undefined, seller: boolean): string | null {
  if (!v || v.status !== "approved") return null;
  const d = enquiryDay(String(day ?? ""));
  const blanks = { on: d ? ` on ${d}` : "", days: FELL_THROUGH_LIMITS.answerDays };
  const w = seller ? FELL_THROUGH : FELL_THROUGH_BUYER;
  if (v.how === "agreed") return fill(w.doneAgreed, blanks);
  if (v.how === "no_answer") return fill(w.doneNoAnswer, blanks);
  if (v.how === "closed" && seller) return fill(FELL_THROUGH.doneClosed, blanks);
  return standsLine(fill(w.doneStaff, blanks), v.decision_note);
}

/** The seller's choices: each reason that can be chosen, with its label and, for one not open yet, from when. */
export function fellThroughChoices(o: FellThroughOptions | null | undefined, labels: readonly (readonly [string, string])[]) {
  return (o?.reasons ?? []).map((r) => ({
    reason: r.reason, label: labels.find(([k]) => k === r.reason)?.[1] ?? r.reason,
    from: r.from ? fill(FELL_THROUGH.from, { when: brisbaneWhen(r.from) }) : null,
  }));
}

/** Whether a note can be sent (the buyer's answer needs a few words): in words, or null. */
export function fellThroughNoteProblem(note: string, min = 0): string | null {
  const n = note.trim().length;
  if (n > FELL_THROUGH_LIMITS.noteMax) return fill(FELL_THROUGH_BUYER.long, { max: FELL_THROUGH_LIMITS.noteMax.toLocaleString("en-AU") });
  if (n < min) return FELL_THROUGH_BUYER.short;
  return null;
}
