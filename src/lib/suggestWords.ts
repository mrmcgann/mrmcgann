// Listings you might like (migration 134; register section 83), the way the reference site's home page has "Recommended for You":
// live listings like the ones a member looked at, watched and bid on, and their saved searches asked for, worked out each
// time from what's already kept (GET /api/suggestions), shown only to them and never paid for. Called "Listings you might
// like", never "recommended": paid placement, stores and ads aren't our recommendation (the terms), and nor are these.
// A listing's page has its own, the same for everyone: "Other listings you might like" (LOT_WORDS.similar), the same make
// and model first. Under APP 7 a member's are direct marketing, so a switch on Recently viewed turns them off. By email
// (migration 135: src/lib/suggestEmails.ts) they come only to members who tick for them, the Spam Act's express consent.
// Pure: the website's words, and both apps' through shared.json's words.suggest.

/** suggest_limits() in migration 134: how many the home page and Discover show, how many similar listings a listing carries, the most a member can ask for, and how many of their interests are looked at. */
export const SUGGEST_LIMITS = { home: 8, similar: 8, max: 24, seeds: 12 } as const;

/** The home page's row and Discover's, after the featured listings. */
export const SUGGESTIONS = {
  title: "Listings you might like",
  lede: "Picked for you from what you've looked at, watched and bid on, and your saved searches.",
  about: "About these",
} as const;

/** Its switch, on the Recently viewed page (#suggest) and screens. */
export const SUGGEST_SWITCH = {
  title: "Suggest listings I might like",
  hint: "We pick them from the listings you've looked at, watched and bid on, and your saved searches, and show them on our home page and in our apps. Only you see them, and nobody can pay to be in them.",
  off: "We're not suggesting listings to you. Turn it on to see them on our home page and in our apps.",
  /** under it while it's on (migration 135): the weekly email, only for those who tick it (the alert settings' row too) */
  email: "Email me new ones each week",
  emailHint: "Up to 6 new listings on Saturday mornings, never more than once a week; the first can be a business's paid place, marked Sponsored. Stop them here, or with the link in any of them.",
} as const;
