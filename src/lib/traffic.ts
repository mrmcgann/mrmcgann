// Where a visit came from, what kind of device and page it is, and whether it's a robot.
// Pure functions (no Node or Next imports): used by the tracking endpoint and the unit tests.

export const SOURCES = ["google", "bing", "other-search", "facebook", "instagram", "tiktok", "youtube", "linkedin", "reddit", "x",
  "email", "sms", "newsletter", "app", "referral", "direct"] as const;

export const SEARCH: [RegExp, string][] = [
  [/(^|\.)google\.[a-z.]+$/, "google"], [/(^|\.)bing\.com$/, "bing"],
  [/(^|\.)(duckduckgo\.com|search\.yahoo\.com|yahoo\.com|ecosia\.org|search\.brave\.com|startpage\.com|baidu\.com|yandex\.[a-z]+)$/, "other-search"],
];
export const SOCIAL: [RegExp, string][] = [
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|m\.facebook\.com|l\.facebook\.com)$/, "facebook"], [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)tiktok\.com$/, "tiktok"], [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"], [/(^|\.)(linkedin\.com|lnkd\.in)$/, "linkedin"],
  [/(^|\.)reddit\.com$/, "reddit"], [/(^|\.)(x\.com|twitter\.com|t\.co)$/, "x"],
];

const clean = (s: unknown, max = 60) => String(s ?? "").toLowerCase().replace(/[^a-z0-9._ -]/g, "").trim().slice(0, max) || null;

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
}

/** The source of a visit: tagged links (utm_*) first, then the referring site. Own-site referrers are "direct". */
/** Webmail: a visit from an email read in the browser. */
export const WEBMAIL = /(^|\.)(mail\.google\.com|outlook\.(live|office)\.com|mail\.yahoo\.com)$/;

export function classifySource(input: { referrer?: string | null; utmSource?: string | null; utmMedium?: string | null; utmCampaign?: string | null; ownHost?: string | null; app?: boolean }) {
  const utm = clean(input.utmSource, 40);
  const medium = clean(input.utmMedium, 40);
  const campaign = clean(input.utmCampaign, 80);
  if (input.app) return { source: "app", medium: medium || "app", campaign, referrer: null };
  if (utm) {
    const known = (SOURCES as readonly string[]).includes(utm) ? utm : utm === "fb" ? "facebook" : utm === "ig" ? "instagram" : utm;
    return { source: known, medium: medium || (known === "email" || known === "newsletter" ? "email" : known === "sms" ? "sms" : "tagged"), campaign, referrer: hostOf(input.referrer) };
  }
  const host = hostOf(input.referrer);
  if (!host || (input.ownHost && (host === input.ownHost || host.endsWith(`.${input.ownHost}`)))) return { source: "direct", medium: null, campaign: null, referrer: null };
  if (WEBMAIL.test(host)) return { source: "email", medium: "email", campaign: null, referrer: host };
  for (const [re, s] of SEARCH) if (re.test(host)) return { source: s, medium: "organic", campaign: null, referrer: host };
  for (const [re, s] of SOCIAL) if (re.test(host)) return { source: s, medium: "social", campaign: null, referrer: host };
  return { source: "referral", medium: "referral", campaign: null, referrer: host };
}

export const TABLET = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i;
export const MOBILE = /Mobi|iPhone|iPod|Android|BlackBerry|Opera Mini|IEMobile/i;

export function deviceOf(ua: string, app?: string | null): string {
  if (app === "ios") return "ios-app";
  if (app === "android") return "android-app";
  if (TABLET.test(ua)) return "tablet";
  if (MOBILE.test(ua)) return "mobile";
  return "desktop";
}

export const BOT = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link|whatsapp|telegram|skype|preview|headless|lighthouse|pagespeed|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|undici|go-http|java\/|okhttp|httpclient|scrapy|phantom|selenium|playwright|puppeteer/i;
export const isBot = (ua: string | null | undefined) => !ua || ua.length < 12 || BOT.test(ua);

/** The kind of page, for "views by page" (paths are grouped, never stored with query strings). */
export const LOT_PATH = /^\/lot\/(\d{1,12})(\/|$)/;
/** The first part of a path and the kind of page it is. */
export const PAGES: Record<string, string> = {
  auctions: "auctions", "for-sale": "for-sale", makes: "for-sale", sold: "sold", sell: "sell", sales: "sales", help: "help", join: "join", signin: "account",
  account: "account", watchlist: "account", finance: "partners", insurance: "partners", warranty: "partners", terms: "legal", privacy: "legal",
  "website-terms": "legal", "api-terms": "legal", "seller-agreement": "legal", "listing-promise": "legal", contact: "help", offers: "account",
};

