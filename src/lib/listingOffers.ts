/**
 * Special offers and finance offers on a business's listings (migration 163; register section 117), the reference site's
 * way: up to three of each, one of each on a listing. A special offer is something extra for whoever buys it while it's
 * on (a towbar, a first service); a finance offer is a loan from one of the business's lenders, with what it comes to a
 * week on that listing's price. Its rules, its sums and how buyers see one. The database is the rulebook for what's kept
 * (listing_offer_save(), comparison_rate_for(); refusals listing_offer:… and store_lender:…, word for word with
 * OFFER_ERRORS and LENDER_ERRORS); the API works out what buyers see, once (Words/ListingOffers.cs = offerSums(),
 * specialView() and financeView(), held by exported cases), and the website and both apps lay it out. The dealer's page
 * draws its preview from here. Pure: no Next, Node or Angular imports.
 *
 * The law asks for more beside finance than beside anything else (National Credit Code Parts 9 and 10): an amount to
 * repay needs its interest rate, a rate needs its comparison rate no less prominent, for the loan and time nearest to
 * what's offered, and the comparison rate needs its warning. So those are never the business's to leave out.
 */
import { COMPARISON_WARNING, repayment } from "./finance.ts";
import { enquiryDay, zoneCity } from "./enquiries.ts";
import { serviceLinkOk } from "./dealerServices.ts";
import { hasContact } from "./listItem.ts";
import { LISTING_WORDS, excludesRights } from "./listingWords.ts";
import { money, moneyAuto } from "./format.ts";

export type ListingOfferKind = "special" | "finance";
/** Which of its lines a lender is on: how the business is allowed to arrange its loans. */
export type LenderHow = "exempt" | "licence" | "rep" | "business";

/** The packages they come with (listing_offer_levels()): the ones watchlist offers come with. */
export const LISTING_OFFER_LEVELS = ["premium", "ultimate"];
/** listing_offer_limits(), word for word (unit listingoffers). */
export const LISTING_OFFER_LIMITS = {
  each: 3, nameMin: 2, nameMax: 40, titleMin: 3, titleMax: 50, subtitleMin: 3, subtitleMax: 70, bodyMin: 20, bodyMax: 1000, conditions: 600,
  days: 90, warn: 3, rate: 48, setup: 2000, monthly: 50, deposit: 50, balloon: 60, least: 3000, lenders: 5, tolerance: 0.05, versionsDays: 730,
} as const;
/** How long a loan can run, in months. */
export const OFFER_TERMS = [12, 24, 36, 48, 60, 72, 84] as const;

/** The loan and time a comparison rate is worked out on (National Consumer Credit Protection Regulations 2010 reg 97):
 *  the one nearest to what the lender usually lends for what the business sells. */
export const COMPARISON_BASES = {
  30000: { amount: 30000, months: 60, words: "$30,000 over 5 years" },
  10000: { amount: 10000, months: 36, words: "$10,000 over 3 years" },
} as const;
export type ComparisonBasis = keyof typeof COMPARISON_BASES;
export const isBasis = (x: unknown): x is ComparisonBasis => Number(x) === 30000 || Number(x) === 10000;

/** How a business is allowed to arrange a lender's loans, in its own words, for our team to check. */
export const LENDER_HOWS: { key: LenderHow; name: string; hint: string }[] = [
  { key: "exempt", name: "We help buyers apply for what we sell, without a credit licence of our own", hint: "Most dealers: the law's exemption for a business arranging finance for its own goods, with a licensed lender." },
  { key: "licence", name: "Under our own Australian credit licence", hint: "Its number goes on the offer." },
  { key: "rep", name: "As a credit representative", hint: "Your credit representative number goes on the offer." },
  { key: "business", name: "It only lends to businesses", hint: "For lenders with no credit licence. Its offers are for buyers with an ABN, and say so." },
];

/** An Australian credit licence or credit representative number: 5 or 6 digits. */
export const CREDIT_NUMBER = /^[0-9]{5,6}$/;

/**
 * What finance costs, said in words: an amount a week, a rate, a comparison rate, interest-free. The law wants more beside
 * each of those than a sentence has, so none of them is ever written in one: not in a special offer, nor in a finance
 * offer's conditions. Written for both JavaScript's and Postgres's regular expressions (no word-edge escapes), whatever
 * the case.
 */
export const FINANCE_CLAIM =
  "[$] ?[0-9][0-9,.]*[*]? ?(a|per|/|p/?) ?(week|wk|w|fortnight|month|mth)([^a-z]|$)|[0-9] ?% ?(p[.]?a|per annum|a year|interest|finance|apr)([^a-z]|$)|rates? (of|from|as low as|starting at|starting from) ?[0-9]|rates? ?[0-9][0-9.]* ?%|comparison rate|interest[ -]free|(no|zero) interest";
/** Finance talk a special offer leaves to a finance offer: those, and repayments at all. */
export const FINANCE_TALK = `${FINANCE_CLAIM}|repayments?([^a-z]|$)`;
const says = (pattern: string, s: string) => new RegExp(pattern, "i").test(s);
/** What a finance offer's title leaves to the figures beside it. */
export const TITLE_FIGURES = "[%$]";

/* ---------------------------------------------------------------------------------------------------------------------
 * What a business makes
 * ------------------------------------------------------------------------------------------------------------------- */
