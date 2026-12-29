// List an item, the reference site's way (migration 52; register section 27): the steps, the checks and the words. Pure: the
// website's form, the server's route and the app all use it, so a draft is checked the same everywhere.

import { CAT, OWN_BRAND, PARTS_CATEGORIES, ROAD_VEHICLES, kindLabel, type CategoryKey } from "./vehicles.ts";
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { RUN_DAYS_MIN, RUN_DAYS_MAX, DEFAULT_RUN_DAYS, DEFAULT_END_HOUR } from "./listingPlans.ts";
import { LISTING_WORDS, excludesRights, listingWordsProblem, rightsProblem } from "./listingWords.ts";
import { moneyAuto } from "./format.ts";
import { cleanPlate, cleanVin, identityProblem } from "./background.ts";
import { conditionProblem, conditionWord, saysCondition, type Condition } from "./newOrUsed.ts";
import { beforeGst, fullPrice, priceTypeOf, priceWayProblem, type PriceType } from "./priceWays.ts";
import { SHIP_DESTS, SHIP_MAX, SHIP_WORDS, combineLine, destOnly, dispatchLine, pickupFrom, shipTimeLabel, type ShipPer } from "./shipping.ts";

export type Pickup = "allowed" | "must" | "none";
/** How it's sold, the reference site's way (migration 64): by auction, or with an asking price (a classified); and parts
 *  and accessories Buy Now only, one or several the same (migration 89: the reference site's multiple-quantity listings). */
export type SaleKind = "auction" | "classified" | "buynow";
export type PayMethod = "bank" | "payid" | "cash" | "other";
/** A shipping cost: its words, its price, and where it delivers to when its template says (migration 94: "AU" for
 *  Australia-wide, or one state; List an item's own costs don't, and keep one they were given). */
export interface ShipOption { label: string; cost: number; to?: string }

/** Everything the seller fills in. Numbers arrive as text from the form and are checked here. */
export interface ListingForm {
  category: CategoryKey | "";
  kind: string;
  title: string;
  subtitle: string;
  description: string;
  /** new, a demonstrator or used (newOrUsed.ts): parts and gear always say, and everything else since migration 168 */
  condition: "" | Condition;
  make: string; model: string; variant: string; year: string;
  odometer: string; hours: string; transmission: string; fuel: string; colour: string;
  engine_cc: string; gvm_kg: string; berths: string; length_m: string; lams: "" | "yes" | "no";
  registration: "" | "registered" | "unregistered"; rego_plate: string; rego_expiry: string;
  /** the state it's registered in (the listing's own state unless they say), and its VIN or chassis number: what its
   *  background check goes by (migration 157; background.ts) */
  rego_state: string; vin: string;
  suburb: string; state: string; postcode: string;
  sale: SaleKind; asking_price: string; near_offer: boolean; show_phone: boolean;
  /** how an asking price shows (migration 164; priceWays.ts): the full price; plus GST, when the dealer gives the price
   *  before it (asking_price is still the full price, GST in it); or on application, for something new (`condition`) */
  price_type: PriceType; price_before_gst: string;
  /** buyers can make an offer (migration 150): a private seller's choice; a business's listing never takes them */
  takes_offers: boolean;
  start_price: string; reserve: string; buy_now: string;
  /** how many, Buy Now only (1 to QUANTITY_MAX) */
  quantity: string;
  run_days: string; end_hour: string;
  pickup: Pickup; shipping: ShipOption[]; ship_arrange: boolean;
  /** free shipping Australia-wide, and on a Buy Now only listing of more than one whether a shipping cost is each item's
   *  or the order's (migration 90: the reference site's shipping) */
  ship_free: boolean; ship_per: ShipPer;
  pay_methods: PayMethod[]; pay_note: string;
}

export const BLANK_LISTING: ListingForm = {
  category: "", kind: "", title: "", subtitle: "", description: "", condition: "",
  make: "", model: "", variant: "", year: "", odometer: "", hours: "", transmission: "", fuel: "", colour: "",
  engine_cc: "", gvm_kg: "", berths: "", length_m: "", lams: "",
  registration: "", rego_plate: "", rego_expiry: "", rego_state: "", vin: "",
  suburb: "", state: "", postcode: "",
  sale: "auction", asking_price: "", near_offer: false, show_phone: true, takes_offers: false, price_type: "asking", price_before_gst: "",
  start_price: "", reserve: "", buy_now: "", quantity: "1",
  run_days: String(DEFAULT_RUN_DAYS), end_hour: String(DEFAULT_END_HOUR),
  pickup: "allowed", shipping: [], ship_arrange: false, ship_free: false, ship_per: "item", pay_methods: ["bank"], pay_note: "",
};

