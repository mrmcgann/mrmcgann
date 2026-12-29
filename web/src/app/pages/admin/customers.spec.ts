import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, map, of } from 'rxjs';
import type { ComeBackData, ComeBackGroup } from '@/lib/comeBack';
import { Api } from '../../core/api';
import { Staff } from '../../core/staff';
import { AdminCustomersPage } from './customers';

const wait = () => new Promise((r) => setTimeout(r, 0));
const g = (at: string, n: number | null, v: Record<string, unknown> = {}): ComeBackGroup => ({ at, n, v: n === null ? null : v });
const data = (o: Partial<ComeBackData> = {}): ComeBackData => ({
  dim: '', at: '2026-12-30T17:05:00Z', since: '2026-08-03', dims: [{ dim: 'as:personal', n: 800 }, { dim: 'src:google', n: 400 }, { dim: 'state:QLD', n: 390 }],
  weeks: [g('2026-12-07', null), g('2026-12-14', 900, { new: 90, back: 520 }), g('2026-12-21', 1000, { new: 120, back: 610, days: 2350, web: 700, ios: 260, android: 130 })],
  joined: [g('2026-12-01', 218, { fees: [436, 218] }), g('2026-11-01', null), g('2026-10-01', 220, { topped: [110, 220], watched: [99, 220], bid: [44, 220], bought: [11, 220], listed: [22, 220], sold: [2, 220], p1: [90, 220], fees: [1650, 220] }),
    g('2026-09-01', 200, { topped: [80, 200], p1: [76, 200], p2: [0, 200], fees: [1000, 200] })],
  bought: [g('2026-10-01', 60), g('2026-09-01', 40, { again: [10, 40] })], listed: [g('2026-09-01', 30, { again: [15, 30] })], ...o,
});

async function open(d: ComeBackData, group: string | null = null) {
  const asked: string[] = [], went: unknown[] = [];
  const q$ = new BehaviorSubject<Record<string, string>>(group ? { g: group } : {});
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: q$.pipe(map((q) => convertToParamMap(q))) } },
      { provide: Api, useValue: { get: (path: string) => { asked.push(path); return of(d); } } }],
  });
  TestBed.inject(Staff).roles.set(['marketing']);
  TestBed.inject(Router).navigate = async (_: unknown, x?: { queryParams?: unknown }) => { went.push(x?.queryParams); return true; };
  const f = TestBed.createComponent(AdminCustomersPage);
  for (let i = 0; i < 5; i++) { f.detectChanges(); await wait(); }
  const el = f.nativeElement as HTMLElement;
  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { asked, went, el, q, text: (id: string) => (q(id)?.textContent ?? '').replace(/\s+/g, ' ').trim() };
}

describe('Who comes back (migration 173)', () => {
  it('last week beside the week before, and the latest month there\'s an answer for', async () => {
    const { asked, text } = await open(data());
    expect(asked).toEqual(['/api/admin/customers']);
    expect(text('kpi-week')).toBe('Members last week1,000900 the week before');
    expect(text('kpi-back')).toBe('Back from the week before68%610 of the 900 who used it then');
    expect(text('kpi-month')).toBe("Still here a month on41%of the 220 who joined in October 2026. It was 38% for September 2026's.");
    expect(text('kpi-buyers')).toBe('Buyers who buy again25%of the 40 who first bought in September 2026, within 90 days');
    expect(text('customers-split')).toContain('Back after longer');
    expect(text('customers-where')).toContain('The iPhone or iPad app');
  });

  it('each month\'s joiners, months later: a box for each, empty until it\'s over', async () => {
    const { q, text } = await open(data());
    const cells = (at: string) => [...q(`kept-${at}`)!.querySelectorAll('td')].map((c) => [c.textContent!.trim(), c.className]);
    expect(cells('2026-10-01').slice(0, 3)).toEqual([['220', 'n'], ['41%', 's4'], ['', 'box']]);
    expect(cells('2026-09-01').slice(1, 4)).toEqual([['38%', 's4'], ['none', 's0'], ['', 'box']]);
    expect(q('kept-2026-10-01')!.querySelectorAll('td')[1].getAttribute('title')).toBe('90 of 220, 1 month on');
    // too few to say anything about, not even how many
    expect(text('kept-2026-11-01')).toBe('November 2026Under 20');
    expect(q('first-2026-11-01')).toBeNull();
    expect(text('first-2026-10-01')).toBe('October 202622050%45%20%5%10%under 1%$7.50');
    expect(text('customers-again')).toContain('September 20263050%');
  });

  it('for one group, chosen on the page and kept in the address', async () => {
    const { asked, went, q } = await open(data({ dim: 'src:google' }), 'src:google');
    expect(asked).toEqual(['/api/admin/customers?g=src%3Agoogle']);
    const select = q('customers-group') as HTMLSelectElement;
    expect([...select.querySelectorAll('optgroup')].map((o) => o.label)).toEqual(['Personal or business', 'Where they came from', 'Where they are']);
    expect(select.value).toBe('src:google');
    select.value = 'state:QLD';
    select.dispatchEvent(new Event('change'));
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(went).toEqual([{ g: 'state:QLD' }, { g: null }]);
  });

  it('says so before there\'s anything, and how it\'s worked out', async () => {
    const { text, q, el } = await open(data({ weeks: [], joined: [], bought: [], listed: [], dims: [], since: null, at: null }));
    expect(text('customers-none')).toContain('Nothing yet.');
    expect(q('customers-kept')).toBeNull();
    expect(el.textContent).toContain('never what they looked at');
    expect(q('customers-csv')!.getAttribute('href')).toBe('/api/admin-export/customers');
  });
});
