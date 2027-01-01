import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Api } from '../core/api';
import { SearchBox } from './search-box';
import { fakeApi } from '../../testing/fake-api';

/** What the API suggests for "bea t" (GET /api/lots/search/suggest): a kind, a make, and a store by name (migration 66). */
const lines = [
  { kind: 'type', label: 'Beavertail', sub: 'Trucks', f: { cat: 'trucks', type: 'beavertail' }, href: '/auctions?cat=trucks&type=beavertail' },
  { kind: 'store', label: 'Bea Trucks', sub: 'Store', f: {}, count: 12, href: '/stores/bea-trucks' },
  { kind: 'keyword', label: 'Search all listings for “bea t”', f: { q: 'bea t' }, href: '/auctions?q=bea+t' },
];
const facets = { total: 30, cats: { cars: 21, trucks: 9 } };
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));

async function box() {
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: fakeApi({ get: (path: string, params?: Record<string, string>) => { asked.push(`${path}${params?.['text'] != null ? `?text=${params['text']}` : ''}`); return of(path.endsWith('/suggest') ? lines : facets); } }) },
    ],
  });
  const f = TestBed.createComponent(SearchBox);
  const router = TestBed.inject(Router);
  const go = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const input = el.querySelector('input') as HTMLInputElement;
  const type = async (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await wait();
    f.detectChanges();
  };
  return { f, el, input, type, go, asked };
}

describe('SearchBox', () => {
  it('has a camera beside Search that opens search by photo, loaded the first time (register section 82)', async () => {
    const { el, f } = await box();
    const cam = el.querySelector('[data-testid="search-photo"]') as HTMLButtonElement;
    expect(cam.getAttribute('aria-label')).toBe('Search with a photo');
    expect(cam.type).toBe('button');
    cam.click();
    for (let i = 0; i < 20 && !document.querySelector('[data-testid="photo-search"]'); i++) { await wait(25); f.detectChanges(); }
    const panel = document.querySelector('[data-testid="photo-search"]') as HTMLElement;
    expect(panel).not.toBeNull();
    // it's over the page, not inside the header the search box sits in; closed, it's gone
    expect(el.contains(panel)).toBe(false);
    (Array.from(panel.querySelectorAll('button')).find((b) => b.textContent === 'Close') as HTMLButtonElement).click();
    expect(document.querySelector('[data-testid="photo-search"]')).toBeNull();
  });
  it('remembers what was searched for, and only ever shows a page of ours', async () => {
    localStorage.setItem('tb-recent-searches', JSON.stringify([
      { label: 'Somewhere else', href: '//elsewhere.example/x' }, { label: 'Script', href: 'javascript:alert(1)' }, { href: '/auctions?q=no-name' }, null,
      { label: 'hilux', href: '/auctions?q=hilux%20sr5' },
    ]));
    const { el, input, f } = await box();
    input.dispatchEvent(new Event('focus'));
    f.detectChanges();
    const rows = [...el.querySelectorAll<HTMLAnchorElement>('a.sb-row')];
    expect(rows.map((a) => [a.textContent?.trim().replace('↺', ''), a.getAttribute('href')])).toEqual([['hilux', '/auctions?q=hilux%20sr5']]);
    localStorage.removeItem('tb-recent-searches');
  });
  it("drops down the API's suggestions as someone types, a store among them, with what it has live", async () => {
    const { el, type, asked } = await box();
    await type('bea t');
    expect(asked).toContain('/api/lots/search/suggest?text=bea t');
    const rows = [...el.querySelectorAll('[data-testid="search-suggestions"] .sb-row')];
    expect(rows.map((r) => r.getAttribute('data-kind'))).toEqual(['type', 'store', 'keyword']);
    expect(rows[1].textContent).toContain('Bea Trucks');
    expect(rows[1].textContent).toContain('Store');
    expect(rows[1].textContent).toContain('12 live');
    expect(rows[1].getAttribute('href')).toBe('/stores/bea-trucks');
  });
  it("goes to the store's page when it's picked, by click or by the keyboard", async () => {
    const { el, input, type, go, f } = await box();
    await type('bea t');
    (el.querySelectorAll('[data-testid="search-suggestions"] .sb-row')[1] as HTMLAnchorElement).click();
    expect(go).toHaveBeenLastCalledWith('/stores/bea-trucks');
    await type('bea t');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    f.detectChanges();
    expect(input.getAttribute('aria-activedescendant')).toMatch(/-o1$/);
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(go).toHaveBeenLastCalledWith('/stores/bea-trucks');
  });
  it('searches what was typed when nothing is picked, and a listing number goes to the listing', async () => {
    const { el, type, go } = await box();
    await type('hilux under 30k');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(go).toHaveBeenLastCalledWith('/auctions?q=hilux%20under%2030k');
    await type('#104321');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(go).toHaveBeenLastCalledWith('/lot/104321');
  });
  it("keeps what's typed on a category's results inside that category (register section 123)", async () => {
    const { f, el, type, go } = await box();
    f.componentRef.setInput('within', 'cars');
    f.detectChanges();
    // before the page's script loads, the form sends it too
    expect((el.querySelector('input[type="hidden"][name="cat"]') as HTMLInputElement).value).toBe('cars');
    await type('diesel & manual');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(go).toHaveBeenLastCalledWith('/auctions?cat=cars&q=diesel%20%26%20manual');
    await type('');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(go).toHaveBeenLastCalledWith('/auctions?cat=cars');
  });
  it('shows the categories with their counts when it opens empty, and Escape closes it', async () => {
    const { el, input, f } = await box();
    input.dispatchEvent(new Event('focus'));
    await wait(0);
    f.detectChanges();
    const cats = [...el.querySelectorAll('.sb-cat')];
    expect(cats.length).toBe(16);
    expect(cats.find((c) => c.getAttribute('href') === '/auctions?cat=cars')?.textContent).toContain('21 live');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('[data-testid="search-suggestions"]')).toBeNull();
    // Tab moves on and closes it too, as the reference site's search box does (the suggestions aren't stops on the way)
    input.dispatchEvent(new Event('focus'));
    await wait(0);
    f.detectChanges();
    expect(el.querySelector('[data-testid="search-suggestions"]')).not.toBeNull();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    f.detectChanges();
    expect(el.querySelector('[data-testid="search-suggestions"]')).toBeNull();
  });
});
