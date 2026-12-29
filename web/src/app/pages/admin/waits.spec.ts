import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, map, of } from 'rxjs';
import type { WaitSum, WaitsData } from '@/lib/waitWords';
import { Api } from '../../core/api';
import { AdminWaitsPage } from './waits';

const wait = () => new Promise((r) => setTimeout(r, 0));
const sum = (o: Partial<WaitSum> = {}): WaitSum => ({ done: 0, on_time: 0, late: 0, missed: 0, gone: 0, waiting: 0, overdue: 0, middle: null, most: null, longest: null, oldest: null, ...o });
const data = (o: Partial<WaitsData> = {}): WaitsData => ({
  days: 28, unit: 'day', from: '2026-12-03', to: '2026-12-30', since: '2026-12-10',
  members: sum({ done: 47, on_time: 46, late: 3, waiting: 3, overdue: 1, middle: 5.2, most: 27, longest: 99, oldest: 96 }), before: sum({ done: 20, on_time: 18, late: 2, middle: 8, most: 27 }),
  kinds: [
    { kind: 'check', asked: false, before: sum(), ...sum({ done: 4, on_time: 4, middle: 0.4, most: 0.9, longest: 1 }) },
    { kind: 'message', asked: true, before: sum(), ...sum({ done: 40, on_time: 39, late: 2, waiting: 2, overdue: 1, middle: 5, most: 26, longest: 50 }) },
    { kind: 'dispute', asked: true, before: sum(), ...sum() },
    { kind: 'report', asked: true, before: sum(), ...sum({ done: 7, on_time: 7, middle: 3, most: 9, longest: 30, waiting: 1 }) },
  ],
  over: [{ at: '2026-12-29', ...sum({ done: 3, middle: 4 }) }, { at: '2026-12-30', ...sum() }], came: [9, 8, 7, 6, 5, 1, 0], ...o,
});

async function open(d: WaitsData, days: string | null = null) {
  const asked: string[] = [];
  const q$ = new BehaviorSubject<Record<string, string>>(days ? { days } : {});
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: q$.pipe(map((q) => convertToParamMap(q))) } },
      { provide: Api, useValue: { get: (path: string) => { asked.push(path); return of(d); } } }],
  });
  const f = TestBed.createComponent(AdminWaitsPage);
  f.detectChanges();
  for (let i = 0; i < 4; i++) { await wait(); f.detectChanges(); }
  const el = f.nativeElement as HTMLElement;
  return { asked, el, text: (id: string) => (el.querySelector(`[data-testid="${id}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim(), q: (id: string) => el.querySelector(`[data-testid="${id}"]`) };
}

describe('Waiting times (migration 171)', () => {
  it('says how many were on time, the middle wait and who\'s waiting now, beside the time before', async () => {
    const { asked, text } = await open(data());
    expect(asked).toEqual(['/api/admin/waits?days=28']);
    expect(text('waits-ontime')).toBe("Dealt with on time94%46 of 49, by when we'd told themIt was 90% the 4 weeks before.");
    expect(text('waits-middle')).toContain('5 hours');
    expect(text('waits-middle')).toContain('It was 8 hours the 4 weeks before.');
    expect(text('waits-most')).toContain('1 day 3 hours');
    expect(text('waits-most')).toContain('The same as the 4 weeks before.');
    expect(text('waits-now')).toContain('1 overdue. The oldest has waited 4 days.');
    expect(text('waits-since')).toBe("We began keeping these on 10 December 2026, so there's nothing from before then.");
  });

  it('each kind in the queue\'s order: what members wait to hear about apart from our own checks, and the quiet ones in a line', async () => {
    const { el, text, q } = await open(data());
    const rows = (id: string) => [...q(id)!.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent!.replace(/\s+/g, ' ').trim()).join('|'));
    expect(rows('waits-asked')).toEqual(['Listing report|7|100%|3 hours|9 hours|1 day 6 hours|1', 'Message|40|95%|5 hours|1 day 2 hours|2 days 2 hours|2 (1 overdue)']);
    expect(rows('waits-ours')).toEqual(['Automatic check|4|100%|24 minutes|54 minutes|1 hour|0']);
    expect(text('waits-asked-quiet')).toBe('Nothing in this time: Dispute report.');
    expect(q('waits-csv')!.getAttribute('href')).toBe('/api/admin-export/waits');
    expect(el.textContent).toContain('It never says who on the team dealt with what.');
  });

  it('looks back over what the address says, and says when there\'s nothing yet', async () => {
    const { asked, text, q } = await open(data({ days: 364, unit: 'month', members: sum(), before: sum(), over: [], since: null }), '364');
    expect(asked).toEqual(['/api/admin/waits?days=364']);
    expect(text('waits-ontime')).toBe("Dealt with on time–Nothing's been dealt with in this time yet.");
    expect(text('waits-now')).toContain("Nobody's waiting on us.");
    expect(q('waits-since')).toBeNull();
    TestBed.resetTestingModule();
    expect((await open(data(), '7')).asked).toEqual(['/api/admin/waits?days=28']);
  });
});
