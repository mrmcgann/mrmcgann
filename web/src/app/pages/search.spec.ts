import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { SearchPage } from './search';

/** A page of results as the API answers it (cars under $40,000: the heading and chips come with it). */
const answer = {
  lots: [], hasMore: false, page: 1, filters: { cat: 'cars', max: '40000', make: 'Toyota' },
  facets: { total: 3, cats: { cars: 3, boats: 1 }, makes: { Toyota: 3 } }, heading: 'Toyota for sale', chips: [['make', 'Toyota'], ['max', 'Under $40,000']], fees: {},
};

async function page(signedIn: boolean, params: Record<string, string> = { cat: 'cars', max: '40000', make: 'Toyota' }, ans: object = answer) {
  document.cookie = signedIn ? 'tb_in=1; path=/' : 'tb_in=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap(params)), snapshot: { queryParamMap: convertToParamMap({}) } } },
    ],
  });
  const f = TestBed.createComponent(SearchPage);
  const http = TestBed.inject(HttpTestingController);
  f.detectChanges();
  const asked = http.expectOne((r) => r.url.endsWith('/api/lots/search'));
  expect(asked.request.params.has('saved')).toBe(false);
  asked.flush(ans);
  for (const r of http.match((r) => r.url.endsWith('/api/ads'))) r.flush({ settings: {}, banners: [] });
  await f.whenStable();
  f.detectChanges();
  return { f, http, el: f.nativeElement as HTMLElement };
}

