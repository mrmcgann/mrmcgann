// Advertising we place ourselves (migration 43; register section 24). Private placements only: an advertiser books a
// spot with us and sends a banner, or we promote something of our own. No ad network, no outside scripts, no cookies.
// The spots are where Trade Me puts its display ads: the home page under the search, between search results and beside
// them on wide screens, on the listing (here, under the questions, away from the bid box) and on the watchlist.
// Campaigns (migration 118; register section 66), the way Trade Me sells its display ads: a spot bought by the day or
// the week is the advertiser's alone; one bought by the thousand views is shared, spread evenly over its dates and, in
// search and on listings, aimed at the page it's on (never at the person looking). The staff side is adCampaigns.ts.
// Native ads (migration 120; register section 68), the way Trade Me's are: a sixth spot, among the listings in search
// results, laid out like a listing with its words built in (a headline, a line, a button and the advertiser's name, to
// Trade Me's limits) and marked "Advertisement"; bought by the thousand views, as Trade Me sells its own.
// Pure: the server, the browser and the tests share it, and the app can when it gets ads.

export type AdSpot = "home" | "search" | "rail" | "lot" | "watch" | "native";
export type AdSize = "970x250" | "728x90" | "300x250" | "300x600" | "702x367" | "200x200";

export const AD_SIZES: Record<AdSize, { w: number; h: number; name: string }> = {
  "970x250": { w: 970, h: 250, name: "Billboard" },
  "728x90": { w: 728, h: 90, name: "Leaderboard" },
  "300x250": { w: 300, h: 250, name: "Medium rectangle" },
  "300x600": { w: 300, h: 600, name: "Half page" },
  // a native ad's picture and its logo: Trade Me's own sizes for its native ads, so the pictures an advertiser made for
  // theirs fit ours (the picture shows cropped from the middle, as a listing's photo is: square on a phone)
  "702x367": { w: 702, h: 367, name: "Native ad" },
  "200x200": { w: 200, h: 200, name: "Native ad logo" },
};
const SIZE_ORDER = Object.keys(AD_SIZES) as AdSize[];

/** Each spot: its name, where it is, and the sizes it takes, each with the narrowest space it's used in. A spot shows
 *  the biggest size that fits the space it's in (container queries, `.ad-*` in globals.css), so a phone gets the
 *  300x250 and a wide screen the billboard. A native ad's logo goes with its picture (`also`). The database's
 *  ad_spot_sizes() lists the same sizes. */
export const AD_SPOTS: Record<AdSpot, { label: string; where: string; boxes: [AdSize, number][]; also?: AdSize[] }> = {
  home: { label: "Home page billboard", where: "On the home page, under the search and the categories: the first thing after the welcome. In our apps, under the categories on Discover.", boxes: [["300x250", 0], ["728x90", 728], ["970x250", 970]] },
  search: { label: "Between search results", where: "Between the listings in search results and on category pages: one after the first few listings, and another further down, as Trade Me places them. In our apps too.", boxes: [["300x250", 0], ["728x90", 728]] },
  rail: { label: "Beside search results", where: "Beside the search results on wide screens, kept in view while people scroll through and compare the listings.", boxes: [["300x600", 0]] },
  lot: { label: "Listing pages", where: "On a listing's page, under its questions and well away from the bid box (not on a dealer's branded listings, which show the dealer's own banners). In our apps too.", boxes: [["300x250", 0], ["728x90", 728]] },
  watch: { label: "Watchlist", where: "On members' watchlists, under the listings they're following. In our apps too.", boxes: [["300x250", 0], ["728x90", 728]] },
  native: { label: "Native ad in search results", where: "Among the listings in search results and on category pages, laid out like a listing: your picture, headline, words and button, with your name and logo, and marked \u201cAdvertisement\u201d. One a page, partway down the results. In our apps too.", boxes: [["702x367", 0]], also: ["200x200"] },
};
export const AD_SPOT_KEYS = Object.keys(AD_SPOTS) as AdSpot[];
export const isSpot = (x: unknown): x is AdSpot => typeof x === "string" && Object.hasOwn(AD_SPOTS, x);
export const isSize = (x: unknown): x is AdSize => typeof x === "string" && Object.hasOwn(AD_SIZES, x);

/** Every size the spots need (a banner needs an image for each), biggest first (a native ad's picture, then its logo). */
export function sizesFor(spots: readonly AdSpot[]): AdSize[] {
  const need = new Set(spots.filter(isSpot).flatMap((s) => [...AD_SPOTS[s].boxes.map(([size]) => size), ...(AD_SPOTS[s].also ?? [])]));
  return SIZE_ORDER.filter((s) => need.has(s));
}

