// What a listing's card needs to know about it, and nothing more: the cards in search results, on the home page, a store's
// page, "Other listings you might like" and the rest of the lists people look through. A listing has about 180 columns; a
// page of 48 results that carried all of them for each was 237 KB to read, send and take apart, and most of it was never
// looked at. The API reads and sends these alone (shared.json "listCards", its ListCard), the website's lists are typed by them
// (so a card that asks for anything else doesn't compile), and unit test `cardfields` holds both apps' cards to them.
// Pages that need the whole listing (its own page, Compare, the watchlist, My listings) still get it. Imports only types.
import type { Lot } from "./types";

export const CARD_FIELDS = [
  "id", "title", "status", "category", "kind", "vehicle_type", "backdrop", "suburb", "state", "postcode", "cover_path",
  // what it is
  "year", "make", "model", "variant", "condition", "odometer", "hours", "transmission", "fuel", "engine_cc", "lams", "berths", "length_m", "gvm_kg", "registration",
  // how it's sold, and for how much
  "method", "seller_type", "current_bid", "start_price", "buy_now_price", "bid_count", "has_reserve", "reserve_met", "sold_price", "sold_via",
  "asking_price", "price_type", "near_offer", "was_price", "sale_ends_at", "takes_offers", "show_phone", "quantity", "quantity_sold",
  // when
  "starts_at", "ends_at", "published_at",
  // what its seller chose for it
  "package", "boosted", "highlighted", "card_subtitle", "subtitle",
  // a part's shipping, worked out for where the buyer is
  "pickup", "shipping", "ship_free", "ship_arrange", "ship_handling", "ship_times",
  // which copy of it this is (migration 152)
  "rev",
] as const satisfies readonly (keyof Lot)[];

/** A listing in a list: what its card shows, with what the API adds (its cover's address, its business's store, its 360° tag, how far away it is). */
export type ListLot = Pick<Lot, (typeof CARD_FIELDS)[number] | "store" | "spin" | "distance"> & { cover_url?: string | null; more?: (string | null)[] | null };
