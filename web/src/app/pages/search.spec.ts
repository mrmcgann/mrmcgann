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
  facets: { total: 3, cats: { cars: 3, boats: 1 }, makes: { Toyota: 3 } }, heading: 'Toyota', chips: [['make', 'Toyota'], ['max', 'Under $40,000']], fees: {},
};

async function page(signedIn: boolean) {
  document.cookie = signedIn ? 'tb_in=1; path=/' : 'tb_in=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ cat: 'cars', max: '40000', make: 'Toyota' })), snapshot: { queryParamMap: convertToParamMap({}) } } },
    ],
  });
  const f = TestBed.createComponent(SearchPage);
  const http = TestBed.inject(HttpTestingController);
  f.detectChanges();
  http.expectOne((r) => r.url.endsWith('/api/lots/search')).flush(answer);
  for (const r of http.match((r) => r.url.endsWith('/api/ads'))) r.flush({ settings: {}, banners: [] });
  await f.whenStable();
  f.detectChanges();
  return { f, http, el: f.nativeElement as HTMLElement };
}

describe('SearchPage', () => {
  it('heads the results the Trade Me way, with each filter as a chip to take off', async () => {
    const { el } = await page(false);
    expect(el.querySelector('h1')?.textContent).toBe('Toyota');
    const chips = Array.from(el.querySelectorAll('.active-chip')).map((c) => c.getAttribute('aria-label'));
    expect(chips).toEqual(['Remove Toyota', 'Remove Under $40,000']);
    // taking the make off takes its model with it
    expect(el.querySelector('.active-chip')?.getAttribute('href')).toBe('/auctions?cat=cars&max=40000');
  });

  it('saves the search for a member, and says so', async () => {
    const { f, http, el } = await page(true);
    const save = el.querySelector('[data-testid="save-search"]') as HTMLButtonElement;
    expect(save.textContent).toBe('Save this search');
    save.click();
    const req = http.expectOne((r) => r.url.endsWith('/api/saved-searches'));
    expect(req.request.body).toEqual({ label: 'Toyota', query: { cat: 'cars', max: '40000', make: 'Toyota' } });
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