/** The size a spot shows in a space this wide: the biggest that fits. */
export function boxFor(spot: AdSpot, width: number): AdSize {
  const boxes = AD_SPOTS[spot].boxes;
  let pick = boxes[0][0];
  for (const [size, from] of boxes) if (width >= from) pick = size;
  return pick;
}

/** An image fits a size exactly, or at twice the size (sharper on phones and high-resolution screens). */
export const fitsSize = (size: AdSize, w: number, h: number) => {
  const s = AD_SIZES[size];
  return (w === s.w && h === s.h) || (w === s.w * 2 && h === s.h * 2);
};
export const sizeText = (size: AdSize) => `${AD_SIZES[size].w} × ${AD_SIZES[size].h}`;
export const AD_IMAGE_MAX = 300 * 1024;

/** What staff confirm before a banner runs, paid or ours (the database's ad_check_keys(), in the same order). */
export const AD_CHECKS: [string, string][] = [
  ["plain", "It's plainly an ad for their business: nothing in it passes it off as one of our listings, our buttons or a recommendation from us."],
  ["true", "What it says is true and they can back it up: prices, \"best\" or \"cheapest\", savings and results. A credit rate has its comparison rate beside it."],
  ["allowed", "It isn't for anything we never run (the list below)."],
  ["rights", "Every logo, photo and word in it is theirs to use, or they have permission."],
  ["link", "The link works on a phone and goes to the advertiser's own page, which matches the ad."],
  ["licensed", "They hold any licence the law needs for what they're advertising (a credit licence, an AFSL, a dealer's licence), and show its number where the law requires."],
];
export const AD_CHECK_KEYS = AD_CHECKS.map(([k]) => k);
/** And for a native ad, Trade Me's rules for its own (the database's ad_native_check_keys()). */
export const AD_NATIVE_CHECKS: [string, string][] = [
  ["native", "Its picture has no words on it, and its own words are in sentence or title case, with no words in capitals but names (like NRMA or 4WD): Trade Me's rules for native ads."],
];
export const AD_NATIVE_CHECK_KEYS = AD_NATIVE_CHECKS.map(([k]) => k);
/** A native ad is in the native spot (on its own: ad_alone). */
export const isNative = (spots: readonly string[]) => spots.includes("native");
/** The checks a banner in these spots needs before it runs: every banner's, and a native ad's own. */
export const checksFor = (spots: readonly string[]) => (isNative(spots) ? [...AD_CHECK_KEYS, ...AD_NATIVE_CHECK_KEYS] : AD_CHECK_KEYS);

/** What we never run. Tobacco and e-cigarette ads are against the law to publish; the rest is our choice. */
export const NEVER_RUN: string[] = [
  "Tobacco, e-cigarettes and vapes",
  "Gambling and betting",
  "Other marketplaces, classifieds and auction sites",
  "Weapons",
  "Adult content and dating",
  "Get-rich-quick schemes, crypto and high-risk investments",
  "Political and issue ads",
  "Anything misleading, or passed off as one of our listings",
];

/** The small words above each banner. */
export const AD_LABEL = { paid: "Advertisement", ours: "From Tyrebiter", ask: "Ad space" } as const;

/** The card a spot shows while nothing's booked in it: plainly ours, and a way to book it (/advertise). */
export const AD_ASK = {
  heading: "Your brand,",
  headingSerif: "right here.",
  lede: "Reach the people who buy and sell cars, boats, caravans, trucks and more.",
  points: ["The home page, search and listing pages", "By the day, the week or the thousand views", "Booked direct with us"],
  go: "Advertise with us ›",
};

/** Each spot drawn on a little page on /advertise, so an advertiser sees where it sits: [left, top, width, height] in % of
 *  the page, "ad" for the spot itself and "bid" for the bid box it stays away from. */
