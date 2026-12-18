// Store pages for businesses (migration 49; register section 26): a branded page by the month, with every live
// listing of the business. Words and checks, pure: website, server and app.

export interface StoreForm {
  slug: string; name: string; tagline?: string | null; about?: string | null; colour?: string | null; phone?: string | null; website?: string | null;
  suburb?: string | null; state?: string | null; dealer_licence?: string | null; dealer_licence_state?: string | null; logo_path?: string | null; banner_path?: string | null;
  pages?: StoreInfoPage[] | null;
}
/** One of a store's own pages (migration 65; Trade Me Stores' help panel): a title and what it says, as plain text. */
export interface StoreInfoPage { title: string; body: string }
/** A store has up to 5 pages, each titled in 2 to 40 characters and saying up to 3,000 (store_pages_clean()). */
export const STORE_PAGES_MAX = 5;
export const STORE_PAGE_TITLE_MAX = 40;
export const STORE_PAGE_BODY_MAX = 3000;
/** The pages most stores have, offered by name in the editor (a store can title its own). */
export const STORE_PAGE_IDEAS = ["Opening hours", "Payment and pick-up", "Delivery", "Warranty and returns"];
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
  "Up to 5 pages of your own, such as your opening hours, payment and pick-up, delivery, and warranty and returns",
  "A search box on your store, so buyers find what they're after among your listings",
  "Your motor dealer licence shown, once we've checked it on your state's register",
];
export const STORE_PAY_LINE = (price: number, setup = 0) =>
  `${aud(exGst(price))} + GST a month (${aud(price)})${setup > 0 ? `, and ${aud(exGst(setup))} + GST (${aud(setup)}) once to set it up` : ""}, by card. Cancel any time: your store stays up until the end of the month you've paid for. Each listing still pays its own listing fee.`;

/** Your store (/account/store), both websites' words. */
export const STORE_WORDS = {
  title: "Your store.",
  lede: "A branded page for your business on Tyrebiter, with every listing you have live in one place.",
  needsBusiness: "A store is for a business. Add your business name and ABN on your account page, then come back here.",
  businessLink: "Add your business details",
  suspended: (note: string | null | undefined) => `Your store is suspended${note && note.trim() ? `: ${note.trim().replace(/[.!?]+$/, "")}.` : "."} Call us to sort it out.`,
  live: "Live at",
  stopping: (until: string) => `You've stopped paying, so it comes down after ${until}.`,
  paidTo: (until: string) => `Paid to ${until}.`,
  forBusiness: (company: string, abn: string) => `For ${company}, ABN ${abn}.`,
  licenceShown: "Your dealer licence is checked and shown.",
  licenceChecking: "We'll check your dealer licence on the state's register, then show it.",
  preview: "Preview",
  previewName: "Your business",
  previewTagline: "A line about what you sell",
  name: "Store name",
  slug: "Web address",
  slugHint: (slug: string, fixed: boolean) => `tyrebiter.com.au/stores/${slug || "your-name"}${fixed ? " (fixed once it's live)" : ""}`,
  tagline: "Tagline",
  taglinePlaceholder: "Used cars and utes, serviced and ready to go",
  about: "About your business",
  pages: "Your store's pages",
  pagesHint: "Up to 5 short pages beside your contact details, in your own words: what buyers ask before they buy. Plain text, shown as you write it.",
  pageIdea: (title: string) => `+ ${title}`,
  pageOwn: "+ A page of your own",
  pageTitle: "Title",
  pageBody: "What it says",
  pageRemove: "Remove this page",
  pagesFull: "That's 5 pages, the most a store has.",
  colour: "Colour",
  logo: (has: boolean) => (has ? "Change the logo" : "Add your logo"),
  logoHint: "Square, at least 120 × 120, up to 1 MB.",
  banner: (has: boolean) => (has ? "Change the banner" : "Add a banner"),
  bannerHint: "Wide (at least 960 across, twice as wide as tall), up to 1 MB.",
  uploading: "Uploading…",
  phone: "Phone (shown on your store)",
  website: "Website",
  suburb: "Suburb",
  state: "State",
  choose: "Choose…",
  licence: "Motor dealer licence number (if you hold one)",
  licenceState: "Licensed in",
  licenceHint: "We show it once we've checked it on your state's register.",
  save: "Save my store",
  saving: "Saving…",
  saved: (live: boolean) => (live ? "Saved. Your store page shows the changes in a minute." : "Saved. Pay for your first month to put it live."),
  imageFailed: "That image didn't upload.",
  saveFailed: "That didn't save.",
  /** paying by the month: the first payment carries the setup */
  start: (price: number, setup: number) => (setup > 0 ? `Put my store live: ${aud(price + setup)} now, then ${aud(price)} a month` : `Put my store live: ${aud(price)} a month`),
  keep: (price: number) => `Keep my store: ${aud(price)} a month`,
  opening: "Opening the payment page…",
  stop: "Stop paying for my store",
  stopYes: "Yes, stop at the end of this month",
  stopNo: "Keep it",
  failed: "That didn't work. Try again.",
  payments: "Payments",
  paymentTo: (until: string) => ` · to ${until}`,
  invoice: "Tax invoice ›",
};

