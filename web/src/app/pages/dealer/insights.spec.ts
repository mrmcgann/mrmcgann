import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, of, throwError, type Observable } from 'rxjs';
import { MARKET_PAGE, type InsightGroup, type MarketInsights } from '@/lib/marketInsights';
import { Api } from '../../core/api';
import { DealerData } from './data';
import { DealerInsightsPage } from './insights';

const wait = () => new Promise((r) => setTimeout(r, 0));
const group = (o: Partial<InsightGroup>): InsightGroup => ({
  key: 'delvemark|ranger', make: 'delvemark', model: 'ranger', make_name: 'Delvemark', model_name: 'Ranger', age: 1, kind: 'ute',
  for_sale: 16, online: 17.4, sold: 1, days: null, supply: 960, asking: 41738, price: null, views: 7, watches: 1, yours: 4, ...o,
});
const ranger = group({});
const swift = group({ key: 'delvemark|swift', model: 'swift', model_name: 'Swift', age: 2, kind: 'hatch', for_sale: 1, online: null, sold: 5, days: 5, supply: 12, asking: null,
  price: 15000, views: 0, watches: 0, yours: 0 });
const month = (m: string, o: Partial<NonNullable<MarketInsights['months']>[number]> = {}) => ({
  month: m, day: m.replace(/-01$/, '-28'), partial: false, for_sale: 20, online: 12, sold: 10, days: 18, supply: 60, asking: 40000, price: 39000, listed: 4, you_sold: 0,
  you_days: null, ...o,
});
const page = (o: Partial<MarketInsights> = {}): MarketInsights => ({
  can: true, plan: 'ultimate', live: true, levels: ['ultimate'], as_of: '2026-12-25', month: '2026-12-01', complete: '2026-11-01', previous: '2026-10-01',
  filters: { cat: 'cars', state: 'QLD', kind: '', make: 'delvemark', model: '', age: null, fuel: '', seller: '', months: 12 },
  mine: ['cars'], store_state: 'QLD', by: 'model',
  choices: {
    cats: [{ key: 'cars', n: 30 }, { key: 'boats', n: 4 }], kinds: [{ key: 'ute', n: 17 }, { key: 'hatch', n: 6 }],
    makes: [{ key: 'delvemark', name: 'Delvemark', n: 23 }], models: [{ key: 'ranger', name: 'Ranger', n: 17 }, { key: 'swift', name: 'Swift', n: 6 }],
    fuels: [{ key: 'diesel', n: 17 }, { key: 'petrol', n: 6 }], ages: [{ key: 1, n: 17 }, { key: 2, n: 6 }], states: [{ key: 'NSW', n: 8 }, { key: 'QLD', n: 23 }],
  },
  now: { for_sale: 17, online: 16.5, sold: 6, days: 6.7, supply: 170, asking: 40194, price: 19667, listed: 3, sold_month: 2, views: 7, watches: 1,
    business_for_sale: 0.235, business_sold: 0.167 },
  you: { for_sale: 4, online: 50, sold: 1, days: 15, price: 43000 },
  pace: { sold: 1, yours: 15, market: 19.4, of: 1 },
  months: [month('2026-10-01', { for_sale: 31, sold: 29, days: 23.8, price: 33793 }), month('2026-11-01', { for_sale: 27, sold: 52, days: 14.6, price: 32115 }),
    month('2026-12-01', { day: '2026-12-25', partial: true, for_sale: 17, sold: 6, you_sold: 1, you_days: 15 })],
  selling: [swift, ranger], sitting: [ranger], gaps: [swift],
  states: [{ key: 'QLD', for_sale: 17, online: 16.5, sold: 6, days: 6.7, supply: 170, price: 19667, yours: 4 },
    { key: 'NSW', for_sale: 0, online: null, sold: 8, days: 20, supply: 0, price: 41000, yours: 0 }],
  kinds: [{ key: 'ute', for_sale: 16, online: 17.4, sold: 1, days: null, supply: 960, price: null, yours: 4 },
    { key: 'hatch', for_sale: 1, online: null, sold: 5, days: 5, supply: 12, price: 15000, yours: 0 }],
  fuels: [{ key: 'diesel', for_sale: 16, online: 17.4, sold: 1, days: null, supply: 960, price: null, yours: 4 }],
  highlights: [
    { what: 'sales', dir: 'up', key: 'delvemark|swift', make_name: 'Delvemark', model_name: 'Swift', age: 2, kind: 'hatch', now: 12, was: 0 },
    { what: 'speed', dir: 'down', key: 'delvemark|hilux', make_name: 'Delvemark', model_name: 'Hilux', age: 1, kind: 'ute', now: 20, was: 30 },
  ],
  ...o,
});

