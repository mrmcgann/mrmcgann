// The words and rules of the staff's everyday actions that the website's admin route and the API's (/api/admin) share:
// balances, members, creators, ads and partner leads. Pure: api/tools/export-shared.mjs exports the words ("admin"
// "actions") and exported cases hold the API to every rule here (api/tools/admin-cases.mjs).
import { cleanAbn, isAbn } from "./abn.ts";
import { money } from "./format.ts";
import { AD_IMAGE_MAX, AD_SIZES, brisbaneEnd, brisbaneStart, fitsSize, isSize, sizeText, type BannerInput, type ImageInfo } from "./ads.ts";
import { cutText } from "./askWords.ts";

export const ACTION_WORDS = {
  // Balances: a PayID or bank top-up matched by its reference, a withdrawal paid or cancelled, a correction
  topupAmount: "Enter the amount that arrived.",
  topupNotFound: "No PayID or bank top-up has that reference.",
  topupClosed: "That top-up was cancelled. Ask the member to start a new one, or correct their balance.",
  topupBankRef: "Add the bank's reference from the statement.",
  topupAlready: "That one was already recorded.",
  topupRecorded: "Recorded {amount} on their balance{authenticated}. They've been told.",
  topupAuthenticated: ", and they're now authenticated",
  withdrawalBankRef: "Add the bank's reference for the payment.",
  withdrawalReason: "Say why, in a few words: the member is told.",
  adjustAmount: "Enter the correction, for example -10 or 25.",
  noMember: "No member has that email.",
  adjustReason: "Give a reason (the member sees it).",
  // Members
  banWhy: "Say why (they see it).",
  banned: "Banned.",
  bannedBids: "Banned. Their bids came off {count}.",
  banTitle: "Your account has been closed for bidding",
  banBody: "Reason: {reason}. Call us if you think this is a mistake.",
  suspendedByUs: "Suspended by our team",
  // Creators
  abnBad: "That ABN doesn't check out. Look it up on ABN Lookup.",
  rateBad: "The commission rate is a share between 0 and 1 (0.5 is 50%).",
  memberEmail: "Enter the member's email address.",
  memberNotFound: "We couldn't find a member with that email.",
  creatorPaidTitle: "We've paid you {amount}",
  creatorPaidBody: "Your creator commission ({number}) is on its way to your account.{withheld} Your statements are on your creator page.",
  creatorWithheld: " We withheld {amount} for the ATO because we don't have your ABN.",
  // Partner leads
  notFound: "Not found",
  leadFee: "Enter the fee as a number.",
  leadReport: "The report link must start with https://",
  reportTitle: "Your inspection report is ready",
  reportBody: "The mobile inspection report for listing #{lot} is ready: {url}",
  // A banner's image
  imageChoose: "Choose an image.",
  imageTooBig: "The image must be 300 KB or less (this one is {kb} KB). Save it smaller, or as a JPEG or WebP.",
  imageKind: "Use a JPEG, PNG, WebP or GIF image.",
  imageSize: "That image is {width} × {height}. This one needs exactly {size} (or {double} for sharper screens).",
  imageUnreadable: "We couldn't read that image. Save it again as a JPEG, PNG, WebP or GIF and try again.",
  imageNotStored: "Couldn't store the image. Please try again.",
} as const;

/** A word with its blanks filled ("{amount}"), once each: what's filled in is never read for more blanks. */
const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (blank: string, key: string) => (Object.hasOwn(values, key) ? values[key] : blank));
type Body = Record<string, unknown>;
const body = (b: unknown): Body => (b !== null && typeof b === "object" && !Array.isArray(b) ? b : {}) as Body;
/** String(v || ""), cut without splitting a character. */
const text = (v: unknown, max: number) => cutText(String(v || ""), max);

// ---- Balances (migration 50) ----

/** What arrived, as staff typed it ("$51.25"): dollars and cents, anything else dropped. */
export const topupReceived = (raw: unknown) => Math.round(Number(String(raw ?? "").replace(/[^0-9.]/g, "")) * 100) / 100;

/** A correction, plus or minus ("-10", "$25"). */
export const adjustAmount = (raw: unknown) => Math.round(Number(String(raw ?? "").replace(/[^0-9.-]/g, "")) * 100) / 100;

/** What a refusal from admin_record_topup means (null: the general words). */
export function topupProblem(message: string): string | null {
  if (/topup_not_found/.test(message)) return ACTION_WORDS.topupNotFound;
  if (/topup_closed/.test(message)) return ACTION_WORDS.topupClosed;
  if (/bank_ref_needed/.test(message)) return ACTION_WORDS.topupBankRef;
  return null;
}

