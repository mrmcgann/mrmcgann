// Patterns (migration 99): linked accounts, shill bidding and payment fraud, for a person to look at, the way the reference site's
// Trust & Safety team works ("our shill bidding tools alerted us"). The database finds them (member_patterns,
// member_links(), cashout_risks()); nothing is blocked or taken down by it. These are the staff pages' words: the queue's,
// a member's history (Admin → Members → a member) and a cash-out's on Balances. Members never see any of it. Staff words:
// "listing" and "auction", never the agent model's.

import { money } from "./format.ts";
import { SCAM_LIMITS, scamSignsLine } from "./scamWords.ts";

/** The numbers (pattern_limits() in migration 99, held by unit patterns). */
export const PATTERN_LIMITS = {
  /** how far back bids and withdrawals are looked at */
  days: 90,
  /** a bidding circle: at least this many of one seller's auctions… */
  circleMin: 3,
  /** …and at least this share of all the auctions they've bid on, with no win */
  circleShare: 0.75,
  /** bid shielding: bids withdrawn on this many of a seller's auctions… */
  shieldMin: 2,
  /** …in their last this many hours (or once, where someone linked to them won) */
  shieldHours: 2,
  /** a cash-out: card top-ups in the days before it */
  cardDays: 30,
  /** a cash-out: an account younger than this */
  newDays: 30,
  /** an address shared by more accounts than this (a depot, a post office) links nobody */
  addressMax: 5,
  /** a pattern someone dealt with goes this many days after */
  keepDays: 730,
} as const;

export type PatternKind = "linked_bidder" | "bid_circle" | "bid_shield" | "linked_closed" | "bank_changed" | "scam_messages";
export const PATTERN_KIND_KEYS: PatternKind[] = ["linked_bidder", "bid_circle", "bid_shield", "linked_closed", "bank_changed", "scam_messages"];

export type LinkKind = "person" | "mobile" | "address" | "bank" | "card" | "device" | "business" | "team";
/** What two members share (identity_keys' kinds, and a business's team), as a chip: never the details themselves. */
export const LINK_KINDS: Record<LinkKind, string> = {
  person: "Name and date of birth",
  mobile: "Mobile",
  address: "Address",
  bank: "Bank account",
  card: "Card",
  device: "Phone",
  business: "ABN",
  team: "Business's team",
};