function open(o: { query?: Record<string, string>; get?: (params: Record<string, string> | undefined) => Observable<MarketInsights>; role?: string } = {}) {
  const gets: [string, Record<string, string> | undefined][] = [];
  const query = new BehaviorSubject(convertToParamMap(o.query ?? {}));
  TestBed.configureTestingModule({
    providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { queryParamMap: query, snapshot: { queryParamMap: query.value, paramMap: convertToParamMap({}) } } },
      { provide: DealerData, useValue: { days: () => 30, access: () => ({ role: o.role ?? 'owner' }) } },
      { provide: Api, useValue: { get: (path: string, params?: Record<string, string>) => { gets.push([path, params]); return o.get ? o.get(params) : of(page()); } } }],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(DealerInsightsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const q = (t: string) => el.querySelector(`[data-testid="${t}"]`) as HTMLElement | null;
  const settle = async () => { for (let i = 0; i < 4; i++) { await wait(); fixture.detectChanges(); } };
  const pick = (t: string, value: string) => { const s = q(t) as HTMLSelectElement; s.value = value; s.dispatchEvent(new Event('change')); fixture.detectChanges(); };
  return { el, q, gets, settle, query, navigate, pick };
}

describe('Market insights (dealer dashboard)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the market now beside the business\'s own, how quickly it sells, and what changed', async () => {
    const { el, q, gets, settle } = open({ query: { days: '30', make: 'delvemark' } });
    await settle();
    expect(gets[0]).toEqual(['/api/dealer/insights', { make: 'delvemark' }]);
    expect(q('mi-as-of')!.textContent).toBe('From every listing on Tyrebiter, to the night of Friday 25 December 2026.');
    expect(q('mi-tile-for-sale')!.textContent).toContain('17');
    expect(q('mi-tile-for-sale')!.textContent).toContain('Yours: 4, 24% of them');
    expect(q('mi-tile-days')!.textContent).toContain('6.7 days');
    expect(q('mi-tile-days')!.textContent).toContain('Yours: 15 days');
    expect(q('mi-tile-supply')!.textContent).toContain('170 days');
    expect(q('mi-tile-price')!.textContent).toContain('$19,667');
    expect(q('mi-tile-business')!.textContent).toContain('17%');
    expect(q('mi-pace')!.textContent).toContain('Your sale in the last 90 days sold in 15 days on average; similar listings across the market took 19.4 days (4.4 days faster).');
    const changes = q('mi-changes')!.textContent!;
    expect(changes).toContain('Delvemark Swift: 12 sold in November, against none in October.');
    expect(changes).toContain('Delvemark Hilux sold faster in November: 20 days on average, down from 30 days.');
    expect(q('mi-so-far')!.textContent).toBe("December's figures are the month so far, to last night.");
    expect(el.textContent).not.toMatch(/vehicle/i);
  });

  it("shows what's selling, what's sitting and the gaps, and a model opens its age groups", async () => {
    const { q, settle, navigate } = open({ query: { days: '30', make: 'delvemark' } });
    await settle();
    expect(q('mi-table-selling')!.querySelectorAll('tbody tr').length).toBe(2);
    const row = q('mi-row-selling-delvemark|ranger')!;
    expect(row.textContent).toContain('Delvemark Ranger');
    expect(row.querySelector('td:last-child')!.textContent).toBe('4');
    expect(row.textContent).toContain('960 days');
    q('mi-tab-gaps')!.click();
    await settle();
    expect(q('mi-tab-gaps')!.getAttribute('aria-selected')).toBe('true');
    expect(q('mi-row-gaps-delvemark|swift')!.textContent).toContain('12 days');
    expect(q('mi-row-gaps-delvemark|ranger')).toBeNull();
    q('mi-tab-sitting')!.click();
    await settle();
    expect(q('mi-table-sitting')!.querySelector('thead')!.textContent).toContain(MARKET_PAGE.heads.online);
    (q('mi-row-sitting-delvemark|ranger')!.querySelector('button') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { days: 30, cat: 'cars', make: 'delvemark', model: 'ranger' } }));
  });

  it('changes what it shows by the address, and asks for the market again', async () => {
    const { q, gets, settle, query, navigate, pick } = open({ query: { make: 'delvemark' } });
    await settle();
    expect((q('mi-state') as HTMLSelectElement).value).toBe('QLD');
    pick('mi-state', '');
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { days: 30, cat: 'cars', state: 'all', make: 'delvemark' } }));
    pick('mi-make', '');
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { days: 30, cat: 'cars' } }));
    pick('mi-cat', 'boats');
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { days: 30, cat: 'boats' } }));
    pick('mi-months', '24');
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { days: 30, cat: 'cars', make: 'delvemark', months: '24' } }));
    query.next(convertToParamMap({ days: '30', cat: 'cars', state: 'all', make: 'delvemark' }));
    await settle();
    expect(gets.at(-1)).toEqual(['/api/dealer/insights', { cat: 'cars', state: 'all', make: 'delvemark' }]);
    expect(q('mi-csv')!.getAttribute('href')).toBe('/api/dealer/insights.csv?cat=cars&make=delvemark');
  });

  it('breaks the market down by state, type and fuel, the one chosen marked', async () => {
    const { q, settle } = open();
    await settle();
    expect(q('mi-states-QLD')!.classList.contains('mi-on')).toBe(true);
    expect(q('mi-states-NSW')!.textContent).toContain('New South Wales');
    expect(q('mi-states-NSW')!.textContent).toContain('$41,000');
    expect(q('mi-kinds-hatch')!.textContent).toContain('12 days');
    expect(q('mi-fuels-diesel')!.textContent).toContain('Diesel');
    expect(q('mi-how')!.textContent).toContain('not a valuation');
    expect(q('mi-chart-for-sale')).not.toBeNull();
  });

  it("says what it needs without an Ultimate package, and a way to change it for the owner only", async () => {
    let r = open({ get: () => of({ can: false, plan: 'premium', live: true, levels: ['ultimate'] }) });
    await r.settle();
    expect(r.q('mi-gate')!.textContent).toContain(MARKET_PAGE.gate);
    expect(r.q('mi-package')!.getAttribute('href')).toBe('/account/store');
    expect(r.q('mi-filters')).toBeNull();
    TestBed.resetTestingModule();
    r = open({ role: 'sales', get: () => of({ can: false, plan: 'ultimate', live: false, levels: ['ultimate'] }) });
    await r.settle();
    expect(r.q('mi-gate')!.textContent).toContain(MARKET_PAGE.gateOff);
    expect(r.q('mi-package')).toBeNull();
  });

  it('says when the first figures come, and when they didn\'t load', async () => {
    let r = open({ get: () => of(page({ as_of: null, now: undefined })) });
    await r.settle();
    expect(r.q('mi-none-yet')!.textContent).toBe(MARKET_PAGE.noFigures);
    expect(r.q('mi-filters')).not.toBeNull();
    TestBed.resetTestingModule();
    let first = true;
    r = open({ get: () => (first ? ((first = false), throwError(() => new Error('down'))) : of(page())) });
    await r.settle();
    expect(r.q('mi-failed')!.textContent).toContain(MARKET_PAGE.failed);
    (r.q('mi-failed')!.querySelector('button') as HTMLButtonElement).click();
    await r.settle();
    expect(r.q('mi-as-of')).not.toBeNull();
  });
});
