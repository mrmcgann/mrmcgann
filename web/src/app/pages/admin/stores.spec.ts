import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { dateLong } from '@/lib/format';
import { STAFF_ACTION, STORES_ADMIN } from '@/lib/staffWords';
import { Api } from '../../core/api';
import { AdminStoresPage, type StaffStore } from './stores';
import { Staff } from '../../core/staff';
import { BOOSTS_STAFF as BOOSTS, type AdminBoosts } from '@/lib/boosts';
import { LISTING_OFFERS_STAFF as OFFERS } from '@/lib/listingOffers';
import type { StaffLender, StaffOffer } from './store-offers';

/** the roles the page is opened with (staff roles, migration 128) */
const staffRoles: string[] = ['owner'];

const wait = () => new Promise((r) => setTimeout(r, 0));
type Private = NonNullable<StaffStore['store_private']>;
const store = (id: number, p: Partial<Private> = {}): StaffStore => ({
  id, slug: `store-${id}`, name: `Store ${id}`, status: 'active', approval: 'approved', asked_at: null, paid_until: new Date(Date.now() + 30 * 864e5).toISOString(), abn: '51824753556',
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
  // linked with two other locations (migration 109), with its pin on the map (migration 166)
  { ...store(2, { plan: 'store', listing_limit: null }), street: '12 Example Street', suburb: 'Yatala', state: 'QLD', postcode: '4207', lat: -27.7551, lng: 153.2198, locations: [{ id: 4, name: 'Store 4', slug: 'store-4' }, { id: 5, name: 'Store 5 Yatala', slug: 'store-5' }] },
  store(3, { offers_stopped_at: '2026-12-22T03:00:00Z', offers_stopped_why: 'Too many offers in a week' }),
  // makes it asked us to show (migration 111): one waiting, one shown a year since its last check, one shown, one declined
  {
    ...store(4),
    makes: [
      { id: 41, category: 'cars', make: 'Toyota', slug: 'toyota', status: 'asked', link: 'https://www.toyota.example/dealers/wacol', asked_at: '2026-12-21T00:00:00Z',
        checked_at: null, note: null, ended_at: null, ours: false, why: null, due: null },
      { id: 42, category: 'trucks', make: 'Isuzu', slug: 'isuzu', status: 'approved', link: null, asked_at: '2025-11-01T00:00:00Z', checked_at: '2025-11-02T00:00:00Z',
        note: "On Isuzu's dealer locator", ended_at: null, ours: false, why: null, due: '2026-11-02T00:00:00Z' },
      { id: 43, category: 'buses', make: 'Toyota', slug: 'toyota', status: 'approved', link: null, asked_at: '2026-12-01T00:00:00Z', checked_at: '2026-12-02T00:00:00Z',
        note: 'Coaster dealer on the list', ended_at: null, ours: false, why: null, due: '2027-12-02T00:00:00Z' },
      { id: 44, category: 'cars', make: 'Lexus', slug: 'lexus', status: 'declined', link: null, asked_at: '2026-12-01T00:00:00Z', checked_at: null, note: null,
        ended_at: '2026-12-02T00:00:00Z', ours: true, why: 'Not on the list' },
    ].map((m) => ({ due: null, ...m }) as NonNullable<StaffStore['makes']>[number]),
  },
  // its lenders (one waiting, one checked, one our team took off) and its offers (migration 163)
  {
    ...store(5),
    offers: {
      on: true,
      lenders: [
        { id: 51, name: 'Saltbush Motor Finance', licence: '123456', how: 'rep', own_no: '554433', status: 'asked', asked_at: '2026-12-28T00:00:00Z' },
        { id: 52, name: 'Boxer Business Loans', licence: null, how: 'business', own_no: null, status: 'approved', asked_at: '2026-12-01T00:00:00Z', checked_at: '2026-12-02T00:00:00Z', note: 'On the ABN register', due: '2099-12-02T00:00:00Z' },
        { id: 53, name: 'Faraway Finance', licence: '654321', how: 'exempt', own_no: null, status: 'removed', ours: true, why: 'Its licence was cancelled', asked_at: '2026-11-01T00:00:00Z', ended_at: '2026-12-20T00:00:00Z' },
      ].map((l) => ({ why: null, ours: false, checked_at: null, ended_at: null, note: null, due: null, ...l }) as StaffLender),
      offers: [
        { id: 61, kind: 'special', name: 'Towbar', title: 'Free towbar, fitted', body: 'We fit a towbar before you pick it up.', last_day: '2027-01-28', auto: true, state: 'on', versions: 2, picture_url: 'https://photos.example/towbar.jpg' },
        { id: 62, kind: 'finance', name: 'Late models', title: 'Low-rate finance', last_day: '2027-01-28', auto: false, state: 'waiting', versions: 1, rate: 7.99, comparison: 9.25, lender_name: 'Saltbush Motor Finance' },
        { id: 63, kind: 'special', name: 'Service', title: 'First service on us', body: 'One free service.', last_day: '2027-01-28', auto: false, state: 'off', why: 'Its picture had a phone number on it', versions: 1 },
      ].map((o) => ({ subtitle: null, link: null, picture_url: null, why: null, showing: 0, saved_at: '2026-12-29T00:00:00Z', by: null, lender_name: null, ...o }) as StaffOffer),
    },
  },
];

/** boosts for dealers (migration 165): what GET /api/admin/stores says about them; null from an API that doesn't */
async function open(boosts: AdminBoosts | null = null, roles = staffRoles) {
  const sent: [string, Record<string, unknown>][] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({ rows, boosts }), post: (url: string, body: Record<string, unknown>) => { sent.push([url, body]); return of({ ok: true }); } } }],
  });
  // what their roles include (migration 128): an owner's, unless the test says otherwise
  TestBed.inject(Staff).roles.set(roles);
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