/** The steps, in order, as the form shows them. */
export const LIST_STEPS: [key: "category" | "details" | "photos" | "price" | "delivery" | "confirm", label: string][] = [
  ["category", "Category"], ["details", "Details"], ["photos", "Photos"], ["price", "Price"], ["delivery", "Shipping & payment"], ["confirm", "Promote & list"],
];

/** The ways to sell, with what each means (the price step shows those its category has: saleKindsFor()). */
export const SALE_KINDS: [SaleKind, string, string][] = [
  ["auction", "Auction", "Buyers bid, and it sells to the highest bidder when it closes, if your reserve is met. Add Buy Now and offers if you like."],
  ["classified", "Asking price", "Buyers ring or email you, and you sell it between you: the price, the payment and the pick-up. It runs up to 90 days, and you take it down once it's sold."],
  ["buynow", "Buy Now only", "Buyers buy it straight away at your price, with no bidding. Sell one, or several the same: each buyer chooses how many, and it closes once they've all sold."],
];
/** Whether a category can have an asking price: anything but parts and gear (the reference site's general items are auctions). */
export const canAsk = (category: string) => !!category && !isPartsCategory(category);
/** Whether a category can be Buy Now only, with a quantity: parts and gear, as the reference site's general items. */
export const canBuyOnly = (category: string) => isPartsCategory(category);
/** The ways a category sells, in the order the price step shows them. */
export const saleKindsFor = (category: string): SaleKind[] => (canBuyOnly(category) ? ["auction", "buynow"] : ["auction", "classified"]);
/** The most of one thing a Buy Now only listing holds (the reference site's 1,000). */
export const QUANTITY_MAX = 1000;

export const PICKUP: [Pickup, string][] = [["allowed", "The buyer can pick it up"], ["must", "The buyer must pick it up"], ["none", "No pick-ups: I'll send it"]];
export const PICKUP_LINE: Record<Pickup, string> = { allowed: "Pick-up available", must: "Buyer must pick up", none: "No pick-ups" };
export const PAY_METHODS: [PayMethod, string][] = [["bank", "Bank transfer"], ["payid", "PayID"], ["cash", "Cash on pick-up"], ["other", "Other (say how)"]];
export const PAY_LABEL: Record<PayMethod, string> = Object.fromEntries(PAY_METHODS) as Record<PayMethod, string>;
export const STATES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];

/** Parts and gear: no year or registration to ask for; new or used instead. */
export const isPartsCategory = (c: string) => (PARTS_CATEGORIES as string[]).includes(c);
/** How parts and gear use their make, model and variant (migration 155): what a car's or a motorbike's part suits, a boat
 *  part's or a car stereo's own brand and model (a Yamaha F90, a Pioneer DMH-Z5350BT), and gear's brand and size. Each row
 *  as the listing's details show it, on every platform. */
export const partRows = (category: string): { label: string; of: ("make" | "model" | "variant")[] }[] =>
  category === "motorbike-gear" ? [{ label: "Brand", of: ["make"] }, { label: "Size", of: ["variant"] }]
    : OWN_BRAND.includes(category as CategoryKey) ? [{ label: "Brand", of: ["make"] }, { label: "Model", of: ["model"] }]
      : [{ label: "Suits", of: ["make", "model"] }];
/** Whether its make is its own brand (a Yamaha outboard, a Shoei helmet, a Pioneer head unit), not what it suits (a bull bar
 *  for a HiLux). */
export const ownBrand = (category: string) => (OWN_BRAND as string[]).includes(category);
/** The details table of a part or gear: new or used, its type, then what it suits or its own brand, model and size. */
export const partFacts = (lot: { category: string; kind?: string | null; condition?: string | null; make?: string | null; model?: string | null; variant?: string | null }): [string, string | null][] => [
  ["Condition", conditionWord(lot.condition)], ["Type", kindLabel(lot.category, lot.kind) || null],
  ...partRows(lot.category).map((r): [string, string | null] => [r.label, r.of.map((k) => lot[k]).filter(Boolean).join(" ") || null]),
];
/** A road vehicle someone registers (so the listing says whether it is). */
export const isRoadVehicle = (c: string) => (ROAD_VEHICLES as string[]).includes(c);

/** Choosing new, a demonstrator or used (newOrUsed.ts): something new has never been registered, so that's answered with it
 *  while it hasn't been. */
export const pickCondition = (f: Pick<ListingForm, "category" | "registration">, c: Condition): Partial<ListingForm> =>
  c === "new" && isRoadVehicle(f.category) && !f.registration ? { condition: c, registration: "unregistered" } : { condition: c };

