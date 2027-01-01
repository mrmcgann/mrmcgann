// Store pages for businesses (migration 49; register section 26): a branded page by the month, with every live
// listing of the business. Words and checks, pure: website, server and app.
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { LISTING_WORDS, STORE_WORDS_WHERE, excludesRights } from "./listingWords.ts";

export interface StoreForm {
  slug: string; name: string; tagline?: string | null; about?: string | null; colour?: string | null; phone?: string | null; website?: string | null;
  suburb?: string | null; state?: string | null; dealer_licence?: string | null; dealer_licence_state?: string | null; logo_path?: string | null; banner_path?: string | null;
  /** its street address and postcode (migration 110), both optional: on its page and in the dealer directory */
  street?: string | null; postcode?: string | null;
  /** its pin on the map (migration 166): where its owner put it, null to take it off, left out to keep it as it is */
  pin?: import("./storeMap").StorePin | null;
  pages?: StoreInfoPage[] | null; promos?: StorePromo[] | null;
  /** the monthly stats email (migration 67): on unless the store turns it off */
  stats_email?: boolean | null;
}
/** One of a store's own pages (migration 65; the reference site's help panel): a title and what it says, as plain text. */
export interface StoreInfoPage { title: string; body: string }
/** A store has up to 5 pages, each titled in 2 to 40 characters and saying up to 3,000 (store_pages_clean()). */
export const STORE_PAGES_MAX = 5;
export const STORE_PAGE_TITLE_MAX = 40;
export const STORE_PAGE_BODY_MAX = 3000;
/** The pages most stores have, offered by name in the editor (a store can title its own). */
export const STORE_PAGE_IDEAS = ["Opening hours", "Payment and pick-up", "Delivery", "Warranty and returns"];
/**
 * One of a store's promotional banners (migration 66; the reference site's carousel of up to five): a picture the business
 * uploaded, what it says (read out to anyone who can't see it, and shown if it doesn't load), and where it takes a buyer:
 * the store's own listings in a category, or a search of them; or nowhere. The API adds each picture's address (url).
 */
export interface StorePromo { path: string; alt: string; cat?: string | null; q?: string | null; url?: string | null }
/** A store has up to 5 banners, each saying what it says in 2 to 100 characters and searching for 2 to 40 (store_promos_clean()). */
export const STORE_PROMOS_MAX = 5;
export const STORE_PROMO_ALT_MAX = 100;
export const STORE_PROMO_Q_MAX = 40;
/** A banner's picture: at least 960 across and 3 to 5 times as wide as it is tall (1200 × 300 is ideal); shown 4 to 1. */
export const STORE_PROMO_SIZE = { minWidth: 960, minRatio: 3, maxRatio: 5 };
export const promoSizeOk = (width: number, height: number) =>
  width >= STORE_PROMO_SIZE.minWidth && width >= height * STORE_PROMO_SIZE.minRatio && width <= height * STORE_PROMO_SIZE.maxRatio;
/** Each banner shows this long before the next (none moves for anyone whose device asks for less motion). */
export const STORE_PROMO_SECONDS = 6;
/** Where a banner takes a buyer: the store's own listings in its category, or searched for its words; null for nowhere. */
export function storePromoHref(slug: string, p: { cat?: string | null; q?: string | null }): string | null {
  if (p.cat) return `/stores/${slug}?cat=${encodeURIComponent(p.cat)}#listings`;
  if (p.q) return `/stores/${slug}?q=${encodeURIComponent(p.q)}#listings`;
  return null;
}
/** The search a store's page starts with, from its address (?cat= and ?q=, as a banner links): a category the marketplace sells, and the words. */
export function storeStart(params: { get(name: string): string | null }): { cat: string | null; q: string } {
  const cat = params.get("cat") || "";
  return { cat: MARKET_CATEGORIES.includes(cat) ? cat : null, q: (params.get("q") || "").slice(0, STORE_PROMO_Q_MAX) };
}
/** What the servers say about a banner's picture, and about paying for a store we haven't approved (the API reads them from shared.json). */
export const STORE_SERVER_WORDS = {
  promoSize: "A banner needs to be at least 960 pixels across and 3 to 5 times as wide as it is tall (1200 × 300 is ideal).",
  notApproved: "Our team checks every store before it goes live, usually within two business days. You can pay for your store once it's approved.",
};

