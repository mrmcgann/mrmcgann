// Creators (the Super Trucker Creator Agreement): their codes and links, what a sale earns them, statement months and
// the words for all of it. Pure (no Next or Node imports): the website, the server, the app and the unit tests use it.
// The database decides who is a Referred Buyer and what's earned or paid (migration 42); this file mirrors its rules
// where a page needs them, and tests/unit/creators.test.mjs holds the two together.

/** Clause 6.2: the account is opened within 30 days of using the link. */
export const LINK_DAYS = 30;
/** The creator link this browser used first, signed by the server (src/lib/creatorsServer.ts). */
export const REF_COOKIE = "st_ref";
/** The creators.code check in the database, word for word: 3 to 24 lower-case letters, digits or hyphens, starting
 *  and ending with a letter or digit. */
export const CODE_RE = /^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const cleanCode = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/^@/, "");
export const isCode = (v: unknown) => CODE_RE.test(cleanCode(v));

/** A code to suggest from a creator's handle ("@Big Rig Dave" → "big-rig-dave"); empty if there's nothing to use. */
export function codeFromHandle(handle: string): string {
  const s = cleanCode(handle).replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 24).replace(/-+$/, "");
  return CODE_RE.test(s) ? s : "";
}

/** The link a creator shares. `to` is a page on our site (a truck's listing, say) to land on after the link is noted. */
export function creatorLink(site: string, code: string, to?: string | null): string {
  const base = `${site.replace(/\/+$/, "")}/c/${cleanCode(code)}`;
  return to && to !== "/" ? `${base}?to=${encodeURIComponent(to)}` : base;
}

/** The page on our site an address points to ("https://supertrucker.com.au/lot/1234?x=1" or "/lot/1234" → "/lot/1234?x=1");
 *  null for another website or something that isn't an address. */
export function sitePath(input: string, site: string): string | null {
  const s = String(input ?? "").trim();
  if (!s) return null;
  let own: URL;
  try { own = new URL(site); } catch { return null; }
  try {
    const u = s.startsWith("/") && !s.startsWith("//") ? new URL(s, own) : new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = (h: string) => h.toLowerCase().replace(/^www\./, "");
    if (host(u.hostname) !== host(own.hostname)) return null;
    return u.pathname + u.search;
  } catch { return null; }
}

/** Where a creator link lands: the page, tagged so the visit shows as the creator's in Insights (the traffic counter
 *  reads utm_* tags; nothing about the visitor is stored by the link itself). A page already tagged keeps its tags. */
export function landingPath(to: string, code: string): string {
  const [path, query = ""] = to.split("?");
  const q = new URLSearchParams(query);
  if (!q.has("utm_source")) { q.set("utm_source", "creator"); q.set("utm_medium", "creator"); q.set("utm_campaign", cleanCode(code)); }
  return `${path}?${q.toString()}`;
}

const round2 = (n: number) => Math.round((n + Math.sign(n) * Number.EPSILON) * 100) / 100;

/** The agreement's "Buyer's Premium" on an invoice: our premium before GST, without the transport (which the invoice
 *  carries inside the premium). */
export const commissionBase = (premium: number, transport = 0) => Math.max(round2(Number(premium || 0) - Number(transport || 0)), 0);

/** What a sale earns the creator, and the GST on it for a creator registered for GST: creator_accrue(), in the database. */
export function commissionFor(premium: number, transport: number, rate: number, gstRegistered: boolean) {
  const base = commissionBase(premium, transport);
  const amount = round2(base * rate);
  return { base, amount, gst: gstRegistered ? round2(amount * 0.1) : 0 };
}

/** Clause 8.2: 47% for the ATO from a payment to a creator who hasn't quoted an ABN, as admin_creator_pay() works it out:
 *  nothing with an ABN, with the ATO's "Statement by a supplier" on file, or on a payment of $75 or less before GST. */
export function withholdingFor(amount: number, gst: number, o: { abn: boolean; statement?: boolean; rate?: number; threshold?: number }): number {
  if (o.abn || o.statement || amount <= (o.threshold ?? 75)) return 0;
  return round2((amount + gst) * (o.rate ?? 0.47));
}

