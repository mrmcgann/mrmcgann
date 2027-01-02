// The public pages' own words, both websites': the legal documents' pages (the documents themselves are in
// src/content/marketplace.ts, served by the API), the help centre and the stores. The marketplace's: anything with tyres
// (never "vehicle" where it can be anything), owners selling, buyers paying the seller. Pure: no Next or Node imports.
import type { LegalDocName } from "../content/marketplace.ts";
import type { Partner } from "./types.ts";
import { formatAbn } from "./abn.ts";
import { sinceLine } from "./feedback.ts";
import { money } from "./format.ts";

type LegalPageName = Exclude<LegalDocName, "help">;

/** A legal document's page: what search engines and the tab show, its heading, and where it sends people next. */
export interface LegalPage {
  path: string;
  title: string;
  description: string;
  eyebrow: string | null;
  heading: string;
  lede: (version: string | null) => string;
  notice: ((version: string | null) => string) | null;
  links: [label: string, href: string][];
}

const DRAFT = "Draft for review. Items in [brackets] need Tyrebiter’s details, and the whole document should be checked by an Australian lawyer before launch.";

export const LEGAL_PAGES: Record<LegalPageName, LegalPage> = {
  terms: {
    path: "/terms",
    title: "Marketplace terms",
    description: "Tyrebiter’s marketplace terms in plain English: your account and balance, listings, how an item sells, fees, paying the seller and your consumer rights.",
    eyebrow: "Buying and selling on Tyrebiter",
    heading: "Marketplace terms.",
    lede: () => "Plain English, because you should know exactly what you’re agreeing to before you bid or list.",
    notice: (version) => `${version ? `${version}. ` : ""}${DRAFT}`,
    links: [["Search everything", "/auctions"], ["Selling? See how it works", "/sell"]],
  },
  "seller-terms": {
    path: "/seller-agreement",
    title: "Seller terms",
    description: "What you agree to when you list on Tyrebiter: what you’re selling, your listing, the fees, selling it, getting paid and handing it over.",
    eyebrow: "Selling on Tyrebiter",
    heading: "Seller terms.",
    lede: (version) => `What you agree to when you list: you sell it yourself, your buyer pays you directly, and you pay us to list it (or, for parts and gear, a success fee when one sells).${version ? ` ${version}.` : ""}`,
    notice: null,
    links: [["Start a listing", "/sell/new"], ["Marketplace terms", "/terms"]],
  },
  "website-terms": {
    path: "/website-terms",
    title: "Website terms",
    description: "The rules for using the Tyrebiter website and app: your account, fair use, our content, and when an account can be suspended.",
    eyebrow: "Using Tyrebiter",
    heading: "Website terms.",
    lede: () => "The rules for using the website and app: your account, fair use, our content, and when an account can be suspended.",
    notice: (version) => `${version ? `${version}. ` : ""}${DRAFT}`,
    links: [["Marketplace terms", "/terms"], ["Privacy policy", "/privacy"]],
  },
  "api-terms": {
    path: "/api-terms",
    title: "API terms",
    description: "What a business agrees to when it registers an application to use the Tyrebiter API: what it's for, members' accounts and details, and fair use.",
    eyebrow: "For developers",
    heading: "API terms.",
    lede: () => "What your business agrees to for each application it registers to use our API: what it's for, members' accounts and details, fair use, and when we can suspend one.",
    notice: (version) => `${version ? `${version}. ` : ""}${DRAFT}`,
    links: [["The Tyrebiter API", "/developers/api"], ["Website terms", "/website-terms"]],
  },
  privacy: {
    path: "/privacy",
    title: "Privacy policy",
    description: "What personal information Tyrebiter collects, why, who we share it with, how long we keep it, and how to see, correct or delete it.",
    eyebrow: null,
    heading: "Privacy policy.",
    lede: () => "How Tyrebiter collects, uses and protects your information under the Privacy Act 1988.",
    notice: () => "Draft for review by an Australian lawyer before launch.",
    links: [["Website terms", "/website-terms"], ["Marketplace terms", "/terms"]],
  },
};

