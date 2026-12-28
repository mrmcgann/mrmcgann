// Background checks on vehicle listings (migrations 157 and 159; register sections 111 and 113), the way the reference site
// checks every car listed on it: whether it's reported stolen, whether its history has a mark against it and, with its
// Standard and Premium listings (or for a few dollars on a Basic one), whether money is owing on it; and again as an offer
// on it is accepted. Each one's paid for: a listing's price has one built in as it's listed and one as an offer's accepted,
// and another is bought. The records are Australia's own: the national exchange of the states' vehicle and police records
// (NEVDIS: stolen, written off, registered) and the Personal Property Securities Register (the PPSR: money owing), read by
// number plate or VIN through a supplier (IVehicleChecks in the API). A check says what was recorded on the day it was
// read, never that a vehicle is fine, so each line says "recorded" and buyers are told to search the PPSR themselves
// just before they pay.
// Pure: the website's words, both apps' (shared.json's words.background, its {blanks} filled; app.json's cases hold them
// to the same lines) and the API's (Words/Background.cs).
import { ROAD_VEHICLES } from "./categories.ts";
import { moneyAuto } from "./format.ts";

/** Whether a category has background checks: anything with a number plate or a VIN (background_categories()). */
export const hasBackground = (category: string | null | undefined): boolean => (ROAD_VEHICLES as string[]).includes(String(category || ""));

/** How new an answer has to be to use instead of asking again (a relist whose price pays for one), how long one's shown and
 *  kept for a free relist, how many listings' checks a dealer package pays for in how many days (for each listing it's
 *  for), how many times we try the records, how long a sale waits for them, and how long an ended listing's are kept
 *  (background_limits(), word for word). */
export const BACKGROUND_LIMITS = { freshDays: 14, shownDays: 90, packageTimes: 2, packageDays: 30, tries: 5, saleSeconds: 8, keepDays: 365, noteMin: 5, noteMax: 300 } as const;

export type WrittenOff = "none" | "repairable" | "statutory" | "inspected" | "other";
export type BackgroundState = "none" | "waiting" | "done" | "failed" | "unmatched" | "old";

/** A listing's background check, as buyers see it (lot_background()). */
export interface Background {
  /** none: the seller hasn't given its number plate or VIN, or nothing's paid for one (`need`); unmatched: the records are
   *  for something else, or don't know it; failed: they couldn't be read; old: the last was too long ago to show */
  state: BackgroundState;
  need?: "plate" | "vin" | "check" | null;
  /** when the vehicle and police records were read, and the PPSR */
  at?: string | null;
  owing_at?: string | null;
  /** the end of the VIN the records have, so a buyer can match it to the one on the vehicle */
  vin_end?: string | null;
  stolen?: boolean | null;
  written_off?: WrittenOff | null;
  written_state?: string | null;
  written_on?: string | null;
  registered?: "registered" | "unregistered" | "suspended" | null;
  rego_state?: string | null;
  rego_until?: string | null;
  /** null when it hasn't been checked */
  owing?: boolean | null;
  owing_waiting?: boolean;
  /** its price has paid for it to be read again as an offer's accepted */
  recheck?: boolean;
}

