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

async function open(listings: MyListing[]) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab: 'active' }) } } },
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
