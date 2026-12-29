// Reviews & advice (migration 168; register section 122), as the reference site's Motors pages have it: car reviews, news and
// features, then advice on buying and on selling, gathered under what people are up to. A piece is our own team's or a
// publisher's we have written permission from, and always says which. It's kept as blocks (a heading, a paragraph, a list,
// a picture…), never as markup, so the website and both apps draw the same thing and nothing anyone sends can run.
// Pure: the pages' words and rules, both websites', the API's (shared.json) and both apps'; tests/unit/articles.test.mjs holds
// the database's lists and refusals to these.

/** The limits (article_limits() in the database), and how fast people read: words a minute. */
export const ARTICLE_LIMITS = {
  titleMin: 5, titleMax: 140, standfirstMin: 20, standfirstMax: 300, sourceMax: 60000, authorMax: 80, roleMax: 80, page: 24, home: 4,
  related: 4, checkDays: 365, nameMax: 60, agreementMin: 10, agreementMax: 500,
} as const;
export const READ_PACE = 220;

export type ArticleSectionKey = "reviews" | "news" | "features" | "buying" | "selling";
export interface ArticleSection { key: ArticleSectionKey; title: string; one: string; lede: string }
/** In the menu's order: article_sections() in the database. */
export const ARTICLE_SECTIONS: ArticleSection[] = [
  { key: "reviews", title: "Car reviews", one: "Review", lede: "What new cars, utes and vans are like to drive and to live with." },
  { key: "news", title: "Car news", one: "News", lede: "New models, prices, and what's changing for drivers in Australia." },
  { key: "features", title: "Feature articles", one: "Feature", lede: "Comparisons, road trips and longer reads." },
  { key: "buying", title: "Buying advice", one: "Buying guide", lede: "What to check, what to ask and what your rights are, from the first look to driving it home." },
  { key: "selling", title: "Selling advice", one: "Selling guide", lede: "Getting it ready, setting a price, the paperwork, and handing it over safely." },
];
/** What advice is gathered under, in order: article_topics() in the database. */
export const ARTICLE_TOPICS: Partial<Record<ArticleSectionKey, [string, string][]>> = {
  buying: [["ready", "Getting ready to buy"], ["deal", "Closing the deal"], ["after", "After you've bought"], ["dealer", "Buying from a business"]],
  selling: [["ready", "Getting ready to sell"], ["price", "Price and payment"], ["deal", "Making the deal"], ["after", "After the sale"], ["business", "Selling as a business"]],
};

export type ArticleMoney = "none" | "lent" | "paid";
/** Whether anyone paid for a piece of ours, or lent what it's about: asked before it goes up, and said on it. */
export const ARTICLE_MONEY: [ArticleMoney, string][] = [
  ["none", "Nobody outside Tyrebiter paid for it, or lent us anything for it"],
  ["lent", "Someone lent us what it's about, with no say in what we wrote"],
  ["paid", "Someone paid us to publish it: it's an ad, and says so"],
];

/** A stretch of words: bold, leaning, or a link (to one of our own pages, or an https:// address). */
export interface ArticleRun { text: string; bold?: boolean; italic?: boolean; href?: string }
/** One block of a piece, as the API reads it from what our team types, or from a publisher's feed. */
export type ArticleBlock =
  | { t: "h2" | "h3"; text: string; id: string }
  | { t: "p" | "note"; runs: ArticleRun[] }
  | { t: "quote"; runs: ArticleRun[] }
  | { t: "ul" | "ol"; items: ArticleRun[][] }
  | { t: "img"; url: string; alt: string; caption?: string; credit?: string; w?: number; h?: number }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "video"; id: string; title: string };