export const AD_SPOT_MAPS: Record<AdSpot, [number, number, number, number, ("ad" | "bid")?][]> = {
  home: [[0, 0, 100, 7], [32, 13, 36, 4], [20, 19, 60, 6], [30, 28, 40, 5], [8, 37, 26, 15], [37, 37, 26, 15], [66, 37, 26, 15], [8, 57, 84, 17, "ad"], [8, 79, 19.5, 15], [29.5, 79, 19.5, 15], [51, 79, 19.5, 15], [72.5, 79, 19.5, 15]],
  search: [[0, 0, 100, 7], [4, 11, 60, 5], [4, 18, 60, 3], [4, 24, 58, 9], [4, 35, 58, 9], [4, 46, 58, 9], [4, 57, 58, 9], [4, 68, 58, 8, "ad"], [4, 78, 58, 9], [4, 89, 58, 9]],
  rail: [[0, 0, 100, 7], [4, 11, 60, 5], [4, 18, 60, 3], [4, 24, 58, 9], [4, 35, 58, 9], [4, 46, 58, 9], [4, 57, 58, 9], [4, 68, 58, 9], [4, 79, 58, 9], [4, 90, 58, 8], [66, 24, 30, 46, "ad"]],
  lot: [[0, 0, 100, 7], [4, 11, 92, 30], [4, 46, 56, 4], [4, 53, 48, 3], [4, 59, 52, 3], [4, 65, 27, 8], [33, 65, 27, 8], [4, 78, 56, 12, "ad"], [65, 46, 31, 36, "bid"]],
  watch: [[0, 0, 100, 7], [4, 12, 17, 40], [25, 12, 71, 12], [25, 27, 71, 12], [25, 42, 71, 12], [25, 58, 71, 10, "ad"], [25, 74, 34, 17], [62, 74, 34, 17]],
  native: [[0, 0, 100, 7], [4, 11, 60, 5], [4, 18, 60, 3], [4, 24, 58, 9], [4, 35, 58, 9], [4, 46, 58, 9], [4, 57, 58, 9, "ad"], [4, 68, 58, 9], [4, 79, 58, 9], [4, 90, 58, 8]],
};

/** Advertise with us (/advertise): the spots, what we need, what we don't run, how a booking works, and who to ask.
 *  Private placements only: booked direct with us, no ad networks and no cookies (register section 24). */
export const ADVERTISE_PAGE = {
  title: "Advertise with us",
  description: "Ad spots on Tyrebiter, booked direct with us: the home page, between and beside search results, native ads among the listings, listing pages and watchlists.",
  eyebrow: "Advertise with Tyrebiter",
  heading: "Your brand,",
  headingSerif: "where people buy and sell.",
  lede: "Banner spots, and native ads among the listings, booked direct with us, on the website and in our iPhone and Android apps. No agencies, no ad networks and nothing that follows people around the web: your ad, on the pages people use to find, compare and bid on cars, boats, caravans, trucks and more.",
  spots: "Six spots.",
  buysTitle: "How it’s bought.",
  buys: [
    ["By the day.", "The spot to yourself: every time it’s shown that day, it’s your banner."],
    ["By the week.", "The same, a whole week at a time."],
    ["By the thousand views.", "The number of views you book, spread evenly over your dates. In, between and beside search results, and on listing pages, it can be aimed at the kind of listing people are looking at: its category, its state and its price range. Never at the person: nothing about who’s looking chooses an ad. A native ad among the listings is always bought this way, as Trade Me sells its own."],
  ] as [string, string][],
  buysNote: "Up to three banners (or native ads) in each booking, taking turns, on the website and in our apps alike (your totals count both). We tell you what’s free on your dates when you ask, and if a booking by the thousand views falls behind, we talk to you before it ends.",
  needTitle: "What we need.",
  need: [
    ["A banner for each size", "your spots use: exactly that size, or twice it for sharper screens."],
    ["For a native ad:", "a picture 702 × 367 with no words on it (phones show a square from its middle, so keep what matters there), a square logo 200 × 200, a headline of up to 30 characters, a line of up to 90, your button’s words (up to 25) and your name as it should show (up to 25). Its words are built in, as Trade Me’s are."],
    ["JPEG, PNG, WebP or GIF,", "up to 300 KB each. Keep words and logos clear of a banner’s rounded corners."],
    ["Your link:", "a secure page (https) that matches the ad and works on a phone."],
    ["A line saying what it says,", "for people who use screen readers."],
    ["Your dates,", "and how you’d like to buy: by the day, the week or the thousand views."],
  ] as [string, string][],
  neverTitle: "What we don’t run.",
  neverNote: "Every ad is marked “Advertisement” and checked by us before it runs. An advertiser of credit, insurance or anything else that needs a licence shows it as the law requires.",
  stepsTitle: "How booking works.",
  steps: [
    ["Tell us the spots and dates you want, and how you’d like to buy.", "We check what’s free and send you the price."],
    ["Confirm the booking.", "A one-page booking: spots, dates, price and the ad rules."],
    ["Send your banners and link.", "We check them against the rules and set them to start on your date."],
    ["See how it’s going, any time.", "Log in to Tyrebiter with the email address you gave us: your views, clicks and click-through rate by day, banner, size and page. Your report comes the morning after it ends. Totals only, never who saw it."],
  ] as [string, string][],
  book: "Book a",
  bookSerif: "spot.",
  bookLede: "Email us the spots and dates you’d like, how you’d like to buy, and your website. We’ll come back with the price and a booking.",
  emailSubject: "Advertising on Tyrebiter",
  email: (to: string) => `Email ${to}`,
  call: (phone: string) => `or call ${phone}`,
};

