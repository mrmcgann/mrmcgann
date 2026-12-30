import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { LOOK_AGAIN } from '@/lib/recentWords';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { LookAgain } from './look-again';
import { fakeApi } from '../../testing/fake-api';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = () => new Date(Date.now() + 86_400_000 * 5).toISOString();
const lot = (id: number, title: string) => ({
  id, title, category: 'cars', make: 'Toyota', status: 'live', kind: null, backdrop: 'sky', suburb: 'Rocklea', state: 'QLD', start_price: 1000,
  current_bid: 0, bid_count: 0, has_reserve: false, ends_at: ends(), fees: { pay_mode: 'direct' }, cover_path: null, viewed_at: '2026-12-22T01:00:00Z',
});

async function row(loggedIn: boolean, get: () => Observable<unknown>) {
  const asked: { path: string; params?: Record<string, string> }[] = [];
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Session, useValue: { hasCookie: () => loggedIn } },
      { provide: Api, useValue: fakeApi({ get: (path: string, params?: Record<string, string>) => { asked.push({ path, params }); return get(); } }) }],
  });
  const fixture = TestBed.createComponent(LookAgain);
  fixture.detectChanges();
  for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); }
  const el = fixture.nativeElement as HTMLElement;
  return { el, asked, box: el.querySelector('[data-testid="home-look-again"]') as HTMLElement | null };
}

describe('look again', () => {
  it("shows a logged-in member's latest still for sale, with the rest in Recently viewed", async () => {
    const { asked, box } = await row(true, () => of({ remember: true, items: [lot(3, 'Toyota HiLux SR5'), lot(2, 'Mazda BT-50 XTR')] }));
    expect(asked).toEqual([{ path: '/api/recently-viewed', params: { open: '1', limit: '4' } }]);
    expect(box!.querySelector('h2')!.textContent).toBe(LOOK_AGAIN.title);
    expect(box!.querySelector('a.more')!.textContent).toContain(LOOK_AGAIN.all);
    expect(box!.querySelector('a.more')!.getAttribute('href')).toBe('/account/recently-viewed');
    expect([...box!.querySelectorAll('tb-lot-card .ttl')].map((t) => t.textContent!.trim())).toEqual(['Toyota HiLux SR5', 'Mazda BT-50 XTR']);
  });

  it("asks nothing for someone who isn't logged in, and shows nothing with nothing to show", async () => {
    const out = await row(false, () => of({ remember: true, items: [lot(3, 'Toyota HiLux SR5')] }));
    expect(out.asked.length).toBe(0);
    expect(out.box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => of({ remember: true, items: [] }))).box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => of({ remember: false, items: [lot(3, 'Toyota HiLux SR5')] }))).box).toBeNull();
    TestBed.resetTestingModule();
    expect((await row(true, () => throwError(() => new HttpErrorResponse({ status: 401 })))).box).toBeNull();
  });
});