/** The fields the details step asks for, by category (from its meter and extras in vehicles.ts). */
export function detailFields(category: string): (keyof ListingForm)[] {
  if (isPartsCategory(category)) return ["condition", ...partRows(category).flatMap((r) => r.of)];
  const c = CAT[category];
  if (!c) return [];
  const f: (keyof ListingForm)[] = saysCondition(category) ? ["condition", "make", "model", "variant", "year"] : ["make", "model", "variant", "year"];
  if (c.usage === "km") f.push("odometer");
  if (c.usage === "hours" || c.extras.includes("hours")) f.push("hours");
  if (["cars", "specialist-cars", "wrecked-cars", "trucks", "buses"].includes(category)) f.push("transmission", "fuel");
  if (c.extras.includes("cc")) f.push("engine_cc");
  if (c.extras.includes("lams")) f.push("lams");
  if (c.extras.includes("gvm")) f.push("gvm_kg");
  if (c.extras.includes("berths")) f.push("berths");
  if (c.extras.includes("length")) f.push("length_m");
  if (category !== "aircraft") f.push("colour");
  if (isRoadVehicle(category)) f.push("registration");
  return f;
}

const num = (v: string) => { const n = Number(String(v ?? "").replace(/[^0-9.]/g, "")); return String(v ?? "").trim() === "" || !Number.isFinite(n) ? null : n; };
const whole = (v: string) => { const n = num(v); return n == null ? null : Math.round(n); };
const thisYear = () => new Date().getFullYear();

/** A title from the details, the way the reference site titles a vehicle ("2018 Toyota HiLux SR5"). */
export function suggestTitle(f: Pick<ListingForm, "category" | "year" | "make" | "model" | "variant" | "kind">): string {
  if (isPartsCategory(f.category)) return "";
  return [f.year, f.make, f.model, f.variant].map((x) => String(x || "").trim()).filter(Boolean).join(" ").slice(0, 80);
}

/**
 * The title from the details, to use in place of theirs: only while theirs leaves some of it out ("2018 Toyota HiLux" is
 * never offered in place of "Toyota HiLux SR5 2018").
 */
export function offerTitle(f: Pick<ListingForm, "category" | "year" | "make" | "model" | "variant" | "kind" | "title">): string {
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const offer = suggestTitle(f), has = new Set(words(f.title));
  return words(offer).some((w) => !has.has(w)) ? offer : "";
}

/** The details a listing's title can say (register section 105). */
export const TITLE_FILLS = ["year", "make", "model"] as const;
export type TitleFill = Partial<Record<(typeof TITLE_FILLS)[number], string>>;

/**
 * The form with what its title says (its year, make and model: readTitle() in titleCategory.ts, from POST
 * /api/listings/category) in the details its category asks for. What the seller typed always stays, and so does one they
 * cleared: only an empty detail, or one filled from an earlier title (`before`), changes. `filled` is what's there from
 * the title now.
 */
export function fillFromTitle(f: ListingForm, says: TitleFill, before: TitleFill = {}): { form: ListingForm; filled: TitleFill } {
  const asks = detailFields(f.category), form = { ...f }, filled: TitleFill = {};
  for (const k of TITLE_FILLS) {
    const now = f[k].trim(), was = before[k] || "", said = says[k] || "";
    if (now && now !== was) continue;
    if (!asks.includes(k)) { if (now) form[k] = ""; continue; }
    // taken out by the seller, and the title still says it
    if (!now && was && said === was) { filled[k] = was; continue; }
    form[k] = said;
    if (said) filled[k] = said;
  }
  return { form, filled };
}

/** Whether any of what the title filled in is still there, for the line that says so. */
export const filledIn = (f: ListingForm, filled: TitleFill) => TITLE_FILLS.some((k) => !!filled[k] && f[k] === filled[k]);

/** A suggested category's picture when its kind has one of its own: a ute for a ute, not a car. */
export const KIND_ART: Record<string, "ute" | "van"> = { ute: "ute", van: "van" };

/** Shipping options, tidied: up to ten (the reference site's; migration 90), each with a label and a price (0 is free). */
export function cleanShipping(list: unknown): ShipOption[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, SHIP_MAX).map((o): ShipOption => {
    const to = String((o as ShipOption)?.to ?? "").trim().toUpperCase();
    return { label: String((o as ShipOption)?.label ?? "").trim().slice(0, 40), cost: Math.round((num(String((o as ShipOption)?.cost ?? "")) ?? -1) * 100) / 100,
      ...(SHIP_DESTS.includes(to) ? { to } : {}) };
  }).filter((o) => o.label.length >= 2 && o.cost >= 0 && o.cost <= 20000);
}

const CONTACT = /(@|https?:\/\/|www\.|\.com\b|\.au\b)/i;
/** A phone number, email or website in a seller's words (buyers contact them through Tyrebiter). */
export const hasContact = (s: string) => CONTACT.test(s) || /\d{8,}/.test(String(s).replace(/[\s().+-]/g, ""));