// ---------------------------------------------------------------------------------------------------------------------
// Settings (settings key 'ads', public): which spots are on, and which show the "Ad space" card when nothing's booked.
// ---------------------------------------------------------------------------------------------------------------------
export type AdSettings = { spots: Record<AdSpot, boolean>; placeholder: Record<AdSpot, boolean>; contact: string };
export const AD_DEFAULTS: AdSettings = {
  spots: { home: true, search: true, rail: true, lot: true, watch: true, native: true },
  // never the "Ad space" card among the listings: a native ad's spot shows an ad or nothing
  placeholder: { home: true, search: false, rail: true, lot: true, watch: false, native: false },
  contact: "",
};
export const AD_EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;

/** The settings as stored, with the defaults filling any gap. */
export function adSettings(raw: unknown): AdSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flags = (x: unknown, d: Record<AdSpot, boolean>) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    return Object.fromEntries(AD_SPOT_KEYS.map((k) => [k, typeof o[k] === "boolean" ? o[k] : d[k]])) as Record<AdSpot, boolean>;
  };
  const contact = typeof v.contact === "string" && AD_EMAIL.test(v.contact.trim()) ? v.contact.trim() : "";
  return { spots: flags(v.spots, AD_DEFAULTS.spots), placeholder: flags(v.placeholder, AD_DEFAULTS.placeholder), contact };
}

/** The settings from Admin → Ads, checked before they're saved. */
export function cleanAdSettings(raw: unknown): { value: AdSettings } | { error: string } {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const key of ["spots", "placeholder"]) {
    const o = v[key];
    if (!o || typeof o !== "object" || Array.isArray(o)) return { error: "Choose which spots are on." };
    for (const [k, x] of Object.entries(o)) if (!isSpot(k) || typeof x !== "boolean") return { error: "Choose which spots are on." };
  }
  const contact = String(v.contact ?? "").trim();
  if (contact && (!AD_EMAIL.test(contact) || contact.length > 120)) return { error: "Check the email address for advertising enquiries." };
  return { value: adSettings({ ...v, contact }) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Banners: what the site gets (the public part of ad_banners), and which one a spot shows.
// ---------------------------------------------------------------------------------------------------------------------
/** How a paid banner's campaign was bought (ad_served(), migration 118): by the day or the week (the spot to itself), or
 *  by the thousand views (shared, with a weight and an aim). None for ours, or a paid banner booked before campaigns
 *  (which has its spots to itself, as it always did). */
export type AdBuy = "day" | "week" | "views";
/** What a campaign bought by the thousand views is aimed at: categories, states and a price range in whole dollars (each
 *  empty or null for any). */
export type AdAim = { cats: string[]; states: string[]; min: number | null; max: number | null };
export type Banner = {
  id: number; kind: "paid" | "ours"; alt: string; spots: AdSpot[]; images: Partial<Record<AdSize, string>>;
  external: boolean; starts_at: string; ends_at: string | null;
  buy?: AdBuy; weight?: number; aim?: AdAim;
  /** a native ad's words (migration 120) */
  native?: NativeCopy | null;
};

// ---------------------------------------------------------------------------------------------------------------------
// Native ads (migration 120; register section 68): Trade Me's "Native ad specs": no words on the picture, which goes
// with a square logo; a headline of 30 characters at most, a line of 90, a button of 25 and the advertiser's name of 25,
// built into the ad, so it sits among the listings in the site's own type and layout (and is marked "Advertisement").
// ---------------------------------------------------------------------------------------------------------------------
export type NativeCopy = { headline: string; body: string; cta: string; name: string };
export const NATIVE_FIELDS = ["headline", "body", "cta", "name"] as const;
export const NATIVE_MAX: Record<keyof NativeCopy, number> = { headline: 30, body: 90, cta: 25, name: 25 };
export const NATIVE_MIN: Record<keyof NativeCopy, number> = { headline: 3, body: 3, cta: 2, name: 2 };
/** The size a native ad's views and clicks are counted at (its picture), and its logo's. */
export const NATIVE_SIZE: AdSize = "702x367";
export const NATIVE_LOGO: AdSize = "200x200";
/** Words for its button that staff can pick (any of up to 25 characters will do). */
export const NATIVE_CTAS = ["Learn more", "Find out more", "Get a quote", "Shop now", "Book now", "See the range"];
/** How long a native ad's words are: in characters as people count them (the database's char_length). */
export const nativeLength = (s: string) => [...s].length;
const tidyLine = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** A native ad's words as staff sent them, each on one line with its spaces tidied (null: none sent). */
export function nativeCopy(raw: unknown): NativeCopy | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return { headline: tidyLine(o.headline), body: tidyLine(o.body), cta: tidyLine(o.cta), name: tidyLine(o.name) };
}
/** What's wrong with a native ad's words (the database's ad_native_clean()), in its words. */
export function nativeProblem(n: NativeCopy | null): string | null {
  for (const k of NATIVE_FIELDS) {
    const len = nativeLength(n?.[k] ?? "");
    if (len < NATIVE_MIN[k] || len > NATIVE_MAX[k]) return adError(`ad_${k === "name" ? "sponsor" : k}`);
  }
  return null;
}
/** What a native ad says, for its reports and screen readers: "Its headline: its line" (the database's alt for it). */
export const nativeAlt = (n: NativeCopy) => `${n.headline}: ${n.body}`;

