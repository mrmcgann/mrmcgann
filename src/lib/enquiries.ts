// Enquiry forms and the automatic reply (migration 79), the way the reference site's dealers have them: "Email the seller"
// is about the listing, or asks for a viewing at a day and time the business offers, or offers a trade-in. A business
// can send an automatic reply as soon as a buyer emails it. Pure: the website, the API (through shared.json) and both
// apps (the buyer's words, enquiryDay() and enquiryTime(), held by app.json's cases). The database says the same
// (send_enquiry(), enquiry_when(), enquiry_trade_lines(), dealer_reply_fill(), dealer_reply_body(), store_forms_save();
// tests/unit/dealers.test.mjs holds them together).

import { TZ, ZONE } from "./listingPlans.ts";

export type EnquiryKind = "general" | "viewing" | "trade_in" | "finance";

/** A business's forms beside its listing (lot_seller_card()'s store.forms): whether it takes viewing requests and what
 *  its form says, whether it takes trade-ins, its clock's state, and the days and times it offers. */
export interface EnquiryForms { viewing: boolean; note: string | null; trade_in: boolean; state: string | null; days: { day: string; times: string[] }[] }

/** The kinds, in the order the form offers them (the reference site's EnquiryType: General, TestDrive, TradeIn), and
 *  finance while the listing shows a finance offer (migration 163). */
export const ENQUIRY_KINDS: [EnquiryKind, string][] = [["general", "Email"], ["viewing", "Arrange a viewing"], ["trade_in", "Trade-in"], ["finance", "Finance"]];

/** What a buyer sees on a business's listing, both websites' and both apps' words ({city}, {mobile} and {seller} are
 *  filled in where they're shown). */
export const ENQUIRY_WORDS = {
  about: "What's it about?",
  viewingLead: "Choose a day and time that suits you. It isn't booked until the seller replies to confirm.",
  day: "Day",
  time: "Time",
  zone: "Times are {city} time.",
  noTimes: "There are no times to choose in the next two weeks. Email the seller instead.",
  tradeLead: "Tell them what you'd trade in. They'll reply with what they'd give for it.",
  year: "Year",
  make: "Make",
  model: "Model",
  km: "Kilometres (optional)",
  rego: "Rego (optional)",
  more: "Anything else? (optional)",
  phone: "Send my mobile too ({mobile}), so they can ring you",
  copy: "Email me a copy",
  sendViewing: "Ask for this time",
  sendTrade: "Send my trade-in",
  sentViewing: "Sent. It isn't booked until the seller replies to confirm the time.",
  sentTrade: "Sent. The seller will reply to your email with what they'd give for it.",
  // finance (migration 163)
  financeLead: "They'll reply about their finance on this and how to apply. Leave out your bank details, your licence number and what you earn.",
  sendFinance: "Ask about finance",
  sentFinance: "Sent. The seller will reply to your email about their finance.",
  watched: "It's on your watchlist too.",
  tradeYear: "Enter its year, like 2015.",
  tradeMakeModel: "Enter its make and model.",
} as const;

const DAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A day the business offers ("2027-01-02") in words: "Saturday 2 January". */
export function enquiryDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ""));
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return "";
  return `${DAY_LONG[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_LONG[d.getUTCMonth()]}`;
}

