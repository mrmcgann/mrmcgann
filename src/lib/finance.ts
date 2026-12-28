// Repayment maths for the finance calculator and the "Est. $X/wk" line on listings.
// Shared by the website and the app, so keep it free of Next- or Node-only imports.
import type { FinanceSettings, Partner } from "./types";
import { money } from "./format.ts";

export type Frequency = "weekly" | "fortnightly" | "monthly";
export const PERIODS: Record<Frequency, number> = { weekly: 52, fortnightly: 26, monthly: 12 };
export const FREQ_LABEL: Record<Frequency, string> = { weekly: "week", fortnightly: "fortnight", monthly: "month" };
/** The finance page's choices: loan terms in years, balloon payments as a share of the loan, and how often to repay. */
export const FINANCE_TERMS = [1, 2, 3, 4, 5, 6, 7];
export const FINANCE_BALLOONS = [0, 10, 20, 30, 40];
export const FINANCE_FREQS: Frequency[] = ["weekly", "fortnightly", "monthly"];

/** Repayment per period for a loan with an optional balloon (final lump sum). Rate is % p.a. */
export function repayment(amount: number, ratePct: number, months: number, freq: Frequency = "weekly", balloon = 0): number {
  const n = Math.max(1, Math.round((months / 12) * PERIODS[freq]));
  const L = Math.max(0, amount), B = Math.min(Math.max(0, balloon), L);
  if (L === 0) return 0;
  const r = ratePct / 100 / PERIODS[freq];
  if (r === 0) return (L - B) / n;
  const f = Math.pow(1 + r, n);
  return ((L - B / f) * r) / (1 - 1 / f);
}

export interface LoanResult { perPeriod: number; periods: number; totalPaid: number; totalInterest: number; fees: number }
/** Totals including the partner's establishment and monthly fees. */
export function loan(amount: number, ratePct: number, months: number, freq: Frequency, balloon = 0, estFee = 0, monthlyFee = 0): LoanResult {
  const periods = Math.max(1, Math.round((months / 12) * PERIODS[freq]));
  const perPeriod = repayment(amount, ratePct, months, freq, balloon);
  const fees = (estFee || 0) + (monthlyFee || 0) * months;
  const totalPaid = perPeriod * periods + Math.min(balloon, amount) + fees;
  return { perPeriod, periods, totalPaid, totalInterest: Math.max(0, totalPaid - amount - fees), fees };
}

/** The finance partner whose advertised rate a listing estimate is based on (lowest "from" rate). */
export function estimatePartner(partners: Partner[], amount: number): Partner | null {
  const ok = partners.filter((p) => p.kind === "finance" && p.active && p.rate_from != null && p.comparison_rate != null
    && (p.min_amount == null || amount >= p.min_amount) && (p.max_amount == null || amount <= p.max_amount));
  return ok.sort((a, b) => (a.rate_from as number) - (b.rate_from as number))[0] || null;
}

/** "Est. $X/wk" for a listing, or null when it shouldn't show (no partner, too cheap, switched off).
 *  `price` should be the all-in price (bid plus premium, GST and fees). The estimate uses the lowest
 *  advertised rate among the lenders we compare, without naming or recommending one. */
export function listingEstimate(price: number, partners: Partner[], s: FinanceSettings = {}) {
  if (s.show_on_listings === false || !price || price < (s.min_price ?? 3000)) return null;
  const amount = Math.round(price * (1 - (s.deposit_pct ?? 0) / 100));
  const p = estimatePartner(partners, amount);
  if (!p || !p.comparison_basis) return null;
  const months = s.term_months ?? 60;
  return { weekly: repayment(amount, p.rate_from as number, months, "weekly"), amount, months, rate: p.rate_from as number, comparison: p.comparison_rate as number, basis: p.comparison_basis, partner: p };
}

/** Fill a partner's referral link template: {amount} {term} {lot} {make} {model} {year} {postcode}, and for one booked from a
 *  listing (migration 160) {suburb} {state} {plate} {listing}. */
export function fillReferral(template: string, v: Record<string, string | number | null | undefined>) {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => encodeURIComponent(Object.hasOwn(v, k) && v[k] != null ? String(v[k]) : ""));
}

