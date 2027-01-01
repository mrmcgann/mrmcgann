// Admin's words and rules that the website's admin routes and the API's (/api/admin) share: the door (two-step sign-in
// first), Site health's buttons and what they say, and the settings staff can change, with the checks each must pass.
// Pure: api/tools/export-shared.mjs exports the words ("admin") and exported cases hold the API to every rule here.
import { cleanAdSettings } from "./ads.ts";
import { cutText } from "./askWords.ts";

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export const ADMIN_WORDS = {
  twoStepFirst: "Finish two-step sign-in first (Admin asks for your authenticator code).",
  adminsOnly: "Admins only.",
  unknownAction: "Unknown action",
  unknownRequest: "Unknown action.",
  unknownFix: "Unknown fix.",
  unknownStatus: "Unknown status.",
  saved: "Saved.",
  didntWork: "That didn't work.",
  insightStatus: "Choose done or dismissed.",
  unknownSetting: "Unknown setting.",
  noValue: "Nothing to save.",
  noRetries: "There were no failed messages to retry.",
  nothingHeld: "Nothing's holding the database up now.",
} as const;

/** What "Run the checks" says. */
export const runMessage = (bad: number, watch: number) =>
  bad ? `Checked. ${plural(bad, "problem")} to fix.` : watch ? `Checked. ${plural(watch, "thing")} to keep an eye on.` : "Checked. Everything's running normally.";

/** What marking an error says. */
export const errorStatusMessage = (status: string) =>
  status === "fixed" ? "Marked fixed. If it happens again it reopens here." : status === "ignored" ? "Ignored. It's still counted, but it won't count towards the checks." : "Reopened.";

/** "Run the clock now": what it did. */
export const clockRunMessage = (closed: number, finished: number, sent: number, failed: number) =>
  `Done. Closed ${plural(closed, "listing")}, finished ${plural(finished, "sale")} and sent ${plural(sent, "message")}${failed ? ` (${failed} failed)` : ""}.`;

/** "Retry failed messages": how many went back in the queue. */
export const retryMessage = (n: number) => (n ? `${plural(n, "message")} put back in the queue. They go out within a minute.` : ADMIN_WORDS.noRetries);

/** "Let the others past": how many were ended. */
export const letGoMessage = (n: number) => (n ? `${n === 1 ? "It's" : `${n} of them are`} ended, and what ${n === 1 ? "it" : "they"} had begun is undone. Everything behind ${n === 1 ? "it" : "them"} goes on.` : ADMIN_WORDS.nothingHeld);

/** Site health's own settings as saved: alerts and texts on unless switched off, and the database's size limit (0.5 GB to 4 TB). */
export function healthSettings(current: unknown, b: { alerts?: unknown; sms?: unknown; db_limit_gb?: unknown }): Record<string, unknown> {
  const v = (current !== null && typeof current === "object" && !Array.isArray(current) ? current : {}) as Record<string, unknown>;
  const limit = Number(b.db_limit_gb);
  return { ...v, alerts: b.alerts !== false, sms: b.sms !== false, db_limit_gb: limit >= 0.5 && limit <= 4096 ? limit : v.db_limit_gb ?? 8 };
}

/** What an admin action was about, for the admin log: the first of these the request names (a whole character at a time). */
export const AUDIT_TARGETS = ["userId", "invoiceId", "lotId", "agreementId", "offerId", "id", "member", "key", "leadId", "appraisalId", "collectionId", "claimId",
  "payoutId", "videoId", "transferId", "saleId", "jobId", "creatorId", "bannerId", "account", "product", "disputeId", "queueItem", "checkId",
  "patternId", "shiftId", "staffId", "incidentId", "postId", "campaignId", "chatId", "appId", "feeId", "bookingId", "sampleId", "updateId", "month", "part", "causeId", "dateId", "alarmId", "door", "lockId"];
export function auditTarget(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const t = body as Record<string, unknown>;
  const k = AUDIT_TARGETS.find((x) => Object.hasOwn(t, x) && t[x] !== undefined && t[x] !== null);
  return k ? `${k}:${cutText(String(t[k]), 80)}` : null;
}

/** The settings staff can change from Admin → Settings. */
export const SETTING_KEYS = ["fees", "auction", "selling", "terms", "finance", "newsletter", "business", "insights", "seo", "security", "ads"];
const AFTER_STATES = ["QLD", "NSW", "WA", "SA", "TAS", "ACT", "NT"];

