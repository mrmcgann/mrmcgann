// Vehicle history reports (migration 160; register section 114), as the reference site sells one beside its background
// check: the whole record of a vehicle, bought once by anyone looking at it, on a listing or by its number plate or VIN.
// What the records said is kept as it came (VehicleReport); reportSections() puts it in words, for the page, both apps and
// the PDF alike, so none of them can say something the others don't. The API does the same (Words/VehicleReport.cs, held to
// these by exported cases) and sends the sections; nothing else reads the records' own fields.
// It says what was recorded, on the day it was read, never that a vehicle is fine.
import { BACKGROUND, recordDay, recordIs, recordPlace, sameVehicle, type BackgroundLook } from "./background.ts";
import { moneyAuto } from "./format.ts";

/** report_limits(), word for word: how many times we try the records, how long a buyer waits on the page before we say it
 *  will come by itself, how long one's kept, and how many earlier listings it shows. */
export const REPORT_LIMITS = { tries: 5, waitSeconds: 20, keepYears: 7, listings: 20 } as const;

/** What the records said (vehicle_reports.content): anything they left out is missing or null. */
export interface VehicleReport {
  vehicle?: {
    year?: number | null; make?: string | null; model?: string | null; body?: string | null; colour?: string | null; engine?: string | null;
    vin?: string | null; plate?: string | null; plate_state?: string | null; built?: string | null; complied?: string | null;
  } | null;
  stolen?: { now?: boolean | null; on?: string | null; state?: string | null } | null;
  written_off?: { kind?: string | null; on?: string | null; state?: string | null; why?: string | null }[] | null;
  owing?: { any?: boolean | null; items?: { holder?: string | null; what?: string | null; since?: string | null }[] | null; certificate?: string | null } | null;
  registration?: { status?: string | null; state?: string | null; until?: string | null } | null;
  odometer?: { km?: number | null; on?: string | null; from?: string | null }[] | null;
  /** the times it's been listed here (vehicle_listings()) */
  listings?: { on?: string | null; title?: string | null; km?: number | null; where?: string | null; how?: string | null; price?: number | null; state?: string | null }[] | null;
}

/** A part of a report in words: what it says in a line and how it looks, then its details and what to do about it. */
/** What the listing it was bought for said it was then (vehicle_reports.said); none for one bought by a plate or VIN. */
export interface ReportSaid { category?: string | null; make?: string | null; model?: string | null; year?: number | string | null }
export interface ReportSection { key: string; title: string; look: BackgroundLook; says: string; rows: { label: string; value: string }[]; notes: string[] }

export const REPORT = {
  titles: { stolen: "Reported stolen", written: "Written off", owing: "Money owing", registered: "Registered", km: "Kilometres", listings: "Listed on Tyrebiter", vehicle: "What it is" },
  unknown: "The records didn't say",
  stolenWhere: "{what} ({where})",
  stolenHelp: "Don't buy it. Tell the police where you saw it.",
  writtenMany: "Recorded as written off {n} times",
  recorded: "Recorded",
  why: "Damage",
  owingWho: "Recorded for",
  owingSince: "{who}, since {day}",
  certificate: "PPSR certificate",
  owingNoHelp: "A clear search protects you if you buy it on {day} or the day after, as long as this is its VIN and you don't know of money owing on it. Buying it later? Search the PPSR again first.",
  registeredHelp: BACKGROUND.registeredNoHelp,
  kmNone: "No kilometres recorded",
  kmOne: "One reading",
  kmMany: "{n} readings, none lower than the one before",
  kmDrop: "The kilometres go down",
  kmDropHelp: "They went from {a} on {aday} to {b} on {bday}. It can be a typing mistake or a replaced instrument cluster, or it can be an odometer that's been wound back. Ask the seller, and look at its service history.",
  km: "{km} km",
  listedOnce: "This is the first time it's been listed here",
  listedNever: "It hasn't been listed here before",
  listed: "Listed here {n} times",
  listedState: { now: "For sale now", sold: "Sold", unsold: "Didn't sell" } as Record<string, string>,
  vehicle: { year: "Year", make: "Make", model: "Model", body: "Body", colour: "Colour", engine: "Engine", vin: "VIN", plate: "Number plate", built: "Built", complied: "Compliance plate" },
  // the records are for something other than what the listing says it is, so it comes first
  vehicleOther: "The listing says it's {it}. The number plate or VIN it gives is for this one instead, so this report isn't about what's in the photos. Don't pay for anything until the seller can show you why.",
  vehicleHelp: "Check the VIN on it is this one: it's on the compliance plate, and through the windscreen on most cars. If it isn't, this report is for something else.",
  /** under it all */
  foot: "Read from the national vehicle and police records, and from the PPSR, on {day}. Records can be late or wrong, and this isn't an inspection: have it looked at before you buy it.",
} as const;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fill = (s: string, blanks: Record<string, string>) => s.replace(/\{(\w+)\}/g, (all, k: string) => blanks[k] ?? all);
const text = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();
/** "March 2015" from "2015-03" or a whole date; anything else as it's written. */
function month(v: unknown): string {
  const s = text(v), m = /^(\d{4})-(\d{2})(-\d{2})?$/.exec(s);
  return m && MONTHS[Number(m[2]) - 1] ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : s;
}
const kms = (n: number): string => fill(REPORT.km, { km: Math.round(n).toLocaleString("en-AU") });
const place = (state: unknown, day: unknown): string => [recordPlace(text(state)), recordDay(text(day))].filter(Boolean).join(", ");
const LISTED: Record<string, string> = REPORT.listedState;

