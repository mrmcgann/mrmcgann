import type { Fees } from "@/lib/types";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** How money is taken (Admin → Fees & settings). "hold" (the default since migration 40, like Truck Dealers Australia):
 *  bid with a verified ID and a credit or debit card on file; when you win, an amount is held on the card and the whole
 *  price is paid by PayID or bank transfer. "transfer" (like Turners): no card, pay it all by transfer. "deposit": a
 *  refundable bidding deposit first. "card": the old way. */
export type PayMode = "transfer" | "deposit" | "card" | "hold" | "direct";
export const payMode = (f: Pick<Fees, "pay_mode">): PayMode =>
  (f.pay_mode === "card" ? "card" : f.pay_mode === "deposit" ? "deposit" : f.pay_mode === "hold" ? "hold" : f.pay_mode === "direct" ? "direct" : "transfer");

/** An invoice's GST lines: an admin fee before GST (invoices.admin_gst, from migration 40) has its GST in invoices.gst
 *  with the premium's; an older one includes its GST (one eleventh of it). The total GST adds the vehicle's, if any. */
export function invoiceGst(inv: { gst: number | string; admin_fee: number | string; admin_gst?: boolean | null; vehicle_gst?: number | string | null }) {
  const admin = Number(inv.admin_fee) || 0;
  const before = !!inv.admin_gst && admin > 0;
  return {
    gstLabel: before ? "GST on premium and admin fee" : "GST on premium",
    adminLabel: before ? "Admin fee" : "Admin fee (incl. GST)",
    total: Math.round((Number(inv.gst) + (before ? 0 : Math.round((admin / 11) * 100) / 100) + Number(inv.vehicle_gst || 0)) * 100) / 100,
  };
}

/** The premium rate for a winning bid: one rate, or the lower rate on a whole bid above the tier (13.5% up to and
 *  including $40,000, 9.9% above). Mirrors public.price_breakdown_with(). */
export function premiumRate(price: number, f: Pick<Fees, "premium_rate" | "premium_rate_high" | "premium_tier">): number {
  // a tier is on only with a rate and a tier above nothing (empty or 0 means one rate for every price), as in SQL
  const hi = Number(f.premium_rate_high), tier = Number(f.premium_tier);
  return hi > 0 && tier > 0 && price > tier ? hi : Number(f.premium_rate) || 0;
}

/** The hold on a winner's card: hold_amount, or hold_high when the price is hold_high_from or more, never more than the
 *  invoice. Mirrors public.hold_for_with(). */
export function holdFor(price: number, total: number, f: Pick<Fees, "hold_amount" | "hold_high" | "hold_high_from">): number {
  const amt = price >= (f.hold_high_from ?? 100000) ? (f.hold_high ?? 5000) : (f.hold_amount ?? 1000);
  return Math.max(Math.min(total, amt), 0);
}

/** The bidding deposit needed to bid, buy or offer an amount. Mirrors public.deposit_for_with(). */
export function depositFor(amount: number, f: Fees): number {
  if (!(amount > 0)) return 0;
  const rate = f.deposit_rate ?? 0.1, min = f.deposit_min ?? 500, cap = f.deposit_cap ?? 0;
  const need = Math.max(min, Math.ceil(amount * rate));
  return cap > 0 ? Math.min(need, cap) : need;
}

/** The most someone can bid with this much free deposit (null = no limit). Mirrors public.deposit_summary(). */
export function bidLimit(available: number, f: Fees): number | null {
  const rate = f.deposit_rate ?? 0.1, min = f.deposit_min ?? 500, cap = f.deposit_cap ?? 0;
  if (cap > 0 && available >= cap) return null;
  if (available < min || rate <= 0) return 0;
  return Math.floor(available / rate);
}

/** The deposit to pay for a bid limit the bidder chooses (at the cap there's no limit at all). */
export const depositForLimit = (limit: number, f: Fees) => depositFor(limit, f);

// Mirrors public.price_breakdown_with() in the database. Used for the live all-in preview.
// The buyer's premium is the premium rate of the price (one rate, or since migration 40 a lower rate on a whole bid
// above the tier; with a floor where there is one) plus the vehicle's transport to our depot, with GST on all of it.
// The floor applies to OUR cut before the transport is added. With admin_gst (migration 40) the admin fee is before
// GST and GST is added to it too; fees locked before carry no admin_gst and price exactly as they did.
// With deposits, cardAmount is the part that comes from the bidding deposit; balanceDue is paid by transfer
// (with "transfer" and "hold", that's everything: a hold on the card isn't a payment). hold is the amount held on the
// winner's card in the "hold" mode.
export function priceBreakdown(price: number, f: Fees) {
  const rate = premiumRate(price, f);
  const transport = Math.max(0, r2(Number(f.transport) || 0));
  const premium = r2(Math.max(r2(price * rate), Number(f.premium_min) || 0) + transport);
  const adminFee = Number(f.admin_fee) || 0;
  const adminGst = f.admin_gst === true;
  const gst = r2((premium + (adminGst ? adminFee : 0)) * 0.1);
  const subtotal = r2(price + premium + gst + adminFee);
  const pm = payMode(f);
  const base = { price, rate, premium, transport, gst, adminFee, adminGst, subtotal };
  if (pm === "transfer" || pm === "hold") {
    return {
      ...base, mode: "deposit" as "card" | "deposit", cardBase: 0, surcharge: 0,
      cardAmount: 0, balanceDue: subtotal, total: subtotal, payMode: pm as PayMode, hold: pm === "hold" ? holdFor(price, subtotal, f) : 0,
    };
  }
  if (pm === "deposit") {
    const fromDeposit = Math.min(depositFor(price, f), subtotal);
    return {
      ...base, mode: "deposit" as "card" | "deposit", cardBase: fromDeposit, surcharge: 0,
      cardAmount: fromDeposit, balanceDue: r2(subtotal - fromDeposit), total: subtotal, payMode: "deposit" as PayMode, hold: 0,
    };
  }
  const mode: "card" | "deposit" = subtotal < f.card_limit ? "card" : "deposit";
  const cardBase = mode === "card" ? subtotal : subtotal < f.nrd_split ? f.nrd_low : f.nrd_high;
  const surcharge = r2(cardBase * f.surcharge_rate);
  return {
    ...base, mode, cardBase, surcharge,
    cardAmount: r2(cardBase + surcharge), balanceDue: r2(subtotal - cardBase), total: r2(subtotal + surcharge), payMode: "card" as PayMode, hold: 0,
  };
}

