import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SAVED_SEARCHES } from '@/lib/savedSearches';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { SavedSearchesRow } from './saved-searches';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const id = (n: number) => `0d0e0f00-1111-4222-8333-44445555000${n}`;
const search = (n: number, label: string, query: Record<string, string>, new_count: number | null) => ({ id: id(n), label, query, created_at: '2026-12-20T01:00:00Z', new_count });

async function row(loggedIn: boolean, get: () => Observable<unknown>) {
  const asked: string[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { hasCookie: () => loggedIn } },
      { provide: Api, useValue: fakeApi({ get: (path: string) => { asked.push(path); return get(); } }) }],
  });
  const fixture = TestBed.createComponent(SavedSearchesRow);
  fixture.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); }
  const el = fixture.nativeElement as HTMLElement;
  return { el, asked, box: el.querySelector('[data-testid="home-saved"]') as HTMLElement | null };
}

describe('your saved searches, on the home page (migration 153)', () => {
  it('shows each with how many are new, those with something new first, and opens one newest first', async () => {
    const { asked, box } = await row(true, () => of({ items: [
      search(1, 'Toyota HiLux · Under $30,000', { cat: 'cars', make: 'Toyota', model: 'HiLux', max: '30000' }, 0),
      search(2, 'Boats & marine · Queensland', { cat: 'boats', state: 'QLD' }, 3),
      search(3, 'Caravans & motorhomes', { cat: 'caravans' }, null),
      search(4, 'Cars', { cat: 'cars' }, 100),
    ] }));
    expect(asked).toEqual(['/api/saved-searches']);
    expect(box!.querySelector('h2')!.textContent).toBe(SAVED_SEARCHES.title);
    expect(box!.textContent).toContain('With the new listings on each since you last looked.');
    expect(box!.querySelector('a.more')!.getAttribute('href')).toBe('/watchlist#searches');
    const links = [...box!.querySelectorAll('li a')];
    expect(links.map((a) => a.querySelector('.ssname')!.textContent)).toEqual(['Boats & marine · Queensland', 'Cars', 'Toyota HiLux · Under $30,000', 'Caravans & motorhomes']);
    // the count beside each; nothing said about one that couldn't be counted just now
    expect(links.map((a) => a.querySelector('.new-tag, .ssnone')?.textContent ?? null)).toEqual(['3 new', '99+ new', 'Nothing new', null]);
    // newest first while something's new, else the usual order, each saying which saved search it is
    expect(links[0].getAttribute('href')).toBe(`/auctions?cat=boats&state=QLD&sort=newest&saved=${id(2)}`);
    expect(links[2].getAttribute('href')).toBe(`/auctions?cat=cars&make=Toyota&model=HiLux&max=30000&saved=${id(1)}`);
  });

  it('shows six at most', async () => {
    const { box } = await row(true, () => of({ items: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => search(n, `Search ${n}`, { q: `s${n}` }, n === 8 ? 1 : 0)) }));
    expect([...box!.querySelectorAll('.ssname')].map((x) => x.textContent)).toEqual(['Search 8', 'Search 1', 'Search 2', 'Search 3', 'Search 4', 'Search 5']);
  });

  it("asks nothing for someone who isn't logged in, and shows nothing without any", async () => {
    const out = await row(false, () => of({ items: [search(1, 'Cars', { cat: 'cars' }, 2)] }));
    expect(out.asked.length).toBe(0);
    expect(out.box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => of({ items: [] }))).box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => throwError(() => new HttpErrorResponse({ status: 401 })))).box).toBeNull();
  });
});