/** Who's selling, for the rules that depend on it: a business never says its buyers have no refunds, returns, warranty or
 *  guarantees, or that it's sold as is (migration 112; a member's membership, migration 87; a stock file's is a business's). */
export interface ListingSeller {
  business?: boolean;
  /** background checks are on, so a road vehicle gives its number plate or its VIN (migration 157: the websites', apps' and
   *  business API's listings; a stock file's row without one is listed, and its buyers are told there's no check) */
  identity?: boolean;
  /** the ways this seller's asking prices can show (seller_price_ways(): a dealer package's, migration 164); only the full
   *  price when it isn't given */
  ways?: readonly string[] | null;
}

/** What's wrong with a step (null when it's fine). The server checks every step before saving or listing. */
export function stepProblem(step: (typeof LIST_STEPS)[number][0], f: ListingForm, seller?: ListingSeller): string | null {
  if (step === "category") {
    if (!f.category || !MARKET_CATEGORIES.includes(f.category as CategoryKey)) return "Choose a category.";
    if (!f.kind || !CAT[f.category]?.kinds.some(([k]) => k === f.kind)) return `Choose what kind of ${CAT[f.category]?.one || "item"} it is.`;
    return null;
  }
  if (step === "details") {
    const title = f.title.trim();
    if (title.length < 5 || title.length > 80) return "The title is 5 to 80 characters.";
    if (hasContact(title) || hasContact(f.subtitle)) return "Leave phone numbers, emails and websites out of the title and subtitle: buyers contact you through Tyrebiter.";
    // the reference site's word rules (migration 112): the subtitle's length, no word over 20 characters, no "<" or ">" in a subtitle
    const words = listingWordsProblem(title, f.subtitle, null, false);
    if (words) return words;
    if (f.description.trim().length < 20) return "Describe it in a sentence or two at least: its condition, what's included and anything a buyer should know.";
    if (f.description.length > 6000) return "The description is up to 6,000 characters.";
    if (hasContact(f.description)) return "Leave phone numbers, emails and websites out of the description: buyers ask through Tyrebiter.";
    // a business's buyers have the consumer guarantees whatever its listing says (a private seller may sell as is)
    const rights = seller?.business ? rightsProblem(title, f.subtitle, f.description) : null;
    if (rights) return rights;
    const fields = detailFields(f.category);
    // new, a demonstrator or used (newOrUsed.ts): a part or gear always says; anything else is checked with its registration
    const condition = conditionProblem(f, !!seller?.business);
    if (condition && isPartsCategory(f.category)) return condition;
    if (!isPartsCategory(f.category)) {
      if (fields.includes("make") && f.make.trim().length < 2) return "Add the make.";
      const y = whole(f.year);
      if (fields.includes("year") && (y == null || y < 1900 || y > thisYear() + 1)) return "Add the year it was built.";
      const odo = whole(f.odometer);
      if (f.odometer.trim() && (odo == null || odo < 0 || odo > 3_000_000)) return "Check the odometer reading.";
      const hrs = whole(f.hours);
      if (f.hours.trim() && (hrs == null || hrs < 0 || hrs > 200_000)) return "Check the hours.";
      if (fields.includes("registration") && !f.registration) return "Say whether it's registered.";
      if (f.registration === "registered" && f.rego_expiry && !/^\d{4}-\d{2}-\d{2}$/.test(f.rego_expiry)) return "Check the registration expiry date.";
      if (condition) return condition;
      const identity = identityProblem(f, !!seller?.identity);
      if (identity) return identity;
    }
    if (f.suburb.trim().length < 2 || !STATES.includes(f.state) || !/^\d{4}$/.test(f.postcode)) return "Add the suburb, state and postcode where it is.";
    return null;
  }
  if (step === "price") {
    if (f.sale === "buynow") {
      if (!canBuyOnly(f.category)) return "Buy Now only is for parts and gear. Choose an auction or an asking price.";
      const price = whole(f.buy_now), qty = whole(f.quantity);
      if (price == null || price < 1) return "Set the Buy Now price.";
      if (price > 5_000_000) return "Check the Buy Now price.";
      if (qty == null || qty < 1 || qty > QUANTITY_MAX || String(f.quantity).includes(".")) return `Say how many you've got, from 1 to ${QUANTITY_MAX.toLocaleString("en-AU")}.`;
      const days = whole(f.run_days), hour = whole(f.end_hour);
      if (days == null || days < RUN_DAYS_MIN || days > RUN_DAYS_MAX) return `It runs ${RUN_DAYS_MIN} to ${RUN_DAYS_MAX} days.`;
      if (hour == null || hour < 0 || hour > 23) return "Choose the hour it closes.";
      return null;
    }
    if (f.sale === "classified") {
      if (!canAsk(f.category)) return "Parts and gear sell by auction (or Buy Now), not with an asking price.";
      // plus GST, or on application (migration 164): who can, for what, and the price before GST
      const way = priceWayProblem(f, seller?.ways);
      if (way || f.price_type === "plus_gst" || f.price_type === "poa") return way;
      const asking = whole(f.asking_price);
      if (asking == null || asking < 1) return "Set the asking price.";
      if (asking > 10_000_000) return "Check the asking price.";
      return null;
    }
    const start = whole(f.start_price), reserve = whole(f.reserve), buyNow = whole(f.buy_now);
    if (start == null || start < 1) return "Set a starting price of at least $1.";
    if (start > 5_000_000) return "Check the starting price.";
    if (f.reserve.trim() && (reserve == null || reserve < start)) return "The reserve can't be below the starting price.";
    if (f.buy_now.trim() && (buyNow == null || buyNow <= start)) return "The Buy Now price is more than the starting price.";
    if (buyNow != null && reserve != null && buyNow < reserve) return "The Buy Now price can't be below your reserve.";
    const days = whole(f.run_days), hour = whole(f.end_hour);
    if (days == null || days < RUN_DAYS_MIN || days > RUN_DAYS_MAX) return `It runs ${RUN_DAYS_MIN} to ${RUN_DAYS_MAX} days.`;
    if (hour == null || hour < 0 || hour > 23) return "Choose the hour it closes.";
    return null;
  }
  if (step === "delivery") {
    // a buyer who must pick it up has no shipping to choose (listingRow() leaves it off)
    if (f.pickup !== "must") {
      const sent = f.shipping || [];
      if (sent.length > SHIP_MAX) return `Offer up to ${SHIP_MAX} shipping options.`;
      const ship = cleanShipping(sent);
      if (ship.length !== sent.length) return "Each shipping option needs a description (like \"Sydney metro\") and a price ($0 for free).";
      if (f.ship_free && (ship.length || f.ship_arrange)) return "Choose one: free shipping, your shipping costs, or shipping you'll arrange later.";
      if (f.pickup === "none" && !ship.length && !f.ship_arrange && !f.ship_free) return "With no pick-ups, offer shipping: free, your shipping costs, or shipping you'll arrange later.";
      // a business's shipping options show on its listing, so its buyers' rights stand there too (migration 116)
      if (seller?.business && ship.some((o) => excludesRights(o.label))) return LISTING_WORDS.rights("shipping options");
    }
    if (!f.pay_methods.length) return "Choose at least one way the buyer can pay you.";
    if (f.pay_methods.includes("other") && f.pay_note.trim().length < 3) return "Say what the other way to pay is.";
    if (hasContact(f.pay_note)) return "Leave phone numbers, emails and websites out of how to pay.";
    // a business's note on how to pay shows on its listing, so its buyers' rights stand there too (migration 115)
    if (seller?.business && f.pay_methods.includes("other") && excludesRights(f.pay_note)) return LISTING_WORDS.rights("other way to pay");
    return null;
  }
  return null;
}

