import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SHOWROOM_PAGE } from '@/lib/newCars';
import type { Lot } from '@/lib/types';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { Site, type ShowroomState } from '../core/site';
import { signal } from '@angular/core';
import { NewCarsPage, NewMakePage, NewModelPage } from './new-cars';

const lot = (id: number, more: Partial<Lot> = {}): Lot => ({
  id, title: `Car ${id}`, category: 'cars', kind: 'ute', make: 'Toyota', model: 'HiLux', status: 'live', method: 'classified', price_type: 'asking', asking_price: 58990, start_price: 58990, current_bid: 0, bid_count: 0,
  condition: 'new', state: 'QLD', suburb: 'Yatala', starts_at: '2026-12-20T00:00:00Z', ends_at: '2027-03-20T00:00:00Z', ...more,
} as unknown as Lot);
async function open<T>(page: new () => T, params: Record<string, string>, get: (path: string) => Observable<unknown>, showroom: ShowroomState | null = { show: 'ours' }) {
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Site, useValue: { config: { publicOrigin: 'https://tyrebiter.com.au', showroom }, photo: (p: string) => p, storeImage: (p: string) => p } },
      { provide: Session, useValue: { hasCookie: () => false, signedIn: signal(false), me: signal(null), profile: signal(null), load: async () => null } },
      { provide: Api, useValue: { get: (path: string) => { asked.push(path); return get(path); } } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)), queryParamMap: of(convertToParamMap({})) } }],
  });
  const f = TestBed.createComponent(page);
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  return { el, q: (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null, asked, robots: () => document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null };
}
const beside = { used: 14, dealers: { total: 6, items: [{ slug: 'southside', name: 'Southside Motors', logo_url: null, colour: '#0B6E4F', suburb: 'Yatala', state: 'QLD' }] },
  articles: [{ id: 1, slug: 'hilux', section: 'reviews', title: 'Living with a HiLux', author: 'Jo Marsh', words: 900, published_at: '2026-12-20T00:00:00Z' }] };