export interface OfferForm {
  id?: number | null; kind: ListingOfferKind; name: string; title: string; subtitle?: string | null; body?: string | null;
  link?: string | null; picture?: string | null; last_day: string; auto?: boolean;
  /** which vehicles: built from this year, priced from and to */
  min_year?: number | string | null; min_price?: number | string | null; max_price?: number | string | null;
  // a finance offer's
  lender?: number | null; business_only?: boolean; rate?: number | string | null; comparison?: number | string | null; basis?: number | null;
  secured?: boolean; deposit?: number | string | null; term?: number | null; balloon?: number | string | null; setup?: number | string | null;
  monthly?: number | string | null; conditions?: string | null;
  /** the business's word that it's true, and that it'll be honoured (confirmSpecial, confirmFinance) */
  confirm?: boolean;
}

/** What the database says when it won't keep one (listing_offer:…), word for word. */
export const OFFER_ERRORS = {
  shape: "That offer didn't come through, so try again.",
  many: "You can have 3 special offers and 3 finance offers at a time. Take one away first.",
  name: "Give it a name of your own, 2 to 40 characters, so you can tell it from the others.",
  nameTwice: "You've an offer with that name already.",
  title: "Give it a title for buyers, 3 to 50 characters.",
  subtitle: "Its second line is 3 to 70 characters, or leave it empty.",
  body: "Say what buyers get, and anything they have to do for it, in 20 to 1,000 characters.",
  marks: "Leave < and > out of it.",
  contact: "Leave phone numbers, emails and web addresses out of it: a link has its own box, and buyers contact you from the listing.",
  rights: LISTING_WORDS.storeRights("your offer"),
  finance: "Put a rate, repayments or interest-free finance in a finance offer, not a special offer: the law asks for more beside them.",
  link: "Start the link with https://, to a page on your own website, up to 200 characters.",
  picture: "Add its picture again.",
  day: "Choose its last day, from today to 90 days away.",
  years: "Check the year it's for: four numbers, like 2020.",
  prices: "Check the prices it's for: whole dollars, the lower one first.",
  // a finance offer's
  figures: "Leave rates and dollar amounts out of its title: buyers see them right beside it, with the comparison rate.",
  lender: "Choose one of your lenders.",
  businessLender: "That lender only lends to businesses, so its offers are for business buyers.",
  rate: "Enter the interest rate, from 0 to 48% a year.",
  comparison: "Enter your lender's comparison rate, from 0 to 100%.",
  comparisonLow: (is: string, basis: string) => `With that rate and those fees, the comparison rate on ${basis} comes to about ${is}%. Check it with your lender.`,
  basis: "Choose the loan your comparison rate is worked out on.",
  setup: "Enter the set-up fee, up to $2,000, or 0 if there isn't one.",
  monthly: "Enter the monthly fee, up to $50, or 0 if there isn't one.",
  deposit: "A deposit is a whole number from 0 to 50%.",
  term: "Choose how long the loan runs, from 1 to 7 years.",
  balloon: "A final payment is a whole number from 0 to 60% of the loan.",
  conditions: "Its conditions are up to 600 characters.",
  conditionsClaim: "Leave rates and repayments out of its conditions: buyers see this offer's own, with its comparison rate.",
  /** each save is the business's word that it's right: who gave it, and when, is kept with that version of it */
  confirm: "Tick to say it's right first.",
  // one our team took off, and one that's gone
  same: "Put right what our team told you first, then save it.",
  gone: "We couldn't find that offer.",
  // which listing shows which
  pick: "Choose an offer, as usual, or none.",
  picks: "That didn't come through, so try again.",
  yours: "Choose your own open listings. Parts and gear don't have offers.",
} as const;