/** The page a spot is on, as an ad can be aimed at it: the category and state being searched or listed, and the price
 *  range (a search's, or a listing's own price as both ends). Nothing about the person looking. */
export type AdContext = { cat?: string | null; state?: string | null; min?: number | null; max?: number | null };

/** A search's page (its filters), as an ad can be aimed at it: the category, the state and the price range searched. */
export function searchContext(f: { cat?: string; state?: string; min?: string; max?: string }): AdContext {
  const n = (v?: string) => { const x = v ? Number(v) : NaN; return Number.isFinite(x) && x >= 0 ? x : null; };
  return { cat: f.cat || null, state: f.state || null, min: n(f.min), max: n(f.max) };
}
/** A listing's page, as an ad can be aimed at it: its category and state, and its price now (the bid, else the price
 *  it starts at: an asking price, or a Buy Now only price) as both ends of the range. */
export function listingContext(l: { category?: string | null; state?: string | null; current_bid?: number | null; start_price?: number | null }): AdContext {
  const bid = Number(l.current_bid), start = Number(l.start_price);
  const price = bid > 0 ? bid : start > 0 ? start : null;
  return { cat: l.category || null, state: l.state || null, min: price, max: price };
}

/** A banner's link: /go/ad/<id>?s=<spot>, with the size it's shown at and the page's category and state when they're
 *  known, so its click is counted by them as its views are (ad_count(), migration 119: an advertiser's report gives both
 *  by size and page, as Trade Me's does). */
export function adHref(id: number, spot: AdSpot, size: AdSize | null, ctx: AdContext | null = null): string {
  const q = new URLSearchParams({ s: spot });
  if (size) q.set("z", size);
  if (ctx?.cat) q.set("c", ctx.cat);
  if (ctx?.state) q.set("st", ctx.state.toUpperCase());
  return `/go/ad/${id}?${q}`;
}
/** A view to count (POST /api/ads/seen): the banner and its spot, with the size it was shown at and the page's category
 *  and state when they're known. What the page is about, never who's looking. */
export function adSeenBody(id: number, spot: AdSpot, size: AdSize | null, ctx: AdContext | null = null): string {
  return JSON.stringify({ id, s: spot, ...(size ? { z: size } : {}), ...(ctx?.cat ? { c: ctx.cat } : {}), ...(ctx?.state ? { st: ctx.state.toUpperCase() } : {}) });
}

/** Running at this moment (the database only hands out banners that are, but a cached page can outlive one). */
export const running = (b: Banner, now: number) => new Date(b.starts_at).getTime() <= now && (!b.ends_at || new Date(b.ends_at).getTime() > now);

/** Whether a campaign's aim fits the page: every part it's aimed by must be on the page (a page with no category never
 *  shows one aimed at categories), and a price range must overlap the page's. */
