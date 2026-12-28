// Shipping, the reference site's way (migration 90; register section 44). What a listing says about getting it to the buyer, the
// ways a buyer chooses from when they buy (the API gives each listing's: lot_delivery_choices()), the delivery address
// they give for shipping, and the lines a purchase and a sale show. Combined shipping (migration 92; register section
// 46) is a shipping template's: for an item sent with another the buyer's bought from the same seller. Pure: both
// websites, the API (Words/Shipping.cs) and both apps use these words, and the database's notices say the same
// (sale_seller_text(), ship_to_clean()).

import { money, moneyAuto, dateLong } from "./format.ts";
import { enquiryDay } from "./enquiries.ts";
import { ZONE } from "./listingPlans.ts";
import { STATE_NAMES } from "./vehicles.ts";

/** Up to ten shipping costs on a listing, as the reference site's sell process takes them (it was six). */
export const SHIP_MAX = 10;
/** A shipping cost in its box, while it isn't being typed: "15", "8.50" (never "8.5"), and nothing where there's none. */
export const costText = (cost: number | null | undefined): string =>
  typeof cost !== "number" || !Number.isFinite(cost) ? "" : Number.isInteger(cost) ? String(cost) : cost.toFixed(2);
/** On a Buy Now only listing of more than one: a shipping cost charged for each item, or once for the order. */
export type ShipPer = "item" | "order";
/** How a buyer gets it: picking it up, free shipping, one of the seller's shipping costs, combined shipping with another
 *  item they've bought from the seller (migration 92), or shipping the seller prices after the sale (the reference site's "I'll
 *  arrange shipping later"). */
export type DeliveryKind = "pickup" | "free" | "ship" | "combine" | "later";
/** One way a buyer can get it, as the API gives a listing's and as a purchase keeps the one chosen (a combined one with
 *  the purchase it goes with: its reference and title). */
export interface DeliveryChoice { key: string; kind: DeliveryKind; label: string; cost: number | null; per?: ShipPer | null; with?: string | null; with_title?: string | null;
  /** how long delivery takes once it's sent, in business days, and the estimated delivery if it's paid now (migration 93) */
  days?: [number, number] | null; arrive?: [string, string] | null;
  /** where a shipping option delivers to, when its template says (migration 94): "AU" (Australia-wide) or one state */
  to?: string | null }
/** The buyer's other purchase from the seller that combined shipping goes with (my_lot_state()'s and sale_contacts()'s
 *  `combine`): on its way to them and not paid for yet, and where it's going. */
export interface CombineWith { invoice: string; ref: string; title: string; ship_to: ShipTo | null }
/** Where the buyer wants it sent. Only the seller sees it (and our team, if something goes wrong). */
export interface ShipTo { name: string; line1: string; line2?: string | null; suburb: string; state: string; postcode: string }

/** The states an address can be in (ship_to_clean() takes the same). */
export const SHIP_STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"];

/** A listing's shipping, as its page and the choices say it (lot_delivery_choices() writes the same labels). */
export const SHIP_WORDS = {
  free: "Free shipping Australia-wide",
  later: "Shipping arranged after the sale",
  laterLine: "Shipping arranged after the sale: the seller sends you the cost",
  each: "each",
  anOrder: "an order",
  freeTag: "Free shipping",
  /** combined shipping's choice (lot_delivery_choices() writes the same label) */
  combine: "Combine with another item you've bought from this seller",
};

/** A listing's combined shipping, as its page says it: "Combined shipping, with another item from this seller: $2 each". */
export const combineLine = (cost: number | string | null | undefined, per?: string | null) => {
  const n = Number(cost) || 0;
  return `Combined shipping, with another item from this seller: ${n > 0 ? `${moneyAuto(n)}${per === "item" ? ` ${SHIP_WORDS.each}` : per === "order" ? ` ${SHIP_WORDS.anOrder}` : ""}` : "free"}`;
};

/** "Pick-up from Dandenong, VIC": a pick-up choice's label. */
export const pickupFrom = (where: string | null | undefined) => `Pick-up from ${(where || "").trim() || "the seller"}`;

/** What a choice's shipping comes to for how many they buy: each item's, once for the order, nothing for pick-up or free
 *  shipping, or null while the seller is to send it (lot_delivery_pick() works it out the same). */
export function shipTotal(c: { kind?: string | null; cost?: number | string | null; per?: string | null } | null | undefined, quantity = 1): number | null {
  if (!c || c.kind === "later" || c.cost == null || c.cost === "") return null;
  const cost = Number(c.cost);
  if (!Number.isFinite(cost)) return null;
  const q = Math.max(1, Math.round(Number(quantity) || 1));
  return Math.round(cost * (c.per === "item" ? q : 1) * 100) / 100;
}

/** The shipping a purchase shows beside "Shipping": "Free", "$75 ($25 each)", "$25 for the order", the seller's cost
 *  once sent (with their note), or that it's to come. Nothing for a pick-up. */