/** The first problem in the whole form, with the step it's on. */
export function listingProblem(f: ListingForm, seller?: ListingSeller): { step: (typeof LIST_STEPS)[number][0]; problem: string } | null {
  for (const [step] of LIST_STEPS) {
    const p = stepProblem(step, f, seller);
    if (p) return { step, problem: p };
  }
  return null;
}

/** The form as the lots row it becomes (the server adds the seller, status and backdrop). */
export function listingRow(f: ListingForm) {
  const parts = isPartsCategory(f.category);
  const c = CAT[f.category];
  const reg = !parts && isRoadVehicle(f.category) ? f.registration || null : null;
  const asking = f.sale === "classified" && !parts;
  const buyOnly = f.sale === "buynow" && parts;
  // the full price whichever way it shows, and none on application (migration 164)
  const way = asking ? priceTypeOf(f) : "asking", poa = way === "poa";
  const price = !asking || poa ? null : way === "plus_gst" ? fullPrice(whole(f.price_before_gst), whole(f.asking_price)) : whole(f.asking_price);
  return {
    method: asking ? "classified" : buyOnly ? "buynow" : "auction",
    asking_price: price, price_type: way, near_offer: asking && !poa && !!f.near_offer, show_phone: f.show_phone !== false,
    takes_offers: !!f.takes_offers,
    category: f.category, kind: f.kind || null, vehicle_type: c?.silhouette || "car", backdrop: c?.backdrop || "sun",
    title: f.title.trim(), subtitle: f.subtitle.trim() || null, take: f.description.trim(),
    condition: saysCondition(f.category) ? f.condition || null : null,
    make: f.make.trim() || null, model: f.model.trim() || null, variant: detailFields(f.category).includes("variant") ? f.variant.trim() || null : null,
    year: parts ? null : whole(f.year), odometer: parts ? null : whole(f.odometer), hours: parts ? null : whole(f.hours),
    transmission: f.transmission || null, fuel: f.fuel || null, colour: f.colour.trim() || null,
    engine_cc: whole(f.engine_cc), gvm_kg: whole(f.gvm_kg), berths: whole(f.berths), length_m: num(f.length_m), lams: f.lams ? f.lams === "yes" : null,
    registration: reg, rego_plate: reg === "registered" ? cleanPlate(f.rego_plate) || null : null,
    rego_state: reg === "registered" ? f.rego_state || f.state : null, vin: isRoadVehicle(f.category) ? cleanVin(f.vin) || null : null, rego_expiry: reg === "registered" && /^\d{4}-\d{2}-\d{2}$/.test(f.rego_expiry) ? f.rego_expiry : null,
    suburb: f.suburb.trim(), state: f.state, postcode: f.postcode.trim(),
    start_price: (asking ? price : buyOnly ? whole(f.buy_now) : whole(f.start_price)) ?? (poa ? 0 : 1), buy_now_price: asking ? null : whole(f.buy_now),
    quantity: buyOnly ? whole(f.quantity) ?? 1 : 1,
    run_days: asking ? null : whole(f.run_days), end_hour: asking ? null : whole(f.end_hour),
    pickup: f.pickup,
    // shipping, as one of the reference site's: free, the seller's costs, or arranged after the sale; none when the buyer must pick it up
    shipping: f.pickup === "must" || f.ship_free ? [] : cleanShipping(f.shipping),
    ship_arrange: f.pickup !== "must" && !f.ship_free && !!f.ship_arrange, ship_free: f.pickup !== "must" && !!f.ship_free,
    ship_per: f.ship_per === "order" ? "order" : "item",
    pay_methods: f.pay_methods.length ? f.pay_methods : ["bank"], pay_note: f.pay_methods.includes("other") ? f.pay_note.trim().slice(0, 200) || null : null,
  };
}

