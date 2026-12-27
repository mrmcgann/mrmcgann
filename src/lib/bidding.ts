// Bidding, both ways (migration 154; register section 103), pure: no Next, Angular or Node imports.
//   * An auto-bid is the most a member would pay: we bid for them, a step at a time, only as far as it takes to keep them
//     in front. It has no limit, and they can raise or lower it while they lead.
//   * A plain bid goes in in full, whatever anyone else has bid, so it's held back: never more than ten times the price now
//     (bidLimit()), never at or above a Buy Now price that's still there (they can have it now for that), and never from the member who's in front (they'd
//     only be raising their own price), but to meet a reserve.
// The rules are the database's (place_bid()), which refuses the same in the same words (BIDDING.problems, as bid_rule:);
// this works out what a bid box shows and says before anything's sent: the new website's listing and watchlist, and both
// apps, which carry the same sentences (shared.json "buy" → "bidding") and are held to these answers by app.json's cases.
// The first website and the first app only set maximums (buyWords.ts), which the API still takes as auto-bids.
import { bidLimit, money } from "./format.ts";
import { nextBid } from "./live.ts";
import { BID_WORDS, LATE_BID_LINE, RESERVE_BID } from "./buyWords.ts";

export const BIDDING = {
  /** the amount: a bid, or the most they'd pay */
  amount: "Your bid",
  amountAuto: "Your maximum bid",
  /** the switch between the two, off until it's turned on */
  auto: "Auto-bid",
  autoLine: "We bid for you, up to the most you'd pay.",
  // under the amount
  minimum: "Minimum {next}.",
  hint: "All of your bid goes in. The most you can bid right now is {most}.",
  hintBuyNow: "All of your bid goes in. Buy Now is {price}, so bid less than that.",
  hintAuto: "We bid for you, one step at a time, only as far as it takes to keep you in front.",
  hintReserve: RESERVE_BID,
  hintChange: "You can raise it, or lower it to your bid of {bid}.",
  late: LATE_BID_LINE,
  // over the amount, while they're in front
  front: "You're in front. To stay there, set an auto-bid.",
  frontAuto: "You're in front, and we'll bid for you up to {max}.",
  frontReserve: "You're in front, but the reserve isn't met yet.",
  // the button
  place: "Place bid",
  set: "Set auto-bid",
  change: "Change auto-bid",
  // the member's own bid, beside the price and in the watchlist
  winning: "Winning",
  outbid: "Outbid",
  yours: "your bid {max}",
  yoursAuto: "your auto-bid {max}",
  // before it's placed
  check: "Confirm your bid of {amount}",
  checkAuto: "Confirm your auto-bid of up to {amount}",
  lead: "{name}. All of it goes in as your bid. If another bidder has a higher auto-bid, they stay in front.",
  leadAuto: "{name}. We'll bid for you, one step at a time, only as far as it takes to keep you in front, up to {amount}.",
  leadReserve: "{name}. The reserve isn't met yet. If {amount} is at or below it, your bid goes in at the full {amount}. If it's more, your bid goes to the reserve, and we bid for you from there, only as far as it takes to keep you in front.",
  spare: "The next bid is {next}, so that's {more} more than you need to bid. An auto-bid only goes as far as it takes.",
  makeAuto: "Make it an auto-bid",
  times: "That's {times}× the next bid of {next}. Tick to confirm {amount} is right.",
  big: "That's a big bid. Tick to confirm {amount} is right.",
  pay: "If you win, you pay the seller",
  payAuto: "If you win at your full maximum, you pay the seller",
  go: "Place bid of {amount}",
  goAuto: "Set auto-bid up to {amount}",
  // how it went
  leading: "You're the highest bidder at {bid}.",
  leadingAuto: "You're the highest bidder at {bid}. We'll bid for you up to {max}.",
  leadingAll: "You're the highest bidder at {bid}, your full maximum.",
  reserve: "The reserve isn't met yet.",
  extended: BID_WORDS.extended,
  higher: "Another bidder's auto-bid is higher, so they're in front at {bid}.",
  tied: "Another bidder set an auto-bid for the same amount before you, so they're in front at {bid}.",
  again: "Bid again, or set an auto-bid.",
  againAuto: "Try a higher maximum.",
  /** why a bid can't go in, before it's sent and (as bid_rule:) from the database */
  problems: {
    low: "Enter {next} or more.",
    high: "The most you can bid right now is {most}. To go higher, set an auto-bid.",
    buyNow: "Buy Now is {price}, so buy it now for that, or bid less.",
    /** (once the next bid is what Buy Now asks, or more) */
    buyNowOnly: "Buy Now is {price}, so buy it now for that.",
    front: "You're already in front. To stay there, set an auto-bid.",
    same: "Your bid goes up to {max} already. Enter a different amount to change it.",
    under: "You've bid {bid} already, so your maximum can't be lower than that.",
  },
} as const;

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (blank: string, key: string) => (Object.hasOwn(values, key) ? values[key] : blank));

