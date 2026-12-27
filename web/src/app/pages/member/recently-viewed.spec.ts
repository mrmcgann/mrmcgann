import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, throwError, type Observable } from 'rxjs';
import { RECENT_PAGE } from '@/lib/recentWords';
import { SUGGEST_SWITCH } from '@/lib/suggestWords';
import { ADS_SWITCH } from '@/lib/adOptions';
import { Ads } from '../../core/ads';
import { Api } from '../../core/api';
import { Session } from '../../core/session';
import { RecentlyViewedPage, type RecentlyViewed } from './recently-viewed';

const wait = () => new Promise((r) => setTimeout(r, 0));
const ends = () => new Date(Date.now() + 86_400_000 * 5).toISOString();
const lot = (id: number, title: string, status = 'live') => ({
  id, title, category: 'cars', make: 'Toyota', status, kind: null, backdrop: 'sky', suburb: 'Rocklea', state: 'QLD', start_price: 1000, current_bid: 0,
  bid_count: 0, has_reserve: false, ends_at: ends(), fees: { pay_mode: 'direct' }, cover_path: null, viewed_at: '2026-12-22T01:00:00Z',
});
const kept = (items = [lot(2, 'Toyota HiLux SR5'), lot(1, 'Toyota Corolla Ascent', 'sold')]) =>
  ({ remember: true, max: 50, days: 90, items }) as unknown as RecentlyViewed;
const none: RecentlyViewed = { remember: true, max: 50, days: 90, items: [] };
const off: RecentlyViewed = { remember: false, max: 50, days: 90, items: [] };

const asked: boolean[] = [];
function open(get: () => Observable<unknown>, post: (body: Record<string, unknown>) => Observable<unknown> = () => of(none)) {
  const sent: Record<string, unknown>[] = [];
  asked.length = 0;
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: Ads, useValue: { loadMine: async (again: boolean) => { asked.push(again); } } },
      { provide: Session, useValue: { me: signal(null), member: async () => true, hasCookie: () => true, load: async () => null } },
      { provide: Api, useValue: { get, post: (_: string, body: Record<string, unknown>) => { sent.push(body); return post(body); } } }],
  });
  const fixture = TestBed.createComponent(RecentlyViewedPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 3; i++) { await wait(); fixture.detectChanges(); } };
  return { el, q, sent, settle };
}