/** A statement month, "2026-11", in Brisbane time (brisbane_month() in the database). */
export function monthKey(d: Date | string): string {
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Brisbane", year: "numeric", month: "2-digit" }).formatToParts(new Date(d));
  return `${parts.find((p) => p.type === "year")?.value}-${parts.find((p) => p.type === "month")?.value}`;
}
export const isMonthKey = (v: unknown) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v ?? ""));
/** "2026-11" or "2026-11-01" → "November 2026" */
export function monthLabel(key: string): string {
  const [y, m] = String(key).split("-").map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : String(key);
}
/** Clause 8.1: a month's commission is paid by the 15th of the next month ("15 December 2026"). */
export function payByLabel(key: string): string {
  const [y, m] = String(key).split("-").map(Number);
  return m === 12 ? `15 January ${y + 1}` : `15 ${MONTHS[m]} ${y}`;
}
/** The month before ("2026-01" → "2025-12"). */
export function prevMonth(key: string): string {
  const [y, m] = String(key).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** One line of a creator's commission (creator_statement() and my_creator() in the database). */
export interface CreatorLine {
  id: number; kind: "commission" | "clawback" | "adjustment"; title: string | null; sale_at: string | null; earned_at?: string | null;
  base: number; rate: number | null; amount: number; gst: number; status: "pending" | "earned" | "paid" | "void"; month?: string | null;
  note: string | null; payment?: string | null;
}
/** A month's statement, as creator_statement() returns it (the creator, or staff). */
export interface CreatorStatement {
  creator: { id: string; code: string; name: string; business_name: string | null; abn: string | null; gst_registered: boolean;
    no_abn_statement: boolean; status: string; email: string | null };
  month: string; closed: boolean; lines: CreatorLine[]; amount: number; gst: number; total: number; unpaid: number;
  payments: { number: string; paid_at: string; amount: number; gst: number; withheld: number; paid: number; ref: string }[];
  min_payout: number; no_abn_rate: number; no_abn_threshold: number;
}
/** The statement's number: one per creator and month ("ST-BIGRIGDAVE-2026-11"). */
export const statementNumber = (code: string, key: string) => `ST-${cleanCode(code).toUpperCase()}-${String(key).slice(0, 7)}`;

/** Each line on a creator's page and statement. */
export const STATUS_WORDS: Record<string, string> = {
  pending: "Paid for. Earned once it's collected and the claim window has passed",
  earned: "Earned",
  paid: "Paid",
  void: "Sale cancelled before it was complete: nothing earned",
};
export function lineLabel(l: { kind: string; title?: string | null; note?: string | null }): string {
  if (l.kind === "adjustment") return `Adjustment: ${l.note || "correction"}`;
  if (l.kind === "clawback") return `Taken back: ${l.title || "a sale"} (${(l.note || "Sale cancelled").replace(/\s*\(clause [^)]*\)\s*$/, "")})`;
  return l.title || "A truck";
}

/** The statement's name: our recipient-created tax invoice for a creator registered for GST (clause 8.3), otherwise a
 *  commission statement. */
export const statementTitle = (gstRegistered: boolean) => (gstRegistered ? "Recipient created tax invoice" : "Commission statement");
/** What the creator supplied us (a tax invoice describes it): their posts and referrals under the agreement. */
export const SUPPLY_WORDS = "Promotion of the Super Trucker auction and referral of buyers under the Super Trucker Creator Agreement: commission on Sales completed in the month (clause 6).";
/** The written agreement an RCTI relies on, on every one we issue (RCTI Determination 2023 s 8; creator agreement 8.3). */
export const RCTI_TERMS = "Issued by Super Trucker, the recipient, under its written agreement with the supplier (Creator Agreement clause 8.3). The supplier won't issue a tax invoice for these supplies. Both parties are registered for GST and will each tell the other if they stop being registered.";

/** The database's answers, in plain English (friendly() in src/lib/api.ts asks here first). */
const ERRORS: [string, string][] = [
  ["creator_code_bad", "Use 3 to 24 lower-case letters, numbers or hyphens for the code, starting and ending with a letter or number."],
  ["creator_code_taken", "Another creator already has that code. Choose another."],
  ["creator_code_locked", "That code is on their posts and people have joined with it, so it can't change. Add a new creator if they need a new code."],
  ["creator_name_needed", "Enter the name we pay: the person, or their business."],
  ["creator_abn_bad", "That ABN doesn't check out. Look it up on ABN Lookup."],
  ["creator_gst_needs_abn", "A creator registered for GST has an ABN. Add it, or untick GST."],
  ["creator_rate_bad", "The commission rate is a share between 0 and 1 (0.5 is 50%)."],
  ["creator_email_bad", "Check the email address."],
  ["creator_account_taken", "That member's account is already linked to another creator."],
  ["creator_reason_needed", "Give a reason. It's kept on record."],
  ["creator_not_active", "That creator's agreement has ended."],
  ["creator_not_ended", "That creator is still active."],
  ["creator_already", "That member already counts for a creator. Detach them first."],
  ["creator_own_account", "That's the creator's own account. Their own purchases never count (clause 6.5)."],
  ["creator_member_older", "That member joined before this creator's link existed, so they can't count (clause 6.5)."],
  ["creator_link_expired", "The account was opened more than 30 days after the link was used (clause 6.2)."],
  ["creator_not_attached", "That member doesn't count for any creator."],
  ["creator_amount_bad", "Enter an amount before GST, up to $100,000. Use a minus sign to take money off."],
  ["creator_ref_needed", "Enter the payment's reference from your bank."],
  ["creator_nothing_due", "Nothing is due to this creator for the months that have ended."],
  ["creator_below_minimum", "What's due is under the minimum payment, so it rolls over to next month (clause 8.4)."],
  ["creator_unknown", "We couldn't find a creator with that code."],
];
export function creatorError(m: string): string | null {
  for (const [code, words] of ERRORS) if (m.includes(code)) return words;
  return null;
}