export function aimedAt(aim: AdAim | null | undefined, ctx: AdContext = {}): boolean {
  if (!aim) return true;
  const cats = Array.isArray(aim.cats) ? aim.cats : [];
  const states = Array.isArray(aim.states) ? aim.states : [];
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const [min, max, lo, hi] = [num(aim.min), num(aim.max), num(ctx.min), num(ctx.max)];
  if (cats.length && !(ctx.cat && cats.includes(ctx.cat))) return false;
  if (states.length && !(ctx.state && states.includes(ctx.state.toUpperCase()))) return false;
  if (min !== null || max !== null) {
    if (lo === null && hi === null) return false;
    if (max !== null && lo !== null && lo > max) return false;
    if (min !== null && hi !== null && hi < min) return false;
  }
  return true;
}

/** The banners a spot can show: those bought by the day or week (the spot is theirs alone), else those bought by the
 *  thousand views that are aimed at this page and still have views to show, else ours. */
export function candidates(spot: AdSpot, s: AdSettings, banners: readonly Banner[], now: number | null, ctx: AdContext = {}): Banner[] {
  if (!s.spots[spot]) return [];
  const here = banners.filter((b) => b.spots.includes(spot) && sizesFor([spot]).every((size) => !!b.images[size]) && (spot !== "native" || !!b.native)
    && (now === null || running(b, now)));
  const owned = here.filter((b) => b.kind === "paid" && b.buy !== "views");
  if (owned.length) return owned;
  const shared = here.filter((b) => b.kind === "paid" && b.buy === "views" && (b.weight ?? 0) > 0 && aimedAt(b.aim, ctx));
  return shared.length ? shared : here.filter((b) => b.kind === "ours");
}

/** One of the banners shared by views, picked by weight: n (a different number for each spot and page) chooses where
 *  along the weights it falls, so the campaign furthest behind shows most. */
export function weighted(c: readonly Banner[], n: number): Banner {
  const total = c.reduce((t, b) => t + (b.weight ?? 0), 0);
  let at = ((((n * 0.6180339887498949) % 1) + 1) % 1) * total;
  for (const b of c) {
    at -= b.weight ?? 0;
    if (at < 0) return b;
  }
  return c[c.length - 1];
}

export type AdPick = { show: "banner"; banner: Banner } | { show: "ask" } | null;

/** What a spot shows: a banner (the n-th of those it can show, so two spots on a page can differ; by weight when they're
 *  shared by views), else the "Ad space" card where staff have chosen it (never among the listings), else nothing. */
export function adFor(spot: AdSpot, s: AdSettings, banners: readonly Banner[], now: number | null, n = 0, ctx: AdContext = {}): AdPick {
  if (!s.spots[spot]) return null;
  const c = candidates(spot, s, banners, now, ctx);
  if (c.length) return { show: "banner", banner: c[0].buy === "views" ? weighted(c, n) : c[((n % c.length) + c.length) % c.length] };
  return s.placeholder[spot] && spot !== "native" ? { show: "ask" } : null;
}

