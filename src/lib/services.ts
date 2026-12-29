// What a member buys on its own (migration 159; register section 113): another background check for their listing, a vehicle
// history report (migration 160, vehicleReport.ts), a courier (migration 162, courier.ts), or a dealer's 7-day boost
// (migration 165, boosts.ts). Paid from their Tyrebiter balance, on a business's monthly
// account or by card (a saved one, or a new one on Stripe's page; in the apps, Stripe's card sheet), and given back in full
// when what was bought can't be done. Pure: the website's words, both apps' (shared.json's words.services) and the API's
// (Words/ServiceWords.cs).
import { moneyAuto } from "./format.ts";
import type { SavedCard } from "./savedCards.ts";

/** courier_extra: what a courier charged on top afterwards, passed on. */
export type ServiceKind = "check" | "report" | "courier" | "courier_extra" | "boost";
/** The ones with a set price (service_price()): a boost's is for each listing it lifts; a courier's is its own each time (courier_price()). */
export type PricedService = "check" | "report" | "boost";
/** One bought, or about to be (service_doc()). */
export interface ServiceSale {
  id: number; ref: string; kind: ServiceKind; name: string; what: string; lot: number | null; amount: number; gst: number;
  status: "started" | "paid" | "refunded"; at: string; how: "balance" | "account" | "card" | null;
}
/** What a member can pay with (GET /api/services): their balance and how far below nothing AutoPay lets a fee take it, their
 *  business's monthly account, their saved cards, and whether card payments are on. */
export interface ServiceWays {
  balance: number;
  autopay?: { on: boolean; room: number } | null;
  account?: { hold: boolean; room: number | null } | null;
  cards?: SavedCard[];
  ready: boolean;
}
export type ServiceWay = "account" | "balance" | "card";

/** What each costs, GST included, from the settings (service_price()), or the launch price. */
export const DEFAULT_SERVICE_PRICES: Record<PricedService, number> = { check: 6.6, report: 24.95, boost: 16.5 };
export function servicePrice(kind: PricedService, selling: unknown): number {
  const n = Number((selling as { services?: Record<string, unknown> } | null | undefined)?.services?.[kind]);
  return n > 0 ? n : DEFAULT_SERVICE_PRICES[kind];
}

/** service_name() */
export const SERVICE_NAMES: Record<ServiceKind, string> = { check: "Background check", report: "Vehicle history report", courier: "Courier booking", courier_extra: "Extra courier charge", boost: "7-day boost" };

export const SERVICE_PAY = {
  how: "How to pay",
  fromBalance: "From my balance ({balance})",
  byCard: "By card",
  onAccount: "On my account",
  go: "Pay {amount}",
  goAccount: "Put {amount} on my account",
  busy: "One moment…",
  /** nothing they have can pay it: a balance too low, and no cards taken */
  short: "Your balance is {balance}, so top it up first.",
  topUp: "Top up ›",
  /** under the button */
  gst: "Including GST, with a tax invoice.",
  accountNote: "It goes on your next monthly invoice.",
  invoice: "Tax invoice {ref}",
  refunded: "Refunded",
  /** a payment the bank's still taking */
  later: "Your bank is still processing the payment. We'll let you know once it's through.",
} as const;

/** What the API says (Words/ServiceWords.cs); the database's own refusals come through as they're written. */
export const SERVICE_SAID = {
  which: "Choose what to buy.",
  how: "Choose how to pay.",
  gone: "We couldn't find that. Start again.",
  twice: "It's been paid for already.",
  noCard: "Card payments aren't set up yet. Pay from your balance.",
  notPaid: "That payment hasn't gone through. Your card hasn't been charged.",
  gaveBack: "It had been paid for already, so we've given that payment straight back.",
  noInvoice: "We couldn't find that tax invoice.",
  onAccount: "It's on your business's monthly invoice, which is its tax invoice.",
} as const;

const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/** What a courier's booked with (courier_start()): one of the prices just given, the day, what's in it, both ends, and that they agree. */
export interface CourierWanted {
  quote: string; option: string; day: string; agree: boolean; contents: string; note: string; from: CourierEnd; to: CourierEnd;
}
export interface CourierEnd { name?: string | null; company?: string | null; line1?: string | null; line2?: string | null; phone?: string | null }

/** Whether a way can pay what it costs. */
export function serviceCan(w: ServiceWays | null | undefined, due: number, way: ServiceWay): boolean {
  if (!w) return false;
  if (way === "account") return !!w.account && !w.account.hold && (w.account.room == null || w.account.room >= due);
  if (way === "balance") return w.balance + (w.autopay?.on ? Number(w.autopay.room) || 0 : 0) >= due;
  return w.ready;
}
/** The way that's chosen: theirs while it can pay, else a business's account, the balance, then a card. */
export function serviceWay(w: ServiceWays | null | undefined, due: number, picked: ServiceWay | null | undefined): ServiceWay {
  if (picked && serviceCan(w, due, picked)) return picked;
  return serviceCan(w, due, "account") ? "account" : serviceCan(w, due, "balance") ? "balance" : "card";
}
/** The button: "Pay $6.60", or "Put $6.60 on my account". */
export const serviceGo = (due: number, way: ServiceWay): string => fill(way === "account" ? SERVICE_PAY.goAccount : SERVICE_PAY.go, { amount: moneyAuto(due) });
