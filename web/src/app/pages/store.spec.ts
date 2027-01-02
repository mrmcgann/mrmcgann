import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../core/api';
import { StorePage } from './store';

const ends = () => new Date(Date.now() + 86_400_000 * 5).toISOString();
const lot = (id: number, title: string, category: string, make: string | null = null) => ({
  id, title, category, make, status: 'live', kind: null, backdrop: 'sky', suburb: 'Rocklea', state: 'QLD', start_price: 1000, current_bid: 0, bid_count: 0,
  has_reserve: false, ends_at: ends(), fees: { pay_mode: 'direct' }, cover_path: null,
});
/** A store's page as the API serves it: its own pages, and 8 listings in two categories. */
const served = {
  store: {
    id: 1, slug: 'bea-trucks', name: 'Bea Trucks', tagline: 'Ex-fleet trucks', colour: '#0B6E4F', abn: null, licence: null, phone: '07 3000 0000', website: null,
    suburb: 'Rocklea', state: 'QLD', about: null, logo_url: null, banner_url: null,
    pages: [{ title: 'Opening hours', body: 'Monday to Friday 8 am to 5 pm\nSaturday 8 am to noon' }, { title: 'Payment and pick-up', body: 'Bank transfer, then pick it up.' }],
  },
  member: 'beatrucks', id_verified: true, since: '2026-01-05T00:00:00Z', summary: { positive: 0, neutral: 0, negative: 0, total: 0, percent: null }, listings: [],
  lots: [
    lot(1, 'Isuzu NPR 300 tipper', 'trucks', 'Isuzu'), lot(2, 'Hino 500 tray', 'trucks', 'Hino'), lot(3, 'Isuzu FRR pantech', 'trucks', 'Isuzu'),
    lot(4, 'Fuso Canter crew cab', 'trucks', 'Fuso'), lot(5, 'Hino 300 tipper', 'trucks', 'Hino'), lot(6, 'Tandem plant trailer', 'trailers'),
    lot(7, 'Tag trailer 10 t', 'trailers'), lot(8, 'Isuzu NQR fridge', 'trucks', 'Isuzu'),
  ],
  fees: {},
};

async function page(query: Record<string, string> = {}, body: unknown = served) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: { get: () => of(body) } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ slug: 'bea-trucks' })), snapshot: { queryParamMap: convertToParamMap(query) } } },
    ],
  });
  const f = TestBed.createComponent(StorePage);
  await f.whenStable();
  f.detectChanges();
  return f;
}
const cards = (el: HTMLElement) => el.querySelectorAll('[data-testid="store-lots"] tb-lot-card').length;

/** The same store with three banners (migration 66): one to a category, one to a search, one to nowhere. */
const promoted = {
  ...served,
  store: {
    ...served.store,
    promos: [
      { path: 'u/promo-1.jpg', url: 'https://photos.example/store-images/u/promo-1.jpg', alt: 'Trailers on sale', cat: 'trailers' },
      { path: 'u/promo-2.jpg', url: 'https://photos.example/store-images/u/promo-2.jpg', alt: 'Isuzu trucks', q: 'isuzu' },
      { path: 'u/promo-3.jpg', url: 'https://photos.example/store-images/u/promo-3.jpg', alt: 'Open Saturdays' },
    ],
  },
};

/** Its map as the API gives it (migration 166): its pin, and a picture for each step. */
const mapped = { lat: -27.5552, lng: 153.0041, steps: [0, 1, 2, 3].map((i) => ({ light: `/api/stores/bea-trucks/map/0123456789ab-${i}-light.webp`, dark: `/api/stores/bea-trucks/map/0123456789ab-${i}-dark.webp` })) };

