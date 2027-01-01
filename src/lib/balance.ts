// The Tyrebiter balance and authentication (migration 50, register section 27): words and sums shared by the website
// and the app. Plain TypeScript with relative imports only, so tests can run it directly.
//
// Like a reference-site account balance: members top it up, Tyrebiter takes its own fees from it (listing fees, promotions,
// success fees), and it never pays another member (buyers pay sellers directly). A member is authenticated by their first
// top-up of at least the minimum; bidding, buying, offers, questions and listing need it. The top-up fee is the same
// however they pay (card surcharges are banned from 1 October 2026).

import { money } from "./format.ts";

export interface BalanceSettings {
  min_topup?: unknown; max_topup?: unknown; topup_fee_rate?: unknown; topup_fee_min?: unknown; withdrawal_fee?: unknown; min_withdrawal?: unknown;
}

const num = (v: unknown, d: number) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The settings, with the defaults migration 50 stores (settings key "balance"). */
export function balanceRules(s?: BalanceSettings | null) {
  return {
    minTopup: num(s?.min_topup, 10),
    maxTopup: num(s?.max_topup, 10000),
    feeRate: num(s?.topup_fee_rate, 0.025),
    feeMin: num(s?.topup_fee_min, 1),
    withdrawalFee: num(s?.withdrawal_fee, 4.1),
    minWithdrawal: num(s?.min_withdrawal, 10),
  };
}

/** The top-up fee: 2.5% of the top-up, at least $1 (word for word with topup_fee() in the database). */
export function topUpFee(amount: number, s?: BalanceSettings | null): number {
  const r = balanceRules(s);
  return Math.max(r.feeMin, round2((Number(amount) || 0) * r.feeRate));
}

/** What a withdrawal pays into the member's bank. */
export const withdrawalPayout = (amount: number, s?: BalanceSettings | null) => round2((Number(amount) || 0) - balanceRules(s).withdrawalFee);

/** The least a top-up can be: the minimum, or what's owed when that's less (migration 133; the reference site
 *  has no minimum either while a balance is in debt), so it can be paid exactly (topup_start()). */
export function leastTopUp(balance: number | null | undefined, s?: BalanceSettings | null): number {
  const min = balanceRules(s).minTopup, b = Number(balance) || 0;
  return b < 0 ? Math.min(min, round2(-b)) : min;
}

/** The smallest withdrawal (request_withdrawal()). */
export const minWithdrawal = (s?: BalanceSettings | null) => { const r = balanceRules(s); return Math.max(r.minWithdrawal, r.withdrawalFee + 1); };

const cents = (n: number) => money(n, Math.round(n * 100) % 100 !== 0);
const pct = (r: number) => `${Math.round(r * 1000) / 10}%`;

/** What authentication unlocks (the reference site's authenticated members). */
export const AUTH_UNLOCKS = ["Bid on auctions", "Buy Now and make offers", "Ask sellers questions", "List anything for sale"];

/** Browsing, the watchlist and saved searches need only an account. */
export const AUTH_FREE = "Browsing, your watchlist and saved searches need only a free account.";

export const authenticateLine = (s?: BalanceSettings | null) =>
  `Top up your Tyrebiter balance with at least ${cents(balanceRules(s).minTopup)} to get authenticated. It's how we know a real person with a real card or bank account is bidding and selling, and the money stays yours to spend on listing fees.`;

export const topUpFeeLine = (s?: BalanceSettings | null) => {
  const r = balanceRules(s);
  return `A top-up fee of ${pct(r.feeRate)} (at least ${cents(r.feeMin)}) is added to every top-up, whichever way you pay.`;
};

export const withdrawLine = (s?: BalanceSettings | null) =>
  `You can take what's left back to your bank at any time, less a ${cents(balanceRules(s).withdrawalFee)} fee.`;

/** The balance pays only Tyrebiter's own fees (never another member): register section 27. */
export const BALANCE_PAYS = "Your balance pays Tyrebiter's fees: listing fees, promotions, success fees, and vehicle checks and reports. It never pays another member: you pay a seller directly, the way the listing says.";

export const ENTRY_LABEL: Record<string, string> = {
  topup: "Top-up", listing_fee: "Listing fee", success_fee: "Success fee", service: "Vehicle check or report", withdrawal: "Withdrawal",
  withdrawal_reversed: "Withdrawal cancelled", refund: "Refund", adjustment: "Adjustment",
};