export function pageOf(path: string): { page: string; lotId: number | null } {
  const p = path.split("?")[0].split("#")[0];
  const lot = LOT_PATH.exec(p);
  if (lot) return { page: "lot", lotId: Number(lot[1]) };
  if (p === "/" || p === "") return { page: "home", lotId: null };
  const first = p.split("/")[1] || "";
  return { page: Object.hasOwn(PAGES, first) ? PAGES[first] : "other", lotId: null };
}

// Pages whose address carries a private link (unsubscribe, handover, seller agreement, password reset,
// invoices and offers): the secret part is never stored.
export const PRIVATE = /^\/(u|handover|sell\/agreement|reset|auth|account\/invoices|invoice|offers)\/[^/]+/;

/**
 * Pages a visit isn't counted on (the new website's counters, web/src/app/core/counters.ts, as the first website's
 * Tracker): the staff pages and two-step sign-in, and pages reached through a private link (unsubscribe, a seller's
 * handover or agreement, a password reset, an emailed sign-in).
 */
export const NOT_COUNTED = /^\/(admin|security|u|not-me|handover|sell\/agreement|reset|auth|oauth)(\/|$)/;
export const counted = (path: string) => !NOT_COUNTED.test(path);

/** A path safe to store: path only, at most 200 characters, no query string, fragment or private token. */
export function cleanPath(path: unknown): string {
  let p = String(path ?? "/").split("?")[0].split("#")[0];
  p = (p.startsWith("/") ? p : `/${p}`).replace(/[^\w\-./]/g, "");
  p = p.replace(PRIVATE, (m) => `${m.slice(0, m.lastIndexOf("/"))}/:private`);
  // anything that looks like a token or an id from a link (long random strings, UUIDs) is dropped too
  p = p.split("/").map((seg) => (seg.length >= 20 || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(seg) ? ":private" : seg)).join("/");
  return p.slice(0, 200) || "/";
}

/** Rate-limit key: the IPv4 address, or the /64 network of an IPv6 address (one home or phone). */
export function ipKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const parts = ip.split(":");
  return parts.slice(0, 4).join(":");
}

/** The app's own HTTP clients (React Native on iOS and Android). */
export const APP_AGENT = /CFNetwork|okhttp|Dalvik|Expo|Super(?:%20|\s)?Trucker/i;
export const isAppAgent = (ua: string) => APP_AGENT.test(ua);

export const AU_REGIONS = ["NSW", "VIC", "QLD", "WA", "SA", "TAS", "ACT", "NT"];

/** Australian state from the hosting provider's location headers (country + region code). */
export function regionOf(country: string | null | undefined, region: string | null | undefined): string | null {
  if (!country) return null;
  if (country.toUpperCase() !== "AU") return "overseas";
  const r = String(region || "").toUpperCase().replace(/^AU-/, "");
  return AU_REGIONS.includes(r) ? r : null;
}

/** Search text to store: trimmed, lower case, at most 120 characters, digits kept (prices, years). */
export const cleanQuery = (q: unknown) => String(q ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || null;

/** The browser an error came from (or the app's own HTTP client), for Site health. */
export const BROWSERS: [RegExp, string][] = [
  [/Expo|CFNetwork|okhttp|Super(?:%20|\s)?Trucker/i, "app"], [/Edg\//, "Edge"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox\//, "Firefox"],
  [/CriOS|Chrome\//, "Chrome"], [/Safari\//, "Safari"],
];
export function browserOf(ua: string): string {
  for (const [re, name] of BROWSERS) if (re.test(ua)) return name;
  return "Other";
}

/** Outbound links (/go): robots, link previews and fetch tools, which aren't people clicking. */
export const LINK_BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|curl|wget|python|headless/i;
/** A browser fetching a link before anyone has clicked it (the Purpose, Sec-Purpose and X-Purpose headers). */
export const PREFETCH = /prefetch|prerender/i;

/** Whether a click on one of our outbound links (/go) is a person's: a browser, not a robot or link preview, and not a prefetch. */
export function personClicked(ua: string | null | undefined, purposes: (string | null | undefined)[]): boolean {
  return !!ua && !LINK_BOT.test(ua) && !PREFETCH.test(purposes.map((x) => x || "").join(" "));
}
