// Store pages for businesses (migration 49; register section 26): a branded page by the month, with every live
// listing of the business. Words and checks, pure: website, server and app.

export interface StoreForm {
  slug: string; name: string; tagline?: string | null; about?: string | null; colour?: string | null; phone?: string | null; website?: string | null;
  suburb?: string | null; state?: string | null; dealer_licence?: string | null; dealer_licence_state?: string | null; logo_path?: string | null; banner_path?: string | null;
}
export interface StoreCard { slug: string; name: string; logo_path: string | null; colour: string; licence: string | null }
export interface StorePage {
  store: StoreForm & { id: number; abn: string | null; licence: string | null; colour: string };
  member: string | null; id_verified: boolean; since: string; summary: import("./feedback").FeedbackSummary; listings: number[];
}

export const STORE_STATES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];
/** The brand colours a store can pick (each readable with white or dark text). */
export const STORE_COLOURS: [string, string][] = [["#1D1D1F", "Charcoal"], ["#2F5BFF", "Blue"], ["#0B6E4F", "Green"], ["#B42318", "Red"], ["#C2410C", "Orange"],
  ["#7A42E0", "Purple"], ["#0E7490", "Teal"], ["#854D0E", "Brown"], ["#FFC93C", "Yellow"], ["#3DDC97", "Mint"]];

/** A store by the month and its one-off setup, GST included: Trade Me's NZ$79 and NZ$399 (before GST) in Australian
 *  dollars, $65 and $327 before GST (migration 50). */
export const storePrice = (selling: { store_price?: unknown } | null | undefined) => (Number(selling?.store_price) > 0 ? Number(selling?.store_price) : 71.5);
export const storeSetup = (selling: { store_setup?: unknown } | null | undefined) => (Number(selling?.store_setup) >= 0 && selling?.store_setup != null && selling?.store_setup !== "" ? Number(selling?.store_setup) : 359.7);
const aud = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const exGst = (n: number) => Math.round((n / 1.1) * 100) / 100;

/** What a store gives a business, as the store page sets it out. Never a number of views or sales. */
export const STORE_PERKS: string[] = [
  "Your own page at tyrebiter.com.au/stores/your-name, with your logo, banner and colour",
  "Every listing you have live, in one place, with your name and logo beside each one",
  "Your phone number, website and where you are, for buyers who want to deal with a business",
  "Your motor dealer licence shown, once we've checked it on your state's register",
];
export const STORE_PAY_LINE = (price: number, setup = 0) =>
  `${aud(exGst(price))} + GST a month (${aud(price)})${setup > 0 ? `, and ${aud(exGst(setup))} + GST (${aud(setup)}) once to set it up` : ""}, by card. Cancel any time: your store stays up until the end of the month you've paid for. Each listing still pays its own listing fee.`;

/** White or dark text on a brand colour (WCAG relative luminance). */
export function textOn(hex: string | null | undefined): "#FFFFFF" | "#1D1D1F" {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "#FFFFFF";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (1.05) / (lum + 0.05) >= (lum + 0.05) / 0.05 ? "#FFFFFF" : "#1D1D1F";
}

/** Checks a store before it's saved (store_save() checks it again). */
export function storeProblem(f: StoreForm): string | null {
  const slug = String(f.slug || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(slug)) return "The web address is 3 to 40 lowercase letters, numbers or dashes.";
  if (/(tyrebiter|admin|staff|support|official|help)/.test(slug)) return "That web address is kept for Tyrebiter.";
  const name = String(f.name || "").trim();
  if (name.length < 2 || name.length > 60) return "The store's name is 2 to 60 characters.";
  if (String(f.tagline || "").length > 90) return "The tagline is up to 90 characters.";
  if (/(@|https?:\/\/|www\.|\.com\b|\.au\b)/i.test(String(f.tagline || "")) || /\d{8,}/.test(String(f.tagline || "").replace(/[\s().+-]/g, ""))) {
    return "Put your phone number and website in their own boxes, not the tagline.";
  }
  if (String(f.about || "").length > 2000) return "About your business is up to 2,000 characters.";
  if (f.colour && !/^#[0-9A-Fa-f]{6}$/.test(f.colour)) return "Choose a colour.";
  if (f.phone && !/^[0-9 +()]{8,20}$/.test(f.phone)) return "Check the phone number.";
  if (f.website && !/^https:\/\/\S{4,200}$/.test(f.website)) return "The website starts with https://.";
  if (f.state && !STORE_STATES.includes(String(f.state).toUpperCase())) return "Choose the state.";
  if (!!String(f.dealer_licence || "").trim() !== !!String(f.dealer_licence_state || "").trim()) return "Give the licence number and the state that issued it, or neither.";
  return null;
}

export function storeError(message: string | null | undefined): string {
  const m = String(message || "");
  const code = m.split(":")[0].trim();
  const words: Record<string, string> = {
    not_signed_in: "Sign in first.", account_suspended: "Your account is suspended. Call us.", slug_taken: "That web address is taken. Try another.",
    slug_fixed: "The web address can't change once the store has gone live.", store_suspended: "Your store is suspended. Call us to sort it out.",
  };
  if (words[code]) return words[code];
  const rest = m.split(":").slice(1).join(":").trim();
  return rest ? `${rest.charAt(0).toUpperCase()}${rest.slice(1)}.` : "That didn't work. Try again.";
}