/** What a listing shows of itself, for the company someone books an inspection of it with: never who's looking at it. */
export interface ReferralListing { make?: string | null; model?: string | null; year?: number | null; suburb?: string | null; state?: string | null; postcode?: string | null; rego_plate?: string | null; address?: string | null }

/** What /go/[slug] passes to a partner: the listing's and loan's details from the link's query (each checked and trimmed),
 *  filled into the partner's link, a listing's own details where the query leaves them out; and the listing and the page
 *  the click came from, for counting it. */
export function referralTarget(template: string, q: { get(name: string): string | null }, listing?: ReferralListing | null) {
  const n = (k: string, max: number) => { const v = Number(q.get(k)); return Number.isFinite(v) && v > 0 && v <= max ? Math.round(v) : null; };
  const tidy = (v: unknown) => String(v ?? "").replace(/[^\w .-]/g, "").slice(0, 40) || null;
  const s = (k: string) => tidy(q.get(k));
  const lot = n("lot", 1e9), l = listing ?? {};
  const target = fillReferral(template, {
    amount: n("amount", 5e6), term: n("term", 120), lot, make: s("make") ?? tidy(l.make), model: s("model") ?? tidy(l.model), year: n("year", 2100) ?? l.year ?? null,
    postcode: (q.get("postcode") || l.postcode || "").replace(/\D/g, "").slice(0, 4), ref: "tyrebiter",
    suburb: tidy(l.suburb), state: tidy(l.state), plate: tidy(l.rego_plate), listing: l.address ?? null,
  });
  return { lot, source: s("src"), target };
}

// The comparison rate warning, in the short form prescribed by reg 99 of the National Consumer Credit Protection
// Regulations 2010 (Cth) (carried over unchanged from reg 33C of the old Consumer Credit Regulations). It is a
// prescribed form of words: reproduce it exactly, never reword or abbreviate it. It must sit with the rate wherever
// one is advertised, which is why listingEstimate() and the /finance page both carry it. See docs/legal-basis.md s 11.
export const COMPARISON_WARNING = "WARNING: This comparison rate is true only for the examples given and may not include all fees and charges. Different terms, fees or other loan amounts might result in a different comparison rate.";

// Insurance features shown side by side. Facts from each insurer, never a rating or recommendation.
export const INSURANCE_FEATURES: [string, string][] = [
  ["agreed_value", "Agreed or market value"], ["new_car_replacement", "New vehicle replacement"], ["choice_of_repairer", "Choice of repairer"],
  ["hire_car", "Hire vehicle"], ["excess_from", "Basic excess from"], ["monthly_payments", "Pay monthly"], ["roadside", "Roadside assistance"],
];

/** What an inspection partner looks at, as it advertises it (migration 160). */
export const INSPECTION_FEATURES: [string, string][] = [["checks", "What's checked"], ["drive", "Test drive"], ["under", "Underneath"], ["scan", "Fault code scan"], ["paint", "Paint and panels"], ["photos", "Photos"]];

/** What the warranty page compares, as the partner advertises it. */
export const WARRANTY_FEATURES: [string, string][] = [["terms", "Cover terms"], ["roadside", "Roadside assistance"], ["claim_limit", "Claim limit"], ["excess", "Excess"], ["age_limit", "Vehicle limits"]];

/** The finance and insurance box on a listing, both websites': the estimate the listing's answer carries (finance, from
 *  listingEstimate()), always with its comparison rate and the warning, and the ways to compare. */
export const FINANCE_BOX = {
  title: "Before you buy.",
  repayments: "Finance estimate",
  weekly: "Weekly",
  comparisonFrom: "Comparison rate from",
  none: "Work out your repayments and compare lenders before you buy.",
  compare: "Calculate your rate",
  insurance: "Insurance options",
  /** `way` is how an asking price shows (price_type): a dealer's plus GST is worked out on its full price */
  note: (e: { amount: number; months: number; rate: number; basis: string }, buyNow: boolean, asking = false, way: string | null = null) =>
    `*Estimate only, not an offer of credit. ${money(e.amount)} (the ${way === "plus_gst" ? "full price, including GST" : asking ? "asking price" : buyNow ? "Buy Now price" : "current price"}) over ${Math.round(e.months / 12)} years at ${e.rate}% p.a., the lowest advertised rate from the lenders we compare. Comparison rate based on ${e.basis}. ${COMPARISON_WARNING}`,
};
