// The weekly email's words: its title and body, in the marketplace's words or the agent model's. Pure, so the API
// (Words/NewsletterWords.cs, which sends the marketplace's) is held to them by exported cases. src/lib/newsletter.ts
// picks the listings and queues it. Prices: the agent model's show the all-in amount next to the current bid, as on
// the site; the marketplace has no buyer fees, so its price is what the buyer pays.
import { money } from "./format.ts";
import { lotFees, priceBreakdown } from "./fees.ts";
import { closeLabel } from "./listingPlans.ts";
import { NO_BUYER_FEES } from "./marketplace.ts";
import { PRICE_WAYS, askingText, askingView } from "./priceWays.ts";
import type { Fees, Lot } from "./types.ts";

const brisbane = (d: Date) => new Date(d.toLocaleString("en-US", { timeZone: "Australia/Brisbane" }));

/** The Monday of this week in Brisbane, e.g. "2026-10-05". One newsletter per week. */
export function weekTag(d = new Date()) {
  const b = brisbane(d);
  const m = new Date(b.getFullYear(), b.getMonth(), b.getDate() - ((b.getDay() + 6) % 7));
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}-${String(m.getDate()).padStart(2, "0")}`;
}

/** What a listing needs for the email. */
export type NewsletterLot = Pick<Lot, "id" | "title" | "suburb" | "state" | "current_bid" | "start_price" | "bid_count" | "buy_now_price" | "ends_at"> & Partial<Lot>;

const ends = (s: string | null) => s ? new Date(s).toLocaleString("en-AU", { timeZone: "Australia/Brisbane", weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
const place = (l: NewsletterLot) => `${l.suburb ? `${l.suburb}, ` : ""}${l.state || ""}`;
const priceOf = (l: NewsletterLot) => Math.max(l.current_bid || 0, l.start_price || 0);

// the agent model's: the current bid and its all-in amount, ending on Brisbane's clock
const agentLine = (l: NewsletterLot, fees: Fees, siteUrl: string) =>
  `${l.title} · ${place(l)} · ${l.bid_count ? "current bid" : "bids from"} ${money(priceOf(l))} (${money(priceBreakdown(priceOf(l), lotFees(fees, l as Lot)).total, true)} all-in) · ends ${ends(l.ends_at)}\n${siteUrl}/lot/${l.id}`;

// the marketplace's: where it is, the current bid or the starting price, Buy Now if there is one, and when it closes on
// the listing's own clock (anything it doesn't have is left out); an asking price (migration 64) as just that
const marketLine = (l: NewsletterLot, siteUrl: string) => (l.method === "classified" ? [
  l.title, [l.suburb, l.state].filter(Boolean).join(", "), askingView(l).poa ? PRICE_WAYS.poa.toLowerCase() : `asking price ${askingText(l, true)}`,
] : [
  l.title, [l.suburb, l.state].filter(Boolean).join(", "), `${l.bid_count ? "current bid" : "starting price"} ${money(priceOf(l))}`,
  l.buy_now_price ? `Buy Now ${money(l.buy_now_price)}` : "", l.ends_at ? `closes ${closeLabel(l.ends_at, l.state)}` : "",
]).filter(Boolean).join(" · ") + `\n${siteUrl}/lot/${l.id}`;

/** The subject: how many are new this week, or what's closing soon when nothing is. */
export const newsletterTitle = (fresh: number, market: boolean) => fresh
  ? `This week at Tyrebiter: ${fresh} new ${market ? "listing" : "vehicle"}${fresh === 1 ? "" : "s"}`
  : market ? "Closing soon at Tyrebiter" : "Ending soon at Tyrebiter";

/** The email: new this week, then closing soon (the sender adds our details and the unsubscribe link). */
export function newsletterBody(fresh: NewsletterLot[], ending: NewsletterLot[], o: { fees: Fees; siteUrl: string; market: boolean }) {
  const line = (l: NewsletterLot) => (o.market ? marketLine(l, o.siteUrl) : agentLine(l, o.fees, o.siteUrl));
  const parts: string[] = [];
  if (fresh.length) parts.push(`New this week\n\n${fresh.map(line).join("\n\n")}`);
  if (ending.length) parts.push(`${o.market ? "Closing soon" : "Ending soon"}\n\n${ending.map(line).join("\n\n")}`);
  parts.push(o.market
    ? `${NO_BUYER_FEES} You pay the seller directly, and Tyrebiter never asks you to pay us for someone's item.`
    : "All-in prices include the buyer's premium and the GST on it at the current bid. Every truck's listing is checked against the owner's photos, video and the records before it goes live, and every listing shows what we checked.");
  return parts.join("\n\n");
}
