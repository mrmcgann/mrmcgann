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
  http.expectOne((r) => r.url.endsWith('/api/lots/search')).flush(ans);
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

  it('heads the results the Trade Me way: Search within, Refine and the main filters as chips', async () => {
    const { f, el } = await page(false);
    expect(el.querySelector('h1')?.textContent).toBe('Toyota for sale');
    expect(el.querySelector('input[type="search"]')?.getAttribute('placeholder')).toBe('Search within Cars');
    expect(el.querySelector('[data-testid="refine"]')?.textContent?.trim()).toBe('Refine (2)');
    const chips = Array.from(el.querySelectorAll('.rf-chip')).map((c) => c.textContent?.trim());
    expect(chips).toEqual(['Category: Cars', 'All locations', 'Make: Toyota', 'Year: Any', 'Price: Under $40,000', 'Odometer: Any']);
    expect(el.querySelector('.count')?.textContent?.trim()).toBe('Showing 3 results');
    // Trade Me's orders, and a chip opens its own choices
    expect(Array.from((el.querySelector('#sort') as HTMLSelectElement).options).map((o) => o.textContent?.trim()).slice(0, 3)).toEqual(['Sort: Featured first', 'Sort: Lowest price', 'Sort: Highest price']);
    (el.querySelectorAll('.rf-chip')[2] as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelector('.rf-pop')?.getAttribute('aria-label')).toBe('Make');
    expect(el.querySelector('[data-testid="view-results"]')?.textContent?.trim()).toBe('View 3 results');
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