/** A lots row (and its reserve) back into the form, for editing a draft or a live listing. */
export function formFromRow(l: Record<string, unknown>, reserve?: number | null): ListingForm {
  const s = (v: unknown) => (v == null ? "" : String(v));
  return {
    ...BLANK_LISTING,
    category: (s(l.category) as CategoryKey) || "", kind: s(l.kind), title: s(l.title), subtitle: s(l.subtitle), description: s(l.take),
    condition: (s(l.condition) as ListingForm["condition"]) || "", make: s(l.make), model: s(l.model), variant: s(l.variant), year: s(l.year),
    odometer: s(l.odometer), hours: s(l.hours), transmission: s(l.transmission), fuel: s(l.fuel), colour: s(l.colour),
    engine_cc: s(l.engine_cc), gvm_kg: s(l.gvm_kg), berths: s(l.berths), length_m: s(l.length_m), lams: l.lams == null ? "" : l.lams ? "yes" : "no",
    registration: (s(l.registration) as ListingForm["registration"]) || "", rego_plate: s(l.rego_plate), rego_expiry: s(l.rego_expiry).slice(0, 10),
    rego_state: s(l.rego_state), vin: s(l.vin),
    suburb: s(l.suburb), state: s(l.state), postcode: s(l.postcode),
    sale: l.method === "classified" ? "classified" : l.method === "buynow" ? "buynow" : "auction", asking_price: s(l.asking_price), near_offer: !!l.near_offer, show_phone: l.show_phone !== false,
    price_type: l.price_type === "plus_gst" || l.price_type === "poa" ? l.price_type : "asking",
    price_before_gst: l.price_type === "plus_gst" && Number(l.asking_price) > 0 ? String(beforeGst(Number(l.asking_price))) : "",
    takes_offers: !!l.takes_offers,
    start_price: l.method === "classified" || l.method === "buynow" ? "" : s(l.start_price), reserve: reserve == null ? "" : String(reserve), buy_now: s(l.buy_now_price),
    quantity: s(l.quantity) || "1",
    run_days: s(l.run_days) || String(DEFAULT_RUN_DAYS), end_hour: s(l.end_hour) || String(DEFAULT_END_HOUR),
    pickup: (s(l.pickup) as Pickup) || "allowed", shipping: cleanShipping(l.shipping), ship_arrange: !!l.ship_arrange,
    ship_free: !!l.ship_free, ship_per: l.ship_per === "order" ? "order" : "item",
    pay_methods: Array.isArray(l.pay_methods) && l.pay_methods.length ? (l.pay_methods as PayMethod[]) : ["bank"], pay_note: s(l.pay_note),
  };
}

const aud = (n: number) => (n === 0 ? "Free" : `$${n.toLocaleString("en-AU", { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`);

