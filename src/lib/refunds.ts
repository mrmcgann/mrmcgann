// One refund flow for every fee of ours (migration 142; register section 91): a listing fee, a success fee, a store's
// month, a top-up's or a withdrawal's fee, or a charge on a business's monthly invoice, given back in part or in full,
// back the way it was paid (the card, the balance, or the monthly invoice). A fee with a tax invoice of its own (a
// listing fee, a store's month, a vehicle check or report) gets an adjustment note; a top-up's, withdrawal's or success fee comes off the month's
// GST receipt; a monthly charge's is a credit on the next monthly invoice. Pure: both websites, the API's exported cases
// and both apps (shared.json "refunds").
import { gstMonthName } from "./balance.ts";
import { ended, fill } from "./fellThrough.ts";
import { moneyAuto, money } from "./format.ts";

/** fee_refund_limits() in the database says the same (unit refunds): why, in a few words; adjustment notes within 28
 *  days of the refund (the ATO's). */
export const FEE_REFUND_LIMITS = { whyMin: 5, whyMax: 300, noteDays: 28 } as const;

export type FeeRefundKind = "listing_fee" | "success_fee" | "store" | "service" | "topup_fee" | "cashout_fee" | "billing";
export type FeeRefundTo = "balance" | "card" | "account";

/** fee_refund_doc(): a refund, as the member and our team see it. */
export type FeeRefund = {
  id: number; kind: FeeRefundKind; fee: number; what: string; ref: string | null; amount: number | string; gst: number | string;
  to: FeeRefundTo; why: string; status: "pending" | "done" | "failed"; at: string; lot: number | null;
  /** where it's written down: its adjustment note, the month's GST receipt ("2026-12"), or the monthly invoice */
  note: string | null; receipt: string | null; invoice: string | null;
};

/** admin_fees(): a fee we took, what's been given back of it and what's left (fee_refund_of(), with the item our team
 *  presses: a listing fee or a store's month even when it's on the monthly invoice). */
export type FeeTaken = {
  item: string; item_id: number; kind: FeeRefundKind; fee: number; amount: number | string; gst: number | string;
  refunded: number | string; refunded_gst: number | string; left: number | string; how: "balance" | "card" | "bank" | "account";
  intent: string | null; lot: number | null; store: number | null; sale: string | null; what: string; at: string | null; ref: string | null;
  note: boolean; pending: boolean;
};

/** admin_fee_refund() checked first (dry): what it would do. */
export type RefundCheck = { ok: boolean; dry?: boolean; id?: number; kind: FeeRefundKind; fee: number; amount: number | string; gst: number | string; to: FeeRefundTo; left: number | string; status?: string; note?: boolean | string | null };

/** An adjustment note's number: "AN-00018". */
export const adjustmentNumber = (id: number | string) => `AN-${String(id).padStart(5, "0")}`;

/** The member's refunds, on the Balance page. */
export const REFUNDS_PAGE = {
  title: "Refunds of our fees",
  lede: "Fees we've given back, and where each one went. A listing fee, a vehicle check or report, or a store payment gets an adjustment note; a top-up, withdrawal or success fee comes off that month's GST receipt.",
  none: "No refunds of our fees.",
  to: { balance: "Back on your balance", card: "Back to your card", account: "Off your monthly invoice" } satisfies Record<FeeRefundTo, string>,
  pending: "On its way to your card",
  failed: "This refund didn't go through: our team's on it.",
  why: "Why: {why}",
  note: "Adjustment note {number}",
  receipt: "On your GST receipt for {month}",
  invoice: "On invoice {number}",
} as const;

/** Where a member's refund went, as the Balance page says it. */
export function refundWhere(r: Pick<FeeRefund, "to" | "status">): string {
  if (r.status === "failed") return REFUNDS_PAGE.failed;
  if (r.to === "card" && r.status === "pending") return REFUNDS_PAGE.pending;
  return REFUNDS_PAGE.to[r.to] ?? REFUNDS_PAGE.to.balance;
}

/** Where a refund's written down, for the member: its adjustment note, the month's GST receipt, or its monthly invoice
 *  (null for none yet). */