export interface StoreCard { slug: string; name: string; logo_path: string | null; colour: string; licence: string | null;
  /** its enquiry forms on an asking-price listing (migration 79) */
  forms?: import("./enquiries").EnquiryForms | null;
  /** its logo's address (the API adds it) */
  logo_url?: string | null;
  /** the reference site's branded listing page (migration 85): with an Enhanced, Premium or Ultimate dealer package its listings carry
   *  its branding, its store page's own: tagline, words (450 characters at most), banner, website, place, opening hours,
   *  its own banners in place of the site's ad spot, and how many listings it has live */
  branded?: boolean;
  tagline?: string | null; about?: string | null; banner_path?: string | null; banner_url?: string | null; website?: string | null;
  suburb?: string | null; state?: string | null; hours?: import("./enquiries").StoreHours; promos?: StorePromo[]; listings?: number;
  /** its standard text, at the end of every one of its listings' descriptions (migration 86) */
  standard_text?: string | null;
  /** the reference site's Dealer Services (migration 107): what else it offers, in About the dealer while it's branded */
  services?: import("./dealerServices").DealerService[];
  /** its pin on the map with the address it's for (migration 166), and the map's pictures (the API adds them); null without one */
  pin?: import("./storeMap").PinPlace | null; map?: import("./storeMap").StoreMap | null;
  /** live chat on a live listing while it's on (migration 137): its greeting, and whether anyone on its team is answering now */
  chat?: { greeting: string | null; online: boolean } | null }
/** A store on show, by name, with how many listings it has live (store_names(), migration 66: the search bar's suggestions). */
export interface StoreName { slug: string; name: string; n: number }
export interface StorePage {
  store: StoreForm & { id: number; abn: string | null; licence: string | null; colour: string;
    /** its opening hours and whether it takes trade-ins (migration 79) */
    hours?: import("./enquiries").StoreHours; trade_ins?: boolean;
    /** what else it offers (migration 107; the reference site's Dealer Services), while its package includes them: none otherwise */
    services?: import("./dealerServices").DealerService[];
    /** where its pin is (migration 166; null without one), and its map's pictures (the API adds them) */
    lat?: number | null; lng?: number | null; map?: import("./storeMap").StoreMap | null };
  member: string | null; id_verified: boolean; since: string; summary: import("./feedback").FeedbackSummary; listings: number[];
  /** its top picks (migration 108): the ones still live, in its own order (listings' numbers; the API adds them as cards) */
  top_picks?: number[];
  /** its other locations (migration 109): the stores on show in its group, by name (the API adds each logo's address) */
  locations?: StoreLocation[];
  /** the makes our team has checked it's an authorised dealer for, and what for (migration 111) */
  makes?: import("./dealerMakes").ShownMake[];
}
/** One of a store's other locations, as its page lists it (store_locations_shown()). */
export interface StoreLocation {
  slug: string; name: string; logo_path: string | null; logo_url?: string | null; colour: string; suburb: string | null; state: string | null;
  /** how many listings it has live */
  listings: number;
}

export const STORE_STATES = ["QLD", "NSW", "VIC", "WA", "SA", "TAS", "ACT", "NT"];
/** A state as a sentence says it, the way ship_place() does: "in Queensland", "in the Northern Territory". */
export const STATE_PLACES: Record<string, string> = { ACT: "the Australian Capital Territory", NSW: "New South Wales", NT: "the Northern Territory", QLD: "Queensland",
  SA: "South Australia", TAS: "Tasmania", VIC: "Victoria", WA: "Western Australia" };
/** Which postcodes are in which state (migration 110's postcode_state_ok(): Australia Post's prescribed ranges, post
 *  office boxes and large users included), and the border postcodes it shares across a state line (a locality sent
 *  through a post office over the border: Barooga NSW is 3644, Alpurrurulam NT 4825, Tharwa ACT 2620). */
