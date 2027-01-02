// What search engines are told about the marketplace: robots.txt and the sitemap. Pure, so the website (src/app/robots.ts,
// sitemap.ts) and the new website's server (web/src/server.ts, with the rows from the API's /api/sitemap) say the same.
// The rows come from the database's sitemap_rows() (migrations 58 and 60): every listing that's open or sold in the
// last SOLD_WINDOW_DAYS (newest first, at most 45,000) with its make and model, and every live store.
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { STATE_NAMES } from "./vehicles.ts";
import { makeSitemapPaths } from "./makes.ts";
import { directoryPaths, type DirectoryIndex } from "./dealerDirectory.ts";
import { articleHref, READING, sectionHref } from "./articles.ts";
import { SHOWROOM } from "./newCars.ts";

/** Where crawlers aren't sent: members' own pages, staff pages, the API, links that only redirect. A business's dealer
 *  dashboard is /dealer and below, written so the dealer directory (/dealers) stays open to them. */
export const ROBOTS_DISALLOW = ["/admin", "/account", "/api/", "/u/", "/handover/", "/sell/agreement/", "/sell/dashboard", "/sell/new", "/sell/shipping-templates", "/watchlist",
  "/dealer$", "/dealer/", "/go/", "/c/", "/oauth/", "/not-me"];

/** robots.txt, pointing at the sitemap. */
export function robotsTxt(siteUrl: string): string {
  return ["User-agent: *", "Allow: /", ...ROBOTS_DISALLOW.map((d) => `Disallow: ${d}`), "", `Sitemap: ${siteUrl}/sitemap.xml`, ""].join("\n");
}

/** The marketplace's own pages: buying, selling, help and the legal pages (members' and staff pages are never listed). */
export const MARKET_PAGES = ["", "/auctions", "/stores", "/sell", "/help", "/terms", "/website-terms", "/api-terms", "/privacy", "/seller-agreement", "/contact",
  "/advertise", "/finance", "/insurance", "/security-policy", "/delete-account", "/makes"];

export type ChangeFrequency = "hourly" | "daily" | "weekly" | "monthly";
export interface SitemapEntry { url: string; lastModified?: string; changeFrequency: ChangeFrequency; priority: number; images?: string[] }
export interface SitemapRows {
  listings: { id: number; updated_at: string; status: string; category: string; state: string | null; cover_path: string | null; make?: string | null; model?: string | null; sold_price?: number | null }[];
  stores: { slug: string; updated_at: string }[];
  /** the dealer directory's places and kinds (migration 110: dealer_directory_index()) */
  directory?: DirectoryIndex;
  /** Reviews & advice (migration 168: articles_sitemap()): its sections with something in them, and our own pieces (a
   *  publisher's page is the one search engines should find, so theirs aren't listed) */
  reading?: { sections?: string[]; articles?: { section: string; slug: string; at: string }[] };
  /** the New Car Showroom's models as "make/model" (new_cars_sitemap()), or null while it isn't ours to show */
  showroom?: string[] | null;
}

/**
 * The marketplace's sitemap: its pages; each category's landing page and each state's within it while something is
 * open or recently sold there (a page with nothing on it is left out, as the page itself asks not to be indexed); each
 * make's and model's page while something is open there or 3 or more have sold lately (the pages' own rule); every live
 * store; and every listing, with its cover photo (photoUrl makes the photo's address from its path).
 */
export function marketSitemap(rows: SitemapRows, siteUrl: string, photoUrl: (path: string) => string): SitemapEntry[] {
  const abs = (u: string) => (/^https?:\/\//.test(u) ? u : `${siteUrl}${u.startsWith("/") ? "" : "/"}${u}`);
  const listings = Array.isArray(rows?.listings) ? rows.listings : [];
  const stores = Array.isArray(rows?.stores) ? rows.stores : [];
  const cats = new Set<string>(), catStates = new Set<string>();
  for (const l of listings) {
    if (!MARKET_CATEGORIES.includes(l.category)) continue;
    cats.add(l.category);
    if (l.state && Object.hasOwn(STATE_NAMES, l.state)) catStates.add(`${l.category}/${l.state.toLowerCase()}`);
  }
  return [
    ...MARKET_PAGES.map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "daily", priority: p === "" ? 1 : p === "/auctions" ? 0.9 : 0.5 })),
    ...MARKET_CATEGORIES.filter((c) => cats.has(c)).map((c): SitemapEntry => ({ url: `${siteUrl}/for-sale/${c}`, changeFrequency: "daily", priority: 0.7 })),
    ...[...catStates].sort().map((p): SitemapEntry => ({ url: `${siteUrl}/for-sale/${p}`, changeFrequency: "daily", priority: 0.6 })),
    ...makeSitemapPaths(listings).map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "daily", priority: 0.6 })),
    ...stores.map((s): SitemapEntry => ({ url: `${siteUrl}/stores/${encodeURIComponent(s.slug)}`, lastModified: s.updated_at, changeFrequency: "daily", priority: 0.6 })),
    ...listings.map((l): SitemapEntry => ({
      url: `${siteUrl}/lot/${l.id}`, lastModified: l.updated_at, changeFrequency: l.status === "sold" ? "monthly" : "hourly", priority: l.status === "sold" ? 0.4 : 0.8,
      ...(l.cover_path ? { images: [abs(photoUrl(l.cover_path))] } : {}),
    })),
  ];
}

