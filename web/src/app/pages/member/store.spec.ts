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
  business: { company_name: 'Dirk Motors Pty Ltd', abn: '51824753556', id_status: 'verified', first_name: 'Dirk', last_name: 'Dealer', dob: null },
  price: 71.5, setup: 359.7, dealer: { packages: null, limits: null, used: 0 },
};

async function open() {
  const sent: [string, Record<string, unknown>][] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { me: signal(null), member: async () => ({ profile: {} }), load: async () => null } },
      { provide: Api, useValue: { get: () => of(mine), post: (path: string, body: Record<string, unknown>) => { sent.push([path, body]); return of({ ok: true, id: 1 }); } } }],
  });
  const fixture = TestBed.createComponent(YourStorePage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  const type = (id: string, value: string) => { const i = q(id)!; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const save = async () => { q('store-editor')!.dispatchEvent(new Event('submit', { cancelable: true })); await settle(); };
  await settle();
  return { q, sent, type, save, el };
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
