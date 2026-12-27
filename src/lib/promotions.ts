// Promotions for dealers (migration 148; register section 97): what the reference site's Premium and Ultimate dealer packages
// include beside its watchlist offers (our watchlist offers, migration 84):
//  - paid first place: a business's listing first in our weekly email of listings you might like, when it's one
//    of the member's own matches, marked Sponsored (the email's words are src/lib/suggestEmails.ts);
//  - emails about a dealer: an email about the business to members who watch one of its listings or look at it more than
//    three times, with its other listings, its own words and a link to its store page (these words).
// The business sees how many of each went out on its Offers page (PROMOTIONS_PAGE). Pure, so the API reads these through
// shared.json ("promotions"): its clock sends the emails (Services/DiscoverEmails.cs; its words Words/Promotions.cs, held
// to these by exported cases).
import { suggestEmailCards, type SuggestEmailCard, type SuggestEmailLot } from "./suggestEmails.ts";

/** promotion_levels() in migration 148: the dealer packages that include them. */
export const PROMOTION_LEVELS: readonly string[] = ["premium", "ultimate"];

/** promotion_limits() in migration 148: how deep into a member's matches the first place looks, the look that's "more
 *  than three times" (the 4th) and the minutes between looks that count, days between two emails about one business, at
 *  most a day and a week, minutes after the watch or the look before it goes, the hours on the member's clock it goes
 *  between (from, before until), how many of the business's other listings it shows and the fewest worth sending, days
 *  one waits before it's dropped, and days a record is kept. */
export const PROMOTION_LIMITS = { depth: 24, views: 4, gap: 30, storeDays: 30, perDay: 1, perWeek: 3, wait: 60, from: 9, until: 20, items: 4, fewest: 1, stale: 7, keep: 90 } as const;

/** The alert row that turns them off (MARKET_ALERT_ROWS in src/lib/alerts.ts, word for word). */
export const DISCOVER_ALERT = "Emails from businesses whose listings you watch or keep looking at";

/** The email's words. The cards (the business's other listings) go after the first paragraph, and the sender adds our
 *  details and the link to stop them (OPTIONAL in src/lib/outboxWords.ts). */
export const DISCOVER_EMAIL = {
  /** the subject: "Bree Motors has more like the 2019 Toyota Hilux SR5" */
  title: "{store} has more like the {title}",
  titleStore: "More from {store}",
  watch: "You're watching the {title} from {store}{place}. Here's what else they have for sale.",
  views: "You've looked at the {title} from {store}{place} a few times. Here's what else they have for sale.",
  store: "Here's what {store}{place} has for sale.",
  /** where the business is: " in Toowoomba, QLD" */
  place: " in {place}",
  /** the business's own tagline, from its store page */
  words: "In their own words: \u201c{tagline}\u201d",
  why: `You're getting this because you watched one of their listings or kept looking at it. To stop emails like this, turn off \u201c${DISCOVER_ALERT}\u201d in your alert settings, or use the unsubscribe link below.`,
  /** the email's button, to the business's store page */
  button: "See all their listings",
} as const;

/** One as discover_pick() hands it over. */
export interface DiscoverPick {
  why?: string | null;
  store?: { name?: string | null; slug?: string | null; suburb?: string | null; state?: string | null; tagline?: string | null } | null;
  lot?: { id?: number | null; title?: string | null } | null;
  /** who it's sent for (store_sender_line(), migration 104) */
  sender?: string | null;
  lots?: SuggestEmailLot[] | null;
}

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] : m));
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The subject: the business and the listing that started it. */
export function discoverEmailTitle(p: DiscoverPick): string {
  const store = text(p.store?.name);
  const title = text(p.lot?.title);
  return title ? fill(DISCOVER_EMAIL.title, { store, title }) : fill(DISCOVER_EMAIL.titleStore, { store });
}

/** Its words around the cards: why it came (the listing they watched or kept looking at), the business's own words,
 *  who it's sent for, and how to stop them. */