describe('recently viewed', () => {
  it("shows what they've looked at, newest first, with the reference site's switch on", async () => {
    const { el, q, settle } = open(() => of(kept()));
    await settle();
    expect(el.querySelector('h1')!.textContent).toBe('Recently viewed.');
    expect((q('recent-remember') as HTMLInputElement).checked).toBe(true);
    expect(el.textContent).toContain('We keep the last 50 you looked at, for 90 days.');
    expect(q('recent-count')!.textContent).toBe('2 listings');
    expect([...q('recent-lots')!.querySelectorAll('tb-lot-card .ttl')].map((t) => t.textContent!.trim())).toEqual(['Toyota HiLux SR5', 'Toyota Corolla Ascent']);
  });

  it('clears them all, asked on the page first', async () => {
    const { q, sent, settle } = open(() => of(kept()), () => of(none));
    await settle();
    (q('recent-clear') as HTMLButtonElement).click();
    await settle();
    expect(q('recent-clear-ask')!.textContent).toContain(RECENT_PAGE.clearAsk);
    expect(sent.length).toBe(0);
    (q('recent-clear-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ op: 'clear' }]);
    expect(q('recent-lots')).toBeNull();
    expect(q('recent-empty')!.textContent).toContain(RECENT_PAGE.empty);
  });

  it('asks before the switch goes off and forgets them, and turns it on again at once', async () => {
    const { q, sent, settle } = open(() => of(kept()), (b) => of(b['on'] ? none : off));
    await settle();
    const box = q('recent-remember') as HTMLInputElement;
    box.click();
    await settle();
    expect(box.checked).toBe(true);
    expect(q('recent-off-ask')!.textContent).toContain(RECENT_PAGE.offAsk);
    expect(sent.length).toBe(0);
    (q('recent-off-yes') as HTMLButtonElement).click();
    await settle();
    expect(sent).toEqual([{ op: 'remember', on: false }]);
    expect((q('recent-remember') as HTMLInputElement).checked).toBe(false);
    expect(q('recent-lots')).toBeNull();
    (q('recent-remember') as HTMLInputElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'remember', on: true });
    expect(q('recent-off-ask')).toBeNull();
    expect(q('recent-empty')).not.toBeNull();
  });

  it('turns Listings you might like off and on at once, without asking or touching what they looked at', async () => {
    const { q, sent, settle } = open(() => of(kept()), (b) => of({ ...kept(), suggest: b['on'] as boolean }));
    await settle();
    const box = q('recent-suggest') as HTMLInputElement;
    expect(q('recent-suggest-box')!.id).toBe('suggest');
    expect(box.checked).toBe(true);
    expect(q('recent-suggest-box')!.textContent).toContain(SUGGEST_SWITCH.title);
    expect(q('recent-suggest-box')!.textContent).toContain(SUGGEST_SWITCH.hint);
    box.click();
    await settle();
    expect(sent).toEqual([{ op: 'suggest', on: false }]);
    expect(q('recent-off-ask')).toBeNull();
    expect((q('recent-suggest') as HTMLInputElement).checked).toBe(false);
    expect(q('recent-suggest-box')!.textContent).toContain(SUGGEST_SWITCH.off);
    expect((q('recent-remember') as HTMLInputElement).checked).toBe(true);
    expect(q('recent-lots')).not.toBeNull();
    (q('recent-suggest') as HTMLInputElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'suggest', on: true });
    expect((q('recent-suggest') as HTMLInputElement).checked).toBe(true);
  });

  it('ticks for them by email each week, unticked until they tick it, and only while they are on', async () => {
    const { q, sent, settle } = open(() => of(kept()), (b) => of(b['op'] === 'suggest' ? { ...kept(), suggest: b['on'] as boolean }
      : { ...kept(), suggest_email: b['on'] as boolean }));
    await settle();
    const tick = q('recent-suggest-email') as HTMLInputElement;
    expect(tick.checked).toBe(false);
    expect(q('recent-suggest-box')!.textContent).toContain(SUGGEST_SWITCH.email);
    expect(q('recent-suggest-box')!.textContent).toContain(SUGGEST_SWITCH.emailHint);
    tick.click();
    await settle();
    expect(sent).toEqual([{ op: 'suggest-email', on: true }]);
    expect((q('recent-suggest-email') as HTMLInputElement).checked).toBe(true);
    (q('recent-suggest-email') as HTMLInputElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'suggest-email', on: false });
    // with Listings you might like off, there's nothing to email
    (q('recent-suggest') as HTMLInputElement).click();
    await settle();
    expect(q('recent-suggest-email')).toBeNull();
  });

  it("says when it can't load, and when a change didn't go through", async () => {
    let fail = true;
    const { q, settle } = open(() => (fail ? throwError(() => new HttpErrorResponse({ status: 500 })) : of(kept())),
      () => throwError(() => new HttpErrorResponse({ status: 500 })));
    await settle();
    expect(q('recent-failed')!.textContent).toContain(RECENT_PAGE.failed);
    fail = false;
    (q('recent-failed')!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(q('recent-lots')).not.toBeNull();
    (q('recent-clear') as HTMLButtonElement).click();
    await settle();
    (q('recent-clear-yes') as HTMLButtonElement).click();
    await settle();
    expect(q('recent-error')!.textContent).toBe(RECENT_PAGE.saveFailed);
    expect(q('recent-lots')).not.toBeNull();
  });
  it("ads based on what they look at: the switch (#ads), on until it's turned off, and this browser's ads ask again (migration 149)", async () => {
    const { q, sent, settle } = open(() => of(kept()), (b) => of({ ...kept(), ads: b['on'] as boolean }));
    await settle();
    const box = q('recent-ads') as HTMLInputElement;
    expect(q('recent-ads-box')!.id).toBe('ads');
    expect(box.checked).toBe(true);
    expect(q('recent-ads-box')!.textContent).toContain(ADS_SWITCH.title);
    expect(q('recent-ads-box')!.textContent).toContain(ADS_SWITCH.hint);
    box.click();
    await settle();
    expect(sent).toEqual([{ op: 'ads', on: false }]);
    expect((q('recent-ads') as HTMLInputElement).checked).toBe(false);
    expect(q('recent-ads-box')!.textContent).toContain(ADS_SWITCH.off);
    expect(asked).toEqual([true]);
    (q('recent-ads') as HTMLInputElement).click();
    await settle();
    expect(sent[1]).toEqual({ op: 'ads', on: true });
    expect(asked).toEqual([true, true]);
  });
});
