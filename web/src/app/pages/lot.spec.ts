import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { Api, type LotBundle } from '../core/api';
import { Session } from '../core/session';
import { financeView, offerSums, specialView, type OfferContext } from '@/lib/listingOffers';
import { LotPage } from './lot';
import { fakeApi } from '../../testing/fake-api';
import { quietLive } from '../../testing/live';

const days = (n: number) => new Date(Date.now() + 86_400_000 * n).toISOString();
const card = (id: number, title: string, rank = 0) => ({
  id, title, category: 'cars', kind: 'ute', make: 'Toyota', status: 'live', method: 'classified', asking_price: 30000 + id, start_price: 30000 + id,
  suburb: 'Wacol', state: 'QLD', backdrop: 'sky', bid_count: 0, current_bid: 0, has_reserve: false, ends_at: days(30), fees: { pay_mode: 'direct' },
  cover_path: null, promo_rank: rank,
});
const open = { mon: ['07:00', '19:00'], tue: ['07:00', '19:00'], wed: ['07:00', '19:00'], thu: ['07:00', '19:00'], fri: ['07:00', '19:00'], sat: ['07:00', '19:00'], sun: ['07:00', '19:00'] };
/** A business's asking-price listing as GET /api/lots/{id} has it (tests/fixtures/api/lot-branded.json), its store with a
 *  Premium dealer package: its branding, and more of its listings. */
const branded = {
  lot: {
    ...card(10716, '2018 Toyota HiLux SR5 dual cab'), year: 2018, model: 'HiLux', suburb: 'Fortitude Valley', views: 40, seller_type: 'business',
    starts_at: days(-5), take: 'One owner, full service history.', pickup: 'pickup', pay_methods: ['bank'], show_phone: true,
  },
  photos: [], questions: [], corrections: [], watchers: 0, history: [], fees: {}, similar: [],
  more: [card(10599, '2017 Ford Ranger XLT 3.2', 2), card(10701, '2017 Hino 500 Series FG 1628 Curtainsider', 2)],
  seller: {
    name: 'westside', since: '2026-01-05T00:00:00Z', id_verified: true, business: true, summary: { positive: 51, neutral: 0, negative: 1, total: 52, percent: 98 },
    store: {
      slug: 'westside-trucks', name: 'Westside Trucks', colour: '#0B6E4F', licence: 'QLD motor dealer licence 3402222', logo_path: 'u/logo.png', forms: null,
      logo_url: 'https://photos.example/storage/store-images/u/logo.png', branded: true, tagline: 'Tippers, tilt trays and prime movers',
      about: 'A family business selling work trucks out of Wacol since 1998.', banner_path: 'u/banner.png', banner_url: 'https://photos.example/storage/store-images/u/banner.png',
      website: 'https://westsidetrucks.example', suburb: 'Wacol', state: 'QLD', hours: open, listings: 8,
      standard_text: 'Westside Trucks has sold work trucks from Wacol since 1998.\n\nFinance and delivery Australia-wide.',
      promos: [{ path: 'u/promo.png', url: 'https://photos.example/storage/store-images/u/promo.png', alt: 'Tippers ready for work', q: 'tipper' }],
    },
  },
} as unknown as LotBundle;
const unbranded = {
  ...branded,
  seller: { ...branded.seller!, store: { slug: 'westside-trucks', name: 'Westside Trucks', colour: '#0B6E4F', licence: null, logo_path: null, logo_url: null, forms: null, branded: false } },
} as unknown as LotBundle;
const privately = { ...branded, more: [], seller: { ...branded.seller!, business: false, store: null } } as unknown as LotBundle;
/** Its dealer services (migration 107): its workshop's page, and finance, trade-ins and warranties to ask about; it takes trade-ins. */
const serviced = (status = 'live') => ({
  ...branded, lot: { ...branded.lot, status },
  seller: { ...branded.seller!, store: { ...branded.seller!.store!, forms: status === 'live' ? { viewing: false, note: null, trade_in: true, state: 'QLD', days: [] } : null,
    services: [{ kind: 'workshop', link: 'https://westsidetrucks.example/service' }, { kind: 'trade_ins', link: null }, { kind: 'finance', link: null }, { kind: 'warranties', link: null }] } },
}) as unknown as LotBundle;