export interface ArticlePicture { url: string; alt: string; caption?: string; credit?: string; w?: number; h?: number }
export interface ArticleCard {
  id: number; slug: string; section: ArticleSectionKey; topic?: string; title: string; standfirst?: string; author?: string; words: number; picture?: ArticlePicture;
  make?: string; model?: string; year?: number; make_slug?: string; model_slug?: string; published_at: string; changed_at?: string; checked_on?: string;
  paid_by?: string; publisher?: string;
}
/** `showroom`: the New Car Showroom's page for the car it's about, while there is one. */
export interface Article extends ArticleCard { body: ArticleBlock[]; author_role?: string; lent_by?: string; site?: string; original?: string; related: ArticleCard[]; showroom?: string }
export interface ArticleListing { total: number; page: number; pages: number; items: ArticleCard[]; topics: { topic: string; n: number }[]; makes: { make: string; slug: string; n: number; models: { model: string; slug: string; n: number }[] }[] }

export const READING = "/reviews-advice";
export const sectionOf = (key: string | null | undefined): ArticleSection | null => ARTICLE_SECTIONS.find((s) => s.key === key) ?? null;
export const topicName = (section: string, topic: string | null | undefined): string | null => ARTICLE_TOPICS[section as ArticleSectionKey]?.find(([k]) => k === topic)?.[1] ?? null;
export const sectionHref = (key: string): string => `${READING}/${key}`;
export const articleHref = (a: { section: string; slug: string }): string => `${READING}/${a.section}/${a.slug}`;
/** Whether a section's pieces are about a make and model (so it can be narrowed by them), or are advice. */
export const isAdvice = (key: string): boolean => key === "buying" || key === "selling";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "30 December 2026", by Brisbane's day (a day on its own is that day). */
export function articleDay(at: string | null | undefined): string {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(at || "") ? Date.parse(`${at}T00:00:00Z`) : Date.parse(at || "") + 10 * 3600_000;
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** How long it takes to read, in minutes. */
export const readMinutes = (words: number): number => Math.max(1, Math.round((Number(words) || 0) / READ_PACE));
export const fillArticle = (s: string, blanks: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (m, k) => (k in blanks ? String(blanks[k]) : m));

export const READING_PAGE = {
  title: "Reviews & advice",
  lede: "Car reviews and news, and straight answers on buying and selling.",
  description: "Car reviews, news and features, and straight answers on buying and selling cars, utes, motorbikes, boats and trucks in Australia.",
  /** a section's own description, for search engines */
  sectionDescription: "{title} on Tyrebiter. {lede}",
  search: "Search articles", searchFor: "Results for “{q}”", searchGo: "Search",
  make: "Make", model: "Model", allMakes: "All makes", allModels: "All models", apply: "Apply", clear: "Clear",
  all: "See all {n}", everything: "Everything to read",
  one: "1 article", many: "{n} articles", none: "Nothing matches that yet.", noneLine: "Try fewer words, or another make.",
  empty: "There's nothing to read here yet.",
  minutes: "{n} min read",
  previous: "Previous", next: "Next", pageOf: "Page {page} of {pages}",
};
export const ARTICLE_PAGE = {
  by: "By {author}", updated: "Updated {day}", checked: "Facts checked {day}",
  /** at the top of a publisher's piece, with a link to theirs */
  published: "First published by {publisher}.", readThere: "Read it on their website",
  /** on anything somebody paid for: at the top, and on its card */
  paidTag: "Paid for by {by}", paid: "This is an ad. {by} paid us to publish it.",
  lent: "{by} lent us what this is about. They had no say in what we wrote.",
  /** under every guide */
  general: "This is general information, not legal or financial advice. Rules change and every sale is different, so check with the office or person we point to before you rely on it.",
  picture: "Picture: {credit}", video: "Play video", more: "Read next", about: "About {name}",
  /** on a piece about a make and model: what's here */
  forSale: "{name} for sale", showroom: "{name} in the showroom",
  gone: "We couldn't find that article. It may have been taken down.",
};
/** On a make's or model's page, and in the showroom. */
export const ARTICLES_ABOUT = { title: "Reviews and news", all: "All reviews" };

/** What a piece without a picture shows: one of our own drawings on one of our colours, the same wherever it's shown. */
export const ARTICLE_ART: [string, string][] = [["car", "tangerine"], ["ute", "sky"], ["van", "lime"], ["classic", "sun"], ["car", "mint"], ["ute", "coral"], ["van", "lilac"], ["classic", "berry"]];
export const articleArt = (id: number): [string, string] => ARTICLE_ART[Math.abs(Math.trunc(Number(id) || 0)) % ARTICLE_ART.length];

/** The line under a card's title: what it is and how long it takes, or who wrote it and for whom. */
export function articleLine(a: Pick<ArticleCard, "section" | "words" | "author" | "publisher" | "paid_by">): string {
  if (a.paid_by) return fillArticle(ARTICLE_PAGE.paidTag, { by: a.paid_by });
  const s = sectionOf(a.section);
  if (isAdvice(a.section)) return `${s?.one}, ${fillArticle(READING_PAGE.minutes, { n: readMinutes(a.words) })}`;
  return [a.author, a.publisher].filter(Boolean).join(", ") || s?.one || "";
}
/** Who wrote it, as its page says: "By Jo Marsh, road tester", or with the publisher's name. */
export function articleByline(a: Pick<Article, "author" | "author_role" | "publisher">): string {
  const who = [a.author, a.author_role, a.publisher].filter(Boolean).join(", ");
  return who ? fillArticle(ARTICLE_PAGE.by, { author: who }) : "";
}
/** When it was published, changed and last checked, as its page says. */
export function articleDates(a: Pick<Article, "section" | "published_at" | "changed_at" | "checked_on">): string[] {
  const out = [articleDay(a.published_at)];
  // a change on the day it went up says nothing
  if (a.changed_at && articleDay(a.changed_at) !== out[0] && Date.parse(a.changed_at) > Date.parse(a.published_at)) out.push(fillArticle(ARTICLE_PAGE.updated, { day: articleDay(a.changed_at) }));
  if (isAdvice(a.section) && a.checked_on) out.push(fillArticle(ARTICLE_PAGE.checked, { day: articleDay(a.checked_on) }));
  return out.filter(Boolean);
}
/** The newest few of every section's newest: the home page's row, and both apps' Discover. */
export const latestArticles = <T extends Pick<ArticleCard, "id" | "published_at">>(sections: { items: T[] }[], n: number = ARTICLE_LIMITS.home): T[] =>
  sections.flatMap((s) => s.items).sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at) || b.id - a.id).slice(0, n);