export function shippingCell(d: { kind?: string | null; cost?: number | string | null; per?: string | null } | null | undefined,
  shipping: number | string | null | undefined, quantity = 1, note?: string | null): string | null {
  if (!d || d.kind === "pickup") return null;
  const q = Math.max(1, Math.round(Number(quantity) || 1));
  if (d.kind === "later") {
    if (shipping == null || shipping === "") return DELIVERY_WORDS.costToCome;
    const n = (note || "").trim();
    return `${moneyAuto(Number(shipping))}${n ? ` (${n})` : ""}`;
  }
  const total = shipping == null || shipping === "" ? shipTotal(d, q) : Number(shipping);
  if (!total) return DELIVERY_WORDS.free;
  if (q > 1 && d.per === "item") return `${moneyAuto(total)} (${moneyAuto(Number(d.cost))} each)`;
  if (q > 1 && d.per === "order") return `${moneyAuto(total)} for the order`;
  return moneyAuto(total);
}

/** The words of choosing how to get it, the address, the totals, and the seller sending a shipping cost. */
export const DELIVERY_WORDS = {
  title: "How do you want to get it?",
  heading: "How you're getting it",
  sellerHeading: "How they're getting it",
  choose: "Choose how you'll get it",
  chooseLead: "Pick it up, or choose one of the seller's shipping options. It can't change once it's saved.",
  chooseFirst: "Choose how you want to get it.",
  free: "Free",
  costToCome: "The seller sends you the cost",
  addressTitle: "Where should it go?",
  addressNote: "Only the seller sees your address, to send it to you.",
  name: "Name",
  line1: "Street address",
  line2: "Unit, level or building (optional)",
  suburb: "Suburb",
  state: "State",
  postcode: "Postcode",
  save: "Save how I'll get it",
  saving: "Saving…",
  price: "Price",
  shipping: "Shipping",
  total: "Total to pay the seller",
  sellerTotal: "Total they pay you",
  sendTo: "Send it to",
  waiting: "Waiting for the buyer to choose how they'll get it.",
  // the seller sends the shipping cost (the reference site's "Send shipping costs")
  sendTitle: "Send the shipping cost",
  sendLead: "They want it shipped. Work out the cost to their address and send it: they pay it to you with the price.",
  amount: "Shipping cost",
  note: "How you'll send it (optional)",
  notePlaceholder: "e.g. Courier, tracked",
  send: "Send it to the buyer",
  sending: "Sending…",
  sent: (amount: number) => `You sent the shipping cost: ${moneyAuto(amount)}. Change it until the sale's paid.`,
  change: "Change it",
  amountProblem: "Enter the shipping cost, from $0 to $20,000.",
  noteProblem: "Keep the note to 120 characters, with no phone numbers, emails or websites.",
  // combined shipping (migration 92): only with another purchase on its way, and to its address
  combineOnly: "Only once you've bought another item from this seller that's being sent to you and isn't paid for yet.",
  combineWith: (title: string, ref: string, address: string) => `It's sent with your ${title} (${ref})${address ? `, to ${address}` : ""}.`,
  combined: (ref: string | null | undefined) => `Sent with their other purchase from you${ref ? ` (${ref})` : ""}.`,
  // delivery times and sending it (migration 93)
  estimate: "Estimated delivery",
  markTitle: "Sent it?",
  markLead: "Mark it as sent, with the courier and tracking number if it has one. We'll tell the buyer.",
  courier: "Courier (optional)",
  courierPlaceholder: "e.g. Australia Post",
  number: "Tracking number (optional)",
  mark: "Mark as sent",
  marking: "Saving…",
  sentSeller: "You've marked it as sent.",
  sentBuyer: "The seller has marked it as sent.",
  editTracking: "Add or change the tracking",
  saveTracking: "Save the tracking",
  courierProblem: "Give the courier's name in up to 40 letters and numbers.",
  numberProblem: "Give the tracking number in up to 40 letters and numbers.",
  // sending it on time (migration 95): a buyer whose purchase is late tells us, once they've asked the seller
  contactUs: "Contact us",
};

// ---------------------------------------------------------------------------------------------------------------------
// Delivery times (migration 93; register section 47): a shipping template's handling time, order cut-off and each
// option's delivery time, as the reference site's Shipping Templates take them, and sending it (the reference site's sold page: shipped,
// with its tracking). The database works the days out (ship_sent_by(), lot_delivery_choices()); these say them.
// ---------------------------------------------------------------------------------------------------------------------
/** How long delivery takes once it's sent, in business days (ship_time_keys() in the database: the same keys). */
export const SHIP_TIMES: [string, string][] = [["1", "1 business day"], ["1-2", "1–2 business days"], ["1-3", "1–3 business days"],
  ["2-5", "2–5 business days"], ["3-7", "3–7 business days"], ["5-10", "5–10 business days"], ["7-15", "7–15 business days"]];