/** A listing, and the member's side of it. */
export interface BidSide {
  /** the current bid (0 before anyone bids), how many bids there are, and the starting price */
  bid: number; bids: number; start: number;
  /** bidding still has a reserve to meet (reserveOpen()) */
  reserve: boolean;
  /** the Buy Now price, while they could still have it for that */
  buyNow: number | null;
  /** whether they're in front; the most they've bid, or will; and whether that's an auto-bid (my_lot_state()'s my_auto) */
  leading: boolean; max: number | null; auto: boolean;
}

/** The least the next bid can be. */
export const bidNext = (s: BidSide) => nextBid({ current_bid: s.bid, bid_count: s.bids, start_price: s.start });
/** The most a plain bid can be, at the price now. */
export const bidMost = (s: BidSide) => bidLimit(s.bids ? s.bid : Math.max(s.start, s.bid));
/** Whether there's an auto-bid in front with some to go. */
const going = (s: BidSide): s is BidSide & { max: number } => s.leading && s.auto && s.max != null && s.max > s.bid;
/** Whether a plain bid could go in: not from the member who's in front, but to meet a reserve. */
export const bidEither = (s: BidSide) => !s.leading || s.reserve;
/** Whether the next bid is what Buy Now asks or more, so there's no plain bid to make: they can have it now for that. */
const buyNowOnly = (s: BidSide): s is BidSide & { buyNow: number } => !!s.buyNow && bidNext(s) >= s.buyNow;
/** Whether it's an auto-bid: as they've set the switch, else as their last was; always for one who's in front. */
export const bidAuto = (s: BidSide, picked: boolean | null) => !bidEither(s) || (picked ?? (s.max != null && s.auto));
/** What the amount starts at: the next bid, or the auto-bid they have to change. */
export const bidStart = (s: BidSide, auto: boolean) => (auto && going(s) ? s.max : bidNext(s));
/** The least the amount can be. */
export const bidLeast = (s: BidSide, auto: boolean) => (auto && s.leading ? s.bid : bidNext(s));

/** Why that amount can't go in, or null. */
export function bidProblem(s: BidSide, amount: number, auto: boolean): string | null {
  const p = BIDDING.problems;
  if (auto && s.leading) return amount === s.max ? fill(p.same, { max: money(amount) }) : amount < s.bid ? fill(p.under, { bid: money(s.bid) }) : null;
  if (!auto && !bidEither(s)) return p.front;
  if (!auto && buyNowOnly(s)) return fill(p.buyNowOnly, { price: money(s.buyNow) });
  if (!(amount >= bidNext(s))) return fill(p.low, { next: money(bidNext(s)) });
  if (auto) return null;
  if (amount > bidMost(s)) return fill(p.high, { most: money(bidMost(s)) });
  return s.buyNow && amount >= s.buyNow ? fill(p.buyNow, { price: money(s.buyNow) }) : null;
}

/** Over the amount, for the member who's in front; else null. */
export const bidFront = (s: BidSide): string | null =>
  !s.leading ? null : going(s) ? fill(BIDDING.frontAuto, { max: money(s.max) }) : s.reserve ? BIDDING.frontReserve : BIDDING.front;
