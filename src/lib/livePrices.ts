// Live prices (build 25): a screen that's showing a listing asks what's newer than what it has, and is kept waiting until there's
// something, so a bid is on it as soon as it's made (GET /api/live: the API's LiveEndpoints and LiveHub). Everyone looking at the
// same thing asks for the same address, so the edge asks us once for all of them: that's why a listing's own page follows it
// alone, and why the numbers are always in order. When it can't be told it looks for itself every few seconds, as it always did.
// The website's side is web/src/app/core/live.ts; the apps' are the kits' LivePrices (shared.json "live", held by app.json's
// cases). Pure: tests/unit/liveprices.test.mjs.
import type { LotStatus } from "./types";

export const LIVE = {
  /** the most listings followed in one go (the API's LiveEndpoints.Most) */
  most: 60,
  /** an answer that hasn't come in this long (seconds) isn't coming: we answer within twenty, whether or not anything's happened */
  wait: 26,
  /** at least this long (seconds) from one answer to asking again: a price going up ten times a second is shown twice a second */
  gap: 0.5,
  /** looking for itself: every `close` seconds for one that closes within `near`, else every `else` */
  near: 120, close: 2, else: 5,
  /** and it asks to be told again after so many seconds, the last of these over and over */
  again: [2, 5, 15, 30],
  /** in a list, a listing's followed once it closes within this many minutes: that's when prices move */
  soon: 60,
} as const;

/** What a screen shows of a listing that changes as people bid (the database's lot_live_doc()). Who's in front, and who won, are the
 *  made-up names the bid history has for them: never an account number, which would be the same on every listing. */
export const LIVE_FIELDS = [
  "status", "current_bid", "start_price", "bid_count", "ends_at", "reserve_met", "reserve_near", "has_reserve", "leader", "winner", "decision_by", "sold_price", "sold_via",
  "buy_now_price", "quantity", "quantity_sold", "rev",
] as const;
export type LiveField = (typeof LIVE_FIELDS)[number];

/** One of a listing's last bids, as anyone sees it. */
export interface LiveBid { amount: number; created_at: string; is_auto: boolean; bidder_mask: string }
export interface LiveDoc {
  id: number; rev: number; status: LotStatus; current_bid: number; start_price: number; bid_count: number; ends_at: string | null;
  reserve_met: boolean; reserve_near: boolean; has_reserve: boolean; leader: string | null; winner: string | null; decision_by: string | null;
  sold_price: number | null; sold_via: string | null; buy_now_price: number | null; quantity: number; quantity_sold: number;
  /** its last ten, newest first: on its own page */
  bids?: LiveBid[];
}

/** Only what changes, of whatever an answer said about a listing. */
export function livePick<T extends object>(from: T): Pick<T, Extract<keyof T, LiveField>> {
  const out: Record<string, unknown> = {};
  for (const k of LIVE_FIELDS) if ((from as Record<string, unknown>)[k] !== undefined) out[k] = (from as Record<string, unknown>)[k];
  return out as Pick<T, Extract<keyof T, LiveField>>;
}

/** What following needs to know of a listing. */
export interface Followable { id: number; rev?: number | null; status: string; method?: string | null; ends_at?: string | null }

/** Whether a listing's price can still change by itself: it's for sale, by bids or one after another. (An asking price doesn't.) Followed until its result's in, not just until its time's up. */
export const canMove = (l: Followable): boolean => l.status === "live" && l.method !== "classified";

/**
 * Which of a screen's listings it follows: all of them that can move (a member's own lists), or in a list anybody has, the ones closing
 * within the hour; the soonest first when there are more than can be asked about at once, and always in the order of their numbers.
 */
export function toFollow<T extends Followable>(list: readonly T[], now: number, own: boolean): T[] {
  const ends = (l: T) => (l.ends_at ? Date.parse(l.ends_at) : Infinity);
  const seen = new Set<number>();
  return list
    .filter((l) => canMove(l) && (own || ends(l) - now < LIVE.soon * 60_000) && !seen.has(l.id) && !!seen.add(l.id))
    .sort((a, b) => (ends(a) === ends(b) ? a.id - b.id : ends(a) - ends(b)))
    .slice(0, LIVE.most)
    .sort((a, b) => a.id - b.id);
}

/** The address that's asked for: each listing's number and the copy the screen has. `bids`: with its last ten; `extra`: something a page can do without, the first to go when we're full. */
export const liveAddress = (list: readonly { id: number; rev?: number | null }[], o: { bids?: boolean; extra?: boolean } = {}): string =>
  `/api/live?l=${[...list].sort((a, b) => a.id - b.id).map((l) => `${l.id}.${Math.max(0, Math.trunc(Number(l.rev) || 0))}`).join(",")}${o.bids ? "&h=1" : ""}${o.extra ? "&x=1" : ""}`;

/** The same question answered at once, by the API itself: what a screen asks every few seconds while it can't be told. */
export const lookAddress = (list: readonly { id: number; rev?: number | null }[], o: { bids?: boolean } = {}): string => liveAddress(list, { bids: o.bids }).replace("/api/live", "/api/lots/live");

/** How long until it asks to be told again, after `tries` that didn't get anywhere (seconds; `random`, 0 to 1, so a crowd doesn't all come back at once). */
export const askAgainIn = (tries: number, random: number): number => LIVE.again[Math.min(Math.max(1, tries), LIVE.again.length) - 1] * (0.75 + random / 2);

/** And how long until it next looks for itself meanwhile (seconds), by what's closing soonest. */
export const lookAgainIn = (list: readonly Followable[], now: number): number =>
  list.some((l) => l.ends_at && Date.parse(l.ends_at) - now < LIVE.near * 1000) ? LIVE.close : LIVE.else;

/**
 * Whether it looks for itself as well (every `else` seconds) while it waits to be told: in an auction's last two minutes, since a live
 * service that's stuck, or a connection that's gone without a word, can't say that it is; and once it couldn't be told, until it has been again (`tries`).
 */
export const lookAsWell = (list: readonly Followable[], now: number, tries: number): boolean => tries > 0 || lookAgainIn(list, now) <= LIVE.close;

/** How many of its last bids come with a listing (lot_live_doc()). */
const LAST = 10;
/** A listing's bids as they are now: the last ten, as we're told them, then the older ones the screen already has. */
export const bidsNow = <T extends { created_at: string }>(last: readonly T[], had: readonly T[]): T[] =>
  last.length < LAST ? [...last] : [...last, ...had.filter((b) => Date.parse(b.created_at) < Date.parse(last[last.length - 1].created_at))];

/** Whether the member's the one in front, or the one it went to, by the name their own bids go by on it (`mask`). */
export const isLeading = (l: { leader?: string | null; mask?: string | null }): boolean => !!l.mask && l.leader === l.mask;
export const isWinner = (l: { winner?: string | null; mask?: string | null; invoice_id?: string | null }): boolean => !!l.invoice_id || (!!l.mask && l.winner === l.mask);
