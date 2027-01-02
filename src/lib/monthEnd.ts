// Month-end (migration 172; register section 126): Admin → Month-end, for our finance people and the accountant. What's left
// to do before a month's done, its figures beside the month before's, the GST for the BAS, and closing it, after which
// nothing's posted into it. The database works the figures out and does the closing (admin_month_end(), admin_month_close());
// these are the words, and the report both the page and its PDF are laid out from (monthReport() = Words/MonthEnd.cs, held
// together by exported cases). Pure: tests/unit/monthend.test.mjs.
import { MONTH_NAMES, gstMonthName } from "./balance.ts";

/** The day of the next month Site health starts asking from, lines to a file of journals and how many changes by hand are listed (month_limits()). */
export const MONTH_LIMITS = { remind: 15, part: 50000, latest: 40 } as const;

export type StepKey = "ended" | "earlier" | "books" | "stripe" | "bank" | "invoices" | "hand" | "cashouts";
export interface MonthStep {
  key: StepKey; must: boolean; done: boolean; look?: boolean; none?: boolean; off?: boolean;
  on?: string; month?: string | null; at?: string | null; open?: number; last_day?: string | null; sent?: number; amount?: number;
}
export interface MonthFigures {
  accounts: { code: string; opening: number; debit: number; credit: number; closing: number }[];
  journals: number; counts: Record<string, number>; late: { n: number; from: string | null };
  members?: { held: number; holding: number; owed: number; owing: number }; businesses?: { owed: number; owing: number; credit: number };
}
export interface MonthBas {
  from: string; to: string; sales: number; gst_sales: number; purchases: number; gst_purchases: number; net: number; owed_before: number; owed_after: number;
  cash: { sales: number; gst_sales: number; net: number }; every: "month" | "quarter"; basis: "accruals" | "cash"; due: string; ended: boolean; closed: boolean;
}
export interface MonthHand { at: string; kind: "adjustment" | "refund"; what: string | null; amount: number; why: string | null; member: string | null; name: string | null; by: string | null }
/** GET /api/admin/month-end?m= (admin_month_end()). */
export interface MonthEndData {
  month: string; from: string; to: string; ended: boolean; first: string | null; last: string;
  closed: { id: number; at: string; by: string | null; note: string | null; undone: StepKey[]; latest: boolean } | null;
  steps: MonthStep[]; figures: MonthFigures; before: MonthFigures | null;
  names: { code: string; name: string; kind: "asset" | "liability" | "income" | "expense"; gst: boolean; xero: string }[];
  hand: MonthHand[]; bas: MonthBas; xero: { at: string | null; after: boolean | null }; parts: number;
  settings: { every?: string; basis?: string };
  log: { month: string; what: "closed" | "reopened"; at: string; why: string | null; by: string | null }[];
}

