// Shipping estimates and Book a courier (migration 162; register section 116), as the reference site has them: a seller of parts
// and gear says what they'll send it in and sees what a courier costs to each state, and once it's sold they book one from the sale;
// a buyer who's picking something up can send a courier for it, and anyone can send anything else. Paid for first, like anything else
// bought here (services.ts), at the courier's price with a little on top. Pure: the website's words, both apps' (shared.json's
// words.courier) and the API's (Words/CourierWords.cs). Where a booking is now is said once, by the database (courier_said()).

import { moneyAuto } from "./format.ts";
import { enquiryDay } from "./enquiries.ts";
import { cutoffLabel, shipPlace, shipTimeDays, SHIP_MAX, SHIP_TIMES } from "./shipping.ts";

export type ParcelKind = "bag" | "box";
/** What something's sent in: each side in whole centimetres, its weight in kilograms, and how many the same (parcel_clean()). */
export interface Parcel { kind: ParcelKind; length: number; width: number; height: number; weight: number; count?: number }

/** parcel_limits() in the database: how long a side, how big altogether in litres, how heavy. */
export const PARCEL_LIMITS = {
  count: 10,
  bag: { side: 45, litres: 20, kg: 5 },
  box: { side: 150, litres: 250, kg: 25 },
} as const;

/** courier_limits() in the database. quoteMinutes: how long a price stands. estimateDays: how long an estimate's kept for the next
 *  seller with the same parcel. extraMost: the most a courier's extra charge can take by itself (a person looks at more). */
export const COURIER_LIMITS = {
  quoteMinutes: 60, estimateDays: 7, estimatesHour: 20, quotesHour: 40, quotesDay: 120, siteDay: 20000, bookingsDay: 60, contents: 80, note: 100,
  tries: 5, extraMost: 50, keepMonths: 12, percentLeast: 7, percentMost: 50, leastLeast: 1, leastMost: 20,
} as const;

/** Where an estimate is worked out to: each state's main city, and a regional one (the ACT has none). */
export const COURIER_PLACES: { state: string; city: { suburb: string; postcode: string }; region: { suburb: string; postcode: string } | null }[] = [
  { state: "NSW", city: { suburb: "Sydney", postcode: "2000" }, region: { suburb: "Dubbo", postcode: "2830" } },
  { state: "VIC", city: { suburb: "Melbourne", postcode: "3000" }, region: { suburb: "Mildura", postcode: "3500" } },
  { state: "QLD", city: { suburb: "Brisbane", postcode: "4000" }, region: { suburb: "Townsville", postcode: "4810" } },
  { state: "WA", city: { suburb: "Perth", postcode: "6000" }, region: { suburb: "Kalgoorlie", postcode: "6430" } },
  { state: "SA", city: { suburb: "Adelaide", postcode: "5000" }, region: { suburb: "Mount Gambier", postcode: "5290" } },
  { state: "TAS", city: { suburb: "Hobart", postcode: "7000" }, region: { suburb: "Devonport", postcode: "7310" } },
  { state: "ACT", city: { suburb: "Canberra", postcode: "2601" }, region: null },
  { state: "NT", city: { suburb: "Darwin", postcode: "0800" }, region: { suburb: "Alice Springs", postcode: "0870" } },
];