/** What buyers read, with blanks in {braces}. */
export const BACKGROUND = {
  title: "Background check",
  rows: { stolen: "Reported stolen", written: "Written off", registered: "Registered", owing: "Money owing" },
  stolenNo: "Not recorded as stolen",
  stolenYes: "Recorded as stolen",
  stolenHelp: "Don't buy it. Nobody can bid on it or buy it here while it's recorded as stolen.",
  writtenNo: "Not recorded as written off",
  written: {
    repairable: "Recorded as a repairable write-off",
    statutory: "Recorded as a statutory write-off",
    inspected: "Written off, then repaired and inspected",
    other: "Recorded as written off",
  },
  writtenWhere: "{what} ({where})",
  writtenHelp: {
    repairable: "It was damaged badly enough to be written off. It may be registered again once it's repaired and inspected, but not in every state, so ask your state's road authority first.",
    statutory: "It can't be registered again anywhere in Australia, so it's only good for parts or scrap.",
    inspected: "It was written off, then passed the inspection to be registered again. Ask the seller for the repair records.",
    other: "Ask the seller what happened, and ask your state's road authority whether it can be registered.",
  },
  registered: "Registered",
  registeredIn: "{what} in {place}",
  registeredUntil: "{what} until {day}",
  registeredNo: "Not registered",
  registeredNoHelp: "It has to be registered before it's driven on a road.",
  suspended: "Registration suspended",
  suspendedHelp: "It can't be driven on a road until that's cleared up. Ask the seller why.",
  owingNo: "No money owing recorded",
  owingYes: "Money owing recorded",
  owingHelp: "A lender, or someone else, has a claim on it until they're paid, and could take it back even after you've bought it. Ask the seller who it's owed to, and get proof it's been paid off before you pay.",
  owingWaiting: "Being checked now",
  owingNot: "Not checked",
  owingNotHelp: "Search the PPSR yourself before you pay. It's a few dollars at ppsr.gov.au, with its VIN.",
  unknown: "The records didn't say",
  none: {
    plate: "There's no background check, because the seller hasn't given its number plate.",
    vin: "There's no background check, because the seller hasn't given its VIN.",
    check: "This listing doesn't have a background check. You can ask the seller to add one.",
  },
  old: "Its last background check was on {day}. That's too long ago to go by, so ask the seller for a new one.",
  waiting: "We're checking it now. Have another look in a few minutes.",
  failed: "We couldn't check this one.",
  unmatched: "We couldn't match it to the national records, so there's no background check. Ask the seller for its VIN.",
  read: "Read from the national vehicle and police records on {day}.",
  readBoth: "Read from the national vehicle and police records, and from the PPSR for money owing, on {day}.",
  readTwo: "Read from the national vehicle and police records on {day}, and from the PPSR for money owing on {owing}.",
  vin: "It's for the one with a VIN ending in {end}, so make sure that's what's on it.",
  own: "Records can be late or wrong, and this isn't an inspection.",
  ownSearch: "Search the PPSR yourself just before you pay.",
  ppsr: "Search the PPSR ›",
  ppsrLink: "https://www.ppsr.gov.au",
  about: "About background checks ›",
  /** where Help says what one is (its section) */
  aboutAnchor: "h-scams",
} as const;

/** How a line looks: a clear record, one to ask about, one to walk away from, or nothing to go on. */
export type BackgroundLook = "ok" | "note" | "bad" | "none";
export interface BackgroundRow { key: keyof typeof BACKGROUND.rows; label: string; look: BackgroundLook; text: string; help: string | null }

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PLACES: Record<string, string> = { ACT: "the Australian Capital Territory", NSW: "New South Wales", NT: "the Northern Territory", QLD: "Queensland",
  SA: "South Australia", TAS: "Tasmania", VIC: "Victoria", WA: "Western Australia" };
/** A state as a sentence says it ("Queensland", "the Northern Territory"), or nothing. */
export const recordPlace = (state: string | null | undefined): string => PLACES[String(state || "").toUpperCase()] || "";
const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);

/** A day as the check says it, "28 December 2026": a date as it's written, or a moment on Brisbane's day (fixed month
 *  names, never the system's). */
export function recordDay(when: string | null | undefined): string {
  const s = String(when || "");
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (date) return MONTHS[Number(date[2]) - 1] ? `${Number(date[3])} ${MONTHS[Number(date[2]) - 1]} ${date[1]}` : "";
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 10 * 3600 * 1000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** A vehicle's registration as its seller gives it, for its details: "Registered (QLD), until 14 March 2027",
 *  "Unregistered", or null when they didn't say (what the records say is its background check's). */
export function registrationLine(l: { registration?: string | null; rego_state?: string | null; rego_expiry?: string | null }): string | null {
  if (l.registration === "unregistered") return "Unregistered";
  if (l.registration !== "registered") return null;
  const until = recordDay(l.rego_expiry);
  return `Registered${l.rego_state ? ` (${l.rego_state})` : ""}${until ? `, until ${until}` : ""}`;
}
/** When it was written off, to the month: "March 2021". */
function recordMonth(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(day || ""));
  return m && MONTHS[Number(m[2]) - 1] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
}

