import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { MyListingsPage, type MyListing } from './my-listings';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = () => new Date(Date.now() + 86_400_000 * 6).toISOString();
/** A live auction as GET /api/seller/listings has it (tests/fixtures/api/seller-listings.json), with a promotion our team gave it (migration 83). */
const live = (given: MyListing['given']) => ({
  id: 10717, title: 'Toyota HiLux SR5 dual cab', status: 'live', method: 'auction', category: 'cars', kind: 'ute', make: 'Toyota', model: 'HiLux', year: 2019, state: 'NSW',
  suburb: 'Penrith', postcode: '2750', start_price: 15000, current_bid: 15000, bid_count: 1, has_reserve: true, reserve_met: false, ends_at: ends(), watchers: 1, views: 0,
  bids: [{ amount: 15000, is_auto: false, created_at: '2026-12-19T02:07:48Z', bidder_mask: 'Bneo Vmnmktuh' }], offers: null, sale: null, fee_paid: true,
  fees: [{ id: 1, raised: false, status: 'paid' }], feedback: null, relist: null, package: 'premium', extras: [], backdrop: 'tangerine', cover_url: null, asking_price: null,
  sold_via: null, was_price: null, subtitle: null, given,
}) as unknown as MyListing;

async function open(listings: MyListing[], tab = 'active') {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab }) } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, load: async () => null } },
      {
        provide: Api,
        useValue: {
          get: (path: string) => of(path === '/api/seller/listings' ? { listings, store: false } : path === '/api/seller/questions' ? { questions: [] } : { prices: null }),
          post: () => of({}),
        },
      },
    ],
  });
  const f = TestBed.createComponent(MyListingsPage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
}

describe('My listings: a free promotion (migration 83)', () => {
  it('says what our team gave a listing, free, and why', async () => {
    const q = await open([live([{ name: 'Premium', why: "Sorry about Tuesday's outage." }, { name: 'Standard + Home page', why: '' }])]);
    expect(q('mine-10717')).not.toBeNull();
    expect(q('given-10717')!.textContent).toBe("Given by Tyrebiter: Premium, free (Sorry about Tuesday's outage).");
    expect(q('given-10717-1')!.textContent).toBe('Given by Tyrebiter: Standard + Home page, free.');
  });

  it('says nothing when there was none', async () => {
    const q = await open([live([])]);
    expect(q('mine-10717')).not.toBeNull();
    expect(q('given-10717')).toBeNull();
  });
});

/** A Buy Now only listing of parts (migration 89), with two purchases from it. */
const sale = (invoice: string, quantity: number, price: number, status = 'deposit_paid') => ({
  invoice, ref: `TB-${invoice}`, quantity, price, status, at: '2026-12-20T02:00:00Z', feedback: null,
  sale: { invoice, ref: `TB-${invoice}`, price, due_at: '2026-12-23T02:00:00Z', status, buyer_says_paid_at: null, problem: null, quantity, unit_price: price / quantity,
    buyer: { name: 'Bea Parts', company: null, mobile: '0491570082', email: 'bea@x.example' } },
});
const parts = (o: Record<string, unknown> = {}) => ({
  ...(live([]) as object), id: 10900, title: 'Bosch alternator 12V 90A', method: 'buynow', category: 'car-parts', kind: 'electrical', make: null, model: null, year: null,
  start_price: 35, buy_now_price: 35, current_bid: 0, bid_count: 0, has_reserve: false, reserve_met: true, quantity: 10, quantity_sold: 3, bids: null,
  sales: [sale('b2', 1, 35), sale('b1', 2, 70)], ...o,
}) as unknown as MyListing;

describe('My listings: Buy Now only, with a quantity (migration 89)', () => {
  it('shows how many have sold and every purchase, each with its buyer, and stays as it is once one has sold', async () => {
    const q = await open([parts()]);
    expect(q('mine-sold-10900')!.textContent).toBe('3 of 10 sold');
    expect(q('sales-10900')!.textContent).toContain('Sales (2)');
    expect(q('sale-b1')!.textContent).toContain('2 for $70');
    expect(q('sale-b1')!.textContent).toContain('2 sold for $70. Your buyer pays you directly');
    expect(q('sale-b1')!.textContent).toContain('Bea Parts');
    expect(q('edit-10900')).toBeNull();
    expect(q('edit-locked-10900')!.textContent).toContain('One has sold, so it stays as buyers saw it.');
  });

  it('relists what\'s left once it closes', async () => {
    const q = await open([parts({ status: 'sold', ends_at: '2026-12-20T09:00:00Z' })], 'sold');
    expect(q('list-again-10900')!.textContent).toBe('Relist the 7 left');
    expect(q('market-sale')).not.toBeNull();
  });

  it('says nobody bought it, and relists them all', async () => {
    const q = await open([parts({ status: 'passed', quantity_sold: 0, sales: [], ends_at: '2026-12-20T09:00:00Z' })], 'unsold');
    expect(q('relist-rest-10900')!.textContent).toContain('Nobody bought it this time.');
    expect(q('list-again-10900')!.textContent).toBe('Relist the 10 left');
  });
});
