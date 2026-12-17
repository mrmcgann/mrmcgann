// The public pages' own words, both websites': the legal documents' pages (the documents themselves are in
// src/content/marketplace.ts, served by the API), the help centre and the stores. The marketplace's: anything with tyres
// (never "vehicle" where it can be anything), owners selling, buyers paying the seller. Pure: no Next or Node imports.
import type { LegalDocName } from "../content/marketplace.ts";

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
    lede: (version) => `What you agree to when you list: you sell it yourself, your buyer pays you directly, and you pay us to list it (or, for parts and stereos, a success fee when one sells).${version ? ` ${version}.` : ""}`,
    notice: null,
    links: [["List an item", "/sell/new"], ["Marketplace terms", "/terms"]],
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

/** Stores (/stores) and a store's own page (/stores/[slug]). */
export const STORES_PAGE = {
  title: "Stores",
  description: "Businesses selling on Tyrebiter, each with its own page and every listing it has live.",
  heading: "Stores.",
  lede: "Businesses selling on Tyrebiter, each with its own page.",
  open: "Open a store for your business ›",
  empty: "No stores yet.",
  openFirst: "Open the first one",
};
export const STORE_PAGE = {
  about: "About",
  aboutDefault: (name: string) => `${name} sells on Tyrebiter.`,
  contact: "Contact",
  phone: "Phone",
  feedback: "Read their feedback",
  idVerified: "ID verified",
  own: "This page is the business’s own. Buy as you would anywhere on Tyrebiter: bid or Buy Now on the listing, then pay the business directly.",
  selling: (n: number) => `Selling now${n ? ` (${n})` : ""}.`,
  nothing: "Nothing live right now.",
  later: "Check back soon.",
  missing: "That store isn’t open.",
  missingSub: "It may have closed, or the address is wrong.",
  allStores: "See every store",
};
