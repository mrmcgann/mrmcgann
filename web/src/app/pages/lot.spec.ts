import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { Api, type LotBundle } from '../core/api';
import { Session } from '../core/session';
import { LotPage } from './lot';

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

async function page(bundle: LotBundle) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: Api, useValue: {
          lot: () => of(bundle), post: () => of({}),
          get: (path: string) => of(path === '/api/ads' ? { settings: { spots: { lot: true }, placeholder: { lot: true } }, banners: [] } : { state: null }),
        },
      },
      { provide: Session, useValue: { hasCookie: () => false, me: signal(null), profile: signal(null), load: () => Promise.resolve({}) } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '10716' })), snapshot: { queryParamMap: convertToParamMap({}) } } },
    ],
  });
  const f = TestBed.createComponent(LotPage);
  await f.whenStable();
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null };
}

describe('LotPage: a business listing (migration 85)', () => {
  it("with a Premium dealer package: Trade Me's 'about the dealer' section, its own banners in place of the ad spot, and more of its listings", async () => {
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

  it('a private seller: no store, and nothing more', async () => {
    const { q } = await page(privately);
    expect(q('lot-dealer')).toBeNull();
    expect(q('seller-store')).toBeNull();
    expect(q('lot-more')).toBeNull();
    expect(q('seller-card')).not.toBeNull();
  });
});