/** The help centre (/help). */
export const HELP_PAGE = {
  title: "Help centre",
  description: "How buying, selling, your balance, alerts, feedback and stores work on Tyrebiter, with answers to common questions.",
  eyebrow: "Help centre",
  heading: "How can we help?",
  lede: "Everything about buying and selling on Tyrebiter, in plain English.",
  search: "Search help, e.g. balance, reserve, pick-up",
  searchLabel: "Search the help centre",
  answers: (n: number) => `${n} ${n === 1 ? "answer" : "answers"} ›`,
  none: "No answers match. Try other words, or contact us.",
  stillTitle: "Still need help?",
  still: (phone: string | null | undefined, email: string) =>
    phone ? `Call ${phone}, Monday to Friday, 8:30 am to 5 pm AEST, or email ${email}.` : `Email ${email}, and we’ll get back to you within a business day.`,
  terms: "Read the marketplace terms",
};
/** The help centre's tiles, in turn. */
export const HELP_TILES = ["sun", "sky", "lime", "berry", "mint", "lilac", "coral"];

/** Every word must be in the question or its answer: the help centre's search, as you type. The 12 best, in order. */
export function helpSearch<T extends { q: string; a: string }>(items: T[], query: string): { words: string[]; hits: T[] } {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const hits = words.length ? items.filter((it) => { const t = `${it.q} ${it.a}`.toLowerCase(); return words.every((w) => t.includes(w)); }).slice(0, 12) : [];
  return { words, hits };
}

/**
 * A paragraph of the legal copy as runs of text, for the apps (the websites show it as HTML): bold (`<b>`) and links
 * (`<a href>`), the copy's only markup, with the entities its filled values are escaped with read back. Any other tag
 * is dropped and its text kept. Runs that look the same are joined.
 */
export type LegalRun = { text: string; bold?: true; href?: string };
const ENTITY = /&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0" };
function unescapeHtml(s: string): string {
  return s.replace(ENTITY, (m, e: string) => {
    const k = e.toLowerCase();
    if (!k.startsWith("#")) return NAMED[k];
    const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
  });
}
export function legalRuns(html: string): LegalRun[] {
  const out: LegalRun[] = [];
  let bold = 0;
  let href: string | null = null;
  const push = (raw: string) => {
    const text = unescapeHtml(raw);
    if (!text) return;
    const last = out[out.length - 1];
    if (last && !!last.bold === bold > 0 && (last.href ?? null) === href) { last.text += text; return; }
    out.push({ text, ...(bold > 0 ? { bold: true as const } : {}), ...(href ? { href } : {}) });
  };
  let at = 0;
  for (const m of html.matchAll(/<(\/?)([a-z]+)\b([^>]*)>/gi)) {
    push(html.slice(at, m.index));
    at = m.index + m[0].length;
    const tag = m[2].toLowerCase();
    if (tag === "b" || tag === "strong") bold = m[1] ? Math.max(0, bold - 1) : bold + 1;
    else if (tag === "a") {
      const link = /\bhref\s*=\s*"([^"]*)"/i.exec(m[3])?.[1] ?? /\bhref\s*=\s*'([^']*)'/i.exec(m[3])?.[1];
      href = m[1] ? null : link ? unescapeHtml(link) : null;
    }
  }
  push(html.slice(at));
  return out;
}

