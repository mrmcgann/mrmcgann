// Saved cards, the reference site's way (migration 132; register section 80): a member saves a credit or debit card (the reference site's
// Payment methods: add a card, delete a card, on the website and both apps) and pays Tyrebiter's own fees with it in a tap
// (a top-up, a listing fee or a promotion: "enter an amount and select your payment method"), the apps asking for Face ID,
// Touch ID or the phone's own lock first (the reference site's "Use Face ID or Touch ID to pay"). The card stays with Stripe: we keep
// only what shows it (its brand, last four digits and expiry). A new card is paid on Stripe's own page or card sheet, with
// Apple Pay and Google Pay there too. The words are sentences with blanks ({card}, {exp}...), filled here and by both apps
// the same way (shared.json "cards", held by app.json's cases), and the API's (Words/SavedCards.cs). Pure: no imports.

/** saved_card_limits() in the database: how many a member can save, and how long before a card expires it's "expiring
 *  soon" (and its reminder goes). */
export const SAVED_CARD_LIMITS = { max: 5, soonDays: 30 } as const;

/** A sentence's blanks filled: "{card}" → "Visa ending 4242". A blank with nothing to fill stays as it is. */
export const fillCard = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (blank: string, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : blank));

/** Stripe's names for card brands, as members know them (saved_card_name() in the database, word for word). */
export const CARD_BRANDS: Readonly<Record<string, string>> = {
  visa: "Visa", mastercard: "Mastercard", amex: "American Express", diners: "Diners Club", discover: "Discover", jcb: "JCB",
  unionpay: "UnionPay", eftpos_au: "eftpos",
};

/** "Visa", or "Card" for a brand Stripe names that we don't. */
export const cardBrand = (brand?: string | null) => CARD_BRANDS[String(brand ?? "").toLowerCase()] ?? "Card";

/** "Visa ending 4242" (saved_card_name()). */
export const cardName = (brand: string | null | undefined, last4: string | null | undefined) => `${cardBrand(brand)} ending ${last4 ?? ""}`;

/** "12/2027": a card's expiry as it's printed on it, with the year in full. */
export const cardExpiry = (month: number, year: number) => `${String(month).padStart(2, "0")}/${year}`;

/** The day a card stops working, "YYYY-MM-DD": the first day after its expiry month (saved_card_ends()). */
export function cardEnds(month: number, year: number): string {
  const y = month === 12 ? year + 1 : year;
  const m = month === 12 ? 1 : month + 1;
  return `${y}-${String(m).padStart(2, "0")}-01`;
}

export type CardState = "ok" | "expiring" | "expired";

/** On a day ("YYYY-MM-DD", Brisbane's): expired from the day after its month, "expiring" within 30 days of then
 *  (saved_card_state()). */