export const POSTCODE_RANGES: Record<string, [number, number][]> = {
  NSW: [[1000, 2599], [2619, 2899], [2921, 2999]], ACT: [[200, 299], [2600, 2618], [2900, 2920]], VIC: [[3000, 3999], [8000, 8999]],
  QLD: [[4000, 4999], [9000, 9999]], SA: [[5000, 5999]], WA: [[6000, 6999]], TAS: [[7000, 7999]], NT: [[800, 999]],
};
export const POSTCODE_ALSO: Record<string, string[]> = {
  "0872": ["SA", "WA"], "2406": ["QLD"], "2611": ["NSW"], "2618": ["NSW"], "2620": ["ACT"], "3500": ["NSW"], "3585": ["NSW"], "3586": ["NSW"], "3644": ["NSW"],
  "3691": ["NSW"], "3707": ["NSW"], "4377": ["NSW"], "4380": ["NSW"], "4383": ["NSW"], "4385": ["NSW"], "4825": ["NT"], "6743": ["NT"],
};
/** postcode_state_ok(): four numbers, in the state's ranges or one of its border postcodes. */
export function postcodeFits(postcode: string | null | undefined, state: string | null | undefined): boolean {
  const p = String(postcode ?? ""), st = String(state ?? "").trim().toUpperCase();
  if (!/^[0-9]{4}$/.test(p)) return false;
  if (Object.hasOwn(POSTCODE_ALSO, p) && POSTCODE_ALSO[p].includes(st)) return true;
  const v = Number(p);
  return (POSTCODE_RANGES[st] || []).some(([a, b]) => v >= a && v <= b);
}
/** A suburb, a street address and a postcode as store_save() takes them: spaces made single, then trimmed. */
const spaced = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
/** The brand colours a store can pick (each readable with white or dark text). */
export const STORE_COLOURS: [string, string][] = [["#1D1D1F", "Charcoal"], ["#2F5BFF", "Blue"], ["#0B6E4F", "Green"], ["#B42318", "Red"], ["#C2410C", "Orange"],
  ["#7A42E0", "Purple"], ["#0E7490", "Teal"], ["#854D0E", "Brown"], ["#FFC93C", "Yellow"], ["#3DDC97", "Mint"]];

/** A store by the month and its one-off setup, GST included: the reference site's NZ$79 and NZ$399 (before GST) in Australian
 *  dollars, $65 and $327 before GST (migration 50). */
export const storePrice = (selling: { store_price?: unknown } | null | undefined) => (Number(selling?.store_price) > 0 ? Number(selling?.store_price) : 71.5);
export const storeSetup = (selling: { store_setup?: unknown } | null | undefined) => (Number(selling?.store_setup) >= 0 && selling?.store_setup != null && selling?.store_setup !== "" ? Number(selling?.store_setup) : 359.7);
const aud = (n: number) => `$${n.toLocaleString("en-AU", { minimumFractionDigits: Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const exGst = (n: number) => Math.round((n / 1.1) * 100) / 100;

/** What a store gives a business, as the store page sets it out. Never a number of views or sales. */
export const STORE_PERKS: string[] = [
  "Your own page at tyrebiter.com.au/stores/your-name, with your logo, banner and colour",
  "Every listing you have live, in one place, with your name and logo beside each one",
  "Your name and logo with each of your listings in search results, and wherever else they're listed",
  "Your phone number, website and where you are, for buyers who want to deal with a business",
  "Your business in our dealer directory, under your state and suburb, with your address and phone number",
  "Your pin on a map, with a button for directions, on your store's page and every one of your listings",
  "Up to 5 pages of your own, such as your opening hours, payment and pick-up, delivery, and warranty and returns",
  "A search box on your store, so buyers find what they're after among your listings",
  "Up to 5 banners of your own above your listings, each taking buyers to a category or a search of what you sell",
  "Your store's name among the search bar's suggestions, for buyers who type it",
  "Sale prices on your asking-price listings, shown beside the price they were",
  "An email each month with how your listings did: how often they were looked at, where from, watchers, questions and your most viewed",
  "Your motor dealer licence shown, once we've checked it on your state's register",
];
export const STORE_PAY_LINE = (price: number, setup = 0) =>
  `${aud(exGst(price))} + GST a month (${aud(price)})${setup > 0 ? `, and ${aud(exGst(setup))} + GST (${aud(setup)}) once to set it up` : ""}, by card. Cancel any time: your store stays up until the end of the month you've paid for. Each listing still pays its own listing fee.`;