/** What's wrong with a parcel (null when it's fine): parcel_problem() refuses with the same words. */
export const PARCEL_PROBLEMS = {
  kind: "Choose a bag or a box.",
  size: "Enter its length, width and height in whole centimetres.",
  bagSize: "A bag goes up to 45 cm a side and 20 litres. Choose a box for anything bigger.",
  boxSize: "Couriers take a box of up to 150 cm a side and 250 litres (about 63 cm each way). Ask a freight company about anything bigger.",
  weight: "Enter its weight in kilograms, to one decimal place.",
  noWeight: "Enter its weight in kilograms.",
  bagWeight: "A bag goes up to 5 kg. Choose a box for anything heavier.",
  boxWeight: "Couriers take a box of up to 25 kg. Pack it in more than one, or ask a freight company.",
  count: "Send from 1 to 10 parcels at a time.",
} as const;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export function parcelProblem(p: Partial<Parcel> | null | undefined): string | null {
  const w = PARCEL_PROBLEMS;
  if (!p || (p.kind !== "bag" && p.kind !== "box")) return w.kind;
  const j = PARCEL_LIMITS[p.kind], sides = [p.length, p.width, p.height];
  if (!sides.every((s): s is number => isNum(s) && s >= 1 && Number.isInteger(s))) return w.size;
  if (Math.max(...sides) > j.side || (sides[0] * sides[1] * sides[2]) / 1000 > j.litres) return p.kind === "bag" ? w.bagSize : w.boxSize;
  if (!isNum(p.weight)) return w.noWeight;
  if (p.weight < 0.1 || Math.abs(Math.round(p.weight * 10) - p.weight * 10) > 1e-6) return w.weight;
  if (p.weight > j.kg) return p.kind === "bag" ? w.bagWeight : w.boxWeight;
  if (p.count != null && (!isNum(p.count) || !Number.isInteger(p.count) || p.count < 1 || p.count > PARCEL_LIMITS.count)) return w.count;
  return null;
}
/** "Box, 40 × 30 × 20 cm, 5 kg"; "4 boxes, each 65 × 65 × 25 cm, 22 kg". */
export function parcelLine(p: Parcel | null | undefined): string {
  if (!p) return "";
  const n = p.count ?? 1, size = `${p.length} × ${p.width} × ${p.height} cm, ${p.weight} kg`;
  return n > 1 ? `${n} ${p.kind === "bag" ? "bags" : "boxes"}, each ${size}` : `${p.kind === "bag" ? "Bag" : "Box"}, ${size}`;
}

/** A parcel as it's being typed, each number as its box has it: for every form that asks. */
export interface ParcelDraft { kind: ParcelKind; length: string; width: string; height: string; weight: string; count: string }
export const BLANK_PARCEL: ParcelDraft = { kind: "box", length: "", width: "", height: "", weight: "", count: "1" };
export const parcelDraft = (p: Parcel | null | undefined): ParcelDraft =>
  p ? { kind: p.kind, length: String(p.length), width: String(p.width), height: String(p.height), weight: String(p.weight), count: String(p.count ?? 1) } : { ...BLANK_PARCEL };
/** What's typed, as a parcel: anything that isn't a number yet is left out, for parcelProblem() to ask for. */
export function parcelFrom(d: ParcelDraft): Partial<Parcel> {
  const out: Partial<Parcel> = { kind: d.kind };
  for (const k of ["length", "width", "height", "weight"] as const) {
    const t = d[k].trim();
    if (/^\d+(\.\d+)?$|^\.\d+$/.test(t)) out[k] = Number(t);
  }
  const n = d.count.trim();
  out.count = n === "" ? 1 : /^\d+$/.test(n) ? Number(n) : 0;
  return out;
}
/** Whether they've started on it: a box that's been left alone isn't asked about. */
export const parcelStarted = (d: ParcelDraft): boolean => [d.length, d.width, d.height, d.weight].some((x) => x.trim() !== "");

