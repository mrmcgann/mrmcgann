import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { DIRECTORY_WORDS } from '@/lib/dealerDirectory';
import { Api } from '../core/api';
import { DealersPage } from './dealers';
import { DealerCategoriesPage } from './dealer-categories';

const dealer = (slug: string, name: string, extra: Record<string, unknown> = {}) => ({
  slug, name, logo_url: null, colour: '#0B6E4F', street: null, suburb: 'Yatala', state: 'QLD', postcode: null, phone: null, listings: 0, ...extra,
});
/** A suburb's page as the API serves it (GET /api/dealers): three dealers, Queensland's suburbs and kinds. */
const yatala = {
  total: 3, page: 1, pages: 1, per: 24,
  dealers: [
    dealer('abe-utes', 'Abe Utes', { listings: 1 }),
    dealer('bea-boats', 'Bea Boats', { logo_url: 'https://photos.example/storage/store-images/u/logo.png', phone: '(07) 3123 4567', listings: 12 }),
    dealer('dirk-motors', 'Dirk Motors', { street: '12 Example Street', postcode: '4207' }),
  ],
  states: [{ state: 'NSW', dealers: 4 }, { state: 'QLD', dealers: 9 }],
  towns: [{ slug: 'mount-gravatt-east', name: 'Mount Gravatt East', dealers: 2 }, { slug: 'yatala', name: 'Yatala', dealers: 3 }],
  types: [{ type: 'trucks', dealers: 1 }, { type: 'boats', dealers: 2 }, { type: 'cars', dealers: 5 }],
  town: { slug: 'yatala', name: 'Yatala', dealers: 3 },
};

async function open(params: Record<string, string>, query: Record<string, string>, get: (path: string, p?: Record<string, string>) => Observable<unknown>) {
  const asked: Record<string, string>[] = [];
  const went: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Api, useValue: { get: (path: string, p?: Record<string, string>) => { asked.push({ path, ...(p || {}) }); return get(path, p); } } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)), queryParamMap: of(convertToParamMap(query)) } }],
  });
  const router = TestBed.inject(Router);
  router.navigate = ((cmds: unknown[], extras?: unknown) => { went.push([cmds, extras]); return Promise.resolve(true); }) as typeof router.navigate;
  const f = TestBed.createComponent(DealersPage);
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  return { el, q, asked, went, f };
}