/** Your store (/account/store), both websites' words. */
export const STORE_WORDS = {
  title: "Your store.",
  lede: "A branded page for your business on Tyrebiter, with every listing you have live in one place.",
  needsBusiness: "A store is for a business. Add your business's name and ABN under Membership on your account page, then come back here.",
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
  nameHint: "Our team looked at this name before your store went on show. To change it, write to us from Contact us.",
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
  // its street address and postcode (migration 110): on its page and in the dealer directory
  street: "Street address (optional)",
  postcode: "Postcode (optional)",
  addressHint: "Shown on your store and in our dealer directory, so buyers can find you. Leave the street address out if you work from home.",
  choose: "Choose…",
  licence: "Motor dealer licence number (if you hold one)",
  licenceState: "Licensed in",
  licenceHint: "We show it once we've checked it on your state's register.",
  save: "Save my store",
  saving: "Saving…",
  /** how saving went: live (the page shows it soon), asked (our team checks it first) or approved (pay to put it live) */
  saved: (state: "live" | "asked" | "approved") => (state === "live" ? "Saved. Your store page shows the changes in a minute."
    : state === "asked" ? "Saved. Our team checks every store before it goes live, usually within two business days." : "Saved. Pay for your first month to put it live."),
  // our team approves a store before it goes live (migration 66)
  approvalLine: "Our team checks every store before it goes live, usually within two business days. You pay nothing until it's approved.",
  asked: "Thanks. Our team is checking your store, usually within two business days. We'll let you know when it's approved, then you pay for your first month and it goes live straight away.",
  declined: (why: string | null | undefined) => `We can't approve your store yet${why && why.trim() ? `: ${why.trim().replace(/[.!?]+$/, "")}.` : "."} Change it here and save it, and we'll look again.`,
  approved: "Your store is approved. Pay for your first month and it goes live straight away.",
  // promotional banners (migration 66)
  promos: "Banners",
  promosHint: "Up to 5 wide pictures that take turns above your listings, each taking buyers to your listings in a category or to a search of them. At least 960 pixels across and 3 to 5 times as wide as it is tall (1200 × 300 is ideal), up to 1 MB. Keep the words in the middle.",
  promoAdd: (has: boolean) => (has ? "+ Add another banner" : "+ Add a banner"),
  promoAlt: "What it says",
  promoAltHint: "In words, for anyone who can't see it (2 to 100 characters).",
  promoTo: "Takes buyers to",
  promoNowhere: "Nowhere: it's just a banner",
  promoCategory: "Your listings in a category",
  promoSearch: "A search of your listings",
  promoSearchWords: "Search for",
  promoUp: "Move up",
  promoRemove: "Remove this banner",
  promosFull: "That's 5 banners, the most a store has.",
  // the monthly stats email (migration 67)
  statsEmail: "Email me my store's numbers each month",
  statsEmailHint: "How your listings did last month: how often they were looked at, where people looked from and on what, watchers, questions, what sold and your most viewed.",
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
  checking: (name: string) => `Checking ${name}, and the date of birth you gave us.`,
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
    if (excludesRights(title) || excludesRights(body)) return LISTING_WORDS.storeRights(STORE_WORDS_WHERE.page(title));
    if (seen.has(title.toLowerCase())) return "Two of your pages have the same title.";
    seen.add(title.toLowerCase());
  }
  return null;
}

/** Contact details in words (has_contact_details(): an email, a web address or a phone number): they go in their own boxes. */
const hasContact = (s: string) => /(@|https?:\/\/|www\.|\.com\b|\.au\b)/i.test(s) || /\d{8,}/.test(s.replace(/[\s().+-]/g, ""));

/** A store's banners as given (nothing given leaves them as they are): store_promos_clean()'s rules, in its words. */
function promosProblem(promos: unknown): string | null {
  if (!promos) return null;
  if (!Array.isArray(promos)) return "Your banners didn't come through, so try again.";
  if (promos.length > STORE_PROMOS_MAX) return `A store has up to ${STORE_PROMOS_MAX} banners.`;
  const seen = new Set<string>();
  for (const p of promos as unknown[]) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return "Your banners didn't come through, so try again.";
    const x = p as Record<string, unknown>;
    const path = typeof x.path === "string" ? x.path : "";
    if (!/^[^/]+\/promo-[0-9a-f-]{36}\.(jpg|png|webp)$/.test(path)) return "Add the banner's picture again.";
    const alt = typeof x.alt === "string" ? x.alt.trim() : "";
    if (alt.length < 2 || alt.length > STORE_PROMO_ALT_MAX) return "Say what each banner says, in 2 to 100 characters.";
    if (hasContact(alt)) return "Put your phone number and website in their own boxes, not a banner's words.";
    if (excludesRights(alt)) return LISTING_WORDS.storeRights(STORE_WORDS_WHERE.banner);
    const cat = typeof x.cat === "string" ? x.cat : "";
    const q = typeof x.q === "string" ? x.q.trim() : "";
    if (cat && q) return "A banner takes buyers to a category or a search, not both.";
    if (cat && !MARKET_CATEGORIES.includes(cat)) return "Choose one of the categories.";
    if (q && (q.length < 2 || q.length > STORE_PROMO_Q_MAX)) return "A banner's search is 2 to 40 characters.";
    if (q && hasContact(q)) return "Put your phone number and website in their own boxes, not a banner's words.";
    if (seen.has(path)) return "Each banner is a different picture.";
    seen.add(path);
  }
  return null;
}