/** What it goes in, wherever it's asked: Start a listing, a shipping template, the booking form. */
export const PARCEL_WORDS = {
  title: "What will you send it in?",
  bag: "Bag",
  bagHint: "Soft, up to 45 cm a side and 5 kg",
  box: "Box",
  boxHint: "Up to 150 cm a side and 25 kg",
  length: "Length (cm)",
  width: "Width (cm)",
  height: "Height (cm)",
  weight: "Weight (kg)",
  /** couriers charge for whichever is more, the weight or the space it takes */
  hint: "Measure it packed. Couriers charge for its size as well as its weight, so a snug box costs less.",
  count: "How many parcels?",
  countHint: "All the same size and weight. Four wheels are four boxes.",
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// Estimates, in Start a listing's Shipping step and on a shipping template
// ---------------------------------------------------------------------------------------------------------------------
export interface EstimatePlace { price: number; days: [number, number] | null }
/** A state's prices (courier_estimate()): to its main city and a regional one, or null where no courier goes. */
export interface EstimateState { state: string; city: EstimatePlace | null; region: EstimatePlace | null }
/** A shipping option as a listing keeps it, and the delivery time a template gives it (SHIP_TIMES). */
export interface EstimateOption { label: string; cost: number; to: string; time: string }
export interface EstimateChoice { key: "region" | "city" | "wide"; title: string; note: string; options: EstimateOption[] }

export const ESTIMATE_WORDS = {
  title: "What would a courier cost?",
  lead: "Say what you'll send it in, and we'll show you what a courier costs to each state. Use the prices as they are, or type your own.",
  open: "Work out courier costs",
  go: "Show courier costs",
  busy: "Getting courier prices…",
  again: "Show them again",
  /** "From Eagle Farm QLD 4009. Box, 40 × 30 × 20 cm, 5 kg." */
  from: "From {place}. {parcel}.",
  noPlace: "Add the suburb and postcode it's in first, a step back.",
  place: "Where you'll send it from",
  none: "No courier goes",
  columns: ["To", "Main city", "Regional"],
  use: "Use these",
  useOne: "Use this",
  used: "They're on your listing now. Change any of them if you like.",
  usedTemplate: "They're on your template now, with how long each takes. Change any of them if you like.",
  region: "A price for each state",
  regionNote: "Covers the main city and regional areas, so you're not out of pocket.",
  city: "Main cities only",
  cityNote: "Lower prices, but only for buyers in and near each main city. Sending it any further could cost you more than they've paid.",
  wide: "One price, Australia-wide",
  wideNote: "The dearest of them, so it covers a buyer anywhere.",
  /** under the prices: what they are, and aren't */
  foot: "These are estimates from today's prices. What a courier charges depends on your buyer's address, and you see the exact price when you book. You can book any courier you like.",
  toState: "Courier to {place}",
  /** a shipping option's name is 40 letters at most */
  act: "the ACT",
  toCity: "Courier to {place} and nearby",
  toWide: "Courier Australia-wide",
} as const;
const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);
export const fillCourier = fill;
/** A state in a shipping option's name: "Queensland", "the ACT". */
export const estimatePlace = (state: string): string => (state === "ACT" ? ESTIMATE_WORDS.act : shipPlace(state));

/** The delivery time a template gives a price that takes this many business days: the first that covers it. */
export function estimateTime(days: readonly number[] | null | undefined): string {
  const a = Math.max(1, Math.round(Number(days?.[0] ?? 1)) || 1), b = Math.max(a, Math.round(Number(days?.[1] ?? a)) || a);
  const all = SHIP_TIMES.map(([k]) => [k, shipTimeDays(k)!] as const);
  return (all.find(([, d]) => d[0] <= a && d[1] >= b) ?? all.find(([, d]) => d[1] >= b) ?? all[all.length - 1])[0];
}
const both = (s: EstimateState): EstimatePlace | null => {
  const all = [s.city, s.region].filter((x): x is EstimatePlace => !!x);
  if (!all.length) return null;
  const days = all.map((x) => x.days).filter((d): d is [number, number] => !!d);
  return { price: Math.max(...all.map((x) => x.price)), days: days.length ? [Math.min(...days.map((d) => d[0])), Math.max(...days.map((d) => d[1]))] : null };
};
/** The ways a seller can put an estimate on their listing: a price for each state that covers its regional areas, one for each
 *  main city (when that's any cheaper), or the dearest of them Australia-wide (when a courier goes to every state). */
export function estimateChoices(states: readonly EstimateState[]): EstimateChoice[] {
  const w = ESTIMATE_WORDS, out: EstimateChoice[] = [];
  const all = states.map((s) => ({ state: s.state, x: both(s), city: s.city })).filter((s): s is { state: string; x: EstimatePlace; city: EstimatePlace | null } => !!s.x);
  if (!all.length) return out;
  out.push({ key: "region", title: w.region, note: w.regionNote,
    options: all.map((s) => ({ label: fill(w.toState, { place: estimatePlace(s.state) }), cost: s.x.price, to: s.state, time: estimateTime(s.x.days) })) });
  if (all.some((s) => s.city && s.city.price < s.x.price)) {
    out.push({ key: "city", title: w.city, note: w.cityNote, options: all.filter((s) => s.city).map((s) => ({
      label: fill(w.toCity, { place: COURIER_PLACES.find((p) => p.state === s.state)?.city.suburb ?? estimatePlace(s.state) }), cost: s.city!.price, to: s.state, time: estimateTime(s.city!.days) })) });
  }
  if (all.length === COURIER_PLACES.length) {
    const days = all.map((s) => s.x.days).filter((d): d is [number, number] => !!d);
    out.push({ key: "wide", title: w.wide, note: w.wideNote, options: [{ label: w.toWide, cost: Math.max(...all.map((s) => s.x.price)), to: "AU",
      time: estimateTime(days.length ? [Math.min(...days.map((d) => d[0])), Math.max(...days.map((d) => d[1]))] : null) }] });
  }
  return out;
}
/** A listing's shipping costs with an estimate's put on it: in place of the last estimate's (their labels start with "Courier"),
 *  after the seller's own while there's room for them all (SHIP_MAX), else on their own. */