// Monthly GST receipts (migration 56, the reference site's way): a tax invoice for each month's fees that have no tax invoice of
// their own (my_gst_receipts(), my_gst_receipt()); the receipt itself is drawn by gstReceipt() in src/lib/paper.ts.
export const GST_RECEIPTS_LINE =
  "A tax invoice for each month's top-up, cash-out and success fees, ready once the month has ended. Listing fees, promotions, vehicle checks and reports, and store payments have their own.";
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-12" as "December 2026". */
export const gstMonthName = (month: string) => {
  const [y, m] = String(month).split("-");
  return MONTH_NAMES[Number(m) - 1] ? `${MONTH_NAMES[Number(m) - 1]} ${y}` : String(month);
};
/** A fee on a month's GST receipt. */
export type GstReceiptLine = { at: string; kind: string; amount: number | string; ref?: string | null; base?: number | string | null; lot_id?: number | string | null; title?: string | null };
/** What a fee on a GST receipt was for. */
export function gstReceiptLine(l: GstReceiptLine): string {
  const listing = `${l.title || "a listing"}${l.lot_id ? ` (Listing #${l.lot_id})` : ""}`;
  if (l.kind === "topup_fee") return `Top-up fee on ${money(Number(l.base), true)}${l.ref ? ` (${l.ref})` : ""}`;
  if (l.kind === "cashout_fee") return `Cash-out fee on ${money(Number(l.base), true)}`;
  if (l.kind === "success_fee") return `Success fee: ${listing}`;
  if (l.kind === "success_refund") return `Success fee refunded: ${listing}`;
  // a top-up's or withdrawal's fee given back (migration 142)
  if (l.kind === "topup_fee_refund") return `Top-up fee refunded, on ${money(Number(l.base), true)}${l.ref ? ` (${l.ref})` : ""}`;
  if (l.kind === "cashout_fee_refund") return `Cash-out fee refunded, on ${money(Number(l.base), true)}`;
  return "Fee";
}

export const METHOD_LABEL: Record<string, string> = { card: "Card", payid: "PayID", bank: "Bank transfer" };

/** Beside our bank details for a top-up (they're ours, for the balance only), and what happens next. The marketplace
 *  never texts a member (migration 55): they hear by email and in the app. */
export const TOPUP_CHECK = ["Always check before you pay.", " These are Tyrebiter's own details, for your balance only. We never change them by email, text or phone. Unsure? Call us first."] as const;
export const TOPUP_ARRIVES = "It's on your balance once it arrives: usually within minutes by PayID, or a business day by bank transfer. We'll let you know.";
export const TOPUP_CARD_HINT = "Paid on Stripe's secure page. Tyrebiter never sees or stores your card number.";

/** The database's refusals, in words (null when it isn't one of these). */
export function balanceError(message: string | null | undefined, s?: BalanceSettings | null): string | null {
  const m = String(message || "");
  const r = balanceRules(s);
  const n = (re: RegExp) => Number((m.match(re) || [])[1]);
  if (/not_authenticated/.test(m)) return `You need to be authenticated first: top up your balance with at least ${cents(r.minTopup)}.`;
  if (/topup_min/.test(m)) return `Top up at least ${cents(n(/topup_min:([\d.]+)/) || r.minTopup)}.`;
  if (/topup_max/.test(m)) return `Top up at most ${cents(n(/topup_max:([\d.]+)/) || r.maxTopup)} at a time.`;
  if (/topup_busy/.test(m)) return "You have several top-ups waiting. Finish or cancel one first.";
  if (/bad_method/.test(m)) return "Choose card, PayID or bank transfer.";
  if (/balance_short/.test(m)) {
    const [, due, bal] = m.match(/balance_short:([\d.]+):(-?[\d.]+)/) || [];
    return `This needs ${cents(Number(due))} and your balance has ${cents(Math.max(Number(bal) || 0, 0))}. Top up first.`;
  }
  // AutoPay (migration 133): turning it on with something owed, and a fee past what it covers
  if (/autopay_owe/.test(m)) return `You owe ${money(n(/autopay_owe:([\d.]+)/) || 0, true)} in fees. Pay it first, then turn AutoPay on.`;
  if (/autopay_over/.test(m)) {
    const [, due, , room] = m.match(/autopay_over:([\d.]+):(-?[\d.]+):([\d.]+)/) || [];
    return `This needs ${cents(Number(due) || 0)}. AutoPay lets your fees take your balance below zero by up to ${money(Number(room) || 0)} between its Thursday charges, and this would take you past that. Pay it by card, or top up first.`;
  }
  if (/withdrawal_min/.test(m)) return `Withdraw at least ${cents(n(/withdrawal_min:([\d.]+)/) || minWithdrawal(s))}.`;
  if (/withdrawal_over/.test(m)) return `Your balance is ${cents(Math.max(n(/withdrawal_over:(-?[\d.]+)/) || 0, 0))}, so you can't withdraw more than that.`;
  if (/withdrawal_open/.test(m)) return "You already have a withdrawal on its way. Wait for it, or cancel it first.";
  const waits = /withdrawal_waiting:([^\n]+)/.exec(m);
  if (waits) return `That cash-out can't be paid before ${waits[1].trim()}, Brisbane time. How they log in has just been changed, so it waits three days in case it wasn't them.`;
  if (/withdrawal_closed/.test(m)) return "That withdrawal has already been paid or cancelled.";
  return null;
}