function stolenRow(b: Background): Omit<BackgroundRow, "key" | "label"> {
  if (b.stolen == null) return { look: "none", text: BACKGROUND.unknown, help: null };
  return b.stolen ? { look: "bad", text: BACKGROUND.stolenYes, help: BACKGROUND.stolenHelp } : { look: "ok", text: BACKGROUND.stolenNo, help: null };
}
function writtenRow(b: Background): Omit<BackgroundRow, "key" | "label"> {
  const w = b.written_off;
  if (!w) return { look: "none", text: BACKGROUND.unknown, help: null };
  if (w === "none") return { look: "ok", text: BACKGROUND.writtenNo, help: null };
  const where = [recordPlace(b.written_state), recordMonth(b.written_on)].filter(Boolean).join(", ");
  const what = BACKGROUND.written[w];
  return { look: w === "statutory" ? "bad" : "note", text: where ? fill(BACKGROUND.writtenWhere, { what, where }) : what, help: BACKGROUND.writtenHelp[w] };
}
function registeredRow(b: Background): Omit<BackgroundRow, "key" | "label"> {
  if (b.registered === "unregistered") return { look: "note", text: BACKGROUND.registeredNo, help: BACKGROUND.registeredNoHelp };
  if (b.registered === "suspended") return { look: "note", text: BACKGROUND.suspended, help: BACKGROUND.suspendedHelp };
  if (b.registered !== "registered") return { look: "none", text: BACKGROUND.unknown, help: null };
  const place = recordPlace(b.rego_state), day = recordDay(b.rego_until);
  let text: string = BACKGROUND.registered;
  if (place) text = fill(BACKGROUND.registeredIn, { what: text, place });
  if (day) text = fill(BACKGROUND.registeredUntil, { what: text, day });
  return { look: "ok", text, help: null };
}
function owingRow(b: Background): Omit<BackgroundRow, "key" | "label"> {
  if (b.owing == null) {
    return b.owing_waiting ? { look: "none", text: BACKGROUND.owingWaiting, help: null } : { look: "none", text: BACKGROUND.owingNot, help: BACKGROUND.owingNotHelp };
  }
  return b.owing ? { look: "note", text: BACKGROUND.owingYes, help: BACKGROUND.owingHelp } : { look: "ok", text: BACKGROUND.owingNo, help: null };
}

/** The four lines of a finished check, in the reference site's order; none until it's done. Recorded as stolen, it says one
 *  thing to do, not to buy it: what the other lines would mean to its buyer is left off. */
export function backgroundRows(b: Background | null | undefined): BackgroundRow[] {
  if (!b || b.state !== "done") return [];
  const rows = { stolen: stolenRow(b), written: writtenRow(b), registered: registeredRow(b), owing: owingRow(b) };
  return (Object.keys(rows) as (keyof typeof rows)[]).map((key) => {
    const row: BackgroundRow = { key, label: BACKGROUND.rows[key], ...rows[key] };
    return b.stolen && key !== "stolen" ? { ...row, help: null } : row;
  });
}

/** Why there are no lines yet, in a sentence (null once it's done). */
export function backgroundWhyNot(b: Background | null | undefined): string | null {
  if (!b || b.state === "done") return null;
  if (b.state === "none") return BACKGROUND.none[b.need === "plate" || b.need === "check" ? b.need : "vin"];
  if (b.state === "old") return fill(BACKGROUND.old, { day: recordDay(b.at) });
  return b.state === "waiting" ? BACKGROUND.waiting : b.state === "failed" ? BACKGROUND.failed : BACKGROUND.unmatched;
}

/** What's said under the lines: when the records were read, which vehicle they're for, and to search the PPSR yourself
 *  (a purchase says that above them: `sale`; one recorded as stolen isn't to be paid for at all). */
