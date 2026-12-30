import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { LATE_BID_LINE, RESERVE_BID } from '@/lib/buyWords';
import type { SavedSearch } from '@/lib/savedSearches';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { WatchlistPage, type WatchItem } from './watchlist';
import { fakeApi } from '../../../testing/fake-api';
import { quietLive } from '../../../testing/live';

const wait = () => new Promise((r) => setTimeout(r, 0));
const days = (n: number) => new Date(Date.now() + 86_400_000 * n).toISOString();
/** A listing on the watchlist (GET /api/watchlist), with the member's offer on it (migration 150). */
const item = (o: Record<string, unknown> = {}) => ({
  id: 901, title: 'Holden VN bonnet', status: 'live', method: 'auction', category: 'car-parts', state: 'QLD', suburb: 'Eagle Farm', backdrop: 'sky', vehicle_type: null, cover_url: null,
  start_price: 100, current_bid: 150, bid_count: 2, buy_now_price: null, has_reserve: true, reserve_met: false, leader: null, winner: null, mask: 'Lusa Tino', sold_price: null, ends_at: days(5), fees: { pay_mode: 'direct' },
  watched: false, remind: false, remind_hours: null, note: null, added_at: null, my_max: null, is_seller: false, invoice_id: null, ...o,
}) as unknown as WatchItem;
const offer = (o: Record<string, unknown> = {}) => ({ id: 7, n: 1, amount: 250, quantity: 1, sent_at: '2026-12-27T00:00:00Z', ends_at: '2026-12-28T00:00:00Z', status: 'open', ...o });

async function open(items: WatchItem[], searches: SavedSearch[] = [], answer: Record<string, unknown> = {}) {
  const sent: [string, unknown][] = [];
  const read: string[] = [];
  const told = quietLive();
  const me = { user: { id: 'u1' }, missing: [], profile: {} };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      told.provider,
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}), fragment: null }, fragment: of(null) } },
      { provide: Session, useValue: { me: signal(me), member: async () => me, load: async () => me, hasCookie: () => true, signedIn: signal(true), profile: signal({}) } },
      { provide: Api, useValue: fakeApi({ get: (path: string) => (read.push(path), of)(path === '/api/watchlist' ? { items, searches, sellers: [] } : path === '/api/ads' ? { settings: { spots: {}, placeholder: {} }, banners: [] } : {}), post: (path: string, body: unknown) => { sent.push([path, body]); return of(answer); } }) },
    ],
  });
  const f = TestBed.createComponent(WatchlistPage);
  f.detectChanges();
  for (let i = 0; i < 5; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  return { el, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, settle, sent, read, told };
}

describe('Watchlist: how an asking price shows (migration 164)', () => {
  it('plus GST with the full price, on application with none, and that one last whichever way prices are sorted', async () => {
    const ask = (id: number, o: Record<string, unknown>) => item({ id, title: `Truck ${id}`, category: 'trucks', method: 'classified', bid_count: 0, current_bid: 0, has_reserve: false, watched: true, added_at: days(-1), ends_at: days(30), ...o });
    const { q, el, settle } = await open([ask(911, { price_type: 'poa', asking_price: null, start_price: 0 }), ask(912, { price_type: 'plus_gst', asking_price: 49500, start_price: 49500, near_offer: true }), ask(913, { asking_price: 60000, start_price: 60000 })]);
    expect([q('wl-bid-911')!.textContent, q('wl-bid-912')!.textContent, q('wl-full-912')!.textContent, q('wl-bid-913')!.textContent]).toEqual(['Price on application', '$45,000 + GST', '$49,500', '$60,000']);
    expect([q('wl-bid-912')!.className, q('wl-bid-912')!.tagName]).toEqual([q('wl-full-912')!.className, q('wl-full-912')!.tagName]);
    expect(el.textContent).not.toMatch(/\$0\b/);
    const order = () => [...el.querySelectorAll('[data-testid^="wl-bid-"]')].map((x) => x.getAttribute('data-testid')!.slice(7));
    const sort = el.querySelector('.wl-sort select') as HTMLSelectElement;
    for (const [by, want] of [['low', ['912', '913', '911']], ['high', ['913', '912', '911']]] as [string, string[]][]) {
      sort.value = by;
      sort.dispatchEvent(new Event('change'));
      await settle();
      expect(order()).toEqual(want);
    }
  });
});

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
    const { q, el } = await open([item({ id: 904, status: 'sold', sold_via: 'offer', ends_at: days(-1), my_max: 200, watched: true })]);
    expect(q('wl-fin-904')!.textContent).toContain('Sold: the seller accepted an offer');
    expect(q('wl-status-904')!.textContent).toBe("Didn't win");
    expect(el.textContent).not.toContain('$0');
  });
});