/** The premium's percentages as the law asks them stated (MDCA Regulation 2014 (Qld) s 6): "13.5% (bids up to and
 *  including $40,000) or 9.9% (higher bids)", or one rate. */
export function premiumRates(f: Pick<Fees, "premium_rate" | "premium_rate_high" | "premium_tier">): string {
  const pc = (x: number) => `${Math.round(x * 1000) / 10}%`;
  if (f.premium_rate_high != null && f.premium_tier != null) {
    return `${pc(Number(f.premium_rate))} of bids up to and including $${Number(f.premium_tier).toLocaleString("en-AU")}, ${pc(Number(f.premium_rate_high))} of higher bids`;
  }
  return pc(Number(f.premium_rate));
}

// How money is taken is the same for every vehicle; only the fees are locked per vehicle.
const GLOBAL_KEYS = new Set(["pay_mode", "deposit_rate", "deposit_min", "deposit_cap", "hold_amount", "hold_high", "hold_high_from", "hold_days"]);
// Keys that apply to a listing only if it was locked with them (migration 40); the SQL mirror removes them the same way.
const LOCKED_ONLY = new Set(["premium_rate_high", "premium_tier", "admin_gst"]);
const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** The fees locked on a vehicle when it went live (lots.fees), over today's fees, with its transport to our depot.
 *  A fee change never applies to a vehicle already listed, so every price shown for it uses these. Listings that
 *  went live before the transport was part of the premium carry none; a draft shows the amount entered so far.
 *  Mirrors public.lot_price_breakdown(). */
export function lotFees(f: Fees, lot?: { fees?: Partial<Record<keyof Fees, number | string | boolean>> | null; transport_fee?: number | string | null } | null): Fees {
  if (!lot) return f;
  const out = { ...f } as Record<string, unknown>;
  if (lot.fees) {
    // a listing locked before the tiers and the admin fee's GST (migration 40) prices as it did: those come only
    // from its own locked fees
    for (const k of LOCKED_ONLY) delete out[k];
    for (const [k, v] of Object.entries(lot.fees)) {
      if (GLOBAL_KEYS.has(k) || k === "transport") continue;
      if (k === "admin_gst") { out[k] = v === true || v === "true"; continue; }
      if ((k in out || LOCKED_ONLY.has(k)) && num(v) !== null) out[k] = Number(v);
    }
    out.transport = num(lot.fees.transport) ?? 0;
  } else if (lot.fees === null || lot.transport_fee != null) {
    out.transport = num(lot.transport_fee) ?? 0;
  }
  return out as unknown as Fees;
}

/** What the cheapest competitor charges a buyer over the hammer at this price, GST inclusive, from the benchmark
 *  in settings. Mirrors public.market_fee(). */
const HEAVY = new Set(["trucks", "buses", "machinery", "trailers", "caravans", "boats"]);

export const marketFee = (price: number, f: Fees, category?: string | null) => {
  // The bands are the car schedules. Anything heavy goes through everyone's industrial books, where the thinnest
  // rate on offer is about 9.9% -- which is why a big tow is affordable on a truck and impossible on a cheap car.
  if (category && HEAVY.has(category)) return r2(price * (Number(f.benchmark?.heavy_rate) || 0));
  const band = (f.benchmark?.bands || []).slice().sort((a, b) => (a.to || 0) - (b.to || 0)).find((b) => price <= (b.to || 0));
  if (band) return r2(band.fee != null ? Number(band.fee) : price * (Number(band.rate) || 0));
  return r2((Number(f.benchmark?.flat) || 0) + price * (Number(f.benchmark?.rate) || 0));
};

/** Does our all-in beat theirs at this price? Mirrors public.beats_market(), including that an unset benchmark
 *  never blocks anything: the check is a floor on our own discipline, not a kill switch. */
export const beatsMarket = (price: number, f: Fees, category?: string | null) =>
  !f.benchmark || priceBreakdown(price, f).total - price < marketFee(price, f, category);
