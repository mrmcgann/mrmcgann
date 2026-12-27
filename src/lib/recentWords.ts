// Recently viewed, the reference site's way (migration 122; register section 70). The reference site keeps the listings a member has looked
// at in its account pages (Buying, Recently viewed), with a switch, "Remember my recent listings", that forgets them all when
// it's turned off, and shows the latest on its home page under "Look again". Ours are kept for the member by the API
// (POST /api/lots/{id}/view keeps a logged-in member's look; GET and POST /api/recently-viewed), so they're the same on
// the website and in both apps. Never their own listings, a draft or one that's gone.
// Pure: the website's words, and both apps' through shared.json's words.recent (blanks in {braces}).

/** What's kept (the database's recently_viewed_max() and recently_viewed_days()), and how many the home page shows. */
export const RECENT_LIMITS = { max: 50, days: 90, home: 4 } as const;

/** The page (/account/recently-viewed, and My Tyrebiter's in both apps). */
export const RECENT_PAGE = {
  title: "Recently viewed",
  lede: "The listings you've looked at while logged in, newest first, the same on the website and in our apps. Your own listings aren't here.",
  keep: "We keep the last {max} you looked at, for {days} days.",
  remember: "Remember the listings I look at",
  rememberHint: "Turn it off and we forget them all, and keep no more until you turn it back on.",
  off: "We're not keeping the listings you look at. Turn it on to see them here.",
  offAsk: "Turn it off and forget every listing you've looked at? You can't undo this.",
  offYes: "Yes, turn it off",
  offNo: "Keep it on",
  empty: "Listings you look at while you're logged in show here.",
  browse: "Find something to look at",
  count: "{n} listings",
  countOne: "1 listing",
  clear: "Clear all",
  clearAsk: "Clear every listing from Recently viewed? You can't undo this.",
  clearYes: "Yes, clear them",
  clearNo: "Keep them",
  cleared: "They're cleared.",
  loading: "Loading…",
  failed: "We couldn't load the listings you've looked at. Try again.",
  again: "Try again",
  saveFailed: "That didn't work. Try again.",
} as const;

/** The home page's row (and the apps' Discover): the latest still for sale, as the reference site's home page has them. */
export const LOOK_AGAIN = {
  title: "Look again",
  all: "Everything you've looked at",
} as const;

/** "12 listings", "1 listing" */
export function recentCountLine(n: number): string {
  return n === 1 ? RECENT_PAGE.countOne : RECENT_PAGE.count.replace("{n}", String(n));
}

/** "We keep the last 50 you looked at, for 90 days." */
export function recentKeepLine(max: number = RECENT_LIMITS.max, days: number = RECENT_LIMITS.days): string {
  return RECENT_PAGE.keep.replace("{max}", String(max)).replace("{days}", String(days));
}