describe("stores: a business's pin on the map (migration 166)", () => {
  it("says where a store's pin is, and takes it off saying why", async () => {
    const { q, sent, settle } = await open();
    expect(q('stores-pin-lede')!.textContent).toBe(STORES_ADMIN.pinLede);
    const two = q('store-2')!;
    expect(q('store-pin', two)!.textContent).toBe('Its pin on the map: 12 Example Street, Yatala QLD 4207 · See where it points');
    expect(q('store-pin', two)!.querySelector('a')!.getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=-27.75510%2C153.21980');
    expect(q('store-pin', q('store-1')!)).toBeNull();
    expect(q('store-pin-off', q('store-1')!)).toBeNull();
    q('store-pin-off', two)!.click();
    await settle();
    const ask = q('store-pin-off-open', q('store-2')!)!;
    const why = ask.querySelector('input') as HTMLInputElement;
    expect(why.placeholder).toBe(STORES_ADMIN.pinOffWhy);
    why.value = 'It points at the pub next door';
    why.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/store-pin-off', { id: 2, note: 'It points at the pub next door' }]);
  });
});

describe("stores: a store's name (migration 185)", () => {
  it('is our team\'s to change once they\'ve looked at it, as its owner asks', async () => {
    const { q, sent, settle } = await open();
    q('store-new-name', q('store-2')!)!.click();
    await settle();
    const ask = q('store-new-name-open', q('store-2')!)!, name = ask.querySelector('input') as HTMLInputElement;
    expect(name.placeholder).toBe(STORES_ADMIN.newNameWhat);
    name.value = 'Westside Commercials';
    name.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/store-name', { id: 2, name: 'Westside Commercials' }]);
  });
});

describe('stores: the makes businesses ask us to show (migration 111)', () => {
  it("lists the stores with a make to check, says where each is up to, and approves one saying how it was checked", async () => {
    const { el, q, sent, settle } = await open();
    const card = q('stores-makes')!;
    expect(card.querySelector('h2')!.textContent).toBe('Makes to check (1)');
    expect(card.textContent).toContain(STORES_ADMIN.makesLede);
    const four = q('store-4', card)!;
    expect(q('store-make-41', four)!.querySelector('b')!.textContent).toBe(`Toyota (cars): waiting to be checked (asked ${dateLong('2026-12-21T00:00:00Z')})`);
    expect(q('store-make-41', four)!.querySelector('a')!.getAttribute('href')).toBe('https://www.toyota.example/dealers/wacol');
    expect(q('store-make-42', four)!.textContent).toContain(`shown, last checked ${dateLong('2025-11-02T00:00:00Z')} · check again by ${dateLong('2026-11-02T00:00:00Z')}`);
    expect(q('store-make-42', four)!.textContent).toContain("How it was checked: On Isuzu's dealer locator");
    expect(q('store-make-44', four)!.querySelector('b')!.textContent).toBe(`Lexus (cars): declined ${dateLong('2026-12-02T00:00:00Z')}: Not on the list`);
    expect(q('store-make-approve-44', four)).toBeNull();
    // a store with nothing to check isn't in the card
    expect(q('store-1', card)).toBeNull();
    expect(el.querySelectorAll('[data-testid="store-4"]').length).toBe(2);
    // approved, saying how it was checked (staff only)
    q('store-make-approve-41', four)!.click();
    await settle();
    const ask = q('store-make-approve-41-open', q('store-4', q('stores-makes')!)!)!;
    const how = ask.querySelector('input') as HTMLInputElement;
    expect(how.placeholder).toBe(STORES_ADMIN.makeApproveHow);
    how.value = "On Toyota's dealer locator";
    how.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/store-make', { id: 41, do: 'approve', note: "On Toyota's dealer locator" }]);
    // one shown: checked again, or taken off saying why
    expect(q('store-make-confirm-43', four)).not.toBeNull();
    expect(q('store-make-remove-43', four)).not.toBeNull();
    expect(q('store-make-decline-43', four)).toBeNull();
  });
});

describe("stores: a business's lenders and offers (migration 163)", () => {
  it('lists the lenders to check, says how each is arranged, and approves one saying how it was checked', async () => {
    const { q, sent, settle } = await open();
    const card = q('stores-lenders')!;
    expect(card.querySelector('h2')!.textContent).toBe('Lenders to check (1)');
    expect(card.textContent).toContain(OFFERS.lendersLede);
    expect(q('store-4', card)).toBeNull();
    const five = q('store-5', card)!;
    expect(q('store-lender-51', five)!.textContent).toContain(`Saltbush Motor Finance, Australian credit licence 123456: waiting to be checked (asked ${dateLong('2026-12-28T00:00:00Z')})`);
    expect(q('store-lender-51', five)!.textContent).toContain('Arranged as credit representative 554433.');
    expect(q('store-lender-52', five)!.textContent).toContain('How it was checked: On the ABN register');
    expect(q('store-lender-53', five)!.textContent).toContain(`taken off by us ${dateLong('2026-12-20T00:00:00Z')}: Its licence was cancelled`);
    expect(q('store-lender-remove-53', five)).toBeNull();
    q('store-lender-approve-51', five)!.click();
    await settle();
    const ask = q('store-lender-approve-51-open', q('store-5', q('stores-lenders')!)!)!, how = ask.querySelector('input') as HTMLInputElement;
    expect(how.placeholder).toBe(OFFERS.approveWhy);
    how.value = "On ASIC's register, current";
    how.dispatchEvent(new Event('input'));
    await settle();
    [...ask.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
    await settle();
    expect(sent[0]).toEqual(['/api/admin/store-lender', { id: 51, do: 'approve', note: "On ASIC's register, current" }]);
  });

  it('shows what each offer says, and takes one off saying why; one that is off already has nothing to press', async () => {
    const { q } = await open();
    const five = q('store-5', q('stores-every')!)!;
    expect(q('store-offer-61', five)!.textContent).toContain("Special offer: Free towbar, fitted · Showing · until the end of Thursday 28 January · on every listing it's for · Saved 2 times");
    expect(q('store-offer-61', five)!.textContent).toContain('We fit a towbar before you pick it up.');
    expect(q('store-offer-61', five)!.querySelector('details a')!.getAttribute('href')).toBe('https://photos.example/towbar.jpg');
    expect(q('store-offer-62', five)!.textContent).toContain('7.99% p.a., comparison rate 9.25% p.a. · Saltbush Motor Finance');
    expect(q('store-offer-63', five)!.textContent).toContain('Taken off: Its picture had a phone number on it');
    expect(q('store-offer-off-61', five)).not.toBeNull();
    expect(q('store-offer-off-63', five)).toBeNull();
    // whose job it is: sales and safety
    TestBed.inject(Staff).roles.set(['marketing']);
    expect(TestBed.inject(Staff).can('listing-offer-off')).toBe(false);
    TestBed.inject(Staff).roles.set(['safety']);
    expect(TestBed.inject(Staff).can('store-lender') && TestBed.inject(Staff).can('listing-offer-off')).toBe(true);
  });
});

describe('stores: booking Dealer Ads (migration 149)', () => {
  it('books one for a store on show, opening Admin → Ads with the business chosen, for those whose roles open it', async () => {
    let r = await open();
    const link = r.q('store-dealer-ads', r.q('store-1')!) as HTMLAnchorElement;
    expect(link.textContent!.trim()).toBe(STORES_ADMIN.dealerAds);
    expect(link.getAttribute('href')).toBe('/admin/ads?c=new&store=1#campaign');
    TestBed.resetTestingModule();
    // safety opens the stores page, but not Ads
    staffRoles.splice(0, staffRoles.length, 'safety');
    try {
      r = await open();
      expect(r.q('store-dealer-ads')).toBeNull();
    } finally {
      staffRoles.splice(0, staffRoles.length, 'owner');
    }
  });
});

describe('stores: boosts for dealers (migration 165)', () => {
  const on: AdminBoosts = { on: true, cars: false, each: 16.5, waiting: 1, sold: { n: 3, amount: 135 },
    running: [{ store: 1, name: 'Store 1', listings: 12, cars: false, ends: 'Tuesday 5 January, 4:00 pm (Queensland time)', sale: 17, owner: 'owner-1' }] };

  it("whether they're for sale and for cars, who's boosted, and turning each on or off once it's confirmed", async () => {
    const { q, sent, settle } = await open(on);
    expect(q('boosts-state')!.textContent).toBe(`${BOOSTS.state(true, 16.5)} ${BOOSTS.cars(false)}`);
    expect(q('boosted-1')!.textContent).toBe('Store 1 · 12 listings, until Tuesday 5 January, 4:00 pm (Queensland time)');
    expect(q('boosts-sold')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('1 more is lined up. 3 sold in the last 30 days: $135 before GST.');
    const go = async (id: string, note: string) => {
      q(id)!.click();
      await settle();
      expect(q(`${id}-open`)!.textContent).toContain(note);
      [...q(`${id}-open`)!.querySelectorAll('button')].find((b) => b.textContent?.trim() === STAFF_ACTION.confirm)!.click();
      await settle();
    };
    await go('boosts-off', BOOSTS.offNote);
    await go('boosts-cars', BOOSTS.carsNote);
    expect(sent).toEqual([['/api/admin/boost-settings', { on: false }], ['/api/admin/boost-settings', { cars: true }]]);
  });

  it('off, only turned back on; nobody boosted; and for sales alone', async () => {
    const { q, sent, settle } = await open({ ...on, on: false, cars: true, running: [], waiting: 0, sold: { n: 0, amount: 0 } }, ['sales']);
    expect(q('boosts-state')!.textContent).toBe(`${BOOSTS.state(false, 16.5)} ${BOOSTS.cars(true)}`);
    expect(q('stores-boosts')!.textContent).toContain(BOOSTS.none);
    expect([q('boosts-off'), q('boosts-cars')]).toEqual([null, null]);
    q('boosts-on-open')!.querySelector('button')!.click();
    await settle();
    expect(sent).toEqual([['/api/admin/boost-settings', { on: true }]]);
    TestBed.resetTestingModule();
    const safety = await open(on, ['safety']);
    expect(safety.q('boosts-state')).not.toBeNull();
    expect([safety.q('boosts-off'), safety.q('boosts-cars')]).toEqual([null, null]);
  });
});