export function backgroundFoot(b: Background | null | undefined, sale = false): string[] {
  if (!b) return [];
  const out: string[] = [];
  if (b.state === "done") {
    const day = recordDay(b.at), owing = b.owing == null ? "" : recordDay(b.owing_at);
    if (day) out.push(!owing ? fill(BACKGROUND.read, { day }) : owing === day ? fill(BACKGROUND.readBoth, { day }) : fill(BACKGROUND.readTwo, { day, owing }));
    if (b.vin_end) out.push(fill(BACKGROUND.vin, { end: b.vin_end }));
  }
  if (b.state === "done") out.push(sale || b.stolen ? BACKGROUND.own : `${BACKGROUND.own} ${BACKGROUND.ownSearch}`);
  else if (b.state !== "waiting" && !sale) out.push(BACKGROUND.ownSearch);
  return out;
}

/** Whether the records have anything a buyer should ask about or walk away from. */
export const backgroundFlags = (b: Background | null | undefined): BackgroundRow[] => backgroundRows(b).filter((r) => r.look === "note" || r.look === "bad");

/** A check in a few words: where a buyer's about to bid or buy, and beside a listing's other facts on My listings. Not
 *  being registered isn't something against it (its details say so). */
export const BACKGROUND_BRIEF = {
  see: "See the check ›",
  none: "None yet: it needs its number plate or VIN",
  noCheck: "None",
  old: "Too long ago to show",
  waiting: "Being checked now",
  failed: "Couldn't be checked",
  unmatched: "Couldn't be matched",
  clear: "Nothing recorded against it",
  owingNot: "Nothing recorded, money owing not checked",
} as const;
const against = (b: Background): BackgroundRow[] => backgroundFlags(b).filter((r) => r.key !== "registered" || b.registered !== "unregistered");
export function backgroundBrief(b: Background | null | undefined): string {
  if (!b) return "";
  if (b.state !== "done") return b.state === "none" && b.need === "check" ? BACKGROUND_BRIEF.noCheck : BACKGROUND_BRIEF[b.state];
  const flags = against(b).map((r) => r.text);
  return flags.length ? flags.join(" · ") : b.owing == null ? BACKGROUND_BRIEF.owingNot : BACKGROUND_BRIEF.clear;
}
/** The mark beside those words: a tick only once all of it's been read and there's nothing against it. */
export function backgroundLook(b: Background | null | undefined): BackgroundLook {
  if (!b || b.state !== "done") return "none";
  const flags = against(b);
  return flags.some((r) => r.look === "bad") ? "bad" : flags.length ? "note" : b.owing === false ? "ok" : "none";
}

// ---------------------------------------------------------------------------------------------------------------------
// Its number plate or VIN, in Start a listing
// ---------------------------------------------------------------------------------------------------------------------