const cents = (n: number) => Math.round(n * 100) / 100;
/** An amount as the books say it: "$1,234.50", "-$5.00". */
export function bookMoney(n: number): string {
  const v = Math.round(Math.abs(Number(n) || 0) * 100);
  const [d, c] = [Math.floor(v / 100), v % 100];
  return `${v && n < 0 ? "-" : ""}$${String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(c).padStart(2, "0")}`;
}
/** What changed since the month before: "+$120.50", "-$3.00", "no change". */
export function bookChange(now: number, before: number): string {
  const d = cents(now - before);
  return d === 0 ? MONTH_END.report.same : d > 0 ? `+${bookMoney(d)}` : bookMoney(d);
}
/** "2026-11-30" as "30 November 2026" (fixed names, so every browser and the server agree). */
export function bookDay(day: string | null | undefined): string {
  const [y, m, d] = String(day ?? "").slice(0, 10).split("-").map(Number);
  return MONTH_NAMES[m - 1] ? `${d} ${MONTH_NAMES[m - 1]} ${y}` : String(day ?? "");
}
export const bookMonth = gstMonthName;
/** The run of days a BAS is for: "October to December 2026", "November 2026". */
export function basPeriod(from: string, to: string): string {
  const [a, b] = [gstMonthName(from.slice(0, 7)), gstMonthName(to.slice(0, 7))];
  return a === b ? a : `${a.split(" ")[0]} to ${b}`;
}
/** The month before or after ("2026-01" back one is "2025-12"). */
export function monthStep(month: string, by: 1 | -1): string {
  const [y, m] = month.split("-").map(Number);
  const n = y * 12 + (m - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

const fill = (s: string, blanks: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (all, k: string) => (k in blanks ? String(blanks[k]) : all));
const count = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** A balance as an accountant reads it: "$43.00 Cr" (what we owe or have earned), "$123.50 Dr" (what we hold or have spent). */
export const bookSide = (n: number): string => (cents(n) === 0 ? bookMoney(0) : `${bookMoney(Math.abs(n))} ${n < 0 ? "Cr" : "Dr"}`);

/**
 * The report: what Tyrebiter earned beside the month before, what it held and was owed at the end, the GST for the BAS, what was changed by hand, and every
 * account from the month's start to its end. Each a table of words, the page's and the PDF's alike.
 */
export interface ReportTable { key: "earned" | "held" | "bas" | "hand" | "accounts"; title: string; columns: string[]; rows: { cells: string[]; total?: boolean }[]; notes: string[] }
export function monthReport(d: MonthEndData): ReportTable[] {
  const w = MONTH_END.report;
  const of = (f: MonthFigures | null, code: string) => f?.accounts.find((a) => a.code === code);
  const moved = (f: MonthFigures | null, code: string) => { const a = of(f, code); return a ? cents(a.credit - a.debit) : 0; };
  const month = bookMonth(d.month), before = d.before ? bookMonth(monthStep(d.month, -1)) : null;
  const line = (label: string, now: number, was: number, total = false) => ({ cells: [label, bookMoney(now), ...(before ? [bookMoney(was), bookChange(now, was)] : [])], ...(total ? { total: true } : {}) });
  const income = d.names.filter((a) => a.kind === "income"), costs = d.names.filter((a) => a.kind === "expense" && a.code !== "6190");
  const sum = (f: MonthFigures | null, list: { code: string }[]) => cents(list.reduce((t, a) => t + moved(f, a.code), 0));
  const some = (list: typeof income, sign: 1 | -1) => list.map((a) => ({ name: a.name, now: sign * moved(d.figures, a.code), was: sign * moved(d.before, a.code) })).filter((x) => x.now !== 0 || x.was !== 0);
  const earned: ReportTable = {
    key: "earned", title: w.earned, columns: ["", month, ...(before ? [before, w.change] : [])],
    rows: [
      ...some(income, 1).map((x) => line(x.name, x.now, x.was)), line(w.fees, sum(d.figures, income), sum(d.before, income), true),
      ...some(costs, -1).map((x) => line(x.name, x.now, x.was)),
      line(w.left, cents(sum(d.figures, income) + sum(d.figures, costs)), cents(sum(d.before, income) + sum(d.before, costs)), true),
    ],
    notes: [w.earnedNote, ...(d.figures.late.n ? [fill(d.figures.late.n === 1 ? w.lateOne : w.late, { n: count(d.figures.late.n), from: bookDay(d.figures.late.from) })] : [])],
  };
  const end = (code: string) => of(d.figures, code)?.closing ?? 0;
  const m = d.figures.members ?? { held: 0, holding: 0, owed: 0, owing: 0 }, b = d.figures.businesses ?? { owed: 0, owing: 0, credit: 0 };
  const people = (none: string, one: string, many: string, n: number) => fill(n === 0 ? none : n === 1 ? one : many, { n: count(n) });
  const held: ReportTable = {
    key: "held", title: fill(w.held, { day: bookDay(d.to) }), columns: ["", w.amount],
    rows: [
      { cells: [people(w.membersNone, w.membersOne, w.members, m.holding), bookMoney(m.held)] }, { cells: [people(w.oweNone, w.oweOne, w.owe, m.owing), bookMoney(m.owed)] },
      { cells: [people(w.businessNone, w.businessOne, w.businesses, b.owing), bookMoney(b.owed)] },
      { cells: [w.cashouts, bookMoney(-end("2120"))] }, { cells: [w.stripe, bookMoney(end("1110"))] }, { cells: [w.bank, bookMoney(end("1120"))] }, { cells: [w.gst, bookMoney(-cents(end("2200") + end("2210")))] },
    ],
    notes: [],
  };
  const x = d.bas, cash = x.basis === "cash", on = cash ? x.cash : { sales: x.sales, gst_sales: x.gst_sales, net: x.net }, other = cash ? { sales: x.sales, gst_sales: x.gst_sales, net: x.net } : x.cash;
  const bas: ReportTable = {
    key: "bas", title: fill(w.bas, { period: basPeriod(x.from, x.to) }), columns: ["", w.amount],
    rows: [{ cells: [w.g1, bookMoney(on.sales)] }, { cells: [w.a1, bookMoney(on.gst_sales)] }, { cells: [w.b1, bookMoney(x.gst_purchases)] }, { cells: [on.net < 0 ? w.back : w.pay, bookMoney(Math.abs(on.net))], total: true }],
    notes: [fill(cash ? w.onCash : w.onAccruals, { sales: bookMoney(other.sales), gst: bookMoney(other.gst_sales), net: bookMoney(Math.abs(other.net)), way: other.net < 0 ? w.wayBack : w.wayPay }), fill(x.ended ? w.due : w.dueSoFar, { day: bookDay(x.due) }), w.basNote],
  };
  const hand: ReportTable = {
    key: "hand", title: w.hand, columns: [w.when, w.what, w.amount, w.why],
    rows: d.hand.map((h) => ({ cells: [bookDay(brisbaneDay(h.at)), h.kind === "adjustment" ? fill(w.adjusted, { member: h.name ?? w.aMember }) : fill(w.refunded, { what: h.what ?? w.aFee, member: h.name ?? w.aMember }), bookMoney(h.amount),
      `${h.why ?? ""}${h.by ? ` (${h.by})` : ""}`.trim()] })),
    notes: d.hand.length ? [] : [w.handNone],
  };
  const all = d.names.map((a) => ({ name: a.name, x: of(d.figures, a.code) })).filter((a) => a.x && (a.x.opening !== 0 || a.x.debit !== 0 || a.x.credit !== 0));
  const accounts: ReportTable = {
    key: "accounts", title: w.accounts, columns: ["", w.start, w.debits, w.credits, w.end],
    rows: [
      ...all.map((a) => ({ cells: [a.name, bookSide(a.x!.opening), bookMoney(a.x!.debit), bookMoney(a.x!.credit), bookSide(a.x!.closing)] })),
      { cells: [w.total, "", bookMoney(cents(all.reduce((t, a) => t + a.x!.debit, 0))), bookMoney(cents(all.reduce((t, a) => t + a.x!.credit, 0))), ""], total: true },
    ],
    notes: [w.accountsNote],
  };
  return [earned, held, bas, hand, accounts];
}
/** Brisbane's day of a moment (ten hours ahead of UTC, all year). */
export const brisbaneDay = (iso: string): string => new Date(new Date(iso).getTime() + 36e6).toISOString().slice(0, 10);

/** Where it's up to, in a line: "Closed on 4 December 2026 by Olive Books." */
export function monthState(d: Pick<MonthEndData, "closed" | "ended" | "steps" | "month">): { key: "closed" | "waiting" | "ready" | "open"; text: string } {
  const w = MONTH_END;
  if (d.closed) return { key: "closed", text: fill(d.closed.by ? w.closedBy : w.closedOn, { day: bookDay(brisbaneDay(d.closed.at)), by: d.closed.by ?? "" }) };
  if (!d.ended) return { key: "waiting", text: w.notEnded };
  return left(d.steps).length ? { key: "open", text: w.stillOpen } : { key: "ready", text: w.ready };
}
/** The steps that hold a month up: everything but the ones that are only for a look. */
export const left = (steps: MonthStep[]): MonthStep[] => steps.filter((s) => !s.done && !s.look);
/** Whether it can't be closed even by saying why: it hasn't ended, one before it is open, or the books don't add up. */
export const stuck = (steps: MonthStep[]): boolean => steps.some((s) => s.must && !s.done);

export interface StepView { key: StepKey; state: "done" | "todo" | "look"; text: string; path?: string; query?: Record<string, string>; go?: string; action?: "check" }
/** A step in words, and where it's done. */
export function stepView(s: MonthStep, month: string): StepView {
  const w = MONTH_END.steps, name = bookMonth(month), n = count(s.open ?? 0), one = s.open === 1;
  const say = (text: string, more: Partial<StepView> = {}): StepView => ({ key: s.key, state: s.done ? "done" : s.look ? "look" : "todo", text, ...more });
  switch (s.key) {
    case "ended": return say(s.done ? fill(w.ended, { month: name }) : fill(w.notEnded, { month: name, day: bookDay(s.on) }));
    case "earlier": return s.done ? say(w.earlier) : say(fill(w.earlierLeft, { month: bookMonth(s.month ?? "") }), { path: "/admin/month-end", query: { m: s.month ?? "" }, go: w.goMonth });
    case "books": return s.done ? say(w.books) : s.off ? say(w.booksOff, { path: "/admin/money", go: w.goMoney }) : say(w.booksUnchecked, { action: "check", go: w.checkNow });
    case "stripe": return s.none ? say(w.stripeNone) : s.done ? say(w.stripe) : say(s.open ? fill(one ? w.stripeOpenOne : w.stripeOpen, { n }) : w.stripeWait, { path: "/admin/money", go: w.goMoney });
    case "bank": return s.none ? say(w.bankNone) : s.done ? say(w.bank)
      : say(s.open ? fill(one ? w.bankOpenOne : w.bankOpen, { n }) : s.last_day ? fill(w.bankTo, { day: bookDay(s.last_day) }) : w.bankNever, { path: "/admin/money", go: w.goMoney });
    case "invoices": return s.none ? say(w.invoicesNone) : s.done ? say(fill(s.sent === 1 ? w.invoicesOne : w.invoices, { n: count(s.sent ?? 0) })) : say(fill(one ? w.invoicesLeftOne : w.invoicesLeft, { n }), { path: "/admin/invoicing", go: w.goInvoicing });
    case "hand": return s.done ? say(w.handNone) : say(fill(one ? w.handOne : w.hand, { n, amount: bookMoney(s.amount ?? 0) }));
    case "cashouts": return s.done ? say(w.cashoutsNone) : say(fill(one ? w.cashoutsOne : w.cashouts, { n, amount: bookMoney(s.amount ?? 0) }), { path: "/admin/balances", go: w.goBalances });
  }
}

export const MONTH_END = {
  title: "Month-end",
  heading: "Month-end.",
  lede: "What's left to do before a month is done, its figures, and closing it. Once it's closed nothing's posted into it, so what you give your accountant never changes.",
  earlier: "the month before",
  later: "the month after",
  closedBy: "Closed on {day} by {by}.",
  closedOn: "Closed on {day}.",
  notEnded: "It hasn't ended yet, so these figures are only so far.",
  stillOpen: "Not closed yet.",
  ready: "Everything's done, so it can be closed.",
  todo: "What's left to do",
  steps: {
    ended: "{month} has ended.",
    notEnded: "{month} is still going. It can be closed from {day}.",
    earlier: "The months before it are closed.",
    earlierLeft: "Close {month} first: they're closed in order.",
    goMonth: "Go to it",
    books: "The books add up.",
    booksOff: "Something in the books doesn't add up. It can't be closed until it does.",
    booksUnchecked: "The books haven't been checked since the month ended.",
    checkNow: "Check now",
    goMoney: "Open Money",
    stripe: "Every card payment, fee and payout is matched with Stripe.",
    stripeNone: "Nothing went through Stripe.",
    stripeOpenOne: "1 line from Stripe needs a person.",
    stripeOpen: "{n} lines from Stripe need a person.",
    stripeWait: "Stripe hasn't been matched since the month ended. It's matched every hour.",
    bank: "The bank statement covers it, and every line's matched.",
    bankNone: "Nothing went through the bank account.",
    bankOpenOne: "1 line on the bank statement needs a person.",
    bankOpen: "{n} lines on the bank statement need a person.",
    bankTo: "Upload the rest of the bank statement: we have it up to {day}.",
    bankNever: "Upload the bank statement.",
    invoicesOne: "Its 1 monthly invoice to a business has gone out.",
    invoices: "Its {n} monthly invoices to businesses have gone out.",
    invoicesNone: "No business had anything on its account.",
    invoicesLeftOne: "1 business is still to be invoiced. They go out on the 1st.",
    invoicesLeft: "{n} businesses are still to be invoiced. They go out on the 1st.",
    goInvoicing: "Open Invoicing",
    handNone: "Nothing was changed by hand.",
    handOne: "Look over the 1 thing our team changed by hand ({amount}), below.",
    hand: "Look over the {n} things our team changed by hand ({amount} in all), below.",
    cashoutsNone: "Every cash-out asked for by then has been paid.",
    cashoutsOne: "1 cash-out asked for by then was still to pay: {amount}.",
    cashouts: "{n} cash-outs asked for by then were still to pay: {amount}.",
    goBalances: "Open Balances",
  },
  /** each step's name, for what was left when a month was closed anyway */
  names: { ended: "The month hadn't ended", earlier: "The months before it", books: "The books", stripe: "Matching with Stripe", bank: "The bank statement", invoices: "Monthly invoices", hand: "Changes by hand", cashouts: "Cash-outs" } as Record<StepKey, string>,
  close: "Close {month}",
  closeAsk: "Close {month}? Nothing can be posted into it after that. Anything that turns up late goes on the first day that's still open, saying which day it's from.",
  closeYes: "Yes, close it",
  closing: "Closing…",
  anyway: "Close it with that left to do",
  anywayWhy: "Why it's being closed with that left",
  anywayHint: "It's kept with the month, and printed on the report.",
  notYet: "Not yet",
  closedNow: "{month} is closed. Download its report and send it to your accountant.",
  undone: "Closed with this left to do: {list}.",
  undoneWhy: "Why: {why}",
  open: "Open it again",
  openWhy: "Why open it again?",
  openAsk: "Its figures can change until it's closed again. What's been put on a later day since stays there.",
  openedNow: "{month} is open again.",
  ownerOpens: "An owner can open it again.",
  report: {
    earned: "What Tyrebiter earned",
    change: "Change",
    same: "no change",
    fees: "Our fees, before GST",
    left: "Left after these costs",
    earnedNote: "Only what goes through Tyrebiter's own books: your other costs (wages, hosting, what vehicle checks and couriers cost) are in Xero.",
    lateOne: "1 thing here belongs to an earlier month ({from}): that month was already closed when it came in.",
    late: "{n} things here belong to earlier months (from {from}): those were already closed when they came in.",
    held: "At the end of {day}",
    amount: "Amount",
    membersNone: "Held for members",
    membersOne: "Held for 1 member",
    members: "Held for {n} members",
    oweNone: "Owed to us by members",
    oweOne: "Owed to us by 1 member",
    owe: "Owed to us by {n} members",
    businessNone: "Owed to us by businesses on their accounts",
    businessOne: "Owed to us by 1 business on its account",
    businesses: "Owed to us by {n} businesses on their accounts",
    cashouts: "Cash-outs still to pay",
    stripe: "Card payments Stripe hadn't paid out",
    bank: "PayID and bank transfers not matched to the bank",
    gst: "GST we owe on it all",
    bas: "GST for the BAS, {period}",
    g1: "Total sales, GST included (G1)",
    a1: "GST on sales (1A)",
    b1: "GST on purchases (1B)",
    pay: "To pay",
    back: "To get back",
    onAccruals: "This is on accruals: each fee counts when it's charged. On cash it would be {sales} of sales, {gst} of GST on them, and {net} {way}.",
    onCash: "This is on cash: each fee counts when it's paid. On accruals it would be {sales} of sales, {gst} of GST on them, and {net} {way}.",
    wayPay: "to pay",
    wayBack: "to get back",
    due: "Due to the tax office by {day}.",
    dueSoFar: "Only so far: the period hasn't ended. Due to the tax office by {day}.",
    basNote: "These are only Tyrebiter's own fees and Stripe's. Add everything else you bought and sold, from Xero.",
    hand: "Changed by hand",
    handNone: "Nothing was changed by hand.",
    when: "When",
    what: "What",
    why: "Why",
    adjusted: "Balance adjusted, {member}",
    refunded: "Refund of {what}, {member}",
    aFee: "a fee",
    aMember: "a member",
    accounts: "Each account",
    start: "At the start",
    debits: "Debits",
    credits: "Credits",
    end: "At the end",
    total: "Total",
    accountsNote: "Dr is what we hold or have spent; Cr is what we owe or have earned.",
  },
  settings: "How you report GST",
  every: "Each",
  everyChoices: [["quarter", "Quarter"], ["month", "Month"]] as [string, string][],
  basis: "On",
  basisChoices: [["accruals", "Accruals"], ["cash", "Cash"]] as [string, string][],
  settingsHint: "Your accountant will know. It only changes what this page and the report show.",
  savedSettings: "Saved.",
  send: "Send it on",
  pdf: "Report (PDF)",
  sheets: [["accounts", "Each account"], ["journals", "Every posting"], ["balances", "Members' balances"], ["businesses", "Businesses' accounts"], ["hand", "Changes by hand"]] as [string, string][],
  sheetPart: "Every posting, file {n} of {all}",
  xeroNever: "It hasn't been downloaded for Xero yet.",
  xeroSince: "Downloaded for Xero on {day}, and nothing's changed since.",
  xeroStale: "Downloaded for Xero on {day}, but there's been more since: download it again.",
  xeroGo: "Download it for Xero, on Money",
  record: "What's been closed",
  recordNone: "Nothing's been closed yet.",
  recordClosed: "{month} closed on {day}",
  recordOpened: "{month} opened again on {day}",
  recordBy: "by {by}",
  /** on the PDF */
  paper: { title: "Month-end report", file: "Tyrebiter-month-end-{month}.pdf", made: "Made on {day}.", more: "Month-end report for {month}, continued", open: "Not closed yet, so these can still change." },
};
export const monthFill = fill;