/** Where an odometer's readings go down: the first pair, more than 100 km apart (a reading rounded off isn't one). */
export function odometerDrop(readings: VehicleReport["odometer"]): { a: { km: number; on: string }; b: { km: number; on: string } } | null {
  const list = sorted(readings);
  for (let i = 1; i < list.length; i++) if (list[i].km < list[i - 1].km - 100) return { a: list[i - 1], b: list[i] };
  return null;
}
function sorted(readings: VehicleReport["odometer"]): { km: number; on: string; from: string }[] {
  return (readings || []).filter((r) => r && text(r.km) !== "" && Number.isFinite(Number(r.km)) && Number(r.km) >= 0 && recordDay(text(r.on)))
    .map((r) => ({ km: Number(r.km), on: text(r.on).slice(0, 10), from: text(r.from) })).sort((x, y) => (x.on < y.on ? -1 : x.on > y.on ? 1 : 0));
}

/** The report in words, in the order a buyer needs it: what would stop them buying first, then its past, then what it is.
 *  `at` is when it was read. */
export function reportSections(r: VehicleReport | null | undefined, at: string | null | undefined, said?: ReportSaid | null): ReportSection[] {
  if (!r) return [];
  const T = REPORT.titles, out: ReportSection[] = [];

  const st = r.stolen, where = st?.now ? place(st.state, st.on) : "";
  out.push(st?.now == null ? { key: "stolen", title: T.stolen, look: "none", says: REPORT.unknown, rows: [], notes: [] }
    : st.now ? { key: "stolen", title: T.stolen, look: "bad", says: where ? fill(REPORT.stolenWhere, { what: BACKGROUND.stolenYes, where }) : BACKGROUND.stolenYes, rows: [], notes: [REPORT.stolenHelp] }
    : { key: "stolen", title: T.stolen, look: "ok", says: BACKGROUND.stolenNo, rows: [], notes: [] });

  // each time it was written off, oldest first: one that was repaired and passed its inspection is one write-off, not two
  const wo = r.written_off;
  if (!Array.isArray(wo)) out.push({ key: "written", title: T.written, look: "none", says: REPORT.unknown, rows: [], notes: [] });
  else if (!wo.length) out.push({ key: "written", title: T.written, look: "ok", says: BACKGROUND.writtenNo, rows: [], notes: [] });
  else {
    const W = BACKGROUND.written as Record<string, string>, H = BACKGROUND.writtenHelp as Record<string, string>;
    const list = wo.map((w, i) => ({ w, i, kind: W[text(w?.kind)] ? text(w.kind) : "other", on: text(w?.on).slice(0, 10) })).sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : a.i - b.i));
    const times = Math.max(1, list.filter((x) => x.kind !== "inspected").length), now = list.some((x) => x.kind === "statutory") ? "statutory" : list[list.length - 1].kind;
    const rows = list.flatMap(({ w, kind }) => {
      const on = place(w?.state, w?.on), why = text(w?.why);
      return [...(list.length > 1 || on ? [{ label: list.length > 1 ? W[kind] : REPORT.recorded, value: on || REPORT.unknown }] : []), ...(why ? [{ label: REPORT.why, value: why }] : [])];
    });
    out.push({ key: "written", title: T.written, look: now === "statutory" ? "bad" : "note", says: times > 1 ? fill(REPORT.writtenMany, { n: String(times) }) : W[now], rows, notes: [H[now]] });
  }

  const ow = r.owing, cert = text(ow?.certificate), certRow = cert ? [{ label: REPORT.certificate, value: cert }] : [];
  if (ow?.any == null) out.push({ key: "owing", title: T.owing, look: "none", says: REPORT.unknown, rows: [], notes: [BACKGROUND.owingNotHelp] });
  else if (ow.any) {
    const rows = (ow.items || []).filter((i) => text(i?.holder)).map((i) => {
      const day = recordDay(text(i.since)), who = [text(i.holder), text(i.what)].filter(Boolean).join(", ");
      return { label: REPORT.owingWho, value: day ? fill(REPORT.owingSince, { who, day }) : who };
    });
    out.push({ key: "owing", title: T.owing, look: "note", says: BACKGROUND.owingYes, rows: [...rows, ...certRow], notes: [BACKGROUND.owingHelp] });
  } else out.push({ key: "owing", title: T.owing, look: "ok", says: BACKGROUND.owingNo, rows: certRow, notes: recordDay(at) ? [fill(REPORT.owingNoHelp, { day: recordDay(at) })] : [] });

  const rg = r.registration, status = text(rg?.status), until = recordDay(text(rg?.until)), inPlace = recordPlace(text(rg?.state));
  let says: string = REPORT.unknown;
  if (status === "registered") {
    says = BACKGROUND.registered;
    if (inPlace) says = fill(BACKGROUND.registeredIn, { what: says, place: inPlace });
    if (until) says = fill(BACKGROUND.registeredUntil, { what: says, day: until });
  } else if (status === "unregistered") says = BACKGROUND.registeredNo;
  else if (status === "suspended") says = BACKGROUND.suspended;
  out.push({ key: "registered", title: T.registered, look: status === "registered" ? "ok" : status === "unregistered" || status === "suspended" ? "note" : "none", says, rows: [],
    notes: status === "unregistered" ? [REPORT.registeredHelp] : status === "suspended" ? [BACKGROUND.suspendedHelp] : [] });

  const read = sorted(r.odometer), drop = odometerDrop(r.odometer);
  out.push({ key: "km", title: T.km, look: !read.length ? "none" : drop ? "note" : "ok",
    says: !read.length ? REPORT.kmNone : drop ? REPORT.kmDrop : read.length === 1 ? REPORT.kmOne : fill(REPORT.kmMany, { n: String(read.length) }),
    rows: read.map((x) => ({ label: recordDay(x.on), value: [kms(x.km), x.from].filter(Boolean).join(", ") })),
    notes: drop ? [fill(REPORT.kmDropHelp, { a: kms(drop.a.km), aday: recordDay(drop.a.on), b: kms(drop.b.km), bday: recordDay(drop.b.on) })] : [] });

  const ls = (r.listings || []).filter((l) => l && recordDay(text(l.on)));
  out.push({ key: "listings", title: T.listings, look: "none",
    says: !ls.length ? REPORT.listedNever : ls.length === 1 && text(ls[0].state) === "now" ? REPORT.listedOnce : fill(REPORT.listed, { n: String(ls.length) }).replace(/ 1 times$/, " once"),
    rows: ls.map((l) => ({ label: recordDay(text(l.on)), value: [LISTED[text(l.state)] || "", Number(l.price) > 0 ? moneyAuto(Number(l.price)) : "", l.km != null && Number(l.km) >= 0 ? kms(Number(l.km)) : "", text(l.where)].filter(Boolean).join(", ") })), notes: [] });

  const v = r.vehicle || {}, plateState = recordPlace(text(v.plate_state));
  const V = REPORT.vehicle, rows = ([
    [V.year, Number(v.year) > 1900 ? String(v.year) : ""], [V.make, text(v.make)], [V.model, text(v.model)], [V.body, text(v.body)], [V.colour, text(v.colour)], [V.engine, text(v.engine)],
    [V.vin, text(v.vin)], [V.plate, text(v.plate) ? text(v.plate) + (plateState ? ` (${plateState})` : "") : ""], [V.built, month(v.built)], [V.complied, month(v.complied)],
  ] as [string, string][]).filter(([, x]) => x).map(([label, value]) => ({ label, value }));
  // what the listing said it was, when the records say it's something else (sameVehicle(), as a background check's told apart)
  const other = said && !sameVehicle({ category: text(said.category), make: said.make, year: said.year }, v) ? recordIs(said) : null;
  const what: ReportSection = { key: "vehicle", title: T.vehicle, look: other ? "bad" : "none", says: [Number(v.year) > 1900 ? String(v.year) : "", text(v.make), text(v.model)].filter(Boolean).join(" ") || REPORT.unknown, rows,
    notes: [...(other ? [fill(REPORT.vehicleOther, { it: other })] : []), ...(text(v.vin) ? [REPORT.vehicleHelp] : [])] };
  return other ? [what, ...out] : [...out, what];
}
/** Under the sections: when it was read, and what it isn't. */
export const reportFoot = (at: string | null | undefined): string => (recordDay(at) ? fill(REPORT.foot, { day: recordDay(at) }) : "");
/** Whether anything in it should stop someone, or be asked about. */
export const reportFlags = (sections: ReportSection[]): ReportSection[] => sections.filter((s) => s.look === "bad" || s.look === "note");