const plain = (s: unknown): string => String(s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
/** A number plate as the records have it: letters and numbers only. */
export const cleanPlate = (s: unknown): string => plain(s).slice(0, 9);
/** A VIN, or an older or imported vehicle's chassis number: letters and numbers only. */
export const cleanVin = (s: unknown): string => plain(s).slice(0, 20);

/** What Start a listing asks for, and what's wrong with it. */
export const IDENTITY = {
  plate: "Number plate",
  plateHint: "Shown on your listing. We look it up in the national records, so buyers see whether it's recorded as stolen or written off.",
  plateState: "State it's registered in",
  vin: "VIN",
  vinHint: "17 letters and numbers, on the compliance plate, through the windscreen or on its papers. If it's older or imported and has no VIN, give its chassis number. It's shown on your listing, and we look it up in the national records for buyers.",
  noPlate: "Add its number plate: we look it up in the national records for buyers.",
  badPlate: "Check the number plate: it's up to 9 letters and numbers.",
  noState: "Choose the state it's registered in.",
  noVin: "Add its VIN, or its chassis number if it's older or imported: we look it up in the national records for buyers.",
  badVin: "Check the VIN: it's 17 letters and numbers, and never has the letters I, O or Q.",
  badChassis: "Check the VIN or chassis number: it's 5 to 20 letters and numbers.",
} as const;

/** Trailers, caravans and horse floats: some older and home-built ones have no VIN, so it's asked for, never needed. */
export const VIN_OPTIONAL: string[] = ["caravans", "trailers", "horse-floats"];

/** What's wrong with a VIN or chassis number someone gave (nothing given is fine here). */
export function vinProblem(raw: unknown): string | null {
  const all = plain(raw);
  if (!all) return null;
  // both always have a number in them ("unknown" is neither)
  if (all.length < 5 || all.length > 20 || !/[0-9]/.test(all)) return IDENTITY.badChassis;
  return all.length === 17 && /[IOQ]/.test(all) ? IDENTITY.badVin : null;
}
/** What's wrong with a number plate someone gave (nothing given is fine here). */
export function plateProblem(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  return s && (!plain(s) || plain(s).length > 9) ? IDENTITY.badPlate : null;
}

/**
 * What's wrong with a listing's number plate or VIN (null when it's fine). `needed`: the listing form's rule while
 * background checks are on, so a registered vehicle gives its plate and an unregistered one its VIN; a stock file's row
 * without them is still listed, and its buyers are told there's no check.
 */
export function identityProblem(f: { category: string; registration: string; rego_plate: string; rego_state?: string; vin?: string }, needed: boolean): string | null {
  if (!hasBackground(f.category)) return null;
  if (f.registration === "registered") {
    const bad = plateProblem(f.rego_plate);
    if (bad) return bad;
    if (needed && !cleanPlate(f.rego_plate)) return IDENTITY.noPlate;
    if (f.rego_state && !PLACES[f.rego_state]) return IDENTITY.noState;
  }
  const bad = vinProblem(f.vin);
  if (bad) return bad;
  return needed && f.registration === "unregistered" && !cleanVin(f.vin) && !VIN_OPTIONAL.includes(f.category) ? IDENTITY.noVin : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Whether what the records are for is the one in the listing (the API decides as an answer comes in)
// ---------------------------------------------------------------------------------------------------------------------

/** Makes the records and people write more than one way, each list one make (or close enough to be the same vehicle). */
export const SAME_MAKES: string[][] = [
  ["HOLDEN", "GMH", "GENERALMOTORSHOLDEN", "GENERALMOTORS", "HSV"], ["VOLKSWAGEN", "VW"], ["MERCEDESBENZ", "MERCEDES", "MERC", "MERCEDESAMG"],
  ["LANDROVER", "RANGEROVER", "ROVER"], ["GREATWALL", "GWM", "HAVAL"], ["RAM", "DODGE"], ["SSANGYONG", "KGM"], ["MITSUBISHI", "FUSO"],
  ["UD", "NISSANDIESEL", "UDTRUCKS"], ["HARLEYDAVIDSON", "HARLEY"], ["BMW", "MINI"], ["FORD", "FPV"], ["NISSAN", "DATSUN"], ["ALFAROMEO", "ALFA"],
];
/** Whether two makes are the same one ("Mercedes-Benz" and "MERC"); one that isn't given is no reason to say they aren't. */
export function sameMake(a: unknown, b: unknown): boolean {
  const x = plain(a), y = plain(b);
  if (!x || !y || x === y) return true;
  if (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x))) return true;
  return SAME_MAKES.some((set) => set.some((m) => x.startsWith(m)) && set.some((m) => y.startsWith(m)));
}
/** Whether the records are for the vehicle in the listing: its make, and its year to within two (built one year, first
 *  registered the next). Trailers, caravans and horse floats are recorded under all sorts of makes, so theirs always are. */