/** A listing on a store's page, as much of it as searching the store reads. */
export interface StoreLot { title?: string | null; make?: string | null; model?: string | null; year?: number | string | null; subtitle?: string | null; category?: string | null }
/** The search box shows on a store with more than 6 listings live (the reference site's "search this store"). */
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
  if (hasContact(String(f.tagline || ""))) return "Put your phone number and website in their own boxes, not the tagline.";
  // a business's buyers' rights, whatever its store says (migration 114; store_rights_words())
  if (excludesRights(String(f.tagline || ""))) return LISTING_WORDS.storeRights(STORE_WORDS_WHERE.tagline);
  if (String(f.about || "").length > 2000) return "About your business is up to 2,000 characters.";
  if (excludesRights(String(f.about || ""))) return LISTING_WORDS.storeRights(STORE_WORDS_WHERE.about);
  const pages = pagesProblem(f.pages);
  if (pages) return pages;
  const promos = promosProblem(f.promos);
  if (promos) return promos;
  if (f.colour && !/^#[0-9A-Fa-f]{6}$/.test(f.colour)) return "Choose a colour.";
  if (f.phone && !/^[0-9 +()]{8,20}$/.test(f.phone)) return "Check the phone number.";
  if (f.website && !/^https:\/\/\S{4,200}$/.test(f.website)) return "The website starts with https://.";
  if (f.state && !STORE_STATES.includes(String(f.state).toUpperCase())) return "Choose the state.";
  // where it is (migration 110): the suburb in words, the street with its suburb and state, the postcode in its state
  const suburb = spaced(f.suburb), street = spaced(f.street), postcode = String(f.postcode ?? "").replace(/\s/g, "");
  if (suburb && !/^[A-Za-z][A-Za-z '’.-]{1,59}$/.test(suburb)) return "Check the suburb: letters, spaces, apostrophes and dashes only.";
  if (street) {
    if (street.length < 3 || street.length > 100) return "The street address is 3 to 100 characters.";
    if (hasContact(street)) return "Put your phone number and website in their own boxes, not the street address.";
    if (!/^[A-Za-z0-9][A-Za-z0-9 ,.'’/&#-]*$/.test(street)) return "Check the street address: letters, numbers, spaces and , . ' / & # - only.";
    if (!suburb || !f.state) return "Add the suburb and state with the street address.";
  }
  if (postcode) {
    if (!/^[0-9]{4}$/.test(postcode)) return "The postcode is 4 numbers.";
    if (!f.state) return "Choose the state with the postcode.";
    if (!postcodeFits(postcode, String(f.state))) return `That postcode isn't in ${STATE_PLACES[String(f.state).toUpperCase()]}.`;
  }
  if (!!String(f.dealer_licence || "").trim() !== !!String(f.dealer_licence_state || "").trim()) return "Give the licence number and the state that issued it, or neither.";
  return null;
}

export function storeError(message: string | null | undefined): string {
  const m = String(message || "");
  const code = m.split(":")[0].trim();
  const words: Record<string, string> = {
    not_signed_in: "Log in first.", account_suspended: "Your account is suspended. Call us.", slug_taken: "That web address is taken. Try another.",
    slug_fixed: "The web address can't change once the store has gone live.", store_suspended: "Your store is suspended. Call us to sort it out.",
  };
  if (words[code]) return words[code];
  const rest = m.split(":").slice(1).join(":").trim();
  return rest ? `${rest.charAt(0).toUpperCase()}${rest.slice(1)}.` : "That didn't work. Try again.";
}
