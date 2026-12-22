import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { dateLong } from '@/lib/format';
import { STAFF_ACTION, STORES_ADMIN } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminStoresPage, type StaffStore } from './stores';

const wait = () => new Promise((r) => setTimeout(r, 0));
type Private = NonNullable<StaffStore['store_private']>;
const store = (id: number, p: Partial<Private> = {}): StaffStore => ({
  id, slug: `store-${id}`, name: `Store ${id}`, status: 'active', approval: 'approved', asked_at: null, paid_until: '2027-02-01T00:00:00Z', abn: '51824753556',
  licence: null, owner_id: `owner-${id}`, created_at: `2026-12-0${id}T00:00:00Z`,
  store_private: { dealer_licence: null, dealer_licence_state: null, licence_checked_at: null, cancel_at: null, note: null, declined_why: null, plan: 'premium', listing_limit: 50, ...p },
});
const rows: StaffStore[] = [
  {
    ...store(1),
    // its dealer software: one connection on, one our team switched off (migration 106)
    software: [
      { id: 7, name: 'LeadDesk', client_id: 'tbc_seven', scopes: ['leads', 'stock'], made_at: '2026-12-18T00:00:00Z', used_at: '2026-12-21T00:00:00Z', revoked_at: null, revoked_why: null },
      { id: 8, name: 'Old DMS', client_id: 'tbc_eight', scopes: ['stock'], made_at: '2026-12-01T00:00:00Z', used_at: null, revoked_at: '2026-12-22T01:00:00Z', revoked_why: 'Its secret was posted in a forum' },
    ],
  },
  // linked with two other locations (migration 109)
  { ...store(2, { plan: 'store', listing_limit: null }), locations: [{ id: 4, name: 'Store 4', slug: 'store-4' }, { id: 5, name: 'Store 5 Yatala', slug: 'store-5' }] },
  store(3, { offers_stopped_at: '2026-12-22T03:00:00Z', offers_stopped_why: 'Too many offers in a week' }),
];

async function open() {
  const sent: [string, Record<string, unknown>][] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({ rows }), post: (url: string, body: Record<string, unknown>) => { sent.push([url, body]); return of({ ok: true }); } } }],
  });
  const f = TestBed.createComponent(AdminStoresPage);
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); f.detectChanges(); } };
  f.detectChanges();
  await settle();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string, within: ParentNode = el) => within.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, sent, settle };
}

describe('stores: stopping a business\'s watchlist offers (migration 105)', () => {
  it('stops them, saying why, only where its package includes them, and lets them back on', async () => {
    const { q, sent, settle } = await open();
    expect(q('stores-offers-lede')!.textContent).toBe(STORES_ADMIN.offersLede);
    // a package with offers: the switch; the store on its own: nothing to stop
    const one = q('store-1')!;
    expect(q('store-offers-stop', one)!.textContent).toBe(STORES_ADMIN.offersStop);
    expect(q('store-offers-stop', q('store-2')!)).toBeNull();
    expect(q('store-offers-stopped', one)).toBeNull();
    // stopped: when and why, and the way back
    const three = q('store-3')!;
    expect(q('store-offers-stopped', three)!.textContent).toBe(STORES_ADMIN.offersStopped(dateLong('2026-12-22T03:00:00Z'), 'Too many offers in a week'));
    expect(q('store-offers-stop', three)).toBeNull();
    expect(q('store-offers-resume-open', three)!.textContent).toContain(STORES_ADMIN.offersResume);

    // stopping asks why, then sends it with the store
    q('store-offers-stop', one)!.click();
    await settle();
    const ask = q('store-offers-stop-open', q('store-1')!)!;
    const why = ask.querySelector('input') as HTMLInputElement;
    expect(why.placeholder).toBe(STORES_ADMIN.offersStopWhy);
    why.value = 'Offers that misled about the price';
    why.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/store', { id: 1, decision: 'offers_stop', note: 'Offers that misled about the price' }]);

    // letting them back on needs no words
    q('store-offers-resume-open', q('store-3')!)!.querySelector('button')!.click();
    await settle();
    expect(sent[1]).toEqual(['/api/admin/store', { id: 3, decision: 'offers_resume' }]);
  });
});

describe('stores: switching off one connection of a business\'s software (migration 106)', () => {
  it('lists its connections, switches one off saying why, and shows the one our team switched off', async () => {
    const { q, sent, settle } = await open();
    expect(q('stores-software-lede')!.textContent).toBe(STORES_ADMIN.softwareLede);
    const one = q('store-1')!;
    // on: what it can use (its stock before its leads), when it was connected and last used, and the switch
    expect(q('store-software-7', one)!.textContent).toBe(STORES_ADMIN.software('LeadDesk', ['stock', 'leads'], dateLong('2026-12-18T00:00:00Z'), dateLong('2026-12-21T00:00:00Z')));
    expect(q('store-software-off-7', one)!.textContent).toBe(STORES_ADMIN.softwareOff('LeadDesk'));
    // switched off by our team: when and why, and nothing to switch
    expect(q('store-software-8', one)!.textContent).toBe(STORES_ADMIN.softwareStopped('Old DMS', dateLong('2026-12-22T01:00:00Z'), 'Its secret was posted in a forum'));
    expect(q('store-software-off-8', one)).toBeNull();
    expect(q('store-software-7', q('store-2')!)).toBeNull();

    // switching it off asks why, then sends it with the connection
    q('store-software-off-7', one)!.click();
    await settle();
    const ask = q('store-software-off-7-open', q('store-1')!)!;
    const why = ask.querySelector('input') as HTMLInputElement;
    expect(why.placeholder).toBe(STORES_ADMIN.softwareOffWhy);
    why.value = 'Its secret was posted in a forum';
    why.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/software-off', { id: 7, note: 'Its secret was posted in a forum' }]);
  });
});

describe('stores: taking a store out of its group of other locations (migration 109)', () => {
  it('names the other locations a store is linked with, and takes it out saying why', async () => {
    const { q, sent, settle } = await open();
    expect(q('stores-locations-lede')!.textContent).toBe(STORES_ADMIN.locationsLede);
    const two = q('store-2')!;
    expect(q('store-locations', two)!.textContent).toBe('Other locations: Store 4, Store 5 Yatala');
    expect(q('store-locations', q('store-1')!)).toBeNull();
    expect(q('store-location-out', q('store-1')!)).toBeNull();
    q('store-location-out', two)!.click();
    await settle();
    const ask = q('store-location-out-open', q('store-2')!)!;
    const why = ask.querySelector('input') as HTMLInputElement;
    expect(why.placeholder).toBe(STORES_ADMIN.locationOutWhy);
    why.value = "It isn't one of their yards";
    why.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/location-out', { id: 2, note: "It isn't one of their yards" }]);
  });
});
