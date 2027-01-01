import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { STORE_WORDS } from '@/lib/stores';
import { LISTING_WORDS, STORE_WORDS_WHERE } from '@/lib/listingWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { YourStorePage } from './store';

const wait = () => new Promise((r) => setTimeout(r, 0));
/** A business's store as Your store reads it (GET /api/account/store), with its street address and postcode (migration 110). */
const mine = {
  store: { id: 1, slug: 'dirk-motors', name: 'Dirk Motors', colour: '#1D1D1F', status: 'active', approval: 'approved', paid_until: null, live: false, tagline: null, about: null,
    phone: '(03) 6123 4567', website: null, suburb: 'Launceston', state: 'TAS', street: '12 Example Street', postcode: '7250', pages: [], promos: [], logo_path: null, banner_path: null },
  private: { dealer_licence: null, dealer_licence_state: null, licence_checked_at: null, cancel_at: null, note: null, declined_why: null, plan: 'store', listing_limit: null,
    next_plan: null, next_limit: null, next_from: null, cleared: false },
  payments: [], setup_due: true,
  business: { company_name: 'Dirk Motors Pty Ltd', abn: '51824753556', id_status: 'verified', first_name: 'Dirk', last_name: 'Dealer' },
  price: 71.5, setup: 359.7, dealer: { packages: null, limits: null, used: 0 },
};

async function open(over: Record<string, unknown> = {}) {
  const sent: [string, Record<string, unknown>][] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { me: signal(null), member: async () => ({ profile: {} }), load: async () => null } },
      { provide: Api, useValue: { get: () => of({ ...mine, ...over }), picture: () => of(new Blob(['webp'])),
        post: (path: string, body: Record<string, unknown>) => {
          sent.push([path, body]);
          return of(path === '/api/account/store/find' ? { lat: -41.4391, lng: 147.1358, how: 'street', zoom: 17 } : { ok: true, id: 1 });
        } } }],
  });
  const fixture = TestBed.createComponent(YourStorePage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  const type = (id: string, value: string) => { const i = q(id)!; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const save = async () => { q('store-editor')!.dispatchEvent(new Event('submit', { cancelable: true })); await settle(); };
  await settle();
  return { q, sent, type, save, settle, el };
}

describe('Your store: where it is (migration 110)', () => {
  it('shows its street address and postcode, checks them as the server does, and saves them', async () => {
    const { q, sent, type, save, el } = await open();
    expect(q('store-street')!.value).toBe('12 Example Street');
    expect(q('store-postcode')!.value).toBe('7250');
    expect(el.textContent).toContain(STORE_WORDS.addressHint);
    // a postcode in another state, and a street address without its suburb, are said before anything's sent
    type('store-postcode', '4207');
    await save();
    expect(q('store-msg')!.textContent).toBe("That postcode isn't in Tasmania.");
    type('store-postcode', '7250');
    type('store-suburb', '');
    await save();
    expect(q('store-msg')!.textContent).toBe('Add the suburb and state with the street address.');
    expect(sent.length).toBe(0);
    type('store-suburb', 'Launceston');
    type('store-street', '14 Example Street');
    await save();
    expect(sent.length).toBe(1);
    expect(sent[0][0]).toBe('/api/stores');
    expect(sent[0][1]).toMatchObject({ suburb: 'Launceston', state: 'TAS', street: '14 Example Street', postcode: '7250' });
  });
});

describe('Your store: its name (migration 185)', () => {
  it("says who changes it once our team has looked at it", async () => {
    const { q } = await open();
    expect(q('store-name-hint')!.textContent).toBe(STORE_WORDS.nameHint);
  });
});

describe('Your store: what it says (migration 114)', () => {
  it('never takes away the buyers\' rights, said before anything is sent', async () => {
    const { q, sent, type, save } = await open();
    type('store-tagline', 'Utes and vans, sold as is');
    await save();
    expect(q('store-msg')!.textContent).toBe(LISTING_WORDS.storeRights(STORE_WORDS_WHERE.tagline));
    expect(sent.length).toBe(0);
    // "no refunds for change of mind" is fine
    type('store-tagline', 'Utes and vans. No refunds for change of mind');
    await save();
    expect(sent.length).toBe(1);
    expect(sent[0][1]).toMatchObject({ tagline: 'Utes and vans. No refunds for change of mind' });
  });
});

describe('Your store: its pin on the map (migration 166)', () => {
  const pinned = { maps: true, store: { ...mine.store, lat: -41.44, lng: 147.13 } };
  const forms = (sent: [string, Record<string, unknown>][]) => sent.filter(([path]) => path === '/api/stores').map(([, body]) => body);

  it("puts one on from its street, and sends it with the store; there's nothing to put it on without a map", async () => {
    const { q, sent, save, settle } = await open({ maps: true });
    expect(q('store-pin-map')).toBeNull();
    q('store-pin-put')!.click();
    await settle();
    await save();
    expect(sent[0]).toEqual(['/api/account/store/find', { street: '12 Example Street', suburb: 'Launceston', state: 'TAS', postcode: '7250' }]);
    expect(forms(sent)[0]['pin']).toEqual({ lat: -41.4391, lng: 147.1358 });
    TestBed.resetTestingModule();
    const none = await open();
    expect(none.q('store-pin')).toBeNull();
    await none.save();
    expect('pin' in forms(none.sent)[0]).toBe(false);
  });

  it("leaves a saved pin alone until it's touched, leaves it behind when the address changes, and takes it off", async () => {
    const { q, sent, type, save, settle } = await open(pinned);
    expect(q('store-pin-map')).not.toBeNull();
    await save();
    expect('pin' in forms(sent)[0]).toBe(false);
    type('store-street', '99 Other Street');
    expect(q('store-pin-map')).toBeNull();
    expect(q('store-pin-moved')).not.toBeNull();
    // saved without a new one: the database lets the old one go with its address
    await save();
    expect('pin' in forms(sent)[1]).toBe(false);
    // put on for that address, then the address changed again: that one's left behind too
    q('store-pin-put')!.click();
    await settle();
    await save();
    expect(forms(sent)[2]['pin']).toEqual({ lat: -41.4391, lng: 147.1358 });
    type('store-street', '12  EXAMPLE street');
    expect(q('store-pin-map')).not.toBeNull();
    q('store-pin-remove')!.click();
    await save();
    expect(forms(sent)[3]['pin']).toBeNull();
  });
});
