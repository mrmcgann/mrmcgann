import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { RESERVE_BID } from '@/lib/buyWords';
import type { SavedSearch } from '@/lib/savedSearches';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { WatchlistPage, type WatchItem } from './watchlist';

const wait = () => new Promise((r) => setTimeout(r, 0));
const days = (n: number) => new Date(Date.now() + 86_400_000 * n).toISOString();
/** A listing on the watchlist (GET /api/watchlist), with the member's offer on it (migration 150). */
const item = (o: Record<string, unknown> = {}) => ({
  id: 901, title: 'Holden VN bonnet', status: 'live', method: 'auction', category: 'car-parts', state: 'QLD', suburb: 'Eagle Farm', backdrop: 'sky', vehicle_type: null, cover_url: null,
  start_price: 100, current_bid: 150, bid_count: 2, buy_now_price: null, has_reserve: true, reserve_met: false, leader_id: null, winner_id: null, sold_price: null, ends_at: days(5), fees: { pay_mode: 'direct' },
  watched: false, remind: false, remind_hours: null, note: null, added_at: null, my_max: null, is_seller: false, invoice_id: null, ...o,
}) as unknown as WatchItem;
const offer = (o: Record<string, unknown> = {}) => ({ id: 7, n: 1, amount: 250, quantity: 1, sent_at: '2026-12-27T00:00:00Z', ends_at: '2026-12-28T00:00:00Z', status: 'open', ...o });

async function open(items: WatchItem[], searches: SavedSearch[] = []) {
  const me = { user: { id: 'u1' }, missing: [], profile: {} };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}), fragment: null }, fragment: of(null) } },
      { provide: Session, useValue: { me: signal(me), member: async () => me, load: async () => me, hasCookie: () => true, signedIn: signal(true), profile: signal({}) } },
      { provide: Api, useValue: { get: (path: string) => of(path === '/api/watchlist' ? { items, searches, sellers: [] } : path === '/api/ads' ? { settings: { spots: {}, placeholder: {} }, banners: [] } : {}), post: () => of({}) } },
    ],
  });
  const f = TestBed.createComponent(WatchlistPage);
  f.detectChanges();
  for (let i = 0; i < 5; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  return { el, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, settle };
}

describe('Watchlist: offers (migration 150)', () => {
  it('says where their offer is up to, and a counter-offer waiting on them', async () => {
    const { q, el } = await open([item({ ends_at: days(3) }), item({ id: 902, title: 'Badge', price_offer: offer() }), item({ id: 903, title: 'Mirror', price_offer: offer({ status: 'countered', counter: 320, counter_ends_at: '2026-12-28T09:00:00Z' }) })]);
    expect(q('wl-offer-901')).toBeNull();
    expect(q('wl-offer-902')!.textContent).toBe('Your offer: $250, with the seller until Mon 28th Dec, 10:00am Brisbane time');
    expect(q('wl-offer-903')!.textContent).toBe('Counter-offer: $320. Answer by Mon 28th Dec, 7:00pm Brisbane time');
    expect(q('wl-offer-903')!.getAttribute('href')).toBe('/lot/903#bid');
    expect(el.textContent).toContain('You made an offer on this');
  });

  it('one sold by an offer: never for how much', async () => {
    const { q, el } = await open([item({ id: 904, status: 'sold', sold_via: 'offer', winner_id: 'someone', ends_at: days(-1), my_max: 200, watched: true })]);
    expect(q('wl-fin-904')!.textContent).toContain('Sold: the seller accepted an offer');
    expect(q('wl-status-904')!.textContent).toBe("Didn't win");
    expect(el.textContent).not.toContain('$0');
  });
});

describe('Watchlist: bidding from it (migration 152)', () => {
  it('says how a maximum goes in while the reserve is still to meet, and once it is met', async () => {
    const { q, el, settle } = await open([item({ watched: true, has_reserve: true, reserve_met: false }), item({ id: 905, watched: true, title: 'Badge', has_reserve: true, reserve_met: true, current_bid: 300 })]);
    q('wl-bidbtn-901')!.click();
    await settle();
    expect(document.querySelector('#qbhelp')!.textContent).toBe(`Minimum $151. ${RESERVE_BID} If you win at $151 you pay the seller $151: no buyer fees.`);
    ([...document.querySelectorAll('tb-modal button')].find((b) => b.textContent === 'Cancel') as HTMLElement).click();
    await settle();
    (el.querySelector('[data-testid="wl-bidbtn-905"]') as HTMLElement).click();
    await settle();
    expect(document.querySelector('#qbhelp')!.textContent).toBe('Minimum $305. We bid for you, one increment at a time, only as far as needed. If you win at $305 you pay the seller $305: no buyer fees.');
  });
});

describe('Watchlist: saved searches (migration 153)', () => {
  it('says how many are new on each since they last looked, and opens them newest first', async () => {
    const id = (n: number) => `0d0e0f00-1111-4222-8333-44445555000${n}`;
    const search = (n: number, label: string, new_count: number | null) => ({ id: id(n), label, query: { cat: 'cars', make: label }, created_at: '2026-12-20T01:00:00Z', new_count });
    const { el, q } = await open([], [search(1, 'Toyota', 12), search(2, 'Mazda', 0), search(3, 'Kia', null)]);
    const box = q('saved-searches')!;
    expect(el.querySelector('#searches')!.textContent).toContain('With the new listings on each since you last looked.');
    expect(q(`search-new-${id(1)}`)!.textContent).toBe('12 new');
    expect(q(`search-none-${id(1)}`)).toBeNull();
    expect(q(`search-none-${id(2)}`)!.textContent).toBe('Nothing new since you last looked.');
    expect(q(`search-new-${id(2)}`)).toBeNull();
    // one that couldn't be counted just now says nothing about it
    expect(q(`search-new-${id(3)}`) ?? q(`search-none-${id(3)}`)).toBeNull();
    const links = [...box.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/auctions?cat=cars&make=Toyota&sort=newest&saved=${id(1)}`, `/auctions?cat=cars&make=Mazda&saved=${id(2)}`, `/auctions?cat=cars&make=Kia&saved=${id(3)}`]);
  });

  it('says nothing of counts to someone with none saved', async () => {
    const { el } = await open([]);
    expect(el.querySelector('#searches')!.textContent).not.toContain('since you last looked');
  });
});