/** A delivery time's words ("2–5 business days"), or null for one that isn't. */
export const shipTimeLabel = (key: unknown): string | null => SHIP_TIMES.find(([k]) => k === key)?.[1] ?? null;
/** A handling time: the business days a seller takes to send it once it's paid, 0 (the same business day) to 10. */
export const HANDLING_DAYS: [number, string][] = Array.from({ length: 11 }, (_, n): [number, string] =>
  [n, n === 0 ? "The same business day" : n === 1 ? "1 business day" : `${n} business days`]);
/** An order cut-off, on the seller's own clock: "2pm", "2:30pm", "12pm". */
export function cutoffLabel(hhmm: string | null | undefined): string {
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(String(hhmm ?? ""));
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}${m[2] === "00" ? "" : `:${m[2]}`}${h < 12 ? "am" : "pm"}`;
}
/** The cut-offs to choose from: every half hour from 6am to 9pm. */
export const CUTOFFS: [string, string][] = Array.from({ length: 31 }, (_, i) => {
  const h = 6 + Math.floor(i / 2), v = `${String(h).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
  return [v, cutoffLabel(v)];
});
/** How quickly the seller sends it, as a listing says it (null without a handling time): "Sent within 2 business days of
 *  payment (paid by 2pm Brisbane time on a business day counts from that day)." */
export function dispatchLine(handling: number | string | null | undefined, cutoff: string | null | undefined, state: string | null | undefined): string | null {
  if (handling == null || handling === "" || !Number.isFinite(Number(handling))) return null;
  const n = Math.max(0, Math.round(Number(handling)));
  const cut = cutoffLabel(cutoff);
  const zone = ZONE[String(state || "").toUpperCase()] || ZONE.QLD;
  if (n === 0) return cut ? `Sent the same business day when it's paid by ${cut} ${zone} time.` : "Sent the same business day as it's paid.";
  return `Sent within ${n === 1 ? "1 business day" : `${n} business days`} of payment${cut ? ` (paid by ${cut} ${zone} time on a business day counts from that day)` : ""}.`;
}
/** The estimated delivery of a choice paid now: "Estimated delivery: Tuesday 29 December to Monday 4 January". */
export function arriveLine(arrive: readonly (string | null | undefined)[] | null | undefined): string | null {
  const a = enquiryDay(String(arrive?.[0] ?? "")), b = enquiryDay(String(arrive?.[1] ?? ""));
  if (!a || !b) return null;
  return `${DELIVERY_WORDS.estimate}: ${a === b ? a : `${a} to ${b}`}`;
}
/** The day it's to be sent by, to the seller ("Send it by Wednesday 23 December.") or the buyer, as where it's up to
 *  says (migration 95: sale_contacts()' send_state): due today, or late, with what to do now. */
export function sendByLine(day: string | null | undefined, seller: boolean, state?: string | null): string | null {
  const d = enquiryDay(String(day ?? ""));
  if (!d) return null;
  if (state === "today") return seller ? `Send it today, ${d}.` : `The seller sends it today, ${d}.`;
  if (state === "late") return seller
    ? `Late: it was due to be sent by ${d}. Send it as soon as you can and mark it as sent, or tell your buyer what's holding it up.`
    : `It was due to be sent by ${d} and isn't marked as sent yet. Ask the seller what's happening.`;
  return seller ? `Send it by ${d}.` : `The seller sends it by ${d}.`;
}
/** How it was sent (ship_tracking_line() in the database says the same): "Tracking number: 33ABC1234 (Australia Post)." */
export function trackingLine(courier: string | null | undefined, number: string | null | undefined): string | null {
  const c = (courier || "").trim(), n = (number || "").trim();
  if (n) return `Tracking number: ${n}${c ? ` (${c})` : ""}.`;
  if (c) return `Sent with ${c}.`;
  return null;
}
/** What's wrong with the courier or tracking number a seller gives (null when they're fine): seller_mark_sent() refuses
 *  with the same words. Spaces in a tracking number are dropped. */