async function page(bundle: LotBundle, o: { me?: Record<string, unknown>; again?: () => LotBundle } = {}) {
  const told = quietLive(), read: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      told.provider,
      {
        provide: Api, useValue: fakeApi({
          lot: () => of(bundle), post: () => of({}),
          get: (path: string) => {
            read.push(path);
            return of(path === '/api/ads' ? { settings: { spots: { lot: true }, placeholder: { lot: true } }, banners: [] } : path === '/api/lots/10716' && o.again ? o.again() : { state: o.me ?? null });
          },
        }),
      },
      { provide: Session, useValue: { hasCookie: () => !!o.me, signedIn: signal(!!o.me), me: signal(null), profile: signal(null), load: () => Promise.resolve({}) } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '10716' })), snapshot: { queryParamMap: convertToParamMap({}) } } },
    ],
  });
  const f = TestBed.createComponent(LotPage);
  await f.whenStable();
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, f, told, read, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

/** Its special offer and its finance offer (migration 163), as the API says them. */
const at: OfferContext = { store: 'Westside Trucks', state: 'QLD', ask: true, on: 'asking' };
const figures = { rate: 7.99, deposit: 10, term: 60, balloon: 30, setup: 395, monthly: 10 };
const offers = {
  special: specialView({ title: 'Free towbar, fitted', subtitle: null, body: 'We fit a towbar before you pick it up.', link: null, last_day: '2027-01-28' }, at),
  finance: financeView({ ...figures, title: 'Low-rate finance on late models', subtitle: null, link: null, last_day: '2027-01-28', conditions: null, business_only: false, comparison: 9.25, basis: 30000, secured: true,
    lender: { name: 'Saltbush Motor Finance', licence: '123456', how: 'exempt', own_no: null }, sums: offerSums(figures, 40716) }, at),
};
const ours = { weekly: 155, amount: 40716, months: 60, rate: 7.5, comparison_rate: 8.1, basis: '$30,000 over 5 years', buyNow: false };

/** Where its business is on our own map (migration 166): its pin with the address it's for, and the pictures. */
const placed = (bundle: LotBundle, lot: Record<string, unknown> = {}) => ({
  ...bundle, lot: { ...bundle.lot, ...lot },
  seller: { ...bundle.seller!, store: { ...bundle.seller!.store!, pin: { lat: -27.5943, lng: 152.9282, street: '12 Example Street', suburb: 'Wacol', state: 'QLD', postcode: '4076' },
    map: { lat: -27.5943, lng: 152.9282, steps: [0, 1, 2, 3].map((n) => ({ light: `/api/stores/westside-trucks/map/0123456789ab-${n}-light.webp`, dark: '' })) } } },
}) as unknown as LotBundle;

describe("A business's listing: where it is on the map (migration 166)", () => {
  it('shows its map and address with any store, and says so when this listing is kept somewhere else', async () => {
    const { q } = await page(placed(unbranded, { suburb: 'Wacol' }));
    expect(q('lot-seller')!.contains(q('lot-map'))).toBe(true);
    expect(q('store-map-picture')!.getAttribute('src')).toBe('/api/stores/westside-trucks/map/0123456789ab-1-light.webp');
    expect(q('store-map-address')!.textContent).toBe('12 Example Street, Wacol QLD 4076');
    expect(q('store-map-elsewhere')).toBeNull();
    TestBed.resetTestingModule();
    const other = await page(placed(branded));
    expect(other.q('store-map-elsewhere')!.textContent).toBe('This listing is in Fortitude Valley, QLD, not at this address. Ask them where you can see it.');
    TestBed.resetTestingModule();
    expect((await page(branded)).q('lot-map')).toBeNull();
    TestBed.resetTestingModule();
    expect((await page(privately)).q('lot-map')).toBeNull();
  });
});

