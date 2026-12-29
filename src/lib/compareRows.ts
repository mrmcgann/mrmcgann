// The compare page's rows in the marketplace, both websites': the price (what the buyer pays the seller: there are no
// buyer fees), how it's selling, then the facts the seller gave, how it gets to the buyer and how they pay. Nothing the
// marketplace doesn't do (no all-in price, estimate, grade, inspection or depot). A row nobody's listing has is left out.
import { money, km } from "./format.ts";
import { CAT, kindLabel } from "./vehicles.ts";
import { SELLER_TYPE, type SellerType } from "./listing.ts";
import { deliveryLines, paymentLines } from "./listItem.ts";
import { CAR_RATINGS, safetyCell } from "./carRatings.ts";
import { askingText, askingView } from "./priceWays.ts";
import { CONDITION_WORDS, conditionWord } from "./newOrUsed.ts";

export interface CompareLot {
  id: number; status: string; current_bid?: number | null; start_price?: number | null; buy_now_price?: number | null; sold_price?: number | null;
  method?: string | null; asking_price?: number | null; price_type?: string | null; near_offer?: boolean | null;
  bid_count?: number | null; has_reserve?: boolean | null; reserve_met?: boolean | null; ends_at?: string | null;
  year?: number | null; category: string; kind?: string | null; odometer?: number | null; hours?: number | null;
  transmission?: string | null; fuel?: string | null; drive?: string | null; engine?: string | null; engine_cc?: number | null;
  safety?: number | null; safety_top?: number | null; condition?: string | null;
  seller_type?: string | null; suburb?: string | null; state?: string | null;
  pickup?: string | null; shipping?: unknown; ship_arrange?: boolean | null; pay_methods?: string[] | null; pay_note?: string | null;
}
export interface CompareRow { label: string; cells: (string | null)[] }

const n = (v: number | string | null | undefined) => Number(v) || 0;

/** What it costs now: its sale price (one sold by an offer keeps it private), the current bid, the price bidding starts at,
 *  or its asking price. */
export function comparePrice(l: CompareLot): string {
  if (l.status === "sold") return n(l.sold_price) > 0 ? `${money(n(l.sold_price))} (sold)` : "Sold";
  // plus GST, the full price is beside it; on application, there's none (migration 164)
  if (l.method === "classified") return askingView(l).poa ? askingText(l) : `${askingText(l)} (asking${l.near_offer ? ", or near offer" : ""})`;
  return n(l.bid_count) > 0 ? `${money(n(l.current_bid))} (current bid)` : `${money(Math.max(n(l.current_bid), n(l.start_price)))} (starting price)`;
}

/** How it's selling: when it closes (in the reader's own time, `when`), or what happened. */
export function compareStatus(l: CompareLot, when: (iso: string) => string): string {
  if (l.status === "live" && l.method === "classified") return "For sale: contact the seller";
  if (l.status === "live") return l.ends_at ? `Closes ${when(l.ends_at)}` : "Open";
  return ({ sold: "Sold", referred: "Waiting on the seller", offers: "Taking offers", scheduled: "Starting soon" } as Record<string, string>)[l.status] || "Closed";
}

export function marketCompareRows(lots: CompareLot[], when: (iso: string) => string): CompareRow[] {
  const buyNowOpen = (l: CompareLot) => l.status === "live" && n(l.buy_now_price) > 0 && n(l.current_bid) < n(l.buy_now_price);
  const rows: CompareRow[] = [
    { label: "Price", cells: lots.map(comparePrice) },
    ...(lots.some(buyNowOpen) ? [{ label: "Buy Now", cells: lots.map((l) => (buyNowOpen(l) ? money(n(l.buy_now_price)) : "No")) }] : []),
    { label: "Buyer fees", cells: lots.map(() => "None") },
    { label: "Status", cells: lots.map((l) => compareStatus(l, when)) },
    { label: "Reserve", cells: lots.map((l) => (l.method === "classified" ? "None (asking price)" : !l.has_reserve ? "No reserve" : l.reserve_met ? "Reserve met" : "Reserve not met")) },
    { label: "Bids", cells: lots.map((l) => (l.method === "classified" ? "No bidding" : String(n(l.bid_count)))) },
    // new, a demonstrator or used (migration 168), once one of them isn't used
    ...(lots.some((l) => l.condition === "new" || l.condition === "demo") ? [{ label: CONDITION_WORDS.label, cells: lots.map((l) => conditionWord(l.condition || "used")) }] : []),
    { label: "Year", cells: lots.map((l) => (l.year ? String(l.year) : null)) },
    { label: "Type", cells: lots.map((l) => kindLabel(l.category, l.kind) || CAT[l.category]?.label || null) },
    { label: "Odometer", cells: lots.map((l) => (l.odometer != null ? km(l.odometer) : l.hours != null ? `${n(l.hours).toLocaleString("en-AU")} hrs` : null)) },
    { label: "Transmission", cells: lots.map((l) => l.transmission || null) },
    { label: "Fuel", cells: lots.map((l) => l.fuel || null) },
    { label: "Drive", cells: lots.map((l) => l.drive || null) },
    { label: "Engine", cells: lots.map((l) => [l.engine, l.engine_cc ? `${n(l.engine_cc).toLocaleString("en-AU")} cc` : null].filter(Boolean).join(" · ") || null) },
    ...(lots.some((l) => l.safety) ? [{ label: CAR_RATINGS.safety, cells: lots.map(safetyCell) }] : []),
    { label: "Seller", cells: lots.map((l) => (l.seller_type ? SELLER_TYPE[l.seller_type as SellerType] || null : null)) },
    { label: "Location", cells: lots.map((l) => [l.suburb, l.state].filter(Boolean).join(", ") || null) },
    { label: "Pick-up and shipping", cells: lots.map((l) => deliveryLines(l).join(". ")) },
    { label: "Payment", cells: lots.map((l) => paymentLines(l).join(", ")) },
  ];
  return rows.filter((r) => r.cells.some((c) => c !== null && c !== ""));
}