/** What staff are told once a top-up is recorded. */
export function topupNote(r: unknown): string {
  const o = body(r);
  if (o.already) return ACTION_WORDS.topupAlready;
  return fill(ACTION_WORDS.topupRecorded, { amount: money(Number(o.credited) || 0, true), authenticated: o.authenticated ? ACTION_WORDS.topupAuthenticated : "" });
}

/** What a refusal from admin_withdrawal means (null: the general words). */
export function withdrawalProblem(message: string): string | null {
  if (/bank_ref_needed/.test(message)) return ACTION_WORDS.withdrawalBankRef;
  if (/reason_needed/.test(message)) return ACTION_WORDS.withdrawalReason;
  return null;
}

/** What a refusal from admin_balance_adjust means (null: the general words). */
export const adjustProblem = (message: string): string | null => (/reason_needed/.test(message) ? ACTION_WORDS.adjustReason : null);

/** A member's email as staff typed it, for finding them (null: it isn't one). */
export function memberEmail(raw: unknown): string | null {
  const e = String(raw || "").trim().toLowerCase();
  return /^\S+@\S+\.\S+$/.test(e) ? e : null;
}

/** An email for a case-insensitive exact match (ilike), its wildcards (% and _) and backslashes read as themselves. */
export const likeExact = (s: string) => s.replace(/[\\%_]/g, (x) => `\\${x}`);

// ---- Members ----

/** Banned: and how many live listings their bids came off. */
export const banNote = (removed: unknown) => {
  const n = Number(removed) || 0;
  return n ? fill(ACTION_WORDS.bannedBids, { count: `${n} live auction${n === 1 ? "" : "s"}` }) : ACTION_WORDS.banned;
};

/** What a banned member is told. */
export const banNotice = (reason: string) => ({ title: ACTION_WORDS.banTitle, body: fill(ACTION_WORDS.banBody, { reason }) });

/** The ID check's states (the profiles.id_status check). */
export const ID_STATUSES = ["none", "pending", "verified", "failed"];

/** A change to a member from Admin → Members: lift a suspension (and any ban), suspend, admin or not, their ID check. */
export function memberChange(raw: unknown): { unban: boolean; suspend: boolean; role: "admin" | "buyer" | null; idStatus: string | null } {
  const b = body(raw);
  return {
    unban: b.suspended === false, suspend: b.suspended === true,
    role: b.role === "admin" || b.role === "buyer" ? b.role : null,
    idStatus: typeof b.idStatus === "string" && ID_STATUSES.includes(b.idStatus) ? b.idStatus : null,
  };
}

// ---- Creators (migration 42) ----

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A member's id from a list (the database checks it is one). */
const MEMBER_ID = /^[0-9a-f-]{36}$/i;

/** A creator's details as admin_creator_save takes them, or what's wrong. */
export function creatorInput(raw: unknown): { error: string } | { value: Record<string, unknown> } {
  const b = body(raw);
  const abn = cleanAbn(b.abn);
  if (abn && !isAbn(abn)) return { error: ACTION_WORDS.abnBad };
  const rate = b.rate === undefined || b.rate === null || b.rate === "" ? null : Number(b.rate);
  if (rate !== null && !(rate > 0 && rate <= 1)) return { error: ACTION_WORDS.rateBad };
  const str = (v: unknown, max: number) => cutText(String(v ?? "").trim(), max) || null;
  return {
    value: {
      // an existing creator's id as sent (the database refuses one that isn't), or none for a new creator
      id: typeof b.creatorId === "string" && b.creatorId ? b.creatorId : null, code: String(b.code || ""), name: text(b.name, 120),
      handle: str(b.handle, 120), email: str(b.email, 200), abn: abn || null, business: str(b.business, 160), gst: b.gst === true,
      noAbnStatement: b.noAbnStatement === true, rate, signedOn: ISO_DAY.test(String(b.signedOn || "")) ? String(b.signedOn) : null,
      version: str(b.version, 60), note: str(b.note, 1000),
    },
  };
}

/** Who to count for a creator, or stop counting: a member's id (from a list), or the email they joined with. */
export function creatorMember(raw: unknown): { member: string } | { email: string } | { error: string } {
  const b = body(raw);
  if (typeof b.member === "string" && MEMBER_ID.test(b.member)) return { member: b.member };
  const email = memberEmail(b.email);
  return email ? { email } : { error: ACTION_WORDS.memberEmail };
}