describe("LotPage: a business's special and finance offers (migration 163)", () => {
  it('shows them with its price, in place of our lenders\' estimate, and asks about each from there', async () => {
    const { el, f, q } = await page({ ...branded, offers, finance: ours } as unknown as LotBundle);
    expect(q('special-offer')!.textContent).toContain('Free towbar, fitted');
    // with the price: before how to buy safely
    expect(q('special-offer')!.compareDocumentPosition(q('asking-safe')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const box = q('lot-finance')!;
    expect(box.querySelector('[data-testid="finance-offer-title"]')!.textContent).toBe('Low-rate finance on late models');
    expect(box.textContent).not.toContain('$155');
    expect(q('lot-finance-compare')!.textContent).toBe('Compare other lenders');
    q('special-offer')!.click();
    f.detectChanges();
    q('special-offer-ask')!.click();
    f.detectChanges();
    expect((q('asking-message') as HTMLTextAreaElement).value).toBe("Hi, I'd like to know more about your offer: Free towbar, fitted.");
    q('finance-offer-ask')!.click();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(q('enquiry-finance')!.getAttribute('aria-checked')).toBe('true');
    expect(el.querySelectorAll('tb-special-offer').length).toBe(1);
  });

  it("our lenders' estimate when the business shows none, and neither offer once the listing has closed", async () => {
    let r = await page({ ...branded, offers: null, finance: ours } as unknown as LotBundle);
    expect(r.q('lot-finance')!.textContent).toContain('$155');
    expect(r.q('special-offer')).toBeNull();
    expect(r.q('enquiry-finance')).toBeNull();
    TestBed.resetTestingModule();
    r = await page({ ...branded, lot: { ...branded.lot, status: 'sold' }, offers } as unknown as LotBundle);
    expect(r.q('special-offer')).toBeNull();
    expect(r.q('lot-finance')).toBeNull();
  });
});

describe('LotPage: a business listing (migration 85)', () => {
  it("with a Premium dealer package: the reference site's 'about the dealer' section, its own banners in place of the ad spot, and more of its listings", async () => {
    const { el, q } = await page(branded);
    expect(q('lot-seller')!.querySelector('h2')!.textContent).toBe('About the dealer');
    const box = q('lot-dealer')!;
    expect(box.textContent).toContain('Westside Trucks');
    expect(box.textContent).toContain('Tippers, tilt trays and prime movers');
    expect(q('dealer-about')!.textContent).toBe('A family business selling work trucks out of Wacol since 1998.');
    expect(q('dealer-banner')!.getAttribute('style')).toContain('banner.png');
    expect(box.querySelector('img.ldb-logo')!.getAttribute('src')).toBe('https://photos.example/storage/store-images/u/logo.png');
    expect(box.textContent).toContain('Wacol, QLD');
    expect(box.textContent).toContain('QLD motor dealer licence 3402222');
    expect(box.textContent).toContain('98% positive feedback (52)');
    // its hours today, on its own clock (open every day here), worked out in the browser
    expect(q('dealer-today')!.textContent).toBe('Open today 7:00 am to 7:00 pm (Brisbane time)');
    expect(q('dealer-store')!.getAttribute('href')).toBe('/stores/westside-trucks');
    expect(q('dealer-store')!.textContent).toBe("View dealer's other listings ›");
    const site = q('dealer-website') as HTMLAnchorElement;
    expect([site.getAttribute('href'), site.getAttribute('rel'), site.getAttribute('target'), site.textContent])
      .toEqual(['https://westsidetrucks.example', 'noopener noreferrer nofollow', '_blank', "Visit the dealer's website ›"]);
    // no phone in the box: calls go through the asking box's "Show phone number" (counted for the dealer's numbers)
    expect(box.textContent).not.toMatch(/\d{2} \d{4} \d{4}/);
    // ad-free: its own banners, labelled as its own, and no ad spot
    expect(q('ad-lot')).toBeNull();
    expect(el.querySelector('tb-ad-slot')).toBeNull();
    expect(q('dealer-promos')!.querySelector('.ad-tag')!.textContent).toBe('From Westside Trucks');
    expect(q('dealer-promos')!.querySelector('img')!.getAttribute('alt')).toBe('Tippers ready for work');
    // its standard text (migration 86) at the end of the description, after the listing's own words
    const desc = q('lot-description')!;
    expect(q('lot-standard')!.textContent).toBe('Westside Trucks has sold work trucks from Wacol since 1998.\n\nFinance and delivery Australia-wide.');
    expect(desc.textContent!.indexOf('One owner, full service history.')).toBeLessThan(desc.textContent!.indexOf('Westside Trucks has sold'));
    // more of its listings, and every one it has
    const more = q('lot-more')!;
    expect(more.querySelector('h2')!.textContent).toBe('More from Westside Trucks');
    expect(more.querySelectorAll('tb-lot-card').length).toBe(2);
    const all = more.querySelector('a.more') as HTMLAnchorElement;
    expect([all.getAttribute('href'), all.textContent]).toEqual(['/stores/westside-trucks', 'See all 8 listings ›']);
  });

  it("without one: the store's band and the site's ad spot as before, and more of its listings", async () => {
    const { el, q } = await page(unbranded);
    expect(q('lot-seller')!.querySelector('h2')!.textContent).toBe('About the seller');
    expect(q('lot-dealer')).toBeNull();
    expect(q('lot-standard')).toBeNull();
    expect(q('seller-store')!.textContent).toContain('Westside Trucks');
    expect(el.querySelector('tb-ad-slot')).not.toBeNull();
    expect(q('dealer-promos')).toBeNull();
    const all = q('lot-more')!.querySelector('a.more') as HTMLAnchorElement;
    expect([all.getAttribute('href'), all.textContent]).toEqual(['/stores/westside-trucks', "View seller's other listings ›"]);
  });

  it("its dealer services (migration 107): each one's own page, or asked about in the email to the business", async () => {
    const { f, q } = await page(serviced());
    const box = q('dealer-box-services')!;
    expect(box.querySelector('h3,h4,.boxh')!.textContent).toBe('Dealer services');
    expect([...box.querySelectorAll('.dsv-tile b')].map((b) => b.textContent)).toEqual(['Workshop & servicing', 'Trade-ins', 'Finance', 'Warranties']);
    const view = q('service-view-workshop') as HTMLAnchorElement;
    expect([view.getAttribute('href'), view.getAttribute('rel'), view.getAttribute('target')]).toEqual(['https://westsidetrucks.example/service', 'noopener noreferrer nofollow', '_blank']);
    expect(q('services-warranty')!.textContent).toBe("You don't need a warranty to keep any consumer guarantee rights you have: where they apply, they're free.");
    // "Ask about finance": the email to the business, about it, ready to send
    (q('service-ask-finance') as HTMLButtonElement).click();
    f.detectChanges();
    const message = q('asking-message') as HTMLTextAreaElement;
    expect(message.value).toBe("Hi, I'd like to ask about finance.");
    expect(document.activeElement).toBe(message);
    // trade-ins, for a business that takes them: its trade-in form
    (q('service-ask-trade_ins') as HTMLButtonElement).click();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(q('enquiry-trade_in')!.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(q('trade-year'));
  });

  it('its dealer services once it has closed: nothing to press, ask them', async () => {
    const { q } = await page(serviced('sold'));
    expect(q('dealer-box-services')).not.toBeNull();
    expect(q('service-ask-finance')).toBeNull();
    expect(q('service-finance')!.textContent).toContain('Ask them about it');
    expect(q('service-view-workshop')).not.toBeNull();
  });

  it('a private seller: no store, and nothing more', async () => {
    const { q } = await page(privately);
    expect(q('lot-dealer')).toBeNull();
    expect(q('seller-store')).toBeNull();
    expect(q('lot-more')).toBeNull();
    expect(q('seller-card')).not.toBeNull();
  });
});

describe("LotPage: a listing's video (migration 124)", () => {
  it('shows its YouTube video with its photos, waiting for Play, and none when it has none', async () => {
    const photos = [{ url: 'https://photos.example/lot-photos/10716/1.jpg' }, { url: 'https://photos.example/lot-photos/10716/2.jpg' }];
    let { q, el } = await page({ ...privately, photos, lot: { ...privately.lot, youtube: 'dQw4w9WgXcQ' } } as unknown as LotBundle);
    expect(q('gallery-video')).not.toBeNull();
    expect(q('gallery-play-video')).not.toBeNull();
    expect(el.querySelector('iframe')).toBeNull();
    TestBed.resetTestingModule();
    ({ q } = await page({ ...privately, photos } as unknown as LotBundle));
    expect(q('gallery-video')).toBeNull();
  });
});

describe('the listing page: making an offer (migration 150)', () => {
  it('a private seller\'s listing that takes offers has the box; one that doesn\'t has none', async () => {
    const { q } = await page({ ...privately, lot: { ...privately.lot, seller_type: 'private', takes_offers: true } } as unknown as LotBundle);
    expect(q('make-offer')!.textContent).toContain('Make an offer');
    TestBed.resetTestingModule();
    const other = await page(privately);
    expect(other.q('make-offer')).toBeNull();
  });
});

describe('LotPage: a vehicle\'s background check (migration 157)', () => {
  const done = { state: 'done', at: '2026-12-28T00:10:00Z', owing_at: '2026-12-28T00:10:00Z', vin_end: '123456', stolen: false, written_off: 'none', registered: 'registered', rego_state: 'QLD',
    rego_until: '2027-03-14', owing: true, owing_waiting: false } as const;
  const checked = (background: unknown, more: Record<string, unknown> = {}) => ({ ...privately, background,
    lot: { ...privately.lot, registration: 'registered', rego_plate: 'ABC12D', rego_state: 'QLD', write_off_status: 'none', takes_offers: true, seller_type: 'private', ...more } }) as unknown as LotBundle;

  it('shows it under what it is, and in a few words where they contact the seller', async () => {
    const { el, q } = await page(checked(done));
    expect(q('lot-background')!.textContent).toContain('Money owing recorded');
    expect(q('lot-check')!.textContent).toContain('Money owing recorded');
    expect(q('lot-check')!.getAttribute('href')).toBe('/lot/10716#background');
    const order = [...el.querySelectorAll('[data-testid="lot-background"], [data-testid="lot-details"]')].map((x) => x.getAttribute('data-testid'));
    expect(order).toEqual(['lot-background', 'lot-details']);
    // its plate's in the details; what's recorded of a write-off is in the check, not twice
    expect(q('lot-details')!.textContent).toContain('ABC12D');
    expect(q('lot-details')!.textContent).not.toContain('Write-off');
    expect(q('lot-stolen')).toBeNull();
    expect(q('make-offer')).not.toBeNull();
  });

  it('recorded as stolen: said in place of every way to buy it or reach its seller', async () => {
    const { q, el } = await page(checked({ ...done, stolen: true }));
    expect(q('lot-stolen')!.textContent).toContain("Don't buy it.");
    // said once, not again under the line
    expect(q('background-stolen')!.textContent!.trim()).toMatch(/Recorded as stolen$/);
    expect(q('lot-check')).toBeNull();
    expect(q('make-offer')).toBeNull();
    expect(q('lot-finance')).toBeNull();
    expect(q('safe-market')).toBeNull();
    expect(q('safe-advice')).not.toBeNull();
    expect(el.querySelector('tb-asking-box')).toBeNull();
  });

  it('none for a part, and no short line until it\'s been read', async () => {
    let x = await page(checked(null));
    expect(x.q('lot-background')).toBeNull();
    expect(x.q('lot-check')).toBeNull();
    TestBed.resetTestingModule();
    x = await page(checked({ state: 'none', need: 'vin' }));
    expect(x.q('lot-background')!.textContent).toContain("the seller hasn't given its VIN");
    expect(x.q('lot-check')).toBeNull();
    expect(x.q('lot-details')!.textContent).toContain('Write-off');
  });
});

describe("LotPage: a car's safety stars (migration 158)", () => {
  const rated = (ratings: unknown) => ({ ...privately, ratings }) as unknown as LotBundle;
  const model = { name: 'Mazda CX-5', series: null, from: 2012, to: 2017, overall: null, driver: 4, others: 4, avoid: 4, group: 'SUV - Medium', pick: false };

  it('shows them after its details', async () => {
    const { el, q } = await page(rated({ safety: { edition: 2021, year: 2015, model: 'CX-5', models: [model] } }));
    expect(q('lot-ratings')!.querySelector('h2')!.textContent).toBe('Safety rating');
    expect(q('lot-ratings')!.textContent).toContain('4 out of 5 for protecting its driver');
    const order = [...el.querySelectorAll('[data-testid="lot-details"], [data-testid="lot-ratings"], [data-testid="lot-description"]')].map((x) => x.getAttribute('data-testid'));
    expect(order).toEqual(['lot-details', 'lot-ratings', 'lot-description']);
  });

  it("nothing for anything else, or a car too old to have any", async () => {
    expect((await page(rated(null))).q('lot-ratings')).toBeNull();
    TestBed.resetTestingModule();
    expect((await page(rated({ safety: { edition: 2021, year: 1985, model: 'Corona', models: [] } }))).q('lot-ratings')).toBeNull();
  });
});

describe('a truck on its own page', () => {
  const truck = (lot: Record<string, unknown>) => ({ ...unbranded, lot: { ...unbranded.lot, category: 'trucks', kind: 'tipper', title: '2024 Hino 300 616 tipper', make: 'Hino', model: '300 Series', year: 2024, odometer: 18200,
    transmission: 'Automatic', fuel: 'Diesel', gvm_kg: 11000, engine_hp: 240, tare_kg: 5200, ...lot } }) as unknown as LotBundle;

  it('says each detail once: its own groups carry only what the details above them have not', async () => {
    const { el } = await page(truck({}));
    const text = el.textContent!;
    expect(text).toContain('240 hp');
    expect(text).toContain('5,200 kg');
    expect(text.split('11,000 kg').length - 1).toBe(2);   // its chip and its row
    expect(text).not.toContain('Listing details');
  });

  it("plus GST: the full price as big beside it, and no loan worked out for one with no price (migration 164)", async () => {
    const gst = 'The seller is registered for GST:';
    const asked = await page(truck({ gst_status: 'inc' }));
    expect(asked.q('lot-payment')!.textContent).toContain(`${gst} the price includes it`);
    TestBed.resetTestingModule();
    const one = await page(truck({ price_type: 'plus_gst', asking_price: 49500, start_price: 49500, gst_status: 'inc' }));
    expect([one.q('asking-price')!.textContent, one.q('asking-full')!.textContent]).toEqual(['$45,000 + GST', '$49,500']);
    expect(one.q('lot-payment')!.textContent).toContain(`${gst} the full price includes it`);
    TestBed.resetTestingModule();
    const two = await page(truck({ price_type: 'poa', asking_price: null, start_price: 0, condition: 'new', registration: 'unregistered', gst_status: 'inc' }));
    expect(two.q('asking-price')!.textContent).toBe('Price on application');
    expect(two.q('lot-payment')!.textContent).toContain(`${gst} when you ask for the price, ask for the one with GST in it.`);
    expect(two.el.textContent).not.toMatch(/\$0\b/);
  });
});

describe('LotPage: having a vehicle checked first (migration 160)', () => {
  const with_ = (o: object) => ({ ...privately, background: { state: 'done', at: '2026-12-28T00:10:00Z', stolen: false, written_off: 'none', registered: 'registered', owing: false, owing_at: '2026-12-28T00:10:00Z' }, inspect: true, report: { price: 24.95 }, ...o }) as unknown as LotBundle;

  it('books an inspection and buys its history report, right under its background check', async () => {
    const { q } = await page(with_({}));
    const rows = q('lot-background')!.querySelector('tb-before-you-buy')!;
    expect(rows).not.toBeNull();
    expect(q('lot-beside')).toBeNull();
    expect(q('lot-inspection')!.getAttribute('href')).toBe('/inspections?lot=10716');
    expect(q('lot-report')!.getAttribute('href')).toBe('/history-report?lot=10716');
    expect(q('lot-report')!.textContent).toContain('$24.95');
  });

  it('in a section of their own when there\'s no check to be under, and only the one that\'s on', async () => {
    const { q } = await page(with_({ background: null, report: null }));
    expect(q('lot-background')).toBeNull();
    expect(q('lot-beside')!.querySelector('h2')!.textContent).toBe('Have it checked first');
    expect(q('lot-inspection')).not.toBeNull();
    expect(q('lot-report')).toBeNull();
  });

  it('neither once it\'s closed, on one recorded as stolen, or while both are off', async () => {
    for (const o of [{ lot: { ...branded.lot, status: 'sold' } }, { background: { state: 'done', at: '2026-12-28T00:10:00Z', stolen: true } }, { inspect: false, report: null }]) {
      TestBed.resetTestingModule();
      const { q, el } = await page(with_(o));
      expect(el.querySelector('tb-before-you-buy')).toBeNull();
      expect(q('lot-beside')).toBeNull();
    }
  });
});

describe('LotPage: an auction as it closes (build 25)', () => {
  const auction = { ...privately, lot: { ...privately.lot, method: 'auction', asking_price: null, start_price: 500, current_bid: 800, bid_count: 3, rev: 9, has_reserve: false, reserve_met: true, leader: 'Bilohi Trkuoduo', ends_at: new Date(Date.now() + 60_000).toISOString() } } as unknown as LotBundle;
  const sold = { id: 10716, rev: 12, status: 'sold' as const, current_bid: 850, start_price: 500, bid_count: 4, sold_price: 850, sold_via: 'auction', winner: 'Lusa Tino', leader: 'Lusa Tino', ends_at: new Date(Date.now() - 1000).toISOString(),
    bids: [{ amount: 850, created_at: new Date().toISOString(), is_auto: false, bidder_mask: 'Lusa Tino' }] };
  const mine = { my_max: 850, mask: 'Lusa Tino', is_seller: false, watched: false, questions: [], purchases: [], invoice_id: null };
  const settle = async (f: { detectChanges: () => void }, ms = 30) => { await new Promise((r) => setTimeout(r, ms)); f.detectChanges(); };

  it("shows it's sold everywhere on the page at once, and whoever bought it their purchase straight away", async () => {
    const { el, f, q, told, read } = await page(auction, { me: mine, again: () => auction });
    const asked = () => read.filter((p) => p === '/api/lots/10716/me').length;
    expect(told.asked[0]).toBe('/api/live?l=10716.9&h=1');
    const before = asked();
    told.tell(sold);
    await settle(f);
    expect(q('sold-box')!.textContent).toContain('You bought it.');
    expect(q('bid-history')!.textContent).toContain('$850');
    expect(asked()).toBe(before + 1);
    // read again from the edge, which still has it from before: the page goes on showing what it's been told
    expect(read).toContain('/api/lots/10716');
    expect(q('sold-box')).not.toBeNull();
    expect(el.textContent).not.toContain('Place bid');
  });

  it("somebody who only looked asks for nothing of their own", async () => {
    const { f, q, told, read } = await page(auction, { me: { ...mine, my_max: null, mask: null }, again: () => auction });
    const before = read.filter((p) => p === '/api/lots/10716/me').length;
    told.tell(sold);
    await settle(f);
    expect(q('sold-box')).not.toBeNull();
    expect(read.filter((p) => p === '/api/lots/10716/me')).toHaveLength(before);
    expect(read).not.toContain('/api/lots/10716');   // not in the same moment as everybody else
  });

  it('a late bid moves the close at the top of the page too', async () => {
    const { el, f, told } = await page(auction, {});
    const top = () => /Closes: [^·]*? time/.exec(el.querySelector('.mlot')!.textContent!)![0];
    const was = top();
    told.tell({ ...sold, status: 'live', winner: null, sold_price: null, ends_at: new Date(Date.now() + 3 * 3_600_000).toISOString() });
    await settle(f);
    expect(top()).not.toBe(was);
  });
});