export const articleCount = (n: number): string => (n === 1 ? READING_PAGE.one : fillArticle(READING_PAGE.many, { n: n.toLocaleString("en-AU") }));

/** Our team's: what's wrong with one, as the database says it (article:<words>), a sentence each. */
export const ARTICLE_ERRORS = {
  missing: "We couldn't find that article.", section: "Choose the section it goes in.", topic: "Choose what it's gathered under.",
  title: "Its title is 5 to 140 characters.", standfirstLong: "The line under its title is up to 300 characters.", long: "It's too long: up to 60,000 characters.",
  who: "Who wrote it, and what they do, are up to 80 characters each.", car: "Check the make and model it's about.", modelAlone: "Say the make too, or leave the model out.", year: "Check the year.",
  money: "Say whether anyone paid for it or lent us anything for it.", moneyBy: "Say who paid for it, or lent us what it's about, in up to 80 characters.",
  empty: "There's nothing in it yet.", standfirst: "Say what it's about in the line under its title, in at least 20 characters.", author: "Say who wrote it.",
  driven: "A review is by someone who's driven it. Say they have, or put it somewhere else.",
  live: "It's up already.", notLive: "It isn't up.", onlyAdvice: "Only advice is checked again.", onlyDraft: "Only a draft nobody has read can be deleted. Take this one down instead.", what: "Choose what to do with it.",
};
export const FEED_ERRORS = {
  name: "The publisher's name is 2 to 60 characters.", site: "Give the full https:// address of their website.", address: "Give the full https:// address of their feed.", section: "Choose where their pieces go.",
  agreement: "Say who gave us their permission in writing, when, and what for, in 10 to 500 characters.", twice: "That feed is here already.", missing: "We couldn't find that publisher.",
  again: "Their permission ended, so say who gave us a new one in writing, when, and what for.",
};