export function withEstimate<T extends { label: string; cost: number | null }>(own: readonly T[], add: readonly EstimateOption[]): (T | EstimateOption)[] {
  const keep = own.filter((o) => o.label.trim() !== "" && !/^courier\b/i.test(o.label.trim()));
  return keep.length + add.length <= SHIP_MAX ? [...keep, ...add] : [...add];
}

// ---------------------------------------------------------------------------------------------------------------------
// Booking one
// ---------------------------------------------------------------------------------------------------------------------
/** Where it's picked up from or goes to (courier_party()). A sale's other side comes from the sale, and can't be changed here. */
export interface CourierParty { name?: string | null; company?: string | null; line1?: string | null; line2?: string | null; suburb?: string | null; state?: string | null; postcode?: string | null; phone?: string | null; business?: boolean }
/** What the booking form starts with (courier_form()). */
export interface CourierForm {
  role: "seller" | "buyer" | "other"; invoice?: string; ref?: string; title?: string; lot?: number; parts?: boolean; authenticated: boolean;
  from: CourierParty | null; to: CourierParty | null; parcel: Parcel | null; contents?: string;
  /** what the buyer paid for shipping; whether it was free; and whether the seller's still to send them the cost */
  paid?: number | null; free?: boolean; later?: boolean;
  /** what's in the way, or worth knowing: the payment isn't confirmed, one's booked already (`booking`), or it's marked as sent */
  why?: "unpaid" | "sent" | "booked" | null; booking?: number | null;
}
/** One courier's price, in words (Courier.Option() in the API). */
export interface CourierOption {
  key: string; carrier: string; service: string | null; price: number; days: [number, number] | null; signed: boolean; print: boolean;
  /** "1–2 business days", or null when the courier doesn't say */
  eta: string | null;
  /** what happens at the door */
  door: string;
  /** the days it can be picked up, in words, and between when */
  pickup: { day: string; label: string }[]; when: string | null;
}
export interface CourierPrices { quote: string; role: CourierForm["role"]; from: CourierParty; to: CourierParty; parcel: Parcel; until: string; options: CourierOption[] }
/** A booking (courier_doc()): all of it for whoever made it (`mine`), and where it is for the other side of its sale. */
export interface CourierBooking {
  id: number; ref: string; mine: boolean; role: CourierForm["role"]; status: "waiting" | "booked" | "collected" | "delivered" | "cancelled" | "failed"; state: string;
  title: string; line: string; tone: "wait" | "good" | "bad" | "off";
  said: string | null; events: { at: string | null; what: string }[]; carrier: string; service: string | null; signed: boolean; number: string | null;
  day: string; day_from: string | null; day_to: string | null; route: string; contents: string; parcel: Parcel; print: boolean; label: boolean;
  arrive: [string, string] | null; collected_day: string | null; delivered_day: string | null;
  from?: CourierParty; to?: CourierParty; note?: string | null; price?: number; extra?: number; problem?: string | null; made_at?: string;
  sale?: { id: number; ref: string; how: string | null; status: string } | null; invoice?: string | null; invoice_ref?: string | null; lot?: number | null; listing?: string | null;
  can_cancel?: boolean; cancelling?: boolean; can_ask?: boolean; asked?: string | null; answer?: string | null;
  /** the day it was due to be picked up has gone by, and nobody's scanned it */
  missed?: boolean;
}

