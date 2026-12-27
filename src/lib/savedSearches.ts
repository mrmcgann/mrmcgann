// Saved searches that say how many listings are new (migration 153; register section 102), as the reference site's app counts the
// new listings on each of a member's saved searches since their last visit (its saved search counter, March 2025). Ours
// does on the website and in both apps: beside each one on the watchlist, the home page and Discover, and in its results,
// where the new ones are marked. A count is since they last opened that search (saved_search_seen()), worked out by the
// search's own rules (search_count_since(), or the search engine), so it's what its results show.
// "New listing", never "New" alone: the listing's new, not what's for sale (a used ute marked "New" would mislead: ACL
// ss 18 and 29(1)(c)).
// Pure: the website's words and rules, and both apps' through shared.json's words.saved (blanks in {braces}).

/** saved_search_limits() in migration 153: the most a count shows ("99+"), how long one visit to a search lasts, how far back a look is taken to be, and how many the home page shows. */
export const SAVED_SEARCH_LIMITS = { most: 99, gapMinutes: 30, graceSeconds: 90, home: 6 } as const;

export const SAVED_SEARCHES = {
  /** the home page's row and Discover's, for a member with any saved */
  title: "Your saved searches",
  lede: "With the new listings on each since you last looked.",
  all: "All your saved searches",
  /** beside its name */
  count: "{count} new",
  nothing: "Nothing new",
  /** under its name on the watchlist, and over its results */
  one: "1 new listing since you last looked.",
  some: "{count} new listings since you last looked.",
  none: "Nothing new since you last looked.",
  results: "Your saved search.",
  /** on a listing's card in its results */
  tag: "New listing",
  gone: "We couldn't find that saved search.",
  login: "Log in to see your saved searches.",
} as const;

/** A saved search as the API gives it (GET /api/saved-searches, and the watchlist's): new_count is null when it couldn't be counted just now. */
export interface SavedSearch {
  id: string;
  label: string;
  query: Record<string, string>;
  created_at?: string | null;
  new_count?: number | null;
}

const said = (n: number) => (n > SAVED_SEARCH_LIMITS.most ? `${SAVED_SEARCH_LIMITS.most}+` : String(n));

/** "3 new", "99+ new"; null when nothing is (or it couldn't be counted just now). */
export function newCount(n: number | null | undefined): string | null {
  return n && n > 0 ? SAVED_SEARCHES.count.replace("{count}", said(n)) : null;
}

/** "3 new listings since you last looked.", "Nothing new since you last looked."; null when it couldn't be counted just now. */
export function newLine(n: number | null | undefined): string | null {
  if (n == null) return null;
  if (n <= 0) return SAVED_SEARCHES.none;
  return n === 1 ? SAVED_SEARCHES.one : SAVED_SEARCHES.some.replace("{count}", said(n));
}

/** Whether a listing went live after they last looked: marked "New listing" in its results. */
export function isNew(published: string | null | undefined, since: string | null | undefined): boolean {
  const at = Date.parse(published || ""), from = Date.parse(since || "");
  return Number.isFinite(at) && Number.isFinite(from) && at > from;
}

/** The ones the home page shows: those with something new first, each lot in the order they're given (the newest saved first). */
export function savedFirst<T extends { new_count?: number | null }>(list: T[], most: number = SAVED_SEARCH_LIMITS.home): T[] {
  const some = (s: T) => (s.new_count ?? 0) > 0;
  return [...list.filter(some), ...list.filter((s) => !some(s))].slice(0, most);
}

/** The address's own word for which saved search its results are of (never sent with the search itself). */
export const SAVED_PARAM = "saved";

/** What opens a saved search: its filters, newest first while something's new, and which one it is. */
export function savedParams(s: { id: string; query?: Record<string, unknown> | null; new_count?: number | null }): Record<string, string> {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.query || {})) if (v != null && String(v) !== "") q[k] = String(v);
  if ((s.new_count ?? 0) > 0) q.sort = "newest";
  q[SAVED_PARAM] = s.id;
  return q;
}

/** The saved search an address names, if it's written as ours are. */
export function savedId(v: string | null | undefined): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v || "") ? (v as string).toLowerCase() : null;
}