describe('the dealer directory (migration 110)', () => {
  it("shows a suburb's dealers A to Z, each with its address, phone and listings, and the other suburbs", async () => {
    const { el, q, asked } = await open({ a: 'qld', b: 'Yatala' }, {}, () => of(yatala));
    expect(asked).toEqual([{ path: '/api/dealers', page: '1', state: 'QLD', town: 'yatala' }]);
    expect(q('dd-title')!.textContent).toBe('Dealers in Yatala, Queensland.');
    expect([...el.querySelectorAll('.dd-crumbs a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Dealer directory', '/dealers'], ['Queensland', '/dealers/qld']]);
    expect(el.querySelector('.dd-crumbs [aria-current="page"]')!.textContent).toBe('Yatala');
    expect(q('dd-found')!.textContent).toContain('3 dealers found');
    expect(q('dd-found')!.textContent).toContain(DIRECTORY_WORDS.note);
    expect([...el.querySelectorAll('.dd-name')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Abe Utes', '/stores/abe-utes'], ['Bea Boats', '/stores/bea-boats'], ['Dirk Motors', '/stores/dirk-motors']]);
    expect(q('dd-dirk-motors')!.textContent).toContain('12 Example Street, Yatala QLD 4207');
    expect(q('dd-abe-utes')!.textContent).toContain('Yatala QLD');
    expect(q('dd-phone-bea-boats')!.getAttribute('href')).toBe('tel:0731234567');
    expect(q('dd-bea-boats')!.querySelector('img')!.getAttribute('src')).toBe('https://photos.example/storage/store-images/u/logo.png');
    expect(q('dd-abe-utes')!.querySelector('.dd-logo')!.textContent!.trim()).toBe('A');
    expect(q('dd-bea-boats')!.querySelector('.dd-count')!.textContent).toBe('12 listings');
    expect(q('dd-bea-boats')!.querySelector('.dd-count')!.getAttribute('href')).toBe('/stores/bea-boats#listings');
    // the other suburbs in the state, never its own; no kinds on a suburb's page
    const towns = q('dd-towns')!;
    expect(towns.querySelector('h2')!.textContent).toBe('Other suburbs in Queensland');
    expect([...towns.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([['Mount Gravatt East (2)', '/dealers/qld/mount-gravatt-east']]);
    expect(q('dd-types')).toBeNull();
    expect(q('dd-pages')).toBeNull();
  });

  it("shows a state's suburbs and its kinds of dealer, in the marketplace's order", async () => {
    const { q } = await open({ a: 'qld' }, {}, () => of({ ...yatala, town: null }));
    expect(q('dd-title')!.textContent).toBe('Dealers in Queensland.');
    expect(q('dd-towns')!.querySelector('h2')!.textContent).toBe('Suburbs in Queensland');
    expect(q('dd-towns')!.querySelectorAll('a').length).toBe(2);
    expect([...q('dd-types')!.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Car dealers in Queensland (5)', '/dealers/qld/cars'], ['Boat dealers in Queensland (2)', '/dealers/qld/boats'], ['Truck dealers in Queensland (1)', '/dealers/qld/trucks']]);
  });

  it('shows a kind across Australia, by state', async () => {
    const { q, asked } = await open({ a: 'boats' }, {}, () => of({ ...yatala, town: null }));
    expect(asked[0]).toEqual({ path: '/api/dealers', page: '1', type: 'boats' });
    expect(q('dd-title')!.textContent).toBe('Boat dealers in Australia.');
    expect(q('dd-states')!.querySelector('h2')!.textContent).toBe('Boat dealers by state');
    expect([...q('dd-states')!.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/dealers/nsw/boats', '/dealers/qld/boats']);
  });

  it('searches by state and name with a plain form, on to the state\'s page', async () => {
    const { q, went, asked } = await open({}, { state: 'nsw', q: '  top   end ' }, () => of({ ...yatala, total: 0, dealers: [], pages: 1, town: null }));
    // the plain form's state, read from the address
    expect(asked[0]).toEqual({ path: '/api/dealers', page: '1', state: 'NSW', q: 'top end' });
    expect(q('dd-title')!.textContent).toBe('Dealers in New South Wales.');
    expect((q('dd-state') as HTMLSelectElement).value).toBe('NSW');
    expect(q('dd-empty')!.textContent).toContain(DIRECTORY_WORDS.noMatch);
    expect(q('dd-empty')!.querySelector('a')!.getAttribute('href')).toBe('/dealers/nsw');
    const form = q('dd-search') as HTMLFormElement;
    expect(form.getAttribute('action')).toBe('/dealers');
    expect(form.getAttribute('method')).toBe('get');
    (q('dd-state') as HTMLSelectElement).value = 'QLD';
    (q('dd-q') as HTMLInputElement).value = 'Bea';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(went).toEqual([[['/dealers/qld'], { queryParams: { q: 'Bea' } }]]);
  });

  it('pages through 24 at a time', async () => {
    const { q } = await open({ a: 'qld' }, { page: '2' }, () => of({ ...yatala, page: 2, pages: 3, town: null }));
    const pages = q('dd-pages')!;
    expect(pages.textContent).toContain('Page 2 of 3');
    expect([...pages.querySelectorAll('a')].map((a) => [a.getAttribute('rel'), a.getAttribute('href')])).toEqual([['prev', '/dealers/qld'], ['next', '/dealers/qld?page=3']]);
  });

  it('says when there\'s nobody yet: a state, a kind, or the whole directory', async () => {
    let t = await open({ a: 'tas' }, {}, () => of({ ...yatala, total: 0, dealers: [], town: null }));
    expect(t.q('dd-empty')!.textContent).toContain('No dealers in Tasmania yet.');
    TestBed.resetTestingModule();
    t = await open({ a: 'nt', b: 'caravans' }, {}, () => of({ ...yatala, total: 0, dealers: [], town: null }));
    expect(t.q('dd-empty')!.textContent).toContain('No caravan & motorhome dealers in the Northern Territory yet.');
    TestBed.resetTestingModule();
    t = await open({}, {}, () => of({ ...yatala, total: 0, dealers: [], states: [], town: null }));
    expect(t.q('dd-empty')!.textContent).toContain(DIRECTORY_WORDS.empty);
    expect(t.q('dd-empty')!.querySelector('a')!.getAttribute('href')).toBe('/account/store');
  });

  it("isn't a page for a place or kind there isn't, and doesn't ask the API for one that can't be", async () => {
    let t = await open({ a: 'queensland' }, {}, () => of(yatala));
    expect(t.el.querySelector('tb-not-found-body')).not.toBeNull();
    expect(t.asked.length).toBe(0);
    TestBed.resetTestingModule();
    t = await open({ a: 'qld', b: 'nowhere' }, {}, () => throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(t.el.querySelector('tb-not-found-body')).not.toBeNull();
    TestBed.resetTestingModule();
    t = await open({ a: 'qld' }, { page: 'two' }, () => of(yatala));
    expect(t.el.querySelector('tb-not-found-body')).not.toBeNull();
    expect(t.asked.length).toBe(0);
  });
});

describe('all dealer categories (migration 110)', () => {
  it('lists every state, suburb and kind of dealer, each with how many', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: Api, useValue: { get: () => of({
        total: 12, states: [{ state: 'NSW', dealers: 4 }, { state: 'QLD', dealers: 8 }],
        towns: [{ state: 'NSW', slug: 'penrith', name: 'Penrith', dealers: 4 }, { state: 'QLD', slug: 'yatala', name: 'Yatala', dealers: 5 },
          { state: 'QLD', slug: 'boats', name: 'Boats', dealers: 1 }, { state: 'QLD', slug: 'mount-gravatt-east', name: 'Mount Gravatt East', dealers: 3 }],
        types: [{ type: 'trucks', dealers: 2 }, { type: 'boats', dealers: 3 }, { type: 'utes', dealers: 1 }],
        state_types: [{ state: 'QLD', type: 'boats', dealers: 3 }, { state: 'NSW', type: 'trucks', dealers: 2 }],
      }) } }],
    });
    const f = TestBed.createComponent(DealerCategoriesPage);
    await f.whenStable();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const links = (id: string) => [...el.querySelector(`[data-testid="${id}"]`)!.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(el.querySelector('h1')!.textContent).toBe('All dealer categories.');
    expect(links('dc-states')).toEqual([['New South Wales (4)', '/dealers/nsw'], ['Queensland (8)', '/dealers/qld']]);
    // each suburb under its state; never one a kind's address would hide
    expect(links('dc-towns')).toEqual([['Penrith (4)', '/dealers/nsw/penrith'], ['Yatala (5)', '/dealers/qld/yatala'], ['Mount Gravatt East (3)', '/dealers/qld/mount-gravatt-east']]);
    expect([...el.querySelectorAll('[data-testid="dc-towns"] h3')].map((h) => h.textContent)).toEqual(['New South Wales', 'Queensland']);
    expect(links('dc-types')).toEqual([['Boat dealers in Australia (3)', '/dealers/boats'], ['Truck dealers in Australia (2)', '/dealers/trucks'],
      ['Truck dealers in New South Wales (2)', '/dealers/nsw/trucks'], ['Boat dealers in Queensland (3)', '/dealers/qld/boats']]);
  });
});