/** "1 business day", "1–2 business days", "The same day". */
export function courierEta(days: readonly number[] | null | undefined): string | null {
  if (!days || days.length < 2) return null;
  const [a, b] = days;
  if (b <= 0) return "The same day";
  return a === b ? `${a} business day${a === 1 ? "" : "s"}` : `${Math.max(a, 0)}–${b} business days`;
}
/** "between 9am and 5pm" */
export const courierWhen = (from: string | null | undefined, to: string | null | undefined): string | null => {
  const a = cutoffLabel(from), b = cutoffLabel(to);
  return a && b ? `between ${a} and ${b}` : null;
};
/** "Tuesday 5 January, between 9am and 5pm" (courier_when() in the database says the same) */
export const courierPickup = (day: string | null | undefined, from?: string | null, to?: string | null): string => {
  const w = courierWhen(from, to);
  return `${enquiryDay(String(day ?? ""))}${w ? `, ${w}` : ""}`;
};
/** Under the day it's picked up: when they come, and who has it ready. */
export const courierDayLine = (role: CourierForm["role"] | null | undefined, when: string | null | undefined): string =>
  `${when ? `${fill(COURIER_FORM.dayWhen, { when })} ` : ""}${role === "buyer" ? COURIER_FORM.dayBuyer : COURIER_FORM.dayHint}`;
/** What's ticked before it's paid for: a buyer hasn't packed it, the seller has. */
export const courierAgree = (role: CourierForm["role"] | null | undefined): string => (role === "buyer" ? COURIER_FORM.agreeBuyer : COURIER_FORM.agree);
/** Under a courier's name: how long it takes, what happens at the door, and whose printer its label needs. */
export const courierUnder = (role: CourierForm["role"] | null | undefined, o: Pick<CourierOption, "eta" | "door" | "print">): string =>
  [o.eta, o.door, o.print ? (role === "buyer" ? COURIER_FORM.printBuyer : COURIER_FORM.print) : COURIER_FORM.noPrint].filter((x) => x).map((x) => `${x}.`).join(" ");
/** A price as it's shown, with its words. */
export function courierOption(o: { key: string; carrier: string; service?: string | null; price: number; days?: [number, number] | null; signed?: boolean; print?: boolean; pickup: string[]; from?: string | null; to?: string | null }): CourierOption {
  return { key: o.key, carrier: o.carrier, service: o.service ?? null, price: o.price, days: o.days ?? null, signed: !!o.signed, print: o.print !== false, eta: courierEta(o.days),
    door: o.signed ? COURIER_FORM.signed : COURIER_FORM.left, pickup: o.pickup.map((day) => ({ day, label: enquiryDay(day) })), when: courierWhen(o.from, o.to) };
}

/** What couriers won't carry: what the big Australian ones all leave out, as it comes up with parts and gear. */
export const COURIER_NEVER = [
  "Airbags, and seat belts with pretensioners",
  "Batteries: car, motorbike and boat batteries, and lithium ones that aren't fitted in something",
  "Fuel, oil and other fluids, and anything that's held them (an engine, a fuel tank, a carburettor) unless it's drained, clean and dry",
  "Anything under pressure: gas bottles, aerosols, fire extinguishers and air-conditioning gas (ask first about gas struts and gas shock absorbers)",
  "Paint, glue, resin, thinners, acids and cleaners",
  "Flares, and anything else that could burn, leak or go off",
  "Cash, and things you couldn't replace",
] as const;