/** A link is one of our pages ("/sell") or a secure page elsewhere ("https://..."): the database's ad_link_ok(). */
/** A banner's link: one of our own pages ("/…") or another site over https, with nothing that could break out of the address. */
export const AD_LINK = /^(https:\/\/[^\s<>"\\]+|\/([^/\\\s<>"][^\s<>"\\]*)?)$/;

export function adLinkOk(link: string): boolean {
  return link.length <= 500 && AD_LINK.test(link);
}

/** Tags a link to another site so the advertiser sees where the visit came from (unless it's tagged already): a banner's
 *  as display, a native ad's as native. */
export function withUtm(link: string, spot: AdSpot): string {
  if (!link.startsWith("https://")) return link;
  try {
    const u = new URL(link);
    if (u.searchParams.has("utm_source")) return link;
    u.searchParams.set("utm_source", "tyrebiter");
    u.searchParams.set("utm_medium", spot === "native" ? "native" : "display");
    u.searchParams.set("utm_campaign", spot);
    return u.toString();
  } catch { return link; }
}

/** Where a click on a banner goes (/go/ad/[id]): our own page on the site's address, or the advertiser's page tagged with
 *  the spot it was in; null when the link can't be read as an address. */
export function adTarget(link: string, spot: unknown, siteUrl: string): string | null {
  try { return (link.startsWith("/") ? new URL(link, siteUrl) : new URL(isSpot(spot) ? withUtm(link, spot) : link)).href; } catch { return null; }
}

export type BannerInput = {
  kind: string; name: string; advertiser: string; link: string; alt: string; spots: string[];
  images: Record<string, string>; starts: string; ends: string; active: boolean; checks: string[];
  /** a native ad's words (migration 120) */
  native: NativeCopy | null;
};
/** Where a banner's uploaded image is kept (/api/admin/ad-image names it). */
export const AD_IMAGE_PATH = /^banners\/[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;

/** What's wrong with a banner before it's saved (the database checks the same in admin_ad_save). */
export function bannerProblem(b: BannerInput): string | null {
  const w = (code: string) => AD_ERRORS.find(([k]) => k === code)?.[1] || code;
  if (b.kind !== "paid" && b.kind !== "ours") return w("ad_kind");
  if (b.name.trim().length < 2) return w("ad_name");
  if (b.kind === "paid" && b.advertiser.trim().length < 2) return w("ad_advertiser");
  if (!adLinkOk(b.link.trim())) return w("ad_link");
  // a native ad's words are its own (its headline and line say what it says); a banner says it for screen readers
  const native = isNative(b.spots);
  if (!native && (b.alt.trim().length < 3 || b.alt.trim().length > 140)) return w("ad_alt");
  const spots = b.spots.filter(isSpot);
  if (!spots.length || spots.length !== b.spots.length) return w("ad_spots");
  if (native && new Set(spots).size > 1) return w("ad_alone");
  if (native) { const p = nativeProblem(b.native); if (p) return p; }
  for (const size of sizesFor(spots)) if (!AD_IMAGE_PATH.test(b.images[size] || "")) return AD_IMAGE_NEEDED.replace("{size}", sizeText(size));
  if (b.ends && b.starts && b.ends < b.starts) return w("ad_dates");
  if (b.active && !checksFor(spots).every((k) => b.checks.includes(k))) return w("ad_checks");
  return null;
}

/** A spot's size without its image yet. */
export const AD_IMAGE_NEEDED = "Add the {size} image.";

/** The database's refusals (admin_ad_save) in words; bannerProblem() says the same before it's sent. */
export const AD_ERRORS: [string, string][] = [
  ["ad_kind", "Choose whether it's a paid ad or one of ours."],
  ["ad_name", "Give the banner a name (only staff see it)."],
  ["ad_advertiser", "Enter the advertiser's name."],
  ["ad_link", "The link must be one of our pages (starting with /) or a secure page starting with https://"],
  ["ad_alt", "Write what the banner says, in up to 140 characters, for people using screen readers."],
  ["ad_spots", "Choose at least one spot."],
  ["ad_image", "Add an image for every size its spots need."],
  ["ad_dates", "The end date is before the start date."],
  ["ad_checks", "Make every check before it runs (or save it switched off)."],
  ["ad_not_found", "We couldn't find that banner."],
  // a native ad (migration 120)
  ["ad_alone", "A native ad goes among the listings on its own: make a banner of its own for the other spots."],
  ["ad_headline", "Write the native ad's headline, up to 30 characters."],
  ["ad_body", "Write the native ad's line of words, up to 90 characters."],
  ["ad_cta", "Write the words on the native ad's button, up to 25 characters (like \"Get a quote\")."],
  ["ad_sponsor", "Write the name the native ad shows, up to 25 characters: the advertiser's name as people know it."],
];
export function adError(m: string): string | null {
  for (const [code, words] of AD_ERRORS) if (m.includes(code)) return words;
  return null;
}

/** A date entered in Brisbane (no daylight saving) as the moment it starts, or the moment it ends. */
export const brisbaneStart = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00+10:00` : null);
export const brisbaneEnd = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T23:59:59+10:00` : null);
export const brisbaneDate = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() + 10 * 3600e3).toISOString().slice(0, 10) : "");

/** Where a banner stands, in words for staff. */
export function bannerStatus(b: { active: boolean; starts_at: string; ends_at: string | null; checked: boolean }, now: number): string {
  if (!b.active) return b.checked ? "Stopped" : "Off (checks not made)";
  if (new Date(b.starts_at).getTime() > now) return "Booked";
  if (b.ends_at && new Date(b.ends_at).getTime() <= now) return "Finished";
  return "Running";
}

// ---------------------------------------------------------------------------------------------------------------------
// Pages that never carry an ad: bidding in the room, joining and signing in, accounts and payments, selling and
// signing, offers, help with money, and staff pages. No spot is placed on them; AdSlot also checks, belt and braces.
// ---------------------------------------------------------------------------------------------------------------------
export const AD_FREE = ["/live", "/join", "/signin", "/forgot", "/reset", "/auth", "/account", "/admin", "/security", "/sell",
  "/seller-agreement", "/offers", "/handover", "/u", "/c", "/go", "/terms", "/privacy", "/website-terms", "/api-terms", "/delete-account", "/finance", "/insurance", "/warranty", "/advertise"];
