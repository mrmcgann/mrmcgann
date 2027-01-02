// Risk scores (migration 100): each member's risk, worked out from what's on their account, with the reasons behind it,
// so our team looks at the riskiest first. Stripe Radar scores each card payment the same way (a risk level of normal,
// elevated or highest, with the insights behind it), and the reference site's Trust & Safety team watches card payments and
// members who don't pay. Nothing is decided by it: it puts who to look at first at the top, and a person decides (the
// queue, a member's history, the members list and Balances). Members never see it. Staff words: "listing" and
// "auction", never the agent model's.

import { patternLabel, PATTERN_KIND_KEYS } from "./patternWords.ts";

/** The numbers (risk_limits() in migration 100, held by unit risk): each reason's points by how many times it's there
 *  (the last number for that many or more), the levels, and how far back each kind of reason counts. */
export const RISK_LIMITS = {
  /** elevated from this score, high from this one */
  levels: { elevated: 30, high: 60 },
  /** the score never goes over this */
  max: 99,
  /** a disputed card payment, a sale that fell through or was cancelled, a dispute report, negative feedback: the last year */
  days: 365,
  /** Stripe's rating of a card payment to us: a top-up, a listing fee, a store's month or a monthly invoice (migration 130),
   *  and the cards Stripe blocked a payment of theirs on (migration 147) */
  cardDays: 90,
  /** a cash-out's risks */
  cashoutDays: 30,
  /** a new account */
  newDays: 30,
  points: {
    linked_closed: [40],
    linked_bidder: [35],
    shill_seller: [30],
    bank_changed: [30],
    bid_circle: [25],
    bid_shield: [25],
    /** messages of theirs that read like a scam, waiting for our team (migration 186) */
    scam_messages: [40],
    chargeback: [50],
    card_highest: [40],
    card_elevated: [20],
    /** the cards Stripe blocked a card payment to us on as too risky, each card once (migration 147) */
    card_blocked: [30, 50, 60],
    unpaid: [20, 45],
    not_sent: [15, 30],
    disputes: [15, 30],
    dispute_open: [10],
    negative: [5, 10, 20],
    cashout_card: [20],
    cashout_name: [15],
    new: [10],
  },
} as const;

export type RiskLevel = "normal" | "elevated" | "high";
export type RiskReasonKey = keyof typeof RISK_LIMITS.points;
export const RISK_REASON_KEYS = Object.keys(RISK_LIMITS.points) as RiskReasonKey[];

/** A reason, as member_risk() gives it: how many times it's there, its points, and when (the latest). */
export interface RiskReason { key: string; count: number; points: number; facts?: { at?: string | null; score?: number | null } }
/** A member's risk on a list (the queue, the members list, Balances). */
export interface RiskBrief { score: number; level: RiskLevel }
/** A member's risk on their page (admin_member_risk()). */
export interface MemberRisk extends RiskBrief {
  reasons: RiskReason[];
  high_since?: string | null;
  worked_at?: string | null;
  seen?: { at: string; by: string | null; note: string | null; score: number } | null;
}

/** Each level: its name, and its colour on a chip. */
export const RISK_LEVELS: Record<RiskLevel, { label: string; colour: string }> = {
  normal: { label: "Normal risk", colour: "panel" },
  elevated: { label: "Elevated risk", colour: "sun" },
  high: { label: "High risk", colour: "coral" },
};

/** A reason's points, for how many times it's there (risk_reason()). */
export function riskPoints(key: string, count: number): number {
  if (!Object.hasOwn(RISK_LIMITS.points, key) || !(count >= 1)) return 0;
  const p: readonly number[] = RISK_LIMITS.points[key as RiskReasonKey];
  return p[Math.min(Math.floor(count), p.length) - 1];
}

/** The level for a score. */
export function riskLevel(score: number): RiskLevel {
  return score >= RISK_LIMITS.levels.high ? "high" : score >= RISK_LIMITS.levels.elevated ? "elevated" : "normal";
}

/** The score for some reasons: their points added up, never over the most. */
export function riskScore(reasons: { key: string; count: number }[]): number {
  return Math.min(RISK_LIMITS.max, reasons.reduce((sum, r) => sum + riskPoints(r.key, r.count), 0));
}

const many = (n: number, one: string, more: (n: number) => string) => (n > 1 ? more(n) : one);
const PATTERNS: readonly string[] = PATTERN_KIND_KEYS;

/** A reason in a line ("2 sales that fell through: they didn't pay, pulled out or couldn't be reached"). */
export function riskReasonLine(r: { key: string; count?: number }): string {
  const n = Math.max(1, Math.floor(Number(r.count ?? 1)) || 1);
  if (PATTERNS.includes(r.key)) return `${patternLabel(r.key)}${n > 1 ? ` (${n})` : ""}`;
  switch (r.key) {
    case "shill_seller":
      return many(n, "Someone linked to them bids on their auctions", (k) => `${k} people linked to them bid on their auctions`);
    case "chargeback":
      return many(n, "A card payment disputed with their bank", (k) => `${k} card payments disputed with their bank`);
    case "card_highest":
      return many(n, "A card payment Stripe rated highest risk", (k) => `${k} card payments Stripe rated highest risk`);
    case "card_elevated":
      return many(n, "A card payment Stripe rated elevated risk", (k) => `${k} card payments Stripe rated elevated risk`);
    case "card_blocked":
      return many(n, "Stripe blocked a payment as too risky on a card they tried", (k) => `Stripe blocked payments as too risky on ${k} cards they tried`);
    case "unpaid":
      return many(n, "A sale that fell through: they didn't pay, pulled out or couldn't be reached",
        (k) => `${k} sales that fell through: they didn't pay, pulled out or couldn't be reached`);
    case "not_sent":
      return many(n, "A sale cancelled because they didn't send it in time", (k) => `${k} sales cancelled because they didn't send them in time`);
    case "disputes":
      return many(n, "A dispute report about their sale ended in a refund or a cancelled sale",
        (k) => `${k} dispute reports about their sales ended in a refund or a cancelled sale`);
    case "dispute_open":
      return many(n, "A dispute report about their sale is open", (k) => `${k} dispute reports about their sales are open`);
    case "negative":
      return many(n, "Negative feedback from a member", (k) => `Negative feedback from ${k} members`);
    case "cashout_card":
      return many(n, "A cash-out of money topped up by card", (k) => `${k} cash-outs of money topped up by card`);
    case "cashout_name":
      return many(n, "A cash-out to an account in another name", (k) => `${k} cash-outs to an account in another name`);
    case "new":
      return `An account under ${RISK_LIMITS.newDays} days old`;
    default:
      return "Something else on their account";
  }
}

