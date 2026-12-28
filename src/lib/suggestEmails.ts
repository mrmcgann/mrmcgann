// Listings you might like by email (migration 135; register section 84), the way the reference site sends its active buyers
// vehicle recommendation emails: similar listings in the same locations as what they've been looking at. Ours goes only
// to members who tick for it (the Spam Act's express consent), at most once a week (Saturday from 9 am on their own
// clock), with up to 6 listings new since the last one. Nobody pays to be in it, but for its first place: a business whose
// dealer package includes the reference site's paid first place (Premium and Ultimate, migration 148) has its most alike
// listing among the member's own matches shown first, marked Sponsored, and the email says so. The API's clock sends it
// (Services/SuggestEmails.cs; its words are Words/SuggestEmails.cs, held to these by exported cases), and the outbox's
// sender adds the cards, our name, ABN and address, and the one-click unsubscribe (src/lib/outboxWords.ts: OPTIONAL).
// Pure, so the API reads these through shared.json ("suggestEmail").
import { moneyAuto as money } from "./format.ts";
import { closeLabel } from "./listingPlans.ts";
import { PRICE_WAYS } from "./priceWays.ts";

/** suggest_email_limits() in migration 135: how many listings an email holds and the fewest worth sending, how many days
 *  back a listing counts as new, how recently a member must have looked at, watched or bid on something (days), the day
 *  (ISO: 6 is Saturday) and the hour on their own clock it goes from, the hours a listing must still have to run, and how
 *  long a deleted account's consent record is kept (days). */
export const SUGGEST_EMAIL_LIMITS = { items: 6, least: 3, fresh: 7, active: 30, weekday: 6, hour: 9, closing: 12, keep: 730 } as const;

/** The email's words. The cards go after the first paragraph (mailFor()), and the sender adds our details and the link
 *  to stop them. */
export const SUGGEST_EMAIL = {
  /** the subject: "Listings you might like: 2017 Ford Ranger XLT and 5 more" */
  title: "Listings you might like: {first} and {more} more",
  titleOne: "A listing you might like: {first}",
  lede: "New on Tyrebiter this week, picked for you from the listings you've looked at, watched and bid on, and your saved searches.",
  paid: "Nobody paid to be in this email.",
  /** with a business's listing first (paid first place, migration 148) */
  sponsored: "The first listing is from a business that pays to be shown first when one of its listings matches what you've been looking at, and it's marked Sponsored. Nobody paid for the rest.",
  /** that listing's mark on its card */
  tag: "Sponsored",
  why: "You're getting this because you asked for it. To stop it, turn off \u201cListings you might like\u201d in your alert settings, or use the unsubscribe link below.",
  /** the email's button, to the home page's row */
  button: "See more you might like",
} as const;

/** A listing as suggest_email_pick() hands it over. */
export interface SuggestEmailLot {
  id: number;
  title: string;
  suburb?: string | null;
  state?: string | null;
  method?: string | null;
  current_bid?: number | null;
  start_price?: number | null;
  bid_count?: number | null;
  buy_now_price?: number | null;
  asking_price?: number | null;
  near_offer?: boolean | null;
  was_price?: number | null;
  quantity?: number | null;
  ends_at?: string | null;
  photo?: string | null;
  /** the first place, a business's (migration 148), and its store */
  sponsored?: boolean | null;
  store?: number | null;
}

/** A card as the email shows it (MailCard in src/lib/outboxWords.ts): its page, picture, title and line, and the first
 *  place's mark. */
export interface SuggestEmailCard { href: string; img: string | null; title: string; line: string; tag?: string }

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] : m));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The subject: the first listing's title and how many more (never the business's in the first place, when there's
 *  another). */
export function suggestEmailTitle(lots: Pick<SuggestEmailLot, "title" | "sponsored">[]): string {
  const first = text((lots.find((l) => l.sponsored !== true) ?? lots[0])?.title);
  const more = lots.length - 1;
  return more > 0 ? fill(SUGGEST_EMAIL.title, { first, more: String(more) }) : fill(SUGGEST_EMAIL.titleOne, { first });
}

/** A listing's line under its title: where it is, then its price the way its listing sells it (an auction's current bid
 *  or starting price, its Buy Now and when it closes on its own clock; an asking price, or near offer, and what it was;
 *  a Buy Now price, each when there are several). */
export function suggestEmailLine(l: SuggestEmailLot): string {
  const place = [text(l.suburb), text(l.state)].filter(Boolean).join(", ");
  let price: string[];
  if (l.method === "classified") {
    const ask = num(l.asking_price) || num(l.start_price);
    // none: its price is on application (migration 164)
    price = [ask <= 0 ? PRICE_WAYS.poa.toLowerCase() : `asking price ${money(ask)}${l.near_offer === true ? " or near offer" : ""}${num(l.was_price) > ask ? ` (was ${money(num(l.was_price))})` : ""}`];
  } else if (l.method === "buynow") {
    price = [`Buy Now ${money(num(l.buy_now_price))}${num(l.quantity) > 1 ? " each" : ""}`];
  } else {
    price = [
      `${num(l.bid_count) > 0 ? "current bid" : "starting price"} ${money(Math.max(num(l.current_bid), num(l.start_price)))}`,
      num(l.buy_now_price) > 0 ? `Buy Now ${money(num(l.buy_now_price))}` : "",
      text(l.ends_at) ? `closes ${closeLabel(text(l.ends_at), text(l.state) || null)}` : "",
    ];
  }
  return [place, ...price].filter(Boolean).join(" · ");
}

/** The email's words around its cards: what they are, that nobody paid to be in it (or that the first is a business's
 *  paid place, marked Sponsored), and why it came and how to stop it. */
export function suggestEmailBody(lots: Pick<SuggestEmailLot, "sponsored">[] = []): string {
  return [SUGGEST_EMAIL.lede, lots.some((l) => l.sponsored === true) ? SUGGEST_EMAIL.sponsored : SUGGEST_EMAIL.paid, SUGGEST_EMAIL.why].join("\n\n");
}

/** Its cards, in its order: each listing's page, its photo (only an https address), its title and its line, the first
 *  place marked Sponsored. */
export function suggestEmailCards(lots: SuggestEmailLot[]): SuggestEmailCard[] {
  return lots.map((l) => ({
    href: `/lot/${l.id}`,
    img: typeof l.photo === "string" && /^https:\/\/[^\s"'<>\\]+$/.test(l.photo) ? l.photo : null,
    title: text(l.title),
    line: suggestEmailLine(l),
    ...(l.sponsored === true ? { tag: SUGGEST_EMAIL.tag } : {}),
  }));
}
