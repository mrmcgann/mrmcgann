// Feedback on every account, the reference site's style (migration 48; register section 26): after a marketplace sale the buyer
// and the seller rate each other once (positive, neutral or negative, with a comment), the other replies once, and the
// person it's about can report it to our team. Words and checks, pure: website, server and app.

export type Rating = "positive" | "neutral" | "negative";
export interface FeedbackSummary { positive: number; neutral: number; negative: number; total: number; percent: number | null }
export interface FeedbackRow {
  id: number; rating: Rating; comment: string; reply: string | null; replied_at: string | null; created_at: string; edited_at: string | null;
  from_role: "buyer" | "seller"; lot_title?: string; from_name?: string; removed_at?: string | null; removed_reason?: string | null; reported_at?: string | null;
}
export interface MemberProfile {
  name: string; since: string; id_verified: boolean; mobile_verified: boolean; suspended: boolean; summary: FeedbackSummary; feedback: FeedbackRow[]; listings: number[];
  /** a business membership (migration 87): the reference site's in-trade label on the profile */
  business?: boolean;
}
export interface SellerCard { name: string | null; since: string; id_verified: boolean; business: boolean; summary: FeedbackSummary;
  /** the seller's store, when they have one on show (migration 49) */
  store?: import("./stores").StoreCard | null }

export const RATINGS: Record<Rating, { label: string; colour: string }> = {
  positive: { label: "Positive", colour: "var(--mint)" },
  neutral: { label: "Neutral", colour: "var(--panel2)" },
  negative: { label: "Negative", colour: "var(--berry)" },
};
export const RATING_KEYS: Rating[] = ["positive", "neutral", "negative"];

export const COMMENT_MAX = 280;
export const FEEDBACK_DAYS = 60;      // left up to 60 days after the sale
export const CHANGE_DAYS = 30;        // changed within 30 days of leaving it

/** "98% positive feedback (52)", as the reference site's seller box says it; "No feedback yet". */
export function summaryLine(s: FeedbackSummary | null | undefined): string {
  if (!s || !s.total) return "No feedback yet";
  return `${s.percent == null ? "No positive or negative feedback" : `${s.percent}% positive feedback`} (${s.total})`;
}

/** The feedback rules, as members are told them (Terms, Help); staff take down feedback only for these. */
export const FEEDBACK_RULES: string[] = [
  "It's about this trade: how the item matched its listing, the payment, the pick-up or shipping, and how you were treated.",
  "No phone numbers, emails, addresses, websites or other personal details.",
  "Nothing abusive, threatening, obscene or discriminatory.",
  "Never used to pressure someone (\"refund me or I'll leave a negative\").",
];
/** What the feedback form asks for when something's missing. */
export const FEEDBACK_ASK = {
  rating: "Choose positive, neutral or negative.",
  reply: "Write a short reply.",
  report: "Tell us which rule it breaks, and why.",
};
export const FEEDBACK_NOT_REMOVED = "We don't take feedback down because it's negative. We take it down when it breaks these rules, or when a court or tribunal tells us to.";
export const REPORT_PROMISE = "Our team looks at every report and decides within 7 days. We'll tell you what we decided.";

/** A member name: 3 to 20 letters, numbers, dots, dashes or underscores, starting with a letter or number (set_member_name()). */
export function memberNameProblem(raw: string): string | null {
  const v = String(raw || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,19}$/.test(v) || /^[0-9._-]+$/.test(v)) return "A member name is 3 to 20 letters, numbers, dots, dashes or underscores, starting with a letter or number.";
  if (/(tyrebiter|admin|staff|support|official|moderator|help)/i.test(v)) return "That name is kept for Tyrebiter's own team.";
  if (/\d{6,}/.test(v.replace(/[^0-9]/g, ""))) return "A member name can't include a phone number.";
  return null;
}
export const MEMBER_NAME_HINT = "Shown on your listings, your profile and your feedback. It doesn't have to be your real name, and you can change it once every 30 days.";

/** "tr***y": a buyer's member name in someone else's feedback (mask_member_name()). */
export const maskMemberName = (p: string | null | undefined) => (!p || p.length < 3 ? "A member" : `${p.slice(0, 2)}***${p.slice(-1)}`);

/** Feedback words a member writes: a few words, no contact details (has_contact_details()). */
export function commentProblem(raw: string, max = COMMENT_MAX): string | null {
  const v = String(raw || "").replace(/\s+/g, " ").trim();
  if (v.length < 3) return "Say a few words about the trade.";
  if (v.length > max) return `Up to ${max} characters.`;
  if (/(@|https?:\/\/|www\.|\.com\b|\.au\b)/i.test(v) || /\d{8,}/.test(v.replace(/[\s().+-]/g, ""))) return "No phone numbers, emails or websites.";
  return null;
}

/** Errors from the database, in words. */
export function feedbackError(message: string | null | undefined): string {
  const m = String(message || "");
  const code = m.split(":")[0].trim();
  const words: Record<string, string> = {
    not_found: "We couldn't find that sale in your account.",
    bad_rating: "Choose positive, neutral or negative.",
    feedback_removed: "Your feedback on this sale was taken down, so it can't be left again.",
    feedback_final: `Feedback can be changed for ${CHANGE_DAYS} days after it's left.`,
    feedback_closed: `Feedback can be left for ${FEEDBACK_DAYS} days after the sale.`,
    already_replied: "You've replied to this feedback.",
    name_taken: "That member name is taken. Try another.",
    name_recent: "You can change your member name once every 30 days.",
    reserved_name: "That name is kept for Tyrebiter's own team.",
    not_signed_in: "Log in first.",
  };
  if (words[code]) return words[code];
  const rest = m.split(":").slice(1).join(":").trim();
  return rest ? `${rest.charAt(0).toUpperCase()}${rest.slice(1)}.` : "That didn't work. Try again.";
}

/** "Member since December 2026". */
const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Member since Friday, 1 August 2008" (Brisbane's day), as the reference site's seller box says it. Fixed names, never the system's. */
export const sinceLine = (iso: string | null | undefined) => {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Brisbane", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(iso)).reduce<Record<string, number>>((a, x) => (x.type === "literal" ? a : { ...a, [x.type]: Number(x.value) }), {});
  return `Member since ${WEEKDAY_LONG[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()]}, ${p.day} ${MONTH_LONG[p.month - 1]} ${p.year}`;
};
