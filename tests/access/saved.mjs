// The API's own answers, as both apps' tests keep them (tests/fixtures/api: what each is and where it came from is in its README), laid over the real
// API's for a few addresses: listings, purchases, sales and the rest in states it would take days of a real site to reach (one that's recorded as
// stolen, one that's been sent, a dispute that's been answered). Everything else is the real API's.
import fs from 'node:fs';
import { ROOT } from '../load/lib.mjs';

const DAY = 86_400_000;
const read = (name) => fs.readFileSync(`${ROOT}/tests/fixtures/api/${name}.json`, 'utf8');

/** Each time in it, this many days later. */
const later = (text, days) => text.replace(/"(\d{4}-\d\d-\d\dT[\d:.]+)(Z|[+-]\d\d:\d\d)"/g, (_, at, zone) => `"${new Date(Date.parse(at + zone) + days * DAY).toISOString()}"`);

/** A listing at an address of its own, with who's looking's side of it: auctions that have closed since they were saved close in a few days' time. */
function listing(at, name, mine) {
  let text = read(name);
  const was = JSON.parse(text).lot, left = (Date.parse(was.ends_at) - Date.now()) / DAY;
  if (left < 2) text = later(text, Math.ceil(3 - left));
  text = text.replaceAll(`"id": ${was.id},`, `"id": ${at},`).replaceAll(`"lot_id": ${was.id},`, `"lot_id": ${at},`);
  return { [`/api/lots/${at}`]: text, ...(mine ? { [`/api/lots/${at}/me`]: later(read(mine), 30) } : {}) };
}

/** Listings: where each is, and what it's an example of. */
export const LISTINGS = {
  90001: ['lot-bid', 'lot-me', 'an auction with bids, and the member behind'],
  90002: ['lot-branded', null, "a business's listing with its own banners"],
  90003: ['lot-dealer', 'lot-me-offer', 'an asking price, arranging a viewing, and an offer to those watching'],
  90004: ['lot-dealer-offers', null, "a business's special offer and finance offer"],
  90005: ['lot-buynow', 'lot-me-buynow', 'Buy Now only, several of them'],
  90006: ['lot-offers', 'lot-me-offers', 'one that takes offers, with a counter-offer'],
  90007: ['lot-shipping', 'lot-me-shipping', 'ways of sending it'],
  90008: ['lot-combine', 'lot-me-combine', 'sent with something else'],
  90009: ['lot-spots', null, 'a spin with things pointed out on it'],
  90010: ['lot-inside', null, 'a spin of the inside'],
  90011: ['lot-video', null, 'a video'],
  90012: ['lot-chat', null, 'live chat'],
  90013: ['lot-background', null, "a vehicle's background check"],
  90014: ['lot-stolen', null, "one that's recorded as stolen"],
  90015: ['lot-rated', null, 'safety stars and fuel'],
  90016: ['lot-plus-gst', null, 'a price before GST'],
  90017: ['lot-on-application', null, 'no price'],
  90018: ['lot-finance', null, 'what a loan might cost'],
};

/** Address → what's said there. `mine` is only for a browser that's asked for it (a cookie, `saved`), as it's somebody's own. */
export function saved() {
  const all = Object.assign({}, ...Object.entries(LISTINGS).map(([at, [name, mine]]) => listing(at, name, mine)));
  return all;
}

/** Somebody's own pages, a few ways each: [the page, { address: the answer }]. */
export const MINE = {
  'won-background': ['/account/invoices/00000000-0000-4000-8000-000000000001', { '/api/purchases/00000000-0000-4000-8000-000000000001': 'purchase-background' }],
  'won-arranged': ['/account/invoices/00000000-0000-4000-8000-000000000002', { '/api/purchases/00000000-0000-4000-8000-000000000002': 'purchase-arranged' }],
  'won-to-choose': ['/account/invoices/00000000-0000-4000-8000-000000000003', { '/api/purchases/00000000-0000-4000-8000-000000000003': 'purchase' }],
  'won-paid': ['/account/invoices/00000000-0000-4000-8000-000000000004', { '/api/purchases/00000000-0000-4000-8000-000000000004': 'purchase-paid' }],
  'won-courier': ['/account/invoices/00000000-0000-4000-8000-000000000005', { '/api/purchases/00000000-0000-4000-8000-000000000005': 'purchase-courier' }],
  'won-sent': ['/account/invoices/00000000-0000-4000-8000-000000000006', { '/api/purchases/00000000-0000-4000-8000-000000000006': 'purchase-send' }],
  'won-shipping': ['/account/invoices/00000000-0000-4000-8000-000000000007', { '/api/purchases/00000000-0000-4000-8000-000000000007': 'purchase-shipping' }],
  'selling': ['/sell/dashboard', { '/api/seller/listings': 'seller-listings', '/api/seller/questions': 'seller-questions' }],
  'selling-offers': ['/sell/dashboard', { '/api/seller/listings': 'seller-offers' }],
  'selling-buynow': ['/sell/dashboard?tab=sold', { '/api/seller/listings': 'seller-buynow' }],
  'selling-couriers': ['/sell/dashboard?tab=sold', { '/api/seller/listings': 'seller-couriers' }],
  'selling-background': ['/sell/dashboard', { '/api/seller/listings': 'seller-background' }],
  'selling-shipping': ['/sell/dashboard?tab=sold', { '/api/seller/listings': 'seller-shipping' }],
  'templates': ['/sell/shipping-templates', { '/api/seller/shipping-templates': 'shipping-templates' }],
  'watching': ['/watchlist', { '/api/watchlist': 'watchlist' }],
  'viewed': ['/account/recently-viewed', { '/api/recently-viewed': 'recently-viewed' }],
  'cards': ['/account/cards', { '/api/cards': 'cards' }],
  'balance': ['/account/balance', { '/api/balance': 'balance' }],
  'chats': ['/account/chats', { '/api/chats': 'chats' }],
  'chat': ['/account/chats/9', { '/api/chats': 'chats', '/api/chats/9': 'chat' }],
  'dispute': ['/account/disputes/31', { '/api/disputes/31': 'dispute' }],
  'dispute-closed': ['/account/disputes/32', { '/api/disputes/32': 'dispute-closed' }],
  'reports': ['/account/reports', { '/api/reports/mine': 'reports' }],
  'report': ['/account/reports/1', { '/api/reports/1': 'report' }],
  'couriers': ['/account/couriers', { '/api/couriers': 'couriers' }],
  'courier': ['/account/couriers/4', { '/api/couriers/4': 'courier' }],
  'courier-on-its-way': ['/account/couriers/3', { '/api/couriers/3': 'courier-way' }],
  'dealer-spins': ['/dealer/spins', { '/api/dealer/spins': 'dealer-spins' }],
};

export const answer = (name) => read(name);