export const adFreePath = (path: string) => AD_FREE.some((p) => path === p || path.startsWith(`${p}/`));

// ---------------------------------------------------------------------------------------------------------------------
// Banner images: which kind and how big (read from the first bytes, never the file name), and a GIF with its comments
// and extra data removed (JPEG, PNG and WebP go through stripImageMetadata in mediaPrivacy.ts).
// ---------------------------------------------------------------------------------------------------------------------
export type ImageInfo = { kind: "png" | "jpeg" | "gif" | "webp"; width: number; height: number };
export const IMAGE_EXT: Record<ImageInfo["kind"], string> = { png: "png", jpeg: "jpg", webp: "webp", gif: "gif" };
export const IMAGE_MIME: Record<ImageInfo["kind"], string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

const ascii = (b: Uint8Array, at: number, s: string) => at + s.length <= b.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);

export function imageInfo(b: Uint8Array): ImageInfo | null {
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, "PNG") && ascii(b, 12, "IHDR")) return { kind: "png", width: be32(b, 16), height: be32(b, 20) };
  if (b.length >= 10 && (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"))) return { kind: "gif", width: le16(b, 6), height: le16(b, 8) };
  if (b.length >= 16 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) {
    if (b.length >= 30 && ascii(b, 12, "VP8X")) return { kind: "webp", width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
    if (b.length >= 30 && ascii(b, 12, "VP8 ") && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { kind: "webp", width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    if (b.length >= 25 && ascii(b, 12, "VP8L") && b[20] === 0x2f) {
      return { kind: "webp", width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= b.length) {
      if (b[at] !== 0xff) return null;
      const m = b[at + 1];
      if (m === 0xff) { at++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { at += 2; continue; }
      if (m === 0xd9 || m === 0xda) return null; // the picture starts (or ends) before its size was given
      const len = be16(b, at + 2);
      if (len < 2 || at + 2 + len > b.length) return null;
      // start of frame: every SOF except the colour-table (C4), arithmetic (CC) and JPEG extension (C8) markers
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return at + 9 <= b.length ? { kind: "jpeg", width: be16(b, at + 7), height: be16(b, at + 5) } : null;
      }
      at += 2 + len;
    }
  }
  return null;
}

/** A GIF with only what draws it: its colours, frames, frame timings and looping. Comments and other applications'
 *  data (XMP and the like) go. Null when it isn't a GIF we can read. */
export function stripGif(b: Uint8Array): Uint8Array | null {
  if (!(ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) || b.length < 13) return null;
  const parts: Uint8Array[] = [];
  const packed = b[10];
  let at = 13 + (packed & 0x80 ? 3 * (1 << ((packed & 7) + 1)) : 0);
  if (at > b.length) return null;
  parts.push(b.subarray(0, at));
  // the data sub-blocks that follow a block header: each a length byte then that many bytes, ending with a 0
  const blocksEnd = (from: number) => {
    let p = from;
    while (p < b.length) { const n = b[p]; p += 1 + n; if (n === 0) return p; }
    return -1;
  };
  while (at < b.length) {
    const t = b[at];
    if (t === 0x3b) { parts.push(b.subarray(at, at + 1)); return concat(parts); }
    if (t === 0x21) {
      if (at + 2 > b.length) return null;
      const label = b[at + 1];
      const end = blocksEnd(at + 2);
      if (end < 0) return null;
      const loop = label === 0xff && b[at + 2] === 11 && (ascii(b, at + 3, "NETSCAPE2.0") || ascii(b, at + 3, "ANIMEXTS1.0"));
      if (label === 0xf9 || label === 0x01 || loop) parts.push(b.subarray(at, end));
      at = end;
      continue;
    }
    if (t === 0x2c) {
      if (at + 10 > b.length) return null;
      const p = b[at + 9];
      const head = at + 10 + (p & 0x80 ? 3 * (1 << ((p & 7) + 1)) : 0) + 1; // the descriptor, any local colours, the LZW code size
      if (head > b.length) return null;
      const end = blocksEnd(head);
      if (end < 0) return null;
      parts.push(b.subarray(at, end));
      at = end;
      continue;
    }
    return null;
  }
  return null; // no trailer: refuse rather than publish a cut-off file
}

function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