describe('SearchPage', () => {
  it('says what a photo search looked for, and offers another photo (register section 82)', async () => {
    history.replaceState({ photo: { thumb: 'data:image/jpeg;base64,AAAA', parts: ['Toyota HiLux'],
      widened: 'Nothing’s listed that matches all of that right now, so we’ve searched for Toyota, Ute instead.' } }, '');
    try {
      const { el } = await page(false);
      const note = el.querySelector('[data-testid="photo-note"]') as HTMLElement;
      expect(note.textContent).toContain('From your photo: Toyota HiLux');
      expect(el.querySelector('[data-testid="photo-widened"]')?.textContent).toBe('Nothing’s listed that matches all of that right now, so we’ve searched for Toyota, Ute instead.');
      expect(note.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
      expect(note.querySelector('button')?.textContent?.trim()).toBe('Try another photo');
    } finally {
      history.replaceState(null, '');
    }
    // a search that didn't come from a photo has no line, and one whose picture isn't the panel's own shows none
    TestBed.resetTestingModule();
    expect((await page(false)).el.querySelector('[data-testid="photo-note"]')).toBeNull();
    history.replaceState({ photo: { thumb: 'javascript:alert(1)', parts: ['Toyota HiLux'], widened: null } }, '');
    try {
      TestBed.resetTestingModule();
      const odd = (await page(false)).el.querySelector('[data-testid="photo-note"]') as HTMLElement;
      expect(odd.querySelector('img')).toBeNull();
    } finally {
      history.replaceState(null, '');
    }
  });
  it('near a place: its chip, and "Nearest first" to sort by (migration 123)', async () => {
    const near = { cat: 'cars', near: 'Toowoomba, QLD 4350', within: '25', sort: 'near' };
    const { el } = await page(false, near, { ...answer, filters: near, chips: [['near', 'Within 25 km of Toowoomba, QLD 4350']] });
    expect(Array.from(el.querySelectorAll('.rf-chip')).map((c) => c.textContent?.trim())[1]).toBe('Within 25 km of Toowoomba, QLD 4350');
    const sort = el.querySelector('#sort') as HTMLSelectElement;
    expect(Array.from(sort.options).at(-1)?.textContent).toBe('Sort: Nearest first');
    expect(sort.value).toBe('near');
    TestBed.resetTestingModule();
    const anywhere = await page(false);
    expect(Array.from((anywhere.el.querySelector('#sort') as HTMLSelectElement).options).map((o) => o.textContent)).not.toContain('Sort: Nearest first');
  });

  it('says the default order can be paid for, and no other order does (migration 165)', async () => {
    const lots = [{ id: 1, title: 'Tipper', status: 'live', category: 'trucks', package: 'basic', boosted: true, start_price: 1, current_bid: 0, bid_count: 0, ends_at: null, state: 'QLD', suburb: 'Yatala', fees: {} }];
    for (const [filters, said] of [[{ cat: 'trucks' }, true], [{ cat: 'trucks', sort: 'price' }, false], [{ cat: 'trucks', view: 'closed' }, false]] as const) {
      TestBed.resetTestingModule();
      const { el } = await page(false, { ...filters }, { ...answer, lots, filters, chips: [] });
      const line = el.querySelector('[data-testid="paid-order"]');
      expect([JSON.stringify(filters), !!line]).toEqual([JSON.stringify(filters), said]);
      if (line) {
        expect(line.textContent).toContain('Sellers can pay to be higher in this order. Featured ones come first.');
        expect(line.querySelector('a')!.getAttribute('href')).toBe('/help#h-buying');
      }
    }
    // nothing found, nothing to say about its order
    TestBed.resetTestingModule();
    expect((await page(false)).el.querySelector('[data-testid="paid-order"]')).toBeNull();
  });

  it('heads the results: Search within, Refine and the main filters as chips', async () => {
    const { f, el } = await page(false);
    expect(el.querySelector('h1')?.textContent).toBe('Toyota for sale');
    expect(el.querySelector('input[type="search"]')?.getAttribute('placeholder')).toBe('Search within Cars');
    expect(el.querySelector('[data-testid="refine"]')?.textContent?.trim()).toBe('Refine (2)');
    const chips = Array.from(el.querySelectorAll('.rf-chip')).map((c) => c.textContent?.trim());
    expect(chips).toEqual(['Category: Cars', 'All locations', 'Make: Toyota', 'Year: Any', 'Price: Under $40,000', 'Odometer: Any']);
    expect(el.querySelector('.count')?.textContent?.trim()).toBe('Showing 3 results');
    // the reference site's orders, and a chip opens its own choices
    expect(Array.from((el.querySelector('#sort') as HTMLSelectElement).options).map((o) => o.textContent?.trim()).slice(0, 3)).toEqual(['Sort: Featured first', 'Sort: Lowest price', 'Sort: Highest price']);
    (el.querySelectorAll('.rf-chip')[2] as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelector('#' + el.querySelector('.rf-pop')?.getAttribute('aria-labelledby'))?.textContent).toBe('Make');
    expect(el.querySelector('[data-testid="view-results"]')?.textContent?.trim()).toBe('View 3 results');
  });

  it('links what goes with it: a motorbike to its parts and clothing, keeping what they suit (migration 155)', async () => {
    const bikes = { cat: 'motorbikes', make: 'Yamaha' };
    const { el } = await page(false, bikes, { ...answer, filters: bikes, heading: 'Yamaha for sale', chips: [['make', 'Yamaha']] });
    const also = el.querySelector('[data-testid="also-see"]') as HTMLElement;
    expect(also.querySelector('span')?.textContent).toBe('Also see');
    expect(Array.from(also.querySelectorAll('a')).map((a) => [a.textContent?.trim(), a.getAttribute('href')])).toEqual([
      ['Motorbike parts & accessories', '/auctions?cat=motorbike-parts&make=Yamaha'], ['Motorbike helmets & clothing', '/auctions?cat=motorbike-gear']]);
    // nothing goes with a caravan
    TestBed.resetTestingModule();
    const vans = { cat: 'caravans' };
    expect((await page(false, vans, { ...answer, filters: vans, heading: 'Caravans & motorhomes for sale', chips: [] })).el.querySelector('[data-testid="also-see"]')).toBeNull();
  });

  it('saves the search for a member, and says so', async () => {
    const { f, http, el } = await page(true);
    const save = el.querySelector('[data-testid="save-search"]') as HTMLButtonElement;
    expect(save.textContent).toBe('Save this search');
    save.click();
    const req = http.expectOne((r) => r.url.endsWith('/api/saved-searches'));
    expect(req.request.body).toEqual({ label: 'Toyota for sale', query: { cat: 'cars', max: '40000', make: 'Toyota' } });
    req.flush({ ok: true });
    await f.whenStable();
    f.detectChanges();
    expect(save.textContent).toBe('Saved. We’ll alert you to new matches');
    expect(save.disabled).toBe(true);
  });

  describe('one of their saved searches (migration 153)', () => {
    const ID = '0d0e0f00-1111-4222-8333-444455550001';
    const lot = (id: number, published_at: string | null) => ({
      id, title: `Toyota HiLux ${id}`, category: 'cars', make: 'Toyota', status: 'live', kind: 'ute', backdrop: 'sky', suburb: 'Rocklea', state: 'QLD', start_price: 1000, current_bid: 0, bid_count: 0,
      has_reserve: false, ends_at: new Date(Date.now() + 86_400_000 * 5).toISOString(), fees: { pay_mode: 'direct' }, cover_path: null, published_at,
    });
    const lots = [lot(3, '2026-12-27T01:00:00.5+00:00'), lot(2, '2026-12-26T09:30:00+10:00'), lot(1, '2026-12-20T01:00:00+00:00'), lot(4, null)];
    const SINCE = '2026-12-25T23:00:00.123456+00:00';
    const params = { cat: 'cars', make: 'Toyota', sort: 'newest', saved: ID };
    const saved = { ...answer, lots, hasMore: true, filters: { cat: 'cars', make: 'Toyota', sort: 'newest' } };
    const seen = (r: { url: string }) => r.url.endsWith(`/api/saved-searches/${ID}/seen`);

    it('says how many are new since they last looked, and marks each one', async () => {
      const { f, http, el } = await page(true, params, saved);
      // which one it is stays in the address: the search itself is asked for as anyone's
      const post = http.expectOne(seen);
      expect(post.request.method).toBe('POST');
      expect(el.querySelector('[data-testid="saved-note"]')).toBeNull();
      post.flush({ ok: true, id: ID, label: 'Toyota', since: SINCE, new_count: 2 });
      await f.whenStable();
      f.detectChanges();
      const note = el.querySelector('[data-testid="saved-note"]') as HTMLElement;
      expect(note.querySelector('.pn-words')!.textContent!.trim()).toBe('Your saved search. 2 new listings since you last looked.');
      expect(note.querySelector('a')!.getAttribute('href')).toBe('/watchlist#searches');
      const cards = [...el.querySelectorAll('tb-lot-card')];
      expect(cards.map((c) => c.querySelector('[data-testid="card-mark"]')?.textContent ?? null)).toEqual(['New listing', 'New listing', null, null]);
      // it's saved already
      const save = el.querySelector('[data-testid="save-search"]') as HTMLButtonElement;
      expect(save.textContent).toBe('Saved. We’ll alert you to new matches');
      expect(save.disabled).toBe(true);
    });

    it('stays the same search in another order or on another page, and stops being it once it is changed', async () => {
      const { f, http, el } = await page(true, params, saved);
      http.expectOne(seen).flush({ ok: true, id: ID, label: 'Toyota', since: SINCE, new_count: 2 });
      await f.whenStable();
      f.detectChanges();
      expect((el.querySelector('nav[aria-label="Pages"] a') as HTMLAnchorElement).getAttribute('href')).toBe(`/auctions?cat=cars&make=Toyota&sort=newest&saved=${ID}&page=2`);
      const router = TestBed.inject(Router);
      const went: Record<string, unknown>[] = [];
      router.navigate = ((_: unknown[], extras?: { queryParams: Record<string, unknown> }) => { went.push(extras!.queryParams); return Promise.resolve(true); }) as Router['navigate'];
      f.componentInstance.sort('price');
      f.componentInstance.apply({ max: '20000' });
      expect(went[0]).toEqual({ cat: 'cars', make: 'Toyota', sort: 'price', saved: ID });
      expect(went[1]).toEqual({ cat: 'cars', make: 'Toyota', sort: 'newest', max: '20000' });
    });

    it('is just the search for anyone else: signed out, gone, or an address that names nothing', async () => {
      const out = await page(false, params, saved);
      out.http.expectNone(seen);
      expect(out.el.querySelectorAll('tb-lot-card').length).toBe(4);
      expect(out.el.querySelector('[data-testid="card-mark"]')).toBeNull();
      TestBed.resetTestingModule();
      const gone = await page(true, params, saved);
      gone.http.expectOne(seen).flush({ error: "We couldn't find that saved search." }, { status: 404, statusText: 'Not Found' });
      await gone.f.whenStable();
      gone.f.detectChanges();
      expect(gone.el.querySelector('[data-testid="saved-note"]')).toBeNull();
      expect((gone.el.querySelector('[data-testid="save-search"]') as HTMLButtonElement).textContent).toBe('Save this search');
      TestBed.resetTestingModule();
      const odd = await page(true, { ...params, saved: 'everything' }, saved);
      odd.http.expectNone((r) => r.url.includes('/seen'));
    });
  });

  it('carries the search the words were read as, and searches within the category it found (register section 123)', async () => {
    const read = { ...answer, page: 1, hasMore: true, filters: { cat: 'cars', make: 'Toyota', model: 'HiLux', max: '30000', q: '"arb"' } };
    const { el } = await page(false, { q: 'hilux arb under 30k' }, read);
    // the next page asks with the filters, never the words again: those left over are in quotes
    expect((el.querySelector('nav[aria-label="Pages"] a') as HTMLAnchorElement).getAttribute('href')).toBe('/auctions?cat=cars&make=Toyota&model=HiLux&max=30000&q=%22arb%22&page=2');
    const input = el.querySelector('tb-search-box input[name="q"]') as HTMLInputElement;
    expect(input.value).toBe('hilux arb under 30k');
    expect(input.placeholder).toBe('Search within Cars');
    expect((el.querySelector('tb-search-box input[name="cat"]') as HTMLInputElement).value).toBe('cars');
  });

  it('asks someone signed out to sign in first, then brings them back', async () => {
    const { el } = await page(false);
    const router = TestBed.inject(Router);
    let went: unknown[] = [];
    router.navigate = ((commands: unknown[], extras?: unknown) => { went = [commands, extras]; return Promise.resolve(true); }) as Router['navigate'];
    (el.querySelector('[data-testid="save-search"]') as HTMLButtonElement).click();
    expect(went[0]).toEqual(['/signin']);
    expect((went[1] as { queryParams: { next: string } }).queryParams.next).toBe('/');
  });
});
