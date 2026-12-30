import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SUGGESTIONS } from '@/lib/suggestWords';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { YouMightLike } from './you-might-like';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = () => new Date(Date.now() + 86_400_000 * 5).toISOString();
const lot = (id: number, title: string) => ({
  id, title, category: 'cars', make: 'Toyota', status: 'live', kind: null, backdrop: 'sky', suburb: 'Rocklea', state: 'QLD', start_price: 1000,
  current_bid: 0, bid_count: 0, has_reserve: false, ends_at: ends(), fees: { pay_mode: 'direct' }, cover_path: null,
});

async function row(loggedIn: boolean, get: () => Observable<unknown>) {
  const asked: { path: string; params?: Record<string, string> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { hasCookie: () => loggedIn } },
      { provide: Api, useValue: fakeApi({ get: (path: string, params?: Record<string, string>) => { asked.push({ path, params }); return get(); } }) }],
  });
  const fixture = TestBed.createComponent(YouMightLike);
  fixture.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); }
  const el = fixture.nativeElement as HTMLElement;
  return { el, asked, box: el.querySelector('[data-testid="home-you-might-like"]') as HTMLElement | null };
}

describe('listings you might like', () => {
  it("shows a logged-in member's, with what they're picked from and a way to their switch", async () => {
    const { asked, box } = await row(true, () => of({ on: true, items: [lot(3, 'Toyota HiLux SR5'), lot(2, 'Ford Ranger XLT')] }));
    expect(asked).toEqual([{ path: '/api/suggestions', params: { limit: '8' } }]);
    expect(box!.querySelector('h2')!.textContent).toBe(SUGGESTIONS.title);
    expect(box!.textContent).toContain(SUGGESTIONS.lede);
    expect(box!.querySelector('a.more')!.textContent).toContain(SUGGESTIONS.about);
    expect(box!.querySelector('a.more')!.getAttribute('href')).toBe('/account/recently-viewed#suggest');
    expect([...box!.querySelectorAll('tb-lot-card .ttl')].map((t) => t.textContent!.trim())).toEqual(['Toyota HiLux SR5', 'Ford Ranger XLT']);
  });

  it("asks nothing for someone who isn't logged in, and shows nothing when they're off or there's nothing", async () => {
    const out = await row(false, () => of({ on: true, items: [lot(3, 'Toyota HiLux SR5')] }));
    expect(out.asked.length).toBe(0);
    expect(out.box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => of({ on: true, items: [] }))).box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => of({ on: false, items: [lot(3, 'Toyota HiLux SR5')] }))).box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => throwError(() => new HttpErrorResponse({ status: 401 })))).box).toBeNull();
  });
});
