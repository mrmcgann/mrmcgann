// Monthly invoicing for businesses (migration 82; register section 36), the way the reference site invoices its dealers and
// business sellers: one invoice a month, due on the 20th, taken by direct debit. The words for the business's own page
// (Monthly invoicing), each charge on its account (on the page, and as a line of the invoice), putting something on the
// account from the plan picker, List an item and Your store, staff's page (Invoicing), and the monthly invoice itself
// (accountInvoice() in paper.ts). Pure: the website, the unit tests (tests/unit/billing.test.mjs) and the API share them
// (shared.json "billing"; Words/Billing.cs, held by exported cases).
import { planName } from "./listingPlans.ts";
import { dealerName, isDealerTier } from "./dealers.ts";
import { MONTH_NAMES, gstMonthName } from "./balance.ts";
import { money, moneyAuto } from "./format.ts";

export type BillingStatus = "new" | "asked" | "open" | "declined" | "closed";
export type PayBy = "direct_debit" | "card";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** A day as the database keeps one (YYYY-MM-DD): "20 April 2027", or "Tuesday 20 April 2027"; "" for one that isn't a day. */
export function billingDate(day: string | null | undefined, weekday = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? "").slice(0, 10));
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return "";
  return `${weekday ? `${DAY_NAMES[t.getUTCDay()]} ` : ""}${d} ${MONTH_NAMES[mo - 1]} ${y}`;
}

/** When something was charged: "13 December 2026" (Brisbane's day), as the paperwork names a day ("" for none). */
export const chargeDay = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Brisbane" }) : "";

/** A month (YYYY-MM): "March 2027". */
export const billingMonth = (month: string | null | undefined) => gstMonthName(String(month ?? ""));

/** An invoice's number, as it's written and quoted as a bank transfer's reference: "INV-00012" (billing_number()). */
export const invoiceNumber = (id: number | string) => `INV-${String(id).padStart(5, "0")}`;

/** Card brands as Stripe names them, in words (billing_method_words() in the migration says the same). */
export const BILLING_BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };
const brandWords = (brand: string | null | undefined) => (Object.hasOwn(BILLING_BRANDS, String(brand ?? "").toLowerCase()) ? BILLING_BRANDS[String(brand).toLowerCase()] : "card");

/** How an account pays, as a label: "Bank account ending 3456", "Visa ending 4242". */
export function methodLabel(payBy: string | null | undefined, brand?: string | null, last4?: string | null): string {
  const end = last4 ? ` ending ${last4}` : "";
  if (payBy === "direct_debit") return `Bank account${end}`;
  if (payBy === "card") { const b = brandWords(brand); return `${b === "card" ? "Card" : b}${end}`; }
  return "";
}

/** ...and in a sentence: "your bank account ending 3456", "your Visa ending 4242". */
export function methodWords(payBy: string | null | undefined, brand?: string | null, last4?: string | null): string {
  const end = last4 ? ` ending ${last4}` : "";
  if (payBy === "direct_debit") return `your bank account${end}`;
  if (payBy === "card") return `your ${brandWords(brand)}${end}`;
  return "your account";
}

/** A charge on an account (billing_charge_row()), as the page and the invoice show it. */
export type ChargeRow = {
  kind?: string | null; amount?: number | string | null; at?: string | null; lot_id?: number | string | null; title?: string | null; store?: string | null;
  plan?: { package?: unknown; extras?: unknown; plan?: unknown; limit?: unknown; raised?: unknown } | null;
  start?: string | null; end?: string | null; note?: string | null; of?: ChargeRow | null;
};

const storeWhat = (plan: ChargeRow["plan"]) =>
  isDealerTier(plan?.plan) ? `${dealerName(plan?.plan as string)} dealer package, ${Number(plan?.limit) || 0} listings` : "Store page";