describe('the New Car Showroom (migration 168)', () => {
  it('is every make there are new cars and demonstrators of, new ones by type, and what’s just listed', async () => {
    const { q, asked, robots } = await open(NewCarsPage, {}, () => of({ makes: [{ make: 'Ford', slug: 'ford', models: 1, new: 0, demo: 1 }, { make: 'Toyota', slug: 'toyota', models: 3, new: 12, demo: 2 }], new: 12, demo: 3,
      kinds: [{ kind: 'ute', n: 9 }, { kind: 'suv', n: 3 }], latest: [lot(1), lot(2, { condition: 'demo' })] }));
    expect(asked).toEqual(['/api/new-cars']);
    expect(q('showroom-make-toyota')!.getAttribute('href')).toBe('/new-cars/toyota');
    expect(q('showroom-make-toyota')!.textContent).toBe('Toyota3 models12 new, 2 demonstrators');
    expect(q('showroom-make-ford')!.textContent).toBe('Ford1 model1 demonstrator');
    expect([...q('showroom-kinds')!.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Ute (9)', '/auctions?cat=cars&type=ute&cond=new'], ['SUV (3)', '/auctions?cat=cars&type=suv&cond=new']]);
    expect(q('showroom-latest')!.querySelectorAll('tb-lot-card').length).toBe(2);
    expect(q('showroom-all-demo')!.getAttribute('href')).toBe('/auctions?cat=cars&cond=demo');
    expect(robots()).toBeNull();
  });

  it('opens a partner’s showroom instead, when that’s what our team chose', async () => {
    const { q, el, robots } = await open(NewCarsPage, {}, () => of({ makes: [], new: 0, demo: 0, kinds: [], latest: [] }), { show: 'partner', name: 'Sample Motoring', url: 'https://motoring.example/new' });
    expect(q('showroom-partner')!.textContent).toContain('Sample Motoring');
    const go = [...el.querySelectorAll('a')].find((a) => a.getAttribute('href') === 'https://motoring.example/new')!;
    expect([go.textContent, go.getAttribute('target'), go.getAttribute('rel')]).toEqual(["Open Sample Motoring's showroom", '_blank', 'noopener noreferrer']);
    expect(robots()).toBe('noindex');
  });

  it('says so while there’s nothing in it, and offers to save the search', async () => {
    const { q, robots } = await open(NewCarsPage, {}, () => of({ makes: [], new: 0, demo: 0, kinds: [], latest: [] }), null);
    expect(q('showroom-none')!.textContent).toContain(SHOWROOM_PAGE.none);
    expect(q('showroom-none')!.querySelector('a')!.getAttribute('href')).toBe('/auctions?cat=cars&cond=new');
    expect(robots()).toBe('noindex');
  });

  it('a make: its models, each with what one here asks or a price that says where it’s for, and what’s beside it', async () => {
    const { q, asked } = await open(NewMakePage, { make: 'toyota' }, () => of({ ...beside, slug: 'toyota', make: 'Toyota', new: 3, demo: 1, latest: [lot(1)], models: [
      { model: 'HiLux', slug: 'hilux', kind: 'ute', new: 3, demo: 1, here_from: 58990, picture_url: 'https://photos.example/lot-photos/a.jpg' }, { model: 'Corolla', slug: 'corolla', kind: 'hatch', new: 0, demo: 0, from: 33990, state: 'NSW' }] }));
    expect(asked).toEqual(['/api/new-cars/toyota']);
    expect(q('showroom-title')!.textContent).toBe('New Toyota.');
    expect(q('showroom-model-hilux')!.getAttribute('href')).toBe('/new-cars/toyota/hilux');
    expect(q('showroom-model-hilux')!.textContent).toBe('HiLux3 new, 1 demonstratorFrom $58,990 here');
    expect(q('showroom-model-corolla')!.textContent).toBe('CorollaNone here right nowFrom $33,990 drive-away in NSW');
    expect(q('showroom-model-corolla')!.querySelector('svg')).not.toBeNull();
    expect(q('showroom-dealers')!.textContent).toContain("Who's authorised to sell Toyota");
    expect(q('showroom-dealer-southside')!.getAttribute('href')).toBe('/stores/southside');
    expect(q('showroom-dealers')!.querySelector('a.more')!.getAttribute('href')).toBe('/dealers/make/toyota');
    expect(q('showroom-articles')!.querySelector('a.more')!.getAttribute('href')).toBe('/reviews-advice/reviews?make=toyota');
    expect(q('showroom-used')!.textContent).toBe('Used Toyota for sale (14) ›');
    expect(q('showroom-used')!.getAttribute('href')).toBe('/auctions?cat=cars&make=Toyota&cond=used');
  });

  it('a model: every one here, and a data company’s versions, whole prices with where and when they’re for', async () => {
    const { q } = await open(NewModelPage, { make: 'toyota', model: 'hilux' }, () => of({ ...beside, make_slug: 'toyota', make: 'Toyota', slug: 'hilux', model: 'HiLux', new: 1, demo: 0, items: [lot(1)],
      versions: { year: 2026, state: 'NSW', source: 'Sample Car Data', at: '2026-12-29T18:00:00Z', rows: [{ name: 'Workmate', price: 41990, seats: 5 }, { name: 'SR5', seats: 5, tow_kg: 3500 }] } }));
    expect(q('showroom-items')!.querySelectorAll('tb-lot-card').length).toBe(1);
    const cells = [...q('showroom-versions')!.querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(cells).toEqual([['Version', 'Workmate', 'SR5'], ['Drive-away price', '$41,990', 'Ask the dealer'], ['Seats', '5', '5'], ['Towing, braked', '–', '3,500 kg']]);
    expect(q('showroom-note')!.textContent).toContain('for a private buyer in New South Wales, from Sample Car Data on 30 December 2026');
  });

  it('a make or model there’s nothing new of says so, and isn’t found', async () => {
    const { q, robots } = await open(NewModelPage, { make: 'toyota', model: 'camry' }, () => throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(q('showroom-missing')!.textContent).toContain(SHOWROOM_PAGE.missing);
    expect(robots()).toBe('noindex');
    TestBed.resetTestingModule();
    const odd = await open(NewMakePage, { make: 'Not A Make!' }, () => of({}));
    expect(odd.asked).toEqual([]);
    expect(odd.q('showroom-missing')).not.toBeNull();
  });
});
