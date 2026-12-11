// Bidding deposits: small shared helpers (website, server, app and tests; no Node or Next imports).
import type { DepositEntry, DepositSummary, Fees } from "./types.ts";
import { depositFor, payMode } from "./fees.ts";
import { money } from "./format.ts";

/** A payment reference as typed on a bank statement: capitals and digits only ("bid-k7m 2qx" → "BIDK7M2QX"). */
export const cleanRef = (s: string) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const words = (s: string) => String(s || "").toLowerCase().replace(/[^a-z\s'-]/g, " ").split(/[\s'-]+/).filter((w) => w.length > 1);

/** Does the name on the paying account look like the member? Statements show "SMITH J", "J SMITH", "MR JOHN SMITH",
 *  "JOHN & JANE SMITH", "SMITH JOHN PAUL"... so the surname must be there. */
export function payerMatches(payer: string, first?: string | null, last?: string | null): boolean {
  const p = new Set(words(payer));
  const l = words(last || "");
  if (!l.length || !p.size) return false;
  return l.every((w) => p.has(w)) || p.has(l[l.length - 1]);
}

/** Bid limits to choose from, with the deposit each needs. The last is "no limit" when there's a cap. */
export function limitChoices(f: Fees): { limit: number | null; deposit: number; label: string }[] {
  const cap = f.deposit_cap ?? 0, rate = f.deposit_rate ?? 0.1;
  const steps = [5000, 10000, 20000, 30000].filter((l) => !(cap > 0 && depositFor(l, f) >= cap));
  const out: { limit: number | null; deposit: number; label: string }[] = steps.map((l) => ({ limit: l, deposit: depositFor(l, f), label: `Up to $${l.toLocaleString("en-AU")}` }));
  if (cap > 0) out.push({ limit: null, deposit: cap, label: "No limit" });
  else out.push({ limit: 50000, deposit: depositFor(50000, f), label: `Up to $${(50000).toLocaleString("en-AU")}` });
  return rate > 0 ? out : [];
}

/** "You can bid up to $5,000", "You can bid any amount", or why you can't bid yet. */
export function limitLine(d: Pick<DepositSummary, "unlimited" | "limit" | "balance" | "min" | "available"> | null | undefined): string {
  if (!d) return "Add a bidding deposit to start bidding.";
  if (d.unlimited) return "You can bid any amount.";
  if ((d.limit || 0) > 0) return `You can bid up to $${Number(d.limit).toLocaleString("en-AU")}.`;
  if (d.balance > 0 && d.available <= 0) return "Your deposit is holding the vehicles you're winning.";
  return `Add a bidding deposit (from $${Number(d.min || 500).toLocaleString("en-AU")}) to start bidding.`;
}

/** How it works, in four steps (the deposit page, sign-up and the app all use these words). */
export const depositSteps = (f: Fees): [string, string][] => [
  ["Pay a deposit", `By PayID or bank transfer, from an account in your name. It's ${Math.round((f.deposit_rate ?? 0.1) * 100)}% of the most you want to bid${(f.deposit_cap ?? 0) > 0 ? `, and $${(f.deposit_cap as number).toLocaleString("en-AU")} lets you bid any amount` : ""}.`],
  ["Bid", "Your deposit covers every vehicle you're winning at once. Top up any time to bid more."],
  ["Win", "The deposit for the price goes towards it. Pay the rest by PayID or bank transfer within 2 business days."],
  ["Get it back", "Not winning anything? Withdraw your deposit whenever you like, back to the account it came from."],
];

/** One line of the deposit history, in words (website and app). */
export function depositWhat(e: DepositEntry): string {
  switch (e.kind) {
    case "received": return `Deposit received${e.method === "payid" ? " by PayID" : " by bank transfer"}`;
    case "applied": return e.invoice_status === "cancelled" && !e.cancel_reason?.startsWith("not_buyer_fault")
      ? `Kept: ${e.vehicle || e.invoice_ref} wasn't paid for` : `Towards ${e.vehicle || "your vehicle"} (${e.invoice_ref})`;
    case "returned": return `Back from ${e.vehicle || e.invoice_ref}: the sale was cancelled`;
    case "withdrawal": return e.status === "pending" ? "Refund on its way to you" : e.status === "cancelled" ? "Refund cancelled" : "Refunded to your account";
    default: return e.note || "Correction by our team";
  }
}