/** Under the amount: what it can be and what it does. */
export function bidHint(s: BidSide, auto: boolean): string {
  if (auto && going(s)) return `${fill(BIDDING.hintChange, { bid: money(s.bid) })} ${BIDDING.late}`;
  if (!auto && buyNowOnly(s)) return fill(BIDDING.problems.buyNowOnly, { price: money(s.buyNow) });
  const does = auto ? (s.reserve ? BIDDING.hintReserve : BIDDING.hintAuto)
    : s.buyNow && s.buyNow <= bidMost(s) ? fill(BIDDING.hintBuyNow, { price: money(s.buyNow) }) : fill(BIDDING.hint, { most: money(bidMost(s)) });
  // in front, any amount above their own bid will do
  return `${auto && s.leading ? "" : `${fill(BIDDING.minimum, { next: money(bidNext(s)) })} `}${does} ${BIDDING.late}`;
}
export const bidButton = (s: BidSide, auto: boolean) => (!auto ? BIDDING.place : going(s) ? BIDDING.change : BIDDING.set);
/** The member's own bid: "your bid $505", "your auto-bid $1,000". */
export const bidYours = (max: number, auto: boolean) => fill(auto ? BIDDING.yoursAuto : BIDDING.yours, { max: money(max) });
/** Beside the price: "Winning · your auto-bid $1,000"; null for a member who hasn't bid. */
export const bidTag = (s: BidSide) => (s.max == null ? null : `${s.leading ? BIDDING.winning : BIDDING.outbid} · ${bidYours(s.max, s.auto)}`);

/** An amount this far above the next bid needs a second tick (a finger that slipped): a plain bid sooner, as all of it goes in. */
export const bidBig = (next: number, amount: number, auto: boolean) => amount >= 50_000 || (amount > next * 2 && amount - next >= (auto ? 2_000 : 50));

/** The step before anything's placed. */
export interface BidCheck {
  title: string; lead: string; pay: string; go: string;
  /** a plain bid above the next one: what an auto-bid would do instead */
  spare: string | null;
  /** the second tick's words, when it needs one */
  sure: string | null;
}
export function bidCheck(s: BidSide, name: string, amount: number, auto: boolean): BidCheck {
  const next = bidNext(s), of = { name, amount: money(amount), next: money(next) };
  return {
    title: fill(auto ? BIDDING.checkAuto : BIDDING.check, of),
    lead: fill(!auto ? BIDDING.lead : s.reserve ? BIDDING.leadReserve : BIDDING.leadAuto, of),
    pay: auto ? BIDDING.payAuto : BIDDING.pay,
    go: fill(auto ? BIDDING.goAuto : BIDDING.go, of),
    // (below a reserve an auto-bid goes in in full too, up to it)
    spare: !auto && !s.reserve && amount > next ? fill(BIDDING.spare, { ...of, more: money(amount - next) }) : null,
    sure: !bidBig(next, amount, auto) ? null : amount >= next * 2 ? fill(BIDDING.times, { ...of, times: Math.floor(amount / next).toLocaleString("en-AU") }) : fill(BIDDING.big, of),
  };
}

/** How it went (place_bid()'s answer): in front or not, how far we'll go for them, the reserve, and a close that's moved. */
export interface BidDone { status: string; current_bid: number; max: number; auto: boolean; extended?: boolean; reserve_met?: boolean }
export function bidDone(d: BidDone): { ok: boolean; text: string } {
  const at = { bid: money(d.current_bid), max: money(d.max) }, all = d.current_bid >= d.max;
  if (d.status !== "leading") return { ok: false, text: `${fill(d.current_bid === d.max ? BIDDING.tied : BIDDING.higher, at)} ${d.auto ? BIDDING.againAuto : BIDDING.again}` };
  return { ok: true, text: [fill(!d.auto ? BIDDING.leading : all ? BIDDING.leadingAll : BIDDING.leadingAuto, at),
    d.reserve_met === false ? BIDDING.reserve : "", d.extended ? BIDDING.extended : ""].filter(Boolean).join(" ") };
}