/** Stores (/stores) and a store's own page (/stores/[slug]). */
export const STORES_PAGE = {
  title: "Stores",
  description: "Businesses selling on Tyrebiter, each with its own page and every listing it has live.",
  heading: "Stores.",
  lede: "Businesses selling on Tyrebiter, each with its own page.",
  open: "Open a store for your business ›",
  empty: "No stores yet.",
  openFirst: "Open the first one",
  // the dealer directory (migration 110): every store on show by state and suburb, with its address and phone
  directory: "Find one near you in the dealer directory ›",
};
export const STORE_PAGE = {
  about: "About",
  aboutDefault: (name: string) => `${name} sells on Tyrebiter.`,
  contact: "Contact",
  phone: "Phone",
  feedback: "Read their feedback",
  idVerified: "ID verified",
  own: "This page is the business’s own. Buy as you would anywhere on Tyrebiter: bid or Buy Now on an auction, or call or email the business about an asking price, then pay the business directly.",
  selling: (n: number) => `Selling now${n ? ` (${n})` : ""}.`,
  // the business's top picks (migration 108), shown first
  topPicks: "Top picks.",
  // its other locations (migration 109): the reference site's "Explore our ranges at other locations", each with how many it has live
  locations: "Explore our ranges at other locations.",
  locationCount: (n: number) => (n === 0 ? "Nothing live right now" : n === 1 ? "1 listing" : `${n} listings`),
  // the makes it's an authorised dealer for (migration 111), each checked on the maker's own dealer list
  authorised: "Authorised dealer for",
  search: "Search this store",
  all: (n: number) => `All (${n})`,
  category: (name: string, n: number) => `${name} (${n})`,
  noMatch: "Nothing in this store matches that.",
  showAll: "Show everything",
  nothing: "Nothing live right now.",
  later: "Check back soon.",
  banners: "From the business",
  bannerOf: (i: number, n: number) => `${i} of ${n}`,
  showBanner: (i: number, n: number) => `Show banner ${i} of ${n}`,
  pause: "Pause the banners",
  play: "Play the banners",
  missing: "That store isn’t open.",
  missingSub: "It may have closed, or the address is wrong.",
  allStores: "See every store",
  // its opening hours and that it takes trade-ins (migration 79), on its own clock
  hours: "Opening hours",
  hoursZone: "{city} time",
  tradeIns: "Trade-ins welcome",
};
/** The line under a store's name: where it is, its licence and its ABN ("Rocklea QLD · MD 4321 · ABN 51 824 753 556"). */
export function storeMeta(s: { suburb?: string | null; state?: string | null; licence?: string | null; abn?: string | null }): string {
  return [[s.suburb, s.state].filter(Boolean).join(" "), s.licence, s.abn ? `ABN ${formatAbn(s.abn)}` : null].filter(Boolean).join(" · ");
}
/** A store's record: its ID checked, and how long it's been a member ("ID verified · Member since January 2026"). */
export function storeRecord(p: { id_verified?: boolean | null; since?: string | null }): string {
  return [p.id_verified ? STORE_PAGE.idVerified : null, sinceLine(p.since)].filter(Boolean).join(" · ");
}
/** One of a store's other locations (migration 109): where it is and how many it has live ("Yatala QLD · 12 listings"). */
export function storeLocationLine(o: { suburb?: string | null; state?: string | null; listings: number }): string {
  return [[o.suburb, o.state].filter(Boolean).join(" "), STORE_PAGE.locationCount(o.listings)].filter(Boolean).join(" · ");
}
/** A store's address as its page and the dealer directory show it (migration 110): "12 Example Street, Launceston TAS
 *  7250", "Launceston TAS" without a street address; nothing without a place. */
export function storeAddress(s: { street?: string | null; suburb?: string | null; state?: string | null; postcode?: string | null }): string {
  const place = [s.suburb, s.state, s.postcode].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ");
  return [String(s.street ?? "").trim(), place].filter(Boolean).join(", ");
}
/** A store in the list: where it is and its licence. */
export function storePlace(s: { suburb?: string | null; state?: string | null; licence?: string | null }): string {
  return [[s.suburb, s.state].filter(Boolean).join(" "), s.licence].filter(Boolean).join(" · ");
}

/** Contact us (/contact): how to reach us, the marketplace's scam check, and what people write to us about. */
export const CONTACT_PAGE = {
  title: "Contact us",
  description: "Contact Tyrebiter about buying, selling, your balance or a listing. Phone, email or send us a message.",
  heading: "Talk to us.",
  lede: (phone: string | null | undefined) =>
    phone ? `Call ${phone} (Monday to Friday, 8:30 am to 5 pm AEST) or send a message and we’ll reply within 1 business day.`
      : "Send us a message and we’ll reply within 1 business day.",
  scamLabel: "Scam check:",
  scam: "pay a seller only into the account on your purchase page, in the seller’s name, and top up only to the account on your balance page. Tyrebiter never sends bank details by email, text or phone. If something looks off, call us before you pay.",
  topics: ["Buying", "Selling", "Your balance", "A listing or a member", "Accessibility", "A complaint", "Something else"],
  name: "Name",
  email: "Email",
  topic: "Topic",
  message: "Message",
  send: "Send message",
  sending: "Sending…",
  sent: "Thanks. We’ll be in touch within 1 business day.",
};