/** Each pattern: its name, who the other member is to them, and what to look at. */
export const PATTERN_KINDS: Record<PatternKind, { label: string; other: string | null; look: string }> = {
  linked_bidder: {
    label: "Bidding for someone they're linked to",
    other: "Seller",
    look: "People who live or work with a seller can't bid on the seller's auctions (they can still use Buy Now or an asking price). Check how they're linked. If their bids pushed the price up, take them off, and think about closing the account.",
  },
  bid_circle: {
    label: "Bids on one seller's auctions only",
    other: "Seller",
    look: "Several of one seller's auctions, hardly anyone else's, and never a win: what a second account pushing the price up looks like. Check what they share with the seller, and how the bidding went.",
  },
  bid_shield: {
    label: "Bids withdrawn at the last minute",
    other: "Seller",
    look: "A high bid taken back in an auction's last hours scares other bidders off and can leave a friend to win cheaply. Withdrawing is allowed; doing it again and again isn't fair play.",
  },
  linked_closed: {
    label: "Linked to an account we closed",
    other: "Closed account",
    look: "The same person may have come back. Check what they share, and why we closed the other account.",
  },
  bank_changed: {
    label: "A seller's bank account changed",
    other: null,
    look: "Changed while buyers may be paying. Check it was the seller: call the mobile on their account, not a number they give you. If it wasn't them, tell their buyers before they pay.",
  },
  // migration 186 (src/lib/scamWords.ts): what they wrote is on their page, under "Messages that read like a scam"
  scam_messages: {
    label: "Messages that read like a scam",
    other: null,
    look: "Read what they wrote before you decide: it was found by its words alone. If it is a scam, close the account, and write to whoever they'd written to.",
  },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** "Same address and mobile"; "On the same business's team". */
export function linkLine(kinds: unknown): string {
  const list = (Array.isArray(kinds) ? kinds : []).filter((k): k is LinkKind => typeof k === "string" && Object.hasOwn(LINK_KINDS, k));
  const shared = list.filter((k) => k !== "team").map((k) => (k === "business" ? LINK_KINDS[k] : LINK_KINDS[k].toLowerCase()));
  const words = shared.length > 1 ? `${shared.slice(0, -1).join(", ")} and ${shared[shared.length - 1]}` : shared[0] ?? "";
  const team = list.includes("team") ? "on the same business's team" : "";
  const line = [words ? `Same ${words}` : "", team].filter(Boolean).join(" · ");
  return line ? line[0].toUpperCase() + line.slice(1) : "";
}

/** What the database found, in a line. */
export function patternLine(kind: string, facts: unknown): string {
  const f = (facts && typeof facts === "object" ? facts : {}) as Record<string, unknown>;
  switch (kind) {
    case "linked_bidder": {
      const count = num(f.count), live = num(f.live), won = num(f.won);
      return [linkLine(f.kinds), `Bid on ${count === 1 ? "1 of their auctions" : `${count} of their auctions`}${live ? ` (${live} live)` : ""}`,
        won ? `Won ${won}` : null].filter(Boolean).join(" · ");
    }
    case "bid_circle":
      return `Bid on ${num(f.count)} of their auctions, of the ${plural(num(f.total), "auction")} they've bid on in ${PATTERN_LIMITS.days} days, and won none`;
    case "bid_shield": {
      const count = num(f.count);
      return `Withdrew bids in the last hours of ${count === 1 ? "one of their auctions" : `${count} of their auctions`}${f.linked_won === true ? ", won by someone linked to them" : ""}`;
    }
    case "linked_closed":
      return [linkLine(f.kinds), text(f.reason) ? `Closed for: ${text(f.reason)}` : null].filter(Boolean).join(" · ");
    case "bank_changed":
      return `Changed with ${plural(num(f.open), "sale")} waiting for payment and ${plural(num(f.live), "listing")} live`;
    case "scam_messages": {
      const people = num(f.people), reported = num(f.reported);
      return [`Written to ${people === 1 ? "1 person" : `${people} people`} in ${SCAM_LIMITS.days} days`, reported ? `Reported by ${reported}` : null, scamSignsLine(f.signs)].filter(Boolean).join(" · ");
    }
    default:
      return "";
  }
}

/** A pattern's name (or "A pattern", for one this page doesn't know). */
export const patternLabel = (kind: unknown): string =>
  typeof kind === "string" && Object.hasOwn(PATTERN_KINDS, kind) ? PATTERN_KINDS[kind as PatternKind].label : "A pattern";

/** What to look at before paying a cash-out (cashout_risks()). */
export interface CashoutRisk { key: string; amount?: number; count?: number }
export function riskLine(r: CashoutRisk): string {
  switch (r.key) {
    case "card": return `Topped up ${money(num(r.amount), true)} by card in the ${PATTERN_LIMITS.cardDays} days before`;
    case "name": return "The bank account isn't in their name";
    case "linked": return num(r.count) > 1 ? `${num(r.count)} other members use this bank account` : "Another member uses this bank account";
    case "new": return `Their account is under ${PATTERN_LIMITS.newDays} days old`;
    case "first": return "Their first cash-out to this account";
    case "patterns": return num(r.count) > 1 ? `${num(r.count)} patterns waiting on our team` : "A pattern waiting on our team";
    default: return "";
  }
}
/** "3 things to look at first" (null: nothing). */
export function riskSummary(risks: unknown): string | null {
  const n = Array.isArray(risks) ? risks.length : 0;
  return n ? (n === 1 ? "1 thing to look at first" : `${n} things to look at first`) : null;
}

/** A cash-out held while we look into it (Balances, and the queue). */
export const CASHOUT_WORDS = {
  look: "Look at first",
  hold: "Hold it",
  holdWhy: "Why: the member is told",
  held: (when: string, why: string) => `Held ${when}: ${why}`,
  heldLine: (why: string | null) => (why ? `Held: ${why}` : "Held"),
  heldTag: "Held",
};

/** A member's history (/admin/users/:id = GET /api/admin/members/{id}: admin_member()). */
export const MEMBER_PAGE = {
  title: "Member",
  back: "All members",
  notFound: "No member has that link.",
  joined: (when: string) => `Joined ${when}`,
  memberName: (name: string | null) => (name ? `Member name ${name}` : "No member name yet"),
  noMobile: "No mobile",
  notChecked: "(not checked)",
  noBid: "no bid that counts now",
  authenticated: (when: string | null) => (when ? `Authenticated ${when}` : "Not authenticated"),
  balance: (amount: string) => `Balance ${amount}`,
  business: (name: string | null) => (name ? `Business member: ${name}` : "Business member"),
  closed: (reason: string | null) => `Account closed${reason ? `: ${reason}` : ""}`,
  banned: "Banned: an account opened with the same details is closed too.",
  deleted: "They deleted their account.",
  links: "Linked accounts",
  linksLead: "Members who share something with them: what, never the details themselves.",
  noLinks: "Nobody shares anything with them.",
  linkedSince: (when: string) => `Since ${when}`,
  patterns: "Patterns",
  noPatterns: "Nothing's been found.",
  aboutThem: "About them",
  aboutOther: (name: string) => `About ${name}, with them`,
  other: (role: string, name: string) => `${role}: ${name}`,
  found: (when: string) => `Found ${when}`,
  reopened: "Found again after someone said it looked fine",
  cleared: (who: string | null, when: string, note: string | null) => `${who ?? "Our team"} said it looks fine, ${when}${note ? `: "${note}"` : ""}`,
  clear: "Looks fine",
  clearWhy: "What you checked",
  removeBids: "Take their bids off",
  removeWhy: "Why: they're told",
  listings: "Listings",
  bids: "Bids",
  purchases: "Purchases",
  sales: "Sales",
  topups: "Top-ups",
  cashouts: "Cash-outs",
  /** their card payments to us, each with its card and Stripe's rating (migration 130: admin_member_cards()) */
  cardPayments: "Card payments",
  cardPaymentsLead: "The cards they've paid us with, newest first: top-ups, listing fees, their store and their monthly invoices, each with how Stripe's fraud checks rated the payment. Accounts that pay with one card are linked.",
  /** the cards they've saved to pay with (migration 132: admin_member_saved_cards()) */
  savedCards: "Saved cards",
  savedCardsLead: "The cards they've saved to pay our fees with, newest first: each by its brand, last four digits and expiry (Stripe keeps the card). Accounts that save one card are linked.",
  savedOn: (added: string, used: string | null) => used ? `saved ${added}, last used ${used}` : `saved ${added}, not used yet`,
  /** card payments to us Stripe's fraud checks blocked as too risky, each with the card tried (migration 147: admin_member_card_blocks()) */
  cardBlocks: "Card payments Stripe blocked",
  cardBlocksLead: "Payments to us that Stripe's fraud checks blocked as too risky, newest first: what each was for, the card tried and why. Nothing was charged, and they weren't told why. Accounts a card is tried on are linked.",
  /** why Stripe blocked one: Radar's default rule (the highest risk, with its score where Stripe gives one) or one of its rules */
  blockedWhy: (reason: string, score?: number | null) =>
    reason === "highest_risk_level" ? `Stripe rated it highest risk${score != null && Number.isFinite(Number(score)) ? ` (score ${Number(score)})` : ""}`
      : reason === "rule" ? "One of Stripe's fraud rules blocked it" : "Stripe blocked it",
  paidFor: (kind: string, what: string | null) =>
    kind === "topup" ? (what ? `Top-up ${what}` : "Top-up")
      : kind === "listing_fee" ? (what ? `Listing fee: ${what}` : "Listing fee")
        : kind === "store" ? (what ? `Store: ${what}` : "Store")
          : kind === "billing" ? "Monthly invoicing" : "Payment",
  reports: "Listing reports",
  disputes: "Dispute reports",
  feedback: (pos: number, neu: number, neg: number) => `Feedback: ${pos} positive, ${neu} neutral, ${neg} negative`,
  audit: "What our team has done",
  none: "None.",
  latest: "The latest of each.",
  removed: "Taken off",
  won: "Won",
  reportBy: "Reported by them",
  reportAbout: "About their listing",
  asBuyer: "As the buyer",
  asSeller: "As the seller",
  card: (brand: string | null, last4: string | null) => (last4 ? `${brand ? brand[0].toUpperCase() + brand.slice(1) : "Card"} ending ${last4}` : "Card"),
  account: (name: string | null, end: string | null) => `${name ?? "An account"}${end ? ` ending ${end}` : ""}`,
};
