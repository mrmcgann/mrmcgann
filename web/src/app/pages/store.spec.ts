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

async function page() {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: { get: () => of(served) } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ slug: 'bea-trucks' })) } },
    ],
  });
  const f = TestBed.createComponent(StorePage);
  await f.whenStable();
  f.detectChanges();
  return f;
}
const cards = (el: HTMLElement) => el.querySelectorAll('[data-testid="store-lots"] tb-lot-card').length;

describe('StorePage', () => {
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