/**
 * How everybody can use Tyrebiter (/accessibility): what works, what doesn't as well as it should, how it's checked, and how to tell us. Each line is
 * something that's so: the robot that goes round the website (tests/access) and both apps' own checks are what the first ones rest on, so change them
 * together. Sections of [what, more about it].
 */
export const ACCESS_PAGE = {
  title: "Accessibility",
  description: "Using Tyrebiter with a screen reader, a keyboard, big text or your voice: what works, what doesn’t yet, and how to tell us when something’s in your way.",
  heading: "Made for everybody.",
  lede: "However you read, see or press things, you should be able to do everything here. If something’s in your way, tell us: we’ll help you do it another way while we put it right.",
  sections: [
    ["On the website", [
      ["With a keyboard alone", "Everything can be done with Tab, Enter, Space and the arrow keys, and you can always see where you are. Ctrl and K (Command and K on a Mac) goes to the search box from any page, and the first thing you come to on each page takes you past the menus."],
      ["With a screen reader", "Each page says where you are, every button says what it does and which one it is, and you’re told about what changes: a new bid, an answer, what to fix on a form."],
      ["Bigger", "Zoom in to four times the size and the page fits itself to your screen."],
      ["Easier to see", "Words stand out from what’s behind them, and nothing’s said by colour alone. If your device is set to more contrast or less movement, we go by that."],
      ["With your voice", "Say what’s written on a button to press it."],
    ]],
    ["In our apps", [
      ["Your own settings", "They go by how your device is set: the size of your words, bold words, dark, more contrast and less movement."],
      ["On iPhone and iPad", "They’re made for VoiceOver, Voice Control, Switch Control and a keyboard."],
      ["On Android", "They’re made for TalkBack, Voice Access, Switch Access and a keyboard."],
    ]],
    ["What doesn’t work as well as it should", [
      ["Photos", "What’s in a seller’s photos is only described by what the seller has written. If you can’t tell something from that, ask them a question on the listing."],
      ["Videos", "Sellers’ videos play from YouTube, and many have no captions."],
      ["360° spins", "You can turn one with the arrow keys, but what it shows isn’t described, except where the seller has marked something on it."],
      ["Paying by card", "You do that on Stripe’s own page, which we don’t make. A top-up by PayID or bank transfer doesn’t need it."],
    ]],
    ["How we check", [
      ["What we go by", "The Web Content Accessibility Guidelines (WCAG) 2.2, at level AA, as the Australian Human Rights Commission recommends."],
      ["Every change", "A robot goes round every page the way somebody would who can’t use a mouse, needs things bigger or listens to the page, and a change that gets in their way doesn’t go up. It misses things people don’t, so what you tell us counts for more."],
    ]],
  ] as [string, [string, string][]][],
  tell: "Tell us",
  tellHow: "Say which page or screen it was, what you were trying to do, and what you use. We’ll reply within 1 business day, help you do it another way in the meantime, and tell you when it’s fixed.",
  ring: (phone: string) => `Ring ${phone}, Monday to Friday, 8:30 am to 5 pm AEST, through the National Relay Service if that’s easier.`,
  email: "Email",
  write: "Send us a message",
  complain: "If we don’t put it right",
  complainHow: "You can complain to the Australian Human Rights Commission, which looks into complaints about disability discrimination and doesn’t charge for it. Ring 1300 656 419, or go to",
  complainAt: "humanrights.gov.au",
  complainUrl: "https://humanrights.gov.au/complaints",
  /** what a message from here is about, already chosen on Contact us */
  topic: "Accessibility",
};

/** Deleting an account (/delete-account, the page the app stores link to): how, and what stops it (the database's
 *  account_deletion_blockers(), migration 60, says which in the account itself), deleted and kept. */