export function sameVehicle(listing: { category: string; make?: unknown; year?: unknown }, record: { make?: unknown; year?: unknown }): boolean {
  if (VIN_OPTIONAL.includes(listing.category)) return true;
  if (!sameMake(listing.make, record.make)) return false;
  const a = Number(listing.year) || 0, b = Number(record.year) || 0;
  return !a || !b || Math.abs(a - b) <= 2;
}
/** What the records say it is, for its seller: "a 2009 Holden Commodore" (they write in capitals), or null. */
export function recordIs(r: { year?: unknown; make?: unknown; model?: unknown }): string | null {
  const tidy = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ").split(" ").map((w) => (/^[A-Z]{4,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join(" ");
  const year = Number(r.year) || 0, make = tidy(r.make), model = tidy(r.model);
  if (!make) return null;
  const what = [year > 1900 ? String(year) : "", make, model].filter(Boolean).join(" ");
  return `${!(year > 1900) && /^[aeiou]/i.test(make) ? "an" : "a"} ${what}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Which listings get what, and offers
// ---------------------------------------------------------------------------------------------------------------------

/** What each package says it includes while background checks are on (money owing with Standard and Premium, as on the
 *  reference site; a Basic listing's seller can add it). */
export const BACKGROUND_PLANS = {
  basic: "A background check for buyers: stolen, written off and registered",
  more: "A background check for buyers, with money owing",
} as const;
/** A package's line, once it's known whether money owing can be checked. */
export const packageCheck = (pkg: string, owing: boolean): string => (pkg === "basic" || !owing ? BACKGROUND_PLANS.basic : BACKGROUND_PLANS.more);

/** What a listing's price does about its check, in the plan picker (background_plan()): whether what's about to be paid has
 *  one built in, or a listing that costs nothing keeps the last one read for it (null for one that's listed already). `price`
 *  is what another one costs, as the plan picker's told it. */
export interface BackgroundPlan { owing: boolean; pays: boolean | null; at?: string | null; price?: number | null }
export const BACKGROUND_PAYS = {
  pays: "Its background check is built into the price: one as it's listed, and another if you accept an offer.",
  keeps: "Listing it again is free, so it keeps its last background check, from {day}. Another one is {price}, on My listings.",
  none: "Listing it again is free, so it doesn't come with a background check. Buyers see that it has none, and you can buy one for {price} on My listings.",
} as const;
export function planCheckLine(p: BackgroundPlan | null | undefined, price: number | null | undefined): string | null {
  if (!p || p.pays == null) return null;
  if (p.pays) return BACKGROUND_PAYS.pays;
  return price ? fill(p.at ? BACKGROUND_PAYS.keeps : BACKGROUND_PAYS.none, { day: recordDay(p.at), price: moneyAuto(price) }) : null;
}

/** Said beside making an offer on a vehicle, and beside accepting one, while its price has paid for it to be read again
 *  then; `last` is what's said of one that's been read and won't be. */
export const BACKGROUND_OFFER = {
  buyer: "If it's accepted, we check it again first, for stolen and money owing. If anything new turns up, the sale doesn't go ahead.",
  accept: "We check it again as you accept, for stolen and money owing. If anything new turns up, the sale doesn't go ahead and you don't owe anything.",
  seller: "We check it again as you accept, for stolen and money owing. If anything new turns up, the sale doesn't go ahead, and you're both told.",
  last: "Its records were last read on {day}, and won't be read again as an offer's accepted. Search the PPSR yourself just before you pay.",
  checking: "Checking it again…",
  // what whoever accepted is told when it did
  stoppedSeller: "We checked it again, and {what}, so the sale hasn't gone ahead. Your buyer's been told, and buyers can see it on your listing now.",
  stoppedBuyer: "We checked it again, and {what}, so the sale hasn't gone ahead and you don't owe anything.",
  stolen: "it's recorded as stolen",
  written: "it's recorded as written off",
  owing: "money owing is recorded on it",
} as const;
/** What's said about its check beside making an offer ("buyer"), a buyer taking the seller's counter-offer ("accept"), or a
 *  seller accepting one ("seller"): null when there's nothing to say. */
export function offerCheckLine(b: Background | null | undefined, who: "buyer" | "accept" | "seller"): string | null {
  if (!b) return null;
  if (b.recheck) return BACKGROUND_OFFER[who];
  return b.state === "done" && who !== "seller" ? fill(BACKGROUND_OFFER.last, { day: recordDay(b.at) }) : null;
}
/** What the API answers when an offer being accepted turns something up (background_record()'s news). */
export function stoppedLine(side: "seller" | "buyer", news: readonly string[]): string {
  const said = (["stolen", "written", "owing"] as const).filter((k) => news.includes(k)).map((k) => BACKGROUND_OFFER[k]);
  const what = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0] || "";
  return fill(side === "seller" ? BACKGROUND_OFFER.stoppedSeller : BACKGROUND_OFFER.stoppedBuyer, { what });
}

// ---------------------------------------------------------------------------------------------------------------------
// The seller's side
// ---------------------------------------------------------------------------------------------------------------------

/** What the seller sees besides (seller_background()): what the records say it is, who's owed, and checking it again. */
export interface SellerBackground extends Background {
  /** the number plate or VIN we looked up, as they gave it */
  plate?: string | null;
  plate_state?: string | null;
  vin?: string | null;
  /** when it didn't match: what the records have ("a 2015 Mazda CX-5"), or null when they don't know it */
  is?: string | null;
  /** who's recorded as owed */
  holders?: string[] | null;
  /** their listing says it's registered and the records don't */
  says_registered?: boolean;
  /** they can still change its details (no bid yet) */
  can_edit?: boolean;
  /** what a money owing check costs, when their package hasn't got one and it can be added */
  owing_price?: number | null;
  /** it's being checked now */
  checking?: boolean;
  open?: boolean;
  /** what another check costs, while one can be bought */
  check_price?: number | null;
}

export const BACKGROUND_SELLER = {
  lead: "Buyers see this on your listing.",
  stolen: "Nobody can bid on it or buy it while it's recorded as stolen. If it's been found, or the record's wrong, ask the police to update it, then check it again.",
  written: "If that's wrong, ask the road authority that recorded it to fix it, then check it again. If it's right, say so in your description.",
  registered: "Your listing says it's registered, and the records say it isn't.",
  suspended: "If that's wrong, ask the road authority to fix it, then check it again.",
  owing: "Recorded for {who}. If it's been paid off, ask them to take it off the PPSR, then check it again. If it hasn't, tell buyers how you'll pay it off.",
  owingNoName: "If it's been paid off, ask the lender to take it off the PPSR, then check it again. If it hasn't, tell buyers how you'll pay it off.",
  owingAdd: "Buyers see that money owing hasn't been checked. Add it for {price}, or it's included with Standard and Premium.",
  owingAddGo: "Add a money owing check",
  belongs: "The records say {what} is {is}.",
  notFound: "We couldn't find {what} in the records.",
  fix: "Put it right in Edit listing, then check it again.",
  fixAsk: "If it's wrong, contact us: its details can't change once it's had a bid.",
  plate: "number plate {plate} ({state})",
  vin: "VIN {vin}",
  none: "Add its {what} in Edit listing, and buyers see a background check.",
  noneAsk: "Buyers see that there's no background check. Contact us to add its {what}: its details can't change once it's had a bid.",
  needPlate: "number plate",
  needVin: "VIN",
  noCheck: "Buyers see that it doesn't have a background check.",
  old: "Its last one was on {day}, so buyers don't see what it said any more.",
  checking: "We're checking it now.",
  /** another check, bought on its own (services.ts) */
  buy: "Check it for {price}",
  buyAgain: "Check it again for {price}",
  buyNote: "We read the national records and the PPSR as soon as it's paid for, and buyers see what they say, whatever it is. If we can't read them, you get your money back.",
  bought: "Paid. We're checking it now: have another look in a minute.",
} as const;

/** What the seller can do about each line, by its key ("" is the whole check's): what their listing page says under it, in
 *  place of what buyers read there (nothing, when that's only a buyer's to do: search the PPSR before they pay). */
export function sellerBackgroundLines(b: SellerBackground | null | undefined): { key: BackgroundRow["key"] | ""; text: string }[] {
  if (!b) return [];
  const W = BACKGROUND_SELLER, fix = b.can_edit === false ? W.fixAsk : W.fix;
  if (b.state === "none") return [{ key: "", text: b.need === "check" ? W.noCheck : fill(b.can_edit === false ? W.noneAsk : W.none, { what: b.need === "plate" ? W.needPlate : W.needVin }) }];
  if (b.state === "old") return [{ key: "", text: fill(W.old, { day: recordDay(b.at) }) }];
  if (b.state === "unmatched") {
    const what = b.plate ? fill(W.plate, { plate: b.plate, state: b.plate_state || "" }) : fill(W.vin, { vin: b.vin || "" });
    return [{ key: "", text: `${b.is ? fill(W.belongs, { what, is: b.is }) : fill(W.notFound, { what })} ${fix}` }];
  }
  if (b.state !== "done") return [];
  const out: { key: BackgroundRow["key"] | ""; text: string }[] = [];
  if (b.stolen) out.push({ key: "stolen", text: W.stolen });
  if (b.written_off && b.written_off !== "none") out.push({ key: "written", text: W.written });
  if (b.registered === "unregistered" && b.says_registered) out.push({ key: "registered", text: `${W.registered} ${fix}` });
  if (b.registered === "suspended") out.push({ key: "registered", text: W.suspended });
  if (b.owing) {
    const who = (b.holders || []).filter(Boolean);
    out.push({ key: "owing", text: who.length ? fill(W.owing, { who: who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]}` : who[0] }) : W.owingNoName });
  } else if (b.owing == null && !b.owing_waiting) out.push({ key: "owing", text: b.owing_price && !b.stolen ? fill(W.owingAdd, { price: moneyAuto(b.owing_price) }) : "" });
  return out;
}
/** Whether there's something for the seller to do, or to know, before a buyer asks (its box opens by itself). */
export const sellerBackgroundAct = (b: SellerBackground | null | undefined): boolean =>
  !!b && (b.state === "none" || b.state === "unmatched" || b.state === "failed" || b.state === "old" || (b.state === "done" && (!!b.stolen || !!b.owing || (!!b.written_off && b.written_off !== "none") || (b.registered === "unregistered" && !!b.says_registered) || b.registered === "suspended")));