const SERVICE_LINE = "Vehicle check or report";
/** What a charge was for, in a line: "Listing: Premium, 2019 Toyota Corolla (Listing #123)". */
export function chargeLine(c: ChargeRow | null | undefined): string {
  const x = c || {};
  const listing = `${x.title ? String(x.title) : "a listing"}${x.lot_id ? ` (Listing #${x.lot_id})` : ""}`;
  const store = x.store ? `, ${x.store}` : "";
  switch (x.kind) {
    case "listing": return `Listing: ${planName(x.plan || {})}, ${listing}`;
    case "upgrade": return `Listing upgrade to ${planName(x.plan || {})}, ${listing}`;
    case "raised": return `Listing: ${planName(x.plan || {})} in a higher price band, ${listing}`;
    case "success_fee": return `Success fee: ${listing}`;
    // another background check, or a vehicle history report (migration 159): its note says which, and what it's for
    case "service": return x.note ? String(x.note) : x.title ? (x.lot_id ? `${SERVICE_LINE}: ${x.title}` : String(x.title)) : SERVICE_LINE;
    case "store": return `${storeWhat(x.plan)}: one month${x.start ? ` from ${chargeDay(x.start)}` : ""}${store}`;
    case "store_part": return `${storeWhat(x.plan)}: the rest of the month${x.end ? ` to ${chargeDay(x.end)}` : ""}${store}`;
    case "store_setup": return `Store setup (once)${store}`;
    case "credit": return `Given back: ${chargeLine(x.of && x.of.kind !== "credit" ? x.of : { kind: "" })}${x.note ? ` (${x.note})` : ""}`;
    default: return "Fee";
  }
}

/** Where an account stands (billing_numbers()). */
export type BillingNumbers = { invoiced: number; paid: number; pending: number; unbilled: number; owing: number; due: number; overdue: number; exposure: number; limit: number | null; room: number | null };
export type InvoiceRow = { id: number; number: string; month: string; issued_on: string; due_on: string; total: number; gst: number; status: string; owing: number };
export type PaymentRow = { id: number; amount: number; method: string; status: string; at: string; failure?: string | null; note?: string | null };
export type BillingAccount = {
  status: BillingStatus; hold: "overdue" | "staff" | null; hold_why?: string | null; limit: number | null; pay_by: PayBy | null; brand?: string | null; last4?: string | null;
  mandate_url?: string | null; method_at?: string | null; asked_at?: string | null; opened_at?: string | null; declined_why?: string | null; closed_at?: string | null; closed_why?: string | null;
};
/** The business's page (GET /api/account/invoicing: my_invoicing(), with our bank account, the terms' version and whether payments are on). */
export type MyInvoicing = {
  business: boolean; company_name: string | null; abn: string | null; authenticated: boolean; limit_default: number; due_day: number; hold_days: number;
  store: { name: string; billing: "card" | "account"; live: boolean; paid_until: string | null; stopping: boolean } | null;
  account: BillingAccount | null; numbers: BillingNumbers | null; unbilled: (ChargeRow & { id: number })[]; invoices: InvoiceRow[]; payments: PaymentRow[];
  bank: { name: string; bsb: string; account: string; payid: string | null } | null; version: string; payments_on: boolean;
};

/** An invoice's state (billing_invoice_rows()). */
export const INVOICE_STATUS: Record<string, string> = { paid: "Paid", part: "Part paid", open: "Due", overdue: "Overdue", credit: "Credit" };
/** A payment's way and state. */
export const PAYMENT_METHOD: Record<string, string> = { direct_debit: "Direct debit", card: "Card", transfer: "Bank transfer" };
export const PAYMENT_STATUS: Record<string, string> = { processing: "On its way", paid: "Received", failed: "Didn't go through" };

/** The business's own page (/account/invoicing). */
export const INVOICING_PAGE = {
  title: "Monthly invoicing",
  lede: "One invoice a month for what your business buys on Tyrebiter: due on the 20th, and taken by direct debit or from your card.",
  how: [
    "Your store's months, the success fee on parts you sell and any higher price band go on your account. Listing fees and promotions can go on it too: choose it when you pay.",
    "On the 1st we email you a tax invoice for the month before, due on the 20th.",
    "On the 20th we take it from your bank account by direct debit, or from your card, unless you've paid it before then.",
    "Still owing three days after it's due, your account goes on hold until it's paid: nothing new can go on it, and your store doesn't renew.",
  ],
  notBusiness: "Monthly invoicing is for businesses. Add your business's name and ABN under Membership on your account page first.",
  details: "Membership",
  notAuthenticated: "Top up your balance once first: it's how we know it's you.",
  topUp: "Top up",
  stepPay: "1. Add a way to pay",
  stepPayNote: "Your bank account or card details go to Stripe, which takes the payments for us. We keep only the last few digits.",
  directDebit: "Direct debit from a bank account",
  directDebitNote: "On Stripe's page, you agree to a Direct Debit Request with Stripe, which debits your account for us.",
  card: "A credit or debit card",
  payBy: (label: string) => `You pay with: ${label}.`,
  change: "Change how you pay",
  mandate: "Your Direct Debit Request",
  stepAsk: "2. Ask for monthly invoicing",
  agree: "I've read Monthly invoicing in the seller terms, and agree to it.",
  terms: "Read the seller terms",
  ask: "Ask for monthly invoicing",
  askFirst: "Add a way to pay first.",
  asked: "Thanks: our team is checking it, usually within a business day. We'll email you.",
  declined: (why: string | null | undefined) => `We can't offer your business monthly invoicing at the moment${why ? `: ${String(why).replace(/[.!?]$/, "")}.` : "."}`,
  askAgain: "Ask again",
  closed: "Monthly invoicing is off.",
  on: "Monthly invoicing is on.",
  limit: (n: number) => `Your limit is ${money(n)}: how much can be owing at once, invoiced or not.`,
  heldOverdue: "Your account is on hold: something on it is overdue. Pay it, and it comes off hold straight away.",
  heldStaff: (why: string | null | undefined) => `Your account is on hold${why ? `: ${String(why).replace(/[.!?]$/, "")}.` : "."} Call us to sort it out.`,
  numbers: { owing: "Owing on invoices", due: "Due now", unbilled: "On your account this month", room: "Room left before your limit" },
  payNow: (n: number) => `Pay ${moneyAuto(n)} now by card`,
  transferTitle: "Paying by bank transfer",
  transfer: "Use the invoice's number (INV-…) as the reference, and we'll match it.",
  bank: "Bank", bsb: "BSB", account: "Account", payid: "PayID",
  unbilledTitle: "This month so far",
  unbilledNone: "Nothing on your account this month yet.",
  invoicesTitle: "Invoices",
  invoicesNone: "No invoices yet. The first comes on the 1st after something goes on your account.",
  invoiceLine: (number: string, month: string) => `${number}, ${month}`,
  due: (day: string) => `due ${day}`,
  paymentsTitle: "Payments",
  pdf: "PDF",
  turnOff: "Turn monthly invoicing off",
  turnOffNote: "Anything already on your account goes on your next invoice, and is taken on its due day as usual. Your store stays up to the end of its month, then needs paying by card.",
  turnOffConfirm: "Yes, turn it off",
  cancel: "Cancel",
  storeOnAccount: "Your store's months go on your account.",
  storeOnCard: "Your store is paid by card each month now. Once monthly invoicing is on, its months move onto your invoices.",
  methodSaved: "Saved: that's how your invoices are paid.",
  paid: "Thanks: we've received your payment.",
  stripeFailed: "That didn't go through on Stripe's page. Try again.",
  noCards: "Card payments aren't set up yet. Call us and we'll set up your account.",
  nothing: "There's nothing owing to pay.",
  loading: "Loading…",
  failed: "Your invoicing didn't load.",
  again: "Try again",
};

/** Putting something on the account: the plan picker, editing a live listing, and Your store. */
export const ACCOUNT_PAY = {
  option: "On my account",
  go: (due: number, live: boolean) => `Put ${moneyAuto(due)} on my account${live ? " to upgrade it" : " and list it"}`,
  note: "It goes on your next monthly invoice, as its tax invoice.",
  held: "Your account is on hold, so pay from your balance or by card for now.",
  full: (room: number) => `Your account has ${moneyAuto(Math.max(room, 0))} left before its limit, so pay this from your balance or by card.`,
  edit: (due: number) => `Put ${moneyAuto(due)} on my account and save`,
  storeStart: "Start my store on my account",
  storeNote: "Its months go on your monthly invoice instead of your card.",
  onInvoice: (number: string) => `On invoice ${number}`,
  nextInvoice: "On your next monthly invoice",
};

/** Monthly invoicing in the apps' menus: it's run on the website, as the reference site's account billing is. */
export const ACCOUNT_MENU = {
  sub: "Your invoices and how you pay them, on the website",
  hold: "On hold: see why, on the website",
};

/** The monthly invoice (accountInvoice() in paper.ts; Invoices.Account). */
export const ACCOUNT_INVOICE = {
  invoice: "Tax invoice",
  adjustment: "Adjustment note",
  number: "Invoice",
  service: "Tyrebiter marketplace fees",
  continued: (number: string) => `${number}, continued`,
  total: "Total (AUD, includes GST)",
  gst: "GST included",
  status: "Status",
  paid: "PAID",
  credit: "Taken off what you owe",
  due: (day: string) => `DUE ${day}`,
  nothing: "Nothing to pay",
  take: (method: string, day: string) => `We'll take it from ${method} on ${day}, unless it's paid before then.`,
  transfer: (bank: string, bsb: string, account: string, ref: string) => `To pay by bank transfer: ${bank}, BSB ${bsb}, account ${account}, with ${ref} as the reference.`,
  payid: (payid: string, ref: string) => `Or by PayID to ${payid}, with ${ref} as the reference.`,
  supplied: (legalName: string, abn: string, month: string) =>
    `Supplied by ${legalName} (ABN ${abn}), trading as Tyrebiter: the fees for using the Tyrebiter marketplace in ${month}, on the business's account, each charged as it was made. Tyrebiter doesn't sell the business's items or act for it.`,
};

/** What the API says back to the business (Monthly invoicing's buttons). */
export const BILLING_SAID = {
  asked: "Thanks: our team is checking it, usually within a business day. We'll email you.",
  closed: "Monthly invoicing is off.",
  agree: "Tick that you've read Monthly invoicing in the seller terms first.",
  payBy: "Choose direct debit or a card.",
  stripePage: "Stripe didn't open its page. Try again.",
  notYours: "We couldn't find that invoice in your account.",
  notYet: "It's on your account, so its tax invoice is your monthly invoice, issued on the 1st.",
  /** a live listing raised into a higher price band while monthly invoicing is on ({due}: the amount) */
  editFee: "That puts it in a higher price band, so it costs {due} more to list. It goes on your account, for your next monthly invoice.",
};