export function cardState(month: number, year: number, today: string): CardState {
  const days = Math.round((Date.parse(`${cardEnds(month, year)}T00:00:00Z`) - Date.parse(`${today.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return "expired";
  return days <= SAVED_CARD_LIMITS.soonDays ? "expiring" : "ok";
}

/** A saved card as the API gives it (saved_card_doc()): never Stripe's ids or its code for the card. */
export interface SavedCard {
  id: number;
  brand: string;
  last4: string;
  name?: string;
  exp_month: number;
  exp_year: number;
  funding?: string;
  added_at?: string;
  used_at?: string | null;
  state: CardState;
}

/** The member's saved cards (my_saved_cards()): the one used last first, and how many they can save. */
export interface SavedCards { cards: SavedCard[]; max: number }

/** The Saved cards page (the website's /account/cards, and the apps' Saved cards screen). */
export const SAVED_CARDS_PAGE = {
  title: "Saved cards.",
  menu: "Saved cards",
  /** under it in the apps' My Tyrebiter */
  menuSub: "Pay your Tyrebiter fees in a tap",
  lede: "Save a card to pay Tyrebiter's fees in a tap: a top-up, a listing fee or a promotion. We only charge it when you choose to pay with it, or each Thursday for what you owe if you turn on AutoPay with it.",
  keep: "Stripe keeps your card. Tyrebiter never sees or stores your card number, only its type, last four digits and expiry, so you know which card it is.",
  own: "Save only cards in your own name.",
  add: "Add a card",
  adding: "One moment…",
  addWeb: "You'll add it on Stripe's secure page, then come back here.",
  addApp: "You'll add it in Stripe's secure card sheet.",
  none: "No saved cards yet.",
  full: "You've saved {max} cards, the most you can. Remove one to save another.",
  expires: "Expires {exp}",
  soon: "Expires soon ({exp})",
  expired: "Expired {exp}",
  remove: "Remove",
  removeAsk: "Remove your {card}?",
  removeLead: "We'll take it off your account and off Stripe. You can save it again any time.",
  /** the card AutoPay charges (migration 133) */
  autopay: "AutoPay charges this card each Thursday.",
  removeAutoPay: "AutoPay charges this card, so removing it turns AutoPay off.",
  removeYes: "Remove it",
  keepIt: "Keep it",
  removing: "Removing…",
  removed: "Your {card} is removed.",
  added: "Your {card} is saved.",
  checking: "Checking your card…",
  notSaved: "Your card wasn't saved. Try again.",
  off: "Saving a card isn't available right now. You can still pay by card each time, or by PayID or bank transfer.",
  wallets: "Apple Pay and Google Pay are there each time you pay with a new card, so there's nothing to save.",
  reminder: "We'll remind you 30 days before a saved card expires.",
  credit: "Credit",
  debit: "Debit",
  prepaid: "Prepaid",
} as const;

/** Paying with one: the top-up's (and the website's plan picker's) choice of card, and the phone's own check first. */
export const PAY_CARD = {
  which: "Pay with",
  newWeb: "A new card, on Stripe's secure page",
  newApple: "A new card or Apple Pay",
  newGoogle: "A new card or Google Pay",
  newCard: "A new card",
  manage: "Manage saved cards",
  save: "Save a card for next time",
  /** what Face ID, Touch ID or the phone's lock asks before a saved card is charged */
  reason: "Pay {amount} with your {card}",
  promptTitle: "Confirm it's you",
  promptCancel: "Cancel",
  /** the bank wants to check it's them (3D Secure) */
  bank: "Your bank wants to check it's you. Follow its steps, then you'll come back here.",
  checking: "Checking your payment…",
  /** Stripe took it, but the app couldn't hear back from us just then (Stripe's own message records it) */
  through: "Your payment went through. It can take a minute to show here.",
  paid: "Paid with your {card}.",
} as const;

/** What the API says (Words/SavedCards.cs); the database's own refusals come through as they're written. */
export const SAVED_CARD_SAID = {
  declined: "{why} Try another card, or another way to pay.",
  declinedPlain: "Your card was declined. Try another card, or another way to pay.",
  notCharged: "Your card wasn't charged. Try again.",
  notSaved: "Your card wasn't saved. Try again.",
  off: "Saving a card isn't available right now.",
  payOff: "Card payments aren't set up yet. Use PayID or a bank transfer.",
  removeFailed: "We couldn't remove that card just now. Try again.",
  notStarted: "Stripe didn't start the payment. Try again.",
  processing: "Your bank is still processing the payment. We'll let you know once it's through.",
  notFound: "We couldn't find that card.",
  full: "You can save up to {max} cards. Remove one to save another.",
} as const;

/** A saved card's line under its name: "Expires 12/2027", "Expires soon (12/2026)" or "Expired 01/2026". */
export function cardLine(c: Pick<SavedCard, "exp_month" | "exp_year" | "state">): string {
  const exp = cardExpiry(c.exp_month, c.exp_year);
  const w = SAVED_CARDS_PAGE;
  return fillCard(c.state === "expired" ? w.expired : c.state === "expiring" ? w.soon : w.expires, { exp });
}

/** What a card is, beside its line: "Credit", "Debit" or "Prepaid" (nothing when Stripe didn't say). */
export function cardFunding(funding?: string | null): string {
  const w = SAVED_CARDS_PAGE as Record<string, string>;
  return funding === "credit" || funding === "debit" || funding === "prepaid" ? w[funding] : "";
}

/** The cards something can be paid with: those in date, in the API's order (the one used last first). */
export const payableCards = (cards: readonly SavedCard[] | null | undefined) => (cards ?? []).filter((c) => c.state !== "expired");