/** A time it offers ("09:30") in words: "9:30 am", "12:00 pm", "12:30 am". */
export function enquiryTime(time: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(String(time ?? ""));
  if (!m) return "";
  const h = Number(m[1]);
  if (h > 23 || Number(m[2]) > 59) return "";
  return `${((h + 11) % 12) + 1}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}

/** A state's clock by its city: "Melbourne". */
export const zoneCity = (state: string | null | undefined) => ZONE[String(state || "").toUpperCase()] || ZONE.QLD;

/** When a viewing was asked for, on the business's clock (enquiry_when() in the database): "Saturday 2 January at
 *  10:30 am (Melbourne time)". */
export function enquiryWhen(iso: string, state: string | null | undefined): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const tz = TZ[String(state || "").toUpperCase()] || TZ.QLD;
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(d).reduce<Record<string, string>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: x.value }), {});
  const hour = String(Number(p.hour) % 24).padStart(2, "0");
  return `${enquiryDay(`${p.year}-${p.month}-${p.day}`)} at ${enquiryTime(`${hour}:${p.minute}`)} (${zoneCity(state)} time)`;
}

export interface TradeIn { year?: number | string | null; make?: string | null; model?: string | null; km?: number | string | null; rego?: string | null }

/** What would be traded in, a line each (enquiry_trade_lines()): "2015 Toyota Corolla", "Kilometres: 120,500", "Rego: ABC 123". */
export function tradeLines(t: TradeIn | null | undefined): string[] {
  if (!t) return [];
  const out = [[t.year, t.make, t.model].filter((x) => x !== null && x !== undefined && String(x) !== "").join(" ")];
  if (t.km !== null && t.km !== undefined && String(t.km) !== "") out.push(`Kilometres: ${Number(t.km).toLocaleString("en-AU")}`);
  if (t.rego) out.push(`Rego: ${t.rego}`);
  return out;
}

/** What's missing before a trade-in is sent (the database checks it all again: enquiry_trade_clean()). */
export function tradeProblem(t: TradeIn): string | null {
  if (!/^\d{4}$/.test(String(t.year ?? "").trim())) return ENQUIRY_WORDS.tradeYear;
  if (!String(t.make ?? "").trim() || !String(t.model ?? "").trim()) return ENQUIRY_WORDS.tradeMakeModel;
  return null;
}

/** The days of the week, as a business's opening hours are kept ({ mon: ["08:30", "17:30"], …, sun: null }). */
export const HOURS_DAYS: [string, string][] = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"],
  ["sat", "Saturday"], ["sun", "Sunday"]];

export type StoreHours = Partial<Record<string, [string, string] | null>> | null | undefined;

/** One day's hours in words: "8:30 am to 5:30 pm", or "Closed". */
export function hoursLine(hours: StoreHours, day: string): string {
  const h = hours?.[day];
  return Array.isArray(h) && h.length === 2 ? `${enquiryTime(h[0])} to ${enquiryTime(h[1])}` : "Closed";
}

/** Whether a business has any opening hours set (a day it's open). */
export const hasHours = (hours: StoreHours) => !!hours && Object.values(hours).some((h) => Array.isArray(h));

/** The day of the week on a business's own clock, as its hours are kept: "mon" to "sun". */
export function dayKeyIn(state: string | null | undefined, now: Date = new Date()): string {
  const tz = TZ[String(state || "").toUpperCase()] || TZ.QLD;
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(now).toLowerCase().slice(0, 3);
}

/** Every half hour of the day, for choosing opening hours: "00:00" to "23:30". */
export const HALF_HOURS: string[] = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

/** The words an automatic reply can use, and what each becomes. */
export const REPLY_WORDS: [string, string][] = [["first_name", "the buyer's first name"], ["listing", "the listing's title"], ["year", "its year"],
  ["make", "its make"], ["model", "its model"], ["dealer", "your store's name"]];

/** What a new automatic reply starts as. */
export const REPLY_DEFAULTS = {
  subject: "Thanks for your enquiry about the {listing}",
  open: "Hi {first_name},\n\nThanks for your email about the {listing}. We've got it, and one of our team will be in touch shortly.",
  closed: "Hi {first_name},\n\nThanks for your email about the {listing}. We're closed right now, and one of our team will be in touch as soon as we open.",
} as const;

/** The words filled in, in the database's order (dealer_reply_fill()). */
export function fillReply(text: string, vars: Partial<Record<string, string>>): string {
  let t = String(text ?? "");
  for (const [k] of REPLY_WORDS) t = t.split(`{${k}}`).join(vars[k] ?? "");
  return t;
}

/** The first word in braces a reply can't use ("frist_name"), or null (dealer_reply_bad_word()). */
export function badReplyWord(text: string): string | null {
  for (const m of String(text ?? "").matchAll(/\{([^{}]*)\}/g)) if (!REPLY_WORDS.some(([k]) => k === m[1])) return m[1];
  return null;
}

/** The whole reply as the buyer gets it: the business's message, its signature, what it is, and who it's sent for
 *  (dealer_reply_body()). `sender` is the line store_sender_line() makes ("Sent by Tyrebiter for <legal name>, ABN …"),
 *  as store_forms() gives it: the law asks that an email sent for a business names it (migration 104). */
export function replyBody(message: string, sign: { name?: string | null; store: string; phone?: string | null; suburb?: string | null; state?: string | null;
  website?: string | null; sender?: string | null }, title: string): string {
  const t = (s: string | null | undefined) => String(s ?? "").trim();
  const name = t(sign.name);
  const place = [t(sign.suburb), t(sign.state)].filter(Boolean).join(", ");
  const lines = [name || sign.store, name && name !== sign.store ? sign.store : "", t(sign.phone), place, t(sign.website)].filter(Boolean);
  const sender = t(sign.sender);
  return `${t(message)}\n\n${lines.join("\n")}\n\nThis is an automatic reply from ${sign.store} to your email about their ${title} on Tyrebiter. Reply to this email to reach them.`
    + (sender ? `\n${sender}` : "");
}