export const DELETE_PAGE = {
  title: "Delete your account",
  description: "How to delete your Tyrebiter account, and what we delete and keep afterwards.",
  heading: "Delete your account.",
  lede: "You can delete your Tyrebiter account yourself at any time, in the app or here on the website.",
  app: ["In the app:", "open My Tyrebiter, scroll to the bottom and tap Delete my account."] as [string, string],
  /** "log in" is the link */
  web: ["On the website:", "log in", ", open Your details in My Tyrebiter and choose Delete my account."] as [string, string, string],
  confirm: "Type DELETE to confirm. You’re signed out on every device.",
  waitTitle: "Something still in progress?",
  wait: "We can’t delete an account while it has a bid on a listing that’s still open, an offer or bid waiting on a seller, a sale that isn’t finished (the seller hasn’t confirmed the buyer’s payment), a listing that’s still open, a cash-out on its way, a store still being paid for, or money on its balance or owed on it. Cash out what’s on your balance first (if it’s too little to cash out, ask us and we’ll pay it back), or contact us and we’ll help.",
  keepTitle: "What we delete and what we keep.",
  keep: "We delete your name, contact details and address, your watchlist, saved searches and favourite sellers, your alerts and app notification settings, any listing you hadn’t finished, and the bank account your buyers paid you into. A store you had comes down. We keep the records of what you bought, sold and paid us (your listings and sales, tax invoices, and your balance, with the last three digits of the account we paid your cash-outs into) for as long as Australian tax law requires, then delete them. Feedback you’ve left or received stays, under your member name.",
  cantSignIn: (email: string, phone: string | null | undefined) =>
    `Can’t log in? Email ${email} from the address on your account${phone ? `, or call ${phone},` : ""} and we’ll delete it for you.`,
  privacyBefore: "See our",
  privacy: "privacy policy",
  privacyAfter: "for more.",
};

/** Reporting a security problem (/security-policy). The first paragraph carries the email as a link (HTML). */
export const SECURITY_PAGE = {
  title: "Reporting a security problem",
  description: "Found a security hole in Tyrebiter? Tell us privately and we’ll fix it.",
  heading: "Found a security problem?",
  lede: "Thank you for looking out for our members. Tell us privately and we’ll fix it fast.",
  sections: (email: string): [string, string[]][] => [
    ["How to tell us", [
      `Email <a class="blue" href="mailto:${email}">${email}</a> with “Security” in the subject. Say what you found, the page or address involved, and the steps to see it. A screenshot or short video helps.`,
      "We’ll reply within two business days, keep you told while we fix it, and let you know when it’s done.",
    ]],
    ["Please", [
      "Only use your own account, or test accounts you made. Don’t look at, change or keep anyone else’s details, bids, purchases, balance or documents. If you come across someone’s personal information, stop there and tell us.",
      "Don’t bid on, buy or list anything to test something, don’t send questions or messages to members or sellers, and don’t slow the site down (no load tests, spam or automated scanning that floods it).",
      "Give us a fair chance to fix it before telling anyone else.",
    ]],
    ["What we’ll do", [
      "If you follow this page in good faith, we won’t take legal action against you or ask anyone else to, and we’ll thank you publicly if you’d like.",
      "We don’t pay rewards for reports at the moment.",
    ]],
    ["Not a security problem", [
      "Problems with a listing, a sale or a payment go to our help team through the Help page. If someone asks you to pay anywhere but the account on your purchase page, or sends you bank details by email, text or phone, don’t pay: it’s a scam. Tell us straight away.",
    ]],
  ],
};

/** The link in every alert email (/u/[token]): a member's alerts without signing in, and one button for all the optional ones. */
export const ALERTS_PAGE = {
  title: "Manage alerts",
  heading: "Your alerts.",
  forEmail: (email: string) => `For ${email}. Changes save as you tap.`,
  stopAll: "Unsubscribe from all optional alerts",
  stopped: "Done: you’re unsubscribed from all optional alerts. Turn any of them back on below.",
  invalid: "This link isn’t valid. Log in and open Notifications in My Tyrebiter instead.",
};

/** Finance (/finance): the repayment calculator and the lenders we compare. Words beside the figures, per the law,
 *  stay in src/lib/finance.ts (COMPARISON_WARNING) and src/lib/partners.ts (REFERRER_NOTE). */
