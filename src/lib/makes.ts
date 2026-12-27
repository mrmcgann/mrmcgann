// The make and model pages (/makes, /makes/[make], /makes/[make]/[model]), both websites': a page's make and model from
// its address, the hub's makes by category, and when a page has something on it (live stock, or 3 or more sales in the
// sold window), the rule the pages and the sitemap share. Pure: no Next or Node imports.
import { CAT, MAKES, PARTS_CATEGORIES, canonicalMake, makesFor, modelsFor } from "./vehicles.ts";
import { MARKET_CATEGORIES } from "./marketplace.ts";
import { SOLD_WINDOW_DAYS, slugify } from "./seo.ts";

export const makeFromSlug = (s: string) => Object.keys(MAKES).find((m) => slugify(m) === s) || null;
export const modelFromSlug = (make: string, s: string) => modelsFor(make).find((m) => slugify(m) === s) || null;
export const makePath = (make: string, model?: string | null) => `/makes/${slugify(make)}${model ? `/${slugify(model)}` : ""}`;

/** A make's name with its model, as a page says it ("Toyota HiLux"). */
export const makeName = (make: string, model?: string | null) => (model ? `${make} ${model}` : make);

/** The hub's groups: each of the marketplace's categories that has makes, with them (utes and vans are kinds of car; parts and
 *  gear have what they suit or their own brands, never pages here). */
export function marketMakeGroups(): { key: string; label: string; makes: string[] }[] {
  const also: Record<string, string[]> = { cars: ["utes", "vans"] };
  return MARKET_CATEGORIES.filter((key) => !(PARTS_CATEGORIES as string[]).includes(key)).map((key) => {
    const makes = [...new Set([key, ...(also[key] || [])].flatMap((k) => makesFor(k)))].sort((a, b) => a.localeCompare(b));
    return { key, label: CAT[key]?.label || key, makes };
  }).filter((g) => g.makes.length > 0);
}

/** A page is for search engines while something's for sale on it, or 3 or more have sold there in the sold window. */
export function makeIndexable(live: number, sold: { status: string; sold_price?: number | null; ends_at?: string | null }[], now = Date.now()): boolean {
  const since = now - SOLD_WINDOW_DAYS * 86400000;
  return live > 0 || sold.filter((l) => l.status === "sold" && Number(l.sold_price) > 0 && (!l.ends_at || new Date(l.ends_at).getTime() >= since)).length >= 3;
}

/** The make and model pages worth listing in the sitemap, from its rows: open listings and sales by make and model. */
export function makeSitemapPaths(rows: { status: string; make?: string | null; model?: string | null; sold_price?: number | null }[]): string[] {
  const live = new Map<string, number>(), sold = new Map<string, number>();
  for (const l of rows) {
    const make = canonicalMake(l.make);
    if (!make) continue;
    const model = l.model ? modelsFor(make).find((m) => m.toLowerCase() === String(l.model).toLowerCase()) : null;
    if (l.status === "sold" && !(Number(l.sold_price) > 0)) continue;
    const target = l.status === "sold" ? sold : ["live", "offers", "referred"].includes(l.status) ? live : null;
    if (!target) continue;
    target.set(make, (target.get(make) || 0) + 1);
    if (model) target.set(`${make}|${model}`, (target.get(`${make}|${model}`) || 0) + 1);
  }
  const worth = (k: string) => (live.get(k) || 0) > 0 || (sold.get(k) || 0) >= 3;
  const keys = [...new Set([...live.keys(), ...sold.keys()])].filter(worth).sort();
  return keys.map((k) => { const [m, mo] = k.split("|"); return makePath(m, mo); });
}