/** The check of a store owner's ID (Stripe Identity), both websites' words: a business's store needs a real person behind it. */
export const ID_CHECK = {
  title: "Check your ID.",
  sub: "A store is for a business, so we check the ID of the person who opens it, once. Your name and date of birth must match your document.",
  how: "You'll take a photo of your driver licence or passport. It takes about a minute.",
  checking: (name: string, dob: string | null | undefined) => `Checking ${name}${dob ? `, born ${dob}` : ""}.`,
  wrong: "Wrong? Change your details",
  pending: "We're still checking your ID. This usually takes a minute or two.",
  again: "Check again",
  failed: "We couldn't check your ID, or the name and date of birth didn't match your details. Check your details and try again.",
  start: (test: boolean) => (test ? "Check my ID (test mode)" : "Check my ID"),
  opening: "Opening…",
  done: "Your ID is checked.",
  hint: "ID checks are handled securely by Stripe Identity. Tyrebiter keeps the result, not a copy of your document.",
};

/** White or dark text on a brand colour (WCAG relative luminance). */
export function textOn(hex: string | null | undefined): "#FFFFFF" | "#1D1D1F" {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "#FFFFFF";
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (1.05) / (lum + 0.05) >= (lum + 0.05) / 0.05 ? "#FFFFFF" : "#1D1D1F";
}

/** A store's pages as given (nothing given leaves them as they are): store_pages_clean()'s rules, in its words. */
function pagesProblem(pages: unknown): string | null {
  if (!pages) return null;
  if (!Array.isArray(pages)) return "Your store's pages didn't come through, so try again.";
  if (pages.length > STORE_PAGES_MAX) return `A store has up to ${STORE_PAGES_MAX} pages.`;
  const seen = new Set<string>();
  for (const p of pages as { title?: unknown; body?: unknown }[]) {
    const title = typeof p?.title === "string" ? p.title.trim() : "";
    const body = typeof p?.body === "string" ? p.body.trim() : "";
    if (title.length < 2 || title.length > STORE_PAGE_TITLE_MAX) return "Each page's title is 2 to 40 characters.";
    if (!body.length || body.length > STORE_PAGE_BODY_MAX) return "Each page says something, in up to 3,000 characters.";
    if (seen.has(title.toLowerCase())) return "Two of your pages have the same title.";
    seen.add(title.toLowerCase());
  }
  return null;
}

/** A listing on a store's page, as much of it as searching the store reads. */
export interface StoreLot { title?: string | null; make?: string | null; model?: string | null; year?: number | string | null; subtitle?: string | null; category?: string | null }
/** The search box shows on a store with more than 6 listings live (Trade Me Stores' "search this store"). */
export const STORE_SEARCH_FROM = 7;
/** A store's own listings that match: every word typed is in the title, make, model, year or subtitle, in the category picked. */
export function storeSearch<T extends StoreLot>(lots: T[], text: string, category?: string | null): T[] {
  const words = String(text || "").toLowerCase().split(/\s+/).filter(Boolean);
  return lots.filter((l) => {
    if (category && l.category !== category) return false;
    const hay = [l.title, l.make, l.model, l.year, l.subtitle].filter((x) => x != null && x !== "").join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
/** The categories a store has live, with how many in each, most first (ties in the order they first appear). */
export function storeCategories(lots: StoreLot[]): [category: string, count: number][] {
  const n = new Map<string, number>();
  for (const l of lots) if (l.category) n.set(l.category, (n.get(l.category) || 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1]);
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
  const pages = pagesProblem(f.pages);
  if (pages) return pages;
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
