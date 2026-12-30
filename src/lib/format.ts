/** "$1,234", or "$10.25" with `cents`; "−$5" for less than nothing, like a balance that's owed. */
export const money = (n: number | null | undefined, cents = false) => {
  if (n == null) return "–";
  const s = Math.abs(Number(n)).toLocaleString("en-AU", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return `${Number(n) < 0 && /[1-9]/.test(s) ? "−" : ""}$${s}`;
};

/** Whole dollars, or dollars and cents when there are cents ("$49", "$0.81"). */
export const moneyAuto = (n: number | null | undefined) => money(n, n != null && Math.round(Number(n) * 100) % 100 !== 0);

export const km = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-AU") + " km");

const pad = (n: number) => (n < 10 ? "0" : "") + n;

export function countdown(ms: number) {
  if (ms <= 0) return "Ended";
  const s = Math.ceil(ms / 1000); // (part of a second left is a second left: never none while it's open)
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m`;
  if (h > 0) return `${h}h ${pad(m)}m ${pad(sec)}s`;
  return `${m}m ${pad(sec)}s`;
}

/** Time left in words, the way the reference site's listing counts down to its close: "13 days, 23 hours, 56 minutes";
 *  under a day "5 hours, 3 minutes, 9 seconds"; under an hour "3 minutes, 9 seconds". */
export function timeLeft(ms: number) {
  if (ms <= 0) return "Closed";
  const s = Math.ceil(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const n = (v: number, w: string) => `${v} ${w}${v === 1 ? "" : "s"}`;
  if (d > 0) return `${n(d, "day")}, ${n(h, "hour")}, ${n(m, "minute")}`;
  if (h > 0) return `${n(h, "hour")}, ${n(m, "minute")}, ${n(sec, "second")}`;
  return `${n(m, "minute")}, ${n(sec, "second")}`;
}

export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-AU", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Australia/Brisbane" }) : "–";

/** "Thu 5 Nov" (Brisbane time, like every auction time on the site). */
export const dayShort = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Brisbane" }) : "–";

export const dateLong = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "Australia/Brisbane" }) : "–";

export const maskMobile = (m: string | null | undefined) => {
  const d = (m || "").replace(/\D/g, "");
  return d.length >= 10 ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : m || "";
};

export const toE164 = (au: string) => {
  const d = au.replace(/\D/g, "");
  if (d.startsWith("61")) return "+" + d;
  if (d.startsWith("0")) return "+61" + d.slice(1);
  return "+" + d;
};

/** The steps bidding goes up by, as the reference site's, in whole dollars as our bids are: $1 up to $200, $5 to $1,000, $10 to
 *  $5,000, $50 to $25,000, then $100 (bid_increment() in the database, migration 151). */
export const BID_STEPS: readonly (readonly [under: number, step: number])[] = [[200, 1], [1000, 5], [5000, 10], [25000, 50]];
export const BID_STEP_TOP = 100;
export const bidIncrement = (n: number) => BID_STEPS.find(([under]) => n < under)?.[1] ?? BID_STEP_TOP;
/** A plain bid goes in in full, so it can't be more than ten times the price now ($5,000 on a listing at $500), or $1,000
 *  while the price is under $100: one zero too many never gets in. An auto-bid has no limit, as it only goes as far as it
 *  takes (bid_limit() in the database, migration 154). */
export const BID_LIMIT = { times: 10, least: 1000 } as const;
export const bidLimit = (price: number) => Math.max(BID_LIMIT.times * price, BID_LIMIT.least);
/** A bid (or a withdrawal) in an auction's last 2 minutes closes it 2 minutes later, every time, as the reference site's do
 *  (late_bid_minutes() in the database, migration 152). */
export const LATE_BID_MINUTES = 2;
/** The agent model's (selling.model 'agent', switched off): a truck auction's steps. */
export const agentIncrement = (n: number) => (n < 5000 ? 100 : n < 20000 ? 250 : 500);

/** How long ago, the way an alerts list says it: "Just now", "5 min ago", "3 hours ago", "Yesterday", "12 Dec". */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) { const h = Math.floor(s / 3600); return `${h} hour${h === 1 ? "" : "s"} ago`; }
  if (s < 172800) return "Yesterday";
  return new Date(t).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Brisbane" });
}