export const FINANCE_PAGE = {
  title: "Finance",
  description: "Work out repayments, then compare lenders and brokers side by side.",
  eyebrow: "Finance",
  heading: "Finance it your way.",
  lede: "Work out your repayments, then compare lenders and brokers side by side. Get pre-approved before you bid, so you know exactly what you can spend.",
  listingLabel: "Listing:",
  /** `way` is how an asking price shows (price_type, migration 164) */
  listing: (id: number, buyNow: boolean, asking = false, way: string | null = null) =>
    `(Listing #${id}). ${way === "poa" ? "Its price is on application, so put in the one the seller gives you." : `The price shown is its ${way === "plus_gst" ? "full price, including GST" : asking ? "asking price" : buyNow ? "Buy Now price" : "current bid"}.`} You pay the seller directly: there are no buyer fees.`,
  price: "Price",
  priceLabel: "Price in dollars",
  deposit: "Deposit or trade-in",
  depositLabel: "Deposit in dollars",
  term: "Loan term",
  years: (n: number) => `${n} yr${n > 1 ? "s" : ""}`,
  rate: "Interest rate (% p.a.)",
  rateHint: (lowest: boolean) => (lowest ? "Starts at the lowest advertised rate below. Yours depends on your circumstances." : "Enter a rate to estimate repayments."),
  balloon: "Balloon payment",
  balloonNone: "None",
  repayments: "Repayments",
  result: "Estimated repayments",
  borrowed: "Amount borrowed",
  interest: (years: number) => `Interest over ${years} year${years > 1 ? "s" : ""}`,
  balloonEnd: "Balloon at the end",
  total: "Total repaid",
  estimate: "Estimate only, excluding lender fees. Not an offer of credit.",
  compare: "Compare lenders.",
  empty: "Lender comparisons are coming soon.",
  emptySub: "Use the calculator above in the meantime.",
  rateFrom: "Rate from",
  comparison: "Comparison rate",
  perPeriod: (freq: string) => `Est. ${freq} repayment`,
  fees: "Fees",
  feesNone: "None listed",
  upfront: "upfront",
  outside: (range: string) => `Outside this lender’s usual loan amounts or terms (${range}).`,
  check: "Check your rate",
  /** a lender that pays to be shown first, said on its card */
  sponsored: "Sponsored",
  /** a figure a lender doesn't publish */
  na: "N/A",
  call: "Ask them to call me",
  basis: (basis: string | null | undefined) => `*Comparison rate based on ${basis || "a $30,000 secured loan over 5 years"}. `,
  importantTitle: "Important information",
  important: [
    "Repayments are estimates only, based on the figures you enter and each lender’s advertised “from” rate. They aren’t offers or approvals of credit. Your rate depends on your circumstances and the lender’s criteria. Fees and charges apply.",
    "Comparison rates are each lender’s, based on the example shown (usually a $30,000 secured loan over 5 years).",
  ],
  notEvery: "We don’t compare every lender in the market.",
};

/** A lender's or insurer's line under its name: its licence and what it says about itself. */
export function partnerAbout(p: Pick<Partner, "licence" | "blurb">): string {
  return [p.licence, p.blurb].filter(Boolean).join(" · ");
}
/** Whether a loan is inside a lender's usual amounts and terms. */
export function partnerFits(p: Pick<Partner, "min_amount" | "max_amount" | "min_term_months" | "max_term_months">, amount: number, months: number): boolean {
  return (p.min_amount == null || amount >= p.min_amount) && (p.max_amount == null || amount <= p.max_amount)
    && (p.max_term_months == null || months <= p.max_term_months) && (p.min_term_months == null || months >= p.min_term_months);
}
/** A lender's usual amounts and terms, as FINANCE_PAGE.outside() names them: "$5,000 to $100,000, 12 to 84 months". */
export function partnerRange(p: Pick<Partner, "min_amount" | "max_amount" | "min_term_months" | "max_term_months">): string {
  return `${p.min_amount ? money(p.min_amount) : "any"} to ${p.max_amount ? money(p.max_amount) : "any"}, ${p.min_term_months || 12} to ${p.max_term_months || 84} months`;
}
/** A lender's fees: "$350 upfront, $10/month", or "None listed". */
export function partnerFees(p: Pick<Partner, "establishment_fee" | "monthly_fee">): string {
  return [p.establishment_fee ? `${money(p.establishment_fee)} ${FINANCE_PAGE.upfront}` : null, p.monthly_fee ? `${money(p.monthly_fee)}/month` : null]
    .filter(Boolean).join(", ") || FINANCE_PAGE.feesNone;
}
/** Where the finance page starts: a listing's price (an asking price; an auction's Buy Now, else its bid or starting
 *  price), else ?price= (between $1,000 and $2,000,000), else $25,000. One with its price on application has none to start
 *  from (migration 164). */
