import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { SCAM_SIGNS, SCAM_WORDS } from '@/lib/scamWords';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { Site } from '../../core/site';
import { WarningPage } from './warning';
import { fakeApi } from '../../../testing/fake-api';

async function page(get: () => Observable<unknown>, member = true) {
  const asked: string[] = [], back: string[] = [];
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: Api, useValue: fakeApi({ get: (path: string) => { asked.push(path); return get(); }, post: () => of({ state: 'fine' }) }) },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '41' }) } } },
      { provide: Site, useValue: { config: {} } },
      { provide: Session, useValue: { me: signal(null), profile: signal(null), member: async (to: string) => { back.push(to); return member; } } },
    ],
  });
  const f = TestBed.createComponent(WarningPage);
  await f.whenStable();
  await new Promise((r) => setTimeout(r));
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  return { el, asked, back, q: (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}
const one = { id: 41, source: 'email', signs: ['payid'], at: '2027-01-02T01:00:00Z', from: 'quick_sales_88', lot: 10611, title: '2012 Mazda2 Neo', yours: true, state: null };

describe('One message that reads like a known scam, from its email (migration 186)', () => {
  it('says who wrote it, about which listing, what it reads like and what to do', async () => {
    const { el, q, asked, back } = await page(() => of(one));
    expect(back).toEqual(['/account/warning/41']);
    expect(asked).toEqual(['/api/messages/warnings/41']);
    expect(el.querySelector('h1')!.textContent).toBe(SCAM_WORDS.title);
    expect(q('warning-about')!.textContent).toBe('From quick_sales_88, about your 2012 Mazda2 Neo. See the listing ›');
    expect(q('scam-warning')!.textContent).toContain(SCAM_SIGNS.payid);
  });

  it("somebody with no name of their own yet, and somebody else's listing", async () => {
    const { q } = await page(() => of({ ...one, from: null, yours: false }));
    expect(q('warning-about')!.textContent).toBe('From a member, about the 2012 Mazda2 Neo. See the listing ›');
  });

  it('shows what they said about it already, says when it has gone, and never says so because we did not answer', async () => {
    expect((await page(() => of({ ...one, state: 'reported' }))).q('scam-reported')).not.toBeNull();
    const gone = await page(() => throwError(() => new HttpErrorResponse({ status: 404, headers: undefined, error: { error: "We couldn't find that message." } })));
    expect(gone.q('warning-gone')!.textContent).toBe(SCAM_WORDS.gone);
    const away = await page(() => throwError(() => new HttpErrorResponse({ status: 503 })));
    expect(away.q('warning-gone')).toBeNull();
    expect(away.el.textContent).toContain("We couldn't load it just now.");
  });

  it('asks nothing until they have logged in', async () => {
    expect((await page(() => of(one), false)).asked).toEqual([]);
  });
});