/** How it gets to the buyer, as the listing says it: the pick-up, then free shipping, each shipping cost (each item's or
 *  the order's, on a Buy Now only listing of more than one), its combined shipping (a shipping template's, migration 92),
 *  or shipping arranged after the sale (migration 90). The order cut-off is on the listing's own clock (a template has no
 *  place of its own, so it gives the state whose clock that is: `clock`). */
export function deliveryLines(l: { pickup?: string | null; shipping?: unknown; ship_arrange?: boolean | null; ship_free?: boolean | null; ship_per?: string | null;
  method?: string | null; quantity?: number | string | null; suburb?: string | null; state?: string | null; ship_combine?: number | string | null;
  ship_handling?: number | string | null; ship_cutoff?: string | null; ship_times?: unknown; clock?: string | null }): string[] {
  const where = [l.suburb, l.state].filter(Boolean).join(", ");
  const out: string[] = [];
  // each shipped way's delivery time, and how quickly it's sent (a shipping template's: migration 93)
  const times = Array.isArray(l.ship_times) ? l.ship_times : [];
  const timed = (i: number) => { const t = l.ship_handling != null && l.ship_handling !== "" ? shipTimeLabel(times[i]) : null; return t ? ` (${t})` : ""; };
  if (l.pickup !== "none") out.push(l.pickup === "must" ? `The buyer must pick it up${where ? ` from ${where}` : ""}` : pickupFrom(where));
  if (l.pickup !== "must") {
    if (l.ship_free) out.push(SHIP_WORDS.free + timed(0));
    else {
      const several = l.method === "buynow" && Number(l.quantity) > 1;
      const per = several ? (l.ship_per === "order" ? SHIP_WORDS.anOrder : SHIP_WORDS.each) : "";
      const costs = cleanShipping(l.shipping);
      // a cost for one state says so (a template's destination, migration 94: "Brisbane metro (Queensland only): $8")
      costs.forEach((o, i) => { const only = destOnly(o.to); out.push(`${o.label}${only ? ` (${only})` : ""}: ${aud(o.cost)}${per && o.cost > 0 ? ` ${per}` : ""}${timed(i)}`); });
      if (costs.length && l.ship_combine != null && l.ship_combine !== "" && Number.isFinite(Number(l.ship_combine))) {
        out.push(combineLine(l.ship_combine, several ? (l.ship_per === "order" ? "order" : "item") : null));
      }
      if (l.ship_arrange) out.push(SHIP_WORDS.laterLine);
    }
    const sent = l.ship_free || cleanShipping(l.shipping).length ? dispatchLine(l.ship_handling, l.ship_cutoff, l.state || l.clock) : null;
    if (sent) out.push(sent);
  }
  if (!out.length) out.push("Arrange with the seller");
  return out;
}

/** How the buyer pays the seller, as the listing says it. */
export function paymentLines(l: { pay_methods?: string[] | null; pay_note?: string | null }): string[] {
  const m = (l.pay_methods?.length ? l.pay_methods : ["bank"]) as PayMethod[];
  return m.map((k) => (k === "other" && l.pay_note ? l.pay_note : PAY_LABEL[k] || k));
}

// ---------------------------------------------------------------------------------------------------------------------
// Editing a live listing, the reference site's way (migration 57; register section 27)
// ---------------------------------------------------------------------------------------------------------------------
// Until the first bid the seller changes their own live listing. What it was listed under stays (its category, its
// state, how long it runs and when it closes), a Buy Now price can be changed or taken off but not added, and after 7
// days live a vehicle's make, model, year and kind stay too. seller_edit_listing() in the database refuses the same,
// with the codes below; Words/ListItem.cs and Words/ErrorWords.cs say the same in the API.

/** How long after going live a vehicle's make, model, year and kind can still change (the reference site's rule for a car). */
export const EDIT_LOCK_DAYS = 7;

/** What the seller is told at the top of the form when they edit a live listing. */
export const EDIT_NOTE = "You can change it until the first bid. Changes to its details are shown on the listing and sent to everyone watching it, and with less than a day to go it stays open 24 hours after a change.";
/** The same for an asking-price listing: there are no bids, so it changes while it's listed. */
export const EDIT_NOTE_ASKING = "You can change it while it's listed. Changes to its details are shown on the listing and sent to everyone watching it, and a lower asking price tells them too.";
/** The same for Buy Now only (migration 89): until the first sale, as the reference site's ("MQLs can't be edited after a sale has been made"). */
export const EDIT_NOTE_BUY = "You can change it until the first sale: the price, how many and the rest. Changes to its details are shown on the listing and sent to everyone watching it.";