/** How much deposit is free for a bid on one vehicle (what's free, plus what this vehicle already holds if you're leading it). */
export function depositShortBy(amount: number, f: Fees, d: Pick<DepositSummary, "available"> | null | undefined, holdingHere = 0) {
  const need = depositFor(amount, f);
  const free = (d?.available || 0) + holdingHere;
  return { need, free, short: Math.max(0, Math.ceil(need - free)) };
}

type Preview = { payMode: "transfer" | "deposit" | "card" | "hold" | "direct"; balanceDue: number; cardBase: number; total: number; hold?: number };

/** The days to pay after a win (settings auction.payment_days: 3 since migration 40). */
export const PAY_DAYS_DEFAULT = 3;

/** How a win is paid for, in one sentence, for the bid confirm step (website and app). Null for the old card way.
 *  card: "Visa ending 4242", where it's known. */
export function winPayLine(p: Preview, days = PAY_DAYS_DEFAULT, card?: string | null): string | null {
  if (p.payMode === "direct") return `If you win, you pay the seller the ${money(p.total, true)} directly by bank transfer within ${days} business days (your lender can pay it if you're using finance). No buyer fees: nothing is added to the price.`;
  if (p.payMode === "hold") return `If you win, we hold ${money(p.hold || 0, true)} on ${card ? `your ${card}` : "your card"} and you pay the ${money(p.total, true)} by PayID or bank transfer within ${days} business days (your lender can pay it if you're using finance). We release the hold when it clears. No surcharge.`;
  if (p.payMode === "transfer") return `If you win, pay the ${money(p.total, true)} by PayID or bank transfer within ${days} business days (your lender can pay it if you're using finance). No deposit, no card, no surcharge.`;
  if (p.payMode === "deposit") return p.balanceDue > 0
    ? `If you win, ${money(p.cardBase, true)} of your bidding deposit goes towards it and you pay the ${money(p.balanceDue, true)} balance by PayID or bank transfer within ${days} business days. No card, no surcharge.`
    : `If you win, it's paid in full from your bidding deposit (${money(p.cardBase, true)}). No card, no surcharge.`;
  return null;
}

/** The same for Buy Now (the sale happens straight away). */
export function buyNowPayLine(p: Preview, days = PAY_DAYS_DEFAULT): string | null {
  if (p.payMode === "direct") return `You pay the seller the ${money(p.total, true)} directly by bank transfer within ${days} business days. Their details are on your purchase page.`;
  if (p.payMode === "hold") return `We hold ${money(p.hold || 0, true)} on your card now. Pay the ${money(p.total, true)} by PayID or bank transfer within ${days} business days and we release the hold. The bank details are on your invoice.`;
  if (p.payMode === "transfer") return `Pay the ${money(p.total, true)} by PayID or bank transfer within ${days} business days. The bank details are on your invoice.`;
  if (p.payMode === "deposit") return p.balanceDue > 0
    ? `${money(p.cardBase, true)} of your bidding deposit goes towards it now. Pay the ${money(p.balanceDue, true)} balance by PayID or bank transfer within ${days} business days.`
    : `It's paid in full from your bidding deposit (${money(p.cardBase, true)}).`;
  return null;
}

/** What the bidder agrees to about paying, in the as-is acknowledgement. */
export function ackPayLine(mode: Preview["payMode"], days = PAY_DAYS_DEFAULT, hold?: number): string {
  if (mode === "direct") return `if I win, I'll pay the seller the full amount by bank transfer within ${days} business days, and if I don't, the sale can be cancelled and my account closed`;
  if (mode === "hold") return `if I win, ${hold ? money(hold, true) : "an amount"} is held on my card and I'll pay the full amount by PayID or bank transfer within ${days} business days; if I don't, the held amount is taken and kept, the sale can be cancelled and my account closed`;
  if (mode === "transfer") return `if I win, I'll pay the full amount by PayID or bank transfer within ${days} business days, and if I don't, the sale can be cancelled and my account closed`;
  if (mode === "deposit") return "if I win, the deposit for the price is applied straight away and I pay the balance on time (or lose that deposit and my account)";
  return "if I win I authorise payment from my card straight away";
}