/** A setting as staff send it: the value to save, or what's wrong with it. */
export function cleanSetting(key: unknown, value: unknown): { value: unknown } | { error: string } {
  if (typeof key !== "string" || !SETTING_KEYS.includes(key)) return { error: ADMIN_WORDS.unknownSetting };
  // our ad spots: which are on, which show the "Ad space" card, and the email for advertising enquiries
  if (key === "ads") return cleanAdSettings(value);
  // the settings table needs a value (a setting can't be emptied, only changed)
  if (value === null || value === undefined) return { error: ADMIN_WORDS.noValue };
  const v = (value !== null && typeof value === "object" ? value : {}) as Record<string, unknown>;
  if (key === "security" && (typeof value !== "object" || value === null || typeof v.admin_mfa !== "boolean" || Object.keys(v).length !== 1)) return { error: "Choose whether admins need two-step sign-in." };
  if (key === "fees") {
    if (Number(v.surcharge_rate) > 0) return { error: "Card surcharges on Visa, Mastercard and eftpos are banned from 1 October 2026. Keep it at 0." };
    if (Number(v.late_interest_rate) < 0 || Number(v.late_interest_rate) > 20) return { error: "Keep interest on overdue balances between 0 and 20% a year. A higher rate risks being an unfair term." };
    if (v.pay_mode !== undefined && !["hold", "transfer", "deposit"].includes(String(v.pay_mode))) return { error: "Choose the card hold, no deposit or bidding deposit." };
    // the tiered premium and the card hold (migration 40)
    if (v.premium_rate_high !== undefined && !(Number(v.premium_rate_high) >= 0 && Number(v.premium_rate_high) <= 0.3)) return { error: "Keep the premium rate above the tier between 0 and 0.3 (30%)." };
    if ((v.premium_rate_high !== undefined) !== (v.premium_tier !== undefined)) return { error: "A tiered premium needs both the rate above the tier and the tier itself (or neither)." };
    if (v.premium_tier !== undefined && !(Number(v.premium_tier) >= 1000)) return { error: "The tier must be at least $1,000." };
    if (v.pay_mode === "hold" && !(Number(v.hold_amount) >= 100 && Number(v.hold_high) >= Number(v.hold_amount) && Number(v.hold_high_from) > 0)) return { error: "Set the card hold: at least $100, the bigger hold no less than it, and the price the bigger hold starts from." };
    if (v.hold_high !== undefined && Number(v.hold_high) > 10000) return { error: "Keep the card hold at $10,000 or less: a bigger hold risks being an unfair deposit." };
  }
  if (key === "auction" && v.format !== undefined && !["weekly", "live"].includes(String(v.format))) return { error: "Choose the weekly or the live auction." };
  if (key === "fees") {
    if (v.deposit_rate !== undefined && !(Number(v.deposit_rate) >= 0.02 && Number(v.deposit_rate) <= 0.5)) return { error: "Keep the bidding deposit between 0.02 (2%) and 0.5 (50%) of the bid limit." };
    if (v.deposit_min !== undefined && !(Number(v.deposit_min) >= 50)) return { error: "The minimum bidding deposit must be at least $50." };
    if (v.deposit_cap !== undefined && Number(v.deposit_cap) !== 0 && !(Number(v.deposit_cap) >= Number(v.deposit_min ?? 0))) return { error: "The no-limit deposit must be 0 (no cap) or at least the minimum deposit." };
  }
  // selling after the auction: never Victoria (a consigned vehicle can only be sold there at auction)
  if (key === "selling" && v.after_auction_states !== undefined) {
    const states = v.after_auction_states;
    if (!Array.isArray(states) || states.some((x: unknown) => !AFTER_STATES.includes(String(x)))) return { error: "Choose from QLD, NSW, WA, SA, TAS, ACT and NT. Victoria can't be switched on: a consigned vehicle can only be sold there at auction." };
  }
  // the licence Queensland's appointment form prints (Form 9, Part 2)
  if (key === "business" && v.qld_licence_expiry && !/^\d{4}-\d{2}-\d{2}$/.test(String(v.qld_licence_expiry))) return { error: "Enter the licence's expiry date." };
  if (key === "business" && String(v.qld_licence_no ?? "").length > 40) return { error: "Check the licence number." };
  return { value };
}