export function discoverEmailBody(p: DiscoverPick): string {
  const store = text(p.store?.name);
  const title = text(p.lot?.title);
  const where = [text(p.store?.suburb), text(p.store?.state)].filter(Boolean).join(", ");
  const place = where ? fill(DISCOVER_EMAIL.place, { place: where }) : "";
  const lede = !title ? fill(DISCOVER_EMAIL.store, { store, place })
    : fill(p.why === "views" ? DISCOVER_EMAIL.views : DISCOVER_EMAIL.watch, { title, store, place });
  const tagline = text(p.store?.tagline);
  return [lede, tagline ? fill(DISCOVER_EMAIL.words, { tagline }) : "", text(p.sender), DISCOVER_EMAIL.why].filter(Boolean).join("\n\n");
}

/** Its cards: the business's other listings, as the weekly email shows a listing. */
export function discoverEmailCards(p: DiscoverPick): SuggestEmailCard[] {
  return suggestEmailCards(Array.isArray(p.lots) ? p.lots : []);
}

/** The dealer's Offers page (both websites' dealer dashboard is the new website's): how many of each went out. */
export const PROMOTIONS_PAGE = {
  title: "Your other promotions",
  lede: "Included with Premium and Ultimate, beside watchlist offers.",
  firstTitle: "First in our weekly email",
  first: (n: number, days: number) =>
    `${n === 1 ? "1 weekly email" : `${n.toLocaleString("en-AU")} weekly emails`} of listings members might like had one of your listings first, in the last ${days} days.`,
  firstHow: "Members who ask for it get a weekly email of new listings like the ones they've looked at. When one of yours is among a member's matches, the most alike goes first, marked Sponsored.",
  discoverTitle: "Emails about your business",
  discover: (n: number, days: number) =>
    `${n === 1 ? "1 member" : `${n.toLocaleString("en-AU")} members`} who watched one of your listings or kept looking at it got an email about your business, in the last ${days} days.`,
  discoverHow: "When a member watches one of your listings, or looks at it more than three times, we email them about your business: your other listings and a link to your store page, signed with your business's name and ABN. At most one about you every 30 days each, and they can turn them off.",
  off: "These come with a Premium or Ultimate dealer package.",
} as const;

/** Dealer Ads on a business's Offers page (migration 149; register sections 98 and 107): what they are, booking them with
 *  our team (the reference site's are booked through its account managers), and those booked for it in the last year, from
 *  dealer_promotions()' `dealer_ads_campaigns`. Any business with its store on show can have them: no package needed. */
export type DealerAdsCampaign = { id: number; ref: string; spot: string; status: "booked" | "paused" | "cancelled"; starts_on: string; ends_on: string;
  views: number | null; shown: number; postcodes: number; remarket: boolean };
export const DEALER_ADS_PAGE = {
  title: "Dealer Ads",
  lede: (least: string, monthly: string) =>
    `Your own ads on our home page and in search results, shown to people in the postcodes you choose and to members who looked at your listings, or listings like them, in the last 30 days. From ${least} + GST, and at least ${monthly} + GST a month. Our team books them with you.`,
  book: "Ask us about Dealer Ads",
  none: "None booked yet.",
  /** who one's for, in a few words: "2 postcodes, and members who looked at your listings" */
  audience: (postcodes: number, remarket: boolean) => {
    const pcs = postcodes === 1 ? "1 postcode" : `${postcodes.toLocaleString("en-AU")} postcodes`;
    const looked = "members who looked at your listings, or listings like them";
    if (postcodes && remarket) return `${pcs}, and ${looked}`;
    if (postcodes) return pcs;
    return remarket ? looked[0].toUpperCase() + looked.slice(1) : "Everyone on the pages it's aimed at";
  },
  views: (shown: number, views: number | null) =>
    views ? `${shown.toLocaleString("en-AU")} of ${views.toLocaleString("en-AU")} views` : `${shown.toLocaleString("en-AU")} views`,
  reportNote: "Each one's report goes to the email it was booked with (yours, unless you asked us otherwise): log in with that email to see it under Advertising in My Tyrebiter. We never know or say who saw your ads.",
  report: "See your advertising",
} as const;