/** The chip on a list (null: normal, or nothing worked out; `always` shows normal too). */
export function riskChip(risk: Partial<RiskBrief> | null | undefined, always = false): { text: string; level: RiskLevel; colour: string } | null {
  const score = Number(risk?.score ?? 0);
  const level: RiskLevel = risk?.level === "high" || risk?.level === "elevated" || risk?.level === "normal" ? risk.level : riskLevel(score);
  if (level === "normal" && !always) return null;
  return { text: `${RISK_LEVELS[level].label} · ${score}`, level, colour: RISK_LEVELS[level].colour };
}

/** Its reasons in a line, the biggest first (the queue's risk items: "Linked to an account we closed · A new account"). */
export function riskReasonsLine(reasons: unknown, most = 3): string {
  const list = Array.isArray(reasons) ? (reasons as RiskReason[]).filter((r) => r && typeof r.key === "string") : [];
  const lines = list.slice(0, most).map(riskReasonLine);
  return list.length > most ? `${lines.join(" · ")} · ${list.length - most} more` : lines.join(" · ");
}

/** Whether something is about a member whose risk is elevated or high. */
export const atRisk = (risk: Partial<RiskBrief> | null | undefined) => risk?.level === "elevated" || risk?.level === "high";

/** The risk on a member's page (/admin/users/:id), the members list's riskiest, and the queue's. */
export const RISK_PAGE = {
  title: "Risk",
  lead: "Worked out from what's on their account, so the riskiest are looked at first. It never decides anything on its own: our team does.",
  score: (score: number) => `${score} out of ${RISK_LIMITS.max}`,
  none: "Nothing on their account adds to their risk.",
  points: (n: number) => `+${n}`,
  worked: (when: string) => `Worked out ${when}`,
  highSince: (when: string) => `High since ${when}`,
  seen: (who: string | null, when: string, score: number, note: string | null) =>
    `${who ?? "Our team"} said it looks fine at ${score}, ${when}${note ? `: "${note}"` : ""}`,
  seenAction: "Looks fine",
  seenWhy: "What you checked",
  how: "How it's worked out",
  howLines: [
    `Each reason adds points, up to ${RISK_LIMITS.max}: elevated from ${RISK_LIMITS.levels.elevated}, high from ${RISK_LIMITS.levels.high}.`,
    `A pattern counts while it's open; a disputed card payment, a sale that fell through or was cancelled, a dispute report and negative feedback for a year; Stripe's rating of a card payment for ${RISK_LIMITS.cardDays} days, as does a card Stripe blocked a payment on (each card once); a cash-out for ${RISK_LIMITS.cashoutDays} days; a new account for its first ${RISK_LIMITS.newDays}.`,
    "High risk puts a member in the queue, unless a pattern of theirs is there already. Once someone says it looks fine, they come back only if it goes up.",
    "It's worked out again whenever something behind it changes, and every day.",
  ],
  riskiest: "Riskiest members",
  riskiestLead: "Members whose risk is elevated or high now, the highest first (not those we've closed).",
  everyone: "All members",
  noneRisky: "Nobody's risk is elevated or high.",
  riskiestFirst: "Riskiest first",
  riskiestFirstLead: "Only what's about members whose risk is elevated or high, the highest first.",
  queueTitle: (score: number) => `High risk · ${score}`,
};

/**
 * Stripe Radar's rating of a card payment to us (its risk level, and its score with Radar for Fraud Teams: migrations 100
 * and 130), as our team reads it beside the payment on a member's page. Elevated and highest are what to look at.
 */
export const CARD_RATINGS = {
  normal: { label: "normal", look: false },
  elevated: { label: "elevated risk", look: true },
  highest: { label: "highest risk", look: true },
  not_assessed: { label: "not rated", look: false },
  unknown: { label: "not rated", look: false },
} as const;
export type CardRating = keyof typeof CARD_RATINGS;

/** "Stripe rated it elevated risk (score 72)", "Stripe rated it normal", "Stripe didn't rate it", or "" when we don't know. */
export function cardRating(risk: string | null | undefined, score?: number | null): string {
  if (!risk || !Object.hasOwn(CARD_RATINGS, risk)) return "";
  const r = CARD_RATINGS[risk as CardRating];
  if (r.label === "not rated") return "Stripe didn't rate it";
  const s = Number(score);
  return `Stripe rated it ${r.label}${score != null && Number.isFinite(s) ? ` (score ${s})` : ""}`;
}

/** Whether Stripe's rating of a card payment is one to look at (elevated or highest). */
export const cardRatingLook = (risk: string | null | undefined) => !!risk && Object.hasOwn(CARD_RATINGS, risk) && CARD_RATINGS[risk as CardRating].look;
