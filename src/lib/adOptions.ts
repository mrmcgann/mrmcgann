// Ads in the apps (migration 121; register section 69). The website's ad spots where they fit on a phone, the way Trade
// Me runs ads in its own apps (its media kit: a 300x250 "run of app" in search, listings, the watchlist and the home
// screen; its native ads fit every Trade Me platform, the app among them): the home spot on Discover, the search spot and
// a native ad among search results, the listing spot under a listing's questions (never on a dealer's branded listing)
// and the watchlist spot under the watchlist. What a spot shows is picked as the website picks it (adFor() in ads.ts):
// aimed only at what the page is about, never at the person looking.
// Apple's App Review Guideline 2.5.18 asks two things of an app with ads: that people can see what an ad was aimed at
// without leaving the app, and that they can report one that's inappropriate or not suitable for their age. So each ad
// has its options ("About this ad": why it's there, and reporting it), on the website too (its button beside each banner
// and native ad, web/src/app/shared/ad-about.ts), and a report goes to our team's queue (ad_complain(), the queue's kind
// "adcomplaint"), where our team says it looks fine or takes it down.
// Pure: the API, the website and the tests share it, and both apps hold their own copies to it by app.json's cases.
import type { AdAim, AdBuy } from "./ads.ts";
import { money } from "./format.ts";
import { CATEGORIES, STATE_NAMES } from "./vehicles.ts";

/** What's wrong with an ad, as someone reporting it says (the database's ad_complaint_reasons(), in the same order):
 *  Apple asks for inappropriate ads and ones not suitable for someone's age. */
export const AD_REPORT_REASONS: [string, string][] = [
  ["misleading", "It's misleading or looks like a scam"],
  ["offensive", "It's offensive or inappropriate"],
  ["age", "It isn't suitable for young people"],
  ["other", "Something else"],
];
export const AD_REPORT_KEYS = AD_REPORT_REASONS.map(([k]) => k);
/** The most a report's note can say (the database's own limit). */
export const AD_REPORT_NOTE_MAX = 500;

/** Each ad's options, in the apps and on the website: why it's there (what it was aimed at, and that nothing about the person chose it), and
 *  reporting it. `aimed` has its blank, {what}, filled by adAimWhat(). */
export const AD_OPTIONS = {
  /** the button on each ad, as a screen reader says it */
  button: "About this ad",
  title: "About this ad",
  whyTitle: "Why you're seeing it",
  ours: "It's one of our own ads, about Tyrebiter. We show our own when no business has booked this spot.",
  owned: "A business booked this spot with us, so everyone who opens this page sees their ad.",
  shared: "A business booked views in this spot with us. Their ad takes turns with others here.",
  aimed: "A business chose to show it on searches and listings for {what}.",
  never: "Nothing about you chooses the ads you see: not your account, where you are, or what you've looked at before. Only what's on the page does.",
  report: "Report this ad",
  reportLede: "Tell us what's wrong with it. Our team looks at every report, usually within a business day.",
  reasonsTitle: "What's wrong with it?",
  note: "Anything else we should know (optional)",
  send: "Send report",
  sending: "Sending…",
  sent: "Thanks for telling us. Our team will look at it, usually within a business day.",
  failed: "We couldn't send that. Check your connection and try again.",
  pick: "Choose what's wrong with it.",
  close: "Close",
};

/** The API's own refusal of a report (the database's are ad_complaint:<words>, passed through by errorWords). */
export const AD_REPORT_ERRORS = {
  many: "You've sent a few reports already. Try again in an hour.",
  bad: "Choose what's wrong with it.",
};

const nameOf = (key: string) => CATEGORIES.find((c) => c.key === key)?.label ?? key;
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
/** "a", "a and b", "a, b and c" (or "or"). */
const list = (xs: string[], last: string) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${last} ${xs[xs.length - 1]}`);

/** What a campaign bought by the thousand views is aimed at, as "Why you're seeing it" says it: "Boats & marine in
 *  Queensland, priced $20,000 to $50,000", "anything in Queensland or Victoria"; null when it isn't aimed at all. */
export function adAimWhat(aim: AdAim | null | undefined): string | null {
  if (!aim || typeof aim !== "object") return null;
  const cats = (Array.isArray(aim.cats) ? aim.cats : []).filter((c) => typeof c === "string").map(nameOf);
  const states = (Array.isArray(aim.states) ? aim.states : []).filter((s) => typeof s === "string").map((s) => STATE_NAMES[s.toUpperCase()] ?? s);
  const lo = num(aim.min), hi = num(aim.max);
  if (!cats.length && !states.length && lo === null && hi === null) return null;
  let what = cats.length ? list(cats, "and") : "anything";
  if (states.length) what += ` in ${list(states, "or")}`;
  if (lo !== null && hi !== null) what += `, priced ${money(lo)} to ${money(hi)}`;
  else if (lo !== null) what += `, priced from ${money(lo)}`;
  else if (hi !== null) what += `, priced up to ${money(hi)}`;
  return what;
}

/** Why an ad is there, in a sentence: one of ours; a spot a business booked by the day or the week (or before
 *  campaigns), seen by everyone on the page; views shared with other ads; or what a campaign was aimed at. */
export function adWhy(b: { kind: string; buy?: AdBuy | null; aim?: AdAim | null }): string {
  if (b.kind === "ours") return AD_OPTIONS.ours;
  if (b.buy === "views") {
    const what = adAimWhat(b.aim);
    return what ? AD_OPTIONS.aimed.replace("{what}", what) : AD_OPTIONS.shared;
  }
  return AD_OPTIONS.owned;
}

/** An ad among a list of results: after how many listings, which spot, and which of its banners (n). */
export type FeedAdSlot = { after: number; spot: "search" | "native"; n: number };

/** Where the ads go among a list of results in the apps, as the website's search page places them (FeedAd in
 *  web/src/app/shared/ad-slot.ts): one column of listings (a phone) gets the search spot's banner after the 4th and the
 *  10th listing and a native ad after the 7th; a grid of cards (a tablet) keeps them to whole rows, after the 6th, the
 *  12th and the 18th, each rounded up to a full row. Only between listings, never after the last. */
export function feedAdSlots(count: number, cols: number): FeedAdSlot[] {
  const c = Math.max(1, Math.floor(Number.isFinite(cols) ? cols : 1));
  const grid: FeedAdSlot[] = [{ after: 6, spot: "search", n: 0 }, { after: 12, spot: "native", n: 0 }, { after: 18, spot: "search", n: 1 }];
  const want: FeedAdSlot[] = c === 1
    ? [{ after: 4, spot: "search", n: 0 }, { after: 7, spot: "native", n: 0 }, { after: 10, spot: "search", n: 1 }]
    : grid.map((s) => ({ ...s, after: Math.ceil(s.after / c) * c }));
  const out: FeedAdSlot[] = [];
  for (const s of want) {
    let after = s.after;
    // two on the same row: the later one a row further down
    while (out.some((o) => o.after === after)) after += c;
    if (count > after) out.push({ ...s, after });
  }
  return out;
}