/** The words for each refusal (the database's codes), the same from the form's own checks. */
export const EDIT_WORDS: Record<string, string> = {
  edit_not_yours: "We couldn't find that listing in your account.",
  edit_closed: "It isn't live now, so it can't be changed.",
  edit_bids: "It has a bid, so its details stay as bidders saw them. You can still lower the reserve, change the photos and video, and answer questions. If something else has changed, tell us.",
  edit_category: "The category can't change once it's live. If it's in the wrong one, tell us.",
  edit_state: "The state can't change once it's live: it closes on that state's clock.",
  edit_close: "How long it runs and when it closes can't change once it's live.",
  edit_buy_now: "A Buy Now price can't be added once it's live. If it has one, you can change it or take it off.",
  edit_vehicle: `It's been live for ${EDIT_LOCK_DAYS} days, so its make, model, year and kind can't change.`,
  edit_method: "How it's sold (by auction, Buy Now only or with an asking price) can't change once it's live.",
  edit_sold: "One has sold, so it stays as buyers saw it. You can still change the photos and video, and answer questions. If you've got more, list them once this one closes.",
};

/** The words for a refusal of an edit, or null when it isn't one. "edit_fee:<amount>" is a higher price band's cost. */
export function editError(message: string | null | undefined): string | null {
  const m = String(message || "");
  const fee = /\bedit_fee:([\d.]+)/.exec(m);
  if (fee) return `That puts it in a higher price band, so it costs ${moneyAuto(Number(fee[1]))} more to list. It comes off your balance.`;
  const code = /\bedit_[a-z_]+/.exec(m)?.[0];
  return code && Object.hasOwn(EDIT_WORDS, code) ? EDIT_WORDS[code] : null;
}

/** What the seller's dashboard knows of a listing. */
export interface LiveListing {
  status?: string | null; category?: string | null; bid_count?: number | string | null; ends_at?: string | null; live_state?: string | null;
  published_at?: string | null; starts_at?: string | null; buy_now_price?: number | string | null; method?: string | null;
  quantity_sold?: number | string | null;
}

/** Whether the seller can change their listing now: "open", or why not ("bids", "sold" for Buy Now only once one has
 *  sold, "closed"). Drafts aren't edited here. */
export function editState(l: LiveListing, now = Date.now()): "open" | "bids" | "sold" | "closed" {
  if (l.status !== "live" || l.live_state || !l.ends_at || !(new Date(l.ends_at).getTime() > now)) return "closed";
  if (l.method === "buynow") return Number(l.quantity_sold) > 0 ? "sold" : "open";
  return Number(l.bid_count) > 0 ? "bids" : "open";
}

/** The fields a live listing's seller can't change (the form shows them as they are). */
export function editLocks(l: LiveListing, now = Date.now()): (keyof ListingForm)[] {
  const out: (keyof ListingForm)[] = ["category", "state", "sale", "run_days", "end_hour"];
  if (l.method !== "classified" && l.method !== "buynow" && (l.buy_now_price == null || l.buy_now_price === "")) out.push("buy_now");
  const since = new Date(String(l.published_at || l.starts_at || "")).getTime();
  if (!isPartsCategory(String(l.category || "")) && Number.isFinite(since) && now - since >= EDIT_LOCK_DAYS * 86_400_000) out.push("kind", "make", "model", "year");
  return out;
}

/** A locked field's hint in the form. */
export function editLockHint(k: keyof ListingForm): string {
  if (k === "state") return "It can't change once it's live: it closes on this state's clock.";
  if (k === "sale") return "How it's sold can't change once it's live.";
  if (k === "buy_now") return "A Buy Now price can't be added once it's live.";
  if (k === "kind" || k === "make" || k === "model" || k === "year") return `It can't change after ${EDIT_LOCK_DAYS} days live.`;
  return "It can't change once it's live.";
}

/** Why the changed form can't be saved (null when it can): something it can't change has changed. */
export function editProblem(before: ListingForm, after: ListingForm, locks: readonly (keyof ListingForm)[]): string | null {
  const a: Record<string, unknown> = listingRow(before), b: Record<string, unknown> = listingRow(after);
  const changed = (k: string) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null);
  if (locks.includes("category") && changed("category")) return EDIT_WORDS.edit_category;
  if (locks.includes("sale") && changed("method")) return EDIT_WORDS.edit_method;
  if (locks.includes("state") && changed("state")) return EDIT_WORDS.edit_state;
  if ((locks.includes("run_days") && changed("run_days")) || (locks.includes("end_hour") && changed("end_hour"))) return EDIT_WORDS.edit_close;
  if (locks.includes("buy_now") && a.buy_now_price == null && b.buy_now_price != null) return EDIT_WORDS.edit_buy_now;
  if ((["kind", "make", "model", "year"] as const).some((k) => locks.includes(k) && changed(k))) return EDIT_WORDS.edit_vehicle;
  return null;
}