export const COURIER_FORM = {
  title: "Book a courier",
  /** the page's lede, by what it's for */
  seller: "Send your buyer the {title}. The courier picks it up from your door.",
  buyer: "Have the {title} picked up from the seller and brought to you.",
  other: "Send something anywhere in Australia. The courier picks it up from your door.",
  loading: "Loading…",
  failed: "We couldn't load this. Try again.",
  off: "Couriers can't be booked right now.",
  from: "Pick-up",
  to: "Delivery",
  /** a sale's other side */
  theirs: "As your buyer gave it when they bought it.",
  sellers: "Where the listing said it is.",
  name: "Name",
  company: "Business name (optional)",
  line1: "Street address",
  line2: "Unit, level or building (optional)",
  suburb: "Suburb",
  state: "State",
  postcode: "Postcode",
  phone: "Phone",
  phoneHint: "Only for the courier, in case the driver needs to call.",
  business: "It's a business address",
  contents: "What's in it?",
  contentsHint: "The courier sees this, so keep it plain: Brake calipers.",
  see: "See prices",
  seeing: "Asking the couriers…",
  prices: "Choose a courier",
  /** nobody'll take it */
  none: "No courier will take that between those addresses. Check the size and weight, or try a freight company.",
  paidFree: "You're sending this one free.",
  paid: "Your buyer paid you {amount} for shipping.",
  over: "{amount} more than your buyer paid you for shipping.",
  signed: "Someone has to be there to sign for it",
  left: "Left somewhere safe if nobody's home",
  print: "You print its label",
  printBuyer: "The seller prints its label",
  noPrint: "No printer needed",
  day: "When should they pick it up?",
  dayWhen: "They come {when}.",
  dayHint: "Have it packed and out by the start of that time. You don't have to be home.",
  /** a buyer's courier picks it up from the seller */
  dayBuyer: "The seller packs it and has it out by the start of that time, so agree the day with them first. Once it's booked, we tell them when it's coming and what to put on it.",
  note: "Note to the driver (optional)",
  noteHint: "Like: By the roller door.",
  never: "What couriers won't carry",
  neverFoot: "If you're not sure, ask us before you book. Sending dangerous goods without saying so can be an offence.",
  agree: "It's packed in what I've said, at that size and weight, and there's nothing on that list in it.",
  agreeBuyer: "I've checked with the seller: it'll be packed in what I've said, at that size and weight, with nothing on that list in it.",
  /** what's agreed to, under the tick */
  terms: "If the courier finds it's bigger or heavier than you've said, or it isn't there to pick up, they charge more, and that comes off your balance at exactly what they charge.",
  cover: "There's no insurance on it. If it's worth more than you could lose, arrange your own first.",
  pay: "Pay and book",
  /** a sale that isn't paid for yet, or that's done */
  unpaid: "You can book this once your buyer's payment is in your account and you've confirmed it. The prices are here so you can tell them the cost.",
  sent: "You've marked this one as sent. You can still book a courier for it.",
  booked: "There's a courier booked for this one already.",
  open: "See the booking ›",
  sendCost: "Tell your buyer shipping is {amount}",
  sentCost: "Done. We've told your buyer to pay you {amount} for shipping, with the price.",
  authenticate: "Booking a courier is for members who are authenticated: top up your balance with {min} or more first.",
  topUp: "Get authenticated",
  changed: "Something's changed, so get the prices again.",
} as const;