export function financeStartPrice(
  lot: { method?: string | null; asking_price?: number | null; start_price?: number | null; buy_now_price?: number | null; current_bid?: number | null } | null,
  price: string | null,
): number {
  const own = lot ? Math.round(lot.method === "classified" ? Number(lot.asking_price ?? lot.start_price ?? 0) : lot.buy_now_price || Math.max(lot.current_bid || 0, lot.start_price || 0)) : 0;
  if (own > 0) return own;
  return Math.round(Math.min(Math.max(Number(price) || 25000, 1000), 2000000));
}
type LinkLot = { id: number; make?: string | null; model?: string | null; year?: number | null } | null;
/** A lender's link through /go (counted once in a while), with the loan and the listing. */
export function financeLink(slug: string, amount: number, months: number, lot: LinkLot): string {
  const q = new URLSearchParams({ src: "finance", amount: String(amount), term: String(months) });
  if (lot) { q.set("lot", String(lot.id)); q.set("make", lot.make || ""); q.set("model", lot.model || ""); q.set("year", lot.year ? String(lot.year) : ""); }
  return `/go/${slug}?${q.toString()}`;
}
/** An insurer's link through /go, with what's being insured and where it'll be kept. */
export function insuranceLink(slug: string, v: { make: string; model: string; year: string; postcode: string }, lot: { id: number } | null): string {
  const q = new URLSearchParams({ src: "insurance", make: v.make, model: v.model, year: v.year, postcode: v.postcode, ...(lot ? { lot: String(lot.id) } : {}) });
  return `/go/${slug}?${q.toString()}`;
}
/** What a lender or insurer hears the enquiry is about: the listing ("2018 Toyota HiLux SR5 (Listing #10599)"). */
export function listingFor(lot: { id: number; title: string }): string {
  return `${lot.title} (Listing #${lot.id})`;
}

/** Insurance (/insurance): what insurers offer, side by side, and a quote. */
export const INSURANCE_PAGE = {
  title: "Insurance",
  description: "Compare insurance side by side, then get a quote.",
  eyebrow: "Insurance",
  heading: "Covered from day one.",
  lede: "Compare what insurers offer side by side, then get a quote, so it’s covered from the day it’s yours.",
  listingLabel: "Listing:",
  listing: (id: number) => `(Listing #${id}). We’ll pass its make, model and year to the insurer you choose.`,
  make: "Make",
  model: "Model",
  modelHint: "e.g. HiLux",
  makeHint: "e.g. Toyota",
  year: "Year",
  postcode: "Where it’ll be kept (postcode)",
  cover: "Cover",
  covers: ["Comprehensive", "Third party, fire and theft", "Third party property damage"],
  compare: "Compare insurers.",
  empty: "Insurance comparisons are coming soon.",
  emptySub: "Arrange cover with your insurer before you pick it up.",
  quote: "Get a quote",
  call: "Ask them to call me",
  notStated: "Not stated",
  yes: "Yes",
  no: "No",
  sponsored: "Sponsored",
  /** an insurer's Product Disclosure Statement and Target Market Determination, linked by these names */
  pds: "PDS",
  tmd: "TMD",
  typesTitle: "Types of cover.",
  types: [
    ["Comprehensive", "Covers damage to what you’ve insured and to other people’s property, plus theft, fire, storm and flood, whoever is at fault."],
    ["Third party, fire and theft", "Covers damage you cause to other people’s property, plus what you’ve insured if it’s stolen or burnt. Usually not accident damage to it."],
    ["Third party property damage", "Covers damage you cause to other people’s property. Doesn’t cover what you’ve insured."],
    ["CTP (green slip)", "Compulsory with registration, and covers injury to people, not damage to property."],
  ] as [string, string][],
  importantTitle: "Important information",
  important: "Features are as published by each insurer and can change. Prices aren’t shown because they depend on you and what you’re insuring; each insurer quotes for itself. Cover is subject to the insurer’s terms, conditions, limits and exclusions.",
};
/** An insurer's feature as it publishes it: "Not stated", "$700" (an excess), "Yes", "No", or its own words. */
export function insuranceFeature(v: string | number | boolean | null | undefined, key: string): string {
  return v == null || v === "" ? INSURANCE_PAGE.notStated : key === "excess_from" && typeof v === "number" ? money(v)
    : v === true ? INSURANCE_PAGE.yes : v === false ? INSURANCE_PAGE.no : String(v);
}
/** What an insurer hears it's about: the listing, or the year, make and model typed (nothing when none is). */
export function insuranceFor(lot: { id: number; title: string } | null, year: string, make: string, model: string): string | null {
  return lot ? listingFor(lot) : [year, make, model].filter(Boolean).join(" ") || null;
}