/** The example anyone can read before buying one: a made-up car, with one thing to ask about. */
export const SAMPLE_REPORT: { what: string; at: string; content: VehicleReport } = {
  what: "2016 Mazda CX-5 Maxx Sport",
  at: "2027-01-12T02:30:00Z",
  content: {
    vehicle: { year: 2016, make: "Mazda", model: "CX-5 Maxx Sport", body: "Wagon", colour: "Red", engine: "2.5 L petrol", vin: "JM0EXAMPLE0123456", plate: "EXA MPL", plate_state: "QLD", built: "2016-03", complied: "2016-05" },
    stolen: { now: false },
    written_off: [{ kind: "inspected", on: "2019-08-21", state: "NSW", why: "Hail: roof, bonnet and doors" }],
    owing: { any: false, items: [], certificate: "0000 0000 0000 0000" },
    registration: { status: "registered", state: "QLD", until: "2027-06-30" },
    odometer: [{ km: 24150, on: "2018-05-14", from: "Registration" }, { km: 61380, on: "2020-02-03", from: "Inspection" }, { km: 118900, on: "2024-11-19", from: "Registration" }],
    listings: [{ on: "2027-01-04", title: "2016 Mazda CX-5 Maxx Sport", km: 136200, where: "Toowoomba, QLD", how: "classified", price: 16500, state: "now" }],
  },
};