/** What's wrong with a booking before it's paid for, in the database's own words (courier_start(), courier_party()). */
export const COURIER_PROBLEMS = {
  option: "Choose a courier.",
  day: "Choose the day it's picked up.",
  contents: "Say what's in it, in 3 to 80 letters (like \"Brake calipers\").",
  note: "Keep the note to the driver to 100 letters.",
  name: "Add the name for the {side}, up to 60 letters.",
  company: "Keep the business name for the {side} to 60 letters.",
  street: "Add the street address for the {side}.",
  poBox: "Couriers need a street address for the {side}, not a post office box or parcel locker.",
  phone: "Add an Australian phone number for the {side}, in case the driver needs to call.",
  agree: "Tick that its size and weight are right, and that nothing couriers won't carry is in it.",
  from: "pick-up",
  to: "delivery",
} as const;
const neat = (s: unknown) => String(s ?? "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
const long = (s: string) => [...s].length;
/** One end of it: who's there, the street and a phone number. The suburb was checked when it was priced. */
export function courierEndProblem(p: CourierParty | null | undefined, side: "from" | "to"): string | null {
  const w = COURIER_PROBLEMS, say = (s: string) => fill(s, { side: w[side] });
  const name = neat(p?.name), one = neat(p?.line1), two = neat(p?.line2), phone = String(p?.phone ?? "").replace(/[^0-9+]/g, "");
  if (long(name) < 2 || long(name) > 60) return say(w.name);
  if (long(neat(p?.company)) > 60) return say(w.company);
  if (long(one) < 3 || long(one) > 100 || long(two) > 60) return say(w.street);
  if (/(^|[^a-z])((g\.?\s*)?p\.?\s*o\.?\s*box|post\s+office\s+box|locked\s+bag|private\s+bag|parcel\s+locker|parcel\s+collect)([^a-z]|$)/i.test(`${one} ${two}`)) return say(w.poBox);
  if (!/^(\+?61|0)[2-478][0-9]{8}$/.test(phone) && !/^1[38]00[0-9]{6}$/.test(phone) && !/^13[0-9]{4}$/.test(phone)) return say(w.phone);
  return null;
}
/** What's still to put right before it's paid for, or null: in the order the database asks. */
export function courierProblem(b: { option?: string | null; day?: string | null; contents?: string | null; note?: string | null; from?: CourierParty | null; to?: CourierParty | null; agree?: boolean }): string | null {
  const w = COURIER_PROBLEMS, what = long(neat(b.contents));
  if (!b.option) return w.option;
  if (!b.day) return w.day;
  if (what < 3 || what > 80) return w.contents;
  if (long(neat(b.note)) > 100) return w.note;
  return courierEndProblem(b.from, "from") ?? courierEndProblem(b.to, "to") ?? (b.agree ? null : w.agree);
}

/** What a member can say is wrong with a booking (courier_help()'s reasons). */
export const COURIER_HELP: [string, string][] = [["missed", "The courier didn't come"], ["late", "It hasn't arrived"], ["damaged", "It arrived damaged"], ["price", "I don't agree with an extra charge"], ["other", "Something else"]];

/** Their bookings, and one of them. */
export const COURIER_PAGE = {
  title: "Courier bookings",
  menu: "Courier bookings",
  lede: "Couriers you've booked here, and where each one is.",
  book: "Book a courier",
  other: "Send something else",
  none: "You haven't booked a courier yet. Once something you're selling is paid for, book one from the sale in My listings.",
  back: "Courier bookings",
  /** back from paying on Stripe's page */
  confirming: "Confirming your payment and booking the courier…",
  loading: "Loading…",
  failed: "We couldn't load your courier bookings.",
  again: "Try again",
  notFound: "We couldn't find that booking.",
  tracking: "Tracking number",
  noTracking: "It'll be here soon.",
  copy: "Copy",
  copied: "Copied",
  /** what to do now it's booked */
  todo: "What to do now",
  print: "Print the label and stick it on the biggest side, where it can be scanned.",
  write: "Write {number} on the biggest side, in letters the driver can read.",
  pack: "Pack it so nothing moves inside, and tape every seam.",
  leave: "Leave it where the driver can find it on {when}. You don't have to be home.",
  label: "Get the label",
  labelWait: "The label's on its way. Try again in a minute.",
  labelNone: "No printer? A library or an office supplies shop can print it.",
  /** its day has gone by, and nobody's scanned it */
  still: "Still got it? Leave it out for the driver, and tell us below: we'll ask the courier where they are.",
  /** a buyer who's sent a courier to the seller */
  sellerTold: "The seller has been told when it's being picked up, and can print its label. If they'd like you to send it to them, here it is.",
  from: "From",
  to: "To",
  parcel: "Parcel",
  contents: "What's in it",
  pickup: "Pick-up",
  door: "At the door",
  note: "Note to the driver",
  price: "You paid",
  extra: "Extra the courier charged",
  invoice: "Tax invoice",
  sale: "For",
  events: "Where it's been",
  cancel: "Cancel the courier",
  cancelAsk: "Cancel it? What you paid goes back the way you paid it.",
  cancelYes: "Yes, cancel it",
  cancelling: "Cancelling…",
  keep: "Keep it",
  help: "Something's wrong with it",
  helpLead: "Tell us what's happened. We ask the courier, and let you know.",
  helpNote: "What happened?",
  helpGo: "Send it",
  helpClose: "Never mind",
  helpBusy: "Sending…",
  asked: "You told us: {what} We're looking into it.",
  answer: "Our team said: {what}",
} as const;

/** What to do now it's booked, for whoever's handing it over: nothing more once the courier has it, or for the side it's going to. */
export function courierTodo(b: Pick<CourierBooking, "status" | "mine" | "role" | "print" | "number" | "ref" | "day" | "day_from" | "day_to" | "cancelling" | "missed">): string[] {
  const w = COURIER_PAGE;
  if (b.status !== "booked" || b.cancelling) return [];
  if (b.missed) return b.mine && b.role !== "buyer" ? [w.still] : [];
  if (b.role === "buyer" && b.mine) return [w.sellerTold];
  if (!b.mine && b.role !== "buyer") return [];
  return [w.pack, b.print ? w.print : fill(w.write, { number: b.number || b.ref }), fill(w.leave, { when: courierPickup(b.day, b.day_from, b.day_to) })];
}
/** One end of it on a line: "Sam Lee, Lee Motors, 4 Hill St, Unit 2, Dubbo NSW 2830". */
export function courierAddress(p: CourierParty | null | undefined): string {
  if (!p) return "";
  return [p.name, p.company && p.company !== p.name ? p.company : null, p.line1, p.line2, [p.suburb, p.state, p.postcode].filter(Boolean).join(" ")].map((x) => String(x ?? "").trim()).filter(Boolean).join(", ");
}
/** A booking's facts, each with its name: all of them for whoever made it, and never what it cost for the other side. */
export function courierFacts(b: CourierBooking): [string, string][] {
  const w = COURIER_PAGE, out: [string, string][] = [];
  const add = (k: string, v: string | null | undefined) => { if (v) out.push([k, v]); };
  add(w.pickup, courierPickup(b.day, b.day_from, b.day_to));
  add(w.from, courierAddress(b.from));
  add(w.to, courierAddress(b.to));
  add(w.contents, b.contents);
  add(w.parcel, parcelLine(b.parcel));
  add(w.door, b.signed ? COURIER_FORM.signed : COURIER_FORM.left);
  add(w.note, b.note);
  add(w.price, b.price == null ? null : moneyAuto(b.price));
  add(w.extra, b.extra ? moneyAuto(b.extra) : null);
  return out;
}
/** What they told us is wrong, and what our team said: their own words, ended once. */
const ended = (what: string): string => (/[.!?]$/.test(what.trim()) ? what.trim() : `${what.trim()}.`);
export const courierAsked = (what: string): string => fill(COURIER_PAGE.asked, { what: ended(what) });
export const courierAnswer = (what: string): string => fill(COURIER_PAGE.answer, { what: ended(what) });

/** What a courier can do for a sale now (courier_can()): 'book' one, see its 'price' for a buyer who's waiting on the cost, or nothing. */
export type CourierCan = "book" | "price" | null;
/** On a sale in My listings, and on the buyer's purchase page. */
export const COURIER_SALE = {
  book: "Book a courier",
  lead: "A courier picks it up from your door, and we mark it as sent for you.",
  again: "Book another courier",
  see: "See the booking ›",
  label: "Get the label",
  /** a sale whose cost the seller's still to send */
  cost: "See what a courier costs ›",
  buyer: "Can't get there? Send a courier for it ›",
  track: "Tracking number: {number}",
  /** a seller whose buyer has sent a courier for it */
  sellerTodo: "Your buyer has sent a courier. Have it packed and out on {when}, with its label on.",
  sellerWrite: "Your buyer has sent a courier. Have it packed and out on {when}, with {number} written on it.",
} as const;
/** Where it is, on the sale: its own line, or what to do for a seller whose buyer has sent one (it's theirs to pack and put out). */
export function courierSaleLine(b: Pick<CourierBooking, "line" | "mine" | "role" | "status" | "missed" | "print" | "number" | "ref" | "day" | "day_from" | "day_to">, seller: boolean): string {
  if (!seller || b.mine || b.role !== "buyer" || b.status !== "booked" || b.missed) return b.line;
  return fill(b.print ? COURIER_SALE.sellerTodo : COURIER_SALE.sellerWrite, { when: courierPickup(b.day, b.day_from, b.day_to), number: b.number || b.ref });
}

/** What the API says (the database's own refusals come through as they're written). */
export const COURIER_SAID = {
  off: "Couriers can't be booked right now. Try again later.",
  hour: "That's a lot of prices in an hour. Try again in a while.",
  day: "That's a lot of prices for one day. Try again tomorrow.",
  busy: "The couriers are busy right now. Try again in a few minutes.",
  failed: "The couriers didn't answer. Try again in a minute.",
  none: "No courier will take that between those addresses. Check the size and weight, or try a freight company.",
  notFound: "We couldn't find that booking.",
  labelWait: "The label's on its way. Try again in a minute.",
  labelNone: "There's no label for that one now.",
  which: "Choose a courier and a day first.",
} as const;

/** A price against what the buyer paid for shipping: over, or nothing to say. */
export const courierOver = (price: number, paid: number | null | undefined): string | null =>
  paid == null || price <= paid ? null : fill(COURIER_FORM.over, { amount: moneyAuto(Math.round((price - paid) * 100) / 100) });