describe('StorePage', () => {
  it("shows its pin on our own map with directions (migration 166), and search engines where it is; without a pin, neither", async () => {
    const f = await page({}, { ...served, store: { ...served.store, street: '12 Example Street', postcode: '4106', lat: mapped.lat, lng: mapped.lng, map: mapped } });
    const el = f.nativeElement as HTMLElement;
    const box = el.querySelector('[data-testid="store-map"]')!;
    expect(box.querySelector('h2')!.textContent).toBe('Where to find us.');
    expect(box.querySelector('[data-testid="store-map-picture"]')!.getAttribute('src')).toBe(mapped.steps[1].light);
    expect(box.querySelector('[data-testid="store-map-address"]')!.textContent).toBe('12 Example Street, Rocklea QLD 4106');
    expect(box.querySelector('[data-testid="store-map-elsewhere"]')).toBeNull();
    const said = [...document.head.querySelectorAll('script[type="application/ld+json"]')].map((x) => x.textContent).join('');
    expect(said).toContain('"geo":{"@type":"GeoCoordinates","latitude":-27.5552,"longitude":153.0041}');
    TestBed.resetTestingModule();
    const g = await page();
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-map"]')).toBeNull();
    expect([...document.head.querySelectorAll('script[type="application/ld+json"]')].map((x) => x.textContent).join('')).not.toContain('GeoCoordinates');
  });

  it("shows its address and the dealer directory's page for its suburb (migration 110); without a place, neither", async () => {
    const f = await page({}, { ...served, store: { ...served.store, street: '12 Example Street', postcode: '4106', suburb: 'Mount Gravatt East' } });
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="store-address"]')!.textContent).toBe('12 Example Street, Mount Gravatt East QLD 4106');
    const more = el.querySelector('[data-testid="store-more-dealers"]')!;
    expect(more.textContent).toBe('More dealers in Mount Gravatt East ›');
    expect(more.getAttribute('href')).toBe('/dealers/qld/mount-gravatt-east');
    TestBed.resetTestingModule();
    const g = await page({}, { ...served, store: { ...served.store, suburb: null, state: null } });
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-address"]')).toBeNull();
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-more-dealers"]')).toBeNull();
  });

  it("says what makes it's an authorised dealer for, each to its dealers in the store's state (migration 111); none, none shown", async () => {
    const f = await page({}, { ...served, makes: [{ make: 'Isuzu', slug: 'isuzu', categories: ['trucks'] }, { make: 'Toyota', slug: 'toyota', categories: ['buses', 'cars'] }] });
    const el = f.nativeElement as HTMLElement;
    const box = el.querySelector('[data-testid="store-makes"]')!;
    expect(box.querySelector('h2,h3,.boxh')!.textContent).toBe('Authorised dealer for');
    expect([...box.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Isuzu (trucks)', '/dealers/make/isuzu/qld'], ['Toyota (cars and buses)', '/dealers/make/toyota/qld']]);
    TestBed.resetTestingModule();
    const g = await page({}, { ...served, makes: [] });
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-makes"]')).toBeNull();
  });

  it('shows its top picks first, in its own order, side by side, each still under Selling now (migration 108); none, none shown', async () => {
    const f = await page({}, { ...served, top_picks: [5, 2], picks: [served.lots[4], served.lots[1]] });
    const el = f.nativeElement as HTMLElement;
    const box = el.querySelector('[data-testid="store-picks"]') as HTMLElement;
    expect(box.getAttribute('role')).toBe('region');
    expect(box.querySelector('h2')!.textContent).toBe('Top picks.');
    expect([...box.querySelectorAll('tb-lot-card .ttl')].map((t) => t.textContent!.trim())).toEqual(['Hino 300 tipper', 'Hino 500 tray']);
    // before the listings, which still have all eight
    expect(box.compareDocumentPosition(el.querySelector('#listings')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cards(el)).toBe(8);
    TestBed.resetTestingModule();
    const g = await page({}, { ...served, top_picks: [], picks: [] });
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-picks"]')).toBeNull();
  });

  it("lists its other locations after its top picks, each in its own colours, linking to its page (migration 109); none, none shown", async () => {
    const locations = [
      { slug: 'bea-trucks-yatala', name: 'Bea Trucks Yatala', logo_path: 'u2/logo.png', logo_url: 'https://photos.example/store-images/u2/logo.png', colour: '#FFC93C',
        suburb: 'Yatala', state: 'QLD', listings: 12 },
      { slug: 'bea-trucks-toowoomba', name: 'Bea Trucks Toowoomba', logo_path: null, logo_url: null, colour: '#1D1D1F', suburb: null, state: 'QLD', listings: 1 },
      { slug: 'bea-trucks-dalby', name: 'Bea Trucks Dalby', logo_path: null, logo_url: null, colour: '#0B6E4F', suburb: 'Dalby', state: null, listings: 0 },
    ];
    const f = await page({}, { ...served, top_picks: [5], picks: [served.lots[4]], locations });
    const el = f.nativeElement as HTMLElement;
    const box = el.querySelector('[data-testid="store-locations"]') as HTMLElement;
    expect(box.getAttribute('role')).toBe('region');
    expect(box.querySelector('h2')!.textContent).toBe('Explore our ranges at other locations.');
    const yatala = box.querySelector('[data-testid="store-location-bea-trucks-yatala"]') as HTMLAnchorElement;
    expect(yatala.getAttribute('href')).toBe('/stores/bea-trucks-yatala');
    expect(yatala.textContent).toContain('Bea Trucks Yatala');
    expect(yatala.textContent).toContain('Yatala QLD · 12 listings');
    // a light colour reads in dark ink, a dark one in white; the logo says nothing more than the name beside it
    expect(yatala.style.color).not.toBe('rgb(255, 255, 255)');
    expect((box.querySelector('[data-testid="store-location-bea-trucks-toowoomba"]') as HTMLElement).style.color).toBe('rgb(255, 255, 255)');
    expect(yatala.querySelector('img')!.getAttribute('alt')).toBe('');
    expect(box.querySelector('[data-testid="store-location-bea-trucks-toowoomba"]')!.textContent).toContain('QLD · 1 listing');
    expect(box.querySelector('[data-testid="store-location-bea-trucks-dalby"]')!.textContent).toContain('Dalby · Nothing live right now');
    // after its top picks, before its listings
    const picks = el.querySelector('[data-testid="store-picks"]')!;
    expect(picks.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.compareDocumentPosition(el.querySelector('#listings')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    TestBed.resetTestingModule();
    const g = await page({}, { ...served, locations: [] });
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-locations"]')).toBeNull();
  });

  it("shows its dealer services (migration 107): each one's own page, or ask them; none, none shown", async () => {
    const services = [{ kind: 'parts', link: 'https://beatrucks.example/parts' }, { kind: 'workshop', link: null }, { kind: 'insurance', link: null }];
    const f = await page({}, { ...served, store: { ...served.store, services } });
    const el = f.nativeElement as HTMLElement;
    const box = el.querySelector('[data-testid="store-services"]') as HTMLElement;
    expect(box.querySelector('b')!.textContent).toBe('Dealer services');
    // the reference site's order, whatever order they came in
    expect([...box.querySelectorAll('.dsv-tile b')].map((b) => b.textContent)).toEqual(['Workshop & servicing', 'Parts & accessories', 'Insurance']);
    const view = box.querySelector('[data-testid="service-view-parts"]') as HTMLAnchorElement;
    expect([view.getAttribute('href'), view.getAttribute('rel')]).toEqual(['https://beatrucks.example/parts', 'noopener noreferrer nofollow']);
    // nothing to email from here: ask them, with their contact details beside
    expect(box.querySelector('button')).toBeNull();
    expect(box.querySelector('[data-testid="service-workshop"]')!.textContent).toContain('Ask them about it');
    expect(box.querySelector('[data-testid="services-warranty"]')).toBeNull();
    TestBed.resetTestingModule();
    const g = await page({}, { ...served, store: { ...served.store, services: [] } });
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-services"]')).toBeNull();
  });

  it('shows its opening hours on its own clock, and that it takes trade-ins (migration 79)', async () => {
    const hours = { mon: ['08:30', '17:30'], tue: ['08:30', '17:30'], sat: ['09:00', '12:00'], sun: null };
    const f = await page({}, { ...served, store: { ...served.store, state: 'VIC', hours, trade_ins: true } });
    const el = f.nativeElement as HTMLElement;
    const box = el.querySelector('[data-testid="store-hours"]') as HTMLElement;
    expect(box.querySelector('b')!.textContent).toContain('Opening hours');
    expect(box.querySelector('b')!.textContent).toContain('· Melbourne time');
    expect([...box.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['8:30 am to 5:30 pm', '8:30 am to 5:30 pm', 'Closed', 'Closed', 'Closed', '9:00 am to 12:00 pm', 'Closed']);
    expect(el.querySelector('[data-testid="store-trade-ins"]')!.textContent).toBe('Trade-ins welcome');
    // none set, none shown
    TestBed.resetTestingModule();
    const g = await page();
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-hours"]')).toBeNull();
    expect((g.nativeElement as HTMLElement).querySelector('[data-testid="store-trade-ins"]')).toBeNull();
  });

  it("shows the store's banners one at a time, each saying what it says, with a button for each and a pause button", async () => {
    const f = await page({}, promoted);
    const el = f.nativeElement as HTMLElement;
    const slides = [...el.querySelectorAll('[data-testid="store-promos"] .store-promo')] as HTMLElement[];
    expect(slides.map((x) => x.hidden)).toEqual([false, true, true]);
    expect(slides.map((x) => x.querySelector('img')?.getAttribute('alt'))).toEqual(['Trailers on sale', 'Isuzu trucks', 'Open Saturdays']);
    expect(slides[0].querySelector('a')?.getAttribute('href')).toBe('/stores/bea-trucks?cat=trailers#listings');
    expect(slides[2].querySelector('a')).toBeNull();
    const dots = el.querySelectorAll('[data-testid="store-promos"] .store-promo-dot');
    expect([...dots].map((d) => d.getAttribute('aria-label'))).toEqual(['Show banner 1 of 3', 'Show banner 2 of 3', 'Show banner 3 of 3']);
    (dots[1] as HTMLButtonElement).click();
    f.detectChanges();
    expect(slides.map((x) => x.hidden)).toEqual([true, false, true]);
  });
  it("a banner narrows the store's listings to its category or search", async () => {
    const f = await page({}, promoted);
    const el = f.nativeElement as HTMLElement;
    expect(cards(el)).toBe(8);
    (el.querySelector('[data-testid="store-promos"] .store-promo a') as HTMLAnchorElement).click();
    f.detectChanges();
    expect(cards(el)).toBe(2);
    (el.querySelectorAll('[data-testid="store-promos"] .store-promo-dot')[1] as HTMLButtonElement).click();
    f.detectChanges();
    (el.querySelectorAll('[data-testid="store-promos"] .store-promo a')[1] as HTMLAnchorElement).click();
    f.detectChanges();
    expect(cards(el)).toBe(3);
    expect((el.querySelector('[data-testid="store-search"] input') as HTMLInputElement).value).toBe('isuzu');
  });
  it("starts where a banner's address points, and shows how to see everything again (fewer than 7 listings too)", async () => {
    const few = { ...promoted, lots: served.lots.slice(4) };
    const f = await page({ cat: 'trailers' }, few);
    const el = f.nativeElement as HTMLElement;
    expect(cards(el)).toBe(2);
    expect(el.querySelector('[data-testid="store-search"]')).not.toBeNull();
  });
  it("ignores a category in the address that the marketplace doesn't sell", async () => {
    const few = { ...promoted, lots: served.lots.slice(4) };
    const el = (await page({ cat: 'utes' }, few)).nativeElement as HTMLElement;
    expect(cards(el)).toBe(4);
    expect(el.querySelector('[data-testid="store-search"]')).toBeNull();
  });
  it("shows the store's own pages beside its contact details, each opened in place (migration 65)", async () => {
    const el = (await page()).nativeElement as HTMLElement;
    const pages = el.querySelectorAll('[data-testid="store-pages"] details');
    expect(pages.length).toBe(2);
    expect(pages[0].querySelector('summary')?.textContent).toBe('Opening hours');
    expect(pages[0].querySelector('p')?.textContent).toBe('Monday to Friday 8 am to 5 pm\nSaturday 8 am to noon');
    expect(el.querySelector('[data-testid="store-contact"]')?.textContent).toContain('call or email the business about an asking price');
  });
  it('searches the store by words and category, on the page', async () => {
    const f = await page();
    const el = f.nativeElement as HTMLElement;
    expect(cards(el)).toBe(8);
    const chips = [...el.querySelectorAll('[data-testid="store-search"] button')].map((b) => b.textContent?.trim());
    expect(chips).toEqual(['All (8)', 'Trucks (6)', 'Trailers (2)']);
    const input = el.querySelector('[data-testid="store-search"] input') as HTMLInputElement;
    input.value = 'isuzu';
    input.dispatchEvent(new Event('input'));
    f.detectChanges();
    expect(cards(el)).toBe(3);
    (el.querySelectorAll('[data-testid="store-search"] button')[2] as HTMLButtonElement).click();
    f.detectChanges();
    expect(cards(el)).toBe(0);
    expect(el.querySelector('[data-testid="store-lots"]')?.textContent).toContain('Nothing in this store matches that.');
    (el.querySelector('[data-testid="store-lots"] .btn') as HTMLButtonElement).click();
    f.detectChanges();
    expect(cards(el)).toBe(8);
  });
});