export function refundPaper(r: Pick<FeeRefund, "note" | "receipt" | "invoice">): { kind: "note" | "receipt" | "invoice"; label: string } | null {
  if (r.note) return { kind: "note", label: fill(REFUNDS_PAGE.note, { number: r.note }) };
  if (r.receipt) return { kind: "receipt", label: fill(REFUNDS_PAGE.receipt, { month: gstMonthName(r.receipt) }) };
  if (r.invoice) return { kind: "invoice", label: fill(REFUNDS_PAGE.invoice, { number: r.invoice }) };
  return null;
}

/** Why, as the member's told: their words with a full stop. */
export const refundWhy = (why: string) => fill(REFUNDS_PAGE.why, { why: ended(why) });

/** Our team's panel of a member's or a listing's fees: what's left of each, and refunding one. */
export const REFUND_STAFF = {
  title: "Fees and refunds",
  lede: "Each fee we've taken here, what's been given back and what's left. A refund goes back the way it was paid: to the card, the balance, or the monthly invoice. The member's told why, with an adjustment note where the fee had a tax invoice of its own.",
  none: "No fees taken here.",
  left: "{left} left of {amount}",
  all: "Refunded in full",
  pendingLine: "A refund is on its way to the card.",
  refund: "Refund",
  /** how it was paid */
  paidBy: { balance: "From their balance", card: "By card", bank: "By bank transfer", account: "On their monthly invoice" } as Record<string, string>,
  amount: "How much",
  amountHint: "Up to {left}. Leave it empty to refund all of it.",
  why: "Why (the member sees this)",
  where: "Where it goes",
  toCard: "Back to the card it was paid with",
  toBalance: "To their Tyrebiter balance instead",
  check: "Check it",
  checking: "Checking…",
  checked: "Refunds {money} ({gst} GST) {where}.",
  whereWords: { balance: "onto their balance", card: "back to their card", account: "off their monthly invoice" } satisfies Record<FeeRefundTo, string>,
  withNote: "They get an adjustment note for it.",
  go: "Refund {money}",
  going: "Refunding…",
  back: "Change it",
  cancel: "Cancel",
  refunds: "Refunds",
  status: { pending: "On its way to the card", done: "Done", failed: "Didn't go through" } as Record<string, string>,
  byItself: "When the sale was cancelled",
  /** before it's sent */
  problems: {
    amount: "Give the amount in dollars and cents, more than nothing.",
    over: "That's more than is left of it to refund ({left}).",
    why: "Say why, in 5 to 300 characters: the member sees it.",
  },
} as const;

/** What a refund would do, as our team checks it: "Refunds $10 ($0.91 GST) back to their card." */
export const refundChecked = (c: Pick<RefundCheck, "amount" | "gst" | "to">) =>
  fill(REFUND_STAFF.checked, { money: money(Number(c.amount), true), gst: money(Number(c.gst), true), where: REFUND_STAFF.whereWords[c.to] ?? c.to });

/** What's left of a fee, in words. */
export const feeLeftLine = (f: Pick<FeeTaken, "left" | "amount">) =>
  Number(f.left) <= 0 ? REFUND_STAFF.all : fill(REFUND_STAFF.left, { left: moneyAuto(Number(f.left)), amount: moneyAuto(Number(f.amount)) });

/** Whether a refund can be sent as our team typed it (the amount optional: all that's left): in words, or null. */
export function refundProblem(amount: string, left: number, why: string): string | null {
  const a = String(amount ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  if (a) {
    if (!/^\d+(\.\d{1,2})?$/.test(a) || Number(a) <= 0) return REFUND_STAFF.problems.amount;
    if (Math.round(Number(a) * 100) > Math.round(left * 100)) return fill(REFUND_STAFF.problems.over, { left: money(left, true) });
  }
  const w = String(why ?? "").trim().length;
  if (w < FEE_REFUND_LIMITS.whyMin || w > FEE_REFUND_LIMITS.whyMax) return REFUND_STAFF.problems.why;
  return null;
}

/** The amount our team typed, as the API takes it: a number, or null for all that's left. */
export function refundAmount(amount: string): number | null {
  const a = String(amount ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
  return a ? Math.round(Number(a) * 100) / 100 : null;
}