/** Another check, bought on its own: what the button says and what it costs, or that one's on its way (neither while it
 *  isn't listed, or gives nothing to look up). */
export function sellerCheck(b: SellerBackground | null | undefined): { go: string | null; price: number | null; why: string | null } {
  if (!b || !b.open || b.state === "waiting") return { go: null, price: null, why: null };
  if (b.checking) return { go: null, price: null, why: BACKGROUND_SELLER.checking };
  if (!b.check_price) return { go: null, price: null, why: null };
  const first = b.state === "none" || b.state === "failed";
  return { go: fill(first ? BACKGROUND_SELLER.buy : BACKGROUND_SELLER.buyAgain, { price: moneyAuto(b.check_price) }), price: b.check_price, why: null };
}

// ---------------------------------------------------------------------------------------------------------------------
// After a sale
// ---------------------------------------------------------------------------------------------------------------------

/** What its buyer sees on their purchase, besides its background check (sale_background()): the whole VIN, so they can
 *  search the PPSR themselves before they pay (`title` and `lead`: not when it's recorded as stolen, which says `stolen`). */
export interface SaleBackground extends Background { vin?: string | null }
export const BACKGROUND_SALE = {
  title: "Before you pay",
  lead: "Search the PPSR yourself just before you pay, with its VIN. It's a few dollars at ppsr.gov.au, and you get a certificate to keep.",
  vin: "Its VIN",
  noVin: "Ask the seller for its VIN.",
  stolen: "Don't pay for it. Contact us, and we'll look into it with you.",
  contact: "Contact us",
} as const;

/** What the API says when it can't do what was asked (the database's "background:" refusals, word for word). */
export const BACKGROUND_SAID = {
  stolen: "It's recorded as stolen, so it can't be bid on or bought until that's cleared up.",
  off: "Background checks aren't available right now. Try again later.",
  notYours: "We couldn't find that listing in your account.",
  notOpen: "It isn't listed now, so there's nothing to check.",
  notChecked: "That kind of listing doesn't have a background check.",
  none: "Add its number plate or VIN first.",
  checking: "It's being checked now. Have another look in a few minutes.",
} as const;