/** The dealer directory's pages (migration 110), the new website's: the directory and its categories, and each state,
 *  suburb and kind of dealer with a store on show there. */
export function directorySitemap(rows: SitemapRows, siteUrl: string): SitemapEntry[] {
  return ["/dealers", "/dealers/all-categories", ...directoryPaths(rows?.directory)]
    .map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "daily", priority: p === "/dealers" ? 0.6 : 0.5 }));
}

/** The new website's own pages that the first one hasn't got and that are always there. */
export function newSitemap(siteUrl: string): SitemapEntry[] {
  return ["/accessibility"].map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "monthly", priority: 0.3 }));
}

/** The new website's pages beside a vehicle (migrations 160 and 161), while each is on (GET /api/app/config's vehicle and
 *  value): buying a history report, booking an inspection, finding a mechanic, and Value my car once it can price enough.
 *  Off, each is left out. */
export function vehicleSitemap(v: { report?: number | null; inspections?: boolean; mechanics?: boolean; value?: boolean } | null | undefined, siteUrl: string): SitemapEntry[] {
  return [...(v?.report != null ? ["/history-report"] : []), ...(v?.inspections ? ["/inspections"] : []), ...(v?.mechanics ? ["/mechanics"] : []), ...(v?.value ? ["/value-my-car"] : [])]
    .map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "daily", priority: 0.5 }));
}

/** Reviews & advice and the New Car Showroom (migration 168), the new website's: each only while there's something in it. */
export function readingSitemap(rows: SitemapRows, siteUrl: string): SitemapEntry[] {
  const sections = Array.isArray(rows?.reading?.sections) ? rows.reading.sections : [];
  const models = Array.isArray(rows?.showroom) ? rows.showroom : null;
  const makes = [...new Set((models ?? []).map((m) => m.split("/")[0]))];
  return [
    ...(sections.length ? [READING, ...sections.map(sectionHref)] : []).map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "weekly", priority: 0.6 })),
    ...(rows?.reading?.articles ?? []).map((a): SitemapEntry => ({ url: `${siteUrl}${articleHref(a)}`, lastModified: a.at, changeFrequency: "monthly", priority: 0.6 })),
    ...(models ? [SHOWROOM, ...makes.map((m) => `${SHOWROOM}/${m}`), ...models.map((m) => `${SHOWROOM}/${m}`)] : []).map((p): SitemapEntry => ({ url: `${siteUrl}${p}`, changeFrequency: "daily", priority: 0.6 })),
  ];
}

const xml = (s: string) => s.replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&apos;", '"': "&quot;" })[c] as string);
/** A time as the sitemap writes it ("" when it isn't one). */
const iso = (v: string) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "" : d.toISOString(); };

/** The sitemap as XML, with each listing's photo (Google's image extension). */
export function sitemapXml(entries: SitemapEntry[]): string {
  const urls = entries.map((e) => [
    "<url>", `<loc>${xml(e.url)}</loc>`,
    e.lastModified && iso(e.lastModified) ? `<lastmod>${iso(e.lastModified)}</lastmod>` : "",
    `<changefreq>${e.changeFrequency}</changefreq>`, `<priority>${e.priority}</priority>`,
    ...(e.images || []).map((i) => `<image:image><image:loc>${xml(i)}</image:loc></image:image>`),
    "</url>",
  ].join(""));
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls, "</urlset>", ""].join("\n");
}