describe('Watchlist: bidding from it (migrations 152 and 154)', () => {
  const quick = (id: string) => document.querySelector(`tb-modal [data-testid="${id}"]`) as HTMLElement;
  const hint = () => document.querySelector('#qbhelp')!.textContent;
  const press = (label: string) => ([...document.querySelectorAll('tb-modal button')].find((b) => b.textContent!.trim() === label) as HTMLElement).click();

  it('a bid, or an auto-bid: what each does, while the reserve is still to meet and once it is met', async () => {
    const { q, el, settle } = await open([item({ watched: true, has_reserve: true, reserve_met: false }), item({ id: 905, watched: true, title: 'Badge', has_reserve: true, reserve_met: true, current_bid: 300 })]);
    q('wl-bidbtn-901')!.click();
    await settle();
    expect(hint()).toBe(`Minimum $151. All of your bid goes in. The most you can bid right now is $1,500. ${LATE_BID_LINE}`);
    (quick('bid-auto') as HTMLInputElement).click();
    await settle();
    expect(hint()).toBe(`Minimum $151. ${RESERVE_BID} ${LATE_BID_LINE}`);
    press('Cancel');
    await settle();
    (el.querySelector('[data-testid="wl-bidbtn-905"]') as HTMLElement).click();
    await settle();
    expect((quick('bid-auto') as HTMLInputElement).checked).toBe(false);   // a fresh start each time
    (quick('bid-auto') as HTMLInputElement).click();
    await settle();
    expect(hint()).toBe(`Minimum $305. We bid for you, one step at a time, only as far as it takes to keep you in front. ${LATE_BID_LINE}`);
  });

  it("says whether theirs is a bid or an auto-bid, and changes the auto-bid of one they're winning", async () => {
    const { q, el, sent, settle } = await open([
      item({ watched: true, my_max: 120, my_auto: false, leader: 'Bilohi Trkuoduo', bid_count: 3 }),
      item({ id: 906, title: 'Winch', watched: true, current_bid: 400, bid_count: 5, leader: 'Lusa Tino', my_max: 900, my_auto: true }),
      item({ id: 907, title: 'Canopy', watched: true, current_bid: 400, bid_count: 5, leader: 'Lusa Tino', my_max: 400, my_auto: false }),
    ], [], { status: 'leading', current_bid: 400, max: 650, auto: true, extended: false, reserve_met: true });
    expect(el.textContent).toContain('your bid $120');
    expect(el.textContent).toContain('your auto-bid $900');
    expect(q('wl-raise-907')!.textContent).toBe('Set auto-bid');
    expect(q('wl-raise-906')!.textContent).toBe('Change auto-bid');
    q('wl-raise-906')!.click();
    await settle();
    expect(quick('bid-front').textContent).toBe("You're in front, and we'll bid for you up to $900.");
    const box = quick('wl-bid-amount') as HTMLInputElement;
    expect(box.value).toBe('900');
    box.value = '650';
    box.dispatchEvent(new Event('input'));
    await settle();
    quick('wl-bid-review').click();
    await settle();
    expect(document.querySelector('tb-bid-confirm')!.textContent).toContain('Confirm your auto-bid of up to $650');
    const ack = document.querySelector('[data-testid="confirm-ack"]') as HTMLInputElement;
    ack.checked = true;
    ack.dispatchEvent(new Event('change'));
    await settle();
    (document.querySelector('[data-testid="confirm-place"]') as HTMLElement).click();
    await settle();
    expect(sent).toEqual([['/api/bid', { lotId: 906, max: 650, auto: true }]]);
    expect(q('wl-toast')!.textContent).toContain("Winch: You're the highest bidder at $400. We'll bid for you up to $650.");
    expect(el.textContent).toContain('your auto-bid $650');
  });
});

describe('Watchlist: live prices (build 25)', () => {
  it('follows everything on it that can move, all in one question, and pulls an outbid to the top as it happens', async () => {
    const { el, q, settle, told, read } = await open([
      item({ watched: true, rev: 3, my_max: 150, leader: 'Lusa Tino', bid_count: 2 }),
      item({ id: 880, title: 'Winch', watched: true, rev: 9, ends_at: days(9) }),
      item({ id: 902, title: 'Truck', method: 'classified', watched: true, rev: 1, asking_price: 9000, start_price: 9000, ends_at: days(30) }),
      item({ id: 903, title: 'Badge', status: 'sold', sold_price: 80, watched: true, rev: 4, ends_at: days(-1) }),
    ]);
    expect(told.asked).toEqual(['/api/live?l=880.9,901.3']);
    expect(q('wl-status-901')!.textContent).toBe("You're winning");
    told.tell({ id: 901, rev: 4, status: 'live', current_bid: 165, bid_count: 3, leader: 'Bilohi Trkuoduo', ends_at: days(5) });
    await settle();
    expect(q('wl-status-901')!.textContent).toBe('Outbid');
    expect(el.textContent).toContain('$165');
    expect(read.filter((p) => p === '/api/watchlist')).toHaveLength(1);
    // it closes, and they'd bid on it: what they've bought, or can do next, is read again
    await new Promise((r) => setTimeout(r, 520));
    expect(told.asked[1]).toBe('/api/live?l=880.9,901.4');
    told.tell({ id: 901, rev: 5, status: 'sold', current_bid: 165, bid_count: 3, winner: 'Bilohi Trkuoduo', sold_price: 165, sold_via: 'auction', ends_at: days(-0.001) });
    await new Promise((r) => setTimeout(r, 560));
    await settle();
    expect(read.filter((p) => p === '/api/watchlist')).toHaveLength(2);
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