export function sentProblem(courier: string | null | undefined, number: string | null | undefined): string | null {
  const c = (courier || "").replace(/\s+/g, " ").trim(), n = (number || "").replace(/\s+/g, "");
  if (c && (c.length > 40 || !/^[A-Za-z0-9 &'.()-]+$/.test(c))) return DELIVERY_WORDS.courierProblem;
  if (n && (n.length > 40 || !/^[A-Za-z0-9-]+$/.test(n))) return DELIVERY_WORDS.numberProblem;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Shipping by destination, and delivery estimates in search (migration 94; register section 48): each shipping option on
// a template delivers Australia-wide or to one state or territory (the reference site's "Shipping costs by destination"), and a
// search result's card shows the shipping and expected delivery to where the buyer is: the state of their address, or
// the one they choose under Refine (the reference site's "preferred delivery location"). Worked out where the card's shown, from
// what every card carries, so nothing about where a buyer is reaches the server or the edge's cache.
// ---------------------------------------------------------------------------------------------------------------------
/** Where a shipping option can deliver to: Australia-wide ("AU"), or one state or territory (ship_dest_ok() takes the same). */
export const SHIP_DESTS = ["AU", ...SHIP_STATES];
const destOf = (code: unknown): string | null => { const c = String(code ?? "").trim().toUpperCase(); return SHIP_DESTS.includes(c) ? c : null; };
/** A destination as a sentence says it (ship_place() in the database says the same): "Australia-wide", "Queensland",
 *  "the Northern Territory". */
export function shipPlace(code: string | null | undefined): string {
  const c = destOf(code);
  if (!c) return "";
  if (c === "AU") return "Australia-wide";
  return c === "NT" || c === "ACT" ? `the ${STATE_NAMES[c]}` : STATE_NAMES[c];
}
/** A destination as a list of them says it: "Australia-wide", "Queensland", "Northern Territory". */
export const shipDestName = (code: string | null | undefined): string => { const c = destOf(code); return !c ? "" : c === "AU" ? "Australia-wide" : STATE_NAMES[c]; };
/** A shipping option's limit, beside it on a listing and as the buyer chooses: "Queensland only" (nothing when it goes
 *  Australia-wide or doesn't say). */
export const destOnly = (code: string | null | undefined): string | null => { const c = destOf(code); return c && c !== "AU" ? `${STATE_NAMES[c]} only` : null; };
/** A delivery time's business days ("2-5": [2, 5]; ship_time_days() in the database), or null for one that isn't. */
export function shipTimeDays(key: unknown): [number, number] | null {
  if (!SHIP_TIMES.some(([k]) => k === key)) return null;
  const [a, b] = String(key).split("-").map(Number);
  return [a, b ?? a];
}

/** A search result's shipping lines (the reference site's: "$9.99 shipping nationwide", "Expected delivery in 3-5 business days"). */
export const CARD_SHIP = {
  free: SHIP_WORDS.freeTag,
  available: "Shipping available",
  from: (cost: number) => `Shipping from ${moneyAuto(cost)}`,
  wide: (cost: number) => (cost > 0 ? `${moneyAuto(cost)} shipping Australia-wide` : "Free shipping Australia-wide"),
  to: (cost: number, code: string) => (cost > 0 ? `${moneyAuto(cost)} shipping to ${shipPlace(code)}` : `Free shipping to ${shipPlace(code)}`),
  none: (code: string) => `No shipping to ${shipPlace(code)}`,
  eta: (min: number, max: number) => (min === max ? `Expected delivery in ${min} business day${min === 1 ? "" : "s"}` : `Expected delivery in ${min}–${max} business days`),
};

/** What a card needs of its listing (every card carries its listing's columns). */
export interface CardShipLot { status?: string | null; pickup?: string | null; ship_free?: boolean | null; shipping?: unknown; ship_arrange?: boolean | null;
  ship_handling?: number | string | null; ship_times?: unknown }
/** A card's shipping: the cost line, and the expected delivery when it's known for where the buyer is. */
export interface CardShipping { line: string; eta: string | null; free: boolean }

/**
 * A search result's shipping, as the reference site's cards show it, for the state the buyer's delivering to (null while we don't
 * know): free shipping, and how long it takes; else the cheapest option that reaches them ("$12 shipping to Queensland"
 * or "$18 shipping Australia-wide") with its expected delivery; "Shipping from $8" while we don't know where they are, or
 * for options that don't say where they go; "No shipping to Victoria" when none does; "Shipping available" when the
 * seller prices it after the sale; nothing for a pick-up, or a listing that isn't live. The expected delivery is the
 * handling time and the option's delivery time, in business days (the reference site's "Total Delivery Time = Handling Time +
 * Courier Transit Time").
 */
export function cardShipping(l: CardShipLot | null | undefined, state?: string | null): CardShipping | null {
  if (!l || l.status !== "live" || l.pickup === "must") return null;
  const dest = destOf(state);
  const where = dest && dest !== "AU" ? dest : null;
  const h = l.ship_handling == null || l.ship_handling === "" ? NaN : Number(l.ship_handling);
  const times = Array.isArray(l.ship_times) ? l.ship_times : [];
  const eta = (i: number): string | null => {
    const d = shipTimeDays(times[i]);
    return d && Number.isFinite(h) ? CARD_SHIP.eta(Math.max(0, Math.round(h)) + d[0], Math.max(0, Math.round(h)) + d[1]) : null;
  };
  if (l.ship_free) return { line: CARD_SHIP.free, eta: eta(0), free: true };
  const opts = (Array.isArray(l.shipping) ? l.shipping : []).map((o, i) => ({ i, cost: Number((o as { cost?: unknown })?.cost), to: destOf((o as { to?: unknown })?.to) }))
    .filter((o) => (o.cost || o.cost === 0) && o.cost >= 0);
  if (opts.length) {
    const cheapest = (list: typeof opts) => list.reduce((a, b) => (b.cost < a.cost ? b : a));
    if (where) {
      const reach = opts.filter((o) => o.to === "AU" || o.to === where);
      if (reach.length) {
        const o = cheapest(reach);
        return { line: o.to === "AU" ? CARD_SHIP.wide(o.cost) : CARD_SHIP.to(o.cost, where), eta: eta(o.i), free: false };
      }
      const open = opts.filter((o) => !o.to);
      return { line: open.length ? CARD_SHIP.from(cheapest(open).cost) : CARD_SHIP.none(where), eta: null, free: false };
    }
    const o = cheapest(opts);
    return o.to === "AU" ? { line: CARD_SHIP.wide(o.cost), eta: eta(o.i), free: false } : { line: CARD_SHIP.from(o.cost), eta: null, free: false };
  }
  return l.ship_arrange ? { line: CARD_SHIP.available, eta: null, free: false } : null;
}

/** What's wrong with sending a shipping option to a state (null when it goes there): one for one state goes only to an
 *  address in it (delivery_choose() refuses with the same words). */
export function reachProblem(c: { kind?: string | null; to?: string | null } | null | undefined, state: string | null | undefined): string | null {
  const to = destOf(c?.to);
  if (!c || c.kind !== "ship" || !to || to === "AU") return null;
  return destOf(state) === to ? null : `That shipping option only delivers to ${shipPlace(to)}.`;
}

/** Choosing where you're delivering to, under Refine (the reference site's "shipping location"), and a template's destinations. */
export const DELIVER_TO = {
  label: "Delivering to",
  choose: "Choose your state",
  lead: "Shipping costs and delivery times in your results are for here.",
  dest: "Delivers to",
};

/** What's wrong with a delivery address (null when it's fine): ship_to_clean() refuses with the same words. */
export function shipToProblem(a: Partial<ShipTo> | null | undefined): string | null {
  const t = (v: unknown) => String(v ?? "").trim();
  if (t(a?.name).length < 2) return "Add the name to send it to.";
  if (t(a?.line1).length < 3) return "Add the street address.";
  if (t(a?.suburb).length < 2) return "Add the suburb.";
  if (!SHIP_STATES.includes(t(a?.state).toUpperCase())) return "Choose the state.";
  if (!/^[0-9]{4}$/.test(t(a?.postcode))) return "Add the 4-digit postcode.";
  return null;
}

/** A delivery address, tidied the way ship_to_clean() keeps it. */
export function cleanShipTo(a: Partial<ShipTo>): ShipTo {
  const t = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const line2 = t(a.line2, 120);
  return { name: t(a.name, 80), line1: t(a.line1, 120), ...(line2 ? { line2 } : {}), suburb: t(a.suburb, 60), state: t(a.state, 3).toUpperCase(), postcode: t(a.postcode, 4) };
}

/** An address on the seller's sale: "Mel Hollis, 12 Example St, Unit 4, Paddington QLD 4064". */
export const shipToLine = (a: Partial<ShipTo> | null | undefined) =>
  a ? [a.name, a.line1, a.line2, [a.suburb, a.state, a.postcode].filter(Boolean).join(" ")].map((x) => String(x ?? "").trim()).filter(Boolean).join(", ") : "";

// ---------------------------------------------------------------------------------------------------------------------
// The sale's words: what the seller is told (sale_seller_text() in the database says the same), and how the buyer pays
// and gets it (the API's Words.DirectPayLine).
// ---------------------------------------------------------------------------------------------------------------------

type Chosen = { kind?: string | null; label?: string | null; with?: string | null } | null | undefined;

/** How the buyer's getting it, in the seller's sale notice. */
export function sellerDeliverySaid(d: Chosen): string {
  switch (d?.kind) {
    case "pickup": return "They'll pick it up from you.";
    case "free": return "They chose free shipping. Their address is in your seller dashboard.";
    case "ship": return `They chose shipping: ${d.label}. Their address is in your seller dashboard.`;
    case "combine": return `They chose combined shipping: send it with their other purchase from you${d.with ? ` (${d.with})` : ""}. Their address is in your seller dashboard.`;
    case "later": return "They want it shipped: send them the cost from your seller dashboard, where you'll find their address.";
    default: return "They'll choose on their purchase page how they get it, pick-up or your shipping, and we'll tell you.";
  }
}

/** The seller's sale notice after "Congratulations. ": what the buyer pays them (the price and any shipping), how
 *  they're getting it, and to hand it over or send it only once the money's there. */
export function sellerPayLine(price: number, d: Chosen, shipping?: number | null): string {
  const ship = (d?.kind === "ship" || d?.kind === "combine") && shipping ? Number(shipping) : 0;
  return `The buyer pays you the ${moneyAuto(price + ship)} directly${ship ? ` (${moneyAuto(price)} plus ${moneyAuto(ship)} shipping)` : ""}, into the account in your seller dashboard, `
    + `where you'll also find their name and number. ${sellerDeliverySaid(d)} `
    + "Confirm there when the money is in your account, and hand it over or send it only once it is: never on a screenshot, an email or a call saying it's been paid.";
}

/** The seller's notice for a sale the two arrange between them (sale_arrange_text() in the database, migration 150). */
export function sellerArrangeLine(price: number, d: Chosen, shipping?: number | null): string {
  const ship = (d?.kind === "ship" || d?.kind === "combine") && shipping ? Number(shipping) : 0;
  return `The buyer pays you the ${moneyAuto(price + ship)} directly${ship ? ` (${moneyAuto(price)} plus ${moneyAuto(ship)} shipping)` : ""}, the way you agree with them. `
    + `Their name and number are in your seller dashboard: get in touch to arrange it. ${sellerDeliverySaid(d)} `
    + "Confirm there when you have the money, and hand it over or send it only once you do: never on a screenshot, an email or a call saying it's been paid.";
}

/** Whether a listing's sale is the two's to arrange (sale_arranged() in the database). */
export const saleArranged = (l: { method?: string | null; pay_methods?: readonly string[] | null } | null | undefined) =>
  !!l && (l.method === "classified" || !(l.pay_methods ?? ["bank"]).some((m) => m === "bank" || m === "payid"));

/** A sale the two arrange between them (sale_arranged() in the database, migration 150): an asking price sold by an offer,
 *  or a listing that takes neither a bank transfer nor PayID. There's no account to show, so the purchase page and the
 *  seller's sale say to get in touch, and how to do it safely. */
export const ARRANGE_WORDS = {
  lead: "Agree with the seller how you'll pay and when you'll get it. Their name and number are on this page, and only here.",
  steps: [
    "Call or email the seller to agree how you'll pay, and when and where you'll pick it up.",
    "Look it over, and its papers, before you pay. If you can, pay as you pick it up.",
    "Tap \"I've paid the seller\" once you have. The seller confirms they've got the money.",
  ],
  warning: "Pay only the seller. If someone else asks you for the money, or sends you bank details by email, text or phone that the seller didn't give you themselves, "
    + "don't pay: it's a scam. Tell us straight away.",
  sellerSteps: [
    "Call or email your buyer to agree how they'll pay, and when they pick it up or how you'll send it.",
    "Make sure you have the money before you hand it over or send it: never on a screenshot, an email or a call saying it's been paid.",
    "Confirm here once you have it.",
    "Lodge your notice of disposal with your state's transport department within the time it allows.",
  ],
  saysPaid: "Your buyer says they've paid. Make sure you have the money before you confirm.",
  confirmPaid: "I've got the money",
} as const;

/** How the buyer pays the seller and gets it, after "You've won the …. " or "You've bought …. " (the notice and the
 *  purchase page); `arrange` for a sale the two arrange between them, with no account to pay into. */
export function directPayLine(price: number, dueAt: string | null | undefined, d: Chosen, shipping?: number | null, arrange = false): string {
  const day = dueAt ? ` by ${dateLong(dueAt)}` : " within 3 business days";
  const by = arrange ? `, the way you agree with them,${day}` : ` by bank transfer${day}`;
  const safe = arrange
    ? "Their name and number are on your purchase page, and only there: get in touch to arrange it. Tyrebiter never sends bank details by email or text, and never asks you to pay anyone else."
    : "Their name, number and account are on your purchase page, and only there: Tyrebiter never sends bank details by email or text, "
      + "and never asks you to pay anyone else. Check the account name matches the seller's name before you pay.";
  const sends = "Once the seller confirms the money has arrived, they send it to the address you gave.";
  switch (d?.kind) {
    case "pickup":
      return `Pay the seller ${money(price)} directly${by}. ${safe} ${arrange ? "Look it over before you pay: if you can, pay as you pick it up." : "Once the seller confirms the money has arrived, you get the pick-up address."}`;
    case "free":
      return `Pay the seller ${money(price)} directly${by}: shipping is free. ${safe} ${sends}`;
    case "ship": {
      const ship = Number(shipping) || 0;
      return ship
        ? `Pay the seller ${moneyAuto(price + ship)} (${money(price)} plus ${moneyAuto(ship)} shipping) directly${by}. ${safe} ${sends}`
        : `Pay the seller ${money(price)} directly${by}: shipping is free. ${safe} ${sends}`;
    }
    case "combine": {
      const ship = Number(shipping) || 0;
      const with_ = "Once the seller confirms the money has arrived, they send it with your other purchase, to the address you gave.";
      return ship
        ? `Pay the seller ${moneyAuto(price + ship)} (${money(price)} plus ${moneyAuto(ship)} combined shipping) directly${by}. ${safe} ${with_}`
        : `Pay the seller ${money(price)} directly${by}: it's sent with your other purchase, at no extra shipping. ${safe} ${with_}`;
    }
    case "later":
      return `Pay the seller ${money(price)} directly${by}, and the shipping once they send you the cost. ${safe} ${sends}`;
    default:
      return `First, choose on your purchase page how you'll get it: pick-up, or the seller's shipping. Then pay the seller ${money(price)}, plus any shipping, `
        + `directly${by}. ${safe} ${arrange ? "If you're picking it up, look it over before you pay." : "Once the seller confirms the money has arrived, you get the pick-up address, or they send it."}`;
  }
}

/** Word for word with the seller's "Sold" notice in the marketplace (queue_status_notices(), sale_seller_text()), after
 *  "Congratulations. ": what the buyer pays them, the price and any shipping, and how the buyer's getting it (migration 90). */
export const sellerSoldLine = (price: number, delivery?: { kind?: string | null; label?: string | null } | null, shipping?: number | null) =>
  sellerPayLine(price, delivery, shipping);

/** Word for word with the seller's notice for each purchase from a Buy Now only listing (buy_now(), migration 89), after
 *  "Congratulations. ": what the buyer pays and how they're getting it (migration 90), then what's left, or that the last
 *  one closed it. */
export const soldFromListingLine = (price: number, left: number, delivery?: { kind?: string | null; label?: string | null } | null, shipping?: number | null) =>
  `${sellerPayLine(price, delivery, shipping)} `
  + (left <= 0 ? "That was the last one, so the listing has closed." : left === 1 ? "It's still listed, with 1 left." : `It's still listed, with ${left} left.`);

/** What a buyer is told of a purchase from a Buy Now only listing (the notice): "the Bosch alternator", or "2 × …", then
 *  how they pay the seller and get it (migration 90: the shipping they chose, if any). */
export const buyerBoughtDirectLine = (title: string, quantity: number, price: number, dueAt?: string | null,
  delivery?: { kind?: string | null; label?: string | null } | null, shipping?: number | null, arrange = false) =>
  `You've bought ${quantity > 1 ? `${quantity} × ${title}` : `the ${title}`}. ${directPayLine(price, dueAt, delivery, shipping, arrange)}`;

/** What the winner is told (the notice, the purchase page): an auction's winner, its Buy Now or an accepted offer. */
export const buyerWonDirectLine = (title: string, price: number, dueAt?: string | null,
  delivery?: { kind?: string | null; label?: string | null } | null, shipping?: number | null, arrange = false) =>
  `You've won the ${title}. ${directPayLine(price, dueAt, delivery, shipping, arrange)}`;

// ---------------------------------------------------------------------------------------------------------------------
// Sending it on time (migration 95; register section 49): every shipped sale has a day it's to be sent by once the seller
// confirms the payment (the listing's handling time, or a week: 5 business days), and where it's up to comes with the
// sale (sale_contacts()' send_state, worked out on the seller's clock): due, due today, late or sent. The seller is
// reminded on the morning it's due and told the next business day if it's late; the buyer sees it on their purchase page.
// The reference site asks sellers to ship within a week of being paid and lists its sold items by status (paid for, shipped).
// ---------------------------------------------------------------------------------------------------------------------
/** A listing without a handling time is sent within a week of being paid: this many business days on the seller's clock
 *  (ship_week_days() in the database). */
export const SEND_WEEK_DAYS = 5;
/** Where sending it is up to, as the sale says it (null for a pick-up, a sale not paid yet, or one without a day). */
export type SendState = "due" | "today" | "late" | "sent";
/** The ones still to send, in the order a seller deals with them: late, then due today, then due. */
const TO_SEND: readonly string[] = ["late", "today", "due"];
/** A sale still to be sent, for My listings' "To send" (the reference site's sold items by status: paid for, not yet shipped). */
export interface ToSend { lot: number; what: string; invoice: string; ref: string; state: "late" | "today" | "due"; sendBy: string;
  /** where the courier booked for it is (migration 162), said in place of the day it's due */
  courier: string | null }
type SendSale = { invoice?: string | null; ref?: string | null; quantity?: number | null; send_state?: string | null; send_by?: string | null;
  courier?: { status?: string | null; line?: string | null; missed?: boolean | null } | null };
/** A seller's sales still to send, from their listings as My listings gets them (each one's sale, or every purchase from
 *  a Buy Now only listing): late first, then due today, then by the day they're due. "2 × Alternator" for several. One
 *  a courier's coming for is in hand, so never late until the courier is. */
export function toSendList(rows: readonly { id: number; title: string; sale?: SendSale | null; sales?: readonly { sale?: SendSale | null }[] | null }[]): ToSend[] {
  const out: ToSend[] = [];
  for (const l of rows) {
    for (const s of l.sales ? l.sales.map((x) => x.sale) : [l.sale]) {
      const state = String(s?.send_state ?? "");
      if (!s || !TO_SEND.includes(state) || !s.send_by) continue;
      const n = Math.max(1, Number(s.quantity) || 1);
      const c = s.courier && ["waiting", "booked"].includes(String(s.courier.status)) && s.courier.line ? s.courier : null;
      out.push({ lot: l.id, what: n > 1 ? `${n} × ${l.title}` : l.title, invoice: String(s.invoice ?? ""), ref: String(s.ref ?? ""),
        state: c && !c.missed ? "due" : state as ToSend["state"], sendBy: String(s.send_by), courier: c ? String(c.line) : null });
    }
  }
  return out.sort((a, b) => TO_SEND.indexOf(a.state) - TO_SEND.indexOf(b.state) || (a.sendBy < b.sendBy ? -1 : a.sendBy > b.sendBy ? 1 : 0)
    || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------------------------------
// Problems with a trade (migration 96; register section 50). The reference site: "If a seller doesn't ship an item within a week of
// receiving payment, the buyer can cancel the trade", and the seller refunds the full amount, back to where it came
// from. Here the buyer cancels on their purchase page once a shipped sale isn't marked as sent a week (5 business days
// on the seller's clock) after the seller confirmed the payment, or after the listing's handling time if that's longer
// (sale_contacts()' cancel_from and can_cancel); the seller refunds it and says so (refund_due, seller_refunded_at).
// ---------------------------------------------------------------------------------------------------------------------
/** The buttons and the few words around them. */
export const CANCEL_WORDS = {
  button: "Cancel the sale",
  confirmTitle: "Cancel the sale?",
  confirmLead: (total: string) => `We'll tell the seller to refund your ${total} straight away, to the account it came from. You can't undo it.`,
  confirm: "Yes, cancel it",
  keep: "Keep waiting",
  cancelling: "Cancelling…",
  cancelledTitle: "Cancelled",
  refundTitle: "Refund your buyer",
  refunded: "I've refunded them",
  refunding: "Saving…",
  onItsWay: "Already on its way? Contact your buyer and us straight away, with its tracking number.",
  notBack: "Not back with you within 2 business days? File a dispute report.",
};
/** Whether, and from when, the buyer can cancel a sale that's late (null when there's nothing to say). */
export function cancelLine(from: string | null | undefined, can: boolean | null | undefined, seller: boolean): string | null {
  if (can) return seller
    ? "Your buyer can now cancel the sale. Send it and mark it as sent, or tell them what's holding it up."
    : "It's more than a week since the seller confirmed your payment, so you can cancel the sale. Ask the seller first: it may be on its way and just not marked as sent.";
  const d = enquiryDay(String(from ?? ""));
  if (!d) return null;
  return seller ? `If it isn't marked as sent, your buyer can cancel the sale from ${d}.` : `If it still isn't sent, you can cancel the sale from ${d}.`;
}
/** Who cancelled a sale, and when (its day on the seller's clock): to the buyer, or to the seller. A sale that fell
 *  through (migration 142) says how: both agreed, or the seller told us and the buyer didn't answer. */
export function cancelledLine(day: string | null | undefined, by: string | null | undefined, seller: boolean, reason?: string | null): string {
  const d = enquiryDay(String(day ?? ""));
  const on = d ? ` on ${d}` : "";
  if (reason === "agreed" && by !== "staff") return seller ? `You and your buyer agreed to cancel this sale${on}.` : `You and the seller agreed to cancel this sale${on}.`;
  if (by === "staff") return `Our team cancelled this sale${on}.`;
  if (by === "buyer") return seller
    ? `Your buyer cancelled this sale${on}: it wasn't marked as sent within a week of their payment.`
    : `You cancelled this sale${on}, because it wasn't sent.`;
  if (by === "seller" && (reason === "buyer_default" || reason === "fell_through")) return seller
    ? `This sale was cancelled${on}: you told us it wasn't going ahead, and your buyer didn't answer within 3 days.`
    : `This sale was cancelled${on}: the seller told us it wasn't going ahead, and you didn't answer within 3 days.`;
  if (by === "seller") return seller ? `You cancelled this sale${on}.` : `The seller cancelled this sale${on}.`;
  return `This sale was cancelled${on}.`;
}
/** A cancelled sale's refund: what the seller owes (the price and the shipping, once it was paid for), or the day they
 *  said they'd refunded it. Null when nothing was paid. */
export function refundLine(total: number | null | undefined, refundedDay: string | null | undefined, seller: boolean): string | null {
  if (total == null) return null;
  const m = moneyAuto(total), d = enquiryDay(String(refundedDay ?? ""));
  if (d) return seller ? `You told your buyer you refunded them on ${d}.` : `The seller says they refunded your ${m} on ${d}. Check your bank account.`;
  return seller
    ? `Refund them the full ${m} straight away, only to the account it came from (never to a different one someone asks for), then tell them here that you have.`
    : `The seller must refund your ${m} straight away, to the account it came from.`;
}