/** The verification steps a member does, in the order they're done (step 4, payment, only when the pay mode needs it). */
export function joinSteps(mode: Preview["payMode"] | undefined): number[] {
  // the marketplace: account, details, mobile, then authentication by a top-up (no photo ID)
  if (mode === "direct") return [1, 2, 3, 4];
  return mode === "deposit" || mode === "card" || mode === "hold" ? [1, 2, 3, 5, 4] : [1, 2, 3, 5];
}

/** What changed in the 2 December 2026 Terms, from the settings (website and app, when a bidder re-accepts them): the
 *  weekly auction (weekly: its days in words, or null in the live format), the premium and admin fee, the card. */
export function termsChangesLine(g: Fees, weekly: string | null): string {
  const pc = (x: unknown) => `${Math.round(Number(x || 0) * 1000) / 10}%`;
  const tier = Number(g.premium_rate_high) > 0 && Number(g.premium_tier) > 0;
  const parts = [
    weekly ? `our auctions now run weekly online (${weekly.charAt(0).toLowerCase()}${weekly.slice(1)})` : "",
    `the buyer's premium is ${pc(g.premium_rate)} of a winning bid${tier ? ` up to ${money(Number(g.premium_tier))} and ${pc(g.premium_rate_high)} above` : ""}${Number(g.admin_fee) > 0 ? `, with a ${money(Number(g.admin_fee))} admin fee` : ""}, plus GST`,
    payMode(g) === "hold" ? `you need a credit or debit card on file: when you win we hold ${money(g.hold_amount ?? 1000)} on it${Number(g.hold_high ?? 5000) > 0 ? ` (${money(g.hold_high ?? 5000)} from ${money(g.hold_high_from ?? 100000)})` : ""} until your payment clears` : "",
  ].filter(Boolean);
  return `The main changes: ${parts.length > 1 ? `${parts.slice(0, -1).join("; ")}; and ${parts[parts.length - 1]}` : parts[0]}.`;
}

/** How the hold on a winner's card works, in four steps (sign-up, the account page and the app). */
export const holdSteps = (f: Fees, days = PAY_DAYS_DEFAULT): [string, string][] => [
  ["Add a card", "A credit or debit card in your name (not prepaid). Nothing is charged to add it."],
  ["Bid", "Bid on as many trucks as you like. Nothing is held until you win."],
  ["Win", `We hold ${money(f.hold_amount ?? 1000)} on your card${Number(f.hold_high ?? 5000) > 0 ? ` (${money(f.hold_high ?? 5000)} if the price is ${money(f.hold_high_from ?? 100000)} or more)` : ""}. Pay the full amount by PayID or bank transfer within ${days} business days.`],
  ["Hold released", "When your payment clears, the hold is released. If you don't pay, the held amount is taken and kept."],
];

/** The status of a hold on a winner's card, in words (invoice page, account and app). */
export function holdLine(h: { status: string; amount: number; failure?: string | null; capture_after?: string | null } | null | undefined, card?: string | null): string | null {
  if (!h) return null;
  const amt = money(h.amount, true);
  switch (h.status) {
    case "pending": case "placing": return `We're placing a ${amt} hold on ${card || "your card"}.`;
    case "held": case "capturing": case "releasing": return `${amt} is held on ${card || "your card"}. We release it when your payment clears.`;
    case "failed": return `We couldn't hold ${amt} on ${card || "your card"}${h.failure ? ` (${h.failure.replace(/\.$/, "")})` : ""}. Your purchase still stands: pay in full by the due date.`;
    case "released": return `The ${amt} hold on ${card || "your card"} has been released. Banks can take a few days to clear it from your statement.`;
    case "captured": case "refunding": return `${amt} was taken from ${card || "your card"}.`;
    case "refunded": return `The ${amt} taken from ${card || "your card"} has been refunded.`;
    default: return null;
  }
}