/** What the page to buy one says. */
export const REPORT_PAGE = {
  title: "Vehicle history report",
  /** for search engines (70 to 160 characters) */
  description: "Buy a vehicle's whole record before you pay for it: stolen, written off, money owing with a PPSR certificate, and its kilometres over time.",
  lede: "Its whole record, before you pay for it. Buy one for anything with a number plate or a VIN: a car, motorbike, truck, bus, caravan, trailer or horse float, whoever's selling it.",
  forListing: "For {title}",
  /** a listing with nothing to look up */
  noneForListing: "We can't look it up from that listing: its number plate or VIN is missing, or it's for something else. Ask the seller for its VIN, then buy the report with that.",
  has: ["Whether it's reported stolen", "Every time it was written off, with where, when and why", "Whether money is owing on it, with the PPSR's own search certificate", "Where it's registered, and until when", "The kilometres recorded over time, and whether they ever go down", "Every time it's been listed on Tyrebiter", "What it is: its make, model, year, colour, engine and VIN"],
  hasTitle: "What's in it",
  sample: "See an example ›",
  sampleTitle: "An example report",
  sampleNote: "This is a made-up car, to show what a report looks like.",
  lookup: "What's it for?",
  byPlate: "Number plate",
  byVin: "VIN",
  plateState: "State it's registered in",
  vinHint: "17 letters and numbers, on the compliance plate, through the windscreen or on its papers. An older or imported one's chassis number is 5 to 20.",
  needIt: "Give its number plate and state, or its VIN.",
  vinBetter: "Use its VIN if you have it: the PPSR is searched by VIN, and a number plate can be on the wrong car.",
  price: "{price}, including GST",
  buy: "Buy the report",
  signIn: "Log in to buy it",
  time: "It's usually ready in under a minute. If the records can't be read, or don't know it, you get your money back.",
  isnt: "It says what's recorded, not what condition it's in. Have it looked at too.",
  isntGo: "Book an inspection ›",
  off: "History reports aren't available right now.",
  offPpsr: "You can search the PPSR yourself, with its VIN, at ppsr.gov.au.",
  again: "You bought one for it on {day}.",
  againGo: "See it ›",
  // My Tyrebiter's list, and one of them
  mine: "Vehicle history reports",
  mineLede: "The reports you've bought. We keep them for 7 years.",
  empty: "You haven't bought any reports yet.",
  emptyGo: "Get a vehicle history report",
  waiting: "We're getting it now. This page shows it as soon as it's here.",
  slow: "The records are taking longer than usual. You don't need to wait: we'll let you know when it's ready, or give your money back if they can't be read.",
  failed: "We couldn't get this one, so we've given your money back.",
  status: { waiting: "On its way", ready: "Ready", failed: "Couldn't be read" } as Record<string, string>,
  pdf: "Download it as a PDF",
  certificate: "PPSR certificate (PDF)",
  invoice: "Tax invoice",
  listing: "See the listing ›",
  notFound: "We couldn't find that report in your account.",
  back: "All my reports",
  loadFailed: "We couldn't load that just now.",
} as const;

/** The API's refusals that aren't the database's (Words/VehicleReport.cs). */
export const REPORT_SAID = {
  notFound: "We couldn't find that report in your account.",
  noCertificate: "That report didn't come with a certificate.",
  off: "History reports aren't available right now. Try again later.",
} as const;