const tidy = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
/** A longer text: its line breaks kept, at most one empty line, no spaces at either end. */
const tidyLong = (s: unknown) => String(s ?? "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
const lengthOf = (s: string) => [...s].length;
const num = (v: unknown): number | null => {
  const t = String(v ?? "").replace(/[$,%\s]/g, "");
  return /^[0-9]+([.][0-9]+)?$/.test(t) ? Number(t) : null;
};
const cents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
/** A day as it's kept: YYYY-MM-DD, a real one. */
const isDay = (s: unknown) => enquiryDay(String(s ?? "")) !== "";
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** What's wrong with an offer before it's saved, or null: listing_offer_save()'s rules in its order. `today` is the
 *  business's own day; `lenders` its lenders, for a finance offer. */
export function offerProblem(o: OfferForm, today: string, lenders: { id: number; how: string }[] = []): string | null {
  const E = OFFER_ERRORS, L = LISTING_OFFER_LIMITS;
  const name = tidy(o.name), title = tidy(o.title), subtitle = tidy(o.subtitle), body = tidyLong(o.body), conditions = tidyLong(o.conditions);
  const finance = o.kind === "finance";
  if (lengthOf(name) < L.nameMin || lengthOf(name) > L.nameMax) return E.name;
  if (lengthOf(title) < L.titleMin || lengthOf(title) > L.titleMax) return E.title;
  if (subtitle && (lengthOf(subtitle) < L.subtitleMin || lengthOf(subtitle) > L.subtitleMax)) return E.subtitle;
  if (!finance && (lengthOf(body) < L.bodyMin || lengthOf(body) > L.bodyMax)) return E.body;
  if (finance && lengthOf(conditions) > L.conditions) return E.conditions;
  const all = [name, title, subtitle, finance ? conditions : body];
  if (all.some((t) => /[<>]/.test(t))) return E.marks;
  if (all.some((t) => hasContact(t))) return E.contact;
  if (all.some((t) => excludesRights(t))) return E.rights;
  if (!finance && [title, subtitle, body].some((t) => says(FINANCE_TALK, t))) return E.finance;
  if (finance && [title, subtitle].some((t) => new RegExp(TITLE_FIGURES).test(t))) return E.figures;
  if (finance && says(FINANCE_CLAIM, conditions)) return E.conditionsClaim;
  const link = String(o.link ?? "").trim();
  if (link && !serviceLinkOk(link)) return E.link;
  if (!isDay(o.last_day) || o.last_day < today || o.last_day > addDays(today, L.days)) return E.day;
  const year = tidy(o.min_year), low = tidy(o.min_price), high = tidy(o.max_price);
  if (year && !(/^[0-9]{4}$/.test(year) && Number(year) >= 1950 && Number(year) <= Number(today.slice(0, 4)) + 1)) return E.years;
  const whole = (s: string) => { const n = num(s); return n != null && Number.isInteger(n) && n > 0 && n <= 10_000_000 ? n : null; };
  if ((low && whole(low) == null) || (high && whole(high) == null) || (low && high && (whole(low) as number) > (whole(high) as number))) return E.prices;
  if (!finance) return o.confirm === true ? null : E.confirm;
  const lender = lenders.find((l) => l.id === Number(o.lender));
  if (!lender) return E.lender;
  if (lender.how === "business" && !o.business_only) return E.businessLender;
  const rate = num(o.rate);
  if (rate == null || rate > L.rate || !cents(rate)) return E.rate;
  const setup = num(o.setup), monthly = num(o.monthly);
  if (setup == null || setup > L.setup || !cents(setup)) return E.setup;
  if (monthly == null || monthly > L.monthly || !cents(monthly)) return E.monthly;
  if (!o.business_only) {
    const comparison = num(o.comparison);
    if (comparison == null || comparison > 100 || !cents(comparison)) return E.comparison;
    if (!isBasis(o.basis)) return E.basis;
    const least = comparisonFor(rate, setup, monthly, Number(o.basis) as ComparisonBasis);
    if (comparison < least - L.tolerance) return E.comparisonLow(rateText(least), COMPARISON_BASES[Number(o.basis) as ComparisonBasis].words);
  }
  const deposit = num(tidy(o.deposit) || 0), balloon = num(tidy(o.balloon) || 0);
  if (deposit == null || !Number.isInteger(deposit) || deposit > L.deposit) return E.deposit;
  if (!(OFFER_TERMS as readonly number[]).includes(Number(o.term))) return E.term;
  if (balloon == null || !Number.isInteger(balloon) || balloon > L.balloon) return E.balloon;
  return o.confirm === true ? null : E.confirm;
}

/* ---------------------------------------------------------------------------------------------------------------------
 * A business's lenders: checked by our team before its finance offers show
 * ------------------------------------------------------------------------------------------------------------------- */
export interface LenderForm { name: string; licence?: string | null; how: string; own_no?: string | null }
export const LENDER_ERRORS = {
  name: "Enter your lender's name as its licence has it, 2 to 60 characters.",
  licence: "Enter your lender's Australian credit licence number: 5 or 6 digits, on its website and its paperwork.",
  how: "Choose how you're allowed to arrange its loans.",
  ownLicence: "Enter your own Australian credit licence number: 5 or 6 digits.",
  ownRep: "Enter your credit representative number: 5 or 6 digits.",
  twice: "That lender's on your list already.",
  many: "You can have up to 5 lenders at a time. Take one off first.",
  day: "That's a lot of lenders for one day. Try again tomorrow.",
  gone: "That lender isn't on your list.",
} as const;
export function lenderProblem(l: LenderForm): string | null {
  const E = LENDER_ERRORS, name = tidy(l.name);
  if (lengthOf(name) < 2 || lengthOf(name) > 60 || /[<>]/.test(name) || hasContact(name)) return E.name;
  if (!LENDER_HOWS.some((h) => h.key === l.how)) return E.how;
  const digits = (s: unknown) => CREDIT_NUMBER.test(String(s ?? "").replace(/\s/g, ""));
  if (l.how !== "business" && !digits(l.licence)) return E.licence;
  if (l.how === "licence" && !digits(l.own_no)) return E.ownLicence;
  if (l.how === "rep" && !digits(l.own_no)) return E.ownRep;
  return null;
}

/* ---------------------------------------------------------------------------------------------------------------------
 * The sums
 * ------------------------------------------------------------------------------------------------------------------- */
/**
 * The comparison rate a rate and its fees come to on the loan it's worked out on, the way the regulations have it (reg
 * 100): repaid monthly, the monthly fee with each repayment and the set-up fee as it starts; a year's rate to two
 * decimals. A lender's own can be higher (fees we aren't told about), never lower.
 */
export function comparisonFor(rate: number, setup: number, monthly: number, basis: ComparisonBasis): number {
  const { amount, months } = COMPARISON_BASES[basis];
  const r = rate / 1200;
  const pay = (r === 0 ? amount / months : (amount * r) / (1 - Math.pow(1 + r, -months))) + monthly;
  const worth = (i: number) => (i === 0 ? pay * months : (pay * (1 - Math.pow(1 + i, -months))) / i);
  let lo = 0, hi = 1;
  for (let n = 0; n < 60; n++) {
    const mid = (lo + hi) / 2;
    if (worth(mid) > amount - setup) lo = mid; else hi = mid;
  }
  return Math.floor(lo * 120000 + 0.5) / 100;
}

export interface OfferSums { price: number; deposit: number; loan: number; final: number; weeks: number; weekly: number; total: number }
/**
 * What a finance offer comes to on a price: the deposit, the loan (the rest, with the set-up fee added), the final payment
 * (a share of the rest) and what's left repaid weekly with the monthly fee in it, rounded up to the dollar. In all: the
 * deposit, every week and the final payment.
 */
export function offerSums(o: { rate: number; deposit: number; term: number; balloon: number; setup: number; monthly: number }, price: number): OfferSums {
  const deposit = Math.floor((price * o.deposit) / 100 + 0.5), rest = price - deposit;
  const loan = Math.floor((rest + o.setup) * 100 + 0.5) / 100, final = Math.floor((rest * o.balloon) / 100 + 0.5);
  const weeks = Math.floor((o.term / 12) * 52 + 0.5);
  const weekly = Math.ceil(repayment(loan, o.rate, o.term, "weekly", final) + (o.monthly * 12) / 52 - 1e-6);
  return { price, deposit, loan, final, weeks, weekly, total: deposit + weekly * weeks + final };
}

/** Whether an offer is for something built then and priced so (listing_offer_fits()): finance never on a small price. */
export function offerFits(o: { kind: string; min_year?: number | null; min_price?: number | null; max_price?: number | null }, lot: { year?: number | null; price?: number | null }): boolean {
  return (o.min_year == null || (lot.year != null && lot.year >= o.min_year)) && (o.min_price == null || (lot.price != null && lot.price >= o.min_price))
    && (o.max_price == null || (lot.price != null && lot.price <= o.max_price)) && (o.kind !== "finance" || (lot.price != null && lot.price >= LISTING_OFFER_LIMITS.least));
}

/* ---------------------------------------------------------------------------------------------------------------------
 * How buyers see one
 * ------------------------------------------------------------------------------------------------------------------- */
/** What's beside the offer: whose it is, whose clock, whether buyers can email about it, and which price it's on. */
export interface OfferContext { store: string; state: string | null; ask: boolean; on: "asking" | "buy" | "now" }
export interface SpecialOffer { title: string; subtitle: string | null; body: string; link: string | null; last_day: string; picture?: string | null }
export interface FinanceOffer {
  title: string; subtitle: string | null; link: string | null; last_day: string; conditions: string | null; business_only: boolean;
  rate: number; comparison: number | null; basis: number | null; secured: boolean; deposit: number; term: number; balloon: number; setup: number; monthly: number;
  lender: { name: string; licence: string | null; how: string; own_no: string | null }; sums: OfferSums;
}
export interface OfferRow { label: string; value: string }
export interface OfferLink { label: string; href: string }
export interface OfferAsk { label: string; text: string }
export interface SpecialOfferView {
  tag: string; title: string; subtitle: string | null; see: string; body: string; until: string; foot: string; link: OfferLink | null; ask: OfferAsk | null;
  picture: string | null;
}
export interface FinanceOfferView {
  tag: string; title: string; subtitle: string | null; figures: OfferRow[]; note: string; see: string; about: string; rows: OfferRow[]; conditions: string | null;
  /** "Ask about finance", which opens a finance enquiry, while the business can be emailed about it */
  who: string[]; until: string; link: OfferLink | null; ask: string | null; compare: string;
}
/** A listing's offers as the API gives them (GET /api/lots/{id}'s offers), or null when it has none showing. */
export interface ListingOffers { special: SpecialOfferView | null; finance: FinanceOfferView | null }

/** The sentences, with blanks ({store}, {day}, {city}…) the API and the dealer's preview fill in the same way. */
export const OFFER_VIEW = {
  special: "Special offer",
  see: "See the offer ›",
  until: "On until the end of {day} ({city} time).",
  foot: "Offered by {store}, which has to honour it for anyone who buys this while it's on. Ask for it in writing before you pay.",
  visit: "See it on their website ›",
  ask: "Ask about this offer",
  askText: "Hi, I'd like to know more about your offer: {title}.",
  finance: "Finance from {store}",
  repay: "Repayments",
  week: "{amount} a week*",
  rate: "Interest rate",
  pa: "{rate}% p.a.",
  comparison: "Comparison rate",
  comparisonPa: "{rate}% p.a.*",
  who: "Who it's for",
  business: "Businesses",
  // the note under the figures: what they're worked out on, the comparison rate's example and warning, the fees, the lender
  estimate: "*An estimate, not an offer of credit.",
  estimateBusiness: "*An estimate, not an offer of credit. For business use, by a buyer with an ABN.",
  onAsking: "the asking price",
  onBuy: "the Buy Now price",
  onNow: "the price now",
  sum: "{week} a week for {years} is on a loan of {loan}: {on} of {price}{less}{plus}, at a fixed {rate}% p.a.{monthly}{final}.",
  less: ", less a deposit of {deposit}",
  plus: ", plus the {setup} set-up fee",
  monthlyIn: ", with the {monthly} monthly fee in it",
  finalToo: ", and then a final payment of {final}",
  basis: "Comparison rate for {secured} loan of {basis}.",
  secured: "a secured",
  unsecured: "an unsecured",
  fees: "Other fees and charges are payable in some cases, such as a late payment.",
  decides: "{lender} decides who it lends to.",
  licensed: "{lender}, Australian credit licence {licence}, decides who it lends to.",
  seeFinance: "About this finance ›",
  about: "About this finance",
  rowPrice: "Price",
  rowPriceValue: "{price} ({on})",
  rowDeposit: "Deposit",
  rowDepositValue: "{deposit} ({pct}%)",
  rowSetup: "Set-up fee",
  rowSetupValue: "{setup}, added to the loan",
  rowLoan: "Loan",
  rowTerm: "For",
  rowTermValue: "{years}, repaid weekly",
  rowRate: "{rate}% p.a., fixed",
  rowComparison: "{rate}% p.a., for {secured} loan of {basis}",
  rowMonthly: "Monthly fee",
  rowMonthlyValue: "{monthly}, in the weekly amount",
  rowFinal: "Final payment",
  rowFinalValue: "{final}, after the last week",
  rowTotal: "In all",
  rowTotalValue: "{total}, with the deposit",
  rowLender: "Lender",
  rowLenderValue: "{lender}, Australian credit licence {licence}",
  exempt: "{store} can help you apply. It isn't the lender.",
  licence: "{store} arranges it under its own Australian credit licence, {own}. It isn't the lender.",
  rep: "{store} arranges it as a credit representative, number {own}. It isn't the lender.",
  lends: "{store} can help you apply. It isn't the lender, and this is for business use only.",
  notUs: "Tyrebiter isn't the lender or a broker: we don't arrange this loan, recommend it or get paid for it. Compare it with others before you sign.",
  apply: "Apply on their website ›",
  askFinance: "Ask about finance",
  compare: "Compare other lenders",
  year: "1 year",
  years: "{n} years",
} as const;

export const fillOfferWords = (s: string, v: Record<string, string>) => s.replace(/\{([a-z]+)\}/g, (m, k: string) => (Object.hasOwn(v, k) ? v[k] : m));
/** A rate as it's written: up to two decimals, none it doesn't need ("7.99", "8.5", "0"). */
export const rateText = (n: number) => String(Math.round(n * 100) / 100);
const yearsText = (months: number) => (months === 12 ? OFFER_VIEW.year : fillOfferWords(OFFER_VIEW.years, { n: String(months / 12) }));
const onText = (on: OfferContext["on"]) => (on === "asking" ? OFFER_VIEW.onAsking : on === "buy" ? OFFER_VIEW.onBuy : OFFER_VIEW.onNow);
const untilText = (day: string, state: string | null) => fillOfferWords(OFFER_VIEW.until, { day: enquiryDay(day), city: zoneCity(state) });

export function specialView(o: SpecialOffer, c: OfferContext): SpecialOfferView {
  const W = OFFER_VIEW;
  return {
    tag: W.special, title: o.title, subtitle: o.subtitle || null, see: W.see, body: o.body, until: untilText(o.last_day, c.state),
    foot: fillOfferWords(W.foot, { store: c.store }), link: o.link ? { label: W.visit, href: o.link } : null,
    ask: c.ask ? { label: W.ask, text: fillOfferWords(W.askText, { title: o.title }) } : null, picture: o.picture || null,
  };
}

export function financeView(o: FinanceOffer, c: OfferContext): FinanceOfferView {
  const W = OFFER_VIEW, s = o.sums, consumer = !o.business_only && o.comparison != null && isBasis(o.basis);
  const basis = consumer ? COMPARISON_BASES[Number(o.basis) as ComparisonBasis].words : "";
  const v: Record<string, string> = {
    store: c.store, lender: o.lender.name, licence: o.lender.licence ?? "", own: o.lender.own_no ?? "", on: onText(c.on), price: money(s.price),
    deposit: money(s.deposit), pct: String(o.deposit), setup: moneyAuto(o.setup), monthly: moneyAuto(o.monthly), loan: moneyAuto(s.loan), final: money(s.final),
    week: money(s.weekly), total: money(s.total), years: yearsText(o.term), rate: rateText(o.rate), basis, secured: o.secured ? W.secured : W.unsecured,
  };
  const put = (t: string, more: Record<string, string> = {}) => fillOfferWords(t, { ...v, ...more });
  const licensed = !!o.lender.licence;
  const note = [
    consumer ? W.estimate : W.estimateBusiness,
    put(W.sum, { less: s.deposit > 0 ? put(W.less) : "", plus: o.setup > 0 ? put(W.plus) : "", monthly: o.monthly > 0 ? put(W.monthlyIn) : "", final: s.final > 0 ? put(W.finalToo) : "" }),
    ...(consumer ? [put(W.basis), COMPARISON_WARNING] : []),
    W.fees, put(licensed ? W.licensed : W.decides),
  ].join(" ");
  const rows: OfferRow[] = [{ label: W.rowPrice, value: put(W.rowPriceValue) }];
  if (s.deposit > 0) rows.push({ label: W.rowDeposit, value: put(W.rowDepositValue) });
  if (o.setup > 0) rows.push({ label: W.rowSetup, value: put(W.rowSetupValue) });
  rows.push({ label: W.rowLoan, value: v.loan }, { label: W.rowTerm, value: put(W.rowTermValue) }, { label: W.rate, value: put(W.rowRate) });
  if (consumer) rows.push({ label: W.comparison, value: put(W.rowComparison, { rate: rateText(o.comparison as number) }) });
  if (o.monthly > 0) rows.push({ label: W.rowMonthly, value: put(W.rowMonthlyValue) });
  if (s.final > 0) rows.push({ label: W.rowFinal, value: put(W.rowFinalValue) });
  rows.push({ label: W.rowTotal, value: put(W.rowTotalValue) }, { label: W.rowLender, value: licensed ? put(W.rowLenderValue) : o.lender.name });
  const how = o.lender.how === "licence" ? W.licence : o.lender.how === "rep" ? W.rep : o.lender.how === "business" ? W.lends : W.exempt;
  return {
    tag: put(W.finance), title: o.title, subtitle: o.subtitle || null,
    figures: [
      { label: W.repay, value: fillOfferWords(W.week, { amount: money(s.weekly) }) },
      { label: W.rate, value: put(W.pa) },
      consumer ? { label: W.comparison, value: put(W.comparisonPa, { rate: rateText(o.comparison as number) }) } : { label: W.who, value: W.business },
    ],
    note, see: W.seeFinance, about: W.about, rows, conditions: o.conditions || null, who: [put(how), W.notUs], until: untilText(o.last_day, c.state),
    link: o.link ? { label: W.apply, href: o.link } : null, ask: c.ask ? W.askFinance : null, compare: W.compare,
  };
}

/** What buyers would see of one that's still being made (the dealer's preview), or null until there's enough of it to draw:
 *  a finance offer's rate, fees and (but for business buyers) comparison rate, all of them. */
export function draftSpecial(o: OfferForm, c: OfferContext, picture: string | null): SpecialOfferView | null {
  const title = tidy(o.title), body = tidyLong(o.body);
  return title && body && isDay(o.last_day) ? specialView({ title, subtitle: tidy(o.subtitle) || null, body, link: String(o.link ?? "").trim() || null, last_day: o.last_day, picture }, c) : null;
}
export function draftFinance(o: OfferForm, c: OfferContext, lender: FinanceOffer["lender"] | null | undefined, price: number): FinanceOfferView | null {
  const L = LISTING_OFFER_LIMITS, title = tidy(o.title), rate = num(o.rate), setup = num(o.setup), monthly = num(o.monthly), comparison = o.business_only ? null : num(o.comparison);
  const deposit = num(tidy(o.deposit) || 0), balloon = num(tidy(o.balloon) || 0), term = Number(o.term);
  if (!title || !lender || !isDay(o.last_day) || rate == null || rate > L.rate || setup == null || setup > L.setup || monthly == null || monthly > L.monthly || (!o.business_only && (comparison == null || !isBasis(o.basis)))
    || deposit == null || deposit > L.deposit || balloon == null || balloon > L.balloon || !(OFFER_TERMS as readonly number[]).includes(term)) return null;
  const figures = { rate, deposit: Math.round(deposit), term, balloon: Math.round(balloon), setup, monthly };
  return financeView({ ...figures, title, subtitle: tidy(o.subtitle) || null, link: String(o.link ?? "").trim() || null, last_day: o.last_day, conditions: tidyLong(o.conditions) || null, business_only: !!o.business_only,
    comparison, basis: o.business_only ? null : Number(o.basis), secured: !!o.secured, lender, sums: offerSums(figures, price) }, c);
}
/** The comparison rate this rate and these fees come to, once they're typed in, or null. */
export function draftComparison(o: OfferForm): number | null {
  const L = LISTING_OFFER_LIMITS, rate = num(o.rate), setup = num(o.setup), monthly = num(o.monthly);
  return rate == null || rate > L.rate || setup == null || setup > L.setup || monthly == null || monthly > L.monthly || !isBasis(o.basis) ? null : comparisonFor(rate, setup, monthly, Number(o.basis) as ComparisonBasis);
}
/** The price a preview's worked out on: the middle one of the listings it's for, else one it could be for. */
export function draftPrice(o: OfferForm, listings: { year: number | null; price: number | null }[]): number {
  const n = (v: unknown) => num(v), f = { kind: o.kind, min_year: n(o.min_year), min_price: n(o.min_price), max_price: n(o.max_price) };
  const prices = listings.filter((l) => offerFits(f, l)).map((l) => l.price as number).filter((p) => p > 0).sort((a, b) => a - b);
  return prices.length ? prices[Math.floor((prices.length - 1) / 2)] : Math.max(f.min_price ?? 0, Math.min(f.max_price ?? 30000, 30000), LISTING_OFFER_LIMITS.least);
}
/** The loan a new offer's comparison rate starts on: the one nearest to what the business sells. */
export const basisFor = (listings: { price: number | null }[]): ComparisonBasis => {
  const prices = listings.map((l) => l.price ?? 0).filter((p) => p >= LISTING_OFFER_LIMITS.least).sort((a, b) => a - b);
  return prices.length && prices[Math.floor((prices.length - 1) / 2)] < 20000 ? 10000 : 30000;
};

/* ---------------------------------------------------------------------------------------------------------------------
 * The dealer dashboard's page
 * ------------------------------------------------------------------------------------------------------------------- */
/** Where an offer's up to (listing_offer_state()): showing, waiting for our team to check its lender, without one (it's off
 *  the business's list), over, or taken off by our team. */
export type OfferState = "on" | "waiting" | "lender" | "ended" | "off";
export interface DealerOffer extends Omit<OfferForm, "last_day"> {
  id: number; last_day: string; state: OfferState; why: string | null; picture_url: string | null; auto: boolean; showing: number; saved_at: string; by: string | null;
}
export interface DealerLender {
  id: number; name: string; licence: string | null; how: string; own_no: string | null; status: "asked" | "approved" | "declined" | "removed"; why: string | null;
  ours: boolean; asked_at: string; checked_at: string | null; ended_at: string | null;
}
/** A listing's own choice of each: "usual" (whichever offer is on every listing), "none", or one offer; and what shows. */
export interface OfferPick { pick: number | "usual" | "none"; shows: number | null }
export interface OfferListing {
  id: number; title: string; status: string; price: number | null; year: number | null; stock_ref: string | null; cover_url: string | null; special: OfferPick; finance: OfferPick;
}
export interface ListingOffersData {
  store: { name: string; slug: string; live: boolean; state: string | null; colour: string | null }; plan: string; levels: string[]; on: boolean; today: string; role: string;
  offers: DealerOffer[]; lenders: DealerLender[]; listings: OfferListing[];
}

export const LISTING_OFFERS_PAGE = {
  title: "Special and finance offers",
  lede: "Put something extra, or your own finance, on your listings. Buyers see it beside the price, open it for the details, and ask you about it from there.",
  notLive: "Your store isn't on show, so your offers aren't either. You can get them ready now.",
  noPackage: "Special offers and finance offers come with a Premium or Ultimate dealer package. You can get them ready now.",
  changePackage: "Change your package",
  special: "Special offers",
  specialLede: "Something extra for whoever buys it while the offer's on, like a towbar, a first service or a longer warranty. Up to 3 at a time, one on each listing.",
  specialNone: "No special offers yet.",
  specialAdd: "Make a special offer",
  finance: "Finance offers",
  financeLede: "A loan from one of your lenders, with what it comes to a week on each listing's price. Up to 3 at a time, one on each listing.",
  financeNone: "No finance offers yet.",
  financeAdd: "Make a finance offer",
  financeFirst: "Add the lender first: our team checks its credit licence before its offers show.",
  states: { on: "Showing", waiting: "Waiting for us to check the lender", lender: "Not showing", ended: "Ended", off: "Taken off by our team" } as Record<OfferState, string>,
  ready: "Ready",
  noLender: "Its lender isn't on your list any more. Choose another and save it to show it again.",
  onNone: "Not on any listing yet",
  showing: (n: number) => (n === 1 ? "On 1 listing" : `On ${n} listings`),
  everywhere: "On every listing it's for",
  until: (day: string) => `Until the end of ${day}`,
  endedOn: (day: string) => `It ended on ${day}. Check it's still right, then choose a new last day.`,
  why: (why: string) => `Our team took it off: ${String(why ?? "").trim().replace(/[.!? ]+$/, "")}. Put that right and save it, and it goes back on.`,
  edit: "Change",
  remove: "Take away",
  removeAsk: "Take this offer away? It comes off every listing straight away.",
  removeYes: "Yes, take it away",
  keep: "Keep it",
  // the form
  makeSpecial: "Your special offer",
  makeFinance: "Your finance offer",
  name: "Your name for it",
  nameHint: "Only your team sees it.",
  titleLabel: "Title",
  titleHintSpecial: "What buyers see on the listing, like: Free towbar, fitted",
  titleHintFinance: "What buyers see on the listing, like: Low-rate finance on late models. The rate and repayments go beside it.",
  subtitle: "Second line (optional)",
  body: "What buyers get",
  bodyHint: "Say exactly what's included, and anything they have to do for it. Say anything written on its picture too: not everyone can see it.",
  picture: "Picture (optional)",
  pictureHint: "At least 640 pixels across, and wider than it's tall. No phone numbers or web addresses on it.",
  pictureAdd: "Add a picture",
  pictureChange: "Change the picture",
  pictureRemove: "Take the picture off",
  uploading: "Uploading…",
  link: "Page on your website (optional)",
  linkApply: "Where buyers apply (optional)",
  linkHint: "Starts with https://",
  last: "Last day",
  lastHint: "Up to 90 days away. We remind you 3 days before, so you can check it's still right and keep it going.",
  only: "Which listings it's for",
  minYear: "Built from (optional)",
  minPrice: "Priced from (optional)",
  maxPrice: "Priced up to (optional)",
  auto: "Put it on every listing it's for",
  autoHint: "New ones too. You can still choose another, or none, for any listing below.",
  autoSwap: (name: string) => `It takes over from "${name}" on listings that haven't chosen one.`,
  lender: "Lender",
  lenderWaiting: "(we're checking it)",
  businessOnly: "For businesses only (a buyer with an ABN)",
  businessOnlyHint: "Consumer finance needs a comparison rate. Finance for businesses doesn't, and says who it's for.",
  rate: "Interest rate, % a year",
  rateHint: "The fixed rate most of your buyers would get, not just the lowest.",
  comparison: "Comparison rate, % a year",
  comparisonHint: (is: string) => `Your lender's own. From this rate and these fees, we make it about ${is}%.`,
  comparisonBlank: "Your lender's own figure.",
  basis: "Worked out on",
  basisHint: "A loan of the size and time nearest to what this lender usually lends for what you sell.",
  secured: "The loan is secured by what they're buying",
  setup: "Set-up fee, $",
  monthly: "Monthly fee, $",
  deposit: "Deposit, %",
  term: "For how long",
  years: (n: number) => (n === 1 ? "1 year" : `${n} years`),
  balloon: "Final payment, % of the loan",
  conditions: "Conditions (optional)",
  conditionsHint: "Your lender's own, like: Approved applicants only. New vehicles only. No other rates in here.",
  confirmSpecial: "It's true, I can give it to every buyer who's entitled to it while it's on, and I'll take it off if that changes.",
  confirmed: "Is it right?",
  confirmFinance: "My lender offers this now and is happy for me to advertise it, these are its rate, comparison rate and fees, and I'll take it off as soon as any of them changes.",
  preview: "What buyers see",
  previewOn: (price: string) => `On something priced ${price}`,
  previewFill: "Fill in the rest to see it.",
  save: "Save it",
  saving: "Saving…",
  saved: "Saved. Listings show it within a minute.",
  savedWaiting: "Saved. It shows once we've checked your lender, usually within 2 business days.",
  savedLater: "Saved, ready for when your store's on show with a package that includes offers.",
  cancel: "Cancel",
  // lenders
  lenders: "Your lenders",
  lendersLede: "Our team checks each one on ASIC's register before its finance offers show, usually within 2 business days.",
  lendersNone: "No lenders yet.",
  lenderAdd: "Add a lender",
  lenderName: "Lender's name",
  lenderLicence: "Its Australian credit licence number",
  lenderHow: "How you arrange its loans",
  ownLicence: "Your Australian credit licence number",
  ownRep: "Your credit representative number",
  lenderAsk: "Send it to be checked",
  lenderStatus: { asked: "We're checking it", approved: "Checked", declined: "Not added", removed: "Taken off" } as Record<string, string>,
  lenderWhy: (why: string) => `Our team: ${String(why ?? "").trim()}`,
  lenderLine: (l: { licence: string | null }) => (l.licence ? `Australian credit licence ${l.licence}` : "Lends to businesses only"),
  lenderOff: "Take off",
  lenderOffAsk: "Take this lender off? Its finance offers stop showing straight away.",
  lenderOffYes: "Yes, take it off",
  // which listings show which
  listings: "Which listings show them",
  listingsLede: "Each one shows the offer that's on every listing, unless you choose another here. Parts and gear don't have offers.",
  listingsNone: "No listings yet.",
  find: "Find by title, stock number or listing number",
  usual: (name: string | null) => (name ? `As usual (${name})` : "As usual (none)"),
  none: "None",
  specialHead: "Special offer",
  financeHead: "Finance offer",
  notFor: "Not for this one: check its year or price.",
  usualNotFor: "That one isn't for this listing (its year or price), so it shows none.",
  stock: (ref: string) => `Stock number ${ref}`,
  number: (id: number) => `Listing ${id}`,
  notLiveYet: "Not live yet",
  more: "Show more",
  many: (n: number) => (n === 1 ? "1 listing" : `${n} listings`),
  rules: [
    "Everything in an offer has to be true, and you have to honour it for anyone who buys while it's on.",
    "No competitions or prize draws: they can need a permit.",
    "Finance is only for lenders you're allowed to arrange loans with. Their rate, comparison rate and fees have to be right every day it shows.",
    "We may take an offer off if it breaks the rules, and we tell you why.",
  ],
  loading: "Getting your offers…",
  failed: "Your offers didn't load.",
  again: "Try again",
} as const;

/** A picture for a special offer: at least 640 across, wider than it's tall, and no wider than three times its height. */
export const OFFER_PICTURE_SIZE = { width: 640, times: 3 } as const;
export const offerPictureOk = (width: number, height: number) => width >= OFFER_PICTURE_SIZE.width && width >= height && width <= height * OFFER_PICTURE_SIZE.times;
export const OFFER_PICTURE = "Use a picture at least 640 pixels across, wider than it's tall, and no more than three times as wide.";

/** How our team sees them: Admin → Stores (staff's words). */
export const LISTING_OFFERS_STAFF = {
  lenders: (n: number) => `Lenders to check (${n})`,
  lendersNone: "No lenders to check.",
  lendersLede: "Look the lender up on ASIC's professional registers (Credit Licensee): its name and number have to match and its licence be current. With their own licence or representative number, look that up too. A lender to businesses only has no licence: check it's a real company on the ABN register.",
  lender: (l: { name: string; licence: string | null }) => (l.licence ? `${l.name}, Australian credit licence ${l.licence}` : `${l.name}, lends to businesses only`),
  how: (how: string, own: string | null) =>
    how === "licence" ? `Arranged under their own Australian credit licence ${own ?? ""}.` : how === "rep" ? `Arranged as credit representative ${own ?? ""}.`
      : how === "business" ? "For business buyers only." : "They help buyers apply, without a licence of their own (the exemption for a business selling its own goods).",
  // where a lender's up to
  asked: (when: string) => `waiting to be checked (asked ${when})`,
  approved: (when: string, again: string) => `checked ${when}, check again by ${again}`,
  declined: (when: string, why: string) => `not added ${when}: ${why}`,
  removed: (when: string, why: string | null) => (why ? `taken off by us ${when}: ${why}` : `taken off by the business ${when}`),
  note: (note: string) => `How it was checked: ${note}`,
  approve: "Approve",
  approveWhy: "How you checked it (staff only)",
  decline: "Decline",
  declineWhy: "Why (its owner sees this)",
  confirm: "Still right",
  confirmWhy: "How you checked it again (staff only)",
  remove: "Take the lender off",
  removeWhy: "Why (its owner sees this)",
  kinds: { special: "Special offer", finance: "Finance offer" } as Record<ListingOfferKind, string>,
  until: (day: string) => `until the end of ${day}`,
  everywhere: "on every listing it's for",
  open: "What it says",
  link: "Its page",
  picture: "Its picture",
  off: "Take the offer off",
  offWhy: "Why (its owner sees this)",
  state: { on: "Showing", waiting: "Waiting on its lender", lender: "Without a lender", ended: "Ended", off: "Taken off" } as Record<OfferState, string>,
  notOn: "Its store isn't on show with a package that includes them, so none show.",
  finance: (rate: string, comparison: string | null) => (comparison ? `${rate}% p.a., comparison rate ${comparison}% p.a.` : `${rate}% p.a., for businesses only`),
  saves: (n: number) => (n === 1 ? "Saved once" : `Saved ${n} times`),
} as const;