/** Compare (/compare): up to four side by side. */
export const COMPARE_PAGE = {
  title: "Compare",
  heading: "Compare.",
  emptyHeading: "Compare listings.",
  empty: "Tick “Compare” on two to four listings, then open the compare bar at the bottom of the screen.",
  browse: "Browse listings",
  remove: "Remove",
  notSupplied: "Not supplied",
  note: "Prices change as people bid: open a listing to bid or buy. There are no buyer fees: you pay the seller directly.",
};

/** The make and model pages (/makes, /makes/[make], /makes/[make]/[model]), the marketplace's words: what's for sale now
 *  and what sold lately, from the search itself, nothing made up; a page with nothing on it isn't for search engines. */
export const MAKES_PAGE = {
  title: "Browse by make",
  description: "Everything for sale on Tyrebiter by make and model: cars, motorbikes, boats, caravans and more, from owners and stores across Australia.",
  eyebrow: "For sale · Australia",
  heading: "Browse by make.",
  lede: "Pick a make to see what’s for sale now and what similar ones have sold for.",
};
const plural = (n: number) => (n > 48 ? "48+" : String(n));
export const MAKE_PAGE = {
  title: (name: string) => `${name} for sale`,
  description: (name: string, live: number, range: string | null) =>
    `${name} for sale across Australia on Tyrebiter. ${live ? `${plural(live)} for sale now` : "None for sale right now"}.${range ? ` ${range}` : ""} Buy from owners and stores, with no buyer fees.`,
  lede: (name: string, live: number) =>
    live ? `${plural(live)} ${name} for sale on Tyrebiter across Australia right now.`
      : `No ${name} is for sale on Tyrebiter right now. Save a search and we’ll tell you when one is listed.`,
  /** The middle half of recent sales (price_estimate()), on a model's page only once there are 3 or more. */
  range: (name: string, low: string, high: string, mid: string, count: number) =>
    `Recent ${name} sales on Tyrebiter: the middle half sold for between ${low} and ${high} (median ${mid}), from ${count} sales in the last 18 months. The prices buyers paid the sellers; every one is different.`,
  rangeShort: (low: string, high: string) => `The middle half of recent sales: ${low} to ${high}.`,
  searchAll: (name: string) => `Search all ${name} with filters`,
  searchSave: (name: string) => `Save a search for ${name}`,
  sold: (name: string) => `Recent ${name} sales.`,
  models: (make: string) => `Other ${make} models.`,
  byState: (name: string) => `${name} by state.`,
  sellTitle: (name: string) => `Selling a ${name}?`,
  sell: "List it on Tyrebiter: you set the price, buyers bid or Buy Now, and they pay you directly.",
  sellLink: "Start a listing ›",
  /** on to Value my car, by its year and kilometres (migration 161) */
  value: (name: string) => `What's your ${name} worth? ›`,
  crumbs: { home: "Home", makes: "Makes" },
};