/** What a creator is told once they're paid (admin_creator_pay's answer). */
export function creatorPaidNotice(paid: unknown) {
  const p = body(paid);
  const withheld = Number(p.withheld) || 0;
  return {
    title: fill(ACTION_WORDS.creatorPaidTitle, { amount: money(Number(p.paid) || 0, true) }),
    body: fill(ACTION_WORDS.creatorPaidBody, { number: String(p.number ?? ""), withheld: withheld > 0 ? fill(ACTION_WORDS.creatorWithheld, { amount: money(withheld, true) }) : "" }),
    dedupe: `creator-paid:${String(p.number ?? "")}`,
  };
}

// ---- Ads (migration 43) ----

/** A banner as staff sent it, tidied for bannerProblem() and admin_ad_save. */
export function bannerInput(raw: unknown): BannerInput {
  const b = body(raw);
  const images = b.images !== null && typeof b.images === "object" && !Array.isArray(b.images) ? Object.fromEntries(Object.entries(b.images as Body).map(([k, v]) => [k, String(v)])) : {};
  return {
    kind: String(b.kind || ""), name: text(b.name, 120), advertiser: text(b.advertiser, 120), link: String(b.link || "").trim(), alt: text(b.alt, 200),
    spots: Array.isArray(b.spots) ? b.spots.map(String) : [], images, starts: String(b.starts || ""), ends: String(b.ends || ""), active: b.active !== false,
    checks: Array.isArray(b.checks) ? b.checks.map(String) : [],
  };
}

/** admin_ad_save's arguments for a banner (its id when it's one already saved, its dates as Brisbane's whole days). */
export function bannerSave(raw: unknown, input: BannerInput) {
  const b = body(raw);
  const id = Number(b.bannerId);
  return {
    id: Number.isSafeInteger(id) && id > 0 ? id : null, kind: input.kind, name: input.name, advertiser: input.advertiser || null, link: input.link, alt: input.alt.trim(),
    spots: input.spots, images: input.images, starts: brisbaneStart(input.starts), ends: brisbaneEnd(input.ends), active: input.active, checks: input.checks,
    deal: text(b.deal, 500) || null, note: text(b.note, 1000) || null,
  };
}

/** What's wrong with a banner image before it's stored: the size it's for and its weight (checked before it's read),
 *  then its shape (read from its bytes, never its name; undefined: not read yet). */
export function adImageProblem(size: unknown, bytes: number | null, info?: ImageInfo | null): string | null {
  if (!isSize(size) || bytes === null) return ACTION_WORDS.imageChoose;
  if (bytes > AD_IMAGE_MAX) return fill(ACTION_WORDS.imageTooBig, { kb: String(Math.ceil(bytes / 1024)) });
  if (info === undefined) return null;
  if (!info) return ACTION_WORDS.imageKind;
  const want = AD_SIZES[size];
  if (!fitsSize(size, info.width, info.height)) {
    return fill(ACTION_WORDS.imageSize, { width: String(info.width), height: String(info.height), size: sizeText(size), double: `${want.w * 2} × ${want.h * 2}` });
  }
  return null;
}

// ---- Partner leads (finance, insurance, mobile inspections) ----

export const LEAD_STATUSES = ["new", "sent", "contacted", "booked", "completed", "converted", "lost", "withdrawn"];

/** The change to a lead as staff made it (only what they sent), or what's wrong with it. */
export function leadPatch(raw: unknown): { error: string } | { value: Record<string, unknown> } {
  const b = body(raw);
  const patch: Record<string, unknown> = {};
  if (typeof b.status === "string" && LEAD_STATUSES.includes(b.status)) patch.status = b.status;
  if (b.revenue !== undefined && b.revenue !== "") {
    const r = Number(String(b.revenue).replace(/[$,]/g, ""));
    if (!Number.isFinite(r) || r < 0) return { error: ACTION_WORDS.leadFee };
    patch.revenue = r;
  }
  if (typeof b.note === "string") patch.admin_note = cutText(b.note, 500);
  if (typeof b.report === "string" && b.report) {
    if (!/^https:\/\//.test(b.report)) return { error: ACTION_WORDS.leadReport };
    patch.report_url = b.report;
  }
  return { value: patch };
}

/** What the member is told when a mobile inspection's report is added. */
export const reportNotice = (lot: unknown, url: string) => ({ title: ACTION_WORDS.reportTitle, body: fill(ACTION_WORDS.reportBody, { lot: String(lot ?? ""), url }) });
